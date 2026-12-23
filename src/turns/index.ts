import type { ForegroundInput, Point, TurnFailure, TurnManager, TurnResult, WinApi } from '../contract.ts';
import { createForegroundInput } from './input.ts';

const POLL_MS = 50; // how often a waiting turn looks at the user
const GUARD_MS = 250; // how often games, the lock screen and "disabled" are checked
const FOCUS_MS = 300; // how long the target may need to come to the front, or a dialog of it to open

class TurnStopped extends Error {
  reason: TurnFailure;
  constructor(reason: TurnFailure) { super(`turn stopped: ${reason}`); this.name = 'AbortError'; this.reason = reason; }
}

/**
 * Lends the real mouse and keyboard to one job at a time.
 *
 * `run` waits for a quiet moment, takes the foreground, runs the job and gives everything back. Real user input,
 * `panic()`, a lock or a game ends the turn at once: all keys are released first, then `run` resolves, even when the
 * job itself hangs. A stopped job can no longer send anything. `run` rejects only when the job throws on its own.
 *
 * `window_gone` also covers a window that Windows would not bring to the front (for example one running as admin).
 * It also covers a window of another program lying over the place to press: nothing is pressed there.
 * `user_busy` also covers a mouse button or modifier that somebody else holds down, whenever we notice it. We never release it.
 * `interrupted` also covers another program taking the foreground in the middle of a turn, and losing the hooks that
 * watch the user.
 */
export function createTurnManager(
  win: WinApi,
  o: { idleMs?: number; maxWaitMs?: number; blocked?: () => TurnFailure | null } = {},
): TurnManager {
  const { idleMs = 1500, maxWaitMs = 20_000, blocked = () => null } = o;
  const listeners = new Set<(controlling: boolean) => void>();
  let queue: Promise<unknown> = Promise.resolve();
  let panics = 0;
  let stop: ((reason: TurnFailure) => void) | null = null;

  const emit = (controlling: boolean) => {
    for (const cb of [...listeners]) try { cb(controlling); } catch { /* a broken listener must not keep keys pressed */ }
  };
  const obstacle = (): TurnFailure | null => blocked() ?? (win.isLocked() ? 'locked' : null);
  const refOf = (id: number) => win.windows().find(w => w.windowId === id);
  const pidOf = (id: number) => refOf(id)?.pid;

  async function quietMoment(windowId: number, askedAt: number): Promise<TurnFailure | null> {
    const start = performance.now();
    let guardedAt = -Infinity;
    for (;;) {
      if (panics !== askedAt) return 'interrupted';
      const now = performance.now();
      const quiet = win.msSinceUserInput() >= idleMs;
      if (quiet || now - guardedAt >= GUARD_MS) {
        const why = obstacle() ?? (pidOf(windowId) === undefined ? 'window_gone' : null);
        if (why) return why;
        guardedAt = now;
      }
      if (quiet) return null;
      const left = maxWaitMs - (now - start);
      if (left <= 0) return 'user_busy';
      await new Promise(done => setTimeout(done, Math.min(POLL_MS, left)));
    }
  }

  async function control<T>(windowId: number, job: (input: ForegroundInput, signal: AbortSignal) => Promise<T>): Promise<TurnResult<T>> {
    const abort = new AbortController();
    const { signal } = abort;
    const why = (): TurnFailure => (signal.reason as TurnStopped).reason;
    const before = { pointer: win.cursor(), window: win.foreground() };
    let over = false;
    stop = reason => {
      win.releaseAll(); // first, everything else can wait
      abort.abort(new TurnStopped(reason));
    };
    // Also makes the real layer report input that has not reached the event loop yet. That ends the turn, so what remains
    // of "no quiet time at all" is a button or modifier held down by somebody else, which no event may ever have told us.
    const held = () => win.msSinceUserInput() === 0 && idleMs > 0;
    const check = () => {
      const busy = held();
      signal.throwIfAborted();
      if (over) throw new Error('this turn is over');
      if (busy) stop?.('user_busy');
      signal.throwIfAborted();
    };
    const target = refOf(windowId), pid = target?.pid;
    let known = windowId;
    const focused = async () => {
      for (const start = performance.now(); ; await new Promise(done => setTimeout(done, 20))) {
        check();
        const now = win.foreground();
        if (now !== null && now === known) return;
        if (now !== null && pid !== undefined && pidOf(now) === pid) { known = now; return; }
        if (performance.now() - start >= FOCUS_MS) stop?.('interrupted');
      }
    };
    const uncovered = (p: Point) => {
      const id = win.windowAt(p);
      if (id === windowId || (id !== null && id === known)) return;
      const there = id === null ? undefined : refOf(id);
      // The name as well: all Store apps share one process.
      if (there && target && there.pid === target.pid && there.app === target.app) return;
      stop?.('covered');
      check();
    };
    const giveBack = () => {
      try {
        if (!held()) win.setCursor(before.pointer); // with a button down it would drag
        if (before.window !== null && before.window !== win.foreground()) win.setForeground(before.window);
      } catch { /* the screen was locked this very moment; the job itself is done */ }
    };
    const guard = setInterval(() => {
      win.msSinceUserInput(); // also when the job sends nothing: input or lost hooks nobody has told us about
      const w = obstacle();
      if (w) stop?.(w);
    }, GUARD_MS);
    emit(true);
    try {
      check(); // a listener or a last-moment user event may have stopped us already
      if (!win.setForeground(windowId)) return { ok: false, reason: 'window_gone' };
      win.releaseAll(); // something Windows refused to release earlier must not mix with this turn
      const stopped = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason as Error)));
      const value = await Promise.race([
        Promise.resolve().then(() => job(createForegroundInput(win, { signal, check, focused, uncovered }), signal)),
        stopped,
      ]);
      win.releaseAll();
      win.msSinceUserInput();
      signal.throwIfAborted();
      giveBack();
      return { ok: true, value };
    } catch (e) {
      win.releaseAll();
      // Windows refuses input on a locked screen, so the job may fail before the guard notices the lock.
      const reason = signal.aborted ? why() : obstacle();
      if (reason === 'window_gone' || reason === 'covered' || reason === 'user_busy') giveBack(); // the user has not taken over, so the pointer goes back
      if (reason) return { ok: false, reason };
      giveBack();
      throw e;
    } finally {
      over = true;
      stop = null;
      clearInterval(guard);
      win.releaseAll();
      emit(false);
    }
  }

  async function turn<T>(windowId: number, job: (input: ForegroundInput, signal: AbortSignal) => Promise<T>, askedAt: number): Promise<TurnResult<T>> {
    const early = panics !== askedAt ? 'interrupted' : obstacle();
    if (early) return { ok: false, reason: early };
    // Subscribed only while a turn is wanted, so the real layer listens to the mouse only then.
    const off = win.onUserInput(() => stop?.('interrupted'));
    try {
      const reason = await quietMoment(windowId, askedAt);
      return reason ? { ok: false, reason } : await control(windowId, job);
    } finally { off(); }
  }

  return {
    run(windowId, job) {
      const askedAt = panics;
      const result = queue.then(() => turn(windowId, job, askedAt));
      queue = result.catch(() => {});
      return result;
    },
    panic() {
      panics++;
      if (stop) stop('interrupted'); else win.releaseAll();
    },
    onChange(cb) { listeners.add(cb); return () => { listeners.delete(cb); }; },
  };
}
