// Breath switch: turns the SmartSpectra chest trace into discrete "select" events.
//
// Idea: a deliberate, sharp in-breath makes the chest trace rise much faster than
// normal breathing does. For every sample we measure the "rise" (how far the trace
// climbed above its lowest point in the last `riseWindowMs`) and compare it with
// the user's own normal rises (a high percentile of recent rises while idle).
// The trace has no fixed scale, so everything is relative to the user.
//
// When the rise crosses the threshold the switch does not fire at once: it keeps
// watching for up to `decideMs` while the breath peaks. If the peak is far bigger than
// a deliberate breath (`maxPeakRatio`: drinking, coughing, shifting in the seat), or
// talking/bad framing shows up during that time, the gesture is blocked. A select still
// reports the crossing time, so a scanning board can act on what was highlighted then.
//
// Pure and synchronous: no SDK, no DOM. Tune it with recorded sessions.

import { percentile } from './stats.js';

/**
 * @typedef {object} BreathSwitchOptions
 * @property {number} [riseWindowMs=900]       look-back window for measuring a rise (fits slow deep breaths and sharp ones)
 * @property {number} [baselineWindowMs=30000] how much quiet history (not wall time) sets the normal rise
 * @property {number} [baselinePercentile=90]  which percentile of quiet rises counts as "normal"
 * @property {number} [ratio=3.5]              a select needs a rise this many times the normal rise
 * @property {number} [minBaselineMs=10000]    quiet history needed before the switch is armed
 * @property {number} [cooldownMs=1500]        after a select/suppressed gesture, extra time kept out of the baseline
 * @property {number} [pendingMs=1000]         quiet samples wait this long before joining the baseline; a select
 *                                             in that time drops them (they were the start of the gesture)
 * @property {number} [baselineMaxStrength=0.6] samples above this share of the threshold never join the baseline
 * @property {number} [refractoryMs=1200]      dead time after a select
 * @property {number} [rearmFraction=0.4]      rise must fall below this share of the threshold to re-arm
 * @property {number} [polarity=1]             set to -1 if an in-breath makes the trace go down
 * @property {number} [decideMs=700]           how long to watch a gesture after it crosses the threshold
 * @property {number} [maxPeakRatio=12]        a gesture peaking above this many times the normal rise is
 *                                             blocked as "too big" (movement, coughs); Infinity turns it off
 * @property {number} [scaleRefreshMs=250]     how often the normal rise is recomputed
 */

/**
 * `gestureEnd` fires when the switch re-arms after a select or blocked gesture, with the
 * biggest rise seen during it as a multiple of the normal rise (used for calibration).
 * @typedef {{ type: 'ready', t: number }
 *   | { type: 'select', t: number, strength: number, peakRatio: number }
 *   | { type: 'suppressed', t: number, strength: number, reason: string, peakRatio?: number }
 *   | { type: 'gestureEnd', t: number, peakRatio: number }} SwitchEvent
 */

/**
 * @typedef {object} SwitchSnapshot
 * @property {number | null} t
 * @property {number} rise       current rise, in trace units
 * @property {number} scale      normal rise, in trace units (NaN while warming)
 * @property {number} threshold  rise needed for a select (NaN while warming)
 * @property {number} strength   rise / threshold (0 while warming)
 * @property {'warming' | 'armed' | 'deciding' | 'refractory'} state
 * @property {number} learnedMs  quiet breathing learned so far (armed once it reaches minBaselineMs)
 */

const DEFAULTS = Object.freeze({
  riseWindowMs: 900,
  baselineWindowMs: 30_000,
  baselinePercentile: 90,
  ratio: 3.5,
  minBaselineMs: 10_000,
  cooldownMs: 1_500,
  pendingMs: 1_000,
  baselineMaxStrength: 0.6,
  refractoryMs: 1_200,
  rearmFraction: 0.4,
  polarity: 1,
  scaleRefreshMs: 250,
  decideMs: 700,
  maxPeakRatio: 12,
});

/**
 * @param {BreathSwitchOptions} [options]
 */
export function createBreathSwitch(options = {}) {
  const opts = { ...DEFAULTS, ...options };

  /** @type {Array<[number, number]>} recent [t, v] for the rise window */
  let window = [];
  /** @type {Array<[number, number]>} quiet [durationMs, rise] history for the baseline */
  let baseline = [];
  let quietMs = 0;
  /** @type {Array<[number, number, number]>} [t, durationMs, rise] waiting to join the baseline */
  let pending = [];
  let lastT = null;
  let cooldownUntil = -Infinity;
  let scale = Number.NaN;
  let scaleAt = -Infinity;
  /** @type {'warming' | 'armed' | 'deciding' | 'refractory'} */
  let state = 'warming';
  let refractoryUntil = -Infinity;
  let peakRise = 0;
  /** @type {{ t: number, strength: number, reason: string | null }} the gesture being decided */
  let cross = { t: 0, strength: 0, reason: null };
  /** @type {SwitchSnapshot} */
  let snap = { t: null, rise: 0, scale: Number.NaN, threshold: Number.NaN, strength: 0, state, learnedMs: 0 };

  function refreshScale(t) {
    if (t - scaleAt < opts.scaleRefreshMs) return;
    scaleAt = t;
    scale = percentile(
      baseline.map(([, r]) => r),
      opts.baselinePercentile,
    );
  }

  /**
   * Feed one chest-trace sample.
   * @param {number} t sample time in ms (must increase; repeats are ignored)
   * @param {number} value raw trace value
   * @param {{ suppress?: string | null }} [ctx] a reason to block selects right now (talking, bad framing)
   * @returns {SwitchEvent[]}
   */
  function push(t, value, ctx = {}) {
    if (!Number.isFinite(t) || !Number.isFinite(value)) return [];
    if (lastT != null && t <= lastT) return [];
    // Cap the step so a gap in the stream doesn't count as lots of quiet time.
    const dt = lastT == null ? 0 : Math.min(t - lastT, 200);
    lastT = t;

    const v = opts.polarity * value;
    window.push([t, v]);
    const cutoff = t - opts.riseWindowMs;
    while (window.length > 1 && window[0][0] < cutoff) window.shift();
    let low = v;
    for (const [, wv] of window) if (wv < low) low = wv;
    const rise = v - low;

    const suppress = ctx.suppress ?? null;
    /** @type {SwitchEvent[]} */
    const events = [];

    refreshScale(t);
    const usable = Number.isFinite(scale) && scale > 0;
    const threshold = usable ? opts.ratio * scale : Number.NaN;
    const strength = usable ? rise / threshold : 0;

    if (state === 'warming' && usable && quietMs >= opts.minBaselineMs) {
      state = 'armed';
      events.push({ type: 'ready', t });
    }

    if (state === 'refractory') {
      peakRise = Math.max(peakRise, rise);
      if (t >= refractoryUntil && strength < opts.rearmFraction) {
        state = 'armed';
        events.push({ type: 'gestureEnd', t, peakRatio: usable ? peakRise / scale : Number.NaN });
      }
    }

    if (state === 'deciding') {
      peakRise = Math.max(peakRise, rise);
      cross.reason ??= suppress;
      // Decide once the breath has peaked (the rise falls back) or time is up.
      if (t - cross.t >= opts.decideMs || (t - cross.t >= 300 && rise < 0.8 * peakRise)) {
        const peakRatio = usable ? peakRise / scale : Number.NaN;
        const reason = peakRatio > opts.maxPeakRatio ? 'too-big' : cross.reason;
        events.push(
          reason
            ? { type: 'suppressed', t: cross.t, strength: cross.strength, reason, peakRatio }
            : { type: 'select', t: cross.t, strength: cross.strength, peakRatio },
        );
        state = 'refractory';
        refractoryUntil = Math.max(t, cross.t + opts.refractoryMs);
        cooldownUntil = refractoryUntil + opts.cooldownMs;
      }
    }

    if (state === 'armed' && strength >= 1) {
      state = 'deciding';
      cross = { t, strength, reason: suppress };
      peakRise = rise;
      cooldownUntil = t + opts.decideMs + opts.refractoryMs + opts.cooldownMs;
      pending = [];
    }

    // Only quiet, unsuppressed moments teach the switch what "normal" looks like,
    // so deliberate breaths (and the settling after them) and talking don't skew it.
    // The history is a fixed amount of quiet time, not a wall-clock window, so a run
    // of gestures can't drain it and collapse the threshold.
    const quiet =
      t >= cooldownUntil &&
      state !== 'refractory' &&
      state !== 'deciding' &&
      !suppress &&
      (state === 'warming' || strength < opts.baselineMaxStrength);
    if (quiet && dt > 0) pending.push([t, dt, rise]);
    while (pending.length && t - pending[0][0] >= opts.pendingMs) {
      const [, pdt, prise] = pending.shift();
      baseline.push([pdt, prise]);
      quietMs += pdt;
      while (baseline.length > 1 && quietMs - baseline[0][0] >= opts.baselineWindowMs) {
        quietMs -= baseline.shift()[0];
      }
    }

    snap = { t, rise, scale, threshold, strength, state, learnedMs: quietMs };
    return events;
  }

  function reset() {
    window = [];
    baseline = [];
    quietMs = 0;
    pending = [];
    lastT = null;
    cooldownUntil = -Infinity;
    scale = Number.NaN;
    scaleAt = -Infinity;
    state = 'warming';
    refractoryUntil = -Infinity;
    peakRise = 0;
    cross = { t: 0, strength: 0, reason: null };
    snap = { t: null, rise: 0, scale: Number.NaN, threshold: Number.NaN, strength: 0, state, learnedMs: 0 };
  }

  return {
    push,
    reset,
    /** @returns {SwitchSnapshot} */
    snapshot: () => snap,
    /** Change how sensitive the switch is without losing what it has learned. @param {number} ratio */
    setRatio(ratio) {
      if (Number.isFinite(ratio) && ratio > 0) opts.ratio = ratio;
    },
    /** Gestures peaking above this many times the normal rise are blocked. @param {number} r */
    setMaxPeakRatio(r) {
      if (r > 0) opts.maxPeakRatio = r;
    },
    get options() {
      return { ...opts };
    },
  };
}

/**
 * Talking flickers on and off (in a home test the SDK flagged about a quarter of the
 * talking samples, in short bursts); treat it as active until `bridgeMs` after the last
 * "talking" sample so gaps between words don't re-enable the switch.
 * @param {{ bridgeMs?: number }} [options]
 */
export function createTalkingGate({ bridgeMs = 2000 } = {}) {
  let lastTalkT = -Infinity;
  return {
    /** @param {number} t @param {boolean} detected */
    update(t, detected) {
      if (detected && t > lastTalkT) lastTalkT = t;
    },
    /** @param {number} t */
    isActive: (t) => t - lastTalkT <= bridgeMs,
  };
}
