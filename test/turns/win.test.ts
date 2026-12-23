import { describe, expect, test, vi } from 'vitest';
import { keyEvent, mouseEvent, OUR_MARK, textEvents, toAbsolute } from '../../src/win/inject.ts';
import { runHooks, type HookNative } from '../../src/win/hook-loop.ts';
import { createInputMonitor } from '../../src/win/monitor.ts';
import { createShared, holdSlot, isHolding, lastRealTick, releaseHeld, S, unholdSlot } from '../../src/win/shared.ts';
import { resolveKey } from '../../src/win/keys.ts';
import { createWinApi } from '../../src/win/index.ts';

describe('SendInput records', () => {
  test('have the 64-bit Windows layout and carry our mark', () => {
    const m = mouseEvent(0x8001, { dx: 70, dy: -5, data: -120 });
    expect(m.length).toBe(40);
    expect([m.readUInt32LE(0), m.readInt32LE(8), m.readInt32LE(12), m.readInt32LE(16), m.readUInt32LE(20), m.readUInt32LE(32)])
      .toEqual([0, 70, -5, -120, 0x8001, OUR_MARK]);
    const k = keyEvent({ vk: 0x2e, scan: 0x53, extended: true }, false);
    expect([k.length, k.readUInt32LE(0), k.readUInt16LE(8), k.readUInt16LE(10), k.readUInt32LE(12), k.readUInt32LE(24)])
      .toEqual([40, 1, 0x2e, 0x53, 0x1 | 0x2, OUR_MARK]);
  });

  test('text goes out as UTF-16 units, down and up, with Enter and Tab as real keys', () => {
    const text = 'ľščťžýáíé€@{}👍';
    const b = textEvents(text);
    let out = '';
    for (let i = 0; i < b.length; i += 80) {
      expect(b.readUInt16LE(i + 8)).toBe(0);
      expect(b.readUInt32LE(i + 12)).toBe(0x4);
      expect(b.readUInt32LE(i + 52)).toBe(0x6);
      expect(b.readUInt16LE(i + 50)).toBe(b.readUInt16LE(i + 10));
      out += String.fromCharCode(b.readUInt16LE(i + 10));
    }
    expect(out).toBe(text);
    const n = textEvents('\r\n\t');
    expect(n.length).toBe(4 * 40);
    expect([n.readUInt16LE(8), n.readUInt16LE(88)]).toEqual([0x0d, 0x09]);
  });

  test('absolute positions land on the exact pixel, also left of and above the main screen', () => {
    for (const v of [{ x: 0, y: 0, width: 2880, height: 1800 }, { x: -1920, y: -300, width: 4800, height: 2100 }, { x: -7680, y: 0, width: 11520, height: 2160 }]) {
      for (let i = 0; i <= 400; i++) {
        const p = { x: v.x + Math.floor(((v.width - 1) * i) / 400), y: v.y + Math.floor(((v.height - 1) * i) / 400) };
        const a = toAbsolute(p, v);
        expect(a.dx).toBeLessThanOrEqual(65535);
        expect({ x: v.x + Math.floor((a.dx * v.width) / 65536), y: v.y + Math.floor((a.dy * v.height) / 65536) }).toEqual(p);
      }
    }
  });
});

test('key names', () => {
  expect(resolveKey('Control')).toEqual({ vk: 0xa2, extended: false });
  expect(resolveKey('s')).toEqual({ vk: 0x53 });
  expect(resolveKey('F12')).toEqual({ vk: 0x7b });
  expect(resolveKey('Delete')).toEqual({ vk: 0x2e, extended: true });
  expect(resolveKey('/')).toEqual({ char: '/' });
  expect(() => resolveKey('F25')).toThrow();
});

describe('what we hold, shared by both threads', () => {
  test('is released once, newest first', () => {
    const s = createShared();
    holdSlot(s, 11); holdSlot(s, 22); holdSlot(s, 22);
    const ups: number[] = [];
    const send = (c: number) => { ups.push(c); return true; };
    releaseHeld(s, send); releaseHeld(s, send);
    expect(ups).toEqual([22, 11]);
    expect(unholdSlot(s, 11)).toBe(false);
  });
  test('stays on the list when Windows refuses the release', () => {
    const s = createShared();
    holdSlot(s, 11);
    releaseHeld(s, () => false);
    expect(isHolding(s, 11)).toBe(true);
  });
});

test('our own injected input does not look like the user', () => {
  expect(lastRealTick({ last: 5000, own: 1000, known: 400 })).toBe(5000);
  expect(lastRealTick({ last: 1010, own: 1000, known: 400 })).toBe(400);
  expect(lastRealTick({ last: 700, own: 0, known: 0 })).toBe(700);
  expect(lastRealTick({ last: -2147483000, own: 2147483000, known: 7 })).toBe(-2147483000); // tick counter wrapped
});

describe('hook loop', () => {
  /** Each entry runs inside one pump of the message loop, like Windows calling the hook. */
  const setup = (pumps: ((n: { mouse(injected: boolean): void; key(injected: boolean): void }) => void)[], over: Partial<HookNative> = {}) => {
    const s = createShared();
    Atomics.store(s, S.want, 1);
    let tick = 100;
    const calls: string[] = [];
    let cb!: (kind: 'mouse' | 'key', injected: boolean) => void;
    const native: HookNative = {
      install: f => { cb = f; calls.push('install'); return true; },
      uninstall: () => { calls.push('uninstall'); },
      pump: () => {
        tick += 10;
        const next = pumps.shift();
        if (next) next({ mouse: i => cb('mouse', i), key: i => cb('key', i) }); else Atomics.store(s, S.want, 0);
      },
      tick: () => tick, micros: () => tick * 1000, lastInputTick: () => 50, release: c => { calls.push(`up ${c}`); return true; }, ...over,
    };
    const notify = vi.fn();
    return { s, calls, notify, run: () => runHooks(native, s, notify) };
  };

  test('releases what we hold right after real input, before anyone else reacts', () => {
    const t = setup([n => n.mouse(false)]);
    holdSlot(t.s, 11); holdSlot(t.s, 22);
    t.run();
    expect(t.calls).toEqual(['install', 'up 22', 'up 11', 'uninstall']);
    expect(Atomics.load(t.s, S.mouse)).toBe(1);
    expect(t.notify).toHaveBeenCalledTimes(1);
  });
  test('keeps the time of the first real event until somebody clears it', () => {
    const t = setup([n => n.mouse(true), n => n.mouse(false), n => n.key(false)]);
    t.run();
    expect(Atomics.load(t.s, S.first)).toBe(120_000);
  });
  test('ignores injected input but remembers that the hook is alive', () => {
    const t = setup([n => { n.mouse(true); n.key(true); }]);
    holdSlot(t.s, 11);
    t.run();
    expect(t.calls).toEqual(['install', 'uninstall']);
    expect(t.notify).not.toHaveBeenCalled();
    expect(Atomics.load(t.s, S.alive)).toBe(2);
    expect(Atomics.load(t.s, S.last)).toBe(50);
  });
  test('a fast mouse sends one notification until the main thread has looked', () => {
    const t = setup([n => { for (let i = 0; i < 500; i++) n.mouse(false); }, n => n.key(false)]);
    t.run();
    expect(t.notify).toHaveBeenCalledTimes(1);
    expect(Atomics.load(t.s, S.mouse)).toBe(500);
    expect(Atomics.load(t.s, S.key)).toBe(1);
  });
  test('a late wake-up installs nothing', () => {
    const t = setup([]);
    Atomics.store(t.s, S.want, 0);
    t.run();
    expect(t.calls).toEqual([]);
  });
  test('says so when the hook cannot be installed', () => {
    const t = setup([], { install: () => false });
    t.run();
    expect(Atomics.load(t.s, S.armed)).toBe(0);
    expect(t.calls).toEqual([]);
  });
});

describe('input monitor', () => {
  const setup = () => {
    const s = createShared();
    let now = 100_000;
    let held = false;
    let last = 90_000;
    const m = createInputMonitor(s, { tick: () => now, lastInputTick: () => last, userHolds: () => held, wake: () => {} });
    return {
      s, m, arm: () => { Atomics.store(s, S.last, last); Atomics.store(s, S.armed, 1); },
      pass: (ms: number) => { now += ms; }, hold: (v: boolean) => { held = v; }, system: (t: number) => { last = t; },
      real: () => { Atomics.add(s, S.mouse, 1); Atomics.store(s, S.last, now); },
      ownSeen: () => { Atomics.add(s, S.alive, 1); },
    };
  };

  test('without listeners no hook is wanted and Windows is asked', () => {
    const t = setup();
    expect(t.m.msSince()).toBe(10_000);
    expect(Atomics.load(t.s, S.want)).toBe(0);
    const off = t.m.subscribe(() => {});
    expect(Atomics.load(t.s, S.want)).toBe(1);
    off(); off();
    expect(Atomics.load(t.s, S.want)).toBe(0);
  });
  test('nobody counts as quiet until the hook works', () => {
    const t = setup();
    t.m.subscribe(() => {});
    expect(t.m.msSince()).toBe(0);
    t.arm();
    expect(t.m.msSince()).toBe(10_000);
  });
  test('a button the user keeps pressed without moving is not quiet', () => {
    const t = setup();
    t.hold(true);
    expect(t.m.msSince()).toBe(0);
  });
  test('reading the time reports input that has not been delivered yet, once', () => {
    const t = setup();
    const cb = vi.fn();
    t.m.subscribe(cb);
    t.arm();
    t.real();
    expect(t.m.msSince()).toBe(0);
    t.m.drain();
    expect(cb.mock.calls).toEqual([['mouse']]);
  });
  test('old input is not reported to a new listener', () => {
    const t = setup();
    t.real();
    const cb = vi.fn();
    t.m.subscribe(cb);
    t.arm();
    t.m.drain();
    expect(cb).not.toHaveBeenCalled();
  });
  test('two turns in a row do not wait because of our own input', () => {
    const t = setup();
    const off = t.m.subscribe(() => {});
    t.arm();
    t.pass(5000);
    t.m.sent(1);
    off();
    t.system(105_000);
    t.pass(100);
    expect(t.m.msSince()).toBe(15_100);
  });
  test('a hook that Windows dropped counts as the user, so we let go', () => {
    const t = setup();
    const cb = vi.fn();
    t.m.subscribe(cb);
    t.arm();
    for (let i = 0; i < 50; i++) { t.m.sent(1); t.ownSeen(); t.pass(10); }
    expect(cb).not.toHaveBeenCalled();
    for (let i = 0; i < 30; i++) { t.m.sent(1); t.pass(10); }
    expect(cb).toHaveBeenCalled();
  });
});

test('the real layer can be imported anywhere but only created on Windows', () => {
  if (process.platform === 'win32') return;
  expect(() => createWinApi()).toThrow(/Windows/);
});
