// Keeps the engine running while it should run, and says plainly why when it does not.
import type { Engine } from '../contract.ts';

export type EngineState = 'off' | 'starting' | 'running' | 'missing' | 'failed' | 'game';
/** Waits before the first, second and third restart after a crash. Then the user has to start it again. */
const WAITS = [500, 3000, 15_000];
const STABLE_MS = 10 * 60_000;
/** A cancel that takes longer is replaced by a restart. */
const CANCEL_MS = 5000;

export function createSupervisor(d: {
  engine: Engine | null; findGame: () => string | null; log: (line: string) => void; onChange?: () => void; now?: () => number; everyMs?: number;
}) {
  const { engine, log } = d, now = d.now ?? Date.now;
  let wanted = false, state: EngineState = 'off', why = '', crashes = 0, upSince = 0, nextAt = 0;
  let starting: Promise<void> | null = null, stopping: Promise<void> | null = null, cancelling: Promise<void> | null = null, timer: ReturnType<typeof setInterval> | undefined;
  const set = (s: EngineState, reason = '') => { const changed = s !== state || reason !== why; state = s; why = reason; if (changed) d.onChange?.(); };

  async function halt(): Promise<void> {
    if (!engine) return;
    stopping ??= engine.stop().catch(e => log(`engine stop failed: ${String((e as Error).message)}`)).finally(() => { stopping = null; });
    await stopping;
  }
  function launch(): Promise<void> {
    if (!engine) { set('missing'); return Promise.resolve(); }
    return starting ??= (async () => {
      set('starting');
      try {
        await stopping;
        await engine.start();
        if (!wanted || state === 'game') { await halt(); return; } // turned off meanwhile
        upSince = now();
        set('running');
      } catch (e) {
        if (!wanted || state === 'game') return;
        crashes++;
        log(`engine did not start: ${String((e as Error).message)}`);
        fell(String((e as Error).message));
      }
    })().finally(() => { starting = null; });
  }
  function fell(reason: string): void {
    const wait = WAITS[crashes - 1];
    if (wait === undefined) return set('failed', reason);
    nextAt = now() + wait;
    set('starting', reason);
  }
  function tick(): void {
    if (!wanted || starting || stopping || cancelling) return;
    if (state === 'running') {
      if (engine!.running()) { if (crashes && now() - upSince > STABLE_MS) crashes = 0; return; }
      crashes++;
      log(`engine crashed (${crashes})`);
      fell('spadol');
    }
    if (state === 'starting' && now() >= nextAt) void start();
  }
  /** Never starts next to a game, not even between two looks of the watcher. */
  async function start(): Promise<void> {
    const game = d.findGame();
    if (game) { set('game', game); return; }
    await launch();
  }

  return {
    async on(): Promise<void> {
      wanted = true;
      timer ??= setInterval(tick, d.everyMs ?? 1000); timer.unref?.();
      if (state === 'off' || state === 'failed' || state === 'missing') { crashes = 0; await start(); }
    },
    async off(): Promise<void> { wanted = false; clearInterval(timer); timer = undefined; set('off'); await starting; await halt(); },
    /** Ends whatever the engine is doing and brings a fresh one up. */
    async restart(): Promise<void> { if (!wanted) return; await halt(); await starting; if (wanted && state !== 'game') { crashes = 0; nextAt = 0; await start(); } },
    /** Ends a batch or a script inside the engine. Resolves when it is certain that nothing more is sent. */
    interrupt(): Promise<void> {
      if (!engine || stopping || state !== 'running') return stopping ?? Promise.resolve();
      return cancelling ??= (async () => {
        let late: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([engine.cancel(), new Promise((_, no) => { late = setTimeout(() => no(new Error('timeout')), CANCEL_MS); })]);
        } catch (e) {
          log(`engine is restarted to end its work: ${(e as Error).name}`);
          await halt(); // from here on nothing is sent; the fresh start need not be waited for
          if (wanted && state === 'running') { nextAt = 0; set('starting', 'reštart'); setTimeout(tick, 0); }
        } finally { clearTimeout(late); }
      })().finally(() => { cancelling = null; });
    },
    async game(name: string | null): Promise<void> {
      if (name) { if (wanted) set('game', name); await halt(); return; }
      if (state === 'game' && wanted) await start();
    },
    /** Waits for an engine that is on its way up; true when it can be used. */
    async ready(): Promise<boolean> {
      await cancelling; await stopping;
      if (state === 'running' && !engine!.running()) tick();
      if (starting) await starting;
      else if (state === 'starting') await start();
      return state === 'running' && engine!.running();
    },
    state: () => state,
    /** Slovak, for the tray and for refusals. */
    explain(): string {
      switch (state) {
        case 'running': return 'motor beží';
        case 'starting': return why ? 'motor sa znova spúšťa' : 'motor sa spúšťa';
        case 'missing': return 'motor nie je nainštalovaný';
        case 'failed': return 'motor sa opakovane nepodarilo spustiť';
        case 'game': return `beží ${why}, motor je kvôli tomu vypnutý`;
        default: return 'motor je vypnutý';
      }
    },
  };
}
export type Supervisor = ReturnType<typeof createSupervisor>;
