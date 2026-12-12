/**
 * Linear-interpolated percentile of a list of numbers. Does not mutate `values`.
 * @param {number[]} values
 * @param {number} p 0..100
 * @returns {number} NaN for an empty list
 */
export function percentile(values, p) {
  if (values.length === 0) return Number.NaN;
  const sorted = values.toSorted((a, b) => a - b);
  const pos = (Math.min(Math.max(p, 0), 100) / 100) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** @param {number[]} values */
export const median = (values) => percentile(values, 50);
