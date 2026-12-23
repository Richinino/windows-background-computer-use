// Puts the parts together and runs every tool call along one path: allowed? whose turn? engine up? run, exit, log.
import type { ContextKeeper, Engine, TextLocator, TurnFailure, WinApi } from '../contract.ts';
import { createContextKeeper } from '../context/index.ts';
import { friendlyApp } from '../context/names.ts';
import { createPrivacyGuard } from '../privacy/index.ts';
import { createTurnManager } from '../turns/index.ts';
import { createCore, explain, MAYBE_SENT, type Call, type Screen, type Session } from './core.ts';
import { createExit, Refusal, type Encode, type Released, type Reply } from './exit.ts';
import { createGameWatcher } from './games.ts';
import { createColors } from './colors.ts';
import { createLease } from './lease.ts';
import type { ActionLog } from './log.ts';
import type { Clients, SettingsStore } from './settings.ts';
import { createSupervisor } from './supervisor.ts';
import { TOOLS, type Tool } from './tools.ts';

export type Mode = 'off' | 'watching' | 'controlling';
export type ServiceDeps = {
  win: WinApi; engine: Engine | null; overlay: Screen | null; settings: SettingsStore; clients: Clients; actions: ActionLog;
  log?: (line: string) => void; encode?: Encode; ownPids?: () => number[]; now?: () => number;
  /** Made at the first search and thrown away with the engine: while a game runs, nothing of ours reads windows. */
  locator?: () => TextLocator | null;
  /** Tests shorten the waits. */
  turnOptions?: { idleMs?: number; maxWaitMs?: number };
  onChange?: () => void;
};
const STOPPED = 'Používateľ všetko zastavil cez Ctrl+Shift+X. Nepokračuj v ovládaní. Pokračovať sa dá, keď to povolí v ponuke pri hodinách alebo znova stlačí Ctrl+Shift+X.';
const OFF = 'Služba je na notebooku vypnutá používateľom. Zapne ju v ponuke pri hodinách.';

const TOO_LONG = new Refusal('Volanie trvalo príliš dlho a bolo ukončené.');

/** Stands in when the driver is missing, so that everything else works and says so. */
const noEngine = { running: () => false, start: async () => {}, stop: async () => {}, probe: async () => null } as unknown as Engine;

export function createService(d: ServiceDeps) {
  const log = d.log ?? (() => {}), { win, settings } = d;
  let on = false, stopped = false, controlling = false;
  const colors = createColors();
  const changed = () => {
    const s = controlling ? lease.session() : null;
    d.overlay?.status(mode(), s ? colors.of(s, '') : undefined);
    d.onChange?.();
  };
  const mode = (): Mode => (!on ? 'off' : controlling ? 'controlling' : 'watching');

  const privacy = () => { const s = settings.get(); return createPrivacyGuard({ apps: s.privateApps, domains: s.privateDomains, titles: s.privateTitles }); };
  let guard = privacy();
  const games = createGameWatcher({
    win, extra: () => settings.get().games,
    onChange(game) {
      log(game ? 'game running, engine off' : 'game ended');
      if (game) { dropLocator(); turns.panic(); abortAll(new Refusal(gameText(game))); d.overlay?.clear(); }
      void supervisor.game(game); changed();
    },
  });
  const gameText = (game: string) => `Beží ${game}. Kým beží hra alebo ochrana proti podvádzaniu, ovládanie aj čítanie okien je vypnuté. Skús to, keď skončí.`;
  const supervisor = createSupervisor({ engine: d.engine, findGame: () => games.check(), log, onChange: changed, ...(d.now ? { now: d.now } : {}) });
  const exit = createExit({
    win, engine: d.engine ?? noEngine, ...(d.encode ? { encode: d.encode } : {}), ...(d.now ? { now: d.now } : {}),
    guard: { classify: (w, u) => guard.classify(w, u), cleanTree: (t, w) => guard.cleanTree(t, w), cleanUrl: u => guard.cleanUrl(u) },
  });
  const blocked = (): TurnFailure | null => (!on || stopped ? 'disabled' : games.current() ? 'game_running' : null);
  const turns = createTurnManager(win, { ...d.turnOptions, blocked });
  turns.onChange(c => { controlling = c; changed(); });
  // To the keeper the engine always looks alive. A page it cannot read is then named only by its program, also when the
  // engine is off; otherwise an incognito window nobody has read yet would show its title.
  const watched: Engine = { ...exit.engine, running: () => true };
  // It looks at the window list all the time, so the exit learns from it which windows started as secret ones.
  const seenWin = new Proxy(win, { get: (t, k) => { if (k === 'windows') return exit.windows; const v = Reflect.get(t, k, t) as unknown; return typeof v === 'function' ? v.bind(t) : v; } });
  const makeKeeper = (): ContextKeeper => createContextKeeper({ win: seenWin, engine: watched, guard, ...(d.now ? { now: d.now } : {}) });
  let keeper = makeKeeper();
  const lease = createLease(d.now ? { now: d.now } : {});

  let finder: TextLocator | null = null;
  const dropLocator = () => { const f = finder; finder = null; try { f?.dispose(); } catch { log('locator did not stop cleanly'); } };
  const locator = (): TextLocator | null => {
    if (blocked()) throw new Refusal(!on ? OFF : stopped ? STOPPED : gameText(games.current() ?? 'hra')); // a call that has just been ended must not start it again
    return finder ??= d.locator?.() ?? null;
  };

  const status = () => {
    const who = lease.holder(), notes = [
      supervisor.state() === 'running' ? '' : `Pozor: ${supervisor.explain()}. Bez motora sa dá zistiť len aktívny program a zoznam okien.`,
      stopped ? STOPPED : '', who ? `Ovláda: ${who}.` : '',
    ];
    return notes.filter(Boolean).join(' ');
  };
  const core = createCore({
    win, exit, turns, locator, quiet: { idleMs: d.turnOptions?.idleMs ?? 1500, maxWaitMs: d.turnOptions?.maxWaitMs ?? 20_000 }, overlay: d.overlay, settings: () => settings.get(), status, ...(d.ownPids ? { ownPids: d.ownPids } : {}),
    keeper: { start() {}, stop() {}, summary: () => keeper.summary(), current: () => keeper.current(), history: m => keeper.history(m) },
  });

  settings.onChange(() => {
    guard = privacy();
    if (on) { keeper.stop(); keeper = makeKeeper(); keeper.start(); } // the old one may hold a title that is private now
    games.check(); changed();
  });

  // ---- running calls ----
  /** The last call that was cut short, for everybody who works after it and has not heard of it. */
  let cutShort: { by: string; at: number; told: Set<string> } | null = null;
  const clock = d.now ?? Date.now, TELL_MS = 10 * 60_000;
  const warning = (session: string): string => {
    if (!cutShort || clock() - cutShort.at > TELL_MS || cutShort.told.has(session)) return '';
    cutShort.told.add(session);
    return `Pozor: predošlé ovládanie (${cutShort.by}) bolo prerušené. ${MAYBE_SENT}`;
  };
  const running = new Map<AbortController, string>();
  const abortAll = (why: Error, session?: string) => { for (const [a, s] of running) if (!session || s === session) a.abort(why); };

  function refuse(tool: Tool, args: unknown): string | null {
    const free = tool.name === 'context';
    if (!on) return OFF;
    const game = games.current();
    if (game && !free) return gameText(game);
    if (stopped && !tool.reads(args)) return STOPPED;
    if (!free && win.isLocked()) return 'Notebook je zamknutý. Čítať ani ovládať okná sa nedá, kým ho používateľ neodomkne.';
    return null;
  }
  async function engineUp(): Promise<void> {
    if (await supervisor.ready()) return;
    const s = supervisor.state();
    throw new Refusal(s === 'missing' ? 'Na notebooku chýba motor (Cua Driver), preto sa okná nedajú čítať ani ovládať. Používateľ ho doinštaluje podľa README. Funguje len nástroj context.'
      : s === 'failed' ? 'Motor sa opakovane nepodarilo spustiť. Nech používateľ v ponuke pri hodinách zvolí Reštartovať motor. Funguje len nástroj context.'
      : s === 'game' ? gameText(games.current() ?? 'hra') : 'Motor sa práve spúšťa. Skús to o pár sekúnd.');
  }

  /** The only way a tool runs. */
  async function call(name: string, raw: unknown, session: Session, signal?: AbortSignal): Promise<Released> {
    const tool = TOOLS.find(t => t.name === name);
    const say = (text: string): Promise<Released> => exit.release({ about: [], error: true, parts: [{ say: text }] });
    if (!tool) return say(`Nástroj ${String(name).slice(0, 40)} neexistuje. Dostupné: ${TOOLS.map(t => t.name).join(', ')}.`);
    const parsed = tool.schema.safeParse(tool.accept(raw ?? {}));
    if (!parsed.success) return say(`Nesprávne zadanie: ${parsed.error.issues.slice(0, 3).map(i => `${i.path.join('.') || 'vstup'}: ${i.message}`).join('; ')}`);
    const color = (choose?: string) => { if (choose) colors.choose(session.id, session.clientId, choose); return colors.of(session.id, session.clientId); };
    color(); // from now on nobody else gets it by default
    const args = parsed.data, started = performance.now();
    const why = refuse(tool, args);
    if (why) return say(why);
    let done = () => {};
    if (tool.controls(args)) {
      const place = lease.take(session.id, session.client);
      if ('busy' in place) return say(`busy: obsadené, notebook práve ovláda iný agent (${place.busy}). Miesto sa uvoľní najneskôr ${place.seconds} s po jeho poslednej akcii. Čítať cez look a context môžeš aj teraz.`);
      done = place.done; changed();
    }
    const abort = new AbortController(), all = signal ? AbortSignal.any([signal, abort.signal]) : abort.signal;
    const timer = setTimeout(() => abort.abort(TOO_LONG), tool.limitMs(args));
    running.set(abort, session.id);
    let out: Released, result = 'hotovo';
    const before = warning(session.id);
    try {
      const aborted = new Promise<never>((_, stop) => { all.addEventListener('abort', () => stop(all.reason as Error), { once: true }); if (all.aborted) stop(all.reason as Error); });
      aborted.catch(() => {});
      const work = async (): Promise<Released> => {
        if (tool.needsEngine(args)) await engineUp();
        let reply: Reply;
        try { reply = await tool.run(args, core, { session, signal: all, color } satisfies Call); } catch (e) {
          if (!(e instanceof Refusal)) log(`${tool.name} failed: ${(e as Error).name}`);
          reply = { about: [], error: true, parts: [{ say: explain(e, tool.cancels(args)) }] };
        }
        return exit.release(reply);
      };
      out = await Promise.race([work(), aborted]);
      if (out.isError) result = 'nepodarilo sa alebo odmietnuté';
      else { const first = out.content.find(c => c.type === 'text' && /neoverené|overené|odmietnuté/i.test(c.text)); if (first?.type === 'text') result = /neoverené|overené|odmietnuté/i.exec(first.text)![0].toLowerCase(); }
    } catch (e) {
      result = 'prerušené';
      // The place stays taken until the engine has really stopped; otherwise the next agent would act together with this batch.
      if (tool.cancels(args)) await supervisor.interrupt();
      const acted = tool.controls(args);
      if (acted) cutShort = { by: session.client, at: clock(), told: new Set(e === TOO_LONG ? [session.id] : []) }; // who cancelled does not read the answer
      out = await say(`${e instanceof Refusal ? e.message : 'Volanie bolo zrušené.'}${acted ? ` ${MAYBE_SENT}` : ''}`);
    } finally { clearTimeout(timer); running.delete(abort); done(); }
    if (before) out = { ...out, content: [{ type: 'text', text: before }, ...out.content] };
    if (tool.name !== 'context') {
      const shown = await exit.scrub(tool.note(args), 'all').catch(() => tool.name);
      d.actions.add(session.client, `${shown}: ${result} (${Math.round(performance.now() - started)} ms)`);
    }
    return out;
  }

  return {
    call,
    async start(): Promise<void> {
      if (on) return;
      on = true; stopped = false;
      games.start(); keeper.start(); changed();
      await supervisor.on();
    },
    /** One click: nothing is read, nothing is controlled, the engine is gone. */
    async stop(): Promise<void> {
      on = false; dropLocator();
      turns.panic(); abortAll(new Refusal(OFF)); d.overlay?.clear(); lease.release();
      keeper.stop(); games.stop(); changed();
      await supervisor.off();
    },
    /** Ctrl+Shift+X. The second press allows control again. */
    panic(): boolean {
      if (stopped) { stopped = false; changed(); return false; }
      stopped = true;
      turns.panic(); // first of all, keys and buttons
      dropLocator();
      abortAll(new Refusal(STOPPED)); d.overlay?.clear(); lease.release(); changed();
      void supervisor.restart(); // ends a batch that is running inside the engine
      return true;
    },
    /** From the tray. Nothing else the user does removes a drawing. */
    clearDrawings(): void { d.overlay?.clear(); },
    allow(): void { stopped = false; changed(); },
    restartEngine: () => supervisor.restart().then(() => supervisor.on()),
    /** For the hook in front of a message. '' means nothing to add. */
    summary: async (): Promise<string> => (on ? exit.scrub(keeper.summary(), 'own') : ''),
    /** The client left or lost its token. */
    end(session: string): void { abortAll(new Refusal('Spojenie sa skončilo.'), session); lease.release(session); colors.free(session); changed(); },
    /** Program the user has in front, to offer it for the list of private ones. */
    frontApp(): string | null { const w = core.front(); return w && !exit.isPrivate(w) ? w.app : null; },
    state: () => ({
      mode: mode(), stopped, engine: supervisor.state(), engineText: supervisor.explain(), game: games.current(), controller: lease.holder(), askBeforeMouse: settings.get().askBeforeMouse, settingsProblems: settings.problems(),
    }),
    friendlyApp,
  };
}
export type Service = ReturnType<typeof createService>;
export const newSession = (id: string, client: string, clientId: string): Session => ({ id, client, clientId, views: new Map(), read: new Map() });
