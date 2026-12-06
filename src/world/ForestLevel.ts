import * as THREE from 'three';
import type {
  BodycamSettings,
  ColliderBox,
  EnemySpawnSpec,
  LevelContext,
  TargetHitResult,
} from '../types/bodycam';
import { createForestMaterialLibrary, type ForestMaterialLibrary } from './ForestTextures';
import { createAtmosphericLife, type FoliageClusterAnchor } from './AtmosphericLife';
import { resetFoliageShaders, updateFoliageShaderTime } from './FoliageShaders';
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

/** Deterministic PRNG for consistent forest layout, trees, rocks, and rain */
function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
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
  const rnd = makeRng(0x6c42d9);

  const dust = ctx.createRadialGradient(cx, cy, 18, cx, cy, 118);
  dust.addColorStop(0, 'rgba(12, 12, 12, 0.96)');
  dust.addColorStop(0.28, 'rgba(28, 26, 23, 0.88)');
  dust.addColorStop(0.46, 'rgba(116, 110, 100, 0.62)');
  dust.addColorStop(0.68, 'rgba(84, 80, 74, 0.24)');
  dust.addColorStop(1, 'rgba(60, 58, 54, 0)');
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
  spallGrad.addColorStop(0, 'rgba(22, 20, 18, 0.92)');
  spallGrad.addColorStop(0.55, 'rgba(88, 84, 76, 0.78)');
  spallGrad.addColorStop(0.88, 'rgba(148, 142, 130, 0.56)');
  spallGrad.addColorStop(1, 'rgba(104, 100, 94, 0.15)');
  ctx.fillStyle = spallGrad;
  ctx.fill();

  const scorch = ctx.createRadialGradient(cx, cy, 8, cx, cy, 48);
  scorch.addColorStop(0, 'rgba(6, 6, 7, 0.96)');
  scorch.addColorStop(0.5, 'rgba(16, 16, 17, 0.78)');
  scorch.addColorStop(1, 'rgba(16, 16, 17, 0)');
  ctx.fillStyle = scorch;
  ctx.beginPath();
  ctx.arc(cx, cy, 48, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < 9; i++) {
    let ang = (i / 9) * Math.PI * 2 + (rnd() - 0.5) * 0.42;
    let x = cx + Math.cos(ang) * 22;
    let y = cy + Math.sin(ang) * 22;
    const segs = 4 + ((rnd() * 4) | 0);
    ctx.strokeStyle = `rgba(12, 12, 12, ${(0.55 + rnd() * 0.35).toFixed(2)})`;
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

  ctx.fillStyle = '#050505';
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

/** Crisp vertical rain streak sprite texture for pooled falling rain Points */
function createRainStreakTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 64;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(8, 0, 8, 64);
  grad.addColorStop(0.0, 'rgba(220, 235, 255, 0.0)');
  grad.addColorStop(0.22, 'rgba(220, 235, 255, 0.45)');
  grad.addColorStop(0.65, 'rgba(235, 245, 255, 0.92)');
  grad.addColorStop(0.92, 'rgba(255, 255, 255, 0.78)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(6, 0, 4, 64);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Soft volumetric god-ray shaft texture for harsh_sun preset */
function createSunbeamTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const horiz = ctx.createLinearGradient(0, 0, 64, 0);
  horiz.addColorStop(0.0, 'rgba(255, 238, 190, 0.0)');
  horiz.addColorStop(0.32, 'rgba(255, 240, 200, 0.55)');
  horiz.addColorStop(0.5, 'rgba(255, 246, 214, 0.85)');
  horiz.addColorStop(0.68, 'rgba(255, 240, 200, 0.55)');
  horiz.addColorStop(1.0, 'rgba(255, 238, 190, 0.0)');
  ctx.fillStyle = horiz;
  ctx.fillRect(0, 0, 64, 256);

  ctx.globalCompositeOperation = 'destination-in';
  const vert = ctx.createLinearGradient(0, 0, 0, 256);
  vert.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  vert.addColorStop(0.18, 'rgba(255, 255, 255, 0.85)');
  vert.addColorStop(0.75, 'rgba(255, 255, 255, 0.48)');
  vert.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = vert;
  ctx.fillRect(0, 0, 64, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Soft translucent horizontal drifting forest ground-fog ribbon texture */
function createFogRibbonTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rnd = makeRng(0x9f3c21);

  ctx.clearRect(0, 0, w, h);

  // Layered wispy mist puffs fading softly toward all 4 borders
  for (let i = 0; i < 18; i++) {
    const cx = w * (0.18 + rnd() * 0.64);
    const cy = h * (0.3 + rnd() * 0.42);
    const rx = 38 + rnd() * 68;
    const ry = 18 + rnd() * 28;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
    const a = (0.14 + rnd() * 0.14).toFixed(3);
    g.addColorStop(0, `rgba(255, 255, 255, ${a})`);
    g.addColorStop(0.55, `rgba(245, 250, 255, ${(Number(a) * 0.48).toFixed(3)})`);
    g.addColorStop(1, 'rgba(240, 248, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Soft edge feather mask so ribbon planes never show hard borders
  ctx.globalCompositeOperation = 'destination-in';
  const hMask = ctx.createLinearGradient(0, 0, w, 0);
  hMask.addColorStop(0.0, 'rgba(255,255,255,0)');
  hMask.addColorStop(0.18, 'rgba(255,255,255,1)');
  hMask.addColorStop(0.82, 'rgba(255,255,255,1)');
  hMask.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = hMask;
  ctx.fillRect(0, 0, w, h);

  const vMask = ctx.createLinearGradient(0, 0, 0, h);
  vMask.addColorStop(0.0, 'rgba(255,255,255,0)');
  vMask.addColorStop(0.28, 'rgba(255,255,255,1)');
  vMask.addColorStop(0.76, 'rgba(255,255,255,0.85)');
  vMask.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = vMask;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Weathered wooden trail / ranger station sign texture */
function createForestSignTexture(title: string, subtitle: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#251d16';
  ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = '#4e3c2b';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 496, 176);

  ctx.fillStyle = '#dfd4be';
  ctx.font = '700 42px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, 74);

  ctx.fillStyle = '#a89f8b';
  ctx.font = '600 22px monospace';
  ctx.fillText(subtitle, 256, 134);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Radio & comms rack glowing status screen texture */
function createCommsPanelTexture(label: string, accentHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#090d10';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = 'rgba(120, 140, 150, 0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 248, 120);

  ctx.fillStyle = accentHex;
  ctx.font = '700 20px monospace';
  ctx.fillText(label, 14, 30);

  // Waveform / signal bars
  for (let i = 0; i < 16; i++) {
    const h = 14 + ((i * 23) % 42);
    ctx.fillStyle = i % 5 === 0 ? '#ff5544' : accentHex;
    ctx.fillRect(16 + i * 14, 108 - h, 8, h);
  }

  const tex = new THREE.CanvasTexture(c);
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

interface ImpactParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  active: boolean;
}

interface SwayingTree {
  canopy: THREE.Group;
  phase: number;
  speed: number;
  amp: number;
}

interface PuddleRipple {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  phase: number;
  speed: number;
  maxScale: number;
}

interface ForestLightFixture {
  light: THREE.PointLight;
  bulbMat?: THREE.MeshStandardMaterial;
  kind: 'lantern' | 'beacon' | 'flare' | 'worklight' | 'fire';
  baseIntensity: number;
  phase: number;
}

interface FireFlameEntity {
  mesh: THREE.Mesh;
  baseScaleY: number;
  baseScaleXZ: number;
  phase: number;
  speed: number;
}

interface FogRibbonEntity {
  mesh: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  driftDirX: number;
  driftDirZ: number;
  driftSpeed: number;
  driftSpan: number;
  phase: number;
}

// ============================================================================
// Main Builder — BLACKWOOD FOREST (76m × 76m Dark Wet Guerrilla Warfare Hellscape)
// ============================================================================

export function buildForestLevel(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  initialPreset: BodycamSettings['lightingPreset'] = 'night_raid'
): LevelContext {
  const group = new THREE.Group();
  group.name = 'ForestLevel';
  scene.add(group);

  const colliders: ColliderBox[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const maxAniso =
    typeof renderer?.capabilities?.getMaxAnisotropy === 'function'
      ? renderer.capabilities.getMaxAnisotropy()
      : 16;
  const mats: ForestMaterialLibrary = createForestMaterialLibrary(maxAniso);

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
  const puddleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b1218,
      roughness: 0.06,
      metalness: 0.35,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    })
  );
  const truckPaintMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x262e24,
      roughness: 0.56,
      metalness: 0.32,
    })
  );
  const rubberTireMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x151618,
      roughness: 0.88,
      metalness: 0.05,
    })
  );
  const truckGlassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x101820,
      roughness: 0.14,
      metalness: 0.45,
      transparent: true,
      opacity: 0.84,
    })
  );
  const headlightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4b4,
      emissive: 0xffcc7a,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    })
  );
  const taillightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc8221a,
      emissive: 0xff2218,
      emissiveIntensity: 1.6,
      roughness: 0.25,
    })
  );
  const mattressMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x454a3d,
      roughness: 0.92,
      metalness: 0.02,
    })
  );
  const crateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4432,
      roughness: 0.78,
      metalness: 0.12,
    })
  );
  const barbedWireMat = mats.barbedWireSteel;
  const mossStrandMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x354627,
      roughness: 0.94,
      metalness: 0.0,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    })
  );
  const coalEmberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a1008,
      emissive: 0xff3b08,
      emissiveIntensity: 2.2,
      roughness: 0.88,
    })
  );
  const flameOuterMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xff5a12,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const flameInnerMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffcc44,
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const flareBodyMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xaa1a14,
      roughness: 0.58,
      metalness: 0.1,
    })
  );
  const flareTipMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff4230,
      emissive: 0xff2614,
      emissiveIntensity: 3.4,
      roughness: 0.25,
    })
  );

  // Box / wall builder helpers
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
      material === mats.weatheredTimber ||
      material === mats.mossyBark ||
      material === mats.revetmentTimber
        ? 'wood'
        : material === mats.darkMetal ||
            material === mats.corrugatedTin ||
            material === mats.barbedWireSteel ||
            material === truckPaintMat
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
  // 1. WET FOREST FLOOR, MUDDY LOGGING TRAIL & SHALLOW CREEK + FOOTBRIDGE
  //    Compound Footprint: 76m × 76m (X: -38..+38, Z: -38..+38)
  // ==========================================================================

  // Primary wet forest floor slab (flush at Y = 0)
  addBox(78.0, 0.3, 78.0, 0, -0.15, 0, mats.wetForestFloor, {
    tileSize: 4.5,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'forest-floor',
  });

  // Winding muddy logging trail cutting South -> North (flush at Y = 0.008)
  const trailSegments: Array<{ x: number; z: number; w: number; d: number; rotY: number }> = [
    { x: 0.0, z: 31.0, w: 5.4, d: 13.0, rotY: 0.0 },
    { x: -0.7, z: 19.5, w: 5.0, d: 12.0, rotY: 0.11 },
    { x: -1.5, z: 8.5, w: 4.8, d: 12.5, rotY: 0.04 },
    { x: -1.5, z: -10.5, w: 4.8, d: 11.5, rotY: -0.09 },
    { x: 0.5, z: -20.5, w: 4.9, d: 12.0, rotY: -0.22 },
    { x: 4.2, z: -29.5, w: 4.8, d: 11.5, rotY: -0.35 },
    // West spur to Ranger Cabin porch
    { x: -6.8, z: 8.2, w: 8.2, d: 3.4, rotY: 0.04 },
    // East spur to Tactical Camp Clearing
    { x: 7.2, z: 18.8, w: 12.5, d: 3.6, rotY: -0.06 },
    // Bunker approach spur
    { x: 6.5, z: -21.0, w: 9.2, d: 3.8, rotY: 0.0 },
  ];

  for (const seg of trailSegments) {
    addBox(seg.w, 0.02, seg.d, seg.x, 0.002, seg.z, mats.dirtTrack, {
      tileSize: 3.2,
      collide: false,
      castShadow: false,
      receiveShadow: true,
      rotY: seg.rotY,
      tag: 'muddy-trail',
    });
  }

  // Shallow Forest Creek / Drainage Bed running East-West around Z = -2.0
  // Built from meandering water & dark wet-stone channel segments (flush/walkable)
  const creekSegments: Array<{ x: number; z: number; w: number; d: number; rotY: number }> = [
    { x: -30.5, z: -3.2, w: 15.0, d: 4.2, rotY: -0.08 },
    { x: -16.5, z: -2.4, w: 14.5, d: 4.3, rotY: -0.04 },
    { x: -2.0, z: -2.0, w: 15.5, d: 4.4, rotY: 0.02 },
    { x: 12.5, z: -1.6, w: 15.0, d: 4.3, rotY: 0.05 },
    { x: 27.5, z: -0.8, w: 17.0, d: 4.4, rotY: 0.04 },
  ];
  const creekWaterMeshes: THREE.Mesh[] = [];
  for (const cs of creekSegments) {
    // Dark damp creek gravel bed slightly below water
    addBox(cs.w, 0.04, cs.d + 0.7, cs.x, -0.015, cs.z, mats.wetBoulder, {
      tileSize: 2.8,
      collide: false,
      castShadow: false,
      receiveShadow: true,
      rotY: cs.rotY,
      shootable: false,
    });
    // Reflective shallow creek water surface
    const waterPlane = new THREE.Mesh(new THREE.PlaneGeometry(cs.w, cs.d), mats.creekWater);
    waterPlane.rotation.x = -Math.PI * 0.5;
    waterPlane.rotation.z = -cs.rotY;
    waterPlane.position.set(cs.x, 0.016, cs.z);
    waterPlane.receiveShadow = true;
    group.add(waterPlane);
    creekWaterMeshes.push(waterPlane);
  }

  // Sturdy Wooden Plank Footbridge crossing the creek at X = -1.5, Z = -2.0
  // Wide (4.4m) and flush at Y = 0.025 (collide: false on deck) for seamless Y=0 crossing
  const bridgeX = -1.5;
  const bridgeZ = -2.0;
  const plankCount = 17;
  for (let i = 0; i < plankCount; i++) {
    const pz = bridgeZ - 3.2 + i * 0.4;
    addBox(4.3, 0.05, 0.34, bridgeX, 0.025, pz, mats.weatheredTimber, {
      tileSize: 2.0,
      collide: false,
      castShadow: false,
      receiveShadow: true,
      tag: 'bridge-plank',
    });
  }
  // Bridge side stringers & timber safety rails (outside the 4.1m clear walkway)
  for (const side of [-1, 1]) {
    const rx = bridgeX + side * 2.22;
    // Curb beam
    addBox(0.18, 0.16, 6.8, rx, 0.08, bridgeZ, mats.weatheredTimber, {
      tileSize: 2.0,
      collide: true,
      tag: 'bridge-curb',
    });
    // Top handrail
    addBox(0.14, 0.12, 6.8, rx, 0.98, bridgeZ, mats.weatheredTimber, {
      tileSize: 2.0,
      collide: true,
      tag: 'bridge-rail',
    });
    // Mid rail
    addBox(0.1, 0.08, 6.8, rx, 0.56, bridgeZ, mats.weatheredTimber, {
      tileSize: 2.0,
      collide: false,
    });
    // 4 Support posts per side
    for (const pz of [-5.2, -3.1, -0.9, 1.2]) {
      addBox(0.18, 1.12, 0.18, rx, 0.56, pz, mats.weatheredTimber, {
        tileSize: 1.5,
        collide: true,
        tag: 'bridge-post',
      });
    }
  }

  // Reflective shallow rain puddles along the muddy trail & clearings + animated ripple rings
  const puddleCoords: Array<[number, number, number, number]> = [
    [0.4, 27.5, 2.3, 1.5],
    [-1.2, 16.5, 2.6, 1.6],
    [-1.9, 5.2, 2.2, 1.4],
    [-6.2, 8.6, 1.9, 1.3],
    [7.8, 18.4, 2.4, 1.5],
    [-1.2, -9.8, 2.5, 1.6],
    [1.6, -19.2, 2.6, 1.7],
    [5.8, -21.2, 2.0, 1.4],
    [14.2, 12.2, 2.1, 1.4],
  ];
  const puddleGeo = new THREE.CircleGeometry(1, 20);
  const rippleGeo = new THREE.RingGeometry(0.18, 0.25, 20);
  const puddleRipples: PuddleRipple[] = [];

  for (let i = 0; i < puddleCoords.length; i++) {
    const [px, pz, sx, sz] = puddleCoords[i];
    const p = new THREE.Mesh(puddleGeo, puddleMat);
    p.rotation.x = -Math.PI * 0.5;
    p.scale.set(sx, sz, 1);
    p.position.set(px, 0.014, pz);
    p.receiveShadow = true;
    group.add(p);

    // 2 expanding rain-splash ripple rings per puddle
    for (let r = 0; r < 2; r++) {
      const rMat = trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xbfd4e6,
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
        })
      );
      const ring = new THREE.Mesh(rippleGeo, rMat);
      ring.rotation.x = -Math.PI * 0.5;
      ring.position.set(
        px + (r === 0 ? -0.35 : 0.42),
        0.019,
        pz + (r === 0 ? 0.25 : -0.3)
      );
      group.add(ring);
      puddleRipples.push({
        mesh: ring,
        mat: rMat,
        phase: (i * 0.37 + r * 0.53) % 1,
        speed: 0.72 + (i % 3) * 0.14,
        maxScale: 1.45 + (r % 2) * 0.4,
      });
    }
  }

  // Trailhead Wooden Sign near South Spawn
  const trailSignTex = trackTex(
    createForestSignTexture('BLACKWOOD SECTOR 4', 'CABIN W  •  BUNKER NE  •  CAMP SE')
  );
  const trailSignMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: trailSignTex,
      roughness: 0.72,
      metalness: 0.08,
    })
  );
  addBox(0.14, 2.2, 0.14, 3.6, 1.1, 27.6, mats.weatheredTimber, { tag: 'sign-post' });
  addBox(0.14, 2.2, 0.14, 5.4, 1.1, 27.6, mats.weatheredTimber, { tag: 'sign-post' });
  addBox(2.15, 0.85, 0.1, 4.5, 1.85, 27.6, trailSignMat, {
    tileSize: 2.15,
    collide: false,
    tag: 'trail-sign',
  });

  // ==========================================================================
  // 2. ENTERABLE WEATHERED RANGER / LOGGING CABIN (WEST CLEARING)
  //    Footprint: X: -24.0..-13.0 (11m), Z: +3.0..+13.0 (10m), Porch X: -13.0..-10.2
  // ==========================================================================
  const CABIN_H = 3.4;
  const CABIN_T = 0.28;

  // Flush timber cabin floor & front porch deck (Y = 0.015, non-colliding)
  addBox(11.2, 0.03, 10.2, -18.5, 0.012, 8.0, mats.weatheredTimber, {
    tileSize: 2.2,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'cabin-floor',
  });
  addBox(2.9, 0.03, 10.2, -11.55, 0.012, 8.0, mats.weatheredTimber, {
    tileSize: 2.0,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'cabin-porch',
  });

  // East front wall (X = -13.0): Wide 2.4m doorway at Z: 6.8..9.2 + open window at Z: 10.2..12.0
  addWallZ(3.0, 6.8, -13.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');
  addWallZ(6.8, 9.2, -13.0, CABIN_T, 2.55, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-lintel', false);
  addWallZ(9.2, 10.2, -13.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');
  // East window sill & header
  addWallZ(10.2, 12.0, -13.0, CABIN_T, 0, 1.05, mats.weatheredTimber, 2.4, 'cabin-sill');
  addWallZ(10.2, 12.0, -13.0, CABIN_T, 2.35, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-header', false);
  addWallZ(12.0, 13.0, -13.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');

  // North wall (Z = +3.0): Wide 2.4m rear doorway at X: -20.6..-18.2
  addWallX(-24.0, -20.6, 3.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');
  addWallX(-20.6, -18.2, 3.0, CABIN_T, 2.55, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-lintel', false);
  addWallX(-18.2, -13.0, 3.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');

  // South wall (Z = +13.0): Wide open window at X: -20.5..-16.5
  addWallX(-24.0, -20.5, 13.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');
  addWallX(-20.5, -16.5, 13.0, CABIN_T, 0, 1.05, mats.weatheredTimber, 2.4, 'cabin-sill');
  addWallX(-20.5, -16.5, 13.0, CABIN_T, 2.35, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-header', false);
  addWallX(-16.5, -13.0, 13.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');

  // West wall (X = -24.0): Open window at Z: 6.5..9.5
  addWallZ(3.0, 6.5, -24.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');
  addWallZ(6.5, 9.5, -24.0, CABIN_T, 0, 1.05, mats.weatheredTimber, 2.4, 'cabin-sill');
  addWallZ(6.5, 9.5, -24.0, CABIN_T, 2.35, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-header', false);
  addWallZ(9.5, 13.0, -24.0, CABIN_T, 0, CABIN_H, mats.weatheredTimber, 2.4, 'cabin-wall');

  // Pitched corrugated tin cabin roof (North & South slopes) + Porch canopy
  addBox(12.2, 0.14, 6.2, -18.5, 4.18, 5.4, mats.corrugatedTin, {
    tileSize: 2.2,
    collide: false,
    rotX: -0.26,
    tag: 'cabin-roof',
  });
  addBox(12.2, 0.14, 6.2, -18.5, 4.18, 10.6, mats.corrugatedTin, {
    tileSize: 2.2,
    collide: false,
    rotX: 0.26,
    tag: 'cabin-roof',
  });
  // Roof ridge beam & gable end triangles (approximated with stepped beams)
  addBox(12.3, 0.24, 0.26, -18.5, 4.96, 8.0, mats.weatheredTimber, { collide: false });
  // Covered front porch tin overhang & 4 support posts
  addBox(3.4, 0.12, 10.8, -11.5, 3.22, 8.0, mats.corrugatedTin, {
    tileSize: 2.0,
    collide: false,
    rotZ: -0.14,
  });
  for (const pz of [3.2, 6.2, 9.8, 12.8]) {
    addBox(0.2, 3.1, 0.2, -10.25, 1.55, pz, mats.weatheredTimber, {
      tileSize: 1.5,
      collide: true,
      tag: 'porch-post',
    });
  }
  // Porch railing on North & South porch edges (leaving wide front approach X=-10.25, Z: 6.2..9.8 wide open!)
  addBox(0.12, 0.9, 2.8, -10.25, 0.55, 4.7, mats.weatheredTimber, { collide: true, tag: 'porch-rail' });
  addBox(0.12, 0.9, 2.8, -10.25, 0.55, 11.3, mats.weatheredTimber, { collide: true, tag: 'porch-rail' });

  // Cabin Interior CQB Props (radio desk, bunks, crates, wood stove — central area clear!)
  // Radio desk against NW wall
  addBox(1.2, 0.85, 2.4, -23.1, 0.425, 4.8, mats.weatheredTimber, { tag: 'cabin-desk' });
  const radioTex = trackTex(createCommsPanelTexture('CH-07 FOREST', '#4cff9c'));
  const radioMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: radioTex,
      emissiveMap: radioTex,
      emissive: 0x35c97a,
      emissiveIntensity: 1.1,
      roughness: 0.35,
    })
  );
  addBox(0.45, 0.38, 0.82, -23.2, 1.04, 4.8, radioMat, {
    tileSize: 0.82,
    collide: false,
  });
  // Timber bunk bed in SW corner
  addBox(2.1, 0.14, 1.05, -22.6, 0.52, 11.9, mats.weatheredTimber, { tag: 'cabin-bunk' });
  addBox(1.98, 0.16, 0.96, -22.6, 0.67, 11.9, mattressMat, { collide: false });
  addBox(2.1, 0.14, 1.05, -22.6, 1.52, 11.9, mats.weatheredTimber, { collide: false });
  addBox(1.98, 0.16, 0.96, -22.6, 1.67, 11.9, mattressMat, { collide: false });
  // Supply crates in SE corner
  addBox(1.1, 0.85, 1.0, -14.3, 0.425, 11.9, crateMat, { tag: 'cabin-crate' });
  addBox(0.8, 0.65, 0.8, -15.5, 0.325, 12.1, crateMat, { tag: 'cabin-crate' });
  // Cast-iron wood stove & stovepipe in NE corner
  addBox(0.85, 0.95, 0.85, -14.1, 0.475, 4.1, mats.darkMetal, { tag: 'cabin-stove' });
  const stovePipe = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 3.6, 10), mats.darkMetal);
  stovePipe.position.set(-14.1, 2.75, 4.1);
  stovePipe.castShadow = true;
  group.add(stovePipe);

  // ==========================================================================
  // 3. ENTERABLE MOSSY CONCRETE COMMS BUNKER (NORTH-EAST RIDGE)
  //    Footprint: X: +11.0..+23.0 (12m), Z: -26.0..-16.0 (10m)
  // ==========================================================================
  const BUNKER_H = 3.3;
  const BUNKER_T = 0.42;

  // Concrete bunker floor slab (flush at Y = 0.012, non-colliding)
  addBox(12.2, 0.03, 10.2, 17.0, 0.012, -21.0, mats.bunkerConcrete, {
    tileSize: 2.6,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'bunker-floor',
  });

  // Heavy reinforced concrete bunker roof + parapet rim
  addBox(12.6, 0.38, 10.6, 17.0, BUNKER_H + 0.19, -21.0, mats.bunkerConcrete, {
    tileSize: 3.0,
    collide: false,
    tag: 'bunker-roof',
  });
  addWallX(10.8, 23.2, -26.1, 0.3, BUNKER_H + 0.38, BUNKER_H + 0.9, mats.bunkerConcrete, 2.4, 'bunker-parapet', false);
  addWallX(10.8, 23.2, -15.9, 0.3, BUNKER_H + 0.38, BUNKER_H + 0.9, mats.bunkerConcrete, 2.4, 'bunker-parapet', false);
  addWallZ(-26.1, -15.9, 10.9, 0.3, BUNKER_H + 0.38, BUNKER_H + 0.9, mats.bunkerConcrete, 2.4, 'bunker-parapet', false);
  addWallZ(-26.1, -15.9, 23.1, 0.3, BUNKER_H + 0.38, BUNKER_H + 0.9, mats.bunkerConcrete, 2.4, 'bunker-parapet', false);

  // West wall (X = +11.0): Wide 2.4m doorway at Z: -22.2..-19.8 + firing slit at Z: -18.8..-16.8
  addWallZ(-26.0, -22.2, 11.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');
  addWallZ(-22.2, -19.8, 11.0, BUNKER_T, 2.55, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-lintel', false);
  addWallZ(-19.8, -18.8, 11.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');
  // Firing slit facing logging trail
  addWallZ(-18.8, -16.8, 11.0, BUNKER_T, 0, 1.25, mats.bunkerConcrete, 2.6, 'bunker-slit-sill');
  addWallZ(-18.8, -16.8, 11.0, BUNKER_T, 1.98, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-slit-top', false);
  addWallZ(-16.8, -16.0, 11.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');

  // South wall (Z = -16.0): Wide 2.4m doorway at X: +15.8..+18.2 + two firing slits
  addWallX(11.0, 12.2, -16.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');
  addWallX(12.2, 14.6, -16.0, BUNKER_T, 0, 1.25, mats.bunkerConcrete, 2.6, 'bunker-slit-sill');
  addWallX(12.2, 14.6, -16.0, BUNKER_T, 1.98, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-slit-top', false);
  addWallX(14.6, 15.8, -16.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');
  addWallX(15.8, 18.2, -16.0, BUNKER_T, 2.55, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-lintel', false);
  addWallX(18.2, 19.4, -16.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');
  addWallX(19.4, 21.8, -16.0, BUNKER_T, 0, 1.25, mats.bunkerConcrete, 2.6, 'bunker-slit-sill');
  addWallX(19.4, 21.8, -16.0, BUNKER_T, 1.98, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-slit-top', false);
  addWallX(21.8, 23.0, -16.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');

  // North & East solid concrete walls
  addWallX(11.0, 23.0, -26.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');
  addWallZ(-26.0, -16.0, 23.0, BUNKER_T, 0, BUNKER_H, mats.bunkerConcrete, 2.6, 'bunker-wall');

  // Rooftop Comms Mast & Dish
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 5.2, 8), mats.darkMetal);
  mast.position.set(20.6, BUNKER_H + 2.95, -24.2);
  mast.castShadow = true;
  group.add(mast);
  const dish = new THREE.Mesh(
    new THREE.CylinderGeometry(0.85, 0.25, 0.35, 14, 1, true),
    mats.darkMetal
  );
  dish.position.set(20.6, BUNKER_H + 4.4, -23.7);
  dish.rotation.x = Math.PI * 0.38;
  dish.rotation.z = 0.25;
  group.add(dish);

  // Bunker Interior Comms Racks & Tactical Map Table
  const bunkerScreenTex = trackTex(createCommsPanelTexture('RELAY-09 ONLINE', '#ff6448'));
  const bunkerScreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: bunkerScreenTex,
      emissiveMap: bunkerScreenTex,
      emissive: 0xd84030,
      emissiveIntensity: 1.25,
      roughness: 0.3,
    })
  );
  for (let i = 0; i < 3; i++) {
    const rx = 14.0 + i * 2.1;
    addBox(1.2, 2.25, 0.85, rx, 1.125, -25.1, mats.darkMetal, { tag: 'comms-rack' });
    addBox(0.92, 0.45, 0.06, rx, 1.55, -24.64, bunkerScreenMat, {
      tileSize: 0.92,
      collide: false,
    });
  }
  // Map table along East wall
  addBox(1.1, 0.88, 2.8, 21.8, 0.44, -20.5, mats.darkMetal, { tag: 'bunker-table' });
  // Exterior bunker sandbag flank along NW approach
  addBox(0.95, 0.92, 3.2, 9.6, 0.46, -24.2, mats.sandbagCanvas, {
    tileSize: 1.4,
    tag: 'bunker-sandbags',
  });

  // ==========================================================================
  // 4. WATCHTOWER BASE & TACTICAL CAMP CLEARING (SOUTH-EAST)
  //    Centered around X: +12..+26, Z: +11..+25
  // ==========================================================================

  // Timber Watchtower Base centered at (21.0, 0, 15.0) — 4.4m clear span between legs!
  const wtX = 21.0;
  const wtZ = 15.0;
  const wtHalf = 2.2;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      addBox(0.34, 7.2, 0.34, wtX + sx * wtHalf, 3.6, wtZ + sz * wtHalf, mats.weatheredTimber, {
        tileSize: 2.0,
        collide: true,
        tag: 'watchtower-leg',
      });
    }
  }
  // Elevated platform (Y = 4.6), railings (Y = 5.4), and corrugated tin shelter roof (Y = 7.3)
  addBox(5.1, 0.22, 5.1, wtX, 4.6, wtZ, mats.weatheredTimber, { tileSize: 2.2, collide: false });
  addBox(5.1, 0.95, 0.14, wtX, 5.18, wtZ - 2.48, mats.weatheredTimber, { collide: false });
  addBox(5.1, 0.95, 0.14, wtX, 5.18, wtZ + 2.48, mats.weatheredTimber, { collide: false });
  addBox(0.14, 0.95, 5.1, wtX - 2.48, 5.18, wtZ, mats.weatheredTimber, { collide: false });
  addBox(0.14, 0.95, 5.1, wtX + 2.48, 5.18, wtZ, mats.weatheredTimber, { collide: false });
  addBox(5.6, 0.14, 5.6, wtX, 7.28, wtZ, mats.corrugatedTin, {
    tileSize: 2.2,
    collide: false,
    rotZ: 0.08,
  });
  // High cross-bracing (Y > 2.9 so player walks cleanly underneath)
  addBox(4.4, 0.14, 0.14, wtX, 3.3, wtZ - wtHalf, mats.weatheredTimber, { collide: false });
  addBox(4.4, 0.14, 0.14, wtX, 3.3, wtZ + wtHalf, mats.weatheredTimber, { collide: false });

  // Sandbag & Crate Barricade protecting the camp clearing facing the logging trail
  addBox(0.95, 0.95, 3.6, 12.6, 0.475, 14.8, mats.sandbagCanvas, {
    tileSize: 1.4,
    tag: 'camp-sandbags',
  });
  addBox(2.6, 0.92, 0.95, 14.2, 0.46, 12.6, mats.sandbagCanvas, {
    tileSize: 1.4,
    tag: 'camp-sandbags',
  });
  addBox(1.3, 0.95, 1.1, 14.5, 0.475, 15.8, crateMat, { tag: 'camp-crate' });
  addBox(0.95, 0.72, 0.95, 14.6, 1.31, 15.8, crateMat, { collide: false });

  // Tactical Tripod Worklight at (16.2, 0, 18.8)
  const tripodStand = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 2.35, 8), mats.darkMetal);
  tripodStand.position.set(16.2, 1.175, 18.8);
  tripodStand.castShadow = true;
  group.add(tripodStand);
  addBox(0.7, 0.36, 0.24, 16.2, 2.38, 18.8, mats.darkMetal, {
    collide: false,
    rotY: 0.65,
  });

  // Glowing Red Road-Flare on the mud at (11.2, 0.04, 19.5)
  const flareBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.04, 0.04, 0.32, 8),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xaa1a14, roughness: 0.6 }))
  );
  flareBody.position.set(11.2, 0.045, 19.5);
  flareBody.rotation.z = Math.PI * 0.5;
  flareBody.rotation.y = 0.4;
  group.add(flareBody);

  // Muddy Parked Tactical Off-Road Truck/SUV as hard cover at (15.8, 0, 23.4), yaw = -0.35
  const buildTacticalTruck = (tx: number, tz: number, rotY: number): void => {
    const truck = new THREE.Group();
    truck.position.set(tx, 0, tz);
    truck.rotation.y = rotY;
    group.add(truck);

    const addPart = (
      w: number,
      h: number,
      d: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ): void => {
      const m = new THREE.Mesh(createTiledBox(w, h, d, 2.0), mat);
      m.position.set(px, py, pz);
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.material = 'metal';
      truck.add(m);
      shootableMeshes.push(m);
    };

    // Lower chassis & hood + pickup bed
    addPart(2.15, 0.88, 5.1, 0, 0.84, 0, truckPaintMat);
    // Cab greenhouse
    addPart(1.98, 0.82, 2.1, 0, 1.66, -0.35, truckPaintMat);
    // Tinted windshield & side windows
    addPart(1.86, 0.62, 2.14, 0, 1.66, -0.35, truckGlassMat);
    // Heavy steel bullbar & rear bumper
    addPart(2.1, 0.38, 0.28, 0, 0.68, -2.62, mats.darkMetal);
    addPart(2.15, 0.28, 0.24, 0, 0.62, 2.6, mats.darkMetal);
    // Roof rack
    addPart(1.85, 0.1, 1.85, 0, 2.12, -0.35, mats.darkMetal);
    // Headlights & Taillights
    addPart(0.36, 0.18, 0.08, -0.72, 0.96, -2.56, headlightMat);
    addPart(0.36, 0.18, 0.08, 0.72, 0.96, -2.56, headlightMat);
    addPart(0.34, 0.2, 0.08, -0.78, 0.98, 2.56, taillightMat);
    addPart(0.34, 0.2, 0.08, 0.78, 0.98, 2.56, taillightMat);

    // 4 chunky off-road tires
    const wheelGeo = new THREE.CylinderGeometry(0.44, 0.44, 0.34, 14);
    for (const wx of [-1.02, 1.02]) {
      for (const wz of [-1.58, 1.58]) {
        const w = new THREE.Mesh(wheelGeo, rubberTireMat);
        w.rotation.z = Math.PI * 0.5;
        w.position.set(wx, 0.44, wz);
        w.castShadow = true;
        w.receiveShadow = true;
        truck.add(w);
      }
    }

    // Single clean collider wrapping the truck footprint
    truck.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(truck);
    colliders.push({ box, tag: 'tactical-truck' });
  };
  buildTacticalTruck(15.8, 23.4, -0.35);

  // ==========================================================================
  // 5. 144+ ULTRA-DENSE ORGANIC WOODS (DOUGLAS FIRS, SPRUCES & BLASTED SNAGS),
  //    FALLEN LOGS & MOSSY GRANITE BOULDERS
  // ==========================================================================
  const rng = makeRng(0x4b1a7f);
  const swayingTrees: SwayingTree[] = [];
  const fireFlames: FireFlameEntity[] = [];

  /**
   * Builds a shared procedural conifer bough whorl geometry composed of radiating,
   * arched, drooping feathered needle-bough branch fans (with 3D V-arch cross-section
   * and optional crown leader tufts) so trees have crisp organic silhouettes instead
   * of smooth geometric cones while keeping draw calls low.
   */
  const createConiferBoughTierGeometry = (cfg: {
    seed: number;
    primaryFans: number;
    upperFans: number;
    length: number;
    width: number;
    droop: number;
    innerRadius: number;
    arch: number;
    tipCurl: number;
    addCrownSpire?: boolean;
  }): THREE.BufferGeometry => {
    const tierRng = makeRng(cfg.seed);
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let vertexCursor = 0;

    const pushBranchFan = (
      azim: number,
      fanLen: number,
      fanWidth: number,
      yBase: number,
      droopAmt: number,
      archAmt: number,
      curlAmt: number,
      innerR: number,
      roll: number,
      verticalPitch = 0
    ): void => {
      const cosA = Math.cos(azim);
      const sinA = Math.sin(azim);
      // Tangent perpendicular to radial direction in XZ
      const tanX = -sinA;
      const tanZ = cosA;
      const cosR = Math.cos(roll);
      const sinR = Math.sin(roll);

      // 3 length stations (v = 0, 0.5, 1) x 3 width stations (u = 0, 0.5, 1)
      const vSteps = [0.0, 0.5, 1.0];
      const uSteps = [0.0, 0.5, 1.0];

      for (let vi = 0; vi < 3; vi++) {
        const v = vSteps[vi];
        const radial = innerR + v * fanLen * Math.cos(verticalPitch);
        const yCurve =
          yBase +
          v * fanLen * Math.sin(verticalPitch) -
          droopAmt * v * v +
          archAmt * Math.sin(v * Math.PI) +
          (v > 0.75 ? curlAmt : 0);

        // Natural teardrop-width profile (narrow at stem, full mid-bough, tapered feathered tip)
        const widthProfile = v === 0 ? 0.58 : v === 0.5 ? 1.06 : 0.72;
        const halfW = fanWidth * 0.5 * widthProfile;

        for (let ui = 0; ui < 3; ui++) {
          const u = uSteps[ui];
          const side = (u - 0.5) * 2.0; // -1, 0, +1
          // Gentle V-arch cross-section so branches have 3D fullness from side & below
          const cupY = (1.0 - Math.abs(side)) * 0.16 * fanWidth - Math.abs(side) * 0.08 * fanWidth;
          const localSide = side * halfW;

          // Apply subtle organic per-bough roll around radial axis
          const rolledSide = localSide * cosR - cupY * sinR;
          const rolledY = localSide * sinR + cupY * cosR;

          const px = cosA * radial + tanX * rolledSide;
          const py = yCurve + rolledY;
          const pz = sinA * radial + tanZ * rolledSide;

          positions.push(px, py, pz);
          // Softly blended upward/outward foliage normal for natural canopy shading
          const nx = cosA * 0.42 + tanX * side * 0.25;
          const ny = 0.84;
          const nz = sinA * 0.42 + tanZ * side * 0.25;
          const nLen = Math.hypot(nx, ny, nz) || 1;
          normals.push(nx / nLen, ny / nLen, nz / nLen);
          uvs.push(u, v);
        }
      }

      // 4 quads (8 triangles) per branch fan
      for (let vi = 0; vi < 2; vi++) {
        for (let ui = 0; ui < 2; ui++) {
          const a = vertexCursor + vi * 3 + ui;
          const b = a + 1;
          const c = a + 3;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
      vertexCursor += 9;
    };

    // Primary radiating drooping bough whorl
    for (let i = 0; i < cfg.primaryFans; i++) {
      const azim = (i / cfg.primaryFans) * Math.PI * 2 + (tierRng() - 0.5) * 0.34;
      const len = cfg.length * (0.86 + tierRng() * 0.28);
      const wid = cfg.width * (0.88 + tierRng() * 0.24);
      const yOff = (tierRng() - 0.5) * 0.28;
      const droop = cfg.droop * (0.82 + tierRng() * 0.36);
      const roll = (tierRng() - 0.5) * 0.26;
      pushBranchFan(azim, len, wid, yOff, droop, cfg.arch, cfg.tipCurl, cfg.innerRadius, roll, 0.04);
    }

    // Secondary staggered upper-offset bough fronds for lush multi-layered crown depth
    for (let i = 0; i < cfg.upperFans; i++) {
      const azim = ((i + 0.5) / cfg.upperFans) * Math.PI * 2 + (tierRng() - 0.5) * 0.42;
      const len = cfg.length * (0.64 + tierRng() * 0.24);
      const wid = cfg.width * (0.76 + tierRng() * 0.2);
      const yOff = 0.42 + tierRng() * 0.36;
      const droop = cfg.droop * (0.45 + tierRng() * 0.28);
      const roll = (tierRng() - 0.5) * 0.3;
      pushBranchFan(azim, len, wid, yOff, droop, cfg.arch * 0.8, cfg.tipCurl * 1.1, cfg.innerRadius * 0.85, roll, 0.24);
    }

    // Optional feathery vertical crown leader tufts at the very top of the conifer
    if (cfg.addCrownSpire) {
      for (let i = 0; i < 3; i++) {
        const azim = (i / 3) * Math.PI * 2 + (tierRng() - 0.5) * 0.25;
        pushBranchFan(
          azim,
          cfg.length * 1.28,
          cfg.width * 0.72,
          0.35 + i * 0.08,
          0.08,
          0.06,
          0.04,
          0.02,
          (tierRng() - 0.5) * 0.16,
          1.22
        );
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  };

  /**
   * Builds a single merged woody branch-limb skeleton for conifer trees:
   * 3 whorls of angled tapered lateral limbs + forked secondary sub-branches
   * positioned right underneath the feathered needle-bough whorls, plus low
   * gnarled dead-branch stubs — 1 draw call per tree for crisp upward sightlines.
   */
  const createConiferBranchSkeletonGeometry = (seed: number): THREE.BufferGeometry => {
    const bRng = makeRng(seed);
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let cursor = 0;

    const pushTaperedLimb = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      r0: number,
      r1: number,
      sides = 5
    ): void => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dy, dz) || 1;
      const ax = dx / len;
      const ay = dy / len;
      const az = dz / len;

      // Construct orthonormal basis (uVec, vVec) perpendicular to limb axis
      const refX = Math.abs(ay) > 0.9 ? 1 : 0;
      const refY = Math.abs(ay) > 0.9 ? 0 : 1;
      const refZ = 0;
      let ux = refY * az - refZ * ay;
      let uy = refZ * ax - refX * az;
      let uz = refX * ay - refY * ax;
      const uLen = Math.hypot(ux, uy, uz) || 1;
      ux /= uLen;
      uy /= uLen;
      uz /= uLen;

      const vx = ay * uz - az * uy;
      const vy = az * ux - ax * uz;
      const vz = ax * uy - ay * ux;

      for (let ring = 0; ring < 2; ring++) {
        const cx = ring === 0 ? x0 : x1;
        const cy = ring === 0 ? y0 : y1;
        const cz = ring === 0 ? z0 : z1;
        const rad = ring === 0 ? r0 : r1;
        for (let s = 0; s <= sides; s++) {
          const theta = (s / sides) * Math.PI * 2;
          const ct = Math.cos(theta);
          const st = Math.sin(theta);
          const nx = ux * ct + vx * st;
          const ny = uy * ct + vy * st;
          const nz = uz * ct + vz * st;
          positions.push(cx + nx * rad, cy + ny * rad, cz + nz * rad);
          normals.push(nx, ny, nz);
          uvs.push(s / sides, ring * Math.max(0.5, len * 0.8));
        }
      }

      const stride = sides + 1;
      for (let s = 0; s < sides; s++) {
        const a = cursor + s;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
      cursor += stride * 2;
    };

    // 3 primary live-limb whorls sitting directly beneath boughGeo1..boughGeo3
    const whorlSpecs: Array<{ y: number; count: number; len: number; rBase: number; droop: number }> = [
      { y: 0.42, count: 5, len: 2.35, rBase: 0.092, droop: 0.68 },
      { y: 1.72, count: 5, len: 1.98, rBase: 0.076, droop: 0.56 },
      { y: 2.98, count: 4, len: 1.56, rBase: 0.062, droop: 0.42 },
    ];

    for (let w = 0; w < whorlSpecs.length; w++) {
      const ws = whorlSpecs[w];
      const baseSpin = w * 2.15;
      for (let i = 0; i < ws.count; i++) {
        const az = baseSpin + (i / ws.count) * Math.PI * 2 + (bRng() - 0.5) * 0.36;
        const cosA = Math.cos(az);
        const sinA = Math.sin(az);
        const lLen = ws.len * (0.86 + bRng() * 0.24);
        const midR = lLen * 0.54;
        const yStart = ws.y + (bRng() - 0.5) * 0.22;
        const yMid = yStart - ws.droop * 0.36 + 0.08;
        const yEnd = yStart - ws.droop * (0.88 + bRng() * 0.24);

        const x0 = cosA * 0.06;
        const z0 = sinA * 0.06;
        const xm = cosA * midR;
        const zm = sinA * midR;
        const x1 = cosA * lLen;
        const z1 = sinA * lLen;

        // Inner & outer arched limb segments
        pushTaperedLimb(x0, yStart, z0, xm, yMid, zm, ws.rBase, ws.rBase * 0.62, 5);
        pushTaperedLimb(xm, yMid, zm, x1, yEnd, z1, ws.rBase * 0.62, ws.rBase * 0.24, 5);

        // Forked secondary lateral sub-branch splitting off at mid-limb
        const forkSide = (i + w) % 2 === 0 ? 1 : -1;
        const forkAz = az + forkSide * (0.52 + bRng() * 0.22);
        const forkLen = lLen * (0.44 + bRng() * 0.14);
        const fx1 = xm + Math.cos(forkAz) * forkLen;
        const fz1 = zm + Math.sin(forkAz) * forkLen;
        const fy1 = yMid - ws.droop * 0.32;
        pushTaperedLimb(xm, yMid, zm, fx1, fy1, fz1, ws.rBase * 0.44, ws.rBase * 0.16, 4);
      }
    }

    // 3 low gnarled dead-branch stubs below the lowest live whorl (classic Douglas fir look)
    for (let s = 0; s < 3; s++) {
      const az = s * 2.25 + bRng() * 0.6;
      const stubLen = 0.52 + bRng() * 0.45;
      const sy = -0.35 - s * 0.42 + (bRng() - 0.5) * 0.18;
      pushTaperedLimb(
        Math.cos(az) * 0.12,
        sy,
        Math.sin(az) * 0.12,
        Math.cos(az) * (0.12 + stubLen),
        sy - 0.18 - bRng() * 0.16,
        Math.sin(az) * (0.12 + stubLen),
        0.048,
        0.018,
        4
      );
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  };

  /**
   * Builds a multi-layered Pacific Northwest red-alder / understory sapling crown
   * from arched leafy bough sprays (uses mats.understoryCanopy).
   */
  const createUnderstoryCrownGeometry = (seed: number): THREE.BufferGeometry => {
    const uRng = makeRng(seed);
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let cursor = 0;

    const pushSpray = (
      azim: number,
      yBase: number,
      len: number,
      width: number,
      pitch: number,
      droop: number,
      roll: number
    ): void => {
      const cosA = Math.cos(azim);
      const sinA = Math.sin(azim);
      const tanX = -sinA;
      const tanZ = cosA;
      const cosR = Math.cos(roll);
      const sinR = Math.sin(roll);

      const vSteps = [0, 0.5, 1];
      const uSteps = [0, 0.5, 1];
      for (let vi = 0; vi < 3; vi++) {
        const v = vSteps[vi];
        const radial = 0.05 + v * len * Math.cos(pitch);
        const yCurve = yBase + v * len * Math.sin(pitch) - droop * v * v + 0.14 * Math.sin(v * Math.PI);
        const halfW = width * 0.5 * (v === 0 ? 0.5 : v === 0.5 ? 1.05 : 0.72);
        for (let ui = 0; ui < 3; ui++) {
          const u = uSteps[ui];
          const side = (u - 0.5) * 2.0;
          const cupY = (1.0 - Math.abs(side)) * 0.12 * width;
          const ls = side * halfW;
          const rs = ls * cosR - cupY * sinR;
          const ry = ls * sinR + cupY * cosR;
          positions.push(cosA * radial + tanX * rs, yCurve + ry, sinA * radial + tanZ * rs);
          const nx = cosA * 0.35 + tanX * side * 0.25;
          const ny = 0.88;
          const nz = sinA * 0.35 + tanZ * side * 0.25;
          const nl = Math.hypot(nx, ny, nz) || 1;
          normals.push(nx / nl, ny / nl, nz / nl);
          uvs.push(u, v);
        }
      }
      for (let vi = 0; vi < 2; vi++) {
        for (let ui = 0; ui < 2; ui++) {
          const a = cursor + vi * 3 + ui;
          const b = a + 1;
          const c = a + 3;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
      cursor += 9;
    };

    // Lower airy alder spray ring (6 sprays)
    for (let i = 0; i < 6; i++) {
      const az = (i / 6) * Math.PI * 2 + (uRng() - 0.5) * 0.4;
      pushSpray(az, 0.15 + uRng() * 0.35, 1.45 + uRng() * 0.35, 1.35 + uRng() * 0.28, 0.32, 0.24, (uRng() - 0.5) * 0.35);
    }
    // Mid-upper fullness (5 upward-reaching sprays)
    for (let i = 0; i < 5; i++) {
      const az = ((i + 0.5) / 5) * Math.PI * 2 + (uRng() - 0.5) * 0.45;
      pushSpray(az, 0.82 + uRng() * 0.38, 1.25 + uRng() * 0.3, 1.2 + uRng() * 0.24, 0.62, 0.18, (uRng() - 0.5) * 0.35);
    }
    // Crown apex tuft (3 upright leafy shoots)
    for (let i = 0; i < 3; i++) {
      const az = (i / 3) * Math.PI * 2 + uRng() * 0.4;
      pushSpray(az, 1.45 + uRng() * 0.2, 1.0 + uRng() * 0.2, 0.95, 1.05, 0.08, (uRng() - 0.5) * 0.25);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeBoundingSphere();
    return geo;
  };

  // Shared procedural geometries for 144+ trees & saplings (fast batching & clean dispose)
  const trunkGeo = new THREE.CylinderGeometry(0.06, 0.34, 1.0, 9);
  const rootFlareGeo = new THREE.CylinderGeometry(0.07, 0.25, 1.15, 6);
  const coniferBranchSkeletonGeo = createConiferBranchSkeletonGeometry(9201);
  const understoryCrownGeo = createUnderstoryCrownGeometry(9301);
  const saplingTrunkGeo = new THREE.CylinderGeometry(0.025, 0.075, 1.0, 6);
  const stumpGeo = new THREE.CylinderGeometry(0.32, 0.44, 0.75, 9);
  const boughGeo1 = createConiferBoughTierGeometry({
    seed: 9101,
    primaryFans: 7,
    upperFans: 4,
    length: 2.75,
    width: 2.35,
    droop: 1.05,
    innerRadius: 0.14,
    arch: 0.22,
    tipCurl: 0.14,
  });
  const boughGeo2 = createConiferBoughTierGeometry({
    seed: 9102,
    primaryFans: 7,
    upperFans: 4,
    length: 2.35,
    width: 2.05,
    droop: 0.88,
    innerRadius: 0.12,
    arch: 0.2,
    tipCurl: 0.12,
  });
  const boughGeo3 = createConiferBoughTierGeometry({
    seed: 9103,
    primaryFans: 6,
    upperFans: 3,
    length: 1.92,
    width: 1.72,
    droop: 0.72,
    innerRadius: 0.1,
    arch: 0.18,
    tipCurl: 0.11,
  });
  const boughGeo4 = createConiferBoughTierGeometry({
    seed: 9104,
    primaryFans: 5,
    upperFans: 3,
    length: 1.46,
    width: 1.38,
    droop: 0.52,
    innerRadius: 0.08,
    arch: 0.14,
    tipCurl: 0.09,
  });
  const boughGeo5 = createConiferBoughTierGeometry({
    seed: 9105,
    primaryFans: 5,
    upperFans: 0,
    length: 1.05,
    width: 1.02,
    droop: 0.28,
    innerRadius: 0.04,
    arch: 0.1,
    tipCurl: 0.07,
    addCrownSpire: true,
  });
  const mossStrandGeo = new THREE.PlaneGeometry(0.18, 1.1);
  const snagTrunkGeo = new THREE.CylinderGeometry(0.1, 0.36, 1.0, 8);
  const snagBranchGeo = new THREE.CylinderGeometry(0.035, 0.1, 1.0, 6);

  const addPineTree = (x: number, z: number, scale = 1.0, addCollider = true): void => {
    const height = (8.6 + rng() * 4.4) * scale;
    // Trunk rises through the feathered canopy heart so bark peeks naturally between boughs
    const trunkH = height * 0.76;

    const treeRoot = new THREE.Group();
    treeRoot.position.set(x, 0, z);
    group.add(treeRoot);

    // Tapered furrowed trunk with subtle organic storm lean
    const trunk = new THREE.Mesh(trunkGeo, mats.mossyBark);
    trunk.scale.set(scale, trunkH, scale);
    trunk.position.y = trunkH * 0.5;
    trunk.rotation.set((rng() - 0.5) * 0.04, rng() * Math.PI * 2, (rng() - 0.5) * 0.04);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    trunk.userData.material = 'wood';
    treeRoot.add(trunk);
    shootableMeshes.push(trunk);

    // 5 Flared gnarled mossy root buttresses anchoring the trunk into the wet humus floor
    const rootBaseAngle = rng() * Math.PI * 2;
    const rootCount = 5;
    for (let rIdx = 0; rIdx < rootCount; rIdx++) {
      const ang = rootBaseAngle + (rIdx / rootCount) * Math.PI * 2 + (rng() - 0.5) * 0.38;
      const buttress = new THREE.Mesh(rootFlareGeo, mats.mossyBark);
      const rScale = scale * (0.85 + rng() * 0.38);
      buttress.scale.set(rScale * 0.92, rScale * (1.02 + rng() * 0.24), rScale * 0.92);
      buttress.position.set(Math.cos(ang) * 0.34 * scale, 0.32 * scale, Math.sin(ang) * 0.34 * scale);
      buttress.rotation.y = -ang;
      buttress.rotation.z = -0.54 - rng() * 0.18;
      buttress.castShadow = false;
      buttress.receiveShadow = true;
      treeRoot.add(buttress);
    }

    // 5 stacked irregular drooping feathered needle-bough whorls + visible branch skeleton + moss
    const canopy = new THREE.Group();
    canopy.position.y = height * 0.29;
    treeRoot.add(canopy);

    const crownWidthVar = 0.9 + rng() * 0.22;
    const crownHeightVar = 0.92 + rng() * 0.18;
    const baseSpin = rng() * Math.PI * 2;

    // Visible woody lateral branch limbs & forks right underneath the needle-bough whorls
    const branchSkeleton = new THREE.Mesh(coniferBranchSkeletonGeo, mats.mossyBark);
    branchSkeleton.scale.set(
      scale * crownWidthVar,
      scale * crownHeightVar,
      scale * crownWidthVar
    );
    branchSkeleton.rotation.y = baseSpin;
    branchSkeleton.castShadow = false;
    branchSkeleton.receiveShadow = true;
    canopy.add(branchSkeleton);

    const tiers: Array<[THREE.BufferGeometry, number, number]> = [
      [boughGeo1, 0.65 * scale * crownHeightVar, 1.05],
      [boughGeo2, 1.95 * scale * crownHeightVar, 1.01],
      [boughGeo3, 3.2 * scale * crownHeightVar, 0.97],
      [boughGeo4, 4.35 * scale * crownHeightVar, 0.93],
      [boughGeo5, 5.35 * scale * crownHeightVar, 0.9],
    ];
    for (let i = 0; i < tiers.length; i++) {
      const [geo, ty, s] = tiers[i];
      const boughTier = new THREE.Mesh(geo, mats.pineCanopy);
      boughTier.scale.set(
        scale * s * crownWidthVar * (0.92 + rng() * 0.16),
        scale * crownHeightVar * (0.9 + rng() * 0.2),
        scale * s * crownWidthVar * (0.92 + rng() * 0.16)
      );
      boughTier.position.set((rng() - 0.5) * 0.18, ty, (rng() - 0.5) * 0.18);
      // Golden-angle staggered azimuth + subtle organic tilt per whorl
      boughTier.rotation.set(
        (rng() - 0.5) * 0.12,
        baseSpin + i * 2.399 + (rng() - 0.5) * 0.45,
        (rng() - 0.5) * 0.12
      );
      boughTier.castShadow = true;
      boughTier.receiveShadow = true;
      canopy.add(boughTier);
    }

    // 2-3 drooping moss/lichen strands hanging beneath the lowest pine boughs
    const strandCount = 2 + (rng() > 0.45 ? 1 : 0);
    for (let m = 0; m < strandCount; m++) {
      const mang = rng() * Math.PI * 2;
      const mrad = (1.1 + rng() * 0.95) * scale;
      const strand = new THREE.Mesh(mossStrandGeo, mossStrandMat);
      strand.position.set(Math.cos(mang) * mrad, -0.35 * scale, Math.sin(mang) * mrad);
      strand.rotation.y = rng() * Math.PI;
      strand.scale.set(scale * (0.8 + rng() * 0.4), scale * (0.75 + rng() * 0.55), 1);
      canopy.add(strand);
    }

    swayingTrees.push({
      canopy,
      phase: rng() * Math.PI * 2,
      speed: 0.62 + rng() * 0.58,
      amp: 0.008 + rng() * 0.008,
    });

    if (addCollider) {
      const r = 0.34 * scale;
      colliders.push({
        box: new THREE.Box3(
          new THREE.Vector3(x - r, 0, z - r),
          new THREE.Vector3(x + r, 3.2, z + r)
        ),
        tag: 'pine-trunk',
      });
    }
  };

  /** Slender Pacific Northwest red-alder / understory sapling (non-blocking visual foliage) */
  const addUnderstorySapling = (x: number, z: number, scale = 1.0): void => {
    const trunkH = (2.1 + rng() * 1.35) * scale;
    const sapRoot = new THREE.Group();
    sapRoot.position.set(x, 0, z);
    group.add(sapRoot);

    const leanX = (rng() - 0.5) * 0.14;
    const leanZ = (rng() - 0.5) * 0.14;
    const stem = new THREE.Mesh(saplingTrunkGeo, mats.mossyBark);
    stem.scale.set(scale, trunkH, scale);
    stem.position.y = trunkH * 0.5;
    stem.rotation.set(leanX, rng() * Math.PI * 2, leanZ);
    stem.castShadow = false;
    stem.receiveShadow = true;
    sapRoot.add(stem);

    // Subtle secondary forked shoot on taller saplings
    if (scale > 0.85) {
      const forkAng = rng() * Math.PI * 2;
      const fork = new THREE.Mesh(saplingTrunkGeo, mats.mossyBark);
      fork.scale.set(scale * 0.62, trunkH * 0.55, scale * 0.62);
      fork.position.set(Math.cos(forkAng) * 0.18 * scale, trunkH * 0.58, Math.sin(forkAng) * 0.18 * scale);
      fork.rotation.y = -forkAng;
      fork.rotation.z = -0.34;
      fork.castShadow = false;
      fork.receiveShadow = true;
      sapRoot.add(fork);
    }

    const crown = new THREE.Group();
    crown.position.set(leanZ * trunkH * 0.35, trunkH * 0.62, -leanX * trunkH * 0.35);
    sapRoot.add(crown);

    const foliage = new THREE.Mesh(understoryCrownGeo, mats.understoryCanopy);
    foliage.scale.set(
      scale * (0.88 + rng() * 0.28),
      scale * (0.85 + rng() * 0.25),
      scale * (0.88 + rng() * 0.28)
    );
    foliage.rotation.y = rng() * Math.PI * 2;
    foliage.castShadow = true;
    foliage.receiveShadow = true;
    crown.add(foliage);

    swayingTrees.push({
      canopy: crown,
      phase: rng() * Math.PI * 2,
      speed: 0.85 + rng() * 0.65,
      amp: 0.015 + rng() * 0.012,
    });
  };

  /** Artillery-shattered gnarled dead snag with jagged broken limbs & charred base */
  const addBlastedSnag = (x: number, z: number, scale = 1.0, addCollider = true): void => {
    const h = (4.8 + rng() * 3.8) * scale;
    const snagRoot = new THREE.Group();
    snagRoot.position.set(x, 0, z);
    group.add(snagRoot);

    const trunk = new THREE.Mesh(snagTrunkGeo, mats.mossyBark);
    trunk.scale.set(scale * 0.95, h, scale * 0.95);
    trunk.position.y = h * 0.5;
    trunk.rotation.set((rng() - 0.5) * 0.14, rng() * Math.PI * 2, (rng() - 0.5) * 0.14);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    trunk.userData.material = 'wood';
    snagRoot.add(trunk);
    shootableMeshes.push(trunk);

    // 3 Flared dead roots
    for (let rIdx = 0; rIdx < 3; rIdx++) {
      const ang = (rIdx / 3) * Math.PI * 2 + rng() * 0.5;
      const root = new THREE.Mesh(rootFlareGeo, mats.charredEarth);
      root.scale.set(scale * 0.8, scale * 0.78, scale * 0.8);
      root.position.set(Math.cos(ang) * 0.25 * scale, 0.26 * scale, Math.sin(ang) * 0.25 * scale);
      root.rotation.y = -ang;
      root.rotation.z = -0.55;
      snagRoot.add(root);
    }

    // 2-3 splintered bare limbs jutting outward
    const limbCount = 2 + (rng() > 0.4 ? 1 : 0);
    for (let b = 0; b < limbCount; b++) {
      const bang = rng() * Math.PI * 2;
      const bLen = (1.1 + rng() * 1.3) * scale;
      const by = h * (0.45 + b * 0.18 + rng() * 0.08);
      const limb = new THREE.Mesh(snagBranchGeo, mats.mossyBark);
      limb.scale.set(scale, bLen, scale);
      limb.position.set(Math.cos(bang) * bLen * 0.35, by, Math.sin(bang) * bLen * 0.35);
      limb.rotation.y = -bang;
      limb.rotation.z = -(0.72 + rng() * 0.45);
      limb.castShadow = true;
      snagRoot.add(limb);
    }

    if (addCollider) {
      const r = 0.32 * scale;
      colliders.push({
        box: new THREE.Box3(
          new THREE.Vector3(x - r, 0, z - r),
          new THREE.Vector3(x + r, 3.2, z + r)
        ),
        tag: 'dead-snag',
      });
    }
  };

  // Curated 126 living Douglas fir & spruce positions (78 interior + 48 dense perimeter wall)
  // Carefully positioned around trenches, trails, clearings, cabin, bunker, watchtower & spawns
  const pinePositions: Array<[number, number, number]> = [
    // NW Forest Grove (X: -33..-7, Z: -33..-14)
    [-31.2, -30.5, 1.22],
    [-26.5, -31.8, 1.14],
    [-21.5, -29.8, 1.2],
    [-16.2, -31.2, 1.12],
    [-11.0, -29.5, 1.15],
    [-31.8, -24.5, 1.18],
    [-27.2, -23.0, 1.06],
    [-22.2, -21.8, 1.16],
    [-17.2, -21.5, 1.14],
    [-12.2, -19.2, 1.04],
    [-31.5, -17.5, 1.12],
    [-27.8, -14.8, 1.08],
    [-24.2, -12.5, 1.02],
    [-29.8, -9.2, 1.1],
    [-25.5, -7.2, 1.04],
    [-18.8, -6.4, 0.96],
    [-32.2, -2.0, 1.16],

    // North Ridge & Bunker Approach Woods (X: -7..+32, Z: -33..-27)
    [-5.8, -31.5, 1.18],
    [-1.2, -32.4, 1.12],
    [4.2, -32.0, 1.14],
    [9.8, -31.8, 1.2],
    [15.2, -31.6, 1.12],
    [20.8, -31.5, 1.18],
    [26.2, -30.8, 1.22],
    [30.5, -28.5, 1.16],
    [-7.8, -24.0, 1.06],
    [-4.8, -25.2, 1.02],
    [6.8, -27.8, 1.05],
    [6.4, -14.0, 0.98],
    [4.6, -11.2, 0.95],

    // East Creek & Bunker Flank Woods (X: +10..+32, Z: -25..+11)
    [28.5, -24.2, 1.18],
    [31.6, -20.0, 1.15],
    [27.8, -18.2, 1.08],
    [30.8, -14.5, 1.14],
    [26.5, -10.5, 1.08],
    [22.5, -9.2, 1.02],
    [18.8, -8.8, 0.98],
    [11.2, -8.2, 1.04],
    [30.5, -7.5, 1.12],
    [27.2, -5.5, 1.06],
    [31.5, 1.8, 1.14],
    [27.8, 4.2, 1.12],
    [23.5, 4.4, 1.04],
    [19.2, 5.8, 1.0],
    [14.8, 4.8, 0.98],
    [15.8, 8.8, 0.96],
    [27.2, 9.5, 1.08],
    [30.8, 11.2, 1.15],
    [28.5, 16.5, 1.12],
    [31.2, 21.2, 1.18],
    [28.0, 26.8, 1.14],

    // SW Woods & South Trail Flanks (X: -32..+25, Z: +3..+32)
    [-30.2, 3.8, 1.14],
    [-27.5, 6.5, 1.06],
    [-31.0, 10.5, 1.15],
    [-27.8, 12.8, 1.08],
    [-31.2, 17.5, 1.14],
    [-27.5, 20.4, 1.1],
    [-22.2, 19.6, 1.06],
    [-17.8, 19.8, 1.02],
    [-13.8, 20.6, 0.98],
    [-30.5, 24.5, 1.16],
    [-28.8, 29.2, 1.18],
    [-24.2, 30.2, 1.12],
    [-19.5, 28.8, 1.08],
    [-14.2, 28.5, 1.06],
    [-9.5, 29.2, 1.04],
    [-6.2, 31.2, 1.0],
    [5.8, 30.8, 1.04],
    [9.2, 28.8, 1.06],
    [13.5, 30.6, 1.1],
    [18.2, 31.4, 1.12],
    [23.5, 29.8, 1.14],
    [27.8, 31.0, 1.18],
    [11.2, 26.8, 1.02],
    [5.2, 25.8, 0.98],
    [-11.8, 26.2, 1.0],
    [-21.2, 15.8, 1.02],
    [-27.2, 1.2, 1.06],

    // Thick Dark Perimeter Forest Wall (48 towering pines ringing X/Z ≈ ±34..±36.4)
    [-35.5, -35.0, 1.28],
    [-30.0, -35.6, 1.24],
    [-24.5, -35.4, 1.22],
    [-19.0, -35.8, 1.25],
    [-13.5, -35.4, 1.2],
    [-8.0, -35.8, 1.24],
    [-2.5, -35.6, 1.22],
    [3.0, -35.8, 1.24],
    [8.5, -35.4, 1.22],
    [14.0, -35.8, 1.26],
    [19.5, -35.4, 1.22],
    [25.0, -35.8, 1.25],
    [30.5, -35.4, 1.24],
    [35.2, -34.8, 1.28],
    [35.6, -29.0, 1.24],
    [35.4, -23.0, 1.22],
    [35.8, -17.0, 1.25],
    [35.4, -11.0, 1.2],
    [35.8, -5.0, 1.22],
    [35.4, 1.0, 1.24],
    [35.8, 7.0, 1.22],
    [35.4, 13.0, 1.25],
    [35.8, 19.0, 1.24],
    [35.4, 25.0, 1.22],
    [35.2, 31.0, 1.26],
    [34.6, 35.0, 1.28],
    [29.0, 35.6, 1.24],
    [23.5, 35.4, 1.22],
    [18.0, 35.8, 1.24],
    [12.5, 35.4, 1.2],
    [7.0, 35.8, 1.22],
    [-7.0, 35.8, 1.22],
    [-12.5, 35.4, 1.2],
    [-18.0, 35.8, 1.24],
    [-23.5, 35.4, 1.22],
    [-29.0, 35.6, 1.24],
    [-34.8, 34.8, 1.28],
    [-35.6, 29.0, 1.24],
    [-35.4, 23.0, 1.22],
    [-35.8, 17.0, 1.25],
    [-35.4, 11.0, 1.22],
    [-35.8, 5.0, 1.24],
    [-35.4, -1.0, 1.2],
    [-35.8, -7.0, 1.24],
    [-35.4, -13.0, 1.22],
    [-35.8, -19.0, 1.25],
    [-35.4, -25.0, 1.22],
    [-35.6, -30.5, 1.24],
  ];

  for (const [tx, tz, sc] of pinePositions) {
    addPineTree(tx, tz, sc, true);
  }

  // 20 Artillery-Blasted Dead Snags (gnarled bare trunks flanking craters, trenches & creek)
  const snagPositions: Array<[number, number, number]> = [
    [-7.5, -5.2, 1.05],
    [-15.2, -6.2, 1.12],
    [-23.4, -15.5, 1.08],
    [-10.2, -16.2, 1.02],
    [-3.2, -15.8, 0.98],
    [5.8, -6.2, 1.08],
    [13.8, -6.8, 1.04],
    [22.2, -5.8, 1.12],
    [12.4, 2.2, 1.0],
    [3.8, 3.6, 0.96],
    [-6.8, 1.6, 1.04],
    [-14.2, 0.8, 1.02],
    [-22.5, 0.6, 1.1],
    [-14.5, 16.2, 1.06],
    [-5.8, 21.8, 1.0],
    [4.4, 21.2, 1.02],
    [11.8, 22.8, 0.96],
    [24.5, 11.8, 1.1],
    [8.2, -26.2, 1.05],
    [-18.8, -27.2, 1.12],
  ];
  for (const [sx, sz, sc] of snagPositions) {
    addBlastedSnag(sx, sz, sc, true);
  }

  // 8 Fallen Mossy Logs (natural waist-high tactical cover across the woods)
  const fallenLogs: Array<[number, number, number, number, number]> = [
    [-8.2, 23.8, 4.2, 0.34, 0.32],
    [-18.2, 16.6, 4.4, 0.36, -0.24],
    [-24.2, -9.2, 4.4, 0.35, 0.45],
    [-11.8, -17.8, 4.2, 0.34, -0.38],
    [4.6, -7.8, 4.0, 0.32, 0.28],
    [16.2, -10.6, 4.4, 0.35, -0.18],
    [22.8, 1.8, 4.5, 0.34, 0.52],
    [8.6, 24.2, 4.0, 0.32, -0.4],
  ];
  for (const [lx, lz, len, rad, rotY] of fallenLogs) {
    const logGeo = new THREE.CylinderGeometry(rad * 0.85, rad, len, 10);
    const log = new THREE.Mesh(logGeo, mats.mossyBark);
    log.position.set(lx, rad * 0.86, lz);
    log.rotation.z = Math.PI * 0.5;
    log.rotation.y = rotY;
    log.castShadow = true;
    log.receiveShadow = true;
    log.userData.material = 'wood';
    group.add(log);
    shootableMeshes.push(log);

    log.updateMatrixWorld(true);
    colliders.push({
      box: new THREE.Box3().setFromObject(log),
      tag: 'fallen-log',
    });
  }

  // 26 Multi-Species Pacific Northwest Understory Alder Saplings (along creek banks,
  // cabin perimeter, camp clearing borders & trail edges — non-blocking visual foliage)
  const understorySaplingPositions: Array<[number, number, number]> = [
    // Creek south & north banks
    [-25.8, -5.0, 0.92],
    [-20.4, -4.6, 1.05],
    [-12.6, -4.4, 0.88],
    [-6.2, -4.2, 0.96],
    [3.8, -4.0, 1.02],
    [10.8, -4.2, 0.94],
    [18.2, -3.9, 1.06],
    [25.6, -3.5, 0.98],
    [-23.2, 0.4, 0.95],
    [-11.8, 0.5, 0.86],
    [5.6, 0.8, 1.0],
    [13.4, 0.9, 0.92],
    [21.4, 1.2, 1.04],
    // Ranger Cabin clearing borders
    [-25.2, 4.2, 1.08],
    [-25.4, 11.8, 0.96],
    [-16.2, 14.6, 0.9],
    [-9.8, 14.2, 0.94],
    [-9.4, 3.2, 0.88],
    // Tactical Camp & clearing borders
    [7.2, 12.2, 0.96],
    [13.6, 10.6, 1.02],
    [25.2, 14.2, 1.05],
    [25.4, 22.8, 0.98],
    // South trailhead & north bunker approach borders
    [-4.8, 26.8, 0.92],
    [4.6, 23.4, 0.95],
    [-5.4, -18.5, 1.04],
    [8.8, -15.6, 0.96],
  ];
  for (const [ux, uz, usc] of understorySaplingPositions) {
    addUnderstorySapling(ux, uz, usc);
  }

  // 12 Scattered Mossy Tree Stumps (with flared roots along clearing edges & woods)
  const mossyStumpPositions: Array<[number, number, number]> = [
    [-6.4, 27.2, 1.05],
    [6.6, 28.4, 0.92],
    [-10.4, 15.8, 1.12],
    [-25.8, 8.6, 1.0],
    [-19.6, -3.8, 0.96],
    [8.2, -5.2, 1.08],
    [20.4, -4.6, 0.94],
    [-12.8, -11.4, 1.02],
    [-21.2, -22.6, 1.15],
    [6.2, -25.6, 0.98],
    [11.8, 11.4, 0.9],
    [24.6, 26.2, 1.06],
  ];
  for (const [stx, stz, stSc] of mossyStumpPositions) {
    const stumpRoot = new THREE.Group();
    stumpRoot.position.set(stx, 0, stz);
    group.add(stumpRoot);

    const stH = 0.58 + rng() * 0.42;
    const stump = new THREE.Mesh(stumpGeo, mats.mossyBark);
    stump.scale.set(stSc, stH * stSc, stSc);
    stump.position.y = 0.36 * stH * stSc;
    stump.rotation.set((rng() - 0.5) * 0.08, rng() * Math.PI * 2, (rng() - 0.5) * 0.08);
    stump.castShadow = true;
    stump.receiveShadow = true;
    stumpRoot.add(stump);

    for (let r = 0; r < 4; r++) {
      const ang = (r / 4) * Math.PI * 2 + rng() * 0.45;
      const flare = new THREE.Mesh(rootFlareGeo, mats.mossyBark);
      flare.scale.set(stSc * 0.72, stSc * 0.65, stSc * 0.72);
      flare.position.set(Math.cos(ang) * 0.34 * stSc, 0.18 * stSc, Math.sin(ang) * 0.34 * stSc);
      flare.rotation.y = -ang;
      flare.rotation.z = -0.68;
      flare.receiveShadow = true;
      stumpRoot.add(flare);
    }
  }

  // 5 Low Decaying Mossy Fallen Nurse Logs (with broken branch stubs, decorative ground layer)
  const nurseLogSpecs: Array<[number, number, number, number, number]> = [
    [-26.2, 16.4, 3.6, 0.24, 0.62],
    [-20.8, -11.6, 3.8, 0.26, -0.44],
    [9.4, -10.8, 3.4, 0.23, 0.38],
    [24.2, 7.8, 3.7, 0.25, -0.52],
    [-7.2, 16.4, 3.2, 0.22, 0.26],
  ];
  const nurseLogGeo = new THREE.CylinderGeometry(0.82, 1.0, 1.0, 8);
  for (const [nx, nz, nLen, nRad, nRotY] of nurseLogSpecs) {
    const nurseRoot = new THREE.Group();
    nurseRoot.position.set(nx, nRad * 0.74, nz);
    nurseRoot.rotation.y = nRotY;
    group.add(nurseRoot);

    const body = new THREE.Mesh(nurseLogGeo, mats.mossyBark);
    body.scale.set(nRad, nLen, nRad);
    body.rotation.z = Math.PI * 0.5;
    body.castShadow = false;
    body.receiveShadow = true;
    nurseRoot.add(body);

    // 2 short broken branch stubs jutting off the decaying nurse log
    for (let b = 0; b < 2; b++) {
      const stub = new THREE.Mesh(snagBranchGeo, mats.mossyBark);
      const side = b === 0 ? 1 : -1;
      stub.scale.set(0.75, 0.55 + rng() * 0.35, 0.75);
      stub.position.set((b === 0 ? -0.28 : 0.24) * nLen, nRad * 0.75, side * nRad * 0.45);
      stub.rotation.set(side * 0.45, 0, -0.35);
      stub.receiveShadow = true;
      nurseRoot.add(stub);
    }
  }

  // 13 Mossy Granite Boulder Clusters (natural forest hard cover — shifted clear of trenches)
  const boulderGeo = new THREE.DodecahedronGeometry(1.0, 1);
  const addBoulderCluster = (
    bx: number,
    bz: number,
    sx: number,
    sy: number,
    sz: number,
    collide = true
  ): void => {
    const rock = new THREE.Mesh(boulderGeo, mats.wetBoulder);
    rock.position.set(bx, sy * 0.52, bz);
    rock.scale.set(sx, sy, sz);
    rock.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
    rock.castShadow = true;
    rock.receiveShadow = true;
    rock.userData.material = 'concrete';
    group.add(rock);
    shootableMeshes.push(rock);

    if (collide) {
      rock.updateMatrixWorld(true);
      colliders.push({
        box: new THREE.Box3().setFromObject(rock),
        tag: 'mossy-boulder',
      });
    }
  };

  const boulderClusters: Array<[number, number, number, number, number]> = [
    [-5.8, 27.6, 1.5, 1.15, 1.3],
    [6.4, 21.8, 1.5, 1.2, 1.3],
    [-6.2, 12.6, 1.4, 1.05, 1.25],
    [-26.8, 15.8, 1.8, 1.45, 1.5],
    [-26.5, -1.2, 1.9, 1.35, 1.4],
    [-11.8, -5.2, 1.4, 1.05, 1.2],
    [-19.5, -25.2, 1.9, 1.5, 1.55],
    [-7.8, -27.2, 1.7, 1.3, 1.4],
    [4.6, -26.5, 1.6, 1.25, 1.4],
    [7.2, -16.8, 1.45, 1.15, 1.3],
    [25.8, -16.2, 1.85, 1.4, 1.5],
    [25.2, -4.6, 1.7, 1.2, 1.4],
    [25.5, 25.2, 1.9, 1.45, 1.6],
  ];
  for (const [bx, bz, sx, sy, sz] of boulderClusters) {
    addBoulderCluster(bx, bz, sx, sy, sz, true);
  }

  // ==========================================================================
  // 5B. GUERRILLA WARFARE TRENCHES, DUCKBOARDS & CAMO-NETTED FIRING DUGOUTS
  //     100% Y=0 navigable, wide >= 2.4m interior passages & entry/exit gaps
  // ==========================================================================
  const addDuckboardLane = (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    laneWidth = 2.8
  ): void => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const cx = (x1 + x2) * 0.5;
    const cz = (z1 + z2) * 0.5;
    const yaw = Math.atan2(dx, dz);

    // Churned rain-soaked trench mud bed flush at Y = 0.005
    addBox(laneWidth + 0.9, 0.016, len + 0.5, cx, 0.004, cz, mats.trenchMud, {
      tileSize: 2.8,
      collide: false,
      castShadow: false,
      receiveShadow: true,
      rotY: yaw,
      tag: 'trench-mud',
    });

    // Wooden duckboard slats flush at Y = 0.022 (non-colliding walkable walkway)
    const slatStep = 0.42;
    const count = Math.max(2, Math.floor(len / slatStep));
    const ux = dx / len;
    const uz = dz / len;
    for (let i = 0; i <= count; i++) {
      const t = (i / count) * len;
      const sx = x1 + ux * t;
      const sz = z1 + uz * t;
      addBox(laneWidth * 0.62, 0.035, 0.24, sx, 0.018, sz, mats.revetmentTimber, {
        tileSize: 1.6,
        collide: false,
        castShadow: false,
        receiveShadow: true,
        rotY: yaw,
        shootable: false,
        tag: 'duckboard',
      });
    }
  };

  /**
   * Stepped earthen/mud trench berm backed with dark wet split-log revetment planks
   * and crowned with military sandbag firing-step parapets.
   */
  const addTrenchParapet = (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    options?: {
      height?: number;
      sandbagTop?: boolean;
      bermSide?: 1 | -1; // which side gets the sloped mud berm exterior
      tag?: string;
    }
  ): void => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.4) return;
    const cx = (x1 + x2) * 0.5;
    const cz = (z1 + z2) * 0.5;
    const yaw = Math.atan2(dx, dz);
    const h = options?.height ?? 1.12;
    const bermSide = options?.bermSide ?? 1;
    const tag = options?.tag ?? 'trench-parapet';

    // Normal perpendicular to wall for offsetting exterior mud berm
    const nx = (dz / len) * bermSide;
    const nz = (-dx / len) * bermSide;

    // Core timber revetment retaining wall (solid collider)
    addBox(0.32, h, len, cx, h * 0.5, cz, mats.revetmentTimber, {
      tileSize: 1.8,
      collide: true,
      rotY: yaw,
      tag,
    });

    // Stepped churned mud outer berm banking against the timber revetment
    addBox(0.62, h * 0.62, len * 0.98, cx + nx * 0.42, h * 0.31, cz + nz * 0.42, mats.trenchMud, {
      tileSize: 2.2,
      collide: false,
      rotY: yaw,
      tag: 'trench-berm',
    });

    // Vertical split-log bracing stakes along interior face
    const stakeCount = Math.max(2, Math.floor(len / 1.45) + 1);
    for (let i = 0; i < stakeCount; i++) {
      const f = stakeCount === 1 ? 0.5 : i / (stakeCount - 1);
      const px = x1 + dx * f - nx * 0.17;
      const pz = z1 + dz * f - nz * 0.17;
      addBox(0.11, h + 0.18, 0.11, px, (h + 0.18) * 0.5, pz, mats.weatheredTimber, {
        tileSize: 1.4,
        collide: false,
        rotY: yaw,
        shootable: false,
      });
    }

    // Sandbag firing-step crown along the top of the revetment
    if (options?.sandbagTop !== false) {
      addBox(0.46, 0.34, len * 0.96, cx + nx * 0.06, h + 0.14, cz + nz * 0.06, mats.sandbagCanvas, {
        tileSize: 1.2,
        collide: false,
        rotY: yaw,
        tag: 'trench-sandbags',
      });
    }
  };

  /** Overhead corrugated-iron + perforated camo-netting tactical firing dugout */
  const addCamoDugoutRoof = (cx: number, cz: number, w: number, d: number, rotY = 0): void => {
    const roofY = 2.66;
    const hw = w * 0.5;
    const hd = d * 0.5;
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);

    // 4 Timber corner support posts tucked into parapet corners (non-colliding so walkway stays wide)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = sx * (hw - 0.14);
        const lz = sz * (hd - 0.14);
        const wx = cx + lx * cos + lz * sin;
        const wz = cz - lx * sin + lz * cos;
        addBox(0.16, roofY, 0.16, wx, roofY * 0.5, wz, mats.revetmentTimber, {
          tileSize: 1.6,
          collide: false,
          rotY,
          tag: 'dugout-post',
        });
      }
    }

    // Corrugated tin rain shield + top sandbag blast ballast
    addBox(w + 0.35, 0.1, d + 0.35, cx, roofY + 0.06, cz, mats.corrugatedTin, {
      tileSize: 2.0,
      collide: false,
      rotY,
      rotX: 0.06,
      tag: 'dugout-roof',
    });
    addBox(w * 0.72, 0.24, d * 0.68, cx, roofY + 0.22, cz, mats.sandbagCanvas, {
      tileSize: 1.4,
      collide: false,
      rotY,
      tag: 'dugout-ballast',
    });

    // Draped perforated tactical camo netting canopy & side camouflage skirts
    const netRoof = new THREE.Mesh(new THREE.PlaneGeometry(w + 1.2, d + 1.2), mats.camoNetting);
    netRoof.rotation.x = -Math.PI * 0.5 + 0.07;
    netRoof.rotation.z = rotY;
    netRoof.position.set(cx, roofY + 0.38, cz);
    netRoof.castShadow = true;
    netRoof.receiveShadow = true;
    group.add(netRoof);

    // Hanging camo valance flaps along front & back eaves (above head height Y = 2.15..2.65)
    for (const side of [-1, 1]) {
      const skirt = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.9, 0.62), mats.camoNetting);
      const lz = side * (hd + 0.32);
      skirt.position.set(cx + lz * sin, roofY - 0.16, cz + lz * cos);
      skirt.rotation.y = rotY;
      skirt.rotation.x = side * 0.22;
      group.add(skirt);
    }
  };

  // --- TRENCH SECTOR 1: CENTRAL-SOUTH FRONT-LINE ZIGZAG TRENCH (X: +3.0..+11.2, Z: +6.0..+14.4) ---
  addDuckboardLane(3.0, 7.8, 11.2, 7.8, 2.8);
  addDuckboardLane(7.4, 9.2, 7.4, 14.4, 2.6);
  // North parapet facing creek (wide 2.4m breach exit gap at X: +6.4..+8.8)
  addTrenchParapet(3.0, 6.0, 6.4, 6.0, { bermSide: -1, tag: 'trench-cs-north' });
  addTrenchParapet(8.8, 6.0, 11.2, 6.0, { bermSide: -1, tag: 'trench-cs-north' });
  // South parapet (wide 3.2m junction into communication trench at X: +5.8..+9.0)
  addTrenchParapet(3.0, 9.6, 5.8, 9.6, { bermSide: 1, tag: 'trench-cs-south' });
  addTrenchParapet(9.0, 9.6, 11.2, 9.6, { bermSide: 1, tag: 'trench-cs-south' });
  // Communication trench leg leading south toward camp/trail
  addTrenchParapet(5.7, 9.6, 5.7, 13.8, { bermSide: -1, height: 1.05, tag: 'trench-cs-comm' });
  addTrenchParapet(9.1, 9.6, 9.1, 13.0, { bermSide: 1, height: 1.05, tag: 'trench-cs-comm' });
  // Overhead camo-netted firing dugout over West bay
  addCamoDugoutRoof(4.6, 7.8, 3.0, 3.6, 0);
  // Ammo-crate alcove tucked against North parapet
  addBox(0.95, 0.56, 0.52, 4.4, 0.28, 6.48, crateMat, { tag: 'trench-ammo-crate' });
  addBox(0.64, 0.36, 0.42, 4.4, 0.74, 6.48, crateMat, { collide: false });

  // --- TRENCH SECTOR 2: NORTH-WEST GUERRILLA TRENCH & DUGOUT NETWORK (X: -21.6..-5.6, Z: -13.2..-7.0) ---
  // East Zigzag Leg (Z = -8.8, X: -12.4..-5.6)
  addDuckboardLane(-12.4, -8.8, -5.6, -8.8, 2.8);
  addTrenchParapet(-12.4, -10.6, -5.6, -10.6, { bermSide: -1, tag: 'trench-nw-north' });
  // South creek-overlook parapet with 2.4m breach gap at X: -9.4..-7.0
  addTrenchParapet(-12.4, -7.0, -9.4, -7.0, { bermSide: 1, tag: 'trench-nw-south' });
  addTrenchParapet(-7.0, -7.0, -5.6, -7.0, { bermSide: 1, tag: 'trench-nw-south' });

  // West Zigzag Leg (Z = -11.4, X: -21.6..-15.2) — 2.8m clear traverse between East & West legs!
  addDuckboardLane(-21.6, -11.4, -15.2, -11.4, 2.8);
  addTrenchParapet(-21.6, -13.2, -15.2, -13.2, { bermSide: -1, tag: 'trench-nw-north' });
  // South parapet with 2.4m exit gap at X: -18.6..-16.2
  addTrenchParapet(-21.6, -9.6, -18.6, -9.6, { bermSide: 1, tag: 'trench-nw-south' });
  addTrenchParapet(-16.2, -9.6, -15.2, -9.6, { bermSide: 1, tag: 'trench-nw-south' });
  // Camo-netted firing dugout over NW West leg
  addCamoDugoutRoof(-19.2, -11.4, 4.2, 3.6, 0);
  // Ammo crates inside NW dugout corner
  addBox(0.95, 0.58, 0.54, -20.6, 0.29, -12.65, crateMat, { tag: 'trench-ammo-crate' });

  // --- TRENCH SECTOR 3: SOUTH-WEST TRAILHEAD SANDBAG FIRING BAY (X: -11.2..-5.8, Z: +15.6..+18.8) ---
  addDuckboardLane(-11.2, 17.4, -6.2, 17.4, 2.8);
  addTrenchParapet(-11.2, 15.6, -6.0, 15.6, { bermSide: -1, height: 1.08, tag: 'trench-sw-north' });
  addTrenchParapet(-5.8, 15.6, -5.8, 18.2, { bermSide: 1, height: 1.08, tag: 'trench-sw-east' });
  addCamoDugoutRoof(-8.6, 17.2, 4.2, 3.0, 0);
  addBox(0.9, 0.55, 0.5, -10.3, 0.275, 16.15, crateMat, { tag: 'trench-ammo-crate' });

  // ==========================================================================
  // 5C. HELICAL CONCERTINA BARBED WIRE ENTANGLEMENTS & CHEVAUX-DE-FRISE
  // ==========================================================================
  const wireCoilGeo = new THREE.TorusGeometry(0.46, 0.022, 6, 16);
  const wireStakeGeo = new THREE.CylinderGeometry(0.045, 0.055, 1.48, 6);
  const wireStrandGeo = new THREE.CylinderGeometry(0.012, 0.012, 1.0, 5);

  const addConcertinaBarrier = (
    cx: number,
    cz: number,
    length: number,
    rotY = 0,
    tag = 'barbed-wire'
  ): void => {
    const barrier = new THREE.Group();
    barrier.position.set(cx, 0, cz);
    barrier.rotation.y = rotY;
    group.add(barrier);

    // Crossed wooden/rusted-iron X-stakes (chevaux-de-frise) at ends & middle
    const stakeXs = length > 3.8 ? [-length * 0.44, 0, length * 0.44] : [-length * 0.42, length * 0.42];
    for (const sx of stakeXs) {
      for (const tilt of [-0.62, 0.62]) {
        const stake = new THREE.Mesh(wireStakeGeo, mats.revetmentTimber);
        stake.position.set(sx, 0.56, 0);
        stake.rotation.x = tilt;
        stake.castShadow = true;
        stake.receiveShadow = true;
        barrier.add(stake);
      }
    }

    // Helical overlapping razor-wire concertina coils along the barrier span
    const coilStep = 0.42;
    const coilCount = Math.max(4, Math.floor(length / coilStep));
    for (let i = 0; i < coilCount; i++) {
      const lx = -length * 0.46 + (i / Math.max(1, coilCount - 1)) * (length * 0.92);
      const coil = new THREE.Mesh(wireCoilGeo, mats.barbedWireSteel);
      coil.position.set(lx, 0.52 + (i % 2) * 0.06, (i % 2 === 0 ? -1 : 1) * 0.05);
      coil.rotation.y = Math.PI * 0.5 + (i % 2 === 0 ? 0.34 : -0.34);
      coil.rotation.x = (i % 3 - 1) * 0.14;
      coil.castShadow = true;
      barrier.add(coil);
    }

    // 2 Horizontal tension strands binding the coils
    for (const [sy, sz] of [
      [0.34, 0.32],
      [0.78, -0.28],
    ]) {
      const strand = new THREE.Mesh(wireStrandGeo, mats.barbedWireSteel);
      strand.scale.set(1, length, 1);
      strand.rotation.z = Math.PI * 0.5;
      strand.position.set(0, sy, sz);
      barrier.add(strand);
    }

    // Clean AABB collider wrapping the wire entanglement
    const halfLen = length * 0.5;
    const halfThick = 0.52;
    const absCos = Math.abs(Math.cos(rotY));
    const absSin = Math.abs(Math.sin(rotY));
    const extX = halfLen * absCos + halfThick * absSin;
    const extZ = halfLen * absSin + halfThick * absCos;
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(cx - extX, 0, cz - extZ),
        new THREE.Vector3(cx + extX, 1.15, cz + extZ)
      ),
      tag,
    });
  };

  // 14 Concertina barbed-wire barriers flanking trenches, creek bridge, bunker & trail chokes
  const wireBarriers: Array<[number, number, number, number]> = [
    // Flanking Central-South Front-Line Trench North face
    [4.6, 4.7, 3.2, 0.04],
    [10.2, 4.7, 2.8, -0.06],
    // Flanking NW Trench South creek approaches
    [-11.0, -5.6, 3.0, 0.06],
    [-20.2, -8.3, 3.0, -0.05],
    [-18.4, -14.5, 3.8, 0.04],
    // Creek Bridge approaches (flanking outside the 4.4m bridge deck)
    [-5.8, -4.6, 2.8, 0.22],
    [2.8, -4.6, 2.8, -0.22],
    [-5.8, 1.4, 2.6, -0.18],
    // Comms Bunker perimeter (leaving West & South 2.4m doorways wide open!)
    [9.4, -17.6, 2.6, Math.PI * 0.5],
    [13.4, -14.5, 2.8, 0.04],
    [20.8, -14.5, 2.8, -0.04],
    // Logging road choke points & SW firing bay flank
    [-8.6, 14.3, 3.2, 0.05],
    [4.2, 23.6, 2.8, -0.35],
    [-4.8, 24.0, 2.6, 0.32],
  ];
  for (const [wx, wz, wlen, wrot] of wireBarriers) {
    addConcertinaBarrier(wx, wz, wlen, wrot);
  }

  // ==========================================================================
  // 5D. HELLISH BATTLEFIELD: 4 BURNING OIL-DRUM BRAZIERS, SMOLDERING WRECKED
  //     TACTICAL JEEP, 5 CHARRED SHELL CRATERS & 6 RED CHEMICAL FLARES
  // ==========================================================================
  const drumGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.92, 12);
  const coalBedGeo = new THREE.CylinderGeometry(0.28, 0.26, 0.14, 10);
  const flameConeGeo = new THREE.ConeGeometry(0.22, 0.78, 7);

  const brazierCoords: Array<[number, number]> = [
    [3.2, 11.2], // 1. Central-South Trench junction
    [-13.8, -9.2], // 2. NW Trench zigzag gap
    [2.8, 1.6], // 3. Creek Bridge East bank
    [17.6, 12.2], // 4. SE Camp / Watchtower edge
  ];

  for (let i = 0; i < brazierCoords.length; i++) {
    const [bx, bz] = brazierCoords[i];
    const drum = new THREE.Mesh(drumGeo, mats.corrugatedTin);
    drum.position.set(bx, 0.46, bz);
    drum.castShadow = true;
    drum.receiveShadow = true;
    drum.userData.material = 'metal';
    group.add(drum);
    shootableMeshes.push(drum);

    const coals = new THREE.Mesh(coalBedGeo, coalEmberMat);
    coals.position.set(bx, 0.88, bz);
    group.add(coals);

    // 3 flickering layered flame tongues per oil drum
    for (let f = 0; f < 3; f++) {
      const isInner = f === 2;
      const flame = new THREE.Mesh(flameConeGeo, isInner ? flameInnerMat : flameOuterMat);
      const baseXZ = isInner ? 0.58 : 0.92 - f * 0.14;
      const baseY = isInner ? 0.68 : 0.95 + f * 0.12;
      flame.position.set(
        bx + (f - 1) * 0.05,
        0.92 + baseY * 0.34,
        bz + (f === 1 ? 0.04 : -0.03)
      );
      flame.scale.set(baseXZ, baseY, baseXZ);
      flame.rotation.y = f * 1.1;
      group.add(flame);
      fireFlames.push({
        mesh: flame,
        baseScaleY: baseY,
        baseScaleXZ: baseXZ,
        phase: i * 2.1 + f * 1.7,
        speed: 9.5 + f * 3.2,
      });
    }

    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(bx - 0.36, 0, bz - 0.36),
        new THREE.Vector3(bx + 0.36, 1.0, bz + 0.36)
      ),
      tag: 'burning-brazier',
    });
  }

  // Smoldering Wrecked Tactical Jeep at (-5.6, 0, -18.5), yaw = 0.58
  const buildWreckedJeep = (jx: number, jz: number, rotY: number): void => {
    const jeep = new THREE.Group();
    jeep.position.set(jx, 0, jz);
    jeep.rotation.y = rotY;
    jeep.rotation.z = -0.09; // tilted onto blown front-left wheel
    group.add(jeep);

    const addPart = (
      w: number,
      h: number,
      d: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      rz = 0
    ): void => {
      const m = new THREE.Mesh(createTiledBox(w, h, d, 1.8), mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, 0, rz);
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.material = 'metal';
      jeep.add(m);
      shootableMeshes.push(m);
    };

    // Scorched chassis, buckled hood, open roll-cage frame
    addPart(1.88, 0.72, 4.15, 0, 0.72, 0, mats.charredEarth);
    addPart(1.76, 0.14, 1.45, 0, 1.18, -1.25, mats.darkMetal, 0.24, 0.08); // sprung hood
    addPart(1.82, 0.32, 0.22, 0, 0.56, -2.14, mats.barbedWireSteel); // mangled bumper
    // Bent roll-cage pillars
    for (const sx of [-0.82, 0.82]) {
      for (const sz of [-0.45, 1.25]) {
        addPart(0.08, 0.92, 0.08, sx, 1.48, sz, mats.darkMetal, 0, sx * 0.06);
      }
    }
    addPart(1.72, 0.08, 1.8, 0, 1.92, 0.4, mats.darkMetal);

    // 3 intact tires + 1 blown tilted rim
    const wheelGeo = new THREE.CylinderGeometry(0.4, 0.4, 0.3, 12);
    const wheelPos: Array<[number, number, boolean]> = [
      [-0.92, -1.32, true],
      [0.92, -1.32, false],
      [-0.92, 1.32, false],
      [0.92, 1.32, false],
    ];
    for (const [wx, wz, blown] of wheelPos) {
      const w = new THREE.Mesh(wheelGeo, rubberTireMat);
      w.rotation.z = Math.PI * 0.5 + (blown ? 0.35 : 0);
      w.position.set(wx, blown ? 0.26 : 0.4, wz);
      w.castShadow = true;
      jeep.add(w);
    }

    // Glowing smoldering engine-bay fire bed + animated flame tongues
    const engineCoals = new THREE.Mesh(coalBedGeo, coalEmberMat);
    engineCoals.scale.set(1.7, 1.0, 1.5);
    engineCoals.position.set(0, 1.08, -1.35);
    jeep.add(engineCoals);

    for (let f = 0; f < 3; f++) {
      const isInner = f === 2;
      const flame = new THREE.Mesh(flameConeGeo, isInner ? flameInnerMat : flameOuterMat);
      const baseXZ = isInner ? 0.65 : 1.05;
      const baseY = isInner ? 0.78 : 1.15;
      flame.position.set((f - 1) * 0.14, 1.45, -1.35 + (f === 1 ? 0.1 : -0.06));
      flame.scale.set(baseXZ, baseY, baseXZ);
      jeep.add(flame);
      fireFlames.push({
        mesh: flame,
        baseScaleY: baseY,
        baseScaleXZ: baseXZ,
        phase: 9.4 + f * 1.9,
        speed: 10.2 + f * 2.8,
      });
    }

    jeep.updateMatrixWorld(true);
    colliders.push({
      box: new THREE.Box3().setFromObject(jeep),
      tag: 'wrecked-jeep',
    });
  };
  buildWreckedJeep(-5.6, -18.5, 0.58);

  // 5 Charred Artillery Shell-Blast Craters filled with dark rain puddles
  const craterRimGeo = new THREE.TorusGeometry(1.0, 0.22, 6, 18);
  const craterDiscGeo = new THREE.CircleGeometry(1.0, 18);
  const craterSpecs: Array<[number, number, number]> = [
    [-4.2, 4.2, 2.2],
    [13.8, -5.2, 2.4],
    [-12.8, -19.8, 2.3],
    [3.8, -16.8, 2.1],
    [-14.2, 24.2, 2.2],
  ];
  for (let i = 0; i < craterSpecs.length; i++) {
    const [cx, cz, rad] = craterSpecs[i];
    // Scorched charred earth blast disc
    const disc = new THREE.Mesh(craterDiscGeo, mats.charredEarth);
    disc.rotation.x = -Math.PI * 0.5;
    disc.scale.set(rad * 1.35, rad * 1.35, 1);
    disc.position.set(cx, 0.009, cz);
    disc.receiveShadow = true;
    group.add(disc);

    // Low flattened mud/ash crater rim (non-colliding so players stride right over)
    const rim = new THREE.Mesh(craterRimGeo, mats.charredEarth);
    rim.rotation.x = Math.PI * 0.5;
    rim.scale.set(rad, rad, 0.34);
    rim.position.set(cx, 0.05, cz);
    rim.receiveShadow = true;
    group.add(rim);

    // Dark glossy rainwater puddle pooled in the crater center + animated ripple
    const cp = new THREE.Mesh(puddleGeo, puddleMat);
    cp.rotation.x = -Math.PI * 0.5;
    cp.scale.set(rad * 0.72, rad * 0.66, 1);
    cp.position.set(cx, 0.015, cz);
    group.add(cp);

    const rMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xbfd4e6,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      })
    );
    const ring = new THREE.Mesh(rippleGeo, rMat);
    ring.rotation.x = -Math.PI * 0.5;
    ring.position.set(cx, 0.02, cz);
    group.add(ring);
    puddleRipples.push({
      mesh: ring,
      mat: rMat,
      phase: (i * 0.29) % 1,
      speed: 0.78 + (i % 3) * 0.12,
      maxScale: rad * 0.65,
    });
  }

  // 6 Glowing Red Chemical Flares scattered along trench duckboards, bridge & approaches
  const chemFlareGeo = new THREE.CylinderGeometry(0.036, 0.036, 0.3, 8);
  const chemTipGeo = new THREE.SphereGeometry(0.045, 8, 6);
  const chemicalFlares: Array<[number, number, number]> = [
    [6.8, 7.8, 0.4], // Central-South Trench duckboard
    [7.4, 12.6, 1.2], // Central-South Comm Trench
    [-8.6, -8.8, -0.5], // NW Trench East leg
    [-18.8, -11.4, 0.8], // NW Dugout duckboard
    [-8.4, 17.4, -0.3], // SW Sandbag Bay
    [-1.5, 2.2, 0.9], // Footbridge South approach
  ];
  for (const [fx, fz, fyaw] of chemicalFlares) {
    const fGrp = new THREE.Group();
    fGrp.position.set(fx, 0.04, fz);
    fGrp.rotation.y = fyaw;
    group.add(fGrp);

    const body = new THREE.Mesh(chemFlareGeo, flareBodyMat);
    body.rotation.z = Math.PI * 0.5;
    fGrp.add(body);

    const tip = new THREE.Mesh(chemTipGeo, flareTipMat);
    tip.position.x = 0.16;
    fGrp.add(tip);
  }

  // ==========================================================================
  // 6. PERIMETER ENCLOSURE (X: ±38, Z: ±38)
  //    Weathered timber fence + barbed wire + massive perimeter ridge boulders
  // ==========================================================================
  const BOUND = 38.0;

  // Continuous invisible/fence-backed perimeter colliders so players stay strictly inside ±37.6
  colliders.push(
    { box: new THREE.Box3(new THREE.Vector3(-BOUND - 1, 0, -BOUND - 1), new THREE.Vector3(BOUND + 1, 5, -BOUND + 0.4)), tag: 'perimeter-north' },
    { box: new THREE.Box3(new THREE.Vector3(-BOUND - 1, 0, BOUND - 0.4), new THREE.Vector3(BOUND + 1, 5, BOUND + 1)), tag: 'perimeter-south' },
    { box: new THREE.Box3(new THREE.Vector3(-BOUND - 1, 0, -BOUND - 1), new THREE.Vector3(-BOUND + 0.4, 5, BOUND + 1)), tag: 'perimeter-west' },
    { box: new THREE.Box3(new THREE.Vector3(BOUND - 0.4, 0, -BOUND - 1), new THREE.Vector3(BOUND + 1, 5, BOUND + 1)), tag: 'perimeter-east' }
  );

  // Timber perimeter posts & rails + upper barbed wire strands along all 4 sides
  const fenceSpan = 75.6;
  for (const side of [-1, 1]) {
    const zEdge = side * (BOUND - 0.35);
    const xEdge = side * (BOUND - 0.35);
    // Horizontal rails (North/South)
    addBox(fenceSpan, 0.14, 0.12, 0, 0.85, zEdge, mats.weatheredTimber, { collide: false, shootable: false });
    addBox(fenceSpan, 0.14, 0.12, 0, 1.65, zEdge, mats.weatheredTimber, { collide: false, shootable: false });
    addBox(fenceSpan, 0.04, 0.04, 0, 2.25, zEdge, barbedWireMat, { collide: false, shootable: false, castShadow: false });
    // Horizontal rails (East/West)
    addBox(0.12, 0.14, fenceSpan, xEdge, 0.85, 0, mats.weatheredTimber, { collide: false, shootable: false });
    addBox(0.12, 0.14, fenceSpan, xEdge, 1.65, 0, mats.weatheredTimber, { collide: false, shootable: false });
    addBox(0.04, 0.04, fenceSpan, xEdge, 2.25, 0, barbedWireMat, { collide: false, shootable: false, castShadow: false });

    // Posts every 6m
    for (let p = -36; p <= 36; p += 6) {
      addBox(0.22, 2.45, 0.22, p, 1.225, zEdge, mats.weatheredTimber, { collide: false, shootable: false });
      addBox(0.22, 2.45, 0.22, xEdge, 1.225, p, mats.weatheredTimber, { collide: false, shootable: false });
    }
  }

  // Massive perimeter ridge boulders framing the outer treeline
  const ridgeBoulders: Array<[number, number, number, number, number]> = [
    [-36.5, -28.0, 3.2, 2.8, 2.8],
    [-36.5, -6.0, 3.0, 2.6, 3.4],
    [-36.5, 25.0, 3.4, 2.9, 3.0],
    [36.5, -28.0, 3.2, 2.7, 3.0],
    [36.5, 0.0, 3.0, 2.5, 3.4],
    [36.5, 27.0, 3.3, 2.8, 3.0],
    [-16.0, -36.5, 3.6, 2.9, 2.8],
    [14.0, -36.5, 3.8, 3.0, 2.8],
    [-15.0, 36.5, 3.2, 2.5, 2.6],
    [16.0, 36.5, 3.4, 2.6, 2.6],
  ];
  for (const [rx, rz, sx, sy, sz] of ridgeBoulders) {
    addBoulderCluster(rx, rz, sx, sy, sz, false);
  }

  // ==========================================================================
  // 7. LIGHTING, LANTERNS, EMERGENCY BEACONS, VOLUMETRIC SUNBEAMS & LIVE RAIN
  // ==========================================================================
  const fog = new THREE.FogExp2(0x050911, 0.023);
  scene.fog = fog;

  const hemiLight = new THREE.HemisphereLight(0x18273e, 0x06090b, 0.18);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0x4e74ad, 0.48);
  sunLight.position.set(24.0, 36.0, 28.0);
  sunLight.target.position.set(0.0, 0.0, 0.0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 4.0;
  sunLight.shadow.camera.far = 128.0;
  sunLight.shadow.camera.left = -44;
  sunLight.shadow.camera.right = 44;
  sunLight.shadow.camera.top = 44;
  sunLight.shadow.camera.bottom = -44;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.032;
  group.add(sunLight);
  group.add(sunLight.target);

  // Forest tactical & landmark point lights (carefully budgeted for 60fps WebGL)
  const fixtures: ForestLightFixture[] = [];
  const lanternGeo = new THREE.CylinderGeometry(0.09, 0.11, 0.24, 8);
  const beaconGeo = new THREE.SphereGeometry(0.11, 10, 8);

  const addForestLight = (
    x: number,
    y: number,
    z: number,
    kind: ForestLightFixture['kind'],
    colorHex: number,
    intensity: number,
    distance: number,
    withBulb = true
  ): void => {
    let bulbMat: THREE.MeshStandardMaterial | undefined;
    if (withBulb) {
      bulbMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: colorHex,
          emissive: colorHex,
          emissiveIntensity: 2.6,
          roughness: 0.22,
        })
      );
      const bulb = new THREE.Mesh(
        kind === 'beacon' || kind === 'flare' ? beaconGeo : lanternGeo,
        bulbMat
      );
      bulb.position.set(x, y, z);
      group.add(bulb);
    }

    const light = new THREE.PointLight(colorHex, intensity, distance, 2.0);
    light.position.set(x, y - 0.08, z);
    group.add(light);

    fixtures.push({
      light,
      bulbMat,
      kind,
      baseIntensity: intensity,
      phase: fixtures.length * 3.17,
    });
  };

  // 1. Ranger Cabin covered porch warm flickering amber lantern
  addForestLight(-10.55, 2.65, 8.0, 'lantern', 0xffaa48, 10.5, 20.0);
  // 2. Ranger Cabin interior warm hanging lantern
  addForestLight(-18.5, 2.95, 8.0, 'lantern', 0xffb860, 8.0, 16.0);
  // 3. Comms Bunker interior eerie pulsing red emergency beacon
  addForestLight(17.0, 2.95, -21.0, 'beacon', 0xff2820, 9.5, 18.0);
  // 4. Comms Bunker exterior west doorway red warning strobe
  addForestLight(10.55, 2.85, -21.0, 'beacon', 0xff2c22, 6.5, 15.0);
  // 5. Tactical Camp glowing red road-flare
  addForestLight(11.2, 0.22, 19.5, 'flare', 0xff3422, 11.0, 18.0);
  // 6. Tactical Camp tripod worklight
  addForestLight(16.2, 2.38, 18.8, 'worklight', 0xd8ecff, 12.0, 24.0);
  // 7. Footbridge south-west trail marker lantern
  addForestLight(-3.72, 1.32, 1.2, 'lantern', 0xffbe68, 5.5, 14.0);
  // 8-9. Subtle flickering red trench chemical-flare lights (Central-South & NW trenches)
  addForestLight(6.8, 0.28, 7.8, 'flare', 0xff2c1a, 6.0, 12.5, false);
  addForestLight(-8.6, 0.28, -8.8, 'flare', 0xff2c1a, 6.0, 12.5, false);
  // 10-12. Warm crackling burning-brazier firelights (Trench junction, NW zigzag, Creek East)
  addForestLight(3.2, 1.38, 11.2, 'fire', 0xff7426, 9.0, 15.5, false);
  addForestLight(-13.8, 1.38, -9.2, 'fire', 0xff7426, 9.0, 15.5, false);
  addForestLight(2.8, 1.38, 1.6, 'fire', 0xff7426, 8.5, 15.0, false);

  // Volumetric Golden Sunbeam Shafts (visible in harsh_sun preset)
  const sunbeamTex = trackTex(createSunbeamTexture());
  const sunbeamMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: sunbeamTex,
      color: 0xffe6b0,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const sunbeamGroup = new THREE.Group();
  group.add(sunbeamGroup);
  const sunbeamGeo = new THREE.PlaneGeometry(3.4, 24.0);
  const sunbeamSpecs: Array<[number, number, number]> = [
    [-1.5, 20.0, 1.0],
    [-1.5, 2.5, 1.15],
    [-9.5, 8.5, 1.05],
    [-18.0, -9.5, 1.0],
    [1.5, -14.5, 1.1],
    [8.5, -20.0, 1.0],
    [15.0, -8.5, 1.05],
    [16.5, 14.5, 1.1],
    [8.0, 19.0, 0.95],
    [-15.5, 22.0, 1.0],
  ];
  for (const [sx, sz, sc] of sunbeamSpecs) {
    // Crossed billboard planes so rays look volumetric from any viewing angle
    for (let k = 0; k < 2; k++) {
      const shaft = new THREE.Mesh(sunbeamGeo, sunbeamMat);
      shaft.position.set(sx, 9.5, sz);
      shaft.scale.set(sc, 1, 1);
      shaft.rotation.z = -0.34;
      shaft.rotation.x = 0.22;
      shaft.rotation.y = k * Math.PI * 0.5 + 0.35;
      sunbeamGroup.add(shaft);
    }
  }

  // Low-Hanging Drifting Forest Fog Ribbons threading between tree trunks & over the creek
  const fogRibbonTex = trackTex(createFogRibbonTexture());
  const fogRibbonMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: fogRibbonTex,
      color: 0x4e6884,
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    })
  );
  const fogRibbonGeo = new THREE.PlaneGeometry(11.5, 2.6);
  const fogRibbons: FogRibbonEntity[] = [];
  const fogRibbonSpecs: Array<[number, number, number, number, number]> = [
    // Hovering along the shallow forest creek
    [-25.0, 1.05, -2.8, 0.12, 1.1],
    [-16.0, 1.2, -2.3, -0.06, 1.0],
    [-7.5, 1.0, -2.1, 0.08, 1.15],
    [2.5, 1.15, -1.9, -0.1, 1.05],
    [11.5, 1.05, -1.6, 0.06, 1.1],
    [21.0, 1.25, -1.0, -0.08, 1.15],
    // Threading through the NW & SW pine hollows
    [-24.0, 1.45, -16.5, 0.42, 1.2],
    [-15.5, 1.3, -22.0, -0.35, 1.1],
    [-22.0, 1.5, -27.5, 0.25, 1.15],
    [-22.5, 1.25, 19.5, 0.55, 1.1],
    [-14.5, 1.35, 24.5, -0.28, 1.05],
    [-26.5, 1.4, 7.5, 1.48, 1.0],
    // Cabin clearing, logging trail & bunker ridge mist wisps
    [-9.5, 1.15, 11.5, 0.72, 0.95],
    [-1.2, 1.1, 22.5, 0.18, 1.0],
    [-1.5, 1.2, 11.0, -0.22, 0.95],
    [1.0, 1.25, -14.5, 0.3, 1.05],
    [7.5, 1.35, -25.0, -0.4, 1.1],
    // East creek woods & camp perimeter
    [21.5, 1.4, -10.5, 0.5, 1.15],
    [14.5, 1.25, 8.5, -0.45, 1.0],
    [24.5, 1.35, 18.0, 1.25, 1.05],
  ];
  for (let i = 0; i < fogRibbonSpecs.length; i++) {
    const [fx, fy, fz, rotY, sc] = fogRibbonSpecs[i];
    const ribbon = new THREE.Mesh(fogRibbonGeo, fogRibbonMat);
    ribbon.position.set(fx, fy, fz);
    ribbon.rotation.y = rotY;
    ribbon.scale.set(sc, 0.85 + (i % 3) * 0.14, 1);
    ribbon.renderOrder = 2;
    group.add(ribbon);

    fogRibbons.push({
      mesh: ribbon,
      baseX: fx,
      baseY: fy,
      baseZ: fz,
      driftDirX: Math.cos(rotY),
      driftDirZ: -Math.sin(rotY),
      driftSpeed: 0.12 + (i % 4) * 0.035,
      driftSpan: 2.2 + (i % 3) * 0.8,
      phase: i * 1.13,
    });
  }

  // Live Falling Rain Particle System (pooled THREE.Points with in-place Float32Array)
  const RAIN_COUNT = 1600;
  const RAIN_HALF_SPAN = 34.0;
  const RAIN_MAX_Y = 22.0;
  const rainPositions = new Float32Array(RAIN_COUNT * 3);
  const rainSpeeds = new Float32Array(RAIN_COUNT);

  for (let i = 0; i < RAIN_COUNT; i++) {
    rainPositions[i * 3] = (rng() * 2 - 1) * RAIN_HALF_SPAN;
    rainPositions[i * 3 + 1] = rng() * RAIN_MAX_Y;
    rainPositions[i * 3 + 2] = (rng() * 2 - 1) * RAIN_HALF_SPAN;
    rainSpeeds[i] = 15.5 + rng() * 7.5;
  }

  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainTex = trackTex(createRainStreakTexture());
  const rainMat = trackMat(
    new THREE.PointsMaterial({
      map: rainTex,
      color: 0xa4c0dc,
      size: 0.42,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      sizeAttenuation: true,
    })
  );
  const rainPoints = new THREE.Points(rainGeo, rainMat);
  rainPoints.frustumCulled = false;
  group.add(rainPoints);

  // ==========================================================================
  // 8. BIOLOGICAL & ATMOSPHERIC LIFE (MIST, MOTHS, CROWS, CRITTERS, 68 FOLIAGE)
  // ==========================================================================
  const foliageList: FoliageClusterAnchor[] = [];
  const foliageSeeds: Array<[number, number, 'fern' | 'shrub' | 'weed', number]> = [
    // Creek bank lush ferns & shrubs
    [-24.0, -0.2, 'fern', 1.25],
    [-19.2, 0.1, 'fern', 1.18],
    [-13.5, 0.2, 'shrub', 1.2],
    [-8.5, 0.4, 'fern', 1.22],
    [-5.2, 0.3, 'fern', 1.1],
    [2.8, 0.4, 'fern', 1.2],
    [6.8, 0.6, 'shrub', 1.15],
    [11.2, 0.7, 'fern', 1.25],
    [19.5, 0.8, 'fern', 1.18],
    [24.5, 1.2, 'shrub', 1.22],
    [-26.0, -5.4, 'fern', 1.25],
    [-17.0, -4.8, 'shrub', 1.15],
    [-9.5, -4.6, 'fern', 1.2],
    [-5.4, -4.5, 'fern', 1.12],
    [2.6, -4.3, 'fern', 1.18],
    [8.2, -4.1, 'shrub', 1.2],
    [14.5, -3.9, 'fern', 1.15],
    [22.0, -3.5, 'fern', 1.24],
    // Cabin perimeter ferns & weeds
    [-10.2, 2.2, 'fern', 1.15],
    [-10.2, 13.6, 'fern', 1.2],
    [-14.5, 13.8, 'shrub', 1.18],
    [-21.5, 13.8, 'fern', 1.12],
    [-24.8, 11.2, 'shrub', 1.22],
    [-24.8, 4.5, 'fern', 1.15],
    [-22.2, 2.2, 'weed', 1.1],
    [-15.2, 2.2, 'fern', 1.18],
    // Bunker ridge ferns, shrubs & weeds
    [10.2, -15.2, 'fern', 1.15],
    [10.2, -26.5, 'shrub', 1.25],
    [15.0, -26.8, 'weed', 1.1],
    [21.5, -26.8, 'shrub', 1.2],
    [23.8, -22.5, 'fern', 1.18],
    [23.8, -17.2, 'fern', 1.22],
    [19.8, -15.0, 'weed', 1.08],
    [12.8, -15.0, 'fern', 1.12],
    // Tactical Camp & Watchtower understory
    [18.2, 11.8, 'fern', 1.15],
    [23.8, 12.2, 'shrub', 1.22],
    [24.0, 17.8, 'fern', 1.2],
    [18.2, 17.8, 'weed', 1.05],
    [11.8, 13.2, 'fern', 1.1],
    [10.8, 17.0, 'weed', 1.12],
    [19.5, 22.8, 'shrub', 1.18],
    [12.4, 25.5, 'fern', 1.15],
    // Deep woods understory ferns, shrubs & weeds across all 4 quadrants
    [-28.0, -24.5, 'fern', 1.3],
    [-22.5, -18.0, 'shrub', 1.25],
    [-14.8, -24.5, 'fern', 1.22],
    [-8.5, -22.2, 'weed', 1.15],
    [-27.2, -10.5, 'shrub', 1.28],
    [-15.0, -9.5, 'fern', 1.2],
    [-4.2, -15.5, 'fern', 1.15],
    [4.2, -10.5, 'weed', 1.1],
    [27.5, -19.5, 'shrub', 1.25],
    [28.2, -12.0, 'fern', 1.22],
    [15.2, -8.2, 'fern', 1.18],
    [26.5, 7.2, 'shrub', 1.24],
    [16.5, 6.8, 'fern', 1.2],
    [7.2, 9.8, 'weed', 1.12],
    [-27.5, 8.5, 'fern', 1.25],
    [-25.5, 18.2, 'shrub', 1.2],
    [-18.2, 19.0, 'fern', 1.18],
    [-10.5, 18.5, 'weed', 1.14],
    [-25.5, 26.2, 'fern', 1.25],
    [-17.2, 26.8, 'shrub', 1.22],
    [-10.2, 25.5, 'fern', 1.18],
    [-4.8, 29.8, 'weed', 1.1],
    [5.2, 29.5, 'fern', 1.15],
    [11.2, 28.5, 'shrub', 1.2],
    [21.5, 27.2, 'fern', 1.22],
    [27.5, 23.5, 'shrub', 1.25],
  ];
  for (const [fx, fz, kind, scale] of foliageSeeds) {
    foliageList.push({ position: [fx, 0, fz], kind, scale });
  }

  // Surrounding earth terrain & distant Appalachian mountain horizon ring
  const worldHorizon = createWorldHorizon({
    innerRadius: 62,
    outerRadius: 420,
    mountainHeight: 88,
    preset: initialPreset,
  });
  group.add(worldHorizon.group);

  const life = createAtmosphericLife({
    bounds: { minX: -36, maxX: 36, minY: 0, maxY: 7.5, minZ: -36, maxZ: 36 },
    dustCount: 380,
    pollenCount: 220,
    mistZones: [
      // Dense mist along the shallow forest creek & footbridge
      { position: [-22.0, 0.05, -2.5], radius: 6.5, count: 10, color: 0xc2d2de },
      { position: [-8.0, 0.05, -2.2], radius: 6.0, count: 10, color: 0xc4d4e0 },
      { position: [6.0, 0.05, -1.8], radius: 6.5, count: 10, color: 0xc4d4e0 },
      { position: [20.0, 0.05, -1.2], radius: 6.0, count: 9, color: 0xc2d2de },
      // Pine hollow & trail mist banks
      { position: [0.0, 0.04, 21.0], radius: 7.0, count: 9, color: 0xbecdd9 },
      { position: [-16.0, 0.04, -17.0], radius: 7.5, count: 9, color: 0xbacbd8 },
      { position: [3.0, 0.04, -24.0], radius: 6.5, count: 8, color: 0xbecdd9 },
      { position: [17.0, 0.04, 15.0], radius: 6.5, count: 8, color: 0xc4d0d8 },
      { position: [-18.0, 0.04, 22.0], radius: 6.5, count: 8, color: 0xbacbd8 },
    ],
    lampSwarms: [
      { position: [-10.55, 2.6, 8.0], count: 9, radius: 0.9, color: 0xffc67a }, // Cabin porch lantern
      { position: [-18.5, 2.88, 8.0], count: 6, radius: 0.75, color: 0xffcc88 }, // Cabin interior
      { position: [16.2, 2.38, 18.8], count: 9, radius: 1.0, color: 0xe0f0ff }, // Camp worklight
      { position: [11.2, 0.48, 19.5], count: 6, radius: 0.7, color: 0xff7058 }, // Camp flare
      { position: [10.55, 2.8, -21.0], count: 6, radius: 0.75, color: 0xff6252 }, // Bunker beacon
      { position: [-3.72, 1.32, 1.2], count: 6, radius: 0.7, color: 0xffcf88 }, // Bridge lantern
    ],
    birdPerches: [
      // Forest crows/ravens perched on cabin roof, porch, watchtower, bunker & trail sign
      { position: [-18.5, 5.08, 8.0], roamRadius: 16, circleHeight: 10.5 },
      { position: [-15.2, 5.08, 8.0], roamRadius: 15, circleHeight: 11.0 },
      { position: [-10.3, 3.35, 4.2], roamRadius: 14, circleHeight: 9.5 },
      { position: [21.0, 7.42, 15.0], roamRadius: 16, circleHeight: 11.5 },
      { position: [18.8, 5.7, 12.6], roamRadius: 15, circleHeight: 10.0 },
      { position: [13.2, 4.22, -15.9], roamRadius: 16, circleHeight: 11.0 },
      { position: [21.0, 4.22, -26.1], roamRadius: 15, circleHeight: 10.5 },
      { position: [4.5, 2.32, 27.6], roamRadius: 14, circleHeight: 9.5 },
      { position: [-3.7, 1.15, -3.1], roamRadius: 14, circleHeight: 9.0 },
      { position: [0.7, 1.15, -0.9], roamRadius: 14, circleHeight: 9.5 },
      { position: [-26.5, 2.1, -1.2], roamRadius: 15, circleHeight: 10.0 },
      { position: [25.2, 1.85, -4.6], roamRadius: 15, circleHeight: 10.0 },
    ],
    critterRuns: [
      // Scurrying woodland critters along fallen logs, cabin foundation & creek banks
      { start: [-9.2, 0, 22.8], end: [-5.2, 0, 23.6] },
      { start: [-24.5, 0, 13.6], end: [-13.5, 0, 13.6] },
      { start: [-22.8, 0, -5.4], end: [-12.0, 0, -5.0] },
      { start: [11.5, 0, -14.8], end: [22.5, 0, -14.8] },
      { start: [14.0, 0, -11.2], end: [18.8, 0, -10.4] },
      { start: [6.4, 0, 23.6], end: [10.6, 0, 24.4] },
    ],
    foliage: foliageList,
  });
  group.add(life.group);

  // ==========================================================================
  // 9. 14 REACTIVE HINGED STEEL SILHOUETTE TARGETS
  // ==========================================================================
  const targets = new Map<string, SteelTargetEntity>();
  const targetList: SteelTargetEntity[] = [];

  const torsoGeo = new THREE.BoxGeometry(0.46, 0.62, 0.028);
  const headGeo = new THREE.BoxGeometry(0.2, 0.22, 0.028);
  const postGeo = new THREE.BoxGeometry(0.065, 0.92, 0.04);
  const baseCrossGeo = new THREE.BoxGeometry(0.56, 0.05, 0.52);

  const targetPlacements: Array<{ x: number; z: number; yaw: number }> = [
    { x: -3.8, z: 18.8, yaw: 0.22 }, // 1. South logging trail west shoulder
    { x: 5.2, z: 14.2, yaw: -0.35 }, // 2. South-East trail fork toward camp
    { x: 16.5, z: 14.2, yaw: -0.4 }, // 3. Tactical Camp clearing by watchtower
    { x: 20.5, z: 22.2, yaw: -0.55 }, // 4. Behind parked off-road truck
    { x: -11.6, z: 5.0, yaw: 0.5 }, // 5. Ranger Cabin front porch north end
    { x: -19.2, z: 9.2, yaw: 0.35 }, // 6. Ranger Cabin interior
    { x: -21.8, z: 24.2, yaw: 0.28 }, // 7. SW woods flank
    { x: -1.5, z: -7.6, yaw: 0.0 }, // 8. North side of wooden footbridge
    { x: -15.5, z: -15.0, yaw: 0.25 }, // 9. NW pine grove
    { x: -25.0, z: -16.2, yaw: 0.4 }, // 10. Far NW ridge woods
    { x: 2.2, z: -23.0, yaw: -0.15 }, // 11. North trail bunker approach
    { x: 16.8, z: -20.8, yaw: -0.5 }, // 12. Comms Bunker interior
    { x: 15.8, z: -13.2, yaw: -0.2 }, // 13. Comms Bunker south breach lane
    { x: 24.2, z: 6.2, yaw: -0.35 }, // 14. East creek flank woods
  ];

  targetPlacements.forEach((tp, idx) => {
    const id = `forest-target-${idx + 1}`;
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
  // 10. BULLET HOLE DECALS (RING BUFFER MAX 60) & IMPACT SPARK/MUD POOL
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
      p.gravity = isSteel ? 11.5 : 4.8;

      p.mesh.position.copy(point).addScaledVector(normal, 0.02);
      const scale = isSteel ? 0.65 + Math.random() * 0.7 : 1.05 + Math.random() * 1.3;
      p.mesh.scale.setScalar(scale);
      p.mesh.visible = true;

      if (isSteel) {
        p.mat.color.setHex(Math.random() > 0.3 ? 0xffbb44 : 0xfff0b0);
      } else {
        p.mat.color.setHex(Math.random() > 0.45 ? 0x6b5842 : 0x4b4a44);
      }
      p.mat.opacity = 1.0;

      const spread = isSteel ? 2.8 : 1.5;
      const speed = isSteel ? 2.8 + Math.random() * 4.5 : 0.8 + Math.random() * 1.8;
      p.vel.set(
        normal.x * speed + (Math.random() - 0.5) * spread,
        normal.y * speed + (Math.random() - 0.25) * spread,
        normal.z * speed + (Math.random() - 0.5) * spread
      );
    }
  };

  // ==========================================================================
  // 11. 14 TACTICAL FOREST / CABIN / BUNKER / TRAIL ENEMY SPAWNS
  //     Every spawn & patrol waypoint verified clear of all colliders
  // ==========================================================================
  const enemySpawns: EnemySpawnSpec[] = [
    {
      id: 'forest-trail-south',
      position: [-1.5, 0, 15.5],
      patrol: [
        [-1.5, 0, 15.5],
        [-1.5, 0, 7.5],
        [4.5, 0, 18.0],
      ],
      zone: 'South Logging Trail',
    },
    {
      id: 'forest-camp-west',
      position: [9.5, 0, 15.5],
      patrol: [
        [9.5, 0, 15.5],
        [9.5, 0, 19.8],
        [15.5, 0, 19.5],
      ],
      zone: 'Tactical Camp Approach',
    },
    {
      id: 'forest-watchtower',
      position: [21.0, 0, 15.0],
      patrol: [
        [21.0, 0, 15.0],
        [17.5, 0, 15.0],
        [21.0, 0, 19.5],
      ],
      zone: 'SE Watchtower Base',
    },
    {
      id: 'forest-camp-truck',
      position: [22.0, 0, 24.0],
      patrol: [
        [22.0, 0, 24.0],
        [18.5, 0, 27.5],
        [25.5, 0, 19.5],
      ],
      zone: 'SE Camp Truck Flank',
    },
    {
      id: 'forest-cabin-porch',
      position: [-8.5, 0, 8.0],
      patrol: [
        [-8.5, 0, 8.0],
        [-11.6, 0, 8.0],
        [-8.5, 0, 12.2],
      ],
      zone: 'Ranger Cabin Porch',
    },
    {
      id: 'forest-cabin-interior',
      position: [-18.2, 0, 7.8],
      patrol: [
        [-18.2, 0, 7.8],
        [-15.2, 0, 7.8],
        [-19.2, 0, 5.2],
      ],
      zone: 'Ranger Cabin Interior',
    },
    {
      id: 'forest-sw-woods',
      position: [-16.5, 0, 23.8],
      patrol: [
        [-16.5, 0, 23.8],
        [-24.2, 0, 23.8],
        [-11.5, 0, 23.8],
      ],
      zone: 'SW Pine Woods',
    },
    {
      id: 'forest-bridge-north',
      position: [-1.5, 0, -8.5],
      patrol: [
        [-1.5, 0, -8.5],
        [-1.5, 0, -2.0],
        [-1.5, 0, -14.5],
      ],
      zone: 'Creek Footbridge',
    },
    {
      id: 'forest-nw-hollow',
      position: [-16.5, 0, -17.0],
      patrol: [
        [-16.5, 0, -17.0],
        [-24.5, 0, -16.5],
        [-11.0, 0, -13.0],
      ],
      zone: 'NW Pine Hollow',
    },
    {
      id: 'forest-nw-ridge',
      position: [-14.0, 0, -25.5],
      patrol: [
        [-14.0, 0, -25.5],
        [-23.2, 0, -25.5],
        [-11.5, 0, -21.5],
      ],
      zone: 'NW Ridge',
    },
    {
      id: 'forest-north-trail',
      position: [1.5, 0, -21.0],
      patrol: [
        [1.5, 0, -21.0],
        [7.5, 0, -21.0],
        [1.5, 0, -27.5],
      ],
      zone: 'North Logging Trail',
    },
    {
      id: 'forest-bunker-interior',
      position: [16.8, 0, -21.0],
      patrol: [
        [16.8, 0, -21.0],
        [13.5, 0, -21.0],
        [17.0, 0, -18.0],
      ],
      zone: 'Comms Bunker Interior',
    },
    {
      id: 'forest-bunker-south',
      position: [17.0, 0, -13.2],
      patrol: [
        [17.0, 0, -13.2],
        [22.5, 0, -12.5],
        [13.0, 0, -12.5],
      ],
      zone: 'Comms Bunker South Ridge',
    },
    {
      id: 'forest-east-creek',
      position: [16.8, 0, 2.5],
      patrol: [
        [16.8, 0, 2.5],
        [10.2, 0, 2.5],
        [23.5, 0, 7.5],
      ],
      zone: 'East Creek Ford',
    },
  ];

  // ==========================================================================
  // 12. DAY / NIGHT LIGHTING PRESETS (`setLightingPreset`)
  // ==========================================================================
  let currentPreset: BodycamSettings['lightingPreset'] = initialPreset;
  let rainSpeedScale = 1.0;

  const setLightingPreset = (preset: BodycamSettings['lightingPreset']): void => {
    currentPreset = preset;

    if (preset === 'night_raid') {
      // Dark, brooding moonlit wet forest — weapon flashlight cuts through rain & mist
      fog.color.setHex(0x050911);
      fog.density = 0.023;
      scene.background = new THREE.Color(0x04070d);

      sunLight.color.setHex(0x4e74ad);
      sunLight.intensity = 0.48;
      sunLight.position.set(22.0, 38.0, 26.0);
      hemiLight.color.setHex(0x18273e);
      hemiLight.groundColor.setHex(0x06090b);
      hemiLight.intensity = 0.18;

      rainMat.color.setHex(0x9bb8d8);
      rainMat.opacity = 0.44;
      rainMat.size = 0.44;
      rainSpeedScale = 1.15;
      sunbeamGroup.visible = false;
      fogRibbonMat.color.setHex(0x4b6582);
      fogRibbonMat.opacity = 0.16;

      headlightMat.emissiveIntensity = 2.4;
      taillightMat.emissiveIntensity = 2.2;
      puddleMat.opacity = 0.68;

      for (const f of fixtures) {
        const boost =
          f.kind === 'beacon'
            ? 1.35
            : f.kind === 'fire'
              ? 1.3
              : f.kind === 'flare'
                ? 1.25
                : 1.15;
        f.light.intensity = f.baseIntensity * boost;
        if (f.bulbMat) f.bulbMat.emissiveIntensity = 3.2;
      }
    } else if (preset === 'overcast_cqb') {
      // Gloomy, misty Pacific Northwest wet overcast day
      fog.color.setHex(0x3b4852);
      fog.density = 0.0155;
      scene.background = new THREE.Color(0x4a5964);

      sunLight.color.setHex(0xcfdce6);
      sunLight.intensity = 2.15;
      sunLight.position.set(18.0, 42.0, 24.0);
      hemiLight.color.setHex(0x8fa5b6);
      hemiLight.groundColor.setHex(0x222a22);
      hemiLight.intensity = 0.85;

      rainMat.color.setHex(0xc4d2de);
      rainMat.opacity = 0.36;
      rainMat.size = 0.4;
      rainSpeedScale = 0.95;
      sunbeamGroup.visible = false;
      fogRibbonMat.color.setHex(0x96a8b6);
      fogRibbonMat.opacity = 0.22;

      headlightMat.emissiveIntensity = 1.1;
      taillightMat.emissiveIntensity = 1.2;
      puddleMat.opacity = 0.62;

      for (const f of fixtures) {
        const scale =
          f.kind === 'beacon'
            ? 0.95
            : f.kind === 'fire'
              ? 0.9
              : f.kind === 'worklight'
                ? 0.72
                : 0.82;
        f.light.intensity = f.baseIntensity * scale;
        if (f.bulbMat) f.bulbMat.emissiveIntensity = 2.1;
      }
    } else {
      // harsh_sun — Piercing sunlit morning forest with volumetric golden god-rays!
      fog.color.setHex(0x98b2c4);
      fog.density = 0.0085;
      scene.background = new THREE.Color(0x8cb3d4);

      sunLight.color.setHex(0xffeed0);
      sunLight.intensity = 4.5;
      sunLight.position.set(30.0, 34.0, 22.0);
      hemiLight.color.setHex(0xd8e8f8);
      hemiLight.groundColor.setHex(0x2f3828);
      hemiLight.intensity = 0.92;

      // Light atmospheric sunlit mist/drizzle instead of heavy storm rain
      rainMat.color.setHex(0xfff3d8);
      rainMat.opacity = 0.08;
      rainMat.size = 0.24;
      rainSpeedScale = 0.28;
      sunbeamGroup.visible = true;
      fogRibbonMat.color.setHex(0xffecd0);
      fogRibbonMat.opacity = 0.1;

      headlightMat.emissiveIntensity = 0.45;
      taillightMat.emissiveIntensity = 0.6;
      puddleMat.opacity = 0.48;

      for (const f of fixtures) {
        const scale = f.kind === 'beacon' ? 0.7 : f.kind === 'fire' ? 0.45 : 0.35;
        f.light.intensity = f.baseIntensity * scale;
        if (f.bulbMat) f.bulbMat.emissiveIntensity = f.kind === 'beacon' ? 1.8 : 0.85;
      }
    }

    life.setLightingMood(preset);
    worldHorizon.setLightingPreset(preset);
  };

  // ==========================================================================
  // 13. LEVEL CONTEXT ASSEMBLY & CLEAN DISPOSE
  // ==========================================================================
  const levelContext: LevelContext = {
    mapId: 'forest',
    group,
    colliders,
    shootableMeshes,
    spawnPosition: new THREE.Vector3(0, 0, 31.5),
    spawnYaw: 0,
    targetsHitCount: 0,
    totalTargets: targetList.length,
    enemySpawns,

    update(dt: number, elapsed: number): void {
      const clampedDt = Math.min(dt, 0.05);

      // 1. Live falling rain particle streaks (fast in-place Float32Array update)
      const posAttr = rainGeo.attributes.position as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const windX = currentPreset === 'harsh_sun' ? -0.35 : -1.85;
      const windZ = currentPreset === 'harsh_sun' ? 0.2 : 0.65;
      for (let i = 0; i < RAIN_COUNT; i++) {
        const idx = i * 3;
        arr[idx] += windX * clampedDt;
        arr[idx + 1] -= rainSpeeds[i] * rainSpeedScale * clampedDt;
        arr[idx + 2] += windZ * clampedDt;

        if (arr[idx + 1] < 0) {
          arr[idx + 1] += RAIN_MAX_Y;
        }
        if (arr[idx] < -RAIN_HALF_SPAN) arr[idx] += RAIN_HALF_SPAN * 2;
        else if (arr[idx] > RAIN_HALF_SPAN) arr[idx] -= RAIN_HALF_SPAN * 2;
        if (arr[idx + 2] < -RAIN_HALF_SPAN) arr[idx + 2] += RAIN_HALF_SPAN * 2;
        else if (arr[idx + 2] > RAIN_HALF_SPAN) arr[idx + 2] -= RAIN_HALF_SPAN * 2;
      }
      posAttr.needsUpdate = true;

      // 2. Animated puddle ripple rings & subtle creek surface shimmer
      const rippleActive = currentPreset !== 'harsh_sun';
      for (const rip of puddleRipples) {
        rip.mesh.visible = rippleActive;
        if (!rippleActive) continue;
        rip.phase = (rip.phase + clampedDt * rip.speed) % 1;
        const sc = 0.25 + rip.phase * rip.maxScale;
        rip.mesh.scale.setScalar(sc);
        rip.mat.opacity = (1 - rip.phase) * (currentPreset === 'night_raid' ? 0.34 : 0.26);
      }
      const creekY = 0.016 + Math.sin(elapsed * 2.1) * 0.003;
      for (const cw of creekWaterMeshes) {
        cw.position.y = creekY;
      }

      // 2b. Low-hanging drifting forest ground-fog ribbons
      const fogDriftScale = currentPreset === 'harsh_sun' ? 0.55 : 1.0;
      for (const rib of fogRibbons) {
        const slide = Math.sin(elapsed * rib.driftSpeed * fogDriftScale + rib.phase) * rib.driftSpan;
        rib.mesh.position.x = rib.baseX + rib.driftDirX * slide;
        rib.mesh.position.z = rib.baseZ + rib.driftDirZ * slide;
        rib.mesh.position.y = rib.baseY + Math.sin(elapsed * 0.42 + rib.phase) * 0.14;
      }

      // 3. Organic conifer canopy wind sway (GPU hierarchical wind + gentle crown sway)
      updateFoliageShaderTime(elapsed);
      const windBoost = currentPreset === 'harsh_sun' ? 0.65 : 1.15;
      for (const t of swayingTrees) {
        const sway = Math.sin(elapsed * t.speed + t.phase) * t.amp * windBoost;
        t.canopy.rotation.z = sway;
        t.canopy.rotation.x = Math.cos(elapsed * t.speed * 0.8 + t.phase) * t.amp * 0.6 * windBoost;
      }

      // 4. Flickering cabin lanterns, pulsing bunker beacons, trench flares & crackling brazier fires
      const presetScale =
        currentPreset === 'night_raid' ? 1.2 : currentPreset === 'overcast_cqb' ? 0.85 : 0.4;
      for (const f of fixtures) {
        if (f.kind === 'lantern') {
          const fl = 0.88 + Math.sin(elapsed * 7.3 + f.phase) * 0.07 + Math.sin(elapsed * 19.1 + f.phase) * 0.05;
          f.light.intensity = f.baseIntensity * presetScale * fl;
          if (f.bulbMat) f.bulbMat.emissiveIntensity = (currentPreset === 'night_raid' ? 3.1 : 1.9) * fl;
        } else if (f.kind === 'beacon') {
          const pulse = 0.25 + 0.75 * Math.pow(0.5 + 0.5 * Math.sin(elapsed * 3.8 + f.phase), 2.0);
          f.light.intensity = f.baseIntensity * (currentPreset === 'night_raid' ? 1.45 : 0.9) * pulse;
          if (f.bulbMat) f.bulbMat.emissiveIntensity = 0.8 + 3.4 * pulse;
        } else if (f.kind === 'flare') {
          const sputter =
            0.74 +
            Math.sin(elapsed * 15.8 + f.phase) * 0.13 +
            Math.sin(elapsed * 31.3 + f.phase * 1.4) * 0.11 +
            (Math.sin(elapsed * 47.0 + f.phase * 2.1) > 0.82 ? 0.16 : 0);
          f.light.intensity = f.baseIntensity * presetScale * 1.15 * sputter;
          if (f.bulbMat) f.bulbMat.emissiveIntensity = 3.6 * sputter;
        } else if (f.kind === 'fire') {
          const breathe = 0.86 + Math.sin(elapsed * 5.4 + f.phase) * 0.1 + Math.sin(elapsed * 11.7 + f.phase * 1.3) * 0.07;
          const crackleWave = Math.sin(elapsed * 23.7 + f.phase) * Math.sin(elapsed * 37.3 + f.phase * 1.7);
          const cracklePop = crackleWave > 0.58 ? (crackleWave - 0.58) * 0.95 : 0;
          f.light.intensity = f.baseIntensity * presetScale * 1.12 * (breathe + cracklePop);
        }
      }

      // Subtle flickering red chemical trench-flare tip glow & warm brazier ember breathe
      const trenchFlarePulse =
        0.78 +
        Math.sin(elapsed * 14.2) * 0.14 +
        Math.sin(elapsed * 29.7 + 0.8) * 0.1 +
        (Math.sin(elapsed * 43.1) > 0.85 ? 0.18 : 0);
      flareTipMat.emissiveIntensity = (currentPreset === 'night_raid' ? 3.8 : 2.6) * trenchFlarePulse;

      const coalBreathe = 0.88 + Math.sin(elapsed * 6.2) * 0.1 + Math.sin(elapsed * 17.3) * 0.06;
      coalEmberMat.emissiveIntensity = (currentPreset === 'night_raid' ? 2.6 : 1.9) * coalBreathe;

      // Animated brazier & wrecked-jeep flame tongues
      for (let i = 0; i < fireFlames.length; i++) {
        const fl = fireFlames[i];
        const t = elapsed * fl.speed + fl.phase;
        const stretchY = 0.82 + Math.sin(t) * 0.16 + Math.sin(t * 2.3 + 0.7) * 0.09;
        const squashXZ = 0.9 + Math.cos(t * 1.4) * 0.12;
        fl.mesh.scale.set(
          fl.baseScaleXZ * squashXZ,
          fl.baseScaleY * stretchY,
          fl.baseScaleXZ * squashXZ
        );
        fl.mesh.rotation.y = fl.phase + elapsed * 1.6;
      }

      // 5. Atmospheric particles, mist, lamp moths, forest crows, critters & foliage
      life.update(dt, elapsed);

      // 6. Spring-hinge reactive steel target physics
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

      // 7. Impact spark & mud/wood debris particle simulation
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

      life.startleNear(hit.point, 20);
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
      resetFoliageShaders();

      colliders.length = 0;
      shootableMeshes.length = 0;
    },
  };

  // Freeze static world matrices (~3,900+ static meshes) while keeping animated subtrees dynamic
  const dynamicObjects = new Set<THREE.Object3D>([
    sunLight,
    sunLight.target,
    rainPoints,
    life.group,
  ]);
  for (const cw of creekWaterMeshes) dynamicObjects.add(cw);
  for (const rip of puddleRipples) dynamicObjects.add(rip.mesh);
  for (const rib of fogRibbons) dynamicObjects.add(rib.mesh);
  for (const t of swayingTrees) dynamicObjects.add(t.canopy);
  for (const fl of fireFlames) dynamicObjects.add(fl.mesh);
  for (const target of targetList) dynamicObjects.add(target.pivot);
  for (const decal of decalPool) dynamicObjects.add(decal);
  for (const p of impactParticles) dynamicObjects.add(p.mesh);

  // Preserve matrixWorldAutoUpdate along ancestor chains of dynamic objects so
  // scene.updateMatrixWorld() still reaches reactive steel targets, decals,
  // impact sparks, swaying canopies, fog ribbons, flames, and atmospheric life.
  const hasDynamicDescendant = new Set<THREE.Object3D>();
  for (const dyn of dynamicObjects) {
    let p = dyn.parent;
    while (p) {
      hasDynamicDescendant.add(p);
      p = p.parent;
    }
  }

  group.updateMatrixWorld(true);
  const freezeStatic = (obj: THREE.Object3D): void => {
    if (dynamicObjects.has(obj)) return;
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
    if (!hasDynamicDescendant.has(obj)) {
      obj.matrixWorldAutoUpdate = false;
    }
    for (let i = 0; i < obj.children.length; i++) {
      freezeStatic(obj.children[i]);
    }
  };
  freezeStatic(group);
  // Ensure every frozen static shootable mesh has a finalized world matrix
  group.updateMatrixWorld(true);

  setLightingPreset(initialPreset);
  return levelContext;
}
