import * as THREE from 'three';
import type { ColliderBox, EnemySpawnSpec, LevelContext } from './bodycam';

// ============================================================================
// Battlefield 6: Downtown New York — Shared Type Contracts
// ============================================================================

export type BattlefieldScale = 'small' | 'medium' | 'large';

export type BattlefieldGameMode = 'conquest' | 'domination' | 'breakthrough';

export type SoldierClass = 'assault' | 'engineer' | 'support' | 'recon';

export type DestructiblePanelMaterial =
  | 'drywall'
  | 'brick'
  | 'concrete'
  | 'glass'
  | 'steel_beam';

export type DestructiblePanelRole =
  | 'exterior_wall'
  | 'interior_wall'
  | 'window'
  | 'column'
  | 'floor_slab'
  | 'roof_parapet';

export type BuildingArchetype =
  | 'brownstone'
  | 'corner_deli'
  | 'office_midrise'
  | 'glass_tower'
  | 'subway_entrance'
  | 'parking_garage';

export type SectorOwner = 'neutral' | 'friendly' | 'enemy';

export interface BattlefieldScaleConfig {
  scale: BattlefieldScale;
  label: string;
  subtitle: string;
  defaultMode: BattlefieldGameMode;
  halfExtent: number; // map half-size in meters
  buildingCountTarget: number;
  sectorCount: number;
  maxBots: number;
  startTickets: number;
  matchDurationSec: number;
}

export const BATTLEFIELD_SCALE_CONFIGS: Record<BattlefieldScale, BattlefieldScaleConfig> = {
  small: {
    scale: 'small',
    label: 'SMALL (CQB)',
    subtitle: '2x2 Blocks • Close-Quarters Urban Assault',
    defaultMode: 'domination',
    halfExtent: 46,
    buildingCountTarget: 5,
    sectorCount: 3,
    maxBots: 10,
    startTickets: 150,
    matchDurationSec: 480,
  },
  medium: {
    scale: 'medium',
    label: 'MEDIUM (DOMINATION)',
    subtitle: '3x3 Blocks • Multi-Story Avenue Warfare',
    defaultMode: 'domination',
    halfExtent: 74,
    buildingCountTarget: 9,
    sectorCount: 4,
    maxBots: 14,
    startTickets: 250,
    matchDurationSec: 600,
  },
  large: {
    scale: 'large',
    label: 'LARGE (CONQUEST)',
    subtitle: '4x4 Blocks • Full Financial District Siege',
    defaultMode: 'conquest',
    halfExtent: 108,
    buildingCountTarget: 14,
    sectorCount: 5,
    maxBots: 18,
    startTickets: 400,
    matchDurationSec: 900,
  },
};

export interface SoldierClassSpec {
  id: SoldierClass;
  label: string;
  role: string;
  primaryWeapon: 'carbine' | 'pistol';
  defaultOptic: 'iron' | 'red_dot' | 'holo' | 'scope';
  fragCount: number;
  flashCount: number;
  c4Count: number;
  rpgCount: number;
  moveSpeedMul: number;
  maxHealth: number;
  accentHex: string;
}

export const SOLDIER_CLASS_SPECS: Record<SoldierClass, SoldierClassSpec> = {
  assault: {
    id: 'assault',
    label: 'ASSAULT',
    role: 'Frontline Breacher • Fast Sprint + Frags & C4',
    primaryWeapon: 'carbine',
    defaultOptic: 'holo',
    fragCount: 3,
    flashCount: 2,
    c4Count: 2,
    rpgCount: 1,
    moveSpeedMul: 1.06,
    maxHealth: 100,
    accentHex: '#38bdf8',
  },
  engineer: {
    id: 'engineer',
    label: 'ENGINEER',
    role: 'Demolition Specialist • Heavy RPG + 4x C4 Breaching',
    primaryWeapon: 'carbine',
    defaultOptic: 'red_dot',
    fragCount: 2,
    flashCount: 1,
    c4Count: 4,
    rpgCount: 4,
    moveSpeedMul: 1.0,
    maxHealth: 110,
    accentHex: '#f59e0b',
  },
  support: {
    id: 'support',
    label: 'SUPPORT',
    role: 'Sustained Suppression • High Armor + Ammo Resupply',
    primaryWeapon: 'carbine',
    defaultOptic: 'holo',
    fragCount: 3,
    flashCount: 2,
    c4Count: 2,
    rpgCount: 2,
    moveSpeedMul: 0.96,
    maxHealth: 120,
    accentHex: '#10b981',
  },
  recon: {
    id: 'recon',
    label: 'RECON',
    role: 'Rooftop Overwatch • 3x Scope + Tactical C4',
    primaryWeapon: 'carbine',
    defaultOptic: 'scope',
    fragCount: 2,
    flashCount: 2,
    c4Count: 3,
    rpgCount: 1,
    moveSpeedMul: 1.04,
    maxHealth: 95,
    accentHex: '#a78bfa',
  },
};

export const BATTLEFIELD_MODE_LABELS: Record<BattlefieldGameMode, string> = {
  conquest: 'CONQUEST',
  domination: 'DOMINATION',
  breakthrough: 'BREAKTHROUGH',
};

// ============================================================================
// Destruction Contracts (DowntownNYCLevel <-> BuildingDestruction)
// ============================================================================

export interface DestructiblePanelDef {
  id: string;
  buildingId: string;
  floor: number; // 0 = ground floor, 1 = 2nd floor, etc.
  role: DestructiblePanelRole;
  material: DestructiblePanelMaterial;
  isLoadBearing: boolean;
  /** World center X, base Y (bottom of panel), center Z */
  position: [number, number, number];
  width: number;
  height: number;
  thickness: number;
  rotationY: number;
  maxHp: number;
  /** Optional pre-built mesh & collider registered by level builder */
  mesh?: THREE.Mesh;
  collider?: ColliderBox;
}

export interface DestructibleBuildingRef {
  id: string;
  name: string;
  archetype: BuildingArchetype;
  bounds: THREE.Box3;
  center: THREE.Vector3;
  floors: number;
  floorHeight: number;
  panels: DestructiblePanelDef[];
  /** Non-panel architectural meshes (stairs, trim, interior props) that collapse with the building */
  staticMeshes: THREE.Object3D[];
  /** Colliders belonging to static structure removed when building fully collapses */
  staticColliders: ColliderBox[];
  /** 1.0 = intact, 0.0 = collapsed */
  integrity: number;
  collapsed: boolean;
  sectorId?: string;
}

export interface DamageEvent {
  buildingId: string;
  panelId: string;
  damage: number;
  remainingHp: number;
  destroyed: boolean;
  isLoadBearing: boolean;
  material: DestructiblePanelMaterial;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  source: 'bullet' | 'frag' | 'c4' | 'rpg' | 'collapse';
  buildingIntegrity: number;
}

export interface CollapseEvent {
  buildingId: string;
  buildingName: string;
  center: THREE.Vector3;
  bounds: THREE.Box3;
  floors: number;
  phase: 'groan' | 'falling' | 'settled';
  rubbleHeight: number;
}

// ============================================================================
// Tactical Combat, Objectives & HUD Contracts
// ============================================================================

export interface CaptureSector {
  id: string; // 'A' | 'B' | 'C' | 'D' | 'E'
  label: string;
  position: THREE.Vector3;
  radius: number;
  owner: SectorOwner;
  /** -1 = full enemy, 0 = neutral, +1 = full friendly */
  progress: number;
  contested: boolean;
  friendlyCount: number;
  enemyCount: number;
  buildingId?: string;
}

export interface SquadMemberState {
  id: string;
  name: string;
  soldierClass: SoldierClass;
  alive: boolean;
  health: number;
  maxHealth: number;
  position: THREE.Vector3;
  isPlayer: boolean;
  respawnTimer?: number;
}

export interface KillFeedEntry {
  id: number;
  killer: string;
  killerTeam: 'friendly' | 'enemy';
  victim: string;
  victimTeam: 'friendly' | 'enemy';
  weapon: string;
  headshot: boolean;
  timestamp: number;
}

export interface ScorePopup {
  id: number;
  label: string;
  points: number;
  timestamp: number;
  accent?: 'neutral' | 'kill' | 'headshot' | 'objective' | 'destruction';
}

export interface HitMarkerState {
  active: boolean;
  kind: 'hit' | 'headshot' | 'kill' | 'armor';
  intensity: number; // 0..1
}

export interface TacticalMovementState {
  isSliding: boolean;
  slideTimer: number;
  isVaulting: boolean;
  vaultProgress: number;
  isTacticalSprinting: boolean;
  stamina: number; // 0..1
  isGrounded: boolean;
  verticalVelocity: number;
  cameraOffsetY: number;
  cameraRollOffset: number;
  fovOffset: number;
}

export interface MinimapBuildingInfo {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  integrity: number;
  collapsed: boolean;
}

export interface BattlefieldHUDState {
  active: boolean;
  scale: BattlefieldScale;
  gameMode: BattlefieldGameMode;
  soldierClass: SoldierClass;
  friendlyTickets: number;
  enemyTickets: number;
  maxTickets: number;
  matchTimeRemaining: number;
  matchResult: 'playing' | 'victory' | 'defeat';
  sectors: CaptureSector[];
  activeSectorId: string | null;
  squad: SquadMemberState[];
  killFeed: KillFeedEntry[];
  scorePopups: ScorePopup[];
  playerScore: number;
  playerKills: number;
  playerDeaths: number;
  playerHealth: number;
  playerPosition: THREE.Vector3;
  playerYaw: number;
  compassHeadingDeg: number;
  hitMarker: HitMarkerState;
  rpgAmmo: number;
  maxRpgAmmo: number;
  c4Count: number;
  fragCount: number;
  buildingsIntact: number;
  buildingsTotal: number;
  destructionWarning: string | null;
  minimapEnemies: Array<{ x: number; z: number; spotted: boolean }>;
  minimapBuildings: MinimapBuildingInfo[];
  mapBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

// ============================================================================
// NYC Level Result Contract (extends existing LevelContext)
// ============================================================================

export interface StairVolume {
  box: THREE.Box3;
  minY: number;
  maxY: number;
  /** Primary horizontal climb axis */
  axis: 'x' | 'z';
  /** +1 if climbing toward +axis, -1 if climbing toward -axis */
  direction: 1 | -1;
  buildingId: string;
}

export interface SpawnPoint {
  position: THREE.Vector3;
  yaw: number;
  sectorId?: string;
}

export interface NYCLevelResult extends LevelContext {
  scale: BattlefieldScale;
  buildings: DestructibleBuildingRef[];
  captureSectors: CaptureSector[];
  friendlySpawns: SpawnPoint[];
  enemySpawns: EnemySpawnSpec[];
  stairs: StairVolume[];
  mapBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}
