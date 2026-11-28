/**
 * All sound is synthesised with the Web Audio API — no assets to download.
 * The engine is two detuned oscillators through a low-pass filter with an
 * amplitude tremolo, which reads convincingly as a piston engine at low cost.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.started = false;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;

    const ctx = new Ctx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0.0;
    master.connect(ctx.destination);
    this.master = master;

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 22;
    comp.ratio.value = 3;
    comp.attack.value = 0.006;
    comp.release.value = 0.25;
    comp.connect(master);

    // --- Engine ---
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineGain.connect(comp);

    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 620;
    engineFilter.Q.value = 5.5;
    engineFilter.connect(engineGain);

    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 62;
    const oscAGain = ctx.createGain();
    oscAGain.gain.value = 0.5;
    oscA.connect(oscAGain).connect(engineFilter);

    const oscB = ctx.createOscillator();
    oscB.type = 'square';
    oscB.frequency.value = 31;
    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.28;
    oscB.connect(oscBGain).connect(engineFilter);

    // Prop-blade amplitude modulation.
    const tremolo = ctx.createGain();
    tremolo.gain.value = 0.75;
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 20;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.25;
    lfo.connect(lfoGain).connect(tremolo.gain);
    engineFilter.disconnect();
    engineFilter.connect(tremolo);
    tremolo.connect(engineGain);

    oscA.start();
    oscB.start();
    lfo.start();

    this.engine = { oscA, oscB, lfo, engineGain, engineFilter, tremolo };

    // --- Wind ---
    const noiseBuffer = this.makeNoise(ctx, 3);
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuffer;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 750;
    windFilter.Q.value = 0.9;

    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(windGain).connect(comp);
    windSrc.start();
    this.wind = { src: windSrc, filter: windFilter, gain: windGain };

    this.noiseBuffer = noiseBuffer;
    this.bus = comp;

    // --- Stall horn ---
    const horn = ctx.createOscillator();
    horn.type = 'square';
    horn.frequency.value = 760;
    const hornGain = ctx.createGain();
    hornGain.gain.value = 0;
    horn.connect(hornGain).connect(comp);
    horn.start();
    this.horn = { osc: horn, gain: hornGain };

    this.ready = true;
  }

  makeNoise(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = 0.96 * last + 0.04 * white;
      data[i] = last * 3.2;
    }
    return buffer;
  }

  start() {
    if (!this.ctx) return;
    this.started = true;
    this.setMasterVolume(this.muted ? 0 : 0.62);
  }

  setMasterVolume(v) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.muted ? 0 : v, t, 0.25);
  }

  setMuted(muted) {
    this.muted = muted;
    this.setMasterVolume(0.62);
  }

  /** rpm and throttle in 0..1, airspeed m/s */
  update(rpm, throttle, airspeed, stalled, onGround) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const e = this.engine;

    const f = 52 + rpm * 118;
    e.oscA.frequency.setTargetAtTime(f, t, 0.08);
    e.oscB.frequency.setTargetAtTime(f * 0.5, t, 0.08);
    e.lfo.frequency.setTargetAtTime(f * 0.31, t, 0.1);

    const load = 0.1 + throttle * 0.5;
    e.engineGain.gain.setTargetAtTime(load * (onGround ? 1 : 0.92), t, 0.1);
    e.engineFilter.frequency.setTargetAtTime(480 + throttle * 900 + rpm * 260, t, 0.12);

    // Wind builds with airspeed; cutoff opens up as you go faster.
    const windAmt = Math.min(1, airspeed / 95);
    this.wind.gain.gain.setTargetAtTime(windAmt * windAmt * 0.55, t, 0.15);
    this.wind.filter.frequency.setTargetAtTime(420 + windAmt * 1500, t, 0.2);

    this.horn.gain.gain.setTargetAtTime(stalled ? 0.14 : 0, t, 0.03);
  }

  _blip(freq, dur, type = 'sine', vol = 0.25, sweepTo = null) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (sweepTo) osc.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.bus);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  playRing() {
    this._blip(880, 0.28, 'sine', 0.2);
    setTimeout(() => this._blip(1320, 0.34, 'sine', 0.16), 90);
  }

  playCheckpoint() {
    this._blip(660, 0.18, 'triangle', 0.16);
  }

  playTouchdown(smooth) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(smooth ? 380 : 900, t);
    f.frequency.exponentialRampToValueAtTime(120, t + 0.35);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.35, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    src.connect(f).connect(g).connect(this.bus);
    src.start(t);
    src.stop(t + 0.45);
  }

  playCrash() {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.6;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(2400, t);
    f.frequency.exponentialRampToValueAtTime(90, t + 1.1);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.75, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
    src.connect(f).connect(g).connect(this.bus);
    src.start(t);
    src.stop(t + 1.3);

    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(90, t);
    sub.frequency.exponentialRampToValueAtTime(28, t + 0.9);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.5, t);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
    sub.connect(sg).connect(this.bus);
    sub.start(t);
    sub.stop(t + 1.05);
  }

  playClick() {
    this._blip(1200, 0.05, 'triangle', 0.08);
  }

  playSuccess() {
    [523, 659, 784, 1046].forEach((f, i) => {
      setTimeout(() => this._blip(f, 0.5, 'sine', 0.16), i * 120);
    });
  }
}
