import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMs, extractFrame } from '../src/core/metrics.js';
import { parseEnv, apiKeyFrom } from '../src/shared/env.js';
import { parseSessionLog, toLine } from '../src/core/session-log.js';

test('toMs handles every timestamp shape protobufjs may produce', () => {
  assert.equal(toMs(1_500_000), 1500);
  assert.equal(toMs(1_500_000n), 1500);
  assert.equal(toMs('1500000'), 1500);
  assert.equal(toMs({ toNumber: () => 1_500_000 }), 1500);
  assert.equal(toMs({ low: 1_500_000, high: 0 }), 1500);
  assert.equal(toMs({ low: -1, high: 0 }), 4294967.295);
  assert.equal(toMs(null), null);
  assert.equal(toMs('nope'), null);
});

test('extractFrame pulls trace, rate and talking', () => {
  const frame = extractFrame({
    breathing: {
      upperTrace: [
        { value: 1.5, timestamp: 1_000_000, stable: false },
        { value: 2.5, timestamp: 1_034_000, stable: true },
      ],
      rate: [{ value: 12, confidence: 50, stable: true, timestamp: 1_034_000 }],
    },
    face: { talking: [{ detected: true, timestamp: 1_020_000 }] },
  });
  assert.deepEqual(frame.upper, [[1000, 1.5], [1034, 2.5]]);
  assert.deepEqual(frame.lower, []);
  assert.deepEqual(frame.rate, { t: 1034, value: 12, confidence: 50, stable: true });
  assert.deepEqual(frame.talking, [[1020, true]]);
  assert.equal(frame.traceStable, true);
});

test('extractFrame tolerates empty or partial packets', () => {
  const frame = extractFrame({});
  assert.deepEqual(frame, { upper: [], lower: [], rate: null, talking: [], traceStable: false });
  assert.deepEqual(extractFrame(null).upper, []);
});

test('parseEnv reads keys, skips comments and strips quotes', () => {
  const env = parseEnv('# key\nSMARTSPECTRA_API_KEY="abc"\n\nOTHER = x=y \nbroken\n');
  assert.deepEqual(env, { SMARTSPECTRA_API_KEY: 'abc', OTHER: 'x=y' });
  assert.equal(apiKeyFrom({ SMARTSPECTRA_API_KEY: '  ' }), null);
  assert.equal(apiKeyFrom({ SMARTSPECTRA_API_KEY: ' k ' }), 'k');
});

test('session log round-trips and skips a torn last line', () => {
  const text = toLine({ k: 'meta' }) + toLine({ k: 'mark', at: 5 }) + '{"k":"m","at"';
  assert.deepEqual(parseSessionLog(text), [{ k: 'meta' }, { k: 'mark', at: 5 }]);
});
