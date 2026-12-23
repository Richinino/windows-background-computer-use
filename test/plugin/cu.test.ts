import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createHttp } from '../../src/service/http.ts';
import { rig } from '../service/rig.ts';

const CLI = join(import.meta.dirname, '../../tools/cu/cu.mjs');
let r: ReturnType<typeof rig>, http: ReturnType<typeof createHttp>, dir: string, env: NodeJS.ProcessEnv;
const cu = (...a: string[]) => new Promise<{ code: number; out: string; err: string }>(done => {
  execFile(process.execPath, [CLI, ...a], { env }, (e, out, err) => done({ code: e ? Number(e.code) : 0, out, err }));
});
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cu-'));
  r = rig(); http = createHttp(r);
  const port = await http.listen(0);
  await r.service.start();
  env = { ...process.env, COMPUTER_USE_URL: `http://127.0.0.1:${port}`, COMPUTER_USE_TOKEN: r.clients.add('server').token, XDG_RUNTIME_DIR: dir, CU_OUT: dir };
});
afterEach(async () => { await cu('stop'); await http.close(); await r.service.stop(); rmSync(dir, { recursive: true, force: true }); });

it('lists the tools and keeps one connection for all calls', async () => {
  const list = await cu('tools');
  expect(list.out).toContain('look');
  const [tree, image] = await Promise.all([cu('look', '{"mode":"tree"}'), cu('look', '{"mode":"image"}')]);
  expect(tree.out).toContain('mlieko');
  const file = /\[obrázok: (.+)\]/.exec(image.out)?.[1];
  expect(file, image.out + image.err).toBeTruthy();
  expect(statSync(file!).size).toBeGreaterThan(100);
}, 20_000);

it('says what is wrong without the token', async () => {
  env.COMPUTER_USE_TOKEN = 'wrong-token-of-a-stranger';
  const x = await cu('look');
  expect(x.code).toBe(1);
  expect(x.out + x.err).toContain('token');
  expect(x.out + x.err).not.toContain('wrong-token-of-a-stranger');
  expect((await cu('look', '{bad')).err).toContain('JSON');
}, 20_000);
