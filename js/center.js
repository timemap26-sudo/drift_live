// Learns which way of holding the tablet means "straight ahead". Pure JS, tested in Node.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Center {
  constructor() { this.zero = 0; this.log = []; }

  add(raw, t) {
    this.log.push([t, raw]);
    while (this.log.length > 2 && this.log[0][0] < t - 2) this.log.shift();
  }
  /** Readings stop being comparable when the picture is turned. */
  forget() { this.log = []; }

  /** Straight ahead = the middle reading of the last `span` seconds, so one jolt cannot spoil it. */
  capture(span = 0.8) {
    if (!this.log.length) return false;
    const end = this.log[this.log.length - 1][0], v = this.log.filter(s => s[0] >= end - span).map(s => s[1]).sort((a, b) => a - b);
    this.zero = clamp(v[v.length >> 1], -60, 60);
    return true;
  }

  /**
   * On a straight road, whatever angle the driver holds on average is straight ahead,
   * so any leftover offset is slowly absorbed. Deliberate steering is left alone.
   */
  trim(raw, onStraight, dt) {
    const off = raw - this.zero;
    // Genuinely level on a straight is centre however far out the starting reading was.
    if (onStraight && (Math.abs(off) < 14 || Math.abs(raw) < 6)) this.zero = clamp(this.zero + off * Math.min(1, dt / 1.8), -60, 60);
  }
}
