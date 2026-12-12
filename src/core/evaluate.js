// Score a recorded session against what the person was asked to do.
// Pure: used by scripts/analyse.mjs and the tests.

import { createBreathSwitch, createTalkingGate } from './breath-switch.js';

/**
 * The recording plan in docs/RECORDING.md. Times are seconds from the start of the video.
 */
export const DEFAULT_PROTOCOL = Object.freeze({
  gestureStartS: 40,
  gestureCount: 20,
  gestureIntervalS: 4,
  segments: Object.freeze([
    { name: 'still (warm-up)', fromS: 0, toS: 40, expectSelects: false },
    { name: 'deliberate breaths', fromS: 40, toS: 120, expectSelects: true },
    { name: 'talking', fromS: 120, toS: 150, expectSelects: false },
    { name: 'moving', fromS: 150, toS: 170, expectSelects: false },
    { name: 'still, sighs and yawns', fromS: 170, toS: 200, expectSelects: false },
  ]),
});

/** @param {typeof DEFAULT_PROTOCOL} protocol */
export const expectedGestureTimes = (protocol) =>
  Array.from({ length: protocol.gestureCount }, (_, i) => protocol.gestureStartS + i * protocol.gestureIntervalS);

/**
 * Greedy one-to-one matching of detections to expected times.
 * @param {number[]} detected seconds
 * @param {number[]} expected seconds
 * @param {number} toleranceS
 */
export function matchGestures(detected, expected, toleranceS = 1.5) {
  const free = new Set(detected.map((_, i) => i));
  const pairs = [];
  const misses = [];
  for (const e of expected) {
    let best = -1;
    let bestGap = Infinity;
    for (const i of free) {
      const gap = Math.abs(detected[i] - e);
      if (gap <= toleranceS && gap < bestGap) {
        best = i;
        bestGap = gap;
      }
    }
    if (best >= 0) {
      free.delete(best);
      pairs.push({ expected: e, detected: detected[best], offsetS: detected[best] - e });
    } else {
      misses.push(e);
    }
  }
  return { pairs, misses, extras: [...free].map((i) => detected[i]).sort((a, b) => a - b) };
}

/**
 * Replay a parsed session log through the breath switch.
 * @param {any[]} entries from parseSessionLog
 * @param {object} [opts]
 * @param {import('./breath-switch.js').BreathSwitchOptions} [opts.switchOptions]
 * @param {boolean} [opts.useTalking=true]   block selects while talking
 * @param {boolean} [opts.useValidation=true] block selects while the SDK reports a framing problem
 */
export function replaySession(entries, { switchOptions = {}, useTalking = true, useValidation = true, talkingBridgeMs } = {}) {
  const sw = createBreathSwitch(switchOptions);
  const talking = createTalkingGate(talkingBridgeMs == null ? {} : { bridgeMs: talkingBridgeMs });
  let validationOk = true;

  // Time zero = the earliest SDK timestamp in the log (the first video frame for video files).
  let origin = Infinity;
  for (const e of entries) {
    if ((e.k === 'm' || e.k === 'v') && Number.isFinite(e.at)) origin = Math.min(origin, e.at);
    if (e.k === 'm') for (const [t] of e.upper ?? []) origin = Math.min(origin, t);
  }
  if (!Number.isFinite(origin)) origin = 0;

  const trace = [];
  const events = [];
  for (const e of entries) {
    if (e.k === 'v') validationOk = e.code === 0;
    if (e.k !== 'm') continue;
    for (const [t, d] of e.talking ?? []) talking.update(t, d);
    for (const [t, v] of e.upper ?? []) {
      const suppress = useTalking && talking.isActive(t) ? 'talking' : useValidation && !validationOk ? 'framing' : null;
      for (const ev of sw.push(t, v, { suppress })) events.push({ ...ev, s: (ev.t - origin) / 1000 });
      const snap = sw.snapshot();
      if (snap.t === t) trace.push({ s: (t - origin) / 1000, v, rise: snap.rise, threshold: snap.threshold, state: snap.state });
    }
  }
  const marks = entries.filter((e) => e.k === 'mark').map((e) => (e.at - origin) / 1000);
  return { origin, trace, events, marks };
}

/**
 * Score a replay against the protocol (or against key-press marks when present).
 * @param {ReturnType<typeof replaySession>} replay
 * @param {typeof DEFAULT_PROTOCOL} [protocol]
 * @param {{ toleranceS?: number, gestureStartS?: number }} [opts]
 */
export function scoreReplay(replay, protocol = DEFAULT_PROTOCOL, { toleranceS = 1.5, gestureStartS } = {}) {
  const proto = gestureStartS == null ? protocol : { ...protocol, gestureStartS };
  const selects = replay.events.filter((e) => e.type === 'select').map((e) => e.s);
  const suppressed = replay.events.filter((e) => e.type === 'suppressed');
  const readyAtS = replay.events.find((e) => e.type === 'ready')?.s ?? null;

  const usingMarks = replay.marks.length > 0;
  const expected = usingMarks ? replay.marks : expectedGestureTimes(proto);
  const match = matchGestures(selects, expected, toleranceS);

  const segments = proto.segments.map((seg) => {
    const from = Math.max(seg.fromS, readyAtS ?? Infinity);
    const armedS = Math.max(0, seg.toS - from);
    const inSeg = (s) => s >= seg.fromS && s < seg.toS;
    const count = selects.filter(inSeg).length;
    return {
      name: seg.name,
      expectSelects: seg.expectSelects,
      selects: count,
      suppressed: suppressed.filter((e) => inSeg(e.s)).length,
      armedS,
      falsePerMin: !seg.expectSelects && armedS > 0 ? (count / armedS) * 60 : null,
    };
  });

  const quiet = segments.filter((s) => !s.expectSelects);
  const quietArmedS = quiet.reduce((a, s) => a + s.armedS, 0);
  const quietSelects = quiet.reduce((a, s) => a + s.selects, 0);
  // When the person marked their breaths with a key, every unmatched select is a false press.
  const falsePresses = usingMarks ? match.extras.length : quietSelects;
  const durationS = replay.trace.at(-1)?.s ?? 0;
  const armedTotalS = readyAtS == null ? 0 : Math.max(0, durationS - readyAtS);

  return {
    usingMarks,
    readyAtS,
    expectedCount: expected.length,
    hits: match.pairs.length,
    hitRate: expected.length ? match.pairs.length / expected.length : null,
    medianOffsetS: median(match.pairs.map((p) => p.offsetS)),
    misses: match.misses,
    extras: match.extras,
    falsePresses,
    falsePerMin: usingMarks
      ? armedTotalS > 0 ? (falsePresses / armedTotalS) * 60 : null
      : quietArmedS > 0 ? (quietSelects / quietArmedS) * 60 : null,
    segments,
  };
}

function median(xs) {
  if (!xs.length) return null;
  const s = xs.toSorted((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
