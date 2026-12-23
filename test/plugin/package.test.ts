import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { PLUGIN } from './helpers.ts';

const read = (p: string) => readFileSync(join(PLUGIN, p), 'utf8');
const json = (p: string) => JSON.parse(read(p));
const files = (dir = ''): string[] => readdirSync(join(PLUGIN, dir)).flatMap(n => {
  const p = join(dir, n);
  return statSync(join(PLUGIN, p)).isDirectory() ? files(p) : [p];
});

test('manifest, marketplace and hook point at things that exist', () => {
  expect(json('.claude-plugin/plugin.json').name).toBe('computer-use');
  expect(json('.claude-plugin/marketplace.json').plugins).toMatchObject([{ name: 'computer-use', source: './' }]);
  const hooks = json('hooks/hooks.json').hooks;
  expect(Object.keys(hooks)).toEqual(['UserPromptSubmit']);
  const servers = Object.values(json('.mcp.json').mcpServers) as { command: string; args: string[] }[];
  // Exec form: a program and arguments, so no shell has to quote a Windows path.
  for (const c of [...hooks.UserPromptSubmit[0].hooks, ...servers] as { command: string; args: string[] }[]) {
    expect(c.command).toBe('node');
    expect(files()).toContain(c.args[0]!.replace('${CLAUDE_PLUGIN_ROOT}/', ''));
  }
});

test('the plugin has no dependencies', () => {
  for (const p of files().filter(p => p.endsWith('.mjs')))
    for (const [, from] of read(p).matchAll(/^import .* from '([^']+)'/gm)) expect(from).toMatch(/^(node:|\.\/)/);
});

test('no token, tailnet name or address of a real machine in the plugin', () => {
  for (const p of files()) {
    const s = read(p);
    expect(s, p).not.toMatch(/\.ts\.net|\b100\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/);
    expect(s, p).not.toMatch(/Bearer [A-Za-z0-9_-]{16,}|\b[a-f0-9]{32,}\b/);
  }
});

test('the skill is short and covers the nine tools', () => {
  const s = read('skills/computer-use/SKILL.md');
  expect(s.split('\n').length).toBeLessThanOrEqual(150);
  const [, name, description] = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(s)!;
  expect(name).toBe('computer-use');
  expect(description!.length).toBeLessThanOrEqual(1024);
  for (const tool of ['context', 'look', 'act', 'script', 'page', 'open', 'use_mouse', 'point', 'wait_user'])
    expect(s).toContain(`\`${tool}`);
});
