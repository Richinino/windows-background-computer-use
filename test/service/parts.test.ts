import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FakeEngine } from '../../src/engine/fake.ts';
import { EngineError } from '../../src/contract.ts';
import { createColors, PALETTE } from '../../src/service/colors.ts';
import { createGameWatcher, findGame } from '../../src/service/games.ts';
import { createLease } from '../../src/service/lease.ts';
import { createActionLog } from '../../src/service/log.ts';
import { createClients, createSettings, jsonFile } from '../../src/service/settings.ts';
import { createSupervisor } from '../../src/service/supervisor.ts';
import { cut, difference } from '../../src/service/trees.ts';
import { FakeWin } from '../../src/win/fake.ts';
import { rig, notepad } from './rig.ts';

describe('games', () => {
  test.each(['VALORANT-Win64-Shipping.exe', 'RiotClientServices.exe', 'vgc.exe', 'FortniteClient-Win64-Shipping.exe', 'RocketLeague.exe', 'LeagueClientUx.exe', 'EasyAntiCheat_EOS.exe', 'BEService_x64.exe', 'Minecraft.Windows.exe'])('%s', p => {
    const win = new FakeWin(); win.processes = ['explorer.exe', p];
    expect(findGame(win)).toBeTruthy();
  });
  test('Java only with a Minecraft window; own additions; ordinary programs are fine', () => {
    const win = new FakeWin(); win.processes = ['javaw.exe', 'chrome.exe', 'vgcapture.exe'];
    expect(findGame(win)).toBeNull();
    win.addWindow({ app: 'chrome.exe', title: 'Minecraft Wiki' }); expect(findGame(win)).toBeNull();
    win.addWindow({ app: 'javaw.exe', title: 'Minecraft* 1.21' }); expect(findGame(win)).toBe('Minecraft');
    win.processes = ['Hra.exe']; expect(findGame(win, ['hra.exe'])).toBe('hra');
  });
  test('asks Windows once per look, not once per question', () => {
    vi.useFakeTimers();
    const win = new FakeWin(), spy = vi.spyOn(win, 'processNames'), seen: (string | null)[] = [];
    const w = createGameWatcher({ win, extra: () => [], onChange: g => seen.push(g), everyMs: 3000 });
    w.start(); for (let i = 0; i < 50; i++) w.current();
    expect(spy).toHaveBeenCalledTimes(1);
    win.processes = ['vgc.exe']; vi.advanceTimersByTime(3000); win.processes = []; vi.advanceTimersByTime(3000);
    expect(seen).toEqual(['Vanguard', null]);
    w.stop(); vi.useRealTimers();
  });
  test('a game in the middle of the work stops the engine, refuses in Slovak, and the end of it brings the engine back', async () => {
    const r = rig(); await r.service.start();
    expect(r.engine.running()).toBe(true);
    r.win.processes = ['VALORANT.exe'];
    r.settings.update({}); // looks at once, like the next tick of the watcher
    await vi.waitFor(() => expect(r.engine.running()).toBe(false));
    const calls = r.engine.calls.length, a = await r.call('look');
    expect(a.text).toContain('Beží VALORANT'); expect(a.isError).toBe(true); expect(r.engine.calls.slice(calls).some(c => c.method === 'start' || c.method === 'look')).toBe(false);
    expect(await r.service.summary()).toContain('Obrazovka');
    r.win.processes = []; r.settings.update({});
    await vi.waitFor(() => expect(r.engine.running()).toBe(true));
    await r.service.stop();
  });
  test('never starts the engine next to a running game', async () => {
    const r = rig(); r.win.processes = ['vgc.exe'];
    await r.service.start(); await r.service.restartEngine();
    expect(r.engine.calls.some(c => c.method === 'start')).toBe(false); expect(r.service.state().engine).toBe('game');
    await r.service.stop();
  });
});

describe('supervisor', () => {
  beforeEach(() => { vi.useFakeTimers(); }); afterEach(() => { vi.useRealTimers(); });
  const make = () => { const engine = new FakeEngine([], { running: false }), s = createSupervisor({ engine, findGame: () => null, log: () => {} }); return { engine, s, starts: () => engine.calls.filter(c => c.method === 'start').length }; };
  test('restarts after a crash three times, then says so and waits for the user', async () => {
    const { engine, s, starts } = make(); await s.on();
    for (let i = 0; i < 3; i++) { engine.crash(); await vi.advanceTimersByTimeAsync(20_000); expect(engine.running()).toBe(true); }
    engine.crash(); await vi.advanceTimersByTimeAsync(120_000);
    expect(starts()).toBe(4); expect(s.state()).toBe('failed'); expect(s.explain()).toContain('nepodarilo'); expect(await s.ready()).toBe(false);
    await s.on(); expect(engine.running()).toBe(true); await s.off();
  });
  test('a long quiet run forgives old crashes', async () => {
    const { engine, s } = make(); await s.on();
    for (let i = 0; i < 6; i++) { engine.crash(); await vi.advanceTimersByTimeAsync(20_000 + 11 * 60_000); }
    expect(s.state()).toBe('running'); await s.off();
  });
  test('a failed start is tried again; off means off', async () => {
    const { engine, s } = make(); engine.fail = new EngineError('failed', 'x'); await s.on();
    expect(s.state()).toBe('starting'); await vi.advanceTimersByTimeAsync(2000); expect(s.state()).toBe('running');
    await s.off(); await vi.advanceTimersByTimeAsync(60_000); expect(engine.running()).toBe(false); expect(s.state()).toBe('off');
  });
});
test('without an engine the service still answers and says what is missing', async () => {
  const r = rig({ engine: null }); await r.service.start();
  expect(await r.service.summary()).toContain('Poznámkový blok, „Zoznam.txt“');
  expect((await r.call('context')).text).toContain('motor nie je nainštalovaný');
  expect((await r.call('look')).text).toContain('chýba motor'); await r.service.stop();
});
test('a crash between two calls is repaired by the next one', async () => {
  const r = rig(); await r.service.start(); r.engine.crash();
  expect((await r.call('look')).text).toContain('Uložiť'); await r.service.stop();
});

test('one controller at a time, free after two idle minutes, never during a running call', () => {
  let t = 0; const l = createLease({ now: () => t }), a = l.take('a', 'server') as { done(): void };
  t = 500_000; expect(l.take('b', 'notebook')).toEqual({ busy: 'server', seconds: 120 });
  a.done(); t += 100_000; expect(l.take('b', 'notebook')).toEqual({ busy: 'server', seconds: 20 });
  t += 20_000; expect(l.take('b', 'notebook')).toHaveProperty('done'); expect(l.holder()).toBe('notebook');
  l.release('a'); expect(l.holder()).toBe('notebook');
});
test('busy for a second client, which may still read; a client that leaves frees the place', async () => {
  const r = rig(); await r.service.start(); const steps = [{ do: 'click', on: { name: 'Uložiť' } }];
  await r.call('act', { steps });
  const b = await r.call('act', { steps }, r.other);
  expect(b.text).toMatch(/busy: .*server.*120 s/); expect((await r.call('look', {}, r.other)).isError).toBeUndefined();
  r.service.end('s1'); expect((await r.call('act', { steps }, r.other)).isError).toBeUndefined(); await r.service.stop();
});
test('Ctrl+Shift+X stops a running call at once, ends the engine, blocks control and lets the user allow it again', async () => {
  const r = rig(); await r.service.start(); r.engine.onAct = () => new Promise(() => {});
  const p = r.call('act', { steps: [{ do: 'click', on: { name: 'Uložiť' } }] }); await vi.waitFor(() => expect(r.engine.calls.some(c => c.method === 'act')).toBe(true));
  const t = performance.now(); expect(r.service.panic()).toBe(true); const a = await p;
  expect(performance.now() - t).toBeLessThan(200); expect(a.text).toContain('Ctrl+Shift+X'); expect(r.engine.calls.some(c => c.method === 'stop')).toBe(true); expect(r.screen.log).toContain('clear');
  r.engine.onAct = null;
  expect((await r.call('act', { steps: [{ do: 'click', on: { name: 'Uložiť' } }] })).isError).toBe(true);
  expect((await r.call('look')).text).toContain('Uložiť');
  expect(r.service.panic()).toBe(false); expect((await r.call('act', { steps: [{ do: 'click', on: { name: 'Uložiť' } }] })).isError).toBeUndefined(); await r.service.stop();
});
test('off: nothing is read, the hook gets nothing, the engine is gone', async () => {
  const r = rig(); await r.service.start(); expect(r.service.state().mode).toBe('watching'); await r.service.stop();
  expect(await r.service.summary()).toBe(''); expect((await r.call('context')).text).toContain('vypnutá'); expect(r.engine.running()).toBe(false); expect(r.screen.log.at(-1)).toBe('off');
});
test('a locked laptop is neither read nor controlled', async () => {
  const r = rig(); await r.service.start(); r.win.locked = true;
  expect((await r.call('look')).text).toContain('zamknutý'); expect((await r.call('act', { steps: [{ do: 'key', keys: ['enter'] }] })).text).toContain('zamknutý'); await r.service.stop();
});

test('tokens are stored only as hashes and can be revoked', () => {
  const file = jsonFile(), c = createClients(file), { id, token } = c.add('server');
  expect(token).toMatch(/^cu_[\w-]{43}$/); expect(JSON.stringify(file.read())).not.toContain(token); expect(JSON.stringify(c.list())).not.toMatch(/hash/);
  expect(c.verify(token)?.name).toBe('server'); expect(c.verify(`${token}x`)).toBeNull(); expect(createClients(file).verify(token)?.id).toBe(id);
  c.revoke(id); expect(c.verify(token)).toBeNull();
});
test('settings survive a restart, a byte order mark and nonsense in one field', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'cu-')), 'a', 'settings.json'), s = createSettings(jsonFile(path));
  expect(s.get()).toMatchObject({ port: 7820, askBeforeMouse: false, allowedHosts: [] });
  s.update({ allowedHosts: ['laptop.example.ts.net'] }); expect(createSettings(jsonFile(path)).get().allowedHosts).toEqual(['laptop.example.ts.net']);
  if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(createSettings({ read: () => ({ port: 'x', privateApps: ['a'] }), write() {} }).get()).toMatchObject({ port: 7820, privateApps: ['a'] });
});
test('the action log has no typed text, no code and stays one line per call', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'cu-')), 'actions.log'), log = createActionLog({ path });
  log.add('server', 'a\nb'); expect(readFileSync(path, 'utf8')).toMatch(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \[server\] a b\n$/);
  const r = rig(); await r.service.start();
  await r.call('act', { steps: [{ do: 'type', text: 'milý denník' }, { do: 'set', on: { name: 'Text' }, value: 'tajné' }, { do: 'key', keys: ['q'] }, { do: 'key', keys: ['ctrl', 's'] }] });
  await r.call('script', { code: 'return "kód"' });
  const text = r.actions.recent().join('\n');
  expect(text).toContain('[server] písanie (11 znakov), vyplnenie poľa „Text“ (5 znakov), klávesy kláves, klávesy ctrl+s: neoverené'); expect(text).not.toMatch(/denník|tajné|kód|\bq\b/); await r.service.stop();
});
test('colours: different by default, the same again after a new connection', () => {
  const c = createColors(), all = Array.from({ length: PALETTE.length }, (_, i) => c.of(`s${i}`, 'x')); expect(new Set(all).size).toBe(PALETTE.length);
  c.free('s3'); expect(c.of('neskôr', 'x')).toBe(all[3]);
});
test('difference and cut', () => {
  expect(difference(notepad, notepad.replaceAll('[3]', '[8]'))).toBe(''); expect(difference(notepad, '- Window "Iné"')).toBeNull();
  expect(cut('riadok\n'.repeat(100), 50)).toMatch(/^(riadok\n)+\(skrátené/);
});
