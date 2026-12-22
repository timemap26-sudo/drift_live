// Works out how far the tablet has been turned, like a steering wheel, from the
// fused orientation sensor. Pure maths, so it is unit-tested in Node.
const D = Math.PI / 180;

/**
 * beta/gamma: DeviceOrientationEvent angles. screenAngle: 0/90/180/270 (or -90).
 * Returns the clockwise wheel angle in degrees; 0 when the screen's top edge is level.
 */
export function wheelAngle(beta, gamma, screenAngle) {
  // "Up" expressed in the device's own axes (third row of its rotation matrix).
  const b = beta * D, g = gamma * D;
  const ux = -Math.cos(b) * Math.sin(g), uy = Math.sin(b), uz = Math.cos(b) * Math.cos(g);
  // Rotate into the axes of the picture on the screen.
  const a = screenAngle * D, sx = ux * Math.cos(a) - uy * Math.sin(a), sy = ux * Math.sin(a) + uy * Math.cos(a);
  // Held flat on the lap there is little "up" left in the screen plane, so mix in the
  // out-of-screen part; that keeps the reading steady instead of swinging wildly.
  const up = sy < 0 && Math.abs(uz) < 0.5 ? sy : Math.hypot(sy, uz * 0.55);
  return Math.atan2(-sx, up) / D;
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
