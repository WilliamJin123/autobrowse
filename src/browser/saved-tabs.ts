/**
 * The tabs a plain Chrome left in a profile: its session file (SNSS), read after it quit.
 * Bring back (designs/2026-11-25-live-view.md): headless Chrome never restores tabs, so the
 * new session opens them itself. No vetted npm reader exists; the format is small and stable
 * (Chromium `components/sessions/core/session_service_commands.cc`, `base/pickle.cc`).
 *
 * File: "SNSS", int32 version (1, or 3 with a marker; 2 and 4 are encrypted: refused), then
 * commands: uint16 size, uint8 id, payload (size - 1 bytes). Replayed in order, last wins.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export interface SavedTab {
  url: string;
  title: string;
}

export interface SavedTabs {
  tabs: SavedTab[];
  /** Index in `tabs` of the tab that was in front; 0 when the file names none. */
  active: number;
}

// command ids
const SET_TAB_WINDOW = 0;
const SET_TAB_INDEX = 2;
const PRUNED_FROM_BACK = 5;
const UPDATE_NAVIGATION = 6;
const SET_SELECTED_NAVIGATION = 7;
const SET_SELECTED_TAB = 8;
const SET_WINDOW_TYPE = 9;
const PRUNED_FROM_FRONT = 11;
const TAB_CLOSED = 16;
const WINDOW_CLOSED = 17;
const SET_ACTIVE_WINDOW = 20;
const PRUNED = 24;
/** Window types kept: normal and popup; app and devtools windows are not the person's tabs. */
const KEPT_TYPES = new Set([0, 1]);

interface Tab {
  window: number | null;
  index: number;
  navs: Map<number, SavedTab>;
  selected: number | null;
}

/** The newest `Session_*` of the profile's Default dir; null when Chrome left none. */
export function sessionFileOf(profileDir: string): string | null {
  const dir = join(profileDir, "Default", "Sessions");
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => n.startsWith("Session_"));
  } catch {
    return null;
  }
  const newest = names
    .map((n) => ({ n, at: statSync(join(dir, n)).mtimeMs }))
    .sort((a, b) => b.at - a.at)[0];
  return newest ? join(dir, newest.n) : null;
}

/** The profile's saved tabs; null with no session file. */
export function readSavedTabs(profileDir: string): SavedTabs | null {
  const file = sessionFileOf(profileDir);
  return file ? parseSessionFile(readFileSync(file)) : null;
}

export function parseSessionFile(buf: Buffer): SavedTabs {
  if (buf.length < 8 || buf.toString("latin1", 0, 4) !== "SNSS")
    throw new Error("not a Chrome session file");
  const version = buf.readInt32LE(4);
  if (version !== 1 && version !== 3)
    throw new Error(`Chrome session file version ${version}: encrypted or unknown`);
  const tabs = new Map<number, Tab>();
  const windows = new Map<number, { type: number; selected: number }>();
  let activeWindow: number | null = null;
  const tab = (id: number): Tab => {
    let t = tabs.get(id);
    if (!t) {
      t = { window: null, index: 0, navs: new Map(), selected: null };
      tabs.set(id, t);
    }
    return t;
  };
  const win = (id: number) => {
    let w = windows.get(id);
    if (!w) {
      w = { type: 0, selected: 0 };
      windows.set(id, w);
    }
    return w;
  };
  let at = 8;
  while (at + 2 <= buf.length) {
    const size = buf.readUInt16LE(at);
    at += 2;
    if (size === 0 || at + size > buf.length) break; // a torn last write
    const id = buf.readUInt8(at);
    const p = buf.subarray(at + 1, at + size);
    at += size;
    const i32 = (o: number) => (o + 4 <= p.length ? p.readInt32LE(o) : 0);
    switch (id) {
      case SET_TAB_WINDOW:
        tab(i32(4)).window = i32(0);
        break;
      case SET_TAB_INDEX:
        tab(i32(0)).index = i32(4);
        break;
      case UPDATE_NAVIGATION: {
        const nav = readNavigation(p);
        if (nav) tab(nav.tab).navs.set(nav.index, { url: nav.url, title: nav.title });
        break;
      }
      case SET_SELECTED_NAVIGATION:
        tab(i32(0)).selected = i32(4);
        break;
      case SET_SELECTED_TAB:
        win(i32(0)).selected = i32(4);
        break;
      case SET_WINDOW_TYPE:
        win(i32(0)).type = i32(4);
        break;
      case PRUNED_FROM_BACK: {
        const t = tab(i32(0));
        for (const k of [...t.navs.keys()]) if (k >= i32(4)) t.navs.delete(k);
        break;
      }
      case PRUNED_FROM_FRONT:
        prune(tab(i32(0)), 0, i32(4));
        break;
      case PRUNED:
        prune(tab(i32(0)), i32(4), i32(8));
        break;
      case TAB_CLOSED:
        tabs.delete(i32(0));
        break;
      case WINDOW_CLOSED: {
        const w = i32(0);
        windows.delete(w);
        for (const [k, t] of tabs) if (t.window === w) tabs.delete(k);
        break;
      }
      case SET_ACTIVE_WINDOW:
        activeWindow = i32(0);
        break;
    }
  }
  // the window in front, else the first normal one that holds tabs
  const named = new Set<number>();
  for (const t of tabs.values()) if (t.window !== null) named.add(t.window);
  const holding = [...named].filter((w) => KEPT_TYPES.has(windows.get(w)?.type ?? 0));
  const chosen =
    activeWindow !== null && holding.includes(activeWindow) ? activeWindow : (holding[0] ?? null);
  if (chosen === null) return { tabs: [], active: 0 };
  const ordered = [...tabs.values()]
    .filter((t) => t.window === chosen)
    .sort((a, b) => a.index - b.index);
  const selectedTab = ordered[win(chosen).selected];
  const out: SavedTab[] = [];
  let active = 0;
  for (const t of ordered) {
    const keys = [...t.navs.keys()].sort((a, b) => a - b);
    const nav = t.navs.get(t.selected ?? -1) ?? t.navs.get(keys.at(-1) ?? -1);
    if (!nav) continue;
    if (t === selectedTab) active = out.length;
    out.push(nav);
  }
  return { tabs: out, active };
}

/** Drop `count` navigations from `index`; the later ones move down. */
function prune(t: Tab, index: number, count: number) {
  const next = new Map<number, SavedTab>();
  for (const [k, v] of t.navs) {
    if (k < index) next.set(k, v);
    else if (k >= index + count) next.set(k - count, v);
  }
  t.navs = next;
  if (t.selected !== null && t.selected >= index + count) t.selected -= count;
}

/** A pickled navigation: uint32 payload size, int32 tab id, int32 index, string url, string16 title. */
function readNavigation(
  p: Buffer,
): { tab: number; index: number; url: string; title: string } | null {
  if (p.length < 16) return null;
  let o = 4;
  const tab = p.readInt32LE(o);
  const index = p.readInt32LE(o + 4);
  o += 8;
  const urlLen = p.readInt32LE(o);
  o += 4;
  if (urlLen < 0 || o + urlLen > p.length) return null;
  const url = p.toString("utf8", o, o + urlLen);
  o += align(urlLen);
  let title = "";
  if (o + 4 <= p.length) {
    const chars = p.readInt32LE(o);
    o += 4;
    if (chars >= 0 && o + chars * 2 <= p.length) title = p.toString("utf16le", o, o + chars * 2);
  }
  return { tab, index, url, title };
}

const align = (n: number) => (n + 3) & ~3;
