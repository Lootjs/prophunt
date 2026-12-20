// Separate V8 windows in the same Vitest worker, including failures.
import { beforeAll, beforeEach, afterEach } from 'vitest';
import { writeFileSync } from 'node:fs';
import { startCoverage, captureBaseline, resetCoverage, takeCoverage } from './src/coverage.ts';

const reports: unknown[] = [];
await startCoverage();
beforeAll(captureBaseline);
beforeEach(resetCoverage);
afterEach(async ({ task }) => {
  const data = await takeCoverage((f) => f.endsWith('pricing.ts'));
  reports.push({ id: task.name.split(' ')[0], data });
  writeFileSync('trial.json', JSON.stringify(reports));
});
