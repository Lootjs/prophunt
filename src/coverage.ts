// Per-run V8 block coverage, mapped to source lines/branches/functions of the target files.
import { Session } from 'node:inspector/promises';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import v8toIstanbul from 'v8-to-istanbul';

export interface FileCoverage {
  file: string;
  lines: { covered: number; total: number };
  branches: { covered: number; total: number };
  functions: { covered: number; total: number };
  uncoveredLines: number[];
  uncoveredBranches: { line: number; kind: string; arm: number; text: string }[];
  uncoveredFunctions: { name: string; line: number }[];
  hits: Record<string, number>; // "line" -> hit count, for merging and diffing runs
  branchHits: Record<string, number>; // "line:column:kind:arm" -> hit count
  functionHits: Record<string, number>; // "name@line" -> call count
}

let session: Session | undefined;

export async function startCoverage(): Promise<void> {
  if (session) return;
  session = new Session();
  session.connect();
  await session.post('Profiler.enable');
  await session.post('Debugger.enable'); // needed for getScriptSource
  await session.post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
}

// After a reset, V8 reports only functions that ran again. The baseline (taken right after the imports)
// keeps the full function list of every script, so functions a property never called still show up as uncovered.
const baseline = new Map<string, any[]>();

/** Call once after the property files (and so the targets) are imported. */
export async function captureBaseline(): Promise<void> {
  const { result } = await session!.post('Profiler.takePreciseCoverage');
  for (const script of result) baseline.set(script.url, script.functions);
}

function withBaseline(url: string, current: any[]): any[] {
  const base = baseline.get(url);
  if (!base) return current;
  const ran = new Map(current.map((f) => [f.ranges[0].startOffset, f]));
  const merged = base.map((f, i) => {
    if (ran.has(f.ranges[0].startOffset)) return ran.get(f.ranges[0].startOffset);
    if (i === 0 && f.ranges[0].startOffset === 0) return f; // module top level: it ran at import time
    return { ...f, ranges: [{ ...f.ranges[0], count: 0 }] };
  });
  // Functions V8 compiled lazily after the baseline (e.g. class methods) are not in it: keep them too.
  const known = new Set(base.map((f) => f.ranges[0].startOffset));
  return [...merged, ...current.filter((f) => !known.has(f.ranges[0].startOffset))];
}

/** Resets V8 counters: whatever runs after this is what the next takeCoverage reports. */
export async function resetCoverage(): Promise<void> {
  await session!.post('Profiler.takePreciseCoverage');
}

export async function takeCoverage(isTarget: (file: string) => boolean): Promise<FileCoverage[]> {
  const { result } = await session!.post('Profiler.takePreciseCoverage');
  const out: FileCoverage[] = [];
  for (const script of result) {
    if (!script.url.startsWith('file:')) continue;
    const file = fileURLToPath(script.url);
    if (!isTarget(file)) continue;
    const { scriptSource } = await session!.post('Debugger.getScriptSource', { scriptId: script.scriptId });
    const converter = v8toIstanbul(file, 0, { source: scriptSource, originalSource: readFileSync(file, 'utf8'), sourceMap: inlineMap(scriptSource) });
    await converter.load();
    converter.applyCoverage(withBaseline(script.url, script.functions));
    const ist = (converter.toIstanbul() as Record<string, any>)[file] ?? Object.values(converter.toIstanbul())[0];
    out.push(summarize(file, ist));
  }
  return out;
}

function inlineMap(code: string) {
  const m = /\/\/# sourceMappingURL=data:application\/json;base64,([A-Za-z0-9+/=]+)\s*$/.exec(code);
  return m ? { sourcemap: JSON.parse(Buffer.from(m[1], 'base64').toString('utf8')) } : undefined;
}

function summarize(file: string, ist: any): FileCoverage {
  const src = readFileSync(file, 'utf8').split('\n');
  const lineHits = new Map<number, number>();
  for (const [id, loc] of Object.entries<any>(ist.statementMap)) {
    for (let l = loc.start.line; l <= loc.end.line; l++) {
      lineHits.set(l, Math.max(lineHits.get(l) ?? 0, ist.s[id]));
    }
  }
  const uncoveredLines = [...lineHits].filter(([, n]) => n === 0).map(([l]) => l).sort((a, b) => a - b);
  const uncoveredBranches: FileCoverage['uncoveredBranches'] = [];
  const branchHits: Record<string, number> = {};
  let bTotal = 0, bCovered = 0;
  for (const [id, br] of Object.entries<any>(ist.branchMap)) {
    (ist.b[id] as number[]).forEach((n, arm) => {
      bTotal++;
      const loc = br.locations?.[arm] ?? br.loc;
      const line = loc?.start?.line ?? br.line;
      branchHits[`${line}:${loc?.start?.column ?? 0}:${br.type}:${arm}`] = n;
      if (n > 0) { bCovered++; return; }
      uncoveredBranches.push({ line, kind: br.type, arm, text: (src[line - 1] ?? '').trim() });
    });
  }
  const fnEntries = Object.entries<any>(ist.fnMap);
  const uncoveredFunctions = fnEntries.filter(([id]) => ist.f[id] === 0).map(([, f]) => ({ name: f.name, line: f.decl?.start?.line ?? f.line }));
  return {
    file,
    lines: { covered: [...lineHits.values()].filter((n) => n > 0).length, total: lineHits.size },
    branches: { covered: bCovered, total: bTotal },
    functions: { covered: fnEntries.length - uncoveredFunctions.length, total: fnEntries.length },
    uncoveredLines,
    uncoveredBranches,
    uncoveredFunctions,
    hits: Object.fromEntries(lineHits),
    branchHits,
    functionHits: Object.fromEntries(fnEntries.map(([id, f]) => [`${f.name}@${f.decl?.start?.line ?? f.line}`, ist.f[id]])),
  };
}

export const relative = (file: string) => path.relative(process.cwd(), file).split(path.sep).join('/');
