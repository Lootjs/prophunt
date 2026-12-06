// A small synthetic checkout module: the target of the example properties.
// The spec in README.md is the oracle. The code has bugs on purpose; README.md lists them at the end.

export type Item = { sku: string; unitCents: number; qty: number };
export type Coupon = { kind: 'percent'; percent: number } | { kind: 'fixed'; cents: number };

export const FREE_SHIPPING_FROM = 5000;
export const SHIPPING_CENTS = 499;

export function subtotal(items: Item[]): number {
  let sum = 0;
  for (const item of items) sum += item.unitCents * item.qty;
  return sum;
}

export function discount(sub: number, coupon?: Coupon): number {
  if (!coupon) return 0;
  if (coupon.kind === 'percent') {
    const percent = Math.min(100, Math.max(0, coupon.percent));
    return Math.round((sub * percent) / 100);
  }
  return coupon.cents;
}

export function shipping(afterDiscount: number): number {
  return afterDiscount > FREE_SHIPPING_FROM ? 0 : SHIPPING_CENTS;
}

export function total(items: Item[], coupon?: Coupon): number {
  const sub = subtotal(items);
  const after = sub - discount(sub, coupon);
  return after + shipping(after);
}

export function splitEvenly(totalCents: number, n: number): number[] {
  if (!Number.isInteger(n) || n < 1) throw new RangeError('n must be a positive integer');
  const base = Math.floor(totalCents / n);
  const parts = Array.from({ length: n }, () => base);
  parts[n - 1] += totalCents - base * n;
  return parts;
}
