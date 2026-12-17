//! Hub B (designs/2026-12-05-hub-cpui-ab.md): the Live hub's queue surface in CPUI.
//! Reads ~/.local/state/feeds/*.json; read-only unless `--live-writes`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use base64::Engine;
use cpui::{App, Appearance, BaseColor, Bitmap, Color, IconName, Options, Rect, TableColumn, Theme, Ui};
use serde_json::{Value, json};

const PURPLE_L: u32 = 0x7c3aed;
const PURPLE_D: u32 = 0xb69cff;

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
enum View {
    Answers,
    InLine,
    Done,
    Mail,
}

fn feeds_dir() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".local/state/feeds")
}

fn dir_mtime(dir: &Path) -> Option<SystemTime> {
    std::fs::metadata(dir).and_then(|m| m.modified()).ok()
}

/// same file as hub_mac.rs feed_reply: path, name, body, temp then rename
fn feed_reply(source: &str, id: &str, value: &str) -> std::io::Result<()> {
    let home = std::env::var_os("HOME").ok_or(std::io::ErrorKind::NotFound)?;
    let dir = PathBuf::from(home).join(".local/state/feed-replies").join(source);
    let h = id
        .bytes()
        .fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    let ms = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    let name = format!("{ms}-{h:016x}.json");
    let tmp = dir.join(format!(".{name}.tmp"));
    std::fs::create_dir_all(&dir)?;
    std::fs::write(&tmp, json!({"id": id, "value": value, "at": ms as u64}).to_string())?;
    std::fs::rename(&tmp, dir.join(name))
}

/// a feed as the page takes it: bad file or unknown v = one line
fn read_feed(path: &Path) -> Result<Value, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("unreadable: {e}"))?;
    let v: Value = serde_json::from_str(&text).map_err(|e| format!("bad JSON: {e}"))?;
    match v.get("v").and_then(Value::as_i64) {
        Some(1) => Ok(v),
        other => Err(format!("feed version {other:?}, this hub knows 1")),
    }
}

fn s<'v>(v: &'v Value, k: &str) -> &'v str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}

fn ago(iso: &str) -> String {
    let Ok(t) = parse_iso(iso) else { return iso.to_string() };
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let d = now.saturating_sub(t);
    match d {
        0..60 => "now".into(),
        60..3600 => format!("{}m ago", d / 60),
        3600..86400 => format!("{}h ago", d / 3600),
        _ => format!("{}d ago", d / 86400),
    }
}

/// 2026-12-06T00:45:46.531Z → unix secs (UTC, no deps)
fn parse_iso(iso: &str) -> Result<u64, ()> {
    let n = |r: std::ops::Range<usize>| iso.get(r).and_then(|x| x.parse::<i64>().ok()).ok_or(());
    let (y, mo, d, h, mi, se) = (n(0..4)?, n(5..7)?, n(8..10)?, n(11..13)?, n(14..16)?, n(17..19)?);
    let (y2, m2) = if mo <= 2 { (y - 1, mo + 9) } else { (y, mo - 3) };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * m2 + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Ok((days * 86400 + h * 3600 + mi * 60 + se) as u64)
}

struct Hub {
    dir: PathBuf,
    seen: Option<SystemTime>,
    feeds: HashMap<String, Result<Value, String>>,
    icons: HashMap<String, Option<Bitmap>>,
    view: View,
    open: Option<String>,
    dark: bool,
    filter: String,
    drafts: HashMap<String, String>,
    live_writes: bool,
    watching: bool,
    side_w: f32,
}

impl Hub {
    fn new(live_writes: bool) -> Hub {
        let mut h = Hub {
            dir: feeds_dir(),
            seen: None,
            feeds: HashMap::new(),
            icons: HashMap::new(),
            view: View::Answers,
            open: None,
            dark: true,
            filter: String::new(),
            drafts: HashMap::new(),
            live_writes,
            watching: false,
            side_w: 220.0,
        };
        h.poll();
        h
    }

    /// one stat of the folder; re-read all only when it moved (producers tmp-then-rename)
    fn poll(&mut self) {
        let m = dir_mtime(&self.dir);
        if m.is_some() && m == self.seen {
            return;
        }
        self.seen = m;
        self.feeds.clear();
        let Ok(rd) = std::fs::read_dir(&self.dir) else { return };
        for e in rd.flatten() {
            let p = e.path();
            if let Some(stem) = p.file_name().and_then(|n| n.to_str()).and_then(|n| n.strip_suffix(".json")) {
                if !stem.starts_with('.') {
                    self.feeds.insert(stem.to_string(), read_feed(&p));
                }
            }
        }
        self.icons.clear();
    }

    fn feed(&self, k: &str) -> Option<&Value> {
        self.feeds.get(k).and_then(|r| r.as_ref().ok())
    }

    fn icon(&mut self, key: &str) -> Option<&Bitmap> {
        if !self.icons.contains_key(key) {
            let uri = self
                .feed("careers")
                .and_then(|f| f.get("icons"))
                .and_then(|i| i.get(key))
                .and_then(Value::as_str)
                .unwrap_or("");
            let bm = uri
                .strip_prefix("data:image/png;base64,")
                .and_then(|b| base64::engine::general_purpose::STANDARD.decode(b).ok())
                .and_then(|bytes| Bitmap::from_png(&bytes).ok());
            self.icons.insert(key.to_string(), bm);
        }
        self.icons.get(key).and_then(Option::as_ref)
    }

    fn items(&self, view: View) -> Vec<Value> {
        let q = self.filter.to_lowercase();
        let hit = |v: &Value| {
            q.is_empty()
                || s(v, "title").to_lowercase().contains(&q)
                || s(v, "sub").to_lowercase().contains(&q)
        };
        let from = |feed: &str, key: &str| -> Vec<Value> {
            self.feed(feed)
                .and_then(|f| f.get(key))
                .and_then(Value::as_array)
                .map(|a| a.iter().filter(|v| hit(v)).cloned().collect())
                .unwrap_or_default()
        };
        match view {
            View::Answers => from("careers", "items").into_iter().filter(|v| v.get("ask").is_some()).collect(),
            View::InLine => from("careers", "items").into_iter().filter(|v| v.get("ask").is_none()).collect(),
            View::Done => from("careers", "done"),
            View::Mail => from("careers-mail", "items"),
        }
    }

    fn purple(&self) -> Color {
        Color::hex(if self.dark { PURPLE_D } else { PURPLE_L })
    }

    fn header(&mut self, ui: &mut Ui<'_>) {
        let host = self.feed("host").cloned().unwrap_or(Value::Null);
        let load = host.get("load").and_then(Value::as_f64).unwrap_or(0.0);
        let limit = host.get("loadLimit").and_then(Value::as_f64).unwrap_or(30.0).max(1.0);
        let used = host.get("usedMb").and_then(Value::as_f64).unwrap_or(0.0);
        let mem = host.get("memMb").and_then(Value::as_f64).unwrap_or(1.0).max(1.0);
        let runs: u64 = host
            .get("runs")
            .and_then(Value::as_object)
            .map(|o| o.values().filter_map(Value::as_u64).sum())
            .unwrap_or(0);
        let lf = ui.animate("load", (load / limit).min(1.0) as f32);
        let mf = ui.animate("mem", (used / mem).min(1.0) as f32);
        ui.row().w_fill().px(16).py(10).gap(16).children(|ui| {
            ui.text("Queues").font_bold();
            ui.text_input(&mut self.filter).placeholder("Filter by company or role").icon(IconName::Search).w(260);
            ui.row().w_fill().children(|_| {});
            if runs > 0 {
                ui.text(format_args!("Live runs {runs}")).muted();
            }
            meter(ui, "Load", lf, format!("{load:.0} / {limit:.0}"));
            meter(ui, "Memory", mf, format!("{:.1} / {:.1} GB", used / 1024.0, mem / 1024.0));
            let icon = if self.dark { IconName::Sun } else { IconName::Moon };
            let tip = if self.dark { "Light mode" } else { "Dark mode" };
            if ui.button("").icon(icon).ghost().tooltip(tip).clicked() {
                self.dark = !self.dark;
                ui.set_appearance(if self.dark { Appearance::Dark } else { Appearance::Light });
            }
        });
        ui.separator();
    }

    fn sidebar(&mut self, ui: &mut Ui<'_>) {
        let counts: Vec<(View, &str, IconName, usize)> = [
            (View::Answers, "Needs answers", IconName::MessageCircle),
            (View::InLine, "In line", IconName::Clock),
            (View::Done, "Done", IconName::Check),
            (View::Mail, "High-prio mail", IconName::Mail),
        ]
        .into_iter()
        .map(|(v, l, i)| (v, l, i, self.items(v).len()))
        .collect();
        ui.column().w_fill().h_fill().p(8).gap(2).children(|ui| {
            ui.sidebar_label("Careers");
            for (v, label, icon, n) in counts {
                let it = ui.sidebar_item(&mut self.view, v, label).icon(icon);
                if n > 0 { it.badge(n); } else { it.response(); }
            }
            let bad: Vec<String> = self
                .feeds
                .iter()
                .filter_map(|(k, r)| r.as_ref().err().map(|e| format!("{k}: {e}")))
                .collect();
            for b in bad {
                ui.text(b).text_sm().text_color(Color::hex(0xdc2626));
            }
        });
    }

    fn row(&mut self, ui: &mut Ui<'_>, v: &Value) {
        let id = s(v, "id").to_string();
        let open = self.open.as_deref() == Some(id.as_str());
        let a = ui.animate(("open", &id), if open { 1.0 } else { 0.0 });
        let purple = self.purple();
        let reason = v
            .get("hold")
            .filter(|h| h.get("you").and_then(Value::as_bool).unwrap_or(false))
            .map(|h| s(h, "why").to_string())
            .filter(|w| !w.is_empty())
            .or_else(|| Some(s(v, "detail").to_string()).filter(|d| !d.is_empty() && self.view != View::Done));
        let icon_key = s(v, "icon").to_string();
        let has_icon = self.icon(&icon_key).is_some();
        let t = ui.theme();
        let bg = t.background.mix(t.muted, a);
        let row = ui.column().w_fill().px(12).py(8).gap(6).rounded_md().bg(bg).hover(|st| st.bg(t.muted));
        let (_, resp) = row.children_with_response(|ui| {
            ui.row().w_fill().gap(10).children(|ui| {
                if has_icon {
                    if let Some(bm) = self.icons.get(&icon_key).and_then(Option::as_ref) {
                        ui.image(bm).size(20, 20);
                    }
                } else {
                    ui.avatar(s(v, "title")).size(20);
                }
                ui.column().w_fill().gap(1).children(|ui| {
                    ui.text(s(v, "title")).font_bold().truncate();
                    ui.text(s(v, "sub")).muted().truncate();
                });
                if let Some(tier) = v.get("tier").and_then(Value::as_str) {
                    // the grade as its metal, as hub.html shows it
                    ui.badge(match tier {
                        "A" => "Gold",
                        "B" => "Silver",
                        "C" => "Bronze",
                        t => t,
                    });
                }
                let loc = v
                    .get("loc")
                    .and_then(Value::as_array)
                    .and_then(|l| l.first())
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if !loc.is_empty() {
                    ui.text(loc).muted().text_sm().w(110).truncate();
                }
                let pay = s(v, "pay");
                if !pay.is_empty() {
                    ui.text(pay).text_sm().w(110).truncate();
                }
                if let Some(at) = v.get("at").and_then(Value::as_str) {
                    ui.text(ago(at)).muted().text_sm();
                }
                ui.icon(if open { IconName::ChevronDown } else { IconName::ChevronRight }).text_color(t.muted_foreground);
            });
            if let Some(r) = &reason {
                // same purple in the row and the open detail
                if open {
                    ui.text(r).text_sm().text_color(purple);
                } else {
                    ui.text(r).text_sm().text_color(purple).truncate();
                }
            }
            if a > 0.01 {
                ui.column().w_fill().gap(8).opacity(a).children(|ui| self.detail(ui, v));
            }
        });
        if resp.clicked() {
            self.open = if open { None } else { Some(id) };
        }
    }

    fn detail(&mut self, ui: &mut Ui<'_>, v: &Value) {
        let id = s(v, "id").to_string();
        if let Some(ask) = v.get("ask") {
            let n = ask.get("n").and_then(Value::as_u64).unwrap_or(1);
            ui.text(format_args!("{}  ·  asked by {n} posting{}", s(ask, "q"), if n == 1 { "" } else { "s" }));
            let draft = self.drafts.entry(id.clone()).or_default();
            ui.row().w_fill().gap(8).children(|ui| {
                ui.text_input(draft).placeholder("Your answer").w_fill().disabled(!self.live_writes);
                let send = ui
                    .button("Send answer")
                    .primary()
                    .disabled(!self.live_writes || draft.trim().is_empty())
                    .tooltip(if self.live_writes { "Writes a feed reply" } else { "Read-only: run with --live-writes" })
                    .clicked();
                if send {
                    match feed_reply("careers", s(ask, "q"), draft.trim()) {
                        Ok(()) => {
                            ui.toast("Answer sent");
                            draft.clear();
                        }
                        Err(e) => {
                            ui.toast(format_args!("Not sent: {e}"));
                        }
                    }
                }
            });
        }
        if let Some(ans) = v.get("answers").and_then(Value::as_array) {
            ui.text(format_args!("Sent {}  ·  via {}  ·  run {}", ago(s(v, "at")), s(v, "via"), s(v, "run"))).muted().text_sm();
            if ans.is_empty() {
                ui.text("No answers recorded").muted();
            } else {
                let cols = [TableColumn::new("Question"), TableColumn::new("Answer")];
                ui.table(&cols, ans.len()).show(|row, i| {
                    let pair = ans[i].as_array();
                    let q = pair.and_then(|p| p.first()).and_then(Value::as_str).unwrap_or("");
                    let a = pair.and_then(|p| p.get(1)).and_then(Value::as_str).unwrap_or("");
                    row.text(q);
                    row.text(a);
                });
            }
        }
        let url = s(v, "url").to_string();
        ui.row().gap(8).children(|ui| {
            if !url.is_empty() && ui.button("Open").icon(IconName::ExternalLink).outline().small().clicked() {
                let _ = std::process::Command::new("open").arg(&url).spawn();
            }
            let site = s(v, "site");
            if !site.is_empty() {
                ui.text(site).muted().text_sm();
            }
            ui.text(&id).muted().text_sm().mono().truncate();
        });
    }

    fn list(&mut self, ui: &mut Ui<'_>) {
        let items = self.items(self.view);
        let title = match self.view {
            View::Answers => "Needs answers",
            View::InLine => "In line",
            View::Done => "Done",
            View::Mail => "High-prio mail",
        };
        let why = match self.view {
            View::Mail => self.feed("careers-mail").and_then(|f| f.get("status")).map(|st| s(st, "why").to_string()),
            View::Done => Some("Last 14 days, newest first".into()),
            _ => None,
        };
        ui.column().w_fill().h_fill().children(|ui| {
            ui.column().w_fill().px(20).pt(14).pb(6).gap(2).children(|ui| {
                ui.heading(format_args!("{title}  {}", items.len()));
                if let Some(w) = why.filter(|w| !w.is_empty()) {
                    ui.text(w).muted().text_sm();
                }
            });
            if items.is_empty() {
                ui.column().w_fill().h_fill().children(|ui| {
                    ui.empty("Nothing here").description(if self.filter.is_empty() {
                        "This queue is clear."
                    } else {
                        "No row matches the filter."
                    });
                });
                return;
            }
            ui.scroll().w_fill().h_fill().px(8).pb(12).gap(2).children(|ui| {
                for v in &items {
                    let key = s(v, "id").to_string();
                    ui.key(key, |ui| self.row(ui, v));
                }
            });
        });
    }
}

fn meter(ui: &mut Ui<'_>, label: &str, frac: f32, text: String) {
    ui.row().gap(8).children(|ui| {
        ui.text(label).muted().text_sm();
        ui.canvas(72, 4).rounded(2).paint(|p| {
            let (w, h) = p.size();
            let (track, fill) = (p.theme().muted, p.theme().foreground);
            p.rounded(Rect::new(0.0, 0.0, w, h), h / 2.0, track);
            p.rounded(Rect::new(0.0, 0.0, w * frac, h), h / 2.0, fill);
        });
        ui.text(text).text_sm().mono();
    });
}

impl App for Hub {
    fn ui(&mut self, ui: &mut Ui<'_>) {
        if !self.watching {
            self.watching = true;
            let waker = ui.waker();
            let dir = self.dir.clone();
            std::thread::spawn(move || {
                let mut last = dir_mtime(&dir);
                loop {
                    std::thread::sleep(Duration::from_secs(1));
                    let m = dir_mtime(&dir);
                    if m != last {
                        last = m;
                        waker.wake();
                    }
                }
            });
        }
        self.poll();
        if self.feeds.is_empty() {
            ui.column().fill().children(|ui| {
                ui.empty("No queue feeds").description(format_args!("Nothing in {}", self.dir.display()));
            });
            return;
        }
        ui.column().fill().children(|ui| {
            self.header(ui);
            let mut w = self.side_w;
            let me = std::cell::RefCell::new(&mut *self);
            ui.resizable(&mut w)
                .min(180)
                .max(320)
                .first(|ui| me.borrow_mut().sidebar(ui))
                .second(|ui| me.borrow_mut().list(ui));
            self.side_w = w;
        });
    }
}

fn mono(t: Theme, dark: bool) -> Theme {
    let ink = if dark { Color::hex(0xfafafa) } else { Color::hex(0x0a0a0a) };
    let t = t.with_base_color(BaseColor::Neutral).with_accent(ink);
    // dark: lift grey text so it reads
    let muted_foreground = if dark { Color::hex(0xb8b8b8) } else { t.muted_foreground };
    Theme { muted_foreground, ..t }
}

fn main() -> Result<(), cpui::Error> {
    let live = std::env::args().any(|a| a == "--live-writes");
    let opts = Options::new("Autobrowse Live · B (CPUI)")
        .size(1180, 760)
        .appearance(Appearance::Dark)
        .themes(mono(Theme::light(), false), mono(Theme::dark(), true));
    cpui::run(opts, Hub::new(live))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reply_matches_hub_writer() {
        let tmp = std::env::temp_dir().join(format!("hubb-{}", std::process::id()));
        // SAFETY: single-threaded test
        unsafe { std::env::set_var("HOME", &tmp) };
        feed_reply("careers", "a/b", "Yes").unwrap();
        let dir = tmp.join(".local/state/feed-replies/careers");
        let f = std::fs::read_dir(&dir).unwrap().flatten().next().unwrap();
        let name = f.file_name().into_string().unwrap();
        // FNV-1a 64 of "a/b", as hub_mac.rs
        let h = "a/b".bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
        assert!(name.ends_with(&format!("-{h:016x}.json")), "{name}");
        let body: Value = serde_json::from_str(&std::fs::read_to_string(f.path()).unwrap()).unwrap();
        assert_eq!(body["id"], "a/b");
        assert_eq!(body["value"], "Yes");
        let raw = std::fs::read_to_string(f.path()).unwrap();
        assert!(raw.starts_with("{\"at\":"), "key order as overlay's serde_json: {raw}");
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn bad_feeds_are_one_line() {
        let tmp = std::env::temp_dir().join(format!("hubf-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(tmp.join("a.json"), "{nope").unwrap();
        std::fs::write(tmp.join("b.json"), r#"{"v":2}"#).unwrap();
        assert!(read_feed(&tmp.join("a.json")).unwrap_err().starts_with("bad JSON"));
        assert!(read_feed(&tmp.join("b.json")).unwrap_err().contains("version"));
        assert!(read_feed(&tmp.join("missing.json")).is_err());
        std::fs::remove_dir_all(&tmp).unwrap();
    }

    #[test]
    fn iso_ago() {
        assert_eq!(parse_iso("1970-01-02T00:00:00.000Z"), Ok(86400));
        assert_eq!(parse_iso("2026-12-06T00:45:46.531Z"), Ok(1796517946));
    }
}
