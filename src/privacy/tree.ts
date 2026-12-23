// Rows of an engine tree: `INDENT- [N] Role "Name" [value="..." id=... help="..." enabled=false selected=true password actions=[...]]`,
// for rows without actions `INDENT- Role "Name" = "value" [id=...]`, and in a list of changes `+ ...`, `~ ...`, `- ...` without indent.
import { appBase, fold, isBrowser, isPrivateLabel, parseUrl } from './text.ts';

export type Row = { indent: number; mark: string; index: string; role: string; name: string; value?: string; id: string; help: string; secret: boolean; selected: boolean; raw: string };

const HEAD = /^(\s*)([-+~]) (?:\[(\d+)\] )?([A-Z][A-Za-z]+)(?=$| "| = "| \[)/;
const TAIL = /^(?: "([\s\S]*?)")?(?: = "([\s\S]*?)")?(?: \[((?:value="|id=|help="|enabled=|selected=|password\b|actions=\[)[\s\S]*)\])?$/;

export function parseTree(tree: string): { lead: string[]; rows: Row[] } {
  const lead: string[] = [], chunks: string[] = [];
  // A value may contain line breaks: until the row closes, following lines belong to it even if they look like rows.
  let open = false;
  for (const line of tree.split('\n')) {
    if (!open && HEAD.test(line)) { chunks.push(line); open = /(\[value="| = ")/.test(line) && !CLOSED.test(line); }
    else if (chunks.length) { chunks[chunks.length - 1] += `\n${line}`; if (CLOSED.test(line)) open = false; }
    else lead.push(line);
  }
  return { lead, rows: chunks.map(parseRow) };
}
const CLOSED = /["\]]\s*$/;

function parseRow(chunk: string): Row {
  const raw = chunk.replace(/\s+$/, ''), h = HEAD.exec(raw)!;
  const row: Row = { indent: h[1]!.length, mark: h[2]!, index: h[3] ?? '', role: h[4]!, name: '', id: '', help: '', secret: false, selected: false, raw };
  const t = TAIL.exec(raw.slice(h[0].length));
  if (!t) { // cut or unusual row: read what is safe to compare, and treat any value in it as a value
    const rest = raw.slice(h[0].length);
    row.name = /^ "([^"]*)/.exec(rest)?.[1] ?? rest; row.secret = /\bpassword\b/.test(rest); row.id = /\bid=([^\s\]]*)/.exec(rest)?.[1] ?? '';
    if (/ = "|\[value="/.test(rest)) row.value = '';
    return row;
  }
  row.name = t[1] ?? '';
  if (t[2] !== undefined) row.value = t[2];
  let a = t[3] ?? '';
  const v = /^value="([\s\S]*?)"(?= id=| help="| enabled=| selected=| password\b| actions=\[|$)/.exec(a);
  if (v) { row.value = v[1]!; a = a.slice(v[0].length); }
  row.id = /(?:^| )id=(\S*)/.exec(a)?.[1] ?? '';
  row.help = /(?:^| )help="([^"]*)"/.exec(a)?.[1] ?? '';
  row.secret = /(?:^| )password(?= |$)/.test(a);
  row.selected = /(?:^| )selected=true(?= |$)/.test(a);
  return row;
}

/** Everything from the first value quote to the last quote goes, so a value with quotes inside cannot leave a rest behind. */
export function withoutValue(r: Row): string {
  const at = r.raw.search(/ = "|\[value="/);
  if (at < 0) return r.raw;
  const end = r.raw.lastIndexOf('"');
  if (end <= r.raw.indexOf('"', at)) return r.raw.slice(0, at);
  const rest = r.raw.slice(end + 1).trim(), inAttrs = r.raw[at] === '[';
  return r.raw.slice(0, at) + (inAttrs ? `[${rest}` : rest && ` ${rest}`);
}

const ADDRESS_ID = /^(urlbar(-input)?|omnibox|address-?bar)$/i;
const ADDRESS_NAME = /^address and search bar|^address bar|adresny riadok|adresni radek|^panel s adresou|^(search|hlada|vyhlada|hleda|vyhleda).* (or|alebo|nebo) .*(address|adres|url)/;
/** The address a row of the browser's own controls shows, or null when it is not the address field. */
export function addressOf(r: Row): { url: string } | null {
  if (!/^(Edit|Group|ComboBox|Custom)$/.test(r.role)) return null;
  const inName = /^(.*), (\S+)$/s.exec(r.name);
  if (!ADDRESS_ID.test(r.id) && !ADDRESS_NAME.test(fold(r.name)) && !ADDRESS_NAME.test(fold(r.help))) return null;
  return { url: r.value ?? inName?.[2] ?? '' };
}

/** Pages of the browser itself that are safe to show; its bookmark, history, tab search and password pages are not. */
export function isHiddenInternal(url: string): boolean {
  const u = parseUrl(url);
  if (!u?.internal) return false;
  if (u.scheme === 'about') return !/^(blank|config|preferences|addons|support|srcdoc)?$/.test(u.path);
  if (/^(chrome-extension|moz-extension|extension|ms-browser-extension)$/.test(u.scheme)) return false;
  return !/^(settings|extensions|flags|version|downloads|print|inspect|gpu)$/.test(u.hostname) || /passw|autofill|payment/.test(u.path);
}

/** Rows of the browser's own window that can follow a page without closing its indentation. */
const OWN_ROW = (r: Row) => /^(view_\d+|tabbrowser-tabs|TabsToolbar|PersonalToolbar|nav-bar)$/.test(r.id) || (r.role === 'TabItem' && / [-\u2013] (Memory usage|Využitie pamäte) [-\u2013] /.test(r.name));
/** For every row the outermost page it belongs to, or null for the browser's own controls. Containers without a name leave no row,
 *  so indentation alone lies: a page can appear below a bookmark, and a tab below a page. */
export function pages(rows: Row[]): (Row | null)[] {
  let open: Row[] = [];
  const hidden = (r: Row) => !!r.value && isHiddenInternal(r.value);
  return rows.map(r => {
    if (OWN_ROW(r)) open = [];
    while (open.length && r.indent <= open[open.length - 1]!.indent) open.pop();
    const page = open[open.length - 1] ?? null;
    // A frame belongs to its page. A bookmark panel below a page, or a page below such a panel, is a page of its own.
    if (r.role === 'Document' && (!page || hidden(page) !== hidden(r))) { open.push(r); return null; }
    return page;
  });
}

/** Known browsers, and unknown programs with tabs and an address field. Explorer has both, but it shows files and folders, not pages. */
export function looksLikeBrowser(app: string, rows: Row[]): boolean {
  if (isBrowser(app)) return true;
  if (fold(appBase(app)) === 'explorer') return false;
  const page = pages(rows);
  return rows.some((r, i) => !page[i] && r.role === 'TabItem') && rows.some((r, i) => !page[i] && addressOf(r));
}

/** Stands among the addresses of a window that may be a secret one. The guard calls it private, so whoever asks about every address closes the window. */
export const DOUBT_URL = 'about:private-window';
/** In Samsung Browser the title of a secret window never named the open page (seen in Slovak and English, assumed for other languages); that of an ordinary window does.
 *  A page that is just loading can look the same for a moment, so this is a doubt about one read, not something to remember. */
function maybeSecret(rows: Row[], inside: (Row | null)[]): boolean {
  const title = /^(.*) - samsung browser( (beta|dev))?$/.exec(fold(rows.find((r, i) => !inside[i] && r.role === 'Window')?.name ?? '').trim())?.[1]?.trim();
  if (title === undefined) return false;
  return !rows.some((r, i) => {
    if (inside[i] || !(r.role === 'Document' || (r.role === 'TabItem' && r.selected))) return false;
    const name = fold(r.name).trim();
    return !!name && (name === title || (r.role === 'TabItem' && name.startsWith(`${title} - `)));
  });
}

/** `privateWindow` is certain and lasts as long as the window; `doubt` holds for this read only. */
export type BrowserInfo = { url?: string; urls: string[]; privateWindow: boolean; doubt: boolean };
/** Address and private mode from a raw tree. For use on the laptop only: `url` still has its query. */
export function readBrowser(tree: string): BrowserInfo {
  const { rows } = parseTree(tree), inside = pages(rows), docs: string[] = [], bar: string[] = [];
  let privateWindow = false;
  rows.forEach((r, i) => {
    if (inside[i]) return;
    const a = addressOf(r);
    if (a) { if (parseUrl(a.url)) bar.push(a.url); return; }
    if (r.role === 'Document') { if (r.value && parseUrl(r.value) && !isHiddenInternal(r.value)) docs.push(r.value); else if (r.value && /passw|wallet|logins/.test(r.value)) docs.push(r.value); return; }
    if (/^(Window|Pane)$/.test(r.role) ? /[([\u2013\u2014-] ?(incognito|inkognito|inprivate|private browsing|sukromne prehliadanie|(secret mode|tajny rezim)\)?$)/.test(fold(r.name))
      : /^(Button|Image|Text|SplitButton)$/.test(r.role) && isPrivateLabel(r.name)) privateWindow = true;
  });
  const urls = [...docs, ...bar], doubt = !privateWindow && maybeSecret(rows, inside);
  return { ...(urls[0] ? { url: urls[0] } : {}), urls: doubt ? [...urls, DOUBT_URL] : urls, privateWindow, doubt };
}
