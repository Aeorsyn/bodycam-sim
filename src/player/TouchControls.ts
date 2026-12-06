export interface TouchSnapshot {
  active: boolean;
  moveX: number;       // -1..1
  moveY: number;       // -1..1 (forward positive)
  lookDeltaX: number;  // accumulated pixels since last poll
  lookDeltaY: number;
  sprint: boolean;
  fireHeld: boolean;
  aimHeld: boolean;
  focusAdsHeld: boolean;
  focusAdsTogglePressed: boolean;
  opticCyclePressed: boolean;
  reloadPressed: boolean;
  crouchTogglePressed: boolean;
  leanLeftHeld: boolean;
  leanRightHeld: boolean;
  weaponTogglePressed: boolean;
  flashlightPressed: boolean;
  menuPressed: boolean;
  fragPressed: boolean;
  flashPressed: boolean;
  c4PlantPressed: boolean;
  c4DetonatePressed: boolean;
  interactPressed: boolean;
}

const STYLE_ID = 'bc-touch-controls-style';
const STICK_MAX_RADIUS = 50;
const STICK_DEADZONE = 0.11;
const SPRINT_THRESHOLD = 0.88;
const MAX_LOOK_STEP_PX = 120;

// Non-linear right-side look acceleration curve parameters (px/s -> sensitivity multiplier)
const LOOK_PRECISION_GAIN = 0.48;   // Slow micro-drags for steady Focus ADS headshots
const LOOK_TRACK_GAIN = 1.0;        // Mid-speed 1:1 target tracking
const LOOK_SWIPE_BOOST = 0.95;      // Additional turn gain on fast flick swipes (up to 1.95x)
const LOOK_PRECISION_LOW_SPEED = 45;
const LOOK_PRECISION_HIGH_SPEED = 260;
const LOOK_TURN_LOW_SPEED = 260;
const LOOK_TURN_HIGH_SPEED = 1150;

const TOUCH_CSS = `
.bc-touch-root {
  position: fixed;
  inset: 0;
  z-index: 25;
  pointer-events: none;
  touch-action: none;
  overscroll-behavior: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
  font-family: ui-monospace, 'SFMono-Regular', 'JetBrains Mono', 'Fira Code', Menlo, Monaco, Consolas, monospace;
}

.bc-touch-root.bc-touch-hidden {
  display: none !important;
}

/* Left 45%: dynamic floating virtual thumbstick touch area */
.bc-touch-move-zone {
  position: absolute;
  top: 0;
  left: 0;
  width: 45%;
  height: 100%;
  pointer-events: auto;
  touch-action: none;
  overscroll-behavior: none;
}

/* Right 55%: smooth non-linear touch-drag camera look area */
.bc-touch-look-zone {
  position: absolute;
  top: 0;
  right: 0;
  width: 55%;
  height: 100%;
  pointer-events: auto;
  touch-action: none;
  overscroll-behavior: none;
}

/* Dynamic floating virtual thumbstick ring + knob (subtle resting guide when idle) */
.bc-touch-stick-base {
  position: absolute;
  left: calc(max(24px, env(safe-area-inset-left, 0px) + 18px) + 60px);
  bottom: calc(max(24px, env(safe-area-inset-bottom, 0px) + 18px) + 60px);
  width: 120px;
  height: 120px;
  margin-left: -60px;
  margin-bottom: -60px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(12, 18, 24, 0.16) 0%, rgba(7, 10, 14, 0.34) 100%);
  border: 1.5px solid rgba(215, 232, 245, 0.2);
  box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.4), 0 0 12px rgba(0, 0, 0, 0.2);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  pointer-events: none;
  opacity: 0.36;
  transition: opacity 0.14s ease, border-color 0.12s ease, box-shadow 0.12s ease;
}

.bc-touch-stick-base::before {
  content: '';
  position: absolute;
  inset: 14px;
  border-radius: 50%;
  border: 1px dashed rgba(215, 232, 245, 0.14);
  pointer-events: none;
}

.bc-touch-stick-base.bc-active {
  opacity: 0.94;
  border-color: rgba(120, 218, 255, 0.62);
  box-shadow: inset 0 0 18px rgba(76, 198, 255, 0.14), 0 0 14px rgba(0, 0, 0, 0.38);
}

.bc-touch-stick-base.bc-sprint {
  border-color: rgba(92, 225, 255, 0.96);
  box-shadow: inset 0 0 22px rgba(76, 198, 255, 0.3), 0 0 18px rgba(76, 198, 255, 0.38);
}

.bc-touch-stick-knob {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 46px;
  height: 46px;
  margin-left: -23px;
  margin-top: -23px;
  border-radius: 50%;
  background: radial-gradient(circle at 38% 35%, rgba(235, 246, 255, 0.42), rgba(14, 20, 28, 0.78));
  border: 1.5px solid rgba(226, 240, 250, 0.58);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.52);
  transform: translate3d(0, 0, 0);
  will-change: transform;
}

.bc-touch-stick-base.bc-active .bc-touch-stick-knob {
  border-color: rgba(155, 232, 255, 0.85);
}

.bc-touch-stick-sprint-tag {
  position: absolute;
  left: 50%;
  top: -19px;
  transform: translateX(-50%);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.15em;
  color: #5ce1ff;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95);
  opacity: 0;
  transition: opacity 0.1s ease;
  white-space: nowrap;
}

.bc-touch-stick-base.bc-sprint .bc-touch-stick-sprint-tag {
  opacity: 1;
}

/* Shared Axon-tactical translucent button styling */
.bc-touch-btn {
  position: relative;
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  touch-action: none;
  background: rgba(7, 10, 14, 0.48);
  border: 1px solid rgba(220, 234, 246, 0.24);
  color: rgba(235, 244, 250, 0.92);
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.1em;
  line-height: 1.05;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
  border-radius: 6px;
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.36);
  transition: background 0.06s ease, border-color 0.06s ease, transform 0.06s ease, box-shadow 0.06s ease;
}

.bc-touch-btn.bc-pressed {
  background: rgba(76, 198, 255, 0.34);
  border-color: rgba(135, 224, 255, 0.95);
  color: #f7fdff;
  box-shadow: 0 0 14px rgba(76, 198, 255, 0.48), inset 0 0 8px rgba(135, 224, 255, 0.22);
  transform: scale(0.93);
}

/* Top-left: Q/E lean pills + optional secondary claw FIRE trigger */
.bc-touch-top-left {
  position: absolute;
  top: max(12px, env(safe-area-inset-top, 0px) + 8px);
  left: max(14px, env(safe-area-inset-left, 0px) + 10px);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  pointer-events: none;
}

.bc-touch-lean-row {
  display: flex;
  gap: 8px;
  pointer-events: none;
}

.bc-touch-lean-btn {
  width: 46px;
  height: 36px;
  font-size: 11px;
}

/* Compact secondary 3-finger claw FIRE button */
.bc-touch-claw-fire-btn {
  width: 58px;
  height: 58px;
  border-radius: 50%;
  font-size: 10px;
  letter-spacing: 0.12em;
  background: rgba(170, 36, 30, 0.22);
  border: 1.5px solid rgba(255, 118, 102, 0.44);
  color: rgba(255, 240, 238, 0.88);
  box-shadow: 0 0 12px rgba(200, 42, 34, 0.18), inset 0 0 10px rgba(255, 100, 86, 0.1);
}

.bc-touch-claw-fire-btn.bc-pressed {
  background: rgba(235, 58, 46, 0.56);
  border-color: rgba(255, 160, 146, 0.98);
  color: #ffffff;
  box-shadow: 0 0 20px rgba(255, 78, 62, 0.6), inset 0 0 12px rgba(255, 150, 138, 0.26);
  transform: scale(0.92);
}

/* Compact SEMI FIRE button directly above left thumbstick (shown when ADS is open) */
.bc-touch-semi-fire-btn {
  position: absolute;
  left: calc(max(24px, env(safe-area-inset-left, 0px) + 18px) + 60px);
  bottom: calc(max(24px, env(safe-area-inset-bottom, 0px) + 18px) + 144px);
  width: 96px;
  height: 40px;
  margin-left: -48px;
  border-radius: 20px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.13em;
  background: linear-gradient(180deg, rgba(220, 96, 36, 0.42), rgba(160, 42, 22, 0.52));
  border: 1.5px solid rgba(255, 172, 92, 0.78);
  color: #fff6eb;
  box-shadow: 0 0 16px rgba(235, 108, 40, 0.34), inset 0 0 10px rgba(255, 184, 112, 0.18);
  opacity: 0;
  visibility: hidden;
  pointer-events: none;
  transform: translateY(6px) scale(0.92);
  transition: opacity 0.12s ease, visibility 0.12s ease, transform 0.1s ease, background 0.06s ease, border-color 0.06s ease, box-shadow 0.06s ease;
}

.bc-touch-semi-fire-btn.bc-ads-open {
  opacity: 1;
  visibility: visible;
  pointer-events: auto;
  transform: translateY(0) scale(1);
}

.bc-touch-semi-fire-btn.bc-ads-open.bc-pressed {
  background: linear-gradient(180deg, rgba(255, 126, 52, 0.74), rgba(212, 54, 28, 0.74));
  border-color: rgba(255, 220, 162, 0.98);
  color: #ffffff;
  box-shadow: 0 0 22px rgba(255, 124, 48, 0.68), inset 0 0 12px rgba(255, 214, 152, 0.32);
  transform: scale(0.93);
}

/* Top-right: MENU pill + ordnance strip (clear of thumb arc) */
.bc-touch-top-right {
  position: absolute;
  top: max(12px, env(safe-area-inset-top, 0px) + 8px);
  right: max(14px, env(safe-area-inset-right, 0px) + 10px);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  pointer-events: none;
}

.bc-touch-menu-btn {
  height: 32px;
  padding: 0 12px;
  font-size: 10px;
  letter-spacing: 0.14em;
}

.bc-touch-ordnance-row {
  display: flex;
  gap: 6px;
  pointer-events: none;
}

.bc-touch-ord-btn {
  min-width: 42px;
  height: 28px;
  padding: 0 7px;
  font-size: 9.5px;
  letter-spacing: 0.08em;
  background: rgba(7, 10, 14, 0.44);
  border-color: rgba(240, 210, 150, 0.28);
  color: rgba(246, 232, 200, 0.92);
}

.bc-touch-ord-btn.bc-pressed {
  background: rgba(240, 185, 76, 0.34);
  border-color: rgba(255, 220, 140, 0.95);
  box-shadow: 0 0 12px rgba(245, 188, 72, 0.42);
}

.bc-touch-ord-det-btn {
  background: rgba(165, 32, 28, 0.3);
  border-color: rgba(255, 105, 92, 0.54);
  color: #ffdcd8;
}

.bc-touch-ord-det-btn.bc-pressed {
  background: rgba(235, 52, 42, 0.58);
  border-color: rgba(255, 154, 142, 0.98);
  box-shadow: 0 0 14px rgba(255, 72, 58, 0.55);
}

/* Bottom-right ergonomic thumb arc (gaps pass through to look zone) */
.bc-touch-right-arc {
  position: absolute;
  right: max(14px, env(safe-area-inset-right, 0px) + 10px);
  bottom: max(14px, env(safe-area-inset-bottom, 0px) + 10px);
  width: 242px;
  height: 204px;
  pointer-events: none;
}

.bc-touch-right-arc .bc-touch-btn {
  position: absolute;
}

/* Primary large right-thumb FIRE trigger */
.bc-touch-fire-btn {
  right: 6px;
  bottom: 8px;
  width: 88px;
  height: 88px;
  border-radius: 50%;
  font-size: 12.5px;
  letter-spacing: 0.15em;
  background: radial-gradient(circle at 42% 38%, rgba(215, 52, 42, 0.34), rgba(145, 24, 20, 0.36));
  border: 1.5px solid rgba(255, 122, 106, 0.64);
  color: #fff4f2;
  box-shadow: 0 0 18px rgba(200, 42, 34, 0.28), inset 0 0 14px rgba(255, 108, 92, 0.16);
}

.bc-touch-fire-btn::after {
  content: '';
  position: absolute;
  inset: 6px;
  border-radius: 50%;
  border: 1px solid rgba(255, 152, 138, 0.24);
  pointer-events: none;
}

.bc-touch-fire-btn.bc-pressed {
  background: radial-gradient(circle at 42% 38%, rgba(255, 74, 58, 0.66), rgba(196, 32, 24, 0.62));
  border-color: rgba(255, 168, 154, 0.98);
  color: #ffffff;
  box-shadow: 0 0 26px rgba(255, 78, 62, 0.62), inset 0 0 16px rgba(255, 160, 146, 0.32);
  transform: scale(0.93);
}

/* Inner combat arc around FIRE */
.bc-touch-aim-btn {
  right: 104px;
  bottom: 14px;
  width: 62px;
  height: 50px;
  border-radius: 8px;
  font-size: 11px;
  border-color: rgba(160, 220, 255, 0.38);
}

.bc-touch-ads-btn {
  right: 108px;
  bottom: 74px;
  width: 56px;
  height: 40px;
  font-size: 10px;
}

.bc-touch-rld-btn {
  right: 12px;
  bottom: 108px;
  width: 54px;
  height: 42px;
  font-size: 10px;
}

.bc-touch-crch-btn {
  right: 76px;
  bottom: 124px;
  width: 54px;
  height: 40px;
  font-size: 10px;
}

/* Outer tactical arc */
.bc-touch-act-btn {
  right: 176px;
  bottom: 20px;
  width: 58px;
  height: 40px;
  font-size: 10px;
  background: rgba(24, 152, 112, 0.32);
  border-color: rgba(112, 240, 192, 0.64);
  color: #e6fff5;
}

.bc-touch-act-btn.bc-pressed {
  background: rgba(54, 210, 152, 0.56);
  border-color: rgba(168, 255, 224, 0.98);
  box-shadow: 0 0 16px rgba(72, 232, 168, 0.5);
}

.bc-touch-optic-btn {
  right: 176px;
  bottom: 76px;
  width: 58px;
  height: 36px;
  font-size: 9.5px;
}

.bc-touch-wpn-btn {
  right: 140px;
  bottom: 124px;
  width: 54px;
  height: 36px;
  font-size: 10px;
}

.bc-touch-lgt-btn {
  right: 12px;
  bottom: 160px;
  width: 52px;
  height: 36px;
  font-size: 10px;
}

@media (max-height: 460px) {
  .bc-touch-top-left {
    gap: 7px;
  }
  .bc-touch-lean-btn {
    width: 42px;
    height: 32px;
    font-size: 10px;
  }
  .bc-touch-claw-fire-btn {
    width: 48px;
    height: 48px;
    font-size: 9px;
  }
  .bc-touch-semi-fire-btn {
    bottom: calc(max(18px, env(safe-area-inset-bottom, 0px) + 14px) + 132px);
    width: 86px;
    height: 34px;
    margin-left: -43px;
    font-size: 9px;
  }
  .bc-touch-top-right {
    gap: 6px;
  }
  .bc-touch-menu-btn {
    height: 28px;
    padding: 0 10px;
    font-size: 9.5px;
  }
  .bc-touch-ord-btn {
    min-width: 38px;
    height: 24px;
    padding: 0 6px;
    font-size: 8.5px;
  }
  .bc-touch-right-arc {
    width: 208px;
    height: 172px;
  }
  .bc-touch-fire-btn {
    right: 4px;
    bottom: 6px;
    width: 74px;
    height: 74px;
    font-size: 11px;
  }
  .bc-touch-aim-btn {
    right: 88px;
    bottom: 10px;
    width: 54px;
    height: 42px;
    font-size: 10px;
  }
  .bc-touch-act-btn {
    right: 150px;
    bottom: 14px;
    width: 50px;
    height: 34px;
    font-size: 9.5px;
  }
  .bc-touch-ads-btn {
    right: 90px;
    bottom: 60px;
    width: 50px;
    height: 34px;
    font-size: 9.5px;
  }
  .bc-touch-optic-btn {
    right: 150px;
    bottom: 60px;
    width: 50px;
    height: 32px;
    font-size: 9px;
  }
  .bc-touch-rld-btn {
    right: 8px;
    bottom: 90px;
    width: 48px;
    height: 36px;
    font-size: 9.5px;
  }
  .bc-touch-crch-btn {
    right: 64px;
    bottom: 104px;
    width: 48px;
    height: 34px;
    font-size: 9.5px;
  }
  .bc-touch-wpn-btn {
    right: 120px;
    bottom: 104px;
    width: 48px;
    height: 32px;
    font-size: 9.5px;
  }
  .bc-touch-lgt-btn {
    right: 8px;
    bottom: 134px;
    width: 46px;
    height: 32px;
    font-size: 9.5px;
  }
}
`;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function detectTouchCapable(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const hasTouch = 'ontouchstart' in window || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
  return coarse || hasTouch;
}

function findTouchById(list: TouchList, id: number): Touch | null {
  for (let i = 0; i < list.length; i++) {
    if (list[i].identifier === id) return list[i];
  }
  return null;
}

/**
 * Responsive Axon-tactical multi-touch overlay & input adapter for mobile phones and tablets.
 */
export class TouchControls {
  private parent: HTMLElement | null = null;
  private root: HTMLDivElement | null = null;
  private moveZone: HTMLDivElement | null = null;
  private lookZone: HTMLDivElement | null = null;
  private stickBase: HTMLDivElement | null = null;
  private stickKnob: HTMLDivElement | null = null;

  private detectedTouch: boolean;
  private forceEnabled: boolean | null = null;
  private hidden = false;

  // Virtual thumbstick state
  private moveTouchId: number | null = null;
  private stickOriginX = 0;
  private stickOriginY = 0;
  private moveX = 0;
  private moveY = 0;
  private sprint = false;

  // Touch-drag look state
  private lookTouchId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;
  private lookLastTime = 0;
  private lookDeltaX = 0;
  private lookDeltaY = 0;

  // Continuous hold states (primary + claw FIRE engage Focus ADS + Fire; SEMI FIRE fires without altering Focus ADS)
  private primaryFireHeld = false;
  private clawFireHeld = false;
  private semiFireHeld = false;
  private fireHeld = false;
  private focusAdsHeld = false;
  private aimBtnHeld = false;
  private leanLeftHeld = false;
  private leanRightHeld = false;
  private adsOpen = false;

  // Track independent multi-touch IDs for all continuous hold/drag buttons
  private fireTouchId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;
  private fireLastTime = 0;
  private clawFireTouchId: number | null = null;
  private semiFireTouchId: number | null = null;
  private aimTouchId: number | null = null;
  private aimLastX = 0;
  private aimLastY = 0;
  private aimLastTime = 0;
  private leanLeftTouchId: number | null = null;
  private leanRightTouchId: number | null = null;

  private fireBtn: HTMLButtonElement | null = null;
  private clawFireBtn: HTMLButtonElement | null = null;
  private semiFireBtn: HTMLButtonElement | null = null;
  private aimBtn: HTMLButtonElement | null = null;
  private leanLeftBtn: HTMLButtonElement | null = null;
  private leanRightBtn: HTMLButtonElement | null = null;

  // Timestamp of most recent touch event (blocks synthetic ghost mouse events on mobile WebViews)
  private lastTouchTime = 0;

  // Rising-edge press queues (consumed on poll)
  private focusAdsTogglePressed = false;
  private opticCyclePressed = false;
  private reloadPressed = false;
  private crouchTogglePressed = false;
  private weaponTogglePressed = false;
  private flashlightPressed = false;
  private menuPressed = false;
  private fragPressed = false;
  private flashPressed = false;
  private c4PlantPressed = false;
  private c4DetonatePressed = false;
  private interactPressed = false;

  private buttons: HTMLButtonElement[] = [];
  private holdResets: Array<() => void> = [];
  private cleanups: Array<() => void> = [];

  constructor(parent?: HTMLElement) {
    this.detectedTouch = detectTouchCapable();
    if (typeof document === 'undefined') return;

    this.parent = parent ?? document.body;
    this.injectStyles();
    this.buildDom();
    this.bindEvents();
    this.updateVisibility();

    // Auto-reveal on first touch for hybrid touch devices if not explicitly forced off
    const onFirstTouch = (): void => {
      this.detectedTouch = true;
      this.updateVisibility();
    };
    window.addEventListener('touchstart', onFirstTouch, { passive: true, once: true });
    this.cleanups.push(() => window.removeEventListener('touchstart', onFirstTouch));
  }

  public setForceEnabled(enabled: boolean): void {
    this.forceEnabled = enabled;
    if (!enabled) this.resetAllInputs();
    this.updateVisibility();
  }

  public setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    if (hidden) this.resetAllInputs();
    this.updateVisibility();
  }

  public setAdsOpen(open: boolean): void {
    if (this.adsOpen === open) return;
    this.adsOpen = open;
    this.semiFireBtn?.classList.toggle('bc-ads-open', open);
    if (!open && (this.semiFireHeld || this.semiFireTouchId !== null)) {
      this.semiFireTouchId = null;
      this.semiFireHeld = false;
      this.semiFireBtn?.classList.remove('bc-pressed');
      this.syncFireState();
    }
  }

  public isVisible(): boolean {
    const enabled = this.forceEnabled !== null ? this.forceEnabled : this.detectedTouch;
    return enabled && !this.hidden;
  }

  public poll(): TouchSnapshot {
    const visible = this.isVisible();
    // Holding primary FIRE or top-left claw FIRE engages FULL Focus ADS + aiming + firing;
    // tapping/holding SEMI FIRE fires without toggling or dropping Focus ADS.
    const effectiveAimHeld = this.aimBtnHeld || this.focusAdsHeld;
    // Suppress auto-sprint whenever firing or aiming so walk + aim + shoot is never interrupted
    const effectiveSprint = this.sprint && !effectiveAimHeld && !this.fireHeld;

    const snap: TouchSnapshot = {
      active: visible,
      moveX: visible ? this.moveX : 0,
      moveY: visible ? this.moveY : 0,
      lookDeltaX: visible ? this.lookDeltaX : 0,
      lookDeltaY: visible ? this.lookDeltaY : 0,
      sprint: visible ? effectiveSprint : false,
      fireHeld: visible ? this.fireHeld : false,
      aimHeld: visible ? effectiveAimHeld : false,
      focusAdsHeld: visible ? this.focusAdsHeld : false,
      focusAdsTogglePressed: visible ? this.focusAdsTogglePressed : false,
      opticCyclePressed: visible ? this.opticCyclePressed : false,
      reloadPressed: visible ? this.reloadPressed : false,
      crouchTogglePressed: visible ? this.crouchTogglePressed : false,
      leanLeftHeld: visible ? this.leanLeftHeld : false,
      leanRightHeld: visible ? this.leanRightHeld : false,
      weaponTogglePressed: visible ? this.weaponTogglePressed : false,
      flashlightPressed: visible ? this.flashlightPressed : false,
      menuPressed: visible ? this.menuPressed : false,
      fragPressed: visible ? this.fragPressed : false,
      flashPressed: visible ? this.flashPressed : false,
      c4PlantPressed: visible ? this.c4PlantPressed : false,
      c4DetonatePressed: visible ? this.c4DetonatePressed : false,
      interactPressed: visible ? this.interactPressed : false,
    };

    // Consume accumulated look deltas and rising-edge button presses
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.focusAdsTogglePressed = false;
    this.opticCyclePressed = false;
    this.reloadPressed = false;
    this.crouchTogglePressed = false;
    this.weaponTogglePressed = false;
    this.flashlightPressed = false;
    this.menuPressed = false;
    this.fragPressed = false;
    this.flashPressed = false;
    this.c4PlantPressed = false;
    this.c4DetonatePressed = false;
    this.interactPressed = false;

    return snap;
  }

  public dispose(): void {
    this.resetAllInputs();
    for (const fn of this.cleanups) fn();
    this.cleanups.length = 0;
    this.holdResets.length = 0;
    this.buttons.length = 0;
    if (this.root && this.root.parentElement) {
      this.root.parentElement.removeChild(this.root);
    }
    this.root = null;
    this.moveZone = null;
    this.lookZone = null;
    this.stickBase = null;
    this.stickKnob = null;
    this.fireBtn = null;
    this.clawFireBtn = null;
    this.semiFireBtn = null;
    this.aimBtn = null;
    this.leanLeftBtn = null;
    this.leanRightBtn = null;
  }

  private injectStyles(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = TOUCH_CSS;
    document.head.appendChild(style);
  }

  private buildDom(): void {
    const root = document.createElement('div');
    root.id = 'bc-touch-controls';
    root.className = 'bc-touch-root';

    // Full-height left 45% move zone & right 55% look zone
    const moveZone = document.createElement('div');
    moveZone.className = 'bc-touch-move-zone';
    const lookZone = document.createElement('div');
    lookZone.className = 'bc-touch-look-zone';

    // Dynamic floating virtual thumbstick visuals
    const stickBase = document.createElement('div');
    stickBase.className = 'bc-touch-stick-base';
    const sprintTag = document.createElement('div');
    sprintTag.className = 'bc-touch-stick-sprint-tag';
    sprintTag.textContent = 'SPRINT';
    const stickKnob = document.createElement('div');
    stickKnob.className = 'bc-touch-stick-knob';
    stickBase.appendChild(sprintTag);
    stickBase.appendChild(stickKnob);

    // Top-left: Q/E lean pills + optional compact 3-finger claw FIRE trigger
    const topLeft = document.createElement('div');
    topLeft.className = 'bc-touch-top-left';
    const leanRow = document.createElement('div');
    leanRow.className = 'bc-touch-lean-row';
    const btnLeanL = this.makeBtn('Q', 'bc-touch-btn bc-touch-lean-btn');
    const btnLeanR = this.makeBtn('E', 'bc-touch-btn bc-touch-lean-btn');
    leanRow.append(btnLeanL, btnLeanR);
    const btnClawFire = this.makeBtn('FIRE', 'bc-touch-btn bc-touch-claw-fire-btn');
    btnClawFire.setAttribute('aria-label', 'Secondary Claw Fire');
    topLeft.append(leanRow, btnClawFire);

    // Top-right: MENU pill + ordnance strip
    const topRight = document.createElement('div');
    topRight.className = 'bc-touch-top-right';
    const btnMenu = this.makeBtn('MENU', 'bc-touch-btn bc-touch-menu-btn');
    const ordnanceRow = document.createElement('div');
    ordnanceRow.className = 'bc-touch-ordnance-row';
    const btnFrag = this.makeBtn('FRAG', 'bc-touch-btn bc-touch-ord-btn');
    const btnFlash = this.makeBtn('FLSH', 'bc-touch-btn bc-touch-ord-btn');
    const btnC4 = this.makeBtn('C4', 'bc-touch-btn bc-touch-ord-btn');
    const btnDet = this.makeBtn('DET', 'bc-touch-btn bc-touch-ord-btn bc-touch-ord-det-btn');
    ordnanceRow.append(btnFrag, btnFlash, btnC4, btnDet);
    topRight.append(btnMenu, ordnanceRow);

    // Bottom-right ergonomic thumb arc
    const rightArc = document.createElement('div');
    rightArc.className = 'bc-touch-right-arc';

    const btnFire = this.makeBtn('FIRE', 'bc-touch-btn bc-touch-fire-btn');
    const btnAim = this.makeBtn('AIM', 'bc-touch-btn bc-touch-aim-btn');
    const btnAds = this.makeBtn('ADS', 'bc-touch-btn bc-touch-ads-btn');
    const btnOptic = this.makeBtn('OPTIC', 'bc-touch-btn bc-touch-optic-btn');
    const btnRld = this.makeBtn('RLD', 'bc-touch-btn bc-touch-rld-btn');
    const btnCrch = this.makeBtn('CRCH', 'bc-touch-btn bc-touch-crch-btn');
    const btnAct = this.makeBtn('ACT', 'bc-touch-btn bc-touch-act-btn');
    const btnWpn = this.makeBtn('WPN', 'bc-touch-btn bc-touch-wpn-btn');
    const btnLgt = this.makeBtn('LGT', 'bc-touch-btn bc-touch-lgt-btn');

    rightArc.append(btnFire, btnAim, btnAds, btnOptic, btnRld, btnCrch, btnAct, btnWpn, btnLgt);

    // Compact SEMI FIRE button directly above left thumbstick (revealed when ADS is open)
    const btnSemiFire = this.makeBtn('SEMI FIRE', 'bc-touch-btn bc-touch-semi-fire-btn');
    btnSemiFire.setAttribute('aria-label', 'Semi-Auto Fire While ADS');

    root.append(moveZone, lookZone, stickBase, btnSemiFire, topLeft, topRight, rightArc);
    this.parent?.appendChild(root);

    this.root = root;
    this.moveZone = moveZone;
    this.lookZone = lookZone;
    this.stickBase = stickBase;
    this.stickKnob = stickKnob;
    this.fireBtn = btnFire;
    this.clawFireBtn = btnClawFire;
    this.semiFireBtn = btnSemiFire;
    this.aimBtn = btnAim;
    this.leanLeftBtn = btnLeanL;
    this.leanRightBtn = btnLeanR;

    // Bind primary FIRE (hold + non-linear drag-to-look, engages FULL Focus ADS + Fire)
    this.bindHoldDragBtn(
      btnFire,
      (v) => {
        this.primaryFireHeld = v;
        this.syncFireState();
      },
      () => this.fireTouchId,
      (id) => { this.fireTouchId = id; },
      () => ({ x: this.fireLastX, y: this.fireLastY, t: this.fireLastTime }),
      (x, y, t) => {
        this.fireLastX = x;
        this.fireLastY = y;
        this.fireLastTime = t;
      },
      10
    );

    // Bind secondary top-left claw FIRE (independent multi-touch ID, engages FULL Focus ADS + Fire)
    this.bindHoldBtn(
      btnClawFire,
      (v) => {
        this.clawFireHeld = v;
        this.syncFireState();
      },
      () => this.clawFireTouchId,
      (id) => { this.clawFireTouchId = id; },
      10
    );

    // Bind SEMI FIRE above left thumbstick (independent multi-touch ID, fires WITHOUT altering Focus ADS)
    this.bindHoldBtn(
      btnSemiFire,
      (v) => {
        this.semiFireHeld = v;
        this.syncFireState();
      },
      () => this.semiFireTouchId,
      (id) => { this.semiFireTouchId = id; },
      8
    );

    // Bind AIM (hold + non-linear drag-to-look)
    this.bindHoldDragBtn(
      btnAim,
      (v) => {
        this.aimBtnHeld = v;
        this.syncSprintVisual();
      },
      () => this.aimTouchId,
      (id) => { this.aimTouchId = id; },
      () => ({ x: this.aimLastX, y: this.aimLastY, t: this.aimLastTime }),
      (x, y, t) => {
        this.aimLastX = x;
        this.aimLastY = y;
        this.aimLastTime = t;
      },
      8
    );

    // Bind Q / E lean holds with tracked touch IDs
    this.bindHoldBtn(
      btnLeanL,
      (v) => { this.leanLeftHeld = v; },
      () => this.leanLeftTouchId,
      (id) => { this.leanLeftTouchId = id; },
      6
    );
    this.bindHoldBtn(
      btnLeanR,
      (v) => { this.leanRightHeld = v; },
      () => this.leanRightTouchId,
      (id) => { this.leanRightTouchId = id; },
      6
    );

    this.bindTapBtn(btnAds, () => { this.focusAdsTogglePressed = true; });
    this.bindTapBtn(btnOptic, () => { this.opticCyclePressed = true; });
    this.bindTapBtn(btnRld, () => { this.reloadPressed = true; });
    this.bindTapBtn(btnCrch, () => { this.crouchTogglePressed = true; });
    this.bindTapBtn(btnWpn, () => { this.weaponTogglePressed = true; });
    this.bindTapBtn(btnLgt, () => { this.flashlightPressed = true; });
    this.bindTapBtn(btnAct, () => { this.interactPressed = true; });
    this.bindTapBtn(btnMenu, () => { this.menuPressed = true; });
    this.bindTapBtn(btnFrag, () => { this.fragPressed = true; });
    this.bindTapBtn(btnFlash, () => { this.flashPressed = true; });
    this.bindTapBtn(btnC4, () => { this.c4PlantPressed = true; });
    this.bindTapBtn(btnDet, () => { this.c4DetonatePressed = true; });
  }

  private makeBtn(label: string, className: string): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.setAttribute('aria-label', label);
    this.buttons.push(btn);
    return btn;
  }

  private triggerHaptic(ms = 8): void {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(ms);
      }
    } catch {
      // Ignore blocked or unsupported Vibration API
    }
  }

  private syncFireState(): void {
    this.fireHeld = this.primaryFireHeld || this.clawFireHeld || this.semiFireHeld;
    this.focusAdsHeld = this.primaryFireHeld || this.clawFireHeld;
    this.syncSprintVisual();
  }

  private isTouchOwned(id: number): boolean {
    return (
      id === this.moveTouchId ||
      id === this.lookTouchId ||
      id === this.fireTouchId ||
      id === this.clawFireTouchId ||
      id === this.semiFireTouchId ||
      id === this.aimTouchId ||
      id === this.leanLeftTouchId ||
      id === this.leanRightTouchId
    );
  }

  private findFirstUnownedTouch(list: TouchList): Touch | null {
    for (let i = 0; i < list.length; i++) {
      if (!this.isTouchOwned(list[i].identifier)) {
        return list[i];
      }
    }
    return null;
  }

  private markTouchActivity(): void {
    this.lastTouchTime = performance.now();
  }

  private isRecentTouch(): boolean {
    return this.lastTouchTime > 0 && performance.now() - this.lastTouchTime < 700;
  }

  /**
   * Apply a smooth velocity-based precision-to-turn acceleration curve to touch look deltas.
   * Slow thumb drags receive damped precision gain for effortless Focus ADS headshots,
   * while fast swipes ramp smoothly up for snappy 90°/180° turns.
   */
  private applyLookDelta(rawDx: number, rawDy: number, dtMs: number): void {
    const dx = clamp(rawDx, -MAX_LOOK_STEP_PX, MAX_LOOK_STEP_PX);
    const dy = clamp(rawDy, -MAX_LOOK_STEP_PX, MAX_LOOK_STEP_PX);
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-4) return;

    const safeDtMs = clamp(dtMs, 4, 60);
    const speedPxPerSec = (dist / safeDtMs) * 1000;

    const precisionBlend = smoothstep(LOOK_PRECISION_LOW_SPEED, LOOK_PRECISION_HIGH_SPEED, speedPxPerSec);
    const turnBlend = smoothstep(LOOK_TURN_LOW_SPEED, LOOK_TURN_HIGH_SPEED, speedPxPerSec);
    const gain =
      LOOK_PRECISION_GAIN +
      (LOOK_TRACK_GAIN - LOOK_PRECISION_GAIN) * precisionBlend +
      LOOK_SWIPE_BOOST * turnBlend;

    this.lookDeltaX += dx * gain;
    this.lookDeltaY += dy * gain;
  }

  private bindEvents(): void {
    const root = this.root;
    const moveZone = this.moveZone;
    const lookZone = this.lookZone;
    if (!root || !moveZone || !lookZone) return;

    // Suppress long-press context menus & selection popups inside touch overlay (Android WebView)
    const onContextMenu = (e: Event): void => {
      e.preventDefault();
    };
    root.addEventListener('contextmenu', onContextMenu);
    this.cleanups.push(() => root.removeEventListener('contextmenu', onContextMenu));

    // --- Left 45% zone: dynamic floating virtual thumbstick ---
    const onMoveStart = (e: TouchEvent): void => {
      if (!this.isVisible()) return;
      this.markTouchActivity();
      e.preventDefault();
      if (this.moveTouchId !== null) return;
      const t = this.findFirstUnownedTouch(e.changedTouches);
      if (!t) return;
      this.moveTouchId = t.identifier;
      this.stickOriginX = t.clientX;
      this.stickOriginY = t.clientY;
      this.positionStickBase(t.clientX, t.clientY);
      this.stickBase?.classList.add('bc-active');
      this.updateStickFromPoint(t.clientX, t.clientY);
    };

    const onMoveDrag = (e: TouchEvent): void => {
      if (!this.isVisible()) return;
      this.markTouchActivity();
      e.preventDefault();
      if (this.moveTouchId === null) return;
      const t = findTouchById(e.changedTouches, this.moveTouchId);
      if (!t) return;
      this.updateStickFromPoint(t.clientX, t.clientY);
    };

    const onMoveEnd = (e: TouchEvent): void => {
      if (this.moveTouchId === null) return;
      const t = findTouchById(e.changedTouches, this.moveTouchId);
      if (!t) return;
      this.markTouchActivity();
      e.preventDefault();
      this.releaseStick();
    };

    moveZone.addEventListener('touchstart', onMoveStart, { passive: false });
    moveZone.addEventListener('touchmove', onMoveDrag, { passive: false });
    moveZone.addEventListener('touchend', onMoveEnd, { passive: false });
    moveZone.addEventListener('touchcancel', onMoveEnd, { passive: false });
    this.cleanups.push(() => {
      moveZone.removeEventListener('touchstart', onMoveStart);
      moveZone.removeEventListener('touchmove', onMoveDrag);
      moveZone.removeEventListener('touchend', onMoveEnd);
      moveZone.removeEventListener('touchcancel', onMoveEnd);
    });

    // --- Right 55% zone: non-linear precision-to-turn camera look ---
    const onLookStart = (e: TouchEvent): void => {
      if (!this.isVisible()) return;
      this.markTouchActivity();
      e.preventDefault();
      if (this.lookTouchId !== null) return;
      const t = this.findFirstUnownedTouch(e.changedTouches);
      if (!t) return;
      this.lookTouchId = t.identifier;
      this.lookLastX = t.clientX;
      this.lookLastY = t.clientY;
      this.lookLastTime = performance.now();
    };

    const onLookDrag = (e: TouchEvent): void => {
      if (!this.isVisible()) return;
      this.markTouchActivity();
      e.preventDefault();
      if (this.lookTouchId === null) return;
      const t = findTouchById(e.changedTouches, this.lookTouchId);
      if (!t) return;
      const now = performance.now();
      this.applyLookDelta(t.clientX - this.lookLastX, t.clientY - this.lookLastY, now - this.lookLastTime);
      this.lookLastX = t.clientX;
      this.lookLastY = t.clientY;
      this.lookLastTime = now;
    };

    const onLookEnd = (e: TouchEvent): void => {
      if (this.lookTouchId === null) return;
      const t = findTouchById(e.changedTouches, this.lookTouchId);
      if (!t) return;
      this.markTouchActivity();
      e.preventDefault();
      this.lookTouchId = null;
    };

    lookZone.addEventListener('touchstart', onLookStart, { passive: false });
    lookZone.addEventListener('touchmove', onLookDrag, { passive: false });
    lookZone.addEventListener('touchend', onLookEnd, { passive: false });
    lookZone.addEventListener('touchcancel', onLookEnd, { passive: false });
    this.cleanups.push(() => {
      lookZone.removeEventListener('touchstart', onLookStart);
      lookZone.removeEventListener('touchmove', onLookDrag);
      lookZone.removeEventListener('touchend', onLookEnd);
      lookZone.removeEventListener('touchcancel', onLookEnd);
    });

    // Global safety net: if an active touch ends/cancels without reaching its originating element
    // (e.g. Android WebView edge gesture), release only that specific tracked touch ID.
    const onGlobalTouchEnd = (e: TouchEvent): void => {
      if (this.moveTouchId !== null && findTouchById(e.changedTouches, this.moveTouchId)) {
        this.releaseStick();
      }
      if (this.lookTouchId !== null && findTouchById(e.changedTouches, this.lookTouchId)) {
        this.lookTouchId = null;
      }
      if (this.fireTouchId !== null && findTouchById(e.changedTouches, this.fireTouchId)) {
        this.fireTouchId = null;
        this.primaryFireHeld = false;
        this.fireBtn?.classList.remove('bc-pressed');
        this.syncFireState();
      }
      if (this.clawFireTouchId !== null && findTouchById(e.changedTouches, this.clawFireTouchId)) {
        this.clawFireTouchId = null;
        this.clawFireHeld = false;
        this.clawFireBtn?.classList.remove('bc-pressed');
        this.syncFireState();
      }
      if (this.semiFireTouchId !== null && findTouchById(e.changedTouches, this.semiFireTouchId)) {
        this.semiFireTouchId = null;
        this.semiFireHeld = false;
        this.semiFireBtn?.classList.remove('bc-pressed');
        this.syncFireState();
      }
      if (this.aimTouchId !== null && findTouchById(e.changedTouches, this.aimTouchId)) {
        this.aimTouchId = null;
        this.aimBtnHeld = false;
        this.aimBtn?.classList.remove('bc-pressed');
        this.syncSprintVisual();
      }
      if (this.leanLeftTouchId !== null && findTouchById(e.changedTouches, this.leanLeftTouchId)) {
        this.leanLeftTouchId = null;
        this.leanLeftHeld = false;
        this.leanLeftBtn?.classList.remove('bc-pressed');
      }
      if (this.leanRightTouchId !== null && findTouchById(e.changedTouches, this.leanRightTouchId)) {
        this.leanRightTouchId = null;
        this.leanRightHeld = false;
        this.leanRightBtn?.classList.remove('bc-pressed');
      }
    };
    window.addEventListener('touchend', onGlobalTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onGlobalTouchEnd, { passive: true });
    this.cleanups.push(() => {
      window.removeEventListener('touchend', onGlobalTouchEnd);
      window.removeEventListener('touchcancel', onGlobalTouchEnd);
    });

    // Clear stuck touches if the tab/app loses focus or backgrounds
    const onBlur = (): void => this.resetAllInputs();
    const onVisChange = (): void => {
      if (document.hidden) this.resetAllInputs();
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisChange);
    this.cleanups.push(() => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisChange);
    });
  }

  private bindTapBtn(btn: HTMLButtonElement, onTap: () => void, hapticMs = 8): void {
    const onTouchStart = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      btn.classList.add('bc-pressed');
      this.triggerHaptic(hapticMs);
      onTap();
    };
    const onTouchMove = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
    };
    const onTouchEnd = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      if (e.targetTouches.length === 0) {
        btn.classList.remove('bc-pressed');
      }
    };
    const onMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0 || this.isRecentTouch()) return;
      e.preventDefault();
      e.stopPropagation();
      btn.classList.add('bc-pressed');
      onTap();
    };
    const onMouseUp = (e: MouseEvent): void => {
      if (this.isRecentTouch()) return;
      e.stopPropagation();
      btn.classList.remove('bc-pressed');
    };

    btn.addEventListener('touchstart', onTouchStart, { passive: false });
    btn.addEventListener('touchmove', onTouchMove, { passive: false });
    btn.addEventListener('touchend', onTouchEnd, { passive: false });
    btn.addEventListener('touchcancel', onTouchEnd, { passive: false });
    btn.addEventListener('mousedown', onMouseDown);
    btn.addEventListener('mouseup', onMouseUp);
    btn.addEventListener('mouseleave', onMouseUp);
    this.cleanups.push(() => {
      btn.removeEventListener('touchstart', onTouchStart);
      btn.removeEventListener('touchmove', onTouchMove);
      btn.removeEventListener('touchend', onTouchEnd);
      btn.removeEventListener('touchcancel', onTouchEnd);
      btn.removeEventListener('mousedown', onMouseDown);
      btn.removeEventListener('mouseup', onMouseUp);
      btn.removeEventListener('mouseleave', onMouseUp);
    });
  }

  private bindHoldBtn(
    btn: HTMLButtonElement,
    setHeld: (held: boolean) => void,
    getId: () => number | null,
    setId: (id: number | null) => void,
    hapticMs = 8
  ): void {
    let mouseHeld = false;
    this.holdResets.push(() => {
      mouseHeld = false;
    });

    const onTouchStart = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      if (getId() !== null) return;
      const t = this.findFirstUnownedTouch(e.changedTouches);
      if (!t) return;
      setId(t.identifier);
      btn.classList.add('bc-pressed');
      this.triggerHaptic(hapticMs);
      setHeld(true);
    };
    const onTouchMove = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
    };
    const onTouchEnd = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      const id = getId();
      if (id === null) return;
      if (!findTouchById(e.changedTouches, id)) return;
      setId(null);
      btn.classList.remove('bc-pressed');
      setHeld(false);
    };
    const onMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0 || this.isRecentTouch() || getId() !== null) return;
      e.preventDefault();
      e.stopPropagation();
      mouseHeld = true;
      btn.classList.add('bc-pressed');
      setHeld(true);
    };
    const onMouseUp = (e: MouseEvent): void => {
      if (!mouseHeld || getId() !== null) return;
      e.stopPropagation();
      mouseHeld = false;
      btn.classList.remove('bc-pressed');
      setHeld(false);
    };

    btn.addEventListener('touchstart', onTouchStart, { passive: false });
    btn.addEventListener('touchmove', onTouchMove, { passive: false });
    btn.addEventListener('touchend', onTouchEnd, { passive: false });
    btn.addEventListener('touchcancel', onTouchEnd, { passive: false });
    btn.addEventListener('mousedown', onMouseDown);
    btn.addEventListener('mouseup', onMouseUp);
    btn.addEventListener('mouseleave', onMouseUp);
    this.cleanups.push(() => {
      btn.removeEventListener('touchstart', onTouchStart);
      btn.removeEventListener('touchmove', onTouchMove);
      btn.removeEventListener('touchend', onTouchEnd);
      btn.removeEventListener('touchcancel', onTouchEnd);
      btn.removeEventListener('mousedown', onMouseDown);
      btn.removeEventListener('mouseup', onMouseUp);
      btn.removeEventListener('mouseleave', onMouseUp);
    });
  }

  /**
   * Hold button (primary FIRE / AIM) that also forwards thumb-drag deltas through the
   * non-linear look acceleration curve so players can track targets smoothly while firing or aiming.
   */
  private bindHoldDragBtn(
    btn: HTMLButtonElement,
    setHeld: (held: boolean) => void,
    getId: () => number | null,
    setId: (id: number | null) => void,
    getLast: () => { x: number; y: number; t: number },
    setLast: (x: number, y: number, t: number) => void,
    hapticMs = 8
  ): void {
    let mouseHeld = false;
    this.holdResets.push(() => {
      mouseHeld = false;
    });

    const onTouchStart = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      if (getId() !== null) return;
      const t = this.findFirstUnownedTouch(e.changedTouches);
      if (!t) return;
      setId(t.identifier);
      setLast(t.clientX, t.clientY, performance.now());
      btn.classList.add('bc-pressed');
      this.triggerHaptic(hapticMs);
      setHeld(true);
    };
    const onTouchMove = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      const id = getId();
      if (id === null) return;
      const t = findTouchById(e.changedTouches, id);
      if (!t) return;
      const now = performance.now();
      const last = getLast();
      this.applyLookDelta(t.clientX - last.x, t.clientY - last.y, now - last.t);
      setLast(t.clientX, t.clientY, now);
    };
    const onTouchEnd = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      const id = getId();
      if (id === null) return;
      if (!findTouchById(e.changedTouches, id)) return;
      setId(null);
      btn.classList.remove('bc-pressed');
      setHeld(false);
    };
    const onMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0 || this.isRecentTouch() || getId() !== null) return;
      e.preventDefault();
      e.stopPropagation();
      mouseHeld = true;
      btn.classList.add('bc-pressed');
      setHeld(true);
    };
    const onMouseUp = (e: MouseEvent): void => {
      if (!mouseHeld || getId() !== null) return;
      e.stopPropagation();
      mouseHeld = false;
      btn.classList.remove('bc-pressed');
      setHeld(false);
    };

    btn.addEventListener('touchstart', onTouchStart, { passive: false });
    btn.addEventListener('touchmove', onTouchMove, { passive: false });
    btn.addEventListener('touchend', onTouchEnd, { passive: false });
    btn.addEventListener('touchcancel', onTouchEnd, { passive: false });
    btn.addEventListener('mousedown', onMouseDown);
    btn.addEventListener('mouseup', onMouseUp);
    btn.addEventListener('mouseleave', onMouseUp);
    this.cleanups.push(() => {
      btn.removeEventListener('touchstart', onTouchStart);
      btn.removeEventListener('touchmove', onTouchMove);
      btn.removeEventListener('touchend', onTouchEnd);
      btn.removeEventListener('touchcancel', onTouchEnd);
      btn.removeEventListener('mousedown', onMouseDown);
      btn.removeEventListener('mouseup', onMouseUp);
      btn.removeEventListener('mouseleave', onMouseUp);
    });
  }

  private positionStickBase(clientX: number, clientY: number): void {
    if (!this.stickBase) return;
    const h = window.innerHeight;
    this.stickBase.style.left = `${clientX}px`;
    this.stickBase.style.bottom = `${h - clientY}px`;
  }

  private syncSprintVisual(): void {
    if (!this.stickBase) return;
    const effectiveSprint = this.sprint && !this.fireHeld && !this.aimBtnHeld;
    this.stickBase.classList.toggle('bc-sprint', effectiveSprint);
  }

  private updateStickFromPoint(clientX: number, clientY: number): void {
    const dx = clientX - this.stickOriginX;
    const dy = clientY - this.stickOriginY;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, STICK_MAX_RADIUS);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 1e-4 ? Math.cos(angle) * clampedDist : 0;
    const ky = dist > 1e-4 ? Math.sin(angle) * clampedDist : 0;

    if (this.stickKnob) {
      this.stickKnob.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0)`;
    }

    const normMag = clampedDist / STICK_MAX_RADIUS;
    if (normMag <= STICK_DEADZONE) {
      this.moveX = 0;
      this.moveY = 0;
      this.sprint = false;
    } else {
      const linear = (normMag - STICK_DEADZONE) / (1 - STICK_DEADZONE);
      // Blended quadratic/cubic response curve: ultra-precise slow clearing near center, full walk at rim
      const curved = 0.22 * linear + 0.43 * linear * linear + 0.35 * linear * linear * linear;
      this.moveX = clamp(Math.cos(angle) * curved, -1, 1);
      // Forward is upward on screen (negative dy -> positive moveY)
      this.moveY = clamp(-Math.sin(angle) * curved, -1, 1);
      // Trigger auto-sprint when raw thumb push exceeds 88% forward
      const rawForward = -Math.sin(angle) * linear;
      this.sprint = rawForward > SPRINT_THRESHOLD;
    }

    this.syncSprintVisual();
  }

  private releaseStick(): void {
    this.moveTouchId = null;
    this.moveX = 0;
    this.moveY = 0;
    this.sprint = false;
    if (this.stickKnob) {
      this.stickKnob.style.transform = 'translate3d(0, 0, 0)';
    }
    if (this.stickBase) {
      this.stickBase.classList.remove('bc-active', 'bc-sprint');
      this.stickBase.style.left = '';
      this.stickBase.style.bottom = '';
    }
  }

  private resetAllInputs(): void {
    this.releaseStick();
    this.lookTouchId = null;
    this.fireTouchId = null;
    this.clawFireTouchId = null;
    this.semiFireTouchId = null;
    this.aimTouchId = null;
    this.leanLeftTouchId = null;
    this.leanRightTouchId = null;
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.primaryFireHeld = false;
    this.clawFireHeld = false;
    this.semiFireHeld = false;
    this.fireHeld = false;
    this.focusAdsHeld = false;
    this.aimBtnHeld = false;
    this.leanLeftHeld = false;
    this.leanRightHeld = false;
    this.focusAdsTogglePressed = false;
    this.opticCyclePressed = false;
    this.reloadPressed = false;
    this.crouchTogglePressed = false;
    this.weaponTogglePressed = false;
    this.flashlightPressed = false;
    this.menuPressed = false;
    this.fragPressed = false;
    this.flashPressed = false;
    this.c4PlantPressed = false;
    this.c4DetonatePressed = false;
    this.interactPressed = false;
    for (const resetHold of this.holdResets) {
      resetHold();
    }
    for (const btn of this.buttons) {
      btn.classList.remove('bc-pressed');
    }
  }

  private updateVisibility(): void {
    if (!this.root) return;
    this.root.classList.toggle('bc-touch-hidden', !this.isVisible());
  }
}
