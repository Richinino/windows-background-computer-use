// The plugin's MCP server: passes messages between Claude Code (stdio) and the service on the laptop
// (streamable HTTP at <url>/mcp). It exists so that the URL and token come from the same settings file as the
// hook's, the token never follows a redirect, and a sleeping laptop does not leave the session without the tools.
import { createInterface } from 'node:readline';
import { endpoint, loadSettings } from './settings.mjs';

// Both variables are for tests.
const RETRY_MS = Number(process.env.COMPUTER_USE_RETRY_MS) || 10_000;
const QUICK_MS = Number(process.env.COMPUTER_USE_QUICK_MS) || 3000; // for all but tool calls, which may wait for the user
const SERVER = { name: 'computer-use', version: '0.1.0' };

const OFFLINE = 'Služba na notebooku neodpovedá. Notebook asi spí alebo je služba vypnutá.';
const CUT = 'Spojenie so službou na notebooku sa prerušilo. Nie je isté, či sa akcia vykonala: over to pohľadom na okno.';
const NO_SETTINGS = 'Chýba nastavenie: doplň url a token do súboru ~/.config/computer-use/client.json';
const BAD_TOKEN = 'Služba na notebooku neprijala token. Skontroluj token v ~/.config/computer-use/client.json';

class ServiceError extends Error {
  /** @param {'offline' | 'cut' | 'refused'} kind */
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

let hello; // the client's initialize parameters, needed again after the service restarts
let session; // { id, protocol } once the service has accepted us
let connecting;
let lost = false; // we had a session and it is gone: the tool list may have changed
let watch;
const inflight = new Map(); // request id -> AbortController

const send = message => process.stdout.write(`${JSON.stringify(message)}\n`);
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, message) => send({ jsonrpc: '2.0', id, error: { code: -32000, message } });

/** One POST or DELETE. The settings are read every time, so a new token or address needs no restart. */
async function http(message, { signal, method = 'POST' } = {}) {
  const settings = loadSettings();
  if (!settings) throw new ServiceError('refused', NO_SETTINGS);
  const headers = { authorization: `Bearer ${settings.token}`, accept: 'application/json, text/event-stream' };
  if (message) headers['content-type'] = 'application/json';
  const used = session;
  if (used?.id) headers['mcp-session-id'] = used.id;
  if (used?.protocol) headers['mcp-protocol-version'] = used.protocol;
  let res;
  try {
    res = await fetch(endpoint(settings.url, '/mcp'), {
      method, headers, signal, redirect: 'manual', body: message && JSON.stringify(message),
    });
  } catch {
    throw new ServiceError('offline', OFFLINE);
  }
  if (res.ok) return res;
  res.body?.cancel().catch(() => {});
  if (res.status === 404 && used) { // the service no longer knows this session
    if (session === used) {
      session = undefined;
      lost = true; // it was restarted, so its tools may be different now
    }
    return null;
  }
  if (res.status === 401 || res.status === 403) throw new ServiceError('refused', BAD_TOKEN);
  if (res.status >= 500) throw new ServiceError('offline', OFFLINE);
  throw new ServiceError('refused', `Služba na notebooku odmietla požiadavku (HTTP ${res.status}).`);
}

/** The JSON-RPC messages in a response, whether it is plain JSON or an event stream. */
async function* messages(res) {
  if (res.status === 202 || !res.body) return;
  if (!res.headers.get('content-type')?.startsWith('text/event-stream')) {
    const body = await res.text();
    if (body) yield* [JSON.parse(body)].flat();
    return;
  }
  let buffer = '', data = [];
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split(/\r\n|\n|\r(?!$)/);
    buffer = lines.pop();
    for (const line of lines) {
      if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5));
      else if (line === '' && data.length) {
        const payload = data.join('\n');
        data = [];
        if (payload) yield JSON.parse(payload);
      }
    }
  }
}

/** Sends initialize and returns the service's answer. */
async function handshake(id) {
  session = undefined;
  try {
    const signal = AbortSignal.timeout(QUICK_MS);
    const res = await http({ jsonrpc: '2.0', id, method: 'initialize', params: hello }, { signal });
    for await (const m of messages(res)) {
      if (m.id !== id) continue;
      if (m.error) throw new ServiceError('refused', m.error.message);
      session = { id: res.headers.get('mcp-session-id') ?? undefined, protocol: m.result.protocolVersion };
      const note = await http({ jsonrpc: '2.0', method: 'notifications/initialized' }, { signal });
      note?.body?.cancel().catch(() => {});
      return m;
    }
    throw new ServiceError('offline', OFFLINE);
  } catch (e) {
    session = undefined;
    throw e instanceof ServiceError ? e : new ServiceError('offline', OFFLINE);
  }
}

/** The service answers again: stop looking, and have the client read the tool list anew if it may be stale. */
function recovered() {
  clearInterval(watch);
  watch = undefined;
  if (lost) send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
  lost = false;
}

/** A session with the service, opened now if there is none. Calls made at the same time share one attempt. */
function connect() {
  if (session) return Promise.resolve();
  connecting ??= handshake('computer-use-bridge')
    .then(recovered)
    .finally(() => { connecting = undefined; });
  return connecting;
}

/** After an empty tool list: look for the service now and then. An old session may still be good. */
function waitForService() {
  lost = true;
  watch ??= setInterval(async () => {
    try {
      if (session) {
        const res = await http({ jsonrpc: '2.0', id: 'computer-use-bridge', method: 'ping' }, { signal: AbortSignal.timeout(QUICK_MS) });
        res?.body?.cancel().catch(() => {});
        if (res) return recovered();
      }
      await connect();
    } catch {}
  }, RETRY_MS);
}

/** Forwards one message and writes whatever comes back. */
async function forward(message, signal) {
  const isRequest = message.id !== undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    await connect();
    try {
      const res = await http(message, { signal });
      if (res === null) continue; // unknown session: nothing was run, so it is safe to send again in a new one
      let answered = false;
      for await (const m of messages(res)) {
        if (m.id === message.id && m.method === undefined) answered = true;
        send(m);
      }
      if (isRequest && !answered) throw new Error('no answer');
      return;
    } catch (e) {
      if (signal.aborted || e.kind === 'refused') throw e;
      // It may have reached the service. The session is kept: a new one would find the old one still in control.
      throw new ServiceError('cut', CUT);
    }
  }
  throw new ServiceError('refused', OFFLINE);
}

async function request({ id, method, params }, message) {
  if (method === 'initialize') {
    hello = params;
    try {
      return send(await handshake(id));
    } catch (e) {
      if (e.kind !== 'offline') return fail(id, e.message);
      // Start anyway, without tools: they appear when the laptop answers.
      lost = true;
      return reply(id, { protocolVersion: params.protocolVersion, capabilities: { tools: { listChanged: true } }, serverInfo: SERVER });
    }
  }
  const abort = new AbortController();
  inflight.set(id, abort);
  const quick = method !== 'tools/call';
  try {
    await forward(message, quick ? AbortSignal.any([abort.signal, AbortSignal.timeout(QUICK_MS)]) : abort.signal);
  } catch (e) {
    if (abort.signal.aborted) return; // cancelled by the client, which expects no answer
    const text = e instanceof ServiceError ? e.message : OFFLINE;
    if (method === 'tools/list' && e.kind !== 'refused') {
      waitForService();
      reply(id, { tools: [] });
    } else if (method === 'tools/call') reply(id, { content: [{ type: 'text', text }], isError: true });
    else if (method === 'ping') reply(id, {});
    else fail(id, text);
  } finally {
    inflight.delete(id);
  }
}

async function notification(message) {
  if (message.method === 'notifications/initialized') return; // handshake() has sent its own
  if (!session) return;
  if (message.method === 'notifications/cancelled') inflight.get(message.params?.requestId)?.abort();
  try {
    const res = await http(message, { signal: AbortSignal.timeout(QUICK_MS) });
    res?.body?.cancel().catch(() => {});
  } catch {}
}

let ready = Promise.resolve(); // nothing may overtake initialize
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  // We ask the service nothing through its own requests, so answers from the client have nowhere to go.
  if (typeof message?.method !== 'string') return;
  const run = () => (message.id === undefined ? notification(message) : request(message, message));
  const done = ready.then(run).catch(e => process.stderr.write(`computer-use: ${e.name}\n`));
  if (message.method === 'initialize') ready = done;
});

/** Frees the controller's place on the service, then leaves. Claude Code on Windows waits about 300 ms. */
async function leave() {
  clearInterval(watch);
  if (session?.id) await http(undefined, { method: 'DELETE', signal: AbortSignal.timeout(200) }).catch(() => {});
  process.exit(0);
}
input.on('close', leave);
process.on('SIGTERM', leave);
process.on('SIGINT', leave);
process.stdout.on('error', leave);
