import type { ScreenContext } from '../contract.ts';
import { friendlyApp, slovakRole } from './names.ts';

export const PRIVATE_SUMMARY = 'Obrazovka: súkromné okno';
export const MAX_SUMMARY = 600;

/** One line of plain text: no line breaks, control or direction characters that a title could use to pose as our own text. */
export const plain = (s: string) => s.slice(0, 4000).replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\p{Cf}/gu, '').replace(/[„“”"]/g, "'").replace(/\s+/g, ' ').trim();
export function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, Math.max(0, max - 1)).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`;
}

/** Takes the program's own name off the end of a window title. */
export function shortTitle(title: string, app: string): string {
  const t = plain(title), name = friendlyApp(app);
  const own = [name, 'Google Chrome', 'Microsoft Edge', 'Mozilla Firefox', 'Visual Studio Code', 'Microsoft Word', 'Notepad'].map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return t.replace(new RegExp(`(?: [-–—] (?:Personal|Osobné|Work|Práca|Pracovné|Guest|Hosť|Prof[ií]le? \\d+))? [-–—] (?:${own})$`, 'i'), '');
}

/** Slovak text for the start of a message. At most 600 characters including `note`. */
export function renderSummary(c: ScreenContext, note = ''): string {
  if (c.private) return PRIVATE_SUMMARY;
  const title = clip(shortTitle(c.title, c.app), 140), extra = note && `\n${clip(plain(note), 110)}`;
  let out = `Obrazovka: ${clip(plain(friendlyApp(c.app)), 40) || 'neznámy program'}${title && `, „${title}“`}`;
  if (c.url) out += `\nAdresa: ${clip(plain(c.url), 110)}`;
  const p = c.pointer, at = p && `${p.inWindow.xPct} %, ${p.inWindow.yPct} %`;
  out += '\nMyš: ' + (!p ? 'mimo okna' : p.name ? `nad: ${slovakRole(p.role)} „${clip(plain(p.name), 60)}“ (${at})` : `v okne (${at})`) + '. ';
  if (c.selection) {
    const label = c.selection.kind === 'text' ? 'Označený text' : 'Označené';
    out += `${label}: „${clip(plain(c.selection.text), Math.min(200, MAX_SUMMARY - out.length - extra.length - label.length - 4))}“`;
  } else out += p?.name ? 'Označené: nezistené' : 'Označené: programom nezistiteľné, treba obrázok';
  return clip(out + extra, MAX_SUMMARY);
}
