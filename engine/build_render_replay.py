"""Build web/replay/render_replay.json (the offline 'recorded run' of render.html) from the latest render session log.

  python build_render_replay.py [seconds=75]

Takes the longest steady stretch of frames from runs/*_render.jsonl: the plate's own outputs, as they came back."""
import glob, json, math, os, sys
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '..', 'web', 'replay'); secs = float(sys.argv[1]) if len(sys.argv) > 1 else 75
logs = sorted(glob.glob(os.path.join(HERE, 'runs', '*_render.jsonl')), key=os.path.getmtime)
if not logs: sys.exit('no render session logged yet: open web/render.html with the engine running')
fr = [json.loads(l) for l in open(logs[-1])]
fr = [f for f in fr if f['y'] and f['meta'].get('ids')]
cuts = [0] + [k for k in range(1, len(fr)) if fr[k]['ts'] - fr[k - 1]['ts'] > 5] + [len(fr)]
fr = max((fr[a:b] for a, b in zip(cuts, cuts[1:])), key=lambda seg: len(seg))   # the longest steady browser session
skip = 3 if len(fr) > 10 else 0                         # the first frames include the start-up stall
fr = fr[skip:]; t0 = fr[0]['ts']; fr = [f for f in fr if f['ts'] - t0 <= secs]
span = fr[-1]['ts'] - fr[0]['ts']                       # replies arrive unevenly; the page showed them evenly spaced, so the replay does too
for k, f in enumerate(fr): f['ts'] = t0 + k * span / max(1, len(fr) - 1)
for f in fr: f['periods'] = f['period_ms'] / (4498 / 48) if f.get('period_ms') else max(1, math.ceil((max(t for t, _ in f['clicks']) + 1) / 93.7)); f.pop('rows', None)
json.dump(dict(source=os.path.basename(logs[-1]), frames=fr), open(os.path.join(OUT, 'render_replay.json'), 'w'))
print(f"render_replay.json: {len(fr)} frames over {fr[-1]['ts'] - t0:.1f} s from {os.path.basename(logs[-1])}")
