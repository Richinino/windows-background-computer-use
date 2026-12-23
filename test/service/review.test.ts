// Defects found by the two independent reviews of 2026-12-23 and their neighbours. All but four controls failed before the fixes: similar program names, a cancelled read, a file that is not JSON, a missing voice.
// In the second review the controls are the programs that still start, selecting in Explorer, and other programs.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { EngineError, type LookResult } from '../../src/contract.ts';
import { trayMenu, trayTitle } from '../../src/service/app.ts';
import { isLookOnly, isLookOnlyName, leavesWindow, typesText } from '../../src/service/lookonly.ts';
import { createLease } from '../../src/service/lease.ts';
import { createSettings, jsonFile } from '../../src/service/settings.ts';
import { notepad, picture, rig, tick, webPage } from './rig.ts';

const BALANCE = 'Zostatok 1234 EUR', click = [{ do: 'click', on: { name: 'Ďalej' } }];
const shop = { windowId: 1, app: 'chrome.exe', title: 'Obchod - Google Chrome', tree: webPage('Obchod', 'https://obchod.example/kosik') };
const bank = { title: 'Prehľad účtov - Google Chrome', tree: webPage('Prehľad účtov', 'https://moja.tatrabanka.sk/ucty', [`Text "${BALANCE}"`]) };
const model = (row: string) => ({ windowId: 1, app: 'blender.exe', title: 'Model', tree: `- Window "Model"\n  - [1] Button "${row}"` });
let r: ReturnType<typeof rig> | undefined;
const up = async (o: Parameters<typeof rig>[0] = {}) => { r = rig(o); await r.service.start(); return r; };
afterEach(async () => { await r?.service.stop(); r = undefined; });
type Rig = ReturnType<typeof rig>;
const did = (x: Rig) => [...x.engine.calls.filter(c => /^(act|script|open|page)$/.test(c.method)).map(c => c.method), ...x.win.log.map(e => e.op), ...x.locators.flatMap(l => l.selected)];

describe('2. windows that are only for looking', () => {
  test.each([['WindowsTerminal.exe', 'x'], ['Orca.exe', 'x'], ['Claude.exe', 'x'], ['Code.exe', 'x'], ['Code - Insiders.exe', 'x'], ['Cursor.exe', 'x'], ['Windsurf.exe', 'x'], ['idea64.exe', 'x'], ['pycharm64.exe', 'x'],
    ['alacritty.exe', 'x'], ['wezterm-gui.exe', 'x'], ['mintty.exe', 'x'], ['conhost.exe', 'x'], ['OpenConsole.exe', 'x'], ['putty.exe', 'x'], ['SearchHost.exe', 'x'], ['explorer.exe', 'Spustiť'], ['explorer.exe', 'Run'], ['explorer.exe', '']])('%s (%s): nothing is sent, reading and drawing work', async (app, title) => {
    const x = await up({ windows: [{ windowId: 1, app, title, tree: notepad }] }); x.places['Uložiť'] = [[{ x: 200, y: 200, width: 20, height: 20 }]];
    expect((await x.call('look', { window: 1 })).isError).toBeUndefined(); await x.call('look', { window: 1, mode: 'image' });
    for (const [tool, args] of [
      ['act', { steps: [{ do: 'click', on: { name: 'Uložiť' } }] }], ['act', { steps: [{ do: 'select', text: 'mlieko' }] }], ['script', { code: 'return 1' }],
      ['use_mouse', { steps: [{ do: 'click', at: { x: 5, y: 5 } }] }], ['use_mouse', { steps: [{ do: 'right_click', on: 'Uložiť' }] }], ['use_mouse', { steps: [{ do: 'scroll', at: { x: 5, y: 5 }, notches: 1 }] }],
    ] as const) { const a = await x.call(tool, { window: 1, ...args }); expect(a.isError, `${tool}: ${a.text}`).toBe(true); expect(a.text).toContain('len na čítanie'); }
    expect(did(x)).toEqual([]);
    expect((await x.call('point', { window: 1, shape: 'circle', on: 'Uložiť' })).text).toContain('Ukázané');
  });
  test('ordinary programs with similar names stay usable', () => {
    for (const app of ['notepad.exe', 'Codeblocks-notes.exe', 'chrome.exe', 'blender.exe', 'Discord.exe', 'winword.exe', 'explorer.exe', 'shutter.exe', 'cmdlet-notes.exe']) expect(isLookOnly({ app, title: 'Dokumenty' }), app).toBe(false);
    for (const name of ['notepad', 'Word', 'Spotify', 'Visio', 'Barcode Studio']) expect(isLookOnlyName(name), name).toBe(false);
  });
  test('open does not start them either, by any of their names', async () => {
    const x = await up();
    for (const app of ['Code', 'Visual Studio Code', 'cursor', 'Orca', 'Claude', 'Windows Terminal', 'Príkazový riadok', 'pwsh', 'alacritty', 'C:\\Programs\\Cursor\\Cursor.exe', 'PyCharm Community Edition']) expect((await x.call('open', { app })).isError, app).toBe(true);
    expect(did(x)).toEqual([]);
  });
  test('the service does not answer its own questions', async () => {
    const x = await up({ windows: [{ windowId: 1, app: 'electron.exe', title: 'Otázka', pid: process.pid, tree: '- Window "Otázka"\n  - [1] Button "Povoliť"' }] });
    expect((await x.call('act', { window: 1, steps: [{ do: 'click', on: { name: 'Povoliť' } }] })).text).toContain('Odpovedá v ňom používateľ'); expect(did(x)).toEqual([]);
  });
  const folder = '- Window "Dokumenty"\n  - [1] Edit "Panel s adresou" [value="Dokumenty" actions=[set_value]]\n  - Group "Address Bar" [id=PART_AutoSuggestBox]\n    - [2] Edit "Text" [actions=[set_value]]\n  - [3] Edit "Vyhľadávanie" [actions=[set_value]]\n  - [4] Edit "Cieľ" [value="C:\\\\Users" actions=[set_value]]\n  - [5] ListItem "Plán"';
  test('Explorer: no text gets into the address field', async () => {
    const x = await up({ windows: [{ windowId: 1, app: 'explorer.exe', title: 'Dokumenty', tree: folder }] }); await x.call('look', { window: 1, mode: 'image' });
    for (const step of [{ do: 'set', on: { name: 'Panel s adresou' }, value: 'cmd' }, { do: 'set', on: { name: 'Text' }, value: 'cmd' }, { do: 'set', on: { name: 'Cieľ' }, value: 'cmd' }, { do: 'set', on: { ref: 's1:3' }, value: 'cmd' }, { do: 'type', text: 'cmd' }, { do: 'type', on: { name: 'Nie je tu' }, text: 'cmd' },
      { do: 'key', keys: ['c'] }, { do: 'key', keys: ['ctrl', 'v'] }, { do: 'key', keys: ['shift', 'Insert'] }]) expect((await x.call('act', { window: 1, steps: [step, { do: 'key', keys: ['enter'] }] })).text, JSON.stringify(step)).toContain('Prieskumník');
    for (const step of [{ do: 'type', text: 'cmd' }, { do: 'keys', keys: ['c'] }, { do: 'keys', keys: ['ctrl', 'v'] }]) expect((await x.call('use_mouse', { window: 1, steps: [step] })).text).toContain('Prieskumník');
    expect((await x.call('script', { window: 1, code: 'x' })).text).toContain('Prieskumník');
    expect(did(x)).toEqual([]);
    expect((await x.call('act', { window: 1, steps: [{ do: 'set', on: { name: 'Vyhľadávanie' }, value: 'faktúra' }, { do: 'key', keys: ['enter'] }, { do: 'double_click', on: { name: 'Plán' } }] })).isError).toBeUndefined();
  });
  test('no shortcut leads to the Start menu or another window', async () => {
    const x = await up();
    for (const keys of [['ctrl', 'esc'], ['Control', 'Shift', 'Escape'], ['alt', 'tab'], ['win', 'r'], ['meta']]) {
      expect(leavesWindow(keys)).toBe(true);
      expect((await x.call('use_mouse', { steps: [{ do: 'keys', keys }] })).isError).toBe(true); expect((await x.call('act', { steps: [{ do: 'key', keys }] })).isError).toBe(true);
    }
    expect(did(x)).toEqual([]);
    expect([['ctrl', 'c'], ['enter'], ['f2'], ['alt', 'f']].some(k => typesText(k) || leavesWindow(k))).toBe(false); expect(typesText(['ctrl', 'alt', 'v'])).toBe(true);
  });
});

describe('3. what was captured is judged, not what is shown later', () => {
  /** The bank is there only while the engine takes the picture. */
  const passing = async (mode: 'image' | 'crop') => {
    const x = await up({ windows: [shop] }), usual = x.engine.onLook!;
    await x.call('look', { window: 1, mode: 'image' });
    x.engine.onLook = async (id, q) => { if (q.mode !== mode) return usual(id, q); x.set(1, bank); const out = await usual(id, q); x.set(1, shop); return out; };
    return x;
  };
  test('a picture taken while a bank page was shown', async () => {
    const a = await (await passing('image')).call('look', { window: 1, mode: 'image' }); expect(a.images).toBe(0); expect(a.text).toContain('súkromné');
  });
  test('the same for a cut-out', async () => {
    expect((await (await passing('crop')).call('look', { window: 1, mode: 'crop', crop: { x: 0, y: 0, width: 50, height: 50 } })).images).toBe(0);
  });
  test('the same for the picture after use_mouse; the rest of the answer stays', async () => {
    const x = await passing('image'), a = await x.call('use_mouse', { window: 1, steps: [{ do: 'click', at: { x: 5, y: 5 } }] });
    expect(a.images).toBe(0); expect(a.text).toContain('vykonané 1 z 1');
  });
  test('a picture of a page without its address is refused', async () => {
    const x = await up({ windows: [shop] }), usual = x.engine.onLook!;
    expect((await x.call('look', { window: 1, mode: 'image' })).images).toBe(1);
    x.engine.onLook = async (id, q) => { const { pageUrl: _, ...rest } = await usual(id, q) as LookResult; return rest; };
    expect((await x.call('look', { window: 1, mode: 'image' })).images).toBe(0);
  });
  test('a script answers only with the addresses of the pages it read', async () => {
    const x = await up({ windows: [shop] });
    const says = async (urls?: string[]) => { x.engine.onScript = () => ({ ok: true, value: BALANCE, ...(urls ? { urls } : {}) }); return (await x.call('script', { window: 1, code: 'x' })).text; };
    expect(await says()).not.toContain(BALANCE);
    expect(await says(['https://obchod.example/', 'https://moja.tatrabanka.sk/ucty'])).not.toContain(BALANCE);
    expect(await says(['nezmysel'])).not.toContain(BALANCE);
    expect(await says(['https://obchod.example/', 'about:blank'])).toContain(BALANCE); expect(await says([])).toContain(BALANCE);
  });
  test('a deep search that met a bank page', async () => {
    const x = await up({ windows: [shop] }), usual = x.engine.onLook!;
    x.engine.onLook = async (id, q) => (q.query ? { ...(await usual(id, { mode: 'tree' })), tree: `- Text "${BALANCE}"`, pageUrl: 'https://moja.tatrabanka.sk/ucty' } : { ...(await usual(id, q)), ...(q.mode === 'tree' ? { truncated: true } : {}) });
    expect((await x.call('look', { window: 1, query: 'zostatok' })).text).not.toContain(BALANCE);
  });
});

describe('6. a call that ends early', () => {
  /** An act that takes 300 ms inside the engine unless it is cancelled. */
  const slow = async (cancel: boolean) => {
    const x = await up({ windows: [shop] }), log: string[] = []; let n = 0, stopped = 0;
    x.engine.onAct = async () => { const me = ++n, ends = () => stopped + x.engine.calls.filter(c => c.method === 'stop').length, was = ends(); log.push(`start ${me}`); await tick(300); log.push(ends() === was ? `end ${me}` : `killed ${me}`); return { outcome: 'unverified', steps: [], needsForeground: false, changes: '' }; };
    Object.assign(x.engine, { cancel: cancel ? async () => { await tick(60); stopped++; log.push('cancelled'); } : undefined });
    return { x, log };
  };
  test.each([true, false])('is stopped in the engine and the answer warns (engine with cancel: %s)', async cancel => {
    const { x, log } = await slow(cancel), stop = new AbortController(), first = x.call('act', { window: 1, steps: click }, x.session, stop.signal);
    await vi.waitFor(() => expect(log).toEqual(['start 1'])); stop.abort();
    expect((await first).text).toContain('mohla vykonať'); await tick(350); expect(log).not.toContain('end 1'); expect(log).toContain('killed 1');
    if (cancel) expect(x.engine.calls.some(c => c.method === 'stop')).toBe(false);
  });
  test.each([true, false])('an agent that left keeps the place until the engine has stopped, and the next one is told (cancel: %s)', async cancel => {
    const { x, log } = await slow(cancel), first = x.call('act', { window: 1, steps: click });
    await vi.waitFor(() => expect(log).toEqual(['start 1'])); x.service.end('s1');
    if (cancel) expect((await x.call('act', { window: 1, steps: click }, x.other)).text).toContain('busy:');
    await first;
    const next = await x.call('act', { window: 1, steps: click }, x.other);
    expect(log).not.toContain('end 1'); expect(log).toContain('end 2');
    expect(next.text).toContain('Pozor: predošlé ovládanie (server) bolo prerušené'); expect(next.text).toContain('Over stav cez look');
    expect((await x.call('look', { window: 1 }, x.other)).text).not.toContain('Pozor: predošlé'); // once is enough
  });
  test('a cancel that hangs is replaced by a restart', async () => {
    const { x, log } = await slow(false); Object.assign(x.engine, { cancel: () => new Promise(() => {}) });
    const stop = new AbortController(), first = x.call('act', { window: 1, steps: click }, x.session, stop.signal);
    await vi.waitFor(() => expect(log).toEqual(['start 1'])); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try { stop.abort(); await vi.advanceTimersByTimeAsync(5100); await first; } finally { vi.useRealTimers(); }
    expect(x.engine.calls.some(c => c.method === 'stop')).toBe(true);
    await vi.waitFor(async () => expect((await x.call('look', { window: 1 })).isError).toBeUndefined());
  });
  test('reading does not disturb the engine when it is cancelled', async () => {
    const { x } = await slow(true), cancel = vi.fn(async () => {}); Object.assign(x.engine, { cancel });
    const usual = x.engine.onLook!; x.engine.onLook = async (id, q) => { await tick(50); return usual(id, q); };
    const stop = new AbortController(), a = x.call('look', { window: 1 }, x.session, stop.signal); await tick(5); stop.abort(); await a;
    expect(cancel).not.toHaveBeenCalled(); expect((await x.call('look', { window: 1 })).text).not.toContain('Pozor');
  });
  test('the place of a running call outlives a release', () => {
    const l = createLease(), a = l.take('s1', 'server'); if ('busy' in a) throw new Error();
    l.release('s1'); expect('busy' in l.take('s2', 'x')).toBe(true); a.done(); expect('busy' in l.take('s2', 'x')).toBe(false);
  });
});

describe('7. verified needs a change that was seen', () => {
  const mouse = async (x: Rig, expected?: object, step: object = { do: 'click', at: { x: 5, y: 5 } }) => { await x.call('look', { window: 1, mode: 'image' }); return (await x.call('use_mouse', { window: 1, steps: [step], ...(expected ? { expect: expected } : {}) })).text; };
  const clicked = (x: Rig) => x.win.log.some(e => e.op === 'button');
  test('a read that failed is no proof that something is gone, before or after', async () => {
    const x = await up({ windows: [model('Chyba')] }), usual = x.engine.onLook!;
    x.engine.onLook = (id, q) => { if (q.mode === 'tree' && clicked(x)) throw new EngineError('timeout', 'x'); return usual(id, q); };
    expect(await mouse(x, { gone: 'Chyba' })).toContain('Výsledok: neoverené');
    x.engine.onLook = (id, q) => { if (q.mode === 'tree') throw new EngineError('timeout', 'x'); return usual(id, q); };
    expect(await mouse(x, { text: 'Chyba' })).toContain('Výsledok: neoverené');
  });
  test('a truncated read is no proof that something is gone', async () => {
    const x = await up({ windows: [model('Chyba')] }), usual = x.engine.onLook!;
    x.engine.onLook = async (id, q) => (q.mode === 'tree' && clicked(x) ? { ...(await usual(id, q)), tree: '- Window "Model"', truncated: true } : usual(id, q));
    expect(await mouse(x, { gone: 'Chyba' })).toContain('Výsledok: neoverené');
  });
  test('what was already there, or already gone, proves nothing', async () => {
    const x = await up({ windows: [model('Uložené')] });
    expect(await mouse(x, { text: 'Uložené' })).toContain('už predtým'); expect(await mouse(x, { gone: 'Nikdy' })).toContain('ani predtým'); expect(await mouse(x, { text: 'Uložené' })).not.toContain('Výsledok: overené');
  });
  test('a hover effect does not verify a click, and a small change does not verify a drag', async () => {
    const x = await up({ windows: [model('a')] }), lit = () => x.pictures.push(...Array.from({ length: 3 }, () => picture(400, 300)), picture(400, 300, { x: 40, y: 40, width: 60, height: 20 }));
    lit(); expect(await mouse(x)).toContain('Výsledok: neoverené');
    lit(); expect(await mouse(x, undefined, { do: 'drag', at: { x: 5, y: 5 }, to: [{ x: 50, y: 50 }] })).toContain('Výsledok: neoverené');
  });
  test('wait_user: a page that cannot be read yet does not count as gone', async () => {
    const x = await up({ windows: [shop] }), usual = x.engine.onLook!; await x.call('look', { window: 1 });
    x.engine.onLook = async (id, q) => ({ ...(await usual(id, q)), tree: 'note: the content of the page is not readable yet, only the controls around it\n- Window "Obchod - Google Chrome"\n  - [20] Edit "Address and search bar" [value="https://obchod.example/kosik" actions=[set_value]]' });
    const a = await x.call('wait_user', { until: { window: 1, gone: 'Načítava sa' }, timeoutS: 1 }); expect(a.text).not.toContain('Overené'); expect(a.text).toContain('nedalo celé prečítať');
  });
  test('wait_user: what is true from the start is not called verified', async () => {
    const x = await up({ windows: [model('Uložené')] });
    for (const until of [{ window: 1, text: 'Uložené' }, { window: 1, gone: 'Chyba' }]) { const t = (await x.call('wait_user', { until, timeoutS: 1 })).text; expect(t).not.toContain('Overené'); expect(t).toContain('už teraz'); }
  });
  test('waiting does not tell that a hidden note exists', async () => {
    const tree = '- Window "Zoznam.txt - Notepad"\n  - Tab "Tabs"\n    - [1] TabItem "Zoznam.txt" [selected=true]\n    - [2] TabItem "Heslo k banke.txt" [selected=false]\n  - Document "Text" [value="mlieko"]';
    const x = await up({ windows: [{ windowId: 1, app: 'notepad.exe', title: 'Zoznam.txt - Notepad', tree }] });
    expect((await x.call('wait_user', { until: { window: 1, text: 'Heslo k banke' }, timeoutS: 1 })).text).toContain('sa to nestalo');
  });
  test('open: a window that was there before is not proof', async () => {
    const x = await up(); x.engine.onOpen = () => x.engine.list[0]!;
    expect((await x.call('open', { app: 'notepad' })).text).toContain('Neoverené');
  });
});

test.each(['not_running', 'timeout', 'failed'] as const)('8. an engine error during work warns that steps may have been sent (%s)', async code => {
  const x = await up({ windows: [shop] }), fail = () => { throw new EngineError(code, 'driver connection failed: ECONNRESET'); };
  x.engine.onAct = fail; x.engine.onScript = fail; x.engine.onPage = fail; x.engine.onOpen = fail;
  for (const [tool, args] of [['act', { steps: click }], ['script', { code: 'x' }], ['page', { op: 'click', selector: 'a' }], ['open', { app: 'notepad' }]] as const) { const t = (await x.call(tool, args)).text; expect(t, tool).toContain('mohla vykonať'); expect(t).not.toContain('Skús to o pár sekúnd'); }
});

describe('9. a mistake in the settings', () => {
  const at = (first: unknown) => { let file = first; const s = createSettings({ read: () => file, write: v => { file = v; } }); return { s, put: (v: unknown) => { file = v; s.reload(); }, file: () => file as Record<string, unknown> }; };
  test('keeps what a list had, takes the good entries, and says so', () => {
    const { s, put, file } = at({ privateDomains: ['mojabanka.example'], games: ['hra.exe'], allowedHosts: ['a.ts.net'], port: 8000 });
    expect(s.problems()).toEqual([]);
    put({ privateDomains: ['nova.example', ''], games: 5, allowedHosts: 'b.ts.net', port: 'x' });
    expect(s.get()).toMatchObject({ privateDomains: ['mojabanka.example', 'nova.example'], games: ['hra.exe'], allowedHosts: ['a.ts.net'], port: 8000 });
    expect(s.problems()).toHaveLength(4); expect(s.problems().join()).toContain('privateDomains');
    s.update({ askBeforeMouse: true }); expect(file()['privateDomains']).toEqual(['mojabanka.example', 'nova.example']); // the tray writes no empty list
    put({ privateDomains: [] }); expect(s.problems()).toEqual([]); expect(s.get().privateDomains).toEqual([]); // emptied on purpose
  });
  test('without older settings the good entries count, also a text without brackets', () => {
    expect(at({ privateDomains: ['mojabanka.example', ''] }).s.get().privateDomains).toEqual(['mojabanka.example']);
    expect(at({ privateDomains: 'mojabanka.example' }).s.get().privateDomains).toEqual(['mojabanka.example']);
    for (const v of [[], 'x', 5]) expect(at(v).s.problems()).toHaveLength(1);
  });
  test('a misspelled name is reported', () => { expect(at({ privateDomain: ['a.example'] }).s.problems()[0]).toContain('privateDomain'); });
  test('a file that is not JSON keeps the settings in use', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'cu-')), 's.json'), s = createSettings(jsonFile(path)); s.update({ privateApps: ['x'] });
    writeFileSync(path, '{ zle'); expect(() => s.reload()).toThrow(); expect(s.get().privateApps).toEqual(['x']);
  });
  test('the tray shows it', async () => {
    const x = await up(), menu = () => JSON.stringify(trayMenu(x.service.state(), { privateApps: [], frontApp: null, clients: [] }));
    expect(menu()).not.toContain('Chyba v nastaveniach');
    vi.spyOn(x.settings, 'problems').mockReturnValue(['Zoznam games má chybný zápis.']);
    expect(menu()).toContain('Chyba v nastaveniach'); expect(menu()).toContain('Zoznam games'); expect(trayTitle(x.service.state())).toContain('chyba v nastaveniach');
  });
});

test('12. Explorer with tabs is not taken for a browser', async () => {
  const x = await up({ windows: [{ windowId: 1, app: 'explorer.exe', title: 'Dokumenty', tree: '- Window "Dokumenty"\n  - Tab "Tabs"\n    - [1] TabItem "Dokumenty" [selected=true actions=[select]]\n  - [2] Edit "Address Bar" [value="C:\\\\Users\\\\x" actions=[set_value]]\n  - List "Items View"\n    - [3] ListItem "faktura.pdf" [actions=[select]]' }] });
  await x.call('look', { window: 1 }); expect((await x.call('look', { window: 1, mode: 'image' })).images).toBe(1);
});

describe('notes from the other parts', () => {
  const drawn = (x: Rig) => x.screen.log.filter(l => typeof l === 'object') as { at: { x: number }; windowId?: number; text?: string }[];
  const two = [{ windowId: 1, app: 'notepad.exe', title: 'a', tree: notepad }, { windowId: 2, app: 'word.exe', title: 'b', tree: notepad }];
  const move = (x: Rig, id: number, bounds: object) => { x.win.list = x.win.list.map(w => (w.windowId === id ? { ...w, bounds: { ...w.bounds, ...bounds } } : w)); };
  test('a window beside the front one is in sight, a covered one is not', async () => {
    const x = await up({ windows: two }), at = { x: 10, y: 20 }; await x.call('look', { window: 2, mode: 'image' });
    expect((await x.call('point', { window: 2, shape: 'circle', at })).text).toContain('zakrýva iné okno');
    move(x, 1, { x: 5000 }); expect((await x.call('point', { window: 2, shape: 'circle', at })).text).not.toContain('nevidí');
    expect(drawn(x).map(d => d.windowId)).toEqual([2, 2]);
  });
  test('a cover over a part of a line or of the area hides the drawing too', async () => {
    const x = await up({ windows: two }); await x.call('look', { window: 2, mode: 'image' });
    const says = async (step: object) => (await x.call('point', { window: 2, steps: [step] })).text, box = { x: 0, y: 0, width: 100, height: 20 }, b = x.win.list.find(w => w.windowId === 2)!.bounds;
    x.places['dva riadky'] = [[{ x: b.x + 10, y: b.y + 10, width: 200, height: 20 }, { x: b.x + 10, y: b.y + 30, width: 60, height: 20 }]];
    move(x, 1, { x: b.x - 1000, y: b.y, width: 1020, height: 500 }); // covers 20 pixels on the left: 5 % and 17 % of the two lines, not the middle of anything
    expect(await says({ shape: 'highlight', on: 'dva riadky' })).toContain('zakrýva iné okno');
    x.places['dva riadky'] = [[{ x: b.x + 10, y: b.y + 10, width: 200, height: 20 }]]; expect(await says({ shape: 'highlight', on: 'dva riadky' })).not.toContain('nevidí');
    move(x, 1, { x: b.x - 960 }); expect(await says({ shape: 'box', at: box })).toContain('zakrýva iné okno');
    move(x, 1, { x: 5000 }); expect(await says({ shape: 'box', at: box })).not.toContain('nevidí');
  });
  test('a minimised window: drawn at the place it comes back to, a text cannot be found', async () => {
    const x = await up({ windows: two }), at = { x: 10, y: 20 }; await x.call('look', { window: 2, mode: 'image' });
    move(x, 1, { x: 5000 }); await x.call('point', { window: 2, shape: 'circle', at });
    move(x, 2, { x: -32000, y: -32000, width: 160, height: 28 });
    const a = await x.call('point', { window: 2, shape: 'circle', at }); expect(a.text).toContain('je minimalizované'); expect(a.text).toContain('ukáže, keď si ho otvorí');
    expect(drawn(x)[1]!.at).toEqual(drawn(x)[0]!.at);
    expect((await x.call('point', { window: 2, shape: 'circle', on: 'Uložiť' })).text).toContain('zavolaj point znova'); expect(drawn(x)).toHaveLength(2);
    expect((await x.call('use_mouse', { window: 2, steps: [{ do: 'click', at }] })).text).toContain('zmenilo veľkosť');
  });
  test('without a Slovak voice the drawing and its text appear anyway', async () => {
    const x = await up(); Object.assign(x.screen, { voice: async () => ({ ok: false, reason: 'Slovenský hlas nie je vo Windows nainštalovaný. Text ukazujem len na obrazovke.' }) });
    await x.call('look', { mode: 'image' }); const a = await x.call('point', { shape: 'circle', at: { x: 5, y: 5 }, text: 'Tu', speak: true });
    expect(a.isError).toBeUndefined(); expect(a.text).toContain('Ukázané'); expect(a.text).toContain('Slovenský hlas nie je'); expect(drawn(x)[0]!.text).toBe('Tu');
  });
  test('a window that started as a secret one stays private when its title changes', async () => {
    const x = await up({ windows: [{ windowId: 1, app: 'SamsungInternet.exe', title: 'Tajný režim - Samsung Browser', tree: webPage('Tajný režim', 'https://obchod.example/') }] });
    await x.service.summary(); x.set(1, { title: 'Darček - Samsung Browser', tree: webPage('Darček', 'https://obchod.example/darcek') });
    expect((await x.call('look', { window: 1 })).text).toContain('súkromné');
  });
  test('the short name of a hidden Samsung tab is learned', async () => {
    const x = await up({ windows: [{ windowId: 1, app: 'SamsungInternet.exe', title: 'Obchod - Samsung Browser', tree: webPage('Obchod', 'https://obchod.example/').replace(/\n/, '\n  - Tab "Tabs"\n    - [90] TabItem "Tajná záhrada – Využitie pamäte – 9,4 MB" [id=view_20 selected=false actions=[select]]\n') }] });
    await x.call('look', { window: 1 }); x.engine.onAct = () => ({ outcome: 'unverified', steps: [{ index: 0, outcome: 'unverified', note: 'trafil som Tajná záhrada' }], needsForeground: false, changes: '' });
    expect((await x.call('act', { window: 1, steps: click })).text).not.toContain('Tajná záhrada');
  });
});

describe('second review', () => {
  test.each(['C:\\Users\\x\\Downloads\\setup.exe', 'C:\\Users\\x\\AppData\\Local\\Temp\\installer.exe', 'C:/Users/x/Desktop/hra.exe', 'D:\\hra.exe', 'C:\\Program Files\\..\\Users\\x\\Downloads\\setup.exe', 'C:\\Windows\\Temp\\a.exe', 'C:\\Program Files evil\\a.exe',
    '..\\setup.exe', 'C:setup.exe', '\\\\server\\x\\a.exe', '\\\\?\\C:\\Users\\x\\a.exe', 'C:\\Program Files\\App\\a.exe:b.exe', 'C:\\Program Files\\App\\readme', 'slmgr.vbs', 'x.bat', 'x.bat. ', 'services.msc', 'python3', 'python3.13', 'pythonw.exe', 'C:\\Program Files\\nodejs\\node.exe', 'mmc'])('open does not start %s', async app => {
    const x = await up(); expect((await x.call('open', { app })).isError).toBe(true); expect(did(x)).toEqual([]);
  });
  test.each(['notepad', 'Blender', 'paint.net', 'Notepad++', 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe', 'C:/Program Files (x86)/App/a.exe', 'C:\\Windows\\System32\\notepad.exe'])('open still starts %s', async app => {
    const x = await up(); await x.call('open', { app }); expect(did(x)).toEqual(['open']);
  });

  test('a url goes together with a browser, with no other program', async () => {
    const x = await up(), url = 'https://obchod.example/'; for (const app of ['agent-browser', 'chrome']) await x.call('open', { app, url });
    expect(x.engine.calls.filter(c => c.method === 'open').map(c => c.args[0])).toEqual([{ app: 'agent-browser', url }, { app: 'chrome', url }]);
    for (const a of [{ app: 'notepad', url }, { app: 'chrome', path: 'C:\\a.txt' }, { app: 'cmd', url }, { app: 'agent-browser', url: 'https://moja.tatrabanka.sk/' }]) expect((await x.call('open', a)).isError).toBe(true);
    expect(did(x)).toHaveLength(2);
  });
  test('what a page returned leaves only with the addresses it was read from', async () => {
    const x = await up({ windows: [shop] });
    const says = async (urls?: string[], op = 'read') => { x.engine.onPage = () => ({ ok: true, text: BALANCE, ...(urls ? { urls } : {}) }); return (await x.call('page', { window: 1, op, selector: 'a', text: 'b' })).text; };
    expect(await says()).not.toContain(BALANCE); expect(await says([])).not.toContain(BALANCE);
    expect(await says(['https://obchod.example/', 'https://moja.tatrabanka.sk/ucty'])).not.toContain(BALANCE);
    expect(await says(['https://obchod.example/'])).toContain(BALANCE);
    for (const op of ['click', 'type']) { const t = await says(undefined, op); expect(t).not.toContain(BALANCE); expect(t).toContain('Odoslané, neoverené'); }
    x.engine.onPage = () => ({ ok: true, text: 'done, effect confirmed; the page opened a dialog' }); const t = (await x.call('page', { window: 1, op: 'click', selector: 'a' })).text; expect(t).toContain('Vykonané a overené'); expect(t).toContain('dialóg');
  });

  describe('Explorer and the mouse', () => {
    const at = { x: 5, y: 5 }, files = '- Window "Stiahnuté"\n  - Edit "Panel s adresou" [value="Stiahnuté"]\n  - [5] ListItem "faktura.pdf"\n  - [6] ListItem "setup"';
    const explorer = async (probe: object | null = { role: 'ListItem', name: 'faktura.pdf' }) => { const x = await up({ windows: [{ windowId: 1, app: 'explorer.exe', title: 'Stiahnuté', tree: files }] }); x.engine.onProbe = () => probe; await x.call('look', { window: 1, mode: 'image' }); return x; };
    const pressed = (x: Rig) => x.win.log.filter(e => e.op === 'button' || e.op === 'key').length;
    test.each([[{ do: 'double_click', at }], [{ do: 'click', at, button: 'middle' }], [{ do: 'right_click', at }], [{ do: 'click', at, button: 'right' }], [{ do: 'drag', at, to: [at], button: 'right' }],
      [{ do: 'keys', keys: ['enter'] }], [{ do: 'keys', keys: ['ctrl', 'Return'] }], [{ do: 'keys', keys: [' '] }], [{ do: 'keys', keys: ['apps'] }], [{ do: 'keys', keys: ['shift', 'F10'] }]])('%j opens or pastes, so nothing is sent', async step => {
      const x = await explorer(), a = await x.call('use_mouse', { window: 1, steps: [{ do: 'click', at }, step] });
      expect(a.text).toContain('open s path'); expect(pressed(x)).toBe(0);
    });
    test.each([[{ role: 'Button', name: 'Otvoriť' }], [{ role: 'MenuItem', name: 'Prilepiť' }], [{ role: 'MenuItem', name: 'Spustiť ako správca' }], [null]])('a click on %j is refused', async probe => {
      const x = await explorer(probe); expect((await x.call('use_mouse', { window: 1, steps: [{ do: 'click', at }] })).text).toContain('open s path'); expect(pressed(x)).toBe(0);
    });
    test('a file is not dropped on another item or into the address field, a folder of the tree is fine', async () => {
      const x = await explorer(), drag = { window: 1, steps: [{ do: 'drag', at, to: [{ x: 50, y: 50 }] }] };
      expect((await x.call('use_mouse', drag)).isError).toBe(true); x.engine.onProbe = () => ({ role: 'Edit', name: 'Panel s adresou' }); expect((await x.call('use_mouse', drag)).isError).toBe(true); expect(pressed(x)).toBe(0);
      x.engine.onProbe = () => ({ role: 'TreeItem', name: 'Dokumenty' }); expect((await x.call('use_mouse', drag)).isError).toBeUndefined(); expect(pressed(x)).toBeGreaterThan(0);
    });
    test('selecting works, and two clicks never become a double-click', async () => {
      const x = await explorer(), from = performance.now(), a = await x.call('use_mouse', { window: 1, steps: [{ do: 'click', at }, { do: 'click', at }] });
      expect(a.isError).toBeUndefined(); expect(pressed(x)).toBe(4); expect(performance.now() - from).toBeGreaterThan(1000);
    });
    test('act opens no context menu there and presses no Open or Paste', async () => {
      const x = await explorer();
      for (const step of [{ do: 'right_click', on: { name: 'faktura.pdf' } }, { do: 'key', keys: ['shift', 'f10'] }, { do: 'key', keys: ['menu'] }, { do: 'click', on: { name: 'Prilepiť' } }, { do: 'click', on: { name: 'Otvoriť' } }]) expect((await x.call('act', { window: 1, steps: [step] })).isError, JSON.stringify(step)).toBe(true);
      expect(did(x)).toEqual([]);
    });
    test('other programs are not affected', async () => {
      const x = await up({ windows: [{ windowId: 1, app: 'blender.exe', title: 'Model', tree: notepad }] }); await x.call('look', { window: 1, mode: 'image' });
      expect((await x.call('use_mouse', { window: 1, steps: [{ do: 'double_click', at }, { do: 'right_click', at }, { do: 'keys', keys: ['enter'] }] })).isError).toBeUndefined();
    });
  });
});
