import { expect, test } from 'vitest';
import { review } from '../src/analysis.ts';
import { generate, defaults } from '../src/operators.ts';
import { digest, readReport } from '../src/runs.ts';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';

const target = 'examples/pricing/pricing.ts';
const source = readFileSync(target, 'utf8');
const inputs = { [target]: digest(source) };
const results = [...generate(source)].map((m) => ({ ...m, status: 'SURVIVED' }));
const data = { target, inputs, results, guards: ['P1', 'P2'] };
const reports = ['P1', 'P2', 'P4'].map((key, i) => ({
  key,
  status: i === 2 ? 'failed' : 'passed',
  coverageAvailable: true,
  coverage: [
    {
      file: target,
      coveredLines: [[12], [17], [26]][i],
      uncoveredLines: [
        [17, 26],
        [12, 26],
        [12, 17],
      ][i],
      uncoveredBranches: i === 1 ? [{ line: 17 }] : [],
    },
  ],
}));

test('pricing survivors get distinct suggestions supported by evidence from the original', () => {
  const r = review(process.cwd(), data, { inputs, reports });
  for (const [line, kind, id] of [
    [12, 'weak-oracle', 'P1'],
    [17, 'branch-gap', 'P2'],
    [26, 'red-only', 'P4'],
  ]) {
    expect(r.results.find((m) => m.line === line)?.analysis).toMatchObject({
      kind,
      properties: [id],
      observedOn: 'original',
    });
  }
  expect(
    review(process.cwd(), data, { inputs: { [target]: 'different' }, reports }).results.every(
      (m) => m.analysis?.kind === 'insufficient-evidence',
    ),
  ).toBe(true);
  expect(review(process.cwd(), data, { inputs, reports: [] }).results[0].analysis?.kind).toBe('insufficient-evidence');
  const partial = reports.map((r) => (r.key === 'P2' ? { ...r, coverage: [] } : r));
  expect(review(process.cwd(), data, { inputs, reports: partial }).results[0].analysis?.kind).toBe('insufficient-evidence');
});

test('verdict survives a shift, but a changed, ambiguous or legacy match requires review', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'prophunt-test-'));
  const line = 'return n < 10;';
  const original = [...generate(line)][0];
  const verdict = { target: 'a.ts', ...original, verdict: 'equivalent' as const };
  function inspect(text: string, legacy = false) {
    writeFileSync(path.join(root, 'a.ts'), text);
    const results = [...generate(text)].map((m) => ({ ...m, status: 'SURVIVED' }));
    return review(root, { target: 'a.ts', inputs: { 'a.ts': digest(text) }, guards: [], results }, undefined, [
      legacy ? { target: 'a.ts', line: 1, verdict: 'equivalent' } : verdict,
    ]);
  }
  expect(inspect('// comment\n' + line).results[0].verdict).toEqual(verdict);
  expect(inspect('return n < 11;').warnings[0]).toContain('stale');
  const repeated = inspect(line + '\n' + line);
  expect(repeated.warnings[0]).toContain('ambiguous');
  expect(repeated.results.every((m) => !m.verdict)).toBe(true);
  expect(inspect(line, true).warnings[0]).toContain('legacy');
});

test('operators preserve pricing edits and select both comparisons independently by offset', () => {
  expect(results).toHaveLength(12);
  const code = 'return x < y && y < z;\nreturn a < b;';
  const edits = [
    ...generate(
      code,
      defaults.filter((r) => r.id === 'lt'),
      [1],
    ),
  ];
  expect(edits.map((e) => e.code)).toEqual(['return x <= y && y < z;', 'return x < y && y <= z;']);
  for (const e of edits) expect(code.slice(e.start, e.end)).toBe(' < ');
  expect(
    [
      ...generate('return Math.round(x);', [
        {
          id: 'round',
          name: 'round',
          *edits() {
            yield { start: 12, end: 17, replacement: 'floor' };
          },
        },
      ]),
    ][0].code,
  ).toBe('return Math.floor(x);');
});

test('report reader accepts legacy data and rejects future versions', () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'prophunt-schema-')), 'summary.json');
  writeFileSync(file, '{}');
  expect(readReport(file)).toEqual({});
  writeFileSync(file, '{"schemaVersion":999}');
  expect(() => readReport(file)).toThrow(/Unsupported schemaVersion 999/);
});
