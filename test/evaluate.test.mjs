import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PROTOCOL,
  expectedGestureTimes,
  matchGestures,
  replaySession,
  scoreReplay,
} from '../src/core/evaluate.js';

test('protocol puts 20 breaths 4 s apart from 0:40', () => {
  const times = expectedGestureTimes(DEFAULT_PROTOCOL);
  assert.equal(times.length, 20);
  assert.equal(times[0], 40);
  assert.equal(times.at(-1), 116);
});

test('matchGestures pairs within tolerance, one to one', () => {
  const r = matchGestures([10.2, 10.4, 14.1, 30], [10, 14, 18], 1.5);
  assert.deepEqual(r.pairs.map((p) => p.detected), [10.2, 14.1]);
  assert.deepEqual(r.misses, [18]);
  assert.deepEqual(r.extras, [10.4, 30]);
});

// Build a fake session log: calm breathing plus sharp breaths at the protocol times,
// talking in the talking segment, and one false-looking sharp breath while talking.
function fakeLog() {
  const t0 = 5_000_000; // ms
  const entries = [{ k: 'meta', source: 'test' }];
  const gestures = expectedGestureTimes(DEFAULT_PROTOCOL);
  const talkGesture = 135;
  for (let sec = 0; sec < 200; sec++) {
    const upper = [];
    const talking = [];
    for (let j = 0; j < 29; j++) {
      const s = sec + j / 29;
      let v = Math.sin((2 * Math.PI * 14 * s) / 60) * 0.5;
      for (const g of [...gestures, talkGesture]) {
        const d = s - g;
        if (d >= 0 && d < 0.5) v += 3 * (d / 0.5);
        else if (d >= 0.5 && d < 0.9) v += 3;
        else if (d >= 0.9 && d < 2.4) v += 3 * (1 - (d - 0.9) / 1.5);
      }
      upper.push([t0 + s * 1000, v]);
      if (s >= 120 && s < 150) talking.push([t0 + s * 1000, true]);
    }
    entries.push({ k: 'm', at: t0 + sec * 1000, upper, lower: [], rate: null, talking, stable: true });
  }
  return entries;
}

test('a clean session scores 20/20 with no false presses, talking blocked', () => {
  const replay = replaySession(fakeLog());
  const score = scoreReplay(replay);
  assert.equal(score.usingMarks, false);
  assert.equal(score.hits, 20);
  assert.equal(score.hitRate, 1);
  assert.equal(score.falsePresses, 0);
  assert.equal(score.segments.find((s) => s.name === 'talking').suppressed, 1);
  assert.ok(score.readyAtS < 40);
});

test('with talking ignored, the talking-segment breath counts as a false press', () => {
  const score = scoreReplay(replaySession(fakeLog(), { useTalking: false }));
  assert.equal(score.falsePresses, 1);
  assert.ok(score.falsePerMin > 0);
});

test('key-press marks replace the protocol timeline', () => {
  const log = fakeLog();
  const t0 = 5_000_000;
  log.push({ k: 'mark', at: t0 + 40_000 }, { k: 'mark', at: t0 + 44_000 });
  const score = scoreReplay(replaySession(log));
  assert.equal(score.usingMarks, true);
  assert.equal(score.expectedCount, 2);
  assert.equal(score.hits, 2);
  assert.equal(score.falsePresses, 18);
});
