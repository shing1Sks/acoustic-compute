// The DIY GPU, drawn: the real plate (30 x 30 cm aluminium, the 24 piezo discs where they are glued, the eraser feet)
// in 3D, with a wave field on it. A page calls PLATE3D.click() each time the plate really computes something: the
// speaker disc (1) sends a wave, the knob discs that shape the echo light up, and the ear disc (14) glows as the wave
// reaches it. The waves are a slowed-down picture (the real ones cross the plate in a fraction of a millisecond).
//
//   PLATE3D.mount(canvas)        start drawing into a canvas (sized by CSS)
//   PLATE3D.click(k = 1)         one computation: a wave from the speaker, strength k
//   PLATE3D.activity(perSecond)  keep clicking at this rate (0 stops), for long runs
(function () {
  // disc centres in cm from the plate's front-left corner (right, away), as built (same table as live.js)
  const DISC = [[15.44,17.42],[17.47,25.8],[23.93,20.83],[6.62,11.72],[24.85,12.39],[3.4,22.51],[12.32,5.59],[6,2],[19.9,11.58],[17.6,6.37],[7.2,5.52],[8.77,19.18],[13.06,13.31],[25.88,7.12],[2.9,9.07],[22.16,16.76],[21.97,25.53],[21.56,4.76],[9.36,25.18],[7,28],[14.36,21.89],[4.01,15.55],[18.51,20.85],[28,23]];
  const SPEAKER = 1, EAR = 14, BKNOBS = [3, 10, 17, 24, 6, 22, 12];
  const SIZE = 30, THICK = 0.42, FOOT = 1.5, AMP = 0.32;           // cm (thickness and waves drawn larger than life)
  const N = 128;                                                  // wave grid
  const GLOW = [0.165, 1.0, 0.835], A = [1.0, 0.83, 0.13], B = [0.13, 0.83, 1.0];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- the wave fields (CPU; free edges) ----------
  // Three fields that simply add: the speaker's wave (teal) and the waves the switch discs send out when it reaches
  // them (yellow: plain knobs, cyan: timing knobs). The surface is their sum: superposition, the adding the plate does.
  const F = [0, 1, 2].map(() => ({ u: new Float32Array(N * N), up: new Float32Array(N * N), un: new Float32Array(N * N) }));
  const C2 = 0.28, DAMP = 0.9885;
  function stepField(f) {
    const u = f.u, up = f.up, un = f.un;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, l = x ? u[i - 1] : u[i + 1], r = x < N - 1 ? u[i + 1] : u[i - 1], d = y ? u[i - N] : u[i + N], t = y < N - 1 ? u[i + N] : u[i - N];
      un[i] = (2 * u[i] - up[i] + C2 * (l + r + d + t - 4 * u[i])) * DAMP;
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {          // edges keep only a faint echo, so rings read cleanly
      const e = Math.min(x, y, N - 1 - x, N - 1 - y); if (e < 10) un[y * N + x] *= 0.9 + 0.01 * e;
    }
    f.up = u; f.u = un; f.un = up;
  }
  function step() { for (const f of F) stepField(f); }
  const sumAt = ([cx, cy]) => F[0].u[cy * N + cx] + F[1].u[cy * N + cx] + F[2].u[cy * N + cx];
  const cell = ([r, a]) => [Math.round(r / SIZE * (N - 1)), Math.round(a / SIZE * (N - 1))];
  function bump([cx, cy], amt, s = 2.2, ch = 0) {
    const u = F[ch].u;
    for (let y = Math.max(0, cy - 8); y < Math.min(N, cy + 9); y++) for (let x = Math.max(0, cx - 8); x < Math.min(N, cx + 9); x++)
      u[y * N + x] += amt * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (s * s));
  }
  const TEX = new Float32Array(N * N * 4);

  // ---------- GL helpers ----------
  const persp = (f, a, n, z) => { const t = 1 / Math.tan(f / 2); return [t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (z + n) / (n - z), -1, 0, 0, 2 * z * n / (n - z), 0]; };
  function look(e, c, up) {
    const sub = (p, q) => p.map((v, i) => v - q[i]), nrm = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
    const cr = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]], dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    const z = nrm(sub(e, c)), x = nrm(cr(up, z)), y = cr(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
  }
  const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };

  const COMMON = `
  uniform vec3 eye; uniform vec3 discPos[24]; uniform vec3 discGlow[24];
  // the studio the metal reflects: dark, one big softbox overhead, a thin cool strip behind, a faint teal floor bounce
  vec3 env(vec3 r, float rough) {
    vec3 c = mix(vec3(.008, .011, .014), vec3(.035, .042, .05), smoothstep(-.3, .7, r.y));
    float soft = .08 + rough * .25;
    // a wide softbox behind the plate, brighter on one side: the metal shows a long soft gradient
    float back = smoothstep(.1 - soft, -.45, r.z) * smoothstep(-.02 - soft, .2, r.y) * smoothstep(.95, .45, r.y);
    c += vec3(.8, .86, .92) * .85 * back * (.45 + .55 * smoothstep(.6, -.6, r.x));
    // a crisp strip light just above the horizon: the sleek line along the metal
    c += vec3(.9, .96, 1.) * 1.6 * smoothstep(.022 + rough * .05, 0., abs(r.y - .16)) * smoothstep(.0, -.3, r.z);
    vec3 kd = normalize(vec3(-.35, .86, -.38)); float w = .035 + rough * .12;
    c += vec3(1.0, .98, .95) * 2.2 * smoothstep(1. - w * 2.2, 1. - w * .6, dot(r, kd));
    c += vec3(.165, 1., .835) * .05 * smoothstep(.0, -.6, r.y);
    return c;
  }
  vec3 fres(vec3 f0, float c) { return f0 + (1. - f0) * pow(1. - c, 5.); }
  // light that the discs throw onto the metal around them
  vec3 pools(vec3 p) {
    vec3 s = vec3(0.);
    for (int i = 0; i < 24; i++) { vec2 d = p.xz - discPos[i].xz; s += discGlow[i] * exp(-dot(d, d) / 5.5); }
    return s;
  }`;

  const VS_PLATE = `#version 300 es
  precision highp float; precision highp int;
  in vec2 uv; in vec3 side; uniform sampler2D H; uniform mat4 VP; uniform float amp, thick, size;
  out vec3 wp; out vec2 vuv; out vec3 sn;
  void main() {
    float h = dot(textureLod(H, uv, 0.).rgb, vec3(1.)) * amp;
    wp = vec3((uv.x - .5) * size, h - side.x * thick, (uv.y - .5) * size);
    vuv = uv; sn = side; gl_Position = VP * vec4(wp, 1.);
  }`;
  const FS_PLATE = `#version 300 es
  precision highp float; precision highp int;
  in vec3 wp; in vec2 vuv; in vec3 sn; uniform sampler2D H; uniform float amp, size, caustic; out vec4 o;` + COMMON + `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  void main() {
    vec3 v = normalize(eye - wp), n; float wave = 0.;
    if (sn.x > .5 || abs(sn.y) + abs(sn.z) > .5) n = normalize(vec3(sn.y, 0., sn.z));
    else {
      float e = 1. / 128.;
      float hx = (dot(texture(H, vuv + vec2(e, 0)).rgb, vec3(1.)) - dot(texture(H, vuv - vec2(e, 0)).rgb, vec3(1.))) * amp / (2. * e * size);
      float hz = (dot(texture(H, vuv + vec2(0, e)).rgb, vec3(1.)) - dot(texture(H, vuv - vec2(0, e)).rgb, vec3(1.))) * amp / (2. * e * size);
      float hr = dot(texture(H, vuv).rgb, vec3(1.));
      wave = smoothstep(.022, .1, hr) * .85 + smoothstep(.035, .16, length(vec2(hx, hz))) * .25;   // crests as rings of light
      float brush = vnoise(vec2(vuv.x * 6., vuv.y * 1400.)) - .5, fine = vnoise(vec2(vuv.x * 40., vuv.y * 5200.)) - .5;
      brush *= clamp(1.4 - fwidth(vuv.y * 1400.) * .7, 0., 1.); fine *= clamp(1.4 - fwidth(vuv.y * 5200.) * .7, 0., 1.);   // no shimmer at grazing angles
      n = normalize(vec3(-hx, 1., -hz + brush * .05 + fine * .03));
    }
    vec3 r = reflect(-v, n); float c = max(dot(n, v), 0.);
    vec3 f0 = vec3(.91, .92, .93) * .82;
    vec3 col = env(r, .35) * fres(f0, c);
    vec3 L = normalize(vec3(-.35, .86, -.38)); col += vec3(.11, .115, .12) * (.35 + .65 * max(dot(n, L), 0.));   // brushed metal scatters a little
    col += vec3(.165, 1., .835) * wave * .55;                       // the wave, lit
    vec2 eg = min(vuv, 1. - vuv); float rim = 1. - smoothstep(.0, .0035, min(eg.x, eg.y));
    if (sn.x < .5 && abs(sn.y) + abs(sn.z) < .5) col += vec3(.75, .82, .88) * rim * .55;   // the bright cut edge
    col += pools(wp) * .9;
    if (caustic > 0. && sn.x < .5 && abs(sn.y) + abs(sn.z) < .5) {        // light through moving water: the waves focus it into bright lines
      // hologram: a black plate with a faint grid. Each source's crests are drawn in its own colour (speaker teal,
      // plain knobs yellow, timing knobs cyan); where they cross they add: brighter where crests meet, white at the
      // strongest overlaps, gone where a crest meets a trough. That is superposition, the sum the plate computes.
      float e = 1. / 128.; vec4 t0 = texture(H, vuv);
      vec4 lp = texture(H, vuv + vec2(e, 0)) + texture(H, vuv - vec2(e, 0)) + texture(H, vuv + vec2(0, e)) + texture(H, vuv - vec2(0, e)) - 4. * t0;
      vec3 cr = smoothstep(.006, .03, -lp.rgb) * smoothstep(.016, .05, t0.rgb);   // thin: only the crest tips
      float c0 = t0.r + t0.g + t0.b, lap = lp.r + lp.g + lp.b;
      float crest = smoothstep(.004, .03, -lap) * smoothstep(.012, .05, c0), trough = smoothstep(.003, .02, lap) * smoothstep(.008, .03, -c0);
      float many = clamp(step(.01, abs(t0.r)) + step(.01, abs(t0.g)) + step(.01, abs(t0.b)) - 1., 0., 1.);   // two or more waves here
      vec2 gd = abs(fract(vuv * 15.) - .5); float grid = smoothstep(.465, .5, max(gd.x, gd.y));
      col = vec3(.006, .01, .014) + vec3(.165, 1., .835) * (grid * .07 + cr.r * .95) + vec3(1., .83, .13) * cr.g * .9 + vec3(.13, .83, 1.) * cr.b * .95
          + vec3(.9, 1., .98) * pow(crest, 2.) * (.25 + .9 * many) + vec3(.13, .5, 1.) * trough * .18 + pools(wp) * .9;
      vec2 eg2 = min(vuv, 1. - vuv); col += vec3(.165, 1., .835) * (1. - smoothstep(0., .004, min(eg2.x, eg2.y))) * .8;
    }
    if (sn.x > .5 || abs(sn.y) + abs(sn.z) > .5) col *= .75;
    o = vec4(col, 1.);
  }`;

  const VS_DISC = `#version 300 es
  precision highp float; precision highp int;
  in vec3 pos; in vec3 nor; in float mat; uniform sampler2D H; uniform mat4 VP; uniform float amp, size, thick, foot;
  uniform vec2 at; uniform int mode;
  out vec3 wp; out vec3 wn; out float vm; out vec2 lp;
  void main() {
    vec3 p = pos;
    if (mode == 1) { p.y = -thick - foot + p.y / .2 * foot; p.xz *= .62; }
    else { vec2 uv = vec2(at.x / size + .5, at.y / size + .5); p.y += dot(textureLod(H, uv, 0.).rgb, vec3(1.)) * amp; }
    wp = p + vec3(at.x, 0., at.y); wn = nor; vm = mat; lp = pos.xz;
    gl_Position = VP * vec4(wp, 1.);
  }`;
  const FS_DISC = `#version 300 es
  precision highp float; precision highp int;
  in vec3 wp; in vec3 wn; in float vm; in vec2 lp; uniform vec3 glow; uniform vec3 accent; uniform int mode; uniform float holo; out vec4 o;` + COMMON + `
  void main() {
    vec3 n = normalize(wn), v = normalize(eye - wp), r = reflect(-v, n); float c = max(dot(n, v), 0.);
    vec3 L = normalize(vec3(-.35, .86, -.38)); float rr = length(lp);
    vec3 col;
    if (holo > 0.) {                                                                    // hologram: dark discs drawn as glowing rings
      float r1 = 1. - smoothstep(0., .06, abs(rr - 1.3)), r2 = 1. - smoothstep(0., .05, abs(rr - .97));
      col = vec3(.008, .012, .016) + accent * (r1 * .85 + r2 * .35) * step(.5, n.y) + glow * (.5 + r1 * 1.8);
      if (mode == 1) col = vec3(0.);
      o = vec4(col, 1.); return;
    }
    if (mode == 1) col = vec3(.018, .02, .022) + env(r, .9) * .03;                       // rubber foot
    else if (vm < .5) {                                                                   // brass rim
      col = env(r, .3) * fres(vec3(.95, .72, .42) * .85, c) + vec3(.55, .38, .17) * (.12 + .5 * max(dot(n, L), 0.));
      float edge = smoothstep(1.24, 1.3, rr) * step(.5, n.y);
      col += accent * edge * .1 + glow * (.3 + edge * 1.8);
    } else {                                                                              // the silvered ceramic
      float d = max(dot(n, L), 0.);
      col = vec3(.78, .8, .82) * (.16 + .7 * d) + env(r, .5) * fres(vec3(.35), c) * .7;
      col += glow * (1.1 - rr * .5);
    }
    o = vec4(col, 1.);
  }`;

  const VS_FLOOR = `#version 300 es
  precision highp float; precision highp int; in vec2 p; uniform mat4 VP; uniform float y; out vec2 fp;
  void main() { fp = p * 40.; gl_Position = VP * vec4(fp.x, y, fp.y, 1.); }`;
  const FS_FLOOR = `#version 300 es
  precision highp float; precision highp int; in vec2 fp; uniform float energy; out vec4 o;
  float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
  void main() {
    float d = box(fp, vec2(15.), 1.);
    float sh = .82 * (1. - smoothstep(-4., 9., d));
    vec3 g = vec3(.165, 1., .835) * energy * .12 * (1. - smoothstep(-4., 8., d));
    float fade = 1. - smoothstep(13., 21., length(fp));
    o = vec4(g * fade, sh * fade);
  }`;

  function prog(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); gl.attachShader(p, sh);
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const U = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i), nm = a.name.replace('[0]', ''); U[nm] = gl.getUniformLocation(p, a.name); }
    return { p, U };
  }
  function vao(gl, P, attrs, idx) {
    const v = gl.createVertexArray(); gl.bindVertexArray(v);
    for (const [name, data, size] of attrs) {
      const loc = gl.getAttribLocation(P.p, name); if (loc < 0) continue;
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    }
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null); return { v, n: idx.length };
  }

  // ---------- meshes ----------
  function plateMesh() {
    const G = 160, uv = [], side = [], idx = [];
    for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) { uv.push(i / G, j / G); side.push(0, 0, 0); }
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const a = j * (G + 1) + i; idx.push(a, a + G + 1, a + 1, a + 1, a + G + 1, a + G + 2); }
    // the four edges: strips from the top surface down by the thickness, facing out
    const edges = [[(t) => [t, 0], [0, -1]], [(t) => [t, 1], [0, 1]], [(t) => [0, t], [-1, 0]], [(t) => [1, t], [1, 0]]];
    for (const [f, [nx, nz]] of edges) {
      const base = uv.length / 2;
      for (let i = 0; i <= G; i++) { const [a, b] = f(i / G); uv.push(a, b, a, b); side.push(0, nx, nz, 1, nx, nz); }
      for (let i = 0; i < G; i++) { const a = base + 2 * i; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
    }
    return { uv, side, idx };
  }
  function discMesh() {   // revolved profile: brass rim (r 1.0-1.35) and the raised silvered ceramic (r < 1.0), in cm
    const S = 64, pos = [], nor = [], mat = [], idx = [];
    const ring = (r0, r1, y0, y1, nx, ny, m) => {   // a band from (r0, y0) to (r1, y1) with a fixed profile normal
      const base = pos.length / 3;
      for (let k = 0; k <= S; k++) { const a = k / S * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
        pos.push(r0 * c, y0, r0 * s, r1 * c, y1, r1 * s); nor.push(nx * c, ny, nx * s, nx * c, ny, nx * s); mat.push(m, m); }
      for (let k = 0; k < S; k++) { const a = base + 2 * k; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    };
    ring(1.35, 1.35, 0, .1, 1, 0, 0); ring(1.35, 1.0, .1, .1, 0, 1, 0);       // brass: side, top
    ring(1.0, 1.0, .1, .2, 1, 0, 1); ring(1.0, 0.0, .2, .2, 0, 1, 1);        // ceramic: side, top
    return { pos, nor, mat, idx };
  }

  // ---------- state the pages drive ----------
  const glow = DISC.map(() => [0, 0, 0]), accent = DISC.map((_, i) => (i + 1 === SPEAKER || i + 1 === EAR ? GLOW : BKNOBS.includes(i + 1) ? B : A));
  let rate = 0, nextAuto = 0, energy = 0, pending = [];
  const knobsAll = DISC.map((_, i) => i + 1).filter(n => n !== SPEAKER && n !== EAR);
  function click(k = 1) {
    pending.push(k);
  }
  let armed = [];                                                     // switch discs waiting for the speaker's wave to reach them
  function fire(k) {
    bump(cell(DISC[SPEAKER - 1]), 0.9 * k, 1.6, 0);
    glow[SPEAKER - 1] = GLOW.map(c => c * 1.4 * k);
    const pick = knobsAll.filter(() => Math.random() < .07);                       // the switches that shape this echo
    const now = performance.now(); for (const n of pick) armed.push({ n, k, until: now + 2500 });
    energy = Math.min(1.4, energy + .35 * k);
  }
  function reemit(now) {                                              // the wave arrives: that disc rings and sends its own wave
    armed = armed.filter(a => {
      if (now > a.until) return false;
      const c = cell(DISC[a.n - 1]); if (Math.abs(F[0].u[c[1] * N + c[0]]) < .035) return true;
      const b = BKNOBS.includes(a.n); bump(c, .45 * a.k, 1.5, b ? 2 : 1); glow[a.n - 1] = (b ? B : A).map(x => x * 1.1 * a.k); return false;
    });
  }

  function mount(cv, opt = {}) {
    const VIEW = opt.view || 'corner', CAUSTIC = opt.caustic ? 1 : 0;
    const gl = cv.getContext('webgl2', { antialias: true, premultipliedAlpha: true, alpha: true });
    if (!gl) { cv.style.display = 'none'; return; }
    const PP = prog(gl, VS_PLATE, FS_PLATE), PD = prog(gl, VS_DISC, FS_DISC), PF = prog(gl, VS_FLOOR, FS_FLOOR);
    const pm = plateMesh(), plate = vao(gl, PP, [['uv', pm.uv, 2], ['side', pm.side, 3]], pm.idx);
    const dm = discMesh(), disc = vao(gl, PD, [['pos', dm.pos, 3], ['nor', dm.nor, 3], ['mat', dm.mat, 1]], dm.idx);
    const floor = vao(gl, PF, [['p', [-1, -1, 1, -1, -1, 1, 1, 1], 2]], [0, 1, 2, 2, 1, 3]);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const discXZ = DISC.map(([r, a]) => [r - SIZE / 2, a - SIZE / 2]);            // world x = right, z = toward the viewer side
    const flat = a => new Float32Array(a.flat());
    const earCell = cell(DISC[EAR - 1]); let last = performance.now(), lastFire = 0;
    function frame(now) {
      if (!opt.manual) requestAnimationFrame(frame);
      const dt = Math.max(0, Math.min(.05, (now - last) / 1000)); last = now;
      if (rate > 0 && now >= nextAuto) { pending.push(.8 + Math.random() * .3); nextAuto = now + 1000 / Math.min(rate, 14); }
      if (pending.length && now - lastFire > 160) { fire(Math.min(1.3, pending.reduce((a, b) => Math.max(a, b), 0))); pending = []; lastFire = now; }
      for (let s = 0; s < (reduced ? 1 : 3); s++) step(); reemit(now);
      const ear = Math.abs(sumAt(earCell));
      glow.forEach((g, i) => { for (let c = 0; c < 3; c++) g[c] *= Math.pow(.02, dt); });
      glow[EAR - 1] = GLOW.map((c, k) => Math.max(glow[EAR - 1][k], c * Math.min(1.5, ear * 6)));
      energy *= Math.pow(.3, dt);
      // size
      const w = Math.round(cv.clientWidth * devicePixelRatio), h = Math.round(cv.clientHeight * devicePixelRatio);
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      // camera: low three-quarter view, drifting slowly
      const t = now / 1000;
      // corner: the three-quarter view; hero: low and close, a slow orbit; top: almost straight down
      const cam = opt.cam ? opt.cam(t) : VIEW === 'hero' ? { yaw: -0.55 + Math.sin(t * .05) * .22, el: .3 + Math.sin(t * .11) * .02, R: 40, fov: .7, at: [-7, -3, 3] }
                : VIEW === 'top' ? { yaw: -0.35 + Math.sin(t * .06) * .1, el: .72, R: 41, fov: .7, at: [3, -3, 1] }
                : { yaw: -0.62 + Math.sin(t * .13) * .06, el: .36 + Math.sin(t * .09) * .02, R: 46, fov: .62, at: [0, -1.2, 0] };
      const yaw = cam.yaw, el = cam.el, R = cam.R;
      const eye = [Math.sin(yaw) * Math.cos(el) * R, Math.sin(el) * R, Math.cos(yaw) * Math.cos(el) * R];
      const VP = mul(persp(cam.fov, w / h, 1, 200), look(eye, cam.at, [0, 1, 0]));
      gl.bindTexture(gl.TEXTURE_2D, tex);
      for (let i = 0; i < N * N; i++) { TEX[4 * i] = F[0].u[i]; TEX[4 * i + 1] = F[1].u[i]; TEX[4 * i + 2] = F[2].u[i]; }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, N, N, 0, gl.RGBA, gl.FLOAT, TEX);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      // floor shadow
      gl.disable(gl.DEPTH_TEST); gl.useProgram(PF.p);
      gl.uniformMatrix4fv(PF.U.VP, false, VP); gl.uniform1f(PF.U.y, -THICK - FOOT); gl.uniform1f(PF.U.energy, energy);
      gl.bindVertexArray(floor.v); gl.drawElements(gl.TRIANGLES, floor.n, gl.UNSIGNED_INT, 0);
      gl.enable(gl.DEPTH_TEST);
      const discPos = flat(discXZ.map(([x, z]) => [x, 0, z])), discGlow = flat(glow);
      // plate
      gl.useProgram(PP.p);
      gl.uniformMatrix4fv(PP.U.VP, false, VP); gl.uniform1f(PP.U.amp, AMP); gl.uniform1f(PP.U.thick, THICK); gl.uniform1f(PP.U.size, SIZE); gl.uniform1f(PP.U.caustic, CAUSTIC);
      gl.uniform3fv(PP.U.eye, eye); gl.uniform3fv(PP.U.discPos, discPos); gl.uniform3fv(PP.U.discGlow, discGlow); gl.uniform1i(PP.U.H, 0);
      gl.bindVertexArray(plate.v); gl.drawElements(gl.TRIANGLES, plate.n, gl.UNSIGNED_INT, 0);
      // discs and feet
      gl.useProgram(PD.p);
      gl.uniformMatrix4fv(PD.U.VP, false, VP); gl.uniform1f(PD.U.amp, AMP); gl.uniform1f(PD.U.size, SIZE); gl.uniform1f(PD.U.thick, THICK); gl.uniform1f(PD.U.foot, FOOT);
      gl.uniform1f(PD.U.holo, CAUSTIC); gl.uniform3fv(PD.U.eye, eye); gl.uniform3fv(PD.U.discPos, discPos); gl.uniform3fv(PD.U.discGlow, discGlow); gl.uniform1i(PD.U.H, 0);
      gl.bindVertexArray(disc.v);
      gl.uniform1i(PD.U.mode, 0);
      discXZ.forEach(([x, z], i) => { gl.uniform2f(PD.U.at, x, z); gl.uniform3fv(PD.U.glow, glow[i]); gl.uniform3fv(PD.U.accent, accent[i]); gl.drawElements(gl.TRIANGLES, disc.n, gl.UNSIGNED_INT, 0); });
      gl.uniform1i(PD.U.mode, 1); gl.uniform3f(PD.U.glow, 0, 0, 0);
      for (const [x, z] of [[-13.6, -13.6], [13.6, -13.6], [-13.6, 13.6], [13.6, 13.6]]) { gl.uniform2f(PD.U.at, x, z); gl.drawElements(gl.TRIANGLES, disc.n, gl.UNSIGNED_INT, 0); }
    }
    if (opt.manual) window.PLATE3D.renderAt = frame;                  // offline: the caller steps time itself (film renders)
    else requestAnimationFrame(frame);
  }
  window.PLATE3D = { mount, click, activity(r) { rate = r; } };
})();
