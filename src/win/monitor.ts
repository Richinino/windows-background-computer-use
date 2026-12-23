import { lastRealTick, S, type Shared } from './shared.ts';

type Kind = 'mouse' | 'key';
type Deps = {
  tick(): number;
  lastInputTick(): number;
  /** The user has a button or modifier down right now (never true for keys we hold). */
  userHolds(): boolean;
  /** Tells the hook thread to look at `S.want`. */
  wake(): void;
};
const LOST_EVENTS = 5;
const LOST_MS = 150;
const REVIVE_MS = 1000;

/**
 * Main-thread side of the hooks: listeners, idle time, and noticing hooks that no longer work. Losing them in the middle
 * counts as user input, because from then on nobody would see the real one.
 */
export function createInputMonitor(s: Shared, d: Deps) {
  const listeners = new Set<(kind: Kind) => void>();
  let seen = { mouse: 0, key: 0 };
  let wasArmed = false;
  let wokenAt = 0;
  let unseen = { alive: 0, events: 0, since: 0 };
  const counts = () => ({ mouse: Atomics.load(s, S.mouse), key: Atomics.load(s, S.key) });
  const fire = (kind: Kind) => { for (const cb of [...listeners]) cb(kind); };

  /** Reports real input the listeners have not heard about yet. */
  const drain = (): void => {
    Atomics.store(s, S.notified, 0);
    const now = counts();
    const before = seen;
    seen = now;
    if (now.mouse !== before.mouse) fire('mouse');
    if (now.key !== before.key) fire('key');
    const armed = Atomics.load(s, S.armed) === 1;
    const lost = wasArmed && !armed && listeners.size > 0;
    wasArmed = armed;
    if (lost) fire('mouse');
  };
  const wake = () => { wokenAt = d.tick(); d.wake(); };

  return {
    drain,
    subscribe(cb: (kind: Kind) => void): () => void {
      const own = (kind: Kind) => cb(kind);
      if (listeners.size === 0) {
        seen = counts();
        unseen = { alive: Atomics.load(s, S.alive), events: 0, since: 0 };
        wasArmed = false;
        Atomics.store(s, S.want, 1);
        wake();
      }
      listeners.add(own);
      return () => {
        if (!listeners.delete(own) || listeners.size > 0) return;
        if (Atomics.load(s, S.armed) === 1) Atomics.store(s, S.known, Atomics.load(s, S.last));
        Atomics.store(s, S.want, 0);
      };
    },
    msSince(): number {
      drain();
      if (d.userHolds()) return 0;
      let last: number;
      if (listeners.size > 0) {
        if (Atomics.load(s, S.armed) !== 1) { // blind until the hooks are in, so nobody may start
          if (((d.tick() - wokenAt) | 0) >= REVIVE_MS) wake();
          return 0;
        }
        last = Atomics.load(s, S.last);
      } else {
        last = lastRealTick({ last: d.lastInputTick(), own: Atomics.load(s, S.own), known: Atomics.load(s, S.known) });
      }
      return Math.max(0, (d.tick() - last) | 0);
    },
    /** Call after every successful SendInput. When the hooks stop seeing our own events, they would miss the user too. */
    sent(events: number): void {
      const now = d.tick();
      Atomics.store(s, S.own, now | 0 || 1);
      drain();
      if (Atomics.load(s, S.armed) !== 1) return;
      const alive = Atomics.load(s, S.alive);
      if (alive !== unseen.alive || unseen.events === 0) unseen = { alive, events: 0, since: now };
      unseen.events += events;
      if (unseen.events < LOST_EVENTS || ((now - unseen.since) | 0) <= LOST_MS) return;
      Atomics.store(s, S.armed, 0); // the hook thread takes the dead hooks out, the next turn gets new ones
      drain();
    },
  };
}
