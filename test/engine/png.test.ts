import zlib from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { cropRaster, decodePng, encodePng, hasBlankRegion, pngSize, type Raster } from '../../src/engine/png.ts';
import { paint } from './paint.ts';

const noisy = (w: number, h: number) => paint(w, h, (x, y) => [(x * 7 + y) & 255, (y * 13) & 255, (x ^ y) & 255]);

test('what is written reads back the same', () => {
  const r = noisy(37, 23), png = encodePng(r);
  expect(pngSize(png)).toEqual({ width: 37, height: 23 });
  expect(decodePng(png)).toEqual(r);
});
test('reads all five row filters and drops alpha', () => {
  // Every row holds the same picture, each stored with a different filter.
  const w = 5, h = 5, ch = 4, px = (x: number, y: number, k: number) => k === 3 ? 255 : (x * 31 + y * 17 + k * 5) & 255;
  const raw: number[] = [];
  for (let y = 0; y < h; y++) {
    raw.push(y);
    for (let x = 0; x < w; x++) for (let k = 0; k < ch; k++) {
      const a = x ? px(x - 1, y, k) : 0, b = y ? px(x, y - 1, k) : 0, c = x && y ? px(x - 1, y - 1, k) : 0;
      const q = a + b - c, d = [Math.abs(q - a), Math.abs(q - b), Math.abs(q - c)] as const;
      const paeth = d[0] <= d[1] && d[0] <= d[2] ? a : d[1] <= d[2] ? b : c;
      raw.push((px(x, y, k) - [0, a, b, (a + b) >> 1, paeth][y]! + 256) & 255);
    }
  }
  const good = Buffer.from(encodePng(paint(w, h, () => [0, 0, 0])));
  good[25] = 6;
  const data = zlib.deflateSync(Buffer.from(raw)), size = Buffer.alloc(4); size.writeUInt32BE(data.length);
  const png = Buffer.concat([good.subarray(0, 33), size, Buffer.from('IDAT'), data, Buffer.alloc(4), good.subarray(-12)]);
  expect(decodePng(png)).toEqual(paint(w, h, (x, y) => [px(x, y, 0), px(x, y, 1), px(x, y, 2)]));
});
test('crop cuts exact pixels and shrinks by a whole factor', () => {
  const r = noisy(100, 80), c = cropRaster(r, { x: 10, y: 20, width: 30, height: 40 });
  expect(c.factor).toBe(1);
  const at = (q: Raster, x: number, y: number) => [...q.rgb.subarray((y * q.width + x) * 3, (y * q.width + x) * 3 + 3)];
  expect(at(c.raster, 0, 0)).toEqual(at(r, 10, 20));
  expect(at(c.raster, 29, 39)).toEqual(at(r, 39, 59));
  const s = cropRaster(paint(100, 80, x => x < 50 ? [0, 0, 0] : [200, 200, 200]), { x: 0, y: 0, width: 100, height: 80 }, 50);
  expect([s.factor, s.raster.width, s.raster.height]).toEqual([2, 50, 40]);
  expect([at(s.raster, 24, 0), at(s.raster, 25, 0)]).toEqual([[0, 0, 0], [200, 200, 200]]);
});
describe('blank region', () => {
  const inside = (x: number, y: number) => x >= 100 && x < 500 && y >= 100 && y < 350;
  test('a black 3D view in a drawn window', () => expect(hasBlankRegion(paint(640, 480, (x, y) => inside(x, y) ? [0, 0, 0] : [240, 240, 240]))).toBe(true));
  test('dark theme is not black', () => expect(hasBlankRegion(paint(640, 480, (x, y) => inside(x, y) ? [18, 18, 18] : [30, 30, 30]))).toBe(false));
  test('a drawn view on black is not blank', () => expect(hasBlankRegion(paint(640, 480, (x, y) => inside(x, y) ? ((x >> 4) + (y >> 4)) % 5 ? [0, 0, 0] : [90, 200, 90] : [240, 240, 240]))).toBe(false));
  test('small black areas and thin bars do not count', () => {
    expect(hasBlankRegion(paint(640, 480, (x, y) => x < 128 && y < 96 ? [0, 0, 0] : [240, 240, 240]))).toBe(false);
    expect(hasBlankRegion(paint(640, 480, (_, y) => y < 48 ? [0, 0, 0] : [240, 240, 240]))).toBe(false);
  });
});
