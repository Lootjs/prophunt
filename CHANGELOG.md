# Changelog

## [0.2.0](https://github.com/Lootjs/prophunt/releases/tag/v0.2.0) — 2026-12-20

Prophunt now runs mutations in memory and explains why a property may have missed a change.
The CLI and MCP share the same checks and scoring rules.

### Added

- Run `prophunt quick test/` for coverage and a small seed sample, or
  `prophunt deep test/ --target src/cart.ts` for all four checks. Set `--budget-ms` to limit
  elapsed time and inspect `.prophunt/workflow.json` for findings and unfinished work.
- Run `loop` before `mutate` to get suggestions for survivors in JSON, MCP and HTML.
  The analysis uses coverage on the original source and flags missing or stale evidence.
- Select mutation operators with `--operators` or the MCP `operators` input. Each check
  keeps its own reports under `.prophunt/runs/<run-id>/`.

### Changed and fixed

- Each mutant runs in a fresh Vitest process with a Vite transform. Source files stay untouched.
  The mutation baseline and edits use seed 11 and 200 cases by default.
- Only a previously passing guard can confirm a kill. The score excludes timeouts, invalid edits,
  execution errors and incomplete runs. An empty denominator produces an unavailable score.
- Properties with the same ID in different directories keep separate coverage and mutation results.
- MCP tools default to the server's launch directory. Set `PROPHUNT_ROOTS` to allow additional
  trusted project directories. Separate paths with `;` on Windows or `:` elsewhere.
- The installation test accepts both Windows and Unix line endings in the bundled skill.

### Report schema 1 and migration

- Prophunt reports carry `schemaVersion: 1`. The HTML reader accepts unversioned reports and
  reports unsupported versions explicitly. Raw Vitest and V8 files keep their upstream formats.
- The four checks return the same results to CLI and MCP callers. MCP also returns JSON text for
  older clients. The compact `property` label now includes directories. Use `key` for joins.
- Coverage summaries contain a snapshot of per-property `reports`. Individual report filenames
  use a digest of the key. Read `coverageAvailable` and diagnostics before interpreting missing lines.
- Mutation reports include settings, inputs, guards, each edit's source range and fingerprint,
  execution diagnostics, a summary and suggestions for survivors. Only `killed` and `SURVIVED`
  enter the raw denominator. Old `killed (no test ran)` records become incomplete and ambiguous
  `killed (timeout/crash)` records become execution errors. Exclusions yield exit code 1.
- To migrate a line-only verdict, rerun the checks, verify the original fragment and its replacement,
  and copy the current `operatorId` and `fingerprint` into the existing entry. Keep the target and note.
  The line number is a display hint. Review warnings before reusing decisions.

[Full comparison with v0.1.0](https://github.com/Lootjs/prophunt/compare/v0.1.0...v0.2.0)
