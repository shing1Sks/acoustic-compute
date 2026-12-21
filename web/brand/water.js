// Dark water under moonlight, simulated on the GPU with the wave equation, with the phones in it as dyes swirled
// into marble.
// Every phone's waves are kept in their own channel (up to 7 phones, plus one for touches and listening rings) and
// only added when drawn: the surface is their sum. Ripples catch the moon in silver, tinted faintly by the phone
// whose waves they are, so where waves meet the tints mix: that mixing is superposition, the adding done in the air.
// Under the surface each phone is a dye: a slow shared flow swirls the dyes into marble where they meet, but they
// never fully mix. Ripples bend the view of it and shift its veins.
// A page can also script waves on its own clock (`script`), which is how the landing page ties waves to the scroll.
// Pool coordinates: x, y in [-1, 1].

const SIM = 256, CH = 8, MAX_POCKETS = 8, MAX_SCRIPTED = 16;
const QUALITY = [1, 0.8, 0.66, 0.55, 0.45, 0.35];   // resolution steps, best first (the last two: very weak devices)

const VS_QUAD = `#version 300 es
in vec2 p; out vec2 uv;
void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

// one step of the wave equation for 4 channels at once (heights in H, velocities in V)
const FS_STEP = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D H; uniform sampler2D V; uniform vec2 d; uniform float damp; uniform float speed;
in vec2 uv; layout(location = 0) out vec4 oh; layout(location = 1) out vec4 ov;
void main() {
  vec4 h = texture(H, uv), v = texture(V, uv);
  vec4 avg = (texture(H, uv + vec2(d.x, 0.)) + texture(H, uv - vec2(d.x, 0.)) +
              texture(H, uv + vec2(0., d.y)) + texture(H, uv - vec2(0., d.y))) * 0.25;
  v += (avg - h) * speed;
  v *= damp;
  h += v;
  vec2 e = min(uv, 1. - uv); float wall = smoothstep(0.0, 0.08, min(e.x, e.y));   // walls absorb, no echoes
  h *= mix(0.9, 1.0, wall); v *= mix(0.85, 1.0, wall);
  oh = h; ov = v;
}`;

// a drop (a disc, ring = 0) or a ring of radius `ring` that travels inward and gathers at its centre
const FS_DROP = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D H; uniform sampler2D V; uniform vec2 at; uniform float r; uniform vec4 amt; uniform float ring; uniform float c;
in vec2 uv; layout(location = 0) out vec4 oh; layout(location = 1) out vec4 ov;
void main() {
  float dist = length(uv * 2. - 1. - at);
  float s = max(0., 1. - abs(dist - ring) / r);
  float k = 0.5 - cos(s * 3.14159265) * 0.5;
  // for a ring, a matching push makes the whole wave travel inward (h_t = c dh/dr), so it converges on the centre
  float dk = ring > 0. ? 0.5 * 3.14159265 * sin(s * 3.14159265) * (-sign(dist - ring) / r) : 0.;
  oh = texture(H, uv) + k * amt; ov = texture(V, uv) + c * dk * amt;
}`;

// waves the page scripts on a clock it controls (the landing page scrubs it with the scroll), added to the surface:
// SW = (x, y, t0, amplitude), SWB = (inward 0/1, start radius for inward rings, packet width, lifetime)
const SCRIPTED = `
uniform vec4 SW[16]; uniform vec4 SWB[16]; uniform int nSW; uniform float swT; uniform float swC;
float scripted(vec2 p) {
  float h = 0.;
  for (int i = 0; i < 16; i++) {
    if (i >= nSW) break;
    vec4 a = SW[i], b = SWB[i];
    float age = swT - a.z;
    if (age < 0. || age > b.w) continue;
    float d = length(p - a.xy);
    float front = b.x > 0.5 ? b.y - swC * age : swC * age;
    if (b.x > 0.5 && front < -0.06) continue;
    float x = d - front, w = b.z;
    float env = exp(-x * x / (w * w * 4.));
    float att = b.x > 0.5 ? clamp(0.3 / (max(front, 0.) + 0.15), 0.6, 1.5) : 1. / (1. + d * 4.);
    float fade = 1. - smoothstep(b.w * 0.65, b.w, age);
    h += a.w * env * cos(x * 6.2831 / w) * att * fade;
  }
  return h;
}`;

// The surface's height (the simulated waves, all 8 channels, plus the scripted ones), worked out once per frame into
// one texture that covers the drawn surface (pool units in [-E, E]). The surface needs the height 13 times per pixel:
// summing the scripted waves each time was most of a laptop's cost, and reading the two 4-channel float simulation
// textures each time was most of a phone's (26 float reads a pixel: a full screen ran at 19 fps on an Adreno 710)
const FS_HEIGHT = `#version 300 es
precision highp float; precision highp int;
uniform float E; uniform sampler2D H0; uniform sampler2D H1;
${SCRIPTED}
in vec2 uv; out vec4 o;
void main() {
  vec2 p = (uv * 2. - 1.) * E, t = p * 0.5 + 0.5;
  o = vec4(scripted(p) + dot(texture(H0, t), vec4(1.)) + dot(texture(H1, t), vec4(1.)), 0., 0., 1.);
}`;

const VS_SURFACE = `#version 300 es
precision highp float; precision highp int;
in vec2 p; uniform sampler2D H0; uniform sampler2D H1; uniform sampler2D HT; uniform float E; uniform mat4 mvp; uniform float lift; uniform float ext;
out vec2 uv; out vec3 world;
void main() {
  vec2 wp = p * ext;                 // the surface reaches past the pool, so wide screens never see where it ends
  uv = wp * 0.5 + 0.5;
  float h = texture(HT, wp / (2. * E) + 0.5).r;
  world = vec3(wp.x, h * lift, wp.y);
  gl_Position = mvp * vec4(world, 1.0);
}`;

// The surface, and under it the phones as dyes marbled together by a shared flow; ripples on top bend the view.
const FS_SURFACE = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D H0; uniform sampler2D H1; uniform sampler2D HT; uniform float E; uniform vec3 eye; uniform float lift; uniform vec2 d; uniform float time;
uniform float spread; uniform float ext; uniform float mk; uniform vec3 cols[8]; uniform vec4 P[8]; uniform vec3 PC[8]; uniform float PS[8]; uniform int nP; uniform vec3 moon;
in vec2 uv; in vec3 world; out vec4 o;
float total(vec2 t) { return texture(HT, (t * 2. - 1.) / (2. * E) + 0.5).r; }
float hash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 q) {
  vec2 i = floor(q), f = fract(q), u = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y) * 2. - 1.;
}
float fbm(vec2 q) {
  float s = 0., a = 0.5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 5; i++) { s += a * (vnoise(q) * 0.5 + 0.5); q = m * q; a *= 0.5; }
  return s;
}
// every phone hums: fine rings always rolling out of it, sin(24 d - 2.4 t) / (1 + 7 d), which crinkle the marble's
// veins (in marble units, see mk). Only their slope is used, worked out exactly here (before: four evaluations of the
// rings for a finite difference, the same to 0.2%)
vec2 humGrad(vec2 c) {
  vec2 g = vec2(0.);
  for (int i = 0; i < 8; i++) {
    if (i >= nP) break;
    vec2 r = c - P[i].xy * mk; float d = max(length(r), 1e-4), a = 1. + d * 7.;
    float ph = d * 24. - time * 2.4 + float(i) * 1.3, k = 0.16 * clamp(P[i].z / 0.03, 0., 1.);
    g += k * (24. * cos(ph) / a - 7. * sin(ph) / (a * a)) * r / d;
  }
  return g;
}
void main() {
  float h = total(uv);
  float hx = total(uv + vec2(d.x, 0.)) - total(uv - vec2(d.x, 0.));
  float hy = total(uv + vec2(0., d.y)) - total(uv - vec2(0., d.y));
  vec3 n = normalize(vec3(-hx * lift, 4. * d.x, -hy * lift));
  vec3 v = normalize(eye - world);
  vec3 rf = reflect(-v, n);
  float fres = 0.02 + 0.98 * pow(1. - max(0., dot(n, v)), 5.);
  vec2 pp = uv * 2. - 1.;
  // which phone's waves are here: their tint colours the glints, so where waves meet the tints mix
  vec4 a = texture(H0, uv), b = texture(H1, uv);
  float w[8] = float[8](a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w);
  vec3 dye = vec3(0.); float ink = 0.;
  for (int i = 0; i < 7; i++) { float e = smoothstep(0.0, 0.010, abs(w[i])); dye += cols[i] * e; ink += e; }
  vec3 tint = ink > 0.001 ? dye / ink : vec3(1.);
  float inked = clamp(ink, 0., 1.);
  float curve0 = total(uv + vec2(2. * d.x, 0.)) + total(uv - vec2(2. * d.x, 0.)) + total(uv + vec2(0., 2. * d.y)) + total(uv - vec2(0., 2. * d.y)) - 4. * h;
  // the phones as dyes in the water, swirled into marble by a slow flow; they meet but never fully mix.
  // ripples bend the view (a smoothed slope, so a passing wave sways the veins instead of slicing them) and shift
  // the veins' phase, so every wave shows up in the marble
  float sx = total(uv + vec2(6. * d.x, 0.)) - total(uv - vec2(6. * d.x, 0.));
  float sy = total(uv + vec2(0., 6. * d.y)) - total(uv - vec2(0., 6. * d.y));
  vec2 bend = clamp(-vec2(sx, sy) * lift * 4.0, vec2(-0.5), vec2(0.5));
  // the marble, exactly as picked (lab/looks.html, direction 2), worked in marble units: mk turns pool units into
  // units of half the screen's height, so the swirls are the same size on screen as in the picked card
  vec2 c = pp * mk;
  vec2 hg = humGrad(c);
  c += hg * 0.003 + bend * 0.035 * mk;
  float sc = 1.5;
  vec2 A = vec2(fbm(c * sc + time * 0.05), fbm(c * sc + vec2(5.2, 1.3) - time * 0.04));
  vec2 B = vec2(fbm(c * sc + 4. * A + vec2(1.7, 9.2) + time * 0.07), fbm(c * sc + 4. * A + vec2(8.3, 2.8) - time * 0.06));
  vec2 wp = c + (B - 0.5) * 0.9;
  vec3 dc = vec3(0.); float ws = 0., cover = 0.;
  for (int i = 0; i < 8; i++) {
    if (i >= nP) break;
    float k = 5. * pow(0.289 / max(P[i].z * spread, 1e-3), 2.);   // a 0.085 pocket at spread 3.4 is the card's dye
    float d = length(wp - P[i].xy * mk);
    float w0 = exp(-d * d * k), wt = w0 * (1. + 1.5 * P[i].w);    // a phone that plays or hears leads the mix
    cover += w0; dc += PC[i] * wt; ws += wt;
  }
  vec3 marble = dc / (ws + 0.04);
  float f = fbm(c * sc + 4. * B);
  float band = 0.5 + 0.5 * sin(f * 22. + A.x * 6. + clamp(h * 55., -2.5, 2.5));
  marble *= 0.35 + 0.9 * band;
  marble += vec3(1.) * smoothstep(0.985, 1., band) * 0.5 * smoothstep(0.05, 0.4, cover);
  float m = smoothstep(0.02, 0.5, cover);   // how much dye is here never jumps when a phone plays
  // deep, almost black water; the night sky in it; the moon scattered into glints by the ripples
  vec3 deep = vec3(0.003, 0.008, 0.016);
  vec3 under = mix(deep, marble, m);
  vec3 sky = mix(vec3(0.004, 0.010, 0.020), vec3(0.05, 0.08, 0.12), smoothstep(-0.2, 0.8, rf.y));
  float sm = max(0., dot(rf, moon));
  sky += vec3(0.55, 0.65, 0.8) * pow(sm, 6.) * 0.09;
  vec3 silver = vec3(0.82, 0.9, 1.0);
  vec3 glint = mix(silver, tint * 1.25 + 0.15, inked * 0.55);
  float slope = smoothstep(0.004, 0.03, length(n.xz));   // the moon only shows where ripples tilt the water: glints, not a disc
  vec3 col = mix(under, sky, fres * (1. - 0.9 * m)) + glint * (pow(sm, 900.) * 2.2 + pow(sm, 120.) * 0.12) * slope;
  col += glint * clamp(-curve0 * 2.2, 0., 0.06);
  vec2 e = ext - abs(pp); col *= smoothstep(0.0, 0.3, min(e.x, e.y));   // no hard edge where the surface ends
  o = vec4(col, 1.0);
}`;

// Shaders compile in the background (KHR_parallel_shader_compile): start() hands them to the driver and returns at
// once; finish() is called only when the driver says they are done, so the page never waits on a compile (on Windows
// the first compile of the surface took about half a second of a frozen page)
function start(gl, vs, fs) {
  const p = gl.createProgram(), sh = [];
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); sh.push(s);
  }
  gl.linkProgram(p);
  return { p, sh, u: null };
}
function finish(gl, P) {
  if (!gl.getProgramParameter(P.p, gl.LINK_STATUS)) {
    const log = P.sh.map(s => gl.getShaderInfoLog(s)).filter(Boolean).join('\n') || gl.getProgramInfoLog(P.p);
    throw new Error(log);
  }
  const u = {};
  const n = gl.getProgramParameter(P.p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(P.p, i); u[info.name.replace('[0]', '')] = gl.getUniformLocation(P.p, info.name); }
  P.u = u;
}

function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
function lookAt(e, c, up) {
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const norm = a => { const l = Math.hypot(...a); return a.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const z = norm(sub(e, c)), x = norm(cross(up, z)), y = cross(z, x);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
}
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
const MOON = (() => { const v = [0.12, 0.45, -0.88], l = Math.hypot(...v); return v.map(x => x / l); })();

/** A pacer that lets a page draw at most 60 times a second, whatever the screen's refresh rate. On 90-144 Hz screens
 *  (many phones, newer Macs) drawing on every refresh doubled the GPU's work for nothing the eye can see on slow water,
 *  and the ripples (two simulation steps per drawn frame) ran faster than on a 60 Hz screen. Call due(now) each
 *  animation frame; draw only when it says true. 60, 75, 90, 120 and 144 Hz screens all come out at 60. */
export function pacer(fps = 60) {
  const gap = 1000 / fps;
  let acc = 0, last = null;
  return now => {
    acc += Math.min(100, last === null ? gap : now - last); last = now;
    if (acc < gap - 2.5) return false;
    acc = Math.max(0, acc - gap);
    return true;
  };
}

export class Water {
  /** canvas: a WebGL2 canvas. tilt: camera angle above the pool (radians); zoom: camera distance. */
  constructor(canvas, { tilt = 0.6, zoom = 1.6, lift = 0.22, damp = 0.993, speed = 1.6, antialias = false, defines = '', grid = 220, heightSize = 1024 } = {}) {
    // (antialias: off. The surface has no edges to smooth and its glints are worked out per pixel: with it on, the
    // picture differs by 0.002 levels in 255, but it held 4 samples a pixel, about 165 MB more on a Retina screen)
    const gl = canvas.getContext('webgl2', { antialias, alpha: false, premultipliedAlpha: false });
    if (!gl) throw new Error('This browser has no WebGL2.');
    this.gl = gl; this.canvas = canvas;
    // the canvas's size in CSS px, kept current by a ResizeObserver: reading clientWidth during a frame, after the page
    // changed, made the browser lay the whole page out again first
    this.size = { w: canvas.clientWidth, h: canvas.clientHeight };
    new ResizeObserver(([e]) => { this.size.w = e.contentRect.width; this.size.h = e.contentRect.height; }).observe(canvas);
    this.camera = { tilt, zoom, yaw: 0, target: [0, 0, 0] };
    Object.assign(this, { lift, damp, speed });
    this.colors = new Array(CH).fill(null).map((_, i) => (i === CH - 1 ? [0.85, 0.93, 0.95] : [0.5, 0.9, 0.9]));
    // the phones as dyes: {x, y, r, ch, energy 0..1}; the page owns these objects, the water animates them
    this.blobs = [];
    // waves on the page's own clock: {x, y, t0, amp, inward, R, width, life}; `scriptTime` is that clock (seconds)
    this.script = []; this.scriptTime = 0; this.scriptSpeed = 0.42;
    // how far each phone's dye reaches, in pocket radii: small keeps phones apart, large marbles them together
    this.spread = 3.4;
    // how far the drawn surface reaches, in pool units (the simulation itself stays in [-1, 1])
    this.extent = 1.8;
    const ext = gl.getExtension('EXT_color_buffer_float');
    gl.getExtension('OES_texture_float_linear');
    const [ifmt, type] = ext ? [gl.RGBA32F, gl.FLOAT] : [gl.RGBA16F, gl.HALF_FLOAT];
    const tex = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, SIM, SIM, 0, gl.RGBA, type, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      return t;
    };
    // two groups of 4 channels, each with heights + velocities, ping-ponged
    this.groups = [0, 1].map(() => [0, 1].map(() => {
      const H = tex(), V = tex(), fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, H, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, V, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 0]);
      return { H, V, fb };
    }));
    this.cur = [0, 0];
    // the height texture: 1024 texels across the drawn surface (about 2.6 per sim texel, so the scripted ripples
    // stay crisp), one float channel (half floats would make the ripples' slopes grainy). A page with no scripted
    // waves (the room) can use 512, about one texel per sim texel, a quarter of the work
    this.HS = heightSize; this.E = this.extent + 0.06;
    this.HT = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.HT);
    const [hf, ht] = ext && gl.getExtension('OES_texture_float_linear') ? [gl.R32F, gl.FLOAT] : [gl.R16F, gl.HALF_FLOAT];
    gl.texImage2D(gl.TEXTURE_2D, 0, hf, this.HS, this.HS, 0, gl.RED, ht, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.hfb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hfb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.HT, 0);
    this._par = gl.getExtension('KHR_parallel_shader_compile');
    this.prog = { step: start(gl, VS_QUAD, FS_STEP), drop: start(gl, VS_QUAD, FS_DROP), surface: start(gl, VS_SURFACE, FS_SURFACE.replace('#version 300 es', '#version 300 es\n' + defines)),
                  height: start(gl, VS_QUAD, FS_HEIGHT) };
    this._ready = false;
    this.quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const N = grid, verts = new Float32Array((N + 1) * (N + 1) * 2), idx = new Uint32Array(N * N * 6);
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++) { verts[k++] = i / N * 2 - 1; verts[k++] = j / N * 2 - 1; }
    for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      idx[k++] = a; idx[k++] = a + 1; idx[k++] = a + N + 1; idx[k++] = a + 1; idx[k++] = a + N + 2; idx[k++] = a + N + 1;
    }
    this.mesh = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    this.ibo = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    this.nIdx = idx.length;
    this.pix = new Float32Array(4);
  }

  /** True once every shader has compiled (until then the water draws plain deep water and ignores drops). */
  get ready() {
    if (this._ready) return true;
    const gl = this.gl, progs = Object.values(this.prog);
    if (this._par && !progs.every(P => gl.getProgramParameter(P.p, this._par.COMPLETION_STATUS_KHR))) return false;
    progs.forEach(P => finish(gl, P));   // throws with the compiler's log if a shader failed
    this._ready = true;
    return true;
  }

  _bindQuad(prog) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    const loc = gl.getAttribLocation(prog.p, 'p');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }

  _run(g, prog, set) {
    const gl = this.gl, src = this.groups[g][this.cur[g]], dst = this.groups[g][1 - this.cur[g]];
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
    gl.viewport(0, 0, SIM, SIM);
    gl.useProgram(prog.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.H); gl.uniform1i(prog.u.H, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, src.V); gl.uniform1i(prog.u.V, 1);
    set(prog.u);
    this._bindQuad(prog);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.cur[g] = 1 - this.cur[g];
  }

  _impulse(x, y, radius, amount, ch, ring) {
    if (!this.ready) return;
    const g = ch >> 2, amt = [0, 0, 0, 0]; amt[ch & 3] = amount;
    const c = Math.sqrt(this.speed) / 2 * (2 / SIM);   // wave speed, pool units per step
    this._run(g, this.prog.drop, u => {
      const gl = this.gl;
      gl.uniform2f(u.at, x, y); gl.uniform1f(u.r, radius); gl.uniform4fv(u.amt, amt); gl.uniform1f(u.ring, ring); gl.uniform1f(u.c, c);
    });
  }

  /** A drop in channel `ch` (phone index; 7 = a touch) at (x, y). amount is signed. */
  drop(x, y, radius = 0.06, amount = 0.05, ch = CH - 1) { this._impulse(x, y, radius, amount, ch, 0); }

  /** A ring of radius R around (x, y) that travels inward and gathers there: a listener taking in the waves. */
  gather(x, y, R = 0.22, amount = 0.02, ch = CH - 1, width = 0.035) { this._impulse(x, y, width, amount, ch, R); }

  /** A phone plays: its pocket swells for a moment and a drop of `amount` lands at (tx, ty). */
  fling(blob, tx, ty, amount, { radius = 0.05 } = {}) {
    this.kick(blob, 0.6 + 1.2 * Math.min(1, Math.abs(amount) * 20));
    this.drop(tx, ty, radius, amount, blob.ch);
  }

  /** Make a pocket pulse (it swells and springs back). */
  kick(blob, strength = 1) { blob._v = (blob._v || 0) + strength; }

  step(n = 2) {
    if (!this.ready) return;
    for (let i = 0; i < n; i++) for (const g of [0, 1]) {
      this._run(g, this.prog.step, u => { this.gl.uniform2f(u.d, 1 / SIM, 1 / SIM); this.gl.uniform1f(u.damp, this.damp); this.gl.uniform1f(u.speed, this.speed); });
    }
  }

  /** Total water height at (x, y): what a listener there hears (the sum of every phone's waves). Reads the GPU. */
  sample(x, y) {
    const gl = this.gl, px = Math.round((x * 0.5 + 0.5) * (SIM - 1)), py = Math.round((y * 0.5 + 0.5) * (SIM - 1));
    let s = 0;
    for (const g of [0, 1]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.groups[g][this.cur[g]].fb);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(Math.max(0, Math.min(SIM - 1, px)), Math.max(0, Math.min(SIM - 1, py)), 1, 1, gl.RGBA, gl.FLOAT, this.pix);
      s += this.pix[0] + this.pix[1] + this.pix[2] + this.pix[3];
    }
    return s;
  }

  matrix() {
    const { tilt, zoom, yaw, target } = this.camera, w = this.canvas.width, h = this.canvas.height;
    const eye = [target[0] + Math.sin(yaw) * Math.cos(tilt) * zoom, Math.sin(tilt) * zoom, target[2] + Math.cos(yaw) * Math.cos(tilt) * zoom];
    this.eye = eye;
    return mul(perspective(0.75, w / h, 0.05, 20), lookAt(eye, target, [0, 1, 0]));
  }

  /** Where pool point (x, y) at height z lands on screen, in CSS pixels. */
  project(x, y, mvp = this.mvp || this.matrix(), z = 0) {
    const v = [x, z, y, 1], o = [0, 0, 0, 0];
    for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[r] += mvp[k * 4 + r] * v[k];
    return { x: (o[0] / o[3] * 0.5 + 0.5) * this.size.w, y: (1 - (o[1] / o[3] * 0.5 + 0.5)) * this.size.h };
  }

  /** Screen point (CSS px) -> pool point. */
  unproject(sx, sy) {
    let best = [0, 0], bd = Infinity;
    for (let j = -20; j <= 20; j++) for (let i = -20; i <= 20; i++) {
      const p = this.project(i / 20, j / 20), dd = (p.x - sx) ** 2 + (p.y - sy) ** 2;
      if (dd < bd) { bd = dd; best = [i / 20, j / 20]; }
    }
    let [x, y] = best, st = 0.05;
    for (let it = 0; it < 30; it++) {
      for (const [dx, dy] of [[st, 0], [-st, 0], [0, st], [0, -st]]) {
        const p = this.project(x + dx, y + dy), dd = (p.x - sx) ** 2 + (p.y - sy) ** 2;
        if (dd < bd) { bd = dd; x += dx; y += dy; }
      }
      st *= 0.7;
    }
    return { x, y, inside: Math.abs(x) <= 1 && Math.abs(y) <= 1 };
  }

  /** Springs for each pocket's pulse. */
  _animate(dt) {
    for (const b of this.blobs) {
      b._s = b._s || 0; b._v = b._v || 0;
      const k = 120, c = 9, sub = 4, h = dt / sub;
      for (let i = 0; i < sub; i++) { b._v += (-k * b._s - c * b._v) * h; b._s += b._v * h; }
      b._s = Math.max(-0.2, Math.min(0.35, b._s));
      if (b._phase === undefined) b._phase = Math.random() * 6.28;
    }
  }

  render() {
    // adapt to the device in a few calm steps: one step down after 1.5 s of slow frames, one back up only after a
    // long run of fast ones. Every step resizes the canvas, which is costly, so it must never hunt back and forth
    // (that hunting used to freeze the page for seconds at a time)
    const t = performance.now(), dt = this.lastT ? t - this.lastT : 16;
    this.lastT = t;
    this.level = this.level ?? 0; this.slowFor = this.slowFor ?? 0; this.fastFor = this.fastFor ?? 0;
    // A frame up to 3 s counts (before, anything over 250 ms was ignored as a hiccup, so a really slow device never
    // stepped down and sat at a frame a second); one long hiccup alone can't step it down, a run of slow frames does
    // Frames are only judged from 2.5 s after the shaders are ready: while the page is still loading, the slow frames
    // are the page's own scripts, not the water, and they used to step a phone down three times (a blurry hero that
    // took 40 s to climb back)
    if (!this._judgeFrom && this._ready) this._judgeFrom = t + 2500;
    if (dt < 3000 && this.adapt !== false && this._judgeFrom && t > this._judgeFrom) {   // (the page turns adapt off while it skips frames on purpose)
      this.avg = (this.avg ?? 16) * 0.9 + Math.min(dt, 250) * 0.1;
      // slow: under about 48 fps (at 30, a phone sat at 39 fps at full resolution when one step down held 60).
      // A level that proved too slow is not tried again for a minute, so it can't hunt
      if (this.avg > 21) { this.slowFor += Math.min(dt, 500); this.fastFor = Math.min(this.fastFor, 0); }
      else { this.slowFor = 0; if (this.avg < 18) this.fastFor += dt; }
      if (this.slowFor > 1500 && this.level < QUALITY.length - 1) {
        this.tooSlow = { level: this.level, until: t + 60000 };
        this.level = Math.min(QUALITY.length - 1, this.level + (this.avg > 100 ? 2 : 1));   // under 10 fps: two steps
        this.slowFor = 0; this.fastFor = -10000;
      } else if (this.fastFor > 6000 && this.level > 0) {
        if (!(this.tooSlow && t < this.tooSlow.until && this.level - 1 <= this.tooSlow.level)) this.level--;
        this.fastFor = 0;
      }
    }
    this.quality = QUALITY[this.level];
    const gl = this.gl, c = this.canvas, dpr = Math.min(this.maxDpr ?? 2, window.devicePixelRatio || 1) * this.quality;
    const w = Math.round(this.size.w * dpr), h = Math.round(this.size.h * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    if (!this.ready) {   // still compiling: plain deep water
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
      gl.clearColor(0.002, 0.005, 0.01, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      return;
    }
    this._animate(Math.min(dt, 50) / 1000);
    this.mvp = this.matrix();
    // the height of the whole surface, once (see FS_HEIGHT)
    const T = this.scriptTime, live = this.script.filter(s => T >= s.t0 && T <= s.t0 + (s.life ?? 4)).slice(0, MAX_SCRIPTED);
    const sw = new Float32Array(MAX_SCRIPTED * 4), swb = new Float32Array(MAX_SCRIPTED * 4);
    live.forEach((s, i) => { sw.set([s.x, s.y, s.t0, s.amp], i * 4); swb.set([s.inward ? 1 : 0, s.R ?? 0.5, s.width ?? 0.05, s.life ?? 4], i * 4); });
    const HP = this.prog.height;
    this.E = this.extent + 0.06;
    // every frame: the simulated waves move every frame, so this pass can't be skipped (it reads 2 float texels for
    // each of its million, where the surface used to read 26 for each pixel)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.hfb);
    gl.viewport(0, 0, this.HS, this.HS);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(HP.p);
    for (const g of [0, 1]) { gl.activeTexture(gl.TEXTURE0 + g); gl.bindTexture(gl.TEXTURE_2D, this.groups[g][this.cur[g]].H); gl.uniform1i(HP.u[`H${g}`], g); }
    gl.uniform1f(HP.u.E, this.E);
    gl.uniform4fv(HP.u.SW, sw); gl.uniform4fv(HP.u.SWB, swb); gl.uniform1i(HP.u.nSW, live.length);
    gl.uniform1f(HP.u.swT, T); gl.uniform1f(HP.u.swC, this.scriptSpeed);
    this._bindQuad(HP);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0.002, 0.005, 0.01, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    const P = this.prog.surface;
    gl.useProgram(P.p);
    for (const g of [0, 1]) { gl.activeTexture(gl.TEXTURE0 + g); gl.bindTexture(gl.TEXTURE_2D, this.groups[g][this.cur[g]].H); gl.uniform1i(P.u[`H${g}`], g); }
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.HT); gl.uniform1i(P.u.HT, 2); gl.uniform1f(P.u.E, this.E);
    gl.uniformMatrix4fv(P.u.mvp, false, this.mvp);
    gl.uniform3fv(P.u.eye, this.eye);
    gl.uniform1f(P.u.lift, this.lift);
    gl.uniform1f(P.u.spread, this.spread);
    gl.uniform1f(P.u.ext, this.extent);
    gl.uniform1f(P.u.mk, 1 / (Math.tan(0.375) * this.camera.zoom));   // pool units -> half screen heights
    gl.uniform2f(P.u.d, 1 / SIM, 1 / SIM);
    gl.uniform1f(P.u.time, (this.fixedTime ?? t / 1000) % 1000);
    gl.uniform3fv(P.u.moon, MOON);
    gl.uniform3fv(P.u.cols, new Float32Array(this.colors.flat()));
    // the pockets
    const pockets = this.blobs.filter(b => b.r > 0.002).slice(0, MAX_POCKETS);
    const pv = new Float32Array(MAX_POCKETS * 4), pc = new Float32Array(MAX_POCKETS * 3), ps = new Float32Array(MAX_POCKETS);
    pockets.forEach((b, i) => {
      pv.set([b.x, b.y, b.r * (1 + 0.5 * (b._s || 0) + 0.12 * (b.energy || 0)), b.energy || 0], i * 4);
      pc.set(this.colors[b.ch] || [1, 1, 1], i * 3); ps[i] = b._phase || 0;
    });
    gl.uniform4fv(P.u.P, pv); gl.uniform3fv(P.u.PC, pc); gl.uniform1fv(P.u.PS, ps); gl.uniform1i(P.u.nP, pockets.length);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh);
    const loc = gl.getAttribLocation(P.p, 'p');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.drawElements(gl.TRIANGLES, this.nIdx, gl.UNSIGNED_INT, 0);
    gl.disable(gl.DEPTH_TEST);
  }

  /** Height of the scripted waves at (x, y) now (the same formula as the shader), for labels that follow them. */
  scriptedAt(x, y) {
    let h = 0; const T = this.scriptTime;
    for (const s of this.script) {
      const age = T - s.t0, life = s.life ?? 4; if (age < 0 || age > life) continue;
      const d = Math.hypot(x - s.x, y - s.y), front = s.inward ? (s.R ?? 0.5) - this.scriptSpeed * age : this.scriptSpeed * age;
      if (s.inward && front < -0.06) continue;
      const xx = d - front, w = s.width ?? 0.05;
      const att = s.inward ? Math.max(0.6, Math.min(1.5, 0.3 / (Math.max(front, 0) + 0.15))) : 1 / (1 + d * 4);
      const fade = 1 - Math.min(1, Math.max(0, (age - life * 0.65) / (life * 0.35)));
      h += s.amp * Math.exp(-xx * xx / (w * w * 4)) * Math.cos(xx * 6.2831 / w) * att * fade;
    }
    return h;
  }
}

/** Stands in for the water on a device without WebGL2: same methods, draws nothing, so the page around it still works
 *  (the room only needs the water for show; its sound and messages don't). The page shows a still picture instead. */
export class NoWater {
  constructor(canvas) {
    this.canvas = canvas; this.camera = { tilt: 1.45, zoom: 1.5, yaw: 0, target: [0, 0, 0] }; this.size = { w: canvas.clientWidth, h: canvas.clientHeight };
    this.colors = []; this.blobs = []; this.script = []; this.scriptTime = 0; this.ready = false; this.none = true;
  }
  step() {} render() {} drop() {} gather() {} fling() {} kick() {}
  project() { return { x: this.size.w / 2, y: this.size.h / 2 }; }
  unproject() { return { x: 0, y: 0, inside: false }; }
}
