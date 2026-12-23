// Records what the real driver answers. Opens only its own Edge window with its own profile and prints nothing about other windows.
// node test/engine/laptop/shapes.ts DRIVER_EXE
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startDriver } from '../../../src/engine/driver.ts';
import { McpClient, type ToolResult } from '../../../src/engine/mcp.ts';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const here = (f: string) => fileURLToPath(new URL(f, import.meta.url));
const t0 = performance.now(), ms = () => Math.round(performance.now() - t0);
const clip = (v: unknown, n: number) => JSON.stringify(v, (k, x) => typeof x === 'string' && x.length > n ? x.slice(0, n) + `…(${x.length})` : Array.isArray(x) && x.length > 3 ? [...x.slice(0, 3), `…(${x.length})`] : x);
const d = await startDriver({ path: process.argv[2]!, port: 7801, log: l => console.log('LOG', l.slice(0, 160)) });
console.log(ms(), 'driver up');
const c = new McpClient(d.port, d.token), side = new McpClient(d.port, d.token);
const show = async (label: string, tool: string, args: any, n = 500): Promise<ToolResult> => {
  const t = performance.now(), r = await c.call(tool, args, 30_000);
  console.log(`\n## ${label} ${Math.round(performance.now() - t)}ms err=${r.isError} img=${r.images.map(i => i.length)}\nTEXT ${JSON.stringify(r.text.slice(0, n))}\nDATA ${clip(r.data, n)}`);
  return r;
};
const list = async (cl = c) => (await cl.call('list_windows', {})).data.windows as any[];
try {
  const before = await list();
  console.log('window keys', Object.keys(before[0]), 'count', before.length, 'onscreen', before.filter(w => w.is_on_screen).length, 'min', before.filter(w => w.minimized).length);
  const fg = Math.max(...before.map(w => w.z_index));
  const launch = side.call('launch_app', { path: EDGE, additional_arguments: [`--user-data-dir=${here('profile')}`, '--guest', '--no-first-run', '--no-default-browser-check', '--new-window', pathToFileURL(here('form.html')).href] }, 40_000);
  let w: any; const ta = performance.now();
  while (!w && performance.now() - ta < 15_000) { await new Promise(r => setTimeout(r, 200)); w = (await list()).find(x => x.title.includes('CU engine form')); }
  console.log('window seen after', Math.round(performance.now() - ta), 'ms', JSON.stringify(w));
  const l = await launch; console.log('launch_app answered after', Math.round(performance.now() - ta), 'keys', clip({ ...l.data, windows: l.data.windows?.length }, 200));
  if (!w) throw new Error('no window');
  const W = { pid: w.pid, window_id: w.window_id };
  await show('list pid', 'list_windows', { pid: w.pid }, 200);
  const tree = await show('tree', 'get_window_state', { ...W, include_screenshot: false }, 2600);
  await show('nochange', 'get_window_state', { ...W, include_screenshot: false, since: 'latest' });
  await show('query', 'get_window_state', { ...W, include_screenshot: false, query: 'Uložiť' }, 900);
  await show('image', 'get_window_state', { ...W, include_accessibility_tree: false, max_image_dimension: 1568 });
  await show('native preview', 'get_window_state', { ...W, include_accessibility_tree: false, display_only: true, max_image_dimension: 0 });
  const steps = (label: string, s: any[], n = 900) => show(label, 'run_steps', { ...W, steps: s, observe: {} }, n);
  await steps('click by name', [{ click: { role: 'button', name: 'Uložiť' } }]);
  await steps('noop click', [{ click: { name: 'Nič' } }]);
  await steps('expect ok', [{ click: { name: 'Uložiť' }, expect: [{ text: 'n=2' }] }]);
  await steps('expect fails', [{ click: { name: 'Nič' }, expect: [{ text: 'nikdy', timeout_ms: 300 }] }]);
  await steps('not found', [{ click: { name: 'Neexistuje' }, timeout_ms: 200 }]);
  await steps('disabled', [{ click: { name: 'Vypnuté' } }]);
  await steps('set', [{ set_value: { name: 'Meno', role: 'edit', value: 'ľščťžýáíé€@{}' } }]);
  await steps('type', [{ type_text: { name: 'Mesto', role: 'edit', text: 'ľščťžýáíé€@{}', literal: true } }]);
  await steps('save', [{ click: { name: 'Uložiť' }, expect: [{ text: 'ECHO ľščťžýáíé€@{}' }] }], 600);
  await steps('window check', [{ expect: [{ window: 'CU engine form', text: '-' }] }], 400);
  await steps('scroll bg', [{ scroll: { direction: 'down', amount: 2 } }], 500);
  await steps('hotkey bg', [{ hotkey: { keys: ['ctrl', 'a'] } }], 700);
  await steps('px after image', [{ click: { x: 5, y: 5 } }], 500);
  await steps('dialog', [{ click: { name: 'Dialóg' } }, { set_value: { name: 'Meno', role: 'edit', value: 'x' } }, { click: { name: 'Uložiť' } }], 1500);
  await show('state w dialog', 'get_window_state', { ...W, include_screenshot: false }, 900);
} catch (e) { console.log('FAILED', e); }
finally { c.close(); side.close(); await d.kill(); console.log(ms(), 'driver stopped, alive', d.alive()); }
