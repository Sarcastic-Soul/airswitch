# AirSwitch

**Talk with one breath, using only a webcam.** A quick, deep breath in, seen by the
[Presage SmartSpectra SDK](https://presagetech.com/docs/smartspectra-sdk), works like a
sip-and-puff switch: no straw, no extra hardware. A highlight moves across a board of phrases
and letters; a breath picks what is highlighted, and the message is spoken out loud.

**Demo video:** <https://www.youtube.com/watch?v=7rF45LLNNWA> · **DEV post:** <https://dev.to/anishisbusy/airswitch-talk-with-one-breath-using-only-a-webcam-f3p>

![The AirSwitch board after two requests made by breathing: "I want some water, please." was spoken, "I am too cold" is being built, and the camera tile counts Breath 17, Space key 0, Click 0](docs/screenshots/board-said.jpg)

Made for people who can breathe on their own but can't rely on their hands or voice, and the
people who set it up for them. Built for the DEV.to Presage SmartSpectra SDK Challenge (Round
Two). It is an access tool and a prototype, not a medical device. It makes no health readings,
and it has not yet been tried by the people it is meant for.

**AirSwitch is not an emergency call or alarm system.** Keep another way to call for help
within reach.

## What it does

- **Start screen:** says what the camera is used for before it turns on, that the person in
  front of it must agree, and that it is not an emergency call. Nothing starts until you press
  **Turn on camera** (or **Use the Space key instead** to try the board without one).
- **Setup:** spoken hints until face and chest are in view, about 10 s of normal breathing so
  the switch learns your breathing, then three practice breaths that set the sensitivity.
- **Board:** row-column scanning. A breath opens the highlighted row, a second breath picks the
  cell; the top right of the board says which of the two steps you are on. On the Phrases page
  the first two rows speak at once (marked with a speaker): quick replies (Yes, No, "One moment,
  I am typing", Thank you, "Not that, sorry") and bedside requests ("I want water", "I am
  uncomfortable", "I need the toilet", "I am in pain", and **Get attention**, a chime to call
  someone over; not an alarm). So a common request takes two breaths instead of about six. A
  helper can add up to five of the person's own phrases as a row of their own. The next rows
  build a message ("I am" + "too warm"); the Letters page spells, with word suggestions and a
  Speak cell at the top once there is a message.
- **Said line:** what was just spoken stays on screen under the message, with how many breaths
  it took ("Said: “I want some water, please.” · took 2 breaths").
- **Controls:** Speak, Undo, Clear, Letters/Phrases, Pause, Stop camera. Undo takes back the last
  change to the message (a phrase, a letter, even Clear). Clear and Stop ask for a second
  breath (6 s by default): the board stops moving and marks the key until you confirm or the
  time runs out. Pause ignores single breaths, and two within 5 s carry on. Both
  times can be lengthened in Settings, and a click or tap also carries on after Pause.
- **Mistakes cost less:** a breath that only just reaches the line and opens a row (often a
  sigh) closes the row after one loop instead of two. After each choice the first row stays
  up an extra second, because the next breath can't come for about 1.2 s.
- **Camera on the board:** a small camera picture and breathing strip, a badge saying what made
  each choice (Breath, Space key or Click), a running count of each, and the SDK's view of the
  signal (steady, settling or none).
- **When something goes wrong:** the board says so in red if the camera can't see the face and
  chest (with the SDK's own hint) or the signal stops. A one-off SDK hiccup doesn't end the
  session. The screen is kept awake while the camera is on. After 5 minutes with no choice the
  board rests (pauses), so sighs while asleep don't speak.
- **On hold in Settings:** while Settings is open the board stops scanning and ignores breaths.
- **Practice drill:** 12 prompts at random times. Shows how many breaths were caught, how often
  the switch fired on its own, and whether the second half went worse than the first. One breath
  goes back to the board afterwards.
- **Settings:** scan speed (1.2 to 6 s), sensitivity, confirm and carry-on times, the person's
  own phrases, resting after 5 quiet minutes, read-out of each highlighted item (it never talks
  over the person's message), spoken hints, tones, night colours, camera on the board, trace
  direction, and **Breath only**, which turns off the Space key and clicking on the board (for
  demos and testing; Esc still stops). Camera-only settings are hidden in Space-key mode. Kept
  on this computer.
- **Signal view** (`D`): the live chest trace, the rise against the select line, and every
  select, for a helper tuning it.
- The Space key works as the switch everywhere (unless Breath only is on). Cells can also be
  clicked or tapped.

## Requirements

- Linux x64 (glibc 2.35+, e.g. Ubuntu 22.04+), macOS on Apple Silicon, or Windows x64
- Node.js 20 or newer (the SDK recommends the Node 24 LTS; tested with Node 26 on Ubuntu)
- A webcam that gives 25+ fps in your room's light
- Internet, for `npm install` and for the key check when the camera starts
- A Presage API key from <https://physiology.presagetech.com/> (only for the camera mode)

**Tested on: Linux (Ubuntu). Windows and macOS should work but are untested.**

## Setup

```sh
git clone https://github.com/Sarcastic-Soul/airswitch.git
cd airswitch
npm install
```

Then make your `.env` file:

- macOS or Linux: `cp .env.example .env`
- Windows (Command Prompt or PowerShell): `copy .env.example .env`

Open the new `.env` file in any text editor and paste your key after `SMARTSPECTRA_API_KEY=`.
Then start the app:

```sh
npm start
```

`npm install` downloads the SDK's native runtime for every platform (a few hundred MB). The
first `npm start` also downloads Electron. On Windows, keep the folder in a path with plain
English letters only (no accents or other scripts): the SDK's native runtime can fail on other
paths. If you are on Wi-Fi with a sign-in page, sign in first, or the key check will fail.

**No API key?** Start the app and press **Use the Space key instead** to try the whole board.
Only the camera mode needs a key.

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

The test plan is in [docs/RECORDING.md](docs/RECORDING.md). A 2-minute demo script is in
[docs/DEMO.md](docs/DEMO.md).

## How the switch works

![A real SmartSpectra chest trace: quiet breathing stays under the select line, and each quick breath in crosses it and is picked](docs/screenshots/switch-chart.png)

The SDK's chest trace (`breathing.upperTrace`, about 13 to 29 samples a second) has no fixed
scale, so the switch only compares you with yourself:

1. For each sample it measures the **rise**: how far the trace climbed in the last 0.9 s.
2. It learns your **normal rise** from quiet breathing (a high percentile of the last 30 s of
   quiet time). Deliberate breaths, the second before them, and talking are kept out.
3. When the rise passes a set multiple of your normal rise, the switch watches the breath for
   up to 0.7 s while it peaks, then decides. The three practice breaths set that multiple at
   about half of your own deliberate breath (between 2.5 and 6; 3.5 if you skip them).
4. A would-be select is **blocked** if, during that time, the SDK says you are talking (or did
   in the last 2 s), the picture has not been usable for more than 0.6 s, or the movement is far
   bigger than your practice breaths (drinking, coughing, shifting in the seat).
5. After a select the switch rests for 1.2 s.
6. A select lands a little after the breath starts, so the board picks what was highlighted
   a quarter of a second before the select, not what is highlighted when it arrives.

## Where it fits

AirSwitch is free, needs no extra hardware, and reads chest movement as a switch. It does not
use the face or the eyes. It is not a replacement for eye gaze or sip-and-puff. It is meant as a
free first option, or a fallback, while funding for those is still pending.

| | Price | Extra hardware | Body part needed | Speed |
|---|---|---|---|---|
| [Eye-gaze device](https://www.ontario.ca/files/2025-03/moh-communication-aids-manual-clinics-en-2025-03-27.pdf) | CAD 11,000 to 20,000 (Ontario public price list) | Tracker and device | Eyes | Fast (8 to 10 words a minute, [Google Research](https://research.google/blog/speakfaster-revolutionizing-communication-for-people-with-severe-motor-impairments/)) |
| [Sip-and-puff switch](https://orin.com/docs/Retail_PriceList_11062026.pdf) | USD 176 to 550 (Origin Instruments) | Switch and mount | Mouth and lips | Scanning speed |
| Free camera tools ([Android Camera Switches](https://support.google.com/accessibility/android/answer/11150722), [Apple Head Tracking](https://support.apple.com/en-nz/119835), [Look to Speak](https://blog.google/outreach-initiatives/accessibility/look-to-speak/)) | Free | None | Face, eyes or head | Scanning speed |
| AirSwitch | Free | None (webcam) | Chest | Scanning speed; a whole phrase in 2 breaths |

Real single-switch scanning users average about 1.4 words a minute, and about 2.7 after tuning
([Koester and Simpson 2014](https://doi.org/10.1682/JRRD.2013.09.0201), 9 users). Searching did
not turn up another camera-only breath switch, but that is not proof there is none.

## Our own test

One healthy adult, 3 minutes 24 seconds, an ordinary laptop webcam: 19 of 20 deliberate breaths
were selected. There were 4 false presses during deliberate talking, moving, a sigh and a yawn
(about 2 a minute in those parts), and none while sitting still. Our own target was under 1 a
minute, so this is a demo, not a validation. The test plan is in
[docs/RECORDING.md](docs/RECORDING.md).

## Known limits

- Sighs and yawns can trigger a select.
- Talking is blocked only when the SDK flags it, and it does not catch all of it.
- Blankets, dark clothing, glare, or a chest that is out of view stop it working.
- It needs steady light and a camera that gives 25+ fps.
- Single-switch scanning is slow: about 1 to 3 words a minute for spelled text. Phrases are
  faster.
- It has not been tried by the people it is meant for.
- It is not for people on a ventilator.
- Deep breaths can be tiring. Rest often, and use Pause or Stop camera when you need to.
- It is not an emergency call or alarm.

## Speech

The app uses the system's voices through Chromium (`speechSynthesis`). On Linux it turns on
Chromium's speech-dispatcher support; if no voice shows up there, it falls back to running
`spd-say` (from `speech-dispatcher`). Settings has a "Test the voice" button.

## Privacy and data handling

![What runs where: webcam, SmartSpectra SDK, breath switch, talking board and system voice all run on the laptop; Presage only gets a key check and usage credits](docs/screenshots/architecture.png)

- The camera stays off until you press "Turn on camera". "Stop camera" or Esc turns it off.
  Turn it on only with the agreement of the person on camera, and stop it whenever they ask.
  Nobody else should be in the picture.
- The SDK processes video on this computer. Frames are never saved or uploaded.
- The SDK also checks your API key and subscription with Presage and counts scanning time as
  usage credits. So Presage knows when a camera session runs, but it gets no video.
- SDK usage reports (telemetry) are **off** unless you tick the box under "Options for testing"
  on the start screen.
- The SDK works out breathing rate inside itself, to judge if the picture is steady. It is never
  shown or stored by AirSwitch.
- Messages are cleared when the camera stops. They are never written to disk.
- Settings are kept in the app's local storage on this computer, in the Electron user-data
  folder: `~/.config/airswitch` on Linux, `%APPDATA%\airswitch` on Windows,
  `~/Library/Application Support/airswitch` on macOS. To reset them, close the app and delete
  that folder.
- No other file is saved unless you tick "Save a metrics log" (under "Options for testing").
  Logs hold the breathing trace, talking flags and SDK status codes (no video), in the
  `recordings` folder, which is git-ignored. Delete the files to remove them.
- The API key is read from the `.env` file in the AirSwitch folder. It reaches the app window
  only because the SDK in the window needs it. The window is isolated (`contextIsolation`,
  sandbox) and has a strict content security policy.
- `npm run readiness` is a script, not part of the app window, because the SDK's window version
  has no `checkDeviceReadiness()`. In the app, the SDK's frame-rate warnings do that job.

## Credits

- [Presage SmartSpectra SDK](https://github.com/Presage-Security/SmartSpectra) (its own license)
- [Electron](https://www.electronjs.org/), [esbuild](https://esbuild.github.io/)
- [Atkinson Hyperlegible Next and Mono](https://www.brailleinstitute.org/freefont/) by the
  Braille Institute (SIL Open Font License), via Fontsource
- [Phosphor Icons](https://phosphoricons.com/) (MIT)
- The phrase list and word list were written for this project.
- SDK licence: the SDK is proprietary and used under the
  [Presage Terms of Service](https://physiology.presagetech.com/tos). See its `LICENSE` file in
  `node_modules/@smartspectra/node-sdk/` after `npm install`.
- No code or assets come from the author's Round 1 entry. This is a new repository.

## License

MIT. See [LICENSE](LICENSE).
