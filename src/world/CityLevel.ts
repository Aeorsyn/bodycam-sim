import * as THREE from 'three';
import type {
  BodycamSettings,
  ColliderBox,
  EnemySpawnSpec,
  LevelContext,
  TargetHitResult,
} from '../types/bodycam';
import { createCityMaterialLibrary, type CityMaterialLibrary } from './CityTextures';
import { createAtmosphericLife } from './AtmosphericLife';
import {
  buildAnatomicalPedestrian,
  type AnatomicalPedestrianOptions,
  type AnatomicalPedestrianRig,
} from './AnatomicalHumanoid';
import {
  createDestructibleWallSystem,
  type DestructibleWallSpec,
} from './DestructibleWalls';
import { createWorldHorizon } from './WorldHorizon';

// ============================================================================
// Exported Open-World Landmarks Contract (consumed by RpModeManager)
// ============================================================================

export const PRISON_BOUNDS = {
  minX: -46.5,
  maxX: -17.5,
  minZ: -44.5,
  maxZ: -13.5,
} as const;

export const CITY_LANDMARKS = {
  bank: [26, 0, -24] as [number, number, number],
  store: [24, 0, 22] as [number, number, number],
  drugHouse: [-28, 0, 24] as [number, number, number],
  pdPrecinct: [0, 0, 34] as [number, number, number],
  prisonCell: [-36, 0, -34] as [number, number, number],
  prisonGate: [-18, 0, -24] as [number, number, number],
  prisonRelease: [-13.5, 0, -24] as [number, number, number],
  prisonContraband: [-32.5, 0, -21.5] as [number, number, number],
  enterpriseHub: [-26, 0, -2] as [number, number, number],
  launderingDrop: [42, 0, 0] as [number, number, number],
  gunsmith: [26, 0, 40] as [number, number, number],
  helipad: [42, 0, 26] as [number, number, number],
  playerSpawn: [0, 0, 12] as [number, number, number],
  pedestrianSpots: [
    [10.5, 0, 16] as [number, number, number],
    [10.5, 0, -16] as [number, number, number],
    [-10.5, 0, -16] as [number, number, number],
    [-10.5, 0, 18] as [number, number, number],
    [18, 0, 10.5] as [number, number, number],
    [-15, 0, 10.5] as [number, number, number],
    [22, 0, -10.5] as [number, number, number],
    [-14, 0, -10.5] as [number, number, number],
    [36, 0, 10.5] as [number, number, number],
    [10.5, 0, -34] as [number, number, number],
  ],
} as const;

let activePedestrianPositionsProvider: (() => [number, number, number][]) | null = null;

/**
 * Returns live ambient civilian pedestrian world coordinates when Dreadport City
 * is active, or falls back to deterministic sidewalk spots.
 */
export function getPedestrianPositions(): [number, number, number][] {
  if (activePedestrianPositionsProvider) {
    return activePedestrianPositionsProvider();
  }
  return CITY_LANDMARKS.pedestrianSpots.map(([x, y, z]) => [x, y, z]);
}

// ============================================================================
// Geometry & Procedural Signage / Decal Helpers
// ============================================================================

function createTiledBox(w: number, h: number, d: number, tileSize = 2.8): THREE.BoxGeometry {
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

function createBulletHoleTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;

  let s = 0x5d29c3;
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

function createSignTexture(
  title: string,
  subtitle: string,
  bgHex: string,
  borderHex: string,
  textHex: string,
  glowHex: string
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 1024, 256);

  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 996, 228);

  ctx.shadowColor = glowHex;
  ctx.shadowBlur = 24;
  ctx.fillStyle = textHex;
  ctx.font = title.length > 16 ? '800 66px sans-serif' : '800 80px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 512, 108);

  ctx.shadowBlur = 10;
  ctx.font = '600 26px monospace';
  ctx.fillStyle = borderHex;
  ctx.fillText(subtitle, 512, 184);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/** Soft radial translucent vapor puff texture for rising avenue manhole steam wisps */
function createSteamPuffTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, 2, half, half, half);
  g.addColorStop(0.0, 'rgba(235, 242, 248, 0.85)');
  g.addColorStop(0.4, 'rgba(220, 230, 240, 0.42)');
  g.addColorStop(0.75, 'rgba(205, 218, 230, 0.12)');
  g.addColorStop(1.0, 'rgba(200, 215, 228, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural framed canvas oil painting / wall art textures (6 distinct styles) */
function createCityPaintingTexture(variant: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const ctx = c.getContext('2d')!;
  const v = ((variant % 6) + 6) % 6;

  if (v === 0) {
    // Classic maritime harbor oil painting (Bank / Executive)
    const sky = ctx.createLinearGradient(0, 0, 0, 118);
    sky.addColorStop(0, '#1e2c3e');
    sky.addColorStop(0.65, '#68747e');
    sky.addColorStop(1, '#d4a86e');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 256, 118);
    const sea = ctx.createLinearGradient(0, 118, 0, 192);
    sea.addColorStop(0, '#2a3c4c');
    sea.addColorStop(1, '#121a22');
    ctx.fillStyle = sea;
    ctx.fillRect(0, 118, 256, 74);
    ctx.fillStyle = 'rgba(246, 212, 138, 0.72)';
    ctx.beginPath();
    ctx.arc(178, 72, 18, 0, Math.PI * 2);
    ctx.fill();
    // Harbor silhouette & sails
    ctx.fillStyle = '#181e24';
    ctx.fillRect(18, 92, 54, 28);
    ctx.beginPath();
    ctx.moveTo(106, 126);
    ctx.lineTo(138, 126);
    ctx.lineTo(130, 136);
    ctx.lineTo(112, 136);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#dfd4be';
    ctx.beginPath();
    ctx.moveTo(122, 74);
    ctx.lineTo(122, 122);
    ctx.lineTo(140, 122);
    ctx.closePath();
    ctx.fill();
  } else if (v === 1) {
    // Golden dusk mountain valley (Bank / Safehouse)
    const g = ctx.createLinearGradient(0, 0, 0, 192);
    g.addColorStop(0, '#2c2234');
    g.addColorStop(0.45, '#8a4c3e');
    g.addColorStop(0.72, '#dba058');
    g.addColorStop(1, '#1c1816');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#2d2428';
    ctx.beginPath();
    ctx.moveTo(0, 138);
    ctx.lineTo(62, 86);
    ctx.lineTo(128, 124);
    ctx.lineTo(196, 78);
    ctx.lineTo(256, 118);
    ctx.lineTo(256, 192);
    ctx.lineTo(0, 192);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#141214';
    ctx.beginPath();
    ctx.moveTo(0, 160);
    ctx.lineTo(84, 126);
    ctx.lineTo(176, 148);
    ctx.lineTo(256, 124);
    ctx.lineTo(256, 192);
    ctx.lineTo(0, 192);
    ctx.closePath();
    ctx.fill();
  } else if (v === 2) {
    // Art-deco navy & gold modernist composition (Enterprise Hub)
    ctx.fillStyle = '#142030';
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#c89e48';
    ctx.fillRect(28, 28, 86, 136);
    ctx.fillStyle = '#20384e';
    ctx.fillRect(76, 48, 132, 98);
    ctx.strokeStyle = '#ebd08a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(146, 96, 44, 0, Math.PI * 2);
    ctx.stroke();
  } else if (v === 3) {
    // Crimson & ochre abstract expressionist (Bank / Executive)
    ctx.fillStyle = '#221818';
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#8e2624';
    ctx.fillRect(22, 24, 120, 144);
    ctx.fillStyle = '#d49a42';
    ctx.fillRect(108, 44, 118, 96);
    ctx.fillStyle = '#f0e2c6';
    ctx.fillRect(142, 74, 54, 72);
  } else if (v === 4) {
    // Gritty urban street art / trap-house poster
    ctx.fillStyle = '#1b1a18';
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#c84824';
    ctx.fillRect(14, 14, 228, 62);
    ctx.fillStyle = '#e8c448';
    ctx.font = '800 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('DREADPORT', 128, 56);
    ctx.strokeStyle = '#d4cfc4';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(26, 108);
    ctx.lineTo(106, 152);
    ctx.lineTo(176, 104);
    ctx.lineTo(232, 162);
    ctx.stroke();
  } else {
    // Emerald & gold architectural study
    ctx.fillStyle = '#12221e';
    ctx.fillRect(0, 0, 256, 192);
    ctx.fillStyle = '#264b42';
    for (let i = 0; i < 5; i++) {
      ctx.fillRect(26 + i * 44, 26 + (i % 2) * 16, 26, 134 - (i % 3) * 18);
    }
    ctx.strokeStyle = '#d4b468';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, 216, 152);
  }

  // Subtle cream inner mat border
  ctx.strokeStyle = '#dcd2be';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 248, 184);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Green reflective municipal street-name sign texture */
function createStreetSignTexture(label: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#125434';
  ctx.fillRect(0, 0, 512, 128);
  ctx.strokeStyle = '#e8ecea';
  ctx.lineWidth = 8;
  ctx.strokeRect(8, 8, 496, 112);
  ctx.fillStyle = '#f4f8f6';
  ctx.font = '800 58px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Illuminated bus shelter transit advertisement panel */
function createBusAdTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, '#0f2036');
  g.addColorStop(0.55, '#1c4268');
  g.addColorStop(1, '#0b1522');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 512);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 236, 492);
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DREADPORT', 128, 96);
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 28px monospace';
  ctx.fillText('METRO TRANSIT', 128, 140);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(36, 186, 184, 8);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 22px sans-serif';
  ctx.fillText('BROAD ST ↔ HARBOR', 128, 256);
  ctx.fillText('EXPRESS LINE 04', 128, 296);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 18px monospace';
  ctx.fillText('24/7 NIGHT SERVICE', 128, 412);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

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

interface LightFixture {
  light: THREE.PointLight;
  bulbMat: THREE.MeshStandardMaterial;
  baseIntensity: number;
  zone: 'street' | 'interior' | 'prison' | 'alley';
  flicker?: boolean;
  phaseOffset: number;
}

interface AnimatedPedestrian {
  root: THREE.Group;
  rig: AnatomicalPedestrianRig;
  waypoints: Array<[number, number]>;
  currentIdx: number;
  speed: number;
  phase: number;
}

// ============================================================================
// Main Level Builder — DREADPORT CITY (110m x 110m Open-World Urban District)
// ============================================================================

export function buildCityLevel(
  scene: THREE.Scene,
  _renderer: THREE.WebGLRenderer,
  initialPreset: BodycamSettings['lightingPreset']
): LevelContext {
  const group = new THREE.Group();
  group.name = 'dreadport-city-level';
  scene.add(group);

  const mats: CityMaterialLibrary = createCityMaterialLibrary();
  const colliders: ColliderBox[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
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

  // Fog & Base Lights
  const fog = new THREE.FogExp2(0x28323d, 0.011);
  scene.fog = fog;

  const hemiLight = new THREE.HemisphereLight(0x9ab0c7, 0x26282b, 0.72);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xdce7f2, 2.4);
  sunLight.position.set(34, 52, 28);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 6;
  sunLight.shadow.camera.far = 145;
  const sCam = 62;
  sunLight.shadow.camera.left = -sCam;
  sunLight.shadow.camera.right = sCam;
  sunLight.shadow.camera.top = sCam;
  sunLight.shadow.camera.bottom = -sCam;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.03;
  group.add(sunLight);

  // Shared accent materials
  const yellowLineMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xdca828, roughness: 0.72, metalness: 0.04 })
  );
  const whiteLineMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.75, metalness: 0.04 })
  );
  const redHydrantMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb8241e, roughness: 0.36, metalness: 0.42 })
  );
  const dumpsterMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x234432, roughness: 0.65, metalness: 0.35 })
  );
  const newsBlueMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1e4c8a, roughness: 0.44, metalness: 0.32 })
  );
  const glassClearMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x89b0c8,
      roughness: 0.14,
      metalness: 0.35,
      transparent: true,
      opacity: 0.42,
    })
  );
  const glowConeMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xffdfa8,
      transparent: true,
      opacity: 0.075,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    })
  );
  const redBeaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff2828,
      emissive: 0xff1e1e,
      emissiveIntensity: 3.0,
      roughness: 0.2,
    })
  );
  const blueBeaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x2478ff,
      emissive: 0x1c6eff,
      emissiveIntensity: 3.0,
      roughness: 0.2,
    })
  );
  const amberSignalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffa624,
      emissive: 0xff9818,
      emissiveIntensity: 2.2,
      roughness: 0.25,
    })
  );
  const greenSignalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x28e868,
      emissive: 0x1fd85c,
      emissiveIntensity: 2.2,
      roughness: 0.25,
    })
  );
  const cashGreenMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2d683b, roughness: 0.85, metalness: 0.02 })
  );
  const stashWrapMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd8d2c4, roughness: 0.78, metalness: 0.02 })
  );

  // Geometry Builder Helpers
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
    }
  ): THREE.Mesh => {
    const tileSize = options?.tileSize ?? 2.8;
    const mesh = new THREE.Mesh(createTiledBox(w, h, d, tileSize), material);
    mesh.position.set(x, y, z);
    if (options?.rotY) mesh.rotation.y = options.rotY;
    mesh.castShadow = options?.castShadow ?? true;
    mesh.receiveShadow = options?.receiveShadow ?? true;
    mesh.userData.material =
      material === mats.woodBoard
        ? 'wood'
        : material === mats.darkMetal ||
            material === mats.prisonBars ||
            material === mats.brassTrim ||
            material === mats.policeCarPaint ||
            material === mats.carPaintDark ||
            material === mats.carPaintSilver ||
            material === mats.vanPaint ||
            material === mats.yellowCabPaint ||
            material === mats.castIronFacade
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
    tileSize = 2.8,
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
    tileSize = 2.8,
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

  /** Wall along X with a doorway cutout (doorway always >= 2.2m wide) */
  const addWallXWithDoor = (
    x1: number,
    x2: number,
    z: number,
    doorCenter: number,
    doorWidth: number,
    doorHeight: number,
    wallHeight: number,
    thickness: number,
    material: THREE.Material,
    tag = 'wall'
  ): void => {
    const dMin = doorCenter - doorWidth * 0.5;
    const dMax = doorCenter + doorWidth * 0.5;
    if (dMin > x1 + 0.05) {
      addWallX(x1, dMin, z, thickness, 0, wallHeight, material, 2.8, tag);
    }
    if (x2 > dMax + 0.05) {
      addWallX(dMax, x2, z, thickness, 0, wallHeight, material, 2.8, tag);
    }
    if (wallHeight > doorHeight + 0.05) {
      addWallX(dMin, dMax, z, thickness, doorHeight, wallHeight, material, 2.8, tag, false);
    }
  };

  /** Wall along Z with a doorway cutout (doorway always >= 2.2m wide) */
  const addWallZWithDoor = (
    z1: number,
    z2: number,
    x: number,
    doorCenter: number,
    doorWidth: number,
    doorHeight: number,
    wallHeight: number,
    thickness: number,
    material: THREE.Material,
    tag = 'wall'
  ): void => {
    const dMin = doorCenter - doorWidth * 0.5;
    const dMax = doorCenter + doorWidth * 0.5;
    if (dMin > z1 + 0.05) {
      addWallZ(z1, dMin, x, thickness, 0, wallHeight, material, 2.8, tag);
    }
    if (z2 > dMax + 0.05) {
      addWallZ(dMax, z2, x, thickness, 0, wallHeight, material, 2.8, tag);
    }
    if (wallHeight > doorHeight + 0.05) {
      addWallZ(dMin, dMax, x, thickness, doorHeight, wallHeight, material, 2.8, tag, false);
    }
  };

  const signMaterials: THREE.MeshStandardMaterial[] = [];
  let martSignMat: THREE.MeshStandardMaterial | null = null;
  let gunsmithSignMat: THREE.MeshStandardMaterial | null = null;
  const addSignboard = (
    title: string,
    subtitle: string,
    bgHex: string,
    borderHex: string,
    textHex: string,
    glowHex: string,
    emissiveHex: number,
    w: number,
    h: number,
    x: number,
    y: number,
    z: number,
    rotY = 0
  ): THREE.MeshStandardMaterial => {
    const tex = trackTex(createSignTexture(title, subtitle, bgHex, borderHex, textHex, glowHex));
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(emissiveHex),
        emissiveIntensity: 1.7,
        roughness: 0.28,
        metalness: 0.15,
      })
    );
    signMaterials.push(mat);

    const backing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.18, h + 0.18, 0.18), mats.darkMetal);
    backing.position.set(x, y, z);
    backing.rotation.y = rotY;
    group.add(backing);

    const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    face.position.set(x, y, z);
    face.rotation.y = rotY;
    face.translateZ(0.1);
    group.add(face);
    return mat;
  };

  const fixtures: LightFixture[] = [];
  const streetlampBulbs: THREE.MeshStandardMaterial[] = [];
  const streetlampCones: THREE.Mesh[] = [];

  const addCeilingLight = (
    x: number,
    y: number,
    z: number,
    color: number,
    intensity: number,
    distance: number,
    zone: LightFixture['zone'],
    flicker = false
  ): void => {
    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 2.0,
        roughness: 0.25,
      })
    );
    const fixtureMesh = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.32), bulbMat);
    fixtureMesh.position.set(x, y, z);
    group.add(fixtureMesh);

    const light = new THREE.PointLight(color, intensity, distance, 1.5);
    light.position.set(x, y - 0.25, z);
    group.add(light);

    fixtures.push({
      light,
      bulbMat,
      baseIntensity: intensity,
      zone,
      flicker,
      phaseOffset: (x * 1.7 + z * 2.3) * 0.35,
    });
  };

  // ==========================================================================
  // 0B. SHARED LIGHTWEIGHT INTERIOR & STREETSCAPE PROP BUILDERS
  // ==========================================================================
  const paintingMats = [0, 1, 2, 3, 4, 5].map((v) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        map: trackTex(createCityPaintingTexture(v)),
        roughness: 0.48,
        metalness: 0.06,
      })
    )
  );
  const vaseCobaltMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x1d4078, roughness: 0.14, metalness: 0.12 })
  );
  const vaseCeladonMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x7ea392, roughness: 0.18, metalness: 0.08 })
  );
  const vaseTerracottaMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xa45434, roughness: 0.34, metalness: 0.08 })
  );
  const leafGreenMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x264e2c, roughness: 0.72, metalness: 0.04, side: THREE.DoubleSide })
  );
  const leatherDarkMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2a1d17, roughness: 0.44, metalness: 0.08 })
  );
  const lampShadeWarmMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4e3be,
      emissive: 0xffcf82,
      emissiveIntensity: 1.4,
      roughness: 0.55,
    })
  );
  const screenCyanMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e4c64,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    })
  );
  const screenGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x164432,
      emissive: 0x34d399,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    })
  );
  const prisonBlanketMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb85224, roughness: 0.9, metalness: 0.02 })
  );
  const mattressMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xc8c2b4, roughness: 0.92, metalness: 0.02 })
  );
  const steelChromeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xa8b2bc, roughness: 0.24, metalness: 0.88 })
  );

  // Sculpted LatheGeometry silhouettes for decorative ceramic/porcelain vases
  const vaseAmphoraGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.09, 0.0),
      new THREE.Vector2(0.075, 0.06),
      new THREE.Vector2(0.16, 0.22),
      new THREE.Vector2(0.145, 0.34),
      new THREE.Vector2(0.065, 0.44),
      new THREE.Vector2(0.095, 0.52),
      new THREE.Vector2(0.075, 0.53),
    ],
    14
  );
  const vaseUrnGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.11, 0.0),
      new THREE.Vector2(0.07, 0.08),
      new THREE.Vector2(0.19, 0.28),
      new THREE.Vector2(0.18, 0.44),
      new THREE.Vector2(0.11, 0.56),
      new THREE.Vector2(0.14, 0.62),
      new THREE.Vector2(0.115, 0.63),
    ],
    14
  );
  const vaseBottleGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.12, 0.0),
      new THREE.Vector2(0.15, 0.14),
      new THREE.Vector2(0.13, 0.26),
      new THREE.Vector2(0.048, 0.36),
      new THREE.Vector2(0.048, 0.49),
      new THREE.Vector2(0.062, 0.51),
    ],
    14
  );
  const vaseGeos = [vaseAmphoraGeo, vaseUrnGeo, vaseBottleGeo];
  const vaseMats = [mats.ceramicPorcelain, vaseCobaltMat, vaseCeladonMat, vaseTerracottaMat];

  const addCeramicVase = (
    x: number,
    y: number,
    z: number,
    style = 0,
    scale = 1.0
  ): void => {
    const mesh = new THREE.Mesh(
      vaseGeos[style % vaseGeos.length],
      vaseMats[style % vaseMats.length]
    );
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(scale);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  const addFramedPainting = (
    x: number,
    y: number,
    z: number,
    rotY: number,
    w: number,
    h: number,
    variant: number,
    goldFrame = true
  ): void => {
    const fGroup = new THREE.Group();
    fGroup.position.set(x, y, z);
    fGroup.rotation.y = rotY;
    const frameMesh = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.12, h + 0.12, 0.05),
      goldFrame ? mats.brassTrim : mats.mahoganyWood
    );
    fGroup.add(frameMesh);
    const artMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      paintingMats[variant % paintingMats.length]
    );
    artMesh.position.z = 0.028;
    fGroup.add(artMesh);
    group.add(fGroup);
  };

  const plantPotGeo = new THREE.CylinderGeometry(0.24, 0.17, 0.42, 10);
  const plantFrondGeo = new THREE.ConeGeometry(0.14, 0.62, 5);
  const addPottedPlant = (x: number, y: number, z: number, scale = 1.0): void => {
    const pGroup = new THREE.Group();
    pGroup.position.set(x, y, z);
    pGroup.scale.setScalar(scale);
    const pot = new THREE.Mesh(plantPotGeo, vaseTerracottaMat);
    pot.position.y = 0.21;
    pot.castShadow = true;
    pGroup.add(pot);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const frond = new THREE.Mesh(plantFrondGeo, leafGreenMat);
      frond.position.set(Math.cos(a) * 0.11, 0.62 + (i % 2) * 0.12, Math.sin(a) * 0.11);
      frond.rotation.z = -Math.cos(a) * 0.42;
      frond.rotation.x = Math.sin(a) * 0.42;
      pGroup.add(frond);
    }
    group.add(pGroup);
  };

  const monBezelGeo = new THREE.BoxGeometry(0.54, 0.34, 0.04);
  const monScreenGeo = new THREE.PlaneGeometry(0.48, 0.28);
  const monStandGeo = new THREE.BoxGeometry(0.12, 0.14, 0.12);
  const addMonitorProp = (
    x: number,
    y: number,
    z: number,
    rotY: number,
    green = false
  ): void => {
    const mGroup = new THREE.Group();
    mGroup.position.set(x, y, z);
    mGroup.rotation.y = rotY;
    const stand = new THREE.Mesh(monStandGeo, mats.darkMetal);
    stand.position.y = 0.07;
    mGroup.add(stand);
    const bezel = new THREE.Mesh(monBezelGeo, mats.darkMetal);
    bezel.position.y = 0.28;
    mGroup.add(bezel);
    const scr = new THREE.Mesh(monScreenGeo, green ? screenGreenMat : screenCyanMat);
    scr.position.set(0, 0.28, 0.024);
    mGroup.add(scr);
    group.add(mGroup);
  };

  const chairSeatGeo = new THREE.BoxGeometry(0.52, 0.08, 0.5);
  const chairBackGeo = new THREE.BoxGeometry(0.52, 0.54, 0.08);
  const chairStemGeo = new THREE.CylinderGeometry(0.04, 0.22, 0.44, 8);
  const addOfficeChair = (
    x: number,
    z: number,
    rotY: number,
    mat: THREE.Material = leatherDarkMat
  ): void => {
    const cGroup = new THREE.Group();
    cGroup.position.set(x, 0, z);
    cGroup.rotation.y = rotY;
    const stem = new THREE.Mesh(chairStemGeo, mats.darkMetal);
    stem.position.y = 0.22;
    cGroup.add(stem);
    const seat = new THREE.Mesh(chairSeatGeo, mat);
    seat.position.y = 0.46;
    cGroup.add(seat);
    const back = new THREE.Mesh(chairBackGeo, mat);
    back.position.set(0, 0.74, -0.22);
    cGroup.add(back);
    group.add(cGroup);
  };

  const lampPoleGeo = new THREE.CylinderGeometry(0.025, 0.03, 1.52, 8);
  const lampBaseGeo = new THREE.CylinderGeometry(0.18, 0.2, 0.05, 10);
  const lampShadeGeo = new THREE.CylinderGeometry(0.16, 0.26, 0.34, 12, 1, true);
  const addFloorLamp = (x: number, z: number): void => {
    const lGroup = new THREE.Group();
    lGroup.position.set(x, 0, z);
    const base = new THREE.Mesh(lampBaseGeo, mats.brassTrim);
    base.position.y = 0.025;
    lGroup.add(base);
    const pole = new THREE.Mesh(lampPoleGeo, mats.brassTrim);
    pole.position.y = 0.78;
    lGroup.add(pole);
    const shade = new THREE.Mesh(lampShadeGeo, lampShadeWarmMat);
    shade.position.y = 1.62;
    lGroup.add(shade);
    group.add(lGroup);
  };

  const addRooftopHvac = (x: number, y: number, z: number, rotY = 0): void => {
    addBox(2.2, 1.05, 1.6, x, y + 0.525, z, mats.darkMetal, {
      rotY,
      collide: false,
      shootable: false,
      castShadow: false,
    });
    addBox(1.8, 0.14, 1.2, x, y + 1.12, z, mats.prisonBars, {
      rotY,
      collide: false,
      shootable: false,
      castShadow: false,
    });
  };

  const waterTankGeo = new THREE.CylinderGeometry(1.45, 1.5, 2.8, 12);
  const waterRoofGeo = new THREE.ConeGeometry(1.62, 1.15, 12);
  const addWaterTower = (x: number, y: number, z: number): void => {
    const wt = new THREE.Group();
    wt.position.set(x, y, z);
    for (const [lx, lz] of [
      [-0.85, -0.85],
      [0.85, -0.85],
      [-0.85, 0.85],
      [0.85, 0.85],
    ]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.2, 0.16), mats.darkMetal);
      leg.position.set(lx, 1.1, lz);
      wt.add(leg);
    }
    const tank = new THREE.Mesh(waterTankGeo, mats.woodBoard);
    tank.position.y = 3.55;
    wt.add(tank);
    const roof = new THREE.Mesh(waterRoofGeo, mats.darkMetal);
    roof.position.y = 5.52;
    wt.add(roof);
    group.add(wt);
  };

  const addWallAcUnit = (x: number, y: number, z: number, rotY = 0): void => {
    addBox(0.78, 0.52, 0.44, x, y, z, mats.vanPaint, {
      rotY,
      collide: false,
      shootable: false,
      castShadow: false,
    });
    addBox(0.58, 0.36, 0.06, x + Math.sin(rotY) * 0.21, y, z + Math.cos(rotY) * 0.21, mats.darkMetal, {
      rotY,
      collide: false,
      shootable: false,
      castShadow: false,
    });
  };

  const addFireEscape = (x: number, yBase: number, z: number, rotY: number, levels = 2): void => {
    const fe = new THREE.Group();
    fe.position.set(x, yBase, z);
    fe.rotation.y = rotY;
    for (let lv = 0; lv < levels; lv++) {
      const ly = lv * 2.4;
      const plat = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.95), mats.darkMetal);
      plat.position.set(0, ly, 0.48);
      fe.add(plat);
      const rail = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 0.06), mats.darkMetal);
      rail.position.set(0, ly + 0.9, 0.92);
      fe.add(rail);
      for (const px of [-1.24, 0, 1.24]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.92, 0.05), mats.darkMetal);
        post.position.set(px, ly + 0.46, 0.92);
        fe.add(post);
      }
      if (lv < levels - 1) {
        const stair = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.7, 0.08), mats.darkMetal);
        stair.position.set(0.5, ly + 1.2, 0.52);
        stair.rotation.z = 0.42;
        fe.add(stair);
      }
    }
    group.add(fe);
  };

  // Classic 1900s NYC industrial rooftop steam / boiler exhaust stack
  const steamStackPipeGeo = new THREE.CylinderGeometry(0.24, 0.3, 3.6, 10);
  const steamStackCapGeo = new THREE.ConeGeometry(0.42, 0.32, 10);
  const addSteamStack = (x: number, y: number, z: number): void => {
    const ss = new THREE.Group();
    ss.position.set(x, y, z);
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.65, 1.1), mats.bodegaBrick);
    base.position.y = 0.325;
    ss.add(base);
    const pipe = new THREE.Mesh(steamStackPipeGeo, mats.darkMetal);
    pipe.position.y = 2.4;
    ss.add(pipe);
    const cap = new THREE.Mesh(steamStackCapGeo, mats.darkMetal);
    cap.position.y = 4.42;
    ss.add(cap);
    group.add(ss);
  };

  // 1900s NYC Row-Building Builder (brownstone / SoHo cast-iron / brick / limestone)
  const addNycRowBuilding = (opts: {
    x1: number;
    x2: number;
    z1: number;
    z2: number;
    height: number;
    facadeMat: THREE.Material;
    faceDir: 'north' | 'south' | 'east' | 'west';
    fireEscape?: boolean;
    waterTower?: boolean;
    steamStack?: boolean;
    stoops?: boolean;
    tag?: string;
  }): void => {
    const w = opts.x2 - opts.x1;
    const d = opts.z2 - opts.z1;
    const cx = (opts.x1 + opts.x2) * 0.5;
    const cz = (opts.z1 + opts.z2) * 0.5;
    const H = opts.height;

    // Main architectural body
    addBox(w, H, d, cx, H * 0.5, cz, opts.facadeMat, {
      tileSize: 3.4,
      tag: opts.tag ?? 'nyc-row-building',
      castShadow: true,
      receiveShadow: true,
    });

    // Ornate projecting 1900s terracotta roof cornice & mid-floor belt molding
    addBox(w + 0.62, 0.44, d + 0.62, cx, H + 0.22, cz, mats.terracottaTrim, {
      tileSize: 2.2,
      collide: false,
      shootable: false,
      castShadow: false,
    });
    addBox(w + 0.34, 0.24, d + 0.34, cx, H * 0.48, cz, mats.terracottaTrim, {
      tileSize: 2.4,
      collide: false,
      shootable: false,
      castShadow: false,
    });
    // Rusticated stone plinth base
    addBox(w + 0.16, 1.35, d + 0.16, cx, 0.675, cz, mats.nycBrownstone, {
      tileSize: 2.8,
      collide: false,
      shootable: false,
      castShadow: false,
    });

    // Front facade window bays with carved terracotta arched lintels & stone sills
    const isZFace = opts.faceDir === 'north' || opts.faceDir === 'south';
    const span = isZFace ? w : d;
    const bays = Math.max(2, Math.floor(span / 3.4));
    const stories = Math.max(2, Math.floor((H - 2.0) / 3.1));
    const faceSign = opts.faceDir === 'south' || opts.faceDir === 'east' ? 1 : -1;
    const faceCoord = isZFace
      ? faceSign > 0
        ? opts.z2 + 0.08
        : opts.z1 - 0.08
      : faceSign > 0
        ? opts.x2 + 0.08
        : opts.x1 - 0.08;

    for (let st = 0; st < stories; st++) {
      const wy = 2.6 + st * 3.05;
      if (wy + 1.2 > H) break;
      for (let b = 0; b < bays; b++) {
        const frac = (b + 0.5) / bays - 0.5;
        const offset = frac * (span - 1.6);
        const wx = isZFace ? cx + offset : faceCoord;
        const wz = isZFace ? faceCoord : cz + offset;
        const gw = isZFace ? 1.45 : 0.14;
        const gd = isZFace ? 0.14 : 1.45;
        addBox(gw, 1.85, gd, wx, wy, wz, mats.storefrontGlass, {
          collide: false,
          shootable: false,
          castShadow: false,
        });
        // Projecting terracotta arched window lintel & sill
        const lw = isZFace ? 1.72 : 0.24;
        const ld = isZFace ? 0.24 : 1.72;
        addBox(lw, 0.26, ld, wx, wy + 1.04, wz, mats.terracottaTrim, {
          collide: false,
          shootable: false,
          castShadow: false,
        });
        addBox(lw, 0.14, ld, wx, wy - 0.98, wz, mats.terracottaTrim, {
          collide: false,
          shootable: false,
          castShadow: false,
        });
      }
    }

    // Classic exterior zig-zag steel fire escape on street-facing facade
    if (opts.fireEscape) {
      const feRot =
        opts.faceDir === 'south'
          ? 0
          : opts.faceDir === 'north'
            ? Math.PI
            : opts.faceDir === 'east'
              ? Math.PI * 0.5
              : -Math.PI * 0.5;
      const feX = isZFace ? cx + span * 0.18 : faceCoord;
      const feZ = isZFace ? faceCoord : cz + span * 0.18;
      addFireEscape(feX, 3.2, feZ, feRot, Math.min(3, Math.max(2, stories)));
    }

    // Decorative front stoop & wrought-iron railings
    if (opts.stoops) {
      const stoopCoord = isZFace
        ? faceSign > 0
          ? opts.z2 + 0.55
          : opts.z1 - 0.55
        : faceSign > 0
          ? opts.x2 + 0.55
          : opts.x1 - 0.55;
      const sx = isZFace ? cx - span * 0.18 : stoopCoord;
      const sz = isZFace ? stoopCoord : cz - span * 0.18;
      addBox(isZFace ? 2.4 : 1.1, 0.42, isZFace ? 1.1 : 2.4, sx, 0.21, sz, mats.nycBrownstone, {
        collide: false,
        shootable: false,
      });
      // Wrought-iron balustrade posts & rails
      for (const side of [-1.1, 1.1]) {
        const rx = isZFace ? sx + side : sx;
        const rz = isZFace ? sz : sz + side;
        addBox(isZFace ? 0.08 : 1.15, 0.92, isZFace ? 1.15 : 0.08, rx, 0.68, rz, mats.darkMetal, {
          collide: false,
          shootable: false,
        });
      }
    }

    // Rooftop timber water tower, steam stack & HVAC
    if (opts.waterTower) {
      addWaterTower(cx - w * 0.2, H, cz - d * 0.15);
    }
    if (opts.steamStack) {
      addSteamStack(cx + w * 0.24, H, cz + d * 0.18);
    }
  };

  // ==========================================================================
  // 1. OPEN-WORLD GROUND, ASPHALT ROADS, MARKINGS, CROSSWALKS & SIDEWALKS
  // ==========================================================================
  const groundMesh = addBox(112, 0.2, 112, 0, -0.1, 0, mats.cityAsphalt, {
    tileSize: 6.0,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'ground',
  });
  groundMesh.userData.material = 'concrete';

  // Visual sidewalks (0.04m curb slab, collide: false for smooth Y=0 navigation)
  const addSidewalkPad = (x1: number, x2: number, z1: number, z2: number): void => {
    addBox(x2 - x1, 0.05, z2 - z1, (x1 + x2) * 0.5, 0.025, (z1 + z2) * 0.5, mats.citySidewalk, {
      tileSize: 3.2,
      collide: false,
      castShadow: false,
      receiveShadow: true,
      tag: 'sidewalk',
    });
  };

  // NE Block sidewalk (Bank)
  addSidewalkPad(9.2, 54, -54, -9.2);
  // SE Block sidewalk (24/7 Store)
  addSidewalkPad(9.2, 54, 9.2, 54);
  // NW Block sidewalk (Prison Compound)
  addSidewalkPad(-54, -9.2, -54, -9.2);
  // SW Block sidewalk (Enterprise Hub & Drug House)
  addSidewalkPad(-54, -9.2, 9.2, 54);
  // West Plaza sidewalk in front of Enterprise Hub
  addSidewalkPad(-54, -14.5, -9.2, 9.2);
  // South Plaza sidewalk in front of Metro PD Precinct
  addSidewalkPad(-14, 14, 26.2, 54);

  // Double Yellow Road Centerlines
  const addRoadStripe = (w: number, d: number, x: number, z: number, mat: THREE.Material): void => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI * 0.5;
    m.position.set(x, 0.014, z);
    m.receiveShadow = true;
    group.add(m);
  };

  // Broad St (N-S) double yellow lines
  addRoadStripe(0.14, 41, -0.18, -32.5, yellowLineMat);
  addRoadStripe(0.14, 41, 0.18, -32.5, yellowLineMat);
  addRoadStripe(0.14, 13.5, -0.18, 18.8, yellowLineMat);
  addRoadStripe(0.14, 13.5, 0.18, 18.8, yellowLineMat);

  // Harbor Blvd (E-W) double yellow lines (East arm)
  addRoadStripe(41, 0.14, 32.5, -0.18, yellowLineMat);
  addRoadStripe(41, 0.14, 32.5, 0.18, yellowLineMat);

  // Crosswalk Zebra Stripes around Central Intersection (X: -9..+9, Z: -9..+9)
  for (let i = -3; i <= 3; i++) {
    addRoadStripe(0.75, 2.8, i * 2.1, -10.4, whiteLineMat);
    addRoadStripe(0.75, 2.8, i * 2.1, 10.4, whiteLineMat);
    addRoadStripe(2.8, 0.75, 10.4, i * 2.1, whiteLineMat);
  }

  // Manhole covers along avenues
  const manholeGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.025, 16);
  const manholePositions: Array<[number, number]> = [
    [3.8, -16],
    [-3.8, 14],
    [16, 3.8],
    [34, -3.6],
    [-3.5, -36],
  ];
  for (const [mx, mz] of manholePositions) {
    const mh = new THREE.Mesh(manholeGeo, mats.darkMetal);
    mh.position.set(mx, 0.015, mz);
    mh.receiveShadow = true;
    group.add(mh);
  }

  // Reflective wet asphalt rain puddles catching streetlamps & neon signage
  const puddleGeo = new THREE.PlaneGeometry(1, 1);
  const puddleSpecs: Array<[number, number, number, number, number]> = [
    [2.4, -4.2, 5.2, 3.6, 0.3],
    [-4.8, 3.5, 4.6, 3.2, -0.4],
    [14.2, -5.4, 5.4, 3.4, 0.2],
    [28.5, 4.2, 6.2, 3.8, -0.15],
    [-4.2, -24.5, 4.8, 5.8, 0.1],
    [4.4, -35.0, 4.4, 3.8, -0.25],
    [-3.2, 16.5, 4.2, 3.5, 0.35],
    [13.8, 18.5, 3.6, 4.2, -0.2],
    [-19.5, 13.5, 4.4, 2.8, 0.18],
    [39.5, -2.5, 4.8, 3.4, 0.05],
  ];
  for (const [px, pz, pw, pd, rot] of puddleSpecs) {
    const pMesh = new THREE.Mesh(puddleGeo, mats.wetPuddle);
    pMesh.rotation.x = -Math.PI * 0.5;
    pMesh.rotation.z = rot;
    pMesh.scale.set(pw, pd, 1);
    pMesh.position.set(px, 0.012, pz);
    pMesh.receiveShadow = true;
    group.add(pMesh);
  }

  // Faint rising manhole steam wisps along Broad St & Harbor Blvd (single draw call, zero-alloc update)
  const STEAM_PER_MANHOLE = 8;
  const steamTotal = manholePositions.length * STEAM_PER_MANHOLE;
  const steamPositions = new Float32Array(steamTotal * 3);
  const steamColors = new Float32Array(steamTotal * 3);
  const steamOriginX = new Float32Array(steamTotal);
  const steamOriginZ = new Float32Array(steamTotal);
  const steamAge = new Float32Array(steamTotal);
  const steamLife = new Float32Array(steamTotal);
  const steamPhase = new Float32Array(steamTotal);

  for (let m = 0; m < manholePositions.length; m++) {
    const [mx, mz] = manholePositions[m];
    for (let k = 0; k < STEAM_PER_MANHOLE; k++) {
      const idx = m * STEAM_PER_MANHOLE + k;
      const life = 2.8 + ((idx * 17) % 10) * 0.16;
      steamOriginX[idx] = mx;
      steamOriginZ[idx] = mz;
      steamLife[idx] = life;
      steamAge[idx] = (k / STEAM_PER_MANHOLE) * life;
      steamPhase[idx] = idx * 1.37;
      const i3 = idx * 3;
      steamPositions[i3] = mx;
      steamPositions[i3 + 1] = 0.08 + (steamAge[idx] / life) * 2.2;
      steamPositions[i3 + 2] = mz;
      steamColors[i3] = 0.78;
      steamColors[i3 + 1] = 0.84;
      steamColors[i3 + 2] = 0.9;
    }
  }
  const steamGeo = new THREE.BufferGeometry();
  const steamPosAttr = new THREE.BufferAttribute(steamPositions, 3);
  const steamColAttr = new THREE.BufferAttribute(steamColors, 3);
  steamGeo.setAttribute('position', steamPosAttr);
  steamGeo.setAttribute('color', steamColAttr);
  const steamTex = trackTex(createSteamPuffTexture());
  const steamMat = trackMat(
    new THREE.PointsMaterial({
      size: 0.72,
      map: steamTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.17,
      depthWrite: false,
      sizeAttenuation: true,
    })
  );
  const steamPoints = new THREE.Points(steamGeo, steamMat);
  steamPoints.frustumCulled = false;
  group.add(steamPoints);

  // ==========================================================================
  // 2. PERIMETER CITY-BLOCK HIGH-RISE FACADE WALLS (±55m ENCLOSURE)
  // ==========================================================================
  const PERIM = 55;
  // Solid perimeter boundary walls (full 110m x 110m containment)
  addWallX(-PERIM, PERIM, -PERIM, 1.0, 0, 14, mats.commercialFacade, 4.0, 'perimeter-n');
  addWallX(-PERIM, PERIM, PERIM, 1.0, 0, 14, mats.commercialFacade, 4.0, 'perimeter-s');
  addWallZ(-PERIM, PERIM, -PERIM, 1.0, 0, 14, mats.commercialFacade, 4.0, 'perimeter-w');
  addWallZ(-PERIM, PERIM, PERIM, 1.0, 0, 14, mats.commercialFacade, 4.0, 'perimeter-e');

  // Skyline high-rise towers rising behind the ±55m boundary for authentic downtown depth
  const skylineSpecs: Array<[number, number, number, number, number, boolean]> = [
    [-40, -58, 22, 26, 5, false],
    [-12, -58, 20, 22, 5, true],
    [18, -58, 24, 30, 5, false],
    [44, -58, 18, 24, 5, true],
    [58, -36, 5, 28, 22, false],
    [58, -8, 5, 22, 20, true],
    [58, 24, 5, 26, 26, false],
    [-58, -34, 5, 24, 24, true],
    [-58, 0, 5, 30, 24, false],
    [-58, 32, 5, 22, 22, true],
    [-34, 58, 24, 24, 5, true],
    [0, 58, 26, 28, 5, false],
    [34, 58, 24, 22, 5, true],
  ];
  for (const [bx, bz, bw, bh, bd, isBrick] of skylineSpecs) {
    addBox(bw, bh, bd, bx, bh * 0.5, bz, isBrick ? mats.bodegaBrick : mats.commercialFacade, {
      tileSize: 4.5,
      collide: false,
      shootable: false,
      castShadow: false,
    });
    // Illuminated curtain-wall window band
    const winW = bw > bd ? bw * 0.86 : bw + 0.3;
    const winD = bd > bw ? bd * 0.86 : bd + 0.3;
    addBox(winW, bh * 0.65, winD, bx, bh * 0.55, bz, mats.storefrontGlass, {
      tileSize: 4.2,
      collide: false,
      shootable: false,
      castShadow: false,
    });
  }

  // ==========================================================================
  // 3. LANDMARK 1: FIRST NATIONAL BANK (NE Block: X 16..36, Z -34..-14)
  //    Landmark center: (26, 0, -24) — 100% clear marble lobby & vault approach
  // ==========================================================================
  {
    const H = 7.4;
    const T = 0.42;
    // Marble floor slab (visual only, flush)
    addBox(19.6, 0.06, 19.6, 26, 0.03, -24, mats.bankMarble, {
      tileSize: 3.0,
      collide: false,
      castShadow: false,
    });
    // Roof slab
    addBox(20.6, 0.45, 20.6, 26, H + 0.22, -24, mats.bankLimestone, {
      tileSize: 3.5,
      collide: false,
    });
    // Perimeter bank walls: South entrance 4.0m wide at X=26, West flank door 3.0m wide at Z=-20
    addWallXWithDoor(16, 36, -14, 26, 4.0, 3.6, H, T, mats.bankLimestone, 'bank-wall');
    addWallX(16, 36, -34, T, 0, H, mats.bankLimestone, 3.0, 'bank-wall');
    addWallZWithDoor(-34, -14, 16, -20, 3.0, 3.2, H, T, mats.bankLimestone, 'bank-wall');
    addWallZ(-34, -14, 36, T, 0, H, mats.bankLimestone, 3.0, 'bank-wall');

    // 4 Grand Neoclassical Columns on South Portico (clear of 4m door at X 24..28)
    const colGeo = new THREE.CylinderGeometry(0.42, 0.48, H - 0.4, 16);
    for (const cx of [18.5, 22.4, 29.6, 33.5]) {
      const col = new THREE.Mesh(colGeo, mats.bankLimestone);
      col.position.set(cx, (H - 0.4) * 0.5, -12.8);
      col.castShadow = true;
      col.receiveShadow = true;
      group.add(col);
      shootableMeshes.push(col);
      col.updateMatrixWorld(true);
      colliders.push({ box: new THREE.Box3().setFromObject(col), tag: 'bank-column' });
    }
    // Portico pediment overhang & architectural terracotta roof cornice
    addBox(18.5, 0.65, 2.6, 26, H - 0.15, -13.1, mats.terracottaTrim, { collide: false });
    addBox(21.2, 0.34, 21.2, 26, H + 0.52, -24, mats.terracottaTrim, { collide: false, shootable: false });
    addBox(20.9, 0.12, 20.9, 26, H + 0.72, -24, mats.brassTrim, { collide: false, shootable: false });
    // Rooftop HVAC, classic timber water tower & steam stack
    addRooftopHvac(21.5, H + 0.45, -28.5, 0);
    addRooftopHvac(31.0, H + 0.45, -27.5, Math.PI * 0.5);
    addWaterTower(31.8, H + 0.45, -18.5);
    addSteamStack(19.2, H + 0.45, -20.5);

    // Recessed exterior side windows with terracotta arched lintels
    for (const wz of [-28.5, -24.5, -16.5]) {
      addBox(0.24, 2.5, 2.2, 15.86, 3.8, wz, mats.darkMetal, { collide: false });
      addBox(0.14, 2.2, 1.9, 15.8, 3.8, wz, mats.storefrontGlass, { collide: false });
      addBox(0.32, 0.28, 2.45, 15.82, 5.15, wz, mats.terracottaTrim, { collide: false });
    }

    // Glowing "FIRST NATIONAL BANK" facade sign
    addSignboard(
      'FIRST NATIONAL BANK',
      'DREADPORT RESERVE  •  VAULT & SECURITIES',
      '#14161a',
      '#d4af58',
      '#fff1c8',
      'rgba(255, 214, 118, 0.9)',
      0xffd478,
      9.4,
      1.7,
      26,
      5.5,
      -13.65,
      0
    );

    // Split Teller Counters at Z = -20.5 (leaving 5.2m center aisle X 23.4..28.6 wide open!)
    addBox(5.6, 1.15, 0.9, 20.4, 0.575, -20.5, mats.bankLimestone, { tag: 'bank-counter' });
    addBox(5.6, 0.1, 1.05, 20.4, 1.2, -20.5, mats.brassTrim, { collide: false });
    addBox(5.6, 1.15, 0.9, 31.6, 0.575, -20.5, mats.bankLimestone, { tag: 'bank-counter' });
    addBox(5.6, 0.1, 1.05, 31.6, 1.2, -20.5, mats.brassTrim, { collide: false });

    // Teller glass security partitions, monitors & brass banker lamps
    for (const tx of [18.8, 21.8, 30.2, 33.2]) {
      addBox(2.2, 0.85, 0.05, tx, 1.66, -20.22, glassClearMat, { collide: false, shootable: false });
      addBox(0.06, 0.9, 0.08, tx - 1.12, 1.66, -20.22, mats.brassTrim, { collide: false });
      addMonitorProp(tx, 1.25, -20.65, 0, false);
    }

    // Marble check-writing islands flanking the lobby entrance (clear of center aisle & patrol)
    for (const ix of [19.4, 32.6]) {
      addBox(2.2, 1.02, 0.78, ix, 0.51, -15.6, mats.mahoganyWood, { tag: 'bank-island' });
      addBox(2.34, 0.08, 0.9, ix, 1.05, -15.6, mats.bankMarble, { collide: false });
      addBox(0.45, 0.12, 0.25, ix, 1.15, -15.6, mats.brassTrim, { collide: false });
    }

    // Velvet stanchion posts & burgundy ropes guiding teller queues
    const stanchionPostGeo = new THREE.CylinderGeometry(0.032, 0.038, 0.92, 8);
    const stanchionBaseGeo = new THREE.CylinderGeometry(0.14, 0.15, 0.04, 10);
    const stanchionGroups: Array<[number, number]> = [
      [18.4, -18.7],
      [20.4, -18.7],
      [22.4, -18.7],
      [29.6, -18.7],
      [31.6, -18.7],
      [33.6, -18.7],
    ];
    for (const [sx, sz] of stanchionGroups) {
      const base = new THREE.Mesh(stanchionBaseGeo, mats.brassTrim);
      base.position.set(sx, 0.02, sz);
      group.add(base);
      const post = new THREE.Mesh(stanchionPostGeo, mats.brassTrim);
      post.position.set(sx, 0.48, sz);
      group.add(post);
    }
    addBox(3.9, 0.05, 0.05, 20.4, 0.78, -18.7, mats.velvetFabric, { collide: false, shootable: false });
    addBox(3.9, 0.05, 0.05, 31.6, 0.78, -18.7, mats.velvetFabric, { collide: false, shootable: false });

    // Framed oil paintings on Bank lobby walls (gold frames)
    addFramedPainting(35.72, 2.6, -17.5, -Math.PI * 0.5, 2.2, 1.45, 0, true);
    addFramedPainting(35.72, 2.6, -24.5, -Math.PI * 0.5, 2.2, 1.45, 1, true);
    addFramedPainting(16.28, 2.6, -25.5, Math.PI * 0.5, 2.0, 1.4, 3, true);
    addFramedPainting(18.6, 2.6, -33.72, 0, 1.9, 1.35, 2, true);
    addFramedPainting(33.4, 2.6, -33.72, 0, 1.9, 1.35, 0, true);

    // Decorative ceramic vases on marble pedestals & potted palms
    const bankPedestals: Array<[number, number, number]> = [
      [17.1, -15.2, 0],
      [34.9, -15.2, 1],
      [19.2, -26.4, 2],
      [32.8, -26.4, 0],
    ];
    for (const [px, pz, vStyle] of bankPedestals) {
      addBox(0.56, 0.96, 0.56, px, 0.48, pz, mats.bankMarble, { tag: 'bank-pedestal' });
      addBox(0.64, 0.06, 0.64, px, 0.99, pz, mats.brassTrim, { collide: false });
      addCeramicVase(px, 1.02, pz, vStyle, 1.15);
    }
    addPottedPlant(17.2, 0, -32.4, 1.35);
    addPottedPlant(34.8, 0, -32.4, 1.35);
    addPottedPlant(23.2, 0, -14.9, 1.05);
    addPottedPlant(28.8, 0, -14.9, 1.05);

    // Open Steel Vault Chamber (X: 21..31, Z: -33..-27) with 3.4m wide open vault entrance at Z=-27
    // West flank leaves a 2.8m cutout (Z -31.6..-28.8) filled by breachable concrete destructible wall!
    addWallXWithDoor(21, 31, -27, 26, 3.4, 3.2, 4.4, 0.48, mats.darkMetal, 'bank-vault');
    addWallZWithDoor(-33.6, -27, 21, -30.2, 2.8, 3.8, 4.4, 0.45, mats.darkMetal, 'bank-vault');
    addWallZ(-33.6, -27, 31, 0.45, 0, 4.4, mats.darkMetal, 2.5, 'bank-vault');
    // Swung-open circular/heavy vault door leaf on left jamb
    addBox(0.32, 2.7, 1.85, 23.8, 1.35, -26.1, mats.darkMetal, {
      rotY: -0.45,
      tag: 'vault-door',
    });

    // Gold Bullion Stacks & Cash Pallets inside Vault (north back wall Z=-31.5)
    addBox(2.2, 0.9, 1.2, 23.5, 0.45, -31.8, mats.woodBoard, { tag: 'vault-loot' });
    addBox(1.8, 0.35, 0.85, 23.5, 1.08, -31.8, mats.brassTrim, { collide: false });
    addBox(1.2, 0.28, 0.62, 23.5, 1.39, -31.8, mats.brassTrim, { collide: false });
    addBox(2.2, 0.9, 1.2, 28.5, 0.45, -31.8, mats.woodBoard, { tag: 'vault-loot' });
    addBox(1.8, 0.42, 0.85, 28.5, 1.11, -31.8, cashGreenMat, { collide: false });
    addBox(1.3, 0.32, 0.65, 28.5, 1.48, -31.8, cashGreenMat, { collide: false });

    // Warm bank interior lighting
    addCeilingLight(26, 6.8, -18, 0xffe6b8, 22, 22, 'interior');
    addCeilingLight(26, 6.8, -24, 0xffe6b8, 20, 20, 'interior');
    addCeilingLight(26, 4.0, -30.5, 0xffd27a, 16, 14, 'interior');
  }

  // ==========================================================================
  // 4. LANDMARK 2: 24/7 CORNER STORE / BODEGA (SE Block: X 16..32, Z 14..30)
  //    Landmark center: (24, 0, 22) — 100% clear checkout aisle
  // ==========================================================================
  {
    const H = 4.9;
    const T = 0.36;
    addBox(15.6, 0.06, 15.6, 24, 0.03, 22, mats.interiorFloor, {
      tileSize: 2.6,
      collide: false,
      castShadow: false,
    });
    addBox(16.5, 0.35, 16.5, 24, H + 0.17, 22, mats.bodegaBrick, { collide: false });
    // Roof cornice parapet & rooftop HVAC
    addBox(16.9, 0.24, 16.9, 24, H + 0.42, 22, mats.darkMetal, { collide: false, shootable: false });
    addRooftopHvac(27.5, H + 0.35, 25.5, 0);

    // West entrance 3.4m wide at Z=22, North entrance 3.0m wide at X=22
    addWallZWithDoor(14, 30, 16, 22, 3.4, 3.0, H, T, mats.bodegaBrick, 'store-wall');
    addWallXWithDoor(16, 32, 14, 22, 3.0, 3.0, H, T, mats.bodegaBrick, 'store-wall');
    addWallZ(14, 30, 32, T, 0, H, mats.bodegaBrick, 2.8, 'store-wall');
    addWallX(16, 32, 30, T, 0, H, mats.bodegaBrick, 2.8, 'store-wall');

    // Storefront striped awnings over West & North entrances + Wall-mounted AC units
    addBox(1.5, 0.16, 5.2, 15.1, 3.25, 22, mats.velvetFabric, { collide: false, shootable: false });
    addBox(1.56, 0.08, 5.26, 15.1, 3.15, 22, mats.brassTrim, { collide: false, shootable: false });
    addBox(4.4, 0.16, 1.4, 22, 3.25, 13.15, mats.velvetFabric, { collide: false, shootable: false });
    addWallAcUnit(32.38, 3.1, 18.5, Math.PI * 0.5);
    addWallAcUnit(32.38, 3.1, 26.0, Math.PI * 0.5);

    // Illuminated Storefront Window Panels
    addBox(0.18, 2.1, 4.6, 15.85, 2.1, 17.2, mats.storefrontGlass, { collide: false });
    addBox(0.18, 2.1, 4.6, 15.85, 2.1, 26.8, mats.storefrontGlass, { collide: false });

    // Glowing Neon "24/7 MART" Sign facing Broad St (West)
    martSignMat = addSignboard(
      '24/7 MART',
      'OPEN ALL NIGHT  •  ATM & LIQUOR',
      '#0b141a',
      '#28f0a0',
      '#ff4a7a',
      'rgba(255, 74, 122, 0.95)',
      0xff5c8a,
      6.8,
      1.55,
      15.72,
      4.15,
      22,
      -Math.PI * 0.5
    );

    // Multi-tier Stocked Grocery Shelves (keeping (24, 0, 22) completely clear!)
    const prodColors = [redHydrantMat, newsBlueMat, yellowLineMat, cashGreenMat, stashWrapMat, vaseTerracottaMat];
    for (const sz of [17.6, 26.4]) {
      addBox(1.0, 1.8, 3.8, 19.6, 0.9, sz, mats.darkMetal, { tag: 'store-shelf' });
      // Multi-tier colorful bottles/cans/boxes stocked on both sides of each gondola
      for (let tier = 0; tier < 3; tier++) {
        const ty = 0.52 + tier * 0.52;
        for (let slot = 0; slot < 6; slot++) {
          const pz = sz - 1.45 + slot * 0.58;
          const pMat = prodColors[(tier * 5 + slot) % prodColors.length];
          addBox(0.18, 0.28, 0.36, 20.14, ty, pz, pMat, { collide: false, shootable: false, castShadow: false });
          addBox(0.18, 0.28, 0.36, 19.06, ty, pz, prodColors[(tier * 3 + slot + 2) % prodColors.length], {
            collide: false,
            shootable: false,
            castShadow: false,
          });
        }
      }
    }
    // Checkout counter on east side with POS register & monitor
    addBox(1.2, 1.05, 4.2, 28.4, 0.525, 22, mats.woodBoard, { tag: 'store-counter' });
    addBox(0.55, 0.24, 0.48, 28.35, 1.17, 21.4, mats.darkMetal, { collide: false });
    addMonitorProp(28.35, 1.28, 21.4, -Math.PI * 0.5, true);
    addBox(0.42, 0.16, 0.55, 28.35, 1.13, 22.8, yellowLineMat, { collide: false });

    // Glowing backlit refrigerated drink coolers along east back wall
    addBox(0.85, 2.3, 6.2, 31.2, 1.15, 22, mats.storefrontGlass, { tag: 'store-cooler' });
    addBox(0.12, 0.12, 6.0, 30.72, 2.26, 22, screenCyanMat, { collide: false, shootable: false });
    for (let cRow = 0; cRow < 3; cRow++) {
      for (let cCol = 0; cCol < 8; cCol++) {
        addBox(0.14, 0.26, 0.42, 30.82, 0.55 + cRow * 0.54, 19.4 + cCol * 0.74, prodColors[(cRow + cCol) % prodColors.length], {
          collide: false,
          shootable: false,
          castShadow: false,
        });
      }
    }

    addCeilingLight(21, 4.5, 22, 0xe8f8ff, 18, 18, 'interior');
    addCeilingLight(27, 4.5, 22, 0xe8f8ff, 16, 18, 'interior');
  }

  // ==========================================================================
  // 5. LANDMARK 3: ALLEY TRAP / DRUG HOUSE (SW Block: X -36..-20, Z 16..32)
  //    Landmark center: (-28, 0, 24) — 100% clear stash room center
  // ==========================================================================
  {
    const H = 5.2;
    const T = 0.38;
    addBox(15.6, 0.06, 15.6, -28, 0.03, 24, mats.interiorFloor, {
      tileSize: 2.8,
      collide: false,
      castShadow: false,
    });
    addBox(16.5, 0.35, 16.5, -28, H + 0.17, 24, mats.bodegaBrick, { collide: false });
    addBox(16.8, 0.22, 16.8, -28, H + 0.42, 24, mats.darkMetal, { collide: false, shootable: false });
    addRooftopHvac(-31.5, H + 0.35, 27.5, 0);
    // Exterior wall-mounted AC units & steel fire-escape ladder on East flank
    addWallAcUnit(-19.58, 2.6, 29.0, Math.PI * 0.5);
    addWallAcUnit(-36.42, 2.8, 24.5, -Math.PI * 0.5);
    addFireEscape(-19.78, 2.2, 28.4, Math.PI * 0.5, 2);

    // North alley entrance 3.0m wide at X=-28, East alley entrance 3.0m wide at Z=24
    addWallXWithDoor(-36, -20, 16, -28, 3.0, 2.9, H, T, mats.bodegaBrick, 'drughouse-wall');
    addWallZWithDoor(16, 32, -20, 24, 3.0, 2.9, H, T, mats.bodegaBrick, 'drughouse-wall');
    addWallZ(16, 32, -36, T, 0, H, mats.bodegaBrick, 2.8, 'drughouse-wall');
    addWallX(-36, -20, 32, T, 0, H, mats.bodegaBrick, 2.8, 'drughouse-wall');

    // Boarded-up exterior windows (weathered plywood planks)
    addBox(2.4, 1.7, 0.16, -23.5, 2.2, 15.76, mats.woodBoard, { collide: false });
    addBox(2.4, 1.7, 0.16, -32.5, 2.2, 15.76, mats.woodBoard, { collide: false });
    addBox(0.16, 1.7, 2.4, -19.76, 2.2, 19.2, mats.woodBoard, { collide: false });

    // Gritty dim alley sign
    addSignboard(
      'ALLEY STASH',
      'NO TRESPASSING  •  KEEP OUT',
      '#1a120c',
      '#d47a28',
      '#ffbe68',
      'rgba(255, 148, 48, 0.8)',
      0xff9430,
      4.4,
      1.1,
      -28,
      3.85,
      15.72,
      Math.PI
    );

    // Stash Table (south-west corner, well clear of (-28, 0, 24))
    addBox(3.0, 0.85, 1.3, -31.8, 0.425, 28.8, mats.woodBoard, { tag: 'stash-table' });
    // Wrapped stash bricks, digital scales & glowing desk lamp on table
    addBox(0.55, 0.24, 0.35, -32.4, 0.97, 28.8, stashWrapMat, { collide: false });
    addBox(0.55, 0.24, 0.35, -31.6, 0.97, 28.7, stashWrapMat, { collide: false });
    addBox(0.45, 0.18, 0.32, -30.9, 0.94, 28.9, cashGreenMat, { collide: false });
    addBox(0.28, 0.06, 0.24, -30.65, 0.88, 28.45, steelChromeMat, { collide: false });

    // Wooden supply crates, worn sofa + coffee table (cash, glowing lamp, scales) & back-room mattress
    addBox(1.5, 1.2, 1.5, -34.2, 0.6, 21.5, mats.woodBoard, { tag: 'alley-crate' });
    addBox(1.0, 0.85, 1.0, -34.2, 1.62, 21.5, mats.woodBoard, { collide: false });
    // Worn sofa with cushions & backrest
    addBox(2.6, 0.46, 1.05, -23.2, 0.23, 29.8, mats.velvetFabric, { tag: 'trap-couch' });
    addBox(2.6, 0.88, 0.24, -23.2, 0.44, 30.22, leatherDarkMat, { collide: false });
    // Low coffee table in front of sofa with cash stacks, amber lamp & scales
    addBox(1.6, 0.42, 0.78, -23.2, 0.21, 28.2, mats.woodBoard, { tag: 'trap-coffee-table' });
    addBox(0.36, 0.12, 0.22, -23.55, 0.48, 28.2, cashGreenMat, { collide: false });
    addBox(0.24, 0.05, 0.22, -23.0, 0.45, 28.25, steelChromeMat, { collide: false });
    addBox(0.18, 0.28, 0.18, -22.65, 0.56, 28.15, lampShadeWarmMat, { collide: false });
    // Back-room mattress along West wall (clear of patrol & landmark)
    addBox(1.45, 0.26, 2.15, -34.5, 0.13, 25.4, mattressMat, { collide: false });
    addBox(0.56, 0.14, 0.36, -34.5, 0.32, 24.65, prisonBlanketMat, { collide: false });
    // Framed gritty urban wall art
    addFramedPainting(-35.72, 2.1, 25.4, Math.PI * 0.5, 1.55, 1.15, 4, false);
    addFramedPainting(-23.2, 2.1, 31.72, Math.PI, 1.65, 1.15, 4, false);

    // Flickering amber trap-house light
    addCeilingLight(-28, 4.6, 24, 0xffa84c, 14, 18, 'alley', true);
  }

  // ==========================================================================
  // 6. LANDMARK 4: METRO PD PRECINCT (South-Central: X -12..+12, Z 28..42)
  //    Landmark center: (0, 0, 34) — 100% clear precinct lobby
  // ==========================================================================
  {
    const H = 6.6;
    const T = 0.4;
    addBox(23.6, 0.06, 13.6, 0, 0.03, 35, mats.interiorFloor, {
      tileSize: 2.8,
      collide: false,
      castShadow: false,
    });
    addBox(24.6, 0.42, 14.6, 0, H + 0.21, 35, mats.prisonConcrete, { collide: false });
    addBox(25.2, 0.26, 15.2, 0, H + 0.5, 35, mats.darkMetal, { collide: false, shootable: false });
    addRooftopHvac(-5.5, H + 0.42, 36.5, 0);
    addRooftopHvac(5.5, H + 0.42, 36.5, 0);

    // North main double doorway 4.0m wide at X=0, East & West doors 2.8m wide at Z=35
    addWallXWithDoor(-12, 12, 28, 0, 4.0, 3.4, H, T, mats.prisonConcrete, 'pd-wall');
    addWallX(-12, 12, 42, T, 0, H, mats.prisonConcrete, 3.0, 'pd-wall');
    addWallZWithDoor(28, 42, -12, 35, 2.8, 3.0, H, T, mats.prisonConcrete, 'pd-wall');
    addWallZWithDoor(28, 42, 12, 35, 2.8, 3.0, H, T, mats.prisonConcrete, 'pd-wall');

    // Illuminated Precinct Front Windows
    addBox(5.2, 2.2, 0.18, -6.5, 2.4, 27.76, mats.storefrontGlass, { collide: false });
    addBox(5.2, 2.2, 0.18, 6.5, 2.4, 27.76, mats.storefrontGlass, { collide: false });

    // Glowing Blue "METRO PD" Sign facing North down Broad St
    addSignboard(
      'METRO PD',
      'PRECINCT 04  •  DISPATCH & SWAT COMMAND',
      '#0b1424',
      '#48a0ff',
      '#d8eeff',
      'rgba(48, 142, 255, 0.95)',
      0x3490ff,
      9.2,
      1.75,
      0,
      5.15,
      27.7,
      Math.PI
    );

    // Precinct Blue Exterior Globe Beacons flanking entrance
    const globeGeo = new THREE.SphereGeometry(0.24, 12, 12);
    for (const bx of [-2.8, 2.8]) {
      const g = new THREE.Mesh(globeGeo, blueBeaconMat);
      g.position.set(bx, 3.2, 27.5);
      group.add(g);
    }

    // Dispatch Desk (Z=39.2, well clear of (0, 0, 34)) + Reception Glass & Dual Monitors
    addBox(6.8, 1.12, 1.2, 0, 0.56, 39.2, mats.darkMetal, { tag: 'pd-desk' });
    addBox(6.6, 1.05, 0.06, 0, 1.65, 38.68, glassClearMat, { collide: false, shootable: false });
    addBox(6.8, 0.08, 0.1, 0, 2.18, 38.68, mats.darkMetal, { collide: false });
    addMonitorProp(-1.6, 1.12, 39.35, Math.PI, false);
    addMonitorProp(1.6, 1.12, 39.35, Math.PI, false);
    addOfficeChair(-1.6, 40.45, Math.PI, leatherDarkMat);
    addOfficeChair(1.6, 40.45, Math.PI, leatherDarkMat);

    // Officer Workstations with Dual Monitors & Chairs (south flanks, clear of patrol at Z=34)
    for (const ox of [-7.6, 7.6]) {
      addBox(2.4, 0.78, 1.05, ox, 0.39, 38.6, mats.mahoganyWood, { tag: 'pd-officer-desk' });
      addMonitorProp(ox - 0.45, 0.78, 38.6, Math.PI, false);
      addMonitorProp(ox + 0.45, 0.78, 38.6, Math.PI, true);
      addOfficeChair(ox, 39.75, Math.PI, leatherDarkMat);
    }

    // Evidence Corkboard with pinned case cards & red yarn (South wall + East wall)
    addBox(2.9, 1.65, 0.08, -6.8, 2.15, 41.72, mats.woodBoard, { collide: false });
    const cork1 = new THREE.Mesh(new THREE.PlaneGeometry(2.72, 1.48), mats.corkBoard);
    cork1.position.set(-6.8, 2.15, 41.66);
    cork1.rotation.y = Math.PI;
    group.add(cork1);
    addBox(0.08, 1.55, 2.5, 11.72, 2.15, 38.8, mats.woodBoard, { collide: false });
    const cork2 = new THREE.Mesh(new THREE.PlaneGeometry(2.34, 1.38), mats.corkBoard);
    cork2.position.set(11.66, 2.15, 38.8);
    cork2.rotation.y = -Math.PI * 0.5;
    group.add(cork2);

    // Tall Steel Filing Cabinets (South-East wall)
    for (const fx of [4.8, 5.5, 6.2]) {
      addBox(0.58, 1.52, 0.62, fx, 0.76, 41.35, mats.darkMetal, { tag: 'pd-filing' });
      addBox(0.42, 0.04, 0.06, fx, 1.25, 41.02, steelChromeMat, { collide: false });
      addBox(0.42, 0.04, 0.06, fx, 0.85, 41.02, steelChromeMat, { collide: false });
      addBox(0.42, 0.04, 0.06, fx, 0.45, 41.02, steelChromeMat, { collide: false });
    }

    // Wall-Mounted Tactical Weapon Rack (West wall south of doorway)
    addBox(0.22, 1.9, 2.8, -11.66, 1.65, 39.0, mats.darkMetal, { collide: false });
    for (let r = 0; r < 5; r++) {
      addBox(0.08, 1.05, 0.1, -11.5, 1.62, 37.95 + r * 0.52, mats.prisonBars, { collide: false });
    }

    // Evidence Lockers (West wall) & Holding Bench (East wall)
    addBox(0.85, 2.2, 5.2, -11.1, 1.1, 31.2, mats.darkMetal, { tag: 'pd-lockers' });
    addBox(0.8, 0.6, 4.6, 11.1, 0.3, 31.2, mats.darkMetal, { tag: 'pd-bench' });

    addCeilingLight(0, 6.0, 34, 0xd8eeff, 22, 22, 'interior');
    addCeilingLight(-7, 6.0, 35, 0xd8eeff, 14, 16, 'interior');
    addCeilingLight(7, 6.0, 35, 0xd8eeff, 14, 16, 'interior');
  }

  // ==========================================================================
  // 7. LANDMARK 5: DREADPORT CORRECTIONAL FACILITY / PRISON WING
  //    Walled Compound: X -46..-18, Z -44..-14 (PRISON_BOUNDS: X -46.5..-17.5, Z -44.5..-13.5)
  //    Prison Gate: (-18, 0, -24)  |  Prison Cell Block: (-36, 0, -34)
  // ==========================================================================
  {
    const WALL_H = 5.4;
    const T = 0.52;
    // Tall Sealed Compound Perimeter Concrete Walls with Solid Gate Frame at X=-18, Z=-24
    addWallZWithDoor(-44, -14, -18, -24, 4.0, 3.8, WALL_H, T, mats.prisonConcrete, 'prison-wall');
    addWallZ(-44, -14, -46, T, 0, WALL_H, mats.prisonConcrete, 3.2, 'prison-wall');
    addWallX(-46, -18, -44, T, 0, WALL_H, mats.prisonConcrete, 3.2, 'prison-wall');
    addWallX(-46, -18, -14, T, 0, WALL_H, mats.prisonConcrete, 3.2, 'prison-wall');

    // Continuous Steel Razor-Wire Top Trim along ALL 4 compound walls (including East wall)
    addBox(28.5, 0.42, 0.42, -32, WALL_H + 0.22, -14, mats.prisonBars, { collide: false });
    addBox(28.5, 0.42, 0.42, -32, WALL_H + 0.22, -44, mats.prisonBars, { collide: false });
    addBox(0.42, 0.42, 30.5, -46, WALL_H + 0.22, -29, mats.prisonBars, { collide: false });
    addBox(0.42, 0.42, 30.5, -18, WALL_H + 0.22, -29, mats.prisonBars, { collide: false });

    // Heavy Reinforced Steel Sally-Port Gate Frame & Pillars (clear at (-18, 0, -24) for breakout/release)
    addBox(0.75, 4.2, 0.55, -18, 2.1, -26.25, mats.darkMetal, { tag: 'prison-gate-pillar' });
    addBox(0.75, 4.2, 0.55, -18, 2.1, -21.75, mats.darkMetal, { tag: 'prison-gate-pillar' });
    addBox(1.1, 0.55, 5.2, -18, 4.05, -24, mats.darkMetal, { collide: false });

    // Prison Yard Gate Visual Framing + Swung-Open Steel Gate Leaves
    addSignboard(
      'DREADPORT PRISON',
      'CORRECTIONAL FACILITY  •  RESTRICTED ZONE',
      '#181210',
      '#ff6634',
      '#ffd4b8',
      'rgba(255, 86, 36, 0.92)',
      0xff5828,
      6.4,
      1.3,
      -17.65,
      4.85,
      -24,
      Math.PI * 0.5
    );
    // Swung-open barred gate leaves on north & south gateposts (positioned clear of Z -26..-22)
    addBox(1.8, 3.5, 0.14, -16.8, 1.75, -26.45, mats.prisonBars, { rotY: 0.2, collide: false });
    addBox(1.8, 3.5, 0.14, -16.8, 1.75, -21.55, mats.prisonBars, { rotY: -0.2, collide: false });

    // 2 Corner Prison Watchtowers with Floodlights
    const towerCoords: Array<[number, number]> = [
      [-44.2, -15.8],
      [-19.8, -42.2],
    ];
    for (const [tx, tz] of towerCoords) {
      addBox(2.6, 7.6, 2.6, tx, 3.8, tz, mats.prisonConcrete, { tag: 'prison-watchtower' });
      addBox(3.4, 2.0, 3.4, tx, 8.6, tz, mats.darkMetal, { collide: false });
      addBox(3.5, 0.25, 3.5, tx, 9.7, tz, mats.prisonConcrete, { collide: false });
      addCeilingLight(tx, 7.8, tz, 0xfff0d0, 26, 32, 'prison');
    }

    // Prison Cell Block Building (NW corner of yard: X -43..-29, Z -41..-29)
    const CB_H = 4.4;
    addBox(13.6, 0.06, 11.6, -36, 0.03, -35, mats.interiorFloor, {
      tileSize: 2.6,
      collide: false,
      castShadow: false,
    });
    addBox(14.4, 0.35, 12.4, -36, CB_H + 0.17, -35, mats.prisonConcrete, { collide: false });

    // South doorway 3.4m wide at X=-36 leading into yard
    addWallXWithDoor(-43, -29, -29, -36, 3.4, 3.0, CB_H, 0.36, mats.prisonConcrete, 'cellblock-wall');
    addWallX(-43, -29, -41, 0.36, 0, CB_H, mats.prisonConcrete, 2.8, 'cellblock-wall');
    addWallZ(-41, -29, -43, 0.36, 0, CB_H, mats.prisonConcrete, 2.8, 'cellblock-wall');
    addWallZ(-41, -29, -29, 0.36, 0, CB_H, mats.prisonConcrete, 2.8, 'cellblock-wall');

    // Steel Cell Bars flanking the central corridor (West at X=-38.8, East at X=-33.2)
    // Keeping X -38.4..-33.6 and (-36, 0, -34) 100% open & unobstructed!
    const barGeo = new THREE.CylinderGeometry(0.045, 0.045, 3.6, 8);
    for (const bx of [-38.8, -33.2]) {
      for (let bz = -40.2; bz <= -30.2; bz += 0.55) {
        // Leave an open cell entry at Z -35.4..-32.6 on west side
        if (bx < -36 && bz > -35.4 && bz < -32.6) continue;
        const bar = new THREE.Mesh(barGeo, mats.prisonBars);
        bar.position.set(bx, 1.8, bz);
        bar.castShadow = true;
        group.add(bar);
        shootableMeshes.push(bar);
      }
      // Solid bar colliders for the barred cell partitions
      addWallZ(-40.6, -35.6, bx, 0.18, 0, 3.6, mats.prisonBars, 2.0, 'cell-bars');
      addWallZ(-32.4, -29.6, bx, 0.18, 0, 3.6, mats.prisonBars, 2.0, 'cell-bars');
    }

    // Double-tier Cell Bunks with Mattresses & Folded Blankets + Steel Combo Sinks/Toilets
    const bunkCoords: Array<[number, number]> = [
      [-41.4, -38.8],
      [-30.6, -38.8],
      [-41.4, -31.2],
      [-30.6, -31.2],
    ];
    for (const [bx, bz] of bunkCoords) {
      addBox(1.85, 0.45, 0.85, bx, 0.225, bz, mats.darkMetal, { tag: 'cell-bunk' });
      addBox(1.75, 0.14, 0.76, bx, 0.52, bz, mattressMat, { collide: false });
      addBox(0.62, 0.12, 0.68, bx + 0.45, 0.64, bz, prisonBlanketMat, { collide: false });
      // Upper bunk tier
      addBox(1.85, 0.08, 0.85, bx, 1.55, bz, mats.darkMetal, { collide: false });
      addBox(1.75, 0.14, 0.76, bx, 1.66, bz, mattressMat, { collide: false });
      addBox(0.58, 0.11, 0.66, bx - 0.45, 1.77, bz, prisonBlanketMat, { collide: false });
    }
    // Steel Institutional Combo Sink / Toilet Units in Cells
    for (const [sx, sz] of [
      [-42.25, -36.5],
      [-29.75, -36.5],
      [-42.25, -33.6],
      [-29.75, -33.6],
    ]) {
      addBox(0.55, 0.86, 0.52, sx, 0.43, sz, steelChromeMat, { collide: false });
      addBox(0.42, 0.42, 0.42, sx + (sx < -36 ? 0.32 : -0.32), 0.21, sz, steelChromeMat, { collide: false });
    }

    // Prison Yard Mess-Hall Steel Tables & Attached Benches (SE yard, clear of guard patrols)
    for (const mx of [-24.5, -29.2]) {
      addBox(2.6, 0.78, 0.95, mx, 0.39, -16.4, steelChromeMat, { tag: 'prison-mess-table' });
      addBox(2.6, 0.44, 0.34, mx, 0.22, -15.55, mats.darkMetal, { collide: false });
      addBox(2.6, 0.44, 0.34, mx, 0.22, -17.25, mats.darkMetal, { collide: false });
    }

    // Prison Yard Weight Bench & Barbell Rack (SW yard, clear of watchtower & prisonContraband)
    addBox(1.55, 0.46, 0.42, -39.2, 0.23, -19.2, leatherDarkMat, { tag: 'prison-weight-bench' });
    addBox(0.12, 1.15, 0.12, -40.1, 0.575, -18.75, mats.darkMetal, { collide: false });
    addBox(0.12, 1.15, 0.12, -40.1, 0.575, -19.65, mats.darkMetal, { collide: false });
    addBox(0.06, 0.06, 1.85, -40.1, 1.12, -19.2, steelChromeMat, { collide: false });
    const plateGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.08, 12);
    plateGeo.rotateX(Math.PI * 0.5);
    for (const pz of [-18.4, -20.0]) {
      const pl = new THREE.Mesh(plateGeo, mats.darkMetal);
      pl.position.set(-40.1, 1.12, pz);
      group.add(pl);
    }

    // Guard CCTV Security Desk in NE Yard (clear of guard patrols)
    addBox(2.4, 0.85, 0.95, -22.2, 0.425, -36.8, mats.darkMetal, { tag: 'prison-cctv-desk' });
    addMonitorProp(-22.7, 0.85, -36.8, 0, true);
    addMonitorProp(-21.7, 0.85, -36.8, 0, false);
    addOfficeChair(-22.2, -37.8, 0, leatherDarkMat);

    // Subtle Contraband Stash Crate Visual right beside CITY_LANDMARKS.prisonContraband (-32.5, 0, -21.5)
    addBox(0.68, 0.42, 0.52, -33.35, 0.21, -21.5, mats.woodBoard, { collide: false });

    // Cell block & yard lighting
    addCeilingLight(-36, 4.0, -34, 0xdbeeff, 18, 16, 'prison');
    addCeilingLight(-25, 4.2, -24, 0xffe4b4, 22, 24, 'prison');
  }

  // ==========================================================================
  // 8. LANDMARK 6: COMMERCIAL PLAZA / ENTERPRISE HUB / SAFEHOUSE (X -36..-18, Z -10..+8)
  //    Landmark center: (-26, 0, -2) — 100% clear corporate lobby
  // ==========================================================================
  {
    const H = 8.2;
    const T = 0.4;
    addBox(17.6, 0.06, 17.6, -27, 0.03, -1, mats.bankMarble, {
      tileSize: 3.0,
      collide: false,
      castShadow: false,
    });
    addBox(18.6, 0.45, 18.6, -27, H + 0.22, -1, mats.commercialFacade, { collide: false });
    // Architectural cornice, rooftop water tower, HVAC & exterior fire-escape
    addBox(19.2, 0.32, 19.2, -27, H + 0.56, -1, mats.darkMetal, { collide: false, shootable: false });
    addRooftopHvac(-23.0, H + 0.45, -5.0, 0);
    addWaterTower(-31.5, H + 0.45, 3.5);
    addFireEscape(-36.22, 2.4, -2.5, -Math.PI * 0.5, 2);

    // East entrance 3.8m wide at Z=-2 facing Harbor Blvd, South entrance 3.2m wide at X=-26
    addWallZWithDoor(-10, 8, -18, -2, 3.8, 3.6, H, T, mats.commercialFacade, 'corp-wall');
    addWallXWithDoor(-36, -18, 8, -26, 3.2, 3.2, H, T, mats.commercialFacade, 'corp-wall');
    addWallZ(-10, 8, -36, T, 0, H, mats.commercialFacade, 3.2, 'corp-wall');
    addWallX(-36, -18, -10, T, 0, H, mats.commercialFacade, 3.2, 'corp-wall');

    // Illuminated corporate glass curtain-wall upper facade
    addBox(0.18, 3.4, 15.6, -17.74, 5.8, -1, mats.storefrontGlass, { collide: false });

    // Glowing "DREADPORT CORP PLAZA" sign facing East down Harbor Blvd
    addSignboard(
      'DREADPORT CORP',
      'COMMERCIAL PLAZA  •  ENTERPRISE OFFICES',
      '#0e141c',
      '#58d4ff',
      '#eaf8ff',
      'rgba(88, 212, 255, 0.92)',
      0x4cc8ff,
      8.6,
      1.6,
      -17.68,
      4.35,
      -2,
      Math.PI * 0.5
    );

    // Executive Mahogany Desk (West side, clear of (-26, 0, -2)) + Leather Chair & Monitors
    addBox(1.3, 1.04, 4.6, -32.2, 0.52, -2, mats.mahoganyWood, { tag: 'corp-desk' });
    addBox(1.4, 0.08, 4.7, -32.2, 1.08, -2, mats.brassTrim, { collide: false });
    addMonitorProp(-32.2, 1.12, -2.8, Math.PI * 0.5, false);
    addMonitorProp(-32.2, 1.12, -1.2, Math.PI * 0.5, false);
    addOfficeChair(-33.45, -2.0, Math.PI * 0.5, leatherDarkMat);

    // Plush Persian Area Rug & Executive Lounge Seating (SW corner, clear of patrol [-26, 4])
    const corpRug = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 4.4), mats.rugPersian);
    corpRug.rotation.x = -Math.PI * 0.5;
    corpRug.position.set(-31.6, 0.068, 4.2);
    corpRug.receiveShadow = true;
    group.add(corpRug);
    addBox(1.45, 0.44, 0.85, -31.6, 0.22, 4.2, mats.mahoganyWood, { tag: 'corp-coffee-table' });
    addCeramicVase(-31.6, 0.44, 4.2, 2, 0.72);
    addOfficeChair(-31.6, 2.9, 0, leatherDarkMat);
    addOfficeChair(-31.6, 5.5, Math.PI, leatherDarkMat);

    // Mahogany Bookshelves stocked with colorful volumes (West wall & North wall)
    const bookColors = [mats.velvetFabric, newsBlueMat, cashGreenMat, mats.brassTrim, vaseTerracottaMat];
    for (const [bsx, bsz, rotY] of [
      [-35.35, 4.2, Math.PI * 0.5],
      [-30.5, -9.35, 0],
    ] as const) {
      const isZ = Math.abs(Math.sin(rotY)) > 0.5;
      addBox(isZ ? 0.55 : 2.8, 2.35, isZ ? 2.8 : 0.55, bsx, 1.175, bsz, mats.mahoganyWood, {
        tag: 'corp-bookshelf',
      });
      for (let shelf = 0; shelf < 4; shelf++) {
        for (let b = 0; b < 6; b++) {
          const offset = -1.05 + b * 0.42;
          addBox(
            isZ ? 0.26 : 0.3,
            0.34,
            isZ ? 0.3 : 0.26,
            bsx + (isZ ? 0.16 : offset),
            0.42 + shelf * 0.52,
            bsz + (isZ ? offset : 0.16),
            bookColors[(shelf * 3 + b) % bookColors.length],
            { collide: false, shootable: false, castShadow: false }
          );
        }
      }
    }

    // Office workstations along North wall with decorative vase
    addBox(4.2, 0.8, 1.1, -24, 0.4, -8.4, mats.mahoganyWood, { tag: 'corp-workstation' });
    addMonitorProp(-25.0, 0.8, -8.4, 0, false);
    addCeramicVase(-22.5, 0.8, -8.4, 0, 0.85);

    // Ceramic/Porcelain Decorative Vases on Marble Pedestals flanking East Entrance
    for (const [px, pz, st] of [
      [-19.2, -5.2, 1],
      [-19.2, 1.2, 0],
    ] as const) {
      addBox(0.54, 0.94, 0.54, px, 0.47, pz, mats.bankMarble, { tag: 'corp-pedestal' });
      addCeramicVase(px, 0.94, pz, st, 1.12);
    }

    // Framed Oil Paintings on Corporate / Safehouse walls
    addFramedPainting(-35.72, 2.55, -2.0, Math.PI * 0.5, 2.1, 1.4, 2, true);
    addFramedPainting(-24.0, 2.55, -9.72, 0, 2.2, 1.45, 5, true);
    addFramedPainting(-31.6, 2.55, 7.72, Math.PI, 1.9, 1.35, 1, true);

    // Warm Glowing Brass Floor Lamps & Potted Interior Palms
    addFloorLamp(-34.3, 6.4);
    addFloorLamp(-34.3, -8.2);
    addPottedPlant(-19.2, 0, -8.4, 1.3);
    addPottedPlant(-19.2, 0, 6.4, 1.3);

    addCeilingLight(-26, 7.5, -2, 0xe6f4ff, 22, 22, 'interior');
    addCeilingLight(-26, 7.5, 4, 0xe6f4ff, 16, 18, 'interior');
  }

  // ==========================================================================
  // 9. EAST ALLEY LAUNDERING / GETAWAY DROP MARKER (42, 0, 0)
  // ==========================================================================
  addSignboard(
    '24H LAUNDROMAT',
    'ALLEY DROP  •  CLEAN CASH EXCHANGE',
    '#14121c',
    '#c864ff',
    '#f2d4ff',
    'rgba(200, 100, 255, 0.9)',
    0xb852ff,
    4.6,
    1.15,
    54.3,
    3.6,
    0,
    -Math.PI * 0.5
  );

  // ==========================================================================
  // 9B. DREADPORT ARMORY & GUNSMITH STORE (X 20..32, Z 35..45)
  //     Landmark center: (26, 0, 40) — 100% clear interior, 3.2m North doorway
  // ==========================================================================
  {
    const H = 4.8;
    const T = 0.36;
    addBox(11.6, 0.06, 9.6, 26, 0.03, 40, mats.interiorFloor, {
      tileSize: 2.4,
      collide: false,
      castShadow: false,
    });
    addBox(12.6, 0.36, 10.6, 26, H + 0.18, 40, mats.commercialFacade, { collide: false });

    // North entrance 3.2m wide at X=26, Z=35 facing the open street
    addWallXWithDoor(20, 32, 35, 26, 3.2, 3.2, H, T, mats.commercialFacade, 'gunsmith-wall');
    addWallX(20, 32, 45, T, 0, H, mats.commercialFacade, 2.8, 'gunsmith-wall');
    addWallZ(35, 45, 20, T, 0, H, mats.commercialFacade, 2.8, 'gunsmith-wall');
    addWallZ(35, 45, 32, T, 0, H, mats.commercialFacade, 2.8, 'gunsmith-wall');

    // Glowing amber "GUNSMITH // ARMORY" storefront sign facing North
    gunsmithSignMat = addSignboard(
      'GUNSMITH // ARMORY',
      'CUSTOM OPTICS  •  BARRELS  •  TACTICAL BENCH',
      '#1a1208',
      '#f59e0b',
      '#fef3c7',
      'rgba(245, 158, 11, 0.95)',
      0xf59e0b,
      6.8,
      1.35,
      26,
      3.95,
      34.72,
      Math.PI
    );

    // Interior wooden gunsmith workbench table along South wall (Z = 43.1, clear of (26, 0, 40))
    const benchWoodMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.78, metalness: 0.06 })
    );
    const viseMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3b4856, roughness: 0.42, metalness: 0.75 })
    );
    addBox(4.4, 0.92, 1.05, 26, 0.46, 43.1, benchWoodMat, { tag: 'gunsmith-workbench' });
    addBox(4.5, 0.08, 1.12, 26, 0.96, 43.1, mats.darkMetal, { collide: false });
    // Bench vise + rifle rack display on back wall
    addBox(0.32, 0.24, 0.36, 24.4, 1.12, 42.9, viseMat, { collide: false });
    addBox(3.4, 1.5, 0.14, 26, 2.25, 44.65, mats.darkMetal, { collide: false });
    for (let rx = -1.2; rx <= 1.2; rx += 0.6) {
      addBox(0.08, 0.95, 0.12, 26 + rx, 2.25, 44.52, viseMat, { collide: false });
    }

    addCeilingLight(26, 4.3, 40, 0xffe4b8, 22, 18, 'interior');
  }

  // ==========================================================================
  // 9C. HELIPAD / SAFEHOUSE LANDING PAD (42, 0, 26)
  //     Open East-Central plaza — 100% walkable, zero colliders
  // ==========================================================================
  {
    const [hx, , hz] = CITY_LANDMARKS.helipad;
    const padMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.88, metalness: 0.08 })
    );
    const markMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.45,
        roughness: 0.5,
      })
    );
    const beaconMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      })
    );

    // Concrete landing apron
    addBox(10.5, 0.04, 10.5, hx, 0.02, hz, padMat, { collide: false, castShadow: false });
    // Painted yellow H marking
    addBox(0.45, 0.05, 4.2, hx - 1.35, 0.03, hz, markMat, { collide: false, castShadow: false });
    addBox(0.45, 0.05, 4.2, hx + 1.35, 0.03, hz, markMat, { collide: false, castShadow: false });
    addBox(3.15, 0.05, 0.45, hx, 0.03, hz, markMat, { collide: false, castShadow: false });
    // Outer ring border segments
    addBox(8.6, 0.05, 0.28, hx, 0.03, hz - 4.2, markMat, { collide: false, castShadow: false });
    addBox(8.6, 0.05, 0.28, hx, 0.03, hz + 4.2, markMat, { collide: false, castShadow: false });
    addBox(0.28, 0.05, 8.6, hx - 4.2, 0.03, hz, markMat, { collide: false, castShadow: false });
    addBox(0.28, 0.05, 8.6, hx + 4.2, 0.03, hz, markMat, { collide: false, castShadow: false });

    // 4 low-profile corner perimeter beacon lights
    for (const [cx, cz] of [
      [hx - 4.8, hz - 4.8],
      [hx + 4.8, hz - 4.8],
      [hx - 4.8, hz + 4.8],
      [hx + 4.8, hz + 4.8],
    ]) {
      addBox(0.26, 0.14, 0.26, cx, 0.07, cz, beaconMat, { collide: false, castShadow: false });
    }
  }

  // ==========================================================================
  // 9D. ENTERABLE 1900s NYC BROWNSTONE WALK-UP APARTMENT BUILDING
  //     East-North Broad St Avenue Row: X 16..34, Z -52..-37 (3-Story Townhouse)
  //     Wide 3.4m street doorway at X=16, Z=-44.5; tiled vestibule foyer,
  //     mahogany staircase rail, lavishly furnished living room & master bedroom!
  // ==========================================================================
  {
    const H = 10.6;
    const T = 0.42;
    // Warm hardwood living/bedroom floor + polished marble tiled vestibule foyer
    addBox(17.6, 0.06, 14.6, 25.0, 0.03, -44.5, mats.mahoganyWood, {
      tileSize: 2.6,
      collide: false,
      castShadow: false,
    });
    addBox(4.4, 0.065, 5.2, 18.4, 0.035, -44.5, mats.bankMarble, {
      tileSize: 1.8,
      collide: false,
      castShadow: false,
    });
    // Interior ground-floor ceiling slab + roof slab
    addBox(18.0, 0.24, 15.0, 25.0, 4.15, -44.5, mats.terracottaTrim, {
      collide: false,
      shootable: false,
    });
    addBox(18.6, 0.45, 15.6, 25.0, H + 0.22, -44.5, mats.nycBrownstone, { collide: false });

    // Ornate projecting terracotta cornice, mid-story belt courses, water tower & steam stack
    addBox(19.2, 0.44, 16.2, 25.0, H + 0.56, -44.5, mats.terracottaTrim, {
      tileSize: 2.2,
      collide: false,
      shootable: false,
    });
    addBox(18.5, 0.22, 15.5, 25.0, 4.28, -44.5, mats.terracottaTrim, {
      collide: false,
      shootable: false,
    });
    addBox(18.5, 0.22, 15.5, 25.0, 7.45, -44.5, mats.terracottaTrim, {
      collide: false,
      shootable: false,
    });
    addWaterTower(29.8, H + 0.45, -48.2);
    addSteamStack(21.5, H + 0.45, -49.5);

    // Exterior Brownstone walls:
    // West facade (Broad St): wide 3.4m doorway at Z=-44.5
    // South alley wall (Z=-37): 3.4m cutout at X=26 filled by breachable brick destructible wall!
    addWallZWithDoor(-52, -37, 16, -44.5, 3.4, 3.3, H, T, mats.nycBrownstone, 'brownstone-wall');
    addWallXWithDoor(16, 34, -37, 26.0, 3.4, 3.4, H, T, mats.nycBrownstone, 'brownstone-wall');
    addWallX(16, 34, -52, T, 0, H, mats.nycBrownstone, 3.0, 'brownstone-wall');
    addWallZ(-52, -37, 34, T, 0, H, mats.nycBrownstone, 3.0, 'brownstone-wall');

    // Classic NYC Brownstone Stoop Cheeks & Wrought-Iron Railings flanking the entrance (walkable flush at Y=0)
    for (const sz of [-46.65, -42.35]) {
      addBox(1.35, 0.68, 0.44, 15.25, 0.34, sz, mats.nycBrownstone, { tag: 'brownstone-stoop' });
      addBox(1.42, 0.08, 0.52, 15.25, 0.72, sz, mats.terracottaTrim, { collide: false });
      // Wrought-iron balustrade rail & newel posts
      addBox(1.32, 0.06, 0.06, 15.25, 1.32, sz, mats.darkMetal, { collide: false });
      for (const px of [14.68, 15.25, 15.8]) {
        addBox(0.06, 0.66, 0.06, px, 1.02, sz, mats.darkMetal, { collide: false });
      }
    }
    // Carved terracotta doorway pediment lintel & upper-story arched window bays
    addBox(0.42, 0.38, 4.3, 15.72, 3.58, -44.5, mats.terracottaTrim, { collide: false });
    for (const wy of [5.65, 8.65]) {
      for (const wz of [-49.2, -46.0, -43.0, -39.8]) {
        addBox(0.16, 1.95, 1.48, 15.76, wy, wz, mats.storefrontGlass, {
          collide: false,
          shootable: false,
        });
        addBox(0.28, 0.28, 1.76, 15.72, wy + 1.08, wz, mats.terracottaTrim, {
          collide: false,
          shootable: false,
        });
        addBox(0.24, 0.14, 1.68, 15.74, wy - 1.02, wz, mats.terracottaTrim, {
          collide: false,
          shootable: false,
        });
      }
    }
    // Exterior zig-zag steel fire escape on Broad St facade (north bay)
    addFireEscape(15.72, 3.8, -49.2, -Math.PI * 0.5, 2);

    // Classic brass-framed NYC Brownstone address plaque signboard
    addSignboard(
      '142 BROAD ST',
      'BROWNSTONE WALK-UP  •  EST. 1904',
      '#1a1410',
      '#d4a854',
      '#f8e8c4',
      'rgba(228, 180, 88, 0.85)',
      0xdca84c,
      4.8,
      1.05,
      15.68,
      4.25,
      -44.5,
      -Math.PI * 0.5
    );

    // --- Vestibule Foyer (X 16.4..20.4, Z -47..-42) ---
    // Brass apartment mailbox bank on North vestibule wall + potted palm
    addBox(1.5, 0.95, 0.18, 18.2, 1.45, -51.65, mats.brassTrim, { collide: false });
    addPottedPlant(17.1, 0, -47.6, 1.05);
    addPottedPlant(17.1, 0, -41.4, 1.05);

    // --- Interior Mahogany Staircase & Balustrade Rail along North Wall (Z -51.4..-49.6) ---
    for (let step = 0; step < 8; step++) {
      addBox(0.42, 0.24 + step * 0.24, 1.45, 21.8 + step * 0.42, (0.24 + step * 0.24) * 0.5, -50.85, mats.mahoganyWood, {
        collide: false,
        shootable: false,
      });
    }
    // Sloped mahogany handrail & turned brass balusters
    const stairRail = addBox(3.6, 0.08, 0.08, 23.3, 2.05, -50.15, mats.mahoganyWood, {
      collide: false,
      shootable: false,
    });
    stairRail.rotation.z = 0.52;
    for (let b = 0; b < 7; b++) {
      addBox(0.05, 1.0, 0.05, 21.85 + b * 0.48, 0.72 + b * 0.24, -50.15, mats.brassTrim, {
        collide: false,
        shootable: false,
      });
    }

    // --- Richly Furnished Living Room (X 20.6..26.5, Z -49..-37.5) ---
    const brownstoneRug = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 3.8), mats.rugPersian);
    brownstoneRug.rotation.x = -Math.PI * 0.5;
    brownstoneRug.position.set(23.6, 0.068, -41.6);
    brownstoneRug.receiveShadow = true;
    group.add(brownstoneRug);

    // Plush burgundy velvet sofa + mahogany trim & low coffee table with sculpted ceramic vase
    addBox(3.1, 0.46, 1.02, 23.6, 0.23, -39.2, mats.velvetFabric, { tag: 'brownstone-sofa' });
    addBox(3.1, 0.9, 0.24, 23.6, 0.45, -38.76, mats.velvetFabric, { collide: false });
    addBox(0.24, 0.64, 1.02, 22.15, 0.32, -39.2, mats.mahoganyWood, { collide: false });
    addBox(0.24, 0.64, 1.02, 25.05, 0.32, -39.2, mats.mahoganyWood, { collide: false });

    addBox(1.85, 0.44, 0.92, 23.6, 0.22, -41.4, mats.mahoganyWood, { tag: 'brownstone-table' });
    addCeramicVase(23.2, 0.44, -41.4, 0, 0.78);
    addBox(0.38, 0.08, 0.28, 24.0, 0.48, -41.35, mats.velvetFabric, { collide: false });

    // Stocked mahogany bookshelf along West-South living wall (X 17.5..20.2, Z -37.65)
    addBox(2.6, 2.35, 0.52, 18.8, 1.175, -37.65, mats.mahoganyWood, { tag: 'brownstone-bookshelf' });
    const bsBookMats = [mats.velvetFabric, newsBlueMat, cashGreenMat, mats.brassTrim, vaseTerracottaMat];
    for (let shelf = 0; shelf < 4; shelf++) {
      for (let bk = 0; bk < 5; bk++) {
        addBox(0.32, 0.32, 0.24, 17.85 + bk * 0.46, 0.42 + shelf * 0.52, -37.82, bsBookMats[(shelf + bk) % bsBookMats.length], {
          collide: false,
          shootable: false,
          castShadow: false,
        });
      }
    }

    // Framed oil paintings, marble pedestals with ceramic vases & warm brass floor lamps
    addFramedPainting(16.28, 2.35, -39.5, Math.PI * 0.5, 1.85, 1.28, 1, true);
    addFramedPainting(16.28, 2.35, -49.2, Math.PI * 0.5, 1.85, 1.28, 0, true);
    addFramedPainting(23.6, 2.45, -51.72, 0, 2.1, 1.38, 2, true);
    addBox(0.5, 0.92, 0.5, 25.8, 0.46, -48.6, mats.bankMarble, { tag: 'brownstone-pedestal' });
    addCeramicVase(25.8, 0.92, -48.6, 1, 1.05);
    addFloorLamp(21.4, -38.8);
    addFloorLamp(25.8, -38.8);

    // --- Master Bedroom (X 27.5..33.6, Z -51.5..-37.5) ---
    // Separated from Living Room at X=27.0 by destructible drywall partition (open doorway Z -48..-44)
    const bedRug = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 3.6), mats.rugPersian);
    bedRug.rotation.x = -Math.PI * 0.5;
    bedRug.position.set(30.6, 0.068, -43.5);
    bedRug.receiveShadow = true;
    group.add(bedRug);

    // Queen mahogany bedframe + mattress + crimson velvet quilt + pillows
    addBox(2.25, 0.42, 1.9, 32.1, 0.21, -43.5, mats.mahoganyWood, { tag: 'brownstone-bed' });
    addBox(0.18, 1.35, 2.0, 33.25, 0.675, -43.5, mats.mahoganyWood, { collide: false });
    addBox(2.1, 0.24, 1.78, 32.05, 0.54, -43.5, mattressMat, { collide: false });
    addBox(1.42, 0.12, 1.8, 31.7, 0.68, -43.5, mats.velvetFabric, { collide: false });
    addBox(0.42, 0.14, 0.62, 32.82, 0.72, -43.0, stashWrapMat, { collide: false });
    addBox(0.42, 0.14, 0.62, 32.82, 0.72, -44.0, stashWrapMat, { collide: false });

    // Flanking mahogany nightstands with warm bedside lamps
    for (const nz of [-41.8, -45.2]) {
      addBox(0.58, 0.58, 0.58, 32.95, 0.29, nz, mats.mahoganyWood, { collide: false });
      addBox(0.14, 0.22, 0.14, 32.95, 0.69, nz, mats.brassTrim, { collide: false });
      addBox(0.26, 0.24, 0.26, 32.95, 0.9, nz, lampShadeWarmMat, { collide: false });
    }
    // Bedroom dresser, framed painting, ceramic vase & floor lamp
    addBox(2.1, 0.92, 0.65, 30.8, 0.46, -51.1, mats.mahoganyWood, { tag: 'brownstone-dresser' });
    addCeramicVase(30.8, 0.92, -51.1, 2, 0.85);
    addFramedPainting(33.72, 2.35, -43.5, -Math.PI * 0.5, 1.9, 1.3, 5, true);
    addFloorLamp(32.8, -38.4);

    // Warm residential ceiling lights
    addCeilingLight(21.5, 3.85, -44.5, 0xffe0ad, 20, 18, 'interior');
    addCeilingLight(30.5, 3.85, -43.5, 0xffdca0, 16, 16, 'interior');
  }

  // ==========================================================================
  // 9E. ICONIC 1900s–MODERN NYC ROW-BUILDING STREETSCAPE
  //     Continuous brownstone, brick & SoHo cast-iron avenue blocks lining
  //     North-West, North-East, East Alley, South-West & South-East frontages
  // ==========================================================================
  // North-West Row (strictly north of PRISON_BOUNDS minZ=-44.5)
  addNycRowBuilding({
    x1: -46,
    x2: -34,
    z1: -53.8,
    z2: -46.8,
    height: 12.6,
    facadeMat: mats.bodegaBrick,
    faceDir: 'south',
    fireEscape: true,
    waterTower: true,
  });
  addNycRowBuilding({
    x1: -34,
    x2: -23,
    z1: -53.8,
    z2: -46.8,
    height: 11.2,
    facadeMat: mats.nycBrownstone,
    faceDir: 'south',
    stoops: true,
  });
  addNycRowBuilding({
    x1: -23,
    x2: -12,
    z1: -53.8,
    z2: -46.8,
    height: 13.8,
    facadeMat: mats.castIronFacade,
    faceDir: 'south',
    fireEscape: true,
    steamStack: true,
  });

  // North-East Row (adjacent east of Enterable Brownstone)
  addNycRowBuilding({
    x1: 35.0,
    x2: 44.2,
    z1: -53.5,
    z2: -37.0,
    height: 13.4,
    facadeMat: mats.castIronFacade,
    faceDir: 'south',
    fireEscape: true,
    waterTower: true,
  });
  addNycRowBuilding({
    x1: 44.2,
    x2: 53.5,
    z1: -53.5,
    z2: -37.0,
    height: 11.8,
    facadeMat: mats.bodegaBrick,
    faceDir: 'south',
    steamStack: true,
  });

  // East Alley Brownstone Tenement Row (east of Bank, clear of dumpster & parked sedan)
  addNycRowBuilding({
    x1: 44.0,
    x2: 53.5,
    z1: -34.0,
    z2: -14.0,
    height: 12.2,
    facadeMat: mats.nycBrownstone,
    faceDir: 'west',
    fireEscape: true,
    stoops: true,
  });

  // South-West Avenue Cast-Iron & Brownstone Row (south of Drug House, west of Metro PD)
  addNycRowBuilding({
    x1: -48.0,
    x2: -33.5,
    z1: 38.0,
    z2: 53.5,
    height: 12.8,
    facadeMat: mats.castIronFacade,
    faceDir: 'north',
    waterTower: true,
  });
  addNycRowBuilding({
    x1: -33.5,
    x2: -18.5,
    z1: 38.0,
    z2: 53.5,
    height: 11.2,
    facadeMat: mats.nycBrownstone,
    faceDir: 'north',
    fireEscape: true,
    stoops: true,
  });

  // South-East SoHo Cast-Iron Loft Block (east of Gunsmith, south of Helipad)
  addNycRowBuilding({
    x1: 36.5,
    x2: 53.5,
    z1: 36.5,
    z2: 53.5,
    height: 13.0,
    facadeMat: mats.castIronFacade,
    faceDir: 'north',
    fireEscape: true,
    waterTower: true,
    steamStack: true,
  });

  // ==========================================================================
  // 10. STREETLAMPS (WITH VOLUMETRIC CONES), TRAFFIC LIGHTS & URBAN PROPS
  // ==========================================================================
  const poleGeo = new THREE.CylinderGeometry(0.11, 0.15, 6.2, 10);
  const armGeo = new THREE.BoxGeometry(1.6, 0.12, 0.12);
  const coneGeo = new THREE.ConeGeometry(2.8, 6.0, 14, 1, true);

  const streetlampCoords: Array<[number, number, number]> = [
    [9.8, -14, -1],
    [9.8, -32, -1],
    [-9.8, -14, 1],
    [-9.8, -32, 1],
    [9.8, 14, -1],
    [-9.8, 14, 1],
    [22, -9.8, 0],
    [38, -9.8, 0],
    [22, 9.8, 0],
    [38, 9.8, 0],
  ];
  const lampSwarmAnchors: Array<{ position: [number, number, number]; count: number; radius: number }> = [];

  for (const [lx, lz, dirX] of streetlampCoords) {
    const pole = new THREE.Mesh(poleGeo, mats.darkMetal);
    pole.position.set(lx, 3.1, lz);
    pole.castShadow = true;
    group.add(pole);
    pole.updateMatrixWorld(true);
    colliders.push({ box: new THREE.Box3().setFromObject(pole), tag: 'streetlamp' });

    const arm = new THREE.Mesh(armGeo, mats.darkMetal);
    const armOffsetX = dirX !== 0 ? dirX * 0.72 : 0;
    const armOffsetZ = dirX === 0 ? (lz > 0 ? -0.72 : 0.72) : 0;
    arm.position.set(lx + armOffsetX, 6.1, lz + armOffsetZ);
    if (dirX === 0) arm.rotation.y = Math.PI * 0.5;
    group.add(arm);

    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffebb8,
        emissive: 0xffd27a,
        emissiveIntensity: 2.5,
        roughness: 0.2,
      })
    );
    streetlampBulbs.push(bulbMat);

    const bx = lx + armOffsetX * 1.45;
    const bz = lz + armOffsetZ * 1.45;
    const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.24), bulbMat);
    bulb.position.set(bx, 5.98, bz);
    group.add(bulb);

    const cone = new THREE.Mesh(coneGeo, glowConeMat);
    cone.position.set(bx, 2.95, bz);
    group.add(cone);
    streetlampCones.push(cone);

    lampSwarmAnchors.push({ position: [bx, 5.5, bz], count: 6, radius: 0.85 });
  }

  // Dedicated key street PointLights at major intersections/plazas (keeps draw cost lean)
  addCeilingLight(0, 6.2, 0, 0xffdca0, 28, 34, 'street');
  addCeilingLight(16, 6.2, -11, 0xffdca0, 20, 26, 'street');
  addCeilingLight(16, 6.2, 11, 0xffdca0, 20, 26, 'street');
  addCeilingLight(-14, 6.2, 12, 0xffdca0, 20, 26, 'street');
  addCeilingLight(38, 6.2, 0, 0xffdca0, 20, 26, 'street');
  addCeilingLight(0, 6.2, -32, 0xffdca0, 20, 26, 'street');

  // 4 Intersection Traffic Lights (alternating N-S & E-W signal phases + crosswalk signals)
  const nsRedMat = redBeaconMat;
  const nsAmberMat = amberSignalMat;
  const nsGreenMat = greenSignalMat;
  const ewRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff2828,
      emissive: 0xff1e1e,
      emissiveIntensity: 3.0,
      roughness: 0.2,
    })
  );
  const ewAmberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffa624,
      emissive: 0xff9818,
      emissiveIntensity: 0.08,
      roughness: 0.25,
    })
  );
  const ewGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x28e868,
      emissive: 0x1fd85c,
      emissiveIntensity: 0.08,
      roughness: 0.25,
    })
  );
  const nsWalkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeaf4ff,
      emissive: 0xd8ecff,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    })
  );
  const ewWalkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff6228,
      emissive: 0xff4818,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    })
  );

  const trafficPoleGeo = new THREE.CylinderGeometry(0.1, 0.13, 5.4, 8);
  const trafficHousingGeo = new THREE.BoxGeometry(0.38, 1.15, 0.36);
  const trafficLensGeo = new THREE.CircleGeometry(0.11, 10);
  const crosswalkBoxGeo = new THREE.BoxGeometry(0.28, 0.3, 0.22);
  const crosswalkFaceGeo = new THREE.PlaneGeometry(0.2, 0.22);

  const trafficCoords: Array<[number, number, number, boolean]> = [
    [10.2, -10.2, 0, true],
    [-10.2, -10.2, Math.PI * 0.5, false],
    [10.2, 10.2, -Math.PI * 0.5, false],
    [-10.2, 10.2, Math.PI, true],
  ];
  for (const [tx, tz, rotY, isNS] of trafficCoords) {
    const tGroup = new THREE.Group();
    tGroup.position.set(tx, 0, tz);
    tGroup.rotation.y = rotY;
    group.add(tGroup);

    const tPole = new THREE.Mesh(trafficPoleGeo, mats.darkMetal);
    tPole.position.y = 2.7;
    tGroup.add(tPole);

    const housing = new THREE.Mesh(trafficHousingGeo, mats.darkMetal);
    housing.position.set(0, 4.8, 0.25);
    tGroup.add(housing);

    const rLens = new THREE.Mesh(trafficLensGeo, isNS ? nsRedMat : ewRedMat);
    rLens.position.set(0, 5.15, 0.44);
    tGroup.add(rLens);
    const aLens = new THREE.Mesh(trafficLensGeo, isNS ? nsAmberMat : ewAmberMat);
    aLens.position.set(0, 4.8, 0.44);
    tGroup.add(aLens);
    const gLens = new THREE.Mesh(trafficLensGeo, isNS ? nsGreenMat : ewGreenMat);
    gLens.position.set(0, 4.45, 0.44);
    tGroup.add(gLens);

    // Pedestrian crosswalk WALK / DON'T WALK signal box
    const cwBox = new THREE.Mesh(crosswalkBoxGeo, mats.darkMetal);
    cwBox.position.set(0, 2.65, 0.2);
    tGroup.add(cwBox);
    const cwFace = new THREE.Mesh(crosswalkFaceGeo, isNS ? nsWalkMat : ewWalkMat);
    cwFace.position.set(0, 2.65, 0.32);
    tGroup.add(cwFace);

    tPole.updateMatrixWorld(true);
    colliders.push({ box: new THREE.Box3().setFromObject(tPole), tag: 'traffic-light' });
  }

  // Parked Vehicles (Police Cruisers with Flashing Lightbars, Sedans, Delivery Vans)
  const policeRedBars: THREE.MeshStandardMaterial[] = [];
  const policeBlueBars: THREE.MeshStandardMaterial[] = [];

  const buildVehicle = (
    x: number,
    z: number,
    rotY: number,
    kind: 'police' | 'sedan_dark' | 'sedan_silver' | 'van' | 'taxi'
  ): void => {
    const vGroup = new THREE.Group();
    vGroup.position.set(x, 0, z);
    vGroup.rotation.y = rotY;
    group.add(vGroup);

    const isVan = kind === 'van';
    const bodyW = isVan ? 2.1 : 1.9;
    const bodyL = isVan ? 5.1 : 4.5;
    const bodyH = isVan ? 1.85 : 0.78;
    const bodyMat =
      kind === 'police'
        ? mats.policeCarPaint
        : kind === 'taxi'
          ? mats.yellowCabPaint
          : kind === 'sedan_dark'
            ? mats.carPaintDark
            : kind === 'sedan_silver'
              ? mats.carPaintSilver
              : mats.vanPaint;

    const lower = new THREE.Mesh(new THREE.BoxGeometry(bodyW, bodyH, bodyL), bodyMat);
    lower.position.y = 0.34 + bodyH * 0.5;
    lower.castShadow = true;
    lower.receiveShadow = true;
    lower.userData.material = 'metal';
    vGroup.add(lower);
    shootableMeshes.push(lower);

    if (!isVan) {
      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(bodyW * 0.88, 0.62, bodyL * 0.52),
        kind === 'police' ? mats.vanPaint : bodyMat
      );
      cabin.position.set(0, 0.34 + bodyH + 0.3, -0.15);
      cabin.castShadow = true;
      cabin.userData.material = 'metal';
      vGroup.add(cabin);
      shootableMeshes.push(cabin);
    }

    // Wheels
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12);
    wheelGeo.rotateZ(Math.PI * 0.5);
    for (const wx of [-bodyW * 0.48, bodyW * 0.48]) {
      for (const wz of [-bodyL * 0.32, bodyL * 0.32]) {
        const w = new THREE.Mesh(wheelGeo, mats.darkMetal);
        w.position.set(wx, 0.34, wz);
        vGroup.add(w);
      }
    }

    // Classic NYC Yellow Cab Roof Medallion Light & Side Checker Trim
    if (kind === 'taxi') {
      const taxiSign = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.18, 0.24), amberSignalMat);
      taxiSign.position.set(0, 1.84, -0.15);
      vGroup.add(taxiSign);
      for (const side of [-1, 1]) {
        const stripe = new THREE.Mesh(
          new THREE.BoxGeometry(0.03, 0.12, bodyL * 0.82),
          mats.darkMetal
        );
        stripe.position.set(side * (bodyW * 0.5 + 0.01), 0.78, 0);
        vGroup.add(stripe);
      }
    }

    // Flashing Red/Blue Police Lightbar
    if (kind === 'police') {
      const rMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xff2424,
          emissive: 0xff1818,
          emissiveIntensity: 3.2,
          roughness: 0.15,
        })
      );
      const bMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x2478ff,
          emissive: 0x186aff,
          emissiveIntensity: 3.2,
          roughness: 0.15,
        })
      );
      policeRedBars.push(rMat);
      policeBlueBars.push(bMat);

      const barR = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.24), rMat);
      barR.position.set(-0.3, 1.82, -0.15);
      vGroup.add(barR);

      const barB = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.24), bMat);
      barB.position.set(0.3, 1.82, -0.15);
      vGroup.add(barB);
    }

    vGroup.updateMatrixWorld(true);
    colliders.push({ box: new THREE.Box3().setFromObject(vGroup), tag: `vehicle-${kind}` });
  };

  // Police Cruisers outside Metro PD Precinct & First National Bank
  buildVehicle(-6.8, 23.5, 0.12, 'police');
  buildVehicle(6.8, 23.5, -0.12, 'police');
  buildVehicle(6.6, -18.5, 0, 'police');
  // Classic Yellow NYC Taxi Cabs parked along Broad St & Harbor Blvd curbs
  buildVehicle(6.4, -36.5, 0, 'taxi');
  buildVehicle(26.0, 6.8, Math.PI * 0.5, 'taxi');
  buildVehicle(-6.6, 17.5, Math.PI, 'taxi');
  // Parked Sedans & Delivery Vans
  buildVehicle(39.8, -16.5, 0, 'sedan_dark');
  buildVehicle(36.2, 22.0, Math.PI * 0.5, 'sedan_silver');
  buildVehicle(16.2, 35.5, 0, 'sedan_dark');
  buildVehicle(47.2, -5.2, 0, 'van');
  buildVehicle(-43.2, 24.5, 0, 'van');

  // Street Props: Dumpsters, Bus Stop Shelter, Newspaper Boxes, Fire Hydrants
  addBox(2.2, 1.35, 1.3, 39.2, 0.675, -28.5, dumpsterMat, { tag: 'dumpster' });
  addBox(2.2, 1.35, 1.3, -38.8, 0.675, 18.5, dumpsterMat, { tag: 'dumpster' });
  addBox(1.3, 1.35, 2.2, 34.5, 0.675, 15.2, dumpsterMat, { tag: 'dumpster' });

  // Bus Stop Shelter on Broad St West Sidewalk (-12.4, 0, 15.5) with illuminated ad panel
  addBox(0.14, 2.6, 3.8, -13.1, 1.3, 15.5, glassClearMat, { tag: 'bus-stop' });
  addBox(1.5, 0.12, 4.0, -12.4, 2.62, 15.5, mats.darkMetal, { collide: false });
  addBox(0.55, 0.48, 2.4, -12.6, 0.24, 15.5, mats.woodBoard, { tag: 'bus-bench' });
  addBox(0.12, 0.42, 2.4, -12.88, 0.68, 15.5, mats.woodBoard, { collide: false });
  // Shelter steel frame posts & glowing transit ad lightbox on south side panel
  for (const bz of [13.65, 17.35]) {
    addBox(0.1, 2.62, 0.1, -13.1, 1.31, bz, mats.darkMetal, { collide: false });
    addBox(0.1, 2.62, 0.1, -11.75, 1.31, bz, mats.darkMetal, { collide: false });
  }
  const busAdTex = trackTex(createBusAdTexture());
  const busAdMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: busAdTex,
      emissiveMap: busAdTex,
      emissive: new THREE.Color(0x9be2ff),
      emissiveIntensity: 1.35,
      roughness: 0.25,
    })
  );
  signMaterials.push(busAdMat);
  addBox(1.22, 2.1, 0.14, -12.42, 1.35, 17.35, mats.darkMetal, { collide: false });
  const adFace = new THREE.Mesh(new THREE.PlaneGeometry(1.06, 1.92), busAdMat);
  adFace.position.set(-12.42, 1.35, 17.44);
  group.add(adFace);

  // Municipal Street-Name Signs ("BROAD ST" & "HARBOR BLVD") at Central Intersection
  const broadSignMat = trackMat(
    new THREE.MeshStandardMaterial({ map: trackTex(createStreetSignTexture('BROAD ST')), roughness: 0.45 })
  );
  const harborSignMat = trackMat(
    new THREE.MeshStandardMaterial({ map: trackTex(createStreetSignTexture('HARBOR BLVD')), roughness: 0.45 })
  );
  const addStreetNameBlade = (x: number, y: number, z: number, rotY: number, mat: THREE.Material): void => {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.34, 0.04), mat);
    blade.position.set(x, y, z);
    blade.rotation.y = rotY;
    group.add(blade);
  };
  addStreetNameBlade(10.2, 4.1, -10.2, 0, broadSignMat);
  addStreetNameBlade(10.2, 3.72, -10.2, Math.PI * 0.5, harborSignMat);
  addStreetNameBlade(-10.2, 4.1, 10.2, Math.PI, broadSignMat);
  addStreetNameBlade(-10.2, 3.72, 10.2, -Math.PI * 0.5, harborSignMat);

  // Sidewalk Steel Protective Bollards (Bank Portico & Metro PD Plaza)
  const bollardGeo = new THREE.CylinderGeometry(0.095, 0.105, 0.88, 10);
  const bollardBandGeo = new THREE.CylinderGeometry(0.102, 0.102, 0.12, 10);
  const bollardCoords: Array<[number, number]> = [
    [19.5, -10.6],
    [22.5, -10.6],
    [29.5, -10.6],
    [32.5, -10.6],
    [-8.5, 26.4],
    [-4.5, 26.4],
    [4.5, 26.4],
    [8.5, 26.4],
  ];
  for (const [bx, bz] of bollardCoords) {
    const b = new THREE.Mesh(bollardGeo, mats.darkMetal);
    b.position.set(bx, 0.44, bz);
    b.castShadow = true;
    group.add(b);
    const band = new THREE.Mesh(bollardBandGeo, yellowLineMat);
    band.position.set(bx, 0.72, bz);
    group.add(band);
  }

  // Urban Metal Trash Bins at Street Corners
  const trashBinGeo = new THREE.CylinderGeometry(0.28, 0.24, 0.82, 10);
  const trashLidGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.08, 10);
  for (const [tbx, tbz] of [
    [11.4, -11.4],
    [11.4, 13.4],
    [-11.4, 13.4],
    [-11.4, -11.4],
    [26.5, 11.4],
  ]) {
    const bin = new THREE.Mesh(trashBinGeo, dumpsterMat);
    bin.position.set(tbx, 0.41, tbz);
    bin.castShadow = true;
    group.add(bin);
    const lid = new THREE.Mesh(trashLidGeo, mats.darkMetal);
    lid.position.set(tbx, 0.84, tbz);
    group.add(lid);
  }

  // Newspaper Boxes
  addBox(0.55, 1.05, 0.5, 11.8, 0.525, 12.2, newsBlueMat, { tag: 'news-box' });
  addBox(0.55, 1.05, 0.5, 12.5, 0.525, 12.2, redHydrantMat, { tag: 'news-box' });
  addBox(0.55, 1.05, 0.5, -11.8, 0.525, -12.2, newsBlueMat, { tag: 'news-box' });

  // Fire Hydrants
  const hydrantGeo = new THREE.CylinderGeometry(0.16, 0.19, 0.72, 10);
  for (const [hx, hz] of [
    [10.4, -12.2],
    [10.4, 12.4],
    [-10.4, 12.4],
    [-10.4, -22.0],
  ]) {
    const h = new THREE.Mesh(hydrantGeo, redHydrantMat);
    h.position.set(hx, 0.36, hz);
    h.castShadow = true;
    group.add(h);
    h.updateMatrixWorld(true);
    colliders.push({ box: new THREE.Box3().setFromObject(h), tag: 'fire-hydrant' });
  }

  // ==========================================================================
  // 11. 14 ANATOMICAL HUMANOID CIVILIAN PEDESTRIANS (BUSY NYC AVENUE SIDEWALKS)
  // ==========================================================================
  const pedestrians: AnimatedPedestrian[] = [];

  const pedProfiles: AnatomicalPedestrianOptions[] = [
    { skinTone: 0xd6a682, shirtColor: 0xd8dce4, pantsColor: 0x1d222b, coatColor: 0x252d3a, hairColor: 0x1f1916, hasCoat: true, heightScale: 1.03 },
    { skinTone: 0x8d5b3e, shirtColor: 0xc2b8a8, pantsColor: 0x262422, coatColor: 0x6b2824, hairColor: 0x121010, hasCoat: true, heightScale: 0.96 },
    { skinTone: 0xe2b898, shirtColor: 0x3b4e3e, pantsColor: 0x2c3038, coatColor: 0x4a5240, hairColor: 0x5c3e26, hasCoat: true, heightScale: 1.01 },
    { skinTone: 0xc68f69, shirtColor: 0xe6e0d4, pantsColor: 0x1b1e24, coatColor: 0x1f2228, hairColor: 0x161414, hasCoat: true, heightScale: 1.06 },
    { skinTone: 0xa6704e, shirtColor: 0xd8c8a8, pantsColor: 0x322b24, coatColor: 0x8a6844, hairColor: 0x1c1714, hasCoat: true, heightScale: 0.94 },
    { skinTone: 0xdfb190, shirtColor: 0x483254, pantsColor: 0x222630, hairColor: 0x3a2618, hasCoat: false, heightScale: 0.98 },
    { skinTone: 0x6c422c, shirtColor: 0x2c4a54, pantsColor: 0x1e2228, coatColor: 0x263a44, hairColor: 0x100e0e, hasCoat: true, heightScale: 1.05 },
    { skinTone: 0xd09c78, shirtColor: 0x8a3a2c, pantsColor: 0x2a2826, coatColor: 0x5c4434, hairColor: 0x483220, hasCoat: true, heightScale: 0.97 },
    { skinTone: 0xe8c2a6, shirtColor: 0x2c384a, pantsColor: 0x20242c, coatColor: 0x363c46, hairColor: 0x6c4e32, hasCoat: true, heightScale: 0.93 },
    { skinTone: 0x9c6848, shirtColor: 0xc8a464, pantsColor: 0x24262b, hairColor: 0x181412, hasCoat: false, heightScale: 1.02 },
    { skinTone: 0xcfa07e, shirtColor: 0x344458, pantsColor: 0x1d2026, coatColor: 0x243448, hairColor: 0x241b16, hasCoat: true, heightScale: 1.04 },
    { skinTone: 0x7a4c34, shirtColor: 0xdcd4c6, pantsColor: 0x282a30, coatColor: 0x6e543a, hairColor: 0x141212, hasCoat: true, heightScale: 0.95 },
    { skinTone: 0xddb08e, shirtColor: 0x642c34, pantsColor: 0x1f222a, hairColor: 0x2e2016, hasCoat: false, heightScale: 0.99 },
    { skinTone: 0xb8825c, shirtColor: 0x364a42, pantsColor: 0x22252c, coatColor: 0x2c343c, hairColor: 0x1a1614, hasCoat: true, heightScale: 1.07 },
  ];

  const pedLoops: Array<Array<[number, number]>> = [
    [[11.2, 14], [11.2, 26], [14.0, 26], [14.0, 14]],
    [[11.2, -14], [11.2, -34], [14.0, -34], [14.0, -14]],
    [[-11.2, -14], [-11.2, -36], [-14.0, -36], [-14.0, -14]],
    [[-11.2, 14], [-11.2, 24], [-15.2, 24], [-15.2, 14]],
    [[16, 11.2], [36, 11.2], [36, 12.8], [16, 12.8]],
    [[-16, 11.2], [-34, 11.2], [-34, 13.2], [-16, 13.2]],
    [[16, -11.2], [38, -11.2], [38, -12.6], [16, -12.6]],
    [[-14.5, -11.2], [-38, -11.2], [-38, -12.6], [-14.5, -12.6]],
    [[38, -8], [38, 8], [41, 8], [41, -8]],
    [[-15.2, -8], [-15.2, 7], [-16.6, 7], [-16.6, -8]],
    // 4 additional NYC avenue strollers (Brownstone north row, Broad St west north, PD plaza, SE avenue)
    [[11.4, -36], [11.4, -50], [13.8, -50], [13.8, -36]],
    [[-11.4, -38], [-11.4, -45.5], [-14.2, -45.5], [-14.2, -38]],
    [[-8.5, 25.2], [8.5, 25.2], [8.5, 26.8], [-8.5, 26.8]],
    [[13.6, 28], [13.6, 44], [15.4, 44], [15.4, 28]],
  ];

  pedLoops.forEach((waypoints, idx) => {
    const rig = buildAnatomicalPedestrian(pedProfiles[idx % pedProfiles.length]);
    rig.root.position.set(waypoints[0][0], 0, waypoints[0][1]);
    group.add(rig.root);

    pedestrians.push({
      root: rig.root,
      rig,
      waypoints,
      currentIdx: 1,
      speed: 1.2 + (idx % 5) * 0.14,
      phase: idx * 1.15,
    });
  });

  activePedestrianPositionsProvider = () =>
    pedestrians.map((p) => [p.root.position.x, 0, p.root.position.z]);

  // ==========================================================================
  // 11B. MULTI-LAYER DESTRUCTIBLE ARCHITECTURE (12 BREACHABLE WALLS)
  //      Drywall, Brick & Rebar-Concrete walls with exposed studs, copper pipes,
  //      hex bolts, screws, and gusset plates across all enterable buildings
  // ==========================================================================
  const destructibleSpecs: DestructibleWallSpec[] = [
    // 1–3: 1900s Brownstone Walk-Up Apartment (interior drywall dividers + breachable south alley brick)
    {
      id: 'brownstone-living-bed',
      position: [27.0, 0, -40.5],
      width: 5.4,
      height: 3.8,
      thickness: 0.24,
      rotationY: Math.PI * 0.5,
      style: 'drywall',
      maxHp: 90,
    },
    {
      id: 'brownstone-foyer-divider',
      position: [20.6, 0, -40.0],
      width: 3.8,
      height: 3.8,
      thickness: 0.22,
      rotationY: Math.PI * 0.5,
      style: 'drywall',
      maxHp: 85,
    },
    {
      id: 'brownstone-alley-brick',
      position: [26.0, 0, -37.0],
      width: 3.4,
      height: 3.4,
      thickness: 0.34,
      rotationY: 0,
      style: 'brick',
      maxHp: 140,
    },
    // 4–6: First National Bank (west/east office drywall partitions + concrete vault west-flank breach!)
    {
      id: 'bank-office-west',
      position: [18.5, 0, -29.8],
      width: 4.2,
      height: 3.6,
      thickness: 0.24,
      rotationY: 0,
      style: 'drywall',
      maxHp: 95,
    },
    {
      id: 'bank-office-east',
      position: [33.5, 0, -29.8],
      width: 4.2,
      height: 3.6,
      thickness: 0.24,
      rotationY: 0,
      style: 'drywall',
      maxHp: 95,
    },
    {
      id: 'bank-vault-flank-concrete',
      position: [21.0, 0, -30.2],
      width: 2.8,
      height: 3.8,
      thickness: 0.38,
      rotationY: Math.PI * 0.5,
      style: 'concrete',
      maxHp: 185,
    },
    // 7–8: 24/7 Bodega back-office drywall & south storage brick wall
    {
      id: 'bodega-backoffice-drywall',
      position: [28.4, 0, 16.8],
      width: 4.4,
      height: 3.5,
      thickness: 0.24,
      rotationY: 0,
      style: 'drywall',
      maxHp: 90,
    },
    {
      id: 'bodega-storage-brick',
      position: [28.4, 0, 27.4],
      width: 4.4,
      height: 3.5,
      thickness: 0.28,
      rotationY: 0,
      style: 'brick',
      maxHp: 135,
    },
    // 9–10: Alley Drug House interior stash divider & NW brick baffle
    {
      id: 'drughouse-stash-drywall',
      position: [-25.8, 0, 29.2],
      width: 3.6,
      height: 3.4,
      thickness: 0.24,
      rotationY: Math.PI * 0.5,
      style: 'drywall',
      maxHp: 85,
    },
    {
      id: 'drughouse-nw-brick',
      position: [-32.4, 0, 18.8],
      width: 3.8,
      height: 3.4,
      thickness: 0.28,
      rotationY: 0,
      style: 'brick',
      maxHp: 130,
    },
    // 11: Enterprise Hub executive loft drywall partition
    {
      id: 'enterprise-loft-drywall',
      position: [-29.2, 0, -5.8],
      width: 4.4,
      height: 3.8,
      thickness: 0.24,
      rotationY: Math.PI * 0.5,
      style: 'drywall',
      maxHp: 95,
    },
    // 12: Gunsmith // Armory backroom brick partition
    {
      id: 'gunsmith-backroom-brick',
      position: [22.4, 0, 41.2],
      width: 3.6,
      height: 3.4,
      thickness: 0.28,
      rotationY: 0,
      style: 'brick',
      maxHp: 135,
    },
  ];

  const destructibles = createDestructibleWallSystem(destructibleSpecs);
  group.add(destructibles.group);
  shootableMeshes.push(...destructibles.shootableMeshes);
  colliders.push(...destructibles.colliders);

  // Reusable raycaster for mapping bullet impact points onto destructible wall panels
  const destructibleRaycaster = new THREE.Raycaster();
  const destructibleRayOrigin = new THREE.Vector3();
  const destructibleRayDir = new THREE.Vector3();

  // ==========================================================================
  // 11C. EARTH TERRAIN & DISTANT MOUNTAIN RANGE HORIZON
  // ==========================================================================
  const horizon = createWorldHorizon({
    innerRadius: 68,
    outerRadius: 380,
    mountainHeight: 46,
    preset: initialPreset,
  });
  group.add(horizon.group);

  // ==========================================================================
  // 12. ATMOSPHERIC LIFE (DUST, ALLEY MIST, MOTHS, PIGEONS, RATS, PLANTERS)
  // ==========================================================================
  const life = createAtmosphericLife({
    bounds: { minX: -52, maxX: 52, minY: 0.2, maxY: 12, minZ: -52, maxZ: 52 },
    dustCount: 220,
    pollenCount: 95,
    mistZones: [
      { position: [-28, 0.4, 13], radius: 7.5, count: 10, color: 0xb8c6d4 },
      { position: [42, 0.4, 0], radius: 8.0, count: 10, color: 0xb4c2d0 },
      { position: [-30, 0.4, -22], radius: 9.0, count: 12, color: 0x9cb0c4 },
    ],
    lampSwarms: lampSwarmAnchors,
    birdPerches: [
      { position: [26, 7.6, -13.2], roamRadius: 14, circleHeight: 11 },
      { position: [0, 6.8, 28.0], roamRadius: 13, circleHeight: 10 },
      { position: [-18, 8.4, -2.0], roamRadius: 15, circleHeight: 12 },
      { position: [24, 5.1, 14.0], roamRadius: 12, circleHeight: 9.5 },
      { position: [-32, 5.0, -14.0], roamRadius: 14, circleHeight: 10.5 },
    ],
    critterRuns: [
      { start: [-38, 0, 14.5], end: [-20, 0, 14.5] },
      { start: [38, 0, -32], end: [38, 0, -16] },
      { start: [46, 0, 16], end: [46, 0, 32] },
    ],
    foliage: [
      { position: [13.2, 0, -12.6], kind: 'shrub', scale: 1.05 },
      { position: [13.2, 0, 12.6], kind: 'shrub', scale: 1.0 },
      { position: [-15.2, 0, -8.5], kind: 'palm', scale: 0.95 },
      { position: [-15.2, 0, 6.5], kind: 'palm', scale: 0.95 },
      { position: [-37.5, 0, 14.8], kind: 'weed', scale: 1.15 },
      { position: [-20.5, 0, 33.2], kind: 'weed', scale: 1.1 },
      { position: [38.2, 0, 32.5], kind: 'weed', scale: 1.05 },
      { position: [49.5, 0, -28.0], kind: 'weed', scale: 1.0 },
      { position: [-48.0, 0, -36.0], kind: 'shrub', scale: 1.1 },
    ],
  });
  group.add(life.group);

  // ==========================================================================
  // 13. 14 REACTIVE HINGED STEEL SILHOUETTE TARGETS
  // ==========================================================================
  const targets = new Map<string, SteelTargetEntity>();
  const targetList: SteelTargetEntity[] = [];

  const torsoGeo = new THREE.BoxGeometry(0.46, 0.62, 0.028);
  const headGeo = new THREE.BoxGeometry(0.2, 0.22, 0.028);
  const postGeo = new THREE.BoxGeometry(0.065, 0.92, 0.04);
  const baseCrossGeo = new THREE.BoxGeometry(0.56, 0.05, 0.52);

  const targetPlacements: Array<{ x: number; z: number; yaw: number }> = [
    { x: 0, z: -6.5, yaw: 0 }, // 1. Central Intersection North
    { x: 18, z: -2, yaw: -Math.PI * 0.5 }, // 2. Harbor Blvd East
    { x: 26, z: -17.5, yaw: 0 }, // 3. Bank Lobby Entrance
    { x: 26, z: -29.2, yaw: 0 }, // 4. Bank Vault Approach
    { x: 24, z: 18.0, yaw: -0.3 }, // 5. 24/7 Store North Aisle
    { x: 24, z: 26.5, yaw: -0.5 }, // 6. 24/7 Store South Aisle
    { x: -28, z: 20.0, yaw: 0.15 }, // 7. Drug House North Interior
    { x: -25, z: 26.5, yaw: -0.3 }, // 8. Drug House East Flank
    { x: -4.5, z: 33.5, yaw: 0.2 }, // 9. Metro PD Precinct West
    { x: 4.5, z: 33.5, yaw: -0.2 }, // 10. Metro PD Precinct East
    { x: -24, z: -24, yaw: Math.PI * 0.5 }, // 11. Prison Yard Center
    { x: -36, z: -31.5, yaw: 0 }, // 12. Prison Cellblock Entrance
    { x: -26, z: -5.5, yaw: 0.25 }, // 13. Enterprise Hub Lobby
    { x: 42, z: 4.5, yaw: -Math.PI * 0.5 }, // 14. East Alley Drop
  ];

  targetPlacements.forEach((tp, idx) => {
    const id = `city-target-${idx + 1}`;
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
  // 14. BULLET DECALS & IMPACT SPARK POOL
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

      p.mat.color.setHex(
        isSteel
          ? Math.random() > 0.3
            ? 0xffbb44
            : 0xfff0b0
          : Math.random() > 0.4
            ? 0xa39d92
            : 0x6f6c66
      );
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
  // 15. 16 TACTICAL OPEN-WORLD ENEMY SPAWNS (2 PRISON GUARDS + 2 INMATES + 12 CITY PATROLS)
  // ==========================================================================
  const enemySpawns: EnemySpawnSpec[] = [
    {
      id: 'city-prison-guard-1',
      position: [-23.5, 0, -24.0],
      patrol: [
        [-23.5, 0, -24.0],
        [-23.5, 0, -19.0],
        [-30.5, 0, -22.0],
      ],
      zone: 'prison_guard',
    },
    {
      id: 'city-prison-guard-2',
      position: [-26.5, 0, -34.0],
      patrol: [
        [-26.5, 0, -34.0],
        [-26.5, 0, -25.0],
        [-34.5, 0, -25.0],
      ],
      zone: 'prison_guard',
    },
    {
      id: 'city-prison-inmate-1',
      position: [-34.0, 0, -24.5],
      patrol: [
        [-34.0, 0, -24.5],
        [-37.5, 0, -22.5],
        [-31.0, 0, -19.5],
      ],
      zone: 'prison_inmate',
    },
    {
      id: 'city-prison-inmate-2',
      position: [-36.0, 0, -33.0],
      patrol: [
        [-36.0, 0, -33.0],
        [-36.0, 0, -27.0],
        [-31.5, 0, -26.5],
      ],
      zone: 'prison_inmate',
    },
    {
      id: 'city-bank-lobby',
      position: [26.0, 0, -17.0],
      patrol: [
        [26.0, 0, -17.0],
        [26.0, 0, -24.0],
        [20.0, 0, -17.0],
      ],
      zone: 'First National Bank Lobby',
    },
    {
      id: 'city-bank-vault',
      position: [26.0, 0, -29.0],
      patrol: [
        [26.0, 0, -29.0],
        [26.0, 0, -24.0],
        [32.0, 0, -24.0],
      ],
      zone: 'First National Bank Vault',
    },
    {
      id: 'city-store-interior',
      position: [24.0, 0, 22.0],
      patrol: [
        [24.0, 0, 22.0],
        [24.0, 0, 17.0],
        [24.0, 0, 27.0],
      ],
      zone: '24/7 Corner Store',
    },
    {
      id: 'city-drughouse-guard',
      position: [-28.0, 0, 22.5],
      patrol: [
        [-28.0, 0, 22.5],
        [-24.0, 0, 22.5],
        [-28.0, 0, 26.0],
      ],
      zone: 'Alley Drug House',
    },
    {
      id: 'city-drughouse-alley',
      position: [-28.0, 0, 12.5],
      patrol: [
        [-28.0, 0, 12.5],
        [-16.0, 0, 12.5],
        [-36.0, 0, 12.5],
      ],
      zone: 'SW Alley Approach',
    },
    {
      id: 'city-pd-plaza',
      position: [0.0, 0, 24.5],
      patrol: [
        [0.0, 0, 24.5],
        [-3.5, 0, 22.0],
        [3.5, 0, 22.0],
      ],
      zone: 'Metro PD Plaza',
    },
    {
      id: 'city-pd-lobby',
      position: [0.0, 0, 34.0],
      patrol: [
        [0.0, 0, 34.0],
        [-6.0, 0, 34.0],
        [6.0, 0, 34.0],
      ],
      zone: 'Metro PD Precinct',
    },
    {
      id: 'city-corp-lobby',
      position: [-26.0, 0, -2.0],
      patrol: [
        [-26.0, 0, -2.0],
        [-22.0, 0, -2.0],
        [-26.0, 0, 4.0],
      ],
      zone: 'Enterprise Hub Plaza',
    },
    {
      id: 'city-broad-north',
      position: [-3.5, 0, -22.0],
      patrol: [
        [-3.5, 0, -22.0],
        [-3.5, 0, -38.0],
        [3.5, 0, -28.0],
      ],
      zone: 'Broad St North',
    },
    {
      id: 'city-intersection',
      position: [4.5, 0, -4.5],
      patrol: [
        [4.5, 0, -4.5],
        [-4.5, 0, -4.5],
        [4.5, 0, 4.5],
      ],
      zone: 'Central Intersection',
    },
    {
      id: 'city-harbor-east',
      position: [26.0, 0, 3.5],
      patrol: [
        [26.0, 0, 3.5],
        [14.0, 0, 3.5],
        [38.0, 0, -3.5],
      ],
      zone: 'Harbor Blvd East',
    },
    {
      id: 'city-alley-drop',
      position: [42.0, 0, 4.0],
      patrol: [
        [42.0, 0, 4.0],
        [42.0, 0, -8.0],
        [42.0, 0, 14.0],
      ],
      zone: 'East Alley Laundering Drop',
    },
  ];

  // ==========================================================================
  // 16. LIGHTING PRESET CONTROLLER (OVERCAST CQB / NIGHT RAID / HARSH SUN)
  // ==========================================================================
  let currentPreset: BodycamSettings['lightingPreset'] = initialPreset;
  let signBaseEmissive = 1.75;

  const setLightingPreset = (preset: BodycamSettings['lightingPreset']): void => {
    currentPreset = preset;

    if (preset === 'overcast_cqb') {
      fog.color.setHex(0x28323d);
      fog.density = 0.0105;
      scene.background = new THREE.Color(0x3a4856);

      sunLight.color.setHex(0xdce7f2);
      sunLight.intensity = 2.4;
      hemiLight.color.setHex(0x9ab0c7);
      hemiLight.groundColor.setHex(0x26282b);
      hemiLight.intensity = 0.72;

      mats.storefrontGlass.emissiveIntensity = 0.72;
      glowConeMat.opacity = 0.075;
      steamMat.opacity = 0.17;
      signBaseEmissive = 1.75;
      for (const sm of signMaterials) sm.emissiveIntensity = signBaseEmissive;
      for (const b of streetlampBulbs) b.emissiveIntensity = 2.4;

      for (const f of fixtures) {
        f.light.intensity = f.baseIntensity * 1.0;
        f.bulbMat.emissiveIntensity = 2.2;
      }
    } else if (preset === 'night_raid') {
      fog.color.setHex(0x060a10);
      fog.density = 0.0175;
      scene.background = new THREE.Color(0x060b14);

      sunLight.color.setHex(0x4b70a8);
      sunLight.intensity = 0.45;
      hemiLight.color.setHex(0x1a2840);
      hemiLight.groundColor.setHex(0x080a0d);
      hemiLight.intensity = 0.22;

      mats.storefrontGlass.emissiveIntensity = 1.35;
      glowConeMat.opacity = 0.145;
      steamMat.opacity = 0.22;
      signBaseEmissive = 2.8;
      for (const sm of signMaterials) sm.emissiveIntensity = signBaseEmissive;
      for (const b of streetlampBulbs) b.emissiveIntensity = 3.4;

      for (const f of fixtures) {
        const scale = f.zone === 'street' || f.zone === 'prison' ? 1.2 : 0.75;
        f.light.intensity = f.baseIntensity * scale;
        f.bulbMat.emissiveIntensity = 2.8;
      }
    } else {
      // harsh_sun
      fog.color.setHex(0x9fb5c9);
      fog.density = 0.0065;
      scene.background = new THREE.Color(0x8fb4d6);

      sunLight.color.setHex(0xfff1d4);
      sunLight.intensity = 4.6;
      hemiLight.color.setHex(0xdbe8f5);
      hemiLight.groundColor.setHex(0x3a352c);
      hemiLight.intensity = 0.85;

      mats.storefrontGlass.emissiveIntensity = 0.25;
      glowConeMat.opacity = 0.0;
      steamMat.opacity = 0.08;
      signBaseEmissive = 0.9;
      for (const sm of signMaterials) sm.emissiveIntensity = signBaseEmissive;
      for (const b of streetlampBulbs) b.emissiveIntensity = 0.4;

      for (const f of fixtures) {
        const scale = f.zone === 'street' ? 0.25 : 0.65;
        f.light.intensity = f.baseIntensity * scale;
        f.bulbMat.emissiveIntensity = f.zone === 'street' ? 0.5 : 1.3;
      }
    }

    for (const cone of streetlampCones) {
      cone.visible = preset !== 'harsh_sun';
    }
    life.setLightingMood(preset);
    horizon.setLightingPreset(preset);
  };

  // ==========================================================================
  // 17. LEVEL CONTEXT ASSEMBLY & CLEAN DISPOSE
  // ==========================================================================
  const levelContext: LevelContext = {
    mapId: 'city',
    group,
    colliders,
    shootableMeshes,
    spawnPosition: new THREE.Vector3(...CITY_LANDMARKS.playerSpawn),
    spawnYaw: 0,
    targetsHitCount: 0,
    totalTargets: targetList.length,
    enemySpawns,

    update(dt: number, elapsed: number): void {
      const clampedDt = Math.min(dt, 0.05);

      // 1. Flickering alley lights + flashing police cruiser red/blue lightbars
      for (const f of fixtures) {
        if (!f.flicker) continue;
        const t = elapsed + f.phaseOffset;
        const dip = Math.sin(t * 2.5 + Math.sin(t * 6.4)) > 0.86 ? 0.26 : 1.0;
        const hum = 0.94 + Math.sin(t * 32.0) * 0.06;
        const presetScale =
          currentPreset === 'night_raid' ? 0.85 : currentPreset === 'harsh_sun' ? 0.65 : 1.0;
        f.light.intensity = f.baseIntensity * presetScale * dip * hum;
        f.bulbMat.emissiveIntensity = 2.2 * dip * hum;
      }

      const strobePhase = Math.floor(elapsed * 6.5) % 2 === 0;
      for (const rMat of policeRedBars) {
        rMat.emissiveIntensity = strobePhase ? 4.2 : 0.35;
      }
      for (const bMat of policeBlueBars) {
        bMat.emissiveIntensity = strobePhase ? 0.35 : 4.2;
      }

      // 1b. Alternating N-S / E-W intersection traffic & pedestrian crosswalk signals (18s cycle)
      const sigBright =
        currentPreset === 'night_raid' ? 3.2 : currentPreset === 'harsh_sun' ? 1.25 : 2.3;
      const sigDim = 0.08;
      const cycle = elapsed % 18.0;
      const walkBlink = Math.floor(elapsed * 3.2) % 2 === 0;
      if (cycle < 6.5) {
        // N-S Green, E-W Red
        nsGreenMat.emissiveIntensity = sigBright;
        nsAmberMat.emissiveIntensity = sigDim;
        nsRedMat.emissiveIntensity = sigDim;
        ewGreenMat.emissiveIntensity = sigDim;
        ewAmberMat.emissiveIntensity = sigDim;
        ewRedMat.emissiveIntensity = sigBright;
        nsWalkMat.color.setHex(0xeaf4ff);
        nsWalkMat.emissive.setHex(0xd8ecff);
        nsWalkMat.emissiveIntensity = sigBright * 0.72;
        ewWalkMat.color.setHex(0xff5220);
        ewWalkMat.emissive.setHex(0xff3c14);
        ewWalkMat.emissiveIntensity = sigBright * 0.65;
      } else if (cycle < 8.5) {
        // N-S Amber (flashing crosswalk), E-W Red
        nsGreenMat.emissiveIntensity = sigDim;
        nsAmberMat.emissiveIntensity = sigBright;
        nsRedMat.emissiveIntensity = sigDim;
        ewGreenMat.emissiveIntensity = sigDim;
        ewAmberMat.emissiveIntensity = sigDim;
        ewRedMat.emissiveIntensity = sigBright;
        nsWalkMat.color.setHex(0xff6228);
        nsWalkMat.emissive.setHex(0xff4818);
        nsWalkMat.emissiveIntensity = walkBlink ? sigBright * 0.78 : sigDim;
        ewWalkMat.color.setHex(0xff5220);
        ewWalkMat.emissive.setHex(0xff3c14);
        ewWalkMat.emissiveIntensity = sigBright * 0.65;
      } else if (cycle < 9.0) {
        // All-red intersection clearance
        nsGreenMat.emissiveIntensity = sigDim;
        nsAmberMat.emissiveIntensity = sigDim;
        nsRedMat.emissiveIntensity = sigBright;
        ewGreenMat.emissiveIntensity = sigDim;
        ewAmberMat.emissiveIntensity = sigDim;
        ewRedMat.emissiveIntensity = sigBright;
        nsWalkMat.color.setHex(0xff5220);
        nsWalkMat.emissive.setHex(0xff3c14);
        nsWalkMat.emissiveIntensity = sigBright * 0.65;
        ewWalkMat.color.setHex(0xff5220);
        ewWalkMat.emissive.setHex(0xff3c14);
        ewWalkMat.emissiveIntensity = sigBright * 0.65;
      } else if (cycle < 15.5) {
        // E-W Green, N-S Red
        nsGreenMat.emissiveIntensity = sigDim;
        nsAmberMat.emissiveIntensity = sigDim;
        nsRedMat.emissiveIntensity = sigBright;
        ewGreenMat.emissiveIntensity = sigBright;
        ewAmberMat.emissiveIntensity = sigDim;
        ewRedMat.emissiveIntensity = sigDim;
        nsWalkMat.color.setHex(0xff5220);
        nsWalkMat.emissive.setHex(0xff3c14);
        nsWalkMat.emissiveIntensity = sigBright * 0.65;
        ewWalkMat.color.setHex(0xeaf4ff);
        ewWalkMat.emissive.setHex(0xd8ecff);
        ewWalkMat.emissiveIntensity = sigBright * 0.72;
      } else if (cycle < 17.5) {
        // E-W Amber (flashing crosswalk), N-S Red
        nsGreenMat.emissiveIntensity = sigDim;
        nsAmberMat.emissiveIntensity = sigDim;
        nsRedMat.emissiveIntensity = sigBright;
        ewGreenMat.emissiveIntensity = sigDim;
        ewAmberMat.emissiveIntensity = sigBright;
        ewRedMat.emissiveIntensity = sigDim;
        nsWalkMat.color.setHex(0xff5220);
        nsWalkMat.emissive.setHex(0xff3c14);
        nsWalkMat.emissiveIntensity = sigBright * 0.65;
        ewWalkMat.color.setHex(0xff6228);
        ewWalkMat.emissive.setHex(0xff4818);
        ewWalkMat.emissiveIntensity = walkBlink ? sigBright * 0.78 : sigDim;
      } else {
        // All-red intersection clearance
        nsGreenMat.emissiveIntensity = sigDim;
        nsAmberMat.emissiveIntensity = sigDim;
        nsRedMat.emissiveIntensity = sigBright;
        ewGreenMat.emissiveIntensity = sigDim;
        ewAmberMat.emissiveIntensity = sigDim;
        ewRedMat.emissiveIntensity = sigBright;
        nsWalkMat.color.setHex(0xff5220);
        nsWalkMat.emissive.setHex(0xff3c14);
        nsWalkMat.emissiveIntensity = sigBright * 0.65;
        ewWalkMat.color.setHex(0xff5220);
        ewWalkMat.emissive.setHex(0xff3c14);
        ewWalkMat.emissiveIntensity = sigBright * 0.65;
      }

      // 1c. Subtle neon tube micro-flicker on "24/7 MART" & "GUNSMITH // ARMORY" signs
      if (martSignMat) {
        const mDip = Math.sin(elapsed * 3.1 + Math.sin(elapsed * 7.7)) > 0.91 ? 0.56 : 1.0;
        const mHum = 0.96 + Math.sin(elapsed * 43.0) * 0.04;
        martSignMat.emissiveIntensity = signBaseEmissive * mDip * mHum;
      }
      if (gunsmithSignMat) {
        const gDip = Math.sin(elapsed * 2.3 + 1.9 + Math.sin(elapsed * 5.9)) > 0.93 ? 0.62 : 1.0;
        const gHum = 0.97 + Math.sin(elapsed * 37.0 + 1.1) * 0.03;
        gunsmithSignMat.emissiveIntensity = signBaseEmissive * gDip * gHum;
      }

      // 1d. Faint rising manhole steam wisps along Broad St & Harbor Blvd
      for (let i = 0; i < steamTotal; i++) {
        let age = steamAge[i] + clampedDt;
        const lifeSpan = steamLife[i];
        if (age >= lifeSpan) {
          age -= lifeSpan;
        }
        steamAge[i] = age;
        const frac = age / lifeSpan;
        const ph = steamPhase[i];
        const i3 = i * 3;
        const drift = frac * frac * 0.65;
        steamPositions[i3] = steamOriginX[i] + Math.sin(elapsed * 1.1 + ph) * (0.14 + frac * 0.28) + drift;
        steamPositions[i3 + 1] = 0.06 + frac * 2.35;
        steamPositions[i3 + 2] = steamOriginZ[i] + Math.cos(elapsed * 0.9 + ph * 1.3) * (0.12 + frac * 0.24) + drift * 0.4;
        const fade = Math.min(1, frac * 4.5) * (1 - frac * frac);
        steamColors[i3] = 0.78 * fade;
        steamColors[i3 + 1] = 0.84 * fade;
        steamColors[i3 + 2] = 0.9 * fade;
      }
      steamPosAttr.needsUpdate = true;
      steamColAttr.needsUpdate = true;

      // 2. Ambient walking anatomical humanoid pedestrians along NYC sidewalks
      for (const ped of pedestrians) {
        const [tx, tz] = ped.waypoints[ped.currentIdx];
        const dx = tx - ped.root.position.x;
        const dz = tz - ped.root.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.25) {
          ped.currentIdx = (ped.currentIdx + 1) % ped.waypoints.length;
        } else {
          const step = Math.min(dist, ped.speed * clampedDt);
          ped.root.position.x += (dx / dist) * step;
          ped.root.position.z += (dz / dist) * step;
          ped.root.rotation.y = Math.atan2(dx, dz);
        }
        ped.rig.updateStride(clampedDt, ped.speed, ped.phase);
      }

      // 3. Atmospheric particles, lamp moths, perched pigeons, alley rats & planters
      life.update(dt, elapsed);

      // 3b. Multi-layer destructible wall debris & dust clouds
      destructibles.update(clampedDt);

      // 4. Spring-hinge reactive steel targets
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

      // 5. Bullet impact sparks & debris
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

      life.startleNear(hit.point, 22);
      spawnImpactBurst(hit.point, hit.normal, hit.isSteelTarget);

      // Forward bullet impacts on destructible multi-layer walls to crack/shatter outer skins
      if (!hit.isSteelTarget && destructibles.shootableMeshes.length > 0) {
        destructibleRayDir.copy(hit.normal).normalize().negate();
        destructibleRayOrigin.copy(hit.point).addScaledVector(hit.normal, 0.22);
        destructibleRaycaster.set(destructibleRayOrigin, destructibleRayDir);
        destructibleRaycaster.near = 0;
        destructibleRaycaster.far = 0.65;
        const dHits = destructibleRaycaster.intersectObjects(destructibles.shootableMeshes, false);
        if (dHits.length > 0) {
          destructibles.registerBulletHit(dHits[0].object, hit.point, 26);
        }
      }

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

    registerBlastDamage(origin: THREE.Vector3, radius: number, power: number): void {
      life.startleNear(origin, Math.max(24, radius * 3.5));
      destructibles.registerBlast(origin, radius, power, colliders);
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
      activePedestrianPositionsProvider = null;

      for (const ped of pedestrians) {
        group.remove(ped.root);
        ped.rig.dispose();
      }
      pedestrians.length = 0;

      group.remove(destructibles.group);
      destructibles.dispose();

      group.remove(horizon.group);
      horizon.dispose();

      group.remove(life.group);
      life.dispose();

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
    life.group,
    steamPoints,
    destructibles.group,
  ]);
  for (const ped of pedestrians) dynamicObjects.add(ped.root);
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
