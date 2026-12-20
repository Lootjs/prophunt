# Runner experiments (PH-09)

## Reproduce

Run `node bench/baseline.mjs` from the checkout. Pass a directory containing the original
`src/` from b4b8421 as an argument for the disk baseline. Both variants work on disposable
copies of pricing. Run `node bench/trials.mjs` for the two one-process experiments. Timings
and experiment results go under the printed `.prophunt/` directory. Keep both scripts outside CI.

The rules were set before comparing implementations. Accept at most 10% extra median time for
source isolation. Require at least 25% less time to consider process reuse or one-process coverage.
Correct attribution, matching locations, worker isolation and source integrity take precedence.

## Measurements

Windows x64 10.0.26300, Intel Core i9-14900KF, Node 24.11.0, Vitest 4.1.12 and fast-check 4.11.0.
Each row shows five wall times at 200 cases per property and seed 11. The larger fixture adds
12 comparisons and their properties to pricing. Starts count Vitest instances, excluding child
workers. Some runs overlapped other local work. Treat small differences as noise.

| Workload | Mode | Starts | Samples (ms) | Median (ms) |
| --- | --- | ---: | --- | ---: |
| 7 properties | Original loop | 8 | 8471, 8402, 8228, 8268, 8249 | 8268 |
| 7 properties | Shared runner | 8 | 8308, 8327, 8296, 8245, 8317 | 8308 |
| 7 properties | Inspector setup | 1 | 1169, 1138, 1141, 1134, 1167 | 1141 |
| 19 properties | Original loop | 20 | 20986, 21224, 20736, 21026, 21419 | 21026 |
| 19 properties | Shared runner | 20 | 21088, 20927, 21310, 21174, 20860 | 21088 |
| 19 properties | Inspector setup | 1 | 1212, 1192, 1198, 1181, 1177 | 1192 |
| 12 mutants | Original disk rewrite | 13 | 11485, 11627, 11557, 11376, 11535 | 11535 |
| 12 mutants | Isolated transform | 13 | 12852, 12339, 12147, 11856, 12136 | 12147 |
| 12 mutants | Reuse Vitest | 1 | 5022, 4782, 4832, 4905, 4993 | 4905 |
| 24 mutants | Original disk rewrite | 25 | 23114, 22399, 21992, 22300, 22231 | 22300 |
| 24 mutants | Isolated transform | 25 | 24176, 23701, 23430, 23678, 23403 | 23678 |
| 24 mutants | Reuse Vitest | 1 | 9181, 9540, 9536, 9315, 9437 | 9437 |

The first baseline used seed 5858. On pricing, changing the integer check allowed a very large
fractional input from P7 through to array allocation. A worker reported a fatal heap error and
left zero assertions. We discarded the timing comparison and reran both implementations with seed 11.
An empty report must never improve the score.

## Compatibility and decisions

Windows x64 and an offline Debian x64 guest under QEMU ran Node 24.11.0. The Linux checks cover
compatibility only. The emulated machine's wall times are excluded from the table.

| Platform | Vitest | Vitest coverage P1 | Line 17 transform | Inspector setup | Reuse on pricing |
| --- | --- | --- | --- | --- | --- |
| Windows | 4.1.12 | 1/6 functions | P2 kill, one survivor | 7 properties | 12 transforms |
| Windows | 5.1.2 | 1/6 functions | P2 kill, one survivor | 7 properties | 12 transforms |
| Debian | 4.1.12 | 1/6 functions | P2 kill, one survivor | 7 properties | 12 transforms |
| Debian | 5.1.2 | 1/6 functions | P2 kill, one survivor | 7 properties | 12 transforms |

- **Adopt isolated Vite transforms.** The medians were 5.3% and 6.2% above disk mutation.
  The target bytes remained unchanged. Vitest 5 initially reused a transformed module across edits.
  Disable its persistent module cache in the mutation process and require a transform receipt.
  If a project bypasses the hook, report an execution error. Do not fall back to modifying user files.
- **Defer process reuse.** The five trials agreed with the fresh-process killer lists, including
  P5 and P7 on the line 36 negation. The prototype lacks per-mutant process timeouts and crash
  recovery. Reusing a process after a broken edit needs those guarantees before adoption.
- **Defer inspector coverage in Vitest.** The setup hook captured failing P3, P4 and P6. Function
  names mapped to lines 10, 16, 25 and 35, with no calls leaking from P1 to P2. But P1 reported
  1/5 functions, 2/3 branches and 21/41 lines against Vitest's 1/6, 0/10 and 5/19. The missing
  anonymous function and differing V8 block counts would change the gaps shown to agents.
  Keep native Vitest coverage and the standalone inspector collector.
