import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll } from 'vitest';

export const PLUGIN = fileURLToPath(new URL('../../plugin/', import.meta.url));
export const HOOK = join(PLUGIN, 'scripts', 'context-hook.mjs');
export const BRIDGE = join(PLUGIN, 'scripts', 'mcp-bridge.mjs');

const cleanups: (() => unknown)[] = [];
// At the end of the file, not after each test: tests that run side by side would close each other's servers.
afterAll(async () => { for (const c of cleanups.splice(0).reverse()) await c(); });
export const cleanup = (c: () => unknown) => { cleanups.push(c); };

/** A throw-away home folder, optionally with a client settings file. */
export function home(client?: string | object): string {
  const dir = mkdtempSync(join(tmpdir(), 'cu-plugin-'));
  cleanup(() => rmSync(dir, { recursive: true, force: true }));
  if (client !== undefined) {
    mkdirSync(join(dir, '.config', 'computer-use'), { recursive: true });
    writeFileSync(join(dir, '.config', 'computer-use', 'client.json'), typeof client === 'string' ? client : JSON.stringify(client), { mode: 0o600 });
  }
  return dir;
}

/** Environment without anything of the person running the tests. */
export function env(dir: string, extra: Record<string, string> = {}): Record<string, string> {
  const base: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: dir, USERPROFILE: dir };
  if (process.env.SystemRoot) base.SystemRoot = process.env.SystemRoot;
  return { ...base, ...extra };
}

export type Seen = { method: string; url: string; headers: http.IncomingHttpHeaders };
export async function serve(handler: (req: http.IncomingMessage, res: http.ServerResponse) => unknown, port = 0) {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method!, url: req.url!, headers: req.headers });
    handler(req, res);
  });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', r));
  const close = () => new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); });
  cleanup(close);
  const p = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${p}`, port: p, seen, close };
}

/** An address where nothing listens. */
export async function refused(): Promise<string> {
  const s = await serve(() => {});
  await s.close();
  return s.url;
}

export type Run = { code: number | null; stdout: string; stderr: string; ms: number };
/** The hook's stdin for a prompt in a session without history. */
export const prompt = (dir: string, text: string, more: object = {}) =>
  JSON.stringify({ hook_event_name: 'UserPromptSubmit', prompt: text, transcript_path: join(dir, 'transcript.jsonl'), cwd: dir, ...more });

/** `deadline: false` leaves the hook's real time limit; otherwise it gets a long one, so that a busy machine does not decide the result. */
export function runHook(dir: string, o: { extra?: Record<string, string>; input?: string; deadline?: false } = {}): Promise<Run> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const patient: Record<string, string> = o.deadline === false ? {} : { COMPUTER_USE_DEADLINE_MS: '3000' };
    // By default: a message the user types into a terminal.
    const terminal = { CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_SESSION_ATTENDED: '1' };
    const child = spawn(process.execPath, [HOOK], { env: env(dir, { ...terminal, ...patient, ...o.extra }) });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8').on('data', d => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', d => { stderr += d; });
    child.stdin.on('error', e => { stderr += `stdin: ${e.message}`; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr, ms: performance.now() - started }));
    child.stdin.end(o.input ?? prompt(dir, 'čo je toto?'));
  });
}

export const text = (res: http.ServerResponse, body: string | Buffer, status = 200, type = 'text/plain; charset=utf-8') =>
  res.writeHead(status, { 'content-type': type, 'content-length': Buffer.byteLength(body) }).end(body);
