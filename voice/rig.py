"""The voice rig: one output (left = speaker disc), two inputs recorded on the same sample clock: the ear disc and the room mic."""
import os, sys, time, numpy as np, sounddevice as sd
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'engine'))   # devs.py and pico.py live in engine/
from devs import OUT, find
from pico import open_port, run
SR = 48000
EAR = find(os.environ.get('PLATE_IN', 'Mic in at front panel'), False, 'WDM'); ROOM = find(os.environ.get('PLATE_ROOM', 'Lenovo FHD Webcam'), False, 'WASAPI')   # the webcam mic, placed right by the plate (USB: its own clock)
class Rig:
    def __init__(self):
        self.pico = open_port(); run(self.pico, 'alloff()')           # every disc active, no knob closed
        self.q = None; self.n = 0; self.rec = {}; self.on = False
        self.o = sd.OutputStream(device=OUT, samplerate=SR, channels=2, dtype='float32', callback=self._ocb)
        self.ie = sd.InputStream(device=EAR, samplerate=SR, channels=1, dtype='float32', callback=lambda d, f, t, s: self._icb('ear', d))
        self.ir = sd.InputStream(device=ROOM, samplerate=SR, channels=1, dtype='float32', callback=lambda d, f, t, s: self._icb('room', d))
        for s in (self.o, self.ie, self.ir): s.start()
    def _ocb(self, o, fr, ti, st):
        o[:] = 0
        if self.q is not None:
            a = self.q[self.n:self.n + fr]; o[:len(a), 0] = a; self.n += fr
    def _icb(self, k, d):
        if self.on: self.rec[k].append(d[:, 0].copy())
    def play(self, x, pre=0.3, post=0.6):
        """Play x (mono, float) on the speaker disc; return (ear, room) recordings covering it."""
        self.rec = dict(ear=[], room=[]); self.on = True; time.sleep(pre)
        self.n = 0; self.q = np.asarray(x, np.float32); time.sleep(len(x) / SR + post); self.q = None; self.on = False
        return np.concatenate(self.rec['ear']), np.concatenate(self.rec['room'])
    def close(self):
        for s in (self.o, self.ie, self.ir): s.stop()
        run(self.pico, 'alloff()'); self.pico.close()
