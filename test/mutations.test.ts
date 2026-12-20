import { expect, test } from 'vitest';
import { classify, score, readStatus } from '../src/outcomes.ts';
import { key, runVitest } from '../src/vitest-run.ts';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const a = { file: 'a/pricing.prop.test.ts', name: 'P1 x', id: 'P1', status: 'passed', targets: ['x.ts'] };
const b = { ...a, file: 'b/pricing.prop.test.ts' };
const failed = { ...a, status: 'failed', failure: 'counterexample [0]' };
const result = (tests = [a, b], issue?: string) => ({
  tests,
  issue,
  ok: !issue,
  ms: 1,
  stderr: '',
  code: 0,
  signal: null,
});
const outcome = (r: ReturnType<typeof result>) => classify([a, b], r);
test('only confirmed guards count and empty results never improve the score', () => {
  const attempts = [
    ...Array.from({ length: 8 }, () => outcome(result([failed, b]))),
    ...Array.from({ length: 3 }, () => outcome(result())),
    outcome(result([])),
  ];
  expect(score(attempts)).toMatchObject({
    killed: 8,
    survived: 3,
    evaluated: 11,
    excluded: 1,
    total: 12,
    score: 8 / 11,
  });
  expect(attempts[0].caughtBy).toEqual([key(a)]);
  expect(classify([a], result([a, { ...b, status: 'failed' }])).status).toBe('SURVIVED');
  expect(outcome(result([failed])).status).toBe('killed');
});
test.each([
  [result([], 'timeout'), 'timeout'],
  [result([{ ...failed, failure: 'Test timed out in 5000ms' }]), 'timeout'],
  [result([], 'execution error'), 'execution error'],
  [result([], 'invalid mutant'), 'invalid mutant'],
  [result([]), 'incomplete'],
  [result([a]), 'incomplete'],
] as const)('excludes %j as %s', (run, status) => {
  const attempt = outcome(run);
  expect(attempt.status).toBe(status);
  expect(score([attempt])).toMatchObject({ score: null, excluded: 1, evaluated: 0 });
});
test('legacy empty and ambiguous kills stay out of the denominator', () => {
  expect(readStatus('killed (no test ran)')).toBe('incomplete');
  expect(readStatus('killed (timeout/crash)')).toBe('execution error');
});
test('a failed launch cannot read a previous report', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'prophunt-run-'));
  const script = path.join(root, 'fake.mjs');
  writeFileSync(
    script,
    `import { writeFileSync } from 'node:fs';
    const out = process.argv.find(a => a.startsWith('--outputFile=')).slice(13);
    if (process.env.MODE === 'crash') process.exit(1);
    writeFileSync(out, process.env.MODE === 'broken' ? '{' : JSON.stringify({testResults:[
      {name:'a.ts', assertionResults:[{fullName:'P1 x',status:'passed'}]}
    ]}));`,
  );
  const run = (mode: string) => runVitest(['a.ts'], { MODE: mode }, [], 5000, { root, bin: script });
  expect((await run('pass')).tests).toHaveLength(1);
  for (const mode of ['crash', 'broken'])
    expect(await run(mode)).toMatchObject({ ok: false, tests: [], issue: 'execution error' });
  expect(await Promise.all([run('pass'), run('crash')]).then((rows) => rows.map((r) => r.ok))).toEqual([true, false]);
});
