import * as THREE from 'three';
import type { ColliderBox, MovementState } from '../types/bodycam';
import type {
  HitMarkerState,
  StairVolume,
  TacticalMovementState,
} from '../types/battlefield';

// ============================================================================
// Tunables — Battlefield 6 Tactical FPS Movement & Combat Feel
// ============================================================================

const PLAYER_RADIUS = 0.36;
const STANDING_HEIGHT = 1.75;
const SLIDE_COLLIDER_HEIGHT = 1.05;

const GRAVITY = -19.5;
const JUMP_VELOCITY = 6.5;
const TERMINAL_VELOCITY = -28.0;

// Tactical Sprint
const TAC_SPRINT_DOUBLE_TAP_WINDOW = 0.34;
const TAC_SPRINT_SPEED_BOOST = 1.95; // extra m/s layered on top of base sprint
const TAC_SPRINT_FOV_KICK = 7.5; // degrees
const STAMINA_DRAIN_RATE = 0.24; // ~4.1s continuous tac-sprint
const STAMINA_REGEN_RATE = 0.2;
const STAMINA_REGEN_DELAY = 0.65;

// Crouch-Slide
const SLIDE_DURATION = 0.68;
const SLIDE_COOLDOWN = 0.45;
const SLIDE_INITIAL_SPEED = 7.6;
const SLIDE_END_SPEED = 2.0;
const SLIDE_CAMERA_DROP = -0.52;
const SLIDE_CAMERA_ROLL = THREE.MathUtils.degToRad(6.5);
const SLIDE_FOV_KICK = 5.0;

// Mantle / Vault
const VAULT_DURATION = 0.34;
const VAULT_MIN_LEDGE = 0.42;
const VAULT_MAX_LEDGE = 1.48;
const VAULT_PROBE_DIST = 0.92;
const VAULT_FORWARD_CLEAR = 0.65;

// Floor / Stair Support
const STEP_UP_MAX = 0.42;
const GROUND_SNAP_EPS = 0.14;

// Combat Feel
const HITMARKER_DURATION = 0.22;
const KILL_HITMARKER_DURATION = 0.34;

export interface TacticalMovementCallbacks {
  onSlideStart?: () => void;
  onVaultStart?: () => void;
  onJump?: () => void;
  onLand?: (impactSpeed: number) => void;
  onTacSprintStart?: () => void;
}

export interface TacticalMovementUpdateParams {
  /** Player feet world position (mutated in-place for slide, vault, stairs, jump/gravity). */
  playerPos: THREE.Vector3;
  /** Current horizontal facing yaw (radians, matching BodycamController: fwd = (-sin(yaw), 0, -cos(yaw))). */
  playerYaw: number;
  /** Base locomotion state from BodycamController. */
  movement: MovementState;
  /** Whether player is aiming (point-aim or focused ADS). */
  isAiming: boolean;
  /** Whether player is currently firing. */
  isFiring?: boolean;
  /** Active level AABB colliders (including destructible panels and rubble). */
  colliders: ColliderBox[];
  /** Enterable building stair volumes for smooth multi-floor navigation. */
  stairs: StairVolume[];
  /** Whether gameplay input is currently active. */
  active?: boolean;
}

export interface WeaponFeelOffsets {
  /** 0..1 tactical sprint rifle-up blend */
  sprintRaise: number;
  /** -1..+1 slide weapon cant */
  slideCant: number;
  /** 0..1 vault dip blend */
  vaultDip: number;
  /** Additive vertical camera/weapon recoil kick */
  recoilKick: number;
}

export interface CameraShakeOffset {
  pitch: number;
  yaw: number;
  roll: number;
}

export class TacticalMovement {
  private readonly callbacks: TacticalMovementCallbacks;

  // Input tracking
  private readonly keys = new Set<string>();
  private lastShiftDownTime = -10;
  private tacSprintLatch = false;
  private pendingJumpOrVault = false;
  private pendingSlide = false;
  private slideRollSign = 1;

  // Movement state
  private classSpeedMul = 1.0;
  private stamina = 1.0;
  private staminaRegenDelay = 0;

  private isTacticalSprinting = false;
  private tacSprintBlend = 0;

  private isSliding = false;
  private slideTimer = 0;
  private slideCooldown = 0;
  private readonly slideDir = new THREE.Vector3(0, 0, -1);

  private isVaulting = false;
  private vaultProgress = 0;
  private readonly vaultStart = new THREE.Vector3();
  private readonly vaultApex = new THREE.Vector3();
  private readonly vaultEnd = new THREE.Vector3();

  // Vertical physics (jump, gravity, stairs, multi-floor slabs)
  private isGrounded = true;
  private verticalVelocity = 0;

  // Smooth camera offsets
  private cameraOffsetY = 0;
  private cameraRollOffset = 0;
  private fovOffset = 0;
  private landingDip = 0;
  private landingDipVel = 0;

  // Dynamic Combat Feel (suppression, trauma shake, hitmarkers)
  private suppression = 0;
  private trauma = 0;
  private shakeTime = 0;
  private readonly shakeOffset: CameraShakeOffset = { pitch: 0, yaw: 0, roll: 0 };

  private hitMarkerTimer = 0;
  private hitMarkerDuration = HITMARKER_DURATION;
  private hitMarkerKind: HitMarkerState['kind'] = 'hit';

  // Reusable scratch objects (zero per-frame allocations)
  private readonly tmpBox = new THREE.Box3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly outState: TacticalMovementState = {
    isSliding: false,
    slideTimer: 0,
    isVaulting: false,
    vaultProgress: 0,
    isTacticalSprinting: false,
    stamina: 1,
    isGrounded: true,
    verticalVelocity: 0,
    cameraOffsetY: 0,
    cameraRollOffset: 0,
    fovOffset: 0,
  };
  private readonly outWeaponOffsets: WeaponFeelOffsets = {
    sprintRaise: 0,
    slideCant: 0,
    vaultDip: 0,
    recoilKick: 0,
  };

  // Bound listeners
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;

  constructor(callbacks: TacticalMovementCallbacks = {}) {
    this.callbacks = callbacks;

    this.onKeyDownBound = this.handleKeyDown.bind(this);
    this.onKeyUpBound = this.handleKeyUp.bind(this);
    this.onBlurBound = this.handleBlur.bind(this);

    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);
  }

  public setClassSpeedMultiplier(mul: number): void {
    this.classSpeedMul = THREE.MathUtils.clamp(mul, 0.75, 1.35);
  }

  public reset(): void {
    this.keys.clear();
    this.tacSprintLatch = false;
    this.pendingJumpOrVault = false;
    this.pendingSlide = false;
    this.stamina = 1.0;
    this.staminaRegenDelay = 0;
    this.isTacticalSprinting = false;
    this.tacSprintBlend = 0;
    this.isSliding = false;
    this.slideTimer = 0;
    this.slideCooldown = 0;
    this.isVaulting = false;
    this.vaultProgress = 0;
    this.isGrounded = true;
    this.verticalVelocity = 0;
    this.cameraOffsetY = 0;
    this.cameraRollOffset = 0;
    this.fovOffset = 0;
    this.landingDip = 0;
    this.landingDipVel = 0;
    this.suppression = 0;
    this.trauma = 0;
    this.hitMarkerTimer = 0;
  }

  // --------------------------------------------------------------------------
  // Combat Feel Hooks (Suppression, Camera Trauma, Hitmarkers)
  // --------------------------------------------------------------------------

  /** Adds near-miss bullet suppression [0..1] for vignette/audio-ducking feel. */
  public addSuppression(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.suppression = Math.min(1, this.suppression + amount);
  }

  public getSuppression(): number {
    return this.suppression;
  }

  /** Adds trauma [0..1] for explosions, RPG shockwaves, and skyscraper collapses. */
  public addCameraTrauma(amount: number): void {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.trauma = Math.min(1, this.trauma + amount);
  }

  public getCameraShake(): Readonly<CameraShakeOffset> {
    return this.shakeOffset;
  }

  public triggerHitMarker(kind: HitMarkerState['kind']): void {
    this.hitMarkerKind = kind;
    this.hitMarkerDuration =
      kind === 'kill' || kind === 'headshot' ? KILL_HITMARKER_DURATION : HITMARKER_DURATION;
    this.hitMarkerTimer = this.hitMarkerDuration;
  }

  public getHitMarkerState(): HitMarkerState {
    if (this.hitMarkerTimer <= 0) {
      return { active: false, kind: this.hitMarkerKind, intensity: 0 };
    }
    return {
      active: true,
      kind: this.hitMarkerKind,
      intensity: THREE.MathUtils.clamp(this.hitMarkerTimer / this.hitMarkerDuration, 0, 1),
    };
  }

  public getWeaponOffsets(): Readonly<WeaponFeelOffsets> {
    return this.outWeaponOffsets;
  }

  public getState(): Readonly<TacticalMovementState> {
    return this.outState;
  }

  // --------------------------------------------------------------------------
  // Main Frame Update
  // --------------------------------------------------------------------------

  public update(rawDt: number, params: TacticalMovementUpdateParams): TacticalMovementState {
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    const {
      playerPos,
      playerYaw,
      movement,
      isAiming,
      isFiring = false,
      colliders,
      stairs,
      active = true,
    } = params;

    this.tmpFwd.set(-Math.sin(playerYaw), 0, -Math.cos(playerYaw));
    this.tmpRight.set(Math.cos(playerYaw), 0, -Math.sin(playerYaw));

    // Cooldowns & combat feel decay
    if (this.slideCooldown > 0) this.slideCooldown = Math.max(0, this.slideCooldown - dt);
    if (this.staminaRegenDelay > 0) this.staminaRegenDelay = Math.max(0, this.staminaRegenDelay - dt);
    if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);

    this.suppression = Math.max(0, this.suppression - dt * 0.42);
    this.updateCameraTrauma(dt);

    // 1. Active Vault / Mantle
    if (this.isVaulting) {
      this.vaultProgress = Math.min(1, this.vaultProgress + dt / VAULT_DURATION);
      const t = this.vaultProgress;
      const smooth = t * t * (3 - 2 * t);
      // Quadratic Bezier arc: start -> apex -> end
      const inv = 1 - smooth;
      playerPos.x = inv * inv * this.vaultStart.x + 2 * inv * smooth * this.vaultApex.x + smooth * smooth * this.vaultEnd.x;
      playerPos.y = inv * inv * this.vaultStart.y + 2 * inv * smooth * this.vaultApex.y + smooth * smooth * this.vaultEnd.y;
      playerPos.z = inv * inv * this.vaultStart.z + 2 * inv * smooth * this.vaultApex.z + smooth * smooth * this.vaultEnd.z;

      this.verticalVelocity = 0;
      this.isGrounded = false;
      this.isSliding = false;
      this.isTacticalSprinting = false;

      if (this.vaultProgress >= 1) {
        this.isVaulting = false;
        this.vaultProgress = 0;
        this.isGrounded = true;
        this.landingDipVel -= 1.2;
      }

      this.pendingJumpOrVault = false;
      this.pendingSlide = false;
    } else {
      // 2. Tactical Sprint evaluation
      const shiftHeld = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      const forwardHeld = this.keys.has('KeyW');
      const canTacSprint =
        active &&
        !this.isSliding &&
        !movement.isCrouching &&
        !isAiming &&
        !isFiring &&
        this.isGrounded &&
        forwardHeld &&
        shiftHeld &&
        (this.tacSprintLatch || movement.isSprinting) &&
        this.stamina > (this.isTacticalSprinting ? 0.02 : 0.16);

      if (canTacSprint) {
        if (!this.isTacticalSprinting) {
          this.isTacticalSprinting = true;
          this.callbacks.onTacSprintStart?.();
        }
        this.stamina = Math.max(0, this.stamina - STAMINA_DRAIN_RATE * dt);
        this.staminaRegenDelay = STAMINA_REGEN_DELAY;

        // Apply extra tactical sprint burst displacement with collision check
        const extraDist = TAC_SPRINT_SPEED_BOOST * this.classSpeedMul * dt;
        this.tryMoveHorizontal(playerPos, this.tmpFwd.x * extraDist, this.tmpFwd.z * extraDist, STANDING_HEIGHT, colliders);
      } else {
        this.isTacticalSprinting = false;
        if (!shiftHeld) this.tacSprintLatch = false;
        if (this.staminaRegenDelay <= 0) {
          this.stamina = Math.min(1, this.stamina + STAMINA_REGEN_RATE * dt);
        }
      }

      // Apply class speed delta when moving normally (if classSpeedMul != 1)
      if (active && movement.isMoving && !this.isSliding && Math.abs(this.classSpeedMul - 1) > 0.005) {
        const deltaSpeed = movement.speed * (this.classSpeedMul - 1) * dt;
        if (Math.abs(deltaSpeed) > 0.0001) {
          const strafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
          const fwd = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
          const len = Math.hypot(fwd, strafe);
          if (len > 0.01) {
            const dx = (this.tmpFwd.x * fwd + this.tmpRight.x * strafe) / len;
            const dz = (this.tmpFwd.z * fwd + this.tmpRight.z * strafe) / len;
            this.tryMoveHorizontal(
              playerPos,
              dx * deltaSpeed,
              dz * deltaSpeed,
              movement.isCrouching ? SLIDE_COLLIDER_HEIGHT : STANDING_HEIGHT,
              colliders,
            );
          }
        }
      }

      // 3. Crouch-Slide trigger & momentum
      if (
        active &&
        this.pendingSlide &&
        !this.isSliding &&
        this.slideCooldown <= 0 &&
        this.isGrounded &&
        (movement.isSprinting || this.isTacticalSprinting || movement.speed > 3.2) &&
        this.stamina >= 0.12
      ) {
        this.isSliding = true;
        this.slideTimer = SLIDE_DURATION;
        this.slideCooldown = SLIDE_DURATION + SLIDE_COOLDOWN;
        this.isTacticalSprinting = false;
        this.stamina = Math.max(0, this.stamina - 0.14);
        this.staminaRegenDelay = STAMINA_REGEN_DELAY;
        this.slideDir.copy(this.tmpFwd);
        const strafe = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
        this.slideRollSign = strafe !== 0 ? Math.sign(strafe) : (Math.random() < 0.5 ? 1 : -1);
        this.callbacks.onSlideStart?.();
      }
      this.pendingSlide = false;

      if (this.isSliding) {
        this.slideTimer -= dt;
        if (this.slideTimer <= 0 || !active) {
          this.isSliding = false;
          this.slideTimer = 0;
        } else {
          const frac = this.slideTimer / SLIDE_DURATION; // 1 -> 0
          const slideSpeed = THREE.MathUtils.lerp(SLIDE_END_SPEED, SLIDE_INITIAL_SPEED, frac * frac) * this.classSpeedMul;
          // Subtract approximate base crouch speed so net displacement feels crisp
          const netSlide = Math.max(0, slideSpeed - 1.35) * dt;
          this.tryMoveHorizontal(
            playerPos,
            this.slideDir.x * netSlide,
            this.slideDir.z * netSlide,
            SLIDE_COLLIDER_HEIGHT,
            colliders,
          );
        }
      }

      // 4. Spacebar: Mantle/Vault check first, else Jump
      if (active && this.pendingJumpOrVault) {
        this.pendingJumpOrVault = false;
        if (this.tryStartVault(playerPos, colliders)) {
          this.isSliding = false;
          this.callbacks.onVaultStart?.();
        } else if (this.isGrounded) {
          this.isSliding = false;
          this.isGrounded = false;
          this.verticalVelocity = JUMP_VELOCITY;
          this.callbacks.onJump?.();
        }
      }

      // 5. Stair Climbing & Vertical Gravity / Multi-Floor Slab Support
      if (!this.isVaulting) {
        this.updateVerticalSupport(dt, playerPos, colliders, stairs);
      }
    }

    // 6. Smooth Camera Offsets & Weapon Feel Blends
    const tacTarget = this.isTacticalSprinting ? 1 : 0;
    this.tacSprintBlend += (tacTarget - this.tacSprintBlend) * (1 - Math.exp(-10 * dt));

    // Landing dip spring
    this.landingDipVel += (-260 * this.landingDip - 20 * this.landingDipVel) * dt;
    this.landingDip += this.landingDipVel * dt;

    let targetCamY = this.landingDip;
    let targetRoll = 0;
    let targetFov = 0;

    if (this.isSliding) {
      const slideFrac = Math.sin((this.slideTimer / SLIDE_DURATION) * Math.PI);
      targetCamY += SLIDE_CAMERA_DROP * Math.max(0.45, slideFrac);
      targetRoll += SLIDE_CAMERA_ROLL * this.slideRollSign * slideFrac;
      targetFov += SLIDE_FOV_KICK * slideFrac;
    } else if (this.isVaulting) {
      const vArc = Math.sin(this.vaultProgress * Math.PI);
      targetCamY += -0.14 * vArc;
      targetRoll += THREE.MathUtils.degToRad(4.5) * vArc;
      targetFov += 3.5 * vArc;
    } else if (this.isTacticalSprinting) {
      targetFov += TAC_SPRINT_FOV_KICK * this.tacSprintBlend;
    }

    const camLerp = 1 - Math.exp(-14 * dt);
    this.cameraOffsetY += (targetCamY - this.cameraOffsetY) * camLerp;
    this.cameraRollOffset += (targetRoll - this.cameraRollOffset) * camLerp;
    this.fovOffset += (targetFov - this.fovOffset) * (1 - Math.exp(-9 * dt));

    // Weapon animation feel hooks
    this.outWeaponOffsets.sprintRaise = this.tacSprintBlend;
    this.outWeaponOffsets.slideCant = this.isSliding
      ? this.slideRollSign * Math.sin((this.slideTimer / SLIDE_DURATION) * Math.PI)
      : 0;
    this.outWeaponOffsets.vaultDip = this.isVaulting ? Math.sin(this.vaultProgress * Math.PI) : 0;
    this.outWeaponOffsets.recoilKick = this.shakeOffset.pitch;

    // Populate zero-alloc output struct
    this.outState.isSliding = this.isSliding;
    this.outState.slideTimer = this.slideTimer;
    this.outState.isVaulting = this.isVaulting;
    this.outState.vaultProgress = this.vaultProgress;
    this.outState.isTacticalSprinting = this.isTacticalSprinting;
    this.outState.stamina = this.stamina;
    this.outState.isGrounded = this.isGrounded;
    this.outState.verticalVelocity = this.verticalVelocity;
    this.outState.cameraOffsetY = this.cameraOffsetY;
    this.outState.cameraRollOffset = this.cameraRollOffset + this.shakeOffset.roll;
    this.outState.fovOffset = this.fovOffset;

    return this.outState;
  }

  /**
   * Optional convenience helper to layer TacticalMovement offsets directly onto
   * the camera after BodycamController.update().
   */
  public applyToCamera(camera: THREE.PerspectiveCamera, baseFov?: number): void {
    camera.position.y += this.outState.cameraOffsetY;
    camera.rotation.x += this.shakeOffset.pitch;
    camera.rotation.y += this.shakeOffset.yaw;
    camera.rotation.z += this.outState.cameraRollOffset;

    if (baseFov !== undefined && Math.abs(this.outState.fovOffset) > 0.02) {
      const target = THREE.MathUtils.clamp(baseFov + this.outState.fovOffset, 30, 122);
      if (Math.abs(camera.fov - target) > 0.02) {
        camera.fov = target;
        camera.updateProjectionMatrix();
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onBlurBound);
    this.keys.clear();
  }

  // --------------------------------------------------------------------------
  // Internal Physics Helpers
  // --------------------------------------------------------------------------

  private updateCameraTrauma(dt: number): void {
    this.shakeTime += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.15);
    const t2 = this.trauma * this.trauma;
    if (t2 < 0.0001) {
      this.shakeOffset.pitch = 0;
      this.shakeOffset.yaw = 0;
      this.shakeOffset.roll = 0;
      return;
    }
    const s = this.shakeTime;
    this.shakeOffset.pitch = (Math.sin(s * 34.7) + Math.cos(s * 53.1) * 0.5) * 0.045 * t2;
    this.shakeOffset.yaw = (Math.cos(s * 29.3) + Math.sin(s * 47.9) * 0.5) * 0.038 * t2;
    this.shakeOffset.roll = (Math.sin(s * 39.1 + 1.2) + Math.cos(s * 24.7) * 0.4) * 0.062 * t2;
  }

  private tryStartVault(playerPos: THREE.Vector3, colliders: ColliderBox[]): boolean {
    // Probe forward at chest/waist height for a climbable obstacle
    const probeX = playerPos.x + this.tmpFwd.x * VAULT_PROBE_DIST;
    const probeZ = playerPos.z + this.tmpFwd.z * VAULT_PROBE_DIST;

    let bestTopY = -Infinity;
    let found = false;

    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i].box;
      if (
        probeX + PLAYER_RADIUS < b.min.x ||
        probeX - PLAYER_RADIUS > b.max.x ||
        probeZ + PLAYER_RADIUS < b.min.z ||
        probeZ - PLAYER_RADIUS > b.max.z
      ) {
        continue;
      }
      const ledgeHeight = b.max.y - playerPos.y;
      if (ledgeHeight >= VAULT_MIN_LEDGE && ledgeHeight <= VAULT_MAX_LEDGE) {
        if (b.max.y > bestTopY) {
          bestTopY = b.max.y;
          found = true;
        }
      }
    }

    if (!found) return false;

    // Verify landing spot on top of the ledge is clear of headroom obstructions
    const endX = playerPos.x + this.tmpFwd.x * (VAULT_PROBE_DIST + VAULT_FORWARD_CLEAR * 0.5);
    const endZ = playerPos.z + this.tmpFwd.z * (VAULT_PROBE_DIST + VAULT_FORWARD_CLEAR * 0.5);
    const endY = bestTopY + 0.02;

    if (this.collidesAt(endX, endY, endZ, STANDING_HEIGHT * 0.85, colliders)) {
      return false;
    }

    this.isVaulting = true;
    this.vaultProgress = 0;
    this.vaultStart.copy(playerPos);
    this.vaultEnd.set(endX, endY, endZ);
    this.vaultApex.set(
      (playerPos.x + endX) * 0.5,
      Math.max(playerPos.y, endY) + 0.32,
      (playerPos.z + endZ) * 0.5,
    );
    return true;
  }

  private updateVerticalSupport(
    dt: number,
    playerPos: THREE.Vector3,
    colliders: ColliderBox[],
    stairs: StairVolume[],
  ): void {
    // Check if inside an enterable building StairVolume first
    const stairY = this.sampleStairElevation(playerPos, stairs);

    // Find highest walkable support surface (floor slab, rooftop, rubble mound, ground y=0)
    let supportY = 0;
    const maxStepY = playerPos.y + STEP_UP_MAX;

    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i].box;
      if (
        playerPos.x + PLAYER_RADIUS * 0.85 < b.min.x ||
        playerPos.x - PLAYER_RADIUS * 0.85 > b.max.x ||
        playerPos.z + PLAYER_RADIUS * 0.85 < b.min.z ||
        playerPos.z - PLAYER_RADIUS * 0.85 > b.max.z
      ) {
        continue;
      }
      if (b.max.y <= maxStepY && b.max.y > supportY) {
        supportY = b.max.y;
      }
    }

    if (stairY !== null && stairY > supportY) {
      supportY = stairY;
    }

    if (this.isGrounded && this.verticalVelocity <= 0) {
      const diff = supportY - playerPos.y;
      if (diff >= -GROUND_SNAP_EPS && diff <= STEP_UP_MAX) {
        // Smoothly step up/down stairs or floor slabs
        if (stairY !== null) {
          playerPos.y += (supportY - playerPos.y) * Math.min(1, dt * 18);
        } else {
          playerPos.y = supportY;
        }
        this.verticalVelocity = 0;
        return;
      }
      if (diff < -GROUND_SNAP_EPS) {
        this.isGrounded = false;
      }
    }

    // Airborne gravity integration
    this.verticalVelocity = Math.max(TERMINAL_VELOCITY, this.verticalVelocity + GRAVITY * dt);
    const nextY = playerPos.y + this.verticalVelocity * dt;

    // Ceiling check when jumping upward
    if (this.verticalVelocity > 0) {
      if (this.collidesAt(playerPos.x, nextY, playerPos.z, STANDING_HEIGHT, colliders)) {
        this.verticalVelocity = 0;
      } else {
        playerPos.y = nextY;
      }
      return;
    }

    // Landing check
    if (nextY <= supportY) {
      const impact = -this.verticalVelocity;
      playerPos.y = supportY;
      this.verticalVelocity = 0;
      this.isGrounded = true;
      if (impact > 3.2) {
        this.landingDipVel -= Math.min(3.5, impact * 0.28);
        this.callbacks.onLand?.(impact);
      }
    } else {
      playerPos.y = nextY;
      this.isGrounded = false;
    }
  }

  private sampleStairElevation(pos: THREE.Vector3, stairs: StairVolume[]): number | null {
    let bestY: number | null = null;
    for (let i = 0; i < stairs.length; i++) {
      const s = stairs[i];
      const b = s.box;
      if (
        pos.x < b.min.x - 0.15 ||
        pos.x > b.max.x + 0.15 ||
        pos.z < b.min.z - 0.15 ||
        pos.z > b.max.z + 0.15
      ) {
        continue;
      }
      if (pos.y < s.minY - 0.85 || pos.y > s.maxY + 0.85) {
        continue;
      }
      let t = 0;
      if (s.axis === 'x') {
        const span = Math.max(0.1, b.max.x - b.min.x);
        t = THREE.MathUtils.clamp((pos.x - b.min.x) / span, 0, 1);
      } else {
        const span = Math.max(0.1, b.max.z - b.min.z);
        t = THREE.MathUtils.clamp((pos.z - b.min.z) / span, 0, 1);
      }
      if (s.direction < 0) t = 1 - t;
      const elev = THREE.MathUtils.lerp(s.minY, s.maxY, t);
      if (bestY === null || Math.abs(elev - pos.y) < Math.abs(bestY - pos.y)) {
        bestY = elev;
      }
    }
    return bestY;
  }

  private tryMoveHorizontal(
    pos: THREE.Vector3,
    dx: number,
    dz: number,
    height: number,
    colliders: ColliderBox[],
  ): void {
    if (dx !== 0) {
      const nx = pos.x + dx;
      if (!this.collidesAt(nx, pos.y, pos.z, height, colliders)) {
        pos.x = nx;
      }
    }
    if (dz !== 0) {
      const nz = pos.z + dz;
      if (!this.collidesAt(pos.x, pos.y, nz, height, colliders)) {
        pos.z = nz;
      }
    }
  }

  private collidesAt(
    x: number,
    y: number,
    z: number,
    height: number,
    colliders: ColliderBox[],
  ): boolean {
    this.tmpBox.min.set(x - PLAYER_RADIUS, y + STEP_UP_MAX, z - PLAYER_RADIUS);
    this.tmpBox.max.set(x + PLAYER_RADIUS, y + height, z + PLAYER_RADIUS);
    for (let i = 0; i < colliders.length; i++) {
      if (this.tmpBox.intersectsBox(colliders[i].box)) {
        return true;
      }
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // Input Listeners
  // --------------------------------------------------------------------------

  private handleKeyDown(e: KeyboardEvent): void {
    this.keys.add(e.code);
    if (e.repeat) return;

    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      const now = performance.now() * 0.001;
      if (now - this.lastShiftDownTime <= TAC_SPRINT_DOUBLE_TAP_WINDOW) {
        this.tacSprintLatch = true;
      }
      this.lastShiftDownTime = now;
    } else if (e.code === 'Space') {
      this.pendingJumpOrVault = true;
    } else if (e.code === 'KeyC' || e.code === 'ControlLeft' || e.code === 'ControlRight') {
      this.pendingSlide = true;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
    if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
      this.tacSprintLatch = false;
    }
  }

  private handleBlur(): void {
    this.keys.clear();
    this.tacSprintLatch = false;
    this.pendingJumpOrVault = false;
    this.pendingSlide = false;
  }
}
