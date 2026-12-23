/** For comparing names: lower case, no accents or invisible characters, one kind of space, dash and apostrophe. */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f\p{Cf}]/gu, '').replace(/\s+/g, ' ').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u2018\u2019]/g, "'").toLowerCase();

/** One matcher for a list of names; whole words, `*` accepts any word ending. */
export function wordMatcher(names: string[]): (s: string) => boolean {
  const parts = names.map(n => fold(n).trim()).filter(n => n.replace(/\*/g, '').trim())
    .map(n => n.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[\\p{L}\\p{N}]*'));
  if (!parts.length) return () => false;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'u');
  return s => re.test(fold(s));
}

/** 'C:\\x\\KeePass.exe' gives 'KeePass'. */
export const appBase = (app: string) => app.trim().replace(/^"(.*)"$/, '$1').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '');

const BROWSER = /^(chrome|google chrome|chromium|msedge|microsoft edge|edge|firefox|mozilla firefox|brave|brave browser|opera|opera browser|opera gx|vivaldi|arc|zen|librewolf|waterfox|thorium|iexplore|samsung ?(internet|browser).*)$/;
export const isBrowser = (app: string) => BROWSER.test(fold(appBase(app)));

/** Windows 11 Notepad keeps the user's saved notes open as tabs. */
export const isNotepad = (app: string) => fold(appBase(app)) === 'notepad';

export const isSecretName = (s: string) =>
  /passw|passphrase|passcode|hesl[aoue]|(^|[^a-z0-9])(pin|cvv2?|cvc2?|otp|totp|puk|iban)([^a-z0-9]|$)|(security|card|recovery|verification|one.time) ?(code|number)|(overovaci|bezpecnostny|ochranny|jednorazovy|overovaci) ?kod|cislo karty|seed phrase/.test(fold(s));

const PRIVATE_LABEL = /^((you're in |ste v |lock |zamknut |close |zavriet okno v )?(secret mode|tajny rezim|tajnom rezime)|incognito|inkognito|inprivate|private browsing|sukromne prehliadanie|anonymni okno|anonymne okno)([^a-z]|$)/;
export const isPrivateLabel = (s: string) => PRIVATE_LABEL.test(fold(s).trim());

/** The start page of a secret window in Samsung Browser. Later pages may not say it any more, so remember the window. */
export const isPrivateStart = (app: string, title: string) => isBrowser(app) && /^(secret mode|tajny rezim) [-] samsung browser( (beta|dev))?$/.test(fold(title).trim());

/** Hosts meant by one entry of a site list, however it was written: with www, a scheme, a path, a port or a leading `*.`, or several in one line.
 *  A single word such as "mojabanka" stands for that part of any host. */
export function siteMatcher(entries: string[]): (hostname: string) => boolean {
  const hosts = new Set<string>(), words = new Set<string>();
  for (const e of entries.flatMap(x => x.split(/[\s,;]+/))) {
    const bare = e.replace(/^[a-z*][a-z0-9+.*-]*:\/\//i, '').replace(/^(\*?\.)+/, '').replace(/^www\./i, '').replace(/[/?#].*$/, '');
    const host = parseUrl(/[.:[]/.test(bare) ? bare : `${bare}.x`)?.hostname;
    if (!host || bare.includes('*')) continue;
    if (/[.:[]/.test(bare)) hosts.add(host); else words.add(host.slice(0, -2));
  }
  return h => words.has(h) || h.split('.').some((label, i, all) => words.has(label) || hosts.has(all.slice(i).join('.')));
}

/** Host (lower case, no trailing dot), path segments and scheme, or null when this is not an address. */
export function parseUrl(raw: string): { scheme: string; host: string; hostname: string; path: string; internal: boolean } | null {
  let s = raw.trim();
  while (/^(view-source|blob):/i.test(s)) s = s.replace(/^[a-z-]+:/i, '');
  if (/^[a-z]:[\\/]/i.test(s)) s = `file:///${s.replace(/\\/g, '/').replace(/\s/g, '%20')}`; // the address bar shows local files as C:/x
  if (!s || /\s/.test(s)) return null;
  const opaque = /^(data|javascript|mailto|about|tel):/i.exec(s);
  if (opaque) {
    const scheme = opaque[1]!.toLowerCase(), path = scheme === 'about' ? s.slice(6).split(/[?#]/)[0]! : '';
    return { scheme, host: '', hostname: '', path, internal: scheme === 'about' };
  }
  const typed = /^[a-z][a-z0-9+.-]*:\/\//i.test(s);
  if (!typed && !/^([^/?#@]*@)?(localhost|\[[0-9a-f:]+\]|[^/?#:@]+\.[^/?#:@]+)(:\d+)?([/?#]|$)/i.test(s)) return null;
  let u: URL;
  try { u = new URL(typed ? s : `https://${s}`); } catch { return null; }
  const scheme = u.protocol.slice(0, -1).toLowerCase();
  const hostname = u.hostname.toLowerCase().replace(/\.+$/, '');
  return {
    scheme, hostname, host: hostname + (u.port ? `:${u.port}` : ''),
    path: u.pathname.replace(/;[^/]*/g, ''), internal: !/^(https?|file|ftp)$/.test(scheme),
  };
}
