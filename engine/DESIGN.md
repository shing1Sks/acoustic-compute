# Compute mode: see and record what the plate computes (21 Dec 2026)

## Why
Show, honestly and live, what the plate computer does: the echo weights (the matrix), y = H·x formed in the metal,
how far the knobs can steer it, and a × b from the b-knobs. For understanding, for video recordings, and as material
for the paper. Agreed with the owner on 21 Dec: approach 1 (a Compute mode inside the existing 3D page).

## Pieces
- **Plate engine** (`engine/plate_engine.py`): one local process that owns the laptop audio (speaker disc out, ear disc in)
  and the Pico (knob switches). Commands over HTTP, results streamed to the page over Server-Sent Events on
  `127.0.0.1:8795`. Every run is saved under `engine/runs/` (raw folded traces + JSON summary).
  Commands: `twin` (impulse response), `matvec` (16 signed clicks 2 ms apart vs the twin's prediction), `knobs`
  (set a pattern, show the echo change), `axb` (a and b tones, spectrum around a, with/without b), `reach` (random
  knob patterns projected onto the main steering directions, streamed point by point), `monitor` (ear health).
  The jack's shared-ground crosstalk (the instant spike) is measured with the plate's ringing and shown/subtracted
  separately, so the plate's own part is visible.
- **web/live.html** shows these ops: the plate from above (discs lit by role and knob state), input x, echo weights,
  y vs H·x, a × b spectrum, reach cloud, capability numbers. Live when the engine runs; otherwise it replays a recorded
  run (web/replay/live_replay.json, made by build_live_replay.py from runs/ and data/cap.json), labelled "recorded".
  The reach view's axes come from the 21 Dec capability run in data/cap.npz.

## Rules
- Numbers on screen come from measurements, never invented; replay is labelled as replay.
- The laptop does no matrix maths that the plate is claimed to do; predictions from the twin are shown as predictions.
- Safe hardware use: the engine only drives the 24 control pins (b-knob switches 17/20/18/15/1/2/27 stay open except
  in labelled tests), never anything else; audio at the levels already used in the lab tests.

## Later additions
Doom-style rendering (below) and the plate voice (voice/NOTES.md, engine op "say").

## Rendering through the plate (render.html, POST /frame) — 21 Dec

**What the metal computes:** every multiply-add of the camera transform of a small 3D arena (Doom-era style, 192x120 px).
For each nearby world point: x_cam = dx*cos t - dz*sin t, z_cam = dx*sin t + dz*cos t. One "row" = one such sum.

**How a row is computed:**
- each input value v becomes a click of loudness 0.8*v;
- each weight w is chosen as *when* that click lands: two echo taps 0.2-3 ms after the click whose twin values add up to w (pairs searched over the 6.4k tap pairs; quantisation error negligible);
- the ear is read at one instant, single shot, no averaging.
- Rows are 8 ms apart, 10 per 94 ms click period; a sync click opens every period.

**Laptop does only per-number steps:** subtract the player's position; a power-of-two scale per point (block floating point, so the metal always works near full scale); the perspective divide; drawing. "Exact" mode draws from the laptop's own sums for comparison only.

**Calibration per session:**
- absolute ear latency from one lone click (~254 ms on this MME setup);
- one gain from 30 known sums (single shots read ~1.27x the averaged twin: folding smears the sharpest echo peaks);
- tap values from the twin.

**Measured (21 Dec):**

| | value |
|---|---|
| noise per sum (single shot) | ~0.018 of full scale |
| leak from the previous row | ~3% |
| fixed error | ~0.026 |
| frame error, median | 4.9-6% |
| frames per second | 2.5-4 (2 frames in flight; 20-44 sums per frame) |

Sound-card dropouts shift a period by 4-18 samples in ~1% of frames. Each period's sync click catches them (100% of the >20% frames in a 237-frame run); the page holds those points at their last good value. Worst frame after hold: 11%.

**Files and art:**
- every frame is logged to runs/*_render.jsonl;
- build_render_replay.py makes web/replay/render_replay.json, the offline "recorded run";
- art is in web/assets/: original designs made for this project (Blender renders + a pixel pass).
