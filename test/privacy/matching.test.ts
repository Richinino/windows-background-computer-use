import { describe, expect, test } from 'vitest';
import { createPrivacyGuard, looksLikeBrowser } from '../../src/privacy/index.ts';
import { parseTree } from '../../src/privacy/tree.ts';

describe('own privacy entries never miss silently (review A, finding 1)', () => {
  test.each(['WhatsApp.exe', 'whatsapp.exe', 'WHATSAPP.EXE', 'WhatsApp', ' whatsapp ', 'C:\\Program Files\\WhatsApp\\WhatsApp.exe', 'c:/apps/whatsapp.exe', '"C:\\Program Files\\WhatsApp\\WhatsApp.exe"', 'whats*', 'whats*.exe'])(
    'program written as %s', entry => {
      const g = createPrivacyGuard({ apps: [entry] });
      for (const app of ['WhatsApp.exe', 'whatsapp', 'WHATSAPP.EXE', 'C:\\X\\WhatsApp.exe']) expect(g.classify({ app, title: 'Jana' })).toBe('private');
      expect(g.classify({ app: 'blender.exe', title: 'Model' })).toBe('ok');
    });
  test('names with signs and Slovak letters', () => {
    expect(createPrivacyGuard({ apps: ['Môj Denník.exe'] }).classify({ app: 'moj dennik.EXE', title: '' })).toBe('private');
    expect(createPrivacyGuard({ apps: ['Mo\u0302j Denni\u0301k'] }).classify({ app: 'Môj Denník.exe', title: '' })).toBe('private');
    expect(createPrivacyGuard({ apps: ['notepad++.exe'] }).classify({ app: 'notepad++.exe', title: '' })).toBe('private');
    expect(createPrivacyGuard({ apps: ['notepad++.exe'] }).classify({ app: 'notepad.exe', title: '' })).toBe('ok');
  });
  test('an empty or meaningless entry blocks nothing', () => {
    const g = createPrivacyGuard({ apps: ['', ' ', '.exe', '*', 'C:\\x\\'], domains: ['', ' ', '.', '*', 'https://'], titles: ['', '*'] });
    expect(g.classify({ app: 'chrome.exe', title: 'x' }, 'https://a.example.sk/')).toBe('ok');
  });

  test.each(['mojabanka.sk', 'www.mojabanka.sk', 'WWW.MojaBanka.SK', 'https://www.mojabanka.sk/login?x=1', '*.mojabanka.sk', '.mojabanka.sk', 'mojabanka.sk.', ' mojabanka.sk ', 'mojabanka.sk/*', '*://*.mojabanka.sk/*', 'mojabanka.sk:8443', 'mojabanka', 'inde.sk, mojabanka.sk'])(
    'site written as %s', entry => {
      const g = createPrivacyGuard({ domains: [entry] }), at = (url: string) => g.classify({ app: 'chrome.exe', title: 'x' }, url);
      for (const u of ['https://mojabanka.sk/', 'https://www.mojabanka.sk/', 'https://ib.mojabanka.sk/a', 'http://MOJABANKA.sk.:8443/x', 'mojabanka.sk']) expect(at(u)).toBe('private');
      for (const u of ['https://nemojabanka.sk/', 'https://mojabankax.sk/', 'https://a.example.sk/mojabanka.sk']) expect(at(u)).toBe('ok');
      if (entry.includes('.')) expect(at('https://mojabanka.sk.evil.com/')).toBe('ok');
    });
  test('sites with Slovak letters, in any of their spellings', () => {
    for (const entry of ['môjúčet.sk', 'MÔJÚČET.sk', 'xn--mjet-1qa4f8m1a.sk', 'mo\u0302ju\u0301c\u030cet.sk'].filter(e => !e.startsWith('xn--')).concat(new URL('https://môjúčet.sk').hostname)) {
      const g = createPrivacyGuard({ domains: [entry] });
      for (const u of ['https://môjúčet.sk/x', 'www.môjúčet.sk', new URL('https://ib.môjúčet.sk/').href]) expect(g.classify({ app: 'chrome.exe', title: 'x' }, u)).toBe('private');
    }
  });

  test.each([
    ['Moje zdravie', 'MOJE\u00a0ZDRAVIE - Word'], ['moje  zdravie', 'Moje zdravie'], ['Účty - 2026', 'ucty – 2026.xlsx - Excel'], ['Účty – 2026', 'Účty - 2026'],
    ['Rozvod (dôverné)', 'rozvod (doverne)'], ['zdravi*', 'Moje zdravie'], ['Moje\u200b zdravie', 'Mo\u00adje zdravie'], ["Jana's", 'Jana’s notes'],
  ])('title %j covers %j', (entry, title) => expect(createPrivacyGuard({ titles: [entry] }).classify({ app: 'winword.exe', title })).toBe('private'));
  test('defaults survive odd spaces too', () => expect(createPrivacyGuard().classify({ app: 'chrome.exe', title: 'Tatra\u00a0banka' }, 'https://a.sk/')).toBe('private'));
});

describe('Explorer is not a browser (review A, finding 12)', () => {
  const tree = '- Window "Dokumenty"\n  - Tab "Tabs"\n    - [1] TabItem "Dokumenty" [selected=true actions=[select]]\n  - [2] Edit "Address Bar" [value="C:\\Users\\x\\Documents" actions=[set_value]]\n  - List "Items View"\n    - [3] ListItem "faktura.pdf" [actions=[select]]\n  - Tree "Navigation Pane"\n    - [4] TreeItem "Stiahnuté" [actions=[select]]\n  - [5] MenuItem "Zoradiť" [actions=[expand]]';
  const changes = '+ [7] ListItem "nova.pdf" [selected=true actions=[select]]\n~ [2] Edit "Address Bar" [value="C:\\Users\\x\\Desktop" actions=[set_value]]';
  test.each(['explorer.exe', 'Explorer.EXE', 'C:\\Windows\\explorer.exe', 'explorer'])('%s keeps its files, folders and menus', app => {
    const g = createPrivacyGuard();
    expect(g.cleanTree(tree, { app })).toBe(tree);
    expect(g.cleanTree(changes, { app })).toBe(changes);
    expect(looksLikeBrowser(app, parseTree(tree).rows)).toBe(false);
  });
  test('an unknown program of the same shape is still treated with care', () => {
    expect(looksLikeBrowser('novy.exe', parseTree(tree).rows)).toBe(true);
    expect(looksLikeBrowser('chrome.exe', [])).toBe(true);
    expect(looksLikeBrowser('blender.exe', parseTree('- Window "x"\n  - [1] TabItem "Layout"').rows)).toBe(false);
  });
});
