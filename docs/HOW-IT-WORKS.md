# How it works

## The plate is a fixed matrix

Click the speaker disc once and the ear disc hears a ringing that lasts about 8.5 ms: the click bouncing around
the aluminium. Record it once, averaged over a few seconds of clicks, and you have the **twin**, the plate's
impulse response `h(t)`. The plate is linear, so for any train of clicks the ear hears

```
ear(T) = sum over clicks of  loudness_k * h(T - t_k)
```

That is already a weighted sum. Each click is an input, and each echo value `h(T - t_k)` is a weight. The only
question is how to choose the weights.

## Timing multiply: a × b with one click and one reading

- **a is how loud the click is.** The click goes out at `0.8 * a` of full scale, with a between −1 and 1.
- **b is when the click lands.** The engine looks at the echo taps 0.2–3 ms after a click. It picks two taps
  whose twin values add up to b, and plays the click twice, timed so that both of those echoes arrive at the
  same instant T. The roughly 8,000 tap pairs cover b from about −1.40 to +1.65, with no gap wider than about
  0.0085 (`POST /range`).
- **The ear is read at one instant, T.** That one sample holds `a * h(tap1) + a * h(tap2)`, which is `a × b` up
  to a gain that was measured once.

Several clicks aimed at the same instant give a sum, `v1*w1 + v2*w2 + ...`. That is one row of a
matrix-vector multiply. About 10 rows fit into one 94 ms click period, 8 ms apart, and a sync click opens
each period. The render page computes its camera rotation this way:
`x_cam = dx*cos t − dz*sin t`, `z_cam = dx*sin t + dz*cos t`. dx and dz are click loudnesses, and cos and
sin are echo timings.

Bigger numbers are scaled into −1..1 by a power of two on the way in, and scaled back by the same power on
the way out. This is block floating point, the same trick computers use anyway. The laptop also subtracts
the player's position, does the perspective divide, and draws the pixels. It never does the multiply-adds.

## The ++−− sign pattern

Every reading carries a little of the previous row's ringing, about 3% of it. For `POST /mul`, the engine
takes 12 readings of the same product and flips the sign of a in the pattern `+ + − − + + − − ...`. Each
reading is then multiplied by its own sign and the results are averaged:

- **The product** always comes back with a + sign, so it adds up.
- **The leak** from the previous reading enters with the sign `s_r · s_(r−1)`. Along `+ + − −` that sign
  alternates (+, −, +, −, ...), so the leak cancels in the average. A plain `+ − + −` pattern would not work
  here: the leak would always come in negative and bias the answer.
- **Offsets** that don't depend on a's sign also cancel, because half of the readings are flipped.

## Calibrate once, then leave it alone

When the first job arrives, the engine measures three things:

1. **The twin**, about 6 s of clicks, averaged. Its echo taps become the weights to pick from.
2. **Ear latency**, from one lone click (about 254 ms through Windows MME on our laptop).
3. **One gain**, from 30 sums with known answers.

After that, it only follows small drift. It finds each period's sync click, and if the whole frame has
slipped by a few samples, it shifts its reading time to match. When a sound-card dropout moves a period,
that period is flagged, and the pages hold the last good value. There is no automatic gain control, no
pilot signal and no re-fitting during a run. If the twin is more than 15 minutes old when a new job
starts, the engine measures all three again.

## Faster: many sums from one click train

A click reaches every later reading, with whatever weight the echo has at that delay. So one click train can be
read more than once. For the game, each camera point's two inputs (dx, dz) go in as three signed clicks each. The
click times are picked so that the reading at T is `dx·cos − dz·sin` and the reading 0.5 ms later is
`dx·sin + dz·cos`. They are also picked so that their ringing stays small at the next point's readings, which
lets points sit 5 ms apart instead of 8 ms per row. Each frame is one period, exactly as long as it needs. This
took the game from 2–3 to 11 frames a second.

In general, a block of K inputs read at R instants computes an R × K matrix times a vector (`POST /blocks`). How
far that goes, at what accuracy, is in [CAPACITY.md](CAPACITY.md).

## The pair table

The twin predicts each echo pair's weight, but the plate's real weight differs by a small amount, the same every
time. Averaging can't remove it. So the engine measures the real weight of about 520 pairs once (`POST /pairtab`,
about a minute) and from then on uses those values, skipping pairs that are off or noisy. The 12 readings of a
product use the three best pairs in turn, so any leftover bias averages out. It halves the calculator's error.

## Finding the sync click

Each period's sync click is found by matching its full measured shape, not its loudest sample. On this build its
response has two lobes of nearly equal size, 3 samples apart, and taking the loudest sample made the timing jump
between them. Drift is only followed when the match is strong.

## The voice: a two-layer network

Each digit is stored as a code of about 9,500 numbers per second, on a fixed, irregular click grid.

- **Pass 1:** the code is played as clicks into the plate, played quietly and averaged three times. The ear
  disc hears the metal's version of the code. That version matches the twin's prediction at a correlation
  of about 0.9 to 0.97.
- **Between the passes:** the laptop does only per-number steps, a soft tanh and then a soft limiter.
- **Pass 2:** that signal goes back into the speaker disc, and the plate radiates it into the room.

The codes were solved offline with the twin, so that the two passes together reproduce the word in the
1.2–6 kHz band, where the plate radiates. Details and limits: [voice/NOTES.md](../voice/NOTES.md).
