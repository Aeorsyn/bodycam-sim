import * as THREE from 'three';
import {
  OPTIC_ORDER,
  type AdsRenderState,
  type BodycamSettings,
  type MovementState,
  type OpticType,
  type TargetHitResult,
  type WeaponState,
} from '../types/bodycam';
import {
  applyWeaponVisualVariant,
  buildCarbine,
  buildPistol,
  buildPlateCarrier,
  createWeaponMaterials,
  type CarbineParts,
  type PistolParts,
  type Tracker,
  type WeaponAnchors,
} from './WeaponModels';
import type { ComputedWeaponStats, ItemRarity, WeaponId } from '../types/weapons';

export type ReloadEventType = 'start' | 'mag_out' | 'mag_in' | 'slide';

export interface WeaponShotEvent {
  origin: THREE.Vector3;
  direction: THREE.Vector3;
  weaponType: 'pistol' | 'carbine';
  weaponId?: WeaponId;
  damage?: number;
  suppressed?: boolean;
  armorPen?: number;
}

export interface WeaponUpdateResult {
  state: WeaponState;
  recoilKick: { pitch: number; yaw: number; roll: number };
  firedHit: TargetHitResult | null;
  shots: WeaponShotEvent[];
  dryFireEvent: boolean;
  reloadEvent: ReloadEventType | null;
  toggleLightEvent: boolean;
}

interface ShellCasing {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  age: number;
  lifetime: number;
  active: boolean;
  bounced: boolean;
}

interface SmokePuff {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  maxOpacity: number;
  spinRate: number;
  curlPhase: number;
  curlFreq: number;
  curlAmp: number;
  warmFlash: number;
  active: boolean;
}

const PISTOL_MAX_AMMO = 15;
const CARBINE_MAX_AMMO = 30;
const PISTOL_FIRE_INTERVAL = 0.115;
const CARBINE_FIRE_INTERVAL = 60 / 700; // 700 RPM
const TACTICAL_RELOAD_DURATION = 1.55;
const EMPTY_RELOAD_DURATION = 2.15;
const EMPTY_AUTO_RELOAD_DELAY = 0.35;
const HOLSTER_DURATION = 0.2;
const DRAW_DURATION = 0.26;

// Deterministic slight horizontal drift patterns (radians per shot, pitch-dominant climb)
const CARBINE_YAW_PATTERN = [
  0.0012, 0.0024, 0.0038, 0.0046, 0.0042, 0.0028, 0.0008, -0.0018, -0.0042,
  -0.005, -0.0038, -0.0018, 0.001, 0.0032, 0.0036,
];
const PISTOL_YAW_PATTERN = [0.0014, 0.002, -0.001, 0.0024, -0.0014];

export class WeaponRig {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;

  // Rig hierarchy attached to camera
  private readonly rigRoot = new THREE.Group();
  private readonly weaponPivot = new THREE.Group();
  private readonly pistolGroup = new THREE.Group();
  private readonly carbineGroup = new THREE.Group();
  private readonly plateCarrierGroup: THREE.Group;

  // Animated weapon parts
  private readonly pistolSlide = new THREE.Group();
  private readonly pistolMag = new THREE.Group();
  private readonly carbineBolt = new THREE.Group();
  private readonly carbineMag = new THREE.Group();

  private readonly pistolParts: PistolParts;
  private readonly carbineParts: CarbineParts;

  // Flashlight & volumetric cone
  private readonly flashlight: THREE.SpotLight;
  private readonly flashlightTarget = new THREE.Object3D();
  private readonly lightConeMesh: THREE.Mesh;

  // Laser sight (world-space beam + hit dot)
  private readonly laserBeamMesh: THREE.Mesh;
  private readonly laserDotGroup = new THREE.Group();
  private readonly laserDotCore: THREE.Mesh;
  private readonly laserDotHalo: THREE.Sprite;

  // Muzzle flash (point light + volumetric crossed star mesh)
  private readonly muzzleLight: THREE.PointLight;
  private readonly muzzleFlashGroup = new THREE.Group();
  private muzzleFlashTimer = 0;

  // World-space FX pools (brass casings + volumetric gunsmoke wisps)
  private readonly fxGroup = new THREE.Group();
  private readonly casings: ShellCasing[] = [];
  private readonly smokePuffs: SmokePuff[] = [];
  private casing9mmGeo!: THREE.BufferGeometry;
  private casing556Geo!: THREE.BufferGeometry;
  private casingCursor = 0;
  private smokeCursor = 0;
  private barrelHeatTimer = 0;
  private smokeWispAccum = 0;
  private smokePortToggle = false;

  // Weapon state
  private weaponType: 'pistol' | 'carbine' = 'pistol';
  private carbineFireMode: 'auto' | 'semi' = 'auto';
  private stripped = false;
  private activeGunsmithWeaponId: WeaponId = 'g19';
  private gunsmithStatsBySlot: Partial<Record<'pistol' | 'carbine', ComputedWeaponStats>> = {};
  private maxAmmoByWeapon: Record<'pistol' | 'carbine', number> = {
    pistol: PISTOL_MAX_AMMO,
    carbine: CARBINE_MAX_AMMO,
  };
  private fireIntervalByWeapon: Record<'pistol' | 'carbine', number> = {
    pistol: PISTOL_FIRE_INTERVAL,
    carbine: CARBINE_FIRE_INTERVAL,
  };
  private ammoByWeapon: Record<'pistol' | 'carbine', number> = {
    pistol: PISTOL_MAX_AMMO,
    carbine: CARBINE_MAX_AMMO,
  };
  private chamberedByWeapon: Record<'pistol' | 'carbine', boolean> = {
    pistol: true,
    carbine: true,
  };
  private slideLockedByWeapon: Record<'pistol' | 'carbine', boolean> = {
    pistol: false,
    carbine: false,
  };
  private isAiming = false;
  private opticType: OpticType = 'iron';
  private focusAdsToggled = false;
  private analogFocusAds = false;
  private flashlightOn = true;
  private laserOn = true;
  private triggerDown = false;
  private queuedSingleShot = false;
  private fireCooldown = 0;
  private muzzleFlashIntensity = 0;
  private justFired = false;
  private pendingLightToggle = false;

  // Reload & dry-fire state
  private isReloading = false;
  private reloadIsEmpty = false;
  private reloadDuration = TACTICAL_RELOAD_DURATION;
  private reloadTimer = 0;
  private reloadStageEmitted = -1;
  private emptyAutoReloadTimer = 0;
  private dryFireCooldown = 0;

  // Holster / draw state
  private pendingWeaponType: 'pistol' | 'carbine' | null = null;
  private isHolstering = false;
  private holsterProgress = 0;
  private equipBlend = 1;

  // Bloom & recoil pattern state
  private dynamicBloom = 0;
  private stanceBloom = 0.004;
  private burstShotCount = 0;
  private timeSinceLastShot = 1;

  // Wall-proximity pullback state (0 = clear, 1 = pressed close to wall)
  private wallProximity = 0;

  // Eye-level photorealistic ergonomics mode (true = human eye height ~1.65m / ~78 deg FOV; false = chest bodycam)
  private eyeLevelMode = false;
  private tacSprintRaise = 0;
  private tacSlideCant = 0;
  private tacVaultDip = 0;

  // Smooth rig pose & recoil springs
  private aimBlend = 0;
  private adsBlend = 0;
  private sprintBlend = 0;
  private smoothFreeYaw = 0;
  private smoothFreePitch = 0;
  private swayLagX = 0;
  private swayLagY = 0;
  private stepBump = 0;
  private stepBumpVel = 0;
  private speedLag = 0;
  private speedLagVel = 0;
  private prevSpeed = 0;
  private climb = 0;
  private reboundPitch = 0;
  private reboundVel = 0;

  private recoilZ = 0;
  private recoilZVel = 0;
  private recoilPitch = 0;
  private recoilPitchVel = 0;
  private recoilRoll = 0;
  private recoilRollVel = 0;
  private slideKick = 0;

  // Shared disposable resources
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  // Reusable scratch objects
  private readonly raycaster = new THREE.Raycaster();
  private readonly tempOrigin = new THREE.Vector3();
  private readonly tempDir = new THREE.Vector3();
  private readonly tempEnd = new THREE.Vector3();
  private readonly tempMid = new THREE.Vector3();
  private readonly tempNormal = new THREE.Vector3();
  private readonly tempRight = new THREE.Vector3();
  private readonly tempBasisUp = new THREE.Vector3();
  private readonly tempQuat = new THREE.Quaternion();
  private readonly tempUp = new THREE.Vector3(0, 1, 0);
  private readonly tempAltUp = new THREE.Vector3(1, 0, 0);
  private readonly tempScratch = new THREE.Vector3();
  private readonly tempNormalMat = new THREE.Matrix3();

  constructor(camera: THREE.PerspectiveCamera, scene: THREE.Scene) {
    this.camera = camera;
    this.scene = scene;

    // Ensure camera is part of the scene graph so attached weapon & SpotLight render
    if (!this.camera.parent) {
      this.scene.add(this.camera);
    }

    this.rigRoot.name = 'WeaponRigRoot';
    this.weaponPivot.name = 'WeaponPivot';
    this.rigRoot.add(this.weaponPivot);
    this.camera.add(this.rigRoot);

    this.fxGroup.name = 'WeaponWorldFX';
    this.scene.add(this.fxGroup);

    // Build procedural high-detail tactical weapon models & chest plate carrier edge
    const tracker: Tracker = {
      geo: <T extends THREE.BufferGeometry>(g: T): T => this.trackGeo(g),
      mat: <T extends THREE.Material>(m: T): T => this.trackMat(m),
      tex: <T extends THREE.Texture>(t: T): T => this.trackTex(t),
    };
    const weaponMats = createWeaponMaterials(tracker);

    this.pistolParts = buildPistol(
      this.pistolGroup,
      this.pistolSlide,
      this.pistolMag,
      weaponMats,
      tracker
    );
    this.carbineParts = buildCarbine(
      this.carbineGroup,
      this.carbineBolt,
      this.carbineMag,
      weaponMats,
      tracker
    );
    this.plateCarrierGroup = buildPlateCarrier(this.rigRoot, weaponMats, tracker);

    // Ensure first-person weapon, hands, gloves, and sleeves receive world shadows & crisp PMREM IBL
    const configureFirstPersonPbr = (group: THREE.Object3D): void => {
      group.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.castShadow = false;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshPhysicalMaterial) {
            if (m.metalness >= 0.5) {
              m.envMapIntensity = Math.max(m.envMapIntensity ?? 1.0, 1.15);
            } else {
              // Natural matte cloth/glove/skin dielectric reflection response
              m.envMapIntensity = Math.min(m.envMapIntensity ?? 0.85, 0.85);
            }
          }
        }
      });
    };
    configureFirstPersonPbr(this.pistolGroup);
    configureFirstPersonPbr(this.carbineGroup);
    configureFirstPersonPbr(this.plateCarrierGroup);

    this.weaponPivot.add(this.pistolGroup);
    this.weaponPivot.add(this.carbineGroup);

    // Build Tactical Flashlight (SpotLight + subtle volumetric cone)
    this.flashlight = new THREE.SpotLight(0xf6f9ff, 30, 38, 0.44, 0.56, 1.55);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(1024, 1024);
    this.flashlight.shadow.camera.near = 0.12;
    this.flashlight.shadow.camera.far = 38;
    this.flashlight.shadow.bias = -0.0005;
    this.flashlight.shadow.normalBias = 0.02;
    this.flashlight.target = this.flashlightTarget;
    this.weaponPivot.add(this.flashlight);
    this.weaponPivot.add(this.flashlightTarget);

    const coneGeo = this.trackGeo(new THREE.ConeGeometry(0.65, 2.8, 20, 1, true));
    coneGeo.translate(0, -1.4, 0);
    coneGeo.rotateX(Math.PI / 2); // Tip at origin, opening along -Z
    const coneMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xdce8ff,
        transparent: true,
        opacity: 0.032,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.lightConeMesh = new THREE.Mesh(coneGeo, coneMat);
    this.lightConeMesh.renderOrder = 3;
    this.weaponPivot.add(this.lightConeMesh);

    // Build Tactical Laser Sight (beam + glowing dot)
    const beamGeo = this.trackGeo(new THREE.CylinderGeometry(0.0011, 0.0011, 1, 6, 1, true));
    const beamMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x26ff62,
        transparent: true,
        opacity: 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.laserBeamMesh = new THREE.Mesh(beamGeo, beamMat);
    this.laserBeamMesh.frustumCulled = false;
    this.fxGroup.add(this.laserBeamMesh);

    const dotGeo = this.trackGeo(new THREE.SphereGeometry(0.009, 10, 10));
    const dotMat = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xaaffbb }));
    this.laserDotCore = new THREE.Mesh(dotGeo, dotMat);
    this.laserDotGroup.add(this.laserDotCore);

    const haloTex = this.createRadialGlowTexture('#44ff77', '#00ff44');
    const haloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: haloTex,
        color: 0x66ff88,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.laserDotHalo = new THREE.Sprite(haloMat);
    this.laserDotHalo.scale.set(0.09, 0.09, 1);
    this.laserDotGroup.add(this.laserDotHalo);
    this.fxGroup.add(this.laserDotGroup);

    // Build Muzzle Flash (PointLight + volumetric star planes)
    this.muzzleLight = new THREE.PointLight(0xffb454, 0, 14, 1.8);
    this.weaponPivot.add(this.muzzleLight);

    const flashTex = this.createMuzzleFlashTexture();
    const flashMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: flashTex,
        color: 0xffd28a,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const flashPlaneGeo = this.trackGeo(new THREE.PlaneGeometry(0.24, 0.24));
    const f1 = new THREE.Mesh(flashPlaneGeo, flashMat);
    const f2 = new THREE.Mesh(flashPlaneGeo, flashMat);
    f2.rotation.z = Math.PI / 4;
    const f3 = new THREE.Mesh(flashPlaneGeo, flashMat);
    f3.rotation.y = Math.PI / 2;
    f3.scale.set(1.15, 0.55, 1);
    f3.position.z = -0.07;
    this.muzzleFlashGroup.add(f1, f2, f3);
    this.muzzleFlashGroup.visible = false;
    this.weaponPivot.add(this.muzzleFlashGroup);

    // Initialize world-space brass casing & gunsmoke pools
    this.initBrassCasingPool();
    this.initSmokePool();

    this.applyActiveWeaponVisibility();
    this.applyActiveOpticVisibility();
  }

  public triggerFire(): void {
    this.queuedSingleShot = true;
  }

  public setTriggerDown(down: boolean): void {
    if (down && !this.triggerDown) {
      this.queuedSingleShot = true;
    }
    this.triggerDown = down;
  }

  /**
   * True when the player is actively pulling/holding the trigger or within the
   * brief follow-through window after a shot, so sprint never interrupts firing.
   */
  public isFiringIntent(): boolean {
    return this.triggerDown || this.queuedSingleShot || this.timeSinceLastShot < 0.32;
  }

  public setAiming(aiming: boolean): void {
    this.isAiming = aiming;
  }

  public toggleFocusAds(): boolean {
    this.focusAdsToggled = !this.focusAdsToggled;
    return this.focusAdsToggled || this.analogFocusAds;
  }

  public setFocusAds(active: boolean): void {
    this.focusAdsToggled = active;
  }

  public setAnalogFocusAds(active: boolean): void {
    this.analogFocusAds = active;
  }

  public cycleOptic(dir: 1 | -1 = 1): OpticType {
    const idx = OPTIC_ORDER.indexOf(this.opticType);
    const nextIdx = (idx + dir + OPTIC_ORDER.length) % OPTIC_ORDER.length;
    this.opticType = OPTIC_ORDER[nextIdx];
    this.applyActiveOpticVisibility();
    return this.opticType;
  }

  public setOptic(optic: OpticType): void {
    this.opticType = optic;
    this.applyActiveOpticVisibility();
  }

  public getOptic(): OpticType {
    return this.opticType;
  }

  public isFocusAdsActive(): boolean {
    return this.focusAdsToggled || this.analogFocusAds;
  }

  public getAdsRenderState(): AdsRenderState {
    const effectiveFocusAds = this.focusAdsToggled || this.analogFocusAds;
    return {
      adsBlend: this.adsBlend,
      opticType: this.opticType,
      focusAdsActive: effectiveFocusAds,
    };
  }

  public toggleFireMode(): void {
    if (this.weaponType !== 'carbine') return;
    this.carbineFireMode = this.carbineFireMode === 'auto' ? 'semi' : 'auto';
  }

  public getBloomRadians(): number {
    const baseSpread =
      (this.weaponType === 'pistol' ? 0.0035 : 0.0022) *
      THREE.MathUtils.lerp(1.0, 0.22, this.adsBlend);
    return baseSpread + this.stanceBloom + this.dynamicBloom;
  }

  public getMuzzleWorldPosition(): THREE.Vector3 {
    const out = new THREE.Vector3();
    this.getActiveAnchors().muzzle.getWorldPosition(out);
    return out;
  }

  public reset(): void {
    this.ammoByWeapon.pistol = PISTOL_MAX_AMMO;
    this.ammoByWeapon.carbine = CARBINE_MAX_AMMO;
    this.chamberedByWeapon.pistol = true;
    this.chamberedByWeapon.carbine = true;
    this.slideLockedByWeapon.pistol = false;
    this.slideLockedByWeapon.carbine = false;

    this.isReloading = false;
    this.reloadIsEmpty = false;
    this.reloadTimer = 0;
    this.reloadStageEmitted = -1;
    this.emptyAutoReloadTimer = 0;
    this.dryFireCooldown = 0;

    this.pendingWeaponType = null;
    this.isHolstering = false;
    this.holsterProgress = 0;
    this.equipBlend = 1;

    this.focusAdsToggled = false;
    this.analogFocusAds = false;
    this.adsBlend = 0;

    this.triggerDown = false;
    this.queuedSingleShot = false;
    this.fireCooldown = 0;
    this.justFired = false;
    this.muzzleFlashIntensity = 0;
    this.muzzleFlashTimer = 0;
    this.muzzleLight.intensity = 0;
    this.muzzleFlashGroup.visible = false;

    this.dynamicBloom = 0;
    this.burstShotCount = 0;
    this.timeSinceLastShot = 1;
    this.wallProximity = 0;

    this.recoilZ = 0;
    this.recoilZVel = 0;
    this.stepBump = this.stepBumpVel = this.speedLag = this.speedLagVel = this.climb = this.reboundPitch = this.reboundVel = 0;
    this.recoilPitch = 0;
    this.recoilPitchVel = 0;
    this.recoilRoll = 0;
    this.recoilRollVel = 0;
    this.slideKick = 0;

    this.barrelHeatTimer = 0;
    this.smokeWispAccum = 0;
    for (let i = 0; i < this.casings.length; i++) {
      this.casings[i].active = false;
      this.casings[i].mesh.visible = false;
    }
    for (let i = 0; i < this.smokePuffs.length; i++) {
      this.smokePuffs[i].active = false;
      this.smokePuffs[i].sprite.visible = false;
    }

    this.tacSprintRaise = 0;
    this.tacSlideCant = 0;
    this.tacVaultDip = 0;
    this.plateCarrierGroup.visible = !this.eyeLevelMode;
    this.applyActiveWeaponVisibility();
    this.applyActiveOpticVisibility();
  }

  public resupplyAmmo(): void {
    this.ammoByWeapon.pistol = Math.max(this.ammoByWeapon.pistol, PISTOL_MAX_AMMO);
    this.ammoByWeapon.carbine = Math.max(this.ammoByWeapon.carbine, CARBINE_MAX_AMMO);
    this.chamberedByWeapon.pistol = true;
    this.chamberedByWeapon.carbine = true;
    this.slideLockedByWeapon.pistol = false;
    this.slideLockedByWeapon.carbine = false;
    this.isReloading = false;
    this.reloadIsEmpty = false;
    this.reloadTimer = 0;
    this.reloadStageEmitted = -1;
    this.emptyAutoReloadTimer = 0;
  }

  public triggerReload(): void {
    if (this.isReloading || this.isHolstering) return;

    const maxAmmo = this.getMaxAmmo();
    const currentAmmo = this.ammoByWeapon[this.weaponType];
    const maxPossible = this.chamberedByWeapon[this.weaponType] ? maxAmmo + 1 : maxAmmo;
    if (currentAmmo >= maxPossible) {
      return;
    }

    this.isReloading = true;
    this.reloadIsEmpty = currentAmmo === 0;
    this.reloadDuration = this.reloadIsEmpty ? EMPTY_RELOAD_DURATION : TACTICAL_RELOAD_DURATION;
    this.reloadTimer = 0;
    this.reloadStageEmitted = -1;
    this.emptyAutoReloadTimer = 0;
    this.burstShotCount = 0;
  }

  public toggleFlashlight(): void {
    this.flashlightOn = !this.flashlightOn;
    this.pendingLightToggle = true;
  }

  public setFlashlightEnabled(enabled: boolean): void {
    this.flashlightOn = enabled;
  }

  public toggleLaser(): void {
    this.laserOn = !this.laserOn;
    this.pendingLightToggle = true;
  }

  /**
   * Switches between natural human eye-level shoulder/cheek-weld ergonomics (~78 deg FOV)
   * and chest-mounted wide-angle bodycam ergonomics (~106 deg FOV).
   */
  public setEyeLevelMode(enabled: boolean): void {
    this.eyeLevelMode = enabled;
    this.applyActiveWeaponVisibility();
  }

  /**
   * Feeds BF6 TacticalMovement feel offsets (tac-sprint rifle raise, crouch-slide cant, mantle/vault dip).
   */
  public setTacticalFeelOffsets(sprintRaise: number, slideCant: number, vaultDip: number): void {
    this.tacSprintRaise = THREE.MathUtils.clamp(sprintRaise, 0, 1);
    this.tacSlideCant = THREE.MathUtils.clamp(slideCant, -1, 1);
    this.tacVaultDip = THREE.MathUtils.clamp(vaultDip, 0, 1);
  }

  /**
   * Imparts a heavy shoulder-fired recoil kick (e.g. RPG-7 launch) onto the weapon rig springs.
   */
  public triggerHeavyRecoil(pitchKick = 2.6, zKick = 1.6): void {
    this.recoilZVel += zKick;
    this.recoilPitchVel += pitchKick;
    this.recoilRollVel += (Math.random() - 0.5) * 2.4;
  }

  public switchWeapon(type: 'pistol' | 'carbine'): void {
    if (this.isHolstering) {
      if (type === this.pendingWeaponType) return;
      if (type === this.weaponType) {
        // Cancel holster and bring current weapon back up
        this.isHolstering = false;
        this.pendingWeaponType = null;
        this.equipBlend = Math.max(0, 1 - this.holsterProgress);
        this.holsterProgress = 0;
        return;
      }
      this.pendingWeaponType = type;
      return;
    }

    if (this.weaponType === type) return;

    this.isReloading = false;
    this.reloadIsEmpty = false;
    this.reloadTimer = 0;
    this.reloadStageEmitted = -1;
    this.emptyAutoReloadTimer = 0;
    this.queuedSingleShot = false;
    this.burstShotCount = 0;

    this.isHolstering = true;
    this.pendingWeaponType = type;
    this.holsterProgress = 0;
  }

  public getState(): WeaponState {
    const effectiveFocusAds = this.focusAdsToggled || this.analogFocusAds;
    return {
      weaponType: this.weaponType,
      ammo: this.ammoByWeapon[this.weaponType],
      maxAmmo: this.getMaxAmmo(),
      isReloading: this.isReloading,
      isAiming: this.isAiming && !this.isReloading && !this.isHolstering,
      flashlightOn: this.flashlightOn,
      laserOn: this.laserOn,
      muzzleFlashIntensity: this.muzzleFlashIntensity,
      justFired: this.justFired,
      fireMode: this.getActiveFireMode(),
      chambered: this.chamberedByWeapon[this.weaponType],
      opticType: this.opticType,
      focusAdsActive: effectiveFocusAds,
      adsBlend: this.adsBlend,
    };
  }

  public update(
    rawDt: number,
    elapsed: number,
    movement: MovementState,
    freeAimAngles: { yaw: number; pitch: number },
    settings: BodycamSettings,
    shootableMeshes: THREE.Object3D[]
  ): WeaponUpdateResult {
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    this.justFired = false;

    const toggleLightEvent = this.pendingLightToggle;
    this.pendingLightToggle = false;

    let reloadEvent: ReloadEventType | null = null;
    let dryFireEvent = false;
    const shots: WeaponShotEvent[] = [];
    const recoilKick = { pitch: 0, yaw: 0, roll: 0 };

    // 1. Update reload timeline & events (tactical vs empty)
    if (this.isReloading) {
      if (this.reloadStageEmitted < 0) {
        this.reloadStageEmitted = 0;
        reloadEvent = 'start';
      }
      this.reloadTimer += dt;

      if (this.reloadIsEmpty) {
        if (this.reloadTimer >= 0.35 && this.reloadStageEmitted < 1) {
          this.reloadStageEmitted = 1;
          reloadEvent = 'mag_out';
        } else if (this.reloadTimer >= 1.12 && this.reloadStageEmitted < 2) {
          this.reloadStageEmitted = 2;
          reloadEvent = 'mag_in';
          this.recoilPitchVel += 1.4;
        } else if (this.reloadTimer >= 1.65 && this.reloadStageEmitted < 3) {
          this.reloadStageEmitted = 3;
          reloadEvent = 'slide';
          this.slideLockedByWeapon[this.weaponType] = false;
          this.slideKick = 1.0;
          this.recoilZVel += 0.45;
        }
      } else {
        if (this.reloadTimer >= 0.3 && this.reloadStageEmitted < 1) {
          this.reloadStageEmitted = 1;
          reloadEvent = 'mag_out';
        } else if (this.reloadTimer >= 0.98 && this.reloadStageEmitted < 2) {
          this.reloadStageEmitted = 2;
          reloadEvent = 'mag_in';
          this.recoilPitchVel += 1.15;
        }
      }

      if (this.reloadTimer >= this.reloadDuration) {
        const maxAmmo = this.getMaxAmmo();
        this.ammoByWeapon[this.weaponType] = this.reloadIsEmpty ? maxAmmo : maxAmmo + 1;
        this.chamberedByWeapon[this.weaponType] = true;
        this.slideLockedByWeapon[this.weaponType] = false;
        this.isReloading = false;
        this.reloadIsEmpty = false;
        this.reloadTimer = 0;
        this.reloadStageEmitted = -1;
      }
    } else if (
      this.emptyAutoReloadTimer > 0 &&
      !this.isHolstering &&
      this.ammoByWeapon[this.weaponType] === 0
    ) {
      // Delayed auto-reload after dry-fire (~0.35s)
      this.emptyAutoReloadTimer -= dt;
      if (this.emptyAutoReloadTimer <= 0) {
        this.emptyAutoReloadTimer = 0;
        this.triggerReload();
      }
    }

    // 2. Wall-proximity probe & bloom/burst recovery
    this.camera.updateMatrixWorld(false);
    this.updateWallProximity(dt, shootableMeshes);
    this.updateBloom(dt, movement);

    // 3. Smoothly update rig pose BEFORE firing so muzzle transform matches visual aim
    this.updateWeaponPose(dt, elapsed, movement, freeAimAngles, settings);
    this.camera.updateMatrixWorld(true);

    // 4. Handle weapon firing with fixed-step accumulator for accurate 700 RPM auto fire
    this.dryFireCooldown = Math.max(0, this.dryFireCooldown - dt);
    const activeFireMode = this.getActiveFireMode();
    const isAuto = activeFireMode === 'auto';

    const canOperateWeapon =
      !this.stripped &&
      !this.isReloading &&
      !this.isHolstering &&
      this.equipBlend > 0.78;

    const wantsContinuousAuto = isAuto && this.triggerDown;
    const hadSinglePull = this.queuedSingleShot;
    this.queuedSingleShot = false;

    if (canOperateWeapon && (wantsContinuousAuto || hadSinglePull)) {
      this.fireCooldown -= dt;
      const currentAmmo = this.ammoByWeapon[this.weaponType];
      const activeInterval = this.fireIntervalByWeapon[this.weaponType];

      if (currentAmmo > 0) {
        if (isAuto) {
          // Fixed-step accumulator preserves sub-frame remainder for exact RPM
          while (this.fireCooldown <= 0 && this.ammoByWeapon[this.weaponType] > 0) {
            this.fireSingleShot(movement, shots, recoilKick);
            this.fireCooldown += activeInterval;
            if (shots.length >= 2) {
              this.fireCooldown = Math.max(0, this.fireCooldown);
              break;
            }
          }
        } else if (hadSinglePull && this.fireCooldown <= 0) {
          this.fireSingleShot(movement, shots, recoilKick);
          this.fireCooldown = activeInterval;
        } else if (this.fireCooldown < 0) {
          this.fireCooldown = 0;
        }
      } else if (hadSinglePull || (wantsContinuousAuto && this.fireCooldown <= 0)) {
        // Empty chamber dry-fire: emit dryFireEvent and schedule delayed auto-reload
        this.fireCooldown = Math.max(0, this.fireCooldown);
        if (this.dryFireCooldown <= 0) {
          dryFireEvent = true;
          this.dryFireCooldown = 0.28;
          this.recoilZVel += 0.12;
          if (this.emptyAutoReloadTimer <= 0) {
            this.emptyAutoReloadTimer = EMPTY_AUTO_RELOAD_DELAY;
          }
        }
      }
    } else {
      this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    }

    // 5. Update Flashlight & Laser Sight
    this.updateAttachments(dt, shootableMeshes);

    // 6. Update Muzzle Flash, Brass Casings & Gunsmoke
    this.updateMuzzleFlash(dt);
    this.updateCasings(dt);
    this.updateSmokePuffs(dt);

    return {
      state: this.getState(),
      recoilKick,
      firedHit: null,
      shots,
      dryFireEvent,
      reloadEvent,
      toggleLightEvent,
    };
  }

  public applyGunsmithLoadout(
    weaponId: WeaponId,
    stats: ComputedWeaponStats,
    rarity?: ItemRarity
  ): void {
    const slot: 'pistol' | 'carbine' =
      weaponId === 'g19' || weaponId === 'm1911' || weaponId === 'deagle'
        ? 'pistol'
        : 'carbine';

    this.activeGunsmithWeaponId = weaponId;
    this.gunsmithStatsBySlot[slot] = { ...stats };
    this.maxAmmoByWeapon[slot] = Math.max(1, stats.magSize);
    this.fireIntervalByWeapon[slot] = 60 / Math.max(30, stats.rpm);
    this.ammoByWeapon[slot] = this.maxAmmoByWeapon[slot];
    this.chamberedByWeapon[slot] = true;
    this.slideLockedByWeapon[slot] = false;

    if (slot === 'carbine') {
      this.carbineFireMode = stats.fullAuto ? 'auto' : 'semi';
    }

    this.weaponType = slot;
    this.pendingWeaponType = null;
    this.isHolstering = false;
    this.equipBlend = 1;

    const baseMagThreshold = slot === 'pistol' ? 16 : 32;
    applyWeaponVisualVariant(this.pistolParts, this.carbineParts, weaponId, {
      suppressed: stats.suppressed,
      extendedMag: stats.magSize > baseMagThreshold,
      rarity,
    });
    this.applyActiveWeaponVisibility();
  }

  public setStripped(stripped: boolean): void {
    this.stripped = stripped;
    if (stripped) {
      this.triggerDown = false;
      this.queuedSingleShot = false;
      this.isAiming = false;
      this.focusAdsToggled = false;
      this.analogFocusAds = false;
      this.isReloading = false;
      this.reloadTimer = 0;
      this.flashlight.visible = false;
      this.lightConeMesh.visible = false;
      this.laserBeamMesh.visible = false;
      this.laserDotGroup.visible = false;
    }
    this.applyActiveWeaponVisibility();
  }

  public isStripped(): boolean {
    return this.stripped;
  }

  public getActiveGunsmithStats(): ComputedWeaponStats | null {
    return this.gunsmithStatsBySlot[this.weaponType] ?? null;
  }

  public dispose(): void {
    this.camera.remove(this.rigRoot);
    this.scene.remove(this.fxGroup);

    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    for (const tex of this.textures) tex.dispose();
  }

  private getMaxAmmo(): number {
    return this.maxAmmoByWeapon[this.weaponType];
  }

  private getActiveFireMode(): 'auto' | 'semi' {
    return this.weaponType === 'carbine' ? this.carbineFireMode : 'semi';
  }

  private getActiveAnchors(): WeaponAnchors {
    return this.weaponType === 'pistol'
      ? this.pistolParts.anchors
      : this.carbineParts.anchors;
  }

  private applyActiveWeaponVisibility(): void {
    const isPistol = this.weaponType === 'pistol';
    const hideForScope = this.isScopeMeshHidden();
    const hideWeapon = this.stripped || hideForScope;
    this.pistolGroup.visible = !hideWeapon && isPistol;
    this.carbineGroup.visible = !hideWeapon && !isPistol;
    this.plateCarrierGroup.visible = !hideForScope && !this.eyeLevelMode;

    const anchors = this.getActiveAnchors();
    this.flashlight.position.copy(anchors.light.position);
    this.flashlightTarget.position.set(anchors.light.position.x, anchors.light.position.y, -14);
    this.lightConeMesh.position.copy(anchors.light.position);

    this.muzzleLight.position.copy(anchors.muzzle.position);
    this.muzzleFlashGroup.position.copy(anchors.muzzle.position);
    this.muzzleFlashGroup.position.z -= 0.03;
  }

  private applyActiveOpticVisibility(): void {
    for (const key of OPTIC_ORDER) {
      const visible = key === this.opticType;
      this.pistolParts.optics[key].visible = visible;
      this.carbineParts.optics[key].visible = visible;
    }
  }

  private isScopeMeshHidden(): boolean {
    return this.opticType === 'scope' && this.adsBlend > 0.72;
  }

  private updateWallProximity(dt: number, shootableMeshes: THREE.Object3D[]): void {
    let targetProx = 0;
    if (shootableMeshes.length > 0) {
      const probeDist = this.weaponType === 'carbine' ? 0.72 : 0.62;
      this.camera.getWorldPosition(this.tempOrigin);
      this.camera.getWorldDirection(this.tempDir);

      this.raycaster.set(this.tempOrigin, this.tempDir);
      this.raycaster.near = 0.04;
      this.raycaster.far = probeDist;

      const hits = this.raycaster.intersectObjects(shootableMeshes, true);
      if (hits.length > 0) {
        const d = hits[0].distance;
        targetProx = THREE.MathUtils.clamp((probeDist - d) / (probeDist - 0.18), 0, 1);
      }
    }

    const alpha = 1 - Math.exp(-15 * dt);
    this.wallProximity += (targetProx - this.wallProximity) * alpha;
    if (this.wallProximity < 0.0005 && targetProx === 0) {
      this.wallProximity = 0;
    }
  }

  private updateBloom(dt: number, movement: MovementState): void {
    this.timeSinceLastShot += dt;
    if (this.timeSinceLastShot > 0.28) {
      this.burstShotCount = 0;
    }

    // Stance & locomotion bloom target
    const moveRatio = THREE.MathUtils.clamp(movement.speed / 2.6, 0, 1.4);
    let targetStance = 0.004 + moveRatio * 0.014 + this.sprintBlend * 0.032;
    const cantAimScale = THREE.MathUtils.lerp(1.0, 0.35, this.aimBlend);
    targetStance *= THREE.MathUtils.lerp(cantAimScale, 0.12, this.adsBlend);
    if (movement.isCrouching) {
      targetStance *= 0.68;
    }

    this.stanceBloom += (targetStance - this.stanceBloom) * (1 - Math.exp(-11 * dt));

    // Smooth dynamic bloom recovery
    const recoveryRate = this.adsBlend > 0.5 ? 9.5 : this.isAiming ? 7.5 : 5.5;
    this.dynamicBloom *= Math.exp(-recoveryRate * dt);
    this.dynamicBloom = Math.max(0, this.dynamicBloom - 0.006 * dt);
  }

  private fireSingleShot(
    movement: MovementState,
    shots: WeaponShotEvent[],
    recoilKick: { pitch: number; yaw: number; roll: number }
  ): void {
    const weapon = this.weaponType;
    this.ammoByWeapon[weapon] -= 1;
    this.justFired = true;

    if (this.ammoByWeapon[weapon] <= 0) {
      this.ammoByWeapon[weapon] = 0;
      this.chamberedByWeapon[weapon] = false;
      this.slideLockedByWeapon[weapon] = true;
    } else {
      this.chamberedByWeapon[weapon] = true;
    }

    // Compute world-space muzzle origin & bloom-applied shot direction
    const anchors = this.getActiveAnchors();
    const origin = new THREE.Vector3();
    anchors.muzzle.getWorldPosition(origin);

    this.weaponPivot.getWorldQuaternion(this.tempQuat);
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(this.tempQuat).normalize();

    const activeStats = this.gunsmithStatsBySlot[weapon];
    const spreadScale = activeStats ? THREE.MathUtils.clamp(activeStats.spreadMoa / 3.0, 0.25, 2.2) : 1.0;
    const bloomRad = this.getBloomRadians() * spreadScale;
    if (bloomRad > 1e-6) {
      const refUp = Math.abs(direction.y) < 0.99 ? this.tempUp : this.tempAltUp;
      this.tempRight.crossVectors(direction, refUp).normalize();
      this.tempBasisUp.crossVectors(this.tempRight, direction).normalize();

      const radius = bloomRad * Math.sqrt(Math.random());
      const angle = Math.random() * Math.PI * 2;
      const tanR = Math.tan(radius);
      direction
        .addScaledVector(this.tempRight, Math.cos(angle) * tanR)
        .addScaledVector(this.tempBasisUp, Math.sin(angle) * tanR)
        .normalize();
    }

    shots.push({
      origin,
      direction,
      weaponType: weapon,
      weaponId: this.activeGunsmithWeaponId,
      damage: activeStats?.damage,
      suppressed: activeStats?.suppressed,
      armorPen: activeStats?.armorPen,
    });

    // Grow bloom per shot (tightened further under focused ADS)
    const baseAimBloomScale = this.isAiming ? 0.65 : 1.0;
    const aimBloomScale = THREE.MathUtils.lerp(baseAimBloomScale, 0.38, this.adsBlend);
    const crouchBloomScale = movement.isCrouching ? 0.78 : 1.0;
    const bloomStep = (weapon === 'pistol' ? 0.0085 : 0.0055) * aimBloomScale * crouchBloomScale * spreadScale;
    const maxDynamicBloom = weapon === 'pistol' ? 0.065 : 0.075;
    this.dynamicBloom = Math.min(maxDynamicBloom, this.dynamicBloom + bloomStep);

    // Pitch-dominant recoil climb with deterministic drift + organic randomness
    const baseAimScale = this.isAiming ? 0.72 : 1.0;
    const aimScale = THREE.MathUtils.lerp(baseAimScale, 0.52, this.adsBlend);
    const crouchScale = movement.isCrouching ? 0.78 : 1.0;
    const gunsmithRecoilScale = activeStats ? activeStats.recoilMul : 1.0;
    const stanceScale = aimScale * crouchScale * gunsmithRecoilScale;
    const visualAdsScale = THREE.MathUtils.lerp(1.0, 0.62, this.adsBlend);
    const burstIndex = this.burstShotCount;
    this.burstShotCount += 1;
    this.timeSinceLastShot = 0;

    if (weapon === 'pistol') {
      const drift = PISTOL_YAW_PATTERN[burstIndex % PISTOL_YAW_PATTERN.length];
      const climbBoost = 1 + Math.min(burstIndex, 3) * 0.06;
      recoilKick.pitch += (0.036 * climbBoost + (Math.random() - 0.35) * 0.007) * stanceScale;
      recoilKick.yaw += (drift + (Math.random() - 0.5) * 0.007) * stanceScale;
      recoilKick.roll += (Math.random() - 0.5) * 0.028 * stanceScale;

      this.recoilZVel += 1.45 * stanceScale * visualAdsScale;
      this.recoilPitchVel += 4.2 * stanceScale * visualAdsScale;
      this.recoilRollVel += (Math.random() - 0.5) * 4.8 * stanceScale * visualAdsScale;
    } else {
      const drift = CARBINE_YAW_PATTERN[burstIndex % CARBINE_YAW_PATTERN.length];
      const climbBoost = 1 + Math.min(burstIndex, 4) * 0.05;
      recoilKick.pitch += (0.028 * climbBoost + (Math.random() - 0.35) * 0.006) * stanceScale;
      recoilKick.yaw += (drift + (Math.random() - 0.5) * 0.0065) * stanceScale;
      recoilKick.roll += (drift * 3.2 + (Math.random() - 0.5) * 0.026) * stanceScale;

      this.recoilZVel += 1.25 * stanceScale * visualAdsScale;
      this.recoilPitchVel += 3.1 * stanceScale * visualAdsScale;
      this.recoilRollVel += (Math.random() - 0.5) * 4.2 * stanceScale * visualAdsScale;
    }

    this.slideKick = 1.0;
    this.triggerMuzzleFX();
  }

  private updateWeaponPose(
    dt: number,
    _elapsed: number,
    movement: MovementState,
    freeAimAngles: { yaw: number; pitch: number },
    settings: BodycamSettings
  ): void {
    // Handle holster -> swap -> draw transitions
    if (this.isHolstering) {
      this.holsterProgress = Math.min(1, this.holsterProgress + dt / HOLSTER_DURATION);
      if (this.holsterProgress >= 1 && this.pendingWeaponType) {
        this.weaponType = this.pendingWeaponType;
        this.pendingWeaponType = null;
        this.isHolstering = false;
        this.holsterProgress = 0;
        this.equipBlend = 0;
        this.fireCooldown = 0.12;
        this.applyActiveWeaponVisibility();
      }
    } else {
      this.equipBlend = Math.min(1, this.equipBlend + dt / DRAW_DURATION);
    }

    // Blends: RMB canted point-aim (aimBlend), focused ADS down optic (adsBlend), and sprint
    const aimingActive =
      this.isAiming &&
      !this.isReloading &&
      !this.isHolstering &&
      !movement.isSprinting &&
      this.wallProximity < 0.7;
    this.aimBlend += ((aimingActive ? 1 : 0) - this.aimBlend) * (1 - Math.exp(-13 * dt));

    const effectiveFocusAds = this.focusAdsToggled || this.analogFocusAds;
    const focusActive =
      effectiveFocusAds &&
      !movement.isSprinting &&
      !this.isReloading &&
      !this.isHolstering &&
      this.wallProximity < 0.7;
    this.adsBlend += ((focusActive ? 1 : 0) - this.adsBlend) * (1 - Math.exp(-14 * dt));
    if (this.adsBlend < 0.0005 && !focusActive) {
      this.adsBlend = 0;
    } else if (this.adsBlend > 0.9995 && focusActive) {
      this.adsBlend = 1;
    }

    this.sprintBlend += ((movement.isSprinting ? 1 : 0) - this.sprintBlend) * (1 - Math.exp(-8.5 * dt));

    // Weapon inertia following free-aim angles
    const followRate = aimingActive || focusActive ? 26 : 20;
    const followAlpha = 1 - Math.exp(-followRate * dt);
    this.smoothFreeYaw += (freeAimAngles.yaw - this.smoothFreeYaw) * followAlpha;
    this.smoothFreePitch += (freeAimAngles.pitch - this.smoothFreePitch) * followAlpha;

    // Turn lag inertia
    const targetLagX = THREE.MathUtils.clamp(-movement.turnVelocityX * 0.012, -0.045, 0.045);
    const targetLagY = THREE.MathUtils.clamp(movement.turnVelocityY * 0.01, -0.035, 0.035);
    const lagAlpha = 1 - Math.exp(-11 * dt);
    this.swayLagX += (targetLagX - this.swayLagX) * lagAlpha;
    this.swayLagY += (targetLagY - this.swayLagY) * lagAlpha;

    // Recoil spring-damper recovery
    this.recoilZVel += (-180 * this.recoilZ - 21 * this.recoilZVel) * dt;
    this.recoilZ += this.recoilZVel * dt;
    this.recoilPitchVel += (-165 * this.recoilPitch - 19 * this.recoilPitchVel) * dt;
    this.recoilPitch += this.recoilPitchVel * dt;
    this.recoilRollVel += (-150 * this.recoilRoll - 18 * this.recoilRollVel) * dt;
    this.recoilRoll += this.recoilRollVel * dt;

    // Multi-stage recoil: sharp kick (above), delayed rebound overshoot, and slow muzzle climb recovery
    if (this.slideKick >= 0.999) {
      this.climb = Math.min(0.14, this.climb + 0.028);
      this.reboundVel -= 1.6;
    }
    this.climb *= Math.exp(-4.2 * dt);
    this.reboundVel += (-60 * this.reboundPitch - 5.5 * this.reboundVel) * dt;
    this.reboundPitch += this.reboundVel * dt;

    // Footstep impact bump and speed-change inertia (weapon lags body accel/decel)
    if (movement.footstepTriggered) this.stepBumpVel -= 0.35 * (movement.isSprinting ? 1.6 : 1);
    this.stepBumpVel += (-320 * this.stepBump - 20 * this.stepBumpVel) * dt;
    this.stepBump += this.stepBumpVel * dt;
    const accel = (movement.speed - this.prevSpeed) / Math.max(dt, 0.0001);
    this.prevSpeed = movement.speed;
    const accTarget = THREE.MathUtils.clamp(-accel * 0.0018, -0.03, 0.03);
    this.speedLagVel += (70 * (accTarget - this.speedLag) - 9 * this.speedLagVel) * dt;
    this.speedLag += this.speedLagVel * dt;

    // Slide / bolt snap back
    this.slideKick = Math.max(0, this.slideKick - dt * 15);

    // Base hipfire vs RMB canted CQB point-aim pose
    // Eye-level mode places the carbine buttstock naturally in the right shoulder pocket & pistol in high isosceles ready;
    // chest-cam mode keeps the classic lower-center Axon perspective.
    const isPistol = this.weaponType === 'pistol';
    const hipX = this.eyeLevelMode ? (isPistol ? 0.082 : 0.112) : isPistol ? 0.055 : 0.072;
    const hipY = this.eyeLevelMode ? (isPistol ? -0.130 : -0.132) : isPistol ? -0.145 : -0.155;
    const hipZ = this.eyeLevelMode ? (isPistol ? -0.385 : -0.340) : isPistol ? -0.34 : -0.31;

    const aimX = this.eyeLevelMode ? (isPistol ? 0.022 : 0.032) : isPistol ? 0.014 : 0.022;
    const aimY = this.eyeLevelMode ? (isPistol ? -0.078 : -0.088) : isPistol ? -0.092 : -0.102;
    const aimZ = this.eyeLevelMode ? (isPistol ? -0.365 : -0.335) : isPistol ? -0.365 : -0.335;
    const aimCantRoll = this.eyeLevelMode
      ? isPistol
        ? 0.26
        : 0.28 // ~15-16 deg natural tactical cant
      : isPistol
        ? 0.42
        : 0.44; // ~24-25 deg inward CQB chest-cam cant

    let posX = THREE.MathUtils.lerp(hipX, aimX, this.aimBlend);
    let posY = THREE.MathUtils.lerp(hipY, aimY, this.aimBlend);
    let posZ = THREE.MathUtils.lerp(hipZ, aimZ, this.aimBlend);

    let rotX = 0;
    // Slight natural inward shoulder-pocket convergence so barrel points straight downrange at hipfire
    let rotY = this.eyeLevelMode && !isPistol ? THREE.MathUtils.lerp(0.022, 0.008, this.aimBlend) : 0;
    let rotZ = THREE.MathUtils.lerp(this.eyeLevelMode ? 0.03 : 0.05, aimCantRoll, this.aimBlend);

    // Focused ADS down active optic: blend directly into eye-line cheek-weld adsOffsets with zero cant roll
    if (this.adsBlend > 0.0005) {
      const adsOffset = isPistol
        ? this.pistolParts.adsOffsets[this.opticType]
        : this.carbineParts.adsOffsets[this.opticType];
      // Slight forward eye-relief margin in natural 78 deg FOV so optic housing frames cleanly without near-clipping
      const eyeReliefZ = this.eyeLevelMode && this.opticType !== 'scope' ? -0.022 : 0;
      posX = THREE.MathUtils.lerp(posX, adsOffset.x, this.adsBlend);
      posY = THREE.MathUtils.lerp(posY, adsOffset.y, this.adsBlend);
      posZ = THREE.MathUtils.lerp(posZ, adsOffset.z + eyeReliefZ, this.adsBlend);
      rotY = THREE.MathUtils.lerp(rotY, 0, this.adsBlend);
      rotZ = THREE.MathUtils.lerp(rotZ, 0, this.adsBlend);
    }

    // For magnified scope, hide weapon & carrier mesh once ocular approaches eye so post-process lens takes over cleanly
    const hideForScope = this.isScopeMeshHidden();
    const hideWeapon = this.stripped || hideForScope;
    this.pistolGroup.visible = !hideWeapon && isPistol;
    this.carbineGroup.visible = !hideWeapon && !isPistol;
    this.plateCarrierGroup.visible = !hideForScope && !this.eyeLevelMode;

    // Holster / draw drop & tilt
    const switchDrop = this.isHolstering
      ? this.holsterProgress * this.holsterProgress
      : (1 - this.equipBlend) * (1 - this.equipBlend);
    posY -= switchDrop * 0.24;
    posZ += switchDrop * 0.06;
    rotX -= switchDrop * 0.62;
    rotZ += switchDrop * 0.18;

    // Decoupled free-aim pivot (damped to dead-center during focused ADS so optic aligns with camera axis)
    const freeAimScale = 1 - this.adsBlend;
    const lagScale = THREE.MathUtils.lerp(1.0, 0.18, this.adsBlend);
    posX += -this.smoothFreeYaw * 0.11 * freeAimScale + this.swayLagX * lagScale;
    posY += this.smoothFreePitch * 0.075 * freeAimScale + this.swayLagY * lagScale;
    rotY += this.smoothFreeYaw * freeAimScale;
    rotX += this.smoothFreePitch * freeAimScale;

    // Anatomical figure-8 respiratory + subtle pulse sway & locomotion bob (stabilized on ADS cheek-weld)
    const shake = Math.max(0.25, settings.cameraShakeScale);
    const cantSwayDamp = THREE.MathUtils.lerp(1.0, 0.42, this.aimBlend);
    const swayDamp = THREE.MathUtils.lerp(cantSwayDamp, 0.12, this.adsBlend);
    const crouchSteady = movement.isCrouching ? 0.72 : 1.0;
    const respScale = shake * swayDamp * crouchSteady;
    const breathSwayX = Math.sin(movement.breathPhase * 0.5) * 0.0038 * respScale;
    const breathSwayY =
      (Math.sin(movement.breathPhase) * 0.0046 + Math.sin(movement.breathPhase * 2.0) * 0.0008) *
      respScale;
    const breathPitch = Math.sin(movement.breathPhase - 0.35) * 0.0045 * respScale;

    const moveFactor = THREE.MathUtils.clamp(movement.speed / 2.35, 0, 1.8) * shake * swayDamp;
    const walkSwayX = Math.sin(movement.stridePhase) * 0.011 * moveFactor;
    const walkSwayY = -Math.abs(Math.cos(movement.stridePhase)) * 0.01 * moveFactor;
    const walkRoll = Math.sin(movement.stridePhase) * 0.028 * moveFactor;

    posX += breathSwayX + walkSwayX;
    posY += breathSwayY + walkSwayY;
    rotX += breathPitch;
    rotZ += walkRoll;

    // Subtle chest plate carrier breathing shift (stays near bottom edge, never blocks sightlines)
    this.plateCarrierGroup.position.y = -0.225 + Math.sin(movement.breathPhase) * 0.0018;

    // Sprint tactical low/canted ready posture (blends smoothly into high-ready during tac-sprint)
    if (this.sprintBlend > 0.001) {
      const sp = this.sprintBlend * (1 - this.tacSprintRaise * 0.65);
      const sprintBobX = Math.sin(movement.stridePhase) * 0.022 * shake * sp;
      const sprintBobY = Math.sin(movement.stridePhase * 2) * 0.016 * shake * sp;
      posX += (-0.065 + sprintBobX) * sp;
      posY += (-0.055 + sprintBobY) * sp;
      posZ += 0.03 * sp;
      rotY += 0.42 * sp;
      rotX += -0.18 * sp;
      rotZ += 0.46 * sp;
    }

    // BF6 Tactical Movement weapon ergonomics (high-ready tac-sprint, crouch-slide cant, mantle/vault dip)
    if (this.tacSprintRaise > 0.001) {
      const ts = this.tacSprintRaise * (1 - this.adsBlend);
      const tsBobX = Math.sin(movement.stridePhase) * 0.024 * shake * ts;
      const tsBobY = Math.abs(Math.cos(movement.stridePhase)) * 0.020 * shake * ts;
      posX += (-0.075 + tsBobX) * ts;
      posY += (0.042 - tsBobY) * ts;
      posZ += 0.025 * ts;
      rotX += 0.42 * ts;
      rotY += 0.34 * ts;
      rotZ += 0.28 * ts;
    }
    if (Math.abs(this.tacSlideCant) > 0.001) {
      const sc = this.tacSlideCant * (1 - this.adsBlend * 0.72);
      posX += -Math.abs(sc) * 0.028;
      posY -= Math.abs(sc) * 0.032;
      rotZ += sc * 0.26;
      rotX -= Math.abs(sc) * 0.06;
    }
    if (this.tacVaultDip > 0.001) {
      const vd = this.tacVaultDip;
      posY -= vd * 0.14;
      posZ += vd * 0.05;
      rotX -= vd * 0.42;
      rotZ += vd * 0.22;
    }

    // Tactical lean canting (softened slightly under focused ADS to keep sight picture centered)
    const leanScale = THREE.MathUtils.lerp(1.0, 0.35, this.adsBlend);
    rotZ += -movement.leanAmount * 0.16 * leanScale;
    posX += movement.leanAmount * 0.018 * leanScale;

    // Wall-proximity weapon pullback & high-ready/side tilt so barrel never clips walls
    if (this.wallProximity > 0.001) {
      const wp = this.wallProximity;
      posX += wp * 0.035;
      posY -= wp * 0.045;
      posZ += wp * (isPistol ? 0.16 : 0.24);
      rotX += wp * 0.56;
      rotY += wp * 0.38;
      rotZ += wp * 0.28;
    }

    // Multi-stage Reload Animation (tactical 1.55s vs empty 2.15s)
    let magDropY = 0;
    let magDropZ = 0;
    let chargingPull = 0;
    if (this.isReloading) {
      const t = this.reloadTimer;
      const dur = this.reloadDuration;
      const tiltIn = THREE.MathUtils.smoothstep(t, 0.0, 0.26);
      const tiltOut = 1 - THREE.MathUtils.smoothstep(t, dur - 0.28, dur);
      const reloadEnv = tiltIn * tiltOut;

      posX += -0.045 * reloadEnv;
      posY += 0.03 * reloadEnv;
      posZ += 0.035 * reloadEnv;
      rotX += 0.22 * reloadEnv;
      rotY += 0.18 * reloadEnv;
      rotZ += 0.62 * reloadEnv;

      const magOutStart = this.reloadIsEmpty ? 0.35 : 0.3;
      const magOutEnd = this.reloadIsEmpty ? 0.72 : 0.64;
      const magInStart = this.reloadIsEmpty ? 0.96 : 0.84;
      const magInEnd = this.reloadIsEmpty ? 1.18 : 1.06;

      if (t >= magOutStart && t < magOutEnd) {
        const p = (t - magOutStart) / (magOutEnd - magOutStart);
        magDropY = -0.22 * p * p;
        magDropZ = 0.04 * p;
      } else if (t >= magOutEnd && t < magInStart) {
        magDropY = -0.26;
        magDropZ = 0.04;
      } else if (t >= magInStart && t < magInEnd) {
        const p = 1 - (t - magInStart) / (magInEnd - magInStart);
        magDropY = -0.22 * p * p;
        magDropZ = 0.04 * p;
      }

      if (this.reloadIsEmpty && !isPistol && t >= 1.48 && t <= 1.76) {
        // Charging handle pull-back and snap forward during empty carbine reload
        const mid = 1.65;
        if (t < mid) {
          chargingPull = (t - 1.48) / (mid - 1.48);
        } else {
          chargingPull = 1 - (t - mid) / (1.76 - mid);
        }
      }
    }

    // Reload hand-like motion: support-hand dip to mag well, rock while seating, and charging shove
    if (this.isReloading) {
      const t = this.reloadTimer;
      const seat = Math.exp(-Math.pow((t - (this.reloadIsEmpty ? 1.1 : 0.92)) / 0.07, 2));
      posY -= seat * 0.012;
      rotX -= seat * 0.06;
      posZ += seat * 0.01;
      rotZ += Math.sin(t * 9) * 0.012 * (1 - this.adsBlend);
      posX -= chargingPull * 0.012;
      rotY -= chargingPull * 0.05;
    }

    // Inertia layers (reduced under ADS), sprint-bob, strafe-ish sway, idle breathing
    const inertiaK = 1 - this.adsBlend * 0.75;
    posY += (this.stepBump * 0.03 + this.speedLag * 0.5) * inertiaK;
    posZ += this.speedLag * 1.2 * inertiaK;
    rotX += (this.stepBump * 0.25 + this.speedLag * 2) * inertiaK;
    rotZ += -movement.leanAmount * 0.02 * inertiaK;
    posX += Math.sin(movement.breathPhase * 0.5 + 1.1) * 0.002 * inertiaK * shake;
    rotX += this.reboundPitch * 0.03 * inertiaK - this.climb * 0.6;

    // Apply recoil to weapon pivot
    posZ += this.recoilZ;
    rotX += this.recoilPitch;
    rotZ += this.recoilRoll;

    this.weaponPivot.position.set(posX, posY, posZ);
    this.weaponPivot.rotation.set(rotX, rotY, rotZ, 'YXZ');

    // Animate moving weapon sub-parts (slide/bolt, lock-open, trigger, selector, charging handle, mags)
    if (isPistol) {
      const locked = this.slideLockedByWeapon.pistol;
      const slideFrac = locked ? 1.0 : this.slideKick;
      this.pistolSlide.position.z = slideFrac * this.pistolParts.slideTravel;
      this.pistolParts.slideStopMesh.rotation.x = locked ? -0.18 : 0;
      this.pistolParts.trigger.position.z =
        this.pistolParts.triggerBaseZ + (this.triggerDown ? 0.0038 : 0);
      // Pistol mag is child of tilted grip group, so -Y drops along grip axis
      this.pistolMag.position.set(0, magDropY, 0);
    } else {
      const locked = this.slideLockedByWeapon.carbine;
      const boltFrac = locked ? 1.0 : Math.max(this.slideKick, chargingPull);
      this.carbineBolt.position.z = boltFrac * this.carbineParts.boltTravel;
      this.carbineParts.boltCatch.rotation.z = locked ? 0.22 : 0;
      this.carbineParts.chargingHandle.position.z = chargingPull * 0.045;
      this.carbineParts.trigger.position.z =
        this.carbineParts.triggerBaseZ + (this.triggerDown ? 0.0038 : 0);
      this.carbineParts.selector.rotation.x = this.carbineFireMode === 'auto' ? -Math.PI / 2 : 0;
      this.carbineMag.position.set(0, magDropY, magDropZ);
    }
  }

  private updateAttachments(_dt: number, shootableMeshes: THREE.Object3D[]): void {
    // Flashlight toggle (hide volumetric cone mesh while zoomed in scope overlay)
    this.flashlight.visible = this.flashlightOn;
    this.lightConeMesh.visible = this.flashlightOn && !this.isScopeMeshHidden();

    // Laser sight raycast + beam + dot
    if (!this.laserOn) {
      this.laserBeamMesh.visible = false;
      this.laserDotGroup.visible = false;
      return;
    }

    const anchors = this.getActiveAnchors();
    anchors.laser.getWorldPosition(this.tempOrigin);
    this.weaponPivot.getWorldQuaternion(this.tempQuat);
    this.tempDir.set(0, 0, -1).applyQuaternion(this.tempQuat).normalize();

    this.raycaster.set(this.tempOrigin, this.tempDir);
    this.raycaster.near = 0.05;
    this.raycaster.far = 65;

    const hits = this.raycaster.intersectObjects(shootableMeshes, true);
    let dist = 45;
    let hasHit = false;

    if (hits.length > 0) {
      const h = hits[0];
      dist = h.distance;
      hasHit = true;
      this.tempEnd.copy(h.point);
      if (h.face) {
        this.tempNormalMat.getNormalMatrix(h.object.matrixWorld);
        this.tempNormal.copy(h.face.normal).applyMatrix3(this.tempNormalMat).normalize();
      } else {
        this.tempNormal.copy(this.tempDir).negate();
      }
    } else {
      this.tempEnd.copy(this.tempOrigin).addScaledVector(this.tempDir, dist);
    }

    // Position & orient thin laser beam cylinder between emitter and hit point
    this.laserBeamMesh.visible = true;
    this.tempMid.copy(this.tempOrigin).add(this.tempEnd).multiplyScalar(0.5);
    this.laserBeamMesh.position.copy(this.tempMid);
    this.laserBeamMesh.scale.set(1, dist, 1);
    this.laserBeamMesh.quaternion.setFromUnitVectors(this.tempUp, this.tempDir);

    // Position glowing laser dot on surface
    if (hasHit) {
      this.laserDotGroup.visible = true;
      this.laserDotGroup.position
        .copy(this.tempEnd)
        .addScaledVector(this.tempNormal, 0.008);
      const dotScale = THREE.MathUtils.clamp(0.75 + dist * 0.045, 0.75, 2.4);
      this.laserDotGroup.scale.setScalar(dotScale);
    } else {
      this.laserDotGroup.visible = false;
    }
  }

  private triggerMuzzleFX(): void {
    const suppressed = Boolean(this.gunsmithStatsBySlot[this.weaponType]?.suppressed);
    // Muzzle flash spike (heavily suppressed when suppressor is mounted)
    this.muzzleFlashIntensity = suppressed ? 0.25 : 1.0;
    this.muzzleFlashTimer = suppressed ? 0.025 : 0.048;
    this.muzzleLight.intensity = (this.weaponType === 'carbine' ? 42 : 30) * (suppressed ? 0.18 : 1.0);
    this.muzzleFlashGroup.visible = !suppressed;
    this.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
    const flashScale = (this.weaponType === 'carbine' ? 1.18 : 0.85) * (suppressed ? 0.3 : 1.0);
    this.muzzleFlashGroup.scale.setScalar(flashScale * (0.85 + Math.random() * 0.35));

    // Spawn spinning 3D brass shell casing in world space (9mm or 5.56mm bottlenecked)
    this.spawnBrassCasing();

    // Prime barrel & chamber heat so volumetric gunsmoke wisps curl upward for ~1.85s after firing
    this.barrelHeatTimer = 1.85;

    // Immediate propellant burst from muzzle + subtle hot wisp from ejection port
    const muzzlePuffs = this.weaponType === 'carbine' ? 2 : 1;
    for (let i = 0; i < muzzlePuffs; i++) {
      this.spawnSmokePuff('muzzle', false, i);
    }
    this.spawnSmokePuff('ejection', false, 0);
  }

  private updateMuzzleFlash(dt: number): void {
    if (this.muzzleFlashTimer > 0) {
      this.muzzleFlashTimer -= dt;
      const frac = Math.max(0, this.muzzleFlashTimer / 0.048);
      this.muzzleLight.intensity = (this.weaponType === 'carbine' ? 42 : 30) * frac;
      if (this.muzzleFlashTimer <= 0) {
        this.muzzleFlashGroup.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }
    this.muzzleFlashIntensity = Math.max(0, this.muzzleFlashIntensity - dt * 16);
  }

  private buildBrassCasingGeometries(): void {
    // 9x19mm Parabellum straight-walled brass casing with recessed extractor groove & rim (~19mm long)
    const pts9mm: THREE.Vector2[] = [
      new THREE.Vector2(0.0004, -0.0096),
      new THREE.Vector2(0.0049, -0.0096), // base rim
      new THREE.Vector2(0.0049, -0.0084),
      new THREE.Vector2(0.0041, -0.0080), // extractor groove
      new THREE.Vector2(0.0041, -0.0068),
      new THREE.Vector2(0.0049, -0.0062), // case body
      new THREE.Vector2(0.0047, 0.0094),  // case mouth
      new THREE.Vector2(0.0040, 0.0094),
      new THREE.Vector2(0.0040, 0.0065),
    ];
    const geo9mm = new THREE.LatheGeometry(pts9mm, 10);
    geo9mm.rotateZ(Math.PI / 2);
    geo9mm.computeVertexNormals();
    this.casing9mmGeo = this.trackGeo(geo9mm);

    // 5.56x45mm NATO bottlenecked brass casing (rim, tapered body, shoulder, neck, ~45mm scaled for crisp visibility)
    const pts556: THREE.Vector2[] = [
      new THREE.Vector2(0.0004, -0.0175),
      new THREE.Vector2(0.0048, -0.0175), // base rim
      new THREE.Vector2(0.0048, -0.0160),
      new THREE.Vector2(0.0039, -0.0155), // extractor groove
      new THREE.Vector2(0.0039, -0.0140),
      new THREE.Vector2(0.0048, -0.0132), // main body base
      new THREE.Vector2(0.0045, 0.0075),  // shoulder start
      new THREE.Vector2(0.0031, 0.0118),  // bottleneck shoulder end
      new THREE.Vector2(0.0031, 0.0175),  // case neck / mouth
      new THREE.Vector2(0.0025, 0.0175),
      new THREE.Vector2(0.0025, 0.0140),
    ];
    const geo556 = new THREE.LatheGeometry(pts556, 10);
    geo556.rotateZ(Math.PI / 2);
    geo556.computeVertexNormals();
    this.casing556Geo = this.trackGeo(geo556);
  }

  private initBrassCasingPool(): void {
    this.buildBrassCasingGeometries();

    const poolSize = 18;
    for (let i = 0; i < poolSize; i++) {
      const material = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xe4b84a,
          roughness: 0.22,
          metalness: 0.94,
          emissive: 0x4a2e08,
          emissiveIntensity: 0.18,
          transparent: true,
          opacity: 1,
        })
      );
      const mesh = new THREE.Mesh(this.casing9mmGeo, material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.fxGroup.add(mesh);
      this.casings.push({
        mesh,
        material,
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        age: 0,
        lifetime: 0.85,
        active: false,
        bounced: false,
      });
    }
  }

  private spawnBrassCasing(): void {
    const c = this.casings[this.casingCursor];
    this.casingCursor = (this.casingCursor + 1) % this.casings.length;

    const isCarbine = this.weaponType === 'carbine';
    const targetGeo = isCarbine ? this.casing556Geo : this.casing9mmGeo;
    if (c.mesh.geometry !== targetGeo) {
      c.mesh.geometry = targetGeo;
    }

    const anchors = this.getActiveAnchors();
    anchors.ejection.getWorldPosition(c.mesh.position);
    this.weaponPivot.getWorldQuaternion(this.tempQuat);
    c.mesh.quaternion.copy(this.tempQuat);

    // Realistic upward-right ejection arc velocity (zero-allocation using scratch vector)
    // Carbine brass bounces crisply off the shell deflector slightly forward/right; pistol arcs up-right-rear
    this.tempScratch.set(
      (isCarbine ? 2.15 : 1.75) + Math.random() * 0.85,
      (isCarbine ? 1.35 : 1.55) + Math.random() * 0.6,
      (isCarbine ? -0.18 : 0.42) + (Math.random() - 0.5) * 0.45
    );
    this.tempScratch.applyQuaternion(this.tempQuat);

    c.vel.copy(this.tempScratch);
    // Rapid multi-axis tumble spin
    const spinSign = Math.random() > 0.5 ? 1 : -1;
    c.angVel.set(
      (18 + Math.random() * 24) * spinSign,
      (16 + Math.random() * 22) * -spinSign,
      (24 + Math.random() * 28) * spinSign
    );
    c.age = 0;
    c.lifetime = 0.78 + Math.random() * 0.16; // ~0.85s automatic fade & recycle
    c.active = true;
    c.bounced = false;
    c.material.opacity = 1;
    c.material.emissiveIntensity = 0.24;
    c.mesh.scale.setScalar(isCarbine ? 1.05 : 1.0);
    c.mesh.visible = true;
  }

  private updateCasings(dt: number): void {
    for (let i = 0; i < this.casings.length; i++) {
      const c = this.casings[i];
      if (!c.active) continue;

      c.age += dt;
      if (c.age >= c.lifetime) {
        c.active = false;
        c.mesh.visible = false;
        continue;
      }

      c.vel.y -= 9.8 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.angVel.x * dt;
      c.mesh.rotation.y += c.angVel.y * dt;
      c.mesh.rotation.z += c.angVel.z * dt;

      if (c.mesh.position.y <= 0.012) {
        c.mesh.position.y = 0.012;
        if (!c.bounced) {
          c.bounced = true;
          c.vel.y = Math.abs(c.vel.y) * 0.34;
          c.vel.x *= 0.45;
          c.vel.z *= 0.45;
          c.angVel.multiplyScalar(0.45);
        } else {
          c.vel.set(0, 0, 0);
          c.angVel.multiplyScalar(0.85);
        }
      }

      const t = c.age / c.lifetime;
      // Subtle hot-brass glint cools rapidly after leaving chamber
      c.material.emissiveIntensity = Math.max(0.04, 0.24 * (1 - Math.min(1, t * 2.2)));
      // Smooth fade-out in final 28% of lifetime before recycling
      c.material.opacity = t > 0.72 ? Math.max(0, (1 - t) / 0.28) : 1;
    }
  }

  private initSmokePool(): void {
    const smokeTex = this.createSmokeTexture();
    const poolSize = 18;
    for (let i = 0; i < poolSize; i++) {
      const material = this.trackMat(
        new THREE.SpriteMaterial({
          map: smokeTex,
          color: 0xcbd2da,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        })
      );
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 2;
      this.fxGroup.add(sprite);
      this.smokePuffs.push({
        sprite,
        material,
        vel: new THREE.Vector3(),
        age: 0,
        lifetime: 1.0,
        startScale: 0.05,
        endScale: 0.28,
        maxOpacity: 0.2,
        spinRate: 0.4,
        curlPhase: 0,
        curlFreq: 3.0,
        curlAmp: 0.08,
        warmFlash: 0,
        active: false,
      });
    }
  }

  private spawnSmokePuff(
    source: 'muzzle' | 'ejection',
    isLingeringWisp: boolean,
    index: number
  ): void {
    const p = this.smokePuffs[this.smokeCursor];
    this.smokeCursor = (this.smokeCursor + 1) % this.smokePuffs.length;

    const anchors = this.getActiveAnchors();
    const anchor = source === 'muzzle' ? anchors.muzzle : anchors.ejection;
    anchor.getWorldPosition(p.sprite.position);
    this.weaponPivot.getWorldQuaternion(this.tempQuat);
    this.tempDir.set(0, 0, -1).applyQuaternion(this.tempQuat).normalize();

    if (source === 'muzzle') {
      p.sprite.position.addScaledVector(
        this.tempDir,
        isLingeringWisp ? 0.015 + Math.random() * 0.02 : 0.035 + index * 0.038
      );
    } else {
      // Slight upward/right offset from open ejection port
      this.tempScratch.set(0.012, 0.01, 0).applyQuaternion(this.tempQuat);
      p.sprite.position.add(this.tempScratch);
    }

    const forwardSpeed = isLingeringWisp
      ? source === 'muzzle'
        ? 0.05 + Math.random() * 0.06
        : 0.01
      : source === 'muzzle'
        ? 0.36 + Math.random() * 0.42
        : 0.06 + Math.random() * 0.08;

    p.vel.copy(this.tempDir).multiplyScalar(forwardSpeed);
    p.vel.x += (Math.random() - 0.5) * (isLingeringWisp ? 0.07 : 0.16);
    p.vel.y += isLingeringWisp ? 0.14 + Math.random() * 0.1 : 0.18 + Math.random() * 0.18;
    p.vel.z += (Math.random() - 0.5) * (isLingeringWisp ? 0.07 : 0.16);

    p.age = 0;
    p.lifetime = isLingeringWisp ? 0.95 + Math.random() * 0.55 : 0.68 + Math.random() * 0.42;
    p.startScale = isLingeringWisp
      ? 0.032 + Math.random() * 0.018
      : source === 'ejection'
        ? 0.042 + Math.random() * 0.02
        : 0.058 + Math.random() * 0.032;
    p.endScale = isLingeringWisp
      ? 0.17 + Math.random() * 0.1
      : source === 'ejection'
        ? 0.2 + Math.random() * 0.1
        : 0.34 + Math.random() * 0.18;

    const heatStrength = isLingeringWisp
      ? THREE.MathUtils.clamp(this.barrelHeatTimer / 1.85, 0.2, 1.0)
      : 1.0;
    p.maxOpacity = (isLingeringWisp ? 0.11 + Math.random() * 0.06 : 0.16 + Math.random() * 0.09) * heatStrength;
    p.spinRate = (Math.random() - 0.5) * (isLingeringWisp ? 0.85 : 1.35);
    p.curlPhase = Math.random() * Math.PI * 2;
    p.curlFreq = 2.6 + Math.random() * 2.2;
    p.curlAmp = isLingeringWisp ? 0.065 + Math.random() * 0.045 : 0.045 + Math.random() * 0.035;
    p.warmFlash = isLingeringWisp ? 0 : 1;

    p.material.rotation = Math.random() * Math.PI * 2;
    p.material.opacity = 0;
    p.sprite.scale.setScalar(p.startScale);
    p.sprite.visible = true;
    p.active = true;
  }

  private updateSmokePuffs(dt: number): void {
    // Emit lingering barrel & ejection-port gunsmoke wisps for ~1.8s after firing
    if (this.barrelHeatTimer > 0) {
      this.barrelHeatTimer = Math.max(0, this.barrelHeatTimer - dt);
      if (!this.isHolstering && !this.isScopeMeshHidden()) {
        const heatNorm = THREE.MathUtils.clamp(this.barrelHeatTimer / 1.85, 0, 1);
        const emitInterval = THREE.MathUtils.lerp(0.24, 0.095, heatNorm);
        this.smokeWispAccum += dt;
        if (this.smokeWispAccum >= emitInterval) {
          this.smokeWispAccum -= emitInterval;
          this.smokePortToggle = !this.smokePortToggle;
          this.spawnSmokePuff(this.smokePortToggle ? 'muzzle' : 'ejection', true, 0);
        }
      }
    } else {
      this.smokeWispAccum = 0;
    }

    // Smoke tint responds subtly to tactical flashlight beam & muzzle flash glow
    const lightBoost = this.flashlightOn ? 0.18 : 0.0;
    const flashBoost = this.muzzleFlashIntensity;

    for (let i = 0; i < this.smokePuffs.length; i++) {
      const p = this.smokePuffs[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.lifetime) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }

      const t = p.age / p.lifetime;
      // Air drag + gentle upward thermal buoyancy + organic horizontal curl
      p.vel.multiplyScalar(Math.exp(-2.6 * dt));
      p.vel.y += 0.19 * dt;
      const curlAngle = p.curlPhase + p.age * p.curlFreq;
      p.sprite.position.x += (p.vel.x + Math.cos(curlAngle) * p.curlAmp) * dt;
      p.sprite.position.y += p.vel.y * dt;
      p.sprite.position.z += (p.vel.z + Math.sin(curlAngle * 0.85) * p.curlAmp) * dt;

      p.material.rotation += p.spinRate * dt;
      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.sqrt(t));
      p.sprite.scale.setScalar(scale);

      // Soft fade-in over first 12%, silky quadratic dissipate over remaining lifetime
      const fadeIn = Math.min(1, t / 0.12);
      const fadeOut = (1 - t) * (1 - t);
      p.material.opacity = p.maxOpacity * fadeIn * fadeOut;

      // Catch ambient / flashlight scatter + brief warm muzzle-flash illumination
      const warm = p.warmFlash * Math.max(0, 1 - t * 4.5) * (0.35 + flashBoost * 0.65);
      const baseR = 0.72 + lightBoost * 0.85 + warm * 0.28;
      const baseG = 0.75 + lightBoost * 0.92 + warm * 0.14;
      const baseB = 0.80 + lightBoost * 1.0 - warm * 0.16;
      p.material.color.setRGB(
        Math.min(1, baseR),
        Math.min(1, baseG),
        Math.min(1, baseB)
      );
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private trackTex<T extends THREE.Texture>(tex: T): T {
    this.textures.push(tex);
    return tex;
  }

  private createRadialGlowTexture(innerColor: string, outerColor: string): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.25, innerColor);
      grad.addColorStop(0.6, outerColor);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 64, 64);
    }
    return this.trackTex(new THREE.CanvasTexture(canvas));
  }

  private createMuzzleFlashTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 128, 128);
      const cx = 64;
      const cy = 64;
      // Bright core
      const core = ctx.createRadialGradient(cx, cy, 2, cx, cy, 44);
      core.addColorStop(0, 'rgba(255,255,255,1)');
      core.addColorStop(0.25, 'rgba(255,235,170,0.95)');
      core.addColorStop(0.6, 'rgba(255,155,45,0.45)');
      core.addColorStop(1, 'rgba(255,100,0,0)');
      ctx.fillStyle = core;
      ctx.fillRect(0, 0, 128, 128);

      // Sharp star spikes
      ctx.save();
      ctx.translate(cx, cy);
      for (let i = 0; i < 6; i++) {
        ctx.rotate(Math.PI / 3);
        const spike = ctx.createLinearGradient(0, -60, 0, 60);
        spike.addColorStop(0, 'rgba(255,180,60,0)');
        spike.addColorStop(0.5, 'rgba(255,248,220,0.95)');
        spike.addColorStop(1, 'rgba(255,180,60,0)');
        ctx.fillStyle = spike;
        ctx.beginPath();
        ctx.ellipse(0, 0, 5.5, 58, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    return this.trackTex(new THREE.CanvasTexture(canvas));
  }

  private createSmokeTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 128, 128);
      // Soft multi-lobe procedural billowing propellant smoke wisp (deterministic)
      const lobes: ReadonlyArray<[number, number, number, number]> = [
        [64, 64, 42, 0.44],
        [50, 56, 32, 0.34],
        [78, 58, 30, 0.32],
        [60, 78, 30, 0.30],
        [74, 74, 26, 0.26],
        [56, 44, 24, 0.22],
        [74, 46, 22, 0.20],
      ];
      for (const [lx, ly, r, alpha] of lobes) {
        const grad = ctx.createRadialGradient(lx, ly, 2, lx, ly, r);
        grad.addColorStop(0, `rgba(240,244,248,${alpha})`);
        grad.addColorStop(0.5, `rgba(205,212,220,${alpha * 0.45})`);
        grad.addColorStop(1, 'rgba(170,178,188,0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(lx, ly, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return this.trackTex(new THREE.CanvasTexture(canvas));
  }
}
