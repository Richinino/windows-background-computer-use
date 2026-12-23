import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Child, HelperOptions } from '../../src/locate/helper.ts';
import { boxes, createTextLocator } from '../../src/locate/index.ts';
import { FakeWin } from '../../src/win/fake.ts';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }); vi.advanceTimersByTime(60_000); });
afterEach(() => { vi.useRealTimers(); });
/** Streams answer in real event loop turns, timers only when told. */
const settle = async (ms = 0) => { for (let i = 0; i < 6; i++) await new Promise(r => setImmediate(r)); if (ms) { await vi.advanceTimersByTimeAsync(ms); await settle(); } };

/** The helper process, played by the test. */
class FakeChild extends EventEmitter implements Child {
  stdin = new PassThrough(); stdout = new PassThrough(); killed = 0; asked: string[][] = [];
  answer: (q: string[]) => string | null = () => 'found 12 10,20,30,40 -';
  constructor(ready = true) {
    super();
    this.stdin.on('data', d => {
      for (const line of String(d).split('\n').filter(Boolean)) {
        const q = line.split(' '); this.asked.push(q);
        const a = this.answer(q); if (a !== null) this.stdout.write(`${q[0]} ${a}\n`);
      }
    });
    if (ready) this.stdout.write('ready\r\n');
  }
  kill() { this.killed++; this.emit('exit', 1); }
}
const setup = (o: HelperOptions = {}, make: (n: number) => FakeChild = () => new FakeChild()) => {
  const win = new FakeWin(), children: FakeChild[] = [], logs: string[] = [];
  const id = win.addWindow({ app: 'cad.exe', title: 'x' }).windowId;
  const browser = win.addWindow({ app: 'msedge.exe', title: 'y' }).windowId;
  const locate = createTextLocator(win, { start: () => { const c = make(children.length); children.push(c); return c; }, log: l => logs.push(l), ...o });
  return { win, locate, children, logs, id, browser };
};
const BOX = [{ x: 10, y: 20, width: 30, height: 40 }];

test('boxes of an answer; anything broken is left out', () => {
  expect(boxes('-')).toEqual([]);
  expect(boxes('-1,2,3,4;5,6,7,8')).toEqual([{ x: -1, y: 2, width: 3, height: 4 }, { x: 5, y: 6, width: 7, height: 8 }]);
  expect(boxes('1,2,3;x,1,1,1;1,1,0,5;')).toEqual([]);
});

describe('what is asked', () => {
  test('the text travels as base64 on one line, whatever it contains', async () => {
    const x = setup(), text = '1 find 5 0\n"; Remove-Item $(calc) `ľšč 👍';
    expect(await x.locate.find(x.id, text)).toEqual(BOX);
    const q = x.children[0]!.asked;
    expect(q.length).toBe(1);
    expect(q[0]!.slice(1, 6)).toEqual(['find', String(x.id), '0', '-1', '1500']);
    expect(Buffer.from(q[0]![6]!, 'base64').toString('utf8')).toBe(text);
  });
  test('browsers are marked, nth is passed on', async () => {
    const x = setup();
    await x.locate.find(x.browser, 'a', 0);
    await x.locate.select(x.id, 'a', 3);
    expect(x.children[0]!.asked.map(q => q.slice(1, 5))).toEqual([['find', String(x.browser), '1', '0'], ['select', String(x.id), '0', '3']]);
  });
  test('nothing is started for a missing or minimised window, an empty or huge text, or a broken nth', async () => {
    const x = setup();
    const small = x.win.addWindow({ app: 'a.exe', title: 'm', bounds: { x: -32000, y: -32000, width: 160, height: 28 } }).windowId;
    for (const [w, t, n] of [[999, 'a'], [small, 'a'], [x.id, ' \n'], [x.id, 'a'.repeat(4001)], [x.id, 'a', -1], [x.id, 'a', 0.5]] as [number, string, number?][]) {
      expect(await x.locate.find(w, t, n)).toEqual([]);
      expect(await x.locate.select(w, t, n)).toBe('refused');
    }
    expect(x.children.length).toBe(0);
  });
  test('answers are matched to questions, in any order and in torn pieces', async () => {
    const x = setup({}, () => Object.assign(new FakeChild(), { answer: () => null }));
    const a = x.locate.find(x.id, 'a'), b = x.locate.find(x.id, 'b');
    await settle();
    const c = x.children[0]!, [qa, qb] = c.asked.map(q => q[0]);
    c.stdout.write(`${qb} found 5 1,1,`); await settle();
    c.stdout.write(`1,1 -\r\n${qa} none 5 - -\n`);
    expect(await a).toEqual([]);
    expect(await b).toEqual([{ x: 1, y: 1, width: 1, height: 1 }]);
  });
  test.each([['verified', 'verified'], ['unverified', 'unverified'], ['refused', 'refused'], ['nonsense', 'refused']])('select: %s', async (status, outcome) => {
    const x = setup({}, () => Object.assign(new FakeChild(), { answer: () => `${status} 5 - -` }));
    expect(await x.locate.select(x.id, 'a')).toBe(outcome);
  });
  test('the log tells what happened, never the text', async () => {
    const x = setup({}, () => Object.assign(new FakeChild(), { answer: () => 'none 5 - by_character' }));
    await x.locate.find(x.id, 'tajomstvo');
    expect(x.logs.join()).toContain('by_character');
    expect(x.logs.join()).not.toMatch(/tajomstvo|dGFqb21zdHZv/);
  });
});

describe('the helper process', () => {
  test('starts with the first question, is shared, and ends when idle', async () => {
    const x = setup({ idleMs: 1000 });
    expect(x.children.length).toBe(0);
    await Promise.all([x.locate.find(x.id, 'a'), x.locate.find(x.id, 'b')]);
    await settle(900);
    await x.locate.find(x.id, 'c');
    await settle(900);
    expect([x.children.length, x.children[0]!.killed]).toEqual([1, 0]);
    await settle(200);
    expect(x.children[0]!.killed).toBe(1);
    expect(await x.locate.find(x.id, 'd')).toEqual(BOX);
    expect(x.children.length).toBe(2);
  });
  test('a crash loses only the open question; the next one gets a new helper', async () => {
    const x = setup({}, n => Object.assign(new FakeChild(), n === 0 ? { answer: () => null } : {}));
    const find = x.locate.find(x.id, 'a'), select = x.locate.select(x.id, 'a');
    await settle();
    x.children[0]!.emit('exit', 1);
    expect([await find, await select]).toEqual([[], 'unverified']); // it may have been selected before the crash
    expect(await x.locate.find(x.id, 'a')).toEqual(BOX);
  });
  test('no answer in time: [] and unverified; three hanging searches replace the helper', async () => {
    const x = setup({}, n => Object.assign(new FakeChild(), n === 0 ? { answer: () => null } : {}));
    const a = x.locate.find(x.id, 'a'), b = x.locate.select(x.id, 'a');
    await settle(1800);
    expect([await a, await b]).toEqual([[], 'unverified']);
    expect(x.children[0]!.killed).toBe(0);
    const c = x.locate.find(x.id, 'a');
    await settle(1800); await c;
    expect(x.children[0]!.killed).toBe(1);
    expect(await x.locate.find(x.id, 'a')).toEqual(BOX);
  });
  test('late answers count as recovered', async () => {
    const x = setup({}, () => Object.assign(new FakeChild(), { answer: () => null }));
    for (let i = 0; i < 5; i++) {
      const r = x.locate.find(x.id, 'a');
      await settle(1800); expect(await r).toEqual([]);
      const c = x.children[0]!; c.stdout.write(`${c.asked.at(-1)![0]} found 1900 1,1,1,1 -\n`); await settle();
    }
    expect([x.children.length, x.children[0]!.killed]).toEqual([1, 0]);
  });
  test('one that cannot start is not tried again for 30 s, and nothing hangs', async () => {
    let broken = true;
    const x = setup({ startMs: 2000 }, () => new FakeChild(!broken));
    const first = x.locate.select(x.id, 'a');
    await settle(2100);
    expect(await first).toBe('refused'); // it was never asked
    expect(x.children[0]!.killed).toBe(1);
    broken = false;
    expect(await x.locate.find(x.id, 'a')).toEqual([]);
    expect(x.children.length).toBe(1);
    await settle(30_000);
    expect(await x.locate.find(x.id, 'a')).toEqual(BOX);

    const y = setup({ start: () => { throw new Error('ENOENT'); } });
    expect(await y.locate.find(y.id, 'a')).toEqual([]);
  });
  test('dispose ends it at once, also in the middle of a start or a search', async () => {
    const x = setup({}, n => n === 0 ? new FakeChild(false) : Object.assign(new FakeChild(), { answer: () => null }));
    const starting = x.locate.find(x.id, 'a');
    await settle(); x.locate.dispose();
    expect(await starting).toEqual([]);
    const searching = x.locate.find(x.id, 'a'); // no back-off: nothing had failed
    await settle(); x.locate.dispose();
    expect(await searching).toEqual([]);
    expect(x.children.map(c => c.killed)).toEqual([1, 1]);
    expect(vi.getTimerCount()).toBe(0);
  });
  test('does not pile up exit handlers', async () => {
    const before = process.listenerCount('exit'), x = setup();
    for (let i = 0; i < 20; i++) { await x.locate.find(x.id, 'a'); x.locate.dispose(); }
    expect(process.listenerCount('exit')).toBe(before);
  });
});
