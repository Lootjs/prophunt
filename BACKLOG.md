# Prophunt backlog

First establish which properties caught each mutation. Then give the agent evidence for the next
action on each survivor. The design follows [Ramp's article](https://glass.ramp.com/news/what-every-agent-harness-is-missing).
Each check runs independently as a TypeScript function. The CLI, MCP and workflows compose those
functions. Introduce a plugin loader only if a concrete extension needs one.

## Implementation order

All 13 scheduled tasks are implemented. PH-08b remains deferred until there is a request
to resume checks across sessions. The table preserves the implementation order and dependencies.

### Verification

| Area | Evidence |
| --- | --- |
| Execution and scoring | [Outcome fixtures](./test/mutations.test.ts), [cross-format scoring](./test/scoring.e2e.test.ts) and [file identity](./test/identity.e2e.test.ts) |
| Isolation and callable checks | [Interruption tests](./test/isolation.e2e.test.ts) and [CLI/MCP parity](./test/mcp.e2e.test.ts) on Windows and Linux with Node 24 |
| Mutation method and coverage | [Measured alternatives and compatibility](./bench/README.md) on Vitest 4 and 5. The Vite transform leaves source files untouched, so no in-place fallback, backup or recovery command is needed. |
| Analysis and extensions | [Survivors, verdicts and operators](./test/analysis.test.ts), [coverage and invalid mutations](./test/coverage.e2e.test.ts) |
| Workflows | [Budget and partial results](./test/isolation.e2e.test.ts). Both profiles also ran against pricing from a packed npm archive using Vitest 5.1.2. |

| Task | Priority | Outcome | Requires |
| --- | --- | --- | --- |
| PH-01a | P0 | Reproduce scoring and execution failures offline | — |
| PH-02a | P0 | Run mutations through the shared Vitest runner | PH-01a |
| PH-02b | P0 | Identify each guard by project-relative file and ID | PH-02a |
| PH-01b | P0 | Publish consistent, versioned scores and diagnostics | PH-01a, PH-02b |
| PH-03a | P0 | Isolate artifacts and protect concurrent callers | PH-02a |
| PH-04 | P1 | Call the same checks from CLI and MCP | PH-01b, PH-03a |
| PH-09 | P1 | Measure in-memory mutations and single-process coverage | PH-03a, PH-01b |
| PH-03b | P1 | Record input fingerprints and verify interruption safety | PH-04, PH-09 |
| PH-05 | P1 | Explain survivors using original-code coverage | PH-02b, PH-03b, PH-04 |
| PH-10 | P1 | Detect stale equivalence verdicts | PH-01b, PH-03b |
| PH-06 | P2 | Select mutation operators independently | PH-01b |
| PH-07 | P2 | Share coverage results across supported runners | PH-02b, PH-04, PH-09 |
| PH-08a | P2 | Run quick and deep checks within a budget | PH-04, PH-05 |
| PH-08b | Deferred | Resume an interrupted workflow on demand | PH-03b, PH-08a |

## Milestone 1 — Trust the evidence

### PH-01a — Build deterministic regression fixtures

- [x] Under `test/`, model a guard failure, all guards passing, timeout, crash, invalid mutant,
  empty and partial results. Include stale output followed by a failed launch. Use a fake process
  or captured results so failures never depend on a real timeout or an ignored `.prophunt/` directory.
- [x] Add a fixed-seed integration case in a temporary project. Keep [pricing](./examples/pricing/README.md)
  for end-to-end behavior. Its observed mutation counts can vary between runs.

**Done when** a clean checkout can reproduce each case independently. The synthetic score fixture
always contains 8 confirmed kills, 3 survivors and 1 empty run. No live pricing test asserts those counts.

### PH-02a — Give every Vitest invocation fresh output

- [x] Replace the private launcher in [mutate.ts](./src/mutate.ts) with [runVitest](./src/vitest-run.ts).
  Use a unique path per invocation, including concurrent calls in the same process. Return exit status,
  signal, elapsed time, stderr and diagnostics for missing or malformed output.
- [x] Use the same documented default seed for the baseline and each mutant unless seeds are supplied.
  Record effective seeds, run count and timeout. Preserve the 60 s mutation timeout and the 600 s
  default for seeds and narrowings. Stop on an unusable baseline.

**Done when** a failed launch after a successful one cannot reuse its data. A failing property with a
valid report retains its counterexample. Replaying recorded options selects the same generated inputs.

### PH-02b — Keep property identity across commands

- [x] Move [loop](./src/vitest-loop.ts) onto the shared runner. Preserve its current lack of a process
  timeout, distinguish unavailable coverage from zero hits and retain coverage on assertion failure.
- [x] Use normalized project-relative file plus property ID throughout selection, report filenames,
  guard matching, displayed labels and [report joins](./src/report.ts). Scope name filters to the
  intended files and check the returned identities against the baseline.

**Done when** `a/pricing.prop.test.ts` and `b/pricing.prop.test.ts` can use identical P1 names
without merging reports or coverage. A failing P1 in the second file cannot kill a mutant guarded
only by the first. Cover the same case in seeds and narrowing reports.

### PH-01b — Score evaluated mutants consistently

- [x] Use one classifier and summary for CLI, Markdown, [MCP](./src/mcp.ts), [HTML](./src/report.ts)
  and the [template](./assets/report.template.html). Keep diagnostics and counts for every outcome.
- [x] Add `schemaVersion` to Prophunt JSON reports and document format changes in a changelog.
  Test unversioned inputs, including legacy `killed (no test ran)` and `killed (timeout/crash)`.
  Mark ambiguous outcomes as excluded. Report unsupported future versions explicitly.

| Evidence | Outcome | Score |
| --- | --- | --- |
| A previously passing, selected guard fails on the mutant in a valid run | Killed | Numerator and denominator |
| All selected guards run and pass, with at least one guard | Survived | Denominator only |
| Test or process exceeds its time limit | Timeout | Excluded, shown separately |
| Process crashes or produces unusable output | Execution error | Excluded |
| Mutated source fails to parse or compile | Invalid mutant | Excluded |
| No guard runs, or guards are missing with no confirmed failure | Incomplete | Excluded |

A timeout can indicate an infinite loop. Report it for investigation without claiming an assertion
caught the mutation. Keep the raw score independent of human equivalence decisions.

**Done when** all outputs show 8/11 evaluated mutants killed and 1 of 12 attempts excluded for
PH-01a's synthetic case. Each excluded outcome has a test. Zero evaluated mutants yields an unavailable score.

### PH-03a — Protect callers during the transition

- [x] Give each invocation a run ID and private working directory. Publish completed artifacts atomically
  and preserve single-run CLI defaults. Allow explicit report selection. Never clear another run's files.
- [x] While mutation edits files in place, coordinate readers and writers across Prophunt processes.
  Serialize conflicting runs or return a clear busy result. Keep the reader protected through report collection.
- [x] Restrict MCP project paths, targets and output locations to configured roots, defaulting to the
  server launch directory. Resolve links before access. Document the scope for multi-project clients.

**Done when** overlapping MCP calls get their own results, a concurrent Prophunt reader never sees
a temporary mutant, and out-of-root requests fail before a write or test launch. Use temporary projects.

### PH-04 — Extract callable checks

- [x] Extract typed functions for `loop`, `mutate`, [seeds](./src/seeds.ts) and [narrow](./src/narrow-check.ts).
  Pass the root and options explicitly. Keep argument parsing, process exits and signal handling in
  the [CLI](./src/bin.ts). Return results and diagnostics to the caller.
- [x] Keep blocking work off the MCP event loop. Return `structuredContent` with an `outputSchema`
  and retain JSON text for existing clients. Remove stdout parsing and filename reconstruction.

**Done when** [CLI](./test/examples.e2e.test.ts) and [MCP](./test/mcp.e2e.test.ts) agree on fixed-seed
results for all four checks, including no narrowings, red properties and execution errors. The host's
arguments, working directory, environment and signal handlers remain unchanged.

### PH-09 — Benchmark two independent experiments

- [x] Measure current `mutate` and `loop` on pricing and a larger fixed fixture. Record tool versions,
  machine, workload, seeds, process starts and median wall time over five runs. Set a time budget
  from this baseline before evaluating the alternatives.
- [x] Try substituting the target through a Vite transform in an isolated run. Test a separate
  optimization for process reuse if startup dominates. Measure source safety and speed independently.
- [x] Try collecting coverage around each property in one Vitest process. Check source maps,
  setup files, failing properties and leakage across tests. Compare with the current runner.

**Done when** each experiment has a recorded adopt or defer decision with timings, correctness checks
and compatibility results for supported Vitest versions on Windows and Linux. Retain a working fallback
where needed. An experiment can finish with no change to the default runner.

### PH-03b — Verify source integrity and recovery

- [x] Record source and property fingerprints, selected guards, effective settings, tool versions
  and completion state per run. Keep the original source fingerprint separate from mutated content.
- [x] Use PH-09's decision to choose the mutation method. For in-memory execution, verify that target
  bytes never change. For any in-place fallback, keep a per-run backup and restore only if the file
  still matches the expected mutant. Preserve conflicting edits.

**Done when** tests cover successful completion, errors, cancellation, forced termination and edits
during execution. If recovery is needed, show the target, backup path, run ID and a tested
`prophunt recover <run-id>` command that refuses to overwrite conflicting edits.

## Milestone 2 — Explain the next action

### PH-05 — Explain surviving mutations

- [x] Match guards and original-code coverage by property identity and compatible input fingerprints.
  Report insufficient evidence for missing or stale data. Distinguish passing guards from properties
  already failing on the original code.
- [x] Show property IDs, location, supporting evidence and a suggested action in JSON, MCP and HTML.
  Label coverage as observed on the original. The mutant may change control flow. Leave equivalence
  and spec-based bug classification to the reviewer.

**Done when** a deterministic fixture based on [pricing](./examples/pricing/pricing.ts) distinguishes
the following cases and suppresses suggestions when the source changes.

| Surviving change | Evidence on the original | Suggested action |
| --- | --- | --- |
| Delete subtotal accumulation | P1 reaches the line and passes | Check a known subtotal to strengthen the oracle |
| Delete the missing-coupon guard | The no-coupon branch is uncovered | Generate a case without a coupon |
| Change the shipping threshold from `>` to `>=` | Only failing P4 reaches the line | Triage P4 against the spec first |

### PH-10 — Preserve trustworthy equivalence decisions

- [x] Replace [line-based verdict lookup](./src/report.ts) with a stable operator ID, relative target
  and fingerprint of the original fragment, replacement and surrounding context. Keep the line as a hint.
- [x] Surface stale, ambiguous and unverified legacy verdicts for review. Document migration from
  `verdicts.json`. Use the same verdict resolution in HTML and MCP.

**Done when** inserting unrelated lines above a unique match preserves its verdict. A changed fragment
or multiple plausible matches trigger review and cannot silently remove a survivor from the findings.

## Milestone 3 — Extend the checks

### PH-06 — Select mutation operators independently

- [x] Extract the [default rules](./src/operators.ts) into pure operators returning stable IDs, source
  ranges and replacements. Preserve `--only` line filtering. Reuse the IDs for PH-10.
- [x] Support per-run operator selection. Expose this option through MCP once PH-04 is available.

**Done when** the default set covers the existing pricing mutations, two identical comparisons
on one line can be mutated separately, and adding a rounding rule needs no execution-loop changes.

### PH-07 — Share coverage results

- [x] Use PH-09's findings to select the collection strategy. Share counts, locations, source text
  and runner metadata across [Vitest](./src/vitest-loop.ts) and [standalone](./src/coverage.ts).
  Document differences in line counting and visibility of uncompiled functions.
- [x] Preserve the standalone entry point for projects without Vitest. Share implementation where
  the experiment demonstrates equivalent behavior.

**Done when** the same renderer and analyzer can read both formats on a shared fixture and distinguish
unavailable data from measured zero. Missing guard identities produce insufficient evidence.

### PH-08a — Run a bounded workflow

- [x] Turn the mechanical steps in [BOOTSTRAP.md](./BOOTSTRAP.md) into quick checks
  (`loop` and a small seed sample) and deep checks (all four commands). Keep each command usable alone.
- [x] Support a time budget and report remaining work, seed-dependent failures and unexplained narrowings.
  Leave oracle design and bug classification to the agent or reviewer.

**Done when** stopping at the budget distinguishes completed, failed, interrupted and skipped work
and lists the next unchecked items.

### PH-08b — Resume a workflow (deferred)

- [ ] Revisit when users need cross-session resume. Define which source, test, dependency,
  configuration and tool changes invalidate each saved result.

**Done when** an interrupted run reuses only compatible completed checks and reruns affected work
after an input change. Missing evidence forces a fresh check.

## Verification for implementation changes

Run `npm run typecheck`, `npm run build` and `npm test` as in [CI](./.github/workflows/ci.yml).
Keep unit fixtures and existing smoke tests in every matrix cell. Run new concurrency and recovery
tests on both operating systems with Node 24. Start the full CLI/MCP parity suite on Linux with
Node 24. Keep timing benchmarks separate from pass/fail CI checks.

Keep P3, P4 and P6 red in pricing. Update tests, the [README](./README.md), the
[pricing example](./examples/pricing/README.md), report changelog and affected screenshots
(including [mutation output](./media/mutate.png)) when behavior or public formats change.
