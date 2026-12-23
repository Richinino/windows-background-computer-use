// Derived from screen-mcp-overlay (src/renderer/overlay/overlay.ts, src/shared/layout.ts, src/shared/palette.ts),
// Copyright 2026 XelQore, Apache-2.0. Changed: SVG paths instead of canvas calls, underline and cursor added,
// rings enclose their target, arrows place themselves, big frames are split into thin windows.
import type { Point, PointRequest, Rect } from '../contract.ts';
import { asRect, boundsOf, centre, clampPoint, inflate, intersection, type Display } from './geometry.ts';

/** `band` scales the dark and light lines around the colour; 1 when missing. */
export type Stroke = { d: string; width: number; fill?: boolean; band?: number };
/** Everything in global DIP. */
export type Drawing = {
  strokes: Stroke[];
  /** See-through marker, one per line of text, never over each other. */
  bands?: Rect[];
  /** One small window per tile; each paints its part of the same strokes. */
  tiles: Rect[];
  /** What a caption must stay off, the target first when it is small enough to matter. */
  covers: Rect[];
  /** The cursor follows these lines, one per stroke or band, while they are drawn, and stays at `rest`. No `rest`: no cursor. */
  pens?: [Point, Point][]; rest?: Point; flip: Point;
  tip?: Point; tail?: Point;
};

const WIDTH = 3;
/** Room for the stroke with its two bands and antialiasing. */
const EDGE = 5;
/** For a long text; its lines then share windows. */
const MAX_TILES = 8;
const ARROW = 56, HEAD = 14;
/** Room an arrow leaves for its caption, so that both fit on the display. */
const CAPTION_ROOM = { width: 180, height: 60 };
/** The classic Windows arrow without its outline. With it the picture is 13 x 19.5 DIP, like the usual cursor. */
const ARROW_PICTURE = [[0, 0], [0, 14], [3.2, 11], [5.6, 16.5], [8, 15.5], [5.6, 10.1], [10, 10]] as const;
const PICTURE = { width: 10, height: 16.5 }, BAND = 0.75;

/** Reads what reg.exe says about CursorBaseSize: 32 is the default size, 256 the largest that Windows offers. */
export function cursorScale(reg: string): number {
  const size = parseInt(/CursorBaseSize\s+REG_DWORD\s+(0x[0-9a-f]+)/i.exec(reg)?.[1] ?? '32');
  return Math.max(32, Math.min(256, size)) / 32;
}

const n = (v: number): string => String(Math.round(v * 100) / 100);
const at2 = (p: Point): string => `${n(p.x)} ${n(p.y)}`;
const line = (points: Point[]): string => points.map((p, i) => `${i ? 'L' : 'M'}${at2(p)}`).join('');

/**
 * The cursor picture in its own window: `tip` is where it points, `flip` mirrors it away from a screen edge,
 * `k` is the user's cursor size (1 = default).
 */
export function glyph(flip: Point, k = 1): { d: string; box: { width: number; height: number }; tip: Point; band: number } {
  const edge = Math.ceil(2 * BAND * k + 1), box = { width: Math.ceil(PICTURE.width * k) + 2 * edge, height: Math.ceil(PICTURE.height * k) + 2 * edge };
  const tip = { x: flip.x > 0 ? edge : box.width - edge, y: flip.y > 0 ? edge : box.height - edge };
  return { d: `${line(ARROW_PICTURE.map(([x, y]) => ({ x: tip.x + x * k * flip.x, y: tip.y + y * k * flip.y })))}Z`, box, tip, band: BAND * k };
}
function flipFor(tip: Point, d: Display, k: number): Point {
  const { box } = glyph({ x: 1, y: 1 }, k);
  return { x: tip.x + box.width > d.dip.x + d.dip.width ? -1 : 1, y: tip.y + box.height > d.dip.y + d.dip.height ? -1 : 1 };
}
const glyphRect = (tip: Point, f: Point, k: number): Rect => {
  const width = PICTURE.width * k, height = PICTURE.height * k;
  return { x: f.x > 0 ? tip.x : tip.x - width, y: f.y > 0 ? tip.y : tip.y - height, width, height };
};

function pointer(r: Rect, d: Display, k: number, lines: Rect[]): Drawing {
  const c = centre(r), bottom = r.y + r.height;
  let tip = c;
  // On a control the tip touches its lower (or upper) edge from inside, so the picture hangs beside the label.
  if (r.height > 0 && Math.min(r.width, r.height) <= 120) {
    const below = bottom - 2 + glyph({ x: 1, y: 1 }, k).box.height <= d.dip.y + d.dip.height;
    tip = below ? { x: centre(lines.at(-1) ?? r).x, y: Math.max(c.y, bottom - 2) } : { x: centre(lines[0] ?? r).x, y: Math.min(c.y, r.y + 2) };
    if (!below) { const flip = { ...flipFor(tip, d, k), y: -1 }; return { strokes: [], tiles: [], covers: [glyphRect(tip, flip, k)], rest: tip, flip }; }
  }
  const flip = flipFor(tip, d, k);
  return { strokes: [], tiles: [], covers: [glyphRect(tip, flip, k)], rest: tip, flip };
}

function underline(r: Rect, d: Display, k: number, lines: Rect[]): Drawing {
  const texts = lines.length ? lines : [r.width > 0 ? r : { x: r.x - 40, y: r.y - 8, width: 80, height: 16 }];
  const below = (t: Rect) => t.y + t.height;
  // Lines of a paragraph touch each other: a full stroke would run through the tops of the next line.
  const tight = texts.some((t, i) => texts.slice(i + 1).some(u => u.y - below(t) < 8 && u.y > t.y));
  const width = tight ? 2 : WIDTH, band = tight ? 0.4 : 1, gap = tight ? 1.3 : WIDTH / 2 + 2.5;
  const left = d.dip.x + EDGE, right = d.dip.x + d.dip.width - EDGE;
  const pens = texts.map((t): [Point, Point] => {
    const y = Math.min(below(t) + gap, d.dip.y + d.dip.height - EDGE), x = Math.min(Math.max(t.x, left), right);
    return [{ x, y }, { x: Math.max(x, Math.min(t.x + t.width, right)), y }];
  });
  // The round ends count: colour from the first to the last pixel of the text and no further.
  const strokes = pens.map(([a, b]) => { const cap = Math.min(width, b.x - a.x) / 2; return { d: line([{ ...a, x: a.x + cap }, { ...b, x: b.x - cap }]), width, band }; });
  const per = Math.ceil(pens.length / MAX_TILES), tiles: Rect[] = [];
  for (let i = 0; i < pens.length; i += per) tiles.push(inflate(boundsOf(pens.slice(i, i + per).flat()), EDGE));
  const rest = pens.at(-1)![1], flip = flipFor(rest, d, k);
  return { strokes, tiles, covers: [...tiles, glyphRect(rest, flip, k)], pens, rest, flip };
}

/** Rectangles of neighbouring lines may overlap. Each place gets the marker once, otherwise it would be darker there. */
function apart(texts: Rect[]): Rect[] {
  const out: Rect[] = [];
  for (const t of texts) {
    let b = { ...t };
    for (const a of out) {
      const i = intersection(a, b);
      if (!i) continue;
      if (i.width >= b.width - 0.01 && i.height >= b.height - 0.01) { b = { ...b, width: 0 }; break; }
      const [from, size] = i.height <= i.width ? ['y', 'height'] as const : ['x', 'width'] as const;
      const [first, second] = a[from] <= b[from] ? [a, b] : [b, a], cut = i[from] + i[size] / 2, end = second[from] + second[size];
      first[size] = cut - first[from]; second[from] = cut; second[size] = end - cut;
    }
    if (b.width > 0 && b.height > 0) out.push(b);
  }
  return out;
}
function highlight(r: Rect, d: Display, k: number, lines: Rect[]): Drawing {
  const texts = lines.length ? lines : [r.width > 0 && r.height > 0 ? r : { x: r.x - Math.max(0, 80 - r.width) / 2, y: r.y - Math.max(0, 20 - r.height) / 2, width: Math.max(80, r.width), height: Math.max(20, r.height) }];
  const seen = texts.map(t => intersection({ ...t, x: t.x - 1, width: t.width + 2 }, d.dip)).filter(t => t !== null);
  const bands = apart(seen.length ? seen : [{ ...clampPoint(r, inflate(d.dip, -10)), width: 10, height: 10 }]);
  // At the lower edge, so that the picture of the cursor hangs below the line and not over its words.
  const pens = bands.map((b): [Point, Point] => [{ x: b.x + 1, y: b.y + b.height }, { x: b.x + b.width - 1, y: b.y + b.height }]);
  const rest = pens.at(-1)![1], flip = flipFor(rest, d, k);
  // One window for all: where two see-through windows meet, the marker would be painted twice.
  const all = inflate(boundsOf(bands.flatMap(b => [b, { x: b.x + b.width, y: b.y + b.height }])), EDGE);
  return { strokes: [], bands, tiles: [all], covers: [...bands, glyphRect(rest, flip, k)], pens, rest, flip };
}

function ring(shape: 'circle' | 'box', r: Rect, d: Display, k: number): Drawing {
  const long = Math.max(r.width, r.height), short = Math.min(r.width, r.height);
  const room = inflate(d.dip, -EDGE);
  if (shape === 'circle' && long <= 1.6 * Math.max(1, short) && short <= 160 || long === 0) {
    // √2 makes the ellipse pass outside the corners instead of cutting through them.
    const c = centre(r), rx = Math.max(16, r.width * Math.SQRT1_2 + 5), ry = Math.max(16, r.height * Math.SQRT1_2 + 5);
    const q = Math.SQRT1_2, a = { x: c.x + rx * q, y: c.y + ry * q }, b = { x: c.x - rx * q, y: c.y - ry * q };
    const arc = `A${n(rx)} ${n(ry)} 0 0 1 `;
    const box = inflate({ x: c.x - rx, y: c.y - ry, width: 2 * rx, height: 2 * ry }, EDGE);
    const rest = clampPoint(a, room), flip = flipFor(rest, d, k);
    return { strokes: [{ d: `M${at2(a)}${arc}${at2(b)}${arc}${at2(a)}Z`, width: WIDTH }], tiles: [box], covers: [box, glyphRect(rest, flip, k)], rest, flip };
  }
  const pad = shape === 'circle' ? 8 : 5;
  const b = intersection(inflate(r, pad), room) ?? inflate({ ...clampPoint(centre(r), room), width: 0, height: 0 }, 1);
  const rad = Math.min(shape === 'circle' ? 3.4 * pad : 6, b.width / 2, b.height / 2);
  const x2 = b.x + b.width, y2 = b.y + b.height, arc = `A${n(rad)} ${n(rad)} 0 0 1 `;
  const P = (x: number, y: number) => at2({ x, y });
  const path = `M${P(x2 - rad, y2)}L${P(b.x + rad, y2)}${arc}${P(b.x, y2 - rad)}L${P(b.x, b.y + rad)}${arc}${P(b.x + rad, b.y)}`
    + `L${P(x2 - rad, b.y)}${arc}${P(x2, b.y + rad)}L${P(x2, y2 - rad)}${arc}${P(x2 - rad, y2)}Z`;
  const o = inflate(b, EDGE), t = rad + 2 * EDGE;
  const whole = o.width * o.height <= 0.2 * d.dip.width * d.dip.height || o.height <= 2 * t || o.width <= 2 * t;
  const tiles = whole ? [o] : [
    { ...o, height: t }, { ...o, y: o.y + o.height - t, height: t },
    { x: o.x, y: o.y + t, width: t, height: o.height - 2 * t }, { x: o.x + o.width - t, y: o.y + t, width: t, height: o.height - 2 * t },
  ];
  const rest = { x: x2 - rad * (1 - Math.SQRT1_2), y: y2 - rad * (1 - Math.SQRT1_2) }, flip = flipFor(rest, d, k);
  return { strokes: [{ d: path, width: WIDTH }], tiles, covers: [o, glyphRect(rest, flip, k)], rest, flip };
}

/** From above first, because that is where people look for a label; then from the sides; from below last. */
function arrowRoute(r: Rect, d: Display, lines: Rect[]): [Point, Point] {
  const c = centre(r), v = d.dip, gap = 3, need = ARROW + gap;
  const right = v.x + v.width, bottom = v.y + v.height;
  const sides = [
    { room: r.y - v.y, text: CAPTION_ROOM.height, tip: { x: centre(lines[0] ?? r).x, y: r.y - gap }, u: { x: 0, y: -1 } },
    { room: right - r.x - r.width, text: CAPTION_ROOM.width, tip: { x: r.x + r.width + gap, y: c.y }, u: { x: 1, y: 0 } },
    { room: r.x - v.x, text: CAPTION_ROOM.width, tip: { x: r.x - gap, y: c.y }, u: { x: -1, y: 0 } },
    { room: bottom - r.y - r.height, text: CAPTION_ROOM.height, tip: { x: centre(lines.at(-1) ?? r).x, y: r.y + r.height + gap }, u: { x: 0, y: 1 } },
  ];
  const s = sides.find(x => x.room >= need + x.text) ?? sides.find(x => x.room >= need + EDGE);
  // Nothing beside a target that fills the display: point at its middle from inside.
  const tip = s ? s.tip : c, u = s ? s.u : { x: 0, y: -1 };
  return [{ x: tip.x + u.x * ARROW, y: tip.y + u.y * ARROW }, tip];
}
function arrow(r: Rect, path: Point[] | undefined, d: Display, lines: Rect[]): Drawing {
  let route: Point[] = path?.length ? path : arrowRoute(r, d, lines);
  if (path?.length) {
    const last = path.at(-1)!, edge = clampPoint(last, r), len = Math.hypot(edge.x - last.x, edge.y - last.y);
    const k = len > 3 ? (len - 3) / len : 1;
    const tip = len > 0 ? { x: last.x + (edge.x - last.x) * k, y: last.y + (edge.y - last.y) * k } : centre(r);
    route = Math.hypot(tip.x - last.x, tip.y - last.y) < 1 && path.length > 1 ? path : [...path, tip];
  }
  // Close to the edge the tip wins over the bands around it: it must stay within 10 px of a corner target.
  route = route.map(p => clampPoint(p, inflate(d.dip, -2)));
  const tip = route.at(-1)!, before = route.at(-2) ?? tip;
  const angle = Math.atan2(tip.y - before.y, tip.x - before.x);
  const off = (len: number, a: number): Point => ({ x: tip.x - len * Math.cos(a), y: tip.y - len * Math.sin(a) });
  // The shaft stops short so that it does not poke through the head.
  const shaft = [...route.slice(0, -1), off(Math.min(HEAD * 0.7, Math.hypot(tip.x - before.x, tip.y - before.y)), angle)];
  const head = [tip, off(HEAD, angle - Math.PI / 7), off(HEAD, angle + Math.PI / 7)];
  return {
    strokes: [{ d: line(shaft), width: WIDTH }, { d: `${line(head)}Z`, width: 0, fill: true }],
    tiles: chunks(route).map(c => inflate(boundsOf(c), 12)), covers: chunks(route).map(c => inflate(boundsOf(c), 8)),
    flip: { x: 1, y: 1 }, tip, tail: route[0]!,
  };
}
/** Cuts a long route into at most six pieces, so a diagonal arrow is a chain of small windows and not one large one. */
function chunks(route: Point[]): Point[][] {
  const legs = route.slice(1).map((b, i) => ({ a: route[i]!, b, len: Math.hypot(b.x - route[i]!.x, b.y - route[i]!.y) }));
  const step = Math.max(320, legs.reduce((s, l) => s + l.len, 0) / 6);
  const out: Point[][] = [];
  let cur: Point[] = [route[0]!], left = step;
  for (const { a, b, len } of legs) {
    for (let done = 0; done < len;) {
      const go = Math.min(left, len - done);
      done += go; left -= go;
      const p = done >= len ? b : { x: a.x + (b.x - a.x) * done / len, y: a.y + (b.y - a.y) * done / len };
      cur.push(p);
      if (left <= 0.01) { out.push(cur); cur = [p]; left = step; }
    }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** What to draw for a request whose coordinates were already converted to DIP on display `d`. `k` is the user's cursor size,
 *  `lines` the places of a text whose bounding box is `at`. */
export function draw(shape: PointRequest['shape'], at: Point | Rect, path: Point[] | undefined, d: Display, k = 1, lines: Rect[] = []): Drawing {
  const r = asRect(at);
  switch (shape) {
    case 'pointer': return pointer(r, d, k, lines);
    case 'underline': return underline(r, d, k, lines);
    case 'highlight': return highlight(r, d, k, lines);
    case 'arrow': return arrow(r, path, d, lines);
    default: return ring(shape, r, d, k);
  }
}
