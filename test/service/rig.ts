// A whole service on fakes: FakeWin plays Windows and the user, FakeEngine plays the driver.
import { vi } from 'vitest';
import type { Outcome, Overlay, Rect, TextLocator } from '../../src/contract.ts';
import { FakeEngine, fakeWindow, type FakeWindow } from '../../src/engine/fake.ts';
import { encodePng } from '../../src/engine/png.ts';
import { createActionLog } from '../../src/service/log.ts';
import { createService, newSession } from '../../src/service/service.ts';
import { createClients, createSettings, jsonFile, type Settings } from '../../src/service/settings.ts';
import { readBrowser } from '../../src/privacy/tree.ts';
import { FakeWin } from '../../src/win/fake.ts';

export const BOUNDS: Rect = { x: 100, y: 50, width: 800, height: 600 };
/** A grey picture with an optional white block. */
export function picture(width: number, height: number, block?: Rect): Uint8Array {
  const rgb = new Uint8Array(width * height * 3).fill(90);
  if (block) for (let y = block.y; y < block.y + block.height; y++) rgb.fill(250, (y * width + block.x) * 3, (y * width + block.x + block.width) * 3);
  return encodePng({ width, height, rgb });
}
export const notepad = ['- Window "Zoznam.txt - Notepad"', '  - [1] MenuItem "Súbor"', '  - [2] MenuItem "Upraviť"', '  - [3] Button "Uložiť"', '  - [4] Edit "Text" [value="mlieko" actions=[set_value]]', '  - [5] CheckBox "Zalamovať"', '  - Text "Riadok 1"'].join('\n');
export const webPage = (title: string, url: string, rows: string[] = [], tabs: string[] = []) => [
  `- Window "${title} - Google Chrome"`, '  - Tab "Tab bar"', `    - [1] TabItem "${title}" [selected=true actions=[select]]`,
  ...tabs.map((t, i) => `    - [${i + 2}] TabItem "${t}" [selected=false actions=[select]]`),
  '  - ToolBar "App bar"', `    - [20] Edit "Address and search bar" [value="${url}" actions=[set_value]]`,
  `  - Document "${title}" [value="${url}" id=RootWebArea]`, ...['Text "Objednávka"', '[30] Edit "Meno" [actions=[set_value]]', '[31] Button "Ďalej" [actions=[invoke]]', 'Text "Krok 1"', 'Text "Krok 2"', ...rows].map(r => `    - ${r}`),
].join('\n');

export class Screen implements Overlay {
  log: unknown[] = []; answer: string | null = 'Povoliť'; colors: string[] = [];
  async point(r: Parameters<Overlay['point']>[0]) { this.log.push(r); }
  clear() { this.log.push('clear'); }
  status(s: string, color?: string) { this.log.push(s); if (color) this.colors.push(`${s} ${color}`); }
  async ask(message: string, options: string[], _ms?: number, color?: string) { this.log.push({ ask: message, options, color }); return this.answer; }
}

/** Finds what a test put on the screen: one list of line rectangles per match. */
export class FakeLocator implements TextLocator {
  asked: string[] = []; disposed = false; selected: string[] = [];
  places: Record<string, Rect[][]>; outcome: () => Outcome;
  constructor(places: Record<string, Rect[][]>, outcome: () => Outcome) { this.places = places; this.outcome = outcome; }
  async find(id: number, text: string, nth?: number) { this.asked.push(`${id} ${text} ${nth ?? '-'}`); return this.places[text]?.[nth ?? 0] ?? []; }
  async select(id: number, text: string, nth?: number) { this.selected.push(`${id} ${text} ${nth ?? '-'}`); return this.outcome(); }
  dispose() { this.disposed = true; }
}

export function rig(o: { windows?: Partial<FakeWindow>[]; settings?: Partial<Settings>; overlay?: boolean; engine?: null; locator?: false } = {}) {
  const win = new FakeWin(), list = (o.windows ?? [{ windowId: 1, app: 'notepad.exe', title: 'Zoznam.txt - Notepad', tree: notepad }])
    .map((w, i) => fakeWindow({ bounds: BOUNDS, z: i, pid: 500 + i, ...w }));
  win.list = list.map(({ pid, windowId, title, app, bounds, z }) => ({ pid, windowId, title, app, bounds, z }));
  win.fg = list[0]?.windowId ?? null;
  const engine = new FakeEngine(list, { running: false }), screen = new Screen(), actions = createActionLog(), lines: string[] = [];
  engine.onLook = (id, r) => {
    const w = engine.list.find(x => x.windowId === id)!, window = { pid: w.pid, windowId: id, title: w.title, app: w.app, bounds: w.bounds, z: w.z };
    const url = readBrowser(w.tree ?? '').url, at = url && /chrome|edge/.test(w.app) ? { pageUrl: url } : {};
    if (r.mode === 'tree') return { window, tree: w.tree ?? '', ...at };
    const browser = /chrome|edge/.test(w.app), png = pictures.shift() ?? picture(400, 300);
    const c = r.crop ?? { x: 0, y: 0, width: 400, height: 300 };
    return { window, image: { png, width: 400, height: 300, origin: { x: w.bounds.x + c.x * 2, y: w.bounds.y + c.y * 2 }, scale: 400 / (c.width * 2) }, ...(browser ? { pageOnly: true } : {}), ...at };
  };
  const pictures: Uint8Array[] = [];
  const settings = createSettings(jsonFile()); settings.update(o.settings ?? {});
  const clients = createClients(jsonFile());
  const locators: FakeLocator[] = [], places: Record<string, Rect[][]> = {}, selecting = { outcome: 'verified' as Outcome };
  const service = createService({
    locator: () => { if (o.locator === false) return null; const l = new FakeLocator(places, () => selecting.outcome); locators.push(l); return l; },
    win, engine: o.engine === null ? null : engine, overlay: o.overlay === false ? null : screen, settings, clients, actions, log: l => lines.push(l), turnOptions: { idleMs: 0, maxWaitMs: 100 },
  });
  const session = newSession('s1', 'server', 'c1');
  const call = async (name: string, args: unknown = {}, s = session, signal?: AbortSignal) => {
    const out = await service.call(name, args, s, signal);
    return { ...out, text: out.content.map(c => (c.type === 'text' ? c.text : `<obrázok ${c.mimeType}>`)).join('\n'), images: out.content.filter(c => c.type === 'image').length };
  };
  /** Changes a window for Windows and for the engine at once. */
  const set = (id: number, p: Partial<FakeWindow>) => {
    engine.list = engine.list.map(w => (w.windowId === id ? { ...w, ...p } : w));
    const { tree: _, changes: __, image: ___, blankRegion: ____, url: _____, ...ref } = p;
    win.list = win.list.map(w => (w.windowId === id ? { ...w, ...ref } : w));
  };
  return { locators, places, selecting, win, engine, screen, actions, lines, pictures, settings, clients, service, session, call, set, other: newSession('s2', 'notebook', 'c2') };
}
export const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));
export { vi };
