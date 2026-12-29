"""Live view: an unmodified network from the ONNX Model Zoo (mnist-8.onnx, a small digit-reading CNN) running on the
DIY GPU. Every convolution and matrix multiply goes through the plate; the page shows each layer filling in.
    python engine/zoo_live.py        then open http://127.0.0.1:8854/zoo.html   (the plate engine must be running)"""
import json, os, sys, threading, time
import numpy as np
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE)
import plate_onnx as P
WEB = os.path.join(HERE, '..', 'web'); MODEL = os.path.join(HERE, '..', 'paper', 'experiments', 'zoo', 'mnist-8.onnx')
G = P.load(MODEL)
import onnxruntime as ort
SESS = ort.InferenceSession(MODEL)
from sklearn.datasets import load_digits
from PIL import Image
D = load_digits()
def to_mnist(img):                                   # scikit-learn's 8x8 digits redrawn at MNIST size (no dataset download)
    im = Image.fromarray((img / 16 * 255).astype(np.uint8)).resize((20, 20), Image.BILINEAR)
    a = np.zeros((28, 28), np.float32); a[4:24, 4:24] = np.asarray(im, np.float32); return a
S = dict(running=False, i=-1, label=None, input=None, maps1=None, maps2=None, out=None, answer=None, ort_answer=None, macs=0, t0=0, elapsed=0, done=False, stage='',
         scan1=0.0, scan2=0.0, params=int(sum(w.size for k, w in G['weights'].items() if 'shape' not in k)))
lock = threading.Lock()
def u8(a):
    a = np.asarray(a, float); lo, hi = a.min(), a.max(); return np.round(255 * (a - lo) / (hi - lo + 1e-9)).astype(int).tolist()
def run(i):
    x = to_mnist(D.images[i]); ref = SESS.run(None, {'Input3': x[None, None]})[0][0]
    with lock: S.update(running=True, i=i, label=int(D.target[i]), input=u8(x), maps1=None, maps2=None, out=None, answer=None,
                        ort_answer=int(ref.argmax()), macs=0, t0=time.time(), done=False, stage='layer 1', scan1=0.0, scan2=0.0)
    be = P.Backend('plate', K=8, R=1, dt_ms=3.0, nclk=2)              # the most accurate tiles for this network
    def progress(view, macs):
        v = np.asarray(view)
        with lock:
            S['macs'] = macs; S['elapsed'] = time.time() - S['t0']
            # how far the plate has got through this layer's pixels (they are computed in reading order)
            scan = lambda: (lambda idx: float((idx.max() + 1) / v[0, 0].size) if idx.size else 0.0)(np.nonzero(np.any(v[0] != 0, axis=0).ravel())[0])
            if v.ndim == 4 and v.shape[1] == 8: S['maps1'] = u8(np.maximum(v[0], 0)); S['stage'] = 'layer 1'; S['scan1'] = scan()
            elif v.ndim == 4 and v.shape[1] == 16: S['maps2'] = u8(np.maximum(v[0], 0)); S['stage'] = 'layer 2'; S['scan1'] = 1.0; S['scan2'] = scan()
            else: S['stage'] = 'output'
    be.on_progress = progress
    out, _ = P.run(G, {'Input3': x[None, None]}, backend=be); y = out['Plus214_Output_0'][0]
    with lock: S.update(out=np.round(y, 2).tolist(), answer=int(y.argmax()), macs=be.plate.stats['macs'], elapsed=time.time() - S['t0'], done=True, running=False, stage='done', scan1=1.0, scan2=1.0)

_PREV = {}
def preview(i, f):
    """For designing the page without the plate: the laptop's exact numbers, shown as if a run were f of the way done."""
    if i not in _PREV:
        maps = {}
        class Cap(P.Backend):
            def matmul(self, A, B, view=None):
                C = np.atleast_2d(A) @ B
                if view is not None: maps[view(C).shape[1]] = np.maximum(view(C)[0], 0)
                return C
        x = to_mnist(D.images[i]); out, _ = P.run(G, {'Input3': x[None, None]}, backend=Cap('exact')); y = out['Plus214_Output_0'][0]
        _PREV[i] = (x, maps, y)
    x, maps, y = _PREV[i]; T = 538832; macs = int(T * min(f, 1)); f1, f2 = min(1, f / .2), min(1, max(0, (f - .2) / .79))
    cut = lambda m, g: np.where(np.arange(m[0].size).reshape(m[0].shape) < g * m[0].size, m, 0)
    return dict(running=f < 1, i=i, label=int(D.target[i]), input=u8(x), maps1=u8(cut(maps[8], f1)) if f > 0 else None,
                maps2=u8(cut(maps[16], f2)) if f2 > 0 else None, out=np.round(y, 2).tolist() if f >= 1 else None,
                answer=int(y.argmax()) if f >= 1 else None, ort_answer=int(y.argmax()), macs=macs, elapsed=macs / 2400, done=f >= 1,
                stage='done' if f >= 1 else 'layer 2' if f > .2 else 'layer 1', scan1=f1, scan2=f2, params=S['params'], preview=True)

class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k): super().__init__(*a, directory=WEB, **k)
    def log_message(self, *a): pass
    def end_headers(self): self.send_header('Cache-Control', 'no-store'); super().end_headers()
    def _j(self, o):
        b = json.dumps(o).encode(); self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        if self.path.startswith('/state'):
            with lock:
                o = dict(S); o['elapsed'] = (time.time() - S['t0']) if S['running'] else S['elapsed']
            return self._j(o)
        if self.path.startswith('/preview'):
            q = dict(kv.split('=') for kv in self.path.split('?')[1].split('&')) if '?' in self.path else {}
            return self._j(preview(int(q.get('i', 4)), float(q.get('f', .5))))
        if self.path.startswith('/run'):
            i = int(self.path.split('i=')[1]) if 'i=' in self.path else (S['i'] + 1) % len(D.images)
            if not S['running']: threading.Thread(target=run, args=(i,), daemon=True).start()
            return self._j(dict(started=i))
        return super().do_GET()
if __name__ == '__main__':
    print('zoo live view on http://127.0.0.1:8854/zoo.html'); sys.stdout.flush()
    ThreadingHTTPServer(('127.0.0.1', 8854), H).serve_forever()
