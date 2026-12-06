// prophunt mcp: an MCP server over stdio. Each tool runs the matching CLI command in the project directory
// and returns its JSON report, so an agent does not have to parse console output.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const ext = import.meta.url.endsWith('.ts') ? '.ts' : '.js';
const bin = fileURLToPath(new URL(`./bin${ext}`, import.meta.url));
const bootstrap = fileURLToPath(new URL('../BOOTSTRAP.md', import.meta.url));
const version = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version;

type Run = { code: number; stdout: string; stderr: string };
function cli(cwd: string, args: string[]): Promise<Run> {
  return new Promise((resolve) => {
    execFile(process.execPath, [bin, ...args], { cwd, maxBuffer: 64 * 1024 * 1024, env: process.env }, (err, stdout, stderr) =>
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }));
  });
}
const readJson = (file: string) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined);
const tail = (s: string, n = 40) => s.trim().split('\n').slice(-n).join('\n');
const text = (value: unknown) => ({ content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
const failed = (r: Run) => ({ ...text(`prophunt exited with ${r.code} and wrote no report.\n\nstderr:\n${tail(r.stderr)}\n\nstdout:\n${tail(r.stdout)}`), isError: true });

const common = {
  paths: z.array(z.string()).min(1).describe('Property files or directories, relative to the project root'),
  cwd: z.string().optional().describe('Project root (default: the directory the server was started in)'),
  runs: z.number().int().positive().optional().describe('fast-check numRuns per property'),
};
const seedList = z.array(z.number().int()).optional().describe('Seeds (default: 13 spread seeds)');

const server = new McpServer({ name: 'prophunt', version });

server.registerTool('prophunt_bootstrap', {
  description: 'The prophunt workflow for finding bugs with property-based tests. Read it before the other tools.',
}, async () => text(readFileSync(bootstrap, 'utf8')));

server.registerTool('prophunt_loop', {
  description: 'Run each property with coverage limited to its targets. Returns, per property and as a union, the functions, branches and lines of the targets it never reached, with source lines; plus failures with counterexamples.',
  inputSchema: { ...common, grep: z.string().optional().describe('Only properties whose name matches (vitest -t)'), seed: z.number().int().optional() },
}, async ({ paths, cwd, runs, grep, seed }) => {
  const root = path.resolve(cwd ?? '.');
  const out = '.prophunt/vitest';
  const r = await cli(root, ['loop', ...paths, '--out', out, ...(runs ? ['--runs', String(runs)] : []), ...(seed !== undefined ? ['--seed', String(seed)] : []), ...(grep ? ['-t', grep] : [])]);
  const summary = readJson(path.join(root, out, 'summary.json'));
  if (!summary) return failed(r);
  const dir = path.join(root, out, 'reports');
  const properties = readdirSync(dir).map((f) => readJson(path.join(dir, f)));
  return text({ exitCode: r.code, union: summary.files, properties });
});

server.registerTool('prophunt_mutate', {
  description: 'Plant small mutations in the target file one at a time and run the properties that pass on the original. Returns every mutant with status (killed / SURVIVED) and the property ids that caught it. The target file is rewritten in place and restored at the end.',
  inputSchema: { ...common, target: z.string().describe('The source file to mutate, relative to the project root'), only: z.array(z.number().int()).optional().describe('Only these line numbers'), seeds: seedList },
}, async ({ paths, cwd, runs, target, only, seeds }) => {
  const root = path.resolve(cwd ?? '.');
  const r = await cli(root, ['mutate', target, ...paths, ...(runs ? ['--runs', String(runs)] : []), ...(only ? ['--only', only.join(',')] : []), ...(seeds ? ['--seeds', seeds.join(',')] : [])]);
  const normalized = path.relative(root, path.resolve(root, target)).split(path.sep).join('/');
  const report = readJson(path.join(root, '.prophunt/mutate', `${normalized.replace(/[\/.]/g, '_')}.json`));
  if (!report || r.code === 2) return failed(r);
  const survived = report.results.filter((m: any) => m.status === 'SURVIVED');
  return text({ target: report.target, guards: report.guards, killed: report.results.length - survived.length, total: report.results.length, survived, results: report.results });
});

server.registerTool('prophunt_seeds', {
  description: 'Run every property on many seeds in one vitest process. Verdict per property: green on all, red on all, or SEED-DEPENDENT (needs a plant in the generator).',
  inputSchema: { ...common, seeds: seedList, x10: z.boolean().optional().describe('1000 runs per seed') },
}, async ({ paths, cwd, runs, seeds, x10 }) => {
  const root = path.resolve(cwd ?? '.');
  const r = await cli(root, ['seeds', ...paths, ...(seeds ? ['--seeds', seeds.join(',')] : []), ...(runs ? ['--runs', String(runs)] : []), ...(x10 ? ['--x10'] : [])]);
  const report = readJson(path.join(root, '.prophunt/seeds.json'));
  return report && r.code !== 2 ? text({ exitCode: r.code, ...report }) : failed(r);
});

server.registerTool('prophunt_narrow', {
  description: 'Widen each narrow(id, narrowed, wide) one by one. NEEDED: widening turns a property red (with the counterexample). NO EVIDENCE: nothing changed, remove it or argue why it stays.',
  inputSchema: { ...common, seeds: seedList },
}, async ({ paths, cwd, runs, seeds }) => {
  const root = path.resolve(cwd ?? '.');
  const r = await cli(root, ['narrow', ...paths, ...(seeds ? ['--seeds', seeds.join(',')] : []), ...(runs ? ['--runs', String(runs)] : [])]);
  if (/no narrow\(\.\.\.\) in these files/.test(r.stdout)) return text({ results: [], note: 'no narrow(...) in these files' });
  const report = readJson(path.join(root, '.prophunt/narrow-check.json'));
  return report && r.code !== 2 ? text({ exitCode: r.code, ...report }) : failed(r);
});

await server.connect(new StdioServerTransport());
