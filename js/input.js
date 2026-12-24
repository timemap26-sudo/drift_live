import { wheelAngle, steerCurve, isFlat, landscapeAngle } from './tilt.js';
import { Center } from './center.js';
import { leanCurve, cruise } from './body.js';
import { BodyCamera } from './camera.js';
import { clamp } from './util.js';

const norm = a => ((a % 360) + 360) % 360;
let mirrored = false;                 // some browsers report the two landscapes the other way round
export const screenAngle = () => { const a = typeof window.orientation === 'number' ? window.orientation : screen.orientation?.angle || 0; return norm(mirrored ? -a : a); };
export const isTouch = () => navigator.maxTouchPoints > 0 && matchMedia('(any-pointer: coarse)').matches;

export class Input {
  constructor(settings) {
    this.s = settings; this.keys = {}; this.pads = { gas: 0, brake: 0, hand: 0, nitro: 0 };
    this.tiltSeen = 0; this.raw = 0; this.center = new Center(); this.wheel = 0; this.key = 0; this.lockAngle = null; this.override = null;
    this.state = { steer: 0, throttle: 0, brake: 0, hand: 0, nitro: false };
    this.body = new BodyCamera(document.getElementById('cam'), document.getElementById('cam-lines'));
    this.onKey = () => {};
    this.onTilt = e => {
      if (e.beta === null || e.gamma === null) return;
      this.tiltSeen = performance.now();
      this.last = [e.beta, e.gamma];
      this.flat = isFlat(e.beta, e.gamma);
      this.raw = wheelAngle(e.beta, e.gamma, this.lockAngle ?? screenAngle());
      this.center.add(this.raw, performance.now() / 1000);
    };
    addEventListener('keydown', e => { if (e.repeat) return; this.keys[e.code] = 1; this.onKey(e.code); if (/Arrow|Space/.test(e.code)) e.preventDefault(); });
    addEventListener('keyup', e => { this.keys[e.code] = 0; });
    addEventListener('blur', () => this.release());
    this.#pads();
  }

  /** Call from a tap. Resolves true when motion data may be used. */
  async enableTilt() {
    const O = window.DeviceOrientationEvent; if (!O) return false;
    if (typeof O.requestPermission === 'function') {
      try { if (await O.requestPermission() !== 'granted') return false; } catch { return false; }
    }
    removeEventListener('deviceorientation', this.onTilt); addEventListener('deviceorientation', this.onTilt);
    if (this.tiltSeen) return true;
    return new Promise(ok => { const t0 = performance.now(), id = setInterval(() => { if (this.tiltSeen || performance.now() - t0 > 900) { clearInterval(id); ok(!!this.tiltSeen); } }, 40); });
  }

  /** Picks the landscape grip the game stays locked to. */
  settle() {
    let page = screenAngle();
    if (!this.last || this.flat) { if (page % 180 === 90) this.lockAngle = page; else this.lockAngle ??= 90; return; }
    const up = landscapeAngle(...this.last, page % 180 === 90 ? page : this.lockAngle ?? page);
    // The system never shows a landscape page upside down, so this means its sign is swapped.
    if (page % 180 === 90 && up !== page) { mirrored = !mirrored; page = screenAngle(); }
    if (up !== this.lockAngle) this.center.forget();
    this.lockAngle = up;
    this.raw = wheelAngle(...this.last, up);
  }

  /** The way the tablet is held (or the driver stands) right now becomes straight ahead. */
  calibrate() { return this.s.control === 'camera' ? this.body.live && this.body.center.capture() : this.center.capture(); }
  /** Same, but waits until both hands are back on the tablet after the tap. */
  calibrateSoon(done, wait = 1700) { clearTimeout(this.calT); this.calT = setTimeout(() => done(this.calibrate()), wait); }

  #pads() {
    // Fingers may slide from one pedal to another, so pads are resolved by position.
    const touches = new Map(), pads = [...document.querySelectorAll('[data-pad]')];
    const wheel = document.getElementById('touchwheel');
    const refresh = () => {
      for (const k in this.pads) this.pads[k] = 0;
      for (const v of touches.values()) if (v.pad) this.pads[v.pad] = 1;
      for (const p of pads) p.classList.toggle('on', !!this.pads[p.dataset.pad]);
    };
    const angleAt = e => { const r = wheel.getBoundingClientRect(); return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2) * 57.3; };
    const hit = e => document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-pad]')?.dataset.pad || null;
    addEventListener('pointerdown', e => {
      if (e.target.closest?.('#touchwheel')) { touches.set(e.pointerId, { wheel: true, a: angleAt(e), acc: this.wheel }); return; }
      const pad = hit(e); if (pad) { touches.set(e.pointerId, { pad }); refresh(); }
    });
    addEventListener('pointermove', e => {
      const t = touches.get(e.pointerId); if (!t) return;
      if (t.wheel) { const a = angleAt(e); let d = a - t.a; d = ((d + 540) % 360) - 180; t.a = a; this.wheel = clamp(this.wheel + d, -130, 130); this.wheelHeld = true; return; }
      const pad = hit(e); if (pad && pad !== t.pad) { t.pad = pad; refresh(); }
    });
    const up = e => { const t = touches.get(e.pointerId); if (!t) return; touches.delete(e.pointerId); if (t.wheel) this.wheelHeld = false; refresh(); };
    addEventListener('pointerup', up); addEventListener('pointercancel', up);
    this.release = () => { touches.clear(); this.keys = {}; this.wheelHeld = false; refresh(); };
    // Stop Safari's magnifier, text selection and page bounce while driving.
    document.addEventListener('touchstart', e => { if (e.target.closest('#hud')) e.preventDefault(); }, { passive: false });
    document.addEventListener('touchmove', e => { if (!e.target.closest('.scroll')) e.preventDefault(); }, { passive: false });
    for (const n of ['gesturestart', 'contextmenu', 'dblclick']) document.addEventListener(n, e => e.preventDefault());
  }

  get tilt() { return this.raw - this.center.zero; }
  /** Steering asked for by the tablet's or the body's angle. */
  get angleSteer() {
    const a = this.s.control === 'camera' ? (this.body.live ? leanCurve(this.body.angle, this.s.lean) : 0) : steerCurve(this.tilt, this.s.range);
    return this.s.invert ? -a : a;
  }

  /** speed, top: the car's, in m/s; pace: the rivals' speed here. Only the camera mode uses them. */
  read(dt, speed = 0, top = 60, pace = 30) {
    const k = this.keys, st = this.state, on = (...c) => c.some(q => k[q]);
    const dir = (on('ArrowRight', 'KeyD') ? 1 : 0) - (on('ArrowLeft', 'KeyA') ? 1 : 0);
    const rate = dir === 0 ? 5 : dir * this.key < 0 ? 9 : 3.6;
    this.key += clamp(dir - this.key, -rate * dt, rate * dt);
    if (!this.wheelHeld) this.wheel += -this.wheel * Math.min(1, dt * 9);

    let steer = this.key;
    if (Math.abs(this.key) < .01) {
      if (this.s.control === 'tilt' && this.tiltSeen || this.s.control === 'camera') steer = this.angleSteer;
      else if (this.s.control === 'wheel') steer = clamp(this.wheel / 95, -1, 1);
    }
    st.steer = steer;
    st.throttle = this.pads.gas || on('ArrowUp', 'KeyW') ? 1 : 0;
    st.brake = this.pads.brake || on('ArrowDown', 'KeyS') ? 1 : 0;
    st.hand = this.pads.hand || on('Space') ? 1 : 0;
    st.nitro = !!(this.pads.nitro || on('ShiftLeft', 'ShiftRight', 'KeyN'));
    if (this.s.control === 'camera' && !st.throttle && !st.brake) Object.assign(st, cruise(this.body.live ? this.body.lift : 0, speed, top, pace));
    if (this.override) Object.assign(st, this.override);
    return st;
  }
}
