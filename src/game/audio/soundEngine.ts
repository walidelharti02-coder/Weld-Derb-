// Procedural Web Audio engine: RPM-driven engine synth (distinct C90 /
// petit taxi / triporteur voices), tyre screech from filtered noise, classic
// Moroccan horn, police siren, crash thumps and mission chimes.
// The AudioContext is only created/resumed from a user gesture (mobile Safari
// & Chrome autoplay policies).

import type { VehicleType } from "../vehicles/physics";

interface Profile {
  mult: number;
  wave1: OscillatorType;
  wave2: OscillatorType;
  sub: number;
  pulseDepth: number;
  pulseDiv: number;
  cutoff: number;
  gain: number;
  horn: [number, number];
}

const PROFILES: Record<VehicleType, Profile> = {
  c90: { mult: 1.0, wave1: "square", wave2: "sawtooth", sub: 2, pulseDepth: 0.55, pulseDiv: 2, cutoff: 1400, gain: 0.11, horn: [520, 640] },
  taxi: { mult: 2.0, wave1: "sawtooth", wave2: "square", sub: 0.5, pulseDepth: 0.15, pulseDiv: 1, cutoff: 900, gain: 0.13, horn: [370, 440] },
  triporteur: { mult: 1.25, wave1: "square", wave2: "square", sub: 1.5, pulseDepth: 0.45, pulseDiv: 2, cutoff: 1100, gain: 0.12, horn: [300, 360] },
  sedan: { mult: 1.6, wave1: "sawtooth", wave2: "sawtooth", sub: 0.5, pulseDepth: 0.2, pulseDiv: 1, cutoff: 700, gain: 0.12, horn: [330, 400] },
  police: { mult: 2.2, wave1: "sawtooth", wave2: "square", sub: 0.5, pulseDepth: 0.12, pulseDiv: 1, cutoff: 1000, gain: 0.12, horn: [400, 480] },
};

export interface AudioFrame {
  rpm: number;
  throttle: number;
  speed: number;
  drift: number;
  sirenProximity: number;
}

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private pulse: OscillatorNode | null = null;
  private pulseGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private sirenOsc: OscillatorNode | null = null;
  private sirenLfo: OscillatorNode | null = null;
  private sirenGain: GainNode | null = null;
  private hornNodes: { oscs: OscillatorNode[]; gain: GainNode } | null = null;
  private noise: AudioBuffer | null = null;
  private profile: Profile = PROFILES.taxi;
  private type: VehicleType = "taxi";
  muted = false;

  get ready() {
    return this.ctx !== null && this.ctx.state === "running";
  }

  /** must be called from a user gesture handler */
  unlock() {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.build();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    // iOS: play a silent buffer inside the gesture
    const b = this.ctx.createBuffer(1, 1, 22050);
    const src = this.ctx.createBufferSource();
    src.buffer = b;
    src.connect(this.ctx.destination);
    src.start(0);
  }

  private build() {
    const ctx = this.ctx;
    if (!ctx) return;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    // noise buffer (shared)
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // engine voice
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.Q.value = 2;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.pulseGain = ctx.createGain();
    this.pulseGain.gain.value = 0.5;
    this.osc1 = ctx.createOscillator();
    this.osc2 = ctx.createOscillator();
    const mix1 = ctx.createGain();
    const mix2 = ctx.createGain();
    mix1.gain.value = 0.55;
    mix2.gain.value = 0.35;
    this.osc1.connect(mix1).connect(this.pulseGain);
    this.osc2.connect(mix2).connect(this.pulseGain);
    // amplitude "firing" pulse (single cylinder putt-putt)
    this.pulse = ctx.createOscillator();
    this.pulse.type = "square";
    const pulseDepth = ctx.createGain();
    pulseDepth.gain.value = 0.3;
    this.pulse.connect(pulseDepth).connect(this.pulseGain.gain);
    this.pulseGain.connect(this.engineFilter).connect(this.engineGain).connect(this.master);
    this.osc1.start();
    this.osc2.start();
    this.pulse.start();
    this.pulseDepthNode = pulseDepth;

    // tyre screech
    const sNoise = ctx.createBufferSource();
    sNoise.buffer = this.noise;
    sNoise.loop = true;
    this.screechFilter = ctx.createBiquadFilter();
    this.screechFilter.type = "bandpass";
    this.screechFilter.frequency.value = 2100;
    this.screechFilter.Q.value = 7;
    this.screechGain = ctx.createGain();
    this.screechGain.gain.value = 0;
    sNoise.connect(this.screechFilter).connect(this.screechGain).connect(this.master);
    sNoise.start();

    // wind / road noise
    const wNoise = ctx.createBufferSource();
    wNoise.buffer = this.noise;
    wNoise.loop = true;
    const wf = ctx.createBiquadFilter();
    wf.type = "lowpass";
    wf.frequency.value = 500;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wNoise.connect(wf).connect(this.windGain).connect(this.master);
    wNoise.start(0, 0.7);

    // police siren (wail)
    this.sirenOsc = ctx.createOscillator();
    this.sirenOsc.type = "triangle";
    this.sirenOsc.frequency.value = 780;
    this.sirenLfo = ctx.createOscillator();
    this.sirenLfo.frequency.value = 0.45;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 260;
    this.sirenLfo.connect(lfoAmt).connect(this.sirenOsc.frequency);
    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain).connect(this.master);
    this.sirenOsc.start();
    this.sirenLfo.start();

    this.applyProfile();
  }

  private pulseDepthNode: GainNode | null = null;

  setVehicle(type: VehicleType) {
    this.type = type;
    this.profile = PROFILES[type];
    this.applyProfile();
  }

  private applyProfile() {
    if (!this.osc1 || !this.osc2 || !this.pulseDepthNode) return;
    this.osc1.type = this.profile.wave1;
    this.osc2.type = this.profile.wave2;
    this.pulseDepthNode.gain.value = this.profile.pulseDepth;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  update(f: AudioFrame) {
    const ctx = this.ctx;
    if (!ctx || !this.osc1 || !this.osc2 || !this.pulse || !this.engineGain || !this.engineFilter) return;
    const t = ctx.currentTime;
    const p = this.profile;
    const base = (f.rpm / 60) * p.mult;
    this.osc1.frequency.setTargetAtTime(base, t, 0.03);
    this.osc2.frequency.setTargetAtTime(base * p.sub * 1.003, t, 0.03);
    this.pulse.frequency.setTargetAtTime(f.rpm / 60 / p.pulseDiv, t, 0.03);
    this.engineFilter.frequency.setTargetAtTime(p.cutoff + f.throttle * 2200 + f.rpm * 0.12, t, 0.05);
    this.engineGain.gain.setTargetAtTime(p.gain * (0.45 + f.throttle * 0.55), t, 0.05);
    if (this.screechGain && this.screechFilter) {
      this.screechGain.gain.setTargetAtTime(f.drift * 0.22, t, 0.04);
      this.screechFilter.frequency.setTargetAtTime(1800 + Math.sin(t * 23) * 250 + f.speed * 8, t, 0.02);
    }
    this.windGain?.gain.setTargetAtTime(Math.min(0.12, f.speed * 0.0028), t, 0.1);
    this.sirenGain?.gain.setTargetAtTime(f.sirenProximity * 0.07, t, 0.1);
  }

  hornStart() {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.hornNodes) return;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = this.type === "c90" ? 3200 : 2400;
    const oscs = this.profile.horn.map((fq) => {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.value = fq;
      o.connect(lp);
      o.start();
      return o;
    });
    if (this.type === "triporteur") {
      // wobbly old horn
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 9;
      const amt = ctx.createGain();
      amt.gain.value = 12;
      lfo.connect(amt);
      oscs.forEach((o) => amt.connect(o.frequency));
      lfo.start();
      oscs.push(lfo);
    }
    lp.connect(gain).connect(this.master);
    gain.gain.setTargetAtTime(0.16, ctx.currentTime, 0.01);
    this.hornNodes = { oscs, gain };
  }

  hornStop() {
    const ctx = this.ctx;
    const h = this.hornNodes;
    if (!ctx || !h) return;
    h.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    const stopAt = ctx.currentTime + 0.15;
    h.oscs.forEach((o) => o.stop(stopAt));
    this.hornNodes = null;
  }

  crash(intensity: number) {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    const g = ctx.createGain();
    const amp = Math.min(0.6, 0.12 + intensity * 0.03);
    g.gain.setValueAtTime(amp, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.5);
    const thump = ctx.createOscillator();
    thump.frequency.setValueAtTime(110, t);
    thump.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(amp, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    thump.connect(tg).connect(this.master);
    thump.start(t);
    thump.stop(t + 0.32);
  }

  chime(kind: "pickup" | "success" | "fail" | "star") {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const notes =
      kind === "pickup" ? [660, 880] : kind === "success" ? [523, 659, 784, 1046] : kind === "star" ? [880, 660] : [392, 330, 262];
    const t0 = ctx.currentTime;
    notes.forEach((fq, i) => {
      const o = ctx.createOscillator();
      o.type = kind === "fail" ? "sawtooth" : "triangle";
      o.frequency.value = fq;
      const g = ctx.createGain();
      const t = t0 + i * 0.11;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.connect(g).connect(this.master as GainNode);
      o.start(t);
      o.stop(t + 0.4);
    });
  }

  dispose() {
    this.hornStop();
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
  }
}
