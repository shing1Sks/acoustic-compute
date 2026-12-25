"""How far it can go: R x K matrix-vector blocks, dt apart, nclk clicks per weight. Per config: per-number miss (measured vs
exact), the design miss (what the chosen clicks give on the twin), and sustained multiply-adds per second of plate time."""
import json, sys, time, urllib.request, numpy as np, itertools, os
def post(body): return json.loads(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8795/blocks', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'}), timeout=120).read())
out_f = 'ladder.json'; res = json.load(open(out_f)) if os.path.exists(out_f) else {}
grid = [tuple(map(float, g.split(','))) for g in sys.argv[1:]]
rng = np.random.default_rng(5)
for K, R, dt, nclk in grid:
    K, R, nclk = int(K), int(R), int(nclk); key = f'K{K} R{R} dt{dt} c{nclk}'
    if key in res: continue
    miss, dmiss, macs, ms, bad = [], [], 0, 0.0, 0
    for _ in range(4):
        blocks = [dict(v=(rng.uniform(-1, 1, K) / np.sqrt(K)).tolist(), W=rng.uniform(-1, 1, (R, K)).tolist()) for _ in range(16)]
        try: o = post(dict(blocks=blocks, dt_ms=dt, delta_ms=0.5, nclk=nclk))
        except Exception as e: print(key, 'failed', e); break
        if o['bad']: bad += 1; continue
        y, e, q = map(np.array, (o['y'], o['exact'], o['quant'])); miss += list(abs(y - e)); dmiss += list(abs(q - e)); macs += R * K * 16; ms += o['period_ms']
    if miss:
        res[key] = dict(K=K, R=R, dt=dt, nclk=nclk, miss=float(np.median(miss)), miss90=float(np.percentile(miss, 90)), design=float(np.median(dmiss)), macs_s=macs / (ms / 1000), bad=bad)
        r = res[key]; print(f"{key:20s} miss {r['miss']:.3f} (90% {r['miss90']:.3f})  design {r['design']:.3f}   {r['macs_s']:7.0f} MAC/s  flagged {bad}", flush=True)
    json.dump(res, open(out_f, 'w'), indent=1)
