// Multi-seed check: is every property green (or red) on all seeds, not only on the one CI happens to use?
//   node src/seeds.ts <files or dirs...> [--seeds 1,2,3] [--runs N] [--x10]
// All seeds run inside one vitest process (PROPHUNT_SEEDS, see src/vitest-prop.ts), so the cost is one vitest start.
// A property red on SOME seeds is the dangerous case: it will turn an unrelated change red later.
// Idea from pi-lens PR #5879 (13 seeds, 3 seeds at 10x runs before landing) and tests/support/scheduler-properties.md.
import { writeFileSync, mkdirSync } from 'node:fs';
import { runVitest, label, flag, positional, DEFAULT_SEEDS } from './vitest-run.ts';

const args = process.argv.slice(2);
const files = positional(args, ['--seeds', '--runs']);
const seeds = flag(args, '--seeds')?.split(',').map(Number) ?? DEFAULT_SEEDS;
const runs = flag(args, '--runs') ?? (args.includes('--x10') ? '1000' : undefined); // fast-check default numRuns = 100

const r = runVitest(files, { PROPHUNT_SEEDS: seeds.join(','), PROPHUNT_RUNS: runs });
if (!r.ok) { console.error(r.stderr); process.exit(2); }
console.log(`${seeds.length} seeds × ${runs ?? 'default'} runs, ${r.tests.length} properties, ${r.ms} ms\n`);
const rows = r.tests.map((t) => {
  const redSeeds = t.status === 'passed' ? [] : [...(t.failure ?? '').matchAll(/^seed (-?\d+):/gm)].map((m) => Number(m[1]));
  // a failure without per-seed lines (e.g. a throw outside fc.check) counts as red on every seed
  const red = t.status === 'passed' ? 0 : redSeeds.length || seeds.length;
  const timedOut = /timed out/i.test(t.failure ?? '');
  const verdict = timedOut ? 'TIMEOUT' : red === 0 ? 'green' : red === seeds.length ? 'red on all' : 'SEED-DEPENDENT';
  return { property: label(t), name: t.name, verdict, red, of: seeds.length, redSeeds,
    firstFailure: t.failure?.split('\n').find((l) => l.startsWith('seed ')) };
});
for (const x of rows) {
  console.log(`${x.verdict.padEnd(15)} ${String(x.red).padStart(2)}/${x.of}  ${x.property}: ${x.name.replace(/^P\d+ /, "")}`);
  if (x.verdict === 'SEED-DEPENDENT') console.log(`                red seeds: ${x.redSeeds.join(', ')}\n                ${x.firstFailure}`);
}
mkdirSync('.prophunt', { recursive: true });
writeFileSync('.prophunt/seeds.json', JSON.stringify({ seeds, runs: runs ?? 'default', rows }, null, 2));
const dependent = rows.filter((x) => x.verdict === 'SEED-DEPENDENT' || x.verdict === 'TIMEOUT').length;
console.log(`\n${rows.filter((x) => x.verdict === 'green').length} green on all seeds, ${rows.filter((x) => x.verdict === 'red on all').length} red on all, ${dependent} seed-dependent or timed out. Report: .prophunt/seeds.json`);
process.exitCode = dependent ? 1 : 0;
