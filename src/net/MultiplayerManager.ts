import Peer, { type DataConnection, type PeerOptions } from 'peerjs';
import type { HitZone } from '../types/bodycam';
import {
  DEFAULT_LOBBY_CONFIG,
  type MultiplayerCallbacks,
  type NetBotState,
  type NetFireEvent,
  type NetHitEvent,
  type NetLobbyConfig,
  type NetPlayerState,
  type NetRole,
  type NetStatusSnapshot,
  type PeerServerOptions,
} from '../types/multiplayer';

const ROOM_PREFIX = 'DREAD-';
const PEER_ID_PREFIX = 'dreadcam-room-';
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;
const STATE_THROTTLE_MS = 40; // ~25 Hz
const BOT_THROTTLE_MS = 66;   // ~15 Hz
const CONNECT_TIMEOUT_MS = 12000;

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

type WirePacket =
  | { t: 'hello'; callsign: string }
  | { t: 'welcome'; hostId: string; lobbyConfig: NetLobbyConfig; players: NetPlayerState[] }
  | { t: 'lobby'; config: NetLobbyConfig }
  | { t: 'state'; player: NetPlayerState }
  | { t: 'fire'; event: NetFireEvent }
  | { t: 'player_hit'; event: NetHitEvent }
  | { t: 'bot_hit'; botId: string; attackerId: string; damage: number; hitZone: HitZone }
  | { t: 'bots'; bots: NetBotState[] }
  | { t: 'leave'; peerId: string }
  | { t: 'killfeed'; message: string };

function isWirePacket(data: unknown): data is WirePacket {
  return typeof data === 'object' && data !== null && typeof (data as { t?: unknown }).t === 'string';
}

export function generateRoomCode(): string {
  let suffix = '';
  for (let i = 0; i < CODE_LENGTH; i++) {
    suffix += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return `${ROOM_PREFIX}${suffix}`;
}

export function normalizeRoomCode(raw: string): { roomCode: string; peerId: string } {
  const cleaned = raw.trim().toUpperCase();
  let suffix = cleaned;
  if (suffix.startsWith('DREADCAM-ROOM-')) {
    suffix = suffix.slice('DREADCAM-ROOM-'.length);
  } else if (suffix.startsWith(ROOM_PREFIX)) {
    suffix = suffix.slice(ROOM_PREFIX.length);
  }
  suffix = suffix.replace(/[^A-Z0-9]/g, '');
  if (!suffix) {
    throw new Error('Invalid room code');
  }
  return {
    roomCode: `${ROOM_PREFIX}${suffix}`,
    peerId: `${PEER_ID_PREFIX}${suffix.toLowerCase()}`,
  };
}

export class MultiplayerManager {
  // Public event callbacks
  public onStatusChange?: (status: NetStatusSnapshot) => void;
  public onLobbyConfig?: (config: NetLobbyConfig) => void;
  public onRemotePlayerUpdate?: (player: NetPlayerState) => void;
  public onRemotePlayerLeave?: (peerId: string) => void;
  public onRemoteFire?: (event: NetFireEvent) => void;
  public onLocalDamaged?: (event: NetHitEvent) => void;
  public onBotStates?: (bots: NetBotState[]) => void;
  public onRemoteBotHit?: (botId: string, damage: number, hitZone: HitZone, attackerId: string) => void;
  public onKillfeed?: (message: string) => void;

  private serverOptions: PeerServerOptions;
  private peer: Peer | null = null;
  private role: NetRole = 'solo';
  private connected = false;
  private roomCode = '';
  private localPeerId = '';
  private localCallsign = 'OP-01';
  private statusText = 'SOLO / OFFLINE';
  private lobbyConfig: NetLobbyConfig = { ...DEFAULT_LOBBY_CONFIG };

  // Host holds connections to all clients; client holds single connection to host
  private readonly connections = new Map<string, DataConnection>();
  private hostConnection: DataConnection | null = null;

  // Latest known states
  private readonly remotePlayers = new Map<string, NetPlayerState>();
  private lastLocalState: NetPlayerState | null = null;
  private lastStateSentAt = 0;
  private lastBotsSentAt = 0;

  constructor(callbacks?: MultiplayerCallbacks, serverOptions?: PeerServerOptions) {
    this.serverOptions = serverOptions ? { ...serverOptions } : {};
    if (callbacks) {
      this.onStatusChange = callbacks.onStatusChange;
      this.onLobbyConfig = callbacks.onLobbyConfig;
      this.onRemotePlayerUpdate = callbacks.onRemotePlayerUpdate;
      this.onRemotePlayerLeave = callbacks.onRemotePlayerLeave;
      this.onRemoteFire = callbacks.onRemoteFire;
      this.onLocalDamaged = callbacks.onLocalDamaged;
      this.onBotStates = callbacks.onBotStates;
      this.onRemoteBotHit = callbacks.onRemoteBotHit;
      this.onKillfeed = callbacks.onKillfeed;
    }
  }

  public setServerOptions(options: PeerServerOptions): void {
    this.serverOptions = { ...options };
  }

  public async hostRoom(callsign: string, config: NetLobbyConfig): Promise<string> {
    this.leaveRoom();

    this.localCallsign = callsign.trim() || 'HOST-01';
    this.lobbyConfig = { ...config };
    this.role = 'host';
    this.connected = false;
    this.statusText = 'CREATING ROOM...';
    this.emitStatus();

    const maxAttempts = 3;
    let lastError: Error = new Error('Failed to create room');

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const code = generateRoomCode();
      const { roomCode, peerId } = normalizeRoomCode(code);
      try {
        await this.openPeer(peerId);
        this.roomCode = roomCode;
        this.localPeerId = peerId;
        this.connected = true;
        this.statusText = `HOSTING ${roomCode}`;
        this.attachHostListeners();
        this.emitStatus();
        return roomCode;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        this.destroyPeerOnly();
        if (!lastError.message.includes('unavailable-id')) {
          break;
        }
      }
    }

    this.resetToSolo(`HOST FAILED: ${lastError.message}`);
    throw lastError;
  }

  public async joinRoom(roomCodeInput: string, callsign: string): Promise<void> {
    this.leaveRoom();

    const { roomCode, peerId: hostPeerId } = normalizeRoomCode(roomCodeInput);
    this.localCallsign = callsign.trim() || 'OP-02';
    this.role = 'client';
    this.roomCode = roomCode;
    this.connected = false;
    this.statusText = `JOINING ${roomCode}...`;
    this.emitStatus();

    try {
      const myPeerId = await this.openPeer();
      this.localPeerId = myPeerId;

      const peer = this.peer;
      if (!peer) {
        throw new Error('Peer closed before connecting');
      }

      const conn = peer.connect(hostPeerId, {
        reliable: true,
        serialization: 'json',
        metadata: { callsign: this.localCallsign },
      });

      await new Promise<void>((resolve, reject) => {
        let settled = false;
        const timer = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error(`Timed out connecting to ${roomCode}`));
          }
        }, CONNECT_TIMEOUT_MS);

        const cleanup = () => {
          window.clearTimeout(timer);
        };

        conn.on('open', () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        });

        conn.on('error', (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err instanceof Error ? err : new Error(String(err)));
        });

        peer.once('error', (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          const type = (err as { type?: string })?.type;
          if (type === 'peer-unavailable') {
            reject(new Error(`Room ${roomCode} not found`));
          } else {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
      });

      this.hostConnection = conn;
      this.connections.set(hostPeerId, conn);
      this.connected = true;
      this.statusText = `CONNECTED ${roomCode}`;
      this.attachClientConnectionListeners(conn, hostPeerId);
      this.sendPacket(conn, { t: 'hello', callsign: this.localCallsign });
      this.emitStatus();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.resetToSolo(`JOIN FAILED: ${message}`);
      throw err instanceof Error ? err : new Error(message);
    }
  }

  public leaveRoom(): void {
    const previousPeers = Array.from(this.remotePlayers.keys());

    if (this.connected && this.localPeerId) {
      const leavePkt: WirePacket = { t: 'leave', peerId: this.localPeerId };
      if (this.role === 'host') {
        this.broadcastToClients(leavePkt);
      } else if (this.hostConnection && this.hostConnection.open) {
        this.sendPacket(this.hostConnection, leavePkt);
      }
    }

    for (const conn of this.connections.values()) {
      try {
        conn.close();
      } catch {
        // ignore close errors
      }
    }
    this.connections.clear();
    this.hostConnection = null;
    this.remotePlayers.clear();
    this.lastLocalState = null;

    this.destroyPeerOnly();

    for (const peerId of previousPeers) {
      this.onRemotePlayerLeave?.(peerId);
    }

    this.role = 'solo';
    this.connected = false;
    this.roomCode = '';
    this.localPeerId = '';
    this.statusText = 'SOLO / OFFLINE';
    this.emitStatus();
  }

  public updateLobbyConfig(partial: Partial<NetLobbyConfig>): void {
    this.lobbyConfig = { ...this.lobbyConfig, ...partial };
    if (this.role === 'host' && this.connected) {
      this.broadcastToClients({ t: 'lobby', config: { ...this.lobbyConfig } });
    }
    this.onLobbyConfig?.({ ...this.lobbyConfig });
    this.emitStatus();
  }

  public sendLocalPlayerState(state: Omit<NetPlayerState, 'id'>): void {
    if (!this.connected || this.role === 'solo' || !this.localPeerId) return;

    const fullState: NetPlayerState = {
      ...state,
      id: this.localPeerId,
      callsign: state.callsign || this.localCallsign,
    };

    const aliveChanged = this.lastLocalState !== null && this.lastLocalState.alive !== fullState.alive;
    this.lastLocalState = fullState;

    const now = performance.now();
    if (!aliveChanged && now - this.lastStateSentAt < STATE_THROTTLE_MS) {
      return;
    }
    this.lastStateSentAt = now;

    const pkt: WirePacket = { t: 'state', player: fullState };
    if (this.role === 'host') {
      this.broadcastToClients(pkt);
    } else if (this.hostConnection && this.hostConnection.open) {
      this.sendPacket(this.hostConnection, pkt);
    }
  }

  public sendFireEvent(ev: Omit<NetFireEvent, 'shooterId'>): void {
    if (!this.connected || this.role === 'solo' || !this.localPeerId) return;

    const event: NetFireEvent = {
      ...ev,
      shooterId: this.localPeerId,
    };
    const pkt: WirePacket = { t: 'fire', event };

    if (this.role === 'host') {
      this.broadcastToClients(pkt);
    } else if (this.hostConnection && this.hostConnection.open) {
      this.sendPacket(this.hostConnection, pkt);
    }
  }

  public sendPlayerHit(targetPeerId: string, damage: number, hitZone: HitZone): void {
    if (!this.connected || this.role === 'solo' || !this.localPeerId) return;

    const event: NetHitEvent = {
      targetId: targetPeerId,
      attackerId: this.localPeerId,
      damage,
      hitZone,
    };
    const pkt: WirePacket = { t: 'player_hit', event };

    if (this.role === 'host') {
      if (targetPeerId === this.localPeerId) {
        this.onLocalDamaged?.(event);
      } else {
        const targetConn = this.connections.get(targetPeerId);
        if (targetConn && targetConn.open) {
          this.sendPacket(targetConn, pkt);
        }
      }
    } else if (this.hostConnection && this.hostConnection.open) {
      this.sendPacket(this.hostConnection, pkt);
    }
  }

  public sendBotHit(botId: string, damage: number, hitZone: HitZone): void {
    if (!this.connected || this.role === 'solo' || !this.localPeerId) return;

    if (this.role === 'host') {
      this.onRemoteBotHit?.(botId, damage, hitZone, this.localPeerId);
      return;
    }

    if (this.hostConnection && this.hostConnection.open) {
      this.sendPacket(this.hostConnection, {
        t: 'bot_hit',
        botId,
        attackerId: this.localPeerId,
        damage,
        hitZone,
      });
    }
  }

  public broadcastBotStates(bots: NetBotState[]): void {
    if (this.role !== 'host' || !this.connected) return;
    if (this.connections.size === 0) return;

    const now = performance.now();
    if (now - this.lastBotsSentAt < BOT_THROTTLE_MS) {
      return;
    }
    this.lastBotsSentAt = now;

    this.broadcastToClients({ t: 'bots', bots });
  }

  public sendKillfeed(message: string): void {
    if (!this.connected || this.role === 'solo') return;
    const pkt: WirePacket = { t: 'killfeed', message };
    if (this.role === 'host') {
      this.broadcastToClients(pkt);
    } else if (this.hostConnection && this.hostConnection.open) {
      this.sendPacket(this.hostConnection, pkt);
    }
  }

  public getStatus(): NetStatusSnapshot {
    const peerCount = this.connected ? 1 + this.remotePlayers.size : 1;
    return {
      role: this.role,
      connected: this.connected,
      roomCode: this.roomCode,
      peerId: this.localPeerId,
      peerCount,
      statusText: this.statusText,
      lobbyConfig: { ...this.lobbyConfig },
    };
  }

  public getRemotePlayers(): NetPlayerState[] {
    return Array.from(this.remotePlayers.values());
  }

  public dispose(): void {
    this.leaveRoom();
  }

  // ---------------------------------------------------------------------------
  // Internal PeerJS connection helpers
  // ---------------------------------------------------------------------------

  private buildPeerOptions(): PeerOptions {
    const opts: PeerOptions = {
      debug: this.serverOptions.debug ?? 0,
      config: {
        iceServers: this.serverOptions.iceServers ?? DEFAULT_ICE_SERVERS,
      },
    };
    if (this.serverOptions.host) opts.host = this.serverOptions.host;
    if (this.serverOptions.port !== undefined) opts.port = this.serverOptions.port;
    if (this.serverOptions.path) opts.path = this.serverOptions.path;
    if (this.serverOptions.secure !== undefined) opts.secure = this.serverOptions.secure;
    if (this.serverOptions.key) opts.key = this.serverOptions.key;
    return opts;
  }

  private openPeer(desiredId?: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const opts = this.buildPeerOptions();
      const peer = desiredId ? new Peer(desiredId, opts) : new Peer(opts);
      this.peer = peer;

      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Signaling server timeout'));
        }
      }, CONNECT_TIMEOUT_MS);

      peer.on('open', (id: string) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(id);
      });

      peer.on('error', (err) => {
        const type = (err as { type?: string })?.type;
        const msg = type ? `${type}: ${err.message}` : err.message || String(err);
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(new Error(msg));
          return;
        }
        // Runtime signaling error after open
        if (type === 'disconnected' || type === 'network' || type === 'server-error') {
          this.statusText = `NET WARN (${type.toUpperCase()})`;
          this.emitStatus();
        }
      });

      peer.on('disconnected', () => {
        if (this.peer === peer && !peer.destroyed) {
          try {
            peer.reconnect();
          } catch {
            // ignore reconnect error
          }
        }
      });
    });
  }

  private attachHostListeners(): void {
    const peer = this.peer;
    if (!peer) return;

    peer.on('connection', (conn: DataConnection) => {
      const clientId = conn.peer;

      conn.on('open', () => {
        this.connections.set(clientId, conn);

        const existingPlayers: NetPlayerState[] = [];
        if (this.lastLocalState) {
          existingPlayers.push(this.lastLocalState);
        }
        for (const p of this.remotePlayers.values()) {
          if (p.id !== clientId) {
            existingPlayers.push(p);
          }
        }

        this.sendPacket(conn, {
          t: 'welcome',
          hostId: this.localPeerId,
          lobbyConfig: { ...this.lobbyConfig },
          players: existingPlayers,
        });

        this.updateConnectedStatusText();
        this.emitStatus();
      });

      conn.on('data', (data: unknown) => {
        if (!isWirePacket(data)) return;
        this.handleHostPacket(clientId, data);
      });

      conn.on('close', () => {
        this.handleClientDisconnect(clientId);
      });

      conn.on('error', () => {
        this.handleClientDisconnect(clientId);
      });
    });
  }

  private attachClientConnectionListeners(conn: DataConnection, hostPeerId: string): void {
    conn.on('data', (data: unknown) => {
      if (!isWirePacket(data)) return;
      this.handleClientPacket(data);
    });

    const onHostLost = () => {
      if (this.hostConnection !== conn) return;
      const previousPeers = Array.from(this.remotePlayers.keys());
      this.connections.delete(hostPeerId);
      this.hostConnection = null;
      this.remotePlayers.clear();
      for (const id of previousPeers) {
        this.onRemotePlayerLeave?.(id);
      }
      this.resetToSolo('HOST DISCONNECTED');
      this.onKillfeed?.('CONNECTION TO HOST LOST');
    };

    conn.on('close', onHostLost);
    conn.on('error', onHostLost);
  }

  private handleHostPacket(fromPeerId: string, pkt: WirePacket): void {
    switch (pkt.t) {
      case 'hello': {
        const callsign = pkt.callsign?.trim() || 'OP';
        const existing = this.remotePlayers.get(fromPeerId);
        if (existing) {
          existing.callsign = callsign;
        }
        const msg = `${callsign} JOINED SQUAD`;
        this.onKillfeed?.(msg);
        this.broadcastToClients({ t: 'killfeed', message: msg });
        this.updateConnectedStatusText();
        this.emitStatus();
        break;
      }

      case 'state': {
        const sanitized: NetPlayerState = { ...pkt.player, id: fromPeerId };
        const isNew = !this.remotePlayers.has(fromPeerId);
        this.remotePlayers.set(fromPeerId, sanitized);
        this.onRemotePlayerUpdate?.(sanitized);
        this.broadcastToClients({ t: 'state', player: sanitized }, fromPeerId);
        if (isNew) {
          this.updateConnectedStatusText();
          this.emitStatus();
        }
        break;
      }

      case 'fire': {
        const ev: NetFireEvent = { ...pkt.event, shooterId: fromPeerId };
        this.onRemoteFire?.(ev);
        this.broadcastToClients({ t: 'fire', event: ev }, fromPeerId);
        break;
      }

      case 'player_hit': {
        const ev: NetHitEvent = { ...pkt.event, attackerId: fromPeerId };
        if (ev.targetId === this.localPeerId) {
          this.onLocalDamaged?.(ev);
        } else {
          const targetConn = this.connections.get(ev.targetId);
          if (targetConn && targetConn.open) {
            this.sendPacket(targetConn, { t: 'player_hit', event: ev });
          }
        }
        break;
      }

      case 'bot_hit': {
        this.onRemoteBotHit?.(pkt.botId, pkt.damage, pkt.hitZone, fromPeerId);
        break;
      }

      case 'leave': {
        this.handleClientDisconnect(fromPeerId);
        break;
      }

      case 'killfeed': {
        this.onKillfeed?.(pkt.message);
        this.broadcastToClients(pkt, fromPeerId);
        break;
      }

      default:
        break;
    }
  }

  private handleClientPacket(pkt: WirePacket): void {
    switch (pkt.t) {
      case 'welcome': {
        this.lobbyConfig = { ...pkt.lobbyConfig };
        this.onLobbyConfig?.({ ...this.lobbyConfig });
        for (const p of pkt.players) {
          if (p.id && p.id !== this.localPeerId) {
            this.remotePlayers.set(p.id, p);
            this.onRemotePlayerUpdate?.(p);
          }
        }
        this.updateConnectedStatusText();
        this.emitStatus();
        break;
      }

      case 'lobby': {
        this.lobbyConfig = { ...pkt.config };
        this.onLobbyConfig?.({ ...this.lobbyConfig });
        this.emitStatus();
        break;
      }

      case 'state': {
        if (!pkt.player.id || pkt.player.id === this.localPeerId) return;
        const isNew = !this.remotePlayers.has(pkt.player.id);
        this.remotePlayers.set(pkt.player.id, pkt.player);
        this.onRemotePlayerUpdate?.(pkt.player);
        if (isNew) {
          this.updateConnectedStatusText();
          this.emitStatus();
        }
        break;
      }

      case 'fire': {
        if (pkt.event.shooterId === this.localPeerId) return;
        this.onRemoteFire?.(pkt.event);
        break;
      }

      case 'player_hit': {
        if (pkt.event.targetId === this.localPeerId) {
          this.onLocalDamaged?.(pkt.event);
        }
        break;
      }

      case 'bots': {
        this.onBotStates?.(pkt.bots);
        break;
      }

      case 'leave': {
        if (this.remotePlayers.delete(pkt.peerId)) {
          this.onRemotePlayerLeave?.(pkt.peerId);
          this.updateConnectedStatusText();
          this.emitStatus();
        }
        break;
      }

      case 'killfeed': {
        this.onKillfeed?.(pkt.message);
        break;
      }

      default:
        break;
    }
  }

  private handleClientDisconnect(clientId: string): void {
    const conn = this.connections.get(clientId);
    if (conn) {
      this.connections.delete(clientId);
      try {
        if (conn.open) conn.close();
      } catch {
        // ignore
      }
    }

    const removed = this.remotePlayers.get(clientId);
    if (removed) {
      this.remotePlayers.delete(clientId);
      this.onRemotePlayerLeave?.(clientId);
      this.broadcastToClients({ t: 'leave', peerId: clientId });
      const msg = `${removed.callsign || 'OPERATOR'} DISCONNECTED`;
      this.onKillfeed?.(msg);
      this.broadcastToClients({ t: 'killfeed', message: msg });
    }

    this.updateConnectedStatusText();
    this.emitStatus();
  }

  private broadcastToClients(pkt: WirePacket, excludePeerId?: string): void {
    for (const [peerId, conn] of this.connections.entries()) {
      if (peerId === excludePeerId) continue;
      if (conn.open) {
        this.sendPacket(conn, pkt);
      }
    }
  }

  private sendPacket(conn: DataConnection, pkt: WirePacket): void {
    try {
      conn.send(pkt);
    } catch {
      // Connection may have just dropped; close handler will clean up
    }
  }

  private updateConnectedStatusText(): void {
    if (!this.connected) return;
    const total = 1 + this.remotePlayers.size;
    if (this.role === 'host') {
      this.statusText = `HOST ${this.roomCode} (${total}P)`;
    } else if (this.role === 'client') {
      this.statusText = `SQUAD ${this.roomCode} (${total}P)`;
    }
  }

  private destroyPeerOnly(): void {
    if (this.peer) {
      try {
        this.peer.removeAllListeners();
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  private resetToSolo(statusText: string): void {
    this.destroyPeerOnly();
    this.connections.clear();
    this.hostConnection = null;
    this.role = 'solo';
    this.connected = false;
    this.roomCode = '';
    this.localPeerId = '';
    this.statusText = statusText;
    this.emitStatus();
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }
}
