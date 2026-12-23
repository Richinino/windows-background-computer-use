import type { Raster } from '../../src/engine/png.ts';
export function paint(width: number, height: number, at: (x: number, y: number) => readonly [number, number, number]): Raster {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++) for (const v of at(x, y)) rgb[o++] = v;
  return { width, height, rgb };
}
