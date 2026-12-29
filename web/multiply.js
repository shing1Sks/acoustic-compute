/* The plate multiplies: times tables (auto) and a calculator (C), live on the real plate (engine POST /mul), or a recorded
 * run (replay/mul_replay.json). Any two numbers: each is scaled into -1..1 by a power of two (the way computers keep
 * numbers anyway), the plate multiplies the two scaled numbers (a = how loud the click is, b = two echo points picked by
 * when the click lands; 12 readings averaged), and the same powers of two scale the answer back. */
(() => {
  const ENGINE = 'http://127.0.0.1:8795';
  const $ = id => document.getElementById(id);
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const C = { pearl: '#e9f1f3', mist: '#9fb2bb', mute: '#6b808b', line: 'rgba(233,241,243,.13)', glow: '#2affd5', a: '#ffd422', b: '#22d3ff' };
  const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
  const sup = n => String(n).split('').map(c => SUP[c] || c).join('');
  const num = (v, d = 3) => { if (!isFinite(v)) return '–'; let s = Math.abs(v).toFixed(d); if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, ''); return (v < 0 && +s !== 0 ? '−' : '') + s; };
  const nice = v => Math.abs(v) >= 100 ? num(v, 1) : Math.abs(v) >= 10 ? num(v, 2) : num(v, 3);
  const split = v => { if (v === 0) return { m: 0, e: 0 }; const e = Math.max(0, Math.ceil(Math.log2(Math.abs(v)) - 1e-12)); return { m: v / 2 ** e, e }; };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const POOL = () => window.POOL || { drop() {}, ring() {}, rain() {} };

  // ---------------- the trace: the ear's own recording around the reading ----------------
  let lastTrace = null;
  function drawTrace(tr, a, prog = 1) {
    lastTrace = [tr, a]; const cv = $('trace'), dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    if (!tr) return; const fs = Math.max(12, W / 62), padL = fs * .5, padB = fs * 2.2, top = fs * 3.2, mid = top + (H - padB - top) / 2, amp = (H - padB - top) / 2;
    const t0 = tr.t0_ms, t1 = t0 + tr.ear.length * tr.dt_ms, X = t => padL + (t - t0) / (t1 - t0) * (W - 2 * padL), m = Math.max(1e-9, ...tr.ear.map(Math.abs)), Y = v => mid - v / m * amp * .9;
    g.fillStyle = C.line; g.fillRect(padL, mid - .5, W - 2 * padL, 1);
    g.font = `400 ${fs}px "Geist Mono", monospace`; g.fillStyle = C.mute; g.textAlign = 'center';
    for (let t = Math.ceil(t0); t <= t1; t++) g.fillText(t === 0 ? 'read' : `${num(t, 0)} ms`, X(t), H - fs * .6);
    // the clicks: when each landed before the reading, and how loud (a)
    tr.clicks.slice().sort((p, q) => p[0] - q[0]).forEach(([ms, k], i) => { const x = X(ms), h = k * amp * .85; g.fillStyle = C.a; g.shadowColor = C.a; g.shadowBlur = 12; g.fillRect(x - 2, h > 0 ? mid - h : mid, 4, Math.abs(h)); g.shadowBlur = 0;
      g.fillStyle = C.a; g.fillText(`${(-ms).toFixed(2)} ms`, x, top - fs * (i % 2 ? 0.4 : 1.6)); });   // two heights: close clicks never collide
    // the ear's recording, drawn in
    const k = Math.floor(tr.ear.length * prog); g.strokeStyle = 'rgba(233,241,243,.85)'; g.lineWidth = Math.max(2, W / 520); g.lineJoin = 'round'; g.beginPath();
    for (let i = 0; i < k; i++) { const x = X(t0 + i * tr.dt_ms), y = Y(tr.ear[i]); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
    if (prog >= 1) { const i0 = Math.round(-t0 / tr.dt_ms), x = X(0), y = Y(tr.ear[i0]); g.strokeStyle = C.glow; g.lineWidth = 2; g.shadowColor = C.glow; g.shadowBlur = 18;
      g.beginPath(); g.moveTo(x, top); g.lineTo(x, H - padB); g.stroke(); g.fillStyle = C.glow; g.beginPath(); g.arc(x, y, Math.max(5, W / 150), 0, 7); g.fill(); g.shadowBlur = 0; }
  }
  addEventListener('resize', () => lastTrace && drawTrace(...lastTrace));

  // ---------------- one product, step by step ----------------
  let live = false, replay = null, ri = 0;
  async function plateMul(ma, mb) {
    if (live) { try { const r = await fetch(ENGINE + '/mul', { method: 'POST', body: JSON.stringify({ pairs: [[ma, mb]], repeat: 12 }) }); if (r.ok) return await r.json(); } catch (e) {} live = false; mode(); }
    if (!replay) { try { replay = await (await fetch('replay/mul_replay.json', { cache: 'no-cache' })).json(); } catch (e) { replay = { rounds: [] }; } }
    const R = replay.rounds.length ? replay.rounds.reduce((best, r) => Math.abs(r.pairs[0][0] - ma) + Math.abs(r.pairs[0][1] - mb) < Math.abs(best.pairs[0][0] - ma) + Math.abs(best.pairs[0][1] - mb) ? r : best) : null;
    if (!R) return null; await sleep(450); return R;     // recorded: the nearest recorded product
  }
  function light(i, on) { document.querySelector(`#steps .t[data-i="${i}"]`).classList.toggle('in', on); }
  function arrive(el) { el.classList.remove('arrive'); void el.offsetWidth; el.classList.add('arrive'); }
  async function compute(a, b) {
    const A = split(a), B = split(b), E = A.e + B.e;
    $('eq').innerHTML = `<span class="a">${num(a)}</span><span class="x">×</span><span class="b">${num(b)}</span>`; arrive($('eq'));
    $('ans').textContent = '·'; $('ex').textContent = nice(a * b); $('off').textContent = ''; [0, 1, 2].forEach(i => light(i, false)); drawTrace(null);
    $('s0').innerHTML = `<span class="ya">${num(a)} = ${num(A.m, 4)}×2${sup(A.e)}</span><span style="display:inline-block;width:1.6em"></span><span class="yb">${num(b)} = ${num(B.m, 4)}×2${sup(B.e)}</span>`;
    $('s1').textContent = ''; $('s2').textContent = '';
    await sleep(250); light(0, true); POOL().drop(-.45, .05, 1, 'a'); POOL().drop(.45, -.05, 1, 'b'); window.PLATE3D?.click(1.2);
    const o = await plateMul(A.m, B.m); if (!o) { $('ans').textContent = 'start the engine'; return null; }
    const y = o.y[0], Y = y * 2 ** E;
    $('s1').innerHTML = `<span class="ya">${num(A.m, 4)}</span> × <span class="yb">${num(B.m, 4)}</span> → <span class="glowtext">${num(y, 4)}</span><span style="display:inline-block;width:1.6em"></span><span style="color:var(--mute)">(${o.repeat || 1} readings, averaged)</span>`;
    light(1, true); POOL().ring(0, 0, 'glow', .55);
    if (o.trace) { const t0 = performance.now(); const go = () => { const p = REDUCED ? 1 : Math.min(1, (performance.now() - t0) / 700); drawTrace(o.trace, A.m, p); if (p < 1) requestAnimationFrame(go); }; go(); }
    await sleep(750);
    $('s2').innerHTML = `${num(y, 4)} × 2${sup(E)} = <span class="glowtext">${nice(Y)}</span>`; light(2, true);
    const el = $('ans'), t1 = performance.now(); const cnt = () => { const k = REDUCED ? 1 : Math.min(1, (performance.now() - t1) / 800); el.textContent = nice(Y * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(cnt); }; cnt();
    const ex = a * b, pct = Math.abs(Y - ex) / Math.max(Math.abs(ex), 0.05 * 2 ** E) * 100;   // off, as a share of the exact answer
    $('off').textContent = `(${pct < 10 ? pct.toFixed(1) : pct.toFixed(0)}% off)`;
    return { Y, ex };
  }

  // ---------------- times tables (auto) ----------------
  const TABLES = [8, 9, 7, 6, 12, 13];
  let paused = false, modeName = 'table', runId = 0;
  function card(title, step, rows) { $('cardTitle').textContent = title; $('cardStep').textContent = step; $('rows').innerHTML = rows.map(r => `<div class="row"><span class="q">${r}</span><span class="p">–</span><span class="e"></span></div>`).join(''); }
  async function tables(id) {
    for (let k = 0; id === runId; k = (k + 1) % TABLES.length) {
      const T = TABLES[k]; card(`${T} × 1 … ${T} × 10`, `Table of ${T}`, Array.from({ length: 10 }, (_, i) => `${T} × ${i + 1}`)); arrive($('card'));
      for (let n = 1; n <= 10 && id === runId; n++) {
        while (paused && id === runId) await sleep(200);
        const row = $('rows').children[n - 1]; row.classList.add('now');
        const r = await compute(T, n); if (id !== runId) return;
        row.classList.remove('now'); if (r) { row.classList.add('done'); row.querySelector('.p').textContent = num(r.Y, 1); row.querySelector('.e').textContent = num(r.ex, 0); }
        await sleep(1500);
      }
      await sleep(2500);
    }
  }
  // ---------------- calculator (C) ----------------
  const hist = [];
  async function calcGo() {
    const parse = s => parseFloat(String(s).replace(/[−–]/g, '-').replace(/,/g, ''));
    const a = parse($('ia').value), b = parse($('ib').value); if (!isFinite(a) || !isFinite(b)) { $('ia').focus(); return; }
    $('go').disabled = true; const r = await compute(a, b); $('go').disabled = false;
    if (r) { hist.unshift(`${num(a)} × ${num(b)}`); hist.length = Math.min(hist.length, 10); hist._v = [[r.Y, r.ex], ...(hist._v || [])].slice(0, 10);
      card('Your numbers', 'Calculator', hist); [...$('rows').children].forEach((row, i) => { row.classList.add('done'); row.querySelector('.p').textContent = nice(hist._v[i][0]); row.querySelector('.e').textContent = nice(hist._v[i][1]); }); }
  }
  function setMode(m) {
    modeName = m; runId++; document.body.classList.toggle('calc', m === 'calc');
    if (m === 'calc') { $('kick').textContent = 'Calculator: type two numbers, Enter'; card('Your numbers', 'Calculator', hist.length ? hist : []); setTimeout(() => $('ia').focus(), 50); }
    else { $('kick').textContent = 'Times tables, on the plate'; tables(runId); }
  }
  $('go').onclick = calcGo;
  [$('ia'), $('ib')].forEach(el => el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (el.id === 'ia' && !$('ib').value) $('ib').focus(); else calcGo(); } else if (e.key === 'Escape') setMode('table'); }));

  // ---------------- live or recorded; keys ----------------
  function mode() { $('mode').className = live ? 'live' : ''; $('mode').querySelector('span').textContent = live ? 'live from the plate' : 'recorded run'; }
  let uiT; addEventListener('mousemove', () => { document.body.classList.add('ui'); clearTimeout(uiT); uiT = setTimeout(() => document.body.classList.remove('ui'), 2500); });
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (k === 'c') { e.preventDefault(); setMode(modeName === 'calc' ? 'table' : 'calc'); } else if (k === 't') setMode('table');
    else if (k === ' ') { e.preventDefault(); paused = !paused; } else if (k === 'f') document.documentElement.requestFullscreen?.();
  });
  window.__mul = { compute, setMode, state: () => ({ live, mode: modeName, paused }) };
  (async () => { try { const r = await fetch(ENGINE + '/health'); live = r.ok; } catch (e) {} mode(); setMode('table'); })();
})();
