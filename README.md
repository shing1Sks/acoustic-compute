# Acoustic Compute (DIY GPU)

A homemade GPU that computes with sound waves.

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25772541.svg)](https://doi.org/10.5281/zenodo.25772541)

**Paper:** [Acoustic Compute: Making a DIY GPU](https://doi.org/10.5281/zenodo.25772541) ([PDF in this repo](paper/acoustic-compute.pdf)) · **Film and live pages:** [compute.shing.in](https://compute.shing.in)

This is a 30 × 30 cm aluminium sheet with 24 piezo discs glued to it. One disc is driven as a speaker from a
laptop's headphone output, and another is read as an "ear" through the laptop's mic input. A Raspberry Pi Pico
flips 74HC4066 analog switches that choose which discs are in the circuit. The laptop plays a click, the
echoes ring through the metal, and the ear is read at one exact instant. That one reading is a weighted sum,
added up by the plate. With it the plate multiplies two numbers (median error 0.78%, all within 2%), does
matrix-vector products at up to about 2,500 chosen multiply-adds a second, runs the camera maths of a small
Doom-like game at 11 frames a second, and speaks the digits one to ten through a two-pass network. It also runs
software that was not written for it: the unmodified `mnist-8` network from the ONNX Model Zoo
(`engine/plate_onnx.py`) agrees with onnxruntime on 8 of 10 test digits, and Wolfenstein 3D (1992) draws its walls
from distances computed on the plate at 3.5 frames a second. It is slow
next to a real GPU, but the sums really happen in the metal. Everything below was measured on one build; how
far it can go is in [docs/CAPACITY.md](docs/CAPACITY.md).

<p align="center"><img src="docs/media/game.gif" alt="The game, rendered with the plate doing the camera rotation every frame" width="640"></p>

## How it fits together

```mermaid
flowchart LR
  subgraph Laptop
    E["engine<br/>plate_engine.py"]
    W["pages<br/>web/*.html"]
  end
  E -- "audio out, left channel<br/>(clicks)" --> S(("speaker disc"))
  S --> P["aluminium plate<br/>24 piezo discs"]
  P --> R(("ear disc"))
  R -- "front-panel mic in" --> E
  E -- "USB serial" --> PI["Raspberry Pi Pico"]
  PI -- "24 GPIO" --> K["74HC4066 knobs<br/>(breadboards)"]
  K -- "choose which discs<br/>are in the path" --> P
  W <-- "HTTP 127.0.0.1:8795" --> E
```

There is a short explanation in [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md): timing multiply, the ++−− sign
pattern and calibrate-once.

## What it can do (measured)

**Calculation: a × b (the multiply page, `POST /mul`).** a sets how loud a click is. b sets where the click lands in the
echo, using two echo taps that add up to b. Measured on 25 Dec over 30 products (times tables, 9 × 9, 99 × 99,
decimals):

- 12 readings averaged: median error 2.0%, worst 8.8%.
- With the **pair table** (each echo pair's real weight, measured once with `POST /pairtab`): median 1.0%, worst 4.2%.
- With the pair table, 24 readings and b scaled into 0.73–1.45: **median 0.78%, every product within 2.0%**
  (9 × 9 → 80.16).

The calculator page replays an earlier recorded run (22 Dec, 12 readings, no pair table):

<div align="center">

| product | plate | off by |
|---|---|---|
| 7 × 8 | 55.48 | 0.9% |
| 12 × 12 | 144.37 | 0.3% |
| 13 × 10 | 131.65 | 1.3% |
| 3.14 × 2.71 | 8.49 | 0.3% |
| 6.02 × 2 | 12.02 | 0.2% |

</div>

- Across the times-table products, the median error is 1.6%.
- In scaled units (−1..1), every product lands within 0.026 of exact, and the median miss is 0.0096.
- The error is absolute, not relative. A product that is tiny after scaling (100 × 0.01) comes out badly,
  at 1.66 instead of 1.
- Live calculator sessions (not logged to a file) gave, for example, 12.6 × 13.6 → 173.49 (1.2% off),
  99 × 99 → 9769 (0.3%), 3.14 × 2.71 → 8.65 (1.7%) and 8 × 7 → 55.81.

**What b can be (`POST /range`).** The plate offers 8,256 reachable weights, from −1.40 to +1.65. The largest
gap between neighbours is 0.0085 and the median gap is 0.0002. One single-shot reading has a noise of about
0.018 of full scale.

**The game (`render.html`, `POST /frame`).** The camera rotation, `x·cos t − z·sin t` and
`x·sin t + z·cos t`, is computed by the plate for 20–40 sums every frame. The laptop subtracts the player's
position, does the perspective divide and draws the pixels.

- **11 frames a second.** Each camera point is one click train read twice (x at instant T, z 0.5 ms later),
  points sit 5 ms apart, and each frame is exactly as long as it needs. The recorded run shipped here: 830
  frames in 75 s, none flagged; each number misses by a median of 0.032 (on the −1..1 scale), and a wall corner
  lands a median 0.23 m from where it should be.
- `render.html?classic` runs the original schedule (one row per output, 8 ms apart): 2–3 fps.
- If a sound-card dropout hits a frame, its sync click catches it and the page holds the last good value.

**Digit reading (`digits.html`, `engine/plate_infer.py`).** A small neural network (64 → 16 → 10) reads
handwritten 8 × 8 digits, with both layers' multiply-adds done by the plate: 96.0% of 150 test digits, against
99.3% for the same network on the laptop. About 1,170 multiply-adds per digit in 0.43 s of clicks. Details in
[docs/CAPACITY.md](docs/CAPACITY.md).

**Digit TTS (`voice.html`, engine op `say`).** Each digit is computed in two passes through the plate.

- **Pass 1:** the code, as clicks, goes through the metal to the ear disc.
- **Between the passes:** the laptop applies a tanh, one number at a time.
- **Pass 2:** the result goes back through the metal and out into the air.

How well pass 1 on the real plate matches the twin's prediction:

- 0.91–0.97 in the recorded one-to-ten run;
- 0.91–0.98 across the four full one-to-ten runs in the logs.

The words are recognisable by ear, but thin. The plate radiates almost nothing below 1.5 kHz. See
[voice/NOTES.md](voice/NOTES.md).

**The plate itself** (capability sheet, 21 Dec):

- One click rings for about 8.5 ms, which gives about 400 independent echo weights per path.
- 48 random patterns of the 18 plain knobs steer those weights in about 7 independent directions above the
  noise.
- Repeating the same click 14 times over 4.5 minutes showed no measurable drift beyond the 3–4% run-to-run
  noise.

<div align="center">

| calculation | digit TTS |
|---|---|
| ![calculation](docs/media/multiply.gif) | [voice.mp4](docs/media/voice.mp4) (with sound) |

</div>

<p align="center">Full clips: <a href="docs/media/game.mp4">game.mp4</a> · <a href="docs/media/multiply.mp4">multiply.mp4</a> · <a href="docs/media/voice.mp4">voice.mp4</a></p>


## The build

<div align="center">

| | | |
|---|---|---|
| ![bare sheet with discs](docs/media/build-1-sheet-with-discs.jpg) | ![twisted disc leads](docs/media/build-2-twisted-leads.jpg) | ![Pico and switch board](docs/media/build-3-pico-and-knobs.jpg) |
| ![boards next to the plate](docs/media/build-4-boards-and-plate.jpg) | ![multimeter debugging](docs/media/build-5-multimeter.jpg) | ![the finished rig](docs/media/build-6-finished-rig.jpg) |

</div>

- Step-by-step guide: [docs/BUILD.md](docs/BUILD.md).
- Parts: [docs/SHOPPING.md](docs/SHOPPING.md).

## Quick start

**No hardware (replay mode).** Each page plays back a real recorded run when no engine is running:

```
cd web
python -m http.server 8000
```

Then open http://localhost:8000. It has four pages:

- `multiply.html`: calculation. Times tables; press C for the calculator.
- `render.html`: the game.
- `voice.html`: digit TTS. Press a number and the plate says it.
- `live.html`: the raw measurements.

**The full rig (Windows).** You need the plate, the boards, the Pico and a laptop with a 4-pole headset jack.

```
pip install -r requirements.txt
python engine/pico.py put firmware/main.py main.py     # once, with MicroPython on the Pico
python engine/plate_engine.py                          # serves 127.0.0.1:8795
```

Then serve `web/` as above. The pages switch to "live" on their own.

- **Audio devices:** set them in `engine/devs.py`, or with the `PLATE_OUT` and `PLATE_IN` environment
  variables. The speaker uses MME "Headphones", left channel. The ear uses the WDM-KS front-panel mic.
- **Pico port:** set `PLATE_PICO_PORT` (default `COM5`).

To re-record the replays from your own plate, use `engine/build_*_replay.py`.

**Tests.** `python -m pytest` runs 18 tests and needs no hardware:

- the replays and their errors;
- the engine's pure parts, with audio and the Pico stubbed out;
- the voice codes against the twin;
- the build checks in `sim/` (these need `node`).

The ngspice part of the build checks runs when `NGSPICE` points at `ngspice_con`. Use
`python -m pytest -m "not slow"` to skip the two-minute ones.

## Repo layout

```
engine/     plate_engine.py (HTTP + audio + Pico), pico.py (raw-REPL client), devs.py (audio devices),
            build_*_replay.py, DESIGN.md, data/cap.* (21 Dec capability run: the reach view's axes)
firmware/   main.py: MicroPython for the Pico (24 switch pins, all open at power-up)
web/        multiply, render, voice and live pages; brand/ (style, fonts, water effect), assets/ (game art),
            replay/ (recorded runs for offline mode)
voice/      the two-pass voice: model, code solver, v3 codes, measured plate responses, target words
sim/        netlist.js / layout.js / steps.js (the build as data), check_build.js, check_steps.js,
            wire_lengths.js, knob_sim.py, switch_sim.py, spice/run_spice.py
tests/      pytest
docs/       BUILD.md, SHOPPING.md, HOW-IT-WORKS.md, media/, shop/ (part photos)
```

## License

- **Code and docs:** MIT, see [LICENSE](LICENSE).
- **Fonts in `web/brand/fonts/`:** Geist, Geist Mono and Instrument Serif are under the SIL Open Font
  License 1.1, not MIT.
