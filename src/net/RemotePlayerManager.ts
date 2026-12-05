import * as THREE from 'three';
import type { NetPlayerState } from '../types/multiplayer';

interface RemoteOperatorAvatar {
  id: string;
  root: THREE.Group;
  upperBody: THREE.Group;
  headGroup: THREE.Group;
  armsGroup: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  carbineGroup: THREE.Group;
  pistolGroup: THREE.Group;
  muzzleFlashGroup: THREE.Group;
  muzzleLight: THREE.PointLight;
  flashlightCone: THREE.Mesh;
  flashlightLens: THREE.Mesh;
  laserBeam: THREE.Mesh;
  nameSprite: THREE.Sprite;
  nameCanvas: HTMLCanvasElement;
  nameTexture: THREE.CanvasTexture;
  hitboxes: THREE.Mesh[];

  // Interpolation state
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentYaw: number;
  targetYaw: number;
  currentPitch: number;
  targetPitch: number;
  currentCrouch: number;
  targetCrouch: number;
  currentLean: number;
  targetLean: number;
  stridePhase: number; // gait cycle in [0,1)
  deathTilt: number;

  // Procedural animation state
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftAnkle: THREE.Group;
  rightAnkle: THREE.Group;
  armSegs: THREE.Mesh[]; // [leftUpper, leftLower, rightUpper, rightLower]
  velX: number; // smoothed local-space velocity (x right, z back)
  velZ: number;
  moveW: number;
  aimBlend: number;
  recoil: number;
  flinchT: number;
  flinchX: number;
  flinchZ: number;
  deathT: number;
  deathSign: number;
  prevHp: number;
  wasAlive: boolean;
  time: number;

  // Visual / gameplay flags
  muzzleFlashTimer: number;
  alive: boolean;
  hp: number;
  callsign: string;
  weapon: 'pistol' | 'carbine';
  aiming: boolean;
  flashlight: boolean;
  laser: boolean;
  lastBadgeKey: string;
}

const POS_LERP_RATE = 14;
const ROT_LERP_RATE = 16;
const SNAP_DISTANCE_SQ = 36; // 6m teleport snap threshold

function lerpAngle(current: number, target: number, alpha: number): number {
  const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + diff * alpha;
}

// --- Procedural animation constants & scratch ---
const LEG_THIGH = 0.4;
const LEG_SHIN = 0.38;
const ARM_SEG = 0.34;
const ARM_MESH_LEN = 0.32; // geoArm height
const HIP_X = 0.115;
const HIP_Y_STAND = 0.82;
const ANKLE_H = 0.06; // ankle (boot centre) height above ground
const _vT = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vAx = new THREE.Vector3();
const _vS = new THREE.Vector3();
const _vH = new THREE.Vector3();
const _vM = new THREE.Vector3();
const _vHint = new THREE.Vector3();
const _vDir = new THREE.Vector3();
const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const V_DOWN = new THREE.Vector3(0, -1, 0);
const V_UP = new THREE.Vector3(0, 1, 0);
const V_FWD = new THREE.Vector3(0, 0, -1);
const V_X = new THREE.Vector3(1, 0, 0);

function sat(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
function smooth01(e0: number, e1: number, v: number): number {
  const t = sat((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Two-bone leg IK in hip space (knee bends forward = -Z). Keeps boot flat on the ground. */
function solveLeg(
  hip: THREE.Object3D,
  knee: THREE.Object3D,
  ankle: THREE.Object3D,
  tx: number,
  ty: number,
  tz: number,
  toePitch: number
): void {
  _vT.set(tx, ty, tz);
  let d = _vT.length();
  d = Math.min(Math.max(d, 0.2), (LEG_THIGH + LEG_SHIN) * 0.998);
  _vT.normalize();
  const cosK = (LEG_THIGH * LEG_THIGH + LEG_SHIN * LEG_SHIN - d * d) / (2 * LEG_THIGH * LEG_SHIN);
  const flex = Math.PI - Math.acos(Math.min(1, Math.max(-1, cosK)));
  const cosA = (LEG_THIGH * LEG_THIGH + d * d - LEG_SHIN * LEG_SHIN) / (2 * LEG_THIGH * d);
  const alpha = Math.acos(Math.min(1, Math.max(-1, cosA)));
  _vAx.crossVectors(_vT, V_FWD);
  if (_vAx.lengthSq() < 1e-6) _vAx.copy(V_X);
  else _vAx.normalize();
  _qA.setFromAxisAngle(_vAx, alpha);
  _vD.copy(_vT).applyQuaternion(_qA);
  hip.quaternion.setFromUnitVectors(V_DOWN, _vD);
  knee.rotation.set(-flex, 0, 0);
  _qB.copy(hip.quaternion).multiply(knee.quaternion).invert();
  _qA.setFromAxisAngle(V_X, toePitch);
  ankle.quaternion.copy(_qB).multiply(_qA);
}

/** Two-bone arm IK in armsGroup space; elbow hint points outward/down. */
function solveArmSegs(
  upper: THREE.Mesh,
  lower: THREE.Mesh,
  sx: number,
  sy: number,
  sz: number,
  hx: number,
  hy: number,
  hz: number,
  side: number
): void {
  _vS.set(sx, sy, sz);
  _vH.set(hx, hy, hz);
  _vDir.subVectors(_vH, _vS);
  let d = _vDir.length();
  d = Math.min(Math.max(d, 0.08), ARM_SEG * 2 * 0.99);
  _vDir.normalize();
  _vH.copy(_vS).addScaledVector(_vDir, d);
  const a = d * 0.5;
  const h = Math.sqrt(Math.max(0, ARM_SEG * ARM_SEG - a * a));
  _vHint.set(side * 0.75, -1, 0.3);
  _vHint.addScaledVector(_vDir, -_vHint.dot(_vDir)).normalize();
  _vM.copy(_vS).addScaledVector(_vDir, a).addScaledVector(_vHint, h);

  _vD.subVectors(_vM, _vS).normalize();
  upper.position.copy(_vS).add(_vM).multiplyScalar(0.5);
  upper.quaternion.setFromUnitVectors(V_UP, _vD);
  upper.scale.set(1, ARM_SEG / ARM_MESH_LEN, 1);
  _vD.subVectors(_vH, _vM).normalize();
  lower.position.copy(_vM).add(_vH).multiplyScalar(0.5);
  lower.quaternion.setFromUnitVectors(V_UP, _vD);
  lower.scale.set(0.92, ARM_SEG / ARM_MESH_LEN, 0.92);
}

export class RemotePlayerManager {
  private readonly scene: THREE.Scene;
  private readonly group = new THREE.Group();
  private readonly avatars = new Map<string, RemoteOperatorAvatar>();

  // Shared materials
  private readonly matUniform: THREE.MeshStandardMaterial;
  private readonly matArmor: THREE.MeshStandardMaterial;
  private readonly matPouch: THREE.MeshStandardMaterial;
  private readonly matHelmet: THREE.MeshStandardMaterial;
  private readonly matVisor: THREE.MeshStandardMaterial;
  private readonly matDarkMetal: THREE.MeshStandardMaterial;
  private readonly matBoots: THREE.MeshStandardMaterial;
  private readonly matSkinMask: THREE.MeshStandardMaterial;
  private readonly matMuzzleFlash: THREE.MeshBasicMaterial;
  private readonly matFlashlightCone: THREE.MeshBasicMaterial;
  private readonly matFlashlightLens: THREE.MeshBasicMaterial;
  private readonly matLaser: THREE.MeshBasicMaterial;

  // Shared geometries
  private readonly geoTorso: THREE.BoxGeometry;
  private readonly geoPlateCarrier: THREE.BoxGeometry;
  private readonly geoPouch: THREE.BoxGeometry;
  private readonly geoPack: THREE.BoxGeometry;
  private readonly geoAntenna: THREE.CylinderGeometry;
  private readonly geoHead: THREE.SphereGeometry;
  private readonly geoHelmet: THREE.SphereGeometry;
  private readonly geoVisor: THREE.BoxGeometry;
  private readonly geoNvgMount: THREE.BoxGeometry;
  private readonly geoNvgTube: THREE.CylinderGeometry;
  private readonly geoEarcup: THREE.BoxGeometry;
  private readonly geoLeg: THREE.BoxGeometry;
  private readonly geoKneepad: THREE.BoxGeometry;
  private readonly geoBoot: THREE.BoxGeometry;
  private readonly geoArm: THREE.BoxGeometry;
  private readonly geoFlashPlane: THREE.PlaneGeometry;
  private readonly geoFlashlightCone: THREE.ConeGeometry;
  private readonly geoFlashlightLens: THREE.SphereGeometry;
  private readonly geoLaser: THREE.CylinderGeometry;

  private readonly tmpDelta = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.name = 'RemotePlayers';
    this.scene.add(this.group);

    // Tactical operator palette (dark olive / slate / matte black)
    this.matUniform = new THREE.MeshStandardMaterial({ color: 0x353b37, roughness: 0.88, metalness: 0.05 });
    this.matArmor = new THREE.MeshStandardMaterial({ color: 0x262a28, roughness: 0.78, metalness: 0.14 });
    this.matPouch = new THREE.MeshStandardMaterial({ color: 0x3d4338, roughness: 0.84, metalness: 0.08 });
    this.matHelmet = new THREE.MeshStandardMaterial({ color: 0x2a2f2b, roughness: 0.62, metalness: 0.22 });
    this.matVisor = new THREE.MeshStandardMaterial({ color: 0x111820, roughness: 0.18, metalness: 0.75 });
    this.matDarkMetal = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.45, metalness: 0.65 });
    this.matBoots = new THREE.MeshStandardMaterial({ color: 0x1e1d1b, roughness: 0.85, metalness: 0.1 });
    this.matSkinMask = new THREE.MeshStandardMaterial({ color: 0x202224, roughness: 0.9, metalness: 0.02 });

    this.matMuzzleFlash = new THREE.MeshBasicMaterial({
      color: 0xffcc55,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.matFlashlightCone = new THREE.MeshBasicMaterial({
      color: 0xeaf4ff,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.matFlashlightLens = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.matLaser = new THREE.MeshBasicMaterial({
      color: 0x2bff66,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Shared geometries
    this.geoTorso = new THREE.BoxGeometry(0.38, 0.52, 0.24);
    this.geoPlateCarrier = new THREE.BoxGeometry(0.41, 0.40, 0.28);
    this.geoPouch = new THREE.BoxGeometry(0.085, 0.14, 0.05);
    this.geoPack = new THREE.BoxGeometry(0.28, 0.34, 0.12);
    this.geoAntenna = new THREE.CylinderGeometry(0.005, 0.007, 0.34, 6);
    this.geoHead = new THREE.SphereGeometry(0.118, 12, 10);
    this.geoHelmet = new THREE.SphereGeometry(0.136, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
    this.geoVisor = new THREE.BoxGeometry(0.19, 0.068, 0.08);
    this.geoNvgMount = new THREE.BoxGeometry(0.06, 0.045, 0.055);
    this.geoNvgTube = new THREE.CylinderGeometry(0.018, 0.02, 0.075, 8);
    this.geoEarcup = new THREE.BoxGeometry(0.036, 0.078, 0.065);
    this.geoLeg = new THREE.BoxGeometry(0.15, 0.78, 0.16);
    this.geoKneepad = new THREE.BoxGeometry(0.12, 0.12, 0.04);
    this.geoBoot = new THREE.BoxGeometry(0.13, 0.12, 0.24);
    this.geoArm = new THREE.BoxGeometry(0.105, 0.32, 0.105);
    this.geoFlashPlane = new THREE.PlaneGeometry(0.26, 0.26);
    this.geoFlashlightCone = new THREE.ConeGeometry(0.85, 6.5, 16, 1, true);
    this.geoFlashlightCone.translate(0, -3.25, 0);
    this.geoFlashlightCone.rotateX(Math.PI * 0.5); // apex at origin, extends along -Z
    this.geoFlashlightLens = new THREE.SphereGeometry(0.028, 8, 8);
    this.geoLaser = new THREE.CylinderGeometry(0.004, 0.004, 18, 6);
    this.geoLaser.rotateX(Math.PI * 0.5);
    this.geoLaser.translate(0, 0, -9);
  }

  public upsertPlayer(state: NetPlayerState): void {
    let avatar = this.avatars.get(state.id);
    if (!avatar) {
      avatar = this.createAvatar(state);
      this.avatars.set(state.id, avatar);
      this.group.add(avatar.root);
    }

    avatar.targetPos.set(state.x, state.y, state.z);
    if (avatar.currentPos.distanceToSquared(avatar.targetPos) > SNAP_DISTANCE_SQ) {
      avatar.currentPos.copy(avatar.targetPos);
      avatar.currentYaw = state.yaw;
    }

    avatar.targetYaw = state.yaw;
    avatar.targetPitch = state.pitch;
    avatar.targetCrouch = THREE.MathUtils.clamp(state.crouch, 0, 1);
    avatar.targetLean = THREE.MathUtils.clamp(state.lean, -1, 1);
    avatar.alive = state.alive;
    const newHp = Math.max(0, Math.round(state.hp));
    if (newHp < avatar.prevHp && state.alive) {
      avatar.flinchT = 0.35;
      avatar.flinchX = Math.random() * 2 - 1;
      avatar.flinchZ = 0.6 + Math.random() * 0.4;
    }
    avatar.prevHp = newHp;
    avatar.hp = newHp;
    avatar.callsign = state.callsign || 'OP';
    avatar.weapon = state.weapon;
    avatar.aiming = state.aiming || state.focusAds;
    avatar.flashlight = state.flashlight && state.alive;
    avatar.laser = state.laser && state.alive;

    avatar.carbineGroup.visible = state.weapon === 'carbine';
    avatar.pistolGroup.visible = state.weapon === 'pistol';
    avatar.flashlightCone.visible = avatar.flashlight;
    avatar.flashlightLens.visible = avatar.flashlight;
    avatar.laserBeam.visible = avatar.laser;

    this.refreshNameBadge(avatar);
  }

  public removePlayer(id: string): void {
    const avatar = this.avatars.get(id);
    if (!avatar) return;
    this.disposeAvatar(avatar);
    this.avatars.delete(id);
  }

  public triggerMuzzleFlash(id: string): void {
    const avatar = this.avatars.get(id);
    if (!avatar || !avatar.alive) return;
    avatar.muzzleFlashTimer = 0.065;
    avatar.recoil = 1;
    avatar.muzzleFlashGroup.visible = true;
    avatar.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
    avatar.muzzleLight.intensity = 4.2;
  }

  public getShootableMeshes(): THREE.Object3D[] {
    const meshes: THREE.Object3D[] = [];
    for (const avatar of this.avatars.values()) {
      if (!avatar.alive) continue;
      for (const hb of avatar.hitboxes) {
        meshes.push(hb);
      }
    }
    return meshes;
  }

  public update(dt: number): void {
    if (dt <= 0) return;
    const clampedDt = Math.min(dt, 0.1);
    const posAlpha = 1 - Math.exp(-POS_LERP_RATE * clampedDt);
    const rotAlpha = 1 - Math.exp(-ROT_LERP_RATE * clampedDt);

    for (const avatar of this.avatars.values()) {
      const prevX = avatar.currentPos.x;
      const prevZ = avatar.currentPos.z;
      avatar.currentPos.lerp(avatar.targetPos, posAlpha);
      avatar.currentYaw = lerpAngle(avatar.currentYaw, avatar.targetYaw, rotAlpha);
      avatar.currentPitch = THREE.MathUtils.lerp(avatar.currentPitch, avatar.targetPitch, rotAlpha);
      avatar.currentCrouch = THREE.MathUtils.lerp(avatar.currentCrouch, avatar.targetCrouch, rotAlpha);
      avatar.currentLean = THREE.MathUtils.lerp(avatar.currentLean, avatar.targetLean, rotAlpha);

      avatar.root.position.copy(avatar.currentPos);
      avatar.root.rotation.y = avatar.currentYaw;
      this.animateAvatar(avatar, clampedDt, avatar.currentPos.x - prevX, avatar.currentPos.z - prevZ);


      // Muzzle flash decay
      if (avatar.muzzleFlashTimer > 0) {
        avatar.muzzleFlashTimer -= clampedDt;
        if (avatar.muzzleFlashTimer <= 0) {
          avatar.muzzleFlashTimer = 0;
          avatar.muzzleFlashGroup.visible = false;
          avatar.muzzleLight.intensity = 0;
        } else {
          const t = avatar.muzzleFlashTimer / 0.065;
          avatar.muzzleLight.intensity = 4.2 * t;
          const s = 0.75 + 0.55 * t;
          avatar.muzzleFlashGroup.scale.setScalar(s);
        }
      }
    }
  }

  /**
   * Procedural pose for one avatar. dx/dz are the world-space displacement of the
   * interpolated position this frame, so the gait is driven by the *interpolated*
   * velocity (stride length matches ground speed -> feet plant without sliding).
   */
  private animateAvatar(a: RemoteOperatorAvatar, dt: number, dx: number, dz: number): void {
    a.time += dt;
    const alive = a.alive;
    if (alive !== a.wasAlive) {
      a.deathT = 0;
      a.wasAlive = alive;
    }
    if (alive) a.deathT = 0;
    else a.deathT += dt;

    // --- smoothed local-space velocity (x right, z back) ---
    const inv = 1 / Math.max(dt, 0.001);
    let wx = dx * inv;
    let wz = dz * inv;
    if (wx * wx + wz * wz > 144) {
      wx = 0;
      wz = 0;
    }
    const cy = Math.cos(a.currentYaw);
    const sy = Math.sin(a.currentYaw);
    const vk = 1 - Math.exp(-12 * dt);
    a.velX += (wx * cy - wz * sy - a.velX) * vk;
    a.velZ += (wx * sy + wz * cy - a.velZ) * vk;
    const speed = alive ? Math.hypot(a.velX, a.velZ) : 0;
    const run = sat((speed - 2.6) / 2.4);
    const mk = 1 - Math.exp(-10 * dt);
    a.moveW += (smooth01(0.2, 0.7, speed) - a.moveW) * mk;
    const w = a.moveW;
    const aimK = 1 - Math.exp(-10 * dt);
    a.aimBlend += ((a.aiming && alive ? 1 : 0) - a.aimBlend) * aimK;
    const aim = a.aimBlend;
    a.recoil = Math.max(0, a.recoil - dt * 13);
    a.flinchT = Math.max(0, a.flinchT - dt);
    const fl = a.flinchT / 0.35;
    const flK = fl * fl;

    // --- death sequence: knees buckle, then topple with weight and settle ---
    const dT = a.deathT;
    const buckle = alive ? 0 : smooth01(0, 0.28, dT);
    let fallFrac = 0;
    if (!alive) {
      const u = (dT - 0.18) / 0.55;
      if (u > 0) {
        if (u < 1) fallFrac = u * u;
        else {
          const v = dT - 0.73;
          fallFrac = 1 - 0.06 * Math.abs(Math.sin(16 * v)) * Math.exp(-7 * v);
        }
      }
    }
    const maxTilt = Math.PI * 0.47;
    a.deathTilt = maxTilt * fallFrac;
    a.root.rotation.x = a.deathTilt * a.deathSign;
    a.root.position.y = a.currentPos.y + 0.12 * fallFrac;

    // --- gait cycle: stride length matches ground speed ---
    const crouch = Math.max(a.currentCrouch, buckle * 0.8);
    const stride = Math.min(1.3, (0.42 + 0.22 * speed) * (1 - 0.35 * a.currentCrouch));
    const duty = 0.6 - 0.1 * run;
    if (speed > 0.15) {
      a.stridePhase = (a.stridePhase + ((duty * speed) / stride) * dt) % 1;
    }
    const p0 = a.stridePhase;
    const invSp = speed > 0.05 ? 1 / speed : 0;
    const dirX = speed > 0.05 ? a.velX * invSp : 0;
    const dirZ = speed > 0.05 ? a.velZ * invSp : -1;

    // hip height with step bob + sway
    const bobAmp = (0.02 + 0.025 * run) * w;
    const hipY = HIP_Y_STAND - crouch * 0.4 - bobAmp * (0.5 + 0.5 * Math.cos(4 * Math.PI * p0));
    const hipZ = 0.06 * crouch;
    const sway = -0.022 * Math.cos(2 * Math.PI * (p0 - 0.3)) * w;
    const legs = [
      { hip: a.leftLegPivot, knee: a.leftKnee, ankle: a.leftAnkle, side: -1, ph: p0 },
      { hip: a.rightLegPivot, knee: a.rightKnee, ankle: a.rightAnkle, side: 1, ph: (p0 + 0.5) % 1 },
    ];
    for (let i = 0; i < 2; i++) {
      const L = legs[i];
      const p = L.ph;
      let f: number;
      let lift = 0;
      let toe = 0;
      if (p < duty) {
        const u = p / duty;
        f = (stride * 0.5) * (1 - 2 * u); // planted foot moves back at ground speed
        toe = u > 0.8 ? -(u - 0.8) * 2.0 * w : 0; // heel lifts at push-off (toe down)
      } else {
        const u = (p - duty) / (1 - duty);
        const e = u * u * (3 - 2 * u);
        f = -stride * 0.5 + stride * e;
        lift = Math.sin(Math.PI * u) * (0.08 + 0.09 * run) * w;
        toe = Math.sin(Math.PI * u) * 0.25 * w; // toe up while swinging
      }
      f *= w;
      const stance = L.side * HIP_X;
      const spreadX = L.side * 0.02 * crouch;
      L.hip.position.set(stance + sway, hipY, hipZ);
      const fx = dirX * f + spreadX;
      const fzz = dirZ * f - 0.02 * crouch;
      solveLeg(L.hip, L.knee, L.ankle, fx, ANKLE_H + lift - hipY, fzz - hipZ, toe);
    }

    // --- upper body ---
    const breath = Math.sin(a.time * 1.9);
    const fwdAmt = sat(-a.velZ / 4);
    const backAmt = sat(a.velZ / 3);
    const leanX =
      -(0.04 + 0.1 * run) * fwdAmt * w -
      crouch * 0.22 +
      backAmt * 0.08 * w +
      flK * 0.26 * a.flinchZ +
      -buckle * 0.25 * a.deathSign;
    const twist = Math.sin(2 * Math.PI * p0) * 0.045 * w;
    a.upperBody.position.set(
      a.currentLean * 0.17 - sway * 0.5,
      hipY + 0.095 + breath * 0.003 - bobAmp * 0.2,
      hipZ * 0.5
    );
    a.upperBody.rotation.set(
      leanX,
      twist,
      -a.currentLean * 0.24 - THREE.MathUtils.clamp(a.velX * 0.02, -0.07, 0.07) * w + flK * 0.2 * a.flinchX + sway * 1.5
    );

    // head: stays level-ish, follows aim pitch
    const clampedPitch = THREE.MathUtils.clamp(a.currentPitch, -1.15, 1.15);
    a.headGroup.rotation.set(
      clampedPitch * 0.65 - leanX * 0.5 + flK * 0.3 + breath * 0.004,
      -twist * 1.2,
      -flK * 0.15 * a.flinchX
    );

    // weapon-ready arm group: aim raises & tucks; low-ready when sprinting un-aimed
    const lowReady = (1 - aim) * (0.1 + 0.3 * run * w);
    a.armsGroup.position.set(0, 0.36 + 0.045 * aim + breath * 0.002, -0.05 * aim + a.recoil * 0.055);
    a.armsGroup.rotation.set(
      clampedPitch * 0.88 - lowReady - leanX * 0.6 + a.recoil * 0.05 + Math.sin(a.time * 1.3) * 0.004,
      -twist * 0.9,
      0
    );

    // arm IK: both hands on the weapon (or slack when dead)
    const hold = 1 - smooth01(0.05, 0.4, dT);
    const pistol = a.weapon === 'pistol';
    const rhx = pistol ? 0.09 : 0.11;
    const rhy = pistol ? -0.05 : -0.1;
    const rhz = pistol ? -0.3 : -0.26;
    const lhx = pistol ? 0.075 : 0.1;
    const lhy = pistol ? -0.09 : -0.045;
    const lhz = pistol ? -0.29 : -0.5 + aim * 0.03;
    const slackY = -0.62;
    const sg = a.armSegs;
    solveArmSegs(
      sg[0],
      sg[1],
      -0.21,
      -0.02,
      0,
      THREE.MathUtils.lerp(-0.3, lhx, hold),
      THREE.MathUtils.lerp(slackY, lhy, hold),
      THREE.MathUtils.lerp(0.06, lhz, hold),
      -1
    );
    solveArmSegs(
      sg[2],
      sg[3],
      0.21,
      -0.02,
      0,
      THREE.MathUtils.lerp(0.3, rhx, hold),
      THREE.MathUtils.lerp(slackY, rhy, hold),
      THREE.MathUtils.lerp(0.06, rhz, hold),
      1
    );

    // badge tracks posture
    a.nameSprite.position.y = 1.98 - crouch * 0.44;
    a.nameSprite.visible = alive || a.deathTilt < 1.2;
  }

  public clear(): void {
    for (const avatar of this.avatars.values()) {
      this.disposeAvatar(avatar);
    }
    this.avatars.clear();
  }

  public dispose(): void {
    this.clear();
    this.scene.remove(this.group);

    this.matUniform.dispose();
    this.matArmor.dispose();
    this.matPouch.dispose();
    this.matHelmet.dispose();
    this.matVisor.dispose();
    this.matDarkMetal.dispose();
    this.matBoots.dispose();
    this.matSkinMask.dispose();
    this.matMuzzleFlash.dispose();
    this.matFlashlightCone.dispose();
    this.matFlashlightLens.dispose();
    this.matLaser.dispose();

    this.geoTorso.dispose();
    this.geoPlateCarrier.dispose();
    this.geoPouch.dispose();
    this.geoPack.dispose();
    this.geoAntenna.dispose();
    this.geoHead.dispose();
    this.geoHelmet.dispose();
    this.geoVisor.dispose();
    this.geoNvgMount.dispose();
    this.geoNvgTube.dispose();
    this.geoEarcup.dispose();
    this.geoLeg.dispose();
    this.geoKneepad.dispose();
    this.geoBoot.dispose();
    this.geoArm.dispose();
    this.geoFlashPlane.dispose();
    this.geoFlashlightCone.dispose();
    this.geoFlashlightLens.dispose();
    this.geoLaser.dispose();
  }

  // ---------------------------------------------------------------------------
  // Avatar builder
  // ---------------------------------------------------------------------------

  private createAvatar(state: NetPlayerState): RemoteOperatorAvatar {
    const root = new THREE.Group();
    root.name = `RemoteOp_${state.id}`;
    const hitboxes: THREE.Mesh[] = [];

    const tagHitbox = (mesh: THREE.Mesh, zone: 'head' | 'torso' | 'limb') => {
      mesh.userData.remotePeerId = state.id;
      mesh.userData.hitZone = zone;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      hitboxes.push(mesh);
    };

    // --- Legs ---
    const buildLeg = (side: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.115, 0.84, 0);

      // Thigh (hip joint)
      const thigh = new THREE.Mesh(this.geoLeg, this.matUniform);
      thigh.scale.set(1.05, LEG_THIGH / 0.78, 1.05);
      thigh.position.set(0, -LEG_THIGH * 0.5, 0);
      tagHitbox(thigh, 'limb');
      pivot.add(thigh);

      // Shin (knee joint)
      const kneeG = new THREE.Group();
      kneeG.position.set(0, -LEG_THIGH, 0);
      pivot.add(kneeG);

      const shin = new THREE.Mesh(this.geoLeg, this.matUniform);
      shin.scale.set(0.9, LEG_SHIN / 0.78, 0.9);
      shin.position.set(0, -LEG_SHIN * 0.5, 0);
      tagHitbox(shin, 'limb');
      kneeG.add(shin);

      const kneepad = new THREE.Mesh(this.geoKneepad, this.matArmor);
      kneepad.position.set(0, 0.0, -0.085);
      kneeG.add(kneepad);

      // Ankle (boot centre)
      const ankle = new THREE.Group();
      ankle.position.set(0, -LEG_SHIN, 0);
      kneeG.add(ankle);

      const boot = new THREE.Mesh(this.geoBoot, this.matBoots);
      boot.position.set(0, 0, -0.035);
      boot.castShadow = true;
      ankle.add(boot);

      return { pivot, knee: kneeG, ankle };
    };

    const legL = buildLeg(-1);
    const legR = buildLeg(1);
    const leftLegPivot = legL.pivot;
    const rightLegPivot = legR.pivot;
    const leftKnee = legL.knee;
    const rightKnee = legR.knee;
    const leftAnkle = legL.ankle;
    const rightAnkle = legR.ankle;
    root.add(leftLegPivot, rightLegPivot);

    // --- Upper Body (torso, plate carrier, pack, head, arms) ---
    const upperBody = new THREE.Group();
    upperBody.position.set(0, 0.92, 0);
    root.add(upperBody);

    const torso = new THREE.Mesh(this.geoTorso, this.matUniform);
    torso.position.set(0, 0.26, 0);
    tagHitbox(torso, 'torso');
    upperBody.add(torso);

    const plateCarrier = new THREE.Mesh(this.geoPlateCarrier, this.matArmor);
    plateCarrier.position.set(0, 0.28, 0);
    tagHitbox(plateCarrier, 'torso');
    upperBody.add(plateCarrier);

    // Front triple magazine pouches
    for (let i = -1; i <= 1; i++) {
      const pouch = new THREE.Mesh(this.geoPouch, this.matPouch);
      pouch.position.set(i * 0.105, 0.19, -0.155);
      upperBody.add(pouch);
    }

    // Rear tactical pack + radio antenna
    const pack = new THREE.Mesh(this.geoPack, this.matPouch);
    pack.position.set(0, 0.28, 0.18);
    pack.castShadow = true;
    upperBody.add(pack);

    const antenna = new THREE.Mesh(this.geoAntenna, this.matDarkMetal);
    antenna.position.set(-0.11, 0.56, 0.17);
    upperBody.add(antenna);

    // --- Head & Ops-Core Helmet ---
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.62, 0);
    upperBody.add(headGroup);

    const head = new THREE.Mesh(this.geoHead, this.matSkinMask);
    head.position.set(0, 0.04, 0);
    tagHitbox(head, 'head');
    headGroup.add(head);

    const helmet = new THREE.Mesh(this.geoHelmet, this.matHelmet);
    helmet.position.set(0, 0.055, 0.005);
    tagHitbox(helmet, 'head');
    headGroup.add(helmet);

    const visor = new THREE.Mesh(this.geoVisor, this.matVisor);
    visor.position.set(0, 0.045, -0.102);
    headGroup.add(visor);

    // NVG shroud + dual tubes
    const nvgMount = new THREE.Mesh(this.geoNvgMount, this.matDarkMetal);
    nvgMount.position.set(0, 0.115, -0.128);
    headGroup.add(nvgMount);

    for (const side of [-1, 1]) {
      const tube = new THREE.Mesh(this.geoNvgTube, this.matDarkMetal);
      tube.rotation.x = Math.PI * 0.5;
      tube.position.set(side * 0.032, 0.105, -0.165);
      headGroup.add(tube);

      const earcup = new THREE.Mesh(this.geoEarcup, this.matArmor);
      earcup.position.set(side * 0.132, 0.038, 0.008);
      headGroup.add(earcup);
    }

    // --- Arms & Weapon Rig ---
    const armsGroup = new THREE.Group();
    armsGroup.position.set(0, 0.36, 0);
    upperBody.add(armsGroup);

    // Two segments per arm (upper arm + forearm); placed every frame by 2-bone IK
    const armSegs: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Mesh(this.geoArm, this.matUniform);
      tagHitbox(seg, 'limb');
      armsGroup.add(seg);
      armSegs.push(seg);
    }

    // Carbine mesh group
    const carbineGroup = new THREE.Group();
    carbineGroup.position.set(0.11, -0.01, -0.30);

    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.085, 0.30), this.matDarkMetal);
    const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.062, 0.28), this.matArmor);
    handguard.position.set(0, 0.005, -0.27);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.24, 8), this.matDarkMetal);
    barrel.rotation.x = Math.PI * 0.5;
    barrel.position.set(0, 0.008, -0.49);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.095, 0.22), this.matArmor);
    stock.position.set(0, -0.01, 0.22);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.16, 0.062), this.matDarkMetal);
    mag.position.set(0, -0.10, -0.06);
    mag.rotation.x = 0.16;
    const optic = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.052, 0.11), this.matDarkMetal);
    optic.position.set(0, 0.068, -0.02);

    carbineGroup.add(receiver, handguard, barrel, stock, mag, optic);
    armsGroup.add(carbineGroup);

    // Pistol mesh group
    const pistolGroup = new THREE.Group();
    pistolGroup.position.set(0.09, 0.01, -0.36);

    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.042, 0.21), this.matDarkMetal);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.05), this.matArmor);
    grip.position.set(0, -0.062, 0.058);
    grip.rotation.x = -0.22;
    pistolGroup.add(slide, grip);
    pistolGroup.visible = false;
    armsGroup.add(pistolGroup);

    // Muzzle flash + light (positioned near muzzle)
    const muzzleFlashGroup = new THREE.Group();
    muzzleFlashGroup.position.set(0.11, 0.0, -0.92);
    const f1 = new THREE.Mesh(this.geoFlashPlane, this.matMuzzleFlash);
    const f2 = new THREE.Mesh(this.geoFlashPlane, this.matMuzzleFlash);
    f2.rotation.y = Math.PI * 0.5;
    const f3 = new THREE.Mesh(this.geoFlashPlane, this.matMuzzleFlash);
    f3.rotation.x = Math.PI * 0.5;
    muzzleFlashGroup.add(f1, f2, f3);
    muzzleFlashGroup.visible = false;
    armsGroup.add(muzzleFlashGroup);

    const muzzleLight = new THREE.PointLight(0xffb44c, 0, 7.5, 2);
    muzzleLight.position.set(0.11, 0.02, -0.92);
    armsGroup.add(muzzleLight);

    // Tactical flashlight volumetric cone + lens
    const flashlightCone = new THREE.Mesh(this.geoFlashlightCone, this.matFlashlightCone);
    flashlightCone.position.set(0.145, -0.01, -0.62);
    flashlightCone.visible = false;
    armsGroup.add(flashlightCone);

    const flashlightLens = new THREE.Mesh(this.geoFlashlightLens, this.matFlashlightLens);
    flashlightLens.position.set(0.145, -0.01, -0.62);
    flashlightLens.visible = false;
    armsGroup.add(flashlightLens);

    // Tactical laser beam
    const laserBeam = new THREE.Mesh(this.geoLaser, this.matLaser);
    laserBeam.position.set(0.08, 0.02, -0.58);
    laserBeam.visible = false;
    armsGroup.add(laserBeam);

    // Floating callsign / HP sprite
    const nameCanvas = document.createElement('canvas');
    nameCanvas.width = 256;
    nameCanvas.height = 72;
    const nameTexture = new THREE.CanvasTexture(nameCanvas);
    nameTexture.minFilter = THREE.LinearFilter;
    const spriteMat = new THREE.SpriteMaterial({
      map: nameTexture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    const nameSprite = new THREE.Sprite(spriteMat);
    nameSprite.position.set(0, 1.98, 0);
    nameSprite.scale.set(0.95, 0.27, 1);
    nameSprite.renderOrder = 10;
    root.add(nameSprite);

    const avatar: RemoteOperatorAvatar = {
      id: state.id,
      root,
      upperBody,
      headGroup,
      armsGroup,
      leftLegPivot,
      rightLegPivot,
      carbineGroup,
      pistolGroup,
      muzzleFlashGroup,
      muzzleLight,
      flashlightCone,
      flashlightLens,
      laserBeam,
      nameSprite,
      nameCanvas,
      nameTexture,
      hitboxes,
      currentPos: new THREE.Vector3(state.x, state.y, state.z),
      targetPos: new THREE.Vector3(state.x, state.y, state.z),
      currentYaw: state.yaw,
      targetYaw: state.yaw,
      currentPitch: state.pitch,
      targetPitch: state.pitch,
      currentCrouch: state.crouch,
      targetCrouch: state.crouch,
      currentLean: state.lean,
      targetLean: state.lean,
      stridePhase: Math.random(),
      deathTilt: state.alive ? 0 : Math.PI * 0.47,
      leftKnee,
      rightKnee,
      leftAnkle,
      rightAnkle,
      armSegs,
      velX: 0,
      velZ: 0,
      moveW: 0,
      aimBlend: 0,
      recoil: 0,
      flinchT: 0,
      flinchX: 0,
      flinchZ: 0,
      deathT: state.alive ? 0 : 5,
      deathSign: Math.random() < 0.7 ? 1 : -1,
      prevHp: Math.max(0, Math.round(state.hp)),
      wasAlive: state.alive,
      time: Math.random() * 10,
      muzzleFlashTimer: 0,
      alive: state.alive,
      hp: Math.max(0, Math.round(state.hp)),
      callsign: state.callsign || 'OP',
      weapon: state.weapon,
      aiming: state.aiming || state.focusAds,
      flashlight: state.flashlight && state.alive,
      laser: state.laser && state.alive,
      lastBadgeKey: '',
    };

    root.position.copy(avatar.currentPos);
    root.rotation.y = avatar.currentYaw;
    this.refreshNameBadge(avatar);

    return avatar;
  }

  private refreshNameBadge(avatar: RemoteOperatorAvatar): void {
    const key = `${avatar.callsign}|${avatar.hp}|${avatar.alive ? 1 : 0}`;
    if (avatar.lastBadgeKey === key) return;
    avatar.lastBadgeKey = key;

    const ctx = avatar.nameCanvas.getContext('2d');
    if (!ctx) return;

    const w = avatar.nameCanvas.width;
    const h = avatar.nameCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Tactical dark translucent pill
    ctx.fillStyle = 'rgba(10, 14, 16, 0.72)';
    ctx.strokeStyle = avatar.alive ? 'rgba(92, 224, 140, 0.65)' : 'rgba(235, 76, 76, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(8, 6, w - 16, h - 12, 8);
    ctx.fill();
    ctx.stroke();

    // Callsign
    ctx.font = 'bold 22px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = avatar.alive ? '#e8f5ee' : '#ff8a8a';
    const label = avatar.alive ? avatar.callsign.slice(0, 14) : `${avatar.callsign.slice(0, 10)} [KIA]`;
    ctx.fillText(label, w * 0.5, 27);

    // HP bar background
    const barX = 24;
    const barY = 47;
    const barW = w - 48;
    const barH = 10;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(barX, barY, barW, barH);

    // HP bar fill
    const ratio = avatar.alive ? THREE.MathUtils.clamp(avatar.hp / 100, 0, 1) : 0;
    ctx.fillStyle = ratio > 0.55 ? '#48e684' : ratio > 0.25 ? '#f5b942' : '#f04b4b';
    ctx.fillRect(barX, barY, Math.round(barW * ratio), barH);

    avatar.nameTexture.needsUpdate = true;
  }

  private disposeAvatar(avatar: RemoteOperatorAvatar): void {
    this.group.remove(avatar.root);

    // Dispose per-avatar weapon geometries (small local boxes/cylinders)
    const disposeLocalGeos = (grp: THREE.Group) => {
      grp.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    };
    disposeLocalGeos(avatar.carbineGroup);
    disposeLocalGeos(avatar.pistolGroup);

    avatar.nameTexture.dispose();
    (avatar.nameSprite.material as THREE.SpriteMaterial).dispose();
  }
}
