import { existsSync } from 'node:fs';
import { assertFresh, readReport, resolveInside } from './runs.ts';

type Inputs = Record<string, string>;
export type Coverage = {
  inputs?: Inputs;
  reports?: Array<{
    key?: string;
    status: string;
    coverageAvailable: boolean;
    coverage: Array<{
      file: string;
      coveredLines: number[];
      uncoveredLines: number[];
      uncoveredBranches: { line: number; kind?: string; arm?: number }[];
    }>;
  }>;
};
type Mutation = { line: number; status: string; operatorId?: string; fingerprint?: string };
type Verdict = {
  target: string;
  operatorId?: string;
  fingerprint?: string;
  line?: number;
  verdict: 'equivalent' | 'hole';
  note?: string;
};
type Evidence = { target: string; guards: string[]; inputs?: Inputs };

export function explain(target: string, guards: string[], coverage: Coverage | undefined, line: number) {
  const finding = (kind: string, properties: string[], suggestion: string) => ({
    kind,
    properties,
    suggestion,
    observedOn: 'original',
    target,
    line,
  });
  const unknown = () => finding('insufficient-evidence', [], 'Collect matching coverage and mutation results.');
  const reports = coverage?.reports;
  if (
    !reports ||
    !guards.length ||
    guards.some(
      (id) =>
        !reports.some(
          (p) =>
            p.key === id &&
            p.status === 'passed' &&
            p.coverageAvailable &&
            p.coverage?.some((c) => c.file === target),
        ),
    )
  )
    return unknown();
  const hit: string[] = [],
    red: string[] = [],
    missing: string[] = [];
  let commonGaps: string[] | undefined;
  for (const p of reports) {
    const c = p.coverage?.find((f) => f.file === target);
    if (!p.key || !p.coverageAvailable || !c) continue;
    if (c.coveredLines?.includes(line)) {
      if (p.status === 'failed') red.push(p.key);
      if (guards.includes(p.key)) {
        hit.push(p.key);
        const gaps = c.uncoveredBranches.filter((b) => b.line === line).map((b) => b.kind + '#' + b.arm);
        commonGaps = commonGaps?.filter((g) => gaps.includes(g)) ?? gaps;
      }
    } else if (guards.includes(p.key) && c.uncoveredLines.includes(line)) missing.push(p.key);
  }
  if (hit.length + missing.length !== guards.length) return unknown();
  if (commonGaps?.length) return finding('branch-gap', hit, 'Generate a case for the uncovered branch.');
  if (hit.length) return finding('weak-oracle', hit, 'Check an independent expected value for this input.');
  if (red.length) return finding('red-only', red, 'Triage the failing property against the specification first.');
  return finding('line-gap', missing, 'Add an input or property that reaches this line.');
}

export function review<T extends Mutation>(
  root: string,
  data: Evidence & { results: T[] },
  coverage?: Coverage,
  verdicts: Verdict[] = [],
) {
  const { target, guards, inputs } = data;
  let fresh = false;
  if (inputs && inputs[target]) {
    try {
      assertFresh(root, inputs);
      fresh = true;
    } catch {
      /* A changed input invalidates stored evidence. */
    }
  }
  const compatible = fresh && inputs && Object.entries(inputs).every(([file, id]) => coverage?.inputs?.[file] === id);
  const decisions = new Map<Mutation, Verdict>();
  const warnings: string[] = [];
  for (const v of verdicts.filter((v) => v.target === target)) {
    const matches = data.results.filter((r) => r.operatorId === v.operatorId && r.fingerprint === v.fingerprint);
    const duplicates = verdicts.filter(
      (x) => x.target === target && x.operatorId === v.operatorId && x.fingerprint === v.fingerprint,
    );
    const reason =
      !v.operatorId || !v.fingerprint
        ? 'unverified legacy'
        : !fresh || !matches.some((m) => m.status === 'SURVIVED')
          ? 'stale'
          : matches.length !== 1 || duplicates.length !== 1
            ? 'ambiguous'
            : undefined;
    if (reason) warnings.push(reason + ' verdict for ' + target + ':' + (v.line ?? '?') + ' — review required');
    else decisions.set(matches[0], v);
  }
  const results = data.results.map((m: T) => ({
    ...m,
    verdict: decisions.get(m),
    analysis: m.status === 'SURVIVED' ? explain(target, guards, compatible ? coverage : undefined, m.line) : undefined,
  }));
  return { results, warnings };
}

export function localEvidence(root: string, selected?: Coverage) {
  const summary = resolveInside(root, '.prophunt/vitest/summary.json');
  const file = resolveInside(root, '.prophunt/mutate/verdicts.json');
  return {
    coverage: selected ?? (existsSync(summary) ? readReport(summary) : undefined),
    verdicts: existsSync(file) ? readReport(file) : [],
  };
}
