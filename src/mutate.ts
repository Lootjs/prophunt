// Mutation sanity check: does a property notice a planted bug? 100% coverage with surviving mutants = weak oracle.
//   node src/mutate.ts <target.ts> <property files or dirs...> [--runs N] [--only line[,line]] [--seeds 1,2,3]
// Output: console, .prophunt/mutate/<target>.json and a markdown table .prophunt/mutate/<target>.md with a "caught by" column
// (property ids P<n>, as in pi-lens PR #5879's mutation table). A mutant caught by one property only is fragile.
// For each mutant: the target file is overwritten in place (a backup goes to .prophunt/mutate/*.orig until the end) with one small change,
// the properties that pass on the original and list this file in meta.targets are run, then the file is restored.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { vitestBin as findVitest, ONE_PROCESS } from './vitest-run.ts';

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const positional = args.filter((a, i) => !a.startsWith('-') && !(i > 0 && args[i - 1].startsWith('-')));
const [targetArg, ...propFiles] = positional;
// prop() targets are project-relative with '/': normalize './src/a.ts' and 'src\\a.ts' to that form
const target = targetArg && path.relative(process.cwd(), path.resolve(targetArg)).split(path.sep).join('/');
if (!target || !propFiles.length) { console.error('usage: mutate <target.ts> <property files or dirs...>'); process.exit(2); }
const targetAbs = path.resolve(target);
if (!targetAbs.startsWith(process.cwd() + path.sep) || targetAbs.includes(`${path.sep}node_modules${path.sep}`)) {
  console.error('target must be a source file inside the current project (not in node_modules)'); process.exit(2);
}
const only = flag('--only')?.split(',').map(Number);
const out = '.prophunt/mutate';
mkdirSync(out, { recursive: true });
const env = { ...process.env, PROPHUNT_RUNS: flag('--runs') ?? '200', ...(flag('--seeds') && { PROPHUNT_SEEDS: flag('--seeds') }) };
const vitestBin = findVitest();

function runProps(extra: string[]) {
  const file = `${out}/result.json`;
  const r = spawnSync(process.execPath, [vitestBin, 'run', ...propFiles, ...ONE_PROCESS,
    '--reporter=json', `--outputFile=${file}`, ...extra], { env, encoding: 'utf8', timeout: 60_000 });
  if (r.error || !existsSync(file)) return { timedOut: true, tests: [] as any[] };
  const json = JSON.parse(readFileSync(file, 'utf8'));
  return { timedOut: false, tests: json.testResults.flatMap((f: any) => f.assertionResults.map((a: any) => ({ ...a, file: f.name }))) };
}

// 1. which properties pass on the original and target this file
const original = readFileSync(target, 'utf8');
const base = runProps([]);
const guards = base.tests.filter((t: any) => t.status === 'passed' && (t.meta?.targets ?? []).includes(target)).map((t: any) => t.fullName);
const idOf = new Map<string, string>(base.tests.map((t: any) => [t.fullName, t.meta?.id ? `${path.basename(t.file).replace(/\.prop\.test\.ts$/, '')} ${t.meta.id}` : t.fullName]));
if (!guards.length) { console.error(`no passing property targets ${target}`); process.exit(2); }
const pattern = '^(' + guards.map((n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')$';
console.log(`${target}: ${guards.length} passing properties guard it\n  ${guards.join('\n  ')}\n`);

// The target is overwritten in place from here on. Keep a backup and restore on Ctrl+C / kill, not only in `finally`.
const backup = `${out}/${target.replace(/[\/\\.]/g, '_')}.orig`;
writeFileSync(backup, original);
const restore = () => writeFileSync(target, original);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(sig, () => { restore(); console.error(`\n${sig}: ${target} restored`); process.exit(130); });

// 2. mutants: one change on one line
const ops: [RegExp, string, string][] = [
  [/ <= /, ' < ', '<= -> <'], [/ < /, ' <= ', '< -> <='], [/ >= /, ' > ', '>= -> >'], [/ > /, ' >= ', '> -> >='],
  [/ === /, ' !== ', '=== -> !=='], [/ !== /, ' === ', '!== -> ==='], [/ && /, ' || ', '&& -> ||'], [/ \|\| /, ' && ', '|| -> &&'],
  [/\btrue\b/, 'false', 'true -> false'], [/\bfalse\b/, 'true', 'false -> true'], [/ -= 1\b/, ' -= 2', '-= 1 -> -= 2'],
  [/Math\.max\(/, 'Math.min(', 'max -> min'], [/Math\.floor\(/, 'Math.ceil(', 'floor -> ceil'], [/ % /, ' / ', '% -> /'],
  [/\(!(?!=)/, '(', 'drop !'], [/\?\? /, '|| ', '?? -> ||'],
];
const lines = original.split('\n');
const mutants: { line: number; op: string; code: string }[] = [];
lines.forEach((l, i) => {
  const t = l.trim();
  if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('import') || t.startsWith('export interface') || t.startsWith('export type')) return;
  if (only && !only.includes(i + 1)) return;
  for (const [re, to, op] of ops) if (re.test(l)) mutants.push({ line: i + 1, op, code: l.replace(re, to) });
  // statement deletion: a single-line statement that is not a declaration and not a block edge
  const typeMember = /^(?:(?:public|private|protected|readonly|static|declare)\s+)*[\w"'-]+\??\s*:/.test(t) && !t.includes(' = '); // interface/type member: deleting changes nothing at runtime
  if (/;\s*$/.test(t) && !typeMember && !/^(const|let|var|return|type|export|import)\b/.test(t) && !/[{}]/.test(t)) mutants.push({ line: i + 1, op: 'delete statement', code: l.replace(t, `/* ${t.replace(/\*\//g, '')} */`) });
});

// 3. run
const results: any[] = [];
try {
  for (const m of mutants) {
    const mutated = [...lines]; mutated[m.line - 1] = m.code;
    writeFileSync(target, mutated.join('\n'));
    const r = runProps(['-t', pattern]);
    const killers = r.tests.filter((t: any) => t.status === 'failed').map((t: any) => t.fullName);
    const caughtBy = killers.map((n: string) => idOf.get(n) ?? n);
    const status = r.timedOut ? 'killed (timeout/crash)' : killers.length ? 'killed' : r.tests.some((t: any) => t.status === 'passed') ? 'SURVIVED' : 'killed (no test ran)';
    results.push({ ...m, original: lines[m.line - 1].trim(), status, killers, caughtBy });
    console.log(`${status.padEnd(22)} line ${String(m.line).padStart(3)} ${m.op.padEnd(16)} ${(caughtBy.join(' ') || '-').padEnd(12)} ${lines[m.line - 1].trim()}`);
  }
} finally {
  restore(); // always restore the file
}
rmSync(backup, { force: true });
const survived = results.filter((r) => r.status === 'SURVIVED');
console.log(`\n${results.length - survived.length}/${results.length} mutants killed, ${survived.length} survived`);
writeFileSync(`${out}/${target.replace(/[\/.]/g, '_')}.json`, JSON.stringify({ target, guards, results }, null, 2));
// markdown table: mutation -> status -> caught by (property ids)
const cell = (x: string) => x.replace(/\|/g, '\\|').replace(/`/g, "'");
const md = [`# Mutations of ${target}`, '', `${results.length - survived.length}/${results.length} killed, ${survived.length} survived. Guards: ${guards.map((g: string) => idOf.get(g)).join(', ')}.`, '',
  '| Line | Mutation | Code | Status | Caught by |', '|---|---|---|---|---|',
  ...results.map((r) => `| ${r.line} | ${r.op} | \`${cell(r.original)}\` | ${r.status === 'SURVIVED' ? '**SURVIVED**' : r.status} | ${r.caughtBy.join(', ') || '-'} |`)];
const once = results.filter((r) => r.caughtBy.length === 1).length;
md.push('', `Caught by exactly one property: ${once}. Survivors: decide equivalent (no observable change through the API) or a hole: then grow the generator (a plant) or the oracle.`);
writeFileSync(`${out}/${target.replace(/[\/.]/g, '_')}.md`, md.join('\n') + '\n');
console.log(`table: ${out}/${target.replace(/[\/.]/g, '_')}.md`);
