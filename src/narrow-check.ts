// Is every narrowing in the properties needed?
//   node src/narrow-check.ts <files or dirs...> [--seeds 1,2,3] [--runs N]
// A narrowing is written as narrow('N-name', narrowed, wide) (src/vitest-prop.ts): a carve-out in the oracle, a margin,
// a case the property skips. For each id this runs the properties once with it widened (PROPHUNT_WIDEN=id) on many seeds
// and compares with the run where nothing is widened:
//   NEEDED     some property that was green goes red when widened (the counterexample shows why the narrowing exists);
//   NO EVIDENCE nothing changed on these seeds. That does NOT prove the narrowing inert (pi-lens #3530: seeds 1-120
//              green, seed 127 red). Delete it only with a written argument, or keep it and say why.
// The point: an agent (or a person) that narrows a property until it is green hides a bug or a surviving mutant.
// Idea from pi-lens tests/support/scheduler-properties.md, step 7.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { runVitest, key, label, flag, positional, sourceFiles, DEFAULT_SEEDS } from './vitest-run.ts';

const args = process.argv.slice(2);
const files = positional(args, ['--seeds', '--runs']);
const seeds = flag(args, '--seeds')?.split(',').map(Number) ?? DEFAULT_SEEDS;
const runs = flag(args, '--runs');

const ids = new Map<string, string[]>(); // id -> files that use it
for (const f of sourceFiles(files)) for (const m of readFileSync(f, 'utf8').matchAll(/narrow\(\s*['"]([^'"]+)['"]/g)) {
  ids.set(m[1], [...new Set([...(ids.get(m[1]) ?? []), f])]);
}
if (!ids.size) { console.log('no narrow(...) in these files'); process.exit(0); }

const env = { PROPHUNT_SEEDS: seeds.join(','), PROPHUNT_RUNS: runs };
const base = runVitest(files, env);
if (!base.ok) { console.error(base.stderr); process.exit(2); }
const baseStatus = new Map(base.tests.map((t) => [key(t), t.status]));
console.log(`baseline: ${base.tests.length} properties on ${seeds.length} seeds, ${base.tests.filter((t) => t.status !== 'passed').length} already red (ignored below)\n`);

const results = [];
for (const [id, where] of ids) {
  const r = runVitest(where, { ...env, PROPHUNT_WIDEN: id });
  if (!r.ok) { console.log(`ERROR      ${id}: ${r.stderr.split('\n')[0]}`); results.push({ id, verdict: 'ERROR' }); continue; }
  const turnedRed = r.tests.filter((t) => t.status !== 'passed' && baseStatus.get(key(t)) === 'passed');
  const verdict = turnedRed.length ? 'NEEDED' : 'NO EVIDENCE';
  console.log(`${verdict.padEnd(11)} ${id}  (${where.join(', ')})`);
  for (const t of turnedRed) console.log(`    widened, ${label(t)} goes red: ${t.failure?.split('\n').slice(0, 2).join(' | ')}`);
  if (!turnedRed.length) console.log(`    nothing went red on ${seeds.length} seeds: delete it only with a written argument, or say why it stays`);
  results.push({ id, files: where, verdict, turnedRed: turnedRed.map((t) => ({ property: label(t), failure: t.failure?.split('\n').slice(0, 3).join('\n') })) });
}
mkdirSync('.prophunt', { recursive: true });
writeFileSync('.prophunt/narrow-check.json', JSON.stringify({ seeds, runs: runs ?? 'default', results }, null, 2));
process.exitCode = results.some((x) => x.verdict !== 'NEEDED') ? 1 : 0;
