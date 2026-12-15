import * as THREE from 'three';
import type { ColliderBox } from '../types/bodycam';
import type {
  BattlefieldGameMode,
  CaptureSector,
  DestructibleBuildingRef,
  NYCLevelResult,
  SoldierClass,
  StairVolume,
} from '../types/battlefield';

// ============================================================================
// Public Tactical Doctrine Types & Contracts
// ============================================================================

export type FireteamRole = 'leader' | 'rifleman' | 'mg_support' | 'breacher';

export type SquadTacticalState =
  | 'PATROL_COLUMN'
  | 'CONTACT_ENGAGE'
  | 'BOUNDING_OVERWATCH'
  | 'FLANK_MANEUVER'
  | 'BUILDING_ASSAULT'
  | 'DEFEND_SECTOR'
  | 'RETREAT_REGROUP';

export type UnitOrderBadge =
  | 'PATROL'
  | 'SUPPRESS'
  | 'FLANK'
  | 'BOUND'
  | 'OVERWATCH'
  | 'BREACH'
  | 'COVER'
  | 'RELOAD'
  | 'DEFEND'
  | 'REGROUP';

export type CoverType = 'none' | 'crouch_cover' | 'standing_corner';

export type TacticalCalloutEvent =
  | 'CONTACT'
  | 'SUPPRESSING'
  | 'FLANKING'
  | 'BOUNDING'
  | 'COVER_BLOWN'
  | 'GRENADE_OUT'
  | 'SMOKE_OUT'
  | 'TAKING_HIGH_GROUND'
  | 'RELOADING_COVER'
  | 'MAN_DOWN';

export interface TacticalCallout {
  team: 'friendly' | 'enemy';
  callsign: string;
  role: FireteamRole;
  event: TacticalCalloutEvent;
  text: string;
  position: THREE.Vector3;
  priority: 'normal' | 'urgent';
  timestamp: number;
}

export interface OrdnanceRequest {
  unitId: string;
  team: 'friendly' | 'enemy';
  kind: 'frag' | 'smoke';
  origin: THREE.Vector3;
  target: THREE.Vector3;
}

export interface TacticalUnitInput {
  id: string;
  name: string;
  team: 'friendly' | 'enemy';
  squadIndex: number;
  soldierClass: SoldierClass;
  alive: boolean;
  health: number;
  maxHealth: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  /** AI yaw convention: forward = (Math.sin(yaw), 0, Math.cos(yaw)) */
  yaw: number;
  isPlayer?: boolean;
}

export interface TacticalUnitCommand {
  unitId: string;
  fireteamId: string;
  callsign: string;
  role: FireteamRole;
  squadState: SquadTacticalState;
  order: UnitOrderBadge;

  // Navigation
  moveTarget: THREE.Vector3 | null;
  moveSpeed: number;
  sprint: boolean;

  // Stance & Directional Hard Cover
  crouchTarget: number; // 0 = standing, 1 = crouched
  inCover: boolean;
  coverType: CoverType;
  peekSide: -1 | 0 | 1; // -1 = left corner peek, 0 = none/pop-up, +1 = right corner peek
  isPeeking: boolean;
  peekOffset: THREE.Vector3;

  // Aim & Fire Discipline
  lookTarget: THREE.Vector3 | null;
  targetEntityId: string | null;
  hasDirectLos: boolean;
  shouldFire: boolean;
  isSuppressiveFire: boolean;
  fireIntervalSec: number;
  aimSpreadRad: number;
  isReloading: boolean;
  ammoInMag: number;
  maxAmmoInMag: number;

  // Suppression & Awareness
  suppression: number; // 0..1
  spottedEnemyIds: string[];
}

export interface TacticalSquadOrderSummary {
  role: string;
  order: UnitOrderBadge;
  suppressed: boolean;
}

export interface TacticalUpdateResult {
  commands: Map<string, TacticalUnitCommand>;
  ordnanceRequests: OrdnanceRequest[];
  callouts: TacticalCallout[];
  squadOrders: Record<string, TacticalSquadOrderSummary>;
}

export interface TacticalSquadAIOptions {
  onCallout?: (callout: TacticalCallout) => void;
}

// ============================================================================
// Internal Tactical State Structures
// ============================================================================

interface CoverSpot {
  position: THREE.Vector3;
  coverType: CoverType;
  peekSide: -1 | 0 | 1;
  peekDirX: number;
  peekDirZ: number;
  collider: ColliderBox;
  colliderTopY: number;
  threatDirX: number;
  threatDirZ: number;
}

interface StairNavInfo {
  stair: StairVolume;
  bottomEntry: THREE.Vector3;
  topExit: THREE.Vector3;
  buildingId: string;
}

interface SmokeVolume {
  origin: THREE.Vector3;
  radius: number;
  remainingSec: number;
}

interface InvalidatedBlastZone {
  origin: THREE.Vector3;
  radiusSq: number;
  expiresAt: number;
}

interface FireteamState {
  id: string;
  team: 'friendly' | 'enemy';
  squadIndex: number;
  label: string;
  state: SquadTacticalState;
  stateTimer: number;
  tickOffset: number;

  // Shared Squad Radio LKP (Last Known Position)
  lkpPos: THREE.Vector3 | null;
  lkpTargetId: string | null;
  lkpTime: number;
  lkpConfidence: number; // 0..1

  // Sector & Maneuver Coordination
  objectiveSectorId: string | null;
  flankSide: -1 | 1;
  boundActiveSlot: 0 | 1; // alternates between rifleman (0) and breacher (1)
  boundTimer: number;
  lastGrenadeTime: number;
  lastSmokeTime: number;
  lastContactCalloutTime: number;

  // Overwatch building assignment
  overwatchBuildingId: string | null;
  overwatchUnitId: string | null;
}

interface UnitMemory {
  unitId: string;
  team: 'friendly' | 'enemy';
  squadIndex: number;
  fireteamId: string;
  callsign: string;
  role: FireteamRole;
  tickBucket: number;

  // Perception
  visibleTargetId: string | null;
  visibleTargetPos: THREE.Vector3;
  hasDirectLos: boolean;
  spottedEnemyIds: string[];
  alertLookPos: THREE.Vector3 | null;
  alertTimer: number;

  // Cover & Peeking
  cover: CoverSpot | null;
  coverArrived: boolean;
  coverSearchCooldown: number;
  peekPhase: 'tucked' | 'peeking';
  peekTimer: number;

  // Fire Discipline & Magazine
  ammoInMag: number;
  maxAmmoInMag: number;
  isReloading: boolean;
  reloadTimer: number;
  burstRemaining: number;
  burstShotTimer: number;
  burstPauseTimer: number;

  // Ordnance
  fragsRemaining: number;
  smokesRemaining: number;

  // Morale & Suppression
  suppression: number; // 0..1
  shockTimer: number;

  // Vertical Overwatch / Stair Nav
  overwatchTarget: THREE.Vector3 | null;
  overwatchBuildingId: string | null;
  activeStair: StairNavInfo | null;

  // Navigation & Output Command
  moveTarget: THREE.Vector3 | null;
  flankWaypoint: THREE.Vector3 | null;
  order: UnitOrderBadge;
  command: TacticalUnitCommand;
}

// ============================================================================
// Constants & Military Doctrine Tunables
// ============================================================================

const VISION_RANGE_MAX = 95;
const VISION_RANGE_OVERWATCH = 112;
const VISION_HALF_FOV_COS = Math.cos(THREE.MathUtils.degToRad(57.5)); // ~115° total FOV
const PERIPHERAL_RANGE = 8.0;

const ACOUSTIC_GUNSHOT_RANGE = 65;
const ACOUSTIC_EXPLOSION_RANGE = 120;

const DISPERSION_MIN_DIST = 3.6;
const DISPERSION_IDEAL_DIST = 4.8;

const LKP_MEMORY_DURATION = 14.0;
const RELOAD_DURATION_SEC = 2.05;

const CROUCH_COVER_MIN_H = 0.68;
const CROUCH_COVER_MAX_H = 1.45;
const STANDING_COVER_MAX_H = 26.0;

const COVER_SEARCH_RADIUS = 22.0;
const COVER_STANDOFF = 0.62;
const PEEK_SIDESTEP_DIST = 0.56;

const EYE_HEIGHT_STANDING = 1.56;
const EYE_HEIGHT_CROUCHED = 1.06;
const TARGET_TORSO_OFFSET = 1.12;

const CALLOUT_GLOBAL_COOLDOWN = 2.4;
const CALLOUT_EVENT_COOLDOWN = 6.5;

const ROLE_ORDER: readonly FireteamRole[] = ['leader', 'rifleman', 'mg_support', 'breacher'];
const ROLE_SHORT_LABEL: Record<FireteamRole, string> = {
  leader: 'SL',
  rifleman: 'RFL',
  mg_support: 'MG',
  breacher: 'BRC',
};

const FRIENDLY_SQUAD_NAMES = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA'];
const ENEMY_SQUAD_NAMES = ['VOLK', 'BEAR', 'GROM', 'KOBRA'];

// ============================================================================
// TacticalSquadAI Implementation
// ============================================================================

export class TacticalSquadAI {
  private readonly level: NYCLevelResult;
  private readonly onCallout?: (callout: TacticalCallout) => void;

  private elapsed = 0;
  private tickCounter = 0;

  // Dynamic environment caches
  private coverColliders: ColliderBox[] = [];
  private lastColliderCount = -1;
  private readonly stairNavs: StairNavInfo[] = [];
  private readonly smokeVolumes: SmokeVolume[] = [];
  private readonly invalidatedZones: InvalidatedBlastZone[] = [];

  // Fireteam & Unit state maps
  private readonly fireteams = new Map<string, FireteamState>();
  private readonly units = new Map<string, UnitMemory>();
  private readonly latestInputs = new Map<string, TacticalUnitInput>();

  // Throttled radio callout tracking
  private lastGlobalCalloutTime = -10;
  private readonly lastEventCalloutTime = new Map<string, number>();
  private readonly pendingCallouts: TacticalCallout[] = [];
  private readonly pendingOrdnance: OrdnanceRequest[] = [];

  // Reusable output containers (minimal GC)
  private readonly commandOutput = new Map<string, TacticalUnitCommand>();
  private readonly squadOrdersOutput: Record<string, TacticalSquadOrderSummary> = {};

  // Scratch vectors (zero per-frame allocations in hot loops)
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();
  private readonly tmpV4 = new THREE.Vector3();
  private readonly tmpEyeA = new THREE.Vector3();
  private readonly tmpEyeB = new THREE.Vector3();

  constructor(level: NYCLevelResult, options?: TacticalSquadAIOptions) {
    this.level = level;
    this.onCallout = options?.onCallout;
    this.indexStairs();
    this.rebuildCoverColliderCache();
  }

  // --------------------------------------------------------------------------
  // Public Lifecycle & Event Notification API
  // --------------------------------------------------------------------------

  public reset(): void {
    this.elapsed = 0;
    this.tickCounter = 0;
    this.fireteams.clear();
    this.units.clear();
    this.latestInputs.clear();
    this.smokeVolumes.length = 0;
    this.invalidatedZones.length = 0;
    this.pendingCallouts.length = 0;
    this.pendingOrdnance.length = 0;
    this.lastGlobalCalloutTime = -10;
    this.lastEventCalloutTime.clear();
    this.rebuildCoverColliderCache();
  }

  public dispose(): void {
    this.fireteams.clear();
    this.units.clear();
    this.latestInputs.clear();
    this.coverColliders.length = 0;
    this.stairNavs.length = 0;
    this.smokeVolumes.length = 0;
    this.invalidatedZones.length = 0;
    this.pendingCallouts.length = 0;
    this.pendingOrdnance.length = 0;
    this.commandOutput.clear();
  }

  /** Registers an active smoke cloud that physically blocks AI line-of-sight. */
  public registerSmokeScreen(origin: THREE.Vector3, radius = 5.5, durationSec = 12.0): void {
    this.smokeVolumes.push({
      origin: origin.clone(),
      radius,
      remainingSec: durationSec,
    });
  }

  /** Acoustic awareness: gunfire alerts nearby opposing fireteams to orient, take cover, and investigate. */
  public notifyGunshot(
    origin: THREE.Vector3,
    shooterTeam: 'friendly' | 'enemy',
    shooterId?: string,
    audibleRange = ACOUSTIC_GUNSHOT_RANGE,
  ): void {
    const r2 = audibleRange * audibleRange;
    this.units.forEach((mem) => {
      if (mem.team === shooterTeam) return;
      const inp = this.latestInputs.get(mem.unitId);
      if (!inp || !inp.alive) return;

      const d2 = inp.position.distanceToSquared(origin);
      if (d2 > r2) return;

      // Orient toward sound if not already engaging a closer visual threat
      if (!mem.hasDirectLos) {
        if (!mem.alertLookPos) mem.alertLookPos = origin.clone();
        else mem.alertLookPos.copy(origin);
        mem.alertTimer = Math.max(mem.alertTimer, 4.5);
      }

      // Update fireteam LKP if stale
      const ft = this.fireteams.get(mem.fireteamId);
      if (ft && (!ft.lkpPos || this.elapsed - ft.lkpTime > 3.0)) {
        if (!ft.lkpPos) ft.lkpPos = origin.clone();
        else ft.lkpPos.copy(origin);
        ft.lkpTargetId = shooterId ?? ft.lkpTargetId;
        ft.lkpTime = this.elapsed;
        ft.lkpConfidence = Math.max(ft.lkpConfidence, 0.55);
      }
    });
  }

  /**
   * Explosion / breach notification:
   * - Immediately invalidates cover spots inside the blast radius
   * - Spikes suppression & shock on nearby soldiers
   * - Forces displaced units to bound to fresh hard cover
   * - Alerts fireteams within 120m
   */
  public notifyExplosion(
    origin: THREE.Vector3,
    radius: number,
    _sourceTeam?: 'friendly' | 'enemy',
  ): void {
    const invalidRadius = radius + 1.8;
    this.invalidatedZones.push({
      origin: origin.clone(),
      radiusSq: invalidRadius * invalidRadius,
      expiresAt: this.elapsed + 10.0,
    });

    // Force cover cache refresh so destroyed walls immediately stop counting as cover
    this.rebuildCoverColliderCache();

    const shockRadius = Math.max(radius * 2.1, 14.0);
    const shockR2 = shockRadius * shockRadius;
    const hearR2 = ACOUSTIC_EXPLOSION_RANGE * ACOUSTIC_EXPLOSION_RANGE;

    this.units.forEach((mem) => {
      const inp = this.latestInputs.get(mem.unitId);
      if (!inp || !inp.alive) return;

      // Check if unit's active cover was blown/compromised
      if (mem.cover) {
        const covDistSq = mem.cover.position.distanceToSquared(origin);
        const colliderGone = !this.level.colliders.includes(mem.cover.collider);
        if (covDistSq <= invalidRadius * invalidRadius || colliderGone) {
          mem.cover = null;
          mem.coverArrived = false;
          mem.coverSearchCooldown = 0;
          mem.suppression = Math.min(1, mem.suppression + 0.42);
          mem.shockTimer = Math.max(mem.shockTimer, 1.4);
          this.emitCallout(mem, 'COVER_BLOWN', 'COVER BLOWN! MOVING TO HARD COVER!', inp.position, 'urgent');
        }
      }

      const d2 = inp.position.distanceToSquared(origin);
      if (d2 <= shockR2) {
        const dist = Math.sqrt(d2);
        const intensity = THREE.MathUtils.clamp(1 - dist / shockRadius, 0.2, 1.0);
        mem.suppression = Math.min(1, mem.suppression + intensity * 0.65);
        mem.shockTimer = Math.max(mem.shockTimer, 0.8 + intensity * 1.1);
        mem.peekPhase = 'tucked';
        mem.peekTimer = 0.65 + intensity * 0.7;
      } else if (d2 <= hearR2 && !mem.hasDirectLos) {
        if (!mem.alertLookPos) mem.alertLookPos = origin.clone();
        else mem.alertLookPos.copy(origin);
        mem.alertTimer = Math.max(mem.alertTimer, 5.5);
      }
    });
  }

  /** Raises unit suppression when incoming rounds snap nearby; forces crouch/cover-hug. */
  public notifyNearMiss(unitId: string, amount: number, threatOrigin?: THREE.Vector3): void {
    const mem = this.units.get(unitId);
    if (!mem) return;
    mem.suppression = THREE.MathUtils.clamp(mem.suppression + amount, 0, 1);
    if (mem.suppression > 0.62) {
      mem.peekPhase = 'tucked';
      mem.peekTimer = Math.max(mem.peekTimer, 0.45 + mem.suppression * 0.6);
    }
    if (threatOrigin && !mem.hasDirectLos) {
      if (!mem.alertLookPos) mem.alertLookPos = threatOrigin.clone();
      else mem.alertLookPos.copy(threatOrigin);
      mem.alertTimer = Math.max(mem.alertTimer, 4.0);
      const ft = this.fireteams.get(mem.fireteamId);
      if (ft && (!ft.lkpPos || this.elapsed - ft.lkpTime > 2.5)) {
        if (!ft.lkpPos) ft.lkpPos = threatOrigin.clone();
        else ft.lkpPos.copy(threatOrigin);
        ft.lkpTime = this.elapsed;
        ft.lkpConfidence = Math.max(ft.lkpConfidence, 0.65);
      }
    }
  }

  /** Notifies fireteam when a soldier goes down so mates react & call out MAN_DOWN. */
  public notifyUnitKilled(unitId: string, _killerTeam: 'friendly' | 'enemy'): void {
    const victim = this.units.get(unitId);
    if (!victim) return;
    victim.cover = null;
    victim.coverArrived = false;
    victim.moveTarget = null;
    victim.overwatchTarget = null;

    const victimInp = this.latestInputs.get(unitId);
    const victimPos = victimInp ? victimInp.position : this.tmpV1.set(0, 0, 0);

    // Find surviving fireteam mate to call out MAN_DOWN
    let caller: UnitMemory | null = null;
    let callerPos = victimPos;
    this.units.forEach((mate) => {
      if (mate.fireteamId !== victim.fireteamId || mate.unitId === unitId) return;
      const inp = this.latestInputs.get(mate.unitId);
      if (!inp || !inp.alive) return;
      mate.suppression = Math.min(1, mate.suppression + 0.22);
      if (!caller || mate.role === 'leader') {
        caller = mate;
        callerPos = inp.position;
      }
    });

    if (caller) {
      this.emitCallout(
        caller,
        'MAN_DOWN',
        `MAN DOWN! ${victim.callsign} IS HIT!`,
        callerPos,
        'urgent',
      );
    }
  }

  /** Resets magazine, ordnance, and cover memory on soldier respawn. */
  public notifyUnitRespawned(unitId: string): void {
    const mem = this.units.get(unitId);
    if (!mem) return;
    mem.cover = null;
    mem.coverArrived = false;
    mem.moveTarget = null;
    mem.flankWaypoint = null;
    mem.overwatchTarget = null;
    mem.overwatchBuildingId = null;
    mem.activeStair = null;
    mem.suppression = 0;
    mem.shockTimer = 0;
    mem.isReloading = false;
    mem.reloadTimer = 0;
    mem.ammoInMag = mem.maxAmmoInMag;
    mem.fragsRemaining = mem.role === 'breacher' ? 3 : mem.role === 'leader' ? 2 : 1;
    mem.smokesRemaining = mem.role === 'leader' || mem.role === 'breacher' ? 2 : 1;
    mem.visibleTargetId = null;
    mem.hasDirectLos = false;
    mem.spottedEnemyIds.length = 0;
  }

  /**
   * Fast AABB slab-method LOS test against live `level.colliders` AND active smoke screens.
   * Zero wallhacks: destroyed walls immediately open new sightlines, smoke blocks vision.
   */
  public hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3, ignoreCollider?: ColliderBox): boolean {
    const ox = from.x;
    const oy = from.y;
    const oz = from.z;
    const dx = to.x - ox;
    const dy = to.y - oy;
    const dz = to.z - oz;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq < 0.04) return true;

    const dist = Math.sqrt(distSq);
    const invLen = 1 / dist;
    const dirX = dx * invLen;
    const dirY = dy * invLen;
    const dirZ = dz * invLen;

    // 1. Check active tactical smoke screens (ray-vs-sphere)
    for (let i = 0; i < this.smokeVolumes.length; i++) {
      const sm = this.smokeVolumes[i];
      const mx = ox - sm.origin.x;
      const my = oy - (sm.origin.y + 1.3);
      const mz = oz - sm.origin.z;
      const b = mx * dirX + my * dirY + mz * dirZ;
      const c = mx * mx + my * my + mz * mz - sm.radius * sm.radius;
      if (c <= 0) return false; // origin inside smoke
      if (b > 0) continue; // smoke behind ray origin
      const disc = b * b - c;
      if (disc >= 0) {
        const hitT = -b - Math.sqrt(disc);
        if (hitT >= 0 && hitT <= dist) return false;
      }
    }

    // 2. Check live level colliders (slab intersection)
    const invX = Math.abs(dirX) > 1e-6 ? 1 / dirX : 1e9;
    const invY = Math.abs(dirY) > 1e-6 ? 1 / dirY : 1e9;
    const invZ = Math.abs(dirZ) > 1e-6 ? 1 / dirZ : 1e9;

    const minRayX = Math.min(ox, to.x);
    const maxRayX = Math.max(ox, to.x);
    const minRayY = Math.min(oy, to.y);
    const maxRayY = Math.max(oy, to.y);
    const minRayZ = Math.min(oz, to.z);
    const maxRayZ = Math.max(oz, to.z);

    const colliders = this.level.colliders;
    for (let i = 0; i < colliders.length; i++) {
      const col = colliders[i];
      if (col === ignoreCollider) continue;
      const box = col.box;

      // Fast broadphase reject
      if (
        box.max.x < minRayX || box.min.x > maxRayX ||
        box.max.z < minRayZ || box.min.z > maxRayZ ||
        box.max.y < minRayY || box.min.y > maxRayY
      ) {
        continue;
      }

      let t1 = (box.min.x - ox) * invX;
      let t2 = (box.max.x - ox) * invX;
      let tmin = Math.min(t1, t2);
      let tmax = Math.max(t1, t2);

      t1 = (box.min.y - oy) * invY;
      t2 = (box.max.y - oy) * invY;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));
      if (tmax < tmin) continue;

      t1 = (box.min.z - oz) * invZ;
      t2 = (box.max.z - oz) * invZ;
      tmin = Math.max(tmin, Math.min(t1, t2));
      tmax = Math.min(tmax, Math.max(t1, t2));

      if (tmax >= Math.max(0.12, tmin) && tmin < dist - 0.15) {
        return false;
      }
    }

    return true;
  }

  // --------------------------------------------------------------------------
  // Main Simulation Tick (60 FPS Staggered Architecture)
  // --------------------------------------------------------------------------

  public update(
    dt: number,
    units: TacticalUnitInput[],
    sectors: CaptureSector[],
    gameMode: BattlefieldGameMode = 'conquest',
  ): TacticalUpdateResult {
    const safeDt = Math.min(Math.max(dt, 0.0001), 0.05);
    this.elapsed += safeDt;
    this.tickCounter++;

    this.pendingCallouts.length = 0;
    this.pendingOrdnance.length = 0;

    // Refresh cover cache if destruction added/removed colliders
    if (this.level.colliders.length !== this.lastColliderCount) {
      this.rebuildCoverColliderCache();
    }

    // Decay active smoke clouds & invalidated blast zones
    for (let i = this.smokeVolumes.length - 1; i >= 0; i--) {
      this.smokeVolumes[i].remainingSec -= safeDt;
      if (this.smokeVolumes[i].remainingSec <= 0) {
        this.smokeVolumes.splice(i, 1);
      }
    }
    for (let i = this.invalidatedZones.length - 1; i >= 0; i--) {
      if (this.elapsed >= this.invalidatedZones[i].expiresAt) {
        this.invalidatedZones.splice(i, 1);
      }
    }

    // 1. Register / sync all unit inputs & fireteams
    this.latestInputs.clear();
    const fireteamMembers = new Map<string, TacticalUnitInput[]>();

    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      this.latestInputs.set(u.id, u);
      if (u.isPlayer) continue;

      const ftId = `${u.team}_${u.squadIndex}`;
      let list = fireteamMembers.get(ftId);
      if (!list) {
        list = [];
        fireteamMembers.set(ftId, list);
      }
      list.push(u);

      if (!this.fireteams.has(ftId)) {
        this.createFireteam(ftId, u.team, u.squadIndex);
      }
      if (!this.units.has(u.id)) {
        this.createUnitMemory(u, ftId, list.length - 1);
      }
    }

    // 2. Staggered Fireteam Doctrine State Machine (~5 Hz per fireteam)
    let ftIdx = 0;
    this.fireteams.forEach((ft) => {
      ft.stateTimer += safeDt;
      ft.boundTimer += safeDt;
      if (ft.lkpPos) {
        const age = this.elapsed - ft.lkpTime;
        ft.lkpConfidence = THREE.MathUtils.clamp(1 - age / LKP_MEMORY_DURATION, 0, 1);
        if (age > LKP_MEMORY_DURATION) {
          ft.lkpPos = null;
          ft.lkpTargetId = null;
          ft.lkpConfidence = 0;
        }
      }

      if ((this.tickCounter + ft.tickOffset) % 12 === 0 || ft.stateTimer < 0.06) {
        const members = fireteamMembers.get(ft.id) ?? [];
        this.updateFireteamDoctrine(ft, members, sectors, gameMode);
      }
      ftIdx++;
    });

    // 3. Per-unit continuous timers + staggered perception/cover/maneuver tick
    this.commandOutput.clear();
    for (const k in this.squadOrdersOutput) {
      delete this.squadOrdersOutput[k];
    }

    for (let i = 0; i < units.length; i++) {
      const inp = units[i];
      if (inp.isPlayer) continue;

      const mem = this.units.get(inp.id);
      if (!mem) continue;

      if (!inp.alive) {
        mem.command.shouldFire = false;
        mem.command.moveTarget = null;
        mem.command.moveSpeed = 0;
        mem.command.isPeeking = false;
        mem.command.peekSide = 0;
        mem.command.peekOffset.set(0, 0, 0);
        mem.command.suppression = 0;
        this.commandOutput.set(inp.id, mem.command);
        continue;
      }

      const ft = this.fireteams.get(mem.fireteamId)!;
      const members = fireteamMembers.get(mem.fireteamId) ?? [];

      // Continuous lightweight timers
      this.stepUnitTimers(mem, safeDt);

      // Staggered perception & tactical planning (~10 Hz per soldier, 6 buckets)
      if ((this.tickCounter + mem.tickBucket) % 6 === 0) {
        this.updateUnitPerception(mem, inp, ft, units);
        this.updateUnitTacticalPlan(mem, inp, ft, members, sectors);
      }

      // Continuous execution: cover arrival, peek-and-shoot, burst cadence, dispersion steering
      this.buildUnitCommand(mem, inp, ft, members, safeDt);

      this.commandOutput.set(inp.id, mem.command);
      if (inp.team === 'friendly' && inp.squadIndex === 0) {
        this.squadOrdersOutput[inp.id] = {
          role: ROLE_SHORT_LABEL[mem.role],
          order: mem.order,
          suppressed: mem.suppression > 0.45,
        };
      }
    }

    return {
      commands: this.commandOutput,
      ordnanceRequests: this.pendingOrdnance,
      callouts: this.pendingCallouts,
      squadOrders: this.squadOrdersOutput,
    };
  }

  // --------------------------------------------------------------------------
  // Fireteam & Unit Initialization
  // --------------------------------------------------------------------------

  private createFireteam(id: string, team: 'friendly' | 'enemy', squadIndex: number): void {
    const names = team === 'friendly' ? FRIENDLY_SQUAD_NAMES : ENEMY_SQUAD_NAMES;
    const label = names[squadIndex % names.length];
    this.fireteams.set(id, {
      id,
      team,
      squadIndex,
      label,
      state: 'PATROL_COLUMN',
      stateTimer: 0,
      tickOffset: (squadIndex * 3 + (team === 'enemy' ? 6 : 0)) % 12,
      lkpPos: null,
      lkpTargetId: null,
      lkpTime: -100,
      lkpConfidence: 0,
      objectiveSectorId: null,
      flankSide: (squadIndex % 2 === 0 ? 1 : -1) as -1 | 1,
      boundActiveSlot: 0,
      boundTimer: 0,
      lastGrenadeTime: -10,
      lastSmokeTime: -10,
      lastContactCalloutTime: -10,
      overwatchBuildingId: null,
      overwatchUnitId: null,
    });
  }

  private createUnitMemory(inp: TacticalUnitInput, fireteamId: string, slotInSquad: number): void {
    const ft = this.fireteams.get(fireteamId)!;
    // Assign 4-man military fireteam roles
    let role: FireteamRole = ROLE_ORDER[slotInSquad % 4];
    if (inp.soldierClass === 'support') role = 'mg_support';
    else if (inp.soldierClass === 'assault' && slotInSquad % 4 === 3) role = 'breacher';

    const squadNum = inp.team === 'friendly' && inp.squadIndex === 0 ? slotInSquad + 2 : (slotInSquad % 4) + 1;
    const callsign = `${ft.label}-${squadNum}`;
    const maxAmmo = role === 'mg_support' ? 60 : 30;

    const cmd: TacticalUnitCommand = {
      unitId: inp.id,
      fireteamId,
      callsign,
      role,
      squadState: ft.state,
      order: 'PATROL',
      moveTarget: null,
      moveSpeed: 0,
      sprint: false,
      crouchTarget: 0,
      inCover: false,
      coverType: 'none',
      peekSide: 0,
      isPeeking: false,
      peekOffset: new THREE.Vector3(),
      lookTarget: null,
      targetEntityId: null,
      hasDirectLos: false,
      shouldFire: false,
      isSuppressiveFire: false,
      fireIntervalSec: role === 'mg_support' ? 0.095 : 0.125,
      aimSpreadRad: 0.035,
      isReloading: false,
      ammoInMag: maxAmmo,
      maxAmmoInMag: maxAmmo,
      suppression: 0,
      spottedEnemyIds: [],
    };

    const mem: UnitMemory = {
      unitId: inp.id,
      team: inp.team,
      squadIndex: inp.squadIndex,
      fireteamId,
      callsign,
      role,
      tickBucket: this.units.size % 6,
      visibleTargetId: null,
      visibleTargetPos: new THREE.Vector3(),
      hasDirectLos: false,
      spottedEnemyIds: [],
      alertLookPos: null,
      alertTimer: 0,
      cover: null,
      coverArrived: false,
      coverSearchCooldown: 0,
      peekPhase: 'peeking',
      peekTimer: 1.0,
      ammoInMag: maxAmmo,
      maxAmmoInMag: maxAmmo,
      isReloading: false,
      reloadTimer: 0,
      burstRemaining: role === 'mg_support' ? 8 : 4,
      burstShotTimer: 0.25 + Math.random() * 0.4,
      burstPauseTimer: 0,
      fragsRemaining: role === 'breacher' ? 3 : role === 'leader' ? 2 : 1,
      smokesRemaining: role === 'leader' || role === 'breacher' ? 2 : 1,
      suppression: 0,
      shockTimer: 0,
      overwatchTarget: null,
      overwatchBuildingId: null,
      activeStair: null,
      moveTarget: null,
      flankWaypoint: null,
      order: 'PATROL',
      command: cmd,
    };

    this.units.set(inp.id, mem);
  }

  // --------------------------------------------------------------------------
  // Fireteam Doctrine State Machine
  // --------------------------------------------------------------------------

  private updateFireteamDoctrine(
    ft: FireteamState,
    members: TacticalUnitInput[],
    sectors: CaptureSector[],
    gameMode: BattlefieldGameMode,
  ): void {
    let aliveCount = 0;
    let avgHealthFrac = 0;
    let avgSuppression = 0;
    let anyDirectContact = false;
    let centroidX = 0;
    let centroidZ = 0;

    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (!m.alive) continue;
      aliveCount++;
      centroidX += m.position.x;
      centroidZ += m.position.z;
      avgHealthFrac += m.health / Math.max(1, m.maxHealth);
      const mem = this.units.get(m.id);
      if (mem) {
        avgSuppression += mem.suppression;
        if (mem.hasDirectLos && mem.visibleTargetId) {
          anyDirectContact = true;
        }
      }
    }

    if (aliveCount === 0) {
      ft.state = 'PATROL_COLUMN';
      return;
    }

    avgHealthFrac /= aliveCount;
    avgSuppression /= aliveCount;
    centroidX /= aliveCount;
    centroidZ /= aliveCount;

    // 1. Choose or refresh objective sector
    const objSector = this.pickObjectiveSector(ft, centroidX, centroidZ, sectors, gameMode);
    ft.objectiveSectorId = objSector ? objSector.id : null;

    // 2. Alternate bounding overwatch slot every ~3.4s while maneuvering
    if (ft.boundTimer > 3.4) {
      ft.boundTimer = 0;
      ft.boundActiveSlot = ft.boundActiveSlot === 0 ? 1 : 0;
    }

    // 3. Validate overwatch building still stands
    if (ft.overwatchBuildingId) {
      const b = this.level.buildings.find((x) => x.id === ft.overwatchBuildingId);
      if (!b || b.collapsed || b.integrity < 0.35) {
        ft.overwatchBuildingId = null;
        ft.overwatchUnitId = null;
      }
    }

    // 4. State machine transitions (authentic infantry doctrine)
    const hasThreat = anyDirectContact || (ft.lkpPos !== null && ft.lkpConfidence > 0.25);
    const prevState = ft.state;
    let nextState: SquadTacticalState = ft.state;

    if (aliveCount <= 1 && (avgHealthFrac < 0.45 || avgSuppression > 0.72) && hasThreat) {
      nextState = 'RETREAT_REGROUP';
    } else if (avgSuppression > 0.78 && avgHealthFrac < 0.55 && hasThreat) {
      nextState = 'RETREAT_REGROUP';
    } else if (hasThreat) {
      const threatDist = ft.lkpPos
        ? Math.hypot(ft.lkpPos.x - centroidX, ft.lkpPos.z - centroidZ)
        : 30;

      if (prevState === 'PATROL_COLUMN' || prevState === 'DEFEND_SECTOR') {
        // Immediate reaction to contact: drop into hard cover & establish base of fire
        nextState = 'CONTACT_ENGAGE';
      } else if (prevState === 'CONTACT_ENGAGE' && ft.stateTimer > 2.2) {
        // After establishing base of fire, transition to Fire-and-Maneuver
        if (threatDist < 24 && objSector?.buildingId) {
          nextState = 'BUILDING_ASSAULT';
        } else if (aliveCount >= 2) {
          nextState = Math.random() < 0.58 ? 'FLANK_MANEUVER' : 'BOUNDING_OVERWATCH';
        }
      } else if (prevState === 'FLANK_MANEUVER' && ft.stateTimer > 9.5) {
        nextState = 'BOUNDING_OVERWATCH';
      } else if (prevState === 'BOUNDING_OVERWATCH' && ft.stateTimer > 8.5) {
        nextState = 'FLANK_MANEUVER';
      } else if (prevState === 'RETREAT_REGROUP' && avgSuppression < 0.35 && ft.stateTimer > 4.0) {
        nextState = 'CONTACT_ENGAGE';
      }
    } else {
      // No active contact
      if (objSector && objSector.owner === ft.team && !objSector.contested) {
        nextState = 'DEFEND_SECTOR';
      } else if (
        objSector &&
        objSector.buildingId &&
        Math.hypot(objSector.position.x - centroidX, objSector.position.z - centroidZ) < 22
      ) {
        nextState = 'BUILDING_ASSAULT';
      } else {
        nextState = 'PATROL_COLUMN';
      }
    }

    if (nextState !== prevState) {
      ft.state = nextState;
      ft.stateTimer = 0;

      // Flip flank side occasionally so maneuvers feel dynamic
      if (nextState === 'FLANK_MANEUVER') {
        ft.flankSide = this.chooseFlankSide(centroidX, centroidZ, ft.lkpPos);
        this.emitSquadEventCallout(ft, members, 'FLANKING', 'BASE OF FIRE SET — MANEUVER ELEMENT FLANKING!');
      } else if (nextState === 'BOUNDING_OVERWATCH') {
        this.emitSquadEventCallout(ft, members, 'BOUNDING', 'BOUNDING OVERWATCH! COVER ME, MOVING!');
      } else if (nextState === 'RETREAT_REGROUP') {
        this.tryRequestSmoke(ft, members, centroidX, centroidZ);
      }
    }

    // 5. Assign vertical overwatch soldier when defending or approaching a contested sector
    if (
      objSector &&
      !ft.overwatchUnitId &&
      (ft.state === 'DEFEND_SECTOR' || ft.state === 'CONTACT_ENGAGE' || ft.state === 'BOUNDING_OVERWATCH')
    ) {
      this.tryAssignVerticalOverwatch(ft, members, objSector);
    }

    // 6. Tactical ordnance decisions (frag entrenched LKP / smoke when pinned)
    if (hasThreat && ft.lkpPos) {
      if (avgSuppression > 0.65 && this.elapsed - ft.lastSmokeTime > 16.0) {
        this.tryRequestSmoke(ft, members, centroidX, centroidZ);
      } else if (this.elapsed - ft.lastGrenadeTime > 11.0) {
        this.tryRequestFrag(ft, members);
      }
    }
  }

  private pickObjectiveSector(
    ft: FireteamState,
    cx: number,
    cz: number,
    sectors: CaptureSector[],
    gameMode: BattlefieldGameMode,
  ): CaptureSector | null {
    if (sectors.length === 0) return null;

    let best: CaptureSector | null = null;
    let bestScore = -Infinity;
    const isDefenderSquad = ft.squadIndex % 2 === 1;

    for (let i = 0; i < sectors.length; i++) {
      const s = sectors[i];
      const dist = Math.hypot(s.position.x - cx, s.position.z - cz);
      let score = -dist * 0.09;

      if (s.contested) score += 18;
      if (s.owner !== ft.team) {
        score += isDefenderSquad ? 6 : 15;
      } else if (isDefenderSquad) {
        score += 11;
      }

      // Breakthrough: attackers prioritize uncaptured sectors in order
      if (gameMode === 'breakthrough' && ft.team === 'friendly' && s.owner !== 'friendly') {
        score += 14 - i * 2.5;
      }

      // Slight sticky bonus for current objective so squads don't oscillate
      if (s.id === ft.objectiveSectorId) score += 5.5;

      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  private chooseFlankSide(cx: number, cz: number, threatPos: THREE.Vector3 | null): -1 | 1 {
    if (!threatPos) return Math.random() < 0.5 ? -1 : 1;
    const dx = threatPos.x - cx;
    const dz = threatPos.z - cz;
    const len = Math.max(0.1, Math.hypot(dx, dz));
    const perpX = -dz / len;
    const perpZ = dx / len;
    const bounds = this.level.mapBounds;

    const leftX = cx + perpX * 14;
    const leftZ = cz + perpZ * 14;
    const rightX = cx - perpX * 14;
    const rightZ = cz - perpZ * 14;

    const leftIn =
      leftX > bounds.minX + 6 && leftX < bounds.maxX - 6 &&
      leftZ > bounds.minZ + 6 && leftZ < bounds.maxZ - 6;
    const rightIn =
      rightX > bounds.minX + 6 && rightX < bounds.maxX - 6 &&
      rightZ > bounds.minZ + 6 && rightZ < bounds.maxZ - 6;

    if (leftIn && !rightIn) return 1;
    if (rightIn && !leftIn) return -1;
    return Math.random() < 0.5 ? 1 : -1;
  }

  // --------------------------------------------------------------------------
  // Realistic Perception (Vision Cone + Peripheral + Ray-vs-Collider + Smoke)
  // --------------------------------------------------------------------------

  private updateUnitPerception(
    mem: UnitMemory,
    inp: TacticalUnitInput,
    ft: FireteamState,
    allUnits: TacticalUnitInput[],
  ): void {
    const fwdX = Math.sin(inp.yaw);
    const fwdZ = Math.cos(inp.yaw);
    const isElevated = inp.position.y > 2.5;
    const maxRange = isElevated ? VISION_RANGE_OVERWATCH : VISION_RANGE_MAX;
    const maxRangeSq = maxRange * maxRange;

    const eyeOffset = mem.command.crouchTarget > 0.5 && !mem.command.isPeeking
      ? EYE_HEIGHT_CROUCHED
      : EYE_HEIGHT_STANDING;
    this.tmpEyeA.set(
      inp.position.x + mem.command.peekOffset.x,
      inp.position.y + eyeOffset,
      inp.position.z + mem.command.peekOffset.z,
    );

    let bestTargetId: string | null = null;
    let bestScore = -Infinity;
    mem.spottedEnemyIds.length = 0;

    for (let i = 0; i < allUnits.length; i++) {
      const other = allUnits[i];
      if (!other.alive || other.team === inp.team) continue;

      const dx = other.position.x - inp.position.x;
      const dy = other.position.y - inp.position.y;
      const dz = other.position.z - inp.position.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > maxRangeSq) continue;

      const horizDist = Math.hypot(dx, dz);
      // Vision cone check (~115° FOV), with 360° peripheral awareness within 8m
      if (horizDist > PERIPHERAL_RANGE) {
        const dot = (dx * fwdX + dz * fwdZ) / Math.max(0.01, horizDist);
        if (dot < VISION_HALF_FOV_COS) continue;
      }

      // True raycast LOS against live level colliders & smoke screens
      this.tmpEyeB.set(other.position.x, other.position.y + TARGET_TORSO_OFFSET, other.position.z);
      if (!this.hasLineOfSight(this.tmpEyeA, this.tmpEyeB)) {
        continue;
      }

      mem.spottedEnemyIds.push(other.id);

      // Threat priority: closer enemies & current target prioritized
      const dist = Math.sqrt(d2);
      let score = 120 - dist;
      if (other.id === mem.visibleTargetId) score += 12;
      if (other.isPlayer) score += 4;
      if (score > bestScore) {
        bestScore = score;
        bestTargetId = other.id;
        mem.visibleTargetPos.copy(other.position);
      }
    }

    if (bestTargetId) {
      const wasInContact = ft.lkpPos !== null && ft.lkpConfidence > 0.4;
      mem.visibleTargetId = bestTargetId;
      mem.hasDirectLos = true;

      // Broadcast contact to fireteam radio LKP
      if (!ft.lkpPos) ft.lkpPos = mem.visibleTargetPos.clone();
      else ft.lkpPos.copy(mem.visibleTargetPos);
      ft.lkpTargetId = bestTargetId;
      ft.lkpTime = this.elapsed;
      ft.lkpConfidence = 1.0;

      if (!wasInContact && this.elapsed - ft.lastContactCalloutTime > 12.0) {
        ft.lastContactCalloutTime = this.elapsed;
        const bearing = this.computeCardinalBearing(inp.position, mem.visibleTargetPos);
        const distMeters = Math.round(inp.position.distanceTo(mem.visibleTargetPos));
        this.emitCallout(
          mem,
          'CONTACT',
          `CONTACT ${bearing}, ${distMeters} METERS!`,
          inp.position,
          'urgent',
        );
      }
    } else {
      mem.visibleTargetId = null;
      mem.hasDirectLos = false;
    }
  }

  // --------------------------------------------------------------------------
  // Individual Tactical Planning (Cover, Flanking, Bounding, Overwatch)
  // --------------------------------------------------------------------------

  private updateUnitTacticalPlan(
    mem: UnitMemory,
    inp: TacticalUnitInput,
    ft: FireteamState,
    members: TacticalUnitInput[],
    sectors: CaptureSector[],
  ): void {
    const threatPos = mem.hasDirectLos
      ? mem.visibleTargetPos
      : ft.lkpPos ?? mem.alertLookPos;

    // Validate existing cover (check if collider was destroyed or threat angle shifted >75°)
    if (mem.cover) {
      const colliderAlive = this.level.colliders.includes(mem.cover.collider);
      let angleValid = true;
      if (threatPos) {
        const tx = threatPos.x - mem.cover.position.x;
        const tz = threatPos.z - mem.cover.position.z;
        const tLen = Math.max(0.01, Math.hypot(tx, tz));
        const dot = (tx / tLen) * mem.cover.threatDirX + (tz / tLen) * mem.cover.threatDirZ;
        if (dot < 0.25) angleValid = false; // flanked! cover no longer protects from threat
      }
      if (!colliderAlive || !angleValid || this.isPointInBlastZone(mem.cover.position)) {
        mem.cover = null;
        mem.coverArrived = false;
      }
    }

    // 1. Vertical Overwatch execution (climb stairs to 2nd/3rd floor or roof)
    if (ft.overwatchUnitId === mem.unitId && mem.overwatchTarget) {
      const bldg = this.level.buildings.find((b) => b.id === mem.overwatchBuildingId);
      if (!bldg || bldg.collapsed) {
        mem.overwatchTarget = null;
        mem.overwatchBuildingId = null;
        mem.activeStair = null;
        ft.overwatchUnitId = null;
      } else {
        mem.order = 'OVERWATCH';
        const dy = mem.overwatchTarget.y - inp.position.y;
        if (dy > 0.85 && mem.activeStair) {
          // Guide soldier up stair volume
          const distToBottom = Math.hypot(
            inp.position.x - mem.activeStair.bottomEntry.x,
            inp.position.z - mem.activeStair.bottomEntry.z,
          );
          if (inp.position.y < mem.activeStair.stair.minY + 0.6 && distToBottom > 2.2) {
            this.setMoveTarget(mem, mem.activeStair.bottomEntry);
          } else {
            this.setMoveTarget(mem, mem.activeStair.topExit);
          }
        } else {
          this.setMoveTarget(mem, mem.overwatchTarget);
        }
        return;
      }
    }

    // 2. Retreat / Regroup
    if (ft.state === 'RETREAT_REGROUP' && threatPos) {
      mem.order = 'REGROUP';
      const awayX = inp.position.x - threatPos.x;
      const awayZ = inp.position.z - threatPos.z;
      const len = Math.max(0.1, Math.hypot(awayX, awayZ));
      const anchor = this.tmpV1.set(
        inp.position.x + (awayX / len) * 16,
        inp.position.y,
        inp.position.z + (awayZ / len) * 16,
      );
      this.clampToMap(anchor);
      const retreatCover = this.findDirectionalCover(anchor, threatPos, inp.position.y, mem.unitId, members);
      if (retreatCover) {
        mem.cover = retreatCover;
        mem.coverArrived = false;
        this.setMoveTarget(mem, retreatCover.position);
      } else {
        this.setMoveTarget(mem, anchor);
      }
      return;
    }

    // 3. Fire-and-Maneuver on Contact
    const isBaseOfFire = mem.role === 'leader' || mem.role === 'mg_support';

    if (
      threatPos &&
      (ft.state === 'CONTACT_ENGAGE' ||
        ft.state === 'BOUNDING_OVERWATCH' ||
        ft.state === 'FLANK_MANEUVER' ||
        ft.state === 'BUILDING_ASSAULT')
    ) {
      if (isBaseOfFire || ft.state === 'CONTACT_ENGAGE') {
        // Base of Fire: lock into hard directional cover & suppress
        mem.order = mem.role === 'mg_support' ? 'SUPPRESS' : 'COVER';
        if (!mem.cover && mem.coverSearchCooldown <= 0) {
          mem.coverSearchCooldown = 1.4;
          const cov = this.findDirectionalCover(inp.position, threatPos, inp.position.y, mem.unitId, members);
          if (cov) {
            mem.cover = cov;
            mem.coverArrived = false;
            this.setMoveTarget(mem, cov.position);
          }
        } else if (mem.cover) {
          this.setMoveTarget(mem, mem.cover.position);
        }
        return;
      }

      // Maneuver Element (Rifleman + Breacher)
      const mySlot: 0 | 1 = mem.role === 'breacher' ? 1 : 0;

      if (ft.state === 'FLANK_MANEUVER') {
        mem.order = 'FLANK';
        const distToThreat = Math.hypot(threatPos.x - inp.position.x, threatPos.z - inp.position.z);
        if (!mem.cover || (mem.coverArrived && distToThreat > 13 && mem.coverSearchCooldown <= 0)) {
          mem.coverSearchCooldown = 2.6;
          // L-shaped flank angle: ±55° to ±95° relative to threat vector
          const toThreatYaw = Math.atan2(threatPos.x - inp.position.x, threatPos.z - inp.position.z);
          const flankAngleRad = THREE.MathUtils.degToRad(65 + (mySlot === 1 ? 18 : 0)) * ft.flankSide;
          const stepDist = Math.min(14, Math.max(8, distToThreat * 0.55));
          const anchor = this.tmpV1.set(
            inp.position.x + Math.sin(toThreatYaw + flankAngleRad) * stepDist,
            inp.position.y,
            inp.position.z + Math.cos(toThreatYaw + flankAngleRad) * stepDist,
          );
          this.clampToMap(anchor);
          const flankCover = this.findDirectionalCover(anchor, threatPos, inp.position.y, mem.unitId, members);
          if (flankCover) {
            mem.cover = flankCover;
            mem.coverArrived = false;
            this.setMoveTarget(mem, flankCover.position);
          } else {
            mem.cover = null;
            this.setMoveTarget(mem, anchor);
          }
        }
        return;
      }

      if (ft.state === 'BOUNDING_OVERWATCH') {
        if (ft.boundActiveSlot === mySlot) {
          // Active bounder: sprint forward 10–14m to next hard cover
          mem.order = 'BOUND';
          if (mem.coverSearchCooldown <= 0 || !mem.moveTarget) {
            mem.coverSearchCooldown = 2.4;
            const dx = threatPos.x - inp.position.x;
            const dz = threatPos.z - inp.position.z;
            const dist = Math.max(0.1, Math.hypot(dx, dz));
            const advance = Math.min(12.5, Math.max(6, dist - 10));
            const lateral = (mySlot === 0 ? -1 : 1) * 4.5;
            const fwdX = dx / dist;
            const fwdZ = dz / dist;
            const anchor = this.tmpV1.set(
              inp.position.x + fwdX * advance - fwdZ * lateral,
              inp.position.y,
              inp.position.z + fwdZ * advance + fwdX * lateral,
            );
            this.clampToMap(anchor);
            const nextCov = this.findDirectionalCover(anchor, threatPos, inp.position.y, mem.unitId, members);
            if (nextCov) {
              mem.cover = nextCov;
              mem.coverArrived = false;
              this.setMoveTarget(mem, nextCov.position);
            } else {
              this.setMoveTarget(mem, anchor);
            }
          }
        } else {
          // Overwatch partner: hold cover & suppress while buddy bounds
          mem.order = 'OVERWATCH';
          if (!mem.cover && mem.coverSearchCooldown <= 0) {
            mem.coverSearchCooldown = 1.6;
            const cov = this.findDirectionalCover(inp.position, threatPos, inp.position.y, mem.unitId, members);
            if (cov) {
              mem.cover = cov;
              mem.coverArrived = false;
              this.setMoveTarget(mem, cov.position);
            }
          }
        }
        return;
      }

      if (ft.state === 'BUILDING_ASSAULT') {
        mem.order = 'BREACH';
        const sec = sectors.find((s) => s.id === ft.objectiveSectorId);
        const assaultPos = sec ? sec.position : threatPos;
        const angle = (mySlot === 0 ? -0.45 : 0.45) + ft.flankSide * 0.3;
        const target = this.tmpV1.set(
          assaultPos.x + Math.cos(angle) * 4.5,
          assaultPos.y,
          assaultPos.z + Math.sin(angle) * 4.5,
        );
        this.clampToMap(target);
        this.setMoveTarget(mem, target);
        return;
      }
    }

    // 4. Patrol Column / Defend Sector (no immediate contact)
    const objSector = sectors.find((s) => s.id === ft.objectiveSectorId) ?? sectors[0] ?? null;
    if (!objSector) return;

    const slotIdx = ROLE_ORDER.indexOf(mem.role);
    if (ft.state === 'DEFEND_SECTOR') {
      mem.order = 'DEFEND';
      // Interlocking 90° defensive sectors around capture point with hard cover
      const guardAngle = (slotIdx / 4) * Math.PI * 2 + ft.squadIndex * 0.6;
      const guardRadius = Math.min(objSector.radius * 0.85, 8.5);
      const anchor = this.tmpV1.set(
        objSector.position.x + Math.cos(guardAngle) * guardRadius,
        objSector.position.y,
        objSector.position.z + Math.sin(guardAngle) * guardRadius,
      );
      this.clampToMap(anchor);
      if (!mem.cover && mem.coverSearchCooldown <= 0) {
        mem.coverSearchCooldown = 2.5;
        const outwardThreat = this.tmpV2.set(
          objSector.position.x + Math.cos(guardAngle) * 35,
          objSector.position.y,
          objSector.position.z + Math.sin(guardAngle) * 35,
        );
        const cov = this.findDirectionalCover(anchor, outwardThreat, inp.position.y, mem.unitId, members);
        if (cov) {
          mem.cover = cov;
          mem.coverArrived = false;
          this.setMoveTarget(mem, cov.position);
          return;
        }
      }
      if (!mem.cover) {
        this.setMoveTarget(mem, anchor);
      }
    } else {
      mem.order = 'PATROL';
      // Tactical staggered wedge/column formation (4–6m dispersion)
      const dirX = objSector.position.x - inp.position.x;
      const dirZ = objSector.position.z - inp.position.z;
      const dist = Math.max(0.1, Math.hypot(dirX, dirZ));
      const nx = dirX / dist;
      const nz = dirZ / dist;
      const perpX = -nz;
      const perpZ = nx;

      // Offset each role cleanly in wedge/staggered column
      const lateralOffsets = [0, -4.5, 4.5, -2.5];
      const depthOffsets = [2.0, -1.5, -2.5, -5.0];
      const lat = lateralOffsets[slotIdx % 4];
      const dep = depthOffsets[slotIdx % 4];

      const dest = this.tmpV1.set(
        objSector.position.x + perpX * lat + nx * dep,
        objSector.position.y,
        objSector.position.z + perpZ * lat + nz * dep,
      );
      this.clampToMap(dest);
      this.setMoveTarget(mem, dest);
    }
  }

  // --------------------------------------------------------------------------
  // Per-Frame Execution (Peek-and-Shoot, Reload-in-Cover, Burst, Dispersion)
  // --------------------------------------------------------------------------

  private stepUnitTimers(mem: UnitMemory, dt: number): void {
    if (mem.coverSearchCooldown > 0) mem.coverSearchCooldown = Math.max(0, mem.coverSearchCooldown - dt);
    if (mem.alertTimer > 0) {
      mem.alertTimer -= dt;
      if (mem.alertTimer <= 0) mem.alertLookPos = null;
    }
    if (mem.shockTimer > 0) mem.shockTimer = Math.max(0, mem.shockTimer - dt);

    // Suppression decay (faster when hunkered behind hard cover)
    const decayRate = mem.cover && mem.coverArrived ? 0.22 : 0.09;
    if (mem.suppression > 0) {
      mem.suppression = Math.max(0, mem.suppression - decayRate * dt);
    }

    // Reload timer
    if (mem.isReloading) {
      mem.reloadTimer -= dt;
      if (mem.reloadTimer <= 0) {
        mem.isReloading = false;
        mem.ammoInMag = mem.maxAmmoInMag;
        mem.burstRemaining = mem.role === 'mg_support' ? 8 : 4;
      }
    }

    if (mem.burstShotTimer > 0) mem.burstShotTimer = Math.max(0, mem.burstShotTimer - dt);
    if (mem.burstPauseTimer > 0) mem.burstPauseTimer = Math.max(0, mem.burstPauseTimer - dt);
    if (mem.peekTimer > 0) mem.peekTimer = Math.max(0, mem.peekTimer - dt);
  }

  private buildUnitCommand(
    mem: UnitMemory,
    inp: TacticalUnitInput,
    ft: FireteamState,
    members: TacticalUnitInput[],
    _dt: number,
  ): void {
    const cmd = mem.command;
    cmd.squadState = ft.state;
    cmd.suppression = mem.suppression;
    cmd.isReloading = mem.isReloading;
    cmd.ammoInMag = mem.ammoInMag;
    cmd.spottedEnemyIds = mem.spottedEnemyIds;
    cmd.shouldFire = false;
    cmd.isSuppressiveFire = false;

    // 1. Check arrival at hard cover
    let inCover = false;
    if (mem.cover) {
      const dx = mem.cover.position.x - inp.position.x;
      const dz = mem.cover.position.z - inp.position.z;
      if (dx * dx + dz * dz < 1.35 * 1.35) {
        mem.coverArrived = true;
        inCover = true;
      } else {
        mem.coverArrived = false;
      }
    }
    cmd.inCover = inCover;
    cmd.coverType = inCover && mem.cover ? mem.cover.coverType : 'none';

    // 2. Navigation target + Tactical Dispersion steering (3.5–6m spacing)
    if (mem.moveTarget && !inCover) {
      const dx = mem.moveTarget.x - inp.position.x;
      const dz = mem.moveTarget.z - inp.position.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > 1.0) {
        this.tmpV3.copy(mem.moveTarget);
        this.applyDispersionSteering(this.tmpV3, inp, members);
        if (!cmd.moveTarget) cmd.moveTarget = this.tmpV3.clone();
        else cmd.moveTarget.copy(this.tmpV3);

        const isBounding = mem.order === 'BOUND' || mem.order === 'FLANK' || mem.order === 'REGROUP' || mem.shockTimer > 0;
        cmd.sprint = isBounding && !mem.hasDirectLos;
        cmd.moveSpeed = cmd.sprint
          ? 4.15
          : mem.hasDirectLos
            ? 2.25
            : mem.order === 'PATROL'
              ? 3.15
              : 3.45;
        if (mem.suppression > 0.55) {
          cmd.moveSpeed *= 0.82;
        }
      } else {
        cmd.moveTarget = null;
        cmd.moveSpeed = 0;
        cmd.sprint = false;
      }
    } else {
      cmd.moveTarget = null;
      cmd.moveSpeed = 0;
      cmd.sprint = false;
    }

    // 3. Look & Engagement Target (direct LOS preferred; else LKP for suppression)
    const canSuppressLkp =
      !mem.hasDirectLos &&
      ft.lkpPos !== null &&
      ft.lkpConfidence > 0.35 &&
      (mem.role === 'mg_support' || mem.role === 'leader' || mem.order === 'SUPPRESS' || mem.order === 'OVERWATCH');

    const engagePos = mem.hasDirectLos
      ? mem.visibleTargetPos
      : canSuppressLkp
        ? ft.lkpPos
        : mem.alertLookPos ?? ft.lkpPos;

    if (engagePos) {
      if (!cmd.lookTarget) cmd.lookTarget = engagePos.clone();
      else cmd.lookTarget.copy(engagePos);
    } else {
      cmd.lookTarget = null;
    }
    cmd.targetEntityId = mem.hasDirectLos ? mem.visibleTargetId : null;
    cmd.hasDirectLos = mem.hasDirectLos;

    // 4. Reload-in-cover & Suppression Stance / Corner Pieing
    const pinnedBySuppression = mem.suppression > 0.72 || mem.shockTimer > 0;

    if (mem.isReloading) {
      mem.order = 'RELOAD';
      cmd.order = 'RELOAD';
      cmd.crouchTarget = 1.0;
      cmd.isPeeking = false;
      cmd.peekSide = 0;
      cmd.peekOffset.set(0, 0, 0);
      return;
    }

    cmd.order = mem.order;

    if (inCover && mem.cover) {
      // Peek-and-shoot cycle behind hard cover
      if (pinnedBySuppression) {
        mem.peekPhase = 'tucked';
        mem.peekTimer = Math.max(mem.peekTimer, 0.5);
      } else if (mem.peekTimer <= 0) {
        if (mem.peekPhase === 'tucked' && engagePos) {
          mem.peekPhase = 'peeking';
          mem.peekTimer = mem.role === 'mg_support' ? 2.2 + Math.random() * 1.1 : 1.35 + Math.random() * 0.85;
        } else {
          mem.peekPhase = 'tucked';
          mem.peekTimer = 0.75 + Math.random() * 0.7 + mem.suppression * 0.85;
        }
      }

      const peeking = mem.peekPhase === 'peeking' && engagePos !== null && !pinnedBySuppression;
      cmd.isPeeking = peeking;

      if (mem.cover.coverType === 'crouch_cover') {
        cmd.crouchTarget = peeking ? 0.22 : 1.0;
        cmd.peekSide = 0;
        cmd.peekOffset.set(0, 0, 0);
      } else {
        // standing_corner: lean/sidestep out along clear peek side
        cmd.crouchTarget = pinnedBySuppression ? 0.88 : 0.35;
        cmd.peekSide = peeking ? mem.cover.peekSide : 0;
        if (peeking && mem.cover.peekSide !== 0) {
          cmd.peekOffset.set(
            mem.cover.peekDirX * PEEK_SIDESTEP_DIST,
            0,
            mem.cover.peekDirZ * PEEK_SIDESTEP_DIST,
          );
        } else {
          cmd.peekOffset.set(0, 0, 0);
        }
      }
    } else {
      // Exposed / moving
      cmd.isPeeking = false;
      cmd.peekSide = 0;
      cmd.peekOffset.set(0, 0, 0);
      if (pinnedBySuppression) {
        cmd.crouchTarget = 0.95;
      } else if (mem.hasDirectLos && cmd.moveSpeed < 1.5) {
        cmd.crouchTarget = 0.72;
      } else {
        cmd.crouchTarget = 0;
      }
    }

    // 5. Controlled Burst Fire Discipline & Suppressive Fire
    const readyToShoot =
      engagePos !== null &&
      !pinnedBySuppression &&
      (!inCover || cmd.isPeeking) &&
      (mem.hasDirectLos || canSuppressLkp);

    if (readyToShoot && engagePos) {
      const dist = inp.position.distanceTo(engagePos);
      const maxFireDist = mem.role === 'mg_support' || mem.order === 'OVERWATCH' ? 88 : 68;
      if (dist <= maxFireDist && mem.burstPauseTimer <= 0 && mem.burstShotTimer <= 0) {
        if (mem.ammoInMag <= 0) {
          this.startReload(mem, inp);
        } else {
          // Verify LOS from peeked firing position for direct fire (suppressive fire may target LKP corner)
          const isSuppressive = !mem.hasDirectLos;
          let fireAllowed = true;
          if (isSuppressive) {
            // Only lay suppressive fire if we have LOS to the LKP area (don't shoot into a wall 1m in front)
            this.tmpEyeA.set(
              inp.position.x + cmd.peekOffset.x,
              inp.position.y + (cmd.crouchTarget > 0.5 ? EYE_HEIGHT_CROUCHED : EYE_HEIGHT_STANDING),
              inp.position.z + cmd.peekOffset.z,
            );
            this.tmpEyeB.set(engagePos.x, engagePos.y + 1.2, engagePos.z);
            fireAllowed = this.hasLineOfSight(this.tmpEyeA, this.tmpEyeB);
          }

          if (fireAllowed) {
            cmd.shouldFire = true;
            cmd.isSuppressiveFire = isSuppressive;
            mem.ammoInMag--;
            mem.burstRemaining--;

            const shotInterval = mem.role === 'mg_support' ? 0.095 : 0.125;
            cmd.fireIntervalSec = shotInterval;
            mem.burstShotTimer = shotInterval;

            // Accuracy spread: worse when suppressed, moving, or laying area suppression
            const baseSpread = mem.role === 'mg_support' ? 0.045 : 0.026;
            const movePenalty = cmd.moveSpeed > 0.5 ? 0.025 : 0;
            const suppPenalty = mem.suppression * 0.065;
            const areaPenalty = isSuppressive ? 0.038 : 0;
            cmd.aimSpreadRad = baseSpread + movePenalty + suppPenalty + areaPenalty;

            if (isSuppressive && mem.role === 'mg_support') {
              this.emitCallout(mem, 'SUPPRESSING', 'LAYING DOWN SUPPRESSIVE FIRE!', inp.position, 'normal');
            }

            if (mem.ammoInMag <= 0) {
              this.startReload(mem, inp);
            } else if (mem.burstRemaining <= 0) {
              // End of controlled burst: pause & duck behind cover
              mem.burstRemaining =
                mem.role === 'mg_support'
                  ? 6 + Math.floor(Math.random() * 5)
                  : 3 + Math.floor(Math.random() * 3);
              mem.burstPauseTimer =
                mem.role === 'mg_support'
                  ? 0.45 + Math.random() * 0.4
                  : 0.65 + Math.random() * 0.65 + mem.suppression * 0.5;
              if (inCover) {
                mem.peekPhase = 'tucked';
                mem.peekTimer = Math.max(0.55, mem.burstPauseTimer);
              }
            }
          }
        }
      }
    }
  }

  private startReload(mem: UnitMemory, inp: TacticalUnitInput): void {
    mem.isReloading = true;
    mem.reloadTimer = RELOAD_DURATION_SEC;
    mem.peekPhase = 'tucked';
    mem.peekTimer = RELOAD_DURATION_SEC;
    this.emitCallout(mem, 'RELOADING_COVER', 'CHANGING MAG! COVER ME!', inp.position, 'normal');
  }

  // --------------------------------------------------------------------------
  // Directional Hard Cover Indexing & Query
  // --------------------------------------------------------------------------

  private rebuildCoverColliderCache(): void {
    this.coverColliders.length = 0;
    const cols = this.level.colliders;
    this.lastColliderCount = cols.length;

    for (let i = 0; i < cols.length; i++) {
      const col = cols[i];
      const b = col.box;
      const h = b.max.y - b.min.y;
      const w = b.max.x - b.min.x;
      const d = b.max.z - b.min.z;

      // Filter out thin floor slabs, tiny props, and giant map-boundary slabs
      if (h < CROUCH_COVER_MIN_H || h > STANDING_COVER_MAX_H) continue;
      if (Math.max(w, d) < 0.65) continue;
      if (w > 48 && d > 48) continue;

      this.coverColliders.push(col);
    }
  }

  /**
   * Finds the best directional hard cover spot near `anchor` that physically places
   * a solid collider between the cover spot and `threatPos`.
   */
  private findDirectionalCover(
    anchor: THREE.Vector3,
    threatPos: THREE.Vector3,
    floorY: number,
    unitId: string,
    squadMembers: TacticalUnitInput[],
  ): CoverSpot | null {
    const rSq = COVER_SEARCH_RADIUS * COVER_SEARCH_RADIUS;
    let bestSpot: CoverSpot | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.coverColliders.length; i++) {
      const col = this.coverColliders[i];
      const b = col.box;

      // Vertical compatibility with soldier's current floor
      if (b.min.y > floorY + 0.65 || b.max.y < floorY + CROUCH_COVER_MIN_H) continue;

      const cx = (b.min.x + b.max.x) * 0.5;
      const cz = (b.min.z + b.max.z) * 0.5;
      const adx = cx - anchor.x;
      const adz = cz - anchor.z;
      if (adx * adx + adz * adz > rSq) continue;

      const coverHeight = b.max.y - floorY;
      if (coverHeight < CROUCH_COVER_MIN_H) continue;
      const coverType: CoverType =
        coverHeight <= CROUCH_COVER_MAX_H ? 'crouch_cover' : 'standing_corner';

      // Threat direction from collider center
      const tdx = threatPos.x - cx;
      const tdz = threatPos.z - cz;
      const tDist = Math.hypot(tdx, tdz);
      if (tDist < 2.2) continue;
      const tnx = tdx / tDist;
      const tnz = tdz / tDist;

      // Pick the sheltered face opposite the threat
      const halfW = (b.max.x - b.min.x) * 0.5;
      const halfD = (b.max.z - b.min.z) * 0.5;
      let spotX = cx;
      let spotZ = cz;
      let tangentX = 0;
      let tangentZ = 0;
      let faceHalfSpan = 0;

      if (Math.abs(tnx) > Math.abs(tnz)) {
        // Threat is primarily along +/-X; shelter on opposite X face
        spotX = tnx > 0 ? b.min.x - COVER_STANDOFF : b.max.x + COVER_STANDOFF;
        spotZ = THREE.MathUtils.clamp(anchor.z, b.min.z + 0.35, b.max.z - 0.35);
        tangentX = 0;
        tangentZ = 1;
        faceHalfSpan = halfD;
      } else {
        // Threat is primarily along +/-Z; shelter on opposite Z face
        spotZ = tnz > 0 ? b.min.z - COVER_STANDOFF : b.max.z + COVER_STANDOFF;
        spotX = THREE.MathUtils.clamp(anchor.x, b.min.x + 0.35, b.max.x - 0.35);
        tangentX = 1;
        tangentZ = 0;
        faceHalfSpan = halfW;
      }

      // For standing cover, bias toward the nearest corner so soldier can pie/peek around it
      let peekSide: -1 | 0 | 1 = 0;
      let peekDirX = 0;
      let peekDirZ = 0;

      if (coverType === 'standing_corner') {
        const edgeOffset = Math.max(0.1, faceHalfSpan - 0.32);
        const cornerAX = (tangentX !== 0 ? cx + edgeOffset : spotX);
        const cornerAZ = (tangentZ !== 0 ? cz + edgeOffset : spotZ);
        const cornerBX = (tangentX !== 0 ? cx - edgeOffset : spotX);
        const cornerBZ = (tangentZ !== 0 ? cz - edgeOffset : spotZ);

        // Pick corner closer to anchor
        const dA = (cornerAX - anchor.x) ** 2 + (cornerAZ - anchor.z) ** 2;
        const dB = (cornerBX - anchor.x) ** 2 + (cornerBZ - anchor.z) ** 2;
        const useA = dA <= dB;
        spotX = useA ? cornerAX : cornerBX;
        spotZ = useA ? cornerAZ : cornerBZ;

        // Peek direction steps out past the corner edge
        const sign = useA ? 1 : -1;
        peekDirX = tangentX * sign;
        peekDirZ = tangentZ * sign;

        // Determine whether peek direction is left (-1) or right (+1) when facing threat
        // Right vector when facing (tnx, tnz) in Y-up is (-tnz, tnx)
        const rightDot = peekDirX * -tnz + peekDirZ * tnx;
        peekSide = rightDot >= 0 ? 1 : -1;
      }

      const candidatePos = this.tmpV4.set(spotX, floorY, spotZ);

      // Reject out-of-bounds, blast-invalidated, or obstructed spots
      if (!this.isInsideMap(candidatePos)) continue;
      if (this.isPointInBlastZone(candidatePos)) continue;
      if (this.isPositionBlocked(spotX, floorY, spotZ, col)) continue;

      // Reject spots too close to another friendly soldier's position or cover (tactical dispersion)
      if (this.isSpotClaimedByAlly(candidatePos, unitId, squadMembers)) continue;

      // Score candidate: closer to anchor, ideal engagement range (14–34m), clear peek LOS
      const distAnchor = Math.hypot(spotX - anchor.x, spotZ - anchor.z);
      const distThreat = Math.hypot(threatPos.x - spotX, threatPos.z - spotZ);
      let score = 30 - distAnchor * 1.15;
      if (distThreat < 8) score -= (8 - distThreat) * 2.5;
      else if (distThreat <= 38) score += 8;
      if (coverType === 'standing_corner') score += 3.5;

      // Bonus if peeking from this cover gives actual LOS to threat
      this.tmpEyeA.set(
        spotX + peekDirX * PEEK_SIDESTEP_DIST,
        floorY + (coverType === 'crouch_cover' ? EYE_HEIGHT_STANDING : EYE_HEIGHT_STANDING - 0.1),
        spotZ + peekDirZ * PEEK_SIDESTEP_DIST,
      );
      this.tmpEyeB.set(threatPos.x, threatPos.y + TARGET_TORSO_OFFSET, threatPos.z);
      if (this.hasLineOfSight(this.tmpEyeA, this.tmpEyeB)) {
        score += 12;
      }

      if (score > bestScore) {
        bestScore = score;
        bestSpot = {
          position: candidatePos.clone(),
          coverType,
          peekSide,
          peekDirX,
          peekDirZ,
          collider: col,
          colliderTopY: b.max.y,
          threatDirX: tnx,
          threatDirZ: tnz,
        };
      }
    }

    return bestSpot;
  }

  private isPointInBlastZone(pos: THREE.Vector3): boolean {
    for (let i = 0; i < this.invalidatedZones.length; i++) {
      const z = this.invalidatedZones[i];
      if (pos.distanceToSquared(z.origin) <= z.radiusSq) return true;
    }
    return false;
  }

  private isPositionBlocked(x: number, y: number, z: number, ignoreCol: ColliderBox): boolean {
    const r = 0.42;
    const cols = this.level.colliders;
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      if (c === ignoreCol) continue;
      const b = c.box;
      if (
        x + r > b.min.x && x - r < b.max.x &&
        z + r > b.min.z && z - r < b.max.z &&
        y + 1.65 > b.min.y && y + 0.45 < b.max.y
      ) {
        return true;
      }
    }
    return false;
  }

  private isSpotClaimedByAlly(
    pos: THREE.Vector3,
    unitId: string,
    squadMembers: TacticalUnitInput[],
  ): boolean {
    const minSepSq = DISPERSION_MIN_DIST * DISPERSION_MIN_DIST;
    for (let i = 0; i < squadMembers.length; i++) {
      const ally = squadMembers[i];
      if (ally.id === unitId || !ally.alive) continue;
      const allyMem = this.units.get(ally.id);
      if (allyMem?.cover && allyMem.cover.position.distanceToSquared(pos) < minSepSq) {
        return true;
      }
      if (ally.position.distanceToSquared(pos) < minSepSq * 0.65) {
        return true;
      }
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // Urban MOUT Vertical Overwatch (Stairs & 2nd/3rd Floor / Rooftop Vantages)
  // --------------------------------------------------------------------------

  private indexStairs(): void {
    this.stairNavs.length = 0;
    const stairs = this.level.stairs;
    for (let i = 0; i < stairs.length; i++) {
      const st = stairs[i];
      const b = st.box;
      const cx = (b.min.x + b.max.x) * 0.5;
      const cz = (b.min.z + b.max.z) * 0.5;
      let bottomEntry: THREE.Vector3;
      let topExit: THREE.Vector3;

      if (st.axis === 'x') {
        const minX = b.min.x - 0.7;
        const maxX = b.max.x + 0.7;
        bottomEntry = new THREE.Vector3(st.direction > 0 ? minX : maxX, st.minY, cz);
        topExit = new THREE.Vector3(st.direction > 0 ? maxX : minX, st.maxY, cz);
      } else {
        const minZ = b.min.z - 0.7;
        const maxZ = b.max.z + 0.7;
        bottomEntry = new THREE.Vector3(cx, st.minY, st.direction > 0 ? minZ : maxZ);
        topExit = new THREE.Vector3(cx, st.maxY, st.direction > 0 ? maxZ : minZ);
      }

      this.stairNavs.push({
        stair: st,
        bottomEntry,
        topExit,
        buildingId: st.buildingId,
      });
    }
  }

  private tryAssignVerticalOverwatch(
    ft: FireteamState,
    members: TacticalUnitInput[],
    sector: CaptureSector,
  ): void {
    // Pick a candidate soldier (prefer recon, then mg_support, then leader)
    let chosen: TacticalUnitInput | null = null;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (!m.alive) continue;
      if (m.soldierClass === 'recon') {
        chosen = m;
        break;
      }
      if (!chosen) chosen = m;
    }
    if (!chosen) return;

    const mem = this.units.get(chosen.id);
    if (!mem) return;

    // Find nearest intact multi-story building with stairs overlooking the sector
    let bestBldg: DestructibleBuildingRef | null = null;
    let bestStair: StairNavInfo | null = null;
    let bestDist = 42;

    for (let i = 0; i < this.level.buildings.length; i++) {
      const b = this.level.buildings[i];
      if (b.collapsed || b.integrity < 0.45 || b.floors < 2) continue;
      const dist = Math.hypot(b.center.x - sector.position.x, b.center.z - sector.position.z);
      if (dist > bestDist) continue;

      const stair = this.stairNavs.find((s) => s.buildingId === b.id && s.stair.minY < 0.8);
      if (!stair) continue;

      bestDist = dist;
      bestBldg = b;
      bestStair = stair;
    }

    if (!bestBldg || !bestStair) return;

    // Compute vantage point on 2nd floor facing the sector
    const toSecX = sector.position.x - bestBldg.center.x;
    const toSecZ = sector.position.z - bestBldg.center.z;
    const len = Math.max(0.1, Math.hypot(toSecX, toSecZ));
    const halfW = (bestBldg.bounds.max.x - bestBldg.bounds.min.x) * 0.5 - 1.6;
    const halfD = (bestBldg.bounds.max.z - bestBldg.bounds.min.z) * 0.5 - 1.6;
    const vx = bestBldg.center.x + THREE.MathUtils.clamp((toSecX / len) * halfW, -halfW, halfW);
    const vz = bestBldg.center.z + THREE.MathUtils.clamp((toSecZ / len) * halfD, -halfD, halfD);

    ft.overwatchBuildingId = bestBldg.id;
    ft.overwatchUnitId = chosen.id;
    mem.overwatchBuildingId = bestBldg.id;
    mem.overwatchTarget = new THREE.Vector3(vx, bestStair.stair.maxY, vz);
    mem.activeStair = bestStair;

    this.emitCallout(
      mem,
      'TAKING_HIGH_GROUND',
      `MOVING TO HIGH GROUND OVERWATCH — ${bestBldg.name.toUpperCase()}!`,
      chosen.position,
      'normal',
    );
  }

  // --------------------------------------------------------------------------
  // Tactical Ordnance (Frag Grenades & Defensive Smoke)
  // --------------------------------------------------------------------------

  private tryRequestFrag(ft: FireteamState, members: TacticalUnitInput[]): void {
    if (!ft.lkpPos) return;

    // Prefer breacher, then leader
    let thrower: { inp: TacticalUnitInput; mem: UnitMemory } | null = null;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (!m.alive) continue;
      const mem = this.units.get(m.id);
      if (!mem || mem.fragsRemaining <= 0 || mem.isReloading) continue;
      if (mem.role === 'breacher' || mem.role === 'leader') {
        const dist = m.position.distanceTo(ft.lkpPos);
        if (dist >= 10 && dist <= 30) {
          thrower = { inp: m, mem };
          if (mem.role === 'breacher') break;
        }
      }
    }
    if (!thrower) return;

    // Safety check: never frag near own teammates (including player for friendly team)
    let friendlyNearTarget = false;
    this.latestInputs.forEach((u) => {
      if (!u.alive || u.team !== ft.team) return;
      if (u.position.distanceToSquared(ft.lkpPos!) < 6.8 * 6.8) {
        friendlyNearTarget = true;
      }
    });
    if (friendlyNearTarget) return;

    // Throw when target is entrenched (no direct LOS or holding LKP)
    if (thrower.mem.hasDirectLos && Math.random() > 0.25) return;

    thrower.mem.fragsRemaining--;
    ft.lastGrenadeTime = this.elapsed;

    const origin = thrower.inp.position.clone();
    origin.y += 1.48;
    this.pendingOrdnance.push({
      unitId: thrower.inp.id,
      team: ft.team,
      kind: 'frag',
      origin,
      target: ft.lkpPos.clone(),
    });

    this.emitCallout(thrower.mem, 'GRENADE_OUT', 'FRAG OUT! CLEAR THE BLAST!', thrower.inp.position, 'urgent');
  }

  private tryRequestSmoke(
    ft: FireteamState,
    members: TacticalUnitInput[],
    cx: number,
    cz: number,
  ): void {
    if (!ft.lkpPos) return;

    let thrower: { inp: TacticalUnitInput; mem: UnitMemory } | null = null;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (!m.alive) continue;
      const mem = this.units.get(m.id);
      if (!mem || mem.smokesRemaining <= 0) continue;
      thrower = { inp: m, mem };
      if (mem.role === 'leader' || mem.role === 'breacher') break;
    }
    if (!thrower) return;

    thrower.mem.smokesRemaining--;
    ft.lastSmokeTime = this.elapsed;

    // Deploy smoke 35% of the way between squad centroid and threat to screen movement
    const dx = ft.lkpPos.x - cx;
    const dz = ft.lkpPos.z - cz;
    const dist = Math.max(0.1, Math.hypot(dx, dz));
    const throwDist = Math.min(14, Math.max(5.5, dist * 0.35));
    const target = new THREE.Vector3(
      cx + (dx / dist) * throwDist,
      thrower.inp.position.y,
      cz + (dz / dist) * throwDist,
    );
    this.clampToMap(target);

    const origin = thrower.inp.position.clone();
    origin.y += 1.45;
    this.pendingOrdnance.push({
      unitId: thrower.inp.id,
      team: ft.team,
      kind: 'smoke',
      origin,
      target,
    });

    this.emitCallout(thrower.mem, 'SMOKE_OUT', 'POPPING SMOKE! SCREENING MOVEMENT!', thrower.inp.position, 'normal');
  }

  // --------------------------------------------------------------------------
  // Tactical Dispersion, Radio Callouts & Utility Helpers
  // --------------------------------------------------------------------------

  private applyDispersionSteering(
    target: THREE.Vector3,
    inp: TacticalUnitInput,
    members: TacticalUnitInput[],
  ): void {
    let pushX = 0;
    let pushZ = 0;
    const idealSq = DISPERSION_IDEAL_DIST * DISPERSION_IDEAL_DIST;

    for (let i = 0; i < members.length; i++) {
      const ally = members[i];
      if (ally.id === inp.id || !ally.alive) continue;
      const dx = inp.position.x - ally.position.x;
      const dz = inp.position.z - ally.position.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 0.01 && d2 < idealSq) {
        const d = Math.sqrt(d2);
        const strength = (DISPERSION_IDEAL_DIST - d) / DISPERSION_IDEAL_DIST;
        pushX += (dx / d) * strength * 2.4;
        pushZ += (dz / d) * strength * 2.4;
      }
    }

    target.x += pushX;
    target.z += pushZ;
    this.clampToMap(target);
  }

  private emitSquadEventCallout(
    ft: FireteamState,
    members: TacticalUnitInput[],
    event: TacticalCalloutEvent,
    text: string,
  ): void {
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      if (!m.alive) continue;
      const mem = this.units.get(m.id);
      if (mem && (mem.role === 'leader' || i === 0)) {
        this.emitCallout(mem, event, text, m.position, 'normal');
        return;
      }
    }
  }

  private emitCallout(
    mem: UnitMemory,
    event: TacticalCalloutEvent,
    text: string,
    position: THREE.Vector3,
    priority: 'normal' | 'urgent',
  ): void {
    const isUrgent = priority === 'urgent';
    const globalCooldown = isUrgent ? CALLOUT_GLOBAL_COOLDOWN * 0.5 : CALLOUT_GLOBAL_COOLDOWN;
    if (this.elapsed - this.lastGlobalCalloutTime < globalCooldown) return;

    const eventKey = `${mem.fireteamId}_${event}`;
    const lastEvt = this.lastEventCalloutTime.get(eventKey) ?? -100;
    if (this.elapsed - lastEvt < CALLOUT_EVENT_COOLDOWN) return;

    this.lastGlobalCalloutTime = this.elapsed;
    this.lastEventCalloutTime.set(eventKey, this.elapsed);

    const callout: TacticalCallout = {
      team: mem.team,
      callsign: mem.callsign,
      role: mem.role,
      event,
      text,
      position: position.clone(),
      priority,
      timestamp: this.elapsed,
    };

    this.pendingCallouts.push(callout);
    this.onCallout?.(callout);
  }

  private computeCardinalBearing(from: THREE.Vector3, to: THREE.Vector3): string {
    // World -Z = North, +X = East, +Z = South, -X = West
    const angle = Math.atan2(to.x - from.x, -(to.z - from.z));
    const deg = ((THREE.MathUtils.radToDeg(angle) % 360) + 360) % 360;
    const dirs = ['NORTH', 'NORTHEAST', 'EAST', 'SOUTHEAST', 'SOUTH', 'SOUTHWEST', 'WEST', 'NORTHWEST'];
    return dirs[Math.round(deg / 45) % 8];
  }

  private setMoveTarget(mem: UnitMemory, pos: THREE.Vector3): void {
    if (!mem.moveTarget) mem.moveTarget = pos.clone();
    else mem.moveTarget.copy(pos);
  }

  private isInsideMap(pos: THREE.Vector3): boolean {
    const b = this.level.mapBounds;
    return pos.x > b.minX + 2.5 && pos.x < b.maxX - 2.5 && pos.z > b.minZ + 2.5 && pos.z < b.maxZ - 2.5;
  }

  private clampToMap(pos: THREE.Vector3): void {
    const b = this.level.mapBounds;
    pos.x = THREE.MathUtils.clamp(pos.x, b.minX + 3, b.maxX - 3);
    pos.z = THREE.MathUtils.clamp(pos.z, b.minZ + 3, b.maxZ - 3);
  }
}
