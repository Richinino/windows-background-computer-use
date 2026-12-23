import type { Button, ForegroundInput, Point, WinApi } from '../contract.ts';
import { isModifier, resolveKey } from '../win/keys.ts';

const STEP_MS = 8; // Windows timers round this up to about 15 ms, still far below the 200 ms limit
const TYPE_CHUNK = 8;
/** Overlays such as Wispr Flow let the mouse through until the pointer is over them. This gives them time to show that. */
const HOVER_MS = 60;

export type InputGuard = {
  signal: AbortSignal;
  /** Throws once the turn was stopped or has ended. Called right before every single event. */
  check(): void;
  /** Resolves when the target program has the foreground, otherwise stops the turn. */
  focused(): Promise<void>;
  /** Throws and stops the turn when a window of another program lies over the point. */
  uncovered(p: Point): void;
};

/** Real mouse and keyboard, cut into small steps so that the user can stop it anywhere. */
export function createForegroundInput(win: WinApi, guard: InputGuard): ForegroundInput {
  const { check, focused, uncovered, signal } = guard;

  const pause = async (ms: number): Promise<void> => {
    check();
    await new Promise<void>(done => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); done(); };
      const timer = setTimeout(finish, ms);
      signal.addEventListener('abort', finish);
    });
    check();
  };
  const step = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A): void => { check(); fn(...a); };
  const move = step((p: Point) => win.setCursor(p));
  const button = step((b: Button, down: boolean) => win.mouseButton(b, down));
  const key = step((k: string, down: boolean) => win.key(k, down));

  /** Whatever goes wrong inside, nothing stays pressed. */
  const action = async (fn: () => Promise<void>): Promise<void> => {
    try { check(); await focused(); await fn(); } catch (e) { win.releaseAll(); throw e; }
  };
  const holding = async (keys: string[], fn: () => Promise<void>): Promise<void> => {
    for (const k of keys) { key(k, true); await pause(STEP_MS); }
    await fn();
    for (const k of [...keys].reverse()) { key(k, false); await pause(STEP_MS); }
  };
  const place = (p: Point): Point => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error(`not a screen position: ${p.x}, ${p.y}`);
    return { x: Math.round(p.x), y: Math.round(p.y) };
  };

  return {
    click: (p, o = {}) => action(async () => {
      const at = place(p);
      const b = o.button ?? 'left';
      move(at);
      await pause(HOVER_MS);
      uncovered(at);
      await holding(o.modifiers ?? [], async () => {
        for (let i = 0; i < (o.count ?? 1); i++) {
          if (i > 0) await pause(50);
          uncovered(at);
          button(b, true);
          await pause(30);
          uncovered(at); // somebody else may have got it after all, then it must not count as done
          button(b, false);
        }
        await pause(20);
      });
    }),

    drag: (path, o = {}) => action(async () => {
      const points = path.map(place);
      const [first] = points;
      if (!first || points.length < 2) throw new Error('a drag needs at least two points');
      const legs = points.slice(1).map((to, i) => ({ from: points[i]!, to, length: Math.hypot(to.x - points[i]!.x, to.y - points[i]!.y) }));
      const total = legs.reduce((sum, l) => sum + l.length, 0) || 1;
      const duration = o.durationMs ?? Math.min(1500, Math.max(250, total));
      const b = o.button ?? 'left';
      move(first);
      await pause(HOVER_MS);
      uncovered(first);
      await holding(o.modifiers ?? [], async () => {
        uncovered(first);
        button(b, true);
        await pause(40);
        uncovered(first);
        for (const { from, to, length } of legs) {
          const ms = duration * (length / total);
          const start = performance.now();
          for (let t = STEP_MS / ms; t < 1; t = (performance.now() - start) / ms) {
            move({ x: Math.round(from.x + (to.x - from.x) * t), y: Math.round(from.y + (to.y - from.y) * t) });
            await pause(STEP_MS);
          }
          move(to);
        }
        await pause(40);
        button(b, false);
        await pause(20);
      });
    }),

    keys: combo => action(async () => {
      for (const k of combo) resolveKey(k); // an unknown name must fail before anything is pressed
      const order = [...combo.filter(isModifier), ...combo.filter(k => !isModifier(k))];
      await holding(order, async () => { await pause(20); });
    }),

    type: text => action(async () => {
      const chars = Array.from(text.replace(/\r\n?/g, '\n'));
      for (let i = 0; i < chars.length; i += TYPE_CHUNK) {
        await focused();
        check();
        win.text(chars.slice(i, i + TYPE_CHUNK).join(''));
        await pause(STEP_MS);
      }
    }),

    scroll: (p, notches) => action(async () => {
      const at = place(p);
      for (let left = Math.abs(notches); left > 0; left--) {
        check();
        uncovered(at);
        win.wheel(at, Math.sign(notches) * Math.min(1, left));
        await pause(15);
      }
      uncovered(at);
    }),
  };
}
