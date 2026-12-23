import type { WinApi } from '../contract.ts';

const COMES_FORWARD_MS = 900;
/**
 * Store apps come to the front by themselves a moment after they open, whoever starts them. Gives the foreground back to `front` once, but only
 * when he touched nothing since `began`: otherwise it may be his own choice. `id` is the window that was opened.
 */
export async function giveBack(win: Pick<WinApi, 'foreground' | 'setForeground' | 'msSinceUserInput'>, front: number | null, id: number, began: number): Promise<'kept' | 'returned' | 'taken'> {
  let tried = false;
  for (const end = performance.now() + COMES_FORWARD_MS; front !== id && performance.now() < end; await new Promise(r => setTimeout(r, 50))) {
    if (tried || win.foreground() !== id) continue;
    if (front === null || win.msSinceUserInput() < performance.now() - began) return 'taken';
    tried = true;
    win.setForeground(front);
  }
  return front !== id && win.foreground() === id ? 'taken' : tried ? 'returned' : 'kept';
}
