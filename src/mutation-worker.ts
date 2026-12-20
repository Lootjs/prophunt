// This file is a child process. Load the project's own Vitest and config, even when prophunt is installed globally.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(path.resolve('package.json'));
const { startVitest, parseCLI } = await import(pathToFileURL(require.resolve('vitest/node')).href);
const { filter, options } = parseCLI(['vitest', ...process.argv.slice(2)]);
const input = process.env.PROPHUNT_MUTANT!;
const { target, expected, start, end, replacement } = JSON.parse(readFileSync(input, 'utf8'));
const plugin = {
  name: 'prophunt-mutant',
  enforce: 'pre',
  transform(code: string, id: string) {
    if (path.resolve(id.split('?')[0]) !== target) return;
    if (createHash('sha256').update(code).digest('hex') !== expected)
      throw new Error('Mutation source differs from original input: ' + target);
    writeFileSync(input + '.applied', 'yes');
    return { code: code.slice(0, start) + replacement + code.slice(end), map: null };
  },
};
// Transforms depend on the selected edit. Never share them between workers or with normal test runs.
const major = Number(require('vitest/package.json').version.split('.')[0]);
const cache = major >= 5 ? { fsModuleCache: false } : { experimental: { fsModuleCache: false } };
const ctx = await startVitest(
  'test',
  filter,
  { ...options, ...cache, cache: false, watch: false },
  { plugins: [plugin] },
);
await ctx.close();
