import { MAX_PAGE_NUMBER } from './constants.js';

// Parses page ranges like "1-10, 25-30" or "5, 7-9". Overlapping, touching and duplicate ranges are
// merged before counting, so "1-10, 5-15" is 15 pages.
// Returns { ok: true, ranges: [[start, end], ...], pageCount, normalized } or { ok: false, error }.
export function parsePageRanges(input, { totalPages } = {}) {
  if (typeof input !== 'string' || !input.trim()) {
    return { ok: false, error: 'Enter the pages, for example 1-10, 25-30.' };
  }
  const parts = input
    .replace(/[‒-―]/g, '-') // en/em dashes typed or pasted
    .split(/[,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Enter the pages, for example 1-10, 25-30.' };

  const ranges = [];
  for (const part of parts) {
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(part);
    if (!m) return { ok: false, error: `"${part}" is not a page or range. Use numbers like 5 or 1-10.` };
    const start = Number(m[1]);
    const end = m[2] === undefined ? start : Number(m[2]);
    if (start < 1 || end < 1) return { ok: false, error: 'Page numbers start at 1.' };
    if (start > end) return { ok: false, error: `In "${part}" the first page must not be bigger than the last page.` };
    if (end > MAX_PAGE_NUMBER) return { ok: false, error: `Page ${end} is too large.` };
    if (totalPages && end > totalPages) {
      return { ok: false, error: `This book has ${totalPages} pages, so page ${end} does not exist.` };
    }
    ranges.push([start, end]);
  }

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [start, end] of ranges) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }

  const pageCount = merged.reduce((sum, [s, e]) => sum + (e - s + 1), 0);
  const normalized = merged.map(([s, e]) => (s === e ? `${s}` : `${s}-${e}`)).join(', ');
  return { ok: true, ranges: merged, pageCount, normalized };
}
