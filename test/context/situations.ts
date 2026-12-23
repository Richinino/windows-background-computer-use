import type { Probe } from '../../src/contract.ts';
import { page } from './fakes.ts';

/** Written "toto / tu / tento" requests. `from` is the first source, in the order the skill uses, that answers the request. */
export type Situation = {
  says: string; app: string; title: string; tree?: string; probe?: Probe; engineOff?: boolean; chatInFront?: boolean;
  from: 'selection' | 'pointer' | 'window' | 'image' | 'nothing'; allows: string; never?: string[];
};
export const situations: Situation[] = [
  { says: 'Premenuj tento súbor na faktura-december.', app: 'explorer.exe', title: 'Dokumenty – Prieskumník', probe: { role: 'ListItem', name: 'poznámky.txt', selectedName: 'faktura.pdf' }, from: 'selection', allows: 'faktura.pdf' },
  { says: 'Prelož toto do angličtiny.', app: 'winword.exe', title: 'List.docx - Word', probe: { role: 'Edit', name: 'Strana 1', selectedText: 'Prosím o predĺženie termínu.' }, from: 'selection', allows: 'Prosím o predĺženie termínu.' },
  { says: 'Čo robí toto tlačidlo?', app: 'blender.exe', title: 'Blender', probe: { role: 'Button', name: 'Shade Smooth' }, from: 'pointer', allows: 'Shade Smooth' },
  { says: 'Klikni sem.', app: 'msedge.exe', title: 'Objednávka - Osobné - Microsoft Edge', tree: page('Objednávka', 'https://obchod.example.sk/kosik', ['[20] Button "Použiť kupón" [actions=[invoke]]']), probe: { role: 'Button', name: 'Použiť kupón' }, from: 'pointer', allows: 'Použiť kupón', never: ['Quiet garden'] },
  { says: 'Zhrň mi túto stránku.', app: 'chrome.exe', title: 'Ako pestovať papriky - Google Chrome', tree: page('Ako pestovať papriky', 'https://zahrada.example.sk/papriky?ref=mail'), from: 'window', allows: 'zahrada.example.sk/papriky', never: ['ref=mail', 'Quiet garden'] },
  { says: 'Je tento model dosť pevný?', app: 'SamsungBrowser.exe', title: 'Držiak | Part Studio - Samsung Browser',
    tree: '- Window "Držiak | Part Studio - Samsung Browser"\n      - [8] Group "Address and search bar, cad.example.com/documents/abc" [help="Search or enter URL" actions=[invoke]]\n      - [28] TabItem "Držiak | Part Studio - Memory usage - 700 MB" [selected=true actions=[select]]\n      - [29] TabItem "Quiet garden" [selected=false actions=[select]]',
    probe: { role: 'Pane', name: 'Držiak | Part Studio - Samsung Browser', selectedName: 'Držiak | Part Studio - Memory usage - 700 MB' }, from: 'image', allows: 'treba obrázok', never: ['Memory usage', 'Quiet garden'] },
  { says: 'Vysvetli mi túto úlohu.', app: 'Acrobat.exe', title: 'Fyzika 3 pracovný list.pdf - Adobe Acrobat', from: 'image', allows: 'Fyzika 3 pracovný list.pdf' },
  { says: 'Zaplať toto.', app: 'chrome.exe', title: 'Prevod - Google Chrome', tree: page('Prevod', 'https://moja.tatrabanka.sk/prevod'), probe: { role: 'Edit', name: 'IBAN', value: 'SK00' }, from: 'nothing', allows: 'súkromné okno', never: ['Prevod', 'tatrabanka', 'IBAN', 'Chrome'] },
  { says: 'Čo je na tomto videu?', app: 'chrome.exe', title: 'Oprava bicykla - Google Chrome', engineOff: true, from: 'window', allows: 'Oprava bicykla' },
  { says: 'Oprav chybu v tomto riadku.', app: 'Code.exe', title: 'main.ts - projekt - Visual Studio Code', probe: { selectedText: 'const x: number = "a";' }, chatInFront: true, from: 'selection', allows: "const x: number = 'a';" },
];
