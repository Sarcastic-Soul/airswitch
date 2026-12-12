// Practice drill: the app says "now" at random moments; the person answers with a
// deliberate breath. Scores hits, misses, false presses and whether they slow down
// or miss more in the second half (a simple tiredness check). Pure.

/**
 * @param {number} start ms
 * @param {object} [opts]
 * @param {number} [opts.count=12]
 * @param {number} [opts.firstDelayMs=3000]
 * @param {number} [opts.minGapMs=5000]
 * @param {number} [opts.maxGapMs=8000]
 * @param {() => number} [opts.random=Math.random]
 * @returns {number[]} prompt times
 */
export function makePromptTimes(start, { count = 12, firstDelayMs = 3000, minGapMs = 5000, maxGapMs = 8000, random = Math.random } = {}) {
  const times = [];
  let t = start + firstDelayMs;
  for (let i = 0; i < count; i++) {
    times.push(t);
    t += minGapMs + random() * (maxGapMs - minGapMs);
  }
  return times;
}

/**
 * @param {number[]} prompts prompt times (ms)
 * @param {number[]} selects switch select times (ms)
 * @param {object} [opts]
 * @param {number} [opts.windowMs=3000] a select this soon after a prompt answers it
 * @param {number} [opts.end] end of the drill (ms); defaults to the last prompt + window
 */
export function scoreDrill(prompts, selects, { windowMs = 3000, end } = {}) {
  const sorted = selects.toSorted((a, b) => a - b);
  const used = new Set();
  const answers = prompts.map((p) => {
    const i = sorted.findIndex((s, idx) => !used.has(idx) && s >= p && s <= p + windowMs);
    if (i < 0) return null;
    used.add(i);
    return sorted[i] - p;
  });
  const hits = answers.filter((a) => a != null).length;
  const falsePresses = sorted.length - used.size;
  const start = prompts[0] ?? 0;
  const finish = end ?? (prompts.at(-1) ?? 0) + windowMs;
  const minutes = Math.max(finish - start, 1) / 60000;
  const half = Math.ceil(prompts.length / 2);
  const rate = (xs) => (xs.length ? xs.filter((a) => a != null).length / xs.length : null);
  const reactions = answers.filter((a) => a != null).toSorted((a, b) => a - b);
  return {
    prompts: prompts.length,
    hits,
    misses: prompts.length - hits,
    hitRate: prompts.length ? hits / prompts.length : null,
    falsePresses,
    falsePerMin: falsePresses / minutes,
    medianReactionMs: reactions.length ? reactions[Math.floor(reactions.length / 2)] : null,
    firstHalfHitRate: rate(answers.slice(0, half)),
    secondHalfHitRate: rate(answers.slice(half)),
  };
}
