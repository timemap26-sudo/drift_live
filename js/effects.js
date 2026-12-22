import * as THREE from '../vendor/three.min.js';
import { glowTexture, noiseTexture, clamp } from './util.js';

/** Billboarded puffs drawn as one instanced mesh. */
class Puffs {
  constructor(scene, n, additive) {
    this.n = n; this.i = 0; this.p = Array.from({ length: n }, () => ({ life: 0 }));
    const q = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.index = q.index; g.attributes.position = q.attributes.position; g.attributes.uv = q.attributes.uv;
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.r = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('ofs', this.a); g.setAttribute('col', this.b); g.setAttribute('rot', this.r); g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { map: { value: glowTexture() }, nz: { value: noiseTexture() }, soft: { value: additive ? 0 : 1 } },
      vertexShader: `attribute vec4 ofs, col; attribute vec2 rot; varying vec4 c; varying vec2 u; varying float s, lift;
        void main(){ c = col; u = uv; s = rot.x; vec4 p = viewMatrix * vec4(ofs.xyz, 1.); float k = cos(s), n = sin(s); vec2 q = mat2(k, n, -n, k) * position.xy * ofs.w; p.xy += q;
        lift = ofs.y + viewMatrix[1][0] * q.x + viewMatrix[1][1] * q.y - rot.y; gl_Position = projectionMatrix * p; }`,
      fragmentShader: `uniform sampler2D map, nz; uniform float soft; varying vec4 c; varying vec2 u; varying float s, lift;
        void main(){ vec2 d = u - .5; float r = length(d) * 2.; float a = soft > .5 ? (1. - smoothstep(.15, 1., r + (texture2D(nz, u * .35 + s).r - .5) * .9)) * (1. - smoothstep(.7, 1., r)) * smoothstep(0., .9, lift) : texture2D(map, u).a;
          gl_FragColor = vec4(c.rgb, c.a * a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; scene.add(this.mesh);
  }
  emit(o) { Object.assign(this.p[this.i], o, { t: 0, y0: o.y - .2 }); this.i = (this.i + 1) % this.n; }
  update(dt) {
    let k = 0;
    for (const p of this.p) {
      if (p.life <= 0 || (p.t += dt) > p.life) { p.life = 0; continue; }
      const f = p.t / p.life, d = Math.exp(-dt * (p.damp || 1.5));
      p.vx *= d; p.vz *= d; p.vy = p.vy * d + (p.g || 0) * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      this.a.setXYZW(k, p.x, p.y, p.z, p.s0 + (p.s1 - p.s0) * Math.sqrt(f));
      this.b.setXYZW(k, p.r, p.gr, p.b, p.a * Math.min(1, f * 12) * (1 - f) * (1 - f * .3));
      this.r.setXY(k, p.rot + p.t * p.w, p.y0); k++;
    }
    this.mesh.geometry.instanceCount = k; this.a.needsUpdate = this.b.needsUpdate = this.r.needsUpdate = true;
  }
  clear() { this.p.forEach(p => { p.life = 0; }); }
}

const R = Math.random;
export class Effects {
  constructor(scene) {
    this.smoke = new Puffs(scene, 320, false);
    this.sparks = new Puffs(scene, 90, true);
    const N = this.N = 1500; this.k = 0; this.last = {};
    const g = new THREE.BufferGeometry(), idx = new Uint16Array(N * 6);
    for (let i = 0; i < N; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
    this.pos = new THREE.BufferAttribute(new Float32Array(N * 12), 3).setUsage(THREE.DynamicDrawUsage);
    this.al = new THREE.BufferAttribute(new Float32Array(N * 4), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('al', this.al); g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.skid = new THREE.Mesh(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: 'attribute float al; varying float a; void main(){ a = al; gl_Position = projectionMatrix * viewMatrix * vec4(position,1.); }',
      fragmentShader: 'varying float a; void main(){ gl_FragColor = vec4(.018,.018,.022,a); }',
    }));
    this.skid.frustumCulled = false; this.skid.renderOrder = 1; scene.add(this.skid);
    this.tint = [.92, .93, .95];
  }
  setLight(world) { const t = world.t, k = t.stars > .5 ? .34 : 1; this.tint = [.95 * k * (.6 + .4 * t.sun.r), .95 * k * (.6 + .4 * t.sun.g), .97 * k * (.6 + .4 * Math.max(t.sun.b, .7))]; if (t.stars > .5) this.tint = [.36, .39, .5]; }

  /** Extends the tyre mark of wheel `id` to this point; strength 0 lifts the pen. */
  mark(id, x, y, z, nx, nz, strength) {
    const l = this.last[id];
    if (strength < .05) { this.last[id] = null; return; }
    if (l && Math.hypot(l.x - x, l.z - z) < .32) return;
    const w = .115, c = { x, y, z, ax: x + nx * w, az: z + nz * w, bx: x - nx * w, bz: z - nz * w, s: strength };
    if (l && Math.hypot(l.x - x, l.z - z) < 4) {
      const o = this.k * 4, p = this.pos, a = this.al;
      p.setXYZ(o, l.ax, l.y, l.az); p.setXYZ(o + 1, l.bx, l.y, l.bz); p.setXYZ(o + 2, c.ax, y, c.az); p.setXYZ(o + 3, c.bx, y, c.bz);
      a.setX(o, l.s); a.setX(o + 1, l.s); a.setX(o + 2, strength); a.setX(o + 3, strength);
      p.needsUpdate = a.needsUpdate = true; this.k = (this.k + 1) % this.N;
    }
    this.last[id] = c;
  }
  puff(x, y, z, vx, vz, k, dirt) {
    const c = dirt || this.tint, s = .8 + R() * .3;
    this.smoke.emit({ x: x + (R() - .5) * .4, y: y + .15, z: z + (R() - .5) * .4, vx: vx * .28 + (R() - .5) * 1.8, vy: .7 + R() * .9, vz: vz * .28 + (R() - .5) * 1.8, life: .9 + R() * .9 * k, s0: .5, s1: 2.4 + 3.4 * k * s, r: c[0], gr: c[1], b: c[2], a: .5 * clamp(k, .2, 1), rot: R() * 6, w: (R() - .5) * 1.2 });
  }
  spark(x, y, z, vx, vz, n) {
    for (let i = 0; i < n; i++) this.sparks.emit({ x, y: y + .4 + R() * .3, z, vx: vx * .5 + (R() - .5) * 9, vy: 1 + R() * 4, vz: vz * .5 + (R() - .5) * 9, g: -12, damp: .6, life: .25 + R() * .4, s0: .2, s1: .05, r: 3, gr: 1.6, b: .5, a: 1, rot: 0, w: 0 });
  }
  update(dt) { this.smoke.update(dt); this.sparks.update(dt); }
  clear() { this.smoke.clear(); this.sparks.clear(); this.al.array.fill(0); this.al.needsUpdate = true; this.last = {}; }
}
