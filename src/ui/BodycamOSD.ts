import {
  MAP_LABELS,
  MAP_ORDER,
  OPTIC_LABELS,
  OPTIC_ORDER,
  type AdsRenderState,
  type BodycamSettings,
  type MapId,
  type MovementState,
  type OpticType,
  type WeaponState,
} from '../types/bodycam';
import type { NetStatusSnapshot } from '../types/multiplayer';
import type { OrdnanceHudState } from '../types/ordnance';
import {
  DEFAULT_CHARACTER_CUSTOMIZATION,
  PD_RANK_LABELS,
  PD_RANK_ORDER,
  PLAYSTYLE_LABELS,
  PLAYSTYLE_ORDER,
  RP_MODE_LABELS,
  RP_MODE_ORDER,
  type BusinessId,
  type CharacterCustomization,
  type OutfitPaletteId,
  type OutfitStyleId,
  type PdRankId,
  type PlaystylePreference,
  type RpFaction,
  type RpHudState,
  type RpModeId,
  type RpRadioLine,
  type TattooStyleId,
} from '../types/rp';

const STYLE_ID = 'bodycam-osd-styles';

const OSD_CSS = /* css */ `
.bc-root {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 40;
  font-family: 'JetBrains Mono', 'SF Mono', 'Consolas', 'Liberation Mono', 'Courier New', monospace;
  color: #f3f6f8;
  user-select: none;
  -webkit-user-select: none;
}

/* Top-Right Authentic Axon Body 4 OSD */
.bc-axon-osd {
  position: absolute;
  top: 20px;
  right: 26px;
  text-align: right;
  font-size: 13px;
  line-height: 1.38;
  letter-spacing: 0.055em;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.94), 0 0 6px rgba(0, 0, 0, 0.68);
  transition: opacity 0.18s ease;
}
.bc-axon-osd.bc-hidden {
  opacity: 0;
}
.bc-axon-time {
  font-weight: 600;
  font-size: 13.5px;
  color: #f7fafb;
}
.bc-axon-unit {
  font-weight: 500;
  font-size: 12px;
  color: rgba(240, 245, 248, 0.92);
}
.bc-axon-meta {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 3px;
  font-size: 11px;
  color: rgba(236, 242, 246, 0.9);
}
.bc-rec-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-weight: 700;
  letter-spacing: 0.08em;
}
.bc-rec-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #ff2b2b;
  box-shadow: 0 0 6px rgba(255, 43, 43, 0.85);
  transition: opacity 0.12s linear;
}
.bc-rec-dot.bc-blink-off {
  opacity: 0.16;
  box-shadow: none;
}
.bc-batt {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.bc-batt-icon {
  position: relative;
  width: 18px;
  height: 9px;
  border: 1.5px solid rgba(244, 248, 250, 0.9);
  border-radius: 1.5px;
  padding: 1px;
  box-sizing: border-box;
}
.bc-batt-icon::after {
  content: '';
  position: absolute;
  right: -3.5px;
  top: 2px;
  width: 2px;
  height: 4px;
  background: rgba(244, 248, 250, 0.9);
  border-radius: 0 1px 1px 0;
}
.bc-batt-fill {
  width: 84%;
  height: 100%;
  background: #e9f2f5;
}
.bc-vu {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 11px;
  padding: 0 1px;
}
.bc-vu-bar {
  width: 2.5px;
  height: 2px;
  background: rgba(230, 240, 244, 0.35);
  border-radius: 0.5px;
  transition: height 0.05s linear, background-color 0.06s linear;
}

/* Bottom-Left Minimal Tactical Status Strip */
.bc-tactical-strip {
  position: absolute;
  bottom: 20px;
  left: 24px;
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 11.5px;
  letter-spacing: 0.07em;
  color: rgba(235, 242, 246, 0.72);
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
  background: rgba(7, 10, 14, 0.28);
  border: 1px solid rgba(255, 255, 255, 0.08);
  padding: 6px 11px;
  border-radius: 3px;
  backdrop-filter: blur(2px);
}
.bc-tac-sep {
  width: 1px;
  height: 12px;
  background: rgba(255, 255, 255, 0.16);
}
.bc-tac-weapon {
  font-weight: 600;
  color: rgba(244, 249, 252, 0.92);
}
.bc-tac-ammo {
  font-weight: 600;
  min-width: 72px;
  color: rgba(240, 246, 250, 0.9);
}
.bc-tac-ammo.bc-reloading {
  color: #f6b84c;
}
.bc-tac-ammo.bc-low {
  color: #ff6b6b;
}
.bc-tac-ind {
  color: rgba(210, 220, 228, 0.42);
  transition: color 0.12s ease;
}
.bc-tac-ind.bc-on {
  color: #e6f4ff;
}
.bc-tac-ind.bc-laser-on {
  color: #7dff9b;
}
.bc-tac-targets {
  color: rgba(226, 236, 242, 0.8);
}

/* Discreet Top-Left Settings Button (visible when unlocked) */
.bc-top-left-btn {
  position: absolute;
  top: 20px;
  left: 24px;
  pointer-events: auto;
  cursor: pointer;
  background: rgba(9, 13, 18, 0.72);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: rgba(238, 245, 249, 0.9);
  font-family: inherit;
  font-size: 11px;
  letter-spacing: 0.08em;
  padding: 7px 12px;
  border-radius: 3px;
  backdrop-filter: blur(6px);
  transition: background 0.15s ease, border-color 0.15s ease, opacity 0.18s ease;
}
.bc-top-left-btn:hover {
  background: rgba(22, 31, 42, 0.88);
  border-color: rgba(255, 255, 255, 0.36);
}
.bc-top-left-btn.bc-hidden {
  opacity: 0;
  pointer-events: none;
}

/* Start / Pause Briefing Overlay */
.bc-pause-overlay {
  position: absolute;
  inset: 0;
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at center, rgba(8, 12, 16, 0.56) 0%, rgba(4, 6, 9, 0.82) 100%);
  backdrop-filter: blur(4px);
  transition: opacity 0.2s ease;
}
.bc-pause-overlay.bc-hidden {
  opacity: 0;
  pointer-events: none;
}
.bc-briefing-card {
  width: min(640px, calc(100vw - 40px));
  background: rgba(10, 14, 19, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-top: 2px solid rgba(235, 243, 248, 0.72);
  border-radius: 4px;
  padding: 28px 32px 26px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
}
.bc-briefing-kicker {
  font-size: 10.5px;
  letter-spacing: 0.18em;
  color: rgba(175, 194, 208, 0.75);
  margin-bottom: 6px;
}
.bc-briefing-title {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: 0.1em;
  color: #f5f9fb;
  margin: 0 0 18px;
}
.bc-keybinds {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px 14px;
  padding: 14px 16px;
  background: rgba(4, 7, 10, 0.58);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 3px;
  margin-bottom: 22px;
  font-size: 11px;
}
.bc-kb-item {
  display: flex;
  align-items: center;
  gap: 7px;
  color: rgba(214, 224, 232, 0.82);
}
.bc-kb-key {
  display: inline-block;
  padding: 2px 5px;
  font-size: 10px;
  font-weight: 600;
  color: #f2f7fa;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 2px;
  white-space: nowrap;
}
.bc-briefing-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}
.bc-btn-primary {
  flex: 1;
  cursor: pointer;
  background: #edf3f7;
  color: #0b0f14;
  border: none;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 700;
  letter-spacing: 0.12em;
  padding: 12px 18px;
  border-radius: 3px;
  transition: background 0.15s ease, transform 0.08s ease;
}
.bc-btn-primary:hover {
  background: #ffffff;
}
.bc-btn-primary:active {
  transform: translateY(1px);
}
.bc-btn-secondary {
  cursor: pointer;
  background: rgba(255, 255, 255, 0.06);
  color: #e4edf3;
  border: 1px solid rgba(255, 255, 255, 0.2);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.09em;
  padding: 12px 16px;
  border-radius: 3px;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.bc-btn-secondary:hover {
  background: rgba(255, 255, 255, 0.13);
  border-color: rgba(255, 255, 255, 0.36);
}

/* Live Optics & Feel Calibration Drawer */
.bc-drawer {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: 340px;
  max-width: calc(100vw - 24px);
  pointer-events: auto;
  background: rgba(9, 13, 18, 0.88);
  border-right: 1px solid rgba(255, 255, 255, 0.14);
  backdrop-filter: blur(12px);
  display: flex;
  flex-direction: column;
  transform: translateX(-104%);
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  box-shadow: 12px 0 40px rgba(0, 0, 0, 0.55);
}
.bc-drawer.bc-open {
  transform: translateX(0);
}
.bc-drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 18px 13px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}
.bc-drawer-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.12em;
  color: #f2f7fa;
}
.bc-drawer-close {
  cursor: pointer;
  background: transparent;
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: rgba(235, 243, 248, 0.85);
  font-family: inherit;
  font-size: 10.5px;
  padding: 4px 8px;
  border-radius: 2px;
}
.bc-drawer-close:hover {
  background: rgba(255, 255, 255, 0.12);
}
.bc-drawer-body {
  flex: 1;
  overflow-y: auto;
  padding: 14px 18px 18px;
  scrollbar-width: thin;
  scrollbar-color: rgba(255, 255, 255, 0.22) transparent;
}
.bc-section-label {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.15em;
  color: rgba(164, 186, 202, 0.72);
  margin: 14px 0 9px;
  padding-bottom: 4px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}
.bc-section-label:first-child {
  margin-top: 2px;
}
.bc-control {
  margin-bottom: 10px;
}
.bc-control-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  color: rgba(226, 236, 242, 0.88);
  margin-bottom: 4px;
}
.bc-control-val {
  color: #9ec5df;
  font-variant-numeric: tabular-nums;
}
.bc-slider {
  width: 100%;
  appearance: none;
  -webkit-appearance: none;
  height: 4px;
  background: rgba(255, 255, 255, 0.14);
  border-radius: 2px;
  outline: none;
  cursor: pointer;
}
.bc-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 12px;
  height: 12px;
  border-radius: 2px;
  background: #eaf3f8;
  border: 1px solid rgba(0, 0, 0, 0.5);
  cursor: pointer;
}
.bc-slider::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border-radius: 2px;
  background: #eaf3f8;
  border: 1px solid rgba(0, 0, 0, 0.5);
  cursor: pointer;
}
.bc-toggle-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 5px 0;
  font-size: 11px;
  color: rgba(226, 236, 242, 0.9);
  cursor: pointer;
}
.bc-toggle-row input {
  accent-color: #9ec5df;
  width: 14px;
  height: 14px;
  cursor: pointer;
}
.bc-preset-group {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-top: 6px;
}
.bc-preset-btn {
  cursor: pointer;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: rgba(220, 231, 238, 0.8);
  font-family: inherit;
  font-size: 10px;
  padding: 7px 4px;
  border-radius: 2px;
  letter-spacing: 0.04em;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.bc-preset-btn:hover {
  background: rgba(255, 255, 255, 0.12);
}
.bc-preset-btn.bc-active {
  background: rgba(232, 242, 248, 0.92);
  color: #090d12;
  border-color: #ffffff;
  font-weight: 700;
}
.bc-drawer-footer {
  padding: 12px 18px 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  gap: 8px;
}
.bc-drawer-footer button {
  flex: 1;
  padding: 9px 10px;
  font-size: 11px;
}

/* Combat feedback */
.bc-hit{position:absolute;left:50%;top:50%;width:0;height:0;opacity:0;transition:opacity .15s ease-out}
.bc-hit i{position:absolute;left:0;top:0;width:2px;height:var(--l,7px);background:#fff;box-shadow:0 0 2px #000;transform-origin:50% 0}
.bc-hit.bc-kill i{background:#ff3b3b}
.bc-hit.bc-on{opacity:.9;transition:none}
.bc-hit i:nth-child(1){transform:rotate(45deg) translateY(var(--o,6px))}
.bc-hit i:nth-child(2){transform:rotate(135deg) translateY(var(--o,6px))}
.bc-hit i:nth-child(3){transform:rotate(225deg) translateY(var(--o,6px))}
.bc-hit i:nth-child(4){transform:rotate(315deg) translateY(var(--o,6px))}
.bc-hit.bc-hs{--l:11px;--o:8px}
.bc-bloom{position:absolute;left:50%;top:50%;width:10px;height:10px;margin:-5px 0 0 -5px;border:1px solid rgba(255,255,255,.35);border-radius:50%;box-shadow:0 0 2px rgba(0,0,0,.6);transition:width .06s linear,height .06s linear,margin .06s linear,opacity .15s}
.bc-dmg-wrap{position:absolute;left:50%;top:50%;width:0;height:0}
.bc-dmg{position:absolute;left:0;top:0;width:0;height:0;opacity:0;transition:opacity 1.2s ease-out}
.bc-dmg.bc-on{opacity:1;transition:none}
.bc-dmg::after{content:'';position:absolute;left:-60px;top:-170px;width:120px;height:26px;border-radius:50%/100% 100% 0 0;background:radial-gradient(ellipse at 50% 100%,rgba(255,30,30,.8),rgba(255,30,30,0) 70%);filter:blur(1px)}
.bc-vignette{position:absolute;inset:0;opacity:0;transition:opacity .25s;background:radial-gradient(ellipse at center,rgba(120,0,0,0) 45%,rgba(150,0,0,.55) 100%)}
.bc-hp-tick{display:inline-block;width:38px;height:3px;background:rgba(255,255,255,.2);vertical-align:middle;overflow:hidden}
.bc-hp-fill{display:block;height:100%;width:100%;background:rgba(230,240,244,.85);transition:width .2s,background-color .2s}
.bc-killfeed{position:absolute;top:96px;right:26px;text-align:right;font-size:11px;letter-spacing:.06em;text-shadow:0 1px 2px #000,0 0 6px #000}
.bc-kf-line{opacity:1;transition:opacity .6s ease;color:rgba(240,245,248,.92)}
.bc-kf-line.bc-fade{opacity:0}
.bc-death{position:absolute;inset:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:rgba(0,0,0,.82);pointer-events:none}
.bc-death.bc-show{display:flex}
.bc-death-title{font-size:22px;letter-spacing:.2em;color:#ff5a5a}
.bc-death-sub{font-size:11px;letter-spacing:.14em;color:rgba(240,245,248,.6)}
.bc-death button{pointer-events:auto;cursor:pointer;font:inherit;letter-spacing:.14em;padding:10px 26px;background:transparent;color:#f3f6f8;border:1px solid rgba(255,255,255,.6)}
.bc-death button:hover{background:rgba(255,255,255,.12)}
`;

interface SliderConfig {
  key: keyof BodycamSettings;
  label: string;
  min: number;
  max: number;
  step: number;
  format?: (val: number) => string;
}

const OPTICS_SLIDERS: SliderConfig[] = [
  { key: 'fisheyeStrength', label: 'Fisheye Distortion', min: 0, max: 1, step: 0.01 },
  { key: 'chromaticAberration', label: 'Chromatic Aberration', min: 0, max: 1, step: 0.01 },
  { key: 'isoNoise', label: 'High-ISO Noise', min: 0, max: 1, step: 0.01 },
  { key: 'autoExposureSpeed', label: 'Auto-Exposure Speed', min: 0.2, max: 3.0, step: 0.05 },
  {
    key: 'exposureBias',
    label: 'Exposure Bias (EV)',
    min: -1.0,
    max: 1.0,
    step: 0.05,
    format: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}`,
  },
  { key: 'vignetteStrength', label: 'Lens Vignette', min: 0, max: 1, step: 0.01 },
  { key: 'sharpenStrength', label: 'Digital Sharpening', min: 0, max: 1, step: 0.01 },
  { key: 'rollingShutter', label: 'Rolling Shutter', min: 0, max: 1, step: 0.01 },
];

const FEEL_SLIDERS: SliderConfig[] = [
  {
    key: 'freeAimDeadzone',
    label: 'Free-Aim Deadzone',
    min: 0,
    max: 25,
    step: 1,
    format: (v) => `${Math.round(v)}°`,
  },
  { key: 'cameraShakeScale', label: 'Camera Shake', min: 0, max: 2.0, step: 0.05 },
  { key: 'mouseSensitivity', label: 'Mouse Sensitivity', min: 0.2, max: 2.5, step: 0.05 },
  {
    key: 'masterVolume',
    label: 'Master Volume',
    min: 0,
    max: 1.0,
    step: 0.02,
    format: (v) => `${Math.round(v * 100)}%`,
  },
];

const LIGHTING_PRESETS: Array<{ id: BodycamSettings['lightingPreset']; label: string }> = [
  { id: 'overcast_cqb', label: 'OVERCAST DAY' },
  { id: 'night_raid', label: 'NIGHT RAID' },
  { id: 'harsh_sun', label: 'HARSH SUN' },
];

const RP_FACTION_LABELS: Record<RpModeId, { blue: string; red: string }> = {
  tactical_clear: { blue: 'TASK FORCE', red: 'OPFOR' },
  cops_robbers: { blue: 'SWAT / POLICE', red: 'ROBBER CREW' },
  swat_vs_swat: { blue: 'SWAT ALPHA', red: 'OPFOR' },
  soldier_vs_soldier: { blue: 'RANGERS', red: 'OPFOR' },
  zombie_horde: { blue: 'SURVIVOR', red: 'INFECTED (AI)' },
};

const OUTFIT_OPTIONS: Array<{ id: OutfitStyleId; label: string }> = [
  { id: 'tactical', label: 'TACTICAL' },
  { id: 'streetwear', label: 'STREETWEAR' },
  { id: 'business_suit', label: 'BUSINESS SUIT' },
  { id: 'civilian_jacket', label: 'CIV JACKET' },
];

const PALETTE_OPTIONS: Array<{ id: OutfitPaletteId; label: string; hex: string }> = [
  { id: 'charcoal', label: 'CHARCOAL', hex: '#2e333a' },
  { id: 'navy', label: 'NAVY', hex: '#203b5c' },
  { id: 'olive', label: 'OLIVE', hex: '#43523b' },
  { id: 'crimson', label: 'CRIMSON', hex: '#7f262d' },
  { id: 'sand', label: 'SAND', hex: '#b69c75' },
];

const TATTOO_OPTIONS: Array<{ id: TattooStyleId; label: string }> = [
  { id: 'none', label: 'NONE' },
  { id: 'wrist_ink', label: 'WRIST INK' },
  { id: 'tribal_sleeve', label: 'TRIBAL' },
  { id: 'syndicate_full', label: 'SYNDICATE' },
];

const BUSINESS_OPTIONS: Array<{ id: BusinessId; label: string; cost: string }> = [
  { id: 'laundromat', label: 'LAUNDROMAT', cost: '$60K' },
  { id: 'nightclub', label: 'NIGHTCLUB', cost: '$120K' },
  { id: 'chop_shop', label: 'CHOP SHOP', cost: '$180K' },
];

export class BodycamOSD {
  private readonly container: HTMLElement;
  private readonly onSettingsChange: (updated: BodycamSettings) => void;
  private readonly onResetTargets: () => void;
  private settings: BodycamSettings;

  private readonly rootEl: HTMLDivElement;
  private readonly styleEl: HTMLStyleElement | null;

  // Axon OSD elements
  private readonly axonEl: HTMLDivElement;
  private readonly timeEl: HTMLDivElement;
  private readonly recDotEl: HTMLSpanElement;
  private readonly isoEl: HTMLSpanElement;
  private readonly vuBars: HTMLSpanElement[] = [];

  // Tactical strip elements
  private readonly weaponEl: HTMLSpanElement;
  private readonly ammoEl: HTMLSpanElement;
  private readonly lightEl: HTMLSpanElement;
  private readonly laserEl: HTMLSpanElement;
  private readonly targetsEl: HTMLSpanElement;

  // ADS Focus & Optic quick-access HUD pill
  private readonly adsPillEl: HTMLDivElement;
  private readonly adsFocusBtn: HTMLButtonElement;
  private readonly opticCycleBtn: HTMLButtonElement;
  private readonly opticChips = new Map<OpticType, HTMLButtonElement>();
  private onToggleFocusAdsCb: (() => void) | null = null;
  private onCycleOpticCb: (() => void) | null = null;
  private onSelectOpticCb: ((optic: OpticType) => void) | null = null;
  private lastFocusAdsActive: boolean | null = null;
  private lastOpticType: OpticType | null = null;

  // Tactical Ordnance Strip (Frag / Flash / C4 / Detonate)
  private readonly ordnanceStripEl: HTMLDivElement;
  private readonly ordFragBtn: HTMLButtonElement;
  private readonly ordFlashBtn: HTMLButtonElement;
  private readonly ordC4Btn: HTMLButtonElement;
  private readonly ordDetBtn: HTMLButtonElement;
  private onFragCb: (() => void) | null = null;
  private onFlashCb: (() => void) | null = null;
  private onC4PlantCb: (() => void) | null = null;
  private onC4DetonateCb: (() => void) | null = null;
  private lastOrdnanceKey = '';

  // Pre-Game Title Screen & Playstyle Matchmaking
  private readonly titleScreenEl: HTMLDivElement;
  private titleTimeEl: HTMLSpanElement | null = null;
  private onTitleScreen = true;
  private adaptiveTriggersConnected = false;
  private webHidSupported = true;
  private hidStatusBadges: HTMLSpanElement[] = [];
  private activePlaystyle: PlaystylePreference = 'balanced';
  private playstyleButtons: Array<{ pref: PlaystylePreference; btn: HTMLButtonElement }> = [];
  private onTitleEnterCb: (() => void) | null = null;
  private onQuickPlayCityRpCb: (() => void) | null = null;
  private onPairAdaptiveTriggersCb: (() => Promise<boolean> | void) | null = null;
  private onPlaystyleChangeCb: ((pref: PlaystylePreference) => void) | null = null;

  // Overlay & drawer elements
  private readonly topLeftBarEl: HTMLDivElement;
  private readonly topLeftBtn: HTMLButtonElement;
  private readonly mapModePillBtn: HTMLButtonElement;
  private readonly pauseOverlayEl: HTMLDivElement;
  private readonly drawerEl: HTMLDivElement;
  private lightingPresetButtons: Array<{
    preset: BodycamSettings['lightingPreset'];
    btn: HTMLButtonElement;
  }> = [];

  // Top-Center RP Objective, Prison Banner, Wanted HUD & Radio Comms Strip
  private readonly rpStripEl: HTMLDivElement;
  private readonly rpModeBadgeEl: HTMLSpanElement;
  private readonly rpObjectiveEl: HTMLSpanElement;
  private readonly rpScoreEl: HTMLSpanElement;
  private readonly rpWantedHudEl: HTMLSpanElement;
  private readonly rpAlarmBadgeEl: HTMLSpanElement;
  private readonly prisonBannerEl: HTMLDivElement;
  private readonly rpInteractEl: HTMLDivElement;
  private readonly rpRadioFeedEl: HTMLDivElement;
  private activeRpMode: RpModeId = 'tactical_clear';
  private activeRpFaction: RpFaction = 'blue';
  private rpModeButtons: Array<{ mode: RpModeId; btn: HTMLButtonElement }> = [];
  private rpFactionButtons: Array<{ faction: RpFaction; btn: HTMLButtonElement }> = [];
  private onRpModeChangeCb: ((mode: RpModeId) => void) | null = null;
  private onRpFactionChangeCb: ((faction: RpFaction) => void) | null = null;
  private lastRpHudKey = '';
  private lastRpState: RpHudState | null = null;

  // Character Customization & Open-World RP Career Hub
  private activeCustomization: CharacterCustomization = { ...DEFAULT_CHARACTER_CUSTOMIZATION };
  private outfitButtons: Array<{ id: OutfitStyleId; btn: HTMLButtonElement }> = [];
  private paletteButtons: Array<{ id: OutfitPaletteId; btn: HTMLButtonElement }> = [];
  private tattooButtons: Array<{ id: TattooStyleId; btn: HTMLButtonElement }> = [];
  private onCustomizationChangeCb: ((custom: CharacterCustomization) => void) | null = null;
  private careerCriminalWrapEl: HTMLDivElement | null = null;
  private careerPdWrapEl: HTMLDivElement | null = null;
  private careerStatsEl: HTMLDivElement | null = null;
  private careerGangBtn: HTMLButtonElement | null = null;
  private careerBizBtns = new Map<BusinessId, HTMLButtonElement>();
  private careerCorpBtn: HTMLButtonElement | null = null;
  private pdRankStatsEl: HTMLDivElement | null = null;
  private pdRankButtons: Array<{ rank: PdRankId; btn: HTMLButtonElement }> = [];
  private onCreateGangCb: ((name: string) => void) | null = null;
  private onBuyBusinessCb: ((bizId: BusinessId) => void) | null = null;
  private onIncorporateCb: ((name: string) => void) | null = null;
  private onSelectPdRankCb: ((rank: PdRankId) => void) | null = null;

  private pointerLocked = false;
  private drawerOpen = false;
  private lastSecondTick = -1;
  private readonly baseTimestampSeconds = 10 * 3600 + 37 * 60 + 15; // 10:37:15
  private disposed = false;

  private hitEl!: HTMLDivElement;
  private bloomEl!: HTMLDivElement;
  private dmgWrap!: HTMLDivElement;
  private vignetteEl!: HTMLDivElement;
  private hpFillEl!: HTMLSpanElement;
  private hostilesEl!: HTMLSpanElement;
  private fireModeEl!: HTMLSpanElement;
  private killFeedEl!: HTMLDivElement;
  private deathEl!: HTMLDivElement;
  private deathSubEl!: HTMLDivElement;
  private health = 100;
  private hitTimer = 0;
  private respawnCb: (() => void) | null = null;
  private deathVisible = false;
  private bloomRad = 0;
  private aiming = false;
  private inputModeButtons: Array<{ mode: 'keyboard' | 'ps5'; btn: HTMLButtonElement }> = [];
  private keybindsEl: HTMLDivElement | null = null;
  private gamepadStatusEls: HTMLDivElement[] = [];
  private gamepadConnected = false;
  private activeMap: MapId = 'warehouse';
  private mapButtons: Array<{ mapId: MapId; btn: HTMLButtonElement }> = [];
  private onMapChangeCb: ((mapId: MapId) => void) | null = null;
  private readonly mapBadgeEl: HTMLDivElement;

  // Online Multiplayer & Bot Spawner UI state
  private readonly mpBadgeEl: HTMLDivElement;
  private readonly mpBadgeTextEl: HTMLSpanElement;
  private mpStatusPillEl: HTMLSpanElement | null = null;
  private mpCallsignInput: HTMLInputElement | null = null;
  private mpRoomCodeInput: HTMLInputElement | null = null;
  private mpHostBtn: HTMLButtonElement | null = null;
  private mpJoinBtn: HTMLButtonElement | null = null;
  private mpLeaveBtn: HTMLButtonElement | null = null;
  private mpRoomBannerEl: HTMLDivElement | null = null;
  private mpRoomCodeEl: HTMLSpanElement | null = null;
  private mpCopyBtn: HTMLButtonElement | null = null;
  private botCountSlider: HTMLInputElement | null = null;
  private botCountValEl: HTMLSpanElement | null = null;
  private pvpCheckbox: HTMLInputElement | null = null;
  private defaultCallsign = `OP-${String(Math.floor(1 + Math.random() * 99)).padStart(2, '0')}`;
  private maxBots = 8;
  private friendlyFire = false;
  private onHostMatchCb: ((callsign: string) => Promise<void> | void) | null = null;
  private onJoinMatchCb: ((roomCode: string, callsign: string) => Promise<void> | void) | null = null;
  private onLeaveMatchCb: (() => void) | null = null;
  private onBotCountChangeCb: ((count: number) => void) | null = null;
  private onFriendlyFireChangeCb: ((enabled: boolean) => void) | null = null;

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.deathVisible && e.code === 'KeyR' && this.respawnCb) {
      e.preventDefault();
      e.stopPropagation();
      this.respawnCb();
    }
  };

  constructor(
    container: HTMLElement,
    settings: BodycamSettings,
    onSettingsChange: (updated: BodycamSettings) => void,
    onResetTargets: () => void,
  ) {
    this.container = container;
    this.settings = { ...settings };
    this.onSettingsChange = onSettingsChange;
    this.onResetTargets = onResetTargets;

    // Inject scoped styles once
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = OSD_CSS;
      document.head.appendChild(style);
      this.styleEl = style;
    } else {
      this.styleEl = null;
    }

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'bc-root';

    // 1. Authentic Axon Body 4 OSD (top-right)
    this.axonEl = document.createElement('div');
    this.axonEl.className = `bc-axon-osd${this.settings.showOSD ? '' : ' bc-hidden'}`;

    this.timeEl = document.createElement('div');
    this.timeEl.className = 'bc-axon-time';
    this.timeEl.textContent = '2026-12-04 T10:37:15 -0800';

    const unitEl = document.createElement('div');
    unitEl.className = 'bc-axon-unit';
    unitEl.textContent = 'DREADCAM // AXON B4  X6039A82F';

    this.mapBadgeEl = document.createElement('div');
    this.mapBadgeEl.className = 'bc-axon-map';
    this.mapBadgeEl.textContent = `SECTOR // ${MAP_LABELS[this.activeMap]}`;

    this.mpBadgeEl = document.createElement('div');
    this.mpBadgeEl.className = 'bc-axon-mp';
    const mpDot = document.createElement('span');
    mpDot.className = 'bc-axon-mp-dot';
    this.mpBadgeTextEl = document.createElement('span');
    this.mpBadgeTextEl.textContent = 'LINK // SOLO';
    this.mpBadgeEl.append(mpDot, this.mpBadgeTextEl);

    const metaEl = document.createElement('div');
    metaEl.className = 'bc-axon-meta';

    const recBadge = document.createElement('span');
    recBadge.className = 'bc-rec-badge';
    this.recDotEl = document.createElement('span');
    this.recDotEl.className = 'bc-rec-dot';
    recBadge.appendChild(this.recDotEl);
    recBadge.appendChild(document.createTextNode('REC'));

    this.isoEl = document.createElement('span');
    this.isoEl.textContent = 'ISO 800';

    const battWrap = document.createElement('span');
    battWrap.className = 'bc-batt';
    const battIcon = document.createElement('span');
    battIcon.className = 'bc-batt-icon';
    const battFill = document.createElement('div');
    battFill.className = 'bc-batt-fill';
    battIcon.appendChild(battFill);
    battWrap.appendChild(battIcon);
    battWrap.appendChild(document.createTextNode('84%'));

    const vuWrap = document.createElement('span');
    vuWrap.className = 'bc-vu';
    for (let i = 0; i < 6; i++) {
      const bar = document.createElement('span');
      bar.className = 'bc-vu-bar';
      vuWrap.appendChild(bar);
      this.vuBars.push(bar);
    }

    metaEl.append(recBadge, this.isoEl, battWrap, vuWrap);
    this.axonEl.append(this.timeEl, unitEl, this.mapBadgeEl, this.mpBadgeEl, metaEl);

    // 2. Minimal Tactical Status Strip (bottom-left)
    const tacStrip = document.createElement('div');
    tacStrip.className = 'bc-tactical-strip';

    this.weaponEl = document.createElement('span');
    this.weaponEl.className = 'bc-tac-weapon';
    this.weaponEl.textContent = 'G19 GEN5';

    this.ammoEl = document.createElement('span');
    this.ammoEl.className = 'bc-tac-ammo';
    this.ammoEl.textContent = '15 / 15';

    this.lightEl = document.createElement('span');
    this.lightEl.className = 'bc-tac-ind';
    this.lightEl.textContent = 'LIGHT [F]';

    this.laserEl = document.createElement('span');
    this.laserEl.className = 'bc-tac-ind';
    this.laserEl.textContent = 'LASER [L]';

    this.targetsEl = document.createElement('span');
    this.targetsEl.className = 'bc-tac-targets';
    this.targetsEl.textContent = 'TARGETS 0 / 10';

    this.fireModeEl = document.createElement('span');
    this.fireModeEl.className = 'bc-tac-ind bc-on';
    this.fireModeEl.textContent = 'SEMI';

    this.hostilesEl = document.createElement('span');
    this.hostilesEl.className = 'bc-tac-targets';
    this.hostilesEl.textContent = 'HOSTILES 0 / 0';
    const hpWrap = document.createElement('span');
    hpWrap.className = 'bc-hp-tick';
    this.hpFillEl = document.createElement('span');
    this.hpFillEl.className = 'bc-hp-fill';
    hpWrap.appendChild(this.hpFillEl);

    tacStrip.append(
      this.weaponEl,
      this.fireModeEl,
      this.makeSep(),
      this.ammoEl,
      this.makeSep(),
      this.lightEl,
      this.laserEl,
      this.makeSep(),
      this.targetsEl,
      this.makeSep(),
      this.hostilesEl,
      this.makeSep(),
      hpWrap,
    );

    // Combat feedback layers (all pointer-events: none)
    this.vignetteEl = document.createElement('div');
    this.vignetteEl.className = 'bc-vignette';
    this.hitEl = document.createElement('div');
    this.hitEl.className = 'bc-hit';
    for (let k = 0; k < 4; k++) this.hitEl.appendChild(document.createElement('i'));
    this.bloomEl = document.createElement('div');
    this.bloomEl.className = 'bc-bloom';
    this.bloomEl.style.opacity = '0';
    this.dmgWrap = document.createElement('div');
    this.dmgWrap.className = 'bc-dmg-wrap';
    this.killFeedEl = document.createElement('div');
    this.killFeedEl.className = 'bc-killfeed';
    this.deathEl = document.createElement('div');
    this.deathEl.className = 'bc-death';
    const dTitle = document.createElement('div');
    dTitle.className = 'bc-death-title';
    dTitle.textContent = 'DREADCAM // FEED LOST — SIGNAL TERMINATED';
    this.deathSubEl = document.createElement('div');
    this.deathSubEl.className = 'bc-death-sub';
    this.deathSubEl.textContent = 'KIA';
    const dBtn = document.createElement('button');
    dBtn.type = 'button';
    dBtn.textContent = 'RESTART [R]';
    dBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.respawnCb?.();
    });
    this.deathEl.append(dTitle, this.deathSubEl, dBtn);
    window.addEventListener('keydown', this.onKeyDown, true);

    // 3. Top-Left Quick-Access Bar (OPTICS [TAB] + MAP / MODE [ESC] pill)
    this.topLeftBarEl = document.createElement('div');
    this.topLeftBarEl.className = 'bc-top-left-bar';

    this.topLeftBtn = document.createElement('button');
    this.topLeftBtn.type = 'button';
    this.topLeftBtn.className = 'bc-top-left-btn';
    this.topLeftBtn.textContent = 'OPTICS [TAB]';
    this.topLeftBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleSettingsDrawer();
    });

    this.mapModePillBtn = document.createElement('button');
    this.mapModePillBtn.type = 'button';
    this.mapModePillBtn.className = 'bc-top-left-btn bc-map-mode-pill';
    this.mapModePillBtn.textContent = `MAP / MODE [ESC] • ${MAP_LABELS[this.activeMap]} • ${RP_MODE_LABELS[this.activeRpMode]}`;
    this.mapModePillBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('bc-open-briefing'));
    });

    this.topLeftBarEl.append(this.topLeftBtn, this.mapModePillBtn);

    // 3a. Top-Center RP Objective & Tactical Radio Comms Strip
    this.rpStripEl = document.createElement('div');
    this.rpStripEl.className = 'bc-rp-strip';

    const rpHeaderBar = document.createElement('div');
    rpHeaderBar.className = 'bc-rp-header-bar';

    this.rpModeBadgeEl = document.createElement('span');
    this.rpModeBadgeEl.className = 'bc-rp-badge bc-rp-blue';
    this.rpModeBadgeEl.textContent = RP_FACTION_LABELS[this.activeRpMode].blue;

    this.rpObjectiveEl = document.createElement('span');
    this.rpObjectiveEl.className = 'bc-rp-objective';
    this.rpObjectiveEl.textContent = 'CLEAR ALL HOSTILES';

    this.rpScoreEl = document.createElement('span');
    this.rpScoreEl.className = 'bc-rp-score';
    this.rpScoreEl.textContent = 'TASK FORCE 0 — OPFOR 0';

    this.rpWantedHudEl = document.createElement('span');
    this.rpWantedHudEl.className = 'bc-rp-wanted-hud';
    this.rpWantedHudEl.textContent = '';

    this.rpAlarmBadgeEl = document.createElement('span');
    this.rpAlarmBadgeEl.className = 'bc-rp-alarm';
    this.rpAlarmBadgeEl.textContent = '10-90 ALARM';

    rpHeaderBar.append(
      this.rpModeBadgeEl,
      this.makeSep(),
      this.rpObjectiveEl,
      this.makeSep(),
      this.rpScoreEl,
      this.rpWantedHudEl,
      this.rpAlarmBadgeEl,
    );

    this.prisonBannerEl = document.createElement('div');
    this.prisonBannerEl.className = 'bc-prison-banner';
    this.prisonBannerEl.textContent =
      'DREADPORT CORRECTIONAL // SENTENCE 0:00 — FIGHT PAST GUARDS & BREACH GATE OR SERVE TIME';

    this.rpInteractEl = document.createElement('div');
    this.rpInteractEl.className = 'bc-rp-interact';

    this.rpRadioFeedEl = document.createElement('div');
    this.rpRadioFeedEl.className = 'bc-rp-radio-feed';

    this.rpStripEl.append(
      rpHeaderBar,
      this.prisonBannerEl,
      this.rpInteractEl,
      this.rpRadioFeedEl,
    );

    // 3b. Bottom-Right Axon-styled ADS Focus & Optic Quick-Access Pill
    this.adsPillEl = document.createElement('div');
    this.adsPillEl.className = 'bc-ads-pill';
    this.adsPillEl.addEventListener('mousedown', (e) => e.stopPropagation());
    this.adsPillEl.addEventListener('click', (e) => e.stopPropagation());

    this.adsFocusBtn = document.createElement('button');
    this.adsFocusBtn.type = 'button';
    this.adsFocusBtn.className = 'bc-ads-btn';
    this.adsFocusBtn.setAttribute('aria-pressed', 'false');
    const adsDot = document.createElement('span');
    adsDot.className = 'bc-ads-dot';
    this.adsFocusBtn.append(adsDot, document.createTextNode('[V] ADS FOCUS'));
    this.adsFocusBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onToggleFocusAdsCb?.();
    });

    const opticGroup = document.createElement('div');
    opticGroup.className = 'bc-optic-group';

    this.opticCycleBtn = document.createElement('button');
    this.opticCycleBtn.type = 'button';
    this.opticCycleBtn.className = 'bc-optic-cycle-btn';
    this.opticCycleBtn.textContent = `[T] ${OPTIC_LABELS.iron}`;
    this.opticCycleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onCycleOpticCb?.();
    });

    const opticChipsWrap = document.createElement('div');
    opticChipsWrap.className = 'bc-optic-chips';
    const shortLabels: Record<OpticType, string> = {
      iron: 'IRON',
      red_dot: 'DOT',
      holo: 'HOLO',
      scope: '3X',
    };
    for (const optic of OPTIC_ORDER) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `bc-optic-chip${optic === 'iron' ? ' bc-active' : ''}`;
      chip.textContent = shortLabels[optic];
      chip.title = OPTIC_LABELS[optic];
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onSelectOpticCb?.(optic);
      });
      this.opticChips.set(optic, chip);
      opticChipsWrap.appendChild(chip);
    }

    opticGroup.append(this.opticCycleBtn, opticChipsWrap);
    this.adsPillEl.append(this.adsFocusBtn, this.makeSep(), opticGroup);

    // 3c. Axon-styled Tactical Ordnance Strip
    this.ordnanceStripEl = document.createElement('div');
    this.ordnanceStripEl.className = 'bc-ordnance-strip';
    this.ordnanceStripEl.addEventListener('mousedown', (e) => e.stopPropagation());
    this.ordnanceStripEl.addEventListener('click', (e) => e.stopPropagation());

    this.ordFragBtn = document.createElement('button');
    this.ordFragBtn.type = 'button';
    this.ordFragBtn.className = 'bc-ord-btn';
    this.ordFragBtn.textContent = '[G] FRAG ×2';
    this.ordFragBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onFragCb?.();
    });

    this.ordFlashBtn = document.createElement('button');
    this.ordFlashBtn.type = 'button';
    this.ordFlashBtn.className = 'bc-ord-btn';
    this.ordFlashBtn.textContent = '[H] FLASH ×2';
    this.ordFlashBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onFlashCb?.();
    });

    this.ordC4Btn = document.createElement('button');
    this.ordC4Btn.type = 'button';
    this.ordC4Btn.className = 'bc-ord-btn';
    this.ordC4Btn.textContent = '[X] C4 ×2';
    this.ordC4Btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onC4PlantCb?.();
    });

    this.ordDetBtn = document.createElement('button');
    this.ordDetBtn.type = 'button';
    this.ordDetBtn.className = 'bc-ord-btn bc-ord-det-btn';
    this.ordDetBtn.textContent = '[Z] DETONATE (0)';
    this.ordDetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onC4DetonateCb?.();
    });

    this.ordnanceStripEl.append(
      this.ordFragBtn,
      this.ordFlashBtn,
      this.ordC4Btn,
      this.ordDetBtn,
    );

    // 4. Cinematic Pre-Game Title Screen (shown first on launch over live 3D feed)
    this.titleScreenEl = this.buildTitleScreen();

    // 5. Start / Pause Overlay
    this.pauseOverlayEl = this.buildPauseOverlay();

    // 6. Live Optics & Feel Calibration Drawer
    this.drawerEl = this.buildSettingsDrawer();

    this.rootEl.append(
      this.vignetteEl,
      this.axonEl,
      this.rpStripEl,
      this.killFeedEl,
      tacStrip,
      this.bloomEl,
      this.hitEl,
      this.dmgWrap,
      this.topLeftBarEl,
      this.pauseOverlayEl,
      this.drawerEl,
      this.ordnanceStripEl,
      this.adsPillEl,
      this.titleScreenEl,
      this.deathEl,
    );
    this.container.appendChild(this.rootEl);

    this.syncOverlayVisibility();
  }

  public setAdsCallbacks(callbacks: {
    onToggleFocusAds?: () => void;
    onCycleOptic?: () => void;
    onSelectOptic?: (optic: OpticType) => void;
  }): void {
    this.onToggleFocusAdsCb = callbacks.onToggleFocusAds ?? null;
    this.onCycleOpticCb = callbacks.onCycleOptic ?? null;
    this.onSelectOpticCb = callbacks.onSelectOptic ?? null;
  }

  public setOrdnanceCallbacks(callbacks: {
    onFrag?: () => void;
    onFlash?: () => void;
    onC4Plant?: () => void;
    onC4Detonate?: () => void;
  }): void {
    this.onFragCb = callbacks.onFrag ?? null;
    this.onFlashCb = callbacks.onFlash ?? null;
    this.onC4PlantCb = callbacks.onC4Plant ?? null;
    this.onC4DetonateCb = callbacks.onC4Detonate ?? null;
  }

  public updateOrdnance(state: OrdnanceHudState): void {
    if (this.disposed) return;
    const key = `${state.fragCount}|${state.flashCount}|${state.c4Count}|${state.plantedC4Count}`;
    if (key === this.lastOrdnanceKey) return;
    this.lastOrdnanceKey = key;

    this.ordFragBtn.textContent = `[G] FRAG ×${state.fragCount}`;
    this.ordFragBtn.classList.toggle('bc-ord-empty', state.fragCount <= 0);

    this.ordFlashBtn.textContent = `[H] FLASH ×${state.flashCount}`;
    this.ordFlashBtn.classList.toggle('bc-ord-empty', state.flashCount <= 0);

    this.ordC4Btn.textContent = `[X] C4 ×${state.c4Count}`;
    this.ordC4Btn.classList.toggle('bc-ord-empty', state.c4Count <= 0);

    const hasPlanted = state.plantedC4Count > 0;
    this.ordDetBtn.classList.toggle('bc-show', hasPlanted);
    if (hasPlanted) {
      this.ordDetBtn.textContent = `[Z] DETONATE (${state.plantedC4Count})`;
    }
  }

  public setMapChangeCallback(cb: (mapId: MapId) => void): void {
    this.onMapChangeCb = cb;
  }

  public setActiveMap(mapId: MapId): void {
    if (this.disposed) return;
    this.activeMap = mapId;
    this.mapBadgeEl.textContent = `SECTOR // ${MAP_LABELS[mapId]}`;
    for (const entry of this.mapButtons) {
      entry.btn.classList.toggle('bc-active', entry.mapId === mapId);
    }
    this.syncMapModePill();
  }

  public isTitleScreenVisible(): boolean {
    return this.onTitleScreen;
  }

  public dismissTitleScreen(enterFeed = false): void {
    if (this.disposed || !this.onTitleScreen) return;
    this.onTitleScreen = false;
    this.syncOverlayVisibility();
    this.onTitleEnterCb?.();
    if (enterFeed) {
      this.requestFeedLock();
    }
  }

  public setTitleCallbacks(callbacks: {
    onEnter?: () => void;
    onQuickPlayCityRp?: () => void;
    onPairAdaptiveTriggers?: () => Promise<boolean> | void;
    onPlaystyleChange?: (pref: PlaystylePreference) => void;
  }): void {
    this.onTitleEnterCb = callbacks.onEnter ?? null;
    this.onQuickPlayCityRpCb = callbacks.onQuickPlayCityRp ?? null;
    this.onPairAdaptiveTriggersCb = callbacks.onPairAdaptiveTriggers ?? null;
    this.onPlaystyleChangeCb = callbacks.onPlaystyleChange ?? null;
  }

  public setAdaptiveTriggersStatus(connected: boolean, supported = true): void {
    if (this.disposed) return;
    this.adaptiveTriggersConnected = connected;
    this.webHidSupported = supported;
    for (const badge of this.hidStatusBadges) {
      badge.classList.toggle('bc-hid-connected', connected);
      badge.classList.toggle('bc-hid-unsupported', !connected && !supported);
      if (connected) {
        badge.textContent = '● ADAPTIVE TRIGGERS LIVE';
      } else if (!supported) {
        badge.textContent = 'WEBHID UNSUPPORTED';
      } else {
        badge.textContent = 'PAIR VIA WEBHID';
      }
    }
  }

  public setPlaystylePreference(pref: PlaystylePreference, emit = false): void {
    if (this.disposed) return;
    this.activePlaystyle = pref;
    for (const entry of this.playstyleButtons) {
      entry.btn.classList.toggle('bc-active', entry.pref === pref);
    }
    if (emit) {
      this.onPlaystyleChangeCb?.(pref);
    }
  }

  public getPlaystylePreference(): PlaystylePreference {
    return this.activePlaystyle;
  }

  public setCustomizationCallback(cb: (custom: CharacterCustomization) => void): void {
    this.onCustomizationChangeCb = cb;
  }

  public getCustomization(): CharacterCustomization {
    return { ...this.activeCustomization };
  }

  public setRpCareerCallbacks(callbacks: {
    onCreateGang?: (name: string) => void;
    onBuyBusiness?: (bizId: BusinessId) => void;
    onIncorporate?: (name: string) => void;
    onSelectPdRank?: (rank: PdRankId) => void;
  }): void {
    this.onCreateGangCb = callbacks.onCreateGang ?? null;
    this.onBuyBusinessCb = callbacks.onBuyBusiness ?? null;
    this.onIncorporateCb = callbacks.onIncorporate ?? null;
    this.onSelectPdRankCb = callbacks.onSelectPdRank ?? null;
  }

  public setRpCallbacks(callbacks: {
    onModeChange?: (mode: RpModeId) => void;
    onFactionChange?: (faction: RpFaction) => void;
  }): void {
    this.onRpModeChangeCb = callbacks.onModeChange ?? null;
    this.onRpFactionChangeCb = callbacks.onFactionChange ?? null;
  }

  public updateRpState(state: RpHudState): void {
    if (this.disposed) return;
    this.lastRpState = state;

    const modeOrFactionChanged =
      state.mode !== this.activeRpMode || state.faction !== this.activeRpFaction;
    this.activeRpMode = state.mode;
    this.activeRpFaction = state.faction;

    if (modeOrFactionChanged) {
      this.syncRpSelectorButtons();
      this.syncMapModePill();
    }

    const isZombie = state.mode === 'zombie_horde';
    const scoreText = isZombie
      ? `WAVE ${state.zombieWave ?? 1} • ${state.zombiesRemaining ?? 0} LEFT • ${state.zombieKills ?? 0} KILLS`
      : state.mode === 'cops_robbers'
        ? `$${state.cashSecured.toLocaleString()}${state.carryingLoot > 0 ? ` • BAG ×${state.carryingLoot}` : ''}`
        : state.faction === 'blue'
          ? `${state.factionLabel} ${state.blueScore} — ${state.enemyFactionLabel} ${state.redScore}`
          : `${state.enemyFactionLabel} ${state.blueScore} — ${state.factionLabel} ${state.redScore}`;

    const wanted = Math.max(0, Math.min(5, Math.round(state.wantedLevel ?? 0)));
    const inPrison = Boolean(state.inPrison);
    const prisonSec = Math.max(0, Math.ceil(state.prisonTimeRemaining ?? 0));
    const bizList = (state.businessesOwned ?? []).join(',');
    const crimeCount = state.crimesCommitted?.length ?? 0;

    const key = [
      state.mode,
      state.faction,
      state.factionLabel,
      state.objectiveText,
      scoreText,
      state.interactPrompt ?? '',
      state.alarmActive ? '1' : '0',
      String(wanted),
      inPrison ? `P${prisonSec}` : '0',
      state.pdRank ?? '',
      String(state.pdXp ?? 0),
      state.gangName ?? '',
      bizList,
      state.corpName ?? '',
      String(state.passiveIncomePerMin ?? 0),
      String(crimeCount),
    ].join('|');

    if (key === this.lastRpHudKey) return;
    this.lastRpHudKey = key;

    this.rpModeBadgeEl.textContent = state.factionLabel;
    this.rpModeBadgeEl.classList.toggle('bc-rp-zombie', isZombie);
    this.rpModeBadgeEl.classList.toggle('bc-rp-blue', !isZombie && state.faction === 'blue');
    this.rpModeBadgeEl.classList.toggle('bc-rp-red', !isZombie && state.faction === 'red');
    this.rpObjectiveEl.textContent = state.objectiveText;
    this.rpScoreEl.textContent = scoreText;
    this.rpScoreEl.classList.toggle('bc-rp-cash', state.mode === 'cops_robbers');
    this.rpScoreEl.classList.toggle('bc-rp-zombie-score', isZombie);
    this.rpAlarmBadgeEl.classList.toggle('bc-show', state.alarmActive);

    // Wanted Stars HUD indicator
    const showWanted = wanted > 0;
    this.rpWantedHudEl.classList.toggle('bc-show', showWanted);
    if (showWanted) {
      this.rpWantedHudEl.textContent = `${'★'.repeat(wanted)}${'☆'.repeat(5 - wanted)}`;
    }

    // Dreadport Correctional Prison HUD Banner
    this.prisonBannerEl.classList.toggle('bc-show', inPrison);
    if (inPrison) {
      const mm = Math.floor(prisonSec / 60);
      const ss = String(prisonSec % 60).padStart(2, '0');
      this.prisonBannerEl.textContent = `DREADPORT CORRECTIONAL // SENTENCE ${mm}:${ss} — FIGHT PAST GUARDS & BREACH GATE OR SERVE TIME`;
    }

    const hasPrompt = Boolean(state.interactPrompt);
    this.rpInteractEl.classList.toggle('bc-show', hasPrompt);
    if (hasPrompt && state.interactPrompt) {
      this.rpInteractEl.textContent = state.interactPrompt;
    }

    this.syncCareerPanel(state);
  }

  public pushRadioLine(line: RpRadioLine): void {
    if (this.disposed) return;
    const el = document.createElement('div');
    el.className = `bc-rp-radio-line bc-radio-${line.tone}`;
    el.textContent = `${line.sender} // ${line.text}`;
    this.rpRadioFeedEl.appendChild(el);
    while (this.rpRadioFeedEl.children.length > 3) {
      this.rpRadioFeedEl.firstElementChild?.remove();
    }
    window.setTimeout(() => el.classList.add('bc-fade'), 5500);
    window.setTimeout(() => el.remove(), 6200);
  }

  private syncMapModePill(): void {
    this.mapModePillBtn.textContent = `MAP / MODE [ESC] • ${MAP_LABELS[this.activeMap]} • ${RP_MODE_LABELS[this.activeRpMode]}`;
  }

  private syncRpSelectorButtons(): void {
    const labels = RP_FACTION_LABELS[this.activeRpMode];
    const isZombie = this.activeRpMode === 'zombie_horde';
    for (const entry of this.rpModeButtons) {
      entry.btn.classList.toggle('bc-active', entry.mode === this.activeRpMode);
    }
    for (const entry of this.rpFactionButtons) {
      const active = isZombie ? entry.faction === 'blue' : entry.faction === this.activeRpFaction;
      entry.btn.classList.toggle('bc-active', active);
      entry.btn.disabled = isZombie && entry.faction === 'red';
      entry.btn.textContent = entry.faction === 'blue' ? labels.blue : labels.red;
    }
    if (this.lastRpState) {
      this.syncCareerPanel(this.lastRpState);
    }
  }

  public setLightingPreset(preset: BodycamSettings['lightingPreset']): void {
    if (this.disposed) return;
    this.settings.lightingPreset = preset;
    for (const entry of this.lightingPresetButtons) {
      entry.btn.classList.toggle('bc-active', entry.preset === preset);
    }
  }

  public getCallsign(): string {
    const raw = (this.mpCallsignInput?.value ?? this.defaultCallsign).trim().toUpperCase();
    return raw.length > 0 ? raw.slice(0, 14) : this.defaultCallsign;
  }

  public setMultiplayerCallbacks(callbacks: {
    onHostMatch?: (callsign: string) => Promise<void> | void;
    onJoinMatch?: (roomCode: string, callsign: string) => Promise<void> | void;
    onLeaveMatch?: () => void;
    onBotCountChange?: (count: number) => void;
    onFriendlyFireChange?: (enabled: boolean) => void;
  }): void {
    this.onHostMatchCb = callbacks.onHostMatch ?? null;
    this.onJoinMatchCb = callbacks.onJoinMatch ?? null;
    this.onLeaveMatchCb = callbacks.onLeaveMatch ?? null;
    this.onBotCountChangeCb = callbacks.onBotCountChange ?? null;
    this.onFriendlyFireChangeCb = callbacks.onFriendlyFireChange ?? null;
  }

  public setMatchConfig(maxBots: number, friendlyFire: boolean): void {
    if (this.disposed) return;
    this.maxBots = Math.max(0, Math.min(14, Math.round(maxBots)));
    this.friendlyFire = Boolean(friendlyFire);
    if (this.botCountSlider) {
      this.botCountSlider.value = String(this.maxBots);
    }
    if (this.botCountValEl) {
      this.botCountValEl.textContent = String(this.maxBots);
    }
    if (this.pvpCheckbox) {
      this.pvpCheckbox.checked = this.friendlyFire;
    }
  }

  public setMultiplayerStatus(status: NetStatusSnapshot): void {
    if (this.disposed) return;
    const inRoom = status.role !== 'solo';
    const isClient = status.role === 'client';

    // Top-right Axon OSD badge
    this.mpBadgeEl.classList.toggle('bc-mp-live', inRoom && status.connected);
    this.mpBadgeEl.classList.toggle('bc-mp-connecting', inRoom && !status.connected);
    if (!inRoom) {
      this.mpBadgeTextEl.textContent = `LINK // SOLO • ${PLAYSTYLE_LABELS[this.activePlaystyle]}`;
    } else {
      const roleTag = status.role === 'host' ? 'HOST' : 'SQUAD';
      const codePart = status.roomCode ? ` ${status.roomCode}` : '';
      this.mpBadgeTextEl.textContent = `${roleTag}${codePart} (${status.peerCount}P)`;
    }

    // Briefing card status pill
    if (this.mpStatusPillEl) {
      this.mpStatusPillEl.classList.toggle('bc-mp-live', inRoom && status.connected);
      if (inRoom && status.connected) {
        this.mpStatusPillEl.textContent = `${status.role.toUpperCase()} • ${status.peerCount} ONLINE • ${PLAYSTYLE_LABELS[this.activePlaystyle]}`;
      } else {
        this.mpStatusPillEl.textContent = (status.statusText || 'SOLO').toUpperCase();
      }
    }

    // Room code banner
    if (this.mpRoomBannerEl && this.mpRoomCodeEl) {
      const showBanner = inRoom && status.roomCode.length > 0;
      this.mpRoomBannerEl.classList.toggle('bc-show', showBanner);
      if (showBanner) {
        this.mpRoomCodeEl.textContent = status.roomCode;
      }
    }

    if (this.mpHostBtn) this.mpHostBtn.disabled = inRoom;
    if (this.mpJoinBtn) this.mpJoinBtn.disabled = inRoom;
    if (this.mpRoomCodeInput) this.mpRoomCodeInput.disabled = inRoom;
    if (this.mpLeaveBtn) {
      this.mpLeaveBtn.style.display = inRoom ? '' : 'none';
    }

    // Host controls map/lighting/bots/PvP; clients follow host config
    if (this.botCountSlider) this.botCountSlider.disabled = isClient;
    if (this.pvpCheckbox) this.pvpCheckbox.disabled = isClient;
    for (const entry of this.mapButtons) {
      entry.btn.disabled = isClient;
    }
    for (const entry of this.lightingPresetButtons) {
      entry.btn.disabled = isClient;
    }

    if (status.lobbyConfig) {
      this.setMatchConfig(status.lobbyConfig.maxBots, status.lobbyConfig.friendlyFire);
    }
  }

  public update(
    elapsed: number,
    exposure: number,
    weaponState: WeaponState,
    _movementState: MovementState,
    audioLevel: number,
    targetsHit: number,
    totalTargets: number,
    adsState?: AdsRenderState,
  ): void {
    if (this.disposed) return;

    // Live ticking ISO-8601 timestamp (update DOM only when second changes)
    const wholeSec = Math.floor(elapsed);
    if (wholeSec !== this.lastSecondTick) {
      this.lastSecondTick = wholeSec;
      const totalSec = this.baseTimestampSeconds + wholeSec;
      const hh = Math.floor(totalSec / 3600) % 24;
      const mm = Math.floor((totalSec % 3600) / 60);
      const ss = totalSec % 60;
      const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
      const stamp = `2026-12-04 T${pad(hh)}:${pad(mm)}:${pad(ss)} -0800`;
      this.timeEl.textContent = stamp;
      if (this.titleTimeEl) {
        this.titleTimeEl.textContent = stamp;
      }

      // Estimate equivalent sensor ISO from auto-exposure gain
      const isoRaw = Math.round(THREE_CLAMP(exposure * 640, 100, 12800) / 100) * 100;
      this.isoEl.textContent = `ISO ${isoRaw}`;
    }

    // Blinking REC dot (~1 Hz)
    const blinkOn = Math.floor(elapsed * 2) % 2 === 0;
    this.recDotEl.classList.toggle('bc-blink-off', !blinkOn);

    // Reactive audio VU bars
    const clampedAudio = THREE_CLAMP(audioLevel, 0, 1);
    const barCount = this.vuBars.length;
    for (let i = 0; i < barCount; i++) {
      const bar = this.vuBars[i];
      const threshold = (i + 0.5) / barCount;
      const active = clampedAudio >= threshold * 0.65;
      const heightPx = active
        ? Math.min(11, 3 + Math.round(((clampedAudio - threshold * 0.4) / 0.6) * 8))
        : 2;
      bar.style.height = `${Math.max(2, heightPx)}px`;
      if (!active) {
        bar.style.backgroundColor = 'rgba(230, 240, 244, 0.28)';
      } else if (i >= barCount - 1) {
        bar.style.backgroundColor = '#ff4b4b';
      } else if (i >= barCount - 2) {
        bar.style.backgroundColor = '#f5be4f';
      } else {
        bar.style.backgroundColor = '#7cf0a4';
      }
    }

    // Minimal tactical strip
    this.weaponEl.textContent = weaponState.weaponType === 'carbine' ? 'MK18 CQB' : 'G19 GEN5';
    if (weaponState.isReloading) {
      this.ammoEl.textContent = 'RELOADING';
      this.ammoEl.className = 'bc-tac-ammo bc-reloading';
    } else {
      this.ammoEl.textContent = `${weaponState.ammo} / ${weaponState.maxAmmo}`;
      const isLow = weaponState.ammo <= Math.max(2, Math.floor(weaponState.maxAmmo * 0.2));
      this.ammoEl.className = isLow ? 'bc-tac-ammo bc-low' : 'bc-tac-ammo';
    }

    const fm = (weaponState as WeaponState & { fireMode?: string }).fireMode;
    if (fm) this.fireModeEl.textContent = fm.toUpperCase() === 'AUTO' ? 'AUTO' : 'SEMI';

    const adsBlend = adsState?.adsBlend ?? weaponState.adsBlend ?? 0;
    const focusAdsActive = adsState?.focusAdsActive ?? weaponState.focusAdsActive ?? false;
    const opticType: OpticType = adsState?.opticType ?? weaponState.opticType ?? 'iron';

    this.aiming = weaponState.isAiming || adsBlend > 0.12;
    this.bloomEl.style.opacity =
      this.aiming || this.deathVisible || this.onTitleScreen ? '0' : '1';

    if (focusAdsActive !== this.lastFocusAdsActive) {
      this.lastFocusAdsActive = focusAdsActive;
      this.adsFocusBtn.classList.toggle('bc-ads-active', focusAdsActive);
      this.adsFocusBtn.setAttribute('aria-pressed', focusAdsActive ? 'true' : 'false');
    }

    if (opticType !== this.lastOpticType) {
      this.lastOpticType = opticType;
      this.opticCycleBtn.textContent = `[T] ${OPTIC_LABELS[opticType]}`;
      this.opticChips.forEach((chip, id) => {
        chip.classList.toggle('bc-active', id === opticType);
      });
    }

    this.lightEl.classList.toggle('bc-on', weaponState.flashlightOn);
    this.laserEl.classList.toggle('bc-laser-on', weaponState.laserOn);
    this.targetsEl.textContent = `TARGETS ${targetsHit} / ${totalTargets}`;
  }

  public showHitMarker(headshot: boolean, killed: boolean): void {
    if (this.disposed) return;
    this.hitEl.classList.remove('bc-on');
    this.hitEl.classList.toggle('bc-hs', headshot);
    this.hitEl.classList.toggle('bc-kill', killed);
    void this.hitEl.offsetWidth;
    this.hitEl.classList.add('bc-on');
    window.clearTimeout(this.hitTimer);
    this.hitTimer = window.setTimeout(() => this.hitEl.classList.remove('bc-on'), 150);
  }

  /** angleRad: direction to the attacker relative to view; 0 = ahead, +π/2 = right. */
  public showDamageIndicator(angleRad: number): void {
    if (this.disposed) return;
    const el = document.createElement('div');
    el.className = 'bc-dmg';
    el.style.transform = `rotate(${angleRad}rad)`;
    this.dmgWrap.appendChild(el);
    void el.offsetWidth;
    el.classList.add('bc-on');
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('bc-on')));
    window.setTimeout(() => el.remove(), 1300);
  }

  public setPlayerHealth(health: number): void {
    if (this.disposed) return;
    const h = THREE_CLAMP(health, 0, 100);
    this.health = h;
    const frac = h / 100;
    this.vignetteEl.style.opacity = String(h >= 100 ? 0 : Math.min(1, (1 - frac) * 1.3));
    this.rootEl.style.filter = h < 50 ? `saturate(${(0.55 + frac).toFixed(2)})` : '';
    this.hpFillEl.style.width = `${h}%`;
    this.hpFillEl.style.backgroundColor =
      h <= 0 ? '#ff3b3b' : h < 35 ? '#ff5a5a' : 'rgba(230,240,244,.85)';
    this.deathSubEl.style.display = h <= 0 ? '' : 'none';
    if (h <= 0) this.hostilesEl.parentElement?.classList.add('bc-kia');
    else this.hostilesEl.parentElement?.classList.remove('bc-kia');
  }

  public showDeathScreen(visible: boolean, onRespawn: () => void): void {
    if (this.disposed) return;
    this.deathVisible = visible;
    this.respawnCb = visible ? onRespawn : null;
    this.deathEl.classList.toggle('bc-show', visible);
    if (visible) {
      this.bloomEl.style.opacity = '0';
      document.exitPointerLock?.();
    }
  }

  public setEnemyCount(alive: number, total: number): void {
    if (this.disposed) return;
    this.hostilesEl.textContent = `HOSTILES ${alive} / ${total}`;
  }

  public pushKillFeed(text: string): void {
    if (this.disposed) return;
    const line = document.createElement('div');
    line.className = 'bc-kf-line';
    line.textContent = text;
    this.killFeedEl.appendChild(line);
    while (this.killFeedEl.children.length > 5) this.killFeedEl.firstElementChild?.remove();
    window.setTimeout(() => line.classList.add('bc-fade'), 3500);
    window.setTimeout(() => line.remove(), 4200);
  }

  public showCrosshairBloom(radiansOfSpread: number): void {
    if (this.disposed) return;
    this.bloomRad = Math.max(0, radiansOfSpread);
    // Approximate px from angle assuming ~60° vertical FOV on the viewport
    const px = 8 + Math.tan(this.bloomRad) * (window.innerHeight / (2 * Math.tan(Math.PI / 6)));
    const d = Math.min(120, Math.max(8, px));
    this.bloomEl.style.width = `${d}px`;
    this.bloomEl.style.height = `${d}px`;
    this.bloomEl.style.margin = `${-d / 2}px 0 0 ${-d / 2}px`;
  }

  public setPointerLocked(locked: boolean): void {
    if (this.disposed) return;
    this.pointerLocked = locked;
    if (locked && this.onTitleScreen) {
      this.onTitleScreen = false;
    }
    if (locked && this.drawerOpen) {
      this.drawerOpen = false;
    }
    this.syncOverlayVisibility();
  }

  public toggleSettingsDrawer(force?: boolean): void {
    if (this.disposed) return;
    if (this.onTitleScreen) return;
    const next = typeof force === 'boolean' ? force : !this.drawerOpen;
    this.drawerOpen = next;
    if (this.drawerOpen && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.syncOverlayVisibility();
  }

  public isDrawerOpen(): boolean {
    return this.drawerOpen;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.clearTimeout(this.hitTimer);
    this.rootEl.remove();
    if (this.styleEl) {
      this.styleEl.remove();
    }
  }

  private makeSep(): HTMLSpanElement {
    const sep = document.createElement('span');
    sep.className = 'bc-tac-sep';
    return sep;
  }

  private syncOverlayVisibility(): void {
    this.titleScreenEl.classList.toggle('bc-hidden', !this.onTitleScreen);
    if (this.onTitleScreen) {
      this.drawerEl.classList.remove('bc-open');
      this.pauseOverlayEl.classList.add('bc-hidden');
      this.topLeftBtn.classList.add('bc-hidden');
      this.mapModePillBtn.classList.add('bc-hidden');
      return;
    }
    this.drawerEl.classList.toggle('bc-open', this.drawerOpen);
    const showPause = !this.pointerLocked && !this.drawerOpen;
    this.pauseOverlayEl.classList.toggle('bc-hidden', !showPause);
    this.topLeftBtn.classList.toggle('bc-hidden', this.pointerLocked || this.drawerOpen);
    this.mapModePillBtn.classList.toggle('bc-hidden', this.drawerOpen);
  }

  private requestFeedLock(): void {
    this.onTitleScreen = false;
    this.drawerOpen = false;
    this.pointerLocked = true;
    this.syncOverlayVisibility();
    window.dispatchEvent(new CustomEvent('bc-deploy-feed'));
    const target =
      this.container.querySelector('canvas') ??
      document.querySelector('canvas') ??
      this.container;
    if (target && typeof target.requestPointerLock === 'function') {
      try {
        const res = target.requestPointerLock() as unknown as Promise<void> | undefined;
        if (res && typeof res.catch === 'function') {
          res.catch(() => {
            // Pointer lock blocked in iframe; active-feed mode stays engaged
          });
        }
      } catch {
        // Ignore pointer lock rejection; active-feed mode stays engaged
      }
    }
  }

  private emitSettings(): void {
    this.axonEl.classList.toggle('bc-hidden', !this.settings.showOSD);
    this.onSettingsChange({ ...this.settings });
  }

  public setGamepadConnected(connected: boolean, _name?: string): void {
    if (this.disposed || this.gamepadConnected === connected) return;
    this.gamepadConnected = connected;
    this.syncGamepadStatusUI();
  }

  private syncGamepadStatusUI(): void {
    const showStatus = this.settings.inputMode === 'ps5' || this.gamepadConnected;
    for (const el of this.gamepadStatusEls) {
      el.style.display = showStatus ? 'flex' : 'none';
      el.style.alignItems = 'center';
      el.style.gap = '6px';
      el.style.fontSize = '10px';
      el.style.letterSpacing = '0.08em';
      el.style.marginTop = '6px';
      if (this.gamepadConnected) {
        el.style.color = '#7cf0a4';
        el.textContent = '● PS5 DUALSENSE CONNECTED';
      } else {
        el.style.color = 'rgba(245, 190, 79, 0.9)';
        el.textContent = '○ CONNECT PS5 CONTROLLER (USB / BLUETOOTH) & PRESS ANY BUTTON';
      }
    }
  }

  private setInputMode(mode: 'keyboard' | 'ps5'): void {
    this.settings.inputMode = mode;
    for (const entry of this.inputModeButtons) {
      entry.btn.classList.toggle('bc-active', entry.mode === mode);
    }
    this.renderKeybinds();
    this.syncGamepadStatusUI();
    this.emitSettings();
  }

  private createInputModeSelector(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.style.marginBottom = '12px';

    const group = document.createElement('div');
    group.className = 'bc-preset-group';
    group.style.gridTemplateColumns = '1fr 1fr';

    const modes: Array<{ id: 'keyboard' | 'ps5'; label: string }> = [
      { id: 'keyboard', label: 'KEYBOARD & MOUSE' },
      { id: 'ps5', label: 'PS5 CONTROLLER' },
    ];

    for (const m of modes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${this.settings.inputMode === m.id ? ' bc-active' : ''}`;
      btn.textContent = m.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setInputMode(m.id);
      });
      this.inputModeButtons.push({ mode: m.id, btn });
      group.appendChild(btn);
    }

    const pairBtn = document.createElement('button');
    pairBtn.type = 'button';
    pairBtn.className = 'bc-title-btn-hid';
    pairBtn.style.width = '100%';
    pairBtn.style.marginTop = '6px';
    pairBtn.style.padding = '7px 10px';
    pairBtn.style.fontSize = '10px';
    const pairLbl = document.createElement('span');
    pairLbl.textContent = 'PAIR PS5 ADAPTIVE TRIGGERS';
    const hidBadge = document.createElement('span');
    hidBadge.className = 'bc-hid-badge';
    hidBadge.textContent = this.adaptiveTriggersConnected
      ? '● ADAPTIVE TRIGGERS LIVE'
      : !this.webHidSupported
        ? 'WEBHID UNSUPPORTED'
        : 'PAIR VIA WEBHID';
    hidBadge.classList.toggle('bc-hid-connected', this.adaptiveTriggersConnected);
    hidBadge.classList.toggle('bc-hid-unsupported', !this.adaptiveTriggersConnected && !this.webHidSupported);
    this.hidStatusBadges.push(hidBadge);
    pairBtn.append(pairLbl, hidBadge);
    pairBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.onPairAdaptiveTriggersCb?.();
    });

    const status = document.createElement('div');
    this.gamepadStatusEls.push(status);

    wrap.append(group, pairBtn, status);
    this.syncGamepadStatusUI();
    return wrap;
  }

  private createMapSelector(showLabel: boolean): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'bc-briefing-selector-block';

    if (showLabel) {
      const lbl = document.createElement('div');
      lbl.className = 'bc-briefing-selector-label';
      lbl.textContent = 'MAP SELECT';
      wrap.appendChild(lbl);
    }

    const group = document.createElement('div');
    group.className = 'bc-map-group';

    for (const mapId of MAP_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${this.activeMap === mapId ? ' bc-active' : ''}`;
      btn.textContent = MAP_LABELS[mapId];
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.activeMap === mapId) return;
        this.setActiveMap(mapId);
        this.onMapChangeCb?.(mapId);
      });
      this.mapButtons.push({ mapId, btn });
      group.appendChild(btn);
    }

    wrap.appendChild(group);
    return wrap;
  }

  private createLightingSelector(showLabel: boolean): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'bc-briefing-selector-block';

    if (showLabel) {
      const lbl = document.createElement('div');
      lbl.className = 'bc-briefing-selector-label';
      lbl.textContent = 'LIGHTING MODE // DAY / NIGHT';
      wrap.appendChild(lbl);
    }

    const group = document.createElement('div');
    group.className = 'bc-preset-group bc-lighting-group';

    for (const preset of LIGHTING_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${this.settings.lightingPreset === preset.id ? ' bc-active' : ''}`;
      btn.textContent = preset.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.settings.lightingPreset === preset.id) return;
        this.setLightingPreset(preset.id);
        this.emitSettings();
      });
      this.lightingPresetButtons.push({ preset: preset.id, btn });
      group.appendChild(btn);
    }

    wrap.appendChild(group);
    return wrap;
  }

  private createRpModeSelector(showLabel: boolean): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'bc-briefing-selector-block';

    if (showLabel) {
      const lbl = document.createElement('div');
      lbl.className = 'bc-briefing-selector-label';
      lbl.textContent = 'RP MODE';
      wrap.appendChild(lbl);
    }

    const group = document.createElement('div');
    group.className = 'bc-rp-mode-group';

    for (const mode of RP_MODE_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const zombieCls = mode === 'zombie_horde' ? ' bc-rp-zombie-btn' : '';
      btn.className = `bc-preset-btn${zombieCls}${this.activeRpMode === mode ? ' bc-active' : ''}`;
      btn.textContent = RP_MODE_LABELS[mode];
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.activeRpMode === mode) return;
        this.activeRpMode = mode;
        if (mode === 'zombie_horde') {
          this.activeRpFaction = 'blue';
        }
        this.syncRpSelectorButtons();
        this.syncMapModePill();
        this.onRpModeChangeCb?.(mode);
      });
      this.rpModeButtons.push({ mode, btn });
      group.appendChild(btn);
    }

    wrap.appendChild(group);
    return wrap;
  }

  private createRpFactionSelector(showLabel: boolean): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'bc-briefing-selector-block';

    if (showLabel) {
      const lbl = document.createElement('div');
      lbl.className = 'bc-briefing-selector-label';
      lbl.textContent = 'FACTION';
      wrap.appendChild(lbl);
    }

    const group = document.createElement('div');
    group.className = 'bc-rp-faction-group';
    const labels = RP_FACTION_LABELS[this.activeRpMode];

    const factions: Array<{ id: RpFaction; label: string; cls: string }> = [
      { id: 'blue', label: labels.blue, cls: 'bc-faction-blue' },
      { id: 'red', label: labels.red, cls: 'bc-faction-red' },
    ];

    for (const f of factions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn ${f.cls}${this.activeRpFaction === f.id ? ' bc-active' : ''}`;
      btn.textContent = f.label;
      btn.disabled = this.activeRpMode === 'zombie_horde' && f.id === 'red';
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.activeRpMode === 'zombie_horde' && f.id === 'red') return;
        if (this.activeRpFaction === f.id) return;
        this.activeRpFaction = f.id;
        this.syncRpSelectorButtons();
        this.onRpFactionChangeCb?.(f.id);
      });
      this.rpFactionButtons.push({ faction: f.id, btn });
      group.appendChild(btn);
    }

    wrap.appendChild(group);
    return wrap;
  }

  private renderKeybinds(): void {
    if (!this.keybindsEl) return;
    this.keybindsEl.innerHTML = '';
    const bindings: Array<[string, string, boolean?]> =
      this.settings.inputMode === 'ps5'
        ? [
            ['L-STICK', 'Move'],
            ['R-STICK', 'Free-Aim / Look'],
            ['L3', 'Sprint'],
            ['○ / R3', 'Crouch'],
            ['L1 / R1', 'Lean'],
            ['R2', 'Fire'],
            ['L2', 'Half-Pull: Point-Aim | Full Squeeze: Focus ADS', true],
            ['D-LEFT', 'Toggle Focus ADS'],
            ['□', 'Reload'],
            ['△', 'Switch Weapon'],
            ['D-UP', 'Light'],
            ['D-RIGHT', 'Laser'],
            ['D-DOWN', 'Fire Mode'],
            ['PAD / L1+R1', 'Frag Grenade'],
            ['L2 + D-UP', 'Flashbang'],
            ['L2 + D-DOWN', 'Plant C4'],
            ['L2 + D-RIGHT', 'Detonate C4'],
            ['OPTIONS', 'Optics Menu'],
            ['✕ (CROSS)', 'Interact (Grab Loot / Secure / Extract)', true],
            ['SHARE', 'Cycle Optic (Iron / Red Dot / Holo / Scope)', true],
          ]
        : [
            ['WASD', 'Move'],
            ['SHIFT', 'Sprint'],
            ['C / CTRL', 'Crouch'],
            ['Q / E', 'Lean'],
            ['LMB', 'Fire'],
            ['RMB', 'Point-Aim'],
            ['V', 'Toggle Focus ADS'],
            ['R', 'Reload'],
            ['B', 'Fire Mode'],
            ['F', 'Light'],
            ['L', 'Laser'],
            ['1 / 2', 'Weapon'],
            ['G', 'Frag Grenade'],
            ['H', 'Flashbang'],
            ['X', 'Plant C4'],
            ['Z', 'Detonate C4'],
            ['TAB', 'Optics Settings'],
            ['ESC', 'Pause Feed'],
            ['SPACE', 'Interact (Grab Loot / Secure / Extract)', true],
            ['T', 'Cycle Optic (Iron / Red Dot / Holo / Scope)', true],
          ];

    for (const [key, label, wide] of bindings) {
      const item = document.createElement('div');
      item.className = wide ? 'bc-kb-item bc-kb-wide' : 'bc-kb-item';
      const kbd = document.createElement('span');
      kbd.className = 'bc-kb-key';
      kbd.textContent = key;
      const txt = document.createElement('span');
      txt.textContent = label;
      item.append(kbd, txt);
      this.keybindsEl.appendChild(item);
    }
  }

  private createMultiplayerPanel(): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'bc-mp-panel';

    const header = document.createElement('div');
    header.className = 'bc-mp-header';

    const lbl = document.createElement('div');
    lbl.className = 'bc-briefing-selector-label';
    lbl.style.marginBottom = '0';
    lbl.textContent = 'ONLINE MULTIPLAYER // SQUAD & BOTS';

    const statusPill = document.createElement('span');
    statusPill.className = 'bc-mp-status-pill';
    statusPill.textContent = 'SOLO';
    this.mpStatusPillEl = statusPill;

    header.append(lbl, statusPill);

    const stopKeyLeak = (e: KeyboardEvent): void => {
      e.stopPropagation();
    };

    // Row 1: Callsign + Host Match + Leave
    const row1 = document.createElement('div');
    row1.className = 'bc-mp-row';

    const callsignInput = document.createElement('input');
    callsignInput.type = 'text';
    callsignInput.className = 'bc-mp-input';
    callsignInput.maxLength = 14;
    callsignInput.value = this.defaultCallsign;
    callsignInput.placeholder = 'CALLSIGN (OP-01)';
    callsignInput.addEventListener('keydown', stopKeyLeak);
    callsignInput.addEventListener('keyup', stopKeyLeak);
    this.mpCallsignInput = callsignInput;

    const hostBtn = document.createElement('button');
    hostBtn.type = 'button';
    hostBtn.className = 'bc-mp-btn bc-mp-btn-accent';
    hostBtn.textContent = 'HOST MATCH';
    hostBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.onHostMatchCb?.(this.getCallsign());
    });
    this.mpHostBtn = hostBtn;

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'bc-mp-btn bc-mp-btn-danger';
    leaveBtn.textContent = 'LEAVE';
    leaveBtn.style.display = 'none';
    leaveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onLeaveMatchCb?.();
    });
    this.mpLeaveBtn = leaveBtn;

    row1.append(callsignInput, hostBtn, leaveBtn);

    // Room code banner (shown when hosting or joined)
    const banner = document.createElement('div');
    banner.className = 'bc-mp-room-banner';
    const roomLabel = document.createElement('span');
    roomLabel.textContent = 'ROOM CODE: ';
    const roomCodeSpan = document.createElement('span');
    roomCodeSpan.className = 'bc-mp-room-code';
    roomCodeSpan.textContent = 'DREAD-0000';
    roomLabel.appendChild(roomCodeSpan);
    this.mpRoomCodeEl = roomCodeSpan;

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'bc-mp-btn';
    copyBtn.textContent = 'COPY CODE';
    copyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const code = this.mpRoomCodeEl?.textContent ?? '';
      if (!code) return;
      navigator.clipboard?.writeText(code).catch(() => {});
      copyBtn.textContent = 'COPIED';
      window.setTimeout(() => {
        if (!this.disposed) copyBtn.textContent = 'COPY CODE';
      }, 1400);
    });
    this.mpCopyBtn = copyBtn;
    banner.append(roomLabel, copyBtn);
    this.mpRoomBannerEl = banner;

    // Row 2: Join Room Code + Join button
    const row2 = document.createElement('div');
    row2.className = 'bc-mp-row';

    const roomInput = document.createElement('input');
    roomInput.type = 'text';
    roomInput.className = 'bc-mp-input';
    roomInput.maxLength = 16;
    roomInput.placeholder = 'JOIN CODE (E.G. DREAD-7K4P)';
    roomInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const code = roomInput.value.trim().toUpperCase();
        if (code) void this.onJoinMatchCb?.(code, this.getCallsign());
      }
    });
    roomInput.addEventListener('keyup', stopKeyLeak);
    this.mpRoomCodeInput = roomInput;

    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.className = 'bc-mp-btn';
    joinBtn.textContent = 'JOIN MATCH';
    joinBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const code = roomInput.value.trim().toUpperCase();
      if (code) {
        void this.onJoinMatchCb?.(code, this.getCallsign());
      }
    });
    this.mpJoinBtn = joinBtn;

    row2.append(roomInput, joinBtn);

    // Row 3: Bot Count Slider (0..14) + Friendly Fire / PvP Toggle
    const matchRow = document.createElement('div');
    matchRow.className = 'bc-match-controls';

    const sliderWrap = document.createElement('div');
    sliderWrap.className = 'bc-bot-slider-wrap';

    const sliderHead = document.createElement('div');
    sliderHead.className = 'bc-bot-slider-head';
    const botLbl = document.createElement('span');
    botLbl.textContent = 'HOSTILE BOTS';
    const botVal = document.createElement('span');
    botVal.className = 'bc-control-val';
    botVal.textContent = String(this.maxBots);
    this.botCountValEl = botVal;
    sliderHead.append(botLbl, botVal);

    const botSlider = document.createElement('input');
    botSlider.type = 'range';
    botSlider.className = 'bc-slider';
    botSlider.min = '0';
    botSlider.max = '14';
    botSlider.step = '1';
    botSlider.value = String(this.maxBots);
    botSlider.addEventListener('input', () => {
      const count = parseInt(botSlider.value, 10);
      this.maxBots = count;
      botVal.textContent = String(count);
      this.onBotCountChangeCb?.(count);
    });
    this.botCountSlider = botSlider;
    sliderWrap.append(sliderHead, botSlider);

    const pvpLabel = document.createElement('label');
    pvpLabel.className = 'bc-pvp-toggle';
    const pvpCheck = document.createElement('input');
    pvpCheck.type = 'checkbox';
    pvpCheck.checked = this.friendlyFire;
    pvpCheck.addEventListener('change', () => {
      this.friendlyFire = pvpCheck.checked;
      this.onFriendlyFireChangeCb?.(this.friendlyFire);
    });
    this.pvpCheckbox = pvpCheck;
    const pvpTxt = document.createElement('span');
    pvpTxt.textContent = 'FRIENDLY FIRE / PVP';
    pvpLabel.append(pvpCheck, pvpTxt);

    matchRow.append(sliderWrap, pvpLabel);

    const playstyleBar = this.createPlaystyleBar('MATCHMAKING PLAYSTYLE');
    playstyleBar.style.marginTop = '8px';

    panel.append(header, row1, banner, row2, matchRow, playstyleBar);
    return panel;
  }

  private createPlaystyleBar(labelText: string): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'bc-playstyle-block';

    const lbl = document.createElement('div');
    lbl.className = 'bc-briefing-selector-label';
    lbl.style.marginBottom = '0';
    lbl.textContent = labelText;

    const bar = document.createElement('div');
    bar.className = 'bc-playstyle-bar';

    for (const pref of PLAYSTYLE_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-playstyle-pill${this.activePlaystyle === pref ? ' bc-active' : ''}`;
      btn.textContent = PLAYSTYLE_LABELS[pref];
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setPlaystylePreference(pref, true);
      });
      this.playstyleButtons.push({ pref, btn });
      bar.appendChild(btn);
    }

    wrap.append(lbl, bar);
    return wrap;
  }

  private buildTitleScreen(): HTMLDivElement {
    const screen = document.createElement('div');
    screen.className = 'bc-title-screen';
    screen.addEventListener('mousedown', (e) => e.stopPropagation());
    screen.addEventListener('click', (e) => e.stopPropagation());

    const panel = document.createElement('div');
    panel.className = 'bc-title-panel';

    // Live Axon telemetry stamp
    const telemetry = document.createElement('div');
    telemetry.className = 'bc-title-telemetry';

    const livePill = document.createElement('span');
    livePill.className = 'bc-title-live-pill';
    const liveDot = document.createElement('span');
    liveDot.className = 'bc-title-live-dot';
    livePill.append(liveDot, document.createTextNode('AXON B4 // LIVE FEED'));

    const timeSpan = document.createElement('span');
    timeSpan.textContent = '2026-12-04 T10:37:15 -0800';
    this.titleTimeEl = timeSpan;

    telemetry.append(livePill, timeSpan);

    // Logo & tagline
    const logoWrap = document.createElement('div');
    logoWrap.className = 'bc-title-logo-wrap';

    const logo = document.createElement('h1');
    logo.className = 'bc-title-logo';
    logo.textContent = 'DREADCAM';

    const tagline = document.createElement('div');
    tagline.className = 'bc-title-tagline';
    tagline.textContent = 'OPEN-WORLD BODYCAM RP & TACTICAL COMBAT';

    logoWrap.append(logo, tagline);

    // Primary Actions
    const actions = document.createElement('div');
    actions.className = 'bc-title-actions';

    const enterBtn = document.createElement('button');
    enterBtn.type = 'button';
    enterBtn.className = 'bc-title-btn-enter';
    enterBtn.innerHTML = '<span>ENTER DREADCAM</span><span>→</span>';
    enterBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.dismissTitleScreen(false);
    });

    const quickPlayBtn = document.createElement('button');
    quickPlayBtn.type = 'button';
    quickPlayBtn.className = 'bc-title-btn-quick';
    quickPlayBtn.innerHTML = '<span>QUICK PLAY: DREADPORT CITY RP</span><span>COPS &amp; ROBBERS</span>';
    quickPlayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onQuickPlayCityRpCb?.();
      this.dismissTitleScreen(true);
    });

    const pairBtn = document.createElement('button');
    pairBtn.type = 'button';
    pairBtn.className = 'bc-title-btn-hid';
    const pairLabel = document.createElement('span');
    pairLabel.textContent = 'PAIR PS5 ADAPTIVE TRIGGERS';
    const hidBadge = document.createElement('span');
    hidBadge.className = 'bc-hid-badge';
    hidBadge.textContent = 'PAIR VIA WEBHID';
    this.hidStatusBadges.push(hidBadge);
    pairBtn.append(pairLabel, hidBadge);
    pairBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.onPairAdaptiveTriggersCb?.();
    });

    actions.append(enterBtn, quickPlayBtn, pairBtn);

    // Compact Arc Raiders-style Playstyle Matchmaking pill bar
    const playstyle = this.createPlaystyleBar('PLAYSTYLE MATCHMAKING');

    panel.append(telemetry, logoWrap, actions, playstyle);
    screen.appendChild(panel);
    return screen;
  }

  private createCustomizationPanel(): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'bc-rp-hub-panel';

    const header = document.createElement('div');
    header.className = 'bc-rp-hub-header';
    const lbl = document.createElement('div');
    lbl.className = 'bc-briefing-selector-label';
    lbl.style.marginBottom = '0';
    lbl.textContent = 'OPERATOR CUSTOMIZATION // SLEEVES & INK';
    header.appendChild(lbl);

    const emitCustom = (): void => {
      for (const entry of this.outfitButtons) {
        entry.btn.classList.toggle('bc-active', entry.id === this.activeCustomization.outfit);
      }
      for (const entry of this.paletteButtons) {
        entry.btn.classList.toggle('bc-active', entry.id === this.activeCustomization.palette);
      }
      for (const entry of this.tattooButtons) {
        entry.btn.classList.toggle('bc-active', entry.id === this.activeCustomization.tattoo);
      }
      this.onCustomizationChangeCb?.({ ...this.activeCustomization });
    };

    // Outfit row
    const outfitRow = document.createElement('div');
    outfitRow.className = 'bc-custom-row';
    const outfitLbl = document.createElement('span');
    outfitLbl.className = 'bc-custom-label';
    outfitLbl.textContent = 'OUTFIT';
    const outfitPills = document.createElement('div');
    outfitPills.className = 'bc-custom-pills';
    for (const opt of OUTFIT_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${this.activeCustomization.outfit === opt.id ? ' bc-active' : ''}`;
      btn.textContent = opt.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.activeCustomization.outfit = opt.id;
        emitCustom();
      });
      this.outfitButtons.push({ id: opt.id, btn });
      outfitPills.appendChild(btn);
    }
    outfitRow.append(outfitLbl, outfitPills);

    // Palette row
    const palRow = document.createElement('div');
    palRow.className = 'bc-custom-row';
    const palLbl = document.createElement('span');
    palLbl.className = 'bc-custom-label';
    palLbl.textContent = 'PALETTE';
    const palPills = document.createElement('div');
    palPills.className = 'bc-custom-pills';
    for (const opt of PALETTE_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${this.activeCustomization.palette === opt.id ? ' bc-active' : ''}`;
      const dot = document.createElement('span');
      dot.className = 'bc-swatch-dot';
      dot.style.backgroundColor = opt.hex;
      btn.append(dot, document.createTextNode(opt.label));
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.activeCustomization.palette = opt.id;
        emitCustom();
      });
      this.paletteButtons.push({ id: opt.id, btn });
      palPills.appendChild(btn);
    }
    palRow.append(palLbl, palPills);

    // Tattoos row
    const tatRow = document.createElement('div');
    tatRow.className = 'bc-custom-row';
    const tatLbl = document.createElement('span');
    tatLbl.className = 'bc-custom-label';
    tatLbl.textContent = 'TATTOOS';
    const tatPills = document.createElement('div');
    tatPills.className = 'bc-custom-pills';
    for (const opt of TATTOO_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${this.activeCustomization.tattoo === opt.id ? ' bc-active' : ''}`;
      btn.textContent = opt.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.activeCustomization.tattoo = opt.id;
        emitCustom();
      });
      this.tattooButtons.push({ id: opt.id, btn });
      tatPills.appendChild(btn);
    }
    tatRow.append(tatLbl, tatPills);

    panel.append(header, outfitRow, palRow, tatRow);
    return panel;
  }

  private createRpCareerPanel(): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'bc-rp-hub-panel';

    const header = document.createElement('div');
    header.className = 'bc-rp-hub-header';
    const lbl = document.createElement('div');
    lbl.className = 'bc-briefing-selector-label';
    lbl.style.marginBottom = '0';
    lbl.textContent = 'DREADPORT RP CAREER // CRIMINAL EMPIRE & PD DIVISION';
    header.appendChild(lbl);

    // Criminal Empire view
    const crimWrap = document.createElement('div');
    this.careerCriminalWrapEl = crimWrap;

    const stats = document.createElement('div');
    stats.className = 'bc-career-stats';
    stats.textContent = 'WANTED: ☆☆☆☆☆ • CASH: $0 • CRIMES: 0';
    this.careerStatsEl = stats;

    const actions = document.createElement('div');
    actions.className = 'bc-career-actions';

    const gangBtn = document.createElement('button');
    gangBtn.type = 'button';
    gangBtn.className = 'bc-preset-btn';
    gangBtn.textContent = 'CREATE GANG ($25K)';
    gangBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onCreateGangCb?.(`${this.getCallsign()} SYNDICATE`);
    });
    this.careerGangBtn = gangBtn;
    actions.appendChild(gangBtn);

    for (const biz of BUSINESS_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bc-preset-btn';
      btn.textContent = `BUY ${biz.label} (${biz.cost})`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onBuyBusinessCb?.(biz.id);
      });
      this.careerBizBtns.set(biz.id, btn);
      actions.appendChild(btn);
    }

    const corpBtn = document.createElement('button');
    corpBtn.type = 'button';
    corpBtn.className = 'bc-preset-btn';
    corpBtn.textContent = 'FORM CORP ($350K)';
    corpBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onIncorporateCb?.(`${this.getCallsign()} HOLDINGS LLC`);
    });
    this.careerCorpBtn = corpBtn;
    actions.appendChild(corpBtn);

    crimWrap.append(stats, actions);

    // Police Career view
    const pdWrap = document.createElement('div');
    this.careerPdWrapEl = pdWrap;

    const pdStats = document.createElement('div');
    pdStats.className = 'bc-career-stats';
    pdStats.textContent = 'PD DIVISION: STREET PATROL • XP: 0';
    this.pdRankStatsEl = pdStats;

    const pdGrid = document.createElement('div');
    pdGrid.className = 'bc-pd-ranks-grid';

    for (const rank of PD_RANK_ORDER) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${rank === 'street_patrol' ? ' bc-active' : ''}`;
      btn.textContent = PD_RANK_LABELS[rank];
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onSelectPdRankCb?.(rank);
      });
      this.pdRankButtons.push({ rank, btn });
      pdGrid.appendChild(btn);
    }

    pdWrap.append(pdStats, pdGrid);
    panel.append(header, crimWrap, pdWrap);
    return panel;
  }

  private syncCareerPanel(state: RpHudState): void {
    const isCriminal = state.faction === 'red';
    if (this.careerCriminalWrapEl) {
      this.careerCriminalWrapEl.style.display = isCriminal ? '' : 'none';
    }
    if (this.careerPdWrapEl) {
      this.careerPdWrapEl.style.display = isCriminal ? 'none' : '';
    }

    // Criminal stats & enterprise buttons
    if (this.careerStatsEl) {
      const wanted = Math.max(0, Math.min(5, Math.round(state.wantedLevel ?? 0)));
      const stars = `${'★'.repeat(wanted)}${'☆'.repeat(5 - wanted)}`;
      const crimes = state.crimesCommitted ?? [];
      const recentCrime = crimes.length > 0 ? crimes[crimes.length - 1] : 'CLEAN RECORD';
      const passive = state.passiveIncomePerMin ? ` • +$${state.passiveIncomePerMin.toLocaleString()}/MIN` : '';
      this.careerStatsEl.innerHTML = '';
      const starSpan = document.createElement('span');
      starSpan.className = 'bc-wanted-stars';
      starSpan.textContent = `WANTED ${stars}`;
      const infoSpan = document.createElement('span');
      infoSpan.textContent = `CASH $${state.cashSecured.toLocaleString()}${passive} • RECORD: ${crimes.length} (${recentCrime})`;
      this.careerStatsEl.append(starSpan, infoSpan);
    }

    if (this.careerGangBtn) {
      const hasGang = Boolean(state.gangName);
      this.careerGangBtn.classList.toggle('bc-owned', hasGang);
      this.careerGangBtn.textContent = hasGang ? `GANG: ${state.gangName}` : 'CREATE GANG ($25K)';
    }

    const ownedSet = new Set(state.businessesOwned ?? []);
    for (const biz of BUSINESS_OPTIONS) {
      const btn = this.careerBizBtns.get(biz.id);
      if (!btn) continue;
      const owned = ownedSet.has(biz.id);
      btn.classList.toggle('bc-owned', owned);
      btn.textContent = owned ? `${biz.label} (OWNED)` : `BUY ${biz.label} (${biz.cost})`;
    }

    if (this.careerCorpBtn) {
      const hasCorp = Boolean(state.corpName);
      this.careerCorpBtn.classList.toggle('bc-owned', hasCorp);
      this.careerCorpBtn.textContent = hasCorp ? `CORP: ${state.corpName}` : 'FORM CORP ($350K)';
    }

    // PD Division stats & rank selector
    const activeRank: PdRankId = state.pdRank ?? 'street_patrol';
    if (this.pdRankStatsEl) {
      this.pdRankStatsEl.textContent = `PD DIVISION: ${PD_RANK_LABELS[activeRank]} • PD XP: ${state.pdXp ?? 0}`;
    }
    for (const entry of this.pdRankButtons) {
      entry.btn.classList.toggle('bc-active', entry.rank === activeRank);
    }
  }

  private buildPauseOverlay(): HTMLDivElement {
    const overlay = document.createElement('div');
    overlay.className = 'bc-pause-overlay';
    overlay.addEventListener('mousedown', (e) => e.stopPropagation());

    const card = document.createElement('div');
    card.className = 'bc-briefing-card';

    const kicker = document.createElement('div');
    kicker.className = 'bc-briefing-kicker';
    kicker.textContent = 'DREADCAM // AXON-CLASS CHEST-MOUNTED CMOS FEED';

    const title = document.createElement('h1');
    title.className = 'bc-briefing-title';
    title.textContent = 'DREADCAM // TACTICAL BODYCAM SIM';

    const mapSelector = this.createMapSelector(true);
    const lightingSelector = this.createLightingSelector(true);
    const rpModeSelector = this.createRpModeSelector(true);
    const rpFactionSelector = this.createRpFactionSelector(true);
    const careerPanel = this.createRpCareerPanel();
    const customPanel = this.createCustomizationPanel();
    const inputSelector = this.createInputModeSelector();
    const mpPanel = this.createMultiplayerPanel();

    const keybinds = document.createElement('div');
    keybinds.className = 'bc-keybinds';
    this.keybindsEl = keybinds;
    this.renderKeybinds();

    const actions = document.createElement('div');
    actions.className = 'bc-briefing-actions bc-briefing-actions-top';

    const deployBtn = document.createElement('button');
    deployBtn.type = 'button';
    deployBtn.className = 'bc-btn-primary';
    deployBtn.textContent = 'DEPLOY / RESUME FEED';
    deployBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.requestFeedLock();
    });

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'bc-btn-secondary';
    settingsBtn.textContent = 'OPTICS [TAB]';
    settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleSettingsDrawer(true);
    });

    actions.append(deployBtn, settingsBtn);
    card.append(
      kicker,
      title,
      mapSelector,
      lightingSelector,
      rpModeSelector,
      rpFactionSelector,
      actions,
      careerPanel,
      customPanel,
      inputSelector,
      mpPanel,
      keybinds,
    );
    overlay.appendChild(card);

    return overlay;
  }

  private buildSettingsDrawer(): HTMLDivElement {
    const drawer = document.createElement('div');
    drawer.className = 'bc-drawer';
    drawer.addEventListener('mousedown', (e) => e.stopPropagation());
    drawer.addEventListener('click', (e) => e.stopPropagation());

    const header = document.createElement('div');
    header.className = 'bc-drawer-header';

    const title = document.createElement('div');
    title.className = 'bc-drawer-title';
    title.textContent = 'DREADCAM // OPTICS & CALIBRATION';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bc-drawer-close';
    closeBtn.textContent = 'CLOSE [TAB]';
    closeBtn.addEventListener('click', () => this.toggleSettingsDrawer(false));

    header.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'bc-drawer-body';

    // Section 0a: Map Select (hot-swap anytime)
    body.appendChild(this.makeSectionLabel('MAP SELECT'));
    body.appendChild(this.createMapSelector(false));

    // Section 0b: Lighting Mode (Day / Night)
    body.appendChild(this.makeSectionLabel('LIGHTING MODE // DAY / NIGHT'));
    body.appendChild(this.createLightingSelector(false));

    // Section 0c: RP Mode & Faction
    body.appendChild(this.makeSectionLabel('RP MODE'));
    body.appendChild(this.createRpModeSelector(false));
    body.appendChild(this.makeSectionLabel('FACTION'));
    body.appendChild(this.createRpFactionSelector(false));

    // Section 0d: Input Device (Keyboard & Mouse vs PS5 Controller)
    body.appendChild(this.makeSectionLabel('INPUT DEVICE'));
    body.appendChild(this.createInputModeSelector());

    // Section 1: Optics & CMOS Sensor
    body.appendChild(this.makeSectionLabel('OPTICS & CMOS SENSOR'));
    for (const cfg of OPTICS_SLIDERS) {
      body.appendChild(this.makeSliderControl(cfg));
    }

    // Section 2: Movement, Feel & Audio
    body.appendChild(this.makeSectionLabel('MOVEMENT, FEEL & AUDIO'));
    for (const cfg of FEEL_SLIDERS) {
      body.appendChild(this.makeSliderControl(cfg));
    }

    body.appendChild(this.makeToggleControl('micClipping', 'Authentic Mic Clipping'));
    body.appendChild(this.makeToggleControl('showOSD', 'Axon Timestamp & OSD'));

    // Drawer Footer
    const footer = document.createElement('div');
    footer.className = 'bc-drawer-footer';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'bc-btn-secondary';
    resetBtn.textContent = 'RESET TARGETS';
    resetBtn.addEventListener('click', () => {
      this.onResetTargets();
    });

    const resumeBtn = document.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'bc-btn-primary';
    resumeBtn.textContent = 'RESUME FEED';
    resumeBtn.addEventListener('click', () => {
      this.requestFeedLock();
    });

    footer.append(resetBtn, resumeBtn);
    drawer.append(header, body, footer);

    return drawer;
  }

  private makeSectionLabel(text: string): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'bc-section-label';
    el.textContent = text;
    return el;
  }

  private makeSliderControl(cfg: SliderConfig): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'bc-control';

    const row = document.createElement('div');
    row.className = 'bc-control-row';

    const label = document.createElement('span');
    label.textContent = cfg.label;

    const currentVal = this.settings[cfg.key] as number;
    const formatVal = cfg.format ?? ((v: number) => v.toFixed(2));

    const valEl = document.createElement('span');
    valEl.className = 'bc-control-val';
    valEl.textContent = formatVal(currentVal);

    row.append(label, valEl);

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'bc-slider';
    input.min = String(cfg.min);
    input.max = String(cfg.max);
    input.step = String(cfg.step);
    input.value = String(currentVal);

    input.addEventListener('input', () => {
      const num = parseFloat(input.value);
      (this.settings[cfg.key] as number) = num;
      valEl.textContent = formatVal(num);
      this.emitSettings();
    });

    wrap.append(row, input);
    return wrap;
  }

  private makeToggleControl(key: 'micClipping' | 'showOSD', labelText: string): HTMLLabelElement {
    const row = document.createElement('label');
    row.className = 'bc-toggle-row';

    const span = document.createElement('span');
    span.textContent = labelText;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = this.settings[key];
    checkbox.addEventListener('change', () => {
      this.settings[key] = checkbox.checked;
      this.emitSettings();
    });

    row.append(span, checkbox);
    return row;
  }
}

function THREE_CLAMP(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
