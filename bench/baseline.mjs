// Run from the project root. Always mutate a disposable copy of the fixture.
import { cpSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
mkdirSync('.prophunt', { recursive: true });
const cwd = mkdtempSync(path.resolve('.prophunt/benchmark-'));
console.log(cwd);
for (const f of ['src', 'package.json', 'vitest.config.ts', 'examples/pricing'])
  cpSync(f === 'src' && process.argv[2] ? path.join(process.argv[2], f) : f, path.join(cwd, f), { recursive: true });
const output = {
  machine: [os.platform(), os.release(), os.arch(), os.cpus()[0].model],
  node: process.version,
  vitest: require('vitest/package.json').version,
  fastCheck: require('fast-check/package.json').version,
  seed: 11,
  runs: 200,
  cases: [],
};
const read = (f) => readFileSync(path.resolve(cwd, f), 'utf8');
const write = (f, s) => writeFileSync(path.resolve(cwd, f), s);
const target = 'examples/pricing/pricing.ts';
const file = 'examples/pricing/pricing.prop.test.ts';
for (const size of [0, 12]) {
  for (let i = 0; i < size; i++) {
    write(target, read(target) + '\nexport const boundary' + i + ' = (n: number) => n < ' + i + ';\n');
    write(
      file,
      read(file) +
        '\nimport { boundary' +
        i +
        ' } from "./pricing.ts";\nprop("P' +
        (8 + i) +
        ' boundary", TARGET, fc.property(fc.constant(' +
        i +
        '), n => !boundary' +
        i +
        '(n)));\n',
    );
  }
  const source = read(target);
  for (const command of ['loop', 'mutate']) {
    const args =
      command === 'loop' ? [file, '--seed', String(output.seed)] : [target, file, '--seeds', String(output.seed)];
    const row = { extra: size, command, ms: [] };
    output.cases.push(row);
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      const r = spawnSync(process.execPath, ['src/bin.ts', command, ...args, '--runs', '200'], {
        cwd,
        encoding: 'utf8',
      });
      if (r.status !== (command === 'loop' ? 1 : 0) || source !== read(target))
        throw new Error(String(r.error ?? r.stderr) + r.stdout);
      row.ms.push(Math.round(performance.now() - start));
      const data = JSON.parse(
        read(
          command === 'loop' ? '.prophunt/vitest/summary.json' : '.prophunt/mutate/examples_pricing_pricing_ts.json',
        ),
      );
      row.starts = 1 + (data.properties ?? data.results).length;
      row.median = [...row.ms].sort((a, b) => a - b)[Math.floor(row.ms.length / 2)];
      write('timings.json', JSON.stringify(output, null, 2));
      console.log(row);
    }
  }
}
