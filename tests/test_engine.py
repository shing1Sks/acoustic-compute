"""Pure parts of the engine, with the audio and the Pico stubbed out (nothing here opens a device)."""
import os, time
import numpy as np
import pytest
from conftest import ROOT, stub_hardware

calls = stub_hardware()
import plate_engine as pe


def test_switch_table_matches_firmware():
    gps = sorted(g for _, g, _ in pe.SW); discs = sorted(d for _, _, d in pe.SW)
    assert discs == list(range(1, 25))
    assert gps == list(range(23)) + [27]                       # firmware/main.py: GPS = range(23) + (27,)
    fw = open(os.path.join(ROOT, 'firmware', 'main.py')).read()
    assert 'GPS = tuple(range(23)) + (27,)' in fw
    assert pe.SPEAKER not in pe.PLAIN and pe.EAR not in pe.PLAIN and not set(pe.PLAIN) & set(pe.B_DISCS)
    assert len(pe.PLAIN) + len(pe.B_DISCS) + 2 == 24


def test_set_knobs_mask():
    calls.clear(); pe.emit = lambda *a, **k: None
    pe.set_knobs([2, 5])
    mask = (1 << pe.GP_OF[2]) | (1 << pe.GP_OF[5])
    assert calls[-1] == 'machine.mem32[0xd0000018]=%d; machine.mem32[0xd0000014]=%d' % (pe.ALLMASK, mask)
    pe.set_knobs([])


@pytest.fixture
def twin():
    """A made-up echo (decaying ringing) in place of a measured twin."""
    rng = np.random.default_rng(3); t = np.arange(pe.P)
    h = np.zeros(pe.P); h[pe.T0:] = rng.normal(0, 1, pe.P - pe.T0) * np.exp(-(t[pe.T0:] - pe.T0) / 400)
    pe.twin_ref.update(h=h, noise=1e-3, at=time.time()); pe.RENDER.pop('h_at', None)
    pe.render_prepare()
    return h


def test_pick_finds_two_taps_per_weight(twin):
    ws = [0.9, -0.4, 0.13, -0.77]
    taps = pe.pick(ws)
    assert len(taps) == 4
    used = [k for a, b, _ in taps for k in (a, b)]
    assert all(abs(x - y) > 5 for i, x in enumerate(used) for y in used[i + 1:])   # no two clicks on top of each other
    for w, (a, b, val) in zip(ws, taps):
        assert abs(val - w) < 0.01
        assert val == pytest.approx((twin[a] + twin[b]) / pe.RENDER['peak'])
        assert pe.T0 + 10 <= a < pe.T0 + 144 and pe.T0 + 10 <= b < pe.T0 + 144   # echo taps 0.2-3 ms after the click


def test_timing_layout():
    assert pe.ROWS_PER_PERIOD == 10                           # about 10 sums per 94 ms click period
    assert pe.P == int(48000 * 0.0937)


def test_downsample_keeps_extremes():
    v = np.zeros(7000); v[1234] = -5.0
    out = pe.ds(v, 700)
    assert len(out) == 700 and min(out) == -5.0
