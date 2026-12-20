# Report changes

## Schema 1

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
