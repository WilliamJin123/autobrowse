//! The live hub (designs/2026-11-25-live-view.md §Hub): `overlay-host hub <sock> <page>`, one per Mac
//! user. One window shows every session's viewer (iframes in the hub page); a session can tear off to
//! its own window and dock back. It never activates itself; it never drives a page. Opened by a
//! person (`autobrowse hub`, Spotlight) its window shows behind the front app's and stays while it is open.
//! socket (JSON lines), session → hub: add, url, state, attention {why}, calm, clip, pick, front, moved;
//! any link: open
//! hub → session: hello {v,pid,build,on,watched}, watch, visible {on}, picked, opened, later, pause {held?}, pace {k}, back
//! hub page ipc: ready, watch, pause, pause-all, pace {k}, pace-all {k}, tear, dock, back, drag, zoom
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
    NSPasteboardTypeString, NSRequestUserAttentionType, NSRunningApplication, NSScreen, NSWindow,
    NSWindowCollectionBehavior, NSWindowStyleMask, NSWindowTitleVisibility,
};
use objc2_foundation::{NSObject, NSPoint, NSRect, NSSize, NSString};
use raw_window_handle::{
    AppKitWindowHandle, HandleError, HasWindowHandle, RawWindowHandle, WindowHandle,
};
use serde_json::{Map, Value, json};
use std::cell::RefCell;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::ptr::NonNull;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use wry::http::Response;
use wry::{WebView, WebViewBuilder};

const VERSION: u64 = 1;
/// the bundle's stamp (Contents/Resources/stamp): `autobrowse hub` spots a hub from an older build
static BUILD: std::sync::OnceLock<String> = std::sync::OnceLock::new();
/// For `hello` (the socket thread): the hub is on screen, and how many sessions a person may work in
/// (own windows, interactive sessions; an auto-opened run is none). A newer run restarts a stale hub
/// only when neither (live-hub.ts `renewStale`).
static ON: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static ATTENDED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
/// A line past this is not a session's: the link drops.
const LINE_MAX: u64 = 1_000_000;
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
            // Quit hides: sessions own their runs; the hub leaves on its own once they go
            with(|h| {
                h.opened = false;
                h.win.orderOut(None);
                h.visibility();
            });
            // NSTerminateCancel
            0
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
                if h.opened {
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
    hub_visible: bool,
    attention: isize,
    idle_since: Option<Instant>,
    /// a person opened the hub: it stays while its window does, sessions or not
    opened: bool,
    /// the hub fields of the person's settings.json, and the file's mtime when read
    prefs: Value,
    prefs_at: Option<std::time::SystemTime>,
    /// the speed Pace all set (null = each run's own); a session that joins later gets it too
    pace_all: Value,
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
        if self.attention != 0 {
            NSApplication::sharedApplication(self.mtm).cancelUserAttentionRequest(self.attention);
            self.attention = 0;
        }
        self.toast.orderOut(None);
        self.toast_for = None;
    }

    /// Each session's `visible`: its torn window's, else the hub window's.
    fn visibility(&mut self) {
        // NSWindowOcclusionStateVisible = 1 << 1
        let hub_on = self.shown && self.win.isVisible() && self.win.occlusionState().0 & 2 != 0;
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
                "id", "site", "kind", "profile", "lazy", "pausable", "back", "job",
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
                self.ask(&id, &why);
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

    /// The toast and the Dock bounce, named by site; text only.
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
        let app = NSApplication::sharedApplication(self.mtm);
        // a no-op while we are the active app: the person is already here
        if self.attention == 0 && !app.isActive() {
            self.attention = app.requestUserAttention(NSRequestUserAttentionType::CriticalRequest);
        }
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
                    json!({"t": "all", "rows": rows, "visible": self.hub_visible, "prefs": self.prefs, "pace": self.pace_all}),
                );
            }
            "watch" => self.tell(&id, json!({"t": "watch"})),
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

    fn tick(&mut self) {
        self.reprefs();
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

/// App and Edit menus only: without Edit, ⌘C/⌘V/⌘X/⌘A never reach the page; any other key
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
        vec![menu_item(
            mtm,
            "Hide Autobrowse Live",
            sel!(hide:),
            "h",
            false,
        )],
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
            let build = BUILD.get().map_or("", String::as_str);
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
    let opened = args.next().as_deref() == Some("open");
    serve_hub(sock, page_path, opened)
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
    serve_hub(sock, page, true)
}

fn serve_hub(sock: String, page_path: String, opened: bool) {
    if let Some(b) = std::path::Path::new(&page_path)
        .parent()
        .and_then(|d| std::fs::read_to_string(d.join("stamp")).ok())
    {
        let _ = BUILD.set(b.trim().to_string());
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
    if lock.try_lock().is_err() {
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
    let hub_page = std::fs::read(&page_path).unwrap_or_else(|e| {
        eprintln!("the hub page: {e}");
        std::process::exit(1)
    });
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
                .body(hub_page.clone().into())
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
            attention: 0,
            idle_since: Some(Instant::now()),
            opened,
            prefs: settings_path().map_or(json!({}), |p| read_prefs(&p)),
            prefs_at: settings_path()
                .and_then(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok()),
            pace_all: Value::Null,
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
}
