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
  menuPressed: boolean;       // Options (9) or Touchpad (17)
  confirmPressed: boolean;    // Cross (0)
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

    // PS5 DualSense two-stage L2 analog trigger with hysteresis:
    // Stage 1 (light squeeze): regular canted aim (engage >= 0.14, release < 0.10)
    // Stage 2 (full squeeze):  Focus ADS down optic (engage >= 0.78, release < 0.65)
    const rawL2 = gp.buttons[6]?.value ?? (gp.buttons[6]?.pressed ? 1 : 0);
    const l2Analog = Math.min(1, Math.max(0, Number.isFinite(rawL2) ? rawL2 : 0));

    if (this.l2AimActive) {
      if (l2Analog < 0.10) this.l2AimActive = false;
    } else if (l2Analog >= 0.14) {
      this.l2AimActive = true;
    }

    if (this.l2FocusAdsActive) {
      if (l2Analog < 0.65) this.l2FocusAdsActive = false;
    } else if (l2Analog >= 0.78) {
      this.l2FocusAdsActive = true;
    }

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
      leanLeft: isBtnDown(gp, 4, 0.5),    // L1
      leanRight: isBtnDown(gp, 5, 0.5),   // R1
      crouchPressed: edge(1) || edge(11), // Circle or R3
      reloadPressed: edge(2),             // Square
      switchWeaponPressed: edge(3),       // Triangle
      flashlightPressed: edge(12),        // D-Pad Up
      laserPressed: edge(15),             // D-Pad Right
      fireModePressed: edge(13),          // D-Pad Down
      focusAdsTogglePressed: edge(14),    // D-Pad Left
      opticCyclePressed: edge(8),         // Share / Create
      menuPressed: edge(9) || edge(17),   // Options or Touchpad
      confirmPressed: edge(0),            // Cross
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
