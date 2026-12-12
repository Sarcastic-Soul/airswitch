# Day 1 signal test: does a deliberate breath work as a switch?

Goal: before building the talking board, prove that the SmartSpectra chest trace can tell a
deliberate sharp in-breath apart from normal breathing, talking and moving.

**Go/no-go bar:** at least 85% of deliberate breaths caught, and fewer than 1 false press per minute.

## Set up (2 minutes)

- Laptop on a table, camera at about chest-to-face height, 60 to 90 cm away.
- Frame: whole face with some space above your head, both shoulders, chest down to about mid-chest.
- Light in front of you or from the side. No bright window or lamp behind you.
- Plain top, not dark, no stripes. Do one run with a jacket open or off.
- Nobody else in the frame.
- Paste your key into the `.env` file in the AirSwitch folder first.

Optional pre-check: `npm run readiness` should say `verdict: ready`.

## Option A: record a video, then run the SDK on it (repeatable)

Record a 3 min 20 s clip with the webcam app, following the plan below. Use a phone timer
or metronome set to beep every 4 seconds for the breathing part (no talking during it).

| Time | Do this | The switch should |
|---|---|---|
| 0:00 to 0:40 | Sit still, breathe normally | learn your breathing, no selects |
| 0:40 to 2:00 | One quick, deep, deliberate in-breath on each beep (every 4 s, 20 in total), then breathe out normally | select once per breath |
| 2:00 to 2:30 | Talk normally (read something aloud) | do nothing (talking pauses it) |
| 2:30 to 2:50 | Turn your head, shift in your seat, reach for a cup | do nothing |
| 2:50 to 3:20 | Sit still; do one sigh, one yawn and one cough | ideally do nothing |

Then:

```sh
npm run probe:video -- "/path/to/recording.mp4"
npm run analyse -- recordings/recording.jsonl
```

If your first deliberate breath was not at 0:40 exactly, pass the real time:
`npm run analyse -- recordings/recording.jsonl --start 43.5`. If you counted instead of
following a beep, your spacing may drift; pass the real spacing too, e.g. `--every 4.24`
(read it off the chart: time from the first to the last big breath, divided by 19).
Open the `.html` chart it writes to see every breath, the threshold and every select.

## Option B: live in the app, marking each breath with the M key

1. `npm start`, open "Options for testing", tick "Save a metrics log", press "Turn on camera".
2. Follow the setup screen (or press "Skip practice breaths"), then sit still about 40 s on the
   board.
3. Do deliberate breaths. Tap **M** at the moment you start each one (that is the ground truth).
4. Then talk, move, sigh, as in the table above. Press **Esc** to stop.
5. `npm run analyse -- recordings/live-<time>.jsonl` (marks replace the timeline automatically).

## Reading the result

- **Hit rate** below 85%: look at the chart. If the grey "rise" line peaks just under the red
  threshold, try `--ratio 3` (more sensitive). If the trace looks upside down, the script
  already tries both directions and prints which one it used.
- **False presses** above 1 a minute: try `--ratio 4` or higher, and check which segment they
  came from (talking, moving, sighs).
- **No chest trace at all**: the chest is not in view, or the clip is too short (needs 30 s+).

Each run on a video uses scanning credits for the length of the clip.
