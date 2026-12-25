"""Inference on the plate: matrix-vector products y = W x computed by the metal (engine POST /blocks).

    from plate_infer import Plate
    plate = Plate()                     # the engine must be running (python engine/plate_engine.py)
    y = plate.matvec(W, x)              # any W (m x n), any x (n)

How it maps: W and x are scaled by powers of two into -1..1 (a shift, not a multiply). W is cut into tiles of R
rows by K columns; each tile is one block: the tile's K inputs go into the plate as signed clicks and the plate's
echoes give the R weighted sums, read R times 0.5 ms apart. The laptop adds each output's partial sums from the
tiles side by side and scales back. Every multiply, and the sums inside each tile, happen in the metal.
"""
import json, math, urllib.request
import numpy as np


class Plate:
    def __init__(self, url='http://127.0.0.1:8795', K=6, R=2, dt_ms=4.0, nclk=2, max_blocks=96):
        self.url, self.K, self.R, self.dt_ms, self.nclk, self.max_blocks = url, K, R, dt_ms, nclk, max_blocks
        self.stats = dict(macs=0, blocks=0, plate_ms=0.0, laptop_adds=0, requests=0, flagged=0)

    def _post(self, blocks):
        body = json.dumps(dict(blocks=blocks, dt_ms=self.dt_ms, delta_ms=0.5, nclk=self.nclk)).encode()
        req = urllib.request.Request(self.url + '/blocks', data=body, headers={'Content-Type': 'application/json'})
        return json.loads(urllib.request.urlopen(req, timeout=60).read())

    @staticmethod
    def _p2(a):
        """The power of two that brings max |a| into -1..1 (1 if already inside)."""
        m = float(np.max(np.abs(a))) if np.size(a) else 0.0
        return 2.0 ** max(0, math.ceil(math.log2(m))) if m > 0 else 1.0

    def matvec(self, W, x):
        W, x = np.asarray(W, float), np.asarray(x, float)
        m, n = W.shape; sw, sx = self._p2(W), self._p2(x); Wq, xq = W / sw, x / sx
        tiles = []                                                       # (first output row, rows used, block)
        for i0 in range(0, n, self.K):
            v = xq[i0:i0 + self.K]
            if not np.any(v): continue                                   # inputs all zero: this tile adds nothing
            for j0 in range(0, m, self.R):
                Wt = np.zeros((self.R, len(v))); rows = min(self.R, m - j0); Wt[:rows] = Wq[j0:j0 + rows, i0:i0 + len(v)]
                tiles.append((j0, rows, dict(v=v.tolist(), W=Wt.tolist())))
        y = np.zeros(m)
        for c in range(0, len(tiles), self.max_blocks):
            chunk = tiles[c:c + self.max_blocks]
            for attempt in range(3):
                o = self._post([t[2] for t in chunk]); self.stats['requests'] += 1
                if not o['bad']: break
                self.stats['flagged'] += 1                               # a sound-card dropout: run this chunk again
            ys = np.array(o['y']).reshape(len(chunk), self.R)
            for (j0, rows, b), yr in zip(chunk, ys): y[j0:j0 + rows] += yr[:rows]
            self.stats['plate_ms'] += o['period_ms']; self.stats['blocks'] += len(chunk)
            self.stats['macs'] += sum(rows * len(b['v']) for _, rows, b in chunk)
        cover = np.zeros(m)
        for j0, rows, _ in tiles: cover[j0:j0 + rows] += 1
        self.stats['laptop_adds'] += int(np.maximum(cover - 1, 0).sum())  # partial sums joined on the laptop
        return y * sw * sx
