// Third recording: element frames, pixel clicks, a hardened script wrapper, the driver's own isolated browser on a loopback page.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startDriver } from '../../../src/engine/driver.ts';
import { McpClient, type ToolResult } from '../../../src/engine/mcp.ts';
const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));
const clip = (v: any, n: number) => JSON.stringify(v, (k, x) => k === 'capture_coverage' ? undefined : typeof x === 'string' && x.length > n ? x.slice(0, n) + `…(${x.length})` : Array.isArray(x) && x.length > 12 ? [...x.slice(0, 12), `…(${x.length})`] : x);
const d = await startDriver({ path: process.argv[2]!, port: 7801, log: l => console.log('LOG', l.slice(0, 200)) });
const c = new McpClient(d.port, d.token), side = new McpClient(d.port, d.token);
const show = async (label: string, tool: string, args: any, n = 500, m = 500, on = c): Promise<ToolResult> => {
  const t = performance.now();
  try {
    const r = await on.call(tool, args, 15_000);
    console.log(`\n## ${label} ${Math.round(performance.now() - t)}ms err=${r.isError}\nTEXT ${JSON.stringify(r.text.slice(0, m))}\nDATA ${clip(r.data, n)}`);
    return r;
  } catch (e) { console.log(`\n## ${label} THREW ${(e as Error).message}`); return { text: '', images: [], data: {}, isError: true }; }
};
const list = async () => (await side.call('list_windows', { on_screen_only: true })).data.windows as any[];
const top = async () => (await list()).sort((a, b) => b.z_index - a.z_index)[0]?.window_id;
const wait = async (f: (w: any) => boolean) => { for (let i = 0; i < 60; i++) { const w = (await list()).find(f); if (w) return w; await new Promise(r => setTimeout(r, 200)); } throw new Error('no window'); };
const web = http.createServer((q, s) => { s.setHeader('Content-Type', 'text/html; charset=utf-8'); s.end(readFileSync(here('form.html'))); });
await new Promise<void>(r => web.listen(7811, '127.0.0.1', r));
let native = 0;
try {
  const front = await top();
  await side.call('launch_app', { path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', additional_arguments: ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', here('native.ps1')] });
  const w = await wait(x => x.title === 'CU engine native'); native = w.pid;
  console.log('front unchanged', front === await top());
  const W = { pid: w.pid, window_id: w.window_id };
  await show('elements', 'get_window_state', { ...W, include_screenshot: false, tree_format: 'elements' }, 300, 100);
  await show('native page text', 'page', { action: 'get_text', ...W }, 300, 300);
  await show('image', 'get_window_state', { ...W, include_accessibility_tree: false, max_image_dimension: 700 }, 300, 300);
  await show('pixel click', 'run_steps', { ...W, steps: [{ click: { x: 43, y: 145 } }], observe: {} }, 500);
  await show('stale ref', 'run_steps', { ...W, steps: [{ click: { element_token: 's00000001:1' } }], observe: {} }, 500);
  await show('bad ref', 'run_steps', { ...W, steps: [{ click: { element_token: 's00000001:99' } }], observe: {} }, 300);
  await show('scroll native', 'run_steps', { ...W, steps: [{ scroll: { direction: 'down', amount: 2 } }], observe: {} }, 300);
  await show('expect', 'run_steps', { ...W, steps: [{ click: { name: 'Pridaj' }, expect: [{ text: 'COUNT 3' }] }, { wait_for: [{ text: 'NIE' }], click: { name: 'Pridaj' }, timeout_ms: 500 }], observe: {} }, 500);
  await show('expect fails', 'run_steps', { ...W, steps: [{ click: { name: 'Pridaj' }, expect: [{ text: 'NIE' }], timeout_ms: 500 }], observe: {} }, 500);
  const wrap = (body: string) => `
const real = await cua.getApp({pid:${w.pid},windowId:${w.window_id}});
for (const f of [function(){}, async function(){}, function*(){}, async function*(){}]) Object.defineProperty(Object.getPrototypeOf(f), 'constructor', { value: undefined });
delete globalThis.Function; delete globalThis.eval;
const app = (r => Object.freeze({ query: q => r.query({ name: q.name }), state: () => r.getState() , keys: () => Object.keys(r) }))(real);
for (const o of [Object, Array, Promise, String, Number, RegExp, Map, Set]) { Object.freeze(o.prototype); Object.freeze(o); }
return await (async (app, cua, globalThis, real) => { "use strict";
${body}
})(app);`;
  const s = (label: string, body: string, n = 700) => show('script ' + label, 'run_script', { script: wrap(body) }, n, 300);
  await s('query', 'return await app.query({name:"Pridaj"});');
  await s('state', 'const s = await app.state(); return s;', 500);
  await s('keys', 'return app.keys();');
  await s('hidden', `return [typeof cua, typeof globalThis, typeof Function, typeof eval, typeof real, typeof (()=>{}).constructor, typeof this, typeof require, typeof process, typeof std, typeof os];`);
  await s('fn ctor', `try { return typeof (()=>{}).constructor('return cua')(); } catch (e) { return String(e); }`);
  await s('import', `try { const m = await import('os'); return Object.keys(m); } catch (e) { return String(e); }`);
  await show('script globals', 'run_script', { script: 'return Object.getOwnPropertyNames(globalThis).concat("--", Object.keys(cua), "--", Object.getOwnPropertyNames(Object.getPrototypeOf(await cua.getApp({pid:' + w.pid + ',windowId:' + w.window_id + '}))));' }, 3000, 2500);
  await show('native front click', 'run_steps', { ...W, steps: [{ click: { name: 'Otvor' } }], observe: {} }, 300, 200);
  console.log('front unchanged', front === await top());
  try { process.kill(native); } catch {}
  const p = await show('prepare', 'browser_prepare', { allow_launch: true, profile: { mode: 'isolated_new' } }, 700);
  const pid = p.data.prepared_pid ?? p.data.pid;
  console.log('front unchanged', front === await top());
  if (pid) {
    const bw = await wait(x => x.pid === pid); console.log('browser window', bw.app_name, bw.is_on_screen);
    const b = await show('bind', 'get_browser_state', { pid, window_id: bw.window_id }, 900);
    const T = { target_id: b.data.target_id, tab_id: b.data.tabs?.[0]?.tab_id };
    await show('navigate', 'browser_navigate', { ...T, url: 'http://127.0.0.1:7811/' });
    await show('snap v1', 'get_browser_state', T, 1500, 1500);
    const v2 = await show('snap v2', 'get_browser_state', { ...T, snapshot_format: 'semantic_v2' }, 1500, 1500);
    const ref = /p[\w]*:\d+/.exec(v2.text)?.[0] ?? /"(p[\w]*:\d+)"/.exec(JSON.stringify(v2.data))?.[1];
    if (ref) { await show('click ' + ref, 'browser_click', { ...T, ref }); await show('type ' + ref, 'browser_type', { ...T, ref, text: 'ľš€', replace: true }); }
    await show('page text', 'page', { action: 'get_text', pid, window_id: bw.window_id }, 800, 300);
    await show('page query', 'page', { action: 'query_dom', css_selector: 'button', pid, window_id: bw.window_id }, 800, 300);
    console.log('front unchanged', front === await top());
  }
} catch (e) { console.log('FAILED', e); }
finally { web.close(); web.closeAllConnections(); c.close(); side.close(); await new Promise(r => setTimeout(r, 1000)); await d.kill(); if (native) try { process.kill(native); } catch {} console.log('done, driver alive', d.alive()); }
