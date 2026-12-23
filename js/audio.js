// All sound is synthesised, so there are no audio files to download.
export class Audio {
  constructor() { this.on = true; this.ctx = null; }

  /** Must be called from a tap: iOS keeps audio locked until then. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC(); this.#build();
    }
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
  }

  #build() {
    const c = this.ctx, g = (v, to) => { const n = c.createGain(); n.gain.value = v; n.connect(to); return n; };
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5; comp.connect(c.destination);
    this.master = g(this.on ? .8 : 0, comp);
    const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;
    const loop = () => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random()); return s; };
    const filt = (type, f, q, to) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to); return n; };

    // Engine: firing-order harmonics through a soft clipper and a throttle-controlled low-pass.
    this.engGain = g(0, this.master);
    this.engLP = filt('lowpass', 700, .8, this.engGain);
    const shaper = c.createWaveShaper(), curve = new Float32Array(257);
    for (let i = 0; i < 257; i++) { const x = i / 128 - 1; curve[i] = Math.tanh(x * 1.5); }
    shaper.curve = curve; shaper.connect(this.engLP);
    this.osc = [['sawtooth', 1, .40], ['triangle', .5, .26], ['triangle', 1.5, .12], ['triangle', 2.01, .20]].map(([t, m, v]) => { const o = c.createOscillator(); o.type = t; o.connect(g(v, shaper)); o.start(); return [o, m]; });
    this.intake = g(0, this.master); loop().connect(filt('bandpass', 220, .7, this.intake)); 

    // Tyres: two resonant noise bands plus a wavering tone.
    this.sq = g(0, filt('lowpass', 1100, .5, this.master)); this.sqF = [filt('bandpass', 520, 5, this.sq), filt('bandpass', 800, 7, g(.4, this.sq))];
    const n = loop(); this.sqF.forEach(f => n.connect(f));
    this.sqO = c.createOscillator(); this.sqO.type = 'sawtooth'; this.sqO.frequency.value = 400; this.sqO.connect(filt('bandpass', 580, 3, g(.04, this.sq))); this.sqO.start();

    this.wind = g(0, this.master); loop().connect(this.windF = filt('lowpass', 500, .4, this.wind));
    this.dirt = g(0, this.master); loop().connect(filt('lowpass', 260, 1, this.dirt));
    this.nos = g(0, this.master); loop().connect(filt('highpass', 2600, .7, this.nos));
  }

  set enabled(v) { this.on = v; if (this.ctx) this.master.gain.setTargetAtTime(v ? .8 : 0, this.ctx.currentTime, .05); }

  engine(o) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (p, v, k = .04) => p.setTargetAtTime(v, t, k), w = Math.random();
    const f = 52 + o.rpm * 88;
    for (const [osc, m] of this.osc) set(osc.frequency, f * m, .025);
    set(this.engLP.frequency, 190 + o.rpm * 200 + o.throttle * 130, .07);
    set(this.engGain.gain, .09 + o.rpm * .05 + o.throttle * .06, .07);
    set(this.intake.gain, o.throttle * o.rpm * .025);
    const s = Math.min(1, o.slip);
    set(this.sq.gain, o.dirt ? 0 : s * s * .42, .05);
    set(this.sqF[0].frequency, 460 + s * 130 + w * 35); set(this.sqF[1].frequency, 740 + s * 160 + w * 50); set(this.sqO.frequency, 380 + s * 80 + w * 25);
    set(this.wind.gain, Math.min(.2, (o.speed / 65) ** 2 * .2)); set(this.windF.frequency, 300 + o.speed * 16);
    set(this.dirt.gain, o.dirt ? Math.min(.5, o.speed * .03) : 0);
    set(this.nos.gain, o.boost ? .13 : 0, .06);
  }
  quiet() { if (!this.ctx) return; const t = this.ctx.currentTime; for (const n of [this.engGain, this.intake, this.sq, this.wind, this.dirt, this.nos]) n.gain.setTargetAtTime(0, t, .08); }

  beep(f = 440, d = .12, v = .2, type = 'square') {
    if (!this.ctx) return; const c = this.ctx, o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
    o.type = type; o.frequency.value = f; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(g).connect(this.master); o.start(t); o.stop(t + d + .02);
  }
  chime(level = 1) { [0, 4, 7, 12].slice(0, 2 + Math.min(2, level)).forEach((n, i) => setTimeout(() => this.beep(620 * 2 ** (n / 12), .16, .1, 'triangle'), i * 65)); }
  hit(k) {
    if (!this.ctx) return; const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime;
    s.buffer = this.noiseBuf; f.type = 'lowpass'; f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(120, t + .25);
    g.gain.setValueAtTime(Math.min(1, .25 + k * .7), t); g.gain.exponentialRampToValueAtTime(.001, t + .32); s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + .35);
    this.beep(70, .18, Math.min(.5, k), 'sine');
  }
}
