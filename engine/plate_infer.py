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
            for attempt in range(6):
                if attempt == 3: urllib.request.urlopen(self.url + '/recalibrate', timeout=30).read()
                o = self._post([t[2] for t in chunk]); self.stats['requests'] += 1
                if not o['bad']: break
                self.stats['flagged'] += 1                               # a sound-card dropout: run this chunk again
            else: raise RuntimeError('the plate kept flagging this chunk (lost timing); not using its numbers')
            ys = np.array(o['y']).reshape(len(chunk), self.R)
            for (j0, rows, b), yr in zip(chunk, ys): y[j0:j0 + rows] += yr[:rows]
            self.stats['plate_ms'] += o['period_ms']; self.stats['blocks'] += len(chunk)
            self.stats['macs'] += sum(rows * len(b['v']) for _, rows, b in chunk)
        cover = np.zeros(m)
        for j0, rows, _ in tiles: cover[j0:j0 + rows] += 1
        self.stats['laptop_adds'] += int(np.maximum(cover - 1, 0).sum())  # partial sums joined on the laptop
        return y * sw * sx

    def matmul(self, A, B, chunk=300, workers=4, progress=None):
        """C = A @ B for many rows at once: every row's tiles go out in large chunks, several requests in flight, so
        the audio latency is paid a few times per layer instead of once per row. Rows scale by their own power of two."""
        from concurrent.futures import ThreadPoolExecutor
        A, B = np.atleast_2d(np.asarray(A, float)), np.asarray(B, float); W = B.T; m, n = W.shape
        # every tile gets its own powers of two for its inputs and its weights, so each one fills the plate's range;
        # its partial sum is shifted back by the same powers (a shift, not a multiply)
        tiles = []                                                       # (row, first output, rows used, block, scale)
        for r, a in enumerate(A):
            for i0 in range(0, n, self.K):
                v = a[i0:i0 + self.K]
                if not np.any(v): continue                               # an all-zero patch adds nothing: skipped
                sv = self._p2(v)
                for j0 in range(0, m, self.R):
                    rows = min(self.R, m - j0); Wt = np.zeros((self.R, len(v))); Wt[:rows] = W[j0:j0 + rows, i0:i0 + len(v)]
                    if not np.any(Wt): continue
                    st = self._p2(Wt)
                    tiles.append((r, j0, rows, dict(v=(v / sv).tolist(), W=(Wt / st).tolist()), sv * st))
        C = np.zeros((len(A), m))
        def go(ch):
            for attempt in range(6):
                if attempt == 3:                                         # still flagged: ask for a fresh calibration, once
                    urllib.request.urlopen(self.url + '/recalibrate', timeout=30).read(); self.stats['recalibrations'] = self.stats.get('recalibrations', 0) + 1
                o = self._post([t[3] for t in ch])
                if not o['bad']: return ch, o, attempt
            raise RuntimeError('the plate kept flagging this chunk (lost timing); not using its numbers')
        chunks = [tiles[c:c + chunk] for c in range(0, len(tiles), chunk)]
        with ThreadPoolExecutor(workers) as ex:
            for ch, o, att in ex.map(go, chunks):
                ys = np.array(o['y']).reshape(len(ch), self.R)
                for (r, j0, rows, b, sc), yr in zip(ch, ys): C[r, j0:j0 + rows] += yr[:rows] * sc
                self.stats['plate_ms'] += o['period_ms']; self.stats['blocks'] += len(ch); self.stats['requests'] += 1 + att; self.stats['flagged'] += att
                self.stats['macs'] += sum(rows * len(b['v']) for _, _, rows, b, _ in ch)
                if progress: progress(C.copy(), self.stats['macs'])        # partial result so far (for live views)
        cover = np.zeros((len(A), m))
        for r, j0, rows, _, _ in tiles: cover[r, j0:j0 + rows] += 1
        self.stats['laptop_adds'] += int(np.maximum(cover - 1, 0).sum())
        return C
