import { test, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// A deterministic Vitest protocol fixture. Each child still receives a fresh output path and
// the real worker must apply exactly one edit. No generated test suite or network access is needed.
const fake = `
import {writeFileSync} from 'node:fs';
import path from 'node:path';
export function parseCLI(){return {filter:[],options:{}}}
export async function startVitest(mode,files,opts,config){
  const code = config.plugins[0].transform(Array(12).fill("const a = true;").join("\\n"),path.resolve("x.ts")).code;
  const line = code.split("\\n").findIndex(l=>l.includes("false"))+1;
  report(line);
  return {close(){}};
}
function report(line) {
  if (process.env.PROPHUNT_SEEDS!=='11'||process.env.PROPHUNT_RUNS!=='200') throw Error('unexpected settings');
  const status=line>0 && line<=8?'failed':'passed';
  const out=process.argv.find(a=>a.startsWith('--outputFile=')).slice(13);
  const assertion={fullName:"P1 check",status,meta:{id:"P1",targets:["x.ts"]},failureMessages:status==='passed'?[]:['counterexample [1]']};
  writeFileSync(out,JSON.stringify({testResults:[{name:path.resolve("a.ts"),assertionResults:line===12?[]:[assertion]}]}));
  process.exitCode=status==='failed'?1:0;
}
if(!process.env.PROPHUNT_MUTANT)report(0);
`;

test('8 / 3 / 1 is identical in the CLI, Markdown, JSON, MCP and HTML', async () => {
  mkdirSync('.prophunt', { recursive: true });
  const root = mkdtempSync(path.resolve('.prophunt/score-'));
  const write = (file: string, contents: string) => writeFileSync(path.join(root, file), contents);
  const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
  mkdirSync(path.join(root, 'node_modules/vitest'), { recursive: true });
  write(
    'node_modules/vitest/package.json',
    JSON.stringify({
      name: 'vitest',
      version: '4.1.12',
      exports: { './package.json': './package.json', './node': './vitest.mjs' },
    }),
  );
  write('node_modules/vitest/vitest.mjs', fake);
  write('x.ts', Array(12).fill('const a = true;').join('\n'));
  write('a.ts', '// fixture');
  const bin = path.resolve('src/bin.ts');
  const run = (...args: string[]) => spawnSync(process.execPath, [bin, ...args], { cwd: root, encoding: 'utf8' });
  const r = run('mutate', 'x.ts', 'a.ts');
  const text = '8/11 killed, 3 survived, 1 of 12 excluded (1 incomplete)';
  expect(r.status, r.stderr).toBe(1);
  expect(r.stdout).toContain(text);
  const output = '.prophunt/mutate/x_ts';
  expect(read(output + '.md')).toContain(text);
  const data = JSON.parse(read(output + '.json'));
  expect(data.summary).toMatchObject({ killed: 8, survived: 3, excluded: 1, evaluated: 11, total: 12, score: 8 / 11 });
  const client = new Client({ name: 'score', version: '0' });
  try {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp'], cwd: root }));
    const result = await client.callTool({ name: 'prophunt_mutate', arguments: { paths: ['a.ts'], target: 'x.ts' } });
    expect(result.structuredContent?.summary).toEqual(data.summary);
  } finally {
    await client.close();
  }
  mkdirSync(path.join(root, '.prophunt/vitest'));
  write('.prophunt/vitest/summary.json', '{"properties":[],"files":[]}');
  const html = run('report');
  expect(html.status, html.stderr).toBe(0);
  expect(read('.prophunt/report.html')).toContain(text);
  write(
    output + '.json',
    JSON.stringify({
      target: 'x.ts',
      guards: [],
      results: [{ status: 'killed (no test ran)' }, { status: 'killed (timeout/crash)' }],
    }),
  );
  expect(run('report').stdout).toContain('unavailable killed, 0 survived, 2 of 2 excluded');
}, 60000);
