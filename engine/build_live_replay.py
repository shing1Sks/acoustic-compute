"""Turn the latest recorded engine runs into web/replay/live_replay.json for live.html's offline mode (the same events the live
engine would send, so the page shows a real recorded run, labelled as recorded)."""
import glob, json, os
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '..', 'web', 'replay')
def latest(op):
    fs = sorted(glob.glob(os.path.join(HERE, 'runs', f'*_{op}.json')))
    return (json.load(open(fs[-1])), os.path.basename(fs[-1])[:15]) if fs else (None, None)
ops = {}; when = {}
tw, when['twin'] = latest('twin')
if tw: ops['twin'] = [dict(type='twin', **tw)]
mv, when['matvec'] = latest('matvec')
if mv: ops['matvec'] = [dict(type='play', what='matvec', x=mv['x']), dict(type='matvec', **mv)]
kn, when['knobs'] = latest('knobs')
if kn: ops['knobs'] = [dict(type='knobs', closed=kn['discs']), dict(type='knobs_result', **kn), dict(type='knobs', closed=[])]
ab, when['axb'] = latest('axb')
if ab: ops['axb'] = [dict(type='play', what='axb', fa=ab['fa'], fb=ab['fb'], aa=ab['aa'], ab=ab['ab']), dict(type='axb', **ab), dict(type='busy', op=None)]
rc, when['reach'] = latest('reach')
if rc:
    ev = [dict(type='reach_start', n=len(rc['points']), rec_pts=rc['rec_pts'], noise=rc['noise'])]
    for k, p in enumerate(rc['points']):
        ev += [dict(type='knobs', closed=p['pat']), dict(type='reach_point', k=k, n=len(rc['points']), pat=p['pat'], p=p['p'])]
    ops['reach'] = ev + [dict(type='knobs', closed=[]), dict(type='reach_done')]
cap = None
cj = os.path.join(HERE, 'data', 'cap.json')
if os.path.exists(cj):
    R = json.load(open(cj)); pr = R['precision']; st = R['steer']
    cap = dict(macs=pr['macs_per_s'] / 1e6, taps=pr['taps'], bits=pr['bits_4s'], nsig=st['n_sig'], nk=st['nknobs'],
               axb=(ab['lo_pct'] if ab else 2.0))
json.dump(dict(recorded=when, ops=ops, cap=cap), open(os.path.join(OUT, 'live_replay.json'), 'w'))
print('live_replay.json:', {k: len(v) for k, v in ops.items()}, 'recorded', when)
