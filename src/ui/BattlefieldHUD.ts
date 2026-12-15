import {
  BATTLEFIELD_MODE_LABELS,
  BATTLEFIELD_SCALE_CONFIGS,
  SOLDIER_CLASS_SPECS,
  type BattlefieldGameMode,
  type BattlefieldHUDState,
  type BattlefieldScale,
  type CaptureSector,
  type SoldierClass,
  type TacticalMovementState,
} from '../types/battlefield';
import {
  MAP_LABELS,
  MAP_ORDER,
  OPTIC_LABELS,
  type MapId,
  type WeaponState,
} from '../types/bodycam';

const STYLE_ID = 'bf6-hud-styles';

export interface BattlefieldDeploySelection {
  mapId: MapId;
  scale: BattlefieldScale;
  gameMode: BattlefieldGameMode;
  soldierClass: SoldierClass;
  spawnSectorId: string | null;
}

export interface BattlefieldHUDCallbacks {
  onSelectMap?: (mapId: MapId) => void;
  onSelectScale?: (scale: BattlefieldScale) => void;
  onSelectMode?: (mode: BattlefieldGameMode) => void;
  onSelectClass?: (soldierClass: SoldierClass) => void;
  onDeploy?: (selection: BattlefieldDeploySelection) => void;
  onRematch?: () => void;
  onCloseDeploy?: () => void;
}

export interface DeployScreenOptions {
  mapId?: MapId;
  scale?: BattlefieldScale;
  gameMode?: BattlefieldGameMode;
  soldierClass?: SoldierClass;
  sectors?: CaptureSector[];
  reason?: 'launch' | 'death' | 'redeploy';
}

export interface TacticalCallout {
  callsign: string;
  role?: string;
  text: string;
  friendly?: boolean;
  priority?: 'normal' | 'urgent';
}

export interface SquadTacticalOrder {
  role: string;
  order: string;
  suppressed?: boolean;
}

const SCALE_ORDER: readonly BattlefieldScale[] = ['small', 'medium', 'large'];
const MODE_ORDER: readonly BattlefieldGameMode[] = ['conquest', 'domination', 'breakthrough'];
const CLASS_ORDER: readonly SoldierClass[] = ['assault', 'engineer', 'support', 'recon'];

const DEPLOY_MAP_SHORT: Record<MapId, { name: string; tag: string }> = {
  nyc: { name: 'DOWNTOWN NYC', tag: 'BF6 DESTRUCTION' },
  city: { name: 'DREADPORT CITY', tag: 'OPEN-WORLD RP' },
  hotel: { name: 'DREADVIEW HOTEL', tag: 'MULTI-FLOOR CQB' },
  warehouse: { name: 'WAREHOUSE CQB', tag: 'KILLHOUSE' },
  forest: { name: 'BLACKWOOD FOREST', tag: 'WOODLAND OPS' },
};

const BF6_HUD_CSS = /* css */ `
.bf6-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 45;
  font-family: 'Rajdhani', 'JetBrains Mono', 'Segoe UI', system-ui, -apple-system, sans-serif;
  color: #edf6fc;
  user-select: none;
  -webkit-user-select: none;
  transition: opacity 0.2s ease;
}
.bf6-root.bf6-hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
.bf6-combat-hud {
  position: absolute;
  inset: 0;
  pointer-events: none;
  transition: opacity 0.16s ease;
}
.bf6-combat-hud.bf6-hud-hidden {
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
}
.bf6-root.bf6-minimal .bf6-squad-list,
.bf6-root.bf6-minimal .bf6-comms-feed,
.bf6-root.bf6-minimal .bf6-hints-box,
.bf6-root.bf6-minimal .bf6-compass,
.bf6-root.bf6-minimal .bf6-minimap-frame {
  display: none !important;
}

/* ==================== TOP TICKET & SECTOR BAR ==================== */
.bf6-top-wrap {
  position: absolute;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: min(640px, calc(100vw - 360px));
}

.bf6-ticket-bar {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 7px 14px;
  background: linear-gradient(180deg, rgba(8, 16, 26, 0.82) 0%, rgba(5, 10, 17, 0.72) 100%);
  border: 1px solid rgba(56, 189, 248, 0.28);
  border-top: 2px solid rgba(56, 189, 248, 0.82);
  backdrop-filter: blur(8px);
  clip-path: polygon(10px 0, calc(100% - 10px) 0, 100% 100%, 0 100%);
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
}

.bf6-team-side {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.bf6-team-side.bf6-enemy {
  align-items: flex-end;
}

.bf6-team-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.14em;
}
.bf6-team-us { color: #38bdf8; }
.bf6-team-opfor { color: #f87171; }

.bf6-ticket-num {
  font-size: 20px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: #f8fcff;
  text-shadow: 0 0 12px rgba(56, 189, 248, 0.4);
}
.bf6-enemy .bf6-ticket-num {
  text-shadow: 0 0 12px rgba(248, 113, 113, 0.4);
}

.bf6-ticket-track {
  width: 100%;
  height: 5px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
  position: relative;
}
.bf6-ticket-fill {
  height: 100%;
  width: 100%;
  transition: width 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}
.bf6-ticket-fill.bf6-us {
  background: linear-gradient(90deg, #0284c7 0%, #38bdf8 100%);
  box-shadow: 0 0 10px rgba(56, 189, 248, 0.7);
}
.bf6-ticket-fill.bf6-opfor {
  margin-left: auto;
  background: linear-gradient(270deg, #dc2626 0%, #f87171 100%);
  box-shadow: 0 0 10px rgba(248, 113, 113, 0.7);
}

.bf6-match-center {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 96px;
}
.bf6-match-timer {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.12em;
  font-variant-numeric: tabular-nums;
  color: #f1f8fd;
}
.bf6-match-meta {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.16em;
  color: rgba(186, 218, 240, 0.72);
  text-transform: uppercase;
}

/* Sector Badges A-E */
.bf6-sectors-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}
.bf6-sector-badge {
  position: relative;
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.04em;
  background: rgba(10, 17, 26, 0.8);
  border: 1.5px solid rgba(148, 163, 184, 0.55);
  color: #e2e8f0;
  clip-path: polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%);
  transition: transform 0.16s ease, border-color 0.2s ease, background 0.2s ease;
}
.bf6-sector-badge.bf6-friendly {
  background: rgba(14, 116, 180, 0.75);
  border-color: #38bdf8;
  color: #ffffff;
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.45);
}
.bf6-sector-badge.bf6-enemy {
  background: rgba(185, 28, 28, 0.75);
  border-color: #f87171;
  color: #ffffff;
  box-shadow: 0 0 12px rgba(248, 113, 113, 0.45);
}
.bf6-sector-badge.bf6-contested {
  animation: bf6-pulse 0.85s ease-in-out infinite;
  border-color: #f59e0b;
}
.bf6-sector-badge.bf6-active {
  transform: scale(1.16);
  box-shadow: 0 0 16px rgba(245, 158, 11, 0.75);
}

@keyframes bf6-pulse {
  0%, 100% { filter: brightness(1); transform: scale(1); }
  50% { filter: brightness(1.45); transform: scale(1.08); }
}

/* Compass Strip */
.bf6-compass {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 2px 12px;
  background: rgba(6, 12, 20, 0.55);
  border: 1px solid rgba(56, 189, 248, 0.16);
  border-radius: 2px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: rgba(214, 232, 245, 0.85);
}
.bf6-compass-deg {
  color: #38bdf8;
  min-width: 34px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.bf6-compass-dir {
  color: #f59e0b;
  min-width: 22px;
  text-align: center;
}

/* Destruction Warning Banner */
.bf6-warn-banner {
  margin-top: 6px;
  padding: 6px 18px;
  background: linear-gradient(90deg, rgba(180, 40, 20, 0.18) 0%, rgba(220, 38, 38, 0.78) 50%, rgba(180, 40, 20, 0.18) 100%);
  border-top: 1px solid #f59e0b;
  border-bottom: 1px solid #f59e0b;
  color: #fff7ed;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.9);
  display: none;
  animation: bf6-warn-flash 0.7s ease-in-out infinite;
}
.bf6-warn-banner.bf6-show {
  display: block;
}
@keyframes bf6-warn-flash {
  0%, 100% { opacity: 0.85; }
  50% { opacity: 1; }
}

/* ==================== BOTTOM-LEFT MINIMAP, SQUAD & TACTICAL COMMS ==================== */
.bf6-bl-wrap {
  position: absolute;
  left: 20px;
  bottom: 20px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}

.bf6-comms-feed {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 276px;
  max-width: calc(100vw - 40px);
  pointer-events: none;
}
.bf6-comms-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 4px 9px;
  background: linear-gradient(90deg, rgba(6, 14, 24, 0.84) 0%, rgba(6, 14, 24, 0.56) 100%);
  border-left: 2.5px solid #38bdf8;
  border-top: 1px solid rgba(56, 189, 248, 0.14);
  backdrop-filter: blur(5px);
  font-family: 'JetBrains Mono', 'Rajdhani', monospace;
  font-size: 10px;
  line-height: 1.3;
  letter-spacing: 0.05em;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
  animation: bf6-comms-in 0.18s cubic-bezier(0.22, 1, 0.36, 1);
  transition: opacity 0.55s ease, transform 0.55s ease;
}
.bf6-comms-line.bf6-comms-urgent {
  border-left-color: #f59e0b;
  border-top-color: rgba(245, 158, 11, 0.28);
  background: linear-gradient(90deg, rgba(28, 17, 6, 0.86) 0%, rgba(12, 14, 20, 0.62) 100%);
}
.bf6-comms-line.bf6-comms-enemy {
  border-left-color: #f87171;
  border-top-color: rgba(248, 113, 113, 0.22);
}
.bf6-comms-line.bf6-comms-fade {
  opacity: 0;
  transform: translateY(-4px);
}
.bf6-comms-tag {
  flex-shrink: 0;
  font-weight: 800;
  color: #38bdf8;
  letter-spacing: 0.08em;
}
.bf6-comms-urgent .bf6-comms-tag {
  color: #fbbf24;
}
.bf6-comms-enemy .bf6-comms-tag {
  color: #f87171;
}
.bf6-comms-msg {
  color: #e6f2fa;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bf6-comms-urgent .bf6-comms-msg {
  color: #fef3c7;
}
@keyframes bf6-comms-in {
  from { opacity: 0; transform: translateX(-8px); }
  to { opacity: 1; transform: translateX(0); }
}

.bf6-squad-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 212px;
}
.bf6-squad-row {
  display: grid;
  grid-template-columns: 4px 1fr auto;
  align-items: center;
  gap: 7px;
  padding: 4px 8px;
  background: rgba(7, 14, 22, 0.72);
  border: 1px solid rgba(56, 189, 248, 0.18);
  backdrop-filter: blur(4px);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  transition: border-color 0.18s ease, background 0.18s ease;
}
.bf6-squad-row.bf6-dead {
  opacity: 0.45;
}
.bf6-squad-row.bf6-suppressed {
  border-color: rgba(245, 158, 11, 0.65);
  background: rgba(28, 16, 8, 0.76);
}
.bf6-squad-accent {
  width: 4px;
  height: 16px;
  border-radius: 1px;
}
.bf6-squad-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.bf6-squad-name {
  font-weight: 700;
  color: #e6f4fc;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bf6-squad-tac {
  display: flex;
  align-items: center;
  gap: 4px;
  font-family: 'JetBrains Mono', 'Rajdhani', monospace;
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1;
}
.bf6-squad-role {
  color: rgba(148, 197, 228, 0.88);
  text-transform: uppercase;
}
.bf6-squad-order {
  padding: 1px 4px;
  border-radius: 1px;
  background: rgba(56, 189, 248, 0.16);
  border: 1px solid rgba(56, 189, 248, 0.42);
  color: #bae6fd;
  text-transform: uppercase;
}
.bf6-squad-order.bf6-order-amber {
  background: rgba(245, 158, 11, 0.18);
  border-color: rgba(245, 158, 11, 0.62);
  color: #fde68a;
}
.bf6-squad-order.bf6-order-red {
  background: rgba(239, 68, 68, 0.22);
  border-color: rgba(248, 113, 113, 0.72);
  color: #fecaca;
}
.bf6-squad-hp-track {
  width: 44px;
  height: 4px;
  background: rgba(255, 255, 255, 0.14);
}
.bf6-squad-hp-fill {
  height: 100%;
  background: #38bdf8;
  transition: width 0.2s ease;
}

.bf6-minimap-frame {
  position: relative;
  width: 196px;
  height: 196px;
  background: rgba(6, 12, 20, 0.82);
  border: 1.5px solid rgba(56, 189, 248, 0.42);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.55), inset 0 0 24px rgba(56, 189, 248, 0.08);
  backdrop-filter: blur(6px);
  overflow: hidden;
}
.bf6-minimap-canvas {
  display: block;
  width: 196px;
  height: 196px;
}
.bf6-minimap-footer {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  justify-content: space-between;
  padding: 3px 7px;
  background: linear-gradient(0deg, rgba(4, 9, 15, 0.92) 0%, rgba(4, 9, 15, 0) 100%);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: rgba(186, 224, 248, 0.88);
}

/* ==================== CENTER RETICLE, HITMARKER, CAPTURE & POPUPS ==================== */
.bf6-hitmarker {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 0;
  height: 0;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s ease-out;
}
.bf6-hitmarker.bf6-on {
  opacity: 1;
  transition: none;
}
.bf6-hitmarker i {
  position: absolute;
  left: -1px;
  top: 0;
  width: 2px;
  height: var(--bf6-hm-len, 8px);
  background: #ffffff;
  box-shadow: 0 0 4px rgba(0, 0, 0, 0.9);
  transform-origin: 50% 0;
}
.bf6-hitmarker i:nth-child(1) { transform: rotate(45deg) translateY(var(--bf6-hm-off, 6px)); }
.bf6-hitmarker i:nth-child(2) { transform: rotate(135deg) translateY(var(--bf6-hm-off, 6px)); }
.bf6-hitmarker i:nth-child(3) { transform: rotate(225deg) translateY(var(--bf6-hm-off, 6px)); }
.bf6-hitmarker i:nth-child(4) { transform: rotate(315deg) translateY(var(--bf6-hm-off, 6px)); }
.bf6-hitmarker.bf6-hm-headshot {
  --bf6-hm-len: 11px;
  --bf6-hm-off: 7px;
}
.bf6-hitmarker.bf6-hm-headshot i {
  background: #f59e0b;
  box-shadow: 0 0 6px rgba(245, 158, 11, 0.9);
}
.bf6-hitmarker.bf6-hm-kill {
  --bf6-hm-len: 12px;
  --bf6-hm-off: 7px;
}
.bf6-hitmarker.bf6-hm-kill i {
  background: #ef4444;
  box-shadow: 0 0 8px rgba(239, 68, 68, 0.95);
}
.bf6-hitmarker.bf6-hm-armor i {
  background: #38bdf8;
  box-shadow: 0 0 6px rgba(56, 189, 248, 0.9);
}

/* Damage Direction Arc */
.bf6-dmg-ring {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 0;
  height: 0;
  opacity: 0;
  transition: opacity 0.85s ease-out;
}
.bf6-dmg-ring.bf6-on {
  opacity: 1;
  transition: none;
}
.bf6-dmg-ring::after {
  content: '';
  position: absolute;
  left: -58px;
  top: -150px;
  width: 116px;
  height: 24px;
  border-radius: 50% / 100% 100% 0 0;
  background: radial-gradient(ellipse at 50% 100%, rgba(239, 68, 68, 0.92), rgba(239, 68, 68, 0) 72%);
}

/* Capture Progress Ring */
.bf6-cap-ring {
  position: absolute;
  left: 50%;
  top: 22%;
  transform: translateX(-50%);
  display: none;
  align-items: center;
  gap: 10px;
  padding: 7px 14px;
  background: rgba(7, 14, 24, 0.78);
  border: 1px solid rgba(56, 189, 248, 0.45);
  backdrop-filter: blur(6px);
}
.bf6-cap-ring.bf6-show {
  display: flex;
}
.bf6-cap-svg {
  width: 36px;
  height: 36px;
  transform: rotate(-90deg);
}
.bf6-cap-bg {
  fill: none;
  stroke: rgba(255, 255, 255, 0.14);
  stroke-width: 3.5;
}
.bf6-cap-fg {
  fill: none;
  stroke: #38bdf8;
  stroke-width: 3.5;
  stroke-linecap: round;
  transition: stroke-dashoffset 0.12s linear, stroke 0.2s ease;
}
.bf6-cap-letter {
  position: absolute;
  left: 14px;
  top: 7px;
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 800;
}
.bf6-cap-info {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.bf6-cap-title {
  font-size: 11.5px;
  font-weight: 800;
  letter-spacing: 0.14em;
  color: #f0f9ff;
}
.bf6-cap-sub {
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.1em;
  color: rgba(186, 220, 240, 0.8);
}

/* Center-Bottom Score Popup Feed */
.bf6-score-feed {
  position: absolute;
  left: 50%;
  bottom: 24%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  pointer-events: none;
}
.bf6-score-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 3px 12px;
  background: rgba(6, 13, 22, 0.72);
  border-left: 3px solid #38bdf8;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95);
  animation: bf6-score-in 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}
.bf6-score-item.bf6-accent-destruction {
  border-left-color: #f59e0b;
  color: #fde68a;
}
.bf6-score-item.bf6-accent-kill {
  border-left-color: #ef4444;
  color: #fecaca;
}
.bf6-score-item.bf6-accent-headshot {
  border-left-color: #f59e0b;
  color: #fef08a;
}
.bf6-score-item.bf6-accent-objective {
  border-left-color: #38bdf8;
  color: #bae6fd;
}
.bf6-score-pts {
  color: #ffffff;
  font-variant-numeric: tabular-nums;
}
@keyframes bf6-score-in {
  from { opacity: 0; transform: translateY(8px) scale(0.95); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

/* ==================== TOP-RIGHT KILLFEED & TACTICAL CALL-INS ==================== */
.bf6-tr-wrap {
  position: absolute;
  top: 20px;
  right: 22px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-width: 310px;
}

.bf6-killfeed {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
}
.bf6-kf-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  background: rgba(7, 12, 20, 0.72);
  border-right: 2px solid rgba(56, 189, 248, 0.55);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}
.bf6-kf-friendly { color: #38bdf8; }
.bf6-kf-enemy { color: #f87171; }
.bf6-kf-wpn {
  font-size: 9.5px;
  padding: 1px 5px;
  background: rgba(255, 255, 255, 0.1);
  color: #e2e8f0;
  border-radius: 2px;
}
.bf6-kf-hs {
  color: #f59e0b;
  font-size: 10px;
}

.bf6-hints-box {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 5px;
}
.bf6-hint-pill {
  padding: 3px 7px;
  background: rgba(6, 12, 20, 0.65);
  border: 1px solid rgba(255, 255, 255, 0.12);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: rgba(203, 224, 240, 0.85);
}
.bf6-hint-key {
  color: #38bdf8;
  margin-right: 3px;
}

/* ==================== BOTTOM-RIGHT COMBAT STATUS ==================== */
.bf6-br-wrap {
  position: absolute;
  right: 22px;
  bottom: 20px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}

.bf6-move-badges {
  display: flex;
  align-items: center;
  gap: 6px;
}
.bf6-move-pill {
  padding: 3px 9px;
  background: rgba(56, 189, 248, 0.18);
  border: 1px solid rgba(56, 189, 248, 0.65);
  color: #e0f2fe;
  font-size: 10px;
  font-weight: 800;
  letter-spacing: 0.14em;
  display: none;
}
.bf6-move-pill.bf6-show { display: inline-block; }
.bf6-move-pill.bf6-amber {
  background: rgba(245, 158, 11, 0.22);
  border-color: rgba(245, 158, 11, 0.8);
  color: #fef3c7;
}

.bf6-combat-card {
  width: 248px;
  padding: 10px 13px;
  background: linear-gradient(135deg, rgba(8, 15, 25, 0.82) 0%, rgba(5, 10, 17, 0.78) 100%);
  border: 1px solid rgba(56, 189, 248, 0.3);
  border-right: 3px solid #38bdf8;
  backdrop-filter: blur(8px);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
}

.bf6-combat-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}
.bf6-class-badge {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.15em;
  padding: 2px 7px;
  background: rgba(56, 189, 248, 0.18);
  border: 1px solid rgba(56, 189, 248, 0.55);
  color: #e0f2fe;
}
.bf6-kd-stat {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: rgba(196, 220, 238, 0.82);
  font-variant-numeric: tabular-nums;
}

.bf6-hp-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 4px;
}
.bf6-hp-label {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: rgba(186, 214, 234, 0.72);
}
.bf6-hp-val {
  font-size: 22px;
  font-weight: 800;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: #f8fcff;
}
.bf6-hp-val.bf6-low {
  color: #f87171;
  animation: bf6-pulse 0.75s ease-in-out infinite;
}
.bf6-hp-track {
  width: 100%;
  height: 6px;
  background: rgba(255, 255, 255, 0.12);
  margin-bottom: 9px;
  overflow: hidden;
}
.bf6-hp-fill {
  height: 100%;
  width: 100%;
  background: linear-gradient(90deg, #0ea5e9 0%, #38bdf8 100%);
  transition: width 0.16s ease, background 0.2s ease;
}
.bf6-hp-fill.bf6-low {
  background: linear-gradient(90deg, #b91c1c 0%, #ef4444 100%);
}

.bf6-weapon-strip {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 0 7px;
  margin-bottom: 6px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.bf6-wpn-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.bf6-wpn-name {
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: #f1f8fd;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.bf6-wpn-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: rgba(164, 206, 232, 0.85);
}
.bf6-wpn-chip {
  padding: 1px 5px;
  background: rgba(56, 189, 248, 0.14);
  border: 1px solid rgba(56, 189, 248, 0.38);
  color: #bae6fd;
}
.bf6-wpn-ammo {
  font-size: 19px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: #f8fcff;
  white-space: nowrap;
}
.bf6-wpn-ammo.bf6-low {
  color: #f87171;
}
.bf6-wpn-ammo.bf6-reloading {
  font-size: 11px;
  letter-spacing: 0.14em;
  color: #fbbf24;
}

.bf6-ordnance-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  padding-top: 7px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}
.bf6-ord-cell {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 4px 4px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.1);
}
.bf6-ord-cell.bf6-ord-active {
  border-color: rgba(245, 158, 11, 0.65);
  background: rgba(245, 158, 11, 0.12);
}
.bf6-ord-name {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: rgba(186, 214, 234, 0.72);
}
.bf6-ord-count {
  font-size: 14px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: #f8fcff;
}

/* ==================== DEPLOY / BATTLEFIELD SETUP OVERLAY ==================== */
.bf6-deploy-overlay {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  display: none;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at 50% 40%, rgba(10, 22, 36, 0.82) 0%, rgba(3, 7, 12, 0.94) 100%);
  backdrop-filter: blur(10px);
  z-index: 60;
}
.bf6-deploy-overlay.bf6-show {
  display: flex;
}

.bf6-deploy-panel {
  width: min(860px, calc(100vw - 28px));
  max-height: calc(100vh - 28px);
  overflow-y: auto;
  padding: 22px 26px;
  background: linear-gradient(160deg, rgba(10, 19, 31, 0.96) 0%, rgba(6, 11, 18, 0.96) 100%);
  border: 1px solid rgba(56, 189, 248, 0.38);
  border-top: 3px solid #38bdf8;
  box-shadow: 0 28px 80px rgba(0, 0, 0, 0.78);
}

.bf6-deploy-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.bf6-deploy-kicker {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.22em;
  color: #38bdf8;
  margin-bottom: 3px;
}
.bf6-deploy-title {
  font-size: 23px;
  font-weight: 800;
  letter-spacing: 0.12em;
  color: #f8fcff;
  margin: 0;
}
.bf6-deploy-close {
  cursor: pointer;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.22);
  color: #d8e9f5;
  font-family: inherit;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.12em;
  padding: 6px 12px;
}
.bf6-deploy-close:hover {
  background: rgba(255, 255, 255, 0.14);
}

.bf6-sec-title {
  font-size: 10.5px;
  font-weight: 800;
  letter-spacing: 0.18em;
  color: rgba(164, 206, 232, 0.8);
  margin: 0 0 8px;
}

.bf6-map-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 14px;
}
.bf6-bf-only-wrap.bf6-collapsed {
  display: none;
}

.bf6-scale-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.bf6-mode-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 14px;
}
.bf6-class-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.bf6-spawn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 16px;
}

.bf6-card-btn {
  cursor: pointer;
  text-align: left;
  padding: 9px 11px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #e2eff8;
  font-family: inherit;
  transition: background 0.14s ease, border-color 0.14s ease, transform 0.08s ease;
}
.bf6-card-btn:hover {
  background: rgba(56, 189, 248, 0.12);
  border-color: rgba(56, 189, 248, 0.48);
}
.bf6-card-btn.bf6-selected {
  background: rgba(56, 189, 248, 0.22);
  border-color: #38bdf8;
  box-shadow: inset 0 0 18px rgba(56, 189, 248, 0.18);
}
.bf6-card-head {
  font-size: 12.5px;
  font-weight: 800;
  letter-spacing: 0.09em;
  color: #ffffff;
  margin-bottom: 3px;
}
.bf6-card-sub {
  font-size: 10px;
  line-height: 1.32;
  color: rgba(194, 218, 236, 0.78);
}
.bf6-card-meta {
  margin-top: 5px;
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #f59e0b;
}

.bf6-spawn-btn {
  cursor: pointer;
  padding: 7px 14px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(56, 189, 248, 0.3);
  color: #e0f2fe;
  font-family: inherit;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.12em;
}
.bf6-spawn-btn.bf6-selected {
  background: #38bdf8;
  border-color: #bae6fd;
  color: #04101a;
}

.bf6-deploy-cta {
  width: 100%;
  cursor: pointer;
  padding: 13px 20px;
  background: linear-gradient(90deg, #0284c7 0%, #38bdf8 55%, #f59e0b 100%);
  border: none;
  color: #03101a;
  font-family: inherit;
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  transition: filter 0.15s ease, transform 0.08s ease;
}
.bf6-deploy-cta:hover {
  filter: brightness(1.12);
}
.bf6-deploy-cta:active {
  transform: translateY(1px);
}

/* ==================== VICTORY / DEFEAT OVERLAY ==================== */
.bf6-result-overlay {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  display: none;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  background: rgba(4, 9, 16, 0.88);
  backdrop-filter: blur(8px);
  z-index: 65;
}
.bf6-result-overlay.bf6-show {
  display: flex;
}
.bf6-result-title {
  font-size: 42px;
  font-weight: 900;
  letter-spacing: 0.22em;
  text-transform: uppercase;
}
.bf6-result-title.bf6-victory {
  color: #38bdf8;
  text-shadow: 0 0 30px rgba(56, 189, 248, 0.65);
}
.bf6-result-title.bf6-defeat {
  color: #f87171;
  text-shadow: 0 0 30px rgba(248, 113, 113, 0.65);
}
.bf6-result-stats {
  display: flex;
  gap: 24px;
  padding: 12px 24px;
  background: rgba(10, 18, 28, 0.85);
  border: 1px solid rgba(56, 189, 248, 0.3);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.12em;
}
.bf6-result-btn {
  cursor: pointer;
  padding: 12px 32px;
  background: #38bdf8;
  border: none;
  color: #04101a;
  font-family: inherit;
  font-size: 13px;
  font-weight: 900;
  letter-spacing: 0.18em;
  text-transform: uppercase;
}
.bf6-result-btn:hover {
  background: #7dd3fc;
}

@media (max-width: 960px), (pointer: coarse) {
  .bf6-top-wrap {
    width: min(420px, calc(100vw - 240px));
    top: max(6px, env(safe-area-inset-top));
  }
  .bf6-ticket-bar {
    padding: 4px 10px;
    gap: 8px;
  }
  .bf6-ticket-num { font-size: 16px; }
  .bf6-sector-badge { width: 24px; height: 24px; font-size: 11px; }
  .bf6-compass { display: none; }
  .bf6-map-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bf6-class-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .bf6-scale-grid { grid-template-columns: 1fr; }
  .bf6-bl-wrap { left: 10px; bottom: 164px; }
  .bf6-minimap-frame, .bf6-minimap-canvas { width: 126px; height: 126px; }
  .bf6-squad-list { display: none; }
  .bf6-hints-box { display: none; }
  .bf6-br-wrap { right: 12px; bottom: 164px; }
  .bf6-combat-card { width: 196px; padding: 7px 9px; }
}
`;

export class BattlefieldHUD {
  private readonly container: HTMLElement;
  private callbacks: BattlefieldHUDCallbacks;
  private readonly styleEl: HTMLStyleElement | null;
  private readonly rootEl: HTMLDivElement;
  private readonly combatHudEl: HTMLDivElement;

  // Top bar elements
  private readonly usTicketsEl: HTMLSpanElement;
  private readonly opforTicketsEl: HTMLSpanElement;
  private readonly usFillEl: HTMLDivElement;
  private readonly opforFillEl: HTMLDivElement;
  private readonly timerEl: HTMLDivElement;
  private readonly metaEl: HTMLDivElement;
  private readonly sectorsRowEl: HTMLDivElement;
  private readonly compassDirEl: HTMLSpanElement;
  private readonly compassDegEl: HTMLSpanElement;
  private readonly warnBannerEl: HTMLDivElement;

  // Bottom-left minimap, squad & tactical radio comms
  private readonly commsFeedEl: HTMLDivElement;
  private readonly squadListEl: HTMLDivElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private readonly bldgCountEl: HTMLSpanElement;

  // Center combat elements
  private readonly hitmarkerEl: HTMLDivElement;
  private readonly dmgRingEl: HTMLDivElement;
  private readonly capRingEl: HTMLDivElement;
  private readonly capFgCircle: SVGCircleElement;
  private readonly capLetterEl: HTMLDivElement;
  private readonly capTitleEl: HTMLDivElement;
  private readonly capSubEl: HTMLDivElement;
  private readonly scoreFeedEl: HTMLDivElement;

  // Top-right killfeed
  private readonly killfeedEl: HTMLDivElement;

  // Bottom-right status
  private readonly moveSprintPill: HTMLSpanElement;
  private readonly moveSlidePill: HTMLSpanElement;
  private readonly moveVaultPill: HTMLSpanElement;
  private readonly classBadgeEl: HTMLSpanElement;
  private readonly kdStatEl: HTMLSpanElement;
  private readonly hpValEl: HTMLSpanElement;
  private readonly hpFillEl: HTMLDivElement;
  private readonly wpnNameEl: HTMLSpanElement;
  private readonly wpnFireModeEl: HTMLSpanElement;
  private readonly wpnOpticEl: HTMLSpanElement;
  private readonly wpnAmmoEl: HTMLSpanElement;
  private readonly rpgCountEl: HTMLSpanElement;
  private readonly c4CountEl: HTMLSpanElement;
  private readonly fragCountEl: HTMLSpanElement;
  private readonly rpgCellEl: HTMLDivElement;

  // Deploy overlay
  private readonly deployOverlayEl: HTMLDivElement;
  private readonly deployTitleEl: HTMLHeadingElement;
  private readonly deployCtaEl: HTMLButtonElement;
  private readonly bfOnlyWrapEl: HTMLDivElement;
  private readonly mapButtons = new Map<MapId, HTMLButtonElement>();
  private readonly scaleButtons = new Map<BattlefieldScale, HTMLButtonElement>();
  private readonly modeButtons = new Map<BattlefieldGameMode, HTMLButtonElement>();
  private readonly classButtons = new Map<SoldierClass, HTMLButtonElement>();
  private readonly spawnRowEl: HTMLDivElement;

  // Result overlay
  private readonly resultOverlayEl: HTMLDivElement;
  private readonly resultTitleEl: HTMLDivElement;
  private readonly resultStatsEl: HTMLDivElement;

  // State tracking for minimal DOM churn
  private visible = false;
  private deployVisible = false;
  private resultVisible = false;
  private hudSuppressed = false;
  private minimalHud = false;
  private disposed = false;
  private selectedMap: MapId = 'nyc';
  private selectedScale: BattlefieldScale = 'medium';
  private selectedMode: BattlefieldGameMode = 'conquest';
  private selectedClass: SoldierClass = 'engineer';
  private selectedSpawnSectorId: string | null = null;
  private latestSectors: CaptureSector[] = [];

  private lastSectorKey = '';
  private lastSquadKey = '';
  private lastKillFeedKey = '';
  private lastScoreKey = '';
  private dmgFadeTimer: number | null = null;
  private commsEntries: Array<{ el: HTMLDivElement; fadeTimer: number; removeTimer: number }> = [];
  private squadTacticalOrders: Record<string, SquadTacticalOrder> = {};

  constructor(
    container: HTMLElement = document.body,
    callbacks: BattlefieldHUDCallbacks = {}
  ) {
    this.container = container;
    this.callbacks = callbacks;

    // Inject scoped styles once
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = BF6_HUD_CSS;
      document.head.appendChild(style);
      this.styleEl = style;
    } else {
      this.styleEl = null;
    }

    // Root HUD container (hidden until show() or update({ active: true }))
    this.rootEl = document.createElement('div');
    this.rootEl.className = 'bf6-root bf6-hidden';

    // In-game combat HUD wrapper (hidden cleanly behind Title, Deploy, or Result modals)
    this.combatHudEl = document.createElement('div');
    this.combatHudEl.className = 'bf6-combat-hud';
    this.rootEl.appendChild(this.combatHudEl);

    // -------------------- TOP BAR --------------------
    const topWrap = document.createElement('div');
    topWrap.className = 'bf6-top-wrap';

    const ticketBar = document.createElement('div');
    ticketBar.className = 'bf6-ticket-bar';

    const usSide = document.createElement('div');
    usSide.className = 'bf6-team-side';
    const usHead = document.createElement('div');
    usHead.className = 'bf6-team-head';
    const usTag = document.createElement('span');
    usTag.className = 'bf6-team-us';
    usTag.textContent = 'US FORCES';
    this.usTicketsEl = document.createElement('span');
    this.usTicketsEl.className = 'bf6-ticket-num';
    this.usTicketsEl.textContent = '250';
    usHead.append(usTag, this.usTicketsEl);
    const usTrack = document.createElement('div');
    usTrack.className = 'bf6-ticket-track';
    this.usFillEl = document.createElement('div');
    this.usFillEl.className = 'bf6-ticket-fill bf6-us';
    usTrack.appendChild(this.usFillEl);
    usSide.append(usHead, usTrack);

    const matchCenter = document.createElement('div');
    matchCenter.className = 'bf6-match-center';
    this.timerEl = document.createElement('div');
    this.timerEl.className = 'bf6-match-timer';
    this.timerEl.textContent = '10:00';
    this.metaEl = document.createElement('div');
    this.metaEl.className = 'bf6-match-meta';
    this.metaEl.textContent = 'CONQUEST • NYC';
    matchCenter.append(this.timerEl, this.metaEl);

    const opforSide = document.createElement('div');
    opforSide.className = 'bf6-team-side bf6-enemy';
    const opforHead = document.createElement('div');
    opforHead.className = 'bf6-team-head';
    this.opforTicketsEl = document.createElement('span');
    this.opforTicketsEl.className = 'bf6-ticket-num';
    this.opforTicketsEl.textContent = '250';
    const opforTag = document.createElement('span');
    opforTag.className = 'bf6-team-opfor';
    opforTag.textContent = 'OPFOR';
    opforHead.append(this.opforTicketsEl, opforTag);
    const opforTrack = document.createElement('div');
    opforTrack.className = 'bf6-ticket-track';
    this.opforFillEl = document.createElement('div');
    this.opforFillEl.className = 'bf6-ticket-fill bf6-opfor';
    opforTrack.appendChild(this.opforFillEl);
    opforSide.append(opforHead, opforTrack);

    ticketBar.append(usSide, matchCenter, opforSide);

    this.sectorsRowEl = document.createElement('div');
    this.sectorsRowEl.className = 'bf6-sectors-row';

    const compass = document.createElement('div');
    compass.className = 'bf6-compass';
    this.compassDirEl = document.createElement('span');
    this.compassDirEl.className = 'bf6-compass-dir';
    this.compassDirEl.textContent = 'N';
    this.compassDegEl = document.createElement('span');
    this.compassDegEl.className = 'bf6-compass-deg';
    this.compassDegEl.textContent = '000°';
    const compassLoc = document.createElement('span');
    compassLoc.textContent = 'LOWER MANHATTAN';
    compass.append(this.compassDirEl, this.compassDegEl, compassLoc);

    this.warnBannerEl = document.createElement('div');
    this.warnBannerEl.className = 'bf6-warn-banner';

    topWrap.append(ticketBar, this.sectorsRowEl, compass, this.warnBannerEl);
    this.combatHudEl.appendChild(topWrap);

    // -------------------- BOTTOM-LEFT MINIMAP, SQUAD & TACTICAL COMMS --------------------
    const blWrap = document.createElement('div');
    blWrap.className = 'bf6-bl-wrap';

    this.commsFeedEl = document.createElement('div');
    this.commsFeedEl.className = 'bf6-comms-feed';

    this.squadListEl = document.createElement('div');
    this.squadListEl.className = 'bf6-squad-list';

    const mapFrame = document.createElement('div');
    mapFrame.className = 'bf6-minimap-frame';

    this.minimapCanvas = document.createElement('canvas');
    this.minimapCanvas.className = 'bf6-minimap-canvas';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.minimapCanvas.width = 196 * dpr;
    this.minimapCanvas.height = 196 * dpr;
    this.minimapCtx = this.minimapCanvas.getContext('2d');
    if (this.minimapCtx) {
      this.minimapCtx.scale(dpr, dpr);
    }

    const mapFooter = document.createElement('div');
    mapFooter.className = 'bf6-minimap-footer';
    const mapTitle = document.createElement('span');
    mapTitle.textContent = 'TAC-MAP';
    this.bldgCountEl = document.createElement('span');
    this.bldgCountEl.textContent = 'BLDGS 0/0';
    mapFooter.append(mapTitle, this.bldgCountEl);

    mapFrame.append(this.minimapCanvas, mapFooter);
    blWrap.append(this.commsFeedEl, this.squadListEl, mapFrame);
    this.combatHudEl.appendChild(blWrap);

    // -------------------- CENTER COMBAT ELEMENTS --------------------
    this.hitmarkerEl = document.createElement('div');
    this.hitmarkerEl.className = 'bf6-hitmarker';
    for (let i = 0; i < 4; i++) {
      this.hitmarkerEl.appendChild(document.createElement('i'));
    }

    this.dmgRingEl = document.createElement('div');
    this.dmgRingEl.className = 'bf6-dmg-ring';

    // Capture progress ring
    this.capRingEl = document.createElement('div');
    this.capRingEl.className = 'bf6-cap-ring';
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 36 36');
    svg.setAttribute('class', 'bf6-cap-svg');
    const bgCircle = document.createElementNS(svgNS, 'circle');
    bgCircle.setAttribute('cx', '18');
    bgCircle.setAttribute('cy', '18');
    bgCircle.setAttribute('r', '15');
    bgCircle.setAttribute('class', 'bf6-cap-bg');
    this.capFgCircle = document.createElementNS(svgNS, 'circle');
    this.capFgCircle.setAttribute('cx', '18');
    this.capFgCircle.setAttribute('cy', '18');
    this.capFgCircle.setAttribute('r', '15');
    this.capFgCircle.setAttribute('class', 'bf6-cap-fg');
    const circ = 2 * Math.PI * 15;
    this.capFgCircle.style.strokeDasharray = `${circ}`;
    this.capFgCircle.style.strokeDashoffset = `${circ}`;
    svg.append(bgCircle, this.capFgCircle);

    this.capLetterEl = document.createElement('div');
    this.capLetterEl.className = 'bf6-cap-letter';
    this.capLetterEl.textContent = 'A';

    const capInfo = document.createElement('div');
    capInfo.className = 'bf6-cap-info';
    this.capTitleEl = document.createElement('div');
    this.capTitleEl.className = 'bf6-cap-title';
    this.capTitleEl.textContent = 'SECTOR A';
    this.capSubEl = document.createElement('div');
    this.capSubEl.className = 'bf6-cap-sub';
    this.capSubEl.textContent = 'CAPTURING';
    capInfo.append(this.capTitleEl, this.capSubEl);

    this.capRingEl.append(svg, this.capLetterEl, capInfo);

    this.scoreFeedEl = document.createElement('div');
    this.scoreFeedEl.className = 'bf6-score-feed';

    this.combatHudEl.append(this.hitmarkerEl, this.dmgRingEl, this.capRingEl, this.scoreFeedEl);

    // -------------------- TOP-RIGHT KILLFEED & HINTS --------------------
    const trWrap = document.createElement('div');
    trWrap.className = 'bf6-tr-wrap';

    this.killfeedEl = document.createElement('div');
    this.killfeedEl.className = 'bf6-killfeed';

    const hintsBox = document.createElement('div');
    hintsBox.className = 'bf6-hints-box';
    const hints: Array<[string, string]> = [
      ['4', 'RPG-7'],
      ['X', 'C4'],
      ['G', 'FRAG'],
      ['C', 'SLIDE'],
      ['SPACE', 'VAULT'],
      ['Q/E', 'LEAN'],
    ];
    for (const [key, label] of hints) {
      const pill = document.createElement('span');
      pill.className = 'bf6-hint-pill';
      const kSpan = document.createElement('span');
      kSpan.className = 'bf6-hint-key';
      kSpan.textContent = `[${key}]`;
      pill.append(kSpan, document.createTextNode(label));
      hintsBox.appendChild(pill);
    }

    trWrap.append(this.killfeedEl, hintsBox);
    this.combatHudEl.appendChild(trWrap);

    // -------------------- BOTTOM-RIGHT COMBAT STATUS --------------------
    const brWrap = document.createElement('div');
    brWrap.className = 'bf6-br-wrap';

    const moveBadges = document.createElement('div');
    moveBadges.className = 'bf6-move-badges';
    this.moveSprintPill = document.createElement('span');
    this.moveSprintPill.className = 'bf6-move-pill';
    this.moveSprintPill.textContent = 'TAC SPRINT';
    this.moveSlidePill = document.createElement('span');
    this.moveSlidePill.className = 'bf6-move-pill bf6-amber';
    this.moveSlidePill.textContent = 'SLIDE';
    this.moveVaultPill = document.createElement('span');
    this.moveVaultPill.className = 'bf6-move-pill bf6-amber';
    this.moveVaultPill.textContent = 'VAULT';
    moveBadges.append(this.moveSprintPill, this.moveSlidePill, this.moveVaultPill);

    const combatCard = document.createElement('div');
    combatCard.className = 'bf6-combat-card';

    const combatTop = document.createElement('div');
    combatTop.className = 'bf6-combat-top';
    this.classBadgeEl = document.createElement('span');
    this.classBadgeEl.className = 'bf6-class-badge';
    this.classBadgeEl.textContent = 'ENGINEER';
    this.kdStatEl = document.createElement('span');
    this.kdStatEl.className = 'bf6-kd-stat';
    this.kdStatEl.textContent = '0 K • 0 D • 0 PTS';
    combatTop.append(this.classBadgeEl, this.kdStatEl);

    const hpRow = document.createElement('div');
    hpRow.className = 'bf6-hp-row';
    const hpLabel = document.createElement('span');
    hpLabel.className = 'bf6-hp-label';
    hpLabel.textContent = 'ARMOR / HEALTH';
    this.hpValEl = document.createElement('span');
    this.hpValEl.className = 'bf6-hp-val';
    this.hpValEl.textContent = '100';
    hpRow.append(hpLabel, this.hpValEl);

    const hpTrack = document.createElement('div');
    hpTrack.className = 'bf6-hp-track';
    this.hpFillEl = document.createElement('div');
    this.hpFillEl.className = 'bf6-hp-fill';
    hpTrack.appendChild(this.hpFillEl);

    const wpnStrip = document.createElement('div');
    wpnStrip.className = 'bf6-weapon-strip';
    const wpnLeft = document.createElement('div');
    wpnLeft.className = 'bf6-wpn-left';
    this.wpnNameEl = document.createElement('span');
    this.wpnNameEl.className = 'bf6-wpn-name';
    this.wpnNameEl.textContent = 'M4A1 CARBINE';
    const wpnMeta = document.createElement('div');
    wpnMeta.className = 'bf6-wpn-meta';
    this.wpnFireModeEl = document.createElement('span');
    this.wpnFireModeEl.className = 'bf6-wpn-chip';
    this.wpnFireModeEl.textContent = 'AUTO';
    this.wpnOpticEl = document.createElement('span');
    this.wpnOpticEl.className = 'bf6-wpn-chip';
    this.wpnOpticEl.textContent = 'IRON';
    wpnMeta.append(this.wpnFireModeEl, this.wpnOpticEl);
    wpnLeft.append(this.wpnNameEl, wpnMeta);
    this.wpnAmmoEl = document.createElement('span');
    this.wpnAmmoEl.className = 'bf6-wpn-ammo';
    this.wpnAmmoEl.textContent = '30 / 30';
    wpnStrip.append(wpnLeft, this.wpnAmmoEl);

    const ordRow = document.createElement('div');
    ordRow.className = 'bf6-ordnance-row';

    const makeOrdCell = (label: string, initial: string) => {
      const cell = document.createElement('div');
      cell.className = 'bf6-ord-cell';
      const n = document.createElement('span');
      n.className = 'bf6-ord-name';
      n.textContent = label;
      const c = document.createElement('span');
      c.className = 'bf6-ord-count';
      c.textContent = initial;
      cell.append(n, c);
      return { cell, countEl: c };
    };

    const rpgOrd = makeOrdCell('RPG-7', '4/4');
    const c4Ord = makeOrdCell('C4', '4');
    const fragOrd = makeOrdCell('FRAG', '2');
    this.rpgCellEl = rpgOrd.cell;
    this.rpgCountEl = rpgOrd.countEl;
    this.c4CountEl = c4Ord.countEl;
    this.fragCountEl = fragOrd.countEl;

    ordRow.append(rpgOrd.cell, c4Ord.cell, fragOrd.cell);
    combatCard.append(combatTop, hpRow, hpTrack, wpnStrip, ordRow);
    brWrap.append(moveBadges, combatCard);
    this.combatHudEl.appendChild(brWrap);

    // -------------------- DEPLOY / SETUP OVERLAY --------------------
    this.deployOverlayEl = document.createElement('div');
    this.deployOverlayEl.className = 'bf6-deploy-overlay';
    this.deployOverlayEl.addEventListener('mousedown', (e) => e.stopPropagation());
    this.deployOverlayEl.addEventListener('click', (e) => e.stopPropagation());

    const panel = document.createElement('div');
    panel.className = 'bf6-deploy-panel';

    const header = document.createElement('div');
    header.className = 'bf6-deploy-header';
    const headerLeft = document.createElement('div');
    const kicker = document.createElement('div');
    kicker.className = 'bf6-deploy-kicker';
    kicker.textContent = 'BATTLEFIELD 6 // DEPLOYMENT & OPERATION SELECT';
    this.deployTitleEl = document.createElement('h2');
    this.deployTitleEl.className = 'bf6-deploy-title';
    this.deployTitleEl.textContent = 'TACTICAL DEPLOYMENT';
    headerLeft.append(kicker, this.deployTitleEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bf6-deploy-close';
    closeBtn.textContent = 'RESUME';
    closeBtn.addEventListener('click', () => {
      this.hideDeployScreen();
      this.callbacks.onCloseDeploy?.();
    });
    header.append(headerLeft, closeBtn);

    // 00 // Map selector (Downtown NYC, City, Hotel, CQB, Forest)
    const mapHeading = document.createElement('div');
    mapHeading.className = 'bf6-sec-title';
    mapHeading.textContent = '00 // MAP / OPERATION';
    const mapGrid = document.createElement('div');
    mapGrid.className = 'bf6-map-grid';

    for (const mid of MAP_ORDER) {
      const info = DEPLOY_MAP_SHORT[mid];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bf6-card-btn';
      btn.innerHTML = `
        <div class="bf6-card-head">${info.name}</div>
        <div class="bf6-card-meta">${info.tag}</div>
      `;
      btn.addEventListener('click', () => {
        this.selectedMap = mid;
        this.syncDeploySelectionUI();
        this.callbacks.onSelectMap?.(mid);
      });
      this.mapButtons.set(mid, btn);
      mapGrid.appendChild(btn);
    }

    // BF6-only configuration wrapper (Scale, Mode, Class, Spawn Sector)
    this.bfOnlyWrapEl = document.createElement('div');
    this.bfOnlyWrapEl.className = 'bf6-bf-only-wrap';

    // Scale selector
    const scaleHeading = document.createElement('div');
    scaleHeading.className = 'bf6-sec-title';
    scaleHeading.textContent = '01 // MAP SCALE (ALL BUILDINGS ENTERABLE & DESTRUCTIBLE)';
    const scaleGrid = document.createElement('div');
    scaleGrid.className = 'bf6-scale-grid';

    for (const sc of SCALE_ORDER) {
      const cfg = BATTLEFIELD_SCALE_CONFIGS[sc];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bf6-card-btn';
      btn.innerHTML = `
        <div class="bf6-card-head">${cfg.label}</div>
        <div class="bf6-card-sub">${cfg.subtitle}</div>
        <div class="bf6-card-meta">${cfg.sectorCount} SECTORS • ${cfg.startTickets} TICKETS</div>
      `;
      btn.addEventListener('click', () => {
        this.selectedScale = sc;
        this.syncDeploySelectionUI();
        this.callbacks.onSelectScale?.(sc);
      });
      this.scaleButtons.set(sc, btn);
      scaleGrid.appendChild(btn);
    }

    // Mode selector
    const modeHeading = document.createElement('div');
    modeHeading.className = 'bf6-sec-title';
    modeHeading.textContent = '02 // GAME MODE';
    const modeGrid = document.createElement('div');
    modeGrid.className = 'bf6-mode-grid';

    for (const mode of MODE_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bf6-card-btn';
      btn.innerHTML = `<div class="bf6-card-head">${BATTLEFIELD_MODE_LABELS[mode]}</div>`;
      btn.addEventListener('click', () => {
        this.selectedMode = mode;
        this.syncDeploySelectionUI();
        this.callbacks.onSelectMode?.(mode);
      });
      this.modeButtons.set(mode, btn);
      modeGrid.appendChild(btn);
    }

    // Class selector
    const classHeading = document.createElement('div');
    classHeading.className = 'bf6-sec-title';
    classHeading.textContent = '03 // SOLDIER CLASS & DEMOLITION LOADOUT';
    const classGrid = document.createElement('div');
    classGrid.className = 'bf6-class-grid';

    for (const cls of CLASS_ORDER) {
      const spec = SOLDIER_CLASS_SPECS[cls];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bf6-card-btn';
      btn.style.borderTop = `2px solid ${spec.accentHex}`;
      btn.innerHTML = `
        <div class="bf6-card-head">${spec.label}</div>
        <div class="bf6-card-sub">${spec.role}</div>
        <div class="bf6-card-meta">RPG x${spec.rpgCount} • C4 x${spec.c4Count} • HP ${spec.maxHealth}</div>
      `;
      btn.addEventListener('click', () => {
        this.selectedClass = cls;
        this.syncDeploySelectionUI();
        this.callbacks.onSelectClass?.(cls);
      });
      this.classButtons.set(cls, btn);
      classGrid.appendChild(btn);
    }

    // Spawn point selector
    const spawnHeading = document.createElement('div');
    spawnHeading.className = 'bf6-sec-title';
    spawnHeading.textContent = '04 // INSERTION POINT';
    this.spawnRowEl = document.createElement('div');
    this.spawnRowEl.className = 'bf6-spawn-row';

    this.bfOnlyWrapEl.append(
      scaleHeading,
      scaleGrid,
      modeHeading,
      modeGrid,
      classHeading,
      classGrid,
      spawnHeading,
      this.spawnRowEl
    );

    this.deployCtaEl = document.createElement('button');
    this.deployCtaEl.type = 'button';
    this.deployCtaEl.className = 'bf6-deploy-cta';
    this.deployCtaEl.textContent = 'DEPLOY TO DOWNTOWN NYC';
    this.deployCtaEl.addEventListener('click', () => {
      this.hideDeployScreen();
      this.callbacks.onDeploy?.({
        mapId: this.selectedMap,
        scale: this.selectedScale,
        gameMode: this.selectedMode,
        soldierClass: this.selectedClass,
        spawnSectorId: this.selectedSpawnSectorId,
      });
    });

    panel.append(header, mapHeading, mapGrid, this.bfOnlyWrapEl, this.deployCtaEl);
    this.deployOverlayEl.appendChild(panel);
    this.rootEl.appendChild(this.deployOverlayEl);

    // -------------------- VICTORY / DEFEAT OVERLAY --------------------
    this.resultOverlayEl = document.createElement('div');
    this.resultOverlayEl.className = 'bf6-result-overlay';
    this.resultTitleEl = document.createElement('div');
    this.resultTitleEl.className = 'bf6-result-title bf6-victory';
    this.resultTitleEl.textContent = 'VICTORY';
    this.resultStatsEl = document.createElement('div');
    this.resultStatsEl.className = 'bf6-result-stats';
    const rematchBtn = document.createElement('button');
    rematchBtn.type = 'button';
    rematchBtn.className = 'bf6-result-btn';
    rematchBtn.textContent = 'REDEPLOY / REMATCH';
    rematchBtn.addEventListener('click', () => {
      this.resultVisible = false;
      this.resultOverlayEl.classList.remove('bf6-show');
      this.syncCombatHudVisibility();
      this.callbacks.onRematch?.();
    });
    this.resultOverlayEl.append(this.resultTitleEl, this.resultStatsEl, rematchBtn);
    this.rootEl.appendChild(this.resultOverlayEl);

    this.container.appendChild(this.rootEl);
    this.rebuildSpawnButtons();
    this.syncDeploySelectionUI();
    this.syncCombatHudVisibility();
  }

  public setCallbacks(callbacks: BattlefieldHUDCallbacks): void {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  public setSuppressed(suppressed: boolean): void {
    if (this.disposed || this.hudSuppressed === suppressed) return;
    this.hudSuppressed = suppressed;
    this.syncCombatHudVisibility();
  }

  public setMinimalHud(minimal: boolean): void {
    if (this.disposed) return;
    this.minimalHud = minimal;
    this.rootEl.classList.toggle('bf6-minimal', minimal);
  }

  public isMinimalHud(): boolean {
    return this.minimalHud;
  }

  private syncCombatHudVisibility(): void {
    const hideCombat = this.hudSuppressed || this.deployVisible || this.resultVisible;
    this.combatHudEl.classList.toggle('bf6-hud-hidden', hideCombat);
  }

  public show(): void {
    if (this.disposed) return;
    this.visible = true;
    this.rootEl.classList.remove('bf6-hidden');
    this.syncCombatHudVisibility();
  }

  public hide(): void {
    if (this.disposed) return;
    this.visible = false;
    this.rootEl.classList.add('bf6-hidden');
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public showDeployScreen(options?: DeployScreenOptions): void {
    if (this.disposed) return;
    this.show();

    if (options?.mapId) this.selectedMap = options.mapId;
    if (options?.scale) this.selectedScale = options.scale;
    if (options?.gameMode) this.selectedMode = options.gameMode;
    if (options?.soldierClass) this.selectedClass = options.soldierClass;
    if (options?.sectors) this.latestSectors = options.sectors;

    if (options?.reason === 'death') {
      this.deployTitleEl.textContent = 'KIA // SELECT REDEPLOYMENT';
    } else if (options?.reason === 'redeploy') {
      this.deployTitleEl.textContent = 'MAP, SCALE & LOADOUT DEPLOYMENT';
    } else {
      this.deployTitleEl.textContent = 'TACTICAL DEPLOYMENT';
    }

    this.rebuildSpawnButtons();
    this.syncDeploySelectionUI();
    this.deployVisible = true;
    this.deployOverlayEl.classList.add('bf6-show');
    this.syncCombatHudVisibility();
  }

  public hideDeployScreen(): void {
    if (this.disposed) return;
    this.deployVisible = false;
    this.deployOverlayEl.classList.remove('bf6-show');
    this.syncCombatHudVisibility();
  }

  public isDeployScreenVisible(): boolean {
    return this.deployVisible;
  }

  /**
   * Flashes a directional damage arc pointing toward incoming enemy fire.
   * relativeAngleRad: 0 = front, +PI/2 = right, PI = behind, -PI/2 = left.
   */
  public triggerDamageIndicator(relativeAngleRad: number): void {
    if (this.disposed) return;
    const deg = (relativeAngleRad * 180) / Math.PI;
    this.dmgRingEl.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    this.dmgRingEl.classList.remove('bf6-on');
    void this.dmgRingEl.offsetWidth;
    this.dmgRingEl.classList.add('bf6-on');

    if (this.dmgFadeTimer !== null) {
      window.clearTimeout(this.dmgFadeTimer);
    }
    this.dmgFadeTimer = window.setTimeout(() => {
      this.dmgRingEl.classList.remove('bf6-on');
      this.dmgFadeTimer = null;
    }, 90);
  }

  /**
   * Pushes a tactical military radio callout line into the bottom-left Tactical Comms Feed.
   * Displays at most 3 concurrent lines and fades cleanly after ~4.5 seconds.
   */
  public pushTacticalCallout(callout: TacticalCallout): void {
    if (this.disposed) return;

    const isFriendly = callout.friendly !== false;
    const isUrgent = callout.priority === 'urgent';

    const line = document.createElement('div');
    line.className = 'bf6-comms-line';
    if (!isFriendly) {
      line.classList.add('bf6-comms-enemy');
    } else if (isUrgent) {
      line.classList.add('bf6-comms-urgent');
    }

    const tag = document.createElement('span');
    tag.className = 'bf6-comms-tag';
    const callsign = callout.callsign.trim().toUpperCase();
    const role = callout.role?.trim().toUpperCase();
    tag.textContent = role ? `[${callsign} • ${role}]` : `[${callsign}]`;

    const msg = document.createElement('span');
    msg.className = 'bf6-comms-msg';
    msg.textContent = callout.text.trim();

    line.append(tag, msg);
    this.commsFeedEl.appendChild(line);

    const entry = {
      el: line,
      fadeTimer: 0,
      removeTimer: 0,
    };

    entry.fadeTimer = window.setTimeout(() => {
      line.classList.add('bf6-comms-fade');
    }, 3900);

    entry.removeTimer = window.setTimeout(() => {
      line.remove();
      this.commsEntries = this.commsEntries.filter((e) => e !== entry);
    }, 4500);

    this.commsEntries.push(entry);

    // Enforce max 3 visible lines (evict oldest immediately)
    while (this.commsEntries.length > 3) {
      const oldest = this.commsEntries.shift();
      if (oldest) {
        window.clearTimeout(oldest.fadeTimer);
        window.clearTimeout(oldest.removeTimer);
        oldest.el.remove();
      }
    }
  }

  /**
   * Supplies optional per-squadmate tactical role and active order badges (e.g. SUPPRESS, FLANK,
   * BOUND, OVERWATCH, BREACH, RELOAD) without requiring breaking changes to BattlefieldHUDState.
   * Keys may match squad member `id` or `name`.
   */
  public setSquadTacticalOrders(
    orders: Record<string, SquadTacticalOrder>
  ): void {
    if (this.disposed) return;
    this.squadTacticalOrders = { ...orders };
  }

  /**
   * Per-frame HUD refresh from BattlefieldHUDState (+ optional TacticalMovementState & WeaponState).
   */
  public update(
    state: BattlefieldHUDState,
    movement?: TacticalMovementState,
    weapon?: WeaponState
  ): void {
    if (this.disposed) return;

    if (!state.active) {
      if (this.visible && !this.deployVisible) {
        this.hide();
      }
      return;
    }

    if (!this.visible) {
      this.show();
    }

    this.latestSectors = state.sectors;

    // 1. Tickets & Match Timer
    const maxT = Math.max(1, state.maxTickets);
    this.usTicketsEl.textContent = String(Math.max(0, Math.round(state.friendlyTickets)));
    this.opforTicketsEl.textContent = String(Math.max(0, Math.round(state.enemyTickets)));
    this.usFillEl.style.width = `${Math.min(100, Math.max(0, (state.friendlyTickets / maxT) * 100))}%`;
    this.opforFillEl.style.width = `${Math.min(100, Math.max(0, (state.enemyTickets / maxT) * 100))}%`;
    this.timerEl.textContent = this.formatTime(state.matchTimeRemaining);
    this.metaEl.textContent = `${BATTLEFIELD_MODE_LABELS[state.gameMode]} • ${state.scale.toUpperCase()}`;

    // 2. Compass
    const deg = ((Math.round(state.compassHeadingDeg) % 360) + 360) % 360;
    this.compassDegEl.textContent = `${String(deg).padStart(3, '0')}°`;
    this.compassDirEl.textContent = this.headingToCardinal(deg);

    // 3. Sector badges (only rebuild when ownership/contested/active changes)
    const sectorKey = state.sectors
      .map((s) => `${s.id}:${s.owner}:${s.contested ? 1 : 0}:${state.activeSectorId === s.id ? 1 : 0}`)
      .join('|');
    if (sectorKey !== this.lastSectorKey) {
      this.lastSectorKey = sectorKey;
      this.sectorsRowEl.innerHTML = '';
      for (const sec of state.sectors) {
        const badge = document.createElement('div');
        badge.className = 'bf6-sector-badge';
        if (sec.owner === 'friendly') badge.classList.add('bf6-friendly');
        else if (sec.owner === 'enemy') badge.classList.add('bf6-enemy');
        if (sec.contested) badge.classList.add('bf6-contested');
        if (state.activeSectorId === sec.id) badge.classList.add('bf6-active');
        badge.textContent = sec.id;
        badge.title = `${sec.id} — ${sec.label}`;
        this.sectorsRowEl.appendChild(badge);
      }
    }

    // 4. Active sector capture ring
    const activeSec = state.activeSectorId
      ? state.sectors.find((s) => s.id === state.activeSectorId) ?? null
      : null;
    if (activeSec) {
      this.capRingEl.classList.add('bf6-show');
      this.capLetterEl.textContent = activeSec.id;
      const circ = 2 * Math.PI * 15;
      const mag = Math.min(1, Math.abs(activeSec.progress));
      this.capFgCircle.style.strokeDashoffset = `${circ * (1 - mag)}`;
      if (activeSec.contested) {
        this.capFgCircle.style.stroke = '#f59e0b';
        this.capTitleEl.textContent = `SECTOR ${activeSec.id} — CONTESTED`;
      } else if (activeSec.progress >= 0) {
        this.capFgCircle.style.stroke = '#38bdf8';
        this.capTitleEl.textContent =
          activeSec.owner === 'friendly'
            ? `SECTOR ${activeSec.id} — SECURED`
            : `CAPTURING ${activeSec.id} (${activeSec.label})`;
      } else {
        this.capFgCircle.style.stroke = '#f87171';
        this.capTitleEl.textContent = `SECTOR ${activeSec.id} — HOSTILE`;
      }
      this.capSubEl.textContent = `US ${activeSec.friendlyCount}  vs  OPFOR ${activeSec.enemyCount}`;
    } else {
      this.capRingEl.classList.remove('bf6-show');
    }

    // 5. Destruction / Collapse Warning Banner
    if (state.destructionWarning) {
      this.warnBannerEl.textContent = state.destructionWarning;
      this.warnBannerEl.classList.add('bf6-show');
    } else {
      this.warnBannerEl.classList.remove('bf6-show');
    }

    // 6. Hitmarker
    const hm = state.hitMarker;
    this.hitmarkerEl.classList.toggle('bf6-on', hm.active && hm.intensity > 0.02);
    this.hitmarkerEl.classList.toggle('bf6-hm-headshot', hm.kind === 'headshot');
    this.hitmarkerEl.classList.toggle('bf6-hm-kill', hm.kind === 'kill');
    this.hitmarkerEl.classList.toggle('bf6-hm-armor', hm.kind === 'armor');
    if (hm.active) {
      this.hitmarkerEl.style.opacity = String(Math.min(1, Math.max(0, hm.intensity)));
    } else {
      this.hitmarkerEl.style.opacity = '0';
    }

    // 7. Score Popups
    const scoreKey = state.scorePopups.map((p) => p.id).join(',');
    if (scoreKey !== this.lastScoreKey) {
      this.lastScoreKey = scoreKey;
      this.scoreFeedEl.innerHTML = '';
      for (const pop of state.scorePopups.slice(-5)) {
        const row = document.createElement('div');
        row.className = `bf6-score-item${pop.accent ? ` bf6-accent-${pop.accent}` : ''}`;
        const lbl = document.createElement('span');
        lbl.textContent = pop.label;
        const pts = document.createElement('span');
        pts.className = 'bf6-score-pts';
        pts.textContent = `+${pop.points}`;
        row.append(lbl, pts);
        this.scoreFeedEl.appendChild(row);
      }
    }

    // 8. Killfeed
    const kfKey = state.killFeed.map((k) => k.id).join(',');
    if (kfKey !== this.lastKillFeedKey) {
      this.lastKillFeedKey = kfKey;
      this.killfeedEl.innerHTML = '';
      for (const entry of state.killFeed.slice(-5)) {
        const row = document.createElement('div');
        row.className = 'bf6-kf-row';

        const killer = document.createElement('span');
        killer.className = entry.killerTeam === 'friendly' ? 'bf6-kf-friendly' : 'bf6-kf-enemy';
        killer.textContent = entry.killer;

        const wpn = document.createElement('span');
        wpn.className = 'bf6-kf-wpn';
        wpn.textContent = entry.weapon;

        const victim = document.createElement('span');
        victim.className = entry.victimTeam === 'friendly' ? 'bf6-kf-friendly' : 'bf6-kf-enemy';
        victim.textContent = entry.victim;

        row.append(killer, wpn);
        if (entry.headshot) {
          const hs = document.createElement('span');
          hs.className = 'bf6-kf-hs';
          hs.textContent = '⌖';
          row.appendChild(hs);
        }
        row.appendChild(victim);
        this.killfeedEl.appendChild(row);
      }
    }

    // 9. Squad List (with optional tactical role/order badges)
    const squadKey = state.squad
      .map((m) => {
        const tac = this.squadTacticalOrders[m.id] ?? this.squadTacticalOrders[m.name];
        const tacSig = tac ? `${tac.role}:${tac.order}:${tac.suppressed ? 1 : 0}` : '';
        return `${m.id}:${m.alive ? Math.round(m.health / 5) : 'X'}:${tacSig}`;
      })
      .join('|');
    if (squadKey !== this.lastSquadKey) {
      this.lastSquadKey = squadKey;
      this.squadListEl.innerHTML = '';
      for (const member of state.squad) {
        const tac = this.squadTacticalOrders[member.id] ?? this.squadTacticalOrders[member.name];
        const row = document.createElement('div');
        row.className = `bf6-squad-row${member.alive ? '' : ' bf6-dead'}${member.alive && tac?.suppressed ? ' bf6-suppressed' : ''}`;

        const accent = document.createElement('div');
        accent.className = 'bf6-squad-accent';
        accent.style.background = SOLDIER_CLASS_SPECS[member.soldierClass].accentHex;

        const info = document.createElement('div');
        info.className = 'bf6-squad-info';

        const name = document.createElement('span');
        name.className = 'bf6-squad-name';
        name.textContent = member.isPlayer ? `${member.name} (YOU)` : member.name;
        info.appendChild(name);

        if (tac && member.alive) {
          const tacRow = document.createElement('div');
          tacRow.className = 'bf6-squad-tac';

          if (tac.role) {
            const roleEl = document.createElement('span');
            roleEl.className = 'bf6-squad-role';
            roleEl.textContent = tac.role;
            tacRow.appendChild(roleEl);
          }

          const orderLabel = tac.suppressed && !tac.order ? 'PINNED' : tac.order;
          if (orderLabel) {
            const orderEl = document.createElement('span');
            const upper = orderLabel.toUpperCase();
            let toneClass = '';
            if (tac.suppressed || upper === 'PINNED' || upper === 'FALLBACK' || upper === 'COVER BLOWN') {
              toneClass = ' bf6-order-red';
            } else if (
              upper === 'SUPPRESS' ||
              upper === 'BREACH' ||
              upper === 'RELOAD' ||
              upper === 'GRENADE' ||
              upper === 'SMOKE'
            ) {
              toneClass = ' bf6-order-amber';
            }
            orderEl.className = `bf6-squad-order${toneClass}`;
            orderEl.textContent = upper;
            tacRow.appendChild(orderEl);
          }

          if (tacRow.childElementCount > 0) {
            info.appendChild(tacRow);
          }
        }

        const hpTrack = document.createElement('div');
        hpTrack.className = 'bf6-squad-hp-track';
        const hpFill = document.createElement('div');
        hpFill.className = 'bf6-squad-hp-fill';
        const pct = member.alive
          ? Math.min(100, Math.max(0, (member.health / Math.max(1, member.maxHealth)) * 100))
          : 0;
        hpFill.style.width = `${pct}%`;
        hpTrack.appendChild(hpFill);

        row.append(accent, info, hpTrack);
        this.squadListEl.appendChild(row);
      }
    }

    // 10. Bottom-right Combat & Movement State
    const classSpec = SOLDIER_CLASS_SPECS[state.soldierClass];
    this.classBadgeEl.textContent = classSpec.label;
    this.classBadgeEl.style.borderColor = classSpec.accentHex;
    this.kdStatEl.textContent = `${state.playerKills} K • ${state.playerDeaths} D • ${state.playerScore} PTS`;

    const hp = Math.max(0, Math.round(state.playerHealth));
    const maxHp = Math.max(1, classSpec.maxHealth);
    const hpPct = Math.min(100, (hp / maxHp) * 100);
    this.hpValEl.textContent = String(hp);
    this.hpValEl.classList.toggle('bf6-low', hpPct <= 30);
    this.hpFillEl.style.width = `${hpPct}%`;
    this.hpFillEl.classList.toggle('bf6-low', hpPct <= 30);

    if (weapon) {
      this.wpnNameEl.textContent = weapon.weaponType === 'carbine' ? 'M4A1 CARBINE' : 'G19 GEN5';
      this.wpnFireModeEl.textContent = (weapon.fireMode ?? 'semi').toUpperCase();
      this.wpnOpticEl.textContent = OPTIC_LABELS[weapon.opticType];
      if (weapon.isReloading) {
        this.wpnAmmoEl.textContent = 'RELOADING';
        this.wpnAmmoEl.classList.add('bf6-reloading');
        this.wpnAmmoEl.classList.remove('bf6-low');
      } else {
        this.wpnAmmoEl.textContent = `${weapon.ammo} / ${weapon.maxAmmo}`;
        this.wpnAmmoEl.classList.remove('bf6-reloading');
        this.wpnAmmoEl.classList.toggle('bf6-low', weapon.ammo <= Math.max(3, Math.ceil(weapon.maxAmmo * 0.2)));
      }
    }

    this.rpgCountEl.textContent = `${state.rpgAmmo}/${state.maxRpgAmmo}`;
    this.rpgCellEl.classList.toggle('bf6-ord-active', state.rpgAmmo > 0);
    this.c4CountEl.textContent = String(state.c4Count);
    this.fragCountEl.textContent = String(state.fragCount);

    this.moveSprintPill.classList.toggle('bf6-show', Boolean(movement?.isTacticalSprinting));
    this.moveSlidePill.classList.toggle('bf6-show', Boolean(movement?.isSliding));
    this.moveVaultPill.classList.toggle('bf6-show', Boolean(movement?.isVaulting));

    // 11. Live 2D Canvas Minimap
    this.bldgCountEl.textContent = `BLDGS ${state.buildingsIntact}/${state.buildingsTotal}`;
    this.renderMinimap(state);

    // 12. Match End Overlay
    if (state.matchResult === 'victory' || state.matchResult === 'defeat') {
      const isWin = state.matchResult === 'victory';
      this.resultTitleEl.textContent = isWin
        ? 'VICTORY // MANHATTAN SECURED'
        : 'DEFEAT // SECTOR LOST';
      this.resultTitleEl.className = `bf6-result-title ${isWin ? 'bf6-victory' : 'bf6-defeat'}`;
      const collapsed = Math.max(0, state.buildingsTotal - state.buildingsIntact);
      this.resultStatsEl.innerHTML = `
        <span>SCORE ${state.playerScore}</span>
        <span>K/D ${state.playerKills}/${state.playerDeaths}</span>
        <span>BUILDINGS LEVELED ${collapsed}/${state.buildingsTotal}</span>
      `;
      this.resultVisible = true;
      this.resultOverlayEl.classList.add('bf6-show');
    } else {
      this.resultVisible = false;
      this.resultOverlayEl.classList.remove('bf6-show');
    }
    this.syncCombatHudVisibility();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.dmgFadeTimer !== null) {
      window.clearTimeout(this.dmgFadeTimer);
      this.dmgFadeTimer = null;
    }
    for (const entry of this.commsEntries) {
      window.clearTimeout(entry.fadeTimer);
      window.clearTimeout(entry.removeTimer);
    }
    this.commsEntries = [];
    this.rootEl.remove();
    if (this.styleEl) {
      this.styleEl.remove();
    }
  }

  // --------------------------------------------------------------------------
  // Minimap 2D Canvas Renderer
  // --------------------------------------------------------------------------

  private renderMinimap(state: BattlefieldHUDState): void {
    const ctx = this.minimapCtx;
    if (!ctx) return;

    const size = 196;
    const half = size * 0.5;
    const rangeMeters = Math.max(
      45,
      Math.min(
        95,
        Math.max(
          state.mapBounds.maxX - state.mapBounds.minX,
          state.mapBounds.maxZ - state.mapBounds.minZ
        ) * 0.45
      )
    );
    const scale = half / rangeMeters;

    ctx.clearRect(0, 0, size, size);

    // Background radar grid
    ctx.fillStyle = 'rgba(6, 14, 22, 0.92)';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.1)';
    ctx.lineWidth = 1;
    for (let r = 32; r <= 96; r += 32) {
      ctx.beginPath();
      ctx.arc(half, half, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(half, 0);
    ctx.lineTo(half, size);
    ctx.moveTo(0, half);
    ctx.lineTo(size, half);
    ctx.stroke();

    const px = state.playerPosition.x;
    const pz = state.playerPosition.z;

    ctx.save();
    ctx.translate(half, half);
    // Rotate world opposite playerYaw so player's forward faces UP on minimap
    ctx.rotate(state.playerYaw);

    // 1. Building footprints color-coded by structural integrity
    for (const b of state.minimapBuildings) {
      const x = (b.minX - px) * scale;
      const z = (b.minZ - pz) * scale;
      const w = (b.maxX - b.minX) * scale;
      const h = (b.maxZ - b.minZ) * scale;

      if (b.collapsed) {
        ctx.fillStyle = 'rgba(71, 85, 105, 0.35)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      } else if (b.integrity < 0.38) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.48)';
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.9)';
      } else if (b.integrity < 0.78) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.44)';
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
      } else {
        ctx.fillStyle = 'rgba(100, 116, 139, 0.46)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.72)';
      }

      ctx.lineWidth = 1;
      ctx.fillRect(x, z, w, h);
      ctx.strokeRect(x, z, w, h);

      // X hatch on collapsed rubble
      if (b.collapsed) {
        ctx.beginPath();
        ctx.moveTo(x, z);
        ctx.lineTo(x + w, z + h);
        ctx.moveTo(x + w, z);
        ctx.lineTo(x, z + h);
        ctx.stroke();
      }
    }

    // 2. Capture zones A-E
    for (const sec of state.sectors) {
      const sx = (sec.position.x - px) * scale;
      const sz = (sec.position.z - pz) * scale;
      const sr = Math.max(7, sec.radius * scale);

      const color =
        sec.owner === 'friendly'
          ? '#38bdf8'
          : sec.owner === 'enemy'
            ? '#f87171'
            : '#cbd5e1';

      ctx.beginPath();
      ctx.arc(sx, sz, sr, 0, Math.PI * 2);
      ctx.fillStyle =
        sec.owner === 'friendly'
          ? 'rgba(56, 189, 248, 0.16)'
          : sec.owner === 'enemy'
            ? 'rgba(248, 113, 113, 0.16)'
            : 'rgba(203, 213, 225, 0.1)';
      ctx.fill();
      ctx.strokeStyle = sec.contested ? '#f59e0b' : color;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Keep sector letter upright
      ctx.save();
      ctx.translate(sx, sz);
      ctx.rotate(-state.playerYaw);
      ctx.font = 'bold 10px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(sec.id, 0, 0.5);
      ctx.restore();
    }

    // 3. Friendly squad triangles
    for (const m of state.squad) {
      if (m.isPlayer || !m.alive) continue;
      const mx = (m.position.x - px) * scale;
      const mz = (m.position.z - pz) * scale;
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(mx, mz - 4);
      ctx.lineTo(mx + 3.5, mz + 3.5);
      ctx.lineTo(mx - 3.5, mz + 3.5);
      ctx.closePath();
      ctx.fill();
    }

    // 4. Enemies (spotted bright red diamond, unspotted dim dot if provided)
    for (const e of state.minimapEnemies) {
      const ex = (e.x - px) * scale;
      const ez = (e.z - pz) * scale;
      ctx.fillStyle = e.spotted ? '#ef4444' : 'rgba(248, 113, 113, 0.35)';
      ctx.beginPath();
      if (e.spotted) {
        ctx.moveTo(ex, ez - 4);
        ctx.lineTo(ex + 4, ez);
        ctx.lineTo(ex, ez + 4);
        ctx.lineTo(ex - 4, ez);
        ctx.closePath();
      } else {
        ctx.arc(ex, ez, 2.2, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    ctx.restore();

    // 5. Player FOV vision cone & chevron at center (pointing UP)
    const coneGrad = ctx.createRadialGradient(half, half, 2, half, half, 42);
    coneGrad.addColorStop(0, 'rgba(56, 189, 248, 0.34)');
    coneGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = coneGrad;
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.arc(half, half, 42, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#f8fcff';
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(half, half - 6);
    ctx.lineTo(half + 4.5, half + 4.5);
    ctx.lineTo(half, half + 2);
    ctx.lineTo(half - 4.5, half + 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // North indicator on rim
    const nAngle = state.playerYaw - Math.PI * 0.5;
    const nx = half + Math.cos(nAngle) * (half - 10);
    const ny = half + Math.sin(nAngle) * (half - 10);
    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f59e0b';
    ctx.fillText('N', nx, ny);
  }

  // --------------------------------------------------------------------------
  // Deploy Screen Helpers
  // --------------------------------------------------------------------------

  private rebuildSpawnButtons(): void {
    this.spawnRowEl.innerHTML = '';

    const friendlySectors = this.latestSectors.filter((s) => s.owner === 'friendly');
    if (
      this.selectedSpawnSectorId !== null &&
      !friendlySectors.some((s) => s.id === this.selectedSpawnSectorId)
    ) {
      this.selectedSpawnSectorId = null;
    }

    const makeBtn = (label: string, sectorId: string | null) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bf6-spawn-btn';
      if (this.selectedSpawnSectorId === sectorId) {
        btn.classList.add('bf6-selected');
      }
      btn.textContent = label;
      btn.addEventListener('click', () => {
        this.selectedSpawnSectorId = sectorId;
        this.rebuildSpawnButtons();
      });
      return btn;
    };

    this.spawnRowEl.appendChild(makeBtn('US HQ (BASE)', null));
    for (const sec of friendlySectors) {
      this.spawnRowEl.appendChild(makeBtn(`SECTOR ${sec.id} (${sec.label})`, sec.id));
    }
  }

  private syncDeploySelectionUI(): void {
    for (const [mid, btn] of this.mapButtons) {
      btn.classList.toggle('bf6-selected', mid === this.selectedMap);
    }
    for (const [sc, btn] of this.scaleButtons) {
      btn.classList.toggle('bf6-selected', sc === this.selectedScale);
    }
    for (const [m, btn] of this.modeButtons) {
      btn.classList.toggle('bf6-selected', m === this.selectedMode);
    }
    for (const [c, btn] of this.classButtons) {
      btn.classList.toggle('bf6-selected', c === this.selectedClass);
    }
    const isNyc = this.selectedMap === 'nyc';
    this.bfOnlyWrapEl.classList.toggle('bf6-collapsed', !isNyc);
    this.deployCtaEl.textContent = isNyc
      ? 'DEPLOY TO DOWNTOWN NYC'
      : `DEPLOY TO ${MAP_LABELS[this.selectedMap]}`;
  }

  private formatTime(sec: number): string {
    const clamped = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  private headingToCardinal(deg: number): string {
    const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return dirs[Math.round(deg / 45) % 8];
  }
}
