import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { key, relative, type PropResult, type Run } from './vitest-run.ts';

export const schemaVersion = 1;
export const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
export function readReport(file: string) {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  if (data.schemaVersion !== undefined && data.schemaVersion !== schemaVersion)
    throw new Error('Unsupported schemaVersion ' + data.schemaVersion + ' in ' + file);
  return data;
}
export function inside(root: string, target: string) {
  const rel = path.relative(root, target);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
export function resolveInside(root: string, name: string) {
  if (!name || name.startsWith('-')) throw new Error('Expected a project path: ' + name);
  const dest = path.resolve(root, name);
  if (!inside(root, dest)) throw new Error('Path outside project: ' + name);
  let current = root;
  for (const part of path.relative(root, dest).split(path.sep)) {
    current = path.join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink() && !inside(root, realpathSync(current)))
      throw new Error('Link outside project: ' + name);
  }
  return dest;
}
export function publish(file: string, data: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + randomUUID() + '.tmp';
  writeFileSync(tmp, typeof data === 'string' ? data : JSON.stringify(data, null, 2), { flag: 'wx' });
  renameSync(tmp, file);
}

export type Options = {
  root: string;
  paths: string[];
  runs?: number;
  seeds?: number[];
  signal?: AbortSignal;
};
export function startRun(command: string, options: Options, settings: object) {
  const root = realpathSync(options.root);
  const paths = options.paths.map((p) => {
    const resolved = resolveInside(root, p);
    if (!existsSync(resolved)) throw new Error('Missing project path: ' + p);
    const name = relative(root, resolved) || '.';
    if (name.startsWith('-')) throw new Error('Invalid path: ' + name);
    return name;
  });
  if (!paths.length) throw new Error('Supply property files or directories');
  if (command === 'loop') resolveInside(root, '.prophunt/vitest/reports');
  const runId = randomUUID();
  const dir = resolveInside(root, '.prophunt/runs/' + runId);
  mkdirSync(dir, { recursive: true });
  const require = createRequire(path.join(root, 'package.json'));
  function version(pkg: string) {
    try {
      return require(pkg + '/package.json').version as string;
    } catch {
      return undefined;
    }
  }
  const meta = {
    schemaVersion,
    runId,
    command,
    paths,
    settings,
    versions: { node: process.version, vitest: version('vitest'), fastCheck: version('fast-check') },
  };
  const manifest = (state: string, details: object = {}) =>
    publish(path.join(dir, 'manifest.json'), { ...meta, state, ...details });
  manifest('running');
  const artifact = (name: string) => resolveInside(root, '.prophunt/' + name);
  return { root, paths, dir, meta, manifest, artifact, signal: options.signal };
}
export type Context = ReturnType<typeof startRun>;
export function checkRun(r: Run) {
  if (!r.ok) throw new Error(r.diagnostic || r.stderr || 'Vitest run failed');
  if (!r.tests.length) throw new Error('No matching tests ran');
  if (new Set(r.tests.map(key)).size !== r.tests.length) throw new Error('Duplicate property identity');
  return r.tests;
}
export function fingerprints(root: string, tests: PropResult[], extra: string[] = []) {
  const files = new Set([...extra, ...tests.flatMap((t) => [t.file, ...t.targets])]);
  return Object.fromEntries([...files].sort().map((f) => [f, digest(readFileSync(resolveInside(root, f)))]));
}
export function assertFresh(root: string, inputs: Record<string, string>) {
  for (const [f, value] of Object.entries(inputs)) {
    if (digest(readFileSync(resolveInside(root, f))) !== value) throw new Error('Input changed during run: ' + f);
  }
}
export async function execute<T extends { exitCode: number; inputs: Record<string, string>; guards?: string[] }>(
  ctx: Context,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    const result = await fn();
    ctx.manifest(result.exitCode === 2 ? 'failed' : 'completed', {
      inputs: result.inputs,
      guards: result.guards,
      exitCode: result.exitCode,
    });
    return result;
  } catch (error) {
    ctx.manifest(ctx.signal?.aborted ? 'interrupted' : 'failed', { diagnostic: String(error) });
    throw error;
  }
}
export function seedEnv(seeds: number[], runs?: number) {
  return {
    PROPHUNT_SEEDS: seeds.join(','),
    PROPHUNT_SEED: undefined,
    PROPHUNT_RUNS: runs?.toString(),
    PROPHUNT_WIDEN: undefined,
  };
}
