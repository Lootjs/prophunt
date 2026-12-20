import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loop } from './vitest-loop.ts';
import { mutate } from './mutate.ts';
import { seedsCheck } from './seeds.ts';
import { narrowCheck } from './narrow-check.ts';
import { inside } from './runs.ts';

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const server = new McpServer({ name: 'prophunt', version });
const roots = (process.env.PROPHUNT_ROOTS?.split(path.delimiter) ?? [process.cwd()]).map((p) => realpathSync(p));
const common = {
  paths: z.array(z.string().min(1)).min(1).describe('Property files or directories in the project'),
  cwd: z.string().optional().describe('Project directory within a configured root'),
  runs: z.number().int().positive().optional(),
};
const seedList = z.array(z.number().int()).min(1).optional();
const output = { schemaVersion: z.literal(1), runId: z.string(), exitCode: z.number().int() };
const rows = z.array(z.record(z.string(), z.unknown()));
const text = (text: string) => [{ type: 'text' as const, text }];

async function check(cwd: string | undefined, fn: (root: string) => Promise<Record<string, unknown>>) {
  try {
    const root = realpathSync(cwd ?? '.');
    if (!roots.some((base) => inside(base, root))) throw new Error('Project outside configured MCP roots');
    const result = await fn(root);
    return { content: text(JSON.stringify(result, null, 2)), structuredContent: result };
  } catch (error) {
    return { content: text(error instanceof Error ? error.message : String(error)), isError: true };
  }
}

server.registerTool(
  'prophunt_bootstrap',
  {
    description: 'Read the prophunt workflow before running the checks.',
  },
  async () => ({ content: text(readFileSync(new URL('../BOOTSTRAP.md', import.meta.url), 'utf8')) }),
);

server.registerTool(
  'prophunt_loop',
  {
    description: 'Report coverage gaps and failures on the original code, per property and as a union.',
    inputSchema: { ...common, grep: z.string().optional(), seed: z.number().int().optional() },
    outputSchema: z.looseObject({ ...output, properties: rows, union: rows }),
  },
  ({ cwd, ...args }, { signal }) => check(cwd, (root) => loop({ root, ...args, signal })),
);

server.registerTool(
  'prophunt_mutate',
  {
    description: 'Apply mutations in memory. Return confirmed kills, survivors and excluded attempts with diagnostics.',
    inputSchema: {
      ...common,
      target: z.string().min(1),
      only: z.array(z.number().int().positive()).min(1).optional(),
      seeds: seedList,
      operators: z.array(z.string()).min(1).optional(),
    },
    outputSchema: z.looseObject({
      ...output,
      target: z.string(),
      results: rows,
      survived: rows,
      killed: z.number(),
      total: z.number(),
    }),
  },
  ({ cwd, ...args }, { signal }) =>
    check(cwd, async (root) => {
      const r = await mutate({ root, ...args, signal });
      return {
        ...r,
        killed: r.summary.killed,
        total: r.summary.total,
        survived: r.results.filter((m) => m.status === 'SURVIVED'),
      };
    }),
);

server.registerTool(
  'prophunt_seeds',
  {
    description: 'Check for seed-dependent failures across a sample of seeds.',
    inputSchema: { ...common, seeds: seedList, x10: z.boolean().optional() },
    outputSchema: z.looseObject({ ...output, rows }),
  },
  ({ cwd, x10, ...args }, { signal }) =>
    check(cwd, (root) => seedsCheck({ root, ...args, runs: args.runs ?? (x10 ? 1000 : undefined), signal })),
);

server.registerTool(
  'prophunt_narrow',
  {
    description: 'Widen each narrowing independently. Report previously passing properties that fail.',
    inputSchema: { ...common, seeds: seedList },
    outputSchema: z.looseObject({ ...output, results: rows }),
  },
  ({ cwd, ...args }, { signal }) => check(cwd, (root) => narrowCheck({ root, ...args, signal })),
);

await server.connect(new StdioServerTransport());
