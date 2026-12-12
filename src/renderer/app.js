// Signal test bench: live chest trace -> breath switch, with optional metrics log.
import { SmartSpectraSDK, MetricType, SmartSpectraErrorCode } from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { extractFrame } from '../core/metrics.js';
import { createBreathSwitch, createTalkingGate } from '../core/breath-switch.js';
import { toLine } from '../core/session-log.js';

const REQUESTED = [MetricType.CHEST_BREATHING, MetricType.ABDOMEN_BREATHING, MetricType.BREATHING_RATE, MetricType.TALKING];
const VIEW_MS = 20_000;

const $ = (id) => document.getElementById(id);
const ui = {
  consent: $('consent'),
  session: $('session'),
  pill: $('camera-pill'),
  start: $('btn-start'),
  stop: $('btn-stop'),
  polarity: $('btn-polarity'),
  optLog: $('opt-log'),
  optTelemetry: $('opt-telemetry'),
  recDir: $('rec-dir'),
  keyStatus: $('key-status'),
  startError: $('start-error'),
  sessionError: $('session-error'),
  logStatus: $('log-status'),
  preview: $('preview'),
  validation: $('validation'),
  talking: $('talking'),
  flash: $('select-flash'),
  ratio: $('ratio'),
  ratioOut: $('ratio-out'),
  events: $('events'),
  trace: $('trace'),
  strength: $('strength'),
  st: {
    state: $('st-state'),
    selects: $('st-selects'),
    blocked: $('st-blocked'),
    marks: $('st-marks'),
    rate: $('st-rate'),
    bpm: $('st-bpm'),
  },
};

/** Everything that belongs to one camera session. */
let s = null;
let config = null;
/** Trace direction survives between sessions once flipped. */
let polarity = 1;

function newSessionState(polarity) {
  return {
    sdk: null,
    sw: createBreathSwitch({ ratio: Number(ui.ratio.value), polarity }),
    gate: createTalkingGate(),
    polarity,
    validationOk: false,
    logId: null,
    counts: { selects: 0, blocked: 0, marks: 0 },
    /** @type {Array<{t:number, v:number, rise:number, threshold:number}>} */
    trace: [],
    /** @type {Array<{t:number, kind:string}>} */
    markers: [],
    traceTimes: [],
    raf: 0,
    stopping: false,
  };
}

// ---------- logging ----------
function log(entry) {
  if (s?.logId != null) window.airswitch.log.append(s.logId, toLine(entry));
}

// ---------- feedback ----------
let audio = null;
function beep(freq = 660, ms = 120) {
  try {
    audio ??= new AudioContext();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.15, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + ms / 1000);
  } catch {
    // Sound is a nicety; ignore audio failures.
  }
}

let flashTimer = 0;
function flash(kind, text) {
  ui.flash.className = `flash ${kind}`;
  ui.flash.textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    ui.flash.className = 'flash';
    ui.flash.textContent = '';
  }, 700);
}

function addEvent(text) {
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString()}  ${text}`;
  ui.events.prepend(li);
  while (ui.events.children.length > 40) ui.events.lastChild.remove();
}

function updateStats() {
  ui.st.selects.textContent = String(s.counts.selects);
  ui.st.blocked.textContent = String(s.counts.blocked);
  ui.st.marks.textContent = String(s.counts.marks);
}

// ---------- SDK events ----------
function onMetrics(buf, tsUs) {
  if (!s || s.stopping) return;
  const frame = extractFrame(decodeMetrics(buf));
  log({ k: 'm', at: Number(tsUs) / 1000, ...frame, stable: frame.traceStable });

  for (const [t, d] of frame.talking) s.gate.update(t, d);
  if (frame.talking.length) ui.talking.hidden = !s.gate.isActive(frame.talking.at(-1)[0]);

  for (const [t, v] of frame.upper) {
    const suppress = s.gate.isActive(t) ? 'talking' : !s.validationOk ? 'framing' : null;
    for (const ev of s.sw.push(t, v, { suppress })) handleSwitchEvent(ev);
    const snap = s.sw.snapshot();
    s.trace.push({ t, v: v * s.polarity, rise: snap.rise, threshold: snap.threshold });
    s.traceTimes.push(performance.now());
  }
  const cut = (s.trace.at(-1)?.t ?? 0) - VIEW_MS - 2000;
  while (s.trace.length && s.trace[0].t < cut) s.trace.shift();
  const wallCut = performance.now() - 5000;
  while (s.traceTimes.length && s.traceTimes[0] < wallCut) s.traceTimes.shift();

  if (frame.rate) {
    ui.st.bpm.textContent = frame.rate.stable ? `about ${Math.round(frame.rate.value)}/min` : 'settling';
  }
}

function handleSwitchEvent(ev) {
  if (ev.type === 'ready') {
    ui.st.state.textContent = 'ready';
    addEvent('Switch ready: it has learned your normal breathing.');
    beep(440, 80);
    return;
  }
  s.markers.push({ t: ev.t, kind: ev.type });
  if (ev.type === 'select') {
    s.counts.selects++;
    flash('go', 'SELECT');
    beep(880, 140);
    addEvent(`Select (strength ${ev.strength.toFixed(2)})`);
  } else if (ev.type === 'suppressed') {
    s.counts.blocked++;
    flash('blocked', `Blocked: ${ev.reason}`);
    addEvent(`Blocked by ${ev.reason} (strength ${ev.strength.toFixed(2)})`);
  }
  updateStats();
}

function onValidation(code, _tsUs, hint) {
  if (!s) return;
  s.validationOk = code === 0;
  ui.validation.textContent = s.validationOk ? 'Picture OK' : hint || `Adjust the camera (code ${code})`;
  ui.validation.className = `validation ${s.validationOk ? 'ok' : 'bad'}`;
  log({ k: 'v', at: Number(_tsUs) / 1000, code, hint });
}

const ERROR_TEXT = {
  [SmartSpectraErrorCode.kAuthenticationFailed]: 'The API key was not accepted. Check app/.env.',
  [SmartSpectraErrorCode.kCreditExhausted]: 'No scanning credits left on this Presage account.',
  [SmartSpectraErrorCode.kNetworkError]: 'Could not reach Presage to check the key. Check the internet connection.',
  [SmartSpectraErrorCode.kSustainedLowFrameRate]: 'The camera frame rate stayed too low. Add light in front of you, then turn the camera on again.',
  [SmartSpectraErrorCode.kInputUnavailable]: 'The camera is not available. Is another app using it?',
};

function onError(code, message, retryable) {
  if (!s) return;
  // kInvalidState can fire once while stopping; it is harmless then.
  if (s.stopping && code === SmartSpectraErrorCode.kInvalidState) return;
  log({ k: 'e', at: Date.now(), code, message, retryable });
  ui.sessionError.hidden = false;
  ui.sessionError.textContent = ERROR_TEXT[code] ?? `SDK error ${code}: ${message}`;
  addEvent(`Error ${code}: ${message}`);
}

// ---------- drawing ----------
function draw() {
  if (!s) return;
  s.raf = requestAnimationFrame(draw);
  drawTrace();
  drawStrength();
  const n = s.traceTimes.length;
  if (n > 1) ui.st.rate.textContent = `${((n - 1) / ((s.traceTimes.at(-1) - s.traceTimes[0]) / 1000)).toFixed(0)}/s`;
}

function prepCanvas(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function drawMarkers(ctx, w, h, x) {
  for (const m of s.markers) {
    const px = x(m.t);
    if (px < 0) continue;
    ctx.strokeStyle = m.kind === 'select' ? '#1e7a46' : m.kind === 'mark' ? '#8a8781' : '#b26b00';
    ctx.lineWidth = m.kind === 'mark' ? 1 : 2;
    ctx.setLineDash(m.kind === 'mark' ? [3, 3] : []);
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function drawTrace() {
  const { ctx, w, h } = prepCanvas(ui.trace);
  if (s.trace.length < 2) return;
  const end = s.trace.at(-1).t;
  const x = (t) => w - ((end - t) / VIEW_MS) * w;
  const vis = s.trace.filter((p) => p.t >= end - VIEW_MS);
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of vis) {
    lo = Math.min(lo, p.v);
    hi = Math.max(hi, p.v);
  }
  const y = (v) => h - 8 - ((v - lo) / (hi - lo || 1)) * (h - 16);
  drawMarkers(ctx, w, h, x);
  ctx.strokeStyle = '#1f5f8b';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  vis.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.v)) : ctx.moveTo(x(p.t), y(p.v))));
  ctx.stroke();
}

function drawStrength() {
  const { ctx, w, h } = prepCanvas(ui.strength);
  if (s.trace.length < 2) return;
  const end = s.trace.at(-1).t;
  const x = (t) => w - ((end - t) / VIEW_MS) * w;
  const vis = s.trace.filter((p) => p.t >= end - VIEW_MS);
  const thr = vis.at(-1)?.threshold;
  const top = Number.isFinite(thr) && thr > 0 ? thr * 2 : Math.max(...vis.map((p) => p.rise), 1e-9);
  const y = (r) => h - 6 - (Math.min(r, top) / top) * (h - 12);
  drawMarkers(ctx, w, h, x);
  ctx.strokeStyle = '#555';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  vis.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.rise)) : ctx.moveTo(x(p.t), y(p.rise))));
  ctx.stroke();
  ctx.strokeStyle = '#b3261e';
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  let started = false;
  for (const p of vis) {
    if (!Number.isFinite(p.threshold)) continue;
    if (started) ctx.lineTo(x(p.t), y(p.threshold));
    else ctx.moveTo(x(p.t), y(p.threshold));
    started = true;
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

// ---------- start / stop ----------
async function start() {
  ui.startError.hidden = true;
  ui.start.disabled = true;
  try {
    config = await window.airswitch.getConfig();
    if (!config.hasKey) {
      showStartError('No API key yet. Paste it into app/.env (SMARTSPECTRA_API_KEY=...) and restart the app.');
      return;
    }
    s = newSessionState(polarity);
    if (ui.optLog.checked) {
      const { id, path } = await window.airswitch.log.open();
      s.logId = id;
      ui.logStatus.hidden = false;
      ui.logStatus.textContent = `Logging metrics (no video) to ${path}`;
      log({ k: 'meta', source: 'live', startedAt: new Date().toISOString(), sdkVersion: SmartSpectraSDK.version, ratio: Number(ui.ratio.value), polarity: s.polarity });
    } else {
      ui.logStatus.hidden = true;
    }

    s.sdk = new SmartSpectraSDK({ apiKey: config.apiKey, requestedMetrics: REQUESTED, enableTelemetry: ui.optTelemetry.checked });
    s.sdk.on('streamAvailable', (stream) => {
      ui.preview.srcObject = stream;
    });
    s.sdk.on('metrics', onMetrics);
    s.sdk.on('validationStatus', onValidation);
    s.sdk.on('processingStatus', (status) => log({ k: 'p', at: Date.now(), status }));
    s.sdk.on('error', onError);

    showSession();
    await s.sdk.start();
    addEvent('Camera on. Sit still and breathe normally while the switch learns your breathing.');
  } catch (err) {
    const known = ERROR_TEXT[err?.code];
    await stop();
    showStartError(known ?? `Could not start: ${err?.message ?? err}`);
  } finally {
    ui.start.disabled = false;
  }
}

async function stop() {
  if (!s) return showConsent();
  const current = s;
  current.stopping = true;
  cancelAnimationFrame(current.raf);
  try {
    current.sdk?.destroy();
  } catch {
    // Already torn down.
  }
  ui.preview.srcObject?.getTracks?.().forEach((t) => t.stop());
  ui.preview.srcObject = null;
  if (current.logId != null) await window.airswitch.log.close(current.logId);
  s = null;
  setPill(false);
  showConsent();
}

function showSession() {
  ui.consent.hidden = true;
  ui.session.hidden = false;
  ui.sessionError.hidden = true;
  ui.events.replaceChildren();
  ui.st.state.textContent = 'warming up';
  ui.st.bpm.textContent = '-';
  ui.st.rate.textContent = '-';
  ui.validation.textContent = 'Starting camera…';
  ui.validation.className = 'validation';
  updateStats();
  setPill(true);
  s.raf = requestAnimationFrame(draw);
}

function showConsent() {
  ui.session.hidden = true;
  ui.consent.hidden = false;
  ui.start.focus();
}

function showStartError(text) {
  ui.startError.hidden = false;
  ui.startError.textContent = text;
}

function setPill(on) {
  ui.pill.className = `pill ${on ? 'on' : 'off'}`;
  ui.pill.textContent = on ? 'Camera on' : 'Camera off';
}

// ---------- controls ----------
ui.start.addEventListener('click', start);
ui.stop.addEventListener('click', stop);
ui.ratio.addEventListener('input', () => {
  ui.ratioOut.textContent = ui.ratio.value;
  s?.sw.setRatio(Number(ui.ratio.value));
  log({ k: 'cfg', at: Date.now(), ratio: Number(ui.ratio.value) });
});
ui.polarity.addEventListener('click', () => {
  if (!s) return;
  polarity = -polarity;
  s.polarity = polarity;
  s.sw = createBreathSwitch({ ratio: Number(ui.ratio.value), polarity });
  s.trace = [];
  ui.st.state.textContent = 'warming up';
  addEvent(`Trace direction flipped (${s.polarity > 0 ? '+1' : '-1'}). Relearning your normal breathing.`);
  log({ k: 'cfg', at: Date.now(), polarity: s.polarity });
});

window.addEventListener('keydown', (e) => {
  if (!s || e.repeat || e.target instanceof HTMLInputElement) return;
  if (e.key === 'Escape') {
    stop();
  } else if (e.key === 'm' || e.key === 'M') {
    // Renderer SDK timestamps are wall-clock based, so Date.now() lines up with them.
    const at = Date.now();
    s.counts.marks++;
    s.markers.push({ t: at, kind: 'mark' });
    log({ k: 'mark', at });
    updateStats();
  } else if (e.key === ' ') {
    e.preventDefault();
    flash('go', 'SELECT (by hand)');
    beep(880, 140);
    addEvent('Select by hand (Space)');
    log({ k: 'manual', at: Date.now() });
  }
});

window.addEventListener('beforeunload', () => {
  try {
    s?.sdk?.destroy();
  } catch {
    // ignore
  }
});

// ---------- boot ----------
(async () => {
  config = await window.airswitch.getConfig();
  ui.recDir.textContent = 'app/recordings';
  ui.recDir.title = config.recordingsDir;
  if (!config.hasKey) {
    ui.keyStatus.hidden = false;
    ui.keyStatus.textContent = 'No API key found. Paste it into app/.env (SMARTSPECTRA_API_KEY=...) and restart the app.';
  }
  ui.start.focus();
})();
