# plate firmware 1 (MicroPython on the Raspberry Pi Pico). Install: python engine/pico.py put firmware/main.py main.py
# Holds every knob switch OPEN at power-up; the laptop flips them over USB through the raw REPL:
#   s(gp, 1) closes the switch driven by GPIO gp, s(gp, 0) opens it, alloff() opens all,
#   sync(ms) counts the clicks the laptop plays, as seen on GP26 (the frame-sync tap).
# The engine (engine/plate_engine.py) calls alloff() and then sets all 24 pins at once by writing the GPIO registers.
from machine import Pin, ADC
import time

FW = 'plate-fw 1'
Pin(23, Pin.OUT, value=1)   # the Pico's regulator in low-ripple (PWM) mode: less hash on the 3.3 V that feeds the mid rail

# the 24 switch control pins (netlist.js GP_TABLE): GP0-GP22 and GP27. GP26 = sync in, GP28 spare.
GPS = tuple(range(23)) + (27,)
P = {g: Pin(g, Pin.OUT, value=0) for g in GPS}


def s(g, v):
    P[g].value(1 if v else 0)


def alloff():
    for p in P.values():
        p.value(0)


_adc = ADC(26)


def adc():
    return _adc.read_u16()


def sync(ms=4000, thr=3000, gap_ms=20):
    # count clicks on GP26: a click = the reading leaves the resting level by more than thr (of 65535 = 3.3 V)
    mid = sum(_adc.read_u16() for _ in range(64)) // 64
    t0 = time.ticks_ms()
    n, last, peak = 0, time.ticks_add(t0, -1000), 0
    while time.ticks_diff(time.ticks_ms(), t0) < ms:
        v = _adc.read_u16() - mid
        if v < 0:
            v = -v
        if v > peak:
            peak = v
        if v > thr:
            t = time.ticks_ms()
            if time.ticks_diff(t, last) > gap_ms:
                n += 1
                last = t
    print(n, mid, peak)


print(FW, 'ready')
