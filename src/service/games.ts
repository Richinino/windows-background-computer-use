// Games and anti-cheat services. While one runs, the engine must be off, see "Global Constraints" in the plan.
import type { WinApi } from '../contract.ts';
import { appBase, fold } from '../privacy/text.ts';

/** Program names without ".exe"; a trailing * accepts any ending. */
const GAMES: [name: string, shown: string][] = [
  ['valorant*', 'VALORANT'], ['riotclientservices', 'Riot Client'], ['vgc', 'Vanguard'], ['vgk', 'Vanguard'], ['vgtray', 'Vanguard'],
  ['fortniteclient*', 'Fortnite'], ['fortnitelauncher', 'Fortnite'], ['rocketleague*', 'Rocket League'],
  ['leagueclient*', 'League of Legends'], ['league of legends*', 'League of Legends'],
  ['easyanticheat*', 'EasyAntiCheat'], ['beservice*', 'BattlEye'], ['minecraft.windows', 'Minecraft'],
];
const matches = (pattern: string, name: string) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern);

/** The game or anti-cheat that is running now, or null. Costs about 40 ms on Windows. */
export function findGame(win: Pick<WinApi, 'processNames' | 'windows'>, extra: string[] = []): string | null {
  const names = win.processNames().map(p => fold(appBase(p)));
  const list = [...GAMES, ...extra.map(e => [fold(appBase(e)), appBase(e)] as [string, string])];
  for (const n of names) for (const [pattern, shown] of list) if (matches(pattern, n)) return shown;
  // Java runs many things; only a Minecraft window makes it a game.
  if (names.some(n => n === 'javaw' || n === 'java') && win.windows().some(w => /^javaw?$/.test(fold(appBase(w.app))) && /minecraft/i.test(w.title))) return 'Minecraft';
  return null;
}

/** Looks every few seconds and keeps the answer, because the turn manager asks four times a second. */
export function createGameWatcher(d: { win: Pick<WinApi, 'processNames' | 'windows'>; extra: () => string[]; onChange: (game: string | null) => void; everyMs?: number }) {
  let timer: ReturnType<typeof setInterval> | undefined, game: string | null = null;
  const check = (): string | null => {
    let next = game;
    try { next = findGame(d.win, d.extra()); } catch { /* keep the last answer; the next look comes soon */ }
    if (next !== game) { game = next; d.onChange(game); }
    return game;
  };
  return {
    start() { check(); timer ??= setInterval(check, d.everyMs ?? 3000); timer.unref?.(); },
    stop() { clearInterval(timer); timer = undefined; },
    /** Looks now. Used right before the engine starts. */
    check,
    current: () => game,
  };
}
export type GameWatcher = ReturnType<typeof createGameWatcher>;
