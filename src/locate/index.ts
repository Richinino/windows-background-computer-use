import type { Outcome, Rect, TextLocator, WinApi } from '../contract.ts';
import { isBrowser } from '../engine/steps.ts';
import { Helper, type HelperOptions } from './helper.ts';

const MAX_TEXT = 4000;

/**
 * Finds a text on the screen through Windows UI Automation, exactly where the program itself draws it.
 *
 * Whitespace, soft hyphens and the style of quotes and dashes do not matter; case matters only while an equal match exists.
 * Without `nth` the first visible match is taken, with `nth` that match in document order, and [] when it is scrolled away.
 * The rectangles say nothing about windows in front of the target: whoever draws there has to check that.
 * `dispose` ends the helper process at once; a later search would start a new one, so stop asking first.
 */
export function createTextLocator(win: Pick<WinApi, 'windows'>, o: HelperOptions = {}): TextLocator {
  const helper = new Helper(o);
  const ask = async (select: boolean, windowId: number, text: string, nth?: number) => {
    try {
      if (!text.trim() || text.length > MAX_TEXT || (nth !== undefined && !(Number.isInteger(nth) && nth >= 0))) return null;
      const w = win.windows().find(x => x.windowId === windowId);
      if (!w || w.bounds.x <= -32000) return null; // gone or minimised
      const a = await helper.ask({ select, windowId, browser: isBrowser(w.app), nth, text });
      if (a && a !== 'lost' && a.note !== '-') o.log?.(`text search in ${w.app}: ${a.status} after ${a.ms} ms, ${a.note}`); // never the text itself
      return a;
    } catch (e) { o.log?.(`text search failed: ${(e as Error).message}`); return null; }
  };
  return {
    async find(windowId, text, nth) {
      const a = await ask(false, windowId, text, nth);
      return a === null || a === 'lost' ? [] : boxes(a.boxes);
    },
    async select(windowId, text, nth): Promise<Outcome> {
      const a = await ask(true, windowId, text, nth);
      if (a === 'lost') return 'unverified'; // it may have been selected after we stopped waiting
      return a?.status === 'verified' || a?.status === 'unverified' ? a.status : 'refused';
    },
    dispose: () => helper.dispose(),
  };
}

export function boxes(s: string): Rect[] {
  if (s === '-') return [];
  return s.split(';').flatMap(b => {
    const [x, y, width, height] = b.split(',').map(Number) as [number, number, number, number];
    return [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0 ? [{ x, y, width, height }] : [];
  });
}
