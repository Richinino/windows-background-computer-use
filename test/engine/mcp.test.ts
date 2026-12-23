import { afterEach, expect, test } from 'vitest';
import { McpClient, PROTOCOL } from '../../src/engine/mcp.ts';
import { StubDriver, type Handler } from './stub.ts';

let stub: StubDriver, c: McpClient;
async function up(h: Handler, token = 'secret-token') {
  stub = new StubDriver(h);
  c = new McpClient(await stub.listen(), token);
}
afterEach(async () => { c?.close(); await stub?.close(); });

test('shakes hands once and reuses one connection and session', async () => {
  await up((tool, args) => ({ text: `${tool} ${args.a}`, data: { n: args.a } }));
  const r = await Promise.all([1, 2, 3].map(a => c.call('x', { a })));
  expect(r.map(x => x.data.n)).toEqual([1, 2, 3]);
  expect(r[0]).toMatchObject({ text: 'x 1', isError: false });
  expect([stub.initialized, stub.connections]).toEqual([1, 1]);
  expect([...stub.protocolHeaders]).toEqual([PROTOCOL]);
});
test('opens a new session when the driver forgot the old one', async () => {
  await up(() => ({ text: 'ok' }));
  await c.call('x', {});
  stub.sessions.clear();
  expect((await c.call('y', {})).text).toBe('ok');
  expect(stub.calls.map(x => x.tool)).toEqual(['x', 'y']);
});
test('returns tool errors and images as data', async () => {
  await up(t => t === 'bad' ? { text: 'no', isError: true, data: { code: 'x' } } : { png: new Uint8Array([1, 2, 3]) });
  expect(await c.call('bad', {})).toMatchObject({ isError: true, text: 'no', data: { code: 'x' } });
  expect((await c.call('img', {})).images).toEqual([new Uint8Array([1, 2, 3])]);
});
test('a slow answer is a timeout and does not block later calls', async () => {
  await up(async t => { if (t === 'slow') await new Promise(r => setTimeout(r, 400)); return { text: t }; });
  await expect(c.call('slow', {}, 60)).rejects.toMatchObject({ code: 'timeout' });
  expect((await c.call('fast', {})).text).toBe('fast');
});
test('a wrong token fails without repeating it in the message', async () => {
  await up(() => ({}), 'wrong-token');
  const e: any = await c.call('x', {}).catch(e => e);
  expect(e.code).toBe('failed');
  expect(e.message).toContain('Authentication required');
  expect(e.message).not.toContain('wrong-token');
});
test('nobody listening and a closed client are not_running', async () => {
  await up(() => ({}));
  await stub.close();
  await expect(c.call('x', {})).rejects.toMatchObject({ code: 'not_running' });
  c.close();
  await expect(c.call('x', {})).rejects.toMatchObject({ code: 'not_running' });
});
