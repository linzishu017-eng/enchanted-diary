# EEG cognitive-impairment classification: Part 1 showcase film

A 68-second, 1920×1080, 24 fps cinematic project film. No narration, no subtitles, no on-screen
text, no labels, no logos: the story is carried entirely by imagery (plus an optional
instrumental score).

Everything is **procedurally rendered** (three.js / WebGL in headless Chromium, deterministic
per frame, encoded with ffmpeg). There is no stock footage and no generative-video model.

## Story (shot list)

| Time | Shot | What it says |
|------|------|--------------|
| 0:00 | **Brain** – anatomical cortex, pulses travelling the sulci, memory motes lifting off | cognition, memory, thinking |
| 0:08 | **Neurology office** – doctor reading EEG by hand; window light runs from morning to night, clock spins, printouts pile up | slow, expert-only, time-consuming manual review |
| 0:18 | **EEG wall** – the monitor traces zoom into a 3-D weave of ~180 channels flying past | dense, hard to analyse quickly or consistently |
| 0:27 | **Small data** – a huge empty grid of dataset slots with a handful of tiles; they land on a decision plane whose boundary contorts to memorise each point, then held-out samples fail | limited data → overfitting |
| 0:37 | **Leakage** – one patient's recording is sliced; segments land on *both* the train and test side, violet threads leak across a cracking barrier, the gauge hits a too-perfect 100 % then collapses when a new patient arrives | data leakage / unreliable evaluation |
| 0:47 | **Subject-wise CV** – each patient is a glass capsule that keeps *all* its segments together; whole patients rotate between the train row and the test pad over five folds feeding a deep network; the two gauges agree | subject-wise cross-validation |
| 0:59 | **Finale** – structured dashboard (aligned EEG, scalp map, confident class output, resolved folds); camera pulls back on a calm office | reliable, structured classification |

Colour semantics are consistent: blue = one class / train side, amber = other class / test side,
violet = the leaking patient, teal = a new unseen patient, red = failure.

## Re-rendering

```bash
cd eeg-showcase
npm install
node render.mjs still 480 out/frame.png --fps=24                 # one frame (optionally --only=brain|office|wall|small|leak|solution|finale)
node render.mjs video out/film_silent.mp4 --workers=4 --fps=24    # full film (~1.5 h on 4 CPU cores, software WebGL)
python3 make_score.py out/score.wav                                # instrumental score (numpy only)
ffmpeg -i out/film_silent.mp4 -i out/score.wav -c:v copy -c:a aac -b:a 192k -shortest out/film.mp4
```

Set `CHROME_PATH` if Chromium is not at `/opt/pw-browsers/chromium-1194/chrome-linux/chrome`.

## Layout

- `src/main.js` – timeline (shot start/end, transition mode, time-warp `speed`), compositor driver
- `src/post.js` – scene mixing, flash/glitch transitions, bloom, grade, grain
- `src/brain.js` – procedural cerebrum / cerebellum / brainstem, neural-pulse shader, connectome arcs
- `src/eeg.js` – synthetic EEG signal + the monitor UI painters (all wordless)
- `src/scenes/*` – one file per shot
- `make_score.py` – additive-synthesis ambient score placed on the same timeline
