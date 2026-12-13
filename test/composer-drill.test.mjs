import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendWords,
  appendChar,
  currentPrefix,
  completeWord,
  deleteChar,
  deleteWord,
  predict,
  forSpeech,
} from '../src/core/composer.js';
import { WORDS } from '../src/core/words.js';
import { makePromptTimes, scoreDrill } from '../src/core/drill.js';
import { ratioFromPeaks, DEFAULT_RATIO } from '../src/core/calibrate.js';

test('phrases and letters build a message', () => {
  let t = appendWords('', 'I would like');
  t = appendWords(t, 'some tea');
  assert.equal(t, 'I would like some tea ');
  t = appendChar(t, 'P');
  t = appendChar(t, 'l');
  assert.equal(currentPrefix(t), 'pl');
  t = completeWord(t, 'please');
  assert.equal(t, 'I would like some tea please ');
  t = appendChar(t, '?');
  assert.equal(t, 'I would like some tea please? ');
  assert.equal(appendChar('', ' '), '');
  assert.equal(appendChar('hi ', ' '), 'hi ');
});

test('delete removes a letter or a word', () => {
  assert.equal(deleteChar('water '), 'wate');
  assert.equal(deleteWord('some tea '), 'some ');
  assert.equal(deleteWord('tea'), '');
  assert.equal(deleteWord(''), '');
});

test('prediction completes the current word, most common first', () => {
  assert.deepEqual(predict('some wa', 3), ['was', 'want', 'water']);
  assert.deepEqual(predict('', 2), ['i', 'please']);
  assert.ok(predict('I need ', 4).length === 4);
  assert.deepEqual(predict('zzq', 4), []);
  assert.equal(new Set(WORDS).size, WORDS.length);
});

test('forSpeech tidies capitals', () => {
  assert.equal(forSpeech('i think i would like tea '), 'I think I would like tea');
  assert.equal(forSpeech('  '), '');
});

test('drill prompts are spaced inside the gap range', () => {
  const times = makePromptTimes(0, { count: 5, firstDelayMs: 1000, minGapMs: 5000, maxGapMs: 8000, random: () => 0.5 });
  assert.deepEqual(times, [1000, 7500, 14000, 20500, 27000]);
});

test('drill scoring counts hits, misses, false presses and halves', () => {
  const prompts = [1000, 8000, 15000, 22000];
  const selects = [1600, 5000, 9200, 23000, 23500];
  const r = scoreDrill(prompts, selects, { windowMs: 3000, end: 25000 });
  assert.equal(r.hits, 3);
  assert.equal(r.misses, 1);
  assert.equal(r.falsePresses, 2);
  assert.equal(r.medianReactionMs, 1000);
  assert.equal(r.firstHalfHitRate, 1);
  assert.equal(r.secondHalfHitRate, 0.5);
  assert.ok(Math.abs(r.falsePerMin - 2 / (24000 / 60000)) < 1e-9);
});

test('calibration sets the threshold at about half a deliberate breath', () => {
  assert.deepEqual(ratioFromPeaks([8, 9, 10]), { ratio: 5, maxPeak: 30, typical: 9, ok: true });
  assert.equal(ratioFromPeaks([4.6, 5.2, 6]).maxPeak, 18);
  assert.equal(ratioFromPeaks([30, 40]).ratio, 6);
  const weak = ratioFromPeaks([3, 3.5, 4]);
  assert.equal(weak.ratio, 2.5);
  assert.equal(weak.ok, false);
  // Weak setup breaths must not leave a low "too big" limit that blocks stronger breaths later.
  assert.equal(weak.maxPeak, 16);
  assert.deepEqual(ratioFromPeaks([]), { ratio: DEFAULT_RATIO, maxPeak: 18, typical: null, ok: false });
});

test('undo history takes back changes in order, with a limit', async () => {
  const { createUndo } = await import('../src/core/composer.js');
  const u = createUndo(2);
  assert.equal(u.pop(), null);
  u.push('a');
  u.push('ab');
  u.push('abc');
  assert.equal(u.size, 2);
  assert.equal(u.pop(), 'abc');
  assert.equal(u.pop(), 'ab');
  assert.equal(u.pop(), null);
});

test('board pages stay small enough for one switch', async () => {
  const { rowsFor, PHRASES, speaksAtOnce } = await import('../src/renderer/pages.js');
  assert.ok(PHRASES.length <= 5);
  for (const row of PHRASES) assert.ok(row.length <= 5);
  // The first two phrase rows speak at once; the next two build a message.
  assert.deepEqual(PHRASES.map(speaksAtOnce), [true, true, false, false]);
  const ctrl = rowsFor('phrases').at(-1).map((c) => c.action.type);
  assert.deepEqual(ctrl, ['speak', 'undo', 'clear', 'page', 'pause', 'stop']);
});

test('letters page leaves out an empty suggestion row and adds Speak once there is a message', async () => {
  const { rowsFor, LETTERS } = await import('../src/renderer/pages.js');
  const empty = rowsFor('letters', [], true, { hasMessage: false });
  assert.equal(empty.length, LETTERS.length + 1);
  const some = rowsFor('letters', ['water', 'want'], true, { hasMessage: true });
  assert.deepEqual(
    some[0].map((c) => c.action.type),
    ['word', 'word', 'speak'],
  );
});

test("the person's own phrases get their own row after the whole sentences", async () => {
  const { rowsFor, PHRASES } = await import('../src/renderer/pages.js');
  const rows = rowsFor('phrases', [], true, { myPhrases: ' Where is Priya? \n\nTV on, please.\n' });
  assert.equal(rows.length, PHRASES.length + 2);
  assert.deepEqual(rows[2].map((c) => c.action.text), ['Where is Priya?', 'TV on, please.']);
  assert.equal(rowsFor('phrases', [], true, { myPhrases: '   ' }).length, PHRASES.length + 1);
});
