import * as THREE from '../vendor/three.min.js';
import { Ground, tileBox, tileAt, unpackHeights } from './geo.js';

export const CREDIT = '衛星影像 © Esri, Maxar, Earthstar Geographics, GIS User Community｜道路 © OpenStreetMap contributors｜地形 AWS Terrain Tiles';
// blankTile=false makes the server answer 404 where it has no close-up picture.
const URL_OF = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`;
const TOP = 12, DEEP = 19, BUSY = 10;

const grids = new Map();
/** Fetches the height grid of a road once. */
export async function loadHeights(def) {
  if (!grids.has(def.id)) {
    const r = await fetch(new URL(`../maps/${def.id}.bin`, import.meta.url)); if (!r.ok) throw Error('maps ' + r.status);
    const raw = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    grids.set(def.id, unpackHeights(raw, def.map.nx, def.map.nz));
  }
  return grids.get(def.id);
}

/** Satellite pictures laid over the terrain, sharper the closer they are. */
export class Satellite {
  constructor(track, heights, aniso) {
    this.map = track.def.map; this.ground = new Ground(track, heights); this.aniso = aniso;
    this.root = new THREE.Group(); this.nodes = new Map(); this.queue = []; this.loading = 0; this.good = 0; this.bad = 0; this.detail = .9; this.next = 0;
    const m = this.map, [ax, ay] = tileAt(m, TOP, m.x0, m.z0), [bx, by] = tileAt(m, TOP, m.x0 + m.nx * m.cell, m.z0 + m.nz * m.cell);
    this.tops = []; for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) this.tops.push(this.#node(TOP, x, y));
    this.plain = new THREE.MeshLambertMaterial({ color: '#6d7a5c' });
  }
  /** True when no picture at all could be fetched. */
  get failed() { return this.bad >= 3 && !this.good; }

  #node(z, x, y) {
    const key = `${z}/${x}/${y}`; let n = this.nodes.get(key);
    if (!n) { const b = tileBox(this.map, z, x, y); n = { key, z, x, y, state: 'new', bx: b.x, bz: b.z, size: b.size }; this.nodes.set(key, n); }
    n.used = this.now; return n;
  }
  #kids(n) { return [0, 1, 2, 3].map(i => this.#node(n.z + 1, n.x * 2 + (i & 1), n.y * 2 + (i >> 1))); }
  #ask(n, d) { n.want = this.now; n.rank = d / n.size + (n.z === TOP ? -1e6 : 0); if (n.state === 'new') { n.state = 'queued'; this.queue.push(n); } }

  /** Picks the tiles to show from where the camera is. */
  update(cam, now) {
    if (now < this.next) return; this.next = now + .15; this.now = now;
    const show = new Set(), m = this.map;
    const far = n => Math.hypot(Math.max(n.bx - cam.x, 0, cam.x - n.bx - n.size), Math.max(n.bz - cam.z, 0, cam.z - n.bz - n.size));
    const visit = n => {
      const d = far(n);
      this.#ask(n, d);
      if (n.z < DEEP && !n.end && d < n.size * this.detail && (n.state === 'ready' || n.state === 'none')) {
        const kids = this.#kids(n).filter(k => this.#overlaps(k, m)); let ok = true;
        for (const k of kids) { this.#ask(k, far(k)); if (k.state === 'none') n.end = true; if (k.state !== 'ready') ok = false; }
        if (ok) { kids.forEach(visit); return; }
      }
      show.add(n);
    };
    for (const n of this.tops) { n.used = now; visit(n); }
    for (const n of this.nodes.values()) {
      const on = show.has(n);
      if (on && !n.mesh && n.state !== 'none') this.#build(n);
      if (n.mesh) n.mesh.visible = on;
      if (!on && n.z > TOP && now - n.used > 12) { this.#drop(n); this.nodes.delete(n.key); }
    }
    this.queue = this.queue.filter(n => this.nodes.get(n.key) === n && (n.want === now || (n.state = 'new', false)));
    this.queue.sort((a, b) => a.rank - b.rank);
    this.#pump();
  }
  #overlaps(n, m) { return n.bx < m.x0 + m.nx * m.cell && n.bx + n.size > m.x0 && n.bz < m.z0 + m.nz * m.cell && n.bz + n.size > m.z0; }

  #pump() {
    while (this.loading < BUSY && this.queue.length && !this.gone) {
      const n = this.queue.shift(); n.state = 'loading'; this.loading++;
      const img = new Image(); img.crossOrigin = 'anonymous'; img.src = URL_OF(n.z, n.x, n.y);
      img.decode().then(() => {
        this.good++; if (this.gone || this.nodes.get(n.key) !== n) return;
        const t = n.tex = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = this.aniso; t.needsUpdate = true;
        n.state = 'ready'; if (n.mesh) this.#paint(n);
      }, () => {
        this.bad++;
        // A tile can fail because it does not exist or because the connection dropped: try a few times.
        n.tries = (n.tries || 0) + 1; n.state = n.tries < 3 ? 'wait' : 'none'; if (n.state === 'wait') setTimeout(() => { if (n.state === 'wait') n.state = 'new'; }, 1500 * n.tries);
      }).finally(() => { this.loading--; this.#pump(); });
    }
  }
  #paint(n) { n.mesh.material = new THREE.MeshLambertMaterial({ map: n.tex, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }); }

  #build(n) {
    const N = n.z < 15 ? 32 : 16, c = n.size / N, R = N + 3, pos = [], nor = [], uv = [], idx = [], G = this.ground, h = (a, b) => G.height(n.bx + a * c, n.bz + b * c, c);
    const H = []; for (let b = -1; b <= N + 1; b++) for (let a = -1; a <= N + 1; a++) H.push(h(a, b));
    // The outer ring hangs down as a skirt and hides cracks between coarse and fine tiles.
    for (let b = -1; b <= N + 1; b++) for (let a = -1; a <= N + 1; a++) {
      const p = Math.max(0, Math.min(N, a)), q = Math.max(0, Math.min(N, b)), o = (q + 1) * R + p + 1, skirt = p !== a || q !== b;
      pos.push(p * c, H[o] - (skirt ? 1 + c * .5 : 0), q * c); uv.push(p / N, 1 - q / N);
      const x = H[o - 1] - H[o + 1], z = H[o - R] - H[o + R], up = 6 * c, l = Math.hypot(x, up, z); nor.push(x / l, up / l, z / l);   // softened: the pictures already hold real shadows
    }
    for (let b = 0; b < R - 1; b++) for (let a = 0; a < R - 1; a++) { const i = b * R + a; idx.push(i, i + R, i + 1, i + 1, i + R, i + R + 1); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    n.mesh = new THREE.Mesh(g, this.plain); n.mesh.position.set(n.bx, 0, n.bz); n.mesh.receiveShadow = true; this.root.add(n.mesh);
    if (n.tex) this.#paint(n);
  }
  #drop(n) { if (n.mesh) { n.mesh.removeFromParent(); n.mesh.geometry.dispose(); if (n.mesh.material !== this.plain) n.mesh.material.dispose(); } n.tex?.dispose(); n.mesh = n.tex = null; }
  dispose() { this.gone = true; for (const n of this.nodes.values()) this.#drop(n); this.nodes.clear(); this.plain.dispose(); this.root.removeFromParent(); }
}
