import test from 'node:test';
import assert from 'node:assert/strict';
import { wheelAngle, steerCurve, landscapeAngle, pictureTurn } from '../js/tilt.js';
import { Center } from '../js/center.js';
import { CarPhysics, CARS } from '../js/physics.js';
import { Track } from '../js/track.js';
import { TRACKS } from '../js/tracks-data.js';
import { DriftScorer } from '../js/drift.js';

const D = Math.PI / 180, dt = 1 / 120, env = { grip: 1, drag: 0, slope: 0 };
const inp = o => ({ steer: 0, throttle: 0, brake: 0, hand: 0, nitro: false, ...o });

// Sensor reading for a tablet leaning back by `lean`, turned clockwise by `turn`.
function sensor(turn, lean, screen) {
  const sx = -Math.sin(turn * D) * Math.cos(lean * D), sy = Math.cos(turn * D) * Math.cos(lean * D), uz = Math.sin(lean * D);
  const a = screen * D, ux = sx * Math.cos(a) + sy * Math.sin(a), uy = -sx * Math.sin(a) + sy * Math.cos(a);
  return [Math.asin(uy) / D, Math.atan2(-ux, uz) / D];
}
const turnOf = (turn, lean, screen) => wheelAngle(...sensor(turn, lean, screen), screen);

test('tilt: turning clockwise is positive in every screen orientation', () => {
  for (const o of [0, 90, 180, 270, -90]) for (const lean of [2, 20, 45, 60]) {
    assert.ok(Math.abs(turnOf(0, lean, o)) < 0.01, `level ${o}/${lean}`);
    for (const t of [10, 25, 40]) {
      const r = turnOf(t, lean, o), l = turnOf(-t, lean, o);
      assert.ok(r > t * 0.6 && r < t * 1.05, `right ${o}/${lean}/${t} -> ${r}`);
      assert.ok(Math.abs(r + l) < 0.01, 'symmetric');
    }
  }
});
test('lock: gravity picks the landscape grip, never portrait', () => {
  for (const held of [90, 270]) for (const page of [0, 90, 180, 270]) for (const turn of [-35, 0, 35]) for (const lean of [5, 40])
    assert.equal(landscapeAngle(...sensor(turn, lean, held), page), held);
  for (const held of [0, 180]) assert.equal(landscapeAngle(...sensor(3, 30, held), held) % 180, 90);
});
test('lock: however iPadOS turns the page, the picture stays fixed to the tablet', () => {
  for (const lock of [90, 270]) {
    for (const page of [0, 180]) assert.equal((((page + pictureTurn(lock, page, true, 0)) % 360) + 360) % 360, lock);
    assert.equal(pictureTurn(lock, lock, false, 0), 0);
    assert.equal(Math.abs(pictureTurn(lock, 360 - lock, false, 0)), 180);
    // Page already portrait but its angle not updated yet: a right turn needs a clockwise fix.
    assert.equal(pictureTurn(lock, lock, true, 50), 90); assert.equal(pictureTurn(lock, lock, true, -50), -90);
  }
});
test('centre: a jolt at GO does not shift it, and a large steady offset is accepted', () => {
  for (const held of [0, -9, 35]) {
    const c = new Center();
    for (let i = 0; i < 90; i++) c.add(i > 84 ? held - 25 : held, i / 60);
    assert.ok(c.capture()); assert.equal(c.zero, held); assert.equal(steerCurve(held - c.zero, 34), 0);
  }
});
test('centre: leftover offset fades on straights but not in corners or while steering hard', () => {
  const run = (off, straight, secs = 5) => { const c = new Center(); for (let i = 0; i < secs * 60; i++) c.trim(off, straight, 1 / 60); return off - c.zero; };
  assert.ok(Math.abs(run(10, true)) < 1); assert.equal(run(10, false), 10); assert.equal(run(25, true), 25);
  const c = new Center(); c.zero = 28; for (let i = 0; i < 300; i++) c.trim(0, true, 1 / 60); assert.ok(Math.abs(c.zero) < 3, 'level heals a bad start');
});
test('car: hands level means dead straight', () => {
  for (const spec of CARS) { const { c } = drive(spec, 5, 8, () => ({ throttle: 1 })); assert.ok(Math.abs(c.x) < .01 && Math.abs(c.heading) < 1e-3); }
});
test('tilt: steering curve has a dead zone and saturates at the chosen range', () => {
  assert.equal(steerCurve(1, 34), 0); assert.equal(steerCurve(60, 34), 1); assert.equal(steerCurve(-60, 34), -1);
  assert.ok(steerCurve(10, 20) > steerCurve(10, 45));
});

function drive(spec, v, secs, f) {
  const c = new CarPhysics(spec); c.vx = v; const log = [];
  for (let t = 0; t < secs; t += dt) { c.step(inp(f(t, c)), env, dt); log.push([c.beta, c.mode, c.speed]); }
  return { c, log };
}
for (const spec of CARS) {
  test(`${spec.id}: steering right turns right without sliding at half lock`, () => {
    const { c, log } = drive(spec, 20, 2, () => ({ steer: .5, throttle: .4 }));
    assert.ok(c.heading < -.4); assert.ok(log.every(l => l[1] === 'grip'));
  });
  test(`${spec.id}: handbrake starts a slide that throttle and wheel can hold`, () => {
    const { c, log } = drive(spec, 27, 6, t => ({ steer: t < .7 ? 1 : .4, throttle: 1, hand: t > .1 && t < .6 ? 1 : 0 }));
    const held = log.slice(-240).map(l => Math.abs(l[0]) / D);
    assert.equal(c.mode, 'drift'); assert.ok(Math.min(...held) > 15 && Math.max(...held) < 60, `${Math.min(...held)}..${Math.max(...held)}`);
    assert.ok(c.speed > 14 && c.speed < 45);
  });
  test(`${spec.id}: more wheel means more angle; centring recovers grip`, () => {
    const hold = s => Math.abs(drive(spec, 25, 4, t => ({ steer: t < .5 ? 1 : s, throttle: 1, hand: t < .4 ? 1 : 0 })).c.beta);
    assert.ok(hold(.8) > hold(.4) + .1);
    assert.equal(drive(spec, 25, 4, t => ({ steer: t < .5 ? 1 : 0, throttle: 1, hand: t < .4 ? 1 : 0 })).c.mode, 'grip');
  });
  test(`${spec.id}: linked slides swap sides, and all entries are recognised`, () => {
    const { c } = drive(spec, 27, 4, t => ({ steer: t < 2 ? .8 : -.8, throttle: 1, hand: t < .4 ? 1 : 0 }));
    assert.ok(c.beta < -.2 && c.mode === 'drift');
    const entry = f => { let e = ''; drive(spec, 30, 2, (t, k) => { e ||= k.mode !== 'grip' ? k.entry : ''; return f(t); }); return e; };
    assert.equal(entry(() => ({ steer: 1, hand: 1 })), 'hand');
    assert.equal(entry(() => ({ steer: 1, brake: 1 })), 'brake');
    assert.equal(entry(() => ({ steer: 1, throttle: 1 })), 'power');
    assert.equal(entry(t => ({ steer: t < .45 ? -.75 : 1, throttle: .6 })), 'feint');
  });
  test(`${spec.id}: 360 spin, donut, reverse and braking`, () => {
    assert.ok(Math.abs(drive(spec, 30, 4, t => ({ steer: t < 1.8 ? 1 : 0, hand: t < 1.8 ? 1 : 0 })).c.heading) > 5.5);
    const d = drive(spec, 0, 5, () => ({ steer: 1, hand: 1, throttle: 1 })).c; assert.ok(Math.abs(d.heading) > 12 && Math.hypot(d.x, d.z) < 20);
    assert.ok(drive(spec, 0, 3, () => ({ brake: 1 })).c.vx < -4);
    const b = drive(spec, 30, 3.4, () => ({ brake: 1 })).log.map(l => l[2]); const stop = b.findIndex(v => v < .5);
    assert.ok(stop > 0 && stop * dt < 3.2); assert.ok(b.slice(stop, stop + 30).every(v => v < .6), 'holds before reversing');
  });
  test(`${spec.id}: stays finite under random input`, () => {
    let s = 7; const r = () => (s = s * 16807 % 2147483647) / 2147483647; let o = {};
    const { c } = drive(spec, 10, 90, t => { if (r() < .02) o = { steer: r() * 2 - 1, throttle: r() > .3 ? 1 : 0, brake: r() > .8 ? 1 : 0, hand: r() > .7 ? 1 : 0, nitro: r() > .7 }; return o; });
    assert.ok([c.x, c.z, c.vx, c.vy, c.r, c.heading].every(Number.isFinite)); assert.ok(c.speed < 95);
  });
}

for (const def of TRACKS) test(`track ${def.id}: closed, smooth, no corner tighter than the road is wide`, () => {
  const t = new Track(def); assert.ok(t.length > 2000 && t.length < 3500);
  for (let i = 0; i < t.n; i++) {
    const j = (i + 1) % t.n; assert.ok(Math.hypot(t.x[i] - t.x[j], t.z[i] - t.z[j]) < 2.6);
    assert.ok(Math.abs(t.k[i]) < 1 / (t.limit + 6)); assert.ok(Math.abs(t.grade[i]) < .14);
  }
  for (let s = 5; s < t.length; s += 97) for (const lat of [-4, 0, 4]) { const f = t.at(s, lat), l = t.locate(f.x, f.z); assert.ok(Math.abs(l.lat - lat) < .15 && Math.abs(l.s - s) < 1); }
});

test('scoring: banks a slide, multiplies links, and a crash loses it', () => {
  const run = crash => {
    const c = new CarPhysics(CARS[1]), d = new DriftScorer(); c.vx = 27; const ev = [];
    for (let t = 0; t < 7; t += dt) { c.step(inp({ steer: t < 2 ? .8 : t < 4 ? -.8 : 0, throttle: 1, hand: t < .4 ? 1 : 0 }), env, dt); ev.push(...d.update(c, 5, dt)); if (crash && t > 3 && t < 3 + dt) ev.push(d.crash()); }
    return { d, ev };
  };
  const a = run(false); assert.ok(a.d.total > 1000); assert.ok(a.ev.some(e => e.name === '連續換向')); assert.ok(a.ev.some(e => e.type === 'bank'));
  const b = run(true); assert.ok(b.ev.some(e => e.type === 'lost')); assert.ok(b.d.total < a.d.total);
});
