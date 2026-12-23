import { afterEach, describe, expect, test } from 'vitest';
import { EngineError, type ActResult } from '../../src/contract.ts';
import { TOOLS, toolList } from '../../src/service/tools.ts';
import { notepad, picture, rig, tick, webPage } from './rig.ts';

let open: ReturnType<typeof rig>[] = [];
const up = async (o?: Parameters<typeof rig>[0]) => { const r = rig(o); open.push(r); await r.service.start(); return r; };
afterEach(async () => { for (const r of open) await r.service.stop(); open = []; });

test('nine tools in at most 11,000 characters, all with a plain object schema', () => {
  expect(toolList.map(t => t.name)).toEqual(['context', 'look', 'act', 'script', 'page', 'open', 'use_mouse', 'point', 'wait_user']);
  expect(JSON.stringify(toolList).length).toBeLessThanOrEqual(11_000);
  for (const t of toolList) expect(t.inputSchema.type).toBe('object');
});
test('every tool that acts tells the model to ask before what cannot be undone', () => {
  for (const n of ['act', 'script', 'page', 'use_mouse']) expect(TOOLS.find(t => t.name === n)!.description).toMatch(/Ask the user before sending, deleting, paying/);
});

describe('context', () => {
  test('lists windows with ids and marks the one in use', async () => {
    const r = await up({ windows: [{ windowId: 1, app: 'notepad.exe', title: 'Zoznam.txt - Notepad', tree: notepad }, { windowId: 2, app: 'chrome.exe', title: 'Obchod - Google Chrome', tree: webPage('Obchod', 'https://obchod.example/a?t=1') }] });
    const { text } = await r.call('context');
    expect(text).toContain('Obrazovka: Poznámkový blok, „Zoznam.txt“');
    expect(text).toMatch(/1: Poznámkový blok „Zoznam\.txt“.*s týmto oknom používateľ pracuje/);
    expect(text).toContain('2: Chrome „Obchod“');
    expect(text).not.toContain('Posledných');
    expect((await r.call('context', { minutes: 5 })).text).toMatch(/Posledných 5 min:\n\d\d:\d\d Poznámkový blok/);
  });
  test('the window behind the chat with Claude is the one that counts', async () => {
    const r = await up({ windows: [{ windowId: 1, app: 'Orca.exe', title: 'Orca' }, { windowId: 2, app: 'notepad.exe', title: 'Zoznam.txt - Notepad', tree: notepad }] });
    expect((await r.call('look')).text).toContain('Okno 2:');
  });
});

describe('look', () => {
  test('text by default, without an image', async () => {
    const r = await up(), a = await r.call('look');
    expect(a.text).toContain('Okno 1: Poznámkový blok „Zoznam.txt“');
    expect(a.text).toContain('[3] Button "Uložiť"');
    expect(a.images).toBe(0);
  });
  test('query ignores case and accents and shows where the row sits', async () => {
    const r = await up(), a = await r.call('look', { query: 'ulozit' });
    expect(a.text).toContain('Button "Uložiť"'); expect(a.text).toContain('- Window'); expect(a.text).not.toContain('CheckBox');
    expect((await r.call('look', { query: 'nic take' })).text).toContain('Nič neobsahuje');
  });
  test('changes are counted from what this session saw, even when somebody else has read the window since', async () => {
    const r = await up();
    await r.call('look');
    r.set(1, { tree: notepad.replace('"Riadok 1"', '"Riadok 2"').replace('[3]', '[7]') });
    await r.call('look', {}, r.other);
    const { text } = await r.call('look', { mode: 'changes' });
    expect(text).toContain('+ Text "Riadok 2"'); expect(text).toContain('- Text "Riadok 1"'); expect(text).not.toContain('Uložiť');
    expect((await r.call('look', { mode: 'changes' })).text).toContain('nič nezmenilo');
  });
  test('adds an image and says why when the program shows too little text', async () => {
    const r = await up({ windows: [{ windowId: 1, app: 'blender.exe', title: 'Blender', tree: '- Window "Blender"\n  - [1] Button "Close"' }] }), a = await r.call('look');
    expect(a.images).toBe(1); expect(a.text).toContain('len 0 prvkov');
  });
  test('a crop needs an image first and keeps its positions', async () => {
    const r = await up();
    const early = await r.call('look', { mode: 'crop', crop: { x: 1, y: 1, width: 10, height: 10 } });
    expect(early.isError).toBe(true); expect(early.text).toContain('mode=image');
    await r.call('look', { mode: 'image' });
    const a = await r.call('look', { mode: 'crop', crop: { x: 100, y: 50, width: 100, height: 75 } });
    expect(a.images).toBe(1); expect(a.text).toContain('x 100 až 200, y 50 až 125');
    expect(r.engine.calls.at(-1)).toMatchObject({ method: 'look' });
  });
  test('a browser image without a known page area is refused', async () => {
    const r = await up({ windows: [{ windowId: 1, app: 'chrome.exe', title: 'Obchod - Google Chrome', tree: webPage('Obchod', 'https://obchod.example/') }] });
    expect((await r.call('look', { mode: 'image' })).images).toBe(1);
    const look = r.engine.onLook!;
    r.engine.onLook = async (id, q) => { const a = await look(id, q); delete a.pageOnly; return a; };
    const a = await r.call('look', { mode: 'image' });
    expect(a.images).toBe(0); expect(a.isError).toBe(true);
  });
});

test('an image of a covered window that is not drawn now says so, the whole one and a crop', async () => {
  const r = await up(), tree = 'note: the window is covered', w = (await r.engine.windows())[0]!;
  const covered = (note: boolean) => { r.engine.onLook = (_id, q) => q.mode === 'tree' || q.mode === 'changes' ? { window: w, tree: notepad } : { window: w, image: { png: picture(400, 300), width: 400, height: 300, origin: { x: 0, y: 0 }, scale: 1 }, ...(note ? { tree } : {}) }; };
  covered(false);
  expect((await r.call('look', { mode: 'image' })).text).not.toContain('nekreslí');
  covered(true);
  for (const q of [{ mode: 'image' }, { mode: 'crop', crop: { x: 0, y: 0, width: 50, height: 50 } }]) expect(await r.call('look', q)).toMatchObject({ images: 1, text: expect.stringContaining('tento program vtedy nekreslí') });
});

describe('act', () => {
  const result = (p: Partial<ActResult>): ActResult => ({ outcome: 'verified', steps: [{ index: 0, outcome: 'verified' }], needsForeground: false, changes: '', ...p });
  test('sends the whole batch in one engine call and says what was seen', async () => {
    const r = await up();
    r.engine.onAct = () => result({ steps: [{ index: 0, outcome: 'unverified', note: 'sent' }, { index: 1, outcome: 'verified' }], changes: '+ Text "Uložené"' });
    const { text } = await r.call('act', { steps: [{ do: 'set', on: { name: 'Text' }, value: 'chlieb' }, { do: 'click', on: { name: 'Uložiť' }, expect: { text: 'Uložené' } }] });
    expect(r.engine.calls.filter(c => c.method === 'act').map(c => c.args[1])).toEqual([[{ do: 'set', on: { name: 'Text' }, value: 'chlieb' }, { do: 'click', on: { name: 'Uložiť' }, expect: { text: 'Uložené' } }]]);
    expect(text).toContain('2. klik „Uložiť“: overené, je vidieť „Uložené“'); expect(text).toContain('+ Text "Uložené"');
  });
  test('a check at the end proves the series, a check in the middle or a step that failed does not', async () => {
    const r = await up(), steps = [{ do: 'click', on: { name: 'Uložiť' } }, { do: 'click', on: { name: 'Uložiť' }, expect: { text: 'Hotovo' } }];
    const after = async (outcomes: ('verified' | 'unverified' | 'refused')[], s: object[] = steps) => {
      r.engine.onAct = () => result({ outcome: 'unverified', steps: outcomes.map((outcome, index) => ({ index, outcome })) });
      return (await r.call('act', { steps: s })).text;
    };
    const good = await after(['unverified', 'verified']);
    expect(good).toContain('Výsledok: overené na konci, odoslané kroky: 2 z 2'); expect(good).toContain('1. klik „Uložiť“: neoverené'); expect(good).not.toContain('Účinok nebolo');
    expect(await after(['verified', 'unverified'])).toContain('Výsledok: neoverené');
    expect(await after(['verified'])).toContain('Výsledok: neoverené'); // stopped before the end
    expect(await after(['refused', 'verified'])).toContain('Výsledok: neoverené');
    expect(await after(['unverified', 'verified'], [steps[0]!, steps[0]!])).toContain('Výsledok: neoverené'); // nobody asked for a check
  });
  test('never claims an unseen effect and points to the next step', async () => {
    const r = await up();
    r.engine.onAct = () => result({ outcome: 'unverified', steps: [{ index: 0, outcome: 'unverified' }] });
    const a = await r.call('act', { steps: [{ do: 'click', on: { name: 'Uložiť' } }] });
    expect(a.text).toContain('Výsledok: neoverené'); expect(a.text).toContain('neopakuj krok naslepo'); expect(a.text).not.toMatch(/[^e]overené/);
    r.engine.onAct = () => result({ steps: [{ index: 0, outcome: 'verified', note: 'the window closed' }] });
    expect((await r.call('act', { steps: [{ do: 'click', on: { name: 'Zavrieť' } }] })).text).toContain('overené, okno sa zavrelo');
    r.engine.onAct = () => result({ outcome: 'refused', needsForeground: true, reason: 'background_unavailable', steps: [{ index: 0, outcome: 'refused' }] });
    expect((await r.call('act', { steps: [{ do: 'click', on: { name: 'Uložiť' } }, { do: 'key', keys: ['enter'] }] })).text).toMatch(/odoslané kroky: 0 z 2[\s\S]*use_mouse/);
  });
  test('positions are translated to the image the engine counts from', async () => {
    const r = await up();
    await r.call('look', { mode: 'image' });
    const look = r.engine.onLook!;
    r.engine.onLook = (id, q) => (q.mode === 'image' ? { window: r.win.windows()[0]!, image: { png: picture(800, 600), width: 800, height: 600, origin: { x: 100, y: 50 }, scale: 1 } } : look(id, q));
    await r.call('look', { mode: 'image' }, r.other); // another session took a larger one in between
    await r.call('act', { steps: [{ do: 'click', on: { x: 10, y: 20 } }] });
    expect(r.engine.calls.findLast(c => c.method === 'act')!.args[1]).toEqual([{ do: 'click', on: { xImg: 20, yImg: 40 } }]);
  });
  test.each(['WindowsTerminal.exe', 'Orca.exe'])('does not type into a terminal (%s), but reads it', async app => {
    const r = await up({ windows: [{ windowId: 1, app, title: 'PowerShell', tree: notepad }] });
    expect((await r.call('act', { steps: [{ do: 'type', text: 'del x' }] })).text).toContain('terminál');
    expect((await r.call('script', { code: 'return 1' })).isError).toBe(true);
    expect(r.engine.calls.some(c => c.method === 'act' || c.method === 'script')).toBe(false);
    expect((await r.call('look')).isError).toBeUndefined();
  });
  test('a missing part of a step sends nothing', async () => {
    const r = await up(), a = await r.call('act', { steps: [{ do: 'click' }] });
    expect(a.text).toContain('Krok 1 (click): chýba on'); expect(r.engine.calls.some(c => c.method === 'act')).toBe(false);
  });
});

test('script returns the value and tells a failure plainly', async () => {
  const r = await up();
  r.engine.onScript = () => ({ ok: true, value: '{"n":3}' });
  expect((await r.call('script', { code: 'return {n:3}' })).text).toContain('{"n":3}');
  r.engine.onScript = () => ({ ok: false, value: '', reason: 'not_found' });
  const a = await r.call('script', { code: 'x' });
  expect(a.isError).toBe(true); expect(a.text).toContain('mohli vykonať');
});
test('page works only in a browser, only on the web, and checks its input', async () => {
  const r = await up({ windows: [{ windowId: 1, app: 'chrome.exe', title: 'Obchod - Google Chrome', tree: webPage('Obchod', 'https://obchod.example/') }, { windowId: 2, app: 'notepad.exe', title: 'a', tree: notepad }] });
  r.engine.onPage = () => ({ ok: true, text: 'Košík: 3 kusy', urls: ['https://obchod.example/kosik'] });
  expect((await r.call('page', { op: 'read' })).text).toContain('Košík: 3 kusy');
  expect((await r.call('page', { op: 'read', window: 2 })).text).toContain('nie je prehliadač');
  expect((await r.call('page', { op: 'goto', url: 'file:///C:/x' })).text).toContain('http');
  expect((await r.call('page', { op: 'goto', url: 'https://moja.tatrabanka.sk/' })).text).toContain('súkromné');
  expect((await r.call('page', { op: 'click' })).text).toContain('selector');
  await r.call('page', { op: 'goto', url: 'localhost:5173/x' });
  expect(r.engine.calls.filter(c => c.method === 'page').map(c => (c.args[1] as { url?: string }).url)).toEqual([undefined, 'http://localhost:5173/x']);
});
test('open refuses everything that would run a command', async () => {
  const r = await up();
  for (const a of [{ app: 'cmd' }, { app: 'C:\\Windows\\System32\\cmd.exe' }, { app: 'notepad & del x' }, { app: 'powershell -c x' }, { path: 'C:\\x\\run.BAT' }, { path: 'C:\\x\\a.ps1 ' }, { path: '\\\\zly\\share\\a.pdf' }, { path: 'C:\\x\\a.txt:b.exe' }, { url: 'ms-settings:' }, { url: 'file:///C:/a' }, { app: 'NordPass' }, { app: 'a', url: 'b.sk' }, {}]) {
    expect((await r.call('open', a)).isError, JSON.stringify(a)).toBe(true);
  }
  expect(r.engine.calls.some(c => c.method === 'open')).toBe(false);
  r.engine.onOpen = () => { const w = r.win.addWindow({ app: 'calc.exe', title: 'Kalkulačka', windowId: 9 }); r.engine.list.push({ ...w }); return w; };
  expect((await r.call('open', { app: 'calc' })).text).toMatch(/Overené: nové okno[\s\S]*Okno 9/);
  r.engine.onOpen = () => null;
  expect((await r.call('open', { path: 'C:\\Users\\a\\Môj plán.pdf' })).text).toContain('Neoverené');
});
test('open gives the foreground back when the new window takes it, unless he used the computer meanwhile', async () => {
  const r = await up();
  let id = 20, fight = false;
  r.engine.onOpen = () => { const w = r.win.addWindow({ app: 'x.exe', title: `Nové ${++id}`, windowId: id }); r.engine.list.push({ ...w }); if (id > 21) setTimeout(() => { r.win.fg = w.windowId; if (fight) r.win.userInput(); }, 150); return w; };
  const mine = r.win.foreground();
  expect(mine).not.toBeNull();
  expect((await r.call('open', { app: 'a' })).text).toContain('Popredie zostalo používateľovi');
  expect((await r.call('open', { app: 'a' })).text).toContain('hneď vrátila');
  expect(r.win.foreground()).toBe(mine);
  fight = true;
  expect((await r.call('open', { app: 'a' })).text).toContain('je teraz v popredí');
  expect(r.win.foreground()).toBe(23);
});
test('open by a name that is not exact offers similar ones, never a private one, and never sends the reader to the mouse', async () => {
  const r = await up();
  let names: string[] = ['Fusion Help', 'NordPass', 'Autodesk Fusion'];
  r.engine.onOpen = () => { throw Object.assign(new EngineError('unsupported', 'x'), { names }); };
  let a = await r.call('open', { app: 'fusion' });
  expect(a.isError).toBe(true);
  expect(a.text).toContain('„Fusion Help“, „Autodesk Fusion“'); expect(a.text).not.toContain('NordPass');
  names = ['NordPass'];
  a = await r.call('open', { app: 'nord' });
  expect(a.text).toContain('ani podobným'); expect(a.text).not.toContain('NordPass');
  r.engine.onOpen = () => { throw new EngineError('unsupported', 'this file was downloaded'); };
  a = await r.call('open', { app: 'a' });
  expect(a.text).toContain('downloaded'); expect(a.text).not.toContain('use_mouse');
});

describe('use_mouse', () => {
  test('needs an image first', async () => {
    const r = await up(), a = await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 1, y: 1 } }] });
    expect(a.text).toContain('mode=image'); expect(r.win.log.some(e => e.op === 'button')).toBe(false);
  });
  test('compares the picture before and after', async () => {
    const r = await up(), drag = { steps: [{ do: 'drag', at: { x: 100, y: 100 }, to: [{ x: 150, y: 100 }], button: 'middle', hold: ['shift'] }] };
    await r.call('look', { mode: 'image' });
    r.pictures.push(picture(400, 300), picture(400, 300), picture(400, 300, { x: 0, y: 0, width: 200, height: 300 }));
    const a = await r.call('use_mouse', drag);
    expect(a.text).toContain('Výsledok: overené'); expect(a.text).toContain('na 50 % plochy'); expect(a.images).toBe(1);
    expect(r.win.log.filter(e => e.op === 'button')).toMatchObject([{ button: 'middle', down: true, pos: { x: 300, y: 250 } }, { button: 'middle', down: false, pos: { x: 400, y: 250 } }]);
    expect(r.win.held).toEqual([]);
    const b = await r.call('use_mouse', drag);
    expect(b.text).toContain('Výsledok: neoverené'); expect(b.text).toContain('nezmenil');
  });
  test('what moves by itself is no proof', async () => {
    const r = await up(), spin = (x: number) => picture(400, 300, { x, y: 40, width: 60, height: 60 });
    await r.call('look', { mode: 'image' });
    r.pictures.push(spin(40), spin(48), spin(40));
    const a = await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 300, y: 200 } }] });
    expect(a.text).toContain('Výsledok: neoverené'); expect(a.text).toContain('hýbe sama');
  });
  test('an expected text decides over the picture', async () => {
    const r = await up();
    await r.call('look', { mode: 'image' });
    const usual = r.engine.onLook!; r.engine.onLook = async (id, q) => { const l = await usual(id, q); return q.mode === 'tree' && r.win.log.some(e => e.op === 'button') ? { ...l, tree: `${l.tree}\n  - Text "Uložené o 10:15"` } : l; };
    expect((await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 1, y: 1 } }], expect: { text: 'uložené o' } })).text).toContain('Výsledok: overené');
    expect((await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 1, y: 1 } }], expect: { text: 'Hotovo' } })).text).toContain('Výsledok: neoverené');
  });
  test('the user takes over: released, told, and no picture claims success', async () => {
    const r = await up();
    await r.call('look', { mode: 'image' });
    const p = r.call('use_mouse', { steps: [{ do: 'click', at: { x: 5, y: 5 } }, { do: 'drag', at: { x: 1, y: 1 }, to: [{ x: 390, y: 290 }] }] });
    while (!r.win.held.includes('mouse-left') || r.win.log.filter(e => e.op === 'button').length < 3) await tick(2);
    r.win.userInput('mouse', { x: 7, y: 7 });
    const a = await p;
    expect(a.text).toContain('interrupted'); expect(a.text).toContain('1 z 2'); expect(a.isError).toBe(true); expect(r.win.held).toEqual([]);
  });
  test('a cancelled call lets go of the mouse', async () => {
    const r = await up(), stop = new AbortController();
    await r.call('look', { mode: 'image' });
    const p = r.call('use_mouse', { steps: [{ do: 'drag', at: { x: 1, y: 1 }, to: [{ x: 390, y: 290 }] }] }, r.session, stop.signal);
    while (!r.win.held.length) await tick(2);
    stop.abort();
    await p;
    expect(r.win.held).toEqual([]);
  });
  test('busy user', async () => {
    const r = await up();
    await r.call('look', { mode: 'image' });
    r.win.msSinceUserInput = () => -1;
    expect((await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 1, y: 1 } }] })).text).toContain('user_busy');
  });
  test('asks only when the tray option is on', async () => {
    const r = await up(), click = { steps: [{ do: 'click', at: { x: 1, y: 1 } }] };
    await r.call('look', { mode: 'image' });
    await r.call('use_mouse', click);
    expect(r.screen.log.some(l => typeof l === 'object')).toBe(false);
    r.settings.update({ askBeforeMouse: true }); r.screen.answer = 'Nie';
    const before = r.win.log.length, a = await r.call('use_mouse', click);
    expect(a.text).toContain('nedovolil'); expect(r.win.log.slice(before).some(e => e.op === 'button')).toBe(false);
  });
  test('a window that moved is hit in the right place, a resized one is refused', async () => {
    const r = await up();
    await r.call('look', { mode: 'image' });
    r.set(1, { bounds: { x: 200, y: 50, width: 800, height: 600 } });
    await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 10, y: 10 } }] });
    expect(r.win.log.find(e => e.op === 'button')).toMatchObject({ pos: { x: 220, y: 70 } });
    r.set(1, { bounds: { x: 200, y: 50, width: 700, height: 600 } });
    expect((await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 10, y: 10 } }] })).text).toContain('zmenilo veľkosť');
  });
});

test('point says when the text cannot be heard', async () => {
  let prepared = 0; const r = await up();
  Object.assign(r.screen, { prepare: () => { prepared++; }, voice: async () => ({ ok: false, reason: 'Slovenský hlas nie je nainštalovaný.' }) });
  await r.call('look', { mode: 'image' }); expect(prepared).toBe(1);
  expect((await r.call('point', { shape: 'circle', at: { x: 5, y: 5 }, text: 'Tu', speak: true })).text).toContain('Slovenský hlas nie je');
  expect((await r.call('point', { shape: 'circle', at: { x: 5, y: 5 }, text: 'Tu' })).text).not.toContain('hlas');
});
test('point draws at the screen position and warns when the window is covered', async () => {
  const r = await up({ windows: [{ windowId: 1, app: 'notepad.exe', title: 'a', tree: notepad }, { windowId: 2, app: 'word.exe', title: 'b', tree: notepad }] });
  await r.call('look', { mode: 'image', window: 2 });
  const a = await r.call('point', { window: 2, shape: 'circle', at: { x: 10, y: 20, width: 30, height: 40 }, text: 'Toto hľadáme' });
  expect(r.screen.log.find(l => typeof l === 'object')).toEqual({ shape: 'circle', windowId: 2, at: { x: 120, y: 90, width: 60, height: 80 }, text: 'Toto hľadáme', color: expect.stringMatching(/^#[0-9a-f]{6}$/) });
  expect(a.text).toContain('zakrýva iné okno'); expect(a.text).toContain('ukáže, keď si ho otvorí');
  await r.call('point', { shape: 'clear' });
  expect(r.screen.log.at(-1)).toBe('clear');
});
test('each agent has its own colour and keeps the one it chose', async () => {
  const r = await up(), shown = () => (r.screen.log.findLast(l => typeof l === 'object') as { color: string }).color;
  await r.call('look', { mode: 'image' }); await r.call('look', { mode: 'image' }, r.other);
  const mark = { shape: 'circle', at: { x: 1, y: 1 } };
  await r.call('point', mark); const mine = shown();
  await r.call('point', { ...mark, color: '#AA00FF' }); expect(shown()).toBe('#aa00ff');
  expect((await r.call('point', { ...mark, color: 'red' })).text).toContain('#rrggbb'); expect(shown()).toBe('#aa00ff');
  await r.call('wait_user', { message: 'Vidíš to?' }); expect(shown()).toBe('#aa00ff');
  await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 1, y: 1 } }] }); expect(r.screen.colors).toEqual(['controlling #aa00ff']);
  r.service.end('s1');
  await r.call('point', mark, r.other); expect(shown()).not.toBe(mine); expect(shown()).toMatch(/^#/);
});
test('wait_user returns the answer, or what appeared in the window', async () => {
  const r = await up();
  r.screen.answer = 'Ďalej';
  expect((await r.call('wait_user', { message: 'Hotovo?' })).text).toContain('Používateľ zvolil: Ďalej');
  r.screen.answer = null;
  expect((await r.call('wait_user', { message: 'Hotovo?' })).text).toContain('neodpovedal');
  const p = r.call('wait_user', { until: { text: 'Hotovo' }, timeoutS: 5 });
  await tick(50); r.set(1, { tree: `${notepad}\n  - Text "Hotovo"` });
  expect((await p).text).toMatch(/Overené po \d s: v okne je vidieť „Hotovo“/);
});
test('engine errors become one sentence with a next step', async () => {
  const r = await up();
  for (const [code, words] of [['timeout', 'Over stav'], ['modal_open', 'dialóg'], ['window_gone', 'context'], ['unsupported', 'use_mouse'], ['failed', 'inú cestu']] as const) {
    r.engine.onLook = () => { throw new EngineError(code, 'detail'); };
    const a = await r.call('look');
    expect(a.isError).toBe(true); expect(a.text).toContain(words);
  }
});
