// Turns a tracked body into driving controls. Pure JS, tested in Node.
// Landmarks are MediaPipe Pose points in an un-mirrored picture of someone facing the
// camera, so the person's right-hand side is on the left of the picture (small x).
const D = 180 / Math.PI, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const SHOULDER = [11, 12], ELBOW = [13, 14], WRIST = [15, 16], HIP = [23, 24];
const REST = 40, FULL = 145;           // arm angle from hanging down (0) to straight up (180)

/** -> null when nobody is there, else { lean: degrees, + to the person's right; lift: 0..1 } */
export function readBody(lm, aspect) {
  if (!lm || lm.length < 25) return null;
  const pt = i => ({ x: lm[i].x * aspect, y: lm[i].y, v: lm[i].visibility ?? 1 });
  const [L, R] = SHOULDER.map(pt), [hl, hr] = HIP.map(pt), width = Math.hypot(L.x - R.x, L.y - R.y);
  if (L.v < .5 || R.v < .5 || width < .03) return null;

  // Sideways bend: the line from hips to shoulders. Sitting close hides the hips, and
  // then the slope of the shoulders says the same thing.
  const slope = clamp(Math.atan2(R.y - L.y, Math.max(L.x - R.x, width * .3)) * D, -60, 60);
  const up = (hl.y + hr.y - L.y - R.y) / 2, side = (hl.x + hr.x - L.x - R.x) / 2;
  const trust = up > width * .4 ? clamp((Math.min(hl.v, hr.v) - .4) / .3, 0, 1) : 0;
  const lean = trust ? trust * Math.atan2(side, up) * D + (1 - trust) * slope : slope;

  // Arms are measured against the torso, so bending over does not change the speed.
  const c = Math.cos(lean / D), s = Math.sin(lean / D), arms = [];
  [L, R].forEach((from, i) => {
    for (const j of [WRIST[i], ELBOW[i]]) {
      const p = pt(j), dx = p.x - from.x, dy = p.y - from.y, len = Math.hypot(dx, dy);
      if (p.v < .4 || len < width * .3) continue;
      arms.push(Math.acos(clamp((dx * s + dy * c) / len, -1, 1)) * D); break;
    }
  });
  const arm = arms.length ? arms.reduce((a, b) => a + b) / arms.length : 0;
  return { lean, lift: clamp((arm - REST) / (FULL - REST), 0, 1) };
}

/** Bend -> steering: in direct proportion after a small dead zone. */
export function leanCurve(angle, range) {
  const dead = 3, a = Math.abs(angle);
  return a <= dead ? 0 : Math.sign(angle) * Math.min(1, (a - dead) / (range - dead));
}

const LEVEL = [.4, .56];              // lift for arms held out level, with room for unsteady hands

/** Hand height -> speed: level arms drive at `pace` (the rivals' speed here), straight up at `top`. */
export function wantedSpeed(lift, top, pace) {
  const [a, b] = LEVEL; pace = Math.min(pace, top);
  return lift < a ? pace * lift / a : lift <= b ? pace : pace + (top - pace) * (lift - b) / (1 - b);
}

/** Works the pedals to reach the speed the hands ask for. Hands down stops the car. */
export function cruise(lift, speed, top, pace) {
  if (lift > .96) return { throttle: 1, brake: 0 };
  if (lift < .03) return { throttle: 0, brake: speed > 1 ? .5 : 0 };
  const d = wantedSpeed(lift, top, pace) - speed;
  return { throttle: clamp((d + 1.2) / 3, 0, 1), brake: speed > 1 ? clamp((-d - 1.5) / 6, 0, .6) : 0 };
}
