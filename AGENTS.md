# Agent notes for AirSwitch

Electron app, plain JavaScript, ES modules (`"type": "module"`). esbuild bundles the renderer
and the preload into `dist/`. Presage SmartSpectra SDK `@smartspectra/node-sdk` 3.5.0.

- Build: `node build.mjs`. Tests: `npm test` (plain `node --test`; do not pass a folder).
- Run: `npm start`. Local headless checks only: `env -u WAYLAND_DISPLAY xvfb-run -a npx electron . --no-sandbox --ozone-platform=x11`
  (without `env -u WAYLAND_DISPLAY` Electron opens on the real screen). Never put `--no-sandbox` in scripts or docs for users.
- Never commit `.env`, the API key, or anything in `recordings/` (videos and logs of a real person).
- npm 12 blocks install scripts; allowed ones are listed in `package.json` `allowScripts`
  (esbuild, koffi, protobufjs). Add to it consciously.

## Layout and boundaries

- `src/core/`: pure logic, no SDK or DOM imports, fully unit-tested. `breath-switch.js` (the
  detector), `metrics.js` (decoded SDK metrics to plain arrays), `evaluate.js` (scoring),
  `session-log.js` (JSONL format), `scanner.js` (row-column scanning with a lead-time lookup),
  `composer.js` + `words.js` (message editing, word suggestions), `drill.js`, `calibrate.js`.
- `src/main/main.js`: window, camera permission (media only, only for `file://`), API key from
  `.env`, session-log files. `src/preload/preload.cjs`: sandboxed, must stay bundled; it can
  only `require('electron')` at runtime.
- `src/renderer/`: product UI. `app.js` (screens and flow), `signal.js` (SDK + detector + log),
  `pages.js` (board contents), `speech.js`, `strip.js` (canvas drawings), `styles.css`
  ("Station sign" look: Atkinson Hyperlegible, warm paper, one yellow highlight; a night theme
  via `data-theme`). Fonts and icons are bundled by esbuild because the CSP is `'self'` only.
- Headless UI checks: launch with Xvfb as above, drive with `xdotool` (cells are clickable,
  which is easier than timing Space presses), capture with `xwd -root | ffmpeg`.
- `scripts/`: SDK-on-video probe, analysis with HTML chart, cameras, device readiness.

## SDK facts that shape the code

- Only one handler per SDK event: a second `sdk.on('metrics')` replaces the first.
- Renderer SDK timestamps are wall-clock based (µs), so `Date.now()` marks line up with them.
- Chest trace has no confidence of its own; its `stable` follows the breathing-rate verdict.
- Do not request Unavailable metrics (amplitude, apnea, baseline, inhale/exhale ratio,
  respiratory line length): `start()` fails.
- `kSustainedLowFrameRate` (14): offer a user-started retry, never auto-restart.
- `destroy()` frees the camera at once; `stop()` can take a while.

## Hackathon rules

No diagnosis, treatment or medical-decision wording anywhere. Camera only after an explicit
button. Telemetry off by default. Plain English in UI and docs. Phosphor icons only; no
blue/purple gradients or gradient text.
