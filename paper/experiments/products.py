"""Times-table products on the plate, scaled as the calculator does (power-of-two mantissas), with and without the pair table."""
import json, sys, urllib.request, numpy as np, math
def post(path, body, t=600): return json.loads(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8795' + path, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'}), timeout=t).read())
split = lambda v: (v / 2 ** max(0, math.ceil(math.log2(abs(v)) - 1e-12)), max(0, math.ceil(math.log2(abs(v)) - 1e-12)))
P = [(8, k) for k in range(1, 11)] + [(9, k) for k in range(1, 11)] + [(7, 8), (12, 12), (13, 10), (3.14, 2.71), (6.02, 2), (9, 9), (11, 7), (5, 5), (12.6, 13.6), (99, 99)]
def run(table, diverse):
    out = []
    for i in range(0, len(P), 15):
        ch = P[i:i + 15]; ms = [(split(a), split(b)) for a, b in ch]
        o = post('/mul', {'pairs': [[ma, mb] for (ma, _), (mb, _) in ms], 'repeat': 12, 'table': table, 'diverse': diverse})
        for (a, b), ((ma, ea), (mb, eb)), y in zip(ch, ms, o['y']): out.append((a, b, y * 2 ** (ea + eb)))
    e = np.array([abs(v - a * b) / (a * b) * 100 for a, b, v in out])
    return out, e
if __name__ == '__main__':
    res = {}
    for name, t, d in (('no table', False, False), ('table', True, False), ('table + diverse', True, True)):
        out, e = run(t, d); res[name] = dict(median=float(np.median(e)), mean=float(e.mean()), p90=float(np.percentile(e, 90)), worst=float(e.max()), products=[[a, b, v] for a, b, v in out])
        nine = [v for a, b, v in out if (a, b) == (9, 9)]
        print(f'{name:16s} median {np.median(e):.2f}%  mean {e.mean():.2f}%  p90 {np.percentile(e, 90):.2f}%  worst {e.max():.1f}%   9x9 -> {nine[0]:.2f}', flush=True)
    json.dump(res, open(sys.argv[1] if len(sys.argv) > 1 else 'products.json', 'w'), indent=1)
