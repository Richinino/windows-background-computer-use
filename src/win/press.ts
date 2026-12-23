import { vkOf } from './inject.ts';
import { heldCodes, holdSlot, isHolding, releaseHeld, unholdSlot, type Shared } from './shared.ts';

/** Mouse buttons and both sides of Shift, Ctrl, Alt, Win. */
const HOLDABLE = [0x01, 0x02, 0x04, 0x05, 0x06, 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0x5b, 0x5c];
/**
 * Something is down that we did not press: by the user, or sent by another program, which no hook reports as the user.
 * Windows then may send every mouse message to the window that got that press, so nobody else may click or even move.
 */
export const othersHold = (s: Shared, isDown: (vk: number) => boolean): boolean => {
  const down = HOLDABLE.filter(isDown);
  if (!down.length) return false;
  const ours = new Set(heldCodes(s).map(vkOf));
  return down.some(vk => !ours.has(vk));
};

type Out = {
  /** Throws when Windows refuses. */
  send(code: number, down: boolean): void;
  /** False when Windows refuses. */
  release(code: number): boolean;
};

/** Presses and releases one key or button. Whatever Windows refuses, a key that is down stays on the list. */
export const createPresser = (s: Shared, out: Out) => (code: number, down: boolean): void => {
  if (!down) {
    if (!unholdSlot(s, code)) return; // the hook thread has already let go
    try { out.send(code, false); } catch (e) { holdSlot(s, code); throw e; }
    return;
  }
  holdSlot(s, code); // before the event, so that a release can never miss it
  try { out.send(code, true); } catch (e) { unholdSlot(s, code); throw e; }
  if (!isHolding(s, code)) { // the user came in between: the release went out before the press
    holdSlot(s, code);
    releaseHeld(s, out.release);
  }
};
