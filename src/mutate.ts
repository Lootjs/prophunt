import path from 'node:path';
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classify, score, scoreText } from './outcomes.ts';
import { localEvidence, review, type Coverage } from './analysis.ts';
import { defaults, generate, type Operator } from './operators.ts';
import { key, pattern, relative, runVitest, type Run } from './vitest-run.ts';
import {
  assertFresh,
  checkRun,
  digest,
  execute,
  fingerprints,
  publish,
  resolveInside,
  seedEnv,
  startRun,
  type Options,
} from './runs.ts';

export type MutationOptions = Options & {
  target: string;
  only?: number[];
  operators?: string[];
  rules?: Operator[];
  coverage?: Coverage;
};
const worker = fileURLToPath(
  new URL(import.meta.url.endsWith('.ts') ? './mutation-worker.ts' : './mutation-worker.js', import.meta.url),
);
const diagnostics = ({ ms, code, signal, stderr, diagnostic }: Run) => ({ ms, code, signal, stderr, diagnostic });

export async function mutate(options: MutationOptions) {
  const root = realpathSync(options.root);
  const absolute = resolveInside(root, options.target);
  const target = relative(root, absolute);
  if (target.split('/').includes('node_modules')) throw new Error('Cannot mutate dependencies');
  resolveInside(root, '.prophunt/mutate/verdicts.json');
  resolveInside(root, '.prophunt/vitest/summary.json');
  const available = options.rules ?? defaults;
  const operators =
    options.operators?.map((id) => {
      const rule = available.find((r) => r.id === id);
      if (!rule) throw new Error('Unknown mutation operator: ' + id);
      return rule;
    }) ?? available;
  const settings = {
    seeds: options.seeds ?? [11],
    runs: options.runs ?? 200,
    timeoutMs: 60_000,
    operators: operators.map((o) => o.id),
    only: options.only,
  };
  const ctx = startRun('mutate', options, settings);
  return execute(ctx, async () => {
    const { dir, paths } = ctx;
    const original = readFileSync(absolute, 'utf8');
    const env = seedEnv(settings.seeds, settings.runs);
    const base = await runVitest(paths, env, [], settings.timeoutMs, ctx);
    const tests = checkRun(base);
    const guards = tests.filter((t) => t.status === 'passed' && t.targets.includes(target));
    if (!guards.length) throw new Error('No passing property targets ' + target);
    const inputs = fingerprints(root, tests, [target]);
    if (inputs[target] !== digest(original)) throw new Error('Target changed during baseline');
    const files = [...new Set(guards.map((t) => t.file))];
    const results = [];
    const input = path.join(dir, 'mutation.json');
    for (const m of generate(original, operators, options.only)) {
      assertFresh(root, inputs);
      writeFileSync(
        input,
        JSON.stringify({
          target: absolute,
          expected: inputs[target],
          start: m.start,
          end: m.end,
          replacement: m.replacement,
        }),
      );
      let r: Run;
      try {
        r = await runVitest(files, { ...env, PROPHUNT_MUTANT: input }, ['-t', pattern(guards)], settings.timeoutMs, {
          ...ctx,
          bin: worker,
        });
        if (r.ok && !existsSync(input + '.applied')) {
          r = { ...r, ok: false, issue: 'execution error', diagnostic: 'Vitest did not transform the target' };
        }
      } finally {
        rmSync(input, { force: true });
        rmSync(input + '.applied', { force: true });
      }
      results.push({ ...m, ...classify(guards, r), run: diagnostics(r) });
    }
    assertFresh(root, inputs);
    const summary = score(results);
    const evidence = localEvidence(root, options.coverage);
    const reviewed = review(
      root,
      { target, guards: guards.map(key), inputs, results },
      evidence.coverage,
      evidence.verdicts,
    );
    const report = {
      ...ctx.meta,
      settings,
      inputs,
      target,
      baseline: diagnostics(base),
      guards: guards.map(key),
      ...reviewed,
      summary,
      exitCode: summary.excluded ? 1 : 0,
    };
    const filename = target.replace(/[\/.]/g, '_');
    const cell = (s: string) => s.replaceAll('|', '\\|').replaceAll('`', "'");
    const markdown = [
      '# Mutations of ' + target,
      '',
      scoreText(summary),
      '',
      'Guards: ' + report.guards.join(', '),
      '',
      '| Line | Mutation | Code | Status | Caught by | Details |',
      '|---|---|---|---|---|---|',
      ...results
        .map((m) => [
          m.line,
          m.op,
          '`' + cell(m.original) + '`',
          m.status,
          m.caughtBy.join(', '),
          cell(m.diagnostic ?? '').split('\n')[0],
        ])
        .map((cells) => '| ' + cells.join(' | ') + ' |'),
      '',
      'Caught by exactly one property: ' + results.filter((m) => m.caughtBy.length === 1).length,
      '',
    ].join('\n');
    for (const prefix of [path.join(dir, filename), ctx.artifact('mutate/' + filename)]) {
      publish(prefix + '.md', markdown);
      publish(prefix + '.json', report);
    }
    return report;
  });
}
