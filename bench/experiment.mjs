// Run inside a disposable copy made by baseline.mjs, with one workload per process.
import { createVitest } from 'vitest/node';
import path from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';
import { generate } from '../src/operators.ts';

const target = path.resolve('examples/pricing/pricing.ts');
const file = 'examples/pricing/pricing.prop.test.ts';
const source = readFileSync(target, 'utf8');
const coverage = process.argv[2] === 'coverage';
process.env.PROPHUNT_RUNS = '200';
process.env.PROPHUNT_SEED = '11';
if (!coverage) process.env.PROPHUNT_SEEDS = '11';
let edit;
const transforms = [];
const results = [];
const tests = [];
const plugin = {
  name: 'trial',
  enforce: 'pre',
  transform(code, id) {
    if (!edit || path.resolve(id) !== target) return;
    transforms.push(edit.start);
    return { code: source.slice(0, edit.start) + edit.replacement + source.slice(edit.end), map: null };
  },
};
const options = {
  watch: false,
  maxWorkers: 1,
  fileParallelism: false,
  fsModuleCache: false,
  reporters: [
    {
      onTestCaseResult(t) {
        tests.push([t.name.split(' ')[0], t.result().state]);
      },
    },
  ],
};
if (coverage) {
  writeFileSync('trial.json', '[]');
  options.setupFiles = ['./trial-setup.ts'];
}
const ctx = await createVitest('test', options, { plugins: [plugin] });
try {
  await ctx.start([file]);
  const baseline = tests.splice(0);
  if (!coverage) {
    const specs = await ctx.globTestSpecifications([file]);
    const guards = baseline.filter(([, s]) => s === 'passed').map(([id]) => id);
    ctx.setGlobalTestNamePattern(new RegExp('^(' + guards.join('|') + ') '));
    for (edit of generate(source)) {
      ctx.invalidateFile(target.replaceAll('\\', '/'));
      await ctx.rerunTestSpecifications(specs);
      if (!tests.length || transforms.at(-1) !== edit.start) throw new Error('Missing tests or transform: ' + edit.op);
      results.push({ line: edit.line, op: edit.op, tests: tests.splice(0) });
    }
  }
  writeFileSync(
    'experiment.json',
    JSON.stringify({
      baseline,
      results,
      transforms,
      coverage: coverage ? JSON.parse(readFileSync('trial.json', 'utf8')) : null,
    }),
  );
} finally {
  await ctx.close();
}
process.exitCode = 0;
