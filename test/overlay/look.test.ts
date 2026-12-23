import { describe, expect, test } from 'vitest';
import { DEFAULT_COLOR, safeColor } from '../../src/overlay/color.ts';
import { cursorScale, draw, glyph } from '../../src/overlay/shapes.ts';
import { boundsOf } from '../../src/overlay/geometry.ts';
import { laptop } from './fakes.ts';

test('only #rrggbb is a colour; everything else becomes the default', () => {
  for (const c of ['#00ff7f', '#ABCDEF', '#000000', '#ffffff']) expect(safeColor(c)).toBe(c.toLowerCase());
  for (const c of [undefined, null, '', 'red', '#fff', '#12345', '#1234567', '#12345g', ' #123456', '#123456 ', '#123456\n', '#123456;}*{display:none', '"/><script>', 'url(#x)', 'rgb(1,2,3)', 0x123456, ['#123456'], { toString: () => '#123456' }])
    expect(safeColor(c)).toBe(DEFAULT_COLOR);
});

const outline = (d: string) => [...d.matchAll(/[ML]([\d.-]+) ([\d.-]+)/g)].map(m => ({ x: +m[1]!, y: +m[2]! }));
describe('cursor picture', () => {
  test('is as big as the classic arrow, outline included, and the tip is its corner', () => {
    const g = glyph({ x: 1, y: 1 }), b = boundsOf(outline(g.d));
    expect(b.width + 4 * g.band).toBeGreaterThan(11); expect(b.width + 4 * g.band).toBeLessThan(14);
    expect(b.height + 4 * g.band).toBeGreaterThan(18); expect(b.height + 4 * g.band).toBeLessThan(20.5);
    expect(outline(g.d)[0]).toEqual(g.tip); expect({ x: b.x, y: b.y }).toEqual(g.tip);
  });
  test('grows with the size set in Windows, and fits its window in every direction', () => {
    const one = boundsOf(outline(glyph({ x: 1, y: 1 }).d));
    for (const k of [1, 1.5, 3, 8]) for (const x of [1, -1]) for (const y of [1, -1]) {
      const g = glyph({ x, y }, k), b = boundsOf(outline(g.d)), edge = 2 * g.band;
      expect(b.width).toBeCloseTo(one.width * k, 1); expect(b.height).toBeCloseTo(one.height * k, 1);
      expect(b.x - edge).toBeGreaterThanOrEqual(0); expect(b.y - edge).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width + edge).toBeLessThanOrEqual(g.box.width); expect(b.y + b.height + edge).toBeLessThanOrEqual(g.box.height);
    }
  });
  test('a big cursor turns away from the edge sooner', () => {
    expect(draw('pointer', { x: 1400, y: 400 }, undefined, laptop, 1).flip.x).toBe(1);
    expect(draw('pointer', { x: 1400, y: 400 }, undefined, laptop, 5).flip.x).toBe(-1);
  });
  test('CursorBaseSize as reg.exe prints it', () => {
    const reg = (v: string) => `\r\nHKEY_CURRENT_USER\\Control Panel\\Cursors\r\n    CursorBaseSize    REG_DWORD    ${v}\r\n\r\n`;
    expect(cursorScale(reg('0x20'))).toBe(1); expect(cursorScale(reg('0x30'))).toBe(1.5); expect(cursorScale(reg('0x100'))).toBe(8);
    for (const odd of ['', 'ERROR: not found', reg('0x0'), reg('0xffffffff')]) { const k = cursorScale(odd); expect(k).toBeGreaterThanOrEqual(1); expect(k).toBeLessThanOrEqual(8); }
    expect(cursorScale('')).toBe(1);
  });
});
