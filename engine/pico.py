"""Tiny raw-REPL client for the plate Pico (COM5, or set PLATE_PICO_PORT). Usage:
  python pico.py exec "print(1)"        run code, print its output
  python pico.py put local.py main.py   write a file onto the Pico
  python pico.py reset                  soft reset (runs main.py)
"""
import os, sys, time, serial

PORT = os.environ.get('PLATE_PICO_PORT', 'COM5')       # the Pico's USB serial port


def open_port():
    s = serial.Serial(PORT, 115200, timeout=0.2)
    s.write(b'\r\x03\x03'); time.sleep(0.2); s.read_all()
    s.write(b'\x01'); time.sleep(0.2)                     # raw REPL
    got = s.read_all()
    if b'raw REPL' not in got:
        s.write(b'\x02\r\x03\x03\x01'); time.sleep(0.4); got = s.read_all()
        if b'raw REPL' not in got: raise RuntimeError('no raw REPL: %r' % got)
    return s


def run(s, code, timeout=30):
    s.write(code.encode() + b'\x04')
    buf = b''; t0 = time.time()
    while time.time() - t0 < timeout:
        buf += s.read_all()
        if buf.count(b'\x04') >= 2 and buf.endswith(b'>'): break
        time.sleep(0.02)
    if not buf.startswith(b'OK'): raise RuntimeError('bad reply %r' % buf[:200])
    out, err = buf[2:].split(b'\x04')[:2]
    return out.decode(errors='replace'), err.decode(errors='replace')


if __name__ == '__main__':
    cmd = sys.argv[1]
    s = open_port()
    try:
        if cmd == 'exec':
            out, err = run(s, sys.argv[2], timeout=float(sys.argv[3]) if len(sys.argv) > 3 else 30)
            print(out, end=''); print(err, end='', file=sys.stderr)
        elif cmd == 'put':
            data = open(sys.argv[2], 'rb').read()
            run(s, "f=open(%r,'wb')" % sys.argv[3])
            for i in range(0, len(data), 256): run(s, 'f.write(%r)' % data[i:i + 256])
            out, err = run(s, "f.close();import os;print(os.stat(%r)[6])" % sys.argv[3])
            print('wrote', out.strip(), 'bytes', err)
        elif cmd == 'reset':
            s.write(b'\x02\x04'); time.sleep(1.5); print(s.read_all().decode(errors='replace')[-300:])
    finally:
        s.close()
