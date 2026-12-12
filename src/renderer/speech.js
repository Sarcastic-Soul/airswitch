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

/**
 * Speak text, interrupting anything already being said.
 * @param {string} text
 * @param {{ rate?: number }} [opts]
 * @returns {Promise<'page' | 'system' | 'none'>}
 */
export async function speak(text, { rate = 1 } = {}) {
  const clean = String(text ?? '').trim();
  if (!clean) return 'none';
  if (voices.length && window.speechSynthesis) {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(clean);
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = rate;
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
