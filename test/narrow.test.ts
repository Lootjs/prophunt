import { afterEach, expect, test } from 'vitest';
import { narrow, prop } from '../src/index.ts';

afterEach(() => { delete process.env.PROPHUNT_WIDEN; });

test('narrow returns the narrowed value by default', () => {
  expect(narrow('N-a', 1, 2)).toBe(1);
});

test('narrow returns the wide value when PROPHUNT_WIDEN lists the id', () => {
  process.env.PROPHUNT_WIDEN = 'N-b, N-a';
  expect(narrow('N-a', 1, 2)).toBe(2);
  expect(narrow('N-c', 1, 2)).toBe(1);
});

test('prop rejects a name without a "P<n> " id', () => {
  expect(() => prop('no id here', [], null as any)).toThrow(/must start with "P<n> "/);
});
