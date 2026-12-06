# Model-based tests for a multi-step flow (XState + fast-check + V8 coverage)

Example: a 4-step "car insurance quote" wizard (car → driver → contacts → review → submit).
Step validation uses the small synthetic rules in `validators.ts`. The whole flow is synthetic.

## What is here

| file | what it is |
|---|---|
| `wizard.ts` | Code under test (SUT): a wizard made of plain functions. It has **3 planted bugs** (marked `BUG`). |
| `wizard.fixed.ts` | The same wizard without the bugs (marked `FIXED`), flag `--fixed`. |
| `model.ts` | The **model** in XState v5: how the wizard *should* behave. A specification, not an implementation. |
| `validators.ts` | Synthetic validation rules (VIN, birth date, email, phone). |
| `inputs.ts` | Bridge "model event → real input": fixed values and fast-check generators + "valid / invalid" oracles. |
| `run.ts` | Runner: 4 modes, a model coverage report and a code coverage report (V8, through `src/coverage.ts`). |

The model (data abstracted to "valid / invalid"; the context holds validity flags, edit mode and the attempt count):

```mermaid
stateDiagram-v2
  [*] --> car
  car --> driver: NEXT [vin ok]
  car --> review: NEXT [vin ok and editing from review]
  driver --> contacts: NEXT [date ok]
  driver --> car: BACK
  contacts --> review: NEXT [contacts ok]
  contacts --> driver: BACK
  review --> contacts: BACK
  review --> car: EDIT_CAR
  review --> submitting: SUBMIT (attempt +1)
  submitting --> done: SERVER_OK
  submitting --> failed: SERVER_FAIL
  failed --> submitting: RETRY [attempts < 3]
  failed --> blocked: RETRY [attempts = 3]
```

Planted bugs:
1. After "Edit car" from the review screen, "Next" does not validate the VIN and goes straight back to review.
2. Off-by-one in submit retries: a 4th attempt is allowed instead of blocking after the 3rd.
3. The "car" step forgets the "VIN has no I, O, Q" check. The line is simply missing from the code.

## Run

```sh
npm install
npm run flow -- paths --gen shortest      # xstate/graph: shortest path to every model state
npm run flow -- paths --gen transitions   # a path for every model transition
npm run flow -- commands --seed 1         # fast-check fc.commands, model as the oracle, data from generators
npm run flow -- hybrid --seed 1           # fc.commands, but starting from a random node of the model graph
# flags: --fixed (code without bugs), --naive (first, naive version of the contacts generator), --runs N
```

Exit code 1 if anything failed. Output: failed paths / minimal counterexample (fast-check shrinks the event
sequence), model coverage (which transitions were never taken) and code coverage
(which branches of `wizard.ts` were never taken).

## Four approaches on one flow

How to read it: "bug found" = the run failed on a version that has only this bug (for fast-check: share of 10 seeds,
300 runs per seed). Coverage was taken on `--fixed`. Measured 2026-12-04, Node 22.23, with an earlier version of the
validation rules. Re-checked 2026-12-06 with `validators.ts`: the coverage columns on `--fixed` are the same for all four
modes (seed 1); the "bug found" columns were not re-measured.

| approach | bug 1 (edit) | bug 2 (attempts) | bug 3 (I/O/Q) | model transitions | code branches (V8) | time |
|---|---|---|---|---|---|---|
| `paths --gen shortest` (23 paths) | no | yes | no | 19/22 | 19/35 | ~15 ms |
| `paths --gen transitions` (66 paths) | yes | yes | no | 22/22 | 31/40 | ~20 ms |
| `commands` (plain fast-check) | 3/10 | 0/10 | 10/10 | 15/22 | 35/41 | ~600 ms |
| `hybrid` (model + fast-check) | 10/10 | 10/10 | 10/10 | 22/22 | 49/49 | ~650 ms |

What this shows:

- **The model gives depth.** Paths from the graph are guaranteed to reach `blocked` and "editing from review",
  so bugs 1 and 2 are found deterministically, in milliseconds. Plain `fc.commands` never gets to the 3rd failed
  submit (0/10): a random sequence has to pass 4 steps with valid data and then fail three times in a row.
- **Shortest paths are not enough.** `getShortestPaths()` reaches every state but does not take every transition:
  the report says `never took car --NEXT--> car` right away, i.e. "Next" was never pressed on an invalid step.
  That is exactly where bug 1 is. The `transitions` mode (a path per transition) closes it.
- **The model does not see data.** All paths use one "invalid" VIN (`ABC123`, too short). The V8 report shows it:
  `never took ... e.push('vin.format')`, `... 'phone.start'`. And bug 3 is invisible in any coverage:
  you cannot "not cover" a line that does not exist. Only generators with I/O/Q and an oracle that knows the rule
  find it (fast-check shrinks it to `VIN("A0AAIAAAAA0000AA0"), NEXT`).
- **The model coverage report fixes generators.** `commands --naive` (contacts from `fc.emailAddress()`)
  reports `never took contacts --CONTACTS_VALID--> contacts`: the email rule in `validators.ts` is stricter than the RFC, the
  generator never produced valid contacts, and the run never reaches `review`. It is the same loop as with the V8
  report of `prophunt loop`, only the hint comes from the model level. `contactsArb` in `inputs.ts` was rewritten
  from this report.
- **The hybrid takes the best of both.** The model picks *where* to start (any of the 27 graph nodes), fast-check
  then sends random events with real data, plus events that this step should ignore.
  On the code without bugs it reaches 22/22 transitions and all V8 branches.

The two coverage levels complement each other: model coverage says which *scenarios* were not checked,
V8 says which *code* never ran. An agent doing the "report → rewrite generator/paths" loop needs both.

## Relation to Stately

- Uses stable `xstate` 5.33.4: the model through `setup().createMachine()`, graph and paths through
  `xstate/graph` (`createTestModel`, `getShortestPaths`, `getAdjacencyMap`, `path.test({ events, states })`).
- `getSimplePaths()` did not finish on this model (still running after ~2 minutes): the graph has 27 nodes
  and 66 transitions, too many simple paths. So the `transitions` mode is built by hand from the adjacency map.
- Stately has `@xstate/test` 2.0 beta for XState v6 (at the time `2.0.0-beta.5`, `xstate@6.0.0-beta.8`).
  According to the docs (https://stately.ai/docs/model-based-testing) it has what is done by hand here:
  `propertyTest()` on fast-check (model events → generators, shrinking), `cover.requirements`,
  `assertTestCoverage({ transitions: 1 })`, saving failed scenarios. Not tried: it is a beta
  on a beta of XState, and the API differs between doc pages (for example, where `testPaths` is imported from).

## Limits

- The oracles in `inputs.ts` reuse the rules from `validators.ts`: this checks the wiring of the flow, not the rules
  themselves.
- V8 does not report class methods that were never called: their branches silently drop out of the report. That is
  why the wizard is written as top-level functions. Vue composables with closures may have the same problem;
  not checked yet how to work around it.
- The "code branches" denominator changes from run to run (35, 40, 41, 49): V8 reports blocks only for
  code that ran. Compare by the `never took` list, not by the fraction.
- The model is written by hand and can be as wrong as the code. Here the only check of the model is that
  everything is green on `--fixed`.
