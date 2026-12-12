// Turn a decoded SmartSpectra `Metrics` message into small plain arrays.
// Pure: no SDK import, so it runs in the renderer, in Node scripts and in tests.

/**
 * SDK timestamps are int64 microseconds. protobufjs may hand them over as a
 * number, a bigint, a numeric string or a Long object. Returns milliseconds.
 * @param {unknown} ts
 * @returns {number | null}
 */
export function toMs(ts) {
  if (ts == null) return null;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts / 1000 : null;
  if (typeof ts === 'bigint') return Number(ts) / 1000;
  if (typeof ts === 'string') {
    const n = Number(ts);
    return Number.isFinite(n) ? n / 1000 : null;
  }
  if (typeof ts === 'object') {
    if (typeof ts.toNumber === 'function') return ts.toNumber() / 1000;
    if ('low' in ts && 'high' in ts) {
      // Long without its prototype (e.g. after structured clone).
      const low = ts.low >>> 0;
      return (ts.high * 2 ** 32 + low) / 1000;
    }
  }
  return null;
}

const seriesOf = (list) =>
  (list ?? [])
    .map((m) => [toMs(m.timestamp), m.value])
    .filter(([t, v]) => t != null && Number.isFinite(v));

/**
 * @typedef {object} Frame
 * @property {Array<[number, number]>} upper  chest trace samples [ms, value]
 * @property {Array<[number, number]>} lower  abdomen trace samples [ms, value]
 * @property {{ t: number, value: number, confidence: number, stable: boolean } | null} rate latest breathing rate
 * @property {Array<[number, boolean]>} talking talking samples [ms, detected]
 * @property {boolean} traceStable whether the latest chest sample is marked stable
 */

/**
 * @param {any} metrics decoded Metrics message (or null)
 * @returns {Frame}
 */
export function extractFrame(metrics) {
  const breathing = metrics?.breathing;
  const upperRaw = breathing?.upperTrace ?? [];
  const rateLast = breathing?.rate?.at(-1);
  return {
    upper: seriesOf(upperRaw),
    lower: seriesOf(breathing?.lowerTrace),
    rate: rateLast
      ? {
          t: toMs(rateLast.timestamp),
          value: rateLast.value,
          confidence: rateLast.confidence,
          stable: !!rateLast.stable,
        }
      : null,
    talking: (metrics?.face?.talking ?? [])
      .map((d) => [toMs(d.timestamp), !!d.detected])
      .filter(([t]) => t != null),
    traceStable: !!upperRaw.at(-1)?.stable,
  };
}
