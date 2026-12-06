// HTML report over what `prophunt loop` and `prophunt mutate` left in .prophunt/.
//   prophunt report [--vitest .prophunt/vitest] [--mutate .prophunt/mutate] [--out .prophunt/report.html]
// Reads <vitest>/summary.json + <vitest>/reports/*.json and, if present, <mutate>/*.json (one per target).
// Writes one self-contained HTML file: assets/report.template.html with the data inlined as JSON, no external requests.
//
// Equivalent mutants are marked by a human in <mutate>/verdicts.json, an array of
//   { "target": "src/cart.ts", "line": 15, "op": "delete statement", "verdict": "equivalent", "note": "no visible change through the API" }
// A surviving mutant without an entry (or with "verdict": "hole") counts as a hole in the oracle.
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const vitestDir = flag('--vitest') ?? '.prophunt/vitest';
const mutateDir = flag('--mutate') ?? '.prophunt/mutate';
const outFile = flag('--out') ?? '.prophunt/report.html';

const readJson = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
const summaryFile = path.join(vitestDir, 'summary.json');
if (!existsSync(summaryFile)) {
  console.error(`${summaryFile} not found: run \`prophunt loop <property files>\` first`);
  process.exit(2);
}

type Count = { covered: number; total: number };
type FileCov = {
  file: string; functions: Count; branches: Count; lines: Count;
  uncoveredFunctions: { line: number; name: string; text: string }[];
  uncoveredBranches: { line: number; kind: string; arm: number; text: string }[];
};
const pair = (c: Count) => [c.covered, c.total];

// ---- vitest-loop output
const summary = readJson(summaryFile);
const reportsDir = path.join(vitestDir, 'reports');
const reports: any[] = existsSync(reportsDir)
  ? readdirSync(reportsDir).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(reportsDir, f)))
  : [];
const byName = new Map(reports.map((r) => [r.property, r]));
// "test/cart.prop.test.ts" -> "cart"
const group = (file: string) => path.basename(file ?? '').replace(/(\.prop)?(\.test|\.spec)?\.[cm]?[jt]sx?$/, '') || 'other';

const props = summary.properties.map((p: any) => {
  const r = byName.get(p.property) ?? {};
  return {
    name: p.property,
    file: r.file ?? '',
    group: group(r.file),
    status: p.status,
    coverageRunMs: p.coverageRunMs,
    failure: r.failure ?? null,
    cov: Object.fromEntries((r.coverage ?? []).map((c: FileCov) => [c.file, { fn: pair(c.functions), br: pair(c.branches), ln: pair(c.lines) }])),
  };
});

const files = (summary.files as FileCov[]).map((f) => ({
  file: f.file,
  fn: pair(f.functions), br: pair(f.branches), ln: pair(f.lines),
  uncovered: [
    ...f.uncoveredFunctions.map((u) => ({ line: u.line, kind: 'function', text: u.text })),
    ...f.uncoveredBranches.map((u) => ({ line: u.line, kind: `${u.kind}#${u.arm}`, text: u.text })),
  ].sort((a, b) => a.line - b.line),
}));

// ---- mutate output (optional)
type Verdict = { target: string; line: number; op: string; verdict: 'equivalent' | 'hole'; note?: string };
const verdictsFile = path.posix.join(mutateDir.split(path.sep).join('/'), 'verdicts.json');
const verdicts: Verdict[] = existsSync(verdictsFile) ? readJson(verdictsFile) : [];
const verdictOf = (target: string, line: number, op: string) => verdicts.find((v) => v.target === target && v.line === line && v.op === op);

const mutationFiles = existsSync(mutateDir)
  ? readdirSync(mutateDir).filter((f) => f.endsWith('.json') && f !== 'verdicts.json').map((f) => readJson(path.join(mutateDir, f)))
    .filter((j) => typeof j.target === 'string' && Array.isArray(j.results)) // skips result.json, the scratch file of the last vitest run
  : [];
const mutation = mutationFiles.length ? mutationFiles.map((m) => ({
  target: m.target,
  guards: m.guards ?? [],
  mutants: m.results.map((r: any) => {
    const v = r.status === 'SURVIVED' ? verdictOf(m.target, r.line, r.op) : undefined;
    return {
      line: r.line, op: r.op, original: r.original, code: String(r.code).trim(), killers: r.killers ?? [],
      state: r.status !== 'SURVIVED' ? 'killed' : v?.verdict === 'equivalent' ? 'eq' : 'hole',
      detail: r.status, note: v?.note ?? null,
    };
  }),
})).sort((a, b) => a.target.localeCompare(b.target)) : null;

// ---- render
const version = (pkg: string) => { try { return readJson(`node_modules/${pkg}/package.json`).version; } catch { return null; } };
const data = {
  generatedAt: new Date().toISOString(),
  meta: { vitest: version('vitest'), fastCheck: version('fast-check'), node: process.versions.node,
    plainRunMs: summary.plainRunMs, coverageRunsMs: summary.coverageRunsMs },
  sources: { vitest: vitestDir, mutate: mutation ? mutateDir : null, verdicts: verdicts.length ? verdictsFile : null },
  props, files, mutation,
};
const template = readFileSync(new URL('../assets/report.template.html', import.meta.url) /* src/ and dist/ are one level down */, 'utf8');
// inside <script type="application/json"> only "</" (and "<!--") can break out; < keeps the JSON valid
const json = JSON.stringify(data).replace(/</g, '\\u003c');
mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, template.replace('/*__REPORT_DATA__*/null', () => json));

const failed = props.filter((p: any) => p.status === 'failed').length;
const holes = mutation?.flatMap((m) => m.mutants).filter((x: any) => x.state === 'hole').length;
console.log(`${outFile}: ${props.length} properties (${failed} failed), ${files.length} target files` +
  (mutation ? `, ${mutation.length} mutated files (${holes} surviving mutants not marked equivalent)` : ', no mutation results'));
