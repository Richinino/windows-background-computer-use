import type { Button, Point, Rect, WinApi, WindowRef } from '../contract.ts';
import { keyName, resolveKey } from './keys.ts';

export type FakeEvent =
  | { at: number; op: 'button'; button: Button; down: boolean; pos: Point }
  | { at: number; op: 'key'; key: string; down: boolean }
  | { at: number; op: 'move'; pos: Point }
  | { at: number; op: 'text'; text: string }
  | { at: number; op: 'wheel'; pos: Point; notches: number }
  | { at: number; op: 'foreground'; windowId: number }
  | { at: number; op: 'releaseAll' };
type Recorded<T = FakeEvent> = T extends FakeEvent ? Omit<T, 'at'> : never;

/**
 * In-memory Windows for tests. Change the public fields to set the scene, call `userInput()` to play the user,
 * read `log`, `held` and `typed` to see what our side sent. Time comes from performance.now(), so vitest's
 * fake timers control it.
 */
export class FakeWin implements WinApi {
  list: WindowRef[] = [];
  fg: number | null = null;
  pointer: Point = { x: 0, y: 0 };
  locked = false;
  processes: string[] = [];
  /** Windows refuses to give the foreground away. */
  refuseForeground = false;
  /** Windows that stay above the front one, topmost first. Everywhere else `windowAt` answers with the front one. */
  onTop: number[] = [];
  /** The user, or a program of his, holds a button or modifier down. No event tells about it. */
  userHolds = false;
  /** What our side holds right now, in the order it was pressed: 'mouse-left', 'shift', 'a'. */
  held: string[] = [];
  log: FakeEvent[] = [];
  private lastUser = -Infinity;
  private listeners = new Set<(kind: 'mouse' | 'key') => void>();

  // ---- playing the scene ----
  addWindow(w: { app: string; title: string; pid?: number; windowId?: number; bounds?: Rect }): WindowRef {
    const n = this.list.length + 1;
    const ref: WindowRef = {
      pid: w.pid ?? 1000 + n, windowId: w.windowId ?? 100 + n, title: w.title, app: w.app,
      bounds: w.bounds ?? { x: 0, y: 0, width: 1000, height: 800 }, z: n - 1,
    };
    this.list.push(ref);
    this.fg ??= ref.windowId;
    return ref;
  }
  /** Real hardware input. `to` moves the pointer there, as the user's hand would. */
  userInput(kind: 'mouse' | 'key' = 'mouse', to?: Point): void {
    this.lastUser = performance.now();
    if (to) this.pointer = { ...to };
    for (const cb of [...this.listeners]) cb(kind);
  }
  get typed(): string { return this.log.map(e => (e.op === 'text' ? e.text : '')).join(''); }
  get listenerCount(): number { return this.listeners.size; }

  // ---- WinApi ----
  windows(): WindowRef[] { return this.list.map(w => ({ ...w, bounds: { ...w.bounds } })); }
  foreground(): number | null { return this.fg; }
  setForeground(windowId: number): boolean {
    if (this.refuseForeground || !this.list.some(w => w.windowId === windowId)) return false;
    this.fg = windowId;
    this.record({ op: 'foreground', windowId });
    return true;
  }
  windowAt(p: Point): number | null {
    const inside = (b: Rect) => p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height;
    return this.onTop.find(id => this.list.some(w => w.windowId === id && inside(w.bounds))) ?? this.fg;
  }
  cursor(): Point { return { ...this.pointer }; }
  setCursor(p: Point): void { this.pointer = { ...p }; this.record({ op: 'move', pos: { ...p } }); }
  onUserInput(cb: (kind: 'mouse' | 'key') => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }
  msSinceUserInput(): number { return this.userHolds ? 0 : performance.now() - this.lastUser; }
  mouseButton(button: Button, down: boolean): void {
    this.hold(`mouse-${button}`, down);
    this.record({ op: 'button', button, down, pos: { ...this.pointer } });
  }
  key(key: string, down: boolean): void {
    resolveKey(key);
    this.hold(keyName(key), down);
    this.record({ op: 'key', key: keyName(key), down });
  }
  text(s: string): void { this.record({ op: 'text', text: s }); }
  wheel(p: Point, notches: number): void {
    this.pointer = { ...p };
    this.record({ op: 'wheel', pos: { ...p }, notches });
  }
  releaseAll(): void { this.held = []; this.record({ op: 'releaseAll' }); }
  isLocked(): boolean { return this.locked; }
  processNames(): string[] { return [...this.processes]; }

  private hold(what: string, down: boolean): void {
    this.held = this.held.filter(h => h !== what);
    if (down) this.held.push(what);
  }
  private record(e: Recorded): void { this.log.push({ at: performance.now(), ...e } as FakeEvent); }
}
