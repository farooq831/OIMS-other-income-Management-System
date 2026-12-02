import { multiplyPaisa } from './money.js';

// The student pays a whole multiple of Rs 10 (no coins to give back): the page price is rounded UP.
// 23 -> 30, 45 -> 50, 70 -> 70.
export const ROUNDING_STEP_PAISA = 1000;
export const roundUpToStep = (paisa) => Math.ceil(paisa / ROUNDING_STEP_PAISA) * ROUNDING_STEP_PAISA;

// Works out one order line. The price floor (never below the vendor cost of the line) applies to
// everyone, including campus admins. Returns { ok, standardAmountPaisa, amountPaisa, vendorCostPaisa,
// overridden, error }.
export function priceLine({ pageCount, studentRatePaisa, vendorRatePaisa, overrideAmountPaisa = null }) {
  const standardAmountPaisa = multiplyPaisa(pageCount, studentRatePaisa);
  const vendorCostPaisa = multiplyPaisa(pageCount, vendorRatePaisa);
  const overridden = overrideAmountPaisa != null && overrideAmountPaisa !== standardAmountPaisa;
  const amountPaisa = overridden ? overrideAmountPaisa : standardAmountPaisa;
  const base = { standardAmountPaisa, amountPaisa, vendorCostPaisa, overridden };
  if (!Number.isSafeInteger(amountPaisa) || amountPaisa <= 0) {
    return { ok: false, ...base, error: 'The price must be more than zero.' };
  }
  if (amountPaisa < vendorCostPaisa) {
    return { ok: false, ...base, error: 'The price cannot be lower than what the printer charges us for these pages.' };
  }
  return { ok: true, ...base };
}
