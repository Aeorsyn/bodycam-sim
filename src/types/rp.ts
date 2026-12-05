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
}

export interface RpCallbacks {
  onRadioLine?: (line: RpRadioLine) => void;
  onLootGrab?: () => void;
  onExtractSuccess?: () => void;
  onAlarmTrigger?: () => void;
  onWaveStart?: (wave: number) => void;
  onResupply?: () => void;
}
