import * as THREE from '../vendor/three.min.js';
import { noiseTexture } from './util.js';

const C = h => new THREE.Color(h);
export const TIMES = {
  day: {
    name: '白天', zenith: C('#1a63c4'), mid: C('#6db8ea'), horizon: C('#d3ecf5'), glow: C('#fff2cf'), fog: C('#c4e0ec'), fogD: 0.00105,
    sun: C('#fff0d6'), sunI: 4.3, hemiS: C('#bfe0ff'), hemiG: C('#8a8f6a'), hemiI: 2.6, az: 0.7, el: 0.82,
    cloud: C('#ffffff'), cloudDark: C('#b7cbe0'), cover: 0.50, stars: 0, lamps: 0, exposure: 1.0,
    deep: C('#0b5c9c'), shallow: C('#35d0c8'),
  },
  dusk: {
    name: '黃昏', zenith: C('#2a3f86'), mid: C('#c4708f'), horizon: C('#ffbd7d'), glow: C('#ffb055'), fog: C('#dd9d86'), fogD: 0.0013,
    sun: C('#ffa35c'), sunI: 4.4, hemiS: C('#c3aed0'), hemiG: C('#8a6250'), hemiI: 2.5, az: 2.45, el: 0.30,
    cloud: C('#ffc79a'), cloudDark: C('#8d5f8f'), cover: 0.46, stars: 0.12, lamps: 0.75, exposure: 1.02,
    deep: C('#27406f'), shallow: C('#c78a78'),
  },
  night: {
    name: '夜晚', zenith: C('#050a1e'), mid: C('#101d42'), horizon: C('#2c3f72'), glow: C('#8fa8e8'), fog: C('#16213f'), fogD: 0.0012,
    sun: C('#93b0ff'), sunI: 1.3, hemiS: C('#6a78a8'), hemiG: C('#3b3a48'), hemiI: 3.1, az: 2.2, el: 0.6,
    cloud: C('#2b3a66'), cloudDark: C('#111a36'), cover: 0.40, stars: 1, lamps: 1, exposure: 1.12,
    deep: C('#07122b'), shallow: C('#12305a'),
  },
};

export const sunDir = t => new THREE.Vector3(Math.sin(t.az) * Math.cos(t.el), Math.sin(t.el), Math.cos(t.az) * Math.cos(t.el));

export function makeSky(t) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    uniforms: {
      zenith: { value: t.zenith }, mid: { value: t.mid }, horizon: { value: t.horizon }, glow: { value: t.glow }, fogc: { value: t.fog },
      sun: { value: sunDir(t) }, cloud: { value: t.cloud }, cloudDark: { value: t.cloudDark },
      cover: { value: t.cover }, stars: { value: t.stars }, time: { value: 0 }, tex: { value: noiseTexture() },
    },
    vertexShader: `varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `
      varying vec3 d; uniform vec3 zenith, mid, horizon, glow, fogc, sun, cloud, cloudDark; uniform float cover, stars, time; uniform sampler2D tex;
      void main(){
        vec3 n = normalize(d); float y = max(n.y, 0.);
        vec3 c = mix(horizon, mid, smoothstep(0., .22, y)); c = mix(c, zenith, smoothstep(.12, .75, y));
        float s = max(dot(n, sun), 0.);
        c += glow * (pow(s, 6.) * .22 + pow(s, 60.) * .35) * (1. - stars * .75);
        c += glow * smoothstep(.9993, .9997, s) * (stars > .5 ? 1.6 : 6.);
        if (stars > .05 && y > .02) {
          vec2 q = n.xz / (n.y + .35) * 3.; float st = texture2D(tex, q).b;
          c += vec3(.9,.95,1.) * smoothstep(.985, 1., st) * stars * smoothstep(.02,.3,y) * 1.4;
        }
        if (n.y > .015) {
          vec2 p = n.xz / (n.y + .12) * .16 + time * .0011;
          float f = texture2D(tex, p).r * .62 + texture2D(tex, p * 2.7 + .3).g * .27 + texture2D(tex, p * 7.1).r * .11;
          float a = smoothstep(cover, cover + .19, f) * smoothstep(.015, .16, n.y);
          float lit = texture2D(tex, p + normalize(sun.xz) * .018).r;
          vec3 cc = mix(cloud, cloudDark, clamp((lit - .38) * 1.9, 0., 1.)) + glow * pow(s, 8.) * .35 * (1. - stars);
          c = mix(c, cc, a * .92);
        }
        c = mix(fogc, c, smoothstep(-.02, .10, n.y));
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1000, 40, 24), mat);
  m.frustumCulled = false; m.renderOrder = -10;
  return m;
}

/** Sea surface. `depth` is an 8-bit map of ground height below the water (0 = shore, 1 = 14 m). */
export function makeWater(t, y, depth, bounds) {
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      time: { value: 0 }, tex: { value: noiseTexture() }, depthMap: { value: depth }, bounds: { value: new THREE.Vector4(...bounds) },
      deep: { value: t.deep }, shallow: { value: t.shallow }, zenith: { value: t.zenith }, mid: { value: t.mid }, horizon: { value: t.horizon },
      fogc: { value: t.fog }, fogD: { value: t.fogD }, sun: { value: sunDir(t) }, sunc: { value: t.sun.clone().multiplyScalar(t.stars > 0.5 ? 0.7 : 2.2) },
      foamc: { value: t.stars > 0.5 ? new THREE.Color('#41598c') : t.lamps ? new THREE.Color('#ffd9c0') : new THREE.Color('#ffffff') },
    },
    vertexShader: `varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position,1.); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }`,
    fragmentShader: `
      varying vec3 w; uniform float time, fogD; uniform sampler2D tex, depthMap; uniform vec4 bounds;
      uniform vec3 deep, shallow, zenith, mid, horizon, fogc, sun, sunc, foamc;
      vec2 grad(vec2 p, float e){ float a = texture2D(tex, p).r; return vec2(texture2D(tex, p + vec2(e,0.)).r - a, texture2D(tex, p + vec2(0.,e)).r - a); }
      void main(){
        vec2 uv = (w.xz - bounds.xy) / bounds.zw;
        float inb = step(0., uv.x) * step(uv.x, 1.) * step(0., uv.y) * step(uv.y, 1.);
        float dep = mix(1., texture2D(depthMap, uv).r, inb);
        vec3 v = cameraPosition - w; float dist = length(v); v /= dist;
        vec2 g = grad(w.xz * .021 + time * vec2(.012, .007), .006) + grad(w.xz * .063 - time * vec2(.017, .011), .008) * .8 + grad(w.xz * .0045 + time * .003, .006) * .7;
        float calm = 1. / (1. + dist * .0035);
        vec3 n = normalize(vec3(-g.x * 5. * calm, 1., -g.y * 5. * calm));
        float fr = .03 + .97 * pow(1. - max(dot(n, v), 0.), 5.);
        vec3 r = reflect(-v, n); r.y = abs(r.y);
        vec3 sky = mix(horizon, mid, smoothstep(0., .25, r.y)); sky = mix(sky, zenith, smoothstep(.15, .8, r.y));
        vec3 body = mix(shallow, deep, smoothstep(.04, .72, dep));
        body *= .82 + .5 * texture2D(tex, w.xz * .008 + time * .002).g;
        vec3 c = mix(body, sky, clamp(fr * .85, 0., .8));
        c += sunc * (pow(max(dot(r, sun), 0.), 260.) * 2.6 + pow(max(dot(r, sun), 0.), 26.) * .13);
        float wav = texture2D(tex, w.xz * .045 + time * .02).r;
        float band = sin(dep * 95. - time * 1.15 + wav * 6.) * .5 + .5;
        float foam = (1. - smoothstep(.0, .10, dep)) * smoothstep(.42, .85, band * .6 + wav * .5) + (1. - smoothstep(.0, .03, dep)) * .7;
        c = mix(c, foamc, clamp(foam, 0., .9));
        float f = 1. - exp(-fogD * fogD * dist * dist * .55);
        c = mix(c, fogc, f);
        gl_FragColor = vec4(c, max(smoothstep(.0, .035, dep), f));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), mat);
  m.position.y = y; m.renderOrder = 1;
  return m;
}
