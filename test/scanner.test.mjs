import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScanner } from '../src/core/scanner.js';

const STEP = 1000;

function setup(layout = [4, 4, 1]) {
  const sc = createScanner({ stepMs: STEP, firstStepFactor: 1.5, cellLoops: 2, leadMs: 250 });
  sc.setLayout(layout, 0);
  sc.start(0);
  return sc;
}

test('rows step on a timer and wrap', () => {
  const sc = setup();
  assert.deepEqual(sc.current(), { level: 'rows', row: 0, cell: 0 });
  assert.equal(sc.tick(999), false);
  assert.equal(sc.tick(1000), true);
  assert.equal(sc.current().row, 1);
  sc.tick(2000);
  sc.tick(3000);
  assert.equal(sc.current().row, 0);
});

test('select opens a row, a second select chooses a cell', () => {
  const sc = setup();
  sc.tick(1000); // row 1
  assert.deepEqual(sc.selectAt(1500, 1500), { kind: 'opened', row: 1 });
  assert.deepEqual(sc.current(), { level: 'cells', row: 1, cell: 0 });
  // First cell stays 1.5 steps.
  assert.equal(sc.tick(2900), false);
  sc.tick(3000); // cell 1
  assert.deepEqual(sc.selectAt(3500, 3500), { kind: 'chosen', row: 1, cell: 1 });
  assert.deepEqual(sc.current(), { level: 'rows', row: 0, cell: 0 });
});

test('a one-cell row is chosen straight away', () => {
  const sc = setup();
  sc.tick(1000);
  sc.tick(2000); // row 2 has one cell
  assert.deepEqual(sc.selectAt(2500, 2500), { kind: 'chosen', row: 2, cell: 0 });
});

test('a late select goes to what was highlighted when the breath started', () => {
  const sc = setup();
  sc.tick(1000); // row 1 shown from 1000
  sc.tick(2000); // row 2 shown from 2000
  // The breath crossed the threshold at 2100 (lead 250 -> 1850, still row 1),
  // and the event reached the scanner at 2400.
  assert.deepEqual(sc.selectAt(2100, 2400), { kind: 'opened', row: 1 });
});

test('a key press has no lead time', () => {
  const sc = setup();
  sc.tick(1000);
  assert.deepEqual(sc.selectAt(1100, 1100, 0), { kind: 'opened', row: 1 });
});

test('an opened row with no choice closes after two loops and moves on', () => {
  const sc = setup();
  sc.selectAt(200, 200); // open row 0 (4 cells) at 200; first step until 1700
  let now = 1700;
  for (let i = 0; i < 7; i++, now += STEP) sc.tick(now);
  assert.equal(sc.current().level, 'cells');
  sc.tick(now);
  assert.deepEqual(sc.current(), { level: 'rows', row: 1, cell: 0 });
});

test('pause stops the highlight and ignores selects', () => {
  const sc = setup();
  sc.pause();
  assert.equal(sc.tick(5000), false);
  assert.deepEqual(sc.selectAt(5000, 5000), { kind: 'ignored' });
  sc.resume(6000);
  assert.equal(sc.tick(7000), true);
});

test('a row opened by a weak press closes after one loop', () => {
  const sc = setup([4, 4, 1]);
  sc.tick(1000); // row 1
  assert.deepEqual(sc.selectAt(1100, 1100, 0, { weak: true }), { kind: 'opened', row: 1 });
  // First cell 1.5 steps, then 3 more cells: one loop is over at 1100 + 1500 + 3000.
  for (let t = 1200; t < 5600; t += 100) sc.tick(t);
  assert.equal(sc.current().level, 'cells');
  sc.tick(5600);
  assert.deepEqual(sc.current(), { level: 'rows', row: 2, cell: 0 });
});

test('a normal press keeps the row open for two loops', () => {
  const sc = setup([4, 4, 1]);
  sc.tick(1000);
  sc.selectAt(1100, 1100, 0);
  for (let t = 1200; t <= 5600; t += 100) sc.tick(t);
  assert.equal(sc.current().level, 'cells');
});

test('after a choice the first row stays longer', () => {
  const sc = createScanner({ stepMs: STEP, firstStepFactor: 1.5, cellLoops: 2, leadMs: 250, afterPickMs: 1000 });
  sc.setLayout([4, 4, 1], 0);
  sc.start(0);
  sc.selectAt(100, 100, 0); // open row 0
  assert.deepEqual(sc.selectAt(200, 200, 0), { kind: 'chosen', row: 0, cell: 0 });
  assert.equal(sc.tick(2100), false); // 1 step + 1 s extra
  assert.equal(sc.tick(2200), true);
});

test('a new layout after a choice keeps the longer first row', () => {
  const sc = createScanner({ stepMs: STEP, afterPickMs: 1000 });
  sc.setLayout([4, 4], 0);
  sc.start(0, true);
  assert.equal(sc.tick(1999), false);
  sc.setLayout([3, 4, 4], 5000, true);
  assert.equal(sc.tick(6999), false);
  assert.equal(sc.tick(7000), true);
});
