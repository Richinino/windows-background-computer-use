// The Electron shell: tray, shortcut, dialogs. Everything that decides anything lives in the other files and is tested without Electron.
// Start: electron src/service/electron/main.ts
import { app, clipboard, dialog, globalShortcut, Menu, nativeImage, Notification, shell, Tray, type MenuItemConstructorOptions } from 'electron';
import { appendFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Overlay, TextLocator, WinApi } from '../../contract.ts';
import { createWinApi } from '../../win/index.ts';
import { startApp, trayMenu, trayTitle, type Action, type App, type Item } from '../app.ts';

const SHORTCUT = 'Control+Shift+X', NAME = 'Computer Use';
app.setName(NAME);
app.setPath('userData', process.env.COMPUTER_USE_DATA || join(app.getPath('appData'), NAME)); app.setAppUserModelId('computer-use');
/** Ends the running app the same way as the menu does. */
const QUIT = '--quit';
if (!app.requestSingleInstanceLock() || process.argv.includes(QUIT)) app.exit(0);

let the: App | undefined, tray: Tray | undefined, quitting = false;
const dataDir = app.getPath('userData'), clientFile = process.env.COMPUTER_USE_CLIENT_FILE;
const say = (body: string) => { if (Notification.isSupported()) new Notification({ title: NAME, body, silent: true }).show(); };
/** Where it happened, without the message: that could quote a window. */
const what = (e: unknown) => (e instanceof Error ? `${e.name} ${(e as NodeJS.ErrnoException).code ?? ''}\n${(e.stack ?? '').split('\n').filter(l => /^\s+at /.test(l)).join('\n')}` : typeof e);
const crash = (e: unknown) => { try { appendFileSync(join(dataDir, 'service.log'), `crash: ${what(e)}\n`); } catch { /* nothing left to do */ } };
process.on('unhandledRejection', crash);
process.on('uncaughtException', e => { crash(e); app.exit(1); }); // the exit handlers release keys and end the engine

/** A round dot: grey is off, green watches, orange controls, red was stopped. */
function icon(color: [number, number, number]) {
  const n = 32, b = Buffer.alloc(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = Math.min(1, Math.max(0, 13.5 - Math.hypot(x - 15.5, y - 15.5))), i = (y * n + x) * 4;
    b[i] = color[2] * a; b[i + 1] = color[1] * a; b[i + 2] = color[0] * a; b[i + 3] = 255 * a; // BGRA, premultiplied
  }
  return nativeImage.createFromBitmap(b, { width: n, height: n, scaleFactor: 2 });
}
const ICONS = { off: icon([140, 140, 140]), watching: icon([46, 160, 67]), controlling: icon([240, 136, 20]), stopped: icon([210, 45, 45]) };

type Plain = Exclude<Action, { app: string } | { id: string }>['do'];
const run: Record<Plain, (a: App) => unknown> = {
  on: a => a.service.start(), off: a => a.service.stop(), stop: a => brake(a, true), allow: a => brake(a, false), clear: a => a.service.clearDrawings(),
  ask: a => a.settings.update({ askBeforeMouse: !a.settings.get().askBeforeMouse }),
  connectLocal: a => { a.connectLocal(); return dialog.showMessageBox({ type: 'info', title: NAME, message: 'Tento notebook je pripojený.', detail: `Nastavenie pre Claude Code je v súbore ${a.files.local}.` }); },
  async connectOther(a) {
    const c = a.connectOther();
    const r = await dialog.showMessageBox({
      type: 'info', title: NAME, message: 'Nastavenie pre iný počítač', buttons: ['Kopírovať', 'Zavrieť'], defaultId: 0, cancelId: 1,
      detail: `Vlož ho na druhom počítači do súboru ~/.config/computer-use/client.json. Token sa ukáže len teraz, nikomu ho neposielaj.${c.needsHost ? '\n\nAdresu notebooku v tailnete ešte nepoznám. Doplň ju do allowedHosts v nastaveniach a do url v tomto súbore.' : ''}\n\nPo minúte sa schránka vymaže.`,
    });
    if (r.response !== 0) return;
    await clipboard.writeText(c.json);
    setTimeout(async () => { try { if (await clipboard.readText() === c.json) await clipboard.clear(); } catch (e) { crash(e); } }, 60_000);
  },
  actions(a) { if (!existsSync(a.files.actions)) writeFileSync(a.files.actions, ''); return shell.openPath(a.files.actions); },
  settings: a => shell.openPath(a.files.settings),
  reload(a) { try { a.settings.reload(); if (a.settings.problems().length) dialog.showErrorBox(NAME, a.settings.problems().join('\n')); else say('Nastavenia sú načítané. Zmena portu alebo cesty k motoru platí až po novom spustení.'); } catch { dialog.showErrorBox(NAME, 'Súbor s nastaveniami má chybu v zápise JSON. Platia doterajšie nastavenia.'); } },
  engine: a => a.service.restartEngine(), quit: () => app.quit(),
};
function brake(a: App, stop: boolean): void {
  if (a.service.state().mode === 'off') return;
  if (!stop) { a.service.allow(); return; }
  if (!a.service.state().stopped) a.service.panic();
  say('Všetko je zastavené. Ovládanie povolíš v ponuke pri hodinách alebo ďalším stlačením Ctrl+Shift+X.');
}
function perform(x: Action): void {
  const a = the;
  if (!a) return;
  const list = a.settings.get().privateApps;
  const job = x.do === 'hide' ? () => a.settings.update({ privateApps: [...list, x.app] })
    : x.do === 'show' ? () => a.settings.update({ privateApps: list.filter(p => p !== x.app) })
    : x.do === 'revoke' ? () => a.clients.revoke(x.id) : () => run[x.do as Plain](a);
  void (async () => { try { await job(); } catch (e) { crash(e); dialog.showErrorBox(NAME, 'Nepodarilo sa to. Podrobnosti sú v súbore service.log v priečinku s nastaveniami.'); } })();
}
const native = (i: Item): MenuItemConstructorOptions => i === 'line' ? { type: 'separator' } : {
  label: i.label.replace(/&/g, '&&'), enabled: !!(i.click || i.items), ...(i.checked === undefined ? {} : { type: 'checkbox' as const, checked: i.checked }),
  ...(i.items ? { submenu: i.items.map(native) } : {}), ...(i.click ? { click: () => perform(i.click!) } : {}),
};
let shown = '';
function refresh(): void {
  if (!the || !tray || quitting) return;
  const s = the.service.state(), title = trayTitle(s);
  if (title !== shown) { shown = title; tray.setImage(ICONS[s.stopped && s.mode !== 'off' ? 'stopped' : s.mode]); tray.setToolTip(title); the.log(`tray: ${title}`); }
}
function menu(): void {
  if (!the || !tray) return;
  const items = trayMenu(the.service.state(), { privateApps: the.settings.get().privateApps, frontApp: the.service.frontApp(), clients: the.clients.list() });
  tray.popUpContextMenu(Menu.buildFromTemplate(items.map(native)));
}

async function overlay(win: ReturnType<typeof createWinApi>): Promise<Overlay | null> {
  try { return (await import('../../overlay/index.ts')).createOverlay({ windows: () => win.windows() }); } catch (e) { crash(e); return null; }
}
/** Loaded by name, so that the app also runs without this part and says so when it is asked for. */
async function locator(win: WinApi): Promise<() => TextLocator | null> {
  const file: string = '../../locate/index.ts';
  try { const m = await import(file) as { createTextLocator(win: WinApi): TextLocator }; return () => m.createTextLocator(win); } catch (e) { crash(e); return () => null; }
}
app.on('window-all-closed', () => {}); // the tray keeps the app alive
app.on('second-instance', (_, argv) => { if (argv.includes(QUIT)) app.quit(); else say('Už beží. Nájdeš ho v ponuke pri hodinách.'); });
app.on('before-quit', e => {
  if (quitting) return;
  e.preventDefault(); quitting = true;
  globalShortcut.unregisterAll();
  const late = new Promise(r => setTimeout(r, 6000));
  void Promise.race([the?.quit() ?? Promise.resolve(), late]).catch(crash).finally(() => { tray?.destroy(); app.quit(); });
});

void app.whenReady().then(async () => {
  tray = new Tray(ICONS.off);
  tray.setToolTip(NAME); tray.on('click', menu); tray.on('right-click', menu);
  const win = createWinApi({ log: line => the?.log(line) });
  the = await startApp({
    dataDir, home: homedir(), win, overlay: await overlay(win), locator: await locator(win), ...(clientFile ? { clientFile } : {}), onChange: refresh,
    /** A large PNG over a slow tailnet costs more than JPEG loses. */
    encode: png => {
      if (png.length < 400_000) return { data: png, mimeType: 'image/png' };
      const jpeg = nativeImage.createFromBuffer(Buffer.from(png)).toJPEG(88);
      return jpeg.length && jpeg.length < png.length ? { data: jpeg, mimeType: 'image/jpeg' } : { data: png, mimeType: 'image/png' };
    },
  });
  if (clientFile && !existsSync(clientFile)) the.connectLocal(); // a trial folder connects its own Claude Code by itself
  if (!globalShortcut.register(SHORTCUT, () => { if (the) brake(the, !the.service.state().stopped); })) say('Skratku Ctrl+Shift+X používa iný program. Zastaviť sa dá v ponuke pri hodinách.');
  refresh();
  if (the.settings.problems().length) say(`Chyba v nastaveniach. ${the.settings.problems().join(' ')}`);
}).catch((e: NodeJS.ErrnoException) => {
  crash(e);
  dialog.showErrorBox(NAME, e.code === 'EADDRINUSE' ? 'Port služby už používa iný program. Zmeň port v súbore settings.json.' : e instanceof SyntaxError || e.name === 'ZodError' ? `Súbor settings.json alebo clients.json v priečinku ${dataDir} je poškodený. Oprav ho alebo ho premenuj a spusti službu znova.` : 'Služba sa nespustila. Podrobnosti sú v súbore service.log.');
  app.exit(1);
});
