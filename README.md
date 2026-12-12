# AirSwitch

**Talk with one breath, using only a webcam.** A quick, deep breath in, seen by the
[Presage SmartSpectra SDK](https://presagetech.com/docs/smartspectra-sdk), works like a
sip-and-puff switch: no straw, no extra hardware. A highlight moves across a board of phrases
and letters; a breath picks what is highlighted, and the message is spoken out loud.

Made for people who can breathe on their own but can't rely on their hands or voice, and the
people who set it up for them. Built for the DEV.to Presage SmartSpectra SDK Challenge (Round
Two). It is an access tool and a prototype, not a medical device. It makes no health readings,
and it has not yet been tried by the people it is meant for.

**AirSwitch is not an emergency call or alarm system.** Keep another way to call for help
within reach.

## What it does

- **Start screen:** says what the camera is used for before it turns on. Nothing starts until
  you press **Turn on camera** (or **Use the Space key instead** to try the board without one).
- **Setup:** spoken hints until face and chest are in view, about 10 s of normal breathing so
  the switch learns your breathing, then three practice breaths that set the sensitivity.
- **Board:** row-column scanning. A breath opens the highlighted row, a second breath picks the
  cell. On the Phrases page the first two rows speak at once (marked with a speaker): quick
  replies (Yes, No, "One moment, I am typing", Thank you, "Not that, sorry") and whole requests
  ("I am too warm", "Please move me", and **Get attention**, a chime to call someone over). So a
  common request takes two breaths instead of about six. The next rows build a message from
  phrase pieces; the Letters page spells, with word suggestions.
- **Controls:** Speak, Undo, Clear, Letters/Phrases, Pause, Stop camera. Undo takes back the last
  change to the message (a phrase, a letter, even Clear). Clear and Stop ask for a second
  breath (4 s by default); Pause ignores single breaths, and two within 3 s carry on. Both
  times can be lengthened in Settings, and a click or tap also carries on after Pause.
- **Mistakes cost less:** a breath that only just reaches the line and opens a row (often a
  sigh) closes the row after one loop instead of two. After each choice the first row stays
  up an extra second, because the next breath can't come for about 1.2 s.
- **Camera on the board:** a small camera picture and breathing strip, a badge saying what made
  each choice (Breath, Space key or Click), and a running count of each.
- **Practice drill:** 12 prompts at random times. Shows how many breaths were caught, how often
  the switch fired on its own, and whether the second half went worse than the first.
- **Settings:** scan speed, sensitivity, confirm and carry-on times, read-out of each
  highlighted item, spoken hints, tones, night colours, camera on the board, trace direction,
  and **Breath only**, which turns off the Space key and clicking on the board (for demos and
  testing; Esc still stops). Kept on this computer.
- **Signal view** (`D`): the live chest trace, the rise against the select line, and every
  select, for a helper tuning it.
- The Space key works as the switch everywhere (unless Breath only is on). Cells can also be
  clicked or tapped.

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
| `npm start` | Build and open AirSwitch. |
| `npm run start:debug` | Same, with DevTools open. |
| `npm test` | Unit tests (breath switch, scanner, message and word suggestions, drill scoring, calibration, metrics parsing, log scoring). |
| `npm run cameras` | List the cameras the SDK can see. |
| `npm run readiness` | Ask the SDK whether this camera and computer can sustain a measurement. |
| `npm run probe:video -- <clip.mp4>` | Run the SDK on a recorded video and save the breathing metrics to `recordings/`. |
| `npm run analyse -- <log.jsonl>` | Score a session against the test plan and draw a chart. |

The test plan is in [docs/RECORDING.md](docs/RECORDING.md).

## How the switch works

The SDK's chest trace (`breathing.upperTrace`, about 13 to 29 samples a second) has no fixed
scale, so the switch only compares you with yourself:

1. For each sample it measures the **rise**: how far the trace climbed in the last 0.9 s.
2. It learns your **normal rise** from quiet breathing (a high percentile of the last 30 s of
   quiet time). Deliberate breaths, the second before them, and talking are kept out.
3. When the rise passes a set multiple of your normal rise, the switch watches the breath for
   up to 0.7 s while it peaks, then decides. The three practice breaths set that multiple at
   about half of your own deliberate breath (between 2.5 and 6; 3.5 if you skip them).
4. A would-be select is **blocked** if, during that time, the SDK says you are talking (or did
   in the last 2 s), the picture is not usable, or the movement is far bigger than your
   practice breaths (drinking, coughing, shifting in the seat).
5. After a select the switch rests for 1.2 s.
6. A select lands a little after the breath starts, so the board picks what was highlighted
   a quarter of a second before the select, not what is highlighted when it arrives.

## Speech

The app uses the system's voices through Chromium (`speechSynthesis`). On Linux it turns on
Chromium's speech-dispatcher support; if no voice shows up there, it falls back to running
`spd-say` (from `speech-dispatcher`). Settings has a "Test the voice" button.

## Privacy and data handling

- The camera stays off until you press "Turn on camera". "Stop camera" or Esc turns it off.
- The SDK processes video on this computer. Frames are never saved or uploaded.
- The SDK contacts Presage to check the API key.
- SDK telemetry is **off** unless you tick the box on the start screen.
- Messages are never stored. Settings are kept in the app's local storage.
- No other file is saved unless you tick "Save a metrics log" (under "Options for testing"). Logs hold the breathing trace, talking
  flags and SDK status codes (no video), in `recordings/`, which is git-ignored. Delete the
  files to remove them.

## Credits

- [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) (its own license)
- [Electron](https://www.electronjs.org/), [esbuild](https://esbuild.github.io/)
- [Atkinson Hyperlegible Next and Mono](https://www.brailleinstitute.org/freefont/) by the
  Braille Institute (SIL Open Font License), via Fontsource
- [Phosphor Icons](https://phosphoricons.com/) (MIT)

## License

MIT. See [LICENSE](LICENSE).
