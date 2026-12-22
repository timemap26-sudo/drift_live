// Pure geometry: turns control points into evenly spaced samples and answers
// "where on the track is this point". No rendering, so it also runs in Node.
export const STEP = 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Track {
  constructor(def) {
    this.def = def;
    this.hw = def.halfWidth;
    this.verge = def.verge;
    this.limit = def.halfWidth + def.verge;
    const dense = [];
    // The lap starts at the second point so the grid sits on a straight.
    const P = [...def.points.slice(1), def.points[0]], n = P.length;
    for (let i = 0; i < n; i++) {
      const p0 = P[(i + n - 1) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
      const d = (a, b) => Math.sqrt(Math.hypot(a[0] - b[0], a[1] - b[1]));   // centripetal
      const t1 = d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
      for (let k = 0; k < 40; k++) {
        const t = t1 + (t2 - t1) * k / 40;
        dense.push([0, 1, 2].map(c => {
          const L = (a, b, ta, tb) => (a * (tb - t) + b * (t - ta)) / (tb - ta);
          const A1 = L(p0[c], p1[c], 0, t1), A2 = L(p1[c], p2[c], t1, t2), A3 = L(p2[c], p3[c], t2, t3);
          const B1 = L(A1, A2, 0, t2), B2 = L(A2, A3, t1, t3);
          return L(B1, B2, t1, t2);
        }));
      }
    }
    // Even arc-length resampling.
    const cum = [0];
    for (let i = 0; i < dense.length; i++) {
      const a = dense[i], b = dense[(i + 1) % dense.length];
      cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    this.length = cum[dense.length];
    const N = this.n = Math.round(this.length / STEP);
    this.ds = this.length / N;
    this.x = new Float32Array(N); this.y = new Float32Array(N); this.z = new Float32Array(N);
    for (let i = 0, j = 0; i < N; i++) {
      const s = i * this.ds;
      while (cum[j + 1] < s) j++;
      const f = (s - cum[j]) / (cum[j + 1] - cum[j]);
      const a = dense[j], b = dense[(j + 1) % dense.length];
      this.x[i] = a[0] + (b[0] - a[0]) * f; this.z[i] = a[1] + (b[1] - a[1]) * f; this.y[i] = a[2] + (b[2] - a[2]) * f;
    }
    this.x = this.smooth(this.x, 4, 3); this.z = this.smooth(this.z, 4, 3); this.y = this.smooth(this.y, 12, 3);
    this.tx = new Float32Array(N); this.tz = new Float32Array(N);
    this.k = new Float32Array(N); this.grade = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i + N - 1) % N, b = (i + 1) % N;
      const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a], l = Math.hypot(dx, dz);
      this.tx[i] = dx / l; this.tz[i] = dz / l; this.grade[i] = (this.y[b] - this.y[a]) / l;
    }
    for (let i = 0; i < N; i++) {
      const a = (i + N - 1) % N, b = (i + 1) % N;
      let d = Math.atan2(this.tx[b], this.tz[b]) - Math.atan2(this.tx[a], this.tz[a]);
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.k[i] = d / (2 * this.ds);                    // + = left-hand bend
    }
    this.k = this.smooth(this.k, 3, 2);
    this.bank = this.smooth(this.k.map(k => clamp(k * 3, -0.07, 0.07)), 8, 2);
  }

  smooth(a, r, passes) {
    const N = a.length;
    for (let p = 0; p < passes; p++) {
      const o = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        let s = 0;
        for (let j = -r; j <= r; j++) s += a[(i + j + N) % N];
        o[i] = s / (2 * r + 1);
      }
      a = o;
    }
    return a;
  }

  /** Nearest point on the centre line. lat is + to the left. */
  locate(x, z, hint = -1) {
    const N = this.n;
    let best = -1, bd = Infinity;
    const lo = hint < 0 ? 0 : hint - 25, hi = hint < 0 ? N : hint + 26;
    for (let k = lo; k < hi; k++) {
      const i = (k + N) % N;
      const d = (x - this.x[i]) ** 2 + (z - this.z[i]) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    const i = best, dx = x - this.x[i], dz = z - this.z[i];
    const along = clamp(dx * this.tx[i] + dz * this.tz[i], -this.ds, this.ds);
    return this.at(((i * this.ds + along) + this.length) % this.length, null, i, x, z);
  }

  /** Interpolated frame at arc length s. */
  at(s, lat = 0, idx = null, x = 0, z = 0) {
    const N = this.n;
    s = ((s % this.length) + this.length) % this.length;
    const q = s / this.ds, a = Math.floor(q) % N, b = (a + 1) % N, f = q - Math.floor(q);
    const mix = arr => arr[a] + (arr[b] - arr[a]) * f;
    let tx = mix(this.tx), tz = mix(this.tz);
    const l = Math.hypot(tx, tz); tx /= l; tz /= l;
    const cx = mix(this.x), cz = mix(this.z), bank = mix(this.bank);
    if (lat === null) lat = (x - cx) * tz - (z - cz) * tx;
    return {
      i: idx ?? a, s, lat, tx, tz, bank, k: mix(this.k), grade: mix(this.grade),
      x: cx + tz * lat, z: cz - tx * lat, y: mix(this.y) - bank * lat,
      heading: Math.atan2(tx, tz),
    };
  }

  /** Corner speed profile used by the rivals. */
  speedProfile(latAcc, brake, accel, top) {
    const N = this.n, v = new Float32Array(N);
    for (let i = 0; i < N; i++) v[i] = Math.min(top, Math.sqrt(latAcc / Math.max(1e-4, Math.abs(this.k[i]))));
    for (let i = 2 * N - 1; i >= 0; i--) {
      const a = i % N, b = (a + 1) % N;
      v[a] = Math.min(v[a], Math.sqrt(v[b] ** 2 + 2 * brake * this.ds));
    }
    for (let i = 0; i < 2 * N; i++) {
      const a = i % N, b = (a + 1) % N;
      v[b] = Math.min(v[b], Math.sqrt(v[a] ** 2 + 2 * accel * this.ds));
    }
    return v;
  }
}
