import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { runVitest, key, pattern, relative } from './vitest-run.ts';
import {
  assertFresh,
  checkRun,
  digest,
  execute,
  fingerprints,
  publish,
  resolveInside,
  schemaVersion,
  startRun,
  type Options,
} from './runs.ts';

export type LoopOptions = Options & { grep?: string; seed?: number; out?: string };

export async function loop(options: LoopOptions) {
  const settings = { runs: options.runs ?? 'default', seed: options.seed, grep: options.grep, timeoutMs: 0 };
  const ctx = startRun('loop', options, settings);
  return execute(ctx, async () => {
    const { root, dir, paths } = ctx;
    const out = options.out ? path.resolve(root, options.out) : ctx.artifact('vitest');
    const env = {
      PROPHUNT_RUNS: options.runs?.toString(),
      PROPHUNT_SEED: options.seed?.toString(),
      PROPHUNT_SEEDS: undefined,
      PROPHUNT_WIDEN: undefined,
    };
    const plain = await runVitest(paths, env, options.grep ? ['-t', options.grep] : [], 0, ctx);
    const tests = checkRun(plain);
    const inputs = fingerprints(root, tests);
    const reports = [];
    const raw = [];
    for (const t of tests) {
      const id = key(t);
      const coverageDir = path.join(dir, 'cov', digest(id));
      const args = [
        '-t',
        pattern([t]),
        '--coverage.enabled',
        '--coverage.provider=v8',
        '--coverage.reporter=json',
        '--coverage.reportsDirectory=' + coverageDir,
        '--coverage.reportOnFailure',
        ...t.targets.flatMap((target) => ['--coverage.include', target]),
      ];
      const run = await runVitest([t.file], env, args, 0, ctx);
      const file = path.join(coverageDir, 'coverage-final.json');
      let diagnostic = run.diagnostic;
      if (!diagnostic && (run.tests.length !== 1 || key(run.tests[0]) !== id))
        diagnostic = 'Unexpected coverage test selection';
      if (!diagnostic && run.tests[0].status !== t.status)
        diagnostic = 'Property status changed during coverage for ' + id + '. Replay with a fixed seed.';
      if (!diagnostic && !existsSync(file)) diagnostic = 'Missing coverage for ' + id;
      const data = diagnostic ? {} : JSON.parse(readFileSync(file, 'utf8'));
      const coverage = Object.entries(data).map(([f, d]) => summarize(root, f, d));
      if (!diagnostic && (!coverage.length || t.targets.some((target) => !coverage.some((c) => c.file === target))))
        diagnostic = 'Incomplete coverage for ' + id;
      raw.push(data);
      reports.push({
        schemaVersion,
        runId: ctx.meta.runId,
        key: id,
        property: t.name,
        file: t.file,
        id: t.id,
        status: t.status,
        failure: t.failure ? fastCheckSummary(t.failure) : undefined,
        coverageRunMs: run.ms,
        diagnostic,
        coverage,
        coverageAvailable: !diagnostic,
      });
    }
    assertFresh(root, inputs);
    const files = Object.entries(mergeRaw(raw)).map(([f, d]) => summarize(root, f, d));
    const summary = {
      ...ctx.meta,
      settings,
      inputs,
      runner: 'vitest',
      plainRunMs: plain.ms,
      coverageRunsMs: reports.reduce((sum, p) => sum + p.coverageRunMs, 0),
      properties: reports.map(({ coverage, failure, ...p }) => ({ ...p, report: digest(p.key) + '.json' })),
      files,
      exitCode: reports.some((p) => p.diagnostic) ? 2 : tests.some((t) => t.status === 'failed') ? 1 : 0,
    };
    for (const dest of [dir, out]) {
      for (const report of reports) {
        const f = path.join(dest, 'reports', digest(report.key) + '.json');
        if (!options.out) resolveInside(root, f);
        publish(f, report);
      }
      publish(path.join(dest, 'summary.json'), { ...summary, reports });
    }
    return { ...summary, union: files, properties: reports };
  });
}

function fastCheckSummary(msg: string) {
  const seed = /seed: (-?\d+), path: "([^"]*)"/.exec(msg);
  return {
    counterexample: /Counterexample: (.*)/.exec(msg)?.[1],
    error: /Caused by: (?:Error: )?(.*)/.exec(msg)?.[1] ?? msg.split('\n')[0],
    ...(seed && {
      seed: Number(seed[1]),
      path: seed[2],
      reproduce: `--seed ${seed[1]} (fast-check: { seed: ${seed[1]}, path: "${seed[2]}" })`,
    }),
  };
}

// Istanbul file data -> what the agent needs: absolute counts and what was never reached, with the source line.
function summarize(root: string, file: string, d: any) {
  const src = readFileSync(resolveInside(root, file), 'utf8').split('\n');
  const text = (line: number) => (src[line - 1] ?? '').trim();
  const fns = Object.entries<any>(d.fnMap).map(([id, f]) => ({ line: f.loc.start.line, name: f.name, calls: d.f[id] }));
  const arms = Object.entries<any>(d.branchMap).flatMap(([id, b]) =>
    (d.b[id] as number[]).map((n, arm) => {
      const loc = b.locations?.[arm]?.start?.line ? b.locations[arm] : b.loc;
      return { line: loc.start.line, kind: b.type, arm, hits: n };
    }),
  );
  const lines = new Map<number, number>();
  for (const [id, s] of Object.entries<any>(d.statementMap))
    lines.set(s.start.line, Math.max(lines.get(s.start.line) ?? 0, d.s[id]));
  return {
    file: relative(root, file),
    coveredLines: [...lines].filter(([, n]) => n > 0).map(([l]) => l),
    functions: { covered: fns.filter((f) => f.calls > 0).length, total: fns.length },
    branches: { covered: arms.filter((a) => a.hits > 0).length, total: arms.length },
    lines: { covered: [...lines.values()].filter((n) => n > 0).length, total: lines.size },
    // anonymous arrow functions get names like "(anonymous_5)": the source line says which one it is
    uncoveredFunctions: fns
      .filter((f) => f.calls === 0)
      .map((f) => ({ line: f.line, name: f.name, text: text(f.line) })),
    uncoveredBranches: arms
      .filter((a) => a.hits === 0)
      .map((a) => ({ line: a.line, kind: a.kind, arm: a.arm, text: text(a.line) })),
    uncoveredLines: [...lines]
      .filter(([, n]) => n === 0)
      .map(([l]) => l)
      .sort((a, b) => a - b),
  };
}

function mergeRaw(list: any[]) {
  const acc: Record<string, any> = {};
  for (const cov of list)
    for (const [file, d] of Object.entries<any>(cov)) {
      if (!acc[file]) {
        acc[file] = structuredClone(d);
        continue;
      }
      const a = acc[file];
      for (const id in d.s) a.s[id] = Math.max(a.s[id], d.s[id]);
      for (const id in d.f) a.f[id] = Math.max(a.f[id], d.f[id]);
      for (const id in d.b) a.b[id] = a.b[id].map((n: number, i: number) => Math.max(n, d.b[id][i]));
    }
  return acc;
}
