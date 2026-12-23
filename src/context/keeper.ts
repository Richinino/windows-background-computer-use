import type { ContextKeeper, Engine, HistoryEntry, Point, PrivacyGuard, Rect, ScreenContext, WinApi, WindowRef } from '../contract.ts';
import { appBase, fold, isBrowser, isNotepad, isPrivateStart, isSecretName } from '../privacy/text.ts';
import { pages, parseTree, readBrowser } from '../privacy/tree.ts';
import { friendlyApp } from './names.ts';
import { clip, plain, renderSummary, shortTitle } from './summary.ts';

export type KeeperDeps = {
  win: WinApi; engine: Engine; guard: PrivacyGuard; now?: () => number; historyMinutes?: number;
  /** Programs the user talks to Claude in. While one is in front, the context stays on the window used before it. */
  chatApps?: string[];
};

const POLL_ACTIVE = 250, POLL_IDLE = 1000, IDLE_AFTER = 10_000;
const LIST_ACTIVE = 1000, LIST_IDLE = 3000;
const QUIET = 400, READ_EVERY = 5000, READ_EARLY = 1000, READ_LIMIT = 10_000, RETRY_MAX = 30_000;
const STALE = 5000;
const SHELL = /^(searchhost|searchapp|shellexperiencehost|startmenuexperiencehost|textinputhost|lockapp)$/;
const FRAME = /^(Window|Pane|Document|TitleBar|Unknown)$/;

type Entry = HistoryEntry & { end?: number };
/** The window the context is about. `shown` is what may leave the laptop; null until its privacy is decided. */
type Subject = {
  ref: WindowRef; browser: boolean; /** Names under the pointer count only if they survive in the cleaned tree. */ tabbed: boolean; state: 'private' | 'pending' | 'ok'; shown: { title: string; url?: string } | null;
  /** A read is due because the window or its title changed. Also set for a page hidden for its address, to notice when the user leaves it. */
  due: boolean; readAt: number; retry: number; retryAt: number; /** Reads in a row that could not rule out a secret window. */ doubts: number; names: Set<string>; pageNames: Set<string>;
  cursor: Point; element?: { role?: string; name: string }; elementAt?: Point; selection?: ScreenContext['selection'];
};

const inside = (p: Point, r: Rect) => p.x >= r.x && p.y >= r.y && p.x < r.x + r.width && p.y < r.y + r.height;
const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const minimised = (w: WindowRef) => w.bounds.x <= -30_000 || w.bounds.width <= 0;

export function createContextKeeper(d: KeeperDeps): ContextKeeper {
  const { win, engine, guard } = d, now = d.now ?? Date.now, keepMs = (d.historyMinutes ?? 10) * 60_000;
  const chat = new Set((d.chatApps ?? ['orca', 'claude']).map(a => fold(appBase(a))));

  let timer: ReturnType<typeof setTimeout> | undefined, on = false;
  let list: WindowRef[] = [], listAt = -Infinity, lastFg: number | null = null, okAt = -Infinity;
  let subject: Subject | null = null, front: WindowRef | null = null, leftAt = 0, engineUp = false;
  let job = 0, jobAt = -Infinity, busy = false, inputAt = -Infinity;
  let context: ScreenContext | null = null, text = '', locked = false;
  let entries: Entry[] = [];
  /** Windows once seen in private mode. The mode never changes during a window's life. */
  const privateWindows = new Set<number>();

  function reset(): void { subject = null; front = null; context = null; text = ''; job++; busy = false; lastFg = null; listAt = -Infinity; }

  function judge(s: Subject): void {
    const known = guard.classify(s.ref);
    if (known === 'private' || privateWindows.has(s.ref.windowId)) return hide(s);
    if (!s.browser) {
      s.state = 'ok'; s.shown = { title: known === 'ok' ? s.ref.title : '' };
      return;
    }
    if (engine.running()) return; // the read decides; until then the last decided page, or no title, is shown
    if (s.state !== 'private') { s.state = 'ok'; s.shown = { title: s.ref.title }; }
  }
  function hide(s: Subject): void {
    s.state = 'private'; s.shown = null; s.due = false;
    s.names.clear(); s.pageNames.clear(); delete s.element; delete s.elementAt; delete s.selection;
  }

  function follow(w: WindowRef): void {
    if (subject?.ref.windowId === w.windowId) {
      const changed = subject.ref.title !== w.title;
      subject.ref = w;
      if (changed) { subject.due = true; subject.doubts = 0; delete subject.element; delete subject.selection; judge(subject); }
      return;
    }
    job++; busy = false;
    subject = { ref: w, browser: isBrowser(w.app), tabbed: isBrowser(w.app) || isNotepad(w.app), state: 'pending', shown: null, due: true, readAt: -Infinity, retry: 0, retryAt: -Infinity, doubts: 0, names: new Set(), pageNames: new Set(), cursor: win.cursor() };
    judge(subject);
  }

  /** Reads what the engine knows about the subject. A private window is never read or probed. */
  async function read(s: Subject): Promise<void> {
    const mine = ++job, title = s.ref.title, t = now();
    busy = true; jobAt = t; s.due = false; s.readAt = t;
    const current = () => on && mine === job && subject === s;
    try {
      if (s.tabbed) {
        const r = await engine.look(s.ref.windowId, { mode: 'tree' });
        if (!current()) return;
        if (s.ref.title !== title) { s.due = true; return; } // the page changed under the read
        const b = s.browser ? readBrowser(r.tree ?? '') : { urls: [], privateWindow: false, doubt: false };
        if (b.privateWindow) privateWindows.add(s.ref.windowId);
        if (b.privateWindow || guard.classify({ app: s.ref.app, title: r.window.title }) === 'private' || b.urls.some(u => guard.classify(s.ref, u) === 'private')) {
          hide(s);
          // Perhaps the page was only loading: look again a few times, then stay private until the title changes.
          if (b.doubt && s.doubts < 3) { s.due = true; s.retryAt = now() + 1000 * 2 ** ++s.doubts; }
          return;
        }
        s.doubts = 0;
        s.state = 'ok';
        s.shown = { title, ...(b.url ? { url: guard.cleanUrl(b.url) } : {}) };
        const { rows } = parseTree(guard.cleanTree(r.tree ?? '', s.ref)), page = pages(rows);
        s.names = new Set(rows.map(x => x.name)); s.pageNames = new Set(rows.filter((x, i) => page[i] && x.role !== 'TabItem').map(x => x.name));
      }
      const at = s.cursor, p = await engine.probe(s.ref.windowId, at);
      if (!current() || (s.state as Subject['state']) === 'private' || s.ref.title !== title) return;
      delete s.element; delete s.elementAt; delete s.selection;
      if (p && !isSecretName(p.name ?? '')) {
        if (p.name && !FRAME.test(p.role ?? '') && (!s.tabbed || s.names.has(p.name))) { s.element = { role: p.role, name: p.name }; s.elementAt = at; }
        if (p.selectedText?.trim()) s.selection = { kind: 'text', text: clip(plain(cleanLinks(p.selectedText.slice(0, 2000))), 400) };
        else if (p.selectedName?.trim() && (!s.tabbed || s.pageNames.has(p.selectedName))) s.selection = { kind: 'element', text: clip(plain(p.selectedName), 400) };
      }
      s.retry = 0;
    } catch {
      if (!current()) return;
      // Not decided: a page we could not read is named only by its program, and we try again later.
      if (s.browser && s.state !== 'private') { s.state = 'pending'; s.shown = null; }
      s.due = true; s.retry = Math.min(RETRY_MAX, (s.retry || 1000) * 2); s.retryAt = now() + s.retry;
    } finally {
      if (mine === job) { busy = false; if (on) publish(); }
    }
  }

  const cleanLinks = (x: string) => x.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"„“<>]+/gi, u => guard.cleanUrl(u));

  function publish(): void {
    const s = subject, t = now();
    if (!s) { context = null; text = ''; return; }
    if (s.state === 'private') context = { at: t, app: '', title: '', private: true };
    else {
      const b = s.ref.bounds, over = inside(s.cursor, b) && b.width > 0 && b.height > 0;
      context = {
        at: t, app: s.ref.app, title: guardedTitle(s), private: false, ...(s.shown?.url ? { url: s.shown.url } : {}),
        ...(over ? { pointer: {
          ...(s.element && s.elementAt && same(s.elementAt, s.cursor) ? s.element : {}),
          inWindow: { xPct: Math.round((s.cursor.x - b.x) / b.width * 100), yPct: Math.round((s.cursor.y - b.y) / b.height * 100) },
        } } : {}),
        ...(s.selection ? { selection: s.selection } : {}),
      };
    }
    const ago = Math.floor((t - leftAt) / 60_000);
    const note = front ? `V popredí je ${friendlyApp(front.app)}, toto okno je za ním${ago >= 1 ? ` (naposledy použité pred ${ago} min)` : ''}.` : '';
    text = renderSummary(context, note);
    if (s.state !== 'pending') remember(s, t);
  }
  const guardedTitle = (s: Subject) => (s.shown?.title ? (s.browser ? guard.cleanUrl(s.shown.title) : s.shown.title) : '');

  function remember(s: Subject, t: number): void {
    const title = s.state === 'private' ? '' : clip(shortTitle(guardedTitle(s), s.ref.app), 140);
    const line = s.state === 'private' ? 'súkromné okno'
      : `${friendlyApp(s.ref.app) || 'neznámy program'}${title && `, „${title}“`}${s.shown?.url ? ` (${clip(s.shown.url, 110)})` : ''}`;
    const last = entries[entries.length - 1];
    if (last && last.end === undefined && last.text === line) return;
    closeEntry(t);
    entries.push({ at: t, text: line });
    if (entries.length > 500) entries.shift();
  }
  function closeEntry(t: number): void { const last = entries[entries.length - 1]; if (last && last.end === undefined) last.end = t; }
  function prune(t: number): void { entries = entries.filter(e => (e.end ?? t) >= t - keepMs); }

  function tick(): number {
    const t = now();
    prune(t);
    if (win.isLocked()) {
      if (!locked) { closeEntry(t); reset(); locked = true; }
      okAt = t; text = 'Obrazovka: zamknutá';
      return POLL_IDLE;
    }
    if (locked) { locked = false; text = ''; }
    const quiet = win.msSinceUserInput(), idle = quiet > IDLE_AFTER, fg = win.foreground(), cursor = win.cursor();
    if (Number.isFinite(quiet) && t - quiet > inputAt + 20) inputAt = t - quiet;

    if (fg !== lastFg || t - listAt >= (idle ? LIST_IDLE : LIST_ACTIVE)) {
      list = win.windows(); listAt = t; lastFg = fg;
      for (const w of list) if (isPrivateStart(w.app, w.title)) privateWindows.add(w.windowId);
      for (const id of privateWindows) if (!list.some(w => w.windowId === id)) privateWindows.delete(id);
    }
    const f = list.find(w => w.windowId === fg) ?? null;
    const isShell = !f || SHELL.test(fold(appBase(f.app))) || (fold(appBase(f.app)) === 'explorer' && /^(program manager)?$/i.test(f.title));
    const own = subject && list.find(w => w.windowId === subject!.ref.windowId);
    if (subject && (!own || minimised(own))) { subject = null; job++; busy = false; }

    if (f && !isShell && !(chat.has(fold(appBase(f.app))) && subject && subject.ref.windowId !== f.windowId && !chat.has(fold(appBase(subject.ref.app))))) {
      front = null; follow(f);
      subject!.cursor = cursor;
    } else if (subject && own) {
      if (f && !isShell && !front) { front = f; leftAt = t; if (inputAt > subject.readAt) subject.due = true; } // last look before the user writes
      else if (f && !isShell) front = f;
      follow(own);
      // The pointer still counts if it was not moved since, or if it rests on the visible part of the window.
      if (!same(cursor, subject.cursor)) subject.cursor = front && inside(cursor, front.bounds) ? { x: -1e9, y: -1e9 } : cursor;
    }

    const up = engine.running();
    if (up !== engineUp) { engineUp = up; if (subject && subject.state !== 'private') { subject.due = up; judge(subject); } }
    if (busy && t - jobAt > READ_LIMIT) { job++; busy = false; if (subject) { subject.due = true; subject.retryAt = t + RETRY_MAX; if (subject.browser && subject.state !== 'private') { subject.state = 'pending'; subject.shown = null; } } }
    const s = subject;
    if (s && (s.state !== 'private' || s.due) && up && !busy && t >= s.retryAt) {
      const newInput = s.state !== 'private' && !front && inputAt > s.readAt && t - s.readAt >= READ_EVERY && (quiet >= QUIET || t - s.readAt >= 2 * READ_EVERY);
      const first = s.due && (front || t - s.readAt >= (s.shown ? READ_EVERY : READ_EARLY));
      if (first || newInput) void read(s);
    }
    publish();
    okAt = t;
    return idle ? POLL_IDLE : POLL_ACTIVE;
  }

  function loop(): void {
    if (!on) return;
    let next = POLL_IDLE;
    try { next = tick(); } catch { context = null; text = ''; }
    timer = setTimeout(loop, next);
    timer.unref?.();
  }
  const fresh = () => { try { return on && now() - okAt <= STALE; } catch { return false; } };

  return {
    start() { if (!on) { on = true; loop(); } },
    stop() { on = false; clearTimeout(timer); reset(); entries = []; privateWindows.clear(); locked = false; okAt = -Infinity; },
    summary: () => (fresh() ? text : ''),
    current: () => (fresh() && context ? structuredClone(context) : null),
    history(minutes) {
      if (!on || !(minutes > 0)) return [];
      const t = now(); prune(t);
      return entries.filter(e => (e.end ?? t) >= t - minutes * 60_000).map(({ at, text }) => ({ at, text }));
    },
  };
}
