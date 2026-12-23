// Wraps a script for the driver's sandbox so that it can reach one window only. The sandbox itself offers launching programs,
// every window and foreground input; none of that may be reachable from `script`.
// Checked on the real driver: the user's code sees no `cua`, no global object and no way to compile code from text.

import { isExplorer } from '../privacy/starts.ts';

/** What is wrong with the code, or null. The code is only parsed here, never run. */
export function scriptProblem(code: string): string | null {
  // Old-style HTML comments are read differently by different engines, so they could hide code from this check.
  if (/<!--|-->/.test(code)) return 'HTML comment marks are not allowed in a script';
  // It must be a complete function body by itself. Otherwise it could close our wrapper and continue outside it.
  try { new AsyncFunction('app', 'sleep', `"use strict";\n${code}\n`); return null; }
  catch (e) { return `the script does not parse: ${(e as Error).message}`; }
}
const AsyncFunction = (async () => {}).constructor as new (...a: string[]) => unknown;

const base = (app: string) => app.toLowerCase().replace(/\.exe$/, '');
/** Programs that keep other documents open as tabs. Their names must not reach a script, and unlike in a browser nothing marks where the current document ends. */
const TABBED = new Set(['notepad', 'notepad++', 'code', 'cursor', 'sublime_text', 'windowsterminal', 'acrobat', 'acrord32', 'onenote']);
/** Here a tab is a part of the program or of the same document: ribbon, sheets, pages of settings. Any other program with several tabs is refused. */
const OWN_TABS = new Set(['winword', 'excel', 'powerpnt', 'taskmgr', 'mspaint', 'charmap']);
export const NO_SCRIPT = 'script does not work in programs that show other documents as tabs; use act';
/** Also Explorer, where a script could start a file. */
export const noScript = (app: string): string | null => hasDocumentTabs(app) ? NO_SCRIPT : isExplorer(app) ? 'script does not work in Explorer, because it could start a file; use act, and open with a path' : null;
export const hasDocumentTabs = (app: string): boolean => TABBED.has(base(app));

/** What the wrapper printed: the lines of the script, and the address of every page it has read. */
export function readOutput(lines: unknown): { lines: string[]; urls: string[] } {
  const all = Array.isArray(lines) ? lines.map(String) : [], of = (k: string) => all.filter(l => l.startsWith(k)).map(l => l.slice(1));
  return { lines: of('L'), urls: of('U') };
}

/** Shared by all programs of window: argument checks, and errors that carry a code but never the driver's text, which can list other names. */
const COMMON = `
  const need = (ok, what) => { if (!ok) throw new TypeError(what); };
  const pick = (o, keys) => { const out = {}; for (const k of keys) { const v = o ? o[k] : undefined; if (v !== undefined) { need(['string', 'number', 'boolean'].includes(typeof v), k + ' has a wrong type'); out[k] = v; } } return out; };
  // The driver writes null for what a row does not have. In an argument of the script null stays a mistake.
  const ROW = ['role', 'label', 'value', 'enabled', 'selected', 'element_token'];
  const row = e => pick(e, ROW.filter(k => e[k] !== null));
  const token = /^s[0-9a-f]+:[0-9]+$/i;
  const key = k => { need(typeof k === 'string' && !/^(win|windows|meta|super|cmd|command|lwin|rwin)$/i.test(k.trim()), 'this key is not allowed'); return k; };
  const say = t => typeof t === 'string' ? t : t && t.name ? '"' + t.name + '"' : t && t.text ? '"' + t.text + '"' : 'the window';
  const fail = (what, t, code) => { const e = new Error(what + ' on ' + say(t) + ' failed: ' + code); e.code = code; return e; };
  const run = async (what, t, job) => { try { return await job(); } catch (e) { const c = e && e.code; throw fail(what, t, typeof c === 'string' && /^[a-z_]{1,40}$/.test(c) ? c : 'error'); } };
  // Everything that leaves goes through these two lines: U is the address of a page that was read, L a line of the script.
  // The driver keeps 200 lines and 32 kB. Addresses can use 24 kB of it and the script 8 kB, so that it cannot push an address out.
  const print = console.log.bind(console), seen = new Set();
  const visit = u => { if (seen.has(u)) return; if (seen.size >= 40) throw fail('getState', null, 'too_many_pages'); seen.add(u); print('U' + u.slice(0, 200)); };
  let left = 100, room = 8000;
  const show = v => { if (typeof v === 'string') return v; try { return JSON.stringify(v) ?? String(v); } catch { return '?'; } };
  const log = (...a) => { const t = a.map(show).join(' ').slice(0, Math.min(1900, Math.floor(room / 3))); if (left-- > 0 && t) { room -= t.length + 2 * t.replace(/[\\x00-\\x7f]/g, '').length; print('L' + t); } };
  const nap = ms => c.sleep(Math.min(10000, Math.max(0, Number(ms) || 0)));`;

/**
 * Every read goes through rows, never through the driver's text: in a browser only rows of the page itself, so that the script never learns, not even
 * by asking, what other tabs are called; and nowhere the value of a password field.
 */
const READ = `
  const allowed = new Set();
  const rows = async max => {
    for (let i = 0; ; i++) {
      const s = await run('getState', null, () => r.getState({ include_screenshot: false, tree_format: 'elements', max_elements: max }));
      const el = Array.isArray(s.elements) ? s.elements : [], notes = Array.isArray(s.observations) ? s.observations : [], size = e => e.frame ? e.frame.w * e.frame.h : 0;
      let doc, inside = () => true;
      if (WEB) {
        for (const e of el) if (e.role === 'Document' && size(e) > 0 && (!doc || size(e) > size(doc))) doc = e;
        // A list that was cut may lack the page and show only a side panel, unless what we found is too large for that.
        if (doc && s.truncated && !(size(doc) * 2 > (s.window_bounds ? s.window_bounds.width * s.window_bounds.height : NaN))) { doc = undefined; max = 2000; }
        // Without its address nobody could judge later whether this page was private.
        if (!doc || typeof doc.value !== 'string' || !doc.value) { if (i < 13) { await nap(150); continue; } throw fail('getState', null, 'page_not_readable'); }
        visit(doc.value);
        const up = new Map(el.map(e => [e.element_index, e.parent_index]));
        inside = e => { let p = e.element_index ?? e.parent_index; for (let n = 0; p !== undefined && p !== null && n < 200; n++) { if (p === doc.element_index) return true; p = up.get(p); } return false; };
      } else if (!OWN_TABS && el.concat(notes).filter(e => e.role === 'TabItem').length > 1) throw fail('getState', null, 'other_tabs');
      const page = el.filter(inside), text = notes.filter(inside), top = doc ? doc.depth : 0;
      allowed.clear();
      for (const e of page) allowed.add(e.element_token);
      const clean = e => { const x = row(e); if (e.is_password || e.role === 'Document' && WEB) delete x.value; if (e.is_password && e.label === e.value) delete x.label; x.depth = e.depth - top; return x; };
      return { list: page.map(clean).concat(text.map(clean)), snapshot_id: s.snapshot_id, truncated: !!s.truncated };
    }
  };
  const low = v => String(v ?? '').toLowerCase();
  const find = (list, o) => {
    let hit = list.filter(e => (o.role === undefined || low(e.role) === low(o.role)) && (o.text === undefined || low(e.label).includes(low(o.text)) || low(e.value).includes(low(o.text))) && (o.value === undefined || low(e.value) === low(o.value)));
    if (o.name !== undefined) { const same = hit.filter(e => low(e.label) === low(o.name)); hit = same.length ? same : hit.filter(e => low(e.label).includes(low(o.name))); }
    return hit;
  };
  const strip = ({ depth, ...e }) => e;
  const on = async t => {
    if (typeof t === 'string') { need(token.test(t) && allowed.has(t), 'use a name or a ref from the last getState or query of this script'); return t; }
    need(t && typeof t === 'object' && !Array.isArray(t), 'use {name, role, nth} or a ref');
    const ref = t.element_token;
    if (typeof ref === 'string') return on(ref);
    const o = pick(t, ['name', 'role', 'nth']);
    need(o.name !== undefined || o.role !== undefined, 'use {name, role, nth} or a ref');
    for (let i = 0; ; i++) {
      const hit = find((await rows(2000)).list, o).filter(e => e.element_token);
      if (o.nth !== undefined ? hit[o.nth] : hit.length === 1) return hit[o.nth ?? 0].element_token;
      if (hit.length > 1) throw fail('find', o, 'ambiguous');
      if (i >= 8) throw fail('find', o, 'not_found');
      await nap(250);
    }
  };
  const getState = async o => {
    const a = pick(o, ['query', 'max_elements']), s = await rows(Math.min(2000, Number(a.max_elements) || 600));
    const list = a.query === undefined ? s.list : find(s.list, { text: a.query });
    return { tree: list.map(e => '  '.repeat(Math.max(0, e.depth)) + '- ' + (e.element_token ? '[' + e.element_token.split(':')[1] + '] ' : '') + e.role + (e.label ? ' ' + JSON.stringify(e.label) : '') + (e.value === undefined ? '' : ' [value=' + JSON.stringify(e.value) + ']') + (e.enabled === false ? ' [disabled]' : '')).join('\\n'), snapshot_id: s.snapshot_id, truncated: s.truncated };
  };
  const query = async o => find((await rows(2000)).list, pick(o, ['name', 'role', 'text'])).map(strip);
  const waitFor = async o => {
    const a = pick(o, ['name', 'role', 'text', 'gone', 'value', 'timeout_ms']), tries = Math.ceil(Math.min(10000, Number(a.timeout_ms) || 3000) / 250);
    for (let i = 0; ; i++) { if ((find((await rows(2000)).list, a).length > 0) !== !!a.gone) return true; if (i >= tries) throw fail('waitFor', a, 'not_found'); await nap(250); }
  };`;

const ACTIONS = `
  const act = (m, n) => async (t, ...a) => { const g = await on(t), rest = a.slice(0, n).map(String); await run(m, t, () => r[m](g, ...rest)); };
  const app = Object.freeze({
    getState, query, waitFor, sleep: nap,
    click: act('click', 0), doubleClick: act('doubleClick', 0), rightClick: act('rightClick', 0), setValue: act('setValue', 1),
    typeText: async (s, t) => { const text = String(s), g = t === undefined ? undefined : await on(t); await run('typeText', t, () => g === undefined ? r.typeText(text) : r.typeText(text, g)); },
    pressKey: async k => { key(k); await run('pressKey', null, () => r.pressKey(k)); },
    hotkey: async k => { need(Array.isArray(k), 'hotkey needs a list of keys'); const keys = k.map(key); await run('hotkey', null, () => r.hotkey(keys)); },
    scroll: async (t, d, n) => { need(['up', 'down', 'left', 'right'].includes(d), 'direction is up, down, left or right'); const g = await on(t); await run('scroll', t, () => r.scroll(g, d, Math.min(50, Math.max(1, Number(n) || 3)))); },
  });
  return [app, Object.freeze({ log, info: log, warn: log, error: log })];`;

/**
 * Everything the wrapper relies on is frozen before the user's code runs. Otherwise a replaced Array or iterator could watch what the wrapper filters out.
 * `page`: the window belongs to a browser, so the script may see only the web page in it.
 */
export function wrapScript(w: { pid: number; windowId: number; app?: string }, code: string, page = false): string {
  return `const [__app, __con] = ((r, c) => { const WEB = ${page}, OWN_TABS = ${OWN_TABS.has(base(w.app ?? ''))};${COMMON}${READ}${ACTIONS}
})(await cua.getApp({ pid: ${Number(w.pid)}, windowId: ${Number(w.windowId)} }), cua);
for (const f of [function () {}, async function () {}, function* () {}, async function* () {}]) Object.defineProperty(Object.getPrototypeOf(f), 'constructor', { value: undefined });
delete globalThis.Function; delete globalThis.eval;
// A hook of this engine that would be handed every error of the sandbox, with the driver's own text in it.
Object.defineProperty(Error, 'prepareStackTrace', { value: undefined, writable: false, configurable: false });
for (const x of [[][Symbol.iterator](), new Map().entries(), new Set().values(), ''[Symbol.iterator](), 'a'.matchAll(/a/g)]) for (let o = Object.getPrototypeOf(x); o && o !== Object.prototype; o = Object.getPrototypeOf(o)) Object.freeze(o);
// Errors must stay writable, or the sandbox could not fill in its own; but nobody may turn their fields into traps.
const lock = p => { if (!(p === Error.prototype || p instanceof Error)) return Object.freeze(p); Object.preventExtensions(p); for (const k of Reflect.ownKeys(p)) Object.defineProperty(p, k, { configurable: false }); };
for (const n of Object.getOwnPropertyNames(globalThis)) { const o = globalThis[n]; if (o && (typeof o === 'object' || typeof o === 'function') && o !== globalThis) { if (o.prototype) lock(o.prototype); Object.freeze(o); } }
Object.freeze(globalThis);
return await (async function (app, sleep, console, cua, globalThis, __app, __con, lock) { "use strict";
${code}
}).call(undefined, __app, __app.sleep, __con);`;
}
