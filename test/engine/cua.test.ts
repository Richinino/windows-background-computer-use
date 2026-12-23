import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { CuaEngine } from '../../src/engine/cua.ts';
import type { Field } from '../../src/engine/edit.ts';
import { decodePng, encodePng } from '../../src/engine/png.ts';
import { paint } from './paint.ts';
import { StubDriver, type Answer } from './stub.ts';

// Answers have the shapes recorded from Cua Driver 0.84.1 on the laptop (200 % scaling).
const SENT = 'Sent, effect not verified: Performed UIA Invoke on [1] (screen (498,604)).';
const win = (o: any = {}) => ({ app_name: 'app.exe', bounds: { x: 31, y: 20, width: 2078, height: 1653 }, is_on_screen: true, minimized: false, pid: 9, title: 'Okno', window_id: 7, z_index: 3, ...o });
const sys = { exists: (p: string) => !p.includes('chýba'), isFolder: (p: string) => !/\.\w+$/.test(p), registered: () => null, marked: (p: string) => p.includes('stiahnuté'), apps: async (fresh?: boolean) => { if (fresh) menu.push(...installed); return [...menu]; }, hasFields: () => !!fields, field: (_w: number, id?: string) => fields?.[id ?? 'focus'] ?? null };
let fields: Record<string, Field> | undefined;
let menu: { name: string; id: string; target?: string }[] = [], installed: typeof menu = [];
const rows = (labels: string[], o: any = {}) => tree({ tree_markdown: undefined, elements_complete: true, elements: labels.map((label, element_index) => ({ element_index, role: 'Text', label })), ...o });
let own: ((program: string, args: string[]) => number | null) | undefined;
let list: any[], alive: boolean, killed: number, stub: StubDriver, e: CuaEngine, snap: number, on: Record<string, (a: any) => Answer>;
const tree = (o: any = {}) => ({ data: { snapshot_id: `s${String(++snap).padStart(8, '0')}`, window_title: 'Okno', window_bounds: { x: 31, y: 20, width: 2078, height: 1653 }, truncated: false, tree_markdown: '- Window "Okno"\n  - [1] Button "Uložiť"', ...o } });
const batch = (steps: any[], state: any = {}, o: any = {}) => ({ data: { ok: steps.every(s => s.ok), executed: steps.length, steps: steps.map((s, index) => ({ index, message: SENT, ...s })), observation: { state: tree({ tree_markdown: undefined, ...state }).data }, ...o }, isError: !steps.every(s => s.ok) });
const picture = (width: number, height: number, o: any = {}) => ({ png: encodePng(paint(width, height, (x, y) => [x % 251, y % 251, 90])), data: { window_bounds: { x: 32, y: 21, width: 2076, height: 1651 }, screenshot_width: width, screenshot_height: height, ...o } });

beforeEach(async () => {
  list = [win()]; own = undefined; fields = undefined; menu = []; installed = []; alive = true; killed = 0; snap = 0;
  on = { list_windows: () => ({ data: { windows: list } }), get_window_state: () => tree(), run_steps: a => batch(a.steps.map(() => ({ ok: true })), { since_status: 'no_change' }) };
  stub = new StubDriver((tool, a) => on[tool]?.(a) ?? { isError: true, text: 'unknown tool', data: {} });
  const port = stubPort = await stub.listen();
  e = new CuaEngine(async () => ({ port, token: 'secret-token', pid: 1, alive: () => alive, kill: async () => { alive = false; killed++; } }), (program, args) => own?.(program, args) ?? null, () => {}, () => ['chrome.exe'], sys);
  await e.start();
});
afterEach(async () => { await e.stop(); await stub.close(); });
const steps = () => stub.tools('run_steps');
let stubPort = 0;

describe('life cycle', () => {
  test('stop leaves no driver and a second start works', async () => {
    expect(e.running()).toBe(true);
    await e.stop();
    expect([e.running(), killed]).toEqual([false, 1]);
    await expect(e.windows()).rejects.toMatchObject({ code: 'not_running' });
    alive = true;
    await Promise.all([e.start(), e.start()]);
    expect((await e.windows()).length).toBe(1);
  });
  test('after a crash the next call fails with not_running', async () => {
    await e.windows();
    alive = false;
    expect(e.running()).toBe(false);
    for (const p of [e.windows(), e.look(7, { mode: 'tree' }), e.act(7, [{ do: 'key', keys: ['a'] }]), e.script(7, 'return 1', 1000), e.page(7, { op: 'read' }), e.open({ app: 'notepad' })]) await expect(p).rejects.toMatchObject({ code: 'not_running' });
    expect(await e.probe(7, { x: 1, y: 1 })).toBeNull();
  });
});

describe('cancel', () => {
  const hang = () => { stub.handler = async (tool, a) => tool.startsWith('run_') ? new Promise(() => {}) : on[tool]!(a); };
  const sent = async (n: number) => { while (stub.calls.filter(c => c.tool.startsWith('run_')).length < n) await new Promise(r => setTimeout(r, 2)); };
  test('without anything running it does nothing', async () => { await e.windows(); await e.cancel(); expect(killed).toBe(0); });
  test('ends a batch with the driver, sends nothing more, and works again', async () => {
    await e.stop(); killed = 0;
    let up = 0;
    const port = stubPort;
    e = new CuaEngine(async () => { up++; let on = true; return { port, token: 'secret-token', pid: 1, alive: () => on, kill: async () => { on = false; killed++; } }; }, () => null);
    await e.start();
    hang();
    const act = e.act(7, [{ do: 'key', keys: ['a'] }, { do: 'key', keys: ['b'] }]), script = e.script(7, 'return 1', 9000);
    await sent(2);
    const both = [e.cancel(), e.cancel()];
    expect(e.running()).toBe(true);
    const next = e.windows();
    await Promise.all(both);
    expect(await act).toMatchObject({ outcome: 'unverified', reason: expect.stringContaining('look before you repeat') });
    expect(await script).toMatchObject({ ok: false, reason: expect.stringContaining('look before you repeat') });
    expect((await next).length).toBe(1);
    expect([killed, up, stub.calls.filter(c => c.tool.startsWith('run_')).length]).toEqual([1, 2, 2]);
    stub.handler = (tool, a) => on[tool]!(a);
    expect((await e.act(7, [{ do: 'key', keys: ['a'] }])).steps.length).toBe(1);
    // stop wins over a cancel that is still going on
    hang();
    const again = e.act(7, [{ do: 'key', keys: ['a'] }]);
    await sent(4);
    const c = e.cancel(); await e.stop(); await c; await again;
    expect([e.running(), up, killed]).toEqual([false, 2, 2]);
  });
});

describe('windows and trees', () => {
  test('lists visible and minimised windows, front first', async () => {
    list = [win(), win({ window_id: 8, z_index: 5, title: 'B' }), win({ window_id: 9, is_on_screen: false }), win({ window_id: 10, title: '' }), win({ window_id: 11, z_index: 1, is_on_screen: false, minimized: true })];
    expect((await e.windows()).map(w => w.windowId)).toEqual([8, 7, 11]);
    expect((await e.windows())[1]).toEqual({ pid: 9, windowId: 7, title: 'Okno', app: 'app.exe', bounds: { x: 31, y: 20, width: 2078, height: 1653 }, z: 1 });
  });
  test('a missing window is window_gone, also when it closed after it was listed', async () => {
    await expect(e.look(99, { mode: 'tree' })).rejects.toMatchObject({ code: 'window_gone' });
    await e.windows();
    list = [];
    on.get_window_state = () => ({ isError: true, text: 'No window with window_id 7 exists.', data: { code: 'tool_invocation_failed' } });
    await expect(e.look(7, { mode: 'tree' })).rejects.toMatchObject({ code: 'window_gone' });
  });
  test('tree names the snapshot its refs belong to', async () => {
    await e.windows();
    const r = await e.look(7, { mode: 'tree', query: 'ulo' });
    expect(Object.keys(r.window).sort()).toEqual(['app', 'bounds', 'pid', 'title', 'windowId', 'z']);
    expect(r.tree).toMatch(/^refs: s00000001:N for row \[N\]\n- Window/);
    expect(stub.tools('get_window_state')[0]).toEqual({ pid: 9, window_id: 7, include_screenshot: false, query: 'ulo' });
  });
  test('changes: nothing, a diff, or everything', async () => {
    on.get_window_state = a => { expect(a.since).toBe('latest'); return tree({ tree_markdown: undefined, since: 's00000001', since_status: 'no_change', tree_diff: 'no change since s00000001.' }); };
    expect((await e.look(7, { mode: 'changes' })).tree).toBe('');
    on.get_window_state = () => tree({ tree_markdown: undefined, since_status: 'diff', tree_diff: 'since s1: 1 added. Use element_tokens s2:N\n+ [2] Text "x"' });
    expect((await e.look(7, { mode: 'changes' })).tree).toBe('since s1: 1 added. Use refs s2:N\n+ [2] Text "x"');
    on.get_window_state = () => tree({ since_status: 'no_baseline', truncated: true });
    expect(await e.look(7, { mode: 'changes' })).toMatchObject({ tree: expect.stringContaining('Uložiť'), truncated: true });
  });
});

describe('page content that wakes up late', () => {
  const bare = { tree_markdown: '- Window "T"\n  - [0] Button "Back"', window_title: 'T' }, full = { tree_markdown: '- Window "T"\n  - [3] Document "T"\n    - [4] Button "Uložiť"', window_title: 'T' };
  beforeEach(() => { list = [win({ app_name: 'SamsungInternet.exe', title: 'T' })]; });
  test('reads again until the page is there, once per page', async () => {
    let n = 0;
    on.get_window_state = () => tree(++n < 3 ? bare : full);
    expect((await e.look(7, { mode: 'tree' })).tree).toContain('Document');
    expect(n).toBe(3);
    await e.look(7, { mode: 'tree' });
    expect(n).toBe(4);
  });
  test('gives up after two seconds, says so, and does not wait again until the page changes', async () => {
    on.get_window_state = () => tree(bare);
    let t = Date.now();
    expect((await e.look(7, { mode: 'tree' })).tree).toMatch(/not readable yet[^]*Back/);
    expect(Date.now() - t).toBeGreaterThan(1800);
    expect(Date.now() - t).toBeLessThan(3000);
    t = Date.now();
    expect((await e.look(7, { mode: 'tree' })).tree).toMatch(/not readable yet/);
    expect(Date.now() - t).toBeLessThan(500);
    let n = 0;
    on.get_window_state = () => tree({ ...(++n < 2 ? bare : full), window_title: 'Iná' });
    expect((await e.look(7, { mode: 'tree' })).tree).toContain('Document');
  });
  test('pageUrl comes from the page row of the same read', async () => {
    list = [win({ app_name: 'msedge.exe' })];
    const doc = (url: string) => `- Window "X" [value="https://nie.sk"]\n  - [3] Edit "Address" [value="nie.sk"]\n  - [12] Document "F \\"1\\"" [value="${url}" id=RootWebArea actions=[text]]\n    - Document "frame" [value="https://ram.sk/"]`;
    const url = async (r: any, o: any) => { on.get_window_state = () => tree(o); return (await e.look(7, r)).pageUrl; };
    expect(await url({ mode: 'tree' }, { tree_markdown: doc('https://a.sk/1') })).toBe('https://a.sk/1');
    expect(await url({ mode: 'changes' }, { since_status: 'no_change', since: 's1', tree_markdown: undefined })).toBe('https://a.sk/1');
    expect(await url({ mode: 'changes' }, { since_status: 'diff', tree_markdown: undefined, tree_diff: 'since\n+ Text "ok"' })).toBe('https://a.sk/1');
    expect(await url({ mode: 'changes' }, { since_status: 'diff', tree_markdown: undefined, tree_diff: 'since\n- [12] Document "F" [value="https://a.sk/1"]\n+ [12] Document "B" [value="https://b.sk/"]' })).toBe('https://b.sk/');
    expect(await url({ mode: 'tree', query: 'x' }, { tree_markdown: '- Window "X"\n  - Text "x"' })).toBeUndefined();
    expect(await url({ mode: 'tree' }, { tree_markdown: '- Window "X"\n  - Document "A" [value="https://a.sk/"]\n  - Document "B" [value="https://b.sk/"]' })).toBeUndefined();
    list = [win()]; await e.windows();
    expect(await url({ mode: 'tree' }, { tree_markdown: doc('https://a.sk/1') })).toBeUndefined();
  });
  test('a query is repeated after the page woke up', async () => {
    let n = 0;
    on.get_window_state = a => ++n < 2 ? tree({ ...bare, tree_markdown: '' }) : tree(a.query ? { ...full, tree_markdown: '- [4] Button "Uložiť"' } : full);
    expect((await e.look(7, { mode: 'tree', query: 'ulož' })).tree).toContain('[4] Button');
    expect(n).toBe(3);
  });
  test('act waits for the page before it looks for names', async () => {
    let n = 0;
    on.get_window_state = () => tree(++n < 3 ? bare : full);
    await e.act(7, [{ do: 'click', on: { name: 'Uložiť' } }]);
    expect(stub.calls.filter(c => c.tool !== 'list_windows').map(c => c.tool)).toEqual(['get_window_state', 'get_window_state', 'get_window_state', 'run_steps']);
  });
  test('other programs are never read twice', async () => {
    list = [win()];
    on.get_window_state = () => tree(bare);
    await e.look(7, { mode: 'tree' });
    expect(stub.tools('get_window_state').length).toBe(1);
  });
});

describe('images', () => {
  test('screen = origin + img / scale at 200 % scaling', async () => {
    on.get_window_state = a => { expect(a).toMatchObject({ include_accessibility_tree: false, max_image_dimension: 1568 }); return picture(1568, 1247, { frame_scale: 0.7553, screenshot_original_width: 2076 }); };
    const { image: i, blankRegion } = await e.look(7, { mode: 'image' });
    expect(i).toMatchObject({ width: 1568, height: 1247, origin: { x: 32, y: 21 }, scale: 0.7553 });
    expect(i!.origin.x + i!.width / i!.scale).toBeCloseTo(32 + 2076, 0);
    expect(blankRegion).toBeUndefined();
  });
  test('a crop is cut from the full resolution and keeps the same rule', async () => {
    on.get_window_state = a => a.max_image_dimension === 0 ? picture(400, 200) : picture(200, 100, { frame_scale: 0.5, screenshot_original_width: 400 });
    await e.look(7, { mode: 'image', maxEdge: 200 });
    const { image: i } = await e.look(7, { mode: 'crop', crop: { x: 50, y: 20, width: 40, height: 30 } });
    expect(i).toMatchObject({ width: 80, height: 60, scale: 1, origin: { x: 132, y: 61 } });
    expect([...decodePng(i!.png).rgb.slice(0, 3)]).toEqual([100, 40, 90]);
    const half = (await e.look(7, { mode: 'crop', crop: { x: 50, y: 20, width: 40, height: 30 }, maxEdge: 40 })).image!;
    expect(half).toMatchObject({ width: 40, height: 30, scale: 0.5, origin: { x: 132, y: 61 } });
  });
  describe('in a browser', () => {
    // The window is captured at 200 x 100 pixels for 400 x 200 on the screen; the page starts 40 below the top and leaves 100 at the right for a side panel.
    const page = { role: 'Document', label: 'S', element_index: 3, frame: { x: 32, y: 61, w: 300, h: 160 } }, bounds = { x: 32, y: 21, width: 400, height: 200 };
    const shot = (a: any, elements: any[] = [page]) => picture(a.max_image_dimension ? 200 : 400, a.max_image_dimension ? 100 : 200, { window_bounds: bounds, elements, ...(a.max_image_dimension ? { frame_scale: 0.5, screenshot_original_width: 400 } : {}) });
    beforeEach(() => { list = [win({ app_name: 'msedge.exe' })]; });
    test('only the page is shown, and positions still lead to the same place on the screen', async () => {
      on.get_window_state = a => a.include_accessibility_tree === false ? shot(a, []) : shot(a);
      const r = await e.look(7, { mode: 'image', maxEdge: 200 });
      expect(r).toMatchObject({ pageOnly: true, image: { width: 150, height: 80, scale: 0.5, origin: { x: 32, y: 61 } } });
      expect([...decodePng(r.image!.png).rgb.slice(0, 3)]).toEqual([0, 20, 90]);
      expect(stub.tools('get_window_state')[0]).toMatchObject({ tree_format: 'elements', max_image_dimension: 200 });
      const c = await e.look(7, { mode: 'crop', crop: { x: 10, y: 0, width: 500, height: 20 } });
      expect(c).toMatchObject({ pageOnly: true, image: { width: 280, height: 40, scale: 1, origin: { x: 52, y: 61 } } });
      on.get_window_state = a => a.tree_format || a.max_image_dimension ? shot(a) : tree({ tree_markdown: '- [3] Document "S"' });
      await e.act(7, [{ do: 'click', on: { xImg: 10, yImg: 5 } }]);
      expect(steps()[0].steps).toEqual([{ click: { x: 10, y: 25, pid: 9, window_id: 7 } }]);
      expect(await e.act(7, [{ do: 'click', on: { xImg: 160, yImg: 5 } }])).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('150 x 80') });
    });
    test('the larger of two pages', async () => {
      on.get_window_state = a => shot(a, [{ ...page, frame: { x: 332, y: 61, w: 100, h: 160 } }, page]);
      expect((await e.look(7, { mode: 'image', maxEdge: 200 })).image).toMatchObject({ width: 150 });
    });
    test('a list that was cut is read again before a side panel counts as the page', async () => {
      const panel = { ...page, label: 'Panel', frame: { x: 332, y: 61, w: 90, h: 100 } };
      on.get_window_state = a => { const x = shot(a, a.max_elements === 250 ? [panel] : [panel, page]); return { ...x, data: { ...(x.data as any), truncated: a.max_elements === 250 } }; };
      expect(await e.look(7, { mode: 'image', maxEdge: 200 })).toMatchObject({ pageOnly: true, image: { origin: { x: 32, y: 61 } } });
    });
    test('without a trustworthy page area pageOnly stays unset after one more try', async () => {
      for (const frame of [undefined, { x: 32, y: -300, w: 300, h: 500 }]) {
        stub.calls.length = 0;
        on.get_window_state = a => a.max_image_dimension ? shot(a, frame ? [{ ...page, frame }] : [page].map(p => ({ ...p, frame: undefined }))) : tree();
        const r = await e.look(7, { mode: 'image', maxEdge: 200 });
        expect(r.pageOnly).toBeUndefined();
        expect(r.image).toMatchObject({ width: 200, height: 100 });
        expect(stub.tools('get_window_state').length).toBe(2);
      }
    });
  });
  test('a crop needs an image first and an unchanged size', async () => {
    await expect(e.look(7, { mode: 'crop', crop: { x: 0, y: 0, width: 5, height: 5 } })).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('image') });
    on.get_window_state = () => picture(200, 100);
    await e.look(7, { mode: 'image' });
    await expect(e.look(7, { mode: 'crop', crop: { x: 500, y: 0, width: 5, height: 5 } })).rejects.toMatchObject({ message: expect.stringContaining('outside') });
    on.get_window_state = () => picture(300, 100);
    await expect(e.look(7, { mode: 'crop', crop: { x: 0, y: 0, width: 5, height: 5 } })).rejects.toMatchObject({ message: expect.stringContaining('size') });
  });
  test('a black area inside a drawn window is reported', async () => {
    const png = encodePng(paint(640, 400, (x, y) => x > 200 && x < 600 && y > 80 && y < 380 ? [0, 0, 0] : [200, 200, 200]));
    on.get_window_state = () => ({ ...picture(640, 400), png });
    expect((await e.look(7, { mode: 'image' })).blankRegion).toBe(true);
  });
  test('an image of a covered window says that it may be old', async () => {
    list = [win({ app_name: 'Orca.exe' })];
    on.get_window_state = a => { expect(a.tree_format).toBe('elements'); return picture(200, 100, { degraded_reason: 'chromium_occluded_possibly_stale: x' }); };
    expect((await e.look(7, { mode: 'image' })).tree).toMatch(/covered[^]*image may be from/);
    expect((await e.look(7, { mode: 'crop', crop: { x: 0, y: 0, width: 20, height: 20 } })).tree).toMatch(/covered/);
  });
  test('a minimised window names the way out', async () => {
    list = [win({ minimized: true })];
    on.get_window_state = () => ({ isError: true, data: { code: 'window_minimized' } });
    await expect(e.look(7, { mode: 'image' })).rejects.toMatchObject({ code: 'failed', message: expect.stringMatching(/minimised.*use_mouse/) });
  });
  test('a failed capture is an error', async () => {
    on.get_window_state = () => ({ data: { screenshot_error: 'minimised', window_bounds: { x: 0, y: 0, width: 1, height: 1 } } });
    await expect(e.look(7, { mode: 'image' })).rejects.toMatchObject({ code: 'failed' });
  });
});

describe('act', () => {
  test('is one background call for a whole batch', async () => {
    const r = await e.act(7, [{ do: 'set', on: { name: 'Meno' }, value: 'a' }, { do: 'key', keys: ['a'] }]);
    const me = { pid: 9, window_id: 7 };
    expect(steps()).toEqual([{ ...me, delivery_mode: 'background', observe: me, steps: [{ set_value: { name: 'Meno', value: 'a', ...me } }, { press_key: { key: 'a', ...me } }] }]);
    expect(r).toMatchObject({ outcome: 'unverified', needsForeground: false, changes: '' });
    expect(r.steps.length).toBe(2);
    expect(r.stoppedAt).toBeUndefined();
  });
  /** The page shows `before` until a step is sent, and `after` from the given read on. */
  const world = (before: string[], after: string[], from = 1) => { let sent = 0, n = 0; on.run_steps = a => { sent++; return batch(a.steps.map(() => ({ ok: true })), { since_status: 'no_change' }); }; on.get_window_state = a => a.tree_format ? rows(sent && ++n >= from ? after : before) : tree({ since_status: 'diff', tree_markdown: undefined, tree_diff: 'since\n+ Text "neskôr"' }); };
  const save: any = { do: 'click', on: { name: 'A' }, expect: { text: 'ok' } };
  test('verified only when the expected state was seen to come', async () => {
    world(['x'], ['ok']);
    expect(await e.act(7, [save])).toMatchObject({ outcome: 'verified', steps: [{ outcome: 'verified' }] });
    expect(steps()[0].steps).toEqual([{ click: { name: 'A', pid: 9, window_id: 7 } }]); // the driver gets no checks
    world(['x'], ['ok'], 3);
    expect(await e.act(7, [save])).toMatchObject({ outcome: 'verified', changes: expect.stringContaining('neskôr') });
    world(['ok'], ['ok']);
    expect(await e.act(7, [save])).toMatchObject({ outcome: 'unverified', steps: [{ note: expect.stringContaining('already there') }] });
    on.get_window_state = () => rows(['x'], { truncated: true });
    on.run_steps = a => { on.get_window_state = () => rows(['ok']); return batch(a.steps.map(() => ({ ok: true }))); };
    expect(await e.act(7, [save])).toMatchObject({ outcome: 'unverified', steps: [{ note: expect.stringContaining('may have been there') }] });
    world(['x'], ['y']);
    expect(await e.act(7, [save, { do: 'key', keys: ['b'] }])).toMatchObject({ outcome: 'unverified', stoppedAt: 0, reason: expect.stringContaining('was not seen'), steps: [{ index: 0 }] });
  });
  test('a step with an expectation is sent alone, so that no other step can explain it', async () => {
    world(['x'], ['ok']);
    const r = await e.act(7, [{ do: 'key', keys: ['a'] }, { do: 'key', keys: ['b'] }, save, { do: 'key', keys: ['c'] }]);
    expect(steps().map(s => s.steps.length)).toEqual([2, 1, 1]);
    expect(r.steps.map(s => s.outcome)).toEqual(['unverified', 'unverified', 'unverified', 'unverified']); // it was already there when its own turn came
  });
  test('waitFor that does not come sends nothing', async () => {
    on.get_window_state = () => rows(['x']);
    vi.spyOn(Date, 'now').mockImplementation((t => () => t += 1500)(1e6));
    try { expect(await e.act(7, [{ do: 'key', keys: ['a'], waitFor: { text: 'ok' } }])).toMatchObject({ outcome: 'refused', stoppedAt: 0, reason: expect.stringContaining('waited for text "ok"') }); } finally { vi.restoreAllMocks(); }
    expect(steps()).toEqual([]);
  });
  test('a window check sees only windows of the same program, and no other window than ours gets a step', async () => {
    on.get_window_state = () => rows(['x']);
    list = [win(), win({ window_id: 8, title: 'Uložiť ako' }), win({ window_id: 9, pid: 77, title: 'Orca' })];
    const wait = async (window: string) => { vi.spyOn(Date, 'now').mockImplementation((t => () => t += 1500)(1e6)); try { return (await e.act(7, [{ do: 'type', text: 'a', waitFor: { window } }])).outcome; } finally { vi.restoreAllMocks(); } };
    expect([await wait('orca'), await wait('uložiť')]).toEqual(['refused', 'unverified']);
    expect(steps().map(s => [s.steps[0].type_text.window_id, s.observe.window_id])).toEqual([[7, 7]]);
    // In a browser the titles of its other windows stay hidden, but one that the step opened counts.
    list = [win({ app_name: 'msedge.exe' }), win({ app_name: 'msedge.exe', window_id: 8, title: 'Moja banka' })];
    await e.windows();
    const doc = { role: 'Document', label: 'S', element_index: 0, frame: { x: 40, y: 40, w: 900, h: 900 } };
    on.get_window_state = () => rows([], { elements: [doc] });
    expect(await wait('banka')).toBe('refused');
    on.run_steps = a => { list.push(win({ app_name: 'msedge.exe', window_id: 11, title: 'Prihlásenie' })); return batch(a.steps.map(() => ({ ok: true }))); };
    expect((await e.act(7, [{ do: 'click', on: { name: 'A' }, expect: { window: 'prihlás' } }])).outcome).toBe('verified');
  });
  test('the read of another window is never shown as ours', async () => {
    on.run_steps = a => batch(a.steps.map(() => ({ ok: true })), { window_id: 99, since_status: 'diff', tree_diff: '+ Text "cudzie"' });
    expect((await e.act(7, [{ do: 'key', keys: ['a'] }])).changes).toBe('');
  });
  test('Explorer: nothing that opens is sent', async () => {
    list = [win({ app_name: 'explorer.exe' })];
    on.get_window_state = a => a.tree_format ? rows(['faktúra', 'Otvoriť']) : tree({ tree_markdown: '- [1] ListItem "faktúra"\n- [2] Button "Otvoriť"' });
    await e.look(7, { mode: 'tree' });
    for (const s of [{ do: 'double_click', on: { name: 'faktúra' } }, { do: 'key', keys: ['enter'] }, { do: 'click', on: { ref: 's00000001:2' } }, { do: 'click', on: { ref: 's00000009:1' } }, { do: 'click', on: { name: 'tvoriť' } }] as any[])
      expect(await e.act(7, [s])).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('open s path') });
    expect(steps()).toEqual([]);
    expect((await e.act(7, [{ do: 'click', on: { ref: 's00000001:1' } }, { do: 'click', on: { name: 'faktúra' } }])).steps.length).toBe(2);
    expect(await e.script(7, 'return 1', 1000)).toMatchObject({ ok: false });
  });
  test('background_unavailable: refused, needs the foreground', async () => {
    on.run_steps = () => batch([{ ok: false, phase: 'action', code: 'background_unavailable' }], { since_status: 'no_change' });
    expect(await e.act(7, [{ do: 'type', text: 'x' }])).toMatchObject({ outcome: 'refused', needsForeground: true, stoppedAt: 0 });
  });
  test('a dialog that opens in the middle stops the rest and the answer says why', async () => {
    on.run_steps = () => batch([{ ok: true }, { ok: false, phase: 'find', code: 'not_found' }], { window_enabled: false, owned_windows: [{ title: 'Naozaj?', window_id: 70 }], tree_markdown: '' });
    const r = await e.act(7, [{ do: 'click', on: { name: 'A' } }, { do: 'click', on: { name: 'B' } }, { do: 'click', on: { name: 'C' } }]);
    expect(r).toMatchObject({ outcome: 'unverified', stoppedAt: 1, reason: expect.stringMatching(/^modal_open.*Naozaj/), steps: [{ outcome: 'unverified' }, { outcome: 'refused' }] });
    on.run_steps = () => batch([{ ok: false, phase: 'find', code: 'not_found' }], { window_enabled: false, owned_windows: [{ title: 'Naozaj?', window_id: 70 }] });
    expect(await e.act(7, [{ do: 'click', on: { name: 'A' } }])).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('modal_open') });
  });
  test('a wrong step anywhere means nothing is sent', async () => {
    expect(await e.act(7, [{ do: 'click', on: { name: 'A' } }, { do: 'key', keys: ['win'] }])).toMatchObject({ outcome: 'refused', stoppedAt: 1 });
    expect(await e.act(7, [{ do: 'click', on: { xImg: 1, yImg: 1 } }])).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('image') });
    expect((await e.act(7, [])).outcome).toBe('refused');
    expect(steps()).toEqual([]);
  });
  test('a position in the image gets a fresh capture of the same size', async () => {
    const img = () => picture(200, 100, { frame_scale: 0.5, screenshot_original_width: 400 });
    on.get_window_state = img;
    await e.look(7, { mode: 'image', maxEdge: 200 });
    on.get_window_state = a => a.tree_format ? rows(['w']) : img();
    stub.calls.length = 0;
    await e.act(7, [{ do: 'set', on: { name: 'F' }, value: 'v' }, { do: 'click', on: { xImg: 10, yImg: 20 }, waitFor: { text: 'w' } }, { do: 'key', keys: ['a'] }]);
    expect(stub.calls.map(c => [c.tool, c.args.steps?.map((s: any) => Object.keys(s)[0]) ?? c.args.max_image_dimension])).toEqual([
      ['run_steps', ['set_value']], ['get_window_state', undefined], ['get_window_state', 200], ['run_steps', ['click', 'press_key']]]);
    on.get_window_state = () => picture(180, 100);
    expect(await e.act(7, [{ do: 'click', on: { xImg: 10, yImg: 20 } }])).toMatchObject({ outcome: 'refused', reason: expect.stringContaining('size') });
  });
  describe('typing into a classic field', () => {
    let text: string, sel: number, inserted: string[], takes: boolean;
    const step = { do: 'type', text: 'abc', on: { name: 'Kopírovať' } } as const, elements = [{ element_index: 0, role: 'Edit', label: 'Kopírovať', automation_id: '104' }, { element_index: 1, role: 'Button', label: 'OK', automation_id: '1' }];
    const markdown = '- Window "Okno"\n  - [0] Edit "Kopírovať" [value="a] id=9 b" id=104 actions=[set_value,text]]\n  - [1] Button "OK" [id=1]';
    /** The driver says it typed. `does` is what really happens in the field. */
    const driver = (does: () => void) => { on.run_steps = a => { does(); return batch(a.steps.map(() => ({ ok: true })), { since_status: 'no_change' }); }; };
    beforeEach(() => {
      text = ''; sel = 0; inserted = []; takes = true;
      const field: Field = { text: () => text, selected: () => sel, insert: t => { if (takes) { inserted.push(t); text += t; } return takes; } };
      fields = { 104: field, focus: field };
      on.get_window_state = a => a.tree_format ? rows([], { elements }) : a.since ? tree({ tree_markdown: undefined, since: a.since, since_status: 'diff', tree_diff: 'since x: 0 added, 1 changed\n~ [0] Edit "Kopírovať" [value="abc" id=104]' }) : tree({ tree_markdown: markdown });
    });
    test('that the driver did not reach: put in once by ourselves, and proven, by name, by ref and where the focus is', async () => {
      driver(() => {});
      await e.look(7, { mode: 'tree' });
      expect(await e.act(7, [step])).toMatchObject({ outcome: 'verified', needsForeground: false, changes: expect.stringContaining('value="abc"') });
      expect(await e.act(7, [{ ...step, on: { ref: 's00000001:0' } }, { do: 'type', text: 'd' }])).toMatchObject({ outcome: 'verified', steps: [{ outcome: 'verified' }, { outcome: 'verified' }] });
      expect(inserted).toEqual(['abc', 'abc', 'd']);
      expect(steps().map(s => s.steps.length)).toEqual([1, 1, 1]);
    });
    test('that got it from the driver, soon or a little later: never twice', async () => {
      driver(() => { text += 'abc'; });
      expect((await e.act(7, [step])).outcome).toBe('verified');
      driver(() => { setTimeout(() => { text += 'abc'; }, 60); });
      expect((await e.act(7, [step])).outcome).toBe('verified');
      expect([text, inserted]).toEqual(['abcabc', []]);
    });
    test('that got something else, or may have got the same text: not proven and nothing more is sent', async () => {
      driver(() => { text += 'ab'; });
      expect((await e.act(7, [step])).outcome).toBe('unverified');
      driver(() => {}); text = 'abc'; sel = 3;
      expect((await e.act(7, [step])).outcome).toBe('unverified');
      takes = false; sel = 0;
      expect((await e.act(7, [step])).outcome).toBe('unverified');
      expect(inserted).toEqual([]);
    });
    test('that was refused or is not known for certain: nothing is put in', async () => {
      on.run_steps = () => batch([{ ok: false, phase: 'action', code: 'element_disabled' }], { since_status: 'no_change' });
      expect((await e.act(7, [step])).outcome).toBe('refused');
      driver(() => {}); elements.push({ element_index: 2, role: 'Edit', label: 'Kopírovať', automation_id: '105' });
      expect((await e.act(7, [step])).outcome).toBe('unverified');
      elements.pop();
      expect(inserted).toEqual([]);
    });
  });
  test('set and type prove themselves by the value of the row that changed', async () => {
    const was = (value: string) => { on.get_window_state = () => tree({ tree_markdown: `- [1] Edit "Meno" [value="${value}"]\n- [2] Edit "Iné" [value="abc"]` }); };
    const shows = (value: string) => { on.run_steps = a => batch(a.steps.map(() => ({ ok: true })), { since: `s${String(snap).padStart(8, '0')}`, since_status: 'diff', tree_diff: `since x\n~ [1] Edit "Meno" [value="${value}" id=104]` }); };
    const run = async (s: any, from: string, to: string) => { was(from); await e.look(7, { mode: 'tree' }); shows(to); return (await e.act(7, [s].flat())).steps.map(x => x.outcome).join(); };
    const set = { do: 'set', on: { name: 'Meno' }, value: 'abc' }, type = { do: 'type', on: { name: 'Meno' }, text: 'abc' };
    expect(await run(set, '', 'abc\r')).toBe('verified');
    expect(await run(set, '', 'abcd')).toBe('unverified');
    expect(await run(type, 'x', 'xabc')).toBe('verified');
    expect(await run(type, 'abc', 'abcd')).toBe('unverified');
    expect(await run([type, type], 'x', 'xabc')).toBe('unverified,unverified');
    expect(await run([type, type], 'x', 'xabcabc')).toBe('verified,verified');
  });
  test('a window that closes is the proof of the step that closed it', async () => {
    const close: any = { do: 'click', on: { name: 'Zavrieť' } }, goes = (o: any = {}) => { on.run_steps = a => { list = list.flatMap(w => w.window_id !== 7 ? [w] : o.hide ? [{ ...w, is_on_screen: false }] : []); return { data: { ...batch(a.steps.map(() => ({ ok: true }))).data, observation: undefined } }; }; };
    goes();
    expect(await e.act(7, [close, { do: 'key', keys: ['a'] }])).toMatchObject({ outcome: 'unverified', stoppedAt: 0, reason: expect.stringContaining('the window closed'), steps: [{ outcome: 'verified', note: 'the window closed' }] });
    list = [win()]; goes({ hide: true });
    expect(await e.act(7, [close])).toMatchObject({ outcome: 'verified', steps: [{ note: 'the window closed' }] });
    list = [win({ is_on_screen: false })]; // it was hidden before
    expect((await e.act(7, [close])).outcome).toBe('unverified');
    list = [win()]; goes();
    expect(await e.act(7, [{ do: 'click', on: { name: 'OK' } }])).toMatchObject({ outcome: 'verified' });
    list = [win()]; on.run_steps = a => batch(a.steps.map(() => ({ ok: true })), { since_status: 'no_change' });
    expect((await e.act(7, [close])).outcome).toBe('unverified');
  });
  test('refs follow reads without changes, and the last read is the state before', async () => {
    await e.look(7, { mode: 'tree' });
    on.get_window_state = () => tree({ tree_markdown: undefined, since: 's00000001', since_status: 'no_change' });
    await e.look(7, { mode: 'changes' });
    await e.act(7, [{ do: 'click', on: { ref: 's00000001:1' } }]);
    expect(steps()[0]).toMatchObject({ observe: { since: 's00000002' }, steps: [{ click: { element_token: 's00000002:1' } }] });
  });
  test('a query is no state to compare with', async () => {
    await e.look(7, { mode: 'tree' });
    await e.look(7, { mode: 'tree', query: 'ulo' });
    await e.act(7, [{ do: 'click', on: { ref: 's00000002:1' } }]);
    expect(steps()[0]).toMatchObject({ observe: { since: 's00000001' }, steps: [{ click: { element_token: 's00000002:1' } }] });
  });
  describe('a check after a window was read', () => {
    let clicked: boolean, late: number;
    beforeEach(async () => {
      clicked = false; late = 0;
      on.get_window_state = a => a.tree_format ? rows([clicked && late-- <= 0 ? 'hotovo' : 'nič']) : a.since ? tree({ tree_markdown: undefined, since: a.since, ...(clicked && late <= 0 ? { since_status: 'diff', tree_diff: '+ Text "hotovo"' } : { since_status: 'no_change' }) }) : tree();
      on.run_steps = a => { clicked = true; return a.observe ? batch([{ ok: true }], { since_status: 'no_change' }) : { data: { ok: true, steps: [{ index: 0, ok: true, message: SENT }] } }; };
      await e.look(7, { mode: 'tree' });
      stub.calls.length = 0;
    });
    const save: any = { do: 'click', on: { name: 'A' }, expect: { text: 'hotovo' } };
    test('the changes and the check are read at once, after the step', async () => {
      const r = await e.act(7, [save]);
      expect(r).toMatchObject({ outcome: 'verified', changes: '+ Text "hotovo"' });
      expect(steps()[0]).not.toHaveProperty('observe');
      const order = stub.calls.map(c => c.tool === 'run_steps' ? 'send' : c.args.since ? `since ${c.args.since}` : 'rows');
      expect(order.slice(0, 2)).toEqual(['rows', 'send']);
      expect(order.slice(2).sort()).toEqual(['rows', 'since s00000001']);
    });
    describe('the element from the read before', () => {
      const el = (element_index: number, role: string, label: string, o: any = {}) => ({ element_index, role, label, element_token: `s9:${element_index}`, frame: { x: 0, y: 0, w: 9, h: 9 }, ...o });
      let found: any[], extra: any;
      const used = () => steps().map(s => Object.values<any>(s.steps[0])[0].element_token ?? Object.values<any>(s.steps[0])[0].name);
      beforeEach(() => {
        found = [el(1, 'Button', 'A')]; extra = {};
        const old = on.get_window_state!;
        on.get_window_state = a => a.tree_format ? tree({ tree_markdown: undefined, elements_complete: true, elements: [...found, el(9, 'Text', clicked ? 'hotovo' : 'nič')], ...extra }) : old(a);
      });
      test('is used when it is the only one of this name, so the driver need not search', async () => {
        expect((await e.act(7, [save])).outcome).toBe('verified');
        expect((await e.act(7, [{ ...save, on: { name: ' a ', role: 'button' } }])).steps.length).toBe(1);
        expect(used()).toEqual(['s9:1', 's9:1']);
        const read = stub.calls.find(c => c.args.tree_format)!, sent = stub.calls.find(c => c.tool === 'run_steps')!, look = stub.calls.find(c => c.args.since)!;
        expect([sent.connection === read.connection, sent.connection === look.connection]).toEqual([true, false]);
      });
      test('in any doubt the driver searches', async () => {
        for (const [f, on, x] of [
          [[el(1, 'Button', 'A'), el(2, 'Button', 'a')], { name: 'A' }], [[el(1, 'Button', 'A sám')], { name: 'A' }], [[el(1, 'Edit', 'A')], { name: 'A', role: 'button' }],
          [[el(1, 'Button', 'A')], { name: 'A', nth: 0 }], [[el(1, 'Button', 'A', { frame: { x: 0, y: 0, w: 0, h: 0 } })], { name: 'A' }], [[el(1, 'Button', 'A', { display_only: true })], { name: 'A' }],
          [[el(1, 'Button', 'A')], { name: 'A' }, { truncated: true }], [[el(1, 'Button', 'A')], { name: 'A' }, { elements_complete: false }]] as [any[], any, any?][]) {
          found = f; extra = x ?? {}; stub.calls.length = 0;
          await e.act(7, [{ ...save, on }]);
          expect(used()).toEqual(['A']);
        }
      });
      test('replaced meanwhile: searched once by name; any other failure is not repeated', async () => {
        const ok = on.run_steps!, no = (o: any) => ({ isError: true, data: { ok: false, steps: [{ index: 0, ok: false, phase: 'action', ...o }] } });
        on.run_steps = a => a.steps[0].click.element_token ? no({ code: 'stale_element_token', message: 'x' }) : ok(a);
        expect((await e.act(7, [save])).outcome).toBe('verified');
        expect(used()).toEqual(['s9:1', 'A']);
        clicked = false; stub.calls.length = 0;
        on.run_steps = () => no({ code: 'element_disabled' });
        expect((await e.act(7, [save])).outcome).toBe('refused');
        expect(used()).toEqual(['s9:1']);
      });
    });
    test('an effect that comes later is still in the changes', async () => {
      late = 2;
      expect(await e.act(7, [save])).toMatchObject({ outcome: 'verified', changes: '+ Text "hotovo"' });
    });
    test('what was there before proves nothing, and what never comes is not verified', async () => {
      clicked = true;
      expect(await e.act(7, [save])).toMatchObject({ outcome: 'unverified', steps: [{ note: expect.stringContaining('already there') }] });
      expect((await e.act(7, [{ ...save, expect: { text: 'nikdy' } }])).outcome).toBe('unverified');
    });
    test('a dialog that the step opened is still seen', async () => {
      on.get_window_state = a => a.tree_format ? rows(['nič']) : tree({ window_enabled: false, owned_windows: [{ title: 'Naozaj?', window_id: 70 }] });
      expect(JSON.stringify(await e.act(7, [save]))).toContain('window 70');
    });
    test('a step that failed is read once and gets no check', async () => {
      on.run_steps = () => ({ isError: true, data: { ok: false, steps: [{ index: 0, ok: false, phase: 'find', code: 'not_found' }] } });
      expect((await e.act(7, [save])).outcome).toBe('refused');
      expect(stub.calls.filter(c => c.args.tree_format).length).toBe(1);
    });
    test('a window that closes with the step can still prove that something is gone', async () => {
      on.get_window_state = () => { if (!clicked) return rows(['nič']); list = []; return { isError: true, data: { code: 'window_not_found' }, text: 'gone' }; };
      expect((await e.act(7, [{ ...save, expect: { gone: 'nič' } }])).outcome).toBe('verified');
    });
  });
  describe('a covered window of a browser that he started himself', () => {
    const covered = { degraded: true, degraded_reason: 'chromium_occluded_possibly_stale: this window is occluded' };
    beforeEach(() => { list = [win({ app_name: 'SamsungInternet.exe' })]; on.get_window_state = () => tree({ tree_markdown: '- [3] Document "S"', ...covered }); });
    test('the first uncertain step stops the batch and nothing is sent twice', async () => {
      on.run_steps = () => batch([{ ok: true }], { since_status: 'no_change', ...covered });
      const r = await e.act(7, [{ do: 'click', on: { name: 'A' }, expect: { text: 'x' } }, { do: 'click', on: { name: 'B' } }]);
      expect(r).toMatchObject({ outcome: 'unverified', stoppedAt: 0, needsForeground: false, reason: expect.stringMatching(/look before you repeat.*covered/) });
      on.run_steps = a => batch(a.steps.map(() => ({ ok: true })), { since_status: 'no_change', ...covered });
      expect(await e.act(7, [{ do: 'click', on: { name: 'A' } }, { do: 'click', on: { name: 'B' } }])).toMatchObject({ outcome: 'unverified', stoppedAt: 0, steps: [{ index: 0 }], reason: expect.stringMatching(/covered.*not sent/) });
      expect(steps().map(s => s.steps.length)).toEqual([1, 1]);
    });
    test('goes on while each step is verified', async () => {
      on.run_steps = () => batch([{ ok: true, message: '✅ confirmed' }], { since_status: 'diff', tree_diff: 'x', ...covered });
      expect(await e.act(7, [{ do: 'set', on: { name: 'A' }, value: '1' }, { do: 'set', on: { name: 'B' }, value: '2' }])).toMatchObject({ outcome: 'verified' });
      expect(steps().length).toBe(2);
    });
    test('a policy that keeps it drawing counts like the flags, but not when it is minimised', async () => {
      list = [win({ app_name: 'chrome.exe' })];
      expect((await e.look(7, { mode: 'tree' })).tree).not.toMatch(/out of date/);
      await e.act(7, [{ do: 'click', on: { name: 'A' } }, { do: 'click', on: { name: 'B' } }]);
      expect(steps().map(s => s.steps.length)).toEqual([2]);
      on.get_window_state = () => tree({ tree_markdown: '- [3] Document "S"', ...covered, window_bounds: { x: -32000, y: -32000, width: 160, height: 28 } });
      expect((await e.look(7, { mode: 'tree' })).tree).toMatch(/out of date/);
    });
    test('the tree says that it may be old', async () => { expect((await e.look(7, { mode: 'tree' })).tree).toMatch(/out of date[^]*Document/); });
  });
  test('what was already sent is reported even when the window or the driver is gone afterwards', async () => {
    on.get_window_state = () => picture(200, 100);
    await e.look(7, { mode: 'image' });
    on.run_steps = a => { list = []; on.get_window_state = () => ({ isError: true, data: {} }); return batch(a.steps.map(() => ({ ok: true }))); };
    expect(await e.act(7, [{ do: 'click', on: { name: 'Zavrieť' } }, { do: 'click', on: { xImg: 5, yImg: 5 } }]))
      .toMatchObject({ outcome: 'unverified', stoppedAt: 0, reason: expect.stringContaining('the steps after it were not sent'), steps: [{ outcome: 'verified', note: 'the window closed' }] });
    list = [win()];
    stub.handler = async (tool, a) => tool === 'run_steps' ? (stub.dropConnections(), new Promise(() => {})) : on[tool]!(a);
    expect(await e.act(7, [{ do: 'key', keys: ['a'] }])).toMatchObject({ outcome: 'unverified', stoppedAt: 0, reason: expect.stringContaining('look before you repeat') });
  });
  test('a closed window is an error, not a result', async () => {
    await e.windows();
    list = [];
    on.run_steps = () => ({ isError: true, text: 'No window', data: { code: 'tool_invocation_failed' } });
    await expect(e.act(7, [{ do: 'key', keys: ['a'] }])).rejects.toMatchObject({ code: 'window_gone' });
  });
});

describe('probe', () => {
  const el = (label: string, role: string, x: number, y: number, w: number, h: number, o: any = {}) => ({ label, role, frame: { x, y, w, h }, ...o });
  test('smallest named element and the selection, on its own connection, reused for two seconds', async () => {
    on.get_window_state = a => a.tree_format ? tree({ elements: [el('Panel', 'Pane', 0, 0, 500, 500), el('Uložiť', 'Button', 100, 100, 50, 20), el('', 'Image', 110, 105, 5, 5), el('Riadok 2', 'ListItem', 0, 300, 90, 20, { selected: true }), el('PIN', 'Edit', 0, 400, 90, 20, { is_password: true, value: '1234' })] }) : tree();
    await e.look(7, { mode: 'tree' });
    expect(await e.probe(7, { x: 112, y: 107 })).toEqual({ role: 'Button', name: 'Uložiť', selectedName: 'Riadok 2' });
    expect(await e.probe(7, { x: 5, y: 405 })).toEqual({ role: 'Edit', name: 'PIN', selectedName: 'Riadok 2' });
    const reads = stub.calls.filter(c => c.tool === 'get_window_state');
    expect(reads.length).toBe(2);
    expect(reads[0]!.connection).not.toBe(reads[1]!.connection);
    expect(reads[1]!.args).toMatchObject({ tree_format: 'elements', include_screenshot: false });
    expect(await e.probe(99, { x: 1, y: 1 })).toBeNull();
  });
  test('never names a browser tab', async () => {
    list = [win({ app_name: 'msedge.exe' })];
    on.get_window_state = () => tree({ elements: [el('Moja banka', 'TabItem', 0, 0, 50, 20, { selected: true }), el('Str', 'Document', 0, 30, 500, 500)] });
    expect(await e.probe(7, { x: 5, y: 5 })).toEqual({ role: 'TabItem' });
  });
  test('an unreadable window gives null', async () => {
    on.get_window_state = () => ({ isError: true, data: {} });
    expect(await e.probe(7, { x: 5, y: 5 })).toBeNull();
  });
});

describe('script, open and page', () => {
  test('script runs on its own connection and reports value, console and failure', async () => {
    on.run_script = a => { expect(a).toMatchObject({ timeout_ms: 5000 }); expect(a.script).toContain('{ pid: 9, windowId: 7 }'); return { data: { ok: true, value: [1], console: ['Lhi'], calls: [] } }; };
    expect(await e.script(7, 'return [1]', 5000)).toEqual({ ok: true, value: '[1]\nconsole:\nhi' });
    on.run_script = () => ({ isError: true, data: { ok: false, console: [], error: { message: 'click failed: no element' }, calls: [{ op: 'get_app', ok: true }, { op: 'click', ok: true }, { op: 'click', ok: false }] } });
    expect(await e.script(7, 'return 1', 5000)).toEqual({ ok: false, value: '', reason: 'click failed: no element; 1 action(s) before it were already sent' });
    expect(await e.script(7, '}); (() => {', 5000)).toMatchObject({ ok: false });
    expect(stub.tools('run_script').length).toBe(2);
  });
  test('script gives the addresses in a browser, and never throws once it was sent', async () => {
    list = [win({ app_name: 'msedge.exe' }), win({ window_id: 8, app_name: 'Notepad.exe' })];
    on.run_script = () => ({ isError: true, data: { ok: false, console: ['Uhttps://a.sk/', 'Lx'], error: { message: 'timed out' }, calls: [] } });
    expect(await e.script(7, 'return 1', 5000)).toEqual({ ok: false, value: 'console:\nx', reason: 'timed out', urls: ['https://a.sk/'] });
    expect(await e.script(8, 'return 1', 5000)).toMatchObject({ ok: false, value: '', reason: expect.stringContaining('use act') });
    expect(stub.tools('run_script').length).toBe(1);
    stub.handler = async (tool, a) => tool === 'run_script' ? (stub.dropConnections(), new Promise(() => {})) : on[tool]!(a);
    expect(await e.script(7, 'return 1', 5000)).toMatchObject({ ok: false, reason: expect.stringContaining('look before you repeat') });
  });
  test('open returns as soon as the new window is there, and looks into the Start menu for what is not registered', async () => {
    const started: any[] = [];
    own = (program, args) => { started.push([program, args]); if (!/explorer/.test(program)) return null; setTimeout(() => list.push(win({ window_id: 12, pid: 40, app_name: 'ApplicationFrameHost.exe', title: 'Kalkulačka' })), 100); return 4; };
    menu = [{ name: 'Kalkulačka', id: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }];
    expect(await e.open({ app: 'kalkulačka' })).toMatchObject({ windowId: 12 });
    expect(started.at(-1)).toEqual(['C:\\Windows\\explorer.exe', ['shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App']]);
    for (const [t, code] of [[{ app: 'nic' }, 'unsupported'], [{ app: 'cmd' }, 'unsupported'], [{ app: 'C:\\Users\\x\\Downloads\\setup.exe' }, 'unsupported'], [{ path: 'C:\\chýba.pdf' }, 'failed'], [{ app: 'agent-browser', url: 'file:///c:/x' }, 'unsupported']] as const) await expect(e.open(t)).rejects.toMatchObject({ code });
    expect(stub.tools('launch_app').length + stub.tools('browser_prepare').length).toBe(0);
  });
  test('open by name: names to choose from, a new program is found, a downloaded one is refused', async () => {
    const started: any[] = [];
    own = (program, args) => { if (!/explorer/.test(program)) return null; started.push(args[0]); list.push(win({ window_id: 14, pid: 41, app_name: 'nove.exe', title: 'Nové' })); return 4; };
    menu = [{ name: 'Autodesk Fusion', id: 'fusion', target: 'C:\\F\\Fusion.exe' }, { name: 'Fusion Help', id: 'fh', target: 'C:\\F\\help.exe' }, { name: 'Kópia', id: 'C:\\stiahnuté\\k.exe', target: 'C:\\stiahnuté\\k.exe' }];
    await expect(e.open({ app: 'fusion' })).rejects.toMatchObject({ code: 'unsupported', names: ['Fusion Help', 'Autodesk Fusion'] });
    await expect(e.open({ app: 'nič také' })).rejects.toMatchObject({ names: [] });
    await expect(e.open({ app: 'kopia' })).rejects.toMatchObject({ code: 'unsupported', message: expect.stringContaining('downloaded') });
    expect(started).toEqual([]);
    installed = [{ name: 'Nové', id: 'n', target: 'C:\\N\\nove.exe' }];
    expect(await e.open({ app: 'nove' })).toMatchObject({ windowId: 14 });
  });
  test('open finds a program that hid next to the clock, and one that shows the window it already had', async () => {
    const hidden = win({ window_id: 15, pid: 42, app_name: 'hudba.exe', title: 'Hudba', is_on_screen: false });
    list.push(hidden); menu = [{ name: 'Hudba', id: 'h', target: 'C:\\H\\hudba.exe' }];
    own = program => { if (!/explorer/.test(program)) return null; hidden.is_on_screen = true; return 4; };
    let t = Date.now();
    expect(await e.open({ app: 'hudba' })).toMatchObject({ windowId: 15 });
    expect(Date.now() - t).toBeLessThan(2000);
    t = Date.now();
    expect(await e.open({ app: 'hudba' })).toMatchObject({ windowId: 15 });
    expect(Date.now() - t).toBeGreaterThan(4900); // a slow new window gets its time first
  }, 10_000);
  test('open uses our own launcher', async () => {
    let started: any;
    own = (...a) => { started = a; list.push(win({ window_id: 13, pid: 9, app_name: 'msedge.exe', title: 'A' })); return 555; };
    expect(await e.open({ app: 'edge', url: 'https://a.sk' })).toMatchObject({ windowId: 13, z: 1 });
    expect(started).toEqual(['msedge.exe', expect.arrayContaining(['--disable-renderer-backgrounding', '--new-window', 'https://a.sk/'])]);
    expect(stub.tools('launch_app')).toEqual([]);
  });
  test('page tools refuse a browser they cannot reach', async () => {
    list = [win({ app_name: 'SamsungInternet.exe' }), win({ window_id: 8, app_name: 'msedge.exe' })];
    expect(await e.page(7, { op: 'read' })).toMatchObject({ ok: false, reason: expect.stringContaining('SamsungInternet.exe') });
    on.get_browser_state = () => ({ isError: true, data: { status: 'refused', refusal: { code: 'browser_consent_required' } } });
    expect(await e.page(8, { op: 'read' })).toMatchObject({ ok: false, reason: expect.stringContaining('not connected') });
    expect(await e.page(8, { op: 'eval', code: '1' })).toMatchObject({ ok: false });
    expect(await e.page(8, { op: 'goto', url: 'file:///c:/x' })).toMatchObject({ ok: false });
  });
  test('page tools work in the separate browser', async () => {
    on.browser_prepare = a => { expect(a).toMatchObject({ profile: { mode: 'isolated_new' } }); list.push(win({ window_id: 20, pid: 50, app_name: 'chrome.exe', title: 'Untitled - Google Chrome' })); return { data: { prepared_pid: 50, status: 'ok' } }; };
    on.get_browser_state = a => a.pid ? { data: { status: 'ok', mutation_allowed: true, native_title: 'x', target_id: 'bt', tabs: [{ active: null, tab_id: 'tab', title: '', url: 'about:blank' }] } }
      : a.snapshot_format ? { data: { status: 'ok', outline: '- button "Uložiť"', page: { title: 'F', url: 'http://a/' }, refs: [{ ref: 'p2:0', role: 'textbox', name: 'Meno', actions: ['type', 'pointer'] }, { ref: 'p2:2', role: 'button', name: 'Uložiť', actions: ['click', 'pointer'] }], snapshot: { continuation: null } } }
        : { data: { status: 'ok', refs: [{ label: 'aria-label=Meno id=a', node: 'input', ref: 'p3:1' }] } };
    on.browser_navigate = () => ({ data: { status: 'ok' } });
    on.browser_click = () => ({ data: { effect: 'unverifiable' } });
    on.browser_type = () => ({ data: { effect: 'confirmed' } });
    expect(await e.open({ app: 'agent-browser', url: 'https://a.sk' })).toMatchObject({ windowId: 20 });
    expect(stub.tools('browser_navigate')[0]).toEqual({ target_id: 'bt', tab_id: 'tab', url: 'https://a.sk', session: 'cu-page' });
    expect(await e.page(20, { op: 'read' })).toEqual({ ok: true, text: 'F\nhttp://a/\n\n- button "Uložiť"\n\nrefs:\np2:0 textbox "Meno"\np2:2 button "Uložiť"', urls: ['http://a/'] });
    const state = on.get_browser_state;
    let part = 0;
    on.get_browser_state = a => a.query === 'x' ? { data: { status: 'ok', outline: String(part), page: { url: ['http://a/', 'https://banka.sk/', ''][part++] }, refs: [], snapshot: { continuation: part < 2 ? 'c' : null } } } : state(a);
    expect((await e.page(20, { op: 'read', selector: 'x' })).urls).toEqual(['http://a/', 'https://banka.sk/']);
    expect(await e.page(20, { op: 'read', selector: 'x' })).toMatchObject({ ok: false, text: '' });
    on.get_browser_state = state;
    expect(await e.page(20, { op: 'click', selector: 'uložiť' })).toEqual({ ok: true, text: 'sent, effect not verified' });
    expect(await e.page(20, { op: 'type', selector: '#a', text: 'ľ' })).toEqual({ ok: true, text: 'done, effect confirmed' });
    expect([stub.tools('browser_click')[0].ref, stub.tools('browser_type')[0].ref]).toEqual(['p2:2', 'p3:1']);
    expect(await e.page(20, { op: 'click', selector: 'div.x > a' })).toMatchObject({ ok: false, reason: expect.stringContaining('selector is') });
  });
});
