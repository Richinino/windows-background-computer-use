import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { startApp, trayMenu, trayTitle, type App, type Item } from '../../src/service/app.ts';
import { rig } from './rig.ts';

let app: App | undefined;
afterEach(async () => { await app?.quit(); app = undefined; });
const begin = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cu-')), r = rig();
  app = await startApp({ dataDir: dir, home: dir, win: r.win, overlay: r.screen, engine: r.engine, port: 0 }); // any free port: a number chosen here could be taken before it is used
  return { dir, r, app };
};
const context = async (json: string) => { const { url, token } = JSON.parse(json) as { url: string; token: string }; return fetch(`${url}/context`, { headers: { authorization: `Bearer ${token}` } }); };

test('connecting this laptop writes working settings and ends the older token', async () => {
  const { app: a } = await begin();
  a.connectLocal(); const first = readFileSync(a.files.local, 'utf8');
  expect((await context(first)).status).toBe(200);
  a.connectLocal(); expect((await context(first)).status).toBe(401); expect((await context(readFileSync(a.files.local, 'utf8'))).status).toBe(200);
  expect(a.clients.list()).toHaveLength(1);
});
test('another computer gets the tailnet address from the settings, and no token is stored on this side', async () => {
  const { app: a, dir } = await begin();
  expect(a.connectOther().needsHost).toBe(true); a.settings.update({ allowedHosts: ['laptop.example.ts.net'] });
  const { json } = a.connectOther(), { url, token } = JSON.parse(json) as { url: string; token: string };
  expect(url).toBe('https://laptop.example.ts.net');
  for (const f of ['clients.json', 'settings.json']) expect(readFileSync(join(dir, f), 'utf8')).not.toContain(token);
});
test('the tray says the state in Slovak and offers what makes sense', async () => {
  const { app: a } = await begin(), labels = (items: Item[]): string[] => items.flatMap(i => (i === 'line' ? [] : [i.label, ...labels(i.items ?? [])]));
  const menu = () => labels(trayMenu(a.service.state(), { privateApps: ['blender.exe'], frontApp: a.service.frontApp(), clients: [{ id: 'x', name: 'server', createdAt: '2026-12-23T08:00:00Z' }] }));
  expect(trayTitle(a.service.state())).toBe('Computer Use: pozerá');
  expect(menu()).toEqual(expect.arrayContaining(['Stav: pozerá', 'Vypnúť', 'Povoliť znova: Blender', 'Zakázať: Poznámkový blok', 'server (od 23. 12. 2026)', 'Zrušiť prístup']));
  a.service.panic(); expect(trayTitle(a.service.state())).toContain('zastavené'); expect(menu().join()).toContain('Znova povoliť');
  await a.service.stop(); expect(trayTitle(a.service.state())).toBe('Computer Use: vypnuté'); expect(menu()).toContain('Zapnúť');
});
test.each(['laptop.example.ts.net:7820', 'https://Laptop.example.ts.net:7820/'])('another computer gets the address with its port: %s', async entry => {
  const dir = mkdtempSync(join(tmpdir(), 'cu-')), a = await startApp({ dataDir: dir, home: dir, win: rig().win, overlay: null, engine: null, port: 0, clientFile: join(dir, 'client.json') });
  try {
    a.settings.update({ allowedHosts: [entry] }); const c = a.connectOther(), { url, token } = JSON.parse(c.json);
    expect(url).toBe('https://laptop.example.ts.net:7820'); expect(c.needsHost).toBe(false);
    const ask = (host: string) => new Promise<number>(done => { http.get({ port: a.port, path: '/context', headers: { host, authorization: `Bearer ${token}` } }, r => { r.resume(); done(r.statusCode!); }); });
    expect(await ask('laptop.example.ts.net:7820')).not.toBe(403); expect(await ask('laptop.example.ts.net:443')).toBe(403);
    const settings: string = '../../plugin/scripts/settings.mjs', { loadSettings } = await import(settings) as { loadSettings(env: object): { url: URL } | null };
    a.connectLocal(); expect(loadSettings({ COMPUTER_USE_CLIENT_FILE: join(dir, 'client.json') })?.url.port).toBe(String(a.port)); expect(JSON.parse(readFileSync(join(dir, 'client.json'), 'utf8')).url).toBe(`http://127.0.0.1:${a.port}`); // the file named by the trial, not the one in the home folder
  } finally { await a.quit(); }
});
