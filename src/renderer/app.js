// AirSwitch renderer: screens, setup flow, scanning board, practice drill, settings.
import { createSignal } from './signal.js';
import { speak, stopSpeaking, tone } from './speech.js';
import { drawStrip, drawSignal } from './strip.js';
import { rowsFor, speaksAtOnce } from './pages.js';
import { createScanner } from '../core/scanner.js';
import { appendWords, appendChar, completeWord, deleteChar, deleteWord, predict, forSpeech, createUndo } from '../core/composer.js';
import { makePromptTimes, scoreDrill } from '../core/drill.js';
import { ratioFromPeaks, CALIBRATION_RATIO, DEFAULT_RATIO, DEFAULT_MAX_PEAK } from '../core/calibrate.js';

const $ = (id) => document.getElementById(id);
const DRILL_WINDOW_MS = 3000;
// A breath that only just reached the select line (peak under this many times the
// line) is "weak": if it opens a row, the row closes after one loop instead of two.
const WEAK_PEAK = 1.3;

// ---------- settings (kept on this computer) ----------
const SETTINGS_KEY = 'airswitch.settings.v1';
const DEFAULTS = { stepMs: 1500, ratio: DEFAULT_RATIO, maxPeak: DEFAULT_MAX_PEAK, polarity: 1, readout: false, hints: true, sound: true, night: false, cameraSize: 'medium', boardCam: true, breathOnly: false, confirmMs: 4000, resumeMs: 3000 };
const settings = (() => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
})();
const saveSettings = () => localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));

// ---------- state ----------
const state = {
  screen: 'start',
  page: /** @type {'phrases' | 'letters'} */ ('phrases'),
  text: '',
  rows: [],
  paused: false,
  pausedSelectAt: -Infinity,
  pending: /** @type {null | { action: any, until: number }} */ (null),
  choices: 0,
  // What made each choice on the board, shown on the camera tile.
  counts: { breath: 0, key: 0, click: 0 },
  selects: /** @type {number[]} */ ([]),
  switchState: 'off',
  setup: { phase: 'frame', peaks: /** @type {number[]} */ ([]), lastHint: '', lastSpokenAt: 0, hintTimer: 0, awaitingPeak: false },
  drill: /** @type {any} */ (null),
  signalView: false,
};

const scanner = createScanner({ stepMs: settings.stepMs });
const undo = createUndo();
const secs = (ms) => `${Math.round(ms / 1000)} seconds`;
/** Breath only: the Space key and clicks on the board are off (camera mode). */
const breathOnly = () => settings.breathOnly && signal.mode === 'camera';

// ---------- helpers ----------
function show(screen) {
  state.screen = screen;
  for (const id of ['start', 'setup', 'board', 'practice']) $(`screen-${id}`).hidden = id !== screen;
}

function announce(text) {
  $('announce').textContent = text;
}

function setSwitchStatus(kind, text) {
  state.switchState = kind;
  $('sw-status').dataset.state = kind;
  $('sw-text').textContent = text;
}

function setCamera(on) {
  const pill = $('camera-pill');
  pill.classList.toggle('on', on);
  pill.innerHTML = on
    ? '<i class="ph ph-video-camera" aria-hidden="true"></i> Camera on'
    : '<i class="ph ph-video-camera-slash" aria-hidden="true"></i> Camera off';
}

function applyTheme() {
  document.documentElement.dataset.theme = settings.night ? 'night' : 'day';
}

function readyText() {
  return signal.mode === 'keyboard' ? 'Space key is the switch' : 'Ready · quick deep breath in to choose';
}

function beep(freq, ms) {
  if (settings.sound) tone(freq, ms);
}

// ---------- the switch ----------
const signal = createSignal({
  onSelect(e) {
    state.selects.push(e.t);
    if (state.selects.length > 50) state.selects.shift();
    if (state.screen === 'board') {
      showTrigger(e.source);
      countChoice(e.source);
      boardSelect(e.t, e.source, e.peak);
    }
    else if (state.screen === 'practice') drillSelect(e.t);
    else if (state.screen === 'setup' && state.setup.phase === 'calib') {
      state.setup.awaitingPeak = true;
      calibTick();
    }
  },
  onSwitch(ev) {
    if (ev.type === 'ready') {
      if (state.screen === 'setup' && state.setup.phase === 'learn') startCalibration();
      else if (!state.paused) setSwitchStatus('ready', readyText());
    } else if (ev.type === 'suppressed') {
      if (state.switchState !== 'paused') {
        const why = { talking: 'Talking · switch held', 'too-big': 'Big movement · ignored' }[ev.reason] ?? 'Picture unclear · switch held';
        setSwitchStatus('blocked', why);
        setTimeout(() => {
          if (state.switchState === 'blocked' && !signal.talking) setSwitchStatus('ready', readyText());
        }, 1500);
      }
    } else if (ev.type === 'gestureEnd' && state.screen === 'setup' && state.setup.phase === 'calib' && state.setup.awaitingPeak) {
      // Only breaths that selected count; ones blocked for talking or framing don't.
      state.setup.awaitingPeak = false;
      calibPeak(ev.peakRatio);
    }
  },
  onValidation({ ok, hint }) {
    if (state.screen === 'setup') setupHint(ok, hint);
  },
  onTalking(talking) {
    if (['paused', 'off', 'learning'].includes(state.switchState)) return;
    if (talking) setSwitchStatus('blocked', 'Talking · switch held');
    else setSwitchStatus('ready', readyText());
  },
  onStream(stream) {
    $('preview').srcObject = stream;
    $('board-video').srcObject = stream;
    watchCameraRate();
  },
  onError({ text, fatal }) {
    if (fatal) stopAll(text);
  },
});
signal.setRatio(settings.ratio);
signal.setMaxPeak(settings.maxPeak);
signal.setPolarity(settings.polarity);

// ---------- start / stop ----------
async function startCamera() {
  $('start-error').hidden = true;
  const config = await window.airswitch.getConfig();
  if (!config.hasKey) {
    showStartError('No API key yet. Paste it into app/.env (SMARTSPECTRA_API_KEY=...) and restart the app.');
    return;
  }
  $('btn-camera').disabled = true;
  try {
    show('setup');
    resetSetup();
    resetCounts();
    setCamera(true);
    setSwitchStatus('learning', 'Getting ready');
    signal.setRatio(settings.ratio);
    signal.setMaxPeak(settings.maxPeak);
    await signal.start({
      mode: 'camera',
      apiKey: config.apiKey,
      telemetry: $('opt-telemetry').checked,
      saveLog: $('opt-log').checked,
      size: settings.cameraSize,
    });
  } catch (err) {
    await stopAll(err?.message ? `Could not start the camera: ${err.message}` : 'Could not start the camera.');
  } finally {
    $('btn-camera').disabled = false;
  }
}

async function startKeyboard() {
  $('start-error').hidden = true;
  await signal.start({ mode: 'keyboard' });
  resetCounts();
  setCamera(false);
  setSwitchStatus('ready', readyText());
  enterBoard();
  speakHint('Press the Space key to choose what is highlighted.', true);
}

async function stopAll(errorText) {
  stopSpeaking();
  scanner.pause();
  stopDrill();
  await signal.stop();
  $('preview').srcObject?.getTracks?.().forEach((t) => t.stop());
  $('preview').srcObject = null;
  $('board-video').srcObject = null;
  setCamera(false);
  setSwitchStatus('off', 'Switch off');
  state.paused = false;
  state.pending = null;
  showBanner(null);
  toggleSignalView(false);
  show('start');
  if (errorText) showStartError(errorText);
  $('btn-camera').focus();
}

function showStartError(text) {
  $('start-error').hidden = false;
  $('start-error').textContent = text;
}

// ---------- setup ----------
function setStep(id, stateName, detail) {
  $(id).dataset.state = stateName;
  if (detail) $(`${id}-detail`).textContent = detail;
}

function setTicks(n) {
  document.querySelectorAll('.ticks i').forEach((t, i) => t.classList.toggle('on', i < n));
}

function resetSetup() {
  clearTimeout(state.setup.hintTimer);
  state.setup = { phase: 'frame', peaks: [], lastHint: '', lastSpokenAt: 0, hintTimer: 0, awaitingPeak: false };
  setStep('step-frame', 'active', 'Sit back so the camera sees your face and chest. Even light from the front.');
  setStep('step-learn', 'todo', 'AirSwitch learns what your normal breathing looks like.');
  setStep('step-calib', 'todo', 'When asked, take a quick, deep breath in, then breathe out normally.');
  $('learn-bar').style.width = '0%';
  setTicks(0);
  $('setup-result').textContent = '';
  $('frame-hint').textContent = 'Starting the camera…';
  $('frame-hint').className = 'frame-hint';
}

function speakHint(text, force = false) {
  if (!settings.hints) return;
  const now = Date.now();
  if (!force && now - state.setup.lastSpokenAt < 5000) return;
  state.setup.lastSpokenAt = now;
  speak(text);
}

function setupHint(ok, hint) {
  const text = ok ? 'Picture is good' : hint || 'Adjust the camera';
  if (text === state.setup.lastHint) return;
  state.setup.lastHint = text;
  $('frame-hint').textContent = text;
  $('frame-hint').className = `frame-hint ${ok ? 'ok' : 'bad'}`;
  // Speak a problem only if it lasts, so a flicker doesn't nag.
  clearTimeout(state.setup.hintTimer);
  if (!ok) {
    state.setup.hintTimer = setTimeout(() => {
      if (state.setup.lastHint === text && state.screen === 'setup') speakHint(text);
    }, 1500);
  }
}

// Frames the camera actually shows us, counted on the preview (setup screen only).
let previewFrames = [];
function watchCameraRate() {
  const video = $('preview');
  previewFrames = [];
  if (!video.requestVideoFrameCallback) return;
  const tick = (now) => {
    previewFrames.push(now);
    while (previewFrames.length && previewFrames[0] < now - 3000) previewFrames.shift();
    if (video.srcObject) video.requestVideoFrameCallback(tick);
  };
  video.requestVideoFrameCallback(tick);
}

function cameraReadout() {
  const cam = signal.cameraInfo();
  if (!cam) return '';
  const shown = previewFrames.length > 1 ? (previewFrames.length - 1) / ((previewFrames.at(-1) - previewFrames[0]) / 1000) : 0;
  let text = `Camera ${cam.width}×${cam.height}, ${Math.round(shown || cam.frameRate || 0)} frames a second · breathing samples: ${signal.sampleRate().toFixed(0)} a second`;
  if (signal.lowFrameRateShare() > 0.5) text += ' · the SDK says frames are arriving too slowly';
  return text;
}

/** Called every frame while on the setup screen. */
function setupProgress() {
  const s = state.setup;
  $('cam-info').textContent = cameraReadout();
  if (s.phase === 'frame' && signal.validationOk) {
    if (signal.traceSeen) {
      s.phase = 'learn';
      setStep('step-frame', 'done', 'Face and chest are in view.');
      setStep('step-learn', 'active', 'Breathe normally and keep still. This takes about 10 seconds of quiet breathing.');
      speakHint('Good. Now breathe normally for a few seconds.', true);
    } else {
      setStep('step-frame', 'active', 'Picture is good. Waiting for the breathing signal to start…');
    }
  } else if (s.phase === 'frame') {
    setStep('step-frame', 'active', 'Sit back so the camera sees your face and chest. Even light from the front.');
  }
  if (s.phase === 'learn') {
    const snap = signal.snapshot();
    const total = signal.options()?.minBaselineMs ?? 10000;
    $('learn-bar').style.width = `${Math.min(100, ((snap?.learnedMs ?? 0) / total) * 100)}%`;
    if (snap?.state && snap.state !== 'warming') startCalibration();
  }
}

function startCalibration() {
  const s = state.setup;
  if (s.phase !== 'learn') return;
  s.phase = 'calib';
  $('learn-bar').style.width = '100%';
  setStep('step-learn', 'done', 'Learned your normal breathing.');
  setStep('step-calib', 'active', 'Take a quick, deep breath in now. Then breathe out normally.');
  setSwitchStatus('ready', 'Practice breaths');
  signal.setRatio(CALIBRATION_RATIO);
  signal.setMaxPeak(Infinity); // a big practice breath must not be thrown away
  speakHint('Now take a quick, deep breath in.', true);
}

function calibTick() {
  setTicks(state.setup.peaks.length + 1);
  beep(880, 120);
}

function calibPeak(peak) {
  const s = state.setup;
  s.peaks.push(peak);
  const n = s.peaks.length;
  setTicks(n);
  if (n < 3) {
    setStep('step-calib', 'active', `Got ${n} of 3. Breathe normally for a moment, then one more quick, deep breath in.`);
    speakHint(n === 1 ? 'Good. And again.' : 'One more.', true);
    return;
  }
  finishCalibration(false);
}

function finishCalibration(skipped) {
  const s = state.setup;
  if (s.phase === 'done') return;
  s.phase = 'done';
  let message;
  if (skipped) {
    signal.setRatio(settings.ratio);
    signal.setMaxPeak(settings.maxPeak);
    message = `Using the saved sensitivity (${settings.ratio}×).`;
  } else {
    const { ratio, maxPeak, typical, ok } = ratioFromPeaks(s.peaks);
    settings.ratio = ratio;
    settings.maxPeak = maxPeak;
    saveSettings();
    signal.setRatio(ratio);
    signal.setMaxPeak(maxPeak);
    message = ok
      ? `Your quick breaths were about ${typical.toFixed(1)}× faster than normal breathing. The switch will fire at ${ratio}×.`
      : `Your quick breaths were only about ${typical == null ? '?' : typical.toFixed(1)}× faster than normal breathing, so the switch is set as sensitive as it goes (${ratio}×). Try bigger breaths, or move the camera closer.`;
  }
  setStep('step-calib', 'done', skipped ? 'Skipped.' : 'Done.');
  $('setup-result').textContent = message;
  const warming = signal.snapshot()?.state === 'warming';
  setSwitchStatus(warming ? 'learning' : 'ready', warming ? 'Still learning your breathing' : readyText());
  speakHint('All set.', true);
  setTimeout(
    () => {
      if (state.screen === 'setup') enterBoard();
    },
    skipped ? 400 : 3000,
  );
}

// ---------- board ----------
// Camera on the board: shows the breathing that drives the switch, and says what
// triggered each selection (so a demo can't be mistaken for hidden key presses).
function updateBoardCam() {
  $('board-cam').hidden = !(signal.mode === 'camera' && settings.boardCam);
}

let triggerTimer = 0;
function showTrigger(source) {
  const badge = $('cam-badge');
  badge.textContent = { breath: 'Breath', key: 'Space key', click: 'Click' }[source] ?? source;
  badge.classList.toggle('key', source !== 'breath');
  badge.hidden = false;
  $('board-cam').classList.toggle('fired', source === 'breath');
  clearTimeout(triggerTimer);
  triggerTimer = setTimeout(() => {
    badge.hidden = true;
    $('board-cam').classList.remove('fired');
  }, 900);
}

function resetCounts() {
  state.counts = { breath: 0, key: 0, click: 0 };
  renderCounts();
}

function countChoice(source) {
  state.counts[source] = (state.counts[source] ?? 0) + 1;
  renderCounts();
}

function renderCounts() {
  const { breath, key, click } = state.counts;
  $('cam-count').textContent = `Breath ${breath} · Space key ${key} · Click ${click}`;
}

function enterBoard() {
  show('board');
  updateBoardCam();
  state.paused = false;
  state.pending = null;
  showBanner(null);
  renderBoard(true);
  scanner.setStepMs(settings.stepMs);
  scanner.start(Date.now());
  renderHighlight();
  updateFoot();
}

function cellEl(r, c) {
  const el = document.createElement('div');
  el.className = 'cell';
  el.setAttribute('role', 'gridcell');
  el.dataset.r = String(r);
  el.dataset.c = String(c);
  return el;
}

function renderBoard(relayout = false) {
  const prevCount = state.rows.length;
  state.rows = rowsFor(state.page, predict(state.text), signal.mode === 'camera');
  $('message').textContent = state.text;
  const grid = $('grid');
  const body = state.rows.slice(0, -1);
  const ctrls = state.rows.at(-1);
  grid.className = `grid page-${state.page}`;

  if (relayout || prevCount !== state.rows.length) {
    grid.replaceChildren(
      ...body.map((row, r) => {
        const el = document.createElement('div');
        el.className = `row${state.page === 'letters' && r === 0 ? ' words' : ''}`;
        el.setAttribute('role', 'row');
        const n = document.createElement('span');
        n.className = 'n';
        const num = document.createElement('span');
        num.className = 'num';
        num.textContent = String(r + 1).padStart(2, '0');
        n.append(num);
        if (speaksAtOnce(row)) {
          // These rows speak as soon as a cell is picked.
          el.classList.add('says');
          const icon = document.createElement('i');
          icon.className = 'ph ph-speaker-simple-high';
          icon.title = 'Speaks at once';
          n.append(icon);
        }
        el.append(n, ...row.map((_, c) => cellEl(r, c)));
        return el;
      }),
    );
    $('controls').replaceChildren(...ctrls.map((_, c) => cellEl(state.rows.length - 1, c)));
    scanner.setLayout(
      state.rows.map((r) => r.length),
      Date.now(),
    );
  }
  // Labels change as the message changes (word suggestions).
  [...grid.children].forEach((rowEl, r) => {
    rowEl.querySelectorAll('.cell').forEach((c, i) => {
      const item = body[r][i];
      c.textContent = item.label;
      if (item.icon) {
        const icon = document.createElement('i');
        icon.className = `ph ${item.icon}`;
        icon.setAttribute('aria-hidden', 'true');
        c.prepend(icon);
      }
    });
  });
  [...$('controls').children].forEach((c, i) => {
    const item = ctrls[i];
    const icon = document.createElement('i');
    icon.className = `ph ${item.icon}`;
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.textContent = item.label;
    c.replaceChildren(icon, label);
    c.classList.toggle('danger', item.action.type === 'stop');
  });
}

/** Element for row r, cell c (the last row is the controls column). */
function cellAt(r, c) {
  if (r === state.rows.length - 1) return $('controls').children[c];
  return $('grid').children[r]?.querySelectorAll('.cell')[c];
}

function rowElAt(r) {
  return r === state.rows.length - 1 ? $('controls') : $('grid').children[r];
}

function renderHighlight() {
  for (const el of document.querySelectorAll('.row.on, .controls.on, .cell.on')) el.classList.remove('on');
  if (state.paused) return;
  const hl = scanner.current();
  rowElAt(hl.row)?.classList.add('on');
  if (hl.level === 'cells') cellAt(hl.row, hl.cell)?.classList.add('on');
  if (settings.readout) {
    const row = state.rows[hl.row];
    const label = hl.level === 'cells' ? row[hl.cell].label : row.map((i) => i.label).find(Boolean);
    if (label) speak(hl.level === 'cells' ? label : `${label} row`, { rate: 1.3 });
  }
}

function showBanner(text) {
  $('banner').hidden = !text;
  $('banner').textContent = text ?? '';
}

function resumeBoard(now) {
  state.paused = false;
  scanner.resume(now);
  showBanner(null);
  setSwitchStatus('ready', readyText());
  beep(660, 120);
  announce('Switch on again');
  renderHighlight();
}

function boardSelect(t, source, peak) {
  const now = Date.now();
  // A second breath confirms Clear or Stop camera.
  if (state.pending) {
    const pending = state.pending;
    state.pending = null;
    showBanner(null);
    if (now <= pending.until) {
      beep(880, 140);
      perform(pending.action, true);
      return;
    }
  }
  if (state.paused) {
    if (t - state.pausedSelectAt <= settings.resumeMs) {
      resumeBoard(now);
    } else {
      state.pausedSelectAt = t;
      const within = secs(settings.resumeMs);
      showBanner(signal.mode === 'camera' ? `One more breath within ${within} to carry on.` : `Press Space once more within ${within} to carry on.`);
      beep(440, 80);
    }
    return;
  }
  const weak = source === 'breath' && Number.isFinite(peak) && peak < WEAK_PEAK;
  const res = scanner.selectAt(t, now, source === 'key' ? 0 : undefined, { weak });
  if (res.kind === 'opened') {
    beep(520, 90);
    renderHighlight();
    return;
  }
  if (res.kind === 'chosen') choose(res.row, res.cell);
}

/** Do what a cell says, after a switch select or a direct click/tap. */
function choose(row, cell) {
  const item = state.rows[row]?.[cell];
  if (!item) return;
  const el = cellAt(row, cell);
  if (el) {
    el.classList.remove('chosen');
    void el.offsetWidth; // restart the animation
    el.classList.add('chosen');
  }
  beep(880, 140);
  state.choices++;
  perform(item.action, false);
  renderHighlight();
  updateFoot();
}

function perform(action, confirmed) {
  const now = Date.now();
  const before = state.text;
  if (action.confirm && !confirmed && !(action.type === 'clear' && !state.text)) {
    const what = action.type === 'stop' ? (signal.mode === 'camera' ? 'turn off the camera' : 'stop') : 'clear the message';
    const again = signal.mode === 'camera' ? 'Breathe again' : 'Press Space again';
    const windowMs = settings.confirmMs;
    state.pending = { action, until: now + windowMs };
    showBanner(`${again} within ${secs(windowMs)} to ${what}.`);
    setTimeout(() => {
      if (state.pending?.action === action) {
        state.pending = null;
        showBanner(null);
      }
    }, windowMs + 100);
    return;
  }
  switch (action.type) {
    case 'say':
      speak(action.text);
      announce(action.text);
      return;
    case 'chime':
      attentionChime();
      announce('Attention sound');
      return;
    case 'undo': {
      const prev = undo.pop();
      if (prev !== null) state.text = prev;
      else state.text = state.page === 'letters' ? deleteChar(state.text) : deleteWord(state.text);
      announce('Undone');
      renderBoard();
      return;
    }
    case 'add':
      state.text = appendWords(state.text, action.text);
      break;
    case 'char':
      state.text = appendChar(state.text, action.ch);
      break;
    case 'word':
      state.text = completeWord(state.text, action.word);
      break;
    case 'speak': {
      const out = forSpeech(state.text);
      if (out) speak(out);
      announce(out || 'Nothing to say yet');
      return;
    }
    case 'clear':
      state.text = '';
      break;
    case 'page':
      state.page = action.page;
      renderBoard(true);
      scanner.start(now);
      renderHighlight();
      return;
    case 'pause':
      state.paused = true;
      state.pausedSelectAt = -Infinity;
      scanner.pause();
      setSwitchStatus('paused', signal.mode === 'camera' ? 'Paused · two breaths to carry on' : 'Paused · press Space twice');
      showBanner(
        signal.mode === 'camera'
          ? `Switch paused. Two breaths within ${secs(settings.resumeMs)} to carry on.`
          : `Switch paused. Press Space twice within ${secs(settings.resumeMs)} to carry on.`,
      );
      return;
    case 'stop':
      stopAll();
      return;
    default:
      return;
  }
  if (state.text !== before) undo.push(before);
  renderBoard();
}

// Three rising notes, always played (even with tones off): it is how the person
// calls someone over. Not an alarm or an emergency call.
function attentionChime() {
  [660, 880, 1100].forEach((f, i) => setTimeout(() => tone(f, 260, 0.3), i * 280));
}

function updateFoot() {
  $('foot-mode').textContent = signal.mode === 'keyboard' ? 'Space key switch (no camera)' : `Breath switch · fires at ${signal.ratio}×`;
  $('foot-speed').textContent = `Scan ${(settings.stepMs / 1000).toFixed(1)} s`;
  $('foot-count').textContent = `${state.choices} ${state.choices === 1 ? 'choice' : 'choices'}`;
  const keyNote = $('foot-key');
  keyNote.classList.toggle('chip', breathOnly());
  keyNote.innerHTML = breathOnly() ? 'Breath only · Space key and clicks off' : '<kbd>Space</kbd> also selects';
  $('btn-signal').hidden = signal.mode !== 'camera';
}

// ---------- practice drill ----------
function enterPractice() {
  scanner.pause();
  show('practice');
  $('drill-results').hidden = true;
  $('cue').dataset.state = 'idle';
  $('cue-text').textContent = 'Ready';
  $('drill-progress').textContent =
    signal.mode === 'camera' && signal.snapshot()?.state === 'warming' ? 'The switch is still learning your breathing. Wait until it says Ready.' : '';
  $('btn-drill-start').focus();
}

function startDrill() {
  stopDrill();
  const prompts = makePromptTimes(Date.now(), { count: 12 });
  state.drill = { prompts, selects: [], next: 0, end: prompts.at(-1) + DRILL_WINDOW_MS, timer: 0, activeUntil: 0, hit: false };
  $('drill-results').hidden = true;
  $('btn-drill-start').disabled = true;
  $('cue').dataset.state = 'idle';
  $('cue-text').textContent = 'Wait…';
  state.drill.timer = setInterval(drillTick, 50);
}

function drillTick() {
  const d = state.drill;
  if (!d?.timer) return;
  const now = Date.now();
  const cue = $('cue');
  if (d.next < d.prompts.length && now >= d.prompts[d.next]) {
    d.activeUntil = d.prompts[d.next] + DRILL_WINDOW_MS;
    d.hit = false;
    d.next++;
    cue.dataset.state = 'now';
    $('cue-text').textContent = 'Now';
    beep(740, 160);
    $('drill-progress').textContent = `Prompt ${d.next} of ${d.prompts.length}`;
  } else if (cue.dataset.state !== 'idle' && now > d.activeUntil) {
    cue.dataset.state = 'idle';
    $('cue-text').textContent = 'Wait…';
  }
  if (now >= d.end) finishDrill();
}

function drillSelect(t) {
  const d = state.drill;
  if (!d?.timer) return;
  d.selects.push(t);
  if ($('cue').dataset.state === 'now' && !d.hit) {
    d.hit = true;
    $('cue').dataset.state = 'hit';
    $('cue-text').textContent = 'Got it';
    beep(880, 120);
  }
}

function finishDrill() {
  const d = state.drill;
  stopDrill();
  const r = scoreDrill(d.prompts, d.selects, { windowMs: DRILL_WINDOW_MS, end: d.end });
  $('cue').dataset.state = 'done';
  $('cue-text').textContent = `${r.hits} / ${r.prompts}`;
  $('drill-progress').textContent = '';
  const pct = (x) => (x == null ? '-' : `${Math.round(x * 100)}%`);
  let verdict;
  if (r.hitRate >= 0.85 && r.falsePerMin < 1) verdict = 'Reliable at this sensitivity.';
  else if (r.hitRate < 0.85) verdict = 'Some breaths were missed. Try bigger, quicker breaths, or a lower sensitivity number in Settings.';
  else verdict = 'The switch fired on its own. Try a higher sensitivity number in Settings, and sit still.';
  if (r.firstHalfHitRate != null && r.secondHalfHitRate != null && r.secondHalfHitRate < r.firstHalfHitRate - 0.25) {
    verdict += ' More were missed in the second half, which can mean tiredness: shorter sessions or a slower scan may help.';
  }
  const rows = [
    ['Caught', `${r.hits} of ${r.prompts} (${pct(r.hitRate)})`],
    ['Fired on its own', `${r.falsePresses} (${r.falsePerMin.toFixed(1)} a minute)`],
    ['Typical time to respond', r.medianReactionMs == null ? '-' : `${(r.medianReactionMs / 1000).toFixed(1)} s`],
    ['First half / second half', `${pct(r.firstHalfHitRate)} / ${pct(r.secondHalfHitRate)}`],
  ];
  const dl = $('drill-results');
  dl.replaceChildren(
    ...rows.flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
  const p = document.createElement('p');
  p.className = 'verdict';
  p.textContent = verdict;
  dl.append(p);
  dl.hidden = false;
  speak(`${r.hits} of ${r.prompts} caught.`);
}

function stopDrill() {
  if (state.drill?.timer) clearInterval(state.drill.timer);
  if (state.drill) state.drill.timer = 0;
  $('btn-drill-start').disabled = false;
}

// ---------- settings ----------
function openSettings() {
  $('set-step').value = String(settings.stepMs / 1000);
  $('out-step').textContent = (settings.stepMs / 1000).toFixed(1);
  $('set-ratio').value = String(signal.ratio);
  $('out-ratio').textContent = String(signal.ratio);
  $('set-readout').checked = settings.readout;
  $('set-hints').checked = settings.hints;
  $('set-sound').checked = settings.sound;
  $('set-night').checked = settings.night;
  $('set-camsize').value = settings.cameraSize;
  $('set-boardcam').checked = settings.boardCam;
  $('set-breathonly').checked = settings.breathOnly;
  $('set-confirm').value = String(settings.confirmMs / 1000);
  $('out-confirm').textContent = String(settings.confirmMs / 1000);
  $('set-resume').value = String(settings.resumeMs / 1000);
  $('out-resume').textContent = String(settings.resumeMs / 1000);
  $('settings').showModal();
}

function bindSettings() {
  $('set-step').addEventListener('input', (e) => {
    settings.stepMs = Math.round(Number(e.target.value) * 1000);
    $('out-step').textContent = (settings.stepMs / 1000).toFixed(1);
    scanner.setStepMs(settings.stepMs);
    saveSettings();
    updateFoot();
  });
  $('set-ratio').addEventListener('input', (e) => {
    settings.ratio = Number(e.target.value);
    $('out-ratio').textContent = String(settings.ratio);
    signal.setRatio(settings.ratio);
    saveSettings();
    updateFoot();
  });
  for (const [id, key] of [
    ['set-readout', 'readout'],
    ['set-hints', 'hints'],
    ['set-sound', 'sound'],
    ['set-night', 'night'],
  ]) {
    $(id).addEventListener('change', (e) => {
      settings[key] = e.target.checked;
      saveSettings();
      applyTheme();
    });
  }
  $('set-boardcam').addEventListener('change', (e) => {
    settings.boardCam = e.target.checked;
    saveSettings();
    updateBoardCam();
  });
  $('set-breathonly').addEventListener('change', (e) => {
    settings.breathOnly = e.target.checked;
    saveSettings();
    updateFoot();
  });
  for (const [id, key] of [
    ['confirm', 'confirmMs'],
    ['resume', 'resumeMs'],
  ]) {
    $(`set-${id}`).addEventListener('input', (e) => {
      settings[key] = Math.round(Number(e.target.value) * 1000);
      $(`out-${id}`).textContent = String(settings[key] / 1000);
      saveSettings();
    });
  }
  $('set-camsize').addEventListener('change', (e) => {
    settings.cameraSize = e.target.value;
    saveSettings();
  });
  $('set-flip').addEventListener('click', () => {
    settings.polarity = -signal.polarity;
    signal.setPolarity(settings.polarity);
    saveSettings();
    if (signal.mode === 'camera') setSwitchStatus('learning', 'Relearning your breathing');
  });
  $('set-test-voice').addEventListener('click', async () => {
    const how = await speak('This is the voice AirSwitch will use.');
    if (how === 'none') $('set-test-voice').textContent = 'No voice found on this computer';
  });
}

// ---------- signal view ----------
function toggleSignalView(force) {
  state.signalView = force ?? !state.signalView;
  $('signal-view').hidden = !state.signalView;
}

// ---------- loops ----------
function frame() {
  requestAnimationFrame(frame);
  if (signal.mode !== 'camera') return;
  const trace = signal.trace();
  drawStrip($('strip'), trace, { selects: state.selects });
  if (state.screen === 'board' && !$('board-cam').hidden) drawStrip($('board-strip'), trace, { selects: state.selects, viewMs: 10_000 });
  const snap = signal.snapshot();
  if (state.signalView) {
    drawSignal($('signal-canvas'), trace, { selects: state.selects });
    $('sv-stats').textContent = snap
      ? `${cameraReadout()} · switch ${snap.state} · fires at ${signal.ratio}× normal rise · trace direction ${signal.polarity > 0 ? '+' : '−'} · learned ${(snap.learnedMs / 1000).toFixed(0)} s`
      : '';
  }
  if (state.screen === 'setup') setupProgress();
  if (state.switchState === 'learning' && state.screen !== 'setup' && snap && snap.state !== 'warming') {
    setSwitchStatus('ready', readyText());
  }
}

setInterval(() => {
  if (state.screen === 'board' && !state.paused && scanner.tick(Date.now())) renderHighlight();
}, 40);

// ---------- input ----------
window.addEventListener('keydown', (e) => {
  if ($('settings').open) return;
  const live = state.screen === 'board' || state.screen === 'practice';
  if (e.key === ' ' && live) {
    e.preventDefault();
    if (!e.repeat && !breathOnly()) signal.keyPress();
  } else if (e.key === 'Escape' && signal.mode !== 'off') {
    e.preventDefault();
    stopAll();
  } else if ((e.key === 'm' || e.key === 'M') && signal.mode === 'camera') {
    signal.mark();
  } else if ((e.key === 'd' || e.key === 'D') && signal.mode === 'camera') {
    toggleSignalView();
  }
});

$('btn-camera').addEventListener('click', startCamera);
$('btn-keyboard').addEventListener('click', startKeyboard);
$('btn-skip-calib').addEventListener('click', () => finishCalibration(true));
$('btn-setup-back').addEventListener('click', () => stopAll());
$('btn-settings').addEventListener('click', openSettings);
$('btn-practice').addEventListener('click', enterPractice);
$('btn-drill-start').addEventListener('click', startDrill);
$('btn-drill-back').addEventListener('click', () => {
  stopDrill();
  enterBoard();
});
$('btn-signal').addEventListener('click', () => toggleSignalView());
// Direct selection: a helper, or anyone who can use a mouse or touch screen, can tap a cell.
for (const id of ['grid', 'controls']) {
  $(id).addEventListener('click', (e) => {
    const el = e.target.closest('.cell');
    if (!el || breathOnly()) return;
    if (state.paused) {
      // A helper can carry on with a click or tap (Pause must be undoable without the switch).
      resumeBoard(Date.now());
      return;
    }
    countChoice('click');
    showTrigger('click');
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);
    const item = state.rows[r]?.[c];
    const confirming = state.pending && state.pending.action.type === item?.action.type;
    state.pending = null;
    showBanner(null);
    if (confirming) perform(item.action, true);
    else choose(r, c);
    if (state.screen === 'board' && !state.paused) {
      scanner.start(Date.now());
      renderHighlight();
    }
  });
}
$('btn-signal-close').addEventListener('click', () => toggleSignalView(false));
window.addEventListener('beforeunload', () => signal.stop());

// ---------- boot ----------
(async () => {
  applyTheme();
  bindSettings();
  const config = await window.airswitch.getConfig();
  if (!config.hasKey) {
    $('key-status').hidden = false;
    $('key-status').textContent =
      'No API key found. Paste it into app/.env (SMARTSPECTRA_API_KEY=...) and restart. The Space key mode works without one.';
  }
  requestAnimationFrame(frame);
  $('btn-camera').focus();
})();
