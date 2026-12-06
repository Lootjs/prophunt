// End to end: the MCP server over stdio, called by the SDK client the way an agent host would.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'prophunt-test', version: '0' });
beforeAll(() => client.connect(new StdioClientTransport({ command: process.execPath, args: ['src/bin.ts', 'mcp'] })), 30_000);
afterAll(() => client.close());
const json = (r: any) => JSON.parse(r.content[0].text);

test('lists the tools', async () => {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(['prophunt_bootstrap', 'prophunt_loop', 'prophunt_mutate', 'prophunt_narrow', 'prophunt_seeds']);
});

test('prophunt_bootstrap returns the workflow', async () => {
  const r: any = await client.callTool({ name: 'prophunt_bootstrap', arguments: {} });
  expect(r.content[0].text).toMatch(/^# BOOTSTRAP/);
});

test('prophunt_seeds reports the planted bugs as red on all seeds', async () => {
  const r = json(await client.callTool({ name: 'prophunt_seeds', arguments: { paths: ['examples/pricing'], seeds: [1, 2] } }));
  const red = r.rows.filter((x: any) => x.verdict === 'red on all').map((x: any) => x.property).sort();
  expect(red).toEqual(['pricing P3', 'pricing P4', 'pricing P6']);
}, 120_000);

test('prophunt_loop returns per-property gaps', async () => {
  const r = json(await client.callTool({ name: 'prophunt_loop', arguments: { paths: ['examples/pricing'], grep: 'P1' } }));
  expect(r.properties).toHaveLength(1);
  expect(r.union[0].file).toBe('examples/pricing/pricing.ts');
}, 120_000);

test('a bad path comes back as a tool error, not a crash', async () => {
  const r: any = await client.callTool({ name: 'prophunt_mutate', arguments: { target: 'nope.ts', paths: ['examples/pricing'] } });
  expect(r.isError).toBe(true);
}, 120_000);
