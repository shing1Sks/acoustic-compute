// Audit the build netlist (netlist.js): holes, connectivity, floating inputs, shorts, then an ngspice run of the
// WHOLE wiring (DC operating point + a transient with the Pico flipping knobs and the laptop playing).
// node check_build.js            -> prints a report, writes check_report.json
const fs = require('fs'), path = require('path'), os = require('os'), { execFileSync } = require('child_process');
const NL = require('./netlist.js');
const NG = process.env.NGSPICE || 'ngspice_con';   // ngspice's console binary (set NGSPICE to its full path if it is not on PATH)
const C0 = 30e-9;                          // 35 mm buzzer disc: 21 / 30 / 39 nF (CUI CEB-35D26)

function defaultRoles() {
  const r = Array(24).fill('off'); r[0] = 'speaker'; r[13] = 'ear';
  r.forEach((x, i) => { if (x === 'off') r[i] = i % 3 === 0 ? 'on' : i % 7 === 2 ? 'b' : 'off'; });
  return r;
}

function holeNode(h, split = true) {        // physical hole -> electrical strip/rail (split: the user's split 830 rails)
  const m = /^([ABC]):([a-j])(\d+)$/.exec(h);
  if (m) {
    const [, b, row, col] = m, c = +col, max = b === 'C' ? 30 : 63;
    if (c < 1 || c > max) return { err: `column out of range ${h}` };
    return { node: `${b}.${'abcde'.includes(row) ? 'N' : 'F'}${c}` };
  }
  const r = /^([ABC]):(TO|TI|BI|BO)(\d+)$/.exec(h);
  // the user's 830 boards (A, B) have SPLIT rails (found 20 Dec): holes 1-25 and 26-50 are separate until a wire joins them
  if (r) { const n = +r[3], max = r[1] === 'C' ? 25 : 50; if (n < 1 || n > max) return { err: `rail hole out of range ${h}` }; return { node: `${r[1]}.${r[2]}${split && r[1] !== 'C' && n > 25 ? '.R' : ''}` }; }
  return { node: h };                      // off-board endpoint (disc pad, jack pad, toggle lug)
}

// ---- independent facts, from datasheets and a real board, not from netlist.js ----
// Board B's rails (19 Dec, from the user's board, printed + - + - north to south): far outer TO = MID, far inner TI = GND,
// near inner BI = 3V3, near outer BO = MID. Board A (printed - + - + north to south): TO = GND, TI = +3 V, BI = GND, BO = b.
// Real breadboard, column numbers running left to right: rows a-e are the NEAR half.
// DIP-14 face up, notch RIGHT (the chip turned half a turn from the datasheet drawing): pins 1-7 along the far side
// right->left, pins 8-14 along the near side left->right. c0 = the chip's leftmost column.
const CHIP_EXPECT = (c0, p) => p <= 7 ? `f${c0 + 7 - p}` : `e${c0 + p - 8}`;
// Pico face up, USB pointing left (toward column 1): pins 1-20 along the near side left->right, 21-40 far side right->left.
const PICO_EXPECT = (c1, p) => p <= 20 ? `c${c1 + p - 1}` : `h${c1 + 40 - p}`;
// Pico pin roles (Raspberry Pi Pico datasheet, pinout)
const PICO_ROLE = { 3: 'GND', 8: 'GND', 13: 'GND', 18: 'GND', 23: 'GND', 28: 'GND', 33: 'AGND', 38: 'GND', 30: 'RUN', 35: 'ADC_VREF', 36: '3V3', 37: '3V3_EN', 39: 'VSYS', 40: 'VBUS' };
const PICO_GPIO = {}; { const gp = [0, 1, null, 2, 3, 4, 5, null, 6, 7, 8, 9, null, 10, 11, 12, 13, null, 14, 15, 16, 17, null, 18, 19, 20, 21, null, 22, null, 26, 27, null, 28];
  gp.forEach((g, k) => { if (g != null) PICO_GPIO[g] = k + 1; }); }
// 74HC4066 (TI SN74HC4066 datasheet): switch k: [Y, Z, control]
const HC_SW = [[1, 2, 13], [4, 3, 5], [8, 9, 6], [11, 10, 12]];

function audit(roles, stage) {
  const net = NL.buildNetlist(roles, stage), errs = [...net.notes], warns = [];
  // union-find
  const P = new Map(); const f = x => { if (!P.has(x)) P.set(x, x); while (P.get(x) !== x) { P.set(x, P.get(P.get(x))); x = P.get(x); } return x; };
  const u = (a, b) => P.set(f(a), f(b));
  const nodeOf = h => { const r = holeNode(h, stage === 'full'); if (r.err) errs.push(r.err); return r.node; };
  // pin -> node
  const pin = {};
  for (const p of net.parts) for (const q of p.pins || []) pin[`${p.id}.${q.name}`] = nodeOf(q.hole);
  if (stage === 'full') for (let k = 1; k <= 40; k++) { const h = NL.picoPinHole(k); pin[`pico.${k}`] = nodeOf(`C:${h.row}${h.col}`); }
  for (const w of net.wires) u(nodeOf(w.from), nodeOf(w.to));
  if (stage === 'dayone') {                // toggles: every back lug on one bare bus; lever 'joined' links middle to back
    for (let k = 1; k <= 10; k++) u(`toggle${k}:back`, 'toggle1:back');
    net.wires.filter(w => w.toggle != null).forEach(w => { if (roles[w.disc] === 'off') u(`toggle${w.toggle + 1}:middle`, 'toggle1:back'); });
  }
  // disc pads: silver/brass are the two ends of the disc
  const N = x => f(x);
  const same = (a, b, what) => { if (N(a) !== N(b)) errs.push(`NOT CONNECTED: ${what}`); };
  const diff = (a, b, what) => { if (N(a) === N(b)) errs.push(`SHORT: ${what}`); };
  const GND = 'A.TO';
  // the jack: day one = its soldered leads (off-board pads); full = the breakout's header plugged into board A (19 Dec)
  const J = name => pin[`jack.${name}`] || `jack:${name}`;
  same('A.TO', 'A.BI', 'board A ground rails');
  if (stage === 'full') for (const bd of ['A', 'B']) for (const r of ['TO', 'TI', 'BI', 'BO']) same(`${bd}.${r}`, `${bd}.${r}.R`, `board ${bd} ${r} rail: left and right halves joined across the split`);
  same(J('RING2'), GND, 'jack ground');
  // board A function columns per stage (design inputs, documented in netlist.js)
  const T = stage === 'dayone'
    ? { TIP: 'A.F51', SPK: 'A.F53', SPKD: 'A.F53', EAR: 'A.F55', MIC: 'A.F57', R: 'A.F59', BOUT: 'A.F61' }
    : { TIP: 'A.F36', SPK: 'A.F38', SPKD: 'A.F40', EAR: 'A.F44', MIC: 'A.F46', R: 'A.F50', BOUT: 'A.F52' };
  // where each disc's silver lead must land: day one = its board-A column; full = its OWN switch's Y strip (datasheet pin table)
  const swY = k => pin[`U${(k >> 2) + 1}.${HC_SW[k & 3][0]}`];
  const discNode = i => stage === 'dayone' ? `A.F${NL.DISC_COL(i)}` : swY(NL.HOME[i]);
  same(J('TIP'), T.TIP, 'jack tip column'); same(pin['Rspk.1'], T.TIP, 'speaker resistor from tip'); same(pin['Rspk.2'], T.SPK, 'speaker resistor -> SPK');
  if (stage === 'full') { same(pin['Rspk2.1'], T.TIP, 'second speaker resistor from tip (parallel)'); same(pin['Rspk2.2'], T.SPK, 'second speaker resistor -> SPK (parallel)'); }
  if (stage === 'full') { same(pin['Cspk.-'], T.SPK, 'speaker cap - on SPK'); same(pin['Cspk.+'], T.SPKD, 'speaker cap + on the disc side'); }
  same(J('SLEEVE'), T.MIC, 'jack sleeve -> MIC column'); same(J('RING1'), T.R, 'jack ring 1 -> R column');
  same(pin['Cear.-'], T.EAR, 'ear cap - leg on EAR'); same(pin['Cear.+'], T.MIC, 'ear cap + leg on MIC');
  if (stage === 'dayone') { same(pin['Rear.1'], T.EAR, 'ear bleed on EAR'); same(pin['Rear.2'], GND, 'ear bleed to ground'); }
  same(pin['Cb.-'], T.R, 'b cap on R'); same(pin['Cb.+'], T.BOUT, 'b cap + on b side'); same(T.BOUT, 'A.BO', 'b side -> b rail');
  same(pin['AA.+'], 'A.TI', 'battery +'); same(pin['AA.-'], GND, 'battery -');
  const bNode = i => stage === 'dayone' ? discNode(i) : (net.slot[i] != null ? `A.F${net.slot[i]}` : null);
  roles.forEach((r, i) => {
    const col = discNode(i);
    same(`plate:disc${i + 1}.silver`, col, `disc ${i + 1} silver lead`);
    same(`plate:disc${i + 1}.brass`, GND, `disc ${i + 1} brass lead`);
    if (r === 'speaker') same(col, T.SPKD, `speaker disc ${i + 1} -> speaker column`);
    if (r === 'ear') same(col, T.EAR, `ear disc ${i + 1} -> EAR`);
    if (r === 'b') { const bn = bNode(i); if (!bn) { errs.push(`b-knob disc ${i + 1} has no slot`); return; }
      same(col, bn, `b-knob disc ${i + 1} -> its slot`);
      same(pin[`Rbias${i + 1}.2`], bn, `b-knob ${i + 1} bias`); same(pin[`Rbias${i + 1}.1`], 'A.TI', `b-knob ${i + 1} bias to +3V`);
      same(pin[`D${i + 1}.A`], bn, `b-knob ${i + 1} diode anode`); same(pin[`D${i + 1}.K`], GND, `b-knob ${i + 1} diode cathode`);
      same(pin[`Rb${i + 1}.1`], bn, `b-knob ${i + 1} b resistor (via bridge)`); same(pin[`Rb${i + 1}.2`], 'A.BO', `b-knob ${i + 1} b rail`); }
    if (r === 'off' && stage === 'dayone') { const t = net.wires.find(w => w.toggle != null && w.disc === i); if (!t) same(col, GND, `day-one knob ${i + 1} off -> ground jumper`); }
  });
  // distinct nets that must never merge
  const keyNets = { '+3V bias': 'A.TI', GND, 'b rail': 'A.BO', TIP: T.TIP, SPK: T.SPK, EAR: T.EAR, MIC: T.MIC, R: T.R };
  if (stage === 'full') Object.assign(keyNets, { SPKD: T.SPKD, '3V3': 'B.BI', MID: 'B.TO' });
  const kn = Object.entries(keyNets);
  for (let a = 0; a < kn.length; a++) for (let b = a + 1; b < kn.length; b++) diff(kn[a][1], kn[b][1], `${kn[a][0]} and ${kn[b][0]}`);
  const cols = roles.map((_, i) => discNode(i));
  const grounded = i => stage === 'dayone' && roles[i] === 'off';      // day one: an 'off' knob is MEANT to sit on ground
  for (let a = 0; a < 24; a++) for (let b = a + 1; b < 24; b++) if (!(grounded(a) && grounded(b))) diff(cols[a], cols[b], `disc ${a + 1} and disc ${b + 1} columns`);
  const allowed = (i, nm) => (roles[i] === 'speaker' && (stage === 'dayone' ? nm === 'SPK' : nm === 'SPKD')) || (roles[i] === 'ear' && nm === 'EAR') || (grounded(i) && nm === 'GND');
  for (let a = 0; a < 24; a++) for (const [nm, nd] of kn) if (!allowed(a, nm)) diff(cols[a], nd, `disc ${a + 1} column and ${nm}`);
  if (stage === 'dayone') roles.forEach((r, i) => { if (r === 'off') same(cols[i], GND, `day-one off knob ${i + 1} reaches ground (jumper or toggle)`); });

  if (stage === 'full') {
    same('B.TO', 'B.BO', 'MID rails linked'); same(GND, 'B.TI', 'board B ground'); same(pin['pico.38'], GND, 'Pico GND');
    same(pin['pico.36'], 'B.BI', 'Pico 3V3 -> board B 3V3 rail');
    same(pin['Rmid1.1'], 'B.BI', 'mid divider top'); same(pin['Rmid1.2'], 'B.BO', 'mid divider -> MID');
    same(pin['Rmid2.1'], 'B.TO', 'mid divider -> MID (bottom)'); same(pin['Rmid2.2'], GND, 'mid divider bottom');
    same(pin['Cmid.+'], 'B.TO', 'MID cap +'); same(pin['Cmid.-'], GND, 'MID cap -');
    same(pin['Csync.-'], T.SPK, 'sync cap - on SPK'); same(pin['Csync.+'], pin['Rsync.1'], 'sync node'); same(pin['Rsync.2'], 'B.TO', 'sync bias to MID'); same(pin['Rser.1'], pin['Csync.+'], 'series 10k on the sync node');
    for (let n = 1; n <= 6; n++) { same(pin[`U${n}.14`], 'B.BI', `U${n} VCC`); same(pin[`U${n}.7`], GND, `U${n} GND`); }
    for (let n = 1; n <= 6; n++) { same(pin[`Cdec${n}.1`], pin[`U${n}.14`], `Cdec${n} on U${n} pin 14`); same(pin[`Cdec${n}.2`], pin[`U${n}.7`], `Cdec${n} on U${n} pin 7`); }
    same(pin['Cdec9.1'], pin['pico.36'], 'Cdec9 on Pico 3V3'); same(pin['Cdec9.2'], pin['pico.38'], 'Cdec9 on Pico GND');
    same(pin['Cdec7.1'], 'B.TO', 'Cdec7 MID'); same(pin['Cdec7.2'], GND, 'Cdec7 GND'); same(pin['Cdec8.1'], 'B.TO', 'Cdec8 MID'); same(pin['Cdec8.2'], GND, 'Cdec8 GND');
    // every disc has exactly one switch of its own (24 discs, 24 switches)
    if (new Set(NL.HOME).size !== 24) errs.push('HOME table does not give every disc its own switch');
    // orientation: every chip pin where a real face-up, notch-right DIP puts it
    for (const p of net.parts.filter(q => q.kind === 'hc4066')) {
      const c0 = Math.min(...p.pins.map(q => +/\d+$/.exec(q.hole)[0]));
      p.pins.forEach(q => { if (q.hole !== `B:${CHIP_EXPECT(c0, +q.name)}`) errs.push(`ORIENTATION ${p.id} pin ${q.name} at ${q.hole}, a real notch-right chip puts it at B:${CHIP_EXPECT(c0, +q.name)}`); });
      if (p.pins[0].hole[2] !== 'f') errs.push(`ORIENTATION ${p.id}: pin 1 must be in the far half (notch right)`);
    }
    { const c1 = NL.picoPinHole(1).col;
      for (let k = 1; k <= 40; k++) { const h = NL.picoPinHole(k); if (`${h.row}${h.col}` !== PICO_EXPECT(c1, k)) errs.push(`ORIENTATION Pico pin ${k} at ${h.row}${h.col}, face-up USB-left puts it at ${PICO_EXPECT(c1, k)}`); } }
    // pin roles from the datasheet table: what lands on each Pico pin
    const roleOf = nd => { for (let k = 1; k <= 40; k++) if (N(pin[`pico.${k}`]) === nd) return k; return null; };
    const pk3 = roleOf(N('B.BI')); if (PICO_ROLE[pk3] !== '3V3') errs.push(`board B 3V3 rail is on Pico pin ${pk3} (${PICO_ROLE[pk3] || 'GPIO'}), must be 36 (3V3 OUT)`);
    for (const w of net.wires.filter(w => w.gp != null)) { const k = roleOf(N(nodeOf(w.from))); if (k !== PICO_GPIO[w.gp]) errs.push(`wire ${w.id} meant for GP${w.gp} lands on Pico pin ${k} (${PICO_ROLE[k] || 'GP?'}), datasheet says pin ${PICO_GPIO[w.gp]}`); }
    { const k = roleOf(N(pin['Rser.2'])); if (k !== PICO_GPIO[26]) errs.push(`sync lands on Pico pin ${k}, GP26 is pin ${PICO_GPIO[26]}`); }
    for (const [k, r] of Object.entries(PICO_ROLE)) if (['RUN', '3V3_EN', 'VSYS', 'VBUS', 'ADC_VREF'].includes(r)) { const nd = N(pin[`pico.${k}`]);
      if ([...net.wires].some(w => N(nodeOf(w.from)) === nd || N(nodeOf(w.to)) === nd)) errs.push(`something is wired to Pico ${r} (pin ${k})`); }
    // the 24 switches (datasheet pin table): Z to MID, bleed on Y, control from its own GPIO, its own disc in Y
    const gpNodes = new Set();
    for (let k = 0; k < 24; k++) {
      const n = (k >> 2) + 1, [py, pz, pe] = HC_SW[k & 3];
      const Y = pin[`U${n}.${py}`], Z = pin[`U${n}.${pz}`], E = pin[`U${n}.${pe}`], gp = NL.GP_SW(k);
      same(Z, 'B.TO', `switch ${k + 1} Z -> MID`);
      same(pin[`Rbl${k + 1}.1`], Y, `bleed ${k + 1} on Y`); same(pin[`Rbl${k + 1}.2`], 'B.TO', `bleed ${k + 1} to MID`);
      if (!PICO_GPIO[gp]) errs.push(`switch ${k + 1} wants GP${gp}, which the Pico header does not have`);
      else { same(E, pin[`pico.${PICO_GPIO[gp]}`], `switch ${k + 1} control <- GP${gp}`); const nd = N(pin[`pico.${PICO_GPIO[gp]}`]); if (gpNodes.has(nd)) errs.push(`GPIO shared by switch ${k + 1}`); gpNodes.add(nd); }
      const i = net.discOfSw[k]; same(Y, `plate:disc${i + 1}.silver`, `switch ${k + 1} Y holds disc ${i + 1}`);
    }
    // a knob (on/off) touches nothing on board A; its switch is one the firmware may flip
    roles.forEach((r, i) => { if (r !== 'on' && r !== 'off') return; const nd = N(`plate:disc${i + 1}.silver`);
      if (!net.knobSw.includes(NL.HOME[i])) errs.push(`knob disc ${i + 1}: its switch is not in the flip list`);
      for (const [nm, x] of Object.entries(T)) if (N(x) === nd) errs.push(`knob disc ${i + 1} is wired to board A ${nm}`); });
    for (const k of net.knobSw) { const r = roles[net.discOfSw[k]]; if (r !== 'on' && r !== 'off') errs.push(`switch ${k + 1} is in the flip list but its disc is a ${r}`); }
    for (const p of [3, 8, 13, 18, 23, 28, 33, 38]) diff(pin[`pico.${p}`], 'B.BI', `Pico GND pin ${p} and 3V3`);
    for (const p of [39, 40]) for (const nm of ['B.BI', 'B.TO', GND]) diff(pin[`pico.${p}`], nm, `Pico pin ${p} (VSYS/VBUS) and ${nm}`);
  }
  // count materials
  const count = { leads: net.wires.filter(w => w.kind === 'lead').length, wires: net.wires.filter(w => w.kind === 'wire').length };
  for (const p of net.parts) { const k = `${p.kind}${p.value ? ' ' + p.value : ''}`; count[k] = (count[k] || 0) + 1; }
  return { net, errs, warns, pin, N, count };
}

// ---------------------------------------------------------------- ngspice of the whole wiring
function spice(a, roles, stage, picoOff = false) {
  const { net, pin, N } = a, gnd = N('A.TO');
  const nn = x => { const r = N(x); return r === gnd ? '0' : 'n_' + r.replace(/[^A-Za-z0-9]/g, '_'); };
  const L = [`* whole build, stage ${stage}`, '.model D1N4148 D(Is=4.352n N=1.906 Rs=0.6458 Cjo=7.048p M=0.285 Vj=0.75 Bv=110 Ibv=0.0001 Tt=2.885n)',
    '.model DESD D(Is=1e-14 N=1 Rs=20)', '.model swm sw vt=1.65 vh=0.05 ron=150 roff=1e10'];
  const val = v => v.replace('uF', 'u').replace('nF', 'n').replace('k', 'k').replace('M', 'Meg');
  roles.forEach((r, i) => r != null && L.push(`Cdisc${i + 1} ${nn(`plate:disc${i + 1}.silver`)} ${nn(`plate:disc${i + 1}.brass`)} ${C0}`,
    `Rleak${i + 1} ${nn(`plate:disc${i + 1}.silver`)} ${nn(`plate:disc${i + 1}.brass`)} 1G`));
  for (const p of net.parts) {
    const P1 = q => nn(pin[`${p.id}.${q}`]);
    if (p.kind === 'res') L.push(`R${p.id} ${P1('1')} ${P1('2')} ${val(p.value)}`);
    if (p.kind === 'diode') L.push(`D${p.id} ${P1('A')} ${P1('K')} D1N4148`);
    if (p.kind === 'ecap') L.push(`C${p.id} ${P1('+')} ${P1('-')} ${val(p.value)}`, `RL${p.id} ${P1('+')} ${P1('-')} 1G`);
    if (p.kind === 'ccap') L.push(`C${p.id} ${P1('1')} ${P1('2')} ${val(p.value)}`);
    if (p.kind === 'battery') L.push(`V${p.id} ${P1('+')} ${P1('-')} DC 3.0`);
    if (p.kind === 'hc4066') {
      const vcc = P1('14'), vss = P1('7');
      [[1, 2, 13], [4, 3, 5], [8, 9, 6], [11, 10, 12]].forEach(([y, z, e], s) => {
        L.push(`S${p.id}_${s} ${P1(y)} ${P1(z)} ${P1(e)} 0 swm`);
        for (const q of [y, z]) L.push(`DH${p.id}_${q} ${P1(q)} ${vcc} DESD`, `DL${p.id}_${q} ${vss} ${P1(q)} DESD`);
        L.push(`RE${p.id}_${s} ${P1(e)} 0 1e12`);          // CMOS gate: no DC path (floating input check is in the audit)
      });
    }
  }
  // laptop: headphone L/R (1 ohm), mic input (2.2k to 2.5 V bias + 20k), ground = RING2
  L.push(`VL nL 0 DC 0 SIN(0 1.0 3000)`, `RL nL ${nn(pin['jack.TIP'] || 'jack:TIP')} 1`, `VR nR 0 DC 0 SIN(0 1.0 200)`, `RR nR ${nn(pin['jack.RING1'] || 'jack:RING1')} 1`,
    `Vbias nbias 0 2.5`, `Rbias nbias ${nn(pin['jack.SLEEVE'] || 'jack:SLEEVE')} 2.2k`, `Rmicin ${nn(pin['jack.SLEEVE'] || 'jack:SLEEVE')} 0 20k`);
  const T = stage === 'dayone' ? { SPK: 'A.F53', EAR: 'A.F55', MIC: 'A.F57' } : { SPK: 'A.F38', EAR: 'A.F44', MIC: 'A.F46' };
  const probes = { MIC: T.MIC, SPK: T.SPK, EAR: T.EAR, bRail: 'A.BO', bias3V: 'A.TI' };
  if (stage === 'full') {
    Object.assign(probes, { MID: 'B.TO', '3V3': 'B.BI' });
    if (picoOff) {                             // Pico unplugged: no 3V3, its pins are just protection diodes to an unpowered rail
      L.push(`Rpico3v3 ${nn(pin['pico.36'])} ${nn(pin['pico.38'])} 1k`);
      for (let k = 0; k < 24; k++) L.push(`Rgp${k} ${nn(pin[`pico.${NL.GP_PIN[NL.GP_SW(k)]}`])} 0 1Meg`);
      L.push(`Dadc ${nn(pin[`pico.${NL.GP_PIN[26]}`])} ${nn(pin['pico.36'])} DESD`, `Dadc2 0 ${nn(pin[`pico.${NL.GP_PIN[26]}`])} DESD`);
    } else {
      L.push(`Vpico ${nn(pin['pico.36'])} ${nn(pin['pico.38'])} DC 3.3`);
      for (let k = 0; k < 24; k++) L.push(net.knobSw.includes(k) ? `Vgp${k} ${nn(pin[`pico.${NL.GP_PIN[NL.GP_SW(k)]}`])} 0 PULSE(0 3.3 ${(0.25 + 0.5 * (k % 4)).toFixed(2)}m 20n 20n 0.5m 2m)` : `Vgp${k} ${nn(pin[`pico.${NL.GP_PIN[NL.GP_SW(k)]}`])} 0 DC 0`);   // non-knob switches stay open
      L.push(`Radc ${nn(pin[`pico.${NL.GP_PIN[26]}`])} 0 100Meg`);
    }
    probes.ADC = pin[`pico.${NL.GP_PIN[26]}`];
  }
  roles.forEach((r, i) => { if (r != null) probes[`col${i + 1}_${r}`] = `plate:disc${i + 1}.silver`; });
  for (const p of net.parts.filter(q => q.kind === 'ecap')) { probes[`cap_${p.id}_plus`] = pin[`${p.id}.+`]; probes[`cap_${p.id}_minus`] = pin[`${p.id}.-`]; }
  const inDeck = new Set(L.filter(l => !l.startsWith('.') && !l.startsWith('*')).flatMap(l => l.split(/\s+/).slice(1, 3)));
  const pk = Object.entries(probes).filter(([, x]) => x != null && nn(x) !== '0' && inDeck.has(nn(x)));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'build_'));
  L.push('.options gmin=1e-12', '.control', 'op', `print ${pk.map(([, x]) => `v(${nn(x)})`).join(' ')}`,
    'tran 2u 60m 0 2u', `wrdata ${d.replace(/\\/g, '/')}/tr.txt ${pk.map(([, x]) => `v(${nn(x)})`).join(' ')}`, '.endc', '.end');
  fs.writeFileSync(path.join(d, 'b.cir'), L.join('\n'));
  let outp; try { outp = execFileSync(NG, ['-b', path.join(d, 'b.cir')], { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { outp = (e.stdout || '') + (e.stderr || ''); }
  const warn = (outp.match(/singular matrix[^\n]*|gmin stepping failed|source stepping failed|timestep too small[^\n]*|^\s*Error[^\n]*/gim) || []);
  const op = {};
  for (const [name, x] of pk) { const m = new RegExp(`v\\(${nn(x)}\\)\\s*=\\s*([-0-9.e+]+)`, 'i').exec(outp); op[name] = m ? +(+m[1]).toFixed(3) : null; }
  const tr = fs.readFileSync(path.join(d, 'tr.txt'), 'utf8').trim().split('\n').map(l => l.trim().split(/\s+/).map(Number));
  const late = tr.filter(r => r[0] > 30e-3), sw = {}, mean = {};
  pk.forEach(([name], j) => { const col = late.map(r => r[1 + 2 * j]); sw[name] = [+Math.min(...col).toFixed(3), +Math.max(...col).toFixed(3)];
    mean[name] = +(col.reduce((x, y) => x + y, 0) / col.length).toFixed(3); });
  return { op: mean, opSolve: op, swing: sw, deck: L.length, warn: [...new Set(warn)], ecaps: net.parts.filter(p => p.kind === 'ecap').map(p => [p.id, nn(pin[`${p.id}.+`]), nn(pin[`${p.id}.-`])]), tr, pk };
}

function checkOp(op, roles, stage, sw0, sim, partial = false) {
  const bad = (sim && sim.warn || []).map(w => 'ngspice: ' + w);
  // electrolytic polarity from the SIMULATED voltages (ground-node probes are absent -> 0 V)
  for (const k of Object.keys(op).filter(k => /^cap_.*_plus$/.test(k)).concat(Object.keys(op).filter(k => /^cap_.*_minus$/.test(k)).map(k => k.replace('_minus', '_plus')))) {
    const id = k.slice(4, -5), vp = op[`cap_${id}_plus`] ?? 0, vm = op[`cap_${id}_minus`] ?? 0;
    if (vp - vm < -0.05 && !bad.some(b => b.startsWith(`POLARITY ${id}`))) bad.push(`POLARITY ${id}: + leg ${vp} V vs - leg ${vm} V`);
  }
  const near = (name, v, tol) => { if (partial && !(name in op)) return; if (op[name] == null || Math.abs(op[name] - v) > tol) bad.push(`${name} = ${op[name]} V, expected ${v} ± ${tol}`); };
  near('MIC', 2.25, 0.1); near('SPK', 0, 0.02); near('EAR', stage === 'full' ? 1.65 : 0, 0.05); near('bias3V', 3.0, 0.01);
  if (stage === 'full') { near('MID', 1.65, 0.05); near('3V3', 3.3, 0.01); near('ADC', 1.65, 0.05);
    if (sw0 && sw0.MID && (sw0.MID[1] - sw0.MID[0]) > 0.02) bad.push(`MID moves ${(1000 * (sw0.MID[1] - sw0.MID[0])).toFixed(0)} mV while knobs flip`); }
  roles.forEach((r, i) => {
    if (r == null) return;
    const v = op[`col${i + 1}_${r}`];
    if (r === 'b') { if (!(v > 0.3 && v < 0.75)) bad.push(`b-knob col ${i + 1} = ${v} (diode bias expected ~0.5 V)`); }
    else if (r === 'on' || r === 'off' || ((r === 'speaker' || r === 'ear') && stage === 'full')) { if (stage === 'full') near(`col${i + 1}_${r}`, 1.65, 0.05); }
    if (r === 'speaker' && stage === 'full' && sw0) { const s = sw0[`col${i + 1}_${r}`]; if (!s || (s[1] - s[0]) / 2 < 0.85 || s[0] < -0.3 || s[1] > 3.6) bad.push(`speaker disc swing ${JSON.stringify(s)}: clipped or outside the switch's 0-3.3 V range`); }
  });
  return bad;
}

module.exports = { audit, spice, checkOp, holeNode, HC_SW, PICO_ROLE, PICO_GPIO, CHIP_EXPECT };
if (require.main !== module) return;
const report = {};
for (const stage of ['dayone', 'full']) {
  for (const [label, roles] of [['default jobs', defaultRoles()], ['14 knobs follow b (the most there are slots for)', (() => { const r = Array(24).fill('on'); r[0] = 'speaker'; r[13] = 'ear'; for (let i = 1, n = 0; i < 24 && n < 14; i++) if (r[i] === 'on') { r[i] = 'b'; n++; } return r; })()],
    ['speaker 24, ear 7, all on', (() => { const r = Array(24).fill('on'); r[23] = 'speaker'; r[6] = 'ear'; return r; })()]]) {
    const a = audit(roles, stage);
    let sim = null, opBad = [];
    try { sim = spice(a, roles, stage); opBad = checkOp(sim.op, roles, stage, sim.swing, sim); } catch (e) { opBad = ['ngspice failed: ' + e.message.slice(0, 300)]; }
    const key = `${stage} | ${label}`;
    report[key] = { errors: a.errs, opProblems: opBad, materials: a.count, op: sim && sim.op, swing: sim && sim.swing };
    console.log(`\n== ${key}: ${a.errs.length} wiring errors, ${opBad.length} voltage problems`);
    a.errs.slice(0, 12).forEach(e => console.log('   x', e)); opBad.slice(0, 12).forEach(e => console.log('   !', e));
    if (sim) console.log('   op:', JSON.stringify(Object.fromEntries(Object.entries(sim.op).filter(([k]) => !k.startsWith('col')))), '\n   swing:', JSON.stringify(Object.fromEntries(Object.entries(sim.swing).filter(([k]) => !k.startsWith('col')))));
    console.log('   materials:', JSON.stringify(a.count));
  }
}
// Pico unplugged while the laptop keeps playing (full build, default jobs)
try { const roles = defaultRoles(), a = audit(roles, 'full'), sim = spice(a, roles, 'full', true), bad = [...sim.warn.map(w => 'ngspice: ' + w)];
  const spkAmp = (sim.swing.SPK[1] - sim.swing.SPK[0]) / 2;   // SPK node, before the coupling cap
  const notes = [];
  if (spkAmp < 0.6) bad.push(`speaker line clipped to ${spkAmp.toFixed(2)} V when the Pico is unplugged`);
  else if (spkAmp < 0.95) notes.push(`RULE: plug the Pico in before playing - unpowered chips clip the speaker disc to ${spkAmp.toFixed(2)} V (~4 mA peak into the chip's protection diodes, limit 20 mA: no damage)`);
  if (Math.abs(sim.op.MIC - 2.25) > 0.15) bad.push(`MIC moved to ${sim.op.MIC} V`);
  report['full | Pico unplugged'] = { opProblems: bad, notes, op: sim.op, swing: sim.swing };
  console.log(`\n== full | Pico unplugged, laptop playing: ${bad.length} problems`); bad.forEach(e => console.log('   !', e)); notes.forEach(e => console.log('   note:', e));
  console.log('   speaker swing', sim.swing.SPK, ' 3V3 rail', sim.swing['3V3'], ' ADC pin', sim.swing.ADC, ' MID', sim.swing.MID); } catch (e) { report['full | Pico unplugged'] = { opProblems: ['could not simulate: ' + e.message.slice(0, 200)] }; console.log('\n== full | Pico unplugged: could not simulate'); }
fs.writeFileSync(path.join(__dirname, 'check_report.json'), JSON.stringify(report, null, 1));
