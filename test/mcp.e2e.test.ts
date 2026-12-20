// End to end: the MCP server over stdio, called by the SDK client the way an agent host would.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { project } from './project.ts';
import path from 'node:path';
import { cpSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const client = new Client({ name: 'prophunt-test', version: '0' });
beforeAll(() => {
  const { root } = project();
  cpSync('examples/pricing', path.join(root, 'examples/pricing'), { recursive: true });
  return client.connect(
    new StdioClientTransport({
      command: process.execPath,
      cwd: root,
      args: [path.resolve('src/bin.ts'), 'mcp'],
      env: { PROPHUNT_ROOTS: process.cwd() },
    }),
  );
}, 90_000);
afterAll(() => client.close());
const json = (r: any) => JSON.parse(r.content[0].text);
const call = async (check: string, args: Record<string, unknown>) => {
  const reply = await client.callTool({ name: 'prophunt_' + check, arguments: args }, undefined, { timeout: 180000 });
  expect(reply.isError, JSON.stringify(reply.content)).not.toBe(true);
  expect(reply.structuredContent).toEqual(json(reply));
  return json(reply);
};

test('out-of-scope working directories fail before launch', async () => {
  const r = await client.callTool({ name: 'prophunt_loop', arguments: { cwd: path.resolve('..'), paths: ['.'] } });
  expect(r.isError).toBe(true);
  expect(JSON.stringify(r.content)).toMatch(/outside configured/);
});

test.runIf(!process.env.CI || process.env.PROPHUNT_ISOLATION === '1')(
  'simultaneous readers and mutants are isolated',
  async () => {
    const { root } = project();
    const opts = { cwd: root, paths: ['a'], runs: 1, seeds: [11] };
    const [a, b, m] = await Promise.all([
      call('seeds', opts),
      call('seeds', { ...opts, paths: ['b'] }),
      call('mutate', { ...opts, target: 'x.ts' }),
    ]);
    expect(a.rows[0].verdict).toBe('green');
    expect(b.rows[0].verdict).toBe('red on all');
    expect(m.survived).toHaveLength(1);
    expect(new Set([a.runId, b.runId, m.runId]).size).toBe(3);
    for (const run of [a, b]) {
      const stored = JSON.parse(readFileSync(path.join(root, '.prophunt/runs', run.runId, 'seeds.json'), 'utf8'));
      expect(stored).toEqual(run);
    }
  },
  240000,
);

test.runIf(!process.env.CI || process.env.PROPHUNT_PARITY === '1')(
  'CLI and MCP return the same findings for every check',
  async () => {
    const { root } = project();
    const read = (file: string) => JSON.parse(readFileSync(path.join(root, '.prophunt', file), 'utf8'));
    const cli = (command: string, ...args: string[]) =>
      spawnSync(process.execPath, [path.resolve('src/bin.ts'), command, ...args, '--runs', '2'], {
        cwd: root,
        encoding: 'utf8',
      });
    const opts = { cwd: root, runs: 2, paths: ['a', 'b'] };
    for (const [command, file] of [
      ['loop', 'vitest/summary.json'],
      ['seeds', 'seeds.json'],
      ['narrow', 'narrow-check.json'],
      ['mutate', 'mutate/x_ts.json'],
    ]) {
      const m = await call(command, {
        ...opts,
        ...(command === 'loop' ? { seed: 11 } : { seeds: [11] }),
        ...(command === 'mutate' ? { target: 'x.ts' } : {}),
      });
      const r = cli(
        command,
        ...(command === 'mutate' ? ['x.ts'] : []),
        'a',
        'b',
        command === 'loop' ? '--seed' : '--seeds',
        '11',
      );
      expect(r.status, r.stderr).toBe(m.exitCode);
      const c = read(file);
      expect(c.inputs).toEqual(m.inputs);
      if (command === 'loop') {
        expect(c.files).toEqual(m.union);
        expect(c.reports.map((p: any) => [p.key, p.status, p.coverage])).toEqual(
          m.properties.map((p: any) => [p.key, p.status, p.coverage]),
        );
      } else if (command === 'mutate') {
        expect(c.summary).toEqual(m.summary);
        expect(c.results.map((p: any) => p.analysis)).toEqual(m.results.map((p: any) => p.analysis));
      } else expect(c.rows ?? c.results).toEqual(m.rows ?? m.results);
    }
    const none = await call('narrow', { ...opts, paths: ['b'] });
    expect(none.results).toEqual([]);
    expect(cli('narrow', 'b').status).toBe(0);
    expect(read('narrow-check.json').results).toEqual([]);
    expect(cli('loop', 'missing').status).toBe(2);
    const failure = await client.callTool({ name: 'prophunt_loop', arguments: { ...opts, paths: ['missing'] } });
    expect(failure.isError).toBe(true);
  },
  600000,
);

test('lists the tools', async () => {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual([
    'prophunt_bootstrap',
    'prophunt_loop',
    'prophunt_mutate',
    'prophunt_narrow',
    'prophunt_seeds',
  ]);
});

test('prophunt_bootstrap returns the workflow', async () => {
  const r: any = await client.callTool({ name: 'prophunt_bootstrap', arguments: {} });
  expect(r.content[0].text).toMatch(/^# BOOTSTRAP/);
});

test('prophunt_seeds reports the planted bugs as red on all seeds', async () => {
  const r = json(
    await client.callTool({ name: 'prophunt_seeds', arguments: { paths: ['examples/pricing'], seeds: [1, 2] } }),
  );
  const red = r.rows
    .filter((x: any) => x.verdict === 'red on all')
    .map((x: any) => x.property)
    .sort();
  expect(red).toEqual(['examples/pricing/pricing P3', 'examples/pricing/pricing P4', 'examples/pricing/pricing P6']);
}, 120_000);

test('prophunt_loop returns per-property gaps', async () => {
  const r = json(
    await client.callTool({ name: 'prophunt_loop', arguments: { paths: ['examples/pricing'], grep: 'P1' } }),
  );
  expect(r.properties).toHaveLength(1);
  expect(r.union[0].file).toBe('examples/pricing/pricing.ts');
}, 120_000);

test('a bad path comes back as a tool error, not a crash', async () => {
  const r: any = await client.callTool({
    name: 'prophunt_mutate',
    arguments: { target: 'nope.ts', paths: ['examples/pricing'] },
  });
  expect(r.isError).toBe(true);
}, 120_000);
