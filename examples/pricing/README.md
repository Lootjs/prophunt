# Example: checkout pricing (synthetic)

`pricing.ts` is a small checkout module written for this example. The properties in `pricing.prop.test.ts` take their
oracle from the spec below, not from the code.

## Spec

- **S1** `subtotal(items)` is the sum of `unitCents × qty`.
- **S2** A percent coupon takes `percent`% of the subtotal, rounded to the nearest cent. `percent` is clamped to 0..100.
- **S3** A fixed coupon takes `cents` off, but never more than the subtotal: the amount after the discount is never below 0.
- **S4** Shipping is free for orders of 50.00 (5000 cents) or more after the discount, otherwise 4.99.
- **S5** `splitEvenly(total, n)` splits a total into `n` non-negative parts that sum to it exactly and differ by at most
  1 cent. `n` must be a positive integer, otherwise it throws `RangeError`.

## Try it

```sh
npx vitest run examples/pricing                 # P3, P4, P6 are red: the planted bugs below
npx prophunt loop examples/pricing --seed 11    # per property: what in pricing.ts it never reached
npx prophunt seeds examples/pricing             # all properties on 13 seeds
npx prophunt narrow examples/pricing            # N-half-cent must be NEEDED
npx prophunt mutate examples/pricing/pricing.ts examples/pricing
npx prophunt run examples/pricing/pricing.prop.ts   # standalone runner
```

Observed with Vitest 4.1.12 and fast-check 4.11.0, with seed 11 for coverage and mutation checks:

- `loop`: the union over all properties says `total()` is never called and the "no coupon" branch of `discount`
  is never taken. No property covers them yet.
- `mutate` reported 9 confirmed kills, 3 survivors and no excluded attempts in this run.
  Counts can change with the seed and run settings. The survivors illustrate three different findings.
  - deleting the loop body of `subtotal` survives: P1 checks only additivity, and a constant 0 is additive too.
    A weak oracle; the fix is a property with a known answer (one item gives `unitCents × qty`).
  - deleting `if (!coupon) return 0` survives: the same gap that `loop` showed.
  - `>` → `>=` in `shipping` survives because P4, the only property on `shipping`, is red on the original code
    and so is not used as a guard.
- `seeds`: P3, P4 and P6 are red on all 13 seeds, the rest green on all, none seed-dependent.
- `narrow`: `N-half-cent` is NEEDED. Widened to 0, P2 goes red on `[1, 1]` (1% of 1 cent rounds to 0).
- P4 finds the boundary bug only because of the plant `4999 / 5000 / 5001` in its generator. Without the plant P4 is
  green on all 13 seeds, while both branches of `shipping` are still covered.

## Planted bugs (spoilers)

1. S3: a fixed coupon is not capped at the subtotal (`discount` returns `coupon.cents`). P3 is red.
2. S4: `shipping` uses `>` instead of `>=`, so exactly 50.00 pays shipping. P4 is red.
3. S5: `splitEvenly` puts the whole remainder into the last part (`splitEvenly(5, 3)` = `[1, 1, 3]`). P6 is red.
