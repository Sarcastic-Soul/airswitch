// Turn a few practice breaths into a sensitivity setting.
//
// During calibration the switch runs extra sensitive, and each gesture reports its
// peak rise as a multiple of the person's normal rise (`peakRatio`). We set the
// select threshold at a share of their typical deliberate breath, so a slightly
// weaker breath later still counts, but normal breathing stays well below.

import { median } from './stats.js';

export const CALIBRATION_RATIO = 2.2;
export const DEFAULT_RATIO = 3.5;

/**
 * @param {number[]} peakRatios from `gestureEnd` events
 * @param {{ share?: number, min?: number, max?: number }} [opts]
 * @returns {{ ratio: number, typical: number | null, ok: boolean }}
 */
export function ratioFromPeaks(peakRatios, { share = 0.55, min = 2.5, max = 6 } = {}) {
  const good = peakRatios.filter((r) => Number.isFinite(r) && r > 0);
  if (good.length === 0) return { ratio: DEFAULT_RATIO, typical: null, ok: false };
  const typical = median(good);
  const ratio = Math.min(max, Math.max(min, typical * share));
  // If their deliberate breath is barely bigger than normal breathing, warn the helper.
  return { ratio: Math.round(ratio * 4) / 4, typical, ok: typical >= min / share };
}
