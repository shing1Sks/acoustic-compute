# Shopping list

Everything the homemade sound GPU uses, merged into one list. Quantities are what we bought; the note says what
each part is for. Step-by-step use is in [BUILD.md](BUILD.md).

## The build

| | Part | Qty | What it's for |
|---|---|---|---|
| <img src="shop/aluminium-1mm.jpg" width="80"> | Aluminium sheet, 300 × 300 × 1 mm | 1 | The medium: the plate that does the multiply-adds |
| <img src="shop/piezo-disc.jpg" width="80"> | Piezo disc, 35 mm, without leads | 24 | All 24 go on the plate (speaker, ear and knobs are the same part) |
| <img src="shop/trrs-breakout.jpg" width="80"> | TRRS 3.5 mm jack breakout (4-pin header: TIP, RING1, RING2, SLEEVE) | 2 | One used, one spare. Plugs straight into the laptop board |
| | 4-pole (TRRS) 3.5 mm male-to-male cable, 1 m | 1 | Laptop headset jack ↔ breakout. Must be 4-pole: the 4th contact carries the mic line |
| | Raspberry Pi Pico H (headers already soldered) | 1 | Flips the knob switches |
| | USB-A to micro-USB **data** cable | 1 | Pico ↔ laptop |
| <img src="shop/breadboard-830.jpg" width="80"> | 830-point solderless breadboard | 2 | Board A (laptop board) and board B (switch board). Ours had split rails; see BUILD.md |
| <img src="shop/breadboard-half.jpg" width="80"> | 400-point half breadboard | 1 | Board C, holds the Pico |
| | 74HC4066 quad analog switch, DIP-14 | 8 | 6 used + 2 spare. Must say **74HC4066**: CD4066 / HEF4066 / 74HCT4066 lose much of the knob control at 3.3 V |
| | 100 nF ceramic capacitor (marked "104") | 15 | 9 used: one per chip, one at the Pico, two on the mid rail |
| <img src="shop/capacitor-100uf.jpg" width="80"> | 100 µF electrolytic capacitor, 16–25 V | 8 | 5 used (speaker, ear, b, mid rail, sync) + 3 spare |
| | 1 MΩ resistor | 30 | One bleed per switch (24) |
| | 2.2 kΩ resistor | 10 | 2 make the 1.65 V mid rail |
| <img src="shop/resistor-47k.jpg" width="80"> | 47 kΩ resistor | 40 | Two per b-knob (7 b-knobs = 14), plus spares |
| <img src="shop/diode-1n4148.jpg" width="80"> | 1N4148 diode | 20 | One per b-knob (7 used) |
| | Assorted resistor kit | 1 | Only 2 × 390 Ω (speaker line) and 2 × 10 kΩ (sync tap) are used; buy those singly if you prefer |
| <img src="shop/battery-holder-2aa.jpg" width="80"> | 2 × AA battery holder | 1 | Bias for the b-knobs |
| | AA cells | 2 | For the holder |
| | 22 AWG **solid** hook-up wire | ~40 m | Disc pairs, Pico control wires, power, job wires. We bought green 10 m, black 10 m, white 8 m, blue 8 m, yellow 3 m, red 3 m; any colours work if you stay consistent |
| | Solid hook-up wire, 5 colours × 1 m | 1 set | Spare |
| | Superglue (thin) | 2 | Discs to the plate |
| | 4 erasers, sandpaper, stiff cardboard sheet ~32 × 32 cm | 1 set | Plate feet, glue grip, the base the boards lie on |

## Optional

| | Part | Qty | What it's for |
|---|---|---|---|
| <img src="shop/jumper-wires.jpg" width="80"> | Male-to-male jumper wires, 40 pcs | 4 packs | Spares and quick tests; the solid wire does every real connection |
| | U-shape breadboard jumper kit, 140 pcs | 1 | Short hops (mid-rail and power) if you prefer them to cut wire |
| <img src="shop/alligator-clip.jpg" width="80"> | Crocodile clips, 50 mm | 4 | Quick tests |

## Tools

| | Tool | What it's for |
|---|---|---|
| <img src="shop/soldering-iron.jpg" width="80"> | Soldering iron (~25 W) with a stand | Disc leads: 48 joints on the plate |
| <img src="shop/solder-wire.jpg" width="80"> | Solder wire, plus flux | Flux makes the brass and silver pads take solder quickly |
| | Wire stripper | About 150 ends to strip |
| | Multimeter with continuity, DC volts and a 200 nF capacitance range | Every checkpoint in BUILD.md; 21–39 nF per disc |

## Not needed for the final build (we tried them)

| Part | Why it's out |
|---|---|
| Mini toggle switches (2 packs of 5) | A hand-switched first version of the knobs. The Pico + 74HC4066 switches replaced them |
| 4.7 kΩ resistors for the b-knobs | The plan called for them; every b-knob slot ended up with 47 kΩ |
