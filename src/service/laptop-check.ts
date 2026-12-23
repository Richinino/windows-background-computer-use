// Measures the real app on the laptop: start, /context, look, act, idle load. Prints numbers only, never what is on the screen.
// node src/service/laptop-check.ts ELECTRON_EXE DRIVER_EXE   (uses its own data folder, port 7825 and one small window of its own)
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createClients, jsonFile } from './settings.ts';

const [electron, driver] = process.argv.slice(2), root = resolve(import.meta.dirname, '../..'), data = join(root, 'check-data'), PORT = 7825, TITLE = `cu-service-check-${process.pid}`;
if (!electron || !driver) throw new Error('usage: laptop-check.ts ELECTRON_EXE DRIVER_EXE');
rmSync(data, { recursive: true, force: true }); mkdirSync(data, { recursive: true });
writeFileSync(join(data, 'settings.json'), JSON.stringify({ port: PORT, driverPath: driver }));
const { token } = createClients(jsonFile(join(data, 'clients.json'))).add('meranie');
const url = `http://127.0.0.1:${PORT}`, auth = { authorization: `Bearer ${token}` };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const stats = (v: number[]) => { const s = [...v].sort((a, b) => a - b), r = (x: number) => Math.round(x * 10) / 10; return { n: s.length, median: r(s[s.length >> 1]!), max: r(s.at(-1)!) }; };
const timed = async <T>(f: () => Promise<T>): Promise<[T, number]> => { const t = performance.now(), v = await f(); return [v, performance.now() - t]; };

// Its own small program: a window of powershell.exe counts as a terminal, and the service rightly refuses to type there.
const FORM = `using System; using System.Drawing; using System.Windows.Forms;
class Quiet : Form {
  protected override bool ShowWithoutActivation { get { return true; } }
  [STAThread] static void Main() {
    var f = new Quiet { Text = "${TITLE}", Width = 420, Height = 320, StartPosition = FormStartPosition.Manual, Location = new Point(40, 40) };
    f.Controls.Add(new TextBox { AccessibleName = "Meno", Top = 20, Left = 20, Width = 200 });
    var l = new Label { Text = "Kliky: 0", Top = 60, Left = 20 }; f.Controls.Add(l);
    int n = 0; var b = new Button { Text = "Pridaj", Top = 100, Left = 20 }; b.Click += (s, e) => { n++; l.Text = "Kliky: " + n; }; f.Controls.Add(b);
    for (int i = 1; i <= 4; i++) f.Controls.Add(new CheckBox { Text = "Voľba " + i, Top = 130 + 25 * i, Left = 20 });
    var k = new Timer { Interval = 110000 }; k.Tick += (s, e) => f.Close(); k.Start(); Application.Run(f);
  }
}`;
/** Working set and CPU seconds of the app with its driver. */
const load = (pid: number): { mb: number; cpu: number; processes: number } => {
  const ps = `$all = Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId; $want = @(${pid}); do { $n = $want.Count; $want = @($want + ($all | ? { $want -contains $_.ParentProcessId } | % { $_.ProcessId }) | sort -Unique) } while ($want.Count -ne $n); $p = Get-Process -Id $want -EA 0 | ? { $_.Name -match 'electron|cua' }; "$(($p | measure PrivateMemorySize64 -Sum).Sum) $(($p | measure CPU -Sum).Sum) $(@($p).Count)"`;
  const [m, c, n] = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout.trim().replaceAll(',', '.').split(' ').map(Number);
  return { mb: Math.round(m! / 1e6), cpu: c!, processes: n! };
};

const out: Record<string, unknown> = {};
let app: ChildProcess | undefined, form: ChildProcess | undefined;
try {
  const source = join(data, 'form.cs'), exe = join(data, 'cu-check-form.exe'), csc = join(process.env['WINDIR'] ?? 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  writeFileSync(source, `\uFEFF${FORM}`);
  const built = spawnSync(csc, ['/nologo', '/target:winexe', `/out:${exe}`, source], { encoding: 'utf8', windowsHide: true });
  if (built.status !== 0) throw new Error(`the test window was not built: ${(built.stdout || String(built.error)).slice(0, 300)}`);
  form = spawn(exe, [], { stdio: 'ignore' }); form.on('error', () => {});
  const born = performance.now();
  app = spawn(electron, [join(root, 'src/service/electron/main.ts')], { env: { ...process.env, COMPUTER_USE_DATA: data }, stdio: 'ignore' });
  for (;;) { try { const r = await fetch(`${url}/context`, { headers: auth }); if (r.status === 200 || r.status === 204) break; } catch { /* not listening yet */ } if (performance.now() - born > 20_000) throw new Error('the app did not answer'); await sleep(50); }
  out.startMs = Math.round(performance.now() - born);
  out.noToken = (await fetch(`${url}/context`)).status;
  const mcp = async (method: string, params: object, session?: string) => {
    const r = await fetch(`${url}/mcp`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const body = await r.text(), line = /^data: (.*)$/m.exec(body)?.[1] ?? body;
    return { session: r.headers.get('mcp-session-id') ?? '', result: JSON.parse(line).result as { content: { type: string; text?: string; data?: string }[]; isError?: boolean } };
  };
  const { session } = await mcp('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'check', version: '0' } });
  const call = async (name: string, args: object) => { const [r, ms] = await timed(() => mcp('tools/call', { name, arguments: args }, session)); return { ms, error: !!r.result.isError, text: r.result.content.map(c => c.text ?? '').join('\n'), images: r.result.content.filter(c => c.type === 'image').map(c => Math.round(c.data!.length * 0.75)) }; };
  let window = 0;
  for (let i = 0; i < 40 && !window; i++) { window = Number(new RegExp(`^(\\d+): .*${TITLE}`, 'm').exec((await call('context', {})).text)?.[1] ?? 0); if (!window) await sleep(500); }
  out.ownWindowFound = !!window;
  if (window) {
    const first = await call('look', { window });
    out.firstLook = { ms: Math.round(first.ms), error: first.error, seesButton: first.text.includes('Pridaj'), ...(first.error ? { says: first.text } : {}) };
    const looks: number[] = [], images: number[] = [], acts: number[] = [], outcomes: string[] = []; let bytes = 0;
    for (let i = 0; i < 10; i++) looks.push((await call('look', { window })).ms);
    for (let i = 0; i < 5; i++) { const a = await call('look', { window, mode: 'image' }); images.push(a.ms); bytes = a.images[0] ?? 0; if (a.error) out.imageError = a.text; }
    for (let i = 1; i <= 10; i++) { const a = await call('act', { window, steps: [{ do: 'click', on: { name: 'Pridaj' }, expect: { text: `Kliky: ${i}` } }] }); acts.push(a.ms); outcomes.push(/Výsledok: (\S+?),/.exec(a.text)?.[1] ?? 'chyba'); if (a.error) out.actError = a.text; }
    out.look = stats(looks); out.lookImage = { ...stats(images), bytes }; out.act = { ...stats(acts), outcomes: [...new Set(outcomes)] };
    const batch = await call('act', { window, steps: [{ do: 'set', on: { name: 'Meno' }, value: 'ľščťžýáíé€@{}' }, { do: 'click', on: { name: 'Voľba 1' } }, { do: 'click', on: { name: 'Voľba 2' } }, { do: 'click', on: { name: 'Pridaj' }, expect: { text: 'Kliky: 11' } }] });
    out.batch = { ms: Math.round(batch.ms), steps: [...batch.text.matchAll(/^\d\. .*?: (overené|neoverené|odmietnuté)/gm)].map(m => m[1]), textArrived: (await call('look', { window })).text.includes('ľščťžýáíé€@{}') };
    await call('look', { window, mode: 'image' }); // a short circle in the own window, removed at once
    const drawn = await call('point', { window, shape: 'circle', at: { x: 20, y: 20, width: 60, height: 40 } }); await call('point', { shape: 'clear' });
    out.point = { ms: Math.round(drawn.ms), ok: !drawn.error, ...(drawn.error ? { says: drawn.text } : {}) };
    const script = await call('script', { window, code: 'for (let i = 0; i < 3; i++) await app.click({ name: "Pridaj" }); await app.waitFor({ text: "Kliky: 14" }); return "hotovo";' });
    out.script = { ms: Math.round(script.ms), ok: !script.error && script.text.includes('hotovo'), ...(script.error ? { says: script.text } : {}) };
    // One query for an element with a value and one for an element without it.
    for (const [key, ask] of [['queryField', '{ name: "Meno" }'], ['queryLabel', '{ text: "Kliky" }']] as const) { const q = await call('script', { window, code: `return (await app.query(${ask})).length;` }); out[key] = q.error ? q.text : 'ok'; }
  }
  const contexts: number[] = [], sizes: number[] = [];
  for (let i = 0; i < 50; i++) { const [r, ms] = await timed(async () => (await fetch(`${url}/context`, { headers: auth })).text()); contexts.push(ms); sizes.push(r.length); }
  out.context = { ...stats(contexts), longest: Math.max(...sizes) };
  await sleep(3000);
  const a = load(app.pid!), t = performance.now(); await sleep(20_000);
  const b = load(app.pid!), s = (performance.now() - t) / 1000;
  out.idle = { privateMb: b.mb, processes: b.processes, percentOfOneCore: Math.round((b.cpu - a.cpu) / s * 1000) / 10 };
} catch (e) { out.failed = (e as Error).message; } finally {
  // The app has no window to close politely; ending the tree is enough because nothing is held.
  for (const p of [app, form]) if (p?.pid) spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  try { out.serviceLog = readFileSync(join(data, 'service.log'), 'utf8').split('\n').filter(l => /crash|fail|did not/.test(l)).slice(-8); } catch { out.serviceLog = 'none'; }
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(JSON.stringify(out, null, 1));
