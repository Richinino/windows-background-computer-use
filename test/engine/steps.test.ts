import { describe, expect, test } from 'vitest';
import type { Step } from '../../src/contract.ts';
import { holds, proof, visible } from '../../src/engine/checks.ts';
import { alwaysOpens, clicksOpener } from '../../src/engine/explorer.ts';
import { dialogOf, hasPage, isChromium, judge, pageArea, pageRow, stepProblem, toDriver } from '../../src/engine/steps.ts';

const click: Step = { do: 'click', on: { name: 'Uložiť' } };
const diff = (rows: string, more = {}) => ({ since_status: 'diff', tree_diff: `since s1: 0 added, 1 changed, 0 removed.\n${rows}`, ...more });
const ran = (steps: any[], state: any = {}) => ({ steps: steps.map((s, index) => ({ index, tool: 'click', ...s })), observation: { state } });
const SENT = 'Sent, effect not verified: Performed UIA Invoke on [1] (screen (498,604)).';
const one = (s: Step, g: any, state?: any, app = 'app.exe') => judge([s], 0, ran([g], state), app);

describe('translation', () => {
  const to = (s: Step) => toDriver(s, { pid: 9, windowId: 7 }), me = { pid: 9, window_id: 7 };
  test('targets and values, and every action names its window', () => {
    expect(to({ do: 'click', on: { name: 'A', role: 'button', nth: 1 }, waitFor: { window: 'Orca' }, expect: { gone: 'y' } })).toEqual({ click: { name: 'A', role: 'button', nth: 1, ...me } });
    expect(to({ do: 'double_click', on: { ref: 's00000001:4' } })).toEqual({ double_click: { element_token: 's00000001:4', ...me } });
    expect(to({ do: 'right_click', on: { xImg: 3, yImg: 4 } })).toEqual({ right_click: { x: 3, y: 4, ...me } });
    expect(to({ do: 'type', text: 'ľš€' })).toEqual({ type_text: { text: 'ľš€', literal: true, ...me } });
    expect(to({ do: 'set', on: { name: 'F' }, value: '' })).toEqual({ set_value: { name: 'F', value: '', ...me } });
    expect(to({ do: 'key', keys: ['enter'] })).toEqual({ press_key: { key: 'enter', ...me } });
    expect(to({ do: 'key', keys: ['ctrl', 's'] })).toEqual({ hotkey: { keys: ['ctrl', 's'], ...me } });
    expect(to({ do: 'scroll', notches: 3 })).toEqual({ scroll: { direction: 'up', amount: 3, ...me } });
    expect(to({ do: 'scroll', notches: -2 })).toEqual({ scroll: { direction: 'down', amount: 2, ...me } });
  });
  test.each<Step>([
    { do: 'click', on: { ref: '4' } }, { do: 'click', on: { name: ' ' } }, { do: 'click', on: { xImg: -1, yImg: 2 } }, { do: 'set', on: { xImg: 1, yImg: 2 }, value: 'a' },
    { do: 'key', keys: [] }, { do: 'key', keys: ['win', 'r'] }, { do: 'scroll', notches: 0 }, { do: 'scroll', notches: 500 }, { do: 'key', keys: ['a'], expect: { text: '' } },
  ])('refuses %j', s => { expect(stepProblem(s)).toBeTruthy(); });
});

describe('outcome', () => {
  test('a sent click is unverified, whether or not something changed', () => {
    expect(one(click, { ok: true, message: SENT }, { since_status: 'no_change' })).toMatchObject({ failed: false, reports: [{ index: 0, outcome: 'unverified' }] });
    expect(one(click, { ok: true, message: SENT }, diff('~ Text "COUNT 1" [id=1]')).reports[0]!.outcome).toBe('unverified');
  });
  test('verified when the driver confirmed the effect', () => {
    expect(one({ do: 'type', text: 'a' }, { ok: true, message: '✅ Wrote 1 char(s) on pid 4 via UIA ValuePattern (element_index=[0]; verify: confirmed).' }).reports[0]!.outcome).toBe('verified');
  });
  test('verified when the changed field shows the value', () => {
    const s: Step = { do: 'set', on: { name: 'Meno' }, value: 'ľščťžýáíé€@{}' };
    expect(one(s, { ok: true, message: SENT }, diff('~ [0] Edit "Meno" [value="ľščťžýáíé€@{}" id=1]')).reports[0]!.outcome).toBe('verified');
    expect(one(s, { ok: true, message: SENT }, diff('~ [0] Edit "Meno" [value="ľščť" id=1]')).reports[0]!.outcome).toBe('unverified');
  });
  test('an expectation is never proof by itself', () => {
    for (const expect_ of [{ text: 'Uložené' }, { window: 'Okno' }]) for (const state of [{ since_status: 'no_change' }, { since_status: 'too_much_changed', tree_markdown: '- Text "Uložené"' }, diff('+ - Text "iné"', { truncated: true })])
      expect(one({ ...click, expect: expect_ } as Step, { ok: true, message: SENT }, state).reports[0]!.outcome).toBe('unverified');
  });
  test('background_unavailable is refused and needs the foreground', () => {
    expect(one({ do: 'type', text: 'a' }, { ok: false, phase: 'action', code: 'background_unavailable', message: 'x' })).toMatchObject({ needsForeground: true, reports: [{ outcome: 'refused' }] });
  });
  test('a minimised window took nothing', () => {
    expect(one(click, { ok: false, phase: 'action', code: 'window_minimized', message: 'x' })).toMatchObject({ needsForeground: true, reason: expect.stringContaining('minimised'), reports: [{ outcome: 'refused' }] });
  });
  test('an unknown error during the action may have been sent', () => {
    expect(one(click, { ok: false, phase: 'action', code: 'weird', message: 'x' }).reports[0]!.outcome).toBe('unverified');
  });
  test('a modal window is modal_open', () => {
    const state = { window_enabled: false, owned_windows: [{ title: 'CU otazka', window_id: 77 }], tree_markdown: '(no answer)' };
    expect(one(click, { ok: false, phase: 'find', code: 'not_found', message: 'x' }, state)).toMatchObject({ reason: expect.stringMatching(/^modal_open.*CU otazka.*77/), reports: [{ outcome: 'refused' }] });
    expect(one(click, { ok: true, message: SENT }, state).reports[0]!.note).toContain('window 77');
  });
  test('a page alert is modal_open, a nested window of a normal app is not', () => {
    const state = { since_status: 'too_much_changed', tree_markdown: '- Window "T"\n  - Pane "T"\n    - Window "This page says"\n      - [1] Button "OK"' };
    const failed = { ok: false, phase: 'find', code: 'not_found', message: 'x' };
    expect(one(click, failed, state, 'msedge.exe').reason).toContain('modal_open');
    expect(one(click, failed, state, 'mdi.exe').reason).not.toContain('modal_open');
  });
  test('a disabled button in a free window is not modal_open', () => {
    expect(one(click, { ok: false, phase: 'action', code: 'element_disabled', message: 'blocked by a modal window or disabled' }).reason).toMatch(/disabled/);
  });
  test('driver messages with foreign window titles are not passed on', () => {
    const r = one({ ...click, expect: { window: 'Hotovo' } }, { ok: false, phase: 'find', code: 'not_found', message: 'no window "Hotovo"; open: "Moja banka"' });
    expect(JSON.stringify(r)).not.toContain('banka');
  });
  test('a batch rejected as a whole sent nothing', () => {
    expect(judge([click, click], 3, { code: 'invalid_batch', executed: 0, failed_step: 1, ok: false }, 'a.exe')).toMatchObject({ failed: true, reports: [{ index: 4, outcome: 'refused' }] });
  });
});

test('page content and dialogs are recognised', () => {
  expect(hasPage({ tree_markdown: '- Window "a"\n     - [12] Document "x" [value="u"]' })).toBe(true);
  expect(hasPage({ tree_markdown: '- Window "a"\n  - [3] Button "Document"' })).toBe(false);
  expect(hasPage({ tree_diff: 'since\n+ [4] Document "x"' })).toBe(true);
  expect(hasPage({ elements: [{ role: 'Button' }], observations: [{ role: 'Document' }] })).toBe(true);
  expect([isChromium('SamsungInternet.exe'), isChromium('Orca.exe'), isChromium('notepad.exe')]).toEqual([true, true, false]);
  expect(dialogOf({ owned_windows: [{ title: 'palette', window_id: 3 }] }, 'app.exe')).toBeNull();
});

describe('what a check may see', () => {
  const el = (element_index: number, parent_index: number | undefined, role: string, label: string, o: any = {}) => ({ element_index, parent_index, role, label, enabled: true, frame: { x: 0, y: 0, w: 10, h: 10 }, ...o });
  const tabs = [el(0, undefined, 'Tab', 'Karty'), el(1, 0, 'TabItem', 'Moja banka', { selected: true }), el(2, 1, 'Button', 'Zavrieť Moja banka')];
  const page = [el(3, undefined, 'Document', 'Obchod', { value: 'https://a.sk/?q=tajne', frame: { x: 0, y: 0, w: 500, h: 500 } }), el(4, 3, 'Button', 'Uložiť', { enabled: false }), el(5, 3, 'Edit', 'Heslo', { value: 'h1', is_password: true }), el(6, 3, 'Edit', 'Meno', { value: 'Ján' })];
  const state = { truncated: false, elements_complete: true, elements: [...tabs, ...page], observations: [{ role: 'Text', label: 'Hotovo', parent_index: 4 }, { role: 'Text', label: 'Iná karta', parent_index: 1 }] };
  test.each(['msedge.exe', 'Notepad.exe', 'neznamy.exe'])('names of other tabs neither hold nor fail differently: %s', app => {
    const seen = visible(state, app);
    for (const text of ['banka', 'Zavrieť', 'Iná karta', 'nikde']) expect([holds({ text }, seen), holds({ gone: text }, seen)]).toEqual([false, true]);
    expect(holds({ enabled: 'Zavrieť Moja banka' }, seen)).toBe(false);
    for (const text of ['hotovo', 'JÁN', 'obchod']) expect(holds({ text }, seen)).toBe(true);
    expect([holds({ text: 'h1' }, seen), holds({ enabled: 'Uložiť' }, seen), holds({ enabled: 'Meno' }, seen)]).toEqual([false, false, true]);
  });
  test('the address of a page is not part of it', () => { expect(holds({ text: 'tajne' }, visible(state, 'chrome.exe'))).toBe(false); });
  test('what may be missing is not known to be absent', () => {
    for (const s of [{ ...state, truncated: true, window_bounds: { width: 600, height: 600 } }, { ...state, elements_complete: false }, { elements: tabs }, {}])
      expect([holds({ text: 'nikde' }, visible(s, 'chrome.exe')), holds({ gone: 'nikde' }, visible(s, 'chrome.exe')), holds({ enabled: 'nikde' }, visible(s, 'chrome.exe'))]).toEqual([null, null, null]);
    expect([proof(false).outcome, proof(true).outcome, proof(null).outcome]).toEqual(['verified', 'unverified', 'unverified']);
  });
  test('in a cut list a side panel is not taken for the page', () => {
    const panel = { role: 'Document', label: 'Panel', frame: { x: 400, y: 0, w: 100, h: 500 } }, window_bounds = { x: 0, y: 0, width: 500, height: 500 };
    expect([pageRow({ elements: [panel], truncated: true, window_bounds }), pageArea({ elements: [panel], truncated: true, window_bounds }), pageRow({ elements: [panel], window_bounds })]).toEqual([undefined, null, panel]);
    expect(pageRow({ elements: [panel, page[0]], truncated: true, window_bounds })).toBe(page[0]);
  });
});

describe('Explorer', () => {
  test.each<Step>([{ do: 'double_click', on: { name: 'Priečinok' } }, { do: 'right_click', on: { name: 'a.pdf' } }, { do: 'key', keys: ['Enter'] }, { do: 'key', keys: ['return'] }, { do: 'key', keys: ['space'] }, { do: 'key', keys: [' '] }, { do: 'key', keys: ['shift', 'f10'] },
    { do: 'type', on: { name: 'Hľadať' }, text: 'cmd\n' }, { do: 'click', on: { name: 'Otvoriť' } }, { do: 'click', on: { xImg: 1, yImg: 1 } }])('never sent: %j', s => { expect(alwaysOpens(s)).toBe(true); });
  test.each<Step>([{ do: 'click', on: { name: 'a.pdf' } }, { do: 'key', keys: ['alt', 'enter'] }, { do: 'key', keys: ['f2'] }, { do: 'set', on: { name: 'Hľadať' }, value: 'a' }, { do: 'scroll', notches: 2 }])('allowed: %j', s => { expect(alwaysOpens(s)).toBe(false); });
  test('a click is judged by the rows it could hit', () => {
    const state = { elements: [{ role: 'Button', label: 'Otvoriť' }, { role: 'ListItem', label: 'tvo' }, { role: 'ListItem', label: 'faktúra' }] }, label = (r: string) => ({ 's1:1': 'Run as administrator', 's1:2': 'faktúra' } as Record<string, string>)[r];
    const hits = (on: any, s: any = state) => clicksOpener({ do: 'click', on }, s, label);
    expect([hits({ name: 'tvoriť' }), hits({ name: 'tvo' }), hits({ name: 'faktúra' }), hits({ name: 'fakt' }, {}), hits({ ref: 's1:1' }), hits({ ref: 's1:2' }), hits({ ref: 's1:9' })]).toEqual([true, false, false, true, true, false, true]);
  });
});
