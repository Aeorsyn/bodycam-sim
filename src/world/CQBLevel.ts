import * as THREE from 'three';
import type { BodycamSettings, ColliderBox, LevelContext, TargetHitResult } from '../types/bodycam';
import { createProceduralMaterialLibrary, type ProceduralMaterialLibrary } from './ProceduralTextures';

// ============================================================================
// Geometry & Texture Helpers
// ============================================================================

/**
 * Creates a BoxGeometry whose per-face UVs are scaled by actual world dimensions
 * so tiled textures maintain uniform texel density across walls of any size.
 */
function createTiledBox(w: number, h: number, d: number, tileSize = 2.6): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  // BoxGeometry face order: +X (d,h), -X (d,h), +Y (w,d), -Y (w,d), +Z (w,h), -Z (w,h)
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

/** Procedural 256x256 radial bullet hole decal texture (chipped crater + powder scorch + radial cracks) */
function createBulletHoleTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Deterministic PRNG for consistent crisp crater detail
  let s = 0x7b31a5;
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  // 1. Outer dusty concrete powder / spall halo
  const dust = ctx.createRadialGradient(cx, cy, 18, cx, cy, 118);
  dust.addColorStop(0, 'rgba(14, 14, 14, 0.96)');
  dust.addColorStop(0.28, 'rgba(32, 31, 29, 0.88)');
  dust.addColorStop(0.46, 'rgba(138, 134, 126, 0.62)');
  dust.addColorStop(0.68, 'rgba(105, 102, 96, 0.24)');
  dust.addColorStop(1, 'rgba(80, 78, 74, 0)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 0, size, size);

  // 2. Irregular chipped concrete spall ring (jagged polygon)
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

  // 3. Dark gunpowder scorch smudge slightly off-center
  const scorch = ctx.createRadialGradient(cx, cy, 8, cx, cy, 48);
  scorch.addColorStop(0, 'rgba(8, 8, 9, 0.96)');
  scorch.addColorStop(0.5, 'rgba(18, 18, 19, 0.78)');
  scorch.addColorStop(1, 'rgba(18, 18, 19, 0)');
  ctx.fillStyle = scorch;
  ctx.beginPath();
  ctx.arc(cx, cy, 48, 0, Math.PI * 2);
  ctx.fill();

  // 4. Branched hairline radial cracks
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
      if (k === 1 && rnd() > 0.45) {
        const bAng = ang + (rnd() > 0.5 ? 0.55 : -0.55);
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(bAng) * (12 + rnd() * 14), y + Math.sin(bAng) * (12 + rnd() * 14));
        ctx.moveTo(x, y);
      }
    }
    ctx.stroke();
  }

  // 5. Fine concrete chip flecks around rim
  for (let i = 0; i < 65; i++) {
    const a = rnd() * Math.PI * 2;
    const dist = 26 + rnd() * 68;
    const px = cx + Math.cos(a) * dist;
    const py = cy + Math.sin(a) * dist;
    const sz = 1.2 + rnd() * 2.8;
    ctx.fillStyle =
      rnd() > 0.45
        ? `rgba(175, 170, 160, ${(0.22 + rnd() * 0.38).toFixed(2)})`
        : `rgba(20, 20, 18, ${(0.35 + rnd() * 0.4).toFixed(2)})`;
    ctx.fillRect(px, py, sz, sz);
  }

  // 6. Deep black jagged entry core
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

/** Soft volumetric light shaft gradient texture with subtle boarded-window slats */
function createSunbeamTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Vertical fade (bright at top window, fades softly toward floor)
  const vGrad = ctx.createLinearGradient(0, 0, 0, 256);
  vGrad.addColorStop(0, 'rgba(255, 255, 255, 0.0)');
  vGrad.addColorStop(0.08, 'rgba(255, 255, 255, 0.85)');
  vGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.32)');
  vGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 256, 256);

  // Soft horizontal edge falloff using destination-in
  ctx.globalCompositeOperation = 'destination-in';
  const hGrad = ctx.createLinearGradient(0, 0, 256, 0);
  hGrad.addColorStop(0.0, 'rgba(255,255,255,0)');
  hGrad.addColorStop(0.2, 'rgba(255,255,255,0.9)');
  hGrad.addColorStop(0.38, 'rgba(255,255,255,0.45)');
  hGrad.addColorStop(0.52, 'rgba(255,255,255,1.0)');
  hGrad.addColorStop(0.72, 'rgba(255,255,255,0.5)');
  hGrad.addColorStop(0.84, 'rgba(255,255,255,0.85)');
  hGrad.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft circular dust mote / spark particle texture */
function createSoftParticleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.55)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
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

interface FluorescentFixture {
  light: THREE.PointLight;
  tubeMat: THREE.MeshStandardMaterial;
  flickerMode: 'none' | 'subtle' | 'erratic';
  phaseOffset: number;
  keepInNightRaid: boolean;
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
// Main Level Builder
// ============================================================================

export function createCQBLevel(scene: THREE.Scene): LevelContext {
  const group = new THREE.Group();
  group.name = 'CQBLevel';
  scene.add(group);

  const colliders: ColliderBox[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const mats: ProceduralMaterialLibrary = createProceduralMaterialLibrary();

  const CEIL_H = 4.2;

  // Helper to add a solid architectural box with UV scaling, shadow flags, and optional AABB collider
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
      rotZ?: number;
    }
  ): THREE.Mesh => {
    const tileSize = options?.tileSize ?? 2.6;
    const mesh = new THREE.Mesh(createTiledBox(w, h, d, tileSize), material);
    mesh.position.set(x, y, z);
    if (options?.rotY) mesh.rotation.y = options.rotY;
    if (options?.rotZ) mesh.rotation.z = options.rotZ;
    mesh.castShadow = options?.castShadow ?? true;
    mesh.receiveShadow = options?.receiveShadow ?? true;
    mesh.userData.material =
      material === mats.woodCrate
        ? 'wood'
        : material === mats.rustedMetal
          ? 'metal sheet'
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

  /** Helper to build a wall segment along X (at fixed Z) from x1 to x2, y1 to y2 */
  const addWallX = (
    x1: number,
    x2: number,
    z: number,
    thickness: number,
    y1: number,
    y2: number,
    material: THREE.Material,
    tileSize = 2.6,
    tag = 'wall'
  ): THREE.Mesh => {
    const w = Math.abs(x2 - x1);
    const h = Math.abs(y2 - y1);
    return addBox(w, h, thickness, (x1 + x2) * 0.5, (y1 + y2) * 0.5, z, material, {
      tileSize,
      tag,
    });
  };

  /** Helper to build a wall segment along Z (at fixed X) from z1 to z2, y1 to y2 */
  const addWallZ = (
    z1: number,
    z2: number,
    x: number,
    thickness: number,
    y1: number,
    y2: number,
    material: THREE.Material,
    tileSize = 2.6,
    tag = 'wall'
  ): THREE.Mesh => {
    const d = Math.abs(z2 - z1);
    const h = Math.abs(y2 - y1);
    return addBox(thickness, h, d, x, (y1 + y2) * 0.5, (z1 + z2) * 0.5, material, {
      tileSize,
      tag,
    });
  };

  // ==========================================================================
  // 1. FLOOR & CEILING (36m x 28m: X -18..+18, Z -14..+14)
  // ==========================================================================
  addBox(36.4, 0.2, 28.4, 0, -0.1, 0, mats.concreteFloor, {
    tileSize: 3.2,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'floor',
  });

  addBox(36.4, 0.26, 28.4, 0, CEIL_H + 0.13, 0, mats.ceilingConcrete, {
    tileSize: 3.4,
    collide: false,
    castShadow: true,
    receiveShadow: true,
    tag: 'ceiling',
  });

  // Overhead exposed steel I-beam roof girders spanning X across Central Bay
  for (const gz of [4.2, -1.5, -7.2, -11.8]) {
    // Central steel web
    addBox(17.2, 0.28, 0.10, -1.0, CEIL_H - 0.14, gz, mats.darkSteel, {
      tileSize: 1.8,
      collide: false,
      shootable: true,
      castShadow: true,
      receiveShadow: true,
    });
    // Lower flange plate
    addBox(17.2, 0.035, 0.30, -1.0, CEIL_H - 0.27, gz, mats.darkSteel, {
      tileSize: 1.8,
      collide: false,
      shootable: false,
      castShadow: true,
      receiveShadow: true,
    });
    // Upper ceiling flange plate
    addBox(17.2, 0.035, 0.30, -1.0, CEIL_H - 0.02, gz, mats.darkSteel, {
      tileSize: 1.8,
      collide: false,
      shootable: false,
      castShadow: false,
      receiveShadow: true,
    });
  }

  // ==========================================================================
  // 2. EXTERIOR PERIMETER WALLS + BOARDED CLERESTORY WINDOWS
  // ==========================================================================
  const EXT_T = 0.36;

  // South exterior wall (Z = +14.0)
  addWallX(-18.0, 18.0, 14.0, EXT_T, 0, CEIL_H, mats.concreteWall, 2.8, 'ext-south');
  // East exterior wall (X = +18.0)
  addWallZ(-14.0, 14.0, 18.0, EXT_T, 0, CEIL_H, mats.concreteWall, 2.8, 'ext-east');
  // West exterior wall (X = -18.0)
  addWallZ(-14.0, 14.0, -18.0, EXT_T, 0, CEIL_H, mats.concreteWall, 2.8, 'ext-west');

  // North exterior wall (Z = -14.0) with 3 high clerestory windows in Central Bay:
  // Window 1: X [-7.6, -4.4], Window 2: X [-1.7, +1.7], Window 3: X [+3.5, +6.7]
  // Window opening height: Y = 2.25 to 3.92
  const winRanges: Array<[number, number]> = [
    [-7.6, -4.4],
    [-1.7, 1.7],
    [3.5, 6.7],
  ];

  // Lower continuous North wall up to window sill (Y = 0..2.25)
  addWallX(-18.0, 18.0, -14.0, EXT_T, 0, 2.25, mats.concreteWall, 2.8, 'ext-north-low');
  // Upper continuous lintel above windows (Y = 3.92..4.2)
  addWallX(-18.0, 18.0, -14.0, EXT_T, 3.92, CEIL_H, mats.concreteWall, 2.8, 'ext-north-top');

  // Solid piers between windows (Y = 2.25..3.92)
  const northPiers: Array<[number, number]> = [
    [-18.0, -7.6],
    [-4.4, -1.7],
    [1.7, 3.5],
    [6.7, 18.0],
  ];
  for (const [x1, x2] of northPiers) {
    addWallX(x1, x2, -14.0, EXT_T, 2.25, 3.92, mats.concreteWall, 2.8, 'ext-north-pier');
  }

  // Clerestory steel window frames + diagonal weathered boarding planks
  for (const [wx1, wx2] of winRanges) {
    const wc = (wx1 + wx2) * 0.5;
    const ww = wx2 - wx1;
    // Steel sill & frame mullions
    addBox(ww, 0.08, 0.42, wc, 2.29, -14.0, mats.darkSteel, { collide: false });
    addBox(0.07, 1.65, 0.14, wc, 3.08, -14.0, mats.darkSteel, { collide: false });

    // Diagonal wooden planks partially boarding up the broken windows (casts awesome slats!)
    addBox(ww * 0.96, 0.24, 0.06, wc - 0.1, 3.45, -13.9, mats.woodCrate, {
      tileSize: 1.4,
      collide: false,
      rotZ: 0.14,
    });
    addBox(ww * 0.82, 0.22, 0.06, wc + 0.18, 2.75, -13.86, mats.woodCrate, {
      tileSize: 1.4,
      collide: false,
      rotZ: -0.18,
    });
  }

  // Exterior bright sky backdrop behind the clerestory windows (creates authentic blown-out highlights)
  const skyBackdropMat = new THREE.MeshBasicMaterial({ color: 0xdde8f2 });
  const skyBackdrop = new THREE.Mesh(new THREE.PlaneGeometry(20, 3.2), skyBackdropMat);
  skyBackdrop.position.set(-0.5, 3.1, -14.55);
  group.add(skyBackdrop);

  // ==========================================================================
  // 3. ZONE 1: ENTRY BREACHING CORRIDOR (X: -3.2..+3.2, Z: +6.5..+14.0)
  // ==========================================================================
  const INT_T = 0.26;
  // Left & Right corridor walls
  addWallZ(6.5, 14.0, -3.2, INT_T, 0, CEIL_H, mats.concreteWall, 2.6, 'corridor-west');
  addWallZ(6.5, 14.0, 3.2, INT_T, 0, CEIL_H, mats.concreteWall, 2.6, 'corridor-east');

  // Front breaching wall at Z = +6.5 with 2.2m wide open steel doorway (X: -1.1..+1.1, H: 2.6m)
  addWallX(-3.2, -1.1, 6.5, INT_T, 0, CEIL_H, mats.concreteWall, 2.6, 'corridor-front-l');
  addWallX(1.1, 3.2, 6.5, INT_T, 0, CEIL_H, mats.concreteWall, 2.6, 'corridor-front-r');
  addWallX(-1.1, 1.1, 6.5, INT_T, 2.6, CEIL_H, mats.concreteWall, 2.6, 'corridor-front-top');

  // Steel doorway frame + hazard stripe jambs
  addBox(0.14, 2.6, 0.34, -1.1, 1.3, 6.5, mats.darkSteel, { collide: false });
  addBox(0.14, 2.6, 0.34, 1.1, 1.3, 6.5, mats.darkSteel, { collide: false });
  addBox(2.34, 0.16, 0.36, 0, 2.64, 6.5, mats.hazardStripe, { tileSize: 0.7, collide: false });

  // Corridor props: concrete barricade on left, supply crate on right (wide clear center)
  addBox(1.15, 0.92, 0.55, -2.35, 0.46, 9.4, mats.concreteWall, { tileSize: 1.4, tag: 'barricade' });
  addBox(1.18, 0.18, 0.58, -2.35, 0.85, 9.4, mats.hazardStripe, { tileSize: 0.65, collide: false });
  addBox(0.95, 0.85, 0.95, 2.35, 0.425, 8.2, mats.woodCrate, { tileSize: 0.95, tag: 'crate' });

  // ==========================================================================
  // 4. ZONE 2: CENTRAL WAREHOUSE BAY (X: -9.5..+7.5, Z: -14.0..+6.5)
  // ==========================================================================
  // 4 Structural concrete columns with hazard-striped lower bands
  const columnPositions: Array<[number, number]> = [
    [-5.5, 1.5],
    [3.5, 1.5],
    [-5.5, -5.5],
    [3.5, -5.5],
  ];
  for (const [cx, cz] of columnPositions) {
    addBox(0.68, CEIL_H, 0.68, cx, CEIL_H * 0.5, cz, mats.concreteWall, {
      tileSize: 2.2,
      tag: 'column',
    });
    addBox(0.71, 0.72, 0.71, cx, 0.52, cz, mats.hazardStripe, {
      tileSize: 0.8,
      collide: false,
      shootable: false,
    });
  }

  // Stacked wooden pallets & shipping crates (waist & chest-high CQB cover)
  // Cover group A (front-left of central bay)
  addBox(1.35, 1.05, 1.15, -2.0, 0.525, 2.1, mats.woodCrate, { tileSize: 1.15, tag: 'crate' });
  addBox(0.85, 0.78, 0.85, -2.3, 1.44, 2.15, mats.woodCrate, { tileSize: 0.85, tag: 'crate' });

  // Cover group B (center-right)
  addBox(1.4, 0.95, 1.0, 1.8, 0.475, -1.6, mats.woodCrate, { tileSize: 1.1, tag: 'crate' });
  addBox(1.0, 0.75, 0.9, 2.6, 0.375, -1.2, mats.woodCrate, { tileSize: 0.95, tag: 'crate' });

  // Low cinderblock half-wall cover near center (great for crouch/lean peeks)
  addBox(2.4, 1.12, 0.32, 0.1, 0.56, -2.2, mats.brickOrBlockWall, { tileSize: 1.8, tag: 'halfwall' });

  // Cover group C (north-west bay)
  addBox(1.5, 1.2, 1.2, -3.2, 0.6, -8.6, mats.woodCrate, { tileSize: 1.2, tag: 'crate' });
  addBox(1.0, 0.9, 1.0, -3.5, 1.65, -8.5, mats.woodCrate, { tileSize: 1.0, tag: 'crate' });

  // Cover group D (north-east bay)
  addBox(1.3, 1.05, 1.3, 4.9, 0.525, -9.2, mats.woodCrate, { tileSize: 1.2, tag: 'crate' });

  // Derelict industrial metal shelving rack in mid-north bay (-0.6, -6.3)
  const addShelvingRack = (rx: number, rz: number): void => {
    const rw = 2.4;
    const rh = 2.45;
    const rd = 0.75;
    // 4 vertical steel posts
    for (const dx of [-rw / 2 + 0.04, rw / 2 - 0.04]) {
      for (const dz of [-rd / 2 + 0.04, rd / 2 - 0.04]) {
        addBox(0.07, rh, 0.07, rx + dx, rh * 0.5, rz + dz, mats.darkSteel, { collide: false });
      }
    }
    // 3 metal shelf decks
    for (const sy of [0.35, 1.22, 2.08]) {
      addBox(rw, 0.06, rd, rx, sy, rz, mats.rustedMetal, { tileSize: 1.2, collide: false });
    }
    // Crates resting on shelves
    addBox(0.75, 0.62, 0.58, rx - 0.6, 0.69, rz, mats.woodCrate, { tileSize: 0.75, collide: false });
    addBox(0.65, 0.58, 0.55, rx + 0.55, 1.54, rz, mats.woodCrate, { tileSize: 0.65, collide: false });
    // Single clean AABB collider for the rack footprint
    const rackBox = new THREE.Box3(
      new THREE.Vector3(rx - rw * 0.5, 0, rz - rd * 0.5),
      new THREE.Vector3(rx + rw * 0.5, rh, rz + rd * 0.5)
    );
    colliders.push({ box: rackBox, tag: 'shelf-rack' });
  };
  addShelvingRack(-0.6, -6.3);

  // Scattered concrete rubble chunks along base of north wall & columns (visual grit)
  const rubbleCoords: Array<[number, number, number, number]> = [
    [-7.2, -13.3, 0.45, 0.22],
    [-6.6, -13.5, 0.32, 0.18],
    [1.2, -13.4, 0.5, 0.25],
    [-5.0, 2.05, 0.35, 0.16],
    [3.95, -5.0, 0.38, 0.19],
  ];
  for (const [rx, rz, rw, rh] of rubbleCoords) {
    addBox(rw, rh, rw * 0.8, rx, rh * 0.5, rz, mats.concreteWall, {
      tileSize: 1.0,
      collide: false,
      rotY: rx * 1.7,
    });
  }

  // ==========================================================================
  // 5. ZONE 3: EAST SIDE OFFICE / KILLHOUSE WING (X: +7.5..+18.0, Z: -14..+14)
  // ==========================================================================
  // Main cinderblock partition wall at X = +7.5 with:
  //   - South doorway: Z [+2.0, +4.0] (2.0m wide, 2.55m tall)
  //   - Broken interior window: Z [-3.0, 0.0] (sill 1.05m, top 2.45m)
  //   - North doorway: Z [-8.0, -6.0] (2.0m wide, 2.55m tall)
  addWallZ(4.0, 14.0, 7.5, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part');
  addWallZ(2.0, 4.0, 7.5, INT_T, 2.55, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part-top');
  addWallZ(0.0, 2.0, 7.5, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part');

  // Broken interior window segment (Z: -3.0..0.0)
  addWallZ(-3.0, 0.0, 7.5, INT_T, 0, 1.05, mats.brickOrBlockWall, 2.2, 'east-win-sill');
  addWallZ(-3.0, 0.0, 7.5, INT_T, 2.45, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-win-top');
  // Window frame & jagged broken mullion
  addBox(0.32, 0.08, 3.04, 7.5, 1.08, -1.5, mats.darkSteel, { collide: false });
  addBox(0.32, 0.08, 3.04, 7.5, 2.42, -1.5, mats.darkSteel, { collide: false });
  addBox(0.08, 1.34, 0.08, 7.5, 1.75, -1.5, mats.darkSteel, { collide: false });

  addWallZ(-6.0, -3.0, 7.5, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part');
  addWallZ(-8.0, -6.0, 7.5, INT_T, 2.55, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part-top');
  addWallZ(-14.0, -8.0, 7.5, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part');

  // Interior divider wall between South Office & North Killhouse (Z = -2.0)
  // Doorway at X [+11.5, +13.5] (2.0m wide, 2.55m tall)
  addWallX(7.5, 11.5, -2.0, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'office-div-w');
  addWallX(11.5, 13.5, -2.0, INT_T, 2.55, CEIL_H, mats.brickOrBlockWall, 2.2, 'office-div-top');
  addWallX(13.5, 18.0, -2.0, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'office-div-e');

  // Interior CQB L-baffle wall in South Office (creates tight lean/pie corner)
  addWallZ(4.5, 9.8, 13.0, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'office-baffle');

  // Office metal desks & tall steel lockers
  const addDesk = (dx: number, dz: number, w = 1.6, d = 0.85): void => {
    // Tabletop
    addBox(w, 0.07, d, dx, 0.78, dz, mats.darkSteel, { collide: false });
    // Side pedestals
    addBox(0.42, 0.76, d - 0.06, dx - w * 0.5 + 0.24, 0.38, dz, mats.rustedMetal, {
      tileSize: 1.4,
      collide: false,
    });
    addBox(0.42, 0.76, d - 0.06, dx + w * 0.5 - 0.24, 0.38, dz, mats.rustedMetal, {
      tileSize: 1.4,
      collide: false,
    });
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(dx - w * 0.5, 0, dz - d * 0.5),
        new THREE.Vector3(dx + w * 0.5, 0.84, dz + d * 0.5)
      ),
      tag: 'desk',
    });
  };
  addDesk(10.3, 8.8, 1.7, 0.9);
  addDesk(14.5, -8.5, 1.8, 0.9);

  // Row of metal lockers against East exterior wall
  addBox(0.65, 2.05, 2.8, 17.4, 1.025, 1.2, mats.rustedMetal, { tileSize: 1.5, tag: 'lockers' });
  addBox(0.65, 2.05, 2.4, 17.4, 1.025, -5.2, mats.rustedMetal, { tileSize: 1.5, tag: 'lockers' });
  addBox(1.1, 0.9, 1.1, 9.6, 0.45, -11.5, mats.woodCrate, { tileSize: 1.0, tag: 'crate' });

  // ==========================================================================
  // 6. ZONE 4: WEST LOADING DOCK / DARK STORAGE ALCOVE (X: -18.0..-9.5)
  // ==========================================================================
  // Partition wall at X = -9.5 with two wide passages:
  //   - South Loading Passage: Z [+1.3, +3.7] (2.4m wide, 2.7m tall)
  //   - North Storage Passage: Z [-9.2, -6.8] (2.4m wide, 2.7m tall)
  addWallZ(3.7, 14.0, -9.5, INT_T, 0, CEIL_H, mats.rustedMetal, 2.4, 'west-part');
  addWallZ(1.3, 3.7, -9.5, INT_T, 2.7, CEIL_H, mats.rustedMetal, 2.4, 'west-part-top');
  addWallZ(-6.8, 1.3, -9.5, INT_T, 0, CEIL_H, mats.rustedMetal, 2.4, 'west-part');
  addWallZ(-9.2, -6.8, -9.5, INT_T, 2.7, CEIL_H, mats.rustedMetal, 2.4, 'west-part-top');
  addWallZ(-14.0, -9.2, -9.5, INT_T, 0, CEIL_H, mats.rustedMetal, 2.4, 'west-part');

  // Hazard trim on South Loading Passage
  addBox(0.32, 0.18, 2.5, -9.5, 2.72, 2.5, mats.hazardStripe, { tileSize: 0.7, collide: false });

  // Interior corrugated metal storage divider (Z = -2.5, X: -18.0..-12.5, 3.0m passage on east)
  addWallX(-18.0, -12.5, -2.5, 0.2, 0, 3.4, mats.rustedMetal, 2.2, 'west-divider');

  // Rolled-down corrugated loading dock shutter door on West wall
  addBox(0.18, 3.2, 4.2, -17.75, 1.6, 4.5, mats.rustedMetal, { tileSize: 1.8, collide: false });
  addBox(0.22, 3.25, 0.24, -17.73, 1.62, 2.3, mats.hazardStripe, { tileSize: 0.7, collide: false });
  addBox(0.22, 3.25, 0.24, -17.73, 1.62, 6.7, mats.hazardStripe, { tileSize: 0.7, collide: false });

  // Industrial rusted metal 55-gallon barrels
  const barrelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.95, 16);
  const barrelPositions: Array<[number, number]> = [
    [-12.2, 5.8],
    [-11.5, 6.3],
    [-16.4, 9.8],
    [-16.6, -5.2],
    [-15.9, -5.7],
    [-12.6, -11.5],
  ];
  for (const [bx, bz] of barrelPositions) {
    const barrel = new THREE.Mesh(barrelGeo, mats.rustedMetal);
    barrel.position.set(bx, 0.475, bz);
    barrel.castShadow = true;
    barrel.receiveShadow = true;
    group.add(barrel);
    shootableMeshes.push(barrel);
    barrel.updateMatrixWorld(true);
    colliders.push({ box: new THREE.Box3().setFromObject(barrel), tag: 'barrel' });
  }

  // Dark storage wooden pallets & crates
  addBox(1.4, 1.15, 1.2, -14.2, 0.575, 1.2, mats.woodCrate, { tileSize: 1.1, tag: 'crate' });
  addBox(1.2, 0.95, 1.3, -13.8, 0.475, -6.2, mats.woodCrate, { tileSize: 1.1, tag: 'crate' });
  addBox(1.0, 0.85, 1.0, -14.0, 1.375, -6.1, mats.woodCrate, { tileSize: 0.95, tag: 'crate' });

  // ==========================================================================
  // 6B. ARCHITECTURAL MICRO-DETAIL (NON-COLLIDING CLOSE-UP VISUAL RICHNESS)
  // ==========================================================================
  const addTrim = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material = mats.darkSteel,
    castShadow = false
  ): THREE.Mesh =>
    addBox(w, h, d, x, y, z, material, {
      tileSize: 1.2,
      collide: false,
      shootable: false,
      castShadow,
      receiveShadow: true,
    });

  // 1. Column steel floor baseplates, hex anchor bolts & ceiling capital collars
  const boltGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.045, 6);
  for (const [cx, cz] of columnPositions) {
    // Floor steel flange plate
    addTrim(0.86, 0.04, 0.86, cx, 0.02, cz, mats.darkSteel, true);
    // 4 corner anchor bolts
    for (const bx of [-0.37, 0.37]) {
      for (const bz of [-0.37, 0.37]) {
        const bolt = new THREE.Mesh(boltGeo, mats.darkSteel);
        bolt.position.set(cx + bx, 0.052, cz + bz);
        bolt.receiveShadow = true;
        group.add(bolt);
      }
    }
    // Ceiling structural collar
    addTrim(0.80, 0.14, 0.80, cx, CEIL_H - 0.07, cz, mats.darkSteel, false);
  }

  // 2. Wall baseboards / steel kickplates (flush against walls, clear of all doorways)
  const baseH = 0.13;
  const baseY = baseH * 0.5;
  // Entry corridor inner west & east baseboards
  addTrim(0.03, baseH, 7.2, -3.055, baseY, 10.25);
  addTrim(0.03, baseH, 7.2, 3.055, baseY, 10.25);
  // Corridor south interior baseboard
  addTrim(6.1, baseH, 0.03, 0, baseY, 13.805);
  // North exterior interior baseboard across Central Bay
  addTrim(16.8, baseH, 0.03, -1.0, baseY, -13.805);
  // East partition west-facing baseboards (between doorways)
  addTrim(0.03, baseH, 9.8, 7.355, baseY, 8.95);
  addTrim(0.03, baseH, 4.9, 7.355, baseY, -0.5);
  addTrim(0.03, baseH, 2.9, 7.355, baseY, -4.5);
  addTrim(0.03, baseH, 5.8, 7.355, baseY, -11.0);

  // 3. Metal wall electrical conduits, mounting straps & junction boxes
  const addConduitRunZ = (x: number, z1: number, z2: number, y: number, sideDir: number): void => {
    const len = Math.abs(z2 - z1);
    const zMid = (z1 + z2) * 0.5;
    addTrim(0.032, 0.032, len, x, y, zMid);
    // Junction box near midpoint + vertical drop pipe
    addTrim(0.07, 0.20, 0.14, x + sideDir * 0.015, y, zMid, mats.darkSteel, true);
    addTrim(0.028, CEIL_H - y, 0.028, x, y + (CEIL_H - y) * 0.5, zMid);
    // Mounting straps every ~1.8m
    const straps = Math.max(2, Math.floor(len / 1.8));
    for (let i = 0; i <= straps; i++) {
      const sz = z1 + ((z2 - z1) * i) / straps;
      addTrim(0.042, 0.055, 0.03, x, y, sz);
    }
  };
  const addConduitRunX = (x1: number, x2: number, z: number, y: number, sideDir: number): void => {
    const len = Math.abs(x2 - x1);
    const xMid = (x1 + x2) * 0.5;
    addTrim(len, 0.032, 0.032, xMid, y, z);
    addTrim(0.14, 0.20, 0.07, xMid, y, z + sideDir * 0.015, mats.darkSteel, true);
    addTrim(0.028, CEIL_H - y, 0.028, xMid, y + (CEIL_H - y) * 0.5, z);
    const straps = Math.max(2, Math.floor(len / 2.2));
    for (let i = 0; i <= straps; i++) {
      const sx = x1 + ((x2 - x1) * i) / straps;
      addTrim(0.03, 0.055, 0.042, sx, y, z);
    }
  };

  // Corridor electrical conduits
  addConduitRunZ(-3.045, 7.0, 13.4, 2.35, 1);
  addConduitRunZ(3.045, 7.0, 13.4, 2.35, -1);
  // Central Bay North wall conduit below clerestory windows
  addConduitRunX(-8.6, 6.8, -13.79, 1.92, 1);
  // East partition wall conduit (Central Bay side)
  addConduitRunZ(7.345, -13.2, -8.3, 2.45, -1);
  addConduitRunZ(7.345, 4.3, 12.6, 2.45, -1);

  // 4. Floor drain grates (recessed dark pit + slotted steel grate bars, flush with floor)
  const drainPitMat = new THREE.MeshStandardMaterial({
    color: 0x0b0c0d,
    roughness: 0.95,
    metalness: 0.1,
  });
  const drainCoords: Array<[number, number]> = [
    [0.0, 10.6],
    [-0.8, 0.2],
    [1.2, -8.8],
    [-13.5, 4.2],
  ];
  for (const [dx, dz] of drainCoords) {
    // Outer steel frame
    addTrim(0.56, 0.012, 0.56, dx, 0.004, dz, mats.darkSteel, false);
    // Inner dark pit recess
    addTrim(0.46, 0.014, 0.46, dx, 0.005, dz, drainPitMat, false);
    // Slotted grate bars
    for (let b = -3; b <= 3; b++) {
      addTrim(0.46, 0.016, 0.024, dx, 0.006, dz + b * 0.062, mats.darkSteel, false);
    }
  }

  // 5. Doorway expansion-joint steel threshold strips (flush on floor)
  addTrim(2.24, 0.010, 0.28, 0, 0.004, 6.5); // Corridor breach doorway
  addTrim(0.28, 0.010, 2.04, 7.5, 0.004, 3.0); // East south doorway
  addTrim(0.28, 0.010, 2.04, 7.5, 0.004, -7.0); // East north doorway
  addTrim(0.28, 0.010, 2.44, -9.5, 0.004, 2.5); // West south passage
  addTrim(0.28, 0.010, 2.44, -9.5, 0.004, -8.0); // West north passage

  // 6. Steel corner reinforcement brackets on key wooden cover crates
  const bracketedCrates: Array<[number, number, number, number, number, number]> = [
    [0.95, 0.85, 0.95, 2.35, 0.425, 8.2],
    [1.35, 1.05, 1.15, -2.0, 0.525, 2.1],
    [1.4, 0.95, 1.0, 1.8, 0.475, -1.6],
    [1.5, 1.2, 1.2, -3.2, 0.6, -8.6],
    [1.3, 1.05, 1.3, 4.9, 0.525, -9.2],
  ];
  for (const [w, h, d, cx, cy, cz] of bracketedCrates) {
    const hw = w * 0.5 + 0.006;
    const hd = d * 0.5 + 0.006;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        // Vertical corner steel angle post
        addTrim(0.055, h + 0.01, 0.055, cx + sx * (hw - 0.022), cy, cz + sz * (hd - 0.022));
      }
    }
  }

  // ==========================================================================
  // 7. LIGHTING, FLICKERING FLUORESCENTS, VOLUMETRIC SUNBEAMS & DUST MOTES
  // ==========================================================================
  const fog = new THREE.FogExp2(0x16191d, 0.022);
  scene.fog = fog;
  scene.background = new THREE.Color(0x16191d);

  const hemiLight = new THREE.HemisphereLight(0x8ca0b5, 0x2a2b2d, 0.55);
  group.add(hemiLight);

  // Directional Sun blasting diagonally through the North clerestory windows
  const sunLight = new THREE.DirectionalLight(0xdbe6f0, 2.8);
  sunLight.position.set(-4.0, 14.5, -24.0);
  sunLight.target.position.set(0.0, 0.0, -1.5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 2.0;
  sunLight.shadow.camera.far = 52.0;
  sunLight.shadow.camera.left = -22;
  sunLight.shadow.camera.right = 22;
  sunLight.shadow.camera.top = 20;
  sunLight.shadow.camera.bottom = -20;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.025;
  group.add(sunLight);
  group.add(sunLight.target);

  // 5 Overhead Industrial Fluorescent Fixtures
  const fixtures: FluorescentFixture[] = [];
  const fixtureSpecs: Array<{
    x: number;
    z: number;
    rotY?: number;
    flickerMode: 'none' | 'subtle' | 'erratic';
    keepInNightRaid: boolean;
  }> = [
    { x: 0.0, z: 10.0, flickerMode: 'subtle', keepInNightRaid: true }, // Entry Corridor
    { x: -1.2, z: 1.5, flickerMode: 'none', keepInNightRaid: false }, // Central Bay South
    { x: 1.4, z: -7.5, flickerMode: 'none', keepInNightRaid: false }, // Central Bay North
    { x: 12.2, z: 2.8, rotY: Math.PI * 0.5, flickerMode: 'none', keepInNightRaid: false }, // East South Office
    { x: 12.4, z: -8.6, rotY: Math.PI * 0.5, flickerMode: 'erratic', keepInNightRaid: false }, // East North Killhouse
  ];

  const housingGeo = new THREE.BoxGeometry(1.55, 0.09, 0.28);
  const tubeGeo = new THREE.BoxGeometry(1.42, 0.045, 0.09);

  fixtureSpecs.forEach((spec, idx) => {
    const fGroup = new THREE.Group();
    fGroup.position.set(spec.x, CEIL_H - 0.16, spec.z);
    if (spec.rotY) fGroup.rotation.y = spec.rotY;

    const housing = new THREE.Mesh(housingGeo, mats.darkSteel);
    fGroup.add(housing);

    const tubeMat = new THREE.MeshStandardMaterial({
      color: 0xe6f8ee,
      emissive: 0xd8f0e2,
      emissiveIntensity: 2.6,
      roughness: 0.25,
    });
    const tube = new THREE.Mesh(tubeGeo, tubeMat);
    tube.position.y = -0.055;
    fGroup.add(tube);

    const pLight = new THREE.PointLight(0xd8f0e2, 6.5, 14.5, 2.0);
    pLight.position.set(0, -0.22, 0);
    fGroup.add(pLight);

    group.add(fGroup);
    fixtures.push({
      light: pLight,
      tubeMat,
      flickerMode: spec.flickerMode,
      phaseOffset: idx * 7.13,
      keepInNightRaid: spec.keepInNightRaid,
      baseIntensity: 6.5,
    });
  });

  // Emergency Red/Amber Exit Light in West Loading Dock
  const emergMat = new THREE.MeshStandardMaterial({
    color: 0xff4422,
    emissive: 0xff3018,
    emissiveIntensity: 2.0,
    roughness: 0.3,
  });
  const emergBox = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.52), emergMat);
  emergBox.position.set(-9.72, 3.05, 2.5);
  group.add(emergBox);

  const emergLight = new THREE.PointLight(0xff3b1f, 1.4, 11.0, 2.0);
  emergLight.position.set(-10.1, 2.95, 2.5);
  group.add(emergLight);

  // Volumetric Sunbeam Shafts streaming from the 3 North clerestory windows
  const sunbeamTex = createSunbeamTexture();
  const sunbeamMat = new THREE.MeshBasicMaterial({
    map: sunbeamTex,
    color: 0xcfdde8,
    transparent: true,
    opacity: 0.11,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const beamGeo = new THREE.PlaneGeometry(3.2, 7.6);
  for (const [wx1, wx2] of winRanges) {
    const wc = (wx1 + wx2) * 0.5;
    const shaftGroup = new THREE.Group();
    shaftGroup.position.set(wc + 0.55, 1.85, -11.35);
    // Tilt forward & slightly right to match sun direction (-4, 14.5, -24) -> (0, 0, -1.5)
    shaftGroup.rotation.x = 0.68;
    shaftGroup.rotation.z = -0.14;

    const planeA = new THREE.Mesh(beamGeo, sunbeamMat);
    const planeB = new THREE.Mesh(beamGeo, sunbeamMat);
    planeB.rotation.y = Math.PI * 0.28;
    shaftGroup.add(planeA, planeB);
    group.add(shaftGroup);
  }

  // Floating 3D Dust Mote Particles
  const DUST_COUNT = 360;
  const dustPositions = new Float32Array(DUST_COUNT * 3);
  const dustBase = new Float32Array(DUST_COUNT * 3);
  const dustPhases = new Float32Array(DUST_COUNT);
  for (let i = 0; i < DUST_COUNT; i++) {
    const x = (Math.random() - 0.5) * 34;
    const y = 0.25 + Math.random() * (CEIL_H - 0.55);
    const z = (Math.random() - 0.5) * 26;
    dustBase[i * 3] = x;
    dustBase[i * 3 + 1] = y;
    dustBase[i * 3 + 2] = z;
    dustPositions[i * 3] = x;
    dustPositions[i * 3 + 1] = y;
    dustPositions[i * 3 + 2] = z;
    dustPhases[i] = Math.random() * Math.PI * 2;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const softParticleTex = createSoftParticleTexture();
  const dustMat = new THREE.PointsMaterial({
    map: softParticleTex,
    color: 0xd8dce0,
    size: 0.055,
    transparent: true,
    opacity: 0.36,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  group.add(dustPoints);

  // ==========================================================================
  // 8. 10 INTERACTIVE TACTICAL STEEL SILHOUETTE TARGETS
  // ==========================================================================
  const targets = new Map<string, SteelTargetEntity>();
  const targetList: SteelTargetEntity[] = [];

  const torsoGeo = new THREE.BoxGeometry(0.46, 0.62, 0.028);
  const headGeo = new THREE.BoxGeometry(0.2, 0.22, 0.028);
  const postGeo = new THREE.BoxGeometry(0.065, 0.92, 0.04);
  const baseCrossGeo = new THREE.BoxGeometry(0.56, 0.05, 0.52);

  const targetPlacements: Array<{ x: number; z: number; yaw: number }> = [
    { x: 0.4, z: -0.6, yaw: 0.0 }, // target-1: Central bay front-center behind cover sightline
    { x: -6.35, z: -4.5, yaw: 0.35 }, // target-2: Central bay NW column peek
    { x: 4.55, z: -2.4, yaw: -0.52 }, // target-3: Central bay east side behind cover
    { x: -1.5, z: -11.2, yaw: 0.18 }, // target-4: Central bay north under clerestory shaft
    { x: 10.6, z: 5.8, yaw: -1.85 }, // target-5: East South Office guarding entry
    { x: 15.6, z: 9.6, yaw: Math.PI }, // target-6: East South Office behind L-baffle
    { x: 14.5, z: -10.8, yaw: -0.68 }, // target-7: East North Killhouse behind desk
    { x: 10.2, z: -4.3, yaw: -1.28 }, // target-8: East North Killhouse peeking interior window
    { x: -15.0, z: 6.8, yaw: 2.25 }, // target-9: West Loading Dock dark south alcove
    { x: -15.4, z: -10.6, yaw: 0.85 }, // target-10: West Dark Storage north corridor
  ];

  targetPlacements.forEach((tp, idx) => {
    const id = `target-${idx + 1}`;
    const root = new THREE.Group();
    root.position.set(tp.x, 0, tp.z);
    root.rotation.y = tp.yaw;
    group.add(root);

    // Static heavy steel floor base
    const base = new THREE.Mesh(baseCrossGeo, mats.darkSteel);
    base.position.y = 0.025;
    base.castShadow = true;
    base.receiveShadow = true;
    root.add(base);

    // Hinged pivot at Y = 0.06
    const pivot = new THREE.Group();
    pivot.position.y = 0.06;
    root.add(pivot);

    const post = new THREE.Mesh(postGeo, mats.darkSteel);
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
  // 9. BULLET HOLE DECALS (RING BUFFER MAX 60) & IMPACT SPARK/DUST POOL
  // ==========================================================================
  const MAX_DECALS = 60;
  const decalTex = createBulletHoleTexture();
  const decalMat = new THREE.MeshBasicMaterial({
    map: decalTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const decalGeo = new THREE.PlaneGeometry(1, 1);
  const decalPool: THREE.Mesh[] = [];
  let decalCursor = 0;

  for (let i = 0; i < MAX_DECALS; i++) {
    const m = new THREE.Mesh(decalGeo, decalMat);
    m.visible = false;
    group.add(m);
    decalPool.push(m);
  }

  // Impact spark / concrete dust burst pool
  const MAX_PARTICLES = 96;
  const partGeo = new THREE.BoxGeometry(0.026, 0.026, 0.026);
  const impactParticles: ImpactParticle[] = [];
  let particleCursor = 0;

  for (let i = 0; i < MAX_PARTICLES; i++) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffcc66,
      transparent: true,
      opacity: 1.0,
    });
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
        p.mat.color.setHex(Math.random() > 0.4 ? 0x9b9890 : 0x6f6d67);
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
  // 10. LIGHTING PRESET CONTROLLER & UPDATE LOOP
  // ==========================================================================
  let currentPreset: BodycamSettings['lightingPreset'] = 'overcast_cqb';

  const setLightingPreset = (preset: BodycamSettings['lightingPreset']): void => {
    currentPreset = preset;

    if (preset === 'overcast_cqb') {
      fog.color.setHex(0x16191d);
      fog.density = 0.022;
      (scene.background as THREE.Color).setHex(0x16191d);

      sunLight.color.setHex(0xdbe6f0);
      sunLight.intensity = 2.8;
      hemiLight.color.setHex(0x8ca0b5);
      hemiLight.groundColor.setHex(0x2a2b2d);
      hemiLight.intensity = 0.55;

      skyBackdropMat.color.setHex(0xdde8f2);
      sunbeamMat.color.setHex(0xcfdde8);
      sunbeamMat.opacity = 0.11;
      dustMat.opacity = 0.36;

      for (const f of fixtures) {
        f.baseIntensity = 6.5;
        f.light.color.setHex(0xd8f0e2);
        f.tubeMat.emissive.setHex(0xd8f0e2);
        f.tubeMat.emissiveIntensity = 2.6;
        f.light.intensity = 6.5;
      }

      emergLight.intensity = 1.4;
      emergMat.emissiveIntensity = 1.8;
    } else if (preset === 'night_raid') {
      fog.color.setHex(0x040609);
      fog.density = 0.036;
      (scene.background as THREE.Color).setHex(0x040609);

      sunLight.color.setHex(0x45689c);
      sunLight.intensity = 0.42;
      hemiLight.color.setHex(0x152030);
      hemiLight.groundColor.setHex(0x07080a);
      hemiLight.intensity = 0.14;

      skyBackdropMat.color.setHex(0x0b1220);
      sunbeamMat.color.setHex(0x3a5a8a);
      sunbeamMat.opacity = 0.035;
      dustMat.opacity = 0.18;

      for (const f of fixtures) {
        if (f.keepInNightRaid) {
          f.baseIntensity = 2.1;
          f.light.color.setHex(0xcbe8dc);
          f.tubeMat.emissive.setHex(0xcbe8dc);
          f.tubeMat.emissiveIntensity = 1.1;
          f.light.intensity = 2.1;
        } else {
          f.baseIntensity = 0.0;
          f.tubeMat.emissiveIntensity = 0.05;
          f.light.intensity = 0.0;
        }
      }

      emergLight.intensity = 5.5;
      emergMat.emissiveIntensity = 4.2;
    } else {
      // harsh_sun: intense warm daylight blasting through windows for dramatic auto-exposure contrast
      fog.color.setHex(0x1e1b17);
      fog.density = 0.017;
      (scene.background as THREE.Color).setHex(0x1e1b17);

      sunLight.color.setHex(0xfff0d2);
      sunLight.intensity = 7.6;
      hemiLight.color.setHex(0xd8c6a6);
      hemiLight.groundColor.setHex(0x1b1815);
      hemiLight.intensity = 0.36;

      skyBackdropMat.color.setHex(0xfff6e0);
      sunbeamMat.color.setHex(0xffe5b4);
      sunbeamMat.opacity = 0.22;
      dustMat.opacity = 0.48;

      for (const f of fixtures) {
        f.baseIntensity = 1.4;
        f.light.color.setHex(0xf2ece0);
        f.tubeMat.emissive.setHex(0xf2ece0);
        f.tubeMat.emissiveIntensity = 0.7;
        f.light.intensity = 1.4;
      }

      emergLight.intensity = 1.0;
      emergMat.emissiveIntensity = 1.4;
    }
  };

  // Construct LevelContext object first so registerBulletImpact/resetTargets update targetsHitCount cleanly
  const levelContext: LevelContext = {
    group,
    colliders,
    shootableMeshes,
    spawnPosition: new THREE.Vector3(0, 0, 11.2),
    spawnYaw: 0,
    targetsHitCount: 0,
    totalTargets: targetList.length,

    update(dt: number, elapsed: number): void {
      const clampedDt = Math.min(dt, 0.05);

      // 1. Flickering fluorescent fixtures
      for (const f of fixtures) {
        if (f.baseIntensity <= 0.01 || f.flickerMode === 'none') continue;
        const t = elapsed + f.phaseOffset;
        let factor = 1.0;
        if (f.flickerMode === 'subtle') {
          const wave = Math.sin(t * 27.0) * Math.sin(t * 6.3);
          const dip = Math.sin(t * 1.9 + Math.sin(t * 4.7)) > 0.92 ? 0.35 : 1.0;
          factor = dip * (0.94 + wave * 0.06);
        } else {
          // Erratic faulty ballast
          const burst = Math.sin(t * 3.1) * Math.sin(t * 13.7);
          const buzz = Math.sin(t * 48.0) > 0.2 ? 1.0 : 0.18;
          factor = burst > 0.55 ? buzz : 0.92 + Math.sin(t * 19.0) * 0.05;
        }
        f.light.intensity = f.baseIntensity * factor;
        f.tubeMat.emissiveIntensity = (currentPreset === 'night_raid' ? 1.1 : 2.6) * factor;
      }

      // 2. Slowly drifting floating dust motes
      const posAttr = dustGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < DUST_COUNT; i++) {
        const ph = dustPhases[i];
        const bx = dustBase[i * 3];
        const by = dustBase[i * 3 + 1];
        const bz = dustBase[i * 3 + 2];
        posAttr.setXYZ(
          i,
          bx + Math.sin(elapsed * 0.28 + ph) * 0.35,
          by + Math.sin(elapsed * 0.19 + ph * 1.3) * 0.18,
          bz + Math.cos(elapsed * 0.24 + ph * 0.8) * 0.35
        );
      }
      posAttr.needsUpdate = true;

      // 3. Spring-hinge steel target animations
      const DOWN_ANGLE = -Math.PI * 0.48;
      for (const target of targetList) {
        if (target.isDown) {
          // Gravity pulls target backward onto its stop with realistic steel bounce
          target.angularVel -= 26.0 * clampedDt;
          target.angle += target.angularVel * clampedDt;
          if (target.angle < DOWN_ANGLE) {
            target.angle = DOWN_ANGLE;
            target.angularVel = Math.abs(target.angularVel) > 1.2 ? -target.angularVel * 0.28 : 0;
          }
        } else if (Math.abs(target.angle) > 0.001 || Math.abs(target.angularVel) > 0.001) {
          // Smooth spring return upright when reset
          const stiffness = 36.0;
          const damping = 9.5;
          const acc = -stiffness * target.angle - damping * target.angularVel;
          target.angularVel += acc * clampedDt;
          target.angle += target.angularVel * clampedDt;
          if (Math.abs(target.angle) < 0.002 && Math.abs(target.angularVel) < 0.02) {
            target.angle = 0;
            target.angularVel = 0;
          }
        }
        target.pivot.rotation.x = target.angle;
      }

      // 4. Impact spark / concrete dust particles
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
        const tNorm = 1 - p.life / p.maxLife;
        p.mat.opacity = tNorm;
      }
    },

    registerBulletImpact(hit: TargetHitResult): void {
      if (!hit.hit) return;

      // Always spawn impact spark / concrete dust burst
      spawnImpactBurst(hit.point, hit.normal, hit.isSteelTarget);

      // Ring-buffer bullet hole decal
      const decal = decalPool[decalCursor];
      decalCursor = (decalCursor + 1) % MAX_DECALS;

      const size = hit.isSteelTarget ? 0.065 + Math.random() * 0.025 : 0.08 + Math.random() * 0.035;
      decal.scale.set(size, size, 1);

      const hitTarget = hit.isSteelTarget && hit.targetId ? targets.get(hit.targetId) : undefined;

      if (hitTarget) {
        // Attach decal to target pivot in local space so it falls with the steel plate
        if (decal.parent !== hitTarget.pivot) {
          hitTarget.pivot.add(decal);
        }
        hitTarget.pivot.updateMatrixWorld(true);
        tmpVecA.copy(hit.point).addScaledVector(hit.normal, 0.008);
        hitTarget.pivot.worldToLocal(tmpVecA);
        decal.position.copy(tmpVecA);

        // Transform normal into pivot local space
        hitTarget.pivot.getWorldQuaternion(tmpQuat).invert();
        tmpVecB.copy(hit.normal).applyQuaternion(tmpQuat).normalize();
        decal.quaternion.setFromUnitVectors(upAxis, tmpVecB);
        decal.rotateZ(Math.random() * Math.PI * 2);
        decal.visible = true;

        // Knock target down with spring-hinge impulse
        if (!hitTarget.isDown) {
          hitTarget.isDown = true;
          hitTarget.angularVel = -10.5;
          levelContext.targetsHitCount += 1;
        } else {
          // Small metallic rattle if already down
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
  };

  // Apply default preset
  setLightingPreset('overcast_cqb');

  return levelContext;
}
