import { DualSenseHID, type DualSenseProfileOptions } from './DualSenseHID';

export interface GamepadSnapshot {
  connected: boolean;
  controllerName: string;
  // Analog sticks (-1..1, deadzone & response curve applied)
  moveX: number;       // Left stick X (-1 left, +1 right)
  moveY: number;       // Left stick Y (-1 back, +1 forward)
  lookX: number;       // Right stick X (-1 left, +1 right)
  lookY: number;       // Right stick Y (-1 up, +1 down)
  // Continuous holds
  fireHeld: boolean;   // R2
  aimHeld: boolean;    // L2 stage 1 (light squeeze -> canted aim)
  l2Analog: number;    // L2 raw analog pressure (0..1 clamped)
  focusAdsHeld: boolean; // L2 stage 2 (full squeeze -> Focus ADS)
  sprintHeld: boolean; // L3
  leanLeft: boolean;   // L1
  leanRight: boolean;  // R1
  // Edge-triggered button presses (true for 1 frame)
  crouchPressed: boolean;     // Circle (1) or R3 (11)
  reloadPressed: boolean;     // Square (2)
  switchWeaponPressed: boolean; // Triangle (3)
  flashlightPressed: boolean; // D-Pad Up (12)
  laserPressed: boolean;      // D-Pad Right (15)
  fireModePressed: boolean;   // D-Pad Down (13)
  focusAdsTogglePressed: boolean; // D-Pad Left (14)
  opticCyclePressed: boolean; // Share / Create (8)
  menuPressed: boolean;       // Options (9)
  confirmPressed: boolean;    // Cross (0)
  fragPressed: boolean;       // Touchpad (17) or L1+R1 chord
  flashPressed: boolean;      // L2 held + D-Pad Up (12)
  c4PlantPressed: boolean;    // L2 held + D-Pad Down (13)
  c4DetonatePressed: boolean; // L2 held + D-Pad Right (15)
}

const EMPTY_SNAPSHOT: GamepadSnapshot = {
  connected: false,
  controllerName: '',
  moveX: 0,
  moveY: 0,
  lookX: 0,
  lookY: 0,
  fireHeld: false,
  aimHeld: false,
  l2Analog: 0,
  focusAdsHeld: false,
  sprintHeld: false,
  leanLeft: false,
  leanRight: false,
  crouchPressed: false,
  reloadPressed: false,
  switchWeaponPressed: false,
  flashlightPressed: false,
  laserPressed: false,
  fireModePressed: false,
  focusAdsTogglePressed: false,
  opticCyclePressed: false,
  menuPressed: false,
  confirmPressed: false,
  fragPressed: false,
  flashPressed: false,
  c4PlantPressed: false,
  c4DetonatePressed: false,
};

function applyRadialDeadzone(
  rawX: number,
  rawY: number,
  deadzone: number,
  exponent: number
): [number, number] {
  const mag = Math.hypot(rawX, rawY);
  if (mag <= deadzone) return [0, 0];
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const curved = Math.pow(scaled, exponent);
  const ratio = curved / mag;
  return [rawX * ratio, rawY * ratio];
}

function isBtnDown(gp: Gamepad, idx: number, threshold = 0.35): boolean {
  const b = gp.buttons[idx];
  if (!b) return false;
  return b.pressed || b.value >= threshold;
}

/**
 * Web Gamepad API adapter tuned for PlayStation 5 DualSense (standard mapping).
 */
export class GamepadInput {
  private prevButtons: boolean[] = [];
  private activePadIndex: number | null = null;
  private l2AimActive = false;
  private l2FocusAdsActive = false;
  private snapshot: GamepadSnapshot = { ...EMPTY_SNAPSHOT };
  private readonly dualSense = new DualSenseHID();
  private autoReconnectAttempted = false;

  public async pairAdaptiveTriggers(): Promise<boolean> {
    this.autoReconnectAttempted = true;
    return this.dualSense.requestPair();
  }

  public isAdaptiveTriggersConnected(): boolean {
    return this.dualSense.isConnected();
  }

  public isWebHidSupported(): boolean {
    return this.dualSense.isSupported();
  }

  public updateHardwareTriggers(opts: DualSenseProfileOptions): void {
    this.dualSense.updateProfile(opts);
  }

  public poll(): GamepadSnapshot {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return EMPTY_SNAPSHOT;
    }

    const pads = navigator.getGamepads();
    let gp: Gamepad | null = null;

    if (this.activePadIndex !== null) {
      const candidate = pads[this.activePadIndex];
      if (candidate && candidate.connected) {
        gp = candidate;
      } else {
        this.activePadIndex = null;
      }
    }

    if (!gp) {
      // Prefer DualSense / PlayStation controller if multiple are connected
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i];
        if (!p || !p.connected) continue;
        if (/dualsense|playstation|054c|wireless controller/i.test(p.id)) {
          gp = p;
          this.activePadIndex = i;
          break;
        }
        if (!gp) {
          gp = p;
          this.activePadIndex = i;
        }
      }
    }

    if (!gp) {
      this.prevButtons.length = 0;
      this.l2AimActive = false;
      this.l2FocusAdsActive = false;
      this.snapshot = { ...EMPTY_SNAPSHOT };
      return this.snapshot;
    }

    // One-shot silent WebHID reconnect for previously paired DualSense controllers
    if (
      !this.autoReconnectAttempted &&
      this.dualSense.isSupported() &&
      !this.dualSense.isConnected() &&
      /dualsense|playstation|054c|wireless controller/i.test(gp.id)
    ) {
      this.autoReconnectAttempted = true;
      void this.dualSense.tryAutoReconnect();
    }

    const edge = (idx: number): boolean => {
      const now = isBtnDown(gp!, idx, 0.5);
      const prev = this.prevButtons[idx] ?? false;
      return now && !prev;
    };

    const [moveX, rawMoveY] = applyRadialDeadzone(
      gp.axes[0] ?? 0,
      gp.axes[1] ?? 0,
      0.14,
      1.35
    );
    const [lookX, lookY] = applyRadialDeadzone(
      gp.axes[2] ?? 0,
      gp.axes[3] ?? 0,
      0.12,
      1.85
    );

    // PS5 DualSense two-stage L2 analog trigger with hysteresis aligned to physical detent:
    // Stage 1 (light squeeze): regular canted aim (engage >= 0.12, release < 0.08)
    // Stage 2 (full squeeze):  Focus ADS down optic (engage >= 0.76, release < 0.62)
    const rawL2 = gp.buttons[6]?.value ?? (gp.buttons[6]?.pressed ? 1 : 0);
    const l2Analog = Math.min(1, Math.max(0, Number.isFinite(rawL2) ? rawL2 : 0));

    if (this.l2AimActive) {
      if (l2Analog < 0.08) this.l2AimActive = false;
    } else if (l2Analog >= 0.12) {
      this.l2AimActive = true;
    }

    const prevFocusAds = this.l2FocusAdsActive;
    if (this.l2FocusAdsActive) {
      if (l2Analog < 0.62) this.l2FocusAdsActive = false;
    } else if (l2Analog >= 0.76) {
      this.l2FocusAdsActive = true;
    }

    // Fallback tactile detent micro-pulse via standard Gamepad vibrationActuator when WebHID is unpaired
    if (!prevFocusAds && this.l2FocusAdsActive && !this.dualSense.isConnected()) {
      this.rumble(0, 0.38, 28);
    }

    const l1Now = isBtnDown(gp, 4, 0.5);
    const r1Now = isBtnDown(gp, 5, 0.5);
    const l1r1Prev = (this.prevButtons[4] ?? false) && (this.prevButtons[5] ?? false);
    const l1r1ChordEdge = l1Now && r1Now && !l1r1Prev;

    const dUpEdge = edge(12);
    const dDownEdge = edge(13);
    const dRightEdge = edge(15);
    const ordnanceMod = this.l2AimActive;

    const snap: GamepadSnapshot = {
      connected: true,
      controllerName: gp.id,
      moveX,
      moveY: -rawMoveY, // Stick up is -1 in Web Gamepad API -> +1 forward
      lookX,
      lookY,
      fireHeld: isBtnDown(gp, 7, 0.25),   // R2
      aimHeld: this.l2AimActive,          // L2 Stage 1
      l2Analog,                           // L2 0..1 pressure
      focusAdsHeld: this.l2FocusAdsActive, // L2 Stage 2
      sprintHeld: isBtnDown(gp, 10, 0.5), // L3
      leanLeft: l1Now,                    // L1
      leanRight: r1Now,                   // R1
      crouchPressed: edge(1) || edge(11), // Circle or R3
      reloadPressed: edge(2),             // Square
      switchWeaponPressed: edge(3),       // Triangle
      flashlightPressed: !ordnanceMod && dUpEdge,   // D-Pad Up (when L2 not held)
      laserPressed: !ordnanceMod && dRightEdge,     // D-Pad Right (when L2 not held)
      fireModePressed: !ordnanceMod && dDownEdge,   // D-Pad Down (when L2 not held)
      focusAdsTogglePressed: edge(14),    // D-Pad Left
      opticCyclePressed: edge(8),         // Share / Create
      menuPressed: edge(9),               // Options
      confirmPressed: edge(0),            // Cross
      fragPressed: edge(17) || l1r1ChordEdge,       // Touchpad click or L1+R1 chord
      flashPressed: ordnanceMod && dUpEdge,         // L2 + D-Pad Up
      c4PlantPressed: ordnanceMod && dDownEdge,     // L2 + D-Pad Down
      c4DetonatePressed: ordnanceMod && dRightEdge, // L2 + D-Pad Right
    };

    // Update previous button state
    for (let i = 0; i < gp.buttons.length; i++) {
      this.prevButtons[i] = isBtnDown(gp, i, 0.5);
    }

    this.snapshot = snap;
    return snap;
  }

  public rumble(strong: number, weak: number, durationMs: number): void {
    if (this.activePadIndex === null || typeof navigator === 'undefined') return;
    const gp = navigator.getGamepads?.()[this.activePadIndex];
    if (!gp) return;
    const actuator = (gp as Gamepad & {
      vibrationActuator?: {
        playEffect?: (
          type: string,
          params: {
            startDelay: number;
            duration: number;
            weakMagnitude: number;
            strongMagnitude: number;
          }
        ) => Promise<void>;
      };
    }).vibrationActuator;
    if (actuator && typeof actuator.playEffect === 'function') {
      actuator
        .playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          strongMagnitude: Math.min(1, Math.max(0, strong)),
          weakMagnitude: Math.min(1, Math.max(0, weak)),
        })
        .catch(() => {
          // Ignore browsers without dual-rumble support
        });
    }
  }
}
