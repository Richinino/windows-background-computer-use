// Just enough PNG to crop a window capture and to notice a blacked-out 3D view: 8-bit RGB, RGBA or grey, not interlaced.
import zlib from 'node:zlib';
import type { Rect } from '../contract.ts';

/** Pixels as RGB, three bytes each. */
export type Raster = { width: number; height: number; rgb: Uint8Array };

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

export function pngSize(png: Uint8Array): { width: number; height: number } {
  const b = view(png);
  if (b.length < 24 || !b.subarray(0, 8).equals(SIGNATURE)) throw new Error('not a PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

export function decodePng(png: Uint8Array): Raster {
  const { width, height } = pngSize(png), b = view(png);
  const depth = b[24], type = b[25]!, ch = CHANNELS[type];
  if (depth !== 8 || !ch || b[28] !== 0) throw new Error(`unsupported PNG (depth ${depth}, type ${type})`);
  const idat: Buffer[] = [];
  for (let at = 8; at + 8 <= b.length;) {
    const size = b.readUInt32BE(at), name = b.toString('latin1', at + 4, at + 8);
    if (name === 'IDAT') idat.push(b.subarray(at + 8, at + 8 + size));
    if (name === 'IEND') break;
    at += size + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = width * ch;
  if (raw.length < (stride + 1) * height) throw new Error('truncated PNG');
  unfilter(raw, stride, height, ch);
  const rgb = new Uint8Array(width * height * 3), grey = ch < 3;
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0, i = y * (stride + 1) + 1; x < width; x++, i += ch) {
      rgb[o++] = raw[i]!; rgb[o++] = raw[grey ? i : i + 1]!; rgb[o++] = raw[grey ? i : i + 2]!;
    }
  }
  return { width, height, rgb };
}

/** Undoes the per-row prediction in place. */
function unfilter(raw: Buffer, stride: number, height: number, ch: number): void {
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1), f = raw[at], cur = at + 1, up = cur - stride - 1;
    for (let i = 0; i < stride; i++) {
      const left = i >= ch ? raw[cur + i - ch]! : 0, above = y ? raw[up + i]! : 0;
      let p = 0;
      if (f === 1) p = left;
      else if (f === 2) p = above;
      else if (f === 3) p = (left + above) >> 1;
      else if (f === 4) {
        const corner = y && i >= ch ? raw[up + i - ch]! : 0, q = left + above - corner;
        const a = Math.abs(q - left), c = Math.abs(q - above), d = Math.abs(q - corner);
        p = a <= c && a <= d ? left : c <= d ? above : corner;
      }
      raw[cur + i] = (raw[cur + i]! + p) & 255;
    }
  }
}

export function encodePng(r: Raster): Uint8Array {
  const stride = r.width * 3, raw = Buffer.alloc((stride + 1) * r.height);
  for (let y = 0; y < r.height; y++) { // "Up" filter: cheap, and small for screens
    const at = y * (stride + 1), src = y * stride;
    raw[at] = y ? 2 : 0;
    for (let i = 0; i < stride; i++) raw[at + 1 + i] = y ? (r.rgb[src + i]! - r.rgb[src + i - stride]!) & 255 : r.rgb[src + i]!;
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(r.width, 0); head.writeUInt32BE(r.height, 4); head[8] = 8; head[9] = 2;
  return new Uint8Array(Buffer.concat([SIGNATURE, chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 3 })), chunk('IEND', Buffer.alloc(0))]));
}
function chunk(name: string, data: Buffer): Buffer {
  const b = Buffer.alloc(data.length + 12);
  b.writeUInt32BE(data.length, 0); b.write(name, 4, 'latin1'); data.copy(b, 8);
  b.writeUInt32BE(zlib.crc32(b.subarray(4, data.length + 8)), data.length + 8);
  return b;
}

/** Cuts out `c` (whole pixels inside the image) and shrinks it by a whole factor, averaging, so that no side exceeds maxEdge. */
export function cropRaster(r: Raster, c: Rect, maxEdge = Infinity): { raster: Raster; factor: number } {
  const f = Math.max(1, Math.ceil(Math.max(c.width, c.height) / maxEdge));
  const width = Math.max(1, Math.floor(c.width / f)), height = Math.max(1, Math.floor(c.height / f)), rgb = new Uint8Array(width * height * 3);
  const w = Math.min(f, c.width), h = Math.min(f, c.height), n = w * h;
  for (let y = 0, o = 0; y < height; y++) for (let x = 0; x < width; x++) for (let k = 0; k < 3; k++) {
    let sum = 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) sum += r.rgb[((c.y + y * f + j) * r.width + c.x + x * f + i) * 3 + k]!;
    rgb[o++] = Math.round(sum / n);
  }
  return { raster: { width, height, rgb }, factor: f };
}

const CELL = 16, BLACK = 2, MIN_SHARE = 0.12;
/** True when one rectangle of at least 12 % of the window is pure black. That is what an uncapturable 3D view looks like. */
export function hasBlankRegion(r: Raster): boolean {
  const cols = Math.floor(r.width / CELL), rows = Math.floor(r.height / CELL);
  if (cols < 4 || rows < 4) return false;
  const run = new Int32Array(cols); // black cells directly above, per column
  let best = 0;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) run[x] = blackCell(r, x * CELL, y * CELL) ? run[x]! + 1 : 0;
    // Largest rectangle under the histogram; both sides must be at least 4 cells, so bars and borders do not count.
    for (let x = 0; x < cols; x++) for (let h = run[x]!, e = x; e < cols && h >= 4; h = Math.min(h, run[++e] ?? 0)) {
      if (e - x + 1 >= 4) best = Math.max(best, h * (e - x + 1));
    }
  }
  return best >= cols * rows * MIN_SHARE;
}
function blackCell(r: Raster, x0: number, y0: number): boolean {
  for (let y = y0; y < y0 + CELL; y += 3) for (let x = x0; x < x0 + CELL; x += 3) {
    const i = (y * r.width + x) * 3;
    if (r.rgb[i]! > BLACK || r.rgb[i + 1]! > BLACK || r.rgb[i + 2]! > BLACK) return false;
  }
  return true;
}

const view = (u: Uint8Array) => Buffer.from(u.buffer, u.byteOffset, u.byteLength);
