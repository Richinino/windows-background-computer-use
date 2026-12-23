// The one way out. Tools hand over raw material; only release() turns it into something a client receives.
import type { Engine, Img, LookResult, PrivacyGuard, WinApi, WindowRef } from '../contract.ts';
import { friendlyApp } from '../context/names.ts';
import { clip, plain, shortTitle } from '../context/summary.ts';
import { isBrowser, isNotepad, isPrivateStart, isSecretName, looksLikeBrowser } from '../privacy/index.ts';
import { parseTree, readBrowser } from '../privacy/tree.ts';

/** say: our words, possibly with words of the engine, a page or a script in them. tree: raw rows of a window; `view` sees them only cleaned. */
export type Part =
  /** Hidden names of every window are taken out. scope 'own': titles we have already checked, nothing from the engine.
   *  scope 'content': what a page or a script returned; one-word names of other windows may stay, because "GitHub" is also just a word. */
  | { say: string; scope?: 'own' | 'content' }
  /** url: address of the page in exactly this read, when the engine knows it. */
  | { tree: string; of: number; view?: (clean: string) => string; url?: string }
  /** optional: the answer is still useful without the image, so only the image is held back. url: address of the page in exactly this picture. */
  | { image: Img; of: number; pageOnly?: boolean; optional?: boolean; url?: string };
export type Reply = {
  parts: Part[];
  /** Windows this answer says something about. */
  about: number[];
  /** Raw rows that came in the same engine answer. Without them a browser window is read once more before anything leaves. */
  evidence?: string;
  /** The answer carries what a script or a page returned. In a browser it leaves only with the addresses of all pages it was read from. */
  source?: { window: WindowRef; urls?: string[] };
  /** What has already been done, in our own fixed words. Told even when the rest is held back. */
  did?: string;
  error?: boolean;
};
export type Released = { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError?: boolean };

/** Carries a sentence for the model. Everything else that is thrown gets a generic one. */
export class Refusal extends Error {}
export const PRIVATE = 'Toto okno je súkromné (heslá, banka, anonymné okno alebo zakázaný program), preto sa z neho nič neposiela a nič sa v ňom neovláda. Povedz to používateľovi.';
const UNDECIDED = 'Nedá sa určiť, čo je v tomto okne, preto sa z neho obrázok neposiela. Použi look s mode=tree alebo iné okno.';
const NO_PAGE = 'Z prehliadača sa posiela len plocha stránky a tú sa teraz nepodarilo určiť, preto je odpoveď bez obrázka. Použi text alebo nástroj page.';
const NOTES = 'Na obrázku Poznámkového bloku by bolo vidno názvy ostatných poznámok, preto sa neposiela. Použi look s mode=tree.';
const NO_ADDRESS = 'Nedá sa overiť, z ktorých stránok výsledok pochádza, preto sa neposiela. Použi look a act.';
export const HIDDEN = '[skryté]';

const TRUST_MS = 60_000, MAX_NAMES = 5000, MIN_NAME = 4;
type Decision = { title: string; verdict: 'ok' | 'unsure' | 'private'; at: number };

export type Encode = (png: Uint8Array) => { data: Uint8Array; mimeType: string };
export type ExitDeps = { win: WinApi; engine: Engine; guard: PrivacyGuard; encode?: Encode; now?: () => number };

export function createExit(d: ExitDeps) {
  const { win, guard } = d, now = d.now ?? Date.now;
  const encode: Encode = d.encode ?? (png => ({ data: png, mimeType: 'image/png' }));
  const decisions = new Map<number, Decision>();
  /** Windows once seen in private mode. The mode never changes during a window's life. */
  const privateWindows = new Set<number>();
  /** What cleaning took out, per window. Memory only. */
  const hidden = new Map<number, Set<string>>();
  const secrets = new Set<string>();
  /** Windows that look like a browser although their program is not on the list, and windows known to have no tabs. */
  const tabbed = new Set<number>(), plainWindows = new Set<number>();
  /** Notepad windows whose picture would show the names of other notes. */
  const notes = new Set<number>();

  /** The title says it only on the first page of a secret window, so every sight of the window list counts. */
  const windows = (): WindowRef[] => {
    const list = win.windows();
    for (const w of list) if (isPrivateStart(w.app, w.title)) privateWindows.add(w.windowId);
    return list;
  };
  const find = (id: number): WindowRef | undefined => windows().find(w => w.windowId === id);
  const browser = (w: WindowRef) => isBrowser(w.app) || tabbed.has(w.windowId);
  const forget = (list: WindowRef[]) => {
    const open = new Set(list.map(w => w.windowId));
    for (const m of [decisions, hidden]) for (const id of m.keys()) if (!open.has(id)) m.delete(id);
    for (const s of [privateWindows, tabbed, plainWindows, notes]) for (const id of s) if (!open.has(id)) s.delete(id);
  };

  // ---- learning from every read, whoever asked for it ----
  function learn(w: WindowRef, raw: string, whole: boolean): void {
    const { rows } = parseTree(raw);
    for (const r of rows) if ((r.secret || isSecretName(r.name) || isSecretName(r.id)) && r.value && r.value.length >= MIN_NAME && secrets.size < 500) secrets.add(r.value);
    if (whole) {
      (looksLikeBrowser(w.app, rows) ? tabbed : plainWindows).add(w.windowId);
      if (isNotepad(w.app)) (rows.filter(r => r.role === 'TabItem').length > 1 ? notes.add(w.windowId) : notes.delete(w.windowId));
    }
    const clean = guard.cleanTree(raw, w), names = hidden.get(w.windowId) ?? new Set<string>();
    for (const r of rows) {
      const short = r.name.replace(/ [-\u2013] (Part of group|Súčasť skupiny|Memory usage|Využitie pamäte)[\s\S]*$/, '');
      for (const n of [r.name, short]) if (n.trim().length >= MIN_NAME && names.size < MAX_NAMES && !clean.includes(n)) names.add(n);
    }
    if (whole) for (const n of names) if (clean.includes(n)) names.delete(n); // the tab came to the front
    hidden.set(w.windowId, names);
  }
  function judge(w: WindowRef, raw: string): Decision['verdict'] {
    const b = readBrowser(raw);
    if (b.privateWindow) privateWindows.add(w.windowId);
    if (privateWindows.has(w.windowId) || guard.classify(w) === 'private' || b.urls.some(u => guard.classify(w, u) === 'private')) return 'private';
    return b.urls.some(u => guard.classify(w, u) === 'ok') ? 'ok' : 'unsure';
  }

  /** The engine for everybody in the service. What passes through teaches the exit what must not leave. */
  const engine: Engine = {
    start: () => d.engine.start(), stop: () => d.engine.stop(), running: () => d.engine.running(), windows: () => d.engine.windows(),
    probe: (id, p) => d.engine.probe(id, p), script: (id, code, ms) => d.engine.script(id, code, ms), open: t => d.engine.open(t), page: (id, r) => d.engine.page(id, r), cancel: () => d.engine.cancel(),
    async act(id, steps) {
      const r = await d.engine.act(id, steps), w = find(id);
      if (w && r.changes) learn(w, r.changes, false);
      return r;
    },
    async look(id, r) {
      const before = find(id), out: LookResult = await d.engine.look(id, r), w = find(id);
      if (!w || out.tree === undefined) return out;
      const whole = r.mode === 'tree' && !r.query;
      learn(w, out.tree, whole);
      if (whole && browser(w)) {
        if (before?.title === w.title) decisions.set(id, { title: w.title, verdict: judge(w, out.tree), at: now() });
        else decisions.delete(id); // the page changed under the read
      }
      return out;
    },
  };

  // ---- deciding ----
  async function verdict(id: number, fresh: boolean): Promise<Decision['verdict'] | 'gone'> {
    for (let i = 0; i < 3; i++) {
      const w = find(id);
      if (!w) return 'gone';
      if (privateWindows.has(id) || guard.classify(w) === 'private') return 'private';
      if (!browser(w)) return guard.classify(w) === 'ok' ? 'ok' : 'private'; // a program we cannot even name stays closed
      const known = decisions.get(id);
      if (known && known.title === w.title && (i > 0 || (!fresh && now() - known.at < TRUST_MS))) return known.verdict;
      await engine.look(id, { mode: 'tree' });
    }
    throw new Refusal('Obsah okna sa práve mení. Zopakuj volanie o chvíľu.');
  }

  /** Call before anything touches a window. Returns it, or throws a Refusal. */
  async function admit(id: number): Promise<WindowRef> {
    const v = await verdict(id, false);
    if (v === 'gone') throw new Refusal(`Okno ${id} už neexistuje. Zoznam okien dá nástroj context.`);
    if (v === 'private') throw new Refusal(PRIVATE);
    return find(id) ?? (() => { throw new Refusal(`Okno ${id} sa práve zavrelo.`); })();
  }

  /**
   * Which match of a text may be searched for, null for none. No number means the first one in sight. A private tab or note must look the same as a text that does not exist,
   * so where hidden rows match too, only as many matches count as the shown rows have. In browsers the search itself stays inside the page.
   */
  async function searchable(w: WindowRef, wanted: string, nth?: number): Promise<{ nth?: number } | null> {
    const bare = (s: string) => s.toLowerCase().replace(/[\s\\]+/g, ''), q = bare(wanted), count = (s: string) => bare(s).split(q).length - 1;
    if (!q || [...secrets].some(s => q.includes(bare(s)))) return null;
    const asked = nth === undefined ? {} : { nth };
    if (isBrowser(w.app) || (plainWindows.has(w.windowId) && !isNotepad(w.app))) return asked;
    const raw = (await engine.look(w.windowId, { mode: 'tree' })).tree ?? '', shown = count(guard.cleanTree(raw, w));
    return shown === count(raw) ? asked : shown > (nth ?? 0) ? { nth: nth ?? 0 } : null;
  }

  /** Title that may be shown: '' for a program without one, null when private, undefined while nobody has read the page. */
  function title(w: WindowRef): string | null | undefined {
    if (privateWindows.has(w.windowId) || guard.classify(w) === 'private' || !w.app.trim()) return null;
    if (!browser(w)) return clip(shortTitle(w.title, w.app), 140);
    const known = decisions.get(w.windowId);
    if (known?.title !== w.title) return undefined;
    return known.verdict === 'private' ? null : clip(shortTitle(guard.cleanUrl(w.title), w.app), 140);
  }

  // ---- words ----
  const variants = (n: string) => { const j = JSON.stringify(n).slice(1, -1); return j === n ? [n] : [n, j]; };
  function without(text: string, names: Iterable<string>): string {
    let out = text, low = text.toLowerCase();
    for (const name of names) for (const n of variants(name)) {
      if (n.trim().length < MIN_NAME || !low.includes(n.toLowerCase())) continue;
      const word = n.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`, 'giu'), HIDDEN);
      low = out.toLowerCase();
    }
    return out;
  }
  async function scrub(text: string, scope: 'all' | 'own' | 'content' = 'all', about: number[] = []): Promise<string> {
    if (!text) return '';
    let out = text.replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"'„“<>\\]+/gi, u => guard.cleanUrl(u));
    out = without(out, secrets);
    if (scope !== 'own') for (const [id, names] of hidden) out = without(out, scope === 'all' || about.includes(id) ? names : [...names].filter(n => /\s/.test(n.trim())));
    const list = windows();
    forget(list);
    for (const w of list) {
      const names = [w.title, shortTitle(w.title, w.app), shortTitle(guard.cleanUrl(w.title), w.app)].filter(n => n.length >= MIN_NAME);
      if (!names.some(n => out.toLowerCase().includes(n.toLowerCase()))) continue;
      let shown = title(w);
      // Somebody names a page we have not read yet. Only a read can tell whether it is a private one.
      if (shown === undefined && engine.running()) { await verdict(w.windowId, false).catch(() => {}); shown = title(w); }
      if (shown === null || shown === undefined) out = without(out, names);
    }
    return out;
  }

  // ---- leaving ----
  async function release(r: Reply): Promise<Released> {
    const refused = (text: string): Released => ({ content: [{ type: 'text', text: r.did ? `${r.did}\n${text}` : text }], isError: true });
    /** For an optional image a sentence goes out in its place. */
    const held: Released['content'] = [];
    const holdBack = (id: number, why: string): boolean => {
      if (r.parts.some(p => 'image' in p && p.of === id && !p.optional)) return false;
      images.delete(id); held.push({ type: 'text', text: why });
      return true;
    };
    const images = new Set(r.parts.flatMap(p => ('image' in p ? [p.of] : [])));
    try {
      const ids = new Set([...r.about, ...r.parts.flatMap(p => ('say' in p ? [] : [p.of]))]);
      for (const id of ids) {
        const w = find(id);
        let v: Awaited<ReturnType<typeof verdict>>;
        if (w && images.has(id) && !browser(w) && (!plainWindows.has(id) || isNotepad(w.app))) await engine.look(id, { mode: 'tree' }); // does it have tabs?
        const known = decisions.get(id);
        if (w && browser(w) && r.evidence !== undefined && !images.has(id) && known?.title === w.title) {
          v = known.verdict;
          const seen = readBrowser(r.evidence);
          if (seen.privateWindow || seen.urls.some(u => guard.classify(w, u) === 'private')) v = await verdict(id, true);
        } else v = await verdict(id, true);
        if (v === 'private') return refused(PRIVATE);
        if (v === 'gone' && r.parts.some(p => 'image' in p)) return refused(`Okno ${id} sa zavrelo skôr, než sa dal obrázok skontrolovať.`);
        if (v === 'unsure' && images.has(id) && !holdBack(id, UNDECIDED)) return refused(UNDECIDED);
      }
      // What was captured is judged by its own address. The window may have moved on since, so what it shows now says nothing about it.
      if (r.source && (isBrowser(r.source.window.app) || tabbed.has(r.source.window.windowId))) {
        const { window: { app }, urls } = r.source, kinds = urls?.map(u => (u === 'about:blank' ? 'ok' : guard.classify({ app, title: '' }, u)));
        if (kinds?.includes('private')) return refused(PRIVATE);
        if (!kinds || kinds.some(k => k !== 'ok')) return refused(NO_ADDRESS);
      }
      for (const p of r.parts) {
        const w = 'say' in p ? undefined : find(p.of);
        if ('say' in p || !w || !browser(w)) continue;
        const kind = p.url === undefined ? 'unknown' : guard.classify({ app: w.app, title: '' }, p.url);
        if ('tree' in p) { if (kind === 'private') return refused(PRIVATE); continue; }
        if (p.pageOnly !== true || !images.has(p.of) || kind === 'ok') continue;
        const why = kind === 'private' ? PRIVATE : UNDECIDED;
        if (!holdBack(p.of, why)) return refused(why);
      }
      const content: Released['content'] = [], open = windows();
      for (const p of r.parts) {
        if ('say' in p) { const text = await scrub(p.say, p.scope, r.about); if (text) content.push({ type: 'text', text }); continue; }
        const w = open.find(x => x.windowId === p.of);
        if ('tree' in p) {
          // A window that has just closed is cleaned as a browser: the stricter of the two ways.
          const clean = guard.cleanTree(p.tree, w ?? { app: 'chrome.exe' }), text = without(p.view ? p.view(clean) : clean, secrets);
          if (text) content.push({ type: 'text', text });
          continue;
        }
        if (!images.has(p.of)) continue;
        if (w && notes.has(w.windowId)) { if (holdBack(p.of, NOTES)) continue; return refused(NOTES); }
        if (!w || (browser(w) && p.pageOnly !== true)) { if (holdBack(p.of, NO_PAGE)) continue; return refused(NO_PAGE); }
        const e = encode(p.image.png);
        content.push({ type: 'image', data: Buffer.from(e.data).toString('base64'), mimeType: e.mimeType });
      }
      content.push(...held);
      return { content, ...(r.error ? { isError: true } : {}) };
    } catch (e) {
      // Without a decision nothing leaves, not even the reason the engine gave.
      return refused(e instanceof Refusal ? e.message : 'Nepodarilo sa overiť, či je okno súkromné, preto sa z neho nič neposlalo. Skús to znova.');
    }
  }

  return {
    engine, windows, admit, release, title, scrub, searchable,
    /** How a window is named to the model. */
    label(w: WindowRef): string {
      const t = title(w);
      return `${friendlyApp(w.app) || 'neznámy program'}${t ? ` „${plain(t)}“` : ''}`;
    },
    /** Reads a browser page nobody has read yet, so that it can be listed with its title. */
    async decide(id: number): Promise<void> { await verdict(id, false).catch(() => {}); },
    /** For comparing two reads inside a view. */
    clean: (raw: string, id: number): string => guard.cleanTree(raw, find(id) ?? { app: 'chrome.exe' }),
    isPrivateUrl: (app: string, url: string) => guard.classify({ app, title: '' }, url) === 'private',
    isPrivateApp: (app: string) => guard.classify({ app, title: '' }) === 'private',
    isPrivate: (w: WindowRef) => title(w) === null,
  };
}
export type Exit = ReturnType<typeof createExit>;
