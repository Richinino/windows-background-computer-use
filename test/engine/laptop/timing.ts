// Where the time of one click with a check goes. Raw driver calls against windows this script opens itself.
// `node timing.ts DRIVER_EXE web|native[,TIMEOUT_MS]`: the second value sets the driver's window change wait.
import http from 'node:http';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startDriver } from '../../../src/engine/driver.ts';
import { startProgram } from '../../../src/engine/start.ts';
import { McpClient } from '../../../src/engine/mcp.ts';
const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));
const [part, wait] = (process.argv[3] ?? 'web').split(',');
const nap = (ms: number) => new Promise(r => setTimeout(r, ms));
const koffi = createRequire(import.meta.url)('koffi'), idle = koffi.load('user32.dll').func('bool __stdcall GetLastInputInfo(_Inout_ void *p)'), ticks = koffi.load('kernel32.dll').func('uint32_t __stdcall GetTickCount()');
const quiet = async () => { const b = Buffer.alloc(8); b.writeUInt32LE(8, 0); for (let i = 0; i < 4; i++) { idle(b); if (((ticks() - b.readUInt32LE(4)) >>> 0) > 15_000) return; await nap(1000); } console.log('he is working, nothing opened'); process.exit(0); };
const line = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return `median ${Math.round(s[Math.floor(s.length / 2)]!)} min ${Math.round(s[0]!)} max ${Math.round(s.at(-1)!)}`; };
await quiet();
const web = http.createServer((_, s) => { s.setHeader('Content-Type', 'text/html; charset=utf-8'); s.end(readFileSync(here('testpage.html'))); });
await new Promise<void>(r => web.listen(7811, '127.0.0.1', r));
const d = await startDriver({ path: process.argv[2]!, port: 7801, log: () => {}, ...(wait ? { env: { CUA_DRIVER_WINDOW_CHANGE_TIMEOUT_MS: wait } } : {}) });
const c = new McpClient(d.port, d.token), side = new McpClient(d.port, d.token);
let pid: number | null = null;
try {
  if (part === 'web') startProgram('msedge.exe', [`--user-data-dir=${here('../../../profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--new-window', 'http://127.0.0.1:7811/test']);
  else pid = startProgram('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', here('native.ps1')]);
  let w: any;
  for (let i = 0; i < 80 && !w; i++) { w = ((await c.call('list_windows', { on_screen_only: true })).data.windows as any[]).find(x => part === 'web' ? x.app_name === 'msedge.exe' && x.title.startsWith('CU test page') : x.title === 'CU engine native'); if (!w) await nap(150); }
  const W = { pid: w.pid, window_id: w.window_id };
  for (let i = 0; i < 6; i++) { await c.call('get_window_state', { ...W, include_screenshot: false }); await nap(200); }
  let n = 0;
  const name = () => part === 'web' ? 'B' + String(n % 30 + 1).padStart(2, '0') : 'Pridaj';
  const run = (steps: any[], o: any = {}) => c.call('run_steps', { ...W, delivery_mode: 'background', steps, ...o });
  const click = () => { const k = { name: name() }; n++; return k; };
  const obs = { ...W, since: 'latest' }, rows = (q = side) => q.call('get_window_state', { ...W, include_screenshot: false, tree_format: 'elements', max_elements: 2000 }), diff = () => c.call('get_window_state', { ...obs, include_screenshot: false });
  await rows();
  const V: Record<string, () => Promise<any>> = {
    'changes': diff,
    'rows': () => rows(),
    'changes and rows at once': async () => (await Promise.all([diff(), rows()]))[0],
    'click': () => run([{ click: click() }]),
    'click + observe': () => run([{ click: click() }], { observe: obs }),
    'rows, click + observe, rows (now)': async () => { await rows(); const r = await run([{ click: click() }], { observe: obs }); await rows(); return r; },
    'rows, click, both at once': async () => { await rows(); const r = await run([{ click: click() }]); await Promise.all([diff(), rows()]); return r; },
    'rows, click by ref, both at once': async () => {
      const s = (await rows(c)).data, e = s.elements.find((x: any) => x.label === name()), _ = click();
      const r = await run([{ click: { element_token: e.element_token } }]); await Promise.all([diff(), rows()]); return r;
    },
  };
  const ms: Record<string, number[]> = {}, bad: string[] = []; let sample = '';
  for (let i = 0; i < 10; i++) for (const [k, job] of Object.entries(V)) {
    const t = performance.now(), r = await job(); (ms[k] ??= []).push(performance.now() - t);
    if (r.isError || r.data.ok === false) bad.push(`${k}: ${r.text.slice(0, 160)}`);
    if (k === 'click + observe') sample = JSON.stringify(r.data).slice(0, 300);
    await nap(120); // let its effect arrive before the next one is measured
  }
  console.log(`${part}, window change wait ${wait ?? 'default'}`);
  for (const [k, v] of Object.entries(ms)) console.log(k.padEnd(32), line(v));
  console.log('failed', bad.length, bad.slice(0, 3)); console.log('SAMPLE', sample);
} catch (x) { console.log('FAILED', x); }
finally { c.close(); side.close(); await d.kill(); web.close(); web.closeAllConnections(); if (pid) try { process.kill(pid); } catch {} process.exit(0); }
