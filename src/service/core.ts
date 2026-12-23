// What the tools share: windows, captures, what each session has seen. No tool talks to the engine any other way.
import type { Color, Engine, LookResult, Outcome, Overlay, Point, Rect, TextLocator, TurnManager, WinApi, WindowRef, ContextKeeper } from '../contract.ts';
import { EngineError } from '../contract.ts';
import { appBase, fold } from '../privacy/text.ts';
import { Refusal, type Exit } from './exit.ts';
import { look } from '../overlay/follow.ts';
import { between, toScreen, viewOf, type View } from './images.ts';
import { isLookOnly, LOOK_ONLY } from './lookonly.ts';
import type { Settings } from './settings.ts';

/** What the real overlay adds to the contract: whether spoken text can be heard, and a head start for the first drawing. */
export type Screen = Overlay & { voice?(): Promise<{ ok: true } | { ok: false; reason: string }>; prepare?(): void };
export type Session = { id: string; client: string; clientId: string; /** Last image per window, for positions. */ views: Map<number, View>; /** Last cleaned tree per window, for differences. */ read: Map<number, string> };
/** color reads the agent's colour; with an argument it chooses a new one. */
export type Call = { session: Session; signal: AbortSignal; color: (choose?: Color) => Color };

export const IMAGE_EDGE = 1568; // what Claude sees without the image being scaled again
const SHELL = /^(searchhost|searchapp|shellexperiencehost|startmenuexperiencehost|textinputhost|lockapp)$/;

export type CoreDeps = {
  win: WinApi; exit: Exit; turns: TurnManager; overlay: Screen | null; keeper: ContextKeeper; settings: () => Settings;
  /** Finds places of a text; null when this computer cannot. Throws a Refusal while nothing may run. */
  locator: () => TextLocator | null;
  /** How long his hands must be still, and how long to wait for that. */
  quiet: { idleMs: number; maxWaitMs: number };
  status: () => string; ownPids?: () => number[]; chatApps?: string[]; now?: () => number;
};

export function createCore(d: CoreDeps) {
  const { win, exit } = d, engine: Engine = exit.engine;
  const chat = new Set((d.chatApps ?? ['orca', 'claude']).map(a => fold(appBase(a))));
  /** The engine counts image positions from the last image it made, which is not always the one the model saw. */
  const engineViews = new Map<number, View>();

  const ours = (w: WindowRef): boolean => (d.ownPids?.() ?? [process.pid]).includes(w.pid);
  /** Every tool that clicks, types, selects or runs something asks here first. */
  function mayAct(w: WindowRef): void {
    if (ours(w)) throw new Refusal('Toto je okno samotnej služby. Odpovedá v ňom používateľ, nie agent.');
    if (isLookOnly(w)) throw new Refusal(LOOK_ONLY);
  }
  const skipped = (w: WindowRef): boolean => {
    const base = fold(appBase(w.app));
    return SHELL.test(base) || (base === 'explorer' && /^(program manager)?$/i.test(w.title)) || ours(w);
  };
  /** Open windows from front to back, without the taskbar, the desktop and our own. */
  const windows = (): WindowRef[] => win.windows().filter(w => !skipped(w)).sort((a, b) => a.z - b.z);
  const minimised = (w: WindowRef) => w.bounds.x <= -30_000;

  /** The window the user means when none is given: the front one, or the one behind the chat with Claude. */
  function front(): WindowRef | undefined {
    const list = windows().filter(w => !minimised(w)), fg = win.foreground();
    const first = list.find(w => w.windowId === fg);
    if (first && !chat.has(fold(appBase(first.app)))) return first;
    return list.find(w => !chat.has(fold(appBase(w.app)))) ?? first ?? list[0];
  }
  async function target(id?: number): Promise<WindowRef> {
    const w = id ?? front()?.windowId;
    if (w === undefined) throw new Refusal('Nie je otvorené žiadne okno, s ktorým by sa dalo pracovať. Otvor ho nástrojom open.');
    return exit.admit(w);
  }

  async function capture(w: WindowRef, o: { maxEdge?: number } = {}): Promise<LookResult & { view?: View }> {
    const r = await engine.look(w.windowId, { mode: 'image', maxEdge: o.maxEdge ?? IMAGE_EDGE });
    if (!r.image) return r;
    const view = viewOf(r.image, win.windows().find(x => x.windowId === w.windowId)?.bounds ?? r.window.bounds);
    engineViews.set(w.windowId, view);
    return { ...r, view };
  }
  function seen(s: Session, w: WindowRef): View {
    const v = s.views.get(w.windowId);
    if (!v) throw new Refusal(`Pozície sa počítajú z obrázka okna ${w.windowId}, a ten si ešte nevidel. Zavolaj look s mode=image.`);
    return v;
  }
  function insideImage(v: View, p: Point): Point {
    if (p.x < 0 || p.y < 0 || p.x > v.width || p.y > v.height) throw new Refusal(`Bod ${p.x}, ${p.y} je mimo obrázka (${v.width} × ${v.height}). Pozície sú v bodoch posledného celého obrázka.`);
    return p;
  }
  /** Questions of several agents go one after the other; a new one on the screen would silently dismiss the old one. */
  let asking: Promise<unknown> = Promise.resolve();
  async function ask(message: string, options: string[], ms: number, color: Color, signal: AbortSignal): Promise<string | null> {
    if (!d.overlay) throw new Refusal('Okienko s otázkou teraz nefunguje. Opýtaj sa používateľa v chate.');
    let given = false, timer: ReturnType<typeof setTimeout> | undefined;
    const before = asking, late = new Promise<'late'>(done => { timer = setTimeout(() => done('late'), ms); });
    const mine = before.catch(() => {}).then(() => (given || signal.aborted ? null : d.overlay!.ask(message, options, ms, color)));
    asking = mine;
    if (await Promise.race([before.catch(() => {}), late]) === 'late') { given = true; throw new Refusal('Používateľ má na obrazovke otázku od iného agenta. Skús to neskôr alebo sa opýtaj v chate.'); }
    clearTimeout(timer);
    return mine;
  }
  /** Exact places of a text on the screen, [] when it is not in sight. The window is checked before the search and once more before anyone hears the result. */
  async function locate(w: WindowRef, text: string, nth?: number): Promise<Rect[]> {
    if (!d.locator()) throw new Refusal('Hľadanie miesta podľa textu teraz nefunguje. Použi look s mode=image a potom at.');
    await exit.admit(w.windowId);
    const may = await exit.searchable(w, text, nth), found = may ? await d.locator()!.find(w.windowId, text, may.nth) : [];
    await exit.admit(w.windowId);
    return found.filter(r => r.width > 0 && r.height > 0);
  }
  /** Selects a text in the program itself. In the window he is typing in it waits: his next key would overwrite the selected text. 'user_busy' when he does not stop. */
  async function select(w: WindowRef, text: string, nth: number | undefined, signal: AbortSignal): Promise<Outcome | 'user_busy'> {
    if (!d.locator()) throw new Refusal('Označenie textu teraz nefunguje. Použi iné kroky alebo use_mouse.');
    await exit.admit(w.windowId);
    const may = await exit.searchable(w, text, nth);
    if (!may) return 'refused';
    for (const start = performance.now(); win.foreground() === w.windowId && win.msSinceUserInput() < d.quiet.idleMs; await new Promise(done => setTimeout(done, 50))) {
      signal.throwIfAborted();
      if (performance.now() - start >= d.quiet.maxWaitMs) return 'user_busy';
    }
    signal.throwIfAborted();
    return d.locator()!.select(w.windowId, text, may.nth);
  }
  /** Why the user does not see this place of the window now, null when he does. Decided like the overlay does: a covered part of one line or of the area is enough. */
  function unseen(w: WindowRef, at: Point | Rect, lines: Rect[] = []): 'minimised' | 'covered' | null {
    const list = win.windows().filter(x => !ours(x)), now = list.find(x => x.windowId === w.windowId);
    if (!now) return null;
    if (minimised(now)) return 'minimised';
    return look(list, now, 'width' in at ? { x: at.x + at.width / 2, y: at.y + at.height / 2 } : at, undefined, lines.length ? lines : 'width' in at ? [at] : []).is === 'hidden' ? 'covered' : null;
  }
  return {
    ...d, engine, ask, unseen, locate, select, mayAct, windows, front, target, capture, minimised,
    /** Image pixel the model saw, as a screen position. For a minimised window it is the place it comes back to, but only when `parked` allows that. */
    screen(s: Session, w: WindowRef, p: Point, parked = false): Point {
      const v = seen(s, w), now = win.windows().find(x => x.windowId === w.windowId) ?? w, at = toScreen(v, insideImage(v, p), parked && minimised(now) ? v.bounds : now.bounds);
      if (!at) throw new Refusal('Okno medzitým zmenilo veľkosť. Zavolaj look s mode=image a použi nové pozície.');
      return at;
    },
    screenRect(s: Session, w: WindowRef, r: Rect, parked = false): Rect {
      const a = this.screen(s, w, r, parked), b = this.screen(s, w, { x: r.x + r.width, y: r.y + r.height }, parked);
      return { ...a, width: b.x - a.x, height: b.y - a.y };
    },
    /** Image pixel the model saw, in the image the engine counts from. */
    enginePoint(s: Session, w: WindowRef, p: Point): Point {
      const mine = seen(s, w), its = engineViews.get(w.windowId);
      insideImage(mine, p);
      return !its || its === mine ? p : between(mine, its, p);
    },
  };
}
export type Core = ReturnType<typeof createCore>;

export const MAYBE_SENT = 'Časť krokov sa už mohla vykonať. Over stav cez look, skôr než niečo zopakuješ.';
/** One sentence with the next useful step for whatever went wrong. Words of the engine follow in brackets; the exit cleans them.
 *  acting: the engine was asked to change something, so an error may come after it was done. */
export function explain(e: unknown, acting = false): string {
  if (e instanceof Refusal) return e.message;
  if (acting && !(e instanceof EngineError && /^(window_gone|modal_open|unsupported)$/.test(e.code))) {
    return `${e instanceof EngineError && e.code === 'not_running' ? 'Motor počas práce spadol a spúšťa sa znova.' : e instanceof EngineError && e.code === 'timeout' ? 'Okno neodpovedalo včas.' : 'Počas práce nastala chyba.'} ${MAYBE_SENT}${e instanceof EngineError && e.message ? ` (motor: ${e.message.slice(0, 300)})` : ''}`;
  }
  if (!(e instanceof EngineError)) return 'Vnútorná chyba služby. Skús to raz znova; ak sa zopakuje, použi inú cestu a povedz o tom používateľovi.';
  const detail = e.message ? ` (motor: ${e.message.slice(0, 300)})` : '';
  switch (e.code) {
    case 'not_running': return `Motor práve nebeží, spúšťa sa znova. Skús to o pár sekúnd${detail}.`;
    case 'window_gone': return `Okno už neexistuje. Zoznam okien dá nástroj context${detail}.`;
    case 'timeout': return `Okno neodpovedalo včas a nie je isté, či sa akcia vykonala. Over stav cez look${detail}.`;
    case 'modal_open': return `Okno blokuje otvorený dialóg. Nájdi ho cez context a vybav ho ako prvý${detail}.`;
    case 'unsupported': return `Toto okno danú vec na pozadí nepodporuje. Skús look s mode=image a use_mouse${detail}.`;
    default: return `Motoru sa to nepodarilo. Over stav cez look a skús inú cestu${detail}.`;
  }
}
