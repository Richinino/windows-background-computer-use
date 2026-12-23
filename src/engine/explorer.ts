// Explorer in `act`: nothing that could start a file. The rules are those of the service (privacy/starts.ts). Pure functions, no I/O.
import type { Step } from '../contract.ts';
import { isOpener, opensMenu, pressesFocus } from '../privacy/starts.ts';
import type { State } from './steps.ts';

const low = (s: unknown) => String(s ?? '').toLowerCase().trim();
/** Refused whatever the window shows. A position does not say what is there, and two of them close together are a double-click. */
export function alwaysOpens(s: Step): boolean {
  switch (s.do) {
    case 'double_click': case 'right_click': return true;
    case 'key': return pressesFocus(s.keys) || opensMenu(s.keys);
    case 'type': return /[\r\n]/.test(s.text);
    case 'click': return 'xImg' in s.on || 'name' in s.on && isOpener(s.on.name);
    default: return false;
  }
}
/**
 * Whether a click by name or ref can hit a button or menu item that opens something. The driver also takes a part of a name, so every row counts
 * that it could choose. `label`: what the ref stands for; unknown counts as yes. Files themselves are only selected by a click.
 */
export function clicksOpener(s: Step, state: State, label: (ref: string) => string | undefined): boolean {
  if (s.do !== 'click' || 'xImg' in s.on) return false;
  if ('ref' in s.on) { const l = label(s.on.ref); return l === undefined || isOpener(l); }
  const want = low(s.on.name), all: any[] = Array.isArray(state.elements) ? state.elements : [], same = all.filter(e => low(e.label) === want);
  return !all.length || !!state.truncated && !same.length || (same.length ? same : all.filter(e => low(e.label).includes(want))).some(e => isOpener(String(e.label)));
}
