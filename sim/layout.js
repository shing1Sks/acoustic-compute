/* Where everything physically sits, and the path of every wire: shared by the 3D view (plate.html) and the wire
 * count (knob-sim/wire_lengths.js). Units: 1 = 10 cm, x to the right, z toward you, y up. The plate is centred at
 * the origin; the boards lie flat on a cardboard sheet in front of it (+z).
 *   LAYOUT.place(stage)                 -> { A, B, C, toggles, jack } positions
 *   LAYOUT.holeWorld(hole, stage)       -> { x, y, z }   ('B:e12', 'A:TO5', 'plate:disc3.silver', 'jack:TIP', 'toggle2:middle')
 *   LAYOUT.routeAll(net)                -> Map id -> { pts: [{x,y,z}], twist: [bool], cm }   (cm = length to cut, ends included)
 */
(function (root) {
  const NL = root.NETLIST || (typeof require !== 'undefined' ? require('./netlist.js') : null);
  const MM = 0.01, BH = 0.085, BD = 55, BY = 0.03;          // board height 8.5 mm, depth 55 mm; boards stand on a 3 mm sheet
  const PS = 3.0, FEET = 0.22, PT = 0.01, Y0 = FEET + PT;   // plate 30 cm, on 2.2 cm erasers
  const TOP = BY + BH;                                      // breadboard surface
  const DIM = { A: { cols: 63, rails: 50, w: 165 }, B: { cols: 63, rails: 50, w: 165 }, C: { cols: 30, rails: 25, w: 82 } };
  // row depth from the board's back edge (mm), real lettering: rails TO/TI far, a-e near, BI/BO near rails
  const ROWZ = { TO: 3.8, TI: 6.34, j: 13.53, i: 16.07, h: 18.61, g: 21.15, f: 23.69, e: 31.31, d: 33.85, c: 36.39, b: 38.93, a: 41.47, BI: 48.66, BO: 51.2 };
  const colXmm = (b, c) => (c - (DIM[b].cols + 1) / 2) * 2.54;
  const railXmm = (b, n) => { const R = DIM[b].rails, k = n - 1, span = (R - 1) * 2.54 + (R / 5 - 1) * 2.54; return k * 2.54 + Math.floor(k / 5) * 2.54 - span / 2; };

  // ---- placement: plate front edge at z = 1.5; 4 cm to row 1. As built (19 Dec, measured off the user's video): board
  // C lies PARALLEL to board B (column 1, the Pico's USB end, to the left), about 3 cm in front of it, its middle in
  // front of B's column ~33; board A about 1.5 cm in front of C
  const PLATE_FRONT = PS / 2, GAP0 = 0.40, GAP_BC = 0.30, GAP_CA = 0.15, HD = BD * MM / 2;
  const ROW1 = PLATE_FRONT + GAP0 + HD;                     // 2.175
  const C_LEN = DIM.C.w * MM;                               // the Pico board's length (along x now)
  const ROW2 = ROW1 + HD + GAP_BC + HD;                     // 3.025
  const ROW3 = ROW2 + HD + GAP_CA + HD;                     // 3.725
  const PICO_X = colXmm('B', 33) * MM;
  const PLACE = {
    full: { A: { x: 0, z: ROW3, rot: 0 }, B: { x: 0, z: ROW1, rot: 0 }, C: { x: PICO_X, z: ROW2, rot: 0 } },
    dayone: { A: { x: 0, z: ROW1, rot: 0 }, B: { x: 0, z: ROW1, rot: 0, hidden: true }, C: { x: PICO_X, z: ROW2, rot: 0, hidden: true } },
  };
  const TOG = { x: -0.3, z: ROW1 + HD + 0.55 };            // day one: the toggle strip in row 2
  const BASE = { x0: -1.55, x1: 1.62, z0: PLATE_FRONT + 0.12, z1: ROW3 + HD + 0.25 };
  const place = stage => PLACE[stage];
  const toWorld = (b, xmm, zmm, stage) => {                 // board-local mm (from the board's centre) -> world x, z
    const P = PLACE[stage][b], c = Math.cos(P.rot), s = Math.sin(P.rot), x = xmm * MM, z = zmm * MM;
    return { x: P.x + x * c + z * s, z: P.z - x * s + z * c };
  };
  function holeLocal(h) {
    let m = /^([ABC]):([a-j])(\d+)$/.exec(h); if (m) return { b: m[1], x: colXmm(m[1], +m[3]), z: ROWZ[m[2]] - BD / 2, row: m[2], col: +m[3] };
    m = /^([ABC]):(TO|TI|BI|BO)(\d+)$/.exec(h); if (m) return { b: m[1], x: railXmm(m[1], +m[3]), z: ROWZ[m[2]] - BD / 2, rail: m[2] };
    return null;
  }
  // off-board ends
  const DISC = NL.DISC_CM.map(d => ({ x: d.x / 10, z: d.y / 10 }));
  const PAD = { silver: [0.05, -0.03, 0.012], brass: [0.15, -0.06, 0.007] };
  const JACK_PADS = { SLEEVE: -0.06, RING2: -0.02, RING1: 0.02, TIP: 0.06 };
  const jackAt = stage => { const a = PLACE[stage].A; return { x: a.x + 1.1, z: a.z }; };
  const togX = k => TOG.x - 0.5 + k * 0.111;
  function holeWorld(h, stage) {
    const L = holeLocal(h);
    if (L) { const w = toWorld(L.b, L.x, L.z, stage); return { x: w.x, y: TOP, z: w.z, b: L.b }; }
    let m = /^plate:disc(\d+)\.(silver|brass)$/.exec(h);
    if (m) { const d = DISC[+m[1] - 1], o = PAD[m[2]]; return { x: d.x + o[0], y: Y0 + o[2], z: d.z + o[1], b: 'plate' }; }
    m = /^jack:(\w+)$/.exec(h); if (m) { const j = jackAt(stage); return { x: j.x - 0.07, y: BY + 0.022, z: j.z + JACK_PADS[m[1]], b: 'off' }; }
    m = /^toggle(\d+):(\w+)$/.exec(h); if (m) return { x: togX(+m[1] - 1), y: BY + 0.018, z: TOG.z + (m[2] === 'back' ? -0.042 : m[2] === 'middle' ? 0 : 0.042), b: 'off' };
    return null;
  }

  // ---- what wires must clear: the boards' surfaces, the plate, and every part's body
  const inBoard = (p, b, stage) => { const P = PLACE[stage][b]; if (P.hidden) return false; const c = Math.cos(P.rot), s = Math.sin(P.rot), dx = p.x - P.x, dz = p.z - P.z;
    const lx = dx * c - dz * s, lz = dx * s + dz * c; return Math.abs(lx) <= DIM[b].w * MM / 2 && Math.abs(lz) <= HD; };
  function surface(p, stage) {
    if (Math.abs(p.x) <= PS / 2 && Math.abs(p.z) <= PS / 2) return Y0;
    for (const b of ['A', 'B', 'C']) if (inBoard(p, b, stage)) return TOP;
    if (p.x >= BASE.x0 && p.x <= BASE.x1 && p.z >= BASE.z0 && p.z <= BASE.z1) return BY;
    return 0;
  }
  function obstacles(net, stage) {
    const O = [], hw = h => holeWorld(h, stage);
    const rect = (pts, pad, top) => O.push({ x0: Math.min(...pts.map(p => p.x)) - pad, x1: Math.max(...pts.map(p => p.x)) + pad, z0: Math.min(...pts.map(p => p.z)) - pad, z1: Math.max(...pts.map(p => p.z)) + pad, top });
    for (const p of net.parts) {
      const H = (p.pins || []).map(q => hw(q.hole)).filter(Boolean);
      if (p.kind === 'hc4066') rect(H, 0.016, TOP + 0.05);
      else if (p.kind === 'pico') { const P = []; for (let k = 1; k <= 40; k++) { const h = NL.picoPinHole(k); P.push(hw(`C:${h.row}${h.col}`)); } rect(P, 0.02, TOP + 0.12); }
      else if (p.kind === 'ecap') { const c = { x: (H[0].x + H[1].x) / 2, z: (H[0].z + H[1].z) / 2 }; O.push({ cx: c.x, cz: c.z, r: 0.036, top: TOP + 0.125 }); }
      else if (p.kind === 'ccap') { const span = Math.hypot(H[0].x - H[1].x, H[0].z - H[1].z);
        if (span > 0.03) rect(H, 0.012, TOP + 0.07); else O.push({ cx: (H[0].x + H[1].x) / 2, cz: (H[0].z + H[1].z) / 2, r: 0.024, top: TOP + 0.055 }); }
      else if (p.kind === 'res' || p.kind === 'diode') {
        if (p.stand || Math.hypot(H[0].x - H[1].x, H[0].z - H[1].z) < 0.074) O.push({ cx: H[0].x, cz: H[0].z, r: 0.016, top: TOP + 0.115 });
        else O.push({ seg: [H[0], H[1]], r: 0.013, top: TOP + 0.036 });
      }
    }
    DISC.forEach(d => O.push({ cx: d.x, cz: d.z, r: 0.18, top: Y0 + 0.013, disc: true }));
    return O;
  }
  function obstacleTop(p, O, skipDisc) {
    let t = 0;
    for (const o of O) {
      if (o.disc && skipDisc) continue;
      let inside;
      if (o.seg) { const [a, b] = o.seg, vx = b.x - a.x, vz = b.z - a.z, L2 = vx * vx + vz * vz || 1e-9; const u = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / L2));
        inside = Math.hypot(p.x - a.x - u * vx, p.z - a.z - u * vz) < o.r; }
      else if (o.r != null) inside = Math.hypot(p.x - o.cx, p.z - o.cz) < o.r;
      else inside = p.x >= o.x0 && p.x <= o.x1 && p.z >= o.z0 && p.z <= o.z1;
      if (inside && o.top > t) t = o.top;
    }
    return t;
  }

  // ---- the plan (top view) of each wire
  const WR = 0.0045;                                        // wire radius with insulation (22 AWG ~ 1.4 mm across, drawn a bit thinner)
  function plan(w, net, stage, lanes) {
    const A = holeWorld(w.from, stage), Bp = holeWorld(w.to, stage), P = PLACE[stage];
    const P2 = (x, z) => ({ x, z });
    // 1) a disc wire: off the disc, along the plate around the other discs, off the front edge, fan into its board
    if (w.disc != null && /^plate:/.test(w.from)) {
      const d = DISC[w.disc], start = P2(d.x + 0.22, d.z + 0.02), pts = [P2(A.x, A.z), P2(A.x + 0.02, A.z + 0.01), start];
      for (let z = start.z + 0.05; z < PLATE_FRONT; z += 0.04) {
        let x = start.x;
        DISC.forEach((o, j) => { if (j === w.disc || o.z < start.z - 0.05) return; const dz = Math.abs(z - o.z); if (dz > 0.34) return;
          const gap = 0.245 - Math.abs(start.x - o.x); if (gap <= 0) return; x += (start.x >= o.x ? 1 : -1) * gap * 0.5 * (1 + Math.cos(Math.PI * dz / 0.34)); });
        pts.push(P2(x, z));
      }
      const silver = net.wires.find(x => x.id === `lead${w.disc + 1}s`), tgt = holeWorld(silver.to, stage);
      const ex = pts[pts.length - 1].x, bFar = (stage === 'full' ? P.B.z : P.A.z) - HD;
      const twistTo = pts.length + 2;
      pts.push(P2(ex, PLATE_FRONT + 0.03), P2(ex, PLATE_FRONT + 0.07), P2(tgt.x, bFar - 0.045), P2(Bp.x, bFar - 0.02), P2(Bp.x, Bp.z));
      return { pts, twistFrom: 2, twistTo };
    }
    const bOf = h => holeWorld(h, stage).b;
    const fb = bOf(w.from), tb = bOf(w.to);
    const cL = P.C.x - C_LEN / 2, bNear = P.B.z + HD;
    // 2) a Pico control wire (board C parallel to B, 19 Dec): to the gap at its pin's column (the pins facing board A
    // send theirs straight over the Pico, half a column beside the pin), along its lane in the gap, then straight into
    // its switch's control strip. Lane 0 is nearest board B; see GP_LANE in netlist.js for why none cross.
    if (w.gp != null) {
      const x0 = P.C.x + colXmm('C', NL.gpX(w.gp)) * MM, zl = bNear + 0.035 + NL.GP_LANE[w.gp] * 0.016;
      const pts = NL.gpSide(w.gp) === 'A' ? [P2(A.x, A.z), P2(x0, A.z - 0.012)] : [P2(A.x, A.z)];
      return { pts: [...pts, P2(x0, zl), P2(Bp.x, zl), P2(Bp.x, Bp.z)], gpw: true };
    }
    // 3) the Pico's ground to board A and its 3.3 V to board B: out past the Pico's USB end (left), then across
    if (w.id === 'picoGND') return { pts: [P2(A.x, A.z), P2(Math.min(Bp.x, cL - 0.03), A.z), P2(Math.min(Bp.x, cL - 0.03), Bp.z - 0.03), P2(Bp.x, Bp.z)] };
    if (w.id === 'pico3v3') return { pts: [P2(A.x, A.z), P2(cL - 0.03, A.z), P2(Bp.x, Bp.z)] };
    // 3b) the sync tap: straight off board B into the gap, then across to the Pico's GP26 strip (as built, 19 Dec)
    if (w.id === 'syncP') return { pts: [P2(A.x, A.z), P2(A.x, bNear + 0.012), P2(Bp.x, Bp.z)] };
    // 3c) the mid-rail link arches high over U6 (as built)
    if (w.id === 'midlink') return { pts: [P2(A.x, A.z), P2(Bp.x, Bp.z)], arch: true };
    // 3d) the jumpers that join each split rail's two halves: a small arch across the gap
    if (/^split/.test(w.id)) return { pts: [P2(A.x, A.z), P2(Bp.x, Bp.z)], arch: true };
    // 4) ground between the boards: around the left end of board B
    if (w.id === 'gndAB') { const xl = P.B.x - DIM.B.w * MM / 2 - 0.035, aFar = P.A.z - HD, bFar = P.B.z - HD;
      return { pts: [P2(A.x, A.z), P2(A.x, aFar - 0.05), P2(xl, aFar - 0.05), P2(xl, bFar - 0.025), P2(Bp.x, bFar - 0.025), P2(Bp.x, Bp.z)] }; }
    // 5) laptop board <-> switch board (jobs, sync): into the gap, along it over the Pico's wires to the board-A
    // column, then straight across (over board C and the Pico if it is in the way) into board A
    if ((fb === 'A' && tb === 'B') || (fb === 'B' && tb === 'A')) {
      const b = fb === 'B' ? A : Bp, a = fb === 'B' ? Bp : A, k = lanes.get(w.id) || 0;
      const z1 = bNear + 0.02 + k * 0.012;
      const pts = [P2(b.x, b.z), P2(b.x, z1), P2(a.x, z1), P2(a.x, a.z)];
      return { pts: fb === 'B' ? pts : pts.reverse(), upper: true };
    }
    // 6) everything else: straight
    return { pts: [P2(A.x, A.z), P2(Bp.x, Bp.z)] };
  }

  // ---- heights: lie on whatever is below, rise smoothly over parts (slope-limited), drop into the holes
  function lift(pl, w, stage, O) {
    const ends = [holeWorld(w.from, stage), holeWorld(w.to, stage)];
    const S = [], tw = [];
    for (let k = 0; k < pl.pts.length - 1; k++) {
      const a = pl.pts[k], b = pl.pts[k + 1], L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.ceil(L / 0.004));
      for (let j = 0; j < n; j++) { const t = j / n; S.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }); tw.push(pl.twistFrom != null && k >= pl.twistFrom && k < pl.twistTo); }
    }
    S.push({ ...pl.pts[pl.pts.length - 1] }); tw.push(false);
    const s = [0]; for (let i = 1; i < S.length; i++) s.push(s[i - 1] + Math.hypot(S[i].x - S[i - 1].x, S[i].z - S[i - 1].z));
    const total = s[s.length - 1];
    const req = S.map((p, i) => {
      if (i === 0) return ends[0].y; if (i === S.length - 1) return ends[1].y;
      let r = surface(p, stage) + WR;
      const t = obstacleTop(p, O, w.disc != null && (s[i] < 0.04));
      if (t) r = Math.max(r, t + WR + 0.002);
      if (pl.upper && s[i] > 0.03 && s[i] < total - 0.03) r = Math.max(r, TOP + 0.032);
      if (pl.arch && s[i] > 0.006 && s[i] < total - 0.006) r = Math.max(r, TOP + 0.03);
      if (pl.gpw && s[i] > 0.02 && s[i] < total - 0.02) r += 0.004;   // laid after (over) the sync, 3.3 V and Pico ground wires
      return r;
    });
    const K = 1.1, h = req.slice();                         // slope limit (rise per unit run)
    for (let i = 1; i < h.length; i++) h[i] = Math.max(h[i], h[i - 1] - K * (s[i] - s[i - 1]));
    for (let i = h.length - 2; i >= 0; i--) h[i] = Math.max(h[i], h[i + 1] - K * (s[i + 1] - s[i]));
    h[0] = ends[0].y; h[h.length - 1] = ends[1].y;
    const pts = S.map((p, i) => ({ x: p.x, y: h[i], z: p.z }));
    // into the holes: a short vertical stub at each board end
    const stubs = [];
    if (ends[0].b && 'ABC'.includes(ends[0].b)) { pts[0].y = TOP + 0.012; stubs.push('s'); pts.unshift({ x: S[0].x, y: TOP - 0.004, z: S[0].z }); tw.unshift(false); }
    if (ends[1].b && 'ABC'.includes(ends[1].b)) { pts[pts.length - 1].y = TOP + 0.012; stubs.push('e'); pts.push({ x: S[S.length - 1].x, y: TOP - 0.004, z: S[S.length - 1].z }); tw.push(false); }
    let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z);
    const twisted = tw.some(Boolean) ? 1.06 : 1;
    const cm = Math.ceil((L * 10 * twisted + 1.5) * 2) / 2;  // + 1.5 cm for the bared ends, rounded up to 0.5 cm
    return { pts, twist: tw, cm };
  }

  function routeAll(net) {
    const stage = net.stage, O = obstacles(net, stage), out = new Map(), lanes = new Map();
    // lanes for the laptop-board <-> switch-board wires, left to right
    net.wires.filter(w => { const a = holeWorld(w.from, stage), b = holeWorld(w.to, stage); return a && b && ((a.b === 'A' && b.b === 'B') || (a.b === 'B' && b.b === 'A')) && w.id !== 'gndAB'; })
      .sort((p, q) => holeWorld(p.from, stage).x - holeWorld(q.from, stage).x).forEach((w, k) => lanes.set(w.id, k));
    for (const w of net.wires) {
      const a = holeWorld(w.from, stage), b = holeWorld(w.to, stage);
      if (!a || !b) { out.set(w.id, null); continue; }
      out.set(w.id, lift(plan(w, net, stage, lanes), w, stage, O));
    }
    return out;
  }

  // a rail hole as the board column it sits beside (real boards don't number rail holes, only columns)
  const railCol = (b, n) => { const x = railXmm(b, n); let best = 1, d = 1e9; for (let c = 1; c <= DIM[b].cols; c++) { const e = Math.abs(colXmm(b, c) - x); if (e < d) { d = e; best = c; } } return best; };
  const api = { railCol, MM, BH, BD, BY, TOP, PS, FEET, PT, Y0, DIM, ROWZ, colXmm, railXmm, holeLocal, holeWorld, place, toWorld, routeAll, PLACE, TOG, BASE, JACK_PADS, jackAt, togX, DISC, C_LEN, ROW1, ROW2, ROW3, GAP_BC, GAP_CA };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LAYOUT = api;
})(typeof window !== 'undefined' ? window : globalThis);
