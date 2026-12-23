import type { Color, Overlay, Point, PointRequest, Rect, WindowRef } from '../contract.ts';
import { captionFor, dockAsk } from './caption.ts';
import { markerOpacity, safeColor } from './color.ts';
import { look, minimised, targetAt, type Sight } from './follow.ts';
import { asRect, boundsOf, centre, clampBox, contains, displayAt, inflate, move, overlapArea, pointToDip, pointToScreen, rectToDip, windowBox, type Display, type Size } from './geometry.ts';
import { autoHideMs, ease, flight, flightMs, penPlan } from './motion.ts';
import { draw, glyph, type Drawing } from './shapes.ts';
import type { Stage, Surface } from './stage.ts';
import { Speaker, type VoiceInfo } from './voice.ts';

export type OverlayOptions = {
  /** Pass WinApi.windows so that a drawing stays with the window under it: moves, hides and ends with it. */
  windows?: () => WindowRef[];
  /** Windows of this process are ours and never count as a target or a cover. */
  ownPid?: number;
};

const FRAME_MS = 16, LABEL_MS = 33;
/** How often the target window is looked at: at rest, and while it is being moved. */
const LOOK_MS = 200, CHASE_MS = 40, CHASE_FOR_MS = 500;
/** Limits for what nobody sees: covered or minimised, and gone from the list (closed, or on another virtual desktop). */
const HIDDEN_MAX_MS = 900_000, MISSING_MAX_MS = 60_000;
const CAPTION_WIDTHS = [360, 280, 210];
const LABEL = 'Claude ovláda';
/** A forgotten "controlling" must not leave the label on screen for ever. A turn is much shorter. */
const LABEL_MAX_MS = 120_000;
const MAX_KEPT = 8, MAX_TIMEOUT = 2 ** 31 - 1;
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
type Timer = ReturnType<typeof setTimeout>;

/** One drawing. Places in it are where it was drawn; `shift` (pixels) and `by` (DIP) say how far its window moved since. */
type Mark = {
  keep: boolean; gone: boolean; hidden: boolean;
  home: Display; now: Display; middle: Point; shift: Point; by: Point;
  at: Point | Rect; g: Drawing;
  /** Lines or area it is about, in pixels: covered means that a part of these is. */
  places: Rect[];
  /** The window it belongs to, when that is known. */
  windowId?: number;
  tiles: Part[]; caption: (Part & { sizes: Size[]; size: number; place: Rect }) | null;
  /** Time left to stay visible, counted only while it is visible. null: still being drawn. */
  left: number | null; since: number; hiddenLeft: number;
  end?: Timer; limit?: Timer; watch?: Timer;
};
/** `on`: it has its place already and is on screen unless its drawing is hidden. */
type Part = { surface: Surface; box: Rect; on: boolean };
type Cursor = { surface: Surface; at: Point; owner: Mark; scale: number; on: boolean };

/** What a request is about, in physical pixels: the lines of a text, the place around them and its middle. */
type Spot = { lines: Rect[]; place: Point | Rect; middle: Point };
function spotOf(r: PointRequest): Spot {
  const lines = (r.lines ?? []).filter(l => [l.x, l.y, l.width, l.height].every(Number.isFinite) && l.width > 0 && l.height > 0);
  const place = lines.length ? boundsOf(lines.flatMap(l => [l, { x: l.x + l.width, y: l.y + l.height }])) : r.at;
  return { lines, place, middle: centre(asRect(place)) };
}

export class OverlayController implements Overlay {
  private stage: Stage; private o: OverlayOptions; private speaker: Speaker;
  private marks = new Set<Mark>();
  private cursor: Cursor | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** Raised by clear(): whatever started earlier must not show anything any more. */
  private epoch = 0;
  private speech: Promise<void> | null = null;
  private question: ((answer: string | null) => void) | null = null;
  private labelEnd: (() => void) | null = null;
  private labelColor: Color = '';
  private offDisplays: () => void;

  constructor(stage: Stage, o: OverlayOptions = {}) {
    this.stage = stage; this.o = o; this.speaker = new Speaker(stage);
    this.offDisplays = stage.onDisplaysChanged(() => this.clear());
  }

  /** Requests are drawn one after the other. Resolves when the drawing is complete; a sentence may still be spoken. */
  async point(r: PointRequest): Promise<void> {
    // The place is right now. Earlier drawings and a spoken sentence may take long, and he may move the window meanwhile.
    const epoch = this.epoch, spot = spotOf(r), target = this.targetNow(r.windowId, spot.middle);
    const job = this.queue.then(() => (epoch === this.epoch ? this.show(r, spot, target, epoch) : undefined));
    this.queue = job.catch(() => {});
    return job;
  }
  clear(): void {
    this.epoch++;
    for (const m of [...this.marks]) this.remove(m);
    this.dropCursor();
    this.speaker.stop();
    this.question?.(null);
  }
  /** Call it when an agent starts working: the first drawing then comes sooner. Costs one hidden window for a minute. */
  prepare(): void { this.stage.prepare(); }
  /** Whether point({ speak: true }) can be heard, and in Slovak why not. */
  voice(): Promise<VoiceInfo> { return this.speaker.voice(); }
  dispose(): void { this.clear(); this.status('off'); this.speaker.dispose(); this.offDisplays(); this.stage.dispose(); }

  // ---- drawing ----
  private async show(r: PointRequest, { lines, place, middle }: Spot, target: WindowRef | null, epoch: number): Promise<void> {
    this.stage.prepare(); // at the same time as the rest, not after it
    const size = await this.stage.cursorScale();
    if (this.speech) await this.speech;
    if (epoch !== this.epoch) return;
    const d = displayAt(middle, this.stage.displays());
    if (!d) throw new Error('The place to point at is outside every monitor.');
    const at = 'width' in place ? rectToDip(place, d) : pointToDip(place, d);
    const g = draw(r.shape, at, r.shape === 'arrow' ? r.path?.map(p => pointToDip(p, d)) : undefined, d, size, lines.map(l => rectToDip(l, d)));
    const mark: Mark = {
      keep: !!r.keep, gone: false, hidden: false, home: d, now: d, middle, shift: { x: 0, y: 0 }, by: { x: 0, y: 0 },
      at, g, places: lines.length ? lines : [asRect(place)], windowId: r.windowId ?? target?.windowId, tiles: [], caption: null, left: null, since: 0, hiddenLeft: HIDDEN_MAX_MS,
    };
    const from = this.cursor?.at ?? this.stage.cursor();
    for (const m of [...this.marks]) if (!m.keep) this.remove(m, !!g.rest);
    for (const m of [...this.marks].slice(0, -MAX_KEPT + 1)) this.remove(m, !!g.rest);
    this.marks.add(mark);
    this.follow(mark, target);
    if (mark.gone) return this.dropLostCursor(); // the window has another size by now, so nobody knows the place
    // Two markers over the same words would add up until nobody could read them.
    if (g.bands) for (const m of [...this.marks]) if (m !== mark && m.windowId === mark.windowId && m.g.bands?.some(b => g.bands!.some(x => overlapArea(move(b, m.by), move(x, mark.by)) > 0))) this.remove(m, true);
    try {
      await this.paint(mark, r, from, size);
    } catch (e) {
      if (mark.gone) return this.dropLostCursor(); // closing its windows is what made it fail
      this.remove(mark);
      throw e;
    }
    if (mark.gone) return this.dropLostCursor();
    // The window may have moved between the last step of the pen and now.
    if (g.rest && (mark.shift.x || mark.shift.y)) this.moveCursor(move(pointToScreen(g.rest, d), mark.shift), mark);
    const text = r.text?.trim();
    if (r.speak && text) {
      const s = this.speaker.speak(text).finally(() => { if (this.speech === s) this.speech = null; });
      this.speech = s;
    }
    mark.left = autoHideMs(text, mark.keep);
    this.runClock(mark);
  }

  private async paint(mark: Mark, r: PointRequest, from: Point, size: number): Promise<void> {
    const { g, home } = mark, color = safeColor(r.color), still = this.stage.reducedMotion() || mark.hidden, text = r.text?.trim();
    const open = async (kind: 'draw' | 'caption', keep: (s: Surface) => void) => {
      const s = await this.stage.open(kind);
      if (mark.gone) s.close(); else keep(s);
      return s;
    };
    const [tiles, caption] = await Promise.all([
      Promise.all(g.tiles.map(async t => {
        const part: Part = { surface: null!, box: windowBox(t), on: false };
        part.surface = await open('draw', () => mark.tiles.push(part));
        return part;
      })),
      text ? open('caption', surface => { mark.caption = { surface, box: { x: 0, y: 0, width: 1, height: 1 }, on: false, sizes: [], size: 0, place: { x: 0, y: 0, width: 0, height: 0 } }; }) : null,
      g.rest ? this.takeCursor(mark, from, size, color) : this.dropCursor(),
    ]);
    const sizes = caption ? await caption.call<Size[]>('measure', { text, widths: CAPTION_WIDTHS, color }) : [];
    if (mark.gone) return;
    if (g.rest) await this.fly(mark, from, pointToScreen(still ? g.rest : g.pens?.[0]![0] ?? g.rest, home), r.path && r.shape !== 'arrow' ? r.path : [], still);
    if (mark.gone) return;

    const plan = !still && g.pens ? penPlan(g.pens) : null, ms = still ? 0 : plan?.total ?? 400;
    const timed = <T extends object>(list: T[]) => list.map((s, i) => ({ ...s, ...plan?.strokes[i] }));
    const strokes = timed(g.strokes), bands = timed(g.bands ?? []), opacity = markerOpacity(color);
    const drawn = tiles.map(t => {
      this.reveal(mark, t);
      return t.surface.call('draw', { strokes, bands, opacity, box: t.box, ms, color });
    });
    if (mark.caption) {
      mark.caption.sizes = sizes;
      const c = this.placeCaption(mark, true)!;
      drawn.push(c.surface.call('caption', { width: CAPTION_WIDTHS[c.size] }).then(() => { if (!mark.gone) this.reveal(mark, c); }));
    }
    await Promise.all([...drawn, still ? null : plan ? this.animate(mark, ms, t => this.moveCursor(move(pointToScreen(plan.at(t * ms), home), mark.shift), mark)) : sleep(ms)]);
  }
  private reveal(m: Mark, p: Part): void {
    p.on = true;
    p.surface.place(windowBox(move(p.box, m.by)));
    if (!m.hidden) p.surface.show();
  }
  /** At first, and after a move when it would leave the screen or cover the target. */
  private placeCaption(m: Mark, first = false): Mark['caption'] {
    const c = m.caption;
    if (!c?.sizes.length) return c;
    const at = move(m.at, m.by), r = asRect(at), old = move(c.place, m.by), v = m.now.work;
    const inside = contains(v, old) && contains(v, { x: old.x + old.width, y: old.y + old.height });
    if (first || !inside || overlapArea(old, r) > 0) {
      const g = { ...m.g, covers: m.g.covers.map(x => move(x, m.by)), tail: m.g.tail && move(m.g.tail, m.by) };
      const best = captionFor(c.sizes, at, g, m.now, [...this.marks].filter(x => x !== m && (!x.hidden || x.windowId === m.windowId)).flatMap(x => this.covers(x)));
      const changed = best.size !== c.size;
      c.size = best.size;
      c.box = move(best.box, { x: -m.by.x, y: -m.by.y });
      if (first) c.place = c.box;
      if (changed && c.on) c.surface.call('caption', { width: CAPTION_WIDTHS[c.size] }).catch(() => {});
    } else c.box = c.place;
    return c;
  }
  private covers(m: Mark): Rect[] {
    return [...m.g.covers, ...(m.caption?.on ? [m.caption.box] : [])].map(r => move(r, m.by));
  }
  private remove(m: Mark, keepCursor = false): void {
    m.gone = true;
    clearTimeout(m.end); clearTimeout(m.limit); clearTimeout(m.watch);
    for (const t of m.tiles) t.surface.close();
    m.caption?.surface.close();
    if (this.cursor?.owner === m && !keepCursor) this.dropCursor();
    this.marks.delete(m);
  }

  // ---- time: only what he can see counts ----
  private runClock(m: Mark): void {
    if (m.left === null || m.hidden || m.gone) return;
    m.since = performance.now();
    m.end = setTimeout(() => {
      // While he answers or listens, the thing it is about stays.
      if (this.question || this.speech) { m.left = 1500; this.runClock(m); } else this.remove(m);
    }, m.left);
  }
  private setHidden(m: Mark, hidden: boolean): void {
    if (m.hidden === hidden) return;
    m.hidden = hidden;
    const now = performance.now(), cursor = this.cursor?.owner === m && this.cursor.on ? this.cursor.surface : null;
    clearTimeout(m.end); clearTimeout(m.limit);
    const shown = [...m.tiles, m.caption].filter(p => p?.on).map(p => p!.surface);
    if (cursor) shown.push(cursor);
    for (const s of shown) if (hidden) s.hide(); else s.show();
    if (hidden) {
      if (m.left !== null) m.left = Math.max(0, m.left - (now - m.since));
      m.limit = setTimeout(() => this.remove(m), m.hiddenLeft);
    } else {
      m.hiddenLeft = Math.max(0, m.hiddenLeft - (now - m.since));
      this.runClock(m);
    }
    m.since = now;
  }

  // ---- the window under the drawing: he may move it, cover it, minimise it and come back ----
  /** The window a new drawing belongs to and where it is now. A minimised one has no real place yet. */
  private targetNow(id: number | undefined, middle: Point): WindowRef | null {
    try {
      const all = this.o.windows?.() ?? [];
      if (id === undefined) return targetAt(all, middle, this.o.ownPid);
      return all.find(w => w.windowId === id && !minimised(w)) ?? null;
    } catch { return null; } // without a window list only the time limit ends it
  }
  private follow(m: Mark, t: WindowRef | null): void {
    const list = this.o.windows;
    if (!list || m.windowId === undefined) return;
    let chase = 0, missing = 0;
    const tick = () => {
      try {
        const all = list(), now = performance.now(), named = all.find(w => w.windowId === m.windowId);
        // A named window that is minimised has no real place yet. The drawing was meant for the place it comes back to.
        if (!t && named && !minimised(named)) t = named;
        const s: Sight = t ? look(all, t, m.middle, this.o.ownPid, m.places) : named ? { is: 'hidden', shift: null } : { is: 'missing' };
        if (s.is === 'resized') return this.remove(m);
        if (s.is === 'missing') {
          missing ||= now;
          if (now - missing >= MISSING_MAX_MS) return this.remove(m);
          this.setHidden(m, true);
        } else {
          missing = 0;
          if (s.shift && (s.shift.x !== m.shift.x || s.shift.y !== m.shift.y)) {
            chase = now + CHASE_FOR_MS;
            if (!this.shiftTo(m, s.shift)) return this.remove(m);
          }
          this.setHidden(m, s.is === 'hidden');
        }
        m.watch = setTimeout(tick, now < chase ? CHASE_MS : LOOK_MS);
      } catch { if (!m.gone) m.watch = setTimeout(tick, LOOK_MS); }
    };
    tick(); // at once: what is covered now must not show even for a moment
  }
  /** false: the place is not on any monitor now, or on one with another scale, where the drawing would not fit. */
  private shiftTo(m: Mark, shift: Point): boolean {
    const q = move(m.middle, shift), d = displayAt(q, this.stage.displays());
    if (!d || d.scale !== m.home.scale) return false;
    const a = pointToDip(m.middle, m.home), b = pointToDip(q, d);
    m.shift = shift; m.by = { x: b.x - a.x, y: b.y - a.y }; m.now = d;
    for (const t of m.tiles) if (t.on) t.surface.place(windowBox(move(t.box, m.by)));
    const c = m.caption;
    if (c?.on) { this.placeCaption(m); c.surface.place(windowBox(move(c.box, m.by))); }
    // During a flight the next frame takes the new shift by itself.
    if (this.cursor?.owner === m && m.left !== null && m.g.rest) this.moveCursor(move(pointToScreen(m.g.rest, m.home), shift), m);
    return true;
  }

  // ---- the agent's cursor. It is a picture in a window; the user's own pointer is only read. ----
  private async takeCursor(mark: Mark, from: Point, scale: number, color: Color): Promise<void> {
    const old = this.cursor;
    const surface = old?.surface ?? await this.stage.open('cursor');
    if (mark.gone) { if (!old) surface.close(); return; }
    this.cursor = { surface, at: from, owner: mark, scale, on: !!old?.on && !old.owner.hidden && !mark.hidden };
    if (mark.hidden && old) surface.hide();
    const { d, box, band } = glyph(mark.g.flip, scale);
    await surface.call('draw', { strokes: [{ d, width: 0, fill: true, band }], box: { x: 0, y: 0, ...box }, ms: 0, color });
  }
  /** A drawing that ended early may leave the cursor with the one before it, which is gone as well. */
  private dropLostCursor(): void { if (this.cursor?.owner.gone) this.dropCursor(); }
  private dropCursor(): void { this.cursor?.surface.close(); this.cursor = null; }
  private moveCursor(p: Point, m: Mark): void {
    const c = this.cursor;
    if (c?.owner !== m) return;
    const { box, tip } = glyph(m.g.flip, c.scale), q = pointToDip(p, displayAt(p, this.stage.displays()) ?? m.now);
    c.at = p;
    c.surface.place({ x: Math.round(q.x - tip.x), y: Math.round(q.y - tip.y), ...box });
    if (!c.on) { c.on = true; if (!m.hidden) c.surface.show(); }
  }
  private async fly(m: Mark, from: Point, to: Point, via: Point[], still: boolean): Promise<void> {
    if (still) return this.moveCursor(move(to, m.shift), m);
    const scale = m.home.scale;
    let a = from, first = true;
    for (const b of [...via, to]) {
      // The first leg runs into the window, which may have moved or be moving; from then on everything moves with it.
      const path = flight(a, b, scale), start = first;
      await this.animate(m, flightMs(Math.hypot(b.x - a.x, b.y - a.y) / scale), t => {
        const e = ease(t);
        this.moveCursor(move(path(e), start ? { x: m.shift.x * e, y: m.shift.y * e } : m.shift), m);
      });
      a = b; first = false;
    }
  }
  private async animate(m: Mark, ms: number, step: (t: number) => void): Promise<void> {
    const t0 = performance.now();
    for (let t = ms ? 0 : 1; !m.gone; t = Math.min(1, (performance.now() - t0) / ms)) {
      const began = performance.now();
      step(t);
      if (t >= 1) return;
      await sleep(Math.max(1, FRAME_MS - (performance.now() - began)));
    }
  }

  // ---- "Claude ovláda" beside the mouse. Only status() removes it: it says who holds the mouse, clear() is about drawings. ----
  status(s: 'off' | 'watching' | 'controlling', wanted?: Color): void {
    const color = safeColor(wanted);
    if (s === 'controlling' && this.labelEnd && this.labelColor === color) return;
    this.labelEnd?.();
    if (s !== 'controlling') return;
    this.labelColor = color;
    let on = true, surface: Surface | null = null, timer: ReturnType<typeof setInterval> | undefined;
    const end = () => { on = false; if (this.labelEnd === end) this.labelEnd = null; clearInterval(timer); clearTimeout(limit); surface?.close(); };
    const limit = setTimeout(end, LABEL_MAX_MS);
    this.labelEnd = end;
    const start = async () => {
      const w = await this.stage.open('label');
      if (!on) return w.close();
      surface = w;
      const size = await w.call<Size>('measure', { text: LABEL, color });
      let last = '';
      const move = () => {
        const p = this.stage.cursor(), d = displayAt(p, this.stage.displays());
        if (!d || last === `${p.x},${p.y}`) return;
        last = `${p.x},${p.y}`;
        const q = pointToDip(p, d), right = q.x + 18 + size.width <= d.dip.x + d.dip.width, below = q.y + 22 + size.height <= d.dip.y + d.dip.height;
        w.place(windowBox(clampBox({ x: right ? q.x + 18 : q.x - 10 - size.width, y: below ? q.y + 22 : q.y - 10 - size.height, ...size }, d.dip)));
      };
      if (!on) return;
      move(); w.show();
      timer = setInterval(move, LABEL_MS);
    };
    start().catch(end);
  }

  // ---- question ----
  ask(message: string, options: string[], timeoutMs: number, color?: Color): Promise<string | null> {
    this.question?.(null);
    return new Promise((resolve, reject) => {
      let surface: Surface | null = null, open = true;
      const end = () => {
        open = false; clearTimeout(timer); surface?.close();
        if (this.question === finish) this.question = null;
      };
      const finish = (answer: string | null) => { if (!open) return; end(); resolve(answer); };
      const timer = setTimeout(() => finish(null), Math.max(0, Math.min(MAX_TIMEOUT, timeoutMs || 0)));
      this.question = finish;
      const start = async () => {
        const w = await this.stage.open('ask');
        if (!open) return w.close();
        surface = w;
        const size = await w.call<Size>('measure', { message, options, color: safeColor(color) });
        if (!open) return;
        const covers = [...this.marks].flatMap(m => this.covers(m)), displays = this.stage.displays();
        const d = displays.find(x => covers[0] && contains(x.dip, centre(covers[0]))) ?? displayAt(this.stage.cursor(), displays) ?? displays[0];
        if (!d) throw new Error('There is no monitor to ask on.');
        w.place(windowBox(dockAsk(size, d, covers.map(c => inflate(c, 4)))));
        w.show();
        const i = await w.call<unknown>('answer');
        const answer = typeof i === 'number' ? options[i] ?? null : null;
        if (open && answer !== null) this.speaker.stop();
        finish(answer);
      };
      start().catch(e => { if (open) { end(); reject(e); } });
    });
  }
}
