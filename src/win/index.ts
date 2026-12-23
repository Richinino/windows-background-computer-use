import { Worker } from 'node:worker_threads';
import type { Button, Point, Rect, WinApi, WindowRef } from '../contract.ts';
import { buttonCode, eventOf, INPUT_SIZE, keyCode, mouseEvent, moveEvent, textEvents, wheelEvent } from './inject.ts';
import { isFloating } from './floating.ts';
import { resolveKey } from './keys.ts';
import { createInputMonitor } from './monitor.ts';
import { native } from './native.ts';
import { createPresser, othersHold } from './press.ts';
import { createShared, releaseHeld, S, type Shared } from './shared.ts';

const DWM_FRAME = 9, DWM_CLOAKED = 14;
const PER_MONITOR_V2 = -4;

/**
 * The only door to Windows. Works on Windows only; importing it is harmless elsewhere.
 *
 * Window list: visible windows in front-to-back order, `z` 0 is in front, `app` is the file name of the program
 * ("msedge.exe"; for Store apps the real app, not ApplicationFrameHost.exe). `notches` above 0 scroll up.
 *
 * `onUserInput` installs global hooks while at least one listener is registered, so do not keep a listener for longer
 * than needed. For idle time alone use `msSinceUserInput()`.
 */
export function createWinApi(o: {
  log?: (line: string) => void;
  /** For realcheck.ts: the memory shared with the hook thread, and what SendInput answered. */
  shared?: Shared;
  sent?: (asked: number, accepted: number) => void;
} = {}): WinApi {
  const n = native();
  // Physical pixels everywhere, also when the host program (plain Node) is not DPI aware.
  n.SetThreadDpiAwarenessContext(PER_MONITOR_V2);

  const shared = o.shared ?? createShared();
  let worker: Worker | null = null;
  const wake = () => {
    if (!worker) {
      const w = worker = new Worker(new URL('./hook-worker.ts', import.meta.url), { workerData: shared });
      const lost = (why: unknown) => {
        if (worker !== w) return;
        worker = null;
        Atomics.store(shared, S.armed, 0); // msSinceUserInput() stays 0, so no turn can start blind
        o.log?.(`hook thread ended: ${String(why)}`);
        releaseAll();
        monitor.drain(); // a running turn hears of it as user input
      };
      w.on('message', () => monitor.drain());
      w.on('error', lost);
      w.on('exit', lost);
      w.unref();
    }
    worker.postMessage(0);
  };
  const userHolds = () => othersHold(shared, vk => (n.GetAsyncKeyState(vk) & 0x8000) !== 0);
  const monitor = createInputMonitor(shared, { tick: n.tick, lastInputTick: n.lastInputTick, userHolds, wake });

  // ---- sending ----
  const send = (events: Buffer): void => {
    const count = events.length / INPUT_SIZE;
    const accepted = n.send(events);
    o.sent?.(count, accepted);
    if (accepted !== count) throw new Error('Windows refused the input');
    monitor.sent(count);
  };
  const release = (code: number): boolean => {
    const ok = n.release(code);
    if (ok) Atomics.store(shared, S.own, n.tick() || 1);
    return ok;
  };
  const releaseAll = () => releaseHeld(shared, release);
  const press = createPresser(shared, { send: (code, down) => send(eventOf(code, down)), release });
  const desktop = (): Rect => ({
    x: n.GetSystemMetrics(76), y: n.GetSystemMetrics(77), width: n.GetSystemMetrics(78), height: n.GetSystemMetrics(79),
  });
  const setCursor = (p: Point) => send(moveEvent(p, desktop()));
  const keyOf = (name: string): number => {
    const key = resolveKey(name);
    let vk: number;
    if ('vk' in key) vk = key.vk;
    else {
      const thread = n.GetWindowThreadProcessId(n.GetForegroundWindow(), [0]);
      const found = n.VkKeyScanExW(key.char.charCodeAt(0), n.GetKeyboardLayout(thread)) as number;
      if (found === -1) throw new Error(`key ${name} is not on the current keyboard`);
      vk = found & 0xff;
    }
    return keyCode({ vk, scan: n.MapVirtualKeyW(vk, 0) & 0xff, extended: 'extended' in key && key.extended === true });
  };

  // ---- reading ----
  const text = Buffer.alloc(2048);
  const wide = (length: number) => text.toString('utf16le', 0, Math.max(0, length) * 2);
  const number = Buffer.alloc(16);
  const pidOf = (h: number): number => { const pid = [0]; n.GetWindowThreadProcessId(h, pid); return pid[0]!; };
  const foreground = (): number | null => Number(n.GetForegroundWindow()) || null;
  const className = (h: number) => wide(n.GetClassNameW(h, text, 256));
  const programOf = (pid: number): string => {
    const process = n.OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
    if (!process) return '';
    const size = [1024];
    const ok = n.QueryFullProcessImageNameW(process, 0, text, size);
    n.CloseHandle(process);
    return ok ? wide(size[0]!).split('\\').pop()! : '';
  };
  const boundsOf = (h: number): Rect => {
    if (n.DwmGetWindowAttribute(h, DWM_FRAME, number, 16) !== 0) n.GetWindowRect(h, number);
    const [l, t, r, b] = [0, 4, 8, 12].map(i => number.readInt32LE(i)) as [number, number, number, number];
    return { x: l, y: t, width: r - l, height: b - t };
  };

  /** Drawn nowhere, though Windows calls it visible. */
  const cloaked = (h: number): boolean => n.DwmGetWindowAttribute(h, DWM_CLOAKED, number, 4) === 0 && number.readUInt32LE(0) !== 0;

  const windows = (): WindowRef[] => {
    const handles: number[] = [];
    n.enumWindows(h => { handles.push(h); });
    const front = foreground();
    const programs = new Map<number, string>();
    const program = (pid: number) => { let p = programs.get(pid); if (p === undefined) programs.set(pid, p = programOf(pid)); return p; };
    const list: WindowRef[] = [];
    for (const h of handles) {
      if (!n.IsWindowVisible(h)) continue;
      const title = wide(n.InternalGetWindowText(h, text, 1024));
      if (!title && h !== front) continue; // an untitled dialog in front is still a window to know about
      if (cloaked(h) || (h !== front && isFloating(Number(n.GetWindowLongPtrW(h, -20))))) continue;
      const bounds = boundsOf(h);
      if (bounds.width <= 0 || bounds.height <= 0) continue;
      const pid = pidOf(h);
      let app = program(pid);
      if (app.toLowerCase() === 'applicationframehost.exe') {
        n.enumChildWindows(h, child => {
          if (className(child) !== 'Windows.UI.Core.CoreWindow') return true;
          app = program(pidOf(child)) || app;
          return false;
        });
      }
      list.push({ pid, windowId: h, title, app, bounds, z: list.length });
    }
    return list;
  };

  /**
   * WindowFromPoint also answers with a disabled window on top (tried on Windows 11), so nothing has to be looked for above it.
   * Menus and other untitled popups are not in `windows()`; they are reported as a listed window of their program.
   */
  const windowAt = (p: Point): number | null => {
    const root = Number(n.GetAncestor(n.WindowFromPoint({ x: Math.round(p.x), y: Math.round(p.y) }), 2)); // GA_ROOT
    if (!root) return null;
    const list = windows();
    if (list.some(w => w.windowId === root)) return root;
    const owner = Number(n.GetAncestor(root, 3)), pid = pidOf(root); // GA_ROOTOWNER
    return (list.find(w => w.windowId === owner) ?? list.find(w => w.pid === pid))?.windowId ?? root;
  };

  const isLocked = (): boolean => {
    const input = n.OpenInputDesktop(0, false, 1);
    if (!input) return true; // lock screen or an administrator prompt
    const needed = [0];
    const ok = n.GetUserObjectInformationW(input, 2, text, text.length, needed);
    const name = ok ? wide(needed[0]! / 2 - 1) : '';
    n.CloseDesktop(input);
    if (name !== 'Default') return true;
    const out: unknown[] = [null];
    if (!n.WTSQuerySessionInformationW(0, 0xffffffff, 25, out, [0])) return false; // WTSSessionInfoEx
    const flags = n.koffi.decode(out[0], 16, 'int32_t') as number;
    n.WTSFreeMemory(out[0]);
    return flags === 0;
  };

  const processNames = (): string[] => {
    const snapshot = n.CreateToolhelp32Snapshot(2, 0);
    if (Number(snapshot) === -1) return [];
    const entry = Buffer.alloc(568); // PROCESSENTRY32W
    entry.writeUInt32LE(568, 0);
    const names: string[] = [];
    for (let ok = n.Process32FirstW(snapshot, entry); ok; ok = n.Process32NextW(snapshot, entry)) {
      const name = entry.toString('utf16le', 44, 564);
      names.push(name.slice(0, name.indexOf('\0')));
    }
    n.CloseHandle(snapshot);
    return names;
  };

  const setForeground = (h: number): boolean => {
    if (!n.IsWindow(h)) return false;
    // A dialog that belongs to the window counts, another window of the same program does not.
    const inFront = () => { const f = foreground(); return f !== null && (f === h || n.GetAncestor(f, 3) === n.GetAncestor(h, 3)); };
    if (foreground() === h) return true;
    if (n.IsIconic(h)) n.ShowWindowAsync(h, 9); // SW_RESTORE
    // Windows gives the foreground only to the program that sent the last input. An empty mouse event is enough.
    n.send(mouseEvent(0));
    Atomics.store(shared, S.own, n.tick() || 1);
    n.SetForegroundWindow(h);
    for (let i = 0; i < 10 && !inFront(); i++) n.Sleep(10);
    return inFront();
  };

  // Without this the hook thread would keep the hooks, and hold up the exit, until Node gets to stop it.
  process.once('exit', () => { Atomics.store(shared, S.want, 0); releaseAll(); });

  return {
    windows, windowAt, foreground, setForeground, setCursor, releaseAll, isLocked, processNames,
    cursor() { n.GetCursorPos(number); return { x: number.readInt32LE(0), y: number.readInt32LE(4) }; },
    onUserInput: cb => monitor.subscribe(cb),
    msSinceUserInput: () => monitor.msSince(),
    mouseButton(b: Button, down) {
      const swapped = n.GetSystemMetrics(23) !== 0; // left-handed mouse: Windows swaps what we send
      press(buttonCode(swapped && b !== 'middle' ? (b === 'left' ? 'right' : 'left') : b), down);
    },
    key: (name, down) => press(keyOf(name), down),
    text: s => { if (s) send(textEvents(s)); },
    wheel(p, notches) { setCursor(p); send(wheelEvent(notches)); },
  };
}
