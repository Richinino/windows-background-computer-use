import { readFileSync } from 'node:fs';
import { afterEach, expect, test } from 'vitest';
import { rig } from '../service/rig.ts';

let r: ReturnType<typeof rig> | undefined;
afterEach(async () => { await r?.service.stop(); r = undefined; });
const raw = readFileSync(new URL('./fixtures/real-samsung-secret-sk.txt', import.meta.url), 'utf8');

test.each([['as read on the laptop', 'Tajný režim', raw], ['in an unknown language', 'Geheimmodus', raw.replaceAll('Tajný režim', 'Geheimmodus').replace('Ste v tajnom režime', 'Sie sind geheim')]])(
  'nothing of a secret Samsung window leaves, %s', async (_n, title, tree) => {
    r = rig({ windows: [{ windowId: 1, app: 'samsunginternet.exe', title: `${title} - Samsung Browser`, tree }] }); await r.service.start();
    const out: string[] = [];
    for (const [tool, args] of [['look', { window: 1 }], ['page', { window: 1, op: 'read' }], ['context', {}]] as const) out.push(JSON.stringify(await r.call(tool, args)));
    expect(out[0]).toMatch(/súkromné/); expect(out[1]).toMatch(/súkromné/);
    expect(out.join('\n')).not.toMatch(/KEEP|CU skuska|b\.html|cu-test/);
  });
