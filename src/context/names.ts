import { appBase, fold } from '../privacy/text.ts';

const APPS: Record<string, string> = {
  msedge: 'Edge', chrome: 'Chrome', firefox: 'Firefox', brave: 'Brave', opera: 'Opera', vivaldi: 'Vivaldi', explorer: 'Prieskumník', notepad: 'Poznámkový blok',
  winword: 'Word', excel: 'Excel', powerpnt: 'PowerPoint', outlook: 'Outlook', olk: 'Outlook', onenote: 'OneNote', acrobat: 'Acrobat', code: 'VS Code', windowsterminal: 'Terminál',
  powershell: 'PowerShell', pwsh: 'PowerShell', cmd: 'Príkazový riadok', systemsettings: 'Nastavenia', 'ms-teams': 'Teams', mspaint: 'Skicár', photos: 'Fotky', taskmgr: 'Správca úloh',
  calculatorapp: 'Kalkulačka', snippingtool: 'Výstrižky', blender: 'Blender', claude: 'Claude', orca: 'Orca', discord: 'Discord', spotify: 'Spotify', whatsapp: 'WhatsApp', steam: 'Steam',
};
export function friendlyApp(app: string): string {
  const base = appBase(app), k = fold(base);
  if (/^samsung ?(internet|browser)/.test(k)) return 'Samsung Browser';
  return APPS[k] ?? (base && base[0]!.toUpperCase() + base.slice(1));
}

const ROLES: Record<string, string> = {
  Button: 'tlačidlo', SplitButton: 'tlačidlo', Edit: 'pole', ComboBox: 'výber', CheckBox: 'zaškrtávacie pole', RadioButton: 'prepínač', Hyperlink: 'odkaz', ListItem: 'položka', TreeItem: 'položka',
  DataItem: 'položka', MenuItem: 'položka ponuky', Menu: 'ponuka', TabItem: 'karta', Tab: 'karty', Text: 'text', Image: 'obrázok', Slider: 'posuvník', List: 'zoznam', Table: 'tabuľka', Tree: 'strom',
  Header: 'hlavička', HeaderItem: 'hlavička', ToolBar: 'panel nástrojov', StatusBar: 'stavový riadok', ProgressBar: 'priebeh', Group: 'skupina',
};
export const slovakRole = (role?: string) => (role && ROLES[role]) || 'prvok';
