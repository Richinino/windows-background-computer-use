// Does the driver end with us when we are killed? Opens no window. `node killed.ts DRIVER_EXE`
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startDriver } from '../../../src/engine/driver.ts';
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const nap = (ms: number) => new Promise(r => setTimeout(r, ms));
if (process.argv[3] === 'child') {
  const d = await startDriver({ path: process.argv[2]!, port: 7801, log: () => {} });
  console.log(`driver ${d.pid}`);
  await nap(60_000);
} else {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), process.argv[2]!, 'child'], { stdio: ['ignore', 'pipe', 'inherit'] });
  const pid = await new Promise<number>((done, no) => { let s = ''; child.stdout.on('data', d => { s += d; const m = /driver (\d+)/.exec(s); if (m) done(Number(m[1])); }); child.on('exit', c => no(new Error(`the child ended with ${c}`))); }).catch(x => { console.log(String(x)); process.exit(1); });
  console.log('driver runs:', alive(pid));
  const t = performance.now(); child.kill('SIGKILL');
  while (alive(pid) && performance.now() - t < 5000) await nap(20);
  console.log(alive(pid) ? 'STILL RUNS after 5 s' : `driver ended ${Math.round(performance.now() - t)} ms after the kill`);
  if (alive(pid)) process.kill(pid);
}
