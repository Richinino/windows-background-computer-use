import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { fakeWindow } from '../../src/engine/fake.ts';
import { findOpened, findRunning, NoSuchProgram, planOpen, planStartApp } from '../../src/engine/launch.ts';
import { fromInternet, quoteArg, readStartApps } from '../../src/engine/start.ts';
import { hasDocumentTabs, readOutput, scriptProblem, wrapScript } from '../../src/engine/script.ts';

describe('what open may start', () => {
  test.each([
    {}, { app: 'cmd' }, { app: 'CMD.exe' }, { app: 'cmd.exe. ' }, { app: 'Windows PowerShell' }, { app: 'Príkazový riadok' }, { app: 'C:\\Windows\\System32\\wscript.exe' }, { app: 'C:\\a\\tool.bat' }, { app: '..\\x.exe' },
    { path: 'C:\\a\\run.bat' }, { path: 'C:\\a\\run.bat. .' }, { path: 'C:\\a\\x.PS1' }, { path: 'C:\\a\\x.lnk' }, { path: 'C:\\a\\x.txt:evil.bat' }, { path: '\\\\server\\share\\a.pdf' }, { path: 'a.pdf' }, { path: 'C:\\Windows\\System32\\cmd.exe' },
{ app: 'slmgr.vbs' }, { app: 'x.bat' }, { app: 'services.msc' }, { app: 'python3' }, { app: 'python3.13' }, { app: 'Orca' }, { app: 'Visual Studio Code' },
    { app: 'C:\\Users\\x\\Downloads\\setup.exe' }, { path: 'C:\\Users\\x\\Downloads\\setup.exe' }, { app: 'C:\\Users\\x\\AppData\\Local\\Temp\\installer.exe' }, { app: 'C:\\Windows\\Temp\\a.exe' }, { app: 'C:\\Windows\\..\\Users\\x\\a.exe' }, { app: 'C:\\Program Files\\..\\a.exe' },
    { path: 'C:\\a\\x.docm' }, { path: 'C:\\a\\x.xls' }, { path: 'C:\\a\\x.reg' }, { path: 'C:\\a\\x.html' }, { path: 'C:\\a\\x.svg' }, { path: 'C:\\a\\x.neznáme' }, { path: 'C:\\a\\x.zip' },
    { url: 'file:///C:/x' }, { url: 'javascript:alert(1)' }, { url: 'ms-settings:' }, { url: 'nonsense' }, { app: '--flag' }, { path: 'C:\\a.pdf', url: 'https://a.sk' }, { app: 'notepad', path: 'C:\\a\\x.vbs' },
  ])('refuses %j', t => { expect(typeof planOpen(t, [])).toBe('string'); });

  test('a url opens a new window of the browser in front, with the flags that keep it readable in the background', () => {
    const p = planOpen({ url: 'https://a.sk/x y' }, [{ app: 'msedge.exe', z: 7 }, { app: 'SamsungInternet.exe', z: 3 }, { app: 'notepad.exe', z: 0 }]);
    expect(p).toMatchObject({ apps: ['samsunginternet.exe'], program: 'samsunginternet.exe' });
    const args = (p as any).argv;
    expect(args).toContain('--disable-features=CalculateNativeWinOcclusion');
    expect(args.slice(-2)).toEqual(['--new-window', 'https://a.sk/x%20y']);
    expect(planOpen({ url: 'https://a.sk' }, [])).toMatchObject({ apps: ['msedge.exe'] });
  });
  test('apps, files and folders', () => {
    const facts = { isFolder: (p: string) => p === 'C:\\d\\v1.2', isRegistered: (p: string) => p === 'C:\\Users\\x\\AppData\\Local\\Fusion\\Fusion.exe' }, explorer = 'C:\\Windows\\explorer.exe';
    expect(planOpen({ app: 'notepad' }, [])).toEqual({ program: 'notepad.exe', argv: [], apps: ['notepad.exe'] });
    expect(planOpen({ app: 'spotify' }, [])).toMatchObject({ argv: [expect.stringContaining('Occlusion'), expect.anything(), expect.anything()] });
    expect(planOpen({ app: 'firefox', url: 'https://a.sk' }, [])).toMatchObject({ argv: ['-new-window', 'https://a.sk/'] });
    expect(planOpen({ app: 'C:\\Program Files\\P\\Fusion.exe', path: 'C:\\d\\a.f3d' }, [])).toEqual({ program: 'C:\\Program Files\\P\\Fusion.exe', argv: ['C:\\d\\a.f3d'], apps: ['fusion.exe'] });
    expect(planOpen({ path: 'C:\\Users\\x\\AppData\\Local\\Fusion\\Fusion.exe' }, [], facts)).toMatchObject({ apps: ['fusion.exe'], argv: [] });
    // Documents too are started by us and never by the driver, which would pass its token on to them.
    expect(planOpen({ path: 'C:/d/Správa 1.pdf' }, [], facts)).toEqual({ program: explorer, argv: ['C:\\d\\Správa 1.pdf'], apps: [], title: 'správa 1' });
    expect(planOpen({ path: 'C:\\d\\v1.2' }, [], facts)).toEqual({ program: explorer, argv: ['C:\\d\\v1.2'], apps: ['explorer.exe'] });
    expect(planOpen({ path: 'C:\\d\\setup' }, [], facts)).toMatch(/no such folder/); // Windows would look for setup.exe
    expect(planOpen({ app: 'C:\\Users\\x\\Downloads\\setup.exe' }, [])).toMatch(/open it himself/);
  });
  test('the Start menu', () => {
    const apps = [{ name: 'Kalkulačka', id: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }, { name: 'Terminál', id: 'Microsoft.WindowsTerminal_8wekyb3d8bbwe!App' }, { name: 'Moje', id: '{6D809377-6AF0-444B-8957-A3773F02200E}\\Git\\git-bash.exe' },
      { name: 'Discord', id: 'com.squirrel.Discord.Discord' }, { name: 'Manuál', id: 'C:\\P\\manual.chm' }, { name: 'Web', id: 'https://a.sk/' }, { name: 'Kreslič', id: 'C:\\Users\\x\\AppData\\Local\\Kr\\kr.exe' }, { name: 'Uninstall Kreslič', id: 'C:\\Users\\x\\un.exe' }];
    const plan = (app: string, more = {}) => planStartApp({ app, ...more }, apps);
    expect(plan('kalkulacka')).toEqual({ program: 'C:\\Windows\\explorer.exe', argv: ['shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App'], apps: [], title: 'kalkulačka' });
    expect(plan('Kreslič')).toMatchObject({ apps: ['kr.exe'] });
    expect(typeof plan('Discord')).toBe('object');
    expect(plan('Nie je')).toMatchObject({ names: [] });
    for (const n of ['Terminál', 'Moje', 'Manuál', 'Web', 'Uninstall Kreslič']) expect(typeof plan(n)).toBe('string');
    expect(plan('Kreslič', { path: 'C:\\a.pdf' })).toMatch(/document/);
    expect(readStartApps('[{"Name":"A","AppID":"a"},{"Name":null}]')).toEqual([{ name: 'A', id: 'a' }]);
    expect(readStartApps('{"Name":"A","AppID":"a","Target":"C:\\\\A.exe"}')).toEqual([{ name: 'A', id: 'a', target: 'C:\\A.exe' }]);
  });
  test('the Start menu in another language, and the file behind an entry', () => {
    const calc = { name: 'Calculator', id: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }, map = { name: 'Character Map', id: '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\charmap.exe', target: 'C:\\Windows\\System32\\charmap.exe' };
    const plan = (app: string, apps: any[]) => planStartApp({ app }, apps);
    for (const n of ['Kalkulačka', 'kalkulacka', 'KALKULAČKA ', 'calculator']) expect(plan(n, [map, calc])).toMatchObject({ title: 'calculator' });
    for (const n of ['Mapa znakov', 'mapa  znakov', 'Character map']) expect(plan(n, [calc, map])).toMatchObject({ apps: ['charmap.exe'], file: 'C:\\Windows\\System32\\charmap.exe' });
    expect(plan('calculator', [{ ...calc, name: 'Kalkulačka' }])).toMatchObject({ title: 'kalkulačka' });
    // His own program of that name wins over a translation.
    expect(plan('kalkulačka', [calc, { name: 'Kalkulačka', id: 'moja', target: 'C:\\M\\m.exe' }])).toMatchObject({ apps: ['m.exe'] });
    for (const target of ['C:\\x\\cmd.exe', 'C:\\x\\a.bat', 'steam://run/1', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']) expect(typeof plan('Nástroj', [{ name: 'Nástroj', id: 'nejake.id', target }])).toBe('string');
  });
  test('a name that fits several programs or none gives names to choose from and starts nothing', () => {
    const apps = [...['Autodesk Fusion', 'Fusion Help', 'Paint', 'Paint 3D', 'Obsidian'].map(name => ({ name, id: name, target: `C:\\P\\${name}.exe` })), { name: 'Uninstall Fusion', id: 'u', target: 'C:\\P\\u.exe' }, { name: 'Fusion Prompt', id: 'p', target: 'C:\\Windows\\cmd.exe' }];
    const names = (app: string) => { const p = planStartApp({ app }, apps); return p instanceof NoSuchProgram ? p.names : 'found'; };
    expect(names('fusion')).toEqual(['Fusion Help', 'Autodesk Fusion']);
    expect(names('fusion autodesk')).toEqual(['Autodesk Fusion']);
    expect(names('Obsidan')).toEqual(['Obsidian']);
    expect(names('paint')).toBe('found');
    expect(names('program fusion')).toEqual(['Fusion Help', 'Autodesk Fusion']);
    expect([names('xyzzy'), names('?'), names('a')]).toEqual([[], [], ['Autodesk Fusion']]);
    expect((planStartApp({ app: 'fusion' }, apps) as NoSuchProgram).message).not.toMatch(/Autodesk/); // whoever passes the names on screens them first
  });
  test('a file marked as downloaded', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cu-')), f = (n: string, zone?: string) => { if (zone !== undefined) writeFileSync(join(dir, `${n}:Zone.Identifier`), zone); return fromInternet(join(dir, n)); };
    try { expect([f('a'), f('b', '[ZoneTransfer]\r\nZoneId=3\r\n'), f('c', '[ZoneTransfer]\r\nZoneId=1'), f('d', '?')]).toEqual([false, true, false, true]); } finally { rmSync(dir, { recursive: true }); }
  });
  test('only a new window of the opened thing counts', () => {
    const old = fakeWindow({ windowId: 1, app: 'a.exe' }), other = fakeWindow({ windowId: 2, app: 'chat.exe', z: 9 }), mine = fakeWindow({ windowId: 3, app: 'A.exe', z: 2 });
    const before = new Set([1]);
    expect(findOpened([old, other, mine], before, { apps: ['a.exe'] })?.windowId).toBe(3);
    expect(findOpened([old, other], before, { apps: ['a.exe'] })).toBeNull();
    expect(findOpened([old, other], before, { apps: ['a.exe'] }, 5, true)?.windowId).toBe(2);
    expect(findOpened([old, { ...other, title: 'Správa 1 - Reader' }], before, { apps: [], title: 'správa 1' })?.windowId).toBe(2);
    expect([findRunning([mine, old], { apps: ['a.exe'] })?.windowId, findRunning([other], { apps: ['a.exe'], title: 'chat' })]).toEqual([old.z < mine.z ? 1 : 3, null]);
  });
});

test('arguments survive the Windows command line', () => {
  expect(['a', '', 'a b', 'C:\\x y\\', 'say "hi"', 'x\\"y'].map(quoteArg)).toEqual(['a', '""', '"a b"', '"C:\\x y\\\\"', '"say \\"hi\\""', '"x\\\\\\"y"']);
});

describe('script wrapper', () => {
  test('code must be a complete body', () => {
    expect(scriptProblem('const a = await app.query({name:"x"}); return a.length; // end')).toBeNull();
    for (const bad of ['}); cua.launch("cmd"); (() => {', 'return (', '1 <!-- x', 'a --> b']) expect(scriptProblem(bad)).toBeTruthy();
  });

  const row = (element_index: number, role: string, label: string | null, o: any = {}) => ({ element_index, depth: 1, role, label, element_token: `s1:${element_index}`, ...o });
  // The observations are recorded from the test window. A row that the driver builds from text carries null as its value.
  const plain = { snapshot_id: 's1', elements: [row(1, 'Button', 'A'), row(2, 'Edit', 'P', { value: 'tajné', is_password: true }), row(3, 'Edit', 'tajné2', { value: 'tajné2', is_password: true }), row(4, 'Button', 'Zle')],
    observations: [{ depth: 0, label: 'CU engine native', role: 'Window' }, { automation_id: '9898240', depth: 1, label: 'COUNT 0', role: 'Text' }, { display_only: true, label: 'COUNT 1', role: 'Text', text: 'Text "COUNT 1" [id=7277926]', value: null, window: { title: null, window_id: 7 }, depth: 1 }] };
  /** Runs the wrapped script against a stand-in for the sandbox. The hardening of the globals only has an effect in the real one. */
  const run = async (code: string, page = false, state: any = plain, name = 'app.exe') => {
    const calls: any[] = [], out: string[] = [];
    const app = new Proxy({}, { get: (_, m) => m === 'then' ? undefined : async (...a: any[]) => { calls.push([m, ...a]); return m === 'click' && a[0] === 's1:4' ? Promise.reject(Object.assign(new Error('no element; candidates: "Moja banka"'), { code: 'not_found' })) : typeof state === 'function' ? state() : state; } });
    const cua = { getApp: async (o: any) => { calls.push(['getApp', o]); return app; }, sleep: async () => {} };
    const AsyncFunction = (async () => {}).constructor as any;
    const src = wrapScript({ pid: 5, windowId: 7, app: name }, code, page).replace(/^for \(const f of[^]*?^return await/m, 'return await');
    const done = await new AsyncFunction('cua', 'console', src)(cua, { log: (l: string) => { out.push(l); } }).then((value: any) => ({ value, error: undefined }), (error: any) => ({ value: undefined, error }));
    return { ...done, calls, ...readOutput(out) } as { value: any; error: any; calls: any[]; lines: string[]; urls: string[] };
  };
  test('reaches one window and passes only plain targets', async () => {
    const { calls, value } = await run(`await app.click({ name: 'A', window_id: 9, delivery_mode: 'foreground' }); await app.getState({ window_id: 9, screenshot_out_file: 'C:/x' }); return [typeof cua, typeof globalThis, typeof __app, typeof __con, typeof this, (() => typeof this)()];`);
    const read = ['getState', { include_screenshot: false, tree_format: 'elements', max_elements: expect.any(Number) }];
    expect(calls).toEqual([['getApp', { pid: 5, windowId: 7 }], read, ['click', 's1:1'], read]);
    expect(value).toEqual(Array(6).fill('undefined'));
  });
  test('rows with null fields can be read; null from the script stays a mistake', async () => {
    expect((await run(`return (await app.query({ text: 'COUNT' }));`)).value).toEqual([{ role: 'Text', label: 'COUNT 0' }, { role: 'Text', label: 'COUNT 1' }]);
    expect((await run(`return app.query({ text: null });`)).error?.message).toMatch(/text has a wrong type/);
  });
  test('password values reach no script, in any program', async () => {
    const { value } = await run(`return JSON.stringify([await app.getState(), await app.query({}), await app.query({ name: 'P' }), await app.query({ text: 'tajné' })]);`);
    expect(value).not.toContain('tajné');
    expect(value).toContain('COUNT 0');
  });
  test('names of other documents: refused in a window with several tabs, unless they are parts of the program', async () => {
    const tabs = { ...plain, elements: [row(1, 'TabItem', 'Zoznam.txt', { selected: true }), row(2, 'TabItem', 'Diagnóza od lekára')] };
    for (const code of ['return app.getState();', 'return app.query({});', `return app.waitFor({ text: 'Diag', timeout_ms: 1 });`, `return app.click({ name: 'Diagnóza od lekára' });`]) {
      const got = await run(code, false, tabs, 'neznamy.exe');
      expect(got.error?.message).toMatch(/failed: other_tabs$/);
      expect(got.calls.some(c => c[0] === 'click')).toBe(false);
    }
    expect((await run('return (await app.query({})).length;', false, tabs, 'EXCEL.EXE')).value).toBe(5);
    expect(['Notepad.exe', 'code.exe', 'explorer.exe', 'app.exe'].map(hasDocumentTabs)).toEqual([true, true, false, false]);
  });
  test('errors carry a code, not the driver text', async () => {
    const { value } = await run(`try { await app.click({ name: 'Zle' }); } catch (e) { return [e.message, e.code, String(e.stack).includes('banka')]; }`);
    expect(value).toEqual(['click on "Zle" failed: not_found', 'not_found', false]);
  });
  test('console output comes back as lines, limited so that addresses always fit', async () => {
    expect((await run(`console.log('U', 1, { a: 2 }); console.warn('x');`)).lines).toEqual(['U 1 {"a":2}', 'x']);
    const { lines } = await run(`for (let i = 0; i < 500; i++) console.log('ľ'.repeat(5000));`);
    expect(Buffer.byteLength(lines.join('\n'))).toBeLessThan(8200);
  });
  describe('in a browser', () => {
    const el = (element_index: number, parent_index: number | undefined, depth: number, role: string, label: string, o: any = {}) => ({ element_index, parent_index, depth, role, label, element_token: `s1:${element_index}`, frame: { x: 0, y: 0, w: 10, h: 10 }, ...o });
    const state = { snapshot_id: 's1', elements: [
      el(0, undefined, 2, 'TabItem', 'Moja banka'), el(1, undefined, 2, 'Document', 'Bočný panel'), el(2, 1, 3, 'Button', 'Panel'),
      el(3, undefined, 2, 'Document', 'Stránka', { value: 'https://a.sk/?token=1', frame: { x: 0, y: 0, w: 500, h: 500 } }), el(4, 3, 3, 'Group', 'G'), el(5, 4, 4, 'Button', 'Uložiť'), el(6, 4, 4, 'Edit', 'Heslo', { is_password: true, value: 'x' })],
      observations: [{ depth: 1, role: 'Tab', label: 'Tab bar' }, { depth: 5, parent_index: 4, role: 'Text', label: 'Hotovo' }, { depth: 5, parent_index: 0, role: 'Text', label: 'Banka' }] };
    test('state and query hold only the page', async () => {
      const { value } = await run(`return JSON.stringify([await app.getState(), await app.query({}), await app.query({ text: 'bank' }), await app.query({ name: 'Panel' })]);`, true, state);
      expect(value).not.toMatch(/bank|panel|token=|"x"/i);
      expect(value).toContain('Hotovo');
      expect(JSON.parse(value)[0].tree.split('\n').slice(0, 3)).toEqual(['- [3] Document "Stránka"', '  - [4] Group "G"', '    - [5] Button "Uložiť"']);
    });
    test('reports the address of every page it has read, also when it fails', async () => {
      const at = (url: string | null) => ({ snapshot_id: 's1', elements: [el(3, undefined, 2, 'Document', 'S', { value: url }), el(5, 3, 4, 'Button', 'Ďalej')] });
      let n = 0;
      const trip = () => at(['https://obchod.example/kosik', 'https://moja.tatrabanka.sk/ucty', 'https://obchod.example/kosik'][Math.min(2, n++)]!);
      const code = `const a = await app.getState(); const b = await app.getState(); await app.getState(); console.log('Uhttps://x.sk');`;
      expect((await run(code, true, trip)).urls).toEqual(['https://obchod.example/kosik', 'https://moja.tatrabanka.sk/ucty']);
      n = 0;
      expect(await run(`${code} throw new Error('x');`, true, trip)).toMatchObject({ error: { message: 'x' }, urls: ['https://obchod.example/kosik', 'https://moja.tatrabanka.sk/ucty'], lines: ['Uhttps://x.sk'] });
      expect((await run('return app.getState();', true, at(null))).error?.message).toMatch(/page_not_readable/);
      expect((await run('for (let i = 0; i < 100; i++) await app.getState();', true, () => at(`https://a.sk/${n++}`))).error?.message).toMatch(/too_many_pages/);
    });
    test('names are found inside the page, and refs from outside are refused', async () => {
      const { calls } = await run(`await app.click({ name: 'ulož' });`, true, state);
      expect(calls.at(-1)).toEqual(['click', 's1:5']);
      expect((await run(`await app.getState(); try { await app.click('s1:0'); } catch (e) { return e.message; }`, true, state)).value).toMatch(/use a name or a ref/);
      expect((await run(`try { await app.waitFor({ text: 'Moja banka', timeout_ms: 1 }); } catch (e) { return e.code; }`, true, state)).value).toBe('not_found');
    });
  });
  test('refuses screen positions, odd objects and the Windows key', async () => {
    for (const c of ['app.click([1,2])', 'app.click({name:{a:1}})', 'app.pressKey("win")', 'app.hotkey(["Win","r"])']) expect((await run(`await ${c};`)).error).toBeInstanceOf(TypeError);
  });
});
