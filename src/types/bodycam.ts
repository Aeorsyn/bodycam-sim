import * as THREE from 'three';

export interface BodycamSettings {
  // Optics & Shader parameters
  fisheyeStrength: number;       // 0.0 to 1.0 (default ~0.48)
  chromaticAberration: number;   // 0.0 to 1.0 (default ~0.55)
  isoNoise: number;              // 0.0 to 1.0 (default ~0.42)
  autoExposureSpeed: number;     // 0.2 to 3.0 (default ~1.2)
  exposureBias: number;          // -1.0 to 1.0 (default 0.0)
  vignetteStrength: number;      // 0.0 to 1.0 (default ~0.58)
  sharpenStrength: number;       // 0.0 to 1.0 (default ~0.35)
  rollingShutter: number;        // 0.0 to 1.0 (default ~0.25)

  // Movement & Feel parameters
  freeAimDeadzone: number;       // degrees, 0 to 25 (default ~13)
  cameraShakeScale: number;      // 0.0 to 2.0 (default ~1.0)
  mouseSensitivity: number;      // 0.2 to 2.5 (default ~1.0)

  // Audio & UI
  masterVolume: number;          // 0.0 to 1.0 (default ~0.8)
  micClipping: boolean;          // authentic bodycam mic compression/clipping
  showOSD: boolean;              // Axon-style timestamp/unit overlay
  lightingPreset: 'overcast_cqb' | 'night_raid' | 'harsh_sun';
  inputMode: 'keyboard' | 'ps5';
}

export const DEFAULT_BODYCAM_SETTINGS: BodycamSettings = {
  fisheyeStrength: 0.48,
  chromaticAberration: 0.55,
  isoNoise: 0.42,
  autoExposureSpeed: 1.25,
  exposureBias: 0.05,
  vignetteStrength: 0.56,
  sharpenStrength: 0.38,
  rollingShutter: 0.28,
  freeAimDeadzone: 13,
  cameraShakeScale: 1.0,
  mouseSensitivity: 1.0,
  masterVolume: 0.8,
  micClipping: true,
  showOSD: true,
  lightingPreset: 'overcast_cqb',
  inputMode: 'keyboard',
};

export interface ColliderBox {
  box: THREE.Box3;
  tag?: string;
}

export interface TargetHitResult {
  hit: boolean;
  isSteelTarget: boolean;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  targetId?: string;
}

export interface MovementState {
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  leanAmount: number;           // -1 (left) to +1 (right)
  speed: number;                // m/s
  stridePhase: number;          // continuous radians
  footstepTriggered: boolean;   // true on the frame a heel strikes
  footstepSide: 'left' | 'right';
  turnVelocityX: number;        // rad/s horizontal pan (for rolling shutter & gear rustle)
  turnVelocityY: number;        // rad/s vertical tilt
  breathPhase: number;
  freeAimX: number;             // normalized -1..1 within deadzone
  freeAimY: number;             // normalized -1..1 within deadzone
}

export type OpticType = 'iron' | 'red_dot' | 'holo' | 'scope';

export const OPTIC_ORDER: readonly OpticType[] = ['iron', 'red_dot', 'holo', 'scope'];

export const OPTIC_LABELS: Record<OpticType, string> = {
  iron: 'IRON',
  red_dot: 'RED DOT',
  holo: 'HOLO',
  scope: 'SCOPE 3X',
};

export interface AdsRenderState {
  adsBlend: number;        // 0 = hip / canted point-aim, 1 = full focused ADS down optic
  opticType: OpticType;
  focusAdsActive: boolean;
}

export interface WeaponState {
  weaponType: 'pistol' | 'carbine';
  ammo: number;
  maxAmmo: number;
  isReloading: boolean;
  isAiming: boolean;            // RMB canted point-aim
  flashlightOn: boolean;
  laserOn: boolean;
  muzzleFlashIntensity: number; // 0..1 decays quickly after shot
  justFired: boolean;
  fireMode?: 'auto' | 'semi';
  chambered?: boolean;
  opticType: OpticType;
  focusAdsActive: boolean;
  adsBlend: number;
}

export type MapId = 'nyc' | 'warehouse' | 'hotel' | 'forest' | 'city';

export const MAP_ORDER: readonly MapId[] = ['nyc', 'city', 'warehouse', 'hotel', 'forest'];

export const MAP_LABELS: Record<MapId, string> = {
  nyc: 'DOWNTOWN NYC (BF6)',
  city: 'DREADPORT CITY',
  warehouse: 'WAREHOUSE CQB',
  hotel: 'DREADVIEW HOTEL',
  forest: 'BLACKWOOD FOREST',
};

export interface EnemySpawnSpec {
  id: string;
  position: [number, number, number];
  patrol: [number, number, number][];
  zone: string;
}

export interface LevelContext {
  group: THREE.Group;
  colliders: ColliderBox[];
  shootableMeshes: THREE.Object3D[];
  spawnPosition: THREE.Vector3;
  spawnYaw: number;
  targetsHitCount: number;
  totalTargets: number;
  mapId?: MapId;
  enemySpawns?: EnemySpawnSpec[];
  update: (dt: number, elapsed: number) => void;
  registerBulletImpact: (hit: TargetHitResult) => void;
  registerBlastDamage?: (origin: THREE.Vector3, radius: number, power: number) => void;
  setLightingPreset: (preset: BodycamSettings['lightingPreset']) => void;
  resetTargets: () => void;
  dispose?: () => void;
}

// ---------------------------------------------------------------------------
// Combat contracts (ballistics / enemies) — shared by combat workers
// ---------------------------------------------------------------------------
export type HitZone = 'head' | 'torso' | 'limb' | 'world' | 'steel';

export interface BallisticProfile {
  muzzleVelocity: number;   // m/s
  damage: number;           // base damage at muzzle
  headMultiplier: number;
  limbMultiplier: number;
  spreadMoa: number;        // base mechanical spread in degrees
  gravity: number;          // m/s^2 applied to projectile
  falloffStart: number;     // m
  falloffEnd: number;       // m
  penetration: number;      // 0..1, thin cover pass-through chance/strength
}

export interface BulletHitEvent {
  zone: HitZone;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  direction: THREE.Vector3;   // bullet travel direction at impact
  distance: number;
  damage: number;
  enemyId?: string;           // when zone is head/torso/limb
  targetId?: string;          // steel target id
  isSteelTarget: boolean;
  fromPlayer: boolean;
  penetrated: boolean;
  object?: THREE.Object3D;
}

export interface PlayerCombatState {
  health: number;             // 0..100
  lastDamageTime: number;     // elapsed seconds
  lastDamageDir: THREE.Vector3 | null; // world dir toward attacker
  dead: boolean;
}
