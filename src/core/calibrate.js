// Turn a few practice breaths into a sensitivity setting.
//
// During calibration the switch runs extra sensitive, and each gesture reports its
// peak rise as a multiple of the person's normal rise (`peakRatio`). We set the
// select threshold at a share of their typical deliberate breath, so a slightly
// weaker breath later still counts, but normal breathing stays well below.
// The same breaths set the "too big" limit: movements, coughs and drinking peak far
// above a deliberate breath (in a home test, 13-50x normal against 4-7x for breaths).
// The limit stays generous (at least 16x): people breathe harder on the board than in
// setup, and a lost real breath costs more than a stray select, which Undo fixes. Most
// big movements are already held by the SDK's talking and picture checks.

import { median } from './stats.js';

export const CALIBRATION_RATIO = 2.2;
export const DEFAULT_RATIO = 3.5;
export const DEFAULT_MAX_PEAK = 18;
export const MIN_MAX_PEAK = 16;

/**
 * @param {number[]} peakRatios from `gestureEnd` events
 * @param {{ share?: number, min?: number, max?: number, bigFactor?: number }} [opts]
 * @returns {{ ratio: number, maxPeak: number, typical: number | null, ok: boolean }}
 */
export function ratioFromPeaks(peakRatios, { share = 0.55, min = 2.5, max = 6, bigFactor = 3.5 } = {}) {
  const good = peakRatios.filter((r) => Number.isFinite(r) && r > 0);
  if (good.length === 0) return { ratio: DEFAULT_RATIO, maxPeak: DEFAULT_MAX_PEAK, typical: null, ok: false };
  const typical = median(good);
  const ratio = Math.min(max, Math.max(min, typical * share));
  const maxPeak = Math.round(Math.min(30, Math.max(MIN_MAX_PEAK, typical * bigFactor)));
  // If their deliberate breath is barely bigger than normal breathing, warn the helper.
  return { ratio: Math.round(ratio * 4) / 4, maxPeak, typical, ok: typical >= min / share };
}
