// The rows of a window as the driver's text lists them, kept up to date from its lists of changes. Pure functions, no I/O.
import type { State } from './steps.ts';

export type Row = { role: string; label: string; id?: string; value?: string };
/** By index. `whole`: these are all rows of the window, not only those that a list of changes named. */
export class Rows extends Map<string, Row> { whole = false; }

const ROW = /^([+~-]?) *(?:- )?\[(\d+)\] (\w+)(?: "((?:[^"\\]|\\.)*)")?(?: \[((?:"(?:[^"\\]|\\.)*"|[^\]"])*)\])?/;
const bare = (s: string) => s.replace(/\\(.)/g, '$1');
const listed = (text: string) => text.split('\n').flatMap(l => {
  const m = ROW.exec(l);
  if (!m) return [];
  const more = m[5] ?? '', value = /(?:^| )value="((?:[^"\\]|\\.)*)"/.exec(more)?.[1], id = /(?:^| )id=([^\s"]+)/.exec(more.replace(/"(?:[^"\\]|\\.)*"/g, '""'))?.[1];
  return [{ mark: m[1]!, index: m[2]!, row: { role: m[3]!, label: bare(m[4] ?? ''), ...(id ? { id } : {}), ...(value === undefined ? {} : { value: bare(value) }) } }];
});

/** `before`: the rows of the read that this one is compared with. Without them a list of changes gives only the rows it names. */
export function rowsOf(s: State, before?: Rows): Rows {
  if (s.since_status === 'no_change') return before ?? new Rows();
  const text = String(s.tree_markdown ?? s.tree_diff ?? ''), now = new Rows();
  if (s.since_status !== 'diff') { for (const r of listed(text)) now.set(r.index, r.row); now.whole = !s.truncated; return now; }
  const changes = listed(text).filter(r => r.mark);
  if (before && !s.truncated && !text.includes('more shifted ranges not listed')) {
    const gone = new Set(changes.filter(r => r.mark === '-').map(r => r.index)), moves = [...text.matchAll(/^reindexed: \[(\d+)-(\d+)\] -> \[(\d+)-/gm)].map(m => m.slice(1).map(Number) as [number, number, number]);
    const moved: [string, Row][] = [];
    for (const [i, row] of before) {
      if (gone.has(i)) continue;
      const m = moves.find(([a, b]) => +i >= a && +i <= b);
      if (m) moved.push([String(+i + m[2] - m[0]), row]); else now.set(i, row);
    }
    for (const [i, row] of moved) now.set(i, row);
    now.whole = before.whole;
  }
  for (const r of changes) if (r.mark !== '-') now.set(r.index, r.row);
  return now;
}

const low = (s: string) => s.trim().toLowerCase();
/** The row that a step means, undefined when there is any doubt. */
export function rowFor(on: { ref: string } | { name: string; role?: string; nth?: number }, rows: ReadonlyMap<string, Row>): Row | undefined {
  if ('ref' in on) return rows.get(on.ref.split(':')[1]!);
  const same = [...rows.values()].filter(r => low(r.label) === low(on.name) && (on.role === undefined || low(r.role) === low(on.role)));
  return on.nth === undefined && same.length === 1 ? same[0] : undefined;
}

const flat = (s: string) => s.replace(/\r\n?/g, '\n');
const count = (whole: string, part: string) => part ? flat(whole).split(flat(part)).length - 1 : 0;
/** Typed `times` times: the field shows it that much more often than before. */
export const arrived = (before: string, now: string, text: string, times = 1) => count(now, text) >= count(before, text) + times;
/** The same for a step that was sent with others: a row that changed shows the text, and as of the last read it did not. */
export function showsTyped(s: State, before: Rows | undefined, text: string, times: number): boolean {
  if (!before?.whole || s.since_status !== 'diff' || s.truncated) return false;
  return listed(String(s.tree_diff ?? '')).some(({ mark, row }) => {
    if (mark !== '~' || row.value === undefined) return false;
    const was = [...before.values()].filter(r => r.role === row.role && r.label === row.label);
    return was.length === 1 && arrived(was[0]!.value ?? '', row.value, text, times);
  });
}
