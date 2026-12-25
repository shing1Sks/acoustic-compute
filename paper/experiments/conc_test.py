import json, sys, threading, urllib.request, numpy as np, time
E = 'http://127.0.0.1:8795/frame'; mode = sys.argv[1]; N = int(sys.argv[2])
def post(body): return json.loads(urllib.request.urlopen(urllib.request.Request(E, data=json.dumps(body).encode(), headers={'Content-Type': 'application/json'}), timeout=120).read())
res = []; lock = threading.Lock()
def worker(seed):
    rng = np.random.default_rng(seed)
    for _ in range(6):
        th = rng.uniform(0, 6.28); c, s = np.cos(th), np.sin(th); V = rng.uniform(-1, 1, (14, 2))
        body = {'rows': [r for vx, vz in V for r in ([vx, c, vz, -s], [vx, s, vz, c])]}
        if mode == 'fast': body['slots'] = {'points': V.tolist(), 'c': c, 's': s, 'dt_ms': 5, 'delta_ms': 0.5, 'nclk': 3}
        o = post(body); y, e = np.array(o['y']), np.array(o['exact'])
        with lock: res.append((np.linalg.norm(y - e) / np.linalg.norm(e), o['sync'][0], bool(o['bad_periods'])))
t0 = time.time(); ts = [threading.Thread(target=worker, args=(k,)) for k in range(N)]; [t.start() for t in ts]; [t.join() for t in ts]
E_ = [r[0] for r in res]; print(mode, 'in flight', N, 'frames', len(res), 'median err %.1f%%' % (100 * np.median(E_)), 'flagged', sum(r[2] for r in res), 'syncs', [r[1][0] for r in res][:12], 'wall %.1fs' % (time.time() - t0))
