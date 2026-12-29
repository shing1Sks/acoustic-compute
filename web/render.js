/* The plate renders: a small 3D arena whose camera transform is computed by the plate (engine POST /frame).
 *
 * Every frame, each nearby point of the world (wall corners, drones) is moved into the camera's view by a rotation:
 *   x_cam = dx*cos(t) - dz*sin(t)      z_cam = dx*sin(t) + dz*cos(t)
 * Those multiply-adds are done by the metal: dx and dz become clicks (loudness = value), cos and sin become *when* each
 * click lands in the plate's echo, and the ear reads the sum. The laptop only does per-number steps around that: subtracting
 * the player's position, a power-of-two scale per point (so the metal always works near full scale), the perspective divide,
 * and drawing pixels. "Exact" mode draws the same frame from the laptop's own sums, for comparison.
 */
(() => {
  const ENGINE = 'http://127.0.0.1:8795';
  const Q = new URLSearchParams(location.search), CLASSIC = Q.has('classic'), SLOT_MS = +(Q.get('slot') || 5), INFLIGHT = +(Q.get('inflight') || 14);   // ?classic = the original 8 ms rows; ?slot=4 = tighter slots
  const $ = id => document.getElementById(id);
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------------- the world: 5x5 cells of 4 m, walls on the grid ----------------
  const CELL = 4, NG = 6, pid = (i, j) => i * NG + j, PT = [];
  for (let i = 0; i < NG; i++) for (let j = 0; j < NG; j++) PT[pid(i, j)] = [i * CELL, j * CELL];
  const WALLS = [];
  const wall = (a, b, c, d) => WALLS.push([pid(a, b), pid(c, d)]);
  for (let i = 0; i < 5; i++) { wall(i, 0, i + 1, 0); wall(i + 1, 5, i, 5); wall(0, i + 1, 0, i); wall(5, i, 5, i + 1); }
  wall(1, 1, 1, 2); wall(1, 2, 2, 2); wall(3, 1, 4, 1); wall(4, 1, 4, 2); wall(2, 3, 3, 3); wall(3, 3, 3, 4); wall(1, 3, 1, 4); wall(4, 3, 4, 4);
  wall(2, 2, 3, 2); wall(3, 2, 3, 3); wall(2, 2, 2, 3);                    // a central block: no open hall, walls stay in view
  const EMBLEM = new Set([2, 7, 13, 21, 25, 29]);          // walls carrying a brass disc
  const solid = (x, z) => { if (x < 0.4 || z < 0.4 || x > 20 - 0.4 || z > 20 - 0.4) return true;   // collision: distance to wall segments
    for (const [a, b] of WALLS) { const [x1, z1] = PT[a], [x2, z2] = PT[b], vx = x2 - x1, vz = z2 - z1, t = Math.max(0, Math.min(1, ((x - x1) * vx + (z - z1) * vz) / (vx * vx + vz * vz)));
      if (Math.hypot(x - x1 - t * vx, z - z1 - t * vz) < 0.45) return true; } return false; };

  const cross = (ax, az, bx, bz, cx, cz, dx, dz) => { const o = (px, pz, qx, qz, rx, rz) => Math.sign((qx - px) * (rz - pz) - (qz - pz) * (rx - px));
    return o(ax, az, bx, bz, cx, cz) !== o(ax, az, bx, bz, dx, dz) && o(cx, cz, dx, dz, ax, az) !== o(cx, cz, dx, dz, bx, bz); };
  const sees = (x1, z1, x2, z2) => !WALLS.some(([a, b]) => cross(x1, z1, x2, z2, PT[a][0], PT[a][1], PT[b][0], PT[b][1]));   // nothing in between
  // drones: brass-and-silver discs that hover along short paths
  const DRONES = [{ a: [10, 4.8], b: [14, 4.8] }, { a: [14, 10], b: [14, 14] }, { a: [6, 14], b: [6, 18] }, { a: [5.5, 10], b: [7, 11] }]
    .map((d, k) => ({ ...d, k, kind: k % 2 ? 'fb' : 'hum', ph: k * 1.7, alive: true, hit: 0, back: 0, pos: [...d.a] }));   // two floating Hums, two walking Feedbacks
  let lastMove = 0;
  function moveDrones(t) { const dt = Math.min(0.1, t - lastMove); lastMove = t;
    for (const d of DRONES) {
      if (!d.alive) { if (t > d.back) { d.alive = true; d.hit = 0; d.pos = [...d.a]; d.seen = 0; } continue; }
      const dx = me.x - d.pos[0], dz = me.z - d.pos[1], dist = Math.hypot(dx, dz), stop = d.kind === 'fb' ? 2.4 : 3.2, sp = d.kind === 'fb' ? 0.75 : 0.45;
      if (dist < 8 && dist > stop && sees(d.pos[0], d.pos[1], me.x, me.z)) {   // they come for you, if they can see you
        const nx = d.pos[0] + dx / dist * sp * dt, nz = d.pos[1] + dz / dist * sp * dt;
        if (!solid(nx, d.pos[1])) d.pos[0] = nx; if (!solid(d.pos[0], nz)) d.pos[1] = nz;
      } else if (dist >= 8) {                                            // otherwise drift back along their beat
        const s = 0.5 - 0.5 * Math.cos(t * 0.35 + d.ph), tx = d.a[0] + (d.b[0] - d.a[0]) * s, tz = d.a[1] + (d.b[1] - d.a[1]) * s, ex = tx - d.pos[0], ez = tz - d.pos[1], e = Math.hypot(ex, ez);
        if (e > 0.05) { const k = Math.min(1, sp * dt / e); d.pos[0] += ex * k; d.pos[1] += ez * k; }
      }
    } }

  // ---------------- the player: auto walk (a loop through the rooms) or keys ----------------
  const WAY = [[0.5, 0.5], [2.5, 0.5], [4.5, 0.5], [4.5, 2.5], [4.5, 4.5], [2.5, 4.5], [0.5, 4.5], [0.5, 2.5]].map(([i, j]) => [i * CELL, j * CELL]);
  const me = { x: 2, z: 2, th: Math.PI / 2, wp: 1 };
  let auto = true, lastKey = 0; const keys = new Set();
  function stepPlayer(dt, t) {
    if (keys.size) { auto = false; lastKey = t; } else if (!auto && t - lastKey > 10) auto = true;
    let fwd = 0, turn = 0;
    if (auto) {
      const foe = DRONES.filter(d => d.alive && Math.hypot(d.pos[0] - me.x, d.pos[1] - me.z) < 3.5 && sees(me.x, me.z, d.pos[0], d.pos[1])).sort((a, b) => Math.hypot(a.pos[0] - me.x, a.pos[1] - me.z) - Math.hypot(b.pos[0] - me.x, b.pos[1] - me.z))[0];
      const [wx, wz] = foe ? foe.pos : WAY[me.wp], dx = wx - me.x, dz = wz - me.z, want = Math.atan2(dx, dz);   // a creature close by: stop, face it
      let d = want - me.th; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
      turn = Math.max(-1, Math.min(1, d * 2.5)); fwd = foe ? 0 : Math.abs(d) < 0.6 ? 1 : 0.25;
      if (!foe && Math.hypot(dx, dz) < 2.2) me.wp = (me.wp + 1) % WAY.length;          // turn early: look down the next corridor, not into the corner
    } else {
      if (keys.has('ArrowUp') || keys.has('w')) fwd += 1; if (keys.has('ArrowDown') || keys.has('s')) fwd -= 1;
      if (keys.has('ArrowLeft') || keys.has('a')) turn -= 1; if (keys.has('ArrowRight') || keys.has('d')) turn += 1;
    }
    me.th += turn * 1.1 * dt; const sp = fwd * 1.6 * dt, nx = me.x + Math.sin(me.th) * sp, nz = me.z + Math.cos(me.th) * sp;
    const blocked = (x, z) => solid(x, z) || DRONES.some(d => d.alive && Math.hypot(d.pos[0] - x, d.pos[1] - z) < 1.6);   // creatures are solid too
    if (!blocked(nx, me.z)) me.x = nx; if (!blocked(me.x, nz)) me.z = nz;
  }

  // ---------------- one frame: which points, the rows the metal computes ----------------
  const prevZ = new Map();     // last camera depth seen for each point (from the metal): skip points well behind us
  function buildFrame() {
    const ids = [], pos = [];
    const near = id => { const [x, z] = PT[id], d = Math.hypot(x - me.x, z - me.z); if (d > 8) return false; const p = prevZ.get(id);
      if (!p || d < 3) return true;
      if (p.z > -2.5 && !(p.z > 0.5 && Math.abs(p.x / p.z) > 1.6)) return true;      // in front and inside (or near) the view: compute it
      const turned = Math.abs(Math.atan2(Math.sin(me.th - p.th), Math.cos(me.th - p.th))), moved = Math.hypot(me.x - p.cx, me.z - p.pz);
      return turned > 0.3 || moved > 1; };                                          // ...unless we have turned or moved since
    const keep = new Set();
    for (const [a, b] of WALLS) if (near(a) || near(b)) { const da = Math.hypot(PT[a][0] - me.x, PT[a][1] - me.z), db = Math.hypot(PT[b][0] - me.x, PT[b][1] - me.z);
      if (Math.min(da, db) < 7.5) { keep.add(a); keep.add(b); } }
    for (const id of keep) { ids.push(id); pos.push(PT[id]); }
    for (const d of DRONES) { const dd = Math.hypot(d.pos[0] - me.x, d.pos[1] - me.z); if (dd < 12 && (d.alive || d.hit > 0)) { ids.push('d' + d.k); pos.push(d.pos); } }
    const c = Math.cos(me.th), s = Math.sin(me.th), rows = [], scale = [];
    for (const [x, z] of pos) {
      const dx = x - me.x, dz = z - me.z, m = Math.max(Math.abs(dx), Math.abs(dz), 0.25), sc = Math.pow(2, Math.ceil(Math.log2(m)));
      scale.push(sc); const vx = dx / sc, vz = dz / sc;
      rows.push([vx, c, vz, -s], [vx, s, vz, c]);        // right = dx cos - dz sin ; forward = dx sin + dz cos
    }
    return { ids, scale, rows, cam: [me.x, me.z, me.th], drones: DRONES.map(d => [d.alive ? 1 : 0, +d.hit.toFixed(2)]) };
  }

  // ---------------- drawing: 192x120, columns with a depth buffer ----------------
  const view = $('view'), vg = view.getContext('2d'), W = view.width, H = view.height, img = vg.createImageData(W, H), px = img.data;
  const F = (W / 2) / Math.tan(37 * Math.PI / 180), EYE = 1.5, WH = 3, NEAR = 0.15, FOG = [12, 19, 26];
  const zbuf = new Float32Array(W);
  const fogMix = (c, z) => { const b = 0.22 + 1.05 / (1 + (z / 4.2) ** 2), f = Math.min(1, Math.max(0, (z - 2.5) / 6.5)) ** 1.25;   // a lantern: warm and bright up close, into blue dark
    const r = c[0] * b * 1.06, g = c[1] * b * 0.98, bl = c[2] * b * 0.9; return [r + (FOG[0] - r) * f, g + (FOG[1] - g) * f, bl + (FOG[2] - bl) * f]; };
  // ---------------- assets (assets/*.png, made by the Neon jobs); the procedural look below is the fallback ----------------
  const TEX = {}, ASSETS = ['fb_walk_0', 'fb_walk_1', 'fb_attack_0', 'fb_attack_1', 'fb_pain', 'fb_die_0', 'fb_die_1', 'fb_die_2', 'fb_die_3', 'wall_panel', 'wall_disc', 'wall_wires', 'wall_vent', 'wall_light', 'hum_idle_0', 'hum_idle_1', 'hum_hurt', 'hum_die_0', 'hum_die_1', 'hum_die_2', 'hum_die_3', 'clicker_idle', 'clicker_fire_0', 'clicker_fire_1'];
  ASSETS.forEach(n => { const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
    TEX[n] = { w: im.width, h: im.height, d: g.getImageData(0, 0, im.width, im.height).data }; }; im.src = 'assets/' + n + '.png'; });
  const WALLTEX = w => { if (EMBLEM.has(w)) return 'wall_disc'; const h = (w * 37 + 11) % 10; return h === 5 ? 'wall_wires' : h === 6 ? 'wall_vent' : h === 7 ? 'wall_light' : 'wall_panel'; };
  const sample = (t, fx, fy) => { const x = Math.min(t.w - 1, Math.max(0, Math.floor(fx * t.w))), y = Math.min(t.h - 1, Math.max(0, Math.floor(fy * t.h))), k = (y * t.w + x) * 4; return [t.d[k], t.d[k + 1], t.d[k + 2], t.d[k + 3]]; };
  const spriteMix = (c, z) => { const b = Math.min(1, 0.45 + 0.75 / (1 + (z / 5) ** 2)), f = Math.min(1, Math.max(0, (z - 3) / 7)) ** 1.25;   // sprites carry their own lighting: no lantern boost
    return [c[0] * b + (FOG[0] - c[0] * b) * f, c[1] * b + (FOG[1] - c[1] * b) * f, c[2] * b + (FOG[2] - c[2] * b) * f]; };
  function texel(u, v, w, side) {
    const t = TEX[WALLTEX(w)];
    if (t) { const c = sample(t, ((u % 2) + 2) % 2 / 2, 1 - v / WH), m = side ? 1 : 0.86; return [c[0] * m, c[1] * m, c[2] * m]; }            // brushed aluminium panels 1 m square, seams, rivets; some walls carry a brass disc
    const fu = u - Math.floor(u), fv = v - Math.floor(v), brush = 8 * Math.sin(v * 97.0 + Math.floor(u) * 13.1) + 5 * Math.sin(u * 41.3);
    let c = side ? 156 : 128; c += brush;
    if (fu < 0.05 || fv < 0.05) c -= 52; else if ((fu < 0.13 || fu > 0.87) && (fv < 0.13 || fv > 0.87)) c += 34;
    let col = [c * 0.92, c * 0.97, c];
    if (EMBLEM.has(w)) { const du = u - 2, dv = v - 1.55, r = Math.hypot(du, dv * 1.0);
      if (r < 0.55) col = r < 0.36 ? [214, 220, 224] : [196, 146, 58]; if (r < 0.1) col = [92, 200, 255]; }
    return col;
  }
  function draw(cam, exact) {
    // sky (dark) and floor: a gradient by row only
    for (let y = 0; y < H; y++) { const fl = y > H / 2, z = fl ? F * EYE / Math.max(0.5, y - H / 2 + 0.5) : F * (WH - EYE) / Math.max(0.5, H / 2 - y + 0.5);
      const c = fogMix(fl ? [70, 70, 72] : [26, 32, 40], z); for (let x = 0; x < W; x++) { const k = (y * W + x) * 4; px[k] = c[0]; px[k + 1] = c[1]; px[k + 2] = c[2]; px[k + 3] = 255; } }
    zbuf.fill(1e9); const colW = new Int16Array(W).fill(-1), colU = new Float32Array(W);
    WALLS.forEach(([a, b], w) => {
      const A = cam.get(a), B = cam.get(b); if (!A || !B) return;
      let [xa, za] = A, [xb, zb] = B, ua = 0, ub = CELL;
      if (za < NEAR && zb < NEAR) return;
      if (za < NEAR) { const t = (NEAR - za) / (zb - za); xa += (xb - xa) * t; ua += (ub - ua) * t; za = NEAR; }
      if (zb < NEAR) { const t = (NEAR - zb) / (za - zb); xb += (xa - xb) * t; ub += (ua - ub) * t; zb = NEAR; }
      let sa = W / 2 + F * xa / za, sb = W / 2 + F * xb / zb;
      if (sa > sb) { [sa, sb] = [sb, sa]; [za, zb] = [zb, za]; [ua, ub] = [ub, ua]; }
      const c0 = Math.max(0, Math.ceil(sa - 0.5)), c1 = Math.min(W - 1, Math.floor(sb - 0.5));
      for (let c = c0; c <= c1; c++) { const t = sb - sa < 1e-6 ? 0 : (c + 0.5 - sa) / (sb - sa), iz = (1 - t) / za + t / zb, z = 1 / iz;
        if (z < zbuf[c]) { zbuf[c] = z; colW[c] = w; colU[c] = ((1 - t) * ua / za + t * ub / zb) * z; } }
    });
    for (let c = 0; c < W; c++) { const w = colW[c]; if (w < 0) continue; const z = zbuf[c], top = H / 2 - F * (WH - EYE) / z, bot = H / 2 + F * EYE / z;
      const [pa, pb] = WALLS[w], side = PT[pa][0] === PT[pb][0];
      for (let y = Math.max(0, Math.ceil(top)); y < Math.min(H, Math.ceil(bot)); y++) { const v = WH * (bot - y - 0.5) / (bot - top), col = fogMix(texel(colU[c], v, w, side), z), k = (y * W + c) * 4;
        px[k] = col[0]; px[k + 1] = col[1]; px[k + 2] = col[2]; } }
    // drones
    const ds = DRONES.map(d => ({ d, p: cam.get('d' + d.k) })).filter(o => o.p && o.p[1] > 1.0).sort((a, b) => b.p[1] - a.p[1]);
    for (const { d, p } of ds) { if (!d.alive && d.hit <= 0) continue;
      const dieK = Math.min(3, Math.floor((1 - d.hit) * 4)), close = Math.hypot(p[0], p[1]) < 3.5;
      const fr = d.kind === 'fb' ? (!d.alive ? 'fb_die_' + dieK : d.hurt > 0 ? 'fb_pain' : close ? 'fb_attack_' + (frameNo % 2) : 'fb_walk_' + (frameNo % 2))
                                 : (!d.alive ? 'hum_die_' + dieK : d.hurt > 0 ? 'hum_hurt' : 'hum_idle_' + (frameNo % 2)), spr = TEX[fr];
      if (spr) { const [x, z] = p, sx = W / 2 + F * x / z, hgt = d.kind === 'fb' ? 2.2 : 1.3, wid = hgt * spr.w / spr.h;
        const alt = d.kind === 'fb' ? hgt / 2 : d.alive ? 1.55 + 0.2 * Math.sin(performance.now() / 600 + d.ph) : 0.9, sy = H / 2 - F * (alt - EYE) / z, hs = F * hgt / z, ws = F * wid / z;
        for (let yy = Math.floor(sy - hs / 2); yy < sy + hs / 2; yy++) for (let xx = Math.floor(sx - ws / 2); xx < sx + ws / 2; xx++) {
          if (xx < 0 || xx >= W || yy < 0 || yy >= H || z > zbuf[xx]) continue; const c = sample(spr, (xx + 0.5 - (sx - ws / 2)) / ws, (yy + 0.5 - (sy - hs / 2)) / hs); if (c[3] < 128) continue;
          const col = spriteMix(c, z), k = (yy * W + xx) * 4; px[k] = col[0]; px[k + 1] = col[1]; px[k + 2] = col[2]; }
        continue; }
      const [x, z] = p, sx = W / 2 + F * x / z, alt = 1.6 + 0.25 * Math.sin(performance.now() / 600 + d.ph) - (d.alive ? 0 : (1 - d.hit) * 1.4), sy = H / 2 - F * (alt - EYE) / z, r = F * 0.5 / z;
      for (let yy = Math.floor(sy - 1.6 * r); yy <= Math.ceil(sy + 1.6 * r); yy++) for (let xx = Math.floor(sx - 1.6 * r); xx <= Math.ceil(sx + 1.6 * r); xx++) {
        if (xx < 0 || xx >= W || yy < 0 || yy >= H || z > zbuf[xx]) continue; const q = Math.hypot((xx + 0.5 - sx) / r, (yy + 0.5 - sy) / r); if (q > 1.6) continue;
        const k = (yy * W + xx) * 4, fade = Math.max(0.25, 1 - Math.max(0, z - 4) / 12);
        if (q > 1) { const a = 0.45 * (1.6 - q) / 0.6 * fade; px[k] += (92 - px[k]) * a; px[k + 1] += (200 - px[k + 1]) * a; px[k + 2] += (255 - px[k + 2]) * a; continue; }   // glow
        let col = q > 0.72 ? [150, 225, 255] : q > 0.3 ? [24, 34, 42] : [255, 181, 71];                                   // ice ring, dark body, amber eye: they shine
        if (d.hit > 0) col = col.map(v => v + (255 - v) * d.hit);
        px[k] = col[0] * fade + FOG[0] * (1 - fade); px[k + 1] = col[1] * fade + FOG[1] * (1 - fade); px[k + 2] = col[2] * fade + FOG[2] * (1 - fade); } }
    // the ping (a ring from the centre) and the sight
    if (ping > 0) { const R = (1 - ping) * 60 + 4; for (let a = 0; a < 200; a++) { const xx = Math.round(W / 2 + R * Math.cos(a / 200 * 6.283)), yy = Math.round(H / 2 + R * 0.62 * Math.sin(a / 200 * 6.283));
      if (xx >= 0 && xx < W && yy >= 0 && yy < H) { const k = (yy * W + xx) * 4, al = ping; px[k] += (255 - px[k]) * al; px[k + 1] += (181 - px[k + 1]) * al; px[k + 2] += (71 - px[k + 2]) * al; } } }
    const gun = TEX[ping > 0.6 ? 'clicker_fire_0' : ping > 0.2 ? 'clicker_fire_1' : 'clicker_idle'];
    if (gun) { const gx = Math.round(W / 2 - gun.w / 2 + 42),   // off-centre: the middle of the view stays clear for the creatures
      gy = H - gun.h + (ping > 0.6 ? 3 : 0) + Math.round(Math.sin(clock * 3) * (auto ? 1 : 0));
      for (let y = 0; y < gun.h; y++) for (let x = 0; x < gun.w; x++) { const X = gx + x, Y = gy + y; if (X < 0 || X >= W || Y < 0 || Y >= H) continue; const k0 = (y * gun.w + x) * 4; if (gun.d[k0 + 3] < 128) continue;
        const k = (Y * W + X) * 4; px[k] = gun.d[k0]; px[k + 1] = gun.d[k0 + 1]; px[k + 2] = gun.d[k0 + 2]; } }
    for (const [dx, dy] of [[-3, 0], [-2, 0], [2, 0], [3, 0], [0, -3], [0, -2], [0, 2], [0, 3]]) { const k = ((H / 2 + dy) * W + W / 2 + dx) * 4; px[k] = 238; px[k + 1] = 242; px[k + 2] = 244; }
    vg.putImageData(img, 0, 0);
  }
  let ping = 0, frameNo = 0, dbg = null;

  // ---------------- the click strip: this frame as it went into the metal ----------------
  const st = $('strip'), sg = st.getContext('2d');
  function strip(clicks, periods) {
    const dpr = window.devicePixelRatio || 1, Wd = st.clientWidth, Hd = st.clientHeight; st.width = Wd * dpr; st.height = Hd * dpr; sg.setTransform(dpr, 0, 0, dpr, 0, 0); sg.clearRect(0, 0, Wd, Hd);
    if (!clicks || !clicks.length) return; const PER = 4498 / 48, T = Math.max(0.3, periods) * PER, lw = Math.max(2, Wd / 500);
    sg.fillStyle = 'rgba(233,241,243,.13)'; sg.fillRect(0, Hd / 2 - 1, Wd, 2);
    for (const [t, a] of clicks) { const x = t / T * Wd, h = Math.abs(a) / 0.8 * (Hd / 2 - 2); sg.fillStyle = a === 0.5 && Math.abs(t - Math.round(t / PER) * PER) < 0.02 ? '#e9f1f3' : a >= 0 ? '#ffd422' : 'rgba(255,212,34,.55)';
      sg.fillRect(x - lw / 2, a >= 0 ? Hd / 2 - h : Hd / 2, lw, h); }
  }

  // ---------------- frames in, numbers out ----------------
  let showExact = false, live = false, inflight = 0, replay = null, ri = +(new URLSearchParams(location.search).get('at') || 0);   // ?at=N starts the recorded run at frame N
  const times = [], errs = [];
  const held = new Map();       // last good camera position per point, for periods the engine flagged (a sound dropout)
  function present(meta, y, exact, clicks, periods, bad, rpp) {
    const cam = new Map(), use = showExact ? exact : y, badRow = r => bad && bad.length && bad.includes(Math.floor(r / (rpp || 10)));
    meta.ids.forEach((id, k) => { const s = meta.scale[k];
      if (!showExact && (badRow(2 * k) || badRow(2 * k + 1))) { if (held.has(id)) cam.set(id, held.get(id)); return; }
      const X = use[2 * k] * s, Z = use[2 * k + 1] * s; cam.set(id, [X, Z]); held.set(id, [X, Z]);
      if (typeof id === 'number') prevZ.set(id, { z: y[2 * k + 1] * s, x: y[2 * k] * s, th: meta.cam[2], cx: meta.cam[0], pz: meta.cam[1] }); });
    // ping: a drone near the centre of the view, in front of the walls, is hit (decided from the metal's numbers)
    if (pendingPing) { pendingPing = false; ping = 1; window.POOL?.ring(0, 0, 'glow', .6); for (const d of DRONES) { const p = cam.get('d' + d.k); if (!p || !d.alive || p[1] < NEAR || p[1] > 13) continue;
      const sx = W / 2 + F * p[0] / p[1], r = F * (d.kind === 'fb' ? 0.6 : 0.5) / p[1]; if (Math.abs(sx - W / 2) < r + 2 && p[1] < zbuf[Math.round(W / 2)] + 0.5) { d.alive = false; d.hit = 1; d.back = clock + 9; } } }
    frameNo++; for (const d of DRONES) if (d.hurt > 0) d.hurt--;
    draw(cam, showExact); strip(clicks, periods); window.POOL?.drop(Math.random() * 1.4 - .7, Math.random() * .8 - .4, .35, 'a'); window.PLATE3D?.click(1); dbg = { pts: cam.size, cols: zbuf.reduce((a, z) => a + (z < 1e8), 0), me: [me.x.toFixed(1), me.z.toFixed(1), me.th.toFixed(2)], ids: meta.ids.length };   // each frame the plate computed: a drop
    const now = performance.now(); times.push(now); while (times.length && now - times[0] > 4000) times.shift();
    (window.__ft ||= []).push(now); if (window.__ft.length > 600) window.__ft.shift();   // frame times, for checking smoothness
    if (times.length > 1) $('fps').textContent = ((times.length - 1) / ((now - times[0]) / 1000)).toFixed(1);
    y.forEach((v, k) => { if (!badRow(k)) errs.push(Math.abs(v - exact[k])); }); while (errs.length > 400) errs.shift();   // each number's own miss
    const srt = [...errs].sort((a, b) => a - b), miss = srt.length ? srt[Math.floor(srt.length / 2)].toFixed(3) : '–';
    // this frame's maths: the turn, and a few wall corners in view (in -> plate -> exact)
    const th = meta.cam[2], fm = v => (v < 0 ? '−' : '') + Math.abs(v).toFixed(1), deg = ((th * 180 / Math.PI) % 360 + 360) % 360;
    $('turn').innerHTML = `turned ${deg.toFixed(0)}°<br><span class="c">cos ${(Math.cos(th) < 0 ? '−' : '') + Math.abs(Math.cos(th)).toFixed(2)}&nbsp;&nbsp;sin ${(Math.sin(th) < 0 ? '−' : '') + Math.abs(Math.sin(th)).toFixed(2)}</span><small>cos and sin are set as echo timings; the corners go in as click loudness</small>`;
    const rowsT = []; meta.ids.forEach((id, k) => { if (typeof id !== 'number') return; const s = meta.scale[k], ex = exact[2 * k] * s, ez = exact[2 * k + 1] * s;
      if (ez > 0.6 && Math.abs(ex / ez) < 0.75) rowsT.push({ ez, ex, px: y[2 * k] * s, pz: y[2 * k + 1] * s, dx: PT[id][0] - meta.cam[0], dz: PT[id][1] - meta.cam[1] }); });
    rowsT.sort((a, b) => a.ez - b.ez);
    const shown = rowsT.slice(0, 3); while (shown.length < 3) shown.push(null);                 // always three rows: the panel never jumps
    $('tbl').querySelector('tbody').innerHTML = shown.map(r => r ? `<tr><td>&nbsp;</td><td>${fm(r.px)}, ${fm(r.pz)}</td><td>${fm(r.ex)}, ${fm(r.ez)}</td></tr>` : '<tr><td>&nbsp;</td><td></td><td></td></tr>').join('');
    $('tbl').querySelectorAll('tbody tr').forEach((tr, i) => { const r = rowsT[i]; if (r) tr.firstChild.textContent = `${fm(r.dx)}, ${fm(r.dz)}`; });
    $('foot').textContent = !live && engineErr ? `Recorded run. The plate engine is up but failed: ${engineErr}. Restart the engine.` : `${y.length} sums done by the plate this frame · each number off by ${miss} on a −1 to 1 scale (median)`;
  }
  let pendingPing = false, engineErr = '';
  // fast mode, smooth: requests go out on a steady clock (one per plate frame length, so the plate stays busy without a
  // queue building up), and each reply is shown a fixed delay after its request, so frames appear evenly spaced
  const shownQ = [], rtts = []; let nextReq = 0, ewmaP = 90, delay = 700;
  async function requestFrame() {
    const t0 = performance.now(); inflight++; const f = buildFrame(); const meta = { ids: f.ids, scale: f.scale, cam: f.cam, drones: f.drones, t: +clock.toFixed(3), ping: pendingPing };
    try {
      // fast schedule: each point is one click train read twice (x_cam at T, z_cam at T + 0.5 ms), points 5 ms apart
      const body = { rows: f.rows, meta };
      if (!CLASSIC) body.slots = { points: f.rows.filter((_, k) => k % 2 === 0).map(r => [r[0], r[2]]), c: Math.cos(f.cam[2]), s: Math.sin(f.cam[2]), dt_ms: SLOT_MS, delta_ms: 0.5, nclk: 3 };
      const r = await fetch(ENGINE + '/frame', { method: 'POST', body: JSON.stringify(body) });
      if (!r.ok) { let m = 'engine ' + r.status; try { m = (await r.json()).error || m; } catch (e) {} throw new Error(m); }
      const o = await r.json(); if (!live) { live = true; mode(); }
      const args = [meta, o.y, o.exact, o.clicks, o.period_ms ? o.period_ms / (4498 / 48) : o.periods, o.bad_periods, o.rows_per_period];
      if (CLASSIC) present(...args);
      else {
        rtts.push(performance.now() - t0); if (rtts.length > 40) rtts.shift();
        const srt = [...rtts].sort((a, b) => a - b), p90 = srt[Math.floor(0.9 * (srt.length - 1))];
        delay += (Math.min(1600, Math.max(250, p90 + 40)) - delay) * (rtts.length < 8 ? 0.5 : 0.05);   // settles, then moves slowly
        ewmaP = 0.85 * ewmaP + 0.15 * (o.period_ms || 90);
        shownQ.push({ due: t0 + delay, args });
      }
    } catch (e) { if (live) { live = false; mode(); } engineErr = String(e.message || e); await startReplay(); }
    finally { inflight--; }
  }
  // a hidden or covered tab gets its timers slowed to about once a second; when the page is back in front, start the
  // request clock and the display delay afresh instead of crawling back from the slowed-down numbers
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { rtts.length = 0; shownQ.length = 0; delay = 700; nextReq = 0; } });
  function pump() {
    if (CLASSIC) { if (live || replay == null) while (inflight < 2 && !replaying) requestFrame(); return; }
    const now = performance.now();
    if ((live || replay == null) && !replaying && now >= nextReq && inflight < INFLIGHT) { requestFrame(); nextReq = Math.max(nextReq + ewmaP, now - ewmaP); }
  }
  function showDue(now) {                          // present the newest reply whose time has come (older ones that are late are skipped)
    if (CLASSIC || !shownQ.length) return; shownQ.sort((a, b) => a.due - b.due); let item = null;
    while (shownQ.length && shownQ[0].due <= now) item = shownQ.shift();
    if (item) present(...item.args);
  }
  function mode() { $('mode').className = live ? 'live' : ''; $('mode').querySelector('span').textContent = live ? 'live from the plate' : 'recorded run'; }

  // offline: replay a recorded session frame by frame (the metal's own numbers, as they came back)
  let replaying = false;
  async function startReplay() {
    if (replaying) return; replaying = true;
    if (!replay) { try { replay = await (await fetch('replay/render_replay.json', { cache: 'no-cache' })).json(); } catch (e) { replay = { frames: [] }; } }
    if (!replay.frames.length) { $('foot').textContent = 'Start the plate engine to render.'; replaying = false; setTimeout(probe, 5000); return; }
    const step = () => {
      if (live) { replaying = false; return; }
      const fr = replay.frames[ri % replay.frames.length]; ri++;
      me.x = fr.meta.cam[0]; me.z = fr.meta.cam[1]; me.th = fr.meta.cam[2];
      fr.meta.drones.forEach(([al, h], k) => { DRONES[k].alive = !!al; DRONES[k].hit = h; });
      if (fr.meta.ping) pendingPing = true;
      present(fr.meta, fr.y, fr.exact, fr.clicks, fr.periods, fr.bad_periods, fr.rows_per_period);
      const nx = replay.frames[ri % replay.frames.length]; setTimeout(step, Math.max(40, Math.min(800, (nx.ts - fr.ts) * 1000 || 250)));
    };
    step(); setTimeout(probe, 8000);
  }
  async function probe() { try { const r = await fetch(ENGINE + '/health'); if (r.ok) { live = true; replaying = false; engineErr = ''; mode(); pump(); return; } } catch (e) {} setTimeout(probe, 8000); }

  // ---------------- clock ----------------
  let clock = 0, lastT = performance.now();
  function tick(now) {
    requestAnimationFrame(tick); const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now; clock += dt;
    if (live) { stepPlayer(dt, clock); moveDrones(clock); }
    for (const d of DRONES) if (!d.alive && d.hit > 0) d.hit = Math.max(0, d.hit - dt * 0.8);
    if (ping > 0) ping = Math.max(0, ping - dt * 2.2);
    if (live && auto && !REDUCED) { for (const d of DRONES) { const dx = d.pos[0] - me.x, dz = d.pos[1] - me.z, a = Math.atan2(dx, dz) - me.th, ad = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      const inView = d.alive && ad < 0.6 && Math.hypot(dx, dz) < 9 && sees(me.x, me.z, d.pos[0], d.pos[1]); d.seen = inView ? (d.seen || 0) + dt : 0;
      if (d.alive && ad < 0.06 && Math.hypot(dx, dz) < 4.5 && d.seen > 3.5 && clock - lastPing > 4) { pendingPing = true; lastPing = clock; } } }   // let it come close first
    showDue(now); pump();
  }
  let lastPing = -9;

  // ---------------- controls ----------------
  let uiT; addEventListener('mousemove', () => { document.body.classList.add('ui'); clearTimeout(uiT); uiT = setTimeout(() => document.body.classList.remove('ui'), 2500); });
  const toggleExact = () => { showExact = !showExact; document.body.classList.toggle('exact', showExact); placeBadge(); };
  function placeBadge() { const r = view.getBoundingClientRect(); const b = $('badge'); b.style.left = (r.left + 14) + 'px'; b.style.top = (r.top + 14) + 'px'; }
  addEventListener('resize', placeBadge);
  document.querySelectorAll('#ui button').forEach(b => b.onclick = () => { const k = b.dataset.k; if (k === 'auto') { auto = true; keys.clear(); } else if (k === 'exact') toggleExact(); else document.documentElement.requestFullscreen?.(); });
  addEventListener('keydown', e => { const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd'].includes(k)) { keys.add(k); e.preventDefault(); }
    else if (k === ' ') { pendingPing = true; e.preventDefault(); } else if (k === 'x') toggleExact(); else if (k === 'f') document.documentElement.requestFullscreen?.(); });
  addEventListener('keyup', e => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
  window.__render = { dbg: () => dbg, state: () => ({ live, inflight, replaying, fps: $('fps').textContent, err: $('foot').textContent, me: { ...me }, auto, delay: Math.round(delay), ewmaP: Math.round(ewmaP), queued: shownQ.length, rtt: rtts.length ? Math.round(rtts[rtts.length - 1]) : 0 }), toggleExact };
  me.x = WAY[0][0]; me.z = WAY[0][1];
  live = true; mode(); placeBadge(); requestAnimationFrame(tick);
})();
