// Fully synthesised audio (no sample files): engine, tyres, wind, surface noise, crashes, horn.
import { clamp, lerp } from "../world/noise";

export interface AudioState {
  rpm: number;
  throttle: number;
  speed: number; // m/s abs
  skid: number; // 0..1
  surf: number; // surface id
  inWater: boolean;
  grounded: boolean;
  cyl: number;
  tone: number;
  idle: number;
  redline: number;
  turbo: boolean;
  engineHealth: number;
  scrape: number;
  limiter: boolean;
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engGain!: GainNode;
  private sfxGain!: GainNode;
  private o1!: OscillatorNode;
  private o2!: OscillatorNode;
  private o3!: OscillatorNode;
  private g1!: GainNode;
  private g2!: GainNode;
  private g3!: GainNode;
  private lp!: BiquadFilterNode;
  private shaper!: WaveShaperNode;
  private engOut!: GainNode;
  private turboOsc!: OscillatorNode;
  private turboGain!: GainNode;
  private noiseBuf!: AudioBuffer;
  private skidSrc!: AudioBufferSourceNode;
  private skidBP!: BiquadFilterNode;
  private skidGain!: GainNode;
  private windSrc!: AudioBufferSourceNode;
  private windLP!: BiquadFilterNode;
  private windGain!: GainNode;
  private rollSrc!: AudioBufferSourceNode;
  private rollBP!: BiquadFilterNode;
  private rollGain!: GainNode;
  private scrapeSrc!: AudioBufferSourceNode;
  private scrapeBP!: BiquadFilterNode;
  private scrapeGain!: GainNode;
  private hornA!: OscillatorNode;
  private hornB!: OscillatorNode;
  private hornGain!: GainNode;
  private vol = { master: 0.8, engine: 0.8, sfx: 0.9 };
  private rpmS = 900;
  started = false;
  muted = false;

  start() {
    if (this.started) {
      void this.ctx?.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.started = true;
    this.master = ctx.createGain();
    this.master.gain.value = this.vol.master;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 5;
    this.master.connect(comp).connect(ctx.destination);
    this.engGain = ctx.createGain();
    this.sfxGain = ctx.createGain();
    this.engGain.connect(this.master);
    this.sfxGain.connect(this.master);

    // noise buffer
    const len = ctx.sampleRate * 2;
    this.noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    let b0 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.97 * b0 + 0.03 * w;
      d[i] = w * 0.6 + b0 * 3;
    }

    // engine
    this.o1 = ctx.createOscillator();
    this.o1.type = "sawtooth";
    this.o2 = ctx.createOscillator();
    this.o2.type = "square";
    this.o3 = ctx.createOscillator();
    this.o3.type = "triangle";
    this.g1 = ctx.createGain();
    this.g2 = ctx.createGain();
    this.g3 = ctx.createGain();
    this.lp = ctx.createBiquadFilter();
    this.lp.type = "lowpass";
    this.lp.Q.value = 1.4;
    this.shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * 2 - 1;
      curve[i] = Math.tanh(x * 2.4);
    }
    this.shaper.curve = curve;
    this.engOut = ctx.createGain();
    this.o1.connect(this.g1).connect(this.shaper);
    this.o2.connect(this.g2).connect(this.shaper);
    this.o3.connect(this.g3).connect(this.shaper);
    this.shaper.connect(this.lp).connect(this.engOut).connect(this.engGain);
    this.o1.start();
    this.o2.start();
    this.o3.start();
    this.turboOsc = ctx.createOscillator();
    this.turboOsc.type = "sine";
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboGain).connect(this.engGain);
    this.turboOsc.start();

    const loop = (): AudioBufferSourceNode => {
      const s = ctx.createBufferSource();
      s.buffer = this.noiseBuf;
      s.loop = true;
      s.start(0, Math.random());
      return s;
    };
    // tyre screech
    this.skidSrc = loop();
    this.skidBP = ctx.createBiquadFilter();
    this.skidBP.type = "bandpass";
    this.skidBP.frequency.value = 1500;
    this.skidBP.Q.value = 3;
    this.skidGain = ctx.createGain();
    this.skidGain.gain.value = 0;
    this.skidSrc.connect(this.skidBP).connect(this.skidGain).connect(this.sfxGain);
    // wind
    this.windSrc = loop();
    this.windLP = ctx.createBiquadFilter();
    this.windLP.type = "lowpass";
    this.windLP.frequency.value = 500;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSrc.connect(this.windLP).connect(this.windGain).connect(this.sfxGain);
    // surface roll
    this.rollSrc = loop();
    this.rollBP = ctx.createBiquadFilter();
    this.rollBP.type = "bandpass";
    this.rollBP.frequency.value = 400;
    this.rollBP.Q.value = 0.7;
    this.rollGain = ctx.createGain();
    this.rollGain.gain.value = 0;
    this.rollSrc.connect(this.rollBP).connect(this.rollGain).connect(this.sfxGain);
    // body scrape
    this.scrapeSrc = loop();
    this.scrapeBP = ctx.createBiquadFilter();
    this.scrapeBP.type = "bandpass";
    this.scrapeBP.frequency.value = 2600;
    this.scrapeBP.Q.value = 1.6;
    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0;
    this.scrapeSrc.connect(this.scrapeBP).connect(this.scrapeGain).connect(this.sfxGain);
    // horn
    this.hornA = ctx.createOscillator();
    this.hornA.type = "sawtooth";
    this.hornA.frequency.value = 415;
    this.hornB = ctx.createOscillator();
    this.hornB.type = "sawtooth";
    this.hornB.frequency.value = 523;
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hlp = ctx.createBiquadFilter();
    hlp.type = "lowpass";
    hlp.frequency.value = 1800;
    this.hornA.connect(this.hornGain);
    this.hornB.connect(this.hornGain);
    this.hornGain.connect(hlp).connect(this.sfxGain);
    this.hornA.start();
    this.hornB.start();
    this.setVolumes(this.vol.master, this.vol.engine, this.vol.sfx);
  }

  setVolumes(master: number, engine: number, sfx: number) {
    this.vol = { master, engine, sfx };
    if (!this.ctx) return;
    this.master.gain.value = this.muted ? 0 : master;
    this.engGain.gain.value = engine * 0.5;
    this.sfxGain.gain.value = sfx;
  }

  suspend() {
    void this.ctx?.suspend();
  }
  resume() {
    void this.ctx?.resume();
  }

  update(s: AudioState, dt: number) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime;
    this.rpmS += (s.rpm - this.rpmS) * Math.min(1, dt * 20);
    const rpm = this.rpmS;
    const f = (rpm / 60) * (s.cyl / 2) * s.tone;
    const wob = 1 + (Math.random() - 0.5) * 0.004 * (1 - s.engineHealth * 0.6);
    this.o1.frequency.setTargetAtTime(f * wob, t, 0.02);
    this.o2.frequency.setTargetAtTime(f * 2 * wob, t, 0.02);
    this.o3.frequency.setTargetAtTime(f * 0.5 * wob, t, 0.02);
    const thr = s.limiter ? 0.2 : s.throttle;
    const load = 0.35 + thr * 0.65;
    this.g1.gain.setTargetAtTime(0.5 * load, t, 0.03);
    this.g2.gain.setTargetAtTime(0.18 * load * (0.5 + rpm / s.redline), t, 0.03);
    this.g3.gain.setTargetAtTime(0.5, t, 0.03);
    this.lp.frequency.setTargetAtTime(300 + rpm * 0.55 + thr * 1400, t, 0.04);
    this.engOut.gain.setTargetAtTime(0.35 + thr * 0.4 + (rpm / s.redline) * 0.25, t, 0.04);
    if (s.turbo) {
      this.turboOsc.frequency.setTargetAtTime(1800 + thr * rpm * 0.45, t, 0.08);
      this.turboGain.gain.setTargetAtTime(thr * (rpm / s.redline) * 0.05, t, 0.1);
    } else this.turboGain.gain.setTargetAtTime(0, t, 0.1);
    // skid
    this.skidGain.gain.setTargetAtTime(s.grounded ? clamp(s.skid, 0, 1) * (s.surf === 0 || s.surf === 5 ? 0.5 : 0.22) : 0, t, 0.05);
    this.skidBP.frequency.setTargetAtTime(1100 + s.skid * 900 + s.speed * 6, t, 0.08);
    // wind
    const wv = clamp(s.speed / 60, 0, 1);
    this.windGain.gain.setTargetAtTime(wv * wv * 0.55, t, 0.1);
    this.windLP.frequency.setTargetAtTime(300 + wv * 1400, t, 0.1);
    // surface roll
    const loose = s.surf === 1 || s.surf === 2 || s.surf === 3 || s.surf === 6 || s.surf === 7;
    const rollV = s.grounded ? clamp(s.speed / 25, 0, 1) : 0;
    let rg = rollV * (s.surf === 0 ? 0.12 : s.surf === 4 ? 0.14 : s.surf === 5 ? 0.04 : loose ? 0.3 : 0.1);
    let rf = s.surf === 2 || s.surf === 6 ? 900 : s.surf === 3 ? 500 : s.surf === 4 ? 650 : s.surf === 0 ? 260 : 380;
    if (s.inWater) {
      rg = clamp(s.speed / 15, 0, 1) * 0.5;
      rf = 700;
    }
    this.rollGain.gain.setTargetAtTime(rg, t, 0.08);
    this.rollBP.frequency.setTargetAtTime(rf + s.speed * 12, t, 0.1);
    this.scrapeGain.gain.setTargetAtTime(clamp(s.scrape, 0, 1) * 0.55, t, 0.04);
    this.scrapeBP.frequency.setTargetAtTime(1800 + s.scrape * 2200, t, 0.05);
  }

  horn(on: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.hornGain.gain.setTargetAtTime(on ? 0.22 : 0, ctx.currentTime, 0.02);
  }

  private burst(opts: { dur: number; freq: number; q: number; gain: number; type?: BiquadFilterType; delay?: number }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = opts.type ?? "bandpass";
    f.frequency.value = opts.freq;
    f.Q.value = opts.q;
    const g = ctx.createGain();
    const t = ctx.currentTime + (opts.delay ?? 0);
    g.gain.setValueAtTime(opts.gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + opts.dur);
    s.connect(f).connect(g).connect(this.sfxGain);
    s.start(t, Math.random());
    s.stop(t + opts.dur + 0.05);
  }

  private thump(freq: number, dur: number, gain: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = "sine";
    const g = ctx.createGain();
    const t = ctx.currentTime;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.4, t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.sfxGain);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  crash(intensity: number, glass: boolean) {
    const i = clamp(intensity, 0, 1.4);
    this.thump(lerp(90, 55, i), 0.35 + i * 0.4, 0.5 + i * 0.7);
    this.burst({ dur: 0.25 + i * 0.5, freq: 500, q: 0.6, gain: 0.5 + i * 0.6, type: "lowpass" });
    this.burst({ dur: 0.18 + i * 0.35, freq: 2000 + i * 800, q: 1.2, gain: 0.3 + i * 0.5 });
    // metallic ring
    this.burst({ dur: 0.5 + i * 0.5, freq: 3400, q: 14, gain: 0.12 + i * 0.2, delay: 0.02 });
    this.burst({ dur: 0.6 + i * 0.4, freq: 1250, q: 18, gain: 0.1 + i * 0.15, delay: 0.03 });
    if (glass) this.burst({ dur: 0.7, freq: 6500, q: 1.2, gain: 0.35, type: "highpass", delay: 0.04 });
  }

  land(intensity: number) {
    const i = clamp(intensity / 12, 0.1, 1);
    this.thump(70, 0.25, 0.4 * i);
    this.burst({ dur: 0.2, freq: 250, q: 0.6, gain: 0.3 * i, type: "lowpass" });
  }

  repair() {
    const ctx = this.ctx;
    if (!ctx) return;
    for (let k = 0; k < 4; k++) this.burst({ dur: 0.08, freq: 2500 + k * 300, q: 6, gain: 0.35, delay: k * 0.13 });
    this.thump(120, 0.3, 0.3);
  }

  splash(intensity: number) {
    this.burst({ dur: 0.5, freq: 1800, q: 0.5, gain: 0.35 * clamp(intensity, 0.2, 1.2), type: "bandpass" });
  }

  stop() {
    try {
      this.o1.stop();
      this.o2.stop();
      this.o3.stop();
      this.turboOsc.stop();
      this.skidSrc.stop();
      this.windSrc.stop();
      this.rollSrc.stop();
      this.scrapeSrc.stop();
      this.hornA.stop();
      this.hornB.stop();
    } catch {
      /* already stopped */
    }
    void this.ctx?.close();
    this.ctx = null;
    this.started = false;
  }
}
