import * as THREE from 'three';
import type {
  AdsRenderState,
  BodycamSettings,
  ColliderBox,
  MovementState,
  OpticType,
} from '../types/bodycam';
import type { GamepadSnapshot } from './GamepadInput';

const STANDING_CAMERA_HEIGHT = 1.46;
const CROUCHING_CAMERA_HEIGHT = 0.94;
const CHEST_MOUNT_RIGHT_OFFSET = 0.04;

const PLAYER_RADIUS = 0.36;
const STANDING_COLLIDER_HEIGHT = 1.75;
const CROUCHING_COLLIDER_HEIGHT = 1.15;

const WALK_SPEED = 2.35;
const SPRINT_SPEED = 4.6;
const CROUCH_SPEED = 1.35;
const AIM_SPEED = 1.55;

const BASE_FOV = 106;
const AIM_FOV = 96;

const OPTIC_ADS_FOV: Record<OpticType, number> = {
  iron: 78,
  red_dot: 74,
  holo: 72,
  scope: 34,
};

const BASE_HALF_FOV_TAN = Math.tan(THREE.MathUtils.degToRad(BASE_FOV * 0.5));

const MAX_PITCH = THREE.MathUtils.degToRad(72);
const LEAN_MAX_OFFSET = 0.34;
const LEAN_MAX_ROLL = THREE.MathUtils.degToRad(11);

const MOUSE_RAD_PER_PX = 0.0021;

interface Spring1D {
  value: number;
  velocity: number;
}

/** Zero-allocation in-place 1D spring-damper integrator. */
function stepSpring(s: Spring1D, target: number, stiffness: number, damping: number, dt: number): void {
  s.velocity += (stiffness * (target - s.value) - damping * s.velocity) * dt;
  s.value += s.velocity * dt;
}

export class BodycamController {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly domElement: HTMLElement;

  // Player feet position & horizontal velocity
  private readonly position = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();

  // Torso / camera orientation (spring-damper chasing target)
  private targetBodyYaw = 0;
  private targetBodyPitch = 0;
  private bodyYaw = 0;
  private bodyPitch = 0;
  private bodyYawVel = 0;
  private bodyPitchVel = 0;

  // Unrecord-style decoupled free-aim offset (radians relative to torso)
  private freeAimYaw = 0;
  private freeAimPitch = 0;

  // Recoil spring state (applied to camera orientation)
  private recoilPitch = 0;
  private recoilYaw = 0;
  private recoilRoll = 0;
  private recoilPitchVel = 0;
  private recoilYawVel = 0;
  private recoilRollVel = 0;

  // Camera height (chest-mount spring-damper)
  private currentHeight = STANDING_CAMERA_HEIGHT;
  private heightVel = 0;

  // Tactical lean (-1 left .. +1 right)
  private leanAmount = 0;
  private leanVel = 0;

  // FOV interpolation
  private currentFov = BASE_FOV;

  // Locomotion & organic camera motion state
  private stridePhase = 0;
  private lastStepIndex = 0;
  private moveIntensity = 0;
  private sprintIntensity = 0;
  private breathPhase = 0;
  private exertion = 0;
  private smoothTurnVelX = 0;
  private smoothTurnVelY = 0;

  // Extra organic motion springs (footstep impact, accel lean, head lag, settle, chest-rig micro-oscillation, tremor)
  private readonly stepDip: Spring1D = { value: 0, velocity: 0 };
  private readonly accelPitch: Spring1D = { value: 0, velocity: 0 };
  private readonly accelRoll: Spring1D = { value: 0, velocity: 0 };
  private readonly headLagYaw: Spring1D = { value: 0, velocity: 0 };
  private readonly settleY: Spring1D = { value: 0, velocity: 0 };
  private readonly rigSettleY: Spring1D = { value: 0, velocity: 0 };
  private readonly rigSettlePitch: Spring1D = { value: 0, velocity: 0 };
  private readonly rigSettleRoll: Spring1D = { value: 0, velocity: 0 };
  private recentSprintMomentum = 0;
  private prevSpeedVec = new THREE.Vector2();
  private prevMoving = false;
  private tremorT = 0;
  private breathHold = 0;
  private extraX = 0;
  private extraY = 0;
  private extraPitch = 0;
  private extraYaw = 0;
  private extraRoll = 0;

  // Concussive trauma shockwave spring + decaying tremor rattle
  private readonly traumaPitch: Spring1D = { value: 0, velocity: 0 };
  private readonly traumaRoll: Spring1D = { value: 0, velocity: 0 };
  private readonly traumaYaw: Spring1D = { value: 0, velocity: 0 };
  private traumaRattle = 0;

  // Synchronized footstep latch (consumed by audio foley)
  private pendingFootstep = false;
  private pendingFootstepSprint = false;
  private pendingFootstepCrouch = false;

  // Input state
  private readonly keys = new Set<string>();
  private crouchToggled = false;
  private pointerLocked = false;
  private pendingMouseX = 0;
  private pendingMouseY = 0;

  // Reusable scratch objects (zero per-frame allocations)
  private readonly tempBox = new THREE.Box3();
  private readonly tempForward = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempMoveDir = new THREE.Vector3();
  private readonly tempRayOrigin = new THREE.Vector3();
  private readonly tempRayDir = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempFreeAimQuat = new THREE.Quaternion();
  private readonly tempFreeAimEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly aimRay = new THREE.Ray();

  // Bound event listeners for clean disposal
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onMouseMoveBound: (e: MouseEvent) => void;
  private readonly onPointerLockChangeBound: () => void;
  private readonly onWindowBlurBound: () => void;
  private readonly onTouchStartBound: () => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    spawnPosition: THREE.Vector3,
    spawnYaw: number
  ) {
    this.camera = camera;
    this.domElement = domElement;

    this.camera.rotation.order = 'YXZ';
    this.camera.fov = BASE_FOV;
    this.camera.updateProjectionMatrix();

    this.resetPosition(spawnPosition, spawnYaw);

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onMouseMoveBound = this.handleMouseMove.bind(this);
    this.onPointerLockChangeBound = this.handlePointerLockChange.bind(this);
    this.onWindowBlurBound = this.handleWindowBlur.bind(this);
    this.onTouchStartBound = this.handleTouchStart.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    document.addEventListener('mousemove', this.onMouseMoveBound);
    document.addEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.addEventListener('blur', this.onWindowBlurBound);
    window.addEventListener('touchstart', this.onTouchStartBound, { passive: true });
  }

  private active = false;
  private lastClientX: number | null = null;
  private lastClientY: number | null = null;
  private cursorNormX = 0;
  private lastTouchTime = 0;

  public isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  public isActive(): boolean {
    return this.active || this.pointerLocked;
  }

  public setActive(active: boolean): void {
    this.active = active;
    this.lastClientX = null;
    this.lastClientY = null;
    this.cursorNormX = 0;
    if (!active) {
      this.keys.clear();
      this.pendingMouseX = 0;
      this.pendingMouseY = 0;
      if (document.pointerLockElement === this.domElement) {
        document.exitPointerLock?.();
      }
    }
  }

  public requestPointerLock(): void {
    this.active = true;
    this.lastClientX = null;
    this.lastClientY = null;
    if (document.pointerLockElement !== this.domElement) {
      try {
        const res = this.domElement.requestPointerLock?.() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Pointer lock blocked (e.g. sandboxed iframe); active-feed fallback remains enabled
          });
        }
      } catch {
        // Pointer lock blocked synchronously; active-feed fallback remains enabled
      }
    }
  }

  public resetPosition(pos: THREE.Vector3, yaw: number): void {
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);

    this.targetBodyYaw = yaw;
    this.targetBodyPitch = 0;
    this.bodyYaw = yaw;
    this.bodyPitch = 0;
    this.bodyYawVel = 0;
    this.bodyPitchVel = 0;

    this.freeAimYaw = 0;
    this.freeAimPitch = 0;

    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.recoilRoll = 0;
    this.recoilPitchVel = 0;
    this.recoilYawVel = 0;
    this.recoilRollVel = 0;

    this.crouchToggled = false;
    this.currentHeight = STANDING_CAMERA_HEIGHT;
    this.heightVel = 0;

    this.leanAmount = 0;
    this.leanVel = 0;
    this.stridePhase = 0;
    this.lastStepIndex = 0;
    this.moveIntensity = 0;
    this.sprintIntensity = 0;
    this.exertion = 0;
    this.smoothTurnVelX = 0;
    this.smoothTurnVelY = 0;
    this.stepDip.value = this.stepDip.velocity = 0;
    this.accelPitch.value = this.accelPitch.velocity = 0;
    this.accelRoll.value = this.accelRoll.velocity = 0;
    this.headLagYaw.value = this.headLagYaw.velocity = 0;
    this.settleY.value = this.settleY.velocity = 0;
    this.rigSettleY.value = this.rigSettleY.velocity = 0;
    this.rigSettlePitch.value = this.rigSettlePitch.velocity = 0;
    this.rigSettleRoll.value = this.rigSettleRoll.velocity = 0;
    this.recentSprintMomentum = 0;
    this.prevSpeedVec.set(0, 0);
    this.prevMoving = false;
    this.breathHold = 0;
    this.extraX = this.extraY = this.extraPitch = this.extraYaw = this.extraRoll = 0;
    this.traumaPitch.value = this.traumaPitch.velocity = 0;
    this.traumaRoll.value = this.traumaRoll.velocity = 0;
    this.traumaYaw.value = this.traumaYaw.velocity = 0;
    this.traumaRattle = 0;
    this.pendingFootstep = false;
    this.pendingFootstepSprint = false;
    this.pendingFootstepCrouch = false;

    this.syncCameraTransform(0, 0, 0, 0, 0, 0);
  }

  /**
   * Imparts a physical concussive shockwave jolt (directional pitch/roll kick + decaying
   * camera tremor rattle) from nearby frag, flashbang, or C4 detonations.
   */
  public addTraumaImpulse(intensity: number, sourcePos?: THREE.Vector3): void {
    if (!Number.isFinite(intensity) || intensity <= 0) return;
    const mag = THREE.MathUtils.clamp(intensity, 0, 2.0);

    let rollDir = Math.random() < 0.5 ? -0.65 : 0.65;
    let pitchDir = 1.0;
    let yawDir = (Math.random() - 0.5) * 0.5;

    if (sourcePos) {
      const dx = sourcePos.x - this.position.x;
      const dz = sourcePos.z - this.position.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > 1e-4) {
        const invDist = 1 / Math.sqrt(distSq);
        const nx = dx * invDist;
        const nz = dz * invDist;
        const fwdX = -Math.sin(this.bodyYaw);
        const fwdZ = -Math.cos(this.bodyYaw);
        const rightX = Math.cos(this.bodyYaw);
        const rightZ = -Math.sin(this.bodyYaw);

        const fwdDot = nx * fwdX + nz * fwdZ;
        const sideDot = nx * rightX + nz * rightZ;

        // Blast from the right rolls head/torso left (away from shockwave) and vice versa
        rollDir = Math.abs(sideDot) > 0.12
          ? -Math.sign(sideDot) * (0.4 + 0.6 * Math.abs(sideDot))
          : (Math.random() < 0.5 ? -0.45 : 0.45);
        // Frontal blast snaps head back (+pitch); blast from behind jolts forward (-pitch)
        pitchDir = fwdDot >= -0.2 ? 0.65 + 0.45 * Math.max(0, fwdDot) : -0.75;
        yawDir = -sideDot * 0.65;
      }
    }

    this.traumaPitch.velocity += pitchDir * mag * 1.65;
    this.traumaPitch.value += pitchDir * mag * 0.042;
    this.traumaRoll.velocity += rollDir * mag * 2.15;
    this.traumaRoll.value += rollDir * mag * 0.055;
    this.traumaYaw.velocity += yawDir * mag * 1.1;
    this.traumaRattle = Math.min(1.5, this.traumaRattle + mag * 0.95);
  }

  /**
   * Consumes the latched heel-strike footstep event so audio foley stays locked to each real stride.
   */
  public consumeFootstep(): { stepped: boolean; sprint: boolean; crouch: boolean } {
    if (!this.pendingFootstep) {
      return { stepped: false, sprint: false, crouch: false };
    }
    this.pendingFootstep = false;
    return {
      stepped: true,
      sprint: this.pendingFootstepSprint,
      crouch: this.pendingFootstepCrouch,
    };
  }

  /**
   * Exposes the internal fatigue / exertion level in [0, 1] for subtle breathing audio.
   */
  public getFatigue(): number {
    return THREE.MathUtils.clamp(this.exertion, 0, 1);
  }

  public getPosition(): THREE.Vector3 {
    return this.position;
  }

  public getBodyYaw(): number {
    return this.bodyYaw;
  }

  public getWeaponOffsetAngles(): { yaw: number; pitch: number } {
    return {
      yaw: this.freeAimYaw,
      pitch: this.freeAimPitch,
    };
  }

  public getAimRay(): THREE.Ray {
    this.camera.updateMatrixWorld();
    this.camera.getWorldPosition(this.tempRayOrigin);
    this.camera.getWorldQuaternion(this.tempQuat);

    this.tempFreeAimEuler.set(this.freeAimPitch, this.freeAimYaw, 0, 'YXZ');
    this.tempFreeAimQuat.setFromEuler(this.tempFreeAimEuler);
    this.tempQuat.multiply(this.tempFreeAimQuat);

    this.tempRayDir.set(0, 0, -1).applyQuaternion(this.tempQuat).normalize();
    this.aimRay.origin.copy(this.tempRayOrigin);
    this.aimRay.direction.copy(this.tempRayDir);
    return this.aimRay;
  }

  public update(
    rawDt: number,
    _elapsed: number,
    colliders: ColliderBox[],
    settings: BodycamSettings,
    isAiming: boolean,
    recoilKick: { pitch: number; yaw: number; roll: number },
    gamepad?: GamepadSnapshot | null,
    adsState?: AdsRenderState,
    isFiring = false
  ): MovementState {
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    const controlActive = this.isActive();
    const usePs5 = settings.inputMode === 'ps5' && !!gamepad?.connected;

    const adsBlend = THREE.MathUtils.clamp(adsState?.adsBlend ?? 0, 0, 1);
    const opticType: OpticType = adsState?.opticType ?? 'iron';
    const focusAdsActive = Boolean(adsState?.focusAdsActive);
    const isAnyAim = isAiming || focusAdsActive || adsBlend > 0.15;
    const isCombatEngaged = isAnyAim || isFiring;

    // 1. Apply incoming recoil impulse to camera recoil spring
    if (recoilKick.pitch !== 0 || recoilKick.yaw !== 0 || recoilKick.roll !== 0) {
      this.recoilPitchVel += recoilKick.pitch * 24;
      this.recoilYawVel += recoilKick.yaw * 20;
      this.recoilRollVel += recoilKick.roll * 26;
      this.recoilPitch += recoilKick.pitch * 0.45;
      this.recoilYaw += recoilKick.yaw * 0.35;
      this.recoilRoll += recoilKick.roll * 0.4;

      // Subtle permanent muzzle climb transferred into torso pitch
      this.targetBodyPitch = THREE.MathUtils.clamp(
        this.targetBodyPitch + recoilKick.pitch * 0.22,
        -MAX_PITCH,
        MAX_PITCH
      );
    }

    // Update recoil spring-damper back to zero
    const rStiff = 140;
    const rDamp = 19;
    this.recoilPitchVel += (-rStiff * this.recoilPitch - rDamp * this.recoilPitchVel) * dt;
    this.recoilPitch += this.recoilPitchVel * dt;
    this.recoilYawVel += (-rStiff * this.recoilYaw - rDamp * this.recoilYawVel) * dt;
    this.recoilYaw += this.recoilYawVel * dt;
    this.recoilRollVel += (-160 * this.recoilRoll - 20 * this.recoilRollVel) * dt;
    this.recoilRoll += this.recoilRollVel * dt;

    // 2. Unrecord-style Free-Aim Deadzone + Torso Inertia
    const prevBodyYaw = this.bodyYaw;
    const prevBodyPitch = this.bodyPitch;

    // Scale look sensitivity smoothly with FOV ratio tan(fov/2)/tan(BASE_FOV/2) during focused ADS
    const fovSensScale = Math.tan(THREE.MathUtils.degToRad(this.currentFov * 0.5)) / BASE_HALF_FOV_TAN;
    const mouseAimScale = THREE.MathUtils.lerp(isAiming ? 0.78 : 1.0, fovSensScale, adsBlend);
    const sens = MOUSE_RAD_PER_PX * settings.mouseSensitivity * mouseAimScale;
    let dx = this.pendingMouseX * sens;
    let dy = this.pendingMouseY * sens;
    this.pendingMouseX = 0;
    this.pendingMouseY = 0;

    // PS5 DualSense Right Stick look feeds directly into free-aim deadzone + torso turn
    if (controlActive && usePs5 && gamepad) {
      const baseStickScale = isAiming ? 1.55 : 2.65;
      const stickAimScale =
        THREE.MathUtils.lerp(baseStickScale, 2.65 * fovSensScale, adsBlend) *
        settings.mouseSensitivity;
      dx += gamepad.lookX * stickAimScale * dt;
      dy += gamepad.lookY * (stickAimScale * 0.78) * dt;
      if (gamepad.crouchPressed) {
        this.crouchToggled = !this.crouchToggled;
      }
    }

    const baseDeadzoneRad = THREE.MathUtils.degToRad(Math.max(0, settings.freeAimDeadzone));
    const unfocusedDeadzoneRad = isAiming ? baseDeadzoneRad * 0.45 : baseDeadzoneRad;
    // Shrink free-aim deadzone smoothly toward 0 as adsBlend -> 1 so shots track optic reticle
    const deadzoneRad = unfocusedDeadzoneRad * (1 - adsBlend);
    const vertScale = 1.15; // Slightly tighter vertical cone feels natural on a chest mount

    if (deadzoneRad > 0.001) {
      this.freeAimYaw -= dx;
      this.freeAimPitch -= dy;

      const radial = Math.hypot(this.freeAimYaw, this.freeAimPitch * vertScale);
      if (radial > deadzoneRad) {
        const excess = radial - deadzoneRad;
        const nx = this.freeAimYaw / radial;
        const ny = (this.freeAimPitch * vertScale) / radial;

        this.targetBodyYaw += nx * excess;
        this.targetBodyPitch += (ny / vertScale) * excess;

        this.freeAimYaw = nx * deadzoneRad;
        this.freeAimPitch = (ny / vertScale) * deadzoneRad;
      }

      // Gentle rubber-band pull so torso naturally squares up toward aim direction
      const pullRate = THREE.MathUtils.lerp(isAiming ? 3.2 : 1.45, 14.0, adsBlend);
      const pullFactor = 1 - Math.exp(-pullRate * dt);
      const yawPull = this.freeAimYaw * pullFactor;
      const pitchPull = this.freeAimPitch * pullFactor;
      this.targetBodyYaw += yawPull;
      this.targetBodyPitch += pitchPull;
      this.freeAimYaw -= yawPull;
      this.freeAimPitch -= pitchPull;
    } else {
      this.targetBodyYaw -= dx;
      this.targetBodyPitch -= dy;
      const decay = Math.exp(-16 * dt);
      this.freeAimYaw *= decay;
      this.freeAimPitch *= decay;
    }

    this.targetBodyPitch = THREE.MathUtils.clamp(this.targetBodyPitch, -MAX_PITCH, MAX_PITCH);

    // Smooth spring-damper torso follow (chest-mounted camera lag & micro-overshoot)
    const torsoStiff = 78;
    const torsoDamp = 15.2; // ζ ≈ 0.86 — crisp with authentic subtle chest inertia
    this.bodyYawVel += (torsoStiff * (this.targetBodyYaw - this.bodyYaw) - torsoDamp * this.bodyYawVel) * dt;
    this.bodyYaw += this.bodyYawVel * dt;

    this.bodyPitchVel += (torsoStiff * (this.targetBodyPitch - this.bodyPitch) - torsoDamp * this.bodyPitchVel) * dt;
    this.bodyPitch = THREE.MathUtils.clamp(this.bodyPitch + this.bodyPitchVel * dt, -MAX_PITCH, MAX_PITCH);

    const instTurnVelX = (this.bodyYaw - prevBodyYaw) / dt;
    const instTurnVelY = (this.bodyPitch - prevBodyPitch) / dt;
    const turnSmooth = 1 - Math.exp(-18 * dt);
    this.smoothTurnVelX += (instTurnVelX - this.smoothTurnVelX) * turnSmooth;
    this.smoothTurnVelY += (instTurnVelY - this.smoothTurnVelY) * turnSmooth;

    // 3. Input-driven movement, crouch, sprint, lean
    const kbForward =
      (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const kbRight =
      (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const forwardInput = usePs5 && gamepad
      ? THREE.MathUtils.clamp(kbForward + gamepad.moveY, -1, 1)
      : kbForward;
    const rightInput = usePs5 && gamepad
      ? THREE.MathUtils.clamp(kbRight + gamepad.moveX, -1, 1)
      : kbRight;
    const shiftHeld =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      (usePs5 && !!gamepad?.sprintHeld);
    const ctrlHeld = this.keys.has('ControlLeft') || this.keys.has('ControlRight');

    // Cancel toggle-crouch if player initiates sprint (not while aiming or firing)
    if (shiftHeld && forwardInput > 0.45 && !isCombatEngaged) {
      this.crouchToggled = false;
    }

    let wantsCrouch = ctrlHeld || this.crouchToggled;
    if (!wantsCrouch && this.currentHeight < STANDING_CAMERA_HEIGHT - 0.1) {
      // Check headroom before standing up
      if (this.collidesAt(this.position.x, this.position.z, STANDING_COLLIDER_HEIGHT, colliders)) {
        wantsCrouch = true;
      }
    }

    // Optional fallback look (edge-turn + arrow keys) when active without browser pointer lock
    if (controlActive && !this.pointerLocked) {
      const fallbackSensScale = THREE.MathUtils.lerp(1.0, fovSensScale, adsBlend);
      const edgeDead = 0.74;
      if (Math.abs(this.cursorNormX) > edgeDead) {
        const edgeFrac = (Math.abs(this.cursorNormX) - edgeDead) / (1 - edgeDead);
        const sign = this.cursorNormX > 0 ? -1 : 1;
        this.targetBodyYaw +=
          sign * edgeFrac * edgeFrac * 2.1 * dt * settings.mouseSensitivity * fallbackSensScale;
      }
      const arrowYaw =
        (this.keys.has('ArrowLeft') ? 1 : 0) - (this.keys.has('ArrowRight') ? 1 : 0);
      const arrowPitch =
        (this.keys.has('ArrowUp') ? 1 : 0) - (this.keys.has('ArrowDown') ? 1 : 0);
      if (arrowYaw !== 0) {
        this.targetBodyYaw += arrowYaw * 2.0 * dt * settings.mouseSensitivity * fallbackSensScale;
      }
      if (arrowPitch !== 0) {
        this.targetBodyPitch = THREE.MathUtils.clamp(
          this.targetBodyPitch +
            arrowPitch * 1.4 * dt * settings.mouseSensitivity * fallbackSensScale,
          -MAX_PITCH,
          MAX_PITCH
        );
      }
    }

    const isCrouching = wantsCrouch;
    const canSprint = shiftHeld && forwardInput > 0 && !isCrouching && !isCombatEngaged && controlActive;

    // Compute desired world movement direction from bodyYaw
    this.tempForward.set(-Math.sin(this.bodyYaw), 0, -Math.cos(this.bodyYaw));
    this.tempRight.set(Math.cos(this.bodyYaw), 0, -Math.sin(this.bodyYaw));

    this.tempMoveDir.set(0, 0, 0);
    if (controlActive) {
      this.tempMoveDir
        .addScaledVector(this.tempForward, forwardInput)
        .addScaledVector(this.tempRight, rightInput);
    }

    const hasMoveInput = this.tempMoveDir.lengthSq() > 0.0001;
    if (hasMoveInput) {
      this.tempMoveDir.normalize();
    }

    let maxSpeed = WALK_SPEED;
    if (isCrouching) {
      maxSpeed = isAnyAim ? CROUCH_SPEED * 0.85 : CROUCH_SPEED;
    } else if (isAnyAim) {
      maxSpeed = AIM_SPEED;
    } else if (canSprint) {
      maxSpeed = SPRINT_SPEED;
    }

    // Slight realistic penalty when backpedaling or strafing
    if (hasMoveInput && forwardInput < 0) {
      maxSpeed *= 0.82;
    } else if (hasMoveInput && forwardInput === 0 && rightInput !== 0) {
      maxSpeed *= 0.88;
    }

    const targetVx = hasMoveInput ? this.tempMoveDir.x * maxSpeed : 0;
    const targetVz = hasMoveInput ? this.tempMoveDir.z * maxSpeed : 0;

    // Smooth acceleration / deceleration (no instant arcade stops)
    const accelRate = hasMoveInput ? 11.5 : 10.5;
    const velLerp = 1 - Math.exp(-accelRate * dt);
    this.velocity.x += (targetVx - this.velocity.x) * velLerp;
    this.velocity.z += (targetVz - this.velocity.z) * velLerp;

    if (Math.hypot(this.velocity.x, this.velocity.z) < 0.01 && !hasMoveInput) {
      this.velocity.x = 0;
      this.velocity.z = 0;
    }

    // 4. Separate X / Z AABB sliding collision
    const colliderHeight = isCrouching ? CROUCHING_COLLIDER_HEIGHT : STANDING_COLLIDER_HEIGHT;

    if (this.velocity.x !== 0) {
      const nextX = this.position.x + this.velocity.x * dt;
      if (!this.collidesAt(nextX, this.position.z, colliderHeight, colliders)) {
        this.position.x = nextX;
      } else {
        this.position.x = this.resolveAxisX(this.position.x, nextX, this.position.z, colliderHeight, colliders);
        this.velocity.x = 0;
      }
    }

    if (this.velocity.z !== 0) {
      const nextZ = this.position.z + this.velocity.z * dt;
      if (!this.collidesAt(this.position.x, nextZ, colliderHeight, colliders)) {
        this.position.z = nextZ;
      } else {
        this.position.z = this.resolveAxisZ(this.position.x, this.position.z, nextZ, colliderHeight, colliders);
        this.velocity.z = 0;
      }
    }

    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    const isMoving = speed > 0.18;
    const isSprinting = canSprint && speed > WALK_SPEED * 1.15;

    // 5. Smooth chest-height spring-damper
    const targetHeight = isCrouching ? CROUCHING_CAMERA_HEIGHT : STANDING_CAMERA_HEIGHT;
    const hStiff = 70;
    const hDamp = 15;
    this.heightVel += (hStiff * (targetHeight - this.currentHeight) - hDamp * this.heightVel) * dt;
    this.currentHeight += this.heightVel * dt;

    // 6. Tactical Lean (Q / E or PS5 L1 / R1) with wall-collision clamp
    let leanTarget = 0;
    if (controlActive && !isSprinting) {
      const kbLean = (this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);
      const gpLean =
        usePs5 && gamepad
          ? (gamepad.leanRight ? 1 : 0) - (gamepad.leanLeft ? 1 : 0)
          : 0;
      leanTarget = THREE.MathUtils.clamp(kbLean + gpLean, -1, 1);
    }

    const lStiff = 68;
    const lDamp = 14.5;
    this.leanVel += (lStiff * (leanTarget - this.leanAmount) - lDamp * this.leanVel) * dt;
    this.leanAmount = THREE.MathUtils.clamp(this.leanAmount + this.leanVel * dt, -1, 1);

    const safeLeanOffset = this.computeSafeLeanOffset(
      this.leanAmount * LEAN_MAX_OFFSET,
      this.currentHeight,
      colliders
    );
    const effectiveLeanNorm = LEAN_MAX_OFFSET > 0 ? safeLeanOffset / LEAN_MAX_OFFSET : 0;

    // 7. FOV smooth transition (106° wide chest-cam -> 96° point-aim, or optic-specific focused ADS)
    const baseTargetFov = isAiming ? AIM_FOV : BASE_FOV;
    const focusedTargetFov = OPTIC_ADS_FOV[opticType];
    const targetFov = THREE.MathUtils.lerp(baseTargetFov, focusedTargetFov, adsBlend);
    const fovRate = adsBlend > 0.01 ? 14 : 10;
    const fovLerp = 1 - Math.exp(-fovRate * dt);
    if (Math.abs(targetFov - this.currentFov) > 0.01) {
      this.currentFov += (targetFov - this.currentFov) * fovLerp;
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // 8. Multi-harmonic Footstep Camera Motion & Breathing
    const shakeScale = settings.cameraShakeScale;
    const targetMoveIntensity = THREE.MathUtils.clamp(speed / WALK_SPEED, 0, 1.8);
    this.moveIntensity += (targetMoveIntensity - this.moveIntensity) * (1 - Math.exp(-10 * dt));
    this.sprintIntensity += ((isSprinting ? 1 : 0) - this.sprintIntensity) * (1 - Math.exp(-7 * dt));

    let footstepTriggered = false;
    let footstepSide: 'left' | 'right' = this.lastStepIndex % 2 === 0 ? 'left' : 'right';

    if (speed > 0.25) {
      // Stride frequency scales organically with horizontal speed
      const strideRate = speed * (isCrouching ? 2.9 : 2.52);
      this.stridePhase += strideRate * dt;

      const stepIndex = Math.floor(this.stridePhase / Math.PI);
      if (stepIndex > this.lastStepIndex) {
        this.lastStepIndex = stepIndex;
        footstepTriggered = true;
        footstepSide = stepIndex % 2 === 0 ? 'left' : 'right';
        this.pendingFootstep = true;
        this.pendingFootstepSprint = isSprinting;
        this.pendingFootstepCrouch = isCrouching;
      }
    }

    // Exertion & breathing
    if (isSprinting) {
      this.exertion = Math.min(1, this.exertion + dt * 0.45);
    } else {
      this.exertion = Math.max(0, this.exertion - dt * 0.16);
    }
    const breathHz = 0.27 + this.exertion * 0.48;
    this.breathPhase += dt * breathHz * Math.PI * 2;

    // Asymmetric heel-strike vertical jolt (sharp dip at step impact, softer rise)
    const p = this.stridePhase;
    const heelDip =
      -0.65 * Math.cos(2 * p) - 0.32 * Math.sin(4 * p) - 0.12 * Math.cos(6 * p);
    const stepAmpY = (0.022 + this.sprintIntensity * 0.026) * this.moveIntensity * shakeScale;
    const stepAmpX = (0.018 + this.sprintIntensity * 0.022) * this.moveIntensity * shakeScale;
    const stepRoll =
      Math.sin(p) * (0.013 + this.sprintIntensity * 0.022) * this.moveIntensity * shakeScale;
    const stepPitch =
      (-Math.cos(2 * p) * 0.55 - Math.sin(4 * p) * 0.35) *
      (0.008 + this.sprintIntensity * 0.016) *
      this.moveIntensity *
      shakeScale;

    // Breathing chest rise/fall & subtle micro-sway
    const breathAmp = (1 + this.exertion * 1.45) * Math.max(0.25, shakeScale) * (1 - this.breathHold * 0.7);
    const breathY = Math.sin(this.breathPhase) * 0.0045 * breathAmp;
    const breathX = Math.sin(this.breathPhase * 0.5) * 0.0025 * breathAmp;
    const breathPitch = Math.cos(this.breathPhase) * 0.0028 * breathAmp;
    const breathRoll = Math.sin(this.breathPhase * 0.5 + 0.7) * 0.0018 * breathAmp;

    // Dampen chest-bob during focused ADS so aimed shots feel steady and precise
    const adsBobDamp = THREE.MathUtils.lerp(1.0, opticType === 'scope' ? 0.14 : 0.28, adsBlend);
    const bobY = (heelDip * stepAmpY + breathY) * adsBobDamp;
    const bobX = (Math.sin(p) * stepAmpX + breathX) * adsBobDamp;
    const bobPitch = (stepPitch + breathPitch) * adsBobDamp;
    const bobRoll = (stepRoll + breathRoll) * adsBobDamp;

    // Track recent sprint momentum so braking from a sprint triggers a grounded chest-rig settle
    if (isSprinting) {
      this.recentSprintMomentum = Math.max(this.recentSprintMomentum, this.sprintIntensity);
    } else if (this.recentSprintMomentum > 0) {
      this.recentSprintMomentum *= Math.exp(-2.2 * dt);
      if (this.recentSprintMomentum < 0.005) this.recentSprintMomentum = 0;
    }

    // Extra organic motion layers (zero-allocation in-place spring-dampers)
    const fwdSpeed = this.velocity.x * this.tempForward.x + this.velocity.z * this.tempForward.z;
    const sideSpeed = this.velocity.x * this.tempRight.x + this.velocity.z * this.tempRight.z;
    const accX = (this.velocity.x - this.prevSpeedVec.x) / dt;
    const accZ = (this.velocity.z - this.prevSpeedVec.y) / dt;
    this.prevSpeedVec.set(this.velocity.x, this.velocity.z);
    const accFwd = THREE.MathUtils.clamp(accX * this.tempForward.x + accZ * this.tempForward.z, -25, 25);
    const accSide = THREE.MathUtils.clamp(accX * this.tempRight.x + accZ * this.tempRight.z, -25, 25);

    // Footstep impact impulse (small camera dip on heel strike)
    if (footstepTriggered) {
      this.stepDip.velocity -= (0.22 + this.sprintIntensity * 0.35) * Math.min(1.4, this.moveIntensity) * (isCrouching ? 0.6 : 1);
    }
    stepSpring(this.stepDip, 0, 420, 26, dt);

    // Stop settle: small downward bump + subtle gear/chest-rig micro-oscillation when halting from a sprint
    if (this.prevMoving && !isMoving) {
      this.settleY.velocity -= 0.18 + this.sprintIntensity * 0.25;
      this.accelPitch.velocity += 0.25 + this.sprintIntensity * 0.3;

      const sprintStop = Math.max(this.sprintIntensity, this.recentSprintMomentum);
      if (sprintStop > 0.2) {
        const stopMag = THREE.MathUtils.clamp((sprintStop - 0.15) / 0.85, 0, 1);
        const stopSide = this.lastStepIndex % 2 === 0 ? 1 : -1;
        this.rigSettleY.velocity -= 0.16 * stopMag;
        this.rigSettlePitch.velocity += 0.15 * stopMag;
        this.rigSettleRoll.velocity += stopSide * 0.12 * stopMag;
        this.recentSprintMomentum = 0;
      }
    }
    this.prevMoving = isMoving;
    stepSpring(this.settleY, 0, 180, 11, dt);
    stepSpring(this.rigSettleY, 0, 135, 7.8, dt);
    stepSpring(this.rigSettlePitch, 0, 115, 7.2, dt);
    stepSpring(this.rigSettleRoll, 0, 96, 6.8, dt);

    // Acceleration/decel body lean (pitch forward on accel, roll on strafe accel), underdamped
    stepSpring(
      this.accelPitch,
      -accFwd * 0.0016 + fwdSpeed * 0.0025 * (isSprinting ? 1.6 : 0.6),
      60,
      7.5,
      dt
    );
    stepSpring(
      this.accelRoll,
      -accSide * 0.0012 - sideSpeed * 0.004,
      60,
      8,
      dt
    );

    // Head lag behind turning
    stepSpring(
      this.headLagYaw,
      THREE.MathUtils.clamp(this.smoothTurnVelX * 0.018, -0.07, 0.07),
      90,
      10,
      dt
    );
    const turnRoll = THREE.MathUtils.clamp(-this.smoothTurnVelX * 0.012, -0.05, 0.05);

    // Held breath during ADS, deeper breathing afterwards
    this.breathHold += ((adsBlend > 0.6 && opticType !== 'iron' ? 1 : adsBlend > 0.6 ? 0.8 : 0) - this.breathHold) * (1 - Math.exp(-2.5 * dt));
    const breathDampen = 1 - this.breathHold * 0.7;

    // Micro-jitter / hand tremor scaled by fatigue, suppressed in ADS
    this.tremorT += dt;
    const tt = this.tremorT;
    const tremAmp = (0.00025 + this.exertion * 0.0016) * (1 - adsBlend * 0.85) * Math.max(0.2, shakeScale) * breathDampen;
    const trP = (Math.sin(tt * 17.3) + Math.sin(tt * 29.1 + 1.3) * 0.6) * tremAmp;
    const trY = (Math.sin(tt * 13.7 + 2.1) + Math.sin(tt * 23.9) * 0.6) * tremAmp;
    const trR = Math.sin(tt * 11.1 + 0.4) * tremAmp * 0.8;

    // Concussive shockwave spring-damper + decaying tremor rattle
    stepSpring(this.traumaPitch, 0, 58, 8.6, dt);
    stepSpring(this.traumaRoll, 0, 52, 8.0, dt);
    stepSpring(this.traumaYaw, 0, 62, 9.2, dt);
    this.traumaRattle *= Math.exp(-2.6 * dt);
    if (this.traumaRattle < 0.001) this.traumaRattle = 0;

    const traumaScale = Math.max(0.35, shakeScale);
    const rattleAmp = this.traumaRattle * 0.016 * traumaScale;
    const rattleP = (Math.sin(tt * 31.7) + Math.sin(tt * 47.3 + 0.9) * 0.55) * rattleAmp;
    const rattleY = (Math.sin(tt * 27.1 + 1.4) + Math.sin(tt * 43.1) * 0.5) * rattleAmp * 0.8;
    const rattleR = (Math.sin(tt * 35.3 + 2.2) + Math.cos(tt * 23.7) * 0.5) * rattleAmp * 1.15;

    const moveGate = (1 - adsBlend * 0.6) * shakeScale;
    // Figure-8 lateral sway with stride + sprint roll
    const fig8 = Math.sin(2 * p + 0.6) * 0.004 * this.moveIntensity * moveGate * (isCrouching ? 0.7 : 1);

    this.extraY = (this.stepDip.value * 0.02 + this.settleY.value * 0.05 + this.rigSettleY.value * 0.045) * moveGate;
    this.extraX = fig8;
    this.extraPitch = (this.accelPitch.value + this.stepDip.value * 0.18 + this.rigSettlePitch.value * 0.065) * moveGate + trP + this.traumaPitch.value * traumaScale + rattleP;
    this.extraYaw = this.headLagYaw.value * moveGate + trY + this.traumaYaw.value * traumaScale + rattleY;
    this.extraRoll = (this.accelRoll.value + this.rigSettleRoll.value * 0.055 + turnRoll * (1 - adsBlend * 0.7)) * moveGate + trR + this.traumaRoll.value * traumaScale + rattleR;

    // 9. Apply final transform to chest-mounted camera
    this.syncCameraTransform(
      safeLeanOffset,
      bobX,
      bobY,
      bobPitch,
      bobRoll,
      -effectiveLeanNorm * LEAN_MAX_ROLL
    );

    const normDiv = Math.max(deadzoneRad, 0.001);
    return {
      isMoving,
      isSprinting,
      isCrouching,
      leanAmount: effectiveLeanNorm,
      speed,
      stridePhase: this.stridePhase,
      footstepTriggered,
      footstepSide,
      turnVelocityX: this.smoothTurnVelX,
      turnVelocityY: this.smoothTurnVelY,
      breathPhase: this.breathPhase,
      freeAimX: THREE.MathUtils.clamp(-this.freeAimYaw / normDiv, -1, 1),
      freeAimY: THREE.MathUtils.clamp(this.freeAimPitch / normDiv, -1, 1),
    };
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    document.removeEventListener('mousemove', this.onMouseMoveBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockChangeBound);
    window.removeEventListener('blur', this.onWindowBlurBound);
    window.removeEventListener('touchstart', this.onTouchStartBound);
    this.keys.clear();
  }

  private syncCameraTransform(
    leanOffset: number,
    bobX: number,
    bobY: number,
    bobPitch: number,
    bobRoll: number,
    leanRoll: number
  ): void {
    const rightX = Math.cos(this.bodyYaw);
    const rightZ = -Math.sin(this.bodyYaw);
    const lateralTotal = CHEST_MOUNT_RIGHT_OFFSET + leanOffset + bobX + this.extraX;

    this.camera.position.set(
      this.position.x + rightX * lateralTotal,
      this.position.y + this.currentHeight + bobY + this.extraY,
      this.position.z + rightZ * lateralTotal
    );

    this.camera.rotation.set(
      THREE.MathUtils.clamp(this.bodyPitch + this.recoilPitch + bobPitch + this.extraPitch, -MAX_PITCH, MAX_PITCH),
      this.bodyYaw + this.recoilYaw + this.extraYaw,
      leanRoll + this.recoilRoll + bobRoll + this.extraRoll,
      'YXZ'
    );
  }

  private collidesAt(x: number, z: number, height: number, colliders: ColliderBox[]): boolean {
    const minY = this.position.y + 0.08;
    const maxY = this.position.y + height;
    this.tempBox.min.set(x - PLAYER_RADIUS, minY, z - PLAYER_RADIUS);
    this.tempBox.max.set(x + PLAYER_RADIUS, maxY, z + PLAYER_RADIUS);

    for (let i = 0; i < colliders.length; i++) {
      if (this.tempBox.intersectsBox(colliders[i].box)) {
        return true;
      }
    }
    return false;
  }

  private resolveAxisX(
    oldX: number,
    nextX: number,
    z: number,
    height: number,
    colliders: ColliderBox[]
  ): number {
    const minY = this.position.y + 0.08;
    const maxY = this.position.y + height;
    let resolved = nextX;
    const eps = 0.001;

    this.tempBox.min.set(resolved - PLAYER_RADIUS, minY, z - PLAYER_RADIUS);
    this.tempBox.max.set(resolved + PLAYER_RADIUS, maxY, z + PLAYER_RADIUS);

    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i].box;
      if (this.tempBox.intersectsBox(box)) {
        if (nextX > oldX) {
          resolved = Math.min(resolved, box.min.x - PLAYER_RADIUS - eps);
        } else {
          resolved = Math.max(resolved, box.max.x + PLAYER_RADIUS + eps);
        }
        this.tempBox.min.x = resolved - PLAYER_RADIUS;
        this.tempBox.max.x = resolved + PLAYER_RADIUS;
      }
    }

    return this.collidesAt(resolved, z, height, colliders) ? oldX : resolved;
  }

  private resolveAxisZ(
    x: number,
    oldZ: number,
    nextZ: number,
    height: number,
    colliders: ColliderBox[]
  ): number {
    const minY = this.position.y + 0.08;
    const maxY = this.position.y + height;
    let resolved = nextZ;
    const eps = 0.001;

    this.tempBox.min.set(x - PLAYER_RADIUS, minY, resolved - PLAYER_RADIUS);
    this.tempBox.max.set(x + PLAYER_RADIUS, maxY, resolved + PLAYER_RADIUS);

    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i].box;
      if (this.tempBox.intersectsBox(box)) {
        if (nextZ > oldZ) {
          resolved = Math.min(resolved, box.min.z - PLAYER_RADIUS - eps);
        } else {
          resolved = Math.max(resolved, box.max.z + PLAYER_RADIUS + eps);
        }
        this.tempBox.min.z = resolved - PLAYER_RADIUS;
        this.tempBox.max.z = resolved + PLAYER_RADIUS;
      }
    }

    return this.collidesAt(x, resolved, height, colliders) ? oldZ : resolved;
  }

  private leanProbeCollides(
    offset: number,
    rightX: number,
    rightZ: number,
    camY: number,
    colliders: ColliderBox[]
  ): boolean {
    const probeR = 0.22;
    const px = this.position.x + rightX * (CHEST_MOUNT_RIGHT_OFFSET + offset);
    const pz = this.position.z + rightZ * (CHEST_MOUNT_RIGHT_OFFSET + offset);
    this.tempBox.min.set(px - probeR, camY - 0.18, pz - probeR);
    this.tempBox.max.set(px + probeR, camY + 0.18, pz + probeR);
    for (let i = 0; i < colliders.length; i++) {
      if (this.tempBox.intersectsBox(colliders[i].box)) {
        return true;
      }
    }
    return false;
  }

  private computeSafeLeanOffset(
    desiredOffset: number,
    camHeight: number,
    colliders: ColliderBox[]
  ): number {
    if (Math.abs(desiredOffset) < 0.002) {
      return desiredOffset;
    }

    const rightX = Math.cos(this.bodyYaw);
    const rightZ = -Math.sin(this.bodyYaw);
    const camY = this.position.y + camHeight;

    // Test full desired lean first (fast path)
    if (!this.leanProbeCollides(desiredOffset, rightX, rightZ, camY, colliders)) {
      return desiredOffset;
    }

    // Binary search maximum collision-free lean offset
    let lo = 0;
    let hi = 1;
    for (let iter = 0; iter < 5; iter++) {
      const mid = (lo + hi) * 0.5;
      if (this.leanProbeCollides(desiredOffset * mid, rightX, rightZ, camY, colliders)) {
        hi = mid;
      } else {
        lo = mid;
      }
    }
    return desiredOffset * lo;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.keys.add(e.code);
    if (e.code === 'KeyC' && !e.repeat && this.isActive()) {
      this.crouchToggled = !this.crouchToggled;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private handleTouchStart(): void {
    this.lastTouchTime = performance.now();
    this.cursorNormX = 0;
    this.lastClientX = null;
    this.lastClientY = null;
  }

  private handleMouseMove(e: MouseEvent): void {
    if (this.pointerLocked) {
      // Guard against occasional browser pointer-lock spike jumps
      const mx = THREE.MathUtils.clamp(e.movementX, -180, 180);
      const my = THREE.MathUtils.clamp(e.movementY, -180, 180);
      this.pendingMouseX += mx;
      this.pendingMouseY += my;
      return;
    }

    if (!this.active) return;

    // Ignore synthetic compatibility mousemove events fired after touch input on mobile WebViews
    if (this.lastTouchTime > 0 && performance.now() - this.lastTouchTime < 650) {
      return;
    }

    const w = Math.max(1, window.innerWidth);
    this.cursorNormX = THREE.MathUtils.clamp((e.clientX / w) * 2 - 1, -1, 1);

    if (this.lastClientX === null || this.lastClientY === null) {
      this.lastClientX = e.clientX;
      this.lastClientY = e.clientY;
      return;
    }

    const dx = THREE.MathUtils.clamp(e.clientX - this.lastClientX, -140, 140);
    const dy = THREE.MathUtils.clamp(e.clientY - this.lastClientY, -140, 140);
    this.lastClientX = e.clientX;
    this.lastClientY = e.clientY;

    this.pendingMouseX += dx * 1.15;
    this.pendingMouseY += dy * 1.15;
  }

  private handlePointerLockChange(): void {
    const wasLocked = this.pointerLocked;
    this.pointerLocked = document.pointerLockElement === this.domElement;
    if (this.pointerLocked) {
      this.active = true;
    } else if (wasLocked) {
      // User pressed Esc to exit real pointer lock
      this.active = false;
      this.keys.clear();
      this.pendingMouseX = 0;
      this.pendingMouseY = 0;
    }
  }

  private handleWindowBlur(): void {
    this.keys.clear();
    this.pendingMouseX = 0;
    this.pendingMouseY = 0;
    this.lastClientX = null;
    this.lastClientY = null;
  }
}
