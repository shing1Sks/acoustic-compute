"""E1: error vs number of terms per row (single readings), rows 8 ms apart. Inputs scaled by 1/sqrt(K) so sums stay in range."""
import json, urllib.request, numpy as np
def post(body): return json.loads(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8795/frame', data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'}), timeout=120).read())
rng = np.random.default_rng(11); res = {}
for K in (1, 2, 3, 4, 5, 6, 7, 8, 10):
    ys, es = [], []
    for _ in range(4):
        rows = []
        for _ in range(25):
            v = rng.uniform(-1, 1, K) / np.sqrt(K); w = rng.uniform(-1, 1, K); rows.append([x for p in zip(v, w) for x in p])
        try: o = post({'rows': rows})
        except Exception as e: print('K', K, 'failed:', e); continue
        if o['bad_periods']: continue
        ys += o['y']; es += o['exact']
    y, e = np.array(ys), np.array(es)
    rel = np.sqrt(np.mean((y - e) ** 2)) / np.sqrt(np.mean(e ** 2)); ab = np.median(np.abs(y - e))
    res[K] = dict(rows=len(y), rel_rms=float(rel), median_abs=float(ab), macs_per_s=K * 10 / 0.0937)
    print(f'K={K:2d}  rows {len(y):3d}  error rms/rms {100 * rel:5.1f}%  median |miss| {ab:.4f}   usable MAC/s {K * 10 / 0.0937:6.0f}', flush=True)
json.dump(res, open('terms.json', 'w'), indent=1)
