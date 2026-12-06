# prophunt

Coverage-guided property-based testing for AI agents, on top of [fast-check](https://github.com/dubzzz/fast-check)
and [vitest](https://vitest.dev). Inspired by [ephyra](https://github.com/datadog-labs/ephyra).

An agent (or a person) writes a property, runs it, and gets back machine-readable answers to the questions that
matter when the tests are written by a model:

- **What did this property never reach?** Functions, branches and lines of its target files, per property, with the
  source line. The agent rewrites the generator until the gaps close (`loop`).
- **Does the oracle actually catch bugs?** Small mutations are planted in the target one at a time; a mutant that
  survives a property with 100% coverage means a weak oracle (`mutate`).
- **Is the property green only by luck of the seed?** Every property runs on many seeds in one process (`seeds`).
- **Did the agent narrow the property until it went green?** Each narrowing has an id and is widened one by one
  to check it is really needed (`narrow`).

Status: early prototype (0.x). The API and the report format may change.

![prophunt HTML report: properties, branch coverage, mutants killed and the counterexamples of failed properties](media/report-top.png)

<sub>All screenshots in this README are real runs on [`examples/pricing`](examples/pricing), a module with 3 planted bugs.</sub>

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
  `prophunt_narrow` and `prophunt_bootstrap`. They run the CLI in the project and return its JSON reports.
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
npx prophunt report                          # one HTML page over the loop and mutate results
npx prophunt --help
```

Reports (JSON, plus a markdown table for `mutate`) go to `.prophunt/` in the current directory. `report` turns the
`loop` and `mutate` results into one self-contained page, `.prophunt/report.html`. Surviving mutants you judged
equivalent go into `.prophunt/mutate/verdicts.json` as `[{ "target", "line", "op", "verdict": "equivalent", "note" }]`.

`mutate` overwrites the target file in place, one mutation at a time, and restores it at the end, on an error and on
Ctrl+C. A backup stays in `.prophunt/mutate/*.orig` until the run ends. Commit or stash your changes before running it.

### What the output looks like

**`loop`**: per property, the functions and branches of its targets it never reached, with the source line. The union
at the end shows what no property covers yet: here `total()` and the "no coupon" branch.

![prophunt loop output](media/loop.png)

**`mutate`**: each planted mutation, and which property killed it. The 3 survivors point at a weak oracle (P1 checks
only additivity, so deleting the loop body survives), the same gap `loop` found, and a branch guarded only by a red
property.

![prophunt mutate output](media/mutate.png)

**`seeds`** and **`narrow`**: no property is seed-dependent, and the narrowing `N-half-cent` is really needed: widened,
P2 goes red on `[1, 1]`.

![prophunt seeds output](media/seeds.png)

![prophunt narrow output](media/narrow.png)

**`report`**: one self-contained HTML page with findings, coverage per target and per property, and the surviving
mutants.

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

## Known limits

- One vitest process per property in `loop`: about 0.7–1.5 s per property on small targets.
- V8 counts branches per block: 100% branches does not mean every alternative of a regex was tried.
- Coverage cannot show a bug of the kind "this line is missing". That is what the oracle and `mutate` are for.

## Examples

- [`examples/pricing`](examples/pricing): a synthetic checkout module with 3 planted bugs, properties with ids,
  a narrowing and a generator plant, and what each command reports on it.
- [`examples/quote-wizard`](examples/quote-wizard): model-based testing of a multi-step flow with XState + fast-check,
  with model coverage next to code coverage.

## Development

```sh
npm install
npm test            # self-tests, including an end-to-end run of the CLI on examples/pricing
npm run example     # the example properties (P3, P4, P6 are red on purpose: the planted bugs)
npm run build       # dist/
```
