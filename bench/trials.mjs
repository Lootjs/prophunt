import { cpSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const cwd = mkdtempSync(path.resolve('.prophunt/trial-'));
console.log(cwd);
for (const file of ['src', 'package.json', 'vitest.config.ts', 'examples/pricing'])
  cpSync(file, path.join(cwd, file), { recursive: true });
cpSync('bench/trial-setup.ts', path.join(cwd, 'trial-setup.ts'));
const rows = [];
for (const extra of [0, 12]) {
  if (extra)
    for (let i = 0; i < extra; i++) {
      writeFileSync(
        path.join(cwd, 'examples/pricing/pricing.ts'),
        '\nexport const boundary' + i + ' = (n: number) => n < ' + i + ';\n',
        { flag: 'a' },
      );
      writeFileSync(
        path.join(cwd, 'examples/pricing/pricing.prop.test.ts'),
        '\nimport { boundary' +
          i +
          ' } from "./pricing.ts";\nprop("P' +
          (8 + i) +
          ' boundary", TARGET, fc.property(fc.constant(' +
          i +
          '), n => !boundary' +
          i +
          '(n)));\n',
        { flag: 'a' },
      );
    }
  for (const mode of ['coverage', 'reuse']) {
    const ms = [];
    for (let i = 0; i < Number(process.argv[2] ?? 5); i++) {
      const t = performance.now();
      const r = spawnSync(process.execPath, [path.resolve('bench/experiment.mjs'), mode], {
        cwd,
        encoding: 'utf8',
        timeout: 90000,
      });
      if (r.status !== 0) throw new Error(r.error ?? r.stderr + r.stdout);
      ms.push(Math.round(performance.now() - t));
      const report = JSON.parse(readFileSync(path.join(cwd, 'experiment.json'), 'utf8'));
      writeFileSync(path.join(cwd, extra + '-' + mode + '-' + i + '.json'), JSON.stringify(report));
      console.log(
        extra,
        mode,
        ms,
        report.baseline.length,
        report.transforms.length,
        report.coverage?.map((p) => p.data.length),
      );
    }
    rows.push({ extra, mode, ms, median: [...ms].sort((a, b) => a - b)[Math.floor(ms.length / 2)] });
    writeFileSync(path.join(cwd, 'timings.json'), JSON.stringify(rows, null, 2));
  }
}
