"""Redraws the paper figures that had layout problems (draft 6 audit), from the logged runs:
capacity-ladder.png (experiments/ladder.json + terms.json), laptop-summary.png (everything-is-compute results),
compute-split.png (operation counts from the engine code), bench-slots.png (experiments/bench_frames.json).
Sized for the printed width they appear at, so the text stays readable.
  python make_figs.py"""
import os, json, numpy as np, matplotlib
matplotlib.use('Agg'); import matplotlib.pyplot as plt
HERE = os.path.dirname(os.path.abspath(__file__)); EXP = os.path.join(HERE, '..', 'experiments')
plt.rcParams.update({'font.family': 'serif', 'font.size': 8, 'axes.titlesize': 8.5, 'axes.labelsize': 8, 'xtick.labelsize': 7.5,
                     'ytick.labelsize': 7.5, 'legend.fontsize': 7, 'axes.spines.top': False, 'axes.spines.right': False,
                     'savefig.dpi': 300, 'savefig.bbox': 'tight', 'savefig.pad_inches': 0.04})
TEAL, TEAL2, GOLD, GREY, RED, PINK = '#1f6e74', '#86b5b9', '#d9a441', '#bdbdbd', '#a83232', '#cc94a6'
COL, WIDE = 3.35, 6.9                                                          # inches: one column, full width

def ladder():
    L = json.load(open(os.path.join(EXP, 'ladder.json'))); T = json.load(open(os.path.join(EXP, 'terms.json')))
    pts = [(v['macs_s'], v['miss'], v) for v in L.values()]
    front = [p for p in pts if not any(q[0] >= p[0] and q[1] < p[1] for q in pts if q is not p)]
    front.sort(key=lambda p: p[0])
    fig, ax = plt.subplots(figsize=(WIDE * 0.8, 2.5))
    ax.scatter([p[0] for p in pts], [p[1] for p in pts], s=12, color=TEAL2, label='block schedules ($K$ inputs $\\times$ $R$ readings)', zorder=2)
    ax.plot([p[0] for p in front], [p[1] for p in front], '-o', ms=3.5, color=TEAL, lw=1.4, label='best accuracy at each speed', zorder=3)
    ax.scatter([t['macs_per_s'] for t in T.values()], [t['median_abs'] for t in T.values()], s=14, marker='s', color=GOLD,
               label='one reading per row (1–8 terms)', zorder=3)
    for p in front:
        v = p[2]; name = f"{v['K']}$\\times${v['R']}, {v['dt']:g} ms"
        key = (v['K'], v['R'], v['dt'])
        if key in ((6, 2, 4.0), (8, 2, 4.0), (10, 2, 4.0)): ax.annotate(name, (p[0], p[1]), xytext=(6, -9), textcoords='offset points', fontsize=6.5)
        if key == (8, 4, 5.0): ax.annotate(name, (p[0], p[1]), xytext=(8, -2), textcoords='offset points', fontsize=6.5)
    ax.axvline(9600, color=RED, ls='--', lw=1); ax.text(9450, 0.103, 'click bound\n~9,600/s', color=RED, ha='right', va='top', fontsize=6.5)
    ax.set_xlim(0, 10200); ax.set_ylim(0, 0.105); ax.set_xlabel('chosen multiply-adds per second (plate time)'); ax.set_ylabel('median miss per number')
    ax.legend(loc='upper center', bbox_to_anchor=(0.5, -0.2), ncol=3, frameon=False)
    fig.savefig(os.path.join(HERE, 'capacity-ladder.png'), facecolor='white'); plt.close(fig)

def laptop():
    rows = [('sound', 'room echo, 32 clicks', 3.94), ('sound', 'room echo, 64 clicks', 3.90), ('sound', 'steady tones', 4.26),
            ('light', 'screen, wall, camera (4$\\times$4)', 2.87), ('light', 'screen, wall, camera (8$\\times$8)', 1.93), ('heat', 'CPU cores, sensors', 0.94)]
    col = {'sound': '#d6457f', 'light': '#e46a24', 'heat': '#c98d0a'}
    fig, ax = plt.subplots(figsize=(COL, 2.2)); y = np.arange(len(rows))[::-1]
    ax.barh(y, [r[2] for r in rows], color=[col[r[0]] for r in rows], height=0.62)
    ax.set_yticks(y); ax.set_yticklabels([f'{r[0]}: {r[1]}' for r in rows])
    for yy, r in zip(y, rows): ax.text(r[2] + 0.06, yy, f'{r[2]:.2f}', va='center', fontsize=7)
    ax.set_xlim(0, 4.9); ax.set_xlabel('effective bits'); ax.xaxis.grid(True, color='#e6e6e6', lw=0.6); ax.set_axisbelow(True)
    fig.savefig(os.path.join(HERE, 'laptop-summary.png'), facecolor='white'); plt.close(fig)

def split():
    groups = [('B1: one product\n(12 readings)', [('plate', 24), ('laptop', 40)]),
              ('B3: one game frame\n(32 rows, 2 terms)', [('plate', 128), ('laptop', 228), ('draw', 23000)]),
              ('B4: one spoken digit\n(two passes)', [('plate', 33_000_000), ('laptop', 48_000)])]
    c = {'plate': TEAL, 'laptop': GOLD, 'draw': GREY}
    lab = {'plate': 'plate: multiply-adds', 'laptop': 'laptop: arithmetic in the loop', 'draw': 'laptop: drawing (not the maths)'}
    fig, ax = plt.subplots(figsize=(WIDE * 0.8, 2.3)); yt, yl, y, seen = [], [], 0, set()
    for name, bars in groups:
        ys = []
        for kind, v in bars:
            ax.barh(y, v, color=c[kind], height=0.8, label=None if kind in seen else lab[kind]); seen.add(kind)
            ax.text(v * 1.25, y, f'{v:,}', va='center', fontsize=6.8); ys.append(y); y += 1
        yt.append(np.mean(ys)); yl.append(name); y += 0.8
    ax.set_xscale('log'); ax.set_xlim(1, 4e8); ax.set_yticks(yt); ax.set_yticklabels(yl); ax.invert_yaxis()
    ax.set_xlabel('operations per task unit (log scale)')
    ax.legend(loc='lower center', bbox_to_anchor=(0.5, 1.0), ncol=3, frameon=False)
    fig.savefig(os.path.join(HERE, 'compute-split.png'), facecolor='white'); plt.close(fig)

def slots():
    B = json.load(open(os.path.join(EXP, 'bench_frames.json')))
    keys = ['classic', 'slot 6ms d0.5 c3', 'slot 5ms d0.5 c3', 'slot 4ms d0.5 c3']; names = ['rows', '6', '5', '4']
    cols = [GREY, TEAL2, TEAL, TEAL2]
    fig, (a, b) = plt.subplots(1, 2, figsize=(COL, 1.95))
    a.bar(names, [B[k]['pts_per_s'] for k in keys], color=cols); a.set_ylabel('points per second'); a.set_title('(a) points per second')
    b.bar(names, [B[k]['median'] for k in keys], color=cols); b.set_ylabel('median frame error (%)'); b.set_title('(b) accuracy')
    fig.supxlabel('rows: one row per output, 8 ms apart.   6, 5, 4: slots that many ms apart', fontsize=6.5)
    for ax, f in ((a, lambda k: f"{B[k]['pts_per_s']:.0f}"), (b, lambda k: f"{B[k]['median']:.1f}")):
        for i, k in enumerate(keys): ax.text(i, ax.patches[i].get_height(), f(k), ha='center', va='bottom', fontsize=6.8)
    fig.tight_layout(w_pad=1.2); fig.savefig(os.path.join(HERE, 'bench-slots.png'), facecolor='white'); plt.close(fig)

def twin():
    import glob
    f = sorted(glob.glob(os.path.join(HERE, '..', '..', 'engine', 'runs', '*_twin.npz')))[-1]          # the latest measured response
    d = np.load(f); t, h = d['t_ms'], d['h']; m = (t >= 0.2) & (t <= 3.0); h = h / np.abs(h[m]).max()
    fig, ax = plt.subplots(figsize=(COL, 1.9))
    ax.plot(t[m], h[m], color=TEAL, lw=0.9); ax.axhline(0, color='#cccccc', lw=0.6, zorder=0)
    ax.set_xlabel('time after the pulse (ms)'); ax.set_ylabel('receiver signal $h(t)$ (relative)')
    ax.set_xlim(0.2, 3.0); fig.savefig(os.path.join(HERE, 'bench-twin.png'), facecolor='white'); plt.close(fig)

def values():
    """The multipliers one pulse offers (134 response values, 0.2-3 ms) and the sums of every usable pair of them,
    exactly as the engine builds them (plate_engine.render_prepare: taps T0+10..T0+143, scaled by the largest, pairs >= 6 apart)."""
    import glob
    d = np.load(sorted(glob.glob(os.path.join(HERE, '..', '..', 'engine', 'runs', '*_twin.npz')))[-1]); t, h = d['t_ms'], d['h']
    T0 = int(np.argmin(np.abs(t))); taps = np.arange(T0 + 10, T0 + 144); v = h[taps] / np.abs(h[taps]).max()
    i1, i2 = np.triu_indices(len(taps), 6); pairs = v[i1] + v[i2]
    fig, (a, b) = plt.subplots(2, 1, figsize=(COL, 2.6), gridspec_kw={'height_ratios': [1, 1.6]})
    a.scatter(np.sort(v), np.zeros_like(v), s=9, color=TEAL, alpha=0.75, lw=0)
    a.set_yticks([]); a.spines['left'].set_visible(False); a.set_xlim(-1.5, 1.75)
    a.set_title(f'(a) one pulse: {len(v)} multipliers', loc='left')
    b.hist(pairs, bins=120, range=(-1.5, 1.75), color=TEAL2); b.set_xlim(-1.5, 1.75)
    b.set_title(f'(b) two pulses: {len(pairs):,} multipliers ({pairs.min():.2f} to {pairs.max():+.2f})', loc='left')
    b.set_xlabel('multiplier'); b.set_ylabel('pairs')
    fig.tight_layout(h_pad=0.6); fig.savefig(os.path.join(HERE, 'bench-values.png'), facecolor='white'); plt.close(fig)

if __name__ == '__main__':
    ladder(); laptop(); split(); slots(); twin(); values(); print('ok')
