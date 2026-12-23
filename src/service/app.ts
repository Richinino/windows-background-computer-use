// Everything about the app that does not need Electron: where files are, what the tray says, how a client is added.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Engine, TextLocator, WinApi } from '../contract.ts';
import type { Screen } from './core.ts';
import { friendlyApp } from '../context/index.ts';
import { createCuaEngine } from '../engine/cua.ts';
import type { Encode } from './exit.ts';
import { createHttp } from './http.ts';
import { createActionLog } from './log.ts';
import { createService } from './service.ts';
import { createClients, createSettings, hostOf, jsonFile } from './settings.ts';

export type AppDeps = { dataDir: string; home: string; win: WinApi; overlay: Screen | null; locator?: () => TextLocator | null; encode?: Encode; onChange?: () => void; /** Tests pass their own. */ engine?: Engine | null; port?: number; /** Where the token for this computer's Claude Code goes, when not into the home folder. */ clientFile?: string };
export const LOCAL_CLIENT = 'tento notebook';

export async function startApp(d: AppDeps) {
  const file = (name: string) => join(d.dataDir, name);
  const technical = createActionLog({ path: file('service.log') }), log = (line: string) => technical.add('service', line);
  const settings = createSettings(jsonFile(file('settings.json'))), clients = createClients(jsonFile(file('clients.json'))), actions = createActionLog({ path: file('actions.log') });
  if (!existsSync(file('settings.json'))) settings.update({}); // so that there is something to open and edit
  const driverPath = settings.get().driverPath || file(join('driver', 'cua-driver.exe'));
  // The driver's own output can name windows and pages, so it is not written down.
  const engine = d.engine !== undefined ? d.engine : existsSync(driverPath) ? createCuaEngine({ driverPath, log: line => { if (!line.startsWith('driver:')) log(line); } }) : null;
  const service = createService({ win: d.win, engine, overlay: d.overlay, settings, clients, actions, log, ...(d.locator ? { locator: d.locator } : {}), ...(d.encode ? { encode: d.encode } : {}), ...(d.onChange ? { onChange: d.onChange } : {}) });
  const http = createHttp({ service, clients, settings, log }), port = await http.listen(d.port ?? settings.get().port);
  void service.start().catch(e => log(`start failed: ${(e as Error).name}`));

  const localConfig = d.clientFile || join(d.home, '.config', 'computer-use', 'client.json');
  return {
    service, settings, clients, port, log, files: { settings: file('settings.json'), actions: file('actions.log'), local: localConfig },
    /** Gives this computer's own Claude Code a token and writes its settings file. The old token of this computer ends. */
    connectLocal(): void {
      mkdirSync(dirname(localConfig), { recursive: true });
      let other: object = {};
      try { other = JSON.parse(readFileSync(localConfig, 'utf8').replace(/^\uFEFF/, '')) as object; } catch { /* none yet */ }
      const old = clients.list().filter(c => c.name === LOCAL_CLIENT), { token } = clients.add(LOCAL_CLIENT), next = `${localConfig}.new`;
      writeFileSync(next, `${JSON.stringify({ ...other, url: `http://127.0.0.1:${port}`, token }, null, 2)}\n`, { mode: 0o600 });
      renameSync(next, localConfig);
      for (const c of old) clients.revoke(c.id);
    },
    /** Content of client.json for another computer. Shown once; the token exists nowhere else. */
    connectOther(): { json: string; needsHost: boolean } {
      const { token } = clients.add('iný počítač'), host = settings.get().allowedHosts.map(hostOf).find(Boolean);
      return { json: JSON.stringify({ url: `https://${host ?? 'NAZOV-NOTEBOOKU.TAILNET.ts.net:7820'}`, token }, null, 2), needsHost: !host };
    },
    async quit(): Promise<void> { await http.close(); await service.stop(); },
  };
}
export type App = Awaited<ReturnType<typeof startApp>>;

// ---- the tray, as plain data ----
export type Item = { label: string; click?: Action; checked?: boolean; items?: Item[] } | 'line';
export type Action =
  | { do: 'on' | 'off' | 'stop' | 'allow' | 'clear' | 'ask' | 'connectLocal' | 'connectOther' | 'actions' | 'settings' | 'reload' | 'engine' | 'quit' }
  | { do: 'hide' | 'show'; app: string } | { do: 'revoke'; id: string };
type State = ReturnType<App['service']['state']>;
const MODE = { off: 'vypnuté', watching: 'pozerá', controlling: 'ovláda' };

export function trayTitle(s: State): string {
  return `Computer Use: ${s.stopped && s.mode !== 'off' ? 'ovládanie zastavené' : MODE[s.mode]}${s.settingsProblems.length ? ', chyba v nastaveniach' : ''}`;
}
export function trayMenu(s: State, o: { privateApps: string[]; frontApp: string | null; clients: { id: string; name: string; createdAt: string }[] }): Item[] {
  const day = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${Number(d)}. ${Number(m)}. ${y}`; };
  const front = o.frontApp && !o.privateApps.some(a => a.toLowerCase() === o.frontApp!.toLowerCase()) ? o.frontApp : null;
  return [
    { label: `Stav: ${MODE[s.mode]}${s.controller ? ` (${s.controller})` : ''}` },
    ...(s.mode === 'off' ? [] : [{ label: s.engineText[0]!.toUpperCase() + s.engineText.slice(1) }]),
    ...(s.settingsProblems.length ? [{ label: 'Chyba v nastaveniach', items: [...s.settingsProblems.map((label): Item => ({ label })), 'line', { label: 'Otvoriť nastavenia', click: { do: 'settings' } }, { label: 'Načítať nastavenia znova', click: { do: 'reload' } }] }] as Item[] : []),
    'line',
    s.mode === 'off' ? { label: 'Zapnúť', click: { do: 'on' } } : { label: 'Vypnúť', click: { do: 'off' } },
    ...(s.mode === 'off' ? [] : [s.stopped ? { label: 'Znova povoliť ovládanie\tCtrl+Shift+X', click: { do: 'allow' } } : { label: 'Zastaviť ovládanie\tCtrl+Shift+X', click: { do: 'stop' } }] as Item[]),
    { label: 'Zmazať kreslenie', click: { do: 'clear' } },
    { label: 'Pýtať sa pred použitím myši', checked: s.askBeforeMouse, click: { do: 'ask' } },
    'line',
    { label: 'Zakázané programy', items: [
      { label: 'Vždy zakázané: správcovia hesiel, banky a anonymné okná' },
      ...o.privateApps.map((app): Item => ({ label: `Povoliť znova: ${friendlyApp(app)}`, click: { do: 'show', app } })),
      ...(front ? ['line', { label: `Zakázať: ${friendlyApp(front)}`, click: { do: 'hide', app: front } }] as Item[] : []),
    ] },
    { label: 'Pripojené počítače', items: [
      ...o.clients.map((c): Item => ({ label: `${c.name} (od ${day(c.createdAt)})`, items: [{ label: 'Zrušiť prístup', click: { do: 'revoke', id: c.id } }] })),
      ...(o.clients.length ? ['line' as const] : []),
      { label: 'Pripojiť tento notebook', click: { do: 'connectLocal' } }, { label: 'Pripojiť iný počítač…', click: { do: 'connectOther' } },
    ] },
    'line',
    { label: 'Čo agenti robili', click: { do: 'actions' } },
    { label: 'Otvoriť nastavenia', click: { do: 'settings' } }, { label: 'Načítať nastavenia znova', click: { do: 'reload' } },
    ...(s.mode === 'off' || s.engine === 'missing' ? [] : [{ label: 'Reštartovať motor', click: { do: 'engine' } }] as Item[]),
    'line', { label: 'Ukončiť', click: { do: 'quit' } },
  ];
}
