"""Louder through the plate: emphasis into the band the plate radiates (1.5-5 kHz) and a per-number soft limiter."""
import numpy as np
from scipy.signal import butter, sosfilt
from model import fftconv
from train import hr, SR
def emphasis(x, gain_db=24):
    """Lift 1.5-5 kHz by gain_db relative to the rest (the plate barely radiates below 1.5 kHz)."""
    sos = butter(2, [1500, 5000], 'bandpass', fs=SR, output='sos'); b = sosfilt(sos, x); g = 10 ** (gain_db / 20)
    return x + (g - 1) * b
def limit(x, drive=4.0):
    """Per-number soft limiter: lifts the quiet parts toward the peaks."""
    x = x / max(np.abs(x).max(), 1e-9); return np.tanh(drive * x) / np.tanh(drive)
def room_db(x):
    """Predicted loudness in the room (plate -> air), in dB, for a signal scaled to a 0.9 peak."""
    x = 0.9 * x / max(np.abs(x).max(), 1e-9); s = fftconv(x, hr, len(x) + len(hr)); return 10 * np.log10(np.mean(s ** 2))
