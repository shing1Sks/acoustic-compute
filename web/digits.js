/* The plate reads digits: a small neural network (64 -> 16 -> 10) whose multiply-adds are done by the plate.
 * Each layer is a matrix times a vector: the weights are cut into tiles of 2 rows x 6 columns, each tile is one click
 * train into the metal (engine POST /blocks), read twice 0.5 ms apart. The laptop only scales by powers of two, adds
 * the tiles' partial sums, applies tanh between the layers and picks the largest output. */
(() => {
  const ENGINE = 'http://127.0.0.1:8795', $ = id => document.getElementById(id), K = 6, R = 2;
  let M = null, pix = new Float64Array(64), live = false, busy = false, auto = true, ti = 0, drawing = 0, lastDraw = 0;
  const cells = [], bars = [];
  for (let i = 0; i < 64; i++) { const c = document.createElement('i'); $('pad').appendChild(c); cells.push(c); }
  for (let k = 0; k < 10; k++) { const r = document.createElement('div'); r.className = 'bar'; r.innerHTML = `<span>${k}</span><b></b>`; $('bars').appendChild(r); bars.push(r); }
  const paint = () => cells.forEach((c, i) => c.style.background = `rgba(255,212,34,${0.06 + 0.94 * pix[i]})`);
  const p2 = a => { const m = Math.max(...a.map(Math.abs)); return m > 0 ? 2 ** Math.max(0, Math.ceil(Math.log2(m))) : 1; };

  let macs = 0, plateMs = 0;
  async function matvec(W, x) {                       // y = W x, every multiply in the metal
    const m = W.length, n = x.length, sw = p2(W.flat()), sx = p2([...x]), tiles = [];
    for (let i0 = 0; i0 < n; i0 += K) {
      const v = [...x.slice(i0, i0 + K)].map(t => t / sx); if (!v.some(t => t)) continue;
      for (let j0 = 0; j0 < m; j0 += R) { const rows = Math.min(R, m - j0), Wt = [];
        for (let r = 0; r < R; r++) Wt.push(v.map((_, c) => r < rows ? W[j0 + r][i0 + c] / sw : 0));
        tiles.push([j0, rows, { v, W: Wt }]); }
    }
    const y = new Array(m).fill(0);
    for (let c = 0; c < tiles.length; c += 96) {
      const chunk = tiles.slice(c, c + 96); let o;
      for (let a = 0; a < 3; a++) {
        const r = await fetch(ENGINE + '/blocks', { method: 'POST', body: JSON.stringify({ blocks: chunk.map(t => t[2]), dt_ms: 4, delta_ms: 0.5, nclk: 2 }) });
        if (!r.ok) throw new Error('engine ' + r.status); o = await r.json(); if (!o.bad) break; }
      chunk.forEach(([j0, rows, b], k) => { for (let r = 0; r < rows; r++) y[j0 + r] += o.y[k * R + r]; macs += rows * b.v.length; });
      plateMs += o.period_ms;
    }
    return y.map(t => t * sw * sx);
  }

  async function read() {
    if (busy || !M) return; busy = true; macs = 0; plateMs = 0; const t0 = performance.now();
    $('guess').classList.add('wait');
    try {
      const z1 = (await matvec(M.W1, pix)).map((t, j) => Math.tanh(t + M.b1[j]));     // layer 1 in the metal, tanh here
      const z2 = (await matvec(M.W2, z1)).map((t, j) => t + M.b2[j]);                   // layer 2 in the metal
      const top = z2.indexOf(Math.max(...z2)), ex = z2.map(t => Math.exp(t - z2[top])), s = ex.reduce((a, b) => a + b, 0);
      bars.forEach((b, k) => { b.classList.toggle('top', k === top); b.querySelector('b').style.width = (100 * ex[k] / s).toFixed(1) + '%'; });
      $('guess').textContent = top; $('guess').classList.remove('wait');
      if (!live) { live = true; mode(); }
      const truth = auto && M.digits[ti] ? ` · the digit was ${M.digits[ti][0]}` : '';
      $('foot').textContent = `${macs.toLocaleString()} multiply-adds done by the plate in ${(plateMs / 1000).toFixed(2)} s of clicks${truth}`;
    } catch (e) { live = false; mode(); $('guess').textContent = '·'; $('foot').textContent = 'Start the plate engine (python engine/plate_engine.py) and the plate will read the digits.'; }
    busy = false;
  }
  function mode() { $('mode').className = live ? 'live' : ''; $('mode').querySelector('span').textContent = live ? 'live from the plate' : 'engine not running'; }

  function next() { if (!M) return; ti = (ti + 1) % M.digits.length; pix = Float64Array.from(M.digits[ti][1]); auto = true; paint(); read(); }
  function cellAt(e) { const r = $('pad').getBoundingClientRect(); const cx = Math.floor((e.clientX - r.left) / r.width * 8), cy = Math.floor((e.clientY - r.top) / r.height * 8); return cx >= 0 && cx < 8 && cy >= 0 && cy < 8 ? cy * 8 + cx : -1; }
  function ink(e) {                                    // a soft brush: the cell and a little of its neighbours
    const i = cellAt(e); if (i < 0) return; const x = i % 8, y = i >> 3;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx > 7 || yy > 7) continue;
      const k = yy * 8 + xx, w = dx || dy ? 0.35 : 1; pix[k] = drawing > 0 ? Math.min(1, pix[k] + w) : Math.max(0, pix[k] - w); }
    paint();
  }
  $('pad').addEventListener('pointerdown', e => { if (auto) { pix.fill(0); auto = false; } drawing = e.button === 2 ? -1 : 1; ink(e); });
  $('pad').addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('pointermove', e => { if (drawing) ink(e); });
  addEventListener('pointerup', () => { if (drawing) { drawing = 0; lastDraw = performance.now(); setTimeout(() => { if (performance.now() - lastDraw > 550) read(); }, 600); } });
  addEventListener('keydown', e => { if (e.key === 'c' || e.key === 'C') { pix.fill(0); auto = false; paint(); $('guess').textContent = '·'; } if (e.key === 'n' || e.key === 'N' || e.key === ' ') next(); });

  fetch('assets/digits.json').then(r => r.json()).then(j => { M = j; ti = -1; next();
    setInterval(() => { if (auto && !busy && live) next(); }, 3500); });
  paint(); mode();
})();
