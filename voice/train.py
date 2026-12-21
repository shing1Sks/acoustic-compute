"""Train one code per word in the twin (Adam), from the measured plate responses (probe/sweep.npz)."""
import os, sys, json, numpy as np, scipy.io.wavfile as wf
HERE = os.path.dirname(os.path.abspath(__file__))
from model import Voice, logmel, fftconv, irregular_grid, SR, CLICK
GRID = irregular_grid() if os.environ.get('GRID', '1') == '1' else None   # the irregular click-time grid (default since 21 Dec)
WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
Z = np.load(os.path.join(HERE, 'probe', 'sweep.npz')); he = Z['ear'][400:400 + int(0.06 * SR)]; hr = Z['room'][400:400 + int(0.1 * SR)]   # start just before the direct arrival
def load(w):
    _, x = wf.read(os.path.join(HERE, 'targets', f'{w}.wav')); x = x.astype(float) / 32768; e = np.convolve(x ** 2, np.ones(480), 'same'); on = np.where(e > e.max() * 1e-3)[0]
    x = x[max(0, on[0] - 2400): on[-1] + 2400]; return 0.8 * x / np.abs(x).max()
if __name__ == '__main__':
    os.chdir(HERE); os.makedirs('codes', exist_ok=True); iters = int(sys.argv[1]) if len(sys.argv) > 1 else 300; rep = {}
    rng = np.random.default_rng(1); G = None
    for w in (sys.argv[2].split(',') if len(sys.argv) > 2 else WORDS):
        x = load(w); n = len(x) + int(0.08 * SR); tgt_s = fftconv(x, hr, n); eps = float(os.environ.get("EPS_REL", "3e-3")) * np.exp(logmel(tgt_s)[0].max())   # floor 25 dB under the loudest band: train on what makes words distinct
        tlm, _ = logmel(tgt_s, eps); K = int(np.ceil(n / CLICK))
        if G is None:
            y = fftconv(np.repeat(rng.uniform(-.5, .5, K), 1)[np.arange(n) // CLICK % K] * 0, he, n)  # placeholder
            u = np.zeros(n); u[::CLICK] = rng.uniform(-.5, .5, len(u[::CLICK])); y = fftconv(u, he, n); G = 0.3 / y.std()   # a soft step between the passes: hard ones train badly (21 Dec test)
        V = Voice(he, hr, G, GRID); c = rng.normal(0, 0.02, K); m = np.zeros_like(c); v = np.zeros_like(c); lr = float(os.environ.get("LR", 0.01)); best = (1e9, c)
        for t in range(1, iters + 1):
            L, f, g = V.loss(c, tlm, n, True, eps); best = min(best, (L, c.copy()), key=lambda q: q[0])
            m = 0.9 * m + 0.1 * g; v = 0.999 * v + 0.001 * g * g; c = np.clip(c - lr * (m / (1 - 0.9 ** t)) / (np.sqrt(v / (1 - 0.999 ** t)) + 1e-8), -1, 1)
        L0, _ = V.loss(np.zeros_like(c) + 1e-3, tlm, n, False, eps); Lr, _ = V.loss(rng.normal(0, .3, K), tlm, n, False, eps)
        c = best[1]; np.save(f'codes/{w}.npy', c); rep[w] = dict(loss=best[0], random=Lr, numbers=int(K), per_20ms=int(round(0.02 * SR / CLICK)))
        print(f'{w:6} loss {best[0]:.3f}  (random code {Lr:.3f}, silence {L0:.3f})  {K} numbers', flush=True)
    json.dump(dict(G=G, grid=None if GRID is None else GRID.tolist(), report=rep), open('codes/train.json', 'w'), indent=1)
