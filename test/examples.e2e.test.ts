// End to end: the CLI on examples/pricing finds exactly the planted bugs and reports coverage gaps.
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { expect, test } from 'vitest';
import { runVitest } from '../src/vitest-run.ts';

test('the example properties are red exactly on the planted bugs', async () => {
  const r = await runVitest(['examples/pricing'], { PROPHUNT_SEED: '5858' });
  expect(r.ok).toBe(true);
  const red = r.tests
    .filter((t) => t.status !== 'passed')
    .map((t) => t.id)
    .sort();
  expect(red).toEqual(['P3', 'P4', 'P6']);
  expect(r.tests.every((t) => t.targets.includes('examples/pricing/pricing.ts'))).toBe(true);
}, 120_000);

test('loop reports what a property never reached', () => {
  const out = '.prophunt/e2e-loop';
  const r = spawnSync(process.execPath, ['src/bin.ts', 'loop', 'examples/pricing', '-t', 'P2', '--out', out], {
    encoding: 'utf8',
  });
  expect(r.status).toBe(0);
  const summary = JSON.parse(readFileSync(`${out}/summary.json`, 'utf8'));
  const file = summary.files.find((f: any) => f.file === 'examples/pricing/pricing.ts');
  expect(file.uncoveredFunctions.map((f: any) => f.text)).toContain(
    'export function total(items: Item[], coupon?: Coupon): number {',
  );
}, 120_000);
