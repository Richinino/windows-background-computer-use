// Minimal MCP client for the driver's loopback HTTP endpoint. One keep-alive connection, one request at a time:
// the driver ties element references and "what changed" baselines to the connection, so two of them must not share work.
import http from 'node:http';
import { EngineError } from '../contract.ts';

export type ToolResult = {
  text: string;
  images: Uint8Array[];
  data: Record<string, any>;
  isError: boolean;
};
export const PROTOCOL = '2025-06-18';
const HOST = '127.0.0.1';

type Reply = { status: number; body: string; session: string | undefined };

export class McpClient {
  readonly #port: number;
  readonly #token: string;
  readonly #agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  #session: string | undefined;
  #id = 0;
  #tail: Promise<unknown> = Promise.resolve();
  #closed = false;

  constructor(port: number, token: string) { this.#port = port; this.#token = token; }

  /** Performs the MCP handshake. Called on demand by `call`, so it is only needed to test that the driver answers. */
  connect(timeoutMs = 5000): Promise<void> { return this.#queue(() => this.#handshake(timeoutMs)); }

  call(tool: string, args: Record<string, unknown>, timeoutMs = 20_000): Promise<ToolResult> {
    return this.#queue(async () => {
      if (!this.#session) await this.#handshake(timeoutMs);
      const params = { name: tool, arguments: args };
      let r = await this.#rpc('tools/call', params, timeoutMs);
      if (r.status === 404) { // The driver forgot the session and ran nothing, so repeating is safe.
        await this.#handshake(timeoutMs);
        r = await this.#rpc('tools/call', params, timeoutMs);
      }
      return toolResult(this.#result(r, tool));
    });
  }

  /** Ends the driver-side session of this connection. */
  close(): void { this.#closed = true; this.#agent.destroy(); }

  #queue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(() => {
      if (this.#closed) throw new EngineError('not_running', 'connection to the driver is closed');
      return job();
    });
    this.#tail = run.catch(() => {});
    return run;
  }

  async #handshake(timeoutMs: number): Promise<void> {
    this.#session = undefined;
    const r = await this.#rpc('initialize', {
      protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'computer-use', version: '0' },
    }, timeoutMs);
    this.#result(r, 'initialize');
    if (!r.session) throw new EngineError('failed', 'driver opened no session');
    this.#session = r.session;
    await this.#rpc('notifications/initialized', undefined, timeoutMs, true);
  }

  #rpc(method: string, params: unknown, timeoutMs: number, notify = false): Promise<Reply> {
    return this.#post({ jsonrpc: '2.0', ...(notify ? {} : { id: ++this.#id }), method, ...(params === undefined ? {} : { params }) }, timeoutMs);
  }

  #result(r: Reply, what: string): any {
    let j: any;
    try { j = JSON.parse(r.body); } catch { throw new EngineError('failed', `${what}: HTTP ${r.status}, answer is not JSON`); }
    if (j?.error) throw new EngineError('failed', `${what}: ${String(j.error.message ?? 'driver error').slice(0, 300)}`);
    if (r.status !== 200 || !j?.result) throw new EngineError('failed', `${what}: HTTP ${r.status}`);
    return j.result;
  }

  #post(message: unknown, timeoutMs: number): Promise<Reply> {
    const body = Buffer.from(JSON.stringify(message));
    return new Promise((resolve, reject) => {
      const headers: http.OutgoingHttpHeaders = {
        Authorization: `Bearer ${this.#token}`, 'Content-Type': 'application/json', 'Content-Length': body.length,
        Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': PROTOCOL,
      };
      if (this.#session) headers['Mcp-Session-Id'] = this.#session;
      const req = http.request({ host: HOST, port: this.#port, path: '/mcp', method: 'POST', agent: this.#agent, headers }, res => {
        const parts: Buffer[] = [];
        res.on('data', (d: Buffer) => parts.push(d));
        res.on('error', fail);
        res.on('end', () => {
          clearTimeout(timer);
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(parts).toString('utf8'), session: header(res.headers['mcp-session-id']) });
        });
      });
      const timer = setTimeout(
        () => { req.destroy(new EngineError('timeout', `driver did not answer within ${timeoutMs} ms; the call may still have taken effect`)); },
        timeoutMs);
      const fail = (e: Error) => {
        clearTimeout(timer);
        reject(e instanceof EngineError ? e : new EngineError('not_running', `driver connection failed: ${(e as NodeJS.ErrnoException).code ?? e.message}`));
      };
      req.on('error', fail);
      req.end(body);
    });
  }
}

const header = (v: string | string[] | undefined) => Array.isArray(v) ? v[0] : v;

function toolResult(r: any): ToolResult {
  const content: any[] = Array.isArray(r.content) ? r.content : [];
  return {
    text: content.filter(c => c?.type === 'text').map(c => String(c.text ?? '')).join('\n'),
    images: content.filter(c => c?.type === 'image').map(c => new Uint8Array(Buffer.from(String(c.data ?? ''), 'base64'))),
    data: r.structuredContent && typeof r.structuredContent === 'object' ? r.structuredContent : {},
    isError: r.isError === true,
  };
}
