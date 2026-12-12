// The switch input: either the SmartSpectra breath switch (camera) or the Space key.
// Owns the SDK instance, the breath-switch detector, the talking gate and the session log.

import { SmartSpectraSDK, MetricType, SmartSpectraErrorCode } from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { extractFrame } from '../core/metrics.js';
import { createBreathSwitch, createTalkingGate } from '../core/breath-switch.js';
import { toLine } from '../core/session-log.js';

// Only what the switch needs: chest and abdomen traces, breathing rate (for the
// trace's stable flag) and talking. No pulse, no face expressions.
const REQUESTED = [MetricType.CHEST_BREATHING, MetricType.ABDOMEN_BREATHING, MetricType.BREATHING_RATE, MetricType.TALKING];
const KEEP_MS = 30_000;

export const ERROR_TEXT = {
  [SmartSpectraErrorCode.kAuthenticationFailed]: 'The API key was not accepted. Check app/.env.',
  [SmartSpectraErrorCode.kCreditExhausted]: 'No scanning credits left on this Presage account.',
  [SmartSpectraErrorCode.kNetworkError]: 'Could not reach Presage to check the key. Check the internet connection.',
  [SmartSpectraErrorCode.kSustainedLowFrameRate]: 'The camera frame rate stayed too low. Add light in front of the person, then turn the camera on again.',
  [SmartSpectraErrorCode.kInputUnavailable]: 'The camera is not available. Is another app using it?',
};

/**
 * @param {object} handlers
 * @param {(e: { t: number, source: 'breath' | 'key', strength?: number }) => void} handlers.onSelect
 * @param {(e: import('../core/breath-switch.js').SwitchEvent) => void} [handlers.onSwitch]  ready, suppressed, gestureEnd
 * @param {(v: { ok: boolean, code: number, hint: string }) => void} [handlers.onValidation]
 * @param {(talking: boolean) => void} [handlers.onTalking]
 * @param {(stream: MediaStream) => void} [handlers.onStream]
 * @param {(e: { code: number, text: string, fatal: boolean }) => void} [handlers.onError]
 */
export function createSignal(handlers) {
  let sdk = null;
  let sw = null;
  let gate = createTalkingGate();
  let mode = 'off';
  let polarity = 1;
  let ratio = 3.5;
  let maxPeak = 12;
  let validationOk = false;
  let talking = false;
  let stopping = false;
  let logId = null;
  let traceSeen = false;
  /** @type {Array<{ t: number, v: number, rise: number, threshold: number, strength: number }>} */
  let trace = [];

  const log = (entry) => {
    if (logId != null) window.airswitch.log.append(logId, toLine(entry));
  };

  const newSwitch = () => createBreathSwitch({ ratio, polarity, maxPeakRatio: maxPeak });

  function onMetrics(buf, tsUs) {
    if (stopping) return;
    const frame = extractFrame(decodeMetrics(buf));
    log({ k: 'm', at: Number(tsUs) / 1000, ...frame, stable: frame.traceStable });
    for (const [t, d] of frame.talking) gate.update(t, d);
    const last = frame.talking.at(-1)?.[0] ?? frame.upper.at(-1)?.[0];
    if (last != null) {
      const now = gate.isActive(last);
      if (now !== talking) {
        talking = now;
        handlers.onTalking?.(talking);
      }
    }
    for (const [t, v] of frame.upper) {
      traceSeen = true;
      const suppress = gate.isActive(t) ? 'talking' : !validationOk ? 'framing' : null;
      for (const ev of sw.push(t, v, { suppress })) {
        if (ev.type === 'select') {
          log({ k: 'sel', at: ev.t, strength: ev.strength });
          handlers.onSelect({ t: ev.t, source: 'breath', strength: ev.strength });
        } else {
          handlers.onSwitch?.(ev);
        }
      }
      const snap = sw.snapshot();
      trace.push({ t, v: v * polarity, rise: snap.rise, threshold: snap.threshold, strength: snap.strength });
    }
    const cut = (trace.at(-1)?.t ?? 0) - KEEP_MS;
    while (trace.length && trace[0].t < cut) trace.shift();
  }

  function onValidation(code, tsUs, hint) {
    validationOk = code === 0;
    log({ k: 'v', at: Number(tsUs) / 1000, code, hint });
    handlers.onValidation?.({ ok: validationOk, code, hint });
  }

  function onError(code, message, retryable) {
    if (stopping && code === SmartSpectraErrorCode.kInvalidState) return;
    log({ k: 'e', at: Date.now(), code, message, retryable });
    handlers.onError?.({ code, text: ERROR_TEXT[code] ?? `SDK error ${code}: ${message}`, fatal: code !== SmartSpectraErrorCode.kInvalidState });
  }

  return {
    /**
     * @param {object} o
     * @param {'camera' | 'keyboard'} o.mode
     * @param {string} [o.apiKey]
     * @param {boolean} [o.telemetry]
     * @param {boolean} [o.saveLog]
     */
    async start({ mode: m, apiKey, telemetry = false, saveLog = false }) {
      mode = m;
      stopping = false;
      validationOk = false;
      traceSeen = false;
      trace = [];
      gate = createTalkingGate();
      sw = newSwitch();
      if (m !== 'camera') return;
      if (saveLog) {
        logId = (await window.airswitch.log.open()).id;
        log({ k: 'meta', source: 'live', startedAt: new Date().toISOString(), sdkVersion: SmartSpectraSDK.version, ratio, maxPeak, polarity });
      }
      sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: REQUESTED, enableTelemetry: !!telemetry });
      sdk.on('streamAvailable', (s) => handlers.onStream?.(s));
      sdk.on('metrics', onMetrics);
      sdk.on('validationStatus', onValidation);
      sdk.on('processingStatus', (status) => log({ k: 'p', at: Date.now(), status }));
      sdk.on('error', onError);
      await sdk.start();
    },

    async stop() {
      stopping = true;
      try {
        sdk?.destroy();
      } catch {
        // Already gone.
      }
      sdk = null;
      if (logId != null) {
        const id = logId;
        logId = null;
        await window.airswitch.log.close(id);
      }
      mode = 'off';
    },

    /** Space key: a switch press now. */
    keyPress() {
      const t = Date.now();
      log({ k: 'key', at: t });
      handlers.onSelect({ t, source: 'key' });
    },

    /** M key while testing: "I just did a deliberate breath". */
    mark() {
      log({ k: 'mark', at: Date.now() });
    },

    setRatio(r) {
      ratio = r;
      sw?.setRatio(r);
      log({ k: 'cfg', at: Date.now(), ratio: r });
    },

    /** Gestures peaking above this many times the normal rise are ignored (Infinity: no limit). */
    setMaxPeak(r) {
      maxPeak = r;
      sw?.setMaxPeakRatio(r);
      log({ k: 'cfg', at: Date.now(), maxPeak: Number.isFinite(r) ? r : null });
    },

    setPolarity(p) {
      polarity = p;
      sw = newSwitch();
      trace = [];
      log({ k: 'cfg', at: Date.now(), polarity: p });
    },

    get mode() {
      return mode;
    },
    get ratio() {
      return ratio;
    },
    get polarity() {
      return polarity;
    },
    get traceSeen() {
      return traceSeen;
    },
    get talking() {
      return talking;
    },
    get validationOk() {
      return validationOk;
    },
    snapshot: () => sw?.snapshot() ?? null,
    trace: () => trace,
    options: () => sw?.options ?? null,
  };
}
