// The same prop(name, targets, property) as src/property.ts, but as a vitest test.
// `vitest run` runs it like any test (CI); src/vitest-loop.ts runs it one by one with coverage for the agent.
//
// Ideas taken from pi-lens #5858 / PR #5879 (https://github.com/apmantza/pi-lens/pull/5879):
// - every property name starts with an id "P<n> " (unique within its file). Triage and the mutation table refer to
//   these ids, and the file header lists P1..Pn with the contract each one comes from.
// - PROPHUNT_SEEDS=1,2,3 runs every property once per seed in the same process (src/seeds.ts uses it):
//   a property that is green only at one seed turns an unrelated change red later.
// - narrow(id, narrowed, wide): every condition that narrows a property (a carve-out in the oracle, a margin,
//   a skipped case) gets an id. PROPHUNT_WIDEN=<id> swaps in the wide value, and src/narrow-check.ts checks that each
//   narrowing is needed (red when widened) instead of hiding a bug or a surviving mutant.
import { test } from 'vitest';
import fc, { type IRawProperty, type Parameters } from 'fast-check';

const fromEnv = (): Parameters<unknown> => ({
  ...(process.env.PROPHUNT_RUNS && { numRuns: Number(process.env.PROPHUNT_RUNS) }),
  ...(process.env.PROPHUNT_SEED && { seed: Number(process.env.PROPHUNT_SEED) }),
});
const seedsFromEnv = (): number[] | undefined =>
  process.env.PROPHUNT_SEEDS ? process.env.PROPHUNT_SEEDS.split(',').map((s) => Number(s.trim())).filter(Number.isFinite) : undefined;

const ID = /^(P\d+) /;
const seenIds = new Set<string>(); // vitest isolates modules per test file, so this is per file

export function prop(name: string, targets: string[], property: IRawProperty<any>, params?: Parameters<any>): void {
  const id = ID.exec(name)?.[1];
  if (!id) throw new Error(`property name must start with "P<n> ": ${name}`);
  if (seenIds.has(id)) throw new Error(`duplicate property id ${id} in this file: ${name}`);
  seenIds.add(id);
  // meta goes to the json reporter: the loop reads targets to know which files this property should cover.
  // Many seeds in one test take longer than vitest's 5 s default.
  const timeout = seedsFromEnv() ? 300_000 : undefined;
  test(name, { meta: { id, targets }, ...(timeout && { timeout }) } as any, async () => {
    const seeds = seedsFromEnv();
    if (!seeds) { await fc.assert(property, { ...params, ...fromEnv() }); return; }
    const red: string[] = [];
    for (const seed of seeds) {
      const r = await fc.check(property, { ...params, ...fromEnv(), seed });
      if (r.failed) red.push(`seed ${seed}: counterexample ${fc.stringify(r.counterexample)}; path "${r.counterexamplePath}"`
        + (r.errorInstance instanceof Error ? `; ${r.errorInstance.message.split('\n')[0]}` : ''));
    }
    if (red.length) throw new Error(`red on ${red.length}/${seeds.length} seeds\n${red.join('\n')}`);
  });
}

/** A narrowing with an id: `narrowed` normally, `wide` when PROPHUNT_WIDEN lists this id. */
export function narrow<T>(id: string, narrowed: T, wide: T): T {
  const widen = process.env.PROPHUNT_WIDEN?.split(',').map((s) => s.trim()) ?? [];
  return widen.includes(id) ? wide : narrowed;
}
