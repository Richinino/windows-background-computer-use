/** One controller at a time. The place is free again after two idle minutes; a running call keeps it, also when its agent has left. */
export function createLease(o: { idleMs?: number; now?: () => number } = {}) {
  const { idleMs = 120_000, now = Date.now } = o;
  let owner: { session: string; client: string; running: number; at: number; leaving: boolean } | null = null;
  const current = () => { if (owner && !owner.running && now() - owner.at >= idleMs) owner = null; return owner; };
  return {
    /** Returns a function that ends the call, or who has the place and for how many seconds at most. */
    take(session: string, client: string): { done(): void } | { busy: string; seconds: number } {
      const held = current();
      if (held && held.session !== session) return { busy: held.client, seconds: held.running ? idleMs / 1000 : Math.ceil((idleMs - (now() - held.at)) / 1000) };
      const mine = owner = held ?? { session, client, running: 0, at: now(), leaving: false };
      mine.running++; mine.leaving = false;
      return { done() { mine.running--; mine.at = now(); if (mine.leaving && !mine.running && owner === mine) owner = null; } };
    },
    /** At once, or when the last running call has really ended. */
    release(session?: string): void { if (!owner || (session && owner.session !== session)) return; if (owner.running) owner.leaving = true; else owner = null; },
    session: (): string | null => current()?.session ?? null,
    holder: (): string | null => current()?.client ?? null,
  };
}
export type Lease = ReturnType<typeof createLease>;
