// Works out how far the tablet has been turned, like a steering wheel, from the
// fused orientation sensor. Pure maths, so it is unit-tested in Node.
const D = Math.PI / 180;

/** "Up" in the axes of the picture: [towards its right edge, towards its top edge, out of the screen]. */
function upVector(beta, gamma, screenAngle) {
  // Third row of the device's rotation matrix.
  const b = beta * D, g = gamma * D, a = screenAngle * D;
  const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b), uz = Math.cos(b) * Math.cos(g);
  return [ux * Math.cos(a) - uy * Math.sin(a), ux * Math.sin(a) + uy * Math.cos(a), uz];
}

/**
 * beta/gamma: DeviceOrientationEvent angles. screenAngle: 0/90/180/270 (or -90).
 * Returns the clockwise wheel angle in degrees; 0 when the screen's top edge is level.
 */
export function wheelAngle(beta, gamma, screenAngle) {
  const [sx, sy, uz] = upVector(beta, gamma, screenAngle);
  // Held flat on the lap there is little "up" left in the screen plane, so mix in the
  // out-of-screen part; that keeps the reading steady instead of swinging wildly.
  const up = sy < 0 && Math.abs(uz) < 0.5 ? sy : Math.hypot(sy, uz * 0.55);
  return Math.atan2(-sx, up) / D;
}

/** Which screen orientation (0, 90, 180, 270) gravity says is upright; `prefer` wins unless clearly wrong. */
export function uprightAngle(beta, gamma, prefer) {
  const off = a => { const [x, y] = upVector(beta, gamma, a); return Math.abs(Math.atan2(-x, y)) / D; };
  if (off(prefer) <= 50) return ((prefer % 360) + 360) % 360;
  return [90, 270, 0, 180].reduce((m, a) => (off(a) < off(m) ? a : m));
}

/** True when the tablet lies so flat that turning it barely changes what gravity says. */
export const isFlat = (beta, gamma) => Math.abs(Math.cos(beta * D) * Math.cos(gamma * D)) > 0.94;

/** Wheel angle -> steering input, with a small dead zone and a gentle centre. */
export function steerCurve(angle, range) {
  const dead = 1.2, a = Math.abs(angle);
  if (a <= dead) return 0;
  const x = Math.min(1, (a - dead) / (range - dead));
  return Math.sign(angle) * (0.72 * x + 0.28 * x * x);
}
