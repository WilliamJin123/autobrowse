//! The live hub (designs/2026-11-25-live-view.md §Hub): `overlay-host hub <sock> <page>`, one per Mac
//! user. One window shows every session's viewer (iframes in the hub page); a session can tear off to
//! its own window and dock back. It never activates itself; it never drives a page. Opened by a
//! person (`autobrowse hub`, Spotlight) its window shows behind the front app's and stays while it is open.
//! socket (JSON lines), session → hub: add, url, state, attention {why}, calm, clip, pick, front, moved;
//! any link: open
//! hub → session: hello {v,pid,build,on,attended}, watch, visible {on}, picked, opened, later, pause {held?}, pace {k}, back
//! hub page ipc: ready, watch, pause, pause-all, pace {k}, pace-all {k}, tear, dock, back, drag, zoom, feed-reply {source, id, value}, feed-act {source, id, act}
//! hub → page: all {rows, prefs, pace, feeds}, row, gone, show, visible, prefs, pace, clip, feeds {feeds}
//! pane ipc (an iframe; WebKit names its URL): clip-read, clip-write
//! torn window ipc: clip-read, clip-write, title, drag, zoom, hide, key
use block2::RcBlock;
use dispatch2::DispatchQueue;
use objc2::rc::{Retained, autoreleasepool};
use objc2::runtime::AnyObject;
use objc2::{MainThreadMarker, MainThreadOnly, class, define_class, msg_send, sel};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationOptions, NSApplicationActivationPolicy,
    NSBackingStoreType, NSColor, NSEventModifierFlags, NSMenu, NSMenuItem, NSPanel, NSPasteboard,
    NSPasteboardTypeString, NSRunningApplication, NSScreen, NSWindow, NSWindowCollectionBehavior,
    NSWindowStyleMask, NSWindowTitleVisibility,
};
use objc2_foundation::{NSObject, NSPoint, NSRect, NSSize, NSString};
use raw_window_handle::{
    AppKitWindowHandle, HandleError, HasWindowHandle, RawWindowHandle, WindowHandle,
};
use serde_json::{Map, Value, json};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::MetadataExt;
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::ptr::NonNull;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use wry::http::Response;
use wry::{WebView, WebViewBuilder, WebViewExtMacOS};

#[path = "hub_rec.rs"]
mod rec;

const VERSION: u64 = 1;
/// the bundle's stamp (Contents/Resources/stamp): `autobrowse hub` spots a hub from an older build
/// (a page-only Update swaps it in place)
static BUILD: std::sync::RwLock<String> = std::sync::RwLock::new(String::new());
/// the hub page the `abhub` scheme serves; a page-only Update swaps it
static HUB_HTML: std::sync::RwLock<Vec<u8>> = std::sync::RwLock::new(Vec::new());
/// a sum of this binary's file at start: the bundle's binary unchanged means Update only reloads the page
static EXE_SUM: std::sync::OnceLock<u64> = std::sync::OnceLock::new();

fn hub_build() -> String {
    BUILD.read().map(|b| b.clone()).unwrap_or_default()
}

fn hub_html() -> Vec<u8> {
    HUB_HTML.read().map(|h| h.clone()).unwrap_or_default()
}

/// The sum of a file's bytes; None when unreadable.
fn file_sum(p: &std::path::Path) -> Option<u64> {
    use std::hash::{Hash, Hasher};
    let bytes = std::fs::read(p).ok()?;
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    Some(h.finish())
}
/// The bundle's binary is this process's: an Update only reloads the pages. False: it restarts the app.
fn exe_same() -> bool {
    let exe = PAGE
        .get()
        .map(std::path::Path::new)
        .and_then(std::path::Path::parent)
        .and_then(std::path::Path::parent)
        .map(|c| c.join("MacOS").join(env!("CARGO_PKG_NAME")));
    matches!((exe.and_then(|e| file_sum(&e)), EXE_SUM.get()), (Some(a), Some(b)) if a == *b)
}

/// the bundle's hub.html: its folder holds the stamp a newer run installs (`Hub::update`)
static PAGE: std::sync::OnceLock<String> = std::sync::OnceLock::new();
/// For `hello` (the socket thread): the hub is on screen, and how many sessions a person may work in
/// (own windows, interactive sessions; an auto-opened run is none). A newer run restarts a stale hub
/// only when neither (live-hub.ts `renewStale`).
static ON: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static ATTENDED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
/// A line past this is not a session's: the link drops.
const LINE_MAX: u64 = 1_000_000;
/// A person's quit (⌘Q, Hard quit): `<sock>.quit` keeps runs from starting the hub until a person
/// opens it (live-hub.ts `quitMark`, WA-1825). Only the hub knows a person quit; an idle exit leaves none.
fn person_quit(sock: &str) {
    use std::os::unix::fs::OpenOptionsExt;
    let mark = format!("{sock}.quit");
    if let Ok(mut f) = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(&mark)
    {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let _ = writeln!(f, "{secs}");
    }
    let _ = std::fs::remove_file(sock);
}

/// The hub quits this long after it goes idle (`Hub::idle`).
const IDLE: Duration = Duration::from_secs(30);
/// toast window: two lines of reason; taller only for a longer one
const TOAST_H: f64 = 96.0;
const TOAST_MAX_H: f64 = 360.0;

enum Ev {
    Join(u64, UnixStream),
    Line(u64, Map<String, Value>),
    Leave(u64),
    /// the hub page's own frame
    Page(String),
    /// a pane: (its frame's URL, body)
    Pane(String, String),
    /// a torn-off window: (session id, body)
    Torn(String, String),
    Toast(String),
    Picked(u64, Value, Vec<String>),
    Tick,
    /// the recorder's timer: one frame of the hub page
    Snap,
    /// the clip's timer: one real-time frame
    ClipSnap,
    /// the recorder's threads: a frame, an error, a roll (`rec::Rec::patch`)
    Rec(Map<String, Value>),
}

struct ViewHandle(NonNull<std::ffi::c_void>);

impl HasWindowHandle for ViewHandle {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let raw = RawWindowHandle::AppKit(AppKitWindowHandle::new(self.0));
        Ok(unsafe { WindowHandle::borrow_raw(raw) })
    }
}

define_class!(
    // never key: a click on the toast must not take the person's keyboard
    #[unsafe(super(NSPanel))]
    #[thread_kind = MainThreadOnly]
    #[name = "AutobrowseHubToast"]
    struct Toast;

    impl Toast {
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key(&self) -> bool {
            false
        }

        #[unsafe(method(canBecomeMainWindow))]
        fn can_become_main(&self) -> bool {
            false
        }
    }
);

define_class!(
    // every window's delegate and the app's: close hides or docks back, a Dock click shows the hub
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "AutobrowseHubDelegate"]
    struct Delegate;

    impl Delegate {
        #[unsafe(method(windowShouldClose:))]
        fn should_close(&self, sender: &AnyObject) -> bool {
            let ptr = sender as *const AnyObject as usize;
            with(|h| {
                if h.win_ptr() == ptr {
                    // the sessions live on: the window only hides
                    h.opened = false;
                    h.win.orderOut(None);
                    h.visibility();
                } else if let Some(id) = h.torn_of(ptr) {
                    h.dock(&id);
                }
            });
            false
        }

        #[unsafe(method(windowDidChangeOcclusionState:))]
        fn occlusion(&self, _note: &AnyObject) {
            with(|h| h.visibility());
        }

        #[unsafe(method(applicationShouldTerminate:))]
        fn should_terminate(&self, _app: &AnyObject) -> usize {
            // hard quit: runs go on headless; lazy sessions rejoin a later hub
            with(|h| person_quit(&h.sock));
            std::process::exit(0)
        }

        #[unsafe(method(applicationDidFinishLaunching:))]
        fn launched(&self, _note: &AnyObject) {
            // sessions only now: a window ordered in before launch ends makes AppKit activate the app
            // (4 in 15 launches, measured); a waiting session sits in the socket's backlog
            if let Some(l) = LISTENER.with(|l| l.borrow_mut().take()) {
                serve(l);
            }
            // a person opened it: shown behind the front app, never activated (William 11-30)
            with(|h| {
                if h.relaunched {
                    // the person clicked Update: the same window, back in front
                    h.front(None);
                } else if h.opened {
                    h.show_back();
                }
            });
        }

        #[unsafe(method(applicationShouldHandleReopen:hasVisibleWindows:))]
        fn reopen(&self, _app: &AnyObject, _visible: bool) -> bool {
            // the person clicked the Dock icon: they asked for it
            with(|h| h.front(None));
            true
        }
    }
);

struct Torn {
    win: Retained<NSWindow>,
    web: WebView,
    visible: bool,
}

struct Session {
    conn: u64,
    out: UnixStream,
    /// the `add` fields
    add: Map<String, Value>,
    /// the viewer's address: http://127.0.0.1:<port>/…, or none (lazy, ended live view)
    url: Option<String>,
    state: Map<String, Value>,
    needs: String,
    moved: bool,
    since: u64,
    torn: Option<Torn>,
    /// the last `visible` sent
    seen: Option<bool>,
    /// the page holds this state's icons (`ICON_KEYS`)
    icons_sent: bool,
}

struct Hub {
    mtm: MainThreadMarker,
    sock: String,
    win: Retained<NSWindow>,
    web: WebView,
    toast: Retained<Toast>,
    toast_web: WebView,
    toast_page: String,
    toast_for: Option<String>,
    /// the toast page's own height: it grows to show the whole reason
    toast_h: f64,
    /// conn → session id
    conns: HashMap<u64, String>,
    /// pending writers before `add`
    fresh: HashMap<u64, UnixStream>,
    sessions: HashMap<String, Session>,
    order: Vec<String>,
    ready: bool,
    shown: bool,
    /// a film of the hub page outside the app (`rows` with `film`): runs stream as if the hub were on screen until then (ms)
    film_until: u64,
    /// last `live-mem.json` write (ms)
    mem_at: u64,
    /// the last reload of a big hidden page (ms)
    reload_at: u64,
    /// `tap` conns: a copy of each page message (a soak of hub.html outside the app replays it)
    taps: std::cell::RefCell<Vec<UnixStream>>,
    hub_visible: bool,
    idle_since: Option<Instant>,
    /// a person opened the hub: it stays while its window does, sessions or not
    opened: bool,
    /// the hub fields of the person's settings.json, and the file's mtime when read
    prefs: Value,
    prefs_at: Option<std::time::SystemTime>,
    /// the speed Pace all set (null = each run's own); a session that joins later gets it too
    pace_all: Value,
    /// the queue feeds (`feeds_dir`), as last read
    feeds: Feeds,
    /// a newer build sits in the bundle: the page shows Update (WA-1546)
    update: Option<String>,
    /// this hub replaced one on the person's Update: it comes front at launch
    relaunched: bool,
    /// the timelapse of this window (WA-1566)
    rec: rec::Rec,
    delegate: Retained<Delegate>,
}

thread_local! {
    static HUB: RefCell<Option<Hub>> = const { RefCell::new(None) };
    /// bound in `run`, served once launch ends
    static LISTENER: RefCell<Option<UnixListener>> = const { RefCell::new(None) };
}

/// A speed factor from the page: a positive finite number, else null (the base pace).
fn pace_k(o: &Map<String, Value>) -> Value {
    match o.get("k").and_then(Value::as_f64) {
        Some(k) if k.is_finite() && k > 0.0 && k != 1.0 => json!(k),
        _ => Value::Null,
    }
}

fn with(f: impl FnOnce(&mut Hub)) {
    HUB.with(|h| {
        if let Ok(mut h) = h.try_borrow_mut()
            && let Some(h) = h.as_mut()
        {
            f(h)
        }
    })
}

fn post(ev: Ev) {
    DispatchQueue::main().exec_async(move || autoreleasepool(|_| with(|h| h.on(ev))));
}

/// `live-mem.json` beside the socket: the hub's own memory, for the host's memory cap (`autobrowse load`)
const MEM_EVERY_MS: u64 = 10_000;
/// The hub page's WebContent over this (MB) while no one sees it: the page loads again, which frees
/// WebKit's graphics and malloc (468 → 113 MB, WA-1683). Settings `hubReloadMb` (0 = off).
const RELOAD_MB: u64 = 800;
/// No second reload sooner than this: a page that comes back big does not loop.
const RELOAD_GAP_MS: u64 = 10 * 60_000;

unsafe extern "C" {
    // libquarantine (libSystem): the app macOS blames for a process; WebKit's XPC helpers get their app's
    fn responsibility_get_pid_responsible_for_pid(pid: libc::pid_t) -> libc::pid_t;
}

/// phys_footprint (Activity Monitor's Memory: compressed and swapped pages too), bytes
fn footprint(pid: libc::pid_t) -> Option<u64> {
    let mut ri = std::mem::MaybeUninit::<libc::rusage_info_v4>::zeroed();
    let rc = unsafe { libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V4, ri.as_mut_ptr().cast()) };
    (rc == 0).then(|| unsafe { ri.assume_init() }.ri_phys_footprint)
}

/// One web view's WebKit helpers (WebContent, GPU, Networking) by WebKit SPI; None when this WebKit lacks it.
/// A pid of 0 is a helper not launched yet.
fn view_pids(web: &WebView) -> Option<Vec<libc::pid_t>> {
    let wk = web.webview();
    let v: &AnyObject = unsafe { &*Retained::as_ptr(&wk).cast::<AnyObject>() };
    unsafe {
        let has = |o: &AnyObject, s: objc2::runtime::Sel| -> bool { msg_send![o, respondsToSelector: s] };
        let conf: Retained<AnyObject> = msg_send![v, configuration];
        let pool: Retained<AnyObject> = msg_send![&conf, processPool];
        let store: Retained<AnyObject> = msg_send![&conf, websiteDataStore];
        if !(has(v, sel!(_webProcessIdentifier))
            && has(&pool, sel!(_gpuProcessIdentifier))
            && has(&store, sel!(_networkProcessIdentifier)))
        {
            return None;
        }
        let a: libc::pid_t = msg_send![v, _webProcessIdentifier];
        let b: libc::pid_t = msg_send![&pool, _gpuProcessIdentifier];
        let c: libc::pid_t = msg_send![&store, _networkProcessIdentifier];
        Some([a, b, c].into_iter().filter(|p| *p > 0).collect())
    }
}

/// The web view's WebContent pid; None when this WebKit lacks the SPI or it is not launched yet.
fn web_pid(web: &WebView) -> Option<libc::pid_t> {
    let wk = web.webview();
    let v: &AnyObject = unsafe { &*Retained::as_ptr(&wk).cast::<AnyObject>() };
    let has: bool = unsafe { msg_send![v, respondsToSelector: sel!(_webProcessIdentifier)] };
    let pid: libc::pid_t = if has {
        unsafe { msg_send![v, _webProcessIdentifier] }
    } else {
        0
    };
    (pid > 0).then_some(pid)
}

/// The hub and its WebKit helpers (parent pid 1, so no tree walk finds them): the pids its web views
/// name (`view_pids`). Without that SPI, a helper macOS blames on the hub's own blame; that also counts
/// other WebKit apps started from the same terminal (WA-1683).
fn live_procs(named: Option<Vec<libc::pid_t>>) -> Vec<(libc::pid_t, String, u64)> {
    let me = std::process::id() as libc::pid_t;
    let name_of = |pid: libc::pid_t| {
        let mut name = [0u8; 256];
        let len = unsafe { libc::proc_name(pid, name.as_mut_ptr().cast(), name.len() as u32) };
        String::from_utf8_lossy(&name[..len.max(0) as usize]).into_owned()
    };
    if let Some(mut pids) = named {
        pids.insert(0, me);
        pids.sort_unstable();
        pids.dedup();
        return pids.into_iter().filter_map(|p| footprint(p).map(|b| (p, name_of(p), b))).collect();
    }
    let blame = unsafe { responsibility_get_pid_responsible_for_pid(me) };
    let mut pids = vec![0 as libc::pid_t; 8192];
    let n = unsafe {
        libc::proc_listallpids(pids.as_mut_ptr().cast(), (pids.len() * size_of::<libc::pid_t>()) as libc::c_int)
    };
    let mut out = vec![];
    for &pid in pids.iter().take(n.max(0) as usize) {
        let name = name_of(pid);
        let ours = pid == me
            || (name.starts_with("com.apple.WebKit.")
                && blame > 0
                && unsafe { responsibility_get_pid_responsible_for_pid(pid) } == blame);
        if let (true, Some(b)) = (ours, footprint(pid)) {
            out.push((pid, name, b));
        }
    }
    out
}

fn write_live_mem(path: &Path, named: Option<Vec<libc::pid_t>>) -> std::io::Result<()> {
    let procs = live_procs(named);
    let mb = |b: u64| (b as f64 / 1048576.0).round() as u64;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(
        &tmp,
        json!({
            "v": 1,
            "at": now_ms(),
            "mb": mb(procs.iter().map(|p| p.2).sum()),
            "procs": procs.iter().map(|(pid, name, b)| json!({"pid": pid, "name": name, "mb": mb(*b)})).collect::<Vec<_>>(),
        })
        .to_string(),
    )?;
    std::fs::rename(tmp, path)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// `http://127.0.0.1:<port>/…` → `127.0.0.1:<port>`; anything else is no viewer of ours.
fn local_origin(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("http://127.0.0.1:")?;
    let port = rest.split(['/', '?', '#']).next()?;
    (!port.is_empty() && port.len() <= 5 && port.bytes().all(|b| b.is_ascii_digit()))
        .then(|| &url[7..7 + 10 + port.len()])
}

fn pasteboard_read() -> String {
    let pb = NSPasteboard::generalPasteboard();
    unsafe { pb.stringForType(NSPasteboardTypeString) }
        .map(|s| s.to_string())
        .unwrap_or_default()
}

fn pasteboard_write(text: &str) {
    let pb = NSPasteboard::generalPasteboard();
    pb.clearContents();
    unsafe { pb.setString_forType(&NSString::from_str(text), NSPasteboardTypeString) };
}

/// JSON for a `<script>` or an evaluated call: `<` never closes the script.
/// The person's autobrowse settings file: `SETTINGS_FILE`, else ~/.config/autobrowse/settings.json.
fn settings_path() -> Option<std::path::PathBuf> {
    let home = std::env::var_os("HOME").map(std::path::PathBuf::from);
    match std::env::var_os("SETTINGS_FILE") {
        Some(f) => {
            let f = f.to_string_lossy().into_owned();
            match (f.strip_prefix("~/"), home) {
                (Some(rest), Some(h)) => Some(h.join(rest)),
                _ => Some(f.into()),
            }
        }
        None => home.map(|h| h.join(".config/autobrowse/settings.json")),
    }
}

/// The hub's fields only (`hubLayout`, `hubAutoOpen`, `hubMaxPanes`, `hubMotion`); the page checks
/// each. A missing or bad file is no prefs.
fn read_prefs(path: &std::path::Path) -> Value {
    let Some(Value::Object(o)) = std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
    else {
        return json!({});
    };
    Value::Object(
        o.into_iter()
            .filter(|(k, _)| k.starts_with("hub"))
            .collect(),
    )
}

/// A row's tab icons: data URLs of up to 24 KB each. They ride a row only when they change (WA-1494).
const ICON_KEYS: [&str; 2] = ["icon", "icons"];

fn icons_changed(old: &Map<String, Value>, new: &Map<String, Value>) -> bool {
    ICON_KEYS.iter().any(|k| old.get(*k) != new.get(*k))
}

/// The row's state for the page: without icons, the page keeps the ones it has; with them, both
/// keys are there (null when none), so the page never keeps a stale icon.
fn page_state(state: &Map<String, Value>, icons: bool) -> Map<String, Value> {
    let mut st = state.clone();
    for k in ICON_KEYS {
        if icons {
            st.entry(k).or_insert(Value::Null);
        } else {
            st.remove(k);
        }
    }
    st
}

/// The queue feeds' folder (wren designs/2026-12-02-queue-feed.md §2): fixed, one `<source>.json` per producer.
fn feeds_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/state/feeds"))
}

/// `~/.local/state/feed-replies/<source>/<ms>-<h>.json`, temp then rename; `<h>` = FNV-1a 64 of the id (an id may hold "/")
/// body: {value} for a reply, {act} for an item action
fn feed_reply(source: &str, id: &str, body: (&str, &str)) -> std::io::Result<()> {
    let home = std::env::var_os("HOME").ok_or(std::io::ErrorKind::NotFound)?;
    let dir = PathBuf::from(home)
        .join(".local/state/feed-replies")
        .join(source);
    let h = id.bytes().fold(0xcbf29ce484222325u64, |h, b| {
        (h ^ b as u64).wrapping_mul(0x100000001b3)
    });
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let name = format!("{ms}-{h:016x}.json");
    let tmp = dir.join(format!(".{name}.tmp"));
    std::fs::create_dir_all(&dir)?;
    std::fs::write(
        &tmp,
        json!({"id": id, (body.0): body.1, "at": ms as u64}).to_string(),
    )?;
    std::fs::rename(&tmp, dir.join(name))
}

/// a feed source as a folder name: no path parts, no dot file
fn feed_source_ok(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && !s.starts_with('.')
}

/// A feed past this is no producer's: it shows as unreadable.
const FEED_MAX: u64 = 8_000_000;
/// The feed versions this page knows; another shows as one line.
const FEED_V: u64 = 1;

/// A file's identity at a look: a rename over it is a new inode, a write a new mtime.
type Seen = (SystemTime, u64, u64);

/// The feeds as last read. The folder's mtime moves on each producer's tmp-then-rename.
#[derive(Default)]
struct Feeds {
    /// the folder's mtime at the last look; none = no folder
    dir_at: Option<SystemTime>,
    files: BTreeMap<String, (Seen, Value)>,
    /// files read so far (tests: an unchanged folder reads none)
    reads: u64,
}

impl Feeds {
    /// One stat of the folder. Only when it moved: a stat per `*.json`, a read of each changed one.
    /// The changes: stem → feed, null for a file gone; none when nothing changed.
    fn poll(&mut self, dir: &Path) -> Option<Map<String, Value>> {
        let at = std::fs::metadata(dir).and_then(|m| m.modified()).ok();
        if at == self.dir_at {
            return None;
        }
        self.dir_at = at;
        let mut out = Map::new();
        let mut now = HashSet::new();
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(stem) = name.strip_suffix(".json") else {
                continue;
            };
            if stem.is_empty() || stem.starts_with('.') {
                continue;
            }
            let path = e.path();
            let Ok(m) = std::fs::metadata(&path) else {
                continue;
            };
            if !m.is_file() {
                continue;
            }
            let seen = (m.modified().unwrap_or(UNIX_EPOCH), m.ino(), m.len());
            now.insert(stem.to_string());
            if self.files.get(stem).is_some_and(|(s, _)| *s == seen) {
                continue;
            }
            self.reads += 1;
            let v = read_feed(&path, m.len());
            // the page holds the last one: only what changed goes (a careers feed is MBs, rewritten each minute)
            let send = match self.files.get(stem) {
                Some((_, was)) => feed_patch(was, &v),
                None => v.clone(),
            };
            self.files.insert(stem.to_string(), (seen, v));
            out.insert(stem.to_string(), send);
        }
        let gone: Vec<String> = self
            .files
            .keys()
            .filter(|k| !now.contains(*k))
            .cloned()
            .collect();
        for k in gone {
            self.files.remove(&k);
            out.insert(k, Value::Null);
        }
        (!out.is_empty()).then_some(out)
    }

    fn all(&self) -> Map<String, Value> {
        self.files
            .iter()
            .map(|(k, (_, v))| (k.clone(), v.clone()))
            .collect()
    }

    /// The host feed says paused, and is fresh: the hub stays up to say why (§4 option b).
    fn holds_open(&self, now: u64) -> bool {
        self.files
            .get("host")
            .is_some_and(|(_, v)| host_paused(v, now))
    }
}

/// A feed file as the page takes it; a bad one is `{error}`, so the page names it.
/// A feed as a change to the one the page holds: `{"$patch": {field: new value, or null = gone}}`.
/// A list of objects with unique string ids goes as `{"$ids", "$set"}`: its id order and only its new or changed objects.
fn feed_patch(was: &Value, now: &Value) -> Value {
    let (Value::Object(o), Value::Object(n)) = (was, now) else {
        return now.clone();
    };
    let mut p = Map::new();
    for (k, v) in n {
        match o.get(k) {
            Some(w) if w == v => {}
            Some(w) => {
                p.insert(k.clone(), list_patch(w, v).unwrap_or_else(|| v.clone()));
            }
            None => {
                p.insert(k.clone(), v.clone());
            }
        }
    }
    for k in o.keys().filter(|k| !n.contains_key(*k)) {
        p.insert(k.clone(), Value::Null);
    }
    json!({ "$patch": p })
}

/// each object's string `id`, when every item has one and none repeats
fn ids_of(v: &Value) -> Option<Vec<&str>> {
    let ids: Vec<&str> = v
        .as_array()?
        .iter()
        .map(|x| x.get("id")?.as_str())
        .collect::<Option<_>>()?;
    (ids.iter().collect::<HashSet<_>>().len() == ids.len()).then_some(ids)
}

fn list_patch(was: &Value, now: &Value) -> Option<Value> {
    let old: HashMap<&str, &Value> = ids_of(was)?.into_iter().zip(was.as_array()?).collect();
    let ids = ids_of(now)?;
    let set: Vec<&Value> = ids
        .iter()
        .zip(now.as_array()?)
        .filter(|(id, x)| old.get(*id) != Some(x))
        .map(|(_, x)| x)
        .collect();
    Some(json!({ "$ids": ids, "$set": set }))
}

fn read_feed(path: &Path, len: u64) -> Value {
    if len > FEED_MAX {
        return json!({"error": "too big"});
    }
    match std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
    {
        Some(v @ Value::Object(_)) => match feed_problem(&v) {
            Some(why) => json!({"error": why, "v": v.get("v"), "source": v.get("source"), "label": v.get("label")}),
            None => v,
        },
        _ => json!({"error": "not JSON"}),
    }
}

/// The contract (feed/queue-feed.mjs → queue-feed.schema.json), checked on v1 feeds only: another `v` says "update autobrowse".
fn feed_problem(v: &Value) -> Option<String> {
    static CHECK: std::sync::OnceLock<Option<jsonschema::Validator>> = std::sync::OnceLock::new();
    if v.get("v").and_then(Value::as_u64) != Some(FEED_V) {
        return None;
    }
    let check = CHECK.get_or_init(|| {
        let s = serde_json::from_str(include_str!("../../../feed/queue-feed.schema.json")).ok()?;
        jsonschema::validator_for(&s).ok()
    });
    let e = check.as_ref()?.iter_errors(v).next()?;
    let at = e.instance_path().to_string();
    let at = at.trim_start_matches('/').replace('/', ".");
    Some(format!("{}: {e}", if at.is_empty() { "feed" } else { &at }).chars().take(200).collect())
}

/// Fresh (now − updatedAt ≤ 3 × everySec) and paused, in a version we know. William's own pause
/// does not count: he set it, so the hub need not stay up to say why.
fn host_paused(v: &Value, now: u64) -> bool {
    if v.get("v").and_then(Value::as_u64) != Some(FEED_V)
        || v.pointer("/status/state").and_then(Value::as_str) != Some("paused")
        || v.get("pause").is_some_and(Value::is_string)
    {
        return false;
    }
    let every = v.get("everySec").and_then(Value::as_f64).unwrap_or(0.0);
    let Some(at) = v.get("updatedAt").and_then(Value::as_str).and_then(iso_ms) else {
        return false;
    };
    every.is_finite() && every > 0.0 && (now.saturating_sub(at) as f64) <= 3000.0 * every
}

/// `2026-12-02T15:41:46.107Z` (or `±HH:MM`) → ms since 1970; none for anything else. No date crate.
fn iso_ms(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    let num = |r: std::ops::Range<usize>| -> Option<i64> {
        let t = s.get(r)?;
        (!t.is_empty() && t.bytes().all(|c| c.is_ascii_digit())).then(|| t.parse().ok())?
    };
    if b.len() < 20
        || b[4] != b'-'
        || b[7] != b'-'
        || !matches!(b[10], b'T' | b't' | b' ')
        || b[13] != b':'
        || b[16] != b':'
    {
        return None;
    }
    let (y, mo, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (h, mi, sec) = (num(11..13)?, num(14..16)?, num(17..19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || sec > 60 {
        return None;
    }
    let mut i = 19;
    let mut ms = 0i64;
    if b.get(i) == Some(&b'.') {
        let start = i + 1;
        i = start;
        while b.get(i).is_some_and(u8::is_ascii_digit) {
            i += 1;
        }
        let frac = s.get(start..i)?;
        if frac.is_empty() {
            return None;
        }
        ms = format!("{:0<3}", &frac[..frac.len().min(3)]).parse().ok()?;
    }
    let off = match s.get(i..)? {
        "Z" | "z" => 0,
        t if t.len() == 6 && matches!(&t[..1], "+" | "-") && &t[3..4] == ":" => {
            let m = num(i + 1..i + 3)? * 60 + num(i + 4..i + 6)?;
            if &t[..1] == "+" { m } else { -m }
        }
        _ => return None,
    };
    // days from 1970-01-01 (Howard Hinnant's days_from_civil)
    let yy = if mo <= 2 { y - 1 } else { y };
    let era = yy.div_euclid(400);
    let yoe = yy - era * 400;
    let doy = (153 * (if mo > 2 { mo - 3 } else { mo + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let t = ((days * 24 + h) * 60 + mi - off) * 60 + sec;
    u64::try_from(t * 1000 + ms).ok()
}

fn js(v: &Value) -> String {
    v.to_string().replace('<', "\\u003c")
}

fn send(out: &mut UnixStream, v: &Value) {
    let _ = writeln!(out, "{v}");
}

impl Hub {
    fn win_ptr(&self) -> usize {
        Retained::as_ptr(&self.win) as usize
    }

    fn torn_of(&self, ptr: usize) -> Option<String> {
        self.sessions
            .iter()
            .find(|(_, s)| {
                s.torn
                    .as_ref()
                    .is_some_and(|t| Retained::as_ptr(&t.win) as usize == ptr)
            })
            .map(|(id, _)| id.clone())
    }

    /// To the hub page; dropped before it says `ready` (it asks for the whole list then).
    fn page(&self, v: Value) {
        self.taps
            .borrow_mut()
            .retain_mut(|t| writeln!(t, "{v}").is_ok());
        if self.ready {
            let _ = self
                .web
                .evaluate_script(&format!("window.hub&&hub.recv({})", js(&v)));
        }
    }

    fn row(&self, id: &str, icons: bool) -> Option<Value> {
        let s = self.sessions.get(id)?;
        let mut r = s.add.clone();
        r.insert("url".into(), json!(s.url));
        r.insert("state".into(), Value::Object(page_state(&s.state, icons)));
        r.insert("needs".into(), json!(s.needs));
        r.insert("moved".into(), json!(s.moved));
        r.insert("since".into(), json!(s.since));
        r.insert("torn".into(), json!(s.torn.is_some()));
        Some(Value::Object(r))
    }

    fn push_row(&mut self, id: &str) {
        if !self.ready {
            return;
        }
        let Some(s) = self.sessions.get_mut(id) else {
            return;
        };
        let icons = !std::mem::replace(&mut s.icons_sent, true);
        if let Some(r) = self.row(id, icons) {
            self.page(json!({"t": "row", "row": r}));
        }
    }

    /// A run's speed: to the session, and into its row (a lazy run sends no state until watched).
    fn set_pace(&mut self, id: &str, k: Value) {
        if let Some(s) = self.sessions.get_mut(id) {
            s.state.insert(
                "pace".into(),
                if k.is_null() { json!(1) } else { k.clone() },
            );
        }
        self.tell(id, json!({"t": "pace", "k": k}));
        self.push_row(id);
    }

    fn tell(&mut self, id: &str, v: Value) {
        if let Some(s) = self.sessions.get_mut(id) {
            send(&mut s.out, &v);
        }
    }

    /// A person opened the hub (`autobrowse hub`, Spotlight): the window behind the front app's,
    /// kept while it is open. ⌘Tab or the Dock brings it.
    fn show_back(&mut self) {
        self.opened = true;
        if !self.win.isVisible() {
            self.win.orderBack(None);
        }
        self.shown = true;
        self.visibility();
    }

    /// A run of a newer build installed it in the bundle (live-hub.ts `renewStale`, `openHub`): only a
    /// build the bundle's stamp now holds, never this hub's own.
    fn offer_update(&mut self, build: &str) {
        let own = hub_build();
        let staged = PAGE
            .get()
            .and_then(|p| std::path::Path::new(p).parent().map(|d| d.join("stamp")))
            .and_then(|f| std::fs::read_to_string(f).ok())
            .map(|b| b.trim().to_string())
            .unwrap_or_default();
        if build.is_empty()
            || build == own.as_str()
            || staged != build
            || self.update.as_deref() == Some(build)
        {
            return;
        }
        self.update = Some(build.to_string());
        self.page(json!({"t": "update", "build": build, "restart": !exe_same()}));
    }

    /// The person's Update. The bundle's binary unchanged (most builds: a page): the pages reload in
    /// this window, sessions stay linked. Else a successor from the bundle waits for the lock and comes
    /// front; runs rejoin it.
    fn relaunch(&mut self) {
        if self.reload_pages() {
            return;
        }
        let (Ok(exe), Some(page)) = (std::env::current_exe(), PAGE.get()) else {
            return;
        };
        let dir = std::path::Path::new(&self.sock).parent().map_or_else(
            || std::path::PathBuf::from("/"),
            std::path::Path::to_path_buf,
        );
        let spawned = std::process::Command::new(exe)
            .args(["hub", &self.sock, page, "open", "relaunch"])
            .current_dir(dir)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .process_group(0)
            .spawn();
        match spawned {
            Ok(_) => std::process::exit(0),
            Err(e) => self.page(json!({"t": "update-failed", "error": e.to_string()})),
        }
    }

    /// The new pages in place, when this binary is the bundle's; false: a relaunch must take it.
    fn reload_pages(&mut self) -> bool {
        let Some(page) = PAGE.get().map(std::path::PathBuf::from) else {
            return false;
        };
        if !exe_same() {
            return false;
        }
        let (Ok(html), Ok(toast)) = (
            std::fs::read(&page),
            std::fs::read_to_string(page.with_file_name("toast.html")),
        ) else {
            return false;
        };
        let stamp = std::fs::read_to_string(page.with_file_name("stamp")).unwrap_or_default();
        if let Ok(mut w) = HUB_HTML.write() {
            *w = html;
        }
        if let Ok(mut w) = BUILD.write() {
            *w = stamp.trim().to_string();
        }
        self.toast_page = toast;
        self.update = None;
        // the page says `ready` again and gets the whole list
        self.ready = false;
        let _ = self.web.load_url("abhub://localhost/");
        true
    }

    /// Only on the person's ask (toast Open, Dock click, a session's `front`): never on a page event.
    fn front(&mut self, id: Option<&str>) {
        NSRunningApplication::currentApplication()
            .activateWithOptions(NSApplicationActivationOptions::ActivateAllWindows);
        let torn = id
            .and_then(|id| self.sessions.get(id))
            .and_then(|s| s.torn.as_ref());
        if let Some(t) = torn {
            t.win.makeKeyAndOrderFront(None);
            // keys reach the page only through a first-responder webview
            let _ = t.web.focus();
        } else {
            self.win.makeKeyAndOrderFront(None);
            let _ = self.web.focus();
            self.shown = true;
            self.opened = true;
            if let Some(id) = id {
                self.page(json!({"t": "show", "id": id}));
            }
        }
        self.calm();
        self.visibility();
    }

    fn calm(&mut self) {
        self.toast.orderOut(None);
        self.toast_for = None;
    }

    /// Each session's `visible`: its torn window's, else the hub window's.
    fn visibility(&mut self) {
        // NSWindowOcclusionStateVisible = 1 << 1
        let hub_on = (self.shown && self.win.isVisible() && self.win.occlusionState().0 & 2 != 0)
            || now_ms() < self.film_until;
        ON.store(hub_on, std::sync::atomic::Ordering::Relaxed);
        if hub_on != self.hub_visible {
            self.hub_visible = hub_on;
            self.page(json!({"t": "visible", "on": hub_on}));
        }
        for s in self.sessions.values_mut() {
            let on = match s.torn.as_mut() {
                Some(t) => {
                    t.visible = t.win.isVisible() && t.win.occlusionState().0 & 2 != 0;
                    t.visible
                }
                None => hub_on,
            };
            if s.seen != Some(on) {
                s.seen = Some(on);
                send(&mut s.out, &json!({"t": "visible", "on": on}));
            }
        }
    }

    fn on(&mut self, ev: Ev) {
        match ev {
            Ev::Join(conn, out) => {
                self.fresh.insert(conn, out);
            }
            Ev::Line(conn, o) => self.line(conn, o),
            Ev::Leave(conn) => {
                self.fresh.remove(&conn);
                if let Some(id) = self.conns.remove(&conn)
                    && self.sessions.get(&id).is_some_and(|s| s.conn == conn)
                {
                    self.drop_session(&id);
                }
            }
            Ev::Page(s) => self.from_page(s),
            Ev::Pane(url, s) => self.from_pane(&url, s),
            Ev::Torn(id, s) => self.from_torn(&id, s),
            Ev::Toast(s) => self.from_toast(s),
            Ev::Picked(conn, id, paths) => {
                if let Some(sid) = self.conns.get(&conn).cloned() {
                    self.tell(&sid, json!({"t": "picked", "id": id, "paths": paths}));
                }
            }
            Ev::Tick => self.tick(),
            Ev::Snap => self
                .rec
                .snap(self.mtm, &self.web.webview(), &self.win, self.ready),
            Ev::ClipSnap => {
                let was = self.rec.clipping();
                self.rec
                    .clip_snap(self.mtm, &self.web.webview(), &self.win, self.ready);
                if was && !self.rec.clipping() {
                    self.page(json!({"t": "rec", "rec": self.rec.status()}));
                }
            }
            Ev::Rec(p) => {
                self.rec.patch(&p);
                self.page(json!({"t": "rec", "rec": self.rec.status()}));
            }
        }
    }

    fn drop_session(&mut self, id: &str) {
        if let Some(s) = self.sessions.remove(id)
            && let Some(t) = s.torn
        {
            t.win.orderOut(None);
        }
        self.order.retain(|x| x != id);
        if self.toast_for.as_deref() == Some(id) {
            self.calm();
        }
        self.page(json!({"t": "gone", "id": id}));
    }

    fn line(&mut self, conn: u64, o: Map<String, Value>) {
        let s = |k: &str| o.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        if s("t") == "add" {
            let Some(out) = self.fresh.remove(&conn) else {
                return;
            };
            let id = s("id");
            if id.is_empty() || id.len() > 200 {
                return;
            }
            // the same session on a new link: the old one is stale
            if self.sessions.contains_key(&id) {
                self.drop_session(&id);
            }
            let mut add = Map::new();
            for k in [
                "id", "site", "kind", "profile", "lazy", "pausable", "back", "job", "topic",
            ] {
                if let Some(v) = o.get(k) {
                    add.insert(k.into(), v.clone());
                }
            }
            self.conns.insert(conn, id.clone());
            self.sessions.insert(
                id.clone(),
                Session {
                    conn,
                    out,
                    add,
                    url: None,
                    state: Map::new(),
                    needs: String::new(),
                    moved: false,
                    since: now_ms(),
                    torn: None,
                    seen: None,
                    icons_sent: false,
                },
            );
            self.order.push(id.clone());
            if !self.pace_all.is_null() {
                let k = self.pace_all.clone();
                self.set_pace(&id, k);
            }
            let lazy = o.get("lazy").and_then(Value::as_bool) == Some(true);
            if !self.shown && !lazy {
                // behind every window: it opens in the background, the Dock icon brings it
                self.win.orderBack(None);
                self.shown = true;
            }
            self.push_row(&id);
            self.visibility();
            return;
        }
        if s("t") == "open" {
            // a person's ask from outside (a second launch, `autobrowse hub`)
            self.show_back();
            return;
        }
        if s("t") == "update" {
            self.offer_update(&s("build"));
            return;
        }
        if s("t") == "tap" {
            // every page message from now on, to this conn (same user-only socket)
            if let Some(out) = self.fresh.remove(&conn) {
                self.taps.borrow_mut().push(out);
            }
            return;
        }
        if s("t") == "rows" {
            // the page's `all`, for a hub page outside the app (a headless film of hub.html): same user-only socket the runs trust
            // film: n s (at most 120) of frames from every run, the hub hidden or not
            if let Some(n) = o.get("film").and_then(Value::as_u64) {
                self.film_until = now_ms() + n.min(120) * 1000;
                self.visibility();
            }
            if let Some(mut out) = self.fresh.remove(&conn) {
                let rows: Vec<Value> = self.order.iter().filter_map(|id| self.row(id, true)).collect();
                send(
                    &mut out,
                    &json!({"t": "all", "rows": rows, "visible": true, "prefs": self.prefs, "pace": self.pace_all, "feeds": self.feeds.all(), "rec": self.rec.status()}),
                );
            }
            return;
        }
        let Some(id) = self.conns.get(&conn).cloned() else {
            return;
        };
        match s("t").as_str() {
            "url" => {
                let url = o
                    .get("url")
                    .and_then(Value::as_str)
                    .filter(|u| local_origin(u).is_some())
                    .map(str::to_string);
                if let Some(sess) = self.sessions.get_mut(&id) {
                    sess.url = url.clone();
                    match (&sess.torn, &url) {
                        (Some(t), Some(u)) => {
                            let _ = t.web.load_url(u);
                        }
                        (Some(_), None) => {
                            if let Some(t) = sess.torn.take() {
                                t.win.orderOut(None);
                            }
                        }
                        _ => {}
                    }
                }
                self.push_row(&id);
            }
            "state" => {
                if let Some(sess) = self.sessions.get_mut(&id) {
                    let mut st = Map::new();
                    for k in [
                        "title", "url", "held", "agent", "icon", "flow", "tabs", "icons", "pace",
                    ] {
                        if let Some(v) = o.get(k) {
                            st.insert(k.into(), v.clone());
                        }
                    }
                    if icons_changed(&sess.state, &st) {
                        sess.icons_sent = false;
                    }
                    sess.state = st;
                }
                self.push_row(&id);
            }
            "attention" => {
                let why = s("why");
                if let Some(sess) = self.sessions.get_mut(&id) {
                    sess.needs = why.clone();
                }
                self.push_row(&id);
                // notify off (settings.json): the row shows it, nothing pops
                if !o.get("quiet").and_then(Value::as_bool).unwrap_or(false) {
                    self.ask(&id, &why);
                }
            }
            "calm" => {
                if let Some(sess) = self.sessions.get_mut(&id) {
                    sess.needs.clear();
                }
                self.push_row(&id);
                if self.toast_for.as_deref() == Some(id.as_str()) {
                    self.calm();
                }
            }
            "clip" => pasteboard_write(&s("text")),
            "pick" => self.pick(
                conn,
                o.get("id").cloned().unwrap_or(Value::Null),
                o.get("multiple").and_then(Value::as_bool).unwrap_or(false),
            ),
            "front" => self.front(Some(&id)),
            "moved" => {
                if let Some(sess) = self.sessions.get_mut(&id) {
                    sess.moved = true;
                    sess.url = None;
                    if let Some(t) = sess.torn.take() {
                        t.win.orderOut(None);
                    }
                    if let Some(b) = o.get("back") {
                        sess.add.insert("back".into(), b.clone());
                    }
                }
                self.push_row(&id);
            }
            _ => {}
        }
    }

    /// The toast, named by site; text only.
    fn ask(&mut self, id: &str, why: &str) {
        let site = self
            .sessions
            .get(id)
            .and_then(|s| s.add.get("site"))
            .and_then(Value::as_str)
            .unwrap_or("A session")
            .to_string();
        let data = js(&json!({"site": site, "why": why}));
        let _ = self
            .toast_web
            .load_html(&self.toast_page.replace("\"__TOAST__\"", &data));
        self.toast_for = Some(id.to_string());
        self.toast_h = TOAST_H;
        self.place_toast();
        self.toast.orderFrontRegardless();
        // no Dock bounce (William 12-08): the toast is the only signal
    }

    fn from_toast(&mut self, s: String) {
        let o: Value = serde_json::from_str(&s).unwrap_or(Value::Null);
        let Some(id) = self.toast_for.clone() else {
            return;
        };
        match o.get("t").and_then(Value::as_str) {
            Some("size") => {
                let h = o.get("h").and_then(Value::as_f64).unwrap_or(TOAST_H);
                self.toast_h = h.clamp(TOAST_H, TOAST_MAX_H);
                self.place_toast();
            }
            Some("open") => {
                self.front(Some(&id));
                self.tell(&id, json!({"t": "opened"}));
            }
            Some("later") => {
                // the bounce goes too: Later means not now
                self.calm();
                self.tell(&id, json!({"t": "later"}));
            }
            _ => {}
        }
    }

    fn from_page(&mut self, s: String) {
        let Ok(Value::Object(o)) = serde_json::from_str::<Value>(&s) else {
            return;
        };
        let id = o
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        match o.get("t").and_then(Value::as_str).unwrap_or("") {
            "ready" => {
                self.ready = true;
                let rows: Vec<Value> = self
                    .order
                    .iter()
                    .filter_map(|id| self.row(id, true))
                    .collect();
                for s in self.sessions.values_mut() {
                    s.icons_sent = true;
                }
                self.page(
                    json!({"t": "all", "rows": rows, "visible": self.hub_visible, "prefs": self.prefs, "pace": self.pace_all, "feeds": self.feeds.all(), "update": self.update, "updateRestart": self.update.is_some() && !exe_same(), "rec": self.rec.status()}),
                );
            }
            "watch" => self.tell(&id, json!({"t": "watch"})),
            "relaunch" => self.relaunch(),
            "rec" => {
                self.rec.set(&o);
                self.page(json!({"t": "rec", "rec": self.rec.status()}));
            }
            "rec-show" => self.rec.show(),
            "rec-clip" => {
                self.rec
                    .clip(o.get("on").and_then(Value::as_bool).unwrap_or(false));
                self.page(json!({"t": "rec", "rec": self.rec.status()}));
            }
            // a tab line in the sidebar: that tab to the front
            "tab" => {
                if let Some(n) = o.get("tab").and_then(Value::as_u64) {
                    self.tell(&id, json!({"t": "tab", "tab": n}));
                }
            }
            "pause" => {
                let mut m = json!({"t": "pause"});
                if let Some(h) = o.get("held").and_then(Value::as_bool) {
                    m["held"] = json!(h);
                }
                self.tell(&id, m);
            }
            // the page's canPause: an agent to hold, or a hold to lift; every one held → resume all
            "pause-all" => {
                let flag =
                    |s: &Session, k: &str| s.state.get(k).and_then(Value::as_bool) == Some(true);
                let hits: Vec<(String, bool)> = self
                    .sessions
                    .iter()
                    .filter(|(_, s)| s.add.get("pausable").and_then(Value::as_bool) == Some(true))
                    .filter(|(_, s)| flag(s, "agent") || flag(s, "held"))
                    .map(|(id, s)| (id.clone(), flag(s, "held")))
                    .collect();
                let hold = !hits.iter().all(|(_, held)| *held);
                for (id, _) in hits {
                    self.tell(&id, json!({"t": "pause", "held": hold}));
                }
            }
            // a run's speed; null = back to the base pace
            "pace" => {
                let k = pace_k(&o);
                self.set_pace(&id, k);
            }
            "pace-all" => {
                self.pace_all = pace_k(&o);
                let k = self.pace_all.clone();
                let ids: Vec<String> = self.sessions.keys().cloned().collect();
                for id in ids {
                    self.set_pace(&id, k.clone());
                }
                self.page(json!({"t": "pace", "k": k}));
            }
            "tear" => self.tear(&id),
            "dock" => self.dock(&id),
            "back" => self.tell(&id, json!({"t": "back"})),
            "drag" => {
                let app = NSApplication::sharedApplication(self.mtm);
                if let Some(e) = app.currentEvent() {
                    self.win.performWindowDragWithEvent(&e);
                }
            }
            "zoom" => self.win.zoom(None),
            // the sidebar's Hard quit = ⌘Q (should_terminate); no terminate: here, `with` is held
            "quit" => {
                person_quit(&self.sock);
                std::process::exit(0)
            }
            // the host's pause, memory cap and load limit (wren designs/2026-12-02-queue-feed.md §6); the agent watches the file
            "host-ctl" => {
                let pause = o
                    .get("pause")
                    .and_then(Value::as_str)
                    .filter(|p| *p == "soft" || *p == "hard");
                let mem = o.get("memMb").and_then(Value::as_f64).filter(|m| *m > 0.0);
                // a fixed load limit; null = auto (wren admission.ts autoStep)
                let load = o.get("load").and_then(Value::as_f64).filter(|m| *m > 0.0);
                if let Some(home) = std::env::var_os("HOME") {
                    let dir = PathBuf::from(home).join(".local/state/host-agent");
                    let tmp = dir.join("controls.json.tmp");
                    let body = json!({"pause": pause, "memMb": mem, "load": load}).to_string();
                    let _ = std::fs::create_dir_all(&dir)
                        .and_then(|_| std::fs::write(&tmp, body))
                        .and_then(|_| std::fs::rename(&tmp, dir.join("controls.json")));
                }
            }
            // an answer to a feed item (designs/2026-11-25-live-view.md §Hub redo, transport A): one file per reply, the producer consumes it
            "feed-reply" => {
                let source = o.get("source").and_then(Value::as_str).unwrap_or("");
                let item = o.get("id").and_then(Value::as_str).unwrap_or("");
                let value = o.get("value").and_then(Value::as_str).unwrap_or("");
                let ok = feed_source_ok(source)
                    && !item.is_empty()
                    && item.len() <= 512
                    && !value.trim().is_empty()
                    && value.len() <= 4000
                    && feed_reply(source, item, ("value", value)).is_ok();
                if !ok {
                    self.page(
                        json!({"t": "feed-reply", "source": source, "id": item, "ok": false}),
                    );
                }
            }
            // an item action the feed offered (`acts`), e.g. careers "drop": same folder, the producer does it
            "feed-act" => {
                let source = o.get("source").and_then(Value::as_str).unwrap_or("");
                let item = o.get("id").and_then(Value::as_str).unwrap_or("");
                let act = o.get("act").and_then(Value::as_str).unwrap_or("");
                let ok = feed_source_ok(source)
                    && !item.is_empty()
                    && item.len() <= 512
                    && (1..=32).contains(&act.len())
                    && act.bytes().all(|b| b.is_ascii_lowercase() || b == b'-')
                    && feed_reply(source, item, ("act", act)).is_ok();
                if !ok {
                    self.page(json!({"t": "feed-act", "source": source, "id": item, "ok": false}));
                }
            }
            // a queue job's posting: the default browser; web links only (no file:, no app schemes)
            "open-url" => {
                let url = o.get("url").and_then(Value::as_str).unwrap_or("");
                let lower = url.to_ascii_lowercase();
                if url.len() <= 4096
                    && (lower.starts_with("https://") || lower.starts_with("http://"))
                    && !url.chars().any(char::is_control)
                {
                    // reaped off the main thread: no zombie per click
                    let url = url.to_string();
                    std::thread::spawn(move || {
                        let _ = std::process::Command::new("/usr/bin/open")
                            .arg(url)
                            .status();
                    });
                }
            }
            _ => {}
        }
    }

    /// A pane's ask: its session is the one whose viewer has the frame's host and port.
    fn from_pane(&mut self, frame: &str, s: String) {
        let Some(origin) = local_origin(frame) else {
            return;
        };
        let Some(id) = self
            .sessions
            .iter()
            .find(|(_, x)| x.url.as_deref().and_then(local_origin) == Some(origin))
            .map(|(id, _)| id.clone())
        else {
            return;
        };
        let Ok(Value::Object(o)) = serde_json::from_str::<Value>(&s) else {
            return;
        };
        match o.get("t").and_then(Value::as_str).unwrap_or("") {
            "clip-read" => self.page(json!({"t": "clip", "id": id, "text": pasteboard_read()})),
            "clip-write" => pasteboard_write(o.get("text").and_then(Value::as_str).unwrap_or("")),
            _ => {}
        }
    }

    fn from_torn(&mut self, id: &str, s: String) {
        let Ok(Value::Object(o)) = serde_json::from_str::<Value>(&s) else {
            return;
        };
        let Some(t) = self.sessions.get(id).and_then(|x| x.torn.as_ref()) else {
            return;
        };
        match o.get("t").and_then(Value::as_str).unwrap_or("") {
            "clip-read" => {
                let text = js(&json!(pasteboard_read()));
                let _ = t
                    .web
                    .evaluate_script(&format!("window.live&&live.clip({text})"));
            }
            "clip-write" => pasteboard_write(o.get("text").and_then(Value::as_str).unwrap_or("")),
            "title" => t.win.setTitle(&NSString::from_str(
                o.get("text")
                    .and_then(Value::as_str)
                    .unwrap_or("autobrowse"),
            )),
            "drag" => {
                let app = NSApplication::sharedApplication(self.mtm);
                if let Some(e) = app.currentEvent() {
                    t.win.performWindowDragWithEvent(&e);
                }
            }
            "zoom" => t.win.zoom(None),
            // ⌘W in a torn window docks it back
            "hide" => self.dock(id),
            "key" => {
                let code = o.get("code").and_then(Value::as_str).unwrap_or("");
                let shift = o.get("shift").and_then(Value::as_bool).unwrap_or(false);
                match (code, shift) {
                    ("KeyT", true) => self.dock(id),
                    ("KeyP", true) => self.from_page(json!({"t": "pause-all"}).to_string()),
                    _ => {}
                }
            }
            _ => {}
        }
    }

    /// A session's own window: its webview loads the viewer directly.
    fn tear(&mut self, id: &str) {
        let Some(sess) = self.sessions.get(id) else {
            return;
        };
        if sess.torn.is_some() {
            return self.front(Some(id));
        }
        let Some(url) = sess.url.clone() else { return };
        let rect = self.win.frame();
        let r = NSRect::new(
            NSPoint::new(rect.origin.x + 40.0, rect.origin.y - 40.0),
            NSSize::new(
                rect.size.width.max(800.0) - 80.0,
                rect.size.height.max(600.0) - 40.0,
            ),
        );
        let win = window(self.mtm, r);
        unsafe {
            let _: () = msg_send![&win, setDelegate: &*self.delegate];
        }
        let sid = id.to_string();
        let web = match webview(
            &win.contentView().expect("content view"),
            false,
            move |b, _| Ev::Torn(sid.clone(), b),
        ) {
            Ok(w) => w,
            Err(e) => {
                eprintln!("the torn window's webview failed: {e}");
                return;
            }
        };
        let _ = web.load_url(&url);
        // the person asked for it: a torn window comes to the front
        NSRunningApplication::currentApplication()
            .activateWithOptions(NSApplicationActivationOptions::ActivateAllWindows);
        win.makeKeyAndOrderFront(None);
        let _ = web.focus();
        if let Some(sess) = self.sessions.get_mut(id) {
            sess.torn = Some(Torn {
                win,
                web,
                visible: true,
            });
            sess.seen = None;
        }
        self.push_row(id);
        self.visibility();
    }

    fn dock(&mut self, id: &str) {
        let Some(t) = self.sessions.get_mut(id).and_then(|s| s.torn.take()) else {
            return;
        };
        t.win.orderOut(None);
        if let Some(s) = self.sessions.get_mut(id) {
            s.seen = None;
        }
        self.push_row(id);
        self.page(json!({"t": "show", "id": id}));
        self.visibility();
    }

    /// The Mac open panel, as a sheet-less async panel: the hub keeps drawing while it is up.
    fn pick(&mut self, conn: u64, id: Value, multiple: bool) {
        unsafe {
            let panel: Retained<AnyObject> = msg_send![class!(NSOpenPanel), openPanel];
            let _: () = msg_send![&panel, setCanChooseFiles: true];
            let _: () = msg_send![&panel, setCanChooseDirectories: false];
            let _: () = msg_send![&panel, setAllowsMultipleSelection: multiple];
            let held = panel.clone();
            let done = RcBlock::new(move |r: isize| {
                // NSModalResponseOK
                let paths = if r == 1 {
                    let urls: Retained<AnyObject> = msg_send![&held, URLs];
                    let n: usize = msg_send![&urls, count];
                    (0..n)
                        .filter_map(|i| {
                            let u: Retained<AnyObject> = msg_send![&urls, objectAtIndex: i];
                            let p: Option<Retained<NSString>> = msg_send![&u, path];
                            p.map(|p| p.to_string())
                        })
                        .collect()
                } else {
                    Vec::new()
                };
                post(Ev::Picked(conn, id.clone(), paths));
            });
            let _: () = msg_send![&panel, beginWithCompletionHandler: &*done];
        }
    }

    /// No session, or only unwatched lazy runs while nobody sees the hub: parked desk
    /// browsers never keep it up.
    fn idle(&self) -> bool {
        if self.opened && (self.win.isVisible() || self.win.isMiniaturized()) {
            return false;
        }
        // the host claims nothing: stay up to say why; never shown or raised for it
        if self.feeds.holds_open(now_ms()) {
            return false;
        }
        let unwatched = self.sessions.values().all(|s| {
            s.add.get("lazy").and_then(Value::as_bool) == Some(true)
                && s.url.is_none()
                && s.torn.is_none()
        });
        self.sessions.is_empty() || (unwatched && !self.hub_visible)
    }

    /// settings.json changed: the page takes the new prefs (a stat a second)
    fn reprefs(&mut self) {
        let Some(path) = settings_path() else { return };
        let at = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
        if at == self.prefs_at {
            return;
        }
        self.prefs_at = at;
        let next = read_prefs(&path);
        if next != self.prefs {
            self.prefs = next;
            self.page(json!({"t": "prefs", "prefs": self.prefs}));
        }
    }

    /// A feed changed: the page takes only the changed ones (a stat a second; reads only on a change)
    fn refeeds(&mut self) {
        let Some(dir) = feeds_dir() else { return };
        if let Some(ch) = self.feeds.poll(&dir) {
            self.page(json!({"t": "feeds", "feeds": ch}));
        }
    }

    /// The hidden hub page over its cap loads again; it says `ready` and gets the whole list.
    fn reload_if_big(&mut self) {
        let cap = self
            .prefs
            .get("hubReloadMb")
            // settings.json holds strings (`autobrowse settings set`)
            .and_then(|v| v.as_u64().or_else(|| v.as_str()?.parse().ok()))
            .unwrap_or(RELOAD_MB);
        if cap == 0
            || self.hub_visible
            || now_ms() < self.film_until
            || now_ms() < self.reload_at + RELOAD_GAP_MS
        {
            return;
        }
        let Some(pid) = web_pid(&self.web) else {
            return;
        };
        if footprint(pid).unwrap_or(0) / 1_048_576 < cap {
            return;
        }
        self.reload_at = now_ms();
        self.ready = false;
        let _ = self.web.load_url("abhub://localhost/");
    }

    fn tick(&mut self) {
        if self.film_until != 0 && now_ms() >= self.film_until {
            self.film_until = 0;
            self.visibility();
        }
        self.reprefs();
        self.refeeds();
        if now_ms() >= self.mem_at + MEM_EVERY_MS {
            self.mem_at = now_ms();
            let views = [&self.web, &self.toast_web]
                .into_iter()
                .chain(self.sessions.values().filter_map(|s| s.torn.as_ref().map(|t| &t.web)));
            let named = views.map(view_pids).collect::<Option<Vec<_>>>().map(|v| v.concat());
            let _ = write_live_mem(&std::path::Path::new(&self.sock).with_file_name("live-mem.json"), named);
            self.reload_if_big();
        }
        let attended = self
            .sessions
            .values()
            .filter(|s| {
                s.torn.is_some() || (s.url.is_some() && s.add.get("lazy") != Some(&json!(true)))
            })
            .count();
        ATTENDED.store(attended, std::sync::atomic::Ordering::Relaxed);
        if !self.idle() {
            self.idle_since = None;
            return;
        }
        if self.idle_since.get_or_insert_with(Instant::now).elapsed() >= IDLE {
            let _ = std::fs::remove_file(&self.sock);
            std::process::exit(0);
        }
    }

    /// Top right of the screen the hub is on, under the menu bar.
    fn place_toast(&self) {
        let screen = self.win.screen().or_else(|| NSScreen::mainScreen(self.mtm));
        let Some(screen) = screen else { return };
        let v = screen.visibleFrame();
        let (w, h) = (380.0, self.toast_h);
        let r = NSRect::new(
            NSPoint::new(
                v.origin.x + v.size.width - w - 12.0,
                v.origin.y + v.size.height - h - 12.0,
            ),
            NSSize::new(w, h),
        );
        self.toast.setFrame_display(r, true);
    }
}

fn menu_item(
    mtm: MainThreadMarker,
    title: &str,
    action: objc2::runtime::Sel,
    key: &str,
    shift: bool,
) -> Retained<NSMenuItem> {
    let it = unsafe {
        NSMenuItem::initWithTitle_action_keyEquivalent(
            NSMenuItem::alloc(mtm),
            &NSString::from_str(title),
            Some(action),
            &NSString::from_str(key),
        )
    };
    if shift {
        it.setKeyEquivalentModifierMask(
            NSEventModifierFlags::Command | NSEventModifierFlags::Shift,
        );
    }
    it
}

/// App (Hide, Quit) and Edit menus only: without Edit, ⌘C/⌘V/⌘X/⌘A never reach the page; any other key
/// equivalent would eat the viewer's and the hub's keys.
fn menus(mtm: MainThreadMarker, app: &NSApplication) {
    let bar = NSMenu::new(mtm);
    let sub = |title: &str, items: Vec<Retained<NSMenuItem>>| {
        let m = NSMenu::initWithTitle(NSMenu::alloc(mtm), &NSString::from_str(title));
        for i in items {
            m.addItem(&i);
        }
        let holder = NSMenuItem::new(mtm);
        holder.setSubmenu(Some(&m));
        bar.addItem(&holder);
    };
    sub(
        "Autobrowse Live",
        vec![
            menu_item(mtm, "Hide Autobrowse Live", sel!(hide:), "h", false),
            NSMenuItem::separatorItem(mtm),
            menu_item(mtm, "Quit Autobrowse Live", sel!(terminate:), "q", false),
        ],
    );
    sub(
        "Edit",
        vec![
            menu_item(mtm, "Undo", sel!(undo:), "z", false),
            menu_item(mtm, "Redo", sel!(redo:), "z", true),
            NSMenuItem::separatorItem(mtm),
            menu_item(mtm, "Cut", sel!(cut:), "x", false),
            menu_item(mtm, "Copy", sel!(copy:), "c", false),
            menu_item(mtm, "Paste", sel!(paste:), "v", false),
            menu_item(mtm, "Select All", sel!(selectAll:), "a", false),
        ],
    );
    app.setMainMenu(Some(&bar));
}

fn window(mtm: MainThreadMarker, rect: NSRect) -> Retained<NSWindow> {
    let style = NSWindowStyleMask::Titled
        | NSWindowStyleMask::Closable
        | NSWindowStyleMask::Miniaturizable
        | NSWindowStyleMask::Resizable
        | NSWindowStyleMask::FullSizeContentView;
    let win: Retained<NSWindow> = unsafe {
        msg_send![NSWindow::alloc(mtm), initWithContentRect: rect, styleMask: style,
            backing: NSBackingStoreType::Buffered, defer: false]
    };
    unsafe { win.setReleasedWhenClosed(false) };
    win.setTitle(&NSString::from_str("autobrowse"));
    win.setTitlebarAppearsTransparent(true);
    win.setTitleVisibility(NSWindowTitleVisibility::Hidden);
    win.setMinSize(NSSize::new(480.0, 360.0));
    win.setFrame_display(rect, false);
    win
}

/// A webview in `view`; its ipc handler gets the body and the sending frame's URL.
fn webview(
    view: &objc2_app_kit::NSView,
    transparent: bool,
    ipc: impl Fn(String, String) -> Ev + 'static,
) -> wry::Result<WebView> {
    let handle = ViewHandle(NonNull::from(view).cast());
    WebViewBuilder::new()
        .with_transparent(transparent)
        .with_focused(false)
        .with_accept_first_mouse(true)
        .with_ipc_handler(move |req| {
            let uri = req.uri().to_string();
            post(ipc(req.into_body(), uri))
        })
        .build(&handle)
}

/// The socket: one connection per session; `hello` first, then JSON lines both ways.
fn serve(listener: UnixListener) {
    std::thread::spawn(move || {
        let mut n: u64 = 0;
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            n += 1;
            let conn = n;
            let build = hub_build();
            let hello = json!({
                "t": "hello", "v": VERSION, "pid": std::process::id(), "build": build,
                "on": ON.load(std::sync::atomic::Ordering::Relaxed),
                "attended": ATTENDED.load(std::sync::atomic::Ordering::Relaxed),
            });
            let _ = stream.set_write_timeout(Some(Duration::from_secs(1)));
            send(&mut stream, &hello);
            let Ok(out) = stream.try_clone() else {
                continue;
            };
            post(Ev::Join(conn, out));
            std::thread::spawn(move || {
                let mut r = BufReader::new(stream);
                let mut line = Vec::with_capacity(4096);
                loop {
                    line.clear();
                    match (&mut r).take(LINE_MAX).read_until(b'\n', &mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) if line.last() != Some(&b'\n') => break,
                        Ok(_) => {
                            if let Ok(Value::Object(o)) = serde_json::from_slice(&line) {
                                post(Ev::Line(conn, o));
                            }
                        }
                    }
                }
                post(Ev::Leave(conn));
            });
        }
    });
}

/// `overlay-host hub <sock> <page> [open]`: a session starts it; `open` is a person's (`autobrowse hub`).
pub fn run() {
    let mut args = std::env::args().skip(2);
    let (Some(sock), Some(page_path)) = (args.next(), args.next()) else {
        eprintln!("usage: overlay-host hub <sock> <page> [open]");
        std::process::exit(2)
    };
    let flags: Vec<String> = args.collect();
    let has = |f: &str| flags.iter().any(|a| a == f);
    serve_hub(sock, page_path, has("open"), has("relaunch"))
}

/// A person launched the app (Spotlight, the Dock, `open`): the socket in its fixed place, the pages
/// from the bundle; a hub already up is asked to come front.
pub fn open() {
    let Some(home) = std::env::var_os("HOME") else {
        eprintln!("the hub: HOME is unset");
        std::process::exit(1)
    };
    let dir = std::path::Path::new(&home).join("Library/Caches/autobrowse/live");
    let _ = std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir);
    let sock = dir
        .join(format!("hub-{VERSION}.sock"))
        .to_string_lossy()
        .into_owned();
    // <app>/Contents/MacOS/overlay-host → <app>/Contents/Resources/hub.html
    let page = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent()?.parent().map(|c| c.join("Resources/hub.html")))
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    serve_hub(sock, page, true, false)
}

fn serve_hub(sock: String, page_path: String, opened: bool, relaunched: bool) {
    let _ = PAGE.set(page_path.clone());
    if let Some(b) = std::path::Path::new(&page_path)
        .parent()
        .and_then(|d| std::fs::read_to_string(d.join("stamp")).ok())
        && let Ok(mut w) = BUILD.write()
    {
        *w = b.trim().to_string();
    }
    // one hub per user: the lock lives as long as this process
    let lock = match std::fs::File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(format!("{sock}.lock"))
    {
        Ok(f) => f,
        Err(e) => {
            eprintln!("the hub lock: {e}");
            std::process::exit(1)
        }
    };
    // a relaunch: the old hub exits right after the spawn
    let tries = if relaunched { 50 } else { 1 };
    let held = (0..tries).any(|i| {
        if i > 0 {
            std::thread::sleep(Duration::from_millis(100));
        }
        lock.try_lock().is_ok()
    });
    if !held {
        // another hub serves this socket: a person's launch asks it to come front
        if opened && let Ok(mut s) = UnixStream::connect(&sock) {
            let _ = s.write_all(b"{\"t\":\"open\"}\n");
        }
        std::process::exit(0)
    }
    // a socket left by a dead hub; only the lock holder may remove it
    let _ = std::fs::remove_file(&sock);
    let listener = match UnixListener::bind(&sock) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("the hub socket: {e}");
            std::process::exit(1)
        }
    };
    let _ = std::fs::set_permissions(&sock, std::fs::Permissions::from_mode(0o600));
    if let Some(sum) = std::env::current_exe().ok().and_then(|e| file_sum(&e)) {
        let _ = EXE_SUM.set(sum);
    }
    let hub_page = std::fs::read(&page_path).unwrap_or_else(|e| {
        eprintln!("the hub page: {e}");
        std::process::exit(1)
    });
    if let Ok(mut w) = HUB_HTML.write() {
        *w = hub_page;
    }
    let toast_path = std::path::Path::new(&page_path).with_file_name("toast.html");
    let toast_page = std::fs::read_to_string(&toast_path).unwrap_or_default();

    let mtm = MainThreadMarker::new().expect("main thread");
    let app = NSApplication::sharedApplication(mtm);
    // Regular: a Dock icon (to bounce, to click); nothing here calls activate on launch
    app.setActivationPolicy(NSApplicationActivationPolicy::Regular);
    menus(mtm, &app);

    let rect = NSScreen::mainScreen(mtm)
        .map(|s| s.visibleFrame())
        .unwrap_or(NSRect::new(
            NSPoint::new(0.0, 0.0),
            NSSize::new(1280.0, 860.0),
        ));
    let win = window(mtm, rect);

    let toast: Retained<Toast> = unsafe {
        msg_send![Toast::alloc(mtm),
            initWithContentRect: NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(380.0, 96.0)),
            styleMask: NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel,
            backing: NSBackingStoreType::Buffered, defer: false]
    };
    unsafe { toast.setReleasedWhenClosed(false) };
    toast.setOpaque(false);
    toast.setBackgroundColor(Some(&NSColor::clearColor()));
    toast.setHasShadow(true);
    toast.setHidesOnDeactivate(false);
    toast.setFloatingPanel(true);
    // NSStatusWindowLevel: over every app's windows, under menus
    toast.setLevel(25);
    toast.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );

    // the hub page on its own scheme: its panes' origins stay the sessions' own
    let view = win.contentView().expect("content view");
    let handle = ViewHandle(NonNull::from(&*view).cast());
    let web = WebViewBuilder::new()
        .with_focused(false)
        .with_accept_first_mouse(true)
        .with_custom_protocol("abhub".into(), move |_id, _req| {
            Response::builder()
                .header("content-type", "text/html; charset=utf-8")
                .header(
                    "content-security-policy",
                    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; \
                     img-src data:; frame-src http://127.0.0.1:*",
                )
                .body(hub_html().into())
                .unwrap_or_default()
        })
        .with_ipc_handler(|req| {
            let uri = req.uri().to_string();
            let body = req.into_body();
            // the hub page, or a pane: WebKit names the sending frame
            post(if uri.starts_with("abhub://") {
                Ev::Page(body)
            } else {
                Ev::Pane(uri, body)
            })
        })
        .with_url("abhub://localhost/")
        .build(&handle);
    let toast_web = webview(&toast.contentView().expect("toast view"), true, |b, _| {
        Ev::Toast(b)
    });
    let (web, toast_web) = match (web, toast_web) {
        (Ok(a), Ok(b)) => (a, b),
        (Err(e), _) | (_, Err(e)) => {
            eprintln!("the hub webview failed: {e}");
            std::process::exit(1)
        }
    };

    let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(mtm), init] };
    unsafe {
        let _: () = msg_send![&win, setDelegate: &*delegate];
        let _: () = msg_send![&app, setDelegate: &*delegate];
    }
    HUB.with(|h| {
        *h.borrow_mut() = Some(Hub {
            mtm,
            sock: sock.clone(),
            win,
            web,
            toast,
            toast_web,
            toast_page,
            toast_for: None,
            toast_h: TOAST_H,
            conns: HashMap::new(),
            fresh: HashMap::new(),
            sessions: HashMap::new(),
            order: Vec::new(),
            ready: false,
            shown: false,
            hub_visible: false,
            idle_since: Some(Instant::now()),
            opened,
            prefs: settings_path().map_or(json!({}), |p| read_prefs(&p)),
            prefs_at: settings_path()
                .and_then(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok()),
            pace_all: Value::Null,
            feeds: Feeds::default(),
            update: None,
            relaunched,
            rec: rec::Rec::start(),
            film_until: 0,
            mem_at: 0,
            reload_at: 0,
            taps: std::cell::RefCell::new(Vec::new()),
            delegate,
        })
    });
    LISTENER.with(|l| *l.borrow_mut() = Some(listener));
    std::thread::spawn(|| {
        loop {
            std::thread::sleep(Duration::from_secs(1));
            post(Ev::Tick);
        }
    });
    // the lock is held until exit
    std::mem::forget(lock);
    app.run();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn st(v: Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn a_title_change_leaves_the_icons_out() {
        let a = st(json!({"title": "a", "icon": "data:x", "icons": ["data:x"]}));
        let b = st(json!({"title": "b", "icon": "data:x", "icons": ["data:x"]}));
        assert!(!icons_changed(&a, &b));
        assert_eq!(page_state(&b, false), st(json!({"title": "b"})));
        assert_eq!(page_state(&b, true), b);
        assert_eq!(
            page_state(&st(json!({"title": "c"})), true),
            st(json!({"title": "c", "icon": null, "icons": null}))
        );
    }

    #[test]
    fn a_new_icon_is_a_change() {
        let a = st(json!({"icon": "data:x", "icons": ["data:x"]}));
        let b = st(json!({"icon": "data:y", "icons": ["data:y"]}));
        assert!(icons_changed(&a, &b));
        assert!(icons_changed(&Map::new(), &st(json!({"icons": []}))));
    }

    /// a temp folder, gone at the end
    struct Tmp(PathBuf);
    impl Tmp {
        fn new(name: &str) -> Tmp {
            let p = std::env::temp_dir().join(format!("hub-feeds-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&p);
            std::fs::create_dir_all(&p).unwrap();
            Tmp(p)
        }
        /// as a producer writes: tmp, then rename
        fn put(&self, name: &str, body: &str) {
            let tmp = self.0.join(format!("{name}.tmp"));
            std::fs::write(&tmp, body).unwrap();
            std::fs::rename(&tmp, self.0.join(name)).unwrap();
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn an_unchanged_folder_is_one_stat_and_no_read() {
        let d = Tmp::new("quiet");
        d.put("host.json", r#"{"v":1,"source":"host"}"#);
        d.put("careers.json", r#"{"v":1,"source":"careers","items":[]}"#);
        std::fs::write(d.0.join("notes.txt"), "x").unwrap();
        let mut f = Feeds::default();
        let first = f.poll(&d.0).expect("first look reads both");
        assert_eq!(first.len(), 2);
        assert_eq!(first["host"]["source"], "host");
        assert_eq!(f.reads, 2);
        assert!(f.poll(&d.0).is_none());
        assert!(f.poll(&d.0).is_none());
        assert_eq!(f.reads, 2);
        // a write in place leaves the folder's mtime: still no read (producers rename)
        let before = std::fs::metadata(&d.0).unwrap().modified().unwrap();
        std::fs::write(d.0.join("host.json"), r#"{"v":1,"source":"host","x":1}"#).unwrap();
        if std::fs::metadata(&d.0).unwrap().modified().unwrap() == before {
            assert!(f.poll(&d.0).is_none());
            assert_eq!(f.reads, 2);
        }
    }

    #[test]
    fn a_rename_reads_only_that_file_and_a_removal_sends_null() {
        let d = Tmp::new("change");
        // valid v1 feeds: the contract check would read a bare body as an error
        let feed = |src: &str, n: u32| format!(r#"{{"v":1,"source":"{src}","label":"{src}","updatedAt":"2026-12-06T10:00:00Z","everySec":60,"items":[],"n":{n}}}"#);
        d.put("host.json", &feed("host", 1));
        d.put("careers.json", &feed("careers", 1));
        let mut f = Feeds::default();
        f.poll(&d.0).unwrap();
        d.put("host.json", &feed("host", 2));
        let ch = f.poll(&d.0).expect("host changed");
        assert_eq!(ch.keys().collect::<Vec<_>>(), ["host"]);
        // only what changed: the page holds the rest
        assert_eq!(ch["host"], json!({"$patch": {"n": 2}}));
        assert_eq!(f.reads, 3);
        std::fs::remove_file(d.0.join("careers.json")).unwrap();
        let ch = f.poll(&d.0).expect("careers went");
        assert_eq!(ch["careers"], Value::Null);
        assert_eq!(f.all().keys().collect::<Vec<_>>(), ["host"]);
        // a bad file is named, never dropped
        d.put("bad.json", "{half");
        assert_eq!(f.poll(&d.0).unwrap()["bad"], json!({"error": "not JSON"}));
    }

    #[test]
    fn a_changed_feed_goes_as_its_changes() {
        let was = json!({"label": "Careers", "gone": 1, "icons": {"a": "x"}, "done": [{"id": "1", "t": "a"}, {"id": "2", "t": "b"}], "runs": [1, 2]});
        let now = json!({"label": "Careers", "icons": {"a": "x"}, "done": [{"id": "3", "t": "c"}, {"id": "1", "t": "a"}, {"id": "2", "t": "B"}], "runs": [1, 3]});
        assert_eq!(
            feed_patch(&was, &now),
            json!({"$patch": {"gone": null, "runs": [1, 3], "done": {"$ids": ["3", "1", "2"], "$set": [{"id": "3", "t": "c"}, {"id": "2", "t": "B"}]}}})
        );
        // repeated ids: the whole list
        let dup = json!({"items": [{"id": "1"}, {"id": "1"}]});
        assert_eq!(feed_patch(&json!({"items": []}), &dup), json!({"$patch": dup}));
        // not an object (a broken file reads as an error object; a list): the whole value
        assert_eq!(feed_patch(&json!([1]), &json!({"a": 1})), json!({"a": 1}));
    }

    #[test]
    fn a_missing_folder_is_no_feeds() {
        let d = Tmp::new("gone");
        d.put("host.json", r#"{"v":1}"#);
        let mut f = Feeds::default();
        assert!(f.poll(&d.0.join("none")).is_none());
        assert_eq!(f.reads, 0);
        f.poll(&d.0).unwrap();
        let p = d.0.clone();
        drop(d);
        assert_eq!(f.poll(&p).unwrap()["host"], Value::Null);
        assert!(f.all().is_empty());
        assert!(f.poll(&p).is_none());
    }

    #[test]
    fn a_feed_that_breaks_the_contract_reads_as_an_error() {
        let d = Tmp::new("contract");
        let ok = r#"{"v":1,"source":"careers","label":"Careers","updatedAt":"2026-12-06T10:00:00Z","everySec":60,"items":[{"id":"a","title":"Stripe","extra":1}],"newField":true}"#;
        d.put("careers.json", ok);
        d.put("mail.json", r#"{"v":1,"source":"mail","label":"Mail","updatedAt":"2026-12-06T10:00:00Z","everySec":60,"items":[{"title":"no id"}]}"#);
        d.put("next.json", r#"{"v":2,"source":"next","anything":[1]}"#);
        let mut f = Feeds::default();
        let all = f.poll(&d.0).unwrap();
        assert_eq!(all["careers"]["items"][0]["extra"], 1); // added fields pass
        assert!(all["mail"]["error"].as_str().unwrap().starts_with("items.0:"), "{}", all["mail"]);
        assert_eq!(all["mail"]["label"], "Mail");
        assert_eq!(all["next"]["v"], 2); // another version: the page says "update autobrowse"
        assert!(all["next"].get("error").is_none());
    }

    #[test]
    fn reads_iso_times() {
        assert_eq!(iso_ms("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(iso_ms("2026-12-02T15:41:46.107Z"), Some(1_796_226_106_107));
        assert_eq!(
            iso_ms("2026-12-02T16:41:46.1+01:00"),
            Some(1_796_226_106_100)
        );
        assert_eq!(iso_ms("2024-02-29T00:00:00Z"), Some(1_709_164_800_000));
        for bad in [
            "",
            "2026-12-02",
            "2026-13-02T00:00:00Z",
            "2026-12-02T15:41:46",
            "2026-12-02T15:41:46.Z",
            "x026-12-02T15:41:46Z",
        ] {
            assert_eq!(iso_ms(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_fresh_paused_host_holds_the_hub_up() {
        let at = iso_ms("2026-12-02T15:41:46.107Z").unwrap();
        let host = |state: &str, v: u64| {
            json!({"v": v, "source": "host", "updatedAt": "2026-12-02T15:41:46.107Z", "everySec": 30,
                   "status": {"state": state, "why": null}})
        };
        assert!(host_paused(&host("paused", 1), at + 90_000));
        assert!(!host_paused(&host("paused", 1), at + 90_001));
        assert!(!host_paused(&host("running", 1), at + 1_000));
        assert!(!host_paused(&host("paused", 2), at + 1_000));
        // a clock behind the producer's is fresh
        assert!(host_paused(&host("paused", 1), at - 5_000));
        // William's own pause: the hub may quit
        let mut mine = host("paused", 1);
        mine["pause"] = json!("hard");
        assert!(!host_paused(&mine, at + 1_000));
        mine["pause"] = Value::Null;
        assert!(host_paused(&mine, at + 1_000));
        assert!(!host_paused(
            &json!({"v": 1, "status": {"state": "paused"}}),
            at
        ));
        let mut f = Feeds::default();
        assert!(!f.holds_open(at));
        f.files
            .insert("host".into(), ((UNIX_EPOCH, 0, 0), host("paused", 1)));
        assert!(f.holds_open(at + 1_000));
        f.files
            .insert("careers".into(), ((UNIX_EPOCH, 0, 0), host("paused", 1)));
        f.files.remove("host");
        assert!(
            !f.holds_open(at + 1_000),
            "only the host feed holds the hub"
        );
    }
}
