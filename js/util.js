import * as THREE from '../vendor/three.min.js';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (x, y) => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
export function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hash(xi, yi), hash(xi + 1, yi), u), lerp(hash(xi, yi + 1), hash(xi + 1, yi + 1), u), v);
}
export function fbm(x, y, oct = 4) {
  let s = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { s += a * noise(x, y); n += a; a *= 0.5; x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; }
  return s / n;
}

export function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (opts.repeat !== false) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (!opts.linear) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = opts.aniso ?? 4;
  return t;
}

/** Tileable cloud noise in one 8-bit canvas: used by sky, water and ground detail. */
let cloudTex;
export function noiseTexture() {
  if (cloudTex) return cloudTex;
  const S = 256;
  const tile = (x, y, p, seed) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const H = (a, b) => hash(((a % p) + p) % p + seed, ((b % p) + p) % p + seed * 3);
    return lerp(lerp(H(xi, yi), H(xi + 1, yi), u), lerp(H(xi, yi + 1), H(xi + 1, yi + 1), u), v);
  };
  cloudTex = canvasTex(S, S, g => {
    const im = g.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let a = 0, b = 0, amp = 0.5, n = 0;
      for (let o = 0; o < 5; o++) {
        const p = 4 << o;
        a += amp * tile(x / S * p, y / S * p, p, 11 + o); b += amp * tile(x / S * p, y / S * p, p, 71 + o); n += amp; amp *= 0.55;
      }
      const i = (y * S + x) * 4;
      im.data[i] = a / n * 255; im.data[i + 1] = b / n * 255; im.data[i + 2] = hash(x, y) * 255; im.data[i + 3] = 255;
    }
    g.putImageData(im, 0, 0);
  }, { linear: true });
  return cloudTex;
}

let glow;
export function glowTexture() {
  return glow ||= canvasTex(128, 128, g => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,.55)');
    r.addColorStop(0.5, 'rgba(255,255,255,.13)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }, { repeat: false });
}

const M = new THREE.Matrix4(), E = new THREE.Euler(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), SC = new THREE.Vector3();
export function trs(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(V.set(x, y, z).clone(), Q.setFromEuler(E.set(rx, ry, rz)).clone(), SC.set(sx, sy, sz).clone());
}

/** Collects primitives into one vertex-coloured mesh. */
export class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; }
  add(geo, color, m = null) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (m) g.applyMatrix4(m);
    const p = g.attributes.position.array, n = g.attributes.normal.array, col = new THREE.Color();
    if (typeof color !== 'function') col.set(color);
    for (let i = 0; i < p.length; i += 3) {
      if (typeof color === 'function') color(col, p[i], p[i + 1], p[i + 2]);
      this.p.push(p[i], p[i + 1], p[i + 2]); this.n.push(n[i], n[i + 1], n[i + 2]); this.c.push(col.r, col.g, col.b);
    }
    return this;
  }
  box(w, h, d, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { return this.add(new THREE.BoxGeometry(w, h, d), color, trs(x, y, z, rx, ry, rz)); }
  cyl(r1, r2, h, seg, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { return this.add(new THREE.CylinderGeometry(r1, r2, h, seg), color, trs(x, y, z, rx, ry, rz)); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    return g;
  }
}

/** Places many copies of a geometry, split into map tiles so off-screen ones are culled. */
export function scatter(parent, geo, mat, items, { cast = true, receive = false, tile = 260 } = {}) {
  const tiles = new Map();
  for (const it of items) {
    const k = Math.floor(it.x / tile) + ',' + Math.floor(it.z / tile);
    if (!tiles.has(k)) tiles.set(k, []);
    tiles.get(k).push(it);
  }
  const col = new THREE.Color();
  for (const list of tiles.values()) {
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((o, i) => {
      M.compose(V.set(o.x, o.y, o.z), Q.setFromEuler(E.set(o.rx || 0, o.ry || 0, o.rz || 0)), SC.set(o.sx ?? o.s ?? 1, o.sy ?? o.s ?? 1, o.sz ?? o.s ?? 1));
      im.setMatrixAt(i, M);
      if (o.color) im.setColorAt(i, col.set(o.color));
    });
    im.castShadow = cast; im.receiveShadow = receive;
    im.computeBoundingSphere();
    parent.add(im);
  }
}
