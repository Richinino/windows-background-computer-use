import { describe, expect, test } from 'vitest';
import { displayAt, pointToDip, rectToDip, pointToScreen, windowBox, type Display } from '../../src/overlay/geometry.ts';

const R = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
const laptop: Display = { screen: R(0, 0, 2880, 1800), dip: R(0, 0, 1440, 900), work: R(0, 0, 1440, 852), scale: 2 };
// A 1920x1080 monitor at 100 % left of the laptop, a 2560x1440 one at 150 % right of it, hanging lower.
const left: Display = { screen: R(-1920, -200, 1920, 1080), dip: R(-1920, -100, 1920, 1080), work: R(-1920, -100, 1920, 1040), scale: 1 };
const right: Display = { screen: R(2880, 300, 2560, 1440), dip: R(1440, 150, 1707, 960), work: R(1440, 150, 1707, 920), scale: 1.5 };
const all = [laptop, left, right];

describe('screen pixels to DIP', () => {
  test('200 % laptop alone', () => {
    expect(pointToDip({ x: 1000, y: 501 }, laptop)).toEqual({ x: 500, y: 250.5 });
    expect(rectToDip(R(100, 200, 300, 40), laptop)).toEqual(R(50, 100, 150, 20));
  });
  test('monitor left of the primary one, negative coordinates, other scale', () => {
    expect(displayAt({ x: -1, y: 0 }, all)).toBe(left);
    expect(pointToDip({ x: -1920, y: -200 }, left)).toEqual({ x: -1920, y: -100 });
    expect(rectToDip(R(-1000, 100, 200, 50), left)).toEqual(R(-1000, 200, 200, 50));
  });
  test('150 % monitor on the right starts where its DIP origin is, not at pixels divided by its scale', () => {
    expect(displayAt({ x: 2880, y: 300 }, all)).toBe(right);
    expect(pointToDip({ x: 2880 + 300, y: 300 + 150 }, right)).toEqual({ x: 1640, y: 250 });
  });
  test('there and back for every display', () => {
    for (const d of all) for (const [fx, fy] of [[0, 0], [0.3, 0.7], [0.99, 0.01]] as const) {
      const p = { x: d.screen.x + d.screen.width * fx, y: d.screen.y + d.screen.height * fy };
      const back = pointToScreen(pointToDip(p, d), d);
      expect(Math.hypot(back.x - p.x, back.y - p.y)).toBeLessThan(0.001);
    }
  });
  test('a point outside every display has no display; one on the outer edge still has one', () => {
    expect(displayAt({ x: -32000, y: -32000 }, all)).toBeNull();
    expect(displayAt({ x: 100, y: 5000 }, all)).toBeNull();
    expect(displayAt({ x: 5440, y: 900 }, all)).toBe(right);
    expect(displayAt({ x: 1, y: 1 }, [])).toBeNull();
  });
});

test('windowBox gives whole numbers that cover the drawing', () => {
  expect(windowBox(R(10.4, 20.6, 30.2, 5.1))).toEqual(R(10, 20, 31, 6));
  expect(windowBox(R(-1930.5, -110.5, 40, 40))).toEqual(R(-1931, -111, 41, 41));
});
