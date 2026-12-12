// Ask the SDK whether this computer and camera can sustain a measurement.
// Usage: npm run readiness [-- --camera <id>]
// Opens the camera briefly. Telemetry is off, so no readiness report is sent to Presage.
import { SmartSpectraSDK, CameraSelection, MetricType } from '@smartspectra/node-sdk';
import { requireApiKey, parseArgs } from './lib/common.mjs';

const { flags } = parseArgs(process.argv.slice(2));
const apiKey = await requireApiKey();

const sdk = new SmartSpectraSDK({
  apiKey,
  requestedMetrics: [MetricType.CHEST_BREATHING, MetricType.ABDOMEN_BREATHING, MetricType.BREATHING_RATE, MetricType.TALKING],
  enableTelemetry: false,
});

try {
  sdk.useCamera(typeof flags.camera === 'string' ? CameraSelection.byId(flags.camera) : CameraSelection.default);
  const result = await sdk.checkDeviceReadiness();
  console.log(`verdict: ${result.verdict}`);
  console.log(`reason:  ${result.reason}`);
  for (const [k, v] of Object.entries(result)) {
    if (k !== 'verdict' && k !== 'reason') console.log(`${k}: ${JSON.stringify(v)}`);
  }
  if (result.verdict !== 'ready') process.exitCode = 1;
} catch (err) {
  console.error('Readiness check failed:', err?.message ?? err);
  process.exitCode = 1;
} finally {
  await sdk.destroy();
}
