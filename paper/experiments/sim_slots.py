"""Offline check of faster schedules on the measured impulse response (no hardware).
A 'slot' computes one camera point: inputs vx, vz; readings at T (x_cam = vx c - vz s) and T+delta (z_cam = vx s + vz c).
Each input is sent as a few clicks (signs +/-1 only, so the laptop never multiplies); click offsets are chosen so the
summed echoes give the wanted weight at both readings and stay small on later slots' readings (spill)."""
import numpy as np, glob, itertools, sys
from scipy.spatial import cKDTree
h = np.load(sorted(glob.glob('../../engine/runs/*_twin.npz'))[-1])['h']; T0 = 48; SR = 48000
peak = np.abs(h[T0 + 10:T0 + 144]).max(); H = lambda o: np.where((o >= -T0) & (o < len(h) - T0), h[np.clip(T0 + o, 0, len(h) - 1)], 0.0) / peak
TAPS = np.arange(10, 144)                    # click-to-reading offsets 0.2-3 ms (samples)

def table(delta, dt, nclk=2, spill_slots=3, signs=True):
    """Every click combination: its weight at T, at T+delta, and its spill on the next slots' two readings."""
    combos = [c for c in itertools.combinations(TAPS[::1 if nclk == 2 else 3], nclk) if min(np.diff(c)) >= 6]
    C = np.array(combos)
    sg = np.array(list(itertools.product([1, -1], repeat=nclk))) if signs else np.ones((1, nclk))
    sg = sg[sg[:, 0] == 1]                                        # overall sign is the same combo negated: keep first +
    feats, keys = [], []
    for s in sg:
        w0 = (H(C) * s).sum(1); w1 = (H(C + delta) * s).sum(1)
        sp = np.stack([(H(C + m * dt + d) * s).sum(1) for m in range(1, spill_slots + 1) for d in (0, delta)], 1)
        feats.append(np.c_[w0, w1, sp]); keys += [(tuple(c), tuple(s)) for c in C]
    F = np.vstack(feats); F = np.vstack([F, -F]); keys = keys + [(k[0], tuple(-np.array(k[1]))) for k in keys]
    return F, keys

def evaluate(delta, dt, nclk, lam, n_frames=60, noise=0.018, seed=1):
    F, keys = table(delta, dt, nclk)
    spill = np.linalg.norm(F[:, 2:], axis=1)
    rng = np.random.default_rng(seed); errs = []
    tree = cKDTree(F[:, :2])
    for _ in range(n_frames):
        th = rng.uniform(0, 2 * np.pi); c, s = np.cos(th), np.sin(th); npts = rng.integers(10, 23)
        V = rng.uniform(-1, 1, (npts, 2)); clicks = []; exact = []; T = []
        for p, (vx, vz) in enumerate(V):
            Tp = 768 + p * dt; T += [Tp, Tp + delta]; exact += [vx * c - vz * s, vx * s + vz * c]
            for v, (w0, w1) in ((vx, (c, s)), (vz, (-s, c))):
                d, idx = tree.query([w0, w1], k=60)
                j = idx[np.argmin(d ** 2 + lam * spill[idx] ** 2)]
                (offs, sg) = keys[j]
                for o, g in zip(offs, sg): clicks.append((Tp - o, g * v))
        T = np.array(T); y = np.zeros(len(T))
        for t, a in clicks: y += a * H(T - t)
        y += rng.normal(0, noise, len(y))
        e = np.array(exact); errs.append(np.linalg.norm(y - e) / np.linalg.norm(e))
    return np.median(errs) * 100, np.percentile(errs, 90) * 100

if __name__ == '__main__':
    print('baseline-like (2 clicks, slot 8 ms, delta 4 ms ~ two separate rows)')
    for nclk in (2, 3):
        for dt_ms in (8, 6, 5, 4, 3):
            for delta_ms in (0.5, 1.0, 1.5):
                dt, delta = int(dt_ms * SR / 1000), int(delta_ms * SR / 1000)
                if delta >= dt: continue
                best = min((evaluate(delta, dt, nclk, lam)[0], lam) for lam in (0, 1, 4))
                m, p90 = evaluate(delta, dt, nclk, best[1])
                print(f'clicks/input {nclk}  slot {dt_ms} ms  delta {delta_ms} ms  lam {best[1]}:  frame error median {m:.1f}%  p90 {p90:.1f}%   points/s {1000 / dt_ms * (93.7 - 20) / 93.7:.0f}')
            sys.stdout.flush()
