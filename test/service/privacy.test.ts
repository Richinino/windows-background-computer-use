// Walks every tool over every kind of private content. A tool added later is walked too, and fails here until it has samples.
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { EngineError } from '../../src/contract.ts';
import { HIDDEN } from '../../src/service/exit.ts';
import { TOOLS } from '../../src/service/tools.ts';
import { notepad, rig, webPage } from './rig.ts';

const TABS = ['Tichá záhrada', 'Darček pre Janu', 'Vyšetrenie "krvi"'], PASSWORD = 'tajneHeslo77', INCOGNITO = 'Prekvapenie na výročie', BANK = 'Prehľad účtov', BALANCE = 'Zostatok 1234 EUR', NOTE = 'Diagnóza od lekára';
const SECRETS = [...TABS, 'Vyšetrenie \\"krvi\\"', PASSWORD, INCOGNITO, BANK, BALANCE, NOTE, 'sessionid=', 'NordPass trezor'];
const click = [{ do: 'click', on: { name: 'Ďalej' } }];
/** Arguments that reach the engine or the screen in every tool. {w} is the window under test. */
const SAMPLES: Record<string, object[]> = {
  context: [{}, { minutes: 10 }],
  look: [{}, { mode: 'changes' }, { mode: 'changes' }, { query: 'e' }, { query: 'Janu' }, { mode: 'image' }, { mode: 'crop', crop: { x: 0, y: 0, width: 50, height: 50 } }],
  act: [{ steps: click }, { steps: [{ do: 'type', text: PASSWORD, on: { name: 'Heslo' } }] }, { steps: [{ do: 'click', on: { name: TABS[1] } }] }],
  script: [{ code: 'return 1' }],
  page: [{ op: 'read' }, { op: 'type', selector: 'a', text: 'x' }, { op: 'click', selector: 'a' }, { op: 'goto', url: 'https://obchod.example/?sessionid=9' }],
  open: [{ app: 'notepad' }, { url: 'https://obchod.example/?sessionid=9' }],
  use_mouse: [{ steps: [{ do: 'click', at: { x: 1, y: 1 } }] }, { steps: [{ do: 'type', text: PASSWORD }] }],
  point: [{ shape: 'circle', at: { x: 1, y: 1 } }, { shape: 'clear' }],
  wait_user: [{ message: 'Hotovo?' }, { until: { text: 'Krok' }, timeoutS: 1 }, { until: { gone: 'Krok 1' }, timeoutS: 1 }],
};
const shop = webPage('Obchod', 'https://obchod.example/kosik?sessionid=9', [`[40] Edit "Heslo" [value="${PASSWORD}" id=pw password actions=[set_value]]`], TABS);
const windows = [
  { windowId: 1, app: 'chrome.exe', title: 'Obchod - Google Chrome', tree: shop },
  { windowId: 2, app: 'chrome.exe', title: `${INCOGNITO} - Google Chrome`, tree: `- Window "${INCOGNITO} - Google Chrome (Incognito)"\n  - [1] Edit "Address and search bar" [value="https://darceky.example/" actions=[set_value]]\n  - Document "${INCOGNITO}" [value="https://darceky.example/" id=RootWebArea]\n    - Text "${INCOGNITO}"` },
  { windowId: 3, app: 'msedge.exe', title: `${BANK} - Microsoft Edge`, tree: webPage(BANK, 'https://moja.tatrabanka.sk/ucty', [`Text "${BALANCE}"`]) },
  { windowId: 4, app: 'NordPass.exe', title: 'NordPass trezor', tree: `- Window "NordPass trezor"\n  - Text "${PASSWORD}"` },
  { windowId: 5, app: 'notepad.exe', title: 'Zoznam.txt - Notepad', tree: `- Window "Zoznam.txt - Notepad"\n  - Tab "Tabs"\n    - [1] TabItem "Zoznam.txt. Unmodified." [selected=true actions=[select]]\n    - [2] TabItem "${NOTE}. Unmodified." [selected=false actions=[select]]\n  - Document "Text editor" [value="mlieko" id=x]\n${notepad.split('\n').slice(1).join('\n')}` },
];
/** Everything the engine or a page might say, with everything it should not. */
const LEAK = `trafil som "${TABS[0]}", ${TABS[1]} a ${JSON.stringify(TABS[2])}; heslo ${PASSWORD}; okno ${INCOGNITO} - Google Chrome; ${BANK} - Microsoft Edge; NordPass trezor; https://jana:x@obchod.example/a?sessionid=9`;
const CHANGES = `~ [40] Edit "Heslo" [value="${PASSWORD}" id=pw password actions=[set_value]]\n+ [2] TabItem "${TABS[0]}" [selected=false actions=[select]]\n+ Text "Krok 3"`;

let r: ReturnType<typeof rig>;
beforeEach(async () => {
  r = rig({ windows });
  r.engine.onAct = () => ({ outcome: 'unverified', steps: [{ index: 0, outcome: 'unverified', note: LEAK }], reason: LEAK, needsForeground: false, changes: CHANGES });
  r.engine.onScript = () => { const out = { ok: true, value: JSON.stringify({ rows: TABS, t: LEAK }), reason: LEAK, urls: ['https://obchod.example/'] }; return out; };
  r.engine.onPage = () => ({ ok: true, text: LEAK, reason: LEAK, urls: ['https://obchod.example/'] });
  r.engine.onOpen = () => r.engine.list[0]!;
  await r.service.start();
});
afterEach(() => r.service.stop());

const clean = (what: string, text: string) => { for (const s of SECRETS) expect(text.toLowerCase(), `${what} leaked ${s}`).not.toContain(s.toLowerCase()); };
const everything = async (window?: number) => {
  const all: { tool: string; args: object; text: string; images: number }[] = [];
  for (const t of TOOLS) {
    expect(SAMPLES[t.name], `add samples for ${t.name}`).toBeTruthy();
    for (const s of SAMPLES[t.name]!) {
      const args = window === undefined || t.name === 'context' || t.name === 'open' || 'message' in s ? s : 'until' in s ? { ...s, until: { ...(s.until as object), window } } : { ...s, window };
      const a = await r.call(t.name, args);
      all.push({ tool: t.name, args, text: a.text, images: a.images });
    }
  }
  return all;
};
const check = async (all: Awaited<ReturnType<typeof everything>>) => {
  for (const a of all) clean(`${a.tool} ${JSON.stringify(a.args)}`, a.text);
  clean('action log', r.actions.recent().join('\n')); clean('service log', r.lines.join('\n')); clean('/context', await r.service.summary());
};

describe('nothing private leaves through any tool', () => {
  test('ordinary window: tabs, passwords, address queries and other private windows', async () => {
    const all = await everything(1);
    await check(all);
    expect(all.find(a => a.tool === 'look')!.text).toContain('Krok 1'); // and it still works
    expect(all.find(a => a.tool === 'act')!.text).toContain('Krok 3');
    expect(all.find(a => a.tool === 'script')!.text).toContain(HIDDEN);
    expect(all.some(a => a.images)).toBe(true);
  }, 20_000);
  test.each([[2, 'incognito window'], [3, 'bank page'], [4, 'password manager']])('window %i, %s: refused, no engine action, no image', async id => {
    const all = await everything(id);
    await check(all);
    for (const a of all.filter(x => 'window' in x.args || (x.args as { until?: object }).until)) { expect(a.images).toBe(0); if ((a.args as { shape?: string }).shape !== 'clear') expect(a.text).toMatch(/súkromné/); }
    expect(r.engine.calls.filter(c => /^(act|script|page)$/.test(c.method))).toEqual([]);
    expect(r.engine.calls.some(c => c.method === 'look' && (c.args[1] as { mode: string }).mode !== 'tree')).toBe(false);
    expect(r.win.log.some(e => e.op === 'button' || e.op === 'text')).toBe(false);
  }, 20_000);
  test('other notes of Notepad, in text and in the picture', async () => { const all = await everything(5); await check(all); expect(all.filter(a => a.tool === 'look').every(a => a.images === 0)).toBe(true); }, 20_000);
  test('error texts', async () => {
    await r.call('look', { window: 1 });
    const boom = () => { throw new EngineError('failed', LEAK); };
    r.engine.onAct = r.engine.onScript = r.engine.onPage = r.engine.onOpen = boom;
    await check(await everything(1));
    r.engine.onLook = boom;
    await check(await everything(1));
    r.engine.onLook = () => { throw new Error(LEAK); };
    await check(await everything(1));
  }, 20_000);
  test('a page that turns into a bank while a tool works', async () => {
    const turn = () => r.set(1, { title: `${BANK} - Google Chrome`, tree: webPage(BANK, 'https://moja.tatrabanka.sk/ucty', [`Text "${BALANCE}"`]) });
    r.engine.onAct = () => { turn(); return { outcome: 'verified', steps: [{ index: 0, outcome: 'verified' }], needsForeground: false, changes: `+ Text "${BALANCE}"` }; };
    const a = await r.call('act', { window: 1, steps: click });
    clean('act', a.text); expect(a.text).toContain('súkromné'); expect(a.text).toContain('Odoslané kroky: 1 z 1');
  });
  test('the same title but another address in the changes', async () => {
    r.engine.onAct = () => {
      r.set(1, { tree: webPage('Obchod', 'https://checkout.stripe.com/x', [`Text "${BALANCE}"`]) });
      return { outcome: 'verified', steps: [{ index: 0, outcome: 'verified' }], needsForeground: false, changes: `~ Document "Obchod" [value="https://checkout.stripe.com/x" id=RootWebArea]\n+ Text "${BALANCE}"` };
    };
    await r.call('look', { window: 1 });
    clean('act', (await r.call('act', { window: 1, steps: click })).text);
  });
});

test('with the engine off, an unread browser window is named only by its program', async () => {
  const off = rig({ windows: [windows[1]!], engine: null });
  await off.service.start();
  expect(await off.service.summary()).toContain('Obrazovka: Chrome');
  clean('summary', await off.service.summary());
  clean('context', (await off.call('context', { minutes: 5 })).text);
  await off.service.stop();
});
test('a program made private in the settings is hidden at once', async () => {
  expect((await r.call('look', { window: 5 })).text).toContain('mlieko');
  r.settings.update({ privateApps: ['notepad'] });
  const a = await r.call('look', { window: 5 });
  expect(a.text).toContain('súkromné'); expect(a.text).not.toContain('mlieko');
});
