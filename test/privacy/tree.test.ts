import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { createPrivacyGuard, readBrowser } from '../../src/privacy/index.ts';

const load = (n: string) => readFileSync(new URL(`./fixtures/${n}.txt`, import.meta.url), 'utf8');
const clean = (n: string, app: string) => createPrivacyGuard().cleanTree(load(n), { app });
const hasNone = (t: string, words: string[]) => { for (const w of words) expect(t).not.toContain(w); };
const hasAll = (t: string, words: string[]) => { for (const w of words) expect(t).toContain(w); };

describe('full trees', () => {
  test('Samsung Browser', () => {
    const t = clean('samsung', 'SamsungBrowser.exe');
    hasNone(t, ['First page', 'Second page', 'group work', 'My mail', 'Recipes', 'Holiday', 'SECRETQ', 'Memory usage']);
    hasAll(t, ['Doc | Part Studio', '[3] Button "Back"', '[8] Group "Address and search bar, cad.example.com/documents/abc"', 'Search tabs']);
  });
  test('Edge keeps the whole page, including its own tabs', () => {
    const t = clean('edge', 'msedge.exe');
    hasNone(t, ['Quiet garden', 'Grandma', 'SECRETQ', 'user:pw', 'hunter', '987', '4321']);
    hasAll(t, ['[13] TabItem "Delivery"', '[18] ListItem "Bread"', 'Bookmarks help', 'value="Jana ľščťžýáíé€"', 'value="shop.example.com/order"', '[15] Edit "Password"', '[5] Button "Back"', '[16] Edit "Zopakujte heslo"']);
  });
  test('Chrome in Slovak: a toolbar without an address is dropped whatever its name', () => {
    const t = clean('chrome-sk', 'chrome.exe');
    hasNone(t, ['Tichá záhrada', 'Darčeky', 'Tajný výlet', '4111', 'checkout.stripe']);
    hasAll(t, ['Múka, voda, soľ', 'Ďalší recept', 'Obnoviť', 'recepty.example.sk/chlieb']);
  });
  test('Firefox', () => {
    const t = clean('firefox', 'firefox.exe');
    hasNone(t, ['Quiet garden', 'Grandma', 'SECRETQ']);
    hasAll(t, ['Sunny, 12 °C', '[6] Button "Back"', 'weather.example.org/today']);
  });
  test('a browser we do not know by name is recognised by its shape', () => hasNone(clean('edge', 'novyprehliadac.exe'), ['Quiet garden', 'Grandma']));
  test('other programs keep their tabs and lists, passwords are still removed', () => {
    const t = createPrivacyGuard().cleanTree('- Window "Vlastnosti"\n  - [1] TabItem "Všeobecné" [selected=true actions=[select]]\n  - [2] Edit "Heslo" [value="abc123" actions=[set_value]]\n  - [3] Edit "Opinia" [value="dobrá" actions=[set_value]]', { app: 'explorer.exe' });
    hasNone(t, ['abc123']); hasAll(t, ['Všeobecné', '[2] Edit "Heslo"', 'dobrá']);
  });
  test('a password value spanning lines goes away completely', () => {
    const t = createPrivacyGuard().cleanTree('- Window "A"\n  - [2] Edit "Heslo" [value="riadok1\n- riadok2\nriadok3" password actions=[set_value]]\n  - [3] Button "OK" [actions=[invoke]]', { app: 'x.exe' });
    hasNone(t, ['riadok']); hasAll(t, ['[3] Button "OK"']);
  });
  test('a file dialog of a browser keeps its file list', () => {
    const t = createPrivacyGuard().cleanTree('- Window "Otvoriť"\n  - List "Zobrazenie položiek" [id=listview]\n    - [4] ListItem "faktura.pdf" [selected=true actions=[select]]\n  - [5] ComboBox "Názov súboru:" [id=1148 actions=[expand]]', { app: 'chrome.exe' });
    hasAll(t, ['faktura.pdf']);
  });
  test('a tab list opened as its own popup is dropped', () => {
    const t = createPrivacyGuard().cleanTree('- Window "Tab Search"\n  - Document "Tab Search" [value="chrome://tab-search.top-chrome/" id=RootWebArea]\n    - [1] ListItem "Quiet garden"', { app: 'chrome.exe' });
    hasNone(t, ['Quiet garden']);
  });
});

describe('changes only', () => {
  const diff = 'since s1: 3 added, 3 changed, 1 removed. Use element_tokens s2:N for + and ~ rows and unchanged rows; - ids are from s1.\n'
    + '+ [40] TabItem "Brand new tab" [id=view_20 selected=true actions=[select]]\n+ [14] ListItem "Milk" [actions=[select]]\n+ [41] Button "Grandma recipes" [actions=[invoke]]\n'
    + '~ [13] TabItem "Delivery" [id=tab-delivery selected=false actions=[select]]\n~ [16] Edit "Zopakujte heslo" [value="hunter9" id=pw2 actions=[set_value]]\n~ [6] Edit "Address and search bar" [value="https://shop.example.com/done?s=SECRETQ" id=view_1012 actions=[set_value]]\n'
    + '- [2] TabItem "Order form 2" [id=view_20 selected=true actions=[select]]\nreindexed: [5-9] -> [6-10]';
  test('rows without a parent are kept only when they are surely page content', () => {
    const g = createPrivacyGuard();
    g.cleanTree(load('edge'), { app: 'msedge.exe' });
    const t = g.cleanTree(diff, { app: 'msedge.exe' });
    hasNone(t, ['Brand new', 'Grandma', 'Order form 2', 'hunter9', 'SECRETQ']);
    hasAll(t, ['since s1', 'Milk', 'Delivery', 'shop.example.com/done', 'reindexed', 'skryt']);
  });
  test('without an earlier full read page tabs are hidden too', () => hasNone(createPrivacyGuard().cleanTree(diff, { app: 'msedge.exe' }), ['Brand new', 'Delivery', 'Order form 2']));
  test('an opened bookmark panel hides the rows that came with it', () => {
    const t = createPrivacyGuard().cleanTree('+ Document "Bookmarks" [value="chrome://bookmarks-side-panel.top-chrome/"]\n+ [3] TreeItem "Secret trip"\n+ [4] Text "Another secret"', { app: 'chrome.exe' });
    hasNone(t, ['Secret trip', 'Another secret']);
  });
  test('the focused element is not named', () =>
    hasNone(createPrivacyGuard().cleanTree('no change since s1; focused element is [2] TabItem "Quiet garden". Rows and indices are as before; use snapshot_id s2.', { app: 'chrome.exe' }), ['Quiet garden']));
  test('other programs keep their changes', () => hasAll(createPrivacyGuard().cleanTree('+ [4] TabItem "Karta"', { app: 'x.exe' }), ['Karta']));
});

describe('readBrowser', () => {
  test('address from the page, or from the bar when there is no page', () => {
    expect(readBrowser(load('edge'))).toMatchObject({ url: 'https://shop.example.com/order?session=SECRETQ#top', privateWindow: false });
    expect(readBrowser(load('samsung'))).toMatchObject({ url: 'cad.example.com/documents/abc?token=SECRETQ#frag', privateWindow: false });
    expect(readBrowser(load('firefox')).url).toContain('weather.example.org');
  });
  test('an incognito window is recognised even though its caption does not say so', () => {
    expect(readBrowser('- Window "x - Google Chrome (Incognito)"').privateWindow).toBe(true);
    expect(readBrowser('- Window "x - Google Chrome"\n  - [3] Button "Inkognito" [actions=[invoke]]').privateWindow).toBe(true);
    expect(readBrowser('- Window "x"\n  - Document "a" [value="https://a.sk/"]\n    - [3] Button "Incognito" [actions=[invoke]]').privateWindow).toBe(false);
  });
});

test('ten thousand rows are cleaned quickly', () => {
  const rows = ['- Window "x - Google Chrome"', '  - Document "x" [value="https://a.sk/" id=RootWebArea]'];
  for (let i = 0; i < 10_000; i++) rows.push(`    - [${i}] Button "Tlačidlo ${i} "s úvodzovkami" [id=b${i} actions=[invoke]]`);
  const t0 = performance.now(); createPrivacyGuard().cleanTree(rows.join('\n'), { app: 'chrome.exe' });
  expect(performance.now() - t0).toBeLessThan(1000);
});

test('a page about the address bar, and a form asking for an address, are ordinary page content', () => {
  const t = createPrivacyGuard().cleanTree('- Window "Address bar help - Google Chrome"\n  - Document "Address bar help" [value="https://a.sk/x"]\n    - [1] Edit "Enter address" [value="Hlavná 1" actions=[set_value]]\n    - [2] Button "Close" [actions=[invoke]]', { app: 'chrome.exe' });
  hasAll(t, ['Hlavná 1', 'Close']);
});
test('the close button of a tab does not hide a close button that appears in the page', () => {
  const g = createPrivacyGuard(); g.cleanTree(load('samsung'), { app: 'SamsungBrowser.exe' });
  expect(g.cleanTree('+ [70] Button "Close" [actions=[invoke]]', { app: 'samsungbrowser.exe' })).toContain('Close');
  expect(g.cleanTree('+ [70] Button "My mail (3)" [actions=[invoke]]', { app: 'samsungbrowser.exe' })).not.toContain('mail');
});

test('a password row cut in the middle does not leak its beginning', () =>
  hasNone(createPrivacyGuard().cleanTree('- Window "A"\n  - [2] Edit "Heslo" [value="hunt', { app: 'x.exe' }), ['hunt']));

test('random browser windows: no tab, bookmark, history or password text survives, every page row does', () => {
  let seed = 7; const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 12) % n; }, pick = <T>(a: T[]) => a[rnd(a.length)]!;
  const apps = ['chrome.exe', 'msedge.exe', 'SamsungBrowser.exe', 'firefox.exe', 'neznamy.exe'];
  for (let run = 0; run < 500; run++) {
    let n = 0; const id = () => `[${n++}] `, bad = () => `${pick(['Zlé', 'He said "hi" [id=x]', 'a, b', 'x = "y"', 'Close'])} LEAK${n}`, good = () => `Stránka ${pick(['"q"', '[x]', ''])} KEEP${n}`;
    const blocks = [
      () => ['    - Tab "karty"', ...Array.from({ length: 1 + rnd(4) }, () => `      - ${id()}TabItem "${bad()}" [id=view_20 selected=${pick(['true', 'false'])} actions=[select]]`)],
      () => [`    - ToolBar "${pick(['Bookmarks', 'Záložky', 'Lesezeichen', 'LEAK'])}" [id=view_1028]`, ...Array.from({ length: rnd(4) }, () => `      - ${id()}${pick(['Button', 'SplitButton', 'MenuItem'])} "${bad()}" [actions=[invoke]]`)],
      () => ['    - Pane "Sidebar and side panel"', `      - Text "${bad()}"`, `      - Group "x"`, `        - ${id()}Button "${bad()}" [actions=[invoke]]`],
      () => [`    - Document "História" [value="edge://history/all"]`, `      - Text "${bad()}"`].map((l, _i, a) => ' '.repeat(a.length + 2 * (n % 7)) + l),
      () => [`    - List "Návrhy"`, `      - ${id()}ListItem "${bad()}" [actions=[invoke]]`],
      () => [`    - ToolBar "App bar"`, `      - ${id()}Edit "Address and search bar" [value="https://a.sk/x?LEAK" id=view_1012 actions=[set_value]]`],
      () => ((ind: string) => [`    - Document "${good()}" [value="https://a.sk/x?LEAK" id=RootWebArea]`, ...Array.from({ length: 1 + rnd(5) }, () => pick([
        () => `      - ${id()}${pick(['Button', 'TabItem', 'ListItem', 'Hyperlink', 'MenuItem'])} "${good()}" [id=i actions=[invoke]]`,
        () => `      - ${id()}Edit "Heslo" [value="LEAK "x" id=y\n- Riadok "LEAK"" ${pick(['', 'id=pw '])}password actions=[set_value]]`])())].map(l => (l.startsWith('- R') ? l : ind + l)))(' '.repeat(2 * rnd(6))),
    ];
    const order = blocks.map(b => ({ b, r: rnd(1000) })).sort((a, b) => a.r - b.r).flatMap(x => x.b());
    const tree = ['- Window "Okno"', '  - Pane "Okno"', ...order].join('\n'), out = createPrivacyGuard().cleanTree(tree, { app: pick(apps) });
    if (/LEAK/.test(out)) throw new Error(`leak in run ${run}:\n${out}\n--- from\n${tree}`);
    const keep = (t: string) => (t.match(/KEEP\d+/g) ?? []).length;
    if (keep(out) !== keep(tree)) throw new Error(`page content lost in run ${run}:\n${out}\n--- from\n${tree}`);
  }
});

describe('trees read on the laptop from our own test pages (names replaced)', () => {
  const active = 'LEAKTAB zahrada'; // the active tab in the two windows without a page; its title is allowed to stay
  test.each([['real-edge-inprivate', 'msedge.exe'], ['real-chrome-incognito', 'chrome.exe']])('%s: the page hangs under the bookmark bar and still survives', (f, app) => {
    const t = clean(f, app);
    hasNone(t, ['LEAK', 'Memory usage']); hasAll(t, ['KEEP nadpis', 'KEEP karta', 'KEEP Jana', 'KEEP polozka', 'Edit "Heslo" [password', 'Button "Back"', 'elements=']);
    expect(readBrowser(load(f))).toMatchObject({ privateWindow: true, url: 'file:///C:/Users/jana/cu-test/context/b.html' });
  });
  test.each([['real-edge-no-page', 'msedge.exe'], ['real-chrome-no-page', 'chrome.exe']])('%s', (f, app) => {
    const t = clean(f, app); hasNone(t.replaceAll(active, ''), ['LEAK', 'Skusobna', 'Memory usage', '1 more page']); hasAll(t, ['Address and search bar', 'Button "Back"']);
    const b = readBrowser(load(f)); expect(b.privateWindow).toBe(false); expect(createPrivacyGuard().classify({ app, title: 'x' }, b.url)).toBe('ok');
  });
});

test('a bookmark panel around a page stays hidden on both sides of it', () => {
  const t = createPrivacyGuard().cleanTree('- Window "x"\n  - Document "Záložky" [value="chrome://bookmarks/"]\n    - Text "LEAK1"\n    - Document "Stránka" [value="https://a.sk/"]\n      - Text "KEEP"\n    - Text "LEAK2"\n      - TreeItem "LEAK3"', { app: 'chrome.exe' });
  hasNone(t, ['LEAK']); hasAll(t, ['KEEP']);
});

describe('Notepad with many notes open', () => {
  const app = 'Notepad.exe';
  test('only the selected note is named, its text and the menus stay', () => {
    const t = clean('notepad', app);
    hasNone(t, ['LEAK', 'TabListView']);
    hasAll(t, ['[4] TabItem "Recept na chlieb.txt. Upravené."', 'Múka\n- voda\nsoľ [1 lyžica]', '[8] Button "Pridať novú kartu"', '[5] Button', 'Súbor', 'Upraviť', 'Ln 1, Col 1', 'elements=14']);
  });
  test('without a known selection no tab is named', () => hasNone(createPrivacyGuard().cleanTree(load('notepad').replaceAll('selected=true ', ''), { app }), ['LEAK', 'Recept na chlieb.txt. Upravené.']));
  test('tabs that follow the text are hidden too', () => {
    const t = createPrivacyGuard().cleanTree('- Window "a"\n  - Document "Textový editor" [value="KEEP"]\n    - Text "KEEP LEAKED?"\n      - [1] TabItem "SECRET1" [selected=false actions=[select]]\n        - Text "SECRET1"\n    - [2] TabItem "KEEP2" [selected=true actions=[select]]', { app });
    hasNone(t, ['SECRET1']); hasAll(t, ['"KEEP"', 'KEEP LEAKED?', 'KEEP2']);
  });
  test('a list of changes: the newly selected note is named, the one that was left is not', () => {
    const g = createPrivacyGuard(); g.cleanTree(load('notepad'), { app });
    const t = g.cleanTree('since s1: 1 added, 4 changed, 1 removed.\n+ [9] Text "LEAK darčeky.txt"\n~ [6] TabItem "LEAK plán cesty. Neupravené." [selected=true actions=[select]]\n~ [4] TabItem "Recept na chlieb.txt. Upravené." [selected=false actions=[select]]\n~ Window "LEAK plán cesty – Poznámkový blok"\n~ [7] Document "Textový editor" [value="Vlak o 8:00"]\n- [5] TabItem "Starý lístok" [selected=true actions=[select]]', { app });
    hasNone(t, ['darčeky', 'Recept', 'Starý lístok']); hasAll(t, ['~ [6] TabItem "LEAK plán cesty', 'Window "LEAK plán cesty', 'Vlak o 8:00', 'skryt']);
  });
  test('the focused element is not named', () => hasNone(createPrivacyGuard().cleanTree('no change since s1; focused element is [2] TabItem "SECRET". Rows and indices are as before.', { app }), ['SECRET']));
  test('it needs no address, and other programs keep every tab', () => {
    expect(createPrivacyGuard().classify({ app, title: 'x' })).toBe('ok');
    const dialog = '- Window "Vlastnosti"\n  - Tab "Karty"\n    - [1] TabItem "Všeobecné" [selected=true actions=[select]]\n    - [2] TabItem "Zabezpečenie" [selected=false actions=[select]]';
    for (const a of ['explorer.exe', 'notepad++.exe', 'SystemSettings.exe']) expect(createPrivacyGuard().cleanTree(dialog, { app: a })).toBe(dialog);
  });
});

test('the text of a document is not mistaken for an address, a real address is still cleaned', () => {
  const g = createPrivacyGuard(), doc = '- Window "List.docx - Word"\n  - [1] Document "List.docx" [value="Vážená pani,\nprosím o termín." actions=[text]]';
  expect(g.cleanTree(doc, { app: 'WINWORD.EXE' })).toBe(doc);
  expect(g.cleanTree('- Document "x" [value="https://a.sk/x?t=SECRETQ"]', { app: 'Orca.exe' })).toBe('- Document "x" [value="a.sk/x"]');
});

describe('Samsung Browser in Slovak, read on the laptop (one more tab invented)', () => {
  const app = 'samsunginternet.exe', raw = load('real-samsung-sk');
  test('page and address stay, tabs and side panel go', () => {
    const t = clean('real-samsung-sk', app);
    hasNone(t, ['LEAK', 'Využitie pamäte', 'Synchronizované']); hasAll(t, ['KEEP nadpis', 'KEEP tlacidlo', '[3] Button "Späť"', 'Panel s adresou']);
  });
  const sleeping = raw.split('\n').filter(l => !/Document "|KEEP/.test(l)).join('\n'); // before the page has been drawn there is only the address bar
  test('the address is found in the bar alone, so a bank is recognised by it', () => {
    expect(readBrowser(sleeping)).toMatchObject({ privateWindow: false, url: 'file:///C:/Users/jana/cu-test/context/b.html'.replace('file:///', '') });
    const bank = sleeping.replace(/C:\/Users\S+?b\.html/, 'moja.tatrabanka.sk/ucty?t=SECRETQ');
    expect(createPrivacyGuard().classify({ app, title: 'Prehľad' }, readBrowser(bank).url)).toBe('private');
    expect(createPrivacyGuard().cleanTree(bank, { app })).not.toContain('SECRETQ');
  });
  test.each([['real-samsung-secret-sk', 'Tajný režim'], ['real-samsung-secret-en', 'Secret mode']])('%s: a secret window with an ordinary page open', (f, label) => {
    const t = load(f); expect(readBrowser(t).privateWindow).toBe(true);
    expect(createPrivacyGuard().classify({ app, title: `${label} - Samsung Browser` })).toBe('private');
    // The same window in a language we have no words for: its title still does not name the open page.
    const foreign = t.replaceAll(label, 'Geheimmodus').replace(/Ste v tajnom režime|You're in Geheimmodus/, 'Sie sind geheim');
    expect(readBrowser(foreign)).toMatchObject({ privateWindow: false, doubt: true });
  });
  test('ordinary windows raise no doubt', () => { for (const f of ['real-samsung-sk', 'samsung', 'edge', 'real-edge-no-page', 'real-chrome-no-page', 'firefox']) expect([f, readBrowser(load(f)).doubt]).toEqual([f, false]); });
  // Texts from the program's own language files (154 and 157).
  test.each(['Tajný režim', 'Secret mode', 'Inkognito', 'Incognito', 'Ste v tajnom režime', "You're in Secret mode", 'Zavrieť okno v tajnom režime', 'Close Secret mode window', 'Zamknúť tajný režim', 'Lock Secret mode'])('a control named "%s" marks a secret window', label =>
    expect(readBrowser(raw.replace('Button "Vy"', `Button "${label}"`)).privateWindow).toBe(true));
  test.each(['(Inkognito)', '(Incognito)', '(Tajný režim)', '– Tajný režim'])('a frame named "... %s" marks it too', mark =>
    expect(readBrowser(raw.replace('Pane "CU skuska - Samsung Browser"', `Pane "CU skuska - Samsung Browser ${mark}"`)).privateWindow).toBe(true));
  test.each(['Nové okno v tajnom režime', 'New Secret mode window', 'Otvoriť v tajnom režime', 'Open in Secret mode'])('a menu entry "%s" does not', label =>
    expect(readBrowser(raw.replace('Button "Vy"', `Button "${label}"`)).privateWindow).toBe(false));
});
