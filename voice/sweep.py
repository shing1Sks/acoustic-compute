"""Measure plate -> webcam (room) and plate -> ear disc responses with an exponential sine sweep (Farina)."""
import os, numpy as np
from rig import Rig, SR
T, f1, f2 = 4.0, 80.0, 14000.0; t = np.arange(int(T * SR)) / SR; L = T / np.log(f2 / f1)
s = 0.8 * np.sin(2 * np.pi * f1 * L * (np.exp(t / L) - 1)); fade = np.minimum(1, np.minimum(t / 0.05, (T - t) / 0.05)); s *= fade
inv = s[::-1] * np.exp(-t / L)                                   # inverse filter
r = Rig(); out = {}
for k in range(3):
    ear, room = r.play(s, pre=0.4, post=1.0); out.setdefault('ear', []).append(ear); out.setdefault('room', []).append(room)
r.close()
def ir(y):
    n = len(y) + len(inv); H = np.fft.rfft(y, n) * np.fft.rfft(inv, n); h = np.fft.irfft(H, n); return h
res = {}
for k in ('ear', 'room'):
    hs = [ir(y) for y in out[k]]; m = min(len(h) for h in hs); hs = [h[:m] for h in hs]
    pk = [int(np.argmax(np.abs(h))) for h in hs]; L0 = min(pk) - 480
    hs = [np.roll(h, -(p - min(pk)))[L0:L0 + int(0.15 * SR)] for h, p in zip(hs, pk)]   # align repeats (the webcam has its own clock)
    res[k] = np.mean(hs, 0); res[k + '_rep'] = np.array(hs)
np.savez_compressed(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'probe', 'sweep.npz'), **res)   # the sweep itself is not kept (regenerated above)
for k in ('room', 'ear'):
    h = res[k]; H = np.abs(np.fft.rfft(h, 1 << 15)); f = np.fft.rfftfreq(1 << 15, 1 / SR); ref = np.median(H[(f > 1500) & (f < 6000)])
    noise = res[k + '_rep'].std(0); print(k, 'repeat consistency (corr):', np.round(np.corrcoef(res[k + '_rep'])[0, 1:], 3))
    print('  dB re 1.5-6 kHz median:', '  '.join(f'{lo}-{hi}:{20 * np.log10(np.median(H[(f >= lo) & (f < hi)]) / ref):+.0f}' for lo, hi in [(100, 200), (200, 400), (400, 800), (800, 1500), (1500, 3000), (3000, 6000), (6000, 10000)]))
