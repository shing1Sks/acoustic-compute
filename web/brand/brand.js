// The site's dark water (brand/water.js, from compute.shing.in) behind a page, rippling when the plate actually works.
// Pages call window.POOL.drop(x, y, k, dye) / .ring(x, y, dye): x, y in [-1, 1]; dye 'a' | 'b' | 'glow' | 'silver'.
import { Water, pacer } from './water.js';
const NEON = { a: '#ffd422', b: '#22d3ff', glow: '#2affd5', silver: '#d9edf1' }, ORDER = ['a', 'b', 'glow'];
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const cv = document.getElementById('water'); let water = null;
const queue = [];
function make() {
  try {
    water = new Water(cv, { tilt: 1.45, zoom: 1.5, lift: 1.0, damp: 0.99 });
    ORDER.forEach((k, i) => { water.colors[i] = rgb(NEON[k]); });
  } catch (e) { water = null; document.body.classList.add('no-webgl'); }
}
const ch = d => (d === 'silver' || !ORDER.includes(d) ? 7 : ORDER.indexOf(d));
window.POOL = {
  drop(x = 0, y = 0, k = 1, dye = 'silver') { if (water) water.drop(x, y, 0.05 + 0.03 * k, 0.05 * k, ch(dye)); },
  ring(x = 0, y = 0, dye = 'glow', R = 0.5) { if (water) water.gather(x, y, R, 0.02, ch(dye), 0.03); },
  rain(n = 6, dye = 'silver') { for (let i = 0; i < n; i++) setTimeout(() => this.drop(Math.random() * 1.6 - .8, Math.random() * 1.2 - .6, .5 + Math.random() * .6, dye), i * 90); },
};
requestAnimationFrame(() => setTimeout(make, 0));
const due = pacer(60); let shown = false, nextIdle = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!water || !due(now)) return;
  if (now > nextIdle) { nextIdle = now + 2600 + Math.random() * 2000; water.drop(Math.random() * 1.4 - .7, Math.random() * 1.0 - .5, 0.05, 0.015, 7); }   // the pool is never quite still
  if (!reduced || Math.floor(now / 100) % 2) water.step(2);
  water.render();
  if (!shown && water.ready) { shown = true; cv.classList.add('ready'); }
}
requestAnimationFrame(frame);
