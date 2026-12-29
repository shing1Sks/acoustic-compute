"""An unmodified third-party model, mnist-8.onnx from the ONNX Model Zoo, run with every convolution and matrix
multiply on the plate. Inputs: scikit-learn's handwritten digits redrawn at MNIST size (no dataset download).
    python zoo_mnist.py START COUNT"""
import sys, time, json, os, numpy as np, onnxruntime as ort
sys.path.insert(0, '../../engine'); import plate_onnx as P
from sklearn.datasets import load_digits
from PIL import Image
g = P.load('zoo/mnist-8.onnx'); sess = ort.InferenceSession('zoo/mnist-8.onnx'); d = load_digits()
def to_mnist(img):
    im = Image.fromarray((img / 16 * 255).astype(np.uint8)).resize((20, 20), Image.BILINEAR)
    a = np.zeros((28, 28), np.float32); a[4:24, 4:24] = np.asarray(im, np.float32); return a[None, None]
start, count = int(sys.argv[1]), int(sys.argv[2]); out_f = 'zoo_mnist_v3.json'      # 8x1 tiles, per-tile scaling, exclusive output
res = json.load(open(out_f)) if os.path.exists(out_f) else []
for i in range(start, start + count):
    x = to_mnist(d.images[i]); ref = sess.run(None, {'Input3': x})[0][0]
    t0 = time.time(); out, be = P.run(g, {'Input3': x}, backend='plate', K=8, R=1, dt_ms=3.0, nclk=2); y = out['Plus214_Output_0'][0]; st = be.plate.stats
    r = dict(i=i, digit=int(d.target[i]), ort=int(ref.argmax()), plate=int(y.argmax()), ort_logits=np.round(ref, 2).tolist(), plate_logits=np.round(y, 2).tolist(),
             plate_macs=st['macs'], model_macs=be.macs, plate_s=st['plate_ms'] / 1000, wall_s=time.time() - t0, flagged=st['flagged'])
    res.append(r); json.dump(res, open(out_f, 'w'), indent=1)
    print(f"#{i}: digit {r['digit']}  onnxruntime {r['ort']}  plate {r['plate']}   {r['plate_macs']:,} multiply-adds on the plate, {r['plate_s']:.0f} s of clicks, wall {r['wall_s']:.0f} s", flush=True)
