// Derived from screen-mcp-overlay (src/shared/layout.ts: placeCaptions, dockStrip), Copyright 2026 XelQore, Apache-2.0.
// Changed: one caption at a time, several measured widths, three alignments per side, a corner as the last resort.
import type { Point, Rect } from '../contract.ts';
import { asRect, clampBox, inflate, overlapArea, type Display, type Size } from './geometry.ts';
import type { Drawing } from './shapes.ts';

const GAP = 6, MARGIN = 8;

/**
 * Where the caption goes. `sizes` are the same text wrapped to several widths, best first; `size` says which one won.
 * It never covers the target while there is any free side. Order: above, right, left, below. Below comes last because
 * menus open downwards from the control being pointed at.
 */
export function captionFor(sizes: Size[], at: Point | Rect, g: Drawing, d: Display, others: Rect[] = []): { box: Rect; size: number } {
  const r = asRect(at);
  // Around a bare point keep a little of the unknown control visible.
  const target = r.width > 0 && r.height > 0 ? r : inflate(r, 12);
  const obstacles = [...g.covers, ...others];
  // The words belong to the arrow's tail: the arrow runs from them to the thing they describe.
  const anchor = g.tail ? { x: g.tail.x - 2, y: g.tail.y - 2, width: 4, height: 4 } : g.covers.reduce(union, target);
  let best = { box: { x: 0, y: 0, width: 0, height: 0 }, size: 0 }, bestCost = Infinity;
  for (const [size, { width, height }] of sizes.entries()) {
    const boxes = [...around(anchor, width, height), ...(anchor === target ? [] : around(target, width, height)), ...corners({ width, height }, d.work, MARGIN)];
    for (const [i, b] of boxes.entries()) {
      const box = clampBox(b, d.work, MARGIN);
      const cost = overlapArea(box, target) * 100 + obstacles.reduce((c, o) => c + overlapArea(box, o), 0) * 4 + size * 40 + i;
      if (cost < bestCost) { best = { box, size }; bestCost = cost; }
    }
  }
  return best;
}
function around(t: Rect, w: number, h: number): Rect[] {
  const xs = [t.x + (t.width - w) / 2, t.x, t.x + t.width - w], ys = [t.y + (t.height - h) / 2, t.y, t.y + t.height - h];
  const box = (x: number, y: number): Rect => ({ x, y, width: w, height: h });
  return [
    ...xs.map(x => box(x, t.y - h - GAP)), ...ys.map(y => box(t.x + t.width + GAP, y)),
    ...ys.map(y => box(t.x - w - GAP, y)), ...xs.map(x => box(x, t.y + t.height + GAP)),
  ];
}
function corners({ width, height }: Size, v: Rect, m: number): Rect[] {
  const x = v.x + v.width - width - m, y = v.y + v.height - height - m;
  return [{ x, y }, { x, y: v.y + m }, { x: v.x + m, y }, { x: v.x + m, y: v.y + m }].map(p => ({ ...p, width, height }));
}
function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** The question goes to a corner, where Windows shows notifications, so it never takes clicks meant for the middle. */
export function dockAsk(size: Size, d: Display, avoid: Rect[]): Rect {
  const cost = (b: Rect) => avoid.reduce((c, o) => c + overlapArea(b, inflate(o, 8)), 0);
  const all = corners(size, d.work, 16).map(b => clampBox(b, d.work));
  return all.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}
