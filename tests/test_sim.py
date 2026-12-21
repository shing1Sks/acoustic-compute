"""The build checks in sim/ (node): the netlist audit, the route check and the build-order check.
ngspice runs are included when NGSPICE points at ngspice's console binary (or ngspice_con is on PATH)."""
import json, os, shutil, subprocess
import pytest
from conftest import ROOT

SIM = os.path.join(ROOT, 'sim')
NODE = shutil.which('node')
HAS_SPICE = bool(shutil.which(os.environ.get('NGSPICE', 'ngspice_con')))
pytestmark = pytest.mark.skipif(not NODE, reason='node is not installed')


def run(script, timeout=600):
    p = subprocess.run([NODE, script], cwd=SIM, capture_output=True, text=True, timeout=timeout)
    assert p.returncode == 0, p.stderr[-2000:]
    return p.stdout


def test_check_build():
    run('check_build.js')
    rep = json.load(open(os.path.join(SIM, 'check_report.json'), encoding='utf-8'))
    for key, r in rep.items():
        assert not r.get('errors'), (key, r['errors'][:5])
        if HAS_SPICE: assert not r['opProblems'], (key, r['opProblems'][:5])


def test_wire_routes():
    run('wire_lengths.js')
    rep = json.load(open(os.path.join(SIM, 'wire_lengths.json'), encoding='utf-8'))
    for key, r in rep.items(): assert not r['problems'], (key, r['problems'][:5])


@pytest.mark.slow
def test_check_steps():
    run('check_steps.js')
    rep = json.load(open(os.path.join(SIM, 'check_steps.json'), encoding='utf-8'))
    for key, c in rep['checkpoints'].items(): assert not c['wiringErrors'], (key, c['wiringErrors'][:5])
    assert not rep['layering']['goesUnder']
