// Build a self-contained report from a selected coverage run and optional mutation reports.
import { readReport, schemaVersion } from './runs.ts';
import { review } from './analysis.ts';
import { readStatus, score, scoreText } from './outcomes.ts';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n: string) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : undefined;
};
const vitestDir = flag('--vitest') ?? '.prophunt/vitest';
const mutateDir = flag('--mutate') ?? '.prophunt/mutate';
const outFile = flag('--out') ?? '.prophunt/report.html';

const readJson = readReport;
const summaryFile = path.join(vitestDir, 'summary.json');
if (!existsSync(summaryFile)) {
  console.error(`${summaryFile} not found: run \`prophunt loop <property files>\` first`);
  process.exit(2);
}

type Count = { covered: number; total: number };
type FileCov = {
  file: string;
  functions: Count;
  branches: Count;
  lines: Count;
  uncoveredFunctions: { line: number; name: string; text: string }[];
  uncoveredBranches: { line: number; kind: string; arm: number; text: string }[];
};
const pair = (c: Count) => [c.covered, c.total];

// ---- vitest-loop output
const summary = readJson(summaryFile);
const reportsDir = path.join(vitestDir, 'reports');
const reports: any[] =
  summary.reports ??
  (existsSync(reportsDir)
    ? readdirSync(reportsDir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => readJson(path.join(reportsDir, f)))
    : []);
const byName = new Map(reports.map((r) => [r.key ?? r.property, r]));
// "test/cart.prop.test.ts" -> "cart"
const group = (file: string) => (file ?? '').replace(/(\.prop)?(\.test|\.spec)?\.[cm]?[jt]sx?$/, '') || 'other';

const props = summary.properties.map((p: any) => {
  const r = byName.get(p.key ?? p.property) ?? {};
  return {
    key: p.key,
    name: p.property,
    file: r.file ?? '',
    group: group(r.file),
    status: p.status,
    coverageRunMs: p.coverageRunMs,
    failure:
      r.failure ??
      (r.error
        ? { error: r.error, counterexample: r.counterexample, reproduce: r.reproduce, seed: r.seed, path: r.path }
        : null),
    diagnostic: r.diagnostic,
    cov: Object.fromEntries(
      (r.coverage ?? []).map((c: FileCov) => [
        c.file,
        { fn: pair(c.functions), br: pair(c.branches), ln: pair(c.lines) },
      ]),
    ),
  };
});

const files = (summary.files as FileCov[]).map((f) => ({
  file: f.file,
  fn: pair(f.functions),
  br: pair(f.branches),
  ln: pair(f.lines),
  uncovered: [
    ...f.uncoveredFunctions.map((u) => ({ line: u.line, kind: 'function', text: u.text })),
    ...f.uncoveredBranches.map((u) => ({ line: u.line, kind: `${u.kind}#${u.arm}`, text: u.text })),
  ].sort((a, b) => a.line - b.line),
}));

// ---- mutate output (optional)
const verdictsFile = path.posix.join(mutateDir.split(path.sep).join('/'), 'verdicts.json');
const verdicts = existsSync(verdictsFile) ? readJson(verdictsFile) : [];

const mutationFiles = existsSync(mutateDir)
  ? readdirSync(mutateDir)
      .filter((f) => f.endsWith('.json') && f !== 'verdicts.json')
      .map((f) => readJson(path.join(mutateDir, f)))
      .filter((j) => typeof j.target === 'string' && Array.isArray(j.results)) // skips result.json, the scratch file of the last vitest run
  : [];
const mutation = mutationFiles.length
  ? mutationFiles
      .map((m) => {
        const rows = m.results.map((r: any) => ({ ...r, status: readStatus(r.status) }));
        const { results, warnings } = review<any>(process.cwd(), { ...m, results: rows }, summary, verdicts);
        return {
          target: m.target,
          guards: m.guards ?? [],
          warnings,
          summary: score(rows),
          mutants: results.map((r) => ({
            line: r.line,
            op: r.op,
            original: r.original,
            code: String(r.code).trim(),
            killers: r.caughtBy ?? r.killers ?? [],
            state:
              r.status === 'killed'
                ? 'killed'
                : r.status !== 'SURVIVED'
                  ? 'excluded'
                  : r.verdict?.verdict === 'equivalent'
                    ? 'eq'
                    : 'hole',
            detail: r.status,
            analysis: r.analysis,
            note: r.diagnostic ?? r.verdict?.note,
          })),
        };
      })
      .sort((a, b) => a.target.localeCompare(b.target))
  : null;
const totals = score(mutationFiles.flatMap((m) => m.results));

// ---- render
const version = (pkg: string) => {
  try {
    return readJson(`node_modules/${pkg}/package.json`).version;
  } catch {
    return null;
  }
};
const data = {
  schemaVersion,
  totals,
  scoreText: scoreText(totals),
  runner: summary.runner ?? 'vitest',
  coverageAvailable: files.length > 0 && !reports.some((p) => p.coverageAvailable === false),
  generatedAt: new Date().toISOString(),
  meta: {
    vitest: version('vitest'),
    fastCheck: version('fast-check'),
    node: process.versions.node,
    plainRunMs: summary.plainRunMs,
    coverageRunsMs: summary.coverageRunsMs,
  },
  sources: { vitest: vitestDir, mutate: mutation ? mutateDir : null, verdicts: verdicts.length ? verdictsFile : null },
  props,
  files,
  mutation,
};
const template = readFileSync(
  new URL('../assets/report.template.html', import.meta.url) /* src/ and dist/ are one level down */,
  'utf8',
);
// inside <script type="application/json"> only "</" (and "<!--") can break out; < keeps the JSON valid
const json = JSON.stringify(data).replace(/</g, '\\u003c');
mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(
  outFile,
  template.replace('/*__REPORT_DATA__*/null', () => json),
);

const failed = props.filter((p: any) => p.status === 'failed').length;

console.log(
  `${outFile}: ${props.length} properties (${failed} failed), ${files.length} target files` +
    (mutation ? `, ${mutation.length} mutated files (${scoreText(totals)})` : ', no mutation results'),
);
