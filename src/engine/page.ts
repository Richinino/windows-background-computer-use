// Page tools: the driver's DevTools connection. It exists only for a browser the driver started itself; his own browser is never attached.
import { EngineError } from '../contract.ts';
import type { PageRequest, PageResult, WindowRef } from '../contract.ts';
import type { McpClient, ToolResult } from './mcp.ts';

const SUPPORTED = new Set(['chrome.exe', 'msedge.exe', 'brave.exe', 'dia.exe']);
const SESSION = 'cu-page', MAX_PARTS = 8;
const NOT_CONNECTED = 'this browser is not connected to the page tools; use look and act, or open the address with app "agent-browser"';
type Bound = { target_id: string; tab_id: string };

export class PageTools {
  readonly #c: McpClient;
  #bound = new Map<number, Bound>();
  #used = false;
  constructor(c: McpClient) { this.#c = c; }

  #call(tool: string, args: Record<string, unknown>, timeoutMs = 20_000): Promise<ToolResult> { this.#used = true; return this.#c.call(tool, { ...args, session: SESSION }, timeoutMs); }

  /** Starts a separate browser with an empty profile that is thrown away with it. Returns its process id. */
  async launch(): Promise<number> {
    const r = await this.#call('browser_prepare', { allow_launch: true, profile: { mode: 'isolated_new' } }, 45_000);
    const pid = Number(r.data.prepared_pid);
    if (r.isError || !pid) throw new EngineError('failed', `the separate browser could not be started${code(r)}`);
    return pid;
  }
  /** Closes the browsers that `launch` started. */
  async end(): Promise<void> { if (this.#used) await this.#c.call('end_session', { session: SESSION }, 3000).catch(() => {}); }
  close(): void { this.#c.close(); }

  async run(w: WindowRef, r: PageRequest): Promise<PageResult> {
    const no = (reason: string): PageResult => ({ ok: false, text: '', reason });
    if (r.op === 'eval') return no('running code in a page is not supported');
    if (!SUPPORTED.has(w.app.toLowerCase())) return no(`the page tools do not work in ${w.app}; use look and act`);
    if (r.op === 'goto' && !/^https?:\/\//i.test(r.url ?? '')) return no('only http and https addresses can be opened');
    if ((r.op === 'click' || r.op === 'type') && !r.selector?.trim()) return no('the selector is missing');
    if (r.op === 'type' && r.text === undefined) return no('the text is missing');
    for (let again = false; ; again = true) {
      const t = await this.#bind(w);
      if (typeof t === 'string') return no(t);
      const out = await this.#do(t, r);
      if (out !== 'stale') return out;
      this.#bound.delete(w.windowId);
      if (again) return no('the connection to this tab was lost');
    }
  }

  async #bind(w: WindowRef): Promise<Bound | string> {
    const known = this.#bound.get(w.windowId);
    if (known) return known;
    const r = await this.#call('get_browser_state', { pid: w.pid, window_id: w.windowId });
    if (r.isError || r.data.status !== 'ok') return NOT_CONNECTED;
    if (r.data.mutation_allowed !== true) return 'the driver cannot tell for certain which page belongs to this window';
    const tabs: any[] = r.data.tabs ?? [], title = String(r.data.native_title ?? '');
    const front = tabs.filter(t => t.active === true), byTitle = tabs.filter(t => t.title && title.startsWith(t.title));
    const tab = front.length === 1 ? front[0] : tabs.length === 1 ? tabs[0] : byTitle.length === 1 ? byTitle[0] : undefined;
    if (!tab) return 'it is not clear which tab is in front';
    const b = { target_id: String(r.data.target_id), tab_id: String(tab.tab_id) };
    this.#bound.set(w.windowId, b);
    return b;
  }

  async #do(t: Bound, r: PageRequest): Promise<PageResult | 'stale'> {
    if (r.op === 'read') return this.#read(t, r.selector);
    if (r.op === 'goto') return answer(await this.#call('browser_navigate', { ...t, url: r.url }, 40_000), () => `now at ${r.url}`);
    const ref = await this.#find(t, r.selector!.trim(), r.op as 'click' | 'type');
    if (typeof ref !== 'string') return ref;
    if (ref === 'stale') return ref;
    const got = r.op === 'click' ? await this.#call('browser_click', { ...t, ref }) : await this.#call('browser_type', { ...t, ref, text: r.text, replace: true });
    return answer(got, d => `${d.effect === 'confirmed' ? 'done, effect confirmed' : 'sent, effect not verified'}${d.dialog?.present ? '; the page opened a dialog' : ''}`);
  }

  async #read(t: Bound, query?: string): Promise<PageResult | 'stale'> {
    const outline: string[] = [], refs: string[] = [], urls = new Set<string>();
    let head = '', next: unknown, more = false;
    for (let i = 0; i < MAX_PARTS; i++) {
      const r = await this.#call('get_browser_state', { ...t, snapshot_format: 'semantic_v2', ...(query ? { query } : {}), ...(next ? { continuation: next } : {}) });
      const bad = refusal(r);
      if (bad) return bad;
      const at = r.data.page?.url;
      // Without the address nobody could judge whether this page is private.
      if (typeof at !== 'string' || !at) return { ok: false, text: '', reason: 'the address of this page is not known, so its content is not shown' };
      urls.add(at);
      head ||= `${r.data.page?.title ?? ''}\n${r.data.page?.url ?? ''}`;
      if (r.data.outline) outline.push(String(r.data.outline));
      // Only the newest snapshot has valid references.
      refs.length = 0;
      for (const e of r.data.refs ?? []) if (e.name) refs.push(`${e.ref} ${e.role} "${e.name}"`);
      next = r.data.snapshot?.continuation;
      more = !!next;
      if (!next) break;
    }
    return { ok: true, text: [head, outline.join('\n'), more ? '(the page continues; read it with a selector to narrow it)' : '', refs.length ? `refs:\n${refs.join('\n')}` : ''].filter(Boolean).join('\n\n'), urls: [...urls] };
  }

  /** A selector is a ref from the last read, `#id`, or the visible name of the element. */
  async #find(t: Bound, sel: string, op: 'click' | 'type'): Promise<string | PageResult> {
    if (/^p[0-9a-z]+:\d+$/i.test(sel)) return sel;
    const byId = /^#([\w-]+)$/.exec(sel)?.[1];
    const r = await this.#call('get_browser_state', { ...t, ...(byId ? {} : { snapshot_format: 'semantic_v2', query: sel }) });
    const bad = refusal(r);
    if (bad) return bad;
    const all: any[] = r.data.refs ?? [], want = sel.toLowerCase();
    let hits: any[];
    if (byId) hits = all.filter(e => String(e.label ?? '').split(' ').includes(`id=${byId}`));
    else {
      const can = all.filter(e => e.name && (!Array.isArray(e.actions) || e.actions.includes(op) || op === 'click' && e.actions.includes('pointer')));
      hits = can.filter(e => e.name.toLowerCase() === want);
      if (!hits.length) hits = can.filter(e => e.name.toLowerCase().includes(want));
    }
    if (hits.length === 1) return String(hits[0].ref);
    const css = !byId && /[#.[\]>:=]/.test(sel) ? '; a selector is "#id", the visible name, or a ref from read' : '';
    return { ok: false, text: '', reason: hits.length ? `${hits.length} elements match ${sel}; use a ref from read` : `nothing matches ${sel}${css}` };
  }
}

const code = (r: ToolResult) => { const c = r.data.refusal?.code ?? r.data.code; return c && c !== 'tool_invocation_failed' ? ` (${c})` : ''; };
function refusal(r: ToolResult): PageResult | 'stale' | null {
  if (!r.isError && r.data.status !== 'refused') return null;
  const c = String(r.data.refusal?.code ?? '');
  if (['browser_binding_stale', 'browser_tab_not_found', 'browser_reconnect_exhausted'].includes(c)) return 'stale';
  return { ok: false, text: '', reason: `the browser refused this${code(r)}` };
}
const answer = (r: ToolResult, text: (d: Record<string, any>) => string): PageResult | 'stale' => refusal(r) ?? { ok: true, text: text(r.data) };
