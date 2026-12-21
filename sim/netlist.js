/* The plate build, hole by hole: the single source of truth for the 3D, the wiring list, the checker and the
 * ngspice run. buildNetlist(roles, stage) -> { parts, wires, notes, ... }.
 *
 * roles: 24 strings, 'speaker' | 'ear' | 'on' | 'off' | 'b'   (exactly one speaker, at most one ear)
 * stage: 'dayone' (hand toggles, no Pico) | 'full' (Pico + 6 x 74HC4066 switch every knob)
 *
 * v3 (13 Dec, "comfortable"): nothing sits over the plate any more. The plate lies at the back on its erasers; the
 * boards lie flat on a sheet of cardboard in front of it, in three rows with room between them, and every wire is
 * solid-core 22 AWG cut to length and laid flat (jumpers still fit any hole if you prefer them):
 *   row 1 (next to the plate) = board B, the switch board: every disc's two wires come straight off the plate into it
 *   row 2 = board C, the Pico, lying parallel to board B beside it (as built, 19 Dec), USB end to the left: its 12
 *           leftmost control pins feed U1-U3, the 12 rightmost U4-U6, along the gap between B and C, nested so no two
 *           wires cross (the pins on the far side from board B send their wires straight over the Pico)
 *   row 3 (nearest you) = board A, the laptop board: jack, speaker, ear, knobs that follow b, battery
 * Day one (before the second order): board A sits in row 1 and the discs plug into it.
 *
 * Holes use REAL breadboard lettering: hold the board with the column numbers running left to right; rows a-e are
 * then the NEAR half (toward you) and f-j the FAR half. '<board>:<row><col>' with col 1-63 (830) or 1-30 (400);
 * rails '<board>:<rail><n>': TO/TI = far outer / far inner (beyond row j), BI/BO = near inner / near outer (beyond
 * row a), n = 1..50 (830) / 1..25 (400). A breadboard joins a-e of one column, f-j of one column, every hole of one rail.
 * (Board A's code below is written in 'design' letters, a-e = far half, mirrored to real letters by H(). Board B and C
 * are written in real letters directly with X().)
 *
 * Board A (830, laptop board): TO = GND, TI = +3 V (2 x AA), BI = GND, BO = b (matches the user's printed stripes,
 *   - + - + north to south: ground on the '-' rails, +3 V and b on the '+' rails).
 * Board B (830, switch board): TO = MID, TI = GND (the disc ground wires land here), BI = 3V3, BO = MID (matches the
 *   user's printed stripes, + - + - north to south: ground on a '-' rail, 3.3 V on a '+' rail).
 *   6 x 74HC4066 straddling the gap, NOTCH TO THE RIGHT (pin 1 = far-right corner), first columns 1, 9, 17 | 41, 49, 57
 *   (as built, 19 Dec: three at each end). The gap at columns 24-40 sits right above the Pico: the sync tap lives there;
 *   the mid-rail parts sit on the rails around columns 19-27 (put in before the chips were moved, so they stay).
 * Board C (400): the Pico H face up, USB end at column 5; pins 1-20 in real row c (facing board A), 21-40 in real row h
 * (facing board B).
 */
(function (root) {
  // ---- the plate: 24 discs at uneven spots (same seeded layout as plate.html / free-roles.html), cm from the centre;
  // +y = toward the boards (the front edge of the plate)
  const DISC_CM = (() => {
    const N = 96; let seed = 20261211; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const pos = [];
    while (pos.length < 24) { const x = 8 + rnd() * (N - 16), y = 8 + rnd() * (N - 16); if (pos.every(d => Math.hypot(d.x - x, d.y - y) > 13.5)) pos.push({ x, y }); }
    const cm = pos.map(p => ({ x: (p.x / N - 0.5) * 30, y: (p.y / N - 0.5) * 30 }));
    // as built (19 Dec): the erasers are glued at the corners, so discs 8, 20 and 24 moved off the corners, to
    // (cm from the front-left corner: right, away) 8 = (6, 2), 20 = (7, 28), 24 = (28, 23). Same numbers in plate.html.
    for (const [i, r, a] of [[7, 6, 2], [19, 7, 28], [23, 28, 23]]) cm[i] = { x: r - 15, y: 15 - a };
    return cm;
  })();
  // ---- the disc wires as soldered (20 Dec photo): two kinds of pair, 12 each. 'yb' = blue on the silver centre,
  // yellow on the brass rim; 'rg' = green on the silver, red on the brass. Disc 21 is the one done the other way round
  // (yellow on its silver, blue on its brass), so its yellow goes to the switch and its blue to ground.
  const YB = [1, 3, 5, 6, 8, 9, 13, 14, 17, 19, 21, 24];
  const DISC_WIRE = DISC_CM.map((_, i) => {
    const n = i + 1;
    if (n === 21) return { silver: 'yellow', brass: 'blue', flipped: true };
    return YB.includes(n) ? { silver: 'blue', brass: 'yellow' } : { silver: 'green', brass: 'red' };
  });
  const rankX = (() => { const o = DISC_CM.map((d, i) => i).sort((a, b) => DISC_CM[a].x - DISC_CM[b].x); const r = []; o.forEach((i, k) => { r[i] = k; }); return r; })();

  // ---- day one: disc i -> column on board A, left to right in the order the discs sit (so no two disc wires cross)
  const COLS = DISC_CM.map((_, i) => 4 + 2 * rankX[i]);
  const BRASS = DISC_CM.map(() => 'TO');              // every ground wire on the plate-side ground rail
  const DISC_COL = i => COLS[i];
  const SLOT_COLS = [4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30];   // board A columns for knobs that follow b

  // ---- board B: chips, notch right
  const CHIP_C0 = [1, 9, 17, 41, 49, 57];   // as built (19 Dec): three chips at each end, touching
  const CHIP_COL = n => CHIP_C0[n];
  // board B's four rails, chosen so the user's printed stripes mean what they say (19 Dec): north to south their board
  // prints + - + -, so ground goes on the far INNER rail (printed -), 3.3 V on the near INNER rail (printed +), and the
  // 1.65 V mid rail on both outer rails (printed + and -: it is neither)
  const BR = { GND: 'TI', MIDF: 'TO', MIDN: 'BO', V33: 'BI' };
  // 74HC4066 (NXP / TI pinout): switch s: [Y pin, Z pin, E pin]
  const SW_PINS = [[1, 2, 13], [4, 3, 5], [8, 9, 6], [11, 10, 12]];
  // notch right: pins 1-7 along the FAR half (row f) right -> left, pins 8-14 along the NEAR half (row e) left -> right
  const chipPinHole = (n, p) => p <= 7 ? { row: 'f', col: CHIP_C0[n] + 7 - p } : { row: 'e', col: CHIP_C0[n] + p - 8 };
  const sideOf = h => h.row === 'f' ? 'far' : 'near';
  const ROWD = { far: 'fghij', near: 'edcba' };       // depth 0 = the pin's row, 4 = the outermost hole
  const rowAt = (side, d) => ROWD[side][d];

  // ---- board C: the Pico (real letters)
  const GP_PIN = { 0: 1, 1: 2, 2: 4, 3: 5, 4: 6, 5: 7, 6: 9, 7: 10, 8: 11, 9: 12, 10: 14, 11: 15, 12: 16, 13: 17, 14: 19, 15: 20,
    16: 21, 17: 22, 18: 24, 19: 25, 20: 26, 21: 27, 22: 29, 26: 31, 27: 32, 28: 34 };
  const PICO_COL0 = 5;                                // Pico pin 1 is in column 6
  const picoPinHole = p => p <= 20 ? { row: 'c', col: PICO_COL0 + p } : { row: 'h', col: PICO_COL0 + 41 - p };
  const picoFreeHole = (p, k = 0) => ({ row: p <= 20 ? ['a', 'b'][k] : ['j', 'i'][k], col: picoPinHole(p).col });   // k = 0 outermost

  // ---- which GPIO drives which switch. As built (19 Dec): board C lies PARALLEL to board B, beside it, its column 1
  // (the Pico's USB end) to the left. The Pico's pins 21-40 face board B; pins 1-20 face board A, so their wires go
  // straight over the Pico. Either way every control wire reaches the gap between B and C at its pin's column, turns
  // along the gap and runs to its switch: the 12 leftmost pins feed U1-U3, the 12 rightmost U4-U6. In each half the
  // pin nearest the middle takes the lane nearest board B and the switch nearest the middle, so no two wires cross.
  const ecol = k => chipPinHole(k >> 2, SW_PINS[k & 3][2]).col;
  const SW_GP = [...Array(23).keys(), 27];             // GP26 = sync in, GP28 spare
  const gpSide = g => GP_PIN[g] <= 20 ? 'A' : 'B';     // which board the pin faces
  const gpCol = g => picoPinHole(GP_PIN[g]).col;
  const GP_GROUP = {};
  SW_GP.slice().sort((a, b) => gpCol(a) - gpCol(b)).forEach((g, j) => { GP_GROUP[g] = j < 12 ? 'L' : 'R'; });
  // where the wire meets the gap, in board-C columns: a wire coming over the Pico runs half a column beside the pin
  // row's own wires, toward the way it turns
  const gpX = g => gpCol(g) + (gpSide(g) === 'A' ? (GP_GROUP[g] === 'L' ? -0.4 : 0.4) : 0);
  const GP_TABLE = [], GP_LANE = {};
  const Lg = SW_GP.filter(g => GP_GROUP[g] === 'L').sort((a, b) => gpX(b) - gpX(a));   // middle first
  const Rg = SW_GP.filter(g => GP_GROUP[g] === 'R').sort((a, b) => gpX(a) - gpX(b));
  Lg.forEach((g, j) => { GP_LANE[g] = j; }); Rg.forEach((g, j) => { GP_LANE[g] = j; });
  [...Array(12).keys()].sort((a, b) => ecol(b) - ecol(a)).forEach((k, j) => { GP_TABLE[k] = Lg[j]; });
  [...Array(12).keys()].map(j => j + 12).sort((a, b) => ecol(a) - ecol(b)).forEach((k, j) => { GP_TABLE[k] = Rg[j]; });
  const GP_SW = k => GP_TABLE[k];

  // ---- full build: disc i -> its own switch HOME[i], left to right in the order the discs sit (wires never cross)
  const ycol = k => chipPinHole(k >> 2, SW_PINS[k & 3][0]);
  const HOME = (() => {
    const sw = [...Array(24).keys()].sort((a, b) => (ycol(a).col - ycol(b).col) || (sideOf(ycol(a)) === 'far' ? -1 : 1));
    return DISC_CM.map((_, i) => sw[rankX[i]]);
  })();

  // ---- rails: the hole nearest a column (830: 50 holes in 10 groups of 5 under columns ~3..61)
  const railNear = (col, board) => {
    const n = board === 'C' ? 25 : 50, span = board === 'C' ? 30 : 63;
    return Math.max(1, Math.min(n, Math.round((col - 2) / (span - 3) * (n - 1)) + 1));
  };
  const MIR = { a: 'j', b: 'i', c: 'h', d: 'g', e: 'f', f: 'e', g: 'd', h: 'c', i: 'b', j: 'a' };
  const H = (b, row, col) => `${b}:${MIR[row]}${col}`;     // board A: design letters in, real letters out
  const X = (b, row, col) => `${b}:${row}${col}`;          // real letters

  function buildNetlist(roles, stage = 'full') {
    const parts = [], wires = [], notes = [];
    const used = new Map();                          // hole -> owner (one leg per hole)
    const take = (hole, owner) => { if (used.has(hole)) notes.push(`HOLE CLASH ${hole}: ${used.get(hole)} vs ${owner}`); used.set(hole, owner); return hole; };
    const part = (p) => { (p.pins || []).forEach(x => x.hole && take(x.hole, p.id + '.' + x.name)); parts.push(p); return p; };
    const wire = (w) => { take(w.from, w.id); take(w.to, w.id); wires.push(w); return w; };
    const railHole = (b, rail, col) => {             // nearest free hole on a rail
      const n = b === 'C' ? 25 : 50; let k = railNear(col, b);
      for (let d = 0; d < n; d++) for (const s of [k + d, k - d]) if (s >= 1 && s <= n && !used.has(`${b}:${rail}${s}`)) return `${b}:${rail}${s}`;
      notes.push(`RAIL FULL ${b}:${rail}`); return `${b}:${rail}1`;
    };
    // SPLIT RAILS (found 20 Dec with the Pico): each long rail on the user's 830 boards is two halves, holes 1-25 and
    // 26-50, with a gap in the printed line between them. One short wire per rail joins them, in the same rail row,
    // from the free hole nearest the gap on the left to the one nearest it on the right. Added last, so no hole that
    // is already built moves.
    const RAIL_COLOR = { A: { TO: 'black', TI: 'red', BI: 'black', BO: 'blue' }, B: { TO: 'orange', TI: 'black', BI: 'red', BO: 'orange' } };
    const bridgeRails = boards => boards.forEach(b => ['TO', 'TI', 'BI', 'BO'].forEach(r => {
      const free = n => !used.has(`${b}:${r}${n}`);
      let L = 25; while (L > 1 && !free(L)) L--; let R = 26; while (R < 50 && !free(R)) R++;
      wire({ id: `split${b}${r}`, kind: 'wire', from: `${b}:${r}${L}`, to: `${b}:${r}${R}`, color: RAIL_COLOR[b][r], note: 'joins the two halves of this rail across the gap in the middle' });
    }));
    const spk = roles.indexOf('speaker'), ear = roles.indexOf('ear');
    const knobs = roles.map((r, i) => (r === 'on' || r === 'off' || r === 'b') ? i : -1).filter(i => i >= 0);

    if (stage === 'dayone') {
      // ---------------- the 24 discs: silver -> its column (far half, facing the plate), black -> the plate-side ground rail
      roles.forEach((r, i) => {
        const c = DISC_COL(i);
        part({ id: `disc${i + 1}`, kind: 'disc', role: r, index: i, pins: [] });
        wire({ id: `lead${i + 1}s`, kind: 'lead', disc: i, pad: 'silver', from: `plate:disc${i + 1}.silver`, to: H('A', 'e', c), color: DISC_WIRE[i].silver });
        wire({ id: `lead${i + 1}b`, kind: 'lead', disc: i, pad: 'brass', from: `plate:disc${i + 1}.brass`, to: railHole('A', BRASS[i], c), color: DISC_WIRE[i].brass });
      });
      // ---------------- jack breakout (7Semi TRRS): 4 soldered wires into board A; FEDUS 4-pole cable to the laptop
      part({ id: 'jack', kind: 'trrs', pins: [] });
      wire({ id: 'jackTIP', kind: 'lead', from: 'jack:TIP', to: H('A', 'a', 51), color: 'blue', note: 'tip = left channel = a (clicks)' });
      part({ id: 'Rspk', kind: 'res', value: '100', pins: [{ name: '1', hole: H('A', 'c', 51) }, { name: '2', hole: H('A', 'd', 53) }], stand: true });
      wire({ id: 'jackRING1', kind: 'lead', from: 'jack:RING1', to: H('A', 'a', 59), color: 'blue', note: 'ring 1 = right channel = b' });
      wire({ id: 'jackRING2', kind: 'lead', from: 'jack:RING2', to: railHole('A', 'TO', 58), color: 'black', note: 'ring 2 = ground' });
      wire({ id: 'jackSLEEVE', kind: 'lead', from: 'jack:SLEEVE', to: H('A', 'a', 57), color: 'blue', note: 'sleeve = mic' });
      part({ id: 'Cear', kind: 'ecap', value: '100uF', pins: [{ name: '-', hole: H('A', 'c', 55) }, { name: '+', hole: H('A', 'c', 57) }], note: '+ leg to the MIC column (the laptop side sits at ~1.2 V)' });
      part({ id: 'Rear', kind: 'res', value: '1M', pins: [{ name: '1', hole: H('A', 'd', 55) }, { name: '2', hole: railHole('A', 'TO', 55) }], note: 'gives the ear column a DC path to ground' });
      part({ id: 'Cb', kind: 'ecap', value: '100uF', pins: [{ name: '-', hole: H('A', 'c', 59) }, { name: '+', hole: H('A', 'c', 61) }], note: '+ leg to the b side' });
      wire({ id: 'bfeed', kind: 'wire', from: H('A', 'd', 61), to: railHole('A', 'BO', 61), color: 'blue' });
      part({ id: 'AA', kind: 'battery', value: '3V', pins: [{ name: '+', hole: 'A:TI1' }, { name: '-', hole: 'A:TO1' }] });
      wire({ id: 'gndlink', kind: 'wire', from: 'A:TO2', to: 'A:BI1', color: 'black' });
      // ---------------- jobs
      if (spk >= 0) wire({ id: 'roleSPK', kind: 'wire', from: H('A', 'b', DISC_COL(spk)), to: H('A', 'b', 53), color: 'blue', disc: spk, role: 'speaker' });
      if (ear >= 0) wire({ id: 'roleEAR', kind: 'wire', from: H('A', 'b', DISC_COL(ear)), to: H('A', 'b', 55), color: 'blue', disc: ear, role: 'ear' });
      knobs.forEach(i => {
        const c = DISC_COL(i);
        if (roles[i] === 'b') {
          part({ id: `Rbias${i + 1}`, kind: 'res', value: '4.7k', pins: [{ name: '1', hole: railHole('A', 'TI', c) }, { name: '2', hole: H('A', 'a', c) }] });
          part({ id: `D${i + 1}`, kind: 'diode', value: '1N4148', pins: [{ name: 'A', hole: H('A', 'c', c) }, { name: 'K', hole: railHole('A', 'TO', c) }], note: 'band (K) at the ground rail' });
          wire({ id: `bridge${i + 1}`, kind: 'wire', from: H('A', 'd', c), to: H('A', 'f', c), color: 'blue' });
          part({ id: `Rb${i + 1}`, kind: 'res', value: '4.7k', pins: [{ name: '1', hole: H('A', 'g', c) }, { name: '2', hole: railHole('A', 'BO', c) }] });
        }
      });
      // hand toggles on the first 10 on/off knobs; other 'off' knobs get a ground wire
      const tog = knobs.filter(i => roles[i] !== 'b').slice(0, 10);
      part({ id: 'toggles', kind: 'togglestrip', count: 10, drives: tog.map(i => i + 1), pins: [] });
      tog.forEach((i, k) => wire({ id: `tog${k + 1}`, kind: 'lead', from: `toggle${k + 1}:middle`, to: H('A', 'b', DISC_COL(i)), color: 'white', toggle: k, disc: i }));
      wire({ id: 'togbus', kind: 'lead', from: 'toggle1:back', to: railHole('A', 'BI', 4), color: 'black', note: 'one bare wire joins every back lug; this wire takes it to ground' });
      knobs.forEach(i => { if (roles[i] === 'off' && !tog.includes(i)) wire({ id: `off${i + 1}`, kind: 'wire', from: H('A', 'b', DISC_COL(i)), to: railHole('A', 'TO', DISC_COL(i)), color: 'black' }); });
      return { stage, roles: roles.slice(), parts, wires, notes, knobs, used };
    }

    // =====================================================================================================
    // FULL BUILD (v3)
    // =====================================================================================================
    roles.forEach((r, i) => part({ id: `disc${i + 1}`, kind: 'disc', role: r, index: i, pins: [] }));
    // ---- board A: the laptop board (design top half = real f-j, the half facing the Pico and board B)
    // the jack breakout plugged straight into board A by its 4-pin header (as built, 19 Dec): row f, columns 58-61,
    // the socket over the near half opening to the right; a jumper from each pin's strip to its column
    part({ id: 'jack', kind: 'trrs', pins: [['TIP', 58], ['RING1', 59], ['RING2', 60], ['SLEEVE', 61]].map(([name, c]) => ({ name, hole: X('A', 'f', c) })), note: 'header in board A, row f, columns 58-61' });
    wire({ id: 'jackTIP', kind: 'wire', from: X('A', 'g', 58), to: H('A', 'a', 36), color: 'blue', note: 'tip = left channel = a (clicks)' });
    // the speaker resistor: two 390 ohm standing side by side (in parallel, ~195 ohm) - the user had no 100 ohm (19 Dec).
    // It only keeps the headphone amp happy with the 30 nF disc; ~195 ohm costs < 0.1 dB at 3 kHz, ~0.2 dB at 6 kHz.
    part({ id: 'Rspk', kind: 'res', value: '390', pins: [{ name: '1', hole: H('A', 'c', 36) }, { name: '2', hole: H('A', 'd', 38) }], stand: true, note: 'with Rspk2 in parallel: keeps the headphone amp happy with the 30 nF disc' });
    part({ id: 'Rspk2', kind: 'res', value: '390', pins: [{ name: '1', hole: H('A', 'e', 36) }, { name: '2', hole: H('A', 'e', 38) }], stand: true, note: 'in parallel with Rspk' });
    part({ id: 'Cspk', kind: 'ecap', value: '100uF', pins: [{ name: '-', hole: H('A', 'c', 38) }, { name: '+', hole: H('A', 'c', 40) }], note: '+ leg to the disc side (it sits at the 1.65 V mid rail through its switch strip)' });
    wire({ id: 'jackSLEEVE', kind: 'wire', from: X('A', 'j', 61), to: H('A', 'a', 46), color: 'blue', note: 'sleeve = mic' });
    part({ id: 'Cear', kind: 'ecap', value: '100uF', pins: [{ name: '-', hole: H('A', 'c', 44) }, { name: '+', hole: H('A', 'c', 46) }], note: '+ leg to the MIC column (~2.2 V from the laptop)' });
    wire({ id: 'jackRING1', kind: 'wire', from: X('A', 'j', 59), to: H('A', 'a', 50), color: 'blue', note: 'ring 1 = right channel = b' });
    part({ id: 'Cb', kind: 'ecap', value: '100uF', pins: [{ name: '-', hole: H('A', 'c', 50) }, { name: '+', hole: H('A', 'c', 52) }], note: '+ leg to the b side' });
    wire({ id: 'bfeed', kind: 'wire', from: H('A', 'd', 52), to: railHole('A', 'BO', 52), color: 'blue' });
    wire({ id: 'jackRING2', kind: 'wire', from: X('A', 'g', 60), to: railHole('A', 'TO', 60), color: 'black', note: 'ring 2 = ground' });
    part({ id: 'AA', kind: 'battery', value: '3V', pins: [{ name: '+', hole: 'A:TI1' }, { name: '-', hole: 'A:TO1' }] });
    wire({ id: 'gndlink', kind: 'wire', from: 'A:TO2', to: 'A:BI1', color: 'black' });
    // the two ground wires into board A take their rail holes BEFORE any knob that follows b, so adding b-knobs later
    // never moves them (the build goes in step by step and nothing already in the board should have to move)
    { const f38 = picoFreeHole(38, 0);
      wire({ id: 'picoGND', kind: 'wire', from: X('C', f38.row, f38.col), to: railHole('A', 'TO', 14), color: 'black', note: 'forward to the laptop board\'s ground' }); }
    wire({ id: 'gndAB', kind: 'wire', from: railHole('A', 'TO', 1), to: railHole('B', BR.GND, 1), color: 'black', note: 'around the left end of board B' });
    // knobs that follow b: one slot per knob at columns 4, 6, ... 30 (first 5 with 4.7k from the resistor boxes, then 47k)
    const slot = {};
    // slots taken left to right in the order of the discs' switches, so the blue wires to them never cross each other
    // as built (20 Dec): discs 10, 17, 3, 24 sit in columns 4, 6, 8, 10 and never move; any further b-knob takes the next free
    // slot column, in the order of its switch (21 Dec: discs 12, 6, 22 -> 12, 14, 16)
    const SLOT_FIXED = { 9: 4, 16: 6, 2: 8, 23: 10 };
    const bk = knobs.filter(i => roles[i] === 'b'), freeCols = SLOT_COLS.filter(c => !bk.some(i => SLOT_FIXED[i] === c));
    const colOfB = {}; bk.filter(i => SLOT_FIXED[i] != null).forEach(i => { colOfB[i] = SLOT_FIXED[i]; });
    bk.filter(i => SLOT_FIXED[i] == null).sort((i, j) => ycol(HOME[i]).col - ycol(HOME[j]).col).forEach((i, j) => { colOfB[i] = freeCols[j]; });
    bk.sort((i, j) => (colOfB[i] ?? 99) - (colOfB[j] ?? 99)).forEach(i => {
      if (colOfB[i] == null) { notes.push(`TOO MANY KNOBS FOLLOW b: disc ${i + 1} has no slot (max ${SLOT_COLS.length})`); return; }
      const c = colOfB[i], v = '47k'; slot[i] = c;   // as built (20 Dec): the user's slots are all 47k (yellow-violet-orange)
      part({ id: `Rbias${i + 1}`, kind: 'res', value: v, pins: [{ name: '1', hole: railHole('A', 'TI', c) }, { name: '2', hole: H('A', 'a', c) }] });
      part({ id: `D${i + 1}`, kind: 'diode', value: '1N4148', pins: [{ name: 'A', hole: H('A', 'c', c) }, { name: 'K', hole: railHole('A', 'TO', c) }], note: 'band (K) at the ground rail' });
      wire({ id: `bridge${i + 1}`, kind: 'wire', from: H('A', 'd', c), to: H('A', 'f', c), color: 'blue' });
      part({ id: `Rb${i + 1}`, kind: 'res', value: v, pins: [{ name: '1', hole: H('A', 'g', c) }, { name: '2', hole: railHole('A', 'BO', c) }] });
    });

    // ---- board B: mid rail (2.2k / 2.2k from 3V3, 100 uF) and decoupling, on the rails around columns 19-27 and at the
    // right end. Made BEFORE the chips so these holes never move (the user put them in first, 19 Dec)
    part({ id: 'Rmid1', kind: 'res', value: '2.2k', pins: [{ name: '1', hole: railHole('B', BR.V33, 27) }, { name: '2', hole: railHole('B', BR.MIDN, 27) }], stand: true, note: '3V3 -> MID' });
    part({ id: 'Rmid2', kind: 'res', value: '2.2k', pins: [{ name: '1', hole: railHole('B', BR.MIDF, 19) }, { name: '2', hole: railHole('B', BR.GND, 19) }], stand: true, note: 'MID -> GND' });
    part({ id: 'Cmid', kind: 'ecap', value: '100uF', pins: [{ name: '+', hole: railHole('B', BR.MIDF, 22) }, { name: '-', hole: railHole('B', BR.GND, 22) }] });
    part({ id: 'Cdec7', kind: 'ccap', value: '100nF', pins: [{ name: '1', hole: railHole('B', BR.MIDF, 25) }, { name: '2', hole: railHole('B', BR.GND, 25) }] });
    part({ id: 'Cdec8', kind: 'ccap', value: '100nF', pins: [{ name: '1', hole: railHole('B', BR.MIDF, 60) }, { name: '2', hole: railHole('B', BR.GND, 60) }] });
    wire({ id: 'midlink', kind: 'wire', from: railHole('B', BR.MIDF, 62), to: railHole('B', BR.MIDN, 62), color: 'orange', note: 'joins the two mid rails across the empty right end' });
    // ---- board B: the 6 chips
    for (let n = 0; n < 6; n++) {
      const pins = [];
      for (let p = 1; p <= 14; p++) { const h = chipPinHole(n, p); pins.push({ name: String(p), hole: X('B', h.row, h.col) }); }
      part({ id: `U${n + 1}`, kind: 'hc4066', value: '74HC4066', col: CHIP_C0[n], pins });
      const vcc = chipPinHole(n, 14), gnd = chipPinHole(n, 7);
      wire({ id: `U${n + 1}vcc`, kind: 'wire', from: X('B', rowAt('near', 4), vcc.col), to: railHole('B', BR.V33, vcc.col), color: 'red' });
      wire({ id: `U${n + 1}gnd`, kind: 'wire', from: X('B', rowAt('far', 4), gnd.col), to: railHole('B', BR.GND, gnd.col), color: 'green' });   // the user's ground jumpers are green
      part({ id: `Cdec${n + 1}`, kind: 'ccap', value: '100nF', pins: [{ name: '1', hole: X('B', rowAt('near', 1), vcc.col) }, { name: '2', hole: X('B', rowAt('far', 1), gnd.col) }], note: 'over the chip: pin-14 strip to pin-7 strip' });
    }
    // ---- board B: the 24 switches. Per switch: Z -> its mid rail, a 1M bleed from Y to Z (lying flat, corner to corner
    // across the two neighbouring strips), the disc's two wires, its control wire from the Pico. Rows per strip (pin row
    // first): far Y f pin, g bleed, h job, j disc; near Y e pin, d bleed, c disc (hops the chip), a job; Z: pin, rail wire
    // one in from the edge, bleed at the outermost hole; E: far g (the control wire hops the chip), near a.
    const discOfSw = []; HOME.forEach((k, i) => { discOfSw[k] = i; });
    const jobHole = [];
    for (let k = 0; k < 24; k++) {
      const n = k >> 2, [py, pz, pe] = SW_PINS[k & 3];
      const hy = chipPinHole(n, py), hz = chipPinHole(n, pz), he = chipPinHole(n, pe), s = sideOf(hy), se = sideOf(he);
      wire({ id: `Z${k + 1}`, kind: 'wire', from: X('B', rowAt(s, 3), hz.col), to: railHole('B', s === 'far' ? BR.MIDF : BR.MIDN, hz.col), color: 'orange' });
      part({ id: `Rbl${k + 1}`, kind: 'res', value: '1M', pins: [{ name: '1', hole: X('B', rowAt(s, 1), hy.col) }, { name: '2', hole: X('B', rowAt(s, 4), hz.col) }], stand: true });   // standing, as built
      const i = discOfSw[k];
      wire({ id: `lead${i + 1}s`, kind: 'lead', disc: i, pad: 'silver', from: `plate:disc${i + 1}.silver`, to: X('B', s === 'far' ? rowAt('far', 4) : rowAt('near', 2), hy.col), color: DISC_WIRE[i].silver, sw: k, hop: s === 'near' });
      wire({ id: `lead${i + 1}b`, kind: 'lead', disc: i, pad: 'brass', from: `plate:disc${i + 1}.brass`, to: railHole('B', BR.GND, hy.col), color: DISC_WIRE[i].brass, sw: k });
      jobHole[k] = X('B', s === 'far' ? rowAt('far', 2) : rowAt('near', 4), hy.col);
      const gp = GP_SW(k), fh = picoFreeHole(GP_PIN[gp], 0);
      wire({ id: `G${k + 1}`, kind: 'wire', from: X('C', fh.row, fh.col), to: X('B', se === 'far' ? rowAt('far', 1) : rowAt('near', 4), he.col), color: k < 12 ? 'green' : 'blue', gp, sw: k, hop: se === 'far' });
    }

    // ---- board C: the Pico, its power, and the ground between the boards
    part({ id: 'pico', kind: 'pico', pins: [] });
    for (let p = 1; p <= 40; p++) take(X('C', picoPinHole(p).row, picoPinHole(p).col), 'pico.' + p);
    const f36 = picoFreeHole(36, 0), f38 = picoFreeHole(38, 0);
    wire({ id: 'pico3v3', kind: 'wire', from: X('C', f36.row, f36.col), to: railHole('B', BR.V33, 2), color: 'red', note: 'Pico 3V3 OUT -> board B 3V3 rail' });
    { const a = picoFreeHole(36, 1), b = picoFreeHole(38, 1);
      part({ id: 'Cdec9', kind: 'ccap', value: '100nF', pins: [{ name: '1', hole: X('C', a.row, a.col) }, { name: '2', hole: X('C', b.row, b.col) }], note: 'across Pico 3V3 OUT (36) and GND (38)' }); }

    // ---- jobs: one wire from the disc's switch strip to board A
    for (let k = 0; k < 24; k++) {
      const i = discOfSw[k], r = roles[i];
      if (r === 'speaker') wire({ id: 'roleSPK', kind: 'wire', from: jobHole[k], to: H('A', 'b', 40), color: 'blue', disc: i, role: 'speaker' });
      if (r === 'ear') wire({ id: 'roleEAR', kind: 'wire', from: jobHole[k], to: H('A', 'b', 44), color: 'blue', disc: i, role: 'ear' });
      if (r === 'b' && slot[i] != null) wire({ id: `roleB${i + 1}`, kind: 'wire', from: jobHole[k], to: H('A', 'b', slot[i]), color: 'blue', disc: i, role: 'b' });
    }
    // ---- frame sync: SPK node -> 100 uF -> node (10k to MID) -> 10k -> GP26, in the gap above the Pico
    wire({ id: 'syncA', kind: 'wire', from: H('A', 'b', 38), to: X('B', 'a', 30), color: 'black' });   // as built (20 Dec): black
    part({ id: 'Csync', kind: 'ecap', value: '100uF', pins: [{ name: '-', hole: X('B', 'b', 30) }, { name: '+', hole: X('B', 'b', 32) }], note: '+ leg to the Pico side (1.65 V)' });
    part({ id: 'Rsync', kind: 'res', value: '10k', pins: [{ name: '1', hole: X('B', 'c', 32) }, { name: '2', hole: railHole('B', BR.MIDN, 32) }], note: 'bias to mid rail; settles in ~3-5 s after power-up' });
    part({ id: 'Rser', kind: 'res', value: '10k', pins: [{ name: '1', hole: X('B', 'd', 32) }, { name: '2', hole: X('B', 'd', 35) }], note: 'protects GP26' });
    const adc = picoFreeHole(GP_PIN[26], 1);
    wire({ id: 'syncP', kind: 'wire', from: X('B', 'a', 35), to: X('C', adc.row, adc.col), color: 'orange', note: 'straight across the gap to the Pico\'s B-side pin row' });

    // switches whose disc is a knob (on/off): the firmware may flip these; all others stay open
    const knobSw = []; for (let k = 0; k < 24; k++) { const r = roles[discOfSw[k]]; if (r === 'on' || r === 'off') knobSw.push(k); }
    bridgeRails(['B', 'A']);
    return { stage, roles: roles.slice(), parts, wires, notes, knobs, knobSw, discOfSw, slot, used };
  }

  // PRINTED LETTERS (19 Dec, from the user's real boards): held with the column numbers running left to right, board B
  // prints a-e on the FAR half (the plate side) - the opposite of the letters used everywhere in this model (a = near).
  // Board A (seen in the 19 Dec video: J I H G F on its far half) and the small board C print a-e on the NEAR half, the
  // same as the model. The model, the checker and ngspice keep their letters; everything a person reads (wiring list,
  // Steps, 3D board printing and labels) goes through printRow(row, board) / printHole.
  const PRINT_ROW = { a: 'j', b: 'i', c: 'h', d: 'g', e: 'f', f: 'e', g: 'd', h: 'c', i: 'b', j: 'a' };
  const printRow = (r, board) => (board === 'B' ? PRINT_ROW[r] || r : r);
  const printHole = h => h.replace(/^([ABC]):([a-j])(\d+)$/, (_, b, r, c) => `${b}:${printRow(r, b)}${c}`);
  const api = { BR, printRow, printHole, buildNetlist, DISC_COL, COLS, BRASS, HOME, GP_SW, GP_TABLE, GP_LANE, GP_GROUP, gpX, gpSide, SW_GP, SLOT_COLS, CHIP_COL, CHIP_C0, SW_PINS, chipPinHole, GP_PIN, picoPinHole, picoFreeHole, railNear, DISC_CM, DISC_WIRE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.NETLIST = api;
})(typeof window !== 'undefined' ? window : globalThis);
