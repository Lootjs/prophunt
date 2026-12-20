import path from 'node:path';
import { loop } from './vitest-loop.ts';
import { mutate } from './mutate.ts';
import { seedsCheck } from './seeds.ts';
import { narrowCheck } from './narrow-check.ts';
import { publish, startRun, type Options } from './runs.ts';
import type { Coverage } from './analysis.ts';

type Profile = 'quick' | 'deep';
type Step = 'loop' | 'mutate' | 'seeds' | 'narrow';
type State = 'completed' | 'failed' | 'interrupted' | 'skipped';
type Entry = { step: Step; state: State; runId?: string; exitCode?: number; diagnostic?: string };
type WorkflowOptions = Options & { profile: Profile; target?: string; budgetMs?: number };

export async function workflow(options: WorkflowOptions) {
  const { profile, target, budgetMs } = options;
  if (profile === 'deep' && !target) throw new Error('Deep checks require --target');
  if (budgetMs !== undefined && (!Number.isInteger(budgetMs) || budgetMs < 0 || budgetMs > 2147483647))
    throw new Error('Invalid --budget-ms');
  const ctx = startRun('workflow', options, { profile, target, budgetMs });
  const deadline = new AbortController();
  const timer = budgetMs === undefined ? undefined : setTimeout(() => deadline.abort(), budgetMs);
  const signal = options.signal ? AbortSignal.any([deadline.signal, options.signal]) : deadline.signal;
  const selected: Step[] = profile === 'deep' ? ['loop', 'mutate', 'seeds', 'narrow'] : ['loop', 'seeds'];
  const steps: Entry[] = selected.map((step) => ({ step, state: 'skipped' }));
  const findings: string[] = [];
  let coverage: Coverage = {};
  const common = { ...options, signal };
  const started = performance.now();
  try {
    for (const item of steps) {
      if (signal.aborted || (budgetMs !== undefined && performance.now() - started >= budgetMs)) break;
      try {
        let result;
        switch (item.step) {
          case 'loop':
            result = await loop({ ...common, seed: options.seeds?.[0] ?? 11 });
            coverage = { inputs: result.inputs, reports: result.properties };
            for (const p of result.properties) {
              if (p.status === 'failed') findings.push('Triage ' + p.key + ' against its spec');
              if (p.diagnostic) findings.push(p.diagnostic);
            }
            break;
          case 'mutate':
            result = await mutate({ ...common, target: target!, coverage });
            for (const m of result.results)
              if (m.analysis && m.verdict?.verdict !== 'equivalent')
                findings.push(target + ':' + m.line + ' ' + m.analysis.suggestion);
            if (result.summary.excluded) findings.push('Review ' + result.summary.excluded + ' excluded mutations');
            break;
          case 'seeds':
            result = await seedsCheck({
              ...common,
              seeds: options.seeds ?? (profile === 'quick' ? [11, 222, 3333] : undefined),
            });
            for (const row of result.rows)
              if (row.verdict === 'SEED-DEPENDENT' || row.verdict === 'TIMEOUT')
                findings.push(row.key + ' ' + row.verdict + ' ' + row.redSeeds.join(','));
            break;
          case 'narrow':
            result = await narrowCheck(common);
            for (const row of result.results)
              if (row.verdict !== 'NEEDED') findings.push('Review ' + row.id + ' ' + row.verdict);
        }
        item.runId = result.runId;
        item.exitCode = result.exitCode;
        // Red properties and surviving mutants are completed checks with findings.
        item.state = result.exitCode === 2 ? 'failed' : 'completed';
      } catch (error) {
        item.state = signal.aborted ? 'interrupted' : 'failed';
        item.diagnostic = signal.aborted ? 'Check cancelled or time budget reached' : String(error);
      }
    }
  } finally {
    clearTimeout(timer);
  }
  const remaining = steps.filter((s) => s.state !== 'completed').map((s) => s.step);
  const exitCode = steps.some((s) => s.state === 'failed') ? 2 : remaining.length || findings.length ? 1 : 0;
  const report = { ...ctx.meta, profile, steps, remaining, findings, exitCode };
  publish(path.join(ctx.dir, 'workflow.json'), report);
  publish(ctx.artifact('workflow.json'), report);
  ctx.manifest(exitCode === 2 ? 'failed' : remaining.length ? 'interrupted' : 'completed', { steps });
  return report;
}
