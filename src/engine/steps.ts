// Translates our steps into the driver's batch and the driver's answer into an honest outcome. Pure functions, no I/O.
import type { Check, Outcome, Rect, Step, StepReport, Target } from '../contract.ts';
import { showsTyped, type Rows } from './rows.ts';

export type DriverStep = Record<string, unknown>;
/** A window's state after a batch, as `get_window_state` returns it. */
export type State = Record<string, any>;

const REF = /^s[0-9a-f]+:\d+$/i;
const MAX_STEPS = 64, MAX_NOTCHES = 50;
const WIN_KEY = /^(win|windows|meta|super|cmd|command|lwin|rwin)$/i;

/** What is wrong with a step before anything is sent, or null. */
export function stepProblem(s: Step): string | null {
  const on = 'on' in s ? s.on : undefined;
  if (on && 'ref' in on && !REF.test(on.ref)) return `ref "${on.ref.slice(0, 40)}" is not complete; use the form s00000001:5 from the last read`;
  if (on && 'name' in on && !on.name.trim()) return 'the target name is empty';
  if (on && 'xImg' in on && !(Number.isFinite(on.xImg) && Number.isFinite(on.yImg) && on.xImg >= 0 && on.yImg >= 0)) return 'the image position is not valid';
  if (on && 'xImg' in on && (s.do === 'set' || s.do === 'type')) return `${s.do} needs a name or ref, not an image position`;
  if (s.do === 'key' && (!s.keys.length || s.keys.some(k => !k.trim()))) return 'no key given';
  if (s.do === 'key' && s.keys.some(k => WIN_KEY.test(k.trim()))) return 'the Windows key acts on the whole desktop, not on one window';
  if (s.do === 'scroll' && !(Number.isInteger(s.notches) && s.notches !== 0 && Math.abs(s.notches) <= MAX_NOTCHES)) return `notches must be a whole number from 1 to ${MAX_NOTCHES} or its negative`;
  for (const c of [s.waitFor, s.expect]) if (c && !Object.values(c)[0]?.trim()) return 'a check has no text';
  return null;
}
export const tooMany = (steps: Step[]) => steps.length > MAX_STEPS ? `at most ${MAX_STEPS} steps in one call` : null;
export const isPixel = (s: Step) => 'on' in s && s.on !== undefined && 'xImg' in s.on;

function target(t: Target): DriverStep {
  if ('ref' in t) return { element_token: t.ref };
  if ('xImg' in t) return { x: t.xImg, y: t.yImg };
  return { name: t.name, ...(t.role === undefined ? {} : { role: t.role }), ...(t.nth === undefined ? {} : { nth: t.nth }) };
}
function action(s: Step): DriverStep {
  const on = 'on' in s && s.on ? target(s.on) : {};
  switch (s.do) {
    case 'type': return { type_text: { ...on, text: s.text, literal: true } };
    case 'set': return { set_value: { ...on, value: s.value } };
    case 'key': return s.keys.length === 1 ? { press_key: { key: s.keys[0] } } : { hotkey: { keys: s.keys } };
    // Positive notches scroll up, like a real wheel.
    case 'scroll': return { scroll: { ...on, direction: s.notches > 0 ? 'up' : 'down', amount: Math.abs(s.notches) } };
    default: return { [s.do]: on };
  }
}
/** Names its window itself, whatever the driver takes as the current one. Checks are not part of it: we answer them, see checks.ts. */
export function toDriver(s: Step, w: { pid: number; windowId: number }): DriverStep {
  const [[tool, args]] = Object.entries(action(s)) as [[string, object]];
  return { [tool]: { ...args, pid: w.pid, window_id: w.windowId } };
}

/**
 * The element that the driver would find for a step that names it, from a read we already have, so that it need not read the window again.
 * Only when there is no doubt: one element has exactly this name (and exactly this role, if one is given), and the list is complete.
 */
export function tokenFor(s: Step, state: State): string | undefined {
  if (!('on' in s && s.on && 'name' in s.on) || s.on.nth !== undefined || state.truncated || state.elements_complete === false || !Array.isArray(state.elements)) return undefined;
  const low = (x: unknown) => String(x ?? '').trim().toLowerCase(), { name, role } = s.on;
  const same = state.elements.filter(e => low(e.label) === low(name) && (role === undefined || low(e.role) === low(role))), e = same[0];
  return low(name) && same.length === 1 && !e.display_only && e.frame?.w > 0 && e.frame?.h > 0 && typeof e.element_token === 'string' ? e.element_token : undefined;
}

// ---- reading a state ----
const BROWSERS = new Set(['samsunginternet.exe', 'chrome.exe', 'msedge.exe', 'brave.exe', 'opera.exe', 'vivaldi.exe', 'chromium.exe', 'dia.exe', 'arc.exe', 'browser.exe']);
const ELECTRON = new Set(['orca.exe', 'code.exe', 'cursor.exe', 'discord.exe', 'slack.exe', 'obsidian.exe', 'notion.exe', 'claude.exe', 'chatgpt.exe',
  'remnote.exe', 'spotify.exe', 'teams.exe', 'ms-teams.exe', 'msedgewebview2.exe', 'signal.exe', 'figma.exe', 'github desktop.exe', 'githubdesktop.exe', 'postman.exe']);
const GECKO = new Set(['firefox.exe', 'librewolf.exe', 'waterfox.exe', 'zen.exe', 'floorp.exe']);
export const isGecko = (app: string) => GECKO.has(app.toLowerCase());
/** Programs whose windows show other pages' names around the page: tabs, bookmarks, history. */
export const isBrowser = (app: string) => BROWSERS.has(app.toLowerCase()) || isGecko(app);
/** Programs that build their accessibility tree only after somebody asked for it. */
export const isChromium = (app: string) => BROWSERS.has(app.toLowerCase()) || ELECTRON.has(app.toLowerCase());
const rows = (s: State): string => String(s.tree_markdown ?? s.tree_diff ?? '');
export function hasPage(s: State): boolean {
  if (Array.isArray(s.elements)) return [...s.elements, ...(s.observations ?? [])].some(e => e?.role === 'Document');
  return /^[\s+~]*(- )?(\[\d+\] )?Document\b/m.test(rows(s));
}
/**
 * The row of the web page in a browser window: the largest document. undefined when it is not certain, because the list was cut
 * and the found one is not so large that no larger one can follow. A side panel may come before the page.
 */
export function pageRow(s: State): any {
  const size = (e: any) => e.frame ? e.frame.w * e.frame.h : 0, w = s.window_bounds;
  let best: any;
  for (const e of Array.isArray(s.elements) ? s.elements : []) if (e?.role === 'Document' && size(e) > (best ? size(best) : 0)) best = e;
  return best && s.truncated && !(size(best) * 2 > Number(w?.width) * Number(w?.height)) ? undefined : best;
}
/**
 * Screen area of the web page, taken from the same driver call as the picture.
 * null when it is not known for certain: an area that reaches outside the picture does not describe this picture.
 */
export function pageArea(s: State): Rect | null {
  const f = pageRow(s)?.frame, w = s.window_bounds, out = 2; // the picture leaves out a thin window border
  return f && w && f.x >= w.x - out && f.y >= w.y - out && f.x + f.w <= w.x + w.width + out && f.y + f.h <= w.y + w.height + out ? { x: f.x, y: f.y, width: f.w, height: f.h } : null;
}
/**
 * Address of the page in a state, from the page's own row and not from the address bar. undefined when no row says it, or several say different things.
 * In a list of changes, a row that was removed does not count.
 */
export function pageUrl(s: State): string | undefined {
  if (Array.isArray(s.elements)) { const v = pageRow(s)?.value; return typeof v === 'string' && v ? v : undefined; }
  const found = [...rows(s).matchAll(s.since_status === 'diff' ? /^[+~]( *)(?:- )?(?:\[\d+\] )?Document\b(.*)$/gm : /^( *)- (?:\[\d+\] )?Document\b(.*)$/gm)].map(m => ({ depth: m[1]!.length, url: /^(?: "(?:[^"\\]|\\.)*")? \[(?:[^"]*? )?value="((?:[^"\\]|\\.)*)"/.exec(m[2]!)?.[1] }));
  const top = Math.min(...found.map(f => f.depth)), urls = new Set(found.filter(f => f.depth === top).map(f => f.url)); // deeper ones are frames inside the page
  return urls.size === 1 ? [...urls][0] || undefined : undefined;
}
/**
 * The driver saw a Chromium window that is covered or minimised and was not started with the flag to keep drawing. Its rows may be old.
 * `keepsDrawing`: a policy says the same as the flag, which the driver does not know. It does not help a minimised window.
 */
export const isStale = (s: State, keepsDrawing = false): boolean =>
  /^chromium_occluded/.test(String(s.degraded_reason ?? '')) && !(keepsDrawing && Number(s.window_bounds?.x ?? -32000) > -30000);
/** The dialog that blocks this window. A page's own alert is not a window: Chromium shows it as a nested Window row. */
export function dialogOf(s: State, app: string): { title: string; windowId?: number } | null {
  const owned: any[] = Array.isArray(s.owned_windows) ? s.owned_windows : [];
  if (s.window_enabled === false) {
    const d = owned.at(-1);
    return d ? { title: String(d.title ?? ''), windowId: Number(d.window_id) } : { title: '' };
  }
  if (Array.isArray(s.elements)) {
    const inner = isChromium(app) ? [...s.elements, ...(s.observations ?? [])].find(e => e?.role === 'Window' && e.depth > 0) : undefined;
    return inner ? { title: String(inner.label ?? '') } : null;
  }
  const m = isChromium(app) ? /^(?:\s+- |\+ )(?:\[\d+\] )?Window "((?:[^"\\]|\\.)*)"/m.exec(rows(s)) : null;
  return m ? { title: m[1]! } : null;
}
/** What changed, for the reader: '' when nothing did. */
export function changesOf(s: State): string {
  if (s.since_status === 'no_change') return '';
  return String(s.tree_diff ?? s.tree_markdown ?? '').replaceAll('element_tokens', 'refs').replace(/^\(The UIA provider for [^\n]*\)/m, '(the window does not answer; it may be busy or blocked by a dialog)').trim();
}

/** We never restore a window ourselves: even without activation it can take the foreground away from him. */
export const MINIMISED = 'the window is minimised; use_mouse waits for a quiet moment and can bring it up';

// ---- judging a batch ----
const NEEDS_FOREGROUND = new Set(['background_unavailable', 'background_occluded', 'target_occluded', 'window_minimized']);
const REFUSED = new Set([...NEEDS_FOREGROUND, 'element_disabled', 'screenshot_context_missing', 'stale_element_token', 'element_outside_target_window', 'window_not_found',
  'capture_not_found', 'authorization_required', 'permission_required', 'option_not_found', 'target_stale', 'owner_mismatch', 'stale_revision']);

const outdated = (code: string, message: string) => code === 'stale_element_token' || /element_token is stale/i.test(message);
/** The one step of this answer was refused before anything was sent, because its element is not the one we read. */
export const isOutdated = (data: Record<string, any>): boolean => Array.isArray(data.steps) && data.steps.length === 1 && !data.steps[0].ok && data.steps[0].phase === 'action' && outdated(String(data.steps[0].code ?? ''), String(data.steps[0].message ?? ''));

export type Judged = { reports: StepReport[]; failed: boolean; reason?: string; needsForeground: boolean };

/** `steps` is the part of the batch that was sent, `base` the index of its first step, `before` the rows of the read before it. */
export function judge(steps: Step[], base: number, data: Record<string, any>, app: string, before?: Rows): Judged {
  const state: State = data.observation?.state ?? {};
  const dialog = dialogOf(state, app);
  const got: any[] = Array.isArray(data.steps) ? data.steps : [];
  if (!got.length) { // Rejected as a whole, nothing ran.
    const index = base + Math.min(Number(data.failed_step ?? 0) || 0, steps.length - 1);
    return { reports: [{ index, outcome: 'refused', note: 'the driver did not accept the step' }], failed: true, reason: 'the driver did not accept the step', needsForeground: false };
  }
  const reports: StepReport[] = [];
  for (const g of got) {
    const i = Number(g.index), s = steps[i];
    if (!s) continue;
    const last = i === steps.length - 1;
    if (g.ok) { reports.push(sent(s, base + i, String(g.message ?? ''), state, last, dialog, t => showsTyped(state, before, t, steps.filter(x => x.do === 'type' && x.text.includes(t)).length))); continue; }
    const code = String(g.code ?? ''), message = String(g.message ?? ''), phase = String(g.phase ?? '');
    const refused = ['find', 'time_budget'].includes(phase)
      || phase === 'action' && (REFUSED.has(code) || /^element_token is stale|nothing was sent|no input was sent/i.test(message));
    const needsForeground = refused && NEEDS_FOREGROUND.has(code);
    const why = refused && dialog && !needsForeground
      ? modalOpen(dialog)
      : explain(s, phase, code, message);
    reports.push({ index: base + i, outcome: refused ? 'refused' : 'unverified', note: why });
    return { reports, failed: true, reason: why, needsForeground };
  }
  return { reports, failed: false, needsForeground: false };
}

function sent(s: Step, index: number, message: string, state: State, last: boolean, dialog: ReturnType<typeof dialogOf>, typed: (text: string) => boolean): StepReport {
  const opened = last && dialog ? `a dialog is open now${dialog.windowId ? `, window ${dialog.windowId}` : ''}` : undefined;
  const done = (outcome: Outcome, note?: string): StepReport => {
    const n = [note, opened].filter(Boolean).join('; ');
    return { index, outcome, ...(n ? { note: n } : {}) };
  };
  if (message.startsWith('✅')) return done('verified'); // The driver replaces this mark unless it confirmed the effect.
  if ((s.do === 'set' || s.do === 'type') && showsValue(state, s.do === 'set' ? s.value : s.text) || s.do === 'type' && typed(s.text)) return done('verified');
  return done('unverified');
}

const plain = (s: string) => s.replaceAll('\\', '').toLowerCase();
function diffRows(state: State, marks: string): string[] | null {
  if (state.since_status !== 'diff' || state.truncated || typeof state.tree_diff !== 'string') return null;
  return state.tree_diff.split('\n').filter(l => marks.includes(l[0] ?? ' ') && l[1] === ' ').map(plain);
}
/** A field row that changed and now holds exactly this value is proof enough, whatever the driver could confirm itself. */
function showsValue(state: State, value: string): boolean {
  const want = plain(value).replace(/[\r\n]+$/, ''); // a RichEdit ends every text with a line break
  return !!want && (diffRows(state, '+~') ?? []).some(r => r.replace(/\r+"/g, '"').includes(`value="${want}"`));
}

export const CLOSED = 'the window closed';
const CLOSES = /^(close|exit|quit|zavrie[tť]|zatvori[tť]|ukon[cč]i[tť])(?![\p{L}])/iu;
/** Whether the step is meant to make its window go away. `label`: what a ref stands for. */
export function closes(s: Step, label: (ref: string) => string | undefined): boolean {
  if (s.do === 'key') return s.keys.length === 2 && /^alt$/i.test(s.keys[0]!.trim()) && /^f4$/i.test(s.keys[1]!.trim());
  return s.do === 'click' && !('xImg' in s.on) && CLOSES.test(('ref' in s.on ? label(s.on.ref) : s.on.name)?.trim() ?? '');
}
const say = (c: Check) => `${Object.keys(c)[0]} "${Object.values(c)[0]}"`;
export const notReady = (c: Check) => `waited for ${say(c)}, it did not happen`;
export const notSeen = (c: Check) => `the step was sent, but ${say(c)} was not seen; it may still have worked, so look before you repeat it`;
export const modalOpen = (d: { title: string; windowId?: number }) => `modal_open: a dialog blocks the window${d.title ? `: "${d.title.slice(0, 80)}"` : ''}${d.windowId ? ` (window ${d.windowId})` : ''}`;
/** Our own words: the driver's messages can list titles of other windows and tabs. */
function explain(s: Step, phase: string, code: string, message: string): string {
  const on = 'on' in s && s.on ? s.on : undefined;
  const what = on && 'name' in on ? `${on.role ? `${on.role} ` : ''}"${on.name}"` : on && 'ref' in on ? `ref ${on.ref}` : 'the target';
  if (phase === 'time_budget') return 'the batch ran out of time before this step';
  if (code === 'ambiguous') return `more than one element matches ${what}; add role or nth, or use a ref`;
  if (phase === 'find') return code === 'not_found' ? `no element matches ${what}` : `${what} cannot be used (${code || 'not addressable'})`;
  if (code === 'window_minimized') return MINIMISED;
  if (NEEDS_FOREGROUND.has(code)) return `the window takes ${s.do === 'key' ? 'keys' : s.do} only in the foreground`;
  if (code === 'element_disabled') return `${what} is disabled`;
  if (outdated(code, message)) return `${what} is out of date; read the window again`;
  if (code === 'screenshot_context_missing') return 'the driver has no current image of this window; take a new image';
  return `the driver reported ${code || 'an error'} during ${phase || 'the step'}`;
}
