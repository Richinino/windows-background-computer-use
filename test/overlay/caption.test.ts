import { describe, expect, test } from 'vitest';
import type { Point, Rect } from '../../src/contract.ts';
import { captionFor, dockAsk } from '../../src/overlay/caption.ts';
import { asRect, contains, overlapArea, type Display } from '../../src/overlay/geometry.ts';
import { draw } from '../../src/overlay/shapes.ts';

const R = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const D: Display = { screen: R(0, 0, 2880, 1800), dip: R(0, 0, 1440, 900), work: R(0, 0, 1440, 852), scale: 2 };
const L: Display = { screen: R(-1920, -200, 1920, 1080), dip: R(-1920, -200, 1920, 1080), work: R(-1920, -200, 1920, 1040), scale: 1 };
const sizes = [{ width: 340, height: 60 }, { width: 260, height: 84 }, { width: 200, height: 108 }];
const inside = (b: Rect, v: Rect) => contains(v, b) && contains(v, { x: b.x + b.width, y: b.y + b.height });

describe('caption', () => {
  const spots: [Display, Point | Rect][] = [
    [D, R(500, 400, 200, 24)], [D, R(0, 0, 1440, 30)], [D, R(0, 830, 1440, 60)], [D, R(0, 0, 300, 900)], [D, R(1240, 0, 200, 900)],
    [D, R(1400, 300, 40, 40)], [D, R(1380, 865, 40, 30)], [D, R(0, 0, 30, 30)], [D, { x: 720, y: 450 }], [D, { x: 1439, y: 899 }],
    [D, R(220, 0, 1000, 852)], [L, R(-1900, -190, 100, 30)], [L, { x: -5, y: 800 }],
  ];
  test.each(spots.flatMap(([d, at]) => (['pointer', 'underline', 'circle', 'arrow', 'box'] as const).map(s => [s, at, d] as const)))(
    '%s at %j: never on the target, always on the display', (shape, at, d) => {
      const g = draw(shape, at, undefined, d), c = captionFor(sizes, at, g, d);
      expect(inside(c.box, d.work)).toBe(true);
      const r = asRect(at);
      expect(r.width ? overlapArea(c.box, r) : Number(contains(c.box, r))).toBe(0);
    });
  test('prefers the wide form above a control in the middle and stays close to it', () => {
    const t = R(500, 400, 200, 24), c = captionFor(sizes, t, draw('underline', t, undefined, D), D);
    expect(c.size).toBe(0);
    expect(c.box.y + c.box.height).toBeLessThanOrEqual(400); expect(400 - c.box.y - c.box.height).toBeLessThanOrEqual(12);
  });
  test('takes a narrower form when only a narrow strip is free', () => {
    const t = R(220, 0, 1220, 852), c = captionFor(sizes, t, draw('box', t, undefined, D), D);
    expect(c.size).toBe(2);
  });
  test('stands at the tail of an arrow', () => {
    const t = R(500, 400, 200, 24), g = draw('arrow', t, undefined, D), c = captionFor(sizes, t, g, D);
    expect(c.box.y + c.box.height).toBeLessThanOrEqual(g.tail!.y); expect(g.tail!.y - c.box.y - c.box.height).toBeLessThan(16);
  });
  test('also stays off drawings that are still on screen', () => {
    const t = R(500, 400, 200, 24), g = draw('underline', t, undefined, D);
    const kept = captionFor(sizes, t, g, D).box;
    expect(overlapArea(captionFor(sizes, t, g, D, [kept]).box, kept)).toBe(0);
  });
  test('a target that fills the display gets its caption in a corner, not in the middle', () => {
    const c = captionFor(sizes, D.dip, draw('box', D.dip, undefined, D), D);
    expect(contains(c.box, { x: 720, y: 450 })).toBe(false);
    expect(inside(c.box, D.work)).toBe(true);
  });
});

describe('question window', () => {
  test('sits in the bottom right corner above the taskbar', () => {
    expect(dockAsk({ width: 360, height: 140 }, D, [])).toEqual(R(1064, 696, 360, 140));
  });
  test('moves to another corner when a drawing is there, never to the middle', () => {
    const b = dockAsk({ width: 360, height: 140 }, D, [R(1200, 700, 100, 50)]);
    expect(overlapArea(b, R(1200, 700, 100, 50))).toBe(0);
    expect(contains(b, { x: 720, y: 426 })).toBe(false);
  });
});
