import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { startDriver, type Driver } from '../../src/engine/driver.ts';

// A tiny program that behaves like `cua-driver serve`: reads port and token from the environment and answers `initialize`.
const PROGRAM = `#!${process.execPath}
const http = require('node:http');
console.error('token is ' + process.env.CUA_DRIVER_RS_MCP_HTTP_TOKEN);
console.error('env ' + JSON.stringify([process.env.DO_NOT_TRACK, process.env.CUA_DRIVER_RS_TELEMETRY_ENABLED, process.env.CUA_DRIVER_LEFTOVER ?? null, process.argv.slice(2)]));
if (process.argv.includes('die')) { console.error('another daemon is running'); process.exit(3); }
if (process.argv.includes('mute')) setInterval(() => {}, 1000);
else setTimeout(() => http.createServer((q, s) => {
  if (q.headers.authorization !== 'Bearer ' + process.env.CUA_DRIVER_RS_MCP_HTTP_TOKEN) { s.writeHead(401); return s.end('{}'); }
  let b = ''; q.on('data', d => b += d).on('end', () => { const m = JSON.parse(b);
    s.writeHead(200, { 'Mcp-Session-Id': 'a' }); s.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: {} })); });
}).listen(+process.env.CUA_DRIVER_RS_MCP_HTTP_PORT, '127.0.0.1'), 100);
`;
let dir: string, path: string, sha256: string, d: Driver | undefined, lines: string[];
const log = (l: string) => { lines.push(l); };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cu-')); path = join(dir, 'driver.cjs'); lines = []; d = undefined;
  writeFileSync(path, PROGRAM, { mode: 0o755 });
  sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
});
afterEach(async () => { await d?.kill(); rmSync(dir, { recursive: true, force: true }); });
const exists = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('waits until the driver answers and leaves no process behind', async () => {
  process.env.CUA_DRIVER_LEFTOVER = 'x';
  try { d = await startDriver({ path, sha256, log }); } finally { delete process.env.CUA_DRIVER_LEFTOVER; }
  expect(d.alive()).toBe(true);
  expect(d.token).toMatch(/^[0-9a-f]{64}$/);
  await d.kill();
  expect([d.alive(), exists(d.pid)]).toEqual([false, false]);
  expect(lines.some(l => l.includes('["1","0",null,["serve","--no-overlay"]]'))).toBe(true);
});
test('the driver is tied to our process, or it does not stay', async () => {
  const tied: number[] = [];
  d = await startDriver({ path, sha256, log, tie: pid => { tied.push(pid); } });
  expect(tied).toEqual([d.pid]);
  await d.kill();
  await expect(startDriver({ path, sha256, log, tie: pid => { tied.push(pid); throw new Error('error 5'); } })).rejects.toThrow('error 5');
  expect(tied.map(exists)).toEqual([false, false]);
});
test('our own environment, which opened programs inherit, never holds the token or port', async () => {
  d = await startDriver({ path, sha256, log });
  expect(Object.entries(process.env).filter(([k, v]) => /^CUA_/i.test(k) || v?.includes(d!.token))).toEqual([]);
});
test('never logs the token', async () => {
  d = await startDriver({ path, sha256, log });
  expect(lines.some(l => l.includes('token is ***'))).toBe(true);
  expect(lines.join('\n')).not.toContain(d.token);
});
test('refuses a file that is not the pinned build', async () => {
  await expect(startDriver({ path, log })).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('pinned') });
  await expect(startDriver({ path: path + 'x', log })).rejects.toMatchObject({ code: 'failed' });
  expect(lines).toEqual([]);
});
test('refuses a port somebody else listens on', async () => {
  const s = net.createServer().listen(0, '127.0.0.1');
  await new Promise(r => s.once('listening', r));
  await expect(startDriver({ path, sha256, log, port: (s.address() as net.AddressInfo).port })).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('in use') });
  s.close();
});
test('says why the driver ended early', async () => {
  await expect(startDriver({ path, sha256, log, args: ['die'] })).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('another daemon') });
});
test('a driver that never answers is a timeout and is killed', async () => {
  const before = Date.now();
  await expect(startDriver({ path, sha256, log, args: ['mute'], startTimeoutMs: 300 })).rejects.toMatchObject({ code: 'timeout' });
  expect(Date.now() - before).toBeLessThan(3000);
});
