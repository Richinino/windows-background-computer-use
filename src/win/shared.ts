// Memory shared by the main thread and the hook thread. Plain numbers only, so neither side ever waits for the other.

export const S = {
  /** 1 while somebody wants to hear about user input. */ want: 0,
  /** 1 while both hooks are installed. */ armed: 1,
  /** Number of real mouse and key events. */ mouse: 2, key: 3,
  /** Windows tick of the last real event. */ last: 4,
  /** Every event the hooks saw, injected ones included: proof that Windows still calls them. */ alive: 5,
  /** 1 while a notification to the main thread is on its way. */ notified: 6,
  /** Tick of our last injected event, 0 when there was none. */ own: 7,
  /** Last real tick known from the previous time the hooks ran. */ known: 8,
  /** Time of the first real event since somebody set this to 0, in microseconds of process.hrtime, 31 bits, never 0. */ first: 9,
  /** Injected events that another program's hook swallowed, so that no window got them. */ swallowed: 10,
  /** 1 keeps events with our mark away from the hooks of other programs. */ skipOthers: 11,
  slots: 16,
} as const;
const SLOTS = 16;
export type Shared = Int32Array<SharedArrayBuffer>;
export const createShared = (): Shared => new Int32Array(new SharedArrayBuffer((S.slots + SLOTS) * 4));

// ---- what we hold down: one slot per key or button, 0 is free. Whoever empties a slot sends the release. ----
export function holdSlot(s: Shared, code: number): void {
  if (isHolding(s, code)) return;
  for (let i = S.slots; i < s.length; i++) if (Atomics.compareExchange(s, i, 0, code) === 0) return;
  throw new Error('too many keys held at once');
}
export function unholdSlot(s: Shared, code: number): boolean {
  for (let i = S.slots; i < s.length; i++) if (Atomics.compareExchange(s, i, code, 0) === code) return true;
  return false;
}
export const heldCodes = (s: Shared): number[] => Array.from({ length: s.length - S.slots }, (_, i) => Atomics.load(s, S.slots + i)).filter(c => c !== 0);
export function isHolding(s: Shared, code?: number): boolean {
  for (let i = S.slots; i < s.length; i++) { const v = Atomics.load(s, i); if (code === undefined ? v !== 0 : v === code) return true; }
  return false;
}
const RETRY_MS = 250;
const retries = new WeakMap<Shared, ReturnType<typeof setInterval>>();
/**
 * Newest first. `send` returns false when Windows refused (locked screen, administrator prompt). The key then stays
 * listed and is tried again every 250 ms until Windows takes it, whether a turn is running or not.
 */
export function releaseHeld(s: Shared, send: (code: number) => boolean): void {
  let refused = false;
  for (let i = s.length - 1; i >= S.slots; i--) {
    const code = Atomics.exchange(s, i, 0);
    if (code !== 0 && !send(code)) { Atomics.compareExchange(s, i, 0, code); refused = true; }
  }
  const timer = retries.get(s);
  if (refused && !timer) {
    const t = setInterval(() => releaseHeld(s, send), RETRY_MS);
    t.unref();
    retries.set(s, t);
  } else if (!refused && timer) { clearInterval(timer); retries.delete(s); }
}

/**
 * Windows reports the last input of any kind, ours included. Input within 32 ms (two clock ticks) after our own
 * last event is taken for ours, and the last known real time is used instead. All values are wrapping 32-bit ticks.
 */
export function lastRealTick(t: { last: number; own: number; known: number }): number {
  const after = (t.last - t.own) | 0;
  return t.own !== 0 && after <= 32 ? t.known : t.last;
}
