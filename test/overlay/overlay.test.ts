import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Rect, WindowRef } from '../../src/contract.ts';
import { overlapArea, rectToDip } from '../../src/overlay/geometry.ts';
import { OverlayController } from '../../src/overlay/overlay.ts';
import { DEFAULT_COLOR } from '../../src/overlay/color.ts';
import { glyph } from '../../src/overlay/shapes.ts';
import { FakeStage, R, laptop, left } from './fakes.ts';

let stage: FakeStage, wins: WindowRef[], o: OverlayController;
const at = R(1000, 800, 400, 48);
/** Where the tip of the unflipped cursor picture is inside its window. */
const TIP = glyph({ x: 1, y: 1 }).tip;
const win = (id: number, bounds = R(200, 200, 2000, 1400), pid = 50 + id, z = id): WindowRef => ({ pid, windowId: id, title: 'Test', app: 'test.exe', bounds, z });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  stage = new FakeStage(); wins = [win(1)];
  o = new OverlayController(stage, { windows: () => wins, ownPid: 9 });
});
afterEach(() => { o.dispose(); expect(stage.live()).toHaveLength(0); expect(vi.getTimerCount()).toBe(0); vi.useRealTimers(); });
const run = async <T>(p: Promise<T>, ms = 3000): Promise<T> => { await vi.advanceTimersByTimeAsync(ms); return p; };

describe('point', () => {
  test('the cursor flies from the mouse, follows the underline and stays at its end', async () => {
    await run(o.point({ shape: 'underline', at, text: 'Tu je zadanie.' }));
    const [c] = stage.live('cursor'), [d] = stage.live('draw'), [t] = stage.live('caption');
    expect(c!.shown && d!.shown && t!.shown).toBe(true);
    expect(c!.boxes.length).toBeGreaterThan(20);
    expect(c!.boxes[0]!.x).toBeCloseTo(500 - TIP.x, 0);
    expect((c!.box.x + TIP.x) * 2).toBeCloseTo(1400, -1); // tip of the picture, in screen pixels
    expect(overlapArea(t!.box, rectToDip(at, laptop))).toBe(0);
    expect(d!.calls.find(x => x.fn === 'draw')!.arg.ms).toBeGreaterThan(0);
  });
  test('windows are never large', async () => {
    await run(o.point({ shape: 'box', at: R(0, 0, 2880, 1800), text: 'Celé okno' }));
    for (const s of stage.live()) expect(s.box.width * s.box.height).toBeLessThan(0.3 * 1440 * 900);
  });
  test('on a monitor left of the primary one with another scale', async () => {
    stage.screens = [laptop, left];
    await run(o.point({ shape: 'pointer', at: { x: -500, y: 300 } }));
    const c = stage.live('cursor')[0]!;
    expect(c.box.x + TIP.x).toBeCloseTo(-500, 0); expect(c.box.y + TIP.y).toBeCloseTo(300, 0);
  });
  test('without animations everything is there at once', async () => {
    stage.reduced = true;
    const p = o.point({ shape: 'underline', at, text: 'x' });
    await vi.advanceTimersByTimeAsync(1); await p;
    expect(stage.live('cursor')[0]!.boxes).toHaveLength(1);
    expect(stage.live('draw')[0]!.calls[0]!.arg.ms).toBe(0);
  });
  test('the next one replaces it, a kept one stays', async () => {
    await run(o.point({ shape: 'underline', at, text: 'a', keep: true }));
    await run(o.point({ shape: 'circle', at: R(1000, 1200, 60, 60), text: 'b' }));
    expect(stage.live('caption')).toHaveLength(2); expect(stage.live('cursor')).toHaveLength(1);
    await run(o.point({ shape: 'arrow', at: R(400, 400, 60, 60), text: 'c' }));
    expect(stage.live('caption').map(s => s.calls[0]!.arg.text)).toEqual(['a', 'c']);
    expect(stage.live('cursor')).toHaveLength(0);
  });
  test('several at the same time are drawn one after the other', async () => {
    const all = Promise.all(['a', 'b', 'c'].map((text, i) => o.point({ shape: 'box', at: R(300, 300 + i * 300, 100, 40), text, keep: true })));
    await run(all, 9000);
    expect(stage.live('caption')).toHaveLength(3);
  });
  test('ends by itself: after reading time, a kept one after 15 minutes', async () => {
    await run(o.point({ shape: 'underline', at, text: 'a' }), 1500); await vi.advanceTimersByTimeAsync(9000);
    expect(stage.live().length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(3000); expect(stage.live()).toHaveLength(0);
    await run(o.point({ shape: 'underline', at, text: 'a', keep: true })); await vi.advanceTimersByTimeAsync(880_000);
    expect(stage.live().length).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(25_000); expect(stage.live()).toHaveLength(0);
  });
  test('a place outside every monitor is an error, not a drawing somewhere else', async () => {
    await expect(o.point({ shape: 'box', at: R(-32000, -32000, 100, 100) })).rejects.toThrow(/outside/);
    await expect(o.point({ shape: 'pointer', at: { x: NaN, y: 1 } })).rejects.toThrow(/outside/);
    expect(stage.all).toHaveLength(0);
  });
  test('a failed drawing leaves nothing behind and does not block the next one', async () => {
    stage.fail = 'draw';
    const p = o.point({ shape: 'box', at, text: 'a' }); const e = expect(p).rejects.toThrow('draw failed');
    await vi.advanceTimersByTimeAsync(3000); await e;
    expect(stage.live()).toHaveLength(0);
    stage.fail = null; await run(o.point({ shape: 'box', at, text: 'b' }));
    expect(stage.live('caption')).toHaveLength(1);
  });
});

describe('lines of a text', () => {
  const lines = [R(1400, 800, 600, 44), R(600, 844, 1400, 44), R(600, 888, 300, 44)];
  test('one drawing: a stroke per line, one caption beside all of them, the cursor at the end of the last line', async () => {
    await run(o.point({ shape: 'underline', at: R(600, 800, 1400, 132), lines, text: 'a' }), 5000);
    const strokes = stage.live('draw')[0]!.calls[0]!.arg.strokes;
    expect(strokes).toHaveLength(3); expect(strokes[2].delay).toBeGreaterThan(strokes[1].delay);
    const [c] = stage.seen('caption'); expect(stage.live('caption')).toHaveLength(1);
    for (const l of lines) expect(overlapArea(c!.box, rectToDip(l, laptop))).toBe(0);
    expect((stage.seen('cursor')[0]!.box.x + TIP.x) * 2).toBeCloseTo(900, -1);
    o.clear(); expect(stage.live()).toHaveLength(0);
  });
  test('highlight paints a see-through band per line, one after another', async () => {
    await run(o.point({ shape: 'highlight', at: R(600, 800, 1400, 132), lines, color: '#ffe000', keep: true }), 5000);
    const { bands, strokes, opacity } = stage.live('draw')[0]!.calls[0]!.arg;
    expect(stage.live('draw')).toHaveLength(1); expect(strokes).toEqual([]); expect(bands).toHaveLength(3);
    expect(bands[1].delay).toBeGreaterThanOrEqual(bands[0].delay + bands[0].ms); expect(opacity).toBeGreaterThan(0.15); expect(opacity).toBeLessThan(0.5);
  });
  test('a second marker over the same words replaces the first, a marker elsewhere does not', async () => {
    const mark = (r: Rect) => run(o.point({ shape: 'highlight', at: r, keep: true }), 5000);
    await mark(R(600, 800, 400, 44)); await mark(R(600, 1200, 400, 44)); expect(stage.live('draw')).toHaveLength(2);
    await mark(R(700, 800, 400, 44)); expect(stage.live('draw')).toHaveLength(2);
    await run(o.point({ shape: 'underline', at: R(700, 800, 400, 44), keep: true }), 5000); expect(stage.live('draw')).toHaveLength(3);
  });
  test('useless rectangles are left out; without any good one `at` counts', async () => {
    const bad = [R(NaN, 1, 5, 5), R(10, 10, 0, 20), R(10, 10, 20, -1)];
    await run(o.point({ shape: 'underline', at, lines: [...bad, lines[1]!] }), 4000);
    expect(stage.live('draw')[0]!.calls[0]!.arg.strokes).toHaveLength(1); expect(stage.live('draw')[0]!.box.x).toBeCloseTo(295, -1);
    await run(o.point({ shape: 'underline', at, lines: bad }), 4000);
    expect(stage.live('draw')[0]!.box.x).toBeCloseTo(495, -1);
  });
});

describe('clear', () => {
  test.each([0, 5, 200, 600, 2900])('%i ms after the start nothing is left, also from the queue', async ms => {
    stage.openMs = 30;
    const p = Promise.all([o.point({ shape: 'underline', at, text: 'a', keep: true }), o.point({ shape: 'box', at, text: 'b' })]);
    await vi.advanceTimersByTimeAsync(ms);
    o.clear();
    expect(stage.live().filter(s => s.shown)).toHaveLength(0);
    await run(p);
    expect(stage.live()).toHaveLength(0);
  });
  test('a change of monitors clears too', async () => {
    await run(o.point({ shape: 'box', at, keep: true }));
    stage.changeDisplays([laptop, left]);
    expect(stage.live()).toHaveLength(0);
  });
});

describe('while the user works', () => {
  const doc = () => win(1, R(200, 200, 2000, 1400), 51, 5);
  const start = async (keep = true) => { wins = [doc()]; await run(o.point({ shape: 'underline', at, text: 'a', keep })); expect(stage.seen()).toHaveLength(3); };
  const wait = (ms = 600) => vi.advanceTimersByTimeAsync(ms);
  const cover = () => win(7, R(900, 700, 800, 600), 77, 0);

  test('mouse, clicks beside it, typing, menus and our own windows change nothing', async () => {
    await start(); const boxes = stage.seen().map(s => s.box);
    stage.pointer = { x: 1200, y: 820 }; await wait();
    wins = [{ ...doc(), z: 2 }, win(7, R(2300, 0, 500, 500), 77, 0), { ...win(8, undefined, 51, 1), title: '' }, win(9, undefined, 9, 0)]; await wait(5000);
    expect(stage.seen().map(s => s.box)).toEqual(boxes);
  });
  test('covered: all of it hides with its cursor and comes back at the same place', async () => {
    await start(); const boxes = stage.seen().map(s => s.box);
    wins = [doc(), cover()]; await wait(300);
    expect(stage.seen()).toHaveLength(0); expect(stage.live()).toHaveLength(3);
    wins = [doc()]; await wait(300); expect(stage.seen().map(s => s.box)).toEqual(boxes);
  });
  test('minimised and restored', async () => {
    await start(); wins = [{ ...doc(), bounds: R(-32000, -32000, 160, 28) }]; await wait(300); expect(stage.seen()).toHaveLength(0);
    wins = [doc()]; await wait(300); expect(stage.seen()).toHaveLength(3);
  });
  test('the time limit pauses while it is hidden', async () => {
    await start(false); wins = [doc(), cover()]; await wait(60_000); expect(stage.live()).toHaveLength(3);
    wins = [doc()]; await wait(5000); expect(stage.seen()).toHaveLength(3);
    await wait(6000); expect(stage.live()).toHaveLength(0);
  });
  test('but nothing is kept for ever', async () => { await start(); wins = [doc(), cover()]; await wait(905_000); expect(stage.live()).toHaveLength(0); });
  test('the drawing, its caption and its cursor move with the window', async () => {
    await start(); const before = stage.seen().map(s => s.box);
    wins = [{ ...doc(), bounds: R(400, 100, 2000, 1400) }]; await wait(300);
    expect(stage.seen().map(s => s.box)).toEqual(before.map(b => ({ ...b, x: b.x + 100, y: b.y - 50 })));
  });
  test('moving is followed closely, not five times a second', async () => {
    await start(); await wait(300); const line = stage.live('draw')[0]!, n = line.boxes.length;
    for (let i = 1; i <= 25; i++) { wins = [{ ...doc(), bounds: R(200 + 4 * i, 200, 2000, 1400) }]; await wait(20); }
    expect(line.boxes.length - n).toBeGreaterThan(7); expect(line.box.x * 2).toBeGreaterThan(1000 + 4 * 25 - 30);
  });
  test('moved while covered, it comes back at the new place', async () => {
    await start(); const x = stage.live('draw')[0]!.box.x;
    wins = [{ ...doc(), bounds: R(300, 200, 2000, 1400) }, cover()]; await wait(300); expect(stage.seen()).toHaveLength(0);
    wins = [{ ...doc(), bounds: R(300, 200, 2000, 1400) }]; await wait(300); expect(stage.live('draw')[0]!.box.x).toBe(x + 50);
  });
  test('the caption finds a new place when it would leave the screen, never on the target', async () => {
    await start(); wins = [{ ...doc(), bounds: R(200, -590, 2000, 1400) }]; await wait(300);
    const c = stage.seen('caption')[0]!.box, moved = rectToDip(R(1000, 10, 400, 48), laptop);
    expect(c.y).toBeGreaterThanOrEqual(0); expect(overlapArea(c, moved)).toBe(0);
  });
  test('it ends when the window changes size or the place leaves the screen', async () => {
    await start(); wins = [{ ...doc(), bounds: R(200, 200, 1990, 1400) }]; await wait(300); expect(stage.live()).toHaveLength(0);
    await start(); wins = [{ ...doc(), bounds: R(2700, 200, 2000, 1400) }]; await wait(300); expect(stage.live()).toHaveLength(0);
  });
  test('a closed window: out of sight at once, gone for good in a minute; back from another desktop before that', async () => {
    await start(); wins = []; await wait(300); expect(stage.seen()).toHaveLength(0);
    wins = [doc()]; await wait(300); expect(stage.seen()).toHaveLength(3);
    wins = []; await wait(61_000); expect(stage.live()).toHaveLength(0);
  });
  test('covered and moved already during the flight: nothing shows, then all of it at the new place', async () => {
    wins = [doc()]; const p = o.point({ shape: 'underline', at, text: 'a', keep: true });
    await wait(100); wins = [{ ...doc(), bounds: R(300, 200, 2000, 1400) }, cover()];
    await run(p); expect(stage.seen()).toHaveLength(0);
    wins = [{ ...doc(), bounds: R(300, 200, 2000, 1400) }]; await wait(300);
    expect(stage.seen()).toHaveLength(3);
    expect(Math.abs((stage.seen('cursor')[0]!.box.x + TIP.x) * 2 - 1500)).toBeLessThanOrEqual(2);
  });
  test('moved while the last window is still busy: the cursor does not stay behind', async () => {
    wins = [doc()]; stage.slow = { fn: 'caption', ms: 2500 };
    const p = o.point({ shape: 'underline', at, text: 'a', keep: true });
    await wait(2000); wins = [{ ...doc(), bounds: R(300, 200, 2000, 1400) }];
    await run(p); await wait(300);
    expect(Math.abs((stage.seen('cursor')[0]!.box.x + TIP.x) * 2 - 1500)).toBeLessThanOrEqual(2);
  });
  test('the next drawing replaces it and the cursor starts where it rested, also when it was hidden', async () => {
    await start(false); wins = [doc(), cover()]; await wait(300);
    const cursor = stage.live('cursor')[0]!, n = cursor.boxes.length, rest = cursor.box;
    await run(o.point({ shape: 'pointer', at: { x: 100, y: 100 } }));
    expect(stage.live('caption')).toHaveLength(0); expect(stage.seen('cursor')).toEqual([cursor]);
    expect(cursor.boxes[n]).toEqual(rest);
  });
  test('a failing window list does not stop pointing', async () => {
    o = new OverlayController(stage, { windows: () => { throw new Error('x'); } });
    await run(o.point({ shape: 'box', at, keep: true })); expect(stage.live().length).toBeGreaterThan(0);
  });
});

describe('drawing for a named window', () => {
  const doc = () => win(1, R(200, 200, 2000, 1400), 51, 5), cover = () => win(7, R(900, 700, 800, 600), 77, 0);
  const wait = (ms = 300) => vi.advanceTimersByTimeAsync(ms);
  const mark = (more: object = {}) => run(o.point({ shape: 'underline', at, text: 'a', keep: true, windowId: 1, ...more }));

  test('covered from the start: prepared, never seen, and complete once the place is visible', async () => {
    wins = [doc(), cover()]; await mark();
    expect(stage.live()).toHaveLength(3); expect(stage.live().every(s => !s.everShown)).toBe(true);
    wins = [doc()]; await wait(); expect(stage.seen()).toHaveLength(3);
    expect((stage.seen('cursor')[0]!.box.x + TIP.x) * 2).toBeCloseTo(1400, -1);
  });
  test('it belongs to its window and not to the covering one: that one may move or close', async () => {
    wins = [doc(), cover()]; await mark(); const x = stage.live('draw')[0]!.box.x;
    wins = [doc(), { ...cover(), bounds: R(950, 720, 800, 600) }]; await wait(); expect(stage.seen()).toHaveLength(0); expect(stage.live('draw')[0]!.box.x).toBe(x);
    wins = [{ ...doc(), bounds: R(300, 200, 2000, 1400) }]; await wait(); expect(stage.seen()).toHaveLength(3); expect(stage.live('draw')[0]!.box.x).toBe(x + 50);
  });
  test('nobody waits for a flight that cannot be seen', async () => {
    wins = [doc(), cover()]; let done = false; const p = o.point({ shape: 'underline', at, text: 'a', windowId: 1 }).then(() => { done = true; });
    await wait(100); expect(done).toBe(true); await p;
  });
  test('time counts only while it is visible, and what nobody ever sees ends after 15 minutes', async () => {
    wins = [doc(), cover()]; await mark({ keep: false }); await wait(60_000); expect(stage.live()).toHaveLength(3);
    wins = [doc()]; await wait(9000); expect(stage.seen()).toHaveLength(3); await wait(2000); expect(stage.live()).toHaveLength(0);
    wins = [doc(), cover()]; await mark(); await wait(905_000); expect(stage.live()).toHaveLength(0);
  });
  test('minimised at the start: it shows when the window is back, although its size was unknown', async () => {
    wins = [{ ...doc(), bounds: R(-32000, -32000, 160, 28) }]; await mark(); expect(stage.seen()).toHaveLength(0);
    wins = [doc()]; await wait(); expect(stage.seen()).toHaveLength(3);
    wins = [{ ...doc(), bounds: R(300, 200, 2000, 1400) }]; await wait(); expect(stage.seen()).toHaveLength(3);
  });
  test('a window that is not there: nothing shows, and it ends after a minute', async () => {
    wins = [cover()]; await mark(); expect(stage.seen()).toHaveLength(0); await wait(61_000); expect(stage.live()).toHaveLength(0);
  });
  test('visible: like before; clear() removes a waiting one as well', async () => {
    wins = [doc()]; await mark(); expect(stage.seen()).toHaveLength(3);
    wins = [doc(), cover()]; await mark(); o.clear(); wins = [doc()]; await wait(); expect(stage.live()).toHaveLength(0);
  });
  test('markers at the same place in two windows do not remove each other; in one window they do', async () => {
    wins = [doc(), cover()]; await mark({ shape: 'highlight' }); await mark({ shape: 'highlight', windowId: 7 });
    expect(stage.live('draw')).toHaveLength(2); expect(stage.seen('draw')).toHaveLength(1);
    await mark({ shape: 'highlight', windowId: 7 }); expect(stage.live('draw')).toHaveLength(2);
  });
  test('a failing window list does not stop pointing', async () => {
    o = new OverlayController(stage, { windows: () => { throw new Error('x'); } }); await mark(); expect(stage.seen()).toHaveLength(3);
  });
});

describe('he moves the window while a drawing waits for the spoken sentence', () => {
  const doc = (bounds = R(200, 200, 2000, 1400)) => win(1, bounds, 51, 5), moved = () => doc(R(400, 100, 2000, 1400));
  const wait = (ms = 300) => vi.advanceTimersByTimeAsync(ms);
  /** The place of `second` is right when it is asked for; `meanwhile` happens before the sentence ends. */
  const afterSpeech = async (second: object, meanwhile: () => void) => {
    wins = [doc()]; await run(o.point({ shape: 'underline', at: R(600, 500, 400, 48), text: 'Prvá veta.', speak: true, windowId: 1 }));
    const p = o.point({ shape: 'underline', at, ...second }); await wait(100);
    meanwhile(); await wait(); stage.endSpeech!(); await run(p);
  };
  const tip = () => { const b = stage.seen('cursor')[0]!.box; return { x: (b.x + TIP.x) * 2, y: (b.y + TIP.y) * 2 }; };

  test.each([['named', { windowId: 1 }], ['found under the place', {}]])('window %s: drawing, caption and cursor land where the words are now', async (_, more) => {
    await afterSpeech({ ...more, text: 'a' }, () => {}); const before = stage.seen().map(s => s.box); o.clear();
    await afterSpeech({ ...more, text: 'a' }, () => { wins = [moved()]; });
    expect(stage.seen().map(s => s.box)).toEqual(before.map(b => ({ ...b, x: b.x + 100, y: b.y - 50 })));
  });
  test('it stays with its window when another one lies at the old place by then', async () => {
    await afterSpeech({}, () => { wins = [moved(), win(7, R(0, 0, 1500, 1800), 77, 0)]; }); expect(stage.seen()).toHaveLength(0);
    wins = [moved()]; await wait(); expect(tip().x).toBeCloseTo(1600, -1);
  });
  test('the corners of a flight move with the window too', async () => {
    const corner = { x: 700, y: 1300 }, line = { shape: 'pointer', at: { x: 1800, y: 1300 }, path: [corner], windowId: 1 };
    await afterSpeech(line, () => { wins = [moved()]; });
    const near = Math.min(...stage.live('cursor')[0]!.boxes.map(b => Math.hypot((b.x + TIP.x) * 2 - 900, (b.y + TIP.y) * 2 - 1200)));
    expect(near).toBeLessThan(6); expect(tip()).toEqual({ x: 2000, y: 1200 });
  });
  test('another size: the place is unknown, so nothing is drawn and no cursor is left without a drawing', async () => {
    await afterSpeech({ windowId: 1, text: 'a' }, () => { wins = [doc(R(200, 200, 1500, 1400))]; }); expect(stage.live()).toHaveLength(1); // only the voice
    expect(stage.live()[0]!.kind).toBe('voice');
  });
});

describe('a window over a part of the drawing', () => {
  const doc = () => win(1, undefined, 51, 5), wait = () => vi.advanceTimersByTimeAsync(300);
  const over = (r: Rect) => { wins = [doc(), win(7, r, 77, 0)]; };
  test('covers the end of a line: hidden, and back when it is gone', async () => {
    wins = [doc()]; await run(o.point({ shape: 'underline', at, text: 'a', keep: true, windowId: 1 })); expect(stage.seen()).toHaveLength(3);
    over(R(1300, 700, 800, 600)); await wait(); expect(stage.seen()).toHaveLength(0);
    wins = [doc()]; await wait(); expect(stage.seen()).toHaveLength(3);
  });
  test('covers the last of three lines, which is far from the middle', async () => {
    const lines = [R(600, 800, 1400, 44), R(600, 844, 1400, 44), R(600, 888, 300, 44)];
    wins = [doc()]; await run(o.point({ shape: 'highlight', at: R(600, 800, 1400, 132), lines, keep: true, windowId: 1 }), 5000);
    over(R(500, 890, 300, 600)); await wait(); expect(stage.seen()).toHaveLength(0);
    over(R(1000, 890, 900, 600)); await wait(); expect(stage.seen()).toHaveLength(2); // beside the short last line there is nothing to cover
  });
});

describe('ask', () => {
  const open = async (options = ['Ďalej', 'Vysvetli viac', 'Nevidím to'], ms = 60_000) => {
    const p = o.ask('Vidíš to podčiarknuté?', options, ms); await vi.advanceTimersByTimeAsync(10);
    return { p, s: stage.live('ask').at(-1)! };
  };
  test('a click gives the option, the window goes away', async () => {
    const { p, s } = await open(); expect(s.shown).toBe(true);
    s.answer(1); expect(await p).toBe('Vysvetli viac'); expect(s.closed).toBe(true);
  });
  test('timeout, dismissal, clear and a nonsense answer give null', async () => {
    const a = await open(undefined, 5000); await vi.advanceTimersByTimeAsync(5000); expect(await a.p).toBeNull();
    const b = await open(); b.s.answer(null); expect(await b.p).toBeNull();
    const c = await open(); o.clear(); expect(await c.p).toBeNull();
    const d = await open(); d.s.answer(17); expect(await d.p).toBeNull();
  });
  test('a second question replaces the first', async () => {
    const a = await open(), b = await open(['Áno']);
    expect(await a.p).toBeNull(); b.s.answer(0); expect(await b.p).toBe('Áno');
  });
  test('a very long timeout is not taken as zero', async () => {
    const { p, s } = await open(['Áno'], 1e12); await vi.advanceTimersByTimeAsync(1000);
    expect(s.closed).toBe(false); s.answer(0); expect(await p).toBe('Áno');
  });
  test('drawings stay while the question is open', async () => {
    await run(o.point({ shape: 'underline', at, text: 'a' }));
    const { p, s } = await open(); await vi.advanceTimersByTimeAsync(30_000);
    expect(stage.live('draw')).toHaveLength(1); expect(overlapArea(s.box, stage.live('draw')[0]!.box)).toBe(0);
    s.answer(0); await p; await vi.advanceTimersByTimeAsync(5000); expect(stage.live()).toHaveLength(0);
  });
});

describe('status', () => {
  test('the label follows the mouse only while controlling', async () => {
    o.status('controlling'); await vi.advanceTimersByTimeAsync(100);
    const s = stage.live('label')[0]!; const before = s.box;
    stage.pointer = { x: 2870, y: 1790 }; await vi.advanceTimersByTimeAsync(100);
    expect(s.box).not.toEqual(before);
    expect(s.box.x + s.box.width).toBeLessThanOrEqual(1435); // turned to the other side, still beside the tip
    o.status('watching'); expect(stage.live()).toHaveLength(0);
  });
  test('switched off while its window is still opening', async () => {
    stage.openMs = 50; o.status('controlling'); await vi.advanceTimersByTimeAsync(10); o.status('off');
    await vi.advanceTimersByTimeAsync(100); expect(stage.live()).toHaveLength(0);
  });
});

describe('voice', () => {
  test('uses a local Slovak voice; the next drawing waits for the end of the sentence', async () => {
    await run(o.point({ shape: 'box', at, text: 'Prvá veta.', speak: true }));
    expect(stage.live('voice')[0]!.calls.find(c => c.fn === 'speak')!.arg).toMatchObject({ text: 'Prvá veta.', name: 'Microsoft Filip - Slovak (Slovakia)' });
    const p = o.point({ shape: 'box', at: R(300, 300, 50, 50), text: 'b' });
    await vi.advanceTimersByTimeAsync(1000); expect(stage.live('caption')[0]!.calls[0]!.arg.text).toBe('Prvá veta.');
    stage.endSpeech!(); await run(p); expect(stage.live('caption')[0]!.calls[0]!.arg.text).toBe('b');
    expect(await o.voice()).toEqual({ ok: true, name: 'Microsoft Filip - Slovak (Slovakia)' });
  });
  test('an answer cuts the sentence short', async () => {
    await run(o.point({ shape: 'box', at, text: 'Dlhá veta.', speak: true }));
    const q = o.ask('?', ['Ďalej'], 9000); await vi.advanceTimersByTimeAsync(10); stage.live('ask')[0]!.answer(0); await q;
    expect(stage.live('voice')[0]!.calls.at(-1)!.fn).toBe('stop');
  });
  test('no Slovak voice, or only an online one: the text is shown and voice() says why', async () => {
    stage.voices = [{ name: 'Microsoft David', lang: 'en-US', local: true }, { name: 'Google slovenčina', lang: 'sk-SK', local: false }];
    await run(o.point({ shape: 'box', at, text: 'a', speak: true }));
    expect(stage.live('caption')).toHaveLength(1);
    expect(stage.all.flatMap(s => s.calls).some(c => c.fn === 'speak')).toBe(false);
    expect(await o.voice()).toEqual({ ok: false, reason: expect.stringContaining('Slovenský hlas') });
  });
});
test('waypoints: the cursor passes them on its way', async () => {
  await run(o.point({ shape: 'pointer', at: { x: 2000, y: 1000 }, path: [{ x: 400, y: 400 }] }));
  expect(stage.live('cursor')[0]!.boxes.some(b => Math.abs(b.x + TIP.x - 200) < 2 && Math.abs(b.y + TIP.y - 200) < 2)).toBe(true);
});

describe('look', () => {
  const colour = (kind: 'draw' | 'cursor' | 'caption' | 'ask' | 'label') => stage.live(kind).map(s => s.calls.findLast(c => c.arg?.color)?.arg.color);
  test('the chosen colour reaches everything that is drawn', async () => {
    await run(o.point({ shape: 'underline', at, text: 'a', color: '#00AA55' }));
    o.ask('?', ['Áno'], 9000, '#112233'); o.status('controlling', '#445566'); await vi.advanceTimersByTimeAsync(50);
    expect([colour('draw'), colour('cursor'), colour('caption'), colour('ask'), colour('label')]).toEqual([['#00aa55'], ['#00aa55'], ['#00aa55'], ['#112233'], ['#445566']]);
  });
  test('a kept drawing keeps its colour, the cursor takes the new one', async () => {
    await run(o.point({ shape: 'box', at, text: 'a', keep: true, color: '#111111' }));
    await run(o.point({ shape: 'box', at: R(300, 300, 60, 60), text: 'b', color: '#eeeeee' }));
    expect(colour('draw')).toEqual(['#111111', '#eeeeee']); expect(colour('caption')).toEqual(['#111111', '#eeeeee']); expect(colour('cursor')).toEqual(['#eeeeee']);
  });
  test('a bad colour never leaves the main process', async () => {
    const bad = '#fff;} body{background:red';
    await run(o.point({ shape: 'box', at, text: 'a', color: bad })); o.ask('?', [], 9000, bad); o.status('controlling', bad);
    await vi.advanceTimersByTimeAsync(50);
    expect(JSON.stringify(stage.all.map(s => s.calls))).not.toContain('background');
    for (const k of ['draw', 'cursor', 'caption', 'ask', 'label'] as const) expect(colour(k)).toEqual([DEFAULT_COLOR]);
  });
  test('the label changes its colour when another agent takes over', async () => {
    o.status('controlling', '#111111'); await vi.advanceTimersByTimeAsync(50);
    o.status('controlling', '#222222'); await vi.advanceTimersByTimeAsync(50);
    expect(colour('label')).toEqual(['#222222']);
  });
  test('a larger Windows cursor gives a larger one here, with the tip still on the target', async () => {
    stage.size = 3;
    await run(o.point({ shape: 'pointer', at: { x: 1000, y: 600 } }));
    const g = glyph({ x: 1, y: 1 }, 3), b = stage.live('cursor')[0]!.box;
    expect(b.width).toBe(g.box.width);
    expect(Math.abs(b.x + g.tip.x - 500)).toBeLessThanOrEqual(0.5); expect(Math.abs(b.y + g.tip.y - 300)).toBeLessThanOrEqual(0.5);
  });
});
