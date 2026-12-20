import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, existsSync, mkdirSync, readdirSync, lstatSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export type PropResult = {
  file: string;
  name: string;
  id?: string;
  status: string;
  targets: string[];
  failure?: string;
};
export type Issue = 'timeout' | 'invalid mutant' | 'execution error';
export type Run = {
  ok: boolean;
  issue?: Issue;
  diagnostic?: string;
  ms: number;
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  tests: PropResult[];
};
export type Invocation = { root: string; bin?: string; dir?: string; signal?: AbortSignal };
export const relative = (root: string, file: string) =>
  path.relative(root, path.resolve(root, file)).split(path.sep).join('/');
export const key = (t: PropResult) => t.file + '#' + (t.id ?? t.name);
export const label = (t: PropResult) => t.file.replace(/\.prop\.test\.ts$/, '') + ' ' + (t.id ?? t.name);
export const pattern = (tests: PropResult[]) =>
  '^(' + tests.map((t) => t.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$';

export function vitestBin(root = process.cwd()) {
  const require = createRequire(path.join(root, 'package.json'));
  try {
    return path.join(path.dirname(require.resolve('vitest/package.json')), 'vitest.mjs');
  } catch {
    throw new Error('vitest is not installed in this project (npm i -D vitest @vitest/coverage-v8)');
  }
}
const ONE_PROCESS = ['--maxWorkers=1', '--no-file-parallelism'];

export async function runVitest(
  files: string[],
  env: Record<string, string | undefined>,
  extra: string[] = [],
  timeoutMs = 600_000,
  invocation: Invocation = { root: process.cwd() },
): Promise<Run> {
  const { root, bin, signal } = invocation;
  signal?.throwIfAborted();
  const dir = invocation.dir ?? path.join(root, '.prophunt/run');
  mkdirSync(dir, { recursive: true });
  const out = path.join(dir, 'result-' + randomUUID() + '.json');
  const args = [
    bin ?? vitestBin(root),
    'run',
    ...files,
    ...ONE_PROCESS,
    '--reporter=json',
    '--outputFile=' + out,
    ...extra,
  ];
  const t0 = performance.now();
  const result = await new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    stderr: string;
    error?: string;
    timedOut: boolean;
  }>((resolve) => {
    execFile(
      process.execPath,
      args,
      {
        cwd: root,
        env: { ...process.env, ...env },
        encoding: 'utf8',
        signal,
        timeout: timeoutMs,
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : null) : 0,
          signal: error?.signal ?? null,
          stderr,
          timedOut: !!error?.killed && !signal?.aborted,
          error: error ? (stderr || stdout || error.message).slice(-4000) : undefined,
        });
      },
    );
  });
  const { code, signal: exitSignal, stderr } = result;
  const meta = { ms: Math.round(performance.now() - t0), code, signal: exitSignal, stderr };
  const fail = (diagnostic: string, issue: Issue = 'execution error'): Run => ({
    ...meta,
    ok: false,
    issue,
    diagnostic,
    tests: [],
  });
  try {
    signal?.throwIfAborted();
    if (result.timedOut) return fail('Vitest exceeded ' + timeoutMs + ' ms', 'timeout');
    // A dead worker can leave a syntactically valid, empty JSON report in the parent.
    if (code !== 0 && /FATAL ERROR:|worker exited unexpectedly|worker terminated|unhandled error/i.test(stderr))
      return fail(stderr.slice(-4000));
    if (code === null || code > 1 || !existsSync(out)) return fail(result.error || 'Missing Vitest JSON report');
    const report = JSON.parse(readFileSync(out, 'utf8'));
    const tests: PropResult[] = [];
    for (const f of report.testResults) {
      const file = relative(root, f.name);
      if (f.status === 'failed' && !f.assertionResults.some((a: any) => a.status === 'failed')) {
        const msg = f.message || result.error || 'Suite failed before tests ran';
        return fail(
          msg,
          /transform failed|parse error|syntaxerror|failed to parse|unexpected token/i.test(msg)
            ? 'invalid mutant'
            : 'execution error',
        );
      }
      for (const a of f.assertionResults) {
        if (['skipped', 'pending', 'todo'].includes(a.status)) continue;
        if (!['failed', 'passed'].includes(a.status) || !a.fullName) return fail('Invalid assertion result');
        tests.push({
          file,
          name: a.fullName,
          id: a.meta?.id,
          status: a.status,
          targets: (a.meta?.targets ?? []).map((t: string) => relative(root, t)),
          failure: a.failureMessages?.[0],
        });
      }
    }
    if (code === 1 && !tests.some((t) => t.status === 'failed') && tests.length)
      return fail(result.error || 'Unexplained Vitest failure');
    tests.sort((a, b) => key(a).localeCompare(key(b), 'en', { numeric: true }));
    return { ...meta, ok: true, tests };
  } catch (error) {
    signal?.throwIfAborted();
    return fail('Invalid Vitest JSON report: ' + String(error));
  } finally {
    rmSync(out, { force: true });
  }
}

/** Files under the given paths (dirs walked), for scripts that read the property sources. */
export function sourceFiles(paths: string[]): string[] {
  return paths.flatMap((p) =>
    lstatSync(p).isSymbolicLink()
      ? []
      : lstatSync(p).isDirectory()
        ? readdirSync(p)
            .filter((n) => !['node_modules', '.git', '.prophunt'].includes(n))
            .flatMap((n) => sourceFiles([path.join(p, n)]))
        : /\.ts$/.test(p)
          ? [p]
          : [],
  );
}

// 13 spread seeds, the same shape as pi-lens PR #5879's seed sample.
export const DEFAULT_SEEDS = [
  5858, 11, 222, 3333, 44444, 555555, 6666666, 77777777, 123456789, 987654321, 1357911, 12345, 424242,
];
