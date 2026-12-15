import * as THREE from 'three';
import type { ColliderBox, HitZone } from '../types/bodycam';
import {
  BATTLEFIELD_SCALE_CONFIGS,
  SOLDIER_CLASS_SPECS,
  type BattlefieldGameMode,
  type BattlefieldHUDState,
  type BattlefieldScale,
  type CaptureSector,
  type CollapseEvent,
  type DamageEvent,
  type DestructibleBuildingRef,
  type HitMarkerState,
  type KillFeedEntry,
  type MinimapBuildingInfo,
  type NYCLevelResult,
  type ScorePopup,
  type SectorOwner,
  type SoldierClass,
  type SpawnPoint,
  type SquadMemberState,
  type StairVolume,
} from '../types/battlefield';
import { buildAnatomicalPedestrian } from '../world/AnatomicalHumanoid';
import {
  applyClothingFabricShader,
  applySkinSubsurfaceShader,
} from '../world/CharacterShaders';
import {
  TacticalSquadAI,
  type OrdnanceRequest,
  type TacticalCallout,
  type TacticalSquadOrderSummary,
  type TacticalUnitCommand,
  type TacticalUnitInput,
} from './TacticalSquadAI';

// ============================================================================
// Constants & Tunables
// ============================================================================

const SOLDIER_RADIUS = 0.36;
const SOLDIER_HEIGHT = 1.78;
const HUMAN_BASE_HEIGHT = 1.76;
const SOLDIER_HEIGHT_SCALE = SOLDIER_HEIGHT / HUMAN_BASE_HEIGHT;
const PELVIS_BASE_Y = 0.905;
const LEG_THIGH_LEN = 0.42;
const LEG_SHIN_LEN = 0.405;
const ARM_UPPER_LEN = 0.285;
const ARM_LOWER_LEN = 0.295;
const GRAVITY = 9.81;

// Distance-LOD animation thresholds (squared metres)
const LOD_FULL_DIST_SQ = 26 * 26;
const LOD_HALF_DIST_SQ = 55 * 55;
const LOD_QUARTER_DIST_SQ = 95 * 95;

const MAX_KILLFEED = 6;
const KILLFEED_LIFETIME = 7.5;
const MAX_SCORE_POPUPS = 6;
const SCORE_POPUP_LIFETIME = 3.2;

const CAPTURE_RATE_CONQUEST = 0.14; // progress/sec per net soldier advantage
const CAPTURE_RATE_DOMINATION = 0.22;
const CAPTURE_RATE_BREAKTHROUGH = 0.16;

const RPG_SPEED = 52;
const RPG_GRAVITY = 3.8;
const RPG_BLAST_RADIUS = 8.5;
const RPG_BLAST_POWER = 1.75;
const RPG_MAX_LIFE = 4.5;
const MAX_ACTIVE_ROCKETS = 4;

const ARTILLERY_COST = 650;
const UAV_COST = 400;
const UAV_DURATION = 20.0;
const ARTILLERY_SHELLS = 5;
const ARTILLERY_BLAST_RADIUS = 11.0;
const ARTILLERY_BLAST_POWER = 2.45;

const MAX_TRACERS = 48;
const TRACER_SPEED = 115;

const MAX_AI_GRENADES = 8;
const AI_FRAG_BLAST_RADIUS = 7.5;
const AI_FRAG_MAX_DAMAGE = 135;
const MAX_SMOKE_CLOUDS = 6;
const PUFFS_PER_SMOKE_CLOUD = 10;
const SMOKE_SCREEN_RADIUS = 5.2;
const SMOKE_SCREEN_DURATION = 12.0;
const PLAYER_NEAR_MISS_RADIUS = 2.2;

const US_NAMES = [
  'VANCE', 'MILLER', 'REYES', 'BROOKS', 'KOWALSKI', 'SANTOS', 'CHEN', 'MERCER',
  'HAYES', 'WALKER', 'PRICE', 'GARZA', 'DIAZ', 'FOSTER', 'STONE', 'GRANT',
];

const OPFOR_NAMES = [
  'VOLKOV', 'MOROZOV', 'SOKOLOV', 'KRAVCHENKO', 'PETROV', 'ORLOV', 'ZAKHAROV', 'NOVAK',
  'BELYAEV', 'KOZLOV', 'TARASOV', 'FEDOROV', 'VINOGRADOV', 'BARANOV', 'POPOV', 'MAKAROV',
];

// ============================================================================
// Public Callback & State Interfaces
// ============================================================================

export interface BattlefieldModeCallbacks {
  onHitMarker?: (kind: HitMarkerState['kind']) => void;
  onRpgLaunch?: (origin: THREE.Vector3) => void;
  onRpgExplode?: (pos: THREE.Vector3, radius: number, power: number) => void;
  onArtilleryIncoming?: (targetPos: THREE.Vector3) => void;
  onArtilleryImpact?: (pos: THREE.Vector3, radius: number, power: number) => void;
  onSectorCaptured?: (sector: CaptureSector, friendly: boolean) => void;
  onPlayerDamaged?: (damage: number, sourcePos: THREE.Vector3) => void;
  onPlayerSuppressed?: (intensity: number) => void;
  onPlayerHeal?: (amount: number) => void;
  onPlayerResupply?: () => void;
  onMatchEnd?: (result: 'victory' | 'defeat') => void;
  onCallout?: (message: string) => void;
  onTacticalCallout?: (callout: TacticalCallout) => void;
  onBulletSnap?: (distance: number) => void;
  onSmokeDeploy?: (pos: THREE.Vector3, radius: number) => void;
  onGrenadeBounce?: (pos: THREE.Vector3, distance: number) => void;
  onAiFragExplode?: (pos: THREE.Vector3, radius: number, power: number, team: 'friendly' | 'enemy') => void;
}

export interface BattlefieldCallInState {
  squadPoints: number;
  uavCost: number;
  uavReady: boolean;
  uavActiveTimer: number;
  artilleryCost: number;
  artilleryReady: boolean;
  artilleryActive: boolean;
  gadgetName: string;
  gadgetCooldown: number;
  gadgetReady: boolean;
}

export interface BattlefieldHitResult {
  hit: boolean;
  killed: boolean;
  headshot: boolean;
  enemyName: string;
  remainingHealth: number;
}

// ============================================================================
// Internal Entity Types
// ============================================================================

interface SectorVisual {
  sector: CaptureSector;
  root: THREE.Group;
  flagMesh: THREE.Mesh;
  flagMat: THREE.MeshStandardMaterial;
  beaconMesh: THREE.Mesh;
  beaconMat: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
}

type AiRole = 'attack' | 'defend' | 'flank';

interface AnatomicalJoints {
  pelvis: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  shoulderL: THREE.Group;
  elbowL: THREE.Group;
  shoulderR: THREE.Group;
  elbowR: THREE.Group;
  hipL: THREE.Group;
  kneeL: THREE.Group;
  ankleL: THREE.Group;
  hipR: THREE.Group;
  kneeR: THREE.Group;
  ankleR: THREE.Group;
}

interface AiSoldier {
  id: string;
  name: string;
  team: 'friendly' | 'enemy';
  squadIndex: number;
  soldierClass: SoldierClass;
  role: AiRole;

  root: THREE.Group;
  rig: AnatomicalJoints;
  weaponPivot: THREE.Group;
  muzzleAnchor: THREE.Object3D;
  muzzleFlash: THREE.Group;
  gripRLocal: THREE.Vector3;
  gripLLocal: THREE.Vector3;
  markerMesh: THREE.Mesh;
  markerMat: THREE.MeshBasicMaterial;
  hitboxes: THREE.Mesh[];

  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  yaw: number;
  alive: boolean;
  health: number;
  maxHealth: number;
  respawnTimer: number;

  // Physically grounded death collapse state
  deathTimer: number;
  deathVelY: number;
  deathFloorY: number;
  deathFallDir: number; // -1 supine (backward), +1 prone (forward)
  deathFallRoll: number;
  deathToppleAngle: number;
  deathToppleVel: number;
  deathSettled: boolean;

  // Locomotion & tactical kinematics state
  targetSectorId: string | null;
  waypoint: THREE.Vector3;
  hasWaypoint: boolean;
  walkPhase: number;
  breathPhase: number;
  smoothedSpeed: number;
  crouchBlend: number;
  crouchTarget: number;
  peekBlend: number; // -1..+1 corner lean/peek roll
  peekOffsetVec: THREE.Vector3; // physical world-space corner step-out offset
  reloadBlend: number; // 0..1 reload-in-cover pose blend
  inCover: boolean;
  isReloading: boolean;
  suppressionLevel: number;
  aimBlend: number;
  aimPitch: number;
  recoilKick: number;
  flinchTimer: number;
  flinchPitch: number;
  flinchRoll: number;
  fireCooldown: number;
  muzzleTimer: number;
  spottedTimer: number;
  aiTickOffset: number;
  stuckTimer: number;
  lastPos: THREE.Vector3;
  targetEntityId: string | null; // 'player' or AiSoldier.id
}

interface ActiveRocket {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  mesh: THREE.Group;
  light: THREE.PointLight;
}

interface IncomingShell {
  active: boolean;
  delay: number;
  falling: boolean;
  pos: THREE.Vector3;
  target: THREE.Vector3;
  mesh: THREE.Mesh;
}

interface TracerBolt {
  active: boolean;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  distLeft: number;
  mesh: THREE.Mesh;
}

interface ActiveAiGrenade {
  active: boolean;
  kind: 'frag' | 'smoke';
  team: 'friendly' | 'enemy';
  throwerName: string;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fuseTimer: number;
  bounces: number;
  fragMesh: THREE.Mesh;
  smokeMesh: THREE.Mesh;
}

interface SmokePuff {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  driftX: number;
  driftZ: number;
  baseScale: number;
  phase: number;
}

interface ActiveSmokeCloud {
  active: boolean;
  origin: THREE.Vector3;
  radius: number;
  age: number;
  duration: number;
  puffs: SmokePuff[];
}

// ============================================================================
// BattlefieldMode Implementation
// ============================================================================

export class BattlefieldMode {
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Group;
  private readonly callbacks: BattlefieldModeCallbacks;

  private level: NYCLevelResult;
  private scale: BattlefieldScale;
  private gameMode: BattlefieldGameMode;
  private soldierClass: SoldierClass = 'engineer';

  // Tickets & match state
  private friendlyTickets = 250;
  private enemyTickets = 250;
  private maxTickets = 250;
  private matchTimeRemaining = 600;
  private matchResult: 'playing' | 'victory' | 'defeat' = 'playing';
  private ticketBleedAccumF = 0;
  private ticketBleedAccumE = 0;

  // Player combat stats & ordnance
  private playerScore = 0;
  private squadPoints = 0;
  private playerKills = 0;
  private playerDeaths = 0;
  private rpgAmmo = 4;
  private maxRpgAmmo = 4;
  private rpgCooldown = 0;
  private gadgetCooldown = 0;

  // Call-ins
  private uavActiveTimer = 0;
  private readonly shells: IncomingShell[] = [];

  // Feed, popups, hitmarker, warnings
  private nextEventId = 1;
  private readonly killFeed: KillFeedEntry[] = [];
  private readonly scorePopups: ScorePopup[] = [];
  private hitMarkerTimer = 0;
  private hitMarkerDuration = 0.22;
  private hitMarkerKind: HitMarkerState['kind'] = 'hit';
  private destructionWarning: string | null = null;
  private destructionWarningTimer = 0;

  // Sectors & AI
  private readonly sectorVisuals: SectorVisual[] = [];
  private readonly soldiers: AiSoldier[] = [];
  private readonly soldierById = new Map<string, AiSoldier>();
  private readonly enemyHitboxList: THREE.Mesh[] = [];
  private readonly tacticalAi: TacticalSquadAI;
  private readonly unitInputs: TacticalUnitInput[] = [];
  private latestSquadOrders: Record<string, TacticalSquadOrderSummary> = {};
  private readonly prevPlayerPos = new THREE.Vector3();
  private readonly playerVel = new THREE.Vector3();
  private hasPrevPlayerPos = false;
  private readonly rockets: ActiveRocket[] = [];
  private readonly tracers: TracerBolt[] = [];
  private readonly aiGrenades: ActiveAiGrenade[] = [];
  private readonly smokeClouds: ActiveSmokeCloud[] = [];
  private smokeTexture: THREE.CanvasTexture | null = null;
  private fragFlashLight: THREE.PointLight | null = null;
  private fragFlashTimer = 0;
  private tracerCursor = 0;
  private frameCounter = 0;
  private elapsed = 0;

  // Shared geometries & materials for disposal (60 FPS across 16v16)
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  // Realistic military PBR + CharacterShaders materials (zero neon body paint)
  private readonly matUsShirt: THREE.MeshPhysicalMaterial;
  private readonly matUsPants: THREE.MeshPhysicalMaterial;
  private readonly matUsPlateCarrier: THREE.MeshPhysicalMaterial;
  private readonly matUsHelmet: THREE.MeshStandardMaterial;
  private readonly matUsBoot: THREE.MeshStandardMaterial;
  private readonly matUsGlove: THREE.MeshPhysicalMaterial;
  private readonly matUsPatch: THREE.MeshStandardMaterial;

  private readonly matOpforShirt: THREE.MeshPhysicalMaterial;
  private readonly matOpforPants: THREE.MeshPhysicalMaterial;
  private readonly matOpforPlateCarrier: THREE.MeshPhysicalMaterial;
  private readonly matOpforHelmet: THREE.MeshStandardMaterial;
  private readonly matOpforBoot: THREE.MeshStandardMaterial;
  private readonly matOpforGlove: THREE.MeshPhysicalMaterial;
  private readonly matOpforMask: THREE.MeshPhysicalMaterial;

  private readonly matSkins: THREE.MeshPhysicalMaterial[];
  private readonly matHair: THREE.MeshStandardMaterial;
  private readonly matSclera: THREE.MeshStandardMaterial;
  private readonly matIris: THREE.MeshStandardMaterial;
  private readonly matBootSole: THREE.MeshStandardMaterial;
  private readonly matBeltLeather: THREE.MeshStandardMaterial;
  private readonly matGoggleLens: THREE.MeshPhysicalMaterial;
  private readonly matGunMetal: THREE.MeshStandardMaterial;
  private readonly matGunPoly: THREE.MeshStandardMaterial;
  private readonly matGunOptic: THREE.MeshStandardMaterial;
  private readonly matHitboxInvisible: THREE.MeshBasicMaterial;
  private readonly matFlash: THREE.MeshBasicMaterial;
  private readonly matTracerFriendly: THREE.MeshBasicMaterial;
  private readonly matTracerEnemy: THREE.MeshBasicMaterial;

  // Scratch vectors/matrices/quaternions (zero per-frame allocs)
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();
  private readonly tmpIkD = new THREE.Vector3();
  private readonly tmpIkDir = new THREE.Vector3();
  private readonly tmpIkPole = new THREE.Vector3();
  private readonly tmpIkU = new THREE.Vector3();
  private readonly tmpIkF = new THREE.Vector3();
  private readonly tmpIkX = new THREE.Vector3();
  private readonly tmpIkY = new THREE.Vector3();
  private readonly tmpIkZ = new THREE.Vector3();
  private readonly tmpIkTarget = new THREE.Vector3();
  private readonly tmpIkMat = new THREE.Matrix4();
  private readonly tmpIkQuat = new THREE.Quaternion();
  private readonly tmpBox = new THREE.Box3();
  private readonly zAxis = new THREE.Vector3(0, 0, 1);
  private readonly poleHintR = new THREE.Vector3(-0.52, -0.82, -0.34);
  private readonly poleHintL = new THREE.Vector3(0.46, -0.84, -0.28);

  constructor(
    scene: THREE.Scene,
    level: NYCLevelResult,
    options?: {
      gameMode?: BattlefieldGameMode;
      soldierClass?: SoldierClass;
      callbacks?: BattlefieldModeCallbacks;
    },
  ) {
    this.scene = scene;
    this.level = level;
    this.scale = level.scale;
    this.gameMode = options?.gameMode ?? BATTLEFIELD_SCALE_CONFIGS[level.scale].defaultMode;
    this.soldierClass = options?.soldierClass ?? 'engineer';
    this.callbacks = options?.callbacks ?? {};

    this.root = new THREE.Group();
    this.root.name = 'battlefield_mode_root';
    this.scene.add(this.root);

    // ------------------------------------------------------------------------
    // Shared Realistic Military PBR Materials + CharacterShaders (SSS & Cloth)
    // ------------------------------------------------------------------------

    // US Friendly: MultiCam / arid-olive ripstop fatigues + coyote-tan plate carrier + FAST helmet
    this.matUsShirt = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x6e6650, roughness: 0.87, metalness: 0.0, sheen: 0.34, sheenRoughness: 0.86,
    }));
    applyClothingFabricShader(this.matUsShirt, { weaveScale: 60.0, creaseDarken: 0.30, hemDamp: 0.14 });

    this.matUsPants = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x5c5543, roughness: 0.90, metalness: 0.0, sheen: 0.28, sheenRoughness: 0.90,
    }));
    applyClothingFabricShader(this.matUsPants, { weaveScale: 54.0, creaseDarken: 0.32, hemDamp: 0.38 });

    this.matUsPlateCarrier = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x4b4f3c, roughness: 0.84, metalness: 0.04, sheen: 0.24, sheenRoughness: 0.88,
    }));
    applyClothingFabricShader(this.matUsPlateCarrier, { weaveScale: 46.0, creaseDarken: 0.28, hemDamp: 0.10 });

    this.matUsHelmet = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x5d5744, roughness: 0.62, metalness: 0.08,
    }));
    this.matUsBoot = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x635542, roughness: 0.86, metalness: 0.04,
    }));
    this.matUsGlove = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x4a4336, roughness: 0.82, metalness: 0.04, sheen: 0.20, sheenRoughness: 0.88,
    }));
    this.matUsPatch = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x5e5c4a, roughness: 0.56, metalness: 0.16,
    }));

    // OPFOR Hostile: Dark charcoal/slate urban combat fatigues + graphite tactical vest + 6B47 helmet
    this.matOpforShirt = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x2b3038, roughness: 0.87, metalness: 0.0, sheen: 0.30, sheenRoughness: 0.86,
    }));
    applyClothingFabricShader(this.matOpforShirt, { weaveScale: 58.0, creaseDarken: 0.32, hemDamp: 0.16 });

    this.matOpforPants = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x21252c, roughness: 0.90, metalness: 0.0, sheen: 0.26, sheenRoughness: 0.90,
    }));
    applyClothingFabricShader(this.matOpforPants, { weaveScale: 52.0, creaseDarken: 0.34, hemDamp: 0.40 });

    this.matOpforPlateCarrier = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x1a1d22, roughness: 0.82, metalness: 0.06, sheen: 0.22, sheenRoughness: 0.88,
    }));
    applyClothingFabricShader(this.matOpforPlateCarrier, { weaveScale: 44.0, creaseDarken: 0.30, hemDamp: 0.10 });

    this.matOpforHelmet = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x1e2228, roughness: 0.58, metalness: 0.12,
    }));
    this.matOpforBoot = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x16181c, roughness: 0.72, metalness: 0.06,
    }));
    this.matOpforGlove = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x181a1f, roughness: 0.80, metalness: 0.05, sheen: 0.18, sheenRoughness: 0.88,
    }));
    this.matOpforMask = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x191c22, roughness: 0.92, metalness: 0.0, sheen: 0.28, sheenRoughness: 0.92,
    }));
    applyClothingFabricShader(this.matOpforMask, { weaveScale: 68.0, creaseDarken: 0.26, hemDamp: 0.08 });

    // Shared realistic human skin tones with pre-integrated warm subsurface scattering (SSS)
    const skinTones = [0xd4a484, 0xb88462, 0x8d5f43];
    this.matSkins = skinTones.map((hex) => {
      const m = this.trackMat(new THREE.MeshPhysicalMaterial({
        color: hex,
        roughness: 0.56,
        metalness: 0.0,
        clearcoat: 0.06,
        clearcoatRoughness: 0.65,
      }));
      applySkinSubsurfaceShader(m, { sssStrength: 0.72, poreScale: 42.0 });
      return m;
    });

    this.matHair = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x241c16, roughness: 0.78, metalness: 0.04,
    }));
    this.matSclera = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xeae5dc, roughness: 0.24, metalness: 0.0,
    }));
    this.matIris = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x231b15, roughness: 0.16, metalness: 0.05,
    }));
    this.matBootSole = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x111010, roughness: 0.90, metalness: 0.02,
    }));
    this.matBeltLeather = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x24211c, roughness: 0.68, metalness: 0.08,
    }));
    this.matGoggleLens = this.trackMat(new THREE.MeshPhysicalMaterial({
      color: 0x14181e, roughness: 0.14, metalness: 0.15, clearcoat: 0.85, clearcoatRoughness: 0.12,
    }));

    // Firearms (matte anodized gunmetal + textured polymer furniture)
    this.matGunMetal = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x22252a, roughness: 0.42, metalness: 0.74,
    }));
    this.matGunPoly = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x181a1d, roughness: 0.76, metalness: 0.12,
    }));
    this.matGunOptic = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x1a2630, roughness: 0.20, metalness: 0.45,
    }));

    // Invisible 1:1 anatomical hitbox material (raycastable while visible, zero render cost)
    this.matHitboxInvisible = this.trackMat(new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    }));

    this.matFlash = this.trackMat(new THREE.MeshBasicMaterial({
      color: 0xffd27a, transparent: true, opacity: 0.92, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.matTracerFriendly = this.trackMat(new THREE.MeshBasicMaterial({
      color: 0x7dd3fc, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.matTracerEnemy = this.trackMat(new THREE.MeshBasicMaterial({
      color: 0xff6b35, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false,
    }));

    this.tacticalAi = new TacticalSquadAI(this.level, {
      onCallout: (callout) => {
        this.callbacks.onTacticalCallout?.(callout);
      },
    });

    this.initRocketPool();
    this.initArtilleryPool();
    this.initTracerPool();
    this.initAiGrenadePool();
    this.initSmokePool();

    this.applyClassLoadout(this.soldierClass);
    this.buildSectorVisuals();
    this.spawnAllSoldiers();
    this.resetMatchCounters();
  }

  // --------------------------------------------------------------------------
  // Public Configuration & Actions
  // --------------------------------------------------------------------------

  public setClass(soldierClass: SoldierClass): void {
    this.soldierClass = soldierClass;
    this.applyClassLoadout(soldierClass);
  }

  public getClass(): SoldierClass {
    return this.soldierClass;
  }

  public setGameMode(mode: BattlefieldGameMode): void {
    this.gameMode = mode;
    this.restartMatch();
  }

  public restartMatch(): void {
    this.resetMatchCounters();
    this.applyClassLoadout(this.soldierClass);
    this.tacticalAi.reset();
    this.latestSquadOrders = {};
    this.hasPrevPlayerPos = false;
    this.clearAiOrdnance();

    // Reset sectors
    for (let i = 0; i < this.level.captureSectors.length; i++) {
      const s = this.level.captureSectors[i];
      if (this.gameMode === 'breakthrough') {
        s.owner = 'enemy';
        s.progress = -1;
      } else {
        s.owner = 'neutral';
        s.progress = 0;
      }
      s.contested = false;
      s.friendlyCount = 0;
      s.enemyCount = 0;
    }

    // Respawn all AI soldiers cleanly
    for (let i = 0; i < this.soldiers.length; i++) {
      this.respawnSoldier(this.soldiers[i], false);
    }
  }

  /** Returns current per-squadmate tactical order badges for BattlefieldHUD. */
  public getSquadTacticalOrders(): Record<string, TacticalSquadOrderSummary> {
    return this.latestSquadOrders;
  }

  /** Notifies TacticalSquadAI of player gunfire so nearby squads react & take cover. */
  public notifyPlayerGunshot(origin: THREE.Vector3, audibleRange = 45): void {
    this.tacticalAi.notifyGunshot(origin, 'friendly', 'player', audibleRange);
  }

  /** Notifies TacticalSquadAI of an explosion/breach so affected squads invalidate cover & reposition. */
  public notifyExplosion(
    origin: THREE.Vector3,
    radius: number,
    sourceTeam: 'friendly' | 'enemy' = 'friendly',
  ): void {
    this.tacticalAi.notifyExplosion(origin, radius, sourceTeam);
  }

  /** Notifies opposing AI soldiers near a bullet impact/path of suppressive fire. */
  public notifyNearMissAtPoint(
    point: THREE.Vector3,
    radius = 3.2,
    sourceTeam: 'friendly' | 'enemy' = 'friendly',
    shooterOrigin?: THREE.Vector3,
  ): void {
    const r2 = radius * radius;
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (!s.alive || s.team === sourceTeam) continue;
      const dx = s.pos.x - point.x;
      const dy = (s.pos.y + 1.1) - point.y;
      const dz = s.pos.z - point.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 <= r2) {
        const amount = THREE.MathUtils.clamp(0.42 * (1 - Math.sqrt(d2) / radius), 0.14, 0.42);
        this.tacticalAi.notifyNearMiss(s.id, amount, shooterOrigin);
      }
    }
  }

  /** Returns all enemy soldier hitboxes for BallisticsSystem raycasting. */
  public getEnemyHitboxes(): THREE.Object3D[] {
    return this.enemyHitboxList;
  }

  /** Returns a valid spawn point for the player (HQ or selected friendly sector). */
  public getSpawnPoint(preferredSectorId?: string): SpawnPoint {
    if (preferredSectorId) {
      const sec = this.level.captureSectors.find(
        (s) => s.id === preferredSectorId && s.owner === 'friendly',
      );
      if (sec) {
        const angle = Math.random() * Math.PI * 2;
        const r = Math.min(4.5, sec.radius * 0.45);
        return {
          position: new THREE.Vector3(
            sec.position.x + Math.cos(angle) * r,
            sec.position.y,
            sec.position.z + Math.sin(angle) * r,
          ),
          yaw: this.level.spawnYaw,
          sectorId: sec.id,
        };
      }
    }
    if (this.level.friendlySpawns.length > 0) {
      const sp = this.level.friendlySpawns[0];
      return {
        position: sp.position.clone(),
        yaw: sp.yaw,
        sectorId: sp.sectorId,
      };
    }
    return {
      position: this.level.spawnPosition.clone(),
      yaw: this.level.spawnYaw,
    };
  }

  /** Fires an RPG-7 / AT4 high-explosive anti-structure rocket. */
  public fireRpg(origin: THREE.Vector3, direction: THREE.Vector3): boolean {
    if (this.rpgAmmo <= 0 || this.rpgCooldown > 0 || this.matchResult !== 'playing') {
      return false;
    }
    let slot: ActiveRocket | null = null;
    for (let i = 0; i < this.rockets.length; i++) {
      if (!this.rockets[i].active) {
        slot = this.rockets[i];
        break;
      }
    }
    if (!slot) return false;

    this.rpgAmmo--;
    this.rpgCooldown = 1.15;

    const dir = this.tmpV1.copy(direction).normalize();
    slot.active = true;
    slot.life = RPG_MAX_LIFE;
    slot.pos.copy(origin).addScaledVector(dir, 0.75);
    slot.vel.copy(dir).multiplyScalar(RPG_SPEED);
    slot.mesh.position.copy(slot.pos);
    slot.mesh.quaternion.setFromUnitVectors(this.zAxis, dir);
    slot.mesh.visible = true;
    slot.light.position.copy(slot.pos);
    slot.light.intensity = 12;
    slot.light.visible = true;

    this.callbacks.onRpgLaunch?.(slot.pos.clone());
    return true;
  }

  /** Activates the current SoldierClass tactical gadget (key 5 / X). */
  public useClassGadget(playerPos: THREE.Vector3): boolean {
    if (this.gadgetCooldown > 0 || this.matchResult !== 'playing') return false;

    switch (this.soldierClass) {
      case 'assault': {
        this.gadgetCooldown = 18;
        this.callbacks.onPlayerHeal?.(45);
        this.pushScorePopup('MED-PEN STIM', 25, 'objective');
        return true;
      }
      case 'engineer': {
        this.gadgetCooldown = 24;
        this.rpgAmmo = Math.min(this.maxRpgAmmo, this.rpgAmmo + 1);
        this.callbacks.onPlayerResupply?.();
        this.pushScorePopup('FIELD DEMOLITION KIT', 25, 'objective');
        return true;
      }
      case 'support': {
        this.gadgetCooldown = 20;
        this.rpgAmmo = Math.min(this.maxRpgAmmo, this.rpgAmmo + 2);
        this.callbacks.onPlayerResupply?.();
        for (let i = 0; i < this.soldiers.length; i++) {
          const s = this.soldiers[i];
          if (s.alive && s.team === 'friendly' && s.pos.distanceTo(playerPos) < 14) {
            s.health = s.maxHealth;
          }
        }
        this.pushScorePopup('SQUAD RESUPPLY', 50, 'objective');
        return true;
      }
      case 'recon': {
        this.gadgetCooldown = 16;
        let spotted = 0;
        for (let i = 0; i < this.soldiers.length; i++) {
          const s = this.soldiers[i];
          if (s.alive && s.team === 'enemy' && s.pos.distanceTo(playerPos) < 55) {
            s.spottedTimer = Math.max(s.spottedTimer, 12);
            spotted++;
          }
        }
        this.pushScorePopup(spotted > 0 ? `RECON PULSE (${spotted} SPOTTED)` : 'RECON PULSE', spotted * 25, 'objective');
        return true;
      }
    }
  }

  /** Calls in a 20-second UAV Recon Sweep (400 squad points). */
  public callUavRecon(): boolean {
    if (this.squadPoints < UAV_COST || this.matchResult !== 'playing') return false;
    this.squadPoints -= UAV_COST;
    this.uavActiveTimer = UAV_DURATION;
    for (let i = 0; i < this.soldiers.length; i++) {
      if (this.soldiers[i].team === 'enemy' && this.soldiers[i].alive) {
        this.soldiers[i].spottedTimer = Math.max(this.soldiers[i].spottedTimer, UAV_DURATION);
      }
    }
    this.pushScorePopup('UAV RECON ONLINE', 50, 'objective');
    this.callbacks.onCallout?.('UAV RECON SWEEP ACTIVE — HOSTILES MARKED');
    return true;
  }

  /** Calls in a 5-shell JDAM / Artillery Precision Strike on aimed world coordinates (650 pts). */
  public callArtilleryStrike(targetPos: THREE.Vector3): boolean {
    if (this.squadPoints < ARTILLERY_COST || this.matchResult !== 'playing') return false;
    this.squadPoints -= ARTILLERY_COST;

    for (let i = 0; i < this.shells.length; i++) {
      const sh = this.shells[i];
      const angle = (i / this.shells.length) * Math.PI * 2 + Math.random() * 0.6;
      const spread = i === 0 ? 0 : 3.5 + Math.random() * 6.5;
      sh.active = true;
      sh.falling = false;
      sh.delay = 1.4 + i * 0.55;
      sh.target.set(
        targetPos.x + Math.cos(angle) * spread,
        Math.max(0, targetPos.y),
        targetPos.z + Math.sin(angle) * spread,
      );
      sh.pos.set(sh.target.x + (Math.random() - 0.5) * 6, sh.target.y + 85, sh.target.z + (Math.random() - 0.5) * 6);
      sh.mesh.visible = false;
    }

    this.pushScorePopup('ARTILLERY STRIKE INBOUND', 100, 'destruction');
    this.callbacks.onArtilleryIncoming?.(targetPos.clone());
    this.callbacks.onCallout?.('DANGER CLOSE — ARTILLERY BARRAGE INBOUND');
    return true;
  }

  public getCallInState(): BattlefieldCallInState {
    const gadgetNames: Record<SoldierClass, string> = {
      assault: 'MED-PEN',
      engineer: 'DEMO KIT',
      support: 'AMMO PACK',
      recon: 'SPOTTER PULSE',
    };
    return {
      squadPoints: this.squadPoints,
      uavCost: UAV_COST,
      uavReady: this.squadPoints >= UAV_COST,
      uavActiveTimer: this.uavActiveTimer,
      artilleryCost: ARTILLERY_COST,
      artilleryReady: this.squadPoints >= ARTILLERY_COST,
      artilleryActive: this.shells.some((s) => s.active),
      gadgetName: gadgetNames[this.soldierClass],
      gadgetCooldown: this.gadgetCooldown,
      gadgetReady: this.gadgetCooldown <= 0,
    };
  }

  public recordPlayerDeath(killerName = 'OPFOR', weapon = 'AK-12'): void {
    this.playerDeaths++;
    this.friendlyTickets = Math.max(0, this.friendlyTickets - 1);
    this.pushKillFeed(killerName, 'enemy', 'YOU', 'friendly', weapon, false);
  }

  // --------------------------------------------------------------------------
  // Damage & Destruction Event Integration
  // --------------------------------------------------------------------------

  /** Applies a bullet hit from BallisticsSystem to an AI soldier. */
  public applyBulletHit(
    enemyId: string,
    zone: HitZone,
    damage: number,
    weaponName = 'M4A1',
    fromPlayer = true,
  ): BattlefieldHitResult {
    const s = this.soldiers.find((x) => x.id === enemyId);
    if (!s || !s.alive || s.team === 'friendly') {
      return { hit: false, killed: false, headshot: false, enemyName: '', remainingHealth: 0 };
    }

    const headshot = zone === 'head';
    s.health -= damage;
    s.spottedTimer = Math.max(s.spottedTimer, 8);

    // Trigger anatomically grounded hit-flinch reaction
    s.flinchTimer = headshot ? 0.36 : zone === 'limb' ? 0.22 : 0.30;
    s.flinchPitch = -(headshot ? 0.34 : 0.22);
    s.flinchRoll = (Math.random() < 0.5 ? -1 : 1) * (0.12 + Math.random() * 0.14);

    if (s.health <= 0) {
      this.killSoldier(s, fromPlayer ? 'YOU' : 'US SQUAD', 'friendly', weaponName, headshot, fromPlayer);
      if (fromPlayer) {
        this.triggerHitMarker(headshot ? 'headshot' : 'kill');
      }
      return { hit: true, killed: true, headshot, enemyName: s.name, remainingHealth: 0 };
    }

    this.tacticalAi.notifyNearMiss(s.id, 0.45, fromPlayer ? this.prevPlayerPos : undefined);
    if (fromPlayer) {
      this.triggerHitMarker(headshot ? 'headshot' : 'hit');
    }
    return { hit: true, killed: false, headshot, enemyName: s.name, remainingHealth: s.health };
  }

  /** Applies splash damage from RPG, C4, Frag, Artillery, or Collapse to AI soldiers. */
  public applyBlastDamage(
    origin: THREE.Vector3,
    radius: number,
    maxDamage: number,
    weaponName: string,
    fromPlayer = true,
  ): number {
    this.tacticalAi.notifyExplosion(origin, radius, fromPlayer ? 'friendly' : 'enemy');
    let kills = 0;
    const r2 = radius * radius;
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (!s.alive) continue;
      if (fromPlayer && s.team === 'friendly') continue;

      const d2 = s.pos.distanceToSquared(origin);
      if (d2 > r2) continue;
      const dist = Math.sqrt(d2);
      const falloff = 1 - dist / radius;
      const dmg = maxDamage * (0.35 + 0.65 * falloff);
      s.health -= dmg;
      if (s.health <= 0) {
        this.killSoldier(
          s,
          fromPlayer ? 'YOU' : 'COLLAPSE',
          fromPlayer ? 'friendly' : 'enemy',
          weaponName,
          false,
          fromPlayer && s.team === 'enemy',
        );
        kills++;
      } else if (fromPlayer && s.team === 'enemy') {
        this.triggerHitMarker('armor');
      }
    }
    if (kills > 0 && fromPlayer) {
      this.triggerHitMarker('kill');
    }
    return kills;
  }

  /** Hook called when BuildingDestructionSystem damages/breaches a panel. */
  public onBuildingDamaged(ev: DamageEvent): void {
    if (!ev.destroyed) return;
    // Blown-out wall/cover immediately invalidates nearby AI cover spots
    this.tacticalAi.notifyExplosion(ev.point, 7.5, 'friendly');
    if (ev.source === 'rpg' || ev.source === 'c4' || ev.source === 'frag') {
      const pts = ev.isLoadBearing ? 150 : 100;
      const label = ev.isLoadBearing ? 'STRUCTURAL BREACH' : 'WALL BREACH';
      this.awardPlayerPoints(pts, label, 'destruction');
      this.triggerHitMarker('armor');
    }
  }

  /** Hook called when BuildingDestructionSystem initiates or completes a collapse. */
  public onBuildingCollapsed(ev: CollapseEvent): void {
    const radius = ev.bounds.getSize(this.tmpV1).length() * 0.55;
    if (ev.phase === 'groan') {
      this.destructionWarning = `STRUCTURAL COLLAPSE IMMINENT — ${ev.buildingName.toUpperCase()}`;
      this.destructionWarningTimer = 4.2;
      this.callbacks.onCallout?.(this.destructionWarning);
      this.tacticalAi.notifyExplosion(ev.center, Math.max(10, radius), 'friendly');
    } else if (ev.phase === 'falling') {
      this.destructionWarning = `${ev.buildingName.toUpperCase()} COLLAPSING!`;
      this.destructionWarningTimer = 3.2;
      this.awardPlayerPoints(500, 'BUILDING COLLAPSE', 'destruction');
      // Crush soldiers caught inside the collapsing building footprint
      this.applyBlastDamage(ev.center, Math.max(8, radius), 220, 'COLLAPSE', true);
    }
  }

  // --------------------------------------------------------------------------
  // Main Frame Update
  // --------------------------------------------------------------------------

  public update(
    rawDt: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    playerAlive: boolean,
  ): void {
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    this.elapsed += dt;
    this.frameCounter++;

    if (this.rpgCooldown > 0) this.rpgCooldown = Math.max(0, this.rpgCooldown - dt);
    if (this.gadgetCooldown > 0) this.gadgetCooldown = Math.max(0, this.gadgetCooldown - dt);
    if (this.uavActiveTimer > 0) this.uavActiveTimer = Math.max(0, this.uavActiveTimer - dt);
    if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);
    if (this.destructionWarningTimer > 0) {
      this.destructionWarningTimer -= dt;
      if (this.destructionWarningTimer <= 0) this.destructionWarning = null;
    }

    // Track player velocity for TacticalSquadAI leading & threat awareness
    if (this.hasPrevPlayerPos) {
      this.playerVel.subVectors(playerPos, this.prevPlayerPos).divideScalar(dt);
    } else {
      this.playerVel.set(0, 0, 0);
      this.hasPrevPlayerPos = true;
    }
    this.prevPlayerPos.copy(playerPos);

    // Prune expired feed entries & popups
    while (this.killFeed.length > 0 && this.elapsed - this.killFeed[0].timestamp > KILLFEED_LIFETIME) {
      this.killFeed.shift();
    }
    while (this.scorePopups.length > 0 && this.elapsed - this.scorePopups[0].timestamp > SCORE_POPUP_LIFETIME) {
      this.scorePopups.shift();
    }

    // Update projectiles, AI grenades, smoke clouds & call-ins
    this.updateRockets(dt);
    this.updateArtilleryShells(dt);
    this.updateTracers(dt);
    this.updateAiGrenades(dt, playerPos);
    this.updateSmokeClouds(dt);
    if (this.fragFlashTimer > 0 && this.fragFlashLight) {
      this.fragFlashTimer = Math.max(0, this.fragFlashTimer - dt);
      this.fragFlashLight.intensity = (this.fragFlashTimer / 0.16) * 18;
      if (this.fragFlashTimer <= 0) this.fragFlashLight.visible = false;
    }

    if (this.matchResult !== 'playing') {
      return;
    }

    // Match clock
    this.matchTimeRemaining = Math.max(0, this.matchTimeRemaining - dt);
    if (this.matchTimeRemaining <= 0) {
      this.finishMatch(this.friendlyTickets >= this.enemyTickets ? 'victory' : 'defeat');
      return;
    }

    // Passive Recon auto-spotter along player forward cone
    if (this.soldierClass === 'recon' && this.frameCounter % 6 === 0) {
      this.runReconAutoSpot(playerPos, playerYaw);
    }

    // Update capture sectors & ticket bleed
    this.updateSectors(dt, playerPos, playerAlive);

    // Update AI soldiers via TacticalSquadAI + smooth per-frame locomotion & stances
    this.updateSoldiers(dt, playerPos, playerYaw, playerAlive);

    // Check ticket victory/defeat
    if (this.enemyTickets <= 0) {
      this.finishMatch('victory');
    } else if (this.friendlyTickets <= 0) {
      this.finishMatch('defeat');
    }
  }

  // --------------------------------------------------------------------------
  // HUD State Snapshot
  // --------------------------------------------------------------------------

  public getHudState(
    playerPos: THREE.Vector3,
    playerYaw: number,
    playerHealth: number,
    ordnance?: { c4Count?: number; fragCount?: number },
  ): BattlefieldHUDState {
    // Active sector player is standing inside
    let activeSectorId: string | null = null;
    for (let i = 0; i < this.level.captureSectors.length; i++) {
      const s = this.level.captureSectors[i];
      const dx = playerPos.x - s.position.x;
      const dz = playerPos.z - s.position.z;
      if (dx * dx + dz * dz <= s.radius * s.radius) {
        activeSectorId = s.id;
        break;
      }
    }

    // Squad ALPHA (player + first 3 friendly AI)
    const spec = SOLDIER_CLASS_SPECS[this.soldierClass];
    const squad: SquadMemberState[] = [
      {
        id: 'player',
        name: 'YOU (ALPHA-1)',
        soldierClass: this.soldierClass,
        alive: playerHealth > 0,
        health: Math.max(0, Math.round(playerHealth)),
        maxHealth: spec.maxHealth,
        position: playerPos.clone(),
        isPlayer: true,
      },
    ];
    for (let i = 0; i < this.soldiers.length && squad.length < 4; i++) {
      const s = this.soldiers[i];
      if (s.team === 'friendly' && s.squadIndex === 0) {
        squad.push({
          id: s.id,
          name: s.name,
          soldierClass: s.soldierClass,
          alive: s.alive,
          health: Math.max(0, Math.round(s.health)),
          maxHealth: s.maxHealth,
          position: s.pos.clone(),
          isPlayer: false,
          respawnTimer: s.alive ? undefined : Math.ceil(s.respawnTimer),
        });
      }
    }

    // Minimap enemies & buildings
    const minimapEnemies: Array<{ x: number; z: number; spotted: boolean }> = [];
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (s.team === 'enemy' && s.alive) {
        const spotted = s.spottedTimer > 0 || this.uavActiveTimer > 0 || s.muzzleTimer > 0;
        if (spotted) {
          minimapEnemies.push({ x: s.pos.x, z: s.pos.z, spotted: true });
        }
      }
    }

    let buildingsIntact = 0;
    const minimapBuildings: MinimapBuildingInfo[] = [];
    for (let i = 0; i < this.level.buildings.length; i++) {
      const b: DestructibleBuildingRef = this.level.buildings[i];
      if (!b.collapsed) buildingsIntact++;
      minimapBuildings.push({
        id: b.id,
        minX: b.bounds.min.x,
        maxX: b.bounds.max.x,
        minZ: b.bounds.min.z,
        maxZ: b.bounds.max.z,
        integrity: b.integrity,
        collapsed: b.collapsed,
      });
    }

    // Compass heading: 0 = North (-Z), 90 = East (+X), 180 = South (+Z), 270 = West (-X)
    const headingDeg = (((-THREE.MathUtils.radToDeg(playerYaw)) % 360) + 360) % 360;

    return {
      active: true,
      scale: this.scale,
      gameMode: this.gameMode,
      soldierClass: this.soldierClass,
      friendlyTickets: Math.ceil(this.friendlyTickets),
      enemyTickets: Math.ceil(this.enemyTickets),
      maxTickets: this.maxTickets,
      matchTimeRemaining: this.matchTimeRemaining,
      matchResult: this.matchResult,
      sectors: this.level.captureSectors,
      activeSectorId,
      squad,
      killFeed: [...this.killFeed],
      scorePopups: [...this.scorePopups],
      playerScore: this.playerScore,
      playerKills: this.playerKills,
      playerDeaths: this.playerDeaths,
      playerHealth,
      playerPosition: playerPos.clone(),
      playerYaw,
      compassHeadingDeg: headingDeg,
      hitMarker: {
        active: this.hitMarkerTimer > 0,
        kind: this.hitMarkerKind,
        intensity: this.hitMarkerTimer > 0 ? THREE.MathUtils.clamp(this.hitMarkerTimer / this.hitMarkerDuration, 0, 1) : 0,
      },
      rpgAmmo: this.rpgAmmo,
      maxRpgAmmo: this.maxRpgAmmo,
      c4Count: ordnance?.c4Count ?? spec.c4Count,
      fragCount: ordnance?.fragCount ?? spec.fragCount,
      buildingsIntact,
      buildingsTotal: this.level.buildings.length,
      destructionWarning: this.destructionWarning,
      minimapEnemies,
      minimapBuildings,
      mapBounds: this.level.mapBounds,
    };
  }

  public dispose(): void {
    this.tacticalAi.dispose();
    this.clearAiOrdnance();
    this.scene.remove(this.root);
    if (this.smokeTexture) {
      this.smokeTexture.dispose();
      this.smokeTexture = null;
    }
    for (let i = 0; i < this.geometries.length; i++) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i++) {
      this.materials[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.soldiers.length = 0;
    this.soldierById.clear();
    this.unitInputs.length = 0;
    this.aiGrenades.length = 0;
    this.smokeClouds.length = 0;
    this.enemyHitboxList.length = 0;
    this.sectorVisuals.length = 0;
    this.latestSquadOrders = {};
  }

  // --------------------------------------------------------------------------
  // Internal Builders (Sectors, Soldiers, Projectiles)
  // --------------------------------------------------------------------------

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private resetMatchCounters(): void {
    const cfg = BATTLEFIELD_SCALE_CONFIGS[this.scale];
    this.maxTickets = cfg.startTickets;
    this.friendlyTickets = cfg.startTickets;
    this.enemyTickets = cfg.startTickets;
    this.matchTimeRemaining = cfg.matchDurationSec;
    this.matchResult = 'playing';
    this.ticketBleedAccumF = 0;
    this.ticketBleedAccumE = 0;
    this.playerScore = 0;
    this.squadPoints = 0;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.uavActiveTimer = 0;
    this.gadgetCooldown = 0;
    this.killFeed.length = 0;
    this.scorePopups.length = 0;
    this.destructionWarning = null;
    this.destructionWarningTimer = 0;
  }

  private applyClassLoadout(soldierClass: SoldierClass): void {
    const spec = SOLDIER_CLASS_SPECS[soldierClass];
    this.maxRpgAmmo = spec.rpgCount;
    this.rpgAmmo = spec.rpgCount;
    this.gadgetCooldown = 0;
  }

  private buildSectorVisuals(): void {
    const poleGeo = this.trackGeo(new THREE.CylinderGeometry(0.06, 0.08, 7.6, 8));
    const poleMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x8b95a1, roughness: 0.4, metalness: 0.78,
    }));
    const flagGeo = this.trackGeo(new THREE.BoxGeometry(1.75, 0.95, 0.06));
    const beaconGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.45, 22, 10, 1, true));

    for (let i = 0; i < this.level.captureSectors.length; i++) {
      const sector = this.level.captureSectors[i];
      const group = new THREE.Group();
      group.position.copy(sector.position);

      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 3.8;
      group.add(pole);

      const flagMat = this.trackMat(new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        emissive: 0x334155,
        emissiveIntensity: 0.35,
        roughness: 0.65,
      }));
      const flagMesh = new THREE.Mesh(flagGeo, flagMat);
      flagMesh.position.set(0.92, 4.0, 0);
      group.add(flagMesh);

      const beaconMat = this.trackMat(new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const beaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
      beaconMesh.position.y = 11.0;
      group.add(beaconMesh);

      const ringGeo = this.trackGeo(new THREE.RingGeometry(Math.max(1.5, sector.radius - 0.35), sector.radius, 32));
      const ringMat = this.trackMat(new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
        depthWrite: false,
      }));
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.x = -Math.PI * 0.5;
      ringMesh.position.y = 0.08;
      group.add(ringMesh);

      this.root.add(group);
      this.sectorVisuals.push({
        sector,
        root: group,
        flagMesh,
        flagMat,
        beaconMesh,
        beaconMat,
        ringMesh,
        ringMat,
      });
    }
  }

  private spawnAllSoldiers(): void {
    // Scale-aware squad counts: Small 6v6, Medium 10v10, Large 16v16
    const teamSize = this.scale === 'small' ? 6 : this.scale === 'medium' ? 10 : 16;
    const friendlyAiCount = teamSize - 1; // +1 for player
    const enemyAiCount = teamSize;

    // ------------------------------------------------------------------------
    // Shared Sculpted Tactical Gear, Weapon & 1:1 Hitbox Geometries (60 FPS)
    // ------------------------------------------------------------------------

    // Contoured SAPI ballistic plate (rounded bevelled armor silhouette)
    const plateShape = new THREE.Shape();
    plateShape.moveTo(-0.115, -0.15);
    plateShape.lineTo(0.115, -0.15);
    plateShape.lineTo(0.125, 0.06);
    plateShape.lineTo(0.075, 0.155);
    plateShape.lineTo(-0.075, 0.155);
    plateShape.lineTo(-0.125, 0.06);
    plateShape.closePath();
    const plateGeo = this.trackGeo(new THREE.ExtrudeGeometry(plateShape, {
      depth: 0.036,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.010,
      bevelSegments: 2,
    }));
    plateGeo.center();

    // Cummerbund wrap around lower ribcage
    const cummerbundGeo = this.trackGeo(new THREE.CylinderGeometry(0.172, 0.166, 0.13, 16, 1, true));
    cummerbundGeo.scale(1.16, 1.0, 0.86);

    // Shoulder harness strap
    const strapGeo = this.trackGeo(new THREE.CapsuleGeometry(0.022, 0.13, 4, 8));
    strapGeo.scale(1.4, 1.0, 0.55);

    // Magazine pouch & utility pouch (rounded tactical Cordura pouches)
    const magPouchGeo = this.trackGeo(new THREE.CapsuleGeometry(0.026, 0.095, 4, 8));
    magPouchGeo.scale(1.15, 1.0, 0.72);
    const utilPouchGeo = this.trackGeo(new THREE.CapsuleGeometry(0.038, 0.085, 4, 8));
    utilPouchGeo.scale(1.1, 1.0, 0.78);
    const backPackGeo = this.trackGeo(new THREE.CapsuleGeometry(0.105, 0.22, 5, 10));
    backPackGeo.scale(1.12, 1.0, 0.62);

    // Subdued IR/IFF chest velcro patch (small, realistic, non-glowing)
    const patchGeo = this.trackGeo(new THREE.PlaneGeometry(0.075, 0.042));

    // US Ops-Core FAST high-cut ballistic helmet dome
    const usHelmetGeo = this.trackGeo(new THREE.SphereGeometry(0.108, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56));
    usHelmetGeo.scale(0.96, 1.04, 1.15);

    // OPFOR 6B47 fuller-cut ballistic helmet dome (distinct silhouette)
    const opforHelmetGeo = this.trackGeo(new THREE.SphereGeometry(0.112, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.65));
    opforHelmetGeo.scale(0.98, 1.02, 1.16);

    // Helmet accessories: Peltor ear-pro cups, NVG mount, ballistic goggles, OPFOR balaclava
    const earProGeo = this.trackGeo(new THREE.SphereGeometry(0.034, 10, 8));
    earProGeo.scale(0.55, 1.15, 1.05);
    const nvgMountGeo = this.trackGeo(new THREE.CylinderGeometry(0.016, 0.020, 0.034, 8));
    nvgMountGeo.rotateX(Math.PI * 0.5);
    const nvgTubeGeo = this.trackGeo(new THREE.CylinderGeometry(0.011, 0.013, 0.062, 8));
    nvgTubeGeo.rotateX(Math.PI * 0.35);
    const goggleGeo = this.trackGeo(new THREE.CylinderGeometry(0.082, 0.082, 0.038, 14, 1, true, -Math.PI * 0.34, Math.PI * 0.68));
    goggleGeo.scale(0.96, 1.0, 1.16);
    const balaclavaGeo = this.trackGeo(new THREE.CylinderGeometry(0.075, 0.068, 0.115, 14));
    balaclavaGeo.scale(0.96, 1.0, 1.14);

    // Tactical knee pad shell
    const kneePadGeo = this.trackGeo(new THREE.SphereGeometry(0.056, 10, 8, 0, Math.PI, 0, Math.PI));
    kneePadGeo.scale(0.95, 1.18, 0.55);

    // Shared Rifle Geometries (M4A1 for US, AK-12 for OPFOR)
    const receiverGeo = this.trackGeo(new THREE.CapsuleGeometry(0.024, 0.20, 4, 8));
    receiverGeo.rotateX(Math.PI * 0.5);
    receiverGeo.scale(0.85, 1.35, 1.0);
    const handguardGeo = this.trackGeo(new THREE.CylinderGeometry(0.020, 0.021, 0.24, 8));
    handguardGeo.rotateX(Math.PI * 0.5);
    const barrelGeo = this.trackGeo(new THREE.CylinderGeometry(0.0085, 0.0095, 0.24, 8));
    barrelGeo.rotateX(Math.PI * 0.5);
    const stockGeo = this.trackGeo(new THREE.CapsuleGeometry(0.022, 0.16, 4, 8));
    stockGeo.rotateX(Math.PI * 0.5);
    stockGeo.scale(0.78, 1.55, 1.0);
    const pistolGripGeo = this.trackGeo(new THREE.CylinderGeometry(0.013, 0.016, 0.10, 8));
    const foregripGeo = this.trackGeo(new THREE.CylinderGeometry(0.011, 0.012, 0.085, 8));
    const magM4Geo = this.trackGeo(new THREE.CapsuleGeometry(0.014, 0.125, 4, 6));
    magM4Geo.scale(0.75, 1.0, 1.35);
    const magAkGeo = this.trackGeo(new THREE.CapsuleGeometry(0.015, 0.165, 4, 6));
    magAkGeo.scale(0.75, 1.0, 1.45);
    const opticGeo = this.trackGeo(new THREE.CylinderGeometry(0.016, 0.016, 0.068, 8));
    opticGeo.rotateX(Math.PI * 0.5);

    // Crossed-plane volumetric muzzle flash
    const flashPlaneGeo = this.trackGeo(new THREE.PlaneGeometry(0.24, 0.24));

    // Subtle 3D IFF / Spotter diamond (crisp, small, unobtrusive)
    const markerGeo = this.trackGeo(new THREE.OctahedronGeometry(0.085, 0));

    // 1:1 Anatomical Hitbox Capsule Geometries (matched to AnatomicalHumanoid dimensions)
    const hbHeadGeo = this.trackGeo(new THREE.CapsuleGeometry(0.112, 0.10, 4, 8));
    const hbTorsoGeo = this.trackGeo(new THREE.CapsuleGeometry(0.185, 0.24, 4, 8));
    const hbPelvisGeo = this.trackGeo(new THREE.CapsuleGeometry(0.155, 0.08, 4, 8));
    const hbThighGeo = this.trackGeo(new THREE.CapsuleGeometry(0.092, 0.26, 4, 8));
    const hbShinGeo = this.trackGeo(new THREE.CapsuleGeometry(0.068, 0.28, 4, 8));
    const hbUpperArmGeo = this.trackGeo(new THREE.CapsuleGeometry(0.064, 0.18, 4, 8));
    const hbForearmGeo = this.trackGeo(new THREE.CapsuleGeometry(0.052, 0.18, 4, 8));

    const classes: SoldierClass[] = ['assault', 'engineer', 'support', 'recon'];
    const roles: AiRole[] = ['attack', 'attack', 'defend', 'flank'];

    const createSoldier = (team: 'friendly' | 'enemy', idx: number): AiSoldier => {
      const id = `bf6_${team}_${idx}`;
      const namePool = team === 'friendly' ? US_NAMES : OPFOR_NAMES;
      const squadIndex = Math.floor(idx / 4);
      const squadLabel = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA'][squadIndex % 4];
      const name = `${namePool[idx % namePool.length]} (${squadLabel}-${(idx % 4) + 1})`;
      const soldierClass = classes[idx % classes.length];
      const role = roles[idx % roles.length];

      const isUs = team === 'friendly';
      const shirtMat = isUs ? this.matUsShirt : this.matOpforShirt;
      const pantsMat = isUs ? this.matUsPants : this.matOpforPants;
      const gearMat = isUs ? this.matUsPlateCarrier : this.matOpforPlateCarrier;
      const helmetMat = isUs ? this.matUsHelmet : this.matOpforHelmet;
      const bootMat = isUs ? this.matUsBoot : this.matOpforBoot;
      const gloveMat = isUs ? this.matUsGlove : this.matOpforGlove;
      const skinMat = this.matSkins[idx % this.matSkins.length];

      // 1. Build true AnatomicalHumanoid (1.78m scale, zero BoxGeometry)
      const ped = buildAnatomicalPedestrian({
        hasCoat: false,
        heightScale: SOLDIER_HEIGHT_SCALE,
      });
      const root = ped.root;
      root.name = id;

      // Extract deterministic anatomical bone hierarchy from AnatomicalHumanoid
      const pelvis = root.children[0] as THREE.Group;
      const pelvisMesh = pelvis.children[0] as THREE.Mesh;
      const beltMesh = pelvis.children[1] as THREE.Mesh;
      const chest = pelvis.children[2] as THREE.Group;
      const shirtTorso = chest.children[0] as THREE.Mesh;
      const collarMesh = chest.children[1] as THREE.Mesh;
      const neck = chest.children[2] as THREE.Group;
      const neckMesh = neck.children[0] as THREE.Mesh;
      const head = neck.children[1] as THREE.Group;

      const shoulderL = chest.children[3] as THREE.Group;
      const elbowL = shoulderL.children[2] as THREE.Group;
      const handL = elbowL.children[2] as THREE.Group;

      const shoulderR = chest.children[4] as THREE.Group;
      const elbowR = shoulderR.children[2] as THREE.Group;
      const handR = elbowR.children[2] as THREE.Group;

      const hipL = pelvis.children[3] as THREE.Group;
      const kneeL = hipL.children[1] as THREE.Group;
      const ankleL = kneeL.children[2] as THREE.Group;

      const hipR = pelvis.children[4] as THREE.Group;
      const kneeR = hipR.children[1] as THREE.Group;
      const ankleR = kneeR.children[2] as THREE.Group;

      // 2. Swap per-instance materials onto shared CharacterShaders PBR materials
      //    and immediately dispose unused per-instance materials (60 FPS memory budget)
      pelvisMesh.material = pantsMat;
      beltMesh.material = this.matBeltLeather;
      shirtTorso.material = shirtMat;
      collarMesh.material = shirtMat;
      neckMesh.material = isUs ? skinMat : this.matOpforMask;

      // Head facial meshes (0: head, 1: hair, 2: nose, 3..10: ear, sclera, iris, brow x2)
      (head.children[0] as THREE.Mesh).material = skinMat;
      (head.children[1] as THREE.Mesh).material = this.matHair;
      (head.children[2] as THREE.Mesh).material = skinMat;
      for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
        const base = 3 + sideIdx * 4;
        (head.children[base] as THREE.Mesh).material = skinMat; // ear
        (head.children[base + 1] as THREE.Mesh).material = this.matSclera;
        (head.children[base + 2] as THREE.Mesh).material = this.matIris;
        (head.children[base + 3] as THREE.Mesh).material = this.matHair; // brow
      }

      // Arms (combat shirt sleeves + tactical gloves on hands)
      for (const arm of [
        { sh: shoulderL, el: elbowL, hd: handL },
        { sh: shoulderR, el: elbowR, hd: handR },
      ]) {
        (arm.sh.children[0] as THREE.Mesh).material = shirtMat; // deltoid
        (arm.sh.children[1] as THREE.Mesh).material = shirtMat; // upperArm
        (arm.el.children[0] as THREE.Mesh).material = shirtMat; // elbowCap
        (arm.el.children[1] as THREE.Mesh).material = shirtMat; // forearm
        for (let h = 0; h < arm.hd.children.length; h++) {
          (arm.hd.children[h] as THREE.Mesh).material = gloveMat; // gloved palm/fingers/thumb
        }
      }

      // Legs (combat trousers + tactical boots)
      for (const leg of [
        { hp: hipL, kn: kneeL, an: ankleL },
        { hp: hipR, kn: kneeR, an: ankleR },
      ]) {
        (leg.hp.children[0] as THREE.Mesh).material = pantsMat; // thigh
        (leg.kn.children[0] as THREE.Mesh).material = pantsMat; // kneeCap
        (leg.kn.children[1] as THREE.Mesh).material = pantsMat; // shin
        (leg.an.children[0] as THREE.Mesh).material = bootMat; // boot upper
        (leg.an.children[1] as THREE.Mesh).material = this.matBootSole; // boot sole
      }

      // Free unused per-instance materials created by buildAnatomicalPedestrian
      ped.dispose();

      // 3. Attach Realistic Tactical Military Gear (US vs OPFOR distinct silhouettes)
      const makeGear = (geo: THREE.BufferGeometry, mat: THREE.Material, castShadow = false): THREE.Mesh => {
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = castShadow;
        m.receiveShadow = true;
        return m;
      };

      // Plate Carrier (front & back contoured SAPI plates + cummerbund + shoulder straps)
      const frontPlate = makeGear(plateGeo, gearMat, true);
      frontPlate.position.set(0, 0.255, 0.132);
      frontPlate.rotation.x = -0.05;
      chest.add(frontPlate);

      const backPlate = makeGear(plateGeo, gearMat, true);
      backPlate.position.set(0, 0.265, -0.128);
      backPlate.rotation.x = 0.04;
      chest.add(backPlate);

      const cummerbund = makeGear(cummerbundGeo, gearMat);
      cummerbund.position.set(0, 0.165, 0.004);
      chest.add(cummerbund);

      for (const sx of [-0.105, 0.105]) {
        const strap = makeGear(strapGeo, gearMat);
        strap.position.set(sx, 0.405, 0.012);
        strap.rotation.x = 0.18;
        chest.add(strap);
      }

      // 3 Front Magazine Pouches across lower chest
      for (const mx of [-0.078, 0, 0.078]) {
        const pouch = makeGear(magPouchGeo, gearMat);
        pouch.position.set(mx, 0.165, 0.162);
        chest.add(pouch);
      }

      // Side IFAK / Radio Utility Pouch
      const sidePouch = makeGear(utilPouchGeo, gearMat);
      sidePouch.position.set(isUs ? 0.165 : -0.165, 0.16, 0.045);
      sidePouch.rotation.y = isUs ? 0.6 : -0.6;
      chest.add(sidePouch);

      // Tactical Assault Pack on back for Engineer & Support classes
      if (soldierClass === 'engineer' || soldierClass === 'support') {
        const pack = makeGear(backPackGeo, gearMat, true);
        pack.position.set(0, 0.26, -0.195);
        chest.add(pack);
      }

      // Subtle subdued chest velcro flag/unit patch (US only, matte non-emissive)
      if (isUs) {
        const patch = makeGear(patchGeo, this.matUsPatch);
        patch.position.set(0, 0.345, 0.162);
        chest.add(patch);
      }

      // Tactical Headgear
      const helmet = makeGear(isUs ? usHelmetGeo : opforHelmetGeo, helmetMat, true);
      helmet.position.set(0, isUs ? 0.132 : 0.126, -0.004);
      head.add(helmet);

      // Ballistic eye-pro goggles
      const goggles = makeGear(goggleGeo, this.matGoggleLens);
      goggles.position.set(0, 0.104, 0.008);
      head.add(goggles);

      if (isUs) {
        // US FAST Helmet: Peltor ComTac ear-pro cups + front NVG shroud
        for (const ex of [-0.092, 0.092]) {
          const earCup = makeGear(earProGeo, this.matGunPoly);
          earCup.position.set(ex, 0.095, -0.006);
          head.add(earCup);
        }
        const shroud = makeGear(nvgMountGeo, this.matGunPoly);
        shroud.position.set(0, 0.158, 0.116);
        head.add(shroud);

        // Stowed dual-tube NVG on squad leaders / recon
        if (soldierClass === 'recon' || idx % 3 === 0) {
          for (const nx of [-0.022, 0.022]) {
            const tube = makeGear(nvgTubeGeo, this.matGunMetal);
            tube.position.set(nx, 0.186, 0.128);
            head.add(tube);
          }
        }
      } else {
        // OPFOR: Dark tactical lower-face balaclava/shemagh wrap for unmistakable silhouette
        const mask = makeGear(balaclavaGeo, this.matOpforMask);
        mask.position.set(0, 0.048, 0.006);
        head.add(mask);
      }

      // Tactical Knee Pads
      for (const kn of [kneeL, kneeR]) {
        const pad = makeGear(kneePadGeo, gearMat);
        pad.position.set(0, 0.0, 0.045);
        kn.add(pad);
      }

      // 4. Realistic Rifle (US M4A1 vs OPFOR AK-12) in Two-Handed Shouldered Pose
      const weaponPivot = new THREE.Group();
      weaponPivot.position.set(-0.115, 0.34, 0.145);
      chest.add(weaponPivot);

      const receiver = makeGear(receiverGeo, this.matGunMetal, true);
      receiver.position.set(0, 0.0, 0.21);
      weaponPivot.add(receiver);

      const handguard = makeGear(handguardGeo, this.matGunPoly, true);
      handguard.position.set(0, 0.005, 0.42);
      weaponPivot.add(handguard);

      const barrel = makeGear(barrelGeo, this.matGunMetal);
      barrel.position.set(0, 0.008, 0.62);
      weaponPivot.add(barrel);

      const stock = makeGear(stockGeo, this.matGunPoly);
      stock.position.set(0, -0.008, 0.02);
      weaponPivot.add(stock);

      const pGrip = makeGear(pistolGripGeo, this.matGunPoly);
      pGrip.position.set(0, -0.068, 0.14);
      pGrip.rotation.x = -0.32;
      weaponPivot.add(pGrip);

      const mag = makeGear(isUs ? magM4Geo : magAkGeo, this.matGunPoly);
      mag.position.set(0, isUs ? -0.088 : -0.105, isUs ? 0.27 : 0.295);
      mag.rotation.x = isUs ? 0.14 : 0.28;
      weaponPivot.add(mag);

      const optic = makeGear(opticGeo, this.matGunOptic);
      optic.position.set(0, 0.048, isUs ? 0.22 : 0.20);
      weaponPivot.add(optic);

      if (isUs) {
        const fGrip = makeGear(foregripGeo, this.matGunPoly);
        fGrip.position.set(0, -0.042, 0.42);
        weaponPivot.add(fGrip);
      }

      const muzzleAnchor = new THREE.Object3D();
      muzzleAnchor.position.set(0, 0.008, 0.745);
      weaponPivot.add(muzzleAnchor);

      // Crossed-plane volumetric muzzle flash at rifle barrel tip
      const muzzleFlash = new THREE.Group();
      muzzleFlash.position.copy(muzzleAnchor.position);
      const fp1 = new THREE.Mesh(flashPlaneGeo, this.matFlash);
      const fp2 = new THREE.Mesh(flashPlaneGeo, this.matFlash);
      fp2.rotation.y = Math.PI * 0.5;
      const fp3 = new THREE.Mesh(flashPlaneGeo, this.matFlash);
      fp3.rotation.x = Math.PI * 0.5;
      muzzleFlash.add(fp1, fp2, fp3);
      muzzleFlash.visible = false;
      weaponPivot.add(muzzleFlash);

      // Subtle floating 3D IFF / Spotter diamond (friendly HUD tag + spotted hostiles)
      const markerMat = this.trackMat(new THREE.MeshBasicMaterial({
        color: isUs ? 0x38bdf8 : 0xef4444,
        transparent: true,
        opacity: isUs ? 0.72 : 0,
        depthTest: false,
      }));
      const markerMesh = new THREE.Mesh(markerGeo, markerMat);
      markerMesh.position.y = 2.04;
      markerMesh.visible = isUs;
      root.add(markerMesh);

      // 5. 1:1 Anatomical Hitboxes parented directly to the exact bones (enemy team)
      const hitboxes: THREE.Mesh[] = [];
      if (!isUs) {
        const addHitbox = (
          parent: THREE.Object3D,
          geo: THREE.BufferGeometry,
          zone: HitZone,
          x: number,
          y: number,
          z: number,
        ): void => {
          const hb = new THREE.Mesh(geo, this.matHitboxInvisible);
          hb.position.set(x, y, z);
          hb.userData = { enemyId: id, hitZone: zone, team: 'enemy' };
          parent.add(hb);
          hitboxes.push(hb);
        };

        // Head (matches 0.23m sculpted cranium + helmet)
        addHitbox(head, hbHeadGeo, 'head', 0, 0.105, 0.0);
        // Torso & Pelvis (matches 0.49m ribcage/plate carrier + 0.21m pelvis)
        addHitbox(chest, hbTorsoGeo, 'torso', 0, 0.24, 0.01);
        addHitbox(pelvis, hbPelvisGeo, 'torso', 0, 0.015, 0.0);
        // Legs (exact thigh 0.42m & shin 0.405m)
        addHitbox(hipL, hbThighGeo, 'limb', 0, -0.21, 0);
        addHitbox(hipR, hbThighGeo, 'limb', 0, -0.21, 0);
        addHitbox(kneeL, hbShinGeo, 'limb', 0, -0.20, 0);
        addHitbox(kneeR, hbShinGeo, 'limb', 0, -0.20, 0);
        // Arms (exact upper arm 0.285m & forearm 0.272m)
        addHitbox(shoulderL, hbUpperArmGeo, 'limb', 0, -0.145, 0);
        addHitbox(shoulderR, hbUpperArmGeo, 'limb', 0, -0.145, 0);
        addHitbox(elbowL, hbForearmGeo, 'limb', 0, -0.135, 0);
        addHitbox(elbowR, hbForearmGeo, 'limb', 0, -0.135, 0);

        this.enemyHitboxList.push(...hitboxes);
      }

      this.root.add(root);

      const rig: AnatomicalJoints = {
        pelvis,
        chest,
        neck,
        head,
        shoulderL,
        elbowL,
        shoulderR,
        elbowR,
        hipL,
        kneeL,
        ankleL,
        hipR,
        kneeR,
        ankleR,
      };

      const soldier: AiSoldier = {
        id,
        name,
        team,
        squadIndex,
        soldierClass,
        role,
        root,
        rig,
        weaponPivot,
        muzzleAnchor,
        muzzleFlash,
        gripRLocal: new THREE.Vector3(-0.005, -0.072, 0.135),
        gripLLocal: new THREE.Vector3(0.012, isUs ? -0.055 : -0.032, 0.42),
        markerMesh,
        markerMat,
        hitboxes,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        yaw: 0,
        alive: true,
        health: 100,
        maxHealth: 100,
        respawnTimer: 0,
        deathTimer: 0,
        deathVelY: 0,
        deathFloorY: 0,
        deathFallDir: -1,
        deathFallRoll: 0,
        deathToppleAngle: 0,
        deathToppleVel: 0,
        deathSettled: false,
        targetSectorId: null,
        waypoint: new THREE.Vector3(),
        hasWaypoint: false,
        walkPhase: Math.random() * Math.PI * 2,
        breathPhase: Math.random() * Math.PI * 2,
        smoothedSpeed: 0,
        crouchBlend: 0,
        crouchTarget: 0,
        peekBlend: 0,
        peekOffsetVec: new THREE.Vector3(),
        reloadBlend: 0,
        inCover: false,
        isReloading: false,
        suppressionLevel: 0,
        aimBlend: 0,
        aimPitch: 0,
        recoilKick: 0,
        flinchTimer: 0,
        flinchPitch: 0,
        flinchRoll: 0,
        fireCooldown: 0.4 + Math.random() * 0.8,
        muzzleTimer: 0,
        spottedTimer: 0,
        aiTickOffset: idx % 10,
        stuckTimer: 0,
        lastPos: new THREE.Vector3(),
        targetEntityId: null,
      };

      this.respawnSoldier(soldier, false);
      return soldier;
    };

    for (let i = 0; i < friendlyAiCount; i++) {
      const s = createSoldier('friendly', i);
      this.soldiers.push(s);
      this.soldierById.set(s.id, s);
    }
    for (let i = 0; i < enemyAiCount; i++) {
      const s = createSoldier('enemy', i);
      this.soldiers.push(s);
      this.soldierById.set(s.id, s);
    }

    // Pre-allocate TacticalUnitInput slots (index 0 = player, 1..N = AI soldiers)
    this.unitInputs.length = 0;
    this.unitInputs.push({
      id: 'player',
      name: 'YOU (ALPHA-1)',
      team: 'friendly',
      squadIndex: 0,
      soldierClass: this.soldierClass,
      alive: true,
      health: 100,
      maxHealth: 100,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      yaw: 0,
      isPlayer: true,
    });
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      this.unitInputs.push({
        id: s.id,
        name: s.name,
        team: s.team,
        squadIndex: s.squadIndex,
        soldierClass: s.soldierClass,
        alive: s.alive,
        health: s.health,
        maxHealth: s.maxHealth,
        position: s.pos,
        velocity: s.vel,
        yaw: s.yaw,
        isPlayer: false,
      });
    }
  }

  private initRocketPool(): void {
    const bodyGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.045, 0.72, 8));
    bodyGeo.rotateX(Math.PI * 0.5);
    const tipGeo = this.trackGeo(new THREE.ConeGeometry(0.068, 0.24, 8));
    tipGeo.rotateX(Math.PI * 0.5);
    const bodyMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x45503b, roughness: 0.55, metalness: 0.35,
    }));
    const glowMat = this.trackMat(new THREE.MeshBasicMaterial({
      color: 0xffa834,
    }));
    const exhaustGeo = this.trackGeo(new THREE.SphereGeometry(0.09, 6, 6));

    for (let i = 0; i < MAX_ACTIVE_ROCKETS; i++) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      const tip = new THREE.Mesh(tipGeo, bodyMat);
      tip.position.z = 0.44;
      const exhaust = new THREE.Mesh(exhaustGeo, glowMat);
      exhaust.position.z = -0.38;
      group.add(body, tip, exhaust);
      group.visible = false;
      this.root.add(group);

      const light = new THREE.PointLight(0xff8c24, 0, 14, 1.8);
      light.visible = false;
      this.root.add(light);

      this.rockets.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        mesh: group,
        light,
      });
    }
  }

  private initArtilleryPool(): void {
    const shellGeo = this.trackGeo(new THREE.CylinderGeometry(0.14, 0.22, 1.4, 8));
    const shellMat = this.trackMat(new THREE.MeshBasicMaterial({
      color: 0xffc857,
    }));
    for (let i = 0; i < ARTILLERY_SHELLS; i++) {
      const mesh = new THREE.Mesh(shellGeo, shellMat);
      mesh.visible = false;
      this.root.add(mesh);
      this.shells.push({
        active: false,
        delay: 0,
        falling: false,
        pos: new THREE.Vector3(),
        target: new THREE.Vector3(),
        mesh,
      });
    }
  }

  private initTracerPool(): void {
    const geo = this.trackGeo(new THREE.BoxGeometry(0.032, 0.032, 2.4));
    for (let i = 0; i < MAX_TRACERS; i++) {
      const mesh = new THREE.Mesh(geo, this.matTracerEnemy);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.tracers.push({
        active: false,
        pos: new THREE.Vector3(),
        dir: new THREE.Vector3(0, 0, 1),
        distLeft: 0,
        mesh,
      });
    }
  }

  private initAiGrenadePool(): void {
    const fragGeo = this.trackGeo(new THREE.SphereGeometry(0.068, 10, 8));
    const fragMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x3b4731,
      roughness: 0.62,
      metalness: 0.35,
    }));
    const smokeGeo = this.trackGeo(new THREE.CylinderGeometry(0.045, 0.045, 0.145, 10));
    const smokeMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x5c645a,
      roughness: 0.52,
      metalness: 0.42,
    }));

    this.fragFlashLight = new THREE.PointLight(0xffa442, 0, 18, 1.7);
    this.fragFlashLight.visible = false;
    this.root.add(this.fragFlashLight);

    for (let i = 0; i < MAX_AI_GRENADES; i++) {
      const fragMesh = new THREE.Mesh(fragGeo, fragMat);
      fragMesh.visible = false;
      this.root.add(fragMesh);

      const smokeMesh = new THREE.Mesh(smokeGeo, smokeMat);
      smokeMesh.visible = false;
      this.root.add(smokeMesh);

      this.aiGrenades.push({
        active: false,
        kind: 'frag',
        team: 'enemy',
        throwerName: 'OPFOR',
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        fuseTimer: 0,
        bounces: 0,
        fragMesh,
        smokeMesh,
      });
    }
  }

  private createSmokePuffTexture(): THREE.CanvasTexture | null {
    if (typeof document === 'undefined') return null;
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const grad = ctx.createRadialGradient(
      size * 0.5, size * 0.5, size * 0.06,
      size * 0.5, size * 0.5, size * 0.5,
    );
    grad.addColorStop(0.0, 'rgba(232, 236, 240, 0.88)');
    grad.addColorStop(0.35, 'rgba(212, 218, 224, 0.68)');
    grad.addColorStop(0.7, 'rgba(186, 194, 202, 0.28)');
    grad.addColorStop(1.0, 'rgba(175, 184, 192, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  private initSmokePool(): void {
    this.smokeTexture = this.createSmokePuffTexture();
    for (let c = 0; c < MAX_SMOKE_CLOUDS; c++) {
      const puffs: SmokePuff[] = [];
      for (let p = 0; p < PUFFS_PER_SMOKE_CLOUD; p++) {
        const mat = this.trackMat(new THREE.SpriteMaterial({
          map: this.smokeTexture,
          color: p % 2 === 0 ? 0xd8dee4 : 0xc2cbd4,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        }));
        const sprite = new THREE.Sprite(mat);
        sprite.visible = false;
        this.root.add(sprite);
        puffs.push({
          sprite,
          mat,
          offsetX: 0,
          offsetY: 0,
          offsetZ: 0,
          driftX: 0,
          driftZ: 0,
          baseScale: 3.8,
          phase: 0,
        });
      }
      this.smokeClouds.push({
        active: false,
        origin: new THREE.Vector3(),
        radius: SMOKE_SCREEN_RADIUS,
        age: 0,
        duration: SMOKE_SCREEN_DURATION,
        puffs,
      });
    }
  }

  private clearAiOrdnance(): void {
    for (let i = 0; i < this.aiGrenades.length; i++) {
      const g = this.aiGrenades[i];
      g.active = false;
      g.fragMesh.visible = false;
      g.smokeMesh.visible = false;
    }
    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      c.active = false;
      for (let p = 0; p < c.puffs.length; p++) {
        c.puffs[p].sprite.visible = false;
        c.puffs[p].mat.opacity = 0;
      }
    }
    this.fragFlashTimer = 0;
    if (this.fragFlashLight) {
      this.fragFlashLight.visible = false;
      this.fragFlashLight.intensity = 0;
    }
  }

  // --------------------------------------------------------------------------
  // Sector Capture & Ticket Bleed
  // --------------------------------------------------------------------------

  private updateSectors(dt: number, playerPos: THREE.Vector3, playerAlive: boolean): void {
    let friendlyOwned = 0;
    let enemyOwned = 0;
    const captureRate =
      this.gameMode === 'domination'
        ? CAPTURE_RATE_DOMINATION
        : this.gameMode === 'breakthrough'
          ? CAPTURE_RATE_BREAKTHROUGH
          : CAPTURE_RATE_CONQUEST;

    for (let i = 0; i < this.sectorVisuals.length; i++) {
      const sv = this.sectorVisuals[i];
      const s = sv.sector;

      let fCount = 0;
      let eCount = 0;
      const r2 = s.radius * s.radius;

      // Player contribution
      if (playerAlive) {
        const dx = playerPos.x - s.position.x;
        const dz = playerPos.z - s.position.z;
        if (dx * dx + dz * dz <= r2) {
          fCount += 2; // Player has strong objective capture presence
        }
      }

      // AI soldier contributions
      for (let j = 0; j < this.soldiers.length; j++) {
        const sol = this.soldiers[j];
        if (!sol.alive) continue;
        const dx = sol.pos.x - s.position.x;
        const dz = sol.pos.z - s.position.z;
        if (dx * dx + dz * dz <= r2) {
          if (sol.team === 'friendly') fCount++;
          else eCount++;
        }
      }

      s.friendlyCount = fCount;
      s.enemyCount = eCount;
      s.contested = fCount > 0 && eCount > 0;

      // Breakthrough locks already-captured friendly sectors
      const lockedFriendly = this.gameMode === 'breakthrough' && s.owner === 'friendly';

      if (!s.contested && !lockedFriendly && fCount !== eCount) {
        const diff = THREE.MathUtils.clamp(fCount - eCount, -3, 3);
        const prevOwner: SectorOwner = s.owner;
        s.progress = THREE.MathUtils.clamp(s.progress + diff * captureRate * dt, -1, 1);

        if (s.progress >= 1 && prevOwner !== 'friendly') {
          s.owner = 'friendly';
          this.callbacks.onSectorCaptured?.(s, true);
          this.awardPlayerPoints(250, `SECTOR ${s.id} CAPTURED`, 'objective');
          if (this.gameMode === 'breakthrough') {
            this.friendlyTickets = Math.min(this.maxTickets, this.friendlyTickets + 45);
          }
        } else if (s.progress <= -1 && prevOwner !== 'enemy') {
          s.owner = 'enemy';
          this.callbacks.onSectorCaptured?.(s, false);
          this.callbacks.onCallout?.(`HOSTILES CAPTURED SECTOR ${s.id} (${s.label})`);
        } else if (Math.abs(s.progress) < 0.08 && prevOwner !== 'neutral') {
          s.owner = 'neutral';
          if (prevOwner === 'enemy' && fCount > 0) {
            this.awardPlayerPoints(100, `SECTOR ${s.id} NEUTRALIZED`, 'objective');
          }
        }
      }

      if (s.owner === 'friendly') friendlyOwned++;
      else if (s.owner === 'enemy') enemyOwned++;

      // Update 3D flagpole height, flag color, and contested pulse
      const flagHeight = 1.8 + Math.abs(s.progress) * 5.2;
      sv.flagMesh.position.y = flagHeight;
      sv.flagMesh.rotation.y = Math.sin(this.elapsed * 3.2 + i) * 0.18;

      const colorHex =
        s.owner === 'friendly' || s.progress > 0.15
          ? 0x38bdf8
          : s.owner === 'enemy' || s.progress < -0.15
            ? 0xef4444
            : 0xe2e8f0;
      sv.flagMat.color.setHex(colorHex);
      sv.flagMat.emissive.setHex(colorHex);
      sv.beaconMat.color.setHex(colorHex);
      sv.ringMat.color.setHex(s.contested ? 0xf59e0b : colorHex);
      sv.beaconMat.opacity = s.contested
        ? 0.12 + Math.abs(Math.sin(this.elapsed * 8)) * 0.16
        : 0.13;
    }

    // Ticket bleed calculation
    const total = this.level.captureSectors.length;
    if (this.gameMode === 'breakthrough') {
      if (total > 0 && friendlyOwned === total) {
        this.enemyTickets = 0;
      }
    } else if (total > 0) {
      const bleedScale = this.gameMode === 'domination' ? 1.45 : 0.9;
      if (friendlyOwned > enemyOwned) {
        this.ticketBleedAccumE += (friendlyOwned - enemyOwned) * bleedScale * dt;
        if (this.ticketBleedAccumE >= 1) {
          const drop = Math.floor(this.ticketBleedAccumE);
          this.enemyTickets = Math.max(0, this.enemyTickets - drop);
          this.ticketBleedAccumE -= drop;
        }
      } else if (enemyOwned > friendlyOwned) {
        this.ticketBleedAccumF += (enemyOwned - friendlyOwned) * bleedScale * dt;
        if (this.ticketBleedAccumF >= 1) {
          const drop = Math.floor(this.ticketBleedAccumF);
          this.friendlyTickets = Math.max(0, this.friendlyTickets - drop);
          this.ticketBleedAccumF -= drop;
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // AI Squad Simulation (TacticalSquadAI Doctrine + Multi-Floor Nav + Stances)
  // --------------------------------------------------------------------------

  private updateSoldiers(
    dt: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    playerAlive: boolean,
  ): void {
    const colliders = this.level.colliders;
    const stairs = this.level.stairs;
    const bounds = this.level.mapBounds;

    // 1. Sync live unit inputs (player at index 0, AI soldiers at 1..N)
    if (this.unitInputs.length > 0) {
      const pIn = this.unitInputs[0];
      pIn.alive = playerAlive;
      pIn.soldierClass = this.soldierClass;
      pIn.position.copy(playerPos);
      pIn.velocity.copy(this.playerVel);
      // Player forward is (-sin(yaw), 0, -cos(yaw)); AI convention is (sin(yaw), 0, cos(yaw))
      pIn.yaw = playerYaw + Math.PI;
    }
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      const uIn = this.unitInputs[i + 1];
      if (uIn) {
        uIn.alive = s.alive;
        uIn.health = s.health;
        uIn.yaw = s.yaw;
      }
    }

    // 2. Step TacticalSquadAI (fireteams, cover search, bounding overwatch, flanking, LOS, ordnance)
    const tacResult = this.tacticalAi.update(
      dt,
      this.unitInputs,
      this.level.captureSectors,
      this.gameMode,
    );
    this.latestSquadOrders = tacResult.squadOrders;

    // 3. Execute AI frag & smoke grenade throws
    for (let r = 0; r < tacResult.ordnanceRequests.length; r++) {
      this.spawnAiGrenade(tacResult.ordnanceRequests[r]);
    }

    // 4. Execute physical locomotion, cover stances, corner peeking & firing per soldier
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];

      // Dead / Physically Grounded Collapse & Respawn wave handling
      if (!s.alive) {
        this.updateSoldierDeath(s, dt);
        s.respawnTimer -= dt;
        if (s.respawnTimer <= 0) {
          this.respawnSoldier(s, true);
        }
        continue;
      }

      if (s.spottedTimer > 0) s.spottedTimer = Math.max(0, s.spottedTimer - dt);
      if (s.fireCooldown > 0) s.fireCooldown = Math.max(0, s.fireCooldown - dt);
      if (s.recoilKick > 0) s.recoilKick = Math.max(0, s.recoilKick - dt * 1.15);
      if (s.flinchTimer > 0) s.flinchTimer = Math.max(0, s.flinchTimer - dt);
      if (s.muzzleTimer > 0) {
        s.muzzleTimer -= dt;
        if (s.muzzleTimer <= 0) s.muzzleFlash.visible = false;
      }

      // Subtle 3D IFF diamond visibility (always for friendly, spotted/UAV for enemy)
      if (s.team === 'enemy') {
        const show = s.spottedTimer > 0 || this.uavActiveTimer > 0;
        s.markerMesh.visible = show;
        s.markerMat.opacity = show ? 0.82 : 0;
      }
      s.markerMesh.rotation.y += dt * 1.8;

      const cmd = tacResult.commands.get(s.id);
      s.targetEntityId = cmd?.targetEntityId ?? null;
      s.inCover = cmd?.inCover ?? false;
      s.isReloading = cmd?.isReloading ?? false;
      s.suppressionLevel = cmd?.suppression ?? 0;

      // Friendly squad sightings spot hostiles on minimap & 3D IFF
      if (s.team === 'friendly' && cmd && cmd.spottedEnemyIds.length > 0) {
        for (let k = 0; k < cmd.spottedEnemyIds.length; k++) {
          const spotted = this.soldierById.get(cmd.spottedEnemyIds[k]);
          if (spotted && spotted.alive && spotted.team === 'enemy') {
            spotted.spottedTimer = Math.max(spotted.spottedTimer, 4.5);
          }
        }
      }

      // Save pre-step position so stride animation tracks ACTUAL post-collision velocity
      s.prevPos.copy(s.pos);

      let targetAimBlend = 0;
      let targetAimPitch = 0;
      s.crouchTarget = cmd ? (cmd.isReloading ? 1.0 : cmd.crouchTarget) : 0;

      // Facing & aiming toward tactical lookTarget
      if (cmd?.lookTarget) {
        const dx = cmd.lookTarget.x - s.pos.x;
        const dy = (cmd.lookTarget.y + 1.15) - (s.pos.y + 1.38);
        const dz = cmd.lookTarget.z - s.pos.z;
        const horizDist = Math.hypot(dx, dz);
        if (horizDist > 0.25) {
          const desiredYaw = Math.atan2(dx, dz);
          s.yaw = this.lerpAngle(s.yaw, desiredYaw, Math.min(1, dt * 9.0));
          targetAimPitch = THREE.MathUtils.clamp(-Math.atan2(dy, Math.max(0.5, horizDist)), -0.58, 0.58);
        }
        targetAimBlend = cmd.isReloading
          ? 0.12
          : cmd.shouldFire || cmd.isPeeking || cmd.hasDirectLos || cmd.targetEntityId
            ? 1.0
            : 0.45;
      }

      // Tactical movement with obstacle slide & multi-floor StairVolume climbing
      if (cmd?.moveTarget) {
        const dx = cmd.moveTarget.x - s.pos.x;
        const dy = cmd.moveTarget.y - s.pos.y;
        const dz = cmd.moveTarget.z - s.pos.z;
        const distSq = dx * dx + dz * dz;

        if (distSq > 0.18 || Math.abs(dy) > 0.75) {
          const dist = Math.max(0.001, Math.sqrt(distSq));
          const nx = dx / dist;
          const nz = dz / dist;

          if (!cmd.lookTarget || (cmd.sprint && !cmd.shouldFire)) {
            s.yaw = this.lerpAngle(s.yaw, Math.atan2(nx, nz), Math.min(1, dt * 7.2));
          }

          const moveSpeed = Math.max(0.5, cmd.moveSpeed);
          const stepX = nx * moveSpeed * dt;
          const stepZ = nz * moveSpeed * dt;

          const prevX = s.pos.x;
          const prevZ = s.pos.z;
          const nextX = THREE.MathUtils.clamp(s.pos.x + stepX, bounds.minX + 2, bounds.maxX - 2);
          if (!this.soldierCollides(nextX, s.pos.y, s.pos.z, colliders)) {
            s.pos.x = nextX;
          }
          const nextZ = THREE.MathUtils.clamp(s.pos.z + stepZ, bounds.minZ + 2, bounds.maxZ - 2);
          if (!this.soldierCollides(s.pos.x, s.pos.y, nextZ, colliders)) {
            s.pos.z = nextZ;
          }

          // Micro flank-slide around doorframes / corners if both axes stalled
          if (Math.abs(s.pos.x - prevX) < 1e-4 && Math.abs(s.pos.z - prevZ) < 1e-4) {
            const sideSign = (i % 2 === 0 ? 1 : -1);
            const slideX = THREE.MathUtils.clamp(s.pos.x - nz * moveSpeed * dt * 0.75 * sideSign, bounds.minX + 2, bounds.maxX - 2);
            const slideZ = THREE.MathUtils.clamp(s.pos.z + nx * moveSpeed * dt * 0.75 * sideSign, bounds.minZ + 2, bounds.maxZ - 2);
            if (!this.soldierCollides(slideX, s.pos.y, slideZ, colliders)) {
              s.pos.x = slideX;
              s.pos.z = slideZ;
            }
          }

          // Vertical floor & StairVolume elevation (2nd/3rd floor & rooftop overwatch)
          s.pos.y = this.sampleAiElevation(s.pos, stairs, colliders);
        }
      }

      // Corner peek lean & physical step-out offset
      const targetPeek = cmd && cmd.isPeeking && !cmd.isReloading ? cmd.peekSide : 0;
      s.peekBlend = THREE.MathUtils.lerp(s.peekBlend, targetPeek, Math.min(1, dt * 8.5));
      if (cmd && cmd.isPeeking && !cmd.isReloading && cmd.peekOffset.lengthSq() > 1e-5) {
        const len = cmd.peekOffset.length();
        const scale = len > 0.48 ? 0.48 / len : 1;
        this.tmpV1.set(cmd.peekOffset.x * scale, 0, cmd.peekOffset.z * scale);
        s.peekOffsetVec.lerp(this.tmpV1, Math.min(1, dt * 8.5));
      } else {
        s.peekOffsetVec.lerp(this.tmpV1.set(0, 0, 0), Math.min(1, dt * 9.0));
      }

      // Compute true post-collision horizontal velocity (zero foot sliding when blocked/idle)
      const actualVx = (s.pos.x - s.prevPos.x) / dt;
      const actualVz = (s.pos.z - s.prevPos.z) / dt;
      s.vel.set(actualVx, 0, actualVz);
      const actualSpeed = Math.hypot(actualVx, actualVz);
      s.smoothedSpeed = THREE.MathUtils.lerp(s.smoothedSpeed, actualSpeed, Math.min(1, dt * 12));

      if (s.smoothedSpeed > 0.04) {
        s.walkPhase += s.smoothedSpeed * dt * 4.15;
      }
      s.breathPhase += dt * 1.85;

      // Smooth stance blends (crouch, reload-in-cover, aim-ready, aim-pitch)
      s.crouchBlend = THREE.MathUtils.lerp(s.crouchBlend, s.crouchTarget, Math.min(1, dt * 7.8));
      s.reloadBlend = THREE.MathUtils.lerp(s.reloadBlend, s.isReloading ? 1 : 0, Math.min(1, dt * 7.5));
      s.aimBlend = THREE.MathUtils.lerp(s.aimBlend, targetAimBlend, Math.min(1, dt * 8.5));
      s.aimPitch = THREE.MathUtils.lerp(s.aimPitch, targetAimPitch, Math.min(1, dt * 9.0));

      // Sync world root transform (includes physical corner step-out offset when peeking)
      s.root.position.set(
        s.pos.x + s.peekOffsetVec.x,
        s.pos.y,
        s.pos.z + s.peekOffsetVec.z,
      );
      s.root.rotation.set(0, s.yaw, 0);

      // Fire weapon under TacticalSquadAI burst/MG fire discipline
      if (cmd && cmd.shouldFire && !cmd.isReloading && s.fireCooldown <= 0) {
        this.fireSoldierWeapon(s, cmd, playerPos, playerAlive);
      }

      // Distance-LOD throttled anatomical kinematics (60 FPS for 16v16)
      const distToPlayerSq = s.pos.distanceToSquared(playerPos);
      if (distToPlayerSq < LOD_FULL_DIST_SQ) {
        this.updateSoldierKinematics(s, true);
      } else if (distToPlayerSq < LOD_HALF_DIST_SQ) {
        if ((this.frameCounter + i) % 2 === 0) {
          this.updateSoldierKinematics(s, true);
        }
      } else if (distToPlayerSq < LOD_QUARTER_DIST_SQ) {
        if ((this.frameCounter + i) % 4 === 0) {
          this.updateSoldierKinematics(s, false);
        }
      } else if ((this.frameCounter + i) % 6 === 0) {
        this.updateSoldierKinematics(s, false);
      }
    }
  }

  /**
   * Drives grounded anatomical bipedal locomotion, crouch flexion, corner lean/peek,
   * reload-in-cover pose, opposing torso counter-rotation, aim-pitch tracking, recoil kick,
   * hit-flinch, and 2-bone arm IK.
   */
  private updateSoldierKinematics(s: AiSoldier, solveArms: boolean): void {
    const r = s.rig;
    const speed = s.smoothedSpeed;
    const walkWeight = THREE.MathUtils.clamp(speed / 0.85, 0, 1);
    const strideScale = Math.min(1.32, 0.55 + speed * 0.34) * walkWeight;
    const crouch = s.crouchBlend;
    const aim = s.aimBlend;
    const peek = s.peekBlend;
    const reload = s.reloadBlend;

    const sinP = Math.sin(s.walkPhase);
    const cosP = Math.cos(s.walkPhase);
    const cos2P = Math.cos(s.walkPhase * 2);
    const breath = Math.sin(s.breathPhase);

    // 1. Grounded Pelvis Height (crouch drop + corner lean weight shift + 2x stride vertical bob)
    const crouchDrop = crouch * 0.27;
    const bob = (cos2P * 0.024 - 0.012) * walkWeight * (1 - crouch * 0.45);
    r.pelvis.position.set(
      sinP * 0.018 * walkWeight + peek * 0.055,
      PELVIS_BASE_Y - crouchDrop + bob + breath * 0.0025,
      0,
    );
    r.pelvis.rotation.set(
      crouch * 0.08 + reload * 0.06,
      sinP * 0.068 * walkWeight * (1 - aim * 0.45),
      -sinP * 0.040 * walkWeight - peek * 0.07,
    );

    // 2. Analytical Crouch Leg Flexion (keeps boots flat on y = 0 at any crouch depth)
    const hipHeight = Math.max(0.46, 0.88 - crouchDrop + bob);
    const legReach = THREE.MathUtils.clamp(hipHeight - 0.055, 0.38, LEG_THIGH_LEN + LEG_SHIN_LEN - 0.002);
    const cosHip = THREE.MathUtils.clamp(
      (LEG_THIGH_LEN * LEG_THIGH_LEN + legReach * legReach - LEG_SHIN_LEN * LEG_SHIN_LEN) /
        (2 * LEG_THIGH_LEN * legReach),
      -1,
      1,
    );
    const cosKnee = THREE.MathUtils.clamp(
      (LEG_THIGH_LEN * LEG_THIGH_LEN + LEG_SHIN_LEN * LEG_SHIN_LEN - legReach * legReach) /
        (2 * LEG_THIGH_LEN * LEG_SHIN_LEN),
      -1,
      1,
    );
    const baseHipFlex = -Math.acos(cosHip); // negative X swings thigh forward
    const baseKneeFlex = Math.PI - Math.acos(cosKnee); // positive X bends shin backward

    // 3. Alternating Bipedal Leg Swing, Knee Clearance & Ankle Pitch
    const swingAmp = 0.46 * strideScale * (1 - crouch * 0.32);
    const swingL = cosP > 0 ? cosP : 0;
    const swingR = cosP < 0 ? -cosP : 0;
    const stanceL = sinP < -0.1 ? -sinP * 0.12 : 0;
    const stanceR = sinP > 0.1 ? sinP * 0.12 : 0;

    const hipLX = baseHipFlex - sinP * swingAmp;
    const hipRX = baseHipFlex + sinP * swingAmp;
    const kneeLX = baseKneeFlex + (0.04 + swingL * 0.66 + stanceL) * walkWeight;
    const kneeRX = baseKneeFlex + (0.04 + swingR * 0.66 + stanceR) * walkWeight;

    r.hipL.rotation.set(hipLX, 0, 0.03 * crouch);
    r.hipR.rotation.set(hipRX, 0, -0.03 * crouch);
    r.kneeL.rotation.set(kneeLX, 0, 0);
    r.kneeR.rotation.set(kneeRX, 0, 0);

    // Ankle compensates for crouch + heel-strike dorsiflexion / toe-off plantarflexion
    r.ankleL.rotation.set(-(baseHipFlex + baseKneeFlex) + (-sinP * 0.16 - swingL * 0.18) * walkWeight, 0, 0);
    r.ankleR.rotation.set(-(baseHipFlex + baseKneeFlex) + (sinP * 0.16 - swingR * 0.18) * walkWeight, 0, 0);

    // 4. Upper Torso: Counter-Rotation, Corner Lean/Peek, Aim Pitch, Reload Duck, Recoil & Hit-Flinch
    const flinchFrac = s.flinchTimer > 0 ? Math.sin((s.flinchTimer / 0.36) * Math.PI) : 0;
    const counterYaw = -sinP * 0.115 * walkWeight * (1 - aim * 0.72);
    const bladedAimYaw = 0.16 * aim * (1 - reload * 0.5);
    const recoilPitch = -s.recoilKick * 0.35;
    const peekRoll = -peek * 0.24;

    r.chest.rotation.set(
      0.045 * walkWeight + crouch * 0.16 + reload * 0.14 + s.aimPitch * 0.55 * aim + recoilPitch + s.flinchPitch * flinchFrac + breath * 0.008,
      counterYaw + bladedAimYaw - reload * 0.12,
      sinP * 0.026 * walkWeight * (1 - aim * 0.6) + peekRoll + s.flinchRoll * flinchFrac,
    );

    // 5. Head Stabilization, Corner Peek Counter-Tilt & Target Tracking
    r.head.rotation.set(
      -0.03 * walkWeight - crouch * 0.10 + reload * 0.18 + s.aimPitch * 0.45 * aim + s.flinchPitch * 0.6 * flinchFrac - breath * 0.006,
      -bladedAimYaw * 0.85 + sinP * 0.045 * walkWeight * (1 - aim),
      -0.06 * aim + peek * 0.11 - sinP * 0.014 * walkWeight,
    );

    // 6. Rifle Pose (Low-Ready Patrol -> Shouldered Aim -> Reload-in-Cover Cant + Recoil)
    const wp = s.weaponPivot;
    const recoilBack = s.recoilKick * 0.055;
    const reloadMagPulse = reload > 0.05 ? Math.sin(this.elapsed * 5.2) * 0.045 * reload : 0;
    wp.position.set(
      THREE.MathUtils.lerp(-0.075, -0.115, aim) + reload * 0.055,
      THREE.MathUtils.lerp(0.265, 0.342, aim) - reload * 0.085 + breath * 0.003,
      THREE.MathUtils.lerp(0.185, 0.145, aim) - recoilBack + reload * 0.03,
    );
    wp.rotation.set(
      THREE.MathUtils.lerp(0.26, s.aimPitch * 0.45 - s.recoilKick * 0.65, aim) + reload * 0.36,
      THREE.MathUtils.lerp(0.42, -0.14, aim) + reload * 0.42,
      THREE.MathUtils.lerp(-0.10, 0.02, aim) - reload * 0.48 - peek * 0.14,
    );

    // 7. Two-Handed Analytical 2-Bone Arm IK (locks both hands to rifle grip & handguard / mag well)
    if (solveArms) {
      wp.updateMatrix();
      // Right trigger hand -> pistol grip
      this.tmpIkTarget.copy(s.gripRLocal).applyMatrix4(wp.matrix);
      this.solveArmIK(r.shoulderR, r.elbowR, this.tmpIkTarget, this.poleHintR);
      // Left support hand -> handguard / foregrip (or magazine well during reload-in-cover)
      this.tmpIkTarget.copy(s.gripLLocal);
      if (reload > 0.05) {
        this.tmpIkTarget.z = THREE.MathUtils.lerp(this.tmpIkTarget.z, 0.26, reload);
        this.tmpIkTarget.y += -0.065 * reload + reloadMagPulse;
      }
      this.tmpIkTarget.applyMatrix4(wp.matrix);
      this.solveArmIK(r.shoulderL, r.elbowL, this.tmpIkTarget, this.poleHintL);
    }
  }

  /**
   * Zero-allocation analytical 2-bone IK solver in `chest` local space.
   * Aligns shoulder quaternion & elbow flexion so the hand meets `targetInChest`.
   */
  private solveArmIK(
    shoulder: THREE.Group,
    elbow: THREE.Group,
    targetInChest: THREE.Vector3,
    poleHint: THREE.Vector3,
  ): void {
    const D = this.tmpIkD.copy(targetInChest).sub(shoulder.position);
    const maxReach = (ARM_UPPER_LEN + ARM_LOWER_LEN) * 0.992;
    const d = THREE.MathUtils.clamp(D.length(), 0.08, maxReach);
    const dir = this.tmpIkDir.copy(D).divideScalar(Math.max(1e-5, D.length()));

    const cosA = THREE.MathUtils.clamp(
      (ARM_UPPER_LEN * ARM_UPPER_LEN + d * d - ARM_LOWER_LEN * ARM_LOWER_LEN) / (2 * ARM_UPPER_LEN * d),
      -1,
      1,
    );
    const cosB = THREE.MathUtils.clamp(
      (ARM_UPPER_LEN * ARM_UPPER_LEN + ARM_LOWER_LEN * ARM_LOWER_LEN - d * d) / (2 * ARM_UPPER_LEN * ARM_LOWER_LEN),
      -1,
      1,
    );
    const angleA = Math.acos(cosA);
    const elbowBend = Math.PI - Math.acos(cosB);

    // Project elbow pole hint perpendicular to shoulder->target axis
    const pole = this.tmpIkPole.copy(poleHint).addScaledVector(dir, -poleHint.dot(dir));
    if (pole.lengthSq() < 1e-6) {
      pole.set(0, -1, 0);
    } else {
      pole.normalize();
    }

    // Upper arm direction uDir & forearm direction fDir
    const uDir = this.tmpIkU
      .copy(dir)
      .multiplyScalar(Math.cos(angleA))
      .addScaledVector(pole, Math.sin(angleA))
      .normalize();
    const fDir = this.tmpIkF.copy(D).addScaledVector(uDir, -ARM_UPPER_LEN).normalize();

    // Build orthonormal shoulder basis: local -Y = uDir, local +Z = forearm bend direction
    const yAxis = this.tmpIkY.copy(uDir).negate();
    const zAxis = this.tmpIkZ.copy(fDir).addScaledVector(uDir, -fDir.dot(uDir));
    if (zAxis.lengthSq() < 1e-6) {
      zAxis.copy(pole).negate();
    } else {
      zAxis.normalize();
    }
    const xAxis = this.tmpIkX.crossVectors(yAxis, zAxis).normalize();
    zAxis.crossVectors(xAxis, yAxis).normalize();

    this.tmpIkMat.makeBasis(xAxis, yAxis, zAxis);
    this.tmpIkQuat.setFromRotationMatrix(this.tmpIkMat);
    shoulder.quaternion.copy(this.tmpIkQuat);
    elbow.rotation.set(-elbowBend, 0, 0);
  }

  /**
   * Physically grounded death collapse driven by real gravity (9.81 m/s²):
   * knees buckle, pelvis drops to actual floor elevation, torso topples under
   * gravitational torque, and limbs settle naturally flat onto the ground.
   */
  private updateSoldierDeath(s: AiSoldier, dt: number): void {
    s.deathTimer += dt;
    if (s.deathSettled) return;

    const r = s.rig;

    // 1. Vertical gravity drop to actual floor height beneath soldier
    if (s.pos.y > s.deathFloorY) {
      s.deathVelY -= GRAVITY * dt;
      s.pos.y = Math.max(s.deathFloorY, s.pos.y + s.deathVelY * dt);
      s.root.position.y = s.pos.y;
    }

    // 2. Gravity-driven topple angular acceleration: alpha = (g / L) * sin(theta)
    const restAngle = Math.PI * 0.48;
    const toppleAccel = (GRAVITY / 0.92) * Math.sin(Math.max(0.24, s.deathToppleAngle));
    s.deathToppleVel += toppleAccel * dt;
    s.deathToppleAngle += s.deathToppleVel * dt;

    if (s.deathToppleAngle >= restAngle) {
      s.deathToppleAngle = restAngle;
      if (Math.abs(s.deathToppleVel) > 1.2) {
        s.deathToppleVel *= -0.14; // damped floor impact settle
      } else {
        s.deathToppleVel = 0;
        s.deathSettled = true;
      }
    }

    const fallFrac = THREE.MathUtils.clamp(s.deathToppleAngle / restAngle, 0, 1);
    const buckleFrac = THREE.MathUtils.clamp(s.deathTimer / 0.28, 0, 1);

    // 3. Pelvis drops from standing height (0.905m) flush onto ground (0.13m half-hip thickness)
    r.pelvis.position.set(0, THREE.MathUtils.lerp(PELVIS_BASE_Y, 0.13, fallFrac), 0);
    r.pelvis.rotation.set(
      s.deathFallDir * s.deathToppleAngle,
      0,
      s.deathFallRoll * fallFrac,
    );

    // 4. Knees buckle initially, then legs relax naturally flat onto the floor
    const kneeFlex = buckleFrac * (1 - fallFrac * 0.72) * 0.95 + 0.14 * fallFrac;
    r.hipL.rotation.set(-0.18 * buckleFrac * (1 - fallFrac * 0.5), 0, 0.16 * fallFrac);
    r.hipR.rotation.set(-0.12 * buckleFrac * (1 - fallFrac * 0.5), 0, -0.14 * fallFrac);
    r.kneeL.rotation.set(kneeFlex, 0, 0);
    r.kneeR.rotation.set(kneeFlex * 0.85, 0, 0);
    r.ankleL.rotation.set(0.22 * fallFrac, 0, 0);
    r.ankleR.rotation.set(0.18 * fallFrac, 0, 0);

    // 5. Torso, head & arms relax naturally on impact (zero stiff T-pose or mid-air floating)
    r.chest.rotation.set(0.08 * s.deathFallDir * fallFrac, 0, s.deathFallRoll * 0.4 * fallFrac);
    r.head.rotation.set(-0.16 * s.deathFallDir * fallFrac, s.deathFallRoll * 0.9 * fallFrac, 0.12 * fallFrac);

    r.shoulderL.rotation.set(-0.32 * fallFrac, 0, 0.62 * fallFrac);
    r.elbowL.rotation.set(-0.48 * fallFrac, 0, 0);
    r.shoulderR.rotation.set(-0.26 * fallFrac, 0, -0.58 * fallFrac);
    r.elbowR.rotation.set(-0.42 * fallFrac, 0, 0);

    // Rifle relaxes down beside chest on the ground
    s.weaponPivot.position.set(-0.14, 0.24 - 0.08 * fallFrac, 0.16);
    s.weaponPivot.rotation.set(0.55 * fallFrac, 0.25 * fallFrac, -0.45 * fallFrac);
  }

  private fireSoldierWeapon(
    shooter: AiSoldier,
    cmd: TacticalUnitCommand,
    playerPos: THREE.Vector3,
    playerAlive: boolean,
  ): void {
    shooter.fireCooldown = Math.max(0.06, cmd.fireIntervalSec);
    shooter.muzzleTimer = 0.055;
    shooter.recoilKick = Math.min(0.24, shooter.recoilKick + (cmd.isSuppressiveFire ? 0.11 : 0.14));
    shooter.muzzleFlash.visible = true;
    shooter.muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
    const flashScale = 0.8 + Math.random() * 0.45;
    shooter.muzzleFlash.scale.setScalar(flashScale);

    // Compute tracer origin from actual world-space rifle barrel tip (reflects corner peek!)
    shooter.muzzleAnchor.getWorldPosition(this.tmpV1);
    const muzzlePos = this.tmpV1;

    // Resolve target aim point (live entity or tactical lookTarget / LKP for suppressive fire)
    let targetPos: THREE.Vector3 | null = cmd.lookTarget;
    let victimSoldier: AiSoldier | null = null;
    if (cmd.targetEntityId === 'player' && playerAlive) {
      targetPos = playerPos;
    } else if (cmd.targetEntityId) {
      const tgt = this.soldierById.get(cmd.targetEntityId);
      if (tgt && tgt.alive) {
        victimSoldier = tgt;
        targetPos = tgt.pos;
      }
    }
    if (!targetPos) return;

    const aimPos = this.tmpV2.set(targetPos.x, targetPos.y + 1.15, targetPos.z);
    const dir = this.tmpV3.copy(aimPos).sub(muzzlePos);
    const dist = dir.length();
    if (dist < 0.2) return;
    dir.divideScalar(dist);

    // Apply tactical spread (tighter for aimed bursts, wider for MG suppressive fire)
    const spread = Math.max(0.008, cmd.aimSpreadRad);
    dir.x += (Math.random() - 0.5) * spread * 2;
    dir.y += (Math.random() - 0.5) * spread * 1.4;
    dir.z += (Math.random() - 0.5) * spread * 2;
    dir.normalize();

    const tracerDist = Math.min(dist + 5, 58);

    // Notify TacticalSquadAI of gunshot so nearby squads react & take directional cover
    this.tacticalAi.notifyGunshot(muzzlePos, shooter.team, shooter.id, 46);

    // Spawn visible tracer
    this.spawnTracer(muzzlePos, dir, tracerDist, shooter.team === 'friendly');

    // Near-miss suppression & supersonic bullet snap check against player (within ~2.2m of bullet path)
    if (shooter.team === 'enemy' && playerAlive) {
      const px = playerPos.x - muzzlePos.x;
      const py = (playerPos.y + 1.25) - muzzlePos.y;
      const pz = playerPos.z - muzzlePos.z;
      const proj = THREE.MathUtils.clamp(px * dir.x + py * dir.y + pz * dir.z, 0, tracerDist);
      const cx = px - dir.x * proj;
      const cy = py - dir.y * proj;
      const cz = pz - dir.z * proj;
      const closestDist = Math.hypot(cx, cy, cz);
      if (closestDist <= PLAYER_NEAR_MISS_RADIUS && proj > 1.2) {
        const proximity = 1 - closestDist / PLAYER_NEAR_MISS_RADIUS;
        const suppressIntensity = THREE.MathUtils.clamp(
          (cmd.isSuppressiveFire ? 0.24 : 0.16) * (0.45 + 0.55 * proximity),
          0.08,
          0.32,
        );
        this.callbacks.onPlayerSuppressed?.(suppressIntensity);
        this.callbacks.onBulletSnap?.(closestDist);
      }
    }

    // Damage resolution (requires LOS for direct hits; suppressive fire still suppresses targets)
    const baseHitChance = THREE.MathUtils.clamp(0.40 - dist * 0.0075, 0.06, 0.34);
    const effectiveHitChance = cmd.isSuppressiveFire
      ? baseHitChance * 0.38
      : baseHitChance * (1 - cmd.suppression * 0.45);

    if (cmd.targetEntityId === 'player' && playerAlive) {
      if (cmd.hasDirectLos && Math.random() < effectiveHitChance * 0.52) {
        const dmg = cmd.role === 'mg_support' ? 7 + Math.random() * 5 : 6 + Math.random() * 5;
        this.callbacks.onPlayerDamaged?.(dmg, shooter.pos.clone());
      }
      return;
    }

    if (victimSoldier) {
      // Even a near-miss round suppresses the targeted AI soldier
      this.tacticalAi.notifyNearMiss(
        victimSoldier.id,
        cmd.isSuppressiveFire ? 0.34 : 0.22,
        muzzlePos,
      );

      // Cover reduces incoming hit probability
      const coverMul = victimSoldier.inCover ? 0.45 : 1.0;
      if (cmd.hasDirectLos && Math.random() < effectiveHitChance * coverMul) {
        const dmg = (cmd.role === 'mg_support' ? 16 : 18) + Math.random() * 14;
        victimSoldier.health -= dmg;
        victimSoldier.flinchTimer = 0.28;
        victimSoldier.flinchPitch = -0.20;
        victimSoldier.flinchRoll = (Math.random() < 0.5 ? -1 : 1) * 0.14;
        if (victimSoldier.health <= 0) {
          this.killSoldier(
            victimSoldier,
            shooter.name,
            shooter.team,
            shooter.team === 'friendly'
              ? (cmd.role === 'mg_support' ? 'M249 SAW' : 'M4A1')
              : (cmd.role === 'mg_support' ? 'PKP' : 'AK-12'),
            Math.random() < 0.18,
            false,
          );
        }
      }
    }
  }

  private killSoldier(
    victim: AiSoldier,
    killerName: string,
    killerTeam: 'friendly' | 'enemy',
    weapon: string,
    headshot: boolean,
    awardPlayer: boolean,
  ): void {
    victim.alive = false;
    victim.health = 0;
    victim.deathTimer = 0;
    victim.deathVelY = 0;
    victim.deathFloorY = this.sampleAiElevation(victim.pos, this.level.stairs, this.level.colliders);
    victim.deathFallDir = Math.random() < 0.65 ? -1 : 1; // 65% supine backward, 35% prone forward
    victim.deathFallRoll = (Math.random() - 0.5) * 0.42;
    victim.deathToppleAngle = 0.08;
    victim.deathToppleVel = 1.65 + Math.random() * 1.35;
    victim.deathSettled = false;
    victim.respawnTimer = 6.5 + Math.random() * 3.5;
    victim.muzzleFlash.visible = false;
    victim.markerMesh.visible = false;
    victim.peekBlend = 0;
    victim.peekOffsetVec.set(0, 0, 0);
    victim.reloadBlend = 0;

    this.tacticalAi.notifyUnitKilled(victim.id, killerTeam);

    // Disable raycast hitboxes while dead (anatomical body remains visible during grounded collapse)
    for (let i = 0; i < victim.hitboxes.length; i++) {
      victim.hitboxes[i].visible = false;
    }

    // Deduct ticket from victim's team
    if (victim.team === 'enemy') {
      this.enemyTickets = Math.max(0, this.enemyTickets - 1);
    } else {
      this.friendlyTickets = Math.max(0, this.friendlyTickets - 1);
    }

    this.pushKillFeed(killerName, killerTeam, victim.name, victim.team, weapon, headshot);

    if (awardPlayer) {
      this.playerKills++;
      this.awardPlayerPoints(100, 'ELIMINATION', 'kill');
      if (headshot) {
        this.awardPlayerPoints(50, 'HEADSHOT', 'headshot');
      }
    }
  }

  private respawnSoldier(s: AiSoldier, consumeTicketCheck: boolean): void {
    if (consumeTicketCheck && this.matchResult !== 'playing') return;

    s.alive = true;
    s.health = s.maxHealth;
    s.deathTimer = 0;
    s.deathVelY = 0;
    s.deathToppleAngle = 0;
    s.deathToppleVel = 0;
    s.deathSettled = false;
    s.smoothedSpeed = 0;
    s.crouchBlend = 0;
    s.crouchTarget = 0;
    s.peekBlend = 0;
    s.peekOffsetVec.set(0, 0, 0);
    s.reloadBlend = 0;
    s.inCover = false;
    s.isReloading = false;
    s.suppressionLevel = 0;
    s.aimBlend = 0;
    s.aimPitch = 0;
    s.recoilKick = 0;
    s.flinchTimer = 0;
    s.root.visible = true;
    s.root.rotation.set(0, 0, 0);
    s.hasWaypoint = false;
    s.targetEntityId = null;
    s.spottedTimer = 0;

    this.tacticalAi.notifyUnitRespawned(s.id);

    for (let i = 0; i < s.hitboxes.length; i++) {
      s.hitboxes[i].visible = true;
    }
    if (s.team === 'friendly') {
      s.markerMesh.visible = true;
    }

    // Pick spawn location: held sector or team HQ
    const bounds = this.level.mapBounds;
    const heldSectors = this.level.captureSectors.filter((sec) => sec.owner === s.team);
    if (heldSectors.length > 0 && Math.random() < 0.65) {
      const sec = heldSectors[Math.floor(Math.random() * heldSectors.length)];
      const a = Math.random() * Math.PI * 2;
      s.pos.set(
        sec.position.x + Math.cos(a) * 5,
        sec.position.y,
        sec.position.z + Math.sin(a) * 5,
      );
    } else if (s.team === 'friendly' && this.level.friendlySpawns.length > 0) {
      const sp = this.level.friendlySpawns[Math.floor(Math.random() * this.level.friendlySpawns.length)];
      s.pos.set(
        sp.position.x + (Math.random() - 0.5) * 8,
        sp.position.y,
        sp.position.z + (Math.random() - 0.5) * 8,
      );
    } else if (s.team === 'enemy' && this.level.enemySpawns.length > 0) {
      const sp = this.level.enemySpawns[Math.floor(Math.random() * this.level.enemySpawns.length)];
      s.pos.set(
        sp.position[0] + (Math.random() - 0.5) * 6,
        sp.position[1],
        sp.position[2] + (Math.random() - 0.5) * 6,
      );
    } else {
      const zSide = s.team === 'friendly' ? bounds.maxZ - 8 : bounds.minZ + 8;
      s.pos.set(
        THREE.MathUtils.lerp(bounds.minX + 8, bounds.maxX - 8, Math.random()),
        0,
        zSide,
      );
    }

    s.pos.x = THREE.MathUtils.clamp(s.pos.x, bounds.minX + 3, bounds.maxX - 3);
    s.pos.z = THREE.MathUtils.clamp(s.pos.z, bounds.minZ + 3, bounds.maxZ - 3);
    s.pos.y = this.sampleAiElevation(s.pos, this.level.stairs, this.level.colliders);
    s.prevPos.copy(s.pos);
    s.lastPos.copy(s.pos);
    s.root.position.copy(s.pos);

    // Initialize clean standing two-handed patrol pose immediately
    this.updateSoldierKinematics(s, true);
  }

  // --------------------------------------------------------------------------
  // Physical AI Frag & Smoke Grenades + Billowing Tactical Smoke Screens
  // --------------------------------------------------------------------------

  private spawnAiGrenade(req: OrdnanceRequest): void {
    let slot: ActiveAiGrenade | null = null;
    for (let i = 0; i < this.aiGrenades.length; i++) {
      if (!this.aiGrenades[i].active) {
        slot = this.aiGrenades[i];
        break;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.kind = req.kind;
    slot.team = req.team;
    slot.throwerName =
      this.soldierById.get(req.unitId)?.name ?? (req.team === 'friendly' ? 'US SQUAD' : 'OPFOR');
    slot.bounces = 0;
    slot.pos.copy(req.origin);
    slot.pos.y = Math.max(slot.pos.y, 1.35);

    // Solve ballistic arc toward target
    const dx = req.target.x - slot.pos.x;
    const dy = req.target.y - slot.pos.y;
    const dz = req.target.z - slot.pos.z;
    const horizDist = Math.hypot(dx, dz);
    const flightTime = THREE.MathUtils.clamp(horizDist / 13.5, 0.72, 1.65);

    slot.vel.set(
      dx / flightTime,
      (dy + 0.5 * GRAVITY * flightTime * flightTime) / flightTime,
      dz / flightTime,
    );
    slot.fuseTimer = req.kind === 'frag' ? Math.max(1.85, flightTime + 0.85) : Math.max(1.15, flightTime + 0.35);

    const mesh = req.kind === 'frag' ? slot.fragMesh : slot.smokeMesh;
    const otherMesh = req.kind === 'frag' ? slot.smokeMesh : slot.fragMesh;
    mesh.position.copy(slot.pos);
    mesh.visible = true;
    otherMesh.visible = false;
  }

  private applyAiFragBlastDamage(
    origin: THREE.Vector3,
    radius: number,
    maxDamage: number,
    team: 'friendly' | 'enemy',
    throwerName: string,
  ): void {
    this.tacticalAi.notifyExplosion(origin, radius, team);
    const r2 = radius * radius;
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (!s.alive || s.team === team) continue;
      const d2 = s.pos.distanceToSquared(origin);
      if (d2 > r2) continue;
      const dist = Math.sqrt(d2);
      const falloff = 1 - dist / radius;
      const dmg = maxDamage * (0.35 + 0.65 * falloff);
      s.health -= dmg;
      if (s.health <= 0) {
        this.killSoldier(s, throwerName, team, 'M67 FRAG', false, false);
      }
    }
  }

  private updateAiGrenades(dt: number, playerPos: THREE.Vector3): void {
    const colliders = this.level.colliders;
    for (let i = 0; i < this.aiGrenades.length; i++) {
      const g = this.aiGrenades[i];
      if (!g.active) continue;

      g.fuseTimer -= dt;
      g.vel.y -= GRAVITY * dt;

      const nextX = g.pos.x + g.vel.x * dt;
      const nextY = g.pos.y + g.vel.y * dt;
      const nextZ = g.pos.z + g.vel.z * dt;

      let bounced = false;
      // Floor bounce
      if (nextY <= 0.08) {
        g.pos.y = 0.08;
        if (Math.abs(g.vel.y) > 1.1) {
          g.vel.y = -g.vel.y * 0.34;
          g.vel.x *= 0.62;
          g.vel.z *= 0.62;
          bounced = true;
        } else {
          g.vel.y = 0;
          g.vel.x *= 0.82;
          g.vel.z *= 0.82;
        }
      } else {
        g.pos.y = nextY;
      }

      // Simple collider wall bounce
      this.tmpBox.min.set(nextX - 0.08, g.pos.y - 0.08, nextZ - 0.08);
      this.tmpBox.max.set(nextX + 0.08, g.pos.y + 0.08, nextZ + 0.08);
      let hitWall = false;
      for (let c = 0; c < colliders.length; c++) {
        if (this.tmpBox.intersectsBox(colliders[c].box)) {
          hitWall = true;
          break;
        }
      }
      if (hitWall) {
        g.vel.x *= -0.38;
        g.vel.z *= -0.38;
        bounced = true;
      } else {
        g.pos.x = nextX;
        g.pos.z = nextZ;
      }

      if (bounced && g.bounces < 3) {
        g.bounces++;
        this.callbacks.onGrenadeBounce?.(g.pos.clone(), g.pos.distanceTo(playerPos));
      }

      const mesh = g.kind === 'frag' ? g.fragMesh : g.smokeMesh;
      mesh.position.copy(g.pos);
      mesh.rotation.x += dt * 7.5;
      mesh.rotation.z += dt * 5.2;

      if (g.fuseTimer <= 0) {
        g.active = false;
        g.fragMesh.visible = false;
        g.smokeMesh.visible = false;
        const detPos = g.pos.clone();

        if (g.kind === 'frag') {
          this.applyAiFragBlastDamage(
            detPos,
            AI_FRAG_BLAST_RADIUS,
            AI_FRAG_MAX_DAMAGE,
            g.team,
            g.throwerName,
          );
          if (this.fragFlashLight) {
            this.fragFlashLight.position.set(detPos.x, detPos.y + 0.8, detPos.z);
            this.fragFlashLight.intensity = 18;
            this.fragFlashLight.visible = true;
            this.fragFlashTimer = 0.16;
          }
          this.callbacks.onAiFragExplode?.(detPos, AI_FRAG_BLAST_RADIUS, 1.0, g.team);
        } else {
          // Tactical smoke screen: physically blocks AI LOS for ~12s
          this.tacticalAi.registerSmokeScreen(detPos, SMOKE_SCREEN_RADIUS, SMOKE_SCREEN_DURATION);
          this.deploySmokeCloud(detPos, SMOKE_SCREEN_RADIUS, SMOKE_SCREEN_DURATION);
          this.callbacks.onSmokeDeploy?.(detPos, SMOKE_SCREEN_RADIUS);
        }
      }
    }
  }

  private deploySmokeCloud(origin: THREE.Vector3, radius: number, duration: number): void {
    // Reuse an inactive slot, or recycle the oldest cloud
    let slot = this.smokeClouds[0];
    let oldestAge = -1;
    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      if (!c.active) {
        slot = c;
        break;
      }
      if (c.age > oldestAge) {
        oldestAge = c.age;
        slot = c;
      }
    }
    if (!slot) return;

    slot.active = true;
    slot.origin.copy(origin);
    slot.radius = radius;
    slot.age = 0;
    slot.duration = duration;

    for (let p = 0; p < slot.puffs.length; p++) {
      const puff = slot.puffs[p];
      const angle = (p / slot.puffs.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const dist = p === 0 ? 0.3 : (0.35 + Math.random() * 0.62) * (radius * 0.72);
      puff.offsetX = Math.cos(angle) * dist;
      puff.offsetZ = Math.sin(angle) * dist;
      puff.offsetY = 1.15 + Math.random() * 1.65;
      puff.driftX = (Math.random() - 0.5) * 0.35;
      puff.driftZ = (Math.random() - 0.5) * 0.35;
      puff.baseScale = radius * (0.78 + Math.random() * 0.42);
      puff.phase = Math.random() * Math.PI * 2;
      puff.sprite.visible = true;
      puff.sprite.position.set(
        origin.x + puff.offsetX * 0.3,
        origin.y + 0.6,
        origin.z + puff.offsetZ * 0.3,
      );
      puff.sprite.scale.setScalar(1.2);
      puff.mat.opacity = 0.05;
    }
  }

  private updateSmokeClouds(dt: number): void {
    for (let i = 0; i < this.smokeClouds.length; i++) {
      const c = this.smokeClouds[i];
      if (!c.active) continue;

      c.age += dt;
      if (c.age >= c.duration) {
        c.active = false;
        for (let p = 0; p < c.puffs.length; p++) {
          c.puffs[p].sprite.visible = false;
          c.puffs[p].mat.opacity = 0;
        }
        continue;
      }

      // Billow expansion (0..2.2s) -> dense hold -> smooth fade-out (last 2.8s)
      const expand = THREE.MathUtils.clamp(c.age / 2.2, 0, 1);
      const easeOut = 1 - (1 - expand) * (1 - expand);
      const fadeOut = THREE.MathUtils.clamp((c.duration - c.age) / 2.8, 0, 1);
      const opacity = easeOut * fadeOut * 0.72;

      for (let p = 0; p < c.puffs.length; p++) {
        const puff = c.puffs[p];
        const swirl = Math.sin(this.elapsed * 0.9 + puff.phase) * 0.28;
        const scale = THREE.MathUtils.lerp(1.2, puff.baseScale, easeOut) * (1 + c.age * 0.025);
        puff.sprite.position.set(
          c.origin.x + puff.offsetX * easeOut + puff.driftX * c.age + swirl,
          c.origin.y + puff.offsetY * (0.45 + 0.55 * easeOut) + c.age * 0.06,
          c.origin.z + puff.offsetZ * easeOut + puff.driftZ * c.age - swirl * 0.7,
        );
        puff.sprite.scale.setScalar(scale);
        puff.mat.opacity = opacity;
      }
    }
  }

  // --------------------------------------------------------------------------
  // Rockets, Artillery Shells, Tracers
  // --------------------------------------------------------------------------

  private updateRockets(dt: number): void {
    const colliders = this.level.colliders;
    for (let i = 0; i < this.rockets.length; i++) {
      const r = this.rockets[i];
      if (!r.active) continue;

      r.life -= dt;
      r.vel.y -= RPG_GRAVITY * dt;
      const step = this.tmpV1.copy(r.vel).multiplyScalar(dt);
      const nextPos = this.tmpV2.copy(r.pos).add(step);

      let impacted = r.life <= 0 || nextPos.y <= 0.12;

      // Check level colliders
      if (!impacted) {
        this.tmpBox.min.set(nextPos.x - 0.16, nextPos.y - 0.16, nextPos.z - 0.16);
        this.tmpBox.max.set(nextPos.x + 0.16, nextPos.y + 0.16, nextPos.z + 0.16);
        for (let c = 0; c < colliders.length; c++) {
          if (this.tmpBox.intersectsBox(colliders[c].box)) {
            impacted = true;
            break;
          }
        }
      }

      // Check direct enemy hit
      if (!impacted) {
        for (let e = 0; e < this.soldiers.length; e++) {
          const sol = this.soldiers[e];
          if (!sol.alive || sol.team !== 'enemy') continue;
          if (
            Math.abs(nextPos.x - sol.pos.x) < 0.7 &&
            Math.abs(nextPos.z - sol.pos.z) < 0.7 &&
            nextPos.y >= sol.pos.y &&
            nextPos.y <= sol.pos.y + SOLDIER_HEIGHT
          ) {
            impacted = true;
            break;
          }
        }
      }

      r.pos.copy(nextPos);
      if (impacted) {
        r.active = false;
        r.mesh.visible = false;
        r.light.visible = false;
        const impactPos = r.pos.clone();
        this.applyBlastDamage(impactPos, RPG_BLAST_RADIUS, 165, 'RPG-7', true);
        this.callbacks.onRpgExplode?.(impactPos, RPG_BLAST_RADIUS, RPG_BLAST_POWER);
      } else {
        r.mesh.position.copy(r.pos);
        r.mesh.quaternion.setFromUnitVectors(this.zAxis, this.tmpV3.copy(r.vel).normalize());
        r.light.position.copy(r.pos);
      }
    }
  }

  private updateArtilleryShells(dt: number): void {
    for (let i = 0; i < this.shells.length; i++) {
      const sh = this.shells[i];
      if (!sh.active) continue;

      if (!sh.falling) {
        sh.delay -= dt;
        if (sh.delay <= 0) {
          sh.falling = true;
          sh.mesh.visible = true;
          sh.mesh.position.copy(sh.pos);
        }
        continue;
      }

      // Fast screaming descent
      const dir = this.tmpV1.copy(sh.target).sub(sh.pos);
      const dist = dir.length();
      const step = 95 * dt;
      if (dist <= step) {
        sh.active = false;
        sh.falling = false;
        sh.mesh.visible = false;
        const impact = sh.target.clone();
        this.applyBlastDamage(impact, ARTILLERY_BLAST_RADIUS, 210, 'ARTILLERY', true);
        this.callbacks.onArtilleryImpact?.(impact, ARTILLERY_BLAST_RADIUS, ARTILLERY_BLAST_POWER);
      } else {
        dir.divideScalar(dist);
        sh.pos.addScaledVector(dir, step);
        sh.mesh.position.copy(sh.pos);
      }
    }
  }

  private spawnTracer(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, friendly: boolean): void {
    const t = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % this.tracers.length;
    t.active = true;
    t.pos.copy(origin);
    t.dir.copy(dir).normalize();
    t.distLeft = maxDist;
    t.mesh.material = friendly ? this.matTracerFriendly : this.matTracerEnemy;
    t.mesh.position.copy(origin);
    t.mesh.quaternion.setFromUnitVectors(this.zAxis, t.dir);
    t.mesh.visible = true;
  }

  private updateTracers(dt: number): void {
    const step = TRACER_SPEED * dt;
    for (let i = 0; i < this.tracers.length; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      t.pos.addScaledVector(t.dir, step);
      t.distLeft -= step;
      if (t.distLeft <= 0) {
        t.active = false;
        t.mesh.visible = false;
      } else {
        t.mesh.position.copy(t.pos);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Helpers
  // --------------------------------------------------------------------------

  private runReconAutoSpot(playerPos: THREE.Vector3, playerYaw: number): void {
    const fwdX = -Math.sin(playerYaw);
    const fwdZ = -Math.cos(playerYaw);
    for (let i = 0; i < this.soldiers.length; i++) {
      const s = this.soldiers[i];
      if (!s.alive || s.team !== 'enemy') continue;
      const dx = s.pos.x - playerPos.x;
      const dz = s.pos.z - playerPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 1 || dist > 65) continue;
      const dot = (dx * fwdX + dz * fwdZ) / dist;
      if (dot > 0.84) {
        s.spottedTimer = Math.max(s.spottedTimer, 6.0);
      }
    }
  }

  private soldierCollides(x: number, y: number, z: number, colliders: ColliderBox[]): boolean {
    this.tmpBox.min.set(x - SOLDIER_RADIUS, y + 0.45, z - SOLDIER_RADIUS);
    this.tmpBox.max.set(x + SOLDIER_RADIUS, y + SOLDIER_HEIGHT, z + SOLDIER_RADIUS);
    for (let i = 0; i < colliders.length; i++) {
      if (this.tmpBox.intersectsBox(colliders[i].box)) return true;
    }
    return false;
  }

  private sampleAiElevation(pos: THREE.Vector3, stairs: StairVolume[], colliders: ColliderBox[]): number {
    // Check stairs first
    for (let i = 0; i < stairs.length; i++) {
      const st = stairs[i];
      const b = st.box;
      if (pos.x >= b.min.x && pos.x <= b.max.x && pos.z >= b.min.z && pos.z <= b.max.z) {
        if (pos.y >= st.minY - 0.9 && pos.y <= st.maxY + 0.9) {
          let t =
            st.axis === 'x'
              ? THREE.MathUtils.clamp((pos.x - b.min.x) / Math.max(0.1, b.max.x - b.min.x), 0, 1)
              : THREE.MathUtils.clamp((pos.z - b.min.z) / Math.max(0.1, b.max.z - b.min.z), 0, 1);
          if (st.direction < 0) t = 1 - t;
          return THREE.MathUtils.lerp(st.minY, st.maxY, t);
        }
      }
    }
    // Check floor slabs / rubble
    let supportY = 0;
    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i].box;
      if (pos.x >= b.min.x && pos.x <= b.max.x && pos.z >= b.min.z && pos.z <= b.max.z) {
        if (b.max.y <= pos.y + 0.55 && b.max.y > supportY) {
          supportY = b.max.y;
        }
      }
    }
    return supportY;
  }

  private triggerHitMarker(kind: HitMarkerState['kind']): void {
    this.hitMarkerKind = kind;
    this.hitMarkerDuration = kind === 'kill' || kind === 'headshot' ? 0.34 : 0.22;
    this.hitMarkerTimer = this.hitMarkerDuration;
    this.callbacks.onHitMarker?.(kind);
  }

  private awardPlayerPoints(points: number, label: string, accent: ScorePopup['accent']): void {
    this.playerScore += points;
    this.squadPoints += points;
    this.pushScorePopup(label, points, accent);
  }

  private pushScorePopup(label: string, points: number, accent: ScorePopup['accent']): void {
    this.scorePopups.push({
      id: this.nextEventId++,
      label,
      points,
      timestamp: this.elapsed,
      accent,
    });
    if (this.scorePopups.length > MAX_SCORE_POPUPS) {
      this.scorePopups.shift();
    }
  }

  private pushKillFeed(
    killer: string,
    killerTeam: 'friendly' | 'enemy',
    victim: string,
    victimTeam: 'friendly' | 'enemy',
    weapon: string,
    headshot: boolean,
  ): void {
    this.killFeed.push({
      id: this.nextEventId++,
      killer,
      killerTeam,
      victim,
      victimTeam,
      weapon,
      headshot,
      timestamp: this.elapsed,
    });
    if (this.killFeed.length > MAX_KILLFEED) {
      this.killFeed.shift();
    }
  }

  private finishMatch(result: 'victory' | 'defeat'): void {
    this.matchResult = result;
    this.callbacks.onMatchEnd?.(result);
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }
}
