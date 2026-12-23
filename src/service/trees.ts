// Shaping cleaned trees for the model: search, difference, length.
import type { LookResult } from '../contract.ts';
import { fold } from '../privacy/text.ts';
import { pages, parseTree, type Row } from '../privacy/tree.ts';

const MAX_TEXT = 24_000; // about 8,000 tokens; Claude Code cuts answers over 25,000
export function cut(text: string, max = MAX_TEXT): string {
  if (text.length <= max) return text;
  const at = text.lastIndexOf('\n', max);
  return `${text.slice(0, at > max / 2 ? at : max)}\n(skrátené, chýba ${text.length - max} znakov; použi query a hľadaj konkrétny prvok)`;
}

/** Rows that contain all words of the query, in any case and without accents, each with the rows it sits in. */
export function search(tree: string, query: string): { text: string; found: number } {
  const { lead, rows } = parseTree(tree), words = fold(query).split(/\s+/).filter(Boolean), keep = new Set<number>();
  let found = 0;
  rows.forEach((r, i) => {
    const row = fold(r.raw);
    if (!words.every(w => row.includes(w))) return;
    found++; keep.add(i);
    for (let j = i - 1, indent = r.indent; j >= 0 && indent > 0; j--) if (rows[j]!.indent < indent) { indent = rows[j]!.indent; keep.add(j); }
  });
  return { text: [...lead.filter(Boolean), ...rows.filter((_, i) => keep.has(i)).map(r => r.raw)].join('\n'), found };
}

type Read = Pick<LookResult, 'tree' | 'truncated'> | null;
/** Whether a read shows the window as it is now, to its end. Otherwise what is missing in it proves nothing. */
export function complete(r: Read): boolean {
  if (!r?.tree || r.truncated) return false;
  const { lead, rows } = parseTree(r.tree);
  return rows.length > 0 && !lead.some(l => /^\s*note:/i.test(l)); // the engine's notes: page not readable yet, window covered
}
/** Whether a text is in the window: null when this read cannot tell. */
export const present = (r: Read, wanted: string): boolean | null => (r?.tree && search(r.tree, wanted).found > 0 ? true : complete(r) ? false : null);

const key = (r: Row) => r.raw.trim().replace(/^([-+~]) \[\d+\]/, '$1');
/** What is new and what is gone between two cleaned trees. null when a full tree says it better. */
export function difference(before: string, after: string): string | null {
  const a = parseTree(before).rows, { lead, rows: b } = parseTree(after), count = new Map<string, number>();
  for (const r of a) count.set(key(r), (count.get(key(r)) ?? 0) + 1);
  const added = b.filter(r => { const n = count.get(key(r)) ?? 0; if (n) count.set(key(r), n - 1); return !n; });
  const gone = a.filter(r => { const n = count.get(key(r)) ?? 0; if (n) count.set(key(r), n - 1); return n > 0; });
  if (!added.length && !gone.length) return '';
  const strip = (r: Row) => r.raw.trim().slice(2);
  const text = [...lead.filter(Boolean), ...added.map(r => `+ ${strip(r)}`), ...gone.map(r => `- ${strip(r).replace(/^\[\d+\] /, '')}`)].join('\n');
  return text.length > after.length * 0.7 ? null : text;
}

const FRAME = /^(Window|Pane|Group|Document|TitleBar|ToolBar|Separator|ScrollBar|Thumb|Custom|Unknown)$/;
const TITLE_BUTTON = /^(minimize|maximize|restore|close|system|minimalizovat|maximalizovat|obnovit|zavriet|system menu)$/;
/** Named things that belong to the content. A 3D view or a game-like canvas has almost none. */
export function contentRows(tree: string, browser: boolean): number {
  const { rows } = parseTree(tree), inside = pages(rows);
  return rows.filter((r, i) => (r.name.trim() || r.value) && !FRAME.test(r.role) && !TITLE_BUTTON.test(fold(r.name).trim()) && (!browser || inside[i])).length;
}
