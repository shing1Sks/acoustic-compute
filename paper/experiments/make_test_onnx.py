"""Write the digits network as a standard ONNX file (Gemm -> Tanh -> Gemm -> Softmax), to test plate_onnx.py."""
import numpy as np, struct
def vint(x):
    out = b''
    while True:
        b = x & 0x7F; x >>= 7
        if x: out += bytes([b | 0x80])
        else: return out + bytes([b])
key = lambda f, w: vint((f << 3) | w)
ln = lambda f, b: key(f, 2) + vint(len(b)) + b
vi = lambda f, x: key(f, 0) + vint(x)
s = lambda f, t: ln(f, t.encode())
def tensor(name, a):
    a = np.asarray(a, np.float32); return b''.join(vi(1, d) for d in a.shape) + vi(2, 1) + s(8, name) + ln(9, a.tobytes())
def valueinfo(name, dims):
    shape = b''.join(ln(1, (s(2, d) if isinstance(d, str) else vi(1, d))) for d in dims)
    return s(1, name) + ln(2, ln(1, vi(1, 1) + ln(2, shape)))
def node(op, inp, out, **attrs):
    b = b''.join(s(1, i) for i in inp) + b''.join(s(2, o) for o in out) + s(4, op)
    for k, v in attrs.items(): b += ln(5, s(1, k) + vi(3, v) + vi(20, 2))
    return b
m = np.load('digits_model_n0.08.npz')
nodes = [node('Gemm', ['x', 'W1', 'b1'], ['z1'], transB=1), node('Tanh', ['z1'], ['h']), node('Gemm', ['h', 'W2', 'b2'], ['z2'], transB=1), node('Softmax', ['z2'], ['p'], axis=1)]
graph = b''.join(ln(1, n) for n in nodes) + s(2, 'digits') + b''.join(ln(5, tensor(k, m[k])) for k in ('W1', 'b1', 'W2', 'b2'))
graph += ln(11, valueinfo('x', ['N', 64])) + ln(12, valueinfo('p', ['N', 10]))
model = vi(1, 8) + s(2, 'plate-test') + ln(7, graph) + ln(8, s(1, '') + vi(2, 13))
open('digits.onnx', 'wb').write(model); print('wrote digits.onnx', len(model), 'bytes')
