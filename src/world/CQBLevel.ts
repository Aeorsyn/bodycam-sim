import * as THREE from 'three';
import type {
  BodycamSettings,
  ColliderBox,
  EnemySpawnSpec,
  LevelContext,
  TargetHitResult,
} from '../types/bodycam';
import { createProceduralMaterialLibrary, type ProceduralMaterialLibrary } from './ProceduralTextures';
import { createAtmosphericLife } from './AtmosphericLife';

// ============================================================================
// Geometry & Procedural Texture Helpers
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
      if (k === 1 && rnd() > 0.45) {
        const bAng = ang + (rnd() > 0.5 ? 0.55 : -0.55);
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(bAng) * (12 + rnd() * 14), y + Math.sin(bAng) * (12 + rnd() * 14));
        ctx.moveTo(x, y);
      }
    }
    ctx.stroke();
  }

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

/** Soft volumetric light shaft gradient texture with subtle boarded-window slats & haze falloff */
function createSunbeamTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  // Smooth multi-stop vertical attenuation from clerestory opening down to warehouse floor
  const vGrad = ctx.createLinearGradient(0, 0, 0, 256);
  vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  vGrad.addColorStop(0.06, 'rgba(255, 255, 255, 0.58)');
  vGrad.addColorStop(0.18, 'rgba(255, 255, 255, 0.88)');
  vGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.44)');
  vGrad.addColorStop(0.75, 'rgba(255, 255, 255, 0.14)');
  vGrad.addColorStop(0.92, 'rgba(255, 255, 255, 0.03)');
  vGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle internal volumetric ray striations (boarded-window light fingers)
  ctx.globalCompositeOperation = 'destination-in';
  const hGrad = ctx.createLinearGradient(0, 0, 256, 0);
  hGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  hGrad.addColorStop(0.12, 'rgba(255, 255, 255, 0.28)');
  hGrad.addColorStop(0.24, 'rgba(255, 255, 255, 0.85)');
  hGrad.addColorStop(0.36, 'rgba(255, 255, 255, 0.48)');
  hGrad.addColorStop(0.5, 'rgba(255, 255, 255, 1.0)');
  hGrad.addColorStop(0.66, 'rgba(255, 255, 255, 0.54)');
  hGrad.addColorStop(0.78, 'rgba(255, 255, 255, 0.82)');
  hGrad.addColorStop(0.9, 'rgba(255, 255, 255, 0.24)');
  hGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Soft vertical & radial-feathered volumetric cone texture for exterior floodlight towers */
function createFloodConeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  const vGrad = ctx.createLinearGradient(0, 0, 0, 256);
  vGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  vGrad.addColorStop(0.05, 'rgba(255, 255, 255, 0.82)');
  vGrad.addColorStop(0.24, 'rgba(255, 255, 255, 0.44)');
  vGrad.addColorStop(0.56, 'rgba(255, 255, 255, 0.16)');
  vGrad.addColorStop(0.84, 'rgba(255, 255, 255, 0.04)');
  vGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, 128, 256);

  // Subtle vertical beam striations around the cylinder circumference for airy haze variation
  ctx.globalCompositeOperation = 'destination-in';
  const hGrad = ctx.createLinearGradient(0, 0, 128, 0);
  hGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.72)');
  hGrad.addColorStop(0.18, 'rgba(255, 255, 255, 0.96)');
  hGrad.addColorStop(0.35, 'rgba(255, 255, 255, 0.68)');
  hGrad.addColorStop(0.52, 'rgba(255, 255, 255, 1.0)');
  hGrad.addColorStop(0.7, 'rgba(255, 255, 255, 0.74)');
  hGrad.addColorStop(0.86, 'rgba(255, 255, 255, 0.94)');
  hGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.72)');
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 0, 128, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.needsUpdate = true;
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

/** Procedural weathered outdoor concrete/asphalt loading apron texture */
function createAsphaltApronTexture(): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  let s = 0x51a9c3;
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  ctx.fillStyle = '#33363a';
  ctx.fillRect(0, 0, size, size);

  // Subtle aggregate & tarmac mottling
  for (let i = 0; i < 9500; i++) {
    const x = (rnd() * size) | 0;
    const y = (rnd() * size) | 0;
    const v = 34 + ((rnd() * 38) | 0);
    ctx.fillStyle = `rgb(${v},${v + 1},${v + 2})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Soft dark tire/oil smudges
  for (let i = 0; i < 14; i++) {
    const gx = rnd() * size;
    const gy = rnd() * size;
    const r = 24 + rnd() * 56;
    const g = ctx.createRadialGradient(gx, gy, 2, gx, gy, r);
    g.addColorStop(0, 'rgba(14, 15, 17, 0.24)');
    g.addColorStop(1, 'rgba(14, 15, 17, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(gx, gy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Expansion joint seams
  ctx.strokeStyle = 'rgba(15, 16, 18, 0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, 2);
  ctx.lineTo(size, 2);
  ctx.moveTo(2, 0);
  ctx.lineTo(2, size);
  ctx.stroke();

  // Hairline surface cracks
  ctx.strokeStyle = 'rgba(18, 19, 21, 0.42)';
  ctx.lineWidth = 1.2;
  for (let i = 0; i < 7; i++) {
    let x = rnd() * size;
    let y = rnd() * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rnd() - 0.5) * 48;
      y += (rnd() - 0.5) * 48;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 12;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural alpha-tested chain-link fence diamond mesh texture */
function createChainLinkTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  ctx.strokeStyle = '#9aa3aa';
  ctx.lineWidth = 3.2;
  const step = 32;
  for (let i = -size; i <= size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i - size, size);
    ctx.stroke();
  }

  // Highlight crossings for metallic glint
  ctx.fillStyle = '#c5cdd4';
  for (let y = 0; y <= size; y += step * 0.5) {
    for (let x = 0; x <= size; x += step * 0.5) {
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural corrugated steel shipping container texture (vertical ribs + paint wear + rust streaks) */
function createCorrugatedContainerTexture(baseHex: string, seed: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  let s = seed >>> 0;
  const rnd = (): number => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Vertical corrugated ribs (16 ribs across tile)
  const ribW = size / 16;
  for (let i = 0; i < 16; i++) {
    const x = i * ribW;
    const g = ctx.createLinearGradient(x, 0, x + ribW, 0);
    g.addColorStop(0.0, 'rgba(0,0,0,0.34)');
    g.addColorStop(0.22, 'rgba(255,255,255,0.14)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.03)');
    g.addColorStop(0.78, 'rgba(0,0,0,0.28)');
    g.addColorStop(1.0, 'rgba(0,0,0,0.38)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, ribW, size);
  }

  // Weathering grime & rust streaks near bottom and top rails
  const topBot = ctx.createLinearGradient(0, 0, 0, size);
  topBot.addColorStop(0.0, 'rgba(18, 14, 12, 0.32)');
  topBot.addColorStop(0.15, 'rgba(0, 0, 0, 0)');
  topBot.addColorStop(0.82, 'rgba(0, 0, 0, 0)');
  topBot.addColorStop(1.0, 'rgba(32, 20, 12, 0.45)');
  ctx.fillStyle = topBot;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 38; i++) {
    const rx = rnd() * size;
    const ry = rnd() * size * 0.7;
    const rw = 3 + rnd() * 10;
    const rh = 30 + rnd() * 140;
    ctx.fillStyle = `rgba(92, 46, 22, ${(0.08 + rnd() * 0.16).toFixed(2)})`;
    ctx.fillRect(rx, ry, rw, rh);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 12;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Procedural industrial stenciled bay sign texture ("BAY 01" - "BAY 04") */
function createBaySignTexture(label: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const ctx = c.getContext('2d')!;

  // Weathered yellow/amber industrial placard background
  ctx.fillStyle = '#c89b28';
  ctx.fillRect(0, 0, 512, 160);

  // Dark border frame
  ctx.strokeStyle = '#18191b';
  ctx.lineWidth = 14;
  ctx.strokeRect(10, 10, 492, 140);

  // Corner rivet bolts
  ctx.fillStyle = '#25272a';
  for (const [rx, ry] of [
    [28, 28],
    [484, 28],
    [28, 132],
    [484, 132],
  ]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 7, 0, Math.PI * 2);
    ctx.fill();
  }

  // Bold industrial stencil text
  ctx.fillStyle = '#141517';
  ctx.font = '900 84px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 84);

  // Subtle grime scuffs
  ctx.fillStyle = 'rgba(24, 22, 18, 0.14)';
  for (let i = 0; i < 40; i++) {
    ctx.fillRect((i * 73) % 490, (i * 41) % 148, 16, 4);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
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

interface FluorescentFixture {
  light: THREE.PointLight;
  tubeMat: THREE.MeshStandardMaterial;
  flickerMode: 'none' | 'subtle' | 'erratic';
  phaseOffset: number;
  keepInNightRaid: boolean;
  baseIntensity: number;
}

interface FloodlightRig {
  light: THREE.PointLight;
  lensMat: THREE.MeshStandardMaterial;
  coneMat: THREE.MeshBasicMaterial;
  outerConeMat: THREE.MeshBasicMaterial;
  phaseOffset: number;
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
// Main Level Builder (54m x 44m: Indoor Warehouse + Outdoor Container Yard)
//   Total Bounds: X [-36.0 .. +18.0] (54m), Z [-30.0 .. +14.0] (44m)
//   Indoor Warehouse: X [-18.0 .. +18.0] (36m), Z [-14.0 .. +14.0] (28m)
//   Outdoor West Apron: X [-36.0 .. -18.0], Z [-30.0 .. +14.0]
//   Outdoor North Yard: X [-18.0 .. +18.0], Z [-30.0 .. -14.0]
// ============================================================================

export function createCQBLevel(scene: THREE.Scene): LevelContext {
  const group = new THREE.Group();
  group.name = 'CQBLevel';
  scene.add(group);

  const colliders: ColliderBox[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const mats: ProceduralMaterialLibrary = createProceduralMaterialLibrary();

  const extraMaterials: THREE.Material[] = [];
  const extraTextures: THREE.Texture[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    extraMaterials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    extraTextures.push(t);
    return t;
  };

  // Extra industrial & outdoor compound materials
  const asphaltTex = trackTex(createAsphaltApronTexture());
  const asphaltMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: asphaltTex,
      roughness: 0.9,
      metalness: 0.05,
    })
  );

  const chainLinkTex = trackTex(createChainLinkTexture());
  const chainLinkMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: chainLinkTex,
      transparent: true,
      alphaTest: 0.35,
      roughness: 0.55,
      metalness: 0.72,
      side: THREE.DoubleSide,
    })
  );

  const containerRedTex = trackTex(createCorrugatedContainerTexture('#7a2c24', 0x221199));
  const containerRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: containerRedTex,
      roughness: 0.72,
      metalness: 0.42,
    })
  );

  const containerBlueTex = trackTex(createCorrugatedContainerTexture('#264564', 0x448822));
  const containerBlueMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: containerBlueTex,
      roughness: 0.68,
      metalness: 0.45,
    })
  );

  const containerGreenTex = trackTex(createCorrugatedContainerTexture('#344a36', 0x993377));
  const containerGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: containerGreenTex,
      roughness: 0.74,
      metalness: 0.38,
    })
  );

  const craneYellowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc9961f,
      roughness: 0.52,
      metalness: 0.38,
    })
  );

  const galvanizedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8e969e,
      roughness: 0.44,
      metalness: 0.76,
    })
  );

  const drumRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8c2822,
      roughness: 0.58,
      metalness: 0.42,
    })
  );

  const drumBlueMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x224a78,
      roughness: 0.56,
      metalness: 0.42,
    })
  );

  const safetyYellowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9a81e,
      roughness: 0.48,
      metalness: 0.28,
    })
  );

  const rubberMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x17181a,
      roughness: 0.92,
      metalness: 0.05,
    })
  );

  const breakerGrayMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x565c62,
      roughness: 0.52,
      metalness: 0.6,
    })
  );

  const cableOrangeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb8581c,
      roughness: 0.65,
      metalness: 0.15,
    })
  );

  const lanePaintMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc9a22b,
      roughness: 0.85,
      metalness: 0.05,
    })
  );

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
        : material === mats.rustedMetal ||
            material === mats.darkSteel ||
            material === galvanizedMat ||
            material === containerRedMat ||
            material === containerBlueMat ||
            material === containerGreenMat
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

  // ==========================================================================
  // 1. INDOOR WAREHOUSE FLOOR, CEILING & ROOF PARAPET (36m x 28m: X -18..+18, Z -14..+14)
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

  // Exterior warehouse roof parapet fascia along outdoor-facing North & West roof edges
  addBox(36.6, 0.65, 0.42, 0, CEIL_H + 0.52, -14.0, mats.concreteWall, {
    tileSize: 2.8,
    collide: false,
    shootable: false,
  });
  addBox(0.42, 0.65, 28.6, -18.0, CEIL_H + 0.52, 0, mats.concreteWall, {
    tileSize: 2.8,
    collide: false,
    shootable: false,
  });
  // Metal roof coping trim cap
  addTrim(36.7, 0.08, 0.48, 0, CEIL_H + 0.87, -14.0, mats.darkSteel, false);
  addTrim(0.48, 0.08, 28.7, -18.0, CEIL_H + 0.87, 0, mats.darkSteel, false);

  // Overhead exposed steel I-beam roof girders spanning X across Central Bay
  for (const gz of [4.2, -1.5, -7.2, -11.8]) {
    addBox(17.2, 0.28, 0.1, -1.0, CEIL_H - 0.14, gz, mats.darkSteel, {
      tileSize: 1.8,
      collide: false,
      shootable: true,
      castShadow: true,
      receiveShadow: true,
    });
    addBox(17.2, 0.035, 0.3, -1.0, CEIL_H - 0.27, gz, mats.darkSteel, {
      tileSize: 1.8,
      collide: false,
      shootable: false,
      castShadow: true,
      receiveShadow: true,
    });
    addBox(17.2, 0.035, 0.3, -1.0, CEIL_H - 0.02, gz, mats.darkSteel, {
      tileSize: 1.8,
      collide: false,
      shootable: false,
      castShadow: false,
      receiveShadow: true,
    });
  }

  // ==========================================================================
  // 2. WAREHOUSE SHELL WALLS + 4 WIDE OPEN ROLL-UP BAY DOORS + CLERESTORY WINDOWS
  // ==========================================================================
  const EXT_T = 0.36;
  const BAY_H = 3.2;

  // South exterior wall (Z = +14.0)
  addWallX(-18.0, 18.0, 14.0, EXT_T, 0, CEIL_H, mats.concreteWall, 2.8, 'ext-south');
  // East exterior wall (X = +18.0)
  addWallZ(-14.0, 14.0, 18.0, EXT_T, 0, CEIL_H, mats.concreteWall, 2.8, 'ext-east');

  // West warehouse wall (X = -18.0) with 2 wide open roll-up bay doors:
  //   BAY 01: Z [+2.4, +6.6] (4.2m wide x 3.2m tall)
  //   BAY 02: Z [-10.4, -6.2] (4.2m wide x 3.2m tall)
  addWallZ(6.6, 14.0, -18.0, EXT_T, 0, CEIL_H, mats.concreteWall, 2.8, 'ext-west');
  addWallZ(2.4, 6.6, -18.0, EXT_T, BAY_H, CEIL_H, mats.concreteWall, 2.8, 'ext-west-bay1-top');
  addWallZ(-6.2, 2.4, -18.0, EXT_T, 0, CEIL_H, mats.concreteWall, 2.8, 'ext-west');
  addWallZ(-10.4, -6.2, -18.0, EXT_T, BAY_H, CEIL_H, mats.concreteWall, 2.8, 'ext-west-bay2-top');
  addWallZ(-14.0, -10.4, -18.0, EXT_T, 0, CEIL_H, mats.concreteWall, 2.8, 'ext-west');

  // North warehouse wall (Z = -14.0) with 2 wide open roll-up bay doors + 2 high clerestory windows:
  //   BAY 03: X [-2.0, +2.0] (4.0m wide x 3.2m tall) -> Central Bay to North Yard
  //   BAY 04: X [+10.0, +14.0] (4.0m wide x 3.2m tall) -> East Killhouse to North-East Yard
  //   Clerestory Window 1: X [-7.6, -4.4], Window 2: X [+3.5, +6.7] (Y = 2.25..3.92)
  const winRanges: Array<[number, number]> = [
    [-7.6, -4.4],
    [3.5, 6.7],
  ];

  // Lower continuous segments up to window sill (Y = 0..2.25)
  addWallX(-18.0, -2.0, -14.0, EXT_T, 0, 2.25, mats.concreteWall, 2.8, 'ext-north-low');
  addWallX(2.0, 10.0, -14.0, EXT_T, 0, 2.25, mats.concreteWall, 2.8, 'ext-north-low');
  addWallX(14.0, 18.0, -14.0, EXT_T, 0, 2.25, mats.concreteWall, 2.8, 'ext-north-low');

  // Solid piers between windows & bay openings (Y = 2.25..3.92)
  const northPiers: Array<[number, number]> = [
    [-18.0, -7.6],
    [-4.4, -2.0],
    [2.0, 3.5],
    [6.7, 10.0],
    [14.0, 18.0],
  ];
  for (const [x1, x2] of northPiers) {
    addWallX(x1, x2, -14.0, EXT_T, 2.25, 3.92, mats.concreteWall, 2.8, 'ext-north-pier');
  }

  // Upper lintels above windows & solid wall (Y = 3.92..4.2) and above BAY 03 / BAY 04 (Y = 3.2..4.2)
  addWallX(-18.0, -2.0, -14.0, EXT_T, 3.92, CEIL_H, mats.concreteWall, 2.8, 'ext-north-top');
  addWallX(2.0, 10.0, -14.0, EXT_T, 3.92, CEIL_H, mats.concreteWall, 2.8, 'ext-north-top');
  addWallX(14.0, 18.0, -14.0, EXT_T, 3.92, CEIL_H, mats.concreteWall, 2.8, 'ext-north-top');
  addWallX(-2.0, 2.0, -14.0, EXT_T, BAY_H, CEIL_H, mats.concreteWall, 2.8, 'ext-north-bay3-top');
  addWallX(10.0, 14.0, -14.0, EXT_T, BAY_H, CEIL_H, mats.concreteWall, 2.8, 'ext-north-bay4-top');

  // Clerestory steel window frames + diagonal weathered boarding planks (open to real outdoor yard!)
  for (const [wx1, wx2] of winRanges) {
    const wc = (wx1 + wx2) * 0.5;
    const ww = wx2 - wx1;
    addBox(ww, 0.08, 0.42, wc, 2.29, -14.0, mats.darkSteel, { collide: false });
    addBox(0.07, 1.65, 0.14, wc, 3.08, -14.0, mats.darkSteel, { collide: false });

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

  // Helper to dress an open roll-up warehouse bay door with steel jambs, rolled-up shutter drum,
  // hazard trim, stenciled BAY sign (interior & exterior), and exterior yellow steel safety bollards
  const bollardGeo = new THREE.CylinderGeometry(0.11, 0.12, 1.02, 12);
  const bollardCapGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.14, 12);
  const bollardFootGeo = new THREE.CylinderGeometry(0.18, 0.2, 0.08, 12);

  const addSafetyBollard = (bx: number, bz: number): void => {
    const foot = new THREE.Mesh(bollardFootGeo, mats.concreteWall);
    foot.position.set(bx, 0.04, bz);
    foot.receiveShadow = true;
    group.add(foot);

    const post = new THREE.Mesh(bollardGeo, safetyYellowMat);
    post.position.set(bx, 0.51, bz);
    post.castShadow = true;
    post.receiveShadow = true;
    post.userData.material = 'metal sheet';
    group.add(post);
    shootableMeshes.push(post);

    const cap = new THREE.Mesh(bollardCapGeo, mats.darkSteel);
    cap.position.set(bx, 0.94, bz);
    group.add(cap);

    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(bx - 0.16, 0, bz - 0.16),
        new THREE.Vector3(bx + 0.16, 1.05, bz + 0.16)
      ),
      tag: 'bollard',
    });
  };

  const addOpenBayDoor = (
    label: string,
    axis: 'X' | 'Z',
    fixedCoord: number,
    center: number,
    width: number,
    outDir: number
  ): void => {
    const signTex = trackTex(createBaySignTexture(label));
    const signMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: signTex,
        roughness: 0.62,
        metalness: 0.22,
      })
    );
    const signGeo = new THREE.PlaneGeometry(1.45, 0.45);
    const halfW = width * 0.5;

    if (axis === 'Z') {
      // West wall bay door (normal along X, outDir = -1)
      // Vertical steel door jambs + hazard strips
      addTrim(0.42, BAY_H, 0.14, fixedCoord, BAY_H * 0.5, center - halfW, mats.darkSteel, true);
      addTrim(0.42, BAY_H, 0.14, fixedCoord, BAY_H * 0.5, center + halfW, mats.darkSteel, true);
      addTrim(0.44, 0.22, width + 0.2, fixedCoord, BAY_H + 0.05, center, mats.hazardStripe, false);
      // Rolled-up corrugated shutter drum housing inside lintel
      addTrim(0.46, 0.44, width + 0.12, fixedCoord - outDir * 0.28, BAY_H + 0.22, center, mats.rustedMetal, true);
      // Floor expansion threshold plate
      addTrim(0.44, 0.012, width + 0.1, fixedCoord, 0.005, center, mats.darkSteel, false);

      // Exterior & interior stenciled bay number placards
      const extSign = new THREE.Mesh(signGeo, signMat);
      extSign.position.set(fixedCoord + outDir * 0.21, BAY_H + 0.58, center);
      extSign.rotation.y = outDir < 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
      group.add(extSign);

      const intSign = new THREE.Mesh(signGeo, signMat);
      intSign.position.set(fixedCoord - outDir * 0.21, BAY_H + 0.62, center);
      intSign.rotation.y = outDir < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      group.add(intSign);

      // Exterior flanking yellow safety bollards (0.48m clear outside jamb edges)
      addSafetyBollard(fixedCoord + outDir * 0.65, center - halfW - 0.48);
      addSafetyBollard(fixedCoord + outDir * 0.65, center + halfW + 0.48);
    } else {
      // North wall bay door (normal along Z, outDir = -1)
      addTrim(0.14, BAY_H, 0.42, center - halfW, BAY_H * 0.5, fixedCoord, mats.darkSteel, true);
      addTrim(0.14, BAY_H, 0.42, center + halfW, BAY_H * 0.5, fixedCoord, mats.darkSteel, true);
      addTrim(width + 0.2, 0.22, 0.44, center, BAY_H + 0.05, fixedCoord, mats.hazardStripe, false);
      addTrim(width + 0.12, 0.44, 0.46, center, BAY_H + 0.22, fixedCoord - outDir * 0.28, mats.rustedMetal, true);
      addTrim(width + 0.1, 0.012, 0.44, center, 0.005, fixedCoord, mats.darkSteel, false);

      const extSign = new THREE.Mesh(signGeo, signMat);
      extSign.position.set(center, BAY_H + 0.58, fixedCoord + outDir * 0.21);
      extSign.rotation.y = outDir < 0 ? Math.PI : 0;
      group.add(extSign);

      const intSign = new THREE.Mesh(signGeo, signMat);
      intSign.position.set(center, BAY_H + 0.62, fixedCoord - outDir * 0.21);
      intSign.rotation.y = outDir < 0 ? 0 : Math.PI;
      group.add(intSign);

      addSafetyBollard(center - halfW - 0.48, fixedCoord + outDir * 0.65);
      addSafetyBollard(center + halfW + 0.48, fixedCoord + outDir * 0.65);
    }
  };

  addOpenBayDoor('BAY 01', 'Z', -18.0, 4.5, 4.2, -1);
  addOpenBayDoor('BAY 02', 'Z', -18.0, -8.3, 4.2, -1);
  addOpenBayDoor('BAY 03', 'X', -14.0, 0.0, 4.0, -1);
  addOpenBayDoor('BAY 04', 'X', -14.0, 12.0, 4.0, -1);

  // ==========================================================================
  // 3. ZONE 1: ENTRY BREACHING CORRIDOR (X: -3.2..+3.2, Z: +6.5..+14.0)
  // ==========================================================================
  const INT_T = 0.26;
  addWallZ(6.5, 14.0, -3.2, INT_T, 0, CEIL_H, mats.concreteWall, 2.6, 'corridor-west');
  addWallZ(6.5, 14.0, 3.2, INT_T, 0, CEIL_H, mats.concreteWall, 2.6, 'corridor-east');

  // Front breaching wall at Z = +6.5 with 2.2m wide open steel doorway (X: -1.1..+1.1, H: 2.6m)
  addWallX(-3.2, -1.1, 6.5, INT_T, 0, CEIL_H, mats.concreteWall, 2.6, 'corridor-front-l');
  addWallX(1.1, 3.2, 6.5, INT_T, 0, CEIL_H, mats.concreteWall, 2.6, 'corridor-front-r');
  addWallX(-1.1, 1.1, 6.5, INT_T, 2.6, CEIL_H, mats.concreteWall, 2.6, 'corridor-front-top');

  addBox(0.14, 2.6, 0.34, -1.1, 1.3, 6.5, mats.darkSteel, { collide: false });
  addBox(0.14, 2.6, 0.34, 1.1, 1.3, 6.5, mats.darkSteel, { collide: false });
  addBox(2.34, 0.16, 0.36, 0, 2.64, 6.5, mats.hazardStripe, { tileSize: 0.7, collide: false });

  addBox(1.15, 0.92, 0.55, -2.35, 0.46, 9.4, mats.concreteWall, { tileSize: 1.4, tag: 'barricade' });
  addBox(1.18, 0.18, 0.58, -2.35, 0.85, 9.4, mats.hazardStripe, { tileSize: 0.65, collide: false });
  addBox(0.95, 0.85, 0.95, 2.35, 0.425, 8.2, mats.woodCrate, { tileSize: 0.95, tag: 'crate' });

  // ==========================================================================
  // 4. ZONE 2: CENTRAL WAREHOUSE BAY (X: -9.5..+7.5, Z: -14.0..+6.5)
  // ==========================================================================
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

  // Stacked wooden pallets & shipping crates
  addBox(1.35, 1.05, 1.15, -2.0, 0.525, 2.1, mats.woodCrate, { tileSize: 1.15, tag: 'crate' });
  addBox(0.85, 0.78, 0.85, -2.3, 1.44, 2.15, mats.woodCrate, { tileSize: 0.85, tag: 'crate' });

  addBox(1.4, 0.95, 1.0, 1.8, 0.475, -1.6, mats.woodCrate, { tileSize: 1.1, tag: 'crate' });
  addBox(1.0, 0.75, 0.9, 2.6, 0.375, -1.2, mats.woodCrate, { tileSize: 0.95, tag: 'crate' });

  // Low cinderblock half-wall cover near center
  addBox(2.4, 1.12, 0.32, 0.1, 0.56, -2.2, mats.brickOrBlockWall, { tileSize: 1.8, tag: 'halfwall' });

  addBox(1.5, 1.2, 1.2, -3.2, 0.6, -8.6, mats.woodCrate, { tileSize: 1.2, tag: 'crate' });
  addBox(1.0, 0.9, 1.0, -3.5, 1.65, -8.5, mats.woodCrate, { tileSize: 1.0, tag: 'crate' });

  addBox(1.3, 1.05, 1.3, 4.9, 0.525, -9.2, mats.woodCrate, { tileSize: 1.2, tag: 'crate' });

  const addShelvingRack = (rx: number, rz: number): void => {
    const rw = 2.4;
    const rh = 2.45;
    const rd = 0.75;
    for (const dx of [-rw / 2 + 0.04, rw / 2 - 0.04]) {
      for (const dz of [-rd / 2 + 0.04, rd / 2 - 0.04]) {
        addBox(0.07, rh, 0.07, rx + dx, rh * 0.5, rz + dz, mats.darkSteel, { collide: false });
      }
    }
    for (const sy of [0.35, 1.22, 2.08]) {
      addBox(rw, 0.06, rd, rx, sy, rz, mats.rustedMetal, { tileSize: 1.2, collide: false });
    }
    addBox(0.75, 0.62, 0.58, rx - 0.6, 0.69, rz, mats.woodCrate, { tileSize: 0.75, collide: false });
    addBox(0.65, 0.58, 0.55, rx + 0.55, 1.54, rz, mats.woodCrate, { tileSize: 0.65, collide: false });
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(rx - rw * 0.5, 0, rz - rd * 0.5),
        new THREE.Vector3(rx + rw * 0.5, rh, rz + rd * 0.5)
      ),
      tag: 'shelf-rack',
    });
  };
  addShelvingRack(-0.6, -6.3);

  const rubbleCoords: Array<[number, number, number, number]> = [
    [-7.2, -13.3, 0.45, 0.22],
    [-6.6, -13.5, 0.32, 0.18],
    [3.8, -13.4, 0.5, 0.25],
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
  addWallZ(4.0, 14.0, 7.5, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part');
  addWallZ(2.0, 4.0, 7.5, INT_T, 2.55, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part-top');
  addWallZ(0.0, 2.0, 7.5, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part');

  addWallZ(-3.0, 0.0, 7.5, INT_T, 0, 1.05, mats.brickOrBlockWall, 2.2, 'east-win-sill');
  addWallZ(-3.0, 0.0, 7.5, INT_T, 2.45, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-win-top');
  addBox(0.32, 0.08, 3.04, 7.5, 1.08, -1.5, mats.darkSteel, { collide: false });
  addBox(0.32, 0.08, 3.04, 7.5, 2.42, -1.5, mats.darkSteel, { collide: false });
  addBox(0.08, 1.34, 0.08, 7.5, 1.75, -1.5, mats.darkSteel, { collide: false });

  addWallZ(-6.0, -3.0, 7.5, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part');
  addWallZ(-8.0, -6.0, 7.5, INT_T, 2.55, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part-top');
  addWallZ(-14.0, -8.0, 7.5, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'east-part');

  // Interior divider wall between South Office & North Killhouse (Z = -2.0, doorway X 11.5..13.5)
  addWallX(7.5, 11.5, -2.0, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'office-div-w');
  addWallX(11.5, 13.5, -2.0, INT_T, 2.55, CEIL_H, mats.brickOrBlockWall, 2.2, 'office-div-top');
  addWallX(13.5, 18.0, -2.0, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'office-div-e');

  // Interior CQB L-baffle wall in South Office
  addWallZ(4.5, 9.8, 13.0, INT_T, 0, CEIL_H, mats.brickOrBlockWall, 2.2, 'office-baffle');

  const addDesk = (dx: number, dz: number, w = 1.6, d = 0.85): void => {
    addBox(w, 0.07, d, dx, 0.78, dz, mats.darkSteel, { collide: false });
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

  addBox(0.65, 2.05, 2.8, 17.4, 1.025, 1.2, mats.rustedMetal, { tileSize: 1.5, tag: 'lockers' });
  addBox(0.65, 2.05, 2.4, 17.4, 1.025, -5.2, mats.rustedMetal, { tileSize: 1.5, tag: 'lockers' });
  addBox(1.1, 0.9, 1.1, 9.0, 0.45, -11.5, mats.woodCrate, { tileSize: 1.0, tag: 'crate' });

  // ==========================================================================
  // 6. ZONE 4: WEST LOADING DOCK / DARK STORAGE ALCOVE (X: -18.0..-9.5)
  // ==========================================================================
  addWallZ(3.7, 14.0, -9.5, INT_T, 0, CEIL_H, mats.rustedMetal, 2.4, 'west-part');
  addWallZ(1.3, 3.7, -9.5, INT_T, 2.7, CEIL_H, mats.rustedMetal, 2.4, 'west-part-top');
  addWallZ(-6.8, 1.3, -9.5, INT_T, 0, CEIL_H, mats.rustedMetal, 2.4, 'west-part');
  addWallZ(-9.2, -6.8, -9.5, INT_T, 2.7, CEIL_H, mats.rustedMetal, 2.4, 'west-part-top');
  addWallZ(-14.0, -9.2, -9.5, INT_T, 0, CEIL_H, mats.rustedMetal, 2.4, 'west-part');

  addBox(0.32, 0.18, 2.5, -9.5, 2.72, 2.5, mats.hazardStripe, { tileSize: 0.7, collide: false });
  addWallX(-18.0, -12.5, -2.5, 0.2, 0, 3.4, mats.rustedMetal, 2.2, 'west-divider');

  // Detailed ribbed 55-gallon oil drum builder (red / blue / rusted)
  const barrelBodyGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.94, 16);
  const barrelRibGeo = new THREE.CylinderGeometry(0.325, 0.325, 0.04, 16);
  const barrelBungGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.03, 8);

  const addOilDrum = (bx: number, bz: number, style: 'red' | 'blue' | 'rusted'): void => {
    const mat = style === 'red' ? drumRedMat : style === 'blue' ? drumBlueMat : mats.rustedMetal;
    const drum = new THREE.Mesh(barrelBodyGeo, mat);
    drum.position.set(bx, 0.47, bz);
    drum.castShadow = true;
    drum.receiveShadow = true;
    drum.userData.material = 'metal sheet';
    group.add(drum);
    shootableMeshes.push(drum);

    // 2 raised steel rolling hoops + top bung cap
    for (const ry of [0.3, 0.64]) {
      const rib = new THREE.Mesh(barrelRibGeo, mat);
      rib.position.set(bx, ry, bz);
      group.add(rib);
    }
    const bung = new THREE.Mesh(barrelBungGeo, mats.darkSteel);
    bung.position.set(bx + 0.12, 0.955, bz - 0.08);
    group.add(bung);

    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(bx - 0.33, 0, bz - 0.33),
        new THREE.Vector3(bx + 0.33, 0.96, bz + 0.33)
      ),
      tag: 'barrel',
    });
  };

  // Indoor oil drum clusters (West Dock, Central Bay corners, East Killhouse)
  const indoorDrums: Array<[number, number, 'red' | 'blue' | 'rusted']> = [
    [-12.2, 5.8, 'rusted'],
    [-11.5, 6.3, 'red'],
    [-16.4, 9.8, 'blue'],
    [-15.7, 10.2, 'rusted'],
    [-16.6, -4.8, 'red'],
    [-15.9, -5.3, 'rusted'],
    [-12.6, -12.2, 'blue'],
    [-8.6, 5.4, 'red'],
    [-7.9, 5.6, 'blue'],
    [6.6, -12.6, 'rusted'],
    [5.9, -12.9, 'red'],
    [16.6, -12.4, 'blue'],
  ];
  for (const [bx, bz, style] of indoorDrums) {
    addOilDrum(bx, bz, style);
  }

  addBox(1.4, 1.15, 1.2, -14.2, 0.575, 0.6, mats.woodCrate, { tileSize: 1.1, tag: 'crate' });
  addBox(1.2, 0.95, 1.3, -13.8, 0.475, -5.4, mats.woodCrate, { tileSize: 1.1, tag: 'crate' });
  addBox(1.0, 0.85, 1.0, -14.0, 1.375, -5.3, mats.woodCrate, { tileSize: 0.95, tag: 'crate' });

  // ==========================================================================
  // 6B. EXTRA INDOOR INDUSTRIAL LAYERS OF DETAIL
  //     (Bridge Crane & Gantry, HVAC Ducts, Cable Trays, Breaker Panels, Trenches)
  // ==========================================================================

  // 1. Overhead Yellow/Rusted Steel Bridge Crane & Gantry Rails (Central Bay)
  // Longitudinal gantry rails along X = -9.15 & X = +7.15 at Y = 3.45m
  for (const gx of [-9.15, 7.15]) {
    addTrim(0.24, 0.24, 19.8, gx, 3.45, -3.7, mats.rustedMetal, true);
    addTrim(0.32, 0.05, 19.8, gx, 3.58, -3.7, mats.darkSteel, false);
    // Wall support corbel brackets every ~4.5m
    for (const gz of [4.2, -0.5, -5.2, -9.8, -13.0]) {
      addTrim(0.38, 0.34, 0.16, gx + (gx < 0 ? -0.1 : 0.1), 3.18, gz, mats.darkSteel, false);
    }
  }
  // Twin hazard-yellow bridge crane girders spanning X across Central Bay at Z = -3.6
  for (const dz of [-0.42, 0.42]) {
    addBox(16.6, 0.38, 0.2, -1.0, 3.74, -3.6 + dz, craneYellowMat, {
      tileSize: 2.0,
      collide: false,
      shootable: false,
      castShadow: true,
    });
    // Bottom hazard accent flange
    addTrim(16.6, 0.05, 0.24, -1.0, 3.54, -3.6 + dz, mats.darkSteel, false);
  }
  // End trucks connecting twin girders to gantry rails
  addTrim(0.45, 0.32, 1.35, -9.05, 3.68, -3.6, mats.darkSteel, true);
  addTrim(0.45, 0.32, 1.35, 7.05, 3.68, -3.6, mats.darkSteel, true);
  // Hoist trolley carriage + drum + suspended steel hook block (Y = 2.68m, well above player head)
  addTrim(1.05, 0.28, 0.95, -2.4, 3.48, -3.6, mats.darkSteel, true);
  const drumGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.56, 12);
  const hoistDrum = new THREE.Mesh(drumGeo, mats.rustedMetal);
  hoistDrum.rotation.z = Math.PI * 0.5;
  hoistDrum.position.set(-2.4, 3.32, -3.6);
  group.add(hoistDrum);
  // Dual wire ropes & yellow/black hook pulley block
  addTrim(0.025, 0.64, 0.025, -2.52, 3.0, -3.6, mats.darkSteel, false);
  addTrim(0.025, 0.64, 0.025, -2.28, 3.0, -3.6, mats.darkSteel, false);
  addTrim(0.32, 0.26, 0.14, -2.4, 2.68, -3.6, mats.hazardStripe, true);
  addTrim(0.06, 0.16, 0.06, -2.4, 2.48, -3.6, mats.darkSteel, false);

  // 2. Galvanized HVAC Ventilation Ducts (ceiling-hung with seam flanges & hanger rods)
  const addHvacRunZ = (x: number, z1: number, z2: number, y: number, w = 0.62, h = 0.38): void => {
    const len = Math.abs(z2 - z1);
    const zMid = (z1 + z2) * 0.5;
    addBox(w, h, len, x, y, zMid, galvanizedMat, {
      tileSize: 1.6,
      collide: false,
      shootable: false,
      castShadow: true,
    });
    const joints = Math.max(2, Math.floor(len / 3.0));
    for (let i = 0; i <= joints; i++) {
      const jz = z1 + ((z2 - z1) * i) / joints;
      addTrim(w + 0.06, h + 0.06, 0.04, x, y, jz, mats.darkSteel, false);
      // Ceiling hanger rods
      const rodH = Math.max(0.08, CEIL_H - (y + h * 0.5));
      addTrim(0.02, rodH, 0.02, x - w * 0.45, y + h * 0.5 + rodH * 0.5, jz, mats.darkSteel, false);
      addTrim(0.02, rodH, 0.02, x + w * 0.45, y + h * 0.5 + rodH * 0.5, jz, mats.darkSteel, false);
    }
  };
  addHvacRunZ(5.6, -13.2, 5.8, 3.84, 0.66, 0.36);
  addHvacRunZ(12.6, -12.8, 12.2, 3.84, 0.56, 0.34);
  addHvacRunZ(-13.4, -12.8, 11.8, 3.84, 0.58, 0.34);

  // 3. Hanging Electrical Cable Trays (ladder rail + bundled power cables)
  const addCableTrayZ = (x: number, z1: number, z2: number, y: number): void => {
    const len = Math.abs(z2 - z1);
    const zMid = (z1 + z2) * 0.5;
    addTrim(0.03, 0.08, len, x - 0.16, y, zMid, mats.darkSteel, false);
    addTrim(0.03, 0.08, len, x + 0.16, y, zMid, mats.darkSteel, false);
    addTrim(0.05, 0.04, len, x - 0.06, y + 0.01, zMid, rubberMat, false);
    addTrim(0.04, 0.035, len, x + 0.06, y + 0.01, zMid, cableOrangeMat, false);
    const rungs = Math.max(4, Math.floor(len / 0.85));
    for (let i = 0; i <= rungs; i++) {
      const rz = z1 + ((z2 - z1) * i) / rungs;
      addTrim(0.32, 0.02, 0.03, x, y - 0.02, rz, mats.darkSteel, false);
    }
  };
  addCableTrayZ(-2.45, 6.8, 13.5, 3.72);
  addCableTrayZ(-7.6, -13.2, 5.8, 3.72);

  // 4. Wall-Mounted Industrial Breaker Panels (cabinet + conduit stubs + LED indicators)
  const ledGreenMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x33ee66,
      emissive: 0x22dd55,
      emissiveIntensity: 2.2,
    })
  );
  const addBreakerPanel = (x: number, z: number, facing: '+X' | '-X'): void => {
    const dir = facing === '+X' ? 1 : -1;
    addBox(0.18, 0.92, 0.62, x + dir * 0.09, 1.55, z, breakerGrayMat, {
      tileSize: 1.0,
      collide: false,
      shootable: true,
      castShadow: true,
    });
    // Door frame trim & handle
    addTrim(0.02, 0.78, 0.5, x + dir * 0.185, 1.55, z, mats.darkSteel, false);
    addTrim(0.04, 0.14, 0.04, x + dir * 0.2, 1.52, z + 0.18, mats.darkSteel, false);
    // Hazard sticker & power LED
    addTrim(0.015, 0.14, 0.22, x + dir * 0.195, 1.78, z, mats.hazardStripe, false);
    addTrim(0.02, 0.04, 0.04, x + dir * 0.195, 1.88, z - 0.18, ledGreenMat, false);
    // Top steel conduits rising to ceiling
    addTrim(0.04, CEIL_H - 2.01, 0.04, x + dir * 0.08, 2.01 + (CEIL_H - 2.01) * 0.5, z - 0.14, galvanizedMat, false);
    addTrim(0.04, CEIL_H - 2.01, 0.04, x + dir * 0.08, 2.01 + (CEIL_H - 2.01) * 0.5, z + 0.14, galvanizedMat, false);
  };
  addBreakerPanel(-3.06, 11.8, '+X');
  addBreakerPanel(7.36, 5.4, '-X');
  addBreakerPanel(7.64, 10.6, '+X');
  addBreakerPanel(-9.64, -1.2, '-X');

  // 5. Column baseplates, anchor bolts, baseboards, conduits & crate brackets
  const boltGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.045, 6);
  for (const [cx, cz] of columnPositions) {
    addTrim(0.86, 0.04, 0.86, cx, 0.02, cz, mats.darkSteel, true);
    for (const bx of [-0.37, 0.37]) {
      for (const bz of [-0.37, 0.37]) {
        const bolt = new THREE.Mesh(boltGeo, mats.darkSteel);
        bolt.position.set(cx + bx, 0.052, cz + bz);
        bolt.receiveShadow = true;
        group.add(bolt);
      }
    }
    addTrim(0.8, 0.14, 0.8, cx, CEIL_H - 0.07, cz, mats.darkSteel, false);
  }

  const baseH = 0.13;
  const baseY = baseH * 0.5;
  addTrim(0.03, baseH, 7.2, -3.055, baseY, 10.25);
  addTrim(0.03, baseH, 7.2, 3.055, baseY, 10.25);
  addTrim(6.1, baseH, 0.03, 0, baseY, 13.805);
  addTrim(7.2, baseH, 0.03, -5.8, baseY, -13.805);
  addTrim(5.2, baseH, 0.03, 4.8, baseY, -13.805);
  addTrim(0.03, baseH, 9.8, 7.355, baseY, 8.95);
  addTrim(0.03, baseH, 4.9, 7.355, baseY, -0.5);
  addTrim(0.03, baseH, 2.9, 7.355, baseY, -4.5);
  addTrim(0.03, baseH, 5.8, 7.355, baseY, -11.0);

  const addConduitRunZ = (x: number, z1: number, z2: number, y: number, sideDir: number): void => {
    const len = Math.abs(z2 - z1);
    const zMid = (z1 + z2) * 0.5;
    addTrim(0.032, 0.032, len, x, y, zMid);
    addTrim(0.07, 0.2, 0.14, x + sideDir * 0.015, y, zMid, mats.darkSteel, true);
    addTrim(0.028, CEIL_H - y, 0.028, x, y + (CEIL_H - y) * 0.5, zMid);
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
    addTrim(0.14, 0.2, 0.07, xMid, y, z + sideDir * 0.015, mats.darkSteel, true);
    addTrim(0.028, CEIL_H - y, 0.028, xMid, y + (CEIL_H - y) * 0.5, z);
    const straps = Math.max(2, Math.floor(len / 2.2));
    for (let i = 0; i <= straps; i++) {
      const sx = x1 + ((x2 - x1) * i) / straps;
      addTrim(0.03, 0.055, 0.042, sx, y, z);
    }
  };

  addConduitRunZ(-3.045, 7.0, 13.4, 2.35, 1);
  addConduitRunZ(3.045, 7.0, 13.4, 2.35, -1);
  addConduitRunX(-8.8, -2.3, -13.79, 1.92, 1);
  addConduitRunX(2.3, 6.8, -13.79, 1.92, 1);
  addConduitRunZ(7.345, -13.2, -8.3, 2.45, -1);
  addConduitRunZ(7.345, 4.3, 12.6, 2.45, -1);

  // 6. Grated Floor Trenches & Drain Grates (recessed dark pit + slotted steel grate bars)
  const drainPitMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b0c0d,
      roughness: 0.95,
      metalness: 0.1,
    })
  );

  const addFloorTrench = (
    cx: number,
    cz: number,
    len: number,
    width: number,
    along: 'X' | 'Z'
  ): void => {
    const w = along === 'X' ? len : width;
    const d = along === 'X' ? width : len;
    addTrim(w + 0.08, 0.012, d + 0.08, cx, 0.004, cz, mats.darkSteel, false);
    addTrim(w, 0.014, d, cx, 0.005, cz, drainPitMat, false);
    const bars = Math.max(6, Math.floor(len / 0.14));
    for (let i = 0; i <= bars; i++) {
      const t = -len * 0.5 + (len * i) / bars;
      if (along === 'X') {
        addTrim(0.024, 0.016, width, cx + t, 0.006, cz, mats.darkSteel, false);
      } else {
        addTrim(width, 0.016, 0.024, cx, 0.006, cz + t, mats.darkSteel, false);
      }
    }
  };

  // Indoor floor trenches
  addFloorTrench(-6.2, 4.6, 4.2, 0.42, 'X');
  addFloorTrench(-16.6, 4.5, 4.2, 0.42, 'Z');
  addFloorTrench(-16.6, -8.3, 4.2, 0.42, 'Z');
  addFloorTrench(0.0, -12.6, 4.0, 0.42, 'X');
  // Outdoor loading apron trench parallel to BAY 01 / BAY 02
  addFloorTrench(-19.4, -1.9, 16.5, 0.44, 'Z');

  // Square floor drains
  for (const [dx, dz] of [
    [0.0, 10.6],
    [-0.8, 0.2],
    [1.2, -8.8],
  ] as Array<[number, number]>) {
    addTrim(0.56, 0.012, 0.56, dx, 0.004, dz, mats.darkSteel, false);
    addTrim(0.46, 0.014, 0.46, dx, 0.005, dz, drainPitMat, false);
    for (let b = -3; b <= 3; b++) {
      addTrim(0.46, 0.016, 0.024, dx, 0.006, dz + b * 0.062, mats.darkSteel, false);
    }
  }

  // Doorway expansion-joint steel threshold strips
  addTrim(2.24, 0.01, 0.28, 0, 0.004, 6.5);
  addTrim(0.28, 0.01, 2.04, 7.5, 0.004, 3.0);
  addTrim(0.28, 0.01, 2.04, 7.5, 0.004, -7.0);
  addTrim(0.28, 0.01, 2.44, -9.5, 0.004, 2.5);
  addTrim(0.28, 0.01, 2.44, -9.5, 0.004, -8.0);

  // Steel corner reinforcement brackets on key wooden cover crates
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
        addTrim(0.055, h + 0.01, 0.055, cx + sx * (hw - 0.022), cy, cz + sz * (hd - 0.022));
      }
    }
  }

  // ==========================================================================
  // 7. ZONE 5: OUTDOOR CONTAINER LOADING YARD (TOTAL COMPOUND: 54m x 44m)
  //    West Apron: X [-36..-18], Z [-30..+14]
  //    North Yard: X [-18..+18], Z [-30..-14]
  // ==========================================================================

  // Outdoor weathered asphalt/concrete loading yard ground slabs
  addBox(18.4, 0.2, 44.4, -27.0, -0.1, -8.0, asphaltMat, {
    tileSize: 4.5,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'yard-floor-west',
  });
  addBox(36.4, 0.2, 16.4, 0.0, -0.1, -22.0, asphaltMat, {
    tileSize: 4.5,
    collide: false,
    castShadow: false,
    receiveShadow: true,
    tag: 'yard-floor-north',
  });

  // Painted yellow apron loading lane stripes outside BAY 01 - BAY 04
  addTrim(5.2, 0.008, 0.14, -21.0, 0.004, 2.2, lanePaintMat, false);
  addTrim(5.2, 0.008, 0.14, -21.0, 0.004, 6.8, lanePaintMat, false);
  addTrim(5.2, 0.008, 0.14, -21.0, 0.004, -6.0, lanePaintMat, false);
  addTrim(5.2, 0.008, 0.14, -21.0, 0.004, -10.6, lanePaintMat, false);
  addTrim(0.14, 0.008, 5.2, -2.2, 0.004, -16.8, lanePaintMat, false);
  addTrim(0.14, 0.008, 5.2, 2.2, 0.004, -16.8, lanePaintMat, false);
  addTrim(0.14, 0.008, 5.2, 9.8, 0.004, -16.8, lanePaintMat, false);
  addTrim(0.14, 0.008, 5.2, 14.2, 0.004, -16.8, lanePaintMat, false);

  // Perimeter Security Wall: 1.5m concrete base wall + 2.4m chain-link fence + posts & top rail
  const FENCE_BASE_H = 1.5;
  const FENCE_TOTAL_H = 3.9;
  const addPerimeterSecurityWall = (
    axis: 'X' | 'Z',
    a1: number,
    a2: number,
    fixed: number,
    inDir: number
  ): void => {
    const len = Math.abs(a2 - a1);
    const mid = (a1 + a2) * 0.5;
    const posts = Math.max(2, Math.round(len / 4.5));

    if (axis === 'X') {
      // Concrete lower jersey-style perimeter wall
      addBox(len, FENCE_BASE_H, 0.36, mid, FENCE_BASE_H * 0.5, fixed, mats.concreteWall, {
        tileSize: 2.8,
        collide: false,
        tag: 'perimeter-wall',
      });
      // Chain-link mesh upper fence panel
      const meshGeo = new THREE.PlaneGeometry(len, FENCE_TOTAL_H - FENCE_BASE_H);
      const uv = meshGeo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (len / 1.2), uv.getY(i) * ((FENCE_TOTAL_H - FENCE_BASE_H) / 1.2));
      }
      const fenceMesh = new THREE.Mesh(meshGeo, chainLinkMat);
      fenceMesh.position.set(mid, FENCE_BASE_H + (FENCE_TOTAL_H - FENCE_BASE_H) * 0.5, fixed);
      group.add(fenceMesh);

      // Top & mid galvanized rail
      addTrim(len, 0.06, 0.06, mid, FENCE_TOTAL_H, fixed, galvanizedMat, false);
      addTrim(len, 0.04, 0.04, mid, FENCE_BASE_H + 1.2, fixed, galvanizedMat, false);

      // Steel fence posts & angled security outriggers
      for (let i = 0; i <= posts; i++) {
        const px = a1 + ((a2 - a1) * i) / posts;
        addTrim(0.09, FENCE_TOTAL_H, 0.09, px, FENCE_TOTAL_H * 0.5, fixed, galvanizedMat, true);
        addTrim(0.05, 0.42, 0.05, px, FENCE_TOTAL_H + 0.16, fixed + inDir * 0.14, galvanizedMat, false);
      }

      // Single full-height solid perimeter collider
      colliders.push({
        box: new THREE.Box3(
          new THREE.Vector3(Math.min(a1, a2) - 0.2, 0, fixed - 0.25),
          new THREE.Vector3(Math.max(a1, a2) + 0.2, FENCE_TOTAL_H + 0.5, fixed + 0.25)
        ),
        tag: 'perimeter-fence',
      });
    } else {
      addBox(0.36, FENCE_BASE_H, len, fixed, FENCE_BASE_H * 0.5, mid, mats.concreteWall, {
        tileSize: 2.8,
        collide: false,
        tag: 'perimeter-wall',
      });
      const meshGeo = new THREE.PlaneGeometry(len, FENCE_TOTAL_H - FENCE_BASE_H);
      const uv = meshGeo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (len / 1.2), uv.getY(i) * ((FENCE_TOTAL_H - FENCE_BASE_H) / 1.2));
      }
      const fenceMesh = new THREE.Mesh(meshGeo, chainLinkMat);
      fenceMesh.position.set(fixed, FENCE_BASE_H + (FENCE_TOTAL_H - FENCE_BASE_H) * 0.5, mid);
      fenceMesh.rotation.y = Math.PI * 0.5;
      group.add(fenceMesh);

      addTrim(0.06, 0.06, len, fixed, FENCE_TOTAL_H, mid, galvanizedMat, false);
      addTrim(0.04, 0.04, len, fixed, FENCE_BASE_H + 1.2, mid, galvanizedMat, false);

      for (let i = 0; i <= posts; i++) {
        const pz = a1 + ((a2 - a1) * i) / posts;
        addTrim(0.09, FENCE_TOTAL_H, 0.09, fixed, FENCE_TOTAL_H * 0.5, pz, galvanizedMat, true);
        addTrim(0.05, 0.42, 0.05, fixed + inDir * 0.14, FENCE_TOTAL_H + 0.16, pz, galvanizedMat, false);
      }

      colliders.push({
        box: new THREE.Box3(
          new THREE.Vector3(fixed - 0.25, 0, Math.min(a1, a2) - 0.2),
          new THREE.Vector3(fixed + 0.25, FENCE_TOTAL_H + 0.5, Math.max(a1, a2) + 0.2)
        ),
        tag: 'perimeter-fence',
      });
    }
  };

  addPerimeterSecurityWall('Z', -30.0, 14.0, -36.0, 1); // West outer perimeter
  addPerimeterSecurityWall('X', -36.0, 18.0, -30.0, 1); // North outer perimeter
  addPerimeterSecurityWall('X', -36.0, -18.0, 14.0, -1); // South-West perimeter
  addPerimeterSecurityWall('Z', -30.0, -14.0, 18.0, -1); // East-North perimeter

  // 3 Detailed Corrugated Steel Shipping Containers (one is an open walk-through CQB tunnel!)
  const addShippingContainer = (
    cx: number,
    cz: number,
    along: 'X' | 'Z',
    mat: THREE.Material,
    walkThrough: boolean
  ): void => {
    const L = 6.2;
    const W = 2.6;
    const H = 2.65;
    const wallT = 0.14;
    const cGroup = new THREE.Group();
    cGroup.position.set(cx, 0, cz);
    if (along === 'Z') cGroup.rotation.y = Math.PI * 0.5;
    group.add(cGroup);

    const addLocal = (
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      m: THREE.Material,
      collide: boolean,
      shootable = true,
      rotY = 0
    ): void => {
      const mesh = new THREE.Mesh(createTiledBox(w, h, d, 2.2), m);
      mesh.position.set(lx, ly, lz);
      if (rotY) mesh.rotation.y = rotY;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.material = 'metal sheet';
      cGroup.add(mesh);
      if (shootable) shootableMeshes.push(mesh);
      if (collide) {
        cGroup.updateMatrixWorld(true);
        mesh.updateMatrixWorld(true);
        colliders.push({ box: new THREE.Box3().setFromObject(mesh), tag: 'container' });
      }
    };

    // Corner castings & vertical corner steel posts
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addLocal(0.18, H, 0.18, sx * (L * 0.5 - 0.09), H * 0.5, sz * (W * 0.5 - 0.09), mats.darkSteel, false, false);
        addLocal(0.22, 0.22, 0.22, sx * (L * 0.5 - 0.09), 0.11, sz * (W * 0.5 - 0.09), mats.darkSteel, false, false);
        addLocal(0.22, 0.22, 0.22, sx * (L * 0.5 - 0.09), H - 0.11, sz * (W * 0.5 - 0.09), mats.darkSteel, false, false);
      }
    }
    // Top & bottom longitudinal side rails
    for (const sz of [-1, 1]) {
      addLocal(L, 0.14, 0.16, 0, H - 0.07, sz * (W * 0.5 - 0.08), mats.darkSteel, false, false);
      addLocal(L, 0.14, 0.16, 0, 0.07, sz * (W * 0.5 - 0.08), mats.darkSteel, false, false);
    }

    if (walkThrough) {
      // Open walk-through CQB tunnel: solid side walls + roof + thin timber deck floor + swung-back double doors!
      addLocal(L, H, wallT, 0, H * 0.5, -W * 0.5 + wallT * 0.5, mat, true);
      addLocal(L, H, wallT, 0, H * 0.5, W * 0.5 - wallT * 0.5, mat, true);
      addLocal(L, 0.12, W, 0, H - 0.06, 0, mat, false);
      addLocal(L - 0.1, 0.025, W - wallT * 2, 0, 0.012, 0, mats.woodCrate, false, false);

      // Swung-back open double doors pinned flat against exterior side walls at both ends
      for (const endX of [-1, 1]) {
        for (const sideZ of [-1, 1]) {
          addLocal(
            1.18,
            H - 0.22,
            0.08,
            endX * (L * 0.5 - 0.62),
            H * 0.5,
            sideZ * (W * 0.5 + 0.07),
            mat,
            false
          );
          // Steel door locking rod
          addLocal(
            0.035,
            H - 0.32,
            0.035,
            endX * (L * 0.5 - 0.35),
            H * 0.5,
            sideZ * (W * 0.5 + 0.13),
            galvanizedMat,
            false,
            false
          );
        }
      }
    } else {
      // Closed shipping container (single clean AABB collider + corrugated hull + end doors & locking bars)
      addLocal(L - 0.04, H - 0.04, W - 0.04, 0, H * 0.5, 0, mat, true);
      // Double cargo door seam & 4 galvanized vertical locking rods on +X end
      addLocal(0.06, H - 0.24, 0.04, L * 0.5 + 0.01, H * 0.5, 0, mats.darkSteel, false, false);
      for (const lz of [-0.85, -0.35, 0.35, 0.85]) {
        addLocal(0.045, H - 0.3, 0.045, L * 0.5 + 0.04, H * 0.5, lz, galvanizedMat, false, false);
      }
    }
  };

  // Container 1: Rust-Red OPEN WALK-THROUGH CQB TUNNEL in North Yard (X: -7.6..-1.4, Z: -23.3..-20.7)
  addShippingContainer(-4.5, -22.0, 'X', containerRedMat, true);
  // Container 2: Maritime Blue Closed Container in North-East Yard (X: +8.4..+14.6, Z: -24.8..-22.2)
  addShippingContainer(11.5, -23.5, 'X', containerBlueMat, false);
  // Container 3: Industrial Olive Closed Container in West Yard (X: -30.8..-28.2, Z: -4.6..+1.6)
  addShippingContainer(-29.5, -1.5, 'Z', containerGreenMat, false);

  // Concrete Jersey Barriers (sculpted tapered profile + hazard strip)
  const addJerseyBarrier = (x: number, z: number, along: 'X' | 'Z', len = 2.6): void => {
    const isX = along === 'X';
    // Wide concrete base
    addBox(isX ? len : 0.62, 0.32, isX ? 0.62 : len, x, 0.16, z, mats.concreteWall, {
      tileSize: 1.6,
      collide: false,
      tag: 'jersey-barrier',
    });
    // Tapered upper stem
    addBox(isX ? len : 0.3, 0.68, isX ? 0.3 : len, x, 0.66, z, mats.concreteWall, {
      tileSize: 1.6,
      collide: false,
      tag: 'jersey-barrier',
    });
    // Hazard reflector band along top crest
    addTrim(isX ? len - 0.12 : 0.32, 0.12, isX ? 0.32 : len - 0.12, x, 0.92, z, mats.hazardStripe, false);
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(x - (isX ? len * 0.5 : 0.32), 0, z - (isX ? 0.32 : len * 0.5)),
        new THREE.Vector3(x + (isX ? len * 0.5 : 0.32), 1.02, z + (isX ? 0.32 : len * 0.5))
      ),
      tag: 'jersey-barrier',
    });
  };

  addJerseyBarrier(-24.2, 6.8, 'Z', 2.6);
  addJerseyBarrier(-24.2, -10.2, 'Z', 2.6);
  addJerseyBarrier(-29.0, -16.5, 'X', 2.8);
  addJerseyBarrier(-13.8, -19.5, 'X', 2.6);
  addJerseyBarrier(4.8, -19.2, 'X', 2.6);
  addJerseyBarrier(2.2, -26.4, 'X', 2.8);

  // Stacked Wooden Pallets & Outdoor Cargo Crates
  const addPalletStack = (x: number, z: number, withCrate = true): void => {
    // 2 stacked wooden pallets
    for (let p = 0; p < 2; p++) {
      const py = p * 0.16;
      addBox(1.25, 0.04, 1.05, x, py + 0.14, z, mats.woodCrate, { tileSize: 1.0, collide: false });
      for (const dz of [-0.42, 0, 0.42]) {
        addBox(1.25, 0.12, 0.12, x, py + 0.06, z + dz, mats.woodCrate, { tileSize: 1.0, collide: false });
      }
    }
    if (withCrate) {
      addBox(1.12, 0.88, 0.94, x, 0.32 + 0.44, z, mats.woodCrate, { tileSize: 1.0, collide: false });
    }
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(x - 0.64, 0, z - 0.54),
        new THREE.Vector3(x + 0.64, withCrate ? 1.22 : 0.34, z + 0.54)
      ),
      tag: 'pallet-stack',
    });
  };

  addPalletStack(-21.2, 11.2, true);
  addPalletStack(-32.8, 9.2, true);
  addPalletStack(-25.8, -25.2, true);
  addPalletStack(-16.2, -26.2, true);
  addPalletStack(15.6, -17.6, true);
  addPalletStack(-11.2, -16.2, false);

  // Outdoor Oil Drum Clusters
  const outdoorDrums: Array<[number, number, 'red' | 'blue' | 'rusted']> = [
    [-27.4, -5.6, 'red'],
    [-26.8, -6.1, 'blue'],
    [-8.4, -22.8, 'rusted'],
    [-8.9, -22.2, 'red'],
    [15.4, -24.4, 'blue'],
    [16.0, -23.9, 'rusted'],
  ];
  for (const [bx, bz, style] of outdoorDrums) {
    addOilDrum(bx, bz, style);
  }

  // Industrial Counterbalance Forklift parked in West Loading Apron (-25.0, +0.4) facing East
  const addForklift = (fx: number, fz: number): void => {
    const fGroup = new THREE.Group();
    fGroup.position.set(fx, 0, fz);
    group.add(fGroup);

    const addPart = (
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      m: THREE.Material
    ): void => {
      const mesh = new THREE.Mesh(createTiledBox(w, h, d, 1.4), m);
      mesh.position.set(lx, ly, lz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.material = 'metal sheet';
      fGroup.add(mesh);
      shootableMeshes.push(mesh);
    };

    // Chassis body & heavy rear counterweight
    addPart(1.85, 0.58, 1.15, -0.1, 0.58, 0, craneYellowMat);
    addPart(0.52, 0.72, 1.18, -0.95, 0.72, 0, mats.darkSteel);
    // Hazard stripe bumper on rear counterweight
    addPart(0.06, 0.24, 1.12, -1.22, 0.56, 0, mats.hazardStripe);
    // Operator seat & steering column
    addPart(0.45, 0.45, 0.48, -0.22, 1.12, 0, rubberMat);
    addPart(0.12, 0.55, 0.14, 0.42, 1.12, 0, mats.darkSteel);
    // Overhead ROPS roll-cage (4 pillars + roof guard slats)
    for (const px of [-0.72, 0.56]) {
      for (const pz of [-0.5, 0.5]) {
        addPart(0.07, 1.32, 0.07, px, 1.52, pz, mats.darkSteel);
      }
    }
    addPart(1.38, 0.07, 1.08, -0.08, 2.18, 0, mats.darkSteel);
    // Tall front hydraulic mast rails & backrest
    addPart(0.12, 2.45, 0.1, 0.88, 1.38, -0.38, mats.darkSteel);
    addPart(0.12, 2.45, 0.1, 0.88, 1.38, 0.38, mats.darkSteel);
    addPart(0.08, 0.12, 0.84, 0.88, 2.52, 0, mats.darkSteel);
    addPart(0.08, 0.52, 0.86, 0.94, 0.62, 0, mats.darkSteel);
    // Twin steel forks + loaded cargo crate
    addPart(1.05, 0.05, 0.11, 1.48, 0.2, -0.26, mats.darkSteel);
    addPart(1.05, 0.05, 0.11, 1.48, 0.2, 0.26, mats.darkSteel);
    addPart(0.95, 0.82, 0.92, 1.48, 0.64, 0, mats.woodCrate);

    // 4 rubber tires
    const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 14);
    for (const [wx, wz] of [
      [-0.72, -0.56],
      [-0.72, 0.56],
      [0.54, -0.56],
      [0.54, 0.56],
    ]) {
      const wheel = new THREE.Mesh(wheelGeo, rubberMat);
      wheel.rotation.x = Math.PI * 0.5;
      wheel.position.set(wx, 0.32, wz);
      wheel.castShadow = true;
      fGroup.add(wheel);
    }

    // Single clean AABB collider covering forklift + loaded forks
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(fx - 1.28, 0, fz - 0.72),
        new THREE.Vector3(fx + 2.02, 2.55, fz + 0.72)
      ),
      tag: 'forklift',
    });
  };
  addForklift(-25.0, 0.4);

  // Industrial Backup Generator Skid in NW Yard Corner (-32.4, -24.2)
  addBox(2.6, 1.45, 1.35, -32.4, 0.725, -24.2, mats.rustedMetal, {
    tileSize: 1.6,
    tag: 'generator',
  });
  addTrim(2.72, 0.16, 1.46, -32.4, 0.08, -24.2, mats.darkSteel, true);
  addTrim(0.14, 0.95, 0.14, -31.5, 1.9, -24.2, mats.darkSteel, true); // exhaust stack
  addTrim(2.58, 0.18, 1.38, -32.4, 1.38, -24.2, mats.hazardStripe, false);

  // ==========================================================================
  // 8. LIGHTING, FLUORESCENTS, FLOODLIGHT TOWERS, VOLUMETRIC BEAMS & DUST MOTES
  // ==========================================================================
  const fog = new THREE.FogExp2(0x35404b, 0.013);
  scene.fog = fog;
  scene.background = new THREE.Color(0x485664);

  const hemiLight = new THREE.HemisphereLight(0x9eb2c6, 0x2a2b2d, 0.68);
  group.add(hemiLight);

  // Directional Sun covering the entire 54m x 44m compound (outdoor yard + North clerestory windows)
  const sunLight = new THREE.DirectionalLight(0xdbe6f0, 2.6);
  sunLight.position.set(-22.0, 26.0, -34.0);
  sunLight.target.position.set(-9.0, 0.0, -8.0);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 4.0;
  sunLight.shadow.camera.far = 85.0;
  sunLight.shadow.camera.left = -34;
  sunLight.shadow.camera.right = 34;
  sunLight.shadow.camera.top = 30;
  sunLight.shadow.camera.bottom = -30;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.028;
  group.add(sunLight);
  group.add(sunLight.target);

  // 5 Overhead Indoor Industrial Fluorescent Fixtures
  const fixtures: FluorescentFixture[] = [];
  const fixtureSpecs: Array<{
    x: number;
    z: number;
    rotY?: number;
    flickerMode: 'none' | 'subtle' | 'erratic';
    keepInNightRaid: boolean;
  }> = [
    { x: 0.0, z: 10.0, flickerMode: 'subtle', keepInNightRaid: true },
    { x: -1.2, z: 1.5, flickerMode: 'none', keepInNightRaid: false },
    { x: 1.4, z: -7.5, flickerMode: 'none', keepInNightRaid: false },
    { x: 12.2, z: 2.8, rotY: Math.PI * 0.5, flickerMode: 'none', keepInNightRaid: false },
    { x: 12.4, z: -8.6, rotY: Math.PI * 0.5, flickerMode: 'erratic', keepInNightRaid: false },
  ];

  const housingGeo = new THREE.BoxGeometry(1.55, 0.09, 0.28);
  const tubeGeo = new THREE.BoxGeometry(1.42, 0.045, 0.09);

  fixtureSpecs.forEach((spec, idx) => {
    const fGroup = new THREE.Group();
    fGroup.position.set(spec.x, CEIL_H - 0.16, spec.z);
    if (spec.rotY) fGroup.rotation.y = spec.rotY;

    const housing = new THREE.Mesh(housingGeo, mats.darkSteel);
    fGroup.add(housing);

    const tubeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6f8ee,
        emissive: 0xd8f0e2,
        emissiveIntensity: 2.6,
        roughness: 0.25,
      })
    );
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
  const emergMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff4422,
      emissive: 0xff3018,
      emissiveIntensity: 2.0,
      roughness: 0.3,
    })
  );
  const emergBox = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.22, 0.52), emergMat);
  emergBox.position.set(-9.72, 3.05, 2.5);
  group.add(emergBox);

  const emergLight = new THREE.PointLight(0xff3b1f, 1.4, 11.0, 2.0);
  emergLight.position.set(-10.1, 2.95, 2.5);
  group.add(emergLight);

  // 4 Tall Exterior Floodlight Towers with Layered Soft Volumetric Light Cones
  const floodConeTex = trackTex(createFloodConeTexture());
  const floodConeGeo = new THREE.CylinderGeometry(0.42, 4.4, 8.2, 20, 1, true);
  const floodOuterConeGeo = new THREE.CylinderGeometry(0.62, 5.8, 9.2, 20, 1, true);
  const poleGeo = new THREE.CylinderGeometry(0.1, 0.16, 8.4, 10);
  const floodlights: FloodlightRig[] = [];

  const towerSpecs: Array<{ x: number; z: number; aimX: number; aimZ: number }> = [
    { x: -34.6, z: 12.6, aimX: -25.0, aimZ: 4.0 },
    { x: -34.6, z: -28.6, aimX: -24.0, aimZ: -16.0 },
    { x: -6.0, z: -28.8, aimX: -4.5, aimZ: -19.5 },
    { x: 16.6, z: -28.6, aimX: 11.0, aimZ: -19.5 },
  ];

  towerSpecs.forEach((ts, idx) => {
    // Concrete pedestal base + collider
    addBox(0.75, 0.55, 0.75, ts.x, 0.275, ts.z, mats.concreteWall, {
      tileSize: 1.0,
      tag: 'floodlight-tower',
    });
    // Tall galvanized mast pole
    const pole = new THREE.Mesh(poleGeo, galvanizedMat);
    pole.position.set(ts.x, 4.4, ts.z);
    pole.castShadow = true;
    group.add(pole);

    const yaw = Math.atan2(ts.aimX - ts.x, ts.aimZ - ts.z);
    const headGroup = new THREE.Group();
    headGroup.position.set(ts.x, 8.4, ts.z);
    headGroup.rotation.y = yaw;
    group.add(headGroup);

    // Crossarm & dual floodlight housings
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.1, 0.1), mats.darkSteel);
    headGroup.add(arm);

    const lensMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4f8ff,
        emissive: 0xffe8c2,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      })
    );

    for (const ox of [-0.48, 0.48]) {
      const lampBody = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.26, 0.24), mats.darkSteel);
      lampBody.position.set(ox, 0.08, 0.1);
      lampBody.rotation.x = 0.45;
      headGroup.add(lampBody);

      const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.18), lensMat);
      lens.position.set(ox, 0.02, 0.23);
      lens.rotation.x = 0.45;
      headGroup.add(lens);
    }

    // Layered soft additive volumetric floodlight cone (inner beam + wider penumbra haze)
    const coneMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: floodConeTex,
        color: 0xffe8c6,
        transparent: true,
        opacity: 0.068,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const cone = new THREE.Mesh(floodConeGeo, coneMat);
    cone.position.set(0, -3.55, 2.35);
    cone.rotation.x = -0.56;
    headGroup.add(cone);

    const outerConeMat = trackMat(
      new THREE.MeshBasicMaterial({
        map: floodConeTex,
        color: 0xffeed6,
        transparent: true,
        opacity: 0.028,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    const outerCone = new THREE.Mesh(floodOuterConeGeo, outerConeMat);
    outerCone.position.set(0, -3.95, 2.6);
    outerCone.rotation.x = -0.56;
    headGroup.add(outerCone);

    const fLight = new THREE.PointLight(0xffe6bf, 10.0, 26.0, 1.7);
    fLight.position.set(ts.x + Math.sin(yaw) * 2.2, 6.4, ts.z + Math.cos(yaw) * 2.2);
    group.add(fLight);

    floodlights.push({ light: fLight, lensMat, coneMat, outerConeMat, phaseOffset: idx * 1.93 });
  });

  // Layered Volumetric Sunbeam Shafts streaming from the 2 North clerestory windows
  const sunbeamTex = trackTex(createSunbeamTexture());
  const sunbeamMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: sunbeamTex,
      color: 0xcfdde8,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const sunbeamHaloMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: sunbeamTex,
      color: 0xdbe7f2,
      transparent: true,
      opacity: 0.048,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  const beamGeo = new THREE.PlaneGeometry(3.2, 7.6);
  const beamHaloGeo = new THREE.PlaneGeometry(4.4, 8.2);
  for (const [wx1, wx2] of winRanges) {
    const wc = (wx1 + wx2) * 0.5;
    const shaftGroup = new THREE.Group();
    shaftGroup.position.set(wc + 0.55, 1.85, -11.35);
    shaftGroup.rotation.x = 0.68;
    shaftGroup.rotation.z = -0.14;

    const planeA = new THREE.Mesh(beamGeo, sunbeamMat);
    const planeB = new THREE.Mesh(beamGeo, sunbeamMat);
    planeB.rotation.y = Math.PI * 0.28;
    const haloPlane = new THREE.Mesh(beamHaloGeo, sunbeamHaloMat);
    haloPlane.rotation.y = -Math.PI * 0.18;
    shaftGroup.add(planeA, planeB, haloPlane);
    group.add(shaftGroup);
  }

  // Sunlit Floating Lint & Dust Motes concentrated inside clerestory sunbeams & open bay light shafts
  const DUST_COUNT = 220;
  const dustPositions = new Float32Array(DUST_COUNT * 3);
  const dustBase = new Float32Array(DUST_COUNT * 3);
  const dustPhases = new Float32Array(DUST_COUNT);
  const beamZones: Array<{ x: number; y: number; z: number; rx: number; ry: number; rz: number }> = [
    // Clerestory Window 1 & 2 sunbeam volumes
    { x: -5.45, y: 2.0, z: -11.35, rx: 2.2, ry: 1.65, rz: 2.6 },
    { x: 5.65, y: 2.0, z: -11.35, rx: 2.2, ry: 1.65, rz: 2.6 },
    // Open roll-up bay door light thresholds (BAY 01 - BAY 04)
    { x: -16.8, y: 1.65, z: 4.5, rx: 2.0, ry: 1.35, rz: 2.1 },
    { x: -16.8, y: 1.65, z: -8.3, rx: 2.0, ry: 1.35, rz: 2.1 },
    { x: 0.0, y: 1.65, z: -12.6, rx: 2.1, ry: 1.35, rz: 2.0 },
    { x: 12.0, y: 1.65, z: -12.6, rx: 2.1, ry: 1.35, rz: 2.0 },
  ];
  for (let i = 0; i < DUST_COUNT; i++) {
    const zone = beamZones[i % beamZones.length];
    const x = zone.x + (Math.random() * 2 - 1) * zone.rx;
    const y = Math.max(0.25, Math.min(CEIL_H - 0.35, zone.y + (Math.random() * 2 - 1) * zone.ry));
    const z = zone.z + (Math.random() * 2 - 1) * zone.rz;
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
      color: 0xe8edf2,
      size: 0.062,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  group.add(dustPoints);

  // ==========================================================================
  // 8B. LAYERED ATMOSPHERIC PARTICLES & URBAN BIOLOGICAL LIFE
  //     (Industrial dust, outdoor pollen, bay mist, lamp moths, urban birds,
  //      scurrying alley/warehouse rats, and wind-swaying perimeter weeds/ivy)
  // ==========================================================================
  const life = createAtmosphericLife({
    bounds: { minX: -35.0, maxX: 17.0, minY: 0.2, maxY: 4.5, minZ: -29.0, maxZ: 13.0 },
    dustCount: 480,
    pollenCount: 220,
    mistZones: [
      // Humid low-lying mist wisps drifting near the 4 open roll-up bay doors
      { position: [-19.2, 0.32, 4.5], radius: 3.8, count: 16, color: 0xbcc8d4 },
      { position: [-19.2, 0.32, -8.3], radius: 3.8, count: 16, color: 0xbcc8d4 },
      { position: [0.0, 0.32, -15.2], radius: 3.8, count: 16, color: 0xbcc8d4 },
      { position: [12.0, 0.32, -15.2], radius: 3.6, count: 14, color: 0xbcc8d4 },
      // Container yard asphalt & drainage trench humidity wisps
      { position: [-26.5, 0.28, -2.5], radius: 5.5, count: 18, color: 0xaab8c6 },
      { position: [-4.8, 0.28, -22.2], radius: 5.2, count: 18, color: 0xaab8c6 },
      { position: [8.8, 0.28, -23.8], radius: 4.5, count: 14, color: 0xaab8c6 },
    ],
    lampSwarms: [
      // 4 tall exterior floodlight towers
      { position: [-33.2, 7.6, 11.4], count: 12, radius: 1.35, color: 0xffe8c2 },
      { position: [-33.2, 7.6, -27.0], count: 12, radius: 1.35, color: 0xffe8c2 },
      { position: [-5.7, 7.6, -27.2], count: 12, radius: 1.35, color: 0xffe8c2 },
      { position: [15.5, 7.6, -27.0], count: 12, radius: 1.35, color: 0xffe8c2 },
      // 5 interior overhead fluorescent fixtures
      { position: [0.0, 3.72, 10.0], count: 7, radius: 0.85, color: 0xd8f0e2 },
      { position: [-1.2, 3.72, 1.5], count: 8, radius: 0.95, color: 0xd8f0e2 },
      { position: [1.4, 3.72, -7.5], count: 8, radius: 0.95, color: 0xd8f0e2 },
      { position: [12.2, 3.72, 2.8], count: 6, radius: 0.8, color: 0xd8f0e2 },
      { position: [12.4, 3.72, -8.6], count: 7, radius: 0.85, color: 0xd8f0e2 },
      // West loading dock emergency exit beacon
      { position: [-10.1, 2.95, 2.5], count: 6, radius: 0.7, color: 0xff6644 },
    ],
    birdPerches: [
      // Perched atop shipping containers (H = 2.65m)
      { position: [-5.8, 2.66, -21.4], roamRadius: 11, circleHeight: 8.5 },
      { position: [-2.6, 2.66, -22.6], roamRadius: 10, circleHeight: 9.0 },
      { position: [10.4, 2.66, -23.1], roamRadius: 11, circleHeight: 8.2 },
      { position: [13.2, 2.66, -24.1], roamRadius: 10, circleHeight: 9.2 },
      { position: [-29.3, 2.66, -2.8], roamRadius: 11, circleHeight: 8.0 },
      { position: [-29.7, 2.66, 0.5], roamRadius: 10, circleHeight: 8.8 },
      // Warehouse roof parapet edges (Y = CEIL_H + 0.91 = 5.11m)
      { position: [-10.5, 5.11, -14.0], roamRadius: 13, circleHeight: 10.0 },
      { position: [5.5, 5.11, -14.0], roamRadius: 13, circleHeight: 10.5 },
      { position: [-18.0, 5.11, -1.5], roamRadius: 12, circleHeight: 9.8 },
      { position: [-18.0, 5.11, 9.2], roamRadius: 12, circleHeight: 9.5 },
      // Concrete jersey barriers (top crest Y = 1.0m)
      { position: [-24.2, 1.0, 6.4], roamRadius: 9, circleHeight: 7.5 },
      { position: [-13.8, 1.0, -19.5], roamRadius: 10, circleHeight: 7.8 },
      { position: [4.8, 1.0, -19.2], roamRadius: 10, circleHeight: 8.0 },
    ],
    critterRuns: [
      // Scurrying along shipping container bases
      { start: [-7.4, 0, -20.55], end: [-1.6, 0, -20.55] },
      { start: [8.6, 0, -22.05], end: [14.4, 0, -22.05] },
      { start: [-28.05, 0, -4.4], end: [-28.05, 0, 1.4] },
      // Outdoor pallet stacks & exterior warehouse/perimeter baseboards
      { start: [-35.45, 0, -25.0], end: [-35.45, 0, -17.5] },
      { start: [-16.8, 0, -14.35], end: [-10.5, 0, -14.35] },
      // Indoor warehouse wall baseboards & storage alcoves
      { start: [-17.65, 0, -13.4], end: [-17.65, 0, -10.8] },
      { start: [-8.6, 0, -13.65], end: [-2.6, 0, -13.65] },
      { start: [8.0, 0, 13.65], end: [12.4, 0, 13.65] },
    ],
    foliage: [
      // West perimeter chain-link fence base weeds & creeping ivy draping down the mesh
      { position: [-35.62, 0, 10.8], kind: 'weed', scale: 1.05 },
      { position: [-35.62, 2.55, 6.2], kind: 'ivy', scale: 1.15 },
      { position: [-35.62, 0, 1.5], kind: 'weed', scale: 0.9 },
      { position: [-35.62, 2.65, -5.8], kind: 'ivy', scale: 1.2 },
      { position: [-35.62, 0, -12.4], kind: 'weed', scale: 1.1 },
      { position: [-35.62, 2.5, -19.6], kind: 'ivy', scale: 1.1 },
      { position: [-35.62, 0, -26.8], kind: 'weed', scale: 1.0 },
      // North perimeter chain-link fence base weeds & creeping ivy
      { position: [-30.5, 2.55, -29.62], kind: 'ivy', scale: 1.15 },
      { position: [-23.2, 0, -29.62], kind: 'weed', scale: 1.0 },
      { position: [-14.6, 2.65, -29.62], kind: 'ivy', scale: 1.2 },
      { position: [-8.4, 0, -29.62], kind: 'weed', scale: 0.95 },
      { position: [1.4, 2.5, -29.62], kind: 'ivy', scale: 1.1 },
      { position: [9.6, 0, -29.62], kind: 'weed', scale: 1.05 },
      { position: [15.4, 2.55, -29.62], kind: 'ivy', scale: 1.1 },
      // South-West & East-North perimeter fence corners
      { position: [-31.4, 0, 13.62], kind: 'weed', scale: 1.0 },
      { position: [-24.6, 2.5, 13.62], kind: 'ivy', scale: 1.1 },
      { position: [-19.4, 0, 13.62], kind: 'weed', scale: 0.85 },
      { position: [17.62, 0, -25.8], kind: 'weed', scale: 0.95 },
      { position: [17.62, 2.6, -19.2], kind: 'ivy', scale: 1.15 },
      { position: [17.62, 0, -15.4], kind: 'weed', scale: 0.9 },
      // Concrete jersey barrier edges & yard asphalt expansion cracks
      { position: [-24.55, 0, 5.45], kind: 'weed', scale: 0.8 },
      { position: [-23.85, 0, -11.55], kind: 'weed', scale: 0.85 },
      { position: [-27.55, 0, -16.85], kind: 'weed', scale: 0.8 },
      { position: [-12.45, 0, -19.85], kind: 'weed', scale: 0.85 },
      { position: [6.15, 0, -19.55], kind: 'weed', scale: 0.8 },
      { position: [0.75, 0, -26.75], kind: 'weed', scale: 0.85 },
      // Container corners, generator skid & exterior warehouse wall cracks
      { position: [-30.95, 0, -4.65], kind: 'weed', scale: 0.9 },
      { position: [-33.85, 0, -23.4], kind: 'weed', scale: 0.95 },
      { position: [-18.3, 0, 0.2], kind: 'weed', scale: 0.8 },
      { position: [-18.3, 1.95, -12.6], kind: 'ivy', scale: 0.95 },
      { position: [-6.4, 0, -14.3], kind: 'weed', scale: 0.85 },
      { position: [6.2, 0, -14.3], kind: 'weed', scale: 0.8 },
    ],
  });
  group.add(life.group);

  // ==========================================================================
  // 9. 14 INTERACTIVE TACTICAL STEEL SILHOUETTE TARGETS (INDOOR + OUTDOOR)
  // ==========================================================================
  const targets = new Map<string, SteelTargetEntity>();
  const targetList: SteelTargetEntity[] = [];

  const torsoGeo = new THREE.BoxGeometry(0.46, 0.62, 0.028);
  const headGeo = new THREE.BoxGeometry(0.2, 0.22, 0.028);
  const postGeo = new THREE.BoxGeometry(0.065, 0.92, 0.04);
  const baseCrossGeo = new THREE.BoxGeometry(0.56, 0.05, 0.52);

  const targetPlacements: Array<{ x: number; z: number; yaw: number }> = [
    // Indoor Warehouse (10 targets)
    { x: 0.4, z: -0.6, yaw: 0.0 }, // target-1: Central bay front-center
    { x: -6.35, z: -4.5, yaw: 0.35 }, // target-2: Central bay NW column peek
    { x: 4.55, z: -2.4, yaw: -0.52 }, // target-3: Central bay east side
    { x: -4.2, z: -11.4, yaw: 0.22 }, // target-4: Central bay north under clerestory shaft
    { x: 10.6, z: 5.8, yaw: -1.85 }, // target-5: East South Office guarding entry
    { x: 15.6, z: 9.6, yaw: Math.PI }, // target-6: East South Office behind L-baffle
    { x: 14.5, z: -10.8, yaw: -0.68 }, // target-7: East North Killhouse behind desk
    { x: 10.2, z: -4.3, yaw: -1.28 }, // target-8: East North Killhouse peeking interior window
    { x: -15.0, z: 6.8, yaw: 2.25 }, // target-9: West Loading Dock south alcove
    { x: -15.4, z: -10.6, yaw: 0.85 }, // target-10: West Dark Storage north corridor
    // Outdoor Container Loading Yard (4 targets)
    { x: -26.8, z: 5.2, yaw: 1.25 }, // target-11: West Apron flanking Forklift & BAY 01
    { x: -31.8, z: -9.5, yaw: 0.72 }, // target-12: West Container Yard north of Olive container
    { x: -0.6, z: -22.0, yaw: 0.25 }, // target-13: North Yard east exit of Walk-Through Red container
    { x: 7.2, z: -20.6, yaw: -0.45 }, // target-14: North-East Yard flanking Blue container & BAY 04
  ];

  targetPlacements.forEach((tp, idx) => {
    const id = `target-${idx + 1}`;
    const root = new THREE.Group();
    root.position.set(tp.x, 0, tp.z);
    root.rotation.y = tp.yaw;
    group.add(root);

    const base = new THREE.Mesh(baseCrossGeo, mats.darkSteel);
    base.position.y = 0.025;
    base.castShadow = true;
    base.receiveShadow = true;
    root.add(base);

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
  // 10. 14 TACTICAL INDOOR + OUTDOOR ENEMY SPAWNS (ALL CLEAR OF COLLIDERS)
  // ==========================================================================
  const enemySpawns: EnemySpawnSpec[] = [
    // Indoor Warehouse (8 spawns)
    {
      id: 'wh-central-south',
      position: [-1.5, 0, 4.2],
      patrol: [
        [-1.5, 0, 4.2],
        [1.5, 0, 4.2],
        [1.5, 0, 0.2],
      ],
      zone: 'Central Bay South',
    },
    {
      id: 'wh-central-west',
      position: [-7.5, 0, -2.0],
      patrol: [
        [-7.5, 0, -2.0],
        [-7.5, 0, 3.8],
        [-7.5, 0, -8.5],
      ],
      zone: 'Central Bay West',
    },
    {
      id: 'wh-central-north',
      position: [1.8, 0, -10.5],
      patrol: [
        [1.8, 0, -10.5],
        [-4.2, 0, -11.8],
        [5.2, 0, -11.8],
      ],
      zone: 'Central Bay North',
    },
    {
      id: 'wh-east-office',
      position: [10.5, 0, 3.2],
      patrol: [
        [10.5, 0, 3.2],
        [10.5, 0, 6.2],
        [14.8, 0, 3.2],
      ],
      zone: 'East South Office',
    },
    {
      id: 'wh-east-baffle',
      position: [15.4, 0, 11.2],
      patrol: [
        [15.4, 0, 11.2],
        [15.4, 0, 4.2],
        [11.2, 0, 11.6],
      ],
      zone: 'East Office Flank',
    },
    {
      id: 'wh-east-killhouse',
      position: [11.8, 0, -6.5],
      patrol: [
        [11.8, 0, -6.5],
        [14.5, 0, -4.5],
        [12.0, 0, -11.5],
      ],
      zone: 'East Killhouse',
    },
    {
      id: 'wh-west-dock',
      position: [-11.8, 0, 2.5],
      patrol: [
        [-11.8, 0, 2.5],
        [-15.5, 0, 4.2],
        [-11.8, 0, 9.5],
      ],
      zone: 'West Loading Dock',
    },
    {
      id: 'wh-west-storage',
      position: [-11.5, 0, -8.2],
      patrol: [
        [-11.5, 0, -8.2],
        [-16.0, 0, -8.2],
        [-11.5, 0, -11.2],
      ],
      zone: 'West Dark Storage',
    },
    // Outdoor Container Loading Yard (6 spawns)
    {
      id: 'wh-yard-sw',
      position: [-22.2, 0, 9.2],
      patrol: [
        [-22.2, 0, 9.2],
        [-27.5, 0, 9.2],
        [-22.2, 0, 4.2],
      ],
      zone: 'West Apron South',
    },
    {
      id: 'wh-yard-west',
      position: [-33.2, 0, -1.5],
      patrol: [
        [-33.2, 0, -1.5],
        [-33.2, 0, 5.0],
        [-33.2, 0, -9.5],
      ],
      zone: 'West Container Lane',
    },
    {
      id: 'wh-yard-nw',
      position: [-22.2, 0, -13.5],
      patrol: [
        [-22.2, 0, -13.5],
        [-22.2, 0, -7.5],
        [-26.8, 0, -19.5],
      ],
      zone: 'North-West Apron',
    },
    {
      id: 'wh-yard-tunnel',
      position: [-9.8, 0, -22.0],
      patrol: [
        [-9.8, 0, -22.0],
        [-4.5, 0, -22.0],
        [0.8, 0, -22.0],
      ],
      zone: 'Container Tunnel',
    },
    {
      id: 'wh-yard-north',
      position: [0.5, 0, -17.2],
      patrol: [
        [0.5, 0, -17.2],
        [-8.5, 0, -17.2],
        [8.5, 0, -17.2],
      ],
      zone: 'North Loading Apron',
    },
    {
      id: 'wh-yard-ne',
      position: [12.0, 0, -18.0],
      patrol: [
        [12.0, 0, -18.0],
        [6.0, 0, -26.5],
        [15.5, 0, -26.5],
      ],
      zone: 'North-East Yard',
    },
  ];

  // ==========================================================================
  // 11. BULLET HOLE DECALS (RING BUFFER MAX 60) & IMPACT SPARK/DUST POOL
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
  // 12. LIGHTING PRESET CONTROLLER & UPDATE LOOP
  // ==========================================================================
  let currentPreset: BodycamSettings['lightingPreset'] = 'overcast_cqb';
  let sunbeamBaseOpacity = 0.11;
  let sunbeamHaloBaseOpacity = 0.048;
  let floodConeBaseOpacity = 0.068;
  let floodOuterConeBaseOpacity = 0.028;

  const setLightingPreset = (preset: BodycamSettings['lightingPreset']): void => {
    currentPreset = preset;

    if (preset === 'overcast_cqb') {
      fog.color.setHex(0x35404b);
      fog.density = 0.013;
      scene.background = new THREE.Color(0x485664);

      sunLight.color.setHex(0xdbe6f0);
      sunLight.intensity = 2.6;
      hemiLight.color.setHex(0x9eb2c6);
      hemiLight.groundColor.setHex(0x2a2b2d);
      hemiLight.intensity = 0.68;

      sunbeamMat.color.setHex(0xcfdde8);
      sunbeamHaloMat.color.setHex(0xdbe7f2);
      sunbeamBaseOpacity = 0.11;
      sunbeamHaloBaseOpacity = 0.048;
      sunbeamMat.opacity = sunbeamBaseOpacity;
      sunbeamHaloMat.opacity = sunbeamHaloBaseOpacity;
      dustMat.color.setHex(0xe4eaf0);
      dustMat.opacity = 0.42;

      for (const f of fixtures) {
        f.baseIntensity = 6.5;
        f.light.color.setHex(0xd8f0e2);
        f.tubeMat.emissive.setHex(0xd8f0e2);
        f.tubeMat.emissiveIntensity = 2.6;
        f.light.intensity = 6.5;
      }

      floodConeBaseOpacity = 0.068;
      floodOuterConeBaseOpacity = 0.028;
      for (const fl of floodlights) {
        fl.light.intensity = 10.0;
        fl.lensMat.emissiveIntensity = 2.0;
        fl.coneMat.opacity = floodConeBaseOpacity;
        fl.outerConeMat.opacity = floodOuterConeBaseOpacity;
      }

      emergLight.intensity = 1.4;
      emergMat.emissiveIntensity = 1.8;
    } else if (preset === 'night_raid') {
      fog.color.setHex(0x05080d);
      fog.density = 0.022;
      scene.background = new THREE.Color(0x05080f);

      sunLight.color.setHex(0x4a6fa5);
      sunLight.intensity = 0.45;
      hemiLight.color.setHex(0x182538);
      hemiLight.groundColor.setHex(0x07080a);
      hemiLight.intensity = 0.18;

      sunbeamMat.color.setHex(0x3a5a8a);
      sunbeamHaloMat.color.setHex(0x466b9e);
      sunbeamBaseOpacity = 0.038;
      sunbeamHaloBaseOpacity = 0.018;
      sunbeamMat.opacity = sunbeamBaseOpacity;
      sunbeamHaloMat.opacity = sunbeamHaloBaseOpacity;
      dustMat.color.setHex(0x9fb8d8);
      dustMat.opacity = 0.22;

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

      floodConeBaseOpacity = 0.14;
      floodOuterConeBaseOpacity = 0.062;
      for (const fl of floodlights) {
        fl.light.intensity = 22.0;
        fl.lensMat.emissiveIntensity = 3.8;
        fl.coneMat.opacity = floodConeBaseOpacity;
        fl.outerConeMat.opacity = floodOuterConeBaseOpacity;
      }

      emergLight.intensity = 5.5;
      emergMat.emissiveIntensity = 4.2;
    } else {
      // harsh_sun: crisp bright daylight outdoor yard vs moody warehouse interior contrast
      fog.color.setHex(0xa2b6c7);
      fog.density = 0.008;
      scene.background = new THREE.Color(0x8fb5d9);

      sunLight.color.setHex(0xfff0d2);
      sunLight.intensity = 5.2;
      hemiLight.color.setHex(0xdce7f2);
      hemiLight.groundColor.setHex(0x322d26);
      hemiLight.intensity = 0.72;

      sunbeamMat.color.setHex(0xffe5b4);
      sunbeamHaloMat.color.setHex(0xfff0cc);
      sunbeamBaseOpacity = 0.22;
      sunbeamHaloBaseOpacity = 0.095;
      sunbeamMat.opacity = sunbeamBaseOpacity;
      sunbeamHaloMat.opacity = sunbeamHaloBaseOpacity;
      dustMat.color.setHex(0xfff2d6);
      dustMat.opacity = 0.56;

      for (const f of fixtures) {
        f.baseIntensity = 1.6;
        f.light.color.setHex(0xf2ece0);
        f.tubeMat.emissive.setHex(0xf2ece0);
        f.tubeMat.emissiveIntensity = 0.75;
        f.light.intensity = 1.6;
      }

      floodConeBaseOpacity = 0.015;
      floodOuterConeBaseOpacity = 0.006;
      for (const fl of floodlights) {
        fl.light.intensity = 2.5;
        fl.lensMat.emissiveIntensity = 0.6;
        fl.coneMat.opacity = floodConeBaseOpacity;
        fl.outerConeMat.opacity = floodOuterConeBaseOpacity;
      }

      emergLight.intensity = 1.0;
      emergMat.emissiveIntensity = 1.4;
    }

    life.setLightingMood(preset);
  };

  // ==========================================================================
  // 13. LEVEL CONTEXT ASSEMBLY & CLEAN DISPOSE
  // ==========================================================================
  const levelContext: LevelContext = {
    mapId: 'warehouse',
    group,
    colliders,
    shootableMeshes,
    spawnPosition: new THREE.Vector3(0, 0, 11.2),
    spawnYaw: 0,
    targetsHitCount: 0,
    totalTargets: targetList.length,
    enemySpawns,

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
          const burst = Math.sin(t * 3.1) * Math.sin(t * 13.7);
          const buzz = Math.sin(t * 48.0) > 0.2 ? 1.0 : 0.18;
          factor = burst > 0.55 ? buzz : 0.92 + Math.sin(t * 19.0) * 0.05;
        }
        f.light.intensity = f.baseIntensity * factor;
        f.tubeMat.emissiveIntensity = (currentPreset === 'night_raid' ? 1.1 : 2.6) * factor;
      }

      // 1B. Subtle animated volumetric shimmer on sunbeam shafts & floodlight cones
      const beamShimmer = 0.93 + Math.sin(elapsed * 0.72) * 0.05 + Math.sin(elapsed * 1.85) * 0.02;
      sunbeamMat.opacity = sunbeamBaseOpacity * beamShimmer;
      sunbeamHaloMat.opacity = sunbeamHaloBaseOpacity * (0.91 + Math.cos(elapsed * 0.58) * 0.09);
      floodConeTex.offset.x = (elapsed * 0.016) % 1;
      for (const fl of floodlights) {
        const conePulse =
          0.92 + Math.sin(elapsed * 0.88 + fl.phaseOffset) * 0.06 + Math.sin(elapsed * 2.3 + fl.phaseOffset) * 0.02;
        fl.coneMat.opacity = floodConeBaseOpacity * conePulse;
        fl.outerConeMat.opacity = floodOuterConeBaseOpacity * conePulse;
      }

      // 2. Slowly drifting sunlit lint & dust motes catching light shafts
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

      // 2B. Layered atmospheric particles & urban biological life
      life.update(clampedDt, elapsed);

      // 3. Spring-hinge steel target animations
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

      const disposedTexs = new Set<THREE.Texture>();
      const disposeTexture = (tex: THREE.Texture | null | undefined): void => {
        if (tex && !disposedTexs.has(tex)) {
          disposedTexs.add(tex);
          tex.dispose();
        }
      };

      for (const tex of extraTextures) {
        disposeTexture(tex);
      }
      for (const mat of extraMaterials) {
        mat.dispose();
      }
      for (const mat of Object.values(mats) as THREE.MeshStandardMaterial[]) {
        disposeTexture(mat.map);
        disposeTexture(mat.normalMap);
        disposeTexture(mat.roughnessMap);
        disposeTexture(mat.aoMap);
        disposeTexture(mat.metalnessMap);
        disposeTexture(mat.bumpMap);
        disposeTexture(mat.emissiveMap);
        mat.dispose();
      }

      colliders.length = 0;
      shootableMeshes.length = 0;
    },
  };

  setLightingPreset('overcast_cqb');

  return levelContext;
}
