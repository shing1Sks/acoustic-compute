"""The recorded runs the pages replay: they load, and the plate's numbers in them are within the stated error."""
import json, math, os
import numpy as np
from conftest import ROOT

REPLAY = os.path.join(ROOT, 'web', 'replay')
load = lambda name: json.load(open(os.path.join(REPLAY, name), encoding='utf-8'))
NOISE = 0.018          # one reading's noise, fraction of full scale (engine/DESIGN.md)
FIXED = 0.026          # fixed error per sum (engine/DESIGN.md)


def test_all_replays_load():
    for name in ('mul_replay.json', 'render_replay.json', 'voice_replay.json', 'live_replay.json'):
        assert load(name)


def test_mul_products_within_stated_error():
    m = load('mul_replay.json'); errs = []
    assert len(m['rounds']) >= 25
    for r in m['rounds']:
        (a, b), = r['pairs']; y, = r['y']; exact, = r['exact']
        assert exact == pytest_approx(a * b)
        assert r['repeat'] == 12
        errs.append(abs(y - exact))
    errs = np.array(errs)
    # 12 readings averaged: noise shrinks by sqrt(12); the fixed error stays
    assert errs.max() <= FIXED + 3 * NOISE / math.sqrt(12), errs.max()
    assert np.median(errs) <= 0.015, np.median(errs)


def pytest_approx(v, tol=1e-6):
    class A:
        def __eq__(self, o): return abs(o - v) <= tol
    return A()


def test_reachable_weights():
    r = load('mul_replay.json')['range']
    assert r['n'] > 5000
    assert r['lo'] < -1 and r['hi'] > 1            # every b in -1..1 is reachable
    assert r['max_gap'] < 0.01                      # to about +-0.005, as the multiply page says


def test_render_frames_error():
    fr = load('render_replay.json')['frames']
    assert len(fr) > 100
    errs = []
    for f in fr:
        y, e, rpp, bad = np.array(f['y']), np.array(f['exact']), f['rows_per_period'], set(f['bad_periods'])
        keep = np.array([(k // rpp) not in bad for k in range(len(y))])
        if not keep.any(): continue                  # a frame lost to a sound-card dropout: the page holds the last good one
        errs.append(np.sqrt(((y - e)[keep] ** 2).sum() / (e[keep] ** 2).sum()))
    assert np.median(errs) < 0.08, np.median(errs)
    fps = (len(fr) - 1) / (fr[-1]['ts'] - fr[0]['ts'])
    assert 8 < fps < 16, fps                     # the fast schedule: two readings per click train, points 5 ms apart


def test_voice_all_digits_match_twin():
    v = load('voice_replay.json')['words']
    assert list(v) == ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
    for w, evs in v.items():
        kinds = [e['type'] for e in evs]
        assert kinds[0] == 'say_start' and 'say_speak' in kinds and kinds[-1] == 'say_done'
        match, = [e['match'] for e in evs if e['type'] == 'say_think']
        assert match > 0.85, (w, match)       # pass 1 on the real plate vs the twin's prediction
