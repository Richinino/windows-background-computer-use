// Shared contract between modules. Owned by the coordinator: propose changes, do not edit it in a worker branch.
// All coordinates are physical screen pixels unless a field says otherwise.

export type Point = { x: number; y: number };
export type Rect = Point & { width: number; height: number };
export type Button = 'left' | 'middle' | 'right';
export type Modifier = 'shift' | 'ctrl' | 'alt';
/** app: process image name as Windows reports it, e.g. 'msedge.exe' or 'Orca.exe'. Compare case-insensitively. */
export type WindowRef = { pid: number; windowId: number; title: string; app: string; bounds: Rect; z: number };

// ---- src/win: the only module that calls Windows ----
export interface WinApi {
  windows(): WindowRef[];
  foreground(): number | null;
  setForeground(windowId: number): boolean;
  cursor(): Point;
  setCursor(p: Point): void;
  /** Fires only for real hardware input, never for input we or the engine injected. */
  onUserInput(cb: (kind: 'mouse' | 'key') => void): () => void;
  msSinceUserInput(): number;
  mouseButton(b: Button, down: boolean): void;
  key(key: string, down: boolean): void;
  text(s: string): void;
  wheel(p: Point, notches: number): void;
  /** Releases every button and key this process still holds. Safe to call at any time, any number of times. */
  releaseAll(): void;
  isLocked(): boolean;
  /** Top-level window under a screen point, null when there is none. */
  windowAt(p: Point): number | null;
  processNames(): string[];
}

// ---- src/turns: sharing the real mouse with the user, without asking ----
export interface ForegroundInput {
  click(p: Point, o?: { button?: Button; count?: number; modifiers?: Modifier[] }): Promise<void>;
  drag(path: Point[], o?: { button?: Button; modifiers?: Modifier[]; durationMs?: number }): Promise<void>;
  keys(combo: string[]): Promise<void>;
  type(text: string): Promise<void>;
  scroll(p: Point, notches: number): Promise<void>;
}
/** covered: another program's window lies over the point, so nothing was pressed there. */
export type TurnFailure = 'user_busy' | 'interrupted' | 'locked' | 'game_running' | 'disabled' | 'window_gone' | 'covered';
export type TurnResult<T> = { ok: true; value: T } | { ok: false; reason: TurnFailure };
export interface TurnManager {
  run<T>(windowId: number, job: (input: ForegroundInput, signal: AbortSignal) => Promise<T>): Promise<TurnResult<T>>;
  /** Emergency brake: stops the current turn and releases everything. */
  panic(): void;
  onChange(cb: (controlling: boolean) => void): () => void;
}

// ---- src/privacy ----
export type Privacy = 'ok' | 'private' | 'unknown';
export type PrivacyConfig = { apps: string[]; domains: string[]; titles: string[] };
export interface PrivacyGuard {
  classify(w: Pick<WindowRef, 'app' | 'title'>, url?: string): Privacy;
  /** Drops tab lists, bookmarks and password values from an engine tree. */
  cleanTree(tree: string, w: Pick<WindowRef, 'app'>): string;
  /** Removes tab names and secrets from a title or URL shown to the model. */
  cleanUrl(url: string): string;
}

// ---- src/context ----
export type HistoryEntry = { at: number; text: string };
export type ScreenContext = {
  at: number; app: string; title: string; url?: string; private: boolean;
  pointer?: { role?: string; name?: string; inWindow: { xPct: number; yPct: number } };
  selection?: { kind: 'text' | 'element'; text: string };
};
export interface ContextKeeper {
  start(): void;
  stop(): void;
  /** Slovak, at most 600 characters, served from cache, never throws, never includes history. '' when off or unknown. */
  summary(): string;
  current(): ScreenContext | null;
  history(minutes: number): HistoryEntry[];
}

// ---- src/engine: Cua Driver behind a replaceable interface ----
/** xImg, yImg: pixels of the last 'image' look() returned for this window. A 'crop' never changes this coordinate system. */
export type Target = { name: string; role?: string; nth?: number } | { ref: string } | { xImg: number; yImg: number };
/** In browsers and programs with document tabs a check sees only the page or document itself, never the names of other tabs. */
export type Check = { text: string } | { gone: string } | { enabled: string } | { window: string };
export type Step = { waitFor?: Check; expect?: Check } & (
  | { do: 'click' | 'double_click' | 'right_click'; on: Target }
  | { do: 'type'; text: string; on?: Target }
  | { do: 'set'; on: Target; value: string }
  | { do: 'key'; keys: string[] }
  | { do: 'scroll'; on?: Target; notches: number }
);
/** verified: we saw the effect. unverified: sent, effect not seen. refused: nothing was sent. */
export type Outcome = 'verified' | 'unverified' | 'refused';
export type StepReport = { index: number; outcome: Outcome; note?: string };
export type ActResult = { outcome: Outcome; steps: StepReport[]; stoppedAt?: number; reason?: string; needsForeground: boolean; changes: string };
/** crop: area in pixels of the last 'image' of this window, cut from a fresh capture. maxEdge limits the longer edge of what 'image' and 'crop' return. */
export type LookRequest = { mode: 'tree' | 'changes' | 'image' | 'crop'; query?: string; crop?: Rect; maxEdge?: number };
/** toScreen maps an image pixel to the screen: screen = origin + img / scale. */
export type Img = { png: Uint8Array; width: number; height: number; origin: Point; scale: number };
/** pageOnly: set for browser windows when the image shows only the web page, without tabs, address bar, bookmarks and side panels.
 *  Unset means the page area was not known for exactly this capture.
 *  pageUrl: address of the page in exactly this capture or tree, so that privacy is judged by what was captured and not by what is open now. */
export type LookResult = { window: WindowRef; tree?: string; truncated?: boolean; image?: Img; blankRegion?: boolean; pageOnly?: boolean; pageUrl?: string };
export type Probe = { role?: string; name?: string; value?: string; selectedText?: string; selectedName?: string };
export type PageRequest = { op: 'read' | 'click' | 'type' | 'goto' | 'eval'; selector?: string; text?: string; url?: string; code?: string };
/** urls: addresses of every page whose content is in text, taken together with that content. */
export type PageResult = { ok: boolean; text: string; reason?: string; urls?: string[] };
export type EngineErrorCode = 'not_running' | 'window_gone' | 'timeout' | 'modal_open' | 'unsupported' | 'failed';
export class EngineError extends Error {
  code: EngineErrorCode;
  constructor(code: EngineErrorCode, message: string) { super(message); this.code = code; }
}
export interface Engine {
  start(): Promise<void>;
  stop(): Promise<void>;
  running(): boolean;
  windows(): Promise<WindowRef[]>;
  look(windowId: number, r: LookRequest): Promise<LookResult>;
  /** Smallest named element under a screen point, plus the current selection if the app exposes it. Text only, no screenshot.
   *  May reuse element positions up to 2 s old. null when nothing is known; never throws for an unreadable window. */
  probe(windowId: number, p: Point): Promise<Probe | null>;
  /** Throws only when nothing was sent. After the first sent step every failure, also a dead driver, is a result: 'unverified', and reason says that steps may have been carried out. */
  act(windowId: number, steps: Step[]): Promise<ActResult>;
  /** Ends whatever act or script is running, so that nothing more is sent, and makes the engine usable again. Resolves only when that is certain. */
  cancel(): Promise<void>;
  /** The code is an async function body that sees only `app` (this one window) and `sleep`; the engine hides everything else.
   *  In a browser window `app` reads only the web page. Password values never reach the script. */
  script(windowId: number, code: string, timeoutMs: number): Promise<{ ok: boolean; value: string; reason?: string; /** Addresses of all pages the script has read, in browsers. */ urls?: string[] }>;
  open(target: { app?: string; path?: string; url?: string }): Promise<WindowRef | null>;
  page(windowId: number, r: PageRequest): Promise<PageResult>;
}

// ---- src/locate: where exactly a text or a named control is on the screen ----
export interface TextLocator {
  /** Screen rectangles, one per line of the text, only the visible part. [] when it is not there, hidden or scrolled away.
   *  Tries the text of the document first (any part of it, whitespace does not matter), then the names of controls. nth: 0 is the first match.
   *  In browsers only inside the web page, never tabs, bookmarks or the address bar. Never throws for an unreadable window. */
  find(windowId: number, text: string, nth?: number): Promise<Rect[]>;
  /** Really selects the text in the program, as if the user had dragged over it, without mouse, keyboard or foreground.
   *  verified: the program reports exactly this selection afterwards. refused: nothing was changed. */
  select(windowId: number, text: string, nth?: number): Promise<Outcome>;
  dispose(): void;
}

// ---- src/overlay ----
/** '#rrggbb'. The agent chooses it freely; the service gives each client its own default. Anything else is ignored. */
export type Color = string;
/** lines: exact places of a text, one per line, in reading order. 'underline' then draws one stroke under each; other shapes enclose or point at all of them. `at` is their bounding box. */
export type PointRequest = {
  /** highlight: a see-through marker over the text, one band per line; the text stays readable. */
  shape: 'pointer' | 'underline' | 'highlight' | 'circle' | 'arrow' | 'box'; at: Point | Rect; path?: Point[]; text?: string; speak?: boolean; keep?: boolean; color?: Color; lines?: Rect[];
  /** Window the drawing belongs to. While something covers it, the drawing waits hidden and shows up when the window is visible again. */
  windowId?: number;
};
export interface Overlay {
  point(r: PointRequest): Promise<void>;
  clear(): void;
  /** color: of the agent that has control, for the label at the pointer. */
  status(s: 'off' | 'watching' | 'controlling', color?: Color): void;
  /** Resolves to the chosen option, or null on timeout or dismissal. */
  ask(message: string, options: string[], timeoutMs: number, color?: Color): Promise<string | null>;
}
