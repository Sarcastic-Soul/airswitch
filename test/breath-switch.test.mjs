import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBreathSwitch, createTalkingGate } from '../src/core/breath-switch.js';

const HZ = 29;
const DT = 1000 / HZ;

// Deterministic noise so the tests never flake.
function rng(seed = 7) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    return s / 2 ** 32 - 0.5;
  };
}

/**
 * Synthetic chest trace: calm breathing at `bpm`, plus sharp deep in-breaths at `gestures` (seconds).
 * A gesture rises 3x the normal depth in ~0.5 s, holds briefly, then eases back down.
 */
function synth({ seconds, bpm = 14, gestures = [], depth = 3, noise = 0.03, scale = 5, offset = 100 }) {
  const rand = rng();
  const out = [];
  for (let i = 0; i * DT < seconds * 1000; i++) {
    const t = i * DT;
    const s = t / 1000;
    let v = Math.sin((2 * Math.PI * bpm * s) / 60) * 0.5;
    for (const g of gestures) {
      const d = s - g;
      if (d >= 0 && d < 0.5) v += depth * (d / 0.5);
      else if (d >= 0.5 && d < 0.9) v += depth;
      else if (d >= 0.9 && d < 2.4) v += depth * (1 - (d - 0.9) / 1.5);
    }
    out.push([1_700_000_000_000 + t, offset + scale * (v + noise * rand())]);
  }
  return out;
}

const run = (samples, sw = createBreathSwitch(), ctxAt = () => ({})) =>
  samples.flatMap(([t, v]) => sw.push(t, v, ctxAt(t)));

test('normal breathing alone never selects', () => {
  const events = run(synth({ seconds: 120 }));
  assert.equal(events.filter((e) => e.type === 'select').length, 0);
  assert.equal(events.filter((e) => e.type === 'ready').length, 1);
});

test('stays warming until it has enough quiet history', () => {
  const events = run(synth({ seconds: 8 }));
  assert.equal(events.length, 0);
});

test('each deliberate sharp breath selects once', () => {
  const gestures = [30, 36, 42, 48, 54];
  const t0 = 1_700_000_000_000;
  const selects = run(synth({ seconds: 70, gestures })).filter((e) => e.type === 'select');
  assert.equal(selects.length, gestures.length);
  selects.forEach((e, i) => {
    const lagS = (e.t - t0) / 1000 - gestures[i];
    assert.ok(lagS >= 0 && lagS < 0.6, `select ${i} lag ${lagS.toFixed(2)} s`);
  });
});

test('a long run of smaller gestures does not push the threshold out of reach', () => {
  // Regression: the start of each gesture used to leak into the baseline and the
  // threshold crept up until later gestures were missed.
  // Checked with the original 0.6 s window, where depth 2.2 sits just above the line.
  // (With longer windows the fixed-rhythm synthetic breathing beats against the 4 s
  // gestures, which moves the threshold a little; real breathing doesn't do that.)
  const gestures = Array.from({ length: 20 }, (_, i) => 30 + i * 4);
  const narrow = run(synth({ seconds: 120, gestures, depth: 2.2 }), createBreathSwitch({ riseWindowMs: 600 }));
  assert.equal(narrow.filter((e) => e.type === 'select').length, 20);
  const wide = run(synth({ seconds: 120, gestures, depth: 2.5 }));
  assert.equal(wide.filter((e) => e.type === 'select').length, 20);
});

test('a gesture far bigger than a deliberate breath is blocked as too big', () => {
  const events = run(synth({ seconds: 50, gestures: [30, 40], depth: 12 }), createBreathSwitch({ maxPeakRatio: 12 }));
  const blocked = events.filter((e) => e.type === 'suppressed');
  assert.equal(events.filter((e) => e.type === 'select').length, 0);
  assert.deepEqual(
    blocked.map((e) => e.reason),
    ['too-big', 'too-big'],
  );
});

test('a select reports when the breath crossed the line, not when it was decided', () => {
  const t0 = 1_700_000_000_000;
  const sw = createBreathSwitch();
  let decidedAt = null;
  let select = null;
  for (const [t, v] of synth({ seconds: 36, gestures: [30] })) {
    for (const e of sw.push(t, v)) {
      if (e.type === 'select') {
        select = e;
        decidedAt = t;
      }
    }
  }
  assert.ok(select, 'no select');
  assert.ok(decidedAt > select.t, 'decided after the crossing');
  assert.ok((select.t - t0) / 1000 - 30 < 0.6, 'crossing time is early in the breath');
  assert.ok(select.peakRatio > 1, 'reports how big the breath got');
});

test('talking that starts while a breath is being decided blocks it', () => {
  const t0 = 1_700_000_000_000;
  const talkFrom = t0 + 30_300; // just after the crossing, before the decision
  const events = run(synth({ seconds: 36, gestures: [30] }), createBreathSwitch(), (t) => ({
    suppress: t >= talkFrom && t < talkFrom + 500 ? 'talking' : null,
  }));
  assert.equal(events.filter((e) => e.type === 'select').length, 0);
  assert.equal(events.find((e) => e.type === 'suppressed')?.reason, 'talking');
});

test('works the same whatever the trace scale and offset', () => {
  const gestures = [30, 40];
  for (const [scale, offset] of [[0.001, 0], [1000, -5e4]]) {
    const selects = run(synth({ seconds: 50, gestures, scale, offset })).filter((e) => e.type === 'select');
    assert.equal(selects.length, 2, `scale ${scale}`);
  }
});

test('polarity -1 handles a trace that goes down on the in-breath', () => {
  const flipped = synth({ seconds: 50, gestures: [30, 40] }).map(([t, v]) => [t, -v]);
  const selects = run(flipped, createBreathSwitch({ polarity: -1 })).filter((e) => e.type === 'select');
  assert.equal(selects.length, 2);
});

test('a suppressed gesture is reported, not selected', () => {
  const t0 = 1_700_000_000_000;
  const events = run(synth({ seconds: 50, gestures: [30, 40] }), createBreathSwitch(), (t) => {
    const s = (t - t0) / 1000;
    return { suppress: s >= 29 && s < 35 ? 'talking' : null };
  });
  assert.deepEqual(
    events.filter((e) => e.type === 'select' || e.type === 'suppressed').map((e) => e.type),
    ['suppressed', 'select'],
  );
});

test('repeated or out-of-order timestamps are ignored', () => {
  const sw = createBreathSwitch();
  sw.push(1000, 1);
  assert.deepEqual(sw.push(1000, 50), []);
  assert.deepEqual(sw.push(900, 50), []);
  assert.equal(sw.snapshot().t, 1000);
});

test('gestureEnd reports how big each gesture was compared with normal', () => {
  const events = run(synth({ seconds: 50, gestures: [30, 40] }));
  const ends = events.filter((e) => e.type === 'gestureEnd');
  assert.equal(ends.length, 2);
  for (const e of ends) assert.ok(e.peakRatio > 4, `peakRatio ${e.peakRatio}`);
});

test('snapshot reports how much quiet breathing has been learned', () => {
  const sw = createBreathSwitch();
  run(synth({ seconds: 5 }), sw);
  const learned = sw.snapshot().learnedMs;
  assert.ok(learned > 3000 && learned < 5000, `learned ${learned}`);
});

test('reset clears state', () => {
  const sw = createBreathSwitch();
  run(synth({ seconds: 20 }), sw);
  assert.equal(sw.snapshot().state, 'armed');
  sw.reset();
  assert.equal(sw.snapshot().state, 'warming');
});

test('talking gate bridges short gaps', () => {
  const gate = createTalkingGate({ bridgeMs: 600 });
  assert.equal(gate.isActive(0), false);
  gate.update(1000, true);
  gate.update(1100, false);
  assert.equal(gate.isActive(1500), true);
  assert.equal(gate.isActive(1700), false);
});
