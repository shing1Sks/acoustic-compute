// Check the build ORDER (steps.js) the way check_build.js checks the finished build:
//  1. at every checkpoint, the half-built board is wired safely (no chip with a floating control pin, no disc left
//     floating, no two key nets joined, nothing on the Pico's VBUS/VSYS/RUN) and ngspice of exactly what's in the
//     board gives the voltages the checkpoint tells you to measure;
//  2. at every step, nothing goes in UNDER something that's already there (a part's leg or body under a laid wire, a
//     wire under a wire laid earlier) - so you never have to lift what you've built. Wires that cross a wire laid
//     earlier on top of it are fine; the ones that must tuck under one are listed (the step text says so).
// node check_steps.js  -> prints a report, writes check_steps.json
const fs = require('fs'), path = require('path');
const NL = require('./netlist.js'), LY = require('./layout.js'), ST = require('./steps.js');
const CB = require('./check_build.js');
const S = ST.build(), net = S.net, routes = S.routes;

const partById = new Map(net.parts.map(p => [p.id, p])), wireById = new Map(net.wires.map(w => [w.id, w]));
const installedAt = k => new Set([...S.stepOf].filter(([, i]) => i <= k).map(([id]) => id));

// ---------------------------------------------------------------- 1. electrical, per checkpoint
function partialAudit(k) {
  const I = installedAt(k), roles = S.rolesAt(k), errs = [];
  const discIn = i => I.has(`lead${i + 1}s`) || I.has(`lead${i + 1}b`);
  const parts = net.parts.filter(p => p.kind !== 'disc' && I.has(p.id)), wires = net.wires.filter(w => I.has(w.id));
  const P = new Map(); const f = x => { if (!P.has(x)) P.set(x, x); while (P.get(x) !== x) { P.set(x, P.get(P.get(x))); x = P.get(x); } return x; };
  const nodeOf = h => CB.holeNode(h).node;
  const pin = {};
  for (const p of parts) for (const q of p.pins || []) pin[`${p.id}.${q.name}`] = nodeOf(q.hole);
  if (I.has('pico')) for (let n = 1; n <= 40; n++) { const h = NL.picoPinHole(n); pin[`pico.${n}`] = nodeOf(`C:${h.row}${h.col}`); }
  for (const w of wires) P.set(f(nodeOf(w.from)), f(nodeOf(w.to)));
  const N = x => f(x);
  const present = new Set([...Object.values(pin), ...wires.flatMap(w => [nodeOf(w.from), nodeOf(w.to)])].map(N));
  // chips: powered, decoupled, every control pin driven by its own Pico GPIO
  for (const p of parts.filter(q => q.kind === 'hc4066')) {
    const n = +p.id.slice(1);
    if (N(pin[`${p.id}.14`]) !== N('B.BI')) errs.push(`${p.id} pin 14 not on 3.3 V`);
    if (!I.has('gndAB') || N(pin[`${p.id}.7`]) !== N('B.TI')) errs.push(`${p.id} pin 7 not on ground`);
    if (!I.has(`Cdec${n}`)) errs.push(`${p.id} has no 100 nF`);
    for (const [y, z, e] of CB.HC_SW) {
      const k2 = 4 * (n - 1) + CB.HC_SW.findIndex(s => s[2] === e), gp = NL.GP_SW(k2);
      if (!I.has('pico') || N(pin[`${p.id}.${e}`]) !== N(pin[`pico.${CB.PICO_GPIO[gp]}`])) errs.push(`${p.id} control pin ${e} is floating (switch ${k2 + 1} needs its white wire from GP${gp})`);
      if (N(pin[`${p.id}.${z}`]) !== N('B.TO')) errs.push(`${p.id} switch ${k2 + 1} Z not on the mid rail`);
    }
  }
  // discs: both wires in together, into a strip that has its bleed to mid and its switch
  for (let i = 0; i < 24; i++) {
    if (!discIn(i)) continue;
    if (!(I.has(`lead${i + 1}s`) && I.has(`lead${i + 1}b`))) errs.push(`disc ${i + 1}: only one of its two wires is in`);
    const k2 = NL.HOME[i];
    if (!I.has(`Rbl${k2 + 1}`) || !I.has(`Z${k2 + 1}`) || !I.has(`U${(k2 >> 2) + 1}`)) errs.push(`disc ${i + 1} is plugged in before its switch ${k2 + 1} (bleed, Z wire, chip) is complete`);
    if (N(`plate:disc${i + 1}.brass`) !== N('A.TO')) errs.push(`disc ${i + 1} brass does not reach ground`);
  }
  // jobs only once their disc is in
  for (const w of wires.filter(x => x.role)) if (!discIn(w.disc)) errs.push(`${w.id} goes in before disc ${w.disc + 1}`);
  // key nets that must stay apart (only those that exist yet)
  const key = { GND: 'A.TO', '3V3': 'B.BI', MID: 'B.TO', TIP: 'A.F36', SPK: 'A.F38', SPKD: 'A.F40', EAR: 'A.F44', MIC: 'A.F46', R: 'A.F50', BOUT: 'A.F52', '+3V': 'A.TI' };   // (BOUT IS the b rail, by design)
  const ke = Object.entries(key).filter(([, x]) => present.has(N(x)));
  for (let a = 0; a < ke.length; a++) for (let b = a + 1; b < ke.length; b++) if (N(ke[a][1]) === N(ke[b][1])) errs.push(`SHORT: ${ke[a][0]} and ${ke[b][0]}`);
  if (I.has('pico')) for (const [n, r] of Object.entries(CB.PICO_ROLE)) if (['RUN', '3V3_EN', 'VSYS', 'VBUS', 'ADC_VREF'].includes(r)) {
    const nd = N(pin[`pico.${n}`]); if (wires.some(w => N(nodeOf(w.from)) === nd || N(nodeOf(w.to)) === nd)) errs.push(`something on Pico ${r}`); }
  if (I.has('pico3v3') && N(pin['pico.36']) !== N('B.BI')) errs.push('Pico 3V3 OUT not on B 3.3 V rail');
  // the netlist object the spice run expects: only what's in, roles null for discs not plugged in
  const sub = { ...net, parts: net.parts.filter(p => p.kind === 'disc' ? discIn(p.index) : I.has(p.id)), wires,
    knobSw: net.knobSw.filter(k2 => I.has(`G${k2 + 1}`) && S.rolesAt(k)[net.discOfSw[k2]] !== 'b'), slot: net.slot };
  const r2 = roles.map((r, i) => discIn(i) ? r : null);
  return { I, errs, a: { net: sub, pin, N }, roles: r2 };
}

const report = { checkpoints: {}, layering: {} };
let bad = 0;
for (const st of S.flat.filter(x => x.kind === 'check')) {
  const k = st.index, A = partialAudit(k);
  let op = null, swing = null, probs = [];
  if (A.I.has('pico3v3')) {
    try {
      const sim = CB.spice(A.a, A.roles, 'full');
      const o = { ...sim.op }; if (!A.I.has('syncP')) delete o.ADC; if (!A.I.has('roleEAR')) delete o.EAR;   // no ear disc on the EAR column yet: it just floats at the mic bias
      probs = CB.checkOp(o, A.roles, 'full', sim.swing, sim, true);
      op = Object.fromEntries(Object.entries(sim.op).filter(([n]) => !/^col|^cap_/.test(n))); swing = sim.swing;
    } catch (e) { probs = ['ngspice failed: ' + e.message.slice(0, 300)]; }
  }
  bad += A.errs.length + probs.length;
  report.checkpoints[`${st.id} ${st.title}`] = { wiringErrors: A.errs, voltageProblems: probs, op };
  console.log(`\n== ${st.id} ${st.title}: ${A.I.size} items in, ${A.errs.length} wiring errors, ${probs.length} voltage problems`);
  A.errs.slice(0, 12).forEach(e => console.log('   x', e)); probs.slice(0, 12).forEach(e => console.log('   !', e));
  if (op) console.log('   op:', JSON.stringify(op), ' discs in:', A.roles.filter(r => r != null).length);
}

// ---------------------------------------------------------------- 2. layering: nothing goes in under what's already there
const W = id => routes.get(id);
const segs = id => { const r = W(id); if (!r) return []; const s = []; for (let i = 1; i < r.pts.length; i++) s.push([r.pts[i - 1], r.pts[i]]); return s; };
const lerpY = (a, b, t) => a.y + (b.y - a.y) * t;
const distSeg = (p, a, b) => { const dx = b.x - a.x, dz = b.z - a.z, L = dx * dx + dz * dz; let t = L ? ((p.x - a.x) * dx + (p.z - a.z) * dz) / L : 0; t = Math.max(0, Math.min(1, t));
  return { d: Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz), t }; };
const stepOf = id => S.stepOf.get(id), title = id => S.flat[stepOf(id)].id;
const tuck = S.tucks.map(c => `${c.lo} (step ${title(c.lo)}) tucks under ${c.hi} (step ${title(c.hi)})`), under = [];
const wiresR = net.wires.filter(w => W(w.id));
// a part's legs and body vs wires laid before it
const TOP = LY.TOP;
for (const p of net.parts.filter(q => q.pins && q.pins.length && q.pins.every(x => x.hole && LY.holeWorld(x.hole, 'full')))) {
  const hs = p.pins.map(q => LY.holeWorld(q.hole, 'full'));
  for (const w of wiresR) {
    if (stepOf(w.id) >= stepOf(p.id)) continue;       // laid after (or with) the part: it goes over it
    const own = new Set([w.from, w.to]);
    for (const [a, b] of segs(w.id)) {
      // a leg pushed into a hole a wire already lies across
      p.pins.forEach((q, n) => { if (own.has(q.hole)) return; const r = distSeg(hs[n], a, b); if (r.d < 0.012 && lerpY(a, b, r.t) < TOP + 0.012) under.push(`${p.id} leg ${q.name} at ${q.hole} goes in under ${w.id} (step ${title(w.id)})`); });
      // the body lands under a wire (chips: the strip between their pin rows)
      if (p.kind === 'hc4066') { const xs = hs.map(h => h.x), zs = hs.map(h => h.z), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
        const r = distSeg({ x: cx, z: cz }, a, b); if (r.d < 0.04 && lerpY(a, b, r.t) < TOP + 0.06) under.push(`${p.id} body goes in under ${w.id} (step ${title(w.id)})`); }
    }
  }
}
const uniq = a => [...new Set(a)];
report.layering = { tucksUnder: uniq(tuck), goesUnder: uniq(under) };
console.log(`\n== layering: ${uniq(under).length} parts would go in under a wire already laid; ${uniq(tuck).length} wires tuck under a wire laid earlier`);
uniq(under).slice(0, 30).forEach(e => console.log('   x', e));
uniq(tuck).slice(0, 40).forEach(e => console.log('   ~', e));
bad += uniq(under).length;
fs.writeFileSync(path.join(__dirname, 'check_steps.json'), JSON.stringify(report, null, 1));
console.log(`\n${bad ? 'PROBLEMS: ' + bad : 'all checkpoints safe, nothing goes in under a laid wire'}`);
