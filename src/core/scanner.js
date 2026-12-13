// Row-column switch scanning.
//
// The highlight steps through rows; a select opens the highlighted row and steps
// through its cells; a second select chooses the cell. A breath switch is late: the
// select is detected a few hundred ms after the person started the breath. So
// `selectAt(t)` acts on whatever was highlighted at `t - leadMs`, using a short
// history of highlight changes, instead of whatever is highlighted when the event lands.
//
// Pure: time is passed in (ms), no timers or DOM.

/**
 * @typedef {object} ScannerOptions
 * @property {number} [stepMs=1500]          time on each row or cell
 * @property {number} [firstStepFactor=1.5]  the first cell of an opened row stays this much longer
 * @property {number} [cellLoops=2]          loops through a row's cells with no select before going back to rows
 * @property {number} [weakLoops=1]          loops for a row opened by a weak press (maybe a sigh, not a choice)
 * @property {number} [afterPickMs=1000]     extra time on the first row after a choice, so the next
 *                                           breath (which can't come for ~1.2 s) can still reach it
 * @property {number} [leadMs=250]           how far before the select time to look up the highlight
 * @property {number} [historyMs=6000]       how much highlight history to keep
 */

/**
 * @typedef {{ level: 'rows' | 'cells', row: number, cell: number }} Highlight
 * @typedef {{ kind: 'opened', row: number }
 *   | { kind: 'chosen', row: number, cell: number }
 *   | { kind: 'ignored' }} SelectResult
 */

/**
 * @param {ScannerOptions} [options]
 */
export function createScanner(options = {}) {
  const opts = { stepMs: 1500, firstStepFactor: 1.5, cellLoops: 2, weakLoops: 1, afterPickMs: 1000, leadMs: 250, historyMs: 6000, ...options };

  /** @type {number[]} cells per row */
  let rows = [];
  /** @type {Highlight} */
  let hl = { level: 'rows', row: 0, cell: 0 };
  let nextAt = Infinity;
  let cellSteps = 0;
  let rowLoops = opts.cellLoops;
  let paused = true;
  /** @type {Array<{ t: number, hl: Highlight }>} */
  let history = [];

  function record(now) {
    history.push({ t: now, hl: { ...hl } });
    const cut = now - opts.historyMs;
    while (history.length > 1 && history[1].t <= cut) history.shift();
  }

  function goRows(row, now, extraMs = 0) {
    hl = { level: 'rows', row: rows.length ? row % rows.length : 0, cell: 0 };
    nextAt = now + opts.stepMs + extraMs;
    record(now);
  }

  function openRow(row, now, loops) {
    hl = { level: 'cells', row, cell: 0 };
    cellSteps = 0;
    rowLoops = loops;
    nextAt = now + opts.stepMs * opts.firstStepFactor;
    record(now);
  }

  /** At time t, which highlight was showing? */
  function highlightAt(t) {
    let found = history[0]?.hl ?? hl;
    for (const h of history) {
      if (h.t <= t) found = h.hl;
      else break;
    }
    return found;
  }

  return {
    /**
     * Set the board shape. Keeps the row if it still exists.
     * @param {number[]} cellsPerRow
     * @param {number} now
     * @param {boolean} [afterPick]  the change came from a choice: keep the first row up longer
     */
    setLayout(cellsPerRow, now, afterPick = false) {
      rows = cellsPerRow.filter((n) => n > 0);
      history = [];
      goRows(0, now, afterPick ? opts.afterPickMs : 0);
    },

    /** @param {number} now @param {boolean} [afterPick] as for setLayout */
    start(now, afterPick = false) {
      paused = false;
      goRows(0, now, afterPick ? opts.afterPickMs : 0);
    },

    pause() {
      paused = true;
      nextAt = Infinity;
    },

    /** @param {number} now @param {boolean} [afterPick] keep the row up longer, as for start */
    resume(now, afterPick = false) {
      paused = false;
      goRows(hl.row, now, afterPick ? opts.afterPickMs : 0);
    },

    get paused() {
      return paused;
    },

    /** @param {number} stepMs */
    setStepMs(stepMs) {
      if (Number.isFinite(stepMs) && stepMs >= 300) opts.stepMs = stepMs;
    },

    /**
     * Advance the highlight if its time is up.
     * @param {number} now
     * @returns {boolean} whether the highlight moved
     */
    tick(now) {
      if (paused || !rows.length || now < nextAt) return false;
      if (hl.level === 'rows') {
        goRows(hl.row + 1, now);
        return true;
      }
      const count = rows[hl.row];
      cellSteps++;
      if (cellSteps >= count * rowLoops) {
        // Nothing chosen: close the row and carry on with the next one.
        goRows(hl.row + 1, now);
        return true;
      }
      hl = { level: 'cells', row: hl.row, cell: (hl.cell + 1) % count };
      nextAt = now + opts.stepMs;
      record(now);
      return true;
    },

    /**
     * Act on a switch press detected for time `t` (the moment the breath crossed the threshold).
     * @param {number} t  time of the press, same clock as `now`
     * @param {number} now
     * @param {number} [leadMs]  defaults to the breath lead; 0 for a key press
     * @param {{ weak?: boolean }} [how]  weak: a barely-over-the-line press. If it opens a row,
     *   the row closes after `weakLoops` loops, so a sigh that opened a row costs less time.
     * @returns {SelectResult}
     */
    selectAt(t, now, leadMs = opts.leadMs, how = {}) {
      if (paused || !rows.length) return { kind: 'ignored' };
      const at = highlightAt(t - leadMs);
      if (at.level === 'rows') {
        if (rows[at.row] === 1) {
          goRows(0, now, opts.afterPickMs);
          return { kind: 'chosen', row: at.row, cell: 0 };
        }
        openRow(at.row, now, how.weak ? opts.weakLoops : opts.cellLoops);
        return { kind: 'opened', row: at.row };
      }
      goRows(0, now, opts.afterPickMs);
      return { kind: 'chosen', row: at.row, cell: at.cell };
    },

    /** @returns {Highlight} */
    current: () => ({ ...hl }),
  };
}
