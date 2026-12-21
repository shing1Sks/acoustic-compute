import os, sys, types

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
for d in ('engine', 'voice'):
    p = os.path.join(ROOT, d)
    if p not in sys.path: sys.path.insert(0, p)


def stub_hardware():
    """Let the engine import without touching audio or the Pico: fake sounddevice, devs and pico modules."""
    calls = []
    sys.modules.setdefault('sounddevice', types.SimpleNamespace(OutputStream=None, InputStream=None))
    sys.modules['devs'] = types.SimpleNamespace(OUT=0, IN=0, find=lambda *a: 0)
    sys.modules['pico'] = types.SimpleNamespace(open_port=lambda: None, run=lambda s, code, timeout=30: calls.append(code) or ('', ''))
    return calls
