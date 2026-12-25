"""On the plate: game-like frames (random points, random turn) through the classic rows and the slot schedules.
Reports frame error (clean frames only) and points per second of plate time."""
import json, sys, time, urllib.request, numpy as np
E = 'http://127.0.0.1:8795/frame'; P_MS = 4497 / 48
def post(body): return json.loads(urllib.request.urlopen(urllib.request.Request(E, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'}), timeout=120).read())
def frame(cfg, rng):
    th = rng.uniform(0, 2 * np.pi); c, s = np.cos(th), np.sin(th); V = rng.uniform(-1, 1, (rng.integers(10, 23), 2))
    if cfg == 'classic': o = post({'rows': [r for vx, vz in V for r in ([vx, c, vz, -s], [vx, s, vz, c])]})
    else: o = post({'slots': {'points': V.tolist(), 'c': c, 's': s, **cfg}})
    y, e = np.array(o['y']), np.array(o['exact'])
    return np.linalg.norm(y - e) / np.linalg.norm(e), len(V), o['periods'] * o.get('period_ms', P_MS) / P_MS, bool(o['bad_periods'])
cfgs = ['classic'] + [dict(dt_ms=dt, delta_ms=dl, nclk=n, lam=4.0) for dt, dl, n in [(6, 0.5, 3), (5, 0.5, 3), (4, 0.5, 3)]]
out = {}
for cfg in cfgs:
    rng = np.random.default_rng(3); errs, pts, per, bad = [], 0, 0, 0
    for k in range(int(sys.argv[1]) if len(sys.argv) > 1 else 14):
        e, n, pe, b = frame(cfg, rng); per += pe; pts += n
        if b: bad += 1
        else: errs.append(e)
    name = cfg if cfg == 'classic' else f"slot {cfg['dt_ms']}ms d{cfg['delta_ms']} c{cfg['nclk']}"
    out[name] = dict(median=float(np.median(errs)) * 100, p90=float(np.percentile(errs, 90)) * 100, pts_per_s=pts / (per * P_MS / 1000), bad=bad, n=len(errs))
    print(f"{name:22s} frame error median {out[name]['median']:5.1f}%  p90 {out[name]['p90']:5.1f}%   points/s {out[name]['pts_per_s']:6.1f}   flagged {bad}", flush=True)
json.dump(out, open('bench_frames.json', 'w'), indent=1)
