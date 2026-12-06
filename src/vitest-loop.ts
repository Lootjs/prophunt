// Coverage loop on top of vitest + @vitest/coverage-v8, one property at a time.
//   node src/vitest-loop.ts <files or dirs...> [-t text] [--runs N] [--seed S] [--out dir]
// 1. one plain `vitest run` (no coverage) over the files: status, fast-check failure, meta.targets of every property;
// 2. for each property one more `vitest run -t "^name$"` with coverage limited to its targets;
// 3. per property: what in its targets was never reached (functions, branches, lines), in absolute numbers.
// Output: console + <out>/reports/<property>.json + <out>/summary.json (union over all properties).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { vitestBin as findVitest, ONE_PROCESS } from './vitest-run.ts';

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const files = args.filter((a, i) => !a.startsWith('-') && !(i > 0 && args[i - 1].startsWith('-')));
const out = flag('--out') ?? '.prophunt/vitest';
const grep = flag('-t');
const env = { ...process.env, ...(flag('--runs') && { PROPHUNT_RUNS: flag('--runs') }), ...(flag('--seed') && { PROPHUNT_SEED: flag('--seed') }) };
const vitestBin = findVitest();

function vitest(extra: string[]) {
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [vitestBin, 'run', ...files, ...ONE_PROCESS, ...extra], { env, encoding: 'utf8' });
  return { ms: Math.round(performance.now() - t0), code: r.status, stderr: r.stderr };
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rel = (f: string) => path.relative(process.cwd(), f).split(path.sep).join('/');

rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, 'reports'), { recursive: true });

// ---- 1. plain run
const plain = vitest(['--reporter=json', `--outputFile=${out}/plain.json`, ...(grep ? ['-t', grep] : [])]);
if (!existsSync(`${out}/plain.json`)) { console.error(plain.stderr); process.exit(2); }
const plainJson = JSON.parse(readFileSync(`${out}/plain.json`, 'utf8'));
const props = plainJson.testResults.flatMap((f: any) => f.assertionResults
  .filter((a: any) => a.status !== 'skipped' && a.status !== 'pending')
  .map((a: any) => ({ file: f.name, name: a.fullName, status: a.status, targets: (a.meta?.targets ?? []) as string[], failure: a.failureMessages?.[0] })));
console.log(`plain run: ${props.length} properties, ${plain.ms} ms\n`);

// ---- 2. one coverage run per property
const reports: any[] = [];
for (const p of props) {
  const dir = `${out}/cov/${slug(p.name)}`;
  const include = p.targets.flatMap((t: string) => ['--coverage.include', t]);
  const run = vitest(['-t', `^${escapeRe(p.name)}$`, '--coverage.enabled', '--coverage.provider=v8', '--coverage.reporter=json',
    `--coverage.reportsDirectory=${dir}`, '--coverage.reportOnFailure', ...include, '--reporter=dot']);
  const cov = existsSync(`${dir}/coverage-final.json`) ? JSON.parse(readFileSync(`${dir}/coverage-final.json`, 'utf8')) : {};
  const report = {
    property: p.name,
    file: rel(p.file),
    status: p.status,
    ...(p.failure && { failure: fastCheckSummary(p.failure) }),
    coverageRunMs: run.ms,
    coverage: Object.entries<any>(cov).map(([file, data]) => summarize(file, data)),
  };
  writeFileSync(`${out}/reports/${slug(p.name)}.json`, JSON.stringify(report, null, 2));
  reports.push({ report, raw: cov });
  print(report);
}

// ---- 3. union
const union = mergeRaw(reports.map((r) => r.raw));
const summary = {
  plainRunMs: plain.ms,
  coverageRunsMs: reports.reduce((s, r) => s + r.report.coverageRunMs, 0),
  properties: reports.map(({ report: r }) => ({ property: r.property, status: r.status, coverageRunMs: r.coverageRunMs })),
  files: Object.entries<any>(union).map(([f, d]) => summarize(f, d)),
};
writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 2));
console.log(`\nUNION over all properties (coverage runs: ${summary.coverageRunsMs} ms in total)`);
for (const f of summary.files) printFile(f);
process.exitCode = props.some((p: any) => p.status === 'failed') ? 1 : 0;

// ---------------------------------------------------------------------------------------------------------------
function fastCheckSummary(msg: string) {
  const seed = /seed: (-?\d+), path: "([^"]*)"/.exec(msg);
  return {
    counterexample: /Counterexample: (.*)/.exec(msg)?.[1],
    error: /Caused by: (?:Error: )?(.*)/.exec(msg)?.[1] ?? msg.split('\n')[0],
    ...(seed && { seed: Number(seed[1]), path: seed[2], reproduce: `--seed ${seed[1]} (fast-check: { seed: ${seed[1]}, path: "${seed[2]}" })` }),
  };
}

// Istanbul file data -> what the agent needs: absolute counts and what was never reached, with the source line.
function summarize(file: string, d: any) {
  const src = readFileSync(file, 'utf8').split('\n');
  const text = (line: number) => (src[line - 1] ?? '').trim();
  const fns = Object.entries<any>(d.fnMap).map(([id, f]) => ({ line: f.loc.start.line, name: f.name, calls: d.f[id] }));
  const arms = Object.entries<any>(d.branchMap).flatMap(([id, b]) => (d.b[id] as number[]).map((n, arm) => {
    const loc = b.locations?.[arm]?.start?.line ? b.locations[arm] : b.loc;
    return { line: loc.start.line, kind: b.type, arm, hits: n };
  }));
  const lines = new Map<number, number>();
  for (const [id, s] of Object.entries<any>(d.statementMap)) lines.set(s.start.line, Math.max(lines.get(s.start.line) ?? 0, d.s[id]));
  return {
    file: rel(file),
    functions: { covered: fns.filter((f) => f.calls > 0).length, total: fns.length },
    branches: { covered: arms.filter((a) => a.hits > 0).length, total: arms.length },
    lines: { covered: [...lines.values()].filter((n) => n > 0).length, total: lines.size },
    // anonymous arrow functions get names like "(anonymous_5)": the source line says which one it is
    uncoveredFunctions: fns.filter((f) => f.calls === 0).map((f) => ({ line: f.line, name: f.name, text: text(f.line) })),
    uncoveredBranches: arms.filter((a) => a.hits === 0).map((a) => ({ line: a.line, kind: a.kind, arm: a.arm, text: text(a.line) })),
    uncoveredLines: [...lines].filter(([, n]) => n === 0).map(([l]) => l).sort((a, b) => a - b),
  };
}

function mergeRaw(list: any[]) {
  const acc: Record<string, any> = {};
  for (const cov of list) for (const [file, d] of Object.entries<any>(cov)) {
    if (!acc[file]) { acc[file] = structuredClone(d); continue; }
    const a = acc[file];
    for (const id in d.s) a.s[id] = Math.max(a.s[id], d.s[id]);
    for (const id in d.f) a.f[id] = Math.max(a.f[id], d.f[id]);
    for (const id in d.b) a.b[id] = a.b[id].map((n: number, i: number) => Math.max(n, d.b[id][i]));
  }
  return acc;
}

function print(r: any) {
  console.log(`${r.status === 'passed' ? 'PASS' : 'FAIL'} ${r.property}  (${r.file}, coverage run ${r.coverageRunMs} ms)`);
  if (r.failure) console.log(`  counterexample: ${r.failure.counterexample}\n  error: ${r.failure.error}\n  reproduce: ${r.failure.reproduce}`);
  for (const f of r.coverage) printFile(f);
}
function printFile(f: any) {
  console.log(`  ${f.file}: functions ${f.functions.covered}/${f.functions.total}, branches ${f.branches.covered}/${f.branches.total}, lines ${f.lines.covered}/${f.lines.total}`);
  for (const fn of f.uncoveredFunctions) console.log(`    never called (line ${fn.line}): ${fn.text}`);
  for (const b of f.uncoveredBranches) console.log(`    never took ${b.kind}#${b.arm} at line ${b.line}: ${b.text}`);
}
