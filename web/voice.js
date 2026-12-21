/* The plate speaks: live view of engine op "say" (voice/NOTES.md), or a recorded run (replay/voice_replay.json).
 * Drawn as the two-layer network it is: code in -> the plate (layer 1, played quietly and averaged) -> tanh, one number at
 * a time -> the plate again (layer 2: the word you hear) -> the room. Lit in step with what the plate is doing. */
(() => {
  const ENGINE = 'http://127.0.0.1:8795';
  const $ = id => document.getElementById(id);
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const C = { a: '#ffd422', b: '#22d3ff', glow: '#2affd5', pearl: '#e9f1f3', mist: '#9fb2bb', mute: '#6b808b', line: 'rgba(233,241,243,.13)' };
  const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

  // ---------------- the pad ----------------
  const pad = $('pad');
  WORDS.forEach((w, i) => { const b = document.createElement('button'); b.textContent = i + 1; b.setAttribute('aria-label', 'Say ' + w); b.onclick = () => say([i + 1]); pad.appendChild(b); });
  const padOn = n => [...pad.children].forEach((b, i) => b.classList.toggle('on', i + 1 === n));
  function status(t) { const el = $('status'); el.textContent = t; el.classList.remove('arrive'); void el.offsetWidth; el.classList.add('arrive'); }
  function spell(w) { const el = $('word'); el.classList.add('spell'); el.innerHTML = [...w].map((c, i) => `<span style="animation-delay:${i * 70}ms">${c}</span>`).join(''); }

  // ---------------- the network ----------------
  // stage: 0 idle, 1 thinking (layer 1), 2 tanh, 3 speaking (layer 2), 4 heard
  const S = { stage: 0, t: 0, echo: null, heard: null, echoAt: 0, heardAt: 0 };
  const NIN = 7, NHID = 7;
  function layout(W, H) {
    const top = H * 0.2, bot = H * 0.64, col = [W * 0.07, W * 0.4, W * 0.73], ys = n => Array.from({ length: n }, (_, i) => top + (bot - top) * (n === 1 ? 0.5 : i / (n - 1)));
    return { inN: ys(NIN).map(y => [col[0], y]), hid: ys(NHID).map(y => [col[1], y]), out: [[col[2], (top + bot) / 2]], col, top, bot, wave: [H * 0.76, H * 0.98] };
  }
  function draw(now) {
    requestAnimationFrame(draw);
    const cv = $('cv'), dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    if (cv.width !== Math.round(W * dpr)) { cv.width = W * dpr; cv.height = H * dpr; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const L = layout(W, H), st = S.stage, t = (now - S.t) / 1000, fs = Math.max(12, W / 95), R = Math.max(5, H / 52);
    const lit1 = st === 1, lit2 = st === 3, done1 = st >= 2, done2 = st >= 4;
    // connections: layer 1 (in -> hidden) and layer 2 (hidden -> out) are the plate's weights
    const edge = (p, q, on, done, col, k) => {
      g.strokeStyle = on ? col : done ? 'rgba(233,241,243,.18)' : 'rgba(233,241,243,.07)'; g.lineWidth = on ? 1.6 : 1; g.globalAlpha = on ? 0.55 : 1;
      g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke(); g.globalAlpha = 1;
      if (on && !REDUCED) { const f = ((t * 1.3 + k * 0.137) % 1), x = p[0] + (q[0] - p[0]) * f, y = p[1] + (q[1] - p[1]) * f; g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 10; g.beginPath(); g.arc(x, y, 2.6, 0, 7); g.fill(); g.shadowBlur = 0; }
    };
    L.inN.forEach((p, i) => L.hid.forEach((q, j) => edge(p, q, lit1, done1, C.b, i * NHID + j)));
    L.hid.forEach((p, i) => edge(p, L.out[0], lit2, done2, C.glow, i));
    const node = (p, fill, glow, ring) => { g.fillStyle = fill; if (glow) { g.shadowColor = fill; g.shadowBlur = 18; } g.beginPath(); g.arc(p[0], p[1], R, 0, 7); g.fill(); g.shadowBlur = 0;
      if (ring) { g.strokeStyle = 'rgba(233,241,243,.35)'; g.lineWidth = 1; g.beginPath(); g.arc(p[0], p[1], R, 0, 7); g.stroke(); } };
    L.inN.forEach(p => node(p, st >= 1 ? C.a : '#1b2830', st === 1, st < 1));
    L.hid.forEach(p => node(p, st >= 2 ? (st === 2 ? C.pearl : C.b) : '#1b2830', st === 2, st < 2));
    g.font = `400 ${fs * 1.05}px "Geist Mono", monospace`; g.textAlign = 'center'; g.fillStyle = st === 2 ? C.pearl : C.mute; g.fillText('tanh', L.col[1], L.top - fs * 1.4);
    { const [ox, oy] = L.out[0], RO = R * 2.2, on = st >= 3, pulse = st === 3 && !REDUCED ? 1 + 0.12 * Math.sin(t * 9) : 1;   // the output: the sound itself, big
      if (on) { const halo = g.createRadialGradient(ox, oy, 0, ox, oy, RO * 4); halo.addColorStop(0, 'rgba(42,255,213,.45)'); halo.addColorStop(1, 'rgba(42,255,213,0)'); g.fillStyle = halo; g.beginPath(); g.arc(ox, oy, RO * 4, 0, 7); g.fill(); }
      g.fillStyle = on ? C.glow : '#1b2830'; if (on) { g.shadowColor = C.glow; g.shadowBlur = 30; } g.beginPath(); g.arc(ox, oy, RO * pulse, 0, 7); g.fill(); g.shadowBlur = 0;
      if (!on) { g.strokeStyle = 'rgba(233,241,243,.35)'; g.lineWidth = 1; g.beginPath(); g.arc(ox, oy, RO, 0, 7); g.stroke(); }
      if (st === 3 && !REDUCED) for (let k = 0; k < 5; k++) { const f = ((t * 1.4 + k / 5) % 1); g.strokeStyle = `rgba(42,255,213,${(1 - f) * .95})`; g.lineWidth = 4 * (1 - f) + 1.5;
        g.shadowColor = C.glow; g.shadowBlur = 14; g.beginPath(); g.arc(ox, oy, RO + f * W * 0.2, -0.8, 0.8); g.stroke(); g.shadowBlur = 0; } }
    g.font = `400 ${fs}px "Geist Mono", monospace`; g.textAlign = 'center';
    const lab = (x, s, on) => { g.fillStyle = on ? C.glow : C.mute; g.fillText(s, x, L.bot + fs * 2.2); };
    lab(L.col[0], 'code in', st === 1); lab((L.col[0] + L.col[1]) / 2, 'the plate, first pass', st === 1); lab((L.col[1] + L.col[2]) / 2, 'the plate, second pass', st === 3); lab(L.col[2] + W * 0.13, 'the room', st >= 3);
    const wave = (d, x0, x1, col, prog) => { if (!d) return; const [y0, y1] = L.wave, mid = (y0 + y1) / 2, m = Math.max(1e-9, ...d.map(Math.abs)), k = Math.floor(d.length * prog);
      g.fillStyle = C.line; g.fillRect(x0, mid - .5, x1 - x0, 1); g.strokeStyle = col; g.lineWidth = Math.max(1.6, W / 700); g.beginPath();
      for (let i = 0; i < k; i++) { const x = x0 + i / (d.length - 1) * (x1 - x0), y = mid - d[i] / m * (y1 - y0) / 2; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); };
    wave(S.echo, L.col[0], L.col[1], C.b, REDUCED ? 1 : Math.min(1, (now - S.echoAt) / 500));
    wave(S.heard, L.col[1] + W * 0.03, W - 2, C.glow, REDUCED ? 1 : Math.min(1, (now - S.heardAt) / 500));
  }
  requestAnimationFrame(draw);
  const go = s => { S.stage = s; S.t = performance.now(); };

  // ---------------- events, in step with the plate ----------------
  let cur = null;
  function handle(d) {
    switch (d.type) {
      case 'say_start': { cur = d; const n = WORDS.indexOf(d.word) + 1; $('digit').textContent = n; $('digit').classList.remove('dim'); $('word').innerHTML = ''; padOn(n);
        S.echo = null; S.heard = null; go(1); status('The plate is thinking…'); window.POOL?.drop(-.5, .1, .7, 'a'); break; }
      case 'say_think': S.echo = d.ear; S.echoAt = performance.now(); go(2); status('tanh, one number at a time'); window.POOL?.drop(-.05, 0, .6, 'b'); break;
      case 'say_speak': S.wordEnds = performance.now() + 270 + (cur ? cur.seconds * 1000 : 500);
        setTimeout(() => { go(3); status('The plate speaks.'); spell(cur ? cur.word : ''); window.POOL?.ring(.3, 0, 'glow', .7); }, 270); break;   // the word starts ~0.27 s after this
      case 'say_heard': setTimeout(() => { S.heard = d.room; S.heardAt = performance.now(); go(4); status('Heard in the room.'); window.POOL?.ring(.6, 0, 'glow', .4); },
        Math.max(0, (S.wordEnds || 0) + 250 - performance.now())); break;   // only once the word has finished playing: the page follows the sound
    }
  }

  // ---------------- live or recorded ----------------
  let live = false, replay = null, playing = false;
  function mode() { $('mode').className = live ? 'live' : ''; $('mode').querySelector('span').textContent = live ? 'live from the plate' : 'recorded run'; }
  function connect() {
    let es; try { es = new EventSource(ENGINE + '/events'); } catch (e) { setTimeout(connect, 15000); return; }
    es.onopen = () => { live = true; mode(); };
    es.onmessage = m => { try { const d = JSON.parse(m.data); if (d.type.startsWith('say')) handle(d); } catch (e) {} };
    es.onerror = () => { live = false; mode(); es.close(); setTimeout(connect, 15000); };
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function say(words) {
    if (live) { const r = await fetch(ENGINE + '/cmd', { method: 'POST', body: JSON.stringify({ op: 'say', words }) }).catch(() => null); if (r && r.ok) return; }
    if (playing) return; playing = true;
    if (!replay) { try { replay = await (await fetch('replay/voice_replay.json', { cache: 'no-cache' })).json(); } catch (e) { replay = { words: {} }; } }
    for (const w of words) { const evs = replay.words[WORDS[w - 1]]; if (!evs) continue; for (const ev of evs) { await sleep(ev.dt * 1000); handle(ev); } await sleep(2000); }
    playing = false;
  }
  addEventListener('keydown', e => { if (e.key === ' ') { e.preventDefault(); say([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); } else if (/^[0-9]$/.test(e.key)) say([e.key === '0' ? 10 : +e.key]); else if (e.key === 'f') document.documentElement.requestFullscreen?.(); });
  window.__voice = { say, handle, state: () => ({ live, playing, stage: S.stage }) };
  connect(); mode();
})();
