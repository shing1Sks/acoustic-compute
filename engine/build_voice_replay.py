"""Record the plate saying one to ten (engine op "say", live) into web/replay/voice_replay.json: the voice page's recorded run.
  python build_voice_replay.py      (the engine must be running)"""
import json, threading, time, urllib.request, os
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, '..', 'web', 'replay'); evs = []; done = threading.Event()
def listen():
    with urllib.request.urlopen('http://127.0.0.1:8795/events', timeout=300) as r:
        for line in r:
            line = line.decode().strip()
            if not line.startswith('data:'): continue
            d = json.loads(line[5:]); d['t'] = time.time()
            if d['type'].startswith('say'): evs.append(d)
            if d['type'] == 'busy' and d.get('op') is None and evs: done.set(); return
threading.Thread(target=listen, daemon=True).start(); time.sleep(1)
urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:8795/cmd', data=json.dumps(dict(op='say', words=list(range(1, 11)))).encode(), method='POST'))
done.wait(300); words = {}
for k, e in enumerate(evs):
    e['dt'] = 0.0 if e['type'] == 'say_start' else round(e['t'] - evs[k - 1]['t'], 3)
    words.setdefault(e['word'], []).append({x: v for x, v in e.items() if x not in ('t', 'ts')})
json.dump(dict(recorded=time.strftime('%Y-%m-%d %H:%M'), words=words), open(os.path.join(OUT, 'voice_replay.json'), 'w'))
print('voice_replay.json:', {w: [e['type'][4:] for e in v] for w, v in list(words.items())[:2]}, len(words), 'words')
