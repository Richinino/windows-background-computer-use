// Key names shared by the real and the fake Windows layer, so a name that works in tests works on the laptop.

export type Key = { vk: number; extended?: boolean } | { char: string };

const NAMED: Record<string, number> = {
  shift: 0xa0, ctrl: 0xa2, alt: 0xa4, win: 0x5b,
  enter: 0x0d, tab: 0x09, escape: 0x1b, space: 0x20, backspace: 0x08, delete: 0x2e, insert: 0x2d,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  capslock: 0x14, printscreen: 0x2c, pause: 0x13, menu: 0x5d,
  // These four are the same key on every keyboard layout.
  '+': 0xbb, ',': 0xbc, '-': 0xbd, '.': 0xbe,
};
const ALIAS: Record<string, string> = {
  control: 'ctrl', esc: 'escape', return: 'enter', del: 'delete', ins: 'insert', pgup: 'pageup', pgdn: 'pagedown',
  meta: 'win', super: 'win', cmd: 'win', option: 'alt', plus: '+', minus: '-', comma: ',', period: '.', ' ': 'space',
  arrowleft: 'left', arrowright: 'right', arrowup: 'up', arrowdown: 'down', apps: 'menu',
};
const EXTENDED = new Set(['win', 'delete', 'insert', 'home', 'end', 'pageup', 'pagedown', 'left', 'up', 'right', 'down', 'printscreen', 'menu']);
const MODIFIERS = new Set(['shift', 'ctrl', 'alt', 'win']);

export function keyName(name: string): string {
  const n = name.toLowerCase();
  return ALIAS[n] ?? n;
}

export const isModifier = (name: string): boolean => MODIFIERS.has(keyName(name));

/** `char` means the key depends on the active keyboard layout and Windows has to look it up. Throws on an unknown name. */
export function resolveKey(name: string): Key {
  const n = keyName(name);
  const vk = NAMED[n];
  if (vk !== undefined) return { vk, extended: EXTENDED.has(n) };
  if (/^[a-z0-9]$/.test(n)) return { vk: n.toUpperCase().charCodeAt(0) };
  const f = /^f([1-9]|1\d|2[0-4])$/.exec(n);
  if (f) return { vk: 0x6f + Number(f[1]) };
  if (n.length === 1 && n > ' ') return { char: n };
  throw new Error(`unknown key: ${name}`);
}
