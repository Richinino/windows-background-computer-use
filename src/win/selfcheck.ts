// Reads the state of the desktop and prints numbers. Sends no input, installs no hooks, prints no titles or program names.
// Run on the laptop:  node src/win/selfcheck.ts
import { createWinApi } from './index.ts';
import { native } from './native.ts';

const t0 = performance.now();
const win = createWinApi();
const loadMs = performance.now() - t0;
const n = native();
const timed = <T>(times: number, fn: () => T): { value: T; ms: { median: number; max: number } } => {
  const ms: number[] = [];
  let value!: T;
  for (let i = 0; i < times; i++) { const s = performance.now(); value = fn(); ms.push(performance.now() - s); }
  ms.sort((a, b) => a - b);
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return { value, ms: { median: round(ms[times >> 1]!), max: round(ms.at(-1)!) } };
};

const list = timed(30, () => win.windows());
const front = timed(200, () => win.foreground());
const cursor = timed(200, () => win.cursor());
const idle = timed(200, () => win.msSinceUserInput());
const lock = timed(50, () => win.isLocked());
const processes = timed(20, () => win.processNames());
const at = timed(50, () => win.windowAt(win.cursor()));
const [x, y, width, height] = [76, 77, 78, 79].map(i => n.GetSystemMetrics(i) as number) as [number, number, number, number];
const w = list.value;
const shown = w.filter(a => !n.IsIconic(a.windowId));
// What lies under a grid of points, against the front-most listed window around each point. Click-through windows differ.
const under = { points: 0, nothing: 0, notListed: 0, frontMost: 0, clickThroughOnTop: 0, sameProgram: 0, unlistedOnTop: 0, unexplained: 0 };
const skipped = new Set<string>(); // windows WindowFromPoint steps over although they are not click-through: class only
for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
  const p = { x: x + Math.round((width * i) / 12), y: y + Math.round((height * j) / 12) }, id = win.windowAt(p);
  const top = shown.find(({ bounds: b }) => p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height);
  under.points++;
  const root = Number(n.GetAncestor(n.WindowFromPoint(p), 2)), seen = w.find(a => a.windowId === id);
  if (id !== null && id !== root) { const c = Buffer.alloc(256); skipped.add(`${c.toString('utf16le', 0, 2 * n.GetClassNameW(id, c, 128))} ${n.IsWindowEnabled(id) ? 'enabled' : 'disabled'}`); }
  under[id === null ? 'nothing' : !seen ? 'notListed' : id === top?.windowId ? 'frontMost'
    : root !== id ? 'unlistedOnTop' : top && (Number(n.GetWindowLongPtrW(top.windowId, -20)) & 0x20) !== 0 ? 'clickThroughOnTop'
      : seen.pid === top?.pid ? 'sameProgram' : 'unexplained']++;
}
const cpu = process.cpuUsage();
const start = performance.now();
while (performance.now() - start < 3000) { win.foreground(); win.cursor(); win.msSinceUserInput(); await new Promise(r => setTimeout(r, 100)); }
const used = process.cpuUsage(cpu);

console.log(JSON.stringify({
  loadMs: Math.round(loadMs),
  desktop: { x, y, width, height },
  windowAt: { ms: at.ms, ...under, skipped: [...skipped] },
  windows: {
    count: w.length, minimised: w.length - shown.length, withoutProgramName: w.filter(a => !a.app).length,
    withoutPid: w.filter(a => !a.pid).length, untitled: w.filter(a => !a.title).length,
    storeApps: w.filter(a => a.app.toLowerCase() === 'applicationframehost.exe').length + ' unresolved',
    zInOrder: w.every((a, i) => a.z === i), idsUnique: new Set(w.map(a => a.windowId)).size === w.length,
    outsideDesktop: shown.filter(a => a.bounds.x >= x + width || a.bounds.y >= y + height || a.bounds.x + a.bounds.width <= x || a.bounds.y + a.bounds.height <= y).length,
    ms: list.ms,
  },
  foreground: { known: front.value !== null, inList: w.some(a => a.windowId === front.value), ms: front.ms },
  cursor: { insideDesktop: cursor.value.x >= x && cursor.value.x < x + width && cursor.value.y >= y && cursor.value.y < y + height, ms: cursor.ms },
  idle: { ms: Math.round(idle.value), cost: idle.ms },
  locked: { value: lock.value, ms: lock.ms },
  processes: { count: processes.value.length, explorer: processes.value.some(p => p.toLowerCase() === 'explorer.exe'), empty: processes.value.filter(p => !p).length, ms: processes.ms },
  pollingCpuPercentOfOneCore: Math.round(((used.user + used.system) / 1000 / 3000) * 1000) / 10,
  memoryMb: Math.round(process.memoryUsage().rss / 1e6),
}, null, 1));
