import { describe, expect, test } from 'vitest';
import { createPrivacyGuard, defaultPrivacy } from '../../src/privacy/index.ts';

const g = createPrivacyGuard();
const page = (url: string, title = 'Stránka') => g.classify({ app: 'msedge.exe', title }, url);

describe('classify', () => {
  test.each(['NordPass.exe', 'NordPass', 'Bitwarden.exe', '1Password.exe', 'KeePass.exe', 'KeePassXC', 'C:\\Program Files\\KeePass\\KeePass.exe'])(
    'password manager %s is private', app => expect(g.classify({ app, title: 'Trezor' })).toBe('private'));

  test.each([
    'https://moja.tatrabanka.sk/html', 'tatrabanka.sk', 'https://www.slsp.sk/', 'https://george.slsp.sk/x', 'https://nib.vub.sk/', 'https://ib.csob.sk/',
    'https://www.csob.cz/', 'https://ib.365.bank/', 'https://online.mbank.sk/', 'https://online.mbank.cz', 'https://ib.fio.sk/', 'https://ib.fio.cz/',
    'https://app.revolut.com/home', 'https://wise.com/home', 'https://TATRABANKA.SK./', 'https://user@tatrabanka.sk:443/x',
    'https://checkout.stripe.com/c/pay/1', 'https://www.paypal.com/x', 'https://gate.gopay.cz/', 'https://shop.example.com/checkout/2', 'https://shop.example.com/sk/pokladna',
    'view-source:https://moja.tatrabanka.sk/', 'blob:https://moja.tatrabanka.sk/1-2', 'https://vault.bitwarden.com/#/vault', 'chrome://password-manager/passwords', 'edge://wallet/passwords', 'about:logins', 'chrome://settings/passwords',
  ])('%s is private', url => expect(page(url)).toBe('private'));

  test.each([
    'https://tatrabanka.sk.evil.com/', 'https://nottatrabanka.sk/', 'https://tatrabanka.sk@evil.com/', 'https://evil.com/tatrabanka.sk', 'https://evil.com/?u=tatrabanka.sk',
    'https://otherwise.com/', 'http://localhost:3000/checkout', 'http://127.0.0.1:5173/pokladna', 'https://cad.example.com/documents/abc',
  ])('%s is not private', url => expect(page(url)).toBe('ok'));

  test.each(['Nová karta – InPrivate', 'x - Google Chrome (Incognito)', 'x - Google Chrome (Inkognito)', 'x — Mozilla Firefox Private Browsing', 'Mozilla Firefox — Súkromné prehliadanie',
    'x - Secret mode - Samsung Browser', 'Prehľad účtov | Tatra banka', 'Prihlásenie do Tatra banky', 'Revolut'])(
    'title "%s" is private', title => expect(page('https://example.com/', title)).toBe('private'));

  test.each(['Revolution of 1848', 'Otherwise', 'Fiora'])('title "%s" is ok', title => expect(page('https://example.com/', title)).toBe('ok'));

  test('a browser without a readable address cannot be decided', () => {
    expect(g.classify({ app: 'SamsungBrowser.exe', title: 'Doc' })).toBe('unknown');
    expect(g.classify({ app: 'chrome', title: 'Doc' }, '')).toBe('unknown');
    expect(g.classify({ app: 'chrome', title: 'Doc' }, 'just some words')).toBe('unknown');
    expect(g.classify({ app: '', title: 'Doc' })).toBe('unknown');
  });
  test('an ordinary program needs no address', () => expect(g.classify({ app: 'notepad.exe', title: 'poznámky.txt' })).toBe('ok'));

  test('own entries are added to the defaults, never instead of them', () => {
    const own = createPrivacyGuard({ apps: ['Denník'], domains: ['https://moje.zdravie.sk/login', ''], titles: ['Rozvod (dôverné)', ' '] });
    expect(own.classify({ app: 'dennik.exe', title: '' })).toBe('private');
    expect(own.classify({ app: 'chrome.exe', title: 'x' }, 'https://a.moje.zdravie.sk/')).toBe('private');
    expect(own.classify({ app: 'winword.exe', title: 'rozvod (doverne) - Word' })).toBe('private');
    expect(own.classify({ app: 'NordPass', title: '' })).toBe('private');
    expect(own.classify({ app: 'winword.exe', title: 'Zmluva - Word' })).toBe('ok');
    expect(defaultPrivacy.apps).not.toContain('Denník');
  });
});

describe('cleanUrl', () => {
  test.each([
    ['https://user:pw@cad.example.com:8443/documents/abc?x=1#y', 'cad.example.com:8443/documents/abc'],
    ['cad.example.com/documents/abc?token=1', 'cad.example.com/documents/abc'],
    ['https://example.com/', 'example.com'],
    ['http://localhost:3000/a;jsessionid=9?b', 'localhost:3000/a'],
    ['localhost:3000/a', 'localhost:3000/a'],
    ['user:pw@example.com/x', 'example.com/x'],
    ['file:///C:/Users/x/a.pdf?z#p=2', 'file:///C:/Users/x/a.pdf'],
    ['chrome://settings/help?q=1', 'chrome://settings/help'],
    ['data:text/html,secret', 'data:'],
    ['javascript:alert(1)', 'javascript:'],
    ['', ''],
  ])('%s', (a, b) => expect(g.cleanUrl(a)).toBe(b));
  test('a title keeps its words but loses other tabs and address secrets', () => {
    expect(g.cleanUrl('Order form and 2 more pages - Personal - Microsoft\u200b Edge')).toBe('Order form');
    expect(g.cleanUrl('Chyba na https://a.example.com/x?token=1 dnes')).toBe('Chyba na a.example.com/x dnes');
  });
});
