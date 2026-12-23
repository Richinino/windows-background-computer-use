import { expect, it } from 'vitest';
import { isFloating } from '../../src/win/floating.ts';

// Styles read on the laptop, 23 December 2026.
it.each([
  ['Wispr Flow, its layer over a third of the screen', 0x082800a8, true],
  ['the same layer while it takes clicks', 0x08280088, true],
  ['Orca', 0x00200100, false],
  ['Claude, a layered window', 0x00280100, false],
  ['NordVPN, no caption', 0x00040100, false],
  ['a pinned palette the user can click into', 0x00000088, false],
  ['a window that never takes the focus but is in the taskbar', 0x08040080, false],
])('%s', (_, style, floating) => { expect(isFloating(style)).toBe(floating); expect(isFloating(style | 0)).toBe(floating); });
