"""Record the multiply page's recorded run (web/replay/mul_replay.json): every scaled product the times tables use, plus a few
calculator examples, each live on the plate with 12 readings averaged and the ear's trace."""
import json, math, os, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '..', 'web', 'replay')
post = lambda p, b: json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8795' + p, data=json.dumps(b).encode(), method='POST'), timeout=60))
def split(v):
    if v == 0: return 0.0
    e = max(0, math.ceil(math.log2(abs(v)) - 1e-12)); return v / 2 ** e
pairs = sorted({(round(split(T), 6), round(split(n), 6)) for T in [8, 9, 7, 6, 12, 13] for n in range(1, 11)} |
               {(round(split(a), 6), round(split(b), 6)) for a, b in [(37.5, -12.25), (3.14, 2.71), (-0.5, 0.25), (100, 0.01), (6.02, 2.0)]})
rounds = []
for a, b in pairs:
    o = post('/mul', dict(pairs=[[a, b]], repeat=12)); o['pairs'] = [[a, b]]; rounds.append(o)
json.dump(dict(range=post('/range', {}), rounds=rounds), open(os.path.join(OUT, 'mul_replay.json'), 'w'))
print('mul_replay.json:', len(rounds), 'products')
