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
  type PrisonOutfitId,
  type PropertyId,
  type RpArcPath,
  type RpFaction,
  type RpHudState,
  type RpModeId,
  type RpRadioLine,
  type TattooStyleId,
  type VehicleAssetId,
} from '../types/rp';
import type { AmmoTypeId, GunPartSlot, ItemRarity } from '../types/weapons';
import type { GunsmithSystem } from '../combat/GunsmithSystem';
import type { DialogueLineEvent } from '../combat/NpcDialogueSystem';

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

const ARC_PATH_OPTIONS: Array<{ id: RpArcPath; label: string; cls: string }> = [
  { id: 'civilian', label: 'CIVILIAN (PEACEFUL)', cls: 'bc-arc-peaceful' },
  { id: 'criminal', label: 'CRIMINAL ARC', cls: 'bc-arc-criminal' },
  { id: 'pd', label: 'METRO PD', cls: 'bc-arc-pd' },
];

const PRISON_OUTFIT_OPTIONS: Array<{ id: PrisonOutfitId; label: string }> = [
  { id: 'orange_white_tee', label: 'ORANGE + WHITE TEE' },
  { id: 'orange_tank', label: 'ORANGE + TANK TOP' },
  { id: 'orange_shirtless', label: 'ORANGE + SHIRTLESS' },
];

const PROPERTY_OPTIONS: Array<{ id: PropertyId; label: string; cost: string }> = [
  { id: 'studio_safehouse', label: 'STUDIO', cost: '$90K' },
  { id: 'downtown_condo', label: 'CONDO', cost: '$220K' },
  { id: 'hillside_house', label: 'HOUSE', cost: '$450K' },
  { id: 'penthouse_hq', label: 'PENTHOUSE', cost: '$950K' },
];

const VEHICLE_OPTIONS: Array<{ id: VehicleAssetId; label: string; cost: string }> = [
  { id: 'street_sedan', label: 'SEDAN', cost: '$28K' },
  { id: 'armored_suv', label: 'ARMORED SUV', cost: '$115K' },
  { id: 'super_coupe', label: 'SUPER COUPE', cost: '$280K' },
  { id: 'tactical_chopper', label: 'CHOPPER', cost: '$650K' },
  { id: 'stealth_vtol', label: 'STEALTH VTOL', cost: '$1.2M' },
];

const GUNSMITH_SLOT_ORDER: readonly GunPartSlot[] = [
  'barrel',
  'bcg',
  'charging_handle',
  'trigger',
  'muzzle',
  'magazine',
];

const GUNSMITH_SLOT_LABELS: Record<GunPartSlot, string> = {
  barrel: 'BARREL',
  bcg: 'BCG / BOLT',
  charging_handle: 'CHARGING HANDLE',
  trigger: 'TRIGGER GROUP',
  muzzle: 'MUZZLE DEVICE',
  magazine: 'MAGAZINE',
};

const RARITY_LABELS: Record<ItemRarity, string> = {
  common: 'COMMON',
  uncommon: 'UNCOMMON',
  rare: 'RARE',
  ultra_rare: 'ULTRA-RARE',
  legendary: 'LEGENDARY',
};

export type MenuWindowId = 'rp' | 'zombie' | 'combat' | 'multiplayer' | 'controls';

const MENU_WINDOW_META: Record<MenuWindowId, { kicker: string; title: string }> = {
  rp: {
    kicker: 'OPEN-WORLD RP // DREADPORT CITY',
    title: 'COPS & ROBBERS // RP SETUP',
  },
  zombie: {
    kicker: 'SURVIVAL PROTOCOL // INFECTED OUTBREAK',
    title: 'ZOMBIE HORDE // DEPLOYMENT',
  },
  combat: {
    kicker: 'TACTICAL OPERATIONS // CQB & FORCE-ON-FORCE',
    title: 'TACTICAL COMBAT // LOADOUT',
  },
  multiplayer: {
    kicker: 'WEBRTC SQUAD LINK // CO-OP & PVP',
    title: 'ONLINE MULTIPLAYER // LOBBY',
  },
  controls: {
    kicker: 'INPUT & HARDWARE // KB+M • PS5 • TOUCH',
    title: 'CONTROLS & KEYBINDS',
  },
};

const COMBAT_MODE_ORDER: readonly RpModeId[] = [
  'tactical_clear',
  'swat_vs_swat',
  'soldier_vs_soldier',
];

const ZOMBIE_MAP_ORDER: readonly MapId[] = ['forest', 'city', 'hotel', 'warehouse'];

export interface QuickTogglesState {
  photorealOptics: boolean;
  lightingPreset: BodycamSettings['lightingPreset'];
  minimalHud: boolean;
  flashlightOn: boolean;
  laserOn: boolean;
  opticType: OpticType;
  fireMode: 'auto' | 'semi';
  touchControlsOn: boolean;
  audioMuted: boolean;
  ambienceOn: boolean;
}

export interface QuickToggleCallbacks {
  onOpenDeploy?: () => void;
  onTogglePhotoreal?: (enabled: boolean) => void;
  onSelectLighting?: (preset: BodycamSettings['lightingPreset']) => void;
  onToggleMinimalHud?: (minimal: boolean) => void;
  onToggleFlashlight?: () => void;
  onToggleLaser?: () => void;
  onSelectOptic?: (optic: OpticType) => void;
  onToggleFireMode?: () => void;
  onOpenGunsmith?: () => void;
  onOpenControls?: () => void;
  onToggleTouchControls?: (enabled: boolean) => void;
  onToggleAudioMute?: (muted: boolean) => void;
  onToggleAmbience?: (enabled: boolean) => void;
  onOpenTitle?: () => void;
  onTogglesDrawerChange?: (open: boolean) => void;
}

export class BodycamOSD {
  private readonly container: HTMLElement;
  private readonly onSettingsChange: (updated: BodycamSettings) => void;
  private readonly onResetTargets: () => void;
  private settings: BodycamSettings;

  private readonly rootEl: HTMLDivElement;
  private readonly styleEl: HTMLStyleElement | null;

  // Axon Body 4 / GoPro HERO12 OSD elements
  private readonly axonEl: HTMLDivElement;
  private readonly goproBadgeEl: HTMLDivElement;
  private readonly unitEl: HTMLDivElement;
  private readonly timeEl: HTMLDivElement;
  private readonly battTextNode: Text;
  private readonly recDotEl: HTMLSpanElement;
  private readonly isoEl: HTMLSpanElement;
  private readonly vuBars: HTMLSpanElement[] = [];
  private activeCameraBrand: 'axon' | 'gopro' = 'axon';

  // Tactical strip elements
  private readonly tacStripEl: HTMLDivElement;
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
  private activeMenuWindow: MenuWindowId = 'rp';
  private activeRpSubTab: 'setup' | 'empire' = 'setup';
  private hasDeployedOnce = false;
  private menuWindowEls = new Map<MenuWindowId, HTMLDivElement>();
  private menuKickerEl: HTMLDivElement | null = null;
  private menuTitleEl: HTMLHeadingElement | null = null;
  private menuControlsBtn: HTMLButtonElement | null = null;
  private deployButtons: HTMLButtonElement[] = [];
  private rpSubTabButtons: Array<{ tab: 'setup' | 'empire'; btn: HTMLButtonElement }> = [];
  private rpSetupTabEl: HTMLDivElement | null = null;
  private rpEmpireTabEl: HTMLDivElement | null = null;
  private adaptiveTriggersConnected = false;
  private webHidSupported = true;
  private hidStatusBadges: HTMLSpanElement[] = [];
  private activePlaystyle: PlaystylePreference = 'balanced';
  private playstyleButtons: Array<{ pref: PlaystylePreference; btn: HTMLButtonElement }> = [];
  private onTitleEnterCb: (() => void) | null = null;
  private onQuickPlayCityRpCb: (() => void) | null = null;
  private onPlayDowntownNycCb: ((openDeploy?: boolean) => void) | null = null;
  private onSelectModeDestinationCb:
    | ((dest: 'rp' | 'zombie' | 'combat' | 'multiplayer') => void)
    | null = null;
  private onPairAdaptiveTriggersCb: (() => Promise<boolean> | void) | null = null;
  private onPlaystyleChangeCb: ((pref: PlaystylePreference) => void) | null = null;

  // Overlay, HUD coordination & Quick Toggles Drawer
  private battlefieldMode = false;
  private externalOverlayOpen = false;
  private minimalHud = false;
  private togglesOpen = false;
  private quickToggleCbs: QuickToggleCallbacks = {};
  private quickTogglesState: QuickTogglesState = {
    photorealOptics: true,
    lightingPreset: 'overcast_cqb',
    minimalHud: false,
    flashlightOn: false,
    laserOn: false,
    opticType: 'iron',
    fireMode: 'auto',
    touchControlsOn: false,
    audioMuted: false,
    ambienceOn: true,
  };
  private readonly quickBarEl: HTMLDivElement;
  private readonly quickTogglesBtn: HTMLButtonElement;
  private readonly quickHudBtn: HTMLButtonElement;
  private readonly togglesPanelEl: HTMLDivElement;
  private qtPhotorealBtn!: HTMLButtonElement;
  private qtBodycamBtn!: HTMLButtonElement;
  private qtLightingBtns = new Map<BodycamSettings['lightingPreset'], HTMLButtonElement>();
  private qtHudFullBtn!: HTMLButtonElement;
  private qtHudMinBtn!: HTMLButtonElement;
  private qtFlashlightBtn!: HTMLButtonElement;
  private qtLaserBtn!: HTMLButtonElement;
  private qtFireModeBtn!: HTMLButtonElement;
  private qtOpticBtns = new Map<OpticType, HTMLButtonElement>();
  private qtTouchBtn!: HTMLButtonElement;
  private qtAudioBtn!: HTMLButtonElement;
  private qtAmbienceBtn!: HTMLButtonElement;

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
  private readonly dialogueFeedEl: HTMLDivElement;
  private voiceTtsEnabled = true;
  private voiceToggleBtn: HTMLButtonElement | null = null;
  private onVoiceToggleCb: ((enabled: boolean) => void) | null = null;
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
  private arcPathButtons: Array<{ id: RpArcPath; btn: HTMLButtonElement }> = [];
  private prisonOutfitButtons: Array<{ id: PrisonOutfitId; btn: HTMLButtonElement }> = [];
  private propertyBtns = new Map<PropertyId, HTMLButtonElement>();
  private vehicleBtns = new Map<VehicleAssetId, HTMLButtonElement>();
  private onSelectArcPathCb: ((arc: RpArcPath) => void) | null = null;
  private onSelectPrisonOutfitCb: ((outfit: PrisonOutfitId) => void) | null = null;
  private onBuyPropertyCb: ((id: PropertyId) => void) | null = null;
  private onBuyVehicleCb: ((id: VehicleAssetId) => void) | null = null;

  // Gunsmith Workbench Modal
  private gunsmithOverlayEl: HTMLDivElement | null = null;
  private gunsmithCashEl: HTMLDivElement | null = null;
  private gunsmithFeedbackEl: HTMLDivElement | null = null;
  private gunsmithWeaponListEl: HTMLDivElement | null = null;
  private gunsmithPartsGridEl: HTMLDivElement | null = null;
  private gunsmithAmmoRowEl: HTMLDivElement | null = null;
  private gunsmithStatsEl: HTMLDivElement | null = null;
  private gunsmithGearEl: HTMLDivElement | null = null;
  private gunsmithOpen = false;
  private gunsmithRef: GunsmithSystem | null = null;
  private gunsmithGetCash: (() => number) | null = null;
  private gunsmithSpendCash: ((amount: number) => boolean) | null = null;
  private gunsmithOnLoadoutChanged: (() => void) | null = null;
  private gunsmithOnOpenChange: ((open: boolean) => void) | null = null;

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
  private botCountSliders: HTMLInputElement[] = [];
  private botCountValEls: HTMLSpanElement[] = [];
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

    // 1. Authentic Axon Body 4 / GoPro HERO12 BLACK OSD (top-right)
    this.axonEl = document.createElement('div');
    this.axonEl.className = `bc-axon-osd${this.settings.showOSD ? '' : ' bc-hidden'}`;

    this.goproBadgeEl = document.createElement('div');
    this.goproBadgeEl.className = 'bc-gopro-badge';
    this.goproBadgeEl.style.display = 'none';
    const gpDot = document.createElement('span');
    gpDot.className = 'bc-gopro-badge-dot';
    this.goproBadgeEl.append(gpDot, document.createTextNode('GoPro HERO12 BLACK'));

    this.timeEl = document.createElement('div');
    this.timeEl.className = 'bc-axon-time';
    this.timeEl.textContent = '2026-12-04 T10:37:15 -0800';

    this.unitEl = document.createElement('div');
    this.unitEl.className = 'bc-axon-unit';
    this.unitEl.textContent = 'DREADCAM // AXON B4  X6039A82F';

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
    this.battTextNode = document.createTextNode('84%');
    battWrap.appendChild(this.battTextNode);

    const vuWrap = document.createElement('span');
    vuWrap.className = 'bc-vu';
    for (let i = 0; i < 6; i++) {
      const bar = document.createElement('span');
      bar.className = 'bc-vu-bar';
      vuWrap.appendChild(bar);
      this.vuBars.push(bar);
    }

    metaEl.append(recBadge, this.isoEl, battWrap, vuWrap);
    this.axonEl.append(this.goproBadgeEl, this.timeEl, this.unitEl, this.mapBadgeEl, this.mpBadgeEl, metaEl);

    // 2. Minimal Tactical Status Strip (bottom-left)
    const tacStrip = document.createElement('div');
    tacStrip.className = 'bc-tactical-strip';
    this.tacStripEl = tacStrip;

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

    // 3c. Bottom-Center Live Audio Caption / Reactive NPC Dialogue Feed
    this.dialogueFeedEl = document.createElement('div');
    this.dialogueFeedEl.className = 'bc-dialogue-feed';
    this.dialogueFeedEl.setAttribute('aria-live', 'polite');

    // 4. Cinematic Pre-Game Title Screen (shown first on launch over live 3D feed)
    this.titleScreenEl = this.buildTitleScreen();

    // 5. Start / Pause Overlay
    this.pauseOverlayEl = this.buildPauseOverlay();

    // 6. Live Optics & Feel Calibration Drawer
    this.drawerEl = this.buildSettingsDrawer();

    // 7. Always-Reachable Top-Left Quick Action Bar & Collapsible Tactical Toggles Panel
    this.quickBarEl = document.createElement('div');
    this.quickBarEl.className = 'bc-quick-bar';
    this.quickBarEl.addEventListener('mousedown', (e) => e.stopPropagation());
    this.quickBarEl.addEventListener('click', (e) => e.stopPropagation());

    const deployQuickBtn = document.createElement('button');
    deployQuickBtn.type = 'button';
    deployQuickBtn.className = 'bc-quick-btn bc-quick-btn-accent';
    deployQuickBtn.textContent = 'DEPLOY [M]';
    deployQuickBtn.title = 'Open Map, Scale, Mode & Class Deploy Screen (M)';
    deployQuickBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleQuickToggles(false);
      this.quickToggleCbs.onOpenDeploy?.();
    });

    this.quickTogglesBtn = document.createElement('button');
    this.quickTogglesBtn.type = 'button';
    this.quickTogglesBtn.className = 'bc-quick-btn';
    this.quickTogglesBtn.textContent = 'TOGGLES ▾';
    this.quickTogglesBtn.title = 'Open Quick Toggles Menu';
    this.quickTogglesBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleQuickToggles();
    });

    const opticsQuickBtn = document.createElement('button');
    opticsQuickBtn.type = 'button';
    opticsQuickBtn.className = 'bc-quick-btn';
    opticsQuickBtn.textContent = 'OPTICS [TAB]';
    opticsQuickBtn.title = 'Open Optics & Feel Calibration Drawer (Tab)';
    opticsQuickBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleQuickToggles(false);
      this.toggleSettingsDrawer();
    });

    this.quickHudBtn = document.createElement('button');
    this.quickHudBtn.type = 'button';
    this.quickHudBtn.className = 'bc-quick-btn';
    this.quickHudBtn.textContent = 'HUD: FULL';
    this.quickHudBtn.title = 'Toggle Full / Minimal HUD';
    this.quickHudBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.quickToggleCbs.onToggleMinimalHud?.(!this.minimalHud);
    });

    this.quickBarEl.append(
      deployQuickBtn,
      this.quickTogglesBtn,
      opticsQuickBtn,
      this.quickHudBtn,
    );

    this.togglesPanelEl = this.buildQuickTogglesPanel();

    this.rootEl.append(
      this.vignetteEl,
      this.axonEl,
      this.rpStripEl,
      this.killFeedEl,
      tacStrip,
      this.dialogueFeedEl,
      this.bloomEl,
      this.hitEl,
      this.dmgWrap,
      this.topLeftBarEl,
      this.quickBarEl,
      this.togglesPanelEl,
      this.pauseOverlayEl,
      this.drawerEl,
      this.ordnanceStripEl,
      this.adsPillEl,
      this.titleScreenEl,
      this.deathEl,
    );
    this.container.appendChild(this.rootEl);

    this.syncQuickTogglesUI();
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

  public showTitleScreen(): void {
    if (this.disposed) return;
    this.onTitleScreen = true;
    this.drawerOpen = false;
    this.pointerLocked = false;
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
    this.syncOverlayVisibility();
  }

  public getWindowForActiveMode(): MenuWindowId {
    if (this.activeRpMode === 'cops_robbers') return 'rp';
    if (this.activeRpMode === 'zombie_horde') return 'zombie';
    return 'combat';
  }

  public getActiveMenuWindow(): MenuWindowId {
    return this.activeMenuWindow;
  }

  public openMenuWindow(win: MenuWindowId): void {
    if (this.disposed) return;
    this.activeMenuWindow = win;
    this.onTitleScreen = false;
    this.drawerOpen = false;
    const meta = MENU_WINDOW_META[win];
    if (this.menuKickerEl) this.menuKickerEl.textContent = meta.kicker;
    if (this.menuTitleEl) this.menuTitleEl.textContent = meta.title;
    if (this.menuControlsBtn) {
      this.menuControlsBtn.classList.toggle('bc-active', win === 'controls');
    }
    this.menuWindowEls.forEach((el, id) => {
      el.classList.toggle('bc-window-active', id === win);
    });
    this.syncDeployButtonLabels();
    this.syncOverlayVisibility();
  }

  public openActiveModeWindow(): void {
    this.openMenuWindow(this.getWindowForActiveMode());
  }

  private setRpSubTab(tab: 'setup' | 'empire'): void {
    this.activeRpSubTab = tab;
    for (const entry of this.rpSubTabButtons) {
      entry.btn.classList.toggle('bc-active', entry.tab === tab);
    }
    if (this.rpSetupTabEl) {
      this.rpSetupTabEl.classList.toggle('bc-subtab-active', tab === 'setup');
    }
    if (this.rpEmpireTabEl) {
      this.rpEmpireTabEl.classList.toggle('bc-subtab-active', tab === 'empire');
    }
  }

  private syncDeployButtonLabels(): void {
    const label = this.hasDeployedOnce ? 'RESUME' : 'DEPLOY';
    for (const btn of this.deployButtons) {
      btn.textContent = btn.dataset.fullLabel
        ? this.hasDeployedOnce
          ? 'RESUME FEED'
          : btn.dataset.fullLabel
        : label;
    }
  }

  private selectModeDestination(dest: 'rp' | 'zombie' | 'combat' | 'multiplayer'): void {
    if (this.disposed) return;
    this.onSelectModeDestinationCb?.(dest);
    if (dest === 'rp') {
      this.setRpSubTab('setup');
    }
    this.openMenuWindow(dest);
  }

  public dismissTitleScreen(enterFeed = false): void {
    if (this.disposed || !this.onTitleScreen) return;
    this.onTitleScreen = false;
    this.openMenuWindow(this.getWindowForActiveMode());
    this.onTitleEnterCb?.();
    if (enterFeed) {
      this.requestFeedLock();
    }
  }

  public setTitleCallbacks(callbacks: {
    onEnter?: () => void;
    onQuickPlayCityRp?: () => void;
    onPlayDowntownNyc?: (openDeploy?: boolean) => void;
    onSelectModeDestination?: (dest: 'rp' | 'zombie' | 'combat' | 'multiplayer') => void;
    onPairAdaptiveTriggers?: () => Promise<boolean> | void;
    onPlaystyleChange?: (pref: PlaystylePreference) => void;
  }): void {
    this.onTitleEnterCb = callbacks.onEnter ?? null;
    this.onQuickPlayCityRpCb = callbacks.onQuickPlayCityRp ?? null;
    this.onPlayDowntownNycCb = callbacks.onPlayDowntownNyc ?? null;
    this.onSelectModeDestinationCb = callbacks.onSelectModeDestination ?? null;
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

  public setCameraBrand(brand: 'axon' | 'gopro'): void {
    if (this.disposed || brand === this.activeCameraBrand) return;
    this.activeCameraBrand = brand;
    const isGoPro = brand === 'gopro';
    this.axonEl.classList.toggle('bc-gopro-mode', isGoPro);
    this.goproBadgeEl.style.display = isGoPro ? 'inline-flex' : 'none';
    this.unitEl.textContent = isGoPro
      ? 'HERO12 BLACK • 4K60 SUPERWIDE • HYPERSMOOTH ON • SD 98%'
      : 'DREADCAM // AXON B4  X6039A82F';
    this.battTextNode.nodeValue = isGoPro ? '98%' : '84%';
  }

  public setRpAssetCallbacks(callbacks: {
    onSelectArcPath?: (arc: RpArcPath) => void;
    onSelectPrisonOutfit?: (outfit: PrisonOutfitId) => void;
    onBuyProperty?: (id: PropertyId) => void;
    onBuyVehicle?: (id: VehicleAssetId) => void;
  }): void {
    this.onSelectArcPathCb = callbacks.onSelectArcPath ?? null;
    this.onSelectPrisonOutfitCb = callbacks.onSelectPrisonOutfit ?? null;
    this.onBuyPropertyCb = callbacks.onBuyProperty ?? null;
    this.onBuyVehicleCb = callbacks.onBuyVehicle ?? null;
  }

  public bindGunsmith(
    gunsmith: GunsmithSystem,
    callbacks: {
      getCash: () => number;
      spendCash: (amount: number) => boolean;
      onLoadoutChanged: () => void;
      onOpenChange?: (open: boolean) => void;
    },
  ): void {
    this.gunsmithRef = gunsmith;
    this.gunsmithGetCash = callbacks.getCash;
    this.gunsmithSpendCash = callbacks.spendCash;
    this.gunsmithOnLoadoutChanged = callbacks.onLoadoutChanged;
    this.gunsmithOnOpenChange = callbacks.onOpenChange ?? null;
    if (!this.gunsmithOverlayEl) {
      this.gunsmithOverlayEl = this.buildGunsmithModal();
      this.rootEl.appendChild(this.gunsmithOverlayEl);
    }
    this.renderGunsmithModal();
  }

  public isGunsmithOpen(): boolean {
    return this.gunsmithOpen;
  }

  public setGunsmithOpen(open: boolean): void {
    if (this.disposed) return;
    if (!this.gunsmithOverlayEl && this.gunsmithRef) {
      this.gunsmithOverlayEl = this.buildGunsmithModal();
      this.rootEl.appendChild(this.gunsmithOverlayEl);
    }
    this.gunsmithOpen = open;
    if (this.gunsmithOverlayEl) {
      this.gunsmithOverlayEl.classList.toggle('bc-hidden', !open);
    }
    if (open) {
      if (document.pointerLockElement) {
        try {
          document.exitPointerLock();
        } catch {
          // ignore
        }
      }
      this.renderGunsmithModal();
    }
    this.syncOverlayVisibility();
    this.gunsmithOnOpenChange?.(open);
  }

  public updateRpState(state: RpHudState): void {
    if (this.disposed) return;
    this.lastRpState = state;

    const brand: 'axon' | 'gopro' =
      state.activeCameraBrand ??
      (state.mode === 'cops_robbers' && state.faction === 'red' ? 'gopro' : 'axon');
    this.setCameraBrand(brand);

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
    const propList = (state.propertiesOwned ?? []).join(',');
    const vehList = (state.vehiclesOwned ?? []).join(',');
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
      propList,
      vehList,
      state.corpName ?? '',
      String(state.passiveIncomePerMin ?? 0),
      String(crimeCount),
      state.arcPath ?? '',
      state.prisonOutfit ?? '',
      brand,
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
    if (this.gunsmithOpen) {
      this.renderGunsmithModal();
    }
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

  public pushDialogueLine(ev: DialogueLineEvent): void {
    if (this.disposed) return;
    const el = document.createElement('div');
    el.className = `bc-dialogue-line bc-dialogue-${ev.tone}`;

    const speakerEl = document.createElement('span');
    speakerEl.className = 'bc-dialogue-speaker';
    speakerEl.textContent = `[${ev.speaker}]`;

    const textEl = document.createElement('span');
    textEl.className = 'bc-dialogue-text';
    textEl.textContent = `"${ev.text}"`;

    el.append(speakerEl, textEl);
    this.dialogueFeedEl.appendChild(el);
    while (this.dialogueFeedEl.children.length > 2) {
      this.dialogueFeedEl.firstElementChild?.remove();
    }

    const durationMs = Math.max(1200, Math.round((ev.durationSec || 3.0) * 1000));
    window.setTimeout(() => el.classList.add('bc-fade'), durationMs);
    window.setTimeout(() => el.remove(), durationMs + 500);
  }

  public setVoiceToggleCallback(cb: (enabled: boolean) => void): void {
    this.onVoiceToggleCb = cb;
  }

  public setVoiceEnabled(enabled: boolean): void {
    this.voiceTtsEnabled = Boolean(enabled);
    if (this.voiceToggleBtn) {
      this.voiceToggleBtn.textContent = `NPC VOICE TTS: ${this.voiceTtsEnabled ? 'ON' : 'OFF'}`;
      this.voiceToggleBtn.classList.toggle('bc-voice-off', !this.voiceTtsEnabled);
      this.voiceToggleBtn.setAttribute('aria-pressed', String(this.voiceTtsEnabled));
    }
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
    for (const slider of this.botCountSliders) {
      slider.value = String(this.maxBots);
    }
    for (const valEl of this.botCountValEls) {
      valEl.textContent = String(this.maxBots);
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
    for (const slider of this.botCountSliders) {
      slider.disabled = isClient;
    }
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
    this.syncOverlayVisibility();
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
    const wasLocked = this.pointerLocked;
    this.pointerLocked = locked;
    if (locked) {
      this.hasDeployedOnce = true;
      if (this.onTitleScreen) {
        this.onTitleScreen = false;
      }
      if (this.drawerOpen) {
        this.drawerOpen = false;
      }
      if (this.togglesOpen) {
        this.togglesOpen = false;
        this.quickToggleCbs.onTogglesDrawerChange?.(false);
      }
    } else if (wasLocked && !this.onTitleScreen && !this.externalOverlayOpen && !this.togglesOpen && !this.drawerOpen && !this.gunsmithOpen) {
      this.openMenuWindow(this.getWindowForActiveMode());
      return;
    }
    this.syncDeployButtonLabels();
    this.syncOverlayVisibility();
  }

  public setBattlefieldMode(active: boolean): void {
    if (this.disposed) return;
    this.battlefieldMode = active;
    this.syncOverlayVisibility();
  }

  public setExternalOverlayOpen(open: boolean): void {
    if (this.disposed) return;
    this.externalOverlayOpen = open;
    if (open) {
      this.togglesOpen = false;
      this.drawerOpen = false;
    }
    this.syncOverlayVisibility();
  }

  public setMinimalHud(minimal: boolean): void {
    if (this.disposed) return;
    this.minimalHud = minimal;
    this.quickTogglesState.minimalHud = minimal;
    this.syncQuickTogglesUI();
    this.syncOverlayVisibility();
  }

  public isPauseOverlayVisible(): boolean {
    if (this.onTitleScreen || this.externalOverlayOpen) return false;
    return !this.pointerLocked && !this.drawerOpen && !this.togglesOpen && !this.gunsmithOpen && !this.deathVisible;
  }

  public setQuickToggleCallbacks(callbacks: QuickToggleCallbacks): void {
    this.quickToggleCbs = { ...this.quickToggleCbs, ...callbacks };
  }

  public setQuickTogglesState(partial: Partial<QuickTogglesState>): void {
    if (this.disposed) return;
    this.quickTogglesState = { ...this.quickTogglesState, ...partial };
    if (typeof partial.minimalHud === 'boolean') {
      this.minimalHud = partial.minimalHud;
    }
    this.syncQuickTogglesUI();
  }

  public toggleQuickToggles(force?: boolean): void {
    if (this.disposed) return;
    if (this.onTitleScreen || this.externalOverlayOpen) return;
    const next = typeof force === 'boolean' ? force : !this.togglesOpen;
    if (this.togglesOpen === next) return;
    this.togglesOpen = next;
    if (this.togglesOpen) {
      this.drawerOpen = false;
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    }
    this.quickToggleCbs.onTogglesDrawerChange?.(this.togglesOpen);
    this.syncQuickTogglesUI();
    this.syncOverlayVisibility();
  }

  public isQuickTogglesOpen(): boolean {
    return this.togglesOpen;
  }

  public toggleSettingsDrawer(force?: boolean): void {
    if (this.disposed) return;
    if (this.onTitleScreen) return;
    const next = typeof force === 'boolean' ? force : !this.drawerOpen;
    this.drawerOpen = next;
    if (this.drawerOpen) {
      this.togglesOpen = false;
      this.quickToggleCbs.onTogglesDrawerChange?.(false);
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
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
      this.togglesOpen = false;
    }

    const showPause =
      !this.onTitleScreen &&
      !this.externalOverlayOpen &&
      !this.pointerLocked &&
      !this.drawerOpen &&
      !this.togglesOpen &&
      !this.gunsmithOpen &&
      !this.deathVisible;

    this.drawerEl.classList.toggle('bc-open', !this.onTitleScreen && !this.externalOverlayOpen && this.drawerOpen);
    this.pauseOverlayEl.classList.toggle('bc-hidden', !showPause);

    // Hide legacy top-left bar (replaced cleanly by always-reachable quickBarEl)
    this.topLeftBarEl.classList.add('bc-hud-suppressed');
    this.topLeftBtn.classList.add('bc-hidden');
    this.mapModePillBtn.classList.add('bc-hidden');

    // Suppress ALL in-game HUD widgets whenever Title, Deploy, Pause, Gunsmith, or Death modal is open
    const modalBlockingHud =
      this.onTitleScreen ||
      this.externalOverlayOpen ||
      showPause ||
      this.gunsmithOpen ||
      this.deathVisible;

    this.quickBarEl.classList.toggle('bc-hud-suppressed', modalBlockingHud || this.drawerOpen);
    this.togglesPanelEl.classList.toggle(
      'bc-open',
      !modalBlockingHud && !this.drawerOpen && this.togglesOpen
    );

    // On Downtown NYC ('nyc'), BattlefieldHUD owns all four corners — hide duplicate legacy BodycamOSD overlays
    const hideLegacyHud = modalBlockingHud || this.battlefieldMode;
    this.axonEl.classList.toggle(
      'bc-hud-suppressed',
      hideLegacyHud || !this.settings.showOSD || this.minimalHud
    );
    this.rpStripEl.classList.toggle('bc-hud-suppressed', hideLegacyHud || this.minimalHud);
    this.tacStripEl.classList.toggle('bc-hud-suppressed', hideLegacyHud);
    this.ordnanceStripEl.classList.toggle('bc-hud-suppressed', hideLegacyHud || this.minimalHud);
    this.adsPillEl.classList.toggle('bc-hud-suppressed', hideLegacyHud || this.minimalHud);
    this.killFeedEl.classList.toggle('bc-hud-suppressed', hideLegacyHud);
    this.hitEl.classList.toggle('bc-hud-suppressed', hideLegacyHud);
    this.dmgWrap.classList.toggle('bc-hud-suppressed', hideLegacyHud);
    this.dialogueFeedEl.classList.toggle('bc-hud-suppressed', modalBlockingHud || this.minimalHud);
    this.bloomEl.classList.toggle('bc-hud-suppressed', modalBlockingHud);
  }

  private buildQuickTogglesPanel(): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'bc-toggles-panel';
    panel.addEventListener('mousedown', (e) => e.stopPropagation());
    panel.addEventListener('click', (e) => e.stopPropagation());

    const head = document.createElement('div');
    head.className = 'bc-qt-header';
    const title = document.createElement('span');
    title.className = 'bc-qt-title';
    title.textContent = 'TACTICAL TOGGLES';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bc-qt-close';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Close Toggles';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleQuickToggles(false);
    });
    head.append(title, closeBtn);

    const body = document.createElement('div');
    body.className = 'bc-qt-body';

    const makeSec = (label: string): HTMLDivElement => {
      const sec = document.createElement('div');
      sec.className = 'bc-qt-sec';
      const lbl = document.createElement('div');
      lbl.className = 'bc-qt-sec-label';
      lbl.textContent = label;
      sec.appendChild(lbl);
      return sec;
    };

    const makeToggleBtn = (label: string, onClick: () => void): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bc-qt-btn';
      btn.textContent = label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    // 1. Deploy & Navigation
    const navSec = makeSec('DEPLOY & MENU');
    const navGrid = document.createElement('div');
    navGrid.className = 'bc-qt-grid-2';
    const deployBtn = makeToggleBtn('MAP / SCALE [M]', () => {
      this.toggleQuickToggles(false);
      this.quickToggleCbs.onOpenDeploy?.();
    });
    deployBtn.classList.add('bc-qt-accent');
    const titleBtn = makeToggleBtn('TITLE SCREEN', () => {
      this.toggleQuickToggles(false);
      this.quickToggleCbs.onOpenTitle?.();
    });
    navGrid.append(deployBtn, titleBtn);
    navSec.appendChild(navGrid);

    // 2. Visual & Optics
    const visSec = makeSec('VISUAL & OPTICS');
    const lensRow = document.createElement('div');
    lensRow.className = 'bc-qt-grid-2';
    this.qtPhotorealBtn = makeToggleBtn('PHOTOREAL NYC', () => {
      this.quickToggleCbs.onTogglePhotoreal?.(true);
    });
    this.qtBodycamBtn = makeToggleBtn('BODYCAM LENS', () => {
      this.quickToggleCbs.onTogglePhotoreal?.(false);
    });
    lensRow.append(this.qtPhotorealBtn, this.qtBodycamBtn);

    const lightRow = document.createElement('div');
    lightRow.className = 'bc-qt-grid-3';
    const lightDefs: Array<{ id: BodycamSettings['lightingPreset']; label: string }> = [
      { id: 'overcast_cqb', label: 'OVERCAST' },
      { id: 'harsh_sun', label: 'HARSH SUN' },
      { id: 'night_raid', label: 'NIGHT RAID' },
    ];
    for (const def of lightDefs) {
      const btn = makeToggleBtn(def.label, () => {
        this.quickToggleCbs.onSelectLighting?.(def.id);
      });
      this.qtLightingBtns.set(def.id, btn);
      lightRow.appendChild(btn);
    }

    const hudRow = document.createElement('div');
    hudRow.className = 'bc-qt-grid-2';
    this.qtHudFullBtn = makeToggleBtn('HUD: FULL', () => {
      this.quickToggleCbs.onToggleMinimalHud?.(false);
    });
    this.qtHudMinBtn = makeToggleBtn('HUD: MINIMAL', () => {
      this.quickToggleCbs.onToggleMinimalHud?.(true);
    });
    hudRow.append(this.qtHudFullBtn, this.qtHudMinBtn);
    visSec.append(lensRow, lightRow, hudRow);

    // 3. Weapon & Gear
    const wpnSec = makeSec('WEAPON & GEAR');
    const gearRow = document.createElement('div');
    gearRow.className = 'bc-qt-grid-3';
    this.qtFlashlightBtn = makeToggleBtn('LIGHT [F]', () => {
      this.quickToggleCbs.onToggleFlashlight?.();
    });
    this.qtLaserBtn = makeToggleBtn('LASER [L]', () => {
      this.quickToggleCbs.onToggleLaser?.();
    });
    this.qtFireModeBtn = makeToggleBtn('AUTO [B]', () => {
      this.quickToggleCbs.onToggleFireMode?.();
    });
    gearRow.append(this.qtFlashlightBtn, this.qtLaserBtn, this.qtFireModeBtn);

    const opticRow = document.createElement('div');
    opticRow.className = 'bc-qt-grid-4';
    const opticDefs: Array<{ id: OpticType; label: string }> = [
      { id: 'iron', label: 'IRON' },
      { id: 'red_dot', label: 'DOT' },
      { id: 'holo', label: 'HOLO' },
      { id: 'scope', label: '3X' },
    ];
    for (const def of opticDefs) {
      const btn = makeToggleBtn(def.label, () => {
        this.quickToggleCbs.onSelectOptic?.(def.id);
      });
      this.qtOpticBtns.set(def.id, btn);
      opticRow.appendChild(btn);
    }
    wpnSec.append(gearRow, opticRow);

    // 4. Systems, Input & Audio
    const sysSec = makeSec('SYSTEMS & AUDIO');
    const drawerRow = document.createElement('div');
    drawerRow.className = 'bc-qt-grid-2';
    const gunsmithBtn = makeToggleBtn('GUNSMITH', () => {
      this.toggleQuickToggles(false);
      this.quickToggleCbs.onOpenGunsmith?.();
    });
    const controlsBtn = makeToggleBtn('CONTROLS', () => {
      this.toggleQuickToggles(false);
      this.quickToggleCbs.onOpenControls?.();
    });
    drawerRow.append(gunsmithBtn, controlsBtn);

    const sysRow = document.createElement('div');
    sysRow.className = 'bc-qt-grid-3';
    this.qtTouchBtn = makeToggleBtn('TOUCH', () => {
      this.quickToggleCbs.onToggleTouchControls?.(!this.quickTogglesState.touchControlsOn);
    });
    this.qtAudioBtn = makeToggleBtn('AUDIO', () => {
      this.quickToggleCbs.onToggleAudioMute?.(!this.quickTogglesState.audioMuted);
    });
    this.qtAmbienceBtn = makeToggleBtn('AMBIENCE', () => {
      this.quickToggleCbs.onToggleAmbience?.(!this.quickTogglesState.ambienceOn);
    });
    sysRow.append(this.qtTouchBtn, this.qtAudioBtn, this.qtAmbienceBtn);
    sysSec.append(drawerRow, sysRow);

    body.append(navSec, visSec, wpnSec, sysSec);
    panel.append(head, body);
    return panel;
  }

  private syncQuickTogglesUI(): void {
    const s = this.quickTogglesState;
    this.quickTogglesBtn.classList.toggle('bc-active', this.togglesOpen);
    this.quickTogglesBtn.textContent = this.togglesOpen ? 'TOGGLES ▴' : 'TOGGLES ▾';
    this.quickHudBtn.textContent = s.minimalHud ? 'HUD: MIN' : 'HUD: FULL';
    this.quickHudBtn.classList.toggle('bc-active', s.minimalHud);

    this.qtPhotorealBtn.classList.toggle('bc-active', s.photorealOptics);
    this.qtBodycamBtn.classList.toggle('bc-active', !s.photorealOptics);

    for (const [preset, btn] of this.qtLightingBtns) {
      btn.classList.toggle('bc-active', preset === s.lightingPreset);
    }

    this.qtHudFullBtn.classList.toggle('bc-active', !s.minimalHud);
    this.qtHudMinBtn.classList.toggle('bc-active', s.minimalHud);

    this.qtFlashlightBtn.textContent = s.flashlightOn ? 'LIGHT: ON' : 'LIGHT: OFF';
    this.qtFlashlightBtn.classList.toggle('bc-active', s.flashlightOn);

    this.qtLaserBtn.textContent = s.laserOn ? 'LASER: ON' : 'LASER: OFF';
    this.qtLaserBtn.classList.toggle('bc-active', s.laserOn);

    this.qtFireModeBtn.textContent = s.fireMode === 'auto' ? 'FIRE: AUTO' : 'FIRE: SEMI';
    this.qtFireModeBtn.classList.toggle('bc-active', s.fireMode === 'auto');

    for (const [opt, btn] of this.qtOpticBtns) {
      btn.classList.toggle('bc-active', opt === s.opticType);
    }

    this.qtTouchBtn.textContent = s.touchControlsOn ? 'TOUCH: ON' : 'TOUCH: OFF';
    this.qtTouchBtn.classList.toggle('bc-active', s.touchControlsOn);

    this.qtAudioBtn.textContent = s.audioMuted ? 'AUDIO: MUTE' : 'AUDIO: ON';
    this.qtAudioBtn.classList.toggle('bc-active', !s.audioMuted);
    this.qtAudioBtn.classList.toggle('bc-qt-warn', s.audioMuted);

    this.qtAmbienceBtn.textContent = s.ambienceOn ? 'AMB: ON' : 'AMB: OFF';
    this.qtAmbienceBtn.classList.toggle('bc-active', s.ambienceOn);
  }

  private requestFeedLock(): void {
    this.onTitleScreen = false;
    this.drawerOpen = false;
    this.pointerLocked = true;
    this.hasDeployedOnce = true;
    this.syncDeployButtonLabels();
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

  private createMapSelector(showLabel: boolean, order: readonly MapId[] = MAP_ORDER): HTMLDivElement {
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

    for (const mapId of order) {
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

  private createRpModeSelector(
    showLabel: boolean,
    modes: readonly RpModeId[] = RP_MODE_ORDER,
    labelText = 'MODE',
  ): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'bc-briefing-selector-block';

    if (showLabel) {
      const lbl = document.createElement('div');
      lbl.className = 'bc-briefing-selector-label';
      lbl.textContent = labelText;
      wrap.appendChild(lbl);
    }

    const group = document.createElement('div');
    group.className =
      modes.length === 3 ? 'bc-rp-mode-group bc-rp-mode-3col' : 'bc-rp-mode-group';

    for (const mode of modes) {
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

  private createBotCountSliderControl(): HTMLDivElement {
    const sliderWrap = document.createElement('div');
    sliderWrap.className = 'bc-bot-slider-wrap';

    const sliderHead = document.createElement('div');
    sliderHead.className = 'bc-bot-slider-head';
    const botLbl = document.createElement('span');
    botLbl.textContent = 'HOSTILE BOTS';
    const botVal = document.createElement('span');
    botVal.className = 'bc-control-val';
    botVal.textContent = String(this.maxBots);
    this.botCountValEls.push(botVal);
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
      for (const s of this.botCountSliders) s.value = String(count);
      for (const v of this.botCountValEls) v.textContent = String(count);
      this.onBotCountChangeCb?.(count);
    });
    this.botCountSliders.push(botSlider);
    sliderWrap.append(sliderHead, botSlider);
    return sliderWrap;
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

    const sliderWrap = this.createBotCountSliderControl();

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

    panel.append(header, playstyleBar, row1, banner, row2, matchRow);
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

    // Compact Playstyle Matchmaking pill bar
    const playstyle = this.createPlaystyleBar('PLAYSTYLE MATCHMAKING');

    // Featured DOWNTOWN NYC (BF6) 1-Click Play Card
    const nycFeaturedCard = document.createElement('div');
    nycFeaturedCard.className = 'bc-featured-nyc-card';

    const nycMainBtn = document.createElement('button');
    nycMainBtn.type = 'button';
    nycMainBtn.className = 'bc-featured-nyc-main';
    nycMainBtn.innerHTML = `
      <div class="bc-featured-nyc-badges">
        <span class="bc-featured-nyc-pill">FEATURED // BATTLEFIELD 6</span>
        <span class="bc-featured-nyc-tag">100% ENTERABLE &amp; DESTRUCTIBLE</span>
      </div>
      <div class="bc-featured-nyc-head">
        <span class="bc-featured-nyc-title">DOWNTOWN NYC (BF6)</span>
        <span class="bc-featured-nyc-cta">PLAY NOW →</span>
      </div>
      <div class="bc-featured-nyc-sub">CONQUEST • DOMINATION • BREAKTHROUGH • REAL MILITARY SQUAD TACTICS</div>
    `;
    nycMainBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onTitleScreen = false;
      this.syncOverlayVisibility();
      this.onPlayDowntownNycCb?.(false);
    });

    const nycSetupBtn = document.createElement('button');
    nycSetupBtn.type = 'button';
    nycSetupBtn.className = 'bc-featured-nyc-setup';
    nycSetupBtn.textContent = 'SCALE / MODE / CLASS';
    nycSetupBtn.title = 'Customize Downtown NYC Scale, Mode, Class & Spawn Sector';
    nycSetupBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.onTitleScreen = false;
      this.syncOverlayVisibility();
      this.onPlayDowntownNycCb?.(true);
    });

    nycFeaturedCard.append(nycMainBtn, nycSetupBtn);

    // 4 Clean Mode Destination Buttons
    const destGrid = document.createElement('div');
    destGrid.className = 'bc-mode-hub-grid';

    const destinations: Array<{
      id: 'rp' | 'zombie' | 'combat' | 'multiplayer';
      title: string;
      sub: string;
      cls: string;
    }> = [
      {
        id: 'rp',
        title: 'OPEN-WORLD RP',
        sub: 'COPS & ROBBERS • DREADPORT CITY',
        cls: 'bc-dest-rp',
      },
      {
        id: 'zombie',
        title: 'ZOMBIE HORDE',
        sub: 'WAVE SURVIVAL • BLACKWOOD FOREST',
        cls: 'bc-dest-zombie',
      },
      {
        id: 'combat',
        title: 'TACTICAL COMBAT',
        sub: 'CLEAR • SWAT vs SWAT • SOLDIERS',
        cls: 'bc-dest-combat',
      },
      {
        id: 'multiplayer',
        title: 'ONLINE MULTIPLAYER',
        sub: 'HOST / JOIN SQUAD • CO-OP & PVP',
        cls: 'bc-dest-mp',
      },
    ];

    for (const dest of destinations) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-mode-dest-btn ${dest.cls}`;

      const topRow = document.createElement('div');
      topRow.className = 'bc-mode-dest-top';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'bc-mode-dest-title';
      titleSpan.textContent = dest.title;
      const arrow = document.createElement('span');
      arrow.className = 'bc-mode-dest-arrow';
      arrow.textContent = '→';
      topRow.append(titleSpan, arrow);

      const subSpan = document.createElement('div');
      subSpan.className = 'bc-mode-dest-sub';
      subSpan.textContent = dest.sub;

      btn.append(topRow, subSpan);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectModeDestination(dest.id);
      });
      destGrid.appendChild(btn);
    }

    // Compact Footer Buttons: GUNSMITH, PS5 TRIGGERS, CONTROLS
    const footer = document.createElement('div');
    footer.className = 'bc-title-footer';

    const gunsmithBtn = document.createElement('button');
    gunsmithBtn.type = 'button';
    gunsmithBtn.className = 'bc-title-footer-btn bc-title-footer-armory';
    gunsmithBtn.textContent = 'GUNSMITH';
    gunsmithBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGunsmithOpen(true);
    });

    const pairBtn = document.createElement('button');
    pairBtn.type = 'button';
    pairBtn.className = 'bc-title-footer-btn';
    const pairLabel = document.createElement('span');
    pairLabel.textContent = 'PS5 TRIGGERS';
    const hidBadge = document.createElement('span');
    hidBadge.className = 'bc-hid-badge';
    hidBadge.textContent = 'PAIR VIA WEBHID';
    this.hidStatusBadges.push(hidBadge);
    pairBtn.append(pairLabel, hidBadge);
    pairBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.onPairAdaptiveTriggersCb?.();
    });

    const controlsBtn = document.createElement('button');
    controlsBtn.type = 'button';
    controlsBtn.className = 'bc-title-footer-btn';
    controlsBtn.textContent = 'CONTROLS';
    controlsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openMenuWindow('controls');
    });

    footer.append(gunsmithBtn, pairBtn, controlsBtn);

    panel.append(telemetry, logoWrap, playstyle, nycFeaturedCard, destGrid, footer);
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

  private createRpArcAndPrisonControls(): {
    arcBlock: HTMLDivElement;
    prisonBlock: HTMLDivElement;
  } {
    // Arc Path Selector (Civilian Peaceful / Criminal Arc / Metro PD)
    const arcBlock = document.createElement('div');
    arcBlock.className = 'bc-briefing-selector-block';
    const arcLbl = document.createElement('div');
    arcLbl.className = 'bc-briefing-selector-label';
    arcLbl.textContent = 'RP ARC PATH // CAMERA BRAND & PD ROE';
    const arcRow = document.createElement('div');
    arcRow.className = 'bc-arc-row';
    for (const opt of ARC_PATH_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn bc-arc-btn ${opt.cls}`;
      btn.textContent = opt.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onSelectArcPathCb?.(opt.id);
      });
      this.arcPathButtons.push({ id: opt.id, btn });
      arcRow.appendChild(btn);
    }
    arcBlock.append(arcLbl, arcRow);

    // Prison Outfit Selector
    const prisonBlock = document.createElement('div');
    prisonBlock.className = 'bc-briefing-selector-block';
    const prisonLbl = document.createElement('div');
    prisonLbl.className = 'bc-briefing-selector-label';
    prisonLbl.textContent = 'CORRECTIONAL INMATE OUTFIT';
    const prisonGrid = document.createElement('div');
    prisonGrid.className = 'bc-asset-grid bc-asset-grid-3';
    for (const opt of PRISON_OUTFIT_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${opt.id === 'orange_white_tee' ? ' bc-active' : ''}`;
      btn.textContent = opt.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onSelectPrisonOutfitCb?.(opt.id);
      });
      this.prisonOutfitButtons.push({ id: opt.id, btn });
      prisonGrid.appendChild(btn);
    }
    prisonBlock.append(prisonLbl, prisonGrid);

    return { arcBlock, prisonBlock };
  }

  private createRpEmpirePanel(): HTMLDivElement {
    const panel = document.createElement('div');
    panel.className = 'bc-rp-hub-panel';

    // Criminal Empire view
    const crimWrap = document.createElement('div');
    this.careerCriminalWrapEl = crimWrap;

    const stats = document.createElement('div');
    stats.className = 'bc-career-stats';
    stats.textContent = 'WANTED: ☆☆☆☆☆ • CASH: $0 • CRIMES: 0';
    this.careerStatsEl = stats;

    const crimLbl = document.createElement('div');
    crimLbl.className = 'bc-asset-section-label';
    crimLbl.style.marginTop = '0';
    crimLbl.textContent = 'SYNDICATE, BUSINESSES & CORPORATION';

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

    crimWrap.append(stats, crimLbl, actions);

    // Police Career view
    const pdWrap = document.createElement('div');
    this.careerPdWrapEl = pdWrap;

    const pdStats = document.createElement('div');
    pdStats.className = 'bc-career-stats';
    pdStats.textContent = 'PD DIVISION: STREET PATROL • XP: 0';
    this.pdRankStatsEl = pdStats;

    const pdLbl = document.createElement('div');
    pdLbl.className = 'bc-asset-section-label';
    pdLbl.style.marginTop = '0';
    pdLbl.textContent = 'METRO PD DIVISION';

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

    pdWrap.append(pdStats, pdLbl, pdGrid);

    // Properties & Safehouses
    const propLbl = document.createElement('div');
    propLbl.className = 'bc-asset-section-label';
    propLbl.textContent = 'PROPERTIES & SAFEHOUSES';
    const propGrid = document.createElement('div');
    propGrid.className = 'bc-asset-grid';
    for (const prop of PROPERTY_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bc-preset-btn';
      btn.textContent = `${prop.label} (${prop.cost})`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onBuyPropertyCb?.(prop.id);
      });
      this.propertyBtns.set(prop.id, btn);
      propGrid.appendChild(btn);
    }

    // Vehicles & Aircraft
    const vehLbl = document.createElement('div');
    vehLbl.className = 'bc-asset-section-label';
    vehLbl.textContent = 'VEHICLES & AIRCRAFT';
    const vehGrid = document.createElement('div');
    vehGrid.className = 'bc-asset-grid bc-asset-grid-3';
    for (const veh of VEHICLE_OPTIONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bc-preset-btn';
      btn.textContent = `${veh.label} (${veh.cost})`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onBuyVehicleCb?.(veh.id);
      });
      this.vehicleBtns.set(veh.id, btn);
      vehGrid.appendChild(btn);
    }

    panel.append(crimWrap, pdWrap, propLbl, propGrid, vehLbl, vehGrid);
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

    // Arc Path buttons
    const activeArc: RpArcPath = state.arcPath ?? (isCriminal ? 'civilian' : 'pd');
    for (const entry of this.arcPathButtons) {
      const isActive =
        entry.id === activeArc || (activeArc === 'undecided' && entry.id === 'civilian');
      entry.btn.classList.toggle('bc-active', isActive);
    }

    // Prison Outfit buttons
    const activePrisonOutfit: PrisonOutfitId = state.prisonOutfit ?? 'orange_white_tee';
    for (const entry of this.prisonOutfitButtons) {
      entry.btn.classList.toggle('bc-active', entry.id === activePrisonOutfit);
    }

    // Properties & Safehouses
    const ownedProps = new Set(state.propertiesOwned ?? []);
    for (const prop of PROPERTY_OPTIONS) {
      const btn = this.propertyBtns.get(prop.id);
      if (!btn) continue;
      const owned = ownedProps.has(prop.id);
      btn.classList.toggle('bc-owned', owned);
      btn.textContent = owned ? `${prop.label} (OWNED)` : `${prop.label} (${prop.cost})`;
    }

    // Vehicles & Aircraft
    const ownedVehs = new Set(state.vehiclesOwned ?? []);
    for (const veh of VEHICLE_OPTIONS) {
      const btn = this.vehicleBtns.get(veh.id);
      if (!btn) continue;
      const owned = ownedVehs.has(veh.id);
      btn.classList.toggle('bc-owned', owned);
      btn.textContent = owned ? `${veh.label} (OWNED)` : `${veh.label} (${veh.cost})`;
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

  private makeDeployButton(fullLabel: string, compact = false): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = compact ? 'bc-btn-primary bc-header-deploy-btn' : 'bc-btn-primary';
    if (!compact) {
      btn.dataset.fullLabel = fullLabel;
    }
    btn.textContent = compact ? (this.hasDeployedOnce ? 'RESUME' : 'DEPLOY') : fullLabel;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.requestFeedLock();
    });
    this.deployButtons.push(btn);
    return btn;
  }

  private buildPauseOverlay(): HTMLDivElement {
    const overlay = document.createElement('div');
    overlay.className = 'bc-pause-overlay';
    overlay.addEventListener('mousedown', (e) => e.stopPropagation());

    const card = document.createElement('div');
    card.className = 'bc-briefing-card bc-window-card';

    // Shared Compact Window Header Bar
    const header = document.createElement('div');
    header.className = 'bc-window-header';

    const headerLeft = document.createElement('div');
    headerLeft.className = 'bc-window-header-left';

    const backHubBtn = document.createElement('button');
    backHubBtn.type = 'button';
    backHubBtn.className = 'bc-btn-secondary bc-back-hub-btn';
    backHubBtn.textContent = '← MODE HUB';
    backHubBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.showTitleScreen();
    });

    const titleGroup = document.createElement('div');
    titleGroup.className = 'bc-window-title-group';
    const kicker = document.createElement('div');
    kicker.className = 'bc-briefing-kicker bc-window-kicker';
    kicker.textContent = MENU_WINDOW_META[this.activeMenuWindow].kicker;
    this.menuKickerEl = kicker;

    const title = document.createElement('h1');
    title.className = 'bc-briefing-title bc-window-title';
    title.textContent = MENU_WINDOW_META[this.activeMenuWindow].title;
    this.menuTitleEl = title;
    titleGroup.append(kicker, title);

    headerLeft.append(backHubBtn, titleGroup);

    const headerActions = document.createElement('div');
    headerActions.className = 'bc-window-header-actions';

    const gunsmithBtn = document.createElement('button');
    gunsmithBtn.type = 'button';
    gunsmithBtn.className = 'bc-btn-secondary bc-header-tool-btn';
    gunsmithBtn.textContent = 'GUNSMITH';
    gunsmithBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGunsmithOpen(true);
    });

    const controlsBtn = document.createElement('button');
    controlsBtn.type = 'button';
    controlsBtn.className = 'bc-btn-secondary bc-header-tool-btn';
    controlsBtn.textContent = 'CONTROLS';
    controlsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.activeMenuWindow === 'controls') {
        this.openMenuWindow(this.getWindowForActiveMode());
      } else {
        this.openMenuWindow('controls');
      }
    });
    this.menuControlsBtn = controlsBtn;

    const opticsBtn = document.createElement('button');
    opticsBtn.type = 'button';
    opticsBtn.className = 'bc-btn-secondary bc-header-tool-btn';
    opticsBtn.textContent = 'OPTICS [TAB]';
    opticsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleSettingsDrawer(true);
    });

    const headerDeployBtn = this.makeDeployButton('DEPLOY', true);

    headerActions.append(gunsmithBtn, controlsBtn, opticsBtn, headerDeployBtn);
    header.append(headerLeft, headerActions);

    // =========================================================================
    // Window A — Open-World RP Window (2 neat sub-tabs: SETUP & LOOK | EMPIRE & CAREER)
    // =========================================================================
    const rpWin = document.createElement('div');
    rpWin.className = 'bc-menu-window bc-window-active';

    const rpTabBar = document.createElement('div');
    rpTabBar.className = 'bc-rp-subtabs';

    const rpTabs: Array<{ id: 'setup' | 'empire'; label: string }> = [
      { id: 'setup', label: 'SETUP & LOOK' },
      { id: 'empire', label: 'EMPIRE & CAREER' },
    ];
    for (const t of rpTabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-subtab-btn${t.id === 'setup' ? ' bc-active' : ''}`;
      btn.textContent = t.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setRpSubTab(t.id);
      });
      this.rpSubTabButtons.push({ tab: t.id, btn });
      rpTabBar.appendChild(btn);
    }

    const { arcBlock, prisonBlock } = this.createRpArcAndPrisonControls();

    const rpSetupTab = document.createElement('div');
    rpSetupTab.className = 'bc-rp-subtab-panel bc-subtab-active';
    this.rpSetupTabEl = rpSetupTab;
    rpSetupTab.append(
      this.createMapSelector(true),
      this.createLightingSelector(true),
      arcBlock,
      this.createCustomizationPanel(),
      prisonBlock,
    );

    const rpEmpireTab = document.createElement('div');
    rpEmpireTab.className = 'bc-rp-subtab-panel';
    this.rpEmpireTabEl = rpEmpireTab;
    rpEmpireTab.append(this.createRpEmpirePanel());

    const rpFooter = document.createElement('div');
    rpFooter.className = 'bc-window-footer';
    rpFooter.append(this.makeDeployButton('DEPLOY TO DREADPORT RP'));

    rpWin.append(rpTabBar, rpSetupTab, rpEmpireTab, rpFooter);
    this.menuWindowEls.set('rp', rpWin);

    // =========================================================================
    // Window B — Zombie Horde Window
    // =========================================================================
    const zombieWin = document.createElement('div');
    zombieWin.className = 'bc-menu-window';

    const zombieBanner = document.createElement('div');
    zombieBanner.className = 'bc-zombie-window-banner';
    zombieBanner.textContent =
      'OUTBREAK SURVIVAL // PROGRESSIVE WAVE HORDE • USE FLASHLIGHT [F] & AMMO CRATES';

    const zombieFooter = document.createElement('div');
    zombieFooter.className = 'bc-window-footer';
    const zombieArmoryBtn = document.createElement('button');
    zombieArmoryBtn.type = 'button';
    zombieArmoryBtn.className = 'bc-btn-secondary bc-armory-cta-btn';
    zombieArmoryBtn.textContent = 'GUNSMITH WORKBENCH';
    zombieArmoryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGunsmithOpen(true);
    });
    zombieFooter.append(zombieArmoryBtn, this.makeDeployButton('DEPLOY TO ZOMBIE HORDE'));

    zombieWin.append(
      zombieBanner,
      this.createMapSelector(true, ZOMBIE_MAP_ORDER),
      this.createLightingSelector(true),
      zombieFooter,
    );
    this.menuWindowEls.set('zombie', zombieWin);

    // =========================================================================
    // Window C — Tactical Combat Window
    // =========================================================================
    const combatWin = document.createElement('div');
    combatWin.className = 'bc-menu-window';

    const combatBotWrap = document.createElement('div');
    combatBotWrap.className = 'bc-rp-hub-panel';
    combatBotWrap.appendChild(this.createBotCountSliderControl());

    const combatFooter = document.createElement('div');
    combatFooter.className = 'bc-window-footer';
    combatFooter.append(this.makeDeployButton('DEPLOY TO SECTOR'));

    combatWin.append(
      this.createRpModeSelector(true, COMBAT_MODE_ORDER, 'COMBAT MODE'),
      this.createMapSelector(true),
      this.createLightingSelector(true),
      this.createRpFactionSelector(true),
      combatBotWrap,
      combatFooter,
    );
    this.menuWindowEls.set('combat', combatWin);

    // =========================================================================
    // Window D — Online Multiplayer Window
    // =========================================================================
    const mpWin = document.createElement('div');
    mpWin.className = 'bc-menu-window';

    const mpFooter = document.createElement('div');
    mpFooter.className = 'bc-window-footer';
    mpFooter.append(this.makeDeployButton('DEPLOY TO MULTIPLAYER'));

    mpWin.append(
      this.createMultiplayerPanel(),
      this.createMapSelector(true),
      this.createRpModeSelector(true, RP_MODE_ORDER, 'MATCH MODE'),
      mpFooter,
    );
    this.menuWindowEls.set('multiplayer', mpWin);

    // =========================================================================
    // Window E — Controls & Input Window
    // =========================================================================
    const controlsWin = document.createElement('div');
    controlsWin.className = 'bc-menu-window';

    const inputHeader = document.createElement('div');
    inputHeader.className = 'bc-controls-input-head';
    const inputLbl = document.createElement('span');
    inputLbl.className = 'bc-briefing-selector-label';
    inputLbl.style.marginBottom = '0';
    inputLbl.textContent = 'INPUT DEVICE // KB+M • PS5 DUALSENSE • TOUCH';
    const touchPill = document.createElement('span');
    touchPill.className = 'bc-mp-status-pill';
    touchPill.textContent = 'TOUCH: AUTO ON MOBILE';
    inputHeader.append(inputLbl, touchPill);

    const inputSelector = this.createInputModeSelector();

    const audioRow = document.createElement('div');
    audioRow.className = 'bc-controls-audio-row';
    const audioLbl = document.createElement('span');
    audioLbl.className = 'bc-briefing-selector-label';
    audioLbl.style.marginBottom = '0';
    audioLbl.textContent = 'REACTIVE NPC SPEECH // LIVE CAPTIONS & TTS';

    const voiceToggleBtn = document.createElement('button');
    voiceToggleBtn.type = 'button';
    voiceToggleBtn.className = 'bc-voice-toggle-btn';
    voiceToggleBtn.textContent = `NPC VOICE TTS: ${this.voiceTtsEnabled ? 'ON' : 'OFF'}`;
    voiceToggleBtn.classList.toggle('bc-voice-off', !this.voiceTtsEnabled);
    voiceToggleBtn.setAttribute('aria-pressed', String(this.voiceTtsEnabled));
    voiceToggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setVoiceEnabled(!this.voiceTtsEnabled);
      this.onVoiceToggleCb?.(this.voiceTtsEnabled);
    });
    this.voiceToggleBtn = voiceToggleBtn;
    audioRow.append(audioLbl, voiceToggleBtn);

    const kbLbl = document.createElement('div');
    kbLbl.className = 'bc-briefing-selector-label';
    kbLbl.textContent = 'ACTIVE KEYBINDS';

    const keybinds = document.createElement('div');
    keybinds.className = 'bc-keybinds bc-keybinds-window';
    this.keybindsEl = keybinds;
    this.renderKeybinds();

    const controlsFooter = document.createElement('div');
    controlsFooter.className = 'bc-window-footer';
    controlsFooter.append(this.makeDeployButton('DEPLOY / RESUME'));

    controlsWin.append(inputHeader, inputSelector, audioRow, kbLbl, keybinds, controlsFooter);
    this.menuWindowEls.set('controls', controlsWin);

    card.append(header, rpWin, zombieWin, combatWin, mpWin, controlsWin);
    overlay.appendChild(card);

    return overlay;
  }

  private buildGunsmithModal(): HTMLDivElement {
    const overlay = document.createElement('div');
    overlay.className = 'bc-gunsmith-overlay bc-hidden';
    overlay.addEventListener('mousedown', (e) => e.stopPropagation());
    overlay.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === overlay) {
        this.setGunsmithOpen(false);
      }
    });

    const card = document.createElement('div');
    card.className = 'bc-gunsmith-card';

    const header = document.createElement('div');
    header.className = 'bc-gs-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'bc-gs-title-wrap';
    const kicker = document.createElement('div');
    kicker.className = 'bc-gs-kicker';
    kicker.textContent = 'DREADPORT ARMORY // MODULAR WEAPONS & RARITY GEAR';
    const title = document.createElement('div');
    title.className = 'bc-gs-title';
    title.textContent = 'GUNSMITH // ARMORY WORKBENCH';
    titleWrap.append(kicker, title);

    const headerRight = document.createElement('div');
    headerRight.className = 'bc-gs-header-right';
    const cashEl = document.createElement('div');
    cashEl.className = 'bc-gs-cash';
    cashEl.textContent = 'CASH: $0';
    this.gunsmithCashEl = cashEl;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bc-gs-close-btn';
    closeBtn.textContent = 'CLOSE [ESC]';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setGunsmithOpen(false);
    });
    headerRight.append(cashEl, closeBtn);
    header.append(titleWrap, headerRight);

    const body = document.createElement('div');
    body.className = 'bc-gs-body';

    // Left column: 9 Base Firearms + Named Rarity Variants
    const leftCol = document.createElement('div');
    leftCol.className = 'bc-gs-col';
    const leftTitle = document.createElement('div');
    leftTitle.className = 'bc-gs-section-title';
    leftTitle.textContent = 'FIREARMS & NAMED RARITY VARIANTS';
    const weaponList = document.createElement('div');
    weaponList.className = 'bc-gs-weapon-list';
    this.gunsmithWeaponListEl = weaponList;
    leftCol.append(leftTitle, weaponList);

    // Middle column: 6 Modular Parts + Ammo Type
    const midCol = document.createElement('div');
    midCol.className = 'bc-gs-col';
    const partsTitle = document.createElement('div');
    partsTitle.className = 'bc-gs-section-title';
    partsTitle.textContent = 'MODULAR PARTS (6 REAL-LIFE SLOTS)';
    const partsGrid = document.createElement('div');
    partsGrid.className = 'bc-gs-parts-grid';
    this.gunsmithPartsGridEl = partsGrid;

    const ammoTitle = document.createElement('div');
    ammoTitle.className = 'bc-gs-section-title';
    ammoTitle.textContent = 'AMMUNITION TYPE';
    const ammoRow = document.createElement('div');
    ammoRow.className = 'bc-gs-ammo-row';
    this.gunsmithAmmoRowEl = ammoRow;

    const feedback = document.createElement('div');
    feedback.className = 'bc-gs-feedback';
    this.gunsmithFeedbackEl = feedback;

    midCol.append(partsTitle, partsGrid, ammoTitle, ammoRow, feedback);

    // Right column: Live Stat Bars + Rarity Armor & Backpacks
    const rightCol = document.createElement('div');
    rightCol.className = 'bc-gs-col';
    const statsTitle = document.createElement('div');
    statsTitle.className = 'bc-gs-section-title';
    statsTitle.textContent = 'LIVE BALLISTICS & STATS';
    const statsEl = document.createElement('div');
    statsEl.className = 'bc-gs-col';
    this.gunsmithStatsEl = statsEl;

    const gearTitle = document.createElement('div');
    gearTitle.className = 'bc-gs-section-title';
    gearTitle.textContent = 'RARITY ARMOR & BACKPACKS';
    const gearEl = document.createElement('div');
    gearEl.className = 'bc-gs-col';
    this.gunsmithGearEl = gearEl;

    rightCol.append(statsTitle, statsEl, gearTitle, gearEl);

    body.append(leftCol, midCol, rightCol);
    card.append(header, body);
    overlay.appendChild(card);
    return overlay;
  }

  private renderGunsmithModal(): void {
    const gs = this.gunsmithRef;
    if (!gs || !this.gunsmithWeaponListEl || !this.gunsmithPartsGridEl || !this.gunsmithAmmoRowEl || !this.gunsmithStatsEl || !this.gunsmithGearEl) {
      return;
    }
    const catalog = gs.getCatalog();
    const owned = new Set(gs.getOwnedIds());
    const activeWeaponId = gs.getActiveWeaponId();
    const activeBlueprint = gs.getActiveBlueprint(activeWeaponId);
    const activeVariantId = (activeBlueprint as { variantId?: string }).variantId;
    const cash = this.gunsmithGetCash ? this.gunsmithGetCash() : 0;

    if (this.gunsmithCashEl) {
      this.gunsmithCashEl.textContent = `CASH: $${cash.toLocaleString()}`;
    }

    const setFeedback = (msg: string): void => {
      if (this.gunsmithFeedbackEl) {
        this.gunsmithFeedbackEl.textContent = msg;
      }
    };

    const tryUnlock = (id: string, label: string): boolean => {
      if (owned.has(id)) return true;
      const currentCash = this.gunsmithGetCash ? this.gunsmithGetCash() : 0;
      const res = gs.unlockItem(id, currentCash);
      if (!res.ok) {
        setFeedback(`INSUFFICIENT CASH FOR ${label.toUpperCase()}`);
        return false;
      }
      if (res.cost > 0 && this.gunsmithSpendCash) {
        this.gunsmithSpendCash(res.cost);
      }
      setFeedback(`PURCHASED & EQUIPPED: ${label.toUpperCase()} (-$${res.cost.toLocaleString()})`);
      return true;
    };

    // 1. Weapons + Named Variants list
    this.gunsmithWeaponListEl.innerHTML = '';
    for (const w of catalog.weapons) {
      const isOwned = owned.has(w.id);
      const isActive = activeWeaponId === w.id && !activeVariantId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-gs-item-btn bc-rarity-${w.rarity}${isActive ? ' bc-active' : ''}`;
      const top = document.createElement('div');
      top.className = 'bc-gs-item-top';
      const name = document.createElement('span');
      name.className = 'bc-gs-item-name';
      name.textContent = w.name;
      const price = document.createElement('span');
      price.className = `bc-gs-price-tag${isOwned ? ' bc-owned' : ''}`;
      price.textContent = isActive ? 'EQUIPPED' : isOwned ? 'OWNED' : `$${w.price.toLocaleString()}`;
      top.append(name, price);
      const meta = document.createElement('div');
      meta.className = 'bc-gs-item-meta';
      meta.innerHTML = `<span class="bc-rarity-pill bc-r-${w.rarity}">${RARITY_LABELS[w.rarity]}</span> ${w.caliber} • ${w.category.toUpperCase()}`;
      btn.append(top, meta);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!tryUnlock(w.id, w.name)) return;
        gs.equipWeapon(w.id);
        this.gunsmithOnLoadoutChanged?.();
        this.renderGunsmithModal();
      });
      this.gunsmithWeaponListEl.appendChild(btn);
    }

    for (const v of catalog.namedVariants) {
      const isOwned = owned.has(v.variantId);
      const isActive = activeVariantId === v.variantId;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-gs-item-btn bc-rarity-${v.rarity}${isActive ? ' bc-active' : ''}`;
      const top = document.createElement('div');
      top.className = 'bc-gs-item-top';
      const name = document.createElement('span');
      name.className = 'bc-gs-item-name';
      name.textContent = v.namedVariant;
      const price = document.createElement('span');
      price.className = `bc-gs-price-tag${isOwned ? ' bc-owned' : ''}`;
      price.textContent = isActive ? 'EQUIPPED' : isOwned ? 'OWNED' : `$${v.price.toLocaleString()}`;
      top.append(name, price);
      const meta = document.createElement('div');
      meta.className = 'bc-gs-item-meta';
      meta.innerHTML = `<span class="bc-rarity-pill bc-r-${v.rarity}">${RARITY_LABELS[v.rarity]}</span> ${v.name} • ${v.caliber}`;
      btn.append(top, meta);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!tryUnlock(v.variantId, v.namedVariant)) return;
        gs.equipWeapon(v.variantId);
        this.gunsmithOnLoadoutChanged?.();
        this.renderGunsmithModal();
      });
      this.gunsmithWeaponListEl.appendChild(btn);
    }

    // 2. 6 Modular Parts
    const equippedParts = gs.getEquippedParts(activeWeaponId);
    this.gunsmithPartsGridEl.innerHTML = '';
    for (const slot of GUNSMITH_SLOT_ORDER) {
      const box = document.createElement('div');
      box.className = 'bc-gs-slot-box';
      const lbl = document.createElement('div');
      lbl.className = 'bc-gs-slot-label';
      lbl.textContent = GUNSMITH_SLOT_LABELS[slot];
      const pills = document.createElement('div');
      pills.className = 'bc-gs-part-pills';

      const slotParts = catalog.parts.filter(
        (p) =>
          p.slot === slot &&
          (!p.compatible || p.compatible.includes(activeBlueprint.category)),
      );
      for (const part of slotParts) {
        const isOwned = owned.has(part.id);
        const isEquipped = equippedParts[slot] === part.id;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `bc-gs-part-btn bc-rarity-${part.rarity}${isEquipped ? ' bc-active' : ''}`;
        const nSpan = document.createElement('span');
        nSpan.textContent = part.name;
        const pSpan = document.createElement('span');
        pSpan.className = `bc-gs-price-tag${isOwned ? ' bc-owned' : ''}`;
        pSpan.textContent = isEquipped ? 'ON' : isOwned ? 'OWN' : `$${part.price}`;
        btn.append(nSpan, pSpan);
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!tryUnlock(part.id, part.name)) return;
          gs.equipPart(activeWeaponId, slot, part.id);
          this.gunsmithOnLoadoutChanged?.();
          this.renderGunsmithModal();
        });
        pills.appendChild(btn);
      }

      box.append(lbl, pills);
      this.gunsmithPartsGridEl.appendChild(box);
    }

    // 3. Ammo Type
    const stats = gs.computeStats(activeWeaponId);
    this.gunsmithAmmoRowEl.innerHTML = '';
    for (const ammo of catalog.ammoTypes) {
      const isOwned = owned.has(ammo.id);
      const isEquipped = stats.ammoType === ammo.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-preset-btn${isEquipped ? ' bc-active' : ''}`;
      btn.textContent = isOwned
        ? ammo.id.toUpperCase()
        : `${ammo.id.toUpperCase()} ($${ammo.price})`;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!tryUnlock(ammo.id, ammo.name)) return;
        gs.setAmmoType(activeWeaponId, ammo.id as AmmoTypeId);
        this.gunsmithOnLoadoutChanged?.();
        this.renderGunsmithModal();
      });
      this.gunsmithAmmoRowEl.appendChild(btn);
    }

    // 4. Live Stat Bars
    this.gunsmithStatsEl.innerHTML = '';
    const statRows: Array<{ label: string; value: string; pct: number; warn?: boolean }> = [
      { label: 'DAMAGE', value: `${Math.round(stats.damage)}`, pct: Math.min(100, (stats.damage / 160) * 100) },
      { label: 'FIRE RATE', value: `${Math.round(stats.rpm)} RPM`, pct: Math.min(100, (stats.rpm / 1000) * 100) },
      { label: 'VELOCITY', value: `${Math.round(stats.velocity)} m/s`, pct: Math.min(100, (stats.velocity / 1100) * 100) },
      {
        label: 'RECOIL CTRL',
        value: `${Math.round(Math.max(10, (2 - stats.recoilMul) * 55))}%`,
        pct: Math.min(100, Math.max(10, (2 - stats.recoilMul) * 55)),
      },
      {
        label: 'ACCURACY',
        value: `${stats.spreadMoa.toFixed(2)} MOA`,
        pct: Math.min(100, Math.max(12, 100 - stats.spreadMoa * 16)),
      },
      {
        label: 'ARMOR PEN',
        value: `${Math.round(stats.armorPen * 100)}%`,
        pct: Math.min(100, stats.armorPen * 100),
        warn: stats.armorPen >= 0.7,
      },
      {
        label: 'MAG / SUPP',
        value: `${stats.magSize} RDS • ${stats.suppressed ? 'SUPPRESSED' : 'LOUD'}`,
        pct: Math.min(100, (stats.magSize / 60) * 100),
      },
    ];
    for (const row of statRows) {
      const wrap = document.createElement('div');
      wrap.className = 'bc-gs-stat-row';
      const head = document.createElement('div');
      head.className = 'bc-gs-stat-head';
      head.innerHTML = `<span>${row.label}</span><span>${row.value}</span>`;
      const track = document.createElement('div');
      track.className = 'bc-gs-stat-track';
      const fill = document.createElement('div');
      fill.className = `bc-gs-stat-fill${row.warn ? ' bc-fill-warn' : ''}`;
      fill.style.width = `${Math.round(row.pct)}%`;
      track.appendChild(fill);
      wrap.append(head, track);
      this.gunsmithStatsEl.appendChild(wrap);
    }

    // 5. Rarity Armor & Backpacks
    const equippedGear = gs.getEquippedGear();
    this.gunsmithGearEl.innerHTML = '';
    for (const gear of catalog.gear) {
      const isOwned = owned.has(gear.id);
      const isEquipped = equippedGear[gear.slot]?.id === gear.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `bc-gs-part-btn bc-rarity-${gear.rarity}${isEquipped ? ' bc-active' : ''}`;
      const nSpan = document.createElement('span');
      nSpan.textContent = `${gear.slot === 'armor' ? '[ARM]' : '[BAG]'} ${gear.name}`;
      const pSpan = document.createElement('span');
      pSpan.className = `bc-gs-price-tag${isOwned ? ' bc-owned' : ''}`;
      pSpan.textContent = isEquipped ? 'ON' : isOwned ? 'OWN' : `$${gear.price}`;
      btn.append(nSpan, pSpan);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!tryUnlock(gear.id, gear.name)) return;
        gs.equipGear(gear.slot, gear.id);
        this.gunsmithOnLoadoutChanged?.();
        this.renderGunsmithModal();
      });
      this.gunsmithGearEl.appendChild(btn);
    }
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
