// What a check may see and whether it holds. The driver's own checks search the whole window, also the names of other tabs, and take a window
// title from any program. So we answer all of them ourselves, from rows. Pure functions, no I/O.
import type { Check } from '../contract.ts';
import { isBrowser, pageRow, type State } from './steps.ts';

export type Row = { role: string; label: string; value: string; enabled: boolean | undefined };
/** `whole`: nothing is missing, so what is not here does not exist. */
export type Seen = { rows: Row[]; whole: boolean };
export const NOTHING: Seen = { rows: [], whole: false };

const chainOf = (all: any[]) => {
  const up = new Map(all.filter(e => e.element_index !== undefined).map(e => [e.element_index, e]));
  /** The row itself and everything above it. */
  return (e: any): any[] => { const out = [e]; for (let p = up.get(e.parent_index); p && out.length < 200; p = up.get(p.parent_index)) out.push(p); return out; };
};
/** In a browser only the page, elsewhere everything but tabs: their names are those of other documents. Values of password fields are never part of it. */
export function visible(s: State, app: string): Seen {
  if (!Array.isArray(s.elements)) return NOTHING;
  const all: any[] = [...s.elements, ...(Array.isArray(s.observations) ? s.observations : [])], chain = chainOf(all);
  const page = isBrowser(app) ? pageRow(s) : undefined;
  if (isBrowser(app) && !page) return NOTHING;
  const rows = all.filter(e => page ? chain(e).includes(page) : !chain(e).some(x => /^Tab(Item)?$/.test(String(x.role)))).map((e): Row => {
    const value = e === page || e.is_password ? '' : String(e.value ?? ''), label = String(e.label ?? '');
    return { role: String(e.role ?? ''), label: e.is_password && label === String(e.value ?? '') ? '' : label, value, enabled: e.enabled };
  });
  return { rows, whole: !s.truncated && s.elements_complete !== false };
}

const fold = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** null: cannot be told from what we see. */
export function holds(c: Exclude<Check, { window: string }>, seen: Seen): boolean | null {
  if ('enabled' in c) {
    const want = fold(c.enabled), named = seen.rows.filter(r => r.enabled !== undefined), same = named.filter(r => fold(r.label) === want);
    return (same.length ? same : named.filter(r => fold(r.label).includes(want))).some(r => r.enabled) || (seen.whole ? false : null);
  }
  const want = fold('text' in c ? c.text : c.gone), found = seen.rows.some(r => fold(r.label).includes(want) || fold(r.value).includes(want));
  return 'text' in c ? found || (seen.whole ? false : null) : found ? false : seen.whole ? true : null;
}
/** The outcome of a step from its check before and after. Only a change that we saw is proof. */
export const proof = (before: boolean | null): { outcome: 'verified' | 'unverified'; note?: string } => before === false ? { outcome: 'verified' }
  : { outcome: 'unverified', note: before ? 'the expected state was already there before' : 'the expected state holds, but it may have been there before' };
