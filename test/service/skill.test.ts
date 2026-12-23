// The examples the model learns from must be calls the service accepts.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { expect, test } from 'vitest';
import { TOOLS } from '../../src/service/tools.ts';

const skill = readFileSync(new URL('../../plugin/skills/computer-use/SKILL.md', import.meta.url), 'utf8');
const names = TOOLS.map(t => t.name);
/** `tool {…}` with balanced braces, in blocks and in running text. */
function calls(text: string): { name: string; args: unknown; raw: string }[] {
  const found = [];
  for (const m of text.matchAll(new RegExp(`\\b(${names.join('|')})\\s+\\{`, 'g'))) {
    let depth = 0, end = m.index + m[0].length - 1;
    const start = end;
    do { depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0; end++; } while (depth && end < text.length);
    const raw = text.slice(start, end).replace(/at: …/g, 'at: {x: 1, y: 1}');
    found.push({ name: m[1]!, raw, args: JSON.parse(JSON.stringify(vm.runInNewContext(`(${raw})`))) });
  }
  return found;
}
test('every example in the skill fits the schema, and no argument is silently ignored', () => {
  const all = calls(skill);
  expect(all.length).toBeGreaterThanOrEqual(6);
  for (const c of all) {
    const tool = TOOLS.find(t => t.name === c.name)!, args = tool.accept(c.args), p = tool.schema.safeParse(args);
    expect(p.success, `${c.name} ${c.raw}: ${p.error?.message}`).toBe(true);
    expect(p.data, c.raw).toEqual(args);
  }
});
test('the skill and the service name the same tools', () => {
  for (const n of names) expect(skill).toContain(n);
});
