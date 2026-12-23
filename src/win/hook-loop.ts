import { lastRealTick, releaseHeld, S, type Shared } from './shared.ts';

export type HookNative = {
  /** The callback gets only the kind of event and whether it was injected, never which key it was. */
  install(cb: (kind: 'mouse' | 'key', injected: boolean) => void): boolean;
  uninstall(): void;
  /** Waits a short while for messages. Windows calls the hooks from inside this. */
  pump(): void;
  tick(): number;
  /** See S.first. */
  micros(): number;
  lastInputTick(): number;
  release(code: number): boolean;
};

/**
 * Body of the hook thread, runs while `S.want` is 1.
 *
 * Why hooks and not polling: GetLastInputInfo and the cursor position cannot tell the user from our own events, and
 * Raw Input reports a precision touchpad without a device, just like injected input. Only a low-level hook carries
 * the "injected" flag.
 *
 * Why an own thread: every mouse event in the whole system waits for this callback, and Windows silently drops a hook
 * that answers too slowly. Electron's main thread may be busy; this one never does anything else. It also lets go of
 * our keys itself, so a busy main thread cannot delay that either.
 *
 * Why only while wanted: outside a turn the user's mouse does not pass through us at all, and no global hook exists
 * while a game runs.
 */
export function runHooks(native: HookNative, s: Shared, notify: () => void): void {
  if (Atomics.load(s, S.want) !== 1) return; // a leftover wake-up from a turn that has already ended
  let letGo = false;
  const installed = native.install((kind, injected) => {
    Atomics.add(s, S.alive, 1);
    if (injected) return;
    Atomics.compareExchange(s, S.first, 0, native.micros());
    Atomics.store(s, S.last, native.tick());
    Atomics.add(s, kind === 'mouse' ? S.mouse : S.key, 1);
    letGo = true; // sending input from inside a hook would call the hook again, so the loop does it
    if (Atomics.exchange(s, S.notified, 1) === 0) notify();
  });
  if (!installed) return;
  try {
    const real = lastRealTick({ last: native.lastInputTick(), own: Atomics.load(s, S.own), known: Atomics.load(s, S.known) });
    Atomics.store(s, S.last, real);
    Atomics.store(s, S.armed, 1);
    // The main thread clears `armed` when Windows has stopped calling the hooks. They are then installed anew.
    while (Atomics.load(s, S.want) === 1 && Atomics.load(s, S.armed) === 1) {
      native.pump();
      if (letGo) { letGo = false; releaseHeld(s, native.release); }
    }
  } finally {
    Atomics.store(s, S.armed, 0);
    native.uninstall();
  }
}
