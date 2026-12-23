import { expect, test } from 'vitest';
import { FakeEngine, fakeWindow } from '../../src/engine/fake.ts';
import { EngineError } from '../../src/contract.ts';

test('answers from its windows and records calls', async () => {
  const e = new FakeEngine([fakeWindow({ windowId: 7, title: 'A', tree: 'button "Uložiť"\nedit "Meno"' })]);
  expect((await e.look(7, { mode: 'tree', query: 'uložiť' })).tree).toBe('button "Uložiť"');
  expect(await e.windows()).toEqual([{ pid: 100, windowId: 7, title: 'A', app: 'notepad.exe', bounds: { x: 0, y: 0, width: 800, height: 600 }, z: 1 }]);
  expect(e.calls.map(c => c.method)).toEqual(['look', 'windows']);
});
test('is verified only with an expectation, like the real engine', async () => {
  const e = new FakeEngine();
  expect((await e.act(1, [{ do: 'click', on: { name: 'OK' } }])).outcome).toBe('unverified');
  expect((await e.act(1, [{ do: 'click', on: { name: 'OK' }, expect: { gone: 'OK' } }])).outcome).toBe('verified');
});
test('fails the way the real engine fails', async () => {
  const e = new FakeEngine();
  await expect(e.look(99, { mode: 'tree' })).rejects.toMatchObject({ code: 'window_gone' });
  e.fail = new EngineError('timeout', 'x');
  await expect(e.windows()).rejects.toMatchObject({ code: 'timeout' });
  e.crash();
  expect(e.running()).toBe(false);
  await expect(e.windows()).rejects.toMatchObject({ code: 'not_running' });
});
test('crop keeps screen = origin + img / scale', async () => {
  const e = new FakeEngine([fakeWindow({ bounds: { x: 100, y: 50, width: 800, height: 600 } })]);
  const { image } = await e.look(1, { mode: 'crop', crop: { x: 10, y: 20, width: 30, height: 40 } });
  expect(image).toMatchObject({ width: 30, height: 40, origin: { x: 110, y: 70 }, scale: 1 });
});
test('probe never throws', async () => {
  const e = new FakeEngine();
  e.onProbe = () => ({ role: 'Button', name: 'OK' });
  expect(await e.probe(1, { x: 5, y: 5 })).toEqual({ role: 'Button', name: 'OK' });
  expect(await e.probe(99, { x: 5, y: 5 })).toBeNull();
  e.crash();
  expect(await e.probe(1, { x: 5, y: 5 })).toBeNull();
});
