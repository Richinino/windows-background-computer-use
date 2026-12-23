import type { Button, Point, Rect } from '../contract.ts';

// Builds the byte records for SendInput (struct INPUT, 40 bytes on 64-bit Windows).

/** dwExtraInfo on everything we send. */
export const OUR_MARK = 0x43554d57;
export const INPUT_SIZE = 40;

export type VirtualKey = { vk: number; scan: number; extended: boolean };

export function mouseEvent(flags: number, o: { dx?: number; dy?: number; data?: number } = {}): Buffer {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeInt32LE(o.dx ?? 0, 8);
  b.writeInt32LE(o.dy ?? 0, 12);
  b.writeInt32LE(o.data ?? 0, 16);
  b.writeUInt32LE(flags, 20);
  b.writeUInt32LE(OUR_MARK, 32);
  return b;
}
function keyboard(vk: number, scan: number, flags: number): Buffer {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(1, 0);
  b.writeUInt16LE(vk, 8);
  b.writeUInt16LE(scan, 10);
  b.writeUInt32LE(flags, 12);
  b.writeUInt32LE(OUR_MARK, 24);
  return b;
}
export const keyEvent = (k: VirtualKey, down: boolean): Buffer => keyboard(k.vk, k.scan, (k.extended ? 1 : 0) | (down ? 0 : 2));

const RETURN: VirtualKey = { vk: 0x0d, scan: 0x1c, extended: false };
const TAB: VirtualKey = { vk: 0x09, scan: 0x0f, extended: false };
export function textEvents(text: string): Buffer {
  const out: Buffer[] = [];
  for (const unit of text.replace(/\r\n?/g, '\n').split('')) {
    const key = unit === '\n' ? RETURN : unit === '\t' ? TAB : null;
    if (key) out.push(keyEvent(key, true), keyEvent(key, false));
    else out.push(keyboard(0, unit.charCodeAt(0), 4), keyboard(0, unit.charCodeAt(0), 4 | 2));
  }
  return Buffer.concat(out);
}

const MOVE = 0x1 | 0x8000 | 0x4000; // move, absolute, whole virtual desktop
const DOWN: Record<Button, number> = { left: 0x2, right: 0x8, middle: 0x20 };
export const buttonEvent = (b: Button, down: boolean): Buffer => mouseEvent(down ? DOWN[b] : DOWN[b] * 2);
export const wheelEvent = (notches: number): Buffer => mouseEvent(0x800, { data: Math.round(notches * 120) });
export const moveEvent = (p: Point, desktop: Rect): Buffer => mouseEvent(MOVE, toAbsolute(p, desktop));

/** SendInput counts 0 to 65535 across the virtual desktop. Aims at the middle of the pixel so rounding cannot miss it. */
export function toAbsolute(p: Point, desktop: Rect): { dx: number; dy: number } {
  const axis = (v: number, from: number, size: number) =>
    Math.min(65535, Math.max(0, Math.floor(((v - from + 0.5) * 65536) / size)));
  return { dx: axis(p.x, desktop.x, desktop.width), dy: axis(p.y, desktop.y, desktop.height) };
}

// ---- one number per held key or button, for the shared slots ----
const BUTTONS: Button[] = ['left', 'middle', 'right'];
const IS_BUTTON = 0x10000;
export const buttonCode = (b: Button): number => IS_BUTTON | BUTTONS.indexOf(b);
export const keyCode = (k: VirtualKey): number => k.vk | (k.extended ? 0x100 : 0) | (k.scan << 20);
/** The number GetAsyncKeyState knows a held key or button by. */
export const vkOf = (code: number): number => (code & IS_BUTTON ? [0x01, 0x04, 0x02][code & 0xff]! : code & 0xff);
export function eventOf(code: number, down: boolean): Buffer {
  if (code & IS_BUTTON) return buttonEvent(BUTTONS[code & 0xff]!, down);
  return keyEvent({ vk: code & 0xff, extended: (code & 0x100) !== 0, scan: (code >> 20) & 0xff }, down);
}
