import { readBody } from './body.js';
import { Center } from './center.js';

const BASE = new URL('../vendor/pose/', import.meta.url).href;
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24]];

/** Front camera + body tracking. Pictures are handled on the device and never stored or sent. */
export class BodyCamera {
  constructor(video, overlay) {
    this.video = video; this.g = overlay.getContext('2d'); this.shot = document.createElement('canvas');
    this.center = new Center(); this.lean = 0; this.lift = 0; this.seenAt = -1e9; this.on = false; this.error = '';
  }
  /** Somebody is in view right now. */
  get live() { return this.on && performance.now() - this.seenAt < 900; }
  get angle() { return this.lean - this.center.zero; }
  get status() {
    if (!this.on) return '正在開啟鏡頭…';
    if (!this.find) return '正在載入身體偵測（第一次約 15 MB）…';
    return this.live ? '' : '站到鏡頭前，讓上半身和雙手都入鏡';
  }

  /** Call from a tap. Resolves to '' or a message saying why the camera cannot be used. */
  start() { this.want = true; this.error = ''; return this.starting ||= this.#open().finally(() => { this.starting = null; }); }
  async #open() {
    this.#load();
    if (this.on && this.track.readyState === 'live') { this.video.play().catch(() => {}); return ''; }
    if (!navigator.mediaDevices?.getUserMedia) return '這個瀏覽器不能使用鏡頭';
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } }); }
    catch (e) { return e.name === 'NotAllowedError' ? '沒有鏡頭權限。請到 Safari 的網站設定允許「相機」，再試一次' : e.name === 'NotFoundError' ? '找不到鏡頭' : '鏡頭打不開，可能正被其他 App 使用'; }
    if (!this.want) { stream.getTracks().forEach(t => t.stop()); return ''; }
    this.track = stream.getVideoTracks()[0]; this.video.srcObject = stream; this.on = true;
    this.video.play().catch(() => {});
    return '';
  }
  stop() {
    this.want = this.on = false; this.seenAt = -1e9; this.lift = 0; this.center.forget();
    this.video.srcObject?.getTracks().forEach(t => t.stop()); this.video.srcObject = null;
    this.g.clearRect(0, 0, this.g.canvas.width, this.g.canvas.height);
  }

  /** The model is fetched once and kept. Uses a worker, or this thread where that fails. */
  #load() { if (!this.find) this.loading ||= this.#worker().catch(() => this.#local()).then(f => { this.find = f; this.error = ''; }, () => { this.error = '身體偵測載入失敗，請檢查網路後再試一次'; }).finally(() => { this.loading = null; }); }
  async #worker() {
    const w = new Worker(new URL('./pose-worker.js', import.meta.url)); let done, fail;
    const reply = () => new Promise((a, b) => { done = a; fail = b; });
    w.onmessage = ({ data }) => data.error ? fail(Error(data.error)) : done(data.points ?? null);
    w.onerror = e => { e.preventDefault(); fail(Error('worker')); };
    const ready = reply(); w.postMessage({ base: BASE });
    try { await ready; } catch (e) { w.terminate(); throw e; }
    this.gap = 0;
    return async (canvas, t) => { const image = await createImageBitmap(canvas), r = reply(); w.postMessage({ image, t }, [image]); return r; };
  }
  async #local() {
    const { createFinder } = await import('./pose-finder.js');
    const f = await createFinder(BASE, () => document.createElement('canvas'));
    this.gap = 60;                      // shares the thread with the game, so look less often
    return async (canvas, t) => f(canvas, t);
  }

  /** Call every frame. Looks at the newest picture once the previous one is finished. */
  tick() {
    const v = this.video, now = performance.now();
    if (!this.on || !this.find || this.busy || v.readyState < 2 || v.currentTime === this.at || now - (this.began || 0) < this.gap) return;
    const c = this.shot, k = 480 / Math.max(v.videoWidth, v.videoHeight), w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    c.getContext('2d').drawImage(v, 0, 0, w, h);
    this.at = v.currentTime; this.began = now; this.busy = true;
    this.find(c, now).then(p => { this.misses = 0; if (this.on) this.#take(p, w, h); }, () => { if ((this.misses = (this.misses || 0) + 1) > 20) this.error = '身體偵測停止了，請重新整理頁面'; }).finally(() => { this.busy = false; });
  }
  #take(points, w, h) {
    const b = readBody(points, w / h), now = performance.now();
    if (b) {
      const fresh = !this.live, k = fresh ? 1 : 1 - Math.exp(-(now - this.seenAt) / 70);
      if (fresh) this.center.forget();
      this.lean += (b.lean - this.lean) * k; this.lift += (b.lift - this.lift) * k;
      this.seenAt = now; this.center.add(b.lean, now / 1000);
    }
    const g = this.g, c = g.canvas; if (c.width !== w || c.height !== h) { c.width = w; c.height = h; c.parentElement.style.aspectRatio = `${w} / ${h}`; }
    g.clearRect(0, 0, w, h); if (!b) return;
    g.lineWidth = 8; g.lineCap = 'round'; g.strokeStyle = '#ffd23e'; g.beginPath();
    for (const [i, j] of BONES) if (Math.min(points[i].visibility, points[j].visibility) > .4) { g.moveTo(points[i].x * w, points[i].y * h); g.lineTo(points[j].x * w, points[j].y * h); }
    g.stroke();
  }
}
