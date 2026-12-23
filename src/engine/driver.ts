// Starts and stops the pinned Cua Driver as a child process.
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import net from 'node:net';
import { EngineError } from '../contract.ts';
import { McpClient } from './mcp.ts';
import { endWithUs } from './start.ts';

export const DRIVER_VERSION = '0.84.1';
/** cua-driver.exe as unpacked from the release zip 31780f43beae61b25a8f20d0af99fb7e19c0fcfd016c5ff9d08211d3a161f4a7. */
export const DRIVER_EXE_SHA256 = '0501c7247fc07b95ff5c11fe507e807bf3feba3f4757b26e72ffa720b617d102';

export type DriverOptions = {
  path: string; port?: number | undefined; log: (line: string) => void;
  /** Only tests change these. */
  sha256?: string | undefined; args?: string[] | undefined; startTimeoutMs?: number | undefined; env?: Record<string, string> | undefined; tie?: ((pid: number) => void) | undefined;
};
export type Driver = { port: number; token: string; pid: number; alive(): boolean; kill(): Promise<void> };

export async function startDriver(o: DriverOptions): Promise<Driver> {
  const got = await sha256(o.path);
  if (got !== (o.sha256 ?? DRIVER_EXE_SHA256)) throw new EngineError('failed', `driver file is not the pinned ${DRIVER_VERSION} build (sha256 ${got})`);
  // The token goes to whoever answers on this port, so nobody else may already be listening there.
  const port = await claimPort(o.port ?? 0);
  const token = randomBytes(32).toString('hex');
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^CUA_/i.test(k)) env[k] = v;
  Object.assign(env, {
    DO_NOT_TRACK: '1', CUA_DRIVER_RS_TELEMETRY_ENABLED: '0', CUA_DRIVER_RS_MCP_HTTP_PORT: String(port), CUA_DRIVER_RS_MCP_HTTP_TOKEN: token,
  }, o.env);
  const child = spawn(o.path, o.args ?? ['serve', '--no-overlay'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let last = '';
  for (const s of [child.stdout, child.stderr]) {
    s?.setEncoding('utf8');
    s?.on('data', (d: string) => {
      for (const line of d.split(/\r?\n/)) if (line.trim()) { last = line.replaceAll(token, '***').slice(0, 300); o.log(`driver: ${last}`); }
    });
  }
  const exited = new Promise<void>(r => { child.once('exit', () => r()); child.once('error', () => r()); });
  let spawnError: Error | undefined;
  child.once('error', e => { spawnError = e; });
  const alive = () => child.pid !== undefined && child.exitCode === null && child.signalCode === null;
  // Covers a normal end of our process; a crash or kill of it is covered by endWithUs.
  const onExit = () => { child.kill('SIGKILL'); };
  process.once('exit', onExit);
  void exited.then(() => process.removeListener('exit', onExit));
  const kill = () => stopChild(child, alive, exited);

  if (child.pid !== undefined) try { (o.tie ?? endWithUs)(child.pid); } catch (e) { await kill(); throw e; }

  const deadline = Date.now() + (o.startTimeoutMs ?? 15_000);
  for (;;) {
    if (spawnError || !alive()) { // give the last lines of output a moment to arrive
      await new Promise(r => setTimeout(r, 50));
      throw new EngineError('failed', `driver did not start: ${spawnError?.message ?? (last || `exit code ${child.exitCode}`)}`);
    }
    const probe = new McpClient(port, token);
    try { await probe.connect(2000); return { port, token, pid: child.pid!, alive, kill }; }
    catch (e) {
      if (Date.now() > deadline) { await kill(); throw new EngineError('timeout', `driver did not answer: ${(e as Error).message}`); }
    } finally { probe.close(); }
    await new Promise(r => setTimeout(r, 50));
  }
}

async function stopChild(child: ChildProcess, alive: () => boolean, exited: Promise<void>): Promise<void> {
  if (!alive()) return;
  child.kill('SIGKILL'); // On Windows every signal is TerminateProcess; apps the driver opened keep running.
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>(r => { timer = setTimeout(() => r('late'), 5000); });
  if (await Promise.race([exited, late]) === 'late') throw new EngineError('failed', `driver process ${child.pid} did not exit`);
  clearTimeout(timer);
}

async function sha256(path: string): Promise<string> {
  const h = createHash('sha256');
  try { for await (const d of createReadStream(path)) h.update(d as Buffer); }
  catch (e) { throw new EngineError('failed', `driver file cannot be read: ${(e as NodeJS.ErrnoException).code ?? 'error'}`); }
  return h.digest('hex');
}

function claimPort(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', () => reject(new EngineError('failed', `port ${port} is already in use`)));
    s.listen(port, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}
