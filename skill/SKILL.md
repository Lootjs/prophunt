---
name: prophunt
description: Find bugs with property-based tests (fast-check + vitest) driven by coverage and mutation reports. Use when asked to write property-based tests, find edge-case bugs in a module, check how strong existing property tests are, or run prophunt.
---

# prophunt

prophunt runs fast-check properties written as vitest tests and tells you, as JSON, what each property never reached
(`loop`), which planted mutations it misses (`mutate`), whether it depends on the seed (`seeds`) and whether each
narrowing is needed (`narrow`).

Follow the workflow in [BOOTSTRAP.md](BOOTSTRAP.md) step by step. The short version:

1. Read the contract of the target (docs, JSDoc, types), never its implementation, and list properties P1..Pn.
2. Write them with `prop('P<n> name', ['path/to/target.ts'], fc.property(...))` from `prophunt`.
3. `npx prophunt loop <files>`: close the gaps in `.prophunt/vitest/summary.json` by changing generators.
4. `npx prophunt mutate <target> <files>`: for every survivor, argue equivalence or add a plant / a stronger oracle.
5. Triage red properties: bug, question, or wrong property. Never weaken a property to make it green.
6. `npx prophunt seeds <files>` and `npx prophunt narrow <files>`.
7. Report findings, coverage, mutation score, narrowings, and what was not checked.

Never edit the code under test. If prophunt is not installed: `npm i -D prophunt fast-check vitest @vitest/coverage-v8`.
