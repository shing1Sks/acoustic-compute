"""The plate voice, as a differentiable twin (numpy, gradients by hand).

  code c  (16 numbers per 20 ms frame)  -> clicks u1, one every 1.25 ms, loudness = code
  layer 1 (the plate):  y1 = h_ear  * u1          speaker disc -> metal -> ear disc
  per-number step:      z  = tanh(G * y1) * 0.8   (the laptop's only job between the passes)
  layer 2 (the plate):  s  = h_room * z           speaker disc -> metal -> air -> webcam mic
  loss: log-mel spectrogram distance (1.2-10 kHz, where the plate can speak) to the word as the plate voices it.

That was v1 (train.py). The codes in use (v2/v3, train_wave.py) come from solve_code below: a least-squares waveform
match on an irregular click grid (190 numbers per 20 ms in v3). See NOTES.md.
"""
import numpy as np
import os
SR = 48000; CLICK = int(float(os.environ.get("CLICK_MS", "1.25")) / 1000 * SR); NFFT = 1024; HOP = 240   # 1.25 ms = 16 numbers per 20 ms; 0.625 ms = 32
def fftconv(a, b, n):  return np.fft.irfft(np.fft.rfft(a, 1 << int(np.ceil(np.log2(len(a) + len(b))))) * np.fft.rfft(b, 1 << int(np.ceil(np.log2(len(a) + len(b))))))[:n]
def fftcorr(g, b, n):  # adjoint of y = (b * x)[:len(g)] with respect to x (length n)
    m = 1 << int(np.ceil(np.log2(len(g) + len(b)))); return np.fft.irfft(np.fft.rfft(g, m) * np.conj(np.fft.rfft(b, m)), m)[:n]
def melbank(lo=1200, hi=10000, nb=40):
    mel = lambda f: 2595 * np.log10(1 + f / 700); imel = lambda m: 700 * (10 ** (m / 2595) - 1)
    pts = imel(np.linspace(mel(lo), mel(hi), nb + 2)); f = np.fft.rfftfreq(NFFT, 1 / SR); B = np.zeros((nb, len(f)))
    for k in range(nb):
        a, b, c = pts[k:k + 3]; B[k] = np.clip(np.minimum((f - a) / (b - a), (c - f) / (c - b)), 0, None)
    return B
MEL = melbank(); WIN = np.hanning(NFFT)
def frames(x):
    n = 1 + max(0, (len(x) - NFFT)) // HOP; idx = np.arange(NFFT)[None] + HOP * np.arange(n)[:, None]; return idx
def logmel(x, eps=1e-9):
    idx = frames(x); X = np.fft.rfft(x[idx] * WIN, axis=1); P = np.abs(X) ** 2; M = P @ MEL.T; return np.log(M + eps), (idx, X, M)
def irregular_grid(seed=21, per_frame=16, min_gap=6):
    """A fixed, irregular click-time pattern: 16 clicks in every 20 ms frame, at shared jittered offsets (>= 6 samples apart).
    Evenly spaced clicks have a spectrum that repeats every 1/spacing; irregular times break that, so the code can shape the
    whole 1.5-10 kHz band the plate radiates. The pattern is the same for every word and every frame: it is part of the machine."""
    F = int(0.02 * SR); r = np.random.default_rng(seed)
    while True:
        if per_frame * min_gap > F - 4: raise ValueError('too many clicks per frame')
        slots = np.arange(0, F - 4, min_gap); p = r.choice(slots, per_frame, replace=False) + (r.integers(0, min_gap - 4, per_frame) if min_gap > 4 else 0)
        p = np.sort(p)
        if np.min(np.diff(p)) >= min(5, min_gap): return p
def clickpos(k, grid=None):
    if grid is None: return np.arange(k) * CLICK
    F = int(0.02 * SR); j = np.arange(k); return (j // len(grid)) * F + grid[j % len(grid)]
class Voice:
    def __init__(self, h_ear, h_room, G=40.0, grid=None):
        self.he, self.hr, self.G, self.grid = h_ear, h_room, G, grid
    def forward(self, c, n):
        u = np.zeros(n); pos = clickpos(c.size, self.grid); ok = pos < n - 4
        for j in range(4): u[pos[ok] + j] = c.ravel()[ok]
        y1 = fftconv(u, self.he, n); z = 0.8 * np.tanh(self.G * y1); s = fftconv(z, self.hr, n)
        return dict(u=u, y1=y1, z=z, s=s, pos=pos, ok=ok)
    def loss(self, c, target_lm, n, want_grad=True, eps=1e-9):
        f = self.forward(c, n); lm, (idx, X, M) = logmel(f["s"], eps); T = min(len(lm), len(target_lm)); d = lm[:T] - target_lm[:T]
        L = float(np.mean(d ** 2))
        if not want_grad: return L, f
        gM = np.zeros_like(M); gM[:T] = 2 * d / d.size / (M[:T] + eps)       # dL/dM
        gP = gM @ MEL                                                          # dL/dP  (P = |X|^2)
        gX = gP * X                                                            # with irfft*NFFT below this is the exact adjoint (checked numerically)
        gfr = np.fft.irfft(gX, NFFT, axis=1) * NFFT
        gfr *= WIN; gs = np.zeros(n); np.add.at(gs, idx, gfr)
        gz = fftcorr(gs, self.hr, n); gy1 = gz * 0.8 * self.G * (1 - np.tanh(self.G * f['y1']) ** 2); gu = fftcorr(gy1, self.he, n)
        gc = np.zeros(c.size); gc[f['ok']] = sum(gu[f['pos'][f['ok']] + j] for j in range(4))
        return L, f, gc.reshape(c.shape)

def band_mask(n, lo=1200, hi=8000):
    f = np.fft.rfftfreq(n, 1 / SR); return ((f >= lo) & (f <= hi)).astype(float)
def wave_loss(V, c, target_s, n):
    """Waveform match inside the band the plate radiates (keeps the voicing pulses), as error energy / target energy."""
    f = V.forward(c, n); m = band_mask(n); E = np.fft.rfft(f['s'] - target_s) * m; T = np.fft.rfft(target_s) * m
    den = float(np.sum(np.abs(T) ** 2)); L = float(np.sum(np.abs(E) ** 2)) / den
    gs = np.fft.irfft(E * m, n) * n / den                                   # gradient w.r.t. s (rfft adjoint, checked numerically)
    gz = fftcorr(gs, V.hr, n); gy1 = gz * 0.8 * V.G * (1 - np.tanh(V.G * f['y1']) ** 2); gu = fftcorr(gy1, V.he, n)
    gc = np.zeros(c.size); ok = f['ok']; gc[ok] = sum(gu[f['pos'][ok] + j] for j in range(4))
    return L, f, gc
def solve_code(V, target_s, n, K, lo=1500, hi=4500, iters=300, w_out=0.0):
    """Least-squares code (CGLS) for the nearly linear plate chain: minimise the in-band waveform error.
    The soft step is linearised (tanh(Gy) ~ Gy); the real plate then runs the true chain, tanh included."""
    m = band_mask(n, lo, hi); f = np.fft.rfftfreq(n, 1 / SR); m = np.where(m > 0, 1.0, np.where(f > 300, w_out, 0.0))   # outside the band: keep close to the plain word too (no hiss)
    def A(c):
        u = np.zeros(n); pos = clickpos(c.size, V.grid); ok = pos < n - 4
        for j in range(4): u[pos[ok] + j] = c[ok]
        s = fftconv(0.8 * V.G * fftconv(u, V.he, n), V.hr, n); return np.fft.irfft(np.fft.rfft(s) * m, n)
    def At(r):
        r = np.fft.irfft(np.fft.rfft(r) * m, n); g = fftcorr(fftcorr(r, V.hr, n) * 0.8 * V.G, V.he, n)
        pos = clickpos(K, V.grid); ok = pos < n - 4; c = np.zeros(K); c[ok] = sum(g[pos[ok] + j] for j in range(4)); return c
    t = np.fft.irfft(np.fft.rfft(target_s) * m, n); c = np.zeros(K); r = t.copy(); s = At(r); p = s.copy(); gam = s @ s
    for _ in range(iters):
        q = A(p); a = gam / (q @ q); c += a * p; r -= a * q; s = At(r); g2 = s @ s; p = s + (g2 / gam) * p; gam = g2
    return c, float((r @ r) / (t @ t))
