//! The hub recorder (designs/2026-11-25-live-view.md §Recorder, WA-1566, WA-1678): a timelapse of the hub page,
//! and a real-time clip on a click (never on its own: a clip's storage is ~100× a timelapse's).
//! A WKWebView snapshot needs no Screen Recording grant (the ad-hoc signed hub would lose one at each build).
//! timer thread → `Ev::Snap` → main: snapshot → writer thread: JPEG, drop repeats, hourly folder → roll: detached ffmpeg.
//! clip: clip timer → `Ev::ClipSnap` → main: snapshot → clip writer: JPEG into one running ffmpeg's stdin.
use super::{Ev, post};
use block2::RcBlock;
use objc2::rc::{Retained, autoreleasepool};
use objc2::runtime::AnyObject;
use objc2::{AnyThread, MainThreadMarker};
use objc2_app_kit::{
    NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSImageCompressionFactor, NSWindow,
};
use objc2_core_graphics::CGImage;
use objc2_foundation::{NSDictionary, NSError, NSNumber, NSString};
use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};
use serde_json::{Map, Value, json};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// the panel's choices; the first default is the careers script's (1 frame / 5 s, 1280 wide, 30 fps)
pub const EVERY: [u64; 3] = [1, 5, 15];
pub const WIDTH: [u64; 3] = [960, 1280, 1920];
pub const FPS: [u64; 3] = [15, 30, 60];
/// a clip's capture rate; its cap in minutes
pub const CLIP_FPS: [u64; 3] = [15, 30, 60];
pub const CLIP_MAX: [u64; 3] = [1, 5, 15];
const QUALITY: f64 = 0.7;
/// a clip is for showing: sharper text
const CLIP_QUALITY: f64 = 0.9;
const FRAMES: &str = ".frames";
const ROLLING: &str = ".rolling";

#[derive(Clone, Debug, PartialEq)]
pub struct Cfg {
    pub on: bool,
    /// seconds between frames
    pub every: u64,
    /// frame width, pixels
    pub width: u64,
    /// playback rate of the hourly video
    pub fps: u64,
    /// the videos' folder; frames sit in `<dir>/.frames`
    pub dir: PathBuf,
    /// a clip's frames a second, and its cap (minutes)
    pub clip_fps: u64,
    pub clip_max: u64,
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

fn tilde(p: &str) -> PathBuf {
    match (p.strip_prefix("~/"), home()) {
        (Some(rest), Some(h)) => h.join(rest),
        _ => PathBuf::from(p),
    }
}

impl Default for Cfg {
    fn default() -> Self {
        Cfg {
            on: false,
            every: 5,
            width: 1280,
            fps: 30,
            dir: home().unwrap_or_default().join("Movies/Autobrowse Live"),
            clip_fps: 30,
            clip_max: 5,
        }
    }
}

fn pick(v: Option<&Value>, from: &[u64; 3], or: u64) -> u64 {
    v.and_then(Value::as_u64)
        .filter(|n| from.contains(n))
        .unwrap_or(or)
}

impl Cfg {
    /// a value off the panel's choices keeps the old one
    pub fn merged(&self, o: &Map<String, Value>) -> Cfg {
        Cfg {
            on: o.get("on").and_then(Value::as_bool).unwrap_or(self.on),
            every: pick(o.get("every"), &EVERY, self.every),
            width: pick(o.get("width"), &WIDTH, self.width),
            fps: pick(o.get("fps"), &FPS, self.fps),
            dir: o
                .get("dir")
                .and_then(Value::as_str)
                .filter(|d| !d.is_empty())
                .map_or_else(|| self.dir.clone(), tilde),
            clip_fps: pick(o.get("clipFps"), &CLIP_FPS, self.clip_fps),
            clip_max: pick(o.get("clipMax"), &CLIP_MAX, self.clip_max),
        }
    }

    fn json(&self) -> Value {
        json!({"on": self.on, "every": self.every, "width": self.width, "fps": self.fps, "dir": self.dir.to_string_lossy(), "clipFps": self.clip_fps, "clipMax": self.clip_max})
    }
}

/// `HUB_RECORD_FILE` (a scratch hub), else ~/.config/autobrowse/hub-record.json
fn cfg_path() -> Option<PathBuf> {
    match std::env::var_os("HUB_RECORD_FILE") {
        Some(f) => Some(tilde(&f.to_string_lossy())),
        None => home().map(|h| h.join(".config/autobrowse/hub-record.json")),
    }
}

pub fn load(path: Option<&Path>) -> Cfg {
    let o = path
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    match o {
        Some(Value::Object(o)) => Cfg::default().merged(&o),
        _ => Cfg::default(),
    }
}

/// tmp + rename: a crash never leaves half a file
fn save(path: &Path, c: &Cfg) -> std::io::Result<()> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(
        &tmp,
        serde_json::to_vec_pretty(&c.json()).unwrap_or_default(),
    )?;
    std::fs::rename(tmp, path)
}

/// local time parts: (y, mo, d, h, mi, s)
fn local(t: SystemTime) -> (i32, u32, u32, u32, u32, u32) {
    let secs = t.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()) as libc::time_t;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    unsafe { libc::localtime_r(&secs, &mut tm) };
    (
        tm.tm_year + 1900,
        (tm.tm_mon + 1) as u32,
        tm.tm_mday as u32,
        tm.tm_hour as u32,
        tm.tm_min as u32,
        tm.tm_sec as u32,
    )
}

/// the hour's folder and video name: `2026-12-04 09`
pub fn hour_key(t: SystemTime) -> String {
    let (y, mo, d, h, ..) = local(t);
    format!("{y:04}-{mo:02}-{d:02} {h:02}")
}

fn frame_name(t: SystemTime) -> String {
    let (.., h, mi, s) = local(t);
    let ms = t
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.subsec_millis());
    format!("{h:02}{mi:02}{s:02}-{ms:03}.jpg")
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

/// absolute: a hub from Spotlight has launchd's bare PATH
fn ffmpeg() -> Option<PathBuf> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    ["/opt/homebrew/bin", "/usr/local/bin"]
        .into_iter()
        .map(PathBuf::from)
        .chain(std::env::split_paths(&path))
        .map(|d| d.join("ffmpeg"))
        .find(|f| f.is_file())
}

struct Frame {
    img: Retained<CGImage>,
    at: SystemTime,
}

/// the snapshot in flight (its start, ms; 0 = none): its completion block clears it (no `with`, which
/// drops work while HUB is borrowed). Past STUCK_MS the next tick drops it: a lost callback (an
/// occluded or reloading view) never stops the recorder.
static BUSY: AtomicU64 = AtomicU64::new(0);
/// the clip's snapshot in flight: its own mark, so a clip and the timelapse never block each other
static CLIP_BUSY: AtomicU64 = AtomicU64::new(0);
const STUCK_MS: u64 = 10_000;

pub struct Rec {
    pub cfg: Cfg,
    path: Option<PathBuf>,
    /// 0 = off; the timer thread reads it
    every_ms: Arc<AtomicU64>,
    /// the roll's playback rate (writer thread)
    fps: Arc<AtomicU64>,
    tx: Sender<Frame>,
    /// last capture (ms), frames kept this hour, capture or write error, roll error
    last: Option<u64>,
    frames: u64,
    error: Option<String>,
    roll: Option<String>,
    /// the clip: its rate (µs between frames; 0 = off), its writer, start (ms), frames, last video
    clip_us: Arc<AtomicU64>,
    clip_tx: Option<Sender<Frame>>,
    clip_since: Option<u64>,
    clip_frames: u64,
    clip_file: Option<String>,
}

impl Rec {
    /// threads: the timer and the writer; the writer rolls leftovers at once
    pub fn start() -> Rec {
        let path = cfg_path();
        let cfg = load(path.as_deref());
        let every_ms = Arc::new(AtomicU64::new(if cfg.on { cfg.every * 1000 } else { 0 }));
        let fps = Arc::new(AtomicU64::new(cfg.fps));
        let (tx, rx) = channel();
        let e = every_ms.clone();
        std::thread::spawn(move || timer(&e));
        let clip_us = Arc::new(AtomicU64::new(0));
        let c = clip_us.clone();
        std::thread::spawn(move || clip_timer(&c));
        let (dir, f) = (cfg.dir.clone(), fps.clone());
        std::thread::spawn(move || writer(&rx, &dir, &f));
        Rec {
            cfg,
            path,
            every_ms,
            fps,
            tx,
            last: None,
            frames: 0,
            error: None,
            roll: None,
            clip_us,
            clip_tx: None,
            clip_since: None,
            clip_frames: 0,
            clip_file: None,
        }
    }

    pub fn status(&self) -> Value {
        let mut v = self.cfg.json();
        let shown = match (
            self.cfg.dir.strip_prefix(home().unwrap_or_default()),
            home(),
        ) {
            (Ok(rest), Some(_)) => format!("~/{}", rest.to_string_lossy()),
            _ => self.cfg.dir.to_string_lossy().into_owned(),
        };
        if let Value::Object(o) = &mut v {
            o.insert("dir".into(), json!(shown));
            o.insert("last".into(), json!(self.last));
            o.insert("frames".into(), json!(self.frames));
            o.insert("error".into(), json!(self.error));
            o.insert("roll".into(), json!(self.roll));
            o.insert("clip".into(), json!(self.clip_since));
            o.insert("clipFrames".into(), json!(self.clip_frames));
            o.insert("clipFile".into(), json!(self.clip_file));
        }
        v
    }

    /// the page's change; `dir` never comes from the page
    pub fn set(&mut self, o: &Map<String, Value>) {
        let mut o = o.clone();
        o.remove("dir");
        let next = self.cfg.merged(&o);
        if next == self.cfg {
            return;
        }
        if next.on && !self.cfg.on {
            self.error = None;
        }
        self.cfg = next;
        self.every_ms.store(
            if self.cfg.on {
                self.cfg.every * 1000
            } else {
                0
            },
            Ordering::Relaxed,
        );
        self.fps.store(self.cfg.fps, Ordering::Relaxed);
        if let Some(p) = &self.path
            && let Err(e) = save(p, &self.cfg)
        {
            self.error = Some(format!("The setting is not saved: {e}"));
        }
    }

    /// a thread's news: `last`/`frames` (a frame), `error`, `roll` (null clears)
    pub fn patch(&mut self, p: &Map<String, Value>) {
        if let Some(v) = p.get("last") {
            self.last = v.as_u64();
            self.error = None;
        }
        if let Some(v) = p.get("frames") {
            self.frames = v.as_u64().unwrap_or(0);
        }
        if let Some(v) = p.get("error") {
            self.error = v.as_str().map(String::from);
        }
        if let Some(v) = p.get("roll") {
            self.roll = v.as_str().map(String::from);
        }
        if let Some(v) = p.get("clipFrames") {
            self.clip_frames = v.as_u64().unwrap_or(0);
        }
        if let Some(v) = p.get("clipFile") {
            self.clip_file = v.as_str().map(String::from);
        }
    }

    pub fn clipping(&self) -> bool {
        self.clip_tx.is_some()
    }

    /// A clip starts only on the person's click; nothing saved turns it on.
    pub fn clip(&mut self, on: bool) {
        if on == self.clip_tx.is_some() {
            return;
        }
        if !on {
            self.clip_us.store(0, Ordering::Relaxed);
            // the writer sees the channel close: ffmpeg gets EOF and finishes the file
            self.clip_tx = None;
            self.clip_since = None;
            return;
        }
        let (tx, rx) = channel();
        let (dir, fps, at) = (self.cfg.dir.clone(), self.cfg.clip_fps, SystemTime::now());
        std::thread::spawn(move || clip_writer(&rx, &dir, fps, at));
        self.clip_tx = Some(tx);
        self.clip_since = Some(now_ms());
        self.clip_frames = 0;
        self.error = None;
        self.clip_us.store(1_000_000 / fps, Ordering::Relaxed);
    }

    /// one clip frame; past the cap the clip stops
    pub fn clip_snap(&mut self, mtm: MainThreadMarker, web: &WKWebView, win: &NSWindow, ready: bool) {
        let Some(since) = self.clip_since else { return };
        if now_ms().saturating_sub(since) >= self.cfg.clip_max * 60_000 {
            self.clip(false);
            return;
        }
        if let (Some(tx), true) = (&self.clip_tx, ready) {
            take(mtm, web, win, self.cfg.width, &CLIP_BUSY, tx.clone(), false);
        }
    }

    /// Finder at the videos' folder: the person's click
    pub fn show(&self) {
        let _ = std::fs::create_dir_all(&self.cfg.dir);
        let _ = std::process::Command::new("/usr/bin/open")
            .arg(&self.cfg.dir)
            .spawn();
    }

    /// One timelapse frame of the hub page.
    pub fn snap(&self, mtm: MainThreadMarker, web: &WKWebView, win: &NSWindow, ready: bool) {
        if self.cfg.on && ready {
            take(mtm, web, win, self.cfg.width, &BUSY, self.tx.clone(), true);
        }
    }
}

/// A snapshot `width` pixels wide, never wider than the view's own pixels. `loud`: a stuck snapshot shows
/// an error (a clip just skips the tick; its writer repeats the last frame to keep real time).
fn take(
    mtm: MainThreadMarker,
    web: &WKWebView,
    win: &NSWindow,
    width: u64,
    busy: &'static AtomicU64,
    tx: Sender<Frame>,
    loud: bool,
) {
    let (now, prev) = (now_ms(), busy.load(Ordering::Acquire));
    if prev != 0 && now.saturating_sub(prev) < STUCK_MS {
        return;
    }
    if prev != 0 && loud {
        post(Ev::Rec(patch(
            json!({"error": "A snapshot did not return in 10 s. Trying again."}),
        )));
    }
    let scale = win.backingScaleFactor().max(1.0);
    let pts = web.frame().size.width.min(width as f64 / scale);
    if pts < 1.0 {
        return;
    }
    busy.store(now, Ordering::Release);
    let conf = unsafe { WKSnapshotConfiguration::new(mtm) };
    unsafe { conf.setSnapshotWidth(Some(&NSNumber::new_f64(pts.round()))) };
    let done = RcBlock::new(move |img: *mut NSImage, err: *mut NSError| {
        // a dropped snap's late answer leaves a newer one's mark
        let _ = busy.compare_exchange(now, 0, Ordering::AcqRel, Ordering::Acquire);
        let cg = unsafe { img.as_ref() }.and_then(|i| unsafe {
            i.CGImageForProposedRect_context_hints(std::ptr::null_mut(), None, None)
        });
        match cg {
            Some(img) => {
                let _ = tx.send(Frame {
                    img,
                    at: SystemTime::now(),
                });
            }
            None if loud => {
                let why = unsafe { err.as_ref() }.map_or_else(
                    || "no image".into(),
                    |e| e.localizedDescription().to_string(),
                );
                post(Ev::Rec(patch(
                    json!({"error": format!("The snapshot failed: {why}")}),
                )));
            }
            None => {}
        }
    });
    unsafe { web.takeSnapshotWithConfiguration_completionHandler(Some(&conf), &done) };
}

fn patch(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(o) => o,
        _ => Map::new(),
    }
}

/// a snap each `every`; a change of rate counts from now
fn timer(every_ms: &AtomicU64) {
    let mut at = 0u64;
    let mut next = Instant::now();
    loop {
        std::thread::sleep(Duration::from_millis(100));
        let e = every_ms.load(Ordering::Relaxed);
        if e != at {
            at = e;
            next = Instant::now();
        }
        if e > 0 && Instant::now() >= next {
            next = Instant::now() + Duration::from_millis(e);
            post(Ev::Snap);
        }
    }
}

/// a clip tick each `us` µs, on a deadline (no drift); idle while 0
fn clip_timer(us: &AtomicU64) {
    let mut next = Instant::now();
    loop {
        let u = us.load(Ordering::Relaxed);
        if u == 0 {
            std::thread::sleep(Duration::from_millis(50));
            next = Instant::now();
            continue;
        }
        let now = Instant::now();
        if next > now {
            std::thread::sleep(next - now);
        }
        // behind by more than a frame: skip ahead, the writer fills the gap
        next = (next + Duration::from_micros(u)).max(Instant::now());
        post(Ev::ClipSnap);
    }
}

/// The clip: ffmpeg to a hidden temp name, then renamed. Its own process group, so it finishes a hub's last clip.
const CLIP_SH: &str = r#"s=$4; w=${s%x*}; h=${s#*x}
"$3" -nostdin -loglevel error -y -f image2pipe -framerate "$5" -c:v mjpeg -i - -vf "scale=$w:$h:force_original_aspect_ratio=decrease,pad=$w:$h:(ow-iw)/2:(oh-ih)/2" -c:v libx264 -crf 20 -preset veryfast -threads 2 -pix_fmt yuv420p -movflags +faststart -f mp4 "$1" 2>"$1.log" || exit 1
mv "$1" "$2" && rm -f "$1.log""#;

/// frame n of a clip at `fps` that started at `t0`
fn clip_index(t0: SystemTime, at: SystemTime, fps: u64) -> u64 {
    let s = at.duration_since(t0).map_or(0.0, |d| d.as_secs_f64());
    (s * fps as f64).round() as u64
}

/// JPEGs into ffmpeg at a fixed rate: a late or skipped tick repeats the last frame, so the clip plays in real time
fn clip_writer(rx: &Receiver<Frame>, dir: &Path, fps: u64, t0: SystemTime) {
    use std::io::Write;
    let (y, mo, d, h, mi, sec) = local(t0);
    let name = format!("Clip {y:04}-{mo:02}-{d:02} {h:02}.{mi:02}.{sec:02}");
    let (out, tmp) = (dir.join(format!("{name}.mp4")), dir.join(format!(".{name}.mp4")));
    let fail = |e: String| post(Ev::Rec(patch(json!({"error": e}))));
    let Some(ff) = ffmpeg() else {
        fail("ffmpeg is not installed (brew install ffmpeg). No clip is saved.".into());
        return;
    };
    let mut child: Option<std::process::Child> = None;
    let (mut written, mut last): (u64, Vec<u8>) = (0, Vec::new());
    while let Ok(f) = rx.recv() {
        let Some(bytes) = jpeg(&f.img, CLIP_QUALITY) else { continue };
        if child.is_none() {
            // the first frame sets the canvas
            let (w, h) = (CGImage::width(Some(&f.img)), CGImage::height(Some(&f.img)));
            let _ = std::fs::create_dir_all(dir);
            let c = std::process::Command::new("/usr/bin/nice")
                .args(["-n", "10", "/bin/sh", "-c", CLIP_SH, "sh"])
                .arg(&tmp)
                .arg(&out)
                .arg(&ff)
                .arg(format!("{}x{}", w + w % 2, h + h % 2))
                .arg(fps.to_string())
                .stdin(std::process::Stdio::piped())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .process_group(0)
                .spawn();
            match c {
                Ok(c) => child = Some(c),
                Err(e) => return fail(format!("The clip did not start: {e}")),
            }
        }
        let Some(stdin) = child.as_mut().and_then(|c| c.stdin.as_mut()) else { return };
        let n = clip_index(t0, f.at, fps);
        let sec = written / fps;
        // the gap since the last frame gets that frame again; an early frame waits its turn as `last`
        let mut broke = false;
        while written < n && !last.is_empty() && !broke {
            broke = stdin.write_all(&last).is_err();
            written += 1;
        }
        if written <= n && !broke {
            broke = stdin.write_all(&bytes).is_err();
            written += 1;
        }
        if broke {
            break;
        }
        last = bytes;
        if written / fps != sec {
            post(Ev::Rec(patch(json!({"clipFrames": written}))));
        }
    }
    let Some(mut c) = child else { return };
    drop(c.stdin.take());
    let ok = c.wait().is_ok_and(|s| s.success());
    let p = if ok {
        json!({"clipFrames": written, "clipFile": out.to_string_lossy()})
    } else {
        let log = std::fs::read_to_string(tmp.with_extension("mp4.log")).unwrap_or_default();
        let tail = log.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("ffmpeg failed");
        json!({"error": format!("The clip failed: {tail}")})
    };
    post(Ev::Rec(patch(p)));
}

fn jpeg(img: &CGImage, quality: f64) -> Option<Vec<u8>> {
    autoreleasepool(|_| {
        let rep = NSBitmapImageRep::initWithCGImage(NSBitmapImageRep::alloc(), img);
        let q = NSNumber::new_f64(quality);
        let key: &NSString = unsafe { NSImageCompressionFactor };
        let props = NSDictionary::<NSString, AnyObject>::from_slices(&[key], &[&*q as &AnyObject]);
        let data =
            unsafe { rep.representationUsingType_properties(NSBitmapImageFileType::JPEG, &props) }?;
        Some(data.to_vec())
    })
}

fn sum(b: &[u8]) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    b.hash(&mut h);
    h.finish()
}

/// JPEG, drop a repeat, write into the hour's folder; a new hour rolls the past ones
fn writer(rx: &Receiver<Frame>, dir: &Path, fps: &AtomicU64) {
    let frames = dir.join(FRAMES);
    let mut hour = hour_key(SystemTime::now());
    roll(dir, &hour, fps.load(Ordering::Relaxed));
    let mut last_sum = None;
    let mut kept = count_jpgs(&frames.join(&hour));
    loop {
        let f = match rx.recv_timeout(Duration::from_secs(60)) {
            Ok(f) => Some(f),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        let now = f.as_ref().map_or_else(SystemTime::now, |f| f.at);
        let h = hour_key(now);
        if h != hour {
            hour = h;
            kept = count_jpgs(&frames.join(&hour));
            roll(dir, &hour, fps.load(Ordering::Relaxed));
        }
        let Some(f) = f else { continue };
        let at = now_ms();
        let Some(bytes) = jpeg(&f.img, QUALITY) else {
            post(Ev::Rec(patch(json!({"error": "The frame did not encode"}))));
            continue;
        };
        let s = sum(&bytes);
        if last_sum != Some(s) {
            last_sum = Some(s);
            if let Err(e) = keep(&frames.join(&hour), &f, &bytes) {
                post(Ev::Rec(patch(
                    json!({"error": format!("The frame is not saved: {e}")}),
                )));
                continue;
            }
            kept += 1;
        }
        post(Ev::Rec(patch(json!({"last": at, "frames": kept}))));
    }
}

fn count_jpgs(d: &Path) -> u64 {
    std::fs::read_dir(d).map_or(0, |r| {
        r.flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "jpg"))
            .count() as u64
    })
}

/// the hour's first frame sets the video's canvas (`size`, even)
fn keep(hour_dir: &Path, f: &Frame, bytes: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(hour_dir)?;
    let size = hour_dir.join("size");
    if !size.exists() {
        let (w, h) = (CGImage::width(Some(&f.img)), CGImage::height(Some(&f.img)));
        std::fs::write(&size, format!("{}x{}", w + w % 2, h + h % 2))?;
    }
    std::fs::write(hour_dir.join(frame_name(f.at)), bytes)
}

fn alive(pid: i32) -> bool {
    pid > 0 && unsafe { libc::kill(pid, 0) } == 0
}

/// ffmpeg to a temp name, rename (never over a video), then the frames go. Detached: it outlives the hub.
const ROLL_SH: &str = r#"cd "$1" || exit 1
s=$(cat size 2>/dev/null || echo 1280x800); w=${s%x*}; h=${s#*x}
"$3" -nostdin -loglevel error -y -framerate "$4" -pattern_type glob -i '*.jpg' -vf "scale=$w:$h:force_original_aspect_ratio=decrease,pad=$w:$h:(ow-iw)/2:(oh-ih)/2" -c:v libx264 -crf 30 -preset slow -threads 2 -pix_fmt yuv420p -movflags +faststart roll.mp4 2>error.log || exit 1
[ -s roll.mp4 ] || exit 1
o="$2.mp4"; i=2; while [ -e "$o" ]; do o="$2 $i.mp4"; i=$((i+1)); done
mv roll.mp4 "$o" && cd / && rm -rf "$1""#;

/// Each past hour: claimed by a move to `.rolling/` (a second hub never takes it), then one detached roll.
/// A `.rolling/` folder whose roll died rolls again.
pub fn roll(dir: &Path, hour: &str, fps: u64) {
    let (frames, rolling) = (dir.join(FRAMES), dir.join(ROLLING));
    let past: Vec<PathBuf> = std::fs::read_dir(&frames)
        .map(|r| {
            r.flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default();
    let past: Vec<PathBuf> = past
        .into_iter()
        .filter(|p| p.file_name().is_some_and(|n| n != hour))
        .collect();
    let Some(ff) = ffmpeg() else {
        if !past.is_empty() {
            post(Ev::Rec(patch(
                json!({"roll": "ffmpeg is not installed (brew install ffmpeg). The frames are kept."}),
            )));
        }
        return;
    };
    for p in past {
        if count_jpgs(&p) == 0 {
            let _ = std::fs::remove_dir_all(&p);
            continue;
        }
        let Some(name) = p.file_name() else { continue };
        let to = rolling.join(name);
        if std::fs::create_dir_all(&rolling).is_err() || to.exists() {
            continue;
        }
        let _ = std::fs::rename(&p, &to);
    }
    let claimed: Vec<PathBuf> = std::fs::read_dir(&rolling)
        .map(|r| {
            r.flatten()
                .map(|e| e.path())
                .filter(|p| p.is_dir())
                .collect()
        })
        .unwrap_or_default();
    for src in claimed {
        let pid = std::fs::read_to_string(src.join("pid"))
            .ok()
            .and_then(|s| s.trim().parse::<i32>().ok());
        if pid.is_some_and(alive) {
            continue;
        }
        let Some(name) = src.file_name().map(|n| n.to_string_lossy().into_owned()) else {
            continue;
        };
        let out = dir.join(format!("{name}.00"));
        let child = std::process::Command::new("/usr/bin/nice")
            .args(["-n", "15", "/bin/sh", "-c", ROLL_SH, "sh"])
            .arg(&src)
            .arg(&out)
            .arg(&ff)
            .arg(fps.to_string())
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .process_group(0)
            .spawn();
        let mut child = match child {
            Ok(c) => c,
            Err(e) => {
                post(Ev::Rec(patch(
                    json!({"roll": format!("The {name}:00 video did not start: {e}")}),
                )));
                continue;
            }
        };
        let _ = std::fs::write(src.join("pid"), child.id().to_string());
        std::thread::spawn(move || {
            let ok = child.wait().is_ok_and(|s| s.success());
            let why = if ok {
                Value::Null
            } else {
                let log = std::fs::read_to_string(src.join("error.log")).unwrap_or_default();
                let tail = log
                    .lines()
                    .rev()
                    .find(|l| !l.trim().is_empty())
                    .unwrap_or("ffmpeg failed");
                json!(format!("The {name}:00 video failed: {tail}"))
            };
            post(Ev::Rec(patch(json!({"roll": why}))));
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_value_off_the_choices_keeps_the_old_one() {
        let c = Cfg::default();
        let o = patch(json!({"on": true, "every": 7, "width": 1920, "fps": "30"}));
        let n = c.merged(&o);
        assert!(n.on);
        assert_eq!((n.every, n.width, n.fps), (5, 1920, 30));
    }

    #[test]
    fn a_missing_or_bad_file_is_the_defaults() {
        assert_eq!(load(Some(Path::new("/nonexistent/x.json"))), Cfg::default());
        let d = std::env::temp_dir().join(format!("hubrec-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join("r.json");
        std::fs::write(&f, b"[1]").unwrap();
        assert_eq!(load(Some(&f)), Cfg::default());
        let c = Cfg {
            on: true,
            every: 15,
            ..Cfg::default()
        };
        save(&f, &c).unwrap();
        assert_eq!(load(Some(&f)), c);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_clip_is_never_saved_on() {
        // the file has no clip state: a hub restart never starts one
        let c = Cfg::default().merged(&patch(json!({"clip": true, "clipFps": 60, "clipMax": 15})));
        assert_eq!((c.clip_fps, c.clip_max), (60, 15));
        assert!(!c.json().as_object().unwrap().contains_key("clip"));
        let off = Cfg::default().merged(&patch(json!({"clipFps": 25, "clipMax": 0})));
        assert_eq!((off.clip_fps, off.clip_max), (30, 5));
    }

    #[test]
    fn clip_frames_follow_the_clock() {
        let t0 = UNIX_EPOCH + Duration::from_secs(1_000);
        let at = |ms| t0 + Duration::from_millis(ms);
        assert_eq!(clip_index(t0, at(0), 30), 0);
        assert_eq!(clip_index(t0, at(1_000), 30), 30);
        assert_eq!(clip_index(t0, at(1_010), 60), 61);
        assert_eq!(clip_index(at(5), t0, 30), 0);
    }

    #[test]
    fn hour_and_frame_names_sort_in_time() {
        let t = UNIX_EPOCH + Duration::from_millis(1_764_840_000_123);
        let (k, f) = (hour_key(t), frame_name(t));
        assert_eq!(k.len(), "2026-12-04 09".len());
        assert!(f.ends_with("-123.jpg") && f.len() == "090000-123.jpg".len());
    }
}
