// Stand-in for the driver's HTTP endpoint: same session, auth and status rules as Cua Driver 0.84.1, answers come from the test.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Call = { tool: string; args: any; connection: number };
export type Answer = { text?: string; data?: unknown; png?: Uint8Array; isError?: boolean };
export type Handler = (tool: string, args: any) => Answer | Promise<Answer>;

export class StubDriver {
  calls: Call[] = [];
  connections = 0;
  initialized = 0;
  protocolHeaders = new Set<string>();
  sessions = new Set<string>();
  handler: Handler;
  readonly token: string;
  #server: http.Server;

  constructor(handler: Handler, token = 'secret-token') {
    this.handler = handler;
    this.token = token;
    const ids = new WeakMap<object, number>();
    this.#server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const d of req) raw += d;
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        const s = body === null ? '' : JSON.stringify(body);
        res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(s), ...headers });
        res.end(s);
      };
      if (req.headers.authorization !== `Bearer ${this.token}`) return send(401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Authentication required' } });
      const m = JSON.parse(raw);
      this.protocolHeaders.add(String(req.headers['mcp-protocol-version']));
      if (m.method === 'initialize') {
        const id = `s${++this.initialized}`;
        this.sessions.add(id);
        return send(200, { jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: {}, serverInfo: { name: 'cua-driver', version: '0.84.1' } } }, { 'Mcp-Session-Id': id });
      }
      if (m.id === undefined) return send(202, null);
      if (!this.sessions.has(String(req.headers['mcp-session-id']))) return send(404, { jsonrpc: '2.0', id: m.id, error: { code: -32600, message: 'Unknown MCP session; send initialize again' } });
      this.calls.push({ tool: m.params.name, args: m.params.arguments, connection: ids.get(req.socket) ?? 0 });
      const a = await this.handler(m.params.name, m.params.arguments);
      const content: unknown[] = [];
      if (a.text !== undefined) content.push({ type: 'text', text: a.text });
      if (a.png) content.push({ type: 'image', mimeType: 'image/png', data: Buffer.from(a.png).toString('base64') });
      send(200, { jsonrpc: '2.0', id: m.id, result: { content, ...(a.data === undefined ? {} : { structuredContent: a.data }), ...(a.isError ? { isError: true } : {}) } });
    });
    this.#server.on('connection', s => ids.set(s, ++this.connections));
  }
  async listen(port = 0): Promise<number> {
    await new Promise<void>(r => this.#server.listen(port, '127.0.0.1', r));
    return (this.#server.address() as AddressInfo).port;
  }
  /** Like a driver that dies in the middle of a call. */
  dropConnections(): void { this.#server.closeAllConnections(); }
  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise(r => this.#server.close(r));
  }
  tools(name: string): any[] { return this.calls.filter(c => c.tool === name).map(c => c.args); }
}
