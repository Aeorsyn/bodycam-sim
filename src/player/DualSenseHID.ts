/**
 * PS5 DualSense / DualSense Edge WebHID Adaptive Trigger & Lightbar Driver.
 *
 * Supports both USB (Output Report 0x02, 47-byte payload) and Bluetooth
 * (Output Report 0x31, 77-byte payload with IEEE 802.3 CRC-32 seeded with [0xA2, 0x31]).
 *
 * Minimal local WebHID interfaces are declared here so TypeScript compiles cleanly
 * without requiring `@types/w3c-web-hid`.
 */

interface WebHIDReportInfo {
  reportId: number;
}

interface WebHIDCollectionInfo {
  outputReports?: readonly WebHIDReportInfo[];
  inputReports?: readonly WebHIDReportInfo[];
  featureReports?: readonly WebHIDReportInfo[];
}

interface WebHIDDevice {
  readonly opened: boolean;
  readonly vendorId: number;
  readonly productId: number;
  readonly productName: string;
  readonly collections: readonly WebHIDCollectionInfo[];
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: Uint8Array): Promise<void>;
  receiveFeatureReport(reportId: number): Promise<DataView>;
}

interface WebHIDConnectionEvent extends Event {
  readonly device: WebHIDDevice;
}

interface WebHIDDeviceFilter {
  vendorId?: number;
  productId?: number;
  usagePage?: number;
  usage?: number;
}

interface WebHID {
  getDevices(): Promise<WebHIDDevice[]>;
  requestDevice(options: { filters: WebHIDDeviceFilter[] }): Promise<WebHIDDevice[]>;
  addEventListener(type: 'disconnect', listener: (ev: WebHIDConnectionEvent) => void): void;
  removeEventListener(type: 'disconnect', listener: (ev: WebHIDConnectionEvent) => void): void;
}

type NavigatorWithHID = Navigator & { hid?: WebHID };

export interface DualSenseProfileOptions {
  weapon: 'pistol' | 'carbine';
  firing: boolean;
  emptyOrReloading: boolean;
  focusAds: boolean;
  lightbarRgb?: [number, number, number];
}

const SONY_VENDOR_ID = 0x054c;
const DUALSENSE_PRODUCT_ID = 0x0ce6;
const DUALSENSE_EDGE_PRODUCT_ID = 0x0df2;

const DUALSENSE_FILTERS: WebHIDDeviceFilter[] = [
  { vendorId: SONY_VENDOR_ID, productId: DUALSENSE_PRODUCT_ID },
  { vendorId: SONY_VENDOR_ID, productId: DUALSENSE_EDGE_PRODUCT_ID },
];

const USB_OUTPUT_REPORT_ID = 0x02;
const BT_OUTPUT_REPORT_ID = 0x31;
const BT_FEATURE_CALIBRATION_REPORT_ID = 0x05;

const USB_PAYLOAD_LEN = 47;
const BT_PAYLOAD_LEN = 77;
const BT_CRC_SEED = 0xa2;
const BT_OUTPUT_TAG = 0x10;

// Throttle HID reports to ~20 Hz to avoid saturating USB/BT queues
const MIN_REPORT_INTERVAL_MS = 50;

// DualSense Adaptive Trigger mode opcodes
const TRIGGER_MODE_CONTINUOUS = 0x01; // Feedback / continuous lockout resistance
const TRIGGER_MODE_OFF = 0x05;        // Release trigger motor
const TRIGGER_MODE_WEAPON = 0x25;     // 10-zone resistance wall with crisp snap break
const TRIGGER_MODE_VIBRATION = 0x26;  // 10-zone rhythmic vibration

// Precomputed IEEE 802.3 CRC-32 lookup table (reflected polynomial 0xEDB88320)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeBluetoothCrc32(payloadPrefix73: Uint8Array): number {
  let crc = 0xffffffff;
  crc = CRC32_TABLE[(crc ^ BT_CRC_SEED) & 0xff] ^ (crc >>> 8);
  crc = CRC32_TABLE[(crc ^ BT_OUTPUT_REPORT_ID) & 0xff] ^ (crc >>> 8);
  for (let i = 0; i < 73; i++) {
    crc = CRC32_TABLE[(crc ^ payloadPrefix73[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function isDualSenseDevice(d: WebHIDDevice): boolean {
  return (
    d.vendorId === SONY_VENDOR_ID &&
    (d.productId === DUALSENSE_PRODUCT_ID || d.productId === DUALSENSE_EDGE_PRODUCT_ID)
  );
}

function detectBluetooth(device: WebHIDDevice): boolean {
  let hasUsb02 = false;
  let hasBt31 = false;
  for (const col of device.collections) {
    if (col.outputReports) {
      for (const r of col.outputReports) {
        if (r.reportId === USB_OUTPUT_REPORT_ID) hasUsb02 = true;
        if (r.reportId === BT_OUTPUT_REPORT_ID) hasBt31 = true;
      }
    }
    if (col.inputReports) {
      for (const r of col.inputReports) {
        if (r.reportId === BT_OUTPUT_REPORT_ID) hasBt31 = true;
      }
    }
  }
  if (hasUsb02) return false;
  return hasBt31;
}

function buildTriggerOff(): Uint8Array {
  const buf = new Uint8Array(11);
  buf[0] = TRIGGER_MODE_OFF;
  return buf;
}

/**
 * Continuous resistance (`0x01`) from `startPos` (0..255) with `force` (0..255).
 */
function buildTriggerContinuous(startPos: number, force: number): Uint8Array {
  const buf = new Uint8Array(11);
  buf[0] = TRIGGER_MODE_CONTINUOUS;
  buf[1] = clampByte(startPos);
  buf[2] = clampByte(force);
  return buf;
}

/**
 * DualSense Weapon mode (`0x25`): builds a physical resistance wall starting at
 * `startZone` (2..7) and breaking cleanly at `endZone` (startZone+1..8), with
 * `strength` in 0..7 (8 discrete force levels).
 */
function buildTriggerWeapon(startZone: number, endZone: number, strength: number): Uint8Array {
  const buf = new Uint8Array(11);
  const start = Math.max(2, Math.min(7, startZone));
  const end = Math.max(start + 1, Math.min(8, endZone));
  const mask = (1 << start) | (1 << end);
  buf[0] = TRIGGER_MODE_WEAPON;
  buf[1] = mask & 0xff;
  buf[2] = (mask >>> 8) & 0xff;
  buf[3] = Math.max(0, Math.min(7, strength));
  return buf;
}

/**
 * DualSense Vibration mode (`0x26`): rhythmic oscillation across `startZone..endZone`
 * with 3-bit amplitude (0..7) and `frequencyHz` (1..255).
 */
function buildTriggerVibration(
  startZone: number,
  endZone: number,
  amplitude: number,
  frequencyHz: number
): Uint8Array {
  const buf = new Uint8Array(11);
  const start = Math.max(0, Math.min(9, startZone));
  const end = Math.max(start, Math.min(9, endZone));
  const amp = Math.max(0, Math.min(7, amplitude));

  let activeZones = 0;
  let packedStrengths = 0;
  for (let z = start; z <= end; z++) {
    activeZones |= 1 << z;
    packedStrengths |= amp << (z * 3);
  }

  buf[0] = TRIGGER_MODE_VIBRATION;
  buf[1] = activeZones & 0xff;
  buf[2] = (activeZones >>> 8) & 0xff;
  buf[3] = packedStrengths & 0xff;
  buf[4] = (packedStrengths >>> 8) & 0xff;
  buf[5] = (packedStrengths >>> 16) & 0xff;
  buf[6] = (packedStrengths >>> 24) & 0xff;
  buf[9] = Math.max(1, Math.min(255, Math.round(frequencyHz)));
  return buf;
}

// L2 Two-Stage Physical Detent:
// Effortless through ~50% travel for canted point-aim, hits a crisp mechanical wall
// at zone 5 (~52%) and breaks cleanly at zone 7 (~74%) with strength 6/8 (level 5)
// right as Focus ADS engages (>= 0.76).
const L2_TWO_STAGE_DETENT = buildTriggerWeapon(5, 7, 5);

// R2 Per-Weapon Profiles:
// - Pistol: crisp semi-auto single-stage trigger wall (start ~22% zone 2, break ~55% zone 5, force 5)
const R2_PISTOL_WALL = buildTriggerWeapon(2, 5, 5);
// - Carbine idle: tactical single-stage trigger break
const R2_CARBINE_BREAK = buildTriggerWeapon(2, 4, 4);
// - Carbine firing: rhythmic full-auto cyclic kick (~14 Hz / 840 RPM)
const R2_CARBINE_AUTO_VIB = buildTriggerVibration(2, 9, 5, 14);
// - Empty / Reloading: firm continuous lockout resistance
const R2_EMPTY_LOCKOUT = buildTriggerContinuous(0x18, 0xe0);

export class DualSenseHID {
  private device: WebHIDDevice | null = null;
  private isBluetooth = false;
  private btSeq = 0;
  private lastProfileKey = '';
  private lastSendTimeMs = 0;
  private sending = false;
  private onDisconnectBound: ((ev: WebHIDConnectionEvent) => void) | null = null;

  private getHID(): WebHID | null {
    if (typeof navigator === 'undefined') return null;
    const nav = navigator as NavigatorWithHID;
    return nav.hid ?? null;
  }

  public isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'hid' in navigator;
  }

  public isConnected(): boolean {
    return this.device !== null && this.device.opened;
  }

  public getDeviceName(): string {
    if (!this.device) return '';
    if (this.device.productName) return this.device.productName;
    return this.device.productId === DUALSENSE_EDGE_PRODUCT_ID
      ? 'DualSense Edge'
      : 'DualSense Wireless Controller';
  }

  /**
   * Opens the browser WebHID picker (must be called from a user gesture),
   * connects to the chosen PS5 DualSense / DualSense Edge, and immediately
   * engages the L2 two-stage physical detent.
   */
  public async requestPair(): Promise<boolean> {
    const hid = this.getHID();
    if (!hid) return false;

    try {
      const devices = await hid.requestDevice({ filters: DUALSENSE_FILTERS });
      const chosen = devices.find(isDualSenseDevice) ?? devices[0];
      if (!chosen) return false;
      return await this.attachDevice(chosen);
    } catch {
      return false;
    }
  }

  /**
   * Silently reconnects to a previously authorized DualSense controller if present.
   */
  public async tryAutoReconnect(): Promise<boolean> {
    if (this.isConnected()) return true;
    const hid = this.getHID();
    if (!hid) return false;

    try {
      const devices = await hid.getDevices();
      const found = devices.find(isDualSenseDevice);
      if (!found) return false;
      return await this.attachDevice(found);
    } catch {
      return false;
    }
  }

  /**
   * Dirty-checked & throttled (~20 Hz) adaptive trigger & lightbar updater.
   */
  public updateProfile(opts: DualSenseProfileOptions): void {
    if (!this.isConnected()) return;

    const rgbKey = opts.lightbarRgb
      ? `${clampByte(opts.lightbarRgb[0])},${clampByte(opts.lightbarRgb[1])},${clampByte(opts.lightbarRgb[2])}`
      : '';
    const key = `${opts.weapon}|${opts.firing ? 1 : 0}|${opts.emptyOrReloading ? 1 : 0}|${opts.focusAds ? 1 : 0}|${rgbKey}`;

    if (key === this.lastProfileKey) return;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastSendTimeMs < MIN_REPORT_INTERVAL_MS || this.sending) {
      return;
    }

    this.lastProfileKey = key;
    this.lastSendTimeMs = now;

    const r2Effect = this.selectR2Effect(opts);
    const l2Effect = L2_TWO_STAGE_DETENT;
    void this.sendCommonReport(r2Effect, l2Effect, opts.lightbarRgb);
  }

  /**
   * Releases trigger tension and closes the WebHID device.
   */
  public disconnect(): void {
    const dev = this.device;
    this.detachDisconnectListener();
    this.device = null;
    this.lastProfileKey = '';
    this.lastSendTimeMs = 0;

    if (dev && dev.opened) {
      const off = buildTriggerOff();
      void this.sendCommonReportToDevice(dev, this.isBluetooth, off, off, undefined)
        .catch(() => {})
        .finally(() => {
          dev.close().catch(() => {});
        });
    }
  }

  private async attachDevice(device: WebHIDDevice): Promise<boolean> {
    if (this.device && this.device !== device) {
      this.disconnect();
    }

    try {
      if (!device.opened) {
        await device.open();
      }
    } catch {
      return false;
    }

    this.device = device;
    this.isBluetooth = detectBluetooth(device);
    this.btSeq = 0;
    this.lastProfileKey = '';
    this.lastSendTimeMs = 0;

    // Reading Feature Report 0x05 switches Bluetooth DualSense into extended 0x31 report mode
    if (this.isBluetooth) {
      try {
        await device.receiveFeatureReport(BT_FEATURE_CALIBRATION_REPORT_ID);
      } catch {
        // Non-fatal: some OS stacks already have extended BT mode active
      }
    }

    this.attachDisconnectListener();

    // Immediately engage L2 two-stage detent & default pistol R2 trigger wall
    const initial: DualSenseProfileOptions = {
      weapon: 'pistol',
      firing: false,
      emptyOrReloading: false,
      focusAds: false,
      lightbarRgb: [20, 90, 220],
    };
    this.lastSendTimeMs = 0;
    this.updateProfile(initial);
    return true;
  }

  private attachDisconnectListener(): void {
    this.detachDisconnectListener();
    const hid = this.getHID();
    if (!hid) return;
    this.onDisconnectBound = (ev: WebHIDConnectionEvent) => {
      if (this.device && ev.device === this.device) {
        this.detachDisconnectListener();
        this.device = null;
        this.lastProfileKey = '';
      }
    };
    hid.addEventListener('disconnect', this.onDisconnectBound);
  }

  private detachDisconnectListener(): void {
    const hid = this.getHID();
    if (hid && this.onDisconnectBound) {
      hid.removeEventListener('disconnect', this.onDisconnectBound);
    }
    this.onDisconnectBound = null;
  }

  private selectR2Effect(opts: DualSenseProfileOptions): Uint8Array {
    if (opts.emptyOrReloading) {
      return R2_EMPTY_LOCKOUT;
    }
    if (opts.weapon === 'pistol') {
      return R2_PISTOL_WALL;
    }
    return opts.firing ? R2_CARBINE_AUTO_VIB : R2_CARBINE_BREAK;
  }

  private buildCommonPayload(
    r2Effect: Uint8Array,
    l2Effect: Uint8Array,
    lightbarRgb?: [number, number, number]
  ): Uint8Array {
    const common = new Uint8Array(USB_PAYLOAD_LEN);
    // valid_flag0: bit 2 = R2 trigger motor (0x04), bit 3 = L2 trigger motor (0x08)
    common[0] = 0x0c;
    // valid_flag1: bit 2 = lightbar RGB (0x04)
    common[1] = lightbarRgb ? 0x04 : 0x00;

    // R2 adaptive trigger payload: bytes 10..20 (11 bytes)
    common.set(r2Effect, 10);
    // L2 adaptive trigger payload: bytes 21..31 (11 bytes)
    common.set(l2Effect, 21);

    if (lightbarRgb) {
      common[42] = 0x00; // High LED brightness
      common[44] = clampByte(lightbarRgb[0]);
      common[45] = clampByte(lightbarRgb[1]);
      common[46] = clampByte(lightbarRgb[2]);
    }
    return common;
  }

  private async sendCommonReport(
    r2Effect: Uint8Array,
    l2Effect: Uint8Array,
    lightbarRgb?: [number, number, number]
  ): Promise<void> {
    if (!this.device || !this.device.opened) return;
    this.sending = true;
    try {
      await this.sendCommonReportToDevice(
        this.device,
        this.isBluetooth,
        r2Effect,
        l2Effect,
        lightbarRgb
      );
    } catch {
      if (this.device && !this.device.opened) {
        this.device = null;
        this.lastProfileKey = '';
      }
    } finally {
      this.sending = false;
    }
  }

  private async sendCommonReportToDevice(
    device: WebHIDDevice,
    bluetooth: boolean,
    r2Effect: Uint8Array,
    l2Effect: Uint8Array,
    lightbarRgb?: [number, number, number]
  ): Promise<void> {
    const common = this.buildCommonPayload(r2Effect, l2Effect, lightbarRgb);

    if (!bluetooth) {
      await device.sendReport(USB_OUTPUT_REPORT_ID, common);
      return;
    }

    const bt = new Uint8Array(BT_PAYLOAD_LEN);
    bt[0] = ((this.btSeq & 0x0f) << 4) | 0x02;
    this.btSeq = (this.btSeq + 1) & 0x0f;
    bt[1] = BT_OUTPUT_TAG;
    bt.set(common, 2);

    const crc = computeBluetoothCrc32(bt);
    bt[73] = crc & 0xff;
    bt[74] = (crc >>> 8) & 0xff;
    bt[75] = (crc >>> 16) & 0xff;
    bt[76] = (crc >>> 24) & 0xff;

    await device.sendReport(BT_OUTPUT_REPORT_ID, bt);
  }
}
