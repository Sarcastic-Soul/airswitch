// Speech output. Uses the page's speechSynthesis when it has voices; on Linux without
// Chromium voices it falls back to the system's speech-dispatcher through the main process.

let voices = [];
const load = () => {
  voices = window.speechSynthesis?.getVoices?.() ?? [];
};
load();
window.speechSynthesis?.addEventListener?.('voiceschanged', load);

function pickVoice() {
  return voices.find((v) => v.default && v.lang?.startsWith('en')) ?? voices.find((v) => v.lang?.startsWith('en')) ?? voices[0];
}

// Until when a message (the person's own words) is being said. Read-out of the
// highlight never talks over it.
/** The person's latest message, being spoken. */
let current = null;
let messageUntil = 0;

/**
 * Speak text, interrupting anything already being said.
 * @param {string} text
 * @param {{ rate?: number, readout?: boolean }} [opts]  readout: a scan read-out, which is
 *   skipped while the person's message is still being said
 * @returns {Promise<'page' | 'system' | 'none' | 'skipped'>}
 */
export async function speak(text, { rate = 1, readout = false } = {}) {
  const clean = String(text ?? '').trim();
  if (!clean) return 'none';
  if (readout && Date.now() < messageUntil) return 'skipped';
  // Rough length of the message, in case the end event never comes.
  if (!readout) messageUntil = Date.now() + 1200 + clean.length * 90;
  if (voices.length && window.speechSynthesis) {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = rate;
    if (!readout) {
      current = u;
      // cancel() can fire 'end' on the old message; only the latest one may end the guard.
      u.onend = () => {
        if (current === u) messageUntil = Date.now() + 300;
      };
    }
    window.speechSynthesis.speak(u);
    return 'page';
  }
  try {
    return (await window.airswitch.speak(clean)) ? 'system' : 'none';
  } catch {
    return 'none';
  }
}

export function stopSpeaking() {
  messageUntil = 0;
  window.speechSynthesis?.cancel();
}

/** Short tones for feedback, made in code. */
let ctx = null;
export function tone(freq = 660, ms = 120, volume = 0.12) {
  try {
    ctx ??= new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(volume, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + ms / 1000);
  } catch {
    // Sound is optional.
  }
}
