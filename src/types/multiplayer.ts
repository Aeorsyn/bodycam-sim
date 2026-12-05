import type { BodycamSettings, HitZone, MapId, OpticType } from './bodycam';

export type NetRole = 'solo' | 'host' | 'client';

export interface NetLobbyConfig {
  mapId: MapId;
  lightingPreset: BodycamSettings['lightingPreset'];
  maxBots: number;
  friendlyFire: boolean;
}

export interface NetPlayerState {
  id: string;
  callsign: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  crouch: number;
  lean: number;
  weapon: 'pistol' | 'carbine';
  optic: OpticType;
  aiming: boolean;
  focusAds: boolean;
  flashlight: boolean;
  laser: boolean;
  hp: number;
  alive: boolean;
  kills: number;
}

export interface NetBotState {
  id: string;
  archetype: 'rifleman' | 'breacher' | 'marksman';
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  alerted: boolean;
  firing: boolean;
}

export interface NetFireEvent {
  shooterId: string;
  weapon: 'pistol' | 'carbine';
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
}

export interface NetHitEvent {
  targetId: string;
  attackerId: string;
  damage: number;
  hitZone: HitZone;
}

export interface NetStatusSnapshot {
  role: NetRole;
  connected: boolean;
  roomCode: string;
  peerId: string;
  peerCount: number; // total players including local
  statusText: string;
  lobbyConfig: NetLobbyConfig;
}

export interface PeerServerOptions {
  host?: string;
  port?: number;
  path?: string;
  secure?: boolean;
  key?: string;
  iceServers?: RTCIceServer[];
  debug?: number;
}

export interface MultiplayerCallbacks {
  onStatusChange?: (status: NetStatusSnapshot) => void;
  onLobbyConfig?: (config: NetLobbyConfig) => void;
  onRemotePlayerUpdate?: (player: NetPlayerState) => void;
  onRemotePlayerLeave?: (peerId: string) => void;
  onRemoteFire?: (event: NetFireEvent) => void;
  onLocalDamaged?: (event: NetHitEvent) => void;
  onBotStates?: (bots: NetBotState[]) => void;
  onRemoteBotHit?: (botId: string, damage: number, hitZone: HitZone, attackerId: string) => void;
  onKillfeed?: (message: string) => void;
}

export const DEFAULT_LOBBY_CONFIG: NetLobbyConfig = {
  mapId: 'warehouse',
  lightingPreset: 'overcast_cqb',
  maxBots: 8,
  friendlyFire: false,
};
