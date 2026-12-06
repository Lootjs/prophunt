// prophunt run <file.prop.ts> [--runs N] [--seed S] [--grep text] [--no-coverage] [--out dir]
import fc from 'fast-check';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { registry } from './property.ts';
import { startCoverage, captureBaseline, resetCoverage, takeCoverage, relative, type FileCoverage } from './coverage.ts';

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const files: string[] = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--no-coverage') continue;
  if (args[i].startsWith('--')) { i++; continue; } // flag with a value
  files.push(args[i]);
}
const withCoverage = !args.includes('--no-coverage');
const outDir = flag('--out') ?? '.prophunt';
const numRuns = flag('--runs') ? Number(flag('--runs')) : undefined;
const seed = flag('--seed') ? Number(flag('--seed')) : undefined;
const grep = flag('--grep');

if (withCoverage) await startCoverage(); // before importing targets, so every function is instrumented
for (const f of files) await import(pathToFileURL(path.resolve(f)).href);
if (withCoverage) await captureBaseline();

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
mkdirSync(path.join(outDir, 'reports'), { recursive: true });
const summary: any[] = [];
let failed = 0;

for (const def of registry.filter((d) => !grep || d.name.includes(grep))) {
  const targets = def.targets.map((t) => path.resolve(t));
  const isTarget = (file: string) => targets.some((t) => file === t || file.startsWith(t + path.sep));
  if (withCoverage) await resetCoverage();
  const t0 = performance.now();
  const details = await fc.check(def.property, { ...def.params, ...(numRuns && { numRuns }), ...(seed !== undefined && { seed }) });
  const durationMs = Math.round((performance.now() - t0) * 10) / 10;
  const coverage: FileCoverage[] = withCoverage ? await takeCoverage(isTarget) : [];
  if (details.failed) failed++;
  const report = {
    property: def.name,
    status: details.failed ? 'failed' : details.interrupted ? 'interrupted' : 'passed',
    numRuns: details.numRuns,
    numSkips: details.numSkips,
    durationMs,
    seed: details.seed,
    ...(details.failed && {
      counterexample: fc.stringify(details.counterexample),
      path: details.counterexamplePath,
      error: String((details.errorInstance as Error)?.message ?? details.errorInstance).split('\n')[0],
      reproduce: `--seed ${details.seed} (fast-check: { seed: ${details.seed}, path: "${details.counterexamplePath}" })`,
    }),
    coverage: coverage.map((c) => ({ ...c, file: relative(c.file) })),
  };
  writeFileSync(path.join(outDir, 'reports', slug(def.name) + '.json'), JSON.stringify(report, null, 2));
  summary.push(report);
  print(report);
}
const union = mergeSummary(summary);
if (withCoverage) printUnion(union);
writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({ ...union, files: union.files.map(({ source, ...f }) => f) }, null, 2));
process.exitCode = failed ? 1 : 0;

function print(r: any) {
  console.log(`${r.status === 'passed' ? 'PASS' : 'FAIL'} ${r.property}  (${r.numRuns} runs, ${r.numSkips} skipped, ${r.durationMs} ms)`);
  if (r.status === 'failed') console.log(`  counterexample: ${r.counterexample}\n  error: ${r.error}\n  reproduce: ${r.reproduce}`);
  // Per property: only gaps inside the functions it reached. Functions nobody reaches are in the union below.
  for (const c of r.coverage as FileCoverage[]) {
    const called = c.functions.covered;
    console.log(`  ${c.file}: reached ${called}/${c.functions.total} functions, branches ${c.branches.covered}/${c.branches.total}`);
    for (const b of c.uncoveredBranches) console.log(`    never took ${b.kind}#${b.arm} at line ${b.line}: ${b.text}`);
  }
}

function printUnion(u: ReturnType<typeof mergeSummary>) {
  console.log('\nUNION over all properties');
  for (const f of u.files) {
    console.log(`  ${f.file}: lines ${f.lines.covered}/${f.lines.total}, branches ${f.branches.covered}/${f.branches.total}, functions ${f.functions.covered}/${f.functions.total}`);
    for (const b of f.uncoveredBranches) console.log(`    never took ${b} : ${f.source[Number(b.split(':')[0]) - 1]?.trim()}`);
    for (const fn of f.uncoveredFunctions) console.log(`    never called ${fn}`);
  }
}

// Union over properties: a line, branch arm or function counts as covered if any property reached it.
function mergeSummary(reports: any[]) {
  const files = new Map<string, { lines: Record<string, number>; branches: Record<string, number>; fns: Record<string, number> }>();
  const max = (into: Record<string, number>, from: Record<string, number>) => { for (const [k, n] of Object.entries(from)) into[k] = Math.max(into[k] ?? 0, n); };
  for (const r of reports) for (const c of r.coverage as FileCoverage[]) {
    const f = files.get(c.file) ?? { lines: {}, branches: {}, fns: {} };
    max(f.lines, c.hits); max(f.branches, c.branchHits); max(f.fns, c.functionHits);
    files.set(c.file, f);
  }
  const count = (o: Record<string, number>) => ({ covered: Object.values(o).filter((n) => n > 0).length, total: Object.keys(o).length });
  const missed = (o: Record<string, number>) => Object.entries(o).filter(([, n]) => n === 0).map(([k]) => k);
  return {
    properties: reports.map((r) => ({ property: r.property, status: r.status, numRuns: r.numRuns, durationMs: r.durationMs })),
    files: [...files].map(([file, f]) => ({
      file,
      lines: count(f.lines), branches: count(f.branches), functions: count(f.fns),
      uncoveredLines: missed(f.lines).map(Number), uncoveredBranches: missed(f.branches), uncoveredFunctions: missed(f.fns),
      source: readFileSync(file, 'utf8').split('\n'),
    })),
  };
}
