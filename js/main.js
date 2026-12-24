import * as THREE from '../vendor/three.min.js';
import { TRACKS } from './tracks-data.js';
import { REAL } from './roads.js';
import { loadHeights, CREDIT } from './satellite.js';
import { Track } from './track.js';
import { World } from './world.js';
import { TIMES } from './sky.js';
import { CARS, CarPhysics } from './physics.js';
import { CarModel } from './carmodel.js';
import { Effects } from './effects.js';
import { Audio } from './audio.js';
import { Input, screenAngle, isTouch } from './input.js';
import { DriftScorer } from './drift.js';
import { Rival } from './rivals.js';
import { pictureTurn } from './tilt.js';
import { clamp, lerp, smooth } from './util.js';

const $ = id => document.getElementById(id);
const touch = isTouch();
const MODES = { cruise: '兜風', race: '競速', drift: '甩尾挑戰', free: '自由練習' };
const ALL = [...TRACKS, ...REAL];
const LAPS = { race: 3, drift: 2, free: Infinity, cruise: Infinity };
const CRUISE = 25, STROLL = 14;                       // m/s: the most a sightseeing drive does, and its pace with no pedal pressed
const laps = () => track.open ? 1 : LAPS[S.mode];      // a real road is driven once, end to end
const PAINTS = [['#d9281e', '#f4f1ea'], ['#f4f1ea', '#d9281e'], ['#1557c8', '#ffd23e'], ['#ff7a12', '#15181d'], ['#16191f', '#19d3c5'], ['#6d2fb5', '#ffb52e']];
const NAMES = ['阿哲', 'MIKA', '小飛', 'KENJI', '柚子'];

// ---------- settings ----------
const load = (k, d) => { try { return { ...d, ...JSON.parse(localStorage.getItem(k)) }; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const S = load('dl.settings', { track: 'coast', mode: 'race', time: {}, car: 1, paint: 0, control: touch ? 'tilt' : 'keys', range: 26, lean: 24, tuned: 0, invert: false, level3d: false, sound: true, quality: 'auto', cam: 0, taught: false, level: 1 });
const records = load('dl.records', {});
if (!ALL.some(t => t.id === S.track)) S.track = 'coast';
if (!S.tuned) { S.tuned = 1; if (S.range > 26) S.range = 26; }   // earlier default needed so much turning that iPadOS flipped the page
const keep = () => save('dl.settings', S);

// ---------- engine ----------
const app = $('app'), canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1, .25, 5000);
const audio = new Audio(); audio.on = S.sound;
const input = new Input(S), fx = new Effects(scene);
const head = new THREE.SpotLight('#ffe9c4', 0, 110, .62, .85, 1.1); scene.add(head, head.target);

let track, world, player, model, rivals = [], models = [], scorer = new DriftScorer();
let state = 'menu', clock = 0, count = 0, raceT = 0, W = 1, H = 1, ratio = 1;
const P = {};                                   // player race data
const cam = { x: 0, y: 5, z: 0, a: 0, fov: 62, shake: 0, roll: 0, snap: true };

function maxRatio() { const d = devicePixelRatio || 1; return S.quality === 'high' ? Math.min(d, 2) : S.quality === 'low' ? Math.min(d, 1) : Math.min(d, 1.75); }
let pageKey = '';
const readPage = () => `${innerWidth}x${innerHeight}@${screenAngle()}`;
function resize() {
  pageKey = readPage();
  // While driving, the picture stays fixed to the tablet even if iPadOS rotates the page.
  let turn = 0;
  if (input.lockAngle !== null) turn = pictureTurn(input.lockAngle, screenAngle(), innerHeight > innerWidth, input.raw);
  const w = innerWidth, h = innerHeight, swap = Math.abs(turn) === 90;
  W = swap ? h : w; H = swap ? w : h;
  Object.assign(app.style, turn ? { inset: 'auto', left: `${(w - W) / 2}px`, top: `${(h - H) / 2}px`, width: `${W}px`, height: `${H}px`, transform: `rotate(${turn}deg)` } : { inset: '0', left: '', top: '', width: '', height: '', transform: '' });
  renderer.setPixelRatio(ratio); renderer.setSize(W, H, false);
  camera.aspect = W / H; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 60));
const lockScreen = on => { const was = input.lockAngle; if (on && touch && S.control === 'tilt') input.settle(); else input.lockAngle = null; if (was !== input.lockAngle || !on) resize(); };

// ---------- building ----------
const def = () => ALL.find(t => t.id === S.track);
const timeOf = d => S.time[d.id] || d.time;
let builtKey = '', mapWarned = false;
async function buildWorld() {
  const d = def(), key = d.id + timeOf(d);
  if (key === builtKey) return;
  let heights = null;
  if (d.open) {
    try { heights = await loadHeights(d); } catch { toast('地圖資料下載失敗，請檢查網路後再試一次', 5000); S.track = TRACKS[0].id; keep(); syncUI(); return buildWorld(); }
    if (def() !== d || d.id + timeOf(d) !== key) return buildWorld();      // another one was picked meanwhile
  }
  builtKey = key;
  world?.dispose();
  track = new Track(d); world = new World(scene, renderer, track, timeOf(d), heights);
  camera.far = heights ? 14000 : 5000; mapWarned = false;
  $('credit').textContent = heights ? CREDIT : ''; app.classList.toggle('real', !!heights);
  fx.clear(); fx.setLight(world);
  head.intensity = world.t.stars > .5 ? 260 : world.lit ? 70 : 0;
  buildPlayer(); setRivals(0); drawMapBase();
  ratio = maxRatio(); slow = 0; resize();
  placeGrid();
}
function buildPlayer() {
  model?.dispose();
  const c = CARS[S.car], [paint, accent] = PAINTS[S.paint];
  const nitro = player?.nitro ?? .5;
  player = new CarPhysics(c); player.nitro = nitro;
  model = new CarModel(c.body, paint, { player: true, accent });
  model.setEnv(world.env); model.setLamps(world.lit, world.t.stars > .5); scene.add(model.group);
}
let easy;                                       // comfortable speed along the lap when sightseeing
let pace;                                       // the middle rival's speed along the lap
function setRivals(n) {
  easy = track.speedProfile(3.6, 2.5, 2.5, CRUISE);
  pace = new Rival(track, 2, .57, '', [.84, 1, 1.22][S.level]).profile;
  models.forEach(m => m.dispose()); models = []; rivals = [];
  for (let i = 0; i < n; i++) {
    const c = CARS[(S.car + i + 1) % 3], p = PAINTS[(S.paint + i + 1) % PAINTS.length];
    const m = new CarModel(c.body, p[0], { accent: p[1] }); m.setEnv(world.env); m.setLamps(world.lit, false); scene.add(m.group);
    models.push(m); rivals.push(new Rival(track, i, .95 - i * .19, NAMES[i], [.84, 1, 1.22][S.level]));
  }
}
function placeGrid() {
  rivals.forEach((r, i) => { r.reset((track.open ? track.start : track.length) - 7 - i * 6.5, i % 2 ? -2.3 : 2.3); r.update(0, false, [], 0); });
  const back = 7 + rivals.length * 6.5, f = track.at((track.open ? track.start : track.length) - back, rivals.length ? (rivals.length % 2 ? -2.3 : 2.3) : 0);
  player.reset(f.x, f.z, f.heading); player.nitro = .5;
  const loc = track.locate(f.x, f.z);
  Object.assign(P, { loc, dist: -back, lap: 1, lapT: 0, best: 0, laps: [], done: false, wrong: 0, place: rivals.length + 1, stuck: 0, hitCool: 0, seen: [], cardT: 0 });
  $('sight').classList.remove('on');
  scorer = new DriftScorer(); fx.clear(); cam.snap = true; raceT = 0;
}

// ---------- flow ----------
const show = (id, on = true) => { $(id).hidden = !on; };
function toast(msg, ms = 3200) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.id); toast.id = setTimeout(() => t.classList.remove('on'), ms); }
const nextPaint = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 20)));
async function rebuild() {
  if (def().id + timeOf(def()) === builtKey) return;
  $('load').classList.remove('off'); await nextPaint(); await nextPaint();
  await buildWorld(); $('load').classList.add('off');
}

async function pressGo() {
  audio.unlock();
  if (S.control === 'tilt') {
    if (!await input.enableTilt()) {
      S.control = touch ? 'wheel' : 'keys'; syncUI();
      toast(touch ? '讀不到 iPad 的動作感測，先改用螢幕方向盤。可到「操控設定」再試一次' : '這台裝置沒有動作感測，請用鍵盤方向鍵駕駛');
    }
  }
  if (S.control === 'camera') {
    const why = await input.body.start(); if (why) { toast(why, 5000); return; }
    if (!S.taughtCam) { show('howto-cam'); return; }
  }
  if (S.control === 'tilt' && !S.taught) { show('howto'); return; }
  startRace();
}
/** handsUp: started by raising both hands, so the countdown need not ask for that again. */
function startRace(handsUp = false) {
  S[S.control === 'camera' ? 'taughtCam' : 'taught'] = true; keep();
  for (const id of ['howto', 'howto-cam', 'menu', 'result', 'pause', 'settings']) show(id, false);
  document.activeElement?.blur?.();
  setRivals(S.mode === 'race' ? 5 : 0); placeGrid();
  show('hud'); app.classList.toggle('c-wheel', S.control === 'wheel'); app.classList.toggle('no-touch', !touch); app.classList.toggle('cruise', S.mode === 'cruise');
  camMode(); P.armed = handsUp ? 1 : 0; P.warned = false;
  $('btn-center').hidden = S.control !== 'tilt' && S.control !== 'camera';
  $('h-pos').hidden = S.mode !== 'race';
  $('feed').textContent = ''; $('drift').className = ''; lockScreen(true); resize(); input.release(); input.calibrate();
  state = 'count'; count = 3.6; lastBeep = 4;
  if (S.control === 'tilt') toast(input.flat ? '把 iPad 立起來一點，倒數時雙手拿直' : '倒數時雙手把 iPad 拿直，這個角度就是正中');
}
/** Puts the camera picture where it is needed, and keeps the screen awake while nobody touches it. */
function camMode() {
  const on = S.control === 'camera', slot = $('settings').hidden ? $('hud') : $('cam-slot');
  app.classList.toggle('c-cam', on);
  if ($('cam-view').parentElement !== slot) { slot.append($('cam-view')); if (input.body.on) $('cam').play().catch(() => {}); }
  if (on && state !== 'menu') stayAwake();
}
let wake = null;
async function stayAwake() { if (wake && !wake.released) return; try { wake = await navigator.wakeLock.request('screen'); } catch { /* not supported */ } }
function camOff() { input.body.stop(); wake?.release().catch(() => {}); wake = null; }
function toMenu() {
  state = 'menu'; camOff(); audio.quiet(); lockScreen(false); for (const id of ['hud', 'howto-cam', 'result', 'pause', 'settings']) show(id, false);
  $('center').textContent = ''; setRivals(0); placeGrid(); show('menu'); syncUI();
}
let resumeTo = 'run';
/** Tapping takes a hand off the tablet, so the reading is taken a moment later. */
function recenter() {
  if (S.control === 'camera') {
    toast('退回位置，身體站直，4 秒後校正…', 4000);
    input.calibrateSoon(ok => { audio.beep(880, .15, .15); toast(ok ? '校正完成，現在就是正中' : '鏡頭看不到你，沒有校正', 1800); }, 4000); return;
  }
  if (S.control !== 'tilt') { toast('只有「轉 iPad」和「鏡頭體感」需要校正', 1800); return; }
  toast('雙手把 iPad 拿直，不要動…', 1700);
  input.calibrateSoon(ok => { audio.beep(880, .15, .15); toast(ok ? '校正完成，現在就是正中' : '還沒收到動作感測資料', 1800); });
}
function pause() { if (state !== 'run' && state !== 'count') return; resumeTo = state; state = 'pause'; audio.quiet(); input.release(); show('pause'); }
function resume() { show('pause', false); state = resumeTo; audio.unlock(); }
const fmt = t => { if (!t) return '--:--.--'; const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(2).padStart(5, '0')}`; };

function finish() {
  P.done = true; state = 'done'; audio.chime(3);
  if (scorer.active) { const p = Math.round(scorer.pts * scorer.mult / 10) * 10; scorer.total += p; scorer.best = Math.max(scorer.best, p); scorer.clear(); }
  const rec = records[S.track] ||= {}, list = [], add = (k, v) => list.push([k, v]);
  let title, big;
  if (S.mode === 'cruise') { title = '兜風結束'; big = `${P.seen.length} 個景點`; add('路線', def().name); add('時間', fmt(raceT)); }
  else if (S.mode === 'free') { title = '抵達終點'; big = fmt(P.best); add('路線', def().name); add('甩尾得分', scorer.total.toLocaleString()); }
  else if (S.mode === 'race') {
    title = ['冠軍！', '第二名', '第三名'][P.place - 1] || `第 ${P.place} 名`; big = `${P.place}/6`;
    add('總時間', fmt(raceT)); if (!track.open) add('最快單圈', fmt(P.best)); add('甩尾得分', scorer.total.toLocaleString());
  } else {
    const g = def().gold, medal = scorer.total >= g ? '金牌' : scorer.total >= g * .55 ? '銀牌' : scorer.total >= g * .25 ? '銅牌' : '';
    title = medal ? `甩尾${medal}` : '挑戰完成'; big = scorer.total.toLocaleString();
    add('單次最高', scorer.best.toLocaleString()); add(track.open ? '時間' : '最快單圈', fmt(P.best)); add('下一個目標', medal === '金牌' ? '刷新自己的紀錄' : `${(medal === '銀牌' ? g : medal === '銅牌' ? g * .55 : g * .25).toLocaleString()} 分`);
    if (scorer.total > (rec.drift || 0)) { rec.drift = scorer.total; add('紀錄', '新高分！'); }
  }
  save('dl.records', records);
  P.again = 0; P.lowered = false;
  $('r-title').textContent = title; $('r-big').textContent = big;
  $('r-list').replaceChildren(...list.flatMap(([k, v]) => { const a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = k; b.textContent = v; return [a, b]; }));
  $('r-moves').replaceChildren(...(S.mode === 'cruise' ? P.seen : Object.entries(scorer.seen).map(([k, n]) => `${k} ×${n}`)).map(t => { const e = document.createElement('span'); e.textContent = t; return e; }));
  const round = P.round = {};
  setTimeout(() => { if (state === 'done' && P.round === round) show('result'); }, 1500);
}

// ---------- simulation ----------
/** Follows the road; used after the flag and by the automated tests. */
function autopilot(speed = 20) {
  const f = track.at(P.loc.s + 9 + player.speed * .55);
  let a = Math.atan2(f.x - player.x, f.z - player.z) - player.heading; a = Math.atan2(Math.sin(a), Math.cos(a));
  return { steer: clamp(-a * 2.6, -1, 1), throttle: player.speed < speed ? 1 : 0, brake: player.speed > speed + 2 ? 1 : 0, hand: 0, nitro: false };
}

const env = { grip: 1, drag: 0, slope: 0 };
function stepPlayer(inp, h) {
  const l = P.loc, off = Math.abs(l.lat) > track.hw + 1;
  env.grip = off ? .72 : 1; env.drag = off ? 2.6 : 0;
  env.slope = l.grade * Math.cos(player.heading - l.heading);
  player.step(inp, env, h);

  let n = track.locate(player.x, player.z, l.i);
  // Barriers: what matters is how far the body sticks out sideways.
  const rel = player.heading - n.heading, reach = Math.abs(Math.cos(rel)) * .9 + Math.abs(Math.sin(rel)) * 1.7;
  const over = Math.abs(n.lat) + reach - track.limit;
  P.gap = -over;
  if (over > 0) {
    const s = Math.sign(n.lat), nx = -s * n.tz, nz = s * n.tx;       // points back to the road
    player.x += nx * over; player.z += nz * over;
    let [vx, vz] = player.worldVel; const vn = vx * nx + vz * nz;
    if (vn < 0) {
      const hit = -vn; vx -= nx * vn * 1.22; vz -= nz * vn * 1.22;
      const k = 1 - Math.min(.45, hit * .022) - h * .5; vx *= k; vz *= k;
      player.setWorldVel(vx, vz);
      const fwd = Math.cos(rel) > -.6 ? 0 : Math.PI, e = Math.atan2(Math.sin(rel - fwd), Math.cos(rel - fwd));
      if (player.mode === 'grip') { player.heading -= e * Math.min(1, h * 7); player.r *= 1 - Math.min(1, h * 8); }
      if (hit > 1.2) fx.spark(n.x - nx * .3, n.y, n.z - nz * .3, vx, vz, Math.min(10, 2 + hit * 1.5 | 0));
      if (hit > 4 && P.hitCool <= 0) { P.hitCool = .4; audio.hit(Math.min(1, hit / 14)); cam.shake = Math.min(.7, hit * .05); if (hit > 5.5) lostDrift(); }
    }
    n = track.locate(player.x, player.z, n.i);
  }
  let ds = n.s - l.s; if (ds > track.length / 2) ds -= track.length; if (ds < -track.length / 2) ds += track.length;
  P.dist += ds; P.loc = n; P.off = off; P.hitCool -= h;
}

function lostDrift() { const e = scorer.crash(); if (e) { showDrift('撞到了', e.pts, '', 'lost'); } }

function collide() {
  const fw = h => [Math.sin(h), Math.cos(h)], [ax, az] = fw(player.heading);
  for (const r of rivals) {
    if ((r.x - player.x) ** 2 + (r.z - player.z) ** 2 > 36) continue;
    const [bx, bz] = fw(r.heading); let best = 0, nx = 0, nz = 0;
    for (const p of [-1.15, 1.15]) for (const q of [-1.15, 1.15]) {
      const dx = player.x + ax * p - r.x - bx * q, dz = player.z + az * p - r.z - bz * q, d = Math.hypot(dx, dz) || .01, o = 1.95 - d;
      if (o > best) { best = o; nx = dx / d; nz = dz / d; }
    }
    if (!best) continue;
    player.x += nx * best * .7; player.z += nz * best * .7;
    const f = r.pose, side = nx * f.tz - nz * f.tx;                       // + when the player is to its left
    r.push = clamp(r.push - side * best * 9, -5, 5);
    let [vx, vz] = player.worldVel; const rx = f.tx * r.v, rz = f.tz * r.v, vn = (vx - rx) * nx + (vz - rz) * nz;
    if (vn < 0) {
      player.setWorldVel(vx - nx * vn * .7, vz - nz * vn * .7);
      r.v = Math.max(0, r.v + (nx * f.tx + nz * f.tz) * vn * .45);
      if (vn < -1.5) { fx.spark((player.x + r.x) / 2, P.loc.y + .2, (player.z + r.z) / 2, vx, vz, 5); if (P.hitCool <= 0) { P.hitCool = .35; audio.hit(Math.min(.8, -vn / 12)); cam.shake = Math.max(cam.shake, Math.min(.4, -vn * .04)); } }
    }
  }
}

/** Sightseeing: keeps to a gentle speed, slows for bends, and follows the road while the driver lets go of the wheel. */
function stroll(inp, limit) {
  const v = player.speed, self = S.control !== 'camera' && !inp.throttle && !inp.brake, want = self ? Math.min(STROLL, limit) : limit;
  const auto = autopilot().steer, mine = Math.min(1, Math.abs(inp.steer) * 2.5);
  return { ...inp, steer: clamp(inp.steer + auto * (1 - mine), -1, 1), throttle: Math.min(self ? 1 : inp.throttle, clamp((want + .5 - v) / 2, 0, 1)), brake: Math.max(inp.brake, clamp((v - want - 1.5) / 6, 0, .5)), hand: 0, nitro: false };
}
/** Introduces each landmark as the car comes up to it. */
function guide(dt) {
  if (S.mode === 'cruise' && !(P.cardT > 0)) for (const q of world.sights || []) if (!P.seen.includes(q.name) && P.loc.s > q.s - 440 && P.loc.s < q.s + 600) {
    P.seen.push(q.name); P.cardT = 7; $('sight').firstChild.textContent = q.name; $('sight').lastChild.textContent = q.about; $('sight').classList.add('on'); audio.chime(1); break;
  }
  if (P.cardT > 0 && (P.cardT -= dt) <= 0) $('sight').classList.remove('on');
}
function simulate(dt) {
  const live = state === 'run';
  const calm = S.mode === 'cruise', ahead = track.idx(P.loc.i + 3);
  let inp = input.read(dt, player.speed, calm ? CRUISE : CARS[S.car].top, calm ? 17 : pace[ahead]);
  if (calm) inp = stroll(inp, easy[ahead]);
  if (state === 'done') inp = autopilot(track.open ? clamp((track.length - 70 - P.loc.s) / 5, 0, 17) : 17);
  else if (state === 'count') inp = { ...inp, throttle: 0, brake: 0, hand: 0, nitro: false };
  if (live || state === 'done') {
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (let i = 0; i < n; i++) stepPlayer(inp, h);
    collide();
    const all = [...rivals, { s: P.loc.s, lat: P.loc.lat, v: player.vx }];
    for (const r of rivals) { r.update(dt, true, all, P.dist); if (!r.finish && r.dist >= laps() * track.run) r.finish = raceT; }
  } else { player.steer = inp.steer; player.delta = -inp.steer * .5; player.rpm = lerp(player.rpm, input.pads.gas || input.keys.ArrowUp ? .75 : .15, .1); }

  if (live) {
    guide(dt);
    raceT += dt; P.lapT += P.dist >= 0 ? dt : 0;
    const lap = Math.floor(P.dist / track.run) + 1;
    if (lap > P.lap) {
      P.lap = lap; const t = P.lapT; P.lapT = 0; P.laps.push(t);
      if (!P.best || t < P.best) P.best = t;
      const rec = records[S.track] ||= {};
      if (S.mode === 'cruise') { if (!track.open) feed(`兜完第 ${lap - 1} 圈`); } else if (!rec.lap || t < rec.lap) { rec.lap = t; save('dl.records', records); feed(`${track.open ? '' : '單圈'}新紀錄 ${fmt(t)}`); audio.chime(3); } else feed(`${track.open ? '時間' : '單圈'} ${fmt(t)}`);
      if (lap > laps()) finish(); else if (lap === laps()) feed('最後一圈');
    }
    if (state === 'run') {
      P.place = 1 + rivals.filter(r => r.finish || r.dist > P.dist).length;
      const along = player.speed * Math.cos(Math.atan2(...player.worldVel) - P.loc.heading);
      P.wrong = along < -4 && player.mode === 'grip' ? P.wrong + dt : 0;
      // The driver stands away from the screen, so help a stuck or backwards car without a tap.
      if (S.control === 'camera') { P.stuck = P.wrong > 2 || (input.body.live && input.body.lift > .15 && player.speed < 1.5) ? P.stuck + dt : 0; if (P.stuck > 2.5) { P.stuck = P.wrong = 0; resetCar(); } }
      const w = P.wrong > 1.2;
      if (w !== !!P.warned) { P.warned = w; $('center').className = w ? 'warn' : ''; $('center').textContent = w ? '開反了！按「歸位」' : ''; }
      for (const e of scorer.update(player, P.gap, dt, !P.off)) {
        if (e.type === 'move') { feed(e.name + (e.bonus >= 200 ? `  +${e.bonus}` : '')); if (e.bonus >= 200) audio.chime(scorer.mult > 3 ? 2 : 1); }
        else if (e.type === 'bank') { showDrift('漂亮！', e.pts, '', 'bank'); audio.chime(2); player.nitro = Math.min(1, player.nitro + .08); }
      }
      if (scorer.active && !scorer.off) { player.nitro = Math.min(1, player.nitro + dt * (.05 + Math.abs(player.beta) * .16)); showDrift(scorer.name, scorer.live, scorer.mult > 1 ? `×${scorer.mult}` : '', ''); }
      else player.nitro = Math.min(1, player.nitro + dt * .012);
    }
  }
  P.inp = inp;
}

let driftHide = 0, shown = '';
function showDrift(name, pts, mult, cls) {
  const k = cls || 'live'; if (cls === '' && driftHide > 0 && shown !== 'live' && scorer.t < .3) return;
  shown = k; driftHide = cls ? 1.3 : .5; $('drift').className = 'on ' + cls;
  $('d-name').textContent = name; $('d-pts').textContent = (cls === 'bank' ? '+' : '') + pts.toLocaleString(); $('d-mult').textContent = mult;
}
function feed(t) { const f = $('feed'), d = document.createElement('div'); d.textContent = t; f.append(d); while (f.children.length > 3) f.firstChild.remove(); setTimeout(() => d.remove(), 1500); }

function resetCar() {
  if (state !== 'run') return;
  const f = track.at(P.loc.s, clamp(P.loc.lat, -2, 2)); player.reset(f.x, f.z, f.heading); player.vx = 6; P.loc = track.locate(f.x, f.z, P.loc.i); scorer.clear(); cam.snap = true; fx.last = {};
}

// ---------- presentation ----------
function present(dt) {
  const p = player, l = P.loc, y = l.y, steer = p.delta;
  model.update(dt, p.x, y, p.z, p.heading, l.grade, -l.bank, l, { steer, v: p.vx, latA: p.r * p.vx, longA: p.ax, brake: p.brake > .1 && p.vx > -.3 && state !== 'menu', boost: p.boosting && state === 'run', lockRear: p.hand > .5 && p.vx > 3, t: clock });
  rivals.forEach((r, i) => models[i].update(dt, r.x, r.y, r.z, r.heading, r.pose.grade, -r.pose.bank, r.pose, { steer: clamp(r.pose.k * 4 - (Math.abs(r.slip) > .1 ? r.slip * -.9 : 0), -.5, .5), v: r.v, latA: r.latA, longA: 0, brake: r.braking, t: clock + i }));

  // Tyre smoke and marks from the rear axle.
  if (state === 'run' || state === 'done') {
    const s = Math.sin(p.heading), c = Math.cos(p.heading), [vx, vz] = p.worldVel;
    const slip = clamp(p.D * Math.max(Math.abs(p.beta) * 1.9, p.mode === 'spin' ? 1 : .2) + p.hand * .5 * smooth(3, 8, p.speed) + p.wheelspin * (p.speed < 14 ? .9 : .25) + p.brake * smooth(12, 24, p.speed) * .3, 0, 1);
    P.slip = p.speed > 1 || p.wheelspin > .3 ? slip : 0;
    for (const q of [-1, 1]) {
      const wx = p.x - s * 1.28 + c * q * .78, wz = p.z - c * 1.28 - s * q * .78, w = track.at(l.s, l.lat);
      const wy = y + l.bank * l.lat - l.bank * ((wx - (w.x - l.tz * l.lat)) * l.tz - (wz - (w.z + l.tx * l.lat)) * l.tx) - 1.28 * l.grade * Math.cos(p.heading - l.heading) + .022;
      fx.mark(q, wx, wy, wz, c, -s, P.off ? P.slip * .4 : P.slip > .22 ? .25 + P.slip * .5 : 0);
      const rate = P.off ? smooth(3, 14, p.speed) * 26 : P.slip > .2 ? P.slip * 62 : 0;
      if (Math.random() < rate * dt) fx.puff(wx, wy, wz, vx, vz, P.off ? .6 : P.slip, P.off ? [.72 * fx.tint[0], .62 * fx.tint[1], .45 * fx.tint[2]] : null);
    }
    rivals.forEach(r => { if (Math.abs(r.slip) > .2 && Math.random() < dt * 22) fx.puff(r.x - Math.sin(r.heading) * 1.4, r.y, r.z - Math.cos(r.heading) * 1.4, 0, 0, .5); });
  }
  fx.update(dt);

  if (state === 'menu') {
    const a = p.heading + 2.55 + Math.sin(clock * .13) * .75, R = W / H < 1 ? 8.5 : 6.6;
    camera.position.set(p.x + Math.sin(a) * R, y + 1.55 + Math.sin(clock * .1) * .25, p.z + Math.cos(a) * R);
    const rx = Math.cos(a), rz = -Math.sin(a), sh = W / H < 1 ? 0 : 1.15;                     // keep the car clear of the info card
    camera.up.set(0, 1, 0); camera.lookAt(p.x + rx * sh, y + .55, p.z + rz * sh); camera.fov = 48; camera.updateProjectionMatrix();
  } else chase(dt, y);

  if (head.intensity) {
    const s = Math.sin(p.heading), c = Math.cos(p.heading);
    head.position.set(p.x + s * 1.6, y + 1.15, p.z + c * 1.6); head.target.position.set(p.x + s * 20, y + l.grade * 18 * Math.cos(p.heading - l.heading) - .4, p.z + c * 20);
  }
  world.update(clock, camera, model.group.position, H * ratio);
}

function chase(dt, y) {
  const p = player, [vx, vz] = p.worldVel, v = p.speed;
  // Look mostly along the direction of travel so slides are seen from the side.
  let b = p.vx > 2 && p.mode !== 'spin' ? p.beta : 0;
  const want = p.heading + (p.mode === 'spin' && v > 6 ? Math.atan2(Math.sin(Math.atan2(vx, vz) - p.heading), Math.cos(Math.atan2(vx, vz) - p.heading)) : b * .72);
  let da = Math.atan2(Math.sin(want - cam.a), Math.cos(want - cam.a));
  cam.a = cam.snap ? want : cam.a + da * Math.min(1, dt * 6.5);
  // Over satellite pictures the camera flies higher, or the map would hardly be seen.
  const hood = S.cam === 2, air = track.open, D = (S.cam === 1 ? (air ? 30 : 8.6) : air ? 12 : 5.9) + clamp(v * .018, 0, 1.2), up = S.cam === 1 ? (air ? 19 : 3.3) : air ? 6.2 : 2.15, look = air ? D * .8 : 3.5;
  const s = Math.sin(cam.a), c = Math.cos(cam.a);
  if (hood) {
    camera.position.set(p.x + Math.sin(p.heading) * .35, y + 1.42, p.z + Math.cos(p.heading) * .35);
    const g = P.loc.grade * Math.cos(p.heading - P.loc.heading); camera.up.set(0, 1, 0); camera.lookAt(p.x + s * 20, y + 1.0 + g * 20, p.z + c * 20);
  } else {
    let x = p.x - s * D, z = p.z - c * D; const q = track.locate(x, z, P.loc.i), m = track.limit - .5;
    if (Math.abs(q.lat) > m) { const e = q.lat - Math.sign(q.lat) * m; x -= q.tz * e; z += q.tx * e; }
    const ty = Math.max(q.y, y - 1.2) + up; cam.y = cam.snap ? ty : lerp(cam.y, ty, Math.min(1, dt * 9));
    camera.position.set(x, cam.y, z); camera.up.set(0, 1, 0);
    const ah = track.at(P.loc.s + look * 2); camera.lookAt(p.x + s * look, y * .6 + ah.y * .4 + .95, p.z + c * look);
  }
  if (cam.shake > .01 || p.boosting) { const k = cam.shake + (p.boosting ? .03 : 0); camera.position.x += (Math.random() - .5) * k; camera.position.y += (Math.random() - .5) * k; cam.shake *= Math.exp(-dt * 7); }
  const tilt = S.level3d && S.control === 'tilt' && input.tiltSeen ? clamp(input.tilt * (S.invert ? -1 : 1), -50, 50) * .0174 * .8 : 0;
  cam.roll = lerp(cam.roll, tilt, Math.min(1, dt * 14)); camera.rotateZ(-cam.roll);
  const f = (hood ? 68 : 60) + smooth(8, 62, v) * 15 + (p.boosting ? 8 : 0) + (W < H ? 16 : 0);
  cam.fov = cam.snap ? f : lerp(cam.fov, f, Math.min(1, dt * 3.5)); camera.fov = cam.fov; camera.updateProjectionMatrix(); cam.snap = false;
}

// ---------- HUD ----------
const map = $('map').getContext('2d'); let mapBase, mapT;
function drawMapBase() {
  mapBase = document.createElement('canvas'); mapBase.width = mapBase.height = 300; const g = mapBase.getContext('2d');
  let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (let i = 0; i < track.n; i++) { a = Math.min(a, track.x[i]); b = Math.max(b, track.x[i]); c = Math.min(c, track.z[i]); d = Math.max(d, track.z[i]); }
  const k = 260 / Math.max(b - a, d - c); const u = track.open ? 1 : -1;      // real roads: north is up
  mapT = (x, z) => [150 + u * (x - (a + b) / 2) * k, 150 + u * (z - (c + d) / 2) * k];
  for (const [w, col] of [[17, 'rgba(16,20,24,.65)'], [8, '#f4f1ea']]) { g.beginPath(); for (let i = 0; i < track.n; i += 3) g.lineTo(...mapT(track.x[i], track.z[i])); if (!track.open) g.closePath(); g.lineWidth = w; g.lineJoin = 'round'; g.strokeStyle = col; g.stroke(); }
  const flag = track.at(track.open ? track.start + track.run : 0), [x, y] = mapT(flag.x, flag.z); g.fillStyle = '#ff4b1f'; g.fillRect(x - 4, y - 11, 8, 22);
}
const text = (id, v) => { const e = $(id); if (e._v !== v) { e._v = v; e.textContent = v; } };
let hudT = 0;
function camHud() {
  const b = input.body; $('cam-view').classList.toggle('lost', !b.live); text('cam-msg', b.status);
  $('cam-lift').firstChild.style.transform = `scaleY(${b.live ? b.lift.toFixed(3) : 0})`;
}
function hud(dt) {
  const p = player;
  $('tach').firstChild.style.clipPath = `inset(0 ${((1 - p.rpm) * 100).toFixed(1)}% 0 0)`;
  $('steer').firstChild.style.transform = `translateX(${(P.inp?.steer || 0) * $('steer').clientWidth / 2}px)`;
  document.querySelector('.pad.nitro u').style.transform = `scaleY(${p.nitro.toFixed(3)})`;
  if (S.control === 'wheel') $('touchwheel').firstChild.style.transform = `rotate(${input.wheel}deg)`;
  if (driftHide > 0 && (driftHide -= dt) <= 0) $('drift').className = '';
  if (S.control === 'camera') camHud();
  if ((hudT -= dt) > 0) return; hudT = .05;
  text('kmh', String(Math.round(p.speed * 3.6))); text('gear', p.gear < 0 ? 'R' : String(p.gear));
  const n = laps(), lap = clamp(P.lap, 1, n);
  if (!track.open) text('h-lap', n === Infinity ? `第 ${lap} 圈` : `第 ${lap} / ${n} 圈`); text('h-time', fmt(P.lapT || .001));
  text('h-best', S.mode === 'drift' ? `總分 ${scorer.total.toLocaleString()}` : `最快 ${fmt(P.best || records[S.track]?.lap)}`);
  if (S.mode === 'race') { $('h-pos').firstChild.textContent = P.place; $('h-pos').lastChild.textContent = '/6'; }
  map.clearRect(0, 0, 300, 300); map.drawImage(mapBase, 0, 0);
  if (S.mode === 'cruise') text('h-best', world.sights?.length ? `景點 ${P.seen.length} / ${world.sights.length}` : '兜風中');
  if (track.open) text('h-lap', `剩 ${(Math.max(0, track.run - P.dist) / 1000).toFixed(1)} km`);
  const dot = (x, z, r, c) => { const [a, b] = mapT(x, z); map.beginPath(); map.arc(a, b, r, 0, 7); map.fillStyle = c; map.fill(); map.lineWidth = 3; map.strokeStyle = '#101418'; map.stroke(); };
  rivals.forEach(r => dot(r.x, r.z, 7, '#2f9dff')); dot(p.x, p.z, 11, '#ff4b1f');
}

// ---------- loop ----------
let last = 0, lastBeep = 4, slow = 0, frames = 0, acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const real = (now - last) / 1000; last = now; const dt = clamp(real, .001, .05);
  if (!world) return;
  if (readPage() !== pageKey) resize();           // iPadOS turned the page: put the picture back this very frame
  if (state !== 'pause') clock += dt;
  if (S.control === 'camera' && input.body.on) {
    input.body.tick();
    if (input.body.error) { toast(input.body.error, 6000); show('settings', false); toMenu(); }
  }
  if (state === 'done' && !$('result').hidden && S.control === 'camera') {
    // Another round without walking to the screen: hands down once, then up and held.
    const b = input.body; camHud();
    if (b.live && b.lift < .25) P.lowered = true;
    P.again = b.live && P.lowered && b.lift > .5 ? P.again + dt : 0;
    text('r-hint', b.status || (P.lowered ? '雙手向兩邊舉高，再開一次' : '先放下雙手，再舉高就能再開一次'));
    if (P.again > .8) startRace(true);
  }
  if (state === 'count' && S.control === 'camera') {
    // Tapping "go" means standing too close, so the start waits for a sign from the right spot.
    const b = input.body;
    if (!b.live) P.armed = 0; else if (P.armed < .4) P.armed = b.lift > .4 ? P.armed + dt : 0;
    if (P.armed < .4) { count = 3.6; lastBeep = 4; $('center').className = 'tip'; $('center').textContent = b.status || '雙手向兩邊舉高，開始倒數'; } else if (lastBeep > 3) $('center').textContent = '';
  }
  if (state === 'count') {
    lockScreen(true);
    count -= dt; const n = Math.ceil(count - .6);
    if (n !== lastBeep && n <= 3) { lastBeep = n; if (n > 0) { audio.beep(440, .14, .2); $('center').className = ''; $('center').textContent = n; } else { audio.beep(880, .5, .22); $('center').textContent = 'GO!'; input.calibrate(); state = 'run'; setTimeout(() => { if ($('center').textContent === 'GO!') $('center').textContent = ''; }, 800); } }
  }
  if (state !== 'menu' && state !== 'pause') { simulate(dt); hud(dt); audio.engine({ rpm: player.rpm, throttle: player.throttle, slip: P.slip || 0, speed: player.speed, dirt: P.off && player.speed > 3, boost: player.boosting }); }
  if (state !== 'pause') present(dt);
  if (world.sat?.failed && !mapWarned) { mapWarned = true; toast('衛星圖下載不到，請檢查網路。路線還是可以開', 6000); }
  if (!$('settings').hidden && S.control === 'camera') { camHud(); text('tilt-info', input.body.live ? `側彎 ${input.body.angle.toFixed(0)}°　手的高度 ${Math.round(input.body.lift * 100)}%` : input.body.status); }
  else if (!$('settings').hidden) text('tilt-info', input.tiltSeen ? `感測 ${input.raw.toFixed(0)}°　正中 ${input.center.zero.toFixed(0)}°　畫面 ${screenAngle()}/${input.lockAngle ?? '-'}` : '尚未收到動作感測');
  if (!$('settings').hidden) $('tilt-test').firstElementChild.style.transform = `translateX(${input.angleSteer * $('tilt-test').clientWidth / 2}px)`;
  renderer.render(scene, camera);

  // Lower the resolution a little if the device cannot keep up.
  if (S.quality === 'auto' && real < .2 && state === 'run') {
    acc += real; if (++frames >= 70) { const ms = acc / frames * 1000; frames = acc = 0; if (ms > 20.5) { if (++slow >= 2 && ratio > .85) { ratio = Math.max(.85, ratio * .88); slow = 0; resize(); } } else slow = 0; }
  }
}

// ---------- menu ----------
function seg(id, opts, get, set) {
  const el = $(id);
  el.replaceChildren(...opts.map(([v, name]) => { const b = document.createElement('button'); b.textContent = name; b.onclick = () => { set(v); keep(); syncUI(); }; b._v = v; return b; }));
  segs.push(() => [...el.children].forEach(b => { const on = b._v === get(); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }));
}
const segs = [];
function setupUI() {
  seg('seg-mode', Object.entries(MODES), () => S.mode, v => { S.mode = v; });
  seg('seg-time', Object.entries(TIMES).map(([k, t]) => [k, t.name]), () => timeOf(def()), v => { S.time[S.track] = v; rebuild(); });
  seg('seg-control', [...(touch || window.DeviceOrientationEvent ? [['tilt', '轉 iPad']] : []), ...(navigator.mediaDevices ? [['camera', '鏡頭體感']] : []), ['wheel', '螢幕方向盤'], ...(touch ? [] : [['keys', '鍵盤']])], () => S.control, v => { S.control = v; if (v === 'tilt') input.enableTilt().then(ok => { if (!ok) toast('讀不到動作感測。若曾按「不允許」，請重新開啟 Safari 分頁再試'); }); app.classList.toggle('c-wheel', v === 'wheel'); if (v === 'camera') openCam(); else camOff(); camMode(); });
  seg('seg-level', [[0, '輕鬆'], [1, '普通'], [2, '高手']], () => S.level, v => { S.level = v; });
  seg('seg-invert', [[false, '關'], [true, '開']], () => S.invert, v => { S.invert = v; });
  seg('seg-horizon', [[false, '關'], [true, '開']], () => S.level3d, v => { S.level3d = v; });
  seg('seg-sound', [[false, '關'], [true, '開']], () => S.sound, v => { S.sound = v; audio.enabled = v; });
  seg('seg-quality', [['low', '順暢'], ['auto', '自動'], ['high', '最高']], () => S.quality, v => { S.quality = v; ratio = maxRatio(); resize(); });

  // The two kinds of map share one row of cards; each kind remembers what was picked last.
  seg('seg-map', [[false, '遊戲賽道'], [true, '真實衛星圖']], () => !!def().open, v => {
    if (v === !!def().open) return;
    const was = S.track; S.track = S.other && !!ALL.find(t => t.id === S.other)?.open === v ? S.other : (v ? REAL : TRACKS)[0].id; S.other = was; rebuild();
  });
  $('tracks').replaceChildren(...ALL.map(d => {
    const t = d.open ? null : new Track(d), pts = d.open ? d.points : Array.from({ length: Math.ceil(t.n / 6) }, (_, i) => [-t.x[i * 6], -t.z[i * 6]]), b = document.createElement('button'); b.className = 'track'; b._id = d.id;
    const k = d.open ? 4000 / Math.max(...pts.map(p => Math.max(Math.abs(p[0]), Math.abs(p[1])))) : 1, pth = pts.map(p => [p[0] * k, p[1] * k]).map(([x, z], i) => `${i ? 'L' : 'M'}${x | 0} ${z | 0}`).join(''), km = d.open ? pts.reduce((a, p, i) => i ? a + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, -360) : t.length;
    b.innerHTML = `<b>${d.name}</b><svg viewBox="${d.open ? '-4200 -4200 8400 8400' : '-420 -340 840 700'}"><path d="${pth}${d.open ? '' : 'Z'}"/></svg><em>${d.en}</em><p>${d.blurb}</p><span></span>`;
    b._real = !!d.open; b.classList.toggle('real', b._real); b._km = (km / 1000).toFixed(1); b.onclick = () => { S.track = d.id; keep(); syncUI(); rebuild(); }; return b;
  }));
  $('tracks').addEventListener('wheel', e => { if (!e.deltaX) $('tracks').scrollLeft += e.deltaY; }, { passive: true });
  $('swatches').replaceChildren(...PAINTS.map(([c, a], i) => { const b = document.createElement('button'); b.style.background = `linear-gradient(115deg, ${c} 68%, ${a} 69%)`; b.setAttribute('aria-label', `車色 ${i + 1}`); b.onclick = () => { S.paint = i; carChanged(); }; return b; }));
  const carChanged = () => { keep(); syncUI(); buildPlayer(); placeGrid(); };
  $('car-prev').onclick = () => { S.car = (S.car + CARS.length - 1) % CARS.length; carChanged(); };
  $('car-next').onclick = () => { S.car = (S.car + 1) % CARS.length; carChanged(); };
  $('range').oninput = e => { S[S.control === 'camera' ? 'lean' : 'range'] = +e.target.value; keep(); syncUI(); };

  const openCam = () => input.body.start().then(why => {
    if (!why || S.control !== 'camera') return;
    S.control = touch ? 'wheel' : 'keys'; app.classList.toggle('c-wheel', touch); keep(); camOff(); camMode(); syncUI(); toast(why, 5000);
  });
  let back = null;
  const openSettings = from => { back = from; if (from) show(from, false); show('settings'); audio.unlock(); if (S.control === 'tilt') input.enableTilt(); if (S.control === 'camera') openCam(); camMode(); };
  $('btn-settings').onclick = () => openSettings(null); $('p-settings').onclick = () => openSettings('pause');
  $('btn-close').onclick = () => { show('settings', false); if (back) { show(back); $('btn-center').hidden = S.control !== 'tilt' && S.control !== 'camera'; } else camOff(); camMode(); };
  $('btn-cal').onclick = recenter;
  $('btn-go').onclick = pressGo; $('btn-ready').onclick = $('btn-ready-cam').onclick = () => startRace();
  $('btn-pause').onclick = pause; $('p-resume').onclick = resume; $('p-restart').onclick = () => startRace(); $('p-quit').onclick = toMenu;
  $('p-cal').onclick = () => { resume(); recenter(); };
  $('btn-center').onclick = recenter;
  $('r-again').onclick = () => startRace(); $('r-menu').onclick = toMenu;
  const nextCam = () => { S.cam = (S.cam + 1) % 3; keep(); cam.snap = true; };
  $('btn-cam').onclick = nextCam; $('btn-reset').onclick = resetCar;
  const toggleMute = () => { S.sound = !S.sound; audio.enabled = S.sound; keep(); syncUI(); };
  $('btn-mute').onclick = toggleMute;
  input.onKey = k => {
    if (k === 'Escape' || k === 'KeyP') state === 'pause' ? resume() : pause();
    else if (k === 'KeyC') nextCam(); else if (k === 'KeyR') resetCar(); else if (k === 'KeyM') toggleMute();
    else if (k === 'Enter' && state === 'menu' && $('settings').hidden && document.activeElement === document.body) pressGo();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); else if (S.control === 'camera' && input.body.on) { input.body.start(); camMode(); } });
}
function syncUI() {
  segs.forEach(f => f()); $('tracks').classList.toggle('six', !!def().open);
  text('r-hint', '');
  $('btn-mute').textContent = S.sound ? '靜音' : '已靜音'; $('btn-mute').classList.toggle('on', !S.sound); $('btn-mute').setAttribute('aria-pressed', !S.sound);
  const c = CARS[S.car]; $('car-name').textContent = c.name; $('car-tag').textContent = c.tag;
  $('car-stats').innerHTML = ['極速', '抓地', '甩尾'].map((n, i) => `<dt>${n}</dt><dd><i style="width:${c.stats[i] * 20}%"></i></dd>`).join('');
  [...$('swatches').children].forEach((b, i) => b.classList.toggle('on', i === S.paint));
  for (const b of $('tracks').children) { const r = records[b._id] || {}; b.hidden = b._real !== !!def().open; if (b._id === S.track && !b.classList.contains('on')) queueMicrotask(() => b.scrollIntoView({ block: 'nearest', inline: 'nearest' })); b.classList.toggle('on', b._id === S.track); b.lastChild.textContent = `${b._km} km　${b._real ? '最快' : '單圈'} ${fmt(r.lap)}${r.drift ? `　甩尾 ${r.drift.toLocaleString()}` : ''}`; }
  const body = S.control === 'camera', r = $('range'); r.min = body ? 10 : 15; r.value = body ? S.lean : S.range; $('range-out').textContent = `${r.value}°`;
  $('range-name').textContent = body ? '身體側彎靈敏度' : '方向盤靈敏度'; $('range-note').textContent = body ? '側彎多少度等於方向打到底' : '轉到底需要的角度'; $('angle-name').textContent = body ? '目前動作' : '目前傾斜';
}

// iOS ignores preventDefault on touchstart for HUD buttons' clicks, so wire them to pointerup too.
for (const id of ['btn-mute', 'btn-center', 'btn-cam', 'btn-reset', 'btn-pause']) $(id).addEventListener('pointerup', e => { if (e.pointerType === 'touch') { e.preventDefault(); $(id).onclick(); } });

setupUI(); syncUI(); resize();
await nextPaint();
await buildWorld(); $('load').classList.add('off');
requestAnimationFrame(t => { last = t; frame(t); });

// Hook for the automated tests.
window.__game = { S, P, input, autopilot, simulate, present, get state() { return state; }, get player() { return player; }, get track() { return track; }, get rivals() { return rivals; }, get scorer() { return scorer; }, get world() { return world; }, renderer, camera, startRace, forceRun() { state = 'run'; $('center').textContent = ''; } };
