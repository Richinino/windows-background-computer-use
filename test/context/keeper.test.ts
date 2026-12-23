import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createContextKeeper } from '../../src/context/index.ts';
import { createPrivacyGuard } from '../../src/privacy/index.ts';
import { EngineError, type ContextKeeper } from '../../src/contract.ts';
import { Scene, page } from './fakes.ts';
import { situations } from './situations.ts';

let s: Scene, k: ContextKeeper;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }); s = new Scene(); k = createContextKeeper({ win: s.win, engine: s.engine, guard: createPrivacyGuard() }); });
afterEach(() => { k.stop(); vi.useRealTimers(); });
const PRIVATE = 'Obrazovka: súkromné okno';
const chrome = (title: string, url: string, rows?: string[]) => s.add('chrome.exe', `${title} - Google Chrome`, page(title, url, rows));

describe('what is on the screen', () => {
  test('nothing before the start and after the stop', async () => {
    s.add('notepad.exe', 'a.txt'); expect(k.summary()).toBe(''); expect(k.current()).toBeNull();
    k.start(); await wait(300); expect(k.summary()).toContain('a.txt');
    k.stop(); expect(k.summary()).toBe(''); expect(k.current()).toBeNull(); expect(k.history(60)).toEqual([]);
    const n = s.calls.windows; await wait(5000); expect(s.calls.windows).toBe(n);
  });
  test('a page: program, title, address without query, pointer', async () => {
    chrome('Papriky', 'https://a.example.sk/x?t=SECRETQ', ['[1] Button "Uložiť" [actions=[invoke]]']); s.probes.set(1, { role: 'Button', name: 'Uložiť' });
    s.pointer = { x: 120, y: 300 }; k.start(); await wait(300);
    expect(k.summary()).toBe('Obrazovka: Chrome, „Papriky“\nAdresa: a.example.sk/x\nMyš: nad: tlačidlo „Uložiť“ (12 %, 30 %). Označené: nezistené');
  });
  test('a title is shown only after the page is known to be harmless', async () => {
    s.delay = 700; chrome('Papriky', 'https://a.example.sk/x'); k.start(); await wait(300);
    expect(k.summary()).toContain('Chrome'); expect(k.summary()).not.toContain('Papriky');
    await wait(1000); expect(k.summary()).toContain('Papriky');
  });
  test('moving on to another page keeps the last decided one until the new one is read', async () => {
    const id = chrome('Papriky', 'https://a.example.sk/x'); k.start(); await wait(6000);
    s.delay = 700; s.set(id, { title: 'Prevod - Google Chrome' }, page('Prevod', 'https://ib.fio.sk/p'));
    for (let i = 0; i < 20; i++) { await wait(250); expect(k.summary()).not.toContain('Prevod'); }
    expect(k.summary()).toBe(PRIVATE);
    s.set(id, { title: 'Mrkva - Google Chrome' }, page('Mrkva', 'https://a.example.sk/m')); await wait(8000);
    expect(k.summary()).toContain('Mrkva');
  });
  test('engine off: program and title stay, address is missing; it comes back with the engine', async () => {
    s.up = false; chrome('Papriky', 'https://a.example.sk/x'); k.start(); await wait(500);
    expect(k.summary()).toContain('Chrome, „Papriky“'); expect(k.summary()).not.toContain('Adresa'); expect(s.calls.look).toEqual([]);
    s.up = true; await wait(2000); expect(k.summary()).toContain('Adresa: a.example.sk/x');
  });
  test('a page that cannot be read is named only by its program and retried less and less often', async () => {
    s.lookError = new EngineError('timeout', 'x'); chrome('Papriky', 'https://a.example.sk/x'); k.start(); await wait(60_000);
    expect(k.summary()).toContain('Chrome'); expect(k.summary()).not.toContain('Papriky'); expect(s.calls.look.length).toBeLessThan(8);
  });
  test('a read that never ends does not block the next window', async () => {
    s.delay = 1e9; chrome('Papriky', 'https://a.example.sk/x'); k.start(); await wait(1000);
    s.add('notepad.exe', 'b.txt'); await wait(1000); expect(k.summary()).toContain('b.txt');
  });
  test('locked screen', async () => { s.add('notepad.exe', 'a.txt'); k.start(); await wait(300); s.locked = true; await wait(1100); expect(k.summary()).toBe('Obrazovka: zamknutá'); expect(k.current()).toBeNull(); s.locked = false; await wait(1100); expect(k.summary()).toContain('a.txt'); });
  test('Windows failing never throws and leaves no old text', async () => {
    s.add('notepad.exe', 'a.txt'); k.start(); await wait(300); s.win.foreground = () => { throw new Error('x'); }; await wait(1100);
    expect(k.summary()).toBe(''); expect(k.current()).toBeNull();
  });
  test('after sleep old text is not served', async () => { s.add('notepad.exe', 'a.txt'); k.start(); await wait(300); vi.setSystemTime(Date.now() + 60_000); expect(k.summary()).toBe(''); });
  test('Start menu and taskbar do not replace the window', async () => { s.add('notepad.exe', 'a.txt'); k.start(); await wait(300); s.add('SearchHost.exe', 'Hľadať'); await wait(1200); expect(k.summary()).toContain('a.txt'); s.fg = null; await wait(1200); expect(k.summary()).toContain('a.txt'); });
});

describe('private windows', () => {
  test('a password manager: exactly one line, never read or probed', async () => {
    s.add('NordPass.exe', 'Trezor – Jana', 'x'); k.start(); s.input(); await wait(20_000);
    expect(k.summary()).toBe(PRIVATE); expect(s.calls.look).toEqual([]); expect(s.calls.probe).toEqual([]);
    expect(k.current()).toMatchObject({ app: '', title: '', private: true }); expect(JSON.stringify([k.current(), k.history(60)])).not.toMatch(/NordPass|Trezor|Jana/);
  });
  test('a bank page is not probed and leaves nothing behind', async () => {
    chrome('Prevod', 'https://ib.fio.sk/p'); s.probes.set(1, { role: 'Edit', name: 'Suma', selectedText: '1000' }); k.start(); for (let i = 0; i < 10; i++) { s.input({ x: i, y: i }); await wait(2000); }
    expect(k.summary()).toBe(PRIVATE); expect(s.calls.probe).toEqual([]); expect(s.calls.look).toHaveLength(1);
    expect(JSON.stringify([k.current(), k.history(60)])).not.toMatch(/Prevod|fio|Suma/);
  });
  test('an incognito window stays private on every page, also when the engine goes off', async () => {
    const id = s.add('chrome.exe', 'Darček - Google Chrome', page('Darček', 'https://a.example.sk/') + '\n  - [3] Button "Inkognito" [actions=[invoke]]'); k.start(); await wait(500);
    expect(k.summary()).toBe(PRIVATE); s.up = false; await wait(500); s.set(id, { title: 'Prsteň - Google Chrome' }); await wait(5000); expect(k.summary()).toBe(PRIVATE);
    expect(JSON.stringify(k.history(60))).not.toMatch(/Darček|Prsteň/);
  });
  test.each(['Tajný režim - Samsung Browser', 'Secret mode - Samsung Browser'])('a window that opened on the start page "%s" stays private on every later page', async start => {
    const id = s.add('samsunginternet.exe', start); k.start(); await wait(500); expect(k.summary()).toBe(PRIVATE); expect(s.calls.look).toEqual([]);
    s.set(id, { title: 'Darček - Samsung Browser' }, page('Darček', 'https://a.example.sk/')); await wait(8000); expect(k.summary()).toBe(PRIVATE);
    const other = s.add('samsunginternet.exe', 'Papriky - Samsung Browser', page('Papriky', 'https://a.example.sk/p')); await wait(1500); expect(k.summary()).toContain('Papriky'); expect(other).not.toBe(id);
  });
  test.each([['sk', 'Tajný režim'], ['en', 'Secret mode'], ['sk', 'Geheimmodus']])('a real secret Samsung window (%s, %s) leaves nothing in the summary, the state or the history', async (f, label) => {
    const tree = readFileSync(new URL(`../privacy/fixtures/real-samsung-secret-${f}.txt`, import.meta.url), 'utf8').replaceAll(f === 'sk' ? 'Tajný režim' : 'Secret mode', label).replace('Ste v tajnom režime', label === 'Geheimmodus' ? 'Sie sind geheim' : 'Ste v tajnom režime');
    s.add('samsunginternet.exe', `${label} - Samsung Browser`, tree); k.start(); await wait(20_000);
    expect(k.summary()).toBe(PRIVATE); expect(k.current()).toMatchObject({ app: '', title: '', private: true });
    expect(JSON.stringify([k.current(), k.history(60)])).not.toMatch(/skuska|b\.html|cu-test|KEEP|Samsung|Tajn|Secret|Geheim/i); expect(s.calls.probe).toEqual([]);
  });
  test('a Samsung window whose title does not name its page is private; if that was only a page just loading, it recovers', async () => {
    const tree = (title: string, tab: string) => page(`${title} - Samsung Browser`, 'https://a.example.sk/', [], [tab]);
    const id = s.add('samsunginternet.exe', 'Geheimmodus - Samsung Browser', tree('Geheimmodus', 'Darček')); k.start(); await wait(500);
    s.trees.set(id, tree('Geheimmodus', 'Darček').replace('Document "Geheimmodus - Samsung Browser"', 'Document "Darček"')); await wait(300);
    s.add('samsunginternet.exe', 'Geheimmodus - Samsung Browser', s.trees.get(id)); await wait(60_000);
    expect(k.summary()).toBe(PRIVATE); expect(s.calls.look.length).toBe(5); // one of the first window, and one with three repeats of the second
    expect(s.calls.probe.filter(x => x !== id)).toEqual([]);
    const late = s.add('samsunginternet.exe', 'Papriky - Samsung Browser', tree('Papriky', 'Načítava sa').replace('Document "Papriky - Samsung Browser"', 'Document "Stará"')); await wait(300); expect(k.summary()).toBe(PRIVATE);
    s.trees.set(late, tree('Papriky', 'Papriky')); await wait(3000); expect(k.summary()).toContain('Papriky');
  });
  test('the start page is noticed also in a window behind', async () => {
    const id = s.add('samsunginternet.exe', 'Tajný režim - Samsung Browser'); s.add('notepad.exe', 'a.txt'); k.start(); await wait(500);
    s.set(id, { title: 'Darček - Samsung Browser' }, page('Darček', 'https://a.example.sk/')); s.fg = id; await wait(1500); expect(k.summary()).toBe(PRIVATE);
  });
  test('it stays private behind the chat', async () => { s.add('Bitwarden.exe', 'x'); k.start(); await wait(300); s.add('Orca.exe', 'chat'); await wait(300); expect(k.summary()).toBe(PRIVATE); expect(s.calls.probe).toEqual([]); });
  test('other tabs never come back through the pointer or the selection', async () => {
    chrome('Papriky', 'https://a.example.sk/x'); s.probes.set(1, { role: 'TabItem', name: 'Quiet garden', selectedName: 'Quiet garden' }); k.start(); await wait(500);
    expect(s.calls.probe).toHaveLength(1); expect(JSON.stringify([k.summary(), k.current(), k.history(9)])).not.toContain('Quiet garden');
  });
  test('password values and secrets in selected addresses are dropped', async () => {
    s.add('app.exe', 'Prihlásenie'); s.probes.set(1, { role: 'Edit', name: 'Heslo', value: 'hunter2', selectedText: 'hunter2' }); k.start(); await wait(500);
    expect(JSON.stringify([k.summary(), k.current()])).not.toContain('hunter2');
    s.add('b.exe', 'Mail'); s.probes.set(2, { selectedText: 'pozri https://a.sk/x?token=SECRETQ a README.md' }); await wait(500);
    expect(k.summary()).toContain('pozri a.sk/x a README.md');
  });
});

describe('Notepad', () => {
  const tree = '- Window "Recept – Notepad"\n  - [1] TabItem "Tajný lístok. Unmodified." [selected=false actions=[select]]\n    - Text "Tajný lístok"\n  - [2] TabItem "Recept. Unmodified." [selected=true actions=[select]]\n  - [3] MenuItem "File" [actions=[expand]]\n  - [4] Document "Text editor" [value="Múka"]';
  const all = () => JSON.stringify([k.summary(), k.current(), k.history(9)]);
  test('the pointer over another note does not name it, over a menu it does', async () => {
    s.add('Notepad.exe', 'Recept – Notepad', tree); s.probes.set(1, { role: 'Text', name: 'Tajný lístok', selectedName: 'Tajný lístok. Unmodified.' }); k.start(); await wait(500);
    expect(s.calls.probe).toHaveLength(1); expect(k.summary()).toContain('Poznámkový blok, „Recept“'); expect(all()).not.toContain('Tajný');
    s.probes.set(1, { role: 'MenuItem', name: 'File', selectedText: 'Múka' }); s.input({ x: 5, y: 5 }); await wait(7000); expect(k.summary()).toContain('„File“'); expect(k.summary()).toContain('Označený text: „Múka“');
  });
  test('when the window cannot be read, nothing under the pointer is named and the title stays', async () => {
    s.lookError = new EngineError('timeout', 'x'); s.add('Notepad.exe', 'Recept – Notepad'); s.probes.set(1, { role: 'TabItem', name: 'Tajný lístok' }); k.start(); await wait(5000);
    expect(k.summary()).toContain('„Recept“'); expect(all()).not.toContain('Tajný');
  });
});

describe('writing to Claude in another window', () => {
  test('the window used before the chat stays the subject, and the chat is named', async () => {
    s.add('explorer.exe', 'Fotky'); k.start(); await wait(300); s.probes.set(1, { selectedName: 'more.jpg' }); s.input({ x: 10, y: 10 }); s.add('Orca.exe', 'chat', '', { x: 600, y: 0, width: 400, height: 1000 }); await wait(1200);
    expect(k.summary()).toContain('Prieskumník, „Fotky“'); expect(k.summary()).toContain('more.jpg'); expect(k.summary()).toContain('V popredí je Orca'); expect(k.current()!.pointer!.inWindow).toEqual({ xPct: 1, yPct: 1 });
    s.input({ x: 700, y: 10 }); await wait(300); expect(k.current()!.pointer).toBeUndefined();
    s.list = s.list.filter(w => w.windowId !== 1); await wait(1200); expect(k.summary()).toContain('Orca, „chat“');
  });
  test('a minimised window is no longer the subject', async () => { const id = s.add('notepad.exe', 'a.txt'); k.start(); await wait(300); s.add('claude.exe', 'chat'); s.set(id, { bounds: { x: -32000, y: -32000, width: 160, height: 28 } }); await wait(1200); expect(k.summary()).toContain('Claude'); expect(k.summary()).not.toContain('a.txt'); });
});

describe('history', () => {
  test('holds what was open, expires, and never reaches the summary', async () => {
    s.add('notepad.exe', 'prvy.txt'); k.start(); await wait(1000); s.add('notepad.exe', 'druhy.txt'); await wait(60_000); s.add('NordPass.exe', 'x'); await wait(1000);
    expect(k.history(10).map(h => h.text)).toEqual(['Poznámkový blok, „prvy.txt“', 'Poznámkový blok, „druhy.txt“', 'súkromné okno']);
    expect(k.summary()).toBe(PRIVATE);
    s.add('notepad.exe', 'treti.txt'); await wait(1000); expect(k.summary()).not.toMatch(/prvy|druhy/);
    await wait(120_000); expect(k.history(1).map(h => h.text)).toEqual(['Poznámkový blok, „treti.txt“']);
    await wait(600_000); expect(k.history(999).map(h => h.text)).toEqual(['Poznámkový blok, „treti.txt“']);
    expect(k.history(0)).toEqual([]); expect(k.history(NaN)).toEqual([]);
  });
});

describe('cost', () => {
  test('nothing happens, nothing is read', async () => { chrome('Papriky', 'https://a.example.sk/x'); k.start(); await wait(15_000); const n = { l: s.calls.look.length, p: s.calls.probe.length, w: s.calls.windows }; await wait(60_000); expect(s.calls.look.length).toBe(n.l); expect(s.calls.probe.length).toBe(n.p); expect(s.calls.windows - n.w).toBeLessThanOrEqual(21); });
  test('constant input and a title that changes all the time: a read at most every 5 s', async () => {
    const id = chrome('A', 'https://a.example.sk/x'); k.start(); for (let i = 0; i < 240; i++) { s.input({ x: i, y: 5 }); s.set(id, { title: `(${i}) A - Google Chrome` }); await wait(250); }
    expect(s.calls.look.length).toBeLessThanOrEqual(13); expect(k.summary()).toContain('A“');
  });
  test('the summary comes from memory', async () => {
    s.add('notepad.exe', 'x'.repeat(100_000)); k.start(); await wait(300); s.win.windows = s.win.foreground = () => { throw new Error('asked Windows'); };
    const t = process.hrtime.bigint(); for (let i = 0; i < 100; i++) k.summary(); expect(Number(process.hrtime.bigint() - t) / 1e6 / 100).toBeLessThan(5);
  });
});

test.each(situations)('$says', async x => {
  s.up = !x.engineOff; const id = s.add(x.app, x.title, x.tree); if (x.probe) s.probes.set(id, x.probe);
  k.start(); await wait(1000); if (x.chatInFront) { s.add('Orca.exe', 'chat'); await wait(1000); }
  const t = k.summary(), c = k.current()!;
  expect(t).toContain(x.allows); for (const n of x.never ?? []) expect(t).not.toContain(n);
  const from = c.private ? 'nothing' : c.selection ? 'selection' : c.pointer?.name ? 'pointer' : t.includes('treba obrázok') && x.from === 'image' ? 'image' : 'window';
  expect(from).toBe(x.from);
});
