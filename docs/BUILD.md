# Building the homemade sound GPU

This is the build as it actually ended up: one aluminium sheet, 24 piezo discs, three breadboards, six
74HC4066 switch chips, a Raspberry Pi Pico and a laptop. It goes from loose parts to a plate that multiplies
numbers. You build in small stages and test after each one. Most of the trouble we had came from one wire
in the wrong hole, so the tests are there to catch that early.

- Parts: [SHOPPING.md](SHOPPING.md)
- Why any of this computes: [HOW-IT-WORKS.md](HOW-IT-WORKS.md)

You need to be able to solder a wire to a pad and use a multimeter. Everything runs at 3.3 V or headphone
level, so nothing here can hurt you. Plan on a few evenings.

**Wire lengths:** there are none in this guide. Cut each wire to fit where it goes and leave a little slack.

---

## What you are building

```
   ┌──────────────── aluminium plate (30 × 30 cm, 1 mm) on 4 erasers ───────────────┐
   │  24 discs glued on. Disc 1 = speaker, disc 14 = ear, the other 22 = knobs      │
   └──────────────────────────── front edge ───────────────────────────────────────┘
        disc wire pairs (twisted), taped to the cardboard, not the plate
   [ board B: switch board ]  830 holes · 6 × 74HC4066 · mid rail      (row 1, next to the plate)
   [ board C: Pico ]          400 holes · Raspberry Pi Pico H          (row 2)
   [ board A: laptop board ]  830 holes · jack · speaker/ear parts · b-knob slots · 2×AA   (row 3, nearest you)
        │ 4-pole cable to the laptop's headset jack      │ USB to the Pico
```

Each disc does one of three jobs, and the job depends only on where its wires go:

| Job | Discs | Wired to |
|---|---|---|
| Speaker | 1 | laptop headphone **left** channel |
| Ear | 14 | laptop **mic** input |
| b-knob (follows the right channel) | 3, 10, 17, 24, 6, 22, 12 | a diode slot on board A |
| Plain knob | the other 15 | its 74HC4066 switch, flipped by the Pico |

All 24 discs get a switch. The speaker, ear and b-knob switches simply stay open.

---

## 1. Plate and discs

### 1.1 Base
Glue an eraser under each corner of the plate, about 2 cm in, and keep them away from any disc spot. Mark one
edge FRONT: that edge faces the boards and you. Lay a stiff sheet of cardboard on the table in front of the
plate. The three breadboards will lie on it later.

### 1.2 Mark the 24 spots
Measure from the plate's **front-left corner**. The first number is cm to the right, the second is cm away
from you. Being off by ±5 mm is fine. The disc numbers matter, because the software refers to discs by number.

| disc | right | away | | disc | right | away | | disc | right | away |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 (speaker) | 15.4 | 17.4 | | 9 | 19.9 | 11.6 | | 17 (b) | 22.0 | 25.5 |
| 2 | 17.5 | 25.8 | | 10 (b) | 17.6 | 6.4 | | 18 | 21.6 | 4.8 |
| 3 (b) | 23.9 | 20.8 | | 11 | 7.2 | 5.5 | | 19 | 9.4 | 25.2 |
| 4 | 6.6 | 11.7 | | 12 (b) | 8.8 | 19.2 | | 20 | 7.0 | 28.0 |
| 5 | 24.8 | 12.4 | | 13 | 13.1 | 13.3 | | 21 | 14.4 | 21.9 |
| 6 (b) | 3.4 | 22.5 | | 14 (ear) | 25.9 | 7.1 | | 22 (b) | 4.0 | 15.6 |
| 7 | 12.3 | 5.6 | | 15 | 2.9 | 9.1 | | 23 | 18.5 | 20.9 |
| 8 | 6.0 | 2.0 | | 16 | 22.2 | 16.8 | | 24 (b) | 28.0 | 23.0 |

The spots are deliberately uneven. A regular grid would make the square ring in look-alike pairs.

### 1.3 Glue
Sand each spot lightly and wipe it clean. Put the disc brass side down with a thin layer of superglue and
press for 30 s. Glue all 24, even the ones you might not wire: every disc changes how the plate rings.

### 1.4 Solder the disc leads (the fiddly part)
Each disc gets two wires of 22 AWG solid wire: one on the **silver centre** (signal) and one on the **brass
rim** (ground). Use one colour for every silver wire and another for every brass wire, and stay consistent.
(Our build used two colour pairs, and one disc ended up swapped. Label everything.)

- **Prepare.** Scrape the spot bright, add flux, and tin the wire end first.
- **Silver centre:** solder near its edge, not the middle. Keep the contact short (2–3 s). The silver layer
  is thin and heat can lift it.
- **Brass rim:** solder at the outer edge. The plate pulls heat out of the brass, so use a hot iron
  (about 350–380 °C) and still keep it short. Holding the tip on longer doesn't help; it only softens the glue.
- **After each disc**, press its edge. If it lifted, let it cool and glue it again.
- Superglue fumes sting when warm, so keep a window open.
- Bare about 4 mm at the disc end and about 7 mm at the board end.

**Strain relief matters more than the joint itself.** Solid wire is stiff, so a tug acts like a lever and
peels the silver layer off. Route every pair off the plate's front edge and tape the bundle to the
**cardboard** (not the plate: tape on the plate damps its ringing), with a slack loop between plate and
tape. Never let a wire pull on a disc.

### 1.5 Twist each pair, label it, measure it
Twist each disc's two wires loosely, about a turn every couple of cm, and leave the last few cm at the board
end untwisted so they can land in different holes. Twisting keeps each pair's loop small. That cuts mains
hum pickup and crosstalk between neighbouring pairs, which matters because the ear disc's signal is tiny.

Put a tape flag with the disc number on each pair at the board end.

Then set the multimeter to its 200 nF (or 20 nF) capacitance range and measure each pair across its two
board ends. **About 21–39 nF is normal.** A reading of 0 or open means a bad joint, so fix it now: it's
much harder once everything is plugged in.

---

## 2. Breadboards and their rails

Lay the boards on the cardboard. Board **B** (830) goes nearest the plate, board **C** (400, the Pico) in
front of it with its long side parallel to B, and board **A** (830) nearest you. Leave a finger's width or so
between rows for wires.

**Join the split rails first.** On our 830 boards each long rail is two halves with a gap in the middle (look
for a break in the printed red/blue line near columns 31–33). Nothing crosses that gap. Without a bridge the
right half of every rail is dead, and for us that meant half the chips got no power. On boards A and B, put one
short wire across the gap on each of the four rails: 8 wires.

**Rails by position, not by the printed +/−.** "Far" means the plate side of a board, "near" means your side.

| Board | far outer | far inner | near inner | near outer |
|---|---|---|---|---|
| B (switch board) | mid 1.65 V | ground (disc brass wires land here) | 3.3 V | mid 1.65 V |
| A (laptop board) | ground | +3 V (from 2×AA) | ground | **b** (right channel) |

---

## 3. Power and the mid rail

1. **Mid rail on board B.** Use two 2.2 kΩ resistors: one from 3.3 V to mid, one from mid to ground. Add a 100 µF
   from mid to ground (long leg / + on mid, stripe on ground) and two 100 nF from mid to ground. Run a wire
   joining the two mid rails (far outer and near outer), e.g. across the empty right end.
2. **Pico into board C,** face up, USB end to the left, straddling the centre gap. Press on the header
   strips, never on the chip. Put a 100 nF across pin 36 (3V3 OUT) and pin 38 (GND).
3. **Power wires.** Run Pico pin 36 → board B's 3.3 V rail, Pico pin 38 → board A's ground rail, board A's ground →
   board B's ground rail (far inner), and board A's two ground rails to each other. Pico pin 40 (VBUS)
   connects to **nothing**.

**Checkpoint: power** (black probe on board B's ground rail)
- USB **unplugged**, continuity mode: the 3.3 V rail does *not* beep to ground. Pin 36 beeps to the 3.3 V rail,
  pin 38 beeps to ground, and pin 40 beeps to nothing.
- USB **plugged in**: 3.3 V rail = 3.3 V, both mid rails = 1.65 V, ground = 0 V. If mid is off, recheck the
  two 2.2 kΩ.
- Also measure board A's ground against board B's ground: it should read **0.00 V**. Ours read 0.4–0.6 V because
  the A→B ground wire sat in the wrong rail. That one fault pushed the whole mid rail up to about 2 V and the
  chips were "grounded" only through their control pins. Fix it before going on.

---

## 4. Flash the Pico

1. Get the MicroPython UF2 for the **Raspberry Pi Pico** (RP2040) from micropython.org.
2. Hold the white BOOTSEL button, plug in USB, and release. A drive called `RPI-RP2` appears. Copy the UF2
   onto it. The Pico reboots into MicroPython.
3. Find its COM port (Device Manager → Ports) and set `PORT = 'COM5'` in `engine/pico.py` to match.
4. Install the Python bits once: `pip install -r requirements.txt`.
5. Copy the firmware and restart:
   ```
   python engine/pico.py put firmware/main.py main.py
   python engine/pico.py reset
   ```
   The reset should print `plate-fw 1 ready`.

Or use Thonny: open `firmware/main.py`, *Save as… → Raspberry Pi Pico → main.py*. Then **close Thonny**,
because it holds the COM port and the engine can't open it.

The firmware holds all 24 switches **open** at power-up. You can flip them by hand:
```
python engine/pico.py exec "s(3,1)"     # close the switch on GP3 (disc 8)
python engine/pico.py exec "s(3,0)"     # open it again
python engine/pico.py exec "alloff()"   # open all
python engine/pico.py exec "sync()"     # count clicks on GP26 for 4 s (used later)
```

---

## 5. The laptop board (board A)

### 5.1 The jack
The TRRS breakout plugs straight into board A by its 4-pin header (printed TIP, RING1, RING2, SLEEVE). The
cable goes into the laptop's **4-pole headset jack**. That jack uses the common CTIA wiring, and so does
this build:

| Breakout pin | Laptop side | Goes to |
|---|---|---|
| TIP | left channel out | the speaker line (signal **a**, the clicks) |
| RING1 | right channel out | the b line |
| RING2 | ground | board A's ground rail |
| SLEEVE | mic in | the ear line |

**Check it on your laptop.** Plug the cable in with nothing else connected and measure SLEEVE against ground.
You should see the laptop's mic bias, about **1.8–2.9 V**. If the bias shows on RING2 instead, your jack is
wired the older OMTP way, so swap the RING2 and SLEEVE wires. Windows may ask what you plugged in; choose
headset (or anything with a mic) so the mic pin is used.

### 5.2 Speaker, ear and b lines
- **Speaker:** TIP → two 390 Ω resistors in parallel (about 195 Ω; anything around 100–200 Ω works, it only
  keeps the headphone amp comfortable driving a 30 nF disc) → 100 µF (+ leg toward the disc side) → a
  "speaker" column. Disc 1's job wire lands there later.
- **Ear:** SLEEVE → 100 µF (+ leg toward the **mic** side, which sits at the bias voltage) → an "ear"
  column. Disc 14's job wire lands there later.
- **b:** RING1 → 100 µF (+ toward the b side) → board A's near outer rail (the b rail). Remember the split
  rail: if the feed lands on one half and the b-knob slots sit on the other, the rail bridge is part of the
  path.

### 5.3 Sync tap (lets the Pico hear each click)
From the speaker node (between the 390 Ω pair and the speaker 100 µF) run a wire to a 100 µF (+ toward the
Pico side). Its other side is a node with a 10 kΩ to the mid rail, then another 10 kΩ in series to **GP26**
(Pico pin 31). That node idles at about 1.65 V, and clicks swing it within the Pico's 0–3.3 V. It takes a few
seconds to settle after power-up.

---

## 6. The switch chips (board B)

### 6.1 Chips and their power
Use **74HC4066** only (not CD4066, HEF4066 or 74HCT4066, which lose much of the knob control at 3.3 V). Six
chips straddle board B's centre gap, three at each end (first columns 1, 9, 17 and 41, 49, 57). The middle
stays free for the Pico's wires. Turn every chip **notch to the right**. New chips' legs splay out, so roll
each row of legs gently on the table first. Bent legs were our most common fault.

Per chip: pin 14 → 3.3 V rail, pin 7 → ground rail, and a 100 nF from pin 14 to pin 7, lying flat over the chip.

### 6.2 Each switch
A 74HC4066 has four switches. For each one:

| | switch 1 | switch 2 | switch 3 | switch 4 | connect to |
|---|---|---|---|---|---|
| **Y** | pin 1 | pin 4 | pin 8 | pin 11 | the disc's **silver** wire |
| **Z** | pin 2 | pin 3 | pin 9 | pin 10 | the **mid rail** (short wire) |
| **E** | pin 13 | pin 5 | pin 6 | pin 12 | the Pico GPIO (control) |

Plus a **1 MΩ from Y to Z** for every switch, so an open disc never floats. The disc's **brass** wire goes into
board B's ground rail right beside its switch.

Closing a switch (E high) shorts the disc to the mid rail and makes that spot of the plate a little
softer. Opening it lets the disc push back, which makes the spot stiffer. That's a knob.

### 6.3 Which disc goes where
Discs are assigned left to right in the order they sit on the plate, so their wires don't cross. "Switch" is
numbered 1–24 across the chips (U1 = switches 1–4, U2 = 5–8, and so on). This is the table in
`engine/plate_engine.py` (`SW`) and in the firmware's pin list.

| Disc | Job | Switch | Chip | Y / Z / E pins | GPIO | Pico pin |
|---|---|---|---|---|---|---|
| 1 | **speaker** (stays open) | 15 | U4 | 8 / 9 / 6 | GP21 | 27 |
| 2 | knob | 14 | U4 | 4 / 3 / 5 | GP10 | 14 |
| 3 | b-knob (stays open) | 23 | U6 | 8 / 9 / 6 | GP17 | 22 |
| 4 | knob | 7 | U2 | 8 / 9 / 6 | GP4 | 6 |
| 5 | knob | 22 | U6 | 4 / 3 / 5 | GP14 | 19 |
| 6 | b-knob (stays open) | 2 | U1 | 4 / 3 / 5 | GP1 | 2 |
| 7 | knob | 10 | U3 | 4 / 3 / 5 | GP8 | 11 |
| 8 | knob | 1 | U1 | 1 / 2 / 13 | GP3 | 5 |
| 9 | knob | 19 | U5 | 8 / 9 / 6 | GP19 | 25 |
| 10 | b-knob (stays open) | 16 | U4 | 11 / 10 / 12 | GP20 | 26 |
| 11 | knob | 8 | U2 | 11 / 10 / 12 | GP6 | 9 |
| 12 | b-knob (stays open) | 5 | U2 | 1 / 2 / 13 | GP27 | 32 |
| 13 | knob | 12 | U3 | 11 / 10 / 12 | GP9 | 12 |
| 14 | **ear** (stays open) | 24 | U6 | 11 / 10 / 12 | GP16 | 21 |
| 15 | knob | 3 | U1 | 8 / 9 / 6 | GP0 | 1 |
| 16 | knob | 17 | U5 | 1 / 2 / 13 | GP13 | 17 |
| 17 | b-knob (stays open) | 20 | U5 | 11 / 10 / 12 | GP18 | 24 |
| 18 | knob | 18 | U5 | 4 / 3 / 5 | GP12 | 16 |
| 19 | knob | 11 | U3 | 8 / 9 / 6 | GP7 | 10 |
| 20 | knob | 6 | U2 | 4 / 3 / 5 | GP5 | 7 |
| 21 | knob | 9 | U3 | 1 / 2 / 13 | GP22 | 29 |
| 22 | b-knob (stays open) | 4 | U1 | 11 / 10 / 12 | GP2 | 4 |
| 23 | knob | 13 | U4 | 1 / 2 / 13 | GP11 | 15 |
| 24 | b-knob (stays open) | 21 | U6 | 1 / 2 / 13 | GP15 | 20 |

GP26 is the sync input and GP28 is spare. The firmware also sets GP23 high internally (it puts the Pico's
regulator in its low-ripple mode), so no wire goes there.

### 6.4 Control wires
Run one wire from each GPIO pin's strip on board C to its switch's E pin on board B, laid flat along the gap
between the two boards. The 12 GPIOs nearest the Pico's USB end feed U1–U3 and the other 12 feed U4–U6, so
none need to cross. Lay them over the power and sync wires, not under.

**Checkpoint: chips** (USB in, jack not yet)
- Every chip: pin 14 = 3.3 V, pin 7 = 0 V. Mid rails still 1.65 V. After a minute no chip feels warm.
- **Every control wire:** `python engine/pico.py exec "s(G,1)"` with G from the table, then measure that
  switch's E pin: **3.3 V**. Then `s(G,0)` → **0 V**. Doing all 24 takes ten minutes and catches the classic
  mistake: a wire one column off. Ours (GP14) landed in disc 5's strip, so that switch had no control and
  the Pico drove disc 5 directly. A loose wire end also showed up as a pin that was slow to change.

---

## 7. Set up the laptop audio (Windows)

The engine finds both devices by name in `engine/devs.py`:

- **Output:** `Headphones (Realtek…)` through the **MME** host API. Only the **left** channel drives the
  speaker disc. The right channel is b.
- **Input:** `Mic in at front panel` through **WDM-KS**. That gives the raw mic pin with no Windows audio
  processing in between. WDM-KS takes the device for itself, so close anything else using the mic
  (calls, browser tabs, recorders).
- In *Sound settings → More sound settings → Recording →* the mic → *Properties*: **turn off all sound
  enhancements**. Effects like noise suppression would rewrite the echoes the plate computes.
- If your laptop names its devices differently, list them with `python -m sounddevice` and change the two
  names in `devs.py`.

**Order of plugging, every session:** Pico USB first, then the jack. Unpowered switch chips clip the speaker
line slightly.

---

## 8. First sound: speaker and ear only

Before plugging in all 24 discs, do just the two that matter:

1. Disc 1: silver wire → its switch's Y strip (U4 pin 8), brass wire → the ground rail beside it. Run a
   **job wire** from that same Y strip to the speaker column on board A.
2. Disc 14: silver → U6 pin 11's strip, brass → ground rail. Run a job wire from that strip to the ear column.
3. Meter check (black probe on ground): disc 1 and disc 14 strips ≈ 1.65 V, the jack's MIC column 1.8–2.9 V,
   ear column ≈ 1.6 V.

**Test 1, no code:** open the mic's level meter in Windows' Recording tab and tap the plate gently right
next to disc 14. The meter should jump. If nothing happens, the ear path is open somewhere between disc 14
and the jack.

**Test 2, the real one:** start the engine (section 11) and ask it for the plate's echo fingerprint:
```
python -c "import json, urllib.request as r; print(r.urlopen('http://127.0.0.1:8795/cmd', json.dumps(dict(op='twin')).encode()).read())"
```
You'll hear the plate tick for about 6 s. The result is saved in `engine/runs/<time>_twin.json`. Look for
`"ear_ok": true` and a large `snr`. On our plate the echo peak was about 550× the random noise and rang for
about 10 ms. If you only get a sharp spike at t = 0 and no ringing after it, the ear is hearing electrical
leakage between the jack wires and disc 1 isn't actually being shaken. Check disc 1's silver wire is in
the *same* strip as the speaker job wire, and that its joint holds.

`web/live.html` (section 11) shows the same thing as a picture.

---

## 9. The other 22 discs

Plug each remaining pair in: silver → its switch's Y strip (table in 6.3), brass → the ground rail beside it.
Then tape the bundle to the cardboard with its slack loop. Do one chip at a time and check the flags.

**Checkpoint: switches really switch.** Closing the ear's own switch shorts the ear, so with the twin or the tap
test running, `python engine/pico.py exec "s(16,1)"` should drop the ear signal a lot (ours dropped 18–28 dB).
`s(16,0)` brings it back. That proves the chips switch audio, not just logic.

**Be honest about plain knobs.** One plain knob on its own is very weak: on our plate a single knob's effect
sat at the run-to-run noise floor. All 22 together moved the early echoes by about 9%. So don't expect to
see one knob in isolation. The b-knobs in the next section are the strong ones.

**Checkpoint: sync.** With clicks playing (e.g. during a twin), `python engine/pico.py exec "sync()"` prints
the number of clicks seen in 4 s, the resting level, and the peak. It should count every click.

---

## 10. The b-knobs (discs 3, 10, 17, 24, 6, 22, 12)

These seven discs are driven by a second signal, b, from the laptop's right channel. Their Pico switches stay
open from now on (the engine never closes them outside labelled tests).

**One slot per b-knob on board A**, each in its own column:
- 47 kΩ from the +3 V rail to the slot,
- a 1N4148 diode from the slot to ground (**band toward ground**),
- a 47 kΩ from the slot to the b rail (we put it across the gap with a short bridge wire),
- a **job wire** from the disc's Y strip on board B to the slot.

**Battery:** 2×AA holder, red → board A's +3 V rail (far inner), black → its ground rail (far outer).
Leave the cells out while building. (Our measurements ran on a single cell with the empty slot bridged.
The diodes set the slot voltage either way.)

How it works: the battery sends a small current through each diode, and b wiggles that current. A diode's
resistance follows its current, so b squeezes each disc's grip on the plate. The plate's weights then ride on b,
and the output contains **a × b**.

**Checkpoint: b**
- Cells in: each slot ≈ **0.5–0.6 V**.
- Closing a b-disc's switch drags the mid rail down (the diode is now pulling on it). That's a quick test
  that the job wire landed. Open it again afterwards.
- In `web/live.html`, run a × b: with b playing, new tones appear at a ± b (e.g. 3000 ± 200 Hz). Pull one
  diode and that disc's share goes away. On our plate the product grew in a straight line with both a and b, and
  at 6 kHz it sat 47 dB above the controls (a alone, b alone, b-discs shorted).
- If b does nothing at all, check the b rail's bridge across the split. Without it, b never reaches the slots.

---

## 11. Run it

From the repo root:
```
python engine/plate_engine.py
```
It opens the Pico, opens all switches, opens the two audio streams and prints
`plate engine on http://127.0.0.1:8795  (plain knobs [...], b-knobs [3, 10, 17, 24, 6, 22, 12])`.
A line like `room mic: none (...)` is fine; that's an optional extra microphone.

In a second terminal, serve the pages:
```
cd web
python -m http.server 8000
```
Open `http://localhost:8000/multiply.html` (two numbers multiplied in the metal). The other pages in `web/`
work the same way: `live.html` (echo fingerprint, y = H·x, knobs, a × b), `voice.html` (the plate says
digits) and `render.html` (a small Doom-style arena whose camera maths runs through the plate). Each page
says whether it's **live** or replaying a recording. "Recorded" means it can't reach the engine.

### What calibration does
The engine calibrates **once**, when the first job arrives:

1. **The twin.** About 6 s of clicks, averaged: the plate's impulse response. Its echo taps become the
   weights the engine picks from.
2. **Ear latency.** One lone click; the engine finds when it arrives at the ear (about 254 ms on our MME
   setup). The click must stand well clear of the background, or the engine stops with
   `sync click not heard: check the ear`.
3. **One gain.** 30 sums with known answers set a single scale factor for the session.

After that it only follows small timing drift. A sync click opens every 94 ms period, so the engine can see a
sound-card hiccup. Nothing else gets re-fitted while it runs, with one exception: if the twin is more than 15
minutes old when a new job starts, the engine measures it again and redoes steps 2 and 3. So keep the setup still during a session: don't
change the volume, move the plate or tap it. If you do, restart the engine to recalibrate. (Our lab runs used
the headphone volume at 100%. Use 30% for first tests.)

**How you know it heard the click:** no error in the engine window, the page says live, and answers come
back. `ear input stalled` means the mic stream isn't delivering, usually because another app holds the
device or the name in `devs.py` doesn't match.

What to expect (our measurements): noise about 0.018 of full scale per single-shot sum, a median frame error
of about 5–6% in the render demo, and no measurable drift over several minutes.

---

## 12. Troubleshooting with a multimeter

Black probe on ground for voltages. Unplug USB for continuity checks.

| Symptom | Likely cause | Check |
|---|---|---|
| Half the chips dead, mid rail broken | split rails not bridged | each rail beeps end to end |
| Mid rail ≈ 2 V instead of 1.65 V, sync pin high | board B ground not joined to Pico ground | board A ground → board B ground = 0.00 V, not 0.4–0.6 V |
| One switch does nothing / a disc reacts when its neighbour flips | control wire one column off | `s(G,1)` → that E pin 3.3 V |
| One switch slow to respond | loose wire end | push it in, re-test |
| Ear deaf, taps near disc 14 don't show | ear path open; jack not fully in | MIC column 1.8–2.9 V, ear column ≈ 1.6 V, disc 14 strip ≈ 1.6 V |
| Only an instant spike, no ringing | speaker disc not driven | disc 1 silver wire in the speaker job wire's strip; joint solid |
| A disc reads 0 nF or open | broken joint | re-solder, re-measure 21–39 nF |
| b does nothing | b rail split, or a missing slot part | b rail bridge in; slot ≈ 0.5–0.6 V with cells in |
| Hum or fuzz on every reading | mains pickup, table shake | pairs twisted and taped down; plate on its erasers; no fan switching on and off mid-session |

When something is off, walk the chain hole by hole. Each link must share a 5-hole strip with the next one,
and one leg a column off breaks the whole chain.

---

## Safety and care

- The iron tip runs at about 350 °C, so use a stand. Keep a window open for superglue fumes.
- Don't tap the discs themselves hard while the Pico is powered. A sharp tap makes a piezo disc put out
  several volts, straight into a switch pin. Gentle taps on the plate *next to* a disc are fine.
- Polarised 100 µF capacitors: the stripe is −. Put one in backwards and it can bulge or pop.
