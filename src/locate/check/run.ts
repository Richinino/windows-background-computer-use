// Laptop check of src/locate in windows it opens itself, behind the others. No mouse, no keyboard, no titles of other windows.
//   node src/locate/check/run.ts classic | samsung | edge | electron PATH_TO_ELECTRON [--many 6000] [--keep-front]
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import type { Rect } from '../../contract.ts';
import { startProgram } from '../../engine/start.ts';
import { createWinApi } from '../../win/index.ts';
import { native } from '../../win/native.ts';
import { createTextLocator } from '../index.ts';

const kind = process.argv[2] ?? '', here = import.meta.dirname, many = Number(process.argv[process.argv.indexOf('--many') + 1]) || 0;
const n = native(), win = createWinApi();
const user32 = n.koffi.load('user32.dll');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr_t h, intptr_t after, int x, int y, int w, int h2, uint32_t flags)');
const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32_t a, uint32_t b, bool on)');
const GetCurrentThreadId = n.koffi.load('kernel32.dll').func('uint32_t __stdcall GetCurrentThreadId()');
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const until = async (ms: number, test: () => unknown) => { for (const s = performance.now(); performance.now() - s < ms; await sleep(20)) if (test()) return true; return !!test(); };
const say = (what: string, o: object = {}) => console.log(JSON.stringify({ what, ...o }));
const logs: string[] = [];
const locate = createTextLocator(win, { log: l => logs.push(l) });
setTimeout(() => { say('time is up'); process.exit(9); }, 100_000).unref();
process.once('exit', () => locate.dispose());

// ---- the user keeps the foreground ----
const first = win.foreground();
let ours = 0; const mine = new Set<number>(); const taken: number[] = [];
const T0 = performance.now();
const pidOf = (h: number) => { const p = [0]; n.GetWindowThreadProcessId(h, p); return p[0]!; };
let last = first, failed = 0;
/** Only the program in front may hand the foreground on, so we join the thread of our own window for a moment. No input is sent. */
function giveBack(f: number) {
  const me = GetCurrentThreadId() as number, it = n.GetWindowThreadProcessId(f, [0]) as number;
  const joined = AttachThreadInput(me, it, true), answer = n.SetForegroundWindow(last); AttachThreadInput(me, it, false);
  if (failed % 10 === 0) say('giving back', { known: last !== null, joined, answer: Boolean(answer), ourMainWindow: f === ours, frontIsMinimised: Boolean(last && n.IsIconic(last)), stillThere: Boolean(last && n.IsWindow(last)) });
}
let stopRun: () => void = () => process.exit(4);
setInterval(() => {
  const f = win.foreground();
  if (f === last) { failed = 0; return; }
  if (f === null || (f !== ours && !mine.has(pidOf(f)))) { last = f; return; }
  if (failed === 0) taken.push(Math.round(performance.now() - T0));
  if (last) giveBack(f);
  if (++failed > 25) { say('the foreground cannot be given back, stopping'); stopRun(); }
}, 8).unref();

if (!await until(60_000, () => win.msSinceUserInput() > 15_000)) { say('the user is busy, not opening a window now'); process.exit(2); }

const near = (got: Rect[], want: Rect[]) => ({
  lines: `${got.length}/${want.length}`,
  offPx: got.length === want.length ? got.map((g, i) => { const w = want[i]!; return [g.x - w.x, g.y - w.y, g.x + g.width - w.x - w.width, g.y + g.height - w.y - w.height].map(Math.round); }) : { got, want },
});
const timed = async <T>(f: () => Promise<T>) => { const s = performance.now(); const value = await f(); return { value, ms: Math.round(performance.now() - s) }; };
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1]!;
const front = () => ({ covered: covered(), foregroundTaken: taken.length });
function covered(): boolean {
  const list = win.windows(), w = list.find(x => x.windowId === ours); if (!w) return false;
  const p = { x: w.bounds.x + (w.bounds.width >> 1), y: w.bounds.y + (w.bounds.height >> 1) };
  return n.GetAncestor(n.WindowFromPoint(p), 2) !== ours;
}
const toBack = () => { if (!process.argv.includes('--keep-front')) SetWindowPos(ours, 1, 0, 0, 0, 0, 0x1 | 0x2 | 0x10); };

if (kind === 'classic') await classic(); else await page();
await sleep(200);
say('end', { foregroundTakenAtMs: taken, log: logs });
process.exit(0);

async function classic() {
  const title = `cu locate ${process.pid}`;
  const c = spawn('powershell.exe', ['-NoProfile', '-STA', '-InputFormat', 'None', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'window.ps1'), '-Title', title], { stdio: ['pipe', 'pipe', 'inherit'] });
  mine.add(c.pid!);
  let buffer = ''; c.stdout.on('data', d => { buffer += String(d); });
  const lineOf = async (cmd: string, arg = '') => { buffer = ''; if (cmd) c.stdin.write(`${cmd} ${Buffer.from(arg).toString('base64')}\n`); await until(8000, () => buffer.includes('\n')); return buffer.trim(); };
  await lineOf('');
  ours = win.windows().find(w => w.title === title)?.windowId ?? 0;
  toBack();
  const one = 'Táto veta sa zmestí.', two = 'Dlhá veta v klasickom poli, ktorá sa nezmestí do jedného riadku a preto pokračuje na druhom.';
  await lineOf('set', `Začiatok textu. ${one} ${two} Koniec.\r\n${Array.from({ length: 30 }, (_, i) => `Riadok ${i}.`).join('\r\n')}\r\nÚplne dole.`);
  say('first search with helper start', { ms: (await timed(() => locate.find(ours, one))).ms });
  for (const [name, text] of [['one line', one], ['two lines', two]] as const) {
    const want = (await lineOf('where', text)).split(' ').slice(1).map(b => { const [x, y, width, height] = b.split(',').map(Number) as [number, number, number, number]; return { x, y, width, height }; });
    const ms: number[] = []; let got: Rect[] = [];
    for (let i = 0; i < 7; i++) { const r = await timed(() => locate.find(ours, text)); ms.push(r.ms); got = r.value; }
    say(name, { ...near(got, want), medianMs: median(ms), maxMs: Math.max(...ms) });
  }
  say('scrolled away', { found: (await locate.find(ours, 'Úplne dole.')).length });
  say('missing', await timed(() => locate.find(ours, 'toto tu nie je')));
  say('button by name', await timed(() => locate.find(ours, 'Potvrdiť objednávku')));
  for (const [name, text] of [['select one line', one], ['select two lines', two], ['select scrolled away', 'Úplne dole.']] as const) {
    const r = await timed(() => locate.select(ours, text));
    say(name, { outcome: r.value, ms: r.ms, box: await lineOf('state'), ...front() });
  }
  c.stdin.end(); await Promise.race([once(c, 'exit'), sleep(3000)]); c.kill();
}

type State = { why: string; selection: string; field: string | null; active: string; focused: boolean; scroll: number };
async function page() {
  let truth: { truth: { name: string; text: string; nth?: number; rects: number[][] }[]; dpr: number } | undefined; const states: State[] = [];
  const server = createServer((q, a) => {
    if (q.method !== 'POST') { a.setHeader('content-type', 'text/html; charset=utf-8'); a.end(q.url === '/favicon.ico' ? '' : readFileSync(join(here, 'page.html'))); return; }
    let body = ''; q.on('data', d => { body += String(d); }); q.on('end', () => { a.end(); const o = JSON.parse(body); if (o.truth) truth = o; else states.push(o); });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/?n=${many}`;
  const profile = resolve(here, `../../../prof-${kind}-${Date.now()}`); mkdirSync(profile);
  const before = new Set(win.windows().map(w => w.windowId));
  const pid = kind === 'electron' ? startProgram(process.argv[3]!, [join(here, 'electron.cjs'), profile, url])
    : startProgram(kind === 'edge' ? 'msedge.exe' : 'samsunginternet.exe', [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--window-size=1000,800', '--window-position=60,60', '--new-window', url]);
  if (!pid) { say('program not found'); process.exit(3); }
  mine.add(pid);
  const kill = () => { try { execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ } };
  stopRun = () => { kill(); try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { say('profile left behind'); } process.exit(4); };
  try {
    const opened = await until(25_000, () => { const w = win.windows().find(x => !before.has(x.windowId) && x.pid === pid && x.title.includes('CU locate')); if (w) ours = w.windowId; return ours; });
    if (!opened) { say('no window'); return; }
    toBack();
    say('window open', { afterMs: Math.round(performance.now() - T0), ...front() });
    await sleep(3000);
    say('3 s without any search', { afterMs: Math.round(performance.now() - T0), ...front() });
    toBack();
    const probe = process.argv.indexOf('--probe'); // a script of one's own, given the window
    if (probe > 0) { console.log(execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', process.argv[probe + 1]!, String(ours)], { encoding: 'utf8', timeout: 20_000 })); return; }
    const start = await timed(() => locate.find(ours, 'Táto veta sa celá zmestí do riadku.'));
    say('first search with helper start and wake-up', { ms: start.ms, found: start.value.length });
    await until(6000, () => truth);
    if (!truth) { say('the page never reported'); return; }
    let view: Rect = { x: 0, y: 0, width: 0, height: 0 };
    n.enumChildWindows(ours, h => {
      const c = Buffer.alloc(128), r = Buffer.alloc(16);
      if (c.toString('utf16le', 0, 2 * n.GetClassNameW(h, c, 64)) !== 'Chrome_RenderWidgetHostHWND' || !n.IsWindowVisible(h)) return true;
      n.GetWindowRect(h, r); const [x, y, r2, b] = [0, 4, 8, 12].map(i => r.readInt32LE(i)) as [number, number, number, number];
      if (r2 - x > view.width) view = { x, y, width: r2 - x, height: b - y }; return true;
    });
    say('page area', { view, dpr: truth.dpr });
    for (const q of truth.truth) {
      const want: Rect[] = [];
      for (const [l, t, r, b] of q.rects.map(x => x.map(v => v * truth!.dpr)) as [number, number, number, number][]) {
        const p = want.at(-1);
        if (p && Math.min(p.y + p.height, view.y + b) - Math.max(p.y, view.y + t) > (b - t) / 2) { const y = Math.min(p.y, view.y + t), x2 = Math.max(p.x + p.width, view.x + r), y2 = Math.max(p.y + p.height, view.y + b); p.x = Math.min(p.x, view.x + l); p.width = x2 - p.x; p.y = y; p.height = y2 - y; }
        else want.push({ x: view.x + l, y: view.y + t, width: r - l, height: b - t });
      }
      const text = q.text.replace(/\u00a0/g, ' ').replace(/\u00ad/g, ''), ms: number[] = []; let got: Rect[] = [];
      for (let i = 0; i < 7; i++) { const r = await timed(() => locate.find(ours, text, q.nth)); ms.push(r.ms); got = r.value; }
      say(q.name, { ...near(got, want), medianMs: median(ms), maxMs: Math.max(...ms) });
    }
    for (const [name, text] of [['scrolled away', 'Veta odrolovaná ďaleko dole.'], ['hidden in a scroll box', 'Schované dole v rámčeku.'], ['visible in a scroll box', 'Hore v posuvnom rámčeku.'], ['missing', 'toto na stránke nie je'], ['button by name', 'Uložiť zmeny natrvalo'], ['input field', 'vstupnom poli'], ['text area', 'Riadok v textovom poli.'], ['password', 'tajneheslo'], ['window title and tab', 'CU locate test'], ['address bar', '127.0.0.1']] as const) {
      const r = await timed(() => locate.find(ours, text)); say(name, { rects: r.value, ms: r.ms });
    }
    for (const [name, text] of [['select one sentence', 'Táto veta sa celá zmestí do riadku.'], ['select bold and link', 'Veta s tučným slovom a odkazom vnútri patrí dokopy.'], ['select in input', 'vstupnom poli'], ['select in text area', 'v textovom poli'], ['select scrolled away', 'Veta odrolovaná ďaleko dole.']] as const) {
      states.length = 0;
      const r = await timed(() => locate.select(ours, text)); await sleep(400);
      const s = states.at(-1);
      say(name, { outcome: r.value, ms: r.ms, page: s && { selection: s.selection, field: s.field, active: s.active, pageHasFocus: s.focused, scroll: s.scroll }, events: states.map(x => x.why).join(','), ...front() });
    }
  } finally {
    kill();
    server.close(); server.closeAllConnections(); await sleep(800);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); say('profile removed'); } catch (e) { say('profile left behind', { error: String(e) }); }
  }
}
