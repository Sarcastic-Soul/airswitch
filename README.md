# AirSwitch

**A breath switch that needs only a webcam.** A deliberate in-breath, seen by the
[Presage SmartSpectra SDK](https://presagetech.com/docs/smartspectra-sdk), works like a
sip-and-puff switch: no straw, no extra hardware.

Work in progress for the DEV.to Presage SmartSpectra SDK Challenge (Round Two). Right now the
repo holds the signal test bench and the tools to measure how well the switch works. The
talking board built on top of it comes next.

It is an access tool and a prototype, not a medical device. It makes no health readings.

## Requirements

- Linux x64 (glibc 2.35+, e.g. Ubuntu 22.04+), macOS on Apple Silicon, or Windows x64
- Node.js 20 or newer (tested with Node 26 on Ubuntu)
- A webcam that gives 25+ fps in your room's light
- A Presage API key from <https://physiology.presagetech.com/>

## Setup

```sh
git clone <this repo>
cd airswitch
npm install
cp .env.example .env      # then paste your key after SMARTSPECTRA_API_KEY=
npm start
```

`npm install` downloads the SDK's native runtime for every platform (a few hundred MB). The
first `npm start` also downloads Electron.

### Linux: Electron sandbox

If Electron stops with "The SUID sandbox helper binary was found, but is not configured
correctly", fix it once after `npm install`:

```sh
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
```

Please don't run the app with `--no-sandbox`.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Build and open the signal test bench. |
| `npm run start:debug` | Same, with DevTools open. |
| `npm test` | Unit tests (breath switch, metrics parsing, scoring). |
| `npm run cameras` | List the cameras the SDK can see. |
| `npm run readiness` | Ask the SDK whether this camera and computer can sustain a measurement. |
| `npm run probe:video -- <clip.mp4>` | Run the SDK on a recorded video and save the breathing metrics to `recordings/`. |
| `npm run analyse -- <log.jsonl>` | Score a session against the test plan and draw a chart. |

The test plan is in [docs/RECORDING.md](docs/RECORDING.md).

## How the switch works

The SDK's chest trace (`breathing.upperTrace`, about 29 samples a second) has no fixed scale,
so the switch only compares you with yourself:

1. For each sample it measures the **rise**: how far the trace climbed in the last 0.6 s.
2. It learns your **normal rise** from quiet breathing (a high percentile of the last 30 s of
   quiet time). Deliberate breaths, the second before them, and talking are kept out.
3. A **select** fires when the rise passes 3.5 times your normal rise (adjustable), then the
   switch rests for 1.2 s.
4. While the SDK says you are talking, or the picture is not usable, a would-be select is
   **blocked** instead.

## Privacy and data handling

- The camera stays off until you press "Turn on camera". "Stop" or Esc turns it off.
- The SDK processes video on this computer. Frames are never saved or uploaded.
- The SDK contacts Presage to check the API key.
- SDK telemetry is **off** unless you tick the box on the start screen.
- Nothing is saved unless you tick "Save a metrics log". Logs hold the breathing trace, talking
  flags and SDK status codes (no video), in `recordings/`, which is git-ignored. Delete the
  files to remove them.

## Credits

- [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) (its own license)
- [Electron](https://www.electronjs.org/), [esbuild](https://esbuild.github.io/)

## License

MIT. See [LICENSE](LICENSE).
