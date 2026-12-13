// AirSwitch renderer: screens, setup flow, scanning board, practice drill, settings.
import { createSignal, CAMERA_SIZES } from './signal.js';
import { speak, stopSpeaking, tone } from './speech.js';
import { drawStrip, drawSignal } from './strip.js';
import { rowsFor, speaksAtOnce } from './pages.js';
import { createScanner } from '../core/scanner.js';
import { appendWords, appendChar, completeWord, deleteChar, deleteWord, predict, forSpeech, createUndo } from '../core/composer.js';
import { makePromptTimes, scoreDrill } from '../core/drill.js';
import { ratioFromPeaks, CALIBRATION_RATIO, DEFAULT_RATIO, DEFAULT_MAX_PEAK, MIN_MAX_PEAK } from '../core/calibrate.js';

const $ = (id) => document.getElementById(id);
const DRILL_WINDOW_MS = 3000;
// Breath selects arrive up to about a second after the breath; the drill waits this long
// after its last window before scoring, and ignores selects for this long after.
const DRILL_LATE_MS = 1500;
// A breath that only just reached the select line (peak under this many times the
// line) is "weak": if it opens a row, the row closes after one loop instead of two.
const WEAK_PEAK = 1.3;
// A breath is detected up to about a second after it starts, so one taken just before a
// confirm window ends still counts. Not shown in the countdown.
const CONFIRM_GRACE_MS = 1000;

// ---------- settings (kept on this computer) ----------
const SETTINGS_KEY = 'airswitch.settings.v1';
const DEFAULTS = {
  stepMs: 1500,
  ratio: DEFAULT_RATIO,
  maxPeak: DEFAULT_MAX_PEAK,
  polarity: 1,
  readout: false,
  hints: true,
  sound: true,
  night: false,
  cameraSize: 'medium',
  boardCam: true,
  breathOnly: false,
  confirmMs: 6000,
  resumeMs: 5000,
  // Settings format: 2 moved the confirm and resume windows from 4 s and 3 s to 6 s and 5 s.
  v: 2,
  autoRest: true,
  myPhrases: '',
};
// The board rests (pauses) after this long with no choice, so a sleeping person's sighs
// don't start speaking.
const REST_AFTER_MS = 5 * 60_000;

/** Saved settings, checked: anything missing, the wrong type or out of range gets the default. */
function cleanSettings(saved) {
  const out = { ...DEFAULTS };
  if (!saved || typeof saved !== 'object') return out;
  const num = (key, lo, hi) => {
    const v = saved[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi) out[key] = v;
  };
  num('stepMs', 1200, 6000);
  num('ratio', 2, 6);
  // Older versions could save a low limit (9) that blocked real breaths; those reset to the default.
  num('maxPeak', MIN_MAX_PEAK, 40);
  num('confirmMs', 2000, 10_000);
  num('resumeMs', 2000, 10_000);
  // 4 s and 3 s were too short to breathe out and in again; move people still on those old defaults.
  if (saved.v !== 2) {
    if (out.confirmMs === 4000) out.confirmMs = DEFAULTS.confirmMs;
    if (out.resumeMs === 3000) out.resumeMs = DEFAULTS.resumeMs;
  }
  if (saved.polarity === 1 || saved.polarity === -1) out.polarity = saved.polarity;
  for (const key of ['readout', 'hints', 'sound', 'night', 'boardCam', 'breathOnly', 'autoRest']) {
    if (typeof saved[key] === 'boolean') out[key] = saved[key];
  }
  if (Object.hasOwn(CAMERA_SIZES, saved.cameraSize)) out.cameraSize = saved.cameraSize;
  if (typeof saved.myPhrases === 'string') out.myPhrases = saved.myPhrases.slice(0, 600);
  return out;
}

const settings = (() => {
  try {
    return cleanSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}'));
  } catch {
    return { ...DEFAULTS };
  }
})();
const saveSettings = () => {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the setting still applies until the app closes.
  }
};

// ---------- state ----------
const state = {
  screen: 'start',
  page: /** @type {'phrases' | 'letters'} */ ('phrases'),
  text: '',
  rows: [],
  paused: false,
  pausedSelectAt: -Infinity,
  pauseResting: false,
  pending: /** @type {null | { action: any, until: number }} */ (null),
  // The last cell chosen, so a confirm can keep it marked.
  chosen: /** @type {null | { row: number, cell: number }} */ (null),
  choices: 0,
  // Bumped by every stop, so timers and starts from an earlier session can tell.
  session: 0,
  settingsOpen: false,
  lastChoiceAt: 0,
  // Selections since the last thing was said, for "Said: ... · took 2 breaths".
  sinceSaid: 0,
  shape: '',
  // What made each choice on the board, shown on the camera tile.
  counts: { breath: 0, key: 0, click: 0 },
  selects: /** @type {number[]} */ ([]),
  // Breaths that crossed the line but were held back (too big, talking, unclear picture).
  blocked: /** @type {number[]} */ ([]),
  blockedNote: /** @type {null | { text: string, until: number }} */ (null),
  blockedTimer: 0,
  switchState: 'off',
  setup: { phase: 'frame', peaks: /** @type {number[]} */ ([]), lastHint: '', lastSpokenAt: 0, hintTimer: 0, awaitingPeak: false },
  drill: /** @type {any} */ (null),
  drillDoneAt: 0,
  signalView: false,
};

const scanner = createScanner({ stepMs: settings.stepMs });
let undo = createUndo();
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
    if (state.settingsOpen) return; // a helper is changing settings; the board is on hold
    if (state.screen === 'board') {
      showTrigger(e.source);
      countChoice(e.source);
      state.sinceSaid++;
      boardSelect(e.t, e.source, e.peak);
    } else if (state.screen === 'practice') {
      // After a drill, the switch itself goes back to the board (no hands needed).
      // (A breath detected just after the drill ended still belongs to the drill, so wait a moment.)
      if (!state.drill?.timer && $('cue').dataset.state === 'done') {
        if (Date.now() - state.drillDoneAt > DRILL_LATE_MS) enterBoard();
      } else drillSelect(e.t);
    }
    else if (state.screen === 'setup' && state.setup.phase === 'calib') {
      state.setup.awaitingPeak = true;
      calibTick();
    } else if (state.screen === 'setup' && state.setup.phase === 'done') {
      enterBoard(); // "All set" is showing: a breath now goes straight to the board
    }
  },
  onSwitch(ev) {
    if (ev.type === 'ready') {
      if (state.screen === 'setup' && state.setup.phase === 'learn') startCalibration();
      else if (!state.paused) setSwitchStatus('ready', readyText());
    } else if (ev.type === 'suppressed') {
      noteBlocked(ev);
      if (state.switchState !== 'paused') {
        const why = { talking: 'Talking · switch held', 'too-big': 'Big movement · ignored' }[ev.reason] ?? 'Picture unclear · switch held';
        setSwitchStatus('blocked', why);
        const mine = ++state.blockedTimer;
        setTimeout(() => {
          if (mine === state.blockedTimer && state.switchState === 'blocked' && !signal.talking) setSwitchStatus('ready', readyText());
        }, 3000);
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
    if (fatal) {
      stopAll(text);
      return;
    }
    // A one-off the SDK gets past by itself: say so briefly and carry on.
    if (state.switchState !== 'paused') {
      setSwitchStatus('blocked', 'Camera hiccup · carrying on');
      setTimeout(() => {
        if (state.switchState === 'blocked') setSwitchStatus('ready', readyText());
      }, 2000);
    }
  },
});
signal.setRatio(settings.ratio);
signal.setMaxPeak(settings.maxPeak);
signal.setPolarity(settings.polarity);

// ---------- start / stop ----------
async function startCamera() {
  // Disabled before the first wait, so a double-click can't start two cameras.
  if ($('btn-camera').disabled) return;
  $('btn-camera').disabled = true;
  $('start-error').hidden = true;
  const session = state.session;
  try {
    const config = await window.airswitch.getConfig();
    if (!config.hasKey) {
      showStartError('No API key yet. Paste it into the .env file in the AirSwitch folder (SMARTSPECTRA_API_KEY=...) and restart the app.');
      return;
    }
    show('setup');
    resetSetup();
    resetCounts();
    setCamera(true);
    setSwitchStatus('learning', 'Getting ready');
    signal.setRatio(settings.ratio);
    signal.setMaxPeak(settings.maxPeak);
    const started = await signal.start({
      mode: 'camera',
      apiKey: config.apiKey,
      telemetry: $('opt-telemetry').checked,
      saveLog: $('opt-log').checked,
      size: settings.cameraSize,
    });
    if (started && session === state.session) window.airswitch.keepAwake(true);
  } catch (err) {
    if (session !== state.session) return; // stopped on purpose while starting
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
  state.session++;
  window.airswitch.keepAwake(false);
  stopSpeaking();
  // Nothing is kept: the message, page and counts start fresh next time.
  state.text = '';
  state.page = 'phrases';
  state.choices = 0;
  undo = createUndo();
  showSaid(null);
  state.sinceSaid = 0;
  scanner.pause();
  stopDrill();
  endConfirm();
  // Leave the board at once: shutting the SDK down can take a moment.
  show('start');
  setSwitchStatus('off', 'Turning off…');
  await signal.stop();
  $('preview').srcObject?.getTracks?.().forEach((t) => t.stop());
  $('preview').srcObject = null;
  $('board-video').srcObject = null;
  // Blank the breathing strips, so no old trace stays on screen.
  for (const id of ['strip', 'board-strip']) {
    const c = $(id);
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  }
  setCamera(false);
  setSwitchStatus('off', 'Switch off');
  state.paused = false;
  endConfirm();
  toggleSignalView(false);
  if (state.settingsOpen) $('settings').close();
  show('start');
  if (errorText) showStartError(errorText);
  // Focus the heading, not "Turn on camera": a stray Space must not start the camera.
  $('start-title').focus({ focusVisible: false });
}

function showStartError(text) {
  $('start-error').hidden = false;
  $('start-error').textContent = text;
}

// ---------- setup ----------
const FRAME_TEXT = 'The camera needs to see the face and upper chest, with even light from the front. Move the laptop, not the person.';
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
  setStep('step-frame', 'active', FRAME_TEXT);
  setStep('step-learn', 'todo', 'AirSwitch learns what your normal breathing looks like.');
  setStep('step-calib', 'todo', 'When asked, take a quick, deep breath in, then breathe out normally. Rest whenever you need to.');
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
    setStep('step-frame', 'active', FRAME_TEXT);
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
    message = `Using the saved sensitivity (${settings.ratio}).`;
  } else {
    const { ratio, maxPeak, typical, ok } = ratioFromPeaks(s.peaks);
    settings.ratio = ratio;
    settings.maxPeak = maxPeak;
    saveSettings();
    signal.setRatio(ratio);
    signal.setMaxPeak(maxPeak);
    message = ok
      ? `Your quick breaths were about ${typical.toFixed(1)} times faster than normal breathing. Sensitivity set to ${ratio}.`
      : `Your quick breaths were only about ${typical == null ? '?' : typical.toFixed(1)} times faster than normal breathing, so the switch is set as easy to trigger as it goes (${ratio}). Try quicker breaths, or move the camera closer.`;
  }
  setStep('step-calib', 'done', skipped ? 'Skipped.' : 'Done.');
  $('setup-result').textContent = message;
  const warming = signal.snapshot()?.state === 'warming';
  setSwitchStatus(warming ? 'learning' : 'ready', warming ? 'Still learning your breathing' : readyText());
  speakHint('All set. One breath opens a row, the next one picks.', true);
  const session = state.session;
  setTimeout(
    () => {
      if (state.session === session && state.screen === 'setup') enterBoard();
    },
    skipped ? 400 : 1500,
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

// "Said: ..." under the message: what was just spoken, and how many choices it took.
let saidTimer = 0;
function showSaid(text) {
  clearTimeout(saidTimer);
  const el = $('said');
  if (!text) {
    el.classList.remove('on');
    return;
  }
  const n = state.sinceSaid;
  const unit = signal.mode === 'camera' ? (n === 1 ? 'breath' : 'breaths') : n === 1 ? 'choice' : 'choices';
  el.textContent = n > 0 ? `Said: “${text}” · took ${n} ${unit}` : `Said: “${text}”`;
  el.classList.add('on');
  state.sinceSaid = 0;
  saidTimer = setTimeout(() => el.classList.remove('on'), 15_000);
}

/** Show or clear the warning that the camera can't see well enough to use the switch. */
const BLOCKED_TEXT = {
  'too-big': 'That breath was ignored: it was so big it looked like a movement. A short, quick breath in works best.',
  talking: 'That breath was ignored because of talking. Stay quiet for 2 seconds, then breathe.',
  framing: 'That breath was ignored: the camera could not see the face and chest clearly.',
};

/** A breath crossed the line but was held back: mark it on the graph and say why for a few seconds. */
function noteBlocked(ev) {
  state.blocked.push(ev.t);
  if (state.blocked.length > 20) state.blocked.shift();
  if (state.screen === 'board') {
    state.blockedNote = { text: BLOCKED_TEXT[ev.reason] ?? BLOCKED_TEXT.framing, until: Date.now() + 5000 };
  }
}

function setBoardWarn(text) {
  const el = $('board-warn');
  if ((el.hidden ? null : el.textContent) === text) return;
  el.hidden = !text;
  el.textContent = text ?? '';
}

function enterBoard() {
  show('board');
  updateBoardCam();
  state.paused = false;
  endConfirm();
  state.lastChoiceAt = Date.now();
  $('screen-board').classList.remove('paused');
  if (state.switchState === 'paused') setSwitchStatus('ready', readyText());
  showBanner(null);
  renderBoard(true);
  scanner.setStepMs(settings.stepMs);
  scanner.start(Date.now(), true);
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

/**
 * Draw the board for the current page and message.
 * @param {boolean} [relayout]  rebuild even if the shape is the same
 * @param {boolean} [afterPick]  this follows a choice: the first row stays up longer
 */
function renderBoard(relayout = false, afterPick = false) {
  state.rows = rowsFor(state.page, predict(state.text), signal.mode === 'camera', {
    myPhrases: settings.myPhrases,
    hasMessage: !!state.text.trim(),
  });
  $('message').textContent = state.text;
  $('message').classList.toggle('long', state.text.length > 34);
  const grid = $('grid');
  const body = state.rows.slice(0, -1);
  const ctrls = state.rows.at(-1);
  grid.className = `grid page-${state.page}`;
  const shape = `${state.page}:${state.rows.map((r) => r.length).join(',')}`;

  if (relayout || shape !== state.shape) {
    state.shape = shape;
    grid.replaceChildren(
      ...body.map((row, r) => {
        const el = document.createElement('div');
        const words = row.some((i) => i.action.type === 'word');
        el.className = `row${words ? ' words' : ''}`;
        el.setAttribute('role', 'row');
        const n = document.createElement('span');
        n.className = 'n';
        n.setAttribute('role', 'rowheader');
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
    $('ctrl-num').textContent = String(state.rows.length).padStart(2, '0');
    scanner.setLayout(
      state.rows.map((r) => r.length),
      Date.now(),
      afterPick,
    );
  }
  // Labels change as the message changes (word suggestions).
  [...grid.children].forEach((rowEl, r) => {
    rowEl.querySelectorAll('.cell').forEach((c, i) => {
      const item = body[r][i];
      c.textContent = item.label;
      c.classList.toggle('has-icon', !!item.icon);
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
  for (const el of document.querySelectorAll('.row.on, .controls.on, .cell.on')) {
    el.classList.remove('on');
    el.removeAttribute('aria-current');
  }
  const camera = signal.mode === 'camera';
  if (state.paused || state.settingsOpen) {
    $('step-hint').textContent = state.paused ? 'Paused' : 'On hold while Settings is open';
    return;
  }
  if (state.pending) {
    // The board is frozen on the control waiting for its second breath.
    $('step-hint').textContent = camera ? 'Breathe again to confirm, or wait' : 'Press again to confirm, or wait';
    return;
  }
  const hl = scanner.current();
  const rowEl = rowElAt(hl.row);
  rowEl?.classList.add('on');
  rowEl?.setAttribute('aria-current', 'true');
  const cell = hl.level === 'cells' ? cellAt(hl.row, hl.cell) : null;
  cell?.classList.add('on');
  cell?.setAttribute('aria-current', 'true');
  (cell ?? rowEl)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  // Say which of the two steps this is, so a first-time helper can follow it.
  $('step-hint').textContent =
    hl.level === 'rows'
      ? `${camera ? 'Breath' : 'Press'} 1 of 2: pick a row`
      : `${camera ? 'Breath' : 'Press'} 2 of 2: pick an item`;
  if (settings.readout) {
    const row = state.rows[hl.row];
    const last = hl.row === state.rows.length - 1;
    const text =
      hl.level === 'cells'
        ? row[hl.cell].label
        : last
          ? 'Controls'
          : row
              .map((i) => i.label)
              .filter(Boolean)
              .slice(0, 2)
              .join(', ');
    if (text) speak(text, { rate: 1.3, readout: true });
  }
}

/**
 * The message over the top of the board (confirm, pause, attention).
 * @param {string | null} text
 * @param {number} [ms]  show a countdown bar this long
 */
function showBanner(text, ms = 0) {
  const banner = $('banner');
  banner.hidden = !text;
  $('banner-text').textContent = text ?? '';
  const bar = $('banner-bar');
  bar.hidden = !ms;
  if (ms) {
    bar.style.animation = 'none';
    void bar.offsetWidth; // restart the countdown
    bar.style.animation = `countdown ${ms}ms linear forwards`;
  }
  if (text && settings.readout) speak(text);
}

function resumeBoard(now) {
  state.paused = false;
  state.lastChoiceAt = now;
  $('screen-board').classList.remove('paused');
  scanner.resume(now, true);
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
    // The scanner is frozen while a confirm waits, so any breath now is the second one.
    const pending = state.pending;
    endConfirm();
    if (now <= pending.until) {
      beep(880, 140);
      perform(pending.action, true);
    }
    restartScan(now);
    return;
  }
  if (state.paused) {
    if (now - state.pausedSelectAt <= settings.resumeMs + CONFIRM_GRACE_MS) {
      resumeBoard(now);
    } else {
      state.pausedSelectAt = now;
      const within = secs(settings.resumeMs);
      showBanner(
        signal.mode === 'camera' ? `One more breath within ${within} to carry on.` : `Press Space once more within ${within} to carry on.`,
        settings.resumeMs,
      );
      beep(440, 80);
      // No second breath in time: back to the plain pause message, and start over.
      setTimeout(() => {
        if (state.paused && state.pausedSelectAt === now) {
          state.pausedSelectAt = -Infinity;
          showPauseBanner();
        }
      }, settings.resumeMs + CONFIRM_GRACE_MS);
    }
    return;
  }
  const weak = source === 'breath' && Number.isFinite(peak) && peak < WEAK_PEAK;
  const res = scanner.selectAt(t, now, source === 'key' ? 0 : undefined, { weak });
  if (res.kind === 'opened') {
    state.lastChoiceAt = now;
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
  state.chosen = { row, cell };
  const el = cellAt(row, cell);
  if (el) {
    el.classList.remove('chosen');
    void el.offsetWidth; // restart the animation
    el.classList.add('chosen');
    setTimeout(() => el.classList.remove('chosen'), 450);
  }
  beep(880, 140);
  state.choices++;
  state.lastChoiceAt = Date.now();
  perform(item.action, false);
  renderHighlight();
  updateFoot();
}

function perform(action, confirmed) {
  const now = Date.now();
  const before = state.text;
  if (action.confirm && !confirmed && !(action.type === 'clear' && !state.text)) {
    askConfirm(action, now);
    return;
  }
  switch (action.type) {
    case 'say':
      speak(action.text);
      announce(action.text);
      showSaid(action.text);
      return;
    case 'chime':
      attentionChime();
      announce('Attention sound');
      showBanner('Calling someone over. AirSwitch is not an emergency call or alarm.', 4000);
      setTimeout(() => {
        if (!state.pending && !state.paused) showBanner(null);
      }, 4000);
      return;
    case 'undo': {
      const prev = undo.pop();
      if (prev !== null) state.text = prev;
      else state.text = state.page === 'letters' ? deleteChar(state.text) : deleteWord(state.text);
      announce('Undone');
      renderBoard(false, true);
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
      if (out) {
        speak(out);
        showSaid(out);
      }
      announce(out || 'Nothing to say yet');
      return;
    }
    case 'clear':
      state.text = '';
      break;
    case 'page':
      state.page = action.page;
      renderBoard(true, true);
      scanner.start(now, true);
      renderHighlight();
      return;
    case 'pause':
      pauseBoard(false);
      return;
    case 'stop':
      stopAll();
      return;
    default:
      return;
  }
  if (state.text !== before) undo.push(before);
  renderBoard(false, true);
}

/**
 * Clear and Stop need a second breath. The scanner stops on the chosen control until the
 * second breath comes or the window ends, so a late second breath can't pick something else.
 */
function askConfirm(action, now) {
  const what = action.type === 'stop' ? (signal.mode === 'camera' ? 'turn off the camera' : 'stop') : 'clear the message';
  const again = signal.mode === 'camera' ? 'Breathe again' : 'Press Space again';
  const windowMs = settings.confirmMs;
  const pending = { action, until: now + windowMs + CONFIRM_GRACE_MS };
  state.pending = pending;
  scanner.pause();
  $('screen-board').classList.add('confirming');
  const at = state.chosen;
  if (at) cellAt(at.row, at.cell)?.classList.add('confirm');
  beep(440, 160);
  showBanner(`${again} within ${secs(windowMs)} to ${what}. Or wait, and nothing changes.`, windowMs);
  renderHighlight();
  setTimeout(() => {
    if (state.pending !== pending) return;
    endConfirm();
    announce('Cancelled');
    restartScan(Date.now());
  }, windowMs + CONFIRM_GRACE_MS);
}

/** Drop a waiting confirm and its on-screen marks (does not restart the scanner). */
function endConfirm() {
  state.pending = null;
  $('screen-board').classList.remove('confirming');
  for (const el of document.querySelectorAll('.cell.confirm')) el.classList.remove('confirm');
  showBanner(null);
}

/** Start scanning again from the top, if the board is live. */
function restartScan(now) {
  if (state.screen !== 'board' || state.paused || state.settingsOpen || state.pending) return;
  scanner.start(now, true);
  renderHighlight();
}

/** @param {boolean} resting  paused by itself after a long time with no choice */
function pauseBoard(resting) {
  state.paused = true;
  state.pausedSelectAt = -Infinity;
  scanner.pause();
  $('screen-board').classList.add('paused');
  renderHighlight();
  beep(330, 200);
  const camera = signal.mode === 'camera';
  setSwitchStatus('paused', camera ? 'Paused · two breaths to carry on' : 'Paused · press Space twice');
  state.pauseResting = resting;
  showPauseBanner();
}

function showPauseBanner() {
  const how = signal.mode === 'camera' ? `Two breaths within ${secs(settings.resumeMs)}` : `Press Space twice within ${secs(settings.resumeMs)}`;
  showBanner(`${state.pauseResting ? 'Resting after a quiet while.' : 'Switch paused.'} ${how} to carry on (or click).`);
}

// Three rising notes, always played (even with tones off): it is how the person
// calls someone over. Not an alarm or an emergency call.
function attentionChime() {
  [660, 880, 1100].forEach((f, i) => setTimeout(() => tone(f, 260, 0.3), i * 280));
}

function updateFoot() {
  $('foot-mode').textContent = signal.mode === 'keyboard' ? 'Space key switch (no camera)' : `Breath switch · sensitivity ${signal.ratio}`;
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
  if (now >= d.end + DRILL_LATE_MS) finishDrill();
}

function drillSelect(t) {
  const d = state.drill;
  if (!d?.timer) return;
  d.selects.push(t);
  // Judge by when the breath crossed the line, not when it was detected.
  const p = d.prompts[d.next - 1];
  if (p != null && t >= p && t <= p + DRILL_WINDOW_MS && !d.hit) {
    d.hit = true;
    $('cue').dataset.state = 'hit';
    $('cue-text').textContent = 'Got it';
    beep(880, 120);
  }
}

function finishDrill() {
  const d = state.drill;
  stopDrill();
  state.drillDoneAt = Date.now();
  const r = scoreDrill(d.prompts, d.selects, { windowMs: DRILL_WINDOW_MS, end: d.end });
  $('cue').dataset.state = 'done';
  $('cue-text').textContent = `${r.hits} / ${r.prompts}`;
  $('drill-progress').textContent = signal.mode === 'camera' ? 'One breath goes back to the board.' : 'Press Space to go back to the board.';
  const pct = (x) => (x == null ? '-' : `${Math.round(x * 100)}%`);
  const camera = signal.mode === 'camera';
  let verdict;
  if (r.hitRate >= 0.85 && r.falsePerMin < 1) verdict = 'Met the target in this short test: at least 85% caught, and under 1 a minute on its own.';
  else if (r.hitRate < 0.85) {
    verdict = camera
      ? 'Some breaths were missed. Try quicker, deeper breaths, or make the switch easier to trigger in Settings (a lower sensitivity number).'
      : 'Some prompts were missed. A slower scan speed in Settings gives more time.';
  } else {
    verdict = camera
      ? 'The switch fired on its own. Make it harder to trigger in Settings (a higher sensitivity number), and keep still.'
      : 'Space was pressed outside the prompts.';
  }
  if (r.firstHalfHitRate != null && r.secondHalfHitRate != null && r.secondHalfHitRate < r.firstHalfHitRate - 0.25) {
    verdict += ' More were missed in the second half: shorter sessions, more rests or a slower scan may help.';
  }
  const rows = [
    ['Caught', `${r.hits} of ${r.prompts} (${pct(r.hitRate)})`],
    [signal.mode === 'camera' ? 'Fired on its own' : 'Extra presses', `${r.falsePresses} (${r.falsePerMin.toFixed(1)} a minute)`],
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
  if (state.pending) endConfirm();
  if (state.screen === 'practice' && state.drill?.timer) {
    // The drill would keep prompting behind the dialog and score breaths it never saw.
    stopDrill();
    $('cue').dataset.state = 'idle';
    $('cue-text').textContent = 'Stopped';
    $('drill-progress').textContent = 'Drill stopped for Settings. Start it again when ready.';
  }
  state.settingsOpen = true;
  if (state.screen === 'board' && !state.paused) {
    scanner.pause();
    renderHighlight();
  }
  // Camera-only settings mean nothing in Space-key mode.
  const keyOnly = signal.mode === 'keyboard';
  for (const el of document.querySelectorAll('#settings .cam-only')) el.hidden = keyOnly;
  $('set-myphrases').value = settings.myPhrases;
  $('set-autorest').checked = settings.autoRest;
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
  $('settings').addEventListener('close', () => {
    state.settingsOpen = false;
    state.lastChoiceAt = Date.now(); // time in Settings is not idle time

    if (state.screen === 'board') {
      renderBoard(true, true);
      if (!state.paused) scanner.start(Date.now(), true);
      renderHighlight();
      updateFoot();
    }
  });
  $('set-myphrases').addEventListener('input', (e) => {
    settings.myPhrases = e.target.value.slice(0, 600);
    saveSettings();
  });
  $('set-autorest').addEventListener('change', (e) => {
    settings.autoRest = e.target.checked;
    saveSettings();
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
  drawStrip($('strip'), trace, { selects: state.selects, blocked: state.blocked });
  if (state.screen === 'board' && !$('board-cam').hidden) drawStrip($('board-strip'), trace, { selects: state.selects, blocked: state.blocked, viewMs: 10_000 });
  const snap = signal.snapshot();
  if (state.signalView) {
    drawSignal($('signal-canvas'), trace, { selects: state.selects });
    const steady = signal.breathingRate()?.stable;
    $('sv-stats').textContent = snap
      ? `${cameraReadout()} · switch ${snap.state} · fires at ${signal.ratio}× normal rise · trace direction ${signal.polarity > 0 ? '+' : '−'} · learned ${(snap.learnedMs / 1000).toFixed(0)} s · SDK says the signal is ${steady ? 'steady' : 'settling'}`
      : '';
  }
  if (state.screen === 'board') watchBoardSignal();
  if (state.screen === 'setup') setupProgress();
  if (state.switchState === 'learning' && state.screen !== 'setup' && snap && snap.state !== 'warming') {
    setSwitchStatus('ready', readyText());
  }
}

/** On the board: warn when the camera can't see well enough, or the signal stops. */
function watchBoardSignal() {
  const lost = signal.msSinceMetrics() > 3000;
  const picture = signal.picture();
  let warn = null;
  if (lost) warn = 'No signal from the camera. Helper: check the camera and light.';
  else if (!picture.ok) warn = `Switch held: ${picture.hint || 'face and chest not in view'}`;
  else if (state.blockedNote && Date.now() < state.blockedNote.until) warn = state.blockedNote.text;
  setBoardWarn(warn);
  const steady = !!signal.breathingRate()?.stable;
  const text = lost ? 'Signal: none' : steady ? 'Signal: steady' : 'Signal: settling';
  if ($('cam-signal').textContent !== text) {
    $('cam-signal').textContent = text;
    $('cam-signal').dataset.state = lost ? 'lost' : steady ? 'steady' : 'settling';
  }
}

setInterval(() => {
  if (state.screen !== 'board' || state.paused || state.settingsOpen) return;
  const now = Date.now();
  if (settings.autoRest && !state.pending && now - state.lastChoiceAt > REST_AFTER_MS) {
    pauseBoard(true);
    return;
  }
  if (scanner.tick(now)) renderHighlight();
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
    if (!el) return;
    if (state.paused) {
      // A helper can carry on with a click or tap (Pause must be undoable without the switch).
      resumeBoard(Date.now());
      return;
    }
    if (breathOnly() || state.settingsOpen) return;
    countChoice('click');
    showTrigger('click');
    state.sinceSaid++;
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);
    const item = state.rows[r]?.[c];
    const confirming = state.pending && state.pending.action.type === item?.action.type;
    if (state.pending) endConfirm();
    if (confirming) perform(item.action, true);
    else choose(r, c);
    restartScan(Date.now());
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
      'No API key found. Paste it into the .env file in the AirSwitch folder (SMARTSPECTRA_API_KEY=...) and restart. The Space key mode works without one.';
  }
  requestAnimationFrame(frame);
  $('start-title').focus({ focusVisible: false });
})();
