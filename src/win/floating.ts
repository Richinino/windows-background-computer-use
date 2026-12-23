// Extended window styles, GetWindowLongPtr(GWL_EXSTYLE).
const TRANSPARENT = 0x20, TOOL = 0x80, APP = 0x40000, LAYERED = 0x80000, NO_ACTIVATE = 0x8000000;

/**
 * A see-through layer of some program, not a window the user works in: clicks pass through it, or it can never become
 * active and is not in the taskbar. Such a layer often spans much of the screen and stays on top (Wispr Flow: a third
 * of it, all the time), so counting it would make everything below look covered.
 */
export const isFloating = (exStyle: number): boolean => {
  const has = (bits: number) => (exStyle & bits) >>> 0 === bits;
  return has(TRANSPARENT | LAYERED) || (has(NO_ACTIVATE | TOOL) && !has(APP));
};
