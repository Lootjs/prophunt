# prophunt

![Deleting the subtotal loop leaves P1 green because zero plus zero still equals zero. Prophunt reports the surviving mutation.](media/cover.gif)

Coverage-guided property-based testing for AI agents, on top of [fast-check](https://github.com/dubzzz/fast-check)
and [vitest](https://vitest.dev). Inspired by [ephyra](https://github.com/datadog-labs/ephyra).

An agent (or a person) writes a property, runs it, and gets back machine-readable answers to the questions that
matter when the tests are written by a model:

- What did this property never reach? Functions, branches and lines of its target files, per property, with the
  source line. The agent rewrites the generator until the gaps close (`loop`).
- Does the oracle catch bugs? Small mutations are planted in the target one at a time; a mutant that survives a
  property with 100% coverage means a weak oracle (`mutate`).
- Is the property green only by luck of the seed? Every property runs on many seeds in one process (`seeds`).
- Did the agent narrow the property until it went green? Each narrowing has an id and is widened one by one
  to check it is needed (`narrow`).

Status: early prototype (0.x). The API and the report format may change.

![prophunt HTML report: properties, branch coverage, mutants killed and the counterexamples of failed properties](media/report-top.png)

<sub>The screenshots come from runs on [`examples/pricing`](examples/pricing), a module with 3 planted bugs.</sub>

## Install

```sh
npm i -D prophunt fast-check vitest @vitest/coverage-v8
```

Node >= 22.15. vitest 4 or 5.

## Use it from an AI agent

```sh
npx prophunt init          # skill for Claude Code: .claude/skills/prophunt/{SKILL.md,BOOTSTRAP.md}
npx prophunt init --mcp    # the same, plus the prophunt MCP server in .mcp.json
```

- [`BOOTSTRAP.md`](BOOTSTRAP.md) is the workflow the agent follows: oracle from the spec, never from the code;
  close coverage gaps with `loop`; judge surviving mutants; triage red properties as bug / question / wrong property;
  check seeds and narrowings; report what was not checked.
- The MCP server (`npx prophunt mcp`, stdio) has the tools `prophunt_loop`, `prophunt_mutate`, `prophunt_seeds`,
  `prophunt_narrow` and `prophunt_bootstrap`. The four checks share the CLI's implementation and return
  validated `structuredContent` plus JSON text. The bootstrap tool returns the workflow as text.
  Project paths must resolve under the server's launch directory. For multiple trusted projects set
  `PROPHUNT_ROOTS` to the allowed directories, separated by `;` on Windows or `:` elsewhere.
  Run checks only on trusted projects. Their Vitest config and tests execute with the server's permissions.
  Instead of `init --mcp` you can add it with `claude mcp add --scope project prophunt -- npx prophunt mcp`,
  or in any other MCP client as a stdio server with command `npx` and args `["prophunt", "mcp"]`.
- `init` does not overwrite a skill you edited (use `--force`) and keeps other servers in `.mcp.json`.
- On Windows `npx` is `npx.cmd`, which a client that starts servers without a shell cannot run. There `init --mcp`
  writes `"command": "cmd", "args": ["/c", "npx", "prophunt", "mcp"]` (checked on Windows 11, Node 24). If the
  `.mcp.json` is shared by people on different systems, pick one with `--platform`.

## Write properties

```ts
// test/clamp.prop.test.ts
import fc from 'fast-check';
import { prop, narrow } from 'prophunt';
import { clamp } from '../src/clamp.ts';

const TARGETS = ['src/clamp.ts']; // files whose coverage this property is meant to drive

prop('P1 clamp stays in [lo, hi]', TARGETS,
  fc.property(fc.integer(), fc.integer({ min: 0, max: narrow('N-small-width', 10, 1000) }), (x, w) => {
    const r = clamp(x, 0, w);
    return r >= 0 && r <= w;
  }));
```

- `prop(name, targets, property, params?)` registers a vitest test. The name must start with an id `P<n> `,
  unique within the file: reports and mutation tables refer to these ids.
- `narrow(id, narrowed, wide)` returns `narrowed`, or `wide` when the id is listed in `PROPHUNT_WIDEN`.
- `vitest run` runs these like any other test, so they work in CI as is.

![vitest run: 3 of 7 properties fail with shrunk fast-check counterexamples](media/vitest.png)

Environment variables read by `prop()`: `PROPHUNT_RUNS` (numRuns), `PROPHUNT_SEED`, `PROPHUNT_SEEDS=1,2,3` (all seeds in one test),
`PROPHUNT_WIDEN=id1,id2`.

## Commands

```sh
npx prophunt loop   test/                    # coverage per property: what it never reached
npx prophunt mutate src/clamp.ts test/       # planted mutations: which survive, which property caught each
npx prophunt seeds  test/ --seeds 1,2,3      # green on all seeds, red on all, or seed-dependent
npx prophunt narrow test/                    # is every narrow(...) needed
npx prophunt quick test/ --budget-ms 30000   # loop and three seeds
npx prophunt deep test/ --target src/clamp.ts --budget-ms 120000
npx prophunt report                          # one HTML page over the loop and mutate results
npx prophunt --help
```

The four checks save JSON under `.prophunt/runs/<run-id>/` and atomically publish each completed file
at its usual location in `.prophunt/`. Prefer the run directory when checks overlap. Use the embedded
`reports` array in `summary.json` for the exact set of properties selected. The reports directory may
also contain earlier runs. Property keys combine the relative path and ID, such as `test/clamp.prop.test.ts#P1`.

`report` builds a self-contained page at `.prophunt/report.html`. Select earlier runs with
`prophunt report --vitest .prophunt/runs/<loop-id> --mutate .prophunt/runs/<mutation-id>`.
Standalone results can also be rendered with `prophunt report --vitest .prophunt`.
See the [report changelog](./CHANGELOG.md) for schema changes.

### Mutation evidence

`mutate` uses a Vite transform inside a fresh Vitest process per edit. The target stays untouched.
It runs the baseline and each mutant with seed 11 and 200 cases by default. Override with
`--seeds 11,222 --runs 500`. The process timeout is 60 seconds. Choose a subset with
`--only 12,17 --operators delete,negation`. MCP accepts an array of operator IDs in `operators`.
See [operators.ts](./src/operators.ts) for the full set.

The raw score is confirmed kills divided by kills plus survivors. A kill requires a passing baseline
guard to fail. A survivor requires every selected guard to pass. Timeouts, invalid edits, execution errors
and incomplete runs are separate exclusions. With zero evaluated edits the score is unavailable.
If a module bypasses the Vite transform, the attempt reports an execution error.

Run `loop` first for suggestions about survivors. Each suggestion uses coverage on the original source.
Changed files or missing guard identities yield insufficient evidence. Review suggestions against the spec.
To record equivalence, copy `target`, `operatorId`, `fingerprint` and optionally `line` from the mutation
report into an entry in the array at `.prophunt/mutate/verdicts.json`. Add `"verdict": "equivalent"`
and a `note` explaining why. Old line-only decisions and ambiguous matches require review.

### Workflows

`quick` runs coverage and seeds 11, 222 and 3333. `deep` runs coverage, mutations, the seed sample and
narrowing checks. Both accept `--runs`, `--seeds` and an optional wall-clock budget in milliseconds.
Read `.prophunt/workflow.json` for completed, failed, interrupted and skipped steps, individual run IDs
and remaining work. A red property is a completed check with a finding. Workflows exit 1 for findings
or unfinished work and 2 for execution failure.

### What the output looks like

`loop` lists, per property, the functions and branches of its targets it never reached, with the source line. The
union at the end shows what no property covers yet, here `total()` and the "no coupon" branch.

![prophunt loop output](media/loop.png)

`mutate` lists each planted mutation and the property that killed it. Of the 3 survivors, one points at a weak oracle
(P1 checks only additivity, so deleting the loop body survives), one is the gap `loop` already found, and one sits in
a branch that only a red property covers.

![prophunt mutate output](media/mutate.png)

`seeds` finds no seed-dependent property. `narrow` shows that `N-half-cent` is needed: widened, P2 goes red on `[1, 1]`.

![prophunt seeds output](media/seeds.png)

![prophunt narrow output](media/narrow.png)

`report` puts the findings, coverage per target and per property, and the surviving mutants on one self-contained
HTML page.

<details>
<summary>Full report page</summary>

![prophunt HTML report, full page](media/report.png)

</details>

## Standalone runner (without vitest)

A faster runner that takes V8 coverage through `node:inspector` in one process (no vitest start per property):

```ts
// test/clamp.prop.ts
import fc from 'fast-check';
import { prop } from 'prophunt/standalone';
import { clamp } from '../src/clamp.ts';

prop('clamp in range', ['src/clamp.ts'], fc.property(fc.integer(), (x) => {
  const r = clamp(x, 0, 10);
  return r >= 0 && r <= 10;
}));
```

```sh
npx prophunt run test/clamp.prop.ts [--runs N] [--seed S] [--grep text] [--no-coverage]
```

TypeScript is loaded through esbuild. Known limits: it does not see functions V8 never compiled in some cases
(class methods that are never called), and it does not run vitest setup (DOM environment, fake timers).
The standalone collector counts lines spanned by statements. The Vitest collector counts statement starts.
Compare counts within one runner. Standalone names alone cannot establish mutation guard identity.

## Known limits

- `loop` starts one vitest process per property: about 0.7 to 1.5 s per property on small targets.
- V8 counts branches per block, so 100% branches does not mean every alternative of a regex was tried.
- Coverage cannot show a missing line. The oracle and `mutate` catch that kind of bug.

## Examples

- [`examples/pricing`](examples/pricing): a synthetic checkout module with 3 planted bugs, properties with ids,
  a narrowing and a generator plant, and what each command reports on it.
- [`examples/quote-wizard`](examples/quote-wizard): model-based testing of a multi-step flow with XState + fast-check,
  with model coverage next to code coverage.

## Development

See the [engineering backlog](./BACKLOG.md) for planned changes, dependencies and acceptance tests.

```sh
npm install
npm test            # self-tests, including an end-to-end run of the CLI on examples/pricing
npm run example     # the example properties (P3, P4, P6 are red on purpose: the planted bugs)
npm run build       # dist/
```
