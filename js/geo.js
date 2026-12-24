// Map tiles and ground height for the satellite mode. No rendering, so it also runs in Node.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Undoes the packing in maps/*.bin: rows of differences, in fifths of a metre. */
export function unpackHeights(buffer, nx, nz) {
  const d = new Int16Array(buffer), h = new Float32Array(nx * nz);
  if (d.length !== nx * nz) throw Error('height grid size');
  for (let b = 0, i = 0; b < nz; b++) for (let a = 0, v = 0; a < nx; a++, i++) { v += d[i]; h[i] = v / 5; }
  return h;
}

/** Tile z/x/y -> its square on the ground: west edge, north edge, size. x is east, z is south. */
export function tileBox(map, z, x, y) {
  const n = 2 ** z; return { x: (x / n - map.mx) * map.scale, z: (y / n - map.my) * map.scale, size: map.scale / n };
}
export function tileAt(map, z, x, y) {
  const n = 2 ** z; return [Math.floor((x / map.scale + map.mx) * n), Math.floor((y / map.scale + map.my) * n)];
}

/** Longitude and latitude -> metres on the ground of this map. */
export function place(map, lon, lat) {
  return { x: ((lon + 180) / 360 - map.mx) * map.scale, z: (.5 - Math.asinh(Math.tan(lat * Math.PI / 180)) / 2 / Math.PI - map.my) * map.scale };
}

const BIN = 64;
/** Height of the ground, shaped so the real road sits on it. */
export class Ground {
  constructor(track, heights) {
    this.T = track; this.map = track.def.map; this.h = heights; this.bins = new Map();
    for (let i = 0; i < track.n; i++) { const k = this.#key(Math.floor(track.x[i] / BIN), Math.floor(track.z[i] / BIN)); let b = this.bins.get(k); if (!b) this.bins.set(k, b = []); b.push(i); }
    // Where the land drops far below the road there is a bridge: leave the valley alone.
    this.bridge = new Uint8Array(track.n);
    // On a hillside one side is high; there the road is cut into the slope instead.
    const side = (i, q) => this.natural(track.x[i] + track.tz[i] * q, track.z[i] - track.tx[i] * q);
    for (let i = 0; i < track.n; i++) if (track.y[i] - Math.max(side(i, -35), side(i, 0), side(i, 35)) > 8) for (let j = -6; j <= 6; j++) this.bridge[clamp(i + j, 0, track.n - 1)] = 1;
  }
  #key(a, b) { return a * 100003 + b; }

  natural(x, z) {
    const { x0, z0, nx, nz, cell } = this.map, u = clamp((x - x0) / cell, 0, nx - 1.001), v = clamp((z - z0) / cell, 0, nz - 1.001);
    const a = Math.floor(u), b = Math.floor(v), f = u - a, g = v - b, o = b * nx + a, h = this.h;
    return (h[o] * (1 - f) + h[o + 1] * f) * (1 - g) + (h[o + nx] * (1 - f) + h[o + nx + 1] * f) * g;
  }
  /** Closest road sample within about 64 m, or -1. */
  near(x, z) {
    const T = this.T, a = Math.floor(x / BIN), b = Math.floor(z / BIN); let best = -1, bd = Infinity;
    for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) for (const i of this.bins.get(this.#key(a + p, b + q)) || []) { const d = (x - T.x[i]) ** 2 + (z - T.z[i]) ** 2; if (d < bd) { bd = d; best = i; } }
    this.d = Math.sqrt(bd); return best;
  }
  /** `cell` is the spacing of the mesh asking: coarse meshes stay lower so they never cut through the road. */
  height(x, z, cell = 0) {
    const n = this.natural(x, z), i = this.near(x, z);
    if (i < 0) return n;
    const T = this.T, sink = .4 + Math.min(6, cell * .06), road = T.y[i] - Math.abs(T.bank[i]) * T.limit - sink;
    if (this.bridge[i]) return Math.min(n, road);
    const k = smooth(T.limit + 3 + cell * 1.5, Math.max(58, T.limit + 20 + cell * 1.5), this.d);
    return road + (n - road) * k;
  }
}
