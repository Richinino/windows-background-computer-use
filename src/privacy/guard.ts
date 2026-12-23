import type { Privacy, PrivacyConfig, PrivacyGuard } from '../contract.ts';
import { defaultPrivacy, paymentSegments } from './config.ts';
import { appBase, fold, isBrowser, isNotepad, isSecretName, parseUrl, siteMatcher, wordMatcher } from './text.ts';
import { DOUBT_URL, addressOf, isHiddenInternal, looksLikeBrowser, pages, parseTree, withoutValue, type Row } from './tree.ts';

const BARE_LISTS = /^(List|ListItem|Tree|TreeItem|DataGrid|DataItem|Table|Menu|MenuItem|Hyperlink)$/;
const PANELS = /bookmark|zalozk|favou?rit|oblub|reading list|na citanie|history|histori|collections|kolekci|side ?bar|side panel|bocn|postrann|vertical tabs|zvisl/;
const FILE_DIALOG_ID = /^(1148|1152|1001|FileNameControlHost|FileTypeControlHost|listview)$/;
const HIDDEN = '(niektoré riadky sú skryté pre súkromie; ak ich treba, prečítaj celé okno)';

export function createPrivacyGuard(cfg: Partial<PrivacyConfig> = {}): PrivacyGuard {
  const all = (k: keyof PrivacyConfig) => [...defaultPrivacy[k], ...(cfg[k] ?? [])];
  const privateApp = wordMatcher(all('apps').map(appBase)), privateTitle = wordMatcher(all('titles'));
  const privateSite = siteMatcher(all('domains'));
  /** Names seen in full reads, per browser, to judge rows that arrive later without their parents. Memory only. */
  const seen = new Map<string, { page: Set<string>; hidden: Set<string> }>();

  const privateUrl = (url: string): boolean => {
    if (url === DOUBT_URL) return true;
    const u = parseUrl(url);
    if (!u) return false;
    if (u.internal) return isHiddenInternal(url) && /passw|wallet|logins/.test(url);
    if (privateSite(u.hostname)) return true;
    if (/^(localhost|127\.|\[::1\]|192\.168\.|10\.)/.test(u.hostname) || u.hostname.endsWith('.localhost')) return false;
    return fold(u.path).split('/').some(p => paymentSegments.has(p));
  };

  const cleanUrl = (raw: string): string => {
    const u = parseUrl(raw);
    if (u) {
      if (u.scheme === 'http' || u.scheme === 'https') return (u.host + u.path).replace(/\/$/, '');
      if (u.scheme === 'about') return `about:${u.path}`;
      return u.hostname || u.scheme === 'file' ? `${u.scheme}://${u.host}${u.path}` : `${u.scheme}:`;
    }
    return cleanTitle(raw);
  };
  const cleanTitle = (raw: string): string =>
    raw
      .replace(/( and \d+ more pages?| a (ďalšie|ďalších|další|dalších) .*?\(?\d+\)?| a \d+ ďalš\S+ str\S+)( - .*)?$/iu, '')
      .replace(/[a-z][a-z0-9+.-]*:\/\/[^\s"„“<>]+/gi, m => { const c = parseUrl(m); return c ? cleanUrl(m) : ''; });

  const cleanAddress = (r: Row, url: string): string => {
    if (!url) return r.raw;
    const shown = parseUrl(url) ? cleanUrl(url) : '';
    return r.raw.split(url).join(shown);
  };
  const cleanKept = (r: Row): string => {
    if (r.secret || (r.value !== undefined && /^(Edit|ComboBox|Spinner|Custom|Text|Document)$/.test(r.role) && (isSecretName(r.name) || isSecretName(r.id)))) return withoutValue(r);
    if (r.role === 'Document' && r.value && parseUrl(r.value)) return cleanAddress(r, r.value);
    return r.raw;
  };

  const cleanBrowserTree = (rows: Row[], app: string): string[] => {
    const inside = pages(rows), out: string[] = [], hiddenNames = new Set<string>(), pageNames = new Set<string>();
    const subtree = (i: number) => { let j = i + 1; while (j < rows.length && rows[j]!.indent > rows[i]!.indent) j++; return j; };
    const dialog = rows.map(() => false);
    rows.forEach((r, i) => {
      if (r.role !== 'Window') return;
      const end = subtree(i), part = rows.slice(i, end);
      if (part.some(x => FILE_DIALOG_ID.test(x.id)) && !part.some(x => x.role === 'TabItem' || x.role === 'Document' || addressOf(x))) dialog.fill(true, i, end);
    });
    const drop = rows.map(() => false);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!, end = subtree(i);
      if (inside[i] || r.role === 'Document') { // pages are judged by their address, never by the row they appear under
        if (r.role !== 'Document' || !r.value || !(privateUrl(r.value) || (!inside[i] && isHiddenInternal(r.value)))) continue;
        const owner = inside[i] ?? r;
        drop[i] = true;
        for (let j = i + 1; j < end; j++) if (inside[j] === owner) drop[j] = true;
        continue;
      }
      if (drop[i] || dialog[i] || addressOf(r)) continue;
      let hide: boolean;
      if (r.role === 'Tab' || r.role === 'TabItem') hide = true;
      else if (r.role === 'ToolBar') hide = PANELS.test(fold(r.name)) || !rows.slice(i + 1, end).some(x => addressOf(x));
      else hide = BARE_LISTS.test(r.role) || (/^(Pane|Group|Custom|Window)$/.test(r.role) && r.indent > 2 && PANELS.test(fold(r.name)));
      if (hide) for (let j = i; j < end; j++) if (!inside[j] && rows[j]!.role !== 'Document' && !addressOf(rows[j]!)) drop[j] = true;
    }
    let tab = -1; // a tab's own children are only buttons such as Close
    rows.forEach((r, i) => {
      if (tab >= 0 && r.indent > rows[tab]!.indent && !inside[i] && r.role !== 'Document') return;
      tab = r.role === 'TabItem' && !inside[i] ? i : -1;
      if (inside[i] && !drop[i]) { pageNames.add(`${r.role}|${r.name}`); return; }
      if (!drop[i] || !r.name) return;
      const base = r.name.replace(/ [-\u2013] (Part of group|Súčasť skupiny|Memory usage|Využitie pamäte)[\s\S]*$/, '');
      if (!r.selected && /^(TabItem|Button|MenuItem|ListItem|TreeItem|Hyperlink|SplitButton)$/.test(r.role) && base.length > 3) hiddenNames.add(base);
    });
    const names = [...hiddenNames];
    rows.forEach((r, i) => {
      if (drop[i]) return;
      if (inside[i] || dialog[i]) { out.push(cleanKept(r)); return; }
      const a = addressOf(r);
      if (a) { out.push(cleanAddress(r, a.url)); return; }
      if (r.role !== 'Document' && r.role !== 'Window' && r.role !== 'Pane' && names.some(n => r.name.includes(n))) return;
      out.push(cleanKept(r).replace(/( and \d+ more pages?)(?= - )/, ''));
    });
    const old = seen.get(app), hidden = new Set([...hiddenNames, ...(old?.hidden ?? [])].slice(0, 5000));
    seen.set(app, { page: pageNames, hidden });
    return out;
  };

  const cleanBrowserChanges = (rows: Row[], app: string): string[] => {
    const known = seen.get(app), out: string[] = [];
    let hidden = 0, panel = false;
    const typing = rows.some(r => addressOf(r));
    for (const r of rows) {
      const tail = r.raw.split('\n').filter(l => /^(reindexed: |\()/.test(l));
      const row = tail.length ? parseTree(r.raw.split('\n').filter(l => !tail.includes(l)).join('\n')).rows[0]! : r;
      const inPage = !!known?.page.has(`${row.role}|${row.name}`) && !known.hidden.has(row.name), a = inPage ? null : addressOf(row);
      if ((row.role === 'Document' && !!row.value && (isHiddenInternal(row.value) || privateUrl(row.value)))
        || (/^(Pane|Group|Custom|Window|ToolBar|List|Tree|Menu)$/.test(row.role) && !a && !inPage && PANELS.test(fold(row.name)))) panel = true;
      const hide = panel || (!a && !inPage && (/^(Tab|TabItem|ToolBar|Menu|MenuItem)$/.test(row.role) || /^view_\d+$/.test(row.id)
        || [...known?.hidden ?? []].some(n => n.length > 5 ? row.name.includes(n) : row.name === n) || (typing && BARE_LISTS.test(row.role) && !known)));
      if (hide) hidden++;
      else out.push(a ? cleanAddress(row, a.url) : cleanKept(row));
      out.push(...tail);
    }
    if (hidden) out.push(HIDDEN);
    return out;
  };

  /** Only the selected note keeps its name. Rows are judged one by one, because the text can appear below a tab. */
  const cleanNotepad = (rows: Row[], app: string, changes: boolean): string[] => {
    const noteName = (r: Row) => r.name.replace(/\. [^.]+\.$/, '').trim(), inside = pages(rows);
    const chosen = (r: Row) => r.selected && !(changes && r.mark === '-');
    const tabs = rows.filter(r => r.role === 'TabItem'), selected = new Set(tabs.filter(chosen).map(noteName));
    const others = new Set([...tabs.filter(r => !chosen(r)).map(noteName), ...(seen.get(app)?.hidden ?? [])].filter(n => n && !selected.has(n)).slice(0, 5000));
    seen.set(app, { page: new Set(), hidden: others });
    const namesOther = wordMatcher([...others].map(n => n.replace(/\*/g, ' ')));
    let tab: Row | null = null, hidden = 0;
    const out = rows.filter((r, i) => {
      if (tab && (r.role === 'Document' || r.indent <= tab.indent)) tab = null;
      let hide = !!tab;
      if (r.role === 'TabItem') { hide = !chosen(r); if (hide) tab = r; }
      else if (r.role === 'Tab' || /^TabListView$/i.test(r.id)) hide = true;
      else if (!hide && !inside[i] && !/^(Window|Document)$/.test(r.role)) hide = namesOther(r.name);
      if (hide) hidden++;
      return !hide;
    }).map(cleanKept);
    return changes && hidden ? [...out, HIDDEN] : out;
  };

  return {
    classify(w, url): Privacy {
      if (privateApp(appBase(w.app)) || privateTitle(w.title)) return 'private';
      if (url && privateUrl(url)) return 'private';
      if (!w.app.trim() || (isBrowser(w.app) && !(url && parseUrl(url)))) return 'unknown';
      return 'ok';
    },
    cleanUrl,
    cleanTree(tree, w) {
      const { lead, rows } = parseTree(tree), app = fold(appBase(w.app));
      const browser = looksLikeBrowser(w.app, rows);
      const notepad = isNotepad(w.app);
      if (!browser && !notepad) return [...lead, ...rows.map(cleanKept)].join('\n');
      const changes = rows.some(r => r.mark !== '-') || lead.some(l => /^(since \S+: |no change since )/.test(l));
      const head = lead.map(l => l.replace(/; focused element is [\s\S]*?(?=\. Rows and indices|$)/, ''));
      return [...head, ...(notepad ? cleanNotepad(rows, app, changes) : changes ? cleanBrowserChanges(rows, app) : cleanBrowserTree(rows, app))].join('\n');
    },
  };
}
