// Synthetic validation rules for the wizard demo. Small on purpose: the demo tests the flow wiring, not the rules.

export const VIN_LENGTH = 17;
/** Letters and digits only, at least one of each. */
export const isVinFormat = (value: string): boolean => /^[a-z0-9]+$/i.test(value) && /[a-z]/i.test(value) && /\d/.test(value);
export const isVinLength = (value: string): boolean => value.length === VIN_LENGTH;
/** VINs never use the letters I, O and Q. */
export const hasNoVinForbiddenLetters = (value: string): boolean => !/[ioq]/i.test(value);

/** Empty means "not filled yet" and passes; an unparsable date fails; otherwise the date must be within the limits. */
export function validateAge(birth: string, limits: { minDate?: Date; maxDate?: Date }): boolean {
  if (!birth) return true;
  const date = new Date(birth);
  if (Number.isNaN(date.getTime())) return false;
  if (limits.minDate && date < limits.minDate) return false;
  return !(limits.maxDate && date > limits.maxDate);
}

/** Stricter than RFC 5322: a letter or digit first, then letters, digits and . _ + -, no "..", a 2+ letter TLD. */
export const validateEmailInput = (email: string): boolean =>
  /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._+-]{0,63}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/.test(email);

/** Mobile numbers in this demo start with 3, 5, 6 or 7. */
export const validatePhoneStart = (phone: string, validStart: string[] = ['3', '5', '6', '7']): boolean =>
  validStart.includes(phone.charAt(0));
