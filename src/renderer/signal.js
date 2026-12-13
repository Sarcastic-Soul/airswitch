// The switch input: either the SmartSpectra breath switch (camera) or the Space key.
// Owns the SDK instance, the breath-switch detector, the talking gate and the session log.

import { SmartSpectraSDK, MetricType, SmartSpectraErrorCode } from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { extractFrame } from '../core/metrics.js';
import { createBreathSwitch, createTalkingGate } from '../core/breath-switch.js';
import { toLine } from '../core/session-log.js';

// Only what the switch needs: chest and abdomen traces, breathing rate (shown to the
// helper as a sign the signal is steady) and talking. No pulse, no face expressions.
const REQUESTED = [MetricType.CHEST_BREATHING, MetricType.ABDOMEN_BREATHING, MetricType.BREATHING_RATE, MetricType.TALKING];
const KEEP_MS = 30_000;
const LOW_FRAME_RATE = 11; // ValidationCode.kFrameRateTooLow
// A picture-check problem must last this long before it blocks a breath: a well-placed
// person can flicker between OK and a borderline code for a moment.
const BAD_PICTURE_MS = 600;

// Camera picture sizes the app asks for (16:9, native 30 fps on most webcams). Every
// frame is copied from the page to the SDK, so the smaller one is about half the work.
// Tested on a home recording: 960x540 gave 13 chest samples a second (720p: 15) and
// breaths stood out just as clearly; 640x360 dropped to 3 a second, too few to use.
export const CAMERA_SIZES = Object.freeze({
  large: [1280, 720],
  medium: [960, 540],
});

export const ERROR_TEXT = {
  [SmartSpectraErrorCode.kAuthenticationFailed]: 'The API key was not accepted. Check the .env file in the AirSwitch folder.',
  [SmartSpectraErrorCode.kConfigurationFailed]: 'The Presage SDK could not be set up on this computer. Restart AirSwitch and try again.',
  [SmartSpectraErrorCode.kCreditExhausted]: 'No scanning credits left on this Presage account.',
  [SmartSpectraErrorCode.kNetworkError]: 'Could not reach Presage to check the key. Check the internet connection.',
  [SmartSpectraErrorCode.kServerError]: 'Presage did not answer properly. Wait a minute, then turn the camera on again.',
  [SmartSpectraErrorCode.kProcessingFailed]: 'The camera picture could not be read. Turn the camera on again.',
  [SmartSpectraErrorCode.kMetricNotAuthorized]: 'This Presage key does not allow the breathing signal AirSwitch needs.',
  [SmartSpectraErrorCode.kSustainedLowFrameRate]:
    'The camera frame rate stayed too low. Add light in front of the person, or pick the smaller camera picture in Settings, then turn the camera on again.',
  [SmartSpectraErrorCode.kInputUnavailable]: 'The camera is not available. Is another app using it?',
};

/**
 * @param {object} handlers
 * @param {(e: { t: number, source: 'breath' | 'key', strength?: number, peak?: number }) => void} handlers.onSelect
 * @param {(e: import('../core/breath-switch.js').SwitchEvent) => void} [handlers.onSwitch]  ready, suppressed, gestureEnd
 * @param {(v: { ok: boolean, code: number, hint: string }) => void} [handlers.onValidation]
 * @param {(talking: boolean) => void} [handlers.onTalking]
 * @param {(stream: MediaStream) => void} [handlers.onStream]
 * @param {(e: { code: number, text: string, fatal: boolean }) => void} [handlers.onError]  not fatal: a one-off the SDK recovers from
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
  /** When the current picture-check problem started (null: picture OK). */
  let badSince = /** @type {number | null} */ (null);
  let lastHint = '';
  let lastMetricsAt = 0;
  /** @type {{ value: number, stable: boolean, at: number } | null} */
  let rate = null;
  // Bumped by every start and stop, so a start that is still opening the camera when
  // Stop is pressed can tell, close what it opened, and quietly give up.
  let generation = 0;
  let talking = false;
  let stopping = false;
  let logId = null;
  /** @type {MediaStream | null} */
  let stream = null;
  /** @type {Array<[number, number]>} recent [time, validation code] */
  let recentCodes = [];
  let traceSeen = false;
  /** @type {Array<{ t: number, v: number, rise: number, threshold: number, strength: number }>} */
  let trace = [];

  const log = (entry) => {
    if (logId != null) window.airswitch.log.append(logId, toLine(entry));
  };

  const newSwitch = () => createBreathSwitch({ ratio, polarity, maxPeakRatio: maxPeak });

  function onMetrics(buf, tsUs) {
    if (stopping) return;
    let frame;
    try {
      frame = extractFrame(decodeMetrics(buf));
    } catch (err) {
      log({ k: 'e', at: Date.now(), code: 'decode', message: String(err?.message ?? err) });
      return;
    }
    lastMetricsAt = Date.now();
    if (frame.rate && Number.isFinite(frame.rate.value) && frame.rate.value > 0) {
      rate = { value: frame.rate.value, stable: frame.rate.stable, at: lastMetricsAt };
    }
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
      const suppress = gate.isActive(t) ? 'talking' : !pictureOk() ? 'framing' : null;
      for (const ev of sw.push(t, v, { suppress })) {
        if (ev.type === 'select') {
          log({ k: 'sel', at: ev.t, strength: ev.strength, peakRatio: ev.peakRatio });
          // How far past the select line the breath peaked (1 = just reached it).
          const peak = ev.peakRatio / ratio;
          handlers.onSelect({ t: ev.t, source: 'breath', strength: ev.strength, peak });
        } else {
          if (ev.type === 'suppressed') log({ k: 'sup', at: ev.t, reason: ev.reason, strength: ev.strength, peakRatio: ev.peakRatio });
          handlers.onSwitch?.(ev);
        }
      }
      const snap = sw.snapshot();
      trace.push({ t, v: v * polarity, rise: snap.rise, threshold: snap.threshold, strength: snap.strength });
    }
    const cut = (trace.at(-1)?.t ?? 0) - KEEP_MS;
    while (trace.length && trace[0].t < cut) trace.shift();
  }

  /** The picture is usable, ignoring problems shorter than BAD_PICTURE_MS. */
  function pictureOk(now = Date.now()) {
    return badSince == null || now - badSince < BAD_PICTURE_MS;
  }

  function onValidation(code, tsUs, hint) {
    const now = Date.now();
    if (code === 0) badSince = null;
    else badSince ??= now;
    validationOk = code === 0;
    lastHint = code === 0 ? '' : hint;
    recentCodes.push([now, code]);
    while (recentCodes.length && recentCodes[0][0] < now - 6000) recentCodes.shift();
    log({ k: 'v', at: Number(tsUs) / 1000, code, hint });
    handlers.onValidation?.({ ok: validationOk, code, hint });
  }

  function onError(code, message, retryable) {
    if (stopping && code === SmartSpectraErrorCode.kInvalidState) return;
    log({ k: 'e', at: Date.now(), code, message, retryable });
    // Retryable errors (a dropped frame, a timestamp hiccup) are one-offs the SDK gets
    // past by itself; only the others end the session.
    const fatal = code !== SmartSpectraErrorCode.kInvalidState && !retryable;
    handlers.onError?.({ code, text: ERROR_TEXT[code] ?? `SDK error ${code}: ${message}`, fatal });
  }

  return {
    /**
     * @param {object} o
     * @param {'camera' | 'keyboard'} o.mode
     * @param {string} [o.apiKey]
     * @param {boolean} [o.telemetry]
     * @param {boolean} [o.saveLog]
     * @param {keyof typeof CAMERA_SIZES} [o.size]
     * @returns {Promise<boolean>} false if Stop was pressed before the camera finished starting
     */
    async start({ mode: m, apiKey, telemetry = false, saveLog = false, size = 'medium' }) {
      const my = ++generation;
      const cancelled = () => my !== generation;
      mode = m;
      stopping = false;
      validationOk = false;
      badSince = null;
      lastHint = '';
      lastMetricsAt = 0;
      rate = null;
      traceSeen = false;
      trace = [];
      recentCodes = [];
      gate = createTalkingGate();
      sw = newSwitch();
      if (m !== 'camera') return true;
      if (saveLog) {
        const { id } = await window.airswitch.log.open();
        if (cancelled()) {
          await window.airswitch.log.close(id);
          return false;
        }
        logId = id;
        log({ k: 'meta', source: 'live', startedAt: new Date().toISOString(), sdkVersion: SmartSpectraSDK.version, ratio, maxPeak, polarity, size });
      }
      // Open the camera ourselves so we choose the picture size; the SDK uses this stream.
      const [width, height] = CAMERA_SIZES[size] ?? CAMERA_SIZES.medium;
      // Ask for at least 25 fps first: many webcams offer the same size uncompressed at
      // 10-20 fps and compressed (MJPG) at 30, and Chromium may otherwise pick the slow one.
      // A camera that can't do 25 fps falls back to "as close to 30 as you can".
      const video = { width: { ideal: width }, height: { ideal: height }, facingMode: 'user' };
      let opened;
      try {
        opened = await navigator.mediaDevices.getUserMedia({ video: { ...video, frameRate: { min: 25, ideal: 30 } } });
      } catch (err) {
        if (err?.name !== 'OverconstrainedError' || cancelled()) throw err;
        opened = await navigator.mediaDevices.getUserMedia({ video: { ...video, frameRate: { ideal: 30 } } });
      }
      if (cancelled()) {
        for (const track of opened.getTracks()) track.stop();
        return false;
      }
      stream = opened;
      // Unplugged, or taken by another app: the session can't go on.
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (my !== generation) return;
        log({ k: 'e', at: Date.now(), code: 'ended' });
        handlers.onError?.({ code: -1, text: 'The camera stopped. Check that it is plugged in, then turn it on again.', fatal: true });
      });
      handlers.onStream?.(stream);
      sdk = new SmartSpectraSDK({ apiKey, requestedMetrics: REQUESTED, enableTelemetry: !!telemetry });
      sdk.useMediaStream(stream);
      sdk.on('metrics', onMetrics);
      sdk.on('validationStatus', onValidation);
      sdk.on('processingStatus', (status) => log({ k: 'p', at: Date.now(), status }));
      sdk.on('error', onError);
      try {
        await sdk.start();
      } catch (err) {
        if (cancelled()) return false; // Stop pressed while the key was being checked.
        throw err;
      }
      return !cancelled();
    },

    async stop() {
      generation++;
      stopping = true;
      try {
        sdk?.destroy();
      } catch {
        // Already gone.
      }
      sdk = null;
      // The app opened the camera, so the app closes it.
      for (const track of stream?.getTracks() ?? []) track.stop();
      stream = null;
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
    /** Picture usable right now (short flickers ignored), and the SDK's hint if not. */
    picture() {
      return { ok: pictureOk(), hint: lastHint };
    },
    /** Milliseconds since the SDK last sent data (Infinity before the first). */
    msSinceMetrics() {
      return lastMetricsAt ? Date.now() - lastMetricsAt : Infinity;
    },
    /** The SDK's latest breathing rate, if it came in the last 10 s. Shown only as a sign the signal is live. */
    breathingRate() {
      return rate && Date.now() - rate.at < 10_000 ? rate : null;
    },
    snapshot: () => sw?.snapshot() ?? null,
    /** Share of the last 6 s of SDK picture checks that said the frame rate was too low. */
    lowFrameRateShare() {
      if (recentCodes.length < 5) return 0;
      return recentCodes.filter(([, c]) => c === LOW_FRAME_RATE).length / recentCodes.length;
    },
    /** Chest samples the SDK sent in the last 5 s, per second. */
    sampleRate() {
      const last = trace.at(-1)?.t;
      if (last == null) return 0;
      return trace.filter((p) => p.t > last - 5000).length / 5;
    },
    /** What the camera actually gave us. */
    cameraInfo() {
      const st = stream?.getVideoTracks()[0]?.getSettings();
      return st ? { width: st.width, height: st.height, frameRate: st.frameRate } : null;
    },
    trace: () => trace,
    options: () => sw?.options ?? null,
  };
}
