import * as THREE from 'three';
import type { NetPlayerState } from '../types/multiplayer';
import {
  DEFAULT_CHARACTER_CUSTOMIZATION,
  type CharacterCustomization,
  type OutfitPaletteId,
  type OutfitStyleId,
  type TattooStyleId,
} from '../types/rp';
import {
  applyClothingFabricShader,
  applySkinSubsurfaceShader,
} from '../world/CharacterShaders';

export type PrisonInmateStyle = 'orange_white_tee' | 'orange_tank' | 'orange_shirtless';

interface RemoteAvatarMaterials {
  uniform: THREE.MeshPhysicalMaterial;
  pants: THREE.MeshPhysicalMaterial;
  armor: THREE.MeshPhysicalMaterial;
  pouch: THREE.MeshPhysicalMaterial;
  helmet: THREE.MeshStandardMaterial;
  glove: THREE.MeshPhysicalMaterial;
  skinInk: THREE.MeshPhysicalMaterial;
}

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
  tacticalGearMeshes: THREE.Object3D[];
  shoulderCaps: THREE.Mesh[];
  bareTorsoGroup: THREE.Group;
  prisonStyle: PrisonInmateStyle | null;
  avatarMats: RemoteAvatarMaterials;
  customization: CharacterCustomization;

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
  torsoMesh: THREE.Mesh;
  plateCarrierMesh: THREE.Mesh;
  eyelidL: THREE.Mesh;
  eyelidR: THREE.Mesh;
  browL: THREE.Mesh;
  browR: THREE.Mesh;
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
  // Biological micro-behavior & trauma state
  blinkTimer: number;
  blinkPhase: number;
  breathPhase: number;
  scanTargetYaw: number;
  scanTargetPitch: number;
  scanHoldT: number;
  scanYaw: number;
  scanPitch: number;
  weightShiftTarget: number;
  weightShiftCur: number;
  weightShiftHoldT: number;
  limpSide: number;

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

/** Two-bone arm IK in armsGroup space; elbow hint drops naturally at ~35° instead of sticking out rigidly. */
function solveArmSegs(
  upper: THREE.Mesh,
  lower: THREE.Mesh,
  sx: number,
  sy: number,
  sz: number,
  hx: number,
  hy: number,
  hz: number,
  side: number,
  aim = 0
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
  // Natural ~35° dropped elbow hint (tucks slightly closer to ribs when aiming)
  _vHint.set(side * (0.64 - 0.14 * aim), -1.0, 0.34);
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

function randRange(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

/** Tileable 3x3 Scharr heightfield -> OpenGL tangent-space normalMap */
function heightToNormalRemote(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  repeatX: number,
  repeatY: number
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const src = heightCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const outCtx = out.getContext('2d')!;
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;
  const wMask = w - 1;
  const hMask = h - 1;
  const scale = strength / (32 * 255);

  for (let y = 0; y < h; y++) {
    const ym = ((y - 1) & hMask) * w;
    const y0 = y * w;
    const yp = ((y + 1) & hMask) * w;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1) & wMask;
      const xp = (x + 1) & wMask;
      const tl = src[(ym + xm) << 2];
      const tc = src[(ym + x) << 2];
      const tr = src[(ym + xp) << 2];
      const ml = src[(y0 + xm) << 2];
      const mr = src[(y0 + xp) << 2];
      const bl = src[(yp + xm) << 2];
      const bc = src[(yp + x) << 2];
      const br = src[(yp + xp) << 2];

      const gx = (3 * (tr - tl) + 10 * (mr - ml) + 3 * (br - bl)) * scale;
      const gy = (3 * (bl - tl) + 10 * (bc - tc) + 3 * (br - tr)) * scale;
      const nx = -gx;
      const ny = gy;
      const nz = 1.0;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const idx = (y0 + x) << 2;
      dst[idx] = Math.max(0, Math.min(255, ((nx * inv * 0.5 + 0.5) * 255 + 0.5) | 0));
      dst[idx + 1] = Math.max(0, Math.min(255, ((ny * inv * 0.5 + 0.5) * 255 + 0.5) | 0));
      dst[idx + 2] = Math.max(0, Math.min(255, ((nz * inv * 0.5 + 0.5) * 255 + 0.5) | 0));
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(out);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBioSkinTextures(): {
  map: THREE.CanvasTexture | null;
  tattooMaps: Record<TattooStyleId, THREE.CanvasTexture | null>;
  normal: THREE.CanvasTexture | null;
  rough: THREE.CanvasTexture | null;
  puff: THREE.CanvasTexture | null;
} {
  if (typeof document === 'undefined') {
    return {
      map: null,
      tattooMaps: {
        none: null,
        wrist_ink: null,
        tribal_sleeve: null,
        syndicate_full: null,
      },
      normal: null,
      rough: null,
      puff: null,
    };
  }
  let s = 0x9b31a7;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const S = 512;
  const colC = document.createElement('canvas');
  colC.width = S;
  colC.height = S;
  const cc = colC.getContext('2d')!;
  cc.fillStyle = '#d4a688';
  cc.fillRect(0, 0, S, S);

  // Anatomical facial/dermal tonal bands (brow warmth, under-eye vascular tone, cheekbone flush, jawline shadow)
  const browWarm = cc.createLinearGradient(0, 0, 0, S * 0.34);
  browWarm.addColorStop(0, 'rgba(196, 134, 108, 0.14)');
  browWarm.addColorStop(1, 'rgba(212, 166, 136, 0)');
  cc.fillStyle = browWarm;
  cc.fillRect(0, 0, S, S * 0.34);

  const underEye = cc.createLinearGradient(0, S * 0.36, 0, S * 0.52);
  underEye.addColorStop(0, 'rgba(148, 122, 128, 0)');
  underEye.addColorStop(0.5, 'rgba(142, 114, 122, 0.11)');
  underEye.addColorStop(1, 'rgba(148, 122, 128, 0)');
  cc.fillStyle = underEye;
  cc.fillRect(0, S * 0.36, S, S * 0.16);

  for (const [cx, cy, rx, ry] of [
    [S * 0.28, S * 0.52, S * 0.18, S * 0.11],
    [S * 0.72, S * 0.52, S * 0.18, S * 0.11],
    [S * 0.50, S * 0.48, S * 0.11, S * 0.16],
  ]) {
    const cg = cc.createRadialGradient(cx, cy, 4, cx, cy, Math.max(rx, ry));
    cg.addColorStop(0, 'rgba(212, 120, 102, 0.16)');
    cg.addColorStop(1, 'rgba(212, 120, 102, 0)');
    cc.fillStyle = cg;
    cc.beginPath();
    cc.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    cc.fill();
  }

  const jawGrad = cc.createLinearGradient(0, S * 0.68, 0, S);
  jawGrad.addColorStop(0, 'rgba(92, 74, 66, 0)');
  jawGrad.addColorStop(1, 'rgba(84, 68, 60, 0.15)');
  cc.fillStyle = jawGrad;
  cc.fillRect(0, S * 0.68, S, S * 0.32);

  for (let i = 0; i < 64; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 28 + rnd() * 72;
    const g = cc.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(205, 128, 108, 0.14)' : 'rgba(176, 138, 114, 0.12)');
    g.addColorStop(1, 'rgba(212, 166, 136, 0)');
    cc.fillStyle = g;
    cc.beginPath();
    cc.arc(x, y, r, 0, Math.PI * 2);
    cc.fill();
  }
  for (let i = 0; i < 11000; i++) {
    const x = (rnd() * S) | 0;
    const y = (rnd() * S) | 0;
    if (y > S * 0.72 && rnd() < 0.28) {
      cc.fillStyle = 'rgba(66, 52, 46, 0.14)';
      cc.fillRect(x, y, 1.5, 2);
    } else {
      cc.fillStyle = rnd() > 0.45 ? 'rgba(142, 90, 72, 0.08)' : 'rgba(252, 228, 210, 0.07)';
      cc.fillRect(x, y, 2, 2);
    }
  }
  const map = new THREE.CanvasTexture(colC);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 8;
  map.colorSpace = THREE.SRGBColorSpace;

  const makeRemoteTattoo = (style: Exclude<TattooStyleId, 'none'>): THREE.CanvasTexture => {
    const tc = document.createElement('canvas');
    tc.width = S;
    tc.height = S;
    const tctx = tc.getContext('2d')!;
    tctx.drawImage(colC, 0, 0);
    const k = S / 128;
    const inkMain = 'rgba(18, 24, 30, 0.85)';
    const inkSoft = 'rgba(24, 34, 42, 0.44)';

    if (style === 'wrist_ink') {
      for (const by of [S * 0.32, S * 0.68]) {
        tctx.fillStyle = inkSoft;
        tctx.fillRect(0, by - 5 * k, S, 10 * k);
        tctx.fillStyle = inkMain;
        tctx.fillRect(0, by - 2.5 * k, S, 3 * k);
        tctx.fillRect(0, by + 2 * k, S, 1.8 * k);
      }
    } else if (style === 'tribal_sleeve') {
      tctx.fillStyle = inkSoft;
      tctx.fillRect(0, S * 0.16, S, S * 0.68);
      tctx.fillStyle = inkMain;
      for (let row = 0; row < 3; row++) {
        const yb = S * (0.22 + row * 0.28);
        for (let x = 0; x < S; x += 24 * k) {
          tctx.beginPath();
          tctx.moveTo(x, yb);
          tctx.quadraticCurveTo(x + 9 * k, yb - 10 * k, x + 20 * k, yb - 4 * k);
          tctx.quadraticCurveTo(x + 12 * k, yb + 4 * k, x + 24 * k, yb + 9 * k);
          tctx.closePath();
          tctx.fill();
        }
      }
    } else {
      tctx.fillStyle = 'rgba(18, 24, 30, 0.58)';
      tctx.fillRect(0, 0, S, S);
      tctx.strokeStyle = inkMain;
      tctx.lineWidth = 3.5 * k;
      for (let i = -1; i < 6; i++) {
        const y = (i / 5) * S;
        tctx.beginPath();
        tctx.moveTo(0, y);
        tctx.bezierCurveTo(S * 0.35, y - 14 * k, S * 0.65, y + 14 * k, S, y);
        tctx.stroke();
      }
      tctx.fillStyle = 'rgba(136, 28, 32, 0.68)';
      tctx.beginPath();
      tctx.arc(S * 0.5, S * 0.5, 10 * k, 0, Math.PI * 2);
      tctx.fill();
    }

    const tTex = new THREE.CanvasTexture(tc);
    tTex.wrapS = THREE.RepeatWrapping;
    tTex.wrapT = THREE.RepeatWrapping;
    tTex.anisotropy = 8;
    tTex.colorSpace = THREE.SRGBColorSpace;
    return tTex;
  };

  const tattooMaps: Record<TattooStyleId, THREE.CanvasTexture | null> = {
    none: map,
    wrist_ink: makeRemoteTattoo('wrist_ink'),
    tribal_sleeve: makeRemoteTattoo('tribal_sleeve'),
    syndicate_full: makeRemoteTattoo('syndicate_full'),
  };

  // 512x512 dermal pore heightfield -> Scharr normalMap
  const hC = document.createElement('canvas');
  hC.width = S;
  hC.height = S;
  const hc = hC.getContext('2d')!;
  hc.fillStyle = '#808080';
  hc.fillRect(0, 0, S, S);
  for (let i = 0; i < 16000; i++) {
    const x = (rnd() * S) | 0;
    const y = (rnd() * S) | 0;
    const v = rnd() > 0.35 ? 114 + ((rnd() * 32) | 0) : 78 + ((rnd() * 26) | 0);
    hc.fillStyle = `rgb(${v},${v},${v})`;
    hc.fillRect(x, y, 2, 2);
  }
  for (let i = 0; i < 30; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    hc.strokeStyle = 'rgba(88,88,88,0.22)';
    hc.lineWidth = 1.4;
    hc.beginPath();
    hc.moveTo(x, y);
    hc.quadraticCurveTo(x + (rnd() - 0.5) * 64, y + 12, x + (rnd() - 0.5) * 112, y + (rnd() - 0.5) * 28);
    hc.stroke();
  }
  const normal = heightToNormalRemote(hC, 0.95, 1.8, 1.8);

  const rC = document.createElement('canvas');
  rC.width = S;
  rC.height = S;
  const rc = rC.getContext('2d')!;
  rc.fillStyle = '#a8a8a8';
  rc.fillRect(0, 0, S, S);
  for (const [cx, cy, rad] of [
    [S * 0.5, S * 0.24, S * 0.24],
    [S * 0.5, S * 0.48, S * 0.14],
    [S * 0.28, S * 0.52, S * 0.15],
    [S * 0.72, S * 0.52, S * 0.15],
  ]) {
    const tg = rc.createRadialGradient(cx, cy, 4, cx, cy, rad);
    tg.addColorStop(0, 'rgba(116,116,116,0.34)');
    tg.addColorStop(1, 'rgba(168,168,168,0)');
    rc.fillStyle = tg;
    rc.beginPath();
    rc.arc(cx, cy, rad, 0, Math.PI * 2);
    rc.fill();
  }
  for (let i = 0; i < 32; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 24 + rnd() * 58;
    const g = rc.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(130,130,130,0.30)' : 'rgba(186,186,186,0.26)');
    g.addColorStop(1, 'rgba(168,168,168,0)');
    rc.fillStyle = g;
    rc.beginPath();
    rc.arc(x, y, r, 0, Math.PI * 2);
    rc.fill();
  }
  const rough = new THREE.CanvasTexture(rC);
  rough.wrapS = THREE.RepeatWrapping;
  rough.wrapT = THREE.RepeatWrapping;
  rough.anisotropy = 8;

  const pC = document.createElement('canvas');
  pC.width = 64;
  pC.height = 64;
  const pc = pC.getContext('2d')!;
  const pg = pc.createRadialGradient(32, 32, 3, 32, 32, 30);
  pg.addColorStop(0, 'rgba(255,255,255,0.88)');
  pg.addColorStop(0.45, 'rgba(255,255,255,0.42)');
  pg.addColorStop(1, 'rgba(255,255,255,0)');
  pc.fillStyle = pg;
  pc.fillRect(0, 0, 64, 64);
  const puff = new THREE.CanvasTexture(pC);

  return { map, tattooMaps, normal, rough, puff };
}

function createTacticalClothTextures(): {
  clothMap: THREE.CanvasTexture | null;
  clothNormal: THREE.CanvasTexture | null;
  clothRough: THREE.CanvasTexture | null;
  corduraNormal: THREE.CanvasTexture | null;
  corduraRough: THREE.CanvasTexture | null;
} {
  if (typeof document === 'undefined') {
    return {
      clothMap: null,
      clothNormal: null,
      clothRough: null,
      corduraNormal: null,
      corduraRough: null,
    };
  }
  let s = 0x51a7c3;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const S = 512;
  // Ripstop olive-slate combat cloth 512x512 diffuse, height->normal & roughness maps
  const cC = document.createElement('canvas');
  cC.width = S;
  cC.height = S;
  const cc = cC.getContext('2d')!;
  cc.fillStyle = '#363c38';
  cc.fillRect(0, 0, S, S);
  const tones = ['#2e3430', '#3d443f', '#31373a', '#394037'];
  for (let i = 0; i < 56; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rx = 24 + rnd() * 64;
    const ry = 16 + rnd() * 44;
    cc.fillStyle = tones[i % tones.length];
    cc.globalAlpha = 0.2 + rnd() * 0.16;
    for (let ox = -S; ox <= S; ox += S) {
      for (let oy = -S; oy <= S; oy += S) {
        if (x + ox + rx < 0 || x + ox - rx > S || y + oy + ry < 0 || y + oy - ry > S) continue;
        cc.beginPath();
        cc.ellipse(x + ox, y + oy, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
        cc.fill();
      }
    }
  }
  cc.globalAlpha = 1;

  const hC = document.createElement('canvas');
  hC.width = S;
  hC.height = S;
  const hc = hC.getContext('2d')!;
  hc.fillStyle = '#808080';
  hc.fillRect(0, 0, S, S);

  const rC = document.createElement('canvas');
  rC.width = S;
  rC.height = S;
  const rc = rC.getContext('2d')!;
  rc.fillStyle = '#e4e4e4';
  rc.fillRect(0, 0, S, S);

  // Ripstop reinforcement grid + twill weave
  const step = 12;
  for (let p = 0; p < S; p += step) {
    cc.fillStyle = 'rgba(0,0,0,0.085)';
    cc.fillRect(p, 0, 1, S);
    cc.fillRect(0, p, S, 1);
    cc.fillStyle = 'rgba(255,255,255,0.055)';
    cc.fillRect(p + 1, 0, 1, S);
    cc.fillRect(0, p + 1, S, 1);

    hc.fillStyle = 'rgba(255,255,255,0.34)';
    hc.fillRect(p, 0, 2, S);
    hc.fillRect(0, p, S, 2);
    hc.fillStyle = 'rgba(0,0,0,0.22)';
    hc.fillRect(p + step - 1, 0, 1, S);
    hc.fillRect(0, p + step - 1, S, 1);

    rc.fillStyle = 'rgba(195,195,195,0.35)';
    rc.fillRect(p, 0, 2, S);
    rc.fillRect(0, p, S, 2);
  }
  hc.fillStyle = 'rgba(255,255,255,0.12)';
  for (let y = 0; y < S; y += 3) hc.fillRect(0, y, S, 1);
  hc.fillStyle = 'rgba(0,0,0,0.09)';
  for (let x = 0; x < S; x += 3) hc.fillRect(x, 0, 1, S);

  for (let i = 0; i < 4800; i++) {
    cc.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.055)';
    cc.fillRect((rnd() * S) | 0, (rnd() * S) | 0, 2, 1);
  }

  // Double-needle stitched panel seams & pocket stitching
  const drawSeam = (x0: number, y0: number, x1: number, y1: number, horiz: boolean) => {
    cc.strokeStyle = 'rgba(0,0,0,0.20)';
    cc.lineWidth = 2.0;
    cc.beginPath();
    cc.moveTo(x0, y0);
    cc.lineTo(x1, y1);
    cc.stroke();

    hc.strokeStyle = 'rgba(42,42,42,0.52)';
    hc.lineWidth = 2.4;
    hc.beginPath();
    hc.moveTo(x0, y0);
    hc.lineTo(x1, y1);
    hc.stroke();

    const ox = horiz ? 0 : 4;
    const oy = horiz ? 4 : 0;
    cc.save();
    hc.save();
    rc.save();
    cc.setLineDash([4, 4]);
    hc.setLineDash([4, 4]);
    rc.setLineDash([4, 4]);
    cc.strokeStyle = 'rgba(240,242,236,0.16)';
    hc.strokeStyle = 'rgba(240,240,240,0.44)';
    rc.strokeStyle = 'rgba(185,185,185,0.40)';
    cc.lineWidth = 1.0;
    hc.lineWidth = 1.2;
    rc.lineWidth = 1.2;
    for (const sgn of [-1, 1]) {
      for (const ctx of [cc, hc, rc]) {
        ctx.beginPath();
        ctx.moveTo(x0 + ox * sgn, y0 + oy * sgn);
        ctx.lineTo(x1 + ox * sgn, y1 + oy * sgn);
        ctx.stroke();
      }
    }
    cc.restore();
    hc.restore();
    rc.restore();
  };

  drawSeam(0, S * 0.25, S, S * 0.25, true);
  drawSeam(0, S * 0.75, S, S * 0.75, true);
  drawSeam(S * 0.5, 0, S * 0.5, S, false);

  // Reinforced knee/elbow/pocket weave patches
  for (const [px, py, pw, ph] of [
    [S * 0.08, S * 0.34, S * 0.34, S * 0.30],
    [S * 0.58, S * 0.34, S * 0.34, S * 0.30],
  ]) {
    cc.fillStyle = 'rgba(0,0,0,0.06)';
    cc.fillRect(px, py, pw, ph);
    rc.fillStyle = 'rgba(202,202,202,0.28)';
    rc.fillRect(px, py, pw, ph);
    hc.fillStyle = 'rgba(176,176,176,0.22)';
    for (let y = py; y < py + ph; y += 6) hc.fillRect(px, y, pw, 2);
    drawSeam(px, py, px + pw, py, true);
    drawSeam(px, py + ph, px + pw, py + ph, true);
  }

  // Subtle lower cuff/hem grime gradient
  const hemG = cc.createLinearGradient(0, S * 0.84, 0, S);
  hemG.addColorStop(0, 'rgba(32,28,24,0)');
  hemG.addColorStop(1, 'rgba(32,28,24,0.16)');
  cc.fillStyle = hemG;
  cc.fillRect(0, S * 0.84, S, S * 0.16);

  const clothMap = new THREE.CanvasTexture(cC);
  clothMap.wrapS = THREE.RepeatWrapping;
  clothMap.wrapT = THREE.RepeatWrapping;
  clothMap.repeat.set(2.4, 2.4);
  clothMap.anisotropy = 8;
  clothMap.colorSpace = THREE.SRGBColorSpace;

  const clothNormal = heightToNormalRemote(hC, 2.1, 2.4, 2.4);

  const clothRough = new THREE.CanvasTexture(rC);
  clothRough.wrapS = THREE.RepeatWrapping;
  clothRough.wrapT = THREE.RepeatWrapping;
  clothRough.repeat.set(2.4, 2.4);
  clothRough.anisotropy = 8;

  // 1000D Cordura basketweave height->normal & roughness maps (256x256)
  const CS = 256;
  const kC = document.createElement('canvas');
  kC.width = CS;
  kC.height = CS;
  const kc = kC.getContext('2d')!;
  kc.fillStyle = '#d4d4d4';
  kc.fillRect(0, 0, CS, CS);

  const khC = document.createElement('canvas');
  khC.width = CS;
  khC.height = CS;
  const khc = khC.getContext('2d')!;
  khc.fillStyle = '#787878';
  khc.fillRect(0, 0, CS, CS);

  for (let y = 0; y < CS; y += 4) {
    for (let x = 0; x < CS; x += 4) {
      const alt = ((x + y) >> 2) & 1;
      kc.fillStyle = alt ? '#e8e8e8' : '#b8b8b8';
      kc.fillRect(x, y, 2, 2);
      kc.fillStyle = alt ? '#bcbcbc' : '#e0e0e0';
      kc.fillRect(x + 2, y + 2, 2, 2);

      khc.fillStyle = alt ? 'rgba(232,232,232,0.34)' : 'rgba(38,38,38,0.28)';
      khc.fillRect(x, y, 3, 2);
    }
  }
  const corduraNormal = heightToNormalRemote(khC, 2.4, 3.0, 3.0);
  const corduraRough = new THREE.CanvasTexture(kC);
  corduraRough.wrapS = THREE.RepeatWrapping;
  corduraRough.wrapT = THREE.RepeatWrapping;
  corduraRough.repeat.set(3.0, 3.0);
  corduraRough.anisotropy = 8;

  return { clothMap, clothNormal, clothRough, corduraNormal, corduraRough };
}

interface OrganicLatheOpts {
  profile: ReadonlyArray<readonly [number, number]>; // [t in 0..1 (bottom to top), radius]
  height: number;
  radialSegments?: number;
  scaleX?: number;
  scaleZ?: number;
  foldAmp?: number;
  foldFreqY?: number;
  foldFreqA?: number;
  foldTwist?: number;
  foldPhase?: number;
  closeCaps?: boolean;
  zOffsetFn?: (t: number) => number;
}

/** Sculpted organic fabric LatheGeometry with subtle 3D cloth fold ridges and elliptical taper. */
function createOrganicClothLathe(opts: OrganicLatheOpts): THREE.LatheGeometry {
  const {
    profile,
    height,
    radialSegments = 18,
    scaleX = 1,
    scaleZ = 1,
    foldAmp = 0.003,
    foldFreqY = 5,
    foldFreqA = 4,
    foldTwist = 1.5,
    foldPhase = 0,
    closeCaps = true,
    zOffsetFn,
  } = opts;

  const pts: THREE.Vector2[] = [];
  if (closeCaps && profile.length > 0 && profile[0][1] > 0.003) {
    pts.push(new THREE.Vector2(0.001, (profile[0][0] - 0.5) * height));
  }
  for (const [t, r] of profile) {
    pts.push(new THREE.Vector2(Math.max(0.001, r), (t - 0.5) * height));
  }
  if (closeCaps && profile.length > 0 && profile[profile.length - 1][1] > 0.003) {
    pts.push(new THREE.Vector2(0.001, (profile[profile.length - 1][0] - 0.5) * height));
  }

  const geo = new THREE.LatheGeometry(pts, radialSegments);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const t = sat(y / height + 0.5);
    let nx = x * scaleX;
    let nz = z * scaleZ;
    if (r > 0.002 && foldAmp > 0) {
      const theta = Math.atan2(z, x);
      const env = Math.sin(Math.PI * t);
      const fold =
        foldAmp *
        env *
        (0.6 * Math.sin(t * foldFreqY * Math.PI + theta * foldTwist + foldPhase) +
          0.4 * Math.cos(theta * foldFreqA - t * foldFreqY * 0.65 * Math.PI + foldPhase * 1.4));
      const mult = (r + fold) / r;
      nx *= mult;
      nz *= mult;
    }
    if (zOffsetFn) nz += zOffsetFn(t);
    pos.setXYZ(i, nx, y, nz);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Rounded beveled box helper for pouches, packs, and contoured tactical gear. */
function createBeveledBoxGeo(w: number, h: number, d: number, bevel: number): THREE.ExtrudeGeometry {
  const rr = Math.max(0.002, Math.min(bevel, w * 0.42, h * 0.42, d * 0.42));
  const hw = w * 0.5 - rr;
  const hh = h * 0.5 - rr;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hh);
  shape.lineTo(hw, -hh);
  shape.lineTo(hw, hh);
  shape.lineTo(-hw, hh);
  shape.closePath();
  const depth = Math.max(0.002, d - 2 * rr);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: rr,
    bevelSize: rr,
    bevelSegments: 2,
    curveSegments: 2,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/** Contoured ergonomic SAPI-cut plate carrier body wrapping the chest & back. */
function createContouredPlateCarrierGeo(): THREE.LatheGeometry {
  const height = 0.41;
  const profile: ReadonlyArray<readonly [number, number]> = [
    [0.0, 0.165],
    [0.06, 0.188],
    [0.24, 0.194],
    [0.52, 0.202],
    [0.76, 0.198],
    [0.9, 0.172], // SAPI shooter's-cut upper taper
    [1.0, 0.132],
  ];
  const geo = createOrganicClothLathe({
    profile,
    height,
    radialSegments: 20,
    scaleX: 1.0,
    scaleZ: 0.72,
    foldAmp: 0.0018,
    foldFreqY: 4,
    foldFreqA: 4,
    foldTwist: 0.5,
  });
  // Subtle superellipse flattening on front/back armor plate faces + SAPI shoulder cut
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const t = sat(y / height + 0.5);
    const r = Math.hypot(x, z);
    if (r > 0.01) {
      const ca = x / r;
      const sa = z / r;
      // Gently square off front/back plate faces while keeping beveled ergonomic corners
      const sq = 0.12 * Math.sin(Math.PI * t);
      x *= 1 + sq * (Math.abs(ca) - 0.5) * 0.4;
      z *= 1 + sq * (Math.abs(sa) - 0.45) * 0.45;
      // SAPI upper chest cut narrows lateral upper corners
      if (t > 0.72) {
        const cut = (t - 0.72) / 0.28;
        x *= 1 - cut * 0.22;
      }
      pos.setXYZ(i, x, y, z);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Curved ergonomic side cummerbund wrapping the waist under the plate carrier. */
function createCummerbundGeo(): THREE.LatheGeometry {
  return createOrganicClothLathe({
    profile: [
      [0.0, 0.192],
      [0.2, 0.204],
      [0.5, 0.206],
      [0.8, 0.203],
      [1.0, 0.19],
    ],
    height: 0.125,
    radialSegments: 20,
    scaleX: 1.03,
    scaleZ: 0.68,
    foldAmp: 0.002,
    foldFreqY: 3,
    foldFreqA: 6,
    foldTwist: 0.4,
    closeCaps: false,
  });
}

/** Padded contoured plate carrier shoulder strap arching front-to-back over the shoulder. */
function createShoulderStrapGeo(): THREE.TubeGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.12, -0.105),
    new THREE.Vector3(0, 0.225, -0.075),
    new THREE.Vector3(0, 0.258, 0.0),
    new THREE.Vector3(0, 0.225, 0.078),
    new THREE.Vector3(0, 0.12, 0.105),
  ]);
  const geo = new THREE.TubeGeometry(curve, 14, 0.022, 8, false);
  // Flatten vertically/laterally into a wide padded tactical strap
  geo.scale(1.55, 0.85, 1.0);
  geo.computeVertexNormals();
  return geo;
}

/** Human-scale (~1:7.5, ~0.155m x 0.205m x 0.185m) sculpted head with oval cranium, brow ridge, nose bridge, and tapered jaw/chin (-Z is forward). */
function createAnatomicalHeadGeo(): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(1, 20, 16);
  const pos = geo.attributes.position;
  const rx = 0.0775;
  const ry = 0.1025;
  const rz = 0.0925;
  for (let i = 0; i < pos.count; i++) {
    const nx = pos.getX(i);
    const ny = pos.getY(i);
    const nz = pos.getZ(i);
    let x = nx * rx;
    let y = ny * ry;
    let z = nz * rz;

    // Slight cranial fullness at upper parietal/occipital dome and narrower temples
    if (ny > 0.12) {
      const topT = sat((ny - 0.12) / 0.88);
      x *= 1.0 - topT * 0.05;
      if (nz > 0) z *= 1.0 + Math.sin(topT * Math.PI) * 0.05;
    }

    // Subtle brow ridge above eye line (-Z forward)
    if (nz < -0.55 && ny > 0.08 && ny < 0.34) {
      const browY = Math.sin(sat((ny - 0.08) / 0.26) * Math.PI);
      const browX = Math.cos(sat(Math.abs(nx) / 0.72) * Math.PI * 0.5);
      z -= browY * browX * 0.0052;
    }

    // Subtle nose bridge contour along -Z centerline
    if (nz < -0.68 && Math.abs(nx) < 0.26 && ny > -0.34 && ny < 0.16) {
      const noseT =
        Math.cos((nx / 0.26) * Math.PI * 0.5) *
        Math.sin(sat((0.16 - ny) / 0.5) * Math.PI);
      z -= noseT * 0.0095;
    }

    // Cheekbone fullness
    if (ny > -0.22 && ny < 0.08 && nz < -0.18 && nz > -0.78) {
      const cheekT = Math.sin(sat((ny + 0.22) / 0.3) * Math.PI);
      x *= 1.0 + cheekT * 0.03;
    }

    // Tapered jawline & chin below eye line
    if (ny < -0.06) {
      const jt = sat((-ny - 0.06) / 0.94);
      const jawCurve = jt * jt * (3 - 2 * jt);
      x *= 1.0 - jawCurve * 0.36;
      if (nz < 0.12) {
        // Subtle chin forward projection along -Z
        z -= Math.sin(jt * Math.PI * 0.78) * 0.0088;
      } else {
        // Rear sub-occipital taper
        z *= 1.0 - jawCurve * 0.24;
      }
      const ang = Math.atan2(z, x);
      const fold = 0.0014 * jt * Math.sin(ny * 10 + ang * 4);
      x += Math.cos(ang) * fold;
      z += Math.sin(ang) * fold;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Sculpted tapered neck with sternocleidomastoid silhouette flaring into the trapezius slope. */
function createAnatomicalNeckGeo(): THREE.CylinderGeometry {
  const h = 0.115;
  const geo = new THREE.CylinderGeometry(0.043, 0.064, h, 18, 8, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const t = sat(y / h + 0.5); // 0 = trapezius base, 1 = under skull
    const r = Math.hypot(x, z);
    if (r > 0.002) {
      const ang = Math.atan2(x, -z); // 0 = front (-Z), +-PI/2 = sides, PI = back (+Z)
      const baseFlare = Math.pow(1 - t, 2.1);
      const rx = 0.043 + baseFlare * 0.03 - Math.sin(t * Math.PI) * 0.0028;
      const rz = 0.046 + baseFlare * 0.016 - Math.sin(t * Math.PI) * 0.002;
      x = Math.sin(ang) * rx;
      z = -Math.cos(ang) * rz;

      // Subtle sternocleidomastoid V-ridge
      const scmAngle = 0.36 + t * 0.9;
      const scmDist = Math.abs(Math.abs(ang) - scmAngle);
      const scmRidge = Math.exp(-Math.pow(scmDist / 0.35, 2)) * Math.sin(t * Math.PI) * 0.0028;
      x += Math.sin(ang) * scmRidge;
      z -= Math.cos(ang) * scmRidge;

      // Rear trapezius flare (+Z)
      if (Math.cos(ang) < -0.15) {
        const backF = sat((-Math.cos(ang) - 0.15) / 0.85) * baseFlare;
        z += backF * 0.013;
        x *= 1.0 + backF * 0.12;
      }
      z -= t * 0.005;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Carved rounded deltoid shoulder cap tapering organically down into the lateral upper arm. */
function createSculptedDeltoidGeo(): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(0.068, 16, 12);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const ny = y / 0.068;
    // Teardrop deltoid taper below acromion dome
    if (ny < 0) {
      const dt = sat(-ny);
      x *= 1.0 - dt * 0.24;
      z *= 1.0 - dt * 0.2;
      y *= 1.18;
    } else {
      x *= 0.96;
      z *= 0.94;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Carved anatomical upper arm (y=-height/2 shoulder deltoid -> y=+height/2 elbow) with biceps/triceps taper. */
function createSculptedUpperArmGeo(): THREE.CylinderGeometry {
  const geo = new THREE.CylinderGeometry(0.044, 0.056, ARM_MESH_LEN, 18, 14, false);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    let z = pos.getZ(i);
    const u = sat(y / ARM_MESH_LEN + 0.5); // 0 = shoulder, 1 = elbow
    const r = Math.hypot(x, z);
    if (r > 0.001) {
      const ux = x / r;
      const uz = z / r;
      const deltBell = Math.exp(-Math.pow((u - 0.12) / 0.24, 2));
      const midBell = Math.sin(sat((u - 0.15) / 0.75) * Math.PI);
      let rx = 0.044 + deltBell * 0.015 + midBell * 0.0045 - u * 0.002;
      let rz = 0.046 + deltBell * 0.016 + midBell * 0.0075 - u * 0.002;

      // Anterior biceps fullness (-Z) & posterior triceps contour (+Z)
      const bicepWave = Math.exp(-Math.pow((u - 0.56) / 0.24, 2));
      const tricepWave = Math.exp(-Math.pow((u - 0.42) / 0.26, 2));
      if (uz < 0) rz += -uz * bicepWave * 0.0062;
      else rz += uz * tricepWave * 0.0056;

      // Subtle elbow crease fold near u -> 1
      const fold = Math.sin(Math.atan2(x, z) * 4.0 + u * 10.0) * 0.0016 * smooth01(0.55, 0.95, u);
      rx += fold;
      rz += fold;

      x = ux * rx;
      z = uz * rz;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Contoured high-cut Ops-Core FAST helmet dome sized proportionally for the human-scale head. */
function createFastHelmetGeo(): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(0.104, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.64);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    // Elongate front-to-back like real ballistic shell
    x *= 0.95;
    y *= 1.03;
    z *= 1.08;
    // High-cut arch above the left/right Peltor earcups
    const sideAmt = sat((Math.abs(x) - 0.056) / 0.046);
    const midZ = sat(1 - Math.abs(z - 0.004) / 0.068);
    if (y < 0.02) {
      const lowerAmt = sat((0.02 - y) / 0.068);
      y += sideAmt * midZ * lowerAmt * 0.029;
    }
    // Rear occipital shell drop (+Z)
    if (z > 0.024 && y < 0.024) {
      const rearAmt = sat((z - 0.024) / 0.088) * sat((0.024 - y) / 0.072);
      y -= rearAmt * 0.017;
      z += rearAmt * 0.007;
    }
    // Subtle front brow ridge flare (-Z)
    if (z < -0.062 && y < 0.024) {
      z -= sat((-0.062 - z) / 0.056) * 0.005;
    }
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Contoured tactical combat boot (rounded toe box, arched instep, ankle shaft, lugged sole). */
function createContouredBootGeo(): THREE.ExtrudeGeometry {
  // Side silhouette in XY (X = +back/+heel to -front/-toe, Y = bottom to ankle), extruded along width then rotated
  const s = new THREE.Shape();
  s.moveTo(-0.105, -0.056); // toe sole front
  s.quadraticCurveTo(-0.128, -0.044, -0.122, -0.022); // rounded toe cap
  s.quadraticCurveTo(-0.095, 0.002, -0.042, 0.018); // instep vamp slope
  s.lineTo(-0.028, 0.062); // front ankle tongue
  s.lineTo(0.054, 0.062); // rear ankle collar
  s.quadraticCurveTo(0.068, 0.02, 0.078, -0.032); // heel counter
  s.quadraticCurveTo(0.08, -0.056, 0.06, -0.056); // heel sole edge
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.086,
    bevelEnabled: true,
    bevelThickness: 0.019,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geo.translate(0, 0, -0.043);
  // Rotate so -X (toe) points along -Z (avatar forward)
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/** Curved contoured tactical kneepad shell (faces -Z forward). */
function createKneepadGeo(): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(0.072, 12, 10, Math.PI * 1.18, Math.PI * 0.64, Math.PI * 0.28, Math.PI * 0.44);
  geo.scale(1.05, 1.15, 0.72);
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted anatomical gloved hand (contoured palm/knuckle/fingers silhouette). */
function createGlovedHandGeo(): THREE.LatheGeometry {
  return createOrganicClothLathe({
    profile: [
      [0.0, 0.028],
      [0.18, 0.036], // wrist heel / hypothenar
      [0.52, 0.041], // palm & knuckles
      [0.82, 0.035], // curled fingers
      [1.0, 0.022],
    ],
    height: 0.082,
    radialSegments: 12,
    scaleX: 1.0,
    scaleZ: 0.68,
    foldAmp: 0.0015,
    foldFreqY: 4,
    foldFreqA: 4,
  });
}

interface RemotePaletteColors {
  uniformTint: number;
  armorHex: number;
  pouchHex: number;
  helmetHex: number;
  gloveHex: number;
  sheenHex: number;
}

const REMOTE_OUTFIT_PALETTES: Record<OutfitPaletteId, RemotePaletteColors> = {
  charcoal: {
    uniformTint: 0x9aa2ad,
    armorHex: 0x202328,
    pouchHex: 0x2b2f36,
    helmetHex: 0x21242b,
    gloveHex: 0x1a1c20,
    sheenHex: 0x6b7480,
  },
  navy: {
    uniformTint: 0x6c92d4,
    armorHex: 0x162033,
    pouchHex: 0x1c2840,
    helmetHex: 0x172338,
    gloveHex: 0x161c26,
    sheenHex: 0x5c80bd,
  },
  olive: {
    uniformTint: 0xa2b886,
    armorHex: 0x283021,
    pouchHex: 0x353f2c,
    helmetHex: 0x2c3424,
    gloveHex: 0x22261e,
    sheenHex: 0x7d9166,
  },
  crimson: {
    uniformTint: 0xd46a72,
    armorHex: 0x2e181b,
    pouchHex: 0x422024,
    helmetHex: 0x291619,
    gloveHex: 0x1f1618,
    sheenHex: 0xa84f56,
  },
  sand: {
    uniformTint: 0xe4cfa8,
    armorHex: 0x4d4332,
    pouchHex: 0x665944,
    helmetHex: 0x574c39,
    gloveHex: 0x332d22,
    sheenHex: 0xb8a37e,
  },
};

export class RemotePlayerManager {
  private readonly scene: THREE.Scene;
  private readonly group = new THREE.Group();
  private readonly avatars = new Map<string, RemoteOperatorAvatar>();
  private readonly customByPeer = new Map<string, CharacterCustomization>();
  private readonly prisonLookByPeer = new Map<string, PrisonInmateStyle | null>();
  private globalPrisonLook: PrisonInmateStyle | null = null;

  // Shared materials
  private readonly matUniform: THREE.MeshPhysicalMaterial;
  private readonly matArmor: THREE.MeshPhysicalMaterial;
  private readonly matPouch: THREE.MeshPhysicalMaterial;
  private readonly matHelmet: THREE.MeshStandardMaterial;
  private readonly matVisor: THREE.MeshStandardMaterial;
  private readonly matDarkMetal: THREE.MeshStandardMaterial;
  private readonly matBoots: THREE.MeshStandardMaterial;
  private readonly matSkinMask: THREE.MeshPhysicalMaterial;
  private readonly matSkin: THREE.MeshPhysicalMaterial;
  private readonly matSclera: THREE.MeshStandardMaterial;
  private readonly matIris: THREE.MeshStandardMaterial;
  private readonly matPupil: THREE.MeshStandardMaterial;
  private readonly matBrow: THREE.MeshStandardMaterial;
  private readonly matGlove: THREE.MeshPhysicalMaterial;
  private readonly matMuzzleFlash: THREE.MeshBasicMaterial;
  private readonly matFlashlightCone: THREE.MeshBasicMaterial;
  private readonly matFlashlightLens: THREE.MeshBasicMaterial;
  private readonly matLaser: THREE.MeshBasicMaterial;
  private readonly matHitbox: THREE.MeshBasicMaterial;
  private readonly texSkinMap: THREE.CanvasTexture | null;
  private readonly texSkinTattooMaps: Record<TattooStyleId, THREE.CanvasTexture | null>;
  private readonly texSkinNormal: THREE.CanvasTexture | null;
  private readonly texSkinRough: THREE.CanvasTexture | null;
  private readonly texPuff: THREE.CanvasTexture | null;
  private readonly texClothMap: THREE.CanvasTexture | null;
  private readonly texClothNormal: THREE.CanvasTexture | null;
  private readonly texClothRough: THREE.CanvasTexture | null;
  private readonly texCorduraNormal: THREE.CanvasTexture | null;
  private readonly texCorduraRough: THREE.CanvasTexture | null;

  // Shared geometries
  private readonly geoTorso: THREE.LatheGeometry;
  private readonly geoPelvis: THREE.LatheGeometry;
  private readonly geoHipBelt: THREE.LatheGeometry;
  private readonly geoShoulderCap: THREE.SphereGeometry;
  private readonly geoCollar: THREE.LatheGeometry;
  private readonly geoPlateCarrier: THREE.LatheGeometry;
  private readonly geoCummerbund: THREE.LatheGeometry;
  private readonly geoShoulderStrap: THREE.TubeGeometry;
  private readonly geoPouch: THREE.ExtrudeGeometry;
  private readonly geoPack: THREE.ExtrudeGeometry;
  private readonly geoAntenna: THREE.CylinderGeometry;
  private readonly geoHead: THREE.SphereGeometry;
  private readonly geoEyeSkinBand: THREE.CylinderGeometry;
  private readonly geoNeckSkin: THREE.CylinderGeometry;
  private readonly geoEyeSphere: THREE.SphereGeometry;
  private readonly geoBrow: THREE.CapsuleGeometry;
  private readonly geoWristSkin: THREE.CylinderGeometry;
  private readonly geoHandGlove: THREE.LatheGeometry;
  private readonly geoHelmet: THREE.SphereGeometry;
  private readonly geoVisor: THREE.CylinderGeometry;
  private readonly geoNvgMount: THREE.ExtrudeGeometry;
  private readonly geoNvgTube: THREE.CylinderGeometry;
  private readonly geoEarcup: THREE.SphereGeometry;
  private readonly geoThigh: THREE.LatheGeometry;
  private readonly geoShin: THREE.LatheGeometry;
  private readonly geoCargoPocket: THREE.ExtrudeGeometry;
  private readonly geoKneepad: THREE.SphereGeometry;
  private readonly geoBoot: THREE.ExtrudeGeometry;
  private readonly geoUpperArm: THREE.CylinderGeometry;
  private readonly geoForearm: THREE.LatheGeometry;
  private readonly geoFlashPlane: THREE.PlaneGeometry;
  private readonly geoFlashlightCone: THREE.ConeGeometry;
  private readonly geoFlashlightLens: THREE.SphereGeometry;
  private readonly geoLaser: THREE.CylinderGeometry;
  private readonly geoHitHead: THREE.SphereGeometry;
  private readonly geoHitTorso: THREE.CapsuleGeometry;
  private readonly geoHitThigh: THREE.CapsuleGeometry;
  private readonly geoHitShin: THREE.CapsuleGeometry;
  private readonly geoHitArm: THREE.CapsuleGeometry;

  // Pooled biological hit mist / fabric puff particles (zero per-frame allocations)
  private static readonly BCOUNT = 72;
  private readonly bPos = new Float32Array(RemotePlayerManager.BCOUNT * 3);
  private readonly bCol = new Float32Array(RemotePlayerManager.BCOUNT * 3);
  private readonly bBase = new Float32Array(RemotePlayerManager.BCOUNT * 3);
  private readonly bVel = new Float32Array(RemotePlayerManager.BCOUNT * 3);
  private readonly bLife = new Float32Array(RemotePlayerManager.BCOUNT);
  private readonly bMax = new Float32Array(RemotePlayerManager.BCOUNT);
  private readonly bDrag = new Float32Array(RemotePlayerManager.BCOUNT);
  private bNext = 0;
  private bActive = 0;
  private readonly bGeo = new THREE.BufferGeometry();
  private readonly bMat: THREE.PointsMaterial;
  private readonly bPoints: THREE.Points;

  private readonly tmpDelta = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.name = 'RemotePlayers';
    this.scene.add(this.group);

    const bioTex = createBioSkinTextures();
    this.texSkinMap = bioTex.map;
    this.texSkinTattooMaps = bioTex.tattooMaps;
    this.texSkinNormal = bioTex.normal;
    this.texSkinRough = bioTex.rough;
    this.texPuff = bioTex.puff;

    const clothTex = createTacticalClothTextures();
    this.texClothMap = clothTex.clothMap;
    this.texClothNormal = clothTex.clothNormal;
    this.texClothRough = clothTex.clothRough;
    this.texCorduraNormal = clothTex.corduraNormal;
    this.texCorduraRough = clothTex.corduraRough;

    // Tactical operator woven fabric & gear materials (MeshPhysicalMaterial cloth sheen + hyper-detail shaders)
    this.matUniform = new THREE.MeshPhysicalMaterial({
      color: this.texClothMap ? 0xffffff : 0x353b37,
      map: this.texClothMap,
      normalMap: this.texClothNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: this.texClothRough,
      roughness: 0.92,
      metalness: 0.0,
      sheen: 0.65,
      sheenRoughness: 0.7,
      sheenColor: new THREE.Color(0x748279),
    });
    applyClothingFabricShader(this.matUniform, { weaveScale: 62, creaseDarken: 0.28, hemDamp: 0.24 });
    this.matArmor = new THREE.MeshPhysicalMaterial({
      color: 0x292e2b,
      normalMap: this.texCorduraNormal,
      normalScale: new THREE.Vector2(1.02, 1.02),
      roughnessMap: this.texCorduraRough,
      roughness: 0.86,
      metalness: 0.04,
      sheen: 0.48,
      sheenRoughness: 0.76,
      sheenColor: new THREE.Color(0x58625a),
    });
    applyClothingFabricShader(this.matArmor, { weaveScale: 48, creaseDarken: 0.24, hemDamp: 0.14 });
    this.matPouch = new THREE.MeshPhysicalMaterial({
      color: 0x3f463a,
      normalMap: this.texCorduraNormal,
      normalScale: new THREE.Vector2(0.96, 0.96),
      roughnessMap: this.texCorduraRough,
      roughness: 0.88,
      metalness: 0.02,
      sheen: 0.52,
      sheenRoughness: 0.74,
      sheenColor: new THREE.Color(0x6e7866),
    });
    applyClothingFabricShader(this.matPouch, { weaveScale: 46, creaseDarken: 0.22, hemDamp: 0.12 });
    this.matHelmet = new THREE.MeshStandardMaterial({ color: 0x2a2f2b, roughness: 0.62, metalness: 0.22 });
    this.matVisor = new THREE.MeshStandardMaterial({
      color: 0x16222e,
      roughness: 0.12,
      metalness: 0.55,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this.matDarkMetal = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.45, metalness: 0.65 });
    this.matBoots = new THREE.MeshStandardMaterial({ color: 0x1e1d1b, roughness: 0.85, metalness: 0.1 });
    this.matSkinMask = new THREE.MeshPhysicalMaterial({
      color: 0x212326,
      normalMap: this.texClothNormal,
      normalScale: new THREE.Vector2(0.68, 0.68),
      roughnessMap: this.texClothRough,
      roughness: 0.92,
      metalness: 0.0,
      sheen: 0.58,
      sheenRoughness: 0.66,
      sheenColor: new THREE.Color(0x545960),
    });
    applyClothingFabricShader(this.matSkinMask, { weaveScale: 72, creaseDarken: 0.22, hemDamp: 0.08 });
    this.matSkin = new THREE.MeshPhysicalMaterial({
      color: 0xcf9e7f,
      roughness: 0.68,
      metalness: 0.0,
      map: this.texSkinMap,
      normalMap: this.texSkinNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: this.texSkinRough,
      sheen: 0.36,
      sheenRoughness: 0.64,
      sheenColor: new THREE.Color(0xdc8872),
    });
    applySkinSubsurfaceShader(this.matSkin, { sssStrength: 0.74, poreScale: 44 });
    this.matSclera = new THREE.MeshStandardMaterial({ color: 0xe6e0d8, roughness: 0.16, metalness: 0.02 });
    this.matIris = new THREE.MeshStandardMaterial({ color: 0x3d4b58, roughness: 0.18, metalness: 0.06 });
    this.matPupil = new THREE.MeshStandardMaterial({ color: 0x09090b, roughness: 0.08, metalness: 0.1 });
    this.matBrow = new THREE.MeshStandardMaterial({ color: 0x261c16, roughness: 0.92, metalness: 0.0 });
    this.matGlove = new THREE.MeshPhysicalMaterial({
      color: 0x1f2220,
      normalMap: this.texCorduraNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: this.texCorduraRough,
      roughness: 0.84,
      metalness: 0.02,
      sheen: 0.44,
      sheenRoughness: 0.68,
      sheenColor: new THREE.Color(0x4e5450),
    });
    applyClothingFabricShader(this.matGlove, { weaveScale: 64, creaseDarken: 0.20, hemDamp: 0.10 });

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

    this.matHitbox = new THREE.MeshBasicMaterial({
      visible: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    });

    // Shared procedural sculpted organic cloth & tactical gear geometries
    this.geoTorso = createOrganicClothLathe({
      profile: [
        [0.0, 0.172], // smooth draped belt-line hem
        [0.06, 0.178], // soft hem fold
        [0.14, 0.164], // waist/belt cinch
        [0.28, 0.160], // tapered athletic waist
        [0.48, 0.183], // mid-ribcage drape
        [0.68, 0.205], // broad anatomical chest/lats
        [0.84, 0.194], // upper chest / deltoid bridge
        [0.93, 0.128], // sculpted trapezius slope
        [1.0, 0.065], // anatomical neck/collar base
      ],
      height: 0.54,
      radialSegments: 22,
      scaleX: 1.0,
      scaleZ: 0.65,
      foldAmp: 0.004,
      foldFreqY: 6,
      foldFreqA: 5,
      foldTwist: 1.5,
      foldPhase: 0.4,
      zOffsetFn: (t) => Math.sin(t * Math.PI * 1.4) * -0.008,
    });
    // Sculpted trouser pelvis / glute-to-waist bridge (eliminates thigh-to-torso gap)
    this.geoPelvis = createOrganicClothLathe({
      profile: [
        [0.0, 0.095], // lower pelvic taper between thighs
        [0.26, 0.168], // glute & upper-thigh fullness
        [0.56, 0.182], // trochanter / hip crest
        [0.84, 0.174], // iliac crest
        [1.0, 0.164], // seamless waist overlap into torso
      ],
      height: 0.21,
      radialSegments: 20,
      scaleX: 1.02,
      scaleZ: 0.68,
      foldAmp: 0.0026,
      foldFreqY: 4,
      foldFreqA: 4,
      foldTwist: 1.1,
      zOffsetFn: (t) => Math.sin(t * Math.PI) * 0.011, // posterior (+Z) glute fullness
    });
    // Contoured hip/battle belt wrapping the waist transition cleanly
    this.geoHipBelt = createOrganicClothLathe({
      profile: [
        [0.0, 0.174],
        [0.22, 0.183],
        [0.78, 0.183],
        [1.0, 0.174],
      ],
      height: 0.056,
      radialSegments: 20,
      scaleX: 1.03,
      scaleZ: 0.69,
      foldAmp: 0.001,
      foldFreqY: 2,
      foldFreqA: 8,
      foldTwist: 0,
      closeCaps: false,
    });
    this.geoShoulderCap = createSculptedDeltoidGeo();
    this.geoCollar = createOrganicClothLathe({
      profile: [
        [0.0, 0.074],
        [0.35, 0.066],
        [0.72, 0.071], // folded stand-up collar ridge
        [1.0, 0.061],
      ],
      height: 0.058,
      radialSegments: 18,
      scaleX: 1.02,
      scaleZ: 0.96,
      foldAmp: 0.0022,
      foldFreqY: 4,
      foldFreqA: 6,
      foldTwist: 1.2,
      closeCaps: false,
    });
    this.geoPlateCarrier = createContouredPlateCarrierGeo();
    this.geoCummerbund = createCummerbundGeo();
    this.geoShoulderStrap = createShoulderStrapGeo();
    this.geoPouch = createBeveledBoxGeo(0.082, 0.136, 0.048, 0.011);
    this.geoPack = createBeveledBoxGeo(0.26, 0.33, 0.115, 0.028);
    this.geoAntenna = new THREE.CylinderGeometry(0.005, 0.007, 0.34, 6);
    this.geoHead = createAnatomicalHeadGeo();
    this.geoEyeSkinBand = new THREE.CylinderGeometry(0.086, 0.086, 0.036, 14, 1, true, Math.PI - 0.66, 1.32);
    this.geoNeckSkin = createAnatomicalNeckGeo();
    this.geoEyeSphere = new THREE.SphereGeometry(0.01, 8, 6);
    this.geoBrow = new THREE.CapsuleGeometry(0.0023, 0.017, 4, 8);
    this.geoBrow.rotateZ(Math.PI * 0.5);
    {
      const bPos = this.geoBrow.attributes.position;
      for (let i = 0; i < bPos.count; i++) {
        const bx = bPos.getX(i);
        const by = bPos.getY(i);
        const bz = bPos.getZ(i);
        const nx = bx / 0.011;
        bPos.setXYZ(i, bx, by + (1 - nx * nx) * 0.0016, bz + nx * nx * 0.0018);
      }
      bPos.needsUpdate = true;
      this.geoBrow.computeVertexNormals();
    }
    this.geoWristSkin = new THREE.CylinderGeometry(0.036, 0.034, 0.024, 10);
    this.geoHandGlove = createGlovedHandGeo();
    this.geoHelmet = createFastHelmetGeo();
    this.geoVisor = new THREE.CylinderGeometry(0.098, 0.098, 0.048, 16, 1, true, Math.PI - 0.72, 1.44);
    this.geoNvgMount = createBeveledBoxGeo(0.046, 0.036, 0.042, 0.007);
    this.geoNvgTube = new THREE.CylinderGeometry(0.014, 0.016, 0.064, 10);
    this.geoEarcup = new THREE.SphereGeometry(0.031, 12, 10);
    this.geoEarcup.scale(0.52, 1.08, 0.88);
    this.geoThigh = createOrganicClothLathe({
      profile: [
        [0.0, 0.068], // knee joint taper
        [0.12, 0.076], // knee-fold bunching
        [0.24, 0.073], // subtle fabric crease
        [0.48, 0.084], // mid-thigh drape
        [0.76, 0.095], // upper thigh fullness
        [0.92, 0.097],
        [1.0, 0.09],
      ],
      height: LEG_THIGH,
      radialSegments: 18,
      scaleX: 0.96,
      scaleZ: 1.05,
      foldAmp: 0.0038,
      foldFreqY: 6,
      foldFreqA: 4,
      foldTwist: 1.5,
      foldPhase: 1.1,
    });
    this.geoShin = createOrganicClothLathe({
      profile: [
        [0.0, 0.05], // boot collar tuck
        [0.08, 0.056],
        [0.16, 0.07], // bloused trouser cuff overhang
        [0.26, 0.063], // ankle gather
        [0.54, 0.074], // calf volume
        [0.78, 0.071], // below-knee crease
        [0.9, 0.076], // knee-fold bunching
        [1.0, 0.067],
      ],
      height: LEG_SHIN,
      radialSegments: 18,
      scaleX: 0.94,
      scaleZ: 1.02,
      foldAmp: 0.0034,
      foldFreqY: 6,
      foldFreqA: 4,
      foldTwist: -1.4,
      foldPhase: 2.3,
    });
    this.geoCargoPocket = createBeveledBoxGeo(0.036, 0.135, 0.105, 0.012);
    this.geoKneepad = createKneepadGeo();
    this.geoBoot = createContouredBootGeo();
    this.geoUpperArm = createSculptedUpperArmGeo();
    this.geoForearm = createOrganicClothLathe({
      profile: [
        [0.0, 0.052], // elbow crease
        [0.12, 0.06], // elbow sleeve fold
        [0.28, 0.058], // upper forearm swell
        [0.55, 0.051], // natural forearm taper
        [0.78, 0.045],
        [0.89, 0.05], // gathered wrist cuff lip
        [0.95, 0.042], // cuff cinch
        [1.0, 0.038],
      ],
      height: ARM_MESH_LEN,
      radialSegments: 16,
      scaleX: 1.02,
      scaleZ: 0.96,
      foldAmp: 0.0028,
      foldFreqY: 6,
      foldFreqA: 4,
      foldTwist: -1.7,
      foldPhase: 1.9,
    });
    this.geoFlashPlane = new THREE.PlaneGeometry(0.26, 0.26);
    this.geoFlashlightCone = new THREE.ConeGeometry(0.85, 6.5, 16, 1, true);
    this.geoFlashlightCone.translate(0, -3.25, 0);
    this.geoFlashlightCone.rotateX(Math.PI * 0.5); // apex at origin, extends along -Z
    this.geoFlashlightLens = new THREE.SphereGeometry(0.028, 8, 8);
    this.geoLaser = new THREE.CylinderGeometry(0.004, 0.004, 18, 6);
    this.geoLaser.rotateX(Math.PI * 0.5);
    this.geoLaser.translate(0, 0, -9);

    // Dedicated invisible raycast hitbox volumes (generous head/torso/limb coverage)
    this.geoHitHead = new THREE.SphereGeometry(0.15, 10, 8);
    this.geoHitTorso = new THREE.CapsuleGeometry(0.21, 0.34, 6, 10);
    this.geoHitThigh = new THREE.CapsuleGeometry(0.1, LEG_THIGH - 0.14, 4, 8);
    this.geoHitShin = new THREE.CapsuleGeometry(0.08, LEG_SHIN - 0.1, 4, 8);
    this.geoHitArm = new THREE.CapsuleGeometry(0.064, ARM_MESH_LEN - 0.08, 4, 8);

    for (let i = 0; i < RemotePlayerManager.BCOUNT; i++) this.bPos[i * 3 + 1] = -100;
    this.bGeo.setAttribute('position', new THREE.BufferAttribute(this.bPos, 3));
    this.bGeo.setAttribute('color', new THREE.BufferAttribute(this.bCol, 3));
    this.bMat = new THREE.PointsMaterial({
      size: 0.16,
      map: this.texPuff,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.bPoints = new THREE.Points(this.bGeo, this.bMat);
    this.bPoints.frustumCulled = false;
    this.group.add(this.bPoints);
  }

  public upsertPlayer(
    state: NetPlayerState & { customization?: CharacterCustomization }
  ): void {
    let avatar = this.avatars.get(state.id);
    if (!avatar) {
      avatar = this.createAvatar(state);
      this.avatars.set(state.id, avatar);
      this.group.add(avatar.root);
    }

    if (state.customization) {
      const cur = avatar.customization;
      if (
        cur.outfit !== state.customization.outfit ||
        cur.palette !== state.customization.palette ||
        cur.tattoo !== state.customization.tattoo
      ) {
        this.setPlayerCustomization(state.id, state.customization);
      }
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
      this.emitBioHit(
        avatar.currentPos.x,
        avatar.currentPos.y + 1.24 - avatar.currentCrouch * 0.38,
        avatar.currentPos.z
      );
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

  /**
   * Dynamically updates a remote operator's outfit style, color palette, and
   * visible neck/wrist tattoo ink. Safe to call before or after upsertPlayer().
   */
  public setPlayerCustomization(
    peerId: string,
    custom: CharacterCustomization
  ): void {
    const normalized: CharacterCustomization = {
      outfit: custom.outfit ?? DEFAULT_CHARACTER_CUSTOMIZATION.outfit,
      palette: custom.palette ?? DEFAULT_CHARACTER_CUSTOMIZATION.palette,
      tattoo: custom.tattoo ?? DEFAULT_CHARACTER_CUSTOMIZATION.tattoo,
    };
    this.customByPeer.set(peerId, normalized);
    const avatar = this.avatars.get(peerId);
    if (avatar) {
      this.applyAvatarCustomization(avatar, normalized);
    }
  }

  private applyAvatarCustomization(
    avatar: RemoteOperatorAvatar,
    custom: CharacterCustomization
  ): void {
    avatar.customization = { ...custom };
    const mats = avatar.avatarMats;
    const pal = REMOTE_OUTFIT_PALETTES[custom.palette] ?? REMOTE_OUTFIT_PALETTES.charcoal;
    const outfit: OutfitStyleId = custom.outfit ?? 'tactical';
    const tattoo: TattooStyleId = custom.tattoo ?? 'none';

    mats.uniform.color.setHex(pal.uniformTint);
    mats.uniform.sheenColor.setHex(pal.sheenHex);
    mats.pants.color.setHex(pal.uniformTint);
    mats.pants.sheenColor.setHex(pal.sheenHex);
    mats.armor.color.setHex(pal.armorHex);
    mats.pouch.color.setHex(pal.pouchHex);
    mats.helmet.color.setHex(pal.helmetHex);
    mats.glove.color.setHex(pal.gloveHex);

    if (outfit === 'tactical') {
      mats.uniform.roughness = 0.9;
      mats.uniform.sheen = 0.56;
      mats.uniform.clearcoat = 0.0;
      mats.glove.roughness = 0.84;
    } else if (outfit === 'streetwear') {
      mats.uniform.roughness = 0.96;
      mats.uniform.sheen = 0.84;
      mats.uniform.clearcoat = 0.0;
      mats.glove.roughness = 0.88;
    } else if (outfit === 'business_suit') {
      mats.uniform.roughness = 0.72;
      mats.uniform.sheen = 0.58;
      mats.uniform.clearcoat = 0.08;
      mats.armor.color.setHex(0x181a20);
      mats.glove.color.setHex(0x16171a);
      mats.glove.roughness = 0.54;
    } else if (outfit === 'civilian_jacket') {
      mats.uniform.roughness = 0.62;
      mats.uniform.sheen = 0.44;
      mats.uniform.clearcoat = 0.22;
      mats.uniform.clearcoatRoughness = 0.42;
      mats.glove.roughness = 0.68;
    }
    mats.pants.roughness = mats.uniform.roughness;
    mats.pants.sheen = mats.uniform.sheen;
    mats.pants.clearcoat = mats.uniform.clearcoat;

    const inkMap = this.texSkinTattooMaps[tattoo] ?? this.texSkinMap;
    if (mats.skinInk.map !== inkMap) {
      mats.skinInk.map = inkMap;
    }
    mats.skinInk.userData.activeTattoo = tattoo;
    mats.uniform.userData.activeOutfit = outfit;
    mats.uniform.userData.activePalette = custom.palette;

    // Restore standard tactical gear & sleeves unless an inmate look is active
    if (!avatar.prisonStyle) {
      for (const gear of avatar.tacticalGearMeshes) {
        gear.visible = true;
      }
      avatar.torsoMesh.material = mats.uniform;
      for (const cap of avatar.shoulderCaps) {
        cap.visible = true;
        cap.material = mats.uniform;
      }
      for (const seg of avatar.armSegs) {
        seg.material = mats.uniform;
      }
      avatar.bareTorsoGroup.visible = false;
    }

    mats.uniform.needsUpdate = true;
    mats.pants.needsUpdate = true;
    mats.armor.needsUpdate = true;
    mats.pouch.needsUpdate = true;
    mats.helmet.needsUpdate = true;
    mats.glove.needsUpdate = true;
    mats.skinInk.needsUpdate = true;

    if (avatar.prisonStyle) {
      this.applyInmateLookToAvatar(avatar, avatar.prisonStyle);
    }
  }

  /**
   * Applies institutional prison inmate attire (bright prison-orange cotton slacks,
   * hidden tactical plate carrier/helmet/pouches) and switches upper-body look between
   * white crew tee, white ribbed tank top, or shirtless bare anatomical torso with tattoos.
   */
  public applyPrisonInmateLook(
    peerIdOrAll: string | 'all',
    style: PrisonInmateStyle
  ): void {
    if (peerIdOrAll === 'all') {
      this.globalPrisonLook = style;
      for (const avatar of this.avatars.values()) {
        this.applyInmateLookToAvatar(avatar, style);
      }
      return;
    }
    this.prisonLookByPeer.set(peerIdOrAll, style);
    const avatar = this.avatars.get(peerIdOrAll);
    if (avatar) {
      this.applyInmateLookToAvatar(avatar, style);
    }
  }

  private applyInmateLookToAvatar(
    avatar: RemoteOperatorAvatar,
    style: PrisonInmateStyle
  ): void {
    avatar.prisonStyle = style;
    const mats = avatar.avatarMats;

    // Hide tactical plate carrier, helmet, visor, NVG, pouches, pack, antenna, kneepads, collar
    for (const gear of avatar.tacticalGearMeshes) {
      gear.visible = false;
    }

    // Bright institutional prison-orange matte cotton slacks
    mats.pants.color.setHex(0xd95f18);
    mats.pants.roughness = 0.94;
    mats.pants.sheen = 0.65;
    mats.pants.sheenColor.setHex(0xff9654);
    mats.pants.clearcoat = 0.0;
    mats.pants.needsUpdate = true;

    // Upper-body look: white crew tee, white ribbed tank, or shirtless bare anatomical torso
    if (style === 'orange_white_tee') {
      mats.uniform.color.setHex(0xe8eaed);
      mats.uniform.roughness = 0.95;
      mats.uniform.sheen = 0.62;
      mats.uniform.sheenColor.setHex(0xffffff);
      mats.uniform.clearcoat = 0.0;
      mats.uniform.needsUpdate = true;

      avatar.torsoMesh.material = mats.uniform;
      for (const cap of avatar.shoulderCaps) {
        cap.visible = true;
        cap.material = mats.uniform;
      }
      // Short-sleeve crew tee: white upper arms, bare tattooed forearms
      avatar.armSegs[0].material = mats.uniform;
      avatar.armSegs[2].material = mats.uniform;
      avatar.armSegs[1].material = mats.skinInk;
      avatar.armSegs[3].material = mats.skinInk;
      avatar.bareTorsoGroup.visible = false;
    } else if (style === 'orange_tank') {
      mats.uniform.color.setHex(0xe6e8eb);
      mats.uniform.roughness = 0.96;
      mats.uniform.sheen = 0.72;
      mats.uniform.sheenColor.setHex(0xffffff);
      mats.uniform.clearcoat = 0.0;
      mats.uniform.needsUpdate = true;

      avatar.torsoMesh.material = mats.uniform;
      // Bare shoulders & full bare tattooed arms
      for (const cap of avatar.shoulderCaps) {
        cap.visible = true;
        cap.material = mats.skinInk;
      }
      for (const seg of avatar.armSegs) {
        seg.material = mats.skinInk;
      }
      avatar.bareTorsoGroup.visible = false;
    } else {
      // 'orange_shirtless': bare anatomical torso with sculpted collarbones, chest/shoulder definition & tattoos
      avatar.torsoMesh.material = mats.skinInk;
      for (const cap of avatar.shoulderCaps) {
        cap.visible = true;
        cap.material = mats.skinInk;
      }
      for (const seg of avatar.armSegs) {
        seg.material = mats.skinInk;
      }
      avatar.bareTorsoGroup.visible = true;
    }
  }

  public removePlayer(id: string): void {
    const avatar = this.avatars.get(id);
    if (!avatar) return;
    this.disposeAvatar(avatar);
    this.avatars.delete(id);
    this.customByPeer.delete(id);
    this.prisonLookByPeer.delete(id);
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
        hb.visible = true;
        hb.matrixAutoUpdate = true;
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
    this.updateBioParticles(clampedDt);
  }

  private emitBioHit(x: number, y: number, z: number): void {
    for (let i = 0; i < 12; i++) {
      const k = this.bNext;
      this.bNext = (this.bNext + 1) % RemotePlayerManager.BCOUNT;
      const i3 = k * 3;
      this.bPos[i3] = x + randRange(-0.04, 0.04);
      this.bPos[i3 + 1] = y + randRange(-0.04, 0.04);
      this.bPos[i3 + 2] = z + randRange(-0.04, 0.04);
      const ang = Math.random() * Math.PI * 2;
      const sp = randRange(0.45, 1.75);
      this.bVel[i3] = Math.cos(ang) * sp;
      this.bVel[i3 + 1] = randRange(0.2, 1.1);
      this.bVel[i3 + 2] = Math.sin(ang) * sp;
      const isMist = i < 7;
      this.bLife[k] = this.bMax[k] = isMist ? randRange(0.28, 0.54) : randRange(0.36, 0.68);
      this.bDrag[k] = isMist ? 3.5 : 2.6;
      if (isMist) {
        this.bBase[i3] = randRange(0.32, 0.45);
        this.bBase[i3 + 1] = randRange(0.035, 0.06);
        this.bBase[i3 + 2] = randRange(0.035, 0.055);
      } else {
        const v = randRange(0.26, 0.36);
        this.bBase[i3] = v;
        this.bBase[i3 + 1] = v * 0.96;
        this.bBase[i3 + 2] = v * 0.88;
      }
    }
    this.bActive = RemotePlayerManager.BCOUNT;
  }

  private updateBioParticles(dt: number): void {
    if (this.bActive === 0) return;
    let any = false;
    for (let k = 0; k < RemotePlayerManager.BCOUNT; k++) {
      const i3 = k * 3;
      if (this.bLife[k] <= 0) {
        this.bPos[i3 + 1] = -100;
        this.bCol[i3] = this.bCol[i3 + 1] = this.bCol[i3 + 2] = 0;
        continue;
      }
      any = true;
      this.bLife[k] -= dt;
      const drag = Math.exp(-this.bDrag[k] * dt);
      this.bVel[i3] *= drag;
      this.bVel[i3 + 1] = this.bVel[i3 + 1] * drag - 2.4 * dt;
      this.bVel[i3 + 2] *= drag;
      this.bPos[i3] += this.bVel[i3] * dt;
      this.bPos[i3 + 1] += this.bVel[i3 + 1] * dt;
      this.bPos[i3 + 2] += this.bVel[i3 + 2] * dt;
      if (this.bPos[i3 + 1] < 0.03) {
        this.bPos[i3 + 1] = 0.03;
        this.bVel[i3 + 1] = 0;
      }
      const f = sat(this.bLife[k] / this.bMax[k]);
      const fade = f * f;
      this.bCol[i3] = this.bBase[i3] * fade;
      this.bCol[i3 + 1] = this.bBase[i3 + 1] * fade;
      this.bCol[i3 + 2] = this.bBase[i3 + 2] * fade;
    }
    this.bGeo.attributes.position.needsUpdate = true;
    this.bGeo.attributes.color.needsUpdate = true;
    if (!any) this.bActive = 0;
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

    // Wounded state (hp < 45 while alive): uneven limping gait & slightly hunched torso
    const wounded = alive ? sat((45 - a.hp) / 45) : 0;

    // Organic breathing (faster & deeper when exerting, aiming, or wounded)
    const arousal = (a.aiming ? 0.35 : 0) + sat(speed / 3.5) * 0.5 + wounded * 0.85;
    if (alive) {
      a.breathPhase = (a.breathPhase + dt * (1.75 + arousal * 2.05)) % (Math.PI * 200);
    }
    const breathWave = alive ? Math.sin(a.breathPhase) + 0.18 * Math.sin(a.breathPhase * 2 - 0.6) : 0;
    const breathAmp = alive ? 1.0 + arousal * 0.9 : 0;

    // Natural standing weight-shift when idle
    const idleFactor = alive ? (1 - w) * (1 - a.currentCrouch * 0.75) : 0;
    a.weightShiftHoldT -= dt;
    if (a.weightShiftHoldT <= 0) {
      const nextSign = a.weightShiftTarget >= 0 ? -1 : 1;
      a.weightShiftTarget = nextSign * randRange(0.55, 1.0);
      a.weightShiftHoldT = randRange(2.4, 5.2);
    }
    a.weightShiftCur += (a.weightShiftTarget * idleFactor - a.weightShiftCur) * (1 - Math.exp(-2.2 * dt));
    const ws = a.weightShiftCur;

    // Lifelike human head-scanning / peripheral glances when idle & not ADS
    a.scanHoldT -= dt;
    if (a.scanHoldT <= 0) {
      if (Math.abs(a.scanTargetYaw) > 0.14 && Math.random() < 0.55) {
        a.scanTargetYaw = randRange(-0.08, 0.08);
        a.scanTargetPitch = randRange(-0.03, 0.03);
        a.scanHoldT = randRange(1.5, 3.2);
      } else {
        const glanceSide = Math.random() < 0.5 ? -1 : 1;
        a.scanTargetYaw = glanceSide * randRange(0.18, 0.42);
        a.scanTargetPitch = randRange(-0.06, 0.07);
        a.scanHoldT = randRange(1.1, 2.6);
      }
    }
    const scanK = 1 - Math.exp(-5.0 * dt);
    a.scanYaw += (a.scanTargetYaw - a.scanYaw) * scanK;
    a.scanPitch += (a.scanTargetPitch - a.scanPitch) * scanK;
    const scanBlend = alive ? (1 - aim) * (1 - smooth01(0.15, 0.5, w)) : 0;

    // Organic blinking every 2.5–5.5s (reflex blink on flinch, closed when KIA)
    if (alive) {
      a.blinkTimer -= dt;
      if (a.blinkTimer <= 0) {
        a.blinkPhase = 1.0;
        a.blinkTimer = Math.random() < 0.12 ? randRange(0.24, 0.42) : randRange(2.5, 5.5);
      }
      if (a.blinkPhase > 0) {
        a.blinkPhase = Math.max(0, a.blinkPhase - dt / 0.14);
      }
    }
    const blinkClose = !alive ? 1.0 : Math.max(Math.sin(a.blinkPhase * Math.PI), flK > 0.35 ? 0.9 : 0);
    const lidScaleY = THREE.MathUtils.lerp(0.16, 1.04, blinkClose);
    const lidY = THREE.MathUtils.lerp(0.0495, 0.0442, blinkClose);
    a.eyelidL.scale.set(1.12, lidScaleY, 0.8);
    a.eyelidR.scale.set(1.12, lidScaleY, 0.8);
    a.eyelidL.position.y = lidY;
    a.eyelidR.position.y = lidY;

    // Subtle eyebrow furrow when aiming or wounded
    const furrow = alive ? sat(aim * 0.45 + wounded * 0.6) : 0;
    a.browL.rotation.z = 0.14 * furrow;
    a.browR.rotation.z = -0.14 * furrow;
    a.browL.position.y = 0.0585 - 0.002 * furrow;
    a.browR.position.y = 0.0585 - 0.002 * furrow;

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

    // --- gait cycle: stride length matches ground speed (asymmetric limp when wounded) ---
    const crouch = Math.max(a.currentCrouch, buckle * 0.8);
    const stride = Math.min(1.3, (0.42 + 0.22 * speed) * (1 - 0.35 * a.currentCrouch) * (1 - 0.14 * wounded));
    const duty = 0.6 - 0.1 * run;
    if (speed > 0.15) {
      a.stridePhase = (a.stridePhase + ((duty * speed) / stride) * dt) % 1;
    }
    const p0 = a.stridePhase;
    const invSp = speed > 0.05 ? 1 / speed : 0;
    const dirX = speed > 0.05 ? a.velX * invSp : 0;
    const dirZ = speed > 0.05 ? a.velZ * invSp : -1;

    // hip height with step bob, wounded limp dip & idle weight-shift sway
    const bobAmp = (0.02 + 0.025 * run) * w;
    const limpPhase = a.limpSide < 0 ? p0 : (p0 + 0.5) % 1;
    const limpDip = wounded * w * 0.042 * Math.max(0, Math.sin(Math.PI * sat(limpPhase / duty)));
    const hipY =
      HIP_Y_STAND -
      crouch * 0.4 -
      bobAmp * (0.5 + 0.5 * Math.cos(4 * Math.PI * p0)) -
      limpDip -
      wounded * 0.028 -
      Math.abs(ws) * 0.008;
    const hipZ = 0.06 * crouch;
    const sway = -0.022 * Math.cos(2 * Math.PI * (p0 - 0.3)) * w + ws * 0.022 + wounded * w * -a.limpSide * 0.016;
    for (let i = 0; i < 2; i++) {
      const hip = i === 0 ? a.leftLegPivot : a.rightLegPivot;
      const knee = i === 0 ? a.leftKnee : a.rightKnee;
      const ankle = i === 0 ? a.leftAnkle : a.rightAnkle;
      const side = i === 0 ? -1 : 1;
      const p = i === 0 ? p0 : (p0 + 0.5) % 1;
      const isInjuredLeg = wounded > 0.01 && side === a.limpSide;
      const legStride = isInjuredLeg ? stride * (1 - 0.32 * wounded) : stride;
      const legLiftMul = isInjuredLeg ? 1 - 0.45 * wounded : 1;
      let f: number;
      let lift = 0;
      let toe = 0;
      if (p < duty) {
        const u = p / duty;
        f = (legStride * 0.5) * (1 - 2 * u); // planted foot moves back at ground speed
        toe = u > 0.8 ? -(u - 0.8) * 2.0 * w : 0; // heel lifts at push-off (toe down)
      } else {
        const u = (p - duty) / (1 - duty);
        const e = u * u * (3 - 2 * u);
        f = -legStride * 0.5 + legStride * e;
        lift = Math.sin(Math.PI * u) * (0.08 + 0.09 * run) * w * legLiftMul;
        toe = Math.sin(Math.PI * u) * 0.25 * w; // toe up while swinging
      }
      f *= w;
      const unloaded = side * ws < 0 ? Math.abs(ws) : 0;
      const idleKneeFwd = -unloaded * 0.03; // -Z is forward for remote operators
      const stance = side * HIP_X;
      const spreadX = side * 0.02 * crouch;
      hip.position.set(stance + sway, hipY, hipZ);
      const fx = dirX * f + spreadX;
      const fzz = dirZ * f - 0.02 * crouch + idleKneeFwd;
      solveLeg(hip, knee, ankle, fx, ANKLE_H + lift - hipY, fzz - hipZ, toe);
    }

    // --- upper body + visible ribcage breathing expansion + natural spine counter-twist ---
    const fwdAmt = sat(-a.velZ / 4);
    const backAmt = sat(a.velZ / 3);
    const woundHunch = -wounded * 0.135; // -X pitches torso forward in remote operator frame
    const aimRaiseBlend = aim * aim * (3 - 2 * aim);
    const leanX =
      -(0.04 + 0.1 * run) * fwdAmt * w -
      crouch * 0.22 -
      aimRaiseBlend * 0.045 +
      woundHunch +
      backAmt * 0.08 * w +
      flK * 0.26 * a.flinchZ +
      -buckle * 0.25 * a.deathSign;
    // Counter-twist spine against stride + slight bladed shooting stance when aiming
    const strideTwist = Math.sin(2 * Math.PI * p0) * (0.055 - 0.025 * aimRaiseBlend) * w;
    const stanceBlading = aimRaiseBlend * 0.16;
    const twist = strideTwist + stanceBlading + a.scanYaw * 0.16 * scanBlend + a.limpSide * 0.06 * wounded;
    const shoulderWeightSway = Math.sin(2 * Math.PI * p0 + 0.4) * 0.018 * w + ws * 0.028;
    a.torsoMesh.scale.set(
      1 + breathWave * 0.02 * breathAmp,
      1 + breathWave * 0.008 * breathAmp,
      1 + breathWave * 0.036 * breathAmp
    );
    a.plateCarrierMesh.scale.set(
      1 + breathWave * 0.015 * breathAmp,
      1 + breathWave * 0.005 * breathAmp,
      1 + breathWave * 0.026 * breathAmp
    );
    a.upperBody.position.set(
      a.currentLean * 0.17 - sway * 0.5,
      hipY + 0.095 + breathWave * 0.004 * breathAmp - bobAmp * 0.2,
      hipZ * 0.5
    );
    a.upperBody.rotation.set(
      leanX + breathWave * 0.009 * breathAmp,
      twist,
      -a.currentLean * 0.24 -
        THREE.MathUtils.clamp(a.velX * 0.02, -0.07, 0.07) * w +
        flK * 0.2 * a.flinchX +
        sway * 1.35 -
        shoulderWeightSway +
        a.limpSide * 0.04 * wounded
    );

    // head: natural horizon stabilization, follows aim pitch + cheek weld cant when aiming
    const clampedPitch = THREE.MathUtils.clamp(a.currentPitch, -1.15, 1.15);
    const cheekWeldCant = -0.088 * aimRaiseBlend; // slight right-cheek tilt onto buttstock
    const cheekWeldNod = -0.032 * aimRaiseBlend;
    a.headGroup.rotation.set(
      clampedPitch * 0.68 - leanX * 0.55 + cheekWeldNod + a.scanPitch * scanBlend + flK * 0.3 + breathWave * 0.004 * breathAmp,
      -twist * 1.05 + a.scanYaw * 0.84 * scanBlend,
      cheekWeldCant - flK * 0.15 * a.flinchX - a.scanYaw * 0.07 * scanBlend - sway * 0.35
    );

    // weapon-ready arm group: crisp tactical low-ready (~30° downward across chest) -> smooth raise to eye line-of-sight
    const pistol = a.weapon === 'pistol';
    const lowReadyPitch = (1 - aimRaiseBlend) * ((pistol ? 0.54 : 0.52) + 0.08 * run * w); // ~30–34° downward
    const lowReadyYaw = (1 - aimRaiseBlend) * (pistol ? 0.1 : 0.24); // angled naturally across chest
    const lowReadyRoll = (1 - aimRaiseBlend) * (pistol ? 0.03 : 0.08);
    const shBreath = breathWave * 0.0065 * breathAmp;
    const armSwayX = Math.sin(2 * Math.PI * p0) * 0.007 * w * (1 - aimRaiseBlend * 0.65);
    const armSwayY = Math.abs(Math.sin(2 * Math.PI * p0)) * 0.008 * w * (1 - aimRaiseBlend * 0.65);
    a.armsGroup.position.set(
      armSwayX - 0.015 * (1 - aimRaiseBlend),
      THREE.MathUtils.lerp(0.315, 0.425, aimRaiseBlend) + shBreath + armSwayY,
      THREE.MathUtils.lerp(0.015, -0.055, aimRaiseBlend) + a.recoil * 0.055
    );
    a.armsGroup.rotation.set(
      clampedPitch * (0.45 + 0.45 * aimRaiseBlend) - lowReadyPitch - leanX * 0.62 + a.recoil * 0.055 + Math.sin(a.time * 1.3) * 0.004,
      -twist * 0.88 + lowReadyYaw,
      lowReadyRoll + wounded * a.limpSide * 0.035
    );

    // arm IK: right hand on pistol grip, left support hand cradling forend/handguard, elbows dropped ~35°
    const hold = 1 - smooth01(0.05, 0.4, dT);
    const rhx = pistol ? 0.09 : 0.11;
    const rhy = pistol ? -0.05 : -0.095;
    const rhz = pistol ? -0.3 : -0.255;
    const lhx = pistol ? 0.075 : 0.095;
    const lhy = pistol ? -0.085 : -0.04;
    const lhz = pistol ? -0.29 : -0.5 + aimRaiseBlend * 0.035;
    const slackY = -0.62;
    const sg = a.armSegs;
    solveArmSegs(
      sg[0],
      sg[1],
      -0.205,
      -0.02 + shBreath * 0.5,
      0.01,
      THREE.MathUtils.lerp(-0.3, lhx, hold),
      THREE.MathUtils.lerp(slackY, lhy, hold),
      THREE.MathUtils.lerp(0.06, lhz, hold),
      -1,
      aimRaiseBlend
    );
    solveArmSegs(
      sg[2],
      sg[3],
      0.205,
      -0.02 + shBreath * 0.5,
      0.01,
      THREE.MathUtils.lerp(0.3, rhx, hold),
      THREE.MathUtils.lerp(slackY, rhy, hold),
      THREE.MathUtils.lerp(0.06, rhz, hold),
      1,
      aimRaiseBlend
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
    this.customByPeer.clear();
    for (let k = 0; k < RemotePlayerManager.BCOUNT; k++) {
      this.bLife[k] = 0;
      this.bPos[k * 3 + 1] = -100;
    }
    this.bActive = 0;
    this.bGeo.attributes.position.needsUpdate = true;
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
    this.matSkin.dispose();
    this.matSclera.dispose();
    this.matIris.dispose();
    this.matPupil.dispose();
    this.matBrow.dispose();
    this.matGlove.dispose();
    this.matMuzzleFlash.dispose();
    this.matFlashlightCone.dispose();
    this.matFlashlightLens.dispose();
    this.matLaser.dispose();
    this.matHitbox.dispose();
    this.texSkinMap?.dispose();
    this.texSkinTattooMaps.wrist_ink?.dispose();
    this.texSkinTattooMaps.tribal_sleeve?.dispose();
    this.texSkinTattooMaps.syndicate_full?.dispose();
    this.texSkinNormal?.dispose();
    this.texSkinRough?.dispose();
    this.texPuff?.dispose();
    this.texClothMap?.dispose();
    this.texClothNormal?.dispose();
    this.texClothRough?.dispose();
    this.texCorduraNormal?.dispose();
    this.texCorduraRough?.dispose();

    this.geoTorso.dispose();
    this.geoPelvis.dispose();
    this.geoHipBelt.dispose();
    this.geoShoulderCap.dispose();
    this.geoCollar.dispose();
    this.geoPlateCarrier.dispose();
    this.geoCummerbund.dispose();
    this.geoShoulderStrap.dispose();
    this.geoPouch.dispose();
    this.geoPack.dispose();
    this.geoAntenna.dispose();
    this.geoHead.dispose();
    this.geoEyeSkinBand.dispose();
    this.geoNeckSkin.dispose();
    this.geoEyeSphere.dispose();
    this.geoBrow.dispose();
    this.geoWristSkin.dispose();
    this.geoHandGlove.dispose();
    this.geoHelmet.dispose();
    this.geoVisor.dispose();
    this.geoNvgMount.dispose();
    this.geoNvgTube.dispose();
    this.geoEarcup.dispose();
    this.geoThigh.dispose();
    this.geoShin.dispose();
    this.geoCargoPocket.dispose();
    this.geoKneepad.dispose();
    this.geoBoot.dispose();
    this.geoUpperArm.dispose();
    this.geoForearm.dispose();
    this.geoFlashPlane.dispose();
    this.geoFlashlightCone.dispose();
    this.geoFlashlightLens.dispose();
    this.geoLaser.dispose();
    this.geoHitHead.dispose();
    this.geoHitTorso.dispose();
    this.geoHitThigh.dispose();
    this.geoHitShin.dispose();
    this.geoHitArm.dispose();
    this.bGeo.dispose();
    this.bMat.dispose();
  }

  // ---------------------------------------------------------------------------
  // Avatar builder
  // ---------------------------------------------------------------------------

  private createAvatar(
    state: NetPlayerState & { customization?: CharacterCustomization }
  ): RemoteOperatorAvatar {
    const root = new THREE.Group();
    root.name = `RemoteOp_${state.id}`;
    const hitboxes: THREE.Mesh[] = [];
    const tacticalGearMeshes: THREE.Object3D[] = [];
    const shoulderCaps: THREE.Mesh[] = [];

    const avatarMats: RemoteAvatarMaterials = {
      uniform: this.matUniform.clone(),
      pants: this.matUniform.clone(),
      armor: this.matArmor.clone(),
      pouch: this.matPouch.clone(),
      helmet: this.matHelmet.clone(),
      glove: this.matGlove.clone(),
      skinInk: this.matSkin.clone(),
    };
    // Re-attach GPU character shaders to cloned per-avatar materials (clone() does not copy onBeforeCompile)
    applyClothingFabricShader(avatarMats.uniform, { weaveScale: 62, creaseDarken: 0.28, hemDamp: 0.22 });
    applyClothingFabricShader(avatarMats.pants, { weaveScale: 60, creaseDarken: 0.30, hemDamp: 0.42 });
    applyClothingFabricShader(avatarMats.armor, { weaveScale: 48, creaseDarken: 0.24, hemDamp: 0.14 });
    applyClothingFabricShader(avatarMats.pouch, { weaveScale: 46, creaseDarken: 0.22, hemDamp: 0.12 });
    applyClothingFabricShader(avatarMats.glove, { weaveScale: 64, creaseDarken: 0.20, hemDamp: 0.10 });
    applySkinSubsurfaceShader(avatarMats.skinInk, { sssStrength: 0.72, poreScale: 44 });

    const addHitbox = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      zone: 'head' | 'torso' | 'limb',
      x: number,
      y: number,
      z: number
    ) => {
      const m = new THREE.Mesh(geo, this.matHitbox);
      m.position.set(x, y, z);
      m.visible = true;
      m.matrixAutoUpdate = true;
      m.castShadow = false;
      m.receiveShadow = false;
      m.userData.remotePeerId = state.id;
      m.userData.hitZone = zone;
      m.name = `remote-hitbox-${zone}`;
      parent.add(m);
      hitboxes.push(m);
    };

    // --- Legs (sculpted combat trousers, rounded cargo pockets, curved kneepads, contoured boots) ---
    const buildLeg = (side: number) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.115, 0.84, 0);

      // Thigh (hip joint) with organic fabric folds & rounded side cargo pocket
      const thigh = new THREE.Mesh(this.geoThigh, avatarMats.pants);
      thigh.position.set(0, -LEG_THIGH * 0.5, 0);
      thigh.castShadow = true;
      thigh.receiveShadow = true;
      pivot.add(thigh);
      addHitbox(pivot, this.geoHitThigh, 'limb', 0, -LEG_THIGH * 0.5, 0);

      const cargoPocket = new THREE.Mesh(this.geoCargoPocket, avatarMats.pants);
      cargoPocket.position.set(side * 0.084, -LEG_THIGH * 0.48, 0.006);
      cargoPocket.rotation.z = side * 0.05;
      cargoPocket.castShadow = true;
      cargoPocket.receiveShadow = true;
      pivot.add(cargoPocket);
      tacticalGearMeshes.push(cargoPocket);

      // Shin (knee joint) with knee-fold bunching & bloused trouser cuff
      const kneeG = new THREE.Group();
      kneeG.position.set(0, -LEG_THIGH, 0);
      pivot.add(kneeG);

      const shin = new THREE.Mesh(this.geoShin, avatarMats.pants);
      shin.position.set(0, -LEG_SHIN * 0.5, 0);
      shin.castShadow = true;
      shin.receiveShadow = true;
      kneeG.add(shin);
      addHitbox(kneeG, this.geoHitShin, 'limb', 0, -LEG_SHIN * 0.5, 0);

      const kneepad = new THREE.Mesh(this.geoKneepad, avatarMats.armor);
      kneepad.position.set(0, 0.0, -0.044);
      kneepad.castShadow = true;
      kneepad.receiveShadow = true;
      kneeG.add(kneepad);
      tacticalGearMeshes.push(kneepad);

      // Ankle (contoured combat boot)
      const ankle = new THREE.Group();
      ankle.position.set(0, -LEG_SHIN, 0);
      kneeG.add(ankle);

      const boot = new THREE.Mesh(this.geoBoot, this.matBoots);
      boot.position.set(0, 0.002, -0.015);
      boot.castShadow = true;
      boot.receiveShadow = true;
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

    // --- Upper Body (sculpted pelvis/hip belt, anatomical combat jacket, shoulder caps, collar, ergonomic plate carrier) ---
    const upperBody = new THREE.Group();
    upperBody.position.set(0, 0.92, 0);
    root.add(upperBody);

    // Sculpted pelvis/hip bridge seamlessly uniting thighs and torso hem
    const pelvis = new THREE.Mesh(this.geoPelvis, avatarMats.pants);
    pelvis.position.set(0, -0.045, 0);
    pelvis.castShadow = true;
    pelvis.receiveShadow = true;
    upperBody.add(pelvis);

    // Contoured hip/battle belt wrapping waist transition (hidden for prison inmates)
    const hipBelt = new THREE.Mesh(this.geoHipBelt, avatarMats.armor);
    hipBelt.position.set(0, 0.032, 0);
    hipBelt.castShadow = true;
    hipBelt.receiveShadow = true;
    upperBody.add(hipBelt);
    tacticalGearMeshes.push(hipBelt);

    const torso = new THREE.Mesh(this.geoTorso, avatarMats.uniform);
    torso.position.set(0, 0.26, 0);
    torso.castShadow = true;
    torso.receiveShadow = true;
    upperBody.add(torso);
    addHitbox(upperBody, this.geoHitTorso, 'torso', 0, 0.26, 0);

    // Subtle sculpted anatomical collarbone & pectoral definition (visible only when shirtless)
    const bareTorsoGroup = new THREE.Group();
    bareTorsoGroup.visible = false;
    for (const side of [-1, 1]) {
      const clavicle = new THREE.Mesh(this.geoShoulderCap, avatarMats.skinInk);
      clavicle.position.set(side * 0.085, 0.495, -0.095);
      clavicle.scale.set(0.95, 0.22, 0.34);
      clavicle.rotation.z = -side * 0.16;
      clavicle.rotation.y = side * 0.22;
      bareTorsoGroup.add(clavicle);

      const pec = new THREE.Mesh(this.geoShoulderCap, avatarMats.skinInk);
      pec.position.set(side * 0.075, 0.375, -0.105);
      pec.scale.set(1.05, 0.72, 0.45);
      bareTorsoGroup.add(pec);
    }
    upperBody.add(bareTorsoGroup);

    // Carved rounded deltoid shoulder caps seated seamlessly into upper chest + folded combat collar
    for (const side of [-1, 1]) {
      const shCap = new THREE.Mesh(this.geoShoulderCap, avatarMats.uniform);
      shCap.position.set(side * 0.186, 0.436, 0.0);
      shCap.castShadow = true;
      shCap.receiveShadow = true;
      upperBody.add(shCap);
      shoulderCaps.push(shCap);
    }
    const collar = new THREE.Mesh(this.geoCollar, avatarMats.uniform);
    collar.position.set(0, 0.532, 0.0);
    collar.castShadow = true;
    collar.receiveShadow = true;
    upperBody.add(collar);
    tacticalGearMeshes.push(collar);

    // Contoured ergonomic SAPI plate carrier + curved cummerbund + padded shoulder straps
    const plateCarrier = new THREE.Mesh(this.geoPlateCarrier, avatarMats.armor);
    plateCarrier.position.set(0, 0.28, 0);
    plateCarrier.castShadow = true;
    plateCarrier.receiveShadow = true;
    upperBody.add(plateCarrier);
    tacticalGearMeshes.push(plateCarrier);

    const cummerbund = new THREE.Mesh(this.geoCummerbund, avatarMats.pouch);
    cummerbund.position.set(0, -0.105, 0);
    cummerbund.castShadow = true;
    cummerbund.receiveShadow = true;
    plateCarrier.add(cummerbund);

    for (const side of [-1, 1]) {
      const strap = new THREE.Mesh(this.geoShoulderStrap, avatarMats.armor);
      strap.position.set(side * 0.118, 0.01, 0);
      strap.castShadow = true;
      strap.receiveShadow = true;
      plateCarrier.add(strap);
    }

    // Front triple beveled magazine pouches (curved across front plate)
    for (let i = -1; i <= 1; i++) {
      const pouch = new THREE.Mesh(this.geoPouch, avatarMats.pouch);
      pouch.position.set(i * 0.098, 0.195, -0.156 + Math.abs(i) * 0.012);
      pouch.rotation.y = -i * 0.14;
      pouch.castShadow = true;
      pouch.receiveShadow = true;
      upperBody.add(pouch);
      tacticalGearMeshes.push(pouch);
    }

    // Rear contoured tactical pack + radio antenna
    const pack = new THREE.Mesh(this.geoPack, avatarMats.pouch);
    pack.position.set(0, 0.28, 0.175);
    pack.castShadow = true;
    pack.receiveShadow = true;
    upperBody.add(pack);
    tacticalGearMeshes.push(pack);

    const antenna = new THREE.Mesh(this.geoAntenna, this.matDarkMetal);
    antenna.position.set(-0.11, 0.56, 0.17);
    upperBody.add(antenna);
    tacticalGearMeshes.push(antenna);

    // --- Head & Contoured High-Cut FAST Helmet (human ~1:7.5 scale) ---
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.62, 0);
    upperBody.add(headGroup);
    addHitbox(headGroup, this.geoHitHead, 'head', 0, 0.04, 0);

    // Sculpted anatomical tapered neck flaring into trapezius slope (supports neck tattoo ink)
    const neckSkin = new THREE.Mesh(this.geoNeckSkin, avatarMats.skinInk);
    neckSkin.position.set(0, -0.055, 0.003);
    neckSkin.castShadow = true;
    neckSkin.receiveShadow = true;
    headGroup.add(neckSkin);

    const head = new THREE.Mesh(this.geoHead, this.matSkinMask);
    head.position.set(0, 0.04, 0);
    head.castShadow = true;
    head.receiveShadow = true;
    headGroup.add(head);

    // Warm skin eye/brow cutout behind the semi-translucent visor (-Z is forward)
    const eyeSkinBand = new THREE.Mesh(this.geoEyeSkinBand, this.matSkin);
    eyeSkinBand.position.set(0, 0.044, -0.006);
    headGroup.add(eyeSkinBand);

    // Expressive anatomical eyes with organic blinking eyelids & brow ridges
    const makeRemoteEye = (sx: number): { lid: THREE.Mesh; brow: THREE.Mesh } => {
      const ex = sx * 0.027;
      const ey = 0.044;
      const ez = -0.086;
      const sclera = new THREE.Mesh(this.geoEyeSphere, this.matSclera);
      sclera.position.set(ex, ey, ez);
      sclera.scale.set(1.06, 0.84, 0.7);
      headGroup.add(sclera);

      const iris = new THREE.Mesh(this.geoEyeSphere, this.matIris);
      iris.position.set(ex, ey, ez - 0.0048);
      iris.scale.set(0.54, 0.54, 0.28);
      headGroup.add(iris);

      const pupil = new THREE.Mesh(this.geoEyeSphere, this.matPupil);
      pupil.position.set(ex, ey, ez - 0.0064);
      pupil.scale.set(0.28, 0.28, 0.2);
      headGroup.add(pupil);

      const lid = new THREE.Mesh(this.geoEyeSphere, this.matSkin);
      lid.position.set(ex, ey + 0.0055, ez - 0.0012);
      lid.scale.set(1.12, 0.16, 0.8);
      headGroup.add(lid);

      const brow = new THREE.Mesh(this.geoBrow, this.matBrow);
      brow.position.set(ex, ey + 0.0145, ez - 0.0036);
      brow.rotation.y = -sx * 0.2;
      headGroup.add(brow);
      return { lid, brow };
    };
    const remEyeL = makeRemoteEye(-1);
    const remEyeR = makeRemoteEye(1);
    const eyelidL = remEyeL.lid;
    const eyelidR = remEyeR.lid;
    const browL = remEyeL.brow;
    const browR = remEyeR.brow;

    const helmet = new THREE.Mesh(this.geoHelmet, avatarMats.helmet);
    helmet.position.set(0, 0.052, 0.004);
    helmet.castShadow = true;
    helmet.receiveShadow = true;
    headGroup.add(helmet);
    tacticalGearMeshes.push(helmet);

    const visor = new THREE.Mesh(this.geoVisor, this.matVisor);
    visor.position.set(0, 0.045, -0.005);
    headGroup.add(visor);
    tacticalGearMeshes.push(visor);

    // NVG shroud + dual tubes
    const nvgMount = new THREE.Mesh(this.geoNvgMount, this.matDarkMetal);
    nvgMount.position.set(0, 0.102, -0.104);
    headGroup.add(nvgMount);
    tacticalGearMeshes.push(nvgMount);

    for (const side of [-1, 1]) {
      const tube = new THREE.Mesh(this.geoNvgTube, this.matDarkMetal);
      tube.rotation.x = Math.PI * 0.5;
      tube.position.set(side * 0.026, 0.094, -0.136);
      headGroup.add(tube);
      tacticalGearMeshes.push(tube);

      const earcup = new THREE.Mesh(this.geoEarcup, avatarMats.armor);
      earcup.position.set(side * 0.096, 0.036, 0.006);
      headGroup.add(earcup);
      tacticalGearMeshes.push(earcup);
    }

    // --- Arms & Weapon Rig ---
    const armsGroup = new THREE.Group();
    armsGroup.position.set(0, 0.36, 0);
    upperBody.add(armsGroup);

    // Two sculpted sleeve segments per arm (carved upper arm + organic forearm); placed every frame by 2-bone IK
    const armSegs: THREE.Mesh[] = [];
    for (let i = 0; i < 4; i++) {
      const isForearm = i === 1 || i === 3;
      const seg = new THREE.Mesh(isForearm ? this.geoForearm : this.geoUpperArm, avatarMats.uniform);
      seg.castShadow = true;
      seg.receiveShadow = true;
      addHitbox(seg, this.geoHitArm, 'limb', 0, 0, 0);
      // Subtle exposed wrist skin (supports wrist tattoo ink) + sculpted tactical gloved hand
      if (isForearm) {
        const wristSkin = new THREE.Mesh(this.geoWristSkin, avatarMats.skinInk);
        wristSkin.position.set(0, 0.155, 0);
        seg.add(wristSkin);
        const gloveHand = new THREE.Mesh(this.geoHandGlove, avatarMats.glove);
        gloveHand.position.set(0, 0.195, 0);
        gloveHand.castShadow = true;
        gloveHand.receiveShadow = true;
        seg.add(gloveHand);
      }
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
      tacticalGearMeshes,
      shoulderCaps,
      bareTorsoGroup,
      prisonStyle: null,
      avatarMats,
      customization: { ...DEFAULT_CHARACTER_CUSTOMIZATION },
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
      torsoMesh: torso,
      plateCarrierMesh: plateCarrier,
      eyelidL,
      eyelidR,
      browL,
      browR,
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
      blinkTimer: randRange(1.5, 5.0),
      blinkPhase: 0,
      breathPhase: Math.random() * Math.PI * 2,
      scanTargetYaw: 0,
      scanTargetPitch: 0,
      scanHoldT: randRange(1.0, 2.8),
      scanYaw: 0,
      scanPitch: 0,
      weightShiftTarget: Math.random() < 0.5 ? 0.75 : -0.75,
      weightShiftCur: 0,
      weightShiftHoldT: randRange(1.5, 4.0),
      limpSide: Math.random() < 0.5 ? 1 : -1,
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

    const initialCustom = state.customization ?? this.customByPeer.get(state.id);
    if (initialCustom) {
      this.applyAvatarCustomization(avatar, initialCustom);
    }
    const initialPrison = this.prisonLookByPeer.get(state.id) ?? this.globalPrisonLook;
    if (initialPrison) {
      this.applyInmateLookToAvatar(avatar, initialPrison);
    }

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

    avatar.avatarMats.uniform.dispose();
    avatar.avatarMats.pants.dispose();
    avatar.avatarMats.armor.dispose();
    avatar.avatarMats.pouch.dispose();
    avatar.avatarMats.helmet.dispose();
    avatar.avatarMats.glove.dispose();
    avatar.avatarMats.skinInk.dispose();

    avatar.nameTexture.dispose();
    (avatar.nameSprite.material as THREE.SpriteMaterial).dispose();
  }
}
