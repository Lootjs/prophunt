// Bridges the abstract model events to concrete user input.
// fixed: one hand-picked value per event, like a typical model-based test.
// arbitraries: fast-check generators, with an independent oracle saying which model event a value is.
import fc from 'fast-check';
import { isVinFormat, isVinLength, hasNoVinForbiddenLetters, validateAge, validateEmailInput, validatePhoneStart } from './validators.ts';

export const TODAY = new Date(2026, 11, 4);

export const fixed = {
  VIN_VALID: '1HGCM82633A004352',
  VIN_INVALID: 'ABC123',
  BIRTH_VALID: '1990-05-17',
  BIRTH_INVALID: '2015-01-01',
  CONTACTS_VALID: { email: 'loot@example.com', phone: '55123456' },
  CONTACTS_INVALID: { email: 'not-an-email', phone: '55123456' },
};

// ---- oracles: which model event a concrete value is. They reuse the rules from validators.ts on purpose:
// here we test the flow wiring, not the rules.
export const vinIsValid = (v: string) => isVinLength(v) && isVinFormat(v) && hasNoVinForbiddenLetters(v);
export const birthIsValid = (b: string) =>
  !!b && validateAge(b, { minDate: yearsAgo(80), maxDate: yearsAgo(18) });
export const contactsAreValid = (c: { email: string; phone: string }) =>
  validateEmailInput(c.email) && /^\d{8}$/.test(c.phone) && validatePhoneStart(c.phone);
const yearsAgo = (n: number) => new Date(TODAY.getFullYear() - n, TODAY.getMonth(), TODAY.getDate());

// ---- generators: mix of valid and the different ways to be invalid
export const vinArb = fc.oneof(
  fc.stringMatching(/^[A-HJ-NPR-Z0-9]{17}$/),
  fc.stringMatching(/^[A-Z0-9]{17}$/), // may contain I, O, Q
  fc.stringMatching(/^[A-Z0-9 -]{15,19}$/),
  fc.constant(''),
);
export const birthArb = fc.oneof(
  fc.date({ min: new Date(1930, 0, 1), max: new Date(2026, 11, 31), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10)),
  fc.constantFrom('', 'yesterday', '1990-13-45'),
);
// v1, the naive generator: the coverage report showed CONTACTS_VALID was never produced
// (fc.emailAddress() is RFC-wide and the rule in validators.ts is stricter; and only 4 of 10 first digits are allowed).
export const contactsArbV1 = fc.record({
  email: fc.oneof(fc.emailAddress(), fc.string()),
  phone: fc.oneof(fc.stringMatching(/^\d{8}$/), fc.stringMatching(/^\d{6,9}$/)),
});
// v2, rewritten after that report: an explicit "valid" shape next to the noisy ones.
export const contactsArb = fc.record({
  email: fc.oneof(fc.stringMatching(/^[a-z0-9]{1,10}@[a-z0-9]{1,10}\.[a-z]{2,4}$/), fc.emailAddress(), fc.string()),
  phone: fc.oneof(fc.stringMatching(/^[3567]\d{7}$/), fc.stringMatching(/^\d{6,9}$/)),
});
