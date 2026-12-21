"""Codes v2 (21 Dec): least-squares waveform codes. 128 numbers per 20 ms on a fixed irregular click grid, solved so the
plate's two passes reproduce the word's waveform in 1.5-4.5 kHz (voicing pulses kept), staying close to the plain word outside it."""
import os, json, numpy as np
from model import Voice, irregular_grid, fftconv, solve_code, SR
from train import he, hr, load, WORDS
PER, LO, HI, WOUT = int(os.environ.get("PER", 190)), int(os.environ.get("LO", 1200)), int(os.environ.get("HI", 6000)), 0.4   # v3; v2 was 128, 1500-4500
grid = irregular_grid(per_frame=PER, min_gap=5); V = Voice(he, hr, 1.0, grid); rep = {}
os.chdir(os.path.dirname(os.path.abspath(__file__))); os.makedirs('codes', exist_ok=True)
for w in WORDS:
    x = load(w); n = len(x) + int(0.08 * SR); t = fftconv(x, hr, n); K = int(np.ceil(n / (0.02 * SR))) * PER
    c, rel = solve_code(V, t, n, K, LO, HI, 500, WOUT); np.save(f'codes/{w}.npy', c); rep[w] = dict(in_band_db=round(-10 * np.log10(rel), 1), numbers=K)
    print(f'{w:6} weighted match {-10 * np.log10(rel):+.1f} dB, {K} numbers', flush=True)
json.dump(dict(mode='wave', grid=grid.tolist(), per_frame=PER, band=[LO, HI], w_out=WOUT, report=rep), open('codes/train.json', 'w'), indent=1)
