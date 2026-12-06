// One `vitest run` in one process, json reporter, back as a flat list of properties.
// Used by src/seeds.ts, src/narrow-check.ts and src/mutate.ts.
import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export type PropResult = { file: string; name: string; id?: string; status: string; targets: string[]; failure?: string };

/** The vitest CLI of the project in the current directory (not a copy bundled with this package). */
export function vitestBin(): string {
  const require = createRequire(path.join(process.cwd(), 'package.json'));
  try {
    return path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
  } catch {
    throw new Error('vitest is not installed in this project (npm i -D vitest @vitest/coverage-v8)');
  }
}
// vitest 4 has no poolOptions.forks.singleFork any more; one worker and no file parallelism is the equivalent.
export const ONE_PROCESS = ['--maxWorkers=1', '--no-file-parallelism'];

export function runVitest(files: string[], env: Record<string, string | undefined>, extra: string[] = [], timeoutMs = 600_000) {
  const dir = '.prophunt/run';
  mkdirSync(dir, { recursive: true });
  const out = `${dir}/result-${process.pid}.json`;
  rmSync(out, { force: true });
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [vitestBin(), 'run', ...files, ...ONE_PROCESS, '--reporter=json', `--outputFile=${out}`, ...extra],
    { env: { ...process.env, ...env }, encoding: 'utf8', timeout: timeoutMs });
  const ms = Math.round(performance.now() - t0);
  if (r.error || !existsSync(out)) return { ok: false as const, ms, stderr: String(r.error ?? r.stderr), tests: [] as PropResult[] };
  const json = JSON.parse(readFileSync(out, 'utf8'));
  rmSync(out, { force: true });
  const tests: PropResult[] = json.testResults.flatMap((f: any) => f.assertionResults
    .filter((a: any) => a.status !== 'skipped' && a.status !== 'pending')
    .map((a: any) => ({ file: path.relative(process.cwd(), f.name).split(path.sep).join('/'), name: a.fullName, id: a.meta?.id,
      status: a.status, targets: a.meta?.targets ?? [], failure: a.failureMessages?.[0] })));
  return { ok: true as const, ms, stderr: r.stderr, tests };
}

export const key = (t: PropResult) => `${t.file} > ${t.name}`;
export const label = (t: PropResult) => `${path.basename(t.file).replace(/\.prop\.test\.ts$/, '')} ${t.id ?? t.name}`;

/** Files under the given paths (dirs walked), for scripts that read the property sources. */
export function sourceFiles(paths: string[]): string[] {
  return paths.flatMap((p) => statSync(p).isDirectory()
    ? readdirSync(p).flatMap((n) => sourceFiles([path.join(p, n)]))
    : /\.ts$/.test(p) ? [p] : []);
}

export function flag(args: string[], name: string) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; }
export function positional(args: string[], valued: string[]) {
  return args.filter((a, i) => !a.startsWith('-') && !(i > 0 && valued.includes(args[i - 1])));
}

// 13 spread seeds, the same shape as pi-lens PR #5879's seed sample.
export const DEFAULT_SEEDS = [5858, 11, 222, 3333, 44444, 555555, 6666666, 77777777, 123456789, 987654321, 1357911, 12345, 424242];
