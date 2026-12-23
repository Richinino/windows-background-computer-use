import { expect, test } from 'vitest';
import { autoHideMs, ease, flight, flightMs, penPlan } from '../../src/overlay/motion.ts';

test('flight time is 0.35 s plus distance / 700, at most 0.7 s', () => {
  expect(flightMs(0)).toBe(350);
  expect(flightMs(140)).toBeCloseTo(550);
  expect(flightMs(5000)).toBe(700);
});
test('easing p²(3 − 2p) starts and ends still', () => {
  expect([ease(-1), ease(0), ease(0.5), ease(1), ease(2)]).toEqual([0, 0, 0.5, 1, 1]);
  expect(ease(0.25)).toBeCloseTo(0.15625);
});
test('the path starts and ends exactly, and rises by half the lift of its control point', () => {
  const f = flight({ x: -500, y: 100 }, { x: -300, y: 100 });
  expect(f(0)).toEqual({ x: -500, y: 100 }); expect(f(1)).toEqual({ x: -300, y: 100 });
  expect(f(0.5).x).toBeCloseTo(-400); expect(f(0.5).y).toBeCloseTo(100 - 0.22 * 200 / 2);
});
test('lift is at most 90 DIP, which is 180 px on the 200 % laptop', () => {
  expect(flight({ x: 0, y: 900 }, { x: 2800, y: 900 })(0.5).y).toBeCloseTo(900 - 45);
  expect(flight({ x: 0, y: 900 }, { x: 2800, y: 900 }, 2)(0.5).y).toBeCloseTo(900 - 90);
});
test('drawings stay long enough to read and always end', () => {
  expect(autoHideMs(undefined, false)).toBe(10_000);
  expect(autoHideMs('x'.repeat(200), false)).toBe(18_000);
  expect(autoHideMs('x'.repeat(5000), false)).toBe(30_000);
  expect(autoHideMs('krátky', true)).toBe(900_000);
});
test('lines are drawn one after the other, a long text not longer than 2.5 s', () => {
  const L = (y: number, w: number) => [{ x: 0, y }, { x: w, y }] as [{ x: number; y: number }, { x: number; y: number }];
  const p = penPlan([L(10, 450), L(30, 450)]);
  expect(p.strokes[0]).toEqual({ delay: 0, ms: 500 }); expect(p.strokes[1]!.delay).toBeGreaterThan(500); expect(p.total).toBe(p.strokes[1]!.delay + p.strokes[1]!.ms);
  expect(p.at(0)).toEqual({ x: 0, y: 10 }); expect(p.at(250).x).toBeCloseTo(225); expect(p.at(p.total)).toEqual({ x: 450, y: 30 });
  const hop = p.at((500 + p.strokes[1]!.delay) / 2); expect(hop.y).toBeGreaterThan(10); expect(hop.y).toBeLessThan(30);
  const many = penPlan(Array.from({ length: 30 }, (_, i) => L(i * 20, 900))); expect(many.total).toBeLessThanOrEqual(2500.01);
});
