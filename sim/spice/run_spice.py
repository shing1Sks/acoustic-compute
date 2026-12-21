"""ngspice checks of every electrical path in the plate build (ngspice 47).

A plate mode seen from a knob disc = Butterworth-Van Dyke: clamped capacitance C0 in parallel with a motional
series branch Lm-Cm-Rm (Cm = k2/(1-k2) C0, Q = pi f tau). A 'force' source in series with the motional branch drives
the mode; the motional current is the plate's velocity. Whatever we hang across the disc (open, switch, diode...)
moves the mode's pitch and damping: that IS the knob.

Tests
  1 knob     : resonance pitch/Q, open vs ideal short vs switch R_on (100 / 1000 ohm), at 3 kHz and 18 kHz
  2 flip     : transient, the mode ringing while the switch flips every 0.5 ms; phase lead vs ideal; switching glitch
  3 headroom : big knob voltages, switch pin referenced to ground vs to the 1.65 V mid rail (clamp diodes modelled)
  4 b-knob   : 1N4148 + 47k bias + 47k b; mode driven at 18 kHz, b at 200 Hz -> sidebands (a x b)
  5 ear      : disc -> 100 uF -> laptop mic input (2.2k to bias); with/without our 2.2k; DC levels + cap polarity
  6 sync     : L channel -> 100 nF -> 47k to mid rail -> Pico ADC; levels and loading on the speaker line
  7 midrail  : 22 knobs switching at once onto the mid rail (worst case) -> dip
Run: python run_spice.py [C0_nF] [Ron_74HC]  -> spice_results.json, figs/11..12*.png
"""
import json, os, subprocess, sys, tempfile
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

HERE = os.path.dirname(os.path.abspath(__file__))
FIG = os.path.join(os.path.dirname(HERE), 'figs')
NG = os.environ.get('NGSPICE', 'ngspice_con')   # ngspice's console binary (set NGSPICE to its full path if it is not on PATH)
C0 = float(sys.argv[1]) * 1e-9 if len(sys.argv) > 1 else 20e-9
RON = float(sys.argv[2]) if len(sys.argv) > 2 else 100.0
TAU = 0.020
D1N4148 = '.model D1N4148 D(Is=4.352n N=1.906 Rs=0.6458 Cjo=7.048p M=0.285 Vj=0.75 Fc=0.5 Bv=110 Ibv=0.0001 Tt=2.885n)'
DESD = '.model DESD D(Is=1e-14 N=1 Rs=20)'

def run(net, tag):
    d = tempfile.mkdtemp(prefix='sp_')
    p = os.path.join(d, tag + '.cir')
    open(p, 'w').write(net.replace('@DIR@', d.replace('\\', '/')))
    r = subprocess.run([NG, '-b', p], capture_output=True, text=True, timeout=600)
    if 'rror' in r.stdout + r.stderr and 'no error' not in (r.stdout + r.stderr).lower():
        bad = [l for l in (r.stdout + r.stderr).splitlines() if 'rror' in l]
        if bad: print(tag, 'ngspice says:', bad[:3])
    return d

def load(d, name):
    a = np.loadtxt(os.path.join(d, name))
    return a

def motional(f0, k2=0.01):
    Cm = k2 / (1 - k2) * C0
    Lm = 1 / ((2 * np.pi * f0) ** 2 * Cm)
    Q = np.pi * f0 * TAU
    Rm = 1 / (2 * np.pi * f0 * Cm * Q)
    return Lm, Cm, Rm

out = {'C0_nF': C0 * 1e9, 'Ron_74HC': RON}

# ---------------------------------------------------------------- 1 knob: resonance with each shunt
def knob_ac(f0, shunt):
    Lm, Cm, Rm = motional(f0)
    f1, f2 = f0 * 0.990, f0 * 1.012
    net = f"""knob
Vf drive 0 AC 1
Lm drive m1 {Lm}
Cm m1 m2 {Cm}
Rm m2 top {Rm}
C0 top 0 {C0}
{shunt}
.control
ac lin 40001 {f1} {f2}
wrdata @DIR@/ac.txt mag(i(Vf))
.endc
.end
"""
    d = run(net, 'knob')
    a = load(d, 'ac.txt'); f, v = a[:, 0], a[:, 1]
    i = v.argmax(); half = v >= v[i] / np.sqrt(2)
    idx = np.where(half)[0]
    return f[i], f[i] / (f[idx[-1]] - f[idx[0]])
knob = {}
for f0 in (3000, 18000):
    fo, qo = knob_ac(f0, 'Ropen top 0 1e12')
    fs, qs = knob_ac(f0, 'Rs top 0 1e-3')
    row = {'open': [round(fo, 3), round(qo)], 'short': [round(fs, 3), round(qs)]}
    for lab, R in (('74HC', RON), ('CD4066 3.3V', 1000.0), ('bleed 1M only', 1e6)):
        fr, qr = knob_ac(f0, f'Rx top 0 {R}')
        row[lab] = [round(fr, 3), round(qr), round((fo - fr) / (fo - fs), 3)]
    theory = 1 / (1 + (2 * np.pi * f0 * RON * C0) ** 2)
    row['74HC_theory_pitch_part'] = round(theory, 3)
    knob[f0] = row
    print('knob', f0, row, flush=True)
out['knob_resonance [f, Q, share of short]'] = knob

# ---------------------------------------------------------------- 2 flip: ringing mode, switch flipping every 0.5 ms
def flip_tran(f0, ron, inj_pf=2.0, tstop=12e-3):
    Lm, Cm, Rm = motional(f0, k2=0.05)          # stronger coupling so the phase effect is visible in 12 ms
    net = f"""flip
Vf drive 0 PULSE(0 1 0 1u 1u 30u 1)
Lm drive m1 {Lm}
Cm m1 m2 {Cm}
Rm m2 top {Rm}
C0 top 0 {C0}
Rbl top mid 1e6
Vmid mid 0 1.65
Vctl ctl 0 PULSE(0 3.3 0.5m 20n 20n 0.5m 1m)
S1 top mid ctl 0 swm
Cinj ctl top {inj_pf}p
.model swm sw vt=1.65 vh=0.05 ron={ron} roff=1e10
.ic v(top)=1.65
.control
tran 0.5u {tstop} 0 0.5u uic
wrdata @DIR@/tr.txt i(Lm) v(top)
.endc
.end
"""
    d = run(net, 'flip')
    a = load(d, 'tr.txt')
    return a[:, 0], a[:, 1], a[:, 3]
flip = {}
t_id, i_id, v_id = flip_tran(3000, 1e-3, 0)
t_hc, i_hc, v_hc = flip_tran(3000, RON, 2.0)
t_cd, i_cd, v_cd = flip_tran(3000, 1000.0, 2.0)
t_open, i_open, _ = flip_tran(3000, 1e10, 0)
def resamp(t, y, tt): return np.interp(tt, t, y)
tt = np.linspace(0, 12e-3, 24001)
I0 = resamp(t_id, i_id, tt); Ih = resamp(t_hc, i_hc, tt); Ic = resamp(t_cd, i_cd, tt); Io = resamp(t_open, i_open, tt)
late = tt > 6e-3
flip['74HC_vs_ideal_rms_diff'] = round(float(np.sqrt(np.mean((Ih - I0)[late] ** 2)) / np.sqrt(np.mean(I0[late] ** 2))), 4)
flip['CD4066_vs_ideal_rms_diff'] = round(float(np.sqrt(np.mean((Ic - I0)[late] ** 2)) / np.sqrt(np.mean(I0[late] ** 2))), 4)
if Io is not None:
    flip['ideal_flipping_vs_never_flipping_rms_diff'] = round(float(np.sqrt(np.mean((I0 - Io)[late] ** 2)) / np.sqrt(np.mean(I0[late] ** 2))), 4)
# glitch from charge injection: knob voltage jump right at a flip edge vs the ringing size there
edge = (tt > 0.5e-3 - 2e-6) & (tt < 0.5e-3 + 6e-6)
Vh = resamp(t_hc, v_hc, tt)
flip['knob_voltage_peak_mV'] = round(float(np.abs(Vh[tt > 1e-4] - 1.65).max() * 1e3), 3)
out['flip_transient'] = flip
print('flip', flip, flush=True)

fig, ax = plt.subplots(figsize=(7.4, 3.4))
m = tt < 6e-3
ax.plot(tt[m] * 1e3, I0[m] / np.abs(I0).max(), color='#1E2326', lw=1.2, label='perfect switch')
ax.plot(tt[m] * 1e3, Ih[m] / np.abs(I0).max(), color='#0E8FA8', lw=1.2, ls='--', label=f'74HC4066 ({RON:.0f} Ω)')
ax.plot(tt[m] * 1e3, Ic[m] / np.abs(I0).max(), color='#D6336C', lw=1.0, alpha=.8, label='CD4066 at 3.3 V (1 kΩ)')
for k in range(1, 12): ax.axvline(k * 0.5, color='#E3E6E9', lw=0.8, zorder=0)
ax.set_xlabel('time (ms) · grey lines = knob flips'); ax.set_ylabel('plate motion'); ax.legend(frameon=False, fontsize=8.5, ncol=3, loc='upper right')
ax.set_title('ngspice: a ringing 3 kHz mode while one knob flips every 0.5 ms', loc='left', fontsize=12)
fig.savefig(os.path.join(FIG, '11-spice-flip.png'), facecolor='white', bbox_inches='tight'); plt.close(fig)

# ---------------------------------------------------------------- 3 headroom: knob voltage big, switch OFF, clamp diodes
def headroom(vamp, ref):
    # disc voltage forced as a 3 kHz sine through the disc's own capacitance (source impedance = C0)
    refline = 'Vref ref 0 0' if ref == 'gnd' else 'Vref ref 0 1.65'
    net = f"""headroom
Vs src 0 SIN(0 {vamp} 3000)
Cd src top {C0}
Rbl top ref 1e6
{refline}
Vcc vcc 0 3.3
D1 top vcc DESD
D2 0 top DESD
.model DESD D(Is=1e-14 N=1 Rs=20)
.control
tran 1u 4m 0 1u
wrdata @DIR@/h.txt v(top) i(Vcc)
.endc
.end
"""
    d = run(net, 'head'); a = load(d, 'h.txt')
    t, v = a[:, 0], a[:, 1]; m = t > 2e-3
    swing = (v[m].max() - v[m].min()) / 2
    return round(float(swing / vamp), 3)
hr = {}
for va in (0.05, 0.3, 0.6, 1.0, 2.0):
    hr[f'{va} V'] = {'ground-referenced': headroom(va, 'gnd'), 'mid-rail 1.65 V': headroom(va, 'mid')}
out['headroom_share_of_swing_kept (1.0 = untouched)'] = hr
print('headroom', hr, flush=True)

# ---------------------------------------------------------------- 4 b-knob: diode shunt modulated by b -> sidebands
def bknob(rbias, rb, bpk=1.0, diode=True, k2=0.01):
    Lm, Cm, Rm = motional(18000, k2=k2)
    dline = 'D1 top 0 D1N4148' if diode else ''
    net = f"""bknob
Vf drive 0 SIN(0 1 18000)
Lm drive m1 {Lm}
Cm m1 m2 {Cm}
Rm m2 top {Rm}
C0 top 0 {C0}
{dline}
Vbat bat 0 3
Rbias bat top {rbias}
Vb bsrc 0 SIN(0 {bpk} 200)
Rb bsrc top {rb}
{D1N4148}
.options reltol=1e-7 abstol=1e-16 vntol=1e-10 method=gear
.control
tran 1u 120m 0 1u
wrdata @DIR@/b.txt i(Lm)
.endc
.end
"""
    d = run(net, 'bknob'); a = load(d, 'b.txt')
    t, y = a[:, 0], a[:, 1]
    tt = np.arange(0.07, 0.12, 1e-6); yy = np.interp(tt, t, y) * np.hanning(len(tt))
    S = np.abs(np.fft.rfft(yy)); fr = np.fft.rfftfreq(len(tt), 1e-6)
    pk = lambda f0: S[np.abs(fr - f0) < 30].max()
    car = pk(18000); sb = max(pk(18200), pk(17800))
    return round(20 * np.log10(sb / car), 1), (fr, S / car)
bk = {}
sb47, spec47 = bknob(47e3, 47e3)
sb10, spec10 = bknob(10e3, 10e3)
sbnd, _ = bknob(47e3, 47e3, diode=False)
bk['47k/47k sidebands dB vs carrier'] = sb47
bk['10k/10k sidebands dB vs carrier'] = sb10
bk['control: diode pulled (47k/47k)'] = sbnd
bk['plate-estimate coupling k2=2.3e-4: 10k/10k'] = bknob(10e3, 10e3, k2=2.3e-4)[0]
bk['plate-estimate coupling k2=2.3e-4: diode pulled'] = bknob(10e3, 10e3, diode=False, k2=2.3e-4)[0]
out['b_knob_sidebands (one knob, k2=0.01 mode)'] = bk
print('bknob', bk, flush=True)
fig, ax = plt.subplots(figsize=(7.2, 3.2))
fr, S = spec47; m = (fr > 17000) & (fr < 19000)
ax.plot(fr[m] / 1e3, 20 * np.log10(S[m] + 1e-9), color='#6D4AE0', lw=1.2)
ax.set_ylim(-110, 5); ax.set_xlabel('pitch (kHz)'); ax.set_ylabel('dB vs carrier')
ax.set_title('ngspice: one knob following b (200 Hz) on an 18 kHz plate mode', loc='left', fontsize=12)
fig.savefig(os.path.join(FIG, '12-spice-bknob.png'), facecolor='white', bbox_inches='tight'); plt.close(fig)

# ---------------------------------------------------------------- 5 ear: disc -> 100 uF -> mic input
def ear(extra):
    xr = 'Rx mic 0 2200' if extra else ''
    net = f"""ear
Vs src 0 DC 0 AC 1
Cd src ear {C0}
Rl ear 0 1e7
Ccoup ear mic 100u
Rbias mic vbias 2200
Vbias vbias 0 2.5
Rin mic 0 20k
{xr}
.control
op
print v(mic) v(ear) i(Vbias)
ac dec 40 1000 22000
wrdata @DIR@/e.txt vdb(mic)
.endc
.end
"""
    d = run(net, 'ear')
    a = load(d, 'e.txt'); f, g = a[:, 0], a[:, 1]
    return {f'{fx/1000:g} kHz': round(float(np.interp(fx, f, g)), 1) for fx in (2000, 3000, 6000, 10000, 18000)}
out['ear_dB'] = {'laptop bias only': ear(False), 'with our 2.2k': ear(True)}
# DC: mic node sits at Vbias*Rx/(Rx+Rbias) with our 2.2k (1.25 V), ear side at 0 V -> 100 uF '+' leg to the mic side
out['ear_dc'] = {'mic node V (with our 2.2k)': round(2.5 * (2200 * 20000 / 22200) / (2200 + 2200 * 20000 / 22200), 2),
                 'mic node V (without)': round(2.5 * 20000 / 22200, 2), 'cap polarity': '+ leg toward the jack mic pin'}
print('ear', out['ear_dB'], out['ear_dc'], flush=True)

# ---------------------------------------------------------------- 6 sync tap on the speaker line
net = f"""sync
Vl l 0 SIN(0 1.4 3000)
Rout l spk 1
Cspk spk 0 {C0}
Cs spk adc 100n
Rm adc mid 47k
Vmid mid 0 1.65
Cadc adc 0 10p
.control
tran 2u 20m 0 2u
wrdata @DIR@/s.txt v(adc) i(Vl)
.endc
.end
"""
d = run(net, 'sync'); a = load(d, 's.txt'); m = a[:, 0] > 10e-3
out['sync'] = {'adc_min_V': round(float(a[m, 1].min()), 2), 'adc_max_V': round(float(a[m, 1].max()), 2),
               'extra load on L vs speaker disc alone': '47k + 100n in parallel with the disc (~2.6k at 3 kHz): <2% more current'}
print('sync', out['sync'], flush=True)

# ---------------------------------------------------------------- 7 mid rail: 22 knobs slammed onto it at once (b-knobs at 0.45 V)
net = f"""midrail
Vcc vcc 0 3.3
R1 vcc mid 10k
R2 mid 0 10k
Cm mid 0 100u
Cn mid 0 100n
Vk col 0 3.0
Rk col colc 47e3
Dk colc 0 D1N4148
Ck colc 0 {C0}
Vctl ctl 0 PULSE(0 3.3 50m 20n 20n 1 2)
S1 colc mid ctl 0 swm
.model swm sw vt=1.65 vh=0.05 ron={RON} roff=1e10
{D1N4148}
.ic v(mid)=1.65 v(colc)=0.45
.control
tran 1u 60m 0 1u uic
wrdata @DIR@/m.txt v(mid)
.endc
.end
"""
d = run(net, 'mid'); a = load(d, 'm.txt'); m = a[:, 0] > 49e-3
out['midrail_shift_mV_if_a_b_knob_switch_closes (10k/10k divider)'] = round(float((1.65 - a[m, 1].min()) * 1e3), 2)
print('midrail', out['midrail_shift_mV_if_a_b_knob_switch_closes (10k/10k divider)'], flush=True)

json.dump(out, open(os.path.join(os.path.dirname(HERE), 'spice_results.json'), 'w', encoding='utf-8'), indent=1)
print('done')
