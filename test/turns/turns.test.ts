import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ForegroundInput, TurnFailure } from '../../src/contract.ts';
import { createTurnManager } from '../../src/turns/index.ts';
import { FakeWin } from '../../src/win/fake.ts';

let win: FakeWin;
let target: number;
let previous: number;
beforeEach(() => {
  vi.useFakeTimers();
  vi.advanceTimersByTime(10_000);
  win = new FakeWin();
  previous = win.addWindow({ app: 'notepad.exe', title: 'mine' }).windowId;
  target = win.addWindow({ app: 'cad.exe', title: 'model' }).windowId;
  win.pointer = { x: 11, y: 22 };
});
afterEach(() => { vi.useRealTimers(); });

const sent = () => win.log.filter(e => e.op !== 'releaseAll' && e.op !== 'foreground');
const downs = () => win.log.flatMap(e => (e.op === 'button' ? [`${e.down ? '+' : '-'}mouse-${e.button}`] : e.op === 'key' ? [`${e.down ? '+' : '-'}${e.key}`] : []));
const shiftMiddle = (i: ForegroundInput) =>
  i.drag([{ x: 100, y: 100 }, { x: 500, y: 300 }], { button: 'middle', modifiers: ['shift'], durationMs: 1000 });

test('a turn on a quiet computer gives the value and puts pointer and foreground back', async () => {
  const turns = createTurnManager(win);
  const seen: boolean[] = [];
  turns.onChange(c => seen.push(c));
  const r = turns.run(target, async i => { await i.click({ x: 300, y: 200 }); return win.fg; });
  await vi.runAllTimersAsync();
  expect(await r).toEqual({ ok: true, value: target });
  expect(win.fg).toBe(previous);
  expect(win.pointer).toEqual({ x: 11, y: 22 });
  expect(seen).toEqual([true, false]);
  expect(win.held).toEqual([]);
  expect(win.listenerCount).toBe(0);
});

test('waits until the user has been quiet for 1.5 s', async () => {
  const turns = createTurnManager(win);
  win.userInput('key');
  let started = -1;
  const t0 = performance.now();
  const r = turns.run(target, async () => { started = performance.now() - t0; });
  await vi.advanceTimersByTimeAsync(1000);
  win.userInput('mouse');
  await vi.advanceTimersByTimeAsync(1450);
  expect(started).toBe(-1);
  expect(sent()).toEqual([]);
  expect(win.fg).toBe(previous);
  await vi.runAllTimersAsync();
  expect(started).toBeGreaterThanOrEqual(2500);
  expect(started).toBeLessThan(2700);
  expect((await r).ok).toBe(true);
});

test('gives up after 20 s with a user who never stops, without touching anything', async () => {
  const turns = createTurnManager(win);
  win.userInput('mouse');
  const typing = setInterval(() => win.userInput('key'), 400);
  const t0 = performance.now();
  let took = 0;
  const job = vi.fn(async () => 1);
  const r = turns.run(target, job).then(x => { took = performance.now() - t0; return x; });
  await vi.advanceTimersByTimeAsync(20_100);
  clearInterval(typing);
  expect(await r).toEqual({ ok: false, reason: 'user_busy' });
  expect(took).toBeLessThanOrEqual(20_050);
  expect(job).not.toHaveBeenCalled();
  expect(win.log.every(e => e.op === 'releaseAll')).toBe(true);
});

test('user grabs the mouse during a Shift + middle drag: everything is let go at once and stays let go', async () => {
  const turns = createTurnManager(win);
  let jobError: unknown;
  let took = -1;
  let grabbed = 0;
  const r = turns.run(target, i => shiftMiddle(i).catch(e => { jobError = e; throw e; }))
    .then(x => { took = performance.now() - grabbed; return x; });
  await vi.advanceTimersByTimeAsync(500);
  expect(win.held).toEqual(['shift', 'mouse-middle']);
  grabbed = performance.now();
  win.userInput('mouse', { x: 777, y: 555 });
  expect(win.held).toEqual([]);
  const count = sent().length;
  await vi.runAllTimersAsync();
  expect(await r).toEqual({ ok: false, reason: 'interrupted' });
  expect(took).toBeLessThan(200);
  expect(jobError).toBeInstanceOf(Error);
  expect(sent().length).toBe(count);
  expect(win.held).toEqual([]);
  expect(win.pointer).toEqual({ x: 777, y: 555 });
  expect(win.fg).toBe(target);
});

test('a job that ignores the abort cannot delay the release or send anything later', async () => {
  const turns = createTurnManager(win);
  let after: unknown;
  const r = turns.run(target, async i => {
    await i.click({ x: 1, y: 1 });
    await new Promise(done => setTimeout(done, 5000));
    await i.type('neskoro').catch(e => { after = e; });
  });
  await vi.advanceTimersByTimeAsync(1000);
  win.userInput('key');
  await vi.advanceTimersByTimeAsync(0);
  expect(await r).toEqual({ ok: false, reason: 'interrupted' });
  await vi.runAllTimersAsync();
  expect(after).toBeInstanceOf(Error);
  expect(win.typed).toBe('');
});

test('a job that swallows the interruption still counts as interrupted', async () => {
  const turns = createTurnManager(win);
  const r = turns.run(target, async i => { await shiftMiddle(i).catch(() => {}); return 'hotovo'; });
  await vi.advanceTimersByTimeAsync(300);
  win.userInput('mouse');
  await vi.runAllTimersAsync();
  expect(await r).toEqual({ ok: false, reason: 'interrupted' });
});

test('a job that throws rejects, with everything released and restored', async () => {
  const turns = createTurnManager(win);
  const r = turns.run(target, async () => { win.key('shift', true); throw new Error('boom'); });
  const check = expect(r).rejects.toThrow('boom');
  await vi.runAllTimersAsync();
  await check;
  expect(win.held).toEqual([]);
  expect(win.fg).toBe(previous);
  expect(win.pointer).toEqual({ x: 11, y: 22 });
});

test('panic stops the running turn, the queued ones and a waiting one', async () => {
  const turns = createTurnManager(win);
  const second = vi.fn(async () => 2);
  const a = turns.run(target, shiftMiddle);
  const b = turns.run(target, second);
  await vi.advanceTimersByTimeAsync(300);
  expect(win.held.length).toBe(2);
  turns.panic();
  expect(win.held).toEqual([]);
  await vi.runAllTimersAsync();
  expect(await a).toEqual({ ok: false, reason: 'interrupted' });
  expect(await b).toEqual({ ok: false, reason: 'interrupted' });
  expect(second).not.toHaveBeenCalled();

  win.userInput('key');
  const c = turns.run(target, second);
  await vi.advanceTimersByTimeAsync(300);
  turns.panic();
  await vi.advanceTimersByTimeAsync(100);
  expect(await c).toEqual({ ok: false, reason: 'interrupted' });

  const d = turns.run(target, second);
  await vi.runAllTimersAsync();
  expect(await d).toEqual({ ok: true, value: 2 });
});

test('two turns never overlap, also when the first one fails', async () => {
  const turns = createTurnManager(win);
  let active = 0;
  let most = 0;
  const job = async (i: ForegroundInput) => {
    most = Math.max(most, ++active);
    try { await i.click({ x: 5, y: 5 }); await i.type('ab'); if (most === 1 && active === 1) throw new Error('x'); } finally { active--; }
  };
  const all = Promise.allSettled([turns.run(target, job), turns.run(target, job), turns.run(target, job)]);
  await vi.runAllTimersAsync();
  await all;
  expect(most).toBe(1);
});

test.each<[string, TurnFailure, () => void]>([
  ['locked screen', 'locked', () => { win.locked = true; }],
  ['missing window', 'window_gone', () => { win.list = []; }],
  ['refused foreground', 'window_gone', () => { win.refuseForeground = true; }],
])('%s gives %s and sends nothing', async (_name, reason, arrange) => {
  arrange();
  const job = vi.fn(async () => 1);
  const r = createTurnManager(win).run(target, job);
  await vi.runAllTimersAsync();
  expect(await r).toEqual({ ok: false, reason });
  expect(job).not.toHaveBeenCalled();
  expect(sent()).toEqual([]);
});

test('blocked is asked before, while waiting and while controlling', async () => {
  let state: TurnFailure | null = 'game_running';
  const turns = createTurnManager(win, { blocked: () => state });
  const job = vi.fn(async () => 1);
  const a = turns.run(target, job);
  await vi.advanceTimersByTimeAsync(0);
  expect(await a).toEqual({ ok: false, reason: 'game_running' });
  expect(win.listenerCount).toBe(0);

  state = null;
  win.userInput('key');
  const b = turns.run(target, job);
  await vi.advanceTimersByTimeAsync(500);
  state = 'disabled';
  await vi.advanceTimersByTimeAsync(300);
  expect(await b).toEqual({ ok: false, reason: 'disabled' });
  expect(job).not.toHaveBeenCalled();

  state = null;
  win.userInput('key');
  const c = turns.run(target, shiftMiddle);
  await vi.advanceTimersByTimeAsync(2000);
  expect(win.held.length).toBe(2);
  state = 'game_running';
  await vi.runAllTimersAsync();
  expect(await c).toEqual({ ok: false, reason: 'game_running' });
  expect(win.held).toEqual([]);
});

test('input refused by a freshly locked screen is reported as locked', async () => {
  const r = createTurnManager(win).run(target, async () => { win.key('shift', true); win.locked = true; throw new Error('Windows refused the input'); });
  await vi.runAllTimersAsync();
  expect(await r).toEqual({ ok: false, reason: 'locked' });
  expect(win.held).toEqual([]);
});

test('stops when another program takes the foreground, but follows a dialog of the same program', async () => {
  const turns = createTurnManager(win);
  const pid = win.list.find(w => w.windowId === target)!.pid;
  const dialog = win.addWindow({ app: 'cad.exe', title: 'Save', pid }).windowId;
  const a = turns.run(target, async i => { win.fg = dialog; await i.type('ok'); });
  await vi.runAllTimersAsync();
  expect((await a).ok).toBe(true);
  expect(win.typed).toBe('ok');

  const b = turns.run(target, async i => { await i.type('x'); win.fg = previous; await i.type('heslo'); });
  await vi.runAllTimersAsync();
  expect(await b).toEqual({ ok: false, reason: 'interrupted' });
  expect(win.typed).toBe('okx');
  expect(win.fg).toBe(previous);
});

test('input after the end of the turn is refused', async () => {
  const turns = createTurnManager(win);
  let kept!: ForegroundInput;
  const r = turns.run(target, async i => { kept = i; });
  await vi.runAllTimersAsync();
  await r;
  await expect(kept.click({ x: 1, y: 1 })).rejects.toThrow();
  expect(win.held).toEqual([]);
});

const during = async (job: (i: ForegroundInput) => Promise<void>) => {
  const r = createTurnManager(win).run(target, job);
  await vi.runAllTimersAsync();
  expect(await r).toEqual({ ok: true, value: undefined });
  expect(win.held).toEqual([]);
};

test('keys presses modifiers first and releases in reverse', async () => {
  await during(i => i.keys(['s', 'Shift', 'Control']));
  expect(downs()).toEqual(['+shift', '+ctrl', '+s', '-s', '-ctrl', '-shift']);
});

test('an unknown key fails before anything is pressed', async () => {
  const r = createTurnManager(win).run(target, i => i.keys(['ctrl', 'nonsense']));
  const check = expect(r).rejects.toThrow('nonsense');
  await vi.runAllTimersAsync();
  await check;
  expect(downs()).toEqual([]);
});

test('type keeps every character whole and in order', async () => {
  const text = 'ľščťžýáíé€@{} 👍🏽\nkoniec';
  await during(i => i.type(text));
  expect(win.typed).toBe(text);
  for (const e of win.log) if (e.op === 'text') expect(e.text.isWellFormed()).toBe(true);
});

test('typing stops in the middle', async () => {
  const r = createTurnManager(win).run(target, i => i.type('a'.repeat(2000)));
  await vi.advanceTimersByTimeAsync(200);
  win.userInput('key');
  const n = win.typed.length;
  await vi.runAllTimersAsync();
  expect(await r).toEqual({ ok: false, reason: 'interrupted' });
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThan(2000);
  expect(win.typed.length).toBe(n);
});

test('click supports count, button and modifiers', async () => {
  await during(i => i.click({ x: 7, y: 8 }, { button: 'right', count: 2, modifiers: ['ctrl', 'alt'] }));
  expect(downs()).toEqual(['+ctrl', '+alt', '+mouse-right', '-mouse-right', '+mouse-right', '-mouse-right', '-alt', '-ctrl']);
  expect(win.log.filter(e => e.op === 'button').every(e => e.pos.x === 7 && e.pos.y === 8)).toBe(true);
});

test('drag goes through every corner in small steps, negative coordinates included', async () => {
  const path = [{ x: -400, y: -100 }, { x: 0, y: -100 }, { x: 0, y: 300 }];
  await during(i => i.drag(path, { durationMs: 800 }));
  const b = win.log.filter(e => e.op === 'button');
  expect(b.map(e => [e.down, e.pos])).toEqual([[true, path[0]], [false, path[2]]]);
  const moves = win.log.flatMap(e => (e.op === 'move' ? [e.pos] : [])).slice(0, -1);
  expect(moves.length).toBeGreaterThan(20);
  expect(moves).toContainEqual(path[1]);
  for (const m of moves) expect(m.y === -100 || m.x === 0).toBe(true);
  for (const m of moves) expect(Number.isInteger(m.x) && Number.isInteger(m.y)).toBe(true);
});

test('drag refuses a path without two points or with a broken number', async () => {
  for (const path of [[{ x: 1, y: 1 }], [{ x: 1, y: 1 }, { x: NaN, y: 2 }]]) {
    const r = createTurnManager(win).run(target, i => i.drag(path));
    const check = expect(r).rejects.toThrow();
    await vi.runAllTimersAsync();
    await check;
    expect(downs()).toEqual([]);
  }
});

test('scroll sends one notch at a time in the asked direction', async () => {
  await during(i => i.scroll({ x: 40, y: 50 }, -3));
  expect(win.log.flatMap(e => (e.op === 'wheel' ? [[e.pos, e.notches]] : []))).toEqual(Array(3).fill([{ x: 40, y: 50 }, -1]));
});
