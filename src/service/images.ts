// Did the picture change? Used to say honestly whether a mouse action had an effect.
import type { Img, Point, Rect } from '../contract.ts';
import { decodePng, type Raster } from '../engine/png.ts';

const CELL = 8, STEP = 12; // one cell is 8 x 8 pixels; a colour difference below STEP is compression or antialiasing
export type Cells = { cols: number; rows: number; changed: Uint8Array };

/** Which cells differ. null when the pictures have different sizes and cannot be compared. */
export function diffCells(a: Raster, b: Raster): Cells | null {
  if (a.width !== b.width || a.height !== b.height) return null;
  const cols = Math.ceil(a.width / CELL), rows = Math.ceil(a.height / CELL), changed = new Uint8Array(cols * rows);
  for (let y = 0, i = 0; y < a.height; y++) for (let x = 0; x < a.width; x++, i += 3) {
    if (Math.abs(a.rgb[i]! - b.rgb[i]!) > STEP || Math.abs(a.rgb[i + 1]! - b.rgb[i + 1]!) > STEP || Math.abs(a.rgb[i + 2]! - b.rgb[i + 2]!) > STEP) {
      changed[Math.floor(y / CELL) * cols + Math.floor(x / CELL)] = 1;
    }
  }
  return { cols, rows, changed };
}

/** Share of the picture that changed between `before` and `after`, leaving out what already moved by itself between `earlier` and `before`. */
export function changedShare(earlier: Uint8Array | null, before: Uint8Array, after: Uint8Array): { share: number; moving: boolean } | null {
  const b = decodePng(before), d = diffCells(b, decodePng(after));
  if (!d) return null;
  const noise = earlier && diffCells(decodePng(earlier), b);
  let n = 0, still = 0, moving = 0;
  for (let i = 0; i < d.changed.length; i++) {
    if (noise && nearNoise(noise, i)) { moving++; continue; }
    still++;
    n += d.changed[i]!;
  }
  return { share: still ? n / d.changed.length : 0, moving: moving > d.changed.length * 0.02 };
}
/** A moving thing also touches the cells around it. */
function nearNoise(c: Cells, i: number): boolean {
  const x = i % c.cols, y = Math.floor(i / c.cols);
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < c.cols && ny < c.rows && c.changed[ny * c.cols + nx]) return true;
  }
  return false;
}

/** Geometry of an image together with where its window was. Survives a window that moves, not one that is resized. */
export type View = { origin: Point; scale: number; width: number; height: number; bounds: Rect };
export const viewOf = (i: Img, bounds: Rect): View => ({ origin: { ...i.origin }, scale: i.scale, width: i.width, height: i.height, bounds: { ...bounds } });

/** Image pixel to screen, or null when the window was resized since. */
export function toScreen(v: View, p: Point, now: Rect): Point | null {
  if (Math.abs(now.width - v.bounds.width) > 2 || Math.abs(now.height - v.bounds.height) > 2) return null;
  return { x: Math.round(v.origin.x + p.x / v.scale + now.x - v.bounds.x), y: Math.round(v.origin.y + p.y / v.scale + now.y - v.bounds.y) };
}
/** The same place in another image of the same window. */
export function between(from: View, to: View, p: Point): Point {
  const x = from.origin.x - from.bounds.x + p.x / from.scale, y = from.origin.y - from.bounds.y + p.y / from.scale;
  return { x: (x + to.bounds.x - to.origin.x) * to.scale, y: (y + to.bounds.y - to.origin.y) * to.scale };
}
