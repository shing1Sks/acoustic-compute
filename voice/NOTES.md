# The plate's voice (21–22 Dec)

The plate says the digits one to ten. Each word is computed by the plate in two passes:

- **Pass 1.** A stored code is played as clicks into the speaker disc. The metal turns them into echoes, and the ear disc reads them.
- **Between passes.** The laptop does only per-number steps: a soft tanh, then a soft limiter. No matrix maths.
- **Pass 2.** That signal goes back into the speaker disc. The metal radiates it into the room.

Run it live with `python voice/say.py 4 2 7`, or add `--batch` to think first, then speak. The voice page (`web/voice.html`) runs the same thing through the engine.

## What we learned (measured)

**The plate is a thin loudspeaker.** In the room (webcam mic about 10 cm away), the plate radiates flat from 1.5 to 10 kHz, but sits 30–44 dB down below 1.5 kHz. So any voice it makes is thin, like a tinny radio. Sweep data: `probe/sweep.npz`.

**Loudness.** Speech puts most of its energy below 1 kHz and is peaky, so a peak-normalised word comes out quiet. Emphasis plus a per-number soft limiter adds +10 to +19 dB in the room (model) and stays clear by ear. The limiter costs distortion: at 2.5 it adds −12 to −18 dB of distortion; at 1.5, −18 to −24 dB.

**Judges.**
- Windows' recogniser fails even on plain speech through the plate.
- The DTW closed-set listener on the webcam scores only 60% on plain playback.
- **The owner's ear is the judge.** Plain and loud plain were clear. v1 sounded like static. v2 was recognisable. v3 is clearer.

**v1 (log-mel spectrum codes, 16 numbers per 20 ms): sounded like static.** Two reasons:
- Even-spaced clicks give a spectrum that repeats every 1/spacing, so they cannot shape the 1.5–10 kHz band.
- A spectral loss throws away voicing (the pitch pulses).

**v2 (least-squares waveform codes, 128 per 20 ms, irregular click grid, 1.5–4.5 kHz band, out-of-band weight 0.4).** Recognisable. The out-of-band weight matters: without it the code puts +7 to +11 dB of hiss above 4.5 kHz.

**v3 (190 per 20 ms, 1.2–6 kHz band, limiter 1.5).** Clearer, by ear.
- Twin weighted match: +4.3 dB (six) to +18.1 dB (nine).
- Pass 1 on the real plate matches the twin at 0.94–0.97 correlation.
- Code size: about 9,500 numbers per second. That is 5× smaller than 48 kHz audio, but only about 1.7× smaller than 16 kHz telephone audio. Say so honestly.

## What limits clarity now

The limit is information, not hardware:
- The real plate tracks the twin, within 0.4 dB where the measurement is steady.
- An ideal, notch-free first pass gains only 0.5–1.5 dB.
- More iterations change nothing.
- The 1.2–8 kHz band needs about 13.6k numbers per second; v3 has 9.5k.

## Files

| File | What it does |
|---|---|
| `model.py` | The twin (two passes through measured responses), gradients checked numerically, CGLS `solve_code` |
| `train.py` | Loads the measured responses and target words; v1 training (log-mel loss) |
| `train_wave.py` | Makes the v3 codes in `codes/` (no hardware) |
| `louder.py` | Emphasis and the per-number soft limiter |
| `rig.py`, `sweep.py` | The rig (speaker out, ear and room mic in); `sweep.py` re-measures `probe/sweep.npz` on your plate |
| `say.py` | Demo on the real plate, without the engine |
| `clarity_test.py`, `size_test.py` | Hardware-free checks of code size and band against match |

`codes/` holds the v3 codes, `probe/sweep.npz` the measured plate responses (ear disc and room mic), `targets/` the
ten spoken words the codes were solved for. The engine (op "say") uses `codes/` and `probe/sweep.npz`.

Earlier code sets (v1, v2), the room recordings and the listening tests were left out of this repo.
