import * as THREE from 'three';
import type {
  BodycamSettings,
  ColliderBox,
  EnemySpawnSpec,
  LevelContext,
  TargetHitResult,
} from '../types/bodycam';
import { createHotelMaterialLibrary, type HotelMaterialLibrary } from './HotelTextures';
import { createAtmosphericLife } from './AtmosphericLife';
import { createWorldHorizon } from './WorldHorizon';

// ============================================================================
// Geometry & Procedural Accent Helpers
// ============================================================================

/**
 * BoxGeometry with world-space UV scaling per face so tiled PBR textures
 * maintain crisp, uniform texel density on walls, floors, and props of any size.
 */
function createTiledBox(w: number, h: number, d: number, tileSize = 2.6): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  const faceDims: Array<[number, number]> = [
    [d / tileSize, h / tileSize],
    [d / tileSize, h / tileSize],
    [w / tileSize, d / tileSize],
    [w / tileSize, d / tileSize],
    [w / tileSize, h / tileSize],
    [w / tileSize, h / tileSize],
  ];

  for (let f = 0; f < 6; f++) {
    const [su, sv] = faceDims[f];
    const base = f * 4;
    for (let v = 0; v < 4; v++) {
      const idx = base + v;
      uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/** Procedural 256x256 bullet hole decal (crater + spall + powder scorch + cracks) */
function createBulletHoleTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;

  let s = 0x7b31a5;
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const dust = ctx.createRadialGradient(cx, cy, 18, cx, cy, 118);
  dust.addColorStop(0, 'rgba(14, 14, 14, 0.96)');
  dust.addColorStop(0.28, 'rgba(32, 31, 29, 0.88)');
  dust.addColorStop(0.46, 'rgba(138, 134, 126, 0.62)');
  dust.addColorStop(0.68, 'rgba(105, 102, 96, 0.24)');
  dust.addColorStop(1, 'rgba(80, 78, 74, 0)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 0, size, size);

  const spallPts = 22;
  ctx.beginPath();
  for (let i = 0; i < spallPts; i++) {
    const a = (i / spallPts) * Math.PI * 2;
    const r = 42 + (rnd() - 0.5) * 26;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  const spallGrad = ctx.createRadialGradient(cx, cy, 18, cx, cy, 58);
  spallGrad.addColorStop(0, 'rgba(24, 24, 22, 0.92)');
  spallGrad.addColorStop(0.55, 'rgba(98, 95, 88, 0.78)');
  spallGrad.addColorStop(0.88, 'rgba(162, 158, 148, 0.56)');
  spallGrad.addColorStop(1, 'rgba(120, 118, 112, 0.15)');
  ctx.fillStyle = spallGrad;
  ctx.fill();

  const scorch = ctx.createRadialGradient(cx, cy, 8, cx, cy, 48);
  scorch.addColorStop(0, 'rgba(8, 8, 9, 0.96)');
  scorch.addColorStop(0.5, 'rgba(18, 18, 19, 0.78)');
  scorch.addColorStop(1, 'rgba(18, 18, 19, 0)');
  ctx.fillStyle = scorch;
  ctx.beginPath();
  ctx.arc(cx, cy, 48, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 9; i++) {
    let ang = (i / 9) * Math.PI * 2 + (rnd() - 0.5) * 0.42;
    let x = cx + Math.cos(ang) * 22;
    let y = cy + Math.sin(ang) * 22;
    const segs = 4 + ((rnd() * 4) | 0);
    ctx.strokeStyle = `rgba(14, 14, 14, ${(0.55 + rnd() * 0.35).toFixed(2)})`;
    ctx.lineWidth = 1.4 + rnd() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < segs; k++) {
      ang += (rnd() - 0.5) * 0.55;
      const step = 10 + rnd() * 14;
      x += Math.cos(ang) * step;
      y += Math.sin(ang) * step;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  ctx.fillStyle = '#060606';
  ctx.beginPath();
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const r = 22 + (rnd() - 0.5) * 7;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Backlit DREADVIEW HOTEL facade sign texture */
function createHotelSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#141619';
  ctx.fillRect(0, 0, 1024, 256);

  ctx.strokeStyle = '#9c7c3e';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 996, 228);

  ctx.strokeStyle = 'rgba(255, 220, 145, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, 968, 200);

  ctx.shadowColor = 'rgba(255, 198, 104, 0.92)';
  ctx.shadowBlur = 24;
  ctx.fillStyle = '#ffe5ad';
  ctx.font = '700 84px "Georgia", "Times New Roman", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('DREADVIEW HOTEL', 512, 114);

  ctx.shadowBlur = 10;
  ctx.fillStyle = '#d4b474';
  ctx.font = '600 24px monospace';
  ctx.fillText('EST. 1968   •   GRAND SUITES, LOUNGE & POOL', 512, 186);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/** Brass hotel room plaque texture (101, 102, 103, CONF, LOUNGE) */
function createRoomPlaqueTexture(label: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#1c1814';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#c49f54';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 240, 112);

  ctx.fillStyle = '#e5c67e';
  ctx.font = label.length > 3 ? '700 44px Georgia, serif' : '700 66px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 68);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Glowing green EXIT sign texture */
function createGreenExitTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#081b10';
  ctx.fillRect(0, 0, 256, 96);
  ctx.strokeStyle = '#2cf076';
  ctx.lineWidth = 5;
  ctx.strokeRect(6, 6, 244, 84);

  ctx.shadowColor = 'rgba(46, 255, 130, 0.95)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#8affb4';
  ctx.font = '800 54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('EXIT', 128, 50);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural framed oil painting & gallery wall art textures (6 distinct luxury styles) */
function createWallArtTexture(variant: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  const v = ((variant % 6) + 6) % 6;

  if (v === 0) {
    // Moonlit coastal horizon
    const grad = ctx.createLinearGradient(0, 0, 0, 192);
    grad.addColorStop(0, '#18222e');
    grad.addColorStop(0.55, '#3b5064');
    grad.addColorStop(1, '#0e1319');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = 'rgba(232, 200, 132, 0.65)';
    ctx.beginPath();
    ctx.arc(174, 62, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0f141a';
    ctx.beginPath();
    ctx.moveTo(0, 140);
    ctx.lineTo(68, 96);
    ctx.lineTo(136, 128);
    ctx.lineTo(204, 88);
    ctx.lineTo(256, 118);
    ctx.lineTo(256, 192);
    ctx.lineTo(0, 192);
    ctx.closePath();
    ctx.fill();
  } else if (v === 1) {
    // Warm ochre & crimson abstract
    const grad = ctx.createLinearGradient(0, 0, 0, 192);
    grad.addColorStop(0, '#2a1816');
    grad.addColorStop(1, '#140d0c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#7e2a24';
    ctx.fillRect(28, 30, 96, 132);
    ctx.fillStyle = 'rgba(222, 174, 96, 0.78)';
    ctx.fillRect(98, 48, 122, 92);
    ctx.fillStyle = 'rgba(242, 230, 204, 0.38)';
    ctx.fillRect(136, 70, 56, 72);
  } else if (v === 2) {
    // Emerald & gold architectural colonnade
    ctx.fillStyle = '#14221e';
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#2d4c43';
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(26 + i * 36, 28 + (i % 2) * 16, 20, 132 - (i % 3) * 18);
    }
    ctx.strokeStyle = '#c8a664';
    ctx.lineWidth = 3;
    ctx.strokeRect(22, 22, 212, 148);
  } else if (v === 3) {
    // Golden Tuscan sunset hills
    const g = ctx.createLinearGradient(0, 0, 0, 192);
    g.addColorStop(0, '#362638');
    g.addColorStop(0.42, '#9a5442');
    g.addColorStop(0.72, '#e2ac64');
    g.addColorStop(1, '#1e1916');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#342622';
    ctx.beginPath();
    ctx.moveTo(0, 136);
    ctx.quadraticCurveTo(72, 94, 144, 130);
    ctx.quadraticCurveTo(208, 102, 256, 126);
    ctx.lineTo(256, 192);
    ctx.lineTo(0, 192);
    ctx.closePath();
    ctx.fill();
  } else if (v === 4) {
    // Art-Deco cobalt & gold sunburst
    ctx.fillStyle = '#121d2e';
    ctx.fillRect(0, 0, 256, 192);
    ctx.strokeStyle = '#d4af58';
    ctx.lineWidth = 3;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(128, 96);
      ctx.lineTo(128 + Math.cos(a) * 110, 96 + Math.sin(a) * 82);
      ctx.stroke();
    }
    ctx.fillStyle = '#1a2f4a';
    ctx.beginPath();
    ctx.arc(128, 96, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    // Botanical ivory & sage study
    ctx.fillStyle = '#202624';
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#d8d0be';
    ctx.fillRect(24, 20, 208, 152);
    ctx.strokeStyle = '#2d4d3a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(128, 158);
    ctx.quadraticCurveTo(118, 98, 136, 38);
    ctx.stroke();
    ctx.fillStyle = '#3a6248';
    for (let i = 0; i < 5; i++) {
      ctx.beginPath();
      ctx.ellipse(112 - (i % 2) * 8, 136 - i * 20, 18, 8, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(144 + (i % 2) * 8, 126 - i * 20, 18, 8, 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Inner museum mat border
  ctx.strokeStyle = '#d7ccb8';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 182);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural luxury hotel woven area rug texture */
function createHotelRugTexture(navy = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = navy ? '#1b283a' : '#581c24';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = navy ? '#2a3e58' : '#3a1218';
  ctx.lineWidth = 22;
  ctx.strokeRect(18, 18, 220, 220);

  ctx.strokeStyle = '#caa256';
  ctx.lineWidth = 4;
  ctx.strokeRect(8, 8, 240, 240);
  ctx.strokeRect(30, 30, 196, 196);

  ctx.fillStyle = navy ? '#263a52' : '#782630';
  ctx.beginPath();
  ctx.moveTo(128, 56);
  ctx.lineTo(180, 128);
  ctx.lineTo(128, 200);
  ctx.lineTo(76, 128);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#d8b468';
  ctx.lineWidth = 3;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Security CCTV monitor screen texture */
function createCctvScreenTexture(camLabel: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#081216';
  ctx.fillRect(0, 0, 256, 160);

  // Quad-split grid lines
  ctx.strokeStyle = 'rgba(110, 210, 190, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(128, 0);
  ctx.lineTo(128, 160);
  ctx.moveTo(0, 80);
  ctx.lineTo(256, 80);
  ctx.stroke();

  // Subtle scanlines
  ctx.fillStyle = 'rgba(130, 240, 210, 0.08)';
  for (let y = 0; y < 160; y += 4) {
    ctx.fillRect(0, y, 256, 1);
  }

  ctx.fillStyle = '#7ff5d4';
  ctx.font = '600 14px monospace';
  ctx.fillText(camLabel, 10, 20);
  ctx.fillText('REC ● LIVE', 152, 20);
  ctx.fillStyle = 'rgba(120, 220, 200, 0.55)';
  ctx.fillText('LOT-SW', 10, 100);
  ctx.fillText('POOL-E', 140, 100);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Yellow & black hazard stripe texture for barrier arm & speed bump */
function createHazardStripeTexture(redWhite = false): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = redWhite ? '#e2e2de' : '#d8a620';
  ctx.fillRect(0, 0, 256, 64);

  ctx.fillStyle = redWhite ? '#b8221e' : '#18191b';
  for (let x = -64; x < 320; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + 24, 64);
    ctx.lineTo(x + 48, 0);
    ctx.lineTo(x + 24, 0);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// ============================================================================
// Internal Types
// ============================================================================

interface SteelTargetEntity {
  id: string;
  pivot: THREE.Group;
  isDown: boolean;
  angle: number;
  angularVel: number;
}

interface HotelLightFixture {
  light: THREE.PointLight;
  bulbMat: THREE.MeshStandardMaterial;
  zone: 'exterior' | 'lobby' | 'corridor' | 'suite' | 'service' | 'pool';
  flicker?: boolean;
  phaseOffset: number;
  baseIntensity: number;
}

interface ImpactParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  active: boolean;
}

// ============================================================================
// Main Builder — Dreadview Hotel (64m x 56m Indoor + Outdoor Tactical Compound)
// ============================================================================

export function buildHotelLevel(
  scene: THREE.Scene,
  _renderer: THREE.WebGLRenderer,
  initialPreset: BodycamSettings['lightingPreset'] = 'overcast_cqb'
): LevelContext {
  const group = new THREE.Group();
  group.name = 'HotelLevel';
  scene.add(group);

  const colliders: ColliderBox[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const mats: HotelMaterialLibrary = createHotelMaterialLibrary();

  // Track extra textures/materials created directly in this module for clean dispose()
  const extraTextures: THREE.Texture[] = [];
  const extraMaterials: THREE.Material[] = [];

  const trackTex = <T extends THREE.Texture>(t: T): T => {
    extraTextures.push(t);
    return t;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    extraMaterials.push(m);
    return m;
  };

  // Shared accent materials
  const poolWaterMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0e4f5c,
      emissive: 0x083440,
      emissiveIntensity: 0.55,
      roughness: 0.08,
      metalness: 0.35,
      transparent: true,
      opacity: 0.82,
    })
  );
  const poolRimLightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x4de6f5,
      emissive: 0x26cce0,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    })
  );
  const fireExtMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb81f1a,
      roughness: 0.28,
      metalness: 0.45,
    })
  );
  const towelMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6e2d8,
      roughness: 0.88,
      metalness: 0.02,
    })
  );
  const vanPaintMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2f3632,
      roughness: 0.46,
      metalness: 0.38,
    })
  );
  const palletWoodMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x7c6142,
      roughness: 0.86,
      metalness: 0.04,
    })
  );
  const paintLineMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd4ccb0,
      roughness: 0.78,
      metalness: 0.02,
    })
  );
  const hazardBumpMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: trackTex(createHazardStripeTexture(false)),
      roughness: 0.65,
      metalness: 0.1,
    })
  );
  const barrierArmMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: trackTex(createHazardStripeTexture(true)),
      roughness: 0.42,
      metalness: 0.2,
    })
  );
  const glowConeMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffdfa8,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const exitTex = trackTex(createGreenExitTexture());
  const exitSignMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: exitTex,
      emissiveMap: exitTex,
      emissive: new THREE.Color(0x28ff78),
      emissiveIntensity: 2.2,
      roughness: 0.25,
    })
  );
  const artMats = [0, 1, 2, 3, 4, 5].map((v) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        map: trackTex(createWallArtTexture(v)),
        roughness: 0.52,
        metalness: 0.08,
      })
    )
  );
  const lampShadeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4e3be,
      emissive: 0xffd28a,
      emissiveIntensity: 1.35,
      roughness: 0.6,
    })
  );

  const CEIL_H = 3.85;
  const ATRIUM_H = 6.8;
  const FACADE_H = 7.6;
  const EXT_T = 0.36;
  const INT_T = 0.24;

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    options?: {
      tileSize?: number;
      collide?: boolean;
      shootable?: boolean;
      castShadow?: boolean;
      receiveShadow?: boolean;
      tag?: string;
      rotY?: number;
      rotX?: number;
      rotZ?: number;
    }
  ): THREE.Mesh => {
    const tileSize = options?.tileSize ?? 2.6;
    const mesh = new THREE.Mesh(createTiledBox(w, h, d, tileSize), material);
    mesh.position.set(x, y, z);
    if (options?.rotX) mesh.rotation.x = options.rotX;
    if (options?.rotY) mesh.rotation.y = options.rotY;
    if (options?.rotZ) mesh.rotation.z = options.rotZ;
    mesh.castShadow = options?.castShadow ?? true;
    mesh.receiveShadow = options?.receiveShadow ?? true;
    mesh.userData.material =
      material === mats.woodPanel || material === palletWoodMat
        ? 'wood'
        : material === mats.darkMetal ||
            material === mats.brassTrim ||
            material === mats.carPaintDark ||
            material === mats.carPaintSilver ||
            material === vanPaintMat
          ? 'metal'
          : 'concrete';
    group.add(mesh);

    if (options?.shootable !== false) {
      shootableMeshes.push(mesh);
    }

    if (options?.collide !== false) {
      mesh.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(mesh);
      colliders.push({ box, tag: options?.tag });
    }
    return mesh;
  };

  const addWallX = (
    x1: number,
    x2: number,
    z: number,
    thickness: number,
    y1: number,
    y2: number,
    material: THREE.Material,
    tileSize = 2.6,
    tag = 'wall',
    collide = true
  ): THREE.Mesh => {
    const w = Math.abs(x2 - x1);
    const h = Math.abs(y2 - y1);
    return addBox(w, h, thickness, (x1 + x2) * 0.5, (y1 + y2) * 0.5, z, material, {
      tileSize,
      tag,
      collide,
    });
  };

  const addWallZ = (
    z1: number,
    z2: number,
    x: number,
    thickness: number,
    y1: number,
    y2: number,
    material: THREE.Material,
    tileSize = 2.6,
    tag = 'wall',
    collide = true
  ): THREE.Mesh => {
    const d = Math.abs(z2 - z1);
    const h = Math.abs(y2 - y1);
    return addBox(thickness, h, d, x, (y1 + y2) * 0.5, (z1 + z2) * 0.5, material, {
      tileSize,
      tag,
      collide,
    });
  };

  // ==========================================================================
  // 1. FLOORS, OUTDOOR ASPHALT, POOL DECK, LOADING ALLEY & INDOOR CEILINGS
  //    Compound Footprint: 64m x 56m (X: -32..+32, Z: -24..+32)
  // ==========================================================================

  // South Courtyard & Expanded SW/SE Parking Lot Wet Asphalt (X: -32..+32, Z: +5.8..+32.0)
  addBox(64.4, 0.2, 26.4, 0, -0.1, 18.9, mats.wetAsphalt, {
    tileSize: 4.0,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'asphalt-south',
  });
  // West Loading Dock & Service Alleyway Asphalt (X: -32..-22, Z: -24.0..+5.8)
  addBox(10.2, 0.2, 30.0, -27.0, -0.1, -9.1, mats.wetAsphalt, {
    tileSize: 4.0,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'asphalt-west-alley',
  });

  // Outdoor Brushed Concrete Sidewalk Apron along hotel front (X: -22..+20, Z: +3.0..+5.8)
  addBox(42.2, 0.22, 2.85, -1.0, -0.09, 4.42, mats.sidewalkConcrete, {
    tileSize: 2.6,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'sidewalk',
  });
  addBox(42.0, 0.05, 0.14, -1.0, 0.025, 5.84, mats.sidewalkConcrete, {
    tileSize: 1.8,
    collide: false,
    shootable: false,
    castShadow: false,
    receiveShadow: true,
  });

  // East Pool & Patio Stone Deck (X: +20..+32, Z: -24..+11.5) — cut around pool basin (X: 23.0..29.5, Z: -13.5..+0.5)
  // West poolside walkway (X: +20.0..+23.0, Z: -24.0..+11.5)
  addBox(3.0, 0.22, 35.6, 21.5, -0.09, -6.2, mats.sidewalkConcrete, {
    tileSize: 2.4,
    collide: false,
    castShadow: false,
    receiveShadow: true,
  });
  // East poolside walkway (X: +29.5..+32.0, Z: -24.0..+11.5)
  addBox(2.6, 0.22, 35.6, 30.8, -0.09, -6.2, mats.sidewalkConcrete, {
    tileSize: 2.4,
    collide: false,
    castShadow: false,
    receiveShadow: true,
  });
  // North cabana patio slab (X: +23.0..+29.5, Z: -24.0..-13.5)
  addBox(6.5, 0.22, 10.6, 26.25, -0.09, -18.75, mats.sidewalkConcrete, {
    tileSize: 2.4,
    collide: false,
    castShadow: false,
    receiveShadow: true,
  });
  // South patio deck slab (X: +23.0..+29.5, Z: +0.5..+11.5)
  addBox(6.5, 0.22, 11.1, 26.25, -0.09, 6.0, mats.sidewalkConcrete, {
    tileSize: 2.4,
    collide: false,
    castShadow: false,
    receiveShadow: true,
  });

  // Indoor Floor Zones (flush at Y = 0, Hotel footprint X: -22..+20, Z: -24..+3)
  // Grand Lobby marble floor (X: -8.0..+6.0, Z: -7.5..+3.0)
  addBox(14.0, 0.2, 10.6, -1.0, -0.1, -2.25, mats.lobbyMarble, {
    tileSize: 3.0,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'lobby-floor',
  });
  // East Lounge / Bar Wing hardwood/marble blend floor (X: +6.0..+20.0, Z: -7.5..+3.0)
  addBox(14.0, 0.2, 10.6, 13.0, -0.1, -2.25, mats.woodPanel, {
    tileSize: 2.4,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'lounge-floor',
  });
  // West Wing + Suite 101 carpet floor (X: -22.0..-8.0, Z: -7.5..+3.0)
  addBox(14.0, 0.2, 10.6, -15.0, -0.1, -2.25, mats.hallwayCarpet, {
    tileSize: 2.8,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'carpet-west',
  });
  // Main Guest Corridor + North Wing (Conference, Suites 102 & 103) carpet floor (X: -22..+20, Z: -24.0..-7.5)
  addBox(42.2, 0.2, 16.6, -1.0, -0.1, -15.75, mats.hallwayCarpet, {
    tileSize: 2.8,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'carpet-north',
  });

  // Indoor Ceiling Slabs (leaving the Grand Lobby X: -8..+6, Z: -7.5..+3.0 open up to ATRIUM_H = 6.8m!)
  // West indoor ceiling (X: -22..-8, Z: -7.5..+3.0)
  addBox(14.2, 0.28, 10.6, -15.0, CEIL_H + 0.14, -2.25, mats.ceilingPlaster, {
    tileSize: 3.4,
    collide: false,
    tag: 'ceiling-w',
  });
  // East Lounge ceiling (X: +6..+20, Z: -7.5..+3.0)
  addBox(14.2, 0.28, 10.6, 13.0, CEIL_H + 0.14, -2.25, mats.ceilingPlaster, {
    tileSize: 3.4,
    collide: false,
    tag: 'ceiling-e',
  });
  // North Corridor & North Wing ceiling (X: -22..+20, Z: -24.0..-7.5)
  addBox(42.2, 0.28, 16.6, -1.0, CEIL_H + 0.14, -15.75, mats.ceilingPlaster, {
    tileSize: 3.4,
    collide: false,
    tag: 'ceiling-n',
  });
  // Grand Lobby High Atrium Ceiling (X: -8.0..+6.0, Z: -7.5..+3.0 at Y = ATRIUM_H)
  addBox(14.4, 0.28, 10.8, -1.0, ATRIUM_H + 0.14, -2.25, mats.ceilingPlaster, {
    tileSize: 3.4,
    collide: false,
    tag: 'ceiling-atrium',
  });

  // Upper Hotel Roof / Parapet Cap at Y = FACADE_H for skyline silhouette
  addBox(42.6, 0.34, 27.4, -1.0, FACADE_H + 0.17, -10.5, mats.hotelStucco, {
    tileSize: 3.6,
    collide: false,
    shootable: false,
    castShadow: true,
    receiveShadow: true,
  });

  // ==========================================================================
  // 2. COMPOUND PERIMETER BRICK/CONCRETE & IRON SECURITY WALLS (64m x 56m)
  // ==========================================================================
  const addPerimeterSecurityWallX = (x1: number, x2: number, z: number): void => {
    const len = Math.abs(x2 - x1);
    const xm = (x1 + x2) * 0.5;
    addBox(len, 1.2, 0.36, xm, 0.6, z, mats.sidewalkConcrete, {
      tileSize: 2.6,
      tag: 'perimeter-wall',
    });
    addBox(len + 0.06, 0.1, 0.44, xm, 1.24, z, mats.sidewalkConcrete, {
      tileSize: 2.0,
      collide: false,
    });
    addBox(len, 0.08, 0.08, xm, 2.95, z, mats.darkMetal, { collide: false });
    addBox(len, 0.06, 0.06, xm, 2.08, z, mats.darkMetal, { collide: false });
    const pillars = Math.max(2, Math.round(len / 5.0));
    for (let i = 0; i <= pillars; i++) {
      const px = x1 + ((x2 - x1) * i) / pillars;
      addBox(0.42, 3.1, 0.46, px, 1.55, z, mats.hotelStucco, {
        tileSize: 2.0,
        collide: false,
      });
    }
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(Math.min(x1, x2), 0, z - 0.26),
        new THREE.Vector3(Math.max(x1, x2), 3.5, z + 0.26)
      ),
      tag: 'perimeter-fence',
    });
  };

  const addPerimeterSecurityWallZ = (z1: number, z2: number, x: number): void => {
    const len = Math.abs(z2 - z1);
    const zm = (z1 + z2) * 0.5;
    addBox(0.36, 1.2, len, x, 0.6, zm, mats.sidewalkConcrete, {
      tileSize: 2.6,
      tag: 'perimeter-wall',
    });
    addBox(0.44, 0.1, len + 0.06, x, 1.24, zm, mats.sidewalkConcrete, {
      tileSize: 2.0,
      collide: false,
    });
    addBox(0.08, 0.08, len, x, 2.95, zm, mats.darkMetal, { collide: false });
    addBox(0.06, 0.06, len, x, 2.08, zm, mats.darkMetal, { collide: false });
    const pillars = Math.max(2, Math.round(len / 5.0));
    for (let i = 0; i <= pillars; i++) {
      const pz = z1 + ((z2 - z1) * i) / pillars;
      addBox(0.46, 3.1, 0.42, x, 1.55, pz, mats.hotelStucco, {
        tileSize: 2.0,
        collide: false,
      });
    }
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(x - 0.26, 0, Math.min(z1, z2)),
        new THREE.Vector3(x + 0.26, 3.5, Math.max(z1, z2))
      ),
      tag: 'perimeter-fence',
    });
  };

  // Enclose entire 64m x 56m compound (X: -32..+32, Z: -24..+32)
  addPerimeterSecurityWallX(-32.0, 32.0, 32.0);
  addPerimeterSecurityWallZ(-24.0, 32.0, -32.0);
  addPerimeterSecurityWallZ(-24.0, 32.0, 32.0);
  addPerimeterSecurityWallX(-32.0, -22.0, -24.0);
  addPerimeterSecurityWallX(20.0, 32.0, -24.0);

  // ==========================================================================
  // 3. HOTEL EXTERIOR BUILDING SHELL, OPEN WINDOWS, PORTE-COCHÈRE & SIGN
  // ==========================================================================

  // North Exterior Wall (X: -22..+20, Z = -24.0)
  addWallX(-22.0, 20.0, -24.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-north');

  // West Exterior Wall (X = -22.0, Z: -24..+3) with Loading Alley Side Entry (Z: -9.5..-7.5)
  addWallZ(-24.0, -9.5, -22.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-west-n');
  addWallZ(-9.5, -7.5, -22.0, EXT_T, 2.55, FACADE_H, mats.hotelStucco, 3.0, 'hotel-west-door-top');
  addWallZ(-7.5, 3.0, -22.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-west-s');
  // Side entry metal frame
  addBox(0.42, 2.58, 0.12, -22.0, 1.29, -9.52, mats.darkMetal, { collide: false });
  addBox(0.42, 2.58, 0.12, -22.0, 1.29, -7.48, mats.darkMetal, { collide: false });
  addBox(0.42, 0.12, 2.16, -22.0, 2.56, -8.5, mats.darkMetal, { collide: false });

  // East Exterior Wall (X = +20.0, Z: -24..+3) with:
  //   - Poolside North Flank Door: Z [-16.5..-14.5] (2.0m wide)
  //   - Lounge-to-Pool Patio Double Doorway: Z [-3.2..-0.6] (2.6m wide)
  addWallZ(-24.0, -16.5, 20.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-east-n');
  addWallZ(-16.5, -14.5, 20.0, EXT_T, 2.55, FACADE_H, mats.hotelStucco, 3.0, 'hotel-east-flank-top');
  addWallZ(-14.5, -3.2, 20.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-east-mid');
  addWallZ(-3.2, -0.6, 20.0, EXT_T, 2.7, FACADE_H, mats.hotelStucco, 3.0, 'hotel-east-patio-top');
  addWallZ(-0.6, 3.0, 20.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-east-s');
  // Patio & flank door trim
  addBox(0.44, 2.72, 0.14, 20.0, 1.36, -3.22, mats.brassTrim, { collide: false });
  addBox(0.44, 2.72, 0.14, 20.0, 1.36, -0.58, mats.brassTrim, { collide: false });
  addBox(0.46, 0.14, 2.78, 20.0, 2.7, -1.9, mats.brassTrim, { collide: false });
  addBox(0.42, 2.58, 0.12, 20.0, 1.29, -16.52, mats.darkMetal, { collide: false });
  addBox(0.42, 2.58, 0.12, 20.0, 1.29, -14.48, mats.darkMetal, { collide: false });
  addBox(0.42, 0.12, 2.16, 20.0, 2.56, -15.5, mats.darkMetal, { collide: false });

  // South Hotel Facade at Z = +3.0 (X: -22..+20)
  addWallX(-22.0, -17.2, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');
  addWallX(-17.2, -15.2, 3.0, EXT_T, 2.55, FACADE_H, mats.hotelStucco, 3.0, 'facade-lintel');
  addWallX(-15.2, -12.8, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Suite 101 open window (X: -12.8..-9.6)
  addWallX(-12.8, -9.6, 3.0, EXT_T, 0, 0.95, mats.hotelStucco, 3.0, 'win-sill-101');
  addWallX(-12.8, -9.6, 3.0, EXT_T, 2.45, FACADE_H, mats.hotelStucco, 3.0, 'win-top-101');

  addWallX(-9.6, -2.0, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');
  // Main Lobby wide double entrance lintel (X: -2.0..+2.0)
  addWallX(-2.0, 2.0, 3.0, EXT_T, 2.75, FACADE_H, mats.hotelStucco, 3.0, 'facade-entry-top');
  addWallX(2.0, 8.0, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Lounge West open window (X: +8.0..+11.2)
  addWallX(8.0, 11.2, 3.0, EXT_T, 0, 0.95, mats.hotelStucco, 3.0, 'win-sill-lounge-w');
  addWallX(8.0, 11.2, 3.0, EXT_T, 2.45, FACADE_H, mats.hotelStucco, 3.0, 'win-top-lounge-w');

  addWallX(11.2, 14.6, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Lounge East open window (X: +14.6..+17.8)
  addWallX(14.6, 17.8, 3.0, EXT_T, 0, 0.95, mats.hotelStucco, 3.0, 'win-sill-lounge-e');
  addWallX(14.6, 17.8, 3.0, EXT_T, 2.45, FACADE_H, mats.hotelStucco, 3.0, 'win-top-lounge-e');

  addWallX(17.8, 20.0, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Window frames & mullions on south facade
  const facadeWindows: Array<[number, number]> = [
    [-12.8, -9.6],
    [8.0, 11.2],
    [14.6, 17.8],
  ];
  for (const [wx1, wx2] of facadeWindows) {
    const wc = (wx1 + wx2) * 0.5;
    const ww = wx2 - wx1;
    addBox(ww + 0.18, 0.1, 0.48, wc, 0.96, 3.02, mats.sidewalkConcrete, { collide: false });
    addBox(ww + 0.08, 0.08, 0.42, wc, 2.44, 3.0, mats.darkMetal, { collide: false });
    addBox(0.08, 1.5, 0.42, wx1 + 0.04, 1.7, 3.0, mats.darkMetal, { collide: false });
    addBox(0.08, 1.5, 0.42, wx2 - 0.04, 1.7, 3.0, mats.darkMetal, { collide: false });
    addBox(0.05, 1.48, 0.1, wc, 1.7, 3.0, mats.darkMetal, { collide: false });
  }

  // Decorative 2nd-story facade window bays (Y: 4.5..6.4)
  for (const fx of [-17.5, -11.2, 9.6, 16.2]) {
    addBox(2.9, 1.85, 0.14, fx, 5.5, 3.22, mats.darkMetal, {
      collide: false,
      shootable: false,
    });
    addBox(2.65, 1.62, 0.08, fx, 5.5, 3.28, mats.glassTinted, {
      collide: false,
      shootable: false,
    });
  }

  // Main Lobby Entrance Framing & Propped-Open Double Doors
  addBox(0.14, 2.78, 0.44, -2.02, 1.39, 3.0, mats.darkMetal, { collide: false });
  addBox(0.14, 2.78, 0.44, 2.02, 1.39, 3.0, mats.darkMetal, { collide: false });
  addBox(4.2, 0.16, 0.46, 0, 2.76, 3.0, mats.brassTrim, { collide: false });
  addBox(0.07, 2.65, 1.05, -2.1, 1.325, 2.42, mats.woodPanel, { collide: false });
  addBox(0.07, 2.65, 1.05, 2.1, 1.325, 2.42, mats.woodPanel, { collide: false });

  // West Service Entrance Metal Frame
  addBox(0.12, 2.58, 0.42, -17.22, 1.29, 3.0, mats.darkMetal, { collide: false });
  addBox(0.12, 2.58, 0.42, -15.18, 1.29, 3.0, mats.darkMetal, { collide: false });
  addBox(2.16, 0.12, 0.42, -16.2, 2.56, 3.0, mats.darkMetal, { collide: false });

  // PORTE-COCHÈRE COVERED ENTRANCE AWNING (X: -5.4..+5.4, Z: +3.0..+8.4)
  addBox(10.8, 0.48, 5.5, 0, 3.92, 5.75, mats.darkMetal, {
    tileSize: 2.2,
    collide: false,
    tag: 'porte-cochere-roof',
  });
  addBox(10.9, 0.09, 0.08, 0, 3.72, 8.52, mats.brassTrim, { collide: false, shootable: false });
  addBox(10.9, 0.09, 0.08, 0, 4.14, 8.52, mats.brassTrim, { collide: false, shootable: false });
  for (const cx of [-4.6, 4.6]) {
    addBox(0.66, 3.7, 0.66, cx, 1.85, 8.0, mats.hotelStucco, {
      tileSize: 2.0,
      tag: 'awning-column',
    });
    addBox(0.8, 0.28, 0.8, cx, 0.14, 8.0, mats.sidewalkConcrete, { collide: false });
    addBox(0.76, 0.16, 0.76, cx, 3.62, 8.0, mats.brassTrim, { collide: false });
  }

  // BACKLIT "DREADVIEW HOTEL" FACADE SIGN
  const signTex = trackTex(createHotelSignTexture());
  const signFaceMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: new THREE.Color(0xffcc7a),
      emissiveIntensity: 1.55,
      roughness: 0.32,
      metalness: 0.2,
    })
  );
  addBox(8.6, 2.08, 0.34, 0, 5.6, 3.32, mats.darkMetal, {
    collide: false,
    shootable: false,
  });
  const signFace = new THREE.Mesh(new THREE.PlaneGeometry(8.35, 1.9), signFaceMat);
  signFace.position.set(0, 5.6, 3.5);
  group.add(signFace);

  // ==========================================================================
  // 4. EXPANDED OUTDOOR ZONE A: EAST POOL & PATIO DECK (X: +20..+32, Z: -24..+11.5)
  // ==========================================================================

  // Recessed Tiled Swimming Pool Basin (X: +23.0..+29.5, Z: -13.5..+0.5)
  // Pool tiled floor at Y = -0.95
  addBox(6.6, 0.12, 14.1, 26.25, -0.95, -6.5, mats.bathTile, {
    tileSize: 1.4,
    collide: false,
    castShadow: false,
    receiveShadow: true,
  });
  // Pool tiled inner walls (Y: -0.95..0.0)
  addBox(0.14, 0.96, 14.0, 23.07, -0.47, -6.5, mats.bathTile, { tileSize: 1.4, collide: false });
  addBox(0.14, 0.96, 14.0, 29.43, -0.47, -6.5, mats.bathTile, { tileSize: 1.4, collide: false });
  addBox(6.5, 0.96, 0.14, 26.25, -0.47, -13.43, mats.bathTile, { tileSize: 1.4, collide: false });
  addBox(6.5, 0.96, 0.14, 26.25, -0.47, 0.43, mats.bathTile, { tileSize: 1.4, collide: false });

  // Stone coping border around pool edge (Y = 0.03)
  addBox(0.36, 0.06, 14.5, 22.88, 0.03, -6.5, mats.sidewalkConcrete, { collide: false });
  addBox(0.36, 0.06, 14.5, 29.62, 0.03, -6.5, mats.sidewalkConcrete, { collide: false });
  addBox(7.0, 0.06, 0.36, 26.25, 0.03, -13.62, mats.sidewalkConcrete, { collide: false });
  addBox(7.0, 0.06, 0.36, 26.25, 0.03, 0.62, mats.sidewalkConcrete, { collide: false });

  // Subtle reflective teal-dark water surface (Y = -0.14)
  const poolWaterMesh = new THREE.Mesh(new THREE.PlaneGeometry(6.35, 13.85), poolWaterMat);
  poolWaterMesh.rotation.x = -Math.PI * 0.5;
  poolWaterMesh.position.set(26.25, -0.14, -6.5);
  poolWaterMesh.receiveShadow = true;
  group.add(poolWaterMesh);

  // Underwater glowing cyan/teal rim light strips along West & East pool walls
  for (const rz of [-11.0, -6.5, -2.0]) {
    addBox(0.06, 0.12, 1.6, 23.16, -0.44, rz, poolRimLightMat, {
      collide: false,
      shootable: false,
      castShadow: false,
    });
    addBox(0.06, 0.12, 1.6, 29.34, -0.44, rz, poolRimLightMat, {
      collide: false,
      shootable: false,
      castShadow: false,
    });
  }
  // Stainless steel pool ladder on SW corner of basin
  for (const lz of [-0.6, -1.25]) {
    addBox(0.04, 0.82, 0.04, 23.02, 0.36, lz, mats.brassTrim, { collide: false });
    addBox(0.38, 0.04, 0.04, 23.2, 0.76, lz, mats.brassTrim, { collide: false });
  }

  // Pool Basin Low Collider (prevents player/bots walking into recessed water; keeps sightlines 100% open!)
  colliders.push({
    box: new THREE.Box3(new THREE.Vector3(23.0, 0, -13.5), new THREE.Vector3(29.5, 0.9, 0.5)),
    tag: 'pool-basin',
  });

  // North Cabana Pergola Cover (X: +22.2..+30.2, Z: -22.2..-17.0)
  const pergolaCols: Array<[number, number]> = [
    [22.4, -22.0],
    [30.0, -22.0],
    [22.4, -17.2],
    [30.0, -17.2],
  ];
  for (const [px, pz] of pergolaCols) {
    addBox(0.24, 3.05, 0.24, px, 1.525, pz, mats.darkMetal, { tag: 'cabana-post' });
  }
  addBox(8.0, 0.18, 0.22, 26.2, 3.05, -22.0, mats.woodPanel, { collide: false });
  addBox(8.0, 0.18, 0.22, 26.2, 3.05, -17.2, mats.woodPanel, { collide: false });
  for (let i = 0; i < 9; i++) {
    const bx = 22.6 + i * 0.9;
    addBox(0.12, 0.14, 5.2, bx, 3.16, -19.6, mats.woodPanel, { collide: false });
  }

  // Helper for Pool Lounge Chair
  const addPoolLounger = (lx: number, lz: number, rotY = 0): void => {
    const isRot = Math.abs(Math.sin(rotY)) > 0.5;
    const w = isRot ? 1.85 : 0.78;
    const d = isRot ? 0.78 : 1.85;
    addBox(w, 0.16, d, lx, 0.26, lz, mats.darkMetal, { collide: false });
    addBox(w - 0.08, 0.12, d - 0.08, lx, 0.39, lz, towelMat, {
      collide: false,
      tag: 'pool-lounger',
    });
    // Raised backrest
    if (isRot) {
      addBox(0.55, 0.36, d - 0.1, lx - 0.65, 0.56, lz, towelMat, {
        rotZ: 0.42,
        collide: false,
      });
    } else {
      addBox(w - 0.1, 0.36, 0.55, lx, 0.56, lz - 0.65, towelMat, {
        rotX: 0.42,
        collide: false,
      });
    }
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(lx - w * 0.5, 0, lz - d * 0.5),
        new THREE.Vector3(lx + w * 0.5, 0.65, lz + d * 0.5)
      ),
      tag: 'pool-lounger',
    });
  };

  // Cabana loungers + south deck loungers
  addPoolLounger(24.6, -19.8, 0);
  addPoolLounger(27.8, -19.8, 0);
  addPoolLounger(25.2, 4.6, 0);
  addPoolLounger(28.4, 4.6, 0);

  // Outdoor Patio Bar & Towel Station (X: +20.6..+22.1, Z: +4.6..+9.0)
  addBox(1.15, 1.04, 3.8, 21.35, 0.52, 6.8, mats.woodPanel, {
    tileSize: 1.5,
    tag: 'patio-bar',
  });
  addBox(1.3, 0.08, 3.95, 21.35, 1.06, 6.8, mats.lobbyMarble, { collide: false });
  // Patio bar awning overhang
  addBox(1.85, 0.12, 4.2, 21.25, 2.75, 6.8, mats.darkMetal, { collide: false });
  // Stacked folded white towels on south end of patio bar
  for (let t = 0; t < 4; t++) {
    addBox(0.42, 0.08, 0.52, 21.3, 1.14 + t * 0.085, 8.1, towelMat, { collide: false });
  }
  // 3 bar stools along east side of patio bar
  for (const sz of [5.5, 6.6, 7.7]) {
    addBox(0.34, 0.72, 0.34, 22.35, 0.36, sz, mats.darkMetal, { collide: false });
    addBox(0.38, 0.08, 0.38, 22.35, 0.74, sz, mats.sofaFabric, { collide: false });
  }

  // Glass & Metal Pool Perimeter Fence along Z = +11.5 (wide 3.8m open gate at X: +24.0..+27.8)
  const addPoolGlassFenceX = (x1: number, x2: number, z: number): void => {
    const len = Math.abs(x2 - x1);
    const xm = (x1 + x2) * 0.5;
    addBox(len, 0.14, 0.16, xm, 0.07, z, mats.sidewalkConcrete, { collide: false });
    addBox(len, 1.38, 0.05, xm, 0.84, z, mats.glassTinted, { collide: false });
    addBox(len, 0.06, 0.08, xm, 1.56, z, mats.darkMetal, { collide: false });
    const posts = Math.max(2, Math.round(len / 2.2));
    for (let i = 0; i <= posts; i++) {
      const px = x1 + ((x2 - x1) * i) / posts;
      addBox(0.08, 1.62, 0.08, px, 0.81, z, mats.darkMetal, { collide: false });
    }
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(Math.min(x1, x2), 0, z - 0.12),
        new THREE.Vector3(Math.max(x1, x2), 1.65, z + 0.12)
      ),
      tag: 'pool-fence',
    });
  };
  addPoolGlassFenceX(20.0, 24.0, 11.5);
  addPoolGlassFenceX(27.8, 32.0, 11.5);

  // ==========================================================================
  // 5. EXPANDED OUTDOOR ZONE B: WEST LOADING DOCK & SERVICE ALLEYWAY
  //    (X: -32..-22, Z: -24..+10)
  // ==========================================================================

  // Raised Concrete Loading Dock Apron (X: -24.6..-22.0, Z: -20.5..-12.5, H = 0.88m)
  addBox(2.6, 0.88, 8.0, -23.3, 0.44, -16.5, mats.sidewalkConcrete, {
    tileSize: 2.0,
    tag: 'loading-dock-apron',
  });
  // Rubber dock bumpers along west face of apron
  for (const bz of [-19.4, -16.5, -13.6]) {
    addBox(0.18, 0.42, 0.36, -24.68, 0.66, bz, mats.darkMetal, { collide: false });
  }
  // Roll-up steel service bay door on West hotel wall above dock (Z: -18.2..-14.6)
  addBox(0.14, 2.7, 3.6, -22.22, 2.24, -16.4, mats.darkMetal, {
    tileSize: 1.4,
    collide: false,
  });
  for (let slat = 0; slat < 8; slat++) {
    addBox(0.04, 0.04, 3.54, -22.3, 1.05 + slat * 0.34, -16.4, mats.brassTrim, {
      collide: false,
      shootable: false,
    });
  }
  // Dock overhead steel canopy
  addBox(3.0, 0.16, 8.4, -23.5, 4.1, -16.5, mats.darkMetal, { collide: false });

  // Exterior Conduit Pipes running vertically & horizontally along West hotel wall
  for (const pz of [-21.6, -11.2, -4.5, 1.2]) {
    addBox(0.12, 6.8, 0.12, -22.26, 3.4, pz, mats.darkMetal, { collide: false, shootable: false });
  }
  addBox(0.12, 0.12, 25.0, -22.26, 3.85, -10.5, mats.darkMetal, { collide: false, shootable: false });
  addBox(0.1, 0.1, 25.0, -22.26, 4.18, -10.5, mats.darkMetal, { collide: false, shootable: false });

  // Commercial Dumpsters in Loading Alley
  const addDumpster = (dx: number, dz: number, rotY = 0): void => {
    const isRot = Math.abs(Math.sin(rotY)) > 0.5;
    const w = isRot ? 1.35 : 2.15;
    const d = isRot ? 2.15 : 1.35;
    addBox(w, 1.28, d, dx, 0.64, dz, mats.darkMetal, {
      tileSize: 1.6,
      tag: 'dumpster',
    });
    // Slanted lid
    addBox(w + 0.08, 0.1, d + 0.08, dx, 1.32, dz, mats.darkMetal, { collide: false });
  };
  addDumpster(-30.5, -18.5, Math.PI * 0.5);
  addDumpster(-30.5, -10.5, Math.PI * 0.5);
  addDumpster(-23.8, 5.2, 0);

  // Stacked Wooden Cargo Pallets & Crates (Tactical Alley Cover)
  const addPalletStack = (px: number, pz: number, layers: number): void => {
    const h = layers * 0.18;
    for (let i = 0; i < layers; i++) {
      addBox(1.3, 0.14, 1.2, px, 0.07 + i * 0.18, pz, palletWoodMat, {
        tileSize: 1.2,
        collide: false,
      });
    }
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(px - 0.65, 0, pz - 0.6),
        new THREE.Vector3(px + 0.65, h + 0.05, pz + 0.6)
      ),
      tag: 'pallet-stack',
    });
  };
  addPalletStack(-26.8, -13.5, 4);
  addPalletStack(-29.8, -3.2, 5);
  addPalletStack(-25.2, -1.8, 3);
  addBox(1.15, 1.02, 1.15, -26.8, 1.24, -13.5, mats.woodPanel, { tag: 'cargo-crate' });

  // ==========================================================================
  // 6. EXPANDED OUTDOOR ZONE C: SW PARKING LOT, GUARD SHACK, VEHICLES & LAMPS
  // ==========================================================================

  // Walk-In / Windowed Security Guard Shack (X: -25.0..-20.2, Z: +21.5..+25.5)
  // North wall (Z = +21.5) with 2.0m walk-in doorway (X: -23.6..-21.6)
  addWallX(-25.0, -23.6, 21.5, 0.22, 0, 2.95, mats.hotelStucco, 2.0, 'guard-shack-nw');
  addWallX(-23.6, -21.6, 21.5, 0.22, 2.45, 2.95, mats.hotelStucco, 2.0, 'guard-shack-door-top');
  addWallX(-21.6, -20.2, 21.5, 0.22, 0, 2.95, mats.hotelStucco, 2.0, 'guard-shack-ne');
  // East observation window wall (X = -20.2, Z: +21.5..+25.5)
  addWallZ(21.5, 25.5, -20.2, 0.22, 0, 1.05, mats.hotelStucco, 2.0, 'guard-shack-esill');
  addWallZ(21.5, 25.5, -20.2, 0.22, 2.25, 2.95, mats.hotelStucco, 2.0, 'guard-shack-etop');
  addBox(0.06, 1.18, 3.6, -20.2, 1.65, 23.5, mats.glassTinted, { collide: false, shootable: false });
  // South & West walls (windowed on South too)
  addWallX(-25.0, -20.2, 25.5, 0.22, 0, 1.05, mats.hotelStucco, 2.0, 'guard-shack-ssill');
  addWallX(-25.0, -20.2, 25.5, 0.22, 2.25, 2.95, mats.hotelStucco, 2.0, 'guard-shack-stop');
  addBox(4.4, 1.18, 0.06, -22.6, 1.65, 25.5, mats.glassTinted, { collide: false, shootable: false });
  addWallZ(21.5, 25.5, -25.0, 0.22, 0, 2.95, mats.hotelStucco, 2.0, 'guard-shack-w');
  // Guard Shack Roof Overhang & Concrete Floor Slab
  addBox(5.6, 0.24, 4.8, -22.6, 3.05, 23.5, mats.darkMetal, { collide: false });
  addBox(4.6, 0.06, 3.8, -22.6, 0.03, 23.5, mats.sidewalkConcrete, {
    collide: false,
    castShadow: false,
  });
  // Security Desk & Dual Glowing CCTV Monitors inside Guard Shack (along south wall Z = +24.8)
  addBox(3.4, 0.82, 0.68, -22.6, 0.41, 24.85, mats.woodPanel, { tag: 'guard-desk' });
  const cctvTex1 = trackTex(createCctvScreenTexture('CAM-01 GATE'));
  const cctvTex2 = trackTex(createCctvScreenTexture('CAM-02 LOBBY'));
  const cctvMat1 = trackMat(
    new THREE.MeshStandardMaterial({
      map: cctvTex1,
      emissiveMap: cctvTex1,
      emissive: new THREE.Color(0x64f0d0),
      emissiveIntensity: 1.3,
      roughness: 0.2,
    })
  );
  const cctvMat2 = trackMat(
    new THREE.MeshStandardMaterial({
      map: cctvTex2,
      emissiveMap: cctvTex2,
      emissive: new THREE.Color(0x64f0d0),
      emissiveIntensity: 1.3,
      roughness: 0.2,
    })
  );
  for (const [idx, mx] of [
    [0, -23.3],
    [1, -22.0],
  ] as const) {
    addBox(0.58, 0.38, 0.05, mx, 1.12, 24.95, mats.darkMetal, { collide: false });
    addBox(0.14, 0.14, 0.12, mx, 0.89, 24.95, mats.darkMetal, { collide: false });
    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.52, 0.32),
      idx === 0 ? cctvMat1 : cctvMat2
    );
    screen.position.set(mx, 1.12, 24.91);
    screen.rotation.y = Math.PI;
    group.add(screen);
  }

  // Motorized Barrier Gate Pedestal & Raised Striped Arm (X: -19.2..-13.8, Z = +23.5)
  addBox(0.52, 1.12, 0.52, -19.3, 0.56, 23.5, hazardBumpMat, { tag: 'barrier-box' });
  // Angled raised arm (rotZ = 0.48 rad -> clears ground cleanly for movement)
  addBox(5.2, 0.12, 0.08, -16.9, 2.18, 23.5, barrierArmMat, {
    rotZ: 0.48,
    collide: false,
  });

  // Speed Bump across Main Arrival Drive (X: -12.0..+12.0, Z = +23.5, visual non-blocking)
  addBox(24.0, 0.07, 0.52, 0, 0.035, 23.5, hazardBumpMat, {
    tileSize: 1.4,
    collide: false,
    shootable: false,
    castShadow: false,
  });

  // Painted Parking Bay Lines & Concrete Wheel Stops in SW & SE Parking Lots
  for (let i = 0; i < 6; i++) {
    const px = -29.5 + i * 3.4;
    addBox(0.1, 0.015, 5.0, px, 0.008, 14.5, paintLineMat, {
      collide: false,
      shootable: false,
      castShadow: false,
    });
    if (i < 5) {
      addBox(1.8, 0.14, 0.22, px + 1.7, 0.07, 12.2, mats.sidewalkConcrete, { collide: false });
    }
  }
  for (let i = 0; i < 5; i++) {
    const px = 11.0 + i * 3.6;
    addBox(0.1, 0.015, 5.2, px, 0.008, 26.5, paintLineMat, {
      collide: false,
      shootable: false,
      castShadow: false,
    });
    if (i < 4) {
      addBox(1.8, 0.14, 0.22, px + 1.8, 0.07, 29.0, mats.sidewalkConcrete, { collide: false });
    }
  }

  // Storm Drain Grates recessed in asphalt
  for (const [gx, gz] of [
    [-12.0, 7.2],
    [12.0, 7.2],
    [-26.5, 19.5],
    [18.5, 16.5],
  ]) {
    addBox(0.85, 0.02, 0.85, gx, 0.01, gz, mats.darkMetal, {
      collide: false,
      shootable: false,
      castShadow: false,
    });
  }

  // Cover Vehicles Helper (SUV, Sedan, or Tactical Box Van)
  const addParkedVehicle = (
    cx: number,
    cz: number,
    kind: 'suv' | 'sedan' | 'van',
    bodyMat: THREE.Material,
    facingDir: 1 | -1
  ): void => {
    const len = kind === 'van' ? 5.1 : kind === 'suv' ? 4.4 : 4.25;
    const wid = kind === 'van' ? 2.04 : kind === 'suv' ? 1.92 : 1.82;
    const lowerH = kind === 'van' ? 1.02 : kind === 'suv' ? 0.86 : 0.72;
    const cabinH = kind === 'van' ? 0.96 : kind === 'suv' ? 0.68 : 0.56;
    const cabinLen = kind === 'van' ? 3.85 : kind === 'suv' ? 2.55 : 2.05;
    const cabinOffX = -facingDir * (kind === 'van' ? 0.42 : kind === 'suv' ? 0.25 : 0.12);

    addBox(len, lowerH, wid, cx, 0.28 + lowerH * 0.5, cz, bodyMat, {
      collide: false,
      tag: 'vehicle-body',
    });
    addBox(cabinLen, cabinH, wid - 0.14, cx + cabinOffX, 0.28 + lowerH + cabinH * 0.5, cz, bodyMat, {
      collide: false,
    });
    // Tinted windshield / cabin windows
    const glassLen = kind === 'van' ? 1.35 : cabinLen + 0.04;
    const glassOffX = kind === 'van' ? facingDir * 0.95 : cabinOffX;
    addBox(
      glassLen,
      cabinH - 0.14,
      wid - 0.1,
      cx + glassOffX,
      0.28 + lowerH + cabinH * 0.48,
      cz,
      mats.glassTinted,
      { collide: false, shootable: false }
    );
    // Roof rack for tactical van
    if (kind === 'van') {
      addBox(3.4, 0.07, wid - 0.3, cx + cabinOffX, 0.28 + lowerH + cabinH + 0.08, cz, mats.darkMetal, {
        collide: false,
      });
    }
    // Bumpers
    addBox(0.22, 0.32, wid + 0.04, cx + facingDir * (len * 0.5 + 0.02), 0.36, cz, mats.darkMetal, {
      collide: false,
    });
    addBox(0.22, 0.32, wid + 0.04, cx - facingDir * (len * 0.5 + 0.02), 0.36, cz, mats.darkMetal, {
      collide: false,
    });

    const wheelGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.25, 14);
    wheelGeo.rotateX(Math.PI * 0.5);
    for (const wx of [-len * 0.32, len * 0.32]) {
      for (const wz of [-wid * 0.48, wid * 0.48]) {
        const w = new THREE.Mesh(wheelGeo, mats.darkMetal);
        w.position.set(cx + wx, 0.35, cz + wz);
        w.castShadow = true;
        w.receiveShadow = true;
        group.add(w);
      }
    }

    const headMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff2d2,
        emissive: 0xffdf9a,
        emissiveIntensity: 1.6,
        roughness: 0.2,
      })
    );
    const tailMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xcc1818,
        emissive: 0xff1e1e,
        emissiveIntensity: 1.4,
        roughness: 0.25,
      })
    );
    for (const lz of [-wid * 0.34, wid * 0.34]) {
      addBox(0.06, 0.16, 0.32, cx + facingDir * (len * 0.5 + 0.01), 0.76, cz + lz, headMat, {
        collide: false,
        shootable: false,
      });
      addBox(0.06, 0.14, 0.34, cx - facingDir * (len * 0.5 + 0.01), 0.78, cz + lz, tailMat, {
        collide: false,
        shootable: false,
      });
    }

    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(cx - len * 0.5 - 0.1, 0, cz - wid * 0.5 - 0.06),
        new THREE.Vector3(cx + len * 0.5 + 0.1, 0.28 + lowerH + cabinH, cz + wid * 0.5 + 0.06)
      ),
      tag: `vehicle-${kind}`,
    });
  };

  // 4 Tactical Cover Vehicles (Original SUV + Sedan + New Tactical Van + New Dark Sedan)
  addParkedVehicle(-8.6, 12.2, 'suv', mats.carPaintDark, 1);
  addParkedVehicle(9.6, 13.0, 'sedan', mats.carPaintSilver, -1);
  addParkedVehicle(-15.4, 18.2, 'van', vanPaintMat, 1);
  addParkedVehicle(15.2, 22.0, 'sedan', mats.carPaintDark, -1);

  // Overhead Streetlamp Poles with Volumetric Glow Cones
  const streetlampCones: THREE.Mesh[] = [];
  const streetlampBulbs: THREE.MeshStandardMaterial[] = [];
  const lampConeGeo = new THREE.ConeGeometry(2.6, 5.2, 16, 1, true);
  const addStreetlamp = (sx: number, sz: number, armDirX: number): void => {
    addBox(0.24, 5.4, 0.24, sx, 2.7, sz, mats.darkMetal, { tag: 'streetlamp' });
    addBox(0.46, 0.36, 0.46, sx, 0.18, sz, mats.sidewalkConcrete, { collide: false });
    // Horizontal luminaire arm
    addBox(1.35, 0.1, 0.12, sx + armDirX * 0.65, 5.32, sz, mats.darkMetal, { collide: false });
    const headX = sx + armDirX * 1.25;
    addBox(0.46, 0.12, 0.28, headX, 5.28, sz, mats.darkMetal, { collide: false });
    const bMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffe8be,
        emissive: 0xffd28c,
        emissiveIntensity: 2.6,
        roughness: 0.2,
      })
    );
    streetlampBulbs.push(bMat);
    addBox(0.36, 0.06, 0.22, headX, 5.2, sz, bMat, { collide: false, shootable: false });

    const cone = new THREE.Mesh(lampConeGeo, glowConeMat);
    cone.position.set(headX, 2.58, sz);
    group.add(cone);
    streetlampCones.push(cone);
  };

  addStreetlamp(-29.5, 29.0, 1);
  addStreetlamp(-11.0, 29.5, 1);
  addStreetlamp(11.0, 29.5, -1);
  addStreetlamp(29.5, 29.0, -1);
  addStreetlamp(-29.5, 11.0, 1);
  addStreetlamp(29.5, 15.0, -1);

  // Concrete Planters (populated with wind-swaying shrubs via AtmosphericLife)
  const addPlanter = (px: number, pz: number, w: number, d: number): void => {
    addBox(w, 0.72, d, px, 0.36, pz, mats.sidewalkConcrete, {
      tileSize: 1.6,
      tag: 'planter',
    });
    addBox(w + 0.1, 0.09, d + 0.1, px, 0.74, pz, mats.sidewalkConcrete, {
      tileSize: 1.4,
      collide: false,
    });
    addBox(w - 0.18, 0.08, d - 0.18, px, 0.73, pz, mats.wetAsphalt, {
      tileSize: 1.0,
      collide: false,
      shootable: false,
    });
  };
  addPlanter(-8.8, 4.7, 2.6, 0.95);
  addPlanter(8.6, 4.7, 2.6, 0.95);
  addPlanter(-15.0, 28.5, 2.8, 1.2);
  addPlanter(22.5, 18.2, 2.6, 1.15);

  // Brass Bellhop Luggage Cart near porte-cochère (+3.3, 5.1)
  addBox(1.15, 0.12, 0.7, 3.3, 0.16, 5.1, mats.brassTrim, { collide: false });
  addBox(0.05, 1.55, 0.05, 2.8, 0.92, 4.82, mats.brassTrim, { collide: false });
  addBox(0.05, 1.55, 0.05, 3.8, 0.92, 4.82, mats.brassTrim, { collide: false });
  addBox(1.06, 0.05, 0.05, 3.3, 1.68, 4.82, mats.brassTrim, { collide: false });
  addBox(0.62, 0.44, 0.44, 3.15, 0.44, 5.12, mats.sofaFabric, { tag: 'luggage-cart' });
  addBox(0.45, 0.34, 0.36, 3.55, 0.39, 5.12, mats.woodPanel, { collide: false });

  // ==========================================================================
  // 7. INDOOR GRAND LOBBY, VISUAL OVERLOOK MEZZANINE & CHANDELIER
  //    (X: -8.0..+6.0, Z: -7.5..+3.0, Atrium Height 6.8m)
  // ==========================================================================

  // Lobby West Wall (X = -8.0): solid -4.4..+3.0, 2.0m doorway -6.4..-4.4, solid -7.5..-6.4
  addWallZ(-4.4, 3.0, -8.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-west');
  addWallZ(-6.4, -4.4, -8.0, INT_T, 2.6, CEIL_H, mats.hotelWall, 2.6, 'lobby-west-lintel');
  addWallZ(-7.5, -6.4, -8.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-west');
  // Upper atrium West wall (3.85..6.8)
  addWallZ(-7.5, 3.0, -8.0, INT_T, CEIL_H, ATRIUM_H, mats.hotelWall, 2.6, 'atrium-w', false);

  // Lobby East Wall (X = +6.0): solid -7.5..-1.6, 2.8m Lounge Archway -1.6..+1.2, solid +1.2..+3.0
  addWallZ(-7.5, -1.6, 6.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-east-n');
  addWallZ(-1.6, 1.2, 6.0, INT_T, 2.8, CEIL_H, mats.hotelWall, 2.6, 'lobby-lounge-arch-top');
  addWallZ(1.2, 3.0, 6.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-east-s');
  // Lounge archway walnut/brass trim
  addBox(0.32, 2.8, 0.14, 6.0, 1.4, -1.6, mats.woodPanel, { collide: false });
  addBox(0.32, 2.8, 0.14, 6.0, 1.4, 1.2, mats.woodPanel, { collide: false });
  addBox(0.36, 0.14, 2.94, 6.0, 2.8, -0.2, mats.brassTrim, { collide: false });
  // Upper atrium East wall (3.85..6.8)
  addWallZ(-7.5, 3.0, 6.0, INT_T, CEIL_H, ATRIUM_H, mats.hotelWall, 2.6, 'atrium-e', false);

  // Lobby North Wall (Z = -7.5) with grand 3.6m archway into Main Corridor (X: -2.6..+1.0)
  addWallX(-8.0, -2.6, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-north-w');
  addWallX(-2.6, 1.0, -7.5, INT_T, 2.85, CEIL_H, mats.hotelWall, 2.6, 'lobby-arch-top');
  addWallX(1.0, 6.0, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-north-e');
  addWallX(-8.0, 6.0, -7.5, INT_T, CEIL_H, ATRIUM_H, mats.hotelWall, 2.6, 'atrium-n', false);
  addBox(0.14, 2.85, 0.34, -2.6, 1.425, -7.5, mats.woodPanel, { collide: false });
  addBox(0.14, 2.85, 0.34, 1.0, 1.425, -7.5, mats.woodPanel, { collide: false });
  addBox(3.74, 0.14, 0.36, -0.8, 2.86, -7.5, mats.brassTrim, { collide: false });

  // GRAND LOBBY OVERLOOK MEZZANINE / BALCONY (Visual 2nd-Level Catwalk at Y = 3.85m)
  // Cantilevered North, West & East balcony walkways (non-blocking overhead architecture)
  addBox(13.8, 0.24, 1.5, -1.0, 3.85, -6.65, mats.woodPanel, { collide: false });
  addBox(1.5, 0.24, 9.0, -7.15, 3.85, -1.5, mats.woodPanel, { collide: false });
  addBox(1.5, 0.24, 9.0, 5.15, 3.85, -1.5, mats.woodPanel, { collide: false });
  // Brass fascia edge along mezzanine slab
  addBox(11.0, 0.1, 0.08, -1.0, 3.85, -5.88, mats.brassTrim, { collide: false, shootable: false });
  addBox(0.08, 0.1, 8.8, -6.38, 3.85, -1.5, mats.brassTrim, { collide: false, shootable: false });
  addBox(0.08, 0.1, 8.8, 4.38, 3.85, -1.5, mats.brassTrim, { collide: false, shootable: false });
  // Mezzanine Glass Balustrade & Brass Top Rail (Y: 3.97..4.95)
  addBox(10.8, 0.88, 0.05, -1.0, 4.44, -5.92, mats.glassTinted, { collide: false, shootable: false });
  addBox(10.9, 0.06, 0.09, -1.0, 4.92, -5.92, mats.brassTrim, { collide: false, shootable: false });
  addBox(0.05, 0.88, 8.6, -6.42, 4.44, -1.5, mats.glassTinted, { collide: false, shootable: false });
  addBox(0.09, 0.06, 8.7, -6.42, 4.92, -1.5, mats.brassTrim, { collide: false, shootable: false });
  addBox(0.05, 0.88, 8.6, 4.42, 4.44, -1.5, mats.glassTinted, { collide: false, shootable: false });
  addBox(0.09, 0.06, 8.7, 4.42, 4.92, -1.5, mats.brassTrim, { collide: false, shootable: false });
  // Mezzanine Brass Rail Posts
  for (const bx of [-6.4, -3.7, -1.0, 1.7, 4.4]) {
    addBox(0.08, 0.98, 0.08, bx, 4.45, -5.92, mats.brassTrim, { collide: false, shootable: false });
  }
  for (const bz of [-3.2, -0.5, 2.2]) {
    addBox(0.08, 0.98, 0.08, -6.42, 4.45, bz, mats.brassTrim, { collide: false, shootable: false });
    addBox(0.08, 0.98, 0.08, 4.42, 4.45, bz, mats.brassTrim, { collide: false, shootable: false });
  }
  // Upper Mezzanine Arched Overlook Windows on North Atrium Wall (Y: 4.5..6.2)
  for (const ax of [-4.6, -1.0, 2.6]) {
    addBox(2.2, 1.65, 0.12, ax, 5.4, -7.34, mats.darkMetal, { collide: false, shootable: false });
    addBox(1.96, 1.42, 0.06, ax, 5.4, -7.28, mats.glassTinted, { collide: false, shootable: false });
    addBox(2.3, 0.1, 0.16, ax, 6.22, -7.32, mats.brassTrim, { collide: false, shootable: false });
  }

  // Hanging Grand Brass & Warm-Glow Tiered Chandelier (center of lobby atrium at (-1.0, 5.2, -2.2))
  addBox(0.08, 1.6, 0.08, -1.0, 6.0, -2.2, mats.brassTrim, { collide: false, shootable: false });
  const chandRing1 = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.055, 8, 24), mats.brassTrim);
  chandRing1.rotation.x = Math.PI * 0.5;
  chandRing1.position.set(-1.0, 5.15, -2.2);
  group.add(chandRing1);
  const chandRing2 = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.045, 8, 20), mats.brassTrim);
  chandRing2.rotation.x = Math.PI * 0.5;
  chandRing2.position.set(-1.0, 4.72, -2.2);
  group.add(chandRing2);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    addBox(0.08, 0.18, 0.08, -1.0 + Math.cos(a) * 1.15, 5.28, -2.2 + Math.sin(a) * 1.15, lampShadeMat, {
      collide: false,
      shootable: false,
    });
  }

  // 4 Grand Lobby Structural Columns rising up to Mezzanine
  const lobbyCols: Array<[number, number]> = [
    [-5.2, -0.4],
    [3.0, -0.4],
    [-5.2, -5.2],
    [3.0, -5.2],
  ];
  for (const [cx, cz] of lobbyCols) {
    addBox(0.54, CEIL_H, 0.54, cx, CEIL_H * 0.5, cz, mats.hotelWall, {
      tileSize: 2.2,
      tag: 'lobby-column',
    });
    addBox(0.66, 0.2, 0.66, cx, 0.1, cz, mats.woodPanel, { collide: false });
    addBox(0.62, 0.12, 0.62, cx, CEIL_H - 0.06, cz, mats.brassTrim, { collide: false });
  }

  // L-Shaped Mahogany & Marble Reception Counter (NE Lobby — clear of East Lounge Archway!)
  addBox(3.6, 1.06, 0.66, 3.4, 0.53, -4.4, mats.woodPanel, {
    tileSize: 1.6,
    tag: 'reception-desk',
  });
  addBox(3.74, 0.08, 0.8, 3.4, 1.08, -4.4, mats.lobbyMarble, { collide: false });
  addBox(0.62, 1.06, 2.2, 1.6, 0.53, -5.8, mats.woodPanel, {
    tileSize: 1.6,
    tag: 'reception-return',
  });
  addBox(0.74, 0.08, 2.28, 1.6, 1.08, -5.8, mats.lobbyMarble, { collide: false });
  for (const mx of [2.8, 4.2]) {
    addBox(0.46, 0.32, 0.05, mx, 1.32, -4.45, mats.darkMetal, { collide: false });
    addBox(0.14, 0.14, 0.12, mx, 1.16, -4.45, mats.darkMetal, { collide: false });
  }
  addBox(2.8, 1.7, 0.18, 3.6, 1.75, -7.28, mats.woodPanel, { collide: false });

  // Lobby Seating Cover (West Lobby)
  addBox(0.95, 0.44, 2.25, -6.7, 0.22, -2.5, mats.sofaFabric, { tag: 'lobby-sofa' });
  addBox(0.24, 0.86, 2.25, -7.08, 0.43, -2.5, mats.sofaFabric, { collide: false });
  addBox(0.85, 0.44, 1.45, -4.8, 0.22, -2.5, mats.lobbyMarble, { tag: 'coffee-table' });

  // ==========================================================================
  // 8. NEW GROUND-FLOOR LOUNGE / BAR WING (X: +6.0..+20.0, Z: -7.5..+3.0)
  // ==========================================================================

  // North Wall of Lounge (Z = -7.5) with wide 2.6m doorway into Main Corridor (X: +11.0..+13.6)
  addWallX(6.0, 11.0, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lounge-north-w');
  addWallX(11.0, 13.6, -7.5, INT_T, 2.65, CEIL_H, mats.hotelWall, 2.6, 'lounge-door-top');
  addWallX(13.6, 20.0, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lounge-north-e');
  addBox(0.12, 2.65, 0.32, 11.0, 1.325, -7.5, mats.woodPanel, { collide: false });
  addBox(0.12, 2.65, 0.32, 13.6, 1.325, -7.5, mats.woodPanel, { collide: false });
  addBox(2.74, 0.12, 0.34, 12.3, 2.66, -7.5, mats.brassTrim, { collide: false });

  // Mahogany Cocktail Bar Counter (NE Lounge: X +14.6..+19.0, Z = -5.4)
  addBox(4.4, 1.08, 0.72, 16.8, 0.54, -5.4, mats.woodPanel, {
    tileSize: 1.5,
    tag: 'lounge-bar-counter',
  });
  addBox(4.56, 0.08, 0.88, 16.8, 1.1, -5.4, mats.lobbyMarble, { collide: false });
  // Bar return on west end
  addBox(0.68, 1.08, 1.6, 14.6, 0.54, -6.4, mats.woodPanel, { tag: 'lounge-bar-return' });
  // Back-bar shelving & backlit mirror cabinet on Z = -7.25
  addBox(4.2, 2.35, 0.28, 17.0, 1.45, -7.22, mats.woodPanel, { collide: false });
  addBox(3.8, 1.25, 0.06, 17.0, 1.85, -7.06, mats.glassTinted, { collide: false, shootable: false });
  for (let b = 0; b < 10; b++) {
    addBox(0.08, 0.28, 0.08, 15.3 + b * 0.36, 1.42, -7.0, mats.brassTrim, {
      collide: false,
      shootable: false,
    });
  }
  // 4 Bar Stools along south side of bar
  for (const bx of [15.4, 16.35, 17.3, 18.25]) {
    addBox(0.36, 0.74, 0.36, bx, 0.37, -4.55, mats.darkMetal, { collide: false });
    addBox(0.4, 0.08, 0.4, bx, 0.76, -4.55, mats.sofaFabric, { collide: false });
  }

  // Lounge Seating Booths & Low Cocktail Tables (CQB cover)
  // West Lounge Sofa + Table
  addBox(2.4, 0.44, 0.9, 8.8, 0.22, -5.8, mats.sofaFabric, { tag: 'lounge-booth-1' });
  addBox(2.4, 0.92, 0.24, 8.8, 0.46, -6.18, mats.sofaFabric, { collide: false });
  addBox(1.5, 0.58, 0.85, 8.8, 0.29, -4.4, mats.woodPanel, { tag: 'lounge-table-1' });
  // South Lounge Cocktail Tables
  addBox(1.4, 0.72, 1.1, 10.2, 0.36, 0.8, mats.woodPanel, { tag: 'lounge-table-2' });
  addBox(1.4, 0.72, 1.1, 15.8, 0.36, 0.9, mats.woodPanel, { tag: 'lounge-table-3' });

  // ==========================================================================
  // 9. GUEST SUITES (101, 102, 103), EXECUTIVE CONFERENCE ROOM & SERVICE WING
  // ==========================================================================

  const addGuestDoor = (
    doorCenterX: number,
    wallZ: number,
    label: string,
    plaqueOffsetX: number,
    plaqueFaceDir: 1 | -1
  ): void => {
    addBox(0.1, 2.55, 0.3, doorCenterX - 1.0, 1.275, wallZ, mats.woodPanel, { collide: false });
    addBox(0.1, 2.55, 0.3, doorCenterX + 1.0, 1.275, wallZ, mats.woodPanel, { collide: false });
    addBox(2.12, 0.12, 0.32, doorCenterX, 2.56, wallZ, mats.woodPanel, { collide: false });
    addBox(0.06, 2.48, 0.96, doorCenterX + 0.96, 1.24, wallZ - plaqueFaceDir * 0.56, mats.woodPanel, {
      collide: false,
    });
    addBox(0.12, 0.04, 0.14, doorCenterX + 0.96, 1.05, wallZ - plaqueFaceDir * 0.9, mats.brassTrim, {
      collide: false,
      shootable: false,
    });

    const pTex = trackTex(createRoomPlaqueTexture(label));
    const pMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: pTex,
        roughness: 0.35,
        metalness: 0.5,
      })
    );
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.17), pMat);
    plaque.position.set(doorCenterX + plaqueOffsetX, 1.72, wallZ + plaqueFaceDir * 0.135);
    if (plaqueFaceDir < 0) plaque.rotation.y = Math.PI;
    group.add(plaque);
  };

  const addHotelBed = (cx: number, cz: number, rotY = 0): void => {
    const isRot = Math.abs(Math.sin(rotY)) > 0.5;
    const w = isRot ? 2.15 : 1.75;
    const d = isRot ? 1.75 : 2.15;
    addBox(w, 0.28, d, cx, 0.14, cz, mats.woodPanel, { collide: false });
    addBox(w - 0.06, 0.34, d - 0.06, cx, 0.45, cz, mats.bedFabric, {
      tileSize: 1.4,
      collide: false,
    });
    if (isRot) {
      const hDir = Math.sin(rotY) > 0 ? -1 : 1;
      addBox(0.14, 1.18, d + 0.06, cx + hDir * (w * 0.5 + 0.04), 0.59, cz, mats.woodPanel, {
        collide: false,
      });
    } else {
      addBox(w + 0.06, 1.18, 0.14, cx, 0.59, cz - d * 0.5 - 0.04, mats.woodPanel, {
        collide: false,
      });
    }
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(cx - w * 0.5, 0, cz - d * 0.5),
        new THREE.Vector3(cx + w * 0.5, 0.7, cz + d * 0.5)
      ),
      tag: 'hotel-bed',
    });
  };

  // --- SUITE 101 (SW Enterable Suite: X -14.5..-8.0, Z -4.0..+3.0) ---
  addWallZ(-4.0, 3.0, -14.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's101-west');
  addWallX(-14.5, -11.2, -4.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's101-north-w');
  addWallX(-11.2, -9.2, -4.0, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's101-door-top');
  addWallX(-9.2, -8.0, -4.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's101-north-e');
  addGuestDoor(-10.2, -4.0, '101', 1.35, -1);

  addBox(2.4, 0.03, 2.1, -13.25, 0.015, -2.9, mats.bathTile, {
    tileSize: 1.4,
    collide: false,
    castShadow: false,
  });
  addWallZ(-4.0, -2.6, -12.0, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's101-bath-e');
  addWallX(-14.5, -13.2, -1.8, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's101-bath-s');
  addBox(0.55, 0.85, 1.0, -14.1, 0.425, -3.1, mats.lobbyMarble, { tag: 'vanity' });
  addHotelBed(-13.2, 0.7, Math.PI * 0.5);
  addBox(0.68, 0.78, 1.6, -8.5, 0.39, -0.4, mats.woodPanel, { tileSize: 1.4, tag: 'suite-desk' });

  // --- MAIN CORRIDOR NORTH WALL (Z = -11.0, X: -14.5..+20.0) ---
  //   - Conference Room Doorway: X [-10.5..-8.5] (2.0m)
  //   - Suite 102 Doorway: X [+1.8..+3.8] (2.0m)
  //   - Suite 103 Doorway: X [+13.0..+15.0] (2.0m)
  addWallX(-14.5, -10.5, -11.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'corr-n-1');
  addWallX(-10.5, -8.5, -11.0, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 'conf-door-top');
  addWallX(-8.5, 1.8, -11.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'corr-n-2');
  addWallX(1.8, 3.8, -11.0, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's102-door-top');
  addWallX(3.8, 13.0, -11.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'corr-n-3');
  addWallX(13.0, 15.0, -11.0, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's103-door-top');
  addWallX(15.0, 20.0, -11.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'corr-n-4');
  addGuestDoor(-9.5, -11.0, 'CONF', 1.4, 1);
  addGuestDoor(2.8, -11.0, '102', -1.4, 1);
  addGuestDoor(14.0, -11.0, '103', -1.4, 1);

  // --- NEW EXECUTIVE CONFERENCE ROOM (X: -14.5..-2.5, Z: -24.0..-11.0) ---
  // West wall (X = -14.5) with 2.0m flank doorway into West Service Wing (Z: -17.5..-15.5)
  addWallZ(-24.0, -17.5, -14.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'conf-west-n');
  addWallZ(-17.5, -15.5, -14.5, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 'conf-west-top');
  addWallZ(-15.5, -11.0, -14.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'conf-west-s');
  // East wall separating Conference Room & Suite 102 (X = -2.5) with 2.0m connecting doorway (Z: -20.5..-18.5)
  addWallZ(-24.0, -20.5, -2.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'conf-east-n');
  addWallZ(-20.5, -18.5, -2.5, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 'conf-east-top');
  addWallZ(-18.5, -11.0, -2.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'conf-east-s');

  // Long Mahogany Conference Table (X: -11.0..-6.0, Z = -17.4) + Credenza + Presentation Board
  addBox(5.0, 0.78, 1.5, -8.5, 0.39, -17.4, mats.woodPanel, {
    tileSize: 1.8,
    tag: 'conference-table',
  });
  // Conference chairs around table (non-blocking visual detail tucked under rim)
  for (const cx of [-10.2, -9.1, -7.9, -6.8]) {
    addBox(0.52, 0.92, 0.5, cx, 0.46, -16.45, mats.sofaFabric, { collide: false });
    addBox(0.52, 0.92, 0.5, cx, 0.46, -18.35, mats.sofaFabric, { collide: false });
  }
  // North wall presentation screen & sideboard credenza
  addBox(3.8, 1.55, 0.08, -8.5, 1.95, -23.72, mats.darkMetal, { collide: false });
  addBox(3.6, 1.38, 0.04, -8.5, 1.95, -23.66, towelMat, { collide: false, shootable: false });
  addBox(3.2, 0.82, 0.65, -8.5, 0.41, -23.3, mats.woodPanel, { tag: 'conf-credenza' });

  // --- SUITE 102 (North-Central Suite: X: -2.5..+8.5, Z: -24.0..-11.0) ---
  // East wall separating Suite 102 & Suite 103 (X = +8.5) with 2.0m connecting doorway (Z: -20.5..-18.5)
  addWallZ(-24.0, -20.5, 8.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's102-east-n');
  addWallZ(-20.5, -18.5, 8.5, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's102-east-top');
  addWallZ(-18.5, -11.0, 8.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's102-east-s');

  // Suite 102 Tiled Bathroom Alcove (NW corner: X -2.5..+0.5, Z -14.2..-11.0)
  addBox(2.9, 0.03, 3.1, -1.0, 0.015, -12.6, mats.bathTile, {
    tileSize: 1.4,
    collide: false,
    castShadow: false,
  });
  addWallZ(-14.2, -12.6, 0.5, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's102-bath-e');
  addWallX(-2.5, -1.0, -14.2, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's102-bath-n');
  addBox(0.55, 0.85, 1.1, -2.05, 0.425, -12.6, mats.lobbyMarble, { tag: 'vanity' });
  // Suite 102 Furnishings
  addHotelBed(6.6, -14.4, -Math.PI * 0.5);
  addBox(0.68, 0.78, 1.8, -1.9, 0.39, -16.4, mats.woodPanel, { tag: 'suite-desk' });
  addBox(2.1, 0.82, 0.9, 3.0, 0.41, -23.0, mats.sofaFabric, { tag: 's102-sofa' });

  // --- SUITE 103 & POOLSIDE REAR FLANK (X: +8.5..+20.0, Z: -24.0..-11.0) ---
  // Tiled Bathroom Alcove (SW corner: X +8.5..+11.4, Z -14.2..-11.0)
  addBox(2.8, 0.03, 3.1, 9.95, 0.015, -12.6, mats.bathTile, {
    tileSize: 1.4,
    collide: false,
    castShadow: false,
  });
  addWallZ(-14.2, -12.6, 11.4, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's103-bath-e');
  addWallX(8.5, 10.0, -14.2, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's103-bath-n');
  addBox(0.55, 0.85, 1.1, 8.95, 0.425, -12.6, mats.lobbyMarble, { tag: 'vanity' });
  // Suite 103 Furnishings (clear of Poolside North Flank Door at X = +20, Z = -16.5..-14.5)
  addHotelBed(14.6, -22.2, 0);
  addBox(1.8, 0.78, 0.68, 17.8, 0.39, -11.6, mats.woodPanel, { tag: 'suite-desk' });
  addBox(0.9, 0.78, 0.9, 10.0, 0.39, -22.2, mats.sofaFabric, { tag: 'suite-chair' });

  // --- WEST SERVICE WING & STAIRWELL FLANK (X: -22.0..-14.5, Z: -24.0..+3.0) ---
  addBox(3.2, 1.25, 4.4, -20.2, 0.625, -21.4, mats.sidewalkConcrete, {
    tileSize: 1.8,
    tag: 'stair-landing',
  });
  for (let s = 0; s < 6; s++) {
    addBox(1.8, 0.2, 0.34, -19.6, 0.1 + s * 0.2, -19.0 + s * 0.34, mats.sidewalkConcrete, {
      collide: false,
    });
  }
  addBox(0.06, 0.06, 2.4, -18.75, 1.35, -18.0, mats.darkMetal, { collide: false });
  addBox(1.2, 1.05, 0.78, -20.0, 0.525, -4.6, mats.darkMetal, { tag: 'laundry-cart' });
  addBox(0.9, 0.85, 0.9, -20.8, 0.425, -0.8, mats.woodPanel, { tag: 'utility-crate' });

  // ==========================================================================
  // 10. FINE INTERIOR DETAIL PROPS (ARTWORK, EXTINGUISHERS, HVAC, TROLLEY,
  //     POTTED PLANTERS, TRASH BINS, LUGGAGE BAGS, DESK LAMPS, GREEN EXIT SIGNS)
  // ==========================================================================

  // 1. Framed Gallery Paintings & Wall Art (Gold Brass & Dark Walnut Frames)
  const addWallArt = (
    x: number,
    y: number,
    z: number,
    rotY: number,
    variant: number,
    w = 1.18,
    h = 0.88,
    goldFrame = true
  ): void => {
    const frame = new THREE.Group();
    frame.position.set(x, y, z);
    frame.rotation.y = rotY;
    const outer = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, 0.05),
      goldFrame ? mats.brassTrim : mats.woodPanel
    );
    frame.add(outer);
    const canvasMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w - 0.12, h - 0.12),
      artMats[variant % artMats.length]
    );
    canvasMesh.position.z = 0.028;
    frame.add(canvasMesh);
    group.add(frame);
  };
  // Corridor gallery paintings
  addWallArt(-5.4, 1.95, -10.84, 0, 0);
  addWallArt(-1.2, 1.95, -10.84, 0, 1);
  addWallArt(7.6, 1.95, -10.84, 0, 2);
  addWallArt(10.8, 1.95, -10.84, 0, 3);
  // Grand Lobby large gold-framed masterpieces
  addWallArt(-7.84, 2.05, -2.5, Math.PI * 0.5, 4, 1.65, 1.15, true);
  addWallArt(-5.3, 2.1, -7.34, 0, 3, 1.5, 1.05, true);
  addWallArt(5.84, 2.05, -4.6, -Math.PI * 0.5, 0, 1.45, 1.0, true);
  // East Lounge / Bar art
  addWallArt(8.4, 1.95, -7.34, 0, 1, 1.55, 1.08, true);
  addWallArt(6.16, 1.95, -4.4, Math.PI * 0.5, 4, 1.35, 0.96, false);
  // Executive Conference Room art
  addWallArt(-14.34, 1.95, -20.6, Math.PI * 0.5, 2, 1.5, 1.05, true);
  addWallArt(-2.66, 1.95, -15.0, -Math.PI * 0.5, 0, 1.45, 1.0, true);
  // Guest Suites 101, 102, 103 paintings above beds & desks
  addWallArt(-14.34, 1.95, 0.7, Math.PI * 0.5, 5, 1.35, 0.95, false); // Suite 101 above bed
  addWallArt(8.34, 1.95, -14.4, -Math.PI * 0.5, 3, 1.45, 1.0, true); // Suite 102 above bed
  addWallArt(3.0, 1.95, -23.82, 0, 1, 1.55, 1.05, true); // Suite 102 north sofa wall
  addWallArt(14.6, 1.95, -23.82, 0, 4, 1.45, 1.0, true); // Suite 103 above bed
  addWallArt(19.82, 1.95, -19.5, -Math.PI * 0.5, 5, 1.35, 0.95, false); // Suite 103 east wall

  // 1B. Sculpted LatheGeometry Decorative Ceramic / Porcelain Vases
  const hVaseAmphoraGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.085, 0.0),
      new THREE.Vector2(0.068, 0.055),
      new THREE.Vector2(0.155, 0.21),
      new THREE.Vector2(0.14, 0.34),
      new THREE.Vector2(0.062, 0.44),
      new THREE.Vector2(0.092, 0.52),
      new THREE.Vector2(0.074, 0.53),
    ],
    14
  );
  const hVaseUrnGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.105, 0.0),
      new THREE.Vector2(0.065, 0.08),
      new THREE.Vector2(0.185, 0.27),
      new THREE.Vector2(0.175, 0.43),
      new THREE.Vector2(0.105, 0.55),
      new THREE.Vector2(0.135, 0.61),
      new THREE.Vector2(0.112, 0.62),
    ],
    14
  );
  const hVaseBottleGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.115, 0.0),
      new THREE.Vector2(0.145, 0.14),
      new THREE.Vector2(0.125, 0.26),
      new THREE.Vector2(0.046, 0.36),
      new THREE.Vector2(0.046, 0.49),
      new THREE.Vector2(0.06, 0.51),
    ],
    14
  );
  const hVaseGeos = [hVaseAmphoraGeo, hVaseUrnGeo, hVaseBottleGeo];
  const hVaseMats = [
    trackMat(new THREE.MeshStandardMaterial({ color: 0xf2ece0, roughness: 0.14, metalness: 0.08 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x1d3f75, roughness: 0.14, metalness: 0.14 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x7ca290, roughness: 0.18, metalness: 0.08 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xb05a34, roughness: 0.28, metalness: 0.1 })),
  ];
  const addHotelVase = (x: number, y: number, z: number, style: number, scale = 1.0): void => {
    const m = new THREE.Mesh(
      hVaseGeos[style % hVaseGeos.length],
      hVaseMats[style % hVaseMats.length]
    );
    m.position.set(x, y, z);
    m.scale.setScalar(scale);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  };

  // Grand Lobby marble pedestals + vases flanking North Archway & on Reception/Coffee Table
  for (const [px, pz, st] of [
    [-3.15, -6.95, 1],
    [1.45, -6.95, 0],
  ] as const) {
    addBox(0.5, 0.92, 0.5, px, 0.46, pz, mats.lobbyMarble, { collide: false });
    addBox(0.56, 0.05, 0.56, px, 0.94, pz, mats.brassTrim, { collide: false });
    addHotelVase(px, 0.96, pz, st, 1.05);
  }
  addHotelVase(2.05, 1.12, -4.4, 2, 0.72); // Reception counter
  addHotelVase(-4.8, 0.44, -2.95, 0, 0.68); // Lobby coffee table
  // East Lounge Bar & Cocktail Tables
  addHotelVase(14.95, 1.14, -5.4, 1, 0.74);
  addHotelVase(18.65, 1.14, -5.4, 3, 0.68);
  addHotelVase(10.2, 0.72, 0.8, 2, 0.62);
  // Conference Room Credenza & Table Centerpiece
  addHotelVase(-7.2, 0.82, -23.3, 1, 0.85);
  addHotelVase(-8.5, 0.78, -17.4, 0, 0.72);
  // Main Corridor Console Vase
  addHotelVase(-4.2, 0.85, -10.55, 3, 0.88);
  // Guest Suites Desk / Nightstand Vases
  addHotelVase(-8.5, 0.78, 0.1, 2, 0.64); // Suite 101 desk
  addHotelVase(-1.9, 0.78, -15.85, 0, 0.66); // Suite 102 desk
  addHotelVase(17.2, 0.78, -11.6, 1, 0.66); // Suite 103 desk

  // 1C. Plush Woven Area Rugs (Grand Lobby, Lounge, Conference, Suites 101-103)
  const rugRedMat = trackMat(
    new THREE.MeshStandardMaterial({ map: trackTex(createHotelRugTexture(false)), roughness: 0.92 })
  );
  const rugNavyMat = trackMat(
    new THREE.MeshStandardMaterial({ map: trackTex(createHotelRugTexture(true)), roughness: 0.92 })
  );
  const addAreaRug = (x: number, z: number, w: number, d: number, navy = false): void => {
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(w, d), navy ? rugNavyMat : rugRedMat);
    rug.rotation.x = -Math.PI * 0.5;
    rug.position.set(x, 0.015, z);
    rug.receiveShadow = true;
    group.add(rug);
  };
  addAreaRug(-5.6, -2.5, 3.8, 4.2, false); // Grand Lobby seating
  addAreaRug(8.8, -4.8, 3.6, 3.4, true); // East Lounge seating
  addAreaRug(-8.5, -17.4, 6.4, 3.6, true); // Conference Room under table
  addAreaRug(-11.4, 0.6, 3.4, 3.2, false); // Suite 101
  addAreaRug(4.8, -14.4, 3.8, 3.4, true); // Suite 102
  addAreaRug(14.6, -20.2, 3.8, 3.4, false); // Suite 103

  // 1D. Bedside Nightstands + Warm Lamps, Tall Brass Floor Lamps & Flatscreen TV Consoles
  const addNightstand = (x: number, z: number): void => {
    addBox(0.54, 0.56, 0.54, x, 0.28, z, mats.woodPanel, { collide: false });
    addBox(0.16, 0.04, 0.16, x, 0.58, z, mats.brassTrim, { collide: false, shootable: false });
    addBox(0.04, 0.26, 0.04, x, 0.72, z, mats.brassTrim, { collide: false, shootable: false });
    addBox(0.22, 0.2, 0.22, x, 0.88, z, lampShadeMat, { collide: false, shootable: false });
  };
  addNightstand(-13.8, 2.15); // Suite 101 south bedside
  addNightstand(7.65, -12.9); // Suite 102 south bedside
  addNightstand(7.65, -15.9); // Suite 102 north bedside
  addNightstand(13.2, -23.15); // Suite 103 west bedside
  addNightstand(16.0, -23.15); // Suite 103 east bedside

  // Tall Brass Standing Floor Lamps (Lobby, Lounge, Conference, Suites)
  const hLampPoleGeo = new THREE.CylinderGeometry(0.025, 0.03, 1.5, 8);
  const hLampBaseGeo = new THREE.CylinderGeometry(0.18, 0.2, 0.05, 10);
  const hLampShadeGeo = new THREE.CylinderGeometry(0.16, 0.25, 0.34, 12, 1, true);
  const addFloorLamp = (x: number, z: number): void => {
    const lg = new THREE.Group();
    lg.position.set(x, 0, z);
    const b = new THREE.Mesh(hLampBaseGeo, mats.brassTrim);
    b.position.y = 0.025;
    lg.add(b);
    const p = new THREE.Mesh(hLampPoleGeo, mats.brassTrim);
    p.position.y = 0.77;
    lg.add(p);
    const s = new THREE.Mesh(hLampShadeGeo, lampShadeMat);
    s.position.y = 1.6;
    lg.add(s);
    group.add(lg);
  };
  addFloorLamp(-7.3, -0.9); // Grand Lobby SW corner
  addFloorLamp(6.8, -6.7); // East Lounge NW corner
  addFloorLamp(-13.8, -11.8); // Conference Room SW corner
  addFloorLamp(-8.5, 2.3); // Suite 101 SE corner
  addFloorLamp(1.5, -23.1); // Suite 102 NW sofa corner
  addFloorLamp(19.1, -23.1); // Suite 103 NE corner

  // Sleek Flatscreen TV Consoles (Suites 101, 102, 103 & East Lounge)
  const tvScreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0e141c,
      emissive: 0x1a2c40,
      emissiveIntensity: 0.45,
      roughness: 0.14,
      metalness: 0.55,
    })
  );
  const addFlatscreenTv = (x: number, y: number, z: number, rotY: number, w = 1.35, h = 0.78): void => {
    const tg = new THREE.Group();
    tg.position.set(x, y, z);
    tg.rotation.y = rotY;
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.05), mats.darkMetal);
    tg.add(bezel);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(w, h), tvScreenMat);
    scr.position.z = 0.03;
    tg.add(scr);
    group.add(tg);
  };
  addFlatscreenTv(-8.16, 1.55, -0.4, -Math.PI * 0.5, 1.28, 0.74); // Suite 101 over desk
  addFlatscreenTv(-2.34, 1.55, -16.4, Math.PI * 0.5, 1.36, 0.78); // Suite 102 over desk
  addFlatscreenTv(17.8, 1.55, -11.16, Math.PI, 1.36, 0.78); // Suite 103 over desk
  addFlatscreenTv(19.82, 2.25, -4.8, -Math.PI * 0.5, 1.65, 0.94); // East Lounge Bar TV

  // 1E. East Lounge Backlit Liquor Bottle Shelves & Coffee Table Serving Trays
  const barGlowStripMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4b4,
      emissive: 0xffb85c,
      emissiveIntensity: 1.85,
      roughness: 0.25,
    })
  );
  const bottleMats = [
    trackMat(new THREE.MeshStandardMaterial({ color: 0xb86a1e, roughness: 0.15, metalness: 0.2 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x1e6b3a, roughness: 0.15, metalness: 0.2 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0x7c1c28, roughness: 0.15, metalness: 0.2 })),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xc8dce8, roughness: 0.12, metalness: 0.3 })),
  ];
  const bottleGeo = new THREE.CylinderGeometry(0.034, 0.04, 0.28, 8);
  // Two illuminated back-bar liquor tiers at Z = -7.02
  addBox(3.8, 0.04, 0.2, 17.0, 1.66, -7.02, barGlowStripMat, { collide: false, shootable: false });
  addBox(3.8, 0.04, 0.2, 17.0, 2.04, -7.02, barGlowStripMat, { collide: false, shootable: false });
  for (let tier = 0; tier < 2; tier++) {
    for (let i = 0; i < 12; i++) {
      const bm = new THREE.Mesh(bottleGeo, bottleMats[(tier * 5 + i) % bottleMats.length]);
      bm.position.set(15.32 + i * 0.3, 1.82 + tier * 0.38, -7.0);
      group.add(bm);
    }
  }
  // Brass Serving Trays with Decanter & Cups on Lobby & Lounge Tables
  const addServingTray = (x: number, y: number, z: number): void => {
    addBox(0.52, 0.03, 0.36, x, y + 0.015, z, mats.brassTrim, { collide: false, shootable: false });
    addBox(0.1, 0.2, 0.1, x - 0.12, y + 0.12, z, bottleMats[0], { collide: false, shootable: false });
    addBox(0.07, 0.09, 0.07, x + 0.08, y + 0.06, z - 0.05, towelMat, { collide: false, shootable: false });
    addBox(0.07, 0.09, 0.07, x + 0.12, y + 0.06, z + 0.06, towelMat, { collide: false, shootable: false });
  };
  addServingTray(-4.8, 0.44, -2.15); // Lobby coffee table
  addServingTray(8.8, 0.58, -4.4); // East Lounge booth table
  addServingTray(15.8, 0.72, 0.9); // East Lounge cocktail table

  // 1F. Decorative Potted Interior Palms / Ferns in Suites & Lounge Corners (non-colliding)
  const hPotGeo = new THREE.CylinderGeometry(0.2, 0.14, 0.36, 10);
  const hFrondGeo = new THREE.ConeGeometry(0.12, 0.52, 5);
  const hLeafMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x264e2e, roughness: 0.72, side: THREE.DoubleSide })
  );
  const addSuitePlant = (x: number, z: number): void => {
    const pg = new THREE.Group();
    pg.position.set(x, 0, z);
    const pot = new THREE.Mesh(hPotGeo, hVaseMats[3]);
    pot.position.y = 0.18;
    pg.add(pot);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const fr = new THREE.Mesh(hFrondGeo, hLeafMat);
      fr.position.set(Math.cos(a) * 0.09, 0.52 + (i % 2) * 0.1, Math.sin(a) * 0.09);
      fr.rotation.z = -Math.cos(a) * 0.4;
      fr.rotation.x = Math.sin(a) * 0.4;
      pg.add(fr);
    }
    group.add(pg);
  };
  addSuitePlant(-8.6, -3.35); // Suite 101 NE corner
  addSuitePlant(7.85, -23.15); // Suite 102 NE corner
  addSuitePlant(9.1, -23.15); // Suite 103 NW corner
  addSuitePlant(19.2, -6.8); // East Lounge NE corner

  // 2. Red Wall-Mounted Fire Extinguishers
  const extCylGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.46, 12);
  const extNeckGeo = new THREE.CylinderGeometry(0.03, 0.05, 0.1, 10);
  const addFireExtinguisher = (x: number, z: number): void => {
    const g = new THREE.Group();
    g.position.set(x, 1.15, z);
    const body = new THREE.Mesh(extCylGeo, fireExtMat);
    body.castShadow = true;
    g.add(body);
    const neck = new THREE.Mesh(extNeckGeo, mats.darkMetal);
    neck.position.y = 0.27;
    g.add(neck);
    group.add(g);
  };
  addFireExtinguisher(-14.72, -10.4); // West Service / Corridor junction
  addFireExtinguisher(-2.85, -7.25); // Lobby north arch west
  addFireExtinguisher(6.25, -7.25); // Lounge entrance
  addFireExtinguisher(19.72, -10.4); // East corridor end
  addFireExtinguisher(-14.22, -14.2); // Conference room west door

  // 3. Ceiling HVAC Vents & Exposed Service Ducts
  // Exposed metal HVAC duct running along West Service Corridor & North Corridor ceiling
  addBox(0.55, 0.34, 24.0, -18.5, CEIL_H - 0.18, -11.0, mats.darkMetal, {
    collide: false,
    shootable: false,
  });
  addBox(36.0, 0.26, 0.52, -1.0, CEIL_H - 0.14, -9.25, mats.darkMetal, {
    collide: false,
    shootable: false,
  });
  // Flush ceiling HVAC vent grilles in Lounge, Conference Room & Suites
  for (const [vx, vz] of [
    [10.0, -2.2],
    [16.0, -2.2],
    [-8.5, -14.5],
    [-8.5, -20.5],
    [3.0, -17.5],
    [14.5, -17.5],
    [-11.2, -1.0],
  ]) {
    addBox(0.75, 0.04, 0.75, vx, CEIL_H - 0.02, vz, mats.darkMetal, {
      collide: false,
      shootable: false,
    });
  }

  // 4. Housekeeping Trolley in Main Guest Corridor (X = +5.6, Z = -8.25 — leaves 2.4m clear corridor!)
  addBox(1.28, 0.96, 0.62, 5.6, 0.54, -8.25, mats.darkMetal, { tag: 'housekeeping-trolley' });
  addBox(0.55, 0.32, 0.48, 5.35, 1.18, -8.25, towelMat, { collide: false });
  addBox(0.42, 0.24, 0.42, 5.95, 1.14, -8.25, towelMat, { collide: false });
  addBox(0.32, 0.72, 0.52, 6.4, 0.56, -8.25, mats.sofaFabric, { collide: false });

  // 5. Indoor Potted Planters (Lobby, Lounge, Conference — populated with ferns via AtmosphericLife)
  const addIndoorPlanter = (px: number, pz: number): void => {
    addBox(0.58, 0.58, 0.58, px, 0.29, pz, mats.lobbyMarble, { tag: 'indoor-planter' });
    addBox(0.48, 0.06, 0.48, px, 0.56, pz, mats.wetAsphalt, { collide: false, shootable: false });
  };
  addIndoorPlanter(-3.2, 2.2);
  addIndoorPlanter(3.2, 2.2);
  addIndoorPlanter(6.8, 2.2);
  addIndoorPlanter(19.0, 2.1);
  addIndoorPlanter(-3.3, -23.1);
  addIndoorPlanter(-13.7, -23.1);

  // 6. Trash Bins, Luggage Bags & Desk Lamps
  const binGeo = new THREE.CylinderGeometry(0.18, 0.15, 0.48, 12);
  for (const [bx, bz] of [
    [-7.3, 2.3],
    [5.3, -6.9],
    [19.3, -4.4],
    [-13.8, -11.6],
    [13.8, -4.4],
  ]) {
    const bin = new THREE.Mesh(binGeo, mats.darkMetal);
    bin.position.set(bx, 0.24, bz);
    bin.castShadow = true;
    group.add(bin);
  }
  // Luggage bags in Lobby & Suites
  const addLuggage = (lx: number, lz: number, rotY = 0): void => {
    addBox(0.54, 0.62, 0.28, lx, 0.31, lz, mats.sofaFabric, { rotY, collide: false });
    addBox(0.2, 0.14, 0.06, lx, 0.68, lz, mats.darkMetal, { rotY, collide: false });
  };
  addLuggage(-3.9, 1.8, 0.25);
  addLuggage(-9.0, 2.0, -0.3);
  addLuggage(5.0, -12.0, 0.15);
  addLuggage(16.6, -19.8, -0.4);

  // Desk Lamps (Reception, Suites, Conference)
  const addDeskLamp = (lx: number, ly: number, lz: number): void => {
    addBox(0.16, 0.04, 0.16, lx, ly + 0.02, lz, mats.brassTrim, { collide: false, shootable: false });
    addBox(0.04, 0.32, 0.04, lx, ly + 0.18, lz, mats.brassTrim, { collide: false, shootable: false });
    addBox(0.24, 0.22, 0.24, lx, ly + 0.38, lz, lampShadeMat, { collide: false, shootable: false });
  };
  addDeskLamp(4.85, 1.12, -4.4);
  addDeskLamp(-8.5, 0.78, -0.95);
  addDeskLamp(-1.9, 0.78, -16.8);
  addDeskLamp(18.2, 0.78, -11.6);
  addDeskLamp(-9.6, 0.82, -23.3);
  addDeskLamp(-21.1, 0.82, 24.85);

  // Corridor side console table for mid-hall cover
  addBox(1.8, 0.85, 0.56, -4.2, 0.425, -10.55, mats.woodPanel, { tag: 'hall-console' });

  // ==========================================================================
  // 11. LIGHTING, WARM SCONCES, GREEN EXIT SIGNS & ATMOSPHERIC PARTICLES
  // ==========================================================================
  const fog = new THREE.FogExp2(0x1b2128, 0.013);
  scene.fog = fog;
  scene.background = new THREE.Color(0x28323d);

  const hemiLight = new THREE.HemisphereLight(0x9ab0c7, 0x2c2b29, 0.72);
  group.add(hemiLight);

  // Outdoor directional sun / moonlight spanning full 64m x 56m compound
  const sunLight = new THREE.DirectionalLight(0xdde8f2, 2.4);
  sunLight.position.set(22.0, 32.0, 36.0);
  sunLight.target.position.set(0.0, 0.0, 2.0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 4.0;
  sunLight.shadow.camera.far = 115.0;
  sunLight.shadow.camera.left = -40;
  sunLight.shadow.camera.right = 40;
  sunLight.shadow.camera.top = 38;
  sunLight.shadow.camera.bottom = -38;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.03;
  group.add(sunLight);
  group.add(sunLight.target);

  // Interior & Exterior Architectural Light Fixtures (budgeted cleanly for 60fps WebGL)
  const fixtures: HotelLightFixture[] = [];
  const sconceHousingGeo = new THREE.BoxGeometry(0.18, 0.28, 0.14);
  const sconceBulbGeo = new THREE.BoxGeometry(0.12, 0.18, 0.1);

  const addFixture = (
    x: number,
    y: number,
    z: number,
    zone: HotelLightFixture['zone'],
    colorHex: number,
    intensity: number,
    distance: number,
    flicker = false
  ): void => {
    const housing = new THREE.Mesh(sconceHousingGeo, mats.brassTrim);
    housing.position.set(x, y, z);
    group.add(housing);

    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: colorHex,
        emissive: colorHex,
        emissiveIntensity: 2.2,
        roughness: 0.25,
      })
    );
    const bulb = new THREE.Mesh(sconceBulbGeo, bulbMat);
    bulb.position.set(x, y - 0.02, z);
    group.add(bulb);

    const light = new THREE.PointLight(colorHex, intensity, distance, 2.0);
    light.position.set(x, y - 0.18, z);
    group.add(light);

    fixtures.push({
      light,
      bulbMat,
      zone,
      flicker,
      phaseOffset: fixtures.length * 4.37,
      baseIntensity: intensity,
    });
  };

  // Exterior Porte-cochère, SW Parking / Guard Shack, Loading Alley & East Pool
  addFixture(0.0, 3.64, 6.2, 'exterior', 0xffd599, 7.5, 18.0);
  addFixture(-14.0, 3.5, 4.2, 'exterior', 0xffe0ad, 5.2, 16.0);
  addFixture(14.0, 3.5, 4.2, 'exterior', 0xffe0ad, 5.2, 16.0);
  addFixture(-22.6, 2.75, 23.5, 'exterior', 0xd8f2e8, 5.5, 14.0); // Guard Shack interior
  addFixture(-23.5, 3.9, -15.5, 'service', 0xd6ece2, 6.0, 16.0, true); // West Loading Dock
  addFixture(26.2, 0.35, -6.5, 'pool', 0x3ad8eb, 7.0, 18.0); // East Pool underwater teal glow
  addFixture(26.2, 2.9, -19.5, 'exterior', 0xffd59a, 5.5, 15.0); // Cabana warm light
  addFixture(21.4, 2.6, 6.8, 'exterior', 0xffd28c, 5.0, 14.0); // Patio bar warm light

  // Grand Lobby Chandelier & Reception
  addFixture(-1.0, 4.9, -2.2, 'lobby', 0xffe4b8, 10.0, 20.0);
  addFixture(3.2, CEIL_H - 0.2, -5.2, 'lobby', 0xffdca4, 6.5, 14.0);

  // East Lounge / Bar Wing warm mood lights
  addFixture(10.0, CEIL_H - 0.18, -2.5, 'lobby', 0xffd594, 6.0, 15.0);
  addFixture(16.8, CEIL_H - 0.18, -4.8, 'lobby', 0xffca7a, 6.5, 15.0);

  // Main Guest Corridor warm sconces
  addFixture(-10.5, 2.75, -10.8, 'corridor', 0xffcf88, 5.5, 14.0);
  addFixture(0.5, 2.75, -10.8, 'corridor', 0xffcf88, 5.5, 14.0);
  addFixture(12.5, 2.75, -10.8, 'corridor', 0xffcf88, 5.5, 14.0, true);

  // Guest Suites, Executive Conference Room & West Service Wing
  addFixture(-11.2, CEIL_H - 0.18, -0.6, 'suite', 0xffd89c, 5.0, 13.0);
  addFixture(-8.5, CEIL_H - 0.18, -17.4, 'suite', 0xffe0b2, 6.5, 16.0); // Conference Room
  addFixture(3.2, CEIL_H - 0.18, -17.4, 'suite', 0xffd89c, 5.5, 15.0); // Suite 102
  addFixture(14.5, CEIL_H - 0.18, -17.4, 'suite', 0xffd89c, 5.5, 15.0); // Suite 103
  addFixture(-18.2, CEIL_H - 0.18, -8.5, 'service', 0xd6ece2, 5.2, 15.0, true); // West Service Wing

  // Glowing Green Emergency EXIT Signs above key doorways
  const exitLocations: Array<[number, number, number, number]> = [
    [-0.8, 3.12, -7.28, 0], // Lobby north arch
    [-16.2, 2.86, 2.75, 0], // West service south door
    [-21.75, 2.84, -8.5, Math.PI * 0.5], // West loading alley side entry
    [19.75, 2.94, -1.9, -Math.PI * 0.5], // Lounge to pool deck patio door
    [19.75, 2.84, -15.5, -Math.PI * 0.5], // Suite 103 north pool flank door
    [-9.5, 2.86, -10.78, 0], // Conference room corridor door
  ];
  const exitLights: THREE.PointLight[] = [];
  for (let i = 0; i < exitLocations.length; i++) {
    const [ex, ey, ez, rotY] = exitLocations[i];
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.22, 0.08), exitSignMat);
    sign.position.set(ex, ey, ez);
    sign.rotation.y = rotY;
    group.add(sign);
    // Add point lights on 3 main choke exits to stay well within WebGL uniform budget
    if (i < 3) {
      const el = new THREE.PointLight(0x28ff78, 1.5, 8.5, 2.0);
      el.position.set(ex, ey - 0.14, ez + (rotY === 0 ? 0.18 : 0));
      group.add(el);
      exitLights.push(el);
    }
  }

  // Surrounding earth terrain & distant alpine/Appalachian mountain horizon ring
  const worldHorizon = createWorldHorizon({
    innerRadius: 56,
    outerRadius: 420,
    mountainHeight: 74,
    preset: initialPreset,
  });
  group.add(worldHorizon.group);

  // Atmospheric Particles & Biological Life (dust, pollen, pool/courtyard mist, lamp moths,
  // startle-reactive urban birds, loading-alley rats, and wind-swaying palms/shrubs/ferns/weeds/ivy)
  const life = createAtmosphericLife({
    bounds: { minX: -31, maxX: 31, minY: 0, maxY: 6.0, minZ: -23.5, maxZ: 31 },
    dustCount: 420,
    pollenCount: 160,
    mistZones: [
      // Humid vapor wisps drifting over the East swimming pool water
      { position: [26.25, 0.04, -2.5], radius: 3.4, count: 10, color: 0xcbeaf2 },
      { position: [26.25, 0.04, -10.5], radius: 3.4, count: 10, color: 0xcbeaf2 },
      // Low mist over wet courtyard asphalt & porte-cochère approach
      { position: [0.0, 0.02, 16.5], radius: 6.5, count: 10, color: 0xd6e0ea },
      { position: [-14.0, 0.02, 22.0], radius: 5.5, count: 8, color: 0xd6e0ea },
      { position: [14.0, 0.02, 20.0], radius: 5.5, count: 8, color: 0xd6e0ea },
      // Damp mist in West Loading Alley
      { position: [-27.5, 0.02, -13.0], radius: 4.5, count: 7, color: 0xcdd6de },
    ],
    lampSwarms: [
      // 6 Courtyard Streetlamps
      { position: [-28.25, 5.05, 29.0], count: 8, radius: 0.95, color: 0xffe4b8 },
      { position: [-9.75, 5.05, 29.5], count: 8, radius: 0.95, color: 0xffe4b8 },
      { position: [9.75, 5.05, 29.5], count: 8, radius: 0.95, color: 0xffe4b8 },
      { position: [28.25, 5.05, 29.0], count: 8, radius: 0.95, color: 0xffe4b8 },
      { position: [-28.25, 5.05, 11.0], count: 7, radius: 0.9, color: 0xffe4b8 },
      { position: [28.25, 5.05, 15.0], count: 7, radius: 0.9, color: 0xffe4b8 },
      // Backlit "DREADVIEW HOTEL" facade sign
      { position: [-2.8, 5.6, 3.88], count: 7, radius: 0.85, color: 0xffd792 },
      { position: [2.8, 5.6, 3.88], count: 7, radius: 0.85, color: 0xffd792 },
      // Porte-cochère & facade sconces
      { position: [0.0, 3.48, 6.2], count: 7, radius: 0.78, color: 0xffdca8 },
      { position: [-14.0, 3.36, 4.25], count: 6, radius: 0.72, color: 0xffe0ad },
      { position: [14.0, 3.36, 4.25], count: 6, radius: 0.72, color: 0xffe0ad },
      // Pool, cabana & patio bar lights
      { position: [26.25, 0.55, -6.5], count: 6, radius: 1.25, color: 0x9ceeff },
      { position: [26.2, 2.75, -19.5], count: 6, radius: 0.8, color: 0xffd89c },
      { position: [21.4, 2.48, 6.8], count: 6, radius: 0.75, color: 0xffd594 },
    ],
    birdPerches: [
      // Courtyard concrete planter rims
      { position: [-9.9, 0.79, 4.95], roamRadius: 12, circleHeight: 8.0 },
      { position: [9.7, 0.79, 4.95], roamRadius: 12, circleHeight: 8.5 },
      { position: [-16.1, 0.79, 28.8], roamRadius: 11, circleHeight: 7.5 },
      { position: [23.5, 0.79, 18.6], roamRadius: 11, circleHeight: 8.0 },
      // Guard shack roof overhang (top Y = 3.17)
      { position: [-21.2, 3.17, 22.0], roamRadius: 13, circleHeight: 7.0 },
      { position: [-24.0, 3.17, 24.6], roamRadius: 12, circleHeight: 7.5 },
      // North cabana pergola rafters (top Y = 3.23)
      { position: [23.5, 3.23, -17.3], roamRadius: 11, circleHeight: 7.5 },
      { position: [28.9, 3.23, -21.9], roamRadius: 12, circleHeight: 8.0 },
      // Compound perimeter security walls (top rail Y = 2.99 / pillars Y = 3.10)
      { position: [-6.0, 2.99, 32.0], roamRadius: 13, circleHeight: 7.5 },
      { position: [14.0, 2.99, 32.0], roamRadius: 12, circleHeight: 8.0 },
      { position: [-32.0, 2.99, 2.0], roamRadius: 11, circleHeight: 7.5 },
      { position: [32.0, 2.99, -4.0], roamRadius: 11, circleHeight: 7.5 },
    ],
    critterRuns: [
      // West Loading Alley & dumpster baseboard runs
      { start: [-31.35, 0.0, -21.2], end: [-31.35, 0.0, -7.8] },
      { start: [-25.1, 0.0, -20.2], end: [-25.1, 0.0, -11.4] },
      { start: [-22.45, 0.0, 1.8], end: [-22.45, 0.0, 8.8] },
      { start: [-31.35, 0.0, -4.2], end: [-31.35, 0.0, 6.0] },
    ],
    foliage: [
      // Lush wind-swaying palm trees framing pool deck & courtyard flanks
      { position: [30.7, 0, -22.5], kind: 'palm', scale: 1.08 },
      { position: [30.7, 0, -13.6], kind: 'palm', scale: 0.96 },
      { position: [30.7, 0, 2.4], kind: 'palm', scale: 1.04 },
      { position: [30.7, 0, 9.8], kind: 'palm', scale: 0.92 },
      { position: [-27.6, 0, 29.8], kind: 'palm', scale: 1.1 },
      { position: [27.6, 0, 29.8], kind: 'palm', scale: 1.06 },
      { position: [-19.6, 0, 7.2], kind: 'palm', scale: 0.95 },
      { position: [19.2, 0, 14.4], kind: 'palm', scale: 0.98 },

      // Courtyard concrete planter shrubs (3 layered clusters per planter)
      { position: [-9.5, 0.75, 4.7], kind: 'shrub', scale: 1.0 },
      { position: [-8.8, 0.75, 4.7], kind: 'shrub', scale: 1.15 },
      { position: [-8.1, 0.75, 4.7], kind: 'shrub', scale: 0.95 },
      { position: [7.9, 0.75, 4.7], kind: 'shrub', scale: 0.95 },
      { position: [8.6, 0.75, 4.7], kind: 'shrub', scale: 1.15 },
      { position: [9.3, 0.75, 4.7], kind: 'shrub', scale: 1.0 },
      { position: [-15.8, 0.75, 28.5], kind: 'shrub', scale: 1.05 },
      { position: [-15.0, 0.75, 28.5], kind: 'shrub', scale: 1.18 },
      { position: [-14.2, 0.75, 28.5], kind: 'shrub', scale: 1.0 },
      { position: [21.8, 0.75, 18.2], kind: 'shrub', scale: 1.0 },
      { position: [22.5, 0.75, 18.2], kind: 'shrub', scale: 1.16 },
      { position: [23.2, 0.75, 18.2], kind: 'shrub', scale: 0.98 },

      // Perimeter & pool-deck ground shrubs
      { position: [21.2, 0, -22.6], kind: 'shrub', scale: 1.25 },
      { position: [30.8, 0, -17.6], kind: 'shrub', scale: 1.18 },
      { position: [-26.2, 0, 24.4], kind: 'shrub', scale: 1.2 },

      // Indoor marble-pot ferns (Lobby, Lounge, Conference)
      { position: [-3.2, 0.57, 2.2], kind: 'fern', scale: 1.05 },
      { position: [3.2, 0.57, 2.2], kind: 'fern', scale: 1.05 },
      { position: [6.8, 0.57, 2.2], kind: 'fern', scale: 1.0 },
      { position: [19.0, 0.57, 2.1], kind: 'fern', scale: 1.0 },
      { position: [-3.3, 0.57, -23.1], kind: 'fern', scale: 1.05 },
      { position: [-13.7, 0.57, -23.1], kind: 'fern', scale: 1.05 },

      // Pool-deck accent ferns & trailing cabana pergola ivy
      { position: [21.3, 0, -17.2], kind: 'fern', scale: 1.2 },
      { position: [21.3, 0, -22.0], kind: 'fern', scale: 1.15 },
      { position: [30.6, 0, -6.5], kind: 'fern', scale: 1.25 },
      { position: [21.1, 0, 3.2], kind: 'fern', scale: 1.15 },
      { position: [23.2, 3.05, -22.0], kind: 'ivy', scale: 1.1 },
      { position: [29.2, 3.05, -22.0], kind: 'ivy', scale: 1.1 },
      { position: [23.2, 3.05, -17.2], kind: 'ivy', scale: 1.05 },
      { position: [29.2, 3.05, -17.2], kind: 'ivy', scale: 1.05 },

      // Concrete-crack weeds along perimeter baseboards, guard shack & loading alley
      { position: [-31.4, 0, -22.2], kind: 'weed', scale: 1.1 },
      { position: [-31.4, 0, -14.2], kind: 'weed', scale: 1.0 },
      { position: [-31.4, 0, -2.5], kind: 'weed', scale: 1.15 },
      { position: [-31.4, 0, 8.2], kind: 'weed', scale: 0.95 },
      { position: [-25.4, 0, 25.6], kind: 'weed', scale: 1.05 },
      { position: [-22.3, 0, -6.4], kind: 'weed', scale: 0.9 },
      { position: [31.4, 0, 22.0], kind: 'weed', scale: 1.05 },
      { position: [12.5, 0, 31.4], kind: 'weed', scale: 1.0 },
      { position: [-8.5, 0, 31.4], kind: 'weed', scale: 1.1 },
    ],
  });
  group.add(life.group);

  // ==========================================================================
  // 12. 14 REACTIVE HINGED STEEL SILHOUETTE TARGETS
  // ==========================================================================
  const targets = new Map<string, SteelTargetEntity>();
  const targetList: SteelTargetEntity[] = [];

  const torsoGeo = new THREE.BoxGeometry(0.46, 0.62, 0.028);
  const headGeo = new THREE.BoxGeometry(0.2, 0.22, 0.028);
  const postGeo = new THREE.BoxGeometry(0.065, 0.92, 0.04);
  const baseCrossGeo = new THREE.BoxGeometry(0.56, 0.05, 0.52);

  const targetPlacements: Array<{ x: number; z: number; yaw: number }> = [
    { x: -4.4, z: 11.4, yaw: 0.2 }, // 1. Outdoor Courtyard west near SUV
    { x: 6.5, z: 12.2, yaw: -0.35 }, // 2. Outdoor Courtyard east near Sedan
    { x: -17.5, z: 22.8, yaw: 0.45 }, // 3. SW Parking Lot by Security Guard Shack
    { x: -27.2, z: -7.5, yaw: 0.1 }, // 4. West Loading Alleyway
    { x: 26.2, z: -15.6, yaw: 0.0 }, // 5. East Pool Deck north cabana overlook
    { x: 24.4, z: 8.8, yaw: -0.25 }, // 6. East Pool Deck patio bar area
    { x: -1.0, z: 0.8, yaw: 0.05 }, // 7. Grand Lobby entrance sightline
    { x: 3.4, z: -5.8, yaw: -0.2 }, // 8. Grand Lobby behind reception counter
    { x: 16.5, z: -3.2, yaw: -0.45 }, // 9. East Lounge / Cocktail Bar
    { x: -11.0, z: 1.4, yaw: 0.0 }, // 10. Suite 101 courtyard-facing window
    { x: 9.2, z: -9.2, yaw: -Math.PI * 0.5 }, // 11. Main Guest Corridor east vista
    { x: -8.5, z: -20.8, yaw: 0.0 }, // 12. Executive Conference Room north
    { x: 3.0, z: -18.2, yaw: 0.15 }, // 13. Suite 102 interior
    { x: -17.6, z: -12.5, yaw: 0.1 }, // 14. West Service / Stairwell flank
  ];

  targetPlacements.forEach((tp, idx) => {
    const id = `hotel-target-${idx + 1}`;
    const root = new THREE.Group();
    root.position.set(tp.x, 0, tp.z);
    root.rotation.y = tp.yaw;
    group.add(root);

    const base = new THREE.Mesh(baseCrossGeo, mats.darkMetal);
    base.position.y = 0.025;
    base.castShadow = true;
    base.receiveShadow = true;
    root.add(base);

    const pivot = new THREE.Group();
    pivot.position.y = 0.06;
    root.add(pivot);

    const post = new THREE.Mesh(postGeo, mats.darkMetal);
    post.position.y = 0.46;
    post.castShadow = true;
    post.userData.isSteelTarget = true;
    post.userData.targetId = id;
    pivot.add(post);

    const torso = new THREE.Mesh(torsoGeo, mats.steelTarget);
    torso.position.y = 1.15;
    torso.castShadow = true;
    torso.receiveShadow = true;
    torso.userData.isSteelTarget = true;
    torso.userData.targetId = id;
    pivot.add(torso);

    const head = new THREE.Mesh(headGeo, mats.steelTarget);
    head.position.y = 1.58;
    head.castShadow = true;
    head.receiveShadow = true;
    head.userData.isSteelTarget = true;
    head.userData.targetId = id;
    pivot.add(head);

    shootableMeshes.push(torso, head, post);

    const entity: SteelTargetEntity = {
      id,
      pivot,
      isDown: false,
      angle: 0,
      angularVel: 0,
    };
    targets.set(id, entity);
    targetList.push(entity);
  });

  // ==========================================================================
  // 13. BULLET HOLE DECALS (RING BUFFER MAX 60) & IMPACT SPARK/DUST POOL
  // ==========================================================================
  const MAX_DECALS = 60;
  const decalTex = trackTex(createBulletHoleTexture());
  const decalMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: decalTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    })
  );
  const decalGeo = new THREE.PlaneGeometry(1, 1);
  const decalPool: THREE.Mesh[] = [];
  let decalCursor = 0;

  for (let i = 0; i < MAX_DECALS; i++) {
    const m = new THREE.Mesh(decalGeo, decalMat);
    m.visible = false;
    group.add(m);
    decalPool.push(m);
  }

  const MAX_PARTICLES = 96;
  const partGeo = new THREE.BoxGeometry(0.026, 0.026, 0.026);
  const impactParticles: ImpactParticle[] = [];
  let particleCursor = 0;

  for (let i = 0; i < MAX_PARTICLES; i++) {
    const mat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffcc66,
        transparent: true,
        opacity: 1.0,
      })
    );
    const mesh = new THREE.Mesh(partGeo, mat);
    mesh.visible = false;
    group.add(mesh);
    impactParticles.push({
      mesh,
      mat,
      vel: new THREE.Vector3(),
      life: 0,
      maxLife: 0.3,
      gravity: 9.8,
      active: false,
    });
  }

  const tmpVecA = new THREE.Vector3();
  const tmpVecB = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const upAxis = new THREE.Vector3(0, 0, 1);

  const spawnImpactBurst = (point: THREE.Vector3, normal: THREE.Vector3, isSteel: boolean): void => {
    const count = isSteel ? 12 : 9;
    for (let i = 0; i < count; i++) {
      const p = impactParticles[particleCursor];
      particleCursor = (particleCursor + 1) % MAX_PARTICLES;

      p.active = true;
      p.life = 0;
      p.maxLife = isSteel ? 0.18 + Math.random() * 0.16 : 0.28 + Math.random() * 0.24;
      p.gravity = isSteel ? 11.5 : 4.2;

      p.mesh.position.copy(point).addScaledVector(normal, 0.02);
      const scale = isSteel ? 0.65 + Math.random() * 0.7 : 1.1 + Math.random() * 1.4;
      p.mesh.scale.setScalar(scale);
      p.mesh.visible = true;

      if (isSteel) {
        p.mat.color.setHex(Math.random() > 0.3 ? 0xffbb44 : 0xfff0b0);
      } else {
        p.mat.color.setHex(Math.random() > 0.4 ? 0xa39d92 : 0x6f6c66);
      }
      p.mat.opacity = 1.0;

      const spread = isSteel ? 2.8 : 1.45;
      const speed = isSteel ? 2.8 + Math.random() * 4.5 : 0.8 + Math.random() * 1.8;
      p.vel.set(
        normal.x * speed + (Math.random() - 0.5) * spread,
        normal.y * speed + (Math.random() - 0.25) * spread,
        normal.z * speed + (Math.random() - 0.5) * spread
      );
    }
  };

  // ==========================================================================
  // 14. 14 TACTICAL INDOOR + OUTDOOR ENEMY SPAWNS (VERIFIED CLEAR OF COLLIDERS)
  // ==========================================================================
  const enemySpawns: EnemySpawnSpec[] = [
    {
      id: 'hotel-parking-sw',
      position: [-22.6, 0, 19.2],
      patrol: [
        [-22.6, 0, 19.2],
        [-22.6, 0, 23.2],
        [-13.0, 0, 21.5],
      ],
      zone: 'SW Parking & Guard Shack',
    },
    {
      id: 'hotel-courtyard-w',
      position: [-3.2, 0, 9.2],
      patrol: [
        [-3.2, 0, 9.2],
        [-12.2, 0, 9.2],
        [-12.2, 0, 15.2],
      ],
      zone: 'Courtyard West',
    },
    {
      id: 'hotel-courtyard-e',
      position: [6.4, 0, 9.4],
      patrol: [
        [6.4, 0, 9.4],
        [15.0, 0, 9.4],
        [15.0, 0, 16.5],
      ],
      zone: 'Courtyard East',
    },
    {
      id: 'hotel-parking-se',
      position: [19.5, 0, 26.5],
      patrol: [
        [19.5, 0, 26.5],
        [9.0, 0, 26.5],
        [25.5, 0, 21.0],
      ],
      zone: 'SE Parking Lot',
    },
    {
      id: 'hotel-pool-south',
      position: [26.0, 0, 9.2],
      patrol: [
        [26.0, 0, 9.2],
        [21.6, 0, 2.2],
        [30.8, 0, 2.2],
      ],
      zone: 'Pool Deck South',
    },
    {
      id: 'hotel-pool-cabana',
      position: [26.2, 0, -15.4],
      patrol: [
        [26.2, 0, -15.4],
        [21.6, 0, -15.4],
        [30.8, 0, -10.5],
      ],
      zone: 'Pool Cabana North',
    },
    {
      id: 'hotel-loading-alley',
      position: [-27.6, 0, -8.5],
      patrol: [
        [-27.6, 0, -8.5],
        [-27.6, 0, 2.5],
        [-27.6, 0, -18.5],
      ],
      zone: 'West Loading Alley',
    },
    {
      id: 'hotel-lobby',
      position: [-1.2, 0, -2.5],
      patrol: [
        [-1.2, 0, -2.5],
        [-1.2, 0, 1.0],
        [-0.8, 0, -6.2],
      ],
      zone: 'Grand Lobby',
    },
    {
      id: 'hotel-lounge-bar',
      position: [12.4, 0, -2.2],
      patrol: [
        [12.4, 0, -2.2],
        [17.8, 0, -2.2],
        [12.4, 0, -6.2],
      ],
      zone: 'Lounge & Bar Wing',
    },
    {
      id: 'hotel-corridor',
      position: [2.8, 0, -9.2],
      patrol: [
        [2.8, 0, -9.2],
        [-9.5, 0, -9.2],
        [14.0, 0, -9.2],
      ],
      zone: 'Main Guest Corridor',
    },
    {
      id: 'hotel-suite-101',
      position: [-10.6, 0, -1.2],
      patrol: [
        [-10.6, 0, -1.2],
        [-10.6, 0, 1.0],
        [-10.2, 0, -2.8],
      ],
      zone: 'Suite 101',
    },
    {
      id: 'hotel-conference',
      position: [-9.5, 0, -13.6],
      patrol: [
        [-9.5, 0, -13.6],
        [-4.5, 0, -13.6],
        [-4.5, 0, -20.5],
      ],
      zone: 'Conference Room',
    },
    {
      id: 'hotel-suite-102',
      position: [2.8, 0, -16.5],
      patrol: [
        [2.8, 0, -16.5],
        [2.8, 0, -20.0],
        [2.8, 0, -13.0],
      ],
      zone: 'Suite 102',
    },
    {
      id: 'hotel-service-flank',
      position: [-17.4, 0, -8.5],
      patrol: [
        [-17.4, 0, -8.5],
        [-17.4, 0, -15.5],
        [-16.4, 0, 0.8],
      ],
      zone: 'West Service Wing',
    },
  ];

  // ==========================================================================
  // 15. LIGHTING PRESET CONTROLLER (OVERCAST CQB / NIGHT RAID / HARSH SUN)
  // ==========================================================================
  let currentPreset: BodycamSettings['lightingPreset'] = initialPreset;

  const setLightingPreset = (preset: BodycamSettings['lightingPreset']): void => {
    currentPreset = preset;

    if (preset === 'overcast_cqb') {
      fog.color.setHex(0x28323d);
      fog.density = 0.0125;
      scene.background = new THREE.Color(0x3a4856);

      sunLight.color.setHex(0xdce7f2);
      sunLight.intensity = 2.4;
      hemiLight.color.setHex(0x9ab0c7);
      hemiLight.groundColor.setHex(0x2d2c2a);
      hemiLight.intensity = 0.72;

      signFaceMat.emissiveIntensity = 1.65;
      poolRimLightMat.emissiveIntensity = 2.0;
      poolWaterMat.emissiveIntensity = 0.55;
      glowConeMat.opacity = 0.075;
      for (const b of streetlampBulbs) b.emissiveIntensity = 2.4;

      for (const f of fixtures) {
        const scale =
          f.zone === 'exterior' || f.zone === 'pool' ? 1.0 : f.zone === 'lobby' ? 1.05 : 0.95;
        f.light.intensity = f.baseIntensity * scale;
        f.bulbMat.emissiveIntensity = 2.2;
      }
      for (const el of exitLights) el.intensity = 1.6;
      exitSignMat.emissiveIntensity = 2.2;
    } else if (preset === 'night_raid') {
      fog.color.setHex(0x06090e);
      fog.density = 0.021;
      scene.background = new THREE.Color(0x060a12);

      sunLight.color.setHex(0x4b70a8);
      sunLight.intensity = 0.45;
      hemiLight.color.setHex(0x1a2840);
      hemiLight.groundColor.setHex(0x080a0d);
      hemiLight.intensity = 0.2;

      signFaceMat.emissiveIntensity = 2.6;
      poolRimLightMat.emissiveIntensity = 3.2;
      poolWaterMat.emissiveIntensity = 0.95;
      glowConeMat.opacity = 0.14;
      for (const b of streetlampBulbs) b.emissiveIntensity = 3.2;

      for (const f of fixtures) {
        if (f.zone === 'exterior' || f.zone === 'pool') {
          f.light.intensity = f.baseIntensity * 1.05;
          f.bulbMat.emissiveIntensity = 2.6;
        } else if (f.zone === 'lobby') {
          f.light.intensity = f.baseIntensity * 0.35;
          f.bulbMat.emissiveIntensity = 0.95;
        } else if (f.zone === 'corridor') {
          f.light.intensity = f.baseIntensity * 0.28;
          f.bulbMat.emissiveIntensity = 0.8;
        } else {
          f.light.intensity = f.baseIntensity * 0.14;
          f.bulbMat.emissiveIntensity = 0.35;
        }
      }
      for (const el of exitLights) el.intensity = 4.0;
      exitSignMat.emissiveIntensity = 3.8;
    } else {
      // harsh_sun
      fog.color.setHex(0x9fb5c9);
      fog.density = 0.0075;
      scene.background = new THREE.Color(0x8fb4d6);

      sunLight.color.setHex(0xfff1d4);
      sunLight.intensity = 4.6;
      hemiLight.color.setHex(0xdbe8f5);
      hemiLight.groundColor.setHex(0x3a352c);
      hemiLight.intensity = 0.85;

      signFaceMat.emissiveIntensity = 0.95;
      poolRimLightMat.emissiveIntensity = 0.9;
      poolWaterMat.emissiveIntensity = 0.3;
      glowConeMat.opacity = 0.0;
      for (const b of streetlampBulbs) b.emissiveIntensity = 0.4;

      for (const f of fixtures) {
        const scale = f.zone === 'exterior' ? 0.35 : f.zone === 'pool' ? 0.45 : 0.72;
        f.light.intensity = f.baseIntensity * scale;
        f.bulbMat.emissiveIntensity = f.zone === 'exterior' ? 0.65 : 1.4;
      }
      for (const el of exitLights) el.intensity = 1.2;
      exitSignMat.emissiveIntensity = 1.8;
    }

    for (const cone of streetlampCones) {
      cone.visible = preset !== 'harsh_sun';
    }
    life.setLightingMood(preset);
    worldHorizon.setLightingPreset(preset);
  };

  // ==========================================================================
  // 16. LEVEL CONTEXT ASSEMBLY & CLEAN DISPOSE
  // ==========================================================================
  const levelContext: LevelContext = {
    mapId: 'hotel',
    group,
    colliders,
    shootableMeshes,
    spawnPosition: new THREE.Vector3(0, 0, 26.8),
    spawnYaw: 0,
    targetsHitCount: 0,
    totalTargets: targetList.length,
    enemySpawns,

    update(dt: number, elapsed: number): void {
      const clampedDt = Math.min(dt, 0.05);

      // 1. Subtle flickering on selected corridor/service fixtures + gentle pool water shimmer
      for (const f of fixtures) {
        if (!f.flicker) continue;
        const t = elapsed + f.phaseOffset;
        const dip = Math.sin(t * 2.3 + Math.sin(t * 6.1)) > 0.88 ? 0.28 : 1.0;
        const hum = 0.94 + Math.sin(t * 31.0) * 0.06;
        const presetScale =
          currentPreset === 'night_raid' ? 0.25 : currentPreset === 'harsh_sun' ? 0.72 : 0.95;
        f.light.intensity = f.baseIntensity * presetScale * dip * hum;
        f.bulbMat.emissiveIntensity = (currentPreset === 'night_raid' ? 0.75 : 2.1) * dip * hum;
      }
      poolWaterMesh.position.y = -0.14 + Math.sin(elapsed * 1.4) * 0.008;

      // 2. Atmospheric particles, lamp moths, urban birds, alley rats & wind-swaying foliage
      life.update(dt, elapsed);

      // 3. Spring-hinge reactive steel target physics
      const DOWN_ANGLE = -Math.PI * 0.48;
      for (const target of targetList) {
        if (target.isDown) {
          target.angularVel -= 26.0 * clampedDt;
          target.angle += target.angularVel * clampedDt;
          if (target.angle < DOWN_ANGLE) {
            target.angle = DOWN_ANGLE;
            target.angularVel = Math.abs(target.angularVel) > 1.2 ? -target.angularVel * 0.28 : 0;
          }
        } else if (Math.abs(target.angle) > 0.001 || Math.abs(target.angularVel) > 0.001) {
          const acc = -36.0 * target.angle - 9.5 * target.angularVel;
          target.angularVel += acc * clampedDt;
          target.angle += target.angularVel * clampedDt;
          if (Math.abs(target.angle) < 0.002 && Math.abs(target.angularVel) < 0.02) {
            target.angle = 0;
            target.angularVel = 0;
          }
        }
        target.pivot.rotation.x = target.angle;
      }

      // 4. Impact spark & debris particle simulation
      for (const p of impactParticles) {
        if (!p.active) continue;
        p.life += clampedDt;
        if (p.life >= p.maxLife) {
          p.active = false;
          p.mesh.visible = false;
          continue;
        }
        p.vel.y -= p.gravity * clampedDt;
        p.vel.multiplyScalar(1 - clampedDt * 2.2);
        p.mesh.position.addScaledVector(p.vel, clampedDt);
        p.mat.opacity = 1 - p.life / p.maxLife;
      }
    },

    registerBulletImpact(hit: TargetHitResult): void {
      if (!hit.hit) return;

      life.startleNear(hit.point, 18);
      spawnImpactBurst(hit.point, hit.normal, hit.isSteelTarget);

      const decal = decalPool[decalCursor];
      decalCursor = (decalCursor + 1) % MAX_DECALS;

      const size = hit.isSteelTarget ? 0.065 + Math.random() * 0.025 : 0.08 + Math.random() * 0.035;
      decal.scale.set(size, size, 1);

      const hitTarget = hit.isSteelTarget && hit.targetId ? targets.get(hit.targetId) : undefined;
      if (hitTarget) {
        if (decal.parent !== hitTarget.pivot) {
          hitTarget.pivot.add(decal);
        }
        hitTarget.pivot.updateMatrixWorld(true);
        tmpVecA.copy(hit.point).addScaledVector(hit.normal, 0.008);
        hitTarget.pivot.worldToLocal(tmpVecA);
        decal.position.copy(tmpVecA);

        hitTarget.pivot.getWorldQuaternion(tmpQuat).invert();
        tmpVecB.copy(hit.normal).applyQuaternion(tmpQuat).normalize();
        decal.quaternion.setFromUnitVectors(upAxis, tmpVecB);
        decal.rotateZ(Math.random() * Math.PI * 2);
        decal.visible = true;

        if (!hitTarget.isDown) {
          hitTarget.isDown = true;
          hitTarget.angularVel = -10.5;
          levelContext.targetsHitCount += 1;
        } else {
          hitTarget.angularVel = 2.4;
        }
      } else {
        if (decal.parent !== group) {
          group.add(decal);
        }
        decal.position.copy(hit.point).addScaledVector(hit.normal, 0.008);
        decal.quaternion.setFromUnitVectors(upAxis, hit.normal);
        decal.rotateZ(Math.random() * Math.PI * 2);
        decal.visible = true;
      }
    },

    setLightingPreset,

    resetTargets(): void {
      for (const target of targetList) {
        target.isDown = false;
        target.angularVel = 3.2;
      }
      levelContext.targetsHitCount = 0;
    },

    dispose(): void {
      group.remove(life.group);
      life.dispose();
      group.remove(worldHorizon.group);
      worldHorizon.dispose();

      scene.remove(group);

      const disposedGeos = new Set<THREE.BufferGeometry>();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          if (obj.geometry && !disposedGeos.has(obj.geometry)) {
            disposedGeos.add(obj.geometry);
            obj.geometry.dispose();
          }
        }
      });

      for (const tex of extraTextures) {
        tex.dispose();
      }
      for (const mat of extraMaterials) {
        mat.dispose();
      }
      mats.dispose();

      colliders.length = 0;
      shootableMeshes.length = 0;
    },
  };

  // Freeze static world matrices so Three.js skips redundant per-frame matrix updates
  const dynamicObjects = new Set<THREE.Object3D>([
    sunLight,
    sunLight.target,
    life.group,
    poolWaterMesh,
  ]);
  for (const target of targetList) dynamicObjects.add(target.pivot);
  for (const decal of decalPool) dynamicObjects.add(decal);
  for (const p of impactParticles) dynamicObjects.add(p.mesh);

  group.updateMatrixWorld(true);
  const freezeStatic = (obj: THREE.Object3D): void => {
    if (dynamicObjects.has(obj)) return;
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
    obj.matrixWorldAutoUpdate = false;
    for (let i = 0; i < obj.children.length; i++) {
      freezeStatic(obj.children[i]);
    }
  };
  freezeStatic(group);

  setLightingPreset(initialPreset);
  return levelContext;
}
