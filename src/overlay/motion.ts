import type { Point } from '../contract.ts';

/** distance in DIP */
export const flightMs = (distance: number): number => 1000 * Math.max(0.35, Math.min(0.7, 0.35 + distance / 700));
export function ease(p: number): number {
  const t = Math.max(0, Math.min(1, p));
  return t * t * (3 - 2 * t);
}
/** Quadratic Bézier from a to b whose control point is lifted above the middle. `scale` is pixels per DIP. */
export function flight(a: Point, b: Point, scale = 1): (t: number) => Point {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - Math.min(0.22 * d, 90 * scale) };
  return t => {
    if (t <= 0) return { ...a };
    if (t >= 1) return { ...b };
    const u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y };
  };
}

/** How long a drawing stays: 4 s plus 70 ms per character, 10 to 30 s. Kept ones end after 15 minutes. */
export const autoHideMs = (text: string | undefined, keep: boolean): number =>
  keep ? 900_000 : Math.max(10_000, Math.min(30_000, 4000 + (text?.length ?? 0) * 70));

/** Underlining line by line: when each stroke starts, how long it takes, and where the pen is after `ms`. */
export function penPlan(pens: [Point, Point][]): { strokes: { delay: number; ms: number }[]; total: number; at: (ms: number) => Point } {
  const HOP = 140, MAX = 2500;
  const own = pens.map(([a, b]) => Math.max(250, Math.min(600, (b.x - a.x) / 0.9)));
  const k = Math.min(1, MAX / (own.reduce((s, x) => s + x, 0) + HOP * (pens.length - 1)));
  let t = 0;
  const strokes = own.map(ms => { const s = { delay: t, ms: ms * k }; t += (ms + HOP) * k; return s; });
  const between = (a: Point, b: Point, p: number): Point => ({ x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p });
  return {
    strokes, total: t - HOP * k,
    at: ms => {
      for (const [i, s] of strokes.entries()) {
        const [a, b] = pens[i]!;
        if (ms < s.delay) { const before = strokes[i - 1]!, end = before.delay + before.ms; return between(pens[i - 1]![1], a, ease((ms - end) / (s.delay - end))); }
        if (ms <= s.delay + s.ms) return between(a, b, Math.min(1, (ms - s.delay) / s.ms));
      }
      return { ...pens.at(-1)![1] };
    },
  };
}
