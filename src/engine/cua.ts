// Engine on top of Cua Driver. Background only: nothing here moves the real mouse or takes the foreground.
import { EngineError } from '../contract.ts';
import type {
  ActResult, Check, Engine, Img, LookRequest, LookResult, PageRequest, PageResult, Point, Probe, Rect, Step, StepReport, WindowRef,
} from '../contract.ts';
import { startDriver, type Driver } from './driver.ts';
import { browsersThatKeepDrawing, ownerOf, startInstalled, windowsSystem, type Starter, type System } from './start.ts';
import { AGENT_BROWSER, findOpened, findRunning, FROM_INTERNET, NoSuchProgram, NOT_INSTALLED, planOpen, planStartApp, type Launch, type OpenTarget, type StartApp } from './launch.ts';
import { holds, proof, visible } from './checks.ts';
import { alwaysOpens, clicksOpener } from './explorer.ts';
import { isExplorer, NO_OPENING } from '../privacy/starts.ts';
import { arrived, rowFor, rowsOf, type Row, type Rows } from './rows.ts';
import type { Field } from './edit.ts';
import { McpClient, type ToolResult } from './mcp.ts';
import { PageTools } from './page.ts';
import { cropRaster, decodePng, encodePng, hasBlankRegion, type Raster } from './png.ts';
import { hasDocumentTabs, NO_SCRIPT, noScript, readOutput, scriptProblem, wrapScript } from './script.ts';
import { changesOf, CLOSED, closes, dialogOf, hasPage, isBrowser, isChromium, isOutdated, isPixel, isStale, judge, MINIMISED, modalOpen, notReady, notSeen, pageArea, pageRow, pageUrl, stepProblem, toDriver, tokenFor, tooMany, type Judged, type State } from './steps.ts';

const MAX_EDGE = 1568, READ_MS = 20_000, BATCH_MS = 75_000, ACT_MS = 60_000, WAIT_FOR_MS = 5000, EXPECT_MS = 2000, OPEN_MS = 12_000, ANY_WINDOW_MS = 3000, SAME_WINDOW_MS = 5000, ARRIVES_MS = 150, CLOSE_MS = 500;
const WAKE_EVERY_MS = 150, WAKE_FOR_MS = 2000, PROBE_REUSE_MS = 2000, KEPT_MS = 14 * 60_000 /* the driver forgets a read after 15 minutes */, PROBE_ELEMENTS = 600, CHECK_ELEMENTS = 2000;
const COVERED = 'the window is covered by another one or minimised, so what it shows here may be out of date';
const MAYBE_SENT = 'some of these steps may have been carried out, so look before you repeat them';
const PAGE_MISSING = 'note: the content of the page is not readable yet, only the controls around it';

export function createCuaEngine(o: { driverPath: string; port?: number; log?: (line: string) => void }): Engine {
  const log = o.log ?? (() => {});
  return new CuaEngine(() => startDriver({ path: o.driverPath, port: o.port, log }), startInstalled, log);
}

/** The last image given out for a window: `cut` is its place inside the picture of the whole window, which measures width x height. */
type Frame = { maxEdge: number; width: number; height: number; nativeWidth: number; cut: Rect };
type Shot = { raster: Raster; png: Uint8Array; origin: Point; scale: number; nativeWidth: number; page: Rect | null; url: string | undefined; stale: boolean };
type Listed = WindowRef & { visible: boolean; minimized: boolean };
const plain = ({ visible: _v, minimized: _m, ...w }: Listed): WindowRef => w;
/** The one element with this name, as far as its automation id is concerned. */
const rowOf = (on: { name: string; role?: string; nth?: number }, s: State): Row | undefined =>
  s.truncated || !Array.isArray(s.elements) ? undefined : rowFor(on, new Map(s.elements.map((e, i) => [String(i), asRow(e)])));
const asRow = (e: any): Row => ({ role: String(e.role), label: String(e.label ?? ''), ...(e.automation_id ? { id: String(e.automation_id) } : {}) });
/** The steps left for the driver, but its answer never came. */
class LostAnswer extends EngineError {}
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

type ScriptResult = Awaited<ReturnType<Engine['script']>>;
type Got = { held: boolean | null; reads: number };
export class CuaEngine implements Engine {
  readonly #launch: () => Promise<Driver>;
  #driver: Driver | undefined;
  #starting: Promise<void> | undefined;
  #main!: McpClient; // look and act: references and the "what changed" baseline live on this connection
  #side!: McpClient; // window list and probe, so that they neither wait for a batch nor touch its references
  #shots!: McpClient; // pictures: reading the page area along with a picture would replace the references on #main
  #page!: PageTools;
  #windows = new Map<number, WindowRef>();
  #frames = new Map<number, Frame>();
  #last = new Map<number, { id: string; at: number }>(); // newest snapshot of a whole window on #main
  #same = new Map<string, string>(); // older snapshot -> newer one with identical rows
  #pages = new Map<number, { title: string; ok: boolean }>(); // browser windows whose page content we already waited for
  #urls = new Map<number, string>(); // address of the page as of #last
  #probes = new Map<number, { at: number; state: Promise<State> }>();

  readonly #starter: Starter;
  readonly #keepDrawing: () => string[];
  #drawing = new Set<string>();
  readonly #log: (line: string) => void;
  readonly #system: System;
  #rowsOf = new Map<string, Rows>(); // rows of recent reads on #main, by snapshot

  constructor(launch: () => Promise<Driver>, starter: Starter = startInstalled, log: (line: string) => void = () => {}, keepDrawing: () => string[] = browsersThatKeepDrawing, system: System = windowsSystem) { this.#system = system; this.#keepDrawing = keepDrawing; this.#launch = launch; this.#starter = starter; this.#log = log; }

  /** Work that sends something. cancel() ends exactly this. */
  readonly #busy = new Set<Promise<unknown>>();
  readonly #extra = new Set<McpClient>(); // connections of single scripts and launches
  #cancelling: Promise<void> | undefined;
  #stops = 0;
  #agents = new Map<number, number>(); // window -> process of the separate browsers we opened

  start(): Promise<void> { return this.#cancelling ?? this.#begin(); }
  #begin(): Promise<void> {
    if (this.#driver?.alive()) return Promise.resolve();
    return this.#starting ??= this.#start().finally(() => { this.#starting = undefined; });
  }
  async #work<T>(job: () => Promise<T>): Promise<T> {
    await this.#settled();
    const p = job();
    this.#busy.add(p);
    try { return await p; } finally { this.#busy.delete(p); }
  }
  /** Whoever calls during a cancel waits for the fresh driver. */
  async #settled(): Promise<void> { while (this.#cancelling) await this.#cancelling.catch(() => {}); }

  /**
   * Only the end of the driver process is certain to end a batch or a script that it already has. So it is replaced by a new one,
   * after everything that was running here has given up too. Nothing happens when nothing is running.
   */
  cancel(): Promise<void> {
    if (this.#cancelling) return this.#cancelling;
    if (!this.#busy.size) return Promise.resolve();
    const stops = this.#stops;
    return this.#cancelling = (async () => {
      await this.#starting?.catch(() => {});
      await this.#kill();
      while (this.#busy.size) await Promise.allSettled([...this.#busy]);
      if (stops === this.#stops) await this.#begin();
    })().finally(() => { this.#cancelling = undefined; });
  }
  async #kill(): Promise<void> {
    const d = this.#driver;
    this.#driver = undefined;
    this.#closeClients();
    await d?.kill();
  }
  async #start(): Promise<void> {
    this.#closeClients();
    const d = await this.#launch();
    try { this.#drawing = new Set(this.#keepDrawing()); } catch (e) { this.#log(`browser policies could not be read: ${(e as Error).message}`); }
    for (const m of [this.#windows, this.#frames, this.#last, this.#same, this.#pages, this.#probes, this.#urls, this.#rowsOf]) m.clear();
    this.#main = new McpClient(d.port, d.token);
    this.#side = new McpClient(d.port, d.token);
    this.#shots = new McpClient(d.port, d.token);
    this.#page = new PageTools(new McpClient(d.port, d.token));
    this.#driver = d;
    this.#system.apps().catch(() => {}); // so that the first "open X" need not wait for it
  }
  async stop(): Promise<void> {
    this.#stops++;
    await this.#starting?.catch(() => {});
    await this.#cancelling?.catch(() => {});
    if (!this.#driver) return;
    // Closing the separate browsers takes seconds. While something is being sent, the driver has to go first.
    if (this.#driver.alive() && !this.#busy.size) await this.#page.end();
    await this.#kill();
    // Those the driver did not close. Window and process must still belong together, or the number may be another program by now.
    for (const [id, pid] of this.#agents) try { if (ownerOf(id) === pid) process.kill(pid); } catch (e) { this.#log(`the separate browser could not be closed: ${(e as Error).message}`); }
    this.#agents.clear();
  }
  /** Stays true during a cancel: the engine is replacing its driver, it has not crashed. */
  running(): boolean { return !!this.#cancelling || (this.#driver?.alive() ?? false); }
  #own(d: Driver): McpClient { const c = new McpClient(d.port, d.token); this.#extra.add(c); return c; }
  #done(c: McpClient): void { c.close(); this.#extra.delete(c); }
  #closeClients(): void { for (const c of this.#extra) this.#done(c); this.#main?.close(); this.#side?.close(); this.#shots?.close(); this.#page?.close(); }

  #up(): Driver {
    if (!this.#driver?.alive()) throw new EngineError('not_running', 'the driver is not running');
    return this.#driver;
  }
  #call(c: McpClient, tool: string, args: Record<string, unknown>, timeoutMs = READ_MS): Promise<ToolResult> { this.#up(); return c.call(tool, args, timeoutMs); }

  // ---- windows ----
  async windows(): Promise<WindowRef[]> {
    await this.#settled();
    this.#up();
    const all = (await this.#list()).filter(w => w.visible && w.title.trim()).map(plain);
    this.#windows = new Map(all.map(w => [w.windowId, w]));
    return all;
  }
  /** Every window, front first. z is 0 for the one in front, as in WinApi; the driver counts the other way round. */
  async #list(): Promise<Listed[]> {
    const r = await this.#call(this.#side, 'list_windows', {});
    if (r.isError || !Array.isArray(r.data.windows)) throw new EngineError('failed', 'the driver could not list windows');
    return [...r.data.windows].sort((a, b) => b.z_index - a.z_index).map((w, z) => ({
      pid: Number(w.pid), windowId: Number(w.window_id), title: String(w.title ?? ''), app: String(w.app_name ?? ''),
      bounds: rect(w.bounds) ?? { x: 0, y: 0, width: 0, height: 0 }, z, visible: !!(w.is_on_screen || w.minimized), minimized: !!w.minimized,
    }));
  }
  async #window(id: number): Promise<WindowRef> {
    this.#up();
    const known = this.#windows.get(id);
    if (known) return known;
    const w = (await this.#list()).find(x => x.windowId === id); // also windows without a title, such as some dialogs
    if (!w) throw new EngineError('window_gone', `window ${id} does not exist`);
    const ref = plain(w);
    this.#windows.set(id, ref);
    return ref;
  }
  /** Turns a failed read into the right error: the window may have closed since we listed it. */
  async #failed(w: WindowRef, what: string): Promise<never> {
    this.#windows.delete(w.windowId);
    const now = (await this.#list()).find(x => x.windowId === w.windowId);
    if (!now) throw new EngineError('window_gone', `window ${w.windowId} does not exist any more`);
    if (now.pid !== w.pid) throw new EngineError('window_gone', `window ${w.windowId} now belongs to another program`);
    if (now.minimized) throw new EngineError('failed', MINIMISED);
    throw new EngineError('failed', what);
  }

  // ---- looking ----
  async look(windowId: number, r: LookRequest): Promise<LookResult> {
    await this.#settled();
    const w = await this.#window(windowId);
    if (r.mode === 'image') return this.#image(w, r.maxEdge ?? MAX_EDGE);
    if (r.mode === 'crop') return this.#crop(w, r.crop, r.maxEdge ?? MAX_EDGE);
    const extra = r.mode === 'changes' ? { since: 'latest' } : r.query ? { query: r.query } : {};
    const { state, missing } = await this.#awake(this.#main, w, await this.#read(this.#main, w, extra), extra);
    this.#note(w, state, !extra.query);
    const body = changesOf(state);
    const isDiff = state.since_status === 'diff' || state.since_status === 'no_change';
    const head = [isDiff || !body ? '' : `refs: ${state.snapshot_id}:N for row [N]`, missing ? PAGE_MISSING : '', this.#stale(w, state) ? `note: ${COVERED}` : ''].filter(Boolean);
    const quiet = state.since_status === 'no_change' && !missing && !this.#stale(w, state);
    const url = isBrowser(w.app) ? this.#urls.get(windowId) : undefined;
    if (r.mode === 'tree' && r.query) this.#urls.delete(windowId); // the next list of changes may not start from this read
    return {
      window: this.#windows.get(windowId) ?? w, ...(url ? { pageUrl: url } : {}),
      tree: quiet ? '' : [...head, body || (r.query ? 'no row matches' : '')].filter(Boolean).join('\n'),
      ...(state.truncated ? { truncated: true } : {}),
    };
  }
  async #read(c: McpClient, w: WindowRef, extra: Record<string, unknown>): Promise<State> {
    const r = await this.#call(c, 'get_window_state', { pid: w.pid, window_id: w.windowId, include_screenshot: false, ...extra });
    return r.isError ? this.#failed(w, 'the window could not be read') : r.data;
  }
  /**
   * The first read of a Chromium window only wakes its accessibility: the page itself shows up in a later read.
   * Waits for it once per window and page title, so that a page without content does not cost the wait every time.
   */
  async #awake(c: McpClient, w: WindowRef, state: State, args: Record<string, unknown>): Promise<{ state: State; missing: boolean }> {
    const title = String(state.window_title ?? w.title);
    if (!isChromium(w.app) || hasPage(state)) {
      if (isChromium(w.app)) this.#pages.set(w.windowId, { title, ok: true });
      return { state, missing: false };
    }
    if (dialogOf(state, w.app)) return { state, missing: false };
    const known = this.#pages.get(w.windowId);
    if (known?.title === title) return { state, missing: !known.ok };
    const { query: _q, since: _s, ...whole } = args;
    let full = state;
    for (const end = Date.now() + WAKE_FOR_MS; Date.now() < end && !hasPage(full);) {
      await sleep(WAKE_EVERY_MS);
      full = await this.#read(c, w, whole);
    }
    const ok = hasPage(full);
    this.#pages.set(w.windowId, { title: String(full.window_title ?? title), ok });
    return { state: args.query ? await this.#read(c, w, args) : full, missing: !ok };
  }
  #stale(w: WindowRef, s: State): boolean { return isStale(s, this.#drawing.has(w.app.toLowerCase())); }
  /** Remembers what a read on #main told us about the window. */
  #note(w: WindowRef, s: State, whole = true): void {
    if (typeof s.snapshot_id !== 'string') return;
    if (s.since_status === 'no_change' && typeof s.since === 'string') {
      if (this.#same.size > 2000) this.#same.clear();
      this.#same.set(s.since, s.snapshot_id);
    }
    if (whole) this.#last.set(w.windowId, { id: s.snapshot_id, at: Date.now() }); // a filtered read has other rows, so nothing can be compared with it
    if (this.#rowsOf.size > 30) for (const old of [...this.#rowsOf.keys()].slice(0, 10)) this.#rowsOf.delete(old);
    // In Explorer only what this read itself said: a file must not be taken for the one that had its place before.
    this.#rowsOf.set(s.snapshot_id, rowsOf(s, isExplorer(w.app) && s.since_status === 'diff' ? undefined : this.#rowsOf.get(String(s.since))));
    if (s.since_status !== 'no_change') {
      const url = pageUrl(s), silent = s.since_status === 'diff' && !hasPage(s); // the page's row did not change
      if (url) this.#urls.set(w.windowId, url); else if (!silent) this.#urls.delete(w.windowId);
    }
    this.#windows.set(w.windowId, { ...w, title: String(s.window_title ?? w.title), bounds: rect(s.window_bounds) ?? w.bounds });
  }

  /** A picture of the window, and in a browser also where the page is, both from the same driver call. */
  async #shoot(w: WindowRef, maxEdge: number): Promise<Shot> {
    const web = isBrowser(w.app), drawsLate = isChromium(w.app); // only a read of the tree tells whether such a window is covered
    for (let again = false; ; again = true) {
      const r = await this.#call(this.#shots, 'get_window_state', {
        pid: w.pid, window_id: w.windowId, max_image_dimension: maxEdge,
        ...(web || drawsLate ? { tree_format: 'elements', max_elements: !web ? 5 : again ? 2000 : 250 } : { include_accessibility_tree: false }),
      });
      const png = r.images[0], b = rect(r.data.window_bounds);
      if (r.isError || !png || !b || r.data.screenshot_error) return this.#failed(w, 'the window could not be captured');
      const page = web ? pageArea(r.data) : null;
      if (web && !page && !again) { // not readable yet, or cut before it was certain which document is the page
        if (!pageRow(r.data) && !r.data.truncated) await this.#awake(this.#shots, w, r.data, { tree_format: 'elements' });
        continue;
      }
      const raster = decodePng(png);
      // With a picture, window_bounds is exactly the captured area in screen pixels.
      return { raster, png, origin: { x: b.x, y: b.y }, scale: Number(r.data.frame_scale ?? 1), nativeWidth: Number(r.data.screenshot_original_width ?? raster.width), page, url: web ? pageUrl(r.data) : undefined, stale: this.#stale(w, r.data) };
    }
  }
  /** The page inside the picture. Rounded inwards, so that no row of the browser's own controls is left. */
  #pageCut(s: Shot): Rect | null {
    if (!s.page) return null;
    const x = clamp(Math.ceil((s.page.x - s.origin.x) * s.scale), 0, s.raster.width), y = clamp(Math.ceil((s.page.y - s.origin.y) * s.scale), 0, s.raster.height);
    const right = clamp(Math.floor((s.page.x + s.page.width - s.origin.x) * s.scale), 0, s.raster.width), bottom = clamp(Math.floor((s.page.y + s.page.height - s.origin.y) * s.scale), 0, s.raster.height);
    return right - x >= 16 && bottom - y >= 16 ? { x, y, width: right - x, height: bottom - y } : null;
  }
  #result(w: WindowRef, s: Shot, cut: Rect, maxEdge: number, pageOnly: boolean): LookResult {
    const whole = cut.width === s.raster.width && cut.height === s.raster.height && Math.max(cut.width, cut.height) <= maxEdge;
    const { raster, factor } = whole ? { raster: s.raster, factor: 1 } : cropRaster(s.raster, cut, maxEdge);
    const image: Img = {
      png: whole ? s.png : encodePng(raster), width: raster.width, height: raster.height,
      origin: { x: s.origin.x + cut.x / s.scale, y: s.origin.y + cut.y / s.scale }, scale: s.scale / factor,
    };
    return { window: w, image, ...(hasBlankRegion(raster) ? { blankRegion: true } : {}), ...(pageOnly ? { pageOnly: true } : {}), ...(s.url ? { pageUrl: s.url } : {}), ...(s.stale ? { tree: `note: ${COVERED}; the image may be from the moment it was covered` } : {}) };
  }
  async #image(w: WindowRef, maxEdge: number): Promise<LookResult> {
    if (!(Number.isInteger(maxEdge) && maxEdge >= 64)) throw new EngineError('failed', 'maxEdge must be a whole number of at least 64');
    const s = await this.#shoot(w, maxEdge), { width, height } = s.raster, page = this.#pageCut(s);
    const cut = page ?? { x: 0, y: 0, width, height };
    this.#frames.set(w.windowId, { maxEdge, width, height, nativeWidth: s.nativeWidth, cut });
    return this.#result(w, s, cut, maxEdge, !!page);
  }
  /** `area` is in pixels of the last image. The cut is taken from a fresh capture in full resolution. */
  async #crop(w: WindowRef, area: Rect | undefined, maxEdge: number): Promise<LookResult> {
    const f = this.#frames.get(w.windowId);
    if (!f) throw new EngineError('failed', 'take an image of the window first; the crop is given in its pixels');
    if (!area) throw new EngineError('failed', 'the crop area is missing');
    const s = await this.#shoot(w, 0), full = s.raster, k = full.width / f.width;
    if (Math.abs(full.width / full.height - f.width / f.height) > 0.01 || full.width !== f.nativeWidth) throw new EngineError('failed', 'the window changed size since the last image; take a new one');
    const page = this.#pageCut(s), room = page ?? { x: 0, y: 0, width: full.width, height: full.height };
    const left = f.cut.x + area.x, top = f.cut.y + area.y;
    const x = clamp(Math.floor(left * k), room.x, room.x + room.width), y = clamp(Math.floor(top * k), room.y, room.y + room.height);
    const cut = {
      x, y, width: clamp(Math.ceil((left + area.width) * k), x, room.x + room.width) - x, height: clamp(Math.ceil((top + area.height) * k), y, room.y + room.height) - y,
    };
    if (!(cut.width >= 1 && cut.height >= 1)) throw new EngineError('failed', 'the crop area lies outside the image');
    return this.#result(w, s, cut, maxEdge, !!page);
  }

  async probe(windowId: number, p: Point): Promise<Probe | null> {
    try {
      const w = await this.#window(windowId);
      let c = this.#probes.get(windowId);
      if (!c || Date.now() - c.at > PROBE_REUSE_MS) {
        const args = { tree_format: 'elements', max_elements: PROBE_ELEMENTS };
        const state = this.#read(this.#side, w, args).then(s => this.#awake(this.#side, w, s, args)).then(a => a.state);
        c = { at: Date.now(), state };
        if (this.#probes.size > 50) this.#probes.clear();
        this.#probes.set(windowId, c);
        state.catch(() => { this.#probes.delete(windowId); });
      }
      return pick(await c.state, p, isBrowser(w.app));
    } catch { return null; }
  }

  // ---- acting ----
  act(windowId: number, steps: Step[]): Promise<ActResult> { return this.#work(() => this.#act(windowId, steps)); }
  async #act(windowId: number, steps: Step[]): Promise<ActResult> {
    const w = await this.#window(windowId);
    const refuse = (index: number, reason: string): ActResult =>
      ({ outcome: 'refused', steps: [{ index, outcome: 'refused', note: reason }], stoppedAt: index, reason, needsForeground: false, changes: '' });
    const many = tooMany(steps);
    if (!steps.length || many) return { outcome: 'refused', steps: [], reason: many ?? 'no steps given', needsForeground: false, changes: '' };
    for (const [i, s] of steps.entries()) {
      const bad = stepProblem(s) ?? this.#positionProblem(windowId, s);
      if (bad) return refuse(i, bad);
    }
    if (isChromium(w.app) && !this.#pages.has(windowId)) {
      const { state } = await this.#awake(this.#main, w, await this.#read(this.#main, w, {}), {});
      this.#note(w, state);
    }

    const folder = isExplorer(w.app), opens = folder ? steps.findIndex(alwaysOpens) : -1;
    if (opens >= 0) return refuse(opens, NO_OPENING);

    const reports: StepReport[] = [], changes: string[] = [];
    let reason: string | undefined, needsForeground = false, stoppedAt: number | undefined;
    const fail = (index: number, why: string, foreground = false) => { stoppedAt = index; reason = why; needsForeground = foreground; };
    // A position in an image needs a capture right before it, a check a read before and after its step alone. Everything else is one call.
    // In a covered window every step is judged alone, because a later one could already work with an old tree.
    const covered = steps.length > 1 && isChromium(w.app) && this.#stale(w, await this.#read(this.#side, w, { max_elements: 5 }));
    // In a program of the classic kind typing may need a second way, see #typed. A step that closes the window is proven by that alone.
    const classic = !isChromium(w.app) && !folder && steps.some(s => s.do === 'type') && this.#system.hasFields(windowId), closing = (s: Step) => closes(s, r => this.#row(r)?.label);
    const alone = (s: Step) => covered || !!s.expect || folder && s.do === 'click' || classic && s.do === 'type' || closing(s), own = (s: Step) => alone(s) || isPixel(s) || !!s.waitFor;
    const open = steps.some(s => s.expect && 'window' in s.expect || s.waitFor && 'window' in s.waitFor) ? new Set((await this.#list()).map(x => x.windowId)) : new Set<number>();
    const end = Date.now() + ACT_MS;
    for (let from = 0; from < steps.length && stoppedAt === undefined;) {
      let to = from + 1;
      while (!alone(steps[from]!) && to < steps.length && !own(steps[to]!)) to++;
      const part = steps.slice(from, to), first = part[0]!;
      const refused = (why: string) => { reports.push({ index: from, outcome: 'refused', note: why }); fail(from, why); };
      try {
        if (Date.now() > end) { refused('the steps ran out of time before this one'); break; }
        if (first.waitFor) {
          const got = await this.#until(w, first.waitFor, Math.min(WAIT_FOR_MS, end - Date.now()), open);
          if (!got.held) { refused(got.dialog ? modalOpen(got.dialog) : notReady(first.waitFor)); break; }
        }
        if (isPixel(first)) {
          const f = this.#frames.get(windowId)!;
          const c = await this.#call(this.#main, 'get_window_state', { pid: w.pid, window_id: w.windowId, include_accessibility_tree: false, max_image_dimension: f.maxEdge });
          if (c.isError || c.data.screenshot_error) await this.#failed(w, 'the window could not be captured');
          if (Number(c.data.screenshot_width) !== f.width || Number(c.data.screenshot_height) !== f.height) { refused('the window changed size since the last image; take a new one'); break; }
        }
        if (folder && first.do === 'click' && clicksOpener(first, await this.#rows(w), r => this.#row(r)?.label)) { refused(NO_OPENING); break; }
        const was = first.expect ? await this.#check(w, first.expect, open) : undefined, token = was?.state && !folder ? tokenFor(first, was.state) : undefined;
        const field = classic && first.do === 'type' && first.text ? await this.#field(w, first, was?.state) : undefined;
        const shown = closing(first) && (await this.#list()).some(x => x.windowId === windowId && x.visible);
        const j = await this.#batch(w, part, from, part.map(s => toDriver(this.#place(windowId, this.#fresh(s)), w)), first.expect && (() => this.#seen(w, first.expect!, open)), token);
        if (field) await this.#typed(w, first as Step & { do: 'type' }, field, j);
        const last = j.reports.at(-1), closed = !!last && last.outcome !== 'refused' && (shown || j.unread) && await this.#closed(w, shown, shown && !isChromium(w.app) ? CLOSE_MS : 0);
        if (closed && (shown || !j.failed)) { Object.assign(last, { outcome: 'verified', note: CLOSED }); j.failed = false; }
        reports.push(...j.reports);
        if (j.changes) changes.push(j.changes);
        if (j.failed) fail(j.reports.at(-1)?.index ?? from, j.reason ?? 'the step failed', j.needsForeground);
        else if (first.expect) await this.#confirm(w, first.expect, was!.held, j.seen ?? this.#seen(w, first.expect, open), !j.changes, reports, changes, fail);
        if (closed && to < steps.length && stoppedAt === undefined) fail(to - 1, `${CLOSED}, so the steps after it were not sent`);
        if (covered || j.stale) {
          if (stoppedAt !== undefined) reason = `${reason}; ${COVERED}`;
          else if (reports.slice(-part.length).some(x => x.outcome === 'unverified')) {
            const why = `${COVERED}, and the result cannot be confirmed; look before you repeat a step that was sent`;
            if (to < steps.length) fail(to - 1, `${why}; the steps after it were not sent`);
            else reason = why;
          }
        }
      } catch (e) {
        // Once something may have been sent, an error alone would invite the reader to do it all again.
        if (!(e instanceof EngineError) || !(e instanceof LostAnswer) && !reports.length) throw e;
        const lost = e instanceof LostAnswer;
        const why = lost ? `${e.message}; ${MAYBE_SENT}` : `${e.code}: ${e.message}; the steps before it were sent, so look before you repeat them`;
        reports.push({ index: from, outcome: lost ? 'unverified' : 'refused', note: why });
        fail(from, why);
      }
      from = to;
    }
    const failed = stoppedAt !== undefined;
    const outcome = failed && reports.length === 1 && reports[0]!.outcome === 'refused' ? 'refused'
      : !failed && reports.length === steps.length && reports.every(s => s.outcome === 'verified') ? 'verified' : 'unverified';
    return { outcome, steps: reports, ...(stoppedAt === undefined ? {} : { stoppedAt }), ...(reason ? { reason } : {}), needsForeground, changes: changes.join('\n') };
  }
  /** The classic text field that a step types into, with what it holds before. */
  async #field(w: WindowRef, s: Step & { do: 'type' }, state?: State): Promise<{ at: Field; before: string; replaces: boolean } | undefined> {
    let id: string | undefined;
    if (s.on) {
      if ('xImg' in s.on) return undefined;
      const e = 'ref' in s.on ? this.#row(s.on.ref) ?? await this.#named(w, s.on.ref) : rowOf(s.on, state ?? await this.#rows(w));
      if (!e?.id) return undefined;
      id = e.id;
    }
    const at = this.#system.field(w.windowId, id), before = at?.text();
    return at && typeof before === 'string' ? { at, before, replaces: at.selected() === s.text.length } : undefined;
  }
  /** A row that our lists do not hold, because the last one named only what had changed. Known for certain only while nothing has changed since. */
  async #named(w: WindowRef, ref: string): Promise<Row | undefined> {
    const [since, index] = ref.split(':'), s = await this.#read(this.#main, w, { since });
    this.#note(w, s);
    const e = s.since_status === 'no_change' ? (await this.#rows(w)).elements?.find((x: any) => String(x.element_index) === index) : undefined;
    return e && asRow(e);
  }
  /**
   * Proves the typing by what the field itself holds. When that shows that nothing at all has arrived, and only then, the text is put in
   * another way. Selected text of the same length could be the very same text, so then an unchanged field proves nothing.
   */
  async #typed(w: WindowRef, s: Step & { do: 'type' }, f: { at: Field; before: string; replaces: boolean }, j: Judged & { changes: string }): Promise<void> {
    const last = j.reports.at(-1)!;
    if (last.outcome === 'refused' && !j.needsForeground) return;
    let now = f.at.text(), again = false;
    if (now === f.before) { await sleep(ARRIVES_MS); now = f.at.text(); }
    if (now === f.before && !f.replaces && f.at.insert(s.text)) { again = true; now = f.at.text(); }
    if (now === null || !arrived(f.before, now, s.text)) return;
    Object.assign(j, { failed: false, needsForeground: false, reason: undefined });
    last.outcome = 'verified'; delete last.note;
    if (!again) return;
    const state = await this.#read(this.#main, w, { since: 'latest' }).catch(() => null);
    if (state) { this.#note(w, state); j.changes = [j.changes, changesOf(state)].filter(Boolean).join('\n'); }
  }
  /** Whether the window is gone. One that was `shown` before may also be hidden now, as programs do that stay next to the clock. */
  async #closed(w: WindowRef, shown: boolean, ms: number): Promise<boolean> {
    for (const end = Date.now() + ms; ; await sleep(50)) {
      const now = await this.#list().catch(() => undefined);
      if (now && !now.some(x => x.windowId === w.windowId && x.pid === w.pid && (x.visible || !shown))) { this.#windows.delete(w.windowId); return true; }
      if (Date.now() >= end) return false;
    }
  }
  #row(ref: string): Row | undefined { const [snap, index] = ref.split(':'); return this.#rowsOf.get(snap!)?.get(index!); }
  /** After a step that was sent: waits for its expectation and turns the last report into what we really saw. Never throws. */
  async #confirm(w: WindowRef, c: Check, before: boolean | null, seen: Promise<Got>, missed: boolean, reports: StepReport[], changes: string[], fail: (index: number, why: string) => void): Promise<void> {
    const last = reports.at(-1)!, got = await seen;
    if (!got.held) {
      last.outcome = 'unverified';
      last.note = [notSeen(c), last.note].filter(Boolean).join('; ');
      return fail(last.index, notSeen(c));
    }
    const p = proof(before);
    if (last.outcome !== 'verified') last.outcome = p.outcome;
    if (last.outcome !== 'verified' && p.note) last.note = [p.note, last.note].filter(Boolean).join('; ');
    // The effect came after the changes were read, so they do not show it yet.
    if ((got.reads > 1 || missed) && !('window' in c)) {
      const s = await this.#read(this.#main, w, { since: 'latest' }).catch(() => null);
      if (s) { this.#note(w, s); const more = changesOf(s); if (more) changes.push(more); }
    }
  }
  #rows(w: WindowRef): Promise<State> { return this.#read(this.#side, w, { tree_format: 'elements', max_elements: CHECK_ELEMENTS }); }
  /** held: null when it cannot be told. `open`: windows that were there before the first step. */
  async #check(w: WindowRef, c: Check, open: ReadonlySet<number>): Promise<{ held: boolean | null; dialog?: { title: string; windowId?: number } | null; state?: State }> {
    if ('window' in c) {
      // Only windows of the same program. Where one program holds many documents, those that were open before do not count either: a yes would tell that they exist.
      const many = isBrowser(w.app) || hasDocumentTabs(w.app) || isExplorer(w.app), want = c.window.toLowerCase();
      return { held: (await this.#list()).some(x => x.visible && x.pid === w.pid && x.title.toLowerCase().includes(want) && (!many || x.windowId === w.windowId || !open.has(x.windowId))) };
    }
    try {
      const s = await this.#rows(w), seen = visible(s, w.app);
      return { held: holds(c, this.#stale(w, s) ? { ...seen, whole: false } : seen), dialog: s.window_enabled === false ? dialogOf(s, w.app) : null, state: s };
    } catch (e) {
      if (e instanceof EngineError && e.code === 'window_gone' && 'gone' in c) return { held: true };
      throw e;
    }
  }
  async #until(w: WindowRef, c: Check, ms: number, open: ReadonlySet<number>) {
    const end = Date.now() + ms;
    for (let reads = 1; ; reads++) {
      const got = { ...await this.#check(w, c, open), reads };
      if (got.held || Date.now() >= end) return got;
      await sleep([15, 30, 60][reads - 1] ?? 100);
    }
  }
  /** The check after a step. Never rejects. */
  #seen(w: WindowRef, c: Check, open: ReadonlySet<number>): Promise<Got> { return this.#until(w, c, EXPECT_MS, open).catch(() => ({ held: null, reads: 0 })); }
  /**
   * `check` starts once the step is sent. Then what changed is read at the same time and not before it, which saves a whole read.
   * `token`: the element of a single step that names one, from the read on #side just before.
   */
  async #batch(w: WindowRef, part: Step[], base: number, sent: Record<string, unknown>[], check?: () => Promise<Got>, token?: string) {
    // A step found by name makes the driver read the window first. Any other needs our last read as the "before" state.
    const s = part[0]!, reads = 'on' in s && s.on && 'name' in s.on, last = this.#last.get(w.windowId);
    const known = last && Date.now() - last.at < KEPT_MS ? last.id : undefined, apart = !!check && !!known, before = reads ? undefined : known, me = { pid: w.pid, window_id: w.windowId };
    this.#up();
    const send = (c: McpClient, steps: Record<string, unknown>[]) => this.#call(c, 'run_steps', { ...me, delivery_mode: 'background', steps, ...(apart ? {} : { observe: { ...me, ...(before ? { since: before } : {}) } }) }, BATCH_MS)
      .catch((e: unknown) => { throw e instanceof EngineError ? new LostAnswer(e.code, e.message) : e; });
    const quick = apart && token ? await send(this.#side, [toDriver({ ...s, on: { ref: token } } as Step, w)]) : undefined;
    // The element was replaced meanwhile, so nothing was sent: the driver looks for the name itself.
    const r = quick && !isOutdated(quick.data) ? quick : await send(this.#main, sent);
    this.#probes.delete(w.windowId);
    if (r.isError && !Array.isArray(r.data.steps) && r.data.code !== 'invalid_batch') await this.#failed(w, 'the driver could not run the steps');
    const seen = apart && !r.isError ? check() : undefined;
    // What was sent stays sent, also when the window cannot be read any more.
    let state: State = apart ? await this.#read(this.#main, w, { since: known }).catch(() => ({})) : r.data.observation?.state ?? {};
    if (state.window_id !== undefined && Number(state.window_id) !== w.windowId) state = {}; // never the rows of another window under this one
    const rows = known ? this.#rowsOf.get(known) : undefined, unread = typeof state.snapshot_id !== 'string';
    this.#note(w, state);
    return { ...judge(part, base, { ...r.data, observation: { state } }, w.app, rows), changes: changesOf(state), stale: this.#stale(w, state), seen, unread };
  }
  #positionProblem(windowId: number, s: Step): string | null {
    if (!('on' in s && s.on && 'xImg' in s.on)) return null;
    const f = this.#frames.get(windowId);
    if (!f) return 'take an image of the window first; the position is given in its pixels';
    return s.on.xImg < f.cut.width && s.on.yImg < f.cut.height ? null : `the position lies outside the last image, which is ${f.cut.width} x ${f.cut.height}`;
  }
  /** From a pixel of the image we gave out to a pixel of the driver's picture of the whole window. */
  #place(windowId: number, s: Step): Step {
    const f = this.#frames.get(windowId);
    return f && 'on' in s && s.on && 'xImg' in s.on ? { ...s, on: { xImg: s.on.xImg + f.cut.x, yImg: s.on.yImg + f.cut.y } } as Step : s;
  }
  /** Follows a reference to the newest snapshot that is known to have the same rows. */
  #fresh(s: Step): Step {
    if (!('on' in s && s.on && 'ref' in s.on)) return s;
    let [snap, row] = s.on.ref.split(':') as [string, string];
    for (let next = this.#same.get(snap); next; next = this.#same.get(snap)) snap = next;
    return { ...s, on: { ref: `${snap}:${row}` } } as Step;
  }

  script(windowId: number, code: string, timeoutMs: number): Promise<ScriptResult> { return this.#work(() => this.#script(windowId, code, timeoutMs)); }
  async #script(windowId: number, code: string, timeoutMs: number): Promise<ScriptResult> {
    const w = await this.#window(windowId), d = this.#up(), web = isBrowser(w.app);
    const bad = noScript(w.app) ?? scriptProblem(code);
    if (bad) return { ok: false, value: '', reason: bad };
    const ms = clamp(Math.round(timeoutMs) || 0, 100, 60_000);
    const c = this.#own(d); // Own connection: a script must not reach references or baselines of others.
    try {
      const r = await c.call('run_script', { script: wrapScript(w, code, web), timeout_ms: ms }, ms + 10_000);
      const { lines, urls } = readOutput(r.data.console), read = web ? { urls } : {};
      const value = r.data.value === undefined || r.data.value === null ? '' : typeof r.data.value === 'string' ? r.data.value : JSON.stringify(r.data.value);
      const out = [value, lines.length && `console:\n${lines.join('\n')}`].filter(Boolean).join('\n');
      if (!r.isError && r.data.ok !== false) return { ok: true, value: out, ...read };
      const e = r.data.error ?? {}, message = String(e.message ?? 'the script failed').slice(0, 300);
      const did = (Array.isArray(r.data.calls) ? r.data.calls : []).filter((x: any) => x?.ok && !['get_app', 'find', 'get_window_state', 'wait_for'].includes(x.op)).length;
      return { ok: false, value: out, reason: `${/failed: other_tabs\b/.test(message) ? NO_SCRIPT : message}${did ? `; ${did} action(s) before it were already sent` : ''}`, ...read };
    } catch (e) {
      if (!(e instanceof EngineError)) throw e;
      return { ok: false, value: '', reason: `${e.message}; the script may have carried out some of its actions, so look before you repeat it` };
    } finally { this.#done(c); this.#probes.delete(windowId); }
  }

  // ---- opening ----
  /** The window that opened. Its z is 0 when the program took the foreground, which we can neither prevent nor undo here. */
  open(target: OpenTarget): Promise<WindowRef | null> { return this.#work(() => this.#open(target)); }
  async #open(target: OpenTarget): Promise<WindowRef | null> {
    this.#up();
    const now = await this.#list(), before = new Set(now.filter(w => w.visible).map(w => w.windowId)); // one that sits next to the clock shows up as new
    const agent = target.app?.trim().toLowerCase() === AGENT_BROWSER;
    if (agent) {
      const bad = target.path ? 'the separate browser opens only addresses' : target.url === undefined ? null : planOpen({ url: target.url }, []);
      if (typeof bad === 'string') throw new EngineError('unsupported', bad);
      const own = await this.#page.launch(), w = await this.#appears(before, { apps: [] }, () => own);
      if (w) this.#agents.set(w.windowId, w.pid);
      if (w && target.url) {
        const r = await this.#page.run(w, { op: 'goto', url: target.url });
        if (!r.ok) throw new EngineError('failed', r.reason ?? 'the address could not be opened');
        this.#windows.delete(w.windowId);
        return this.#window(w.windowId); // the title is that of the page now
      }
      return w;
    }
    let plan: Launch | string | NoSuchProgram = this.#plan(target, now, []);
    const menu = (fresh = false) => this.#system.apps(fresh).catch(e => { this.#log(`the Start menu could not be read: ${(e as Error).message}`); return [] as StartApp[]; });
    if (plan === NOT_INSTALLED) plan = this.#plan(target, now, await menu()); // it may be behind an entry of the Start menu
    if (typeof plan === 'string') throw new EngineError('unsupported', plan);
    if (target.path && !this.#system.exists(target.path)) throw new EngineError('failed', 'there is no such file or folder');
    let pid = this.#starter(plan.program, plan.argv);
    if (pid === null && target.app && !/[\\/]/.test(target.app)) {
      plan = planStartApp(target, await menu());
      if (plan instanceof NoSuchProgram) plan = planStartApp(target, await menu(true)); // it may have been installed just now
      if (plan instanceof NoSuchProgram) throw plan;
      if (typeof plan === 'string') throw new EngineError('unsupported', plan);
      if (plan.file && this.#system.marked(plan.file)) throw new EngineError('unsupported', FROM_INTERNET);
      pid = this.#starter(plan.program, plan.argv);
    }
    if (pid === null) throw new EngineError('failed', 'the program was not found');
    const started = pid, launched = plan as Launch;
    try { return await this.#appears(before, launched, () => started, !target.path && !target.url); }
    catch (e) { throw e instanceof EngineError && e.code === 'not_running' ? new EngineError('failed', 'the program was started, but then the driver stopped; look at the windows before you open it again') : e; }
  }
  #plan(target: OpenTarget, now: Listed[], apps: StartApp[]): Launch | string {
    return planOpen(target, now.filter(w => w.visible), {
      isFolder: p => this.#system.isFolder(p),
      isRegistered: p => [this.#system.registered(p.split('\\').at(-1)!.toLowerCase()), ...apps.map(a => a.id)].some(x => x?.toLowerCase() === p.toLowerCase()),
    });
  }
  async #appears(before: ReadonlySet<number>, plan: { apps: string[]; title?: string }, pid: () => number | undefined, again = false): Promise<WindowRef | null> {
    const start = Date.now();
    let started = 0; // when the program was known to run
    for (; Date.now() < start + OPEN_MS; await sleep(120)) {
      const id = pid();
      if (id && !started) started = Date.now();
      const now = (await this.#list()).filter(x => x.visible), ago = started ? Date.now() - started : 0;
      const found = findOpened(now, before, plan, id, ago > ANY_WINDOW_MS) ?? (again && ago > SAME_WINDOW_MS ? findRunning(now, plan) : null);
      if (!found) continue;
      // Some programs bring themselves to the front shortly after they appear. The caller sees that as z 0.
      await sleep(200);
      const w = plain((await this.#list()).find(x => x.windowId === found.windowId) ?? found as Listed);
      this.#windows.set(w.windowId, w);
      if (w.z === 0) this.#log('the opened window came to the front');
      return w;
    }
    return null;
  }

  page(windowId: number, r: PageRequest): Promise<PageResult> { return this.#work(() => this.#onPage(windowId, r)); }
  async #onPage(windowId: number, r: PageRequest): Promise<PageResult> {
    const w = await this.#window(windowId);
    this.#up();
    try { return await this.#page.run(w, r); }
    catch (e) {
      if (!(e instanceof EngineError) || r.op === 'read') throw e;
      return { ok: false, text: '', reason: `${e.message}; it may have been carried out, so look before you repeat it` };
    }
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const rect = (b: any): Rect | null => b && Number.isFinite(b.x) && Number.isFinite(b.width) ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
/** Smallest named element under the point, plus the selected item. */
function pick(s: State, p: Point, browser: boolean): Probe | null {
  const all: any[] = Array.isArray(s.elements) ? s.elements : [];
  const nameOf = (e: any): string | undefined =>
    // In a browser a tab's name is the title of another page. A password field without a name may be labelled by its content.
    browser && /^tab/i.test(String(e.role)) || e.is_password && (!e.label || e.value === undefined || e.label === e.value) ? undefined : String(e.label ?? '').trim() || undefined;
  let best: any, area = Infinity;
  for (const e of all) {
    const f = e?.frame;
    if (!f || p.x < f.x || p.y < f.y || p.x >= f.x + f.w || p.y >= f.y + f.h || !String(e.label ?? '').trim()) continue;
    if (f.w * f.h <= area) { best = e; area = f.w * f.h; }
  }
  const out: Probe = {};
  if (best) {
    out.role = String(best.role);
    const name = nameOf(best);
    if (name) out.name = name;
    if (best.value !== undefined && !best.is_password && !(browser && /^tab/i.test(out.role))) out.value = String(best.value).slice(0, 500);
  }
  const chosen = all.find(e => e?.selected === true && !/^(tab|radio)/i.test(String(e.role)) && nameOf(e));
  if (chosen) out.selectedName = nameOf(chosen)!;
  return Object.keys(out).length ? out : null;
}
