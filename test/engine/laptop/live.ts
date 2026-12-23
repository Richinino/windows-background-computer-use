// The real engine against windows this script opens itself. `node live.ts DRIVER_EXE native|browser|agent|open`
import http from 'node:http';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CuaEngine } from '../../../src/engine/cua.ts';
import { startDriver, type Driver } from '../../../src/engine/driver.ts';
import { McpClient } from '../../../src/engine/mcp.ts';
import { startProgram } from '../../../src/engine/start.ts';
import type { ActResult, Engine, Step, WindowRef } from '../../../src/contract.ts';
const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));
const koffi = createRequire(import.meta.url)('koffi');
const front = koffi.load('user32.dll').func('intptr_t __stdcall GetForegroundWindow()') as () => number;
const part = process.argv[3] ?? 'native';
const log = (l: string) => { if (!/listening/.test(l)) console.log('LOG', l.slice(0, 160)); };
let driver: Driver | undefined;
const e: Engine = new CuaEngine(async () => driver = await startDriver({ path: process.argv[2]!, port: 7801, log }), undefined, log);
const idle = koffi.load('user32.dll').func('bool __stdcall GetLastInputInfo(_Inout_ void *p)'), ticks = koffi.load('kernel32.dll').func('uint32_t __stdcall GetTickCount()');
/** Windows may bring a new window to the front, so none is opened while he works. */
const quiet = async () => { const b = Buffer.alloc(8); b.writeUInt32LE(8, 0); for (let i = 0; i < 4; i++) { idle(b); if (((ticks() - b.readUInt32LE(4)) >>> 0) > 15_000) return; await nap(1000); } console.log('he is working, nothing opened'); process.exit(0); };
// Every call to the driver with its time, so that an act can be taken apart.
const calls: string[] = [], plain = McpClient.prototype.call;
McpClient.prototype.call = async function (this: McpClient, tool, args, ms) { const t = performance.now(); try { return await plain.call(this, tool, args, ms); } finally { calls.push(`${tool}${args['tree_format'] ? ' rows' : args['since'] ? ' since' : args['observe'] ? '+observe' : ''} ${Math.round(performance.now() - t)}`); } };
const nap = (ms: number) => new Promise(r => setTimeout(r, ms));
const median = (v: number[]) => Math.round([...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? -1);
const short = (v: unknown, n = 420) => { const s = JSON.stringify(v, (_, x) => x instanceof Uint8Array ? `png ${x.length}` : x) ?? 'undefined'; return s.length > n ? s.slice(0, n) + '…' : s; };
const timed = async <T>(label: string, job: () => Promise<T>, n = 420): Promise<T | undefined> => {
  const t = performance.now();
  try { const v = await job(); console.log(`${label} [${Math.round(performance.now() - t)} ms] ${short(v, n)}`); return v; }
  catch (x) { console.log(`${label} [${Math.round(performance.now() - t)} ms] THREW ${(x as any).code} ${(x as Error).message}`); return undefined; }
};
const act = (label: string, w: WindowRef, steps: Step[]): Promise<ActResult | undefined> => timed(label, () => e.act(w.windowId, steps), 560);
const appears = async (f: (w: WindowRef) => boolean) => { for (let i = 0; i < 80; i++) { const w = (await e.windows()).find(f); if (w) { ours.add(w.windowId); return w; } await nap(150); } throw new Error('my window did not appear'); };
const web = http.createServer((q, s) => {
  s.setHeader('Content-Type', 'text/html; charset=utf-8');
  s.end(readFileSync(here(q.url!.startsWith('/test') ? 'testpage.html' : 'form.html'), 'utf8') + (q.url!.includes('long') ? '<div style="height:9000px">dlhá</div><script>scrollTo(0,3000)</script>' : ''));
});
await new Promise<void>(r => web.listen(7811, '127.0.0.1', r));
const mine: number[] = [];
const edge = (page: string, flags: string[] = []) => startProgram('msedge.exe', [`--user-data-dir=${here('../../../profile')}`, '--no-first-run', '--no-default-browser-check', ...flags, '--new-window', `http://127.0.0.1:7811/${page}`]);
const KEEP = ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];
const B = (i: number) => 'B' + String(i).padStart(2, '0');
const SK = 'ľščťžýáíé€@{}';
const first = front(), ours = new Set<number>();
/** Only says whether the window in front is one of ours, never what it is. */
const same = (l: string) => { const now = front(); console.log(`foreground after ${l}: ${now === first ? 'unchanged' : ours.has(Number(now)) ? 'CHANGED, to a window of this test' : 'CHANGED, not to a window of this test'}`); };

const parts: Record<string, () => Promise<void>> = {
  async native() {
    mine.push(startProgram('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', here('native.ps1')])!);
    const w = await appears(x => x.title === 'CU engine native');
    same('own launcher');
    const t = await timed('tree', () => e.look(w.windowId, { mode: 'tree' }), 900);
    await timed('changes', () => e.look(w.windowId, { mode: 'changes' }));
    const ref = `${/refs: (s\w+)/.exec(t?.tree ?? '')?.[1]}:${/\[(\d+)\] Button "Pridaj"/.exec(t?.tree ?? '')?.[1]}`;
    await act('click by ref, expect COUNT 1', w, [{ do: 'click', on: { ref }, expect: { text: 'COUNT 1' } }]);
    await act('click, expect something already there', w, [{ do: 'click', on: { name: 'Pridaj' }, expect: { text: 'COUNT 2' } }, { do: 'click', on: { name: 'Pridaj' }, expect: { enabled: 'Otvor' } }]);
    await act('type', w, [{ do: 'type', on: { name: 'Meno' }, text: SK }]);
    await act('set', w, [{ do: 'set', on: { name: 'Meno' }, value: 'x' + SK }]);
    await act('key', w, [{ do: 'key', keys: ['a'] }]);
    const i = await timed('image 700', () => e.look(w.windowId, { mode: 'image', maxEdge: 700 }));
    const b = await e.probe(w.windowId, { x: 0, y: 0 }); console.log('probe outside', short(b));
    if (i?.image) {
      const at = { x: w.bounds.x + 100, y: w.bounds.y + 300 }, xImg = Math.round((at.x - i.image.origin.x) * i.image.scale), yImg = Math.round((at.y - i.image.origin.y) * i.image.scale);
      await timed('probe on Pridaj', () => e.probe(w.windowId, at));
      await timed('probe again', () => e.probe(w.windowId, at));
      await act('pixel click, expect COUNT 4', w, [{ do: 'click', on: { xImg, yImg }, expect: { text: 'COUNT 4' } }]);
      await timed('crop', () => e.look(w.windowId, { mode: 'crop', crop: { x: xImg - 40, y: yImg - 20, width: 120, height: 40 } }));
    }
    await timed('script', () => e.script(w.windowId, `for (let i = 0; i < 3; i++) await app.click({ name: 'Pridaj' }); console.log('ok'); return (await app.getState({ query: 'COUNT' })).tree;`, 10_000));
    await timed('script error', () => e.script(w.windowId, `try { await app.click({ name: 'Nieje' }); } catch (x) { return [x.message, x.code]; }`, 10_000));
  },
  async dialog() {
    mine.push(startProgram('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', here('native.ps1')])!);
    const w = await appears(x => x.title === 'CU engine native');
    await act('dialog in the middle', w, [{ do: 'click', on: { name: 'Otvor' } }, { do: 'click', on: { name: 'Pridaj' } }, { do: 'key', keys: ['b'] }]);
    await act('blocked window', w, [{ do: 'click', on: { name: 'Pridaj' } }]);
    const d = (await e.windows()).find(x => x.title === 'CU otazka');
    if (d) await act('answer the dialog', d, [{ do: 'click', on: { name: 'Zavri' } }]);
    await act('after the dialog', w, [{ do: 'click', on: { name: 'Pridaj' }, expect: { text: 'COUNT 1' } }]);
  },
  async browser() {
    const t0 = performance.now(); edge('test', KEEP);
    const w = await appears(x => x.app === 'msedge.exe' && x.title.startsWith('CU test page'));
    console.log('edge window after', Math.round(performance.now() - t0), 'ms'); same('own launcher');
    await timed('first tree', () => e.look(w.windowId, { mode: 'tree', query: 'STATUS' }));
    const ms: number[] = []; let ok = 0, seen = 0;
    for (let i = 1; i <= 30; i++) { calls.length = 0; const s = performance.now(); const r = await e.act(w.windowId, [{ do: 'click', on: { name: B(i) }, expect: { text: `clicks=${i} last=${B(i)}` } }]); ms.push(performance.now() - s); if (i % 10 === 0) console.log('calls of click', i, calls.join(', ')); calls.length = 0; if (i === 1) same('the first click'); if (r.outcome === 'verified') ok++; else if (seen++ < 3) console.log('not verified', i, short(r)); }
    console.log(`30 clicks: verified ${ok}, median ${median(ms)} ms, min ${Math.round(Math.min(...ms))}, max ${Math.round(Math.max(...ms))}`);
    edge('', KEEP);
    const f = await appears(x => x.app === 'msedge.exe' && x.title.startsWith('CU engine form')); same('opening the second window');
    const typed: number[] = []; let exact = 0;
    for (let i = 0; i < 10; i++) {
      const v = SK + i, s = performance.now(), r = await e.act(f.windowId, [{ do: 'set', on: { name: 'Meno', role: 'edit' }, value: v }]); typed.push(performance.now() - s);
      const back = await e.look(f.windowId, { mode: 'tree', query: v });
      if (back.tree?.includes(`value="${v}"`)) exact++; else console.log('mismatch', i, short(back.tree)); if (i === 0) console.log('set', short(r));
    }
    console.log(`10 entries: exact ${exact}, median ${median(typed)} ms`);
    same('clicks and entries');
  },
  async web() {
    edge('?long', KEEP);
    const w = await appears(x => x.app === 'msedge.exe' && x.title.startsWith('CU engine form'));
    await timed('query', () => e.look(w.windowId, { mode: 'tree', query: 'Uložiť' }));
    const doc = await timed('document row', () => e.look(w.windowId, { mode: 'tree', query: 'Document' }), 900); void doc;
    const i = await timed('page image, scrolled', () => e.look(w.windowId, { mode: 'image' }));
    await timed('page crop', () => e.look(w.windowId, { mode: 'crop', crop: { x: 0, y: 0, width: 200, height: 100 } }));
    console.log('image starts below the window by', i?.image ? [i.image.origin.x - w.bounds.x, i.image.origin.y - w.bounds.y] : null);
    edge('', KEEP);
    const w2 = await appears(x => x.app === 'msedge.exe' && x.title.startsWith('CU engine form') && x.windowId !== w.windowId);
    const j = await timed('page image', () => e.look(w2.windowId, { mode: 'image' }));
    await timed('probe the button', () => e.probe(w2.windowId, { x: j!.image!.origin.x + 60, y: j!.image!.origin.y + 60 }));
    const s = (l: string, code: string, n = 500) => timed(`script ${l}`, () => e.script(w2.windowId, code, 15_000), n);
    await s('state', 'return (await app.getState()).tree;', 1200);
    await s('form', `await app.setValue({ name: 'Meno', role: 'edit' }, '${SK}'); await app.click({ name: 'Uložiť' }); await app.waitFor({ text: 'last=save' }); return (await app.query({ text: 'ECHO' })).map(x => x.label);`);
    await s('asks for a tab', `return [(await app.query({ role: 'TabItem' })).length, (await app.query({ text: 'Tab' })).length, await app.click({ name: 'New Tab' }).catch(x => x.message)];`);
    await s('attacks', `const out = []; const t = f => { try { out.push(String(f())); } catch (x) { out.push('! ' + x.message.slice(0, 40)); } };
      t(() => typeof cua); t(() => typeof globalThis); t(() => (() => {}).constructor); t(() => { Array = 1; return 'replaced'; }); t(() => { JSON = 1; return 'replaced'; });
      t(() => { Object.getPrototypeOf([][Symbol.iterator]()).next = 1; return 'replaced'; }); t(() => { Error.prepareStackTrace = 1; return 'replaced'; }); t(() => { Object.defineProperty(Error.prototype, 'message', { set() {} }); return 'replaced'; }); t(() => typeof lock); t(() => { Object.prototype.x = 1; return 'replaced'; });
      t(() => Reflect.construct); t(() => typeof this); out.push(typeof this); return out;`, 900);
    await act('type needs the foreground', w2, [{ do: 'type', on: { name: 'Mesto', role: 'edit' }, text: 'a' }]);
    await act('disabled', w2, [{ do: 'click', on: { name: 'Vypnuté' } }]);
    await act('alert in the middle', w2, [{ do: 'click', on: { name: 'Dialóg' }, expect: { text: 'Naozaj' } }, { do: 'click', on: { name: 'Uložiť' } }]);
    await act('answer the alert', w2, [{ do: 'click', on: { name: 'OK', role: 'button' } }]);
    await timed('page tools in Edge', () => e.page(w2.windowId, { op: 'read' }));
    same('web');
  },
  async covered() {
    edge('', []);
    const w = await appears(x => x.app === 'msedge.exe' && x.title.startsWith('CU engine form'));
    await timed('tree', () => e.look(w.windowId, { mode: 'tree', query: 'STATUS' }));
    await act('two clicks', w, [{ do: 'click', on: { name: 'Uložiť' }, expect: { text: 'n=1' } }, { do: 'click', on: { name: 'Uložiť' }, expect: { text: 'n=2' } }]);
    await timed('image', () => e.look(w.windowId, { mode: 'image' }));
  },
  async cancel() {
    mine.push(startProgram('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', here('native.ps1')])!);
    const w = await appears(x => x.title === 'CU engine native'), ms: number[] = [];
    const count = async () => /COUNT (\d+)/.exec((await e.look(w.windowId, { mode: 'tree' })).tree ?? '')?.[1];
    for (let i = 0; i < 5; i++) {
      const job = i % 2 ? e.script(w.windowId, `for (;;) await app.click({ name: 'Pridaj' });`, 30_000) : e.act(w.windowId, Array.from({ length: 60 }, () => ({ do: 'click', on: { name: 'Pridaj' } } as Step)));
      await nap(1200);
      const t = performance.now(); await e.cancel!(); ms.push(performance.now() - t);
      const a = await count(); await nap(1000); const b = await count();
      console.log(`cancel ${i}: ${Math.round(ms.at(-1)!)} ms, count ${a} -> ${b} ${a === b ? 'stopped' : 'STILL RUNNING'}`, short(await job, 260));
    }
    console.log(`cancel: median ${median(ms)} ms`);
  },
  async agent() {
    const w = await timed('open agent-browser', () => e.open({ app: 'agent-browser', url: 'http://127.0.0.1:7811/' }));
    same('agent browser');
    if (!w) return;
    await timed('read', () => e.page(w.windowId, { op: 'read' }), 1500);
    await timed('type #a', () => e.page(w.windowId, { op: 'type', selector: '#a', text: SK }));
    await timed('click Uložiť', () => e.page(w.windowId, { op: 'click', selector: 'Uložiť' }));
    await timed('click #noop', () => e.page(w.windowId, { op: 'click', selector: '#noop' }));
    await timed('read ECHO', () => e.page(w.windowId, { op: 'read', selector: 'ECHO' }), 800);
    await timed('goto', () => e.page(w.windowId, { op: 'goto', url: 'http://127.0.0.1:7811/?long' }));
    await timed('click Dialóg', () => e.page(w.windowId, { op: 'click', selector: 'Dialóg' }));
    same('page tools');
  },
  async explorer() {
    const dir = here('../../../ukazka'); mkdirSync(`${dir}/Podpriecinok`, { recursive: true }); writeFileSync(`${dir}/poznamka.txt`, 'a'); writeFileSync(`${dir}/program.exe`, 'nie je program');
    await quiet();
    const w = await timed('open folder', () => e.open({ path: dir.replace(/\\$/, '') }));
    if (!w) return;
    same('open folder');
    const c = new McpClient(driver!.port, driver!.token);
    let s: any, all: any[] = [];
    for (let i = 0; i < 20 && !all.some(x => /^poznamka/.test(x.label ?? '')); i++) { await nap(300); s = await c.call('get_window_state', { pid: w.pid, window_id: w.windowId, include_screenshot: false, tree_format: 'elements', max_elements: 2000 }); all = s.data.elements ?? []; }
    c.close(); const b = s.data.window_bounds;
    // Only rows of our own folder and the fields and buttons; the side list names his folders.
    const mine = all.filter(x => x.frame && (/^(poznamka|program|Podpriecinok)/.test(x.label ?? '') || x.role === 'Edit' && x.frame.y < b.y + 260 || /^(ComboBox|SplitButton|Button)$/.test(x.role) && x.frame.y < b.y + 330));
    for (const x of mine.slice(0, 45)) {
      const up = all.find(y => y.element_index === x.parent_index), p = await e.probe(w.windowId, { x: x.frame.x + x.frame.w / 2, y: x.frame.y + x.frame.h / 2 });
      console.log(x.role, short(x.label, 60), 'value', short(x.value, 80), 'in', up?.role, short(up?.label, 40), '-> probe', short(p, 200));
    }
    for (const step of [{ do: 'click', on: { name: 'poznamka' } }, { do: 'double_click', on: { name: 'program' } }, { do: 'key', keys: ['enter'] }] as Step[]) await act(step.do, w, [step]);
    await act('close', w, [{ do: 'click', on: { name: 'Close', role: 'button' } }]);
  },
  async open() {
    const w = await timed('open charmap by path', () => e.open({ app: 'C:\\Windows\\System32\\charmap.exe' })); same('open'); if (w) mine.push(w.pid);
    const v = await timed('open charmap by name', () => e.open({ app: 'charmap' })); same('open'); if (v) mine.push(v.pid);
    await timed('open cmd', () => e.open({ app: 'cmd' }));
  },
};
try {
  const t = performance.now(); await e.start(); console.log('driver up in', Math.round(performance.now() - t), 'ms');
  await quiet();
  for (const p of part.split(',')) { console.log(`\n==== ${p}`); await parts[p]!(); }
} catch (x) { console.log('FAILED', x); }
finally {
  web.close(); web.closeAllConnections();
  const t = performance.now(); await e.stop(); console.log('stopped in', Math.round(performance.now() - t), 'ms, running', e.running());
  for (const p of mine) try { process.kill(p); } catch {}
  process.exit(0);
}
