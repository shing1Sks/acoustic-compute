"""Run an ONNX model with its matrix multiplies on the plate.

    python engine/plate_onnx.py model.onnx [input.npy]       # or, from Python:
    from plate_onnx import load, run
    g = load('model.onnx'); outputs = run(g, {'input': x}, backend='plate')   # backend='exact' runs on the laptop

ONNX is the common exchange format for neural networks (PyTorch, Keras, scikit-learn and most tools can export it).
This file reads the model itself (ONNX files are protobuf; no extra package is needed) and runs it with numpy, except
that every Gemm, MatMul and Conv goes through the plate (plate_infer.Plate.matvec). Elementwise steps (add, relu,
tanh, softmax, pooling, reshapes) stay on the laptop: the plate only does multiply-adds.
"""
import struct, sys
import numpy as np

# ---------------- a minimal protobuf reader (wire format), enough for ONNX ModelProto
def _varint(b, i):
    r = s = 0
    while True:
        c = b[i]; i += 1; r |= (c & 0x7F) << s; s += 7
        if c < 0x80: return r, i
def _fields(b):
    i, out = 0, []
    while i < len(b):
        key, i = _varint(b, i); f, w = key >> 3, key & 7
        if w == 0: v, i = _varint(b, i)
        elif w == 1: v = b[i:i + 8]; i += 8
        elif w == 2: n, i = _varint(b, i); v = b[i:i + n]; i += n
        elif w == 5: v = b[i:i + 4]; i += 4
        else: raise ValueError('unsupported protobuf wire type %d' % w)
        out.append((f, w, v))
    return out
def _packed_varints(v):
    out, i = [], 0
    while i < len(v): x, i = _varint(v, i); out.append(x)
    return out
def _s64(x): return x - (1 << 64) if x >= 1 << 63 else x

DT = {1: np.float32, 2: np.uint8, 3: np.int8, 6: np.int32, 7: np.int64, 9: np.bool_, 10: np.float16, 11: np.float64}
def _tensor(b):
    dims, dt, raw, name, fl, i64, i32, dbl = [], 1, None, '', [], [], [], []
    for f, w, v in _fields(b):
        if f == 1: dims += _packed_varints(v) if w == 2 else [v]
        elif f == 2: dt = v
        elif f == 4: fl += list(struct.unpack('<%df' % (len(v) // 4), v)) if w == 2 else [struct.unpack('<f', v)[0]]
        elif f == 5: i32 += [_s64(x) for x in (_packed_varints(v) if w == 2 else [v])]
        elif f == 7: i64 += [_s64(x) for x in (_packed_varints(v) if w == 2 else [v])]
        elif f == 8: name = v.decode()
        elif f == 9: raw = v
        elif f == 10: dbl += list(struct.unpack('<%dd' % (len(v) // 8), v)) if w == 2 else [struct.unpack('<d', v)[0]]
    dims = [_s64(d) for d in dims]
    if raw is not None: a = np.frombuffer(raw, dtype=DT[dt]).copy()
    else: a = np.array(fl or i64 or i32 or dbl, dtype=DT[dt])
    return name, a.reshape(dims) if dims else a.reshape(())
def _attr(b):
    name, val, typ = '', None, 0; fl, ints, strs = [], [], []
    for f, w, v in _fields(b):
        if f == 1: name = v.decode()
        elif f == 2: val = struct.unpack('<f', v)[0]
        elif f == 3: val = _s64(v)
        elif f == 4: val = v.decode(errors='replace')
        elif f == 5: val = _tensor(v)[1]
        elif f == 7: fl += list(struct.unpack('<%df' % (len(v) // 4), v)) if w == 2 else [struct.unpack('<f', v)[0]]
        elif f == 8: ints += [_s64(x) for x in (_packed_varints(v) if w == 2 else [v])]
        elif f == 20: typ = v
    if typ == 6 or (val is None and fl): val = fl
    if typ == 7 or (val is None and ints): val = ints
    return name, val
def load(path):
    """The model's graph: nodes (op, inputs, outputs, attributes), weights, input and output names."""
    model = _fields(open(path, 'rb').read()); graph = next(v for f, w, v in model if f == 7)
    nodes, weights, inputs, outputs = [], {}, [], []
    for f, w, v in _fields(graph):
        if f == 1:
            n = dict(inp=[], out=[], op='', attr={})
            for ff, ww, vv in _fields(v):
                if ff == 1: n['inp'].append(vv.decode())
                elif ff == 2: n['out'].append(vv.decode())
                elif ff == 4: n['op'] = vv.decode()
                elif ff == 5: k, a = _attr(vv); n['attr'][k] = a
            nodes.append(n)
        elif f == 5: k, a = _tensor(v); weights[k] = a
        elif f in (11, 12):
            nm = next(vv.decode() for ff, ww, vv in _fields(v) if ff == 1)
            (inputs if f == 11 else outputs).append(nm)
    return dict(nodes=nodes, weights=weights, inputs=[i for i in inputs if i not in weights], outputs=outputs)

# ---------------- running it
class Backend:
    """Where the multiply-adds happen: 'exact' (numpy) or 'plate' (the metal, via plate_infer)."""
    def __init__(self, kind='plate', **kw):
        self.kind, self.macs = kind, 0
        if kind == 'plate':
            sys.path.insert(0, __file__.rsplit('\\', 1)[0].rsplit('/', 1)[0]); from plate_infer import Plate; self.plate = Plate(**kw)
    on_progress = None                                                 # optional: called with (layer view of the partial result, multiply-adds so far)
    def matmul(self, A, B, view=None):                                 # A (rows x n) @ B (n x m), through the plate
        A, B = np.atleast_2d(np.asarray(A, float)), np.asarray(B, float); self.macs += A.shape[0] * B.shape[0] * B.shape[1]
        if self.kind == 'exact': return A @ B
        cb = (lambda C, macs: self.on_progress(view(C) if view else C, macs)) if self.on_progress else None
        return self.plate.matmul(A, B, progress=cb)                    # all rows at once, batched

def _conv(x, W, b, strides, pads, dil, group, be):
    N, C, H, Wd = x.shape; M, Cg, kh, kw = W.shape; sh, sw = strides; ph0, pw0, ph1, pw1 = pads; dh, dw = dil
    xp = np.pad(x, ((0, 0), (0, 0), (ph0, ph1), (pw0, pw1)))
    Ho = (H + ph0 + ph1 - dh * (kh - 1) - 1) // sh + 1; Wo = (Wd + pw0 + pw1 - dw * (kw - 1) - 1) // sw + 1
    out = np.zeros((N, M, Ho, Wo)); mg = M // group
    for g in range(group):
        cols = np.stack([xp[:, g * Cg:(g + 1) * Cg, i * dh:i * dh + sh * Ho:sh, j * dw:j * dw + sw * Wo:sw] for i in range(kh) for j in range(kw)], 2)
        cols = cols.reshape(N, Cg * kh * kw, Ho * Wo).transpose(0, 2, 1).reshape(-1, Cg * kh * kw)    # im2col
        Wg = W[g * mg:(g + 1) * mg].reshape(mg, -1)
        shape = lambda C: C.reshape(N, Ho * Wo, mg).transpose(0, 2, 1).reshape(N, mg, Ho, Wo)
        y = shape(be.matmul(cols, Wg.T, view=shape))
        out[:, g * mg:(g + 1) * mg] = y
    return out + (b.reshape(1, -1, 1, 1) if b is not None else 0)
def _pool(x, k, s, pads, op):
    xp = np.pad(x, ((0, 0), (0, 0), (pads[0], pads[2]), (pads[1], pads[3])), constant_values=-np.inf if op == 'max' else 0)
    N, C, H, W = xp.shape; Ho = (H - k[0]) // s[0] + 1; Wo = (W - k[1]) // s[1] + 1
    win = np.stack([xp[:, :, i:i + s[0] * Ho:s[0], j:j + s[1] * Wo:s[1]] for i in range(k[0]) for j in range(k[1])], 0)
    return win.max(0) if op == 'max' else win.mean(0)

def _pads(a, hw, k, st, dil):
    """Explicit pads [top, left, bottom, right], including ONNX's auto_pad SAME_UPPER / SAME_LOWER."""
    ap = a.get('auto_pad', 'NOTSET')
    if ap in ('SAME_UPPER', 'SAME_LOWER'):
        pads = []
        for n, kk, ss, dd in zip(hw, k, st, dil):
            out = -(-n // ss); tot = max(0, (out - 1) * ss + (kk - 1) * dd + 1 - n); pads.append((tot // 2, tot - tot // 2) if ap == 'SAME_UPPER' else (tot - tot // 2, tot // 2))
        return [pads[0][0], pads[1][0], pads[0][1], pads[1][1]]
    return a.get('pads', [0, 0, 0, 0])
def run(g, feeds, backend='plate', **kw):
    be = backend if isinstance(backend, Backend) else Backend(backend, **kw)
    env = dict(g['weights']); env.update({k: np.asarray(v) for k, v in feeds.items()})
    for n in g['nodes']:
        op, a, I = n['op'], n['attr'], [env[i] if i else None for i in n['inp']]
        if op == 'Gemm':
            A = I[0].T if a.get('transA', 0) else I[0]; B = I[1].T if a.get('transB', 0) else I[1]
            y = a.get('alpha', 1.0) * be.matmul(A, B)
            if len(I) > 2 and I[2] is not None: y = y + a.get('beta', 1.0) * I[2]
        elif op == 'MatMul':
            A, B = I
            y = be.matmul(A.reshape(-1, A.shape[-1]), B).reshape(*A.shape[:-1], B.shape[-1]) if B.ndim == 2 else np.matmul(A, B)
        elif op == 'Conv':
            k = I[1].shape[2:]; p = _pads(a, I[0].shape[2:], k, a.get('strides', [1, 1]), a.get('dilations', [1, 1])); y = _conv(I[0], I[1], I[2] if len(I) > 2 else None, a.get('strides', [1, 1]), p, a.get('dilations', [1, 1]), a.get('group', 1), be)
        elif op == 'Add': y = I[0] + I[1]
        elif op == 'Sub': y = I[0] - I[1]
        elif op == 'Mul': y = I[0] * I[1]
        elif op == 'Div': y = I[0] / I[1]
        elif op == 'Relu': y = np.maximum(I[0], 0)
        elif op == 'LeakyRelu': y = np.where(I[0] > 0, I[0], a.get('alpha', 0.01) * I[0])
        elif op == 'Tanh': y = np.tanh(I[0])
        elif op == 'Sigmoid': y = 1 / (1 + np.exp(-I[0]))
        elif op == 'Softmax':
            ax = a.get('axis', -1); e = np.exp(I[0] - I[0].max(ax, keepdims=True)); y = e / e.sum(ax, keepdims=True)
        elif op == 'Clip':
            lo = I[1] if len(I) > 1 and I[1] is not None else a.get('min', -np.inf); hi = I[2] if len(I) > 2 and I[2] is not None else a.get('max', np.inf); y = np.clip(I[0], lo, hi)
        elif op == 'Flatten': ax = a.get('axis', 1); y = I[0].reshape(int(np.prod(I[0].shape[:ax])), -1)
        elif op == 'Reshape':
            sh = [int(s) for s in I[1]]; sh = [I[0].shape[k] if s == 0 else s for k, s in enumerate(sh)]; y = I[0].reshape(sh)
        elif op == 'Transpose': y = np.transpose(I[0], a.get('perm'))
        elif op in ('Identity', 'Dropout'): y = I[0]
        elif op == 'Constant': y = a.get('value')
        elif op in ('MaxPool', 'AveragePool'):
            k = a['kernel_shape']; st = a.get('strides', k); y = _pool(I[0], k, st, _pads(a, I[0].shape[2:], k, st, [1, 1]), 'max' if op == 'MaxPool' else 'avg')
        elif op == 'GlobalAveragePool': y = I[0].mean((2, 3), keepdims=True)
        elif op == 'BatchNormalization':
            sc, bi, mu, var = I[1:5]; e = a.get('epsilon', 1e-5); r = (1,) + (-1,) + (1,) * (I[0].ndim - 2)
            y = (I[0] - mu.reshape(r)) / np.sqrt(var.reshape(r) + e) * sc.reshape(r) + bi.reshape(r)
        elif op == 'Concat': y = np.concatenate(I, a.get('axis', 0))
        elif op == 'Squeeze': y = np.squeeze(I[0], tuple(a['axes']) if 'axes' in a else (tuple(int(x) for x in I[1]) if len(I) > 1 else None))
        elif op == 'Unsqueeze':
            axes = a['axes'] if 'axes' in a else [int(x) for x in I[1]]; y = I[0]
            for ax in sorted(axes): y = np.expand_dims(y, ax)
        elif op == 'Shape': y = np.array(I[0].shape, np.int64)
        elif op == 'Gather': y = np.take(I[0], I[1].astype(int), axis=a.get('axis', 0))
        elif op == 'Cast': y = I[0]
        elif op == 'ArgMax': y = np.argmax(I[0], axis=a.get('axis', 0)); y = np.expand_dims(y, a.get('axis', 0)) if a.get('keepdims', 1) else y
        else: raise NotImplementedError(f'ONNX op {op} is not supported yet')
        for o, v in zip(n['out'], y if isinstance(y, tuple) else (y,)): env[o] = v
    return {o: env[o] for o in g['outputs']}, be

if __name__ == '__main__':
    g = load(sys.argv[1]); print('ops:', sorted({n['op'] for n in g['nodes']}), 'inputs:', g['inputs'], 'outputs:', g['outputs'])
    if len(sys.argv) > 2:
        x = np.load(sys.argv[2]); out, be = run(g, {g['inputs'][0]: x})
        for k, v in out.items(): print(k, np.round(v, 4))
        print('multiply-adds on the plate:', be.macs)
