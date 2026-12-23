// Starts a program without giving it the foreground. The driver can do it too, but needs 8 to 11 s because it first searches all installed apps.
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { win32 } from 'node:path';
import { promisify } from 'node:util';
import { EngineError } from '../contract.ts';
import { programProblem } from '../privacy/starts.ts';
import { hasFields, windowsFields, type Fields } from './edit.ts';
import { FROM_INTERNET, NOT_INSTALLED, type StartApp } from './launch.ts';

/** Starts `program` (full path, or an image name such as msedge.exe). null: not found here, somebody else has to try. */
export type Starter = (program: string, args: string[]) => number | null;

/** One argument the way Windows programs take their command line apart. */
export function quoteArg(a: string): string {
  return a && !/[\s"]/.test(a) ? a : `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

const SHOW_NO_ACTIVATE = 4, USE_SHOW_WINDOW = 1, NEW_GROUP = 0x200, NEEDS_ADMIN = 740;
type Win = { /** 0, or the Windows error. */ tie(pid: number): number; owner(windowId: number): number; create(exe: string, line: string, cwd: string): { pid: number } | { error: number }; appPath(image: string): string | null; number(root: number, key: string, name: string): number | null };
let win: Win | undefined;

function locate(program: string): string | undefined {
  win ??= load();
  const dir = process.env.SystemRoot ?? 'C:\\Windows';
  return (win32.isAbsolute(program) ? [program] : [win.appPath(program), win32.join(dir, 'System32', program), win32.join(dir, program)]).find(p => p && /\.exe$/i.test(p) && isThere(p)) ?? undefined;
}
function create(exe: string, args: string[]): number {
  const r = (win ??= load()).create(exe, [`"${exe}"`, ...args.map(quoteArg)].join(' '), win32.dirname(exe));
  if ('pid' in r) return r.pid;
  throw new EngineError('failed', r.error === NEEDS_ADMIN ? 'the app needs administrator rights' : `Windows could not start the app (error ${r.error})`);
}

/** Starts what it is told to. For our own tests; `open` goes through startInstalled. */
export const startProgram: Starter = (program, args) => {
  if (process.platform !== 'win32') return null;
  const exe = locate(program);
  return exe ? create(exe, args) : null;
};
/** For `open`: looks at the real file behind the name once more before it starts it. */
export const startInstalled: Starter = (program, args) => {
  if (process.platform !== 'win32') return null;
  const exe = locate(program);
  if (!exe) return null;
  let real = exe;
  try { real = realpathSync.native(exe); } catch { /* the names of Store apps in WindowsApps cannot be resolved */ }
  const why = programProblem(real) === 'runs' ? 'this program can run commands, so it is not opened; the user can open it himself'
    : real.toLowerCase() !== exe.toLowerCase() && programProblem(real) ? NOT_INSTALLED : fromInternet(real) ? FROM_INTERNET : null;
  if (why) throw new EngineError('unsupported', why);
  return create(exe, args);
};
/** Execution aliases of Store apps exist, but cannot be opened like a file. */
const isThere = (p: string) => { try { lstatSync(p); return true; } catch { return false; } };
/** Windows writes down next to a file that it came from the internet (zone 3) or from a restricted site (4). */
export function fromInternet(path: string): boolean {
  let mark: string;
  try { mark = readFileSync(`${path}:Zone.Identifier`, 'utf8'); } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT'; }
  return Number(/^\s*ZoneId\s*=\s*(\d+)/im.exec(mark)?.[1] ?? 3) >= 3;
}

/** What Windows knows about programs and folders. */
export interface System { exists(path: string): boolean; isFolder(path: string): boolean; /** The program registered under its file name, see App Paths. */ registered(image: string): string | null; /** Came from the internet. */ marked(path: string): boolean; /** The Start menu. Reading it takes seconds, so an older list is good enough unless `fresh`. */ apps(fresh?: boolean): Promise<StartApp[]>; /** Classic text fields. */ hasFields(windowId: number): boolean; field: Fields }
let known: { at: number; apps: StartApp[] } | undefined, reading: Promise<StartApp[]> | undefined;
const OLD_MS = 300_000, NEW_MS = 10_000;
export const windowsSystem: System = {
  exists: p => isThere(p),
  isFolder: p => { try { return statSync(p).isDirectory(); } catch { return false; } },
  registered: image => process.platform === 'win32' ? (win ??= load()).appPath(image) : null,
  marked: p => fromInternet(p),
  hasFields,
  field: windowsFields,
  async apps(fresh = false) {
    if (process.platform !== 'win32') return [];
    const age = known ? Date.now() - known.at : Infinity;
    if (age > (fresh ? NEW_MS : OLD_MS)) reading ??= readMenu().finally(() => { reading = undefined; });
    if (!known || fresh) return reading ?? known!.apps;
    reading?.catch(() => {}); // the older list will do meanwhile
    return known.apps;
  },
};
async function readMenu(): Promise<StartApp[]> {
  // A fixed command without anything from the caller in it.
  const { stdout } = await promisify(execFile)(win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -Compress @((New-Object -ComObject Shell.Application).NameSpace("shell:AppsFolder").Items() | ForEach-Object { [pscustomobject]@{ Name = $_.Name; AppID = $_.Path; Target = $_.ExtendedProperty("System.Link.TargetParsingPath") } })'],
    { windowsHide: true, timeout: 15_000, maxBuffer: 4 << 20, encoding: 'utf8' });
  known = { at: Date.now(), apps: readStartApps(stdout) };
  return known.apps;
}
export function readStartApps(json: string): StartApp[] {
  const list: unknown = JSON.parse(json);
  return (Array.isArray(list) ? list : [list]).flatMap((a: any) => typeof a?.Name === 'string' && typeof a.AppID === 'string' ? [{ name: a.Name, id: a.AppID, ...(typeof a.Target === 'string' && a.Target ? { target: a.Target } : {}) }] : []);
}

/**
 * Ties a process to ours: Windows ends it as soon as this process is gone, however that happened. One job for our whole life, because
 * the separate browser that the driver started belongs to it too and may outlive the driver.
 */
export function endWithUs(pid: number): void {
  if (process.platform !== 'win32') return;
  const code = (win ??= load()).tie(pid);
  if (code) throw new EngineError('failed', `the driver could not be tied to this process (Windows error ${code})`);
}

const USER = -2147483647, MACHINE = -2147483646; // HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE
const POLICIES = { 'samsunginternet.exe': 'Samsung\\Internet', 'chrome.exe': 'Google\\Chrome', 'msedge.exe': 'Microsoft\\Edge' };
/** Browsers that a Windows policy tells to keep drawing covered windows. Read only; the policy counts for a browser started after it was set. */
export function browsersThatKeepDrawing(): string[] {
  if (process.platform !== 'win32') return [];
  const w = win ??= load();
  return Object.entries(POLICIES).filter(([, key]) => [MACHINE, USER].map(r => w.number(r, `Software\\Policies\\${key}`, 'WindowOcclusionEnabled')).find(v => v !== null) === 0).map(([app]) => app);
}

/** Process that owns a window, 0 when there is no such window. */
export function ownerOf(windowId: number): number { return process.platform === 'win32' ? (win ??= load()).owner(windowId) : 0; }

function load(): Win {
  const koffi = createRequire(import.meta.url)('koffi') as typeof import('koffi');
  const kernel = koffi.load('kernel32.dll'), advapi = koffi.load('advapi32.dll');
  const CreateProcessW = kernel.func('bool __stdcall CreateProcessW(str16 app, _Inout_ void *line, intptr_t pa, intptr_t ta, bool inherit, uint32_t flags, intptr_t env, str16 cwd, void *startup, _Out_ void *info)');
  const CloseHandle = kernel.func('bool __stdcall CloseHandle(intptr_t h)');
  const GetLastError = kernel.func('uint32_t __stdcall GetLastError()');
  const RegGetValueW = advapi.func('int32_t __stdcall RegGetValueW(intptr_t root, str16 key, str16 name, uint32_t flags, intptr_t type, _Out_ void *data, _Inout_ void *size)');
  const GetWindowThreadProcessId = koffi.load('user32.dll').func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)');
  const CreateJobObjectW = kernel.func('intptr_t __stdcall CreateJobObjectW(intptr_t attributes, intptr_t name)');
  const SetInformationJobObject = kernel.func('bool __stdcall SetInformationJobObject(intptr_t job, int cls, void *info, uint32_t size)');
  const AssignProcessToJobObject = kernel.func('bool __stdcall AssignProcessToJobObject(intptr_t job, intptr_t process)');
  const OpenProcess = kernel.func('intptr_t __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)');
  let job = 0; // never closed by us: closing it, which Windows does when we end, is what ends the others
  return {
    tie(pid) {
      if (!job) {
        const made = Number(CreateJobObjectW(0, 0)), info = Buffer.alloc(144); // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on 64-bit Windows
        info.writeUInt32LE(0x2000, 16); // LimitFlags = KILL_ON_JOB_CLOSE
        if (!made || !SetInformationJobObject(made, 9, info, info.length)) return (GetLastError() as number) || 1;
        job = made;
      }
      const h = Number(OpenProcess(0x0101, false, pid)); // PROCESS_SET_QUOTA | PROCESS_TERMINATE
      if (!h) return (GetLastError() as number) || 1;
      const ok = AssignProcessToJobObject(job, h), code = ok ? 0 : (GetLastError() as number) || 1;
      CloseHandle(h);
      return code;
    },
    owner(windowId) { const pid = [0]; return GetWindowThreadProcessId(windowId, pid) ? pid[0]! : 0; },
    create(exe, line, cwd) {
      const startup = Buffer.alloc(104), info = Buffer.alloc(24); // STARTUPINFOW and PROCESS_INFORMATION on 64-bit Windows
      startup.writeUInt32LE(104, 0);
      startup.writeUInt32LE(USE_SHOW_WINDOW, 60);
      startup.writeUInt16LE(SHOW_NO_ACTIVATE, 64);
      if (!CreateProcessW(exe, Buffer.from(`${line}\0`, 'utf16le'), 0, 0, false, NEW_GROUP, 0, cwd, startup, info)) return { error: GetLastError() as number };
      CloseHandle(info.readBigInt64LE(0));
      CloseHandle(info.readBigInt64LE(8));
      return { pid: info.readUInt32LE(16) };
    },
    number(root, key, name) {
      const data = Buffer.alloc(4), size = Buffer.alloc(4);
      size.writeUInt32LE(4, 0);
      return RegGetValueW(root, key, name, 0x10, 0, data, size) === 0 ? data.readUInt32LE(0) : null;
    },
    /** Where the program registered itself, the same place the Run dialog looks. */
    appPath(image) {
      for (const root of [USER, MACHINE]) {
        const data = Buffer.alloc(2048), size = Buffer.alloc(4);
        size.writeUInt32LE(data.length, 0);
        if (RegGetValueW(root, `Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${image}`, null, 2, 0, data, size) !== 0) continue;
        const path = data.subarray(0, size.readUInt32LE(0)).toString('utf16le').replace(/\0+$/, '').replace(/^"|"$/g, '');
        if (win32.isAbsolute(path)) return path;
      }
      return null;
    },
  };
}
