"""How clear can the code make a word? Solves codes in the twin for a few code sizes and bands, and prints the match
in three bands. No hardware: it uses the measured responses in probe/sweep.npz. About 1.5 minutes per word.

  python clarity_test.py seven            (or several: one,six,nine)
"""
import sys, numpy as np
from model import Voice, irregular_grid, fftconv, solve_code, clickpos, SR
from train import he, hr, load
def score(V, c, t, n, K):
    u = np.zeros(n); pos = clickpos(K, V.grid); ok = pos < n - 4
    for j in range(4): u[pos[ok] + j] = c[ok]
    s = fftconv(0.8 * fftconv(u, he, n), hr, n); f = np.fft.rfftfreq(n, 1 / SR); S, T = np.fft.rfft(s), np.fft.rfft(t)
    out = []
    for lo, hi in [(1200, 8000), (1500, 4500), (4500, 8000)]:
        m = (f >= lo) & (f < hi); out.append(-10 * np.log10(np.sum(np.abs(S[m] - T[m]) ** 2) / np.sum(np.abs(T[m]) ** 2)))
    return out
cfgs = [('now: 128, 1.5-4.5k, 400 it', 128, 1500, 4500, 400), ('128, 1.5-4.5k, 1200 it', 128, 1500, 4500, 1200),
        ('190, 1.5-4.5k', 190, 1500, 4500, 600), ('190, 1.2-6k', 190, 1200, 6000, 600), ('190, 1.5-7k', 190, 1500, 7000, 600)]
if __name__ == "__main__":
  for w in (sys.argv[1] if len(sys.argv) > 1 else 'seven').split(','):
    x = load(w); n = len(x) + int(0.08 * SR); t = fftconv(x, hr, n)
    for lab, per, lo, hi, it in cfgs:
        grid = irregular_grid(per_frame=per, min_gap=5); K = int(np.ceil(n / (0.02 * SR))) * per; V = Voice(he, hr, 1.0, grid)
        c, _ = solve_code(V, t, n, K, lo, hi, it, 0.4); a, b, d = score(V, c, t, n, K)
        print(f'{w:5} {lab:28} match 1.2-8k {a:+5.1f} dB | 1.5-4.5k {b:+5.1f} | 4.5-8k {d:+5.1f}', flush=True)
