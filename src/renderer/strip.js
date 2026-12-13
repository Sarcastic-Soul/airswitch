// Canvas drawings of the live breathing signal.

function prep(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return null;
  if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
    canvas.width = Math.round(w * ratio);
    canvas.height = Math.round(h * ratio);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/**
 * Small strip: the chest trace for the last `viewMs`, and a meter on the right showing
 * how close the current breath is to a select (the line marks the threshold).
 * @param {HTMLCanvasElement} canvas
 * @param {ReturnType<import('./signal.js').createSignal>['trace'] extends () => infer T ? T : never} trace
 * @param {{ viewMs?: number, selects?: number[], blocked?: number[] }} [opts]  blocked: breaths held back, drawn dashed
 */
export function drawStrip(canvas, trace, { viewMs = 12_000, selects = [], blocked = [] } = {}) {
  const c = prep(canvas);
  if (!c) return;
  const { ctx, w, h } = c;
  const meterW = 14;
  const plotW = w - meterW - 10;
  const ink = css('--ink');
  const accent = css('--accent');
  const soft = css('--rule');

  ctx.strokeStyle = soft;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h - 0.5);
  ctx.lineTo(plotW, h - 0.5);
  ctx.stroke();

  if (trace.length > 1) {
    const end = trace.at(-1).t;
    const vis = trace.filter((p) => p.t >= end - viewMs);
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of vis) {
      lo = Math.min(lo, p.v);
      hi = Math.max(hi, p.v);
    }
    const x = (t) => plotW - ((end - t) / viewMs) * plotW;
    const y = (v) => h - 4 - ((v - lo) / (hi - lo || 1)) * (h - 8);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    for (const s of selects) {
      if (s < end - viewMs) continue;
      ctx.beginPath();
      ctx.moveTo(x(s), 0);
      ctx.lineTo(x(s), h);
      ctx.stroke();
    }
    ctx.strokeStyle = css('--danger');
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    for (const s of blocked) {
      if (s < end - viewMs) continue;
      ctx.beginPath();
      ctx.moveTo(x(s), 0);
      ctx.lineTo(x(s), h);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    vis.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y(p.v)) : ctx.moveTo(x(p.t), y(p.v))));
    ctx.stroke();

    // Meter: strength 0..2, threshold at the middle.
    const strength = Math.max(0, Math.min(2, trace.at(-1).strength || 0));
    const mx = w - meterW;
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(mx + 0.75, 0.75, meterW - 1.5, h - 1.5);
    ctx.fillStyle = strength >= 1 ? accent : ink;
    const fillH = (strength / 2) * (h - 4);
    ctx.fillRect(mx + 2, h - 2 - fillH, meterW - 4, fillH);
    ctx.strokeStyle = css('--danger');
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mx - 4, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();
  }
}

/**
 * Larger signal view: trace on top, rise against threshold below.
 * @param {HTMLCanvasElement} canvas
 * @param {Array<{ t: number, v: number, rise: number, threshold: number }>} trace
 * @param {{ viewMs?: number, selects?: number[] }} [opts]
 */
export function drawSignal(canvas, trace, { viewMs = 20_000, selects = [] } = {}) {
  const c = prep(canvas);
  if (!c || trace.length < 2) return;
  const { ctx, w, h } = c;
  const top = h * 0.6;
  const end = trace.at(-1).t;
  const vis = trace.filter((p) => p.t >= end - viewMs);
  const x = (t) => w - ((end - t) / viewMs) * w;
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of vis) {
    lo = Math.min(lo, p.v);
    hi = Math.max(hi, p.v);
  }
  const y1 = (v) => top - 6 - ((v - lo) / (hi - lo || 1)) * (top - 12);
  const thr = vis.at(-1).threshold;
  const rMax = Number.isFinite(thr) && thr > 0 ? thr * 2 : Math.max(...vis.map((p) => p.rise), 1e-9);
  const y2 = (r) => h - 4 - (Math.min(r, rMax) / rMax) * (h - top - 10);

  ctx.strokeStyle = css('--accent');
  ctx.lineWidth = 2;
  for (const s of selects) {
    if (s < end - viewMs) continue;
    ctx.beginPath();
    ctx.moveTo(x(s), 0);
    ctx.lineTo(x(s), h);
    ctx.stroke();
  }
  ctx.strokeStyle = css('--ink');
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  vis.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y1(p.v)) : ctx.moveTo(x(p.t), y1(p.v))));
  ctx.stroke();
  ctx.strokeStyle = css('--rule');
  ctx.beginPath();
  ctx.moveTo(0, top);
  ctx.lineTo(w, top);
  ctx.stroke();
  ctx.strokeStyle = css('--soft');
  ctx.beginPath();
  vis.forEach((p, i) => (i ? ctx.lineTo(x(p.t), y2(p.rise)) : ctx.moveTo(x(p.t), y2(p.rise))));
  ctx.stroke();
  ctx.strokeStyle = css('--danger');
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  let started = false;
  for (const p of vis) {
    if (!Number.isFinite(p.threshold)) continue;
    if (started) ctx.lineTo(x(p.t), y2(p.threshold));
    else ctx.moveTo(x(p.t), y2(p.threshold));
    started = true;
  }
  ctx.stroke();
  ctx.setLineDash([]);
}
