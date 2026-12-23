// In-memory Engine for tests of other modules. No processes, no network, no real windows.
import { hasDocumentTabs, NO_SCRIPT } from './script.ts';
import { EngineError } from '../contract.ts';
import type {
  ActResult, Engine, Img, LookRequest, LookResult, PageRequest, PageResult, Point, Probe, Rect, Step, WindowRef,
} from '../contract.ts';

export type FakeCall = { method: keyof Engine; args: unknown[] };
export type FakeWindow = WindowRef & { tree?: string; changes?: string; image?: Img; blankRegion?: boolean; /** The image shows only the web page. */ pageOnly?: boolean; url?: string };

/** The smallest valid PNG (1x1). Good enough wherever a test only passes images along. */
export const TINY_PNG = new Uint8Array(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));

export function fakeWindow(p: Partial<FakeWindow> = {}): FakeWindow {
  return { pid: 100, windowId: 1, title: 'Okno', app: 'notepad.exe', bounds: { x: 0, y: 0, width: 800, height: 600 }, z: 1, ...p };
}

/**
 * `fake.list` holds the windows, `fake.calls` records every call.
 * Set `fake.onAct` / `onProbe` / `onPage` / `onScript` / `onOpen` to script answers, `fake.fail` to make the next call throw.
 */
export class FakeEngine implements Engine {
  list: FakeWindow[];
  calls: FakeCall[] = [];
  fail: EngineError | null = null;
  onAct: ((windowId: number, steps: Step[]) => ActResult | Promise<ActResult>) | null = null;
  onLook: ((windowId: number, r: LookRequest) => LookResult | Promise<LookResult>) | null = null;
  onProbe: ((windowId: number, p: Point) => Probe | null) | null = null;
  onPage: ((windowId: number, r: PageRequest) => PageResult | Promise<PageResult>) | null = null;
  onScript: ((windowId: number, code: string) => { ok: boolean; value: string; reason?: string; urls?: string[] }) | null = null;
  onOpen: ((t: { app?: string; path?: string; url?: string }) => WindowRef | null) | null = null;
  #up = false;

  constructor(windows: FakeWindow[] = [fakeWindow()], o: { running?: boolean } = {}) {
    this.list = windows;
    this.#up = o.running ?? true;
  }

  async start(): Promise<void> { this.calls.push({ method: 'start', args: [] }); this.#throwPlanned(); this.#up = true; }
  async stop(): Promise<void> { this.calls.push({ method: 'stop', args: [] }); this.#up = false; }
  running(): boolean { return this.#up; }
  /** Only recorded. A test that needs an act to end on cancel does that in `onAct`. */
  async cancel(): Promise<void> { this.calls.push({ method: 'cancel', args: [] }); }
  /** Behaves like a driver that died on its own. */
  crash(): void { this.#up = false; }

  async windows(): Promise<WindowRef[]> { this.#enter('windows', []); return this.list.map(ref); }

  async look(windowId: number, r: LookRequest): Promise<LookResult> {
    this.#enter('look', [windowId, r]);
    const w = this.#window(windowId);
    if (this.onLook) return this.onLook(windowId, r);
    const page = w.url ? { pageUrl: w.url } : {};
    if (r.mode === 'tree') return { window: ref(w), tree: filter(w.tree ?? '', r.query), ...page };
    if (r.mode === 'changes') return { window: ref(w), tree: w.changes ?? '', ...page };
    const image = w.image ?? { png: TINY_PNG, width: w.bounds.width, height: w.bounds.height, origin: origin(w.bounds), scale: 1 };
    const out: LookResult = { window: ref(w), ...page, image: r.mode === 'crop' && r.crop ? crop(image, r.crop) : image };
    if (w.blankRegion) out.blankRegion = true;
    if (w.pageOnly) out.pageOnly = true;
    return out;
  }

  /** Like the real one: null instead of an error when nothing is known. */
  async probe(windowId: number, p: Point): Promise<Probe | null> {
    this.calls.push({ method: 'probe', args: [windowId, p] });
    if (!this.#up || !this.list.some(w => w.windowId === windowId)) return null;
    return this.onProbe ? this.onProbe(windowId, p) : null;
  }

  async act(windowId: number, steps: Step[]): Promise<ActResult> {
    this.#enter('act', [windowId, steps]);
    this.#window(windowId);
    if (this.onAct) return this.onAct(windowId, steps);
    // Same rule as the real engine: without an expectation nobody has seen the effect.
    const reports = steps.map((s, index) => ({ index, outcome: s.expect ? 'verified' as const : 'unverified' as const }));
    const outcome = reports.length > 0 && reports.every(s => s.outcome === 'verified') ? 'verified' : 'unverified';
    return { outcome, steps: reports, needsForeground: false, changes: '' };
  }

  async script(windowId: number, code: string, timeoutMs: number): Promise<{ ok: boolean; value: string; reason?: string; urls?: string[] }> {
    this.#enter('script', [windowId, code, timeoutMs]);
    const w = this.#window(windowId);
    // The real one refuses the program as such; here only a tree with other tabs does, so that a plain test window stays usable.
    if (hasDocumentTabs(w.app) && (w.tree?.match(/\bTabItem\b/g)?.length ?? 0) > 1) return { ok: false, value: '', reason: NO_SCRIPT };
    return this.onScript ? this.onScript(windowId, code) : { ok: true, value: '' };
  }

  async open(target: { app?: string; path?: string; url?: string }): Promise<WindowRef | null> {
    this.#enter('open', [target]);
    if (this.onOpen) return this.onOpen(target);
    const id = Math.max(0, ...this.list.map(w => w.windowId)) + 1;
    const w = fakeWindow({ windowId: id, pid: 100 + id, title: target.url ?? target.path ?? target.app ?? '', app: target.app ?? 'app.exe', z: 0 });
    this.list.push(w);
    return ref(w);
  }

  async page(windowId: number, r: PageRequest): Promise<PageResult> {
    this.#enter('page', [windowId, r]);
    const w = this.#window(windowId);
    return this.onPage ? this.onPage(windowId, r) : { ok: true, text: '', ...(w.url && r.op === 'read' ? { urls: [w.url] } : {}) };
  }

  #enter(method: keyof Engine, args: unknown[]): void {
    this.calls.push({ method, args });
    this.#throwPlanned();
    if (!this.#up) throw new EngineError('not_running', 'fake engine is not running');
  }
  #throwPlanned(): void { const e = this.fail; this.fail = null; if (e) throw e; }
  #window(id: number): FakeWindow {
    const w = this.list.find(x => x.windowId === id);
    if (!w) throw new EngineError('window_gone', `no window ${id}`);
    return w;
  }
}

const ref = ({ pid, windowId, title, app, bounds, z }: WindowRef): WindowRef => ({ pid, windowId, title, app, bounds, z });
const origin = (r: Rect): Point => ({ x: r.x, y: r.y });
const filter = (tree: string, q?: string) => !q ? tree : tree.split('\n').filter(l => l.toLowerCase().includes(q.toLowerCase())).join('\n');
/** The pixels stay the same, only the geometry changes. */
const crop = (i: Img, c: Rect): Img => ({
  png: i.png, width: c.width, height: c.height, scale: i.scale, origin: { x: i.origin.x + c.x / i.scale, y: i.origin.y + c.y / i.scale },
});
