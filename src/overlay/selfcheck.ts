// Shows the overlay on the real screen for under a minute and checks it without touching mouse, keyboard or other windows.
//   electron selfcheck.ts OUT_DIR shapes|ask|large|voice|work     prints one JSON line per fact, saves pictures of our own windows only
import { app, BrowserWindow, powerMonitor, screen } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Point, PointRequest, Rect, TextLocator, WinApi } from '../contract.ts';
import { ElectronStage } from './electron.ts';
import { targetAt } from './follow.ts';
import { markerOpacity } from './color.ts';
import { centre, contains } from './geometry.ts';
import { createOverlay } from './index.ts';

const script = process.argv.findIndex(a => /selfcheck\.ts$/.test(a)), args = process.argv.slice(script + 1);
const out = args[0]!, scene = args[1] ?? 'shapes';
const say = (fact: string, value: unknown) => console.log(JSON.stringify({ fact, value }));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
/** A window that was just shown or hidden sometimes has no picture for a moment. */
const picture = async (w: BrowserWindow, tries = 4): Promise<Electron.NativeImage> => {
  try { return await w.webContents.capturePage(); } catch (e) { if (tries <= 1) throw e; await sleep(150); return picture(w, tries - 1); }
};
const hwnd = (w: BrowserWindow) => { const b = w.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE()) : b.readUInt32LE(); };

async function shoot(name: string): Promise<void> {
  if (args.includes('--no-pictures')) return;
  const list: { file: string; bounds: Rect }[] = [];
  for (const [i, w] of BrowserWindow.getAllWindows().entries()) {
    if (!w.isVisible()) continue;
    const file = `${name}-${i}.png`;
    writeFileSync(join(out, file), (await picture(w)).toPNG());
    list.push({ file, bounds: w.getBounds() });
  }
  writeFileSync(join(out, `${name}.json`), JSON.stringify(list));
}

/** What Windows itself says about our windows. Other windows are only compared by number, never read. */
function native(probe?: Point, click = false): Promise<unknown> {
  if (process.platform !== 'win32') return Promise.resolve('only on Windows');
  const ids = BrowserWindow.getAllWindows().filter(w => w.isVisible()).map(hwnd);
  const ps = `
$ErrorActionPreference='Stop'
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class U {
  public struct R { public int L,T,Rt,B; } public struct P { public int X,Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr h, ref P p);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
}
'@
[void][U]::SetProcessDpiAwarenessContext([IntPtr](-4))
$ids=@(${ids.join(',')})
$w=foreach($i in $ids){ $h=[IntPtr]$i; $r=New-Object U+R; $a=0; [void][U]::GetWindowRect($h,[ref]$r); [void][U]::GetWindowDisplayAffinity($h,[ref]$a)
 $e=[U]::GetWindowLong($h,-20); [pscustomobject]@{ rect=@($r.L,$r.T,($r.Rt-$r.L),($r.B-$r.T)); hiddenFromCapture=($a -eq 0x11); clickThrough=(($e -band 0x20) -ne 0); noActivate=(($e -band 0x8000000) -ne 0); toolWindow=(($e -band 0x80) -ne 0); mouseActivate=[int][U]::SendMessage($h,0x21,$h,[IntPtr](1 -bor (0x201 -shl 16))) } }
$p=New-Object U+P; $p.X=${Math.round(probe?.x ?? -1)}; $p.Y=${Math.round(probe?.y ?? -1)}
$fg=[int64][U]::GetForegroundWindow(); $hit=[U]::WindowFromPoint($p); $root=[U]::GetAncestor($hit,2); $ours=$ids -contains [int64]$root
$o=[ordered]@{ windows=@($w); foregroundIsOurs=($ids -contains $fg); foreground=$fg; pointHitsUs=$ours }
if($ours){ $o.hitIsChild=($hit -ne $root); $o.hitMouseActivate=[int][U]::SendMessage($hit,0x21,$root,[IntPtr](1 -bor (0x201 -shl 16)))
 if(${click ? '$true' : '$false'}){ [void][U]::ScreenToClient($hit,[ref]$p); $l=[IntPtr](($p.Y -shl 16) -bor $p.X)
  [void][U]::PostMessage($hit,0x200,[IntPtr]0,$l); [void][U]::PostMessage($hit,0x201,[IntPtr]1,$l); Start-Sleep -Milliseconds 60; [void][U]::PostMessage($hit,0x202,[IntPtr]0,$l); Start-Sleep -Milliseconds 200
  $o.foregroundSameAfterClick=($fg -eq [int64][U]::GetForegroundWindow()) } }
[pscustomobject]$o | ConvertTo-Json -Depth 5 -Compress`;
  return new Promise(done => execFile('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { timeout: 15_000 },
    (e, stdout) => { try { done(JSON.parse(stdout)); } catch { done(`failed: ${e?.message.slice(0, 200)}`); } }));
}

const inSight = () => BrowserWindow.getAllWindows().filter(w => w.isVisible()).length;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;

/** Physical pixels, like the contract. */
const physical = (r: Rect): Rect => {
  const k = screen.getDisplayMatching(r).scaleFactor;
  return process.platform === 'win32' ? screen.dipToScreenRect(null, r) : { x: r.x * k, y: r.y * k, width: r.width * k, height: r.height * k };
};
const MARKER = args.find(a => /^#[0-9a-f]{6}$/.test(a)) ?? '#ffd400';
const SENTENCE = 'Toto je skúšobná veta, ktorú podčiarknem.';
const PARAGRAPH = 'Tento dlhší text sa zalomí na niekoľko riadkov. Každý riadok má dostať vlastnú čiaru a ukazovateľ má skončiť za posledným slovom, ktorým je koniec.';
/** Said in the window before anything happens, so that he knows it is a test and not his computer running away. */
const NOTE = {
  start: 'Test ukazovania od Clauda. Toto okno sa samo zavrie.',
  type: 'Test: v druhom okne sa samo kliká a píše, kresba má zostať',
  slide: 'Test: okno sa teraz samo posunie', cover: 'Test: okno teraz na chvíľu zakryje iné okno', uncover: 'Test: okno sa odkrylo', minimise: 'Test: okno sa teraz samo skryje na lištu a vráti sa',
  restore: 'Test: okno sa vrátilo', lines: 'Test: teraz podčiarknem každý riadok', mark: 'Test: teraz ten istý text zvýrazním', fly: 'Test: ukazovateľ teraz párkrát preletí po obrazovke', close: 'Test skončil, okno sa zavrie',
} as const;

/** Second process: a window to draw on that belongs to somebody else. Never takes the focus. */
async function target(): Promise<void> {
  const o = { width: 640, height: 330, show: false, alwaysOnTop: true, autoHideMenuBar: true };
  const dark = args.includes('--dark');
  const page = (body: string) => `data:text/html;charset=utf-8,${encodeURIComponent(`<title>Test Clauda</title><body style="margin:0;${dark ? 'background:#1e1e1e;color:#e0e0e0;' : ''}font:19px/29px Segoe UI;padding:14px 26px"><div id=n style="height:44px;font-weight:600;color:${dark ? '#ff8ac4' : '#a4005a'}"></div>${body}`)}`;
  // An ordinary window, because one without a taskbar button is minimised in another way. It is only ever shown inactive.
  const doc = new BrowserWindow({ ...o, x: 40, y: 120 }), cover = new BrowserWindow({ ...o, focusable: false, x: 60, y: 140 }), other = new BrowserWindow({ ...o, focusable: false, height: 150, x: 200, y: 500 });
  await Promise.all([doc.loadURL(page(`<p id=a style="margin:36px 0 70px">${SENTENCE}</p><p id=b style="margin:0">${PARAGRAPH}</p>`)), cover.loadURL(page('Test Clauda: toto okno na chvíľu zakrylo druhé a hneď zmizne.')), other.loadURL(page('Test Clauda: tu sa samo píše. <input id=t style="font:inherit">'))]);
  const note = (t: string) => doc.webContents.executeJavaScript(`document.getElementById('n').textContent = ${JSON.stringify(t)}`);
  /** Real places of the text, one rectangle per line, in physical pixels. */
  const measure = async (id: string): Promise<Rect[]> => {
    const rects = await doc.webContents.executeJavaScript(`(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('${id}')); return [...r.getClientRects()].map(q => ({ x: q.x, y: q.y, width: q.width, height: q.height })); })()`) as Rect[];
    const c = doc.getContentBounds(), k = screen.getDisplayMatching(c).scaleFactor, at = physical(c);
    return rects.map(q => ({ x: at.x + q.x * k, y: at.y + q.y * k, width: q.width * k, height: q.height * k }));
  };
  /** First and last pixel of the letters themselves, from a picture of this window. */
  const ink = async (texts: Rect[]): Promise<[number, number][]> => {
    const at = physical(doc.getContentBounds()), img = await picture(doc), { width, height } = img.getSize(), px = img.toBitmap();
    return texts.map(t => {
      let from = Infinity, to = -Infinity;
      for (let y = Math.ceil(t.y - at.y); y < Math.min(height, t.y + t.height - at.y); y++) for (let x = 0; x < width; x++) {
        if (Math.abs(px[(y * width + x) * 4 + 1]! - px[1]!) > 60) { from = Math.min(from, at.x + x); to = Math.max(to, at.x + x + 1); }
      }
      return [from, to];
    });
  };
  const report = async (typed = '') => {
    if (doc.isDestroyed()) return { sentence: [], paragraph: [], ink: [], typed };
    const sentence = await measure('a'), paragraph = await measure('b');
    return { sentence, paragraph, ink: doc.isMinimized() ? [] : await ink([...sentence, ...paragraph]), typed };
  };
  await note(NOTE.start); doc.showInactive(); await sleep(300);
  process.on('disconnect', () => app.exit(0));
  process.on('message', async (m: keyof typeof NOTE) => {
    await note(NOTE[m]);
    let typed = '';
    if (m === 'type') {
      other.showInactive(); await sleep(1200);
      const c = other.webContents, field: Point = await c.executeJavaScript(`(r => ({ x: Math.round(r.x + 40), y: Math.round(r.y + r.height / 2) }))(document.getElementById('t').getBoundingClientRect())`);
      // Events go straight into our own page; his mouse and keyboard are not involved.
      for (const type of ['mouseDown', 'mouseUp'] as const) c.sendInputEvent({ type, ...field, button: 'left', clickCount: 1 });
      for (const keyCode of 'pracujem dalej') { c.sendInputEvent({ type: 'char', keyCode }); await sleep(60); }
      await sleep(200); typed = await c.executeJavaScript(`document.getElementById('t').value`);
    }
    if (m === 'slide') { other.hide(); await sleep(1800); for (let i = 1; i <= 40; i++) { doc.setPosition(40 + i * 4, 120 + i); await sleep(25); } }
    if (m === 'cover') { await sleep(1500); const b = doc.getBounds(); cover.setPosition(b.x + 20, b.y + 20); cover.showInactive(); cover.moveTop(); }
    if (m === 'uncover') cover.hide();
    if (m === 'minimise') { await sleep(1500); doc.minimize(); }
    // SW_SHOWNOACTIVATE. Electron's own restore() would take the foreground, and showInactive() leaves it minimised.
    if (m === 'restore' && process.platform !== 'win32') doc.showInactive();
    else if (m === 'restore') createRequire(import.meta.url)('koffi').load('user32.dll').func('bool __stdcall ShowWindow(intptr_t h, int how)')(hwnd(doc), 4);
    if (m === 'mark' && !args.includes('--no-pictures')) writeFileSync(join(out, 'page.json'), JSON.stringify(doc.getContentBounds())), writeFileSync(join(out, 'page.png'), (await picture(doc)).toPNG());
    if (m === 'close') { await sleep(800); doc.destroy(); }
    await sleep(500);
    process.send?.(await report(typed));
  });
  process.send?.(await report());
}

/** What was really drawn for each line of a text, in physical pixels, read from the pictures of our own windows: first and last pixel
 *  in the full colour below the line (underline) or in the see-through colour over it (highlight). At most 3 px off is right. */
async function compare(text: Rect[], letters: [number, number][], shape: 'underline' | 'highlight', color: string) {
  const want = [5, 3, 1].map(i => parseInt(color.slice(i, i + 2), 16)), alpha = shape === 'underline' ? 1 : markerOpacity(color);
  const ends = text.map(() => [Infinity, -Infinity]);
  await sleep(400); // the page may paint its last frame a moment after point() ends
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isVisible() || !w.webContents.getURL().includes('#draw')) continue;
    const img = await picture(w), { width, height } = img.getSize(), px = img.toBitmap(), at = physical(w.getBounds());
    text.forEach((t, n) => {
      const [top, bottom] = shape === 'underline' ? [t.y + t.height, t.y + t.height + 14] : [t.y + t.height * 0.3, t.y + t.height * 0.7];
      for (let y = Math.max(0, Math.round(top - at.y)); y < Math.min(height, bottom - at.y); y++) for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4; // BGRA, already multiplied by the opacity
        if (Math.abs(px[i + 3]! - alpha * 255) < 12 && want.every((v, c) => Math.abs(px[i + c]! - v * alpha) < 40)) { ends[n]![0] = Math.min(ends[n]![0]!, at.x + x); ends[n]![1] = Math.max(ends[n]![1]!, at.x + x + 1); }
      }
    });
  }
  const lines = text.map((t, n) => ({ text: [t.x, t.x + t.width].map(Math.round), letters: letters[n], drawn: ends[n]!, off: [ends[n]![0]! - t.x, ends[n]![1]! - t.x - t.width].map(Math.round) }));
  return { ok: text.length > 0 && lines.every(l => l.off.every(x => Math.abs(x) <= 3) && !!l.letters && l.drawn[0]! <= l.letters[0] + 1 && l.drawn[1]! >= l.letters[1] - 1), lines };
}

async function work(): Promise<void> {
  type Texts = { sentence: Rect[]; paragraph: Rect[]; ink: [number, number][]; typed: string };
  const { createWinApi } = await import(new URL('../win/index.ts', import.meta.url).href) as { createWinApi(): WinApi };
  const api = createWinApi(), o = createOverlay({ windows: () => api.windows() });
  o.prepare();
  const times = Array.from({ length: 20 }, () => { const t = performance.now(); api.windows(); return performance.now() - t; });
  say('windows() median and max ms', [median(times), Math.max(...times)].map(x => Math.round(x * 10) / 10));
  const child = spawn(process.execPath, [...process.argv.slice(1, script).filter(a => !a.startsWith('--user-data-dir')), `--user-data-dir=${join(out, 'target')}`, process.argv[script]!, out, 'target', ...args.slice(2)], { stdio: ['ignore', 'inherit', 'ignore', 'ipc'] });
  const gone = new Promise<never>((_, no) => child.once('exit', c => no(new Error(`the test window ended early, code ${c}`)))); gone.catch(() => {});
  const reply = () => Promise.race([gone, new Promise<Texts>(r => child.once('message', m => r(m as Texts)))]);
  const tell = (m: keyof typeof NOTE) => { const r = reply(); child.send(m); return r; };
  let text = await reply();
  // The whole run long: does one of our windows ever become the active one?
  const taken = new Set<string>(), watch = setInterval(() => {
    const f = api.foreground();
    if (f !== null && (BrowserWindow.getAllWindows().some(w => hwnd(w) === f) || api.windows().some(w => w.windowId === f && w.pid === child.pid))) taken.add(`${f}`);
  }, 50);
  await sleep(900);
  /** The place as Windows UI Automation gives it to the agent, compared with what the page says about itself. */
  const { createTextLocator } = await import(new URL('../locate/index.ts', import.meta.url).href) as { createTextLocator(w: WinApi): TextLocator };
  const locator = createTextLocator(api);
  const find = async (what: string, own: Rect[]): Promise<Rect[]> => {
    const id = target()?.windowId, t = performance.now();
    let got: Rect[] = [];
    for (let i = 0; id !== undefined && !got.length && i < 5; i++) { got = await locator.find(id, what); if (!got.length) await sleep(300); }
    say('places from Windows: ms, lines, largest difference from the page px', [Math.round(performance.now() - t), got.length, Math.round(Math.max(...own.map((r, i) => got[i] ? Math.max(Math.abs(got[i].x - r.x), Math.abs(got[i].x + got[i].width - r.x - r.width)) : NaN)))]);
    return got.length === own.length ? got : own;
  };
  const target = () => api.windows().find(w => w.pid === child.pid && contains(w.bounds, centre(text.sentence[0]!)));
  const bounds = (l: Rect[]): Rect => { const x = Math.min(...l.map(r => r.x)), y = Math.min(...l.map(r => r.y)); return { x, y, width: Math.max(...l.map(r => r.x + r.width)) - x, height: Math.max(...l.map(r => r.y + r.height)) - y }; };
  try {
    say('the test window is in front at that place', targetAt(api.windows(), centre(text.sentence[0]!), process.pid)?.pid === child.pid);
    const sentence = await find(SENTENCE, text.sentence), t = performance.now();
    await o.point({ shape: 'underline', at: bounds(sentence), lines: sentence, text: 'Kresba ide s oknom.', keep: true, color: '#1e6fff' });
    say('underline complete ms', Math.round(performance.now() - t));
    say('sentence against stroke, start and end, px', await compare(text.sentence, text.ink, 'underline', '#1e6fff'));
    let all = inSight();
    const cur = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('#cursor'));
    if (cur) {
      const img = await picture(cur), { width } = img.getSize(), px = img.toBitmap(), dots = Array.from({ length: px.length / 4 }, (_, i) => i).filter(i => px[i * 4 + 3]! > 127);
      const xs = dots.map(i => i % width), ys = dots.map(i => Math.floor(i / width));
      say('pointer picture, width and height px', [Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1]);
    }
    text = await tell('type');
    say('typed in another window, windows in sight before and after', [text.typed, all, inSight()]);
    say('the line after clicks and typing', (await compare(text.sentence, text.ink, 'underline', '#1e6fff')).ok);
    text = await tell('slide');
    say('the same after the window moved by 160, 40 DIP', await compare(text.sentence, text.ink, 'underline', '#1e6fff'));
    const step = async (m: keyof typeof NOTE) => { const r = await tell(m); say(`${m}: windows in sight of ${all}`, inSight()); return r; };
    const windowId = target()?.windowId;
    text = await step('cover');
    await o.point({ shape: 'underline', at: bounds(text.paragraph), lines: text.paragraph, color: '#1e9e54', ...(windowId === undefined ? {} : { windowId }) });
    say('drawn for the covered window: windows in sight, should be 0', inSight());
    all += text.paragraph.length; // one small window per line; the cursor only changed hands
    for (const m of ['uncover', 'minimise', 'restore'] as const) text = await step(m);
    text = await tell('lines');
    const lines = await find(PARAGRAPH, text.paragraph);
    await o.point({ shape: 'underline', at: bounds(lines), lines, text: 'Každý riadok má svoju čiaru.', color: '#1e9e54' });
    say('paragraph against strokes, start and end, px', await compare(text.paragraph, text.ink.slice(1), 'underline', '#1e9e54'));
    await tell('mark');
    await o.point({ shape: 'highlight', at: bounds(lines), lines, text: 'Zvýraznené, a stále sa dá čítať.', keep: true, color: MARKER });
    say('paragraph against marker, start and end, px', await compare(text.paragraph, text.ink.slice(1), 'highlight', MARKER));
    await shoot('work');
    const n = await native() as { windows?: { hiddenFromCapture: boolean; clickThrough: boolean; noActivate: boolean }[]; foregroundIsOurs?: boolean };
    say('all hidden from capture, click-through and never active; foreground is ours', [n.windows?.length, n.windows?.every(w => w.hiddenFromCapture && w.clickThrough && w.noActivate), n.foregroundIsOurs]);
    await tell('fly');
    const stamps: number[] = [], moved = () => { stamps.push(performance.now()); };
    let gaps: number[] = [], longest = 0, his = 0, last = screen.getCursorScreenPoint();
    for (const [x, y] of [[300, 1500], [1500, 1500], [1500, 900]] as const) {
      const cursor = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('#cursor')); cursor?.on('move', moved);
      stamps.length = 0;
      await o.point({ shape: 'pointer', at: { x, y }, color: '#ff7a00' });
      const g = stamps.slice(1).map((v, i) => v - stamps[i]!); gaps = gaps.concat(g); longest = Math.max(longest, ...g);
      const now = screen.getCursorScreenPoint(); if (now.x !== last.x || now.y !== last.y) his++; last = now;
      cursor?.off('move', moved);
    }
    say('flights: frames, median gap ms, longest gap ms', [gaps.length, Math.round(median(gaps)), Math.round(longest)]);
    say('flights during which his own mouse moved, seconds since his last input', [his, powerMonitor.getSystemIdleTime()]);
    const drawn = () => BrowserWindow.getAllWindows().filter(w => w.isVisible() && w.webContents.getURL().includes('#draw')).length, before = drawn();
    await tell('close');
    say('kept lines in sight before and after their window closed', [before, drawn()]);
    say('our windows that were ever active', [...taken]);
  } finally { clearInterval(watch); locator.dispose(); if (child.connected) child.disconnect(); o.dispose(); }
}

async function run(): Promise<void> {
  if (scene === 'target') return target();
  mkdirSync(out, { recursive: true });
  if (scene === 'work') return work();
  const o = createOverlay();
  say('displays', screen.getAllDisplays().map(d => ({ dip: d.bounds, work: d.workArea, scale: d.scaleFactor, screen: process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : null })));
  say('cursor scale', await new ElectronStage().cursorScale());
  const point = async (name: string, r: PointRequest) => { const t = performance.now(); await o.point(r); say(`${name} complete ms`, Math.round(performance.now() - t)); };
  if (scene === 'voice') {
    const stage = new ElectronStage(), took = async (name: string, n: number) => {
      const t = performance.now(), s = await Promise.all(Array.from({ length: n }, () => stage.open('draw')));
      say(`${name} ms`, Math.round(performance.now() - t)); return s;
    };
    const opened = [...await took('first window', 1), ...await took('six more', 6)];
    say('page processes', new Set(BrowserWindow.getAllWindows().map(w => w.webContents.getOSProcessId())).size);
    say('memory MB working/private', app.getAppMetrics().map(m => `${m.type} ${Math.round(m.memory.workingSetSize / 1024)}/${Math.round((m.memory.privateBytes ?? 0) / 1024)}`));
    stage.dispose(); await sleep(300);
    say('windows that outlive the hidden page', BrowserWindow.getAllWindows().length);
    for (const s of opened) s.close();
    const v = await o.voice(), page = await stage.open('voice');
    say('voice', v);
    const all = await page.call<{ name: string }[]>('voices'), t = performance.now();
    say('voices in the page', all);
    if (all[0]) say('silent sentence, volume 0', { ...await page.call<object>('speak', { text: 'This is a silent test.', name: all[0].name, volume: 0 }), ms: Math.round(performance.now() - t) });
    page.close(); stage.dispose();
  } else if (scene === 'shapes') {
    await point('underline', { shape: 'underline', at: { x: 160, y: 300, width: 520, height: 40 }, text: 'Toto je zadanie: vypočítaj obsah trojuholníka. Žltučký kôň úpel ďábelské ódy, ľščťžýáíéôäňŕĺ.', keep: true, color: '#ffffff' });
    await point('circle', { shape: 'circle', at: { x: 160, y: 700, width: 64, height: 56 }, text: 'Sem klikni.', keep: true, color: '#000000' });
    await point('arrow', { shape: 'arrow', at: { x: 160, y: 1100, width: 300, height: 60 }, text: 'Tu nastavíš výšku.', keep: true, color: '#1e9e54' });
    await point('box', { shape: 'box', at: { x: 160, y: 1350, width: 700, height: 60 }, text: 'Výsledok príde do tohto poľa.', keep: true });
    await point('pointer', { shape: 'pointer', at: { x: 1000, y: 1000 }, color: '#ff7a00' });
    await shoot('shapes');
    say('windows', await native({ x: 400, y: 344 }));
    say('memory MB', app.getAppMetrics().map(m => `${m.type} ${Math.round(m.memory.workingSetSize / 1024)}/${Math.round((m.memory.privateBytes ?? 0) / 1024)}`));
    o.clear();
    say('visible after clear', inSight());
  } else if (scene === 'ask') {
    await point('underline', { shape: 'underline', at: { x: 160, y: 300, width: 520, height: 40 }, text: 'Toto je hlavná veta.', keep: true, color: '#1e6fff' });
    const answer = o.ask('Rozumieš tejto vete?', ['Ďalej', 'Vysvetli viac', 'Nevidím to'], 10_000, '#1e6fff');
    await sleep(800);
    await shoot('ask');
    say('windows', await native());
    const w = BrowserWindow.getAllWindows().find(x => x.webContents.getURL().includes('#ask'));
    // The page's own button, pressed inside the page: this checks the answer, not a hand on the mouse.
    if (w) await w.webContents.executeJavaScript(`[...document.querySelectorAll('button')].find(b => b.textContent === 'Vysvetli viac').click()`).catch(() => {}); // the answer closes the window first
    say('answer', await answer);
    const t = performance.now(); say('answer after timeout', await o.ask('Skúška času', ['Áno'], 1500)); say('timeout ms', Math.round(performance.now() - t));
  } else {
    o.status('controlling', '#1e9e54'); o.prepare(); await sleep(4000); await shoot('label'); o.status('watching');
    await point('large box', { shape: 'box', at: { x: 0, y: 0, width: 2880, height: 1700 }, text: 'Celé okno má rám z tenkých pásikov, stred ostáva voľný.' });
    await shoot('large');
    say('windows', await native({ x: 1440, y: 900 }));
    o.clear();
    // A click sent as a message to our own window: the whole way from Windows to the answer, without the mouse.
    const answer = o.ask('Skúška kliknutia bez myši', ['Áno', 'Nie'], 8000, '#1e9e54');
    await sleep(900);
    const w = BrowserWindow.getAllWindows().find(x => x.isVisible() && x.webContents.getURL().includes('#ask'));
    if (w) {
      const at: Point = await w.webContents.executeJavaScript(`(r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 }))([...document.querySelectorAll('button')].find(b => b.textContent === 'Nie').getBoundingClientRect())`);
      const b = w.getBounds();
      say('click', await native(process.platform === 'win32' ? screen.dipToScreenPoint({ x: b.x + at.x, y: b.y + at.y }) : at, true));
    }
    say('answer', await answer);
  }
  o.dispose();
  say('windows at the end', BrowserWindow.getAllWindows().length);
}
app.whenReady().then(() => { setTimeout(() => { say('stopped', 'time limit'); app.exit(2); }, 66_000); return run(); })
  .then(() => { if (scene !== 'target') { say('finished, seconds since start', Math.round(process.uptime())); app.exit(0); } }, e => { say('error', String(e?.stack ?? e)); app.exit(1); });
