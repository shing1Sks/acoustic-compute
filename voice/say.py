"""The plate says digits, live: every word is computed by the plate in two passes, right now.

  python say.py 4 2 7          think, speak, think, speak ...
  python say.py 4 2 7 --batch  think through every digit first (the buzz), then say them back to back

Per digit: the stored code (v3: 190 numbers per 20 ms) -> clicks -> speaker disc -> metal -> ear disc   (pass 1, the buzz)
           laptop, per number only: soft step 0.8*tanh(0.6*y/max|y|), then a soft limiter (1.5)
           -> speaker disc -> metal -> air                                                       (pass 2, the word)
"""
import os, sys, json, numpy as np
from rig import Rig
from model import fftconv, clickpos, CLICK
from louder import limit
from train import he, WORDS
NAMES = {str(i + 1): w for i, w in enumerate(WORDS)}
HERE = os.path.dirname(os.path.abspath(__file__))
TJ = json.load(open(os.path.join(HERE, 'codes', 'train.json'))); GRID = np.array(TJ['grid'])
def think(r, w):
    c = np.load(os.path.join(HERE, 'codes', f'{w}.npy')); c = c / np.abs(c).max(); pos = clickpos(len(c), GRID); n = int(pos[-1]) + CLICK + 4
    u = np.zeros(n)
    for j in range(4): u[pos + j] = c
    ear, _ = r.play(u, pre=0.05, post=0.7); pred = fftconv(u, he, n)
    M = 1 << int(np.ceil(np.log2(len(ear) + n))); xc = np.fft.irfft(np.fft.rfft(ear, M) * np.conj(np.fft.rfft(pred, M)), M)[:len(ear) - n]
    k = int(np.argmax(np.abs(xc))); y = ear[k:k + n]
    return 0.9 * limit(0.8 * np.tanh(0.6 * y / np.abs(y).max()), 1.5)
if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if not a.startswith('--')]; words = [NAMES.get(a, a) for a in args] or WORDS
    r = Rig()
    if '--batch' in sys.argv:
        zs = [think(r, w) for w in words]
        for w, z in zip(words, zs): print(w, flush=True); r.play(z, pre=0.05, post=0.35)
    else:
        for w in words: z = think(r, w); print(w, flush=True); r.play(z, pre=0.05, post=0.8)
    r.close()
