// Showing, clicking and selecting by exact text instead of guessed pixels.
import { afterEach, expect, test, vi } from 'vitest';
import type { PointRequest, Rect } from '../../src/contract.ts';
import { rig, tick, webPage } from './rig.ts';

let r: ReturnType<typeof rig>;
const up = async (o: Parameters<typeof rig>[0] = {}) => { r = rig(o); await r.service.start(); return r; };
afterEach(() => { vi.useRealTimers(); return r.service.stop(); });
const drawn = () => r.screen.log.filter((l): l is PointRequest => typeof l === 'object');
const A: Rect = { x: 300, y: 200, width: 200, height: 20 }, B: Rect = { x: 120, y: 224, width: 90, height: 20 };
const chrome = (title: string, url: string, tabs: string[] = []) => ({ windowId: 1, app: 'chrome.exe', title: `${title} - Google Chrome`, tree: webPage(title, url, [], tabs) });
const notes = ['- Window "Zoznam.txt - Notepad"', '  - Tab "Tabs"', '    - [1] TabItem "Zoznam.txt" [selected=true]', '    - [2] TabItem "Heslo k banke.txt" [selected=false]', '  - [4] Document "Text" [value="mlieko a chlieb"]'].join('\n');

test('a text is shown at its exact lines, without any image', async () => {
  await up(); r.places['mlieko a chlieb'] = [[A, B], [B]];
  const a = await r.call('point', { steps: [{ shape: 'highlight', on: 'mlieko a chlieb', text: 'Toto kúp' }] });
  expect(a.isError).toBeUndefined(); expect(a.text).toContain('Ukázané');
  expect(drawn()).toEqual([{ shape: 'highlight', windowId: 1, at: { x: 120, y: 200, width: 380, height: 44 }, lines: [A, B], text: 'Toto kúp', color: expect.any(String) }]);
  expect(r.engine.calls.some(c => c.method === 'look' && (c.args[1] as { mode: string }).mode === 'image')).toBe(false);
  await r.call('point', { steps: [{ shape: 'underline', on: 'mlieko a chlieb', nth: 1 }] });
  expect(drawn().at(-1)).toMatchObject({ at: B, lines: [B] });
  expect(r.locators[0]!.asked).toEqual(['1 mlieko a chlieb -', '1 mlieko a chlieb 1']); // without a number: the first one in sight
});
test('one step may come without the list', async () => {
  await up(); r.places['Uložiť'] = [[A]];
  expect((await r.call('point', { window: 1, shape: 'circle', on: 'Uložiť' })).isError).toBeUndefined();
  expect(drawn()).toHaveLength(1);
});
test('what is not found is not drawn, and the next step is named', async () => {
  await up(); r.places['jedna'] = [[A]];
  const a = await r.call('point', { steps: [{ shape: 'underline', on: 'jedna' }, { shape: 'underline', on: 'dva' }] });
  expect(a.isError).toBe(true); expect(a.text).toContain('Krok 2'); expect(a.text).toContain('scroll'); expect(a.text).toContain('mode=image'); expect(a.text).toContain('Nič sa nenakreslilo');
  expect(drawn()).toEqual([]);
  expect((await r.call('point', { shape: 'box' })).text).toContain('chýba on');
});
test('steps come one after the other with time to read, and a place is looked up again', async () => {
  await up(); r.places['prvé'] = [[A]]; r.places['druhé'] = [[B]];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const all = r.call('point', { steps: [{ shape: 'underline', on: 'prvé', text: 'x'.repeat(40), color: '#112233' }, { shape: 'circle', on: 'druhé', color: '#445566' }] });
  await vi.waitFor(() => expect(drawn()).toHaveLength(1));
  await vi.advanceTimersByTimeAsync(3000); expect(drawn()).toHaveLength(1);
  r.places['druhé'] = [[A]]; // he scrolled
  await vi.advanceTimersByTimeAsync(1000); await all;
  expect(drawn().map(d => [d.at, d.color])).toEqual([[A, '#112233'], [A, '#445566']]);
});
test('stopping ends a series at once and nothing more is drawn', async () => {
  await up(); r.places['a1'] = [[A]];
  const all = r.call('point', { steps: [{ shape: 'underline', on: 'a1' }, { shape: 'circle', on: 'a1' }] });
  await vi.waitFor(() => expect(drawn()).toHaveLength(1));
  r.service.panic(); expect((await all).text).toContain('Ctrl+Shift+X');
  await tick(1000); expect(drawn()).toHaveLength(1);
  expect(r.locators).toHaveLength(1); expect(r.locators[0]!.disposed).toBe(true);
});
test('a private window is never searched', async () => {
  await up({ windows: [{ windowId: 1, app: 'KeePass.exe', title: 'Heslá', tree: '- Window "Heslá"' }] });
  for (const [tool, args] of [['point', { shape: 'box', on: 'Heslá' }], ['act', { steps: [{ do: 'select', text: 'Heslá' }] }], ['use_mouse', { steps: [{ do: 'click', on: 'Heslá' }] }]] as const) {
    const a = await r.call(tool, args); expect(a.isError).toBe(true); expect(a.text).toContain('súkromné');
  }
  expect(r.locators.flatMap(l => [...l.asked, ...l.selected])).toEqual([]);
});
test('a hidden note looks exactly like a text that does not exist', async () => {
  await up({ windows: [{ windowId: 1, app: 'notepad.exe', title: 'Zoznam.txt - Notepad', tree: notes }] });
  r.places['Heslo k banke'] = [[A]]; r.places['mlieko'] = [[B]];
  for (const [tool, args] of [['point', (on: string) => ({ shape: 'box', on })], ['use_mouse', (on: string) => ({ steps: [{ do: 'click', on }] })]] as const) {
    const hidden = await r.call(tool, args('Heslo k banke')), none = await r.call(tool, args('Heslo k jachte'));
    expect(hidden.isError).toBe(true); expect(hidden.text).toBe(none.text); expect(hidden.text).not.toMatch(/Heslo|skryté/);
  }
  r.selecting.outcome = 'refused'; // what the real one says about a text that is not there
  const hidden = await r.call('act', { steps: [{ do: 'select', text: 'Heslo k banke' }] }), none = await r.call('act', { steps: [{ do: 'select', text: 'Heslo k jazer' }] });
  expect(hidden.text).toBe(none.text); expect(r.locators[0]!.selected).toEqual(['1 Heslo k jazer -']);
  expect(drawn()).toEqual([]);
  expect((await r.call('point', { shape: 'box', on: 'mlieko' })).isError).toBeUndefined();
  // A text both in this note and in a hidden name: only the match in this note counts.
  r.set(1, { tree: notes.replace('mlieko a chlieb', 'heslo') }); r.places['heslo'] = [[A], [B]];
  expect((await r.call('point', { shape: 'box', on: 'heslo' })).isError).toBeUndefined(); expect(r.locators[0]!.asked.at(-1)).toBe('1 heslo 0');
  expect((await r.call('point', { shape: 'box', on: 'heslo', nth: 1 })).isError).toBe(true);
});
test('a page that turned private during the search gives no answer', async () => {
  await up({ windows: [chrome('Obchod', 'https://obchod.example/')] }); r.places['Krok 1'] = [[A]];
  expect((await r.call('point', { shape: 'box', on: 'Krok 1' })).isError).toBeUndefined();
  const l = r.locators[0]!; l.find = async () => { r.set(1, { title: 'Prihlásenie - Google Chrome (Incognito)', tree: webPage('Prihlásenie', 'https://ib.slsp.sk/') }); return []; };
  expect((await r.call('point', { shape: 'box', on: 'zostatok' })).text).toContain('súkromné');
});
test('the locator stops with a game and comes back after it', async () => {
  await up(); r.places['x1'] = [[A]];
  await r.call('point', { shape: 'box', on: 'x1' });
  r.settings.update({ games: ['hra.exe'] }); r.win.processes = ['hra.exe']; r.settings.update({});
  await vi.waitFor(() => expect(r.locators[0]!.disposed).toBe(true));
  expect((await r.call('point', { shape: 'box', on: 'x1' })).isError).toBe(true); expect(r.locators).toHaveLength(1);
  r.win.processes = []; r.settings.update({});
  await vi.waitFor(async () => expect((await r.call('point', { shape: 'box', on: 'x1' })).isError).toBeUndefined());
  expect(r.locators).toHaveLength(2);
});
test('without the locator the other way is named', async () => {
  await up({ locator: false }); expect((await r.call('point', { shape: 'box', on: 'x' })).text).toContain('mode=image');
});
test('use_mouse clicks in the middle of the text', async () => {
  await up(); r.places['Uložiť'] = [[A]];
  const a = await r.call('use_mouse', { steps: [{ do: 'click', on: 'Uložiť' }] });
  expect(a.text).toContain('vykonané 1 z 1'); expect(r.win.log.find(e => e.op === 'button')).toMatchObject({ pos: { x: 400, y: 210 } });
  r.win.log.length = 0;
  expect((await r.call('use_mouse', { steps: [{ do: 'click', on: 'Nie' }] })).text).toContain('nevidno'); expect(r.win.log).toEqual([]);
});

// ---------------------------------------------------------------- select
const ok = (n: number) => ({ outcome: 'verified' as const, steps: Array.from({ length: n }, (_, index) => ({ index, outcome: 'verified' as const })), needsForeground: false, changes: '' });
test('a selection runs between the steps of the engine', async () => {
  await up(); r.engine.onAct = async (_id, s) => { r.lines.push(`act ${s.length}`); return ok(s.length); };
  const a = await r.call('act', { steps: [{ do: 'click', on: { name: 'Text' } }, { do: 'select', text: 'mlieko', nth: 1 }, { do: 'key', keys: ['ctrl', 'c'] }, { do: 'key', keys: ['end'] }] });
  expect(a.text).toContain('Výsledok: overené, odoslané kroky: 4 z 4'); expect(a.text).toContain('2. označenie textu (6 znakov): overené'); expect(a.text).toContain('4. klávesy end');
  expect(r.locators[0]!.selected).toEqual(['1 mlieko 1']); expect(r.lines.filter(l => l.startsWith('act'))).toEqual(['act 1', 'act 2']);
  expect(r.actions.recent().join()).not.toContain('mlieko');
});
test.each(['unverified', 'refused'] as const)('after a selection that is %s nothing else is sent', async outcome => {
  await up(); r.selecting.outcome = outcome;
  const a = await r.call('act', { steps: [{ do: 'select', text: 'mlieko' }, { do: 'type', text: 'chlieb' }] });
  expect(a.text).toContain(`Výsledok: ${outcome === 'refused' ? 'odmietnuté' : 'neoverené'}`); expect(a.text).toContain('Nevykonané zostali kroky 2 až 2');
  expect(r.engine.calls.some(c => c.method === 'act')).toBe(false);
});
test('selecting waits while he types in that window, and only there', async () => {
  await up({ windows: [{ windowId: 1, app: 'word.exe', title: 'a', tree: '- Window "a"' }, { windowId: 2, app: 'excel.exe', title: 'b', tree: '- Window "b"' }] });
  r.win.msSinceUserInput = () => -1;
  const a = await r.call('act', { window: 1, steps: [{ do: 'select', text: 'x1' }] });
  expect(a.text).toContain('user_busy'); expect(r.locators[0]!.selected).toEqual([]);
  expect((await r.call('act', { window: 2, steps: [{ do: 'select', text: 'x1' }] })).text).toContain('Výsledok: overené');
  setTimeout(() => { r.win.msSinceUserInput = () => 5000; }, 30);
  expect((await r.call('act', { window: 1, steps: [{ do: 'select', text: 'x1' }] })).text).toContain('Výsledok: overené');
});
test('selecting is acting: it needs the place of the controller', async () => {
  await up(); await r.call('act', { steps: [{ do: 'select', text: 'x1' }] });
  expect((await r.call('act', { steps: [{ do: 'select', text: 'x1' }] }, r.other)).text).toContain('busy:');
});
test('steps that were already sent are told when a later one fails', async () => {
  await up(); r.engine.onAct = async (_id, s) => ok(s.length);
  const l = r.locators; await r.call('act', { steps: [{ do: 'select', text: 'x1' }] });
  l[0]!.select = async () => { r.set(1, { title: 'KeePass', app: 'KeePass.exe' }); throw new Error('gone'); };
  expect((await r.call('act', { steps: [{ do: 'click', on: { name: 'Text' } }, { do: 'select', text: 'x1' }] })).text).toContain('odoslali kroky 1 až 1');
  expect((await r.call('act', { steps: [{ do: 'select', text: 'x1', expect: { text: 'a' } }] })).isError).toBe(true);
});
