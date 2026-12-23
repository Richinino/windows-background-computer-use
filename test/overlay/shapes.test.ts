import { describe, expect, test } from 'vitest';
import type { Point, Rect } from '../../src/contract.ts';
import { contains, inflate, intersection, overlapArea, type Display } from '../../src/overlay/geometry.ts';
import { draw } from '../../src/overlay/shapes.ts';

const R = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const D: Display = { screen: R(0, 0, 2880, 1800), dip: R(0, 0, 1440, 900), work: R(0, 0, 1440, 852), scale: 2 };
const target = R(500, 400, 200, 24);
/** Every point a path visits (arc radii are not points, so only end points are read). */
const ends = (d: string): Point[] => [...d.matchAll(/([MLA])([^MLAZ]*)/g)].map(m => { const n = m[2]!.trim().split(/[\s,]+/).map(Number); return { x: n.at(-2)!, y: n.at(-1)! }; });
const gapTo = (p: Point, r: Rect) => Math.hypot(Math.max(0, r.x - p.x, p.x - r.x - r.width), Math.max(0, r.y - p.y, p.y - r.y - r.height));

test('underline runs under the whole text without touching it, and the cursor ends at its right end', () => {
  const s = draw('underline', target, undefined, D);
  const [a, b] = ends(s.strokes[0]!.d), cap = s.strokes[0]!.width / 2;
  expect(a!.x - cap).toBe(500); expect(b!.x + cap).toBe(700); // the round ends are part of the stroke
  expect(a!.y - s.strokes[0]!.width / 2 - 2).toBeGreaterThanOrEqual(424);
  expect((a!.y - 424) * D.scale).toBeLessThan(12);
  expect(s.pens).toEqual([[{ x: 500, y: a!.y }, { x: 700, y: a!.y }]]); expect(s.rest).toEqual({ x: 700, y: a!.y });
});
test('underline of a line at the bottom of the screen stays visible', () => {
  const s = draw('underline', R(500, 880, 200, 20), undefined, D);
  expect(ends(s.strokes[0]!.d)[0]!.y).toBeLessThanOrEqual(896);
});

describe('text on several lines', () => {
  const lines = [R(700, 200, 300, 22), R(300, 222, 700, 22), R(300, 244, 180, 22)], all = R(300, 200, 700, 66);
  test('one stroke per line, exactly as long as the line, and the cursor ends after the last one', () => {
    const s = draw('underline', all, undefined, D, 1, lines);
    expect(s.strokes).toHaveLength(3);
    s.strokes.forEach((x, i) => {
      const [a, b] = ends(x.d), cap = x.width / 2;
      expect(a!.x - cap).toBeCloseTo(lines[i]!.x); expect(b!.x + cap).toBeCloseTo(lines[i]!.x + lines[i]!.width);
    });
    expect(s.pens!.map(p => p[0].x)).toEqual([700, 300, 300]); expect(s.rest!.x).toBe(480);
  });
  test('between close lines the stroke is thin and stays in the gap, so the next line stays readable', () => {
    const s = draw('underline', all, undefined, D, 1, lines);
    s.strokes.forEach((x, i) => {
      const y = ends(x.d)[0]!.y, half = (x.width + 4 * (x.band ?? 1)) / 2, bottom = lines[i]!.y + 22;
      expect(y - half).toBeGreaterThan(bottom - 1); expect(y + half).toBeLessThan(bottom + 4);
    });
    const far = draw('underline', R(300, 200, 700, 100), undefined, D, 1, [R(300, 200, 700, 22), R(300, 260, 700, 22)]);
    expect(far.strokes[0]!.width).toBe(3);
  });
  test('a long text needs at most eight windows, all small, that hold every stroke', () => {
    const many = Array.from({ length: 30 }, (_, i) => R(200, 100 + i * 22, 900, 22));
    const s = draw('underline', R(200, 100, 900, 660), undefined, D, 1, many);
    expect(s.strokes).toHaveLength(30); expect(s.tiles.length).toBeLessThanOrEqual(8);
    for (const x of s.strokes) for (const p of ends(x.d)) expect(s.tiles.some(t => contains(t, p))).toBe(true);
    for (const t of s.tiles) expect(t.width * t.height).toBeLessThan(0.3 * 1440 * 900);
  });
  test('the other shapes take them together, and a tip touches real text, not the empty end of a line', () => {
    for (const shape of ['circle', 'box'] as const) for (const p of ends(draw(shape, all, undefined, D, 1, lines).strokes[0]!.d)) expect(contains(all, p)).toBe(false);
    const tip = draw('pointer', all, undefined, D, 1, lines).rest!; expect(contains(lines[2]!, tip)).toBe(true);
    const arrow = draw('arrow', all, undefined, D, 1, lines).tip!; expect(arrow.x).toBe(850); expect(arrow.y).toBeCloseTo(197);
  });
});

describe('highlight', () => {
  const lines = [R(700, 200, 300, 22), R(300, 222, 700, 22), R(300, 244, 180, 22)], all = R(300, 200, 700, 66);
  test('one band per line that covers the line and reaches at most 1 DIP further, in one window', () => {
    const s = draw('highlight', all, undefined, D, 1, lines);
    expect(s.bands).toHaveLength(3); expect(s.strokes).toEqual([]);
    s.bands!.forEach((b, i) => {
      expect(b.x).toBe(lines[i]!.x - 1); expect(b.x + b.width).toBe(lines[i]!.x + lines[i]!.width + 1);
      expect(b.y).toBe(lines[i]!.y); expect(b.height).toBe(22);
    });
    // Two windows that share a place would make the marker darker there.
    expect(s.tiles).toHaveLength(1);
    for (const b of s.bands!) { expect(contains(s.tiles[0]!, b)).toBe(true); expect(contains(s.tiles[0]!, { x: b.x + b.width, y: b.y + b.height })).toBe(true); }
  });
  test('the pen goes over each line from left to right and rests after the last word', () => {
    const s = draw('highlight', all, undefined, D, 1, lines);
    expect(s.pens!.map(([a, b]) => [a.x, b.x])).toEqual([[700, 1000], [300, 1000], [300, 480]]);
    expect(s.rest).toEqual(s.pens![2]![1]); expect(s.rest!.y).toBe(266);
  });
  test('bands never lie over each other, even when the lines do', () => {
    const over = [R(300, 200, 700, 30), R(300, 222, 700, 30), R(300, 244, 180, 30)], s = draw('highlight', R(300, 200, 700, 74), undefined, D, 1, over);
    expect(s.bands).toHaveLength(3);
    s.bands!.forEach((a, i) => { expect(a.height).toBeGreaterThan(15); s.bands!.slice(i + 1).forEach(b => expect(overlapArea(a, b)).toBe(0)); });
    const side = draw('highlight', R(300, 200, 200, 22), undefined, D, 1, [R(300, 200, 101, 22), R(400, 201, 100, 22)]).bands!;
    expect(overlapArea(side[0]!, side[1]!)).toBe(0); expect(side[1]!.height).toBe(22);
    expect(draw('highlight', all, undefined, D, 1, [lines[1]!, lines[1]!]).bands).toHaveLength(1);
  });
  test('without lines it covers the place itself, and a mere point gets a short band', () => {
    expect(draw('highlight', target, undefined, D).bands).toEqual([R(499, 400, 202, 24)]);
    const b = draw('highlight', { x: 500, y: 400 }, undefined, D).bands![0]!; expect(contains(b, { x: 500, y: 400 })).toBe(true); expect(b.width).toBeLessThan(100);
  });
});

describe('circle and box', () => {
  test('a small icon gets an ellipse that encloses its corners', () => {
    const icon = R(100, 100, 40, 32);
    const d = draw('circle', icon, undefined, D).strokes[0]!.d;
    const [rx, ry] = /A([\d.]+) ([\d.]+)/.exec(d)!.slice(1).map(Number);
    expect((20 / rx!) ** 2 + (16 / ry!) ** 2).toBeLessThan(1);
  });
  test('a wide field gets a rounded rectangle around it instead of an ellipse through it', () => {
    const s = draw('circle', R(100, 100, 400, 24), undefined, D);
    const pts = ends(s.strokes[0]!.d);
    expect(pts.every(p => !contains(R(100, 100, 400, 24), p))).toBe(true);
    expect(pts.length).toBeGreaterThan(5);
  });
  test('a small drawing is one small window; a big one is a frame of thin windows with a free middle', () => {
    expect(draw('box', target, undefined, D).tiles).toHaveLength(1);
    const big = R(200, 100, 1000, 700);
    for (const shape of ['box', 'circle'] as const) {
      const { tiles } = draw(shape, big, undefined, D);
      expect(tiles).toHaveLength(4);
      for (const t of tiles) expect(intersection(t, inflate(big, -50))).toBeNull();
      for (const p of ends(draw(shape, big, undefined, D).strokes[0]!.d)) expect(tiles.some(t => contains(t, p))).toBe(true);
    }
  });
  test('a maximised window is framed on its display, not outside it', () => {
    const s = draw('box', R(-8, -8, 1456, 916), undefined, D);
    for (const p of ends(s.strokes[0]!.d)) expect(contains(D.dip, p)).toBe(true);
  });
  test('no drawing ever has a window as big as the display', () => {
    for (const shape of ['pointer', 'underline', 'circle', 'box', 'arrow'] as const)
      for (const r of [target, D.dip, R(0, 0, 1440, 30), R(0, 0, 3, 900)])
        for (const t of draw(shape, r, shape === 'arrow' ? [{ x: 5, y: 5 }, { x: 1400, y: 890 }] : undefined, D).tiles)
          expect(t.width * t.height).toBeLessThan(0.3 * 1440 * 900);
  });
});

describe('tip of pointer and arrow', () => {
  const spots: (Point | Rect)[] = [target, { x: 720, y: 450 }, { x: 0, y: 0 }, { x: 1439, y: 899 }, R(0, 0, 80, 20), R(1300, 870, 140, 30), R(1400, 300, 40, 40), R(600, 0, 200, 20), R(100, 100, 900, 600)];
  test.each(spots)('lands within 10 px of %j', at => {
    const r = 'width' in at ? at : { ...at, width: 0, height: 0 };
    const p = draw('pointer', at, undefined, D);
    expect(gapTo(p.rest!, r) * D.scale).toBeLessThanOrEqual(10);
    const a = draw('arrow', at, undefined, D);
    expect(gapTo(a.tip!, r) * D.scale).toBeLessThanOrEqual(10);
    expect(contains(D.dip, a.tail!)).toBe(true);
  });
  test('the arrow stands beside the control, not on it', () => {
    const a = draw('arrow', target, undefined, D);
    for (const s of a.strokes) for (const p of ends(s.d)) expect(contains(target, p)).toBe(false);
  });
  test('an arrow with a path starts at the first point, follows it, and uses several small windows', () => {
    const a = draw('arrow', target, [{ x: 50, y: 800 }, { x: 50, y: 412 }], D);
    expect(a.tail).toEqual({ x: 50, y: 800 });
    expect(a.tip!.x).toBeLessThan(500); expect(a.tip!.y).toBeCloseTo(412);
    expect(a.tiles.length).toBeGreaterThan(1); expect(a.tiles.length).toBeLessThanOrEqual(6);
  });
});

test('the cursor picture turns away from the screen edge', () => {
  expect(draw('pointer', { x: 10, y: 10 }, undefined, D).flip).toEqual({ x: 1, y: 1 });
  expect(draw('pointer', { x: 1435, y: 895 }, undefined, D).flip).toEqual({ x: -1, y: -1 });
});
