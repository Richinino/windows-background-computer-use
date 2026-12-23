// Each agent has its own colour on the screen, so that the user can tell them apart.
import type { Color } from '../contract.ts';

/** Clearly different from each other on light and dark windows. */
export const PALETTE: Color[] = ['#2563eb', '#e11d48', '#16a34a', '#d97706', '#9333ea', '#0891b2', '#db2777', '#65a30d'];
export const isColor = (s: string | undefined): s is Color => /^#[0-9a-f]{6}$/i.test(s ?? '');

export function createColors() {
  const used = new Map<string, { client: string; color: Color }>();
  /** Last colour of a client that left, so that a new connection looks the same. */
  const last = new Map<string, Color>();
  const taken = (c: Color) => [...used.values()].some(u => u.color === c);
  return {
    of(session: string, client: string): Color {
      const mine = used.get(session);
      if (mine) return mine.color;
      const before = last.get(client), start = [...client].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 0);
      const order = PALETTE.map((_, i) => PALETTE[(start + i) % PALETTE.length]!);
      const color = before && !taken(before) ? before : order.find(c => !taken(c)) ?? order[0]!;
      used.set(session, { client, color });
      return color;
    },
    choose(session: string, client: string, color: Color): void { used.set(session, { client, color: color.toLowerCase() }); },
    free(session: string): void { const u = used.get(session); if (u) last.set(u.client, u.color); used.delete(session); },
  };
}
