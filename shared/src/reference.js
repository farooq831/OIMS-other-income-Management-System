// A bank reference is the same transfer however it is typed: capitals or small letters, with or without spaces and
// dashes, full-width digits, or invisible characters. Every module uses this one rule, so one transfer can never be
// used twice by changing how it is written.
export const bankReferenceKey = (reference) => {
  if (typeof reference !== 'string') return '';
  return reference
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[\s\p{Cc}\p{Cf}\p{Z}-]/gu, '');
};

// What may be typed in a bank reference box: plain letters, numbers and the usual separators.
export const BANK_REFERENCE_PATTERN = /^[A-Za-z0-9 _.\-/#:]+$/;
