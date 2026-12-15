import type { DestructiblePanelMaterial } from '../types/battlefield';

interface AudioWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

/**
 * Procedural Web Audio API sound engine for Battlefield 6: Downtown NYC.
 * 100% synthesized (zero external audio files) with master gain, distance
 * attenuation, air-absorption low-pass filtering, urban canyon echoes,
 * structural destruction foley, iconic BF hitmarkers, and NYC war ambience.
 */
export class BattlefieldAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;

  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;

  private initialized = false;
  private disposed = false;
  private masterVolume = 0.85;

  // NYC urban warfare ambience state
  private ambienceEnabled = false;
  private windSource: AudioBufferSourceNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windLfo: OscillatorNode | null = null;
  private windLfoGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private distantBoomTimer: number | null = null;

  // Rate-limiting timestamps (AudioContext seconds) for high-frequency tactical SFX
  private lastRadioChirpTime = -10;
  private lastBulletSnapTime = -10;

  public init(): void {
    if (this.disposed) return;

    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
    } catch {
      this.ctx = null;
      return;
    }

    const ctx = this.ctx;
    this.whiteNoiseBuffer = this.createWhiteNoiseBuffer(ctx, 2.5);
    this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 4.0);
    this.brownNoiseBuffer = this.createBrownNoiseBuffer(ctx, 4.0);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 1.0;

    this.ambienceBus = ctx.createGain();
    this.ambienceBus.gain.value = this.ambienceEnabled ? 1.0 : 0.0;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -10;
    this.compressor.knee.value = 12;
    this.compressor.ratio.value = 6;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.16;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.masterVolume;

    this.sfxBus.connect(this.compressor);
    this.ambienceBus.connect(this.compressor);
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    this.initialized = true;

    if (this.ambienceEnabled) {
      this.startAmbienceNodes(ctx);
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0.85));
    if (this.ctx && this.masterGain && this.ctx.state !== 'closed') {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.03);
    }
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public setAmbienceEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.ambienceEnabled === next) return;
    this.ambienceEnabled = next;

    if (!this.ctx || !this.initialized || this.ctx.state === 'closed') return;

    const now = this.ctx.currentTime;
    if (next) {
      this.startAmbienceNodes(this.ctx);
      if (this.ambienceBus) {
        this.ambienceBus.gain.setTargetAtTime(1.0, now, 0.45);
      }
    } else {
      if (this.ambienceBus) {
        this.ambienceBus.gain.setTargetAtTime(0.0, now, 0.35);
      }
      this.stopDistantBoomScheduler();
    }
  }

  public isAmbienceEnabled(): boolean {
    return this.ambienceEnabled;
  }

  /**
   * Low-end sub-bass thump + material-tailored crackling brick/concrete/drywall/steel debris cascade.
   */
  public playWallBreach(
    distance: number,
    material: DestructiblePanelMaterial = 'concrete'
  ): void {
    if (material === 'glass') {
      this.playGlassShatter(distance);
      return;
    }

    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer) return;

    const atten = this.distanceGain(distance, 18, 120);
    if (atten <= 0.01) return;

    const now = ctx.currentTime;
    const bus = this.createDistanceBus(ctx, atten, distance);

    // 1. Sub-bass structural thump
    const subOsc = ctx.createOscillator();
    subOsc.type = material === 'steel_beam' ? 'triangle' : 'sine';
    const baseFreq = material === 'drywall' ? 95 : material === 'steel_beam' ? 140 : 110;
    subOsc.frequency.setValueAtTime(baseFreq * this.jitter(0.08), now);
    subOsc.frequency.exponentialRampToValueAtTime(26, now + 0.24);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.001, now);
    subEnv.gain.linearRampToValueAtTime(material === 'drywall' ? 0.65 : 1.05, now + 0.006);
    subEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    subOsc.connect(subEnv);
    subEnv.connect(bus);
    subOsc.start(now);
    subOsc.stop(now + 0.35);

    // 2. Primary fracture crack / snap
    const crackDur = material === 'drywall' ? 0.14 : 0.26;
    const crackFreq =
      material === 'brick'
        ? 1150
        : material === 'drywall'
          ? 1650
          : material === 'steel_beam'
            ? 2400
            : 820;

    this.scheduleNoiseBurst(
      ctx,
      bus,
      this.whiteNoiseBuffer,
      now,
      crackDur,
      'bandpass',
      crackFreq * this.jitter(0.12),
      material === 'steel_beam' ? 3.5 : 1.1,
      0.95
    );

    // 3. Steel metallic resonance if steel_beam
    if (material === 'steel_beam') {
      const freqs = [310, 685, 1420];
      for (const f of freqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f * this.jitter(0.05), now);
        osc.frequency.exponentialRampToValueAtTime(f * 0.86, now + 0.55);

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f;
        bp.Q.value = 8;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, now);
        env.gain.linearRampToValueAtTime(0.24, now + 0.005);
        env.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

        osc.connect(bp);
        bp.connect(env);
        env.connect(bus);
        osc.start(now);
        osc.stop(now + 0.64);
      }
    }

    // 4. Debris cascade (staggered brick/concrete chunks hitting the floor)
    const chunkCount = material === 'drywall' ? 4 : 7;
    for (let i = 0; i < chunkCount; i++) {
      const delay = 0.05 + i * 0.065 + Math.random() * 0.08;
      const chunkFreq =
        material === 'brick'
          ? 700 + Math.random() * 1400
          : material === 'drywall'
            ? 450 + Math.random() * 900
            : 320 + Math.random() * 950;
      const chunkAmp = (0.45 - i * 0.04) * (0.75 + Math.random() * 0.35);

      this.scheduleNoiseBurst(
        ctx,
        bus,
        this.pinkNoiseBuffer,
        now + delay,
        0.06 + Math.random() * 0.07,
        'bandpass',
        chunkFreq,
        1.8,
        Math.max(0.08, chunkAmp)
      );
    }

    // 5. Dust puff whoosh
    this.scheduleNoiseBurst(
      ctx,
      bus,
      this.pinkNoiseBuffer,
      now + 0.02,
      0.55,
      'lowpass',
      480,
      0.7,
      0.38
    );
  }

  /**
   * High-frequency metallic/crystalline shimmer burst for NYC glass facades & windows.
   */
  public playGlassShatter(distance: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) return;

    const atten = this.distanceGain(distance, 15, 95);
    if (atten <= 0.01) return;

    const now = ctx.currentTime;
    const bus = this.createDistanceBus(ctx, atten, distance);

    // Sharp pane rupture snap
    this.scheduleNoiseBurst(
      ctx,
      bus,
      this.whiteNoiseBuffer,
      now,
      0.065,
      'highpass',
      3200,
      1.2,
      0.85
    );

    // Cascading crystalline glass shards
    const shardCount = 12;
    for (let i = 0; i < shardCount; i++) {
      const t = now + i * 0.032 + Math.random() * 0.055;
      const freq = 2900 + Math.random() * 5800;
      const dur = 0.045 + Math.random() * 0.09;

      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * (0.85 + Math.random() * 0.1), t + dur);

      const env = ctx.createGain();
      const peak = (0.22 - i * 0.012) * (0.7 + Math.random() * 0.5);
      env.gain.setValueAtTime(0.0005, t);
      env.gain.linearRampToValueAtTime(Math.max(0.03, peak), t + 0.002);
      env.gain.exponentialRampToValueAtTime(0.0005, t + dur);

      osc.connect(env);
      env.connect(bus);
      osc.start(t);
      osc.stop(t + dur + 0.01);

      // Pair occasional shard with tiny high-freq noise sparkle
      if (i % 2 === 0) {
        this.scheduleNoiseBurst(
          ctx,
          bus,
          this.whiteNoiseBuffer,
          t,
          0.035,
          'bandpass',
          4200 + Math.random() * 3500,
          4.0,
          0.26
        );
      }
    }
  }

  /**
   * Massive multi-second seismic groan, steel snap, sub-bass rumble, and cascading rubble roar.
   * Supports full collapse (default 'falling') or phased CollapseEvent triggers ('groan' | 'falling' | 'settled').
   */
  public playBuildingCollapse(
    distance: number,
    phase: 'groan' | 'falling' | 'settled' = 'falling'
  ): void {
    const ctx = this.ensurePlayable();
    if (
      !ctx ||
      !this.sfxBus ||
      !this.brownNoiseBuffer ||
      !this.pinkNoiseBuffer ||
      !this.whiteNoiseBuffer
    ) {
      return;
    }

    const atten = this.distanceGain(distance, 42, 260);
    if (atten <= 0.01) return;

    const now = ctx.currentTime;
    const bus = this.createDistanceBus(ctx, atten, distance);

    if (phase === 'groan') {
      this.playStructuralGroanLayer(ctx, bus, now, 1.35);
      return;
    }

    if (phase === 'settled') {
      // Final heavy ground-slam & settling rubble
      const slam = ctx.createOscillator();
      slam.type = 'sine';
      slam.frequency.setValueAtTime(62, now);
      slam.frequency.exponentialRampToValueAtTime(19, now + 0.65);

      const slamEnv = ctx.createGain();
      slamEnv.gain.setValueAtTime(0.001, now);
      slamEnv.gain.linearRampToValueAtTime(1.1, now + 0.02);
      slamEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.85);

      slam.connect(slamEnv);
      slamEnv.connect(bus);
      slam.start(now);
      slam.stop(now + 0.9);

      this.scheduleNoiseBurst(ctx, bus, this.brownNoiseBuffer, now, 1.8, 'lowpass', 320, 0.7, 0.72);
      for (let i = 0; i < 6; i++) {
        this.scheduleNoiseBurst(
          ctx,
          bus,
          this.pinkNoiseBuffer,
          now + 0.15 + i * 0.22 + Math.random() * 0.12,
          0.18,
          'bandpass',
          520 + Math.random() * 900,
          1.4,
          0.25 - i * 0.03
        );
      }
      return;
    }

    // Full 'falling' Levolution sequence (~3.8s)
    // 1. Opening metallic structural groan & steel beam snaps
    this.playStructuralGroanLayer(ctx, bus, now, 0.95);

    // 2. Massive seismic sub-bass rumble bed
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(58, now + 0.15);
    subOsc.frequency.linearRampToValueAtTime(34, now + 1.6);
    subOsc.frequency.exponentialRampToValueAtTime(18, now + 3.4);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.001, now);
    subEnv.gain.linearRampToValueAtTime(1.25, now + 0.35);
    subEnv.gain.setValueAtTime(1.15, now + 1.9);
    subEnv.gain.exponentialRampToValueAtTime(0.001, now + 3.6);

    subOsc.connect(subEnv);
    subEnv.connect(bus);
    subOsc.start(now);
    subOsc.stop(now + 3.7);

    // 3. Cascading concrete & dust roar (sweeping brown + pink noise)
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = this.brownNoiseBuffer;
    roarSrc.loop = true;

    const roarLP = ctx.createBiquadFilter();
    roarLP.type = 'lowpass';
    roarLP.frequency.setValueAtTime(240, now);
    roarLP.frequency.linearRampToValueAtTime(880, now + 0.9);
    roarLP.frequency.exponentialRampToValueAtTime(190, now + 3.8);
    roarLP.Q.value = 1.1;

    const roarEnv = ctx.createGain();
    roarEnv.gain.setValueAtTime(0.001, now);
    roarEnv.gain.linearRampToValueAtTime(1.2, now + 0.45);
    roarEnv.gain.setValueAtTime(1.05, now + 2.1);
    roarEnv.gain.exponentialRampToValueAtTime(0.001, now + 3.9);

    roarSrc.connect(roarLP);
    roarLP.connect(roarEnv);
    roarEnv.connect(bus);
    roarSrc.start(now);
    roarSrc.stop(now + 4.0);

    // 4. Floor-by-floor pancake impacts & snapping rebar/steel
    const pancakeCount = 10;
    for (let i = 0; i < pancakeCount; i++) {
      const t = now + 0.25 + i * 0.24 + Math.random() * 0.1;
      const weight = 1.0 - i * 0.06;

      this.scheduleNoiseBurst(
        ctx,
        bus,
        this.pinkNoiseBuffer,
        t,
        0.22 + Math.random() * 0.14,
        'bandpass',
        260 + Math.random() * 580,
        1.0,
        0.75 * weight
      );

      // Occasional sharp rebar snap / glass blowout
      if (i % 2 === 0) {
        this.scheduleNoiseBurst(
          ctx,
          bus,
          this.whiteNoiseBuffer,
          t + 0.03,
          0.08,
          'highpass',
          2200 + Math.random() * 1600,
          1.5,
          0.32 * weight
        );
      }
    }
  }

  /**
   * RPG-7 / AT4 rocket ignition pop + pressurized booster whoosh + tube ring.
   */
  public playRpgLaunch(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer) return;

    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 1.0;
    out.connect(this.sfxBus);

    // 1. Launcher backblast ignition thump
    const popOsc = ctx.createOscillator();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(190 * this.jitter(0.06), now);
    popOsc.frequency.exponentialRampToValueAtTime(38, now + 0.14);

    const popEnv = ctx.createGain();
    popEnv.gain.setValueAtTime(0.001, now);
    popEnv.gain.linearRampToValueAtTime(1.15, now + 0.004);
    popEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    popOsc.connect(popEnv);
    popEnv.connect(out);
    popOsc.start(now);
    popOsc.stop(now + 0.2);

    // 2. Pressurized rocket motor whoosh (sweeping bandpass noise)
    const whooshSrc = ctx.createBufferSource();
    whooshSrc.buffer = this.pinkNoiseBuffer;

    const whooshBP = ctx.createBiquadFilter();
    whooshBP.type = 'bandpass';
    whooshBP.frequency.setValueAtTime(1150, now);
    whooshBP.frequency.exponentialRampToValueAtTime(360, now + 0.72);
    whooshBP.Q.value = 1.4;

    const whooshEnv = ctx.createGain();
    whooshEnv.gain.setValueAtTime(0.001, now);
    whooshEnv.gain.linearRampToValueAtTime(1.1, now + 0.025);
    whooshEnv.gain.setValueAtTime(0.85, now + 0.18);
    whooshEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.78);

    whooshSrc.connect(whooshBP);
    whooshBP.connect(whooshEnv);
    whooshEnv.connect(out);
    whooshSrc.start(now, Math.random() * 1.5, 0.82);

    // 3. High-frequency hiss tail
    this.scheduleNoiseBurst(
      ctx,
      out,
      this.whiteNoiseBuffer,
      now + 0.01,
      0.42,
      'highpass',
      2400,
      0.8,
      0.34
    );

    // 4. Hollow steel tube resonance
    const tubeOsc = ctx.createOscillator();
    tubeOsc.type = 'sine';
    tubeOsc.frequency.setValueAtTime(420, now);
    tubeOsc.frequency.exponentialRampToValueAtTime(290, now + 0.16);

    const tubeEnv = ctx.createGain();
    tubeEnv.gain.setValueAtTime(0.001, now);
    tubeEnv.gain.linearRampToValueAtTime(0.22, now + 0.006);
    tubeEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    tubeOsc.connect(tubeEnv);
    tubeEnv.connect(out);
    tubeOsc.start(now);
    tubeOsc.stop(now + 0.2);
  }

  /**
   * Punchy concussive shockwave with sub-bass slam, fireball roar, and NYC skyscraper canyon echoes.
   */
  public playExplosion(distance: number, scale = 1.0): void {
    const ctx = this.ensurePlayable();
    if (
      !ctx ||
      !this.sfxBus ||
      !this.whiteNoiseBuffer ||
      !this.pinkNoiseBuffer ||
      !this.brownNoiseBuffer
    ) {
      return;
    }

    const s = Math.min(2.2, Math.max(0.4, scale));
    const atten = this.distanceGain(distance, 26 * s, 220 * s);
    if (atten <= 0.01) return;

    const now = ctx.currentTime;
    const bus = this.createDistanceBus(ctx, atten * Math.min(1.4, 0.75 + s * 0.35), distance);

    // 1. Concussive shockwave crack
    this.scheduleNoiseBurst(
      ctx,
      bus,
      this.whiteNoiseBuffer,
      now,
      0.09 * s,
      'bandpass',
      1800,
      0.8,
      1.25
    );

    // 2. Deep chest-rattling sub-bass blast
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(92 * this.jitter(0.07), now);
    subOsc.frequency.exponentialRampToValueAtTime(20, now + 0.48 * s);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.001, now);
    subEnv.gain.linearRampToValueAtTime(1.45, now + 0.007);
    subEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.65 * s);

    subOsc.connect(subEnv);
    subEnv.connect(bus);
    subOsc.start(now);
    subOsc.stop(now + 0.7 * s);

    // 3. Fireball body roar
    const bodySrc = ctx.createBufferSource();
    bodySrc.buffer = this.brownNoiseBuffer;

    const bodyLP = ctx.createBiquadFilter();
    bodyLP.type = 'lowpass';
    bodyLP.frequency.setValueAtTime(1100, now);
    bodyLP.frequency.exponentialRampToValueAtTime(160, now + 1.15 * s);

    const bodyEnv = ctx.createGain();
    bodyEnv.gain.setValueAtTime(0.001, now);
    bodyEnv.gain.linearRampToValueAtTime(1.2, now + 0.014);
    bodyEnv.gain.exponentialRampToValueAtTime(0.001, now + 1.25 * s);

    bodySrc.connect(bodyLP);
    bodyLP.connect(bodyEnv);
    bodyEnv.connect(bus);
    bodySrc.start(now, Math.random() * 1.5, 1.3 * s);

    // 4. Urban canyon echoes (bouncing off Manhattan high-rises)
    const echoTaps = [
      { delay: 0.19, gain: 0.42, freq: 720 },
      { delay: 0.42, gain: 0.28, freq: 480 },
      { delay: 0.74, gain: 0.16, freq: 310 },
    ];
    for (const tap of echoTaps) {
      this.scheduleNoiseBurst(
        ctx,
        bus,
        this.pinkNoiseBuffer,
        now + tap.delay,
        0.38 * s,
        'lowpass',
        tap.freq,
        0.7,
        tap.gain
      );
    }
  }

  /**
   * Ultra-crisp, iconic Battlefield-style tactile hitmarker tick, headshot helmet dink, and kill crunch.
   */
  public playHitmarker(isHeadshot: boolean, isKill: boolean): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) return;

    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 0.72;
    out.connect(this.sfxBus);

    // Core crisp tactile tick
    const tickOsc = ctx.createOscillator();
    tickOsc.type = 'triangle';
    tickOsc.frequency.setValueAtTime(isHeadshot ? 2600 : 1950, now);
    tickOsc.frequency.exponentialRampToValueAtTime(isHeadshot ? 1550 : 1080, now + 0.026);

    const tickEnv = ctx.createGain();
    tickEnv.gain.setValueAtTime(0.001, now);
    tickEnv.gain.linearRampToValueAtTime(0.75, now + 0.0012);
    tickEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

    tickOsc.connect(tickEnv);
    tickEnv.connect(out);
    tickOsc.start(now);
    tickOsc.stop(now + 0.036);

    // High transient snap
    this.scheduleNoiseBurst(
      ctx,
      out,
      this.whiteNoiseBuffer,
      now,
      0.018,
      'bandpass',
      4200,
      2.6,
      0.45
    );

    // Headshot crystalline helmet dink
    if (isHeadshot) {
      const dink1 = ctx.createOscillator();
      dink1.type = 'sine';
      dink1.frequency.setValueAtTime(3650, now + 0.004);
      dink1.frequency.exponentialRampToValueAtTime(3280, now + 0.095);

      const dink2 = ctx.createOscillator();
      dink2.type = 'sine';
      dink2.frequency.setValueAtTime(5480, now + 0.004);
      dink2.frequency.exponentialRampToValueAtTime(4920, now + 0.075);

      const dinkEnv = ctx.createGain();
      dinkEnv.gain.setValueAtTime(0.001, now + 0.004);
      dinkEnv.gain.linearRampToValueAtTime(0.55, now + 0.007);
      dinkEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      dink1.connect(dinkEnv);
      dink2.connect(dinkEnv);
      dinkEnv.connect(out);
      dink1.start(now + 0.004);
      dink2.start(now + 0.004);
      dink1.stop(now + 0.12);
      dink2.stop(now + 0.12);
    }

    // Iconic BF kill-confirm low-mid punch + second crisp snap
    if (isKill) {
      const killOsc = ctx.createOscillator();
      killOsc.type = 'sine';
      killOsc.frequency.setValueAtTime(260, now + 0.012);
      killOsc.frequency.exponentialRampToValueAtTime(88, now + 0.095);

      const killEnv = ctx.createGain();
      killEnv.gain.setValueAtTime(0.001, now + 0.012);
      killEnv.gain.linearRampToValueAtTime(0.85, now + 0.016);
      killEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

      killOsc.connect(killEnv);
      killEnv.connect(out);
      killOsc.start(now + 0.012);
      killOsc.stop(now + 0.12);

      // Subtle second confirmation click 42ms later
      const confirmOsc = ctx.createOscillator();
      confirmOsc.type = 'triangle';
      confirmOsc.frequency.setValueAtTime(2200, now + 0.042);
      confirmOsc.frequency.exponentialRampToValueAtTime(1400, now + 0.072);

      const confirmEnv = ctx.createGain();
      confirmEnv.gain.setValueAtTime(0.001, now + 0.042);
      confirmEnv.gain.linearRampToValueAtTime(0.45, now + 0.044);
      confirmEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.076);

      confirmOsc.connect(confirmEnv);
      confirmEnv.connect(out);
      confirmOsc.start(now + 0.042);
      confirmOsc.stop(now + 0.08);
    }
  }

  /**
   * Tactical radio squelch + ascending friendly capture chime or descending enemy loss alert.
   */
  public playSectorCaptured(friendly: boolean): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) return;

    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 0.48;
    out.connect(this.sfxBus);

    // Brief radio squelch open
    this.scheduleNoiseBurst(
      ctx,
      out,
      this.whiteNoiseBuffer,
      now,
      0.045,
      'bandpass',
      2400,
      3.0,
      0.32
    );

    const notes = friendly ? [523.25, 659.25, 783.99, 1046.5] : [392.0, 349.23, 293.66];
    const spacing = friendly ? 0.085 : 0.13;

    notes.forEach((freq, idx) => {
      const t = now + 0.05 + idx * spacing;
      const osc = ctx.createOscillator();
      osc.type = friendly ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = friendly ? 3400 : 1400;

      const env = ctx.createGain();
      const dur = idx === notes.length - 1 ? 0.42 : 0.16;
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.45, t + 0.01);
      env.gain.exponentialRampToValueAtTime(0.001, t + dur);

      osc.connect(filter);
      filter.connect(env);
      env.connect(out);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }

  /**
   * Whistling incoming artillery / JDAM shell descending in pitch and rising in volume.
   */
  public playArtilleryIncoming(durationSec = 1.15): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.pinkNoiseBuffer) return;

    const now = ctx.currentTime;
    const dur = Math.min(2.5, Math.max(0.45, durationSec));

    const out = ctx.createGain();
    out.gain.value = 0.62;
    out.connect(this.sfxBus);

    // Whistling aerodynamic tone
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1750 * this.jitter(0.08), now);
    osc.frequency.exponentialRampToValueAtTime(380, now + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.exponentialRampToValueAtTime(0.55, now + dur * 0.88);
    env.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(env);
    env.connect(out);
    osc.start(now);
    osc.stop(now + dur + 0.02);

    // Air rush layer
    const airSrc = ctx.createBufferSource();
    airSrc.buffer = this.pinkNoiseBuffer;

    const airBP = ctx.createBiquadFilter();
    airBP.type = 'bandpass';
    airBP.frequency.setValueAtTime(2200, now);
    airBP.frequency.exponentialRampToValueAtTime(620, now + dur);
    airBP.Q.value = 2.4;

    const airEnv = ctx.createGain();
    airEnv.gain.setValueAtTime(0.001, now);
    airEnv.gain.exponentialRampToValueAtTime(0.48, now + dur * 0.9);
    airEnv.gain.exponentialRampToValueAtTime(0.001, now + dur);

    airSrc.connect(airBP);
    airBP.connect(airEnv);
    airEnv.connect(out);
    airSrc.start(now, Math.random() * 1.5, dur + 0.05);
  }

  /**
   * Tactical crouch-slide boot & knee-pad scrape + nylon gear rustle.
   */
  public playSlide(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.pinkNoiseBuffer || !this.whiteNoiseBuffer) return;

    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 0.55;
    out.connect(this.sfxBus);

    // Asphalt/concrete grit scrape
    const scrapeSrc = ctx.createBufferSource();
    scrapeSrc.buffer = this.pinkNoiseBuffer;

    const scrapeBP = ctx.createBiquadFilter();
    scrapeBP.type = 'bandpass';
    scrapeBP.frequency.setValueAtTime(1650 * this.jitter(0.1), now);
    scrapeBP.frequency.exponentialRampToValueAtTime(520, now + 0.42);
    scrapeBP.Q.value = 1.6;

    const scrapeEnv = ctx.createGain();
    scrapeEnv.gain.setValueAtTime(0.001, now);
    scrapeEnv.gain.linearRampToValueAtTime(0.65, now + 0.035);
    scrapeEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    scrapeSrc.connect(scrapeBP);
    scrapeBP.connect(scrapeEnv);
    scrapeEnv.connect(out);
    scrapeSrc.start(now, Math.random() * 1.5, 0.48);

    // Knee impact thump
    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(115, now);
    thump.frequency.exponentialRampToValueAtTime(42, now + 0.075);
    const thumpEnv = ctx.createGain();
    thumpEnv.gain.setValueAtTime(0.001, now);
    thumpEnv.gain.linearRampToValueAtTime(0.45, now + 0.008);
    thumpEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    thump.connect(thumpEnv);
    thumpEnv.connect(out);
    thump.start(now);
    thump.stop(now + 0.1);

    // Gear rustle
    this.scheduleNoiseBurst(
      ctx,
      out,
      this.whiteNoiseBuffer,
      now + 0.03,
      0.3,
      'bandpass',
      2100,
      2.2,
      0.18
    );
  }

  /**
   * Subtle hand slap + vest rustle + boot push-off for mantling/vaulting ledges & rubble.
   */
  public playVault(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer) return;

    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 0.5;
    out.connect(this.sfxBus);

    // Glove/hand grab impact
    this.scheduleNoiseBurst(
      ctx,
      out,
      this.pinkNoiseBuffer,
      now,
      0.06,
      'bandpass',
      680 * this.jitter(0.1),
      1.3,
      0.52
    );

    // Tactical vest / sling shift
    this.scheduleNoiseBurst(
      ctx,
      out,
      this.whiteNoiseBuffer,
      now + 0.04,
      0.19,
      'bandpass',
      1750,
      2.0,
      0.24
    );

    // Boot push-off thud
    const push = ctx.createOscillator();
    push.type = 'sine';
    push.frequency.setValueAtTime(130, now + 0.1);
    push.frequency.exponentialRampToValueAtTime(48, now + 0.18);
    const pushEnv = ctx.createGain();
    pushEnv.gain.setValueAtTime(0.001, now + 0.1);
    pushEnv.gain.linearRampToValueAtTime(0.4, now + 0.11);
    pushEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    push.connect(pushEnv);
    pushEnv.connect(out);
    push.start(now + 0.1);
    push.stop(now + 0.22);
  }

  /**
   * Subtle authentic military VHF/UHF push-to-talk squelch click & chirp before squad callouts.
   * Rate-limited so rapid callouts never spam or clip.
   */
  public playRadioChirp(friendly = true): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) return;

    const now = ctx.currentTime;
    if (now - this.lastRadioChirpTime < 0.35) return;
    this.lastRadioChirpTime = now;

    // Narrowband tactical VHF/UHF channel filter
    const radioBP = ctx.createBiquadFilter();
    radioBP.type = 'bandpass';
    radioBP.frequency.value = friendly ? 1850 : 1250;
    radioBP.Q.value = 1.6;

    const out = ctx.createGain();
    out.gain.value = friendly ? 0.28 : 0.24;
    radioBP.connect(out);
    out.connect(this.sfxBus);

    // 1. Mechanical PTT key-click transient
    this.scheduleNoiseBurst(
      ctx,
      radioBP,
      this.whiteNoiseBuffer,
      now,
      0.014,
      'bandpass',
      2900,
      3.2,
      0.55
    );

    // 2. SINCGARS / VHF roger-chirp tone
    if (friendly) {
      const tones: Array<[number, number, number]> = [
        [1520, 0.008, 0.028],
        [1980, 0.036, 0.026],
      ];
      for (const [freq, offset, dur] of tones) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq * this.jitter(0.015), now + offset);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0005, now + offset);
        env.gain.linearRampToValueAtTime(0.42, now + offset + 0.003);
        env.gain.exponentialRampToValueAtTime(0.0005, now + offset + dur);

        osc.connect(env);
        env.connect(radioBP);
        osc.start(now + offset);
        osc.stop(now + offset + dur + 0.008);
      }
    } else {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1020 * this.jitter(0.025), now + 0.008);
      osc.frequency.exponentialRampToValueAtTime(840, now + 0.055);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0005, now + 0.008);
      env.gain.linearRampToValueAtTime(0.4, now + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0005, now + 0.06);

      osc.connect(env);
      env.connect(radioBP);
      osc.start(now + 0.008);
      osc.stop(now + 0.068);
    }

    // 3. Brief trailing VHF squelch static tail
    this.scheduleNoiseBurst(
      ctx,
      radioBP,
      this.whiteNoiseBuffer,
      now + 0.048,
      0.042,
      'bandpass',
      friendly ? 2250 : 1650,
      3.4,
      0.24
    );
  }

  /**
   * Razor-sharp supersonic ballistic crack + subsonic Doppler whiz for near-miss suppressive fire.
   */
  public playBulletSnap(distance: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer) return;

    const now = ctx.currentTime;
    if (now - this.lastBulletSnapTime < 0.06) return;

    const atten = this.distanceGain(distance, 5, 28);
    if (atten <= 0.02) return;
    this.lastBulletSnapTime = now;

    const bus = this.createDistanceBus(ctx, atten * 0.95, Math.max(0, distance * 0.5));

    // 1. Supersonic N-wave shock crack (ultra-fast white noise snap)
    this.scheduleNoiseBurst(
      ctx,
      bus,
      this.whiteNoiseBuffer,
      now,
      0.024,
      'highpass',
      2400 * this.jitter(0.1),
      0.9,
      1.25
    );

    // 2. Sharp ballistic whip transient (pitch-dropping crack)
    const crackOsc = ctx.createOscillator();
    crackOsc.type = 'sawtooth';
    crackOsc.frequency.setValueAtTime(4200 * this.jitter(0.12), now);
    crackOsc.frequency.exponentialRampToValueAtTime(280, now + 0.022);

    const crackBP = ctx.createBiquadFilter();
    crackBP.type = 'bandpass';
    crackBP.frequency.value = 2600;
    crackBP.Q.value = 1.2;

    const crackEnv = ctx.createGain();
    crackEnv.gain.setValueAtTime(0.001, now);
    crackEnv.gain.linearRampToValueAtTime(0.85, now + 0.0012);
    crackEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.028);

    crackOsc.connect(crackBP);
    crackBP.connect(crackEnv);
    crackEnv.connect(bus);
    crackOsc.start(now);
    crackOsc.stop(now + 0.032);

    // 3. Subsonic air-displacement Doppler whiz (trailing 10ms after the crack)
    const whizStart = now + 0.008;
    const whizDur = 0.12 + Math.random() * 0.05;

    const whizSrc = ctx.createBufferSource();
    whizSrc.buffer = this.pinkNoiseBuffer;

    const whizBP = ctx.createBiquadFilter();
    whizBP.type = 'bandpass';
    whizBP.frequency.setValueAtTime(1950 * this.jitter(0.14), whizStart);
    whizBP.frequency.exponentialRampToValueAtTime(420, whizStart + whizDur);
    whizBP.Q.value = 3.2;

    const whizEnv = ctx.createGain();
    whizEnv.gain.setValueAtTime(0.001, whizStart);
    whizEnv.gain.linearRampToValueAtTime(0.52, whizStart + 0.015);
    whizEnv.gain.exponentialRampToValueAtTime(0.001, whizStart + whizDur);

    whizSrc.connect(whizBP);
    whizBP.connect(whizEnv);
    whizEnv.connect(bus);
    whizSrc.start(whizStart, Math.random() * 1.5, whizDur + 0.03);
  }

  /**
   * Pressurized M18 tactical smoke canister ignition pop + sustained muffled gas hiss.
   */
  public playSmokeHiss(distance: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer || !this.pinkNoiseBuffer) return;

    const atten = this.distanceGain(distance, 12, 75);
    if (atten <= 0.01) return;

    const now = ctx.currentTime;
    const bus = this.createDistanceBus(ctx, atten * 0.85, distance);

    // 1. Fuze / primer ignition pop
    const popOsc = ctx.createOscillator();
    popOsc.type = 'triangle';
    popOsc.frequency.setValueAtTime(240 * this.jitter(0.08), now);
    popOsc.frequency.exponentialRampToValueAtTime(68, now + 0.055);

    const popEnv = ctx.createGain();
    popEnv.gain.setValueAtTime(0.001, now);
    popEnv.gain.linearRampToValueAtTime(0.75, now + 0.003);
    popEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.068);

    popOsc.connect(popEnv);
    popEnv.connect(bus);
    popOsc.start(now);
    popOsc.stop(now + 0.075);

    // Metallic vent cap pop
    this.scheduleNoiseBurst(
      ctx,
      bus,
      this.whiteNoiseBuffer,
      now,
      0.032,
      'bandpass',
      3100 * this.jitter(0.1),
      2.4,
      0.55
    );

    // 2. Sustained pressurized gas nozzle hiss (~2.5s)
    const hissDur = 2.55;
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = this.whiteNoiseBuffer;
    hissSrc.loop = true;

    const hissBP = ctx.createBiquadFilter();
    hissBP.type = 'bandpass';
    hissBP.frequency.setValueAtTime(4400 * this.jitter(0.08), now + 0.02);
    hissBP.frequency.exponentialRampToValueAtTime(2150, now + hissDur);
    hissBP.Q.value = 1.3;

    const hissEnv = ctx.createGain();
    hissEnv.gain.setValueAtTime(0.001, now + 0.015);
    hissEnv.gain.linearRampToValueAtTime(0.46, now + 0.07);
    hissEnv.gain.setValueAtTime(0.38, now + 1.15);
    hissEnv.gain.exponentialRampToValueAtTime(0.001, now + hissDur);

    hissSrc.connect(hissBP);
    hissBP.connect(hissEnv);
    hissEnv.connect(bus);
    hissSrc.start(now + 0.015, Math.random() * 0.8, hissDur + 0.05);

    // 3. Muffled canister body vent resonance
    const bodySrc = ctx.createBufferSource();
    bodySrc.buffer = this.pinkNoiseBuffer;
    bodySrc.loop = true;

    const bodyBP = ctx.createBiquadFilter();
    bodyBP.type = 'bandpass';
    bodyBP.frequency.setValueAtTime(980, now + 0.02);
    bodyBP.frequency.exponentialRampToValueAtTime(520, now + hissDur);
    bodyBP.Q.value = 2.0;

    const bodyEnv = ctx.createGain();
    bodyEnv.gain.setValueAtTime(0.001, now + 0.02);
    bodyEnv.gain.linearRampToValueAtTime(0.32, now + 0.09);
    bodyEnv.gain.exponentialRampToValueAtTime(0.001, now + hissDur);

    bodySrc.connect(bodyBP);
    bodyBP.connect(bodyEnv);
    bodyEnv.connect(bus);
    bodySrc.start(now + 0.02, Math.random() * 1.2, hissDur + 0.05);
  }

  /**
   * Crisp metallic grenade clink & micro-rattle bouncing on NYC asphalt or concrete.
   */
  public playGrenadeBounce(distance: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.pinkNoiseBuffer) return;

    const atten = this.distanceGain(distance, 10, 55);
    if (atten <= 0.01) return;

    const now = ctx.currentTime;
    const bus = this.createDistanceBus(ctx, atten * 0.78, distance);

    // 1. Concrete/asphalt impact tap
    this.scheduleNoiseBurst(
      ctx,
      bus,
      this.pinkNoiseBuffer,
      now,
      0.026,
      'bandpass',
      1350 * this.jitter(0.12),
      1.6,
      0.55
    );

    // 2. Hollow cast-metal grenade shell partials
    const partials: Array<[number, number, number]> = [
      [2180, 0.34, 0.075],
      [3740, 0.24, 0.058],
      [5380, 0.14, 0.042],
    ];
    for (const [baseFreq, peak, dur] of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const f = baseFreq * this.jitter(0.06);
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.94, now + dur);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0005, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.0015);
      env.gain.exponentialRampToValueAtTime(0.0005, now + dur);

      osc.connect(env);
      env.connect(bus);
      osc.start(now);
      osc.stop(now + dur + 0.01);
    }

    // 3. Subtle secondary spoon/ring micro-rattle
    const rattleTime = now + 0.02 + Math.random() * 0.012;
    const rattleOsc = ctx.createOscillator();
    rattleOsc.type = 'triangle';
    rattleOsc.frequency.setValueAtTime(4100 * this.jitter(0.08), rattleTime);
    rattleOsc.frequency.exponentialRampToValueAtTime(3400, rattleTime + 0.032);

    const rattleEnv = ctx.createGain();
    rattleEnv.gain.setValueAtTime(0.0005, rattleTime);
    rattleEnv.gain.linearRampToValueAtTime(0.11, rattleTime + 0.0015);
    rattleEnv.gain.exponentialRampToValueAtTime(0.0005, rattleTime + 0.036);

    rattleOsc.connect(rattleEnv);
    rattleEnv.connect(bus);
    rattleOsc.start(rattleTime);
    rattleOsc.stop(rattleTime + 0.04);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ambienceEnabled = false;
    this.stopDistantBoomScheduler();

    try {
      this.windSource?.stop();
      this.windLfo?.stop();
    } catch {
      // Ignore already-stopped nodes
    }
    this.windSource = null;
    this.windLfo = null;
    this.windLfoGain = null;
    this.windFilter = null;
    this.windGain = null;

    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.initialized = false;
  }

  // --------------------------------------------------------------------------
  // Internal synthesis helpers
  // --------------------------------------------------------------------------

  private ensurePlayable(): AudioContext | null {
    if (this.disposed) return null;
    if (!this.ctx) {
      this.init();
    }
    if (!this.ctx || !this.initialized || this.ctx.state === 'closed') {
      return null;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private distanceGain(distance: number, refDist: number, maxDist: number): number {
    const d = Math.max(0, Number.isFinite(distance) ? distance : 0);
    if (d >= maxDist) return 0;
    return 1 / (1 + Math.pow(d / Math.max(1, refDist), 1.45));
  }

  private createDistanceBus(
    ctx: AudioContext,
    gainVal: number,
    distance: number
  ): GainNode {
    const gain = ctx.createGain();
    gain.gain.value = Math.min(1.5, Math.max(0, gainVal));

    // Air absorption: distant urban sounds lose high frequencies naturally
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    const d = Math.max(0, distance);
    lp.frequency.value = Math.max(650, 16000 * Math.exp(-d / 55));
    lp.Q.value = 0.7;

    gain.connect(lp);
    if (this.sfxBus) {
      lp.connect(this.sfxBus);
    }
    return gain;
  }

  private playStructuralGroanLayer(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    duration: number
  ): void {
    // Low FM-modulated steel/concrete stress groan
    const carrier = ctx.createOscillator();
    carrier.type = 'sawtooth';
    carrier.frequency.setValueAtTime(78 * this.jitter(0.08), startTime);
    carrier.frequency.exponentialRampToValueAtTime(36, startTime + duration);

    const mod = ctx.createOscillator();
    mod.type = 'sine';
    mod.frequency.setValueAtTime(14, startTime);
    mod.frequency.linearRampToValueAtTime(6, startTime + duration);

    const modGain = ctx.createGain();
    modGain.gain.value = 26;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(210, startTime);
    bp.frequency.exponentialRampToValueAtTime(95, startTime + duration);
    bp.Q.value = 2.6;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, startTime);
    env.gain.linearRampToValueAtTime(0.85, startTime + duration * 0.25);
    env.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(bp);
    bp.connect(env);
    env.connect(dest);

    mod.start(startTime);
    carrier.start(startTime);
    mod.stop(startTime + duration + 0.05);
    carrier.stop(startTime + duration + 0.05);

    // Two sharp steel girder snaps during the groan
    for (let i = 0; i < 2; i++) {
      const snapTime = startTime + 0.12 + i * 0.34;
      const snapOsc = ctx.createOscillator();
      snapOsc.type = 'triangle';
      snapOsc.frequency.setValueAtTime(1180 - i * 260, snapTime);
      snapOsc.frequency.exponentialRampToValueAtTime(180, snapTime + 0.14);

      const snapEnv = ctx.createGain();
      snapEnv.gain.setValueAtTime(0.001, snapTime);
      snapEnv.gain.linearRampToValueAtTime(0.55, snapTime + 0.004);
      snapEnv.gain.exponentialRampToValueAtTime(0.001, snapTime + 0.16);

      snapOsc.connect(snapEnv);
      snapEnv.connect(dest);
      snapOsc.start(snapTime);
      snapOsc.stop(snapTime + 0.18);
    }
  }

  private startAmbienceNodes(ctx: AudioContext): void {
    if (!this.ambienceBus || !this.pinkNoiseBuffer) return;

    if (!this.windSource) {
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = this.pinkNoiseBuffer;
      windSrc.loop = true;

      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 260;
      windFilter.Q.value = 2.4;

      const windLfo = ctx.createOscillator();
      windLfo.type = 'sine';
      windLfo.frequency.value = 0.11;

      const windLfoGain = ctx.createGain();
      windLfoGain.gain.value = 110;

      const windGain = ctx.createGain();
      windGain.gain.value = 0.075;

      windLfo.connect(windLfoGain);
      windLfoGain.connect(windFilter.frequency);
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(this.ambienceBus);

      windSrc.start();
      windLfo.start();

      this.windSource = windSrc;
      this.windFilter = windFilter;
      this.windLfo = windLfo;
      this.windLfoGain = windLfoGain;
      this.windGain = windGain;
    }

    this.scheduleNextDistantBoom();
  }

  private scheduleNextDistantBoom(): void {
    this.stopDistantBoomScheduler();
    if (!this.ambienceEnabled || this.disposed) return;

    const delayMs = 4500 + Math.random() * 6500;
    this.distantBoomTimer = window.setTimeout(() => {
      if (!this.ambienceEnabled || this.disposed) return;
      this.playDistantUrbanWarfareAccent();
      this.scheduleNextDistantBoom();
    }, delayMs);
  }

  private stopDistantBoomScheduler(): void {
    if (this.distantBoomTimer !== null) {
      window.clearTimeout(this.distantBoomTimer);
      this.distantBoomTimer = null;
    }
  }

  private playDistantUrbanWarfareAccent(): void {
    if (!this.ctx || !this.ambienceBus || !this.brownNoiseBuffer || !this.pinkNoiseBuffer) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const isBoom = Math.random() < 0.65;

    if (isBoom) {
      // Distant muffled artillery boom across Manhattan
      this.scheduleNoiseBurst(
        this.ctx,
        this.ambienceBus,
        this.brownNoiseBuffer,
        now,
        1.15,
        'lowpass',
        165 + Math.random() * 90,
        0.7,
        0.16 + Math.random() * 0.1
      );
    } else {
      // Faint distant automatic burst (3-5 muffled pops)
      const shots = 3 + Math.floor(Math.random() * 3);
      for (let i = 0; i < shots; i++) {
        this.scheduleNoiseBurst(
          this.ctx,
          this.ambienceBus,
          this.pinkNoiseBuffer,
          now + i * 0.095,
          0.055,
          'bandpass',
          620 + Math.random() * 240,
          1.4,
          0.055
        );
      }
    }
  }

  private scheduleNoiseBurst(
    ctx: AudioContext,
    dest: AudioNode,
    buffer: AudioBuffer,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    freq: number,
    q: number,
    peakGain: number
  ): void {
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = freq;
    filter.Q.value = q;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0005, startTime);
    env.gain.linearRampToValueAtTime(Math.max(0.001, peakGain), startTime + Math.min(0.008, duration * 0.18));
    env.gain.exponentialRampToValueAtTime(0.0005, startTime + duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(dest);

    const maxOffset = Math.max(0, buffer.duration - duration - 0.05);
    src.start(startTime, Math.random() * maxOffset, duration + 0.03);
  }

  private jitter(amount: number): number {
    return 1 + (Math.random() * 2 - 1) * amount;
  }

  private createWhiteNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private createBrownNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.02 * white) / 1.02;
      data[i] = lastOut * 3.5;
    }
    return buffer;
  }
}
