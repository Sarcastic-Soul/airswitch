// Score a session log against the recording plan and draw it.
// Usage: npm run analyse -- <log.jsonl> [--start S] [--every S] [--ratio N] [--polarity auto|1|-1] [--no-talking] [--tolerance S]
//   --start      seconds into the video when the first deliberate breath happened (default 40)
//   --every      seconds between deliberate breaths, if you counted rather than followed a beep (default 4)
//   --ratio      how many times bigger than a normal rise a select needs (default 3.5)
//   --polarity   auto tries both directions and keeps the better one
// Writes <log>.html next to the log with the trace, rise vs threshold, and every select.
import { readFile, writeFile } from 'node:fs/promises';
import { parseSessionLog } from '../src/core/session-log.js';
import { DEFAULT_PROTOCOL, expectedGestureTimes, replaySession, scoreReplay } from '../src/core/evaluate.js';
import { parseArgs } from './lib/common.mjs';

const { positional, flags } = parseArgs(process.argv.slice(2));
const logPath = positional[0];
if (!logPath) {
  console.error('Usage: npm run analyse -- <log.jsonl> [--start S] [--every S] [--ratio N] [--polarity auto|1|-1] [--no-talking]');
  process.exit(2);
}

const entries = parseSessionLog(await readFile(logPath, 'utf8'));
const gestureStartS = flags.start != null ? Number(flags.start) : undefined;
const protocol = flags.every != null ? { ...DEFAULT_PROTOCOL, gestureIntervalS: Number(flags.every) } : DEFAULT_PROTOCOL;
const toleranceS = flags.tolerance != null ? Number(flags.tolerance) : 1.5;
const switchBase = flags.ratio != null ? { ratio: Number(flags.ratio) } : {};
const useTalking = !flags['no-talking'];

const polarities = flags.polarity === '1' ? [1] : flags.polarity === '-1' ? [-1] : [1, -1];
const runs = polarities.map((polarity) => {
  const replay = replaySession(entries, { switchOptions: { ...switchBase, polarity }, useTalking });
  return { polarity, replay, score: scoreReplay(replay, protocol, { toleranceS, gestureStartS }) };
});
const best = runs.reduce((a, b) => (b.score.hits - b.score.falsePresses > a.score.hits - a.score.falsePresses ? b : a));

const fmt = (x, d = 2) => (x == null || Number.isNaN(x) ? '-' : x.toFixed(d));
const meta = entries.find((e) => e.k === 'meta') ?? {};
const traceRate = (() => {
  const tr = best.replay.trace;
  return tr.length > 1 ? (tr.length - 1) / (tr.at(-1).s - tr[0].s) : 0;
})();

console.log(`Log: ${logPath} (${meta.source ?? 'unknown source'}${meta.file ? `, ${meta.file}` : ''})`);
console.log(`Chest trace: ${best.replay.trace.length} samples, ${fmt(traceRate, 1)}/s, first at ${fmt(best.replay.trace[0]?.s, 1)} s`);
for (const r of runs) {
  const s = r.score;
  console.log(`polarity ${r.polarity > 0 ? '+1' : '-1'}: hits ${s.hits}/${s.expectedCount}, false presses ${s.falsePresses}${r === best ? '   <- used below' : ''}`);
}
const s = best.score;
console.log('');
console.log(`Switch ready at: ${fmt(s.readyAtS, 1)} s`);
console.log(`Ground truth: ${s.usingMarks ? 'key-press marks' : `recording plan (first breath at ${gestureStartS ?? DEFAULT_PROTOCOL.gestureStartS} s, every ${protocol.gestureIntervalS} s)`}`);
console.log(`Hit rate: ${s.hits}/${s.expectedCount} = ${fmt((s.hitRate ?? 0) * 100, 0)}%   (go/no-go bar: 85%)`);
console.log(`False presses: ${s.falsePresses}, ${fmt(s.falsePerMin)} per armed minute   (bar: under 1 per minute)`);
console.log(`Median delay after the expected time: ${fmt(s.medianOffsetS)} s`);
if (s.misses.length) console.log(`Missed breaths at: ${s.misses.map((x) => fmt(x, 1)).join(', ')} s`);
if (s.extras.length) console.log(`Unexpected selects at: ${s.extras.map((x) => fmt(x, 1)).join(', ')} s`);
console.log('');
console.log('Segment                     selects  blocked  false/min');
for (const seg of s.segments) {
  console.log(`${seg.name.padEnd(28)}${String(seg.selects).padStart(7)}${String(seg.suppressed).padStart(9)}${fmt(seg.falsePerMin).padStart(11)}`);
}
const pass = (s.hitRate ?? 0) >= 0.85 && (s.falsePerMin ?? Infinity) < 1;
console.log('');
console.log(pass ? 'RESULT: passes the go/no-go bar.' : 'RESULT: below the bar. Look at the chart, then try --ratio, --start or a different breath gesture.');

const htmlPath = logPath.replace(/\.jsonl$/i, '') + '.html';
await writeFile(htmlPath, renderHtml(best, { logPath, gestureStartS }));
console.log(`Chart: ${htmlPath}`);

/** Self-contained SVG chart, no dependencies. */
function renderHtml(run, { logPath: name, gestureStartS: start }) {
  const { trace, events } = run.replay;
  const W = 1600;
  const H1 = 220;
  const H2 = 160;
  const pad = 40;
  const maxS = Math.max(trace.at(-1)?.s ?? 0, 200);
  const x = (sec) => pad + (sec / maxS) * (W - 2 * pad);
  const vs = trace.map((p) => p.v * run.polarity);
  const sorted = vs.toSorted((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.01)] ?? 0;
  const hi = sorted[Math.floor(sorted.length * 0.99)] ?? 1;
  const y1 = (v) => H1 - 10 - ((v - lo) / (hi - lo || 1)) * (H1 - 20);
  // Scale the lower panel so the threshold sits mid-height; very tall rises are clipped.
  const thrMax = trace.reduce((m, p) => (Number.isFinite(p.threshold) ? Math.max(m, p.threshold) : m), 0);
  const riseMax = trace.reduce((m, p) => Math.max(m, p.rise), 0);
  const rMax = thrMax > 0 ? thrMax * 2 : riseMax || 1;
  const y2 = (r) => H1 + H2 - 10 - (Math.min(r, rMax) / rMax) * (H2 - 20);
  const path = (pts) => pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
  const tracePath = path(trace.map((p, i) => [x(p.s), y1(vs[i])]));
  const risePath = path(trace.map((p) => [x(p.s), y2(p.rise)]));
  const thrPath = path(trace.filter((p) => Number.isFinite(p.threshold)).map((p) => [x(p.s), y2(p.threshold)]));
  const proto = start == null ? protocol : { ...protocol, gestureStartS: start };
  const expected = run.replay.marks.length ? run.replay.marks : expectedGestureTimes(proto);
  const shade = DEFAULT_PROTOCOL.segments
    .map((seg, i) => `<rect x="${x(seg.fromS)}" y="0" width="${x(seg.toS) - x(seg.fromS)}" height="${H1 + H2}" fill="${i % 2 ? '#f4f1ea' : '#fbfaf6'}"/><text x="${x(seg.fromS) + 4}" y="14" class="seg">${seg.name}</text>`)
    .join('');
  const exp = expected.map((e) => `<line x1="${x(e)}" x2="${x(e)}" y1="20" y2="${H1 + H2}" class="exp"/>`).join('');
  const marks = events
    .filter((e) => e.type === 'select' || e.type === 'suppressed')
    .map((e) => `<circle cx="${x(e.s)}" cy="${H1 + 12}" r="5" class="${e.type}"><title>${e.type} at ${e.s.toFixed(2)} s, strength ${e.strength.toFixed(2)}${e.reason ? ` (${e.reason})` : ''}</title></circle>`)
    .join('');
  const ready = events.find((e) => e.type === 'ready');
  const ticks = Array.from({ length: Math.floor(maxS / 10) + 1 }, (_, i) => i * 10)
    .map((t) => `<text x="${x(t)}" y="${H1 + H2 + 16}" class="tick">${t}s</text>`)
    .join('');
  const sc = run.score;
  return `<!doctype html><meta charset="utf-8"><title>Breath switch: ${name}</title>
<style>
body{font:14px system-ui,sans-serif;margin:24px;color:#222;background:#fff}
svg{width:100%;height:auto;border:1px solid #ddd}
.seg{font-size:11px;fill:#777}.tick{font-size:11px;fill:#777;text-anchor:middle}
.trace{fill:none;stroke:#1f5f8b;stroke-width:1.2}.rise{fill:none;stroke:#555;stroke-width:1}
.thr{fill:none;stroke:#c0392b;stroke-width:1.2;stroke-dasharray:4 3}
.exp{stroke:#999;stroke-dasharray:2 3}.select{fill:#1e8449}.suppressed{fill:#d68910}
.ready{stroke:#1e8449;stroke-width:1.5}
</style>
<h1>Breath switch: ${name}</h1>
<p>Polarity ${run.polarity > 0 ? '+1' : '-1'} · hits ${sc.hits}/${sc.expectedCount} · false presses ${sc.falsePresses} (${fmt(sc.falsePerMin)}/min) · ready at ${fmt(sc.readyAtS, 1)} s</p>
<p>Top: chest trace (blue). Bottom: rise over the last ${600} ms (grey) against the select threshold (red dashes). Dots: green = select, orange = blocked (talking or framing). Grey lines: when a deliberate breath was expected.</p>
<svg viewBox="0 0 ${W} ${H1 + H2 + 24}">
${shade}${exp}
<path d="${tracePath}" class="trace"/>
<line x1="${pad}" x2="${W - pad}" y1="${H1}" y2="${H1}" stroke="#ddd"/>
<path d="${risePath}" class="rise"/><path d="${thrPath}" class="thr"/>
${ready ? `<line x1="${x(ready.s)}" x2="${x(ready.s)}" y1="${H1}" y2="${H1 + H2}" class="ready"/>` : ''}
${marks}${ticks}
</svg>`;
}
