"""The voice model (voice/): the stored v3 codes, run through the twin, still give the match they were trained to."""
import json, os
import numpy as np
import pytest
from conftest import ROOT

VD = os.path.join(ROOT, 'voice')
TJ = json.load(open(os.path.join(VD, 'codes', 'train.json')))


def weighted_match_db(w, c, iters=None):
    from model import Voice, fftconv, band_mask, clickpos, SR
    from train import he, hr, load
    x = load(w); n = len(x) + int(0.08 * SR); t = fftconv(x, hr, n)
    grid = np.array(TJ['grid']); V = Voice(he, hr, 1.0, grid); lo, hi = TJ['band']
    f = np.fft.rfftfreq(n, 1 / SR); m = np.where(band_mask(n, lo, hi) > 0, 1.0, np.where(f > 300, TJ['w_out'], 0.0))
    if iters:
        from model import solve_code
        K = int(np.ceil(n / (0.02 * SR))) * TJ['per_frame']; c, rel = solve_code(V, t, n, K, lo, hi, iters, TJ['w_out'])
        return -10 * np.log10(rel)
    u = np.zeros(n); pos = clickpos(len(c), grid); ok = pos < n - 4
    for j in range(4): u[pos[ok] + j] = c[ok]
    s = fftconv(0.8 * V.G * fftconv(u, he, n), hr, n)
    band = lambda z: np.fft.irfft(np.fft.rfft(z) * m, n)
    r = band(s) - band(t)
    return -10 * np.log10((r @ r) / (band(t) @ band(t)))


def test_codes_present_and_sized():
    assert TJ['mode'] == 'wave' and TJ['per_frame'] == 190 and len(TJ['grid']) == 190
    for w, rep in TJ['report'].items():
        c = np.load(os.path.join(VD, 'codes', w + '.npy'))
        assert len(c) == rep['numbers'] and len(c) % 190 == 0


@pytest.mark.parametrize('w', ['one', 'six', 'nine'])
def test_stored_codes_reproduce_their_match(w):
    c = np.load(os.path.join(VD, 'codes', w + '.npy'))
    assert weighted_match_db(w, c) == pytest.approx(TJ['report'][w]['in_band_db'], abs=0.3)


@pytest.mark.slow
def test_solver_reaches_the_match_again():
    """Re-solve one word from scratch (fewer iterations than training): it gets close to the stored match."""
    assert weighted_match_db('nine', None, iters=200) > TJ['report']['nine']['in_band_db'] - 1.5
