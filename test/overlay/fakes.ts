import type { Point, Rect } from '../../src/contract.ts';
import type { Display } from '../../src/overlay/geometry.ts';
import type { Stage, Surface, SurfaceKind } from '../../src/overlay/stage.ts';

export const R = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
export const laptop: Display = { screen: R(0, 0, 2880, 1800), dip: R(0, 0, 1440, 900), work: R(0, 0, 1440, 852), scale: 2 };
export const left: Display = { screen: R(-1920, -200, 1920, 1080), dip: R(-1920, -200, 1920, 1080), work: R(-1920, -200, 1920, 1040), scale: 1 };

export class FakeSurface implements Surface {
  boxes: Rect[] = []; shown = false; everShown = false; closed = false;
  calls: { fn: string; arg: any }[] = [];
  answer!: (i: unknown) => void;
  kind: SurfaceKind; private stage: FakeStage;
  constructor(kind: SurfaceKind, stage: FakeStage) { this.kind = kind; this.stage = stage; }
  get box(): Rect { return this.boxes.at(-1)!; }
  async call<T>(fn: string, arg?: any): Promise<T> {
    this.calls.push({ fn, arg });
    if (this.stage.fail === fn) throw new Error(`${fn} failed`);
    if (this.stage.slow.fn === fn) await new Promise(r => setTimeout(r, this.stage.slow.ms));
    const out: Record<string, () => unknown> = {
      measure: () => arg.widths ? arg.widths.map((w: number) => ({ width: w, height: 60 })) : { width: 360, height: 140 },
      answer: () => new Promise(r => { this.answer = r; }),
      voices: () => this.stage.voices,
      speak: () => new Promise(r => { this.stage.endSpeech = () => r({ ok: true }); }),
      stop: () => this.stage.endSpeech?.(),
    };
    return await out[fn]?.() as T;
  }
  place(b: Rect): void { if (this.closed) throw new Error('window is closed'); this.boxes.push(b); }
  show(): void { if (this.closed) throw new Error('window is closed'); this.shown = this.everShown = true; }
  hide(): void { this.shown = false; }
  close(): void { this.closed = true; this.shown = false; }
}
export class FakeStage implements Stage {
  screens = [laptop]; pointer: Point = { x: 1000, y: 1000 }; reduced = false; size = 1; slow = { fn: '', ms: 0 }; all: FakeSurface[] = [];
  voices: unknown[] = [{ name: 'Microsoft Filip - Slovak (Slovakia)', lang: 'sk-SK', local: true }];
  fail: string | null = null; openMs = 0; endSpeech?: () => void; private changed = new Set<() => void>();
  displays() { return this.screens; }
  cursor() { return this.pointer; }
  async cursorScale() { return this.size; }
  reducedMotion() { return this.reduced; }
  async open(kind: SurfaceKind) {
    if (this.openMs) await new Promise(r => setTimeout(r, this.openMs));
    if (this.fail === 'open') throw new Error('open failed');
    const s = new FakeSurface(kind, this); this.all.push(s); return s;
  }
  onDisplaysChanged(cb: () => void) { this.changed.add(cb); return () => { this.changed.delete(cb); }; }
  prepare() {}
  dispose() {}
  changeDisplays(d: Display[]) { this.screens = d; for (const cb of this.changed) cb(); }
  seen(kind?: SurfaceKind) { return this.live(kind).filter(s => s.shown); }
  live(kind?: SurfaceKind) { return this.all.filter(s => !s.closed && (!kind || s.kind === kind)); }
}
