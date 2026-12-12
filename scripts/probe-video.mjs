// Run the SDK on a recorded video and save the breathing metrics as a session log.
// Usage: npm run probe:video -- <video.mp4> [--out recordings/name.jsonl] [--start-ms N] [--max-ms N]
// Uses scanning credits for the length of the video. Saves metrics only, never frames.
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { SmartSpectraSDK, ProcessingStatus, MetricType, ValidationCode } from '@smartspectra/node-sdk';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { extractFrame } from '../src/core/metrics.js';
import { toLine } from '../src/core/session-log.js';
import { requireApiKey, parseArgs, RECORDINGS_DIR } from './lib/common.mjs';

const { positional, flags } = parseArgs(process.argv.slice(2));
const video = positional[0];
if (!video) {
  console.error('Usage: npm run probe:video -- <video.mp4> [--out file.jsonl] [--start-ms N] [--max-ms N]');
  process.exit(2);
}
const apiKey = await requireApiKey();

await mkdir(RECORDINGS_DIR, { recursive: true });
const outPath = typeof flags.out === 'string' ? resolve(flags.out) : join(RECORDINGS_DIR, `${basename(video, extname(video))}.jsonl`);
const out = createWriteStream(outPath);
const write = (entry) => out.write(toLine(entry));

const codeName = Object.fromEntries(Object.entries(ValidationCode).map(([k, v]) => [v, k]));
const stats = { events: 0, upper: 0, lower: 0, talking: 0, firstUpperAt: null, lastUpperAt: null, validation: {} };

const sdk = new SmartSpectraSDK({
  apiKey,
  requestedMetrics: [MetricType.CHEST_BREATHING, MetricType.ABDOMEN_BREATHING, MetricType.BREATHING_RATE, MetricType.TALKING],
  enableTelemetry: false,
});

write({ k: 'meta', source: 'video', file: basename(video), startedAt: new Date().toISOString(), sdkVersion: SmartSpectraSDK.version });

sdk.on('metrics', (buf, tsUs) => {
  const frame = extractFrame(decodeMetrics(buf));
  stats.events++;
  stats.upper += frame.upper.length;
  stats.lower += frame.lower.length;
  stats.talking += frame.talking.filter(([, d]) => d).length;
  if (frame.upper.length) {
    stats.firstUpperAt ??= frame.upper[0][0];
    stats.lastUpperAt = frame.upper.at(-1)[0];
  }
  write({ k: 'm', at: Number(tsUs) / 1000, ...frame, stable: frame.traceStable });
});
sdk.on('validationStatus', (code, tsUs, hint) => {
  const name = codeName[code] ?? String(code);
  stats.validation[name] = (stats.validation[name] ?? 0) + 1;
  write({ k: 'v', at: Number(tsUs) / 1000, code, hint });
});
sdk.on('error', (code, message, retryable) => {
  console.error(`SDK error ${code}: ${message} (retryable=${retryable})`);
  write({ k: 'e', at: Date.now(), code, message, retryable });
  process.exitCode = 1;
});

const settled = new Promise((done) => {
  let started = false;
  sdk.on('processingStatus', (status) => {
    write({ k: 'p', at: Date.now(), status });
    if (status === ProcessingStatus.kRunning) started = true;
    if (started && (status === ProcessingStatus.kIdle || status === ProcessingStatus.kError)) done();
  });
});

const fileOpts = {};
if (flags['start-ms']) fileOpts.startOffsetMs = Number(flags['start-ms']);
if (flags['max-ms']) fileOpts.maxDurationMs = Number(flags['max-ms']);

console.log(`Processing ${video} ...`);
const t0 = Date.now();
try {
  sdk.useFile(resolve(video), fileOpts);
  sdk.start();
  await settled;
} catch (err) {
  console.error('Could not process the video:', err?.message ?? err);
  process.exitCode = 1;
} finally {
  await sdk.destroy();
  out.end();
  await once(out, 'close');
}

const span = stats.firstUpperAt == null ? 0 : (stats.lastUpperAt - stats.firstUpperAt) / 1000;
console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)} s. Log: ${outPath}`);
console.log(`metrics events: ${stats.events}`);
console.log(`chest trace samples: ${stats.upper}${span ? ` over ${span.toFixed(1)} s (${(stats.upper / span).toFixed(1)}/s)` : ''}`);
console.log(`abdomen trace samples: ${stats.lower}`);
console.log(`talking samples (detected): ${stats.talking}`);
console.log(`validation: ${JSON.stringify(stats.validation)}`);
if (!stats.upper) console.log('No chest trace came out. Check framing (chest in view), light, and that the clip is long enough (30 s+).');
console.log(`Next: npm run analyse -- ${outPath}`);
