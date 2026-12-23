// Windows the agent may read and point at, but never act in: there it could run commands or approve its own permission prompt.
// The one list and the one check for every tool.
import type { WindowRef } from '../contract.ts';
import { appBase, fold } from '../privacy/text.ts';
import { addressOf, parseTree, type Row } from '../privacy/tree.ts';
import { isLookOnlyApp } from '../privacy/starts.ts';
import { keyName } from '../win/keys.ts';

export * from '../privacy/starts.ts';

/** The Run dialog and "Run new task" of Task Manager, in the languages he may have. */
const RUN_DIALOG = /^(run|spustit|spusteni|create new task|vytvorit novu ulohu|vytvorit novy ukol|nova uloha)$/;
const RUN_APPS = /^(explorer|taskmgr|rundll32)$/;

export function isLookOnly(w: Pick<WindowRef, 'app' | 'title'>): boolean {
  const app = fold(appBase(w.app)), title = fold(w.title).trim();
  if (isLookOnlyApp(w.app)) return true;
  if (RUN_APPS.test(app) && RUN_DIALOG.test(title)) return true;
  return app === 'explorer' && /^(program manager)?$/.test(title); // taskbar and desktop: the way to the Start menu
}
export const LOOK_ONLY = 'Toto okno je len na čítanie. V termináli, v Orce, v Claude, v editore s terminálom ani v okne Spustiť táto služba neklikne, nepíše a nič neoznačí, lebo by tak agent mohol spúšťať príkazy alebo si sám niečo povoliť. Čítať cez look a ukazovať cez point môžeš. Príkaz spusti vo vlastnom termináli, povolenie nech dá používateľ.';

// ---- Explorer: its address field runs whatever is typed into it ----
export const EXPLORER = 'V Prieskumníkovi sa nedá písať do riadka s adresou ani naslepo, lebo ten riadok spúšťa príkazy. Priečinok otvor cez open s path. Písať môžeš len nástrojom act, krokom set alebo type do poľa určeného cez name (napríklad hľadanie alebo nový názov súboru).';
const isAddress = (r: Row): boolean => !!addressOf(r) || /adres|address|location|umiestn/.test(fold(`${r.name} ${r.id} ${r.help}`)) || /^\s*([a-z]:[\\/]|\\\\|shell:|file:|ms-)/i.test(r.value ?? '');
/** Whether a name in Explorer certainly means a field other than the address. Not found counts as no. A ref is not enough: it may come from an older read. */
export function safeField(tree: string, on: object | undefined): boolean {
  if (!on || !('name' in on)) return false;
  const { rows } = parseTree(tree), wanted = fold(String(on.name)).trim(), hit = rows.flatMap((r, i) => (fold(r.name).trim() === wanted ? [i] : []));
  // The field inside a named address box may have no name of its own that gives it away, so the boxes around it count too.
  const inAddress = (at: number): boolean => {
    if (isAddress(rows[at]!)) return true;
    for (let i = at - 1, indent = rows[at]!.indent; i >= 0 && indent > 0; i--) if (rows[i]!.indent < indent) {
      indent = rows[i]!.indent;
      if (/^(ComboBox|Edit|Group|Custom)$/.test(rows[i]!.role) && isAddress(rows[i]!)) return true;
    }
    return false;
  };
  return hit.length > 0 && !hit.some(inAddress);
}
/** Keys that put text into whatever has the focus. */
export function typesText(keys: string[]): boolean {
  const names = keys.map(k => keyName(k.trim() || k)), last = names.at(-1) ?? '', has = (k: string) => names.includes(k);
  if ((has('ctrl') && has('v')) || (has('shift') && has('insert'))) return true; // paste
  return [...last].length === 1 && has('ctrl') === has('alt'); // Ctrl+Alt is AltGr
}
/** Ways to the Start menu, the task switcher and the Task Manager: they leave the window they were meant for. */
export function leavesWindow(keys: string[]): boolean {
  const names = keys.map(k => keyName(k.trim() || k)), has = (k: string) => names.includes(k);
  return has('win') || (has('ctrl') && has('escape')) || (has('alt') && (has('tab') || has('escape')));
}

/** Two clicks closer than this are a double-click. Windows allows at most 900 ms. */
export const APART_MS = 1000;
