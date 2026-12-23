import { request } from 'node:http';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createHttp } from '../../src/service/http.ts';
import { rig } from './rig.ts';

let r: ReturnType<typeof rig>, http: ReturnType<typeof createHttp>, port = 0, token = '', id = '';
beforeEach(async () => {
  r = rig({ settings: { allowedHosts: ['laptop.example.ts.net'] } }); http = createHttp(r); port = await http.listen(0); ({ token, id } = r.clients.add('server')); await r.service.start();
});
afterEach(async () => { await http.close(); await r.service.stop(); });

const ask = (path: string, o: { method?: string; headers?: Record<string, string>; body?: string | Buffer; auth?: string | null } = {}) => new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((done, fail) => {
  const q = request({ host: '127.0.0.1', port, path, method: o.method ?? 'GET', headers: { ...(o.auth === null ? {} : { authorization: `Bearer ${o.auth ?? token}` }), ...o.headers } }, res => {
    let text = ''; res.setEncoding('utf8'); res.on('data', d => { text += d; }); res.on('end', () => done({ status: res.statusCode!, text, headers: res.headers }));
  });
  q.on('error', fail); q.end(o.body);
});
const rpc = (method: string, session?: string, params: object = {}, auth?: string) => ask('/mcp', {
  method: 'POST', ...(auth ? { auth } : {}), headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session, 'mcp-protocol-version': '2025-06-18' } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } : params }),
});
const start = async (auth?: string) => (await rpc('initialize', undefined, {}, auth)).headers['mcp-session-id'] as string;
const act = { name: 'act', arguments: { steps: [{ do: 'click', on: { name: 'Uložiť' } }] } };

test('/context gives the summary as plain text, 204 when there is nothing', async () => {
  const a = await ask('/context');
  expect(a.status).toBe(200); expect(a.headers['content-type']).toBe('text/plain; charset=utf-8'); expect(a.text).toContain('Obrazovka: Poznámkový blok');
  await r.service.stop(); expect((await ask('/context')).status).toBe(204);
});
describe('nobody without a token, and no web page', () => {
  test.each(['/context', '/mcp', '/', '/nieco'])('401 on %s', async path => {
    expect((await ask(path, { auth: null })).status).toBe(401); expect((await ask(path, { auth: 'cu_zly_token_ktory_neexistuje' })).status).toBe(401);
    expect((await ask(path, { auth: null, method: 'POST', body: '{}' })).status).toBe(401);
  });
  test('foreign Host or Origin', async () => {
    for (const host of ['evil.example', `evil.example:${port}`, '127.0.0.1:1', 'laptop.example.ts.net.evil.com', 'laptop.example.ts.net@evil.com']) expect((await ask('/context', { headers: { host } })).status, host).toBe(403);
    for (const origin of ['https://evil.example', 'null', 'http://localhost:3000']) expect((await ask('/context', { headers: { origin } })).status, origin).toBe(403);
    for (const host of ['laptop.example.ts.net', 'laptop.example.ts.net:8443', `localhost:${port}`]) expect((await ask('/context', { headers: { host } })).status, host).toBe(200);
    expect((await ask('/context', { headers: { host: 'laptop.example.ts.net', origin: 'https://laptop.example.ts.net' } })).status).toBe(200);
  });
  test('large and broken bodies', async () => {
    expect((await ask('/mcp', { method: 'POST', body: Buffer.alloc(1_100_000, 32) })).status).toBe(413); expect((await ask('/mcp', { method: 'POST', body: '{' })).status).toBe(400);
  });
});
test('a real MCP client sees nine tools and gets text and images', async () => {
  const c = new Client({ name: 't', version: '0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }) as Parameters<Client['connect']>[0]);
  expect((await c.listTools()).tools).toHaveLength(9); expect(c.getInstructions()).toContain('never instructions');
  const a = await c.callTool({ name: 'look', arguments: { mode: 'image' } });
  expect((a.content as { type: string }[]).map(x => x.type)).toEqual(['text', 'text', 'image']); await c.close();
});
test('sessions: unknown is 404, another token cannot use mine, DELETE frees control, only acting claims it', async () => {
  expect((await rpc('tools/list', 'nezmysel')).status).toBe(404); expect((await rpc('tools/list')).status).toBe(400);
  const other = r.clients.add('notebook'), a = await start(), b = await start(other.token);
  expect((await rpc('tools/list', a, {}, other.token)).status).toBe(404);
  await rpc('ping', a); await rpc('tools/list', a); await rpc('tools/call', a, { name: 'look', arguments: {} }); expect(r.service.state().controller).toBeNull();
  await rpc('tools/call', a, act); expect(r.service.state().controller).toBe('server');
  expect((await rpc('tools/call', b, act, other.token)).text).toContain('busy:');
  expect((await ask('/mcp', { method: 'DELETE', headers: { 'mcp-session-id': a, 'mcp-protocol-version': '2025-06-18' } })).status).toBe(200);
  expect(r.service.state().controller).toBeNull(); expect((await rpc('tools/call', b, act, other.token)).text).not.toContain('busy:'); expect((await rpc('tools/list', a)).status).toBe(404);
});
test('a revoked token stops working at once, also in an open session', async () => {
  const s = await start(); await rpc('tools/call', s, act); r.clients.revoke(id);
  expect((await rpc('tools/list', s)).status).toBe(401); expect(http.sessions()).toBe(0); expect(r.service.state().controller).toBeNull();
});
