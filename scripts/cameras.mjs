// List the cameras the SDK can see. Needs no API key and opens no camera.
import { SmartSpectraSDK } from '@smartspectra/node-sdk';

try {
  const cameras = SmartSpectraSDK.availableCameras();
  if (cameras.length === 0) console.log('No cameras found.');
  for (const c of cameras) console.log(`${c.id}\t${c.name ?? '(no name)'}\tfacing=${c.facing}\tlens=${c.lensType}`);
} catch (err) {
  console.error('Camera discovery failed:', err?.message ?? err);
  process.exitCode = 1;
}
