import { parentPort, workerData } from 'node:worker_threads';
import { runHooks, type HookNative } from './hook-loop.ts';
import { micros } from './micros.ts';
import { native } from './native.ts';
import { OUR_MARK } from './inject.ts';
import { S, type Shared } from './shared.ts';

// The hook thread. It sleeps in Node's event loop until the main thread wants the hooks, see hook-loop.ts for why.

const WH_KEYBOARD_LL = 13, WH_MOUSE_LL = 14;
const PUMP_MS = 100; // also the longest time the hooks outlive a turn, and the longest delay of a process exit
const n = native();
const { koffi } = n;
const shared = workerData as Shared;
n.SetThreadPriority(n.GetCurrentThread(), 2); // the user's own mouse waits for this thread
const message = Buffer.alloc(64);
let handles: number[] = [];
let callbacks: ReturnType<typeof koffi.register>[] = [];

const hooks: HookNative = {
  install(cb) {
    const add = (id: number, kind: 'mouse' | 'key', flagsAt: number, injectedBits: number, markAt: number) => {
      const proc = koffi.register((code: number, w: number | bigint, data: unknown) => {
        if (code < 0) return n.CallNextHookEx(0, code, w, data);
        const injected = (koffi.decode(data, flagsAt, 'uint32_t') & injectedBits) !== 0;
        cb(kind, injected);
        if (injected && Atomics.load(shared, S.skipOthers) === 1 && koffi.decode(data, markAt, 'uint32_t') === OUR_MARK) return 0;
        const answer = n.CallNextHookEx(0, code, w, data);
        if (injected && Number(answer) !== 0) Atomics.add(shared, S.swallowed, 1);
        return answer;
      }, koffi.pointer(n.HookProc));
      callbacks.push(proc);
      const h = Number(n.SetWindowsHookExW(id, proc, n.GetModuleHandleW(null), 0));
      if (h) handles.push(h);
    };
    add(WH_MOUSE_LL, 'mouse', 12, 0x1 | 0x2, 24); // MSLLHOOKSTRUCT.flags: LLMHF_INJECTED, LLMHF_LOWER_IL_INJECTED
    add(WH_KEYBOARD_LL, 'key', 8, 0x10 | 0x2, 16); // KBDLLHOOKSTRUCT.flags: LLKHF_INJECTED, LLKHF_LOWER_IL_INJECTED
    if (handles.length === 2) return true;
    hooks.uninstall();
    return false;
  },
  uninstall() {
    for (const h of handles) n.UnhookWindowsHookEx(h);
    for (const c of callbacks) koffi.unregister(c);
    handles = [];
    callbacks = [];
  },
  pump() {
    n.MsgWaitForMultipleObjectsEx(0, null, PUMP_MS, 0x04ff, 0x4); // QS_ALLINPUT, MWMO_INPUTAVAILABLE
    while (n.PeekMessageW(message, 0, 0, 0, 1)) { /* the hooks run inside PeekMessage */ }
  },
  tick: n.tick,
  micros,
  lastInputTick: n.lastInputTick,
  release: n.release,
};

parentPort!.on('message', () => runHooks(hooks, shared, () => parentPort!.postMessage(0)));
