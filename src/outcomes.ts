import { key, type PropResult, type Run, type Issue } from './vitest-run.ts';

export type Status = Issue | 'incomplete' | 'killed' | 'SURVIVED';

export function classify(guards: PropResult[], run: Run) {
  const result = (status: Status, diagnostic?: string, failed: PropResult[] = []) => ({
    status,
    diagnostic,
    killers: failed.map((t) => t.name),
    caughtBy: failed.map(key),
    failures: failed.map((t) => ({ key: key(t), message: t.failure })),
  });
  if (!run.ok) return result(run.issue ?? 'execution error', run.diagnostic ?? run.stderr);
  const selected = new Set(guards.map(key));
  const observed = run.tests.filter((t) => selected.has(key(t)));
  const timedOut = observed.find(
    (t) => t.status === 'failed' && /(?:test|hook) timed out in \d+ms/i.test(t.failure ?? ''),
  );
  if (timedOut) return result('timeout', timedOut.failure);
  if (new Set(observed.map(key)).size !== observed.length) return result('execution error', 'Duplicate guard identity');
  const failures = observed.filter((t) => t.status === 'failed');
  if (failures.length) return result('killed', undefined, failures);
  if (!selected.size || observed.length !== selected.size || observed.some((t) => t.status !== 'passed')) {
    return result('incomplete', 'Expected ' + selected.size + ' guards, saw ' + observed.length);
  }
  return result('SURVIVED');
}

export function readStatus(status: string): Status {
  switch (status) {
    case 'killed':
    case 'SURVIVED':
    case 'timeout':
    case 'invalid mutant':
    case 'incomplete':
      return status;
    case 'killed (no test ran)':
      return 'incomplete';
    default:
      return 'execution error';
  }
}

export function score(rows: { status: string }[]) {
  const counts = { killed: 0, SURVIVED: 0, timeout: 0, 'invalid mutant': 0, 'execution error': 0, incomplete: 0 };
  for (const row of rows) counts[readStatus(row.status)]++;
  const { killed, SURVIVED: survived } = counts;
  const evaluated = killed + survived;
  return {
    countByStatus: counts,
    killed,
    survived,
    evaluated,
    total: rows.length,
    excluded: rows.length - evaluated,
    score: evaluated ? killed / evaluated : null,
  };
}

export function scoreText(summary: ReturnType<typeof score>) {
  const { killed, survived, evaluated, total, excluded, countByStatus } = summary;
  const ratio = evaluated ? killed + '/' + evaluated : 'unavailable';
  const reasons = Object.entries(countByStatus)
    .filter(([k, n]) => n && k !== 'killed' && k !== 'SURVIVED')
    .map(([k, n]) => n + ' ' + k);
  return (
    ratio +
    ' killed, ' +
    survived +
    ' survived, ' +
    excluded +
    ' of ' +
    total +
    ' excluded' +
    (excluded ? ' (' + reasons.join(', ') + ')' : '')
  );
}
