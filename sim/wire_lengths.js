// How much 22 AWG solid wire the build takes, by colour, from the same routes the 3D draws (layout.js).
// node wire_lengths.js   -> prints the table, writes wire_lengths.json
const fs = require('fs'), path = require('path');
const NL = require('./netlist.js'), LY = require('./layout.js');

function defaultRoles() {
  const r = Array(24).fill('off'); r[0] = 'speaker'; r[13] = 'ear';
  r.forEach((x, i) => { if (x === 'off') r[i] = i % 3 === 0 ? 'on' : i % 7 === 2 ? 'b' : 'off'; });
  return r;
}
const out = {};
for (const [label, roles] of [['default jobs', defaultRoles()], ['14 knobs follow b', (() => { const r = Array(24).fill('on'); r[0] = 'speaker'; r[13] = 'ear'; for (let i = 1, n = 0; i < 24 && n < 14; i++) if (r[i] === 'on') { r[i] = 'b'; n++; } return r; })()]]) {
  for (const stage of ['dayone', 'full']) {
    const net = NL.buildNetlist(roles, stage), R = LY.routeAll(net), by = {}, problems = [];
    let n = 0, maxW = null;
    for (const w of net.wires) {
      const r = R.get(w.id);
      if (!r) { if (!/^(togbus)$/.test(w.id)) problems.push(`no route for ${w.id} (${w.from} -> ${w.to})`); continue; }
      if (r.pts.some(p => !isFinite(p.x + p.y + p.z))) problems.push(`bad point in ${w.id}`);
      // a disc wire must never lie on top of another disc
      if (w.disc != null && /^plate:/.test(w.from)) LY.DISC.forEach((d, j) => { if (j === w.disc) return;
        if (r.pts.some(p => p.y < LY.Y0 + 0.03 && Math.hypot(p.x - d.x, p.z - d.z) < 0.175)) problems.push(`${w.id} runs over disc ${j + 1}`); });
      const c = w.color; by[c] = by[c] || { n: 0, cm: 0, longest: 0 }; by[c].n++; by[c].cm += r.cm; by[c].longest = Math.max(by[c].longest, r.cm); n++;
      if (!maxW || r.cm > maxW.cm) maxW = { id: w.id, cm: r.cm };
    }
    out[`${stage} | ${label}`] = { wires: n, byColour: by, longest: maxW, problems };
    console.log(`\n== ${stage} | ${label}: ${n} wires, longest ${maxW.id} ${maxW.cm} cm, ${problems.length} problems`);
    problems.slice(0, 10).forEach(p => console.log('   !', p));
    let tot = 0;
    for (const [c, v] of Object.entries(by).sort((a, b) => b[1].cm - a[1].cm)) { console.log(`   ${c.padEnd(7)} ${String(v.n).padStart(3)} wires  ${(v.cm / 100).toFixed(2).padStart(6)} m  (longest ${v.longest} cm)`); tot += v.cm; }
    console.log(`   total ${(tot / 100).toFixed(2)} m`);
  }
}
fs.writeFileSync(path.join(__dirname, 'wire_lengths.json'), JSON.stringify(out, null, 1));
