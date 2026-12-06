import type * as THREE from 'three';
import type { MapId } from './bodycam';

export type RpModeId =
  | 'tactical_clear'
  | 'cops_robbers'
  | 'swat_vs_swat'
  | 'soldier_vs_soldier'
  | 'zombie_horde';

export const RP_MODE_ORDER: readonly RpModeId[] = [
  'tactical_clear',
  'cops_robbers',
  'swat_vs_swat',
  'soldier_vs_soldier',
  'zombie_horde',
];

export const RP_MODE_LABELS: Record<RpModeId, string> = {
  tactical_clear: 'TACTICAL CLEAR',
  cops_robbers: 'COPS & ROBBERS',
  swat_vs_swat: 'SWAT vs SWAT',
  soldier_vs_soldier: 'SOLDIER vs SOLDIER',
  zombie_horde: 'ZOMBIE HORDE',
};

export type RpFaction = 'blue' | 'red';

export type PlaystylePreference =
  | 'balanced'
  | 'pve_npc'
  | 'pvp_hostile'
  | 'criminal_empire'
  | 'pd_career';

export const PLAYSTYLE_ORDER: readonly PlaystylePreference[] = [
  'balanced',
  'pve_npc',
  'pvp_hostile',
  'criminal_empire',
  'pd_career',
];

export const PLAYSTYLE_LABELS: Record<PlaystylePreference, string> = {
  balanced: 'BALANCED MIX',
  pve_npc: 'PVE // NPC ONLY',
  pvp_hostile: 'PVP // HOSTILE',
  criminal_empire: 'CRIMINAL EMPIRE',
  pd_career: 'PD CAREER',
};

export type PdRankId =
  | 'dispatch'
  | 'street_patrol'
  | 'prison_guard'
  | 'detective'
  | 'swat';

export const PD_RANK_ORDER: readonly PdRankId[] = [
  'dispatch',
  'street_patrol',
  'prison_guard',
  'detective',
  'swat',
];

export const PD_RANK_LABELS: Record<PdRankId, string> = {
  dispatch: 'DISPATCH',
  street_patrol: 'STREET PATROL',
  prison_guard: 'PRISON GUARD',
  detective: 'DETECTIVE',
  swat: 'SWAT COMMAND',
};

export type OutfitStyleId =
  | 'tactical'
  | 'streetwear'
  | 'business_suit'
  | 'civilian_jacket';

export type OutfitPaletteId = 'charcoal' | 'navy' | 'olive' | 'crimson' | 'sand';

export type TattooStyleId =
  | 'none'
  | 'wrist_ink'
  | 'tribal_sleeve'
  | 'syndicate_full';

export interface CharacterCustomization {
  outfit: OutfitStyleId;
  palette: OutfitPaletteId;
  tattoo: TattooStyleId;
}

export const DEFAULT_CHARACTER_CUSTOMIZATION: CharacterCustomization = {
  outfit: 'tactical',
  palette: 'charcoal',
  tattoo: 'none',
};

export type BusinessId = 'laundromat' | 'nightclub' | 'chop_shop';

export interface RpRadioLine {
  sender: string;
  text: string;
  tone: 'info' | 'alert' | 'success';
}

export interface RpHudState {
  mode: RpModeId;
  faction: RpFaction;
  factionLabel: string;
  enemyFactionLabel: string;
  objectiveText: string;
  interactPrompt: string | null;
  cashSecured: number;
  carryingLoot: number;
  totalLootBags: number;
  blueScore: number;
  redScore: number;
  alarmActive: boolean;
  sirenPulse: number; // 0..1 for subtle visual red/blue edge pulse
  zombieWave?: number;
  zombieKills?: number;
  zombiesRemaining?: number;
  // Open-world RP career & crime state
  wantedLevel?: number;
  crimesCommitted?: string[];
  inPrison?: boolean;
  prisonTimeRemaining?: number;
  pdRank?: PdRankId;
  pdXp?: number;
  gangName?: string | null;
  businessesOwned?: string[];
  corpName?: string | null;
  passiveIncomePerMin?: number;
}

export interface RpCallbacks {
  onRadioLine?: (line: RpRadioLine) => void;
  onLootGrab?: () => void;
  onExtractSuccess?: () => void;
  onAlarmTrigger?: () => void;
  onWaveStart?: (wave: number) => void;
  onResupply?: () => void;
  onTeleportPlayer?: (pos: THREE.Vector3, yaw?: number) => void;
  onPrisonStateChange?: (inPrison: boolean, sentenceSec: number) => void;
  onPdRankChange?: (rank: PdRankId) => void;
}
