import * as THREE from 'three';
import type {
  BodycamSettings,
  ColliderBox,
  EnemySpawnSpec,
  LevelContext,
  TargetHitResult,
} from '../types/bodycam';
import { createHotelMaterialLibrary, type HotelMaterialLibrary } from './HotelTextures';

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

  // Subtle metallic bevel border
  ctx.strokeStyle = '#9c7c3e';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 996, 228);

  ctx.strokeStyle = 'rgba(255, 220, 145, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, 968, 200);

  // Glowing warm amber lettering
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
  ctx.fillText('EST. 1968   •   GRAND SUITES & LOUNGE', 512, 186);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/** Brass hotel room number plaque texture (101, 102, 103, 104) */
function createRoomPlaqueTexture(roomNumber: string): THREE.CanvasTexture {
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
  ctx.font = '700 66px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(roomNumber, 128, 68);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Soft circular particle texture for outdoor mist / indoor dust motes */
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

interface HotelLightFixture {
  light: THREE.PointLight;
  bulbMat: THREE.MeshStandardMaterial;
  zone: 'exterior' | 'lobby' | 'corridor' | 'suite' | 'service';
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
// Main Builder — Dreadview Hotel (44m x 38m Indoor + Outdoor Tactical CQB)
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

  const CEIL_H = 3.85;
  const FACADE_H = 7.4;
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
      material === mats.woodPanel
        ? 'wood'
        : material === mats.darkMetal || material === mats.brassTrim || material === mats.carPaintDark || material === mats.carPaintSilver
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
    tag = 'wall'
  ): THREE.Mesh => {
    const w = Math.abs(x2 - x1);
    const h = Math.abs(y2 - y1);
    return addBox(w, h, thickness, (x1 + x2) * 0.5, (y1 + y2) * 0.5, z, material, {
      tileSize,
      tag,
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
  // 1. FLOORS, OUTDOOR ASPHALT, SIDEWALK APRON & INDOOR CEILING
  // ==========================================================================

  // Outdoor wet asphalt courtyard & arrival drive (X: -22..+22, Z: +5.8..+19.0)
  addBox(44.4, 0.2, 13.4, 0, -0.1, 12.5, mats.wetAsphalt, {
    tileSize: 4.0,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'asphalt',
  });

  // Outdoor brushed concrete sidewalk apron along hotel front (X: -22..+22, Z: +3.0..+5.8)
  addBox(44.4, 0.22, 2.85, 0, -0.09, 4.42, mats.sidewalkConcrete, {
    tileSize: 2.6,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'sidewalk',
  });
  // Low concrete curb edge trim along Z = 5.82
  addBox(44.2, 0.05, 0.14, 0, 0.025, 5.84, mats.sidewalkConcrete, {
    tileSize: 1.8,
    collide: false,
    shootable: false,
    castShadow: false,
    receiveShadow: true,
  });

  // Indoor floor zones (flush at Y = 0)
  // Grand Lobby marble floor (X: -7.5..+5.5, Z: -7.5..+3.0)
  addBox(13.0, 0.2, 10.6, -1.0, -0.1, -2.25, mats.lobbyMarble, {
    tileSize: 3.0,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'lobby-floor',
  });

  // Main Guest Corridor + Suites + North Wing carpet floor
  addBox(44.2, 0.2, 11.6, 0, -0.1, -13.25, mats.hallwayCarpet, {
    tileSize: 2.8,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'carpet-north',
  });
  // West Wing + Suite 101 floor
  addBox(14.6, 0.2, 10.6, -14.8, -0.1, -2.25, mats.hallwayCarpet, {
    tileSize: 2.8,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'carpet-west',
  });
  // East Suites 102 & 103 floor
  addBox(16.6, 0.2, 10.6, 13.8, -0.1, -2.25, mats.hallwayCarpet, {
    tileSize: 2.8,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'carpet-east',
  });

  // Indoor Ceiling Slab ONLY over the building (X: -22..+22, Z: -19..+3.0) — South Courtyard is OPEN SKY!
  addBox(44.4, 0.28, 22.4, 0, CEIL_H + 0.14, -8.0, mats.ceilingPlaster, {
    tileSize: 3.4,
    collide: false,
    castShadow: true,
    receiveShadow: true,
    tag: 'ceiling',
  });

  // Upper Hotel Roof / Parapet Cap at Y = FACADE_H for skyline silhouette from courtyard
  addBox(44.6, 0.32, 22.6, 0, FACADE_H + 0.16, -8.0, mats.hotelStucco, {
    tileSize: 3.6,
    collide: false,
    shootable: false,
    castShadow: true,
    receiveShadow: true,
  });

  // ==========================================================================
  // 2. OUTDOOR COURTYARD PERIMETER SECURITY WALL (Z = +19, X = -22, X = +22)
  // ==========================================================================
  const addPerimeterSecurityWallX = (x1: number, x2: number, z: number): void => {
    const len = Math.abs(x2 - x1);
    const xm = (x1 + x2) * 0.5;
    // Concrete knee wall (0..1.15m)
    addBox(len, 1.15, 0.34, xm, 0.575, z, mats.sidewalkConcrete, {
      tileSize: 2.6,
      tag: 'perimeter-wall',
    });
    // Concrete stone cap
    addBox(len + 0.06, 0.1, 0.42, xm, 1.18, z, mats.sidewalkConcrete, {
      tileSize: 2.0,
      collide: false,
    });
    // Iron top rail & pillars
    addBox(len, 0.08, 0.08, xm, 2.85, z, mats.darkMetal, { collide: false });
    addBox(len, 0.06, 0.06, xm, 2.0, z, mats.darkMetal, { collide: false });
    const pillars = Math.max(2, Math.round(len / 4.4));
    for (let i = 0; i <= pillars; i++) {
      const px = x1 + ((x2 - x1) * i) / pillars;
      addBox(0.38, 3.0, 0.42, px, 1.5, z, mats.hotelStucco, {
        tileSize: 2.0,
        collide: false,
      });
    }
    // Tall invisible collision blocker so player cannot jump over perimeter
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(Math.min(x1, x2), 0, z - 0.25),
        new THREE.Vector3(Math.max(x1, x2), 3.4, z + 0.25)
      ),
      tag: 'perimeter-fence',
    });
  };

  const addPerimeterSecurityWallZ = (z1: number, z2: number, x: number): void => {
    const len = Math.abs(z2 - z1);
    const zm = (z1 + z2) * 0.5;
    addBox(0.34, 1.15, len, x, 0.575, zm, mats.sidewalkConcrete, {
      tileSize: 2.6,
      tag: 'perimeter-wall',
    });
    addBox(0.42, 0.1, len + 0.06, x, 1.18, zm, mats.sidewalkConcrete, {
      tileSize: 2.0,
      collide: false,
    });
    addBox(0.08, 0.08, len, x, 2.85, zm, mats.darkMetal, { collide: false });
    addBox(0.06, 0.06, len, x, 2.0, zm, mats.darkMetal, { collide: false });
    const pillars = Math.max(2, Math.round(len / 4.0));
    for (let i = 0; i <= pillars; i++) {
      const pz = z1 + ((z2 - z1) * i) / pillars;
      addBox(0.42, 3.0, 0.38, x, 1.5, pz, mats.hotelStucco, {
        tileSize: 2.0,
        collide: false,
      });
    }
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(x - 0.25, 0, Math.min(z1, z2)),
        new THREE.Vector3(x + 0.25, 3.4, Math.max(z1, z2))
      ),
      tag: 'perimeter-fence',
    });
  };

  addPerimeterSecurityWallX(-22.0, 22.0, 19.0);
  addPerimeterSecurityWallZ(3.0, 19.0, -22.0);
  addPerimeterSecurityWallZ(3.0, 19.0, 22.0);

  // ==========================================================================
  // 3. HOTEL EXTERIOR BUILDING SHELL + OPEN WINDOWS + PORTE-COCHÈRE + SIGN
  // ==========================================================================

  // North, West, East exterior hotel walls (full height to FACADE_H)
  addWallX(-22.0, 22.0, -19.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-north');
  addWallZ(-19.0, 3.0, -22.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-west');
  addWallZ(-19.0, 3.0, 22.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'hotel-east');

  // South Hotel Facade at Z = +3.0 with:
  //   - West Service Door: X [-16.8, -14.8] (2.0m wide, H 2.55m)
  //   - Suite 101 Open Window: X [-12.6, -9.4] (3.2m wide, sill 0.95..2.45m)
  //   - Main Lobby Double Entrance: X [-2.0, +2.0] (4.0m wide, H 2.75m)
  //   - Suite 102 Open Window: X [+6.8, +10.0] (3.2m wide, sill 0.95..2.45m)
  //   - Suite 103 Open Window: X [+14.6, +17.8] (3.2m wide, sill 0.95..2.45m)
  addWallX(-22.0, -16.8, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');
  addWallX(-16.8, -14.8, 3.0, EXT_T, 2.55, FACADE_H, mats.hotelStucco, 3.0, 'facade-lintel');
  addWallX(-14.8, -12.6, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Suite 101 open window
  addWallX(-12.6, -9.4, 3.0, EXT_T, 0, 0.95, mats.hotelStucco, 3.0, 'win-sill-101');
  addWallX(-12.6, -9.4, 3.0, EXT_T, 2.45, FACADE_H, mats.hotelStucco, 3.0, 'win-top-101');

  addWallX(-9.4, -2.0, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Main Lobby wide double entrance lintel
  addWallX(-2.0, 2.0, 3.0, EXT_T, 2.75, FACADE_H, mats.hotelStucco, 3.0, 'facade-entry-top');

  addWallX(2.0, 6.8, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Suite 102 open window
  addWallX(6.8, 10.0, 3.0, EXT_T, 0, 0.95, mats.hotelStucco, 3.0, 'win-sill-102');
  addWallX(6.8, 10.0, 3.0, EXT_T, 2.45, FACADE_H, mats.hotelStucco, 3.0, 'win-top-102');

  addWallX(10.0, 14.6, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Suite 103 open window
  addWallX(14.6, 17.8, 3.0, EXT_T, 0, 0.95, mats.hotelStucco, 3.0, 'win-sill-103');
  addWallX(14.6, 17.8, 3.0, EXT_T, 2.45, FACADE_H, mats.hotelStucco, 3.0, 'win-top-103');

  addWallX(17.8, 22.0, 3.0, EXT_T, 0, FACADE_H, mats.hotelStucco, 3.0, 'facade');

  // Window frames & shattered/open mullions on Suites 101, 102, 103
  const suiteWindows: Array<[number, number]> = [
    [-12.6, -9.4],
    [6.8, 10.0],
    [14.6, 17.8],
  ];
  for (const [wx1, wx2] of suiteWindows) {
    const wc = (wx1 + wx2) * 0.5;
    const ww = wx2 - wx1;
    // Stone sill & dark metal perimeter frame
    addBox(ww + 0.18, 0.1, 0.48, wc, 0.96, 3.02, mats.sidewalkConcrete, { collide: false });
    addBox(ww + 0.08, 0.08, 0.42, wc, 2.44, 3.0, mats.darkMetal, { collide: false });
    addBox(0.08, 1.5, 0.42, wx1 + 0.04, 1.7, 3.0, mats.darkMetal, { collide: false });
    addBox(0.08, 1.5, 0.42, wx2 - 0.04, 1.7, 3.0, mats.darkMetal, { collide: false });
    // Center thin mullion (leaves wide clear shooting/ADS sightlines on both halves!)
    addBox(0.05, 1.48, 0.1, wc, 1.7, 3.0, mats.darkMetal, { collide: false });
  }

  // Decorative 2nd-story facade window bays (Y: 4.5..6.4) for authentic hotel silhouette
  for (const fx of [-16.8, -11.0, 8.4, 16.2]) {
    addBox(2.9, 1.85, 0.14, fx, 5.45, 3.22, mats.darkMetal, {
      collide: false,
      shootable: false,
    });
    addBox(2.65, 1.62, 0.08, fx, 5.45, 3.28, mats.glassTinted, {
      collide: false,
      shootable: false,
    });
  }

  // Main Lobby Entrance Framing & Propped-Open Brass/Glass Double Doors
  addBox(0.14, 2.78, 0.44, -2.02, 1.39, 3.0, mats.darkMetal, { collide: false });
  addBox(0.14, 2.78, 0.44, 2.02, 1.39, 3.0, mats.darkMetal, { collide: false });
  addBox(4.2, 0.16, 0.46, 0, 2.76, 3.0, mats.brassTrim, { collide: false });
  // Swung-open decorative door leaves tucked neatly against side jambs (non-blocking)
  addBox(0.07, 2.65, 1.05, -2.1, 1.325, 2.42, mats.woodPanel, { collide: false });
  addBox(0.07, 2.65, 1.05, 2.1, 1.325, 2.42, mats.woodPanel, { collide: false });

  // West Service Entrance Metal Frame
  addBox(0.12, 2.58, 0.42, -16.82, 1.29, 3.0, mats.darkMetal, { collide: false });
  addBox(0.12, 2.58, 0.42, -14.78, 1.29, 3.0, mats.darkMetal, { collide: false });
  addBox(2.16, 0.12, 0.42, -15.8, 2.56, 3.0, mats.darkMetal, { collide: false });

  // PORTE-COCHÈRE COVERED ENTRANCE AWNING (X: -5.4..+5.4, Z: +3.0..+8.4)
  addBox(10.8, 0.48, 5.5, 0, 3.92, 5.75, mats.darkMetal, {
    tileSize: 2.2,
    collide: false,
    tag: 'porte-cochere-roof',
  });
  // Brass fascia trim along front & sides of awning
  addBox(10.9, 0.09, 0.08, 0, 3.72, 8.52, mats.brassTrim, { collide: false, shootable: false });
  addBox(10.9, 0.09, 0.08, 0, 4.14, 8.52, mats.brassTrim, { collide: false, shootable: false });
  // Two sturdy supporting columns at (-4.6, +8.0) and (+4.6, +8.0)
  for (const cx of [-4.6, 4.6]) {
    addBox(0.66, 3.7, 0.66, cx, 1.85, 8.0, mats.hotelStucco, {
      tileSize: 2.0,
      tag: 'awning-column',
    });
    addBox(0.8, 0.28, 0.8, cx, 0.14, 8.0, mats.sidewalkConcrete, { collide: false });
    addBox(0.76, 0.16, 0.76, cx, 3.62, 8.0, mats.brassTrim, { collide: false });
  }

  // BACKLIT "DREADVIEW HOTEL" FACADE SIGN (above porte-cochère)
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
  // Dark metal sign cabinet
  addBox(8.4, 2.05, 0.34, 0, 5.55, 3.32, mats.darkMetal, {
    collide: false,
    shootable: false,
  });
  const signFace = new THREE.Mesh(new THREE.PlaneGeometry(8.15, 1.88), signFaceMat);
  signFace.position.set(0, 5.55, 3.5);
  group.add(signFace);

  // ==========================================================================
  // 4. OUTDOOR COURTYARD TACTICAL COVER (2 VEHICLES, PLANTERS, CART, DUMPSTER)
  // ==========================================================================

  const addParkedVehicle = (
    cx: number,
    cz: number,
    isSuv: boolean,
    bodyMat: THREE.Material,
    facingDir: 1 | -1
  ): void => {
    const len = isSuv ? 4.4 : 4.25;
    const wid = isSuv ? 1.92 : 1.82;
    const lowerH = isSuv ? 0.86 : 0.72;
    const cabinH = isSuv ? 0.68 : 0.56;
    const cabinLen = isSuv ? 2.55 : 2.05;
    const cabinOffX = -facingDir * (isSuv ? 0.25 : 0.12);

    // Chassis lower body
    addBox(len, lowerH, wid, cx, 0.28 + lowerH * 0.5, cz, bodyMat, {
      collide: false,
      tag: 'vehicle-body',
    });
    // Upper greenhouse / cabin
    addBox(cabinLen, cabinH, wid - 0.2, cx + cabinOffX, 0.28 + lowerH + cabinH * 0.5, cz, bodyMat, {
      collide: false,
    });
    // Tinted windshield & side glass wrap
    addBox(
      cabinLen + 0.04,
      cabinH - 0.12,
      wid - 0.16,
      cx + cabinOffX,
      0.28 + lowerH + cabinH * 0.48,
      cz,
      mats.glassTinted,
      { collide: false, shootable: false }
    );
    // Front & rear dark bumpers
    addBox(0.22, 0.32, wid + 0.04, cx + facingDir * (len * 0.5 + 0.02), 0.36, cz, mats.darkMetal, {
      collide: false,
    });
    addBox(0.22, 0.32, wid + 0.04, cx - facingDir * (len * 0.5 + 0.02), 0.36, cz, mats.darkMetal, {
      collide: false,
    });

    // 4 wheels
    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
    wheelGeo.rotateX(Math.PI * 0.5);
    for (const wx of [-len * 0.32, len * 0.32]) {
      for (const wz of [-wid * 0.48, wid * 0.48]) {
        const w = new THREE.Mesh(wheelGeo, mats.darkMetal);
        w.position.set(cx + wx, 0.34, cz + wz);
        w.castShadow = true;
        w.receiveShadow = true;
        group.add(w);
      }
    }

    // Headlights (warm white) & taillights (red)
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
      addBox(0.06, 0.16, 0.32, cx + facingDir * (len * 0.5 + 0.01), 0.72, cz + lz, headMat, {
        collide: false,
        shootable: false,
      });
      addBox(0.06, 0.14, 0.34, cx - facingDir * (len * 0.5 + 0.01), 0.74, cz + lz, tailMat, {
        collide: false,
        shootable: false,
      });
    }

    // Single clean AABB collider for vehicle footprint
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(cx - len * 0.5 - 0.1, 0, cz - wid * 0.5 - 0.06),
        new THREE.Vector3(cx + len * 0.5 + 0.1, 0.28 + lowerH + cabinH, cz + wid * 0.5 + 0.06)
      ),
      tag: isSuv ? 'vehicle-suv' : 'vehicle-sedan',
    });
  };

  // Black Tactical SUV (West Courtyard) & Silver Sedan (East Courtyard)
  addParkedVehicle(-7.6, 11.4, true, mats.carPaintDark, 1);
  addParkedVehicle(9.6, 12.2, false, mats.carPaintSilver, -1);

  // Concrete Planters with Architectural Dark Shrubs
  const addPlanter = (px: number, pz: number, w: number, d: number): void => {
    addBox(w, 0.72, d, px, 0.36, pz, mats.sidewalkConcrete, {
      tileSize: 1.6,
      tag: 'planter',
    });
    addBox(w + 0.1, 0.09, d + 0.1, px, 0.74, pz, mats.sidewalkConcrete, {
      tileSize: 1.4,
      collide: false,
    });
    // Dark evergreen boxwood hedge mass
    addBox(w - 0.24, 0.62, d - 0.24, px, 1.04, pz, mats.foliage, {
      tileSize: 1.0,
      collide: false,
      shootable: false,
    });
  };

  addPlanter(-8.6, 4.7, 2.6, 0.95);
  addPlanter(8.6, 4.7, 2.6, 0.95);
  addPlanter(-15.0, 14.2, 2.5, 1.15);
  addPlanter(15.2, 15.2, 2.5, 1.15);

  // Brass Bellhop Luggage Cart near porte-cochère right side (+3.3, 5.1)
  addBox(1.15, 0.12, 0.7, 3.3, 0.16, 5.1, mats.brassTrim, { collide: false });
  addBox(0.05, 1.55, 0.05, 2.8, 0.92, 4.82, mats.brassTrim, { collide: false });
  addBox(0.05, 1.55, 0.05, 3.8, 0.92, 4.82, mats.brassTrim, { collide: false });
  addBox(1.06, 0.05, 0.05, 3.3, 1.68, 4.82, mats.brassTrim, { collide: false });
  addBox(0.62, 0.44, 0.44, 3.15, 0.44, 5.12, mats.sofaFabric, { tag: 'luggage-cart' });
  addBox(0.45, 0.34, 0.36, 3.55, 0.39, 5.12, mats.woodPanel, { collide: false });

  // Exterior Utility / Dumpster Alcove (West Courtyard, clear of West Service Door)
  addBox(2.2, 1.28, 1.3, -19.8, 0.64, 7.6, mats.darkMetal, {
    tileSize: 1.6,
    tag: 'dumpster',
  });
  addWallX(-21.8, -18.2, 9.2, 0.24, 0, 1.75, mats.sidewalkConcrete, 2.0, 'utility-screen');

  // ==========================================================================
  // 5. INDOOR GRAND LOBBY & RECEPTION (X: -7.5..+5.5, Z: -7.5..+3.0)
  // ==========================================================================

  // Lobby West Wall (X = -7.5): solid from Z = -4.4..+3.0, 2.0m doorway at Z = -6.4..-4.4, solid -7.5..-6.4
  addWallZ(-4.4, 3.0, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-west');
  addWallZ(-6.4, -4.4, -7.5, INT_T, 2.6, CEIL_H, mats.hotelWall, 2.6, 'lobby-west-lintel');
  addWallZ(-7.5, -6.4, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-west');

  // Lobby East Wall (X = +5.5): solid separating Lobby from Suite 102
  addWallZ(-7.5, 3.0, 5.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-east');

  // Lobby North Wall (Z = -7.5) with grand 3.6m archway into Main Corridor (X: -2.6..+1.0)
  addWallX(-7.5, -2.6, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-north-w');
  addWallX(-2.6, 1.0, -7.5, INT_T, 2.85, CEIL_H, mats.hotelWall, 2.6, 'lobby-arch-top');
  addWallX(1.0, 5.5, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'lobby-north-e');
  // Brass archway trim
  addBox(0.14, 2.85, 0.34, -2.6, 1.425, -7.5, mats.woodPanel, { collide: false });
  addBox(0.14, 2.85, 0.34, 1.0, 1.425, -7.5, mats.woodPanel, { collide: false });
  addBox(3.74, 0.14, 0.36, -0.8, 2.86, -7.5, mats.brassTrim, { collide: false });

  // 4 Grand Lobby Structural Columns
  const lobbyCols: Array<[number, number]> = [
    [-4.8, -0.4],
    [2.8, -0.4],
    [-4.8, -5.2],
    [2.8, -5.2],
  ];
  for (const [cx, cz] of lobbyCols) {
    addBox(0.56, CEIL_H, 0.56, cx, CEIL_H * 0.5, cz, mats.hotelWall, {
      tileSize: 2.2,
      tag: 'lobby-column',
    });
    addBox(0.68, 0.2, 0.68, cx, 0.1, cz, mats.woodPanel, { collide: false });
    addBox(0.64, 0.12, 0.64, cx, CEIL_H - 0.06, cz, mats.brassTrim, { collide: false });
  }

  // L-Shaped Mahogany & Marble Reception Counter (East Lobby)
  // Front counter: X [+1.4..+5.1], Z = -2.6
  addBox(3.7, 1.06, 0.68, 3.25, 0.53, -2.6, mats.woodPanel, {
    tileSize: 1.6,
    tag: 'reception-desk',
  });
  addBox(3.84, 0.08, 0.82, 3.25, 1.08, -2.6, mats.lobbyMarble, {
    tileSize: 1.6,
    collide: false,
  });
  // Side return: X = +1.4, Z [-5.1..-2.9]
  addBox(0.62, 1.06, 2.2, 1.4, 0.53, -4.0, mats.woodPanel, {
    tileSize: 1.6,
    tag: 'reception-return',
  });
  addBox(0.74, 0.08, 2.28, 1.4, 1.08, -4.0, mats.lobbyMarble, {
    tileSize: 1.6,
    collide: false,
  });
  // Desktop reception monitors & brass desk bell
  for (const mx of [2.5, 4.0]) {
    addBox(0.46, 0.32, 0.05, mx, 1.32, -2.65, mats.darkMetal, { collide: false });
    addBox(0.14, 0.14, 0.12, mx, 1.16, -2.65, mats.darkMetal, { collide: false });
  }
  // Key-rack walnut wall cabinet behind reception (at Z = -7.25, X = +3.4)
  addBox(2.8, 1.7, 0.18, 3.4, 1.75, -7.28, mats.woodPanel, { collide: false });

  // Lobby Lounge Seating Cover (West Lobby)
  // Sofa facing East at (-6.2, -2.8)
  addBox(0.95, 0.44, 2.25, -6.2, 0.22, -2.8, mats.sofaFabric, { tag: 'lobby-sofa' });
  addBox(0.24, 0.86, 2.25, -6.58, 0.43, -2.8, mats.sofaFabric, { collide: false });
  // Low marble coffee table at (-4.3, -2.8)
  addBox(0.85, 0.44, 1.45, -4.3, 0.22, -2.8, mats.lobbyMarble, { tag: 'coffee-table' });

  // ==========================================================================
  // 6. MAIN GUEST CORRIDOR (Z: -11.0..-7.5, 3.5m wide) & 3 ENTERABLE SUITES
  // ==========================================================================

  // Helper to mount a numbered brass room plaque + open walnut door leaf
  const addGuestDoor = (
    doorCenterX: number,
    wallZ: number,
    roomNumber: string,
    plaqueOffsetX: number,
    plaqueFaceDir: 1 | -1
  ): void => {
    // Dark wood doorway jambs
    addBox(0.1, 2.55, 0.3, doorCenterX - 1.0, 1.275, wallZ, mats.woodPanel, { collide: false });
    addBox(0.1, 2.55, 0.3, doorCenterX + 1.0, 1.275, wallZ, mats.woodPanel, { collide: false });
    addBox(2.12, 0.12, 0.32, doorCenterX, 2.56, wallZ, mats.woodPanel, { collide: false });

    // Swung-open walnut guest door tucked cleanly against side jamb (non-blocking)
    addBox(0.06, 2.48, 0.96, doorCenterX + 0.96, 1.24, wallZ - plaqueFaceDir * 0.56, mats.woodPanel, {
      collide: false,
    });
    // Brass door handle
    addBox(0.12, 0.04, 0.14, doorCenterX + 0.96, 1.05, wallZ - plaqueFaceDir * 0.9, mats.brassTrim, {
      collide: false,
      shootable: false,
    });

    // Numbered room plaque
    const pTex = trackTex(createRoomPlaqueTexture(roomNumber));
    const pMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: pTex,
        roughness: 0.35,
        metalness: 0.5,
      })
    );
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.16), pMat);
    plaque.position.set(doorCenterX + plaqueOffsetX, 1.72, wallZ + plaqueFaceDir * 0.135);
    if (plaqueFaceDir < 0) plaque.rotation.y = Math.PI;
    group.add(plaque);
  };

  // Helper to furnish a hotel guest suite with bed, nightstands, desk, and tiled bathroom alcove
  const addHotelBed = (cx: number, cz: number, rotY = 0): void => {
    const isRot = Math.abs(Math.sin(rotY)) > 0.5;
    const w = isRot ? 2.15 : 1.75;
    const d = isRot ? 1.75 : 2.15;
    // Walnut base frame
    addBox(w, 0.28, d, cx, 0.14, cz, mats.woodPanel, { collide: false });
    // Mattress + linen bedspread
    addBox(w - 0.06, 0.34, d - 0.06, cx, 0.45, cz, mats.bedFabric, {
      tileSize: 1.4,
      collide: false,
    });
    // Headboard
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
    // Single clean collider for bed
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(cx - w * 0.5, 0, cz - d * 0.5),
        new THREE.Vector3(cx + w * 0.5, 0.7, cz + d * 0.5)
      ),
      tag: 'hotel-bed',
    });
  };

  // --- SUITE 101 (SW Enterable Suite: X -14.5..-7.5, Z -4.0..+3.0) ---
  // West wall of Suite 101 (X = -14.5, Z = -4.0..+3.0)
  addWallZ(-4.0, 3.0, -14.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's101-west');
  // North wall of Suite 101 (Z = -4.0) with 2.0m doorway at X [-10.8..-8.8]
  addWallX(-14.5, -10.8, -4.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's101-north-w');
  addWallX(-10.8, -8.8, -4.0, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's101-door-top');
  addWallX(-8.8, -7.5, -4.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's101-north-e');
  addGuestDoor(-9.8, -4.0, '101', 1.35, -1);

  // Suite 101 Tiled Bathroom Alcove (NW corner: X -14.5..-12.0, Z -4.0..-1.8)
  addBox(2.4, 0.03, 2.1, -13.25, 0.015, -2.9, mats.bathTile, {
    tileSize: 1.4,
    collide: false,
    castShadow: false,
  });
  addWallZ(-4.0, -2.6, -12.0, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's101-bath-e');
  addWallX(-14.5, -13.2, -1.8, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's101-bath-s');
  // Bathroom ceramic vanity sink
  addBox(0.55, 0.85, 1.0, -14.1, 0.425, -3.1, mats.lobbyMarble, { tag: 'vanity' });

  // Suite 101 Bed & Writing Desk
  addHotelBed(-13.2, 0.6, Math.PI * 0.5);
  addBox(0.68, 0.78, 1.6, -8.1, 0.39, -0.4, mats.woodPanel, { tileSize: 1.4, tag: 'suite-desk' });

  // --- SUITE 102 (SE Central Enterable Suite: X +5.5..+12.8, Z -7.5..+3.0) ---
  // North wall along Main Corridor (Z = -7.5) with 2.0m doorway at X [+7.4..+9.4]
  addWallX(5.5, 7.4, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's102-north-w');
  addWallX(7.4, 9.4, -7.5, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's102-door-top');
  addWallX(9.4, 12.8, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's102-north-e');
  // Divider between Suite 102 & Suite 103 (X = +12.8, Z = -7.5..+3.0)
  addWallZ(-7.5, 3.0, 12.8, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's102-103-div');
  addGuestDoor(8.4, -7.5, '102', -1.35, -1);

  // Suite 102 Tiled Bathroom Alcove (NE corner: X +10.2..+12.8, Z -7.5..-4.6)
  addBox(2.5, 0.03, 2.8, 11.5, 0.015, -6.05, mats.bathTile, {
    tileSize: 1.4,
    collide: false,
    castShadow: false,
  });
  addWallZ(-7.5, -5.8, 10.2, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's102-bath-w');
  addWallX(11.4, 12.8, -4.6, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's102-bath-s');
  addBox(0.55, 0.85, 1.1, 12.35, 0.425, -6.2, mats.lobbyMarble, { tag: 'vanity' });

  // Suite 102 Bed, Nightstand & Credenza Desk
  addHotelBed(11.4, -1.4, -Math.PI * 0.5);
  addBox(0.65, 0.78, 1.8, 6.05, 0.39, -1.6, mats.woodPanel, { tileSize: 1.4, tag: 'suite-desk' });

  // --- SUITE 103 (Far East Enterable Suite: X +12.8..+22.0, Z -7.5..+3.0) ---
  // North wall along Main Corridor (Z = -7.5) with 2.0m doorway at X [+15.0..+17.0]
  addWallX(12.8, 15.0, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's103-north-w');
  addWallX(15.0, 17.0, -7.5, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's103-door-top');
  addWallX(17.0, 22.0, -7.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's103-north-e');
  addGuestDoor(16.0, -7.5, '103', -1.35, -1);

  // Suite 103 Tiled Bathroom Alcove (NE corner: X +19.2..+22.0, Z -7.5..-4.6)
  addBox(2.7, 0.03, 2.8, 20.6, 0.015, -6.05, mats.bathTile, {
    tileSize: 1.4,
    collide: false,
    castShadow: false,
  });
  addWallZ(-7.5, -5.8, 19.2, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's103-bath-w');
  addWallX(20.5, 22.0, -4.6, 0.16, 0, CEIL_H, mats.bathTile, 1.8, 's103-bath-s');
  addBox(0.55, 0.85, 1.1, 21.5, 0.425, -6.2, mats.lobbyMarble, { tag: 'vanity' });

  // Suite 103 Bed, Desk & Lounge Chair
  addHotelBed(20.4, -1.2, -Math.PI * 0.5);
  addBox(0.65, 0.78, 1.8, 13.35, 0.39, -1.5, mats.woodPanel, { tileSize: 1.4, tag: 'suite-desk' });
  addBox(0.9, 0.78, 0.9, 13.6, 0.39, 1.5, mats.sofaFabric, { tag: 'suite-chair' });

  // ==========================================================================
  // 7. NORTH WING: SUITE 104 + REAR SERVICE / STAIRWELL FLANK LOOP
  // ==========================================================================

  // North Corridor Wall (Z = -11.0, X: -14.5..+22.0) with:
  //   - Suite 104 Doorway: X [-1.8..+0.2] (2.0m wide)
  //   - East Service Flank Passage: X [+17.5..+20.5] (3.0m wide)
  addWallX(-14.5, -1.8, -11.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'corr-north-w');
  addWallX(-1.8, 0.2, -11.0, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's104-door-top');
  addWallX(0.2, 17.5, -11.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'corr-north-mid');
  addWallX(17.5, 20.5, -11.0, INT_T, 2.75, CEIL_H, mats.hotelWall, 2.6, 'east-flank-top');
  addWallX(20.5, 22.0, -11.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 'corr-north-e');
  addGuestDoor(-0.8, -11.0, '104', 1.35, 1);

  // Suite 104 West Wall (X = -6.5, Z: -19.0..-11.0) — solid
  addWallZ(-19.0, -11.0, -6.5, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's104-west');

  // Suite 104 East Wall (X = +8.0, Z: -19.0..-11.0) with Rear Flank Door at Z [-16.5..-14.5]
  addWallZ(-19.0, -16.5, 8.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's104-east-n');
  addWallZ(-16.5, -14.5, 8.0, INT_T, 2.55, CEIL_H, mats.hotelWall, 2.6, 's104-east-top');
  addWallZ(-14.5, -11.0, 8.0, INT_T, 0, CEIL_H, mats.hotelWall, 2.6, 's104-east-s');

  // Suite 104 Furnishings (Executive Suite / Conference CQB room)
  addHotelBed(-4.5, -16.2, Math.PI * 0.5);
  addBox(2.6, 0.78, 1.1, 3.2, 0.39, -15.2, mats.woodPanel, { tileSize: 1.5, tag: 'conf-table' });
  addBox(0.85, 0.8, 1.8, 0.4, 0.4, -17.6, mats.sofaFabric, { tag: 's104-sofa' });

  // East Service Wing Cover (X: +8.0..+22.0, Z: -19.0..-11.0)
  // Low linen cart & service shelving
  addBox(1.4, 1.15, 0.75, 13.4, 0.575, -14.8, mats.darkMetal, { tag: 'service-cart' });
  addBox(0.7, 2.0, 2.4, 21.3, 1.0, -15.5, mats.darkMetal, { tag: 'service-shelf' });

  // West Service Wing & Stairwell Flank (X: -22.0..-14.5, Z: -19.0..+3.0)
  // Stylized concrete stairwell core in NW corner (X: -22.0..-18.6, Z: -19.0..-13.5)
  addBox(3.2, 1.25, 4.4, -20.2, 0.625, -16.6, mats.sidewalkConcrete, {
    tileSize: 1.8,
    tag: 'stair-landing',
  });
  // Stepped stair treads climbing north (visual architectural detail)
  for (let s = 0; s < 6; s++) {
    addBox(1.8, 0.2, 0.34, -19.6, 0.1 + s * 0.2, -14.2 + s * 0.34, mats.sidewalkConcrete, {
      collide: false,
    });
  }
  // Brass/steel stair handrail
  addBox(0.06, 0.06, 2.4, -18.75, 1.35, -13.2, mats.darkMetal, { collide: false });
  // Service corridor tactical cover: laundry cart & utility crate
  addBox(1.2, 1.05, 0.78, -19.6, 0.525, -5.2, mats.darkMetal, { tag: 'laundry-cart' });
  addBox(0.9, 0.85, 0.9, -20.8, 0.425, -1.2, mats.woodPanel, { tag: 'utility-crate' });

  // Corridor side console table for subtle mid-hall CQB cover
  addBox(1.8, 0.85, 0.58, 3.6, 0.425, -10.55, mats.woodPanel, { tag: 'hall-console' });

  // ==========================================================================
  // 8. LIGHTING, WARM SCONCES, EXIT SIGNS & ATMOSPHERIC PARTICLES
  // ==========================================================================
  const fog = new THREE.FogExp2(0x1b2128, 0.015);
  scene.fog = fog;
  scene.background = new THREE.Color(0x28323d);

  const hemiLight = new THREE.HemisphereLight(0x9ab0c7, 0x2c2b29, 0.72);
  group.add(hemiLight);

  // Outdoor directional sun / moonlight casting crisp shadows across courtyard & through suite windows!
  const sunLight = new THREE.DirectionalLight(0xdde8f2, 2.4);
  sunLight.position.set(16.0, 24.0, 28.0);
  sunLight.target.position.set(0.0, 0.0, 2.0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 4.0;
  sunLight.shadow.camera.far = 75.0;
  sunLight.shadow.camera.left = -28;
  sunLight.shadow.camera.right = 28;
  sunLight.shadow.camera.top = 26;
  sunLight.shadow.camera.bottom = -26;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.028;
  group.add(sunLight);
  group.add(sunLight.target);

  // Interior & Exterior Architectural Light Fixtures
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

  // Porte-cochère warm exterior downlights + courtyard lamp posts
  addFixture(-2.6, 3.64, 6.2, 'exterior', 0xffd599, 6.0, 16.0);
  addFixture(2.6, 3.64, 6.2, 'exterior', 0xffd599, 6.0, 16.0);
  addFixture(-11.5, 3.5, 4.2, 'exterior', 0xffe0ad, 4.5, 14.0);
  addFixture(11.5, 3.5, 4.2, 'exterior', 0xffe0ad, 4.5, 14.0);

  // Grand Lobby warm recessed ceiling chandeliers/lights
  addFixture(-1.2, CEIL_H - 0.16, 0.2, 'lobby', 0xffe4b8, 7.5, 16.0);
  addFixture(2.8, CEIL_H - 0.16, -3.6, 'lobby', 0xffdca4, 6.5, 14.0);
  addFixture(-4.2, CEIL_H - 0.16, -4.4, 'lobby', 0xffe0ac, 6.0, 14.0);

  // Main Guest Corridor warm moody wall sconces
  addFixture(-9.0, 2.75, -10.8, 'corridor', 0xffcf88, 5.2, 13.0);
  addFixture(1.5, 2.75, -10.8, 'corridor', 0xffcf88, 5.2, 13.0);
  addFixture(11.5, 2.75, -10.8, 'corridor', 0xffcf88, 5.2, 13.0, true);

  // Guest Suites & North Wing warm lamps
  addFixture(-11.0, CEIL_H - 0.18, -0.8, 'suite', 0xffd89c, 4.8, 12.0);
  addFixture(8.8, CEIL_H - 0.18, -1.8, 'suite', 0xffd89c, 4.8, 12.0);
  addFixture(16.8, CEIL_H - 0.18, -1.8, 'suite', 0xffd89c, 4.8, 12.0);
  addFixture(0.5, CEIL_H - 0.18, -15.2, 'suite', 0xffd598, 5.2, 13.0);

  // West & East Service Wing cool utilitarian fluorescent lights
  addFixture(-17.8, CEIL_H - 0.16, -6.5, 'service', 0xd6ece2, 4.5, 13.0, true);
  addFixture(14.8, CEIL_H - 0.16, -15.2, 'service', 0xd6ece2, 4.2, 13.0);

  // Glowing Red Emergency EXIT Signs (Lobby Arch & West Service Stairwell)
  const exitMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff3b24,
      emissive: 0xff2814,
      emissiveIntensity: 2.4,
      roughness: 0.3,
    })
  );
  const exitLocations: Array<[number, number, number]> = [
    [-0.8, 3.12, -7.28], // Lobby north arch
    [-15.8, 2.86, 2.75], // West service exit door
    [-18.0, 2.95, -11.2], // Stairwell flank
  ];
  const exitLights: THREE.PointLight[] = [];
  for (const [ex, ey, ez] of exitLocations) {
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.2, 0.1), exitMat);
    sign.position.set(ex, ey, ez);
    group.add(sign);
    const el = new THREE.PointLight(0xff331c, 1.5, 9.0, 2.0);
    el.position.set(ex, ey - 0.12, ez + 0.18);
    group.add(el);
    exitLights.push(el);
  }

  // Atmospheric Drifting Dust / Fine Courtyard Mist Motes
  const DUST_COUNT = 340;
  const dustPositions = new Float32Array(DUST_COUNT * 3);
  const dustBase = new Float32Array(DUST_COUNT * 3);
  const dustPhases = new Float32Array(DUST_COUNT);
  for (let i = 0; i < DUST_COUNT; i++) {
    const x = (Math.random() - 0.5) * 42;
    const y = 0.25 + Math.random() * 4.2;
    const z = -18 + Math.random() * 36;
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
  const softParticleTex = trackTex(createSoftParticleTexture());
  const dustMat = trackMat(
    new THREE.PointsMaterial({
      map: softParticleTex,
      color: 0xdce2e8,
      size: 0.055,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  group.add(dustPoints);

  // ==========================================================================
  // 9. 10 REACTIVE HINGED STEEL SILHOUETTE TARGETS
  // ==========================================================================
  const targets = new Map<string, SteelTargetEntity>();
  const targetList: SteelTargetEntity[] = [];

  const torsoGeo = new THREE.BoxGeometry(0.46, 0.62, 0.028);
  const headGeo = new THREE.BoxGeometry(0.2, 0.22, 0.028);
  const postGeo = new THREE.BoxGeometry(0.065, 0.92, 0.04);
  const baseCrossGeo = new THREE.BoxGeometry(0.56, 0.05, 0.52);

  const targetPlacements: Array<{ x: number; z: number; yaw: number }> = [
    { x: -4.2, z: 10.6, yaw: 0.2 }, // 1. Outdoor Courtyard west behind SUV
    { x: 6.5, z: 11.4, yaw: -0.35 }, // 2. Outdoor Courtyard east near Sedan
    { x: -1.2, z: 0.8, yaw: 0.1 }, // 3. Grand Lobby entrance sightline
    { x: 2.8, z: -4.4, yaw: -0.25 }, // 4. Grand Lobby behind reception counter
    { x: -11.0, z: 1.4, yaw: 0.0 }, // 5. Suite 101 courtyard-facing window
    { x: 8.4, z: 1.4, yaw: 0.0 }, // 6. Suite 102 courtyard-facing window
    { x: 16.2, z: 1.4, yaw: 0.0 }, // 7. Suite 103 courtyard-facing window
    { x: 13.8, z: -9.2, yaw: -Math.PI * 0.5 }, // 8. Main Guest Corridor east vista
    { x: -3.2, z: -15.4, yaw: 0.25 }, // 9. Suite 104 north room
    { x: -18.2, z: -8.5, yaw: 0.15 }, // 10. West Service / Stairwell flank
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
  // 10. BULLET HOLE DECALS (RING BUFFER MAX 60) & IMPACT SPARK/DUST POOL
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
  // 11. TACTICAL INDOOR + OUTDOOR ENEMY SPAWNS (ALL VERIFIED CLEAR OF COLLIDERS)
  // ==========================================================================
  const enemySpawns: EnemySpawnSpec[] = [
    {
      id: 'hotel-courtyard-w',
      position: [-3.2, 0, 8.2],
      patrol: [
        [-3.2, 0, 8.2],
        [-11.5, 0, 8.2],
        [-11.5, 0, 14.2],
      ],
      zone: 'Courtyard West',
    },
    {
      id: 'hotel-courtyard-e',
      position: [5.8, 0, 8.8],
      patrol: [
        [5.8, 0, 8.8],
        [13.5, 0, 8.8],
        [13.5, 0, 14.2],
      ],
      zone: 'Courtyard East',
    },
    {
      id: 'hotel-lobby',
      position: [-1.5, 0, -3.5],
      patrol: [
        [-1.5, 0, -3.5],
        [-1.5, 0, 1.0],
        [-0.8, 0, -6.2],
      ],
      zone: 'Grand Lobby',
    },
    {
      id: 'hotel-corridor',
      position: [4.0, 0, -9.2],
      patrol: [
        [4.0, 0, -9.2],
        [-8.0, 0, -9.2],
        [14.0, 0, -9.2],
      ],
      zone: 'Guest Corridor',
    },
    {
      id: 'hotel-suite-101',
      position: [-10.4, 0, -1.2],
      patrol: [
        [-10.4, 0, -1.2],
        [-10.4, 0, 0.8],
        [-9.8, 0, -2.6],
      ],
      zone: 'Suite 101',
    },
    {
      id: 'hotel-suite-102',
      position: [8.2, 0, -3.5],
      patrol: [
        [8.2, 0, -3.5],
        [8.2, 0, 0.6],
        [8.2, 0, -6.0],
      ],
      zone: 'Suite 102',
    },
    {
      id: 'hotel-suite-103',
      position: [16.4, 0, -3.2],
      patrol: [
        [16.4, 0, -3.2],
        [16.4, 0, 0.6],
        [16.4, 0, -6.0],
      ],
      zone: 'Suite 103',
    },
    {
      id: 'hotel-service-flank',
      position: [-17.2, 0, -3.0],
      patrol: [
        [-17.2, 0, -3.0],
        [-17.2, 0, -12.5],
        [-16.0, 0, 1.2],
      ],
      zone: 'Service Wing',
    },
  ];

  // ==========================================================================
  // 12. LIGHTING PRESET CONTROLLER (OVERCAST CQB / NIGHT RAID / HARSH SUN)
  // ==========================================================================
  let currentPreset: BodycamSettings['lightingPreset'] = initialPreset;

  const setLightingPreset = (preset: BodycamSettings['lightingPreset']): void => {
    currentPreset = preset;

    if (preset === 'overcast_cqb') {
      fog.color.setHex(0x28323d);
      fog.density = 0.015;
      scene.background = new THREE.Color(0x3a4856);

      sunLight.color.setHex(0xdce7f2);
      sunLight.intensity = 2.4;
      hemiLight.color.setHex(0x9ab0c7);
      hemiLight.groundColor.setHex(0x2d2c2a);
      hemiLight.intensity = 0.72;

      signFaceMat.emissiveIntensity = 1.65;
      dustMat.opacity = 0.3;

      for (const f of fixtures) {
        const scale = f.zone === 'exterior' ? 1.0 : f.zone === 'lobby' ? 1.05 : 0.95;
        f.light.intensity = f.baseIntensity * scale;
        f.bulbMat.emissiveIntensity = 2.2;
      }
      for (const el of exitLights) el.intensity = 1.6;
      exitMat.emissiveIntensity = 2.2;
    } else if (preset === 'night_raid') {
      fog.color.setHex(0x06090e);
      fog.density = 0.025;
      scene.background = new THREE.Color(0x060a12);

      sunLight.color.setHex(0x4b70a8);
      sunLight.intensity = 0.45;
      hemiLight.color.setHex(0x1a2840);
      hemiLight.groundColor.setHex(0x080a0d);
      hemiLight.intensity = 0.2;

      signFaceMat.emissiveIntensity = 2.6;
      dustMat.opacity = 0.16;

      for (const f of fixtures) {
        if (f.zone === 'exterior') {
          f.light.intensity = f.baseIntensity * 0.95;
          f.bulbMat.emissiveIntensity = 2.4;
        } else if (f.zone === 'lobby') {
          f.light.intensity = f.baseIntensity * 0.32;
          f.bulbMat.emissiveIntensity = 0.9;
        } else if (f.zone === 'corridor') {
          f.light.intensity = f.baseIntensity * 0.25;
          f.bulbMat.emissiveIntensity = 0.75;
        } else {
          f.light.intensity = f.baseIntensity * 0.1;
          f.bulbMat.emissiveIntensity = 0.25;
        }
      }
      for (const el of exitLights) el.intensity = 4.2;
      exitMat.emissiveIntensity = 3.8;
    } else {
      // harsh_sun: crisp bright daylight courtyard vs moody dark hotel interior contrast
      fog.color.setHex(0x9fb5c9);
      fog.density = 0.0085;
      scene.background = new THREE.Color(0x8fb4d6);

      sunLight.color.setHex(0xfff1d4);
      sunLight.intensity = 4.6;
      hemiLight.color.setHex(0xdbe8f5);
      hemiLight.groundColor.setHex(0x3a352c);
      hemiLight.intensity = 0.85;

      signFaceMat.emissiveIntensity = 0.95;
      dustMat.opacity = 0.38;

      for (const f of fixtures) {
        const scale = f.zone === 'exterior' ? 0.35 : 0.72;
        f.light.intensity = f.baseIntensity * scale;
        f.bulbMat.emissiveIntensity = f.zone === 'exterior' ? 0.7 : 1.4;
      }
      for (const el of exitLights) el.intensity = 1.2;
      exitMat.emissiveIntensity = 1.8;
    }
  };

  // ==========================================================================
  // 13. LEVEL CONTEXT ASSEMBLY & CLEAN DISPOSE
  // ==========================================================================
  const levelContext: LevelContext = {
    mapId: 'hotel',
    group,
    colliders,
    shootableMeshes,
    spawnPosition: new THREE.Vector3(0, 0, 15.6),
    spawnYaw: 0,
    targetsHitCount: 0,
    totalTargets: targetList.length,
    enemySpawns,

    update(dt: number, elapsed: number): void {
      const clampedDt = Math.min(dt, 0.05);

      // 1. Subtle flickering on selected corridor/service fixtures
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

      // 2. Drifting atmospheric dust/mist particles
      const posAttr = dustGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < DUST_COUNT; i++) {
        const ph = dustPhases[i];
        posAttr.setXYZ(
          i,
          dustBase[i * 3] + Math.sin(elapsed * 0.26 + ph) * 0.35,
          dustBase[i * 3 + 1] + Math.sin(elapsed * 0.18 + ph * 1.3) * 0.16,
          dustBase[i * 3 + 2] + Math.cos(elapsed * 0.22 + ph * 0.8) * 0.35
        );
      }
      posAttr.needsUpdate = true;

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

  setLightingPreset(initialPreset);
  return levelContext;
}
