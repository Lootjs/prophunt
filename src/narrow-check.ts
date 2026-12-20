import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DEFAULT_SEEDS, key, label, relative, runVitest, sourceFiles } from './vitest-run.ts';
import { assertFresh, checkRun, execute, fingerprints, publish, seedEnv, startRun, type Options } from './runs.ts';

export async function narrowCheck(options: Options) {
  const seeds = options.seeds ?? DEFAULT_SEEDS;
  const runs = options.runs ?? 'default';
  const ctx = startRun('narrow', options, { seeds, runs, timeoutMs: 600_000 });
  return execute(ctx, async () => {
    const ids = new Map<string, Set<string>>();
    const files = sourceFiles(ctx.paths.map((p) => path.resolve(ctx.root, p)));
    for (const file of files)
      for (const m of readFileSync(file, 'utf8').matchAll(/narrow\(\s*['"]([^'"]+)['"]/g)) {
        if (!ids.has(m[1])) ids.set(m[1], new Set());
        ids.get(m[1])!.add(relative(ctx.root, file));
      }
    const env = seedEnv(seeds, options.runs);
    const tests = ids.size ? checkRun(await runVitest(ctx.paths, env, [], 600_000, ctx)) : [];
    const inputs = fingerprints(
      ctx.root,
      tests,
      files.map((f) => relative(ctx.root, f)),
    );
    const passed = new Set(tests.filter((t) => t.status === 'passed').map(key));
    const results = [];
    for (const [id, where] of ids) {
      const r = await runVitest([...where], { ...env, PROPHUNT_WIDEN: id }, [], 600_000, ctx);
      const expected = tests.filter((t) => where.has(t.file) && passed.has(key(t)));
      const incomplete = !r.ok || !r.tests.length || expected.some((t) => !r.tests.some((u) => key(u) === key(t)));
      const turnedRed = r.tests
        .filter((t) => t.status === 'failed' && passed.has(key(t)))
        .map((t) => ({ key: key(t), property: label(t), failure: t.failure?.split('\n').slice(0, 3).join('\n') }));
      results.push({
        id,
        files: [...where],
        turnedRed,
        diagnostic: r.diagnostic,
        verdict: incomplete ? 'ERROR' : turnedRed.length ? 'NEEDED' : 'NO EVIDENCE',
      });
    }
    assertFresh(ctx.root, inputs);
    const report = {
      ...ctx.meta,
      seeds,
      runs,
      inputs,
      results,
      note: ids.size ? undefined : 'no narrow(...) in these files',
      exitCode: results.some((r) => r.verdict !== 'NEEDED') ? 1 : 0,
    };
    publish(path.join(ctx.dir, 'narrow-check.json'), report);
    publish(ctx.artifact('narrow-check.json'), report);
    return report;
  });
}
