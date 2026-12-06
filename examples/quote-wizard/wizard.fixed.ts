// The system under test: a small 4-step "car insurance quote" wizard, framework-free.
// In a real app this would sit inside a Vue composable; validation uses the synthetic rules in validators.ts.
// Plain top-level functions instead of a class on purpose: V8 does not report class methods that were never
// called, so their branches would silently drop out of the coverage report (see README).
// Same as wizard.ts with all three planted bugs fixed (marked FIXED). Run with --fixed to see the suites pass
// and to compare what each approach covers on correct code.
import { isVinFormat, isVinLength, hasNoVinForbiddenLetters, validateAge, validateEmailInput, validatePhoneStart } from './validators.ts';

export type Step = 'car' | 'driver' | 'contacts' | 'review' | 'submitting' | 'done' | 'failed' | 'blocked';
export type Field = 'vin' | 'birth' | 'email' | 'phone';
export const MAX_ATTEMPTS = 3;
const ORDER: Step[] = ['car', 'driver', 'contacts', 'review'];

export interface Wizard {
  step: Step;
  data: Record<Field, string>;
  errors: string[];
  attempts: number;
  /** Set when the user jumps back from review to fix something: "next" then returns to review. */
  editing: boolean;
  today: Date;
}

export function createWizard(today: Date): Wizard {
  return { step: 'car', data: { vin: '', birth: '', email: '', phone: '' }, errors: [], attempts: 0, editing: false, today };
}

export function setField(w: Wizard, field: Field, value: string) {
  w.data[field] = value;
}

export function next(w: Wizard) {
  if (!ORDER.includes(w.step) || w.step === 'review') return;
  w.errors = validate(w, w.step);
  if (w.errors.length) return;
  // FIXED 1: validate first, then return to review when editing.
  if (w.editing) { w.editing = false; w.step = 'review'; return; }
  w.step = ORDER[ORDER.indexOf(w.step) + 1];
}

export function back(w: Wizard) {
  if (w.editing) return; // while fixing a step from review, only "next" (back to review) is offered
  const i = ORDER.indexOf(w.step);
  if (i > 0) { w.step = ORDER[i - 1]; w.errors = []; }
}

export function edit(w: Wizard, step: 'car' | 'driver' | 'contacts') {
  if (w.step !== 'review') return;
  w.editing = true;
  w.step = step;
}

export function submit(w: Wizard) {
  if (w.step !== 'review') return;
  w.attempts++;
  w.step = 'submitting';
}

/** The server answered the submit request. */
export function serverResponded(w: Wizard, ok: boolean) {
  if (w.step !== 'submitting') return;
  w.step = ok ? 'done' : 'failed';
}

export function retry(w: Wizard) {
  if (w.step !== 'failed') return;
  // FIXED 2: `>=`, blocked after the 3rd attempt.
  if (w.attempts >= MAX_ATTEMPTS) { w.step = 'blocked'; return; }
  w.attempts++;
  w.step = 'submitting';
}

export function validate(w: Wizard, step: Step): string[] {
  const e: string[] = [];
  const { vin, birth, email, phone } = w.data;
  if (step === 'car') {
    if (!vin) e.push('vin.required');
    else if (!isVinLength(vin)) e.push('vin.length');
    else if (!isVinFormat(vin)) e.push('vin.format');
    else if (!hasNoVinForbiddenLetters(vin)) e.push('vin.forbidden'); // FIXED 3
  }
  if (step === 'driver') {
    if (!birth) e.push('birth.required');
    else if (!validateAge(birth, { minDate: yearsAgo(w.today, 80), maxDate: yearsAgo(w.today, 18) })) e.push('birth.age');
  }
  if (step === 'contacts') {
    if (!validateEmailInput(email)) e.push('email.format');
    if (!/^\d{8}$/.test(phone)) e.push('phone.length');
    else if (!validatePhoneStart(phone)) e.push('phone.start');
  }
  return e;
}

const yearsAgo = (d: Date, n: number) => new Date(d.getFullYear() - n, d.getMonth(), d.getDate());
