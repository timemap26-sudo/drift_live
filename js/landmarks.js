// Simple models of landmarks that a flat satellite picture cannot show.
import * as THREE from '../vendor/three.min.js';
import { Geo } from './util.js';

const put = (world, geo, x, y, z, ry = 0) => { const m = new THREE.Mesh(geo.build(), world.mat); m.position.set(x, y, z); m.rotation.y = ry; m.castShadow = true; world.root.add(m); return m; };
/** Four-sided tapering block, `a` and `b` being the widths at the bottom and top. */
const taper = (g, a, b, h, color, y) => { const c = new THREE.CylinderGeometry(b / Math.SQRT2, a / Math.SQRT2, h, 4, 1).rotateY(Math.PI / 4).toNonIndexed(); c.computeVertexNormals(); return g.add(c, color, new THREE.Matrix4().makeTranslation(0, y + h / 2, 0)); };
/** Straight beam between two points. */
const beam = (g, a, b, w, color) => { const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p), m = new THREE.Matrix4().compose(p.add(q).multiplyScalar(.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()), new THREE.Vector3(1, 1, 1)); return g.add(new THREE.BoxGeometry(w, d.length(), w), color, m); };

/** Each builds at (x, y, z) and returns its height. */
export const MODELS = {
  taipei101(world, x, y, z) {
    const g = new Geo(), c = '#5f8f8a', d = '#3f6b68';
    taper(g, 62, 46, 113, c, 0); g.box(48, 3, 48, d, 0, 114, 0);
    for (let i = 0; i < 8; i++) { const b = 115 + i * 34; taper(g, 40, 49, 31, i % 2 ? c : '#6a9b95', b); g.box(51, 2.4, 51, d, 0, b + 32, 0); }
    taper(g, 30, 24, 34, c, 388); taper(g, 16, 10, 24, d, 422); g.cyl(1.2, 3, 62, 8, '#c9d2d6', 0, 477, 0);
    put(world, g, x, y, z); world.glow(x, y + 508, z, '#ff4040', 26); for (let i = 0; i < 8; i++) world.glow(x, y + 147 + i * 34, z, '#9fe8d8', 60);
    return 508;
  },
  eiffel(world, x, y, z) {
    const g = new Geo(), c = '#8a6a4c', leg = h => h < 57 ? 50 - h * .53 : h < 115 ? 20 - (h - 57) * .17 : Math.max(1.6, 10 * (1 - (h - 115) / 175)), H = [0, 20, 40, 57, 85, 115, 150, 190, 235, 276];
    for (let i = 0; i < H.length - 1; i++) { const a = leg(H[i]), b = leg(H[i + 1]), p = H[i], q = H[i + 1], w = Math.max(1, 6 - i * .7);
      for (const [u, v] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) { beam(g, [a * u, p, a * v], [b * u, q, b * v], w, c); if (i > 1) { beam(g, [a * u, p, a * v], [b * -v, q, b * u], w * .35, c); beam(g, [a * -v, p, a * u], [b * u, q, b * v], w * .35, c); } } }
    g.box(66, 5, 66, c, 0, 57, 0).box(38, 4, 38, c, 0, 115, 0).box(14, 6, 14, c, 0, 277, 0).cyl(.8, 2.2, 50, 6, c, 0, 304, 0);
    put(world, g, x, y, z, Math.PI / 4); for (let i = 1; i < 14; i++) world.glow(x, y + i * 22, z, '#ffc46a', 50 - i * 2);
    return 330;
  },
  arc(world, x, y, z) {
    const g = new Geo(), c = '#d8ccb4';
    for (const s of [-1, 1]) g.box(14.5, 30, 22, c, s * 15, 15, 0);
    g.box(45, 20, 22, c, 0, 39.5, 0).box(47, 2, 24, '#c7b999', 0, 31, 0).box(47, 2, 24, '#c7b999', 0, 45, 0);
    put(world, g, x, y, z, 2.0); return 50;
  },
};

/** Towers, cables and deck of the Golden Gate Bridge, round the road; `mid` is the middle of the main span. */
export function goldenGate(world, [mx, mz]) {
  const T = world.track, m = T.locate(mx, mz).s, red = '#b8432f', dark = '#93331f', W = T.limit + 2.2, g = new Geo();
  const MAIN = 640, SIDE = 343, TOP = 227, at = (s, side, y) => { const f = T.at(s, side * W); return [f.x, y, f.z]; }, deck = s => T.at(s).y;
  for (const s of [m - MAIN, m + MAIN]) {
    const f = T.at(s), M = new THREE.Matrix4().makeRotationY(f.heading).setPosition(f.x, 0, f.z), part = (w, h, d, x, y, c = red) => g.add(new THREE.BoxGeometry(w, h, d), c, new THREE.Matrix4().makeTranslation(x, y, 0).premultiply(M));
    for (const q of [-1, 1]) { part(7, 80, 13, q * W + q * 1.5, 32); part(6, 60, 11, q * W + q * 1, 100); part(5, 50, 9.5, q * W + q * .5, 154); part(4.2, 50, 8, q * W, TOP - 25); }
    for (const [y, h] of [[deck(s) + 32, 9], [deck(s) + 66, 8], [deck(s) + 98, 7], [TOP - 5, 7]]) part(W * 2, h, 6, 0, Math.min(y, TOP - 4));
    part(W * 2 + 24, 16, 34, 0, 2, '#9a958a'); world.glow(f.x, TOP + 4, f.z, '#ff3030', 16);
  }
  const mid = deck(m) + 4, cable = s => { const d = Math.abs(s - m); if (d <= MAIN) return mid + (TOP - mid) * (d / MAIN) ** 2; const t = (d - MAIN) / SIDE, e = deck(s < m ? m - MAIN - SIDE : m + MAIN + SIDE) + 1; return TOP + (e - TOP) * t - 34 * t * (1 - t); };
  const N = 64, all = MAIN + SIDE, step = all * 2 / N / 2;
  for (const q of [-1, 1]) for (let s = m - all; s < m + all - .1; s += step) { beam(g, at(s, q, cable(s)), at(s + step, q, cable(s + step)), 1.1, red); const y = deck(s), c = cable(s); if (c - y > 2) beam(g, at(s, q, y - 1), at(s, q, c), .22, red); }
  put(world, g, 0, 0, 0);
  // Stiffening truss and railing along the whole crossing.
  const from = Math.round((m - all - 250) / T.ds), to = Math.round((m + all + 130) / T.ds), paint = (c, k, j) => c.set(k % 4 < 1 ? dark : red).multiplyScalar(j ? 1 : .9);
  for (const q of [-1, 1]) for (const rail of [[[W - .8, .05], [W - .2, .05], [W - .2, 1.3], [W, 1.3], [W, -7.6], [W - 1, -7.6]]]) {
    const r = new THREE.Mesh(world.ribbon(rail.map(([a, h]) => [q * a, h]), { from, to, color: paint }), world.matD); r.castShadow = true; world.root.add(r);
  }
  for (let s = m - all; s < m + all; s += 45) for (const q of [-1, 1]) { const f = T.at(s, q * (W - .5)); world.glow(f.x, f.y + 8, f.z, '#ffb45c', 9); }
}
