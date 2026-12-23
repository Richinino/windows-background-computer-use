// "Open program X" by name. `node names.ts DRIVER_EXE lookup|calc|map|refuse|front`. Prints counts and times, and names only of programs that belong to Windows.
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CuaEngine } from '../../../src/engine/cua.ts';
import { startDriver } from '../../../src/engine/driver.ts';
import { planStartApp } from '../../../src/engine/launch.ts';
import { startInstalled, windowsSystem, type System } from '../../../src/engine/start.ts';
import { giveBack } from '../../../src/service/foreground.ts';
import { createWinApi } from '../../../src/win/index.ts';
const part = process.argv[3] ?? 'lookup', nap = (ms: number) => new Promise(r => setTimeout(r, ms));
const timed = async <T>(label: string, job: () => Promise<T>): Promise<T | undefined> => {
  const t = performance.now(), say = (s: string) => console.log(`${label} [${Math.round(performance.now() - t)} ms] ${s}`);
  try { const v = await job(); say(Array.isArray(v) ? `${v.length} entries` : JSON.stringify(v)); return v; }
  catch (x) { say(`REFUSED ${(x as any).code}: ${(x as Error).message}${(x as any).names ? ` | names: ${(x as any).names.length}` : ''}`); if (label.startsWith('shown')) console.log('   ', (x as any).names); return undefined; }
};
if (part === 'lookup') {
  const apps = (await timed('first', () => windowsSystem.apps()))!;
  await timed('again', () => windowsSystem.apps());
  await nap(10_500);
  await timed('read anew', () => windowsSystem.apps(true));
  const kinds = { store: 0, file: 0, unknown: 0 }, plans = { opens: 0, refused: 0 };
  for (const a of apps) { kinds[a.id.includes('!') && !a.target ? 'store' : a.target ? 'file' : 'unknown']++; plans[typeof planStartApp({ app: a.name }, [a]) === 'object' && 'argv' in (planStartApp({ app: a.name }, [a]) as object) ? 'opens' : 'refused']++; }
  const why: Record<string, number> = {};
  for (const a of apps) { const p = planStartApp({ app: a.name }, [a]); if (typeof p === 'string') { const t = a.target ?? a.id, k = /shortcut to an address/.test(p) ? 'address' : /uninstall/i.test(a.name) ? 'uninstaller' : a.target && !/\.exe$/i.test(t) ? `ending ${/\.\w+$/.exec(t)?.[0] ?? 'none'}` : `runs: ${/^c:\\windows\\/i.test(t) ? t.split('\\').at(-1) : 'a program of his'}`; why[k] = (why[k] ?? 0) + 1; } }
  console.log(why);
  const same = apps.length - new Set(apps.map(a => a.name.toLowerCase())).size;
  console.log(kinds, plans, 'names used more than once', same, 'marked as downloaded', apps.filter(a => a.target && /^[a-z]:/i.test(a.target) && windowsSystem.marked(a.target)).length);
  process.exit(0);
}
const user32 = createRequire(import.meta.url)('koffi').load('user32.dll'), kernel = createRequire(import.meta.url)('koffi').load('kernel32.dll');
const front = user32.func('intptr_t __stdcall GetForegroundWindow()'), post = user32.func('bool __stdcall PostMessageW(intptr_t h, uint32_t m, intptr_t w, intptr_t l)');
const idle = user32.func('bool __stdcall GetLastInputInfo(_Inout_ void *p)'), ticks = kernel.func('uint32_t __stdcall GetTickCount()');
const quiet = () => { const b = Buffer.alloc(8); b.writeUInt32LE(8, 0); idle(b); return ((ticks() - b.readUInt32LE(4)) >>> 0) > 15_000; };
for (let i = 0; !quiet(); i++) { if (i > 3) { console.log('he is working, nothing opened'); process.exit(0); } await nap(1000); }
// A program that only looks as if it were in the Start menu: nothing of his Windows is changed.
const dir = fileURLToPath(new URL('../../../stiahnute', import.meta.url)), copy = `${dir}\\cuznak.exe`;
mkdirSync(dir, { recursive: true }); copyFileSync('C:\\Windows\\System32\\charmap.exe', copy); writeFileSync(`${copy}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n');
const system: System = { ...windowsSystem, apps: async fresh => [...await windowsSystem.apps(fresh), { name: 'Cuznak', id: copy, target: copy }] };
// Own pipe, pid file and port: the app may be running at the same time with its own driver.
const own = ['serve', '--no-overlay', '--socket', '\\\\.\\pipe\\cu-engine-test', '--pid-file', `${dir}\\driver.pid`];
const e = new CuaEngine(() => startDriver({ path: process.argv[2]!, args: own, log: () => {} }), startInstalled, l => { if (!l.startsWith('driver')) console.log('LOG', l.slice(0, 120)); }, undefined, system);
try {
  await e.start();
  const names = part === 'calc' ? ['Kalkulačka', 'kalkulacka', 'Calculator'] : part === 'front' ? ['Kalkulačka', 'Kalkulačka', 'Character Map'] : part === 'map' ? ['Mapa znakov', 'mapa znakov', 'Character Map', 'charmap'] : [];
  const titles = ['Calculator', 'Character Map'];
  const win = part === 'front' ? createWinApi({ log: l => console.log('LOG', l) }) : undefined;
  if (win) { win.msSinceUserInput(); await nap(500); console.log('last input', Math.round(win.msSinceUserInput()), 'ms ago'); }
  if (names.length && (await e.windows()).some(w => titles.includes(w.title))) { console.log('one was open already, nothing opened'); }
  else for (const n of names) {
    const was = front(), began = performance.now(), w = await timed(n, () => e.open({ app: n }));
    if (win && w) await timed('   giveBack', () => giveBack(win, Number(was), w.windowId, began)); else await nap(600);
    const now = front();
    console.log(`   ${titles.includes(w?.title ?? '') ? 'right window' : 'WRONG WINDOW'}, foreground ${now === was ? 'unchanged' : w && Number(now) === w.windowId ? 'CHANGED to the opened window' : 'CHANGED to another window'}`);
    if (w && titles.includes(w.title)) { post(w.windowId, 0x10, 0, 0); for (let i = 0; i < 20 && (await e.windows()).some(x => x.windowId === w.windowId); i++) await nap(150); console.log('   closed:', !(await e.windows()).some(x => x.windowId === w.windowId)); }
  }
  if (part === 'refuse') {
    await timed('shown: sticky', () => e.open({ app: 'sticky' }));
    await timed('shown: calculater', () => e.open({ app: 'calculater' }));
    await timed('micro', () => e.open({ app: 'micro' }));
    await timed('none', () => e.open({ app: 'xyzzyq' }));
    for (const t of [{ app: copy }, { path: copy }, { app: 'cuznak' }, { app: 'Cuznak.exe' }]) await timed(`downloaded ${Object.keys(t)[0]} ${Object.values(t)[0]!.split('\\').at(-1)}`, () => e.open(t));
    console.log('windows of the copy', (await e.windows()).filter(w => w.app.toLowerCase() === 'cuznak.exe').length);
  }
} catch (x) { console.log("FAILED", x); } finally { await e.stop(); process.exit(0); }
