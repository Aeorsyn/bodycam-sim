import * as THREE from 'three';
import type { MapId } from '../types/bodycam';
import { CITY_LANDMARKS } from '../world/CityLevel';
import {
  PD_RANK_LABELS,
  PD_RANK_ORDER,
  type BusinessId,
  type PdRankId,
  type PrisonOutfitId,
  type PropertyId,
  type RpArcPath,
  type RpCallbacks,
  type RpFaction,
  type RpHudState,
  type RpModeId,
  type RpRadioLine,
  type VehicleAssetId,
} from '../types/rp';

interface LootSpotSpec {
  id: string;
  label: string;
  position: [number, number, number];
  value?: number;
  heatDelta?: number;
  sentenceBonusSec?: number;
  crimeLabel?: string;
  accentColor?: number;
  policeReward?: number;
}

interface MapRpLayout {
  lootSpots: LootSpotSpec[];
  extraction: [number, number, number];
  supplyCrate: [number, number, number];
  prisonCell: [number, number, number];
  prisonGate: [number, number, number];
  prisonRelease: [number, number, number];
}

interface LootBagInstance {
  spec: LootSpotSpec;
  position: THREE.Vector3;
  group: THREE.Group;
  haloMesh: THREE.Mesh;
  beaconMesh: THREE.Mesh;
  collected: boolean;
  secured: boolean;
}

interface BusinessSpec {
  id: BusinessId;
  label: string;
  cost: number;
  incomePerMin: number;
}

const LOOT_VALUE_ROBBER = 100_000;
const LOOT_VALUE_POLICE = 50_000;
const TEAM_TARGET_SCORE = 15;
const LOOT_INTERACT_RADIUS = 2.8;
const EXTRACT_INTERACT_RADIUS = 3.4;
const PRISON_GATE_INTERACT_RADIUS = 3.4;
const CONTRABAND_INTERACT_RADIUS = 2.8;
const SUPPLY_INTERACT_RADIUS = 2.8;
const SUPPLY_COOLDOWN_SEC = 20;
const WAVE_PULSE_DURATION = 4.0;
const ZOMBIE_WAVE_BASE = 8;
const ZOMBIE_WAVE_STEP = 4;

const GANG_CREATE_COST = 25_000;
const CORP_INCORPORATE_COST = 350_000;
const CORP_BASE_INCOME_PER_MIN = 30_000;
const CORP_BUSINESS_MULTIPLIER = 1.5;
const PASSIVE_INCOME_TICK_SEC = 15;

const GUNSMITH_INTERACT_RADIUS = 3.0;

interface PropertySpec {
  id: PropertyId;
  label: string;
  cost: number;
  incomePerMin: number;
  perk: string;
}

interface VehicleAssetSpec {
  id: VehicleAssetId;
  label: string;
  cost: number;
  category: 'ground' | 'air';
  accentColor: number;
}

const PROPERTY_CATALOG: Record<PropertyId, PropertySpec> = {
  studio_safehouse: {
    id: 'studio_safehouse',
    label: 'STUDIO SAFEHOUSE',
    cost: 90_000,
    incomePerMin: 7_500,
    perk: 'SAFEHOUSE STASH & SPAWN',
  },
  downtown_condo: {
    id: 'downtown_condo',
    label: 'DOWNTOWN CONDO',
    cost: 220_000,
    incomePerMin: 18_000,
    perk: 'DOWNTOWN SAFEHOUSE & GARAGE',
  },
  hillside_house: {
    id: 'hillside_house',
    label: 'HILLSIDE HOUSE',
    cost: 450_000,
    incomePerMin: 36_000,
    perk: 'PRIVATE VAULT & ARMORY STASH',
  },
  penthouse_hq: {
    id: 'penthouse_hq',
    label: 'PENTHOUSE HQ',
    cost: 950_000,
    incomePerMin: 78_000,
    perk: 'COMMAND HQ & HELIPAD ACCESS',
  },
};

const VEHICLE_CATALOG: Record<VehicleAssetId, VehicleAssetSpec> = {
  street_sedan: {
    id: 'street_sedan',
    label: 'STREET SEDAN',
    cost: 28_000,
    category: 'ground',
    accentColor: 0x38bdf8,
  },
  armored_suv: {
    id: 'armored_suv',
    label: 'ARMORED SUV',
    cost: 115_000,
    category: 'ground',
    accentColor: 0x475569,
  },
  super_coupe: {
    id: 'super_coupe',
    label: 'SUPER COUPE',
    cost: 280_000,
    category: 'ground',
    accentColor: 0xef4444,
  },
  tactical_chopper: {
    id: 'tactical_chopper',
    label: 'TACTICAL CHOPPER',
    cost: 650_000,
    category: 'air',
    accentColor: 0x1e293b,
  },
  stealth_vtol: {
    id: 'stealth_vtol',
    label: 'STEALTH VTOL',
    cost: 1_200_000,
    category: 'air',
    accentColor: 0x0f172a,
  },
};

const BUSINESS_CATALOG: Record<BusinessId, BusinessSpec> = {
  laundromat: {
    id: 'laundromat',
    label: 'COIN LAUNDROMAT',
    cost: 60_000,
    incomePerMin: 6_000,
  },
  nightclub: {
    id: 'nightclub',
    label: 'AFTERHOURS NIGHTCLUB',
    cost: 120_000,
    incomePerMin: 14_000,
  },
  chop_shop: {
    id: 'chop_shop',
    label: 'INDUSTRIAL CHOP SHOP',
    cost: 180_000,
    incomePerMin: 22_000,
  },
};

const PD_RANK_XP_THRESHOLDS: Record<PdRankId, number> = {
  dispatch: 0,
  street_patrol: 100,
  prison_guard: 250,
  detective: 450,
  swat: 750,
};

const PD_RANK_KILL_PAYOUT: Record<PdRankId, number> = {
  dispatch: 12_000,
  street_patrol: 15_000,
  prison_guard: 18_000,
  detective: 24_000,
  swat: 30_000,
};

/**
 * Safe, collider-free coordinates tailored per map (derived from verified
 * level spawn & patrol points in CityLevel, CQBLevel, HotelLevel, and ForestLevel).
 */
const MAP_RP_LAYOUTS: Record<MapId, MapRpLayout> = {
  nyc: {
    lootSpots: [
      {
        id: 'nyc-fulton-vault',
        label: 'FULTON EXCHANGE VAULT',
        position: [18, 0, -18],
        value: 350_000,
        heatDelta: 3,
        sentenceBonusSec: 75,
        crimeLabel: 'FEDERAL RESERVE BREACH',
        accentColor: 0xfbbf24,
        policeReward: 95_000,
      },
      {
        id: 'nyc-bodega',
        label: 'CANAL ST. BODEGA',
        position: [-18, 0, 18],
        value: 45_000,
        heatDelta: 1,
        sentenceBonusSec: 25,
        crimeLabel: 'ARMED HOLDUP',
        accentColor: 0x10e88a,
        policeReward: 30_000,
      },
    ],
    extraction: [0, 0, -32],
    supplyCrate: [0, 0, 10],
    prisonCell: [-26, 0, -26],
    prisonGate: [-16, 0, -20],
    prisonRelease: [-12, 0, -20],
  },
  city: {
    lootSpots: [
      {
        id: 'city-bank',
        label: 'FIRST NATIONAL BANK',
        position: [26, 0, -24],
        value: 250_000,
        heatDelta: 3,
        sentenceBonusSec: 75,
        crimeLabel: 'ARMED BANK ROBBERY',
        accentColor: 0xfbbf24,
        policeReward: 75_000,
      },
      {
        id: 'city-store',
        label: '24/7 CORNER STORE',
        position: [24, 0, 22],
        value: 35_000,
        heatDelta: 1,
        sentenceBonusSec: 25,
        crimeLabel: 'STORE ROBBERY',
        accentColor: 0x10e88a,
        policeReward: 25_000,
      },
      {
        id: 'city-drug-house',
        label: 'ALLEY DRUG HOUSE',
        position: [-28, 0, 24],
        value: 85_000,
        heatDelta: 2,
        sentenceBonusSec: 45,
        crimeLabel: 'STASH HOUSE RAID',
        accentColor: 0xf97316,
        policeReward: 45_000,
      },
      {
        id: 'city-street-holdup',
        label: 'STREET PEDESTRIAN HOLD-UP',
        position: [5.5, 0, 6.0],
        value: 8_000,
        heatDelta: 1,
        sentenceBonusSec: 15,
        crimeLabel: 'STREET MUGGING',
        accentColor: 0x38bdf8,
        policeReward: 15_000,
      },
    ],
    extraction: [42, 0, 0],
    supplyCrate: [0, 0, 16],
    prisonCell: [-36, 0, -34],
    prisonGate: [-18, 0, -24],
    prisonRelease: [-13.5, 0, -24],
  },
  warehouse: {
    lootSpots: [
      { id: 'wh-loot-1', label: 'EAST OFFICE SAFE', position: [10.5, 0, 3.2] },
      { id: 'wh-loot-2', label: 'WEST LOADING DOCK', position: [-11.8, 0, 2.5] },
      { id: 'wh-loot-3', label: 'NORTH VAULT BAY', position: [1.8, 0, -10.5] },
    ],
    extraction: [0, 0, 10.6],
    supplyCrate: [0, 0, 8.8],
    prisonCell: [-11.8, 0, -10.5],
    prisonGate: [-6.0, 0, -6.0],
    prisonRelease: [0, 0, 10.6],
  },
  hotel: {
    lootSpots: [
      { id: 'ht-loot-1', label: 'GRAND LOBBY VAULT', position: [-1.2, 0, -2.5] },
      { id: 'ht-loot-2', label: 'LOUNGE CASH REGISTER', position: [12.4, 0, -2.2] },
      { id: 'ht-loot-3', label: 'CONFERENCE BRIEFCASE', position: [-9.5, 0, -13.6] },
    ],
    extraction: [0, 0, 26.0],
    supplyCrate: [-1.2, 0, -2.5],
    prisonCell: [-9.5, 0, -13.6],
    prisonGate: [-4.0, 0, -8.0],
    prisonRelease: [0, 0, 26.0],
  },
  forest: {
    lootSpots: [
      { id: 'fr-loot-1', label: 'RANGER CABIN STASH', position: [-18.2, 0, 7.8] },
      { id: 'fr-loot-2', label: 'COMMS BUNKER VAULT', position: [16.8, 0, -21.0] },
      { id: 'fr-loot-3', label: 'WATCHTOWER DROP', position: [21.0, 0, 15.0] },
    ],
    extraction: [0, 0, 30.6],
    supplyCrate: [0, 0, 27.8],
    prisonCell: [-18.2, 0, -18.0],
    prisonGate: [-12.0, 0, -12.0],
    prisonRelease: [0, 0, 30.6],
  },
};

const SWAT_KILL_LINES = [
  'TANGO DOWN — SECTOR CLEAR. PUSHING NEXT THRESHOLD.',
  'SUSPECT NEUTRALIZED. RELOADING AND HOLDING ANGLE.',
  'HOSTILE BREACHER DOWN — STACKING ON ENTRY.',
  'CONTACT DROPPED. ALPHA TEAM MAINTAINING OVERWATCH.',
  'ONE DOWN, TWO-MAN STACK MOVING UP.',
];

const SOLDIER_KILL_LINES = [
  'EKIA CONFIRMED — SHIFTING FIRE SECTOR.',
  'ACTUAL: HOSTILE DOWN, MAINTAINING SUPPRESSION.',
  'TARGET ELIMINATED — BOUNDING TO NEXT COVER.',
  'TANGO DROPPED AT CLOSE RANGE — AMMO CHECK.',
  'ENEMY COMBATANT NEUTRALIZED — SQUAD PUSHING.',
];

const COPS_KILL_LINES_BLUE = [
  'ARMED SUSPECT NEUTRALIZED — SECURING PERIMETER.',
  'DISPATCH: ONE HEIST SUSPECT DOWN, CONTINUING SWEEP.',
  'CODE 4 ON CONTACT — CHECKING REMAINING LOOT BAGS.',
];

const COPS_KILL_LINES_RED = [
  'SWAT OFFICER DOWN — KEEP MOVING TO THE GETAWAY!',
  'DROPPED A BREACHER — GRAB THE BAGS AND MOVE!',
  'BLUE DOWN! WATCH THE FLANK, MORE UNITS INBOUND.',
];

function formatCash(amount: number): string {
  return `$${amount.toLocaleString('en-US')}`;
}

export class RpModeManager {
  private readonly scene: THREE.Scene;
  private readonly callbacks: RpCallbacks;

  private mode: RpModeId = 'tactical_clear';
  private faction: RpFaction = 'blue';
  private mapId: MapId = 'warehouse';

  private propGroup: THREE.Group | null = null;
  private trackedGeometries: THREE.BufferGeometry[] = [];
  private trackedMaterials: THREE.Material[] = [];
  private trackedTextures: THREE.Texture[] = [];

  private lootBags: LootBagInstance[] = [];
  private extractionPos = new THREE.Vector3();
  private extractionRingMesh: THREE.Mesh | null = null;
  private extractionInnerRingMesh: THREE.Mesh | null = null;
  private extractionBeaconMesh: THREE.Mesh | null = null;
  private strobePivot: THREE.Group | null = null;
  private strobeRedLight: THREE.PointLight | null = null;
  private strobeBlueLight: THREE.PointLight | null = null;
  private strobeRedLensMat: THREE.MeshBasicMaterial | null = null;
  private strobeBlueLensMat: THREE.MeshBasicMaterial | null = null;

  // Prison breakout gate, cell & contraband stash coordinates
  private prisonCellPos = new THREE.Vector3();
  private prisonGatePos = new THREE.Vector3();
  private prisonReleasePos = new THREE.Vector3();
  private prisonContrabandPos = new THREE.Vector3();
  private prisonGateGroup: THREE.Group | null = null;
  private prisonGateRingMesh: THREE.Mesh | null = null;
  private prisonGateBeaconMesh: THREE.Mesh | null = null;
  private prisonGateLight: THREE.PointLight | null = null;
  private contrabandGroup: THREE.Group | null = null;
  private contrabandRingMesh: THREE.Mesh | null = null;
  private contrabandLight: THREE.PointLight | null = null;

  // Zombie Horde wave & tactical supply crate state
  private zombieWave = 1;
  private zombieKills = 0;
  private zombiesRemaining = 0;
  private wavePulseTimer = 0;
  private supplyCratePos = new THREE.Vector3();
  private supplyCrateCooldown = 0;
  private supplyBeaconRing: THREE.Mesh | null = null;
  private supplyBeaconCyl: THREE.Mesh | null = null;
  private supplyCrateLight: THREE.PointLight | null = null;

  private cashSecured = 0;
  private carryingLoot = 0;
  private carryingDirtyCash = 0;
  private totalLootBags = 0;
  private blueScore = 0;
  private redScore = 0;
  private alarmActive = false;
  private sirenPulse = 0;
  private interactPrompt: string | null = null;
  private nearbyLootIndex = -1;
  private inExtractionZone = false;
  private nearPrisonGate = false;
  private nearContraband = false;
  private heistWave = 1;
  private killLineCursor = 0;

  // Open-world RP crime, prison, PD career, and criminal empire state
  private wantedLevel = 0;
  private crimesCommitted: string[] = [];
  private inPrison = false;
  private prisonTimeRemaining = 0;
  private prisonGuardsProvoked = false;
  private pdRank: PdRankId = 'street_patrol';
  private pdXp = PD_RANK_XP_THRESHOLDS.street_patrol;
  private gangName: string | null = null;
  private businessesOwned: BusinessId[] = [];
  private corpName: string | null = null;
  private passiveIncomePerMin = 0;
  private passiveIncomeTimer = 0;

  // Arc path, peaceful police, prison strip & owned properties/vehicles
  private arcPath: RpArcPath = 'undecided';
  private policeHostile = false;
  private weaponsStripped = false;
  private prisonOutfit: PrisonOutfitId = 'orange_white_tee';
  private propertiesOwned: PropertyId[] = [];
  private vehiclesOwned: VehicleAssetId[] = [];
  private nearGunsmith = false;
  private vehicleAssetGroup: THREE.Group | null = null;

  constructor(scene: THREE.Scene, callbacks: RpCallbacks = {}) {
    this.scene = scene;
    this.callbacks = callbacks;
  }

  public configure(mode: RpModeId, faction: RpFaction, mapId: MapId): void {
    this.clearProps();

    this.mode = mode;
    this.faction = faction;
    this.mapId = mapId;

    this.cashSecured = 0;
    this.carryingLoot = 0;
    this.carryingDirtyCash = 0;
    this.blueScore = 0;
    this.redScore = 0;
    this.alarmActive = false;
    this.sirenPulse = 0;
    this.interactPrompt = null;
    this.nearbyLootIndex = -1;
    this.inExtractionZone = false;
    this.nearPrisonGate = false;
    this.nearContraband = false;
    this.nearGunsmith = false;
    this.heistWave = 1;
    this.killLineCursor = 0;

    this.wantedLevel = 0;
    this.crimesCommitted = [];
    this.inPrison = false;
    this.prisonTimeRemaining = 0;
    this.prisonGuardsProvoked = false;
    this.pdRank = 'street_patrol';
    this.pdXp = PD_RANK_XP_THRESHOLDS.street_patrol;
    this.gangName = null;
    this.businessesOwned = [];
    this.corpName = null;
    this.passiveIncomePerMin = 0;
    this.passiveIncomeTimer = 0;

    this.arcPath = mode === 'cops_robbers' ? 'undecided' : faction === 'blue' ? 'pd' : 'criminal';
    this.policeHostile = mode !== 'cops_robbers';
    this.weaponsStripped = false;
    this.propertiesOwned = [];
    this.vehiclesOwned = [];

    this.zombieWave = 1;
    this.zombieKills = 0;
    this.zombiesRemaining = mode === 'zombie_horde' ? ZOMBIE_WAVE_BASE : 0;
    this.wavePulseTimer = 0;
    this.supplyCrateCooldown = 0;

    if (mode === 'cops_robbers') {
      this.buildCopsRobbersProps(mapId);
      this.totalLootBags = this.lootBags.length;
    } else if (mode === 'zombie_horde') {
      this.buildZombieSupplyProps(mapId);
      this.totalLootBags = 0;
    } else {
      this.totalLootBags = 0;
    }

    this.emitOpeningRadioLine();
  }

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3): void {
    if (this.mode === 'zombie_horde') {
      this.nearbyLootIndex = -1;
      this.inExtractionZone = false;
      this.nearPrisonGate = false;

      // Cooldown tick for Tactical Supply / Ammo Crate
      if (this.supplyCrateCooldown > 0) {
        this.supplyCrateCooldown = Math.max(0, this.supplyCrateCooldown - dt);
      }

      // Eerie red hazard pulse for 4s when a new wave starts
      if (this.wavePulseTimer > 0) {
        this.wavePulseTimer = Math.max(0, this.wavePulseTimer - dt);
        const fade = Math.min(1, this.wavePulseTimer / 0.8);
        const osc = 0.5 + 0.5 * Math.sin(elapsed * 8.5);
        this.sirenPulse = fade * (0.35 + 0.65 * osc);
      } else {
        this.sirenPulse = 0;
      }

      // Animate supply crate pulsing amber beacon ring & fill light
      const ready = this.supplyCrateCooldown <= 0;
      const phase = elapsed * (ready ? 3.2 : 1.4);
      if (this.supplyBeaconRing) {
        const pulse = ready ? 0.92 + 0.14 * Math.sin(phase) : 0.95;
        this.supplyBeaconRing.scale.set(pulse, pulse, 1);
        const mat = this.supplyBeaconRing.material as THREE.MeshBasicMaterial;
        mat.color.setHex(ready ? 0xf59e0b : 0x6b7280);
        mat.opacity = ready ? 0.52 + 0.28 * Math.sin(phase) : 0.22;
      }
      if (this.supplyBeaconCyl) {
        const mat = this.supplyBeaconCyl.material as THREE.MeshBasicMaterial;
        mat.color.setHex(ready ? 0xf59e0b : 0x6b7280);
        mat.opacity = ready ? 0.12 + 0.07 * Math.sin(phase) : 0.04;
      }
      if (this.supplyCrateLight) {
        this.supplyCrateLight.color.setHex(ready ? 0xf59e0b : 0x6b7280);
        this.supplyCrateLight.intensity = ready ? 1.35 + 0.45 * Math.sin(phase) : 0.35;
      }

      // Proximity check against supply crate (XZ distance)
      const crateDist = Math.hypot(
        playerPos.x - this.supplyCratePos.x,
        playerPos.z - this.supplyCratePos.z
      );
      if (crateDist <= SUPPLY_INTERACT_RADIUS) {
        if (ready) {
          this.interactPrompt = '[SPACE] RESUPPLY AMMO & ORDNANCE';
        } else {
          const secs = Math.ceil(this.supplyCrateCooldown);
          this.interactPrompt = `SUPPLY CRATE RECHARGING (${secs}s)`;
        }
      } else {
        this.interactPrompt = null;
      }
      return;
    }

    if (this.mode !== 'cops_robbers') {
      this.nearbyLootIndex = -1;
      this.inExtractionZone = false;
      this.nearPrisonGate = false;
      this.sirenPulse = 0;
      if (this.mapId === 'city') {
        const [gx, , gz] = CITY_LANDMARKS.gunsmith;
        this.nearGunsmith =
          Math.hypot(playerPos.x - gx, playerPos.z - gz) <= GUNSMITH_INTERACT_RADIUS;
        this.interactPrompt = this.nearGunsmith
          ? '[SPACE] OPEN GUNSMITH WORKBENCH'
          : null;
      } else {
        this.nearGunsmith = false;
        this.interactPrompt = null;
      }
      return;
    }

    // Criminal empire passive income tick (every 15s)
    if (this.passiveIncomePerMin > 0) {
      this.passiveIncomeTimer += dt;
      if (this.passiveIncomeTimer >= PASSIVE_INCOME_TICK_SEC) {
        this.passiveIncomeTimer -= PASSIVE_INCOME_TICK_SEC;
        const payout = Math.round(
          (this.passiveIncomePerMin * PASSIVE_INCOME_TICK_SEC) / 60
        );
        if (payout > 0) {
          this.cashSecured += payout;
          this.emitRadio({
            sender: this.corpName ?? this.gangName ?? 'EMPIRE LEDGER',
            text: `PASSIVE INCOME: +${formatCash(payout)} LAUNDERED (${formatCash(this.cashSecured)} TOTAL).`,
            tone: 'success',
          });
        }
      }
    }

    // Prison sentence countdown, breakout gate & contraband stash animation
    if (this.inPrison) {
      this.prisonTimeRemaining = Math.max(0, this.prisonTimeRemaining - dt);
      if (this.prisonGateGroup) {
        this.prisonGateGroup.visible = true;
      }
      if (this.prisonGateRingMesh) {
        const pulse = 0.92 + 0.14 * Math.sin(elapsed * 4.5);
        this.prisonGateRingMesh.scale.set(pulse, pulse, 1);
      }
      if (this.prisonGateBeaconMesh) {
        const mat = this.prisonGateBeaconMesh.material as THREE.MeshBasicMaterial;
        mat.opacity = 0.18 + 0.1 * Math.sin(elapsed * 5.0);
      }
      if (this.prisonGateLight) {
        this.prisonGateLight.intensity = 1.8 + 0.7 * Math.sin(elapsed * 5.0);
      }

      const showContraband = this.weaponsStripped;
      if (this.contrabandGroup) {
        this.contrabandGroup.visible = showContraband;
      }
      if (showContraband) {
        if (this.contrabandRingMesh) {
          const cPulse = 0.9 + 0.14 * Math.sin(elapsed * 3.8);
          this.contrabandRingMesh.scale.set(cPulse, cPulse, 1);
          const cMat = this.contrabandRingMesh.material as THREE.MeshBasicMaterial;
          cMat.opacity = 0.45 + 0.25 * Math.sin(elapsed * 3.8);
        }
        if (this.contrabandLight) {
          this.contrabandLight.intensity = 1.15 + 0.4 * Math.sin(elapsed * 3.8);
        }
      } else if (this.contrabandLight) {
        this.contrabandLight.intensity = 0;
      }

      if (this.prisonTimeRemaining <= 0) {
        this.releaseFromPrison(false);
        return;
      }
    } else {
      if (this.prisonGateGroup) {
        this.prisonGateGroup.visible = false;
        if (this.prisonGateLight) this.prisonGateLight.intensity = 0;
      }
      if (this.contrabandGroup) {
        this.contrabandGroup.visible = false;
        if (this.contrabandLight) this.contrabandLight.intensity = 0;
      }
    }

    // Animate loot bags (gentle halo pulse + vertical hover on glow ring)
    for (let i = 0; i < this.lootBags.length; i++) {
      const bag = this.lootBags[i];
      if (!bag.group.visible) continue;

      const phase = elapsed * 3.1 + i * 1.4;
      const pulse = 0.88 + 0.16 * Math.sin(phase);
      bag.haloMesh.scale.set(pulse, pulse, 1);
      const haloMat = bag.haloMesh.material as THREE.MeshBasicMaterial;
      haloMat.opacity = 0.42 + 0.25 * Math.sin(phase);

      bag.beaconMesh.position.y = 0.72 + 0.08 * Math.sin(phase * 0.9);
      const beaconMat = bag.beaconMesh.material as THREE.MeshBasicMaterial;
      beaconMat.opacity = 0.14 + 0.08 * Math.sin(phase);
    }

    // Animate extraction / getaway zone
    if (this.extractionRingMesh) {
      const ringPulse = 0.95 + 0.08 * Math.sin(elapsed * 3.4);
      this.extractionRingMesh.scale.set(ringPulse, ringPulse, 1);
    }
    if (this.extractionInnerRingMesh) {
      this.extractionInnerRingMesh.rotation.z = elapsed * 0.9;
    }
    if (this.extractionBeaconMesh) {
      const mat = this.extractionBeaconMesh.material as THREE.MeshBasicMaterial;
      const baseOpacity = this.carryingLoot > 0 ? 0.24 : 0.12;
      mat.opacity = baseOpacity + 0.07 * Math.sin(elapsed * 4.2);
    }

    // Police red/blue rotating strobe when alarm is active
    if (this.alarmActive) {
      this.sirenPulse = 0.5 + 0.5 * Math.sin(elapsed * 14.0);
      if (this.strobePivot) {
        this.strobePivot.visible = true;
        this.strobePivot.rotation.y += dt * 7.5;
      }
      const flashRed = Math.sin(elapsed * 14.0) > 0;
      if (this.strobeRedLight) this.strobeRedLight.intensity = flashRed ? 4.2 : 0.4;
      if (this.strobeBlueLight) this.strobeBlueLight.intensity = flashRed ? 0.4 : 4.2;
      if (this.strobeRedLensMat) this.strobeRedLensMat.opacity = flashRed ? 0.95 : 0.2;
      if (this.strobeBlueLensMat) this.strobeBlueLensMat.opacity = flashRed ? 0.2 : 0.95;
    } else {
      this.sirenPulse = 0;
      if (this.strobePivot) this.strobePivot.visible = false;
      if (this.strobeRedLight) this.strobeRedLight.intensity = 0;
      if (this.strobeBlueLight) this.strobeBlueLight.intensity = 0;
    }

    // Prison contraband stash & breakout gate proximity check when incarcerated
    if (this.inPrison) {
      this.nearbyLootIndex = -1;
      this.inExtractionZone = false;
      const contrabandDist = Math.hypot(
        playerPos.x - this.prisonContrabandPos.x,
        playerPos.z - this.prisonContrabandPos.z
      );
      this.nearContraband = this.weaponsStripped && contrabandDist <= CONTRABAND_INTERACT_RADIUS;
      const gateDist = Math.hypot(
        playerPos.x - this.prisonGatePos.x,
        playerPos.z - this.prisonGatePos.z
      );
      this.nearPrisonGate = gateDist <= PRISON_GATE_INTERACT_RADIUS;
      if (this.nearContraband) {
        this.interactPrompt = '[SPACE] GRAB CONTRABAND PISTOL';
      } else if (this.nearPrisonGate) {
        this.interactPrompt = '[SPACE] BREAK OUT OF PRISON';
      } else {
        this.interactPrompt = null;
      }
      return;
    }
    this.nearPrisonGate = false;
    this.nearContraband = false;

    // Proximity checks (horizontal XZ distance so eye height vs ground height both work)
    let closestIdx = -1;
    let closestDist = LOOT_INTERACT_RADIUS;
    for (let i = 0; i < this.lootBags.length; i++) {
      const bag = this.lootBags[i];
      if (bag.collected || bag.secured) continue;
      const dist = Math.hypot(
        playerPos.x - bag.position.x,
        playerPos.z - bag.position.z
      );
      if (dist <= closestDist) {
        closestDist = dist;
        closestIdx = i;
      }
    }
    this.nearbyLootIndex = closestIdx;

    const extractDist = Math.hypot(
      playerPos.x - this.extractionPos.x,
      playerPos.z - this.extractionPos.z
    );
    this.inExtractionZone = extractDist <= EXTRACT_INTERACT_RADIUS;

    if (this.mapId === 'city') {
      const [gx, , gz] = CITY_LANDMARKS.gunsmith;
      this.nearGunsmith =
        Math.hypot(playerPos.x - gx, playerPos.z - gz) <= GUNSMITH_INTERACT_RADIUS;
    } else {
      this.nearGunsmith = false;
    }

    // Update contextual interact prompt
    if (this.nearGunsmith) {
      this.interactPrompt = '[SPACE] OPEN GUNSMITH WORKBENCH';
    } else if (this.faction === 'red') {
      if (this.inExtractionZone && this.carryingLoot > 0) {
        const payout =
          this.carryingDirtyCash > 0
            ? this.carryingDirtyCash
            : this.carryingLoot * LOOT_VALUE_ROBBER;
        this.interactPrompt = `[SPACE] EXTRACT CASH (${formatCash(payout)})`;
      } else if (this.nearbyLootIndex !== -1) {
        const bag = this.lootBags[this.nearbyLootIndex];
        const spotValue = bag.spec.value ?? LOOT_VALUE_ROBBER;
        if (this.mapId === 'city') {
          this.interactPrompt = `[SPACE] ROB ${bag.spec.label} (${formatCash(spotValue)})`;
        } else {
          this.interactPrompt = `[SPACE] GRAB LOOT BAG (${formatCash(spotValue)})`;
        }
      } else {
        this.interactPrompt = null;
      }
    } else {
      if (this.nearbyLootIndex !== -1) {
        const bag = this.lootBags[this.nearbyLootIndex];
        this.interactPrompt =
          this.mapId === 'city'
            ? `[SPACE] SECURE ${bag.spec.label} EVIDENCE`
            : '[SPACE] SECURE LOOT EVIDENCE';
      } else {
        this.interactPrompt = null;
      }
    }
  }

  public tryInteract(playerPos: THREE.Vector3): boolean {
    if (this.mode === 'zombie_horde') {
      const crateDist = Math.hypot(
        playerPos.x - this.supplyCratePos.x,
        playerPos.z - this.supplyCratePos.z
      );
      if (crateDist <= SUPPLY_INTERACT_RADIUS && this.supplyCrateCooldown <= 0) {
        this.supplyCrateCooldown = SUPPLY_COOLDOWN_SEC;
        this.callbacks.onResupply?.();
        this.emitRadio({
          sender: 'SUPPLY CRATE',
          text: 'SUPPLY CRATE: AMMO, GRENADES & MEDKIT RESTORED',
          tone: 'success',
        });
        return true;
      }
      return false;
    }

    // In-world Gunsmith workbench interaction on Dreadport City (when not incarcerated)
    if (this.mapId === 'city' && !this.inPrison) {
      const [gx, , gz] = CITY_LANDMARKS.gunsmith;
      if (Math.hypot(playerPos.x - gx, playerPos.z - gz) <= GUNSMITH_INTERACT_RADIUS) {
        this.callbacks.onOpenGunsmith?.();
        return true;
      }
    }

    if (this.mode !== 'cops_robbers') return false;

    // Prison contraband stash & breakout gate interaction when incarcerated
    if (this.inPrison) {
      if (this.weaponsStripped) {
        const contrabandDist = Math.hypot(
          playerPos.x - this.prisonContrabandPos.x,
          playerPos.z - this.prisonContrabandPos.z
        );
        if (contrabandDist <= CONTRABAND_INTERACT_RADIUS) {
          this.weaponsStripped = false;
          this.nearContraband = false;
          this.interactPrompt = null;
          if (this.contrabandGroup) {
            this.contrabandGroup.visible = false;
          }
          if (this.contrabandLight) {
            this.contrabandLight.intensity = 0;
          }
          this.callbacks.onWeaponsStrippedChange?.(false);
          this.emitRadio({
            sender: 'YARD INMATE',
            text: 'SHH... STASHED 9MM IS YOURS. KEEP IT LOW OR LIGHT UP THE GUARDS AND HIT THE GATE!',
            tone: 'info',
          });
          return true;
        }
      }

      const gateDist = Math.hypot(
        playerPos.x - this.prisonGatePos.x,
        playerPos.z - this.prisonGatePos.z
      );
      if (gateDist <= PRISON_GATE_INTERACT_RADIUS) {
        this.provokePrisonGuards('PRISON BREAKOUT ATTEMPT');
        this.releaseFromPrison(true);
        return true;
      }
      return false;
    }

    // Refresh proximity immediately against passed playerPos so interaction never lags a frame
    let closestIdx = -1;
    let closestDist = LOOT_INTERACT_RADIUS;
    for (let i = 0; i < this.lootBags.length; i++) {
      const bag = this.lootBags[i];
      if (bag.collected || bag.secured) continue;
      const dist = Math.hypot(
        playerPos.x - bag.position.x,
        playerPos.z - bag.position.z
      );
      if (dist <= closestDist) {
        closestDist = dist;
        closestIdx = i;
      }
    }

    const extractDist = Math.hypot(
      playerPos.x - this.extractionPos.x,
      playerPos.z - this.extractionPos.z
    );
    const atExtraction = extractDist <= EXTRACT_INTERACT_RADIUS;

    if (this.faction === 'red') {
      // Priority 1: Extract / launder carried dirty cash at getaway zone
      if (atExtraction && this.carryingLoot > 0) {
        const extractedBags = this.carryingLoot;
        const payout =
          this.carryingDirtyCash > 0
            ? this.carryingDirtyCash
            : extractedBags * LOOT_VALUE_ROBBER;
        this.cashSecured += payout;
        this.carryingLoot = 0;
        this.carryingDirtyCash = 0;
        this.redScore += extractedBags;
        this.callbacks.onExtractSuccess?.();

        const remaining = this.countRemainingBags();
        if (remaining === 0) {
          this.heistWave += 1;
          this.emitRadio({
            sender: 'HEIST DRIVER',
            text: `CLEAN SCORE! ${formatCash(this.cashSecured)} SECURED — FRESH TARGETS WAVE #${this.heistWave} ACTIVE.`,
            tone: 'success',
          });
          this.respawnLootWave();
        } else {
          this.emitRadio({
            sender: 'HEIST DRIVER',
            text: `LAUNDERED ${formatCash(payout)}! ${remaining} TARGET${remaining === 1 ? '' : 'S'} LEFT IN DISTRICT.`,
            tone: 'success',
          });
        }
        return true;
      }

      // Priority 2: Rob / grab nearby crime objective
      if (closestIdx !== -1) {
        const bag = this.lootBags[closestIdx];
        const spotValue = bag.spec.value ?? LOOT_VALUE_ROBBER;
        const heatDelta = bag.spec.heatDelta ?? 1;
        const crimeLabel = bag.spec.crimeLabel ?? 'GRAND THEFT HEIST';

        bag.collected = true;
        bag.group.visible = false;
        this.carryingLoot += 1;
        this.carryingDirtyCash += spotValue;
        this.wantedLevel = Math.min(5, this.wantedLevel + heatDelta);
        this.crimesCommitted.push(crimeLabel);
        this.policeHostile = true;
        if (this.arcPath === 'undecided' || this.arcPath === 'civilian') {
          this.arcPath = 'criminal';
        }
        this.callbacks.onLootGrab?.();

        const wasAlarmActive = this.alarmActive;
        if (!wasAlarmActive) {
          this.alarmActive = true;
          this.callbacks.onAlarmTrigger?.();
          this.emitRadio({
            sender: 'METRO DISPATCH',
            text: `ALL UNITS CODE 3! ${crimeLabel} AT ${bag.spec.label} (${formatCash(spotValue)}) — HEAT LEVEL ${this.wantedLevel}!`,
            tone: 'alert',
          });
        } else {
          this.emitRadio({
            sender: 'HEIST CREW',
            text: `${bag.spec.label} HIT (+${formatCash(spotValue)}) — CARRYING ${formatCash(this.carryingDirtyCash)}. GET TO LAUNDERING DROP!`,
            tone: 'info',
          });
        }
        return true;
      }

      return false;
    }

    // Police / SWAT (`blue`): secure crime scene evidence
    if (closestIdx !== -1) {
      const bag = this.lootBags[closestIdx];
      const reward = bag.spec.policeReward ?? LOOT_VALUE_POLICE;
      bag.secured = true;
      bag.group.visible = false;
      this.cashSecured += reward;
      this.blueScore += 1;
      this.awardPdXp(35);
      this.callbacks.onLootGrab?.();
      this.callbacks.onExtractSuccess?.();

      const remaining = this.countRemainingBags();
      if (remaining === 0) {
        this.heistWave += 1;
        this.alarmActive = false;
        this.emitRadio({
          sender: 'METRO DISPATCH',
          text: `ALL EVIDENCE LOCKED DOWN (${formatCash(this.cashSecured)})! NEW SUSPECT ACTIVITY — WAVE #${this.heistWave}.`,
          tone: 'success',
        });
        this.respawnLootWave();
      } else {
        this.emitRadio({
          sender: `METRO PD // ${PD_RANK_LABELS[this.pdRank]}`,
          text: `EVIDENCE LOCKED AT ${bag.spec.label} (+${formatCash(reward)}, +35 XP). ${remaining} SITE${remaining === 1 ? '' : 'S'} REMAINING.`,
          tone: 'success',
        });
      }
      return true;
    }

    return false;
  }

  public recordBotKill(): void {
    if (this.faction === 'blue') {
      this.blueScore += 1;
    } else {
      this.redScore += 1;
    }

    if (this.mode === 'zombie_horde') {
      this.zombieKills += 1;
      this.zombiesRemaining = Math.max(0, this.zombiesRemaining - 1);
      if (this.zombiesRemaining <= 0) {
        this.zombieWave += 1;
        this.zombiesRemaining = ZOMBIE_WAVE_BASE + (this.zombieWave - 1) * ZOMBIE_WAVE_STEP;
        this.wavePulseTimer = WAVE_PULSE_DURATION;
        this.callbacks.onWaveStart?.(this.zombieWave);
        this.emitRadio({
          sender: 'BIOHAZARD CMD',
          text: `OUTBREAK ALERT: WAVE ${this.zombieWave} INBOUND — ${this.zombiesRemaining} INFECTED BREACHING PERIMETER!`,
          tone: 'alert',
        });
      } else if (this.zombiesRemaining === 3) {
        this.emitRadio({
          sender: 'SURVIVOR NET',
          text: `3 INFECTED REMAINING IN WAVE ${this.zombieWave} — WATCH YOUR FLANKS!`,
          tone: 'info',
        });
      }
      return;
    }

    if (this.mode === 'tactical_clear') return;

    const myScore = this.faction === 'blue' ? this.blueScore : this.redScore;
    const labels = this.getFactionLabels();

    if (this.mode === 'cops_robbers') {
      if (this.faction === 'blue') {
        const salary = PD_RANK_KILL_PAYOUT[this.pdRank];
        this.cashSecured += salary;
        this.awardPdXp(50);
        const text = COPS_KILL_LINES_BLUE[this.killLineCursor++ % COPS_KILL_LINES_BLUE.length];
        this.emitRadio({
          sender: labels.factionLabel,
          text: `${text} (+${formatCash(salary)} · +50 XP)`,
          tone: 'info',
        });
      } else {
        this.wantedLevel = Math.min(5, this.wantedLevel + 1);
        if (this.crimesCommitted.length < 12) {
          this.crimesCommitted.push('ASSAULT ON OFFICER');
        }
        if (!this.alarmActive) {
          this.alarmActive = true;
          this.callbacks.onAlarmTrigger?.();
        }
        const text = COPS_KILL_LINES_RED[this.killLineCursor++ % COPS_KILL_LINES_RED.length];
        this.emitRadio({
          sender: labels.factionLabel,
          text,
          tone: 'info',
        });
      }
      return;
    }

    if (this.mode === 'swat_vs_swat') {
      if (myScore === TEAM_TARGET_SCORE) {
        this.emitRadio({
          sender: 'SWAT COMMAND',
          text: `${labels.factionLabel} REACHES ${TEAM_TARGET_SCORE} — SECTOR DOMINATED!`,
          tone: 'success',
        });
      } else if (myScore % 2 === 1 || myScore === TEAM_TARGET_SCORE - 1) {
        const text = SWAT_KILL_LINES[this.killLineCursor++ % SWAT_KILL_LINES.length];
        this.emitRadio({
          sender: labels.factionLabel,
          text,
          tone: 'info',
        });
      }
      return;
    }

    if (this.mode === 'soldier_vs_soldier') {
      if (myScore === TEAM_TARGET_SCORE) {
        this.emitRadio({
          sender: 'TAC-OPS ACTUAL',
          text: `${labels.factionLabel} HITS ${TEAM_TARGET_SCORE} EKIA — OBJECTIVE SECURED!`,
          tone: 'success',
        });
      } else if (myScore % 2 === 1 || myScore === TEAM_TARGET_SCORE - 1) {
        const text = SOLDIER_KILL_LINES[this.killLineCursor++ % SOLDIER_KILL_LINES.length];
        this.emitRadio({
          sender: labels.factionLabel,
          text,
          tone: 'info',
        });
      }
    }
  }

  public recordPlayerDeath(): void {
    if (this.faction === 'blue') {
      this.redScore += 1;
    } else {
      this.blueScore += 1;
    }

    if (this.mode === 'zombie_horde') {
      this.emitRadio({
        sender: 'BIOHAZARD CMD',
        text: `OPERATOR OVERRUN ON WAVE ${this.zombieWave} (${this.zombieKills} INFECTED ELIMINATED) — REDEPLOYING!`,
        tone: 'alert',
      });
      return;
    }

    if (this.mode === 'tactical_clear') return;

    if (this.mode === 'cops_robbers') {
      if (this.faction === 'red' && this.carryingLoot > 0) {
        this.restoreCarriedLootBags();
        this.carryingLoot = 0;
        this.carryingDirtyCash = 0;
        this.emitRadio({
          sender: 'HEIST DRIVER',
          text: 'CREW MEMBER DOWN — CARRIED LOOT DROPPED ON SITE!',
          tone: 'alert',
        });
      } else {
        this.emitRadio({
          sender: this.faction === 'blue' ? 'METRO DISPATCH' : 'HEIST CREW',
          text:
            this.faction === 'blue'
              ? 'OFFICER DOWN! 10-99 ALL UNITS RESPONDING.'
              : 'MAN DOWN! REGROUP AND HIT THE STASHES AGAIN.',
          tone: 'alert',
        });
      }
      return;
    }

    const labels = this.getFactionLabels();
    this.emitRadio({
      sender: this.mode === 'swat_vs_swat' ? 'SWAT COMMAND' : 'TAC-OPS ACTUAL',
      text: `${labels.factionLabel} OPERATOR DOWN — ${labels.enemyFactionLabel} TAKES POINT.`,
      tone: 'alert',
    });
  }

  // ---------------------------------------------------------------------------
  // Open-World RP: Arrest / Prison Break, Criminal Empire & PD Career
  // ---------------------------------------------------------------------------

  public handleCriminalCaught(): boolean {
    if (
      this.mode !== 'cops_robbers' ||
      this.faction !== 'red' ||
      this.inPrison
    ) {
      return false;
    }
    if (
      this.wantedLevel <= 0 &&
      this.crimesCommitted.length === 0 &&
      this.carryingLoot <= 0
    ) {
      return false;
    }

    const sentenceSec = Math.min(
      180,
      25 + this.crimesCommitted.length * 18 + this.wantedLevel * 12
    );

    // Confiscate carried dirty cash & return unbanked bags to the field (banked cash & enterprises stay!)
    if (this.carryingLoot > 0) {
      this.restoreCarriedLootBags();
    }
    this.carryingLoot = 0;
    this.carryingDirtyCash = 0;
    this.blueScore += 1;

    this.inPrison = true;
    this.prisonTimeRemaining = sentenceSec;
    this.prisonGuardsProvoked = false;
    this.weaponsStripped = true;
    this.alarmActive = false;
    this.sirenPulse = 0;
    this.interactPrompt = null;

    if (this.prisonGateGroup) {
      this.prisonGateGroup.visible = true;
    }
    if (this.contrabandGroup) {
      this.contrabandGroup.visible = true;
    }

    this.callbacks.onWeaponsStrippedChange?.(true, this.prisonOutfit);
    this.callbacks.onTeleportPlayer?.(this.prisonCellPos.clone(), 0);
    this.callbacks.onPrisonStateChange?.(true, sentenceSec);
    this.emitRadio({
      sender: 'METRO CORRECTIONS',
      text: `BOOKING: WEAPONS CONFISCATED — INCARCERATED (${sentenceSec}s). SERVE TIME, FIND CONTRABAND OR BREAK OUT.`,
      tone: 'alert',
    });
    return true;
  }

  public provokePrisonGuards(reason?: string): void {
    if (this.mode !== 'cops_robbers') return;
    const wasProvoked = this.prisonGuardsProvoked;
    this.prisonGuardsProvoked = true;
    if (reason && this.crimesCommitted.length < 16) {
      this.crimesCommitted.push(reason);
    }
    if (!this.alarmActive) {
      this.alarmActive = true;
      this.callbacks.onAlarmTrigger?.();
    }
    if (!wasProvoked) {
      this.emitRadio({
        sender: 'METRO CORRECTIONS',
        text: `YARD LOCKDOWN! ${reason ?? 'INMATE HOSTILE'} — CORRECTIONAL OFFICERS WEAPONS FREE!`,
        tone: 'alert',
      });
    }
  }

  public arePrisonGuardsProvoked(): boolean {
    return this.prisonGuardsProvoked;
  }

  public setArcPath(arc: RpArcPath): void {
    this.arcPath = arc;
    if (arc === 'criminal') {
      this.faction = 'red';
      this.policeHostile = true;
      this.emitRadio({
        sender: 'DREADPORT UNDERWORLD',
        text: 'CRIMINAL ARC ACTIVE // GOPRO POV — METRO PD WILL ENGAGE ON SIGHT.',
        tone: 'alert',
      });
    } else if (arc === 'pd') {
      this.faction = 'blue';
      this.policeHostile = false;
      this.wantedLevel = 0;
      this.emitRadio({
        sender: 'METRO PD COMMAND',
        text: `METRO PD ARC ACTIVE // AXON BODYCAM ONLINE (${PD_RANK_LABELS[this.pdRank]}).`,
        tone: 'info',
      });
    } else if (arc === 'civilian') {
      this.faction = 'red';
      if (this.wantedLevel === 0) {
        this.policeHostile = false;
      }
      this.emitRadio({
        sender: 'DREADPORT CITIZEN',
        text: 'CIVILIAN ARC ACTIVE // GOPRO POV — POLICE ARE PEACEFUL UNLESS PROVOKED.',
        tone: 'info',
      });
    } else {
      if (this.wantedLevel === 0) {
        this.policeHostile = false;
      }
    }
  }

  public provokePolice(reason?: string): void {
    if (this.mode !== 'cops_robbers' || this.arcPath === 'pd') return;
    const wasHostile = this.policeHostile;
    this.policeHostile = true;
    if (this.arcPath === 'undecided' || this.arcPath === 'civilian') {
      this.arcPath = 'criminal';
      this.faction = 'red';
    }
    this.wantedLevel = Math.min(5, Math.max(1, this.wantedLevel + 1));
    if (reason) {
      this.crimesCommitted.push(reason);
    }
    if (!this.alarmActive) {
      this.alarmActive = true;
      this.callbacks.onAlarmTrigger?.();
    }
    if (!wasHostile || reason) {
      this.emitRadio({
        sender: 'METRO DISPATCH',
        text: `CODE 3! ${reason ?? 'ASSAULT ON OFFICER'} — ALL UNITS ENGAGE SUSPECT (HEAT ${this.wantedLevel})!`,
        tone: 'alert',
      });
    }
  }

  public isPoliceHostile(): boolean {
    if (this.mode !== 'cops_robbers') return true;
    return this.policeHostile;
  }

  public setPrisonOutfit(outfit: PrisonOutfitId): void {
    this.prisonOutfit = outfit;
    if (this.weaponsStripped) {
      this.callbacks.onWeaponsStrippedChange?.(true, outfit);
    }
  }

  public spendCash(amount: number): boolean {
    if (amount <= 0) return true;
    if (this.cashSecured < amount) return false;
    this.cashSecured -= amount;
    return true;
  }

  public buyProperty(id: PropertyId): boolean {
    const spec = PROPERTY_CATALOG[id];
    if (!spec) return false;
    if (this.propertiesOwned.includes(id)) return false;
    if (this.cashSecured < spec.cost) return false;

    this.cashSecured -= spec.cost;
    this.propertiesOwned.push(id);
    this.recomputePassiveIncome();
    this.emitRadio({
      sender: 'DREADPORT REALTY',
      text: `DEED SIGNED: ${spec.label} (-${formatCash(spec.cost)}) — ${spec.perk} (+${formatCash(spec.incomePerMin)}/MIN).`,
      tone: 'success',
    });
    return true;
  }

  public buyVehicle(id: VehicleAssetId): boolean {
    const spec = VEHICLE_CATALOG[id];
    if (!spec) return false;
    if (this.vehiclesOwned.includes(id)) return false;
    if (this.cashSecured < spec.cost) return false;

    this.cashSecured -= spec.cost;
    this.vehiclesOwned.push(id);
    this.spawnOwnedVehicleProp(id);
    this.emitRadio({
      sender: 'DREADPORT MOTORS',
      text: `DELIVERED: ${spec.label} (-${formatCash(spec.cost)}) — ${spec.category === 'air' ? 'STAGED ON HELIPAD' : 'PARKED IN DISTRICT'}.`,
      tone: 'success',
    });
    return true;
  }

  public createGang(name: string): boolean {
    const clean = name.trim().toUpperCase().slice(0, 24);
    if (!clean || this.gangName || this.cashSecured < GANG_CREATE_COST) {
      return false;
    }
    this.cashSecured -= GANG_CREATE_COST;
    this.gangName = clean;
    this.emitRadio({
      sender: clean,
      text: `SYNDICATE FORMED: ${clean} IS NOW OPERATING IN DREADPORT (-${formatCash(GANG_CREATE_COST)}).`,
      tone: 'success',
    });
    return true;
  }

  public buyBusiness(bizId: BusinessId): boolean {
    const spec = BUSINESS_CATALOG[bizId];
    if (!spec) return false;
    if (this.businessesOwned.includes(bizId)) return false;
    if (this.cashSecured < spec.cost) return false;

    this.cashSecured -= spec.cost;
    this.businessesOwned.push(bizId);
    this.recomputePassiveIncome();
    this.emitRadio({
      sender: this.corpName ?? this.gangName ?? 'EMPIRE LEDGER',
      text: `ACQUIRED ${spec.label} (-${formatCash(spec.cost)}) — PASSIVE INCOME NOW ${formatCash(this.passiveIncomePerMin)}/MIN.`,
      tone: 'success',
    });
    return true;
  }

  public incorporateEnterprise(name: string): boolean {
    const clean = name.trim().toUpperCase().slice(0, 28);
    if (!clean || this.corpName || this.cashSecured < CORP_INCORPORATE_COST) {
      return false;
    }
    this.cashSecured -= CORP_INCORPORATE_COST;
    this.corpName = clean;
    this.recomputePassiveIncome();
    this.emitRadio({
      sender: clean,
      text: `CORPORATE EMPIRE INCORPORATED: ${clean} (-${formatCash(CORP_INCORPORATE_COST)}) — PASSIVE INCOME BOOSTED TO ${formatCash(this.passiveIncomePerMin)}/MIN!`,
      tone: 'success',
    });
    return true;
  }

  public setPdRank(rank: PdRankId): void {
    this.pdRank = rank;
    const minXp = PD_RANK_XP_THRESHOLDS[rank] ?? 0;
    if (this.pdXp < minXp) {
      this.pdXp = minXp;
    }
    this.callbacks.onPdRankChange?.(rank);
    this.emitRadio({
      sender: 'METRO PD COMMAND',
      text: `ASSIGNMENT CONFIRMED: ${PD_RANK_LABELS[rank]} DIVISION ACTIVE.`,
      tone: 'info',
    });
  }

  public getPdRank(): PdRankId {
    return this.pdRank;
  }

  public isInPrison(): boolean {
    return this.inPrison;
  }

  public getWantedLevel(): number {
    return this.wantedLevel;
  }

  public getHudState(): RpHudState {
    const { factionLabel, enemyFactionLabel } = this.getFactionLabels();
    return {
      mode: this.mode,
      faction: this.faction,
      factionLabel,
      enemyFactionLabel,
      objectiveText: this.buildObjectiveText(),
      interactPrompt: this.interactPrompt,
      cashSecured: this.cashSecured,
      carryingLoot: this.carryingLoot,
      totalLootBags: this.totalLootBags,
      blueScore: this.blueScore,
      redScore: this.redScore,
      alarmActive: this.alarmActive,
      sirenPulse: this.sirenPulse,
      zombieWave: this.zombieWave,
      zombieKills: this.zombieKills,
      zombiesRemaining: this.zombiesRemaining,
      wantedLevel: this.wantedLevel,
      crimesCommitted: [...this.crimesCommitted],
      inPrison: this.inPrison,
      prisonTimeRemaining: Math.ceil(this.prisonTimeRemaining),
      pdRank: this.pdRank,
      pdXp: this.pdXp,
      gangName: this.gangName,
      businessesOwned: [...this.businessesOwned],
      corpName: this.corpName,
      passiveIncomePerMin: this.passiveIncomePerMin,
      arcPath: this.arcPath,
      policeHostile: this.isPoliceHostile(),
      weaponsStripped: this.weaponsStripped,
      prisonOutfit: this.prisonOutfit,
      propertiesOwned: [...this.propertiesOwned],
      vehiclesOwned: [...this.vehiclesOwned],
      activeCameraBrand: this.getActiveCameraBrand(),
    };
  }

  public reset(): void {
    this.configure(this.mode, this.faction, this.mapId);
  }

  public dispose(): void {
    this.clearProps();
    this.interactPrompt = null;
    this.alarmActive = false;
    this.sirenPulse = 0;
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  private getActiveCameraBrand(): 'axon' | 'gopro' {
    if (this.mode === 'cops_robbers') {
      return this.arcPath === 'pd' ? 'axon' : 'gopro';
    }
    return this.faction === 'blue' ? 'axon' : 'gopro';
  }

  private recomputePassiveIncome(): void {
    let bizIncome = 0;
    for (const id of this.businessesOwned) {
      bizIncome += BUSINESS_CATALOG[id]?.incomePerMin ?? 0;
    }
    let propertyIncome = 0;
    for (const id of this.propertiesOwned) {
      propertyIncome += PROPERTY_CATALOG[id]?.incomePerMin ?? 0;
    }
    if (this.corpName) {
      this.passiveIncomePerMin =
        CORP_BASE_INCOME_PER_MIN +
        Math.round(bizIncome * CORP_BUSINESS_MULTIPLIER) +
        propertyIncome;
    } else {
      this.passiveIncomePerMin = bizIncome + propertyIncome;
    }
  }

  private spawnOwnedVehicleProp(id: VehicleAssetId): void {
    const spec = VEHICLE_CATALOG[id];
    if (!spec) return;
    if (!this.vehicleAssetGroup) {
      this.vehicleAssetGroup = new THREE.Group();
      this.vehicleAssetGroup.name = 'rp-owned-vehicles';
      this.scene.add(this.vehicleAssetGroup);
    }

    const root = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: spec.accentColor,
      roughness: 0.32,
      metalness: 0.65,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.55,
      metalness: 0.5,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.35,
      roughness: 0.15,
      metalness: 0.8,
    });
    this.trackedMaterials.push(bodyMat, darkMat, glassMat);

    if (spec.category === 'air') {
      const [hx, , hz] = CITY_LANDMARKS.helipad;
      const offsetX = id === 'stealth_vtol' ? 2.4 : -2.4;
      root.position.set(hx + offsetX, 0, hz);

      const hullGeo = new THREE.BoxGeometry(1.9, 1.15, 4.6);
      const canopyGeo = new THREE.BoxGeometry(1.5, 0.7, 1.8);
      const tailGeo = new THREE.BoxGeometry(0.35, 0.35, 3.4);
      const rotorGeo = new THREE.BoxGeometry(5.6, 0.08, 0.22);
      const skidGeo = new THREE.BoxGeometry(0.14, 0.14, 3.6);
      this.trackedGeometries.push(hullGeo, canopyGeo, tailGeo, rotorGeo, skidGeo);

      const hull = new THREE.Mesh(hullGeo, bodyMat);
      hull.position.set(0, 1.15, 0);
      root.add(hull);

      const canopy = new THREE.Mesh(canopyGeo, glassMat);
      canopy.position.set(0, 1.45, 1.0);
      root.add(canopy);

      const tail = new THREE.Mesh(tailGeo, darkMat);
      tail.position.set(0, 1.35, -3.4);
      root.add(tail);

      const rotor = new THREE.Mesh(rotorGeo, darkMat);
      rotor.position.set(0, 2.05, 0);
      root.add(rotor);

      for (const sx of [-0.95, 0.95]) {
        const skid = new THREE.Mesh(skidGeo, darkMat);
        skid.position.set(sx, 0.12, 0);
        root.add(skid);
      }
    } else {
      // Stage parked ground vehicles cleanly along the open SE plaza curb near helipad/gunsmith
      const slotIndex = this.vehiclesOwned.filter(
        (v) => VEHICLE_CATALOG[v]?.category === 'ground'
      ).length;
      root.position.set(35.5, 0, 34 + slotIndex * 4.8);
      root.rotation.y = Math.PI * 0.5;

      const chassisGeo = new THREE.BoxGeometry(2.0, 0.72, 4.4);
      const cabinGeo = new THREE.BoxGeometry(1.75, 0.58, 2.1);
      const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 12);
      wheelGeo.rotateZ(Math.PI * 0.5);
      this.trackedGeometries.push(chassisGeo, cabinGeo, wheelGeo);

      const chassis = new THREE.Mesh(chassisGeo, bodyMat);
      chassis.position.set(0, 0.62, 0);
      root.add(chassis);

      const cabin = new THREE.Mesh(cabinGeo, glassMat);
      cabin.position.set(0, 1.18, -0.2);
      root.add(cabin);

      for (const [wx, wz] of [
        [-0.95, 1.35],
        [0.95, 1.35],
        [-0.95, -1.35],
        [0.95, -1.35],
      ]) {
        const wheel = new THREE.Mesh(wheelGeo, darkMat);
        wheel.position.set(wx, 0.36, wz);
        root.add(wheel);
      }
    }

    this.vehicleAssetGroup.add(root);
  }

  private awardPdXp(amount: number): void {
    this.pdXp += amount;
    const currentIdx = PD_RANK_ORDER.indexOf(this.pdRank);
    let nextRank = this.pdRank;
    for (let i = currentIdx + 1; i < PD_RANK_ORDER.length; i++) {
      const candidate = PD_RANK_ORDER[i];
      if (this.pdXp >= PD_RANK_XP_THRESHOLDS[candidate]) {
        nextRank = candidate;
      }
    }
    if (nextRank !== this.pdRank) {
      this.pdRank = nextRank;
      this.callbacks.onPdRankChange?.(nextRank);
      this.emitRadio({
        sender: 'METRO PD COMMAND',
        text: `PROMOTION! ADVANCED TO ${PD_RANK_LABELS[nextRank]} (${this.pdXp} XP).`,
        tone: 'success',
      });
    }
  }

  private releaseFromPrison(escaped: boolean): void {
    this.inPrison = false;
    this.prisonTimeRemaining = 0;
    this.weaponsStripped = false;
    this.nearPrisonGate = false;
    this.nearContraband = false;
    this.interactPrompt = null;

    if (this.prisonGateGroup) {
      this.prisonGateGroup.visible = false;
    }
    if (this.prisonGateLight) {
      this.prisonGateLight.intensity = 0;
    }
    if (this.contrabandGroup) {
      this.contrabandGroup.visible = false;
    }
    if (this.contrabandLight) {
      this.contrabandLight.intensity = 0;
    }

    this.callbacks.onWeaponsStrippedChange?.(false);

    if (escaped) {
      this.prisonGuardsProvoked = true;
      this.crimesCommitted.push('PRISON ESCAPE');
      this.wantedLevel = Math.min(5, Math.max(this.wantedLevel + 2, 3));
      this.policeHostile = true;
      this.alarmActive = true;
      this.callbacks.onAlarmTrigger?.();
      this.callbacks.onTeleportPlayer?.(this.prisonReleasePos.clone(), 0);
      this.callbacks.onPrisonStateChange?.(false, 0);
      this.emitRadio({
        sender: 'METRO CORRECTIONS',
        text: `ALL UNITS CODE 3! PRISON ESCAPE AT DREADPORT CORRECTIONAL — HEAT LEVEL ${this.wantedLevel}!`,
        tone: 'alert',
      });
    } else {
      this.prisonGuardsProvoked = false;
      this.wantedLevel = 0;
      this.crimesCommitted = [];
      this.policeHostile = false;
      this.alarmActive = false;
      this.callbacks.onTeleportPlayer?.(this.prisonReleasePos.clone(), 0);
      this.callbacks.onPrisonStateChange?.(false, 0);
      this.emitRadio({
        sender: 'METRO CORRECTIONS',
        text: 'SENTENCE SERVED — GEAR RETURNED, PAROLED OUTSIDE DREADPORT CORRECTIONAL.',
        tone: 'info',
      });
    }
  }

  private restoreCarriedLootBags(): void {
    let restored = 0;
    for (const bag of this.lootBags) {
      if (bag.collected && !bag.secured && restored < this.carryingLoot) {
        bag.collected = false;
        bag.group.visible = true;
        restored += 1;
      }
    }
  }

  private getFactionLabels(): { factionLabel: string; enemyFactionLabel: string } {
    switch (this.mode) {
      case 'zombie_horde':
        return { factionLabel: 'SURVIVOR UNIT', enemyFactionLabel: 'INFECTED HORDE' };
      case 'cops_robbers':
        return this.faction === 'blue'
          ? {
              factionLabel: `PD // ${PD_RANK_LABELS[this.pdRank]}`,
              enemyFactionLabel: 'HEIST CREW',
            }
          : {
              factionLabel: this.corpName ?? this.gangName ?? 'HEIST CREW',
              enemyFactionLabel: 'METRO PD',
            };
      case 'swat_vs_swat':
        return this.faction === 'blue'
          ? { factionLabel: 'SWAT ALPHA', enemyFactionLabel: 'OPFOR BREACHERS' }
          : { factionLabel: 'OPFOR BREACHERS', enemyFactionLabel: 'SWAT ALPHA' };
      case 'soldier_vs_soldier':
        return this.faction === 'blue'
          ? { factionLabel: 'RANGER SQUAD', enemyFactionLabel: 'OPFOR MILITIA' }
          : { factionLabel: 'OPFOR MILITIA', enemyFactionLabel: 'RANGER SQUAD' };
      case 'tactical_clear':
      default:
        return this.faction === 'blue'
          ? { factionLabel: 'AXON UNIT', enemyFactionLabel: 'HOSTILES' }
          : { factionLabel: 'HOSTILES', enemyFactionLabel: 'AXON UNIT' };
    }
  }

  private buildObjectiveText(): string {
    switch (this.mode) {
      case 'zombie_horde':
        return `WAVE ${this.zombieWave} — SURVIVE THE HORDE (${this.zombiesRemaining} LEFT · ${this.zombieKills} KILLS)`;
      case 'cops_robbers': {
        if (this.inPrison) {
          return this.weaponsStripped
            ? `INCARCERATED — SERVE ${Math.ceil(this.prisonTimeRemaining)}s, FIND YARD CONTRABAND OR BREAK OUT`
            : `INCARCERATED (ARMED) — SERVE ${Math.ceil(this.prisonTimeRemaining)}s OR FIGHT TO PRISON GATE TO BREAK OUT`;
        }
        const remaining = this.countRemainingBags();
        if (this.faction === 'red') {
          if (this.carryingLoot > 0) {
            const dirty =
              this.carryingDirtyCash > 0
                ? this.carryingDirtyCash
                : this.carryingLoot * LOOT_VALUE_ROBBER;
            return `LAUNDER ${formatCash(dirty)} AT GETAWAY DROP (${formatCash(this.cashSecured)} BANKED · HEAT ${this.wantedLevel}/5)`;
          }
          return `CRIME RUN: ${remaining}/${this.totalLootBags} TARGETS ACTIVE (${formatCash(this.cashSecured)} BANKED${this.wantedLevel > 0 ? ` · HEAT ${this.wantedLevel}/5` : ''})`;
        }
        return `PD ${PD_RANK_LABELS[this.pdRank]} (${this.pdXp} XP) — SECURE ${remaining}/${this.totalLootBags} SITES & ARREST SUSPECTS (${formatCash(this.cashSecured)})`;
      }
      case 'swat_vs_swat':
        return `CQB SKIRMISH — FIRST TO ${TEAM_TARGET_SCORE} (${this.blueScore} - ${this.redScore})`;
      case 'soldier_vs_soldier':
        return `SQUAD COMBAT — FIRST TO ${TEAM_TARGET_SCORE} (${this.blueScore} - ${this.redScore})`;
      case 'tactical_clear':
      default:
        return 'CLEAR ALL HOSTILES & SECURE THE SECTOR';
    }
  }

  private emitOpeningRadioLine(): void {
    switch (this.mode) {
      case 'zombie_horde':
        this.wavePulseTimer = 2.6;
        this.emitRadio({
          sender: 'BIOHAZARD CMD',
          text: `CONTAINMENT BREACH! WAVE 1 LIVE (${this.zombiesRemaining} INFECTED) — RESUPPLY AT THE AMBER AMMO CRATE.`,
          tone: 'alert',
        });
        break;
      case 'cops_robbers':
        if (this.faction === 'red') {
          this.emitRadio({
            sender: 'HEIST DRIVER',
            text:
              this.mapId === 'city'
                ? 'DREADPORT OPEN-WORLD LIVE. HIT THE BANK, CORNER STORE, DRUG HOUSE OR STREET TARGETS — LAUNDER AT THE EAST DROP!'
                : 'ROB RUN LIVE. 3 CASH DUFFELS ON SITE — GRAB THE LOOT AND EXTRACT AT THE GREEN BEACON!',
            tone: 'info',
          });
        } else {
          this.emitRadio({
            sender: 'METRO DISPATCH',
            text:
              this.mapId === 'city'
                ? `DREADPORT PD ON DUTY (${PD_RANK_LABELS[this.pdRank]}). PATROL DISTRICT, LOCK DOWN CRIME SCENES & ARREST SUSPECTS.`
                : '10-31 HEIST IN PROGRESS! SECURE ALL 3 LOOT BAGS AS EVIDENCE AND NEUTRALIZE ARMED SUSPECTS.',
            tone: 'alert',
          });
        }
        break;
      case 'swat_vs_swat':
        this.emitRadio({
          sender: 'SWAT COMMAND',
          text:
            this.faction === 'blue'
              ? 'SWAT ALPHA: STACKING ON ENTRY. OPFOR BREACHERS INSIDE — FIRST TO 15 TAKES SECTOR.'
              : 'OPFOR BREACHERS: SWAT ALPHA INBOUND. HOLD CORNERS AND DOMINATE TO 15.',
          tone: 'info',
        });
        break;
      case 'soldier_vs_soldier':
        this.emitRadio({
          sender: 'TAC-OPS ACTUAL',
          text:
            this.faction === 'blue'
              ? 'ACTUAL: RANGER SQUAD WEAPONS FREE — CONTACT FRONT, FIRST TO 15 EKIA.'
              : 'MILITIA COMMAND: RANGER SQUAD DEPLOYED — ENGAGE ON SIGHT, FIRST TO 15.',
          tone: 'info',
        });
        break;
      case 'tactical_clear':
      default:
        this.emitRadio({
          sender: 'DISPATCH',
          text: 'AXON BODYCAM ACTIVE — CLEAR ALL HOSTILES AND VERIFY SECTOR.',
          tone: 'info',
        });
        break;
    }
  }

  private emitRadio(line: RpRadioLine): void {
    this.callbacks.onRadioLine?.(line);
  }

  private countRemainingBags(): number {
    let count = 0;
    for (const bag of this.lootBags) {
      if (!bag.collected && !bag.secured) count += 1;
    }
    return count;
  }

  private respawnLootWave(): void {
    for (const bag of this.lootBags) {
      bag.collected = false;
      bag.secured = false;
      bag.group.visible = true;
    }
  }

  // ---------------------------------------------------------------------------
  // 3D Prop Builders (Cops & Robbers Loot Duffels + Extraction / Strobe Zone)
  // ---------------------------------------------------------------------------

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.trackedGeometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.trackedMaterials.push(mat);
    return mat;
  }

  private buildCopsRobbersProps(mapId: MapId): void {
    const layout = MAP_RP_LAYOUTS[mapId] ?? MAP_RP_LAYOUTS.warehouse;
    const root = new THREE.Group();
    root.name = 'rp-mode-props';
    this.propGroup = root;

    // Shared duffel materials
    const duffelBodyMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2c3627, // dark tactical olive-drab
        roughness: 0.88,
        metalness: 0.08,
      })
    );
    const strapMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x151718, // matte black ballistic nylon
        roughness: 0.78,
        metalness: 0.15,
      })
    );
    const zipperMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8d959e,
        roughness: 0.35,
        metalness: 0.85,
      })
    );
    const cashMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2d8a5b,
        emissive: 0x12472b,
        emissiveIntensity: 0.55,
        roughness: 0.65,
      })
    );
    const cashBandMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9c78a,
        roughness: 0.6,
      })
    );

    // Shared duffel geometries
    const mainBodyGeo = this.trackGeo(new THREE.BoxGeometry(0.68, 0.3, 0.34));
    const endCapGeo = this.trackGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.34, 12));
    endCapGeo.rotateX(Math.PI / 2);
    const sidePocketGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.18, 0.05));
    const strapBandGeo = this.trackGeo(new THREE.BoxGeometry(0.05, 0.315, 0.36));
    const handleGeo = this.trackGeo(new THREE.TorusGeometry(0.11, 0.016, 8, 16, Math.PI));
    const zipperGeo = this.trackGeo(new THREE.BoxGeometry(0.62, 0.02, 0.025));
    const cashStackGeo = this.trackGeo(new THREE.BoxGeometry(0.15, 0.055, 0.075));
    const cashBandGeo = this.trackGeo(new THREE.BoxGeometry(0.03, 0.06, 0.08));
    const haloGeo = this.trackGeo(new THREE.RingGeometry(0.46, 0.64, 32));
    haloGeo.rotateX(-Math.PI / 2);
    const bagBeaconGeo = this.trackGeo(new THREE.CylinderGeometry(0.32, 0.42, 1.35, 20, 1, true));

    this.lootBags = [];

    for (let i = 0; i < layout.lootSpots.length; i++) {
      const spec = layout.lootSpots[i];
      const bagGroup = new THREE.Group();
      bagGroup.position.set(spec.position[0], spec.position[1], spec.position[2]);
      bagGroup.rotation.y = (i * 1.15) + 0.35;

      // Duffel main body + rounded ends
      const bodyMesh = new THREE.Mesh(mainBodyGeo, duffelBodyMat);
      bodyMesh.position.y = 0.16;
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      bagGroup.add(bodyMesh);

      const leftCap = new THREE.Mesh(endCapGeo, duffelBodyMat);
      leftCap.position.set(-0.34, 0.16, 0);
      leftCap.castShadow = true;
      bagGroup.add(leftCap);

      const rightCap = new THREE.Mesh(endCapGeo, duffelBodyMat);
      rightCap.position.set(0.34, 0.16, 0);
      rightCap.castShadow = true;
      bagGroup.add(rightCap);

      // Side pockets
      const frontPocket = new THREE.Mesh(sidePocketGeo, strapMat);
      frontPocket.position.set(0, 0.14, 0.18);
      bagGroup.add(frontPocket);

      const backPocket = new THREE.Mesh(sidePocketGeo, strapMat);
      backPocket.position.set(0, 0.14, -0.18);
      bagGroup.add(backPocket);

      // Reinforcement nylon straps + arched handles
      for (const sx of [-0.16, 0.16]) {
        const band = new THREE.Mesh(strapBandGeo, strapMat);
        band.position.set(sx, 0.16, 0);
        bagGroup.add(band);
      }

      const handleFront = new THREE.Mesh(handleGeo, strapMat);
      handleFront.position.set(0, 0.3, 0.08);
      bagGroup.add(handleFront);

      const handleBack = new THREE.Mesh(handleGeo, strapMat);
      handleBack.position.set(0, 0.3, -0.08);
      bagGroup.add(handleBack);

      // Zipper ridge
      const zipper = new THREE.Mesh(zipperGeo, zipperMat);
      zipper.position.set(0, 0.315, 0);
      bagGroup.add(zipper);

      // Peeking cash bundles on top
      for (let c = 0; c < 2; c++) {
        const stack = new THREE.Mesh(cashStackGeo, cashMat);
        stack.position.set(-0.08 + c * 0.17, 0.33, (c === 0 ? 0.03 : -0.03));
        stack.rotation.y = c === 0 ? 0.2 : -0.25;
        bagGroup.add(stack);

        const cBand = new THREE.Mesh(cashBandGeo, cashBandMat);
        cBand.position.copy(stack.position);
        cBand.rotation.copy(stack.rotation);
        bagGroup.add(cBand);
      }

      const spotColor = spec.accentColor ?? 0x10e88a;

      // Glowing objective halo ring on the floor
      const haloMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: spotColor,
          transparent: true,
          opacity: 0.6,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      const haloMesh = new THREE.Mesh(haloGeo, haloMat);
      haloMesh.position.y = 0.03;
      bagGroup.add(haloMesh);

      // Subtle translucent beacon cylinder
      const beaconMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: spotColor,
          transparent: true,
          opacity: 0.18,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
      const beaconMesh = new THREE.Mesh(bagBeaconGeo, beaconMat);
      beaconMesh.position.y = 0.72;
      bagGroup.add(beaconMesh);

      // Soft fill light so robbery spots pop in night_raid
      const bagLight = new THREE.PointLight(spotColor, 1.1, 4.5, 2.0);
      bagLight.position.set(0, 0.65, 0);
      bagGroup.add(bagLight);

      root.add(bagGroup);
      this.lootBags.push({
        spec,
        position: new THREE.Vector3(spec.position[0], spec.position[1], spec.position[2]),
        group: bagGroup,
        haloMesh,
        beaconMesh,
        collected: false,
        secured: false,
      });
    }

    // Prison cell, breakout gate, release & contraband stash coordinates
    this.prisonCellPos.set(
      layout.prisonCell[0],
      layout.prisonCell[1],
      layout.prisonCell[2]
    );
    this.prisonGatePos.set(
      layout.prisonGate[0],
      layout.prisonGate[1],
      layout.prisonGate[2]
    );
    this.prisonReleasePos.set(
      layout.prisonRelease[0],
      layout.prisonRelease[1],
      layout.prisonRelease[2]
    );
    if (mapId === 'city') {
      const [cx, cy, cz] = CITY_LANDMARKS.prisonContraband;
      this.prisonContrabandPos.set(cx, cy, cz);
    } else {
      this.prisonContrabandPos.set(
        layout.prisonCell[0] + 1.8,
        layout.prisonCell[1],
        layout.prisonCell[2] + 1.2
      );
    }

    // Prison Yard Breakout Gate marker (visible when incarcerated)
    const prisonGateGroup = new THREE.Group();
    prisonGateGroup.position.copy(this.prisonGatePos);
    prisonGateGroup.visible = false;

    const gateRingGeo = this.trackGeo(new THREE.RingGeometry(1.6, 1.92, 32));
    gateRingGeo.rotateX(-Math.PI / 2);
    const gateRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff4433,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.prisonGateRingMesh = new THREE.Mesh(gateRingGeo, gateRingMat);
    this.prisonGateRingMesh.position.y = 0.04;
    prisonGateGroup.add(this.prisonGateRingMesh);

    const gateBeaconGeo = this.trackGeo(new THREE.CylinderGeometry(1.65, 1.85, 3.2, 24, 1, true));
    const gateBeaconMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff4433,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.prisonGateBeaconMesh = new THREE.Mesh(gateBeaconGeo, gateBeaconMat);
    this.prisonGateBeaconMesh.position.y = 1.6;
    prisonGateGroup.add(this.prisonGateBeaconMesh);

    this.prisonGateLight = new THREE.PointLight(0xff4433, 0, 10, 1.8);
    this.prisonGateLight.position.set(0, 1.5, 0);
    prisonGateGroup.add(this.prisonGateLight);

    this.prisonGateGroup = prisonGateGroup;
    root.add(prisonGateGroup);

    // Concealed Prison Yard Contraband Stash prop (visible when incarcerated & unarmed)
    const contrabandGroup = new THREE.Group();
    contrabandGroup.name = 'rp-prison-contraband';
    contrabandGroup.position.copy(this.prisonContrabandPos);
    contrabandGroup.visible = false;

    const stashWrapMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3f3c36,
        roughness: 0.92,
        metalness: 0.08,
      })
    );
    const stashGunMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x16191d,
        roughness: 0.36,
        metalness: 0.82,
      })
    );
    const stashBrassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd99b26,
        roughness: 0.3,
        metalness: 0.85,
      })
    );

    const wrapGeo = this.trackGeo(new THREE.BoxGeometry(0.46, 0.09, 0.32));
    const wrapMesh = new THREE.Mesh(wrapGeo, stashWrapMat);
    wrapMesh.position.y = 0.045;
    wrapMesh.rotation.y = 0.35;
    wrapMesh.castShadow = true;
    wrapMesh.receiveShadow = true;
    contrabandGroup.add(wrapMesh);

    // Concealed 9mm pistol slide & grip resting on rolled canvas wrap
    const slideGeo = this.trackGeo(new THREE.BoxGeometry(0.24, 0.042, 0.046));
    const slideMesh = new THREE.Mesh(slideGeo, stashGunMat);
    slideMesh.position.set(0.02, 0.115, 0);
    slideMesh.rotation.y = 0.25;
    contrabandGroup.add(slideMesh);

    const gripGeo = this.trackGeo(new THREE.BoxGeometry(0.055, 0.04, 0.11));
    const gripMesh = new THREE.Mesh(gripGeo, stashGunMat);
    gripMesh.position.set(-0.075, 0.105, 0.045);
    gripMesh.rotation.y = 0.52;
    contrabandGroup.add(gripMesh);

    // Spare 9mm magazine beside pistol
    const magGeo = this.trackGeo(new THREE.BoxGeometry(0.04, 0.026, 0.11));
    const magMesh = new THREE.Mesh(magGeo, stashBrassMat);
    magMesh.position.set(0.11, 0.102, 0.075);
    magMesh.rotation.y = -0.3;
    contrabandGroup.add(magMesh);

    const contrabandRingGeo = this.trackGeo(new THREE.RingGeometry(0.42, 0.56, 28));
    contrabandRingGeo.rotateX(-Math.PI / 2);
    const contrabandRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.contrabandRingMesh = new THREE.Mesh(contrabandRingGeo, contrabandRingMat);
    this.contrabandRingMesh.position.y = 0.03;
    contrabandGroup.add(this.contrabandRingMesh);

    this.contrabandLight = new THREE.PointLight(0xf59e0b, 0, 5.5, 2.0);
    this.contrabandLight.position.set(0, 0.55, 0);
    contrabandGroup.add(this.contrabandLight);

    this.contrabandGroup = contrabandGroup;
    root.add(contrabandGroup);

    // Extraction / Getaway Zone
    this.extractionPos.set(
      layout.extraction[0],
      layout.extraction[1],
      layout.extraction[2]
    );
    const extractGroup = new THREE.Group();
    extractGroup.position.copy(this.extractionPos);

    const zoneColor = this.faction === 'red' ? 0x10e88a : 0x2f8cff;

    const outerRingGeo = this.trackGeo(new THREE.RingGeometry(2.15, 2.48, 40));
    outerRingGeo.rotateX(-Math.PI / 2);
    const outerRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: zoneColor,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.extractionRingMesh = new THREE.Mesh(outerRingGeo, outerRingMat);
    this.extractionRingMesh.position.y = 0.035;
    extractGroup.add(this.extractionRingMesh);

    const innerRingGeo = this.trackGeo(new THREE.RingGeometry(1.55, 1.72, 6));
    innerRingGeo.rotateX(-Math.PI / 2);
    const innerRingMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: zoneColor,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.extractionInnerRingMesh = new THREE.Mesh(innerRingGeo, innerRingMat);
    this.extractionInnerRingMesh.position.y = 0.04;
    extractGroup.add(this.extractionInnerRingMesh);

    const beaconGeo = this.trackGeo(new THREE.CylinderGeometry(2.2, 2.35, 3.6, 32, 1, true));
    const beaconMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: zoneColor,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.extractionBeaconMesh = new THREE.Mesh(beaconGeo, beaconMat);
    this.extractionBeaconMesh.position.y = 1.8;
    extractGroup.add(this.extractionBeaconMesh);

    // Police red/blue rotating strobe rig (activates when alarmActive is true)
    const strobePivot = new THREE.Group();
    strobePivot.position.set(0, 2.6, 0);
    strobePivot.visible = false;

    const lensGeo = this.trackGeo(new THREE.SphereGeometry(0.14, 10, 10));
    this.strobeRedLensMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xff2233,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.strobeBlueLensMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x1e78ff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );

    const redLens = new THREE.Mesh(lensGeo, this.strobeRedLensMat);
    redLens.position.set(0.35, 0, 0);
    strobePivot.add(redLens);

    const blueLens = new THREE.Mesh(lensGeo, this.strobeBlueLensMat);
    blueLens.position.set(-0.35, 0, 0);
    strobePivot.add(blueLens);

    this.strobeRedLight = new THREE.PointLight(0xff2233, 0, 14, 1.8);
    this.strobeRedLight.position.set(0.45, 0, 0);
    strobePivot.add(this.strobeRedLight);

    this.strobeBlueLight = new THREE.PointLight(0x1e78ff, 0, 14, 1.8);
    this.strobeBlueLight.position.set(-0.45, 0, 0);
    strobePivot.add(this.strobeBlueLight);

    extractGroup.add(strobePivot);
    this.strobePivot = strobePivot;

    root.add(extractGroup);
    this.scene.add(root);
  }

  private buildZombieSupplyProps(mapId: MapId): void {
    const layout = MAP_RP_LAYOUTS[mapId] ?? MAP_RP_LAYOUTS.warehouse;
    this.supplyCratePos.set(
      layout.supplyCrate[0],
      layout.supplyCrate[1],
      layout.supplyCrate[2]
    );

    const root = new THREE.Group();
    root.name = 'rp-mode-props';
    this.propGroup = root;

    const crateGroup = new THREE.Group();
    crateGroup.position.copy(this.supplyCratePos);

    // Olive-drab military steel body & dark gunmetal hardware materials
    const oliveMetalMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b442d,
        roughness: 0.62,
        metalness: 0.42,
      })
    );
    const darkSteelMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x1f2326,
        roughness: 0.48,
        metalness: 0.72,
      })
    );
    const latchMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x8f989f,
        roughness: 0.35,
        metalness: 0.85,
      })
    );
    const medkitMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xd9dde0,
        roughness: 0.55,
        metalness: 0.1,
      })
    );
    const crossRedMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xc92a2a,
        emissive: 0x551010,
        emissiveIntensity: 0.35,
        roughness: 0.45,
      })
    );

    // Procedural stenciled lid texture ("AMMO / RESUPPLY" + hazard chevrons)
    let lidMat: THREE.MeshStandardMaterial = oliveMetalMat;
    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 320;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        // Olive steel base with subtle worn grain
        ctx.fillStyle = '#3b442d';
        ctx.fillRect(0, 0, 512, 320);

        ctx.fillStyle = 'rgba(20, 24, 16, 0.22)';
        for (let i = 0; i < 180; i++) {
          const rx = ((i * 73) % 512);
          const ry = ((i * 41) % 320);
          ctx.fillRect(rx, ry, 18 + (i % 24), 2 + (i % 4));
        }

        // Recessed border frame
        ctx.strokeStyle = '#252b1c';
        ctx.lineWidth = 10;
        ctx.strokeRect(14, 14, 484, 292);

        // Top & bottom amber/black hazard stripes
        ctx.save();
        ctx.beginPath();
        ctx.rect(24, 24, 464, 22);
        ctx.rect(24, 274, 464, 22);
        ctx.clip();
        ctx.fillStyle = '#d98a0b';
        ctx.fillRect(24, 24, 464, 272);
        ctx.fillStyle = '#1b1d1a';
        for (let sx = -320; sx < 640; sx += 36) {
          ctx.beginPath();
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx + 18, 0);
          ctx.lineTo(sx - 120, 320);
          ctx.lineTo(sx - 138, 320);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        // Bold military stencil lettering
        ctx.fillStyle = '#f2b838';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 54px monospace';
        ctx.fillText('AMMO SUPPLY', 256, 134);
        ctx.fillStyle = '#d8dcc8';
        ctx.font = 'bold 26px monospace';
        ctx.fillText('5.56 / 9MM / ORD / MED', 256, 198);
        ctx.fillStyle = 'rgba(242, 184, 56, 0.78)';
        ctx.font = 'bold 18px monospace';
        ctx.fillText('LOT #ZD-04  •  TACTICAL RESUPPLY', 256, 240);
      }

      const lidTex = new THREE.CanvasTexture(canvas);
      lidTex.colorSpace = THREE.SRGBColorSpace;
      lidTex.anisotropy = 4;
      lidTex.needsUpdate = true;
      this.trackedTextures.push(lidTex);

      lidMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          map: lidTex,
          roughness: 0.56,
          metalness: 0.36,
        })
      );
    }

    // Crate main body (0.94m wide x 0.44m tall x 0.58m deep)
    const bodyGeo = this.trackGeo(new THREE.BoxGeometry(0.94, 0.44, 0.58));
    const bodyMesh = new THREE.Mesh(bodyGeo, oliveMetalMat);
    bodyMesh.position.y = 0.24;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    crateGroup.add(bodyMesh);

    // Bottom skid runners so crate sits cleanly on ground
    const skidGeo = this.trackGeo(new THREE.BoxGeometry(0.98, 0.04, 0.1));
    for (const sz of [-0.21, 0.21]) {
      const skid = new THREE.Mesh(skidGeo, darkSteelMat);
      skid.position.set(0, 0.02, sz);
      skid.castShadow = true;
      skid.receiveShadow = true;
      crateGroup.add(skid);
    }

    // Stenciled top lid
    const lidGeo = this.trackGeo(new THREE.BoxGeometry(0.98, 0.075, 0.62));
    const lidMaterials = [
      oliveMetalMat,
      oliveMetalMat,
      lidMat, // +Y stenciled top
      oliveMetalMat,
      oliveMetalMat,
      oliveMetalMat,
    ];
    const lidMesh = new THREE.Mesh(lidGeo, lidMaterials);
    lidMesh.position.y = 0.495;
    lidMesh.castShadow = true;
    lidMesh.receiveShadow = true;
    crateGroup.add(lidMesh);

    // Corner reinforcement bumper rails
    const cornerGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.48, 0.06));
    for (const cx of [-0.46, 0.46]) {
      for (const cz of [-0.28, 0.28]) {
        const corner = new THREE.Mesh(cornerGeo, darkSteelMat);
        corner.position.set(cx, 0.26, cz);
        crateGroup.add(corner);
      }
    }

    // Front heavy steel latches
    const latchGeo = this.trackGeo(new THREE.BoxGeometry(0.065, 0.13, 0.032));
    for (const lx of [-0.26, 0.26]) {
      const latch = new THREE.Mesh(latchGeo, latchMat);
      latch.position.set(lx, 0.43, 0.305);
      crateGroup.add(latch);
    }

    // Side carry handles
    const handleGeo = this.trackGeo(new THREE.BoxGeometry(0.04, 0.045, 0.24));
    for (const hx of [-0.49, 0.49]) {
      const handle = new THREE.Mesh(handleGeo, darkSteelMat);
      handle.position.set(hx, 0.32, 0);
      crateGroup.add(handle);
    }

    // Small field IFAK medkit sitting on corner of lid
    const medGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.08, 0.16));
    const medMesh = new THREE.Mesh(medGeo, medkitMat);
    medMesh.position.set(0.32, 0.57, -0.15);
    medMesh.rotation.y = -0.22;
    medMesh.castShadow = true;
    crateGroup.add(medMesh);

    const crossHGeo = this.trackGeo(new THREE.BoxGeometry(0.09, 0.008, 0.028));
    const crossVGeo = this.trackGeo(new THREE.BoxGeometry(0.028, 0.008, 0.09));
    const crossH = new THREE.Mesh(crossHGeo, crossRedMat);
    crossH.position.set(0, 0.042, 0);
    medMesh.add(crossH);
    const crossV = new THREE.Mesh(crossVGeo, crossRedMat);
    crossV.position.set(0, 0.042, 0);
    medMesh.add(crossV);

    // Pulsing amber beacon ring on the floor
    const ringGeo = this.trackGeo(new THREE.RingGeometry(0.76, 0.98, 36));
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.supplyBeaconRing = new THREE.Mesh(ringGeo, ringMat);
    this.supplyBeaconRing.position.y = 0.032;
    crateGroup.add(this.supplyBeaconRing);

    // Subtle translucent amber vertical beacon cylinder
    const cylGeo = this.trackGeo(new THREE.CylinderGeometry(0.68, 0.84, 2.25, 24, 1, true));
    const cylMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.supplyBeaconCyl = new THREE.Mesh(cylGeo, cylMat);
    this.supplyBeaconCyl.position.y = 1.14;
    crateGroup.add(this.supplyBeaconCyl);

    // Warm amber fill light so crate stands out in night_raid & forest fog
    this.supplyCrateLight = new THREE.PointLight(0xf59e0b, 1.5, 6.5, 1.8);
    this.supplyCrateLight.position.set(0, 1.05, 0);
    crateGroup.add(this.supplyCrateLight);

    root.add(crateGroup);
    this.scene.add(root);
  }

  private clearProps(): void {
    if (this.propGroup) {
      this.scene.remove(this.propGroup);
      this.propGroup = null;
    }
    if (this.vehicleAssetGroup) {
      this.scene.remove(this.vehicleAssetGroup);
      this.vehicleAssetGroup = null;
    }

    for (const geo of this.trackedGeometries) {
      geo.dispose();
    }
    this.trackedGeometries = [];

    for (const mat of this.trackedMaterials) {
      mat.dispose();
    }
    this.trackedMaterials = [];

    for (const tex of this.trackedTextures) {
      tex.dispose();
    }
    this.trackedTextures = [];

    this.lootBags = [];
    this.extractionRingMesh = null;
    this.extractionInnerRingMesh = null;
    this.extractionBeaconMesh = null;
    this.strobePivot = null;
    this.strobeRedLight = null;
    this.strobeBlueLight = null;
    this.strobeRedLensMat = null;
    this.strobeBlueLensMat = null;
    this.prisonGateGroup = null;
    this.prisonGateRingMesh = null;
    this.prisonGateBeaconMesh = null;
    this.prisonGateLight = null;
    this.contrabandGroup = null;
    this.contrabandRingMesh = null;
    this.contrabandLight = null;
    this.supplyBeaconRing = null;
    this.supplyBeaconCyl = null;
    this.supplyCrateLight = null;
  }
}
