// Decides what `open` may start and with which arguments. Pure functions, no I/O.
// What counts as a program that runs commands is decided in privacy/starts.ts, together with the service. Such a list is a guard rail, not a wall:
// an app that is allowed can still have its own way to run commands.
import { win32 } from 'node:path';
import { programProblem } from '../privacy/starts.ts';
import { EngineError, type WindowRef } from '../contract.ts';
import { isBrowser, isChromium, isGecko } from './steps.ts';

export type OpenTarget = { app?: string; path?: string; url?: string };
export type Launch = {
  /** What to start: a full path or an image name. */ program: string; argv: string[];
  /** Process image names that count as the opened app. */ apps: string[]; /** Part of the window's title, when the program is not known. */ title?: string; /** The file behind an entry of the Start menu. */ file?: string };
/** What only Windows can tell. */
export type Facts = { /** An existing folder. */ isFolder(path: string): boolean; /** Registered under App Paths, or the program behind a Start menu entry. */ isRegistered(path: string): boolean };
/** An entry of the Start menu. `target`: the file behind it; Store apps have none. */
export type StartApp = { name: string; id: string; target?: string };
/** Opens the driver's own browser with a separate, empty profile. It is the only one `page` can work in. */
export const AGENT_BROWSER = 'agent-browser';

const EXPLORER = 'C:\\Windows\\explorer.exe';
/** Documents that only show something. No scripts, shortcuts, installers, registry files, web pages, or office files that can hold macros. */
const DOCUMENTS = new Set(['pdf', 'txt', 'md', 'log', 'csv', 'tsv', 'json', 'rtf', 'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'epub', 'ics', 'srt', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'tif', 'tiff', 'heic', 'avif',
  'mp3', 'wav', 'flac', 'ogg', 'opus', 'm4a', 'aac', 'mp4', 'm4v', 'mkv', 'mov', 'avi', 'webm', 'stl', '3mf', 'obj', 'step', 'stp', 'iges', 'igs', 'f3d', 'dxf', 'gcode']);
const ending = (p: string) => /\.([^\\/.]+)$/.exec(p)?.[1]?.toLowerCase();
const HIMSELF = 'the user can open it himself';
export const NOT_INSTALLED = `only installed programs are started, by their name or from Program Files or the Windows folder; ${HIMSELF}`;
export const FROM_INTERNET = `this file was downloaded from the internet, so it is not started; ${HIMSELF}`;
const base = (p: string) => p.split(/[\\/]/).at(-1)!.toLowerCase();
const stem = (p: string) => base(p).replace(/\.exe$/, '');
/** Windows ignores dots and spaces at the end of a name, so `a.bat.` is `a.bat`. */
const tidy = (p: string) => p.trim().replace(/[. ]+$/, '');
const badPath = (p: string) => !/^[a-z]:[\\/]/i.test(p) ? 'give a full path on a local disk, such as C:\\Users\\name\\file.pdf'
  : /[:"*?<>|\u0000-\u001f]/.test(p.slice(2)) ? 'the path contains a character that is not allowed' : null;

const NAMES: Record<string, string> = { edge: 'msedge', 'microsoft edge': 'msedge', 'google chrome': 'chrome', 'samsung internet': 'samsunginternet', 'samsung browser': 'samsunginternet', 'mozilla firefox': 'firefox' };
/** Without these a covered window stops updating its control tree. A browser that already runs ignores them. */
const BACKGROUND = ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];

/** Returns the launch, or the reason why it is refused. `running` is only used to pick the browser he already uses. */
export function planOpen(t: OpenTarget, running: Pick<WindowRef, 'app' | 'z'>[], facts: Facts = { isFolder: p => !ending(p), isRegistered: () => false }): Launch | string {
  const both = t.app === undefined && /\.exe$/i.test(tidy(t.path ?? '')) ? { app: t.path } : t; // a program is a program, whichever way it is named
  const given = both.app === undefined ? undefined : tidy(both.app), app = given && (NAMES[given.toLowerCase()] ?? given), path = both.path === undefined ? undefined : win32.normalize(tidy(both.path));
  if (!app && !path && !t.url) return 'nothing to open';
  if (path && t.url) return 'give a path or a url, not both';
  let url: string | undefined;
  if (t.url !== undefined) {
    let u: URL;
    try { u = new URL(t.url); } catch { return 'the url is not valid'; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'only http and https addresses can be opened';
    url = u.href;
  }
  if (path) {
    const bad = badPath(tidy(both.path!)) ?? fileProblem(path, facts);
    if (bad) return bad;
  }
  if (app) {
    if (/[\\/:]/.test(app)) {
      const bad = badPath(app);
      if (bad) return bad;
      if (!/\.exe$/i.test(app)) return 'an app given by path must be an .exe file';
    } else if (/["*?<>|\u0000-\u001f]/.test(app) || app.startsWith('-')) return 'the app name is not valid';
    const problem = programProblem(app);
    if (problem === 'runs') return `${stem(app)} can run commands, so it is not opened; ${HIMSELF}`;
    if (problem === 'place' && !facts.isRegistered(win32.normalize(app))) return NOT_INSTALLED;
  }
  const browser = url && !app ? [...running].sort((a, b) => a.z - b.z).find(w => isBrowser(w.app))?.app ?? 'msedge.exe' : undefined;
  const program = app ?? browser;
  if (program) {
    const image = `${stem(program)}.exe`, web = isBrowser(image), full = /[\\/]/.test(program);
    const argv = [...(isChromium(image) ? BACKGROUND : []), ...(web && url ? [isGecko(image) ? '-new-window' : '--new-window'] : []), ...(url ? [url] : []), ...(path ? [path] : [])];
    return { program: full ? win32.normalize(program) : image, argv, apps: [image] };
  }
  // Explorer shows folders and opens files with their own app. We start it, not the driver, whose environment holds its token.
  const file = path!;
  return facts.isFolder(file) ? { program: EXPLORER, argv: [file], apps: ['explorer.exe'] } : { program: EXPLORER, argv: [file], apps: [], title: base(file).replace(/\.[^.]+$/, '') };
}
function fileProblem(path: string, facts: Facts): string | null {
  if (path.split('\\').some(p => p !== tidy(p) && p !== '')) return 'a folder name ends with a dot or space';
  if (facts.isFolder(path)) return null;
  const ext = ending(path);
  if (!ext) return `there is no such folder, and a file without an ending is not opened; ${HIMSELF}`; // Windows would look for name.exe
  return DOCUMENTS.has(ext) ? null : `.${ext} files are not on the list of plain documents, so they are not opened; ${HIMSELF}`;
}

/** The small programs of Windows by their English and Slovak names, because he speaks one language and his Windows another. */
const SAME = [['calculator', 'calc', 'kalkulacka'], ['character map', 'charmap', 'mapa znakov'], ['notepad', 'poznamkovy blok'], ['paint', 'mspaint', 'skicar'], ['settings', 'nastavenia'], ['clock', 'hodiny'],
  ['photos', 'fotky', 'fotografie'], ['camera', 'kamera', 'fotoaparat'], ['snipping tool', 'vystrizky'], ['file explorer', 'prieskumnik'], ['sticky notes', 'rychle poznamky'], ['calendar', 'kalendar'], ['weather', 'pocasie'],
  ['maps', 'mapy'], ['sound recorder', 'nahravanie zvuku', 'zaznam zvuku'], ['media player', 'prehravac medii'], ['microsoft store', 'store', 'obchod microsoft'], ['magnifier', 'zvacsovacie sklo', 'lupa'], ['on-screen keyboard', 'klavesnica na obrazovke']];
const named = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f\p{Cf}]/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const words = (s: string) => named(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** At most one letter more, less or different, or two in a long word. */
function alike(a: string, b: string): boolean {
  const most = Math.min(a.length, b.length) < 4 ? 0 : Math.max(a.length, b.length) < 8 ? 1 : 2;
  if (Math.abs(a.length - b.length) > most) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; }
  return row[b.length]! <= most;
}
/** No program has exactly this name. `names`: those that he may have meant, for the reader to choose from; they can include private ones, so whoever passes them on must screen them. */
export class NoSuchProgram extends EngineError {
  readonly names: string[];
  constructor(wanted: string, names: string[]) {
    super('unsupported', `no installed program is called exactly "${wanted.slice(0, 80)}"${names.length ? '; some have a similar name' : ''}`);
    this.names = names;
  }
}
const MOST_NAMES = 12;
function similar(want: string, apps: StartApp[]): string[] {
  const asked = words(want), can = apps.filter(a => typeof startMenuLaunch(a) !== 'string');
  if (!asked.length) return [];
  const fits = (test: (word: string, of: string[]) => boolean, all: boolean) => can.filter(a => { const of = words(a.name); return all ? asked.every(w => test(w, of)) : asked.some(w => w.length > 2 && test(w, of)); });
  for (const [test, all] of [[(w, of) => of.some(o => o.startsWith(w)), true], [(w, of) => of.some(o => o.startsWith(w) || alike(o, w)), true], [(w, of) => of.includes(w), false]] as [(w: string, of: string[]) => boolean, boolean][]) {
    const got = [...new Set(fits(test, all).map(a => a.name))];
    if (got.length) return got.sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, MOST_NAMES);
  }
  return [];
}
/** Looks the program up in the Start menu. This is how Store apps and those in the user's own folder are found. Never guesses between names. */
export function planStartApp(t: OpenTarget, apps: StartApp[]): Launch | string | NoSuchProgram {
  const given = tidy(t.app ?? '').replace(/\.exe$/i, ''), want = named(given), others = [NAMES[want], ...SAME.find(s => s.includes(want)) ?? []];
  const hit = [want, ...others].map(n => apps.find(a => named(a.name) === n)).find(Boolean);
  if (!hit) return new NoSuchProgram(given, similar(given, apps));
  const plan = startMenuLaunch(hit);
  return typeof plan !== 'string' && (t.path || t.url) ? `${hit.name} cannot be given a document this way; open the document alone, or open it from inside the program` : plan;
}
function startMenuLaunch(hit: StartApp): Launch | string {
  const store = /^[\w.-]+_[a-z0-9]{13}![\w.-]+$/i.test(hit.id), file = hit.target ?? (!store && hit.id.includes('\\') ? hit.id : undefined);
  const runs = (s: string) => programProblem(s) === 'runs';
  if (/^\w[\w+.-]+:\/\//.test(hit.target || hit.id)) return `${hit.name} is a shortcut to an address, not a program; ${HIMSELF}`;
  if (runs(hit.name) || /\b(prompt|python|idle|bash|shell|uninstall|odinstal\w*)\b/.test(named(hit.name)) || /[\u0000-\u001f"]/.test(hit.id)
    || (file ? !/\.exe$/i.test(file) || runs(base(file)) : false) || /terminal|powershell|python|ubuntu|debian|linux|suse|\bwsl\b|\bcmd\b/i.test(file ? base(file) : hit.id)) return `${hit.name} can run commands, so it is not opened; ${HIMSELF}`;
  return { program: EXPLORER, argv: [`shell:AppsFolder\\${hit.id}`], apps: file ? [base(file)] : [], title: hit.name.toLowerCase(), ...(file && /^[a-z]:\\/i.test(file) ? { file } : {}) };
}

/**
 * The window that the launch opened: new since `before`, visible, and of the right program when we know it.
 * `waited`: long enough that a single new window of another program must be it. Store apps run under names we cannot guess.
 */
export function findOpened(now: WindowRef[], before: ReadonlySet<number>, plan: Pick<Launch, 'apps' | 'title'>, pid?: number, waited = false): WindowRef | null {
  const fresh = now.filter(w => !before.has(w.windowId) && w.title.trim() && w.bounds.width > 60 && w.bounds.height > 60).sort((a, b) => a.z - b.z);
  return fresh.find(w => w.pid === pid) ?? fresh.find(w => plan.apps.includes(w.app.toLowerCase()) || !!plan.title && w.title.toLowerCase().includes(plan.title)) ?? (waited && fresh.length === 1 ? fresh[0]! : null);
}
/** The window of a program that was already open and shows itself instead of opening another one. */
export const findRunning = (now: WindowRef[], plan: Pick<Launch, 'apps' | 'title'>): WindowRef | null =>
  [...now].sort((a, b) => a.z - b.z).find(w => w.title.trim() !== '' && (plan.apps.includes(w.app.toLowerCase()) || !!plan.title && w.title.toLowerCase() === plan.title)) ?? null;
