// What must hold when something breaks in the middle of a turn. From review A, findings 5, 10 and 11.
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ForegroundInput, Point } from '../../src/contract.ts';
import { createTurnManager } from '../../src/turns/index.ts';
import { FakeWin } from '../../src/win/fake.ts';
import { createInputMonitor } from '../../src/win/monitor.ts';
import { buttonCode, keyCode } from '../../src/win/inject.ts';
import { createPresser, othersHold } from '../../src/win/press.ts';
import { createShared, holdSlot, isHolding, releaseHeld, S, unholdSlot } from '../../src/win/shared.ts';

beforeEach(() => { vi.useFakeTimers(); vi.advanceTimersByTime(10_000); });
afterEach(() => { vi.useRealTimers(); });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** FakeWin with the real monitor and the real slots in place of its own. */
class HalfReal extends FakeWin {
  s = createShared();
  refuse = false;
  /** False: the hook thread cannot be started again. */
  revives = true;
  wakes = 0;
  monitor = createInputMonitor(this.s, {
    tick: () => performance.now() | 0, lastInputTick: () => 0, userHolds: () => false,
    wake: () => { this.wakes++; if (this.revives) Atomics.store(this.s, S.armed, 1); },
  });
  hookSeesUs = true;
  own() { if (this.hookSeesUs && Atomics.load(this.s, S.armed) === 1) Atomics.add(this.s, S.alive, 1); this.monitor.sent(1); }
  die() { this.revives = false; Atomics.store(this.s, S.armed, 0); }
  override onUserInput(cb: (k: 'mouse' | 'key') => void) { return this.monitor.subscribe(cb); }
  override msSinceUserInput() { return this.monitor.msSince(); }
  override mouseButton(_b: 'left' | 'middle' | 'right', down: boolean) { if (down) holdSlot(this.s, 7); else unholdSlot(this.s, 7); this.own(); }
  override releaseAll() { releaseHeld(this.s, () => !this.refuse); }
  override setCursor(p: Point) { super.setCursor(p); this.own(); }
}
const drag = (i: ForegroundInput) => i.drag([{ x: 0, y: 0 }, { x: 900, y: 0 }], { durationMs: 1200 });
const half = () => { const win = new HalfReal(); win.addWindow({ app: 'a.exe', title: 'A' }); return win; };

describe('the hook thread dies', () => {
  test('during a drag: everything is let go, the turn ends, and none starts until the hooks are back', async () => {
    const win = half(), turns = createTurnManager(win, { idleMs: 1 });
    const run = turns.run(101, drag);
    await pass(200);
    expect(isHolding(win.s)).toBe(true);
    win.die();
    await pass(50);
    expect(isHolding(win.s)).toBe(false);
    expect(await run).toEqual({ ok: false, reason: 'interrupted' });

    const job = vi.fn(async () => 1), next = turns.run(101, job);
    await pass(5000);
    expect(job).not.toHaveBeenCalled();
    win.revives = true; // asked again while waiting, not only once at the start
    await pass(2000);
    expect(await next).toEqual({ ok: true, value: 1 });
    expect(win.wakes).toBeLessThan(12);
  });
  test('while the job sends nothing: noticed as well', async () => {
    const win = half();
    const run = createTurnManager(win, { idleMs: 1 }).run(101, async () => { win.mouseButton('left', true); await new Promise(() => {}); });
    await pass(200);
    win.die();
    await pass(300);
    expect(isHolding(win.s)).toBe(false);
    expect(await run).toEqual({ ok: false, reason: 'interrupted' });
  });
  test('a hook that Windows dropped is not trusted by the next turn either', async () => {
    const win = half(), turns = createTurnManager(win, { idleMs: 1 });
    const run = turns.run(101, drag);
    await pass(100);
    win.hookSeesUs = win.revives = false;
    await pass(400);
    expect(await run).toEqual({ ok: false, reason: 'interrupted' });
    const job = vi.fn(async () => 1);
    void turns.run(101, job);
    await pass(3000);
    expect(job).not.toHaveBeenCalled();
  });
});

describe('Windows refuses a release', () => {
  test('locked during a drag: tried again until it works, also after the turn', async () => {
    const win = half();
    const run = createTurnManager(win, { idleMs: 0 }).run(101, drag);
    await pass(200);
    win.locked = win.refuse = true;
    await pass(400);
    expect(await run).toEqual({ ok: false, reason: 'locked' });
    await pass(5000);
    expect(isHolding(win.s)).toBe(true);
    win.locked = win.refuse = false;
    await pass(300);
    expect(isHolding(win.s)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
  test('a retry never lets go of keys pressed after the release worked', async () => {
    const s = createShared();
    let refuse = true;
    const send = () => !refuse;
    holdSlot(s, 1); releaseHeld(s, send);
    refuse = false; releaseHeld(s, send);
    holdSlot(s, 2);
    await pass(2000);
    expect(isHolding(s, 2)).toBe(true);
  });

  const presser = () => {
    const s = createShared(), down = new Set<number>(), t = { refuse: false, between: () => {} };
    const release = (c: number) => { if (t.refuse) return false; down.delete(c); return true; };
    const press = createPresser(s, {
      send: (c, d) => { if (t.refuse) throw new Error('refused'); if (d) { down.add(c); t.between(); } else down.delete(c); }, release,
    });
    return { s, down, t, press, release };
  };
  test('the ordinary end of a key press is not forgotten when it is refused', async () => {
    const x = presser();
    x.press(5, true);
    x.t.refuse = true;
    expect(() => x.press(5, false)).toThrow('refused');
    releaseHeld(x.s, x.release); // what every failed action does
    x.t.refuse = false;
    await pass(300);
    expect([...x.down]).toEqual([]);
  });
  test('nor the release of a key the user interrupted while it was going down', async () => {
    const x = presser();
    x.t.between = () => { unholdSlot(x.s, 5); x.t.refuse = true; }; // the hook thread let go first
    x.press(5, true);
    x.t.refuse = false;
    await pass(300);
    expect([...x.down]).toEqual([]);
  });
});

describe('another window under the point', () => {
  const scene = () => {
    const win = new FakeWin();
    win.addWindow({ app: 'mine.exe', title: 'mine' });
    const target = win.addWindow({ app: 'cad.exe', title: 'model', pid: 7 });
    win.pointer = { x: 11, y: 22 };
    const cover = (o: { app?: string; pid?: number } = {}) => {
      const w = win.addWindow({ app: o.app ?? 'video.exe', title: 'on top', pid: o.pid ?? 99, bounds: { x: 400, y: 0, width: 200, height: 200 } });
      win.onTop.push(w.windowId);
    };
    const run = async (job: (i: ForegroundInput) => Promise<void>) => {
      const r = createTurnManager(win).run(target.windowId, job);
      await pass(5000);
      return r;
    };
    const pressed = () => win.log.filter(e => e.op === 'button' || e.op === 'wheel' || e.op === 'key');
    return { win, cover, run, pressed };
  };
  const there = { x: 450, y: 50 }, free = { x: 100, y: 50 };
  const COVERED = { ok: false, reason: 'covered' };

  test.each<[string, (i: ForegroundInput) => Promise<void>]>([
    ['click', i => i.click(there, { modifiers: ['ctrl'] })],
    ['drag', i => i.drag([there, free], { modifiers: ['shift'] })],
    ['scroll', i => i.scroll(there, 3)],
  ])('%s presses nothing and gives the pointer back', async (_n, job) => {
    const x = scene(); x.cover();
    expect(await x.run(job)).toEqual(COVERED);
    expect(x.pressed()).toEqual([]);
    expect(x.win.pointer).toEqual({ x: 11, y: 22 });
    expect(x.win.fg).toBe(101);
  });
  test('a window of the same program is fine, and so is a drag that only ends over another one', async () => {
    const x = scene(); x.cover({ app: 'cad.exe', pid: 7 });
    expect((await x.run(i => i.click(there))).ok).toBe(true);
    const y = scene(); y.cover();
    expect((await y.run(i => i.drag([free, there]))).ok).toBe(true);
  });
  test('two Store apps share one process and still are two programs', async () => {
    const x = scene(); x.cover({ app: 'calculator.exe', pid: 7 });
    expect(await x.run(i => i.click(there))).toEqual(COVERED);
  });
  test('something that appears between two clicks or two notches stops the rest', async () => {
    const x = scene();
    const real = x.win.mouseButton.bind(x.win);
    x.win.mouseButton = (b, down) => { real(b, down); if (!down) x.cover(); };
    expect(await x.run(i => i.click(there, { count: 2 }))).toEqual(COVERED);
    expect(x.pressed().length).toBe(2);
    const y = scene();
    const wheel = y.win.wheel.bind(y.win);
    y.win.wheel = (p, n) => { wheel(p, n); if (y.pressed().length === 2) y.cover(); };
    expect(await y.run(i => i.scroll(there, 5))).toEqual(COVERED);
    expect(y.pressed().length).toBe(2);
  });
});

describe('a button or modifier is down that we did not press', () => {
  const scene = () => {
    const win = new FakeWin();
    win.addWindow({ app: 'mine.exe', title: 'mine' });
    const target = win.addWindow({ app: 'cad.exe', title: 'model' }).windowId;
    win.pointer = { x: 11, y: 22 };
    return { win, target, turns: createTurnManager(win), sent: () => win.log.filter(e => e.op !== 'releaseAll' && e.op !== 'foreground') };
  };
  const BUSY = { ok: false, reason: 'user_busy' };
  test('before the turn: waits, then gives up without touching anything', async () => {
    const x = scene(); x.win.userHolds = true;
    const r = x.turns.run(x.target, drag);
    await pass(20_100);
    expect(await r).toEqual(BUSY);
    expect(x.win.log.every(e => e.op === 'releaseAll')).toBe(true);
  });
  test('before the turn, let go in time: the turn runs', async () => {
    const x = scene(); x.win.userHolds = true;
    const r = x.turns.run(x.target, drag);
    await pass(5000); x.win.userHolds = false; await pass(5000);
    expect((await r).ok).toBe(true);
  });
  test('seen only once the target is in front: not even the pointer moves, the foreground goes back', async () => {
    const x = scene(), front = x.win.setForeground.bind(x.win);
    x.win.setForeground = id => { if (id === x.target) x.win.userHolds = true; return front(id); };
    const r = x.turns.run(x.target, drag);
    await pass(1000);
    expect(await r).toEqual(BUSY);
    expect(x.sent()).toEqual([]);
    expect(x.win.fg).toBe(101);
  });
  test.each<[string, (i: ForegroundInput) => Promise<void>, number]>([
    ['between two clicks', i => i.click({ x: 5, y: 5 }, { count: 2 }), 2], // down and up of the first one
    ['while we hold Shift, before the button goes down', i => i.click({ x: 5, y: 5 }, { modifiers: ['shift'] }), 1],
    ['between two notches', i => i.scroll({ x: 5, y: 5 }, 5), 1],
    ['between two pieces of text', i => i.type('a'.repeat(50)), 1],
  ])('%s: nothing more is sent, ours is let go, and only ours', async (_n, job, after) => {
    const x = scene(), counted = () => x.sent().filter(e => e.op !== 'move').length;
    for (const m of ['mouseButton', 'key', 'wheel', 'text'] as const) {
      const real = (x.win[m] as (...a: unknown[]) => void).bind(x.win);
      (x.win as unknown as Record<string, unknown>)[m] = (...a: unknown[]) => { real(...a); if (counted() === after) x.win.userHolds = true; };
    }
    const r = x.turns.run(x.target, job);
    await pass(3000);
    expect(await r).toEqual(BUSY);
    expect(counted()).toBe(after);
    expect(x.win.held).toEqual([]);
    expect(x.win.log.findLast(e => e.op === 'move')?.pos).not.toEqual({ x: 11, y: 22 }); // moving it back would drag with his button
  });
  test('only after the job: the work counts, the pointer stays', async () => {
    const x = scene();
    const r = x.turns.run(x.target, async i => { await i.click({ x: 5, y: 5 }); x.win.userHolds = true; return 7; });
    await pass(3000);
    expect(await r).toEqual({ ok: true, value: 7 });
    expect(x.win.pointer).toEqual({ x: 5, y: 5 });
    expect(x.win.fg).toBe(101);
  });
  test('what we hold ourselves is told apart from what is held besides', () => {
    const s = createShared(), down = new Set<number>(), held = () => othersHold(s, vk => down.has(vk));
    expect(held()).toBe(false);
    holdSlot(s, keyCode({ vk: 0xa0, scan: 0x2a, extended: false })); down.add(0xa0);
    holdSlot(s, buttonCode('middle')); down.add(4);
    expect(held()).toBe(false);
    for (const vk of [1, 2, 5, 6, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0x5b, 0x5c]) { down.add(vk); expect(held(), String(vk)).toBe(true); down.delete(vk); }
    unholdSlot(s, buttonCode('middle'));
    expect(held()).toBe(true);
  });
});

describe('a see-through window of another program that wakes up under the pointer', () => {
  const scene = (wakesAfter: number, on: 'move' | 'press') => {
    const win = new FakeWin();
    win.addWindow({ app: 'mine.exe', title: 'mine' });
    const target = win.addWindow({ app: 'cad.exe', title: 'model' }).windowId;
    const overlay = win.addWindow({ app: 'dictation.exe', title: 'overlay' }).windowId;
    const wake = () => { setTimeout(() => { win.onTop = [overlay]; }, wakesAfter); };
    const move = win.setCursor.bind(win), press = win.mouseButton.bind(win);
    win.setCursor = p => { move(p); if (on === 'move') wake(); };
    win.mouseButton = (b, down) => { press(b, down); if (down && on === 'press') wake(); };
    return { win, turns: createTurnManager(win), target, buttons: () => win.log.filter(e => e.op === 'button').length };
  };
  const COVERED = { ok: false, reason: 'covered' };
  test.each<[string, (i: ForegroundInput) => Promise<void>]>([['click', i => i.click({ x: 5, y: 5 })], ['drag', drag]])('%s: it wakes after the pointer came: nothing is pressed', async (_n, job) => {
    const x = scene(45, 'move'), r = x.turns.run(x.target, job);
    await pass(3000);
    expect(await r).toEqual(COVERED);
    expect(x.buttons()).toBe(0);
  });
  test.each<[string, (i: ForegroundInput) => Promise<void>]>([['click', i => i.click({ x: 5, y: 5 }, { count: 2 })], ['drag', drag]])('%s: it wakes with the press: let go, and never reported as done', async (_n, job) => {
    const x = scene(10, 'press'), r = x.turns.run(x.target, job);
    await pass(3000);
    expect(await r).toEqual(COVERED);
    expect(x.win.held).toEqual([]);
    expect(x.win.log.filter(e => e.op === 'button' && e.down).length).toBe(1);
  });
  test('scroll: it wakes after the only notch', async () => {
    const x = scene(0, 'press'), wheel = x.win.wheel.bind(x.win);
    x.win.wheel = (p, n) => { wheel(p, n); setTimeout(() => { x.win.onTop = [103]; }, 5); };
    const r = x.turns.run(x.target, i => i.scroll({ x: 5, y: 5 }, 1));
    await pass(3000);
    expect(await r).toEqual(COVERED);
  });
});
