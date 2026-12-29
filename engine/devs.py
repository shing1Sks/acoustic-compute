"""Find the laptop's audio devices by name (Windows): the speaker disc is on the headphone output (MME, left channel),
the ear disc on the front-panel mic input (WDM-KS). Override the names with PLATE_OUT / PLATE_IN if yours differ."""
import os
import sounddevice as sd


def find(name, out, api):
    for i, d in enumerate(sd.query_devices()):
        if name in d['name'] and api in sd.query_hostapis(d['hostapi'])['name'] and (d['max_output_channels'] if out else d['max_input_channels']) > 0: return i
    raise SystemExit('device not found: ' + name)


OUT = find(os.environ.get('PLATE_OUT', 'Headphones (Realtek'), True, os.environ.get('PLATE_OUT_API', 'MME'))   # PLATE_OUT_API=WASAPI: much lower latency
IN = find(os.environ.get('PLATE_IN', 'Mic in at front panel'), False, 'WDM')
