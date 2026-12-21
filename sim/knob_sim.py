"""Knob simulation for the piezo plate computer (300 x 300 x 1 mm aluminium, 24 discs, 4 coins).

A modal model: the plate rings in its bending modes; a knob disc switched open makes its spot slightly stiffer,
which raises the pitch of every mode that bends under it. Waves already ringing then drift in phase, so the
weights (what each reading gets from each earlier click) change. Faster flips = different weights per entry.

Assumptions (all stated in the doc):
  - simply-supported mode shapes and frequencies, 1 % random jitter for coins/irregular discs
  - every mode rings with the same decay time TAU (amplitude 1/e)
  - discs are 20 mm ceramic: speaker, ear and knob all average the mode over their area (this filters the top end)
  - knob effect = pitch shift only (open vs closed switch), first-order piezo shunt physics:
        df/f = EPS0 * scale * (mean of mode shape over the disc)^2
    EPS0 = 0.5 * k31^2 * (layer stiffness ratio) * (disc area / plate area) ~ 1.1e-4 ("estimate")
  - readings are exact samples (no reading noise in the model); 5-bit noise is applied when counting what is steerable
Run: python knob_sim.py  -> figs/*.png and results.json next to this file.
"""
import json, os
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.patches import Circle, FancyBboxPatch, Rectangle, FancyArrowPatch

HERE = os.path.dirname(os.path.abspath(__file__))
FIG = os.path.join(HERE, 'figs'); os.makedirs(FIG, exist_ok=True)

# ---------------------------------------------------------------- palette (matches the doc)
INK, MUTED, GRID = '#1E2326', '#5F6670', '#E3E6E9'
AMBER, CYAN, PINK, VIOLET, GREY, ALU, BRASS = '#D98200', '#0E8FA8', '#D6336C', '#6D4AE0', '#A3A9B0', '#D3D8DD', '#B8862E'
plt.rcParams.update({'font.family': 'Segoe UI', 'font.size': 11, 'axes.edgecolor': '#9AA0A6', 'axes.labelcolor': INK,
                     'xtick.color': MUTED, 'ytick.color': MUTED, 'axes.spines.top': False, 'axes.spines.right': False,
                     'figure.dpi': 110, 'savefig.dpi': 110, 'savefig.bbox': 'tight'})

# ---------------------------------------------------------------- the plate
A = B = 0.300; H = 1e-3; E = 69e9; RHO = 2700; NU = 0.33
D = E * H ** 3 / (12 * (1 - NU ** 2)); CB = np.sqrt(D / (RHO * H))
TAU = 0.020                      # ring time (amplitude falls to 1/e)
FMAX = 20000.0
R_CER = 0.010                    # ceramic radius of a 27 mm buzzer disc
EPS0 = 0.5 * 0.12 * 0.54 * (np.pi * R_CER ** 2 / (A * B))   # ~1.1e-4
SCEN = {'estimate (plain switch)': 1, 'x5 (good spots, tuned)': 5, 'x30 (op-amp boost)': 30}

rng = np.random.default_rng(7)
mm, nn = np.meshgrid(np.arange(1, 60), np.arange(1, 60), indexing='ij')
f_all = (np.pi / 2) * CB * ((mm / A) ** 2 + (nn / B) ** 2)
keep = f_all < FMAX
M_IDX, N_IDX = mm[keep], nn[keep]
F = f_all[keep] * (1 + 0.01 * rng.standard_normal(keep.sum()))
NM = len(F)

# same seeded spots as free-roles.html (LCG, N = 96 grid -> 300 mm)
def lcg(seed):
    s = seed
    while True:
        s = (s * 1664525 + 1013904223) % 2 ** 32
        yield s / 2 ** 32
g = lcg(20261211); NG = 96
discs = []
while len(discs) < 24:
    x, y = 8 + next(g) * (NG - 16), 8 + next(g) * (NG - 16)
    if all(np.hypot(d[0] - x, d[1] - y) > 13.5 for d in discs): discs.append((x, y))
coins = []
while len(coins) < 4:
    x, y = 10 + next(g) * (NG - 20), 10 + next(g) * (NG - 20)
    if all(np.hypot(d[0] - x, d[1] - y) > 8 for d in discs + coins): coins.append((x, y))
DISC_M = np.array(discs) / NG * A; COIN_M = np.array(coins) / NG * A

# mean of each mode shape over each disc's ceramic (mode shape normalised to mean square 1 over the plate)
pr = np.linspace(-R_CER, R_CER, 15); PX, PY = np.meshgrid(pr, pr); inside = PX ** 2 + PY ** 2 <= R_CER ** 2
PX, PY = PX[inside], PY[inside]
def disc_mean(cx, cy):
    xs, ys = cx + PX, cy + PY
    return (2 * np.sin(np.outer(M_IDX, xs) * np.pi / A) * np.sin(np.outer(N_IDX, ys) * np.pi / B)).mean(1)
PHI = np.array([disc_mean(*p) for p in DISC_M])           # 24 x NM

SPK, EAR = 0, 1
KNOBS = [k for k in range(24) if k not in (SPK, EAR)]      # 22 knobs
AMP = PHI[SPK] * PHI[EAR]                                  # how strongly each mode links speaker -> ear
SHIFT = PHI[KNOBS] ** 2 * EPS0                              # 22 x NM : df/f per knob at scale 1

# ---------------------------------------------------------------- echo pattern for a fixed knob setting
def echo(t, bits=None, scale=1):
    """impulse response at times t (s) with knobs 'bits' (22,) held fixed."""
    rel = 1 + (scale * (bits @ SHIFT) if bits is not None else np.zeros(NM))
    return (AMP[None, :] * np.exp(-t[:, None] / TAU) * np.sin(2 * np.pi * F[None, :] * rel[None, :] * t[:, None])).sum(1)

FS = 48000
t = np.arange(1, int(0.060 * FS)) / FS
h0 = echo(t)
NORM = np.abs(h0).max()

def env(x, w=48):
    return np.sqrt(np.convolve(x ** 2, np.ones(w) / w, mode='same'))

results = {'modes': int(NM), 'eps0': EPS0, 'tau_ms': TAU * 1e3}
static = {}
for name, sc in SCEN.items():
    hs = np.array([echo(t, rng.integers(0, 2, 22).astype(float), sc) for _ in range(120)])
    spread = env(hs.std(0)) / (env(np.sqrt((hs ** 2).mean(0))) + 1e-12)
    change = np.mean([np.linalg.norm(hh - h0) / np.linalg.norm(h0) for hh in hs])
    static[name] = {'spread': spread, 'hs': hs, 'change': float(change)}
    results.setdefault('static_change', {})[name] = round(float(change), 3)

# typical pitch shift per knob and all knobs (Hz) for modes 2-8 kHz
band = (F > 2000) & (F < 8000)
per_knob = (SHIFT[:, band] * F[band]).mean()
results['pitch_shift_hz_per_knob_2to8k'] = round(float(per_knob), 2)
results['pitch_shift_hz_all22_2to8k'] = round(float((SHIFT[:, band].sum(0) * F[band]).mean()), 1)
results['mode_width_hz'] = round(1 / (np.pi * TAU), 1)

# ---------------------------------------------------------------- switched knobs: a frame of clicks and readings
DT = 0.0005                    # 0.5 ms slots (clicks and readings)
NC, NR = 32, 72                # 32 clicks (16 ms), 72 readings (36 ms)
tc = np.arange(NC) * DT
tr = (np.arange(NR) + 1) * DT
# slot s covers [s*DT, (s+1)*DT); reading r at tr[r] has seen slots 0..r
def frame_W(sched, scale):
    """sched: 22 x NR bits (knob k open during slot s). Returns NR x NC weights."""
    # phase rate per mode per slot
    rate = 2 * np.pi * F[None, :] * (1 + scale * (sched.T @ SHIFT)) * DT     # NR x NM
    Phi = np.vstack([np.zeros((1, NM)), np.cumsum(rate, 0)])                 # phase at slot edges, (NR+1) x NM
    W = np.zeros((NR, NC))
    for j in range(NC):
        for r in range(j, NR):
            dphi = Phi[r + 1] - Phi[j]
            W[r, j] = (AMP * np.exp(-(tr[r] - tc[j]) / TAU) * np.sin(dphi)).sum()
    return W
W0 = frame_W(np.zeros((22, NR)), 1)
WN = np.abs(W0).max()

# Jacobian of all weights w.r.t. every knob-slot bit, around "all closed"
def jacobian(scale):
    Phi0 = 2 * np.pi * F * DT
    entries = [(r, j) for j in range(NC) for r in range(j, NR)]
    C = np.zeros((len(entries), NM))
    for e, (r, j) in enumerate(entries):
        dphi = Phi0 * (r + 1 - j)
        C[e] = AMP * np.exp(-(tr[r] - tc[j]) / TAU) * np.cos(dphi)
    G = (scale * SHIFT * (2 * np.pi * F * DT)[None, :]).T                     # NM x 22
    J = np.zeros((len(entries), 22 * NR))
    rr = np.array([e[0] for e in entries]); jj = np.array([e[1] for e in entries])
    for s in range(NR):
        mask = (jj <= s) & (s <= rr)
        if mask.any(): J[mask, s * 22:(s + 1) * 22] = C[mask] @ G
    return J, len(entries)

sigma = (np.sqrt((W0[np.tril_indices(NR, 0, NC)] ** 2).mean()) if False else np.sqrt((W0 ** 2)[W0 != 0].mean())) / 2 ** 5
lin = {}
for name, sc in SCEN.items():
    J, ne = jacobian(sc)
    sv = np.linalg.svd(J, compute_uv=False)
    reach = sv * 0.4 * np.sqrt(J.shape[1])          # how far a 0/1 bit pattern can push along each direction
    levels = reach / sigma
    steer = int((levels >= 2).sum())
    bits = float(np.log2(1 + levels).sum())
    lin[name] = {'sv': sv, 'steer': steer, 'bits': bits}
    results.setdefault('switched', {})[name] = {'weights_in_frame': ne, 'control_bits': 22 * NR,
                                                'steerable_directions': steer, 'control_bits_above_noise': round(bits)}

# single-weight reach: an entry depends only on how many slots each knob is open between its click and its reading
def entry_value(r, j, n, scale):
    dphi = 2 * np.pi * F * DT * ((r + 1 - j) + scale * (n @ SHIFT))
    return (AMP * np.exp(-(tr[r] - tc[j]) / TAU) * np.sin(dphi)).sum()
def entry_reach(r, j, scale, passes=4):
    L = r + 1 - j; out = []
    for sign in (1, -1):
        n = np.zeros(22)
        best = sign * entry_value(r, j, n, scale)
        for _ in range(passes):
            for k in range(22):
                for v in np.unique(np.linspace(0, L, min(L + 1, 13)).round()):
                    old = n[k]; n[k] = v
                    val = sign * entry_value(r, j, n, scale)
                    if val > best: best = val
                    else: n[k] = old
        out.append(sign * best)
    return out[1], out[0]
picks = [(4, 0), (12, 0), (24, 0), (40, 0), (60, 0)]     # delays 2.5, 6.5, 12.5, 20.5, 30.5 ms
reach_tab = {}
for name, sc in SCEN.items():
    reach_tab[name] = []
    for r, j in picks:
        lo, hi = entry_reach(r, j, sc)
        reach_tab[name].append({'delay_ms': round((tr[r] - tc[j]) * 1e3, 1), 'frozen': round(W0[r, j] / WN, 3),
                                'min': round(lo / WN, 3), 'max': round(hi / WN, 3)})
results['single_weight_reach'] = reach_tab
results['frame'] = {'clicks': NC, 'readings': NR, 'slot_ms': DT * 1e3, 'sigma_5bit_rel': round(sigma / WN, 4)}

# ---------------------------------------------------------------- figures
def save(fig, name): fig.savefig(os.path.join(FIG, name), facecolor='white'); plt.close(fig)

# 1. the plate from above, with jobs
roles = ['speaker'] + ['ear'] + ['knob'] * 22
roles[5] = roles[9] = roles[14] = 'knob-b'
rc = {'speaker': AMBER, 'ear': CYAN, 'knob': PINK, 'knob-b': VIOLET}
fig, ax = plt.subplots(figsize=(6.4, 6.4))
ax.add_patch(Rectangle((0, 0), 300, 300, fc=ALU, ec='#8E959C', lw=1.5))
for (x, y) in COIN_M * 1000: ax.add_patch(Circle((x, y), 7, fc=BRASS, ec='#7A5A1E', lw=1))
for i, (x, y) in enumerate(DISC_M * 1000):
    ax.add_patch(Circle((x, y), 13.5, fc='#C9A253', ec='#8C6C2C', lw=1))
    ax.add_patch(Circle((x, y), 10, fc='#EDEBE4', ec=rc[roles[i]], lw=3.2))
    ax.text(x, y, str(i + 1), ha='center', va='center', fontsize=8.5, color=INK)
ax.set_xlim(-8, 308); ax.set_ylim(-8, 308); ax.set_aspect('equal'); ax.axis('off')
handles = [plt.Line2D([], [], marker='o', ls='', mfc='#EDEBE4', mec=c, mew=3, ms=11, label=l) for l, c in
           [('speaker (input a)', AMBER), ('ear', CYAN), ('knob (switch)', PINK), ('knob follows b', VIOLET)]] + \
          [plt.Line2D([], [], marker='o', ls='', mfc=BRASS, mec='#7A5A1E', ms=8, label='coin (breaks symmetry)')]
ax.legend(handles=handles, loc='upper center', bbox_to_anchor=(0.5, -0.01), ncol=3, frameon=False, fontsize=9.5)
ax.set_title('The plate from above: 300 × 300 × 1 mm aluminium, 24 discs, 4 coins', fontsize=11.5, color=INK, loc='left')
save(fig, '01-plate-top.png')

# 2. how numbers flow
fig, ax = plt.subplots(figsize=(9.6, 3.6)); ax.axis('off'); ax.set_xlim(0, 100); ax.set_ylim(0, 40)
def box(x, y, w, h, text, col, fc='white'):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle='round,pad=0.4,rounding_size=1.6', fc=fc, ec=col, lw=2))
    ax.text(x + w / 2, y + h / 2, text, ha='center', va='center', fontsize=10, color=INK)
def arrow(x1, y1, x2, y2, col=MUTED):
    ax.add_patch(FancyArrowPatch((x1, y1), (x2, y2), arrowstyle='-|>', mutation_scale=14, color=col, lw=1.6))
box(1, 24, 15, 10, 'numbers a\n(64 inputs)', INK)
box(22, 24, 15, 10, 'laptop jack L\nnumber → voltage', MUTED, '#F4F5F6')
box(43, 24, 14, 10, 'SPEAKER disc\npushes the plate', AMBER)
box(62, 14, 16, 20, 'PLATE\nrings: ~580 modes\n= memory\nechoes = weights', INK, '#EEF0F2')
box(83, 24, 16, 10, 'EAR disc\nreads the ringing', CYAN)
box(83, 3, 16, 10, 'laptop mic\nvoltage → numbers\nbend + readout', MUTED, '#F4F5F6')
box(40, 3, 19, 11, 'KNOB discs + switches\nopen / closed / resistor\n(flip between clicks)', PINK)
box(16, 3, 17, 11, 'switch driver\njumpers (day 1) or\nchannel R = b (fast)', VIOLET)
arrow(16, 29, 22, 29); arrow(37, 29, 43, 29); arrow(57, 29, 62, 27); arrow(78, 27, 83, 29); arrow(91, 24, 91, 13)
arrow(33, 8.5, 40, 8.5, VIOLET); arrow(59, 9, 64, 15, PINK)
save(fig, '02-flow.png')

# 3. the echo pattern = the weights
fig, ax = plt.subplots(figsize=(9.6, 3.4))
ax.plot(t * 1e3, h0 / NORM, color=INK, lw=0.6)
ax.fill_between(t * 1e3, -env(h0) / NORM * 1.6, env(h0) / NORM * 1.6, color=CYAN, alpha=0.12, lw=0)
ax.set_xlabel('time after one click (ms)'); ax.set_ylabel('weight'); ax.set_xlim(0, 60); ax.set_ylim(-1.05, 1.05)
ax.set_title('One click, heard at the ear disc: each moment is one weight (goes up, down, negative; fades over ~20 ms)', loc='left', fontsize=11)
ax.grid(axis='y', color=GRID)
save(fig, '03-echo-weights.png')

# 4. how far knobs can move each weight, by delay
fig, ax = plt.subplots(figsize=(9.6, 3.6))
for (name, sc), col in zip(SCEN.items(), [PINK, VIOLET, AMBER]):
    ax.plot(t * 1e3, np.minimum(static[name]['spread'], 1.6) * 100, color=col, lw=2, label=name)
ax.set_xlabel('echo delay (ms)'); ax.set_ylabel('how much a weight moves\n(% of its size)'); ax.set_xlim(0, 50); ax.set_ylim(0, 110)
ax.set_title('Knobs set once: early echoes barely move, late echoes swing much more', loc='left', fontsize=11)
ax.legend(frameon=False, fontsize=9.5, loc='lower right'); ax.grid(axis='y', color=GRID)
save(fig, '04-band-by-delay.png')

# 5. echo with band shading (x5 scenario)
nm = 'x5 (good spots, tuned)'; hs = static[nm]['hs']
fig, ax = plt.subplots(figsize=(9.6, 3.4)); sel = t < 0.030
for k in range(12): ax.plot(t[sel] * 1e3, hs[k, sel] / NORM, color=VIOLET, lw=0.5, alpha=0.35)
ax.plot(t[sel] * 1e3, h0[sel] / NORM, color=INK, lw=1.1, label='all knobs closed')
ax.set_xlabel('time after one click (ms)'); ax.set_ylabel('weight'); ax.set_xlim(0, 30)
ax.set_title('12 random knob settings (x5): same start, the tail drifts apart', loc='left', fontsize=11)
ax.legend(frameon=False, loc='upper right'); ax.grid(axis='y', color=GRID)
save(fig, '05-settings-overlay.png')

# 6. matrices: frozen vs knobs flipping
sched = rng.integers(0, 2, (22, NR)).astype(float)
W1 = frame_W(sched, 30)
fig, axs = plt.subplots(1, 3, figsize=(10.4, 4.6))
lim = 1.0
for ax, M, ttl in zip(axs, [W0 / WN, W1 / WN, (W1 - W0) / WN], ['knobs frozen\n(each diagonal = same weight)', 'knobs flipping every 0.5 ms (x30)\n(diagonals break up)', 'difference']):
    im = ax.imshow(M, cmap='RdBu_r', vmin=-lim, vmax=lim, aspect='auto', interpolation='nearest')
    ax.set_title(ttl, fontsize=10, color=INK); ax.set_xlabel('click (input)')
    if ax is axs[0]: ax.set_ylabel('reading (output)')
    else: ax.set_yticklabels([])
fig.colorbar(im, ax=axs, shrink=0.8, label='weight')
save(fig, '06-matrix-frozen-vs-flipping.png')

# 7. single weight reach
fig, ax = plt.subplots(figsize=(9.6, 3.8))
off = {'estimate (plain switch)': -0.25, 'x5 (good spots, tuned)': 0, 'x30 (op-amp boost)': 0.25}
cols = {'estimate (plain switch)': PINK, 'x5 (good spots, tuned)': VIOLET, 'x30 (op-amp boost)': AMBER}
for name in SCEN:
    for i, rrow in enumerate(reach_tab[name]):
        x = i + off[name]
        ax.plot([x, x], [rrow['min'], rrow['max']], color=cols[name], lw=7, solid_capstyle='butt', alpha=0.85,
                label=name if i == 0 else None)
        ax.plot(x, rrow['frozen'], 'o', color=INK, ms=4)
ax.axhline(0, color='#9AA0A6', lw=0.8)
ax.set_xticks(range(len(picks))); ax.set_xticklabels([f"{r['delay_ms']} ms" for r in reach_tab['x5 (good spots, tuned)']])
ax.set_xlabel('weight at this echo delay'); ax.set_ylabel('weight (1 = biggest in matrix)')
ax.set_title('How far one weight can be pushed (bars) from its frozen value (dot)', loc='left', fontsize=11)
ax.legend(frameon=False, fontsize=9.5, loc='upper right'); ax.grid(axis='y', color=GRID)
save(fig, '07-single-weight-reach.png')

# 8. steerable directions
fig, ax = plt.subplots(figsize=(9.6, 3.4))
for (name, sc), col in zip(SCEN.items(), [PINK, VIOLET, AMBER]):
    sv = lin[name]['sv']; ax.semilogy(np.arange(1, len(sv) + 1), sv * 0.4 * np.sqrt(22 * NR) / sigma, color=col, lw=2, label=f"{name}: {lin[name]['steer']} directions")
ax.axhline(2, color=INK, lw=1, ls='--'); ax.text(len(sv) * 0.62, 2.4, 'noise floor (5-bit readings)', fontsize=9, color=INK)
ax.set_xlabel('independent ways to change the matrix (sorted)'); ax.set_ylabel('distinguishable steps')
ax.set_xlim(1, 1200); ax.set_ylim(0.1, 1e4)
ax.set_title('Knobs flipping every 0.5 ms: how many independent changes stay above the noise', loc='left', fontsize=11)
ax.legend(frameon=False, fontsize=9.5); ax.grid(axis='y', color=GRID)
save(fig, '08-steerable-directions.png')

json.dump(results, open(os.path.join(HERE, 'results.json'), 'w'), indent=1)
print(json.dumps(results, indent=1))
