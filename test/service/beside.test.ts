// Drawing and background work run beside the user's own work and beside other agents.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { rig, tick, webPage } from './rig.ts';

const steps = [{ do: 'click', on: { name: 'Uložiť' }, expect: { text: 'x' } }], mark = { shape: 'circle', at: { x: 5, y: 5 } };
let r: ReturnType<typeof rig>;
beforeEach(async () => { r = rig({ windows: [{ windowId: 1, app: 'chrome.exe', title: 'Obchod - Google Chrome', tree: webPage('Obchod', 'https://obchod.example/') }] }); await r.service.start(); });
afterEach(() => r.service.stop());

test('nothing but use_mouse waits for a quiet moment, takes the foreground or stops because the user works', async () => {
  r.win.msSinceUserInput = () => -1; // he never stops
  const busy = setInterval(() => r.win.userInput('mouse', { x: Math.random() * 100, y: 5 }), 1);
  r.engine.onAct = async () => { await tick(60); return { outcome: 'verified', steps: [{ index: 0, outcome: 'verified' }], needsForeground: false, changes: '' }; };
  const t = performance.now();
  for (const [name, args] of [['context', {}], ['look', {}], ['look', { mode: 'image' }], ['act', { steps }], ['page', { op: 'read' }], ['point', mark], ['open', { app: 'calc' }]] as const) {
    const a = await r.call(name, args);
    expect(a.isError, `${name}: ${a.text}`).toBeUndefined();
  }
  // Seven calls. open watches the foreground for 900 ms after it, whether he works or not; a wait for quiet would add to every call and end in user_busy.
  expect(performance.now() - t).toBeLessThan(2500);
  expect(r.win.log).toEqual([]); // no mouse, no key, no foreground, nothing released
  expect(r.win.listenerCount).toBe(0);
  expect((await r.call('use_mouse', { steps: [{ do: 'click', at: { x: 1, y: 1 } }] })).text).toContain('user_busy');
  clearInterval(busy);
});
test('a second agent draws and asks while the first one works', async () => {
  await r.call('look', { mode: 'image' }, r.other);
  let finish = () => {};
  r.engine.onAct = () => new Promise(done => { finish = () => done({ outcome: 'verified', steps: [{ index: 0, outcome: 'verified' }], needsForeground: false, changes: '' }); });
  const work = r.call('act', { steps });
  await vi.waitFor(() => expect(r.engine.calls.some(c => c.method === 'act')).toBe(true));
  expect((await r.call('point', mark, r.other)).text).toContain('Ukázané');
  r.screen.answer = 'Ďalej'; expect((await r.call('wait_user', { message: 'Vidíš?' }, r.other)).text).toContain('Ďalej');
  expect((await r.call('act', { steps }, r.other)).text).toContain('busy:');
  finish(); expect((await work).text).toContain('Výsledok: overené');
});
test('only the tray, the agent and Ctrl+Shift+X remove drawings', async () => {
  await r.call('look', { mode: 'image' }); await r.call('point', mark);
  const cleared = () => r.screen.log.filter(l => l === 'clear').length;
  r.win.userInput('mouse', { x: 9, y: 9 }); r.win.userInput('key'); await r.call('act', { steps }); r.service.end('s1');
  expect(cleared()).toBe(0);
  r.service.clearDrawings(); expect(cleared()).toBe(1);
  r.service.panic(); expect(cleared()).toBe(2);
  expect((await r.call('point', mark)).text).toContain('Ctrl+Shift+X'); // and nothing new appears until he allows it
});
test('questions of two agents wait for each other', async () => {
  const open: { message: string; answer: (a: string) => void }[] = [];
  r.screen.ask = message => new Promise(done => { open.push({ message, answer: done }); });
  const a = r.call('wait_user', { message: 'Prvá?' }), b = r.call('wait_user', { message: 'Druhá?' }, r.other);
  await tick(20); expect(open.map(o => o.message)).toEqual(['Prvá?']);
  open[0]!.answer('Ďalej'); expect((await a).text).toContain('Ďalej');
  await vi.waitFor(() => expect(open).toHaveLength(2)); open[1]!.answer('Nevidím to'); expect((await b).text).toContain('Nevidím to');
});
test('verified steps stay a success when the user changed the window meanwhile', async () => {
  r.engine.onAct = () => { r.set(1, { title: 'Iná stránka - Google Chrome', tree: webPage('Iná stránka', 'https://ine.example/') }); return { outcome: 'verified', steps: [{ index: 0, outcome: 'verified' }], reason: 'the user changed the window during the batch', needsForeground: false, changes: '+ Text "Nové"' }; };
  const a = await r.call('act', { steps });
  expect(a.isError).toBeUndefined(); expect(a.text).toContain('Výsledok: overené'); expect(a.text).toContain('the user changed the window');
});
