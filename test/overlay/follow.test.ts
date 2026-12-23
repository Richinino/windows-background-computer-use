import { describe, expect, test } from 'vitest';
import type { Rect, WindowRef } from '../../src/contract.ts';
import { look, targetAt } from '../../src/overlay/follow.ts';
import { R } from './fakes.ts';

const w = (windowId: number, z: number, o: Partial<WindowRef> = {}): WindowRef => ({ windowId, z, pid: windowId, title: `okno ${windowId}`, app: 'a.exe', bounds: R(100, 100, 1000, 800), ...o });
const p = { x: 500, y: 400 }, own = 99;
const doc = w(1, 3), seen = (list: WindowRef[]) => look(list, doc, p, own);

test('the target is the front window under the point that is not ours', () => {
  expect(targetAt([w(5, 0, { pid: own }), w(6, 1, { bounds: R(0, 0, 50, 50) }), doc, w(7, 9)], p, own)?.windowId).toBe(1);
  expect(targetAt([], p, own)).toBeNull();
});
describe('what became of the target', () => {
  test('visible while other windows are elsewhere, behind it, ours, or its own menus and tooltips', () => {
    expect(seen([doc, w(2, 0, { bounds: R(1200, 0, 300, 300) }), w(3, 8), w(4, 1, { pid: own }), w(5, 2, { pid: 1, title: '' })])).toEqual({ is: 'visible', shift: { x: 0, y: 0 } });
  });
  test('covered by another app, or by a second window or dialog of the same app', () => {
    expect(seen([doc, w(2, 0)]).is).toBe('hidden'); expect(seen([doc, w(2, 0, { pid: 1 })]).is).toBe('hidden');
  });
  test('moved, also to a monitor on the left: covered is judged at the new place', () => {
    const moved = { ...doc, bounds: R(-1400, 50, 1000, 800) };
    expect(seen([moved, w(2, 0)])).toEqual({ is: 'visible', shift: { x: -1500, y: -50 } });
    expect(seen([moved, w(2, 0, { bounds: R(-1100, 300, 200, 200) })]).is).toBe('hidden');
  });
  test('minimised is hidden, not moved or resized', () => { expect(seen([{ ...doc, bounds: R(-32000, -32000, 160, 28) }]).is).toBe('hidden'); expect(seen([{ ...doc, bounds: R(-31989, -32000, 292, 50) }]).is).toBe('hidden'); });
  test('resized, missing', () => {
    expect(seen([{ ...doc, bounds: R(100, 100, 1000, 801) }]).is).toBe('resized'); expect(seen([w(2, 0)]).is).toBe('missing');
  });
});
describe('partly covered', () => {
  const line = [{ x: 200, y: 380, width: 600, height: 40 }], part = (b: Rect, places = line) => look([doc, w(2, 0, { bounds: b })], doc, p, own, places).is;
  test('a noticeable part of any line hides it, a touch does not', () => {
    expect(part(R(700, 0, 900, 900))).toBe('hidden'); expect(part(R(0, 0, 300, 900))).toBe('hidden');
    expect(part(R(790, 0, 900, 900))).toBe('visible'); expect(part(R(0, 417, 480, 900))).toBe('visible');
    expect(part(R(100, 500, 300, 100), [...line, R(200, 500, 100, 40)])).toBe('hidden');
  });
  test('something small on a big area does not matter, unless it lies in its middle', () => {
    const big = [R(100, 100, 1000, 800)];
    expect(part(R(900, 700, 200, 150), big)).toBe('visible'); expect(part(R(450, 350, 100, 100), big)).toBe('hidden'); expect(part(R(700, 100, 400, 800), big)).toBe('hidden');
  });
  test('several small ones add up; ours, those behind and own menus do not count', () => {
    const a = w(2, 0, { bounds: R(200, 0, 40, 900) }), b = w(3, 1, { bounds: R(760, 0, 90, 900) });
    expect(look([doc, a], doc, p, own, line).is).toBe('visible'); expect(look([doc, a, b], doc, p, own, line).is).toBe('hidden');
    const end = { bounds: R(700, 0, 900, 900) };
    expect(look([doc, w(2, 0, { ...end, pid: own }), w(3, 9, end), w(4, 1, { ...end, pid: 1, title: '' })], doc, p, own, line).is).toBe('visible');
  });
  test('judged at the place where the window is now', () => {
    const moved = { ...doc, bounds: R(400, 100, 1000, 800) };
    expect(look([moved, w(2, 0, { bounds: R(1000, 0, 900, 900) })], doc, p, own, line)).toEqual({ is: 'hidden', shift: { x: 300, y: 0 } });
    expect(look([moved, w(2, 0, { bounds: R(0, 0, 450, 900) })], doc, p, own, line).is).toBe('visible');
  });
});
