// Hybrid car model. With the tyres gripping it is a two-axle slip model with a friction
// circle at the driven rear axle. Once the car is provoked into a slide a drift controller
// takes over, in which the wheel angle asks for a slide angle: that is what makes long,
// linked drifts holdable by tilting an iPad. Pure JS, runs in Node.
//
// Frame: x forward, y LEFT, yaw rate + = turning left. Heading h -> (sin h, cos h) in world x/z.
// Input steer is + to the RIGHT, matching a steering wheel turned clockwise.
export const CARS = [
  { id: 'hachi', name: 'HACHI 86', tag: '輕巧靈活・好上手', power: 205, grip: 1.34, rear: 0.95, steer: 0.62, top: 57, angle: 0.66, body: 'hatch', stats: [3, 3, 5] },
  { id: 'raijin', name: 'RAIJIN S15', tag: '甩尾專用・大角度', power: 265, grip: 1.36, rear: 0.90, steer: 0.72, top: 61, angle: 0.78, body: 'coupe', stats: [4, 3, 5] },
  { id: 'kaze', name: 'KAZE GT', tag: '高抓地・賽道極速', power: 320, grip: 1.52, rear: 0.99, steer: 0.58, top: 67, angle: 0.58, body: 'gt', stats: [5, 5, 3] },
];

const G = 9.81, A = 1.18, B = 1.27, L = A + B, IZ = 1.75, H = 0.2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const tyre = (alpha, b, c) => Math.sin(c * Math.atan(b * alpha));

export class CarPhysics {
  constructor(spec) {
    this.spec = spec;
    this.reset(0, 0, 0);
    this.nitro = 0.5;
  }

  reset(x, z, heading) {
    Object.assign(this, {
      x, z, heading, vx: 0, vy: 0, r: 0, ax: 0, delta: 0, steer: 0, gear: 1, rpm: 0.15,
      beta: 0, slipR: 0, slipF: 0, wheelspin: 0, throttle: 0, brake: 0, hand: 0, boosting: false, shiftT: 0,
      mode: 'grip', D: 0, modeT: 0, entry: '', powerT: 0, handT: 0, flickT: 9, flickDir: 0, spinDir: 0, spun: 0, stopT: 0,
    });
  }

  get speed() { return Math.hypot(this.vx, this.vy); }
  get worldVel() {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    return [this.vx * s + this.vy * c, this.vx * c - this.vy * s];
  }
  setWorldVel(wx, wz) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    this.vx = wx * s + wz * c; this.vy = wx * c - wz * s;
  }

  /** inp: steer[-1..1], throttle, brake, hand, nitro. env: grip, drag, slope (rise along heading). */
  step(inp, env, dt) {
    const S = this.spec, mu = S.grip * env.grip;
    const ease = (cur, to, rate) => cur + clamp(to - cur, -rate * dt, rate * dt);
    this.throttle = ease(this.throttle, inp.throttle, 7);
    this.brake = ease(this.brake, inp.brake, 8);
    this.hand = ease(this.hand, inp.hand, 14);
    this.steer = ease(this.steer, clamp(inp.steer, -1, 1), 7);

    const v = this.speed, vx = this.vx, dir = vx < -0.5 ? -1 : 1;
    const beta = v > 2 ? Math.atan2(this.vy, Math.abs(vx)) : 0;
    this.beta = beta;

    this.#updateMode(v, dt);
    const D = this.D;

    // Steering lock shrinks with speed so a full turn of the wheel stays near peak grip.
    // While sliding the front wheels point where the car is travelling (counter-steer).
    const lock = Math.min(S.steer, L * G * mu / Math.max(9, v * v) + 0.11);
    const want = (1 - D) * -this.steer * lock + D * clamp(beta * 0.95 - this.steer * 0.12, -0.7, 0.7);
    this.delta += (want - this.delta) * Math.min(1, dt * 16);

    // Longitudinal.
    const Nf = clamp(0.5 * G - H * this.ax, 0.25 * G, 0.78 * G), Nr = G - Nf;
    let drive = 0, brakeF = 0, brakeR = 0;
    this.boosting = !!inp.nitro && this.nitro > 0 && this.throttle > 0.1 && vx > 3;
    const boost = this.boosting ? 1.55 : 1;
    if (this.boosting) this.nitro = Math.max(0, this.nitro - dt * 0.28);
    this.shiftT = Math.max(0, this.shiftT - dt);
    if (this.throttle > 0) {
      const fade = 1 - smooth(S.top * (boost > 1 ? 1.12 : 0.94), S.top * (boost > 1 ? 1.24 : 1.06), v);
      drive = this.throttle * boost * Math.min(10.5, S.power / Math.max(4, v)) * fade * (this.shiftT > 0 ? 0.25 : 1);
      if (vx < -0.5) drive = this.throttle * 9;
    }
    // Coming to a stop holds the car for a moment before the pedal turns into reverse.
    this.stopT = this.brake > 0.5 && vx < 0.6 ? this.stopT + dt : 0;
    if (this.brake > 0) {
      if (vx > 0.6) { brakeF = this.brake * 0.62 * G * mu; brakeR = this.brake * 0.36 * G * mu; }
      else if (this.throttle < 0.1 && this.stopT > 0.35) drive = -this.brake * 5 * (1 - smooth(8, 11, -vx));
    }
    const capR = mu * S.rear * Nr, capF = mu * Nf;
    const lockR = this.hand * 0.62 * capR;
    let fxR = clamp(drive, -capR, capR * 0.96) - Math.min(capR, brakeR * 0.9) * dir * Math.min(1, v / 1.5) - lockR * dir * Math.min(1, v / 1.5);
    fxR = clamp(fxR, -capR, capR);
    const fxF = -Math.min(capF, brakeF) * dir * Math.min(1, v / 1.5);
    this.wheelspin = clamp((Math.abs(drive) - capR * 0.85) / capR, 0, 1) * (this.hand > 0.5 ? 0.3 : 1);

    // Lateral.
    const vRef = Math.max(3.2, Math.abs(vx));
    const af = Math.atan2(this.vy + A * this.r, vRef) - this.delta * dir;
    const ar = Math.atan2(this.vy - B * this.r, vRef);
    const useR = clamp(Math.abs(fxR) / capR, 0, 1), useF = clamp(Math.abs(fxF) / capF, 0, 1);
    const latR = Math.sqrt(1 - 0.5 * useR * useR) * (1 - 0.72 * this.hand);
    const latF = Math.sqrt(1 - 0.6 * useF * useF);
    const fyF = -capF * latF * tyre(af, 9, 1.35);
    const fyR = -capR * latR * tyre(ar, 11, 1.42);
    this.slipF = af; this.slipR = ar;

    const cd = Math.cos(this.delta), sd = Math.sin(this.delta);
    const drag = 0.00065 * v * v + 0.12 + env.drag * Math.min(1, v / 4) + (this.throttle < 0.05 ? 0.7 : 0);
    const ux = v > 0.05 ? vx / v : 0, uy = v > 0.05 ? this.vy / v : 0;
    let ax = fxR + fxF * cd - fyF * sd - drag * ux;
    let ay = fyR + fyF * cd + fxF * sd - drag * uy;
    let rdot = (A * (fyF * cd + fxF * sd) - B * fyR) / IZ - this.r * 0.6;

    if (D > 0) {
      const d = this.#slideForces(v, drive, drag, mu, ux, uy);
      ax += (d.ax - ax) * D; ay += (d.ay - ay) * D; rdot += (d.rdot - rdot) * D;
    }
    ax -= G * env.slope;

    this.ax += (fxR + fxF - this.ax) * Math.min(1, dt * 9);
    this.vx += (ax + this.vy * this.r) * dt;
    this.vy += (ay - this.vx * this.r) * dt;
    this.r += rdot * dt;

    // Blend to pure rolling at walking pace, where slip angles are meaningless.
    const w = 1 - smooth(1.2, 4.5, v);
    if (w > 0 && this.mode === 'grip') {
      const k = Math.min(1, dt * 12 * w);
      this.r += (this.vx * Math.tan(this.delta) / L - this.r) * k;
      this.vy += (this.r * B - this.vy) * k;
    }
    if (this.throttle < 0.05 && drive === 0 && v < 0.7 && Math.abs(env.slope) < 0.2) { this.vx *= 0.9; this.vy *= 0.9; this.r *= 0.9; }

    this.heading += this.r * dt;
    const [wx, wz] = this.worldVel;
    this.x += wx * dt; this.z += wz * dt;

    this.#gearbox(v, dt);
  }

  /** Decides between grip, drift and spin, and remembers how the slide was started. */
  #updateMode(v, dt) {
    const st = this.steer, as = Math.abs(st), sg = Math.sign(st), ab = Math.abs(this.beta);
    this.modeT += dt;
    // Feint detection: a firm flick one way, then the other.
    this.flickT += dt;
    if (as > 0.45) {
      if (this.flickDir === -sg && this.flickT < 0.75) this.feint = 0.35;
      this.flickDir = sg; this.flickT = 0;
    }
    this.feint = Math.max(0, (this.feint || 0) - dt);
    this.brakeT = this.brake > 0.5 && as > 0.7 ? (this.brakeT || 0) + dt : 0;
    this.powerT = this.throttle > 0.9 && as > 0.85 && v > 9 && v < 42 ? this.powerT + dt : 0;
    this.handT = this.hand > 0.5 && as > 0.8 ? this.handT + dt : 0;

    if (this.mode === 'grip') {
      let e = '';
      if (this.vx > 7) {
        if (this.hand > 0.3 && as > 0.15) e = 'hand';
        else if (this.feint > 0 && as > 0.6) e = 'feint';
        else if (this.brakeT > 0.14 && v > 13) e = 'brake';
        else if (this.powerT > 0.55) e = 'power';
        else if (ab > 0.24 && this.throttle > 0.3) e = 'power';
      } else if (this.hand > 0.4 && this.throttle > 0.5 && as > 0.5) e = 'donut';
      if (e) {
        this.entry = e; this.mode = e === 'donut' ? 'spin' : 'drift'; this.modeT = 0; this.spun = 0; this.spinDir = sg;
      }
    } else if (this.mode === 'drift') {
      if (this.handT > 0.75) { this.mode = 'spin'; this.entry = 'spin'; this.modeT = 0; this.spun = 0; this.spinDir = sg; }
      else if (v < 5.5 || this.vx < 0) this.mode = 'grip';
      else if (this.modeT > 0.45 && ab < 0.10 && as < 0.42) this.mode = 'grip';
      else if (this.modeT > 0.45 && ab < 0.16 && this.throttle < 0.2 && this.hand < 0.2) this.mode = 'grip';
    } else {
      this.spun += Math.abs(this.r) * dt;
      const held = this.hand > 0.4 && as > 0.4;
      const facing = Math.abs(Math.atan2(this.vy, this.vx));
      if (!held && (facing < 0.7 || v < 3)) { this.mode = v > 7 ? 'drift' : 'grip'; this.modeT = 0; }
    }
    const to = this.mode === 'grip' ? 0 : 1;
    this.D += clamp(to - this.D, -dt * 5, dt * 9);
  }

  /** Accelerations while sliding, worked out along and across the direction of travel. */
  #slideForces(v, drive, drag, mu, ux, uy) {
    const st = this.steer, as = Math.abs(st), push = Math.max(0, drive), g = mu * G;
    const spin = this.mode === 'spin';
    const b = this.beta, sb = Math.abs(Math.sin(b));
    let along, across, r;
    if (spin) {
      const cruise = this.throttle > 0.5 && this.hand > 0.4 ? 5.5 : 0;
      along = clamp((cruise - v) * 1.2, -4.5, 4);
      across = -this.spinDir * Math.min(5, v * 0.9) * (v < 9 ? 1 : 0.35);
    } else {
      // Bigger angles scrub more speed, so angle and throttle balance each other.
      along = push * 0.56 * Math.cos(b) - sb * g * 0.52 - drag - this.brake * g * 0.62 - this.hand * 2.6;
      across = -Math.sign(b || st) * g * (0.52 + 0.36 * Math.min(1, Math.abs(b) / 0.5)) * Math.min(1, Math.abs(b) / 0.14)
        - st * g * 0.16;
    }
    // Yaw rate at which the slide angle would hold steady on the current arc.
    const arc = across / Math.max(3, v);
    if (spin) {
      r = -this.spinDir * (v > 9 ? 4.4 : 3.3);
    } else {
      const angle = this.spec.angle;
      let want = as < 0.04 ? 0 : Math.sign(st) * (0.10 + angle * Math.pow(as, 0.85));
      want *= 0.62 + 0.38 * Math.max(this.throttle, this.hand);
      if (this.hand > 0.3 && as > 0.1) want += Math.sign(st) * 0.12;
      const flip = b * want < 0 ? 1.25 : 1;
      r = arc - clamp((want - b) * 3.1 * flip, -2.3, 2.3);
    }
    // Left normal of the travel direction in the car frame is (-uy, ux).
    return { ax: along * ux - across * uy, ay: along * uy + across * ux, rdot: (r - this.r) * 9 };
  }

  #gearbox(v, dt) {
    const tops = [0.2, 0.34, 0.5, 0.67, 0.85, 1.12].map(g => g * this.spec.top);
    if (this.vx < -0.6) { this.gear = -1; }
    else {
      if (this.gear < 1) this.gear = 1;
      if (v > tops[this.gear - 1] * 0.97 && this.gear < 6) { this.gear++; this.shiftT = 0.09; }
      else if (this.gear > 1 && v < tops[this.gear - 2] * 0.80) this.gear--;
    }
    const top = this.gear < 0 ? 12 : tops[this.gear - 1];
    const free = this.wheelspin * 0.35 + this.D * this.throttle * 0.24;
    const want = clamp(0.16 + 0.8 * v / top + free + (v < 1 ? this.throttle * 0.5 : 0), 0.14, 1);
    this.rpm += (want - this.rpm) * Math.min(1, dt * 11);
  }
}
