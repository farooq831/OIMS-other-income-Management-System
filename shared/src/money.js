// All money is whole paisa (integers). These helpers only convert for display and input.

const groupThousands = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export function formatPaisa(paisa, { symbol = true } = {}) {
  if (paisa == null || paisa === '') return '';
  const value = BigInt(paisa);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const rupees = groupThousands((abs / 100n).toString());
  const cents = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${symbol ? 'Rs ' : ''}${rupees}.${cents}`;
}

// "12", "12.5", "1,250.75" -> integer paisa. Returns null when the text is not a valid amount.
export function parseRupeesToPaisa(text) {
  if (typeof text === 'number') text = String(text);
  if (typeof text !== 'string') return null;
  const clean = text
    .trim()
    .replace(/^rs\.?\s*/i, '')
    .replace(/,/g, '');
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(clean);
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] || '0').padEnd(2, '0'));
}

export function multiplyPaisa(pages, ratePaisa) {
  const result = pages * ratePaisa;
  if (!Number.isSafeInteger(result)) throw new RangeError('Amount is too large');
  return result;
}
