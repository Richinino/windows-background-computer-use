import { expect, test } from 'vitest';
import { EngineError } from '../src/contract.ts';
test('engine errors carry a machine-readable code', () => {
  const e = new EngineError('timeout', 'no answer');
  expect(e).toBeInstanceOf(Error); expect(e.code).toBe('timeout');
});
