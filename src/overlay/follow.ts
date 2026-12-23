import type { Point, Rect, WindowRef } from '../contract.ts';
import { contains, move, overlapArea } from './geometry.ts';

/** `shift` is how far the window moved since the drawing was made, in physical pixels. */
export type Sight = { is: 'visible' | 'hidden'; shift: Point | null } | { is: 'missing' } | { is: 'resized' };

/** The window a drawing belongs to: the front one under the point. Windows of `ownPid` are ours and do not count. */
export function targetAt(list: WindowRef[], p: Point, ownPid?: number): WindowRef | null {
  return list.filter(w => w.pid !== ownPid && contains(w.bounds, p)).sort((a, b) => a.z - b.z)[0] ?? null;
}
/** Windows parks minimised windows at -32000, with the size of an old title bar; the visible frame starts a little inside. */
export const minimised = (w: WindowRef): boolean => w.bounds.x < -30000 && w.bounds.y < -30000;
/** From this share of a line or area on, a cover makes a drawing point at something that is not there. */
const COVERED = 0.1;
/** `p` is the middle of what the drawing is about, `places` its lines or its area; all where they were when `target` was noted. */
export function look(list: WindowRef[], target: WindowRef, p: Point, ownPid?: number, places: Rect[] = []): Sight {
  const now = list.find(w => w.windowId === target.windowId), was = target.bounds;
  if (!now) return { is: 'missing' };
  if (minimised(now)) return { is: 'hidden', shift: null };
  if (now.bounds.width !== was.width || now.bounds.height !== was.height) return { is: 'resized' };
  const shift = { x: now.bounds.x - was.x, y: now.bounds.y - was.y }, q = move(p, shift);
  // Untitled windows of the same app are its menus and tooltips, which belong to the thing being shown.
  const above = list.filter(w => w.z < now.z && w.pid !== ownPid && (w.pid !== now.pid || w.title !== ''));
  const covered = above.some(w => contains(w.bounds, q))
    || places.some(r => above.reduce((sum, w) => sum + overlapArea(w.bounds, move(r, shift)), 0) > COVERED * r.width * r.height);
  return { is: covered ? 'hidden' : 'visible', shift };
}
