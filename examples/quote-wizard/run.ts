// npm run flow -- [paths|commands|hybrid] [--gen shortest|transitions] [--naive] [--fixed] [--runs N] [--seed S]
//   paths:    XState model -> paths through the graph (xstate/graph) -> replay each path on the wizard, fixed inputs.
//             shortest:    getShortestPaths(), one shortest path to every model state.
//             transitions: one path per model transition (shortest way to its source state + the event).
//   commands: same model as an oracle for fast-check fc.commands: random event sequences, generated inputs, shrinking.
//   hybrid:   fc.commands, but each run starts at a random node of the model graph (reached by the shortest
//             model path, replayed with fixed inputs), so random commands begin deep in the flow, not at step 1.
//   --fixed:  run against wizard.fixed.ts (all three planted bugs fixed) instead of wizard.ts.
//   --naive:  the first, naive contacts generator (inputs.ts), to see what the coverage report says about it.
// Every mode reports what they cover on two levels: the model graph (states/transitions) and the code (V8 branches).
import fc from 'fast-check';
import { startCoverage, captureBaseline, resetCoverage, takeCoverage, relative, type FileCoverage } from '../../src/coverage.ts';

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const mode = args[0] === 'commands' || args[0] === 'hybrid' ? args[0] : 'paths';
const gen = flag('--gen') === 'transitions' ? 'transitions' : 'shortest';
const numRuns = Number(flag('--runs') ?? 300);
const seed = flag('--seed') !== undefined ? Number(flag('--seed')) : undefined;

await startCoverage(); // before importing the wizard, so all its functions are instrumented
const fixed = args.includes('--fixed');
const wz: typeof import('./wizard.ts') = await import(fixed ? './wizard.fixed.ts' : './wizard.ts');
const { wizardModel } = await import('./model.ts');
const inputs = await import('./inputs.ts');
const { createTestModel, getAdjacencyMap, serializeSnapshot } = await import('xstate/graph');
const { getInitialSnapshot, getNextSnapshot } = await import('xstate');
await captureBaseline();

const isTarget = (f: string) => f.replace(/\\/g, '/').endsWith(`examples/quote-wizard/${fixed ? 'wizard.fixed.ts' : 'wizard.ts'}`);
type W = import('./wizard.ts').Wizard;
type Snap = ReturnType<typeof getInitialSnapshot<typeof wizardModel>>;
const edge = (from: Snap, type: string, to: Snap) => `${String(from.value)} --${type}--> ${String(to.value)}`;

/** Checks the wizard against the model snapshot. Throws with a readable message on mismatch. */
function agree(w: W, snap: Snap, lastEvent?: string) {
  const problems: string[] = [];
  if (w.step !== snap.value) problems.push(`step is "${w.step}", model says "${String(snap.value)}"`);
  if (w.attempts !== snap.context.attempts) problems.push(`attempts is ${w.attempts}, model says ${snap.context.attempts}`);
  if (problems.length) throw new Error(`after ${lastEvent ?? 'start'}: ${problems.join('; ')} (errors: ${JSON.stringify(w.errors)}, data: ${JSON.stringify(w.data)})`);
}

// ---- the model graph: every (state + context) and every event it handles there.
const testModel = createTestModel(wizardModel);
const adjacency = getAdjacencyMap(wizardModel, {}) as Record<string, { state: Snap; transitions: Record<string, { event: { type: string }; state: Snap }> }>;
const fullEdge = (from: Snap, type: string) => `${serializeSnapshot(from)} ${type}`;
const allFull = new Set<string>(); // transitions including context, e.g. NEXT from "car, editing, VIN invalid"
const allEdges = new Set<string>(); // transitions by step only, e.g. car --NEXT--> driver
for (const { state, transitions } of Object.values(adjacency))
  for (const { event, state: next } of Object.values(transitions)) { allEdges.add(edge(state, event.type, next)); allFull.add(fullEdge(state, event.type)); }
const allStates = new Set([...allEdges].flatMap((e) => [e.split(' --')[0], e.split('--> ')[1]]));

/** BFS over the model graph: the shortest event sequence to every (step + context) node. */
function nodePrefixes() {
  const keys = Object.keys(adjacency);
  const prefix = new Map<string, { event: any; state: Snap }[]>([[keys[0], []]]);
  for (let q = [keys[0]]; q.length; ) {
    const k = q.shift()!;
    for (const t of Object.values(adjacency[k].transitions)) {
      const nk = serializeSnapshot(t.state);
      if (!prefix.has(nk)) { prefix.set(nk, [...prefix.get(k)!, { event: t.event, state: t.state }]); q.push(nk); }
    }
  }
  return prefix;
}

/** One path per transition of the model: the shortest way to its source node, then the event. */
function transitionPaths() {
  const keys = Object.keys(adjacency);
  const prefix = nodePrefixes();
  return keys.flatMap((k) => Object.values(adjacency[k].transitions).map((t) => {
    const steps = [...prefix.get(k)!, { event: t.event, state: t.state }];
    return { state: t.state, steps, weight: steps.length, description: steps.map((s) => s.event.type).join(' → '),
      test: (params: any) => testModel.testPath({ state: t.state, steps, weight: steps.length } as any, params) };
  }));
}

/** Model event -> action on the wizard, with one hand-picked value per data event (inputs.fixed). */
function fixedEvents(w: W): Record<string, () => void> {
  const f = inputs.fixed;
  return {
    VIN_VALID: () => wz.setField(w, 'vin', f.VIN_VALID),
    VIN_INVALID: () => wz.setField(w, 'vin', f.VIN_INVALID),
    BIRTH_VALID: () => wz.setField(w, 'birth', f.BIRTH_VALID),
    BIRTH_INVALID: () => wz.setField(w, 'birth', f.BIRTH_INVALID),
    CONTACTS_VALID: () => { wz.setField(w, 'email', f.CONTACTS_VALID.email); wz.setField(w, 'phone', f.CONTACTS_VALID.phone); },
    CONTACTS_INVALID: () => { wz.setField(w, 'email', f.CONTACTS_INVALID.email); wz.setField(w, 'phone', f.CONTACTS_INVALID.phone); },
    NEXT: () => wz.next(w),
    BACK: () => wz.back(w),
    EDIT_CAR: () => wz.edit(w, 'car'),
    SUBMIT: () => wz.submit(w),
    SERVER_OK: () => wz.serverResponded(w, true),
    SERVER_FAIL: () => wz.serverResponded(w, false),
    RETRY: () => wz.retry(w),
  };
}

const seenEdges = new Set<string>();
const seenFull = new Set<string>();
const failures: string[] = [];
await resetCoverage();
const t0 = performance.now();

if (mode === 'paths') {
  const paths = gen === 'transitions' ? transitionPaths() : testModel.getShortestPaths();
  console.log(`${paths.length} ${gen} paths from the model`);
  for (const path of paths) {
    const w = wz.createWizard(inputs.TODAY);
    let prev = getInitialSnapshot(wizardModel) as Snap;
    let i = 0; // which step of the path the state check is for
    try {
      // xstate/graph replays the path: for each step it runs our event handler, then our state check.
      await path.test({
        events: fixedEvents(w),
        states: {
          '*': (snap) => {
            const step = path.steps[i++];
            seenEdges.add(edge(prev, step.event.type, snap as Snap));
            seenFull.add(fullEdge(prev, step.event.type));
            agree(w, snap as Snap, step.event.type);
            prev = snap as Snap;
          },
        },
      });
    } catch (e) {
      failures.push(`${path.description}\n    ${String((e as Error).message).split('\n')[0]}`);
    }
  }
} else {
  // fast-check: commands = user actions. The model snapshot is the fast-check "model"; every command runs
  // on both and they must agree. Data commands generate real strings and the oracle picks the model event.
  type M = { snap: Snap };
  const step = (m: M, w: W, type: string, act: () => void) => {
    const next = getNextSnapshot(wizardModel, m.snap, { type } as any) as Snap;
    seenEdges.add(edge(m.snap, type, next));
    if (allFull.has(fullEdge(m.snap, type))) seenFull.add(fullEdge(m.snap, type)); // ignored events are not model edges
    act();
    m.snap = next;
    agree(w, m.snap, type);
  };
  // A user action. `handled` commands run only where the model reacts to the event, so random sequences
  // actually get deep into the flow; `ignored` ones run only where it does not, and the wizard must not move.
  const simple = (type: string, act: (w: W) => void, handled: boolean) => class implements fc.Command<M, W> {
    check = (m: Readonly<M>) => m.snap.can({ type } as any) === handled;
    run(m: M, w: W) { step(m, w, type, () => act(w)); }
    toString = () => (handled ? type : `${type}(ignored)`);
  };
  const data = <T,>(arb: fc.Arbitrary<T>, at: string, ok: (v: T) => boolean, prefix: string, set: (w: W, v: T) => void) =>
    arb.map((v) => new (class implements fc.Command<M, W> {
      check = (m: Readonly<M>) => m.snap.value === at;
      run(m: M, w: W) { step(m, w, `${prefix}_${ok(v) ? 'VALID' : 'INVALID'}`, () => set(w, v)); }
      toString = () => `${prefix}(${JSON.stringify(v)})`;
    })());
  const commands = [
    data(inputs.vinArb, 'car', inputs.vinIsValid, 'VIN', (w, v) => wz.setField(w, 'vin', v)),
    data(inputs.birthArb, 'driver', inputs.birthIsValid, 'BIRTH', (w, v) => wz.setField(w, 'birth', v)),
    data(args.includes('--naive') ? inputs.contactsArbV1 : inputs.contactsArb, 'contacts', inputs.contactsAreValid, 'CONTACTS', (w, v) => { wz.setField(w, 'email', v.email); wz.setField(w, 'phone', v.phone); }),
    ...([['NEXT', (w: W) => wz.next(w)], ['BACK', (w: W) => wz.back(w)], ['EDIT_CAR', (w: W) => wz.edit(w, 'car')],
      ['SUBMIT', (w: W) => wz.submit(w)], ['SERVER_OK', (w: W) => wz.serverResponded(w, true)],
      ['SERVER_FAIL', (w: W) => wz.serverResponded(w, false)], ['RETRY', (w: W) => wz.retry(w)]] as const)
      .flatMap(([t, a]) => [fc.constant(new (simple(t, a, true))()), fc.constant(new (simple(t, a, false))())]),
  ];
  // hybrid: start at a random node of the model graph; commands: always from the start.
  const noPrefix = { steps: [] as { event: { type: string } }[], description: '(start)' };
  const prefixArb = mode === 'hybrid'
    ? fc.constantFrom(...[...nodePrefixes().values()].map((steps) => ({ steps, description: steps.map((x) => x.event.type).join(' → ') || '(start)' })))
    : fc.constant(noPrefix);
  const details = fc.check(
    fc.property(fc.commands(commands, { maxCommands: 200, size: 'max' }), prefixArb, (cmds, prefix) => {
      fc.modelRun(() => {
        const m: M = { snap: getInitialSnapshot(wizardModel) as Snap };
        const w = wz.createWizard(inputs.TODAY);
        const exec = fixedEvents(w);
        for (const s of prefix.steps) step(m, w, s.event.type, exec[s.event.type]);
        return { model: m, real: w };
      }, cmds);
    }),
    { numRuns, ...(seed !== undefined && { seed }) },
  );
  console.log(`fast-check: ${details.numRuns} runs, seed ${details.seed}`);
  if (details.failed) failures.push(`prefix: ${details.counterexample?.[1].description}\n    then: ${fc.stringify(details.counterexample?.[0])}\n    ${String((details.errorInstance as Error)?.message).split('\n')[0]}\n    reproduce: --seed ${details.seed} (path "${details.counterexamplePath}")`);
}

const ms = Math.round(performance.now() - t0);
const cov: FileCoverage[] = await takeCoverage(isTarget);
const seenStates = new Set([...seenEdges].flatMap((e) => [e.split(' --')[0], e.split('--> ')[1]]));
const missedEdges = [...allEdges].filter((e) => !seenEdges.has(e));
const missedFull = [...allFull].filter((e) => !seenFull.has(e)).length;

console.log(`\n${mode === 'paths' ? `paths/${gen}` : `fc.commands/${mode}`}: ${failures.length ? `FAIL (${failures.length})` : 'PASS'} in ${ms} ms`);
for (const f of failures.slice(0, 5)) console.log(`  - ${f}`);
if (failures.length > 5) console.log(`  ... and ${failures.length - 5} more`);
console.log(`\nMODEL coverage: steps ${[...allStates].filter((x) => seenStates.has(x)).length}/${allStates.size}, transitions by step ${allEdges.size - missedEdges.length}/${allEdges.size}, transitions with context ${allFull.size - missedFull}/${allFull.size}`);
for (const e of missedEdges) console.log(`    never took ${e}`);
for (const c of cov) {
  console.log(`CODE coverage ${relative(c.file)}: branches ${c.branches.covered}/${c.branches.total}, functions ${c.functions.covered}/${c.functions.total}`);
  for (const b of c.uncoveredBranches) console.log(`    never took ${b.kind}#${b.arm} at line ${b.line}: ${b.text}`);
}
process.exitCode = failures.length ? 1 : 0;
