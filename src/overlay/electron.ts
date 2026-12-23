// Derived from screen-mcp-overlay (src/main/overlay.ts, src/main/displays.ts), Copyright 2026 XelQore, Apache-2.0.
// Changed: many small short-lived windows instead of one full-screen window per display, all in one page process, no preload script.
import { BrowserWindow, screen, systemPreferences, type BrowserWindowConstructorOptions, type Display as ElectronDisplay } from 'electron';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Point, Rect } from '../contract.ts';
import type { Display } from './geometry.ts';
import { cursorScale } from './shapes.ts';
import type { Stage, Surface, SurfaceKind } from './stage.ts';

/** One hung page must not block all later drawings. */
const CALL_MS = 5000;
const HOST_MS = 60_000;
const PAGE = fileURLToPath(new URL('./page/page.html', import.meta.url));

const WINDOW: BrowserWindowConstructorOptions = {
  width: 40, height: 40, show: false, transparent: true, frame: false, thickFrame: false, roundedCorners: false, hasShadow: false,
  resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false,
  // Never takes the keyboard, not even when an answer is clicked. 'toolbar' keeps it out of Alt+Tab.
  focusable: false, skipTaskbar: true, type: process.platform === 'win32' ? 'toolbar' : undefined, title: 'Claude',
  webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, devTools: false },
};

class WindowSurface implements Surface {
  readonly win: BrowserWindow;
  constructor(win: BrowserWindow, kind: SurfaceKind) {
    this.win = win;
    const wc = win.webContents;
    win.setAlwaysOnTop(true, 'screen-saver');
    if (kind !== 'ask') win.setIgnoreMouseEvents(true);
    // Windows shows it on the monitor and leaves it out of every capture, so no screenshot of ours contains it.
    win.setContentProtection(true);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    // The first load is a navigation too and must pass.
    wc.once('did-finish-load', () => { wc.on('will-navigate', e => e.preventDefault()); });
    // A dead page would be an invisible window that may still take clicks.
    wc.on('render-process-gone', () => this.close());
  }
  call<T>(fn: string, arg?: unknown): Promise<T> {
    if (this.win.isDestroyed()) return Promise.reject(new Error('The overlay window is closed.'));
    const result = this.win.webContents.executeJavaScript(`overlay.${fn}(${arg === undefined ? '' : JSON.stringify(arg)})`) as Promise<T>;
    if (fn === 'answer' || fn === 'speak') return result; // these wait for a person or a voice and have their own limits
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`The overlay page did not finish ${fn}.`)), CALL_MS); });
    return Promise.race([result, late]).finally(() => clearTimeout(timer));
  }
  place(box: Rect): void {
    if (this.win.isDestroyed()) return;
    this.win.setBounds(box);
    // Crossing to a monitor with another scale, Windows first applies the old one. The height is not compared,
    // because Windows makes very flat windows higher than asked.
    const b = this.win.getBounds();
    if (b.x !== box.x || b.y !== box.y || b.width !== box.width) this.win.setBounds(box);
  }
  show(): void {
    if (this.win.isDestroyed()) return;
    this.win.showInactive();
    this.win.setContentProtection(true);
  }
  hide(): void { if (!this.win.isDestroyed()) this.win.hide(); }
  close(): void { if (!this.win.isDestroyed()) this.win.destroy(); }
}

const toDisplay = (d: ElectronDisplay): Display => ({
  // Only Windows can say where a monitor starts in pixels; elsewhere this is good enough for a try-out.
  screen: process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds)
    : { x: d.bounds.x * d.scaleFactor, y: d.bounds.y * d.scaleFactor, width: d.bounds.width * d.scaleFactor, height: d.bounds.height * d.scaleFactor },
  dip: d.bounds, work: d.workArea, scale: d.scaleFactor,
});

/** Use only after app is ready. */
export class ElectronStage implements Stage {
  displays(): Display[] { return screen.getAllDisplays().map(toDisplay); }
  cursor(): Point {
    const p = screen.getCursorScreenPoint();
    return process.platform === 'win32' ? screen.dipToScreenPoint(p) : p;
  }
  private size: Promise<number> | null = null;
  /** Only the first call waits for reg.exe. Later ones get the last known size and look again for the next time. */
  cursorScale(): Promise<number> {
    if (process.platform !== 'win32') return Promise.resolve(1);
    const reg = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
    const read = new Promise<number>(done => execFile(reg, ['query', 'HKCU\\Control Panel\\Cursors', '/v', 'CursorBaseSize'], { timeout: 2000, windowsHide: true },
      (_e, out) => done(cursorScale(out ?? ''))));
    const known = this.size ?? read;
    void read.then(() => { this.size = read; });
    return known;
  }
  reducedMotion(): boolean { return systemPreferences.getAnimationSettings().prefersReducedMotion; }
  /**
   * Every window is opened by one hidden page and so shares its process. On the laptop that takes 24 ms and hardly any
   * memory per window, against 0.5 to 1 s and 25 MB for one with its own process. The hidden page goes a minute after
   * the last window was opened; windows that are still there live on without it.
   */
  private host: { win: BrowserWindow; ready: Promise<unknown> } | null = null;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private opened = 0;
  private waiting = new Map<string, (w: BrowserWindow) => void>();

  prepare(): void { this.page().ready.catch(() => {}); if (!this.size) void this.cursorScale(); }
  private page() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.dispose(), HOST_MS);
    if (this.host && !this.host.win.isDestroyed()) return this.host;
    const win = new BrowserWindow(WINDOW), wc = win.webContents;
    wc.setWindowOpenHandler(({ url }) => (this.waiting.has(new URL(url).hash) ? { action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: WINDOW } : { action: 'deny' }));
    wc.on('did-create-window', (w, { url }) => { const hash = new URL(url).hash; this.waiting.get(hash)?.(w); });
    wc.on('will-navigate', e => e.preventDefault());
    wc.on('render-process-gone', () => win.destroy());
    return this.host = { win, ready: win.loadFile(PAGE).catch(e => { if (this.host?.win === win) this.dispose(); throw e; }) };
  }
  async open(kind: SurfaceKind): Promise<WindowSurface> {
    const host = this.page(), hash = `#${kind}-${++this.opened}`;
    let win: BrowserWindow | null = null, timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await host.ready;
      const loaded = new Promise<WindowSurface>((done, fail) => {
        timer = setTimeout(() => fail(new Error('The overlay window did not open.')), CALL_MS);
        this.waiting.set(hash, w => {
          win = w;
          const s = new WindowSurface(w, kind);
          w.webContents.once('did-finish-load', () => done(s));
        });
      });
      // The page only starts it; what comes back is the window event above.
      host.win.webContents.executeJavaScript(`void window.open(${JSON.stringify(hash)}, '_blank', 'popup')`).catch(() => {});
      return await loaded;
    } catch (e) {
      (win as BrowserWindow | null)?.destroy();
      throw e;
    } finally { clearTimeout(timer); this.waiting.delete(hash); }
  }
  dispose(): void {
    clearTimeout(this.idle);
    if (this.host && !this.host.win.isDestroyed()) this.host.win.destroy();
    this.host = null;
  }
  onDisplaysChanged(cb: () => void): () => void {
    // A taskbar that hides itself also reports a change; only a new geometry makes a drawing wrong.
    const metrics = (_e: unknown, _d: unknown, what: string[]) => { if (what.some(w => w !== 'workArea')) cb(); };
    screen.on('display-added', cb); screen.on('display-removed', cb); screen.on('display-metrics-changed', metrics);
    return () => { screen.off('display-added', cb); screen.off('display-removed', cb); screen.off('display-metrics-changed', metrics); };
  }
}
