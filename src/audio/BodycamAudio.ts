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
  private indoorConvolver: ConvolverNode | null = null;
  private outdoorConvolver: ConvolverNode | null = null;
  private indoorReturnGain: GainNode | null = null;
  private outdoorReturnGain: GainNode | null = null;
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
  private lowHpMuffleLP: BiquadFilterNode | null = null;
  private concussionLP: BiquadFilterNode | null = null;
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
  private isIndoor = true;
  private lowHpMuffleAmount = 0;
  private lastBreathTime = -10;
  private smoothedAudioLevel = 0;
  private exertion = 0;
  private breathCycle = 0;
  private rustleSmoothed = 0;
  private playerHealth = 1;
  private healthLpFreq = 12000;
  private heartTimer = 0;
  private heartPhase: 0 | 1 = 0;

  constructor() {
    this.clipCurve = this.createSoftClipCurve(2.8, 1024);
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
    const indoorImpulse = this.createConcreteImpulseResponse(ctx, 0.92);
    const outdoorImpulse = this.createOutdoorImpulseResponse(ctx, 0.62);

    // Core buses
    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 1.0;

    this.reverbSendBus = ctx.createGain();
    this.reverbSendBus.gain.value = 1.0;

    // Dual indoor/outdoor early-reflection & room-tail convolvers for click-free switching
    this.indoorConvolver = ctx.createConvolver();
    this.indoorConvolver.normalize = true;
    this.indoorConvolver.buffer = indoorImpulse;

    this.indoorReturnGain = ctx.createGain();
    this.indoorReturnGain.gain.value = this.isIndoor ? 0.44 : 0.03;

    this.outdoorConvolver = ctx.createConvolver();
    this.outdoorConvolver.normalize = true;
    this.outdoorConvolver.buffer = outdoorImpulse;

    this.outdoorReturnGain = ctx.createGain();
    this.outdoorReturnGain.gain.value = this.isIndoor ? 0.03 : 0.28;

    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = 1.0;

    this.ambientDuckGain = ctx.createGain();
    this.ambientDuckGain.gain.value = 1.0;

    this.micInputBus = ctx.createGain();
    this.micInputBus.gain.value = 1.0;

    this.ambientLP = ctx.createBiquadFilter();
    this.ambientLP.type = 'lowpass';
    this.ambientLP.frequency.value = this.healthLpFreq;
    this.ambientLP.Q.value = 0.6;

    // Gunshot & explosion AGC "pump": dips the whole mic signal briefly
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

    // Soft-clipper + aggressive Axon-style compressor/limiter
    this.preClipGain = ctx.createGain();
    this.preClipGain.gain.value = 1.4;

    this.clipper = ctx.createWaveShaper();
    this.clipper.oversample = '2x';
    this.clipper.curve = this.clipCurve;

    this.compressor = ctx.createDynamicsCompressor();
    this.makeupGain = ctx.createGain();

    // Master low-HP wounded muffle & temporary flashbang/concussion muffle filters
    this.lowHpMuffleLP = ctx.createBiquadFilter();
    this.lowHpMuffleLP.type = 'lowpass';
    this.lowHpMuffleLP.frequency.value = this.computeLowHpMuffleFreq(
      this.lowHpMuffleAmount
    );
    this.lowHpMuffleLP.Q.value = 0.7;

    this.concussionLP = ctx.createBiquadFilter();
    this.concussionLP.type = 'lowpass';
    this.concussionLP.frequency.value = 16000;
    this.concussionLP.Q.value = 0.75;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.currentMasterVolume;

    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.35;
    this.meterBuffer = new Float32Array(this.analyser.fftSize);

    // Wire signal graph
    this.sfxBus.connect(this.micInputBus);

    this.reverbSendBus.connect(this.indoorConvolver);
    this.indoorConvolver.connect(this.indoorReturnGain);
    this.indoorReturnGain.connect(this.micInputBus);

    this.reverbSendBus.connect(this.outdoorConvolver);
    this.outdoorConvolver.connect(this.outdoorReturnGain);
    this.outdoorReturnGain.connect(this.micInputBus);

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
    this.makeupGain.connect(this.lowHpMuffleLP);
    this.lowHpMuffleLP.connect(this.concussionLP);
    this.concussionLP.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    // Apply cached clipping/compression & acoustic settings
    this.applyMicClippingMode(this.currentMicClipping, true);

    // Start continuous ambient & movement beds
    this.startContinuousBeds(ctx);

    this.initialized = true;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
  }

  /**
   * Switches between indoor concrete CQB room acoustics and outdoor open-air
   * early-reflection acoustics smoothly without clicks.
   */
  public setIndoorAcoustic(indoor: boolean): void {
    const next = Boolean(indoor);
    this.isIndoor = next;

    if (
      this.disposed ||
      !this.ctx ||
      !this.initialized ||
      this.ctx.state === 'closed'
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    if (this.indoorReturnGain) {
      this.indoorReturnGain.gain.setTargetAtTime(next ? 0.44 : 0.03, now, 0.14);
    }
    if (this.outdoorReturnGain) {
      this.outdoorReturnGain.gain.setTargetAtTime(next ? 0.03 : 0.28, now, 0.14);
    }
    if (this.roomToneGain) {
      this.roomToneGain.gain.setTargetAtTime(next ? 0.052 : 0.026, now, 0.18);
    }
  }

  /**
   * Smoothly sweeps the master low-pass muffle filter for wounded/concussed audio.
   * amount: 0 (clear) .. 1 (heavily muffled).
   */
  public setLowHpMuffle(amount: number): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
    this.lowHpMuffleAmount = clamped;

    if (
      this.disposed ||
      !this.ctx ||
      !this.initialized ||
      this.ctx.state === 'closed' ||
      !this.lowHpMuffleLP
    ) {
      return;
    }

    const now = this.ctx.currentTime;
    const freq = this.computeLowHpMuffleFreq(clamped);
    this.lowHpMuffleLP.frequency.setTargetAtTime(freq, now, 0.18);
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

    if (!this.ctx || !this.initialized || this.ctx.state === 'closed') {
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

    // Subtle lighting-preset ambient adjustment (slightly more audible buzz at night, softer outdoors)
    if (this.buzzGain) {
      const baseBuzz =
        settings.lightingPreset === 'night_raid'
          ? 0.011
          : settings.lightingPreset === 'harsh_sun'
            ? 0.005
            : 0.008;
      const buzzTarget = this.isIndoor ? baseBuzz : baseBuzz * 0.25;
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
   * supersonic crack + chest-thump low-end transient + resonant mid-body blast +
   * crisp mechanical bolt/slide snap + room slap & reverb tail +
   * delayed brass shell-casing floor tinkle + mic AGC ducking.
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

    // --- Layer 2: Pitch-swept chest thump / muzzle pressure-wave transient ---
    const punchOsc = ctx.createOscillator();
    punchOsc.type = isCarbine ? 'triangle' : 'sine';
    const startFreq = (isCarbine ? 215 : 235) * jitter;
    const endFreq = (isCarbine ? 36 : 48) * jitter;
    const punchDur = isCarbine ? 0.12 : 0.085;

    punchOsc.frequency.setValueAtTime(startFreq, now);
    punchOsc.frequency.exponentialRampToValueAtTime(
      endFreq,
      now + punchDur * 0.72
    );

    const punchEnv = ctx.createGain();
    punchEnv.gain.setValueAtTime(0.001, now);
    punchEnv.gain.linearRampToValueAtTime(isCarbine ? 1.6 : 1.15, now + 0.0016);
    punchEnv.gain.exponentialRampToValueAtTime(0.001, now + punchDur);

    punchOsc.connect(punchEnv);
    punchEnv.connect(shotOut);

    punchOsc.start(now);
    punchOsc.stop(now + punchDur + 0.01);

    // Tight chest-cavity low-end impulse (hits chest-mounted mic diaphragm)
    const chestOsc = ctx.createOscillator();
    chestOsc.type = 'sine';
    chestOsc.frequency.setValueAtTime((isCarbine ? 148 : 165) * jitter, now);
    chestOsc.frequency.exponentialRampToValueAtTime(isCarbine ? 42 : 54, now + 0.036);
    const chestEnv = ctx.createGain();
    chestEnv.gain.setValueAtTime(0.001, now);
    chestEnv.gain.linearRampToValueAtTime(isCarbine ? 1.5 : 1.0, now + 0.0015);
    chestEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
    chestOsc.connect(chestEnv);
    chestEnv.connect(shotOut);
    chestOsc.start(now);
    chestOsc.stop(now + 0.055);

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

    // --- Layer 4: Rich mechanical bolt / slide snap + receiver buffer spring ---
    const actionTime = now + (isCarbine ? 0.011 : 0.015);
    const actionOsc = ctx.createOscillator();
    actionOsc.type = 'triangle';
    actionOsc.frequency.setValueAtTime((isCarbine ? 2650 : 3250) * jitter, actionTime);
    actionOsc.frequency.exponentialRampToValueAtTime(920, actionTime + 0.022);

    const actionEnv = ctx.createGain();
    actionEnv.gain.setValueAtTime(0.001, actionTime);
    actionEnv.gain.linearRampToValueAtTime(isCarbine ? 0.34 : 0.28, actionTime + 0.0015);
    actionEnv.gain.exponentialRampToValueAtTime(0.001, actionTime + 0.028);

    actionOsc.connect(actionEnv);
    actionEnv.connect(shotOut);

    actionOsc.start(actionTime);
    actionOsc.stop(actionTime + 0.032);

    // Secondary bolt-carrier return snap / slide slam transient
    const returnTime = now + (isCarbine ? 0.034 : 0.028);
    const boltNoise = ctx.createBufferSource();
    boltNoise.buffer = this.whiteNoiseBuffer;
    const boltBP = ctx.createBiquadFilter();
    boltBP.type = 'bandpass';
    boltBP.frequency.value = (isCarbine ? 3400 : 4100) * jitter;
    boltBP.Q.value = 3.2;
    const boltEnv = ctx.createGain();
    boltEnv.gain.setValueAtTime(0.001, returnTime);
    boltEnv.gain.linearRampToValueAtTime(isCarbine ? 0.36 : 0.26, returnTime + 0.0015);
    boltEnv.gain.exponentialRampToValueAtTime(0.001, returnTime + 0.02);
    boltNoise.connect(boltBP);
    boltBP.connect(boltEnv);
    boltEnv.connect(shotOut);
    boltNoise.start(returnTime, Math.random() * 1.2, 0.026);

    const springOsc = ctx.createOscillator();
    springOsc.type = 'sine';
    springOsc.frequency.setValueAtTime((isCarbine ? 1680 : 2180) * jitter, returnTime);
    springOsc.frequency.exponentialRampToValueAtTime(
      (isCarbine ? 1240 : 1620) * jitter,
      returnTime + 0.04
    );
    const springEnv = ctx.createGain();
    springEnv.gain.setValueAtTime(0.001, returnTime);
    springEnv.gain.linearRampToValueAtTime(isCarbine ? 0.16 : 0.12, returnTime + 0.002);
    springEnv.gain.exponentialRampToValueAtTime(0.001, returnTime + 0.042);
    springOsc.connect(springEnv);
    springEnv.connect(shotOut);
    springOsc.start(returnTime);
    springOsc.stop(returnTime + 0.048);

    // --- Layer 5: Room reverb send ---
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
    const slapScale = this.isIndoor ? 1.0 : 0.32;
    slapGain.gain.value = (isCarbine ? 0.55 : 0.42) * slapScale;
    crackEnv.connect(slapDelay);
    bodyEnv.connect(slapDelay);
    subEnv.connect(slapDelay);
    slapDelay.connect(slapLP);
    slapLP.connect(slapGain);
    slapGain.connect(this.sfxBus);
    slapGain.connect(this.reverbSendBus);

    // --- Layer 9: Delayed brass shell-casing floor tinkle (~0.38-0.55s) ---
    this.scheduleShellCasingTinkle(ctx, now + 0.38 + Math.random() * 0.17, isCarbine);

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
   * Realistic boot heel-toe crunch/thud + subtle tactical plate-carrier/gear rustle
   * & weapon sling rattle (softer/slower when crouched, heavier/sharper when sprinting).
   */
  public playFootstep(
    isSprinting: boolean,
    isCrouching: boolean,
    outdoor?: boolean
  ): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const isOutdoor = outdoor !== undefined ? Boolean(outdoor) : !this.isIndoor;
    const now = ctx.currentTime;
    const randPitch = 0.85 + Math.random() * 0.3;
    const randFilter = 0.82 + Math.random() * 0.36;

    const intensity = isSprinting ? 0.96 : isCrouching ? 0.24 : 0.58;
    const attack = isCrouching ? 0.014 : isSprinting ? 0.0022 : 0.005;
    const toeDelay = isSprinting ? 0.032 : isCrouching ? 0.072 : 0.048;

    const stepOut = ctx.createGain();
    stepOut.gain.value = intensity;
    stepOut.connect(this.sfxBus);

    // --- Layer 1: Boot heel-strike thud ---
    const heelOsc = ctx.createOscillator();
    heelOsc.type = 'sine';
    heelOsc.frequency.setValueAtTime((isOutdoor ? 105 : 122) * randPitch, now);
    heelOsc.frequency.exponentialRampToValueAtTime(
      (isOutdoor ? 40 : 48) * randPitch,
      now + 0.044
    );

    const heelEnv = ctx.createGain();
    heelEnv.gain.setValueAtTime(0.001, now);
    heelEnv.gain.linearRampToValueAtTime(isOutdoor ? 0.42 : 0.48, now + attack);
    heelEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.058);

    heelOsc.connect(heelEnv);
    heelEnv.connect(stepOut);
    heelOsc.start(now);
    heelOsc.stop(now + 0.064);

    // Low-mid boot sole slap
    const slapSrc = ctx.createBufferSource();
    slapSrc.buffer = this.whiteNoiseBuffer;

    const slapLP = ctx.createBiquadFilter();
    slapLP.type = 'bandpass';
    slapLP.frequency.value = (isOutdoor ? 290 : 355) * randFilter;
    slapLP.Q.value = isOutdoor ? 0.9 : 1.15;

    const slapEnv = ctx.createGain();
    slapEnv.gain.setValueAtTime(0.001, now);
    slapEnv.gain.linearRampToValueAtTime(0.42, now + attack);
    slapEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.052);

    slapSrc.connect(slapLP);
    slapLP.connect(slapEnv);
    slapEnv.connect(stepOut);
    slapSrc.start(now, Math.random() * 1.4, 0.06);

    // --- Layer 2: Toe-off roll & surface gravel/debris crunch ---
    const toeTime = now + toeDelay;
    const gritSrc = ctx.createBufferSource();
    gritSrc.buffer = this.whiteNoiseBuffer;
    gritSrc.playbackRate.value = (isOutdoor ? 0.78 : 0.88) + Math.random() * 0.28;

    const gritBP = ctx.createBiquadFilter();
    gritBP.type = 'bandpass';
    const baseGritFreq = isOutdoor
      ? isSprinting
        ? 1850
        : 1450
      : isSprinting
        ? 2350
        : 1850;
    gritBP.frequency.value = baseGritFreq * randFilter;
    gritBP.Q.value = isOutdoor ? 1.25 : 1.7;

    const gritEnv = ctx.createGain();
    const gritDur = isSprinting ? 0.088 : isCrouching ? 0.082 : 0.072;
    gritEnv.gain.setValueAtTime(0.001, now);
    gritEnv.gain.linearRampToValueAtTime(
      isOutdoor ? 0.34 : 0.26,
      now + attack + 0.005
    );
    gritEnv.gain.exponentialRampToValueAtTime(0.06, now + toeDelay * 0.65);
    gritEnv.gain.linearRampToValueAtTime(
      isOutdoor ? 0.26 : 0.19,
      toeTime + 0.008
    );
    gritEnv.gain.exponentialRampToValueAtTime(0.001, toeTime + gritDur);

    gritSrc.connect(gritBP);
    gritBP.connect(gritEnv);
    gritEnv.connect(stepOut);
    gritSrc.start(now, Math.random() * 1.4, toeDelay + gritDur + 0.02);

    // Extra coarse gravel pebble ticks when outdoors
    if (isOutdoor && !isCrouching) {
      const pebbleCount = isSprinting ? 2 : 1;
      for (let i = 0; i < pebbleCount; i++) {
        const pt = now + 0.015 + i * 0.028 + Math.random() * 0.018;
        this.noiseBurst(
          ctx,
          stepOut,
          pt,
          0.016,
          'bandpass',
          2600 + Math.random() * 1800,
          2.6,
          isSprinting ? 0.22 : 0.12
        );
      }
    }

    // --- Layer 3: Tactical plate-carrier / nylon gear rustle ---
    const gearTime = now + (isSprinting ? 0.008 : 0.018);
    const gearDur = isCrouching ? 0.12 : isSprinting ? 0.075 : 0.095;
    const gearSrc = ctx.createBufferSource();
    gearSrc.buffer = this.whiteNoiseBuffer;

    const gearBP = ctx.createBiquadFilter();
    gearBP.type = 'bandpass';
    gearBP.frequency.setValueAtTime(
      (isSprinting ? 1450 : 1050) * randFilter,
      gearTime
    );
    gearBP.frequency.linearRampToValueAtTime(
      (isSprinting ? 2150 : 1480) * randFilter,
      gearTime + gearDur
    );
    gearBP.Q.value = 1.85;

    const gearEnv = ctx.createGain();
    const gearPeak = isSprinting ? 0.15 : isCrouching ? 0.07 : 0.1;
    gearEnv.gain.setValueAtTime(0.0005, gearTime);
    gearEnv.gain.linearRampToValueAtTime(gearPeak, gearTime + gearDur * 0.35);
    gearEnv.gain.exponentialRampToValueAtTime(0.0005, gearTime + gearDur);

    gearSrc.connect(gearBP);
    gearBP.connect(gearEnv);
    gearEnv.connect(stepOut);
    gearSrc.start(gearTime, Math.random() * 1.4, gearDur + 0.015);

    // --- Layer 4: Subtle weapon sling / buckle metallic rattle ---
    if (!isCrouching && (isSprinting || Math.random() < 0.45)) {
      const slingTime = now + 0.016 + Math.random() * 0.026;
      const slingFreq = 3300 + Math.random() * 1900;
      const slingGain = isSprinting ? 0.055 : 0.028;
      this.toneBurst(
        ctx,
        stepOut,
        slingTime,
        0.022,
        'triangle',
        slingFreq,
        slingFreq * 0.84,
        slingGain
      );
      if (isSprinting) {
        this.toneBurst(
          ctx,
          stepOut,
          slingTime + 0.024,
          0.018,
          'sine',
          slingFreq * 1.24,
          slingFreq * 1.06,
          slingGain * 0.65
        );
      }
    }

    // Subtle room / outdoor reverb send
    const sendGain = ctx.createGain();
    const baseReverb = isSprinting ? 0.2 : isCrouching ? 0.04 : 0.11;
    sendGain.gain.value = isOutdoor ? baseReverb * 0.45 : baseReverb;
    stepOut.connect(sendGain);
    sendGain.connect(this.reverbSendBus);
  }

  /**
   * Crisp mechanical optic/detent click when toggling Focus ADS or cycling optics.
   */
  public playOpticClick(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    // Tactile anodized-aluminum turret detent transient
    this.noiseBurst(ctx, this.sfxBus, now, 0.009, 'highpass', 3600 * jitter, 1.2, 0.34);

    // Primary high-Q mechanical detent ping
    this.playMetallicClick(ctx, now, 4150 * jitter, 0.34, 0.011);
    // Secondary crisp latch settle
    this.playMetallicClick(ctx, now + 0.009, 5550 * jitter, 0.24, 0.009);
    // Subtle housing body tick
    this.toneBurst(ctx, this.sfxBus, now, 0.012, 'triangle', 1480 * jitter, 780, 0.16);
  }

  /**
   * Subtle low-level human breathing foley when sprinting/fatigued or low HP.
   * Internally rate-limited so calling every frame or on events never spams.
   */
  public playBreath(fatigue: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const f = Math.min(1, Math.max(0, Number.isFinite(fatigue) ? fatigue : 0));
    if (f <= 0.05) {
      return;
    }

    const now = ctx.currentTime;
    // Rate-limit: ~1.65s at light fatigue down to ~0.82s at max fatigue
    const minInterval = 1.65 - f * 0.83;
    if (now - this.lastBreathTime < minInterval) {
      return;
    }
    this.lastBreathTime = now;

    const jitter = 0.94 + Math.random() * 0.12;
    const inhaleDur = (0.28 - f * 0.07) * jitter;
    const pauseDur = 0.065 - f * 0.025;
    const exhaleDur = (0.38 - f * 0.08) * jitter;
    const peak = 0.025 + f * 0.055;

    // Phase 1: Soft nasal/mouth inhale
    const inSrc = ctx.createBufferSource();
    inSrc.buffer = this.whiteNoiseBuffer;
    const inBP = ctx.createBiquadFilter();
    inBP.type = 'bandpass';
    inBP.frequency.setValueAtTime(1120 * jitter, now);
    inBP.frequency.linearRampToValueAtTime(1380 * jitter, now + inhaleDur);
    inBP.Q.value = 2.6;

    const inEnv = ctx.createGain();
    inEnv.gain.setValueAtTime(0.0001, now);
    inEnv.gain.linearRampToValueAtTime(peak * 0.72, now + inhaleDur * 0.45);
    inEnv.gain.exponentialRampToValueAtTime(0.0001, now + inhaleDur);

    inSrc.connect(inBP);
    inBP.connect(inEnv);
    inEnv.connect(this.sfxBus);
    inSrc.start(now, Math.random() * 1.2, inhaleDur + 0.02);

    // Phase 2: Warmer, slightly heavier exhale
    const exStart = now + inhaleDur + pauseDur;
    const exSrc = ctx.createBufferSource();
    exSrc.buffer = this.whiteNoiseBuffer;
    const exBP = ctx.createBiquadFilter();
    exBP.type = 'bandpass';
    exBP.frequency.setValueAtTime(840 * jitter, exStart);
    exBP.frequency.exponentialRampToValueAtTime(580 * jitter, exStart + exhaleDur);
    exBP.Q.value = 2.1;

    const exEnv = ctx.createGain();
    exEnv.gain.setValueAtTime(0.0001, exStart);
    exEnv.gain.linearRampToValueAtTime(peak, exStart + exhaleDur * 0.25);
    exEnv.gain.exponentialRampToValueAtTime(0.0001, exStart + exhaleDur);

    exSrc.connect(exBP);
    exBP.connect(exEnv);
    exEnv.connect(this.sfxBus);
    exSrc.start(exStart, Math.random() * 1.2, exhaleDur + 0.02);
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
      this.indoorConvolver,
      this.outdoorConvolver,
      this.indoorReturnGain,
      this.outdoorReturnGain,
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
      this.lowHpMuffleLP,
      this.concussionLP,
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
    this.indoorConvolver = null;
    this.outdoorConvolver = null;
    this.indoorReturnGain = null;
    this.outdoorReturnGain = null;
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
    this.lowHpMuffleLP = null;
    this.concussionLP = null;
    this.masterGain = null;
    this.analyser = null;
    this.roomToneGain = null;
    this.buzzGain = null;
    this.rustleFilter = null;
    this.rustleGain = null;
    this.breathFilter = null;
    this.breathGain = null;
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
  // Ordnance audio suite (Frag, Flashbang, C4)
  // ---------------------------------------------------------------------------

  /**
   * Metallic cotter-pin pull scrape + pull-ring snap + striker spoon spring ping.
   */
  public playPinPull(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    // 1. Metallic pin friction scrape through fuse bore
    const scrapeSrc = ctx.createBufferSource();
    scrapeSrc.buffer = this.whiteNoiseBuffer;
    const scrapeBP = ctx.createBiquadFilter();
    scrapeBP.type = 'bandpass';
    scrapeBP.frequency.setValueAtTime(2150 * jitter, now);
    scrapeBP.frequency.linearRampToValueAtTime(3850 * jitter, now + 0.062);
    scrapeBP.Q.value = 3.6;
    const scrapeEnv = ctx.createGain();
    scrapeEnv.gain.setValueAtTime(0.0005, now);
    scrapeEnv.gain.linearRampToValueAtTime(0.32, now + 0.015);
    scrapeEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.068);
    scrapeSrc.connect(scrapeBP);
    scrapeBP.connect(scrapeEnv);
    scrapeEnv.connect(this.sfxBus);
    scrapeSrc.start(now, Math.random() * 1.2, 0.08);

    // 2. Crisp pull-ring snap clear of the pin
    const snapTime = now + 0.056;
    this.playMetallicClick(ctx, snapTime, 3450 * jitter, 0.42, 0.016);
    this.playMetallicClick(ctx, snapTime + 0.008, 5150 * jitter, 0.28, 0.012);

    // 3. Striker spoon lever spring ping
    const pingTime = now + 0.095;
    const pingPartials: ReadonlyArray<{ freq: number; gain: number; dur: number }> = [
      { freq: 4320 * jitter, gain: 0.22, dur: 0.11 },
      { freq: 6180 * jitter, gain: 0.14, dur: 0.075 },
    ];
    for (const p of pingPartials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, pingTime);
      osc.frequency.exponentialRampToValueAtTime(p.freq * 0.96, pingTime + p.dur);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, pingTime);
      env.gain.linearRampToValueAtTime(p.gain, pingTime + 0.0015);
      env.gain.exponentialRampToValueAtTime(0.0001, pingTime + p.dur);
      osc.connect(env);
      env.connect(this.sfxBus);
      osc.start(pingTime);
      osc.stop(pingTime + p.dur + 0.01);
    }
  }

  /**
   * Short hollow metallic grenade canister clink scaled by impact intensity (0..1).
   */
  public playGrenadeBounce(intensity: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const level = Math.min(
      1.0,
      Math.max(0.05, Number.isFinite(intensity) ? intensity : 0.5)
    );
    const now = ctx.currentTime;
    const jitter = 0.92 + Math.random() * 0.16;

    const out = ctx.createGain();
    out.gain.value = 0.22 + level * 0.68;
    out.connect(this.sfxBus);

    // Concrete/floor impact transient
    this.toneBurst(ctx, out, now, 0.028, 'triangle', 220 * jitter, 75, 0.42);
    this.noiseBurst(ctx, out, now, 0.018, 'bandpass', 2400 * jitter, 1.8, 0.35);

    // Hollow cast-iron / aluminum canister partials
    const partials: ReadonlyArray<{ freq: number; gain: number; dur: number }> = [
      { freq: 1180, gain: 0.34, dur: 0.13 },
      { freq: 1960, gain: 0.28, dur: 0.105 },
      { freq: 3140, gain: 0.2, dur: 0.082 },
      { freq: 4480, gain: 0.12, dur: 0.058 },
    ];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const f = p.freq * jitter * (0.98 + Math.random() * 0.04);
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.94, now + p.dur);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(p.gain, now + 0.0012);
      env.gain.exponentialRampToValueAtTime(0.0001, now + p.dur);

      osc.connect(env);
      env.connect(out);
      osc.start(now);
      osc.stop(now + p.dur + 0.01);
    }

    // Subtle room reflection
    const send = ctx.createGain();
    send.gain.value = 0.24 * level;
    out.connect(send);
    send.connect(this.reverbSendBus);
  }

  /**
   * Massive multi-layered M67 fragmentation grenade detonation:
   * pressure-wave sub-bass drop, sharp high-SPL crack transient, filtered blast roar,
   * falling concrete/gravel debris rattle, and momentary bodycam mic AGC ducking.
   */
  public playFragExplosion(distMeters: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const d = Math.max(0.5, Number.isFinite(distMeters) ? distMeters : 8);
    const delay = Math.min(0.32, d / 343);
    const t = ctx.currentTime + delay;
    const proximity = Math.min(1.0, Math.max(0.1, 1 / (1 + d * 0.055)));
    const jitter = 0.93 + Math.random() * 0.14;

    // Distance air-absorption lowpass
    const distLP = ctx.createBiquadFilter();
    distLP.type = 'lowpass';
    distLP.frequency.value = Math.max(900, 12000 / (1 + d * 0.07));
    distLP.Q.value = 0.55;

    const blastOut = ctx.createGain();
    blastOut.gain.value = 0.45 + proximity * 1.45;
    distLP.connect(blastOut);
    blastOut.connect(this.sfxBus);

    // Heavy room/outdoor reverb send
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.85 + proximity * 0.65;
    blastOut.connect(reverbSend);
    reverbSend.connect(this.reverbSendBus);

    // 1. Pressure-wave sub-bass drop
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(118 * jitter, t);
    subOsc.frequency.exponentialRampToValueAtTime(22, t + 0.62);
    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.001, t);
    subEnv.gain.linearRampToValueAtTime(2.4, t + 0.004);
    subEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.72);
    subOsc.connect(subEnv);
    subEnv.connect(distLP);
    subOsc.start(t);
    subOsc.stop(t + 0.75);

    // Punchy chest shockwave transient
    this.toneBurst(ctx, distLP, t, 0.22, 'triangle', 185 * jitter, 34, 1.65);

    // 2. Sharp high-SPL detonation crack transient
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = this.whiteNoiseBuffer;
    const crackHP = ctx.createBiquadFilter();
    crackHP.type = 'highpass';
    crackHP.frequency.value = 1400 * jitter;
    const crackEnv = ctx.createGain();
    crackEnv.gain.setValueAtTime(0.001, t);
    crackEnv.gain.linearRampToValueAtTime(2.3, t + 0.0015);
    crackEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
    crackSrc.connect(crackHP);
    crackHP.connect(crackEnv);
    crackEnv.connect(distLP);
    crackSrc.start(t, Math.random() * 1.0, 0.1);

    // 3. Filtered blast roar sweeping downward
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
    const roarLP = ctx.createBiquadFilter();
    roarLP.type = 'lowpass';
    roarLP.frequency.setValueAtTime(2200 * jitter, t);
    roarLP.frequency.exponentialRampToValueAtTime(185, t + 1.15);
    roarLP.Q.value = 0.85;
    const roarEnv = ctx.createGain();
    roarEnv.gain.setValueAtTime(0.001, t);
    roarEnv.gain.linearRampToValueAtTime(2.1, t + 0.012);
    roarEnv.gain.exponentialRampToValueAtTime(0.001, t + 1.25);
    roarSrc.connect(roarLP);
    roarLP.connect(roarEnv);
    roarEnv.connect(distLP);
    roarSrc.start(t, Math.random() * 1.2, 1.32);

    // 4. Falling concrete / gravel / shrapnel debris rattle
    const debrisCount = Math.round(9 + proximity * 7);
    for (let i = 0; i < debrisCount; i++) {
      const dtOffset = 0.22 + Math.pow(Math.random(), 1.35) * 1.35;
      const dTime = t + dtOffset;
      const dGain = (0.08 + Math.random() * 0.22) * proximity;
      const dFreq = 1600 + Math.random() * 3400;
      this.noiseBurst(
        ctx,
        blastOut,
        dTime,
        0.018 + Math.random() * 0.025,
        'bandpass',
        dFreq,
        2.4,
        dGain
      );
      if (i % 4 === 0) {
        // Occasional small metallic shrapnel/gravel tick
        this.toneBurst(
          ctx,
          blastOut,
          dTime,
          0.025,
          'triangle',
          2800 + Math.random() * 2200,
          1200,
          dGain * 0.45
        );
      }
    }

    // 5. Momentary bodycam mic AGC ducking
    this.duckAmbience(ctx, t, 0.75 + proximity * 0.65);
    this.triggerMicPump(ctx, t, Math.max(0.18, 0.55 - proximity * 0.35), 0.7 + proximity * 0.6);
  }

  /**
   * M84 Flashbang detonation:
   * sharp high-SPL magnesium crack + realistic high-pitched tinnitus ear-ringing
   * (~4.8kHz-5.6kHz subtle sine) + temporary master low-pass muffling proportional
   * to flashIntensity (0..1), recovering smoothly over 3-5 seconds.
   */
  public playFlashbang(distMeters: number, flashIntensity: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const d = Math.max(0.5, Number.isFinite(distMeters) ? distMeters : 6);
    const flash = Math.min(
      1.0,
      Math.max(0, Number.isFinite(flashIntensity) ? flashIntensity : 0)
    );
    const delay = Math.min(0.25, d / 343);
    const t = ctx.currentTime + delay;
    const proximity = Math.min(1.0, Math.max(0.12, 1 / (1 + d * 0.065)));
    const jitter = 0.96 + Math.random() * 0.08;

    const bangOut = ctx.createGain();
    bangOut.gain.value = 0.55 + proximity * 1.25;
    bangOut.connect(this.sfxBus);

    // 1. Blindingly sharp high-SPL magnesium crack
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = this.whiteNoiseBuffer;
    const crackHP = ctx.createBiquadFilter();
    crackHP.type = 'highpass';
    crackHP.frequency.value = 1900 * jitter;
    const crackPeak = ctx.createBiquadFilter();
    crackPeak.type = 'peaking';
    crackPeak.frequency.value = 4200 * jitter;
    crackPeak.Q.value = 1.4;
    crackPeak.gain.value = 10;
    const crackEnv = ctx.createGain();
    crackEnv.gain.setValueAtTime(0.001, t);
    crackEnv.gain.linearRampToValueAtTime(2.6, t + 0.001);
    crackEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    crackSrc.connect(crackHP);
    crackHP.connect(crackPeak);
    crackPeak.connect(crackEnv);
    crackEnv.connect(bangOut);
    crackSrc.start(t, Math.random() * 1.1, 0.16);

    // Tight overpressure canister pop
    this.toneBurst(ctx, bangOut, t, 0.14, 'triangle', 210 * jitter, 42, 1.55);
    this.noiseBurst(ctx, bangOut, t, 0.24, 'bandpass', 1100 * jitter, 0.9, 1.3);

    // Harsh room reverb splash
    const send = ctx.createGain();
    send.gain.value = 0.95;
    bangOut.connect(send);
    send.connect(this.reverbSendBus);

    // Mic AGC ducking
    this.duckAmbience(ctx, t, 0.8 + flash * 1.2);
    this.triggerMicPump(ctx, t, Math.max(0.16, 0.52 - proximity * 0.32), 0.75 + flash * 0.65);

    // 2. High-pitched tinnitus ear-ringing (~4.8kHz-5.6kHz) routed post-muffle
    // so it stays piercing while the world around the player is muffled.
    if (flash > 0.05 && this.masterGain) {
      const recoverySec = 3.0 + flash * 2.0; // 3-5 seconds smooth recovery
      const baseRingFreq = 4850 + Math.random() * 680; // ~4.85kHz-5.53kHz
      const peakGain = 0.012 + flash * 0.044;

      const ringGain = ctx.createGain();
      ringGain.gain.setValueAtTime(0.0001, t);
      ringGain.gain.linearRampToValueAtTime(peakGain, t + 0.09);
      ringGain.gain.setValueAtTime(peakGain, t + 0.45 + flash * 0.65);
      ringGain.gain.exponentialRampToValueAtTime(0.0001, t + recoverySec);

      const osc1 = ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(baseRingFreq, t);
      osc1.frequency.linearRampToValueAtTime(baseRingFreq * 0.992, t + recoverySec);

      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(baseRingFreq + 112, t);
      const osc2Gain = ctx.createGain();
      osc2Gain.gain.value = 0.32;

      osc1.connect(ringGain);
      osc2.connect(osc2Gain);
      osc2Gain.connect(ringGain);
      ringGain.connect(this.masterGain);

      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + recoverySec + 0.05);
      osc2.stop(t + recoverySec + 0.05);

      // 3. Temporary master low-pass muffling proportional to flashIntensity
      if (this.concussionLP) {
        const fp = this.concussionLP.frequency;
        const muffleFloor = Math.max(360, 16000 * Math.pow(360 / 16000, flash));
        const holdEnd = t + 0.4 + flash * 0.6;
        fp.cancelScheduledValues(t);
        fp.setValueAtTime(Math.max(360, Math.min(16000, fp.value)), t);
        fp.exponentialRampToValueAtTime(muffleFloor, t + 0.035);
        fp.setValueAtTime(muffleFloor, holdEnd);
        fp.exponentialRampToValueAtTime(16000, t + recoverySec);
      }
    }
  }

  /**
   * Breaching C4 charge plant: heavy putty/velcro slap + crisp electronic arming double-beep.
   */
  public playC4Plant(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;

    // 1. Heavy malleable C4 putty block slap onto surface
    this.toneBurst(ctx, this.sfxBus, now, 0.075, 'sine', 165, 52, 0.72);
    this.noiseBurst(ctx, this.sfxBus, now, 0.055, 'bandpass', 620, 1.0, 0.48);

    // 2. Tactical velcro / adhesive strap press-down
    const velcroTime = now + 0.045;
    const velcroSrc = ctx.createBufferSource();
    velcroSrc.buffer = this.whiteNoiseBuffer;
    const velcroBP = ctx.createBiquadFilter();
    velcroBP.type = 'bandpass';
    velcroBP.frequency.setValueAtTime(1550, velcroTime);
    velcroBP.frequency.linearRampToValueAtTime(2950, velcroTime + 0.075);
    velcroBP.Q.value = 1.9;
    const velcroEnv = ctx.createGain();
    velcroEnv.gain.setValueAtTime(0.0005, velcroTime);
    velcroEnv.gain.linearRampToValueAtTime(0.28, velcroTime + 0.015);
    velcroEnv.gain.exponentialRampToValueAtTime(0.0005, velcroTime + 0.085);
    velcroSrc.connect(velcroBP);
    velcroBP.connect(velcroEnv);
    velcroEnv.connect(this.sfxBus);
    velcroSrc.start(velcroTime, Math.random() * 1.2, 0.1);

    // 3. Tactile detonator switch click + crisp electronic arming double-beep
    this.playMetallicClick(ctx, now + 0.145, 3600, 0.24, 0.012);

    const beeps: ReadonlyArray<{ offset: number; freq: number }> = [
      { offset: 0.175, freq: 2880 },
      { offset: 0.295, freq: 3420 },
    ];
    for (const b of beeps) {
      const bt = now + b.offset;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(b.freq, bt);

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = b.freq;
      bp.Q.value = 3.2;

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, bt);
      env.gain.linearRampToValueAtTime(0.22, bt + 0.003);
      env.gain.setValueAtTime(0.22, bt + 0.052);
      env.gain.exponentialRampToValueAtTime(0.0001, bt + 0.068);

      osc.connect(bp);
      bp.connect(env);
      env.connect(this.sfxBus);
      osc.start(bt);
      osc.stop(bt + 0.075);
    }
  }

  /**
   * M57 C4 firing device (clacker) crisp mechanical squeeze-and-release double-click.
   */
  public playC4Clacker(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const jitter = 0.97 + Math.random() * 0.06;

    // Click 1: firm handle squeeze detent
    this.playMetallicClick(ctx, now, 2950 * jitter, 0.45, 0.015);
    this.toneBurst(ctx, this.sfxBus, now, 0.016, 'triangle', 1420 * jitter, 640, 0.28);
    this.noiseBurst(ctx, this.sfxBus, now, 0.012, 'highpass', 3200, 1.1, 0.38);

    // Click 2: sharper spring-loaded firing impulse snap
    const snapTime = now + 0.068;
    this.playMetallicClick(ctx, snapTime, 3920 * jitter, 0.54, 0.018);
    this.playMetallicClick(ctx, snapTime + 0.006, 5350 * jitter, 0.32, 0.014);
    this.noiseBurst(ctx, this.sfxBus, snapTime, 0.014, 'highpass', 3800, 1.3, 0.46);
  }

  /**
   * Heavy C4 breaching charge detonation:
   * deep breaching concussion overpressure + extended structural rumble +
   * heavy concrete/rebar debris shower + aggressive bodycam mic AGC ducking.
   */
  public playC4Explosion(distMeters: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const d = Math.max(0.5, Number.isFinite(distMeters) ? distMeters : 10);
    const delay = Math.min(0.35, d / 343);
    const t = ctx.currentTime + delay;
    const proximity = Math.min(1.0, Math.max(0.12, 1 / (1 + d * 0.045)));
    const jitter = 0.94 + Math.random() * 0.12;

    const distLP = ctx.createBiquadFilter();
    distLP.type = 'lowpass';
    distLP.frequency.value = Math.max(750, 11500 / (1 + d * 0.06));
    distLP.Q.value = 0.6;

    const c4Out = ctx.createGain();
    c4Out.gain.value = 0.6 + proximity * 1.65;
    distLP.connect(c4Out);
    c4Out.connect(this.sfxBus);

    // Massive reverb send
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 1.05 + proximity * 0.75;
    c4Out.connect(reverbSend);
    reverbSend.connect(this.reverbSendBus);

    // 1. Deep heavy breaching concussion sub-drop
    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(92 * jitter, t);
    subOsc.frequency.exponentialRampToValueAtTime(18, t + 0.88);
    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.001, t);
    subEnv.gain.linearRampToValueAtTime(2.8, t + 0.005);
    subEnv.gain.exponentialRampToValueAtTime(0.001, t + 1.05);
    subOsc.connect(subEnv);
    subEnv.connect(distLP);
    subOsc.start(t);
    subOsc.stop(t + 1.1);

    // Secondary chest/structural thump wave
    this.toneBurst(ctx, distLP, t, 0.35, 'triangle', 145 * jitter, 26, 2.0);

    // 2. Brutal high-SPL breaching crack
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = this.whiteNoiseBuffer;
    const crackHP = ctx.createBiquadFilter();
    crackHP.type = 'highpass';
    crackHP.frequency.value = 1100 * jitter;
    const crackEnv = ctx.createGain();
    crackEnv.gain.setValueAtTime(0.001, t);
    crackEnv.gain.linearRampToValueAtTime(2.5, t + 0.002);
    crackEnv.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    crackSrc.connect(crackHP);
    crackHP.connect(crackEnv);
    crackEnv.connect(distLP);
    crackSrc.start(t, Math.random() * 1.0, 0.14);

    // 3. Concrete wall-blowout mid-low roar
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
    const roarLP = ctx.createBiquadFilter();
    roarLP.type = 'lowpass';
    roarLP.frequency.setValueAtTime(1650 * jitter, t);
    roarLP.frequency.exponentialRampToValueAtTime(140, t + 1.55);
    roarLP.Q.value = 0.9;
    const roarEnv = ctx.createGain();
    roarEnv.gain.setValueAtTime(0.001, t);
    roarEnv.gain.linearRampToValueAtTime(2.3, t + 0.015);
    roarEnv.gain.exponentialRampToValueAtTime(0.001, t + 1.65);
    roarSrc.connect(roarLP);
    roarLP.connect(roarEnv);
    roarEnv.connect(distLP);
    roarSrc.start(t, Math.random() * 1.0, 1.75);

    // 4. Extended structural concrete rumble
    const rumbleSrc = ctx.createBufferSource();
    rumbleSrc.buffer = this.pinkNoiseBuffer ?? this.whiteNoiseBuffer;
    const rumbleLP = ctx.createBiquadFilter();
    rumbleLP.type = 'lowpass';
    rumbleLP.frequency.value = 190;
    rumbleLP.Q.value = 0.8;
    const rumbleEnv = ctx.createGain();
    rumbleEnv.gain.setValueAtTime(0.001, t + 0.04);
    rumbleEnv.gain.linearRampToValueAtTime(1.5, t + 0.18);
    rumbleEnv.gain.exponentialRampToValueAtTime(0.001, t + 2.2);
    rumbleSrc.connect(rumbleLP);
    rumbleLP.connect(rumbleEnv);
    rumbleEnv.connect(distLP);
    rumbleSrc.start(t + 0.04, Math.random() * 1.0, 2.25);

    // 5. Heavy debris & plaster/rebar shower
    const debrisCount = Math.round(14 + proximity * 10);
    for (let i = 0; i < debrisCount; i++) {
      const dtOffset = 0.28 + Math.pow(Math.random(), 1.25) * 1.95;
      const dTime = t + dtOffset;
      const dGain = (0.1 + Math.random() * 0.28) * proximity;
      const dFreq = 900 + Math.random() * 3200;
      this.noiseBurst(
        ctx,
        c4Out,
        dTime,
        0.024 + Math.random() * 0.04,
        'bandpass',
        dFreq,
        1.9,
        dGain
      );
      if (i % 5 === 0) {
        // Heavier concrete chunk thud
        this.toneBurst(
          ctx,
          c4Out,
          dTime,
          0.065,
          'sine',
          130 + Math.random() * 60,
          42,
          dGain * 0.9
        );
      } else if (i % 7 === 0) {
        // Metallic rebar / ducting ping
        this.toneBurst(
          ctx,
          c4Out,
          dTime,
          0.055,
          'triangle',
          2100 + Math.random() * 1800,
          1450,
          dGain * 0.45
        );
      }
    }

    // 6. Aggressive bodycam mic AGC ducking
    this.duckAmbience(ctx, t, 1.0 + proximity * 0.85);
    this.triggerMicPump(ctx, t, Math.max(0.14, 0.48 - proximity * 0.34), 0.95 + proximity * 0.75);
  }

  /**
   * Authentic short Motorola / police trunked radio squelch chirp:
   * brief dual-tone talk-permit beep followed by a crisp 45ms bandpass static tail.
   */
  public playRadioChirp(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const jitter = 0.985 + Math.random() * 0.03;

    // Shoulder-mic narrowband radio EQ wrapper (700Hz - 3.2kHz)
    const radioBP = ctx.createBiquadFilter();
    radioBP.type = 'bandpass';
    radioBP.frequency.value = 1750;
    radioBP.Q.value = 1.15;

    const radioOut = ctx.createGain();
    radioOut.gain.value = 0.32;
    radioBP.connect(radioOut);
    radioOut.connect(this.sfxBus);

    // Dual-tone trunked radio chirp (two tight contiguous tones)
    const tone1 = ctx.createOscillator();
    tone1.type = 'sine';
    tone1.frequency.setValueAtTime(1480 * jitter, now);
    const env1 = ctx.createGain();
    env1.gain.setValueAtTime(0.001, now);
    env1.gain.linearRampToValueAtTime(0.68, now + 0.003);
    env1.gain.setValueAtTime(0.65, now + 0.026);
    env1.gain.exponentialRampToValueAtTime(0.001, now + 0.032);
    tone1.connect(env1);
    env1.connect(radioBP);
    tone1.start(now);
    tone1.stop(now + 0.036);

    const t2 = now + 0.032;
    const tone2 = ctx.createOscillator();
    tone2.type = 'sine';
    tone2.frequency.setValueAtTime(1975 * jitter, t2);
    const env2 = ctx.createGain();
    env2.gain.setValueAtTime(0.001, t2);
    env2.gain.linearRampToValueAtTime(0.74, t2 + 0.003);
    env2.gain.setValueAtTime(0.7, t2 + 0.028);
    env2.gain.exponentialRampToValueAtTime(0.001, t2 + 0.036);
    tone2.connect(env2);
    env2.connect(radioBP);
    tone2.start(t2);
    tone2.stop(t2 + 0.04);

    // 45ms bandpass radio squelch static tail
    const staticStart = t2 + 0.032;
    const staticDur = 0.045;
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.whiteNoiseBuffer;
    const staticBP = ctx.createBiquadFilter();
    staticBP.type = 'bandpass';
    staticBP.frequency.value = 1900 * jitter;
    staticBP.Q.value = 2.1;
    const staticEnv = ctx.createGain();
    staticEnv.gain.setValueAtTime(0.001, staticStart);
    staticEnv.gain.linearRampToValueAtTime(0.46, staticStart + 0.004);
    staticEnv.gain.setValueAtTime(0.42, staticStart + staticDur - 0.008);
    staticEnv.gain.exponentialRampToValueAtTime(0.001, staticStart + staticDur);
    noiseSrc.connect(staticBP);
    staticBP.connect(staticEnv);
    staticEnv.connect(radioOut);
    noiseSrc.start(staticStart, Math.random() * 1.2, staticDur + 0.01);
  }

  /**
   * Tactile canvas duffel bag & zipper rustle paired with a crisp tactical confirmation chime.
   */
  public playLootGrab(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    const lootOut = ctx.createGain();
    lootOut.gain.value = 0.52;
    lootOut.connect(this.sfxBus);

    // Layer 1: Heavy canvas duffel bag grab / fabric rustle
    const bagSrc = ctx.createBufferSource();
    bagSrc.buffer = this.whiteNoiseBuffer;
    const bagBP = ctx.createBiquadFilter();
    bagBP.type = 'bandpass';
    bagBP.frequency.setValueAtTime(860 * jitter, now);
    bagBP.frequency.linearRampToValueAtTime(1420 * jitter, now + 0.14);
    bagBP.Q.value = 1.4;
    const bagEnv = ctx.createGain();
    bagEnv.gain.setValueAtTime(0.001, now);
    bagEnv.gain.linearRampToValueAtTime(0.55, now + 0.025);
    bagEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    bagSrc.connect(bagBP);
    bagBP.connect(bagEnv);
    bagEnv.connect(lootOut);
    bagSrc.start(now, Math.random() * 1.2, 0.18);

    // Layer 2: Crisp metal zipper pull sweep
    const zipStart = now + 0.035;
    const zipSrc = ctx.createBufferSource();
    zipSrc.buffer = this.whiteNoiseBuffer;
    const zipBP = ctx.createBiquadFilter();
    zipBP.type = 'bandpass';
    zipBP.frequency.setValueAtTime(2400 * jitter, zipStart);
    zipBP.frequency.exponentialRampToValueAtTime(4600 * jitter, zipStart + 0.095);
    zipBP.Q.value = 3.6;
    const zipEnv = ctx.createGain();
    zipEnv.gain.setValueAtTime(0.001, zipStart);
    zipEnv.gain.linearRampToValueAtTime(0.42, zipStart + 0.012);
    zipEnv.gain.exponentialRampToValueAtTime(0.001, zipStart + 0.105);
    zipSrc.connect(zipBP);
    zipBP.connect(zipEnv);
    zipEnv.connect(lootOut);
    zipSrc.start(zipStart, Math.random() * 1.2, 0.12);

    // Subtle metallic clasp tick
    this.playMetallicClick(ctx, zipStart + 0.085, 3650 * jitter, 0.22, 0.014);

    // Layer 3: Crisp ascending tactical confirmation chime
    const chimeT = now + 0.09;
    this.toneBurst(ctx, lootOut, chimeT, 0.08, 'sine', 880, 880, 0.24);
    this.toneBurst(ctx, lootOut, chimeT + 0.065, 0.14, 'sine', 1318.5, 1318.5, 0.28);
    this.toneBurst(ctx, lootOut, chimeT + 0.065, 0.11, 'triangle', 2637, 2637, 0.08);
  }

  /**
   * Clean two-tone tactical objective / heist extraction secured tone.
   */
  public playExtractSuccess(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus) {
      return;
    }

    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = 0.34;
    out.connect(this.sfxBus);
    if (this.reverbSendBus) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.18;
      out.connect(revSend);
      revSend.connect(this.reverbSendBus);
    }

    // Tone 1: clean lower tactical confirmation note (E5 + soft octave overtone)
    const t1 = now;
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, t1);
    const env1 = ctx.createGain();
    env1.gain.setValueAtTime(0.001, t1);
    env1.gain.linearRampToValueAtTime(0.55, t1 + 0.008);
    env1.gain.setValueAtTime(0.48, t1 + 0.085);
    env1.gain.exponentialRampToValueAtTime(0.001, t1 + 0.14);
    osc1.connect(env1);
    env1.connect(out);
    osc1.start(t1);
    osc1.stop(t1 + 0.15);

    this.toneBurst(ctx, out, t1, 0.11, 'triangle', 1318.5, 1318.5, 0.14);

    // Tone 2: clean resolved fifth/octave tactical secured note (B5 + soft harmonic)
    const t2 = now + 0.125;
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(987.77, t2);
    const env2 = ctx.createGain();
    env2.gain.setValueAtTime(0.001, t2);
    env2.gain.linearRampToValueAtTime(0.64, t2 + 0.008);
    env2.gain.setValueAtTime(0.56, t2 + 0.14);
    env2.gain.exponentialRampToValueAtTime(0.001, t2 + 0.34);
    osc2.connect(env2);
    env2.connect(out);
    osc2.start(t2);
    osc2.stop(t2 + 0.36);

    this.toneBurst(ctx, out, t2, 0.24, 'triangle', 1975.5, 1975.5, 0.12);
  }

  /**
   * Subtle, atmospheric distant police / building alarm siren sweep
   * (low volume, low-pass filtered so it feels distant and cinematic).
   */
  public playAlarmPulse(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus) {
      return;
    }

    const now = ctx.currentTime;
    const dur = 1.15;

    // Distant air-absorption low-pass filter
    const distantLP = ctx.createBiquadFilter();
    distantLP.type = 'lowpass';
    distantLP.frequency.value = 1050;
    distantLP.Q.value = 0.7;

    const alarmOut = ctx.createGain();
    alarmOut.gain.setValueAtTime(0.0005, now);
    alarmOut.gain.linearRampToValueAtTime(0.075, now + 0.18);
    alarmOut.gain.setValueAtTime(0.072, now + dur * 0.65);
    alarmOut.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    distantLP.connect(alarmOut);
    alarmOut.connect(this.sfxBus);

    // Soft reverb send for distant urban/corridor echo
    if (this.reverbSendBus) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.45;
      alarmOut.connect(revSend);
      revSend.connect(this.reverbSendBus);
    }

    // Dual slightly detuned oscillators for atmospheric distant siren wail
    const oscA = ctx.createOscillator();
    oscA.type = 'sine';
    oscA.frequency.setValueAtTime(510, now);
    oscA.frequency.exponentialRampToValueAtTime(790, now + dur * 0.48);
    oscA.frequency.exponentialRampToValueAtTime(525, now + dur);

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.setValueAtTime(514, now);
    oscB.frequency.exponentialRampToValueAtTime(796, now + dur * 0.48);
    oscB.frequency.exponentialRampToValueAtTime(529, now + dur);

    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.32;

    oscA.connect(distantLP);
    oscB.connect(oscBGain);
    oscBGain.connect(distantLP);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + dur + 0.04);
    oscB.stop(now + dur + 0.04);
  }

  /**
   * Eerie guttural zombie vocal-tract formant moan (85–155 Hz sawtooth through
   * dual vocal-tract bandpass filters + raspy breath noise, distance-attenuated).
   */
  public playZombieGroan(distMeters: number): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const dist = Number.isFinite(distMeters) ? Math.max(0.5, distMeters) : 12;
    const atten = Math.min(1, 1 / (1 + Math.pow(dist / 9, 1.35)));
    if (atten < 0.03) {
      return;
    }

    const now = ctx.currentTime;
    const dur = 0.72 + Math.random() * 0.52;
    const baseFreq = 85 + Math.random() * 70; // 85..155 Hz

    // Air-absorption low-pass darkens distant groans
    const distLP = ctx.createBiquadFilter();
    distLP.type = 'lowpass';
    distLP.frequency.value = Math.max(620, 2500 * Math.pow(atten, 0.55));
    distLP.Q.value = 0.7;

    const out = ctx.createGain();
    out.gain.value = 0.56 * atten;
    distLP.connect(out);
    out.connect(this.sfxBus);

    if (this.reverbSendBus) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.25 + (1 - atten) * 0.45;
      out.connect(revSend);
      revSend.connect(this.reverbSendBus);
    }

    // Glottal sawtooth source with eerie downward slump & ragged vibrato
    const glottis = ctx.createOscillator();
    glottis.type = 'sawtooth';
    glottis.frequency.setValueAtTime(baseFreq * (1.04 + Math.random() * 0.06), now);
    glottis.frequency.exponentialRampToValueAtTime(baseFreq * 0.84, now + dur);

    const vibLfo = ctx.createOscillator();
    vibLfo.type = 'sine';
    vibLfo.frequency.value = 5.2 + Math.random() * 3.4;
    const vibDepth = ctx.createGain();
    vibDepth.gain.value = 4.5 + Math.random() * 3.5;
    vibLfo.connect(vibDepth);
    vibDepth.connect(glottis.frequency);

    // Vocal envelope (slow guttural swell then fading rasp)
    const voiceEnv = ctx.createGain();
    voiceEnv.gain.setValueAtTime(0.001, now);
    voiceEnv.gain.linearRampToValueAtTime(0.9, now + dur * 0.24);
    voiceEnv.gain.setValueAtTime(0.75, now + dur * 0.56);
    voiceEnv.gain.exponentialRampToValueAtTime(0.001, now + dur);

    // Dual parallel vocal-tract formant bandpass filters (F1 throat + F2 pharynx)
    const formant1 = ctx.createBiquadFilter();
    formant1.type = 'bandpass';
    formant1.frequency.setValueAtTime(340 + Math.random() * 110, now);
    formant1.frequency.linearRampToValueAtTime(260 + Math.random() * 60, now + dur);
    formant1.Q.value = 4.2;

    const formant2 = ctx.createBiquadFilter();
    formant2.type = 'bandpass';
    formant2.frequency.setValueAtTime(940 + Math.random() * 280, now);
    formant2.frequency.linearRampToValueAtTime(760 + Math.random() * 180, now + dur);
    formant2.Q.value = 5.0;

    const f2Gain = ctx.createGain();
    f2Gain.gain.value = 0.65;

    glottis.connect(voiceEnv);
    voiceEnv.connect(formant1);
    voiceEnv.connect(formant2);
    formant1.connect(distLP);
    formant2.connect(f2Gain);
    f2Gain.connect(distLP);

    // Raspy breath / phlegm noise layer
    const raspSrc = ctx.createBufferSource();
    raspSrc.buffer = this.whiteNoiseBuffer;
    const raspBP = ctx.createBiquadFilter();
    raspBP.type = 'bandpass';
    raspBP.frequency.setValueAtTime(1150 + Math.random() * 320, now);
    raspBP.frequency.linearRampToValueAtTime(780, now + dur);
    raspBP.Q.value = 2.3;

    const raspEnv = ctx.createGain();
    raspEnv.gain.setValueAtTime(0.001, now);
    raspEnv.gain.linearRampToValueAtTime(0.32, now + dur * 0.2);
    raspEnv.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.95);

    raspSrc.connect(raspBP);
    raspBP.connect(raspEnv);
    raspEnv.connect(distLP);

    glottis.start(now);
    vibLfo.start(now);
    raspSrc.start(now, Math.random() * 1.1, dur + 0.04);
    glottis.stop(now + dur + 0.04);
    vibLfo.stop(now + dur + 0.04);
  }

  /**
   * Visceral close-range zombie snarl paired with a wet claw/flesh slash transient.
   */
  public playZombieAttack(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const jitter = 0.92 + Math.random() * 0.16;

    this.duckAmbience(ctx, now, 0.16);

    const attackOut = ctx.createGain();
    attackOut.gain.value = 0.82;
    attackOut.connect(this.sfxBus);

    if (this.reverbSendBus) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.22;
      attackOut.connect(revSend);
      revSend.connect(this.reverbSendBus);
    }

    // --- Layer 1: Aggressive guttural snarl ---
    const snarlDur = 0.34;
    const snarlOsc = ctx.createOscillator();
    snarlOsc.type = 'sawtooth';
    snarlOsc.frequency.setValueAtTime(132 * jitter, now);
    snarlOsc.frequency.exponentialRampToValueAtTime(215 * jitter, now + 0.065);
    snarlOsc.frequency.exponentialRampToValueAtTime(92 * jitter, now + snarlDur);

    const snarlBP = ctx.createBiquadFilter();
    snarlBP.type = 'bandpass';
    snarlBP.frequency.setValueAtTime(720 * jitter, now);
    snarlBP.frequency.exponentialRampToValueAtTime(1450 * jitter, now + 0.08);
    snarlBP.frequency.exponentialRampToValueAtTime(520 * jitter, now + snarlDur);
    snarlBP.Q.value = 2.6;

    const snarlEnv = ctx.createGain();
    snarlEnv.gain.setValueAtTime(0.001, now);
    snarlEnv.gain.linearRampToValueAtTime(0.68, now + 0.018);
    snarlEnv.gain.exponentialRampToValueAtTime(0.001, now + snarlDur);

    snarlOsc.connect(snarlBP);
    snarlBP.connect(snarlEnv);
    snarlEnv.connect(attackOut);
    snarlOsc.start(now);
    snarlOsc.stop(now + snarlDur + 0.02);

    // --- Layer 2: Sharp claw-swipe & wet flesh tear transient ---
    const slashTime = now + 0.022;
    const tearSrc = ctx.createBufferSource();
    tearSrc.buffer = this.whiteNoiseBuffer;
    const tearBP = ctx.createBiquadFilter();
    tearBP.type = 'bandpass';
    tearBP.frequency.setValueAtTime(3200 * jitter, slashTime);
    tearBP.frequency.exponentialRampToValueAtTime(950 * jitter, slashTime + 0.12);
    tearBP.Q.value = 1.65;

    const tearEnv = ctx.createGain();
    tearEnv.gain.setValueAtTime(0.001, slashTime);
    tearEnv.gain.linearRampToValueAtTime(0.95, slashTime + 0.006);
    tearEnv.gain.exponentialRampToValueAtTime(0.001, slashTime + 0.14);

    tearSrc.connect(tearBP);
    tearBP.connect(tearEnv);
    tearEnv.connect(attackOut);
    tearSrc.start(slashTime, Math.random() * 1.2, 0.16);

    // Wet squelchy flesh resonance sweep
    const wetSrc = ctx.createBufferSource();
    wetSrc.buffer = this.whiteNoiseBuffer;
    const wetBP = ctx.createBiquadFilter();
    wetBP.type = 'bandpass';
    wetBP.frequency.setValueAtTime(520 * jitter, slashTime + 0.01);
    wetBP.frequency.exponentialRampToValueAtTime(170 * jitter, slashTime + 0.15);
    wetBP.Q.value = 4.2;

    const wetEnv = ctx.createGain();
    wetEnv.gain.setValueAtTime(0.001, slashTime + 0.01);
    wetEnv.gain.linearRampToValueAtTime(0.75, slashTime + 0.024);
    wetEnv.gain.exponentialRampToValueAtTime(0.001, slashTime + 0.17);

    wetSrc.connect(wetBP);
    wetBP.connect(wetEnv);
    wetEnv.connect(attackOut);
    wetSrc.start(slashTime + 0.01, Math.random() * 1.2, 0.19);

    // Visceral close-range body thud
    const thudOsc = ctx.createOscillator();
    thudOsc.type = 'sine';
    thudOsc.frequency.setValueAtTime(128 * jitter, slashTime);
    thudOsc.frequency.exponentialRampToValueAtTime(42, slashTime + 0.11);
    const thudEnv = ctx.createGain();
    thudEnv.gain.setValueAtTime(0.001, slashTime);
    thudEnv.gain.linearRampToValueAtTime(0.88, slashTime + 0.006);
    thudEnv.gain.exponentialRampToValueAtTime(0.001, slashTime + 0.125);

    thudOsc.connect(thudEnv);
    thudEnv.connect(attackOut);
    thudOsc.start(slashTime);
    thudOsc.stop(slashTime + 0.14);
  }

  /**
   * Chilling deep brass / industrial warhorn swell (62 Hz + 93 Hz detuned low
   * brass + eerie reverb tail) announcing an incoming zombie wave.
   */
  public playWaveHorn(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus) {
      return;
    }

    const now = ctx.currentTime;
    const dur = 2.4;

    const hornLP = ctx.createBiquadFilter();
    hornLP.type = 'lowpass';
    hornLP.frequency.setValueAtTime(240, now);
    hornLP.frequency.exponentialRampToValueAtTime(1180, now + 0.58);
    hornLP.frequency.setValueAtTime(1020, now + 1.35);
    hornLP.frequency.exponentialRampToValueAtTime(210, now + dur);
    hornLP.Q.value = 1.9;

    const hornEnv = ctx.createGain();
    hornEnv.gain.setValueAtTime(0.0008, now);
    hornEnv.gain.linearRampToValueAtTime(0.46, now + 0.45);
    hornEnv.gain.setValueAtTime(0.42, now + 1.42);
    hornEnv.gain.exponentialRampToValueAtTime(0.0008, now + dur);

    hornLP.connect(hornEnv);
    hornEnv.connect(this.sfxBus);

    // Deep haunting reverb send for open-forest / bunker echo tail
    if (this.reverbSendBus) {
      const revSend = ctx.createGain();
      revSend.gain.value = 0.68;
      hornEnv.connect(revSend);
      revSend.connect(this.reverbSendBus);
    }

    // 62 Hz fundamental brass pair (slightly detuned for ominous beating)
    const freqs: ReadonlyArray<{ freq: number; gain: number; type: OscillatorType }> = [
      { freq: 62, gain: 0.55, type: 'sawtooth' },
      { freq: 62.48, gain: 0.45, type: 'sawtooth' },
      // 93 Hz dark fifth brass pair
      { freq: 93, gain: 0.42, type: 'sawtooth' },
      { freq: 92.35, gain: 0.34, type: 'sawtooth' },
      // Sub-harmonic weight
      { freq: 31, gain: 0.38, type: 'sine' },
    ];

    for (const voice of freqs) {
      const osc = ctx.createOscillator();
      osc.type = voice.type;
      osc.frequency.setValueAtTime(voice.freq * 0.96, now);
      osc.frequency.linearRampToValueAtTime(voice.freq, now + 0.38);
      osc.frequency.linearRampToValueAtTime(voice.freq * 0.975, now + dur);

      const vg = ctx.createGain();
      vg.gain.value = voice.gain;
      osc.connect(vg);
      vg.connect(hornLP);

      osc.start(now);
      osc.stop(now + dur + 0.06);
    }

    // Subtle metallic breath / horn air rush
    if (this.whiteNoiseBuffer) {
      const airSrc = ctx.createBufferSource();
      airSrc.buffer = this.whiteNoiseBuffer;
      const airBP = ctx.createBiquadFilter();
      airBP.type = 'bandpass';
      airBP.frequency.value = 420;
      airBP.Q.value = 3.0;
      const airGain = ctx.createGain();
      airGain.gain.value = 0.14;
      airSrc.connect(airBP);
      airBP.connect(airGain);
      airGain.connect(hornLP);
      airSrc.start(now, Math.random() * 0.5, dur + 0.05);
    }
  }

  /**
   * Crisp metallic ammo-box latch snap + magazine click + subtle tactical ready chime.
   */
  public playAmmoResupply(): void {
    const ctx = this.ensurePlayable();
    if (!ctx || !this.sfxBus || !this.whiteNoiseBuffer) {
      return;
    }

    const now = ctx.currentTime;
    const jitter = 0.96 + Math.random() * 0.08;

    const out = ctx.createGain();
    out.gain.value = 0.58;
    out.connect(this.sfxBus);

    // Layer 1: Metallic ammo-box latch unclip snap + steel lid thump
    this.playMetallicClick(ctx, now, 3450 * jitter, 0.34, 0.018);
    this.noiseBurst(ctx, out, now, 0.022, 'bandpass', 4200 * jitter, 3.8, 0.42);
    this.toneBurst(ctx, out, now + 0.008, 0.055, 'triangle', 225 * jitter, 88 * jitter, 0.36);

    // Layer 2: Magazine seat double-click & brass clink
    const magTime = now + 0.085;
    this.playMetallicClick(ctx, magTime, 2850 * jitter, 0.32, 0.015);
    this.playMetallicClick(ctx, magTime + 0.032, 3920 * jitter, 0.28, 0.013);
    this.noiseBurst(ctx, out, magTime + 0.006, 0.028, 'bandpass', 2650 * jitter, 2.8, 0.32);

    // Layer 3: Subtle tactical ready confirmation chime
    const chimeTime = now + 0.165;
    this.toneBurst(ctx, out, chimeTime, 0.075, 'sine', 783.99, 783.99, 0.19);
    this.toneBurst(ctx, out, chimeTime + 0.062, 0.145, 'sine', 1046.5, 1046.5, 0.22);
    this.toneBurst(ctx, out, chimeTime + 0.062, 0.1, 'triangle', 2093.0, 2093.0, 0.06);
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private ensurePlayable(): AudioContext | null {
    if (
      this.disposed ||
      !this.ctx ||
      !this.initialized ||
      this.ctx.state === 'closed'
    ) {
      return null;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
      return null;
    }
    return this.ctx;
  }

  private computeLowHpMuffleFreq(amount: number): number {
    const a = Math.min(1, Math.max(0, Number.isFinite(amount) ? amount : 0));
    // Smooth perceptual exponential sweep from 16kHz (clear) down to 520Hz (heavily muffled)
    return 16000 * Math.pow(520 / 16000, a);
  }

  private triggerMicPump(
    ctx: AudioContext,
    startTime: number,
    dipLevel: number,
    recoverySec: number
  ): void {
    if (!this.pumpGain) {
      return;
    }
    const safeDip = Math.max(0.12, Math.min(0.95, dipLevel));
    const pg = this.pumpGain.gain;
    pg.cancelScheduledValues(startTime);
    pg.setValueAtTime(Math.max(0.15, pg.value), startTime);
    pg.linearRampToValueAtTime(safeDip, startTime + 0.01);
    pg.setValueAtTime(safeDip, startTime + 0.07);
    pg.exponentialRampToValueAtTime(1.0, startTime + 0.07 + Math.max(0.15, recoverySec));
    void ctx;
  }

  /**
   * Schedules a randomized sequence of high-Q metallic brass shell-casing floor bounces
   * ~0.38-0.55s after a shot, panned slightly right (ejection port side).
   */
  private scheduleShellCasingTinkle(
    ctx: AudioContext,
    startTime: number,
    isCarbine: boolean
  ): void {
    if (!this.sfxBus || !this.reverbSendBus || !this.whiteNoiseBuffer) {
      return;
    }

    const levelScale = this.isIndoor ? 1.0 : 0.48;
    const out = this.makeOutput(
      ctx,
      startTime,
      0.22 + Math.random() * 0.42,
      (isCarbine ? 0.34 : 0.28) * levelScale,
      this.isIndoor ? 0.26 : 0.08
    );
    if (!out) {
      return;
    }

    const baseFreq = (isCarbine ? 4950 : 5750) + Math.random() * 1450;
    const bounces = 3 + Math.floor(Math.random() * 3); // 3-5 pings
    let t = startTime;
    let gap = 0.082 + Math.random() * 0.036;
    let amp = 1.0;

    for (let i = 0; i < bounces; i++) {
      const f = baseFreq * (1 + (Math.random() - 0.5) * 0.06 + i * 0.018);
      const dur = 0.032 + (bounces - i) * 0.004;

      // High-Q resonant metallic brass overtones
      this.toneBurst(ctx, out, t, dur, 'sine', f, f * 0.97, 0.42 * amp);
      this.toneBurst(
        ctx,
        out,
        t,
        dur * 0.72,
        'triangle',
        f * 1.48,
        f * 1.38,
        0.24 * amp
      );
      this.noiseBurst(
        ctx,
        out,
        t,
        0.008,
        'bandpass',
        Math.min(10000, f * 1.15),
        8.5,
        0.3 * amp
      );

      t += gap;
      gap *= 0.58 + Math.random() * 0.1;
      amp *= 0.56;
    }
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

  /**
   * Generates a 0.62-second stereo outdoor open-air impulse response with sparse
   * distant building/ground slap-back taps and a fast, airy, low-density decay.
   */
  private createOutdoorImpulseResponse(
    ctx: AudioContext,
    durationSec: number
  ): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = ctx.createBuffer(2, length, sampleRate);

    // Sparse distant facade / ground reflections
    const tapsL: ReadonlyArray<{ time: number; amp: number }> = [
      { time: 0.048, amp: 0.36 },
      { time: 0.112, amp: -0.24 },
      { time: 0.195, amp: 0.15 },
      { time: 0.31, amp: -0.09 },
    ];
    const tapsR: ReadonlyArray<{ time: number; amp: number }> = [
      { time: 0.056, amp: -0.32 },
      { time: 0.128, amp: 0.22 },
      { time: 0.214, amp: -0.14 },
      { time: 0.338, amp: 0.08 },
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      const taps = ch === 0 ? tapsL : tapsR;

      let lpState = 0;
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const progress = t / durationSec;
        const env = Math.exp(-t * 8.2) * (1 - progress * 0.25);
        const raw = (Math.random() * 2 - 1) * env * 0.22;
        const dampAlpha = 0.45 - progress * 0.32;
        lpState = lpState + dampAlpha * (raw - lpState);
        data[i] = lpState;
      }

      for (const tap of taps) {
        const idx = Math.floor(tap.time * sampleRate);
        if (idx >= 0 && idx < length - 3) {
          data[idx] += tap.amp;
          data[idx + 1] += tap.amp * 0.35;
          data[idx + 2] -= tap.amp * 0.12;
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
