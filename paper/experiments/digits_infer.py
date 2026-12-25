"""Inference engine test: a small neural network (64 -> 16 -> 10, tanh) reads handwritten digits, with both layers'
multiply-adds done by the plate. Trained on the laptop with noise the size of the plate's miss, so it tolerates it.
    python digits_infer.py N            (N test digits through the plate)"""
import json, sys, time, numpy as np
sys.path.insert(0, '../../engine')
from sklearn.datasets import load_digits
from plate_infer import Plate
d = load_digits(); X = d.data / 16.0; Y = d.target
rng = np.random.default_rng(0); idx = rng.permutation(len(X)); tr, te = idx[:1400], idx[1400:]
def forward(W1, b1, W2, b2, X, noise=0.0, r=None):
    z1 = X @ W1.T; z1 = z1 + (r.normal(0, noise * np.abs(W1).max(), z1.shape) if noise else 0) + b1; h = np.tanh(z1)
    z2 = h @ W2.T; z2 = z2 + (r.normal(0, noise * np.abs(W2).max(), z2.shape) if noise else 0) + b2; return z1, h, z2
def train(noise=0.035, epochs=400, lr=0.01, wd=1e-3):
    r = np.random.default_rng(1); W1 = r.normal(0, 0.3, (16, 64)); b1 = np.zeros(16); W2 = r.normal(0, 0.3, (10, 16)); b2 = np.zeros(10)
    P = [W1, b1, W2, b2]; M = [np.zeros_like(p) for p in P]; V = [np.zeros_like(p) for p in P]; Yt = np.eye(10)[Y[tr]]
    for ep in range(1, epochs + 1):
        z1, h, z2 = forward(W1, b1, W2, b2, X[tr], noise, r)
        p = np.exp(z2 - z2.max(1, keepdims=True)); p /= p.sum(1, keepdims=True); g2 = (p - Yt) / len(tr)
        gW2 = g2.T @ h + wd * W2; gb2 = g2.sum(0); gh = g2 @ W2; g1 = gh * (1 - h ** 2); gW1 = g1.T @ X[tr] + wd * W1; gb1 = g1.sum(0)
        for k, g in enumerate([gW1, gb1, gW2, gb2]):
            M[k] = 0.9 * M[k] + 0.1 * g; V[k] = 0.999 * V[k] + 0.001 * g * g
            P[k] -= lr * (M[k] / (1 - 0.9 ** ep)) / (np.sqrt(V[k] / (1 - 0.999 ** ep)) + 1e-8)
    return P
NOISE = float(sys.argv[3]) if len(sys.argv) > 3 else 0.035
W1, b1, W2, b2 = train(noise=NOISE)
acc = lambda pred, off=0: float(np.mean(pred == Y[te[off:off + len(pred)]]))
digital = np.argmax(forward(W1, b1, W2, b2, X[te])[2], 1)
r = np.random.default_rng(7); simnoise = np.argmax(forward(W1, b1, W2, b2, X[te], 0.03, r)[2], 1)
print(f'test digits {len(te)}: laptop (exact) {100 * acc(digital):.1f}%   laptop with plate-sized noise {100 * acc(simnoise):.1f}%', flush=True)
N = int(sys.argv[1]) if len(sys.argv) > 1 else 60
plate = Plate(); preds = []; t0 = time.time()
OFF = int(sys.argv[2]) if len(sys.argv) > 2 else 0
for k, i in enumerate(te[OFF:OFF + N]):
    z1 = plate.matvec(W1, X[i]) + b1; h = np.tanh(z1)                 # layer 1 on the plate, tanh on the laptop
    z2 = plate.matvec(W2, h) + b2                                      # layer 2 on the plate
    preds.append(int(np.argmax(z2)))
    if (k + 1) % 10 == 0: print(f'  {k + 1} digits: plate {100 * acc(np.array(preds), OFF):.1f}%  (laptop exact on the same: {100 * float(np.mean(digital[OFF:OFF + k + 1] == Y[te[OFF:OFF + k + 1]])):.1f}%)', flush=True)
st = plate.stats; wall = time.time() - t0
out = dict(n=N, offset=OFF, preds=preds, plate_acc=acc(np.array(preds), OFF), laptop_acc_same=float(np.mean(digital[OFF:OFF + N] == Y[te[OFF:OFF + N]])), laptop_acc_all=acc(digital), laptop_noise_acc=acc(simnoise),
           macs_per_digit=st['macs'] / N, plate_ms_per_digit=st['plate_ms'] / N, laptop_adds_per_digit=st['laptop_adds'] / N, wall_s_per_digit=wall / N, flagged=st['flagged'])
print(json.dumps(out, indent=1)); out['train_noise'] = NOISE; json.dump(out, open(f'digits_infer_{OFF}_n{NOISE}.json', 'w'), indent=1)
np.savez(f'digits_model_n{NOISE}.npz', W1=W1, b1=b1, W2=W2, b2=b2)
