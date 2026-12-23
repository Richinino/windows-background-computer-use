import { expect, test } from 'vitest';
import { atEnd, lines, windowsFields } from '../../src/engine/edit.ts';
import { arrived, rowFor, rowsOf } from '../../src/engine/rows.ts';

test('typing goes behind the text of a field that was only just set, and else where the caret is', () => {
  const at = { length: 5, from: 0, to: 0, named: true };
  expect([atEnd(at), atEnd({ ...at, named: false }), atEnd({ ...at, length: 0 }), atEnd({ ...at, to: 3 }), atEnd({ ...at, from: 2, to: 2 })]).toEqual([true, false, false, false, false]);
});
test('line breaks only where the field has lines', () => {
  expect([lines('a', false), lines('a\nb', false), lines('a\nb\r\nc\rd', true)]).toEqual(['a', null, 'a\r\nb\r\nc\r\nd']);
  expect([arrived('', 'a\r\nb\r', 'a\nb'), arrived('abc', 'abc', 'abc'), arrived('abc', 'abcabc', 'abc'), arrived('', '', '')]).toEqual([true, false, true, false]);
  expect(windowsFields(1, '104')).toBeNull(); // not on Windows
});
test('rows stay right through a list of changes, and nothing is guessed', () => {
  const first = rowsOf({ tree_markdown: '- Window "W"\n  - [0] Edit "A" [value="x \\"id=9\\" y" id=104 actions=[text]]\n  - [1] Button "B"\n  - [2] Button "C"\n  - [3] Text "D"' });
  expect([first.get('0'), first.size, first.whole]).toEqual([{ role: 'Edit', label: 'A', id: '104', value: 'x "id=9" y' }, 4, true]);
  const diff = { since_status: 'diff', tree_diff: 'since s1: 2 added, 0 changed, 1 removed. Use\n+ [1] Button "nové"\n+ [2] Button "nové 2"\n- [1] Button "B"\nreindexed: [2-3] -> [3-4]' };
  const next = rowsOf(diff, first);
  expect([...next].map(([i, r]) => i + r.label).sort()).toEqual(['0A', '1nové', '2nové 2', '3C', '4D']);
  expect([rowsOf({ since_status: 'no_change' }, next) === next, rowsOf(diff).size, rowsOf(diff).whole]).toEqual([true, 2, false]);
  expect([rowFor({ name: 'c' }, next)?.label, rowFor({ name: 'nov' }, next), rowFor({ ref: 's1:4' }, next)?.label]).toEqual(['C', undefined, 'D']);
});
