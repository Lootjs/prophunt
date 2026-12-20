# BOOTSTRAP: hunting bugs with properties

A workflow for an AI agent (or a person) that writes property-based tests with prophunt. Follow the steps in order.
Every step ends with a command whose JSON report tells you what to do next.

## Ground rules

1. **The oracle comes from the spec, never from the code.** README, JSDoc, types, docs, an issue. If the code and the
   spec disagree, the property follows the spec and goes red. Do not read the implementation to decide what is correct.
2. **Never edit the code under test** to make a property pass. You are looking for bugs, not fixing them.
3. **A red property is a result, not a problem.** Do not weaken it to make it green. Triage it (step 5) and keep it red.
4. **Every narrowing has an id.** If you exclude inputs, add a tolerance or skip a case, write it as
   `narrow('N-<name>', narrowed, wide)`, and say why in a comment. `prophunt narrow` will check it.
5. **Say what you did not check.** "Not checked" is a valid answer; a guess presented as a fact is not.

## 0. Setup

```sh
npm i -D prophunt fast-check vitest @vitest/coverage-v8
```

Property files are ordinary vitest test files (`*.prop.test.ts` is a good convention). Reports go to `.prophunt/`;
add it to `.gitignore`.

## 1. Pick a target and read its contract

Pick one module (a file or a few). Collect its contract: what the docs promise about inputs, outputs, errors, state.
Write it down as the header of the property file:

```ts
// Properties for src/cart.ts. Oracle: README "Discounts" section (not the code).
//   P1 subtotal is the sum of unit price × quantity (README)
//   P2 a coupon never makes the total negative (README)
//   P3 ... (our expectation: the README is silent) <- mark these, they produce questions, not bugs
```

## 2. Write properties

```ts
import fc from 'fast-check';
import { prop, narrow } from 'prophunt';
import { subtotal } from '../src/cart.ts';

const TARGETS = ['src/cart.ts']; // the files this property is meant to cover, relative to the project root

prop('P1 subtotal is the sum of unit × qty', TARGETS, fc.property(cartArb, (cart) => { /* ... */ }));
```

- The name starts with `P<n> `, unique in the file.
- Prefer properties with a known answer (round trip, a model, an explicit formula) over weak ones that only check
  shape or invariants: an additive function that always returns 0 is still additive.
- Generators: mix valid inputs, boundary values and invalid ones. Use `fc.oneof` with explicit boundaries.

Run them: `npx vitest run <file>`.

## 3. Close coverage gaps: `prophunt loop`

```sh
npx prophunt loop <property files or dirs> [--runs N]
```

Read `.prophunt/vitest/summary.json` for the union and its embedded `reports` array for each property.
Inspect the following fields
`uncoveredFunctions`, `uncoveredBranches` and `uncoveredLines`, each with the source line.

For every gap decide one of:
- **The generator never produces the input that reaches it.** Change the generator (not the oracle) and rerun.
- **No property is about it yet.** Write a new property, from the spec.
- **It cannot be reached through the public API.** Write that down; it is not a hole in your tests.

Repeat until the gaps stop shrinking. 100% branches is not the goal by itself: it does not mean the oracle catches bugs.

## 4. Check that the oracle catches bugs: `prophunt mutate`

```sh
npx prophunt mutate <target file> <property files or dirs> [--runs N] [--seeds 1,2,3]
```

It changes the target one small mutation at a time (`<` → `<=`, `&&` → `||`, a deleted statement, ...) and runs the
properties that pass on the original. Read `.prophunt/mutate/<target>.md`. For every **SURVIVED** mutant:
- **Equivalent:** no observable difference through the API. Say why in one line in the property file.
- **A hole:** strengthen the oracle, or add a **plant** to the generator: an explicit value that makes the mutant
  visible (an exact boundary such as `5000`, an empty list, a duplicate key). Rerun `mutate`.

Mutants caught by only one property are fragile: note them.

Mutations run in memory. Check excluded attempts separately. Timeouts, invalid edits, missing guards
and execution failures provide no confirmed kill. Suggestions use coverage on the original source.
Use the exact run directory in `.prophunt/runs/` when other checks may be running concurrently.

## 5. Triage red properties

For every red property, put it in one of three groups:
- **Bug:** the code contradicts the spec. Keep the property red. Record the counterexample and the seed/path.
- **Question:** the spec is silent and the property encodes your expectation. Keep it red, phrase a question.
- **Wrong property:** you misread the spec. Fix the property and say what you misread.

Do not move a property from "bug" to "green" by narrowing it.

## 6. Check seeds: `prophunt seeds`

```sh
npx prophunt seeds <property files or dirs> [--x10]
```

Every property should be green on all seeds or red on all. **SEED-DEPENDENT** means the generator reaches the
interesting input only by luck: add a plant so it is reached every time.

## 7. Check narrowings: `prophunt narrow`

```sh
npx prophunt narrow <property files or dirs>
```

Each `narrow(...)` is widened one by one. **NEEDED**: widening turns something red, the counterexample shows why the
narrowing exists. **NO EVIDENCE**: nothing changed on these seeds. Remove it, or keep it with a written argument.

## 8. Report

End with a short report:
- A table of findings: property id, what the spec says, what the code does, the counterexample, bug or question.
- Coverage of the targets (from `summary.json`) and what is unreachable through the API.
- The mutation score and the survivors you judged equivalent.
- Every narrowing and why it stays.
- What you did not check.

## When to stop

Stop when the coverage gaps are explained, every surviving mutant is judged, no property is seed-dependent and every
narrowing is NEEDED or argued. Or when the time budget runs out: then report what is still open.
