import { parseArgs } from 'node:util';
import { loop } from './vitest-loop.ts';
import { seedsCheck } from './seeds.ts';
import { narrowCheck } from './narrow-check.ts';
import { mutate } from './mutate.ts';
import { scoreText } from './outcomes.ts';
import { workflow } from './workflow.ts';

function number(value: string) {
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('Expected integer: ' + value);
  return Number(value);
}

export async function checkCli(command: string, args: string[]) {
  const { values: v, positionals: paths } = parseArgs({
    args: args.flatMap((a, i) =>
      /^-\d/.test(a) && ['--seed', '--seeds'].includes(args[i - 1])
        ? [args[i - 1] + '=' + a]
        : ['--seed', '--seeds'].includes(a) && /^-\d/.test(args[i + 1])
          ? []
          : [a],
    ),
    allowPositionals: true,
    options: {
      runs: { type: 'string' },
      seed: { type: 'string' },
      seeds: { type: 'string' },
      only: { type: 'string' },
      target: { type: 'string' },
      'budget-ms': { type: 'string' },
      grep: { type: 'string', short: 't' },
      out: { type: 'string' },
      operators: { type: 'string' },
      x10: { type: 'boolean' },
    },
  });
  const target = command === 'mutate' ? paths.shift() : undefined;
  const runs = v.runs !== undefined ? number(v.runs) : v.x10 ? 1000 : undefined;
  if (runs !== undefined && runs <= 0) throw new Error('Expected positive --runs');
  const abort = new AbortController();
  const cancel = () => abort.abort();
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  const options = { root: process.cwd(), paths, runs, seeds: v.seeds?.split(',').map(number), signal: abort.signal };
  for (const sig of signals) process.once(sig, cancel);
  try {
    switch (command) {
      case 'quick':
      case 'deep': {
        const r = await workflow({
          ...options,
          profile: command,
          target: v.target,
          budgetMs: v['budget-ms'] === undefined ? undefined : number(v['budget-ms']),
        });
        for (const s of r.steps) console.log(s.step, s.state, s.runId ?? '', s.diagnostic ?? '');
        for (const finding of r.findings) console.log(finding);
        if (r.remaining.length) console.log('Remaining:', r.remaining.join(', '));
        return r;
      }
      case 'loop': {
        const r = await loop({
          ...options,
          seed: v.seed === undefined ? undefined : number(v.seed),
          out: v.out,
          grep: v.grep,
        });
        const print = (file: (typeof r.files)[number]) => {
          const { functions: f, branches: b, lines: l } = file;
          console.log(
            '  ' +
              file.file +
              ' functions ' +
              f.covered +
              '/' +
              f.total +
              ', branches ' +
              b.covered +
              '/' +
              b.total +
              ', lines ' +
              l.covered +
              '/' +
              l.total,
          );
          for (const fn of file.uncoveredFunctions) console.log('    never called (line ' + fn.line + '): ' + fn.text);
          for (const br of file.uncoveredBranches)
            console.log('    never took ' + br.kind + '#' + br.arm + ' (line ' + br.line + '): ' + br.text);
        };
        for (const p of r.properties) {
          console.log(p.status, p.key, p.property.replace(/^P\d+ /, ''));
          if (p.failure) console.log(p.failure);
          if (p.diagnostic) console.error(p.diagnostic);
          p.coverage.forEach(print);
        }
        console.log('UNION over all properties');
        r.files.forEach(print);
        return r;
      }
      case 'mutate': {
        if (!target) throw new Error('Expected target and property paths');
        const r = await mutate({
          ...options,
          target,
          operators: v.operators?.split(','),
          only: v.only?.split(',').map(number),
        });
        const files = new Set(r.guards.map((k) => k.slice(0, k.lastIndexOf('#'))));
        console.log('Guards', r.guards.join(', '));
        console.log('Seed sample', r.settings.seeds.join(', '), '·', r.settings.runs, 'cases per seed\n');
        for (const m of r.results) {
          const ids = m.caughtBy.map((id) => (files.size === 1 ? id.slice(id.lastIndexOf('#') + 1) : id));
          console.log(
            m.status.padEnd(10),
            'line',
            String(m.line).padStart(3),
            m.op.padEnd(17),
            (ids.join(', ') || '-').padEnd(9),
            m.original,
          );
          if (m.diagnostic) console.log('  ', m.diagnostic);
        }
        console.log();
        console.log(scoreText(r.summary));
        for (const warning of r.warnings) console.warn(warning);
        for (const m of r.results)
          if (m.analysis && m.verdict?.verdict !== 'equivalent') {
            console.log('Line', m.line, m.analysis.kind, m.analysis.suggestion);
          }
        return r;
      }
      case 'seeds': {
        const r = await seedsCheck(options);
        console.log(r.seeds.length, 'seeds ·', r.rows.length, 'properties\n');
        for (const x of r.rows) {
          console.log(
            x.verdict.padEnd(15),
            String(x.red).padStart(2) + '/' + x.of,
            x.key,
            x.name.replace(/^P\d+ /, ''),
          );
          if (x.verdict === 'SEED-DEPENDENT') console.log('   red seeds', x.redSeeds.join(', '), x.firstFailure);
        }
        return r;
      }
      case 'narrow': {
        const r = await narrowCheck(options);
        if (r.note) console.log(r.note);
        for (const x of r.results) {
          console.log(x.verdict, x.id, x.diagnostic ?? '');
          for (const t of x.turnedRed) console.log('  ', t.key, t.failure?.split('; path')[0]);
        }
        return r;
      }
      default:
        throw new Error('Unknown check ' + command);
    }
  } finally {
    for (const sig of signals) process.off(sig, cancel);
  }
}
