# How much the DIY GPU can compute

All of this was measured on one build on 25 Dec 2026. The scripts and their raw results are in
[`paper/experiments/`](../paper/experiments/).

## Three levels

| level | what it counts | rate |
|---|---|---|
| **raw** | every echo times every input. This happens in the metal whether we use it or not. | about **8 million** multiply-adds a second per receiver (400 echo values × 20,000 readings) |
| **controllable** | weights we choose. Each one needs something we control, here where a click sits in the audio stream. | at most about **9,600** a second per transmitter (48,000 samples a second, clicks at least 5 samples apart) |
| **used** | chosen weights that come back accurately | **2,500** a second at full accuracy, up to **5,500** at lower accuracy (measured below) |

The raw rate can only be put to use by computations that accept the plate's own weights. One example is using
the plate as a fixed layer and training a network around it. Exact, chosen arithmetic is bounded by the
controllable rate.

## How accuracy is measured

Every number the plate returns is compared with the exact answer. The **miss** is the difference, on the
plate's −1 to 1 scale. We report the median miss per number, because a percentage blows up for numbers close
to zero.

- One reading, with no averaging, misses by about **0.03**. This holds from 1 to 8 terms per sum.
- Averaging readings brings this down. The calculator averages 12–24 readings per product (see below).

## Measured

### One sum per reading (the original method)

Rows are read 8 ms apart, so there are about 107 rows a second. More terms per row are free in accuracy, until
the row runs out of room in the 0.2–3 ms echo window.

| terms per row | miss per number | multiply-adds a second |
|---|---|---|
| 1 | 0.028 | 107 |
| 2 | 0.031 | 213 |
| 4 | 0.025 | 427 |
| 7 | 0.029 | **747** |
| 8 | 0.025 (some rows do not fit) | 854 |
| 9 or more | does not fit | |

<p align="center"><img src="media/bench-terms.png" width="640"></p>

### Many sums per click train (blocks)

A click affects every later reading, with the weight the echo has at that delay. So one click train with
**K inputs**, read at **R instants** 0.5 ms apart, computes an R × K matrix times a vector. For each input
the engine picks 2–3 signed clicks whose echoes give its R wanted weights, and whose ringing stays small at the
next block's readings. The laptop only flips signs; it never multiplies. Blocks sit a few ms apart. The API is
`POST /blocks` and the sweep script is `paper/experiments/ladder.py`.

| block | spacing | clicks per weight | miss per number (median, 90%) | multiply-adds a second |
|---|---|---|---|---|
| 2 × 2 (the game) | 5 ms | 3 | 0.029, 0.079 | 696 |
| 4 × 3 | 5 ms | 3 | 0.030, 0.086 | 2,076 |
| **6 × 2** | **4 ms** | **2** | **0.028, 0.081** | **2,494** |
| 8 × 2 | 4 ms | 2 | 0.040, 0.112 | 3,325 |
| 6 × 3 | 4 ms | 2 | 0.054, 0.146 | 3,716 |
| 10 × 2 | 4 ms | 2 | 0.060, 0.164 | 4,156 |
| 8 × 4 | 5 ms | 2 | 0.091, 0.212 | **5,505** |

<p align="center"><img src="media/capacity-ladder.png" width="720"></p>

At the original accuracy the plate now does **about 2,500 chosen multiply-adds a second, 3.3 times the
747**. If you accept larger misses, it goes up to about 5,500, which is more than half of the click bound.

What stops it:

- **Clicks crowding.** More inputs per block means more clicks in the same few milliseconds. They have to stay
  5 samples apart, so the engine has to settle for less exact click choices.
- **Design error.** Two or three clicks can hit R weights at once only approximately. That error grows with R.
- **Spill.** Tighter spacing leaves more of the previous block's ringing in each reading.

### Scalar products (the calculator)

These are thirty products: the 8 and 9 times tables, 9 × 9, 99 × 99, 12.6 × 13.6 and some decimals.

| method | median error | worst |
|---|---|---|
| 12 readings | 2.0% | 8.8% |
| 12 readings, with the **pair table** | 1.0% | 4.2% |
| 24 readings, pair table, full-range scaling | **0.78%** | **2.0%** |

**The pair table** is measured once, like the impulse response. It records the real weight of about 520 echo
pairs, so the engine can use those values instead of the predicted ones. 22 pairs were bad and are skipped.
The API is `POST /pairtab` (about a minute of clicks). **Full-range scaling** puts b into 0.73–1.45, so a
product uses more of the plate's range. 9 × 9 comes out as 80.16.

<p align="center"><img src="media/bench-products.png" width="640"></p>

### The game

The game uses the plate for the camera transform of every frame. It runs at **11 frames a second**, up from
2–3. In a 75 s recorded run there were 830 frames, none flagged. Each number missed by a median of 0.032, and
a wall corner landed a median 0.23 m from where it should be. It uses the 2 × 2 blocks above, with points 5 ms
apart.

## Inference: a neural network on the plate

[`engine/plate_infer.py`](../engine/plate_infer.py) runs any matrix-vector product `y = W x` on the plate:

```python
from plate_infer import Plate
y = Plate().matvec(W, x)      # every multiply, and the sums inside each 2 x 6 tile, happen in the metal
```

W and x are scaled into −1..1 by powers of two. W is cut into tiles of 2 rows × 6 columns, and each tile is one
click train read twice (the 6 × 2 blocks above, 4 ms apart, 2 clicks per weight). The laptop adds the tiles'
partial sums and scales back.

**Digits.** A small network reads 8 × 8 handwritten digits: 64 inputs, 16 hidden (tanh), 10 outputs. It uses the
scikit-learn digits set, with 1,400 for training and 397 never seen, and is trained on the laptop with noise the
size of the plate's miss. Both layers run on the plate; the laptop applies the tanh between them.

| | accuracy |
|---|---|
| the same network on the laptop, exact | 99.3% (on the same 150 digits) |
| **on the plate** | **96.0%** (150 test digits) |
| on the plate, network trained with less noise | 95.3% (300 test digits) |

- One digit is about **1,170 multiply-adds**, which take **0.43 s of clicks** (about 2,700 a second).
- Around that, the laptop does about 177 additions (joining partial sums), 26 tanh and the scaling, and no
  multiplies.
- Wall time is about 1.1 s per digit, because two layers each wait out the audio latency.
- Live page: `web/digits.html` reads the test digits one after another, and you can draw your own.

<p align="center"><img src="media/digits.png" width="640"></p>

## Outside software on the plate

Two programs we did not write run with their multiply-adds on the plate.

**Wolfenstein 3D (1992).** This is the open-source Intenseflow port with the shareware data, built with MSVC. The
only change is in its renderer. Each frame it casts its rays once without drawing and records every wall hit. The
plate computes the hits' distances, `z = dx·cos − dy·sin`, sampled at each wall face's ends and across it (about
56 sums per frame). A straight line through 1/z of each face's samples fills in the columns between them, and the
frame is drawn.

| | laptop (Intel Core i7-1255U + Iris Xe) | DIY GPU (24 piezo discs + an aluminium plate) |
|---|---|---|
| frame rate, 640 × 400 | 60 fps | 2.7–3.7 fps (live, next to the laptop copy) |
| frame rate, 960 × 600, alone | | 3.6–4.4 fps |
| distance per plate sum | exact | median 7.2% off (90% within 32%: walls close and at a glancing angle are hardest) |

The engine reaches these rates through the laptop's lower-latency audio path (`PLATE_OUT_API=WASAPI PLATE_LATENCY=low`),
which cuts each round trip to about 0.12 s. The laptop copy can record every game tick (`WOLF_REC`). The DIY GPU copy
then replays the same ticks (`WOLF_PLAY`), afterwards or live (`WOLF_FOLLOW`), so both run the same game side by side.

**An ONNX Model Zoo network.** `mnist-8.onnx` is downloaded unchanged and run by `engine/plate_onnx.py`, which reads
ONNX files without extra packages. Every convolution and matrix multiply goes to the plate.

- One digit is about 0.5 million multiply-adds and about 3 minutes of clicks.
- Measured on 10 digits (one of each, from scikit-learn's digit set scaled to 28×28): the plate's answer matched
  onnxruntime's on **8 of 10**. It read a 1 as an 8 and a 7 as a 1 (onnxruntime got all 10 right). See
  `paper/experiments/zoo_mnist_v3.json`.
- What it took (measured): tiles of 8 inputs × 1 output; each tile scaled by its own powers of two (a shift, not a
  multiply), so every tile fills the plate's range; flagged readings re-run, never used. An earlier version with
  6×2 tiles and one scale per matrix got 6 of 10.
- Keep other sound off the headphone output while it runs: the engine can take the output exclusively
  (`PLATE_OUT_API=WASAPI`, `PLATE_EXCLUSIVE=1`), which stops other apps' sound from mixing into the plate.
- There is a live view at `web/zoo.html`, served by `engine/zoo_live.py`. It shows each layer's feature maps fill in
  as the plate computes them.

## Limits outside the plate

- **Inputs and outputs.** One transmitter takes at most 48,000 values a second, and one receiver gives at most
  about 20,000–48,000 readings a second. The laptop has two outputs and one input. A multichannel sound card
  would put more of the 24 discs to work, and every rate above scales with the number of channels.
- **Latency.** The laptop's audio path adds about 0.3–0.5 s. The game hides this by keeping up to 14 frames
  in flight.
- **Nonlinearity.** The plate only adds. Every nonlinear step, like the tanh in the voice network, goes
  through the laptop.

## Energy (estimate, not measured)

These are the assumptions: a 35 mm piezo disc is about 20 nF, and the headphone output swings about 1 V at full
volume.

- Each click costs on the order of 10 nJ to drive.
- The game sends about 1,000 clicks a second, which is about 10 µW of drive.
- That works out to about 15 nJ per used multiply-add.
- Per raw multiply-add it is about 1 pJ, similar to what a modern GPU spends per multiply-add.
- The laptop, its audio path and the Pico draw watts. Counting the whole system, the plate is many orders of
  magnitude worse than a GPU.

So the medium itself is nearly free, and the electronics around it are the cost. To measure this properly:
check the drive voltage at the disc with a multimeter, and the laptop's power with and without the engine
running.

## Reproducing

```
python engine/plate_engine.py                          # the engine (calibrates on the first job)
python paper/experiments/terms.py                      # one reading per row, 1-10 terms
python paper/experiments/ladder.py 6,2,4,2 8,2,4,2     # blocks: K,R,spacing_ms,clicks_per_weight
curl -X POST localhost:8795/pairtab -d '{}'               # measure the pair table once (about a minute)
python paper/experiments/products.py                   # the calculator, with and without the pair table
python paper/experiments/bench_frames.py               # the game's schedules
```
