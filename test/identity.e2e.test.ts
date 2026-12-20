import { test, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { project } from './project.ts';

test('same basename and full name in two directories never share attribution', () => {
  const { root } = project();
  const read = (name: string) => JSON.parse(readFileSync(path.join(root, '.prophunt', name), 'utf8'));
  function run(command: string, expected: number, ...args: string[]) {
    const r = spawnSync(process.execPath, [path.resolve('src/bin.ts'), command, ...args, 'a/', 'b/', '--runs', '5'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(r.status, r.stderr + r.stdout).toBe(expected);
  }
  run('mutate', 0, 'x.ts', '--seeds', '42');
  const m = read('mutate/x_ts.json');
  expect(m.results.map((r: any) => r.status)).toEqual(['SURVIVED']);
  expect(m.settings.seeds).toEqual([42]);
  run('loop', 1, '--seed', '42');
  const ids = ['a/pricing.prop.test.ts#P1', 'b/pricing.prop.test.ts#P1'];
  expect(
    read('vitest/summary.json')
      .properties.map((p: any) => p.key)
      .sort(),
  ).toEqual(ids);
  run('seeds', 0, '--seeds', '42');
  expect(
    read('seeds.json')
      .rows.map((p: any) => p.key)
      .sort(),
  ).toEqual(ids);
  run('narrow', 0, '--seeds', '42');
  expect(read('narrow-check.json').results[0].turnedRed.map((p: any) => p.key)).toEqual([ids[0]]);
}, 120000);
