"""How does the match grow with code size (16, 64, 128 numbers per 20 ms)? Trains each in the twin with Adam on the
waveform loss. No hardware. About 1.5 minutes.

  python size_test.py seven
"""
import sys, numpy as np
from model import Voice, wave_loss, irregular_grid, fftconv, SR
from train import he, hr, load
w = sys.argv[1] if len(sys.argv) > 1 else 'seven'; x = load(w); n = len(x) + int(0.08 * SR); t = fftconv(x, hr, n)
rng = np.random.default_rng(1)
for per in [16, 64, 128]:
    grid = irregular_grid(per_frame=per, min_gap=max(5, min(6, (int(0.02 * SR) - 4) // per))); K = int(np.ceil(n / (0.02 * SR))) * per
    u = np.zeros(n); u[::30] = rng.uniform(-.5, .5, len(u[::30])); G = 0.3 / fftconv(u, he, n).std()
    V = Voice(he, hr, G, grid); c = rng.normal(0, 0.02, K); m = np.zeros(K); v = np.zeros(K); best = 9
    for it in range(1, 801):
        L, f, g = wave_loss(V, c, t, n); best = min(best, L)
        m = 0.9 * m + 0.1 * g; v = 0.999 * v + 0.001 * g * g; c = np.clip(c - 0.01 * (m / (1 - 0.9 ** it)) / (np.sqrt(v / (1 - 0.999 ** it)) + 1e-8), -1, 1)
    print(f'{per:4} numbers per 20 ms: in-band match {-10 * np.log10(best):+.1f} dB  (code {K} numbers for {len(x) / SR:.2f} s of word)', flush=True)
