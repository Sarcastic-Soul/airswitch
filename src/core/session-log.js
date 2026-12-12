// Session logs: one JSON object per line. Metrics only, never video.
// Written by the app (live sessions) and by scripts/probe-video.mjs (video files),
// read by scripts/analyse.mjs.
//
// Line kinds:
//   { k: 'meta', source, startedAt, sdkVersion, note? }
//   { k: 'm', at, upper, lower, rate, talking, stable }   metrics (times in ms, SDK clock)
//   { k: 'v', at, code, hint }                             validation status
//   { k: 'p', at, status }                                 processing status
//   { k: 'e', at, code, message, retryable }               SDK error
//   { k: 'mark', at }                                      "I did a deliberate breath now" (key press, live only)
//
// `at` is the SDK timestamp in ms where the SDK gives one, otherwise wall-clock ms.

/**
 * @param {string} text
 * @returns {any[]}
 */
export function parseSessionLog(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try {
      out.push(JSON.parse(s));
    } catch {
      // A torn last line (app closed mid-write) is fine to skip.
    }
  }
  return out;
}

/** @param {object} entry */
export const toLine = (entry) => `${JSON.stringify(entry)}\n`;
