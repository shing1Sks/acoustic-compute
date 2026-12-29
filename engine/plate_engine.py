"""Plate engine: runs the plate computer and serves what it computes to the pages in web/.

  python engine/plate_engine.py     -> serves http://127.0.0.1:8795  (GET /events = SSE stream, POST /cmd = JSON command,
                                       POST /mul, /range, /frame; GET /health)

One process owns the laptop audio (left channel -> speaker disc, right channel -> b rail, raw mic pin <- ear disc) and the
Pico (the 24 knob switches). Commands run one at a time on a worker thread; every result is broadcast to all open pages
and saved under engine/runs/. Numbers are measured; the twin's predictions are labelled as predictions.

Calibration happens once (twin, ear latency, one gain from 30 known sums); after that only small timing drift is followed.

Commands ({"op": ...}):
  twin                      impulse response (the echo weights); becomes the reference for predictions
  matvec   x=[16 numbers]   16 signed clicks 2 ms apart; measured y vs y predicted from the twin
  knobs    discs=[...]      close those plain knobs; echo change vs the open twin
  axb      fa, fb, aa, ab   a (left) and b (right) tones; spectrum around a with b on and b off
  reach    n                random plain-knob patterns, each projected onto the plate's main steering directions
  monitor                   ear health (ringing level)
  say      words=[1, 2, ..] the plate says digits: code -> metal -> ear (pass 1), per-number step, -> metal -> air (pass 2)

POST /frame {"rows": [[v1, w1, v2, w2, ...], ...]}  ->  {"y": [...], "exact": [...]}
  The metal computes each row's sum v1*w1 + v2*w2 + ...: every v is a click whose loudness is v, every w is chosen as *when*
  that click lands in the plate's echo (two echo taps whose sum is w), and the ear reads the sum at one instant. About 10 rows
  fit in one 94 ms click period; a sync click opens each period. "exact" is the laptop's own sum, returned only for checking.

POST /frame {"slots": {"points": [[vx, vz], ...], "c": cos, "s": sin, "dt_ms": 4, "delta_ms": 0.5, "nclk": 3}}  ->  same reply
  Faster frames: one click train per point read at two instants (x_cam at T, z_cam at T + delta), slots dt apart.

POST /mul {"pairs": [[a, b], ...], "repeat": n}  ->  a x b for each pair (a, b scaled into -1..1), n readings averaged with
  the ++--++-- sign pattern so the leak from the previous reading cancels.
POST /range {}  ->  every weight the echo taps can make (min, max, gaps).
"""
import collections, json, os, queue, threading, time, traceback
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
import numpy as np, sounddevice as sd
from pico import open_port, run
from devs import OUT, IN

HERE = os.path.dirname(os.path.abspath(__file__)); RUNS = os.path.join(HERE, 'runs'); os.makedirs(RUNS, exist_ok=True)
PORT = 8795
SR = 48000; P = int(SR * 0.0937)                        # click period: not a multiple of 20 ms, so mains hum averages out
CLICK = 0.8; T0 = 48                                   # t = 0 (the instant spike) sits at sample 48 after alignment

# ---- the build: switch -> GPIO -> disc (netlist GP_TABLE) and today's roles
SW = [[1,3,8],[2,1,6],[3,0,15],[4,2,22],[5,27,12],[6,5,20],[7,4,4],[8,6,11],[9,22,21],[10,8,7],[11,7,19],[12,9,13],[13,11,23],[14,10,2],[15,21,1],[16,20,10],[17,13,16],[18,12,18],[19,19,9],[20,18,17],[21,15,24],[22,14,5],[23,17,3],[24,16,14]]
GP_OF = {d: g for _, g, d in SW}
SPEAKER, EAR = 1, 14
B_DISCS = [3, 10, 17, 24, 6, 22, 12]
PLAIN = [d for _, _, d in sorted(SW, key=lambda r: r[2]) if d not in B_DISCS and d not in (SPEAKER, EAR)]
ALLMASK = sum(1 << g for _, g, _ in SW)
ROLES = {d: ('speaker' if d == SPEAKER else 'ear' if d == EAR else 'b' if d in B_DISCS else 'knob') for d in range(1, 25)}

# ---------------- event fan-out (SSE)
clients = []; clients_lock = threading.Lock(); last = {}
def emit(kind, **data):
    ev = dict(type=kind, ts=time.time(), **data); last[kind] = ev
    msg = ('data: ' + json.dumps(ev, default=float) + '\n\n').encode()
    with clients_lock:
        for q in list(clients): q.put(msg)
def save(name, summary, **arrays):
    stamp = time.strftime('%Y%m%d-%H%M%S'); base = os.path.join(RUNS, f'{stamp}_{name}')
    json.dump(summary, open(base + '.json', 'w'), default=float)
    if arrays: np.savez(base + '.npz', **arrays)
    return os.path.basename(base)

# ---------------- audio session
gen = dict(mode='idle', amps=None, fa=3000.0, fb=200.0, aa=0.0, ab=0.0)
oc = [0]
def ocb(o, fr, ti, st):
    n = oc[0] + np.arange(fr); oc[0] += fr; o[:] = 0
    if gen['mode'] == 'clicks':
        ph = n % P
        if gen['amps'] is None: o[ph < 4, 0] = CLICK
        else:
            for k, a in enumerate(gen['amps']):
                j = int(round(k * 2e-3 * SR)); m = (ph >= j) & (ph < j + 4); o[m, 0] = CLICK * a
    elif gen['mode'] == 'buffer':                                      # one prepared signal at an exact start sample (the voice)
        st, b = gen['buf']; rel = n - st; m = (rel >= 0) & (rel < len(b)); o[m, 0] = b[rel[m]]
    elif gen['mode'] == 'sched':
        for st, buf in list(gen.get('frames', [])):                       # each frame's clicks were rendered once, when queued
            rel = n - st
            if rel[-1] < 0 or rel[0] >= len(buf): continue
            m = (rel >= 0) & (rel < len(buf)); o[m, 0] = buf[rel[m]]
    elif gen['mode'] == 'tones':
        t = n / SR
        if gen['aa']: o[:, 0] = gen['aa'] * np.sin(2 * np.pi * gen['fa'] * t)
        if gen['ab']: o[:, 1] = gen['ab'] * np.sin(2 * np.pi * gen['fb'] * t)
ib = []; ic = [0]; rec = [False]
tape = collections.deque(maxlen=600)                  # the last few seconds of ear input, with absolute sample indices
def icb(d, fr, ti, st):
    x = d[:, 0].copy()
    if rec[0]: ib.append((ic[0], x))
    tape.append((ic[0], x)); ic[0] += fr
room = dict(on=False, buf=[], stream=None)                              # the webcam mic by the plate (USB, own clock), optional
def rcb(d, fr, ti, st):
    if room['on']: room['buf'].append(d[:, 0].copy())
def grab(a, b, timeout=3.0):
    t0, last = time.time(), ic[0]                                         # a stall is the input not advancing, not a long queue
    while ic[0] < b:
        if ic[0] != last: t0, last = time.time(), ic[0]
        elif time.time() - t0 > timeout: raise RuntimeError('ear input stalled')
        time.sleep(0.005)
    out = np.zeros(b - a, np.float32)
    for c0, x in list(tape):
        lo, hi = max(a, c0), min(b, c0 + len(x))
        if lo < hi: out[lo - a:hi - a] = x[lo - c0:hi - c0]
    return out
def raw(sec): ib.clear(); rec[0] = True; time.sleep(sec); rec[0] = False; return list(ib)
K0 = [None]
def fold(sec):
    acc = np.zeros(P); n = np.zeros(P)
    for c0, x in raw(sec): idx = (c0 + np.arange(len(x))) % P; np.add.at(acc, idx, x); np.add.at(n, idx, 1)
    y = acc / np.maximum(n, 1)
    if K0[0] is None: K0[0] = int(np.argmax(np.abs(y)))
    return np.roll(y, -K0[0] + T0)
t_ms = (np.arange(P) - T0) / SR * 1000
W = lambda a, b: (t_ms >= a) & (t_ms < b)
rms = lambda y, m: float(np.sqrt(np.mean(y[m] ** 2)))
def spectrum(sec):
    x = np.concatenate([x for _, x in raw(sec)]); x = x - x.mean(); w = np.hanning(len(x))
    X = np.abs(np.fft.rfft(x * w)) / (w.sum() / 2); f = np.fft.rfftfreq(len(x), 1 / SR); return f, X

# ---------------- Pico
pico = None; knob_state = set()
def set_knobs(discs):
    global knob_state
    mask = sum(1 << GP_OF[d] for d in discs)
    run(pico, 'machine.mem32[0xd0000018]=%d; machine.mem32[0xd0000014]=%d' % (ALLMASK, mask))
    knob_state = set(discs); emit('knobs', closed=sorted(knob_state))

# ---------------- state shared between ops
twin_ref = {}
basis = {}
def load_basis():
    """Main steering directions from the 21 Dec capability run (48 random patterns): the axes of the reach view."""
    p = os.path.join(HERE, 'data', 'cap.npz')
    if not os.path.exists(p): return
    Z = np.load(p); t = Z['t_ms']; m = (t >= 0.15) & (t < 10); D = Z['steer_resp'][:, m] - Z['steer_opens'].mean(0)[m]
    U, S, Vt = np.linalg.svd(D - D.mean(0), full_matrices=False)
    base = Z['steer_opens'].mean(0)[m]; nz = (Z['steer_opens'][1:] - Z['steer_opens'][:-1])[:, m] / np.sqrt(2)
    basis.update(V=Vt[:3], mean=D.mean(0), base=base, mask_t=t[m], S=S, noise=float(np.sqrt((nz @ Vt[:3].T) ** 2).mean()),
                 rec_pts=((D - D.mean(0)) @ Vt[:3].T).tolist())

# ---------------- ops
def op_monitor(**_):
    gen.update(mode='clicks', amps=None); time.sleep(0.3); y = fold(2.0); r = rms(y, W(0.15, 2))
    emit('monitor', ring=r, ear_ok=r > 3e-4, inst=float(np.abs(y[W(-0.05, 0.15)]).max())); return dict(ring=r)

def op_twin(sec=6.0, **_):
    set_knobs([]); gen.update(mode='clicks', amps=None); time.sleep(0.3)
    a = fold(sec / 2); b = fold(sec / 2); h = (a + b) / 2; noise = float(np.std((a - b)[W(0.15, 20)]) / 2)
    # line every re-measurement up with the first one by shape: if the sound card's output-to-input timing moved since,
    # the fold's alignment is off by that much and every echo weight would be read from the wrong place
    if 'tpl' in twin_ref:
        cc = np.correlate(h[T0 - 48:T0 + 64], twin_ref['tpl'], mode='valid'); sh = int(np.argmax(cc)) - 40
        if sh: h = np.roll(h, -sh); K0[0] += sh
    else: twin_ref['tpl'] = h[T0 - 8:T0 + 24].copy()
    twin_ref.update(h=h, noise=noise, at=time.time())
    m = W(-0.2, 20); ring = rms(h, W(0.15, 2))
    out = dict(t=t_ms[m][::2].round(3).tolist(), h=(h[m][::2] * 1e3).round(4).tolist(), noise=noise * 1e3, ring=ring * 1e3,
               leak=float(np.abs(h[W(-0.05, 0.15)]).max() * 1e3), snr=ring / max(noise, 1e-12), ear_ok=ring > 3e-4)
    out['run'] = save('twin', out, h=h, t_ms=t_ms); emit('twin', **out); return out

def op_matvec(x=None, sec=6.0, **_):
    if 'h' not in twin_ref: op_twin()
    x = np.array(x if x is not None else np.random.uniform(-1, 1, 16)); x = x / max(np.abs(x).max(), 1e-9) * 0.5
    set_knobs([]); gen.update(mode='clicks', amps=x.tolist()); emit('play', what='matvec', x=x.tolist()); time.sleep(0.4)
    y = fold(sec); h = twin_ref['h']; pred = np.zeros(P)
    for k, a in enumerate(x): pred += a * np.roll(h, int(round(k * 2e-3 * SR)))
    m = W(-0.2, 50); err = float(np.linalg.norm(y[m] - pred[m]) / np.linalg.norm(y[m]))
    gen.update(mode='idle')
    out = dict(x=x.round(4).tolist(), t=t_ms[m][::3].round(3).tolist(), y=(y[m][::3] * 1e3).round(4).tolist(), pred=(pred[m][::3] * 1e3).round(4).tolist(),
               err=err, clicks_ms=[k * 2.0 for k in range(len(x))])
    out['run'] = save('matvec', out, y=y, pred=pred, x=x); emit('matvec', **out); return out

def op_knobs(discs=(), sec=4.0, **_):
    discs = [d for d in discs if d in PLAIN]
    if 'h' not in twin_ref: op_twin()
    set_knobs(discs); gen.update(mode='clicks', amps=None); time.sleep(0.3); y = fold(sec); set_knobs([])
    h = twin_ref['h']; m = W(0.15, 10); ch = rms(y - h, m) / rms(h, m)
    mm = W(-0.2, 12)
    out = dict(discs=discs, change=ch, floor=twin_ref['noise'] / rms(h, m) * np.sqrt(2), t=t_ms[mm][::2].round(3).tolist(),
               h=(h[mm][::2] * 1e3).round(4).tolist(), y=(y[mm][::2] * 1e3).round(4).tolist())
    out['run'] = save('knobs', out, y=y); emit('knobs_result', **out); return out

def op_axb(fa=3000.0, fb=200.0, aa=0.5, ab=1.0, sec=3.0, **_):
    set_knobs([]); res = {}
    for lab, bb in (('with_b', ab), ('without_b', 0.0)):
        gen.update(mode='tones', fa=fa, fb=fb, aa=aa, ab=bb); emit('play', what='axb', fa=fa, fb=fb, aa=aa, ab=bb); time.sleep(0.4)
        f, X = spectrum(sec); m = (f > fa - 1200) & (f < fa + 1200); res[lab] = (f[m], X[m])
        pk = lambda q: float(X[np.argmin(abs(f - q)) - 2: np.argmin(abs(f - q)) + 3].max())
        res[lab + '_lv'] = dict(a=pk(fa), lo=pk(fa - fb), hi=pk(fa + fb))
    gen.update(mode='idle')
    f, Xb = res['with_b']; _, X0 = res['without_b']; step = max(1, len(f) // 600); nb = len(f) // step
    pool = lambda v: v[:nb * step].reshape(nb, step).max(1)       # keep each block's peak: tone lines are one bin wide
    db = lambda v: (20 * np.log10(np.maximum(pool(v), 1e-9))).round(2).tolist()
    lv = res['with_b_lv']; lv0 = res['without_b_lv']
    out = dict(fa=fa, fb=fb, aa=aa, ab=ab, f=f[:nb * step].reshape(nb, step).mean(1).round(1).tolist(), with_b=db(Xb), without_b=db(X0),
               lo_pct=100 * lv['lo'] / lv['a'], hi_pct=100 * lv['hi'] / lv['a'], lo_gain_db=20 * np.log10(lv['lo'] / max(lv0['lo'], 1e-12)))
    out['run'] = save('axb', out); emit('axb', **out); return out

def op_reach(n=24, sec=2.5, **_):
    if not basis: load_basis()
    if not basis: emit('error', msg='no steering basis (cap.npz missing)'); return {}
    rng = np.random.default_rng(); gen.update(mode='clicks', amps=None)
    m = (t_ms >= 0.15) & (t_ms < 10); set_knobs([]); time.sleep(0.3); base = fold(sec)[m]; pts = []
    emit('reach_start', n=n, rec_pts=basis['rec_pts'], noise=basis['noise'], S=basis['S'][:6].tolist())
    for k in range(n):
        pat = [d for d in PLAIN if rng.random() < 0.5]; set_knobs(pat); time.sleep(0.2); y = fold(sec)[m]
        d = (y - base) - basis['mean']; p = (basis['V'] @ d).tolist(); pts.append(dict(pat=pat, p=p))
        emit('reach_point', k=k, n=n, pat=pat, p=p)
        if k % 6 == 5: set_knobs([]); time.sleep(0.2); base = 0.5 * base + 0.5 * fold(sec)[m]
    set_knobs([]); out = dict(points=pts, rec_pts=basis['rec_pts'], noise=basis['noise'])
    out['run'] = save('reach', out); emit('reach_done', run=out['run']); return out

# ---------------- rendering: many small sums per click period, one shot each (no averaging)
RENDER = dict(L=None, last=0.0, end=0); render_lock = threading.RLock()
SYNC_AMP, AMAX, ROW0, ROWDT = 0.5, 0.8, int(0.016 * SR), int(0.008 * SR)
SYNC_PAT = (0,)                                                          # one sync click opens each period (as originally)
SWIN = 64                                                                # searched in a small window; only tiny drifts are followed
ROWS_PER_PERIOD = (P - int(0.004 * SR) - ROW0) // ROWDT + 1
def click_find(x, e, win=24):
    """Where the click expected at sample e of x really landed, and how strong it is. Matched against the twin's own
    direct response (signed), so a two-lobed click can't make it jump between lobes."""
    tpl = twin_ref['h'][T0 - 4:T0 + 14]; tpl = tpl / np.linalg.norm(tpl)
    lo = max(0, e - win - 4); seg = x[lo:e + win + 14]
    c = np.correlate(seg, tpl, mode='valid'); k = int(np.argmax(c)); return lo + k + 4 - e, float(c[k])
def render_prepare():
    if 'h' not in twin_ref or time.time() - twin_ref['at'] > 900: op_twin()
    if RENDER.get('h_at') == twin_ref['at']: return
    h = twin_ref['h']; taps = np.arange(T0 + 10, T0 + 144)              # echo taps 0.2-3 ms after a click
    peak = float(np.abs(h[taps]).max()); i1, i2 = np.triu_indices(len(taps), 6)
    if RENDER.get('g_once') and RENDER.get('peak'):                     # a refresh: same ear, same plate, so hold peak x gain fixed (no new gain estimate)
        RENDER['g'] = RENDER['g'] * RENDER['peak'] / peak; RENDER['g_at'] = twin_ref['at']
    RENDER.update(h=h, k1=taps[i1], k2=taps[i2], vals=(h[taps[i1]] + h[taps[i2]]) / peak, peak=peak, h_at=twin_ref['at'], cache={})
def pick(ws):
    """For one row's weights, choose two echo taps per weight (the two echoes add up to the weight); no two clicks within 5 samples."""
    key = tuple(round(float(w), 4) for w in ws); c = RENDER['cache']
    if key in c: return c[key]
    used = []; out = []
    for w in ws:
        for j in np.argsort(np.abs(RENDER['vals'] - w))[:400 if len(ws) < 5 else None]:   # long rows: search every pair (taps run short)
            a, b = int(RENDER['k1'][j]), int(RENDER['k2'][j])
            if all(abs(a - u) > 5 and abs(b - u) > 5 for u in used): used += [a, b]; out.append((a, b, float(RENDER['vals'][j]))); break
        else: raise RuntimeError('no echo taps left for this row')
    if len(c) > 2000: c.clear()
    c[key] = out; return out
# ---------------- pair table: each echo pair's true weight, measured once (a calibration step, like the twin)
# The twin predicts a pair's weight; the plate's real weight differs by a small, repeatable amount per pair. Measuring a fixed
# set of pairs once, then using only good pairs with their measured values, removes that bias. Nothing is re-fitted during runs.
PTAB = {}
def pairtab_build(n=131, per=4, rep=12, a=0.8, chunk=192):
    with render_lock: render_prepare()
    vals, k1, k2 = RENDER['vals'], RENDER['k1'], RENDER['k2']; chosen = []
    for w in np.linspace(-1.2, 1.45, n):
        got = 0
        for j in np.argsort(np.abs(vals - w))[:60]:
            if j in chosen: continue
            chosen.append(int(j)); got += 1
            if got == per: break
    sg = np.array([1.0 if (r // 2) % 2 == 0 else -1.0 for r in range(rep)])
    meas = {}
    for c0 in range(0, len(chosen), chunk // rep):
        js = chosen[c0:c0 + chunk // rep]
        rows = [[a * sg[r], float(vals[j])] for j in js for r in range(rep)]
        forced = [[(int(k1[j]), int(k2[j]), float(vals[j]))] for j in js for r in range(rep)]
        o = render_frame(rows, forced=forced)
        if o['bad_periods']: o = render_frame(rows, forced=forced)               # a dropout: measure this chunk again once
        Y = np.array(o['y']).reshape(len(js), rep) * sg[None, :] / a
        for j, yv in zip(js, Y): meas[j] = (float(yv.mean()), float(yv.std()))
    PTAB.clear()
    PTAB.update(pairs={j: dict(k1=int(k1[j]), k2=int(k2[j]), twin=float(vals[j]), real=m, sd=sd) for j, (m, sd) in meas.items()}, at=time.time(), h_at=RENDER['h_at'])
    good = [j for j, p in PTAB['pairs'].items() if abs(p['real'] - p['twin']) < 0.08 and p['sd'] < 0.08]
    PTAB['good'] = good; PTAB['real'] = np.array([PTAB['pairs'][j]['real'] for j in good]); PTAB['key'] = [(PTAB['pairs'][j]['k1'], PTAB['pairs'][j]['k2']) for j in good]
    out = dict(n=len(meas), good=len(good), pairs=[[j, p['twin'], p['real'], p['sd']] for j, p in PTAB['pairs'].items()])
    out['run'] = save('pairtab', out); return out
def pick_tab(w, variant=0):
    """A good table pair whose measured weight is closest to w; variant picks the 2nd, 3rd... closest (bias diversity)."""
    order = np.argsort(np.abs(PTAB['real'] - w))[:3]; i = int(order[variant % len(order)])
    k1, k2 = PTAB['key'][i]; return [(k1, k2, float(PTAB['real'][i]))]
def queue_scheds(scheds, Pf=None):
    """Queue periods of clicks right after whatever is already queued (frames play back to back)."""
    Pf = Pf or P
    buf = np.zeros(len(scheds) * Pf, np.float32)                      # the frame as audio: 4-sample clicks, later clicks overwrite
    for q, sc in enumerate(scheds):
        for off, a in sc: buf[q * Pf + off:q * Pf + off + 4] = a
    start = max(oc[0] + 1024, RENDER['end']); RENDER['end'] = start + len(buf)
    live = [f for f in gen.get('frames', []) if f[0] + len(f[1]) > oc[0]]
    gen['frames'] = live + [(start, buf)]; gen['mode'] = 'sched'; return start
def render_calibrate():
    """Absolute ear latency (one lone click), then one gain for the session (30 known sums)."""
    gen['mode'] = 'idle'; gen['frames'] = []; RENDER['end'] = 0; time.sleep(0.6)   # let earlier clicks (e.g. the twin's) drain
    start = queue_scheds([[(0, AMAX)]]); x = grab(start, start + int(0.6 * SR))
    k0 = int(np.argmax(np.abs(x)))
    if np.abs(x[k0]) < 8 * np.median(np.abs(x)): raise RuntimeError('sync click not heard: check the ear')
    d, _ = click_find(x, k0, win=8); k = k0 + d                          # the click's true position, by its shape
    RENDER['L'] = k; RENDER.pop('sync_ref', None)
    if RENDER.get('g_once'):                                             # the gain is measured once per session (see render_prepare)
        RENDER['g_at'] = RENDER['h_at']; return
    RENDER['g'] = 1.0
    cal = [list(r) for r in np.random.default_rng(7).uniform(-1, 1, (30, 4))]
    o = _render(cal); y, e = np.array(o['y']), np.array(o['exact'])
    RENDER['g'] = float(y @ e / (e @ e)); RENDER['g_at'] = RENDER['h_at']
    if not 0.6 < RENDER['g'] < 2.5:                                         # a disturbed calibration: measure again once
        o = _render(cal); y, e = np.array(o['y']), np.array(o['exact']); RENDER['g'] = float(RENDER['g'] * (y @ e / (e @ e)))
    RENDER['g_once'] = True
def render_frame(rows, trace=False, forced=None):
    with render_lock:
        render_prepare()
        if RENDER['L'] is None or RENDER.get('g_at') != RENDER['h_at']: render_calibrate()
    return _render(rows, trace=trace, forced=forced)
def _render(rows, trace=False, forced=None):                                          # the gain is calibrated once at start and left alone
    rows = list(rows)
    with render_lock:
        if RENDER['L'] is None: render_calibrate()                         # another frame found the lock lost: re-measure first
        if knob_state: set_knobs([])
        scheds, reads, exact, quant, rowclicks = [], [], [], [], []
        for r, row in enumerate(rows):
            q, j = divmod(r, ROWS_PER_PERIOD)
            if j == 0: scheds.append([(o, SYNC_AMP) for o in SYNC_PAT])
            T = ROW0 + j * ROWDT; vs = np.clip(np.array(row[0::2], float), -1, 1); ws = np.clip(np.array(row[1::2], float), -1, 1); pk = forced[r] if forced is not None else pick(list(ws))
            rc = []
            for v, (a, b, wq) in zip(vs, pk):
                for k in (a, b): scheds[q].append((T - (k - T0), float(AMAX * v))); rc.append((T - (k - T0), float(AMAX * v)))
            rowclicks.append(rc)
            reads.append((q, T)); exact.append(float(vs @ ws)); quant.append(float(sum(v * wq for v, (_, _, wq) in zip(vs, pk))))
        if not scheds: return dict(y=[], exact=[], quant=[], periods=0, ms=0, slip=0, g=RENDER.get('g', 1.0))
        t0 = time.time(); start = queue_scheds(scheds); L = RENDER['L']; gain = AMAX * RENDER['peak'] * RENDER.get('g', 1.0)
    x = grab(start + L - SWIN, start + L + len(scheds) * P + SWIN)        # wait for the ear, outside the lock: frames overlap
    sync = []                                                              # each period's sync click: where it landed, how loud
    for q in range(len(scheds)):                                           # find each period's sync click near where it should be (by shape)
        sync.append(click_find(x, SWIN + q * P))
    slip = int(np.median([d for d, _ in sync])); amp = float(np.median([a for _, a in sync]))
    ref = RENDER.get('sync_ref') or amp; RENDER.setdefault('sync_ref', amp)       # how strong a sync click was when the lock was fresh
    bad = [q for q, (d, a) in enumerate(sync) if abs(d - slip) > 1 or a < 0.6 * max(amp, 0.5 * ref)]   # a dropout or a shifted period: do not trust its sums
    sure = amp > 0.7 * ref and not bad                                       # follow drift only on confident sync clicks
    ys, slips = [], []
    for q, T in reads:
        s = SWIN + q * P + sync[q][0]; slips.append(sync[q][0]); ys.append(float(x[s + T] / gain))
    if sure and 0 < abs(slip) < 6: RENDER['L'] = L + slip                 # follow small drift only, and only when sure
    tr = None
    if trace and reads:                                                    # the ear's own recording around the first reading
        q0, T0r = reads[0]; s0 = SWIN + q0 * P + sync[q0][0] + T0r; pre, post = int(0.0034 * SR), int(0.0008 * SR)
        seg = x[max(0, s0 - pre):s0 + post] / gain
        tr = dict(t0_ms=-pre / SR * 1000, dt_ms=1000 / SR, ear=[round(float(v), 4) for v in seg], clicks=[[round((o - T0r) / SR * 1000, 4), round(a / AMAX, 4)] for o, a in rowclicks[0]])
    RENDER['last'] = time.time()
    clicks = [[round((q * P + o) / SR * 1000, 3), round(a, 3)] for q, sc in enumerate(scheds) for o, a in sc]
    return dict(y=ys, exact=exact, quant=quant, periods=len(scheds), ms=round(1000 * (time.time() - t0), 1), slip=slip, g=RENDER.get('g', 1.0), clicks=clicks,
                bad_periods=bad, rows_per_period=ROWS_PER_PERIOD, sync=[[d, round(a, 5)] for d, a in sync], trace=tr)
# ---------------- slots (faster frames): one click train per camera point, read at two instants
# Each point's inputs vx, vz go in as a few signed clicks (signs only: the laptop still multiplies nothing). Their offsets are
# picked so that the summed echoes give x_cam = vx c - vz s at instant T and z_cam = vx s + vz c at T + delta, while staying
# small on the next slots' readings (spill). Slots are dt apart instead of the 8 ms rows, and each click train serves two sums.
SLOT = {}
def slot_prepare(dt, delta, nclk):
    import itertools
    from scipy.spatial import cKDTree
    key = (RENDER['h_at'], dt, delta, nclk)
    if SLOT.get('key') == key: return False
    h, peak = RENDER['h'], RENDER['peak']
    def H(o):
        o = np.asarray(o); ok = (o >= -T0) & (o < len(h) - T0); return np.where(ok, h[np.clip(T0 + o, 0, len(h) - 1)], 0.0) / peak
    taps = np.arange(10, min(144, dt - 8))
    if nclk >= 3: taps = taps[::3]
    C = np.array([c for c in itertools.combinations(taps, nclk) if min(np.diff(c)) >= 6])
    sgs = np.array([g for g in itertools.product([1, -1], repeat=nclk)])
    F, O, G = [], [], []
    for g in sgs:
        w0 = (H(C) * g).sum(1); w1 = (H(C + delta) * g).sum(1)
        sp = np.stack([(H(C + m * dt + d) * g).sum(1) for m in (1, 2, 3) for d in (0, delta)], 1)
        F.append(np.c_[w0, w1, sp]); O.append(C); G.append(np.repeat(g[None, :], len(C), 0))
    F, O, G = np.vstack(F), np.vstack(O), np.vstack(G)
    SLOT.update(key=key, F=F, offs=O, signs=G, spill=np.linalg.norm(F[:, 2:], axis=1), tree=cKDTree(F[:, :2])); return True
def slot_frame(points, c, s, dt_ms=4.0, delta_ms=0.5, nclk=3, lam=4.0):
    with render_lock:
        render_prepare()
        dt, delta = int(round(dt_ms * SR / 1000)), int(round(delta_ms * SR / 1000))
        if slot_prepare(dt, delta, int(nclk)): RENDER['L'] = None             # heavy table build may have made the sound card skip
        if RENDER['L'] is None or RENDER.get('g_at') != RENDER['h_at']: render_calibrate()
        R0 = int(0.010 * SR)                                              # first slot 10 ms after the sync click (its ring is ~0.5% by then)
        per = max(1, len(points)); Pf = R0 + (per - 1) * dt + delta + int(0.0065 * SR)   # one period per frame, as long as it needs
        if knob_state: set_knobs([])
        scheds, reads, exact = [], [], []
        occ = np.zeros(Pf + 16, bool)                                     # samples already taken by a click (+-4): no overlaps
        def take(t): occ[max(0, t - 4):t + 5] = True
        for p, (vx, vz) in enumerate(points):
            q, j = divmod(p, per)
            if j == 0: scheds.append([(o, SYNC_AMP) for o in SYNC_PAT]); [take(o) for o in SYNC_PAT]
            T = R0 + j * dt
            for v, w in ((float(np.clip(vx, -1, 1)), (c, s)), (float(np.clip(vz, -1, 1)), (-s, c))):
                d, idx = SLOT['tree'].query(w, k=120)
                cand = idx[np.argsort(d ** 2 + lam * SLOT['spill'][idx] ** 2)]
                TS = T - SLOT['offs'][cand]                                   # click samples of every candidate
                free = ~occ[TS].any(1)
                jx = cand[int(np.argmax(free))] if free.any() else cand[0]
                ts = T - SLOT['offs'][jx]
                for t, g in zip(ts, SLOT['signs'][jx]): scheds[q].append((int(t), float(AMAX * g * v))); take(int(t))
            reads += [(q, T), (q, T + delta)]; exact += [vx * c - vz * s, vx * s + vz * c]
        if not scheds: return dict(y=[], exact=[], periods=0, ms=0, slip=0, clicks=[], bad_periods=[], rows_per_period=2 * per, sync=[])
        t0 = time.time(); start = queue_scheds(scheds, Pf); L = RENDER['L']; gain = AMAX * RENDER['peak'] * RENDER.get('g', 1.0)
    x = grab(start + L - SWIN, start + L + len(scheds) * Pf + SWIN)
    sync = []
    for q in range(len(scheds)):
        sync.append(click_find(x, SWIN + q * Pf))
    slip = int(np.median([dd for dd, _ in sync])); amp = float(np.median([a for _, a in sync]))
    ref = RENDER.get('sync_ref') or amp; RENDER.setdefault('sync_ref', amp)
    bad = [q for q, (dd, a) in enumerate(sync) if abs(dd) > 5 or a < 0.6 * ref]
    ys = [float(x[SWIN + q * Pf + sync[q][0] + T] / gain) for q, T in reads]
    if not bad and amp > 0.7 * ref and 0 < abs(slip) < 6: RENDER['L'] = L + slip   # follow small drift only, and only when sure
    RENDER['last'] = time.time()
    clicks = [[round((q * P + o) / SR * 1000, 3), round(a, 3)] for q, sc in enumerate(scheds) for o, a in sc]
    return dict(y=ys, exact=exact, periods=len(scheds), ms=round(1000 * (time.time() - t0), 1), slip=slip, g=RENDER.get('g', 1.0), clicks=clicks,
                bad_periods=bad, rows_per_period=2 * per, sync=[[dd, round(a, 5)] for dd, a in sync], trace=None, mode='slots', dt_ms=dt_ms, delta_ms=delta_ms, period_ms=round(Pf / SR * 1000, 2))

# ---------------- blocks (capacity experiments): one click train with K inputs, read at R instants -> an R x K matrix times v
# The general form of the slot trick: each input is sent as nclk signed clicks whose echoes give its R wanted weights at the
# R readings (T, T+delta, ...), and stay small on the next blocks' readings. Blocks are dt apart; one period per request.
BLK = {}
def blk_prepare(dt, delta, nclk, R):
    import itertools
    from scipy.spatial import cKDTree
    key = (RENDER['h_at'], dt, delta, nclk, R)
    if key in BLK: BLK['cur'] = BLK[key]; return False
    h, peak = RENDER['h'], RENDER['peak']
    def H(o):
        o = np.asarray(o); ok = (o >= -T0) & (o < len(h) - T0); return np.where(ok, h[np.clip(T0 + o, 0, len(h) - 1)], 0.0) / peak
    hi = min(144, dt - (R - 1) * delta - 8)                               # no click may land after an earlier block's reading
    taps = np.arange(10, max(12, hi))
    if nclk >= 3: taps = taps[::3]
    C = np.array([c for c in itertools.combinations(taps, nclk) if nclk == 1 or min(np.diff(c)) >= 6])
    F, O, G = [], [], []
    for g in itertools.product([1, -1], repeat=nclk):
        g = np.array(g); W = np.stack([(H(C + r * delta) * g).sum(1) for r in range(R)], 1)
        sp = np.stack([(H(C + m * dt + r * delta) * g).sum(1) for m in (1, 2, 3) for r in range(R)], 1)
        F.append(np.c_[W, sp]); O.append(C); G.append(np.repeat(g[None, :], len(C), 0))
    F, O, G = np.vstack(F), np.vstack(O), np.vstack(G)
    BLK[key] = dict(F=F, offs=O, signs=G, spill=np.linalg.norm(F[:, R:], axis=1), tree=cKDTree(F[:, :R]), R=R); BLK['cur'] = BLK[key]
    return True                                                           # built now: the caller recalibrates before measuring
def block_frame(blocks, dt_ms=5.0, delta_ms=0.5, nclk=3, lam=4.0):
    with render_lock:
        render_prepare()
        R = len(blocks[0]['W']); dt, delta = int(round(dt_ms * SR / 1000)), int(round(delta_ms * SR / 1000))
        if blk_prepare(dt, delta, int(nclk), R): RENDER['L'] = None            # heavy table build may have made the sound card skip
        if RENDER['L'] is None or RENDER.get('g_at') != RENDER['h_at']: render_calibrate()
        Bk = BLK['cur']
        R0 = int(0.010 * SR); Pf = R0 + (len(blocks) - 1) * dt + (R - 1) * delta + int(0.0065 * SR)
        sched, reads, exact, quant = [(o, SYNC_AMP) for o in SYNC_PAT], [], [], []
        occ = np.zeros(Pf + 16, bool)
        for o in SYNC_PAT: occ[max(0, o - 4):o + 5] = True
        for b, blk in enumerate(blocks):
            T = R0 + b * dt; v = np.clip(np.array(blk['v'], float), -1, 1); W = np.array(blk['W'], float); got = np.zeros(R)
            for i in range(len(v)):
                d, idx = Bk['tree'].query(W[:, i], k=200)
                cand = idx[np.argsort(d ** 2 + lam * Bk['spill'][idx] ** 2)]
                free = ~occ[T - Bk['offs'][cand]].any(1)
                jx = cand[int(np.argmax(free))] if free.any() else cand[0]
                for t, g in zip(T - Bk['offs'][jx], Bk['signs'][jx]):
                    sched.append((int(t), float(AMAX * g * v[i]))); occ[max(0, int(t) - 4):int(t) + 5] = True
                got += v[i] * Bk['F'][jx, :R]
            for r in range(R): reads.append(T + r * delta)
            exact += list(W @ v); quant += list(got)
        t0 = time.time(); start = queue_scheds([sched], Pf); L = RENDER['L']; gain = AMAX * RENDER['peak'] * RENDER.get('g', 1.0)
    x = grab(start + L - SWIN, start + L + Pf + SWIN)
    dd, amp = click_find(x, SWIN); ref = RENDER.get('sync_ref') or amp
    bad = abs(dd) > 5 or amp < 0.6 * ref
    if not bad and amp > 0.7 * ref and 0 < abs(dd) < 6: RENDER['L'] = L + dd
    ys = [float(x[SWIN + dd + T] / gain) for T in reads]
    return dict(y=ys, exact=exact, quant=quant, bad=bool(bad), period_ms=round(Pf / SR * 1000, 2), clicks=len(sched), R=R, K=len(blocks[0]['v']), sync=[dd, amp, ref])

# ---------------- Wolfenstein 3D (an outside game): each frame's wall distances, z = dx*cos - dy*sin per wall hit
# Within a frame every column shares cos and sin, so they become the two click inputs and each column's (dx, dy), scaled
# by its own power of two, become the weights: one click train read R times gives R columns' distances.
WOLF = dict(log=None)
def wolf_frame(dx, dy, c, s, R=2, dt_ms=5.0, nclk=3):
    import math
    dx, dy = np.asarray(dx, float), np.asarray(dy, float); n = len(dx); blocks, scale = [], np.ones(n)
    for i in range(0, n, R):
        W = np.zeros((R, 2))
        for k, j in enumerate(range(i, min(n, i + R))):
            m = max(abs(dx[j]), abs(dy[j]), 1e-6); p2 = 2.0 ** math.ceil(math.log2(m)); scale[j] = p2
            W[k] = [dx[j] / p2, dy[j] / p2]
        blocks.append(dict(v=[float(c), float(-s)], W=W.tolist()))
    o = block_frame(blocks, dt_ms, 0.5, nclk)
    y = np.array(o['y']).reshape(len(blocks), R).ravel()[:n] * scale
    exact = dx * c - dy * s
    if WOLF['log'] is None: WOLF['log'] = os.path.join(RUNS, time.strftime('%Y%m%d-%H%M%S') + '_wolf.jsonl')
    with open(WOLF['log'], 'a') as f: f.write(json.dumps(dict(ts=time.time(), n=n, c=c, s=s, z=y.round(5).tolist(), exact=exact.round(5).tolist(), bad=o['bad'], period_ms=o['period_ms'])) + '\n')
    return dict(z=y.tolist(), bad=o['bad'], period_ms=o['period_ms'], n=n)

def log_frame(meta, rows, out):
    """Every rendered frame goes to one JSONL per session (runs/<start>_render.jsonl): the recorded run replays from it."""
    if 'log' not in RENDER: RENDER['log'] = os.path.join(RUNS, time.strftime('%Y%m%d-%H%M%S') + '_render.jsonl')
    with open(RENDER['log'], 'a') as f: f.write(json.dumps(dict(ts=time.time(), meta=meta, rows=rows, y=out['y'], exact=out['exact'], clicks=out['clicks'], bad_periods=out['bad_periods'], rows_per_period=out['rows_per_period'], sync=out['sync'], period_ms=out.get('period_ms'))) + '\n')

# ---------------- the voice: the plate says a digit, computed in two passes (codes from ../voice, see voice/NOTES.md)
VOICE = {}
WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
def voice_load():
    if VOICE: return
    vd = os.path.join(HERE, '..', 'voice'); tj = json.load(open(os.path.join(vd, 'codes', 'train.json')))
    Z = np.load(os.path.join(vd, 'probe', 'sweep.npz')); VOICE.update(he=Z['ear'][400:400 + int(0.06 * SR)], grid=np.array(tj['grid']), dir=vd, per=tj.get('per_frame', 190))
def play_buffer(x):
    """Play x on the speaker disc from an exact sample; return the ear's recording of it (same clock)."""
    if RENDER['L'] is None:
        with render_lock: render_prepare(); render_calibrate()
    start = oc[0] + 1024; gen.update(buf=(start, np.asarray(x, np.float32))); gen['mode'] = 'buffer'
    y = grab(start + RENDER['L'] - 400, start + RENDER['L'] + len(x) + 2400); gen['mode'] = 'idle'; return y
def ds(v, k=700):                                                      # downsample for the page: keep each block's extreme
    v = np.asarray(v); b = max(1, len(v) // k); m = len(v) // b * b; r = v[:m].reshape(-1, b)
    return r[np.arange(len(r)), np.abs(r).argmax(1)].round(4).tolist()
THINK_AMP = 0.3                                                         # first pass played quietly (the plate shakes to compute: it is audible)
THINK_REPS = 3                                                          # ...and averaged: same match as full level (0.91-0.97 at 0.3 x4)
def op_say(words=('one',), gap=0.6, think_amp=None, think_reps=None, **_):
    ta = THINK_AMP if think_amp is None else float(think_amp); reps = THINK_REPS if think_reps is None else max(1, min(8, int(think_reps)))
    voice_load(); set_knobs([]); F = int(0.02 * SR); out = []
    for w in words:
        w = WORDS[int(w) - 1] if str(w).isdigit() else w
        c = np.load(os.path.join(VOICE['dir'], 'codes', w + '.npy')); c = c / np.abs(c).max()
        j = np.arange(len(c)); pos = (j // len(VOICE['grid'])) * F + VOICE['grid'][j % len(VOICE['grid'])]; n = int(pos[-1]) + 64
        u = np.zeros(n)
        for q in range(4): u[pos + q] = c
        emit('say_start', word=w, numbers=int(len(c)), per_20ms=int(VOICE['per']), seconds=round(n / SR, 3), code=ds(c, 500))
        pred = np.convolve(u * ta, VOICE['he'])[:n]; seg = n + int(0.12 * SR); big = np.zeros(reps * seg)
        for r in range(reps): big[r * seg:r * seg + n] = u * ta                          # pass 1: the plate thinks, quietly, a few times back to back
        ear = play_buffer(big); m1 = min(len(ear), seg + 4000) - n
        M = 1 << int(np.ceil(np.log2(m1 + 2 * n))); xc = np.fft.irfft(np.fft.rfft(ear[:m1 + n], M) * np.conj(np.fft.rfft(pred, M)), M)[:m1]
        k = int(np.argmax(np.abs(xc))); ys = [ear[k + r * seg:k + r * seg + n] for r in range(reps) if k + r * seg + n <= len(ear)]
        y = np.mean(ys, 0); corr = float(np.corrcoef(y, pred)[0, 1])                    # same clock: one alignment serves every repeat
        emit('say_think', word=w, ear=ds(y), match=corr); VOICE['last_z_src'] = y
        z = 0.8 * np.tanh(0.6 * y / np.abs(y).max()); z = 0.9 * np.tanh(1.5 * z / np.abs(z).max()) / np.tanh(1.5)   # per number only
        emit('say_speak', word=w, voice=ds(z))
        room['buf'] = []; room['on'] = room['stream'] is not None
        play_buffer(z); time.sleep(0.25); room['on'] = False                                       # pass 2: the plate speaks
        if room['buf']:
            rr = np.concatenate(room['buf']); cs = np.concatenate([[0.0], np.cumsum(rr.astype(float) ** 2)]); e = cs[n:] - cs[:-n] if len(rr) > n else cs[-1:]; k2 = int(np.argmax(e)); heard = rr[max(0, k2 - 2400):k2 + n + 2400]
            emit('say_heard', word=w, room=ds(heard))
        emit('say_done', word=w); out.append(dict(word=w, match=corr)); time.sleep(gap)
    save('say', dict(words=out)); return out

OPS = dict(monitor=op_monitor, twin=op_twin, matvec=op_matvec, knobs=op_knobs, axb=op_axb, reach=op_reach, say=op_say)
jobs = queue.Queue(); busy = [None]
def worker():
    while True:
        cmd = jobs.get(); op = cmd.pop('op', None); busy[0] = op; emit('busy', op=op)
        try:
            OPS[op](**cmd)
        except Exception as e:
            traceback.print_exc(); emit('error', op=op, msg=str(e))
            try: set_knobs([]); gen.update(mode='idle')
            except Exception: pass
        busy[0] = None; emit('busy', op=None)

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def cors(self):
        self.send_header('Access-Control-Allow-Origin', '*'); self.send_header('Access-Control-Allow-Headers', 'Content-Type'); self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    def do_OPTIONS(self): self.send_response(204); self.cors(); self.end_headers()
    def do_GET(self):
        if self.path.startswith('/events'):
            self.send_response(200); self.cors(); self.send_header('Content-Type', 'text/event-stream'); self.send_header('Cache-Control', 'no-cache'); self.end_headers()
            q = queue.Queue()
            with clients_lock: clients.append(q)
            hello = dict(type='hello', roles=ROLES, plain=PLAIN, b=B_DISCS, speaker=SPEAKER, ear=EAR, busy=busy[0], closed=sorted(knob_state))
            try:
                self.wfile.write(('data: ' + json.dumps(hello) + '\n\n').encode())
                for k in ('twin', 'matvec', 'axb', 'monitor'):
                    if k in last: self.wfile.write(('data: ' + json.dumps(last[k], default=float) + '\n\n').encode())
                self.wfile.flush()
                while True:
                    try: msg = q.get(timeout=15)
                    except queue.Empty: msg = b': ping\n\n'
                    self.wfile.write(msg); self.wfile.flush()
            except Exception: pass
            finally:
                with clients_lock:
                    if q in clients: clients.remove(q)
        elif self.path.startswith('/recalibrate'):                         # an explicit, logged calibration (a client asks after repeated flags)
            with render_lock: RENDER['L'] = None
            print(time.strftime('%H:%M:%S'), 'recalibration requested by a client', flush=True)
            self.send_response(200); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b'{"ok": true}')
        elif self.path.startswith('/health'):
            self.send_response(200); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(json.dumps(dict(ok=True, busy=busy[0])).encode())
        else:
            self.send_response(404); self.cors(); self.end_headers()
    def do_POST(self):
        if self.path.startswith('/mul'):
            n = int(self.headers.get('Content-Length', 0)); req = json.loads(self.rfile.read(n) or b'{}'); pairs = req.get('pairs', [])[:30]; rep = max(1, min(20, int(req.get('repeat', 1))))
            if busy[0] is not None: code, body = 409, dict(busy=busy[0])
            else:
                try:
                    sg = np.array([1.0 if (r // 2) % 2 == 0 else -1.0 for r in range(rep)])   # ++--++--: the leak from the previous reading cancels in the average
                    use_tab = bool(req.get('table', True)) and bool(PTAB.get('good')); div = bool(req.get('diverse', True))
                    forced = [pick_tab(float(b), (r // 2) if div else 0) for a, b in pairs for r in range(rep)] if use_tab else None
                    o = render_frame([[float(a) * sg[r], float(b)] for a, b in pairs for r in range(rep)], trace=True, forced=forced)
                    Y = np.array(o['y']).reshape(len(pairs), rep) * sg[None, :]; o['exact'] = (np.array(o['exact']).reshape(len(pairs), rep) * sg[None, :]).ravel().tolist(); o['y'] = Y.mean(1).tolist(); o['spread'] = (Y.std(1) if rep > 1 else np.zeros(len(pairs))).tolist(); o['exact'] = o['exact'][::rep]
                    taps = [[[round((k - T0) / SR * 1000, 4), round(float(RENDER['h'][k] / RENDER['peak']), 4)] for k in (pick_tab(float(b))[0][:2] if use_tab else pick([float(b)])[0][:2])] for a, b in pairs]
                    hw = RENDER['h'][T0 + 10:T0 + 320] / RENDER['peak']           # the plate's echo shape, 0.2-6.7 ms (for drawing the echoes)
                    code, body = 200, dict(y=o['y'], exact=o['exact'], spread=o['spread'], repeat=rep, taps=taps, h=[round(float(v), 4) for v in hw], h_t0_ms=round(10 / SR * 1000, 4), h_dt_ms=round(1000 / SR, 5),
                                           noise=0.018, ms=o['ms'], bad=bool(o['bad_periods']), trace=o['trace'])
                except Exception as e: traceback.print_exc(); code, body = 500, dict(error=str(e))
            self.send_response(code); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(json.dumps(body).encode()); return
        if self.path.startswith('/pairtab'):                                # measure the pair table once (about a minute of clicks)
            if busy[0] is not None: code, body = 409, dict(busy=busy[0])
            else:
                try: n = int(self.headers.get('Content-Length', 0)); req = json.loads(self.rfile.read(n) or b'{}'); code, body = 200, pairtab_build(**{k: v for k, v in req.items() if k in ('n', 'per', 'rep')})
                except Exception as e: traceback.print_exc(); code, body = 500, dict(error=str(e))
            self.send_response(code); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(json.dumps(body).encode()); return
        if self.path.startswith('/blocks'):                                 # capacity experiments: R x K matrix per click train
            if busy[0] is not None: code, body = 409, dict(busy=busy[0])
            else:
                try:
                    n = int(self.headers.get('Content-Length', 0)); req = json.loads(self.rfile.read(n) or b'{}')
                    code, body = 200, block_frame(req['blocks'], float(req.get('dt_ms', 5)), float(req.get('delta_ms', 0.5)), int(req.get('nclk', 3)), float(req.get('lam', 4)))
                except Exception as e: traceback.print_exc(); code, body = 500, dict(error=str(e))
            self.send_response(code); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(json.dumps(body).encode()); return
        if self.path.startswith('/wolf'):                                   # Wolfenstein 3D: a frame's wall distances
            if busy[0] is not None: code, body = 409, dict(busy=busy[0])
            else:
                try:
                    n = int(self.headers.get('Content-Length', 0)); req = json.loads(self.rfile.read(n) or b'{}')
                    code, body = 200, wolf_frame(req['dx'], req['dy'], float(req['c']), float(req['s']), int(req.get('R', 2)), float(req.get('dt_ms', 5)), int(req.get('nclk', 3)))
                except Exception as e: traceback.print_exc(); code, body = 500, dict(error=str(e))
            self.send_response(code); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(json.dumps(body).encode()); return
        if self.path.startswith('/range'):                                  # what the plate can multiply by: every reachable weight
            if busy[0] is not None: code, body = 409, dict(busy=busy[0])
            else:
                with render_lock: render_prepare()
                v = np.sort(RENDER['vals']); gaps = np.diff(v[(v > -1) & (v < 1)])
                code, body = 200, dict(n=int(len(v)), lo=float(v.min()), hi=float(v.max()), hist=np.histogram(v, bins=200, range=(-2, 2))[0].tolist(), max_gap=float(gaps.max()), median_gap=float(np.median(gaps)), noise=0.018)
            self.send_response(code); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(json.dumps(body).encode()); return
        if self.path.startswith('/frame'):
            n = int(self.headers.get('Content-Length', 0)); req = json.loads(self.rfile.read(n) or b'{}')
            if busy[0] is not None: code, body = 409, dict(busy=busy[0])
            else:
                try:
                    sl = req.get('slots')
                    if sl: code, body = 200, slot_frame(sl['points'], float(sl['c']), float(sl['s']), float(sl.get('dt_ms', 4.0)), float(sl.get('delta_ms', 0.5)), int(sl.get('nclk', 3)), float(sl.get('lam', 4.0)))
                    else: code, body = 200, render_frame(req.get('rows', []))
                    if req.get('meta') is not None: log_frame(req['meta'], req.get('rows', []), body)
                except Exception as e: traceback.print_exc(); code, body = 500, dict(error=str(e))
            self.send_response(code); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers()
            self.wfile.write(json.dumps(body).encode()); return
        if not self.path.startswith('/cmd'): self.send_response(404); self.cors(); self.end_headers(); return
        n = int(self.headers.get('Content-Length', 0)); cmd = json.loads(self.rfile.read(n) or b'{}')
        ok = cmd.get('op') in OPS and busy[0] is None and jobs.empty() and time.time() - RENDER['last'] > 2.0
        if ok: jobs.put(cmd)
        self.send_response(200 if ok else 409); self.cors(); self.send_header('Content-Type', 'application/json'); self.end_headers()
        self.wfile.write(json.dumps(dict(queued=ok, busy=busy[0])).encode())

def main():
    global pico
    pico = open_port(); run(pico, 'alloff()'); run(pico, 'import machine')
    excl = os.environ.get('PLATE_EXCLUSIVE') and 'WASAPI' in sd.query_hostapis(sd.query_devices(OUT)['hostapi'])['name']
    o = sd.OutputStream(device=OUT, samplerate=SR, channels=2, dtype='float32', callback=ocb, latency=os.environ.get('PLATE_LATENCY', 'high'),
                        extra_settings=sd.WasapiSettings(exclusive=True) if excl else None)   # exclusive: no other app's sound can reach the plate
    i = sd.InputStream(device=IN, samplerate=SR, channels=1, dtype='float32', callback=icb, latency=os.environ.get('PLATE_LATENCY', 'high'))
    o.start(); i.start(); load_basis()
    try:
        from devs import find
        room['stream'] = sd.InputStream(device=find('Lenovo FHD Webcam', False, 'WASAPI'), samplerate=SR, channels=1, dtype='float32', callback=rcb); room['stream'].start()
        print('room mic: webcam on', flush=True)
    except BaseException as e: print('room mic: none (' + str(e)[:60] + ')', flush=True)
    threading.Thread(target=worker, daemon=True).start()
    srv = ThreadingHTTPServer(('127.0.0.1', PORT), H); srv.daemon_threads = True
    print(f'plate engine on http://127.0.0.1:{PORT}  (plain knobs {PLAIN}, b-knobs {B_DISCS})', flush=True)
    try: srv.serve_forever()
    finally:
        gen.update(mode='idle'); o.stop(); i.stop()
        try: run(pico, 'alloff()'); pico.close()
        except Exception: pass

if __name__ == '__main__':
    main()
