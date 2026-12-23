#!/usr/bin/env node
// The laptop's tools from a shell, for an agent or script whose session has no MCP connection to the service.
//   cu.mjs tools                    names and parameters
//   cu.mjs summary                  the short summary that goes with the user's messages
//   cu.mjs TOOL '{"json":"args"}'   calls one tool; images are written to $CU_OUT (default: current folder)
//   cu.mjs stop                     ends the connection
// A small process in the background keeps one connection open, because places in a picture belong to the session that
// saw it. It ends after 30 minutes without a call. URL and token come from the plugin's settings and are never printed.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { homedir, userInfo } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { endpoint, loadSettings } from '../../plugin/scripts/settings.mjs';

const IDLE_MS = 30 * 60_000, CALL_MS = 180_000;
const settings = loadSettings();
if (!settings) fail('Chýba nastavenie: doplň url a token do súboru ~/.config/computer-use/client.json');
// Another address, token or CU_NAME gets its own connection. The folder is readable by the user only.
const key = createHash('sha256').update(`${settings.url}\n${settings.token}\n${process.env.CU_NAME ?? ''}`).digest('hex').slice(0, 16);
const dir = join(process.env.XDG_RUNTIME_DIR ?? join(homedir(), '.cache'), 'computer-use');
const place = process.platform === 'win32' ? `\\\\.\\pipe\\computer-use-${userInfo().username}-${key}` : join(dir, `${key}.sock`);
const [what, args] = process.argv.slice(2);

if (what === '--serve') await serve();
else if (!what) fail('Použitie: cu.mjs tools | summary | stop | NÁSTROJ \'{"json":"…"}\'');
else if (what === 'summary') {
  const res = await fetch(endpoint(settings.url, '/context'), { headers: { authorization: `Bearer ${settings.token}` }, redirect: 'manual', signal: AbortSignal.timeout(5000) }).catch(() => fail('Služba na notebooku neodpovedá.'));
  if (!res.ok) fail(`Služba odpovedala HTTP ${res.status}.`);
  console.log((await res.text()) || '(nič)');
} else await call();

function fail(text) { console.error(text); process.exit(1); }

async function call() {
  let input = {};
  try { if (args) input = JSON.parse(args); } catch (e) { fail(`Argumenty nie sú JSON: ${e.message}`); }
  let socket = await open();
  if (!socket) {
    if (what === 'stop') return;
    spawn(process.execPath, [fileURLToPath(import.meta.url), '--serve'], { detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 100 && !socket; i++) { await new Promise(r => setTimeout(r, 30)); socket = await open(); }
    if (!socket) fail('Pomocný proces sa nespustil.');
  }
  socket.write(`${JSON.stringify(what === 'stop' ? { stop: true } : what === 'tools' ? { method: 'tools/list', params: {} } : { method: 'tools/call', params: { name: what, arguments: input } })}\n`);
  let answer;
  for await (const line of createInterface({ input: socket })) { answer = JSON.parse(line); break; }
  socket.destroy();
  if (!answer) fail(what === 'stop' ? 'Spojenie je ukončené.' : 'Spojenie sa prerušilo. Nie je isté, či sa akcia vykonala.');
  if (answer.error) fail(answer.error.message);
  if (what === 'tools') { for (const t of answer.result.tools) console.log(`${t.name}\n  ${t.description}\n  ${JSON.stringify(t.inputSchema)}\n`); return; }
  let n = 0;
  for (const part of answer.result.content ?? []) {
    if (part.type !== 'image') { console.log(part.text ?? JSON.stringify(part)); continue; }
    const file = join(process.env.CU_OUT ?? process.cwd(), `cu-${Date.now()}${n++ ? `-${n}` : ''}.${part.mimeType === 'image/png' ? 'png' : 'jpg'}`);
    writeFileSync(file, Buffer.from(part.data, 'base64'), { mode: 0o600 });
    console.log(`[obrázok: ${file}]`);
  }
  if (answer.result.isError) process.exitCode = 1;
}

function open() {
  return new Promise(done => { const s = connect(place); s.once('connect', () => done(s)); s.once('error', () => done(null)); });
}

/** The background process: one MCP bridge, one request after another from any number of callers. */
async function serve() {
  const bridge = spawn(process.execPath, [fileURLToPath(new URL('../../plugin/scripts/mcp-bridge.mjs', import.meta.url))], { stdio: ['pipe', 'pipe', 'ignore'] });
  const waiting = new Map();
  let id = 0;
  const send = m => bridge.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  const ask = (method, params) => new Promise(done => {
    const mine = ++id, timer = setTimeout(() => { waiting.delete(mine); done({ error: { message: 'Služba neodpovedala včas. Nie je isté, či sa akcia vykonala.' } }); }, CALL_MS);
    waiting.set(mine, m => { clearTimeout(timer); done(m.error ? { error: m.error } : { result: m.result }); });
    send({ id: mine, method, params });
  });
  createInterface({ input: bridge.stdout }).on('line', line => {
    let m; try { m = JSON.parse(line); } catch { return; }
    if (m.method && m.id !== undefined) send({ id: m.id, error: { code: -32601, message: 'not supported' } });
    else if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  });
  const ready = ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cu', version: '0.1.0' } }).then(() => send({ method: 'notifications/initialized' }));
  const end = () => { if (process.platform !== 'win32') rmSync(place, { force: true }); bridge.stdin.end(); setTimeout(() => process.exit(0), 1500).unref(); server.close(); };
  bridge.on('exit', () => process.exit(0));
  let idle = setTimeout(end, IDLE_MS);
  const server = createServer(s => {
    s.on('error', () => {});
    createInterface({ input: s }).on('line', async line => {
      clearTimeout(idle); idle = setTimeout(end, IDLE_MS);
      let q; try { q = JSON.parse(line); } catch { return s.end(); }
      if (q.stop) { s.end(); return end(); }
      await ready;
      s.end(`${JSON.stringify(await ask(q.method, q.params))}\n`);
    });
  });
  if (process.platform !== 'win32') { mkdirSync(dir, { recursive: true, mode: 0o700 }); if (!(await open())) rmSync(place, { force: true }); }
  server.on('error', () => { bridge.kill(); process.exit(0); }); // another one was faster
  server.listen(place);
}
