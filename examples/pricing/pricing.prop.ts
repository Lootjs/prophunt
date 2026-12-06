// The same idea through the standalone runner (no vitest): `npx prophunt run examples/pricing/pricing.prop.ts`
// In your project: import { prop } from 'prophunt/standalone'. Here the source is imported directly, so the
// runner of this repo (src/) and the property share one registry.
import fc from 'fast-check';
import { prop } from '../../src/standalone.ts';
import { subtotal, splitEvenly } from './pricing.ts';

const TARGET = ['examples/pricing/pricing.ts'];

prop('subtotal of one item is unit × qty', TARGET,
  fc.property(fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 0, max: 20 }), (unitCents, qty) =>
    subtotal([{ sku: 'ABC-001', unitCents, qty }]) === unitCents * qty));

prop('splitEvenly parts differ by at most 1 cent', TARGET,
  fc.property(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 1, max: 12 }), (t, n) => {
    const r = splitEvenly(t, n);
    return Math.max(...r) - Math.min(...r) <= 1;
  }));
