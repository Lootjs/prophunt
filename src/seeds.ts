import path from 'node:path';
import { runVitest, key, label, DEFAULT_SEEDS } from './vitest-run.ts';
import { checkRun, execute, fingerprints, publish, seedEnv, startRun, type Options } from './runs.ts';

export async function seedsCheck(options: Options) {
  const seeds = options.seeds ?? DEFAULT_SEEDS;
  const runs = options.runs ?? 'default';
  const ctx = startRun('seeds', options, { seeds, runs, timeoutMs: 600_000 });
  return execute(ctx, async () => {
    const r = await runVitest(ctx.paths, seedEnv(seeds, options.runs), [], 600_000, ctx);
    const tests = checkRun(r);
    const rows = tests.map((t) => {
      const redSeeds =
        t.status === 'passed' ? [] : [...(t.failure ?? '').matchAll(/^seed (-?\d+):/gm)].map((m) => Number(m[1]));
      // a failure without per-seed lines (e.g. a throw outside fc.check) counts as red on every seed
      const red = t.status === 'passed' ? 0 : redSeeds.length || seeds.length;
      const timedOut = /timed out/i.test(t.failure ?? '');
      const verdict = timedOut
        ? 'TIMEOUT'
        : red === 0
          ? 'green'
          : red === seeds.length
            ? 'red on all'
            : 'SEED-DEPENDENT';
      return {
        key: key(t),
        property: label(t),
        name: t.name,
        verdict,
        red,
        of: seeds.length,
        redSeeds,
        firstFailure: t.failure?.split('\n').find((l) => l.startsWith('seed ')),
      };
    });
    const dependent = rows.some((x) => x.verdict === 'SEED-DEPENDENT' || x.verdict === 'TIMEOUT');
    const report = {
      ...ctx.meta,
      seeds,
      runs,
      rows,
      inputs: fingerprints(ctx.root, tests),
      exitCode: dependent ? 1 : 0,
    };
    publish(path.join(ctx.dir, 'seeds.json'), report);
    publish(ctx.artifact('seeds.json'), report);
    return report;
  });
}
