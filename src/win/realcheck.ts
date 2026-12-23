// REAL MOUSE AND KEYBOARD in --listen, --drive-alone and --drive: tell the user first, never run them unattended.
//
//   node src/win/realcheck.ts --check-window  no input: opens the window behind the others, checks texts, clock, buttons, cleanup
//   node src/win/realcheck.ts --listen        10 s, sends nothing: hooks only, the user moves the mouse and types
//   node src/win/realcheck.ts --drive-alone   about 25 s, hands off: typing, all three buttons, release without a grab
//   node src/win/realcheck.ts --drive         at most 60 s: the same, then the user grabs the mouse twice. The window says what to do.
//
// Prints one JSON line per check. Counts, times, places, and for windows in the way class and program names: never keys or titles.
// Lines with "note" record the scene around a turn, so that a run that loses input explains itself.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Button, ForegroundInput, Point, TurnResult, WinApi } from '../contract.ts';
import { createTurnManager } from '../turns/index.ts';
import { createWinApi } from './index.ts';
import { micros } from './micros.ts';
import { native } from './native.ts';
import { createShared, S } from './shared.ts';

const TEXT = 'ľščťžýáíé€@{} Ľ 👍';
const LIMIT_MS = 58_000;
const VK: Record<Button, number> = { left: 0x01, right: 0x02, middle: 0x04 };
const NAME: Record<Button, string> = { left: 'Left', right: 'Right', middle: 'Middle' };
const SAY = {
  start: 'Klikni do iného okna a pusti myš', still: 'Nehýb myšou', again: 'Myš sa pohla, skúsime to znova. Klikni do iného okna a pusti myš',
  early: 'Ešte nie! Skúsime to znova. Nehýb myšou', wait: 'Nehýb myšou, kým nenapíšem TERAZ', grab: 'TERAZ chyť myš', thanks: 'Hotovo, ďakujem',
} as const;
type Say = keyof typeof SAY;
const COLOUR: Record<Say, string> = { start: 'Gold', still: 'Firebrick', again: 'Firebrick', early: 'Firebrick', wait: 'Firebrick', grab: 'LimeGreen', thanks: 'White' };
type Line = {
  e: string; q: number; b?: string; x?: number; y?: number; shift?: boolean; d?: number; v?: string;
  area?: number[]; box?: number[]; areaHandle?: number; px?: number; fits?: boolean; text?: string;
};

const mode = process.argv[2] ?? '';
if (!['--check-window', '--listen', '--drive-alone', '--drive'].includes(mode)) {
  console.log('Read the top of this file, then use --check-window, --listen, --drive-alone or --drive.');
  process.exit(1);
}
const began = performance.now();
const left = () => LIMIT_MS - (performance.now() - began);
const shared = createShared();
let accepted: [number, number][] = [];
const win = createWinApi({ log: l => console.log(l), shared, sent: (asked, got) => { accepted.push([asked, got]); } });
const n = native();
const user32 = n.koffi.load('user32.dll');
const GetTopWindow = user32.func('intptr_t __stdcall GetTopWindow(intptr_t h)'), GetWindow = user32.func('intptr_t __stdcall GetWindow(intptr_t h, uint32_t c)');
const GetGUIThreadInfo = user32.func('bool __stdcall GetGUIThreadInfo(uint32_t t, _Inout_ void *i)');
const note = (what: string, more: object) => console.log(JSON.stringify({ note: what, ...more }));
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
let failures = 0;
const report = (check: string, ok: boolean, more: object = {}) => { if (!ok) failures++; console.log(JSON.stringify({ check, ok, ...more })); };
const isDown = (vk: number) => (n.GetAsyncKeyState(vk) & 0x8000) !== 0;
const stillDown = () => Object.entries({ ...VK, shift: 0x10, ctrl: 0x11, alt: 0x12 }).filter(([, vk]) => isDown(vk)).map(([k]) => k);
/** Class and program of a window, never its title. */
const whose = (h: number): string => {
  const b = Buffer.alloc(1040), pid = [0], size = [520];
  const cls = b.toString('utf16le', 0, 2 * n.GetClassNameW(h, b, 256)).slice(0, 30);
  n.GetWindowThreadProcessId(h, pid);
  const p = n.OpenProcess(0x1000, false, pid[0]!); // PROCESS_QUERY_LIMITED_INFORMATION
  const ok = p && n.QueryFullProcessImageNameW(p, 0, b, size);
  if (p) n.CloseHandle(p);
  return `${ok ? b.toString('utf16le', 0, size[0]! * 2).split('\\').at(-1)! : '?'} ${cls}`;
};
/** Everything that decides which window gets the mouse: buttons down, active and capturing window, and what lies above ours at a point. */
const scene = (ours: number, p: Point) => {
  const info = Buffer.alloc(72), r = Buffer.alloc(16), above: string[] = [];
  info.writeUInt32LE(72, 0);
  GetGUIThreadInfo(0, info);
  const who = (at: number) => { const h = Number(info.readBigUInt64LE(at)); return !h ? 'none' : Number(n.GetAncestor(h, 2)) === ours ? 'ours' : whose(h); };
  for (let h = Number(GetTopWindow(0)), i = 0; h && h !== ours && i < 2000; h = Number(GetWindow(h, 2)), i++) {
    if (!n.IsWindowVisible(h) || !n.GetWindowRect(h, r)) continue;
    if (p.x < r.readInt32LE(0) || p.x >= r.readInt32LE(8) || p.y < r.readInt32LE(4) || p.y >= r.readInt32LE(12)) continue;
    above.push(`${whose(h)} style ${(Number(n.GetWindowLongPtrW(h, -20)) >>> 0).toString(16)}${n.GetWindowRgnBox(h, r) > 0 ? ` cut to ${[0, 4, 8, 12].map(o => r.readInt32LE(o)).join(',')}` : ''}${n.IsWindowEnabled(h) ? '' : ' disabled'}`);
  }
  return { buttonsDown: [1, 2, 4, 5, 6].filter(isDown), active: who(8), capture: who(24), flags: info.readUInt32LE(4), above };
};
const rawMessages = (lines: Line[]) => { const c: Record<string, number> = {}; for (const l of lines) if (l.e === 'msg') c[l.b!] = (c[l.b!] ?? 0) + 1; return c; };
const until = async (ms: number, test: () => boolean): Promise<boolean> => {
  for (const s = performance.now(); performance.now() - s < ms; await sleep(15)) if (test()) return true;
  return test();
};
const round = (x: number) => Math.round(x * 10) / 10;
/** Milliseconds from a hook time (31-bit microseconds) to a window time (full milliseconds). */
const since = (firstUs: number, q: number) => {
  const d = (Math.round(q * 1000) % 0x80000000) - firstUs;
  return round((d > 0x40000000 ? d - 0x80000000 : d < -0x40000000 ? d + 0x80000000 : d) / 1000);
};

if (mode === '--listen') await listen();
else {
  const w = await openWindow();
  try {
    if (mode === '--check-window') await checkWindow(w); else await drive(w);
  } catch (e) { report('script ran to the end', false, { error: String(e) }); } finally {
    win.releaseAll();
    report('window closed', await w.close(), { seconds: Math.round((performance.now() - began) / 1000) });
  }
}
process.exit(failures ? 1 : 0);

async function openWindow(side = false) {
  const title = `cu realcheck ${process.pid}${side ? ' side' : ''}`;
  const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-InputFormat', 'None', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'realcheck-window.ps1'), '-Title', title, ...(side ? ['-Side'] : [])], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines: Line[] = [];
  let errors = '';
  let gone = false;
  child.on('exit', () => { gone = true; });
  child.stdin.on('error', () => {});
  child.stderr.on('data', d => { errors += String(d); });
  createInterface({ input: child.stdout }).on('line', l => { try { lines.push(JSON.parse(l) as Line); } catch { errors += l; } });
  const close = async () => {
    child.stdin.end('close\n');
    if (await until(3000, () => gone)) return true;
    child.kill();
    await until(2000, () => gone);
    return false;
  };
  await until(15_000, () => gone || lines.some(l => l.e === 'ready'));
  const ready = lines.find(l => l.e === 'ready');
  const target = win.windows().find(w => w.title === title);
  if (!ready || !target) { await close(); console.log(JSON.stringify({ check: 'test window opened', ok: false, errors: errors.slice(0, 600) })); process.exit(1); }
  return {
    lines, close, ready, id: target.windowId, bounds: target.bounds,
    send: (line: string) => { child.stdin.write(`${line}\n`); },
    say: (what: Say, topmost = true) => { child.stdin.write(`say|${topmost ? 1 : 0}|${COLOUR[what]}|${SAY[what]}\n`); },
  };
}
type TestWindow = Awaited<ReturnType<typeof openWindow>>;

async function listen(): Promise<void> {
  const count = { mouse: 0, key: 0 };
  const start = performance.now();
  // Quiet time is 0 until the hooks are in, so the first value above 0 marks the moment they work.
  const off = win.onUserInput(k => { count[k]++; });
  await until(5000, () => win.msSinceUserInput() > 0);
  const hooksReadyMs = Math.round(performance.now() - start);
  console.log('Move the mouse and the touchpad and press a few keys for 10 seconds.');
  const cpu = process.cpuUsage();
  await sleep(10_000);
  const used = process.cpuUsage(cpu);
  off();
  report('hooks see real input', count.mouse > 0 && count.key > 0, { hooksReadyMs, notifications: count, cpuPercent: Math.round((used.user + used.system) / 1000 / 100) });
}

async function checkWindow(w: TestWindow): Promise<void> {
  const before = win.foreground();
  let took = before === w.id;
  const [, , width, height] = w.ready.area as [number, number, number, number];
  report('window is on the screen', width > 400 && height > 200, { bounds: w.bounds, area: w.ready.area, box: w.ready.box });
  for (const s of Object.keys(SAY) as Say[]) {
    w.say(s, false);
    await until(1000, () => w.lines.at(-1)?.text === SAY[s]);
    await sleep(150);
    took ||= win.foreground() === w.id;
  }
  const said = w.lines.filter(l => l.e === 'says');
  report('Slovak texts arrive and fit', said.length === Object.keys(SAY).length && said.every((l, i) => l.fits && l.text === Object.values(SAY)[i]), { pixelHeights: said.map(l => l.px) });

  const trips: { early: number; late: number }[] = [];
  for (let i = 0; i < 10; i++) {
    const at = w.lines.length, sent = micros();
    w.send('ping');
    await until(500, () => w.lines.length > at);
    const pong = w.lines[at];
    if (pong) trips.push({ early: since(sent, pong.q), late: -since(micros(), pong.q) });
  }
  report('window and hook thread share one clock', trips.length === 10 && trips.every(t => t.early >= 0 && t.late >= 0), { maxTripMs: Math.max(...trips.map(t => t.early + t.late)) });

  // Messages posted to our own window only: they do not touch the real mouse.
  const at = w.lines.length;
  for (const [down, up, held] of [[0x201, 0x202, 1], [0x207, 0x208, 0x10], [0x204, 0x205, 2]] as const) {
    n.PostMessageW(w.ready.areaHandle, down, held, 0x100010);
    n.PostMessageW(w.ready.areaHandle, 0x200, held, 0x110011);
    n.PostMessageW(w.ready.areaHandle, up, 0, 0x110011);
  }
  await until(1000, () => w.lines.length >= at + 9);
  const seen = w.lines.slice(at).filter(l => ['down', 'move', 'up'].includes(l.e)).map(l => `${l.e} ${l.b}`);
  report('window reports every button', ['Left', 'Middle', 'Right'].every(b => seen.includes(`down ${b}`) && seen.includes(`up ${b}`) && seen.includes(`move ${b}`)), { seen });
  w.say('start');
  await sleep(200);
  const middle = { x: w.bounds.x + (w.bounds.width >> 1), y: w.bounds.y + (w.bounds.height >> 1) };
  const under = n.GetAncestor(n.WindowFromPoint(middle), 2) === w.id;
  took ||= win.foreground() === w.id;
  report('window under a point is recognised as ours', under);

  // A second window apart from the first, and what Windows says about a point under a disabled window: a real click there is lost.
  const side = await openWindow(true), sb = side.bounds, at2 = { x: sb.x + (sb.width >> 1), y: sb.y + (sb.height >> 1) };
  side.say('still');
  await sleep(200);
  const top = () => Number(n.GetAncestor(n.WindowFromPoint(at2), 2)) === side.id;
  report('side window is clear of the first one and on top', sb.x >= w.bounds.x + w.bounds.width && top(), scene(side.id, at2));
  user32.func('bool __stdcall EnableWindow(intptr_t h, bool on)')(side.id, false);
  await sleep(50);
  report('a disabled window on top is seen as covering', win.windowAt(at2) === side.id, { windowFromPointSeesIt: top() });
  report('side window closed', await side.close());
  report('foreground was never taken', !took && win.foreground() !== w.id);
}

async function drive(w: TestWindow): Promise<void> {
  const [ax, ay, aw, ah] = w.ready.area as [number, number, number, number];
  const [bx, by] = w.ready.box as [number, number];
  const a = { x: ax + 100, y: ay + 60 }, b = { x: ax + aw - 100, y: ay + ah - 60 };
  const ours = (p: Point): boolean => n.GetAncestor(n.WindowFromPoint(p), 2) === w.id;

  // ---- what happens around every press ----
  type Press = {
    button: Button; at: Point; sendInputAccepted: string; downRightAfter: boolean; windowUnderPointerIsOurs: boolean; underSoonAfter: string;
    targetInFront: boolean; swallowedByOtherHook: number; downDuringMoves: number; upDuringMoves: number;
  };
  let presses: Press[] = [];
  const spy: WinApi = {
    ...win,
    mouseButton(button, down) {
      if (!down) { sampling = false; return win.mouseButton(button, false); }
      const at = win.cursor(), swallowed = Atomics.load(shared, S.swallowed), under = ours(at), front = win.foreground() === w.id;
      note('before press', { button, ...scene(w.id, at) });
      accepted = [];
      try { win.mouseButton(button, true); } finally {
        const press: Press = {
          button, at, sendInputAccepted: accepted.map(x => `${x[1]}/${x[0]}`).join(' ') || 'nothing sent', downRightAfter: isDown(VK[button]),
          windowUnderPointerIsOurs: under, underSoonAfter: '', targetInFront: front, swallowedByOtherHook: 0, downDuringMoves: 0, upDuringMoves: 0,
        };
        presses.push(press);
        sampling = true;
        setTimeout(() => { const h = Number(n.GetAncestor(n.WindowFromPoint(win.cursor()), 2)); press.underSoonAfter = h === w.id ? 'ours' : h ? whose(h) : 'none'; press.swallowedByOtherHook = Atomics.load(shared, S.swallowed) - swallowed; }, 30);
      }
    },
    setCursor(p) {
      win.setCursor(p);
      const last = presses.at(-1);
      if (last && sampling) last[isDown(VK[last.button]) ? 'downDuringMoves' : 'upDuringMoves']++;
    },
  };
  let sampling = false;
  const turns = createTurnManager(spy, { maxWaitMs: 6000 });
  let before = { window: win.foreground(), pointer: win.cursor() };
  let realBefore = 0;
  const realEvents = () => Atomics.load(shared, S.mouse) + Atomics.load(shared, S.key) - realBefore;
  turns.onChange(controlling => {
    sampling = false;
    if (!controlling) return;
    before = { window: win.foreground(), pointer: win.cursor() };
    realBefore = Atomics.load(shared, S.mouse) + Atomics.load(shared, S.key);
    Atomics.store(shared, S.first, 0);
  });
  const why = (r: TurnResult<unknown>) => (r.ok ? 'ok' : r.reason === 'interrupted' ? (realEvents() > 0 ? 'interrupted by real input' : 'interrupted WITHOUT real input') : r.reason);
  const watchdog = setTimeout(() => { console.log('time is up'); turns.panic(); }, LIMIT_MS);
  const moved = (r: TurnResult<unknown>) => !r.ok && (r.reason === 'user_busy' || (r.reason === 'interrupted' && realEvents() > 0));

  /** Runs a hands-off part again, up to three times, when the user moved. */
  const handsOff = async (part: string, first: Say, job: (i: ForegroundInput) => Promise<void>, finished: (from: number) => void): Promise<void> => {
    for (let attempt = 1; attempt <= 3 && left() > 8000; attempt++) {
      w.say(attempt === 1 ? first : 'again');
      // Giving the foreground back can only be seen when it was somewhere else before.
      if (win.foreground() === w.id) { w.say(attempt === 1 ? 'start' : 'again'); await until(6000, () => win.foreground() !== w.id); }
      const from = w.lines.length;
      presses = [];
      note(`${part}: before the turn`, scene(w.id, a));
      const r = await turns.run(w.id, job);
      const now = { window: win.foreground(), pointer: win.cursor() };
      if (r.ok || !moved(r)) {
        await sleep(100);
        note(`${part}: raw messages`, rawMessages(w.lines.slice(from)));
        report(`${part}: finished`, r.ok, { attempt, result: why(r) });
        if (r.ok) report(`${part}: foreground and pointer given back`, now.window === before.window && now.pointer.x === before.pointer.x && now.pointer.y === before.pointer.y && before.window !== w.id, { before: before.pointer, now: now.pointer, foregroundSame: now.window === before.window, startedElsewhere: before.window !== w.id });
        finished(from);
        return;
      }
      console.log(JSON.stringify({ note: `${part}: the user moved`, attempt, result: r.ok ? '' : r.reason }));
    }
    report(`${part}: finished`, false, { result: 'the user moved every time, or no time left' });
  };

  try {
    w.say('start');
    await sleep(2000);
    await until(8000, () => win.foreground() !== w.id && win.msSinceUserInput() > 1000);

    await handsOff('typing', 'still', async i => {
      await i.click({ x: bx + 60, y: by + 30 });
      await i.keys(['ctrl', 'a']);
      await i.type(TEXT);
      await i.scroll(a, -2);
      await sleep(150);
    }, from => {
      const got = w.lines.slice(from), typed = got.filter(l => l.e === 'text').at(-1)?.v;
      report('left click reached the text box', got.some(l => l.e === 'boxdown'), { press: presses[0] });
      report('typed text arrived unchanged', typed === TEXT, { typed });
      report('scrolled down two notches', got.reduce((s, l) => s + (l.e === 'wheel' ? l.d ?? 0 : 0), 0) === -240);
    });

    const works = new Map<Button, boolean>(); // button, and whether other hooks had to be skipped
    const drags = async (buttons: Button[], skip: boolean) => {
      if (!buttons.length) return;
      Atomics.store(shared, S.skipOthers, skip ? 1 : 0);
      await handsOff(skip ? 'drags past other hooks' : 'drags', 'still', async i => {
        for (const button of buttons) {
          await i.drag([a, b], { button, modifiers: ['shift'], durationMs: 600 });
          await sleep(100);
        }
      }, from => {
        for (const button of buttons) {
          const got = w.lines.slice(from).filter(l => l.b === NAME[button]);
          const down = got.find(l => l.e === 'down'), up = got.find(l => l.e === 'up');
          const ok = down?.x === a.x && down.y === a.y && down.shift === true && up?.x === b.x && up.y === b.y;
          if (ok) works.set(button, skip);
          report(`Shift + ${button} drag, exact start and end${skip ? ', past other hooks' : ''}`, ok, {
            press: presses.find(p => p.button === button) ?? 'never tried',
            window: { down: down ? [down.x, down.y, down.shift] : null, up: up ? [up.x, up.y] : null, moves: got.filter(l => l.e === 'move').length }, wanted: [a, b],
          });
        }
      });
    };
    await drags(['left', 'middle', 'right'], false);
    await drags((['middle', 'right', 'left'] as const).filter(x => !works.has(x)), true);
    const button = (['middle', 'left', 'right'] as const).find(x => works.has(x));
    if (!button) return report('release', false, { result: 'no button works, so there is nothing to grab' });
    Atomics.store(shared, S.skipOthers, works.get(button) ? 1 : 0);

    const zigzag = Array.from({ length: 13 }, (_, i) => (i % 2 ? b : a));
    /** A long drag that ends when `stop` says so, once the window has seen the press and a second of movement. */
    const longDrag = async (stop: () => Promise<void>, from: number, i: ForegroundInput, signal: AbortSignal): Promise<void> => {
      const watch = (async () => {
        const seen = (e: string) => w.lines.slice(from).filter(l => l.e === e && l.b === NAME[button]);
        const moving = await until(4000, () => { if (signal.aborted) return true; const d = seen('down')[0], m = seen('move').at(-1); return !!d && !!m && m.q - d.q >= 1000; });
        if (signal.aborted) return; // the user moved first; the next attempt has its own watcher
        if (moving) await stop(); else turns.panic();
      })();
      try { await i.drag(zigzag, { button, modifiers: ['shift'], durationMs: 14_000 }); } finally { await watch; }
    };
    const releases = (from: number, firstUs: number) => {
      const got = w.lines.slice(from), down = got.findIndex(l => l.e === 'down' && l.b === NAME[button]);
      const up = got.slice(down + 1).find(l => l.e === 'up' && l.b === NAME[button]);
      const shift = got.slice(down + 1).find(l => l.e === 'keyup' && l.shift);
      return { buttonUpAfterMs: down >= 0 && up ? since(firstUs, up.q) : null, shiftUpAfterMs: down >= 0 && shift ? since(firstUs, shift.q) : null };
    };
    const inTime = (r: ReturnType<typeof releases>) => [r.buttonUpAfterMs, r.shiftUpAfterMs].every(ms => ms !== null && ms >= 0 && ms < 200);

    if (mode === '--drive-alone') {
      for (let attempt = 1; attempt <= 3 && left() > 8000; attempt++) {
        w.say(attempt === 1 ? 'still' : 'again');
        const from = w.lines.length;
        presses = [];
        let stoppedAt = 0;
        const r = await turns.run(w.id, (i, signal) => longDrag(async () => { stoppedAt = micros(); turns.panic(); }, from, i, signal));
        await sleep(200);
        if (moved(r) && !stoppedAt) continue;
        const times = stoppedAt ? releases(from, stoppedAt) : { buttonUpAfterMs: null, shiftUpAfterMs: null };
        report('panic in the middle of a drag', !r.ok && stoppedAt > 0 && inTime(times) && stillDown().length === 0, { attempt, button, result: r.ok ? 'ok' : r.reason, ...times, stillDown: stillDown(), press: presses[0] });
        return;
      }
      return report('panic in the middle of a drag', false, { result: 'the user moved every time, or no time left' });
    }

    for (const busy of [false, true]) {
      const name = `user grabs the mouse${busy ? ' while our main thread is busy' : ''}`;
      let done = false;
      for (let attempt = 1; attempt <= 3 && !done && left() > 6000; attempt++) {
        w.say(attempt === 1 ? 'wait' : 'early');
        const from = w.lines.length;
        presses = [];
        let askedAt = 0, heardAt = 0;
        let block: NodeJS.Timeout | undefined;
        const off = win.onUserInput(() => { if (askedAt) heardAt ||= micros(); });
        const r = await turns.run(w.id, (i, signal) => longDrag(async () => {
          askedAt = micros();
          w.say('grab', false);
          await sleep(30);
          // 400 ms of every 450 blocked: only the hook thread can let go in time.
          if (busy) block = setInterval(() => { for (const s = performance.now(); performance.now() - s < 400;) { /* busy */ } }, 50);
          await until(Math.min(8000, left()), () => signal.aborted);
          clearInterval(block);
          if (!signal.aborted) turns.panic();
        }, from, i, signal));
        clearInterval(block);
        off();
        const down = stillDown(), first = Atomics.load(shared, S.first);
        await sleep(300);
        if (!askedAt && moved(r)) { console.log(JSON.stringify({ note: `${name}: moved too early`, attempt })); continue; }
        done = true;
        const times = first ? releases(from, first) : { buttonUpAfterMs: null, shiftUpAfterMs: null };
        report(name, !r.ok && first !== 0 && inTime(times) && stillDown().length === 0, {
          attempt, button, result: !askedAt ? 'the window never saw the press or the movement' : first === 0 ? 'nobody grabbed the mouse' : why(r), ...times,
          mainThreadHeardAfterMs: heardAt && first ? since(first, heardAt / 1000) : null, stillDown: down, press: presses[0],
        });
      }
      if (!done) report(name, false, { result: 'moved too early every time, or no time left' });
    }
  } finally {
    clearTimeout(watchdog);
    w.say('thanks');
    await sleep(1200);
  }
}
