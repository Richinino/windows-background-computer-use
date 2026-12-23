// Fourth recording: the driver's own isolated browser on a loopback page, and a second window of a running browser.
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
    const r = await on.call(tool, tool.includes('browser') ? { ...args, session: 'cu-page' } : args, 15_000);
    console.log(`\n## ${label} ${Math.round(performance.now() - t)}ms err=${r.isError}\nTEXT ${JSON.stringify(r.text.slice(0, m))}\nDATA ${clip(r.data, n)}`);
    return r;
  } catch (e) { console.log(`\n## ${label} THREW ${(e as Error).message}`); return { text: '', images: [], data: {}, isError: true }; }
};
const list = async () => (await side.call('list_windows', { on_screen_only: true })).data.windows as any[];
const top = async () => (await list()).sort((a, b) => b.z_index - a.z_index)[0]?.window_id;
const wait = async (f: (w: any) => boolean) => { for (let i = 0; i < 60; i++) { const w = (await list()).find(f); if (w) return w; await new Promise(r => setTimeout(r, 200)); } throw new Error('no window'); };
const web = http.createServer((q, s) => { s.setHeader('Content-Type', 'text/html; charset=utf-8'); s.end(readFileSync(here('form.html'))); });
await new Promise<void>(r => web.listen(7811, '127.0.0.1', r));

try {
  const front = await top();
  const p = await show('prepare', 'browser_prepare', { allow_launch: true, profile: { mode: 'isolated_new' } }, 700);
  const pid = p.data.prepared_pid ?? p.data.pid;
  console.log('front unchanged', front === await top());
  if (pid) {
    const bw = await wait(x => x.pid === pid); console.log('browser window', bw.app_name, bw.is_on_screen);
    const b = await show('bind', 'get_browser_state', { pid, window_id: bw.window_id }, 900);
    const T = { target_id: b.data.target_id, tab_id: b.data.tabs?.[0]?.tab_id };
    await show('navigate', 'browser_navigate', { ...T, url: 'http://127.0.0.1:7811/' });
    const v1 = await show('snap v1', 'get_browser_state', T, 1500, 2500);
    await show('snap v2', 'get_browser_state', { ...T, snapshot_format: 'semantic_v2' }, 1200, 2500);
    const v = await show('snap v1 again', 'get_browser_state', T, 100, 100);
    const refs: any[] = v.data.refs ?? v.data.elements ?? [];
    console.log('keys', Object.keys(v.data), clip(refs, 200));
    const find = (re: RegExp) => new RegExp('(p[0-9a-z]+:[0-9]+)[^\\n]*' + re.source).exec(v.text)?.[1] ?? refs.find(x => re.test(JSON.stringify(x)))?.ref;
    const save = find(/Uložiť/), name = find(/Meno/); console.log('refs', save, name);
    await show('click', 'browser_click', { ...T, ref: save });
    await show('type', 'browser_type', { ...T, ref: name, text: 'ľščťžýáíé€@{}', replace: true });
    await show('snap after', 'get_browser_state', T, 100, 1200);
    await show('old ref', 'browser_click', { ...T, ref: save });
    await show('navigate file', 'browser_navigate', { ...T, url: 'file:///C:/Windows/win.ini' });
    await show('tree', 'get_window_state', { pid, window_id: bw.window_id, include_screenshot: false }, 200, 2500);
    console.log('front unchanged', front === await top());
  }
  // A second window of a browser that already runs (own profile): does it stay in the background?
  const prof = here('../../../profile');
  const flags = [`--user-data-dir=${prof}`, '--no-first-run', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--new-window'];
  for (const n of [1, 2]) {
    const before = new Set((await list()).map(x => x.window_id)); const t = performance.now(); let seen = 0;
    const job = c.call('launch_app', { name: 'msedge', additional_arguments: [...flags, `http://127.0.0.1:7811/?${n}`] }, 30_000).then(r => console.log('launch', n, Math.round(performance.now() - t), 'ms', r.isError, r.text.slice(0, 160)));
    const e = await wait(x => !before.has(x.window_id) && x.app_name === 'msedge.exe'); seen = performance.now() - t;
    console.log('edge window', n, Math.round(seen), 'ms, front unchanged', front === await top()); await job;
    console.log('after launch: front unchanged', front === await top());
    for (let i = 0; i < 4; i++) { const r = await side.call('get_window_state', { pid: e.pid, window_id: e.window_id, include_screenshot: false }); console.log('read', i, /^\s*- (\[\d+\] )?Document/m.test(r.data.tree_markdown ?? ''), r.data.element_count); if (i === 3) console.log(r.data.tree_markdown); await new Promise(x => setTimeout(x, 150)); }
    const el = await side.call('get_window_state', { pid: e.pid, window_id: e.window_id, include_screenshot: false, tree_format: 'elements' });
    console.log('roles', el.data.elements.filter((x: any) => x.selected !== undefined || /Document|Tab/.test(x.role)).map((x: any) => clip(x, 200)).join('\n'), clip(el.data.observations.filter((x: any) => /Document|Tab|Window/.test(x.role)), 100));
  }
} catch (e) { console.log('FAILED', e); }
finally { web.close(); web.closeAllConnections(); c.close(); side.close(); await new Promise(r => setTimeout(r, 1000)); await d.kill(); console.log('done, driver alive', d.alive()); }
