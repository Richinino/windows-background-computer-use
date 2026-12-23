import { randomUUID } from 'node:crypto';
import type http from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { expect, test, vi } from 'vitest';
import { z } from 'zod';
import { BRIDGE, cleanup, env, home, refused, serve, text } from './helpers.ts';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
const SOON = { timeout: 10_000 };

const PNG = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');

/** A small service with real MCP sessions, standing in for the one on the laptop. */
async function service(o: { token?: string; port?: number; json?: boolean } = {}) {
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  const events: string[] = [];
  const open = () => {
    const mcp = new McpServer({ name: 'fake-laptop', version: '1.0.0' });
    mcp.registerTool('look', { description: 'Prvky okna', inputSchema: { query: z.string() } }, async ({ query }) => ({
      content: [{ type: 'text', text: `našiel: ${query}` }, { type: 'image', data: PNG, mimeType: 'image/png' }],
    }));
    mcp.registerTool('wait_user', { description: 'Čaká', inputSchema: {} }, async (_a, extra) => {
      events.push('waiting');
      await new Promise<void>(r => extra.signal.addEventListener('abort', () => { events.push('cancelled'); r(); }));
      return { content: [] };
    });
    const t: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      enableJsonResponse: o.json ?? false,
      onsessioninitialized: id => { sessions.set(id, t); events.push('session'); },
      onsessionclosed: id => { sessions.delete(id); events.push('closed'); },
    });
    return mcp.connect(t).then(() => t);
  };
  const s = await serve(async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (req.headers.authorization !== `Bearer ${o.token ?? 't0k'}`) return text(res, 'no', 401);
    if (req.url !== '/mcp') return text(res, 'no', 404);
    const id = req.headers['mcp-session-id'] as string | undefined;
    if (id && !sessions.has(id)) return text(res, 'unknown session', 404);
    (id ? sessions.get(id)! : await open()).handleRequest(req, res);
  }, o.port);
  return { ...s, events, sessions };
}

async function connect(dir: string, extra: Record<string, string> = {}) {
  const client = new Client({ name: 'test', version: '1.0.0' });
  const changed: number[] = [];
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => { changed.push(1); });
  const transport = new StdioClientTransport({ command: process.execPath, args: [BRIDGE], env: env(dir, { COMPUTER_USE_QUICK_MS: '15000', ...extra }), stderr: 'pipe' });
  let stderr = '';
  transport.stderr!.on('data', d => { stderr += d; });
  cleanup(() => client.close());
  await client.connect(transport);
  return { client, changed, stderr: () => stderr };
}

const names = async (c: Client) => (await c.listTools()).tools.map(t => t.name);
const first = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

test.each([false, true])('passes tools and results through (plain JSON answers: %s)', async json => {
  const s = await service({ json });
  const { client, stderr } = await connect(home({ url: s.url, token: 't0k' }));
  expect(client.getServerVersion()?.name).toBe('fake-laptop');
  expect(await names(client)).toEqual(['look', 'wait_user']);
  const r = await client.callTool({ name: 'look', arguments: { query: 'ľščťžýáíé€@{} 😀' } });
  expect(r.content).toEqual([{ type: 'text', text: 'našiel: ľščťžýáíé€@{} 😀' }, { type: 'image', data: PNG, mimeType: 'image/png' }]);
  expect(s.seen.every(q => q.headers.authorization === 'Bearer t0k' && q.url === '/mcp')).toBe(true);
  expect(stderr()).not.toContain('t0k');
});

test('takes the URL and token from the environment', async () => {
  const s = await service({ token: 'from-env' });
  const { client } = await connect(home(), { COMPUTER_USE_URL: s.url, COMPUTER_USE_TOKEN: 'from-env' });
  expect(await names(client)).toContain('look');
});

test('gives up the session when it is closed, so another agent can take over', async () => {
  const s = await service();
  const { client } = await connect(home({ url: s.url, token: 't0k' }));
  await client.close();
  await vi.waitFor(() => expect(s.events).toContain('closed'), SOON);
});

test('without settings it says where to put them', async () => {
  await expect(connect(home())).rejects.toThrow(/client\.json/);
});

test('a rejected token is reported, not hidden', async () => {
  const s = await service();
  await expect(connect(home({ url: s.url, token: 'wrong' }))).rejects.toThrow(/token/);
});

test('never follows a redirect with the token', async () => {
  const elsewhere = await serve((_q, res) => text(res, 'x'));
  const s = await serve((_q, res) => res.writeHead(307, { location: `${elsewhere.url}/mcp` }).end());
  await expect(connect(home({ url: s.url, token: 't0k' }))).rejects.toThrow();
  expect(elsewhere.seen).toEqual([]);
});

test('a laptop that is off when the session starts: tools appear once it answers', async () => {
  const url = await refused();
  const { client, changed } = await connect(home({ url, token: 't0k' }), { COMPUTER_USE_RETRY_MS: '50' });
  expect(await names(client)).toEqual([]);
  await client.ping();
  const off = await client.callTool({ name: 'look', arguments: { query: 'x' } });
  expect(off.isError).toBe(true);
  expect(first(off)).toContain('neodpovedá');
  await service({ port: Number(new URL(url).port) });
  await vi.waitFor(() => expect(changed.length).toBeGreaterThan(0), SOON);
  expect(await names(client)).toContain('look');
});

test('a laptop that falls asleep in the middle: no tools and no noise until it is back', async () => {
  const s = await service();
  const { client, changed } = await connect(home({ url: s.url, token: 't0k' }), { COMPUTER_USE_RETRY_MS: '50' });
  expect(await names(client)).toContain('look');
  await s.close();
  const r = await client.callTool({ name: 'look', arguments: { query: 'x' } });
  expect(r.isError).toBe(true);
  expect(first(r)).toContain('over');
  expect(await names(client)).toEqual([]);
  await new Promise(done => setTimeout(done, 300));
  expect(changed).toEqual([]);
  await service({ port: s.port });
  await vi.waitFor(() => expect(changed.length).toBeGreaterThan(0), SOON);
  expect(await names(client)).toContain('look');
  expect(first(await client.callTool({ name: 'look', arguments: { query: 'po' } }))).toBe('našiel: po');
});

test('a service that accepts but never answers does not hold up the start', async () => {
  const s = await serve(() => {});
  const { client } = await connect(home({ url: s.url, token: 't0k' }), { COMPUTER_USE_QUICK_MS: '500' });
  expect(await names(client)).toEqual([]);
});

test('a restarted service gets a new session without the person doing anything', async () => {
  const s = await service();
  const { client } = await connect(home({ url: s.url, token: 't0k' }));
  await client.callTool({ name: 'look', arguments: { query: 'pred' } });
  s.sessions.clear();
  const r = await client.callTool({ name: 'look', arguments: { query: 'po' } });
  expect(first(r)).toBe('našiel: po');
  expect(s.events.filter(e => e === 'session')).toHaveLength(2);
});

test('a cancelled call is cancelled on the service too', async () => {
  const s = await service();
  const { client } = await connect(home({ url: s.url, token: 't0k' }));
  const abort = new AbortController();
  const call = client.callTool({ name: 'wait_user', arguments: {} }, undefined, { signal: abort.signal });
  await vi.waitFor(() => expect(s.events).toContain('waiting'), SOON);
  abort.abort();
  await expect(call).rejects.toThrow();
  await vi.waitFor(() => expect(s.events).toContain('cancelled'), SOON);
  expect(await names(client)).toContain('look');
  expect(s.events.filter(e => e === 'session')).toHaveLength(1);
});

test('a call that fails half way is an error, not silence, and is not sent twice', async () => {
  let calls = 0, sessions = 0;
  const s = await serve((req, res) => {
    let body = '';
    req.on('data', d => { body += d; }).on('end', () => {
      const m = body ? JSON.parse(body) : {};
      if (m.method === 'initialize') sessions++;
      if (m.method === 'initialize') return text(res, JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'cut', version: '1' } } }), 200, 'application/json');
      if (m.method !== 'tools/call') return res.writeHead(202).end();
      calls++;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(': začínam\n\n', () => res.socket!.destroy());
    });
  });
  const { client } = await connect(home({ url: s.url, token: 't0k' }));
  const r = await client.callTool({ name: 'act', arguments: {} });
  expect(r.isError).toBe(true);
  expect(first(r)).toContain('over');
  expect(calls).toBe(1);
  await client.callTool({ name: 'act', arguments: {} });
  expect(sessions).toBe(1);
});

test('two calls that both find the session gone open just one new one', async () => {
  const s = await service();
  const { client } = await connect(home({ url: s.url, token: 't0k' }));
  await client.callTool({ name: 'look', arguments: { query: 'pred' } });
  s.sessions.clear();
  const both = await Promise.all(['a', 'b'].map(query => client.callTool({ name: 'look', arguments: { query } })));
  expect(both.map(first)).toEqual(['našiel: a', 'našiel: b']);
  expect(s.events.filter(e => e === 'session')).toHaveLength(2);
});
