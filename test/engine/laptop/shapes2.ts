// Second recording: native modal dialog, script sandbox, the driver's own browser. Prints nothing about other windows.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startDriver } from '../../../src/engine/driver.ts';
import { McpClient, type ToolResult } from '../../../src/engine/mcp.ts';
const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));
const clip = (v: any, n: number) => { const { capture_coverage: _, ...o } = v ?? {}; return JSON.stringify(o, (k, x) => k === 'capture_coverage' ? undefined : typeof x === 'string' && x.length > n ? x.slice(0, n) + `…(${x.length})` : Array.isArray(x) && x.length > 4 ? [...x.slice(0, 4), `…(${x.length})`] : x); };
const d = await startDriver({ path: process.argv[2]!, port: 7801, log: l => console.log('LOG', l.slice(0, 200)) });
const c = new McpClient(d.port, d.token), side = new McpClient(d.port, d.token);
const show = async (label: string, tool: string, args: any, n = 500, m = 700): Promise<ToolResult> => {
  const t = performance.now(), r = await c.call(tool, args, 45_000);
  console.log(`\n## ${label} ${Math.round(performance.now() - t)}ms err=${r.isError}\nTEXT ${JSON.stringify(r.text.slice(0, m))}\nDATA ${clip(r.data, n)}`);
  return r;
};
const list = async () => (await side.call('list_windows', { on_screen_only: true })).data.windows as any[];
const top = async () => (await list()).sort((a, b) => b.z_index - a.z_index)[0]?.window_id;
const wait = async (title: string, s = 12) => { for (let i = 0; i < s * 5; i++) { const w = (await list()).find(x => x.title.includes(title)); if (w) return w; await new Promise(r => setTimeout(r, 200)); } throw new Error('no window ' + title); };
let native = 0;
try {
  const front = await top();
  await show('launch native', 'launch_app', { path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', additional_arguments: ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', here('native.ps1')] }, 300, 300);
  const w = await wait('CU engine native'); native = w.pid;
  console.log('front unchanged', front === await top());
  const W = { pid: w.pid, window_id: w.window_id };
  await show('native tree', 'get_window_state', { ...W, include_screenshot: false }, 900);
  const steps = (label: string, s: any[]) => show(label, 'run_steps', { ...W, steps: s, observe: {} }, 700, 900);
  await steps('native click', [{ click: { name: 'Pridaj' } }]);
  await steps('native type', [{ type_text: { name: 'Meno', role: 'edit', text: 'ľščťžýáíé€@{}', literal: true } }]);
  await steps('native key', [{ press_key: { key: 'a' } }]);
  await steps('native dialog', [{ click: { name: 'Otvor' } }, { set_value: { name: 'Meno', role: 'edit', value: 'x' } }, { click: { name: 'Pridaj' } }]);
  await show('native tree w dialog', 'get_window_state', { ...W, include_screenshot: false }, 900);
  await steps('native second', [{ click: { name: 'Pridaj' } }]);
  await show('script ok', 'run_script', { script: `const a = await cua.getApp({pid:${w.pid},windowId:${w.window_id}}); console.log('hi'); return (await a.query({name:'Meno'})).length;` }, 600);
  await show('script throws', 'run_script', { script: `const a = await cua.getApp({pid:${w.pid},windowId:${w.window_id}});\nawait a.click({name:'Nieje',timeout_ms:200});` }, 600);
  await show('script syntax', 'run_script', { script: `return (` }, 600);
  await show('script loop', 'run_script', { script: `while(true){}`, timeout_ms: 300 }, 400);
  await show('gone window', 'get_window_state', { pid: w.pid, window_id: 1234567, include_screenshot: false }, 300);
  await show('page text native', 'page', { action: 'get_text', ...W }, 300, 300);
  await show('bind native', 'get_browser_state', W, 600);
  const p = await show('prepare', 'browser_prepare', { allow_launch: true, profile: { mode: 'isolated_new' } }, 700);
  console.log('front unchanged', front === await top());
  const pid = p.data.prepared_pid ?? p.data.pid;
  const bw = (await list()).find(x => x.pid === pid); console.log('browser window', JSON.stringify(bw));
  if (bw) {
    const b = await show('bind', 'get_browser_state', { pid, window_id: bw.window_id }, 900);
    const T = { target_id: b.data.target_id, tab_id: b.data.tabs?.[0]?.tab_id };
    await show('navigate', 'browser_navigate', { ...T, url: 'about:blank' });
    await show('navigate file', 'browser_navigate', { ...T, url: pathToFileURL(here('form.html')).href });
    await show('snap v2', 'get_browser_state', { ...T, snapshot_format: 'semantic_v2' }, 1500, 1500);
  }
} catch (e) { console.log('FAILED', e); }
finally { c.close(); side.close(); await new Promise(r => setTimeout(r, 700)); await d.kill(); if (native) try { process.kill(native); } catch {} console.log('done, driver alive', d.alive()); }
