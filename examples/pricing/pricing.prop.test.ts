// Properties for pricing.ts. The oracle is the spec in README.md (S1..S5), not the code.
//   P1 S1 subtotal is additive over concatenated carts.
//   P2 S2 a percent coupon takes percent% of the subtotal, rounded to the cent.
//      Narrowing N-half-cent: rounding to the cent allows an error of up to half a cent. Widened to 0, P2 must go red.
//   P3 S3 the amount after a fixed coupon never goes below 0. RED: finding.
//   P4 S4 shipping is free from 50.00 on. The generator has a plant: the boundary 4999/5000/5001.
//      Without it random amounts almost never hit exactly 5000 and the property stays green. RED: finding.
//   P5 S5 splitEvenly returns n non-negative parts that sum to the total.
//   P6 S5 the parts differ by at most 1 cent. RED: finding.
//   P7 S5 splitEvenly rejects n that is not a positive integer.
// Run: `npx vitest run examples/pricing`, then `npx prophunt loop examples/pricing`, `seeds`, `narrow`, `mutate`.
import fc from 'fast-check';
import { expect } from 'vitest';
import { prop, narrow } from 'prophunt';
import { subtotal, discount, shipping, splitEvenly, FREE_SHIPPING_FROM, SHIPPING_CENTS, type Item } from './pricing.ts';

const TARGET = ['examples/pricing/pricing.ts'];

const item: fc.Arbitrary<Item> = fc.record({
  sku: fc.stringMatching(/^[A-Z]{3}-\d{3}$/),
  unitCents: fc.integer({ min: 0, max: 100_000 }),
  qty: fc.integer({ min: 0, max: 20 }),
});
const cart = fc.array(item, { maxLength: 10 });
const cents = fc.integer({ min: 0, max: 1_000_000 });

prop('P1 subtotal is additive', TARGET, fc.property(cart, cart, (a, b) => {
  expect(subtotal([...a, ...b])).toBe(subtotal(a) + subtotal(b));
}));

prop('P2 percent coupon takes percent% of the subtotal', TARGET,
  fc.property(cents, fc.integer({ min: 0, max: 100 }), (sub, percent) => {
    const exact = (sub * percent) / 100;
    expect(Math.abs(discount(sub, { kind: 'percent', percent }) - exact)).toBeLessThanOrEqual(narrow('N-half-cent', 0.5, 0));
  }));

prop('P3 a fixed coupon never takes the amount below 0', TARGET, fc.property(cents, cents, (sub, off) => {
  expect(sub - discount(sub, { kind: 'fixed', cents: off })).toBeGreaterThanOrEqual(0);
}));

// plant: the exact boundary, which a uniform generator over 0..1 000 000 hits about once in a million runs
const amount = fc.oneof(cents, fc.constantFrom(FREE_SHIPPING_FROM - 1, FREE_SHIPPING_FROM, FREE_SHIPPING_FROM + 1));
prop('P4 shipping is free from 50.00 on', TARGET, fc.property(amount, (after) => {
  expect(shipping(after)).toBe(after >= FREE_SHIPPING_FROM ? 0 : SHIPPING_CENTS);
}));

const parts = fc.integer({ min: 1, max: 12 });
prop('P5 splitEvenly returns n non-negative parts summing to the total', TARGET, fc.property(cents, parts, (t, n) => {
  const r = splitEvenly(t, n);
  expect(r).toHaveLength(n);
  expect(r.every((p) => p >= 0)).toBe(true);
  expect(r.reduce((s, p) => s + p, 0)).toBe(t);
}));

prop('P6 splitEvenly parts differ by at most 1 cent', TARGET, fc.property(cents, parts, (t, n) => {
  const r = splitEvenly(t, n);
  expect(Math.max(...r) - Math.min(...r)).toBeLessThanOrEqual(1);
}));

prop('P7 splitEvenly rejects n that is not a positive integer', TARGET,
  fc.property(cents, fc.oneof(fc.integer({ max: 0 }), fc.double({ noInteger: true })), (t, n) => {
    expect(() => splitEvenly(t, n)).toThrow(RangeError);
  }));
