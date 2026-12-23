import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';

/** What we need of the child process; tests put their own in place. */
export type Child = {
  stdin: Writable; stdout: Readable; kill(): unknown;
  on(event: 'exit' | 'error', cb: (why?: unknown) => void): unknown;
};
export type Answer = { status: string; ms: number; boxes: string; note: string };
export type Ask = { select: boolean; windowId: number; browser: boolean; nth: number | undefined; text: string };
export type HelperOptions = {
  start?: () => Child;
  log?: (line: string) => void;
  /** How long one search may take, how long the helper may need to start, and when it is ended after its last use. */
  limitMs?: number; startMs?: number; idleMs?: number;
};

/** Windows PowerShell with .NET, both part of every Windows. The script opens no window; windowsHide keeps its console away too. */
const startPowerShell = (): Child => {
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe');
  return spawn(exe, ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-ExecutionPolicy', 'Bypass', '-File', join(import.meta.dirname, 'helper.ps1')], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
};

type Running = { child: Child; ready: Promise<boolean>; pending: Map<string, (a: Answer | 'lost') => void>; stuck: number; end(): void };

/** Keeps at most one helper process: started by the first question, ended when idle, on dispose and with our process, replaced after a crash. */
export class Helper {
  private o: Required<HelperOptions>;
  private now: Running | null = null;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private next = 0;
  private notBefore = 0;
  private onExit = () => this.now?.child.kill();
  constructor(o: HelperOptions = {}) {
    this.o = { start: startPowerShell, log: () => {}, limitMs: 1500, startMs: 10_000, idleMs: 180_000, ...o };
  }

  /** null: nothing was asked, because there is no helper. 'lost': asked, but no answer in time. Starting the helper does not count as search time. */
  async ask(q: Ask): Promise<Answer | 'lost' | null> {
    clearTimeout(this.idle);
    const h = this.running();
    if (!h) return null;
    try {
      if (!await h.ready || this.now !== h) return null;
      return await this.send(h, q);
    } finally { if (this.now === h && h.pending.size === 0) this.rest(); }
  }

  /** Ends the helper at once. Everything still open is lost. A later question starts a new one. */
  dispose(): void {
    clearTimeout(this.idle);
    this.now?.end();
  }

  private send(h: Running, q: Ask): Promise<Answer | 'lost'> {
    const id = String(++this.next);
    return new Promise(done => {
      const finish = (a: Answer | 'lost') => { clearTimeout(timer); done(a); };
      const timer = setTimeout(() => {
        // The helper answers late on its own. When it keeps failing to, something inside hangs for good.
        this.o.log(`text search ${id} got no answer in time`);
        h.pending.set(id, () => { h.stuck--; });
        if (++h.stuck >= 3) h.end();
        done('lost');
      }, this.o.limitMs + 200);
      h.pending.set(id, finish);
      const text = Buffer.from(q.text, 'utf8').toString('base64'); // data only: it never becomes part of a command
      h.child.stdin.write(`${id} ${q.select ? 'select' : 'find'} ${q.windowId} ${q.browser ? 1 : 0} ${q.nth ?? -1} ${this.o.limitMs} ${text}\n`);
    });
  }

  private rest(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.now?.end(), this.o.idleMs);
    this.idle.unref?.();
  }

  private running(): Running | null {
    if (this.now) return this.now;
    if (performance.now() < this.notBefore) return null;
    let child: Child;
    const failed = (why: unknown) => { this.notBefore = performance.now() + 30_000; this.o.log(`text helper did not start: ${String(why)}`); };
    try { child = this.o.start(); } catch (e) { failed(e); return null; }
    let ready!: (ok: boolean) => void;
    let state: 'starting' | 'ready' | 'over' = 'starting';
    const over = (why?: unknown) => {
      if (state === 'over') return;
      if (state === 'starting' && why !== 'asked') failed(why);
      state = 'over';
      clearTimeout(late);
      if (this.now === h) this.now = null;
      process.removeListener('exit', this.onExit);
      ready(false);
      for (const done of [...h.pending.values()]) done('lost');
      h.pending.clear();
    };
    const h: Running = {
      child, stuck: 0, pending: new Map(), ready: new Promise<boolean>(r => { ready = r; }),
      end: () => { over('asked'); try { child.kill(); } catch { /* already gone */ } },
    };
    const late = setTimeout(() => { over('too slow'); try { child.kill(); } catch { /* already gone */ } }, this.o.startMs);
    child.on('exit', over);
    child.on('error', over);
    child.stdin.on('error', () => {}); // the exit event tells the story
    let rest = '';
    child.stdout.on('data', (d: Buffer | string) => {
      const lines = (rest + String(d)).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        const [id = '', status = '', ms = '0', boxes = '-', note = '-'] = line.trim().split(' ');
        if (id === 'ready' && state === 'starting') { state = 'ready'; clearTimeout(late); ready(true); continue; }
        const done = h.pending.get(id);
        h.pending.delete(id);
        done?.({ status, ms: Number(ms), boxes, note });
      }
    });
    process.once('exit', this.onExit); // it would end by itself when its input closes; this is faster
    this.now = h;
    return h;
  }
}
