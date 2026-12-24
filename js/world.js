import * as THREE from '../vendor/three.min.js';
import { Geo, trs, scatter, canvasTex, noiseTexture, glowTexture, fbm, noise, rng, clamp, lerp, smooth } from './util.js';
import { TIMES, sunDir, makeSky, makeWater } from './sky.js';
import { Satellite } from './satellite.js';
import { place } from './geo.js';
import { MODELS, goldenGate } from './landmarks.js';

const WATER = { coast: 0, mountain: -9, city: -1.6 };

export class World {
  /** heights: the ground of a real road, from loadHeights(); left out for the built-in tracks. */
  constructor(scene, renderer, track, timeId, heights = null) {
    this.scene = scene; this.track = track; this.id = track.def.id; this.timeId = timeId;
    const t = this.t = TIMES[timeId];
    this.root = new THREE.Group(); scene.add(this.root);
    this.rand = rng(track.def.id.length * 977 + 5);
    this.anim = [];
    this.glows = [];
    this.pools = [];
    this.lit = t.lamps;
    this.mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.matD = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });

    renderer.toneMappingExposure = t.exposure;
    scene.fog = new THREE.FogExp2(t.fog, heights ? t.fogD * .25 : t.fogD);
    this.sky = makeSky(t); this.root.add(this.sky);

    // Reflections for the car paint, baked from the sky.
    const pm = new THREE.PMREMGenerator(renderer), es = new THREE.Scene();
    const sk = makeSky(t); es.add(sk);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(900, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: t.hemiG.clone().multiplyScalar(.45), fog: false }));
    floor.position.y = -20; es.add(floor);
    this.envRT = pm.fromScene(es, 0.02, .1, 2000); pm.dispose(); sk.geometry.dispose();
    this.env = this.envRT.texture;

    this.hemi = new THREE.HemisphereLight(t.hemiS, t.hemiG, t.hemiI); this.root.add(this.hemi);
    this.sunDir = sunDir(t);
    this.sun = new THREE.DirectionalLight(t.sun, t.sunI);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const c = this.sun.shadow.camera; c.left = c.bottom = -62; c.right = c.top = 62; c.near = 10; c.far = 420;
    this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.06; this.sun.shadow.radius = 2.5;
    this.root.add(this.sun, this.sun.target);

    if (heights) this.buildReal(heights, renderer); else this.buildTrack();
    this.flushGlows();
  }

  /** A real road on satellite pictures. */
  buildReal(heights, renderer) {
    const T = this.track;
    this.sat = new Satellite(T, heights, Math.min(8, renderer.capabilities.getMaxAnisotropy())); this.root.add(this.sat.root);
    this.buildRealRoad(); this.buildBarriers(); this.buildSigns();
    this.buildStart(T.start, `${T.def.name}  ${T.def.en}`); this.buildStart(T.start + T.run, '終點  FINISH');
    if (T.def.bridge) goldenGate(this, T.def.bridge);
    this.buildSights();
  }

  /** Name boards floating over the landmarks, and models of the ones that stand tall. */
  buildSights() {
    const T = this.track; this.sights = [];
    for (const [name, lon, lat, about, model] of T.def.sights) {
      const { x, z } = place(T.def.map, lon, lat), y = this.sat.ground.height(x, z), near = T.locate(x, z), far = Math.hypot(x - near.x, z - near.z);
      const top = model ? MODELS[model](this, x, y, z) : 0, up = Math.max(top + 14, 34 + far * .05);
      const tex = canvasTex(512, 128, (g, W, H) => {
        g.font = '700 58px "PingFang TC","Noto Sans TC",sans-serif'; const w = Math.min(W - 8, g.measureText(name).width + 60);
        g.fillStyle = 'rgba(16,20,24,.82)'; g.beginPath(); g.roundRect((W - w) / 2, 8, w, 92, 16); g.fill();
        g.beginPath(); g.moveTo(W / 2 - 14, 99); g.lineTo(W / 2 + 14, 99); g.lineTo(W / 2, 124); g.fill();
        g.fillStyle = '#ffd23e'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(name, W / 2, 56, W - 40);
      }, { repeat: false });
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, transparent: true, depthTest: false, fog: false, toneMapped: false }));
      m.center.set(.5, 0); m.scale.set(.26, .065, 1); m.position.set(x, y + up, z); m.renderOrder = 5; this.root.add(m);
      if (!model) { const pole = new THREE.Mesh(new THREE.CylinderGeometry(.35, .35, up, 6).translate(0, up / 2, 0), new THREE.MeshBasicMaterial({ color: '#ffd23e' })); pole.position.set(x, y, z); this.root.add(pole); }
      this.sights.push({ name, about, x, y, z, s: near.s, far, board: m });
    }
    this.sights.sort((a, b) => a.s - b.s);
  }

  buildTrack() {
    this.buildField();
    this.buildTerrain();
    this.buildRoad();
    this.buildBarriers();
    this.buildSigns();
    this[this.id]();
    this.buildLamps();
    this.buildStart();
  }

  // ---------- ground ----------
  buildField() {
    const T = this.track, m = 330;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < T.n; i++) { x0 = Math.min(x0, T.x[i]); x1 = Math.max(x1, T.x[i]); z0 = Math.min(z0, T.z[i]); z1 = Math.max(z1, T.z[i]); }
    x0 -= m; x1 += m; z0 -= m; z1 += m;
    const cell = 6, nx = Math.ceil((x1 - x0) / cell) + 1, nz = Math.ceil((z1 - z0) / cell) + 1;
    Object.assign(this, { x0, z0, cell, nx, nz, w: (nx - 1) * cell, d: (nz - 1) * cell });
    this.h = new Float32Array(nx * nz); this.dist = new Float32Array(nx * nz);
    let area = 0;
    for (let i = 0; i < T.n; i++) { const j = (i + 1) % T.n; area += T.x[i] * T.z[j] - T.x[j] * T.z[i]; }
    const leftIsInside = area < 0;   // left normal is (tz, -tx)
    const f = this[this.id + 'Height'].bind(this);
    for (let b = 0; b < nz; b++) for (let a = 0; a < nx; a++) {
      const x = x0 + a * cell, z = z0 + b * cell;
      let bd = 1e18, bi = 0, ws = 0, hs = 0;
      for (let i = 0; i < T.n; i += 3) {
        const q = (x - T.x[i]) ** 2 + (z - T.z[i]) ** 2 + 1;
        if (q < bd) { bd = q; bi = i; }
        const w = 1 / (q * q); ws += w; hs += w * T.y[i];
      }
      for (let k = bi - 2; k <= bi + 2; k++) { const i = (k + T.n) % T.n, q = (x - T.x[i]) ** 2 + (z - T.z[i]) ** 2; if (q < bd) { bd = q; bi = i; } }
      const d = Math.sqrt(bd), lat = (x - T.x[bi]) * T.tz[bi] - (z - T.z[bi]) * T.tx[bi];
      const inside = (lat > 0) === leftIsInside;
      const road = T.y[bi], e = d - T.limit;
      const nat = f(x, z, Math.max(0, e), lerp(road, hs / ws, smooth(0, 40, e)), inside);
      const k = smooth(5, 17, e);
      const o = b * nx + a;
      this.h[o] = lerp(road - 1.1 - Math.abs(T.bank[bi]) * T.limit * smooth(12, 0, e), nat, k);
      this.dist[o] = inside ? -e : e;
    }
  }

  sample(arr, x, z) {
    const u = clamp((x - this.x0) / this.cell, 0, this.nx - 1.001), v = clamp((z - this.z0) / this.cell, 0, this.nz - 1.001);
    const a = Math.floor(u), b = Math.floor(v), f = u - a, g = v - b, o = b * this.nx + a;
    return lerp(lerp(arr[o], arr[o + 1], f), lerp(arr[o + this.nx], arr[o + this.nx + 1], f), g);
  }
  ground(x, z) { return this.sample(this.h, x, z); }
  /** Distance outside the barrier; negative inside the loop. */
  edge(x, z) { return this.sample(this.dist, x, z); }

  coastHeight(x, z, e, hr, inside) {
    if (inside) return hr + smooth(8, 150, e) * (14 + 62 * fbm(x * .0075 + 3, z * .0075)) - 1 + fbm(x * .04, z * .04) * 3;
    const wO = 20 + 62 * Math.pow(fbm(x * .006 + 40, z * .006 + 8, 3), 1.6);
    const t = smooth(4, wO, e);
    let h = hr * (1 - t) + (1.3 - Math.max(0, e - wO) * .062) * t + (fbm(x * .07, z * .07) - .5) * 5 * t * (1 - t) * 4;
    for (const [ix, iz, r, ht] of [[520, -330, 55, 34], [-520, 60, 48, 30], [120, 470, 70, 40], [-60, -540, 42, 26], [560, 330, 40, 22]]) {
      const q = Math.hypot(x - ix, z - iz) / r + (fbm(x * .03, z * .03) - .5) * .5;
      if (q < 1.5) h = Math.max(h, -14 + (ht + 14) * smooth(1.5, .1, q));
    }
    return Math.max(h, -14);
  }
  mountainHeight(x, z, e, hr, inside) {
    const n = fbm(x * .0052 + 7, z * .0052 + 2, 5), r = 1 - Math.abs(fbm(x * .009 + 30, z * .009, 3) * 2 - 1);
    const up = inside ? (n - .42) * 85 : (n - .47) * 150 + (r - .6) * 40;
    return hr * (inside ? 1 : 1 - smooth(60, 300, e) * .55) + smooth(2, 120, e) * up + (fbm(x * .05, z * .05) - .45) * 7 * smooth(4, 20, e);
  }
  circuitHeight(x, z, e, hr) {
    const far = smooth(120, 320, e);
    return hr - .5 + (fbm(x * .009, z * .009) - .45) * 13 * smooth(25, 130, e) + far * 14 * fbm(x * .006 + 9, z * .006);
  }
  cityHeight(x, z, e, hr, inside) {
    if (inside) return hr - .2;
    return lerp(hr - .2, -12, smooth(88, 100, e));
  }

  buildTerrain() {
    const { nx, nz, cell, x0, z0 } = this, id = this.id;
    const g = new THREE.BufferGeometry(), pos = new Float32Array(nx * nz * 3), col = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
    const C = h => new THREE.Color(h), c = new THREE.Color();
    const pal = {
      coast: { a: C('#7fa648'), b: C('#a9b35a'), rock: C('#cbb698'), sand: C('#f2dfb0'), dry: C('#c9b86f') },
      mountain: { a: C('#8c9a48'), b: C('#c08e44'), rock: C('#958b83'), sand: C('#a39873'), dry: C('#cc7434') },
      circuit: { a: C('#5e9a3e'), b: C('#7db04c'), rock: C('#a0906c'), sand: C('#d8c48e'), dry: C('#93b055') },
      city: { a: C('#4b4f59'), b: C('#565b66'), rock: C('#50545e'), sand: C('#555a64'), dry: C('#4f535d') },
    }[id];
    const H = (a, b) => this.h[clamp(b, 0, nz - 1) * nx + clamp(a, 0, nx - 1)];
    const wy = WATER[id] ?? -99;
    for (let b = 0; b < nz; b++) for (let a = 0; a < nx; a++) {
      const i = b * nx + a, x = x0 + a * cell, z = z0 + b * cell, y = this.h[i];
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; uv[i * 2] = x / 21; uv[i * 2 + 1] = z / 21;
      const sl = Math.hypot(H(a + 1, b) - H(a - 1, b), H(a, b + 1) - H(a, b - 1)) / (2 * cell);
      const n = noise(x * .025, z * .025), n2 = fbm(x * .011 + 50, z * .011, 3);
      c.copy(pal.a).lerp(pal.b, n).lerp(pal.dry, smooth(.5, .72, n2) * .75);
      c.lerp(pal.rock, smooth(.55, .95, sl + n * .12));
      if (id === 'coast' || id === 'mountain') c.lerp(pal.sand, 1 - smooth(wy + 1.2, wy + 2.6, y + n * .6));
      if (id === 'coast' && y < 0) c.multiplyScalar(lerp(1, .55, clamp(-y / 10, 0, 1)));
      c.multiplyScalar(.88 + noise(x * .11, z * .11) * .24);
      c.toArray(col, i * 3);
    }
    const idx = new Uint32Array((nx - 1) * (nz - 1) * 6); let o = 0;
    for (let b = 0; b < nz - 1; b++) for (let a = 0; a < nx - 1; a++) {
      const i = b * nx + a; idx[o++] = i; idx[o++] = i + nx; idx[o++] = i + 1; idx[o++] = i + 1; idx[o++] = i + nx; idx[o++] = i + nx + 1;
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeVertexNormals();
    this.detail = canvasTex(256, 256, k => {
      k.fillStyle = '#e6e6e6'; k.fillRect(0, 0, 256, 256);
      const r = rng(4);
      for (let i = 0; i < 2600; i++) {
        const v = 190 + r() * 65 | 0; k.strokeStyle = `rgba(${v},${v},${v},.7)`; k.lineWidth = 1 + r();
        const x = r() * 256, y = r() * 256; k.beginPath(); k.moveTo(x, y); k.lineTo(x + (r() - .5) * 5, y - 3 - r() * 7); k.stroke();
      }
    });
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, map: this.detail }));
    m.receiveShadow = true; this.root.add(m);

    if (id in WATER) {
      const S = 256, data = new Uint8Array(S * S * 4);
      for (let b = 0; b < S; b++) for (let a = 0; a < S; a++) {
        const y = this.ground(x0 + (a + .5) / S * this.w, z0 + (b + .5) / S * this.d), e = (b * S + a) * 4;
        let dep = clamp((wy - y) / 14, 0, 1);
        const edge = Math.min(a, b, S - 1 - a, S - 1 - b) / 14; dep = lerp(id === 'mountain' ? dep : 1, dep, clamp(edge, 0, 1));
        data[e] = dep * 255; data[e + 3] = 255;
      }
      const tex = new THREE.DataTexture(data, S, S); tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
      this.water = makeWater(this.t, wy, tex, [x0, z0, this.w, this.d]); this.root.add(this.water);
    }
  }

  // ---------- road ----------
  /** Extrudes a cross-section [[lateral, height], ...] along the lap. */
  ribbon(profile, { color, uv = null, from = 0, to = this.track.open ? this.track.n - 1 : this.track.n, keep = null, flip = false } = {}) {
    const T = this.track, m = profile.length, pos = [], col = [], uvs = [], idx = [], c = new THREE.Color();
    for (let k = from; k <= to; k++) {
      const i = k % T.n, bank = T.bank[i];
      profile.forEach(([lat, h], j) => {
        pos.push(T.x[i] + T.tz[i] * lat, T.y[i] - bank * clamp(lat, -T.limit, T.limit) + h, T.z[i] - T.tx[i] * lat);
        color(c, k, j, i); col.push(c.r, c.g, c.b);
        if (uv) uvs.push(...uv(k, j, i));
      });
      if (k < to && (!keep || keep(i))) for (let j = 0; j < m - 1; j++) {
        const a = (k - from) * m + j, b = a + 1, d = a + m, e = d + 1;
        flip ? idx.push(a, b, d, b, e, d) : idx.push(a, d, b, b, d, e);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  buildRealRoad() {
    const T = this.track, hw = T.hw, kind = T.def.lanes, reps = Math.round(T.length / 24), vs = reps / T.n;
    const tex = canvasTex(512, 1024, (g, W, H) => {
      g.fillStyle = kind === 'freeway' ? '#77777a' : '#58595d'; g.fillRect(0, 0, W, H);
      const r = rng(9), px = W / (hw * 2);
      for (let i = 0; i < 26000; i++) { const v = r() < .5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${.03 + r() * .06})`; g.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r() * 3); }
      // x is metres from the middle, + to the driver's left
      const line = (x, w, col, dash) => { g.fillStyle = col; const X = (x + hw) * px - w * px / 2; if (dash) for (const y of [0, H / 2]) g.fillRect(X, y + 40, w * px, H * .17); else g.fillRect(X, 0, w * px, H); };
      const white = 'rgba(240,240,235,.92)', yel = 'rgba(245,184,46,.95)';
      line(-hw + .45, .17, white); line(hw - .45, .17, kind === 'freeway' ? yel : white);
      if (kind === 'freeway') for (const x of [-hw * .5, 0, hw * .5]) line(x, .15, white, true);
      else { line(-.16, .13, yel); line(.16, .13, yel); if (kind === 'four') for (const x of [-hw * .5, hw * .5]) line(x, .12, white, true); }
    }, { aniso: 8 });
    const n = 6, prof = Array.from({ length: n + 1 }, (_, j) => [-hw + 2 * hw * j / n, 0]);
    const road = new THREE.Mesh(this.ribbon(prof, { color: c => c.set('#ffffff'), uv: (k, j) => [j / n, k * vs] }), new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: .88, envMap: this.env, envMapIntensity: .35 }));
    road.receiveShadow = true; this.root.add(road);
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(this.ribbon([[s * hw, -.01], [s * (T.limit + .5), -.05], [s * (T.limit + 1.6), -.6], [s * (T.limit + 2), -2.4]], { flip: s < 0, color: (c, k, j) => c.set('#8d8a80').multiplyScalar(.85 + .25 * noise(k * .4, j * 3 + s)) }), this.mat);
      m.receiveShadow = true; this.root.add(m);
    }
  }

  buildRoad() {
    const T = this.track, id = this.id, hw = T.hw, V = T.limit;
    const reps = Math.round(T.length / 16), vs = reps / T.n;
    const base = { coast: '#4d5056', mountain: '#43454a', circuit: '#484b52', city: '#3a3d46' }[id];
    const tex = canvasTex(512, 1024, (g, W, H) => {
      g.fillStyle = base; g.fillRect(0, 0, W, H);
      const r = rng(9), px = W / (hw * 2);
      for (let i = 0; i < 26000; i++) { const v = r() < .5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},${.03 + r() * .07})`; g.fillRect(r() * W, r() * H, 1 + r() * 2, 1 + r() * 3); }
      // darker wheel tracks
      for (const c of [-hw * .52, hw * .52]) for (const o of [-.8, .8]) {
        const x = (c + o + hw) * px, gr = g.createLinearGradient(x - 26, 0, x + 26, 0);
        gr.addColorStop(0, 'rgba(12,12,16,0)'); gr.addColorStop(.5, 'rgba(12,12,16,.24)'); gr.addColorStop(1, 'rgba(12,12,16,0)');
        g.fillStyle = gr; g.fillRect(x - 26, 0, 52, H);
      }
      for (let i = 0; i < 7; i++) { g.strokeStyle = 'rgba(15,15,18,.28)'; g.lineWidth = 1.4; g.beginPath(); let x = r() * W, y = r() * H; g.moveTo(x, y); for (let k = 0; k < 9; k++) { x += (r() - .5) * 40; y += (r() - .3) * 34; g.lineTo(x, y); } g.stroke(); }
      const line = (x, w, col, dash) => { g.fillStyle = col; const X = (x + hw) * px - w * px / 2; if (dash) for (const y of [0, H / 2]) g.fillRect(X, y + 40, w * px, H * .24); else g.fillRect(X, 0, w * px, H); };
      const white = 'rgba(240,240,235,.92)', yel = 'rgba(245,184,46,.95)';
      line(-hw + .38, .17, white); line(hw - .38, .17, white);
      if (id === 'mountain') { line(-.16, .13, yel); line(.16, .13, yel); }
      else if (id === 'coast') line(0, .16, yel, true);
      else if (id === 'city') { line(0, .16, white, true); line(-hw * .5, .1, 'rgba(240,240,235,.5)', true); line(hw * .5, .1, 'rgba(240,240,235,.5)', true); }
    }, { aniso: 8 });
    const white = c => c.set('#ffffff');
    const n = 6, prof = Array.from({ length: n + 1 }, (_, j) => [-hw + 2 * hw * j / n, 0]);
    const roadMat = new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: id === 'city' ? .38 : .86, metalness: id === 'city' ? .25 : 0, envMap: this.env, envMapIntensity: id === 'city' ? 1.1 : .35 });
    const road = new THREE.Mesh(this.ribbon(prof, { color: white, uv: (k, j) => [j / n, k * vs] }), roadMat);
    road.receiveShadow = true; this.root.add(road);

    // Verges, then a skirt that dives under the terrain.
    const vc = { coast: ['#d9c795', '#a8ae5c'], mountain: ['#8b8455', '#87713e'], circuit: ['#6fa845', '#67a03f'], city: ['#6a6f7b', '#565b66'] }[id].map(h => new THREE.Color(h));
    for (const s of [-1, 1]) {
      const p = [[s * hw, -.01], [s * lerp(hw, V, .5), -.03], [s * (V + .4), -.05], [s * (V + 3), -.5], [s * (V + 9), -3.4]];
      const mesh = new THREE.Mesh(this.ribbon(p, {
        flip: s < 0, uv: (k, j) => [Math.abs(p[j][0]) / 6, k * T.ds / 6],
        color: (c, k, j, i) => {
          c.copy(vc[0]).lerp(vc[1], j / 4).multiplyScalar(.9 + .2 * noise(i * .4, j * 3 + s));
          // gravel traps on the outside of circuit corners
          if (id === 'circuit' && Math.abs(T.k[i]) > .009 && Math.sign(T.k[i]) === -s && j < 3) c.set('#d9c28c').multiplyScalar(.92 + .14 * noise(i, j * 5));
        },
      }), new THREE.MeshLambertMaterial({ vertexColors: true, map: this.detail }));
      mesh.receiveShadow = true; this.root.add(mesh);
    }

    if (id === 'circuit' || id === 'city') {
      const [c1, c2] = id === 'circuit' ? ['#d8262c', '#f4f3ee'] : ['#1f7bd8', '#f4f3ee'];
      const cornerNear = new Uint8Array(T.n);
      for (let i = 0; i < T.n; i++) if (Math.abs(T.k[i]) > .0075) for (let j = -9; j <= 9; j++) cornerNear[(i + j + T.n) % T.n] = 1;
      for (const s of [-1, 1]) {
        const g = this.ribbon([[s * (hw - .05), .01], [s * (hw + .35), .055], [s * (hw + 1.0), .03], [s * (hw + 1.05), -.05]], {
          flip: s < 0, keep: i => cornerNear[i], color: (c, k) => c.set(k % 2 ? c1 : c2),
        });
        const m = new THREE.Mesh(g, this.mat); m.receiveShadow = true; this.root.add(m);
      }
    }
  }

  buildBarriers() {
    const T = this.track, L = T.limit, id = T.def.barrier, root = this.root;
    const add = (g, mat = this.matD, cast = true) => { const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = true; root.add(m); return m; };
    for (const s of [-1, 1]) {
      const P = a => a.map(([o, h]) => [s * (L + o), h]);
      if (id === 'stone') {
        add(this.ribbon(P([[0, -.2], [.02, .62], [.42, .66], [.46, -1.2]]), { color: (c, k, j, i) => c.set(j === 0 ? '#cfc6b4' : '#f6f1e6').multiplyScalar(.93 + .1 * noise(i * .9, s)) }));
      } else if (id === 'rail') {
        add(this.ribbon(P([[.02, .34], [-.05, .42], [.03, .52], [-.05, .62], [.02, .72], [.09, .7], [.09, .34]]), { color: (c, k, j) => c.set(j === 2 ? '#8f959c' : '#d5d9de') }),
          this.railMat ||= new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .4, metalness: .55, envMap: this.env }));
        const post = new Geo().box(.12, 1.3, .12, '#8c9197', 0, 0, 0).box(.05, .1, .13, '#ff7a1c', 0, .7, 0).build(), items = [];
        for (let i = 0; i < T.n; i += 2) { const f = T.at(i * T.ds, s * (L + .16)); items.push({ x: f.x, y: f.y + .15, z: f.z, ry: f.heading }); }
        scatter(root, post, this.mat, items);
      } else if (id === 'tyre') {
        add(this.ribbon(P([[-.05, -.1], [-.12, .3], [-.04, .6], [-.12, .9], [.1, 1.05], [.6, 1.05], [.62, -1]]), { color: (c, k) => c.set(Math.floor(k / 3) % 2 ? '#e9e7e1' : (Math.floor(k / 60) % 2 ? '#1c56c4' : '#d8262c')) }));
        const fence = canvasTex(64, 64, g => { g.clearRect(0, 0, 64, 64); g.strokeStyle = 'rgba(205,212,220,.9)'; g.lineWidth = 2.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(64, 64); g.moveTo(64, 0); g.lineTo(0, 64); g.stroke(); });
        add(this.ribbon(P([[.7, 1], [.7, 3.3], [.2, 3.8]]), { color: c => c.set('#ffffff'), uv: (k, j) => [k * T.ds / .8, [0, 2.9, 3.7][j] / .8] }),
          new THREE.MeshLambertMaterial({ map: fence, transparent: true, opacity: .5, side: THREE.DoubleSide, depthWrite: false }), false);
        const post = new Geo().cyl(.05, .05, 3.6, 6, '#9aa1aa', 0, 1.6, 0).build(), items = [];
        for (let i = 0; i < T.n; i += 4) { const f = T.at(i * T.ds, s * (L + .74)); items.push({ x: f.x, y: f.y, z: f.z }); }
        scatter(root, post, this.mat, items, { cast: false });
      } else {
        add(this.ribbon(P([[-.12, -.1], [-.1, .2], [.08, .85], [.32, .85], [.4, -1]]), { color: (c, k) => c.set(k % 24 < 2 ? '#ffb11f' : '#8c919d') }));
        const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
        const a = new THREE.Color(s > 0 ? '#ff2d7a' : '#18d4ff'), b = new THREE.Color(s > 0 ? '#ff7b2e' : '#6a5bff');
        add(this.ribbon(P([[.04, .86], [.04, .99], [.12, .99]]), { color: (c, k) => c.copy(a).lerp(b, .5 + .5 * Math.sin(k * .02)).multiplyScalar(.35 + this.lit * 1.9) }), m, false);
      }
    }
  }

  buildSigns() {
    // Chevron boards round the outside of the tighter corners.
    const T = this.track, items = { l: [], r: [] };
    for (let i = 0; i < T.n; i += 6) {
      const k = T.k[i]; if (Math.abs(k) < .0125) continue;
      const s = k > 0 ? -1 : 1, f = T.at(i * T.ds, s * (T.limit + 1.3));
      items[k > 0 ? 'l' : 'r'].push({ x: f.x, y: f.y + 1.55, z: f.z, ry: f.heading + Math.PI });
    }
    for (const side of ['l', 'r']) {
      if (!items[side].length) continue;
      const tex = canvasTex(128, 128, g => {
        g.fillStyle = this.id === 'mountain' ? '#ffc21a' : '#d8262c'; g.fillRect(0, 0, 128, 128);
        g.fillStyle = this.id === 'mountain' ? '#15171b' : '#fff';
        g.translate(64, 64); if (side === 'l') g.scale(-1, 1);
        g.beginPath(); g.moveTo(-34, -48); g.lineTo(4, -48); g.lineTo(42, 0); g.lineTo(4, 48); g.lineTo(-34, 48); g.lineTo(4, 0); g.fill();
      }, { repeat: false });
      // The board faces oncoming cars, i.e. it is seen from its +z side.
      const mat = new THREE.MeshLambertMaterial({ map: tex, emissive: '#fff', emissiveMap: tex, emissiveIntensity: this.lit * .45, side: THREE.DoubleSide });
      scatter(this.root, new THREE.PlaneGeometry(1.25, 1.25), mat, items[side], { cast: false });
      scatter(this.root, new Geo().cyl(.04, .04, 2, 5, '#777', 0, -.9, -.05).build(), this.mat, items[side], { cast: false });
    }
  }

  // ---------- props ----------
  /** Random spots on the terrain that satisfy `ok(x, z, y, edge)`. */
  spots(n, ok, tries = 14) {
    const out = [], r = this.rand;
    for (let i = 0; i < n * tries && out.length < n; i++) {
      const x = this.x0 + 20 + r() * (this.w - 40), z = this.z0 + 20 + r() * (this.d - 40), y = this.ground(x, z), e = this.edge(x, z);
      if (Math.abs(e) > 3 && ok(x, z, y, e)) out.push({ x, y, z, e, ry: r() * 6.28 });
    }
    return out;
  }
  slope(x, z) { return Math.hypot(this.ground(x + 4, z) - this.ground(x - 4, z), this.ground(x, z + 4) - this.ground(x, z - 4)) / 8; }
  /** Spots along the lap just behind the barrier. */
  along(step, off, jitter = 0, sides = [-1, 1]) {
    const T = this.track, out = [], r = this.rand;
    for (let s = 0; s < T.length - step * .5; s += step) for (const q of sides) {
      const f = T.at(s + (r() - .5) * step * .5, q * (T.limit + off + r() * jitter));
      if (Math.abs(this.edge(f.x, f.z)) < off - 1.2) continue;     // another leg of the track is here
      out.push({ x: f.x, z: f.z, y: this.ground(f.x, f.z), e: this.edge(f.x, f.z), ry: f.heading, side: q, at: s, ry2: r() * 6.28 });
    }
    return out;
  }
  glow(x, y, z, color, size) { this.glows.push([x, y, z, color, size]); }
  flushGlows() {
    if (!this.lit || !this.glows.length) return;
    const g = new THREE.BufferGeometry(), c = new THREE.Color(), pos = [], col = [], sz = [];
    for (const [x, y, z, k, s] of this.glows) { pos.push(x, y, z); c.set(k); col.push(c.r, c.g, c.b); sz.push(s); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('size', new THREE.Float32BufferAttribute(sz, 1));
    this.glowMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { map: { value: glowTexture() }, k: { value: this.lit }, h: { value: 800 } },
      vertexShader: `attribute vec3 color; attribute float size; varying vec3 c; varying float f; uniform float h;
        void main(){ c = color; vec4 p = modelViewMatrix * vec4(position,1.); f = exp(-pow(-p.z * .0011, 2.)); gl_Position = projectionMatrix * p; gl_PointSize = min(250., size * h * projectionMatrix[1][1] / -p.z); }`,
      fragmentShader: `uniform sampler2D map; uniform float k; varying vec3 c; varying float f; void main(){ float a = pow(texture2D(map, gl_PointCoord).a, 1.5); gl_FragColor = vec4(c * a * k * f * 1.25 + vec3(a*a*a) * k * f * .6, 1.);
        #include <colorspace_fragment>
      }`,
    });
    const p = new THREE.Points(g, this.glowMat); p.renderOrder = 3; p.frustumCulled = false; this.root.add(p);
    if (this.pools.length) {
      const m = new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, fog: false, opacity: this.lit * .72 });
      scatter(this.root, new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), m, this.pools, { cast: false });
    }
  }

  buildLamps() {
    const id = this.id, city = id === 'city', T = this.track;
    const col = { coast: '#ffd9a0', mountain: '#ffb45e', circuit: '#eef4ff', city: '#ffc98a' }[id];
    if (id === 'circuit') return this.floodlights(col);
    const g = new Geo().cyl(.06, .1, 6.4, 6, city ? '#30343d' : '#5b5f66', 0, 3.2, 0).box(2.1, .08, .1, city ? '#30343d' : '#5b5f66', -.95, 6.35, 0).box(.7, .1, .24, this.lit ? '#fff1d0' : '#c9ccd2', -1.8, 6.28, 0).build();
    const items = [];
    const step = city ? 30 : id === 'mountain' ? 46 : 40;
    for (let s = 14, k = 0; s < T.length - 8; s += step, k++) {
      const q = k % 2 ? 1 : -1, f = T.at(s, q * (T.limit + .75));
      items.push({ x: f.x, y: f.y - .3, z: f.z, ry: f.heading + (q > 0 ? 0 : Math.PI) });
      const l = T.at(s, q * (T.limit - 1.1)), p = T.at(s, q * (T.limit - 2.6));
      this.glow(l.x, l.y + 5.9, l.z, col, 2.6);
      this.pools.push({ x: p.x, y: p.y + .06, z: p.z, ry: f.heading, sx: 17, sy: 1, sz: 21, rz: 0, color: col });
    }
    scatter(this.root, g, this.mat, items);
  }
  floodlights(col) {
    const T = this.track, g = new Geo().cyl(.25, .4, 24, 8, '#8d949e', 0, 12, 0).box(5, 2.6, .4, '#6f7680', 0, 24.5, 0);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) g.box(1, .9, .1, this.lit ? '#ffffff' : '#dfe5ec', -1.8 + i * 1.2, 24 + j * 1.15, .25);
    const items = [];
    for (let s = 40, k = 0; s < T.length; s += 150, k++) {
      const q = k % 2 ? 1 : -1, f = T.at(s, q * (T.limit + 6)); items.push({ x: f.x, y: this.ground(f.x, f.z), z: f.z, ry: f.heading + (q > 0 ? -Math.PI / 2 : Math.PI / 2) });
      this.glow(f.x, this.ground(f.x, f.z) + 24.6, f.z, col, 15);
      for (const o of [-26, 0, 26]) { const p = T.at(s + o, q * 3); this.pools.push({ x: p.x, y: p.y + .06, z: p.z, ry: p.heading, sx: 30, sy: 1, sz: 40, color: col }); }
    }
    scatter(this.root, g.build(), this.mat, items);
  }

  banner(lines, bg, fg, w = 1024, h = 256) {
    return canvasTex(w, h, g => {
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(255,255,255,.10)'; for (let i = -2; i < 14; i++) { g.beginPath(); g.moveTo(i * 90, h); g.lineTo(i * 90 + 30, h); g.lineTo(i * 90 + 150, 0); g.lineTo(i * 90 + 120, 0); g.fill(); }
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      let s = h * .62; g.font = `italic 900 ${s}px "Avenir Next Condensed","PingFang TC","Noto Sans TC",Impact,sans-serif`;
      const m = g.measureText(lines).width; if (m > w * .9) s *= w * .9 / m;
      g.font = `italic 900 ${s}px "Avenir Next Condensed","PingFang TC","Noto Sans TC",Impact,sans-serif`; g.fillText(lines, w / 2, h / 2 + s * .04);
    }, { repeat: false });
  }
  billboards(n, y = 3.4, W = 10, H = 2.6) {
    const T = this.track, ads = [['DRIFT LIVE', '#ff4b1f', '#fff'], ['甩尾現場', '#101418', '#ffd23e'], ['烏龍 OOLONG 茶', '#0e6b52', '#f7efd8'], ['NEKO TIRES', '#f5c518', '#141414'], ['珍奶機油 BOBA OIL', '#6b2f86', '#fff'], ['夜市 RACING', '#0d4fb8', '#fff']];
    const g = new THREE.PlaneGeometry(W, H), legs = new Geo().box(.2, y, .2, '#555b63', -W * .36, -y / 2 - H / 2 + .1, -.1).box(.2, y, .2, '#555b63', W * .36, -y / 2 - H / 2 + .1, -.1).box(W + .2, H + .2, .1, '#2b2f36', 0, 0, -.08).build();
    const legsAt = [];
    for (let i = 0; i < n; i++) {
      const s = (i + .35) / n * T.length, f0 = T.at(s), side = f0.k > 0 ? -1 : 1, f = T.at(s, side * (T.limit + 5));
      if (Math.abs(this.edge(f.x, f.z)) < 3.6) continue;
      const o = { x: f.x, y: f.y + y - .4, z: f.z, ry: f.heading + Math.PI + side * .45 };
      const [txt, bg, fg] = ads[i % ads.length];
      const tex = this.banner(txt, bg, fg), m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, emissive: '#fff', emissiveMap: tex, emissiveIntensity: this.lit * .8 }));
      m.position.set(o.x, o.y, o.z); m.rotation.y = o.ry; this.root.add(m); legsAt.push(o);
    }
    scatter(this.root, legs, this.mat, legsAt);
  }

  buildStart(s = 0, title = 'DRIFT LIVE  甩尾現場') {
    const T = this.track, f = T.at(s), W = T.limit * 2 + 1.6;
    const grp = new THREE.Group(); grp.position.set(f.x, f.y, f.z); grp.rotation.y = f.heading; this.root.add(grp);
    const g = new Geo();
    for (const s of [-1, 1]) { g.box(.7, 7.2, .7, '#1a1d23', s * W / 2, 3.2, 0); g.box(.74, 1.2, .74, '#ff4b1f', s * W / 2, 1.2, 0); }
    g.box(W + .7, 1.7, .6, '#1a1d23', 0, 6.4, 0);
    const m = new THREE.Mesh(g.build(), this.mat); m.castShadow = true; grp.add(m);
    const tex = this.banner(title, '#ff4b1f', '#fff', 2048, 220);
    for (const s of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(W, 1.6), new THREE.MeshLambertMaterial({ map: tex, emissive: '#fff', emissiveMap: tex, emissiveIntensity: .15 + this.lit * .7 }));
      b.position.set(0, 6.4, s * .32); if (s < 0) b.rotation.y = Math.PI; grp.add(b);
    }
    const chk = canvasTex(256, 64, k => { for (let a = 0; a < 16; a++) for (let b = 0; b < 4; b++) { k.fillStyle = (a + b) % 2 ? '#f4f3ee' : '#15171b'; k.fillRect(a * 16, b * 16, 16, 16); } });
    const line = new THREE.Mesh(new THREE.PlaneGeometry(T.hw * 2, 2.6).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: chk, polygonOffset: true, polygonOffsetFactor: -2 }));
    line.position.y = .025; line.receiveShadow = true; grp.add(line);
    this.glow(f.x, f.y + 6.4, f.z, '#ff6a3a', 5);
  }

  // ----- vegetation -----
  blob(r, detail, seed, squash = .85) {
    const g = new THREE.IcosahedronGeometry(r, detail), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = .82 + .36 * noise(x * 1.3 / r + seed, (y + z) * 1.3 / r + seed);
      p.setXYZ(i, x * k, y * k * squash, z * k);
    }
    g.computeVertexNormals(); return g;
  }
  leafy(seed, big = 1) {
    // White foliage so each instance can be tinted; trunks are darkened to compensate.
    const g = new Geo().cyl(.14, .24, 2.6, 6, '#5a4636', 0, 1.2, 0);
    const shade = (c, x, y) => c.setScalar(clamp(.52 + (y - 2) * .14, .45, 1));
    g.add(this.blob(1.75 * big, 1, seed), shade, trs(0, 3.6, 0)); g.add(this.blob(1.25 * big, 1, seed + 3), shade, trs(1.1, 3.0, .5)); g.add(this.blob(1.2 * big, 1, seed + 7), shade, trs(-1.0, 3.2, -.6));
    return g.build();
  }
  pine() {
    const g = new Geo().cyl(.13, .22, 1.8, 6, '#4b3a2c', 0, .7, 0);
    for (let i = 0; i < 4; i++) { const r = 1.75 - i * .4, y = 1.5 + i * 1.35; g.add(new THREE.ConeGeometry(r, 2.2, 8), (c, x, yy) => c.setScalar(.62 + .38 * clamp((yy - y + 1) / 2, 0, 1)), trs(0, y + .6, 0, 0, i)); }
    return g.build();
  }
  cypress() { return new Geo().cyl(.1, .14, .8, 5, '#5a4636', 0, .3, 0).add(new THREE.SphereGeometry(1, 8, 8), (c, x, y) => c.setScalar(.6 + y * .07), trs(0, 3.6, 0, 0, 0, 0, .75, 3.3, .75)).build(); }
  palm() {
    const g = new Geo(); let x = 0, y = 0;
    for (let i = 0; i < 6; i++) { const a = .05 + i * .035; g.cyl(.12 - i * .008, .15 - i * .008, 1.15, 6, i % 2 ? '#8d7355' : '#7d6448', x + Math.sin(a) * .5, y + .5, 0, 0, 0, -a); x += Math.sin(a) * 1.05; y += Math.cos(a) * 1.05; }
    for (let k = 0; k < 9; k++) {
      const pos = [], idx = [], n = 6, a = k / 9 * 6.283 + (k % 2) * .2, L = 2.7 + (k % 3) * .3;
      for (let i = 0; i <= n; i++) {
        const t = i / n, d = t * L, h = .85 * Math.sin(t * 2.0) - t * t * (1.7 + (k % 2) * .5), w = .42 * Math.sin(Math.PI * Math.min(1, t * .92 + .1));
        pos.push(d, h - .16 * t, -w, d, h + .06, 0, d, h - .16 * t, w);
        if (i < n) { const b = i * 3; idx.push(b, b + 1, b + 3, b + 1, b + 4, b + 3, b + 1, b + 2, b + 4, b + 2, b + 5, b + 4); }
      }
      const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); q.setIndex(idx); q.computeVertexNormals();
      g.add(q, (c, px, py) => c.set(k % 3 ? '#4f9a3f' : '#6cb04a').multiplyScalar(clamp(.8 + (py - y) * .25, .5, 1.1)), trs(x, y, 0, 0, a));
    }
    for (let k = 0; k < 4; k++) g.add(new THREE.SphereGeometry(.16, 6, 5), '#7a4e28', trs(x + Math.cos(k * 1.6) * .2, y - .15, Math.sin(k * 1.6) * .2));
    return g.build();
  }
  rock(seed) { return new Geo().add(this.blob(1, 1, seed, .7), (c, x, y) => c.setScalar(.72 + y * .3)).build(); }
  tint(list, cols) { const r = this.rand; for (const o of list) { o.color = new THREE.Color(cols[Math.floor(r() * cols.length)]).multiplyScalar(.85 + r() * .3); } return list; }
  size(list, a, b) { for (const o of list) o.s = a + this.rand() * (b - a); return list; }

  farHills(color1, color2, r0, h0, seed, snow = false) {
    // Layered silhouettes that the fog turns into aerial perspective.
    for (let L = 0; L < 2; L++) {
      const R = r0 + L * 420, n = 160, pos = [], idx = [], col = [], a = new THREE.Color(color1), b = new THREE.Color(color2), c = new THREE.Color();
      for (let i = 0; i <= n; i++) {
        const t = i / n * Math.PI * 2, q = i % n, h = h0 * (.35 + L * .4 + 1.0 * fbm(Math.cos(t) * 3 + seed + L * 9, Math.sin(t) * 3 + seed, 4));
        for (const [k, y] of [[0, -60], [.5, h * .5], [1, h]]) { pos.push(Math.sin(t) * (R + k * 160), y, Math.cos(t) * (R + k * 160)); c.copy(a).lerp(b, k * (.6 + .4 * noise(q, L))); col.push(c.r, c.g, c.b); }
        if (i < n) { const o = i * 3; for (const j of [0, 1]) idx.push(o + j, o + j + 1, o + j + 3, o + j + 1, o + j + 4, o + j + 3); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
      this.root.add(new THREE.Mesh(g, this.matD));
    }
  }

  // ---------- coast ----------
  coast() {
    const R = this.root, r = this.rand;
    this.farHills('#7d97a8', '#8fb0b4', 2100, 95, 3);
    const palms = [...this.along(17, 3.4, 3), ...this.spots(150, (x, z, y, e) => e > 6 && y > 1.6 && y < 7 && this.slope(x, z) < .4)].filter(o => o.y > 1.4 && r() < .86);
    palms.forEach(o => { o.ry = o.ry2 ?? o.ry; }); this.size(palms, .95, 1.5); scatter(R, this.palm(), this.matD, palms);
    const cy = this.size(this.spots(420, (x, z, y, e) => e < -9 && y > 4 && fbm(x * .02, z * .02) > .47), .8, 1.6); scatter(R, this.cypress(), this.mat, this.tint(cy, ['#4c7a3a', '#3f6d3c', '#5d8a41']));
    const tr = this.size(this.spots(900, (x, z, y, e) => (e < -8 || e > 10) && y > 3), .7, 1.6); scatter(R, this.leafy(1), this.mat, this.tint(tr, ['#6f9d3f', '#8bb04c', '#5a8c42', '#a3b757']));
    const fl = [...this.along(5, 1.7, 1.4), ...this.along(9, 3, 3)].filter(() => r() < .72);
    this.size(fl, .45, 1.0); fl.forEach(o => { o.y = this.track.at(o.at).y - .5; }); scatter(R, this.rock(4), this.mat, this.tint(fl, ['#ff4f93', '#ff78b0', '#f6f0e6', '#79a83f', '#6b9a3a', '#ffb02e', '#8bb04c']), { cast: false });
    const rocks = this.size(this.spots(260, (x, z, y, e) => e > 4 && y > -3 && y < 3.5), .7, 3.6); scatter(R, this.rock(2), this.mat, this.tint(rocks, ['#c9b79c', '#b3a38c', '#d8c8ac']));

    // White hill town
    const house = new Geo().box(6, 4.4, 6, '#fbf8f0', 0, 1.7, 0).box(6.3, .3, 6.3, '#efe8d8', 0, 3.95, 0).box(3.4, 2.6, 4, '#fdfaf4', -.6, 5.2, .4).box(3.6, .22, 4.2, '#efe8d8', -.6, 6.5, .4)
      .box(1.1, 2.1, .1, '#2a6fc0', 1.2, .9, 3.02).box(.9, 1.1, .1, '#2f7fd0', -1.5, 2.2, 3.02).box(.9, 1.1, .1, '#2f7fd0', 1.3, 2.7, 3.02).box(.1, 1.1, .9, '#2f7fd0', 3.02, 2.3, 0).box(.1, 1.1, .9, '#2f7fd0', -3.02, 2.3, .8).box(.8, .9, .1, '#2f7fd0', -.6, 5.3, 2.43).build();
    const dome = new Geo().box(5, 5, 5, '#fbf8f0', 0, 1.8, 0).cyl(2.1, 2.1, 1, 16, '#fdfaf4', 0, 4.7, 0).add(new THREE.SphereGeometry(2.05, 18, 9, 0, 6.3, 0, 1.6), '#2a74cc', trs(0, 5.1, 0)).cyl(.05, .05, 1.2, 5, '#f4e9c8', 0, 7.6, 0).box(1.2, 2.4, .1, '#2a6fc0', 0, .9, 2.52).build();
    const roof = new Geo().box(7, 4.6, 5.4, '#f7efe0', 0, 1.6, 0).add(new THREE.ConeGeometry(5.0, 2.4, 4), '#d9683f', trs(0, 5.0, 0, 0, Math.PI / 4)).box(1, 2, .1, '#5c4632', -1.4, .8, 2.72).box(1, 1.1, .1, '#3d6a8c', 1.3, 2, 2.72).box(.1, 1.1, 1, '#3d6a8c', 3.52, 2, 0).build();
    const town = [[-60, -190, 105], [250, -20 - 100, 80], [205, 150, 85], [-215, 195, 70], [40, -80, 90]], hs = [[], [], []];
    for (const [cx, cz, rad] of town) for (let i = 0; i < 44; i++) {
      const a = r() * 6.28, q = Math.sqrt(r()) * rad, x = cx + Math.cos(a) * q, z = cz + Math.sin(a) * q, e = this.edge(x, z);
      if (e > -9 || this.slope(x, z) > .75 || hs.flat().some(o => Math.hypot(o.x - x, o.z - z) < 9.5)) continue;
      const o = { x, z, y: this.ground(x, z) - .6, ry: Math.round(r() * 4) * Math.PI / 2 + (r() - .5) * .3, s: .9 + r() * .45 };
      hs[r() < .55 ? 0 : r() < .72 ? 2 : 1].push(o);
      if (this.lit) this.glow(x + (r() - .5) * 4, o.y + 3.5, z + (r() - .5) * 4, '#ffc777', 3.2);
    }
    [house, dome, roof].forEach((g, i) => scatter(R, g, this.mat, hs[i]));

    // Lighthouse on the south-east headland
    const L = this.shoreSpot(0.9, 26);
    const lh = new Geo(); for (let i = 0; i < 6; i++) lh.cyl(2.5 - i * .24 - .24, 2.5 - i * .24, 3.6, 18, i % 2 ? '#e23a35' : '#fbf8f2', 0, 1.6 + i * 3.6, 0);
    lh.cyl(2, 2, .3, 18, '#2c3038', 0, 21.7, 0).cyl(.95, .95, 2, 12, '#fff3c4', 0, 22.8, 0).add(new THREE.ConeGeometry(1.6, 1.4, 14), '#e23a35', trs(0, 24.5, 0)).box(8, 3.4, 6, '#fbf8f2', 5, 1.2, 0).add(new THREE.ConeGeometry(5.6, 2, 4), '#d9683f', trs(5, 3.9, 0, 0, .785));
    const lm = new THREE.Mesh(lh.build(), this.mat); lm.position.set(L.x, L.y - .6, L.z); lm.castShadow = true; R.add(lm);
    this.glow(L.x, L.y + 22.3, L.z, '#fff0b8', 14);
    if (this.lit) {
      const bg = new THREE.CylinderGeometry(9, .5, 190, 12, 1, true).translate(0, 95, 0).rotateZ(Math.PI / 2);
      const beam = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ color: '#fff0c0', transparent: true, opacity: .055, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, fog: false }));
      beam.position.set(L.x, L.y + 22.3, L.z); R.add(beam); this.anim.push(t => { beam.rotation.y = t * .6; });
    }

    // Boats, parasols, gulls
    const boat = new Geo().add(new THREE.SphereGeometry(1, 12, 8, 0, 6.3, 1.57, 1.57), '#fdfbf5', trs(0, .7, 0, 0, 0, 0, 1.15, 1.2, 3.6)).box(2.0, .12, 6, '#b98a55', 0, .7, 0).cyl(.06, .07, 8.5, 6, '#d8d2c4', 0, 4.8, .4);
    const sail = (pts, col) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.computeVertexNormals(); boat.add(g, col); };
    sail([0, 1.4, .3, 0, 8.8, .3, .5, 1.4, -3.4], '#ffffff'); sail([0, 1.4, .6, 0, 7.6, .5, -.3, 1.4, 3.4], '#ff6b4a');
    const bg = boat.build();
    for (let i = 0, k = 0; i < 400 && k < 16; i++) {
      const x = this.x0 + r() * this.w, z = this.z0 + r() * this.d; if (this.ground(x, z) > -7) continue; k++;
      const m = new THREE.Mesh(bg, this.matD), ph = r() * 6, h = r() * 6.28, s = 1 + r() * .9; m.scale.setScalar(s); R.add(m);
      this.anim.push(t => { m.position.set(x + Math.sin(h) * Math.sin(t * .05 + ph) * 25, Math.sin(t * .9 + ph) * .18, z + Math.cos(h) * Math.sin(t * .05 + ph) * 25); m.rotation.set(Math.sin(t * .7 + ph) * .03, h, .06 + Math.sin(t * .8 + ph) * .05); });
    }
    const um = new Geo().cyl(.04, .04, 2.4, 5, '#eee', 0, 1.1, 0);
    for (let i = 0; i < 10; i++) um.add(new THREE.ConeGeometry(1.5, .6, 1, 1, true, i * Math.PI / 5, Math.PI / 5), i % 2 ? '#ffffff' : '#ff5a4a', trs(0, 2.4, 0));
    um.box(.7, .15, 1.8, '#ffd45e', 1.4, .25, 0);
    scatter(R, um.build(), this.matD, this.spots(90, (x, z, y, e) => e > 8 && y > .6 && y < 2.1 && this.slope(x, z) < .22, 60));
    const gull = new THREE.BufferGeometry(); gull.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, .25, 1.1, .25, 0, 0, 0, -.2, 0, 0, .25, 0, 0, -.2, -1.1, .25, 0], 3)); gull.computeVertexNormals();
    const gm = new THREE.MeshBasicMaterial({ color: this.lit > .9 ? '#66779c' : '#ffffff', side: THREE.DoubleSide });
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(gull, gm), f = this.track.at(r() * this.track.length, 25), rad = 14 + r() * 26, sp = .25 + r() * .2, ph = r() * 6, y = Math.max(f.y, 6) + 12 + r() * 14; R.add(m);
      this.anim.push(t => { const a = t * sp + ph; m.position.set(f.x + Math.cos(a) * rad, y + Math.sin(a * 2), f.z + Math.sin(a) * rad); m.rotation.y = -a; m.scale.y = 1 + Math.sin(t * 6 + ph) * 1.6; });
    }
    this.billboards(5);
  }
  /** A dry point off the outside of the track at lap fraction q, pushed seaward. */
  shoreSpot(q, off) {
    const T = this.track; let best = null;
    for (let i = 0; i < 60; i++) for (const s of [-1, 1]) {
      const f = T.at(T.length * ((q + i / 60) % 1), s * (T.limit + off)), y = this.ground(f.x, f.z), e = this.edge(f.x, f.z);
      if (e > off - 3 && y > 2.5) { const v = y - i * .4; if (!best || v > best.v) best = { x: f.x, y, z: f.z, v }; }
    }
    return best || { x: 0, y: this.ground(0, 0), z: 0 };
  }

  // ---------- mountain ----------
  mountain() {
    const R = this.root, r = this.rand, T = this.track;
    this.farHills('#5b5a78', '#8a6a78', 1150, 250, 5);
    // The snow-capped volcano
    const fp = [], N = 72; for (let i = 0; i <= 16; i++) { const t = i / 16; fp.push(new THREE.Vector2(Math.max(38, 900 * Math.pow(1 - t, 1.75) + 38), t * 560)); }
    const fg = new THREE.LatheGeometry(fp, N), pc = fg.attributes.position, cc = [], a = new THREE.Color('#4d5074'), w = new THREE.Color('#fff4f2'), c = new THREE.Color();
    for (let i = 0; i < pc.count; i++) { const y = pc.getY(i), an = Math.atan2(pc.getX(i), pc.getZ(i)); c.copy(a).lerp(w, smooth(-20, 45, y - 385 - 65 * Math.sin(an * 11) * noise(an * 3 + 9, 2) - 30 * Math.sin(an * 23))); cc.push(c.r, c.g, c.b); }
    fg.setAttribute('color', new THREE.Float32BufferAttribute(cc, 3));
    const fuji = new THREE.Mesh(fg, new THREE.MeshLambertMaterial({ vertexColors: true, fog: false, emissive: this.t.fog, emissiveIntensity: this.lit > .9 ? .1 : .3 })); fuji.position.set(900, -80, 2250); fuji.scale.setScalar(1.25); R.add(fuji);

    const dry = WATER.mountain + 1.2;
    const mapleC = ['#e2461f', '#f0701e', '#f6a21f', '#c7291f', '#f2c12e', '#d95b22'];
    const near = [...this.along(7.5, 3.8, 5), ...this.along(12, 9, 6)].filter(o => o.y > dry && r() < .8); near.forEach(o => { o.ry = o.ry2; });
    const m1 = near.filter(() => r() < .72), p1 = near.filter(o => !m1.includes(o));
    const mp = [...m1, ...this.spots(1300, (x, z, y, e) => Math.abs(e) > 7 && y > dry && fbm(x * .012, z * .012) > .43)];
    this.tint(this.size(mp, .8, 1.8), mapleC);
    scatter(R, this.leafy(2), this.mat, mp.filter((_, i) => i % 2)); scatter(R, this.leafy(9, 1.1), this.mat, mp.filter((_, i) => !(i % 2)));
    const pn = [...p1, ...this.spots(1100, (x, z, y, e) => Math.abs(e) > 7 && y > dry)];
    scatter(R, this.pine(), this.mat, this.tint(this.size(pn, .9, 2.1), ['#47663a', '#3b5a3c', '#567243', '#5f7a3f']));
    const bu = this.along(4.5, 1.5, 1.3).filter(() => r() < .7); bu.forEach(o => { o.y = T.at(o.at).y - .45; o.ry = o.ry2; });
    scatter(R, this.rock(4), this.mat, this.tint(this.size(bu, .4, .95), [...mapleC, '#7f8a3c', '#6d7f3c', '#96803a']), { cast: false });
    scatter(R, this.rock(3), this.mat, this.tint(this.size(this.spots(260, (x, z, y, e) => Math.abs(e) > 3), .6, 3), ['#8b827a', '#776f69', '#9a9088']));

    // Torii gates and stone lanterns
    const W = T.limit + 1.2, tori = new Geo(), red = '#e0401f';
    for (const s of [-1, 1]) { tori.cyl(.36, .42, 8.4, 12, red, s * W, 3.4, 0, 0, 0, s * .035); tori.cyl(.5, .52, .9, 12, '#1d1d20', s * (W + .13), -.1, 0); }
    tori.box(W * 2 + 1, .5, .5, red, 0, 6.2, 0).box(W * 2 + 3.2, .62, .72, red, 0, 7.75, 0).box(W * 2 + 3.9, .3, .95, '#1d1d20', 0, 8.2, 0).box(.7, 1.1, .3, '#1d1d20', 0, 6.95, 0);
    const tg = []; for (const s of [120, 131, 142, T.length * .33, T.length * .52, T.length * .8, T.length * .8 + 11]) { const f = T.at(s); tg.push({ x: f.x, y: f.y, z: f.z, ry: f.heading }); }
    scatter(R, tori.build(), this.mat, tg);
    const lan = new Geo().box(.6, .25, .6, '#8f8a84', 0, .1, 0).cyl(.14, .18, 1, 8, '#9a958e', 0, .7, 0).box(.6, .14, .6, '#8f8a84', 0, 1.25, 0).box(.4, .42, .4, this.lit ? '#ffd27a' : '#e6dcc0', 0, 1.52, 0).add(new THREE.ConeGeometry(.62, .42, 4), '#7d7872', trs(0, 1.93, 0, 0, .785)).build();
    const ls = this.along(23, .75, 0).filter(() => r() < .8); ls.forEach(o => { o.y = T.at(o.at).y - .1; this.glow(o.x, o.y + 1.5, o.z, '#ff9b3d', 1.7); }); scatter(R, lan, this.mat, ls);

    // Pagoda on the inner ridge
    const pg = new Geo(); let y = 0;
    for (let i = 0; i < 5; i++) { const q = 1 - i * .13; pg.box(7 * q, 2.6, 7 * q, i % 2 ? '#c8402a' : '#d44a30', 0, y + 1.3, 0); for (let k = -1; k <= 1; k++) pg.box(1.2 * q, 1.3, 7.1 * q, this.lit ? '#ffd98a' : '#f1e4c4', k * 2.2 * q, y + 1.3, 0); pg.add(new THREE.CylinderGeometry(3.4 * q, 7.6 * q, 1.4, 4), '#3b4048', trs(0, y + 3.2, 0, 0, .785)); y += 3.9; }
    pg.cyl(.08, .16, 6, 6, '#d9b050', 0, y + 2, 0);
    for (const [x, z, s] of [[150, 70, 1], [-140, 160, .8], [40, -45, .75], [-300, 40, .9]]) {
      if (Math.abs(this.edge(x, z)) < 9) continue;
      const m = new THREE.Mesh(pg.build(), this.mat); m.position.set(x, this.ground(x, z) - 1, z); m.scale.setScalar(s); m.castShadow = true; R.add(m);
      this.glow(x, this.ground(x, z) + 6, z, '#ffab4d', 16);
    }
    // Drifts of valley mist
    const mm = new THREE.SpriteMaterial({ map: glowTexture(), color: this.t.horizon, transparent: true, opacity: this.lit > .9 ? .07 : .15, depthWrite: false, fog: false });
    for (const o of this.spots(26, (x, z, yy, e) => Math.abs(e) > 30 && yy < 30)) { const s = new THREE.Sprite(mm); s.scale.set(170, 26, 1); s.position.set(o.x, o.y + 7, o.z); R.add(s); }
    this.leaves(['#f0701e', '#e2461f', '#f6b02f']);
    this.billboards(3);
  }

  leaves(cols) {
    const N = 170, g = new THREE.PlaneGeometry(.17, .13), im = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, emissive: '#5a2408', emissiveIntensity: .5 }), N);
    im.frustumCulled = false; const r = this.rand, P = [], c = new THREE.Color(), M = new THREE.Matrix4(), E = new THREE.Euler(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), none = new THREE.Vector3();
    for (let i = 0; i < N; i++) { P.push([r() * 44, r() * 13, r() * 44, r() * 6.28, .7 + r()]); im.setColorAt(i, c.set(cols[i % cols.length])); }
    this.root.add(im);
    this.anim.push((t, cam) => {
      P.forEach((p, i) => {
        const w = (v, o) => o + ((v - o) % 44 + 44 + 22) % 44 - 22;
        V.set(w(p[0] + t * 1.6 + Math.sin(t + p[3]) * .8, cam.x), cam.y + 7 - ((p[1] + t * p[4]) % 13), w(p[2] + Math.cos(t * .8 + p[3]) * .9, cam.z));
        im.setMatrixAt(i, M.compose(V, Q.setFromEuler(E.set(t * 2 * p[4] + p[3], p[3], t * 1.4)), V.distanceToSquared(cam) < 9 ? none : one));
      }); im.instanceMatrix.needsUpdate = true;
    });
  }

  // ---------- circuit ----------
  circuit() {
    const R = this.root, r = this.rand, T = this.track;
    const base = new THREE.Mesh(new THREE.CircleGeometry(4000, 40).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#7ba052' })); base.position.y = -2.5; R.add(base);
    this.farHills('#6f8f78', '#8fae9c', 1100, 130, 8);

    // Grandstands along the start straight and at two corners
    const crowd = canvasTex(512, 128, g => {
      g.fillStyle = '#3c424c'; g.fillRect(0, 0, 512, 128); const cs = ['#ff5a3c', '#f4f1ea', '#ffd23e', '#2f8fe0', '#1fb58a', '#e8467c', '#20242c', '#f0f0f0'];
      for (let y = 0; y < 8; y++) for (let x = 0; x < 64; x++) if (r() < .86) { g.fillStyle = cs[r() * cs.length | 0]; g.fillRect(x * 8 + 1, y * 16 + 6, 6, 9); g.fillStyle = ['#f0c8a0', '#d9a27a', '#8d5f42'][r() * 3 | 0]; g.fillRect(x * 8 + 2, y * 16 + 1, 4, 5); }
    });
    const stand = new Geo(); for (let i = 0; i < 8; i++) stand.box(40, 1 + i * .95, 1.3, i % 2 ? '#b9bfc8' : '#aab1bb', 0, (1 + i * .95) / 2, i * 1.3);
    stand.box(41, .3, 13, '#f4f1ea', 0, 13.2, 5.2, .07).box(41, 1, .3, '#ff4b1f', 0, 12.9, -1.4); for (const x of [-19, -6.5, 6.5, 19]) stand.box(.35, 13, .35, '#6d747e', x, 6.5, 10.5);
    const sg = stand.build(), cg = new THREE.PlaneGeometry(39, 12.4), cm = new THREE.MeshLambertMaterial({ map: crowd, emissive: '#fff', emissiveMap: crowd, emissiveIntensity: this.lit * .3 });
    const put = (s, side) => {
      const f = T.at(s, side * (T.limit + 6)); if (Math.abs(this.edge(f.x, f.z)) < 4.5) return;
      const g = new THREE.Group(); g.position.set(f.x, Math.min(f.y, this.ground(f.x, f.z)) - .2, f.z); g.rotation.y = f.heading + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
      const m = new THREE.Mesh(sg, this.mat); m.castShadow = m.receiveShadow = true; const c = new THREE.Mesh(cg, cm); c.position.set(0, 5.0, 4.0); c.rotation.set(-Math.PI / 2 + .63, Math.PI, 0, 'YXZ'); c.rotation.set(0, Math.PI, 0); c.rotateX(-.94); g.add(m, c); R.add(g);
    };
    for (let i = -1; i < 9; i++) put((i * 44 + 30 + T.length) % T.length, -1);
    for (const q of [.27, .285, .44, .455, .47, .7, .717, .88]) { const s = q * T.length; put(s, T.at(s).k > 0 ? -1 : 1); }

    // Pit building on the infield side
    const pit = new Geo().box(150, 5, 12, '#eceae4', 0, 2.2, 0).box(152, .5, 14, '#ff4b1f', 0, 4.9, 0).box(120, 3.4, 9, '#30363f', 0, 6.8, 0).box(124, .5, 13, '#f4f1ea', 0, 8.7, 0);
    for (let i = 0; i < 18; i++) pit.box(6.4, 3.4, .2, i % 3 ? '#454c57' : '#59616d', -70 + i * 8.2, 1.6, 6.02);
    const pf = T.at(95, T.limit + 17), pm = new THREE.Mesh(pit.build(), this.mat); pm.position.set(pf.x, pf.y - .5, pf.z); pm.rotation.y = pf.heading - Math.PI / 2; pm.castShadow = pm.receiveShadow = true; R.add(pm);

    const ok = (x, z, y, e) => Math.abs(e) > 24 && fbm(x * .011 + 4, z * .011) > .49 && Math.hypot(x - pf.x, z - pf.z) > 95;
    const tr = this.tint(this.size(this.spots(1300, ok), .9, 2.1), ['#5b9140', '#72a648', '#4c8240', '#8cb551']);
    scatter(R, this.leafy(3), this.mat, tr); scatter(R, this.pine(), this.mat, this.tint(this.size(this.spots(420, ok), 1, 2.1), ['#3d6b42', '#4a7748']));

    // Ferris wheel
    const fx = 20, fz = 60 + 40, fy = this.ground(fx, fz), fw = new THREE.Group(), g = new Geo();
    for (const z of [-1.3, 1.3]) { g.add(new THREE.TorusGeometry(24, .28, 6, 48), '#f4f1ea', trs(0, 0, z)); for (let i = 0; i < 8; i++) g.box(.2, 48, .2, '#dfe3e8', 0, 0, z, 0, 0, i * Math.PI / 8); }
    fw.add(new THREE.Mesh(g.build(), this.mat)); fw.position.set(fx, fy + 27, fz); fw.rotation.y = .9; R.add(fw);
    const cab = [], cc = ['#ff4b1f', '#ffd23e', '#19b7a6', '#3b7ff0', '#e8467c']; for (let i = 0; i < 16; i++) { const m = new THREE.Mesh(new Geo().box(2.6, 2.6, 2.2, cc[i % 5], 0, -1.7, 0).box(2.7, .9, 2.3, '#dfeaf2', 0, -1.4, 0).build(), this.mat); fw.add(m); cab.push(m); }
    const wheel = fw.children[0]; this.anim.push(t => { const a = t * .07; wheel.rotation.z = a; cab.forEach((m, i) => { const b = a + i * Math.PI / 8; m.position.set(Math.cos(b) * 24, Math.sin(b) * 24, 0); }); });
    const legs = new Geo().box(1, 31, 1, '#c9ced6', -7, -13, 2.4, 0, 0, -.5).box(1, 31, 1, '#c9ced6', 7, -13, 2.4, 0, 0, .5).box(1, 31, 1, '#c9ced6', -7, -13, -2.4, 0, 0, -.5).box(1, 31, 1, '#c9ced6', 7, -13, -2.4, 0, 0, .5).build(); fw.add(new THREE.Mesh(legs, this.mat));
    if (this.lit) for (let i = 0; i < 40; i++) { const b = i / 40 * 6.283; this.glow(fx + Math.cos(b) * 24 * Math.cos(.9), fy + 27 + Math.sin(b) * 24, fz - Math.cos(b) * 24 * Math.sin(.9), cc[i % 5], 4); }

    // Balloons
    const prof = []; for (let i = 0; i <= 14; i++) { const t = i / 14; prof.push(new THREE.Vector2(Math.max(.05, 8 * Math.sin(Math.PI * Math.pow(t, .72)) + (t < .1 ? 1.4 : 0)), t * 20)); }
    for (let i = 0; i < 8; i++) {
      const c1 = cc[i % 5], b = new Geo().add(new THREE.LatheGeometry(prof, 20), (c, x, y, z) => c.set(Math.floor((Math.atan2(x, z) + 3.15) * 10 / 6.3) % 2 ? c1 : '#fdf8ec')).box(2, 1.6, 2, '#8a5a34', 0, -3.6, 0).build();
      const m = new THREE.Mesh(b, this.matD), a = i / 8 * 6.28, d = 300 + r() * 330, y0 = 75 + r() * 90, ph = r() * 6; R.add(m); this.anim.push(t => m.position.set(Math.cos(a + t * .003) * d, y0 + Math.sin(t * .2 + ph) * 5, Math.sin(a + t * .003) * d));
    }
    this.billboards(14, 3, 13, 2.4);
  }

  // ---------- city ----------
  city() {
    const R = this.root, r = this.rand, T = this.track;
    const win = (cols, dens) => canvasTex(256, 512, (g, W, H) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      for (let y = 0; y < 32; y++) { const row = r(); for (let x = 0; x < 16; x++) if (r() < dens * (row < .2 ? 1.8 : .8)) { g.globalAlpha = .35 + r() * .65; g.fillStyle = cols[r() * cols.length | 0]; g.fillRect(x * 16 + 2, y * 16 + 4, 12, 8); } } g.globalAlpha = 1;
    });
    const types = [
      { base: '#3c4458', e: win(['#ffdf9e', '#ffeec8', '#ffd07a'], .5) }, { base: '#4a5468', e: win(['#bfe3ff', '#e8f6ff', '#8fd0ff'], .55) }, { base: '#5b5160', e: win(['#ffc27a', '#ff9f6b', '#fff0d0'], .42) },
    ];
    const spots = [[], [], []], placed = [];
    const tryPut = (x, z, w, d, h, ry) => {
      const rad = Math.hypot(w, d) / 2, e = this.edge(x, z);
      if (Math.abs(e) < rad + 1.5 || (e > 0 && e + rad > 84)) return;
      if (placed.some(p => Math.hypot(p[0] - x, p[1] - z) < (p[2] + rad) * .8)) return;
      placed.push([x, z, rad]); spots[r() * 3 | 0].push({ x, z, y: this.ground(x, z) - .5, ry, sx: w, sy: h, sz: d, h });
      if (h > 60) this.glow(x, this.ground(x, z) + h + 3, z, '#ff3030', 6);
    };
    for (let s = 0; s < T.length; s += 17) for (const q of [-1, 1]) { const w = 13 + r() * 8, f = T.at(s, q * (T.limit + 13.5 + r() * 3)); tryPut(f.x, f.z, w, 13 + r() * 5, 16 + r() * r() * 70, f.heading); }
    for (let i = 0; i < 2600; i++) { const x = this.x0 + r() * this.w, z = this.z0 + r() * this.d; tryPut(x, z, 15 + r() * 14, 15 + r() * 14, 26 + Math.pow(r(), 2.2) * 125, (r() * 2 | 0) * Math.PI / 2); }
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0);
    types.forEach((t, i) => {
      // World-size windows: scale UVs per instance in the shader so every tower has the same storey height.
      const m = new THREE.MeshStandardMaterial({ color: t.base, roughness: .35, metalness: .3, envMap: this.env, envMapIntensity: .7, emissive: '#ffffff', emissiveMap: t.e, emissiveIntensity: .12 + this.lit * 1.15 });
      m.onBeforeCompile = s => {
        s.vertexShader = s.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
          #ifdef USE_INSTANCING
            vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
            vec2 k = abs(normal.y) > .5 ? vec2(0.) : vec2(floor((abs(normal.x) > .5 ? sc.z : sc.x) / 1.5 + .5) / 16., floor(sc.y / 2.8) / 32.);
            vEmissiveMapUv = uv * k + floor(vec2(instanceMatrix[3].x, instanceMatrix[3].z)) / 16.;
          #endif`);
      };
      scatter(R, box, m, spots[i], { receive: true });
    });

    // Vertical neon signs hanging over the street
    const words = [['拉麵', '#ff3d6e'], ['夜市', '#ffb21f'], ['DRIFT', '#19e0ff'], ['珍珠奶茶', '#ff7bd0'], ['HOTEL', '#7c6bff'], ['卡拉OK', '#39ff9c'], ['甩尾', '#ff4b1f'], ['24H', '#19e0ff'], ['麻辣鍋', '#ff2d2d'], ['BAR', '#ffd23e']];
    const mats = words.map(([w, c]) => {
      const tex = canvasTex(96, 384, g => {
        g.fillStyle = '#0a0c14'; g.fillRect(0, 0, 96, 384); g.strokeStyle = c; g.lineWidth = 6; g.shadowColor = c; g.shadowBlur = 14; g.strokeRect(8, 8, 80, 368);
        const n = w.length, s = Math.min(66, 330 / n); g.font = `900 ${s}px "PingFang TC","Noto Sans TC",sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        [...w].forEach((ch, i) => { const y = 192 + (i - (n - 1) / 2) * s * 1.08; g.fillStyle = c; g.fillText(ch, 48, y); g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText(ch, 48, y); });
      }, { repeat: false });
      return new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, color: new THREE.Color().setScalar(.5 + this.lit * .9) });
    });
    const ng = new THREE.PlaneGeometry(2.3, 9.2), byMat = mats.map(() => []);
    for (let s = 8, k = 0; s < T.length; s += 19, k++) {
      const q = k % 2 ? 1 : -1, f = T.at(s, q * (T.limit + 2.7)); if (Math.abs(this.edge(f.x, f.z)) < 1.6) continue;
      const i = k * 7 % words.length, y = f.y + 8.5 + r() * 5; byMat[i].push({ x: f.x, y, z: f.z, ry: f.heading + Math.PI, s: .8 + r() * .4 }); this.glow(f.x, y, f.z, words[i][1], 11);
      const p = T.at(s, q * (T.hw - 1)); this.pools.push({ x: p.x, y: p.y + .07, z: p.z, ry: p.heading, sx: 9, sy: 1, sz: 13, color: words[i][1] });
    }
    byMat.forEach((l, i) => l.length && scatter(R, ng, mats[i], l, { cast: false }));

    // Suspension bridge and skyline across the bay
    const br = new Geo(), bz = -620, tw = '#c9d2e6';
    br.box(1500, 3, 16, '#56607a', 0, 34, bz);
    for (const x of [-300, 300]) { for (const o of [-7, 7]) br.box(5, 150, 5, tw, x, 60, bz + o); br.box(5, 6, 20, tw, x, 128, bz).box(5, 6, 20, tw, x, 90, bz); }
    const cat = x => { const u = Math.abs(x) < 300 ? x / 300 : (Math.abs(x) - 750) / 450; return Math.abs(x) < 300 ? 42 + 90 * u * u : 34 + 98 * u * u; };
    for (let x = -740; x < 740; x += 20) {
      const y1 = cat(x), y2 = cat(x + 20), L = Math.hypot(20, y2 - y1);
      for (const o of [-7, 7]) { br.box(L, .9, .9, tw, x + 10, (y1 + y2) / 2, bz + o, 0, 0, Math.atan2(y2 - y1, 20)); br.box(.35, y1 - 34, .35, tw, x, (y1 + 34) / 2, bz + o); }
      this.glow(x, y1 + 1, bz + 7, '#9fd4ff', 9); this.glow(x, 37, bz + 8, '#ffcf8a', 8);
    }
    const bm = new THREE.Mesh(br.build(), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#6f8fd8', emissiveIntensity: this.lit * .3 })); R.add(bm);
    const sky = [], n = 150; for (let i = 0; i < n; i++) { const a = i / n * 6.283 + r() * .03, d = 1150 + r() * 350; sky.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, y: -4, ry: -a, sx: 34 + r() * 40, sy: 30 + Math.pow(r(), 2) * 190, sz: 34 + r() * 30 }); }
    const sm = new THREE.MeshStandardMaterial({ color: '#2c3650', emissive: '#ffffff', emissiveMap: types[0].e, emissiveIntensity: .1 + this.lit * 1.6, roughness: .8 }); scatter(R, box, sm, sky, { cast: false, tile: 900 });
    const land = new THREE.Mesh(new THREE.RingGeometry(1080, 1700, 60).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#252b3b' })); land.position.y = 0; R.add(land);

    const tr = this.along(26, 1.9, .5).filter(() => r() < .8); tr.forEach(o => { o.ry = o.ry2; o.y = T.at(o.at).y - .3; });
    scatter(R, this.palm(), this.matD, this.size(tr, .8, 1.1));
    this.billboards(7, 5.4, 9, 2.8);
  }

  // ---------- frame ----------
  update(t, camera, focus, height) {
    this.sky.position.copy(camera.position);
    this.sat?.update(camera.position, t);
    for (const q of this.sights || []) { const d = Math.hypot(q.x - camera.position.x, q.z - camera.position.z); q.board.material.opacity = smooth(20, 90, d) * smooth(q.far + 3600, q.far + 2400, d); q.board.visible = q.board.material.opacity > .02; }
    this.sky.material.uniforms.time.value = t;
    if (this.water) this.water.material.uniforms.time.value = t;
    if (this.glowMat) this.glowMat.uniforms.h.value = height * .5;
    for (const a of this.anim) a(t, camera.position);
    // Shadow box follows the car, snapped to texels to stop edges crawling.
    const s = 124 / 2048 * 8;
    this.sun.target.position.set(Math.round(focus.x / s) * s, Math.round(focus.y / s) * s, Math.round(focus.z / s) * s);
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 200);
  }

  dispose() {
    this.sat?.dispose();
    this.root.traverse(o => {
      o.geometry?.dispose();
      for (const m of [o.material].flat()) if (m) { for (const k of ['map', 'emissiveMap']) if (m[k] && m[k] !== glowTexture() && m[k] !== noiseTexture()) m[k].dispose(); m.dispose(); }
      if (o.isInstancedMesh) o.dispose();
      if (o.shadow) o.shadow.dispose?.();
    });
    this.water?.material.uniforms.depthMap.value.dispose();
    this.envRT.dispose(); this.root.removeFromParent();
  }
}
