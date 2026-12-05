import type { BodycamSettings, MovementState } from '../types/bodycam';

type ReloadStage = 'start' | 'mag_out' | 'mag_in' | 'slide';
type WeaponType = 'pistol' | 'carbine';

interface AudioWindow extends Window {
  webkitAudioContext?: typeof AudioContext;
}

/**
 * Procedural Web Audio API sound engine modeled after a chest-mounted
 * MEMS bodycam microphone (Axon-style narrow band-pass, aggressive
 * compression/ducking, soft-clipping overdrive, and concrete CQB acoustics).
 */
export class BodycamAudio {
  private ctx: AudioContext | null = null;
  private initialized = false;
  private disposed = false;

  // Mixing & signal chain nodes
  private sfxBus: GainNode | null = null;
  private reverbSendBus: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private reverbReturnGain: GainNode | null = null;
  private ambientBus: GainNode | null = null;
  private ambientDuckGain: GainNode | null = null;
  private micInputBus: GainNode | null = null;
  private ambientLP: BiquadFilterNode | null = null;
  private pumpGain: GainNode | null = null;

  // Bodycam MEMS microphone EQ & dynamics chain
  private hpFilter: BiquadFilterNode | null = null;
  private presencePeak: BiquadFilterNode | null = null;
  private lpFilter: BiquadFilterNode | null = null;
  private preClipGain: GainNode | null = null;
  private clipper: WaveShaperNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private makeupGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;

  // Continuous ambience & body movement nodes
  private roomToneSource: AudioBufferSourceNode | null = null;
  private roomToneGain: GainNode | null = null;
  private buzzOsc1: OscillatorNode | null = null;
  private buzzOsc2: OscillatorNode | null = null;
  private buzzGain: GainNode | null = null;
  private rustleSource: AudioBufferSourceNode | null = null;
  private rustleFilter: BiquadFilterNode | null = null;
  private rustleGain: GainNode | null = null;
  private breathSource: AudioBufferSourceNode | null = null;
  private breathFilter: BiquadFilterNode | null = null;
  private breathGain: GainNode | null = null;

  // Reusable procedural buffers & curves
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private clipCurve: Float32Array<ArrayBuffer> | null = null;
  private linearCurve: Float32Array<ArrayBuffer> | null = null;
  private meterBuffer: Float32Array<ArrayBuffer> | null = null;

  // Runtime state
  private currentMicClipping = true;
  private currentMasterVolume = 0.8;
  private smoothedAudioLevel = 0;
  private exertion = 0;
  private breathCycle = 0;
  private rustleSmoothed = 0;
  private playerHealth = 1;
  private healthLpFreq = 12000;
  private heartTimer = 0;
  private heartPhase: 0 | 1 = 0;

  constructor() {
    this.clipCurve = this.createSoftClipCurve(2.6, 1024);
    this.linearCurve = this.createLinearCurve(256);
  }

  /**
   * Safe to call on the first user gesture (and idempotent on subsequent calls).
   * Creates or resumes the AudioContext, builds the bodycam MEMS signal chain,
   * and starts the continuous ambient and body-movement beds.
   */
  public init(): void {
    if (this.disposed) {
      return;
    }

    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
    if (!AudioCtx) {
      return;
    }

    try {
      this.ctx = new AudioCtx();
    } catch {
      this.ctx = null;
      return;
    }

    const ctx = this.ctx;

    // Generate reusable procedural audio buffers
    this.whiteNoiseBuffer = this.createWhiteNoiseBuffer(ctx, 2.0);
    this.pinkNoiseBuffer = this.createPinkNoiseBuffer(ctx, 4.0);
    const reverbImpulse = this.createConcreteImpulseResponse(ctx, 0.9);

    // Core buses
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 1.0;

    this.reverbSendBus = ctx.createGain();
    this.reverbSendBus.gain.value = 1.0;

    this.convolver = ctx.createConvolver();
    this.convolver.normalize = true;
    this.convolver.buffer = reverbImpulse;

    this.reverbReturnGain = ctx.createGain();
    this.reverbReturnGain.gain.value = 0.42;

    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = 1.0;

    this.ambientDuckGain = ctx.createGain();
    this.ambientDuckGain.gain.value = 1.0;

    this.micInputBus = ctx.createGain();
    this.micInputBus.gain.value = 1.0;

    this.ambientLP = ctx.createBiquadFilter();
    this.ambientLP.type = 'lowpass';
    this.ambientLP.frequency.value = 12000;
    this.ambientLP.Q.value = 0.6;

    // Gunshot "pump": dips the whole mic signal briefly (AGC ducking)
    this.pumpGain = ctx.createGain();
    this.pumpGain.gain.value = 1.0;

    // Bodycam MEMS capsule EQ: narrow band-pass feel
    // High-pass ~160Hz, upper-mid presence peak ~2.8kHz, low-pass ~8.5kHz
    this.hpFilter = ctx.createBiquadFilter();
    this.hpFilter.type = 'highpass';
    this.hpFilter.frequency.value = 160;
    this.hpFilter.Q.value = 0.85;

    this.presencePeak = ctx.createBiquadFilter();
    this.presencePeak.type = 'peaking';
    this.presencePeak.frequency.value = 2800;
    this.presencePeak.Q.value = 1.35;
    this.presencePeak.gain.value = 4.5;

    this.lpFilter = ctx.createBiquadFilter();
    this.lpFilter.type = 'lowpass';
    this.lpFilter.frequency.value = 8500;
    this.lpFilter.Q.value = 0.75;

    // Soft-clipper + aggressive compressor/limiter
    this.preClipGain = ctx.createGain();
    this.preClipGain.gain.value = 1.35;

    this.clipper = ctx.createWaveShaper();
    this.clipper.oversample = '2x';
    this.clipper.curve = this.clipCurve;

    this.compressor = ctx.createDynamicsCompressor();
    this.makeupGain = ctx.createGain();

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.currentMasterVolume;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.35;
    this.meterBuffer = new Float32Array(this.analyser.fftSize);

    // Wire signal graph
    this.sfxBus.connect(this.micInputBus);

    this.reverbSendBus.connect(this.convolver);
    this.convolver.connect(this.reverbReturnGain);
    this.reverbReturnGain.connect(this.micInputBus);

    this.ambientBus.connect(this.ambientLP);
    this.ambientLP.connect(this.ambientDuckGain);
    this.ambientDuckGain.connect(this.micInputBus);

    this.micInputBus.connect(this.hpFilter);
    this.hpFilter.connect(this.presencePeak);
    this.presencePeak.connect(this.lpFilter);
    this.lpFilter.connect(this.pumpGain);
    this.pumpGain.connect(this.preClipGain);
    this.preClipGain.connect(this.clipper);
    this.clipper.connect(this.compressor);
    this.compressor.connect(this.makeupGain);
    this.makeupGain.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    // Apply cached clipping/compression settings
    this.applyMicClippingMode(this.currentMicClipping, true);

    // Start continuous ambient & movement beds
    this.startContinuousBeds(ctx);

    this.initialized = true;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  /**
   * Per-frame update driving master volume, mic clipping mode, ambient preset,
   * cloth/gear rustle from torso turn velocity, and sprint breathing exertion.
   */
  public update(
    dt: number,
    movement: MovementState,
    settings: BodycamSettings
  ): void {
    if (this.disposed) {
      return;
    }

    const clampedDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0;
    const targetVolume = Math.min(Math.max(settings.masterVolume, 0), 1);

    this.currentMasterVolume = targetVolume;

    if (!this.ctx || !this.initialized) {
      this.currentMicClipping = settings.micClipping;
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // Update master volume smoothly
    if (this.masterGain) {
      this.masterGain.gain.setTargetAtTime(targetVolume, now, 0.03);
    }

    // Update mic clipping / compression character when toggled
    if (settings.micClipping !== this.currentMicClipping) {
      this.currentMicClipping = settings.micClipping;
      this.applyMicClippingMode(settings.micClipping, false);
    }

    // Subtle lighting-preset ambient adjustment (slightly more audible buzz at night)
    if (this.buzzGain) {
      const buzzTarget =
        settings.lightingPreset === 'night_raid'
          ? 0.011
          : settings.lightingPreset === 'harsh_sun'
            ? 0.005
            : 0.008;
      this.buzzGain.gain.setTargetAtTime(buzzTarget, now, 0.25);
    }

    // 1. Tactical gear / cloth rustle driven by turnVelocityX (+ subtle turnY/movement)
    const turnSpeedX = Math.abs(movement.turnVelocityX);
    const turnSpeedY = Math.abs(movement.turnVelocityY);
    const rawRustle =
      Math.min(1, turnSpeedX / 6.5) * 0.85 +
      Math.min(1, turnSpeedY / 8.0) * 0.18 +
      (movement.isMoving ? Math.min(1, movement.speed / 6.5) * 0.14 : 0);

    // Quick attack, natural decay for nylon vest / mic rub
    const rustleRate = rawRustle > this.rustleSmoothed ? 14.0 : 6.5;
    this.rustleSmoothed +=
      (Math.min(1, rawRustle) - this.rustleSmoothed) *
      Math.min(1, clampedDt * rustleRate);

    if (this.rustleGain && this.rustleFilter) {
      // Only audible above a tiny deadzone so standing still is clean
      const effectiveRustle = Math.max(0, this.rustleSmoothed - 0.04);
      const gainTarget = Math.min(0.11, effectiveRustle * 0.115);
      const freqTarget = 1150 + effectiveRustle * 1350;
      this.rustleGain.gain.setTargetAtTime(gainTarget, now, 0.025);
      this.rustleFilter.frequency.setTargetAtTime(freqTarget, now, 0.035);
    }

    // 2. Heavy breathing exertion loop (builds during sprint, tapers off after)
    if (movement.isSprinting && movement.isMoving) {
      this.exertion = Math.min(1, this.exertion + clampedDt * 0.42);
    } else {
      this.exertion = Math.max(0, this.exertion - clampedDt * 0.16);
    }

    if (this.breathGain && this.breathFilter) {
      if (this.exertion > 0.05) {
        // Breathing rate accelerates with exertion (0.35 Hz -> 0.78 Hz)
        const breathHz = 0.35 + this.exertion * 0.43;
        this.breathCycle += clampedDt * breathHz * Math.PI * 2;
        if (this.breathCycle > Math.PI * 200) {
          this.breathCycle -= Math.PI * 200;
        }

        const wave = Math.sin(this.breathCycle);
        // Split into distinct inhale (positive) and heavier exhale (negative) puffs
        const isInhale = wave >= 0;
        const shaped = Math.pow(Math.abs(wave), isInhale ? 1.8 : 1.35);
        const intensity = this.exertion * this.exertion;
        const breathLevel =
          shaped * intensity * (isInhale ? 0.042 : 0.068);
        const breathFreq = isInhale
          ? 1050 + this.exertion * 220
          : 680 + this.exertion * 160;

        this.breathGain.gain.setTargetAtTime(breathLevel, now, 0.03);
        this.breathFilter.frequency.setTargetAtTime(breathFreq, now, 0.04);
      } else {
        this.breathGain.gain.setTargetAtTime(0, now, 0.08);
      }
    }

    this.updateHeartbeat(ctx, clampedDt);
  }

  /**
   * Layered bodycam gunshot synthesis:
   * supersonic crack + pitch-swept chest thump + resonant mid-body blast +
   * mechanical action clack + concrete warehouse reverb tail + ambient ducking.
   */
  public playGunshot(weaponType: WeaponType): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const isCarbine = weaponType === 'carbine';
    const jitter = 0.94 + Math.random() * 0.12;

    // Duck ambient bed so the mic visibly/audibly pumps for ~300ms after the blast
    this.duckAmbience(ctx, now, isCarbine ? 0.36 : 0.28);

    // Master shot bus so all layers drive into the mic clipper cohesively
    const shotOut = ctx.createGain();
    shotOut.gain.value = isCarbine ? 1.35 : 1.05;
    shotOut.connect(this.sfxBus);

    // --- Layer 1: Ultra-short supersonic / muzzle crack ---
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = this.whiteNoiseBuffer;
    crackSrc.playbackRate.value = jitter;

    const crackHP = ctx.createBiquadFilter();
    crackHP.type = 'highpass';
    crackHP.frequency.value = (isCarbine ? 1850 : 1450) * jitter;

    const crackPeak = ctx.createBiquadFilter();
    crackPeak.type = 'peaking';
    crackPeak.frequency.value = (isCarbine ? 4100 : 3300) * jitter;
    crackPeak.Q.value = 1.6;
    crackPeak.gain.value = isCarbine ? 9 : 6.5;

    const crackEnv = ctx.createGain();
    const crackDur = isCarbine ? 0.042 : 0.03;
    crackEnv.gain.setValueAtTime(0.001, now);
    crackEnv.gain.linearRampToValueAtTime(isCarbine ? 1.85 : 1.45, now + 0.0012);
    crackEnv.gain.exponentialRampToValueAtTime(0.001, now + crackDur);

    crackSrc.connect(crackHP);
    crackHP.connect(crackPeak);
    crackPeak.connect(crackEnv);
    crackEnv.connect(shotOut);

    crackSrc.start(now, Math.random() * 1.2, crackDur + 0.01);

    // --- Layer 2: Pitch-swept chest thump / muzzle punch oscillator ---
    const punchOsc = ctx.createOscillator();
    punchOsc.type = isCarbine ? 'triangle' : 'sine';
    const startFreq = (isCarbine ? 205 : 230) * jitter;
    const endFreq = (isCarbine ? 38 : 50) * jitter;
    const punchDur = isCarbine ? 0.115 : 0.082;

    punchOsc.frequency.setValueAtTime(startFreq, now);
    punchOsc.frequency.exponentialRampToValueAtTime(
      endFreq,
      now + punchDur * 0.75
    );

    const punchEnv = ctx.createGain();
    punchEnv.gain.setValueAtTime(0.001, now);
    punchEnv.gain.linearRampToValueAtTime(isCarbine ? 1.45 : 1.05, now + 0.002);
    punchEnv.gain.exponentialRampToValueAtTime(0.001, now + punchDur);

    punchOsc.connect(punchEnv);
    punchEnv.connect(shotOut);

    punchOsc.start(now);
    punchOsc.stop(now + punchDur + 0.01);

    // --- Layer 3: Resonant mid-body blast ---
    const bodySrc = ctx.createBufferSource();
    bodySrc.buffer = this.whiteNoiseBuffer;
    bodySrc.playbackRate.value = 0.85 + Math.random() * 0.25;

    const bodyBP = ctx.createBiquadFilter();
    bodyBP.type = 'bandpass';
    bodyBP.frequency.setValueAtTime((isCarbine ? 760 : 1080) * jitter, now);
    bodyBP.frequency.exponentialRampToValueAtTime(
      (isCarbine ? 240 : 380) * jitter,
      now + (isCarbine ? 0.13 : 0.09)
    );
    bodyBP.Q.value = 0.85;

    const bodyEnv = ctx.createGain();
    const bodyDur = isCarbine ? 0.145 : 0.105;
    bodyEnv.gain.setValueAtTime(0.001, now);
    bodyEnv.gain.linearRampToValueAtTime(isCarbine ? 1.75 : 1.4, now + 0.0025);
    bodyEnv.gain.exponentialRampToValueAtTime(0.001, now + bodyDur);

    bodySrc.connect(bodyBP);
    bodyBP.connect(bodyEnv);
    bodyEnv.connect(shotOut);

    bodySrc.start(now, Math.random() * 1.2, bodyDur + 0.015);

    // --- Layer 4: Subtle mechanical bolt / slide clack ---
    const actionTime = now + (isCarbine ? 0.014 : 0.018);
    const actionOsc = ctx.createOscillator();
    actionOsc.type = 'triangle';
    actionOsc.frequency.setValueAtTime((isCarbine ? 2450 : 3100) * jitter, actionTime);
    actionOsc.frequency.exponentialRampToValueAtTime(900, actionTime + 0.022);

    const actionEnv = ctx.createGain();
    actionEnv.gain.setValueAtTime(0.001, actionTime);
    actionEnv.gain.linearRampToValueAtTime(0.22, actionTime + 0.002);
    actionEnv.gain.exponentialRampToValueAtTime(0.001, actionTime + 0.026);

    actionOsc.connect(actionEnv);
    actionEnv.connect(shotOut);

    actionOsc.start(actionTime);
    actionOsc.stop(actionTime + 0.03);

    // --- Layer 5: Concrete room reverb send ---
    const sendGain = ctx.createGain();
    sendGain.gain.value = isCarbine ? 1.05 : 0.82;
    bodyEnv.connect(sendGain);
    crackEnv.connect(sendGain);
    sendGain.connect(this.reverbSendBus);

    // --- Layer 6: Bigger low thump (sub boom) ---
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime((isCarbine ? 95 : 120) * jitter, now);
    subOsc.frequency.exponentialRampToValueAtTime(isCarbine ? 28 : 38, now + 0.16);
    const subEnv = ctx.createGain();
    const subDur = isCarbine ? 0.24 : 0.17;
    subEnv.gain.setValueAtTime(0.001, now);
    subEnv.gain.linearRampToValueAtTime(isCarbine ? 1.9 : 1.2, now + 0.004);
    subEnv.gain.exponentialRampToValueAtTime(0.001, now + subDur);
    subOsc.connect(subEnv);
    subEnv.connect(shotOut);
    subOsc.start(now);
    subOsc.stop(now + subDur + 0.02);

    // --- Layer 7: Carbine rifle-blast roar (long) / pistol sharp snap ---
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = this.whiteNoiseBuffer;
    const roarBP = ctx.createBiquadFilter();
    roarBP.type = isCarbine ? 'lowpass' : 'bandpass';
    roarBP.frequency.value = isCarbine ? 1400 : 2200;
    roarBP.Q.value = isCarbine ? 0.9 : 1.8;
    const roarEnv = ctx.createGain();
    const roarDur = isCarbine ? 0.26 : 0.07;
    roarEnv.gain.setValueAtTime(0.001, now);
    roarEnv.gain.linearRampToValueAtTime(isCarbine ? 0.9 : 0.8, now + 0.003);
    roarEnv.gain.exponentialRampToValueAtTime(0.001, now + roarDur);
    roarSrc.connect(roarBP);
    roarBP.connect(roarEnv);
    roarEnv.connect(shotOut);
    roarSrc.start(now, Math.random() * 1.2, roarDur + 0.02);
    roarEnv.connect(this.reverbSendBus);

    // --- Layer 8: Concrete room slap (discrete early echo off the wall) ---
    const slapDelay = ctx.createDelay(0.2);
    slapDelay.delayTime.value = isCarbine ? 0.047 : 0.039;
    const slapLP = ctx.createBiquadFilter();
    slapLP.type = 'lowpass';
    slapLP.frequency.value = 3600;
    const slapGain = ctx.createGain();
    slapGain.gain.value = isCarbine ? 0.55 : 0.42;
    crackEnv.connect(slapDelay);
    bodyEnv.connect(slapDelay);
    subEnv.connect(slapDelay);
    slapDelay.connect(slapLP);
    slapLP.connect(slapGain);
    slapGain.connect(this.sfxBus);
    slapGain.connect(this.reverbSendBus);

    // --- Mic compressor pump: whole mic level dips then swells back ---
    if (this.pumpGain) {
      const pg = this.pumpGain.gain;
      pg.cancelScheduledValues(now);
      pg.setValueAtTime(Math.max(0.2, pg.value), now);
      pg.linearRampToValueAtTime(isCarbine ? 0.5 : 0.62, now + 0.012);
      pg.setValueAtTime(isCarbine ? 0.5 : 0.62, now + 0.06);
      pg.exponentialRampToValueAtTime(1.0, now + (isCarbine ? 0.42 : 0.32));
    }
  }

  /**
   * Concrete boot heel-strike + gritty gravel/debris crunch with per-step
   * pitch and filter randomization.
   */
  public playFootstep(isSprinting: boolean, isCrouching: boolean): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const randPitch = 0.84 + Math.random() * 0.32;
    const randFilter = 0.8 + Math.random() * 0.4;

    const intensity = isSprinting ? 0.95 : isCrouching ? 0.24 : 0.56;
    const attack = isCrouching ? 0.012 : isSprinting ? 0.0025 : 0.005;

    const stepOut = ctx.createGain();
    stepOut.gain.value = intensity;
    stepOut.connect(this.sfxBus);

    // --- Layer 1: Concrete boot heel-strike thud ---
    const heelOsc = ctx.createOscillator();
    heelOsc.type = 'sine';
    heelOsc.frequency.setValueAtTime(118 * randPitch, now);
    heelOsc.frequency.exponentialRampToValueAtTime(46 * randPitch, now + 0.042);

    const heelEnv = ctx.createGain();
    heelEnv.gain.setValueAtTime(0.001, now);
    heelEnv.gain.linearRampToValueAtTime(0.45, now + attack);
    heelEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    heelOsc.connect(heelEnv);
    heelEnv.connect(stepOut);
    heelOsc.start(now);
    heelOsc.stop(now + 0.06);

    // Low-mid concrete slap
    const slapSrc = ctx.createBufferSource();
    slapSrc.buffer = this.whiteNoiseBuffer;

    const slapLP = ctx.createBiquadFilter();
    slapLP.type = 'bandpass';
    slapLP.frequency.value = 340 * randFilter;
    slapLP.Q.value = 1.1;

    const slapEnv = ctx.createGain();
    slapEnv.gain.setValueAtTime(0.001, now);
    slapEnv.gain.linearRampToValueAtTime(0.42, now + attack);
    slapEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.052);

    slapSrc.connect(slapLP);
    slapLP.connect(slapEnv);
    slapEnv.connect(stepOut);
    slapSrc.start(now, Math.random() * 1.4, 0.06);

    // --- Layer 2: Gritty gravel / concrete debris crunch ---
    const gritSrc = ctx.createBufferSource();
    gritSrc.buffer = this.whiteNoiseBuffer;
    gritSrc.playbackRate.value = 0.85 + Math.random() * 0.3;

    const gritBP = ctx.createBiquadFilter();
    gritBP.type = 'bandpass';
    gritBP.frequency.value = (isSprinting ? 2350 : 1850) * randFilter;
    gritBP.Q.value = 1.7;

    const gritEnv = ctx.createGain();
    const gritDur = isSprinting ? 0.085 : 0.068;
    gritEnv.gain.setValueAtTime(0.001, now);
    gritEnv.gain.linearRampToValueAtTime(0.28, now + attack + 0.004);
    gritEnv.gain.exponentialRampToValueAtTime(0.06, now + 0.024);
    gritEnv.gain.linearRampToValueAtTime(0.18, now + 0.036);
    gritEnv.gain.exponentialRampToValueAtTime(0.001, now + gritDur);

    gritSrc.connect(gritBP);
    gritBP.connect(gritEnv);
    gritEnv.connect(stepOut);
    gritSrc.start(now, Math.random() * 1.4, gritDur + 0.01);

    // Subtle concrete warehouse reverb send
    const sendGain = ctx.createGain();
    sendGain.gain.value = isSprinting ? 0.2 : isCrouching ? 0.04 : 0.11;
    stepOut.connect(sendGain);
    sendGain.connect(this.reverbSendBus);
  }

  /**
   * Bullet impact synthesis:
   * - Steel target: bright inharmonic metallic PING/CLANG (~920, 1480, 2310, 3100Hz)
   *   with FM strike shimmer and 0.45s ring.
   * - Concrete/wall: crisp stony thwack + falling debris rattle.
   */
  public playImpact(isSteelTarget: boolean, distance: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const safeDist = Math.max(0, Number.isFinite(distance) ? distance : 0);
    const attenuation = Math.max(0.08, Math.min(1.0, 1 / (1 + safeDist * 0.085)));
    // Speed-of-sound propagation delay (capped so long shots still feel responsive)
    const arrivalTime = ctx.currentTime + Math.min(0.18, safeDist / 343);

    const impactOut = ctx.createGain();
    impactOut.gain.value = attenuation;
    impactOut.connect(this.sfxBus);

    if (isSteelTarget) {
      // --- Steel AR500 Target PING/CLANG ---
      const pitchJitter = 0.97 + Math.random() * 0.06;

      // Crisp metallic bullet-splatter transient
      const strikeSrc = ctx.createBufferSource();
      strikeSrc.buffer = this.whiteNoiseBuffer;

      const strikeHP = ctx.createBiquadFilter();
      strikeHP.type = 'highpass';
      strikeHP.frequency.value = 2400;

      const strikeEnv = ctx.createGain();
      strikeEnv.gain.setValueAtTime(0.001, arrivalTime);
      strikeEnv.gain.linearRampToValueAtTime(0.75, arrivalTime + 0.0015);
      strikeEnv.gain.exponentialRampToValueAtTime(0.001, arrivalTime + 0.022);

      strikeSrc.connect(strikeHP);
      strikeHP.connect(strikeEnv);
      strikeEnv.connect(impactOut);
      strikeSrc.start(arrivalTime, Math.random() * 1.4, 0.03);

      // FM modulator for struck-plate metallic shimmer on initial transient
      const fmMod = ctx.createOscillator();
      fmMod.type = 'sine';
      fmMod.frequency.value = 317 * pitchJitter;

      const fmIndex = ctx.createGain();
      fmIndex.gain.setValueAtTime(220, arrivalTime);
      fmIndex.gain.exponentialRampToValueAtTime(1, arrivalTime + 0.075);

      fmMod.connect(fmIndex);
      fmMod.start(arrivalTime);
      fmMod.stop(arrivalTime + 0.085);

      // Inharmonic steel plate partials
      const partials: ReadonlyArray<{
        freq: number;
        gain: number;
        decay: number;
        fm: boolean;
      }> = [
        { freq: 920, gain: 0.42, decay: 0.48, fm: true },
        { freq: 1480, gain: 0.36, decay: 0.45, fm: true },
        { freq: 2310, gain: 0.28, decay: 0.36, fm: false },
        { freq: 3100, gain: 0.22, decay: 0.27, fm: false },
        { freq: 4160, gain: 0.14, decay: 0.18, fm: false },
      ];

      for (const p of partials) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        const freq = p.freq * pitchJitter * (0.99 + Math.random() * 0.02);
        osc.frequency.setValueAtTime(freq, arrivalTime);

        if (p.fm) {
          fmIndex.connect(osc.frequency);
        }

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, arrivalTime);
        env.gain.linearRampToValueAtTime(p.gain, arrivalTime + 0.0018);
        env.gain.exponentialRampToValueAtTime(0.0008, arrivalTime + p.decay);

        osc.connect(env);
        env.connect(impactOut);

        osc.start(arrivalTime);
        osc.stop(arrivalTime + p.decay + 0.02);
      }

      // Send steel ring into concrete room reverb
      const sendGain = ctx.createGain();
      sendGain.gain.value = 0.58;
      impactOut.connect(sendGain);
      sendGain.connect(this.reverbSendBus);
    } else {
      // --- Concrete / Wall Thwack + Debris Rattle ---
      const rand = 0.85 + Math.random() * 0.3;

      // Stony thwack body
      const thudOsc = ctx.createOscillator();
      thudOsc.type = 'triangle';
      thudOsc.frequency.setValueAtTime(195 * rand, arrivalTime);
      thudOsc.frequency.exponentialRampToValueAtTime(68 * rand, arrivalTime + 0.032);

      const thudEnv = ctx.createGain();
      thudEnv.gain.setValueAtTime(0.001, arrivalTime);
      thudEnv.gain.linearRampToValueAtTime(0.5, arrivalTime + 0.002);
      thudEnv.gain.exponentialRampToValueAtTime(0.001, arrivalTime + 0.04);

      thudOsc.connect(thudEnv);
      thudEnv.connect(impactOut);
      thudOsc.start(arrivalTime);
      thudOsc.stop(arrivalTime + 0.045);

      // Crisp concrete crack
      const crackSrc = ctx.createBufferSource();
      crackSrc.buffer = this.whiteNoiseBuffer;

      const crackBP = ctx.createBiquadFilter();
      crackBP.type = 'bandpass';
      crackBP.frequency.value = 1150 * rand;
      crackBP.Q.value = 1.2;

      const crackEnv = ctx.createGain();
      crackEnv.gain.setValueAtTime(0.001, arrivalTime);
      crackEnv.gain.linearRampToValueAtTime(0.65, arrivalTime + 0.002);
      crackEnv.gain.exponentialRampToValueAtTime(0.001, arrivalTime + 0.045);

      crackSrc.connect(crackBP);
      crackBP.connect(crackEnv);
      crackEnv.connect(impactOut);
      crackSrc.start(arrivalTime, Math.random() * 1.4, 0.055);

      // Staggered debris / stone chip rattle
      const chipCount = 3;
      for (let i = 0; i < chipCount; i++) {
        const chipTime = arrivalTime + 0.022 + i * 0.024 + Math.random() * 0.015;
        const chipSrc = ctx.createBufferSource();
        chipSrc.buffer = this.whiteNoiseBuffer;

        const chipHP = ctx.createBiquadFilter();
        chipHP.type = 'bandpass';
        chipHP.frequency.value = 2700 + Math.random() * 2100;
        chipHP.Q.value = 2.4;

        const chipEnv = ctx.createGain();
        const chipGain = (0.22 - i * 0.05) * (0.8 + Math.random() * 0.4);
        chipEnv.gain.setValueAtTime(0.001, chipTime);
        chipEnv.gain.linearRampToValueAtTime(chipGain, chipTime + 0.002);
        chipEnv.gain.exponentialRampToValueAtTime(0.001, chipTime + 0.024);

        chipSrc.connect(chipHP);
        chipHP.connect(chipEnv);
        chipEnv.connect(impactOut);
        chipSrc.start(chipTime, Math.random() * 1.4, 0.03);
      }

      const sendGain = ctx.createGain();
      sendGain.gain.value = 0.26;
      impactOut.connect(sendGain);
      sendGain.connect(this.reverbSendBus);
    }
  }

  /**
   * Crisp tactile weapon-light tail-cap switch click.
   */
  public playFlashlightClick(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;

    // Micro-detent click #1 (press) + #2 (latch snap)
    const clicks: ReadonlyArray<{ offset: number; freq: number; gain: number }> = [
      { offset: 0, freq: 5100, gain: 0.36 },
      { offset: 0.012, freq: 4250, gain: 0.48 },
    ];

    for (const c of clicks) {
      const t = now + c.offset;

      const noise = ctx.createBufferSource();
      noise.buffer = this.whiteNoiseBuffer;

      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3400;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(c.gain, t + 0.001);
      env.gain.exponentialRampToValueAtTime(0.001, t + 0.009);

      noise.connect(hp);
      hp.connect(env);
      env.connect(this.sfxBus);
      noise.start(t, Math.random() * 1.4, 0.014);

      const ping = ctx.createOscillator();
      ping.type = 'triangle';
      ping.frequency.setValueAtTime(c.freq, t);
      ping.frequency.exponentialRampToValueAtTime(c.freq * 0.45, t + 0.008);

      const pingEnv = ctx.createGain();
      pingEnv.gain.setValueAtTime(0.001, t);
      pingEnv.gain.linearRampToValueAtTime(c.gain * 0.55, t + 0.001);
      pingEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.01);

      ping.connect(pingEnv);
      pingEnv.connect(this.sfxBus);
      ping.start(t);
      ping.stop(t + 0.012);
    }
  }

  /**
   * Multi-stage tactical reload foley:
   * - 'start': cloth/grip shift
   * - 'mag_out': metallic release click + hollow magwell slide-out scrape
   * - 'mag_in': insertion scrape + firm polymer/metal slap + lock click
   * - 'slide': sharp two-part metallic rack (chk-clack!)
   */
  public playReloadEvent(stage: ReloadStage): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;

    switch (stage) {
      case 'start': {
        // Cloth & tactical grip shift
        const cloth = ctx.createBufferSource();
        cloth.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(620, now);
        bp.frequency.linearRampToValueAtTime(1120, now + 0.11);
        bp.Q.value = 1.6;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, now);
        env.gain.linearRampToValueAtTime(0.24, now + 0.035);
        env.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

        cloth.connect(bp);
        bp.connect(env);
        env.connect(this.sfxBus);
        cloth.start(now, Math.random() * 1.4, 0.15);

        // Subtle polymer frame tap
        this.playMetallicClick(ctx, now + 0.04, 1350, 0.14, 0.016);
        break;
      }

      case 'mag_out': {
        // Metallic mag-release button click
        this.playMetallicClick(ctx, now, 3450, 0.34, 0.014);

        // Hollow slide-out scrape
        const scrapeStart = now + 0.028;
        const scrape = ctx.createBufferSource();
        scrape.buffer = this.whiteNoiseBuffer;

        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1450, scrapeStart);
        bp.frequency.exponentialRampToValueAtTime(760, scrapeStart + 0.13);
        bp.Q.value = 3.8;

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, scrapeStart);
        env.gain.linearRampToValueAtTime(0.32, scrapeStart + 0.022);
        env.gain.exponentialRampToValueAtTime(0.001, scrapeStart + 0.14);

        scrape.connect(bp);
        bp.connect(env);
        env.connect(this.sfxBus);
        scrape.start(scrapeStart, Math.random() * 1.4, 0.16);
        break;
      }

      case 'mag_in': {
        // Quick magwell insertion guide scrape
        const guide = ctx.createBufferSource();
        guide.buffer = this.whiteNoiseBuffer;

        const guideBP = ctx.createBiquadFilter();
        guideBP.type = 'bandpass';
        guideBP.frequency.setValueAtTime(920, now);
        guideBP.frequency.linearRampToValueAtTime(1650, now + 0.055);
        guideBP.Q.value = 3.2;

        const guideEnv = ctx.createGain();
        guideEnv.gain.setValueAtTime(0.001, now);
        guideEnv.gain.linearRampToValueAtTime(0.24, now + 0.015);
        guideEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

        guide.connect(guideBP);
        guideBP.connect(guideEnv);
        guideEnv.connect(this.sfxBus);
        guide.start(now, Math.random() * 1.4, 0.07);

        // Firm polymer/metal seat slap
        const slapTime = now + 0.048;
        const thud = ctx.createOscillator();
        thud.type = 'triangle';
        thud.frequency.setValueAtTime(245, slapTime);
        thud.frequency.exponentialRampToValueAtTime(82, slapTime + 0.038);

        const thudEnv = ctx.createGain();
        thudEnv.gain.setValueAtTime(0.001, slapTime);
        thudEnv.gain.linearRampToValueAtTime(0.46, slapTime + 0.002);
        thudEnv.gain.exponentialRampToValueAtTime(0.001, slapTime + 0.045);

        thud.connect(thudEnv);
        thudEnv.connect(this.sfxBus);
        thud.start(slapTime);
        thud.stop(slapTime + 0.05);

        // Crisp mag catch lock click
        this.playMetallicClick(ctx, slapTime + 0.016, 2950, 0.42, 0.016);
        this.playMetallicClick(ctx, slapTime + 0.022, 4300, 0.26, 0.012);
        break;
      }

      case 'slide': {
        // Two-part metallic slide/bolt rack: "chk-clack!"
        const rackOut = ctx.createGain();
        rackOut.gain.value = 1.0;
        rackOut.connect(this.sfxBus);

        // Part 1: "chk" (pull back against spring)
        const pullSrc = ctx.createBufferSource();
        pullSrc.buffer = this.whiteNoiseBuffer;

        const pullBP = ctx.createBiquadFilter();
        pullBP.type = 'bandpass';
        pullBP.frequency.setValueAtTime(2200, now);
        pullBP.frequency.linearRampToValueAtTime(3200, now + 0.052);
        pullBP.Q.value = 2.8;

        const pullEnv = ctx.createGain();
        pullEnv.gain.setValueAtTime(0.001, now);
        pullEnv.gain.linearRampToValueAtTime(0.44, now + 0.005);
        pullEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.058);

        pullSrc.connect(pullBP);
        pullBP.connect(pullEnv);
        pullEnv.connect(rackOut);
        pullSrc.start(now, Math.random() * 1.4, 0.065);

        this.playMetallicClick(ctx, now + 0.004, 3150, 0.34, 0.018);

        // Part 2: "clack!" (spring slam forward into battery)
        const slamTime = now + 0.095;
        const slamOsc = ctx.createOscillator();
        slamOsc.type = 'triangle';
        slamOsc.frequency.setValueAtTime(340, slamTime);
        slamOsc.frequency.exponentialRampToValueAtTime(115, slamTime + 0.035);

        const slamOscEnv = ctx.createGain();
        slamOscEnv.gain.setValueAtTime(0.001, slamTime);
        slamOscEnv.gain.linearRampToValueAtTime(0.52, slamTime + 0.002);
        slamOscEnv.gain.exponentialRampToValueAtTime(0.001, slamTime + 0.042);

        slamOsc.connect(slamOscEnv);
        slamOscEnv.connect(rackOut);
        slamOsc.start(slamTime);
        slamOsc.stop(slamTime + 0.048);

        const slamSrc = ctx.createBufferSource();
        slamSrc.buffer = this.whiteNoiseBuffer;

        const slamBP = ctx.createBiquadFilter();
        slamBP.type = 'bandpass';
        slamBP.frequency.value = 2650;
        slamBP.Q.value = 1.9;

        const slamEnv = ctx.createGain();
        slamEnv.gain.setValueAtTime(0.001, slamTime);
        slamEnv.gain.linearRampToValueAtTime(0.58, slamTime + 0.002);
        slamEnv.gain.exponentialRampToValueAtTime(0.001, slamTime + 0.048);

        slamSrc.connect(slamBP);
        slamBP.connect(slamEnv);
        slamEnv.connect(rackOut);
        slamSrc.start(slamTime, Math.random() * 1.4, 0.055);

        this.playMetallicClick(ctx, slamTime + 0.002, 3750, 0.45, 0.022);
        this.playMetallicClick(ctx, slamTime + 0.01, 2150, 0.28, 0.024);

        // Slight room reverb send so the bolt rack sits in the warehouse
        const sendGain = ctx.createGain();
        sendGain.gain.value = 0.22;
        rackOut.connect(sendGain);
        sendGain.connect(this.reverbSendBus);
        break;
      }
    }
  }

  /**
   * Returns a normalized 0..1 live microphone level for the Axon OSD VU meter.
   */
  public getAudioLevel(): number {
    if (
      !this.analyser ||
      !this.meterBuffer ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      this.disposed
    ) {
      this.smoothedAudioLevel *= 0.85;
      return this.smoothedAudioLevel < 0.001 ? 0 : this.smoothedAudioLevel;
    }

    this.analyser.getFloatTimeDomainData(this.meterBuffer);

    let sumSq = 0;
    let peak = 0;
    const len = this.meterBuffer.length;
    for (let i = 0; i < len; i++) {
      const sample = this.meterBuffer[i];
      sumSq += sample * sample;
      const abs = Math.abs(sample);
      if (abs > peak) {
        peak = abs;
      }
    }

    const rms = Math.sqrt(sumSq / len);
    // Blend RMS and peak with a mild perceptual curve so ambient noise barely
    // ticks the VU bar, footsteps sit mid-scale, and gunshots pin near 1.0.
    const combined = rms * 2.1 + peak * 0.45;
    const normalized = Math.min(1, Math.pow(combined, 0.72));

    // Fast meter attack, smooth ballistics decay
    const coeff = normalized > this.smoothedAudioLevel ? 0.55 : 0.16;
    this.smoothedAudioLevel += (normalized - this.smoothedAudioLevel) * coeff;

    return Math.min(1, Math.max(0, this.smoothedAudioLevel));
  }

  /**
   * Cleanly stops all continuous sources, disconnects nodes, and closes the AudioContext.
   */
  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.initialized = false;

    const stoppableNodes: Array<AudioScheduledSourceNode | null> = [
      this.roomToneSource,
      this.buzzOsc1,
      this.buzzOsc2,
      this.rustleSource,
      this.breathSource,
    ];

    for (const node of stoppableNodes) {
      if (node) {
        try {
          node.stop();
        } catch {
          // Ignore if already stopped
        }
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
    }

    const disconnectable: Array<AudioNode | null> = [
      this.sfxBus,
      this.reverbSendBus,
      this.convolver,
      this.reverbReturnGain,
      this.ambientBus,
      this.ambientDuckGain,
      this.micInputBus,
      this.ambientLP,
      this.pumpGain,
      this.hpFilter,
      this.presencePeak,
      this.lpFilter,
      this.preClipGain,
      this.clipper,
      this.compressor,
      this.makeupGain,
      this.masterGain,
      this.analyser,
      this.roomToneGain,
      this.buzzGain,
      this.rustleFilter,
      this.rustleGain,
      this.breathFilter,
      this.breathGain,
    ];

    for (const node of disconnectable) {
      if (node) {
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      }
    }

    if (this.ctx) {
      const ctxToClose = this.ctx;
      this.ctx = null;
      void ctxToClose.close().catch(() => {});
    }

    this.roomToneSource = null;
    this.buzzOsc1 = null;
    this.buzzOsc2 = null;
    this.rustleSource = null;
    this.breathSource = null;
    this.sfxBus = null;
    this.reverbSendBus = null;
    this.convolver = null;
    this.reverbReturnGain = null;
    this.ambientBus = null;
    this.ambientDuckGain = null;
    this.micInputBus = null;
    this.ambientLP = null;
    this.pumpGain = null;
    this.hpFilter = null;
    this.presencePeak = null;
    this.lpFilter = null;
    this.preClipGain = null;
    this.clipper = null;
    this.compressor = null;
    this.makeupGain = null;
    this.masterGain = null;
    this.analyser = null;
    this.meterBuffer = null;
    this.whiteNoiseBuffer = null;
    this.pinkNoiseBuffer = null;
    this.smoothedAudioLevel = 0;
  }

  // ---------------------------------------------------------------------------
  // Combat events
  // ---------------------------------------------------------------------------

  private makeOutput(
    ctx: AudioContext,
    when: number,
    pan: number,
    level: number,
    reverbSend: number
  ): GainNode | null {
    if (!this.sfxBus || !this.reverbSendBus) {
      return null;
    }
    const out = ctx.createGain();
    out.gain.value = level;
    const panner = ctx.createStereoPanner();
    panner.pan.value = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
    out.connect(panner);
    panner.connect(this.sfxBus);
    if (reverbSend > 0) {
      const send = ctx.createGain();
      send.gain.value = reverbSend;
      out.connect(send);
      send.connect(this.reverbSendBus);
    }
    void when;
    return out;
  }

  private noiseBurst(
    ctx: AudioContext,
    dest: AudioNode,
    start: number,
    dur: number,
    type: BiquadFilterType,
    freq: number,
    q: number,
    gain: number
  ): void {
    if (!this.whiteNoiseBuffer) {
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuffer;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(gain, start + Math.min(0.003, dur * 0.2));
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(f);
    f.connect(env);
    env.connect(dest);
    src.start(start, Math.random() * 1.2, dur + 0.02);
  }

  private toneBurst(
    ctx: AudioContext,
    dest: AudioNode,
    start: number,
    dur: number,
    type: OscillatorType,
    f0: number,
    f1: number,
    gain: number
  ): void {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), start + dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(gain, start + Math.min(0.004, dur * 0.2));
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(env);
    env.connect(dest);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  /** Distant enemy gunshot: speed-of-sound delay, air-absorbed, reverb heavy. */
  public playEnemyGunshot(distance: number, pan: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx) {
      return;
    }
    const d = Math.max(1, Number.isFinite(distance) ? distance : 20);
    const t = ctx.currentTime + Math.min(d / 343, 1.5);
    const level = Math.min(1.1, Math.max(0.05, 1.7 / (1 + d / 9)));
    const wet = Math.min(1.6, 0.5 + d * 0.025);
    const out = this.makeOutput(ctx, t, pan, level, wet);
    if (!out) {
      return;
    }
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(600, 6500 / (1 + d / 10));
    lp.Q.value = 0.5;
    lp.connect(out);

    this.noiseBurst(ctx, lp, t, 0.035, 'highpass', 1500, 0.7, 1.2);
    this.noiseBurst(ctx, lp, t, 0.12, 'bandpass', 700, 0.8, 1.1);
    this.toneBurst(ctx, lp, t, 0.14, 'sine', 140, 40, 1.0);
    // far echo tail
    this.noiseBurst(ctx, lp, t + 0.09, 0.2, 'lowpass', 600, 0.6, 0.35);

    // brief ambient duck, only noticeable when close
    if (d < 25) {
      this.duckAmbience(ctx, t, 0.2);
    }
  }

  /** Supersonic crack followed by a doppler-like swish for near misses. */
  public playBulletWhiz(distance: number, pan: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus) {
      return;
    }
    const d = Math.max(0.2, Number.isFinite(distance) ? distance : 3);
    const close = 1 / (1 + d * 0.6);
    const now = ctx.currentTime;
    const out = this.makeOutput(ctx, now, pan, 0.5 + close * 1.2, 0.25);
    if (!out) {
      return;
    }
    this.noiseBurst(ctx, out, now, 0.018, 'highpass', 3500, 0.8, 1.3);

    // swish: bandpassed noise sweeping down (approach -> recede), panner sweeps too
    const src = ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.2;
    const dur = 0.1 + 0.12 * (1 - close);
    bp.frequency.setValueAtTime(4800, now + 0.005);
    bp.frequency.exponentialRampToValueAtTime(1100, now + dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.9 * close + 0.15, now + dur * 0.35);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    const panner = ctx.createStereoPanner();
    const p = Math.max(-1, Math.min(1, Number.isFinite(pan) ? pan : 0));
    panner.pan.setValueAtTime(p, now);
    panner.pan.linearRampToValueAtTime(-p * 0.6, now + dur);
    src.connect(bp);
    bp.connect(env);
    env.connect(panner);
    panner.connect(this.sfxBus);
    src.start(now, Math.random() * 1.2, dur + 0.02);
  }

  /** Subtle muffled flesh impact; bone crack for head. */
  public playFleshHit(zone: 'head' | 'torso' | 'limb', killed: boolean): void {
    const ctx = this.ensurePlayable();
    if (!ctx) {
      return;
    }
    const now = ctx.currentTime;
    const out = this.makeOutput(ctx, now, 0, zone === 'limb' ? 0.35 : 0.5, 0.2);
    if (!out) {
      return;
    }
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = zone === 'head' ? 2400 : 1100;
    lp.connect(out);
    const f = zone === 'limb' ? 150 : zone === 'torso' ? 95 : 120;
    this.toneBurst(ctx, lp, now, 0.09, 'sine', f * 1.6, f * 0.6, 0.9);
    this.noiseBurst(ctx, lp, now, 0.05, 'lowpass', 800, 0.7, 0.6);
    if (zone === 'head') {
      this.noiseBurst(ctx, out, now + 0.004, 0.012, 'bandpass', 2600, 3, 0.7);
      this.toneBurst(ctx, out, now + 0.004, 0.02, 'triangle', 1900, 700, 0.25);
    }
    if (killed) {
      this.toneBurst(ctx, lp, now + 0.05, 0.14, 'sine', 70, 40, 0.5);
    }
  }

  /** Tiny UI tick, routed straight to master (not through the mic chain). */
  public playHitMarker(headshot: boolean): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.masterGain) {
      return;
    }
    const now = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.value = headshot ? 0.09 : 0.06;
    g.connect(this.masterGain);
    this.toneBurst(ctx, g, now, 0.03, 'square', headshot ? 2400 : 1700, headshot ? 2200 : 1500, 1);
    if (headshot) {
      this.toneBurst(ctx, g, now + 0.035, 0.035, 'square', 3200, 3000, 0.8);
    }
  }

  /** Player takes damage: thud, tinnitus fade, muffled ambience, grunt/breath. */
  public playPlayerHurt(severity: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus) {
      return;
    }
    const sev = Math.min(1, Math.max(0.05, Number.isFinite(severity) ? severity : 0.5));
    const now = ctx.currentTime;
    const out = this.makeOutput(ctx, now, 0, 0.8 + sev * 0.8, 0.2);
    if (!out) {
      return;
    }
    this.toneBurst(ctx, out, now, 0.18, 'sine', 110, 35, 1.3);
    this.noiseBurst(ctx, out, now, 0.08, 'lowpass', 900, 0.7, 0.9);

    // Grunt: short voiced formant burst
    const gr = ctx.createGain();
    gr.gain.value = 0.5 * sev + 0.2;
    gr.connect(out);
    this.formantVoice(ctx, gr, now + 0.03, 0.2, 105 + Math.random() * 20, [600, 1000, 2300], 0.8);
    // Gasp / breath
    this.noiseBurst(ctx, out, now + 0.25, 0.3, 'bandpass', 900, 1.8, 0.35 * sev);

    // Tinnitus
    const tin = ctx.createGain();
    tin.gain.setValueAtTime(0.0001, now);
    tin.gain.linearRampToValueAtTime(0.03 + sev * 0.05, now + 0.05);
    tin.gain.setTargetAtTime(0.0001, now + 0.25, 0.55);
    const o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.value = 6000;
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.value = 6180;
    const o2g = ctx.createGain();
    o2g.gain.value = 0.4;
    o1.connect(tin);
    o2.connect(o2g);
    o2g.connect(tin);
    tin.connect(this.sfxBus);
    o1.start(now);
    o2.start(now);
    o1.stop(now + 2.6);
    o2.stop(now + 2.6);

    // Temporary muffling of ambience
    if (this.ambientLP) {
      const fp = this.ambientLP.frequency;
      fp.cancelScheduledValues(now);
      fp.setValueAtTime(Math.min(this.healthLpFreq, 450), now);
      fp.setValueAtTime(Math.min(this.healthLpFreq, 450), now + 0.4);
      fp.exponentialRampToValueAtTime(Math.max(450, this.healthLpFreq), now + 2.2);
    }
    this.duckAmbience(ctx, now, 0.6);
  }

  public playBodyFall(): void {
    const ctx = this.ensurePlayable();
    if (!ctx) {
      return;
    }
    const now = ctx.currentTime;
    const out = this.makeOutput(ctx, now, 0, 0.8, 0.45);
    if (!out) {
      return;
    }
    // cloth/gear rustle then heavy thump, plus a gear rattle
    this.noiseBurst(ctx, out, now, 0.22, 'bandpass', 1300, 0.8, 0.25);
    this.toneBurst(ctx, out, now + 0.12, 0.16, 'sine', 90, 32, 1.2);
    this.noiseBurst(ctx, out, now + 0.12, 0.09, 'lowpass', 500, 0.7, 0.8);
    this.noiseBurst(ctx, out, now + 0.2, 0.08, 'highpass', 2800, 1, 0.12);
  }

  /** Whining ricochet: pitch-down tone + noise zing. */
  public playRicochet(): void {
    const ctx = this.ensurePlayable();
    if (!ctx) {
      return;
    }
    const now = ctx.currentTime;
    const out = this.makeOutput(ctx, now, (Math.random() - 0.5) * 1.4, 0.7, 0.5);
    if (!out) {
      return;
    }
    const f0 = 3200 + Math.random() * 1500;
    this.noiseBurst(ctx, out, now, 0.012, 'highpass', 3000, 0.8, 0.9);
    this.toneBurst(ctx, out, now + 0.004, 0.45, 'sawtooth', f0, f0 * 0.22, 0.25);
    this.toneBurst(ctx, out, now + 0.004, 0.35, 'sine', f0 * 1.5, f0 * 0.3, 0.2);
    this.noiseBurst(ctx, out, now + 0.01, 0.3, 'bandpass', f0 * 0.6, 4, 0.3);
  }

  /** Empty-chamber hammer click. */
  public playDryFire(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus) {
      return;
    }
    const now = ctx.currentTime;
    this.playMetallicClick(ctx, now, 2300, 0.5, 0.02);
    this.playMetallicClick(ctx, now + 0.008, 1400, 0.3, 0.03);
    this.noiseBurst(ctx, this.sfxBus, now, 0.012, 'bandpass', 3500, 2, 0.3);
  }

  /** Brass casing bouncing on concrete. */
  public playCasingBounce(): void {
    const ctx = this.ensurePlayable();
    if (!ctx) {
      return;
    }
    const now = ctx.currentTime + 0.12 + Math.random() * 0.08;
    const out = this.makeOutput(ctx, now, (Math.random() - 0.5) * 0.8, 0.45, 0.35);
    if (!out) {
      return;
    }
    let t = now;
    let gap = 0.1;
    let amp = 1;
    const base = 4200 + Math.random() * 1500;
    for (let i = 0; i < 4; i++) {
      this.toneBurst(ctx, out, t, 0.04, 'triangle', base * (1 + i * 0.03), base * 0.8, 0.5 * amp);
      this.noiseBurst(ctx, out, t, 0.01, 'highpass', 5000, 0.8, 0.3 * amp);
      t += gap;
      gap *= 0.6;
      amp *= 0.55;
    }
  }

  /** Very short garbled, radio-ish synthetic "bark" (no real speech). */
  public playEnemyShout(index: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx) {
      return;
    }
    const i = Math.abs(Math.floor(Number.isFinite(index) ? index : 0));
    const now = ctx.currentTime;
    const out = this.makeOutput(ctx, now, ((i * 37) % 11) / 5 - 1, 0.6, 0.4);
    if (!out) {
      return;
    }
    // radio character: band-limit + crunch
    const radioBP = ctx.createBiquadFilter();
    radioBP.type = 'bandpass';
    radioBP.frequency.value = 1500;
    radioBP.Q.value = 0.9;
    const crunch = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let k = 0; k < 256; k++) {
      const x = (k / 255) * 2 - 1;
      curve[k] = Math.round(x * 6) / 6;
    }
    crunch.curve = curve;
    radioBP.connect(crunch);
    crunch.connect(out);

    const vowels: ReadonlyArray<readonly [number, number, number]> = [
      [730, 1090, 2440],
      [270, 2290, 3010],
      [570, 840, 2410],
      [660, 1720, 2410],
      [300, 870, 2240],
    ];
    const pitch = 95 + (i % 4) * 16 + Math.random() * 10;
    const syl = 2 + (i % 2);
    let t = now;
    for (let s = 0; s < syl; s++) {
      const v = vowels[(i + s * 2 + Math.floor(Math.random() * 2)) % vowels.length];
      const dur = 0.07 + Math.random() * 0.07;
      this.formantVoice(ctx, radioBP, t, dur, pitch * (1 + s * 0.08), v, 1.0);
      t += dur + 0.025;
    }
    this.noiseBurst(ctx, radioBP, now, t - now, 'highpass', 2500, 0.5, 0.06);
    // squelch tick at end
    this.noiseBurst(ctx, radioBP, t, 0.02, 'bandpass', 2000, 1, 0.15);
  }

  private formantVoice(
    ctx: AudioContext,
    dest: AudioNode,
    start: number,
    dur: number,
    pitch: number,
    formants: ReadonlyArray<number>,
    gain: number
  ): void {
    const src = ctx.createOscillator();
    src.type = 'sawtooth';
    src.frequency.setValueAtTime(pitch * 1.12, start);
    src.frequency.exponentialRampToValueAtTime(pitch * 0.9, start + dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(gain, start + 0.012);
    env.gain.setValueAtTime(gain, start + dur * 0.7);
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    formants.forEach((fq, idx) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = fq;
      bp.Q.value = 7;
      const g = ctx.createGain();
      g.gain.value = idx === 0 ? 1.0 : idx === 1 ? 0.7 : 0.4;
      src.connect(bp);
      bp.connect(g);
      g.connect(env);
    });
    env.connect(dest);
    src.start(start);
    src.stop(start + dur + 0.02);
  }

  /**
   * Low health (0..1): progressively adds a heartbeat and low-passes ambience.
   */
  public setPlayerHealth(health01: number): void {
    const h = Math.min(1, Math.max(0, Number.isFinite(health01) ? health01 : 1));
    this.playerHealth = h;
    const low = Math.max(0, Math.min(1, (0.6 - h) / 0.6));
    this.healthLpFreq = 12000 * Math.pow(650 / 12000, low);
    if (this.ctx && this.ambientLP && this.initialized) {
      this.ambientLP.frequency.setTargetAtTime(this.healthLpFreq, this.ctx.currentTime, 0.4);
    }
  }

  private updateHeartbeat(ctx: AudioContext, dt: number): void {
    const h = this.playerHealth;
    if (h >= 0.6 || h <= 0 || !this.sfxBus) {
      this.heartTimer = 0;
      return;
    }
    const low = (0.6 - h) / 0.6;
    this.heartTimer -= dt;
    if (this.heartTimer > 0) {
      return;
    }
    const bpm = 75 + low * 70;
    const period = 60 / bpm;
    const now = ctx.currentTime;
    const lvl = 0.25 + low * 0.7;
    if (this.heartPhase === 0) {
      this.toneBurst(ctx, this.sfxBus, now, 0.12, 'sine', 62, 38, lvl);
      this.heartPhase = 1;
      this.heartTimer = period * 0.28;
    } else {
      this.toneBurst(ctx, this.sfxBus, now, 0.1, 'sine', 52, 34, lvl * 0.75);
      this.heartPhase = 0;
      this.heartTimer = period * 0.72;
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private ensurePlayable(): AudioContext | null {
    if (this.disposed || !this.ctx || !this.initialized) {
      return null;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private applyMicClippingMode(enabled: boolean, immediate: boolean): void {
    if (
      !this.ctx ||
      !this.compressor ||
      !this.clipper ||
      !this.preClipGain ||
      !this.makeupGain ||
      !this.presencePeak
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const tc = immediate ? 0.001 : 0.04;

    if (enabled) {
      // Aggressive bodycam MEMS compressor + soft-clipper overdrive
      this.clipper.curve = this.clipCurve;
      this.preClipGain.gain.setTargetAtTime(1.45, now, tc);
      this.presencePeak.gain.setTargetAtTime(4.5, now, tc);
      this.compressor.threshold.setTargetAtTime(-22, now, tc);
      this.compressor.knee.setTargetAtTime(8, now, tc);
      this.compressor.ratio.setTargetAtTime(14, now, tc);
      this.compressor.attack.setTargetAtTime(0.002, now, tc);
      this.compressor.release.setTargetAtTime(0.29, now, tc);
      this.makeupGain.gain.setTargetAtTime(1.28, now, tc);
    } else {
      // Cleaner wideband limiter with minimal coloration
      this.clipper.curve = this.linearCurve;
      this.preClipGain.gain.setTargetAtTime(1.0, now, tc);
      this.presencePeak.gain.setTargetAtTime(1.2, now, tc);
      this.compressor.threshold.setTargetAtTime(-6, now, tc);
      this.compressor.knee.setTargetAtTime(12, now, tc);
      this.compressor.ratio.setTargetAtTime(4, now, tc);
      this.compressor.attack.setTargetAtTime(0.005, now, tc);
      this.compressor.release.setTargetAtTime(0.16, now, tc);
      this.makeupGain.gain.setTargetAtTime(1.0, now, tc);
    }
  }

  private startContinuousBeds(ctx: AudioContext): void {
    if (
      !this.ambientBus ||
      !this.sfxBus ||
      !this.pinkNoiseBuffer ||
      !this.whiteNoiseBuffer
    ) {
      return;
    }

    // 1. Industrial warehouse room tone (low-passed pink noise)
    const roomSrc = ctx.createBufferSource();
    roomSrc.buffer = this.pinkNoiseBuffer;
    roomSrc.loop = true;

    const roomLP = ctx.createBiquadFilter();
    roomLP.type = 'lowpass';
    roomLP.frequency.value = 260;
    roomLP.Q.value = 0.7;

    const roomGain = ctx.createGain();
    roomGain.gain.value = 0.052;

    roomSrc.connect(roomLP);
    roomLP.connect(roomGain);
    roomGain.connect(this.ambientBus);
    roomSrc.start();

    this.roomToneSource = roomSrc;
    this.roomToneGain = roomGain;

    // 2. Faint 120Hz fluorescent ballast buzz (+ soft 240Hz harmonic)
    const buzzFilter = ctx.createBiquadFilter();
    buzzFilter.type = 'bandpass';
    buzzFilter.frequency.value = 185;
    buzzFilter.Q.value = 1.3;

    const buzzGain = ctx.createGain();
    buzzGain.gain.value = 0.008;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 120;

    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = 240;

    const osc2Gain = ctx.createGain();
    osc2Gain.gain.value = 0.45;

    osc1.connect(buzzFilter);
    osc2.connect(osc2Gain);
    osc2Gain.connect(buzzFilter);
    buzzFilter.connect(buzzGain);
    buzzGain.connect(this.ambientBus);

    osc1.start();
    osc2.start();

    this.buzzOsc1 = osc1;
    this.buzzOsc2 = osc2;
    this.buzzGain = buzzGain;

    // 3. Tactical gear / cloth rustle bed (modulated in update())
    const rustleSrc = ctx.createBufferSource();
    rustleSrc.buffer = this.whiteNoiseBuffer;
    rustleSrc.loop = true;

    const rustleFilter = ctx.createBiquadFilter();
    rustleFilter.type = 'bandpass';
    rustleFilter.frequency.value = 1400;
    rustleFilter.Q.value = 1.45;

    const rustleGain = ctx.createGain();
    rustleGain.gain.value = 0;

    rustleSrc.connect(rustleFilter);
    rustleFilter.connect(rustleGain);
    rustleGain.connect(this.sfxBus);
    rustleSrc.start();

    this.rustleSource = rustleSrc;
    this.rustleFilter = rustleFilter;
    this.rustleGain = rustleGain;

    // 4. Heavy breathing bed for sprint exertion (modulated in update())
    const breathSrc = ctx.createBufferSource();
    breathSrc.buffer = this.whiteNoiseBuffer;
    breathSrc.loop = true;

    const breathFilter = ctx.createBiquadFilter();
    breathFilter.type = 'bandpass';
    breathFilter.frequency.value = 850;
    breathFilter.Q.value = 2.4;

    const breathGain = ctx.createGain();
    breathGain.gain.value = 0;

    breathSrc.connect(breathFilter);
    breathFilter.connect(breathGain);
    breathGain.connect(this.sfxBus);
    breathSrc.start();

    this.breathSource = breathSrc;
    this.breathFilter = breathFilter;
    this.breathGain = breathGain;
  }

  private duckAmbience(
    ctx: AudioContext,
    now: number,
    recoverySeconds: number
  ): void {
    if (!this.ambientDuckGain) {
      return;
    }

    const duckFloor = this.currentMicClipping ? 0.12 : 0.55;
    const param = this.ambientDuckGain.gain;

    param.cancelScheduledValues(now);
    param.setValueAtTime(Math.max(0.05, param.value), now);
    param.linearRampToValueAtTime(duckFloor, now + 0.005);
    param.setValueAtTime(duckFloor, now + 0.045);
    param.exponentialRampToValueAtTime(1.0, now + 0.045 + recoverySeconds);
  }

  private playMetallicClick(
    ctx: AudioContext,
    startTime: number,
    freq: number,
    gain: number,
    duration: number
  ): void {
    if (!this.sfxBus) {
      return;
    }

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.52, startTime + duration);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, startTime);
    env.gain.linearRampToValueAtTime(gain, startTime + 0.0015);
    env.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(env);
    env.connect(this.sfxBus);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.005);
  }

  private createWhiteNoiseBuffer(
    ctx: AudioContext,
    durationSec: number
  ): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(
    ctx: AudioContext,
    durationSec: number
  ): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;

      for (let i = 0; i < length; i++) {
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
    }

    return buffer;
  }

  /**
   * Generates a 0.9-second stereo concrete warehouse impulse response with
   * distinct early slap-back reflections and a progressively damped diffuse tail.
   */
  private createConcreteImpulseResponse(
    ctx: AudioContext,
    durationSec: number
  ): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, sampleRate);

    // Distinct concrete wall/floor/ceiling early slap-back taps (seconds)
    const earlyTapsL: ReadonlyArray<{ time: number; amp: number }> = [
      { time: 0.013, amp: 0.72 },
      { time: 0.024, amp: -0.58 },
      { time: 0.039, amp: 0.48 },
      { time: 0.056, amp: -0.41 },
      { time: 0.078, amp: 0.34 },
      { time: 0.109, amp: -0.26 },
      { time: 0.146, amp: 0.19 },
    ];
    const earlyTapsR: ReadonlyArray<{ time: number; amp: number }> = [
      { time: 0.016, amp: -0.68 },
      { time: 0.028, amp: 0.55 },
      { time: 0.043, amp: -0.46 },
      { time: 0.062, amp: 0.39 },
      { time: 0.085, amp: -0.31 },
      { time: 0.117, amp: 0.24 },
      { time: 0.154, amp: -0.18 },
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const taps = ch === 0 ? earlyTapsL : earlyTapsR;

      // Diffuse late tail with progressive low-pass damping
      let lpState = 0;
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const progress = t / durationSec;
        const env = Math.exp(-t * 5.4) * (1 - progress * 0.15);
        const raw = (Math.random() * 2 - 1) * env * 0.42;

        // Concrete air absorption: brighter early, darker late
        const dampAlpha = 0.62 - progress * 0.45;
        lpState = lpState + dampAlpha * (raw - lpState);
        data[i] = lpState;
      }

      // Inject crisp early concrete slap-back reflections
      for (const tap of taps) {
        const idx = Math.floor(tap.time * sampleRate);
        if (idx >= 0 && idx < length - 3) {
          data[idx] += tap.amp;
          data[idx + 1] += tap.amp * 0.45;
          data[idx + 2] -= tap.amp * 0.18;
        }
      }
    }

    return buffer;
  }

  private createSoftClipCurve(
    drive: number,
    samples: number
  ): Float32Array<ArrayBuffer> {
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      // Slight asymmetry mimics tiny MEMS capsule membrane overload
      const biased = x >= 0 ? x * drive : x * drive * 0.92;
      curve[i] = Math.tanh(biased) * 0.94;
    }
    return curve;
  }

  private createLinearCurve(samples: number): Float32Array<ArrayBuffer> {
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      curve[i] = (i * 2) / (samples - 1) - 1;
    }
    return curve;
  }
}
