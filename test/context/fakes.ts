// Small local stand-ins; the real modules are written elsewhere.
import type { Engine, LookResult, Point, Probe, Rect, WinApi, WindowRef } from '../../src/contract.ts';
import { EngineError } from '../../src/contract.ts';

export const SCREEN: Rect = { x: 0, y: 0, width: 1000, height: 1000 };
export class Scene {
  list: WindowRef[] = []; fg: number | null = null; pointer: Point = { x: 500, y: 500 }; locked = false; lastInput = -Infinity;
  trees = new Map<number, string>(); probes = new Map<number, Probe | null>(); up = true; lookError: Error | null = null; delay = 0;
  calls = { windows: 0, look: [] as number[], probe: [] as number[] };
  add(app: string, title: string, tree = '', bounds = SCREEN): number {
    const windowId = this.list.length + 1;
    this.list.push({ pid: 10 + windowId, windowId, title, app, bounds, z: 0 });
    if (tree) this.trees.set(windowId, tree);
    this.fg = windowId;
    return windowId;
  }
  set(id: number, p: Partial<WindowRef>, tree?: string) { this.list = this.list.map(w => (w.windowId === id ? { ...w, ...p } : w)); if (tree) this.trees.set(id, tree); }
  input(p?: Point) { this.lastInput = Date.now(); if (p) this.pointer = p; }
  win = {
    windows: () => { this.calls.windows++; return this.list.map(w => ({ ...w })); }, foreground: () => this.fg, cursor: () => ({ ...this.pointer }),
    msSinceUserInput: () => Date.now() - this.lastInput, isLocked: () => this.locked,
  } as unknown as WinApi;
  engine = {
    running: () => this.up,
    look: async (id: number): Promise<LookResult> => {
      this.calls.look.push(id);
      const window = { ...this.list.find(w => w.windowId === id)! }, tree = this.trees.get(id) ?? '';
      if (this.delay) await new Promise(r => setTimeout(r, this.delay));
      if (this.lookError) throw this.lookError;
      if (!this.up) throw new EngineError('not_running', 'off');
      return { window, tree };
    },
    probe: async (id: number) => { this.calls.probe.push(id); return this.up ? this.probes.get(id) ?? null : null; },
  } as unknown as Engine;
}
/** An invented page in an invented browser window. */
export const page = (title: string, url: string, rows: string[] = [], tabs: string[] = ['Quiet garden']) => [
  `- Window "${title}"`, ...tabs.map((t, i) => `    - [${i}] TabItem "${t}" [selected=${i === 0} actions=[select]]`),
  `    - [9] Edit "Address and search bar" [value="${url}" actions=[set_value]]`, `  - Document "${title}" [value="${url}" id=RootWebArea]`, ...rows.map(r => `    - ${r}`)].join('\n');
