import * as THREE from '../vendor/three.min.js';
import { Geo, trs, glowTexture, clamp, lerp } from './util.js';

// Body shells are lofted from cross-sections along z (nose is +z). Each station:
// [z, half width, sill height, belt height, deck height]
const BODIES = {
  hatch: {
    st: [[-2.02, .70, .34, .74, .86], [-1.96, .80, .26, .80, .93], [-1.5, .845, .22, .82, .96], [-.6, .85, .2, .80, .93], [.6, .85, .2, .78, .90], [1.25, .84, .22, .74, .86], [1.8, .81, .24, .68, .78], [2.0, .74, .26, .60, .68], [2.07, .62, .32, .52, .58]],
    cab: { zr: -1.78, zrt: -1.05, zft: -.12, zf: .78, hw: .74, ht: .57, yb: .90, yt: 1.33 }, wing: 'lip', two: true,
  },
  coupe: {
    st: [[-2.2, .72, .34, .72, .84], [-2.14, .84, .26, .80, .92], [-1.6, .89, .21, .83, .95], [-.6, .875, .19, .78, .90], [.6, .87, .19, .75, .86], [1.3, .885, .2, .72, .83], [1.9, .85, .2, .64, .73], [2.15, .76, .22, .55, .62], [2.23, .62, .28, .47, .52]],
    cab: { zr: -1.62, zrt: -.72, zft: .02, zf: .86, hw: .75, ht: .56, yb: .87, yt: 1.27 }, wing: 'duck',
  },
  gt: {
    st: [[-2.2, .78, .36, .74, .86], [-2.14, .90, .26, .84, .95], [-1.5, .95, .19, .86, .97], [-.6, .90, .17, .76, .87], [.5, .90, .17, .70, .80], [1.35, .94, .18, .72, .82], [1.95, .90, .17, .60, .68], [2.22, .78, .18, .48, .54], [2.3, .62, .22, .40, .44]],
    cab: { zr: -1.55, zrt: -.55, zft: .12, zf: 1.02, hw: .74, ht: .55, yb: .84, yt: 1.19 }, wing: 'big',
  },
};

function loft(rings) {
  const pos = [], idx = [], m = rings[0].length;
  for (const r of rings) for (const p of r) pos.push(...p);
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < m - 1; j++) {
    const a = i * m + j, b = a + 1, c = a + m, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  const cap = (k, flip) => {
    const c = pos.length / 3; const r = rings[k];
    pos.push(0, r.reduce((s, p) => s + p[1], 0) / m, r[0][2]);
    for (let j = 0; j < m - 1; j++) flip ? idx.push(c, k * m + j + 1, k * m + j) : idx.push(c, k * m + j, k * m + j + 1);
  };
  cap(0, true); cap(rings.length - 1, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function bodyRing([z, w, y0, y1, y2]) {
  const half = [[w * .8, y0], [w * .97, y0 + .05], [w, lerp(y0, y1, .45)], [w * .985, y1 - .04], [w * .93, lerp(y1, y2, .55)], [w * .8, y2 - .015], [w * .4, y2 + .012]];
  const r = half.map(([x, y]) => [x, y, z]);
  // right side bottom, up and over, down the left side, and closed underneath
  return [...r, ...r.slice().reverse().map(([x, y, q]) => [-x, y, q]), r[0]];
}

const wheelGeo = (() => {
  const g = new Geo();
  g.cyl(.335, .335, .25, 24, '#17181b', 0, 0, 0, 0, 0, Math.PI / 2);
  g.cyl(.235, .235, .262, 20, '#3a3d44', 0, 0, 0, 0, 0, Math.PI / 2);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      g.add(new THREE.BoxGeometry(.03, .22, .055), '#e9ebef', new THREE.Matrix4().makeRotationX(a).multiply(trs(s * .128, .11, 0)));
    }
    g.cyl(.05, .05, .03, 10, '#c9ccd3', s * .135, 0, 0, 0, 0, Math.PI / 2);
  }
  const rim = new THREE.TorusGeometry(.232, .016, 6, 24).rotateY(Math.PI / 2);
  g.add(rim, '#eef0f4', trs(.125)); g.add(rim, '#eef0f4', trs(-.125));
  return g.build();
})();

const shadowMatCache = {};
const wheelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5, metalness: .35 });
const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, metalness: .2 });
const glassMat = new THREE.MeshStandardMaterial({ color: '#0b1118', roughness: .06, metalness: .6, envMapIntensity: 1.3 });

export class CarModel {
  constructor(kind, color, { player = false, accent = '#f4f1ea', number = null } = {}) {
    const B = BODIES[kind], c = B.cab;
    this.group = new THREE.Group();
    this.tilt = new THREE.Group();
    this.group.add(this.tilt);

    const paint = this.paint = new THREE.MeshStandardMaterial({ color, roughness: .24, metalness: .1, envMapIntensity: .6 });
    const shell = new THREE.Mesh(loft(B.st.map(bodyRing)), paint);
    this.tilt.add(shell);

    // Cabin: glass loft with painted roof and pillars.
    const cr = (z, hb, yb, ht, yt) => {
      const h = [[hb, yb], [lerp(hb, ht, .85), lerp(yb, yt, .85)], [ht * .93, yt], [ht * .4, yt + .018]].map(([x, y]) => [x, y, z]);
      return [...h, ...h.slice().reverse().map(([x, y, q]) => [-x, y, q]), h[0]];
    };
    const yb = c.yb - .08;
    this.tilt.add(new THREE.Mesh(loft([
      cr(c.zr, c.hw * .94, yb, c.hw * .9, c.yb - .02), cr(c.zrt, c.hw, yb, c.ht, c.yt - .015),
      cr((c.zrt + c.zft) / 2, c.hw, yb, c.ht * 1.02, c.yt), cr(c.zft, c.hw, yb, c.ht, c.yt - .02), cr(c.zf, c.hw * .95, yb, c.hw * .9, c.yb - .04),
    ]), glassMat));
    const roofRing = (z, y, k) => {
      const h = [[c.ht * 1.0 * k, y - .055], [c.ht * .96 * k, y + .012], [c.ht * .42 * k, y + .036]].map(([x, yy]) => [x, yy, z]);
      return [...h, ...h.slice().reverse().map(([x, yy, q]) => [-x, yy, q]), h[0]];
    };
    const painted = [new THREE.Mesh(loft([roofRing(c.zrt - .05, c.yt - .03, .98), roofRing(c.zrt + .1, c.yt - .005, 1.01), roofRing((c.zrt + c.zft) / 2, c.yt + .002, 1.03), roofRing(c.zft - .06, c.yt - .012, 1.01), roofRing(c.zft + .04, c.yt - .045, .98)]), paint)];
    const strut = (a, b, w, d, mat = paint) => {
      const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b), m = new THREE.Mesh(new THREE.BoxGeometry(w, A.distanceTo(Bv), d), mat);
      m.position.copy(A).lerp(Bv, .5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), Bv.sub(A).normalize());
      return m;
    };
    for (const s of [-1, 1]) {
      painted.push(strut([s * c.hw * .93, c.yb - .05, c.zf - .06], [s * c.ht * .96, c.yt - .03, c.zft], .055, .07));
      painted.push(strut([s * c.hw * .95, c.yb - .05, c.zr + .12], [s * c.ht * .97, c.yt - .03, c.zrt], .07, .2));
      painted.push(strut([s * c.hw * .995, c.yb - .05, -.42], [s * c.ht * 1.0, c.yt - .04, -.40], .05, .075));
    }
    painted.forEach(m => this.tilt.add(m));

    // Dark trim, arches, lights, stripes.
    const t = new Geo(), ink = '#101216';
    const front = B.st[B.st.length - 1], rear = B.st[0], fz = front[0], rz = rear[0];
    const wz = this.wheelZ = [1.32, -1.28], wx = Math.max(...B.st.map(s => s[1]));
    for (const z of wz) t.cyl(.385, .385, wx * 2 + .012, 22, '#07080a', 0, .335, z, 0, 0, Math.PI / 2);
    t.box(wx * 1.72, .05, .32, ink, 0, .2, fz - .14);                                   // splitter
    t.box(wx * 1.05, .13, .05, '#0a0b0d', 0, .37, fz - .015);                           // grille
    t.box(wx * 1.5, .16, .12, ink, 0, .33, rz + .03);                                   // diffuser
    for (const x of [-.36, -.12, .12, .36]) t.box(.02, .14, .16, '#2b2e35', x, .3, rz - .01);
    for (const s of [-1, 1]) {
      t.box(.07, .07, 2.0, ink, s * (wx - .02), .215, .02);                             // side skirt
      t.box(.13, .09, .1, ink, s * (c.hw + .12), c.yb + .06, c.zf - .22);               // mirror
      t.cyl(.055, .055, .14, 12, '#b9bcc4', s * .46, .3, rz - .03, Math.PI / 2);        // exhaust
      t.box(.012, .012, .16, ink, s * (wx - .005), .7, -.25);                           // handle
    }
    if (B.wing === 'big') {
      t.box(1.72, .035, .34, ink, 0, 1.27, rz + .16, -.12);
      for (const s of [-1, 1]) { t.box(.03, .4, .16, ink, s * .5, 1.09, rz + .2); t.box(.025, .16, .4, ink, s * .86, 1.25, rz + .16); }
    } else if (B.wing === 'duck') {
      t.box(1.44, .035, .26, ink, 0, 1.1, rz + .13, -.16);
      for (const s of [-1, 1]) t.box(.03, .19, .12, ink, s * .52, 1.0, rz + .17);
    } else t.box(1.3, .04, .2, ink, 0, c.yt - .05, c.zrt - .12, -.1);
    const trim = new THREE.Mesh(t.build(), trimMat); this.tilt.add(trim);

    const rb = B.st[1], tail = new Geo().box(rb[1] * 1.62, .15, .05, '#0b0c0f', 0, rb[3] - .07, rz).box(.42, .13, .03, '#f4f1ea', 0, rb[3] - .27, rz - .015).box(.3, .05, .035, '#15181d', 0, rb[3] - .27, rz - .016);
    this.tilt.add(new THREE.Mesh(tail.build(), trimMat));
    const flare = new THREE.TorusGeometry(.395, .036, 6, 18, Math.PI).rotateY(Math.PI / 2);
    for (const z of wz) for (const s of [-1, 1]) {
      const f = new THREE.Mesh(flare, paint); f.position.set(s * (wx - .012), .335, z); this.tilt.add(f);
    }
    // Livery: twin stripes following the hood, roof and boot.
    const stripeMat = new THREE.MeshStandardMaterial({ color: accent, roughness: .35, metalness: .15, side: THREE.DoubleSide });
    const deck = z => { const S = B.st; let i = 0; while (i < S.length - 2 && S[i + 1][0] < z) i++; const f = clamp((z - S[i][0]) / (S[i + 1][0] - S[i][0]), 0, 1); return lerp(S[i][4], S[i + 1][4], f) + .021; };
    const stripe = (z0, z1, yf, x0, x1) => {
      const pos = [], idx = [], n = 10;
      for (let i = 0; i <= n; i++) { const z = lerp(z0, z1, i / n), y = yf(z); pos.push(x0, y, z, x1, y, z); if (i < n) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
    };
    if (B.two) {
      // Panda-style lower half
      for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(.02, .2, 1.72), stripeMat); p.position.set(s * (wx - .004), .4, .02); this.tilt.add(p); }
      this.tilt.add(new THREE.Mesh(stripe(c.zf + .02, fz - .2, deck, -.5, .5), new THREE.MeshStandardMaterial({ color: '#14161a', roughness: .4, side: THREE.DoubleSide })));
    } else for (const [a, b] of [[.08, .3], [-.3, -.08]]) {
      this.tilt.add(new THREE.Mesh(stripe(c.zf - .02, fz - .06, deck, a, b), stripeMat));
      this.tilt.add(new THREE.Mesh(stripe(c.zrt, c.zft, () => c.yt + .042, a, b), stripeMat));
    }

    this.headMat = new THREE.MeshStandardMaterial({ color: '#dfe7ee', emissive: '#fff4d8', emissiveIntensity: .25, roughness: .15 });
    this.tailMat = new THREE.MeshStandardMaterial({ color: '#7a0c0c', emissive: '#ff1408', emissiveIntensity: .9, roughness: .3 });
    const fs = B.st[B.st.length - 2], rs = B.st[1];
    for (const s of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(.34, .1, .14), this.headMat);
      h.position.set(s * (fs[1] - .19), fs[3] - .015, fs[0] - .035); h.rotation.y = s * .32; this.tilt.add(h);
      const bz = new THREE.Mesh(new THREE.BoxGeometry(.4, .15, .13), glassMat);
      bz.position.set(s * (fs[1] - .19), fs[3] - .015, fs[0] - .042); bz.rotation.y = s * .32; this.tilt.add(bz);
      const r = new THREE.Mesh(new THREE.BoxGeometry(.36, .09, .05), this.tailMat);
      r.position.set(s * (rs[1] - .3), rs[3] - .07, rz - .015); this.tilt.add(r);
    }

    this.wheels = [];
    for (const [i, z] of wz.entries()) for (const s of [-1, 1]) {
      const hub = new THREE.Group(), w = new THREE.Mesh(wheelGeo, wheelMat);
      hub.position.set(s * (wx - .10), .335, z); hub.add(w); this.group.add(hub);
      this.wheels.push({ hub, w, front: i === 0 });
    }

    // Glows and flames.
    const spr = (color, size, x, y, z) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false }));
      s.scale.setScalar(size); s.position.set(x, y, z); this.tilt.add(s); return s;
    };
    this.tailGlow = [-1, 1].map(s => spr('#ff2414', .95, s * (rs[1] - .28), rs[3] - .07, rz - .06));
    this.headGlow = [-1, 1].map(s => spr('#ffeccb', 1.1, s * (fs[1] - .19), fs[3], fs[0] + .12));
    if (player) {
      const fm = new THREE.MeshBasicMaterial({ color: '#58b7ff', transparent: true, opacity: .85, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
      this.flames = [-1, 1].map(s => {
        const f = new THREE.Mesh(new THREE.ConeGeometry(.085, 1, 10, 1, true).translate(0, .5, 0).rotateX(-Math.PI / 2), fm);
        f.position.set(s * .46, .3, rz - .08); f.visible = false; this.tilt.add(f); return f;
      });
      this.flameGlow = spr('#4aa8ff', 1.8, 0, .32, rz - .4);
    }
    // Soft contact shadow so the car sits on the road at any time of day.
    const sm = shadowMatCache.m ||= new THREE.MeshBasicMaterial({ map: glowTexture(), color: '#000', transparent: true, opacity: .62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 6).rotateX(-Math.PI / 2), sm);
    blob.position.y = .03; this.group.add(blob);
    this.under = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 7.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: glowTexture(), color: accent, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, fog: false }));
    this.under.position.y = .035; this.group.add(this.under);

    this.group.traverse(o => { if (o.isMesh && o.material !== sm && !o.material.transparent) o.castShadow = true; });
    this.roll = this.pitch = this.spin = 0; this.lamps = 0;
    this.up = new THREE.Vector3(); this.fwd = new THREE.Vector3(); this.left = new THREE.Vector3(); this.m = new THREE.Matrix4();
  }

  setEnv(env) { this.group.traverse(o => { if (o.isMesh && o.material.isMeshStandardMaterial) o.material.envMap = env; }); }

  setLamps(k, glowUnder) {
    this.lamps = k;
    this.headMat.emissiveIntensity = .25 + k * 3;
    this.headGlow.forEach(s => { s.material.opacity = k * .75; });
    this.under.material.opacity = glowUnder ? k * .5 : 0;
  }

  setPaint(color, accent) { this.paint.color.set(color); }

  /** st: {steer(rad,+left), v, latA(+left), longA, brake, boost, t} ; f: track frame under the car */
  update(dt, x, y, z, heading, grade, bankLeft, f, st) {
    // Build the ground normal from the track's slope and banking.
    this.up.set(-grade * f.tx + bankLeft * f.tz, 1, -grade * f.tz - bankLeft * f.tx).normalize();
    this.fwd.set(Math.sin(heading), 0, Math.cos(heading));
    this.fwd.addScaledVector(this.up, -this.fwd.dot(this.up)).normalize();
    this.left.crossVectors(this.up, this.fwd);
    this.m.makeBasis(this.left, this.up, this.fwd);
    this.group.quaternion.setFromRotationMatrix(this.m);
    this.group.position.set(x, y, z);

    const k = Math.min(1, dt * 7);
    this.roll += (clamp(st.latA * .0068, -.085, .085) - this.roll) * k;
    this.pitch += (clamp(-st.longA * .0055, -.045, .05) - this.pitch) * k;
    this.tilt.rotation.set(this.pitch, 0, this.roll);
    this.tilt.position.y = (st.v > 12 ? Math.sin(st.t * 47) * .0035 : 0);
    this.spin += st.v * dt / .335;
    for (const w of this.wheels) {
      if (w.front) w.hub.rotation.y = st.steer;
      w.w.rotation.x = w.front || !st.lockRear ? this.spin : w.w.rotation.x;
    }
    this.tailMat.emissiveIntensity = st.brake ? 5 : .8 + this.lamps * 1.4;
    this.tailGlow.forEach(s => { s.material.opacity = st.brake ? .85 : this.lamps * .4; });
    if (this.flames) {
      const on = st.boost;
      this.flames.forEach(f2 => { f2.visible = on; f2.scale.set(1, 1, .8 + Math.random() * .9); });
      this.flameGlow.material.opacity = on ? .8 : 0;
    }
  }

  dispose() { this.group.removeFromParent(); }
}
