"""Switch-board simulation: what a REAL electronic switch does to the knobs, plus every electrical path of the build.

Part 1, circuit (closed-form AC, Hagood & von Flotow shunted-piezo model):
  a knob disc is a capacitor C0 with coupling k; a shunt Z across it gives
      stiffness K = K_E / (1 - k^2 * zbar),  zbar = j w C0 / (Y + j w C0)
  open (Y = 0)      -> zbar = 1 -> stiffest
  through R (Y=1/R) -> zbar = j rho / (1 + j rho),  rho = w R C0
  so the knob's swing (open vs switched on) is the fraction  g = 1 / (1 + j rho)  of an ideal short:
      real part  = how much of the pitch shift survives,  imag part = extra damping it adds.
  Also: the ear's loading (mic input), the knob-follows-b diode depth, the sync tap, the mid-rail head-room.

Part 2, plate (same modal model as knob_sim.py): steerable directions and the change in a frame's weights
  when the switch has resistance R_on, for ear = disc 14 (the 3D/notes) and ear = disc 2 (old knob_sim).

Run: python switch_sim.py [C0_nF]   -> switch_results.json and figs/09..11*.png
"""
import json, os, sys
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

HERE = os.path.dirname(os.path.abspath(__file__))
FIG = os.path.join(HERE, 'figs'); os.makedirs(FIG, exist_ok=True)
INK, MUTED = '#1E2326', '#5F6670'
AMBER, CYAN, PINK, VIOLET, GREY = '#D98200', '#0E8FA8', '#D6336C', '#6D4AE0', '#A3A9B0'
plt.rcParams.update({'font.family': 'Segoe UI', 'font.size': 11, 'axes.edgecolor': '#9AA0A6', 'axes.labelcolor': INK,
                     'xtick.color': MUTED, 'ytick.color': MUTED, 'axes.spines.top': False, 'axes.spines.right': False,
                     'figure.dpi': 110, 'savefig.dpi': 110, 'savefig.bbox': 'tight'})

C0 = float(sys.argv[1]) * 1e-9 if len(sys.argv) > 1 else 20e-9      # disc capacitance (35 mm buzzer ~ 15-30 nF)
R_SWITCH = {'ideal short': 0.0, '74HC4066 @ 3.3 V (est.)': 100.0, '74HC4066 @ 5 V (est.)': 50.0,
            'CD4066 @ 3.3 V (est.)': 1000.0, 'CD4066 @ 5 V (est.)': 400.0}
if os.environ.get('RON_JSON'): R_SWITCH = json.loads(os.environ['RON_JSON'])
w = lambda f: 2 * np.pi * f
out = {'C0_nF': C0 * 1e9, 'R_switch': R_SWITCH}

# ------------------------------------------------------------- part 1: circuit
def knob_fraction(f, R):
    """complex fraction of an ideal short's effect that a switch with resistance R gives."""
    return 1 / (1 + 1j * w(f) * R * C0)
freqs = np.array([2000, 3000, 6000, 10000, 18000])
out['knob_fraction'] = {name: {int(f): {'pitch_part': round(float(knob_fraction(f, R).real), 3),
                                         'damping_part': round(float(-knob_fraction(f, R).imag), 3)} for f in freqs}
                        for name, R in R_SWITCH.items()}
# bleed resistor while 'open': 1 MOhm to the mid rail -> how far from a true open
RB = 1e6
out['bleed_1M_leak_at_2kHz'] = round(float(abs(1 / (1 + 1j * w(2000) * RB * C0) - 0) if False else 1 / (w(2000) * RB * C0)), 5)
# (fraction of a short the bleed adds: ~ 1 / (w RB C0); tiny)

# ear: disc (source = C0) -> 100 uF -> mic input: laptop bias resistor Rb to Vbias (AC ground) || our 2.2k to ground
def ear_gain(f, Rload):
    Zc = 1 / (1j * w(f) * 100e-6)
    Zl = Rload
    return abs(Zl / (Zl + Zc + 1 / (1j * w(f) * C0)))
RB_LAPTOP = 2200.0
ear = {}
for label, Rl in {'laptop bias only (2.2k)': RB_LAPTOP, 'with our 2.2k to ground (1.1k)': RB_LAPTOP * 2200 / (RB_LAPTOP + 2200)}.items():
    ear[label] = {int(f): round(20 * np.log10(ear_gain(f, Rl)), 1) for f in freqs}
    ear[label]['corner_Hz'] = round(1 / (2 * np.pi * Rl * C0))
out['ear_gain_dB'] = ear

# knob follows b: diode small-signal resistance r_d = n VT / I, bias from 3 V through 47k, b through 47k
n, VT, VF = 1.9, 0.02585, 0.45
def bknob(Rbias, Rb, Vbat=3.0, bpeak=1.0, f=18000):
    I0 = (Vbat - VF) / Rbias
    lo, hi = I0 - bpeak / Rb, I0 + bpeak / Rb
    rd = lambda I: n * VT / max(I, 1e-7)
    # diode in parallel with Rbias || Rb (both AC grounded) across the disc
    Rpar = lambda I: 1 / (1 / rd(I) + 1 / Rbias + 1 / Rb)
    g = lambda I: knob_fraction(f, Rpar(I))
    return {'I_uA': [round(lo * 1e6, 1), round(I0 * 1e6, 1), round(hi * 1e6, 1)],
            'rd_ohm': [round(rd(hi)), round(rd(I0)), round(rd(lo))],
            'pitch_part_range': [round(float(g(lo).real), 3), round(float(g(hi).real), 3)],
            'swing_of_full_knob': round(float(abs(g(hi) - g(lo))), 3)}
out['b_knob'] = {f'{int(Rb/1e3)}k/{int(Rb/1e3)}k @ {f//1000} kHz': bknob(Rb, Rb, f=f)
                 for Rb in (47e3, 10e3) for f in (3000, 18000)}

# mid rail head-room: 74HC4066 analog pins must stay within GND-0.5 .. VCC+0.5 (clamp diodes beyond)
VCC = 3.3
out['headroom'] = {'knob column at 0 V (switch to ground)': f'{-0.5:+.1f} .. {VCC+0.5:+.1f} V -> only 0.5 V of negative swing',
                   'knob column at mid rail 1.65 V': f'+/-{VCC/2+0.5:.2f} V of swing either way'}

# sync tap: L channel -> 100 nF -> ADC pin, 47k to the mid rail; high-pass corner and the ADC range used
out['sync'] = {'highpass_Hz': round(1 / (2 * np.pi * 47e3 * 100e-9)),
               'adc_range_used_at_1V_peak': [round(1.65 - 1.0, 2), round(1.65 + 1.0, 2)],
               'adc_range_used_at_1.4V_peak': [round(1.65 - 1.4, 2), round(1.65 + 1.4, 2)],
               'drift_us_per_64ms_frame_at_100ppm': round(64e-3 * 100e-6 * 1e6, 1),
               'adc_step_us_at_500kSps': 2.0}

# electrical crosstalk speaker wire -> ear wire (bundled leads), compared with the plate path
for Cc in (2e-12, 10e-12):
    Zear = 1 / abs(1 / (1 / (1j * w(18000) * C0)) + 1 / 1100)     # ear node impedance (disc || load)
    out.setdefault('crosstalk_dB_at_18k', {})[f'{int(Cc*1e12)} pF'] = round(20 * np.log10(Zear * w(18000) * Cc), 1)

# ------------------------------------------------------------- part 2: plate
A = B = 0.300; H = 1e-3; E = 69e9; RHO = 2700; NU = 0.33
D = E * H ** 3 / (12 * (1 - NU ** 2)); CB = np.sqrt(D / (RHO * H))
TAU = 0.020; FMAX = 20000.0; R_CER = 0.010
EPS0 = 0.5 * 0.12 * 0.54 * (np.pi * R_CER ** 2 / (A * B))
rng = np.random.default_rng(7)
mm, nn = np.meshgrid(np.arange(1, 60), np.arange(1, 60), indexing='ij')
f_all = (np.pi / 2) * CB * ((mm / A) ** 2 + (nn / B) ** 2)
keep = f_all < FMAX
M_IDX, N_IDX = mm[keep], nn[keep]
F = f_all[keep] * (1 + 0.01 * rng.standard_normal(keep.sum()))
NM = len(F)
def lcg(seed):
    s = seed
    while True:
        s = (s * 1664525 + 1013904223) % 2 ** 32
        yield s / 2 ** 32
g = lcg(20261211); NG = 96; discs = []
while len(discs) < 24:
    x, y = 8 + next(g) * (NG - 16), 8 + next(g) * (NG - 16)
    if all(np.hypot(d[0] - x, d[1] - y) > 13.5 for d in discs): discs.append((x, y))
DISC_M = np.array(discs) / NG * A
pr = np.linspace(-R_CER, R_CER, 15); PX, PY = np.meshgrid(pr, pr); inside = PX ** 2 + PY ** 2 <= R_CER ** 2
PX, PY = PX[inside], PY[inside]
def disc_mean(cx, cy):
    xs, ys = cx + PX, cy + PY
    return (2 * np.sin(np.outer(M_IDX, xs) * np.pi / A) * np.sin(np.outer(N_IDX, ys) * np.pi / B)).mean(1)
PHI = np.array([disc_mean(*p) for p in DISC_M])

DT, NC, NR = 0.0005, 32, 72
tc = np.arange(NC) * DT; tr = (np.arange(NR) + 1) * DT
entries = [(r, j) for j in range(NC) for r in range(j, NR)]
rr = np.array([e[0] for e in entries]); jj = np.array([e[1] for e in entries])

def plate_case(spk, ear, R, scale=1):
    knobs = [k for k in range(24) if k not in (spk, ear)]
    amp = PHI[spk] * PHI[ear]
    gk = knob_fraction(F, R)                                   # per mode
    shift = PHI[knobs] ** 2 * EPS0 * scale                    # 22 x NM, ideal-short pitch shift (df/f)
    Gp = (shift * gk.real[None, :] * (2 * np.pi * F * DT)[None, :]).T            # phase per slot per knob
    Gd = (shift * (-gk.imag)[None, :] * (2 * np.pi * F * DT)[None, :]).T         # extra decay per slot per knob
    Phi0 = 2 * np.pi * F * DT
    dphi = Phi0[None, :] * (rr + 1 - jj)[:, None]
    env_ = amp[None, :] * np.exp(-(tr[rr] - tc[jj])[:, None] / TAU)
    Cp, Cd = env_ * np.cos(dphi), -env_ * np.sin(dphi)
    J = np.zeros((len(entries), 22 * NR))
    for s in range(NR):
        m = (jj <= s) & (s <= rr)
        if m.any(): J[m, s * 22:(s + 1) * 22] = Cp[m] @ Gp + Cd[m] @ Gd
    W0 = (env_ * np.sin(dphi)).sum(1)
    sigma = np.sqrt((W0 ** 2).mean()) / 2 ** 5
    sv = np.linalg.svd(J, compute_uv=False)
    levels = sv * 0.4 * np.sqrt(J.shape[1]) / sigma
    return int((levels >= 2).sum()), float(np.linalg.norm(J) / np.linalg.norm(W0))

plate = {}
for ear_disc in (13, 1):
    for name, R in R_SWITCH.items():
        for sc in (1, 5):
            st, sens = plate_case(0, ear_disc, R, sc)
            plate[f'ear=disc {ear_disc+1} | {name} | x{sc}'] = {'steerable': st, 'sensitivity': round(sens, 5)}
            print(f'ear=disc {ear_disc+1:2d} | {name:26s} | x{sc}: steerable {st:5d}  sensitivity {sens:.5f}', flush=True)
out['plate'] = plate
out['plate_note'] = ('steerable = directions of the 1,808-weight frame a 0/1 knob schedule can push by >= 2 noise steps '
                     '(5-bit readings); sensitivity = size of the knob Jacobian relative to the frame (bigger = stronger knobs).')

json.dump(out, open(os.path.join(HERE, 'switch_results.json'), 'w', encoding='utf-8'), indent=1, ensure_ascii=False)

# ------------------------------------------------------------- figures
fq = np.logspace(np.log10(1500), np.log10(20000), 200)
fig, ax = plt.subplots(figsize=(7.2, 3.6))
cols = [INK, CYAN, AMBER, PINK, VIOLET]
for (name, R), c in zip(R_SWITCH.items(), cols):
    ax.plot(fq / 1e3, knob_fraction(fq, R).real, color=c, lw=2, label=f'{name} ({R:.0f} Ω)')
ax.set_xscale('log'); ax.set_xticks([2, 3, 5, 10, 18]); ax.set_xticklabels(['2', '3', '5', '10', '18'])
ax.set_xlabel('pitch (kHz)'); ax.set_ylabel('share of a perfect short'); ax.set_ylim(0, 1.05)
ax.set_title(f'How much of a knob survives the switch (disc ≈ {C0*1e9:.0f} nF)', loc='left', fontsize=12)
ax.legend(frameon=False, fontsize=8.5, loc='lower left')
fig.savefig(os.path.join(FIG, '09-switch-strength.png'), facecolor='white'); plt.close(fig)

fig, ax = plt.subplots(figsize=(7.2, 3.4))
for (label, Rl), c in zip({'laptop bias only': RB_LAPTOP, 'plus our 2.2 kΩ': 1100.0}.items(), [CYAN, AMBER]):
    ax.plot(fq / 1e3, [20 * np.log10(ear_gain(f, Rl)) for f in fq], color=c, lw=2, label=label)
ax.set_xscale('log'); ax.set_xticks([2, 3, 5, 10, 18]); ax.set_xticklabels(['2', '3', '5', '10', '18'])
ax.set_xlabel('pitch (kHz)'); ax.set_ylabel('ear level (dB)'); ax.set_title('The ear disc into the laptop mic input', loc='left', fontsize=12)
ax.legend(frameon=False, fontsize=9)
fig.savefig(os.path.join(FIG, '10-ear-loading.png'), facecolor='white'); plt.close(fig)
print(json.dumps({k: v for k, v in out.items() if k != 'plate'}, indent=1, ensure_ascii=False))
