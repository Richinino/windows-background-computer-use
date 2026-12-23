import type { Point, Rect } from '../contract.ts';
import type { Display } from './geometry.ts';

/** What the overlay needs from the desktop. The real one is electron.ts, tests use a fake. */
export type SurfaceKind = 'draw' | 'cursor' | 'caption' | 'label' | 'ask' | 'voice';
export interface Surface {
  /** Calls a function of the page. */
  call<T>(fn: string, arg?: unknown): Promise<T>;
  /** Global DIP, whole numbers. */
  place(box: Rect): void;
  show(): void;
  /** Out of sight, content stays. */
  hide(): void;
  close(): void;
}
export interface Stage {
  displays(): Display[];
  /** Physical pixels. */
  cursor(): Point;
  /** The user's own cursor size, 1 = the Windows default. */
  cursorScale(): Promise<number>;
  /** Windows setting "animation effects" is off. */
  reducedMotion(): boolean;
  /** Opens a small window, still hidden. */
  open(kind: SurfaceKind): Promise<Surface>;
  /** Optional head start: the first window after a pause is slow to open. */
  prepare(): void;
  onDisplaysChanged(cb: () => void): () => void;
  dispose(): void;
}
