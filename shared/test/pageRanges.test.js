import { describe, expect, it } from 'vitest';
import { parsePageRanges } from '../src/pageRanges.js';

describe('parsePageRanges', () => {
  it('counts simple ranges and single pages', () => {
    expect(parsePageRanges('1-10, 25-30')).toMatchObject({ ok: true, pageCount: 16, normalized: '1-10, 25-30' });
    expect(parsePageRanges('5')).toMatchObject({ ok: true, pageCount: 1, normalized: '5' });
    expect(parsePageRanges('3, 7, 9-10')).toMatchObject({ ok: true, pageCount: 4 });
  });

  it('merges overlapping ranges before counting (1-10, 5-15 is 15 pages)', () => {
    expect(parsePageRanges('1-10, 5-15')).toMatchObject({ ok: true, pageCount: 15, normalized: '1-15' });
  });

  it('merges duplicates, contained and touching ranges, in any order', () => {
    expect(parsePageRanges('1-10, 1-10')).toMatchObject({ pageCount: 10, normalized: '1-10' });
    expect(parsePageRanges('20-30, 1-100')).toMatchObject({ pageCount: 100, normalized: '1-100' });
    expect(parsePageRanges('11-20, 1-10')).toMatchObject({ pageCount: 20, normalized: '1-20' });
    expect(parsePageRanges('30-40, 1-5, 3')).toMatchObject({ pageCount: 16, normalized: '1-5, 30-40' });
  });

  it('accepts spaces, semicolons and pasted dashes', () => {
    expect(parsePageRanges(' 1 - 10 ; 12–14 ')).toMatchObject({ ok: true, pageCount: 13, normalized: '1-10, 12-14' });
  });

  it('rejects start greater than end', () => {
    expect(parsePageRanges('10-5')).toMatchObject({ ok: false });
    expect(parsePageRanges('10-5').error).toMatch(/first page/);
  });

  it('rejects zero, negatives, decimals, letters and empty input', () => {
    for (const bad of ['0-5', '-3', '1.5-4', 'abc', '1-', '', '  ', ',', '1--5']) {
      expect(parsePageRanges(bad).ok, bad).toBe(false);
    }
  });

  it('checks against the total pages of the book when known', () => {
    expect(parsePageRanges('1-200', { totalPages: 150 })).toMatchObject({ ok: false });
    expect(parsePageRanges('1-150', { totalPages: 150 })).toMatchObject({ ok: true, pageCount: 150 });
  });
});
