import { clamp, lerp } from './util.js';

/** Rivals run on the lap's speed profile and shift sideways to use the road and pass. */
export class Rival {
  constructor(track, slot, skill, name, level = 1) {
    this.T = track; this.name = name; this.skill = skill; this.slot = slot;
    this.profile = track.speedProfile((6.2 + skill * 4) * level, 8, 5.2, (43 + skill * 11) * Math.sqrt(level));
    this.home = (slot % 2 ? 1 : -1) * (1.3 + slot * .25);
    this.reset(0, 0);
  }
  reset(s, lat) { Object.assign(this, { s, lat, v: 0, dist: this.T.open ? s - this.T.start : s > this.T.length / 2 ? s - this.T.length : s, slip: 0, lap: 0, latV: 0, finish: 0, push: 0, react: .1 + this.slot * .07 }); }

  update(dt, go, cars, playerDist) {
    const T = this.T, f = T.at(this.s), i = f.i;
    let want = go ? this.profile[T.idx(i + 3)] : 0;
    // Gentle rubber band keeps the race close without being obvious.
    want *= 1 + clamp((playerDist - this.dist) * .0014, -.13, .10);
    const kA = T.k[T.idx(i + 14)];
    let line = clamp(kA * 120, -1, 1) * (T.hw - 2.2) * .8 + this.home * (1 - Math.min(1, Math.abs(kA) * 50));
    for (const o of cars) {
      if (o === this) continue;
      const gap = ((o.s - this.s + T.length * 1.5) % T.length) - T.length / 2;
      if (gap > 0 && gap < 11 + this.v * .25 && Math.abs(o.lat - this.lat) < 2.3) {
        if (this.v > o.v - 1) { line = o.lat + (o.lat > 0 ? -1 : 1) * 2.7; if (gap < 5.6) want = Math.min(want, o.v - .5); }
      }
    }
    line = clamp(line, -T.hw + 1.1, T.hw - 1.1);
    if (T.open) want = Math.min(want, Math.sqrt(10 * Math.max(0, T.length - 12 - this.slot * 7 - this.s)));   // stop before the road ends
    if (go && (this.react -= dt) > 0) want = 0;
    const acc = this.v < want ? Math.min(7.5, 235 / Math.max(8, this.v)) * (.85 + this.skill * .2) : -13;
    this.braking = this.v > want + 1.2;
    this.v = this.v < want ? Math.min(want, this.v + acc * dt) : Math.max(want, this.v + acc * dt);
    this.latV += (clamp((line - this.lat) * 1.3, -4.2, 4.2) * Math.min(1, this.v / 12) - this.latV) * Math.min(1, dt * 4);
    this.push *= Math.exp(-dt * 4);
    this.lat = clamp(this.lat + (this.latV + this.push) * dt, -T.limit + 1, T.limit - 1);
    const ds = this.v * dt / Math.max(.6, 1 - f.k * this.lat);
    this.s += ds; this.dist += ds;
    if (this.s >= T.length) this.s = T.open ? T.length : this.s - T.length;
    const slide = clamp(-f.k * this.v * this.v * .032, -.42, .42) * (Math.abs(f.k) > .012 ? 1 : .35);
    this.slip = lerp(this.slip, slide, Math.min(1, dt * 4));
    const p = this.pose = T.at(this.s, this.lat);
    this.x = p.x; this.z = p.z; this.y = p.y;
    this.heading = p.heading + (this.v > 1 ? Math.atan2(this.latV, Math.max(6, this.v)) : 0) - this.slip;
    this.latA = f.k * this.v * this.v;
  }
}
