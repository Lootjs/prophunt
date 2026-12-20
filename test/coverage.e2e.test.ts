import { test, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { review } from '../src/analysis.ts';
import { mutate } from '../src/mutate.ts';
import { project } from './project.ts';

test('both coverage collectors feed the same renderer, and no coverage is explicit', () => {
  mkdirSync('.prophunt', { recursive: true });
  const dir = mkdtempSync(path.resolve('.prophunt/coverage-'));
  const invoke = (...args: string[]) => spawnSync(process.execPath, ['src/bin.ts', ...args], { encoding: 'utf8' });
  for (const runner of ['vitest', 'standalone', 'off']) {
    const out = path.join(dir, runner);
    const args =
      runner === 'vitest'
        ? ['loop', 'examples/pricing', '-t', 'P1']
        : [
            'run',
            'examples/pricing/pricing.prop.ts',
            '--grep',
            'subtotal',
            ...(runner === 'off' ? ['--no-coverage'] : []),
          ];
    const r = invoke(...args, '--seed', '11', '--out', out);
    expect(r.status, r.stderr).toBe(0);
    const summary = JSON.parse(readFileSync(path.join(out, 'summary.json'), 'utf8'));
    const target = 'examples/pricing/pricing.ts';
    expect(summary.reports[0].coverageAvailable).toBe(runner !== 'off');
    if (runner !== 'off') {
      const c = summary.files[0];
      expect(c.file).toBe(target);
      expect(c.coveredLines).toContain(12);
      expect(c.uncoveredLines).toContain(26);
      expect(c.uncoveredFunctions.find((f: any) => f.line === 25).text).toContain('shipping');
    }
    const result = review(
      process.cwd(),
      {
        inputs: summary.inputs,
        target,
        guards: ['examples/pricing/pricing.prop.test.ts#P1'],
        results: [{ status: 'SURVIVED', line: 12 }],
      },
      summary,
    );
    expect(result.results[0].analysis?.kind).toBe(runner === 'vitest' ? 'weak-oracle' : 'insufficient-evidence');
    const page = path.join(out, 'report.html');
    expect(invoke('report', '--vitest', out, '--mutate', path.join(dir, 'absent'), '--out', page).status).toBe(0);
    expect(readFileSync(page, 'utf8')).toContain('"coverageAvailable":' + (runner !== 'off'));
  }
}, 120000);

test('a syntax error in a mutation is excluded and source bytes do not change', async () => {
  const { root } = project();
  const file = path.join(root, 'x.ts');
  const bytes = readFileSync(file);
  const report = await mutate({
    root,
    target: 'x.ts',
    paths: ['a'],
    runs: 1,
    rules: [
      {
        id: 'bad',
        name: 'bad edit',
        *edits() {
          yield { start: 0, end: 6, replacement: '!!! }' };
        },
      },
    ],
  });
  expect(report.results[0].status, report.results[0].diagnostic).toBe('invalid mutant');
  expect(report.summary.score).toBeNull();
  expect(readFileSync(file)).toEqual(bytes);
}, 60000);
