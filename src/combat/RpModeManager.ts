import * as THREE from 'three';
import type { MapId } from '../types/bodycam';
import type {
  RpCallbacks,
  RpFaction,
  RpHudState,
  RpModeId,
  RpRadioLine,
} from '../types/rp';

interface LootSpotSpec {
  id: string;
  label: string;
  position: [number, number, number];
}

interface MapRpLayout {
  lootSpots: [LootSpotSpec, LootSpotSpec, LootSpotSpec];
  extraction: [number, number, number];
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

const LOOT_VALUE_ROBBER = 100_000;
const LOOT_VALUE_POLICE = 50_000;
const TEAM_TARGET_SCORE = 15;
const LOOT_INTERACT_RADIUS = 2.8;
const EXTRACT_INTERACT_RADIUS = 3.4;

/**
 * Safe, collider-free coordinates tailored per map (derived from verified
 * level spawn & patrol points in CQBLevel, HotelLevel, and ForestLevel).
 */
const MAP_RP_LAYOUTS: Record<MapId, MapRpLayout> = {
  warehouse: {
    lootSpots: [
      { id: 'wh-loot-1', label: 'EAST OFFICE SAFE', position: [10.5, 0, 3.2] },
      { id: 'wh-loot-2', label: 'WEST LOADING DOCK', position: [-11.8, 0, 2.5] },
      { id: 'wh-loot-3', label: 'NORTH VAULT BAY', position: [1.8, 0, -10.5] },
    ],
    extraction: [0, 0, 10.6],
  },
  hotel: {
    lootSpots: [
      { id: 'ht-loot-1', label: 'GRAND LOBBY VAULT', position: [-1.2, 0, -2.5] },
      { id: 'ht-loot-2', label: 'LOUNGE CASH REGISTER', position: [12.4, 0, -2.2] },
      { id: 'ht-loot-3', label: 'CONFERENCE BRIEFCASE', position: [-9.5, 0, -13.6] },
    ],
    extraction: [0, 0, 26.0],
  },
  forest: {
    lootSpots: [
      { id: 'fr-loot-1', label: 'RANGER CABIN STASH', position: [-18.2, 0, 7.8] },
      { id: 'fr-loot-2', label: 'COMMS BUNKER VAULT', position: [16.8, 0, -21.0] },
      { id: 'fr-loot-3', label: 'WATCHTOWER DROP', position: [21.0, 0, 15.0] },
    ],
    extraction: [0, 0, 30.6],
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

  private cashSecured = 0;
  private carryingLoot = 0;
  private totalLootBags = 0;
  private blueScore = 0;
  private redScore = 0;
  private alarmActive = false;
  private sirenPulse = 0;
  private interactPrompt: string | null = null;
  private nearbyLootIndex = -1;
  private inExtractionZone = false;
  private heistWave = 1;
  private killLineCursor = 0;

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
    this.blueScore = 0;
    this.redScore = 0;
    this.alarmActive = false;
    this.sirenPulse = 0;
    this.interactPrompt = null;
    this.nearbyLootIndex = -1;
    this.inExtractionZone = false;
    this.heistWave = 1;
    this.killLineCursor = 0;

    if (mode === 'cops_robbers') {
      this.buildCopsRobbersProps(mapId);
      this.totalLootBags = this.lootBags.length;
    } else {
      this.totalLootBags = 0;
    }

    this.emitOpeningRadioLine();
  }

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3): void {
    if (this.mode !== 'cops_robbers') {
      this.interactPrompt = null;
      this.nearbyLootIndex = -1;
      this.inExtractionZone = false;
      this.sirenPulse = 0;
      return;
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

    // Update contextual interact prompt
    if (this.faction === 'red') {
      if (this.inExtractionZone && this.carryingLoot > 0) {
        const payout = this.carryingLoot * LOOT_VALUE_ROBBER;
        this.interactPrompt = `[SPACE] EXTRACT CASH (${formatCash(payout)})`;
      } else if (this.nearbyLootIndex !== -1) {
        this.interactPrompt = `[SPACE] GRAB LOOT BAG (${formatCash(LOOT_VALUE_ROBBER)})`;
      } else {
        this.interactPrompt = null;
      }
    } else {
      if (this.nearbyLootIndex !== -1) {
        this.interactPrompt = '[SPACE] SECURE LOOT EVIDENCE';
      } else {
        this.interactPrompt = null;
      }
    }
  }

  public tryInteract(playerPos: THREE.Vector3): boolean {
    if (this.mode !== 'cops_robbers') return false;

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
      // Priority 1: Extract carried loot at getaway zone
      if (atExtraction && this.carryingLoot > 0) {
        const extractedBags = this.carryingLoot;
        const payout = extractedBags * LOOT_VALUE_ROBBER;
        this.cashSecured += payout;
        this.carryingLoot = 0;
        this.redScore += extractedBags;
        this.callbacks.onExtractSuccess?.();

        const remaining = this.countRemainingBags();
        if (remaining === 0) {
          this.heistWave += 1;
          this.emitRadio({
            sender: 'HEIST DRIVER',
            text: `CLEAN SCORE! ${formatCash(this.cashSecured)} SECURED — FRESH STASH WAVE #${this.heistWave} SPOTTED.`,
            tone: 'success',
          });
          this.respawnLootWave();
        } else {
          this.emitRadio({
            sender: 'HEIST DRIVER',
            text: `BANKED ${formatCash(payout)}! ${remaining} BAG${remaining === 1 ? '' : 'S'} LEFT ON SITE.`,
            tone: 'success',
          });
        }
        return true;
      }

      // Priority 2: Grab nearby loot bag
      if (closestIdx !== -1) {
        const bag = this.lootBags[closestIdx];
        bag.collected = true;
        bag.group.visible = false;
        this.carryingLoot += 1;
        this.callbacks.onLootGrab?.();

        const wasAlarmActive = this.alarmActive;
        if (!wasAlarmActive) {
          this.alarmActive = true;
          this.callbacks.onAlarmTrigger?.();
          this.emitRadio({
            sender: 'METRO DISPATCH',
            text: `ALL UNITS CODE 3! SILENT ALARM TRIPPED AT ${bag.spec.label} — ARMED ROBBERS ON SCENE!`,
            tone: 'alert',
          });
        } else {
          this.emitRadio({
            sender: 'HEIST CREW',
            text: `BAG SECURED (${bag.spec.label}) — CARRYING ${this.carryingLoot}. PUSH TO GETAWAY ZONE!`,
            tone: 'info',
          });
        }
        return true;
      }

      return false;
    }

    // Police / SWAT (`blue`): secure evidence bags
    if (closestIdx !== -1) {
      const bag = this.lootBags[closestIdx];
      bag.secured = true;
      bag.group.visible = false;
      this.cashSecured += LOOT_VALUE_POLICE;
      this.blueScore += 1;
      this.callbacks.onLootGrab?.();
      this.callbacks.onExtractSuccess?.();

      const remaining = this.countRemainingBags();
      if (remaining === 0) {
        this.heistWave += 1;
        this.alarmActive = false;
        this.emitRadio({
          sender: 'METRO DISPATCH',
          text: `ALL EVIDENCE LOCKED DOWN (${formatCash(this.cashSecured)})! NEW SUSPECT STASH DETECTED — WAVE #${this.heistWave}.`,
          tone: 'success',
        });
        this.respawnLootWave();
      } else {
        this.emitRadio({
          sender: 'METRO SWAT',
          text: `EVIDENCE LOCKED AT ${bag.spec.label} (+${formatCash(LOOT_VALUE_POLICE)}). ${remaining} BAG${remaining === 1 ? '' : 'S'} REMAINING.`,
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

    if (this.mode === 'tactical_clear') return;

    const myScore = this.faction === 'blue' ? this.blueScore : this.redScore;
    const labels = this.getFactionLabels();

    if (this.mode === 'cops_robbers') {
      const lines = this.faction === 'blue' ? COPS_KILL_LINES_BLUE : COPS_KILL_LINES_RED;
      const text = lines[this.killLineCursor++ % lines.length];
      this.emitRadio({
        sender: labels.factionLabel,
        text,
        tone: 'info',
      });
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

    if (this.mode === 'tactical_clear') return;

    if (this.mode === 'cops_robbers') {
      if (this.faction === 'red' && this.carryingLoot > 0) {
        // Restore any carried loot bags back onto the field
        let restored = 0;
        for (const bag of this.lootBags) {
          if (bag.collected && !bag.secured && restored < this.carryingLoot) {
            bag.collected = false;
            bag.group.visible = true;
            restored += 1;
          }
        }
        this.carryingLoot = 0;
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

  private getFactionLabels(): { factionLabel: string; enemyFactionLabel: string } {
    switch (this.mode) {
      case 'cops_robbers':
        return this.faction === 'blue'
          ? { factionLabel: 'METRO SWAT', enemyFactionLabel: 'HEIST CREW' }
          : { factionLabel: 'HEIST CREW', enemyFactionLabel: 'METRO SWAT' };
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
      case 'cops_robbers': {
        const remaining = this.countRemainingBags();
        if (this.faction === 'red') {
          if (this.carryingLoot > 0) {
            return `EXTRACT ${this.carryingLoot} LOOT BAG${this.carryingLoot > 1 ? 'S' : ''} TO GETAWAY ZONE (${formatCash(this.cashSecured)} BANKED)`;
          }
          return `ROB RUN: GRAB ${remaining}/${this.totalLootBags} CASH BAGS & EXTRACT (${formatCash(this.cashSecured)})`;
        }
        return `LOCK DOWN ${remaining}/${this.totalLootBags} LOOT BAGS & NEUTRALIZE HEIST CREW (${formatCash(this.cashSecured)})`;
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
      case 'cops_robbers':
        if (this.faction === 'red') {
          this.emitRadio({
            sender: 'HEIST DRIVER',
            text: 'ROB RUN LIVE. 3 CASH DUFFELS ON SITE — GRAB THE LOOT AND EXTRACT AT THE GREEN BEACON!',
            tone: 'info',
          });
        } else {
          this.emitRadio({
            sender: 'METRO DISPATCH',
            text: '10-31 HEIST IN PROGRESS! SECURE ALL 3 LOOT BAGS AS EVIDENCE AND NEUTRALIZE ARMED SUSPECTS.',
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

      // Glowing emerald money/objective halo ring on the floor
      const haloMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x10e88a,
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

      // Subtle translucent emerald beacon cylinder
      const beaconMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x10e88a,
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

      // Soft emerald fill light so bags pop in night_raid
      const bagLight = new THREE.PointLight(0x10e88a, 1.1, 4.5, 2.0);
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

  private clearProps(): void {
    if (this.propGroup) {
      this.scene.remove(this.propGroup);
      this.propGroup = null;
    }

    for (const geo of this.trackedGeometries) {
      geo.dispose();
    }
    this.trackedGeometries = [];

    for (const mat of this.trackedMaterials) {
      mat.dispose();
    }
    this.trackedMaterials = [];

    this.lootBags = [];
    this.extractionRingMesh = null;
    this.extractionInnerRingMesh = null;
    this.extractionBeaconMesh = null;
    this.strobePivot = null;
    this.strobeRedLight = null;
    this.strobeBlueLight = null;
    this.strobeRedLensMat = null;
    this.strobeBlueLensMat = null;
  }
}
