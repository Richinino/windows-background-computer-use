// What must not be started: the one set of rules for the service (`open`, `use_mouse`) and the engine (`open`, `act`).
import { win32 } from 'node:path';
import type { Probe } from '../contract.ts';
import { keyName } from '../win/keys.ts';
import { appBase, fold } from './text.ts';

const TERMINALS = ['windowsterminal*', 'wt', 'openconsole', 'conhost', 'cmd', 'powershell*', 'pwsh*', 'wsl*', 'bash', 'sh', 'zsh', 'git-bash', 'git-cmd', 'ubuntu*', 'debian*', 'kali*', 'mintty', 'msys2*',
  'alacritty*', 'wezterm*', 'putty*', 'kitty*', 'hyper', 'tabby', 'terminus', 'warp*', 'ghostty*', 'rio', 'contour', 'conemu*', 'cmder*', 'mobaxterm*', 'securecrt*', 'xshell*', 'termius', 'fluentterminal*', 'extraterm', 'nu', 'far'];
const AGENTS = ['orca*', 'claude*', 'codex*'];
/** Editors with a terminal inside. */
const EDITORS = ['code', 'code - *', 'vscodium*', 'codium*', 'cursor*', 'windsurf*', 'zed*', 'positron*', 'trae*', 'kiro*', 'antigravity*', 'void', 'devenv', 'eclipse*', 'spyder*', 'rstudio*',
  'idea*', 'pycharm*', 'webstorm*', 'phpstorm*', 'goland*', 'clion*', 'rider*', 'rubymine*', 'datagrip*', 'dataspell*', 'rustrover*', 'aqua*', 'fleet*', 'studio', 'studio64', 'jetbrains*'];
/** Start menu and search start whatever is typed into them. */
const SYSTEM = ['searchhost', 'searchapp', 'searchui', 'startmenuexperiencehost', 'shellexperiencehost', 'lockapp', 'consent', 'computer use'];
const matcher = (list: string[]) => new RegExp(`^(${list.map(p => p.replace(/[.+()[\]]/g, '\\$&').replace(/\*$/, '.*')).join('|')})$`);
const NAMES = matcher([...TERMINALS, ...AGENTS, ...EDITORS, ...SYSTEM]);
/** Kept apart from the window check, so that `open` can ask before there is a window. */
export const isLookOnlyApp = (app: string): boolean => NAMES.test(fold(appBase(app.trim())));
/** What people call these programs instead of their file name. */
export const isLookOnlyName = (name: string): boolean => isLookOnlyApp(name)
  || /power\s*shell|command prompt|prikazov|\bterminal|visual studio|\bvs ?code\b|\b(intellij|pycharm|webstorm|phpstorm|goland|clion|rider|rubymine|rustrover|datagrip|android studio)\b|\b(claude|orca|cursor|windsurf)\b/.test(fold(name));

export const isExplorer = (app: string): boolean => fold(appBase(app)) === 'explorer';
// ---- Explorer: opening an item can start a program, and its row does not tell, because known extensions are hidden ("faktúra.pdf" may be faktúra.pdf.exe) ----
export const NO_OPENING = 'V Prieskumníkovi služba myšou ani cez kontextovú ponuku nič neotvára a nevkladá, lebo by sa tak dal spustiť program, skript alebo príkaz a prípona súboru býva skrytá. Súbor alebo priečinok otvor cez open s path, tam sa prípona skontroluje.';
/** Menu key and Shift+F10. From the context menu one can open, run, and paste into the address field. */
export function opensMenu(keys: string[]): boolean {
  const names = keys.map(k => keyName(k.trim() || k)), has = (k: string) => names.includes(k);
  return has('menu') || (has('shift') && has('f10'));
}
/** Enter opens the selected item, Space presses the button that has the focus. Alt+Enter only shows properties. */
export function pressesFocus(keys: string[]): boolean {
  const names = keys.map(k => keyName(k.trim() || k)), has = (k: string) => names.includes(k);
  return has('space') || (has('enter') && !has('alt'));
}
/** Buttons and menu items that open, run or paste. */
export const isOpener = (name: string): boolean => /^(otvor|spust|open|run\b|prilep|vloz|paste|windows powershell|powershell|terminal)/.test(fold(name).trim());
/** What the mouse may do with the thing under the pointer. Unknown counts as no. A file dropped on a program starts it, and rows do not say what they are. */
export const mayPress = (p: Probe | null): boolean => !!p && !isOpener(p.name ?? '');
export const mayDrop = (p: Probe | null): boolean => mayPress(p) && !/^(ListItem|DataItem|Edit|ComboBox)$/.test(p!.role ?? '');

// ---- open: programs ----
/** Endings that run something when they are opened. */
export const RUNS_CODE = /\.(bat|cmd|com|ps1|psm1|psd1|ps1xml|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|wsc|hta|msi|msp|mst|msix|msixbundle|appx|appxbundle|appinstaller|msc|reg|scr|cpl|lnk|url|pif|jar|jnlp|py|pyw|pyz|pyc|rb|pl|php|sh|bash|exe|appref-ms|application|sct|scf|inf|chm|hlp|settingcontent-ms|dll)$/i;
/** Besides the look-only programs: system tools and interpreters that run what they are given. */
const RUNNERS = /^(mshta|wscript|cscript|rundll32|regsvr32|regedit|reg|msiexec|schtasks|taskkill|sc|net|netsh|wmic|certutil|bitsadmin|mmc|control|at|forfiles|installutil|msbuild|regasm|regsvcs|cmstp|psexec|shutdown|cua-driver|pcalua|ftp|ssh|scp|sftp|curl|tar|runas|winrs|odbcconf|presentationhost|msdt|wusa|dism|hh|infdefaultinstall|mavinject|verclsid|diskpart|format|bcdedit|vssadmin|wbadmin|cipher|takeown|icacls|robocopy|xcopy|setx|systemreset|idle|python[\d.]*w?|pyw?|node|deno|bun|ruby|perl|php|javaw?)$/;
/** Only an administrator can put a program there, so a download cannot be hidden there. */
const INSTALLED = /^c:\\(program files( \(x86\))?|windows)\\/, WRITABLE = /^c:\\windows\\(temp|tasks|tracing|debug|registration|servicing|system32\\(tasks|spool|com|fxstmp|microsoft)|syswow64\\(tasks|com|fxstmp))\\/;
/** Why this program is not opened, or null. */
export function programProblem(given: string): 'runs' | 'place' | null {
  const app = given.trim().replace(/[. ]+$/, ''), base = fold(appBase(app));
  if (isLookOnlyName(base) || isLookOnlyName(app) || RUNNERS.test(base) || /[|&;<>`"%\r\n]|\s[-/]\w/.test(app)) return 'runs';
  if (RUNS_CODE.test(app) && !/\.exe$/i.test(app)) return 'runs';
  if (!/[\\/:]/.test(app)) return null;
  const path = win32.normalize(app).toLowerCase();
  return /^c:\\[^:]*\.exe$/.test(path) && INSTALLED.test(path) && !WRITABLE.test(path) ? null : 'place';
}
