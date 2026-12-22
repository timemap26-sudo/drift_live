// Watches the car and turns slides into named moves and points. Pure JS.
export const MOVES = { hand: '手煞車甩尾', brake: '煞車甩尾', power: '動力甩尾', feint: '慣性甩尾', spin: '360° 迴旋', donut: '原地甩圈' };

export class DriftScorer {
  constructor() { this.total = 0; this.best = 0; this.seen = {}; this.clear(); }
  clear() { Object.assign(this, { active: false, pts: 0, mult: 1, t: 0, off: 0, dir: 0, dirT: 0, name: '', wall: 0, wide: 0, long: false, spins: 0 }); }

  /** Returns an array of events: {type: 'move'|'bank'|'lost', ...}. */
  update(car, wallGap, dt, onRoad = true) {
    const ev = [], deg = Math.abs(car.beta) * 57.3, v = car.speed;
    const spin = car.mode === 'spin';
    const sliding = (car.mode === 'drift' && deg > 11 && v > 6.5) || (spin && car.modeT > .15);
    const move = (name, bonus, mult = .5) => {
      this.name = name; this.pts += bonus; this.mult = Math.min(8, this.mult + mult);
      this.seen[name] = (this.seen[name] || 0) + 1; ev.push({ type: 'move', name, bonus });
    };
    if (sliding) {
      if (!this.active) { this.clear(); this.active = true; this.entry = car.entry; move(MOVES[car.entry] || MOVES.power, 60, 0); }
      this.off = 0; this.t += dt;
      const rate = spin ? 260 : deg * Math.min(v, 45) * .42;
      this.pts += rate * dt * (onRoad ? 1 : .3);
      const dir = Math.sign(car.beta);
      if (!spin && deg > 15) {
        if (this.dir && dir !== this.dir) { move('連續換向', 250, 1); this.dirT = 0; }
        this.dir = dir;
      }
      if (car.entry === 'spin' && this.entry !== 'spin' && spin) { this.entry = 'spin'; }
      const turns = spin ? Math.floor(car.spun / 6.283) : 0;
      if (spin && turns > this.spins) { this.spins = turns; move(car.entry === 'donut' ? `甩圈 ×${turns}` : turns > 1 ? `${turns * 360}° 迴旋` : '360° 迴旋', 400, 1); }
      if (!spin) this.spins = 0;
      this.wide = !spin && deg > 40 ? this.wide + dt : 0;
      if (this.wide > .7) { this.wide = -2.5; move('大角度甩尾', 300); }
      this.wall = !spin && wallGap < 1.25 && v > 12 ? this.wall + dt : 0;
      if (this.wall > .35) { this.wall = -2; move('貼牆甩尾', 350, 1); }
      if (!this.long && this.t > 4) { this.long = true; move('超長甩尾', 400, 1); }
    } else if (this.active) {
      this.off += dt;
      if (this.off > .85) {
        const pts = Math.round(this.pts * this.mult / 10) * 10;
        if (pts > 150) { this.total += pts; this.best = Math.max(this.best, pts); ev.push({ type: 'bank', pts }); }
        this.clear();
      }
    }
    return ev;
  }
  crash() { if (!this.active) return null; const p = Math.round(this.pts * this.mult); this.clear(); return p > 150 ? { type: 'lost', pts: p } : null; }
  get live() { return Math.round(this.pts / 10) * 10; }
}
