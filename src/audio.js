// All sound is synthesised at run time: effects, thunder and an original adaptive score.
import { G, clamp, save, rand, pick } from './core.js';

export class AudioSys {
  constructor() { this.ctx = null; this.intensity = 0; this.mood = 'menu'; this.last = {}; }
  unlock() {
    if (this.ctx) { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    const c = this.ctx = new AC({ latencyHint: 'interactive' });
    c.resume?.().catch?.(() => {});
    this.master = c.createGain();
    const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 5;
    this.master.connect(comp).connect(c.destination);
    this.sfx = c.createGain(); this.sfx.connect(this.master);
    this.music = c.createGain(); this.music.connect(this.master);
    const len = c.sampleRate * 2; this.noise = c.createBuffer(1, len, c.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // A short synthetic hall reverb shared by music and thunder.
    const ir = c.createBuffer(2, c.sampleRate * 1.8, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const a = ir.getChannelData(ch); for (let i = 0; i < a.length; i++) a[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / a.length, 3.2); }
    this.rev = c.createConvolver(); this.rev.buffer = ir; const rg = c.createGain(); rg.gain.value = .32; this.rev.connect(rg).connect(this.master);
    this.wind = this.loopNoise('bandpass', 420, .7); this.volumes(); this.startMusic();
  }
  volumes() {
    if (!this.ctx) return; const s = save.set, t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.master, t, .05); this.sfx.gain.setTargetAtTime(s.sfx, t, .05); this.music.gain.setTargetAtTime(s.music * .55, t, .05);
  }
  suspend(b) { if (!this.ctx) return; (b ? this.ctx.suspend() : this.ctx.resume()).catch(() => {}); }
  loopNoise(type, f, q) {
    const c = this.ctx, s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; s.loop = true; fl.type = type; fl.frequency.value = f; fl.Q.value = q; g.gain.value = 0;
    s.connect(fl).connect(g).connect(this.sfx); s.start(); return { f: fl, g };
  }
  setWind(v) { if (!this.ctx) return; const t = this.ctx.currentTime; this.wind.g.gain.setTargetAtTime(clamp(v) * .3, t, .15); this.wind.f.frequency.setTargetAtTime(260 + v * 1100, t, .15); }
  env(g, t, a, peak, d) { g.gain.setValueAtTime(.0001, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(.0001, t + a + d); }
  tone(type, f0, f1, dur, vol, o = {}) {
    const c = this.ctx, t = (o.at ?? c.currentTime) + (o.delay || 0), s = c.createOscillator(), g = c.createGain();
    s.type = type; s.frequency.setValueAtTime(f0, t); if (f1 !== f0) s.frequency.exponentialRampToValueAtTime(Math.max(f1, 10), t + dur);
    if (o.det) s.detune.value = o.det; this.env(g, t, o.a || .004, vol, dur);
    let n = s; if (o.lp) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; n = n.connect(f); }
    n.connect(g).connect(o.out || this.sfx); if (o.rev) g.connect(this.rev);
    s.start(t); s.stop(t + dur + (o.a || 0) + .05);
  }
  burst(type, f0, f1, q, dur, vol, o = {}) {
    const c = this.ctx, t = (o.at ?? c.currentTime) + (o.delay || 0), s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(f1, 20), t + dur);
    this.env(g, t, o.a || .003, vol, dur); s.connect(f).connect(g).connect(o.out || this.sfx); if (o.rev) g.connect(this.rev);
    s.start(t, Math.random()); s.stop(t + dur + (o.a || 0) + .05);
  }
  play(n, pos) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime; if (now - (this.last[n] || -1) < .045) return; this.last[n] = now;
    let v = 1; if (pos && G.player) { const d = pos.distanceTo(G.player.pos); if (d > 110) return; v = clamp(1.15 - d / 95, .06, 1); }
    const r = rand(.92, 1.08);
    switch (n) {
      case 'swing': this.burst('bandpass', 500 * r, 1700 * r, 1.4, .2, .35 * v, { a: .05 }); break;
      case 'axe': this.burst('bandpass', 260 * r, 1300 * r, 1.1, .32, .5 * v, { a: .07 }); break;
      case 'hit': this.tone('sine', 170 * r, 48, .2, .75 * v); this.burst('lowpass', 2600, 280, .8, .13, .55 * v); this.tone('triangle', 640 * r, 500, .12, .1 * v); break;
      case 'clang': [523, 1187, 1741, 2633].forEach((f, i) => this.tone('sine', f * r, f * r * .99, .75 - i * .13, .17 * v / (1 + i * .5), { rev: 1 })); this.burst('highpass', 3000, 2000, .7, .06, .25 * v); break;
      case 'throw': this.burst('bandpass', 300, 2100, 1.8, .45, .5 * v, { a: .05 }); this.tone('sawtooth', 85, 210, .35, .09 * v, { lp: 900 }); break;
      case 'catch': this.tone('sine', 220 * r, 90, .16, .55 * v); this.tone('sine', 880 * r, 870, .5, .13 * v, { rev: 1 }); this.burst('bandpass', 1900, 700, 1, .11, .32 * v); break;
      case 'zap': this.burst('highpass', 1700 * r, 5200, .8, .22, .4 * v); this.tone('sawtooth', 1300 * r, 85, .18, .18 * v, { lp: 4200 }); this.tone('square', 95 * r, 48, .22, .14 * v, { lp: 900 }); break;
      case 'thunder': this.burst('highpass', 4200, 750, .5, .16, .55 * v, { rev: 1 }); this.burst('lowpass', 1100, 55, .7, 1.9, 1.1 * v, { rev: 1 }); this.burst('lowpass', 260, 40, .8, 2.7, .8 * v, { delay: .16, a: .1 }); this.tone('sine', 72, 26, 1.2, .85 * v); break;
      case 'boom': this.tone('sine', 125 * r, 24, .8, 1 * v); this.burst('lowpass', 950, 65, .7, .85, .8 * v, { rev: 1 }); break;
      case 'smash': this.tone('sine', 95, 23, .7, 1.1 * v); this.burst('lowpass', 1500, 85, .8, .5, .9 * v); this.burst('bandpass', 700, 220, .6, .7, .28 * v, { delay: .06 }); break;
      case 'fire': this.burst('lowpass', 850 * r, 220, .8, .6, .5 * v, { a: .06 }); break;
      case 'ice': [1900, 2500, 3300].forEach((f, i) => this.tone('sine', f * r, f * r * .93, .22, .09 * v, { delay: i * .025, rev: 1 })); this.burst('highpass', 4800, 3000, .8, .18, .22 * v); break;
      case 'magic': this.tone('sine', 330 * r, 990, .4, .15 * v, { rev: 1 }); this.tone('triangle', 495 * r, 1320, .42, .1 * v, { rev: 1, delay: .04 }); break;
      case 'dark': this.tone('sawtooth', 115, 52, .7, .22 * v, { lp: 520, rev: 1 }); this.tone('sine', 174, 82, .7, .24 * v); break;
      case 'roar': [68, 91, 123].forEach(f => this.tone('sawtooth', f * r * 1.4, f * .62, 1.3, .26 * v, { lp: 720, a: .1, rev: 1 })); this.burst('bandpass', 420, 160, 1.4, 1.2, .5 * v, { a: .1 }); break;
      case 'hurt': this.tone('sawtooth', 210 * r, 92, .2, .2, { lp: 950 }); this.burst('lowpass', 850, 180, .8, .17, .45); break;
      case 'die': this.tone('sawtooth', 185 * r, 44, .5, .16 * v, { lp: 720 }); this.burst('lowpass', 1200, 130, .8, .42, .28 * v); break;
      case 'block': [780, 1490].forEach(f => this.tone('triangle', f * r, f * .97, .22, .16 * v)); this.burst('bandpass', 2000, 900, 1.2, .08, .4 * v); break;
      case 'dash': this.burst('bandpass', 1400, 320, 1, .26, .36 * v, { a: .03 }); break;
      case 'jump': this.burst('bandpass', 380, 850, 1.2, .15, .2 * v); break;
      case 'land': this.tone('sine', 98, 40, .16, .42 * v); this.burst('lowpass', 620, 160, .8, .13, .24 * v); break;
      case 'sonic': this.tone('sine', 82, 28, .55, .8); this.burst('bandpass', 210, 1700, .9, .65, .6, { a: .03, rev: 1 }); break;
      case 'warn': this.tone('triangle', 392, 370, .22, .12 * v); break;
      case 'click': this.tone('triangle', 620, 415, .07, .17); break;
      case 'deny': this.tone('square', 165, 125, .15, .09, { lp: 900 }); break;
      case 'pickup': [659, 880, 1175].forEach((f, i) => this.tone('sine', f, f, .32, .15, { delay: i * .065, rev: 1 })); break;
      case 'fanfare': [[196, 0], [294, .16], [392, .32], [466, .5], [587, .72]].forEach(([f, d]) => { this.tone('sawtooth', f, f, 1.1, .13, { delay: d, lp: 1700, a: .03, rev: 1 }); this.tone('sawtooth', f * 1.004, f, 1.1, .1, { delay: d, lp: 1400, a: .03 }); }); break;
      case 'fail': [220, 185, 147].forEach((f, i) => this.tone('sawtooth', f, f * .98, 1.1, .13, { delay: i * .34, lp: 780, a: .05, rev: 1 })); break;
      case 'bridge': [220, 330, 440, 660, 880].forEach((f, i) => this.tone('sine', f, f * 1.5, 1.4, .12 * v, { delay: i * .07, a: .1, rev: 1 })); this.burst('bandpass', 420, 3200, 1.2, 1.3, .3 * v, { a: .2 }); break;
      case 'form': this.tone('sawtooth', 55, 220, 1.4, .3, { lp: 1200, a: .4, rev: 1 }); this.burst('bandpass', 180, 3200, 1, 1.5, .5, { a: 1, rev: 1 }); break;
    }
  }
  /* ---------- score: modal war-music built from drum patterns, a drone and a lyre line ---------- */
  startMusic() {
    this.step = 0; this.next = this.ctx.currentTime + .15; this.motif = this.newMotif();
    this.timer = setInterval(() => this.schedule(), 90);
  }
  newMotif() { const m = []; let d = pick([0, 2, 4]); for (let i = 0; i < 16; i++) { m.push(Math.random() < (i % 4 === 0 ? .88 : i % 2 ? .22 : .5) ? d : null); d = clamp(d + pick([-2, -1, -1, 1, 1, 2, 3]), -2, 9); } return m; }
  schedule() {
    const c = this.ctx; if (c.state !== 'running') { this.next = c.currentTime + .1; return; }
    if (this.next < c.currentTime - .5) this.next = c.currentTime + .05;
    const inten = this.mood === 'menu' ? .35 : this.intensity, bpm = this.mood === 'boss' ? 126 : this.mood === 'menu' ? 74 : 88 + inten * 26, sp = 60 / bpm / 4;
    while (this.next < c.currentTime + .28) { this.beat(this.step, this.next, sp, inten); this.next += sp; this.step++; }
  }
  note(deg, oct = 0) { const sc = [0, 2, 3, 5, 7, 9, 10]; const o = Math.floor(deg / 7), i = ((deg % 7) + 7) % 7; return 73.42 * Math.pow(2, oct + o + sc[i] / 12); }
  beat(s, t, sp, inten) {
    const b = s % 16, bar = (s / 16) | 0, roots = this.mood === 'boss' ? [0, 0, 5, 3, 0, 6, 5, 1] : [0, 5, 3, 6, 0, 2, 5, 4], root = roots[bar % 8], out = this.music, m = { at: t, out };
    if (b === 0) {
      const L = sp * 17;
      [[0, .13], [4, .08], [7, .06], [9, .045]].forEach(([d, v], i) => { this.tone(i < 1 ? 'sawtooth' : 'triangle', this.note(root + d, i ? 1 : 0), this.note(root + d, i ? 1 : 0), L, v, { ...m, a: .5, lp: 380 + inten * 700, det: i * 4 - 6, rev: 1 }); });
      if (bar % 4 === 0) this.motif = this.newMotif();
      if (inten > .3 && bar % 2 === 0) [0, 4].forEach(d => this.tone('sawtooth', this.note(root + d, 1), this.note(root + d, 1), sp * 10, .06 + inten * .04, { ...m, a: .16, lp: 900 + inten * 600, rev: 1 }));
    }
    const drum = (f, v, d = .32) => { this.tone('sine', f, f * .42, d, v, m); this.burst('lowpass', 700, 130, .8, .1, v * .4, m); };
    if (inten < .25) { if (b === 0 || (b === 10 && bar % 2)) drum(82, .34); }
    else { if ([0, 3, 6, 10, 12].includes(b)) drum(b === 0 ? 96 : 78, b === 0 ? .72 : .5); if (inten > .55 && b % 2 === 0) this.burst('bandpass', 1700, 1300, 2, .05, .12, m); if (inten > .7 && [4, 12].includes(b)) this.burst('bandpass', 420, 210, 1.1, .17, .42, { ...m, rev: 1 }); if (inten > .7 && b % 2 === 0) this.tone('sawtooth', this.note(root, 0), this.note(root, 0), sp * 1.5, .13, { ...m, lp: 460 }); }
    const n = this.motif[b];
    if (n !== null && (inten < .5 ? bar % 4 < 3 : bar % 2 === 0 || this.mood === 'boss')) { const f = this.note(root + n, 2); this.tone('triangle', f, f, .85, .1, { ...m, rev: 1 }); this.tone('sine', f * 2, f * 2, .35, .035, m); }
  }
}
