/* The plate computes: a camera-facing live view of the real plate (engine/plate_engine.py), or a recorded run (replay/live_replay.json).
 * Left: the plate from above, oriented as on the desk (wires leave on the right). The colour field is an illustration (a small
 * wave simulation on the plate's shape, driven when the real plate is driven); every number and chart on the right is measured. */
(() => {
  const ENGINE = 'http://127.0.0.1:8795';
  const $ = id => document.getElementById(id);
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const C = { text: '#eef2f4', dim: '#7f909b', amber: '#ffb547', ice: '#5cc8ff', red: '#ff5442', violet: '#b48cff', grid: '#26323a' };
  // the 24 discs: [cm to the right, cm away from the front edge] (netlist DISC_CM, as built)
  const DISC = [[15.44,17.42],[17.47,25.8],[23.93,20.83],[6.62,11.72],[24.85,12.39],[3.4,22.51],[12.32,5.59],[6,2],[19.9,11.58],[17.6,6.37],[7.2,5.52],[8.77,19.18],[13.06,13.31],[25.88,7.12],[2.9,9.07],[22.16,16.76],[21.97,25.53],[21.56,4.76],[9.36,25.18],[7,28],[14.36,21.89],[4.01,15.55],[18.51,20.85],[28,23]];
  const SPEAKER = 1, EAR = 14, BKNOBS = [3, 10, 17, 24, 6, 22, 12], PLAIN = [2, 4, 5, 7, 8, 9, 11, 13, 15, 16, 18, 19, 20, 21, 23];
  const toUV = ([r, a]) => [(30 - a) / 30, (30 - r) / 30];   // camera view: front edge (wires out) on the right

  // ---------------- wave field on the plate ----------------
  const N = 120; let u = new Float32Array(N * N), up = new Float32Array(N * N), un = new Float32Array(N * N);
  const c2 = new Float32Array(N * N).fill(0.2), DAMP = 0.0028;
  const discs = DISC.map((p, i) => { const uv = toUV(p); return { n: i + 1, uv, cell: [Math.round(uv[0] * (N - 1)), Math.round(uv[1] * (N - 1))], closed: false, flash: 0 }; });
  const RC = Math.round(N * 3.5 / 30 / 2);  // disc radius in cells: the discs stiffen the plate a little
  discs.forEach(d => { const [x, y] = d.cell; for (let dy = -RC; dy <= RC; dy++) for (let dx = -RC; dx <= RC; dx++) { const r = Math.hypot(dx, dy); const X = x + dx, Y = y + dy; if (r <= RC && X >= 0 && X < N && Y >= 0 && Y < N) c2[Y * N + X] = 0.2 * 1.35; } });
  const spk = discs[SPEAKER - 1], ear = discs[EAR - 1];
  const pulses = []; let tone = 0, bOn = false, simT = 0, norm = 0.2, earLevel = 0;
  function inject(cell, a, s = 2.2) { const [x, y] = cell; for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const X = x + dx, Y = y + dy; if (X > 0 && X < N - 1 && Y > 0 && Y < N - 1) u[Y * N + X] += a * Math.exp(-(dx * dx + dy * dy) / (2 * s)); } }
  function step() {
    for (let y = 1; y < N - 1; y++) { const r = y * N; for (let x = 1; x < N - 1; x++) { const i = r + x;
      un[i] = (2 * u[i] - (1 - DAMP) * up[i] + c2[i] * (u[i - 1] + u[i + 1] + u[i - N] + u[i + N] - 4 * u[i])) / (1 + DAMP); } }
    for (let x = 0; x < N; x++) { un[x] = un[N + x]; un[(N - 1) * N + x] = un[(N - 2) * N + x]; }   // free edges
    for (let y = 0; y < N; y++) { un[y * N] = un[y * N + 1]; un[y * N + N - 1] = un[y * N + N - 2]; }
    const t = up; up = u; u = un; un = t; simT++;
    if (simT % 4 === 0) { let m = 0; for (let i = 0; i < N * N; i++) m += u[i]; m /= N * N; let q = 0; for (let i = 0; i < N * N; i++) q += up[i]; q /= N * N;
      for (let i = 0; i < N * N; i++) { u[i] -= m; up[i] -= q; } }   // a free sheet can drift as a whole; that is not sound, remove it
    for (let k = pulses.length - 1; k >= 0; k--) { const p = pulses[k]; if (simT >= p.t) { inject(spk.cell, p.a); spk.flash = Math.min(1, 0.4 + Math.abs(p.a)); if (p.cb) p.cb(); pulses.splice(k, 1); } }
    if (tone) { inject(spk.cell, 0.16 * Math.sin(simT * 0.5), 1.6); spk.flash = Math.max(spk.flash, 0.7); }
    if (bOn) { const s = Math.sin(simT * 0.07); BKNOBS.forEach(n => { inject(discs[n - 1].cell, 0.035 * s, 3); discs[n - 1].flash = Math.max(discs[n - 1].flash, 0.4 + 0.4 * s); }); }
    const [ex, ey] = ear.cell; earLevel = 0.93 * earLevel + 0.07 * Math.abs(u[ey * N + ex]);
  }
  // the field image: steel at rest, amber where the metal moves up, ice where it moves down
  const fc = document.createElement('canvas'); fc.width = fc.height = N; const fg = fc.getContext('2d'), img = fg.createImageData(N, N);
  const bc = document.createElement('canvas'); bc.width = bc.height = N; const bg = bc.getContext('2d'), bim = bg.createImageData(N, N);
  const grain = new Float32Array(N * N).map((_, i) => 2.5 * Math.sin(i * 12.9898) * Math.sin(i * 0.731) + 3 * Math.sin((i % N) * 0.9 + Math.floor(i / N) * 0.07));
  const BASE = [38, 42, 46], UP = [255, 181, 71], DN = [110, 215, 255];
  function paintField() {
    let m = 0; for (let i = 0; i < N * N; i++) { const a = Math.abs(u[i]); if (a > m) m = a; }
    norm = Math.max(0.3, m > norm ? m : norm * 0.995 + m * 0.005);
    const D = img.data;
    for (let i = 0; i < N * N; i++) {
      const v = u[i] / norm, a = Math.min(1, Math.pow(Math.abs(v), 0.6) * 1.35), T = v > 0 ? UP : DN, gr = grain[i], k = i * 4;
      D[k] = BASE[0] + gr + (T[0] - BASE[0]) * a; D[k + 1] = BASE[1] + gr + (T[1] - BASE[1]) * a; D[k + 2] = BASE[2] + gr + (T[2] - BASE[2]) * a; D[k + 3] = 255;
      const B = bim.data, a2 = a * a; B[k] = T[0] * a2; B[k + 1] = T[1] * a2; B[k + 2] = T[2] * a2; B[k + 3] = 255;
    }
    fg.putImageData(img, 0, 0); bg.putImageData(bim, 0, 0);
  }
  const cv = $('plate'), g = cv.getContext('2d');
  function drawPlate() {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth; if (!W) return; if (cv.width !== Math.round(W * dpr)) cv.width = cv.height = Math.round(W * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, W);
    const P = W * 0.035, S = W - 2 * P;
    g.save(); g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = W * 0.05; g.shadowOffsetY = W * 0.015; g.fillStyle = '#28323a'; g.fillRect(P, P, S, S); g.restore();
    paintField(); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(fc, P, P, S, S);
    g.save(); g.beginPath(); g.rect(P, P, S, S); g.clip(); g.globalCompositeOperation = 'lighter'; g.filter = `blur(${Math.round(W / 90)}px)`; g.globalAlpha = 0.7; g.drawImage(bc, P, P, S, S); g.restore();
    const sheen = g.createLinearGradient(P, P, P + S, P + S); sheen.addColorStop(0, 'rgba(255,255,255,.07)'); sheen.addColorStop(.5, 'rgba(255,255,255,0)'); sheen.addColorStop(1, 'rgba(0,0,0,.12)');
    g.fillStyle = sheen; g.fillRect(P, P, S, S); g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 1.5; g.strokeRect(P + .75, P + .75, S - 1.5, S - 1.5);
    const R = S * (3.5 / 30) / 2, lw = Math.max(2.5, W / 230);
    for (const d of discs) {
      const cx = P + d.uv[0] * S, cy = P + d.uv[1] * S, f = d.flash; d.flash *= REDUCED ? 0 : 0.92;
      if (d.n === SPEAKER || d.n === EAR) continue;
      const isB = BKNOBS.includes(d.n);
      g.lineWidth = lw; g.strokeStyle = isB ? C.violet : 'rgba(225,232,236,.55)';
      if (isB) g.setLineDash([R * .32, R * .22]); g.beginPath(); g.arc(cx, cy, R * (1 + 0.25 * f), 0, 7); g.stroke(); g.setLineDash([]);
      if (!isB && (d.closed || f > 0.05)) { g.fillStyle = C.red; g.globalAlpha = d.closed ? 1 : f; g.beginPath(); g.arc(cx, cy, R * 0.55, 0, 7); g.fill(); g.globalAlpha = 1; }
    }
    // input and output: bigger, labelled with one word each
    const lab = (d, word, col, lit) => { const cx = P + d.uv[0] * S, cy = P + d.uv[1] * S;
      g.fillStyle = 'rgba(12,18,22,.75)'; g.beginPath(); g.arc(cx, cy, R * 1.05, 0, 7); g.fill();
      g.lineWidth = lw * 1.8; g.strokeStyle = col; g.beginPath(); g.arc(cx, cy, R * 1.05, 0, 7); g.stroke();
      g.fillStyle = col; g.globalAlpha = 0.35 + 0.65 * Math.min(1, lit); g.beginPath(); g.arc(cx, cy, R * 0.5, 0, 7); g.fill(); g.globalAlpha = 1;
      g.font = `800 ${Math.round(S * 0.052)}px Archivo, sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = C.text;
      g.lineWidth = 6; g.strokeStyle = 'rgba(12,18,22,.85)'; const ty = cy - R * 1.75; g.strokeText(word, cx, ty); g.fillText(word, cx, ty); };
    lab(spk, 'in', C.text, spk.flash);
    lab(ear, 'out', C.ice, Math.max(ear.flash, REDUCED ? 0 : earLevel / (norm * 0.25)));
  }
  let last = performance.now();
  function frame(now) { requestAnimationFrame(frame); const n = REDUCED ? 0 : Math.min(6, Math.round((now - last) / 1000 * 130)); last = now; for (let k = 0; k < n; k++) step(); drawPlate(); }
  setInterval(() => { if (!busyOp && !REDUCED && !tone) pulses.push({ t: simT + 1, a: 0.35 }); }, 3200);   // the sheet breathes when idle

  // ---------------- chart: thick, few marks ----------------
  const ch = $('chart'), cg = ch.getContext('2d');
  function prep() { const dpr = window.devicePixelRatio || 1, W = ch.clientWidth, H = ch.clientHeight; ch.width = W * dpr; ch.height = H * dpr; cg.setTransform(dpr, 0, 0, dpr, 0, 0); cg.clearRect(0, 0, W, H); return [W, H]; }
  let lastChart = null;
  function chart(series, opt = {}) {
    lastChart = [series, opt]; const [W, H] = prep(); if (!series || !series.length) return;
    let lo = Infinity, hi = -Infinity; for (const s of series) for (const v of s.y) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (opt.lo != null) lo = Math.max(lo, opt.lo); if (opt.sym) { const m = Math.max(Math.abs(lo), Math.abs(hi)); lo = -m; hi = m; }
    const pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
    const sy = v => H - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * H, lw = Math.max(3, W / 200);
    cg.fillStyle = C.grid; cg.fillRect(0, opt.base != null ? sy(opt.base) - 1 : H - 2, W, 2);
    for (const s of series) {
      const n = s.y.length, sx = k => k / (n - 1) * W;
      if (s.bars) { const bw = W / n; s.y.forEach((v, k) => { cg.fillStyle = s.hi != null && k > s.hi ? 'rgba(255,181,71,.25)' : s.c; const y0 = sy(0), y1 = sy(v); cg.fillRect(k * bw + bw * 0.16, Math.min(y0, y1), bw * 0.68, Math.max(4, Math.abs(y1 - y0))); }); continue; }
      cg.strokeStyle = s.c; cg.lineWidth = lw * (s.w || 1); cg.lineJoin = 'round'; cg.setLineDash(s.dash ? [lw * 2.2, lw * 1.6] : []);
      cg.beginPath(); s.y.forEach((v, k) => { k ? cg.lineTo(sx(k), sy(v)) : cg.moveTo(sx(k), sy(v)); }); cg.stroke(); cg.setLineDash([]);
    }
    if (opt.tags) { cg.font = `700 ${Math.round(Math.max(14, W / 34))}px Archivo, sans-serif`; cg.textAlign = 'center'; cg.textBaseline = 'top';
      for (const t of opt.tags) { const x = t.at * W; cg.fillStyle = t.c; cg.fillText(t.text, x, 0); } }
  }
  // reach: a turning cloud of knob patterns
  let reachPts = [], reachRec = [], spin = 0, reachOn = false;
  const centre = (p, m) => p.map(q => q.map((v, j) => v - m[j]));
  function drawReach() {
    const [W, H] = prep(); const all = reachRec.concat(reachPts); if (!all.length) return;
    const m = [0, 1, 2].map(j => all.reduce((a, q) => a + q[j], 0) / all.length), rec = centre(reachRec, m), lv = centre(reachPts, m);
    const rs = rec.concat(lv).map(p => Math.hypot(p[0], p[1], p[2])).sort((a, b) => a - b), r = Math.max(1e-12, rs[Math.floor(rs.length * 0.85)]), sc = Math.min(W / 2, H) * 0.8 / r, ca = Math.cos(spin), sa = Math.sin(spin);
    const pj = p => { const x = p[0] * ca - p[1] * sa, z = p[0] * sa + p[1] * ca; return [W / 2 + x * sc, H / 2 - (p[2] * 0.85 + z * 0.3) * sc * 0.9, z]; };
    const pts = rec.map(p => [pj(p), 0]).concat(lv.map((p, k) => [pj(p), k === lv.length - 1 ? 2 : 1])).sort((a, b) => a[0][2] - b[0][2]);
    for (const [q, k] of pts) { cg.fillStyle = k === 0 ? 'rgba(127,144,155,.35)' : k === 2 ? C.amber : C.ice; const rr = k === 0 ? Math.max(3, W / 170) : Math.max(5, W / (k === 2 ? 60 : 90)); cg.beginPath(); cg.arc(q[0], q[1], rr, 0, 7); cg.fill(); }
  }
  setInterval(() => { if (reachOn) { spin += REDUCED ? 0 : 0.008; drawReach(); } }, 33);
  addEventListener('resize', () => { if (reachOn) drawReach(); else if (lastChart) chart(...lastChart); });

  // ---------------- text ----------------
  function setBig(text, num, fmt) {
    const el = $('big'); el.classList.remove('wait');
    if (num == null || REDUCED) { el.textContent = text != null ? text : fmt(num); return; }
    const t0 = performance.now(), D = 1300; const tick = () => { const f = Math.min(1, (performance.now() - t0) / D), e = 1 - Math.pow(1 - f, 3); el.textContent = fmt(num * e); if (f < 1) requestAnimationFrame(tick); }; tick();
  }
  const waitBig = w => { const el = $('big'); el.classList.add('wait'); el.textContent = w || 'listening…'; };
  const cap = t => { $('cap').textContent = t; };

  // ---------------- the five acts ----------------
  const ACTS = [
    { name: 'Echo', op: 'twin', say: 'One click in.', wait: 'listening…', idle: 'the metal rings',
      show: d => { setBig(null, 400, v => '~' + Math.round(v)); cap('weights in one ring'); chart([{ y: d.h.slice(4), c: C.ice }], { sym: 1, base: 0 }); } },
    { name: 'Add', op: 'matvec', say: '16 numbers in.', wait: 'adding…', idle: 'played as clicks',
      play: d => { const x = d.x; let k = 0; chart([{ y: x, c: C.amber, bars: 1, hi: -1 }], { sym: 1, base: 0 });
        x.forEach((v, j) => pulses.push({ t: simT + 8 + j * 14, a: v * 1.4, cb: () => { k = j; chart([{ y: x, c: C.amber, bars: 1, hi: k }], { sym: 1, base: 0 }); } })); },
      show: d => { $('say').textContent = 'The metal adds them.'; setBig(null, 100 * (1 - d.err), v => Math.round(v) + '%'); cap('match with the prediction');
        chart([{ y: d.pred, c: C.dim, dash: 1, w: 0.6 }, { y: d.y, c: C.ice, w: 0.8 }], { sym: 1, base: 0 }); } },
    { name: 'Steer', op: 'knobs', say: 'Close 5 knobs.', wait: 'steering…', idle: 'red = closed',
      show: d => { $('say').textContent = 'The echoes bend.'; setBig(null, 100 * d.change, v => v.toFixed(1) + '%'); cap(`change  (noise ${(100 * d.floor).toFixed(1)}%)`);
        chart([{ y: d.h, c: C.dim, w: 0.6 }, { y: d.y, c: C.red, w: 0.8 }], { sym: 1, base: 0 }); } },
    { name: 'Multiply', op: 'axb', say: 'a × b in the metal.', wait: 'multiplying…', idle: 'a in, b on the violet discs',
      play: () => { tone = 1; bOn = true; chart([]); },
      show: d => { tone = 0; bOn = false; setBig(null, d.lo_gain_db, v => '+' + Math.round(v) + ' dB'); cap('product tone, b on vs off');
        const span = d.f[d.f.length - 1] - d.f[0], at = f => (f - d.f[0]) / span;
        chart([{ y: d.without_b, c: C.dim, w: 0.5 }, { y: d.with_b, c: C.amber, w: 0.6 }], { lo: -135, tags: [{ at: at(d.fa - d.fb), text: 'a−b', c: C.text }, { at: at(d.fa + d.fb), text: 'a+b', c: C.text }] }); } },
    { name: 'Reach', op: 'reach', say: 'Every pattern is a new machine.', wait: '0', idle: 'patterns played',
      point: d => { reachPts.push(d.p); setBig(String(reachPts.length)); cap('patterns played'); discs.forEach(x => { if (PLAIN.includes(x.n)) { if (x.closed !== d.pat.includes(x.n)) x.flash = 1; x.closed = d.pat.includes(x.n); } }); pulses.push({ t: simT + 2, a: 1 }); },
      show: () => { setBig(String(reachPts.length)); cap('patterns played, each its own weights'); } },
  ];
  $('steps').innerHTML = ACTS.map((a, k) => `<div class="st" id="st${k}">${a.name}</div>`).join('');
  let cur = -1, busyOp = null, live = false, replay = null, running = false;
  function enterAct(k) {
    cur = k; ACTS.forEach((a, j) => { const el = $('st' + j); el.classList.toggle('on', j === k); el.classList.toggle('done', j < k); });
    const a = ACTS[k]; $('say').textContent = a.say; waitBig(a.wait); cap(a.idle); reachOn = false; tone = 0; bOn = false; chart([]); lastChart = null;
    discs.forEach(d => { d.closed = false; });
    if (a.op === 'reach') { reachPts = []; reachOn = true; $('big').classList.remove('wait'); }
  }

  // ---------------- events: live engine or recorded run ----------------
  function handle(d) {
    const a = cur >= 0 ? ACTS[cur] : null;
    switch (d.type) {
      case 'busy': busyOp = d.op; if (!d.op) { tone = 0; bOn = false; } if (d.op === 'twin' || d.op === 'knobs') pulseTrain(); break;
      case 'knobs': { if (a && a.op === 'knobs' && !(d.closed || []).length) break; const cl = new Set(d.closed || []); discs.forEach(x => { if (PLAIN.includes(x.n)) { if (x.closed !== cl.has(x.n)) x.flash = 1; x.closed = cl.has(x.n); } }); break; }
      case 'play': if (a && a.play) a.play(d); break;
      case 'twin': case 'matvec': case 'axb': if (a && a.op === d.type) a.show(d); ear.flash = 1; break;
      case 'knobs_result': if (a && a.op === 'knobs') a.show(d); ear.flash = 1; break;
      case 'reach_start': reachRec = d.rec_pts || []; reachPts = []; reachOn = true; break;
      case 'reach_point': if (a && a.point) a.point(d); break;
      case 'reach_done': if (a && a.op === 'reach') a.show(d); break;
    }
  }
  let trainT = null; function pulseTrain() { clearInterval(trainT); trainT = setInterval(() => { if (!busyOp) { clearInterval(trainT); return; } pulses.push({ t: simT + 1, a: 1.1 }); }, 450); }
  let es = null;
  function connect() {
    try { es = new EventSource(ENGINE + '/events'); } catch (e) { setTimeout(connect, 15000); return; }
    es.onopen = () => { live = true; mode(); };
    es.onmessage = m => { if (!running) return; try { handle(JSON.parse(m.data)); } catch (e) {} };
    es.onerror = () => { live = false; mode(); es.close(); setTimeout(connect, 15000); };
  }
  function mode() { $('mode').className = live ? 'live' : ''; $('mode').querySelector('span').textContent = live ? 'live from the plate' : 'recorded run'; }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const waitIdle = () => new Promise(res => { const t = setInterval(() => { if (!busyOp) { clearInterval(t); res(); } }, 200); });
  const cmdFor = op => op === 'matvec' ? { op, x: Array.from({ length: 16 }, () => +(Math.random() * 2 - 1).toFixed(3)) }
    : op === 'knobs' ? { op, discs: PLAIN.slice().sort(() => Math.random() - .5).slice(0, 5) }
    : op === 'axb' ? { op, fa: 3000, fb: 200, aa: 0.5, ab: 1.0 } : op === 'reach' ? { op, n: 24 } : { op };
  async function loadReplay() { if (!replay) try { replay = await (await fetch('replay/live_replay.json', { cache: 'no-cache' })).json(); } catch (e) {} return replay; }
  const GAP = { reach_point: 2200, play: 900, knobs: 900, reach_start: 400 };
  async function runAct(k) {
    enterAct(k); const a = ACTS[k];
    if (live) { busyOp = a.op; const ok = await fetch(ENGINE + '/cmd', { method: 'POST', body: JSON.stringify(cmdFor(a.op)) }).then(r => r.ok, () => false);
      if (ok) { await sleep(600); await waitIdle(); return; } live = false; mode(); }
    const R = await loadReplay(); if (!R) { cap('no recorded run found'); return; }
    busyOp = a.op; if (a.op === 'twin' || a.op === 'knobs') pulseTrain();
    for (const ev of R.ops[a.op] || []) { if (ev.type === 'busy') continue; await sleep(a.op === 'reach' && ev.type === 'knobs' ? 60 : GAP[ev.type] || 3400); handle(ev); }
    busyOp = null;
  }
  async function tour() { if (running) return; running = true; for (let k = 0; k < ACTS.length; k++) { await runAct(k); await sleep(k === ACTS.length - 1 ? 5000 : 6500); } finale(); running = false; }
  async function one(k) { if (running) return; running = true; await runAct(k); running = false; }
  function finale() { cur = -1; reachOn = false; chart([]); $('say').textContent = 'The metal computes.'; setBig('24 discs'); cap('one aluminium sheet');
    ACTS.forEach((a, j) => { const el = $('st' + j); el.classList.add('done'); el.classList.remove('on'); }); pulses.push({ t: simT + 2, a: 1.4 }); }

  // ---------------- controls: hidden until the mouse moves; keys for recording ----------------
  let uiT; addEventListener('mousemove', () => { document.body.classList.add('ui'); clearTimeout(uiT); uiT = setTimeout(() => document.body.classList.remove('ui'), 2200); });
  document.querySelectorAll('#ui button').forEach(b => b.onclick = () => { const v = b.dataset.act; if (v === 'tour') tour(); else if (v === 'full') document.documentElement.requestFullscreen?.(); else one(+v); });
  addEventListener('keydown', e => { if (e.key === ' ') { e.preventDefault(); tour(); } else if (e.key >= '1' && e.key <= '5') one(+e.key - 1); else if (e.key === 'f') document.documentElement.requestFullscreen?.(); });
  window.__live = { kick: a => pulses.push({ t: simT + 1, a }), tour, one, handle, state: () => ({ live, cur, busyOp, running }) };
  connect(); mode(); requestAnimationFrame(frame);
})();
