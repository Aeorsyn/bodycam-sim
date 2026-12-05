export interface TouchSnapshot {
  active: boolean;
  moveX: number;       // -1..1
  moveY: number;       // -1..1 (forward positive)
  lookDeltaX: number;  // accumulated pixels since last poll
  lookDeltaY: number;
  sprint: boolean;
  fireHeld: boolean;
  aimHeld: boolean;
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
const STICK_MAX_RADIUS = 48;
const STICK_DEADZONE = 0.12;
const SPRINT_THRESHOLD = 0.85;
const MAX_LOOK_STEP_PX = 120;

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

/* Left half: dynamic virtual thumbstick touch area */
.bc-touch-move-zone {
  position: absolute;
  top: 0;
  left: 0;
  width: 48%;
  height: 100%;
  pointer-events: auto;
  touch-action: none;
}

/* Right half: smooth touch-drag camera look area */
.bc-touch-look-zone {
  position: absolute;
  top: 0;
  right: 0;
  width: 52%;
  height: 100%;
  pointer-events: auto;
  touch-action: none;
}

/* Dynamic virtual thumbstick ring + knob */
.bc-touch-stick-base {
  position: absolute;
  left: calc(max(24px, env(safe-area-inset-left, 0px) + 18px) + 58px);
  bottom: calc(max(24px, env(safe-area-inset-bottom, 0px) + 18px) + 58px);
  width: 116px;
  height: 116px;
  margin-left: -58px;
  margin-bottom: -58px;
  border-radius: 50%;
  background: rgba(7, 10, 14, 0.34);
  border: 1.5px solid rgba(215, 232, 245, 0.22);
  box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.45), 0 0 12px rgba(0, 0, 0, 0.25);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  pointer-events: none;
  opacity: 0.62;
  transition: opacity 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.bc-touch-stick-base.bc-active {
  opacity: 0.96;
  border-color: rgba(120, 218, 255, 0.56);
}

.bc-touch-stick-base.bc-sprint {
  border-color: rgba(92, 225, 255, 0.92);
  box-shadow: inset 0 0 20px rgba(76, 198, 255, 0.26), 0 0 16px rgba(76, 198, 255, 0.32);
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
  background: radial-gradient(circle at 38% 35%, rgba(235, 246, 255, 0.36), rgba(14, 20, 28, 0.72));
  border: 1.5px solid rgba(226, 240, 250, 0.54);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.5);
  transform: translate3d(0, 0, 0);
  will-change: transform;
}

.bc-touch-stick-sprint-tag {
  position: absolute;
  left: 50%;
  top: -18px;
  transform: translateX(-50%);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.14em;
  color: #5ce1ff;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.95);
  opacity: 0;
  transition: opacity 0.12s ease;
  white-space: nowrap;
}

.bc-touch-stick-base.bc-sprint .bc-touch-stick-sprint-tag {
  opacity: 1;
}

/* Shared Axon-tactical translucent button styling */
.bc-touch-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  touch-action: none;
  background: rgba(7, 10, 14, 0.48);
  border: 1px solid rgba(220, 234, 246, 0.22);
  color: rgba(235, 244, 250, 0.9);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9);
  border-radius: 4px;
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.36);
  transition: background 0.08s ease, border-color 0.08s ease, transform 0.08s ease, box-shadow 0.08s ease;
}

.bc-touch-btn.bc-pressed {
  background: rgba(76, 198, 255, 0.28);
  border-color: rgba(120, 218, 255, 0.88);
  color: #f4fbff;
  box-shadow: 0 0 12px rgba(76, 198, 255, 0.35);
  transform: scale(0.95);
}

/* Top-left Q/E lean pills */
.bc-touch-lean-row {
  position: absolute;
  top: max(16px, env(safe-area-inset-top, 0px) + 12px);
  left: max(18px, env(safe-area-inset-left, 0px) + 14px);
  display: flex;
  gap: 8px;
  pointer-events: none;
}

.bc-touch-lean-btn {
  width: 46px;
  height: 36px;
  font-size: 11px;
}

/* Top-right MENU pill */
.bc-touch-top-right {
  position: absolute;
  top: max(16px, env(safe-area-inset-top, 0px) + 12px);
  right: max(18px, env(safe-area-inset-right, 0px) + 14px);
  display: flex;
  gap: 8px;
  pointer-events: none;
}

.bc-touch-menu-btn {
  height: 34px;
  padding: 0 12px;
  font-size: 10px;
  letter-spacing: 0.14em;
}

/* Right thumb action cluster */
.bc-touch-right-cluster {
  position: absolute;
  right: max(18px, env(safe-area-inset-right, 0px) + 14px);
  bottom: max(18px, env(safe-area-inset-bottom, 0px) + 14px);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  pointer-events: none;
}

.bc-touch-utility-row {
  display: flex;
  gap: 7px;
  pointer-events: none;
}

.bc-touch-ordnance-row {
  display: flex;
  gap: 6px;
  pointer-events: none;
}

.bc-touch-ord-btn {
  min-width: 42px;
  height: 30px;
  padding: 0 7px;
  font-size: 9.5px;
  letter-spacing: 0.08em;
  background: rgba(7, 10, 14, 0.42);
  border-color: rgba(240, 210, 150, 0.28);
  color: rgba(246, 232, 200, 0.9);
}

.bc-touch-ord-det-btn {
  background: rgba(165, 32, 28, 0.3);
  border-color: rgba(255, 105, 92, 0.52);
  color: #ffdcd8;
}

.bc-touch-ord-det-btn.bc-pressed {
  background: rgba(235, 52, 42, 0.56);
  border-color: rgba(255, 148, 136, 0.95);
  box-shadow: 0 0 14px rgba(255, 72, 58, 0.5);
}

.bc-touch-util-btn {
  min-width: 46px;
  height: 36px;
  padding: 0 8px;
  font-size: 10px;
}

.bc-touch-act-btn {
  background: rgba(24, 152, 112, 0.32);
  border-color: rgba(112, 240, 192, 0.62);
  color: #e6fff5;
}

.bc-touch-act-btn.bc-pressed {
  background: rgba(54, 210, 152, 0.52);
  border-color: rgba(164, 255, 220, 0.96);
  box-shadow: 0 0 14px rgba(72, 232, 168, 0.45);
}

.bc-touch-combat-row {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  pointer-events: none;
}

.bc-touch-aim-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-end;
  pointer-events: none;
}

.bc-touch-aim-btn {
  width: 60px;
  height: 46px;
  border-radius: 6px;
  font-size: 11px;
}

.bc-touch-ads-row {
  display: flex;
  gap: 7px;
  pointer-events: none;
}

.bc-touch-ads-btn {
  min-width: 52px;
  height: 36px;
  padding: 0 8px;
  font-size: 10px;
}

.bc-touch-fire-btn {
  width: 78px;
  height: 78px;
  border-radius: 50%;
  font-size: 12px;
  letter-spacing: 0.14em;
  background: rgba(180, 38, 32, 0.28);
  border: 1.5px solid rgba(255, 118, 102, 0.56);
  color: #fff2f0;
  box-shadow: 0 0 16px rgba(200, 42, 34, 0.24), inset 0 0 12px rgba(255, 100, 86, 0.12);
}

.bc-touch-fire-btn.bc-pressed {
  background: rgba(235, 58, 46, 0.52);
  border-color: rgba(255, 152, 138, 0.95);
  box-shadow: 0 0 22px rgba(255, 78, 62, 0.55);
  transform: scale(0.94);
}

@media (max-height: 460px) {
  .bc-touch-right-cluster {
    gap: 7px;
  }
  .bc-touch-fire-btn {
    width: 68px;
    height: 68px;
  }
  .bc-touch-util-btn,
  .bc-touch-ads-btn {
    height: 32px;
    font-size: 9.5px;
  }
  .bc-touch-ord-btn {
    min-width: 38px;
    height: 26px;
    padding: 0 6px;
    font-size: 8.5px;
  }
  .bc-touch-aim-btn {
    width: 54px;
    height: 40px;
  }
}
`;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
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
  private lookDeltaX = 0;
  private lookDeltaY = 0;

  // Continuous hold states
  private fireHeld = false;
  private aimBtnHeld = false;
  private leanLeftHeld = false;
  private leanRightHeld = false;

  // Track drag-to-look while holding FIRE or AIM
  private fireTouchId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;
  private aimTouchId: number | null = null;
  private aimLastX = 0;
  private aimLastY = 0;
  private fireBtn: HTMLButtonElement | null = null;
  private aimBtn: HTMLButtonElement | null = null;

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

  public isVisible(): boolean {
    const enabled = this.forceEnabled !== null ? this.forceEnabled : this.detectedTouch;
    return enabled && !this.hidden;
  }

  public poll(): TouchSnapshot {
    const visible = this.isVisible();
    // Holding FIRE automatically engages regular canted point-aim alongside firing
    const effectiveAimHeld = this.aimBtnHeld || this.fireHeld;
    // Suppress auto-sprint whenever firing or aiming so walk + aim + shoot is never interrupted
    const effectiveSprint = this.sprint && !effectiveAimHeld;

    const snap: TouchSnapshot = {
      active: visible,
      moveX: visible ? this.moveX : 0,
      moveY: visible ? this.moveY : 0,
      lookDeltaX: visible ? this.lookDeltaX : 0,
      lookDeltaY: visible ? this.lookDeltaY : 0,
      sprint: visible ? effectiveSprint : false,
      fireHeld: visible ? this.fireHeld : false,
      aimHeld: visible ? effectiveAimHeld : false,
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
    this.aimBtn = null;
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

    // Full-height left move zone & right look zone
    const moveZone = document.createElement('div');
    moveZone.className = 'bc-touch-move-zone';
    const lookZone = document.createElement('div');
    lookZone.className = 'bc-touch-look-zone';

    // Virtual thumbstick visuals
    const stickBase = document.createElement('div');
    stickBase.className = 'bc-touch-stick-base';
    const sprintTag = document.createElement('div');
    sprintTag.className = 'bc-touch-stick-sprint-tag';
    sprintTag.textContent = 'SPRINT';
    const stickKnob = document.createElement('div');
    stickKnob.className = 'bc-touch-stick-knob';
    stickBase.appendChild(sprintTag);
    stickBase.appendChild(stickKnob);

    // Top-left lean pills (Q / E)
    const leanRow = document.createElement('div');
    leanRow.className = 'bc-touch-lean-row';
    const btnLeanL = this.makeBtn('Q', 'bc-touch-btn bc-touch-lean-btn');
    const btnLeanR = this.makeBtn('E', 'bc-touch-btn bc-touch-lean-btn');
    leanRow.appendChild(btnLeanL);
    leanRow.appendChild(btnLeanR);

    // Top-right MENU pill
    const topRight = document.createElement('div');
    topRight.className = 'bc-touch-top-right';
    const btnMenu = this.makeBtn('MENU', 'bc-touch-btn bc-touch-menu-btn');
    topRight.appendChild(btnMenu);

    // Right thumb tactical cluster
    const rightCluster = document.createElement('div');
    rightCluster.className = 'bc-touch-right-cluster';

    const ordnanceRow = document.createElement('div');
    ordnanceRow.className = 'bc-touch-ordnance-row';
    const btnFrag = this.makeBtn('FRAG', 'bc-touch-btn bc-touch-ord-btn');
    const btnFlash = this.makeBtn('FLSH', 'bc-touch-btn bc-touch-ord-btn');
    const btnC4 = this.makeBtn('C4', 'bc-touch-btn bc-touch-ord-btn');
    const btnDet = this.makeBtn('DET', 'bc-touch-btn bc-touch-ord-btn bc-touch-ord-det-btn');
    ordnanceRow.append(btnFrag, btnFlash, btnC4, btnDet);

    const utilRow = document.createElement('div');
    utilRow.className = 'bc-touch-utility-row';
    const btnAct = this.makeBtn('ACT', 'bc-touch-btn bc-touch-util-btn bc-touch-act-btn');
    const btnLgt = this.makeBtn('LGT', 'bc-touch-btn bc-touch-util-btn');
    const btnWpn = this.makeBtn('WPN', 'bc-touch-btn bc-touch-util-btn');
    const btnCrch = this.makeBtn('CRCH', 'bc-touch-btn bc-touch-util-btn');
    const btnRld = this.makeBtn('RLD', 'bc-touch-btn bc-touch-util-btn');
    utilRow.append(btnAct, btnLgt, btnWpn, btnCrch, btnRld);

    const combatRow = document.createElement('div');
    combatRow.className = 'bc-touch-combat-row';

    const aimCol = document.createElement('div');
    aimCol.className = 'bc-touch-aim-col';

    const adsRow = document.createElement('div');
    adsRow.className = 'bc-touch-ads-row';
    const btnOptic = this.makeBtn('OPTIC', 'bc-touch-btn bc-touch-ads-btn');
    const btnAds = this.makeBtn('ADS', 'bc-touch-btn bc-touch-ads-btn');
    adsRow.append(btnOptic, btnAds);

    const btnAim = this.makeBtn('AIM', 'bc-touch-btn bc-touch-aim-btn');
    aimCol.append(adsRow, btnAim);

    const btnFire = this.makeBtn('FIRE', 'bc-touch-btn bc-touch-fire-btn');
    combatRow.append(aimCol, btnFire);

    rightCluster.append(ordnanceRow, utilRow, combatRow);

    root.append(moveZone, lookZone, stickBase, leanRow, topRight, rightCluster);
    this.parent?.appendChild(root);

    this.root = root;
    this.moveZone = moveZone;
    this.lookZone = lookZone;
    this.stickBase = stickBase;
    this.stickKnob = stickKnob;
    this.fireBtn = btnFire;
    this.aimBtn = btnAim;

    // Bind button actions
    this.bindHoldDragBtn(
      btnFire,
      (v) => {
        this.fireHeld = v;
        this.syncSprintVisual();
      },
      () => this.fireTouchId,
      (id) => { this.fireTouchId = id; },
      () => ({ x: this.fireLastX, y: this.fireLastY }),
      (x, y) => { this.fireLastX = x; this.fireLastY = y; }
    );
    this.bindHoldDragBtn(
      btnAim,
      (v) => {
        this.aimBtnHeld = v;
        this.syncSprintVisual();
      },
      () => this.aimTouchId,
      (id) => { this.aimTouchId = id; },
      () => ({ x: this.aimLastX, y: this.aimLastY }),
      (x, y) => { this.aimLastX = x; this.aimLastY = y; }
    );
    this.bindHoldBtn(btnLeanL, (v) => { this.leanLeftHeld = v; });
    this.bindHoldBtn(btnLeanR, (v) => { this.leanRightHeld = v; });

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

  private isTouchOwned(id: number): boolean {
    return (
      id === this.moveTouchId ||
      id === this.lookTouchId ||
      id === this.fireTouchId ||
      id === this.aimTouchId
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

    // --- Left zone: dynamic virtual thumbstick ---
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

    // --- Right zone: smooth touch-drag camera look ---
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
    };

    const onLookDrag = (e: TouchEvent): void => {
      if (!this.isVisible()) return;
      this.markTouchActivity();
      e.preventDefault();
      if (this.lookTouchId === null) return;
      const t = findTouchById(e.changedTouches, this.lookTouchId);
      if (!t) return;
      const dx = clamp(t.clientX - this.lookLastX, -MAX_LOOK_STEP_PX, MAX_LOOK_STEP_PX);
      const dy = clamp(t.clientY - this.lookLastY, -MAX_LOOK_STEP_PX, MAX_LOOK_STEP_PX);
      this.lookLastX = t.clientX;
      this.lookLastY = t.clientY;
      this.lookDeltaX += dx;
      this.lookDeltaY += dy;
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
        this.fireHeld = false;
        this.fireBtn?.classList.remove('bc-pressed');
        this.syncSprintVisual();
      }
      if (this.aimTouchId !== null && findTouchById(e.changedTouches, this.aimTouchId)) {
        this.aimTouchId = null;
        this.aimBtnHeld = false;
        this.aimBtn?.classList.remove('bc-pressed');
        this.syncSprintVisual();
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

  private bindTapBtn(btn: HTMLButtonElement, onTap: () => void): void {
    const onTouchStart = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      btn.classList.add('bc-pressed');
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

  private bindHoldBtn(btn: HTMLButtonElement, setHeld: (held: boolean) => void): void {
    let activeTouchId: number | null = null;
    let mouseHeld = false;

    const onTouchStart = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      if (activeTouchId !== null) return;
      const t = this.findFirstUnownedTouch(e.changedTouches) ?? e.changedTouches[0];
      if (!t) return;
      activeTouchId = t.identifier;
      btn.classList.add('bc-pressed');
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
      if (activeTouchId === null) return;
      if (!findTouchById(e.changedTouches, activeTouchId)) return;
      activeTouchId = null;
      btn.classList.remove('bc-pressed');
      setHeld(false);
    };
    const onMouseDown = (e: MouseEvent): void => {
      if (e.button !== 0 || this.isRecentTouch() || activeTouchId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      mouseHeld = true;
      btn.classList.add('bc-pressed');
      setHeld(true);
    };
    const onMouseUp = (e: MouseEvent): void => {
      if (!mouseHeld || activeTouchId !== null) return;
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
   * Hold button (FIRE / AIM) that also forwards thumb-drag deltas to camera look
   * so players can track targets smoothly while firing or aiming.
   */
  private bindHoldDragBtn(
    btn: HTMLButtonElement,
    setHeld: (held: boolean) => void,
    getId: () => number | null,
    setId: (id: number | null) => void,
    getLast: () => { x: number; y: number },
    setLast: (x: number, y: number) => void
  ): void {
    let mouseHeld = false;

    const onTouchStart = (e: TouchEvent): void => {
      this.markTouchActivity();
      e.preventDefault();
      e.stopPropagation();
      if (getId() !== null) return;
      const t = this.findFirstUnownedTouch(e.changedTouches);
      if (!t) return;
      setId(t.identifier);
      setLast(t.clientX, t.clientY);
      btn.classList.add('bc-pressed');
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
      const last = getLast();
      const dx = clamp(t.clientX - last.x, -MAX_LOOK_STEP_PX, MAX_LOOK_STEP_PX);
      const dy = clamp(t.clientY - last.y, -MAX_LOOK_STEP_PX, MAX_LOOK_STEP_PX);
      setLast(t.clientX, t.clientY);
      this.lookDeltaX += dx;
      this.lookDeltaY += dy;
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
      const scaled = (normMag - STICK_DEADZONE) / (1 - STICK_DEADZONE);
      this.moveX = clamp(Math.cos(angle) * scaled, -1, 1);
      // Forward is upward on screen (negative dy -> positive moveY)
      this.moveY = clamp(-Math.sin(angle) * scaled, -1, 1);
      this.sprint = this.moveY > SPRINT_THRESHOLD;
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
    this.aimTouchId = null;
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.fireHeld = false;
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
    for (const btn of this.buttons) {
      btn.classList.remove('bc-pressed');
    }
  }

  private updateVisibility(): void {
    if (!this.root) return;
    this.root.classList.toggle('bc-touch-hidden', !this.isVisible());
  }
}
