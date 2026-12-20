import { test, expect } from 'vitest';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, symlinkSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { project } from './project.ts';
import { mutate } from '../src/mutate.ts';
import { resolveInside } from '../src/runs.ts';
import { workflow } from '../src/workflow.ts';

const enabled = !process.env.CI || process.env.PROPHUNT_ISOLATION === '1';
test.runIf(enabled)('rejects linked output and files outside root', () => {
  const { root } = project();
  const outside = mkdtempSync(path.resolve('.prophunt/outside-'));
  symlinkSync(outside, path.join(root, '.prophunt'), 'junction');
  expect(() => resolveInside(root, '.prophunt/a')).toThrow(/outside/);
  expect(() => resolveInside(root, '../other.ts')).toThrow(/outside/);
});

function slowProject() {
  const { root, write } = project();
  const source = readFileSync(path.join(root, 'x.ts'), 'utf8');
  const marker = path.join(root, 'started');
  write(
    'a/pricing.prop.test.ts',
    `import {prop} from 'prophunt';
    import {writeFileSync,readFileSync} from 'node:fs';
    import {positive} from '../x.ts';
    import fc from 'fast-check';
    prop('P1 x',['x.ts'],fc.asyncProperty(fc.constant(0),async n=>{
      if(positive(n)) {
        writeFileSync('started',readFileSync('x.ts'));
        await new Promise(resolve=>setTimeout(resolve,900));
      }
      return true;
    }));`,
  );
  return {
    root,
    source,
    write,
    async started() {
      for (let i = 0; i < 4000 && !existsSync(marker); i++) await delay(25);
      expect(readFileSync(marker, 'utf8')).toBe(source);
    },
  };
}

test.runIf(enabled).each(['finish', 'cancel', 'edit', 'kill'])(
  'mutation preserves target on %s',
  async (action) => {
    const { root, source, started, write } = slowProject();
    const read = () => readFileSync(path.join(root, 'x.ts'), 'utf8');
    if (action === 'kill') {
      const child = spawn(process.execPath, [path.resolve('src/bin.ts'), 'mutate', 'x.ts', 'a', '--runs', '1'], {
        cwd: root,
        stdio: 'ignore',
      });
      const exit = once(child, 'exit');
      await started();
      child.kill('SIGKILL');
      await exit;
      await delay(1200);
    } else {
      const controller = new AbortController();
      const before = {
        argv: [...process.argv],
        cwd: process.cwd(),
        env: { ...process.env },
        listeners: process.listeners('SIGINT'),
      };
      const pending = mutate({ root, target: 'x.ts', paths: ['a'], runs: 1, signal: controller.signal });
      await started();
      if (action === 'cancel') {
        controller.abort();
        await expect(pending).rejects.toThrow();
      } else if (action === 'edit') {
        write('x.ts', '// edit\n' + source);
        await expect(pending).rejects.toThrow(/Input changed/);
      } else expect((await pending).results[0].status).toBe('SURVIVED');
      expect({
        argv: [...process.argv],
        cwd: process.cwd(),
        env: { ...process.env },
        listeners: process.listeners('SIGINT'),
      }).toEqual(before);
    }
    expect(read()).toBe(action === 'edit' ? '// edit\n' + source : source);
  },
  120000,
);

test('budget distinguishes skipped, failed and interrupted checks', async () => {
  const { root } = project();
  const opts = { root, profile: 'quick' as const, paths: ['a'] };
  expect((await workflow({ ...opts, budgetMs: 0 })).remaining).toEqual(['loop', 'seeds']);
  expect((await workflow({ ...opts, budgetMs: 100 })).steps.map((x) => x.state)).toEqual(['interrupted', 'skipped']);
  const deep = await workflow({ ...opts, profile: 'deep', target: 'missing.ts', runs: 2, seeds: [11] });
  expect(deep.steps.map((s) => s.state)).toEqual(['completed', 'failed', 'completed', 'completed']);
  expect(deep.remaining).toEqual(['mutate']);
}, 180000);
