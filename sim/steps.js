/* The build, step by step: the same netlist.js parts and wires, put in an order you can build and test as you go.
 * Nothing is ever moved once it's in: the simple build (first sound, first knobs) is the first part of the full one.
 *
 *   STEPS.build()  -> { sections: [{ id, title, intro, steps: [step] }], flat: [step], stepOf: Map(itemId -> flat index),
 *                       rolesAt(flatIndex) -> the jobs at that point, net (the full netlist, with the b-knobs), routes }
 *   step = { id: '4.3', title, body (html), items: [ids], kind: 'do' | 'check', checks: [html], bench: { test, chips, b } }
 *
 * Item ids are netlist.js part / wire ids, plus a few things that aren't in the netlist:
 *   'base', 'plate', 'boardA', 'boardB', 'boardC', 'spots' (marks on the plate), 'discs' (the 24 glued discs).
 * knob-sim/check_steps.js runs the checker and the ngspice run on the half-built board at every checkpoint, and checks
 * that no step asks you to push a part or a wire under one that's already in.
 */
(function (root) {
  const NL = root.NETLIST || (typeof require !== 'undefined' ? require('./netlist.js') : null);
  const LY = root.LAYOUT || (typeof require !== 'undefined' ? require('./layout.js') : null);

  // the jobs while you build: disc 1 = speaker, disc 14 = ear, the other 22 are knobs. Section 10 turns four knobs
  // (discs 3, 10, 17, 24) into knobs that follow b.
  const ROLES = (() => { const r = Array(24).fill('off'); r[0] = 'speaker'; r[13] = 'ear'; return r; })();
  const B_DISCS = [2, 9, 16, 23];
  const B_DISCS2 = [11, 5, 21];                       // 21 Dec: three more b-knobs on the strongest unused grips (discs 12, 6, 22)
  const ROLES_B = (() => { const r = ROLES.slice(); [...B_DISCS, ...B_DISCS2].forEach(i => { r[i] = 'b'; }); return r; })();

  // ---------------- words for holes and parts (same wording as the wiring list in Prep) ----------------
  const RAILN = { A: { TO: 'far outer rail (ground, printed −)', TI: 'far inner rail (+3 V, printed +)', BI: 'near inner rail (ground, printed −)', BO: 'near outer rail (b, printed +)' },
    B: { TO: 'far outer rail (mid, printed +)', TI: 'far inner rail (ground, printed −)', BI: 'near inner rail (3.3 V, printed +)', BO: 'near outer rail (mid, printed −)' },
    C: { TO: 'far outer rail', TI: 'far inner rail', BI: 'near inner rail', BO: 'near outer rail' } };
  const hole = h => {
    let m = /^([ABC]):([a-j])(\d+)$/.exec(h); if (m) return `<b>${m[1]}</b> ${NL.printRow(m[2], m[1])}${m[3]}`;   // the letters printed on the real boards
    m = /^([ABC]):(TO|TI|BI|BO)(\d+)$/.exec(h); if (m) return `<b>${m[1]}</b> ${RAILN[m[1]][m[2]]}, beside column <b>${LY.railCol(m[1], +m[3])}</b>`;
    m = /^plate:disc(\d+)\.(silver|brass)$/.exec(h); if (m) return `disc ${m[1]} ${m[2] === 'silver' ? 'silver centre' : 'brass rim'}`;
    m = /^jack:(\w+)$/.exec(h); if (m) return `jack ${m[1]} pad`;
    return h;
  };
  const SWC = { green: '#3fbf6f', black: '#9aa3ae', white: '#e6e6e6', blue: '#5aa2ff', yellow: '#e8c838', orange: '#f08a2c', red: '#e0453a' };
  // how to recognise each part and how it goes in: printed codes, colour bands, which way round, how far apart the legs bend
  const BANDS4 = { '390': 'orange-white-brown', '100': 'brown-black-brown', '1M': 'brown-black-green', '2.2k': 'red-red-red', '4.7k': 'yellow-violet-red', '10k': 'brown-black-orange', '47k': 'yellow-violet-orange' };
  const BANDS5 = { '390': 'orange-white-black-black', '100': 'brown-black-black-black', '1M': 'brown-black-black-yellow', '2.2k': 'red-red-black-brown', '4.7k': 'yellow-violet-black-brown', '10k': 'brown-black-black-red', '47k': 'yellow-violet-black-red' };
  const legGap = (h1, h2) => { const a = LY.holeLocal(h1), b = LY.holeLocal(h2); if (!a || !b || a.b !== b.b) return null;
    const dx = Math.abs(a.x - b.x), dz = Math.abs(a.z - b.z), mm = Math.hypot(dx, dz);
    return { mm, holes: Math.round(mm / 2.54), diag: dx > 0.5 && dz > 0.5 }; };
  const nh = n => `${n} hole${n === 1 ? '' : 's'}`;
  const gapTxt = g => !g ? '' : g.diag ? `legs <b>corner to corner, ${g.mm.toFixed(1)} mm apart</b> (diagonal)` : `legs <b>${nh(g.holes)} apart</b> (${g.mm.toFixed(1)} mm)`;
  const WIRE_HOW = '22 AWG solid. Bare 7 mm at each end (the length includes both). Bend each end straight down, push it fully in, and lay the wire flat on the board with right-angle bends where the 3D bends.';
  function how(p, w, at) {
    if (p) {
      const pin = n => (p.pins.find(q => q.name === n) || {}).hole;
      if (p.kind === 'res') { const g = legGap(p.pins[0].hole, p.pins[1].hole);
        return `Bands <b>${BANDS4[p.value] || '?'}</b>-gold (4-band) or <b>${BANDS5[p.value] || '?'}</b>-brown (5-band, blue body); not sure? the meter's Ω range. Either way round. ` +
          (p.stand ? `<b>Stand it up</b>: one leg straight down into ${at('1')}, the other bent over the top and down into ${at('2')} (the holes are only ${g ? nh(g.holes) : '?'} apart).` : `Lying flat, ${gapTxt(g)}: bend both legs down 90° at that spacing, body touching the board.`); }
      if (p.kind === 'ccap') { const g = legGap(pin('1'), pin('2'));
        return `Small yellow/blue bead printed <b>104</b> (= 100 nF). No polarity, either way round. ` + (/^Cdec[1-6]$/.test(p.id) ? `It straddles its chip: ${gapTxt(g)}, so bend the legs out and down either side and let it lie flat on top of the chip.` : gapTxt(g) + '.'); }
      if (p.kind === 'ecap') { const g = legGap(pin('+'), pin('-'));
        return `Can printed <b>100µF 25V</b>. <b>Polarised</b>: the LONGER leg is +, and the stripe of "−" signs down the can marks the − leg. + into ${at('+')}, − into ${at('-')}. Stands upright, ${gapTxt(g)}. Backwards it can bulge or pop, so check twice before power.`; }
      if (p.kind === 'diode') return `Small glass body (orange-red), <b>black band = K</b> (cathode). Band end into ${at('K')}, the other end into ${at('A')}; ${gapTxt(legGap(pin('A'), pin('K')))}.`;
      if (p.kind === 'battery') return `Red lead into ${at('+')}, black into ${at('-')}. Cells stay OUT until the a × b test.`;
      if (p.kind === 'hc4066') { const c0 = Math.min(...p.pins.map(q => +/\d+$/.exec(q.hole)[0]));
        return `Printed <b>74HC4066</b> (SN74HC4066N / 74HC4066N; NOT CD4066). One end has a half-moon <b>notch</b>, and often a dot beside pin 1. ` +
          `Turn it so the notch points <b>RIGHT</b> (toward column 63). Then <b>pin 1</b> is the leg nearest the notch on the side facing the plate: ${at('1')}. ` +
          `It straddles the centre gap: pins 1–7 in row <b>${NL.printRow('f', 'B')}</b> (the plate side) from column ${c0 + 6} back to ${c0}, pins 8–14 in row <b>${NL.printRow('e', 'B')}</b> (your side) from column ${c0} to ${c0 + 6}. ` +
          `New chips' legs splay out: first rest each row of legs on the table and roll the chip gently so they point straight down. Then press evenly with a thumb.`; }
      if (p.kind === 'pico') { const a = NL.picoPinHole(1), b = NL.picoPinHole(20), c = NL.picoPinHole(21), d = NL.picoPinHole(40);
        return `Face up: the black RP2040 chip and the white BOOTSEL button on top. <b>USB socket to the left</b>, at the column-1 end of board C. GP0 (pin 1, printed on the board) is at the USB end on <b>your side</b> (toward board A); pins 21–40 face board B. ` +
          `Pin 1 → C ${NL.printRow(a.row, 'C')}${a.col}, pin 20 → C ${NL.printRow(b.row, 'C')}${b.col}, pin 21 → C ${NL.printRow(c.row, 'C')}${c.col}, pin 40 → C ${NL.printRow(d.row, 'C')}${d.col}. Check all four before pressing; press on both header strips, never on the chip.`; }
      if (p.kind === 'trrs') { const at2 = n => at ? at(n) : n;
        return `The 7Semi TRRS breakout, plugged straight into board A by its 4-pin header (pins printed SLEEVE, RING2, RING1, TIP): TIP ${at2('TIP')}, RING1 ${at2('RING1')}, RING2 ${at2('RING2')}, SLEEVE ${at2('SLEEVE')}. The board sits over the centre gap, its socket on your side opening to the right.`; }
      return '';
    }
    if (w) {
      const disc = w.kind === 'lead' && /^plate:/.test(w.from);
      if (disc) return `Twisted with its partner. Disc end bared 4 mm and soldered (${w.pad === 'silver' ? 'to the silver centre, near its edge' : 'to the outer edge of the brass rim'}); board end bared 7 mm.${w.hop ? ' It arches over the chip, about 5 mm above it, to reach the near half.' : ''}`;
      if (w.gp != null) return WIRE_HOW + (NL.gpSide(w.gp) === 'A' ? ' Its pin faces board A, so it goes straight over the Pico first.' : '') + ` In the gap it keeps to its own lane (lane ${NL.GP_LANE[w.gp] + 1} from board B; the 3D shows it), then turns straight into its strip.` + (w.hop ? ' It arches over the chip, about 5 mm above it.' : '');
      if (w.hop) return WIRE_HOW + ' This one arches over the chip, about 5 mm above it.';
      if (w.id === 'syncP') return WIRE_HOW + ' It runs straight across the gap to the Pico\'s board-B pin row.';
      return WIRE_HOW;
    }
    return '';
  }
  function describe(id, net, routes) {
    const p = net.parts.find(q => q.id === id);
    if (p) {
      const at = n => hole((p.pins.find(q => q.name === n) || {}).hole || '');
      const H = how(p, null, at);
      if (p.kind === 'res') return { what: `${p.value} Ω resistor`.replace('M Ω', ' MΩ').replace('k Ω', ' kΩ') + (p.stand ? ', standing up' : ''), from: at('1'), to: at('2'), how: H };
      if (p.kind === 'diode') return { what: '1N4148 diode', from: at('A'), to: at('K') + ' (band end)', how: H };
      if (p.kind === 'ecap') return { what: '100 µF capacitor', from: '+ leg ' + at('+'), to: '− leg (stripe) ' + at('-'), how: H };
      if (p.kind === 'ccap') return { what: '100 nF ceramic capacitor' + (/^Cdec[1-6]$/.test(id) ? ', bent flat over the chip' : ''), from: at('1'), to: at('2'), how: H };
      if (p.kind === 'battery') return { what: '2 × AA holder (cells out for now)', from: 'red ' + at('+'), to: 'black ' + at('-'), how: H };
      if (p.kind === 'hc4066') return { what: `<b>${p.id}</b>: 74HC4066, notch to the RIGHT`, from: 'pin 1 ' + at('1') + ' (far half)', to: 'pin 14 ' + at('14'), how: H };
      if (p.kind === 'pico') { const a = NL.picoPinHole(1), b = NL.picoPinHole(40); return { what: 'Raspberry Pi Pico H, face up, USB end to the left', from: `pin 1 (GP0) <b>C</b> ${NL.printRow(a.row, 'C')}${a.col}`, to: `pin 40 <b>C</b> ${NL.printRow(b.row, 'C')}${b.col}`, how: H }; }
      if (p.kind === 'trrs') return { what: 'jack breakout, plugged into board A', from: 'TIP ' + at('TIP'), to: 'SLEEVE ' + at('SLEEVE'), how: H };
      return { what: p.id, from: '', to: '', how: H };
    }
    const w = net.wires.find(q => q.id === id);
    if (w) {
      const disc = w.kind === 'lead' && /^plate:/.test(w.from);
      const r = routes && routes.get(w.id), cut = r ? r.cm + (disc ? 1 : 0) : null;   // disc wires: +1 cm spare for hand-placed discs
      const extra = w.gp != null ? ` (GP${w.gp})` : disc ? (w.hop ? ', hops over the chip' : '') : w.note ? ` · ${w.note}` : '';
      return { what: `<span style="color:${SWC[w.color] || '#ccc'}">●</span> ${w.color} ${disc ? 'disc wire' : w.kind === 'lead' ? 'lead (soldered)' : 'wire'}${cut ? ` · <b>${cut} cm</b>` : ''}${extra}`,
        from: hole(w.from), to: hole(w.to), cm: cut, color: w.color, how: how(null, w) };
    }
    return null;
  }

  // where two routed wires cross in plan, which one lies on top (doesn't depend on the build order, so worked out once)
  let GEO = null;
  function geo() {
    if (GEO) return GEO;
    const net = NL.buildNetlist(ROLES_B, 'full');     // the whole thing, b-knobs included (same holes as without them)
    const routes = LY.routeAll(net);
    const segs = id => { const r = routes.get(id), s = []; if (r) for (let i = 1; i < r.pts.length; i++) s.push([r.pts[i - 1], r.pts[i]]); return s; };
    const cross = (a, b, c, d) => { const r = { x: b.x - a.x, z: b.z - a.z }, q = { x: d.x - c.x, z: d.z - c.z }, den = r.x * q.z - r.z * q.x;
      if (Math.abs(den) < 1e-12) return null; const t = ((c.x - a.x) * q.z - (c.z - a.z) * q.x) / den, u = ((c.x - a.x) * r.z - (c.z - a.z) * r.x) / den;
      return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98 ? { t, u } : null; };
    // every wire segment into a coarse grid, then only segments sharing a cell are tested
    const G = 0.06, grid = new Map(), key = (i, j) => i * 100003 + j;
    net.wires.filter(w => routes.get(w.id)).forEach(w => segs(w.id).forEach(([a, b]) => {
      for (let i = Math.floor(Math.min(a.x, b.x) / G); i <= Math.floor(Math.max(a.x, b.x) / G); i++)
        for (let j = Math.floor(Math.min(a.z, b.z) / G); j <= Math.floor(Math.max(a.z, b.z) / G); j++) {
          const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push({ id: w.id, a, b }); }
    }));
    const crossings = [], seen = new Set();
    for (const cell of grid.values()) for (let i = 0; i < cell.length; i++) for (let j = i + 1; j < cell.length; j++) {
      const A = cell[i], B = cell[j]; if (A.id === B.id) continue;
      const x = cross(A.a, A.b, B.a, B.b); if (!x) continue;
      const ya = A.a.y + (A.b.y - A.a.y) * x.t, yb = B.a.y + (B.b.y - B.a.y) * x.u, lo = ya < yb ? A.id : B.id, hi = ya < yb ? B.id : A.id;
      if (!seen.has(lo + '<' + hi)) { seen.add(lo + '<' + hi); crossings.push({ lo, hi }); }
    }
    return (GEO = { net, routes, crossings });
  }

  function build(opts = {}) {
    const { net, routes, crossings } = geo();
    const has = id => net.parts.some(p => p.id === id) || net.wires.some(w => w.id === id);
    const discOfSw = net.discOfSw, HOME = NL.HOME;
    const sections = [];
    let sec = null;
    const S = (id, title, intro) => { sec = { id, title, intro, steps: [] }; sections.push(sec); };
    const step = (title, body, items = [], extra = {}) => {
      items.forEach(i => { if (!['base', 'plate', 'boardA', 'boardB', 'boardC', 'spots', 'discs'].includes(i) && !has(i)) throw new Error('steps: unknown item ' + i); });
      sec.steps.push({ id: `${sec.id}.${sec.steps.length + 1}`, title, body, items, kind: 'do', ...extra });
    };
    const check = (title, body, checks, bench) => sec.steps.push({ id: `${sec.id}.${sec.steps.length + 1}`, title, body, items: [], kind: 'check', checks, bench });
    const cm1 = v => (v / 10).toFixed(1);
    const fcm = d => ({ right: d.x + 15, away: 15 - d.y });     // from the plate's FRONT-LEFT corner (the corner nearest you, on the left)

    // The order follows how it's natural to build: plate, then ALL the breadboard electronics, then the disc wires last
    // (the discs are already glued, so their wires are soldered on the plate and plugged straight into finished switches).
    const sw = ks => ks.flatMap(k => [`Z${k + 1}`, `Rbl${k + 1}`]);
    const byLen = ids => ids.slice().sort((a, b) => ((routes.get(a) || {}).cm || 0) - ((routes.get(b) || {}).cm || 0));
    const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);

    // ================= 1. plate and base =================
    S('1', 'Plate and base', 'Where everything lives. The plate gets its discs; the boards are only laid out.');
    step('Lay out the base', `<p>The plate stands on four erasers glued about 2 cm in from each corner, with no disc above any of them. Pick its <b>front edge</b> (the one the template's sheet 1 sat on) and write FRONT on it: it faces the boards and you. Lay the cardboard sheet in front of the plate, 1 cm from its front edge.</p>
      <p>Lay the three boards on the sheet (don't peel their backing tape yet): <b>row 1</b> = switch board <b>B</b>, 4 cm from the plate's front edge; <b>row 2</b> = the small board <b>C</b>, lying the same way as B (its column 1 end, the Pico's USB end, to the left), about 3 cm in front of B, its middle in front of B's column 33; <b>row 3</b> = laptop board <b>A</b>, nearest you, about 1.5 cm in front of C. B and A lined up left to right.</p>
      <p>Hold each board with its column numbers running left to right. <b>Board B</b> prints its <b>a–e half on the far side</b> (the plate side) and row j nearest you; <b>board A</b> and <b>board C</b> print it the other way: f–j on the far side, a–e nearest you.</p>`,
      ['base', 'plate', 'boardA', 'boardB', 'boardC']);
    const spots = NL.DISC_CM.map((d, i) => { const f = fcm(d); return `<span><b>${i + 1}</b> ${f.right.toFixed(1)}, ${f.away.toFixed(1)}</span>`; }).join('');
    step('Mark the 24 disc spots', `<p><b>Easiest:</b> print the <a href="template.html" target="_blank" rel="noopener" style="color:#4fd1ff">1:1 template</a> (two A4 sheets, landscape, 100%), cut along its edge lines, lay it on the plate corner to corner, and pin through each centre cross into a marker dot. Or measure from the plate's <b>front-left corner</b>: first number = cm to the right, second = cm away from you. ±5 mm is fine.</p>
      <div class="coords">${spots}</div>`, ['spots']);
    step('Glue the discs', `<p>Lightly sand each spot and wipe it clean. Each disc brass side down, centred on its dot, thin superglue, press 30 s. All 24 go on: an unwired disc still changes how the plate rings.</p>`, ['discs']);

    // ================= 2. power =================
    S('2', 'Power: switch board and Pico', 'The 3.3 V supply and the 1.65 V mid rail every switch sits on. Short wires first, laid flat.');
    step('Join the split rails (fix, 20 Dec)', `<p><b>Your two big boards' rails are split in the middle.</b> Each long rail is a left half and a right half: look for the gap in the printed red and blue lines, around columns 31–33. Nothing crosses that gap, so without these wires the right half of every rail is dead: U4–U6 get no power and the mid rail breaks.</p>
      <p>Per rail, one short wire from the last hole before the gap to the first hole after it, in the <b>same</b> rail row: all four rails of board <b>B</b> and all four of board <b>A</b> (8 wires). On board B's outer rail on your side the first hole after the gap already holds the sync 10 kΩ's leg, so that one skips a hole. USB unplugged while you do it.</p>`,
      ['B', 'A'].flatMap(b => ['TO', 'TI', 'BI', 'BO'].map(r => `split${b}${r}`)));
    step('Mid rail on the switch board', `<p>On board B's rails around columns 19–27: two 2.2 kΩ resistors (3.3 V → mid → ground), the 100 µF across mid and ground (+ leg in the far <b>outer</b> rail, the stripe in the far <b>inner</b> rail = ground), two 100 nF across the same two rails, and the orange wire that joins the two mid rails (the two <b>outer</b> rails) at the right end, over U6. Board B's rails, plate side first: <b>mid (+), ground (−)</b>, then on your side <b>3.3 V (+), mid (−)</b>: ground is always a − rail and 3.3 V a + rail.</p>`,
      ['Rmid1', 'Rmid2', 'Cmid', 'Cdec7', 'Cdec8', 'midlink']);
    step('Pico in', `<p>Press the Pico H into board C, face up, USB end to the left (column 1 end), pins 21–40 on board B's side. Press evenly on both header rows. Then the 100 nF across its 3V3 OUT and GND pins.</p>`, ['pico', 'Cdec9']);
    step('Power and ground wires', `<p>Red: Pico 3V3 OUT (pin 36) → board B's <b>near inner</b> rail (3.3 V, printed +). Black: Pico GND (pin 38), out past the USB end → board A's ground rail (far outer, printed −); black round the left end from board A's ground to board B's ground (its far <b>inner</b> rail, printed −); black on board A joining its two ground rails.</p>`,
      ['pico3v3', 'picoGND', 'gndAB', 'gndlink']);
    check('Checkpoint: power', '<p>Multimeter, black probe on board B\'s far inner rail (ground, printed −).</p>', [
      '<b>USB unplugged</b>, continuity mode: B near inner rail (3.3 V) does NOT beep to ground; Pico pin 36 beeps to B near inner rail; pin 38 beeps to ground; pin 40 beeps to nothing',
      '<b>Install the firmware</b> (once): open the test bench and follow its "Pico" box. It walks you through putting MicroPython on the Pico and loads the small program that holds every switch open',
      '<b>USB plugged in:</b> B near inner rail = <b>3.3 V</b>; both outer (mid) rails = <b>1.65 V</b> (sim: 1.650); far inner rail = 0 V. If mid is off, recheck the two 2.2 kΩ'],
      { test: 'power' });

    // ================= 3. laptop board =================
    S('3', 'Laptop board', 'The jack and the speaker and ear parts on board A, nearest you.');
    step('Jack breakout', `<p>Plug the breakout's 4-pin header straight into board A, row ${NL.printRow('f', 'A')}, columns 58–61 (TIP at 58 … SLEEVE at 61), its socket over the gap on your side, opening to the right. Then from each pin's strip: blue TIP → column 36, blue SLEEVE → 46, blue RING1 → 50 (all in row ${NL.printRow('j', 'A')}, the outermost on the far side), black RING2 → the far outer rail (ground, printed −).</p>`,
      ['jack', 'jackTIP', 'jackRING1', 'jackRING2', 'jackSLEEVE']);
    step('Speaker and ear parts', `<p>On board A: <b>two 390 Ω standing up side by side</b> between the same two strips (in parallel ≈ 195 Ω; it protects the laptop's headphone amp, and the exact value hardly matters), the speaker's 100 µF (+ leg toward the disc side) and the ear's 100 µF (+ leg on the MIC column). Stripe = − leg.</p>`,
      ['Rspk', 'Rspk2', 'Cspk', 'Cear']);

    // ================= 4. the switch chips =================
    S('4', 'Switch chips', 'All six chips and their 24 switches, ready for the discs. Each chip holds four switches.');
    step('The six chips', `<p>Press U1–U6 into board B straddling the gap, three at each end, touching: U1–U3 from column <b>1, 9, 17</b>, U4–U6 from column <b>41, 49, 57</b> (columns 24–40 stay empty for the Pico's wires). Every one <b>notch to the RIGHT</b>, pin 1 in the far half (row ${NL.printRow('f', 'B')}, the plate side). Press gently and evenly: bent legs are the usual fault.</p>`, range(0, 6).map(n => `U${n + 1}`));
    step('Chip power', `<p>Per chip: red from pin 14 to the 3.3 V rail (near inner, printed +), green from pin 7 to the ground rail (far inner, printed −), and a 100 nF bent flat over the chip from the pin-14 strip to the pin-7 strip.</p>`,
      range(0, 6).flatMap(n => [`U${n + 1}vcc`, `U${n + 1}gnd`, `Cdec${n + 1}`]));
    step('Switches on U1–U3', `<p>Per switch: a short orange wire from its Z strip to the mid rail (the outer rail on that side), and a 1 MΩ standing up from its Y strip to its Z strip (so a disc is never left floating).</p>`, sw(range(0, 12)));
    step('Switches on U4–U6', `<p>Same again for the other twelve switches.</p>`, sw(range(12, 24)));
    step('Frame sync tap', `<p>Before the control wires, so they can lie over it: on board B the 100 µF (+ toward the Pico side), a 10 kΩ to the mid rail and a 10 kΩ in series; orange from B ${NL.printRow('a', 'B')}35 straight across the gap to GP26's strip (Pico pin 31).</p>`,
      ['Csync', 'Rsync', 'Rser', 'syncP']);
    const gpOrder = ks => ks.slice().sort((a, b) => NL.GP_LANE[NL.GP_SW(a)] - NL.GP_LANE[NL.GP_SW(b)]).map(k => `G${k + 1}`);
    const ctl = `Green for U1–U3, blue for U4–U6 (as you built them). Each one leaves its Pico pin's strip toward board B (the pins on board A's side, GP0–GP15, send theirs straight over the Pico), runs along its own lane in the gap between B and C, then turns straight into its switch's control strip; some hop over the chip. Lay them in the order listed: the lane nearest board B first. In each half the pin nearest the middle takes that lane and the switch nearest the middle, so none cross. They all lie over the red 3.3 V, the black ground and the orange sync wire.`;
    step('Control wires: left 12 pins → U1–U3', `<p>${ctl}</p>`, gpOrder(range(0, 12)));
    step('Control wires: right 12 pins → U4–U6', `<p>The same for the right half.</p>`, gpOrder(range(12, 24)));
    step('Sync feed wire', `<p>Black (as built), laid last so it lies over the control wires: from board A's speaker column across board C and the gap to board B ${NL.printRow('a', 'B')}30 (the sync 100 µF's − strip).</p>`, ['syncA']);
    check('Checkpoint: chips', '<p>Jack not plugged in yet. USB in.</p>', [
      'every chip: pin 14 = <b>3.3 V</b>, pin 7 = 0 V (meter, black probe on ground)',
      'both mid rails still <b>1.65 V</b>; after a minute no chip feels warm',
      'test bench → <b>Pico</b>: Connect; it says every switch is open. Flip a few switches by hand: the Pico answers (nothing to hear yet, the discs aren\'t in)'],
      { test: 'power' });

    // ================= 5. disc wires, last =================
    S('5', 'Disc wires', 'The discs are glued, so their wires are soldered on the plate, then each pair goes straight into its finished switch.');
    const dot = c => `<b style="color:${SWC[c]}">${c}</b>`;
    const lens = NL.DISC_CM.map((_, i) => { const w = NL.DISC_WIRE[i];
      return `<tr${w.flipped ? ' style="background:#3a2a10"' : ''}><td><b>${i + 1}</b></td><td>${dot(w.silver)}</td><td>${dot(w.brass)}</td><td>switch ${NL.HOME[i] + 1} (U${(NL.HOME[i] >> 2) + 1})${w.flipped ? ' · <b>swapped</b>' : ''}</td></tr>`; }).join('');
    step('The disc wires, as soldered', `<p>Your 20 Dec plate: two kinds of pair, 12 of each. ${dot('blue')} on the silver centre + ${dot('yellow')} on the brass rim, or ${dot('green')} on the silver + ${dot('red')} on the brass. <b>Disc 21 is the one done the other way round</b> (yellow on its silver, blue on its brass). Rule at the board: the silver wire goes into the switch strip, the brass wire into the ground rail beside it. So red and yellow (and disc 21's blue) are the <b>ground</b> wires here, whatever the colour says. Write the disc number on a bit of tape on each pair.</p>
      <table class="wl"><thead><tr><th>disc</th><th>silver → switch strip</th><th>brass → ground rail</th><th>goes to</th></tr></thead><tbody>${lens}</tbody></table>`);
    step('Solder them on the plate', `<p>Blue or green to the silver centre near its edge, yellow or red to the outer edge of the brass rim (done, 20 Dec). Scrape each spot clean, use flux and tin the wire first, then a hot, short touch: about 350–380 °C, <b>2–3 s</b>. The plate pulls heat out of the brass, and heat softens the superglue, so keep it short. Window open (warm superglue fumes sting). After each disc, press its edge: if it lifted, let it cool and re-glue.</p>`);
    step('Twist and measure', `<p>Twist each pair loosely, about one turn per 2 cm, leaving the last 3 cm at the board end apart. Then the multimeter on its 200 nF range across each pair's two ends: <b>21–39 nF</b> is normal, 0 or open = a bad joint. Write it on the tape.</p>`);
    const discsOn = ks => ks.map(k => discOfSw[k]).flatMap(i => [`lead${i + 1}s`, `lead${i + 1}b`]);
    step('Plug in the discs on U4–U6', `<p>Run the pairs off the plate's front edge, flat. Each disc's silver wire (blue or green; disc 21: yellow) goes into its switch strip, its brass wire (yellow or red; disc 21: blue) into the ground rail right beside it. Hover a wire in the 3D to see where it lands. Tape the bundle to the cardboard (not the plate) with a 2 cm slack loop.</p>`, discsOn(range(12, 24)));
    step('Plug in the discs on U1–U3', `<p>The same for the other twelve.</p>`, discsOn(range(0, 12)));
    step('Speaker and ear job wires', `<p>Blue: from the speaker disc's (disc 1) switch strip to board A's speaker column, and from the ear disc's (disc 14) strip to the EAR column. They run along the gap and straight across board C, on top of everything.</p>`,
      ['roleSPK', 'roleEAR']);
    // 20 Dec: the sync pin read 2.06 V instead of 1.65 V with everything in, jack in or out. Four meter touches split it.
    { const used = net.used || new Set();
      const freeRail = (r, n0) => { for (let d = 0; d < 25; d++) for (const n of [n0 + d, n0 - d]) if (n >= 1 && n <= 50 && !used.has(`B:${r}${n}`)) return `B:${r}${n}`; return `B:${r}${n0}`; };
      const freeStrip = (col, rows) => rows.map(r => `B:${r}${col}`).find(h => !used.has(h)) || `B:${rows[0]}${col}`;
      const probe = [
        { n: '−', hole: freeRail('TI', 24), black: true, text: '− BLACK probe: ground rail' },
        { n: '1', hole: freeRail('TO', 29), text: '1 · mid rail, far outer → 1.65' },
        { n: '2', hole: freeRail('BO', 40), text: '2 · mid rail, near outer → 1.65' },
        { n: '3', hole: freeRail('BI', 35), text: '3 · 3.3 V rail, near inner → 3.3' },
        { n: '4', hole: freeStrip(32, ['e', 'd', 'c', 'a', 'b']), text: '4 · sync node → 1.65' }];
      check('Probe the mid rail (fix, 20 Dec)', `<p><b>Why:</b> with everything plugged in, the Pico's sync pin reads <b>2.06 V</b> instead of 1.65 V, with the jack in or out. So something on the boards pushes it up. Four meter touches show where. Pico plugged in; the jack can stay in.</p>
        <p>Meter on DC volts (20 V range). <b>Black probe</b> into the hole marked <b>−</b> in the 3D (board B's ground rail) and keep it there. Then the <b>red probe</b> into each numbered hole, one at a time. Any free hole of the same rail works the same; the marked ones are just free and close together.</p>
        <p>What the numbers mean: 1 and 2 right but 4 high → the fault is in the little sync corner by the Pico. 1 and 2 high (about 2 V) → something pushes the whole mid rail up; we then pull wires one group at a time. 3 not 3.3 V → a power problem; unplug USB and tell me.</p>`, [
        'touch 1: far outer rail (mid) = ___ V (should be 1.65)', 'touch 2: near outer rail (mid) = ___ V (should be 1.65)',
        'touch 3: near inner rail (3.3 V) = ___ V (should be 3.3)', 'touch 4: sync node strip by the Pico = ___ V (should be 1.65)']);
      sec.steps[sec.steps.length - 1].probe = probe;
      // the Pico's tests (all switches closed -> 'mid' jumps to 3.24 V; mid-low resistor out -> rail stuck at 0.6 V) say
      // board B's ground rail is not joined to the Pico's ground: the chips get ground only through their control inputs
      const freeOn = (b, r, n0) => { for (let d = 0; d < 25; d++) for (const n of [n0 + d, n0 - d]) if (n >= 1 && n <= 50 && !used.has(`${b}:${r}${n}`)) return `${b}:${r}${n}`; return `${b}:${r}${n0}`; };
      const gw = net.wires.find(w => w.id === 'gndAB'), gb = /^B:TI(\d+)$/.exec(gw.to), ga = /^A:TO(\d+)$/.exec(gw.from);
      check('Fix: board B\'s ground (20 Dec)', `<p><b>Found it (Pico test):</b> board B's ground rail is <b>not joined to the Pico's ground</b>. With all switches closed the 'mid' rail jumps to 3.24 V, and with its top resistor out it sticks at 0.6 V: the chips are getting ground only through their control inputs, so everything on board B sits ~0.4–0.6 V high and the mid rail reads 2.06 V.</p>
        <p><b>The likely culprit, glowing in the 3D:</b> the <b>black wire from board A's ground rail</b> (far outer, printed −) <b>around the left end of board B into B's far inner rail</b> (ground, printed −). Its B end sits right where the disc ground wires crowd into the same rail. Check it is in the <b>inner</b> rail (blue line), not the outer one, and pushed fully in at both ends.</p>
        <p><b>Meter check</b> (Pico plugged in): black probe on board A's ground rail, red on board B's far inner rail (the two marked holes). <b>0.00 V</b> = A to B is fine (then the break is the Pico's black GND wire to board A). <b>~0.4–0.6 V</b> = this wire is the break. A spare black jumper from any free hole of A's ground rail to any free hole of B's far inner rail fixes it too.</p>`, [
        'meter: board A ground → board B far inner rail = ___ V (want 0.00)', 'the A→B black ground wire reseated (or a second one added)', 'Pico test: mid rail back to 1.65 V']);
      Object.assign(sec.steps[sec.steps.length - 1], { show: ['gndAB', 'picoGND'], probe: [
        { n: '−', hole: freeOn('A', 'TO', +ga[1] + 3), black: true, text: '− BLACK probe: board A ground rail' },
        { n: '+', hole: freeOn('B', 'TI', +gb[1] + 3), text: '+ RED probe: board B far inner rail → 0.00' }] });
      // the Pico's rise-time test (20 Dec, after the ground fix): GP14 charges like one disc (~30 nF), GP0 ~5x slower than the rest
      const g22 = net.wires.find(w => w.id === 'G22'), g3 = net.wires.find(w => w.id === 'G3');
      const m22 = /^B:([a-j])(\d+)$/.exec(g22.to), wrong22 = `B:${m22[1]}${+m22[2] + 1}`;
      check('Fix: GP14\'s blue wire, one column off (20 Dec)', `<p><b>Found by the Pico:</b> every control wire charges in ~40 µs except <b>GP14</b>, which takes ~1,100 µs, like one piezo disc on it. Its blue wire is in the strip one column to the right, the one that holds <b>disc 5's wire</b>, so switch 22 (disc 5's knob) has no control and the Pico drives disc 5 directly.</p>
        <p><b>Fix:</b> move the <b>board B end</b> of the glowing blue wire one column left, from the <span style="color:#ff6b6b"><b>red</b></span> marked hole (column ${+m22[2] + 1}) to the <span style="color:#3fdc6a"><b>green</b></span> one (column ${m22[2]}), on chip U6 at the right end of board B. The Pico end stays.</p>
        <p><b>Both wires here are blue.</b> The Pico's is a single solid blue wire from the Pico board; disc 5's is blue <b>twisted with yellow</b>, from the plate. Right: column ${m22[2]} = only the Pico's blue wire (plus the chip leg); column ${+m22[2] + 1} = disc 5's twisted blue (plus the chip leg and a 1 MΩ leg). Nothing from disc 5 in column ${m22[2]}.</p>`,
        ['blue GP14 wire moved to its green-marked hole', 'Pico re-test: GP14 charges like the others']);
      Object.assign(sec.steps[sec.steps.length - 1], { show: ['G22', 'lead5s'], probe: [
        { hole: g22.to, ok: true, text: 'GP14 blue wire goes HERE (U6 pin 5)' }, { hole: wrong22, bad: true, text: 'NOT here: disc 5\'s strip' }] });
      check('Check: GP0\'s green wire (20 Dec)', `<p>GP0 (switch 3, disc 15) charges about 5× slower than the other control wires: a loose or slightly-off contact. Press the <b>board B end</b> of the glowing green wire firmly into the <span style="color:#3fdc6a"><b>green</b></span> marked hole (U1's pin 6, at the left end of board B), not the strip either side of it.</p>`,
        ['green GP0 wire pressed in at its green-marked hole']);
      Object.assign(sec.steps[sec.steps.length - 1], { show: ['G3'], probe: [{ hole: g3.to, ok: true, text: 'GP0 green wire: HERE (U1 pin 6)' }] });
      // knob test (20 Dec): no knob changes anything and taps near disc 14 don't reach the mic -> the ear path is open somewhere
      const ear = net.wires.find(w => w.id === 'roleEAR'), cear = net.parts.find(p => p.id === 'Cear'), l14 = net.wires.find(w => w.id === 'lead14s');
      const colOf = h => +/(\d+)$/.exec(h)[1], freeIn = (b, col, rows) => rows.map(r => `${b}:${r}${col}`).find(h => !used.has(h)) || `${b}:${rows[0]}${col}`;
      const micCol = colOf(cear.pins.find(q => q.name === '+').hole), earCol = colOf(ear.to), ySide = /^B:([a-e])/.test(ear.from) ? 'abcde' : 'fghij';
      check('Probe the ear path (20 Dec)', `<p><b>Why:</b> the tone reached the laptop only as electrical leakage: no knob changes it, and taps right next to disc 14 (the ear) don't show up at all. So the ear's path is open somewhere: <b>disc 14 → its switch strip → blue ear wire → 100 µF → the jack's mic pin</b> (all glowing).</p>
        <p>Pico and jack plugged in. Meter on DC volts, <b>black probe on board A's ground rail</b>, red probe into each marked hole:</p>
        <p><b>1 · MIC column</b> (the 100 µF's + leg) should read <b>about 1.8–2.9 V</b>: the laptop's mic bias. 0 V means the jack's mic wire doesn't reach it.<br><b>2 · ear column</b> (the 100 µF's − leg, where the blue ear wire lands) should read <b>about 1.6 V</b>. 0 V or jumping around means the blue ear wire doesn't reach disc 14's switch strip.<br><b>3 · disc 14's switch strip</b> on board B should read <b>about 1.6 V</b>.</p>
        <p>Also look: <b>discs 5 and 14 both have blue + yellow pairs and both land in column ${colOf(l14.to)}</b> of board B, on opposite halves (disc 5 on the plate side, disc 14 on the Pico side with the blue ear wire). Make sure they weren't swapped while the GP14 wire was being moved.</p>`,
        ['1 · MIC column = ___ V (want 1.8–2.9)', '2 · ear column = ___ V (want ~1.6)', '3 · disc 14 strip = ___ V (want ~1.6)']);
      Object.assign(sec.steps[sec.steps.length - 1], { show: ['roleEAR', 'jackSLEEVE', 'lead14s', 'Cear'], probe: [
        { n: '−', hole: freeOn('A', 'TO', 40), black: true, text: '− BLACK probe: board A ground rail' },
        { n: '1', hole: freeIn('A', micCol, ['f', 'g', 'i']), text: '1 · MIC column → 1.8–2.9' },
        { n: '2', hole: freeIn('A', earCol, ['f', 'g', 'j']), text: '2 · ear column → ~1.6' },
        { n: '3', hole: freeIn('B', colOf(ear.from), [...ySide].reverse()), text: '3 · disc 14 strip → ~1.6' }] });
      // 20 Dec, after the jack was pushed in: ear path live (closing switch 24 drops it 18-28 dB, taps near disc 14 come through
      // ~45 dB up) but clicks into the speaker disc give only instant wire leakage, no plate ringing -> disc 1 isn't driven
      const spk = net.wires.find(w => w.id === 'roleSPK'), l1 = net.wires.find(w => w.id === 'lead1s'), l1b = net.wires.find(w => w.id === 'lead1b');
      check('Fix: the speaker disc (1) isn\'t driven (20 Dec)', `<p><b>Found by the laptop:</b> the ear works (taps next to disc 14 come through loud) and the plate carries sound (taps next to disc 1 reach the ear too). But clicks sent to the speaker disc arrive only as instant wire leakage, with no ringing through the plate: <b>disc 1 isn't being shaken</b>. The laptop's signal reaches disc 1's switch strip (closing its switch loads it), so the break is <b>disc 1's own wire</b>.</p>
        <p><b>Check, glowing in the 3D:</b> disc 1's <b>blue wire</b> (twisted with yellow) must go into the <span style="color:#3fdc6a"><b>green</b></span> marked hole on board B: the <b>same strip as the speaker job wire's end</b> (the red wire from board A), on the Pico-side half. Push it fully in. Then look at <b>disc 1 itself</b>: the blue wire's solder on the silver centre must be solid (tug gently). Its yellow goes to the ground rail.</p>`,
        ['disc 1 blue wire in the green-marked strip, pushed in', 'disc 1 silver solder joint solid', 'laptop re-test: clicks ring through the plate']);
      Object.assign(sec.steps[sec.steps.length - 1], { show: ['lead1s', 'lead1b', 'roleSPK'], probe: [
        { hole: l1.to, ok: true, text: 'disc 1 blue wire: HERE' }, { hole: spk.from, ok: true, text: 'speaker job wire end (same strip)' }] }); }
    check('Checkpoint: first sound', '<p>Pico plugged in <b>first</b>, then the jack into the laptop, volume 30%, Windows sound enhancements off for the mic.</p>', [
      'meter: every disc\'s switch strip = 1.65 V; board A\'s MIC column ≈ 1.8–2.9 V; SPK column = 0 V',
      'test bench → <b>First sound</b>: a 3 kHz tone goes in at the speaker disc and comes out of the ear disc well above the noise'], { test: 'sound' });
    check('Checkpoint: all 22 knobs', '<p>Same setup, Pico connected to the test bench.</p>', [
      'test bench → <b>Knobs</b> with all six chips: each knob changes the sound clearly more than the sound changes by itself. A failing knob points at its white wire, its disc\'s two wires or its chip'],
      { test: 'knobs', chips: [0, 1, 2, 3, 4, 5] });
    check('Checkpoint: sync', '', ['test bench → <b>Sync</b>: the Pico counts the clicks the laptop plays (10 of 10)'], { test: 'sync' });

    // ================= 6. knobs that follow b =================
    S('6', 'Knobs that follow b (a × b)', `Turns four knobs (discs ${B_DISCS.map(i => i + 1).join(', ')}) into knobs driven by a second signal, b, from the laptop's right channel. Their switches stay open from now on.`);
    step('b feed and battery', `<p>On board A: the b 100 µF (+ toward the b side) and the blue wire to the b rail; the 2 × AA holder on the left, red to the far <b>inner</b> rail (+3 V, printed +), black to the far <b>outer</b> rail (ground, printed −). Cells in only for this section's test.</p>`, ['Cb', 'bfeed', 'AA']);
    const bParts = B_DISCS.flatMap(i => [`Rbias${i + 1}`, `D${i + 1}`, `bridge${i + 1}`, `Rb${i + 1}`]);
    step('A slot per b-knob', `<p>Per b-knob, in its own column on board A: <b>47 kΩ</b> (yellow-violet-orange) from the +3 V rail, a diode to ground (band at the ground rail), a short blue bridge across the gap and <b>47 kΩ</b> to the b rail. (As built, 20 Dec: the design said 4.7 kΩ for the first five slots; yours are all 47 kΩ.)</p>`, bParts);
    step('b job wires', `<p>Blue, from each b-knob's switch strip on board B to its slot on board A.</p>`, B_DISCS.map(i => `roleB${i + 1}`));
    check('Checkpoint: a × b', '', ['meter, cells in: each b slot ≈ 0.5–0.6 V (sim: 0.57)', 'test bench → <b>a × b</b>: new tones appear at 3000 ± 200 Hz when b plays; pull one diode and that knob\'s share disappears'],
      { test: 'ab', b: B_DISCS });
    // 21 Dec: the ear stopped hearing after the section 6 build + re-plugging (disc 14's joint was loose; still deaf after the
    // re-solder). A cross-check view: the ear chain lit hole by hole, and every part and wire in board A's jack corner listed.
    { const inCorner = h => { let m = /^A:([a-j])(\d+)$/.exec(h || ''); if (m) return +m[2] >= 34; m = /^A:(TO|TI|BI|BO)(\d+)$/.exec(h || ''); return !!m && LY.railCol('A', +m[2]) >= 34; };
      const corner = [...net.parts.filter(p => (p.pins || []).some(q => inCorner(q.hole))), ...net.wires.filter(w => inCorner(w.from) || inCorner(w.to))];
      const ids = corner.map(x => x.id).concat(['lead14s', 'lead14b']);
      const row = x => x.pins ? `<tr><td><b>${x.id}</b></td><td>${x.value || x.kind}</td><td colspan="2">${x.pins.filter(q => q.hole).map(q => (x.kind === 'ecap' ? q.name + ' ' : x.kind === 'trrs' ? q.name + ' ' : '') + hole(q.hole)).join(' · ')}</td></tr>`
        : `<tr><td><b>${x.id}</b></td><td><span style="color:${SWC[x.color] || '#ccc'}">●</span> ${x.color}</td><td>${hole(x.from)}</td><td>${hole(x.to)}</td></tr>`;
      const ear = net.wires.find(w => w.id === 'roleEAR'), cear = net.parts.find(p => p.id === 'Cear'), sl = net.wires.find(w => w.id === 'jackSLEEVE'), l14 = net.wires.find(w => w.id === 'lead14s');
      const jk = net.parts.find(p => p.id === 'jack'), slPin = jk.pins.find(q => q.name === 'SLEEVE').hole;
      check('Cross-check: the ear lane and the jack corner (21 Dec)', `<p><b>The ear's chain, in order</b> (glowing, a green marker on every hole):</p>
        <ol><li>disc 14's silver wire → ${hole(l14.to)}</li><li>ear wire: ${hole(ear.from)} → ${hole(ear.to)}</li>
        <li>ear 100 µF: − ${hole(cear.pins.find(q => q.name === '-').hole)}, + ${hole(cear.pins.find(q => q.name === '+').hole)} (stripe = − side)</li>
        <li>mic wire: ${hole(sl.from)} → ${hole(sl.to)}</li><li>the breakout's SLEEVE pin: ${hole(slPin)}</li></ol>
        <p>Each arrow joins two holes in the <b>same 5-hole strip</b> as the next part. A leg or wire end one column off breaks the chain.</p>
        <p><b>Everything in board A's jack corner</b> (columns 34–61), so you can tick off each hole; nothing else should be in these strips. Wire colours are the design's; yours may differ.</p>
        <table class="wl"><thead><tr><th>item</th><th>what</th><th>from</th><th>to</th></tr></thead><tbody>${corner.map(row).join('')}</tbody></table>`,
        ['every hole in the ear chain matches', 'nothing extra (no stray leg or wire) in columns 34–61 of board A', 'laptop re-test: taps next to disc 14 heard']);
      Object.assign(sec.steps[sec.steps.length - 1], { show: ids, quiet: true, probe: [
        { hole: l14.to, ok: true, text: '1 disc 14 wire' }, { hole: ear.from, ok: true, text: '2 ear wire (B end)' }, { hole: ear.to, ok: true, text: '2 ear wire (A end)' },
        { hole: cear.pins.find(q => q.name === '-').hole, ok: true, text: '3 100 µF −' }, { hole: cear.pins.find(q => q.name === '+').hole, ok: true, text: '3 100 µF +' },
        { hole: sl.to, ok: true, text: '4 mic wire (to 100 µF)' }, { hole: sl.from, ok: true, text: '4 mic wire (from SLEEVE)' }] }); }
    // 21 Dec: the b lane, laptop right channel -> b rail -> each b-knob slot. b crosses board A's split rail (bfeed lands on the
    // right half of the near outer rail, the slots take b from its left half): the rail jumper is part of the path.
    { const W = id => net.wires.find(w => w.id === id), Pt = id => net.parts.find(p => p.id === id);
      const r1 = W('jackRING1'), cb = Pt('Cb'), bf = W('bfeed'), sj = W('splitABO'), jk = Pt('jack'), r1pin = jk.pins.find(q => q.name === 'RING1').hole;
      const slots = B_DISCS.map(i => ({ d: i + 1, rb: Pt(`Rb${i + 1}`), br: W(`bridge${i + 1}`), dd: Pt(`D${i + 1}`), rbias: Pt(`Rbias${i + 1}`), job: W(`roleB${i + 1}`) }));
      const leg = (p, n) => p.pins.find(q => q.name === n).hole;
      const slotRows = slots.map(o => `<tr><td><b>disc ${o.d}</b></td><td>47 kΩ ${hole(leg(o.rb, '2'))} → ${hole(leg(o.rb, '1'))}</td><td>bridge ${hole(o.br.to)} → ${hole(o.br.from)}</td><td>diode + ${hole(leg(o.dd, 'A'))} (band → ${hole(leg(o.dd, 'K'))}); 47 kΩ from +3 V ${hole(leg(o.rbias, '1'))} → ${hole(leg(o.rbias, '2'))}; job wire ${hole(o.job.from)} → ${hole(o.job.to)}</td></tr>`).join('');
      check('Cross-check: the b lane (21 Dec)', `<p><b>b's path, in order</b> (glowing, green markers on the holes): the laptop's <b>right channel</b> → the breakout's RING1 pin → b 100 µF → the <b>b rail</b> (board A's near outer rail, printed +) → <b>across the middle of the board</b> → each slot's 47 kΩ → blue bridge → the slot's diode / job wire.</p>
        <ol><li>RING1 pin: ${hole(r1pin)}</li><li>RING1 wire: ${hole(r1.from)} → ${hole(r1.to)}</li>
        <li>b 100 µF: − ${hole(leg(cb, '-'))}, + ${hole(leg(cb, '+'))} (stripe = − side, toward RING1)</li>
        <li>b feed wire: ${hole(bf.from)} → ${hole(bf.to)}</li>
        <li><b>the rail jumper across the middle gap</b> of that same near outer rail: ${hole(sj.from)} → ${hole(sj.to)}. Your rails are split in the middle; the feed lands on the right half and the slots are on the left half, so <b>without this jumper b never reaches the slots</b>.</li></ol>
        <p><b>Each slot</b> (left end of board A):</p><table class="wl"><thead><tr><th>slot</th><th>from the b rail</th><th>across the gap</th><th>the rest of the slot</th></tr></thead><tbody>${slotRows}</tbody></table>
        <p>Also: the battery holder's switch ON, one cell, the empty slot bridged.</p>`,
        ['RING1 → b 100 µF → b feed holes match', 'the near outer rail jumper across the middle is in, both ends', 'each slot: 47 kΩ from the b rail, bridge across, diode and job wire'],
        { test: 'ab', b: B_DISCS });
      Object.assign(sec.steps[sec.steps.length - 1], { show: ['jackRING1', 'Cb', 'bfeed', 'splitABO', ...slots.flatMap(o => [o.rb.id, o.br.id, o.dd.id, o.rbias.id, o.job.id])], quiet: true, probe: [
        { hole: r1pin, ok: true, text: '1 RING1 pin' }, { hole: r1.to, ok: true, text: '2 RING1 wire end' }, { hole: leg(cb, '-'), ok: true, text: '3 b 100 µF −' }, { hole: leg(cb, '+'), ok: true, text: '3 b 100 µF +' },
        { hole: bf.from, ok: true, text: '4 b feed' }, { hole: bf.to, ok: true, text: '4 b feed → b rail' }, { hole: sj.from, ok: true, text: '5 rail jumper' }, { hole: sj.to, ok: true, text: '5 rail jumper' },
        ...slots.map(o => ({ hole: leg(o.rb, '1'), ok: true, text: `disc ${o.d}: 47 kΩ / bridge` }))] }); }
    // 21 Dec: shorting the 4 b-discs moves the ringing 3.7%, so a working b swing would give clear sidebands; none -> is b at the
    // b rail at all? A temporary probe: the Pico's spare analog pin GP28 reads the b rail through 47k.
    { const g = NL.picoFreeHole(NL.GP_PIN[28], 0), gp = `C:${g.row}${g.col}`;
      check('Probe b with the Pico (temporary, 21 Dec)', `<p><b>Why:</b> shorting the four b-discs changes the plate's ringing by ~3.7%, so if b were really swinging them, a × b would show clearly. It doesn't, so the question is whether <b>b reaches the b rail at all</b>. The Pico's spare analog pin <b>GP28</b> can read it directly.</p>
        <ol><li>A <b>jumper wire</b> from the Pico board hole ${hole(gp)} (GP28) to board A hole ${hole('A:a13')}.</li>
        <li>A spare <b>47 kΩ</b> from ${hole('A:c13')} (same strip) to the <b>b rail</b>: ${hole('A:BO10')}. The 47 kΩ protects the Pico pin from b's negative swings.</li></ol>
        <p>Then say "check": the laptop plays b and the Pico reports how much of it is on the b rail. Remove both afterwards (or keep them: GP28 is spare).</p>`,
        ['jumper Pico GP28 → A a13', '47 kΩ A c13 → b rail', 'Pico reads b on the rail']);
      Object.assign(sec.steps[sec.steps.length - 1], { show: ['bfeed', 'splitABO'], quiet: true, probe: [
        { hole: gp, ok: true, text: 'jumper start: Pico GP28' }, { hole: 'A:a13', ok: true, text: 'jumper end' }, { hole: 'A:c13', ok: true, text: '47 kΩ leg 1' }, { hole: 'A:BO10', ok: true, text: '47 kΩ leg 2 → b rail' }] }); }
    // 21 Dec: the capability run ranked the grips; the strongest discs not yet b-knobs are 12, 6 and 22
    S('7', 'Three more b-knobs (discs 12, 6, 22)', `The grip ranking (21 Dec) put discs 12, 6 and 22 just behind the four b-knobs you have. Turning them into b-knobs too gives b seven discs to squeeze instead of four, so a × b gets stronger. The same slot as before, in the next three free columns of board A, and one job wire each.`);
    step('Three more slots on board A', `<p>Exactly like your four, in columns <b>${B_DISCS2.map(i => NL.buildNetlist(ROLES_B, 'full').slot[i]).sort((x, y) => x - y).join(', ')}</b> (left end of board A, right after the four you have): per slot a <b>47 kΩ</b> from the +3 V rail, a <b>diode</b> to the ground rail (band at the rail), a short <b>blue bridge</b> across the gap and a <b>47 kΩ</b> to the b rail. Battery off while you build.</p>`,
      B_DISCS2.flatMap(i => [`Rbias${i + 1}`, `D${i + 1}`, `bridge${i + 1}`, `Rb${i + 1}`]));
    step('Three more b job wires', `<p>One wire each, from the disc's <b>switch strip on board B</b> to its new slot on board A (hover a wire to see both holes). The disc's own two wires stay where they are; its Pico switch just stays open from now on.</p>`, B_DISCS2.map(i => `roleB${i + 1}`));
    check('Checkpoint: seven b-knobs', '<p>Battery on (one cell), Pico and jack plugged in.</p>', [
      'laptop: closing each new b-disc\'s switch drags the mid rail down (diode + job wire connected), like the first four',
      'laptop: a × b with seven b-knobs, compared with the four (sideband at 2.8 kHz and 5.8 kHz)'], { test: 'ab', b: [...B_DISCS, ...B_DISCS2] });

    // flatten + index
    const flat = []; sections.forEach(s => s.steps.forEach(st => { st.section = s.id; st.index = flat.length; flat.push(st); }));
    const stepOf = new Map();
    flat.forEach(st => st.items.forEach(id => { if (stepOf.has(id)) throw new Error('steps: item twice ' + id); stepOf.set(id, st.index); }));
    const firstB = flat.findIndex(st => st.section === '6');
    const rolesAt = k => (k >= firstB ? ROLES_B : ROLES).slice();
    // every netlist part and wire is placed exactly once (discs come in with 'discs')
    const missing = [...net.parts.filter(p => p.kind !== 'disc').map(p => p.id), ...net.wires.map(w => w.id)].filter(id => !stepOf.has(id));
    if (missing.length) throw new Error('steps: never placed: ' + missing.join(' '));
    // wires that have to tuck under one laid in an earlier step: the step says so
    const tucks = crossings.filter(c => stepOf.get(c.lo) > stepOf.get(c.hi));
    tucks.forEach(c => { const st = flat[stepOf.get(c.lo)]; (st.tucks = st.tucks || []).push(c); });
    return { sections, flat, stepOf, rolesAt, net, routes, tucks, describe: id => describe(id, net, routes), ROLES, ROLES_B, B_DISCS };
  }

  const api = { build, ROLES, ROLES_B, B_DISCS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.STEPS = api;
})(typeof window !== 'undefined' ? window : globalThis);
