// Why does typing not arrive in a classic RichEdit? Raw driver answers against our own Character Map. `node typing.ts DRIVER_EXE raw|click|engine`
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startDriver } from '../../../src/engine/driver.ts';
import { McpClient } from '../../../src/engine/mcp.ts';
import { startProgram } from '../../../src/engine/start.ts';
import { CuaEngine } from '../../../src/engine/cua.ts';
const nap = (ms: number) => new Promise(r => setTimeout(r, ms)), koffi = createRequire(import.meta.url)('koffi');
const user32 = koffi.load('user32.dll'), kernel = koffi.load('kernel32.dll');
const idle = user32.func('bool __stdcall GetLastInputInfo(_Inout_ void *p)'), ticks = kernel.func('uint32_t __stdcall GetTickCount()'), front = user32.func('intptr_t __stdcall GetForegroundWindow()');
const quiet = () => { const b = Buffer.alloc(8); b.writeUInt32LE(8, 0); idle(b); return ((ticks() - b.readUInt32LE(4)) >>> 0) > 15_000; };
for (let i = 0; !quiet(); i++) { if (i > 3) { console.log('he is working, nothing opened'); process.exit(0); } await nap(1000); }
const GetDlgItem = user32.func('intptr_t __stdcall GetDlgItem(intptr_t h, int id)'), GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr_t h, _Out_ void *s, int n)'), style = user32.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t h, int i)');
const send = user32.func('intptr_t __stdcall SendMessageTimeoutW(intptr_t h, uint32_t m, intptr_t w, str16 l, uint32_t flags, uint32_t ms, _Out_ void *result)'), post = user32.func('bool __stdcall PostMessageW(intptr_t h, uint32_t m, intptr_t w, intptr_t l)');
const dir = fileURLToPath(new URL('../../../stiahnute', import.meta.url)); mkdirSync(dir, { recursive: true });
const d = await startDriver({ path: process.argv[2]!, args: ['serve', '--no-overlay', '--socket', '\\\\.\\pipe\\cu-engine-test', '--pid-file', `${dir}\\driver.pid`], log: () => {} });
const c = new McpClient(d.port, d.token), was = front();
const pid = startProgram('C:\\Windows\\System32\\charmap.exe', []);
try {
  let w: any;
  for (let i = 0; i < 40 && !w; i++) { await nap(150); w = ((await c.call('list_windows', {})).data.windows as any[]).find(x => x.pid === pid && x.is_on_screen); }
  const W = { pid: w.pid, window_id: w.window_id };
  const row = async () => { const s = (await c.call('get_window_state', { ...W, include_screenshot: false, tree_format: 'elements' })).data; return s.elements.find((x: any) => String(x.automation_id) === '104') ?? s.observations?.find((x: any) => String(x.automation_id) === '104'); };
  console.log('row', JSON.stringify(await row()));
  const h = Number(GetDlgItem(w.window_id, 104)), name = Buffer.alloc(200), n = GetClassNameW(h, name, 99);
  console.log('control', h !== 0, name.toString('utf16le', 0, n * 2), 'style', Number(style(h, -16)).toString(16));
  const see = async (l: string, job: () => Promise<any>) => { const t = performance.now(), r = await job(), ms = Math.round(performance.now() - t); await nap(150); console.log(`${l} [${ms} ms] value now ${JSON.stringify((await row()).value)} | ${r === undefined ? '' : (r.isError ? 'ERROR ' : '') + String(r.text).slice(0, 330) + ' ' + JSON.stringify({ verify: r.data?.verify, effect: r.data?.effect, path: r.data?.path })}`); return r; };
  const tok = async () => ({ ...W, element_token: (await row()).element_token });
  if (process.argv[3] === 'engine') {
    const e = new CuaEngine(async () => d, () => null), id = w.window_id, field = { name: 'Characters to copy :' }; await e.start();
    const see = async (l: string, steps: any[]) => { const t = performance.now(), r = await e.act(id, steps), ms = Math.round(performance.now() - t); console.log(`${l} [${ms} ms] ${r.steps.map(x => x.outcome + (x.note ? ` (${x.note})` : '')).join(', ')}${r.reason ? ` | ${r.reason}` : ''} | ${JSON.stringify(r.changes.split('\n').filter(x => x.startsWith('~')).join(' '))}`); };
    const ref = async () => /\[(\d+)\] Edit "Characters/.exec((await e.look(id, { mode: 'tree' })).tree!)![1], snap = async () => { const s = (await c.call('get_window_state', { ...W, include_screenshot: false })).data; return s.snapshot_id; };
    await see('type by name, empty field', [{ do: 'type', on: field, text: 'abc' }]);
    await see('type by name, filled field', [{ do: 'type', on: field, text: 'ľšč ' }]);
    const tree = (await e.look(id, { mode: 'tree' })).tree!; console.log(tree.split('\n')[0]);
    const sn = /s[0-9a-f]{8}/.exec(tree)?.[0]; await ref();
    if (sn) await see('type by ref', [{ do: 'type', on: { ref: `${sn}:0` }, text: 'ref' }]); else console.log('no snapshot id in the tree');
    await see('click, then type without a target', [{ do: 'click', on: field }, { do: 'type', text: 'klik' }]);
    await see('set', [{ do: 'set', on: field, value: 'nové' }]);
    await see('set, then type', [{ do: 'set', on: field, value: 'jedna' }, { do: 'type', on: field, text: ' dva' }]);
    await see('set, then type without a target', [{ do: 'set', on: field, value: 'päť' }, { do: 'type', text: '5' }]);
    await see('type with a check', [{ do: 'type', on: field, text: ' tri', expect: { enabled: 'Copy' } }]);
    console.log('value', JSON.stringify((await row()).value));
    await see('click Close, then a key', [{ do: 'click', on: { name: 'Close', role: 'Button' } }, { do: 'key', keys: ['a'] }]);
  } else if (process.argv[3] === 'click') {
    const info = user32.func('bool __stdcall GetGUIThreadInfo(uint32_t t, _Inout_ void *p)'), thread = user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t h, intptr_t p)');
    const focus = () => { const b = Buffer.alloc(72); b.writeUInt32LE(72, 0); const ok = info(thread(w.window_id, 0), b), f = Number(b.readBigInt64LE(16)); return `${ok} active ${Number(b.readBigInt64LE(8)) === w.window_id} focus ${f === 0 ? 'none' : f === h ? 'the field' : 'another control ' + f}`; };
    const md = (await c.call('get_window_state', { ...W, include_screenshot: false })).data;
    console.log(String(md.tree_markdown).split('\n').filter((l: string) => / Edit |id=104/.test(l)).join('\n'), '| header', String(md.tree_markdown).split('\n')[0]);
    console.log('focus before', focus());
    const step = async (steps: any[]) => { const r = await c.call('run_steps', { ...W, delivery_mode: 'background', steps, observe: { ...W, since: 'latest' } }); return { ...r, text: JSON.stringify(r.data.steps) + ' DIFF ' + JSON.stringify(r.data.observation?.state?.tree_diff) }; };
    await see('click', async () => step([{ click: { ...await tok() } }])); console.log('focus', focus());
    await see('type without a target', async () => step([{ type_text: { text: 'abc', literal: true, ...W } }])); console.log('focus', focus());
    const out = Buffer.alloc(8), text = Buffer.alloc(400);
    const get = user32.func('intptr_t __stdcall SendMessageTimeoutW(intptr_t h, uint32_t m, intptr_t w, _Out_ void *l, uint32_t flags, uint32_t ms, _Out_ void *result)');
    send(h, 0xC2, 1, 'ghí', 2, 1000, out); console.log('WM_GETTEXT', Number(get(h, 0xD, 199, text, 2, 1000, out)), JSON.stringify(text.toString('utf16le', 0, Number(out.readBigInt64LE(0)) * 2)));
    await see('click Close', async () => step([{ click: { name: 'Close', role: 'Button', ...W } }]));
  } else {
  await see('type_text', async () => c.call('type_text', { ...await tok(), text: 'abc', literal: true }));
  await see('set_value', async () => c.call('set_value', { ...await tok(), value: 'xy' }));
  await see('set_value again', async () => c.call('set_value', { ...await tok(), value: 'xyz' }));
  await see('type_text into a filled field', async () => c.call('type_text', { ...await tok(), text: 'abc', literal: true }));
  await see('WM_CHAR posted by us', async () => { for (const ch of 'def') post(h, 0x102, ch.charCodeAt(0), 1); });
  const md = async (steps: any[]) => c.call('run_steps', { ...W, delivery_mode: 'background', steps, observe: { ...W } });
  const r = await md([{ set_value: { ...await tok(), value: 'ľšč ť' } }]);
  console.log('batch', JSON.stringify(r.data.steps), JSON.stringify(r.data.observation?.state?.tree_diff ?? r.data.observation?.state?.tree_markdown?.slice(0, 200)));
  await see('EM_REPLACESEL by us', async () => { const out = Buffer.alloc(8); console.log('   sent', Number(send(h, 0xC2, 1, 'ghí', 2, 1000, out))); });
  }
  console.log('foreground', front() === was ? 'unchanged' : 'CHANGED');
} catch (x) { console.log('FAILED', x); }
finally { if (pid) try { process.kill(pid); } catch {} c.close(); await d.kill(); process.exit(0); }
