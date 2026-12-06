import * as THREE from 'three';

export interface LampSwarmAnchor {
  position: [number, number, number];
  count?: number; // default 8
  radius?: number; // default 0.9
  color?: number; // optional tint
}

export interface BirdPerchAnchor {
  position: [number, number, number];
  roamRadius?: number; // default 10
  circleHeight?: number; // default 7.5
}

export interface CritterRunAnchor {
  start: [number, number, number];
  end: [number, number, number];
}

export interface FoliageClusterAnchor {
  position: [number, number, number];
  kind:
    | 'palm'
    | 'shrub'
    | 'fern'
    | 'weed'
    | 'ivy'
    | 'bramble'
    | 'tallgrass'
    | 'mushroom'
    | 'hanging_moss';
  scale?: number;
}

export interface EmberZoneConfig {
  position: [number, number, number];
  radius: number;
  count?: number;
}

export interface AtmosphericLifeConfig {
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  dustCount?: number; // floating interior/exterior dust motes
  pollenCount?: number; // outdoor drifting pollen/ash flecks
  mistZones?: { position: [number, number, number]; radius: number; count?: number; color?: number }[];
  emberZones?: EmberZoneConfig[]; // rising hellfire ember sparks
  fireflyCount?: number; // nocturnal pulsing forest fireflies / spores
  lampSwarms?: LampSwarmAnchor[];
  birdPerches?: BirdPerchAnchor[];
  critterRuns?: CritterRunAnchor[];
  foliage?: FoliageClusterAnchor[];
}

export interface AtmosphericLifeSystem {
  group: THREE.Group;
  update: (dt: number, elapsed: number) => void;
  startleNear: (point: THREE.Vector3, radius?: number) => void;
  setLightingMood: (preset: 'overcast_cqb' | 'night_raid' | 'harsh_sun') => void;
  dispose: () => void;
}

type LightingPreset = 'overcast_cqb' | 'night_raid' | 'harsh_sun';

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Soft radial bokeh disc texture for suspended dust & pollen flecks */
function createBokehTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  g.addColorStop(0.28, 'rgba(255, 252, 245, 0.85)');
  g.addColorStop(0.62, 'rgba(245, 242, 236, 0.28)');
  g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Soft layered organic vapor texture for low-lying humidity/mist wisps */
function createMistTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const puffs: Array<[number, number, number, number]> = [
    [64, 68, 56, 0.36],
    [40, 62, 38, 0.28],
    [88, 62, 36, 0.27],
    [54, 52, 34, 0.24],
    [76, 74, 42, 0.25],
    [28, 70, 26, 0.18],
    [100, 68, 26, 0.17],
  ];

  for (const [px, py, r, alpha] of puffs) {
    const g = ctx.createRadialGradient(px, py, r * 0.06, px, py, r);
    g.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
    g.addColorStop(0.45, `rgba(244, 248, 252, ${(alpha * 0.48).toFixed(3)})`);
    g.addColorStop(0.78, `rgba(238, 244, 250, ${(alpha * 0.16).toFixed(3)})`);
    g.addColorStop(1, 'rgba(240, 245, 250, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds an arched, tapered botanical frond geometry (origin at stem base,
 * extending along +Z and arching upward then gracefully drooping).
 * Optional serration adds scalloped pinnae undulations along fern edges,
 * and tipCurl adds natural downward tip curvature.
 */
function createArchedFrondGeometry(
  length: number,
  maxWidth: number,
  archHeight: number,
  droop: number,
  segments = 7,
  serration = 0,
  tipCurl = 0
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const z = t * length;
    // Arch rises smoothly then droops with optional delicate tip curl
    const curlDrop = tipCurl > 0 ? t * t * t * t * tipCurl : 0;
    const y = Math.sin(t * Math.PI * 0.84) * archHeight - t * t * droop - curlDrop;
    // Tapered organic width profile (narrow stem base, broad middle, pointed tip)
    const baseProfile = Math.sin(Math.pow(t, 0.62) * Math.PI);
    const pinnaScallop =
      serration > 0 && i > 0 && i < segments
        ? 1.0 - serration * (i % 2 === 0 ? 0.15 : 0.85)
        : 1.0;
    const halfW = maxWidth * 0.5 * baseProfile * pinnaScallop;
    // Slight V-fold along midrib + subtle upward cup near base for 3D catch-light depth
    const foldDrop = halfW * (0.24 + t * 0.08);
    // Subtle organic lateral curve so fronds don't look ruler-straight
    const lateralSway = Math.sin(t * Math.PI) * maxWidth * 0.06;

    // Left edge, center midrib, right edge
    positions.push(-halfW + lateralSway, y - foldDrop, z);
    positions.push(lateralSway, y, z);
    positions.push(halfW + lateralSway, y - foldDrop, z);

    normals.push(-0.28, 0.94, 0.15);
    normals.push(0, 1, 0);
    normals.push(0.28, 0.94, 0.15);

    uvs.push(0, t);
    uvs.push(0.5, t);
    uvs.push(1, t);

    if (i < segments) {
      const row = i * 3;
      const next = (i + 1) * 3;
      // Left half
      indices.push(row, next, row + 1);
      indices.push(row + 1, next, next + 1);
      // Right half
      indices.push(row + 1, next + 1, row + 2);
      indices.push(row + 2, next + 1, next + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Curved grass/weed blade geometry (origin at ground base, curving upward + outward) */
function createWeedBladeGeometry(height: number, width: number, bend: number): THREE.BufferGeometry {
  const segments = 5;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const y = t * height - t * t * t * (height * 0.12);
    const z = t * t * bend;
    const halfW = width * 0.5 * (1 - t * 0.9);
    positions.push(-halfW, y, z);
    positions.push(halfW, y, z);

    if (i < segments) {
      const r = i * 2;
      const n = (i + 1) * 2;
      indices.push(r, n, r + 1);
      indices.push(r + 1, n, n + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Tapered cupped organic leaf geometry with arched midrib and drooping tip for shrubs, brambles & ivy */
function createLeafCardGeometry(length: number, width: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const hwUpper = width * 0.34;
  const positions = new Float32Array([
    0, 0, 0, // 0: petiole base
    -hw, 0.012, length * 0.32, // 1: lower-left margin
    0, 0.036, length * 0.36, // 2: lower midrib arch
    hw, 0.012, length * 0.32, // 3: lower-right margin
    -hwUpper, 0.008, length * 0.68, // 4: upper-left margin
    0, 0.024, length * 0.72, // 5: upper midrib arch
    hwUpper, 0.008, length * 0.68, // 6: upper-right margin
    0, -0.028, length, // 7: drooping pointed tip
  ]);
  const indices = [
    0, 1, 2,
    0, 2, 3,
    1, 4, 2,
    2, 4, 5,
    2, 5, 6,
    2, 6, 3,
    4, 7, 5,
    5, 7, 6,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Arched thorny bramble cane geometry (origin at root base, arching upward
 * along +Y/+Z with organic whip-droop and alternating sharp thorns jutting off the stem).
 */
function createBrambleCaneGeometry(length: number, archHeight: number): THREE.BufferGeometry {
  const segments = 9;
  const sides = 4;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const z = t * length;
    const y =
      Math.sin(t * Math.PI * 0.86) * archHeight -
      t * t * (archHeight * 0.36) -
      t * t * t * (archHeight * 0.14);
    const xWobble = Math.sin(t * Math.PI * 2.35) * 0.055 + Math.cos(t * Math.PI * 1.1) * 0.018;
    const radius = 0.018 * (1 - t * 0.68);

    // Approximate tangent for cross-section orientation
    const tNext = Math.min(1, t + 0.02);
    const dz = tNext * length - z;
    const dy =
      Math.sin(tNext * Math.PI * 0.86) * archHeight -
      tNext * tNext * (archHeight * 0.36) -
      tNext * tNext * tNext * (archHeight * 0.14) -
      y;
    const tLen = Math.max(1e-4, Math.hypot(dy, dz));
    const ny = dz / tLen;
    const nz = -dy / tLen;

    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const ca = Math.cos(a) * radius;
      const sa = Math.sin(a) * radius;
      positions.push(xWobble + ca, y + sa * ny, z + sa * nz);
    }

    if (i < segments) {
      const row = i * sides;
      const next = (i + 1) * sides;
      for (let s = 0; s < sides; s++) {
        const sn = (s + 1) % sides;
        indices.push(row + s, next + s, row + sn);
        indices.push(row + sn, next + s, next + sn);
      }
    }

    // Add sharp protruding thorns along mid-cane segments
    if (i >= 1 && i <= segments - 1) {
      const baseIdx = positions.length / 3;
      const sideSign = i % 2 === 0 ? 1 : -1;
      const thornLen = 0.052 * (1 - t * 0.32);
      positions.push(
        xWobble + sideSign * radius * 0.8,
        y + 0.008,
        z - 0.014,
        xWobble + sideSign * radius * 0.8,
        y - 0.008,
        z + 0.014,
        xWobble + sideSign * (radius + thornLen),
        y + 0.02,
        z - 0.01
      );
      indices.push(baseIdx, baseIdx + 1, baseIdx + 2);
      indices.push(baseIdx, baseIdx + 2, baseIdx + 1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Compound dense tuft of 7 gracefully arched wild sedge / tall forest grass blades
 * merged into a single BufferGeometry to keep draw calls low while adding organic
 * parabolic bend, tip curl, and subtle lateral twist.
 */
function createTallGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const segments = 7;

  const bladeSpecs: ReadonlyArray<{
    angle: number;
    offsetR: number;
    height: number;
    width: number;
    bend: number;
    droop: number;
    twist: number;
  }> = [
    { angle: 0.0, offsetR: 0.02, height: 0.98, width: 0.054, bend: 0.38, droop: 0.18, twist: 0.18 },
    { angle: 0.92, offsetR: 0.05, height: 0.85, width: 0.046, bend: 0.31, droop: 0.13, twist: -0.22 },
    { angle: 1.86, offsetR: 0.04, height: 1.12, width: 0.056, bend: 0.46, droop: 0.24, twist: 0.15 },
    { angle: 2.78, offsetR: 0.06, height: 0.78, width: 0.044, bend: 0.27, droop: 0.11, twist: -0.16 },
    { angle: 3.74, offsetR: 0.03, height: 0.94, width: 0.05, bend: 0.39, droop: 0.19, twist: 0.24 },
    { angle: 4.65, offsetR: 0.05, height: 0.89, width: 0.045, bend: 0.34, droop: 0.15, twist: -0.19 },
    { angle: 5.52, offsetR: 0.02, height: 1.04, width: 0.048, bend: 0.42, droop: 0.22, twist: 0.12 },
  ];

  for (const spec of bladeSpecs) {
    const baseVertex = positions.length / 3;
    const cosA = Math.cos(spec.angle);
    const sinA = Math.sin(spec.angle);
    const ox = cosA * spec.offsetR;
    const oz = sinA * spec.offsetR;

    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      // Graceful parabolic rise with heavier gravity droop toward the fine tip
      const y = t * spec.height - t * t * t * spec.droop - t * t * t * t * (spec.droop * 0.35);
      const radial = (t * t * 0.72 + t * t * t * 0.28) * spec.bend;
      const halfW = spec.width * 0.5 * (1 - t * 0.93);

      // Subtle twist along blade length so specular light glints naturally
      const twistAng = spec.angle + t * spec.twist;
      const cx = ox + cosA * radial;
      const cz = oz + sinA * radial;
      const lx = -Math.sin(twistAng) * halfW;
      const lz = Math.cos(twistAng) * halfW;

      positions.push(cx - lx, y, cz - lz);
      positions.push(cx + lx, y, cz + lz);

      if (i < segments) {
        const r = baseVertex + i * 2;
        const n = baseVertex + (i + 1) * 2;
        indices.push(r, n, r + 1);
        indices.push(r + 1, n, n + 1);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Organic domed forest mushroom / toadstool cap geometry (origin at stem-cap
 * underside junction, dome rising along +Y with slight flared rim).
 */
function createMushroomCapGeometry(radius: number, height: number): THREE.BufferGeometry {
  const radialSegs = 10;
  const ringProfile: ReadonlyArray<[number, number]> = [
    [0.0, height],
    [0.32, height * 0.95],
    [0.65, height * 0.72],
    [0.93, height * 0.31],
    [1.02, 0.02 * height],
    [0.88, -height * 0.09],
    [0.24, 0.0],
  ];

  const positions: number[] = [];
  const indices: number[] = [];

  // Top center apex vertex
  positions.push(0, ringProfile[0][1], 0);

  for (let r = 1; r < ringProfile.length; r++) {
    const [rFrac, y] = ringProfile[r];
    for (let s = 0; s < radialSegs; s++) {
      const a = (s / radialSegs) * Math.PI * 2;
      // Subtle organic rim undulation
      const wobble = r >= 3 && r <= 5 ? 1 + Math.sin(a * 3) * 0.065 + Math.cos(a * 2) * 0.03 : 1;
      const rad = radius * rFrac * wobble;
      positions.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
    }
  }

  // Cap apex fan
  for (let s = 0; s < radialSegs; s++) {
    const sn = (s + 1) % radialSegs;
    indices.push(0, 1 + sn, 1 + s);
  }

  // Ring strips
  for (let r = 1; r < ringProfile.length - 1; r++) {
    const row = 1 + (r - 1) * radialSegs;
    const next = 1 + r * radialSegs;
    for (let s = 0; s < radialSegs; s++) {
      const sn = (s + 1) % radialSegs;
      indices.push(row + s, row + sn, next + s);
      indices.push(row + sn, next + sn, next + s);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Drooping mossy lichen / Spanish moss curtain geometry (origin at top
 * attachment point y=0, hanging downward along -Y with scalloped taper
 * and subtle helical twist so curtains read volumetrically from all angles).
 */
function createHangingMossGeometry(length: number, maxWidth: number): THREE.BufferGeometry {
  const segments = 9;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const y = -t * length;
    // Irregular scalloped lichen taper: fuller near top, frayed wisps at tip
    const scallop = 0.74 + 0.26 * Math.sin(t * Math.PI * 5.2);
    const taper = Math.pow(1 - t, 0.7) * (0.35 + 0.65 * Math.sin(Math.min(1, t * 2.5) * Math.PI * 0.5));
    const halfW = maxWidth * 0.5 * taper * scallop;
    const zWave = Math.sin(t * Math.PI * 2.3) * 0.048;
    const twist = t * 0.85;
    const cosT = Math.cos(twist);
    const sinT = Math.sin(twist);
    const fold = halfW * 0.28;

    const lx = -halfW * cosT;
    const lz = -halfW * sinT;
    const rx = halfW * cosT;
    const rz = halfW * sinT;

    positions.push(lx, y, zWave + lz - fold * cosT);
    positions.push(0, y, zWave + fold * cosT);
    positions.push(rx, y, zWave + rz - fold * cosT);

    if (i < segments) {
      const row = i * 3;
      const next = (i + 1) * 3;
      indices.push(row, next, row + 1);
      indices.push(row + 1, next, next + 1);
      indices.push(row + 1, next + 1, row + 2);
      indices.push(row + 2, next + 1, next + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Slender slightly curved fallen pine needle geometry for airborne forest debris */
function createPineNeedleGeometry(): THREE.BufferGeometry {
  const len = 0.095;
  const hw = 0.0045;
  const positions = new Float32Array([
    0, 0, -len * 0.5,
    -hw, 0.003, -len * 0.12,
    hw, 0.003, -len * 0.12,
    -hw * 0.85, 0.004, len * 0.22,
    hw * 0.85, 0.004, len * 0.22,
    0, -0.002, len * 0.5,
  ]);
  const indices = [
    0, 1, 2,
    1, 3, 2,
    2, 3, 4,
    3, 5, 4,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Tiny curled drifting forest leaf fleck geometry that glints in sunlight & flashlights */
function createAirborneLeafFleckGeometry(): THREE.BufferGeometry {
  const l = 0.056;
  const hw = 0.019;
  const positions = new Float32Array([
    0, 0.002, -l * 0.5,
    -hw, -0.004, -l * 0.06,
    0, 0.007, 0.0,
    hw, -0.004, -l * 0.06,
    0, -0.005, l * 0.5,
  ]);
  const indices = [
    0, 1, 2,
    0, 2, 3,
    1, 4, 2,
    2, 4, 3,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Moth wing geometry (origin at body hinge, extending along +X) */
function createMothWingGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    0, 0, 0.012,
    0.044, 0.006, 0.026,
    0.052, 0.002, -0.004,
    0.032, 0.0, -0.028,
    0, 0, -0.016,
  ]);
  const indices = [
    0, 1, 2,
    0, 2, 3,
    0, 3, 4,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Swept avian wing geometry (origin at shoulder hinge, extending along +X) */
function createBirdWingGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    // Shoulder root
    0.0, 0.0, 0.055,
    0.0, 0.0, -0.065,
    // Mid-wing camber
    0.16, 0.022, 0.045,
    0.16, 0.008, -0.085,
    // Outer primary tip (swept back)
    0.34, -0.005, -0.015,
    0.30, -0.01, -0.095,
  ]);
  const indices = [
    0, 2, 1,
    1, 2, 3,
    2, 4, 3,
    3, 4, 5,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface MistSpriteEntry {
  sprite: THREE.Sprite;
  cx: number;
  cy: number;
  cz: number;
  orbitR: number;
  speed: number;
  phase: number;
  baseScale: number;
  heightOffset: number;
}

interface MothEntry {
  root: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  cx: number;
  cy: number;
  cz: number;
  radius: number;
  freqA: number;
  freqB: number;
  freqY: number;
  phase: number;
  wingFreq: number;
  prevX: number;
  prevZ: number;
}

type BirdState = 'perched' | 'takeoff' | 'circling' | 'landing';

interface BirdEntry {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftWingPivot: THREE.Group;
  rightWingPivot: THREE.Group;
  legsGroup: THREE.Group;
  perchX: number;
  perchY: number;
  perchZ: number;
  roamRadius: number;
  circleHeight: number;
  state: BirdState;
  stateTimer: number;
  stateDuration: number;
  orbitAngle: number;
  orbitDir: number;
  orbitSpeed: number;
  flapPhase: number;
  peckPhase: number;
  startX: number;
  startY: number;
  startZ: number;
  curX: number;
  curY: number;
  curZ: number;
  yaw: number;
}

interface RatEntry {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  tailBase: THREE.Group;
  tailTip: THREE.Group;
  startX: number;
  startY: number;
  startZ: number;
  endX: number;
  endY: number;
  endZ: number;
  t: number; // 0..1 along path
  dir: number; // +1 toward end, -1 toward start
  state: 'pausing' | 'scurrying';
  pauseTimer: number;
  speed: number;
  boostTimer: number;
  phase: number;
  pathLen: number;
}

interface FoliageSwayEntry {
  node: THREE.Object3D;
  baseRotX: number;
  baseRotZ: number;
  worldX: number;
  worldZ: number;
  phase: number;
  ampX: number;
  ampZ: number;
  freq: number;
  gustWeight?: number;
}

export function createAtmosphericLife(config: AtmosphericLifeConfig): AtmosphericLifeSystem {
  const group = new THREE.Group();
  group.name = 'AtmosphericLife';

  const rng = makeRng(0x5a7f91c3);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];
  const instancedMeshes: THREE.InstancedMesh[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };
  const trackInstanced = (im: THREE.InstancedMesh): THREE.InstancedMesh => {
    instancedMeshes.push(im);
    return im;
  };

  const { bounds } = config;
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);

  const bokehTex = trackTex(createBokehTexture());
  const mistTex = trackTex(createMistTexture());

  // ==========================================================================
  // 1. Suspended Dust Motes (zero-allocation Float32Array update)
  // ==========================================================================
  const dustCount = Math.max(0, Math.floor(config.dustCount ?? 0));
  let dustPositions: Float32Array | null = null;
  let dustPosAttr: THREE.BufferAttribute | null = null;
  let dustPhase: Float32Array | null = null;
  let dustSpeed: Float32Array | null = null;
  let dustMat: THREE.PointsMaterial | null = null;

  if (dustCount > 0) {
    dustPositions = new Float32Array(dustCount * 3);
    const dustColors = new Float32Array(dustCount * 3);
    dustPhase = new Float32Array(dustCount);
    dustSpeed = new Float32Array(dustCount);

    for (let i = 0; i < dustCount; i++) {
      const i3 = i * 3;
      dustPositions[i3] = bounds.minX + rng() * spanX;
      dustPositions[i3 + 1] = bounds.minY + 0.35 + rng() * Math.max(0.5, spanY - 0.6);
      dustPositions[i3 + 2] = bounds.minZ + rng() * spanZ;

      dustPhase[i] = rng() * Math.PI * 2;
      dustSpeed[i] = 0.45 + rng() * 0.9;

      // Subtle warm cream / cool silver-dust variation
      const warm = rng();
      dustColors[i3] = 0.82 + warm * 0.16;
      dustColors[i3 + 1] = 0.80 + warm * 0.12;
      dustColors[i3 + 2] = 0.74 + (1 - warm) * 0.18;
    }

    const dustGeo = trackGeo(new THREE.BufferGeometry());
    dustPosAttr = new THREE.BufferAttribute(dustPositions, 3);
    dustGeo.setAttribute('position', dustPosAttr);
    dustGeo.setAttribute('color', new THREE.BufferAttribute(dustColors, 3));

    dustMat = trackMat(
      new THREE.PointsMaterial({
        size: 0.06,
        map: bokehTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      })
    );

    const dustPoints = new THREE.Points(dustGeo, dustMat);
    dustPoints.frustumCulled = false;
    group.add(dustPoints);
  }

  // ==========================================================================
  // 2. Outdoor Drifting Pollen / Floating Debris Wisps
  // ==========================================================================
  const pollenCount = Math.max(0, Math.floor(config.pollenCount ?? 0));
  let pollenPositions: Float32Array | null = null;
  let pollenPosAttr: THREE.BufferAttribute | null = null;
  let pollenPhase: Float32Array | null = null;
  let pollenDrift: Float32Array | null = null;
  let pollenMat: THREE.PointsMaterial | null = null;

  if (pollenCount > 0) {
    pollenPositions = new Float32Array(pollenCount * 3);
    const pollenColors = new Float32Array(pollenCount * 3);
    pollenPhase = new Float32Array(pollenCount);
    pollenDrift = new Float32Array(pollenCount);

    for (let i = 0; i < pollenCount; i++) {
      const i3 = i * 3;
      pollenPositions[i3] = bounds.minX + rng() * spanX;
      pollenPositions[i3 + 1] = bounds.minY + 0.8 + rng() * Math.max(1, spanY - 0.9);
      pollenPositions[i3 + 2] = bounds.minZ + rng() * spanZ;

      pollenPhase[i] = rng() * Math.PI * 2;
      pollenDrift[i] = 0.32 + rng() * 0.55;

      const tint = rng();
      pollenColors[i3] = 0.88 + tint * 0.1;
      pollenColors[i3 + 1] = 0.86 + tint * 0.08;
      pollenColors[i3 + 2] = 0.72 + (1 - tint) * 0.16;
    }

    const pollenGeo = trackGeo(new THREE.BufferGeometry());
    pollenPosAttr = new THREE.BufferAttribute(pollenPositions, 3);
    pollenGeo.setAttribute('position', pollenPosAttr);
    pollenGeo.setAttribute('color', new THREE.BufferAttribute(pollenColors, 3));

    pollenMat = trackMat(
      new THREE.PointsMaterial({
        size: 0.095,
        map: bokehTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.3,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      })
    );

    const pollenPoints = new THREE.Points(pollenGeo, pollenMat);
    pollenPoints.frustumCulled = false;
    group.add(pollenPoints);
  }

  // ==========================================================================
  // 2b. Slow-Tumbling Airborne Forest Debris / Fallen Pine Needles
  //     (lit InstancedMeshes catching sunlight & flashlight beams naturally)
  // ==========================================================================
  const hasForestFlora =
    (config.fireflyCount ?? 0) > 0 ||
    (config.foliage?.some(
      (f) =>
        f.kind === 'fern' ||
        f.kind === 'bramble' ||
        f.kind === 'tallgrass' ||
        f.kind === 'mushroom' ||
        f.kind === 'hanging_moss'
    ) ??
      false);

  const debrisTotal =
    pollenCount > 0 ? Math.min(84, Math.max(20, Math.floor(pollenCount * (hasForestFlora ? 0.34 : 0.16)))) : 0;
  const needleCount = hasForestFlora ? Math.floor(debrisTotal * 0.6) : Math.floor(debrisTotal * 0.25);
  const leafFleckCount = Math.max(0, debrisTotal - needleCount);

  let debrisX: Float32Array | null = null;
  let debrisY: Float32Array | null = null;
  let debrisZ: Float32Array | null = null;
  let debrisRotX: Float32Array | null = null;
  let debrisRotY: Float32Array | null = null;
  let debrisRotZ: Float32Array | null = null;
  let debrisSpinX: Float32Array | null = null;
  let debrisSpinY: Float32Array | null = null;
  let debrisSpinZ: Float32Array | null = null;
  let debrisFall: Float32Array | null = null;
  let debrisDrift: Float32Array | null = null;
  let debrisPhase: Float32Array | null = null;
  let debrisScale: Float32Array | null = null;
  let needleInstanced: THREE.InstancedMesh | null = null;
  let leafFleckInstanced: THREE.InstancedMesh | null = null;
  const debrisDummy = new THREE.Object3D();

  if (debrisTotal > 0) {
    debrisX = new Float32Array(debrisTotal);
    debrisY = new Float32Array(debrisTotal);
    debrisZ = new Float32Array(debrisTotal);
    debrisRotX = new Float32Array(debrisTotal);
    debrisRotY = new Float32Array(debrisTotal);
    debrisRotZ = new Float32Array(debrisTotal);
    debrisSpinX = new Float32Array(debrisTotal);
    debrisSpinY = new Float32Array(debrisTotal);
    debrisSpinZ = new Float32Array(debrisTotal);
    debrisFall = new Float32Array(debrisTotal);
    debrisDrift = new Float32Array(debrisTotal);
    debrisPhase = new Float32Array(debrisTotal);
    debrisScale = new Float32Array(debrisTotal);

    const debrisMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.54,
        metalness: 0.04,
        side: THREE.DoubleSide,
      })
    );

    const needlePalette = [0x4c582b, 0x6b5630, 0x5c4728, 0x3b4d27, 0x7a6035];
    const leafPalette = [0x6e4f28, 0x564d26, 0x7d4c24, 0x45562b, 0x8a6a36, 0x5e3b22];
    const tmpColor = new THREE.Color();

    for (let i = 0; i < debrisTotal; i++) {
      debrisX[i] = bounds.minX + rng() * spanX;
      debrisY[i] = bounds.minY + 0.6 + rng() * Math.max(1.2, spanY - 0.8);
      debrisZ[i] = bounds.minZ + rng() * spanZ;
      debrisRotX[i] = rng() * Math.PI * 2;
      debrisRotY[i] = rng() * Math.PI * 2;
      debrisRotZ[i] = rng() * Math.PI * 2;
      const isNeedle = i < needleCount;
      debrisSpinX[i] = (rng() - 0.5) * (isNeedle ? 1.8 : 1.35);
      debrisSpinY[i] = (rng() - 0.5) * (isNeedle ? 1.5 : 1.75);
      debrisSpinZ[i] = (rng() - 0.5) * (isNeedle ? 1.9 : 1.4);
      debrisFall[i] = (isNeedle ? 0.16 : 0.11) + rng() * 0.14;
      debrisDrift[i] = 0.26 + rng() * 0.45;
      debrisPhase[i] = rng() * Math.PI * 2;
      debrisScale[i] = 0.78 + rng() * 0.62;
    }

    if (needleCount > 0) {
      const needleGeo = trackGeo(createPineNeedleGeometry());
      needleInstanced = trackInstanced(new THREE.InstancedMesh(needleGeo, debrisMat, needleCount));
      needleInstanced.frustumCulled = false;
      for (let i = 0; i < needleCount; i++) {
        debrisDummy.position.set(debrisX[i], debrisY[i], debrisZ[i]);
        debrisDummy.rotation.set(debrisRotX[i], debrisRotY[i], debrisRotZ[i]);
        debrisDummy.scale.setScalar(debrisScale[i]);
        debrisDummy.updateMatrix();
        needleInstanced.setMatrixAt(i, debrisDummy.matrix);
        tmpColor.setHex(needlePalette[Math.floor(rng() * needlePalette.length)]);
        needleInstanced.setColorAt(i, tmpColor);
      }
      needleInstanced.instanceMatrix.needsUpdate = true;
      if (needleInstanced.instanceColor) needleInstanced.instanceColor.needsUpdate = true;
      group.add(needleInstanced);
    }

    if (leafFleckCount > 0) {
      const leafFleckGeo = trackGeo(createAirborneLeafFleckGeometry());
      leafFleckInstanced = trackInstanced(
        new THREE.InstancedMesh(leafFleckGeo, debrisMat, leafFleckCount)
      );
      leafFleckInstanced.frustumCulled = false;
      for (let j = 0; j < leafFleckCount; j++) {
        const i = needleCount + j;
        debrisDummy.position.set(debrisX[i], debrisY[i], debrisZ[i]);
        debrisDummy.rotation.set(debrisRotX[i], debrisRotY[i], debrisRotZ[i]);
        debrisDummy.scale.setScalar(debrisScale[i]);
        debrisDummy.updateMatrix();
        leafFleckInstanced.setMatrixAt(j, debrisDummy.matrix);
        tmpColor.setHex(leafPalette[Math.floor(rng() * leafPalette.length)]);
        leafFleckInstanced.setColorAt(j, tmpColor);
      }
      leafFleckInstanced.instanceMatrix.needsUpdate = true;
      if (leafFleckInstanced.instanceColor) leafFleckInstanced.instanceColor.needsUpdate = true;
      group.add(leafFleckInstanced);
    }
  }

  // ==========================================================================
  // 3. Low-Lying Translucent Mist / Humidity Wisps
  // ==========================================================================
  const mistEntries: MistSpriteEntry[] = [];
  const mistMaterials: THREE.SpriteMaterial[] = [];

  if (config.mistZones && config.mistZones.length > 0) {
    for (const zone of config.mistZones) {
      const count = Math.max(1, Math.floor(zone.count ?? 12));
      const zoneMat = trackMat(
        new THREE.SpriteMaterial({
          map: mistTex,
          color: zone.color ?? 0xd8e4ee,
          transparent: true,
          opacity: 0.13,
          depthWrite: false,
        })
      );
      mistMaterials.push(zoneMat);

      for (let i = 0; i < count; i++) {
        const sprite = new THREE.Sprite(zoneMat);
        const orbitR = (0.2 + rng() * 0.85) * zone.radius;
        const phase = rng() * Math.PI * 2;
        const baseScale = 1.6 + rng() * 2.1;
        const heightOffset = 0.28 + rng() * 0.75;

        sprite.position.set(
          zone.position[0] + Math.cos(phase) * orbitR,
          zone.position[1] + heightOffset,
          zone.position[2] + Math.sin(phase) * orbitR
        );
        sprite.scale.set(baseScale * 1.45, baseScale * 0.72, 1);
        group.add(sprite);

        mistEntries.push({
          sprite,
          cx: zone.position[0],
          cy: zone.position[1],
          cz: zone.position[2],
          orbitR,
          speed: (0.08 + rng() * 0.14) * (rng() < 0.5 ? 1 : -1),
          phase,
          baseScale,
          heightOffset,
        });
      }
    }
  }

  // ==========================================================================
  // 4. Moths & Nocturnal Insects around Lamp Anchors
  // ==========================================================================
  const mothEntries: MothEntry[] = [];
  const mothMaterials: THREE.MeshStandardMaterial[] = [];

  if (config.lampSwarms && config.lampSwarms.length > 0) {
    const mothBodyGeo = trackGeo(new THREE.CapsuleGeometry(0.008, 0.022, 3, 5));
    mothBodyGeo.rotateX(Math.PI * 0.5);
    const mothWingGeo = trackGeo(createMothWingGeometry());
    const mothBodyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b352c,
        roughness: 0.85,
      })
    );

    for (const anchor of config.lampSwarms) {
      const count = Math.max(1, Math.floor(anchor.count ?? 8));
      const radius = anchor.radius ?? 0.9;
      const wingTint = anchor.color ?? 0xe8dcc4;

      const wingMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: wingTint,
          emissive: wingTint,
          emissiveIntensity: 0.25,
          roughness: 0.75,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.85,
        })
      );
      mothMaterials.push(wingMat);

      for (let i = 0; i < count; i++) {
        const root = new THREE.Group();
        const body = new THREE.Mesh(mothBodyGeo, mothBodyMat);
        root.add(body);

        const leftWing = new THREE.Mesh(mothWingGeo, wingMat);
        leftWing.scale.x = -1;
        root.add(leftWing);

        const rightWing = new THREE.Mesh(mothWingGeo, wingMat);
        root.add(rightWing);

        const s = 0.75 + rng() * 0.55;
        root.scale.setScalar(s);

        const phase = rng() * Math.PI * 2;
        const r = radius * (0.28 + rng() * 0.72);
        const x0 = anchor.position[0] + Math.cos(phase) * r;
        const y0 = anchor.position[1] + (rng() - 0.5) * radius * 0.5;
        const z0 = anchor.position[2] + Math.sin(phase) * r;
        root.position.set(x0, y0, z0);
        group.add(root);

        mothEntries.push({
          root,
          leftWing,
          rightWing,
          cx: anchor.position[0],
          cy: anchor.position[1],
          cz: anchor.position[2],
          radius: r,
          freqA: 1.4 + rng() * 1.9,
          freqB: 2.1 + rng() * 2.4,
          freqY: 1.8 + rng() * 2.2,
          phase,
          wingFreq: 26 + rng() * 14,
          prevX: x0,
          prevZ: z0,
        });
      }
    }
  }

  // ==========================================================================
  // 5. Urban Birds (Pigeons / Crows) with Startle-to-Flight AI
  // ==========================================================================
  const birdEntries: BirdEntry[] = [];

  if (config.birdPerches && config.birdPerches.length > 0) {
    const torsoGeo = trackGeo(new THREE.SphereGeometry(0.11, 8, 7));
    torsoGeo.scale(0.85, 0.78, 1.48);

    const headGeo = trackGeo(new THREE.SphereGeometry(0.056, 7, 6));
    const beakGeo = trackGeo(new THREE.ConeGeometry(0.017, 0.055, 5));
    beakGeo.rotateX(Math.PI * 0.5);

    const tailGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.014, 0.16));
    const wingGeo = trackGeo(createBirdWingGeometry());
    const legGeo = trackGeo(new THREE.CylinderGeometry(0.008, 0.007, 0.1, 4));

    const pigeonBodyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c646d, roughness: 0.78 })
    );
    const pigeonWingMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b424a,
        roughness: 0.8,
        side: THREE.DoubleSide,
      })
    );
    const pigeonNeckMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x3c524b, roughness: 0.55, metalness: 0.15 })
    );
    const crowBodyMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.68, metalness: 0.1 })
    );
    const crowWingMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x15171b,
        roughness: 0.72,
        side: THREE.DoubleSide,
      })
    );
    const beakMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2a2722, roughness: 0.55 })
    );
    const legMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x6b4b43, roughness: 0.8 })
    );

    for (let i = 0; i < config.birdPerches.length; i++) {
      const anchor = config.birdPerches[i];
      const isCrow = i % 3 === 1;
      const bodyMat = isCrow ? crowBodyMat : pigeonBodyMat;
      const wingMat = isCrow ? crowWingMat : pigeonWingMat;
      const headMat = isCrow ? crowBodyMat : pigeonNeckMat;

      const root = new THREE.Group();
      const bodyGroup = new THREE.Group();
      bodyGroup.position.y = 0.13;
      root.add(bodyGroup);

      const torso = new THREE.Mesh(torsoGeo, bodyMat);
      bodyGroup.add(torso);

      const headGroup = new THREE.Group();
      headGroup.position.set(0, 0.075, 0.145);
      const head = new THREE.Mesh(headGeo, headMat);
      headGroup.add(head);
      const beak = new THREE.Mesh(beakGeo, beakMat);
      beak.position.set(0, -0.008, 0.068);
      headGroup.add(beak);
      bodyGroup.add(headGroup);

      const tail = new THREE.Mesh(tailGeo, wingMat);
      tail.position.set(0, -0.015, -0.19);
      tail.rotation.x = -0.14;
      bodyGroup.add(tail);

      const leftWingPivot = new THREE.Group();
      leftWingPivot.position.set(-0.075, 0.03, 0.02);
      const leftWing = new THREE.Mesh(wingGeo, wingMat);
      leftWing.scale.x = -1;
      leftWingPivot.add(leftWing);
      // Folded resting wing pose
      leftWingPivot.rotation.set(0.15, 0.35, -1.15);
      bodyGroup.add(leftWingPivot);

      const rightWingPivot = new THREE.Group();
      rightWingPivot.position.set(0.075, 0.03, 0.02);
      const rightWing = new THREE.Mesh(wingGeo, wingMat);
      rightWingPivot.add(rightWing);
      rightWingPivot.rotation.set(0.15, -0.35, 1.15);
      bodyGroup.add(rightWingPivot);

      const legsGroup = new THREE.Group();
      const legL = new THREE.Mesh(legGeo, legMat);
      legL.position.set(-0.032, 0.05, 0);
      const legR = new THREE.Mesh(legGeo, legMat);
      legR.position.set(0.032, 0.05, 0);
      legsGroup.add(legL, legR);
      root.add(legsGroup);

      const birdScale = isCrow ? 1.18 : 0.92 + rng() * 0.18;
      root.scale.setScalar(birdScale);

      const [px, py, pz] = anchor.position;
      const initialYaw = rng() * Math.PI * 2;
      root.position.set(px, py, pz);
      root.rotation.y = initialYaw;
      group.add(root);

      birdEntries.push({
        root,
        bodyGroup,
        headGroup,
        leftWingPivot,
        rightWingPivot,
        legsGroup,
        perchX: px,
        perchY: py,
        perchZ: pz,
        roamRadius: anchor.roamRadius ?? 10,
        circleHeight: anchor.circleHeight ?? 7.5,
        state: 'perched',
        stateTimer: 0,
        stateDuration: 14 + rng() * 24,
        orbitAngle: rng() * Math.PI * 2,
        orbitDir: rng() < 0.5 ? 1 : -1,
        orbitSpeed: 0.48 + rng() * 0.24,
        flapPhase: rng() * Math.PI * 2,
        peckPhase: rng() * Math.PI * 2,
        startX: px,
        startY: py,
        startZ: pz,
        curX: px,
        curY: py,
        curZ: pz,
        yaw: initialYaw,
      });
    }
  }

  // ==========================================================================
  // 6. Scurrying Ground Rats along Baseboard / Alley Runs
  // ==========================================================================
  const ratEntries: RatEntry[] = [];

  if (config.critterRuns && config.critterRuns.length > 0) {
    const ratBodyGeo = trackGeo(new THREE.SphereGeometry(0.068, 7, 6));
    ratBodyGeo.scale(0.72, 0.64, 1.85);
    const ratSnoutGeo = trackGeo(new THREE.ConeGeometry(0.036, 0.09, 6));
    ratSnoutGeo.rotateX(Math.PI * 0.5);
    const ratEarGeo = trackGeo(new THREE.SphereGeometry(0.018, 5, 4));
    const ratTailGeo1 = trackGeo(new THREE.CylinderGeometry(0.011, 0.007, 0.14, 5));
    ratTailGeo1.rotateX(Math.PI * 0.5);
    ratTailGeo1.translate(0, 0, -0.07);
    const ratTailGeo2 = trackGeo(new THREE.CylinderGeometry(0.007, 0.003, 0.12, 4));
    ratTailGeo2.rotateX(Math.PI * 0.5);
    ratTailGeo2.translate(0, 0, -0.06);

    const ratFurMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x2b2724, roughness: 0.92 })
    );
    const ratTailMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c4a46, roughness: 0.85 })
    );

    for (const run of config.critterRuns) {
      const root = new THREE.Group();
      const bodyGroup = new THREE.Group();
      bodyGroup.position.y = 0.045;
      root.add(bodyGroup);

      const torso = new THREE.Mesh(ratBodyGeo, ratFurMat);
      bodyGroup.add(torso);

      const snout = new THREE.Mesh(ratSnoutGeo, ratFurMat);
      snout.position.set(0, -0.006, 0.145);
      bodyGroup.add(snout);

      const earL = new THREE.Mesh(ratEarGeo, ratTailMat);
      earL.position.set(-0.028, 0.036, 0.088);
      const earR = new THREE.Mesh(ratEarGeo, ratTailMat);
      earR.position.set(0.028, 0.036, 0.088);
      bodyGroup.add(earL, earR);

      const tailBase = new THREE.Group();
      tailBase.position.set(0, -0.008, -0.115);
      const tailMesh1 = new THREE.Mesh(ratTailGeo1, ratTailMat);
      tailBase.add(tailMesh1);

      const tailTip = new THREE.Group();
      tailTip.position.set(0, 0, -0.135);
      const tailMesh2 = new THREE.Mesh(ratTailGeo2, ratTailMat);
      tailTip.add(tailMesh2);
      tailBase.add(tailTip);
      bodyGroup.add(tailBase);

      const s = 0.85 + rng() * 0.3;
      root.scale.setScalar(s);

      const [sx, sy, sz] = run.start;
      const [ex, ey, ez] = run.end;
      const dx = ex - sx;
      const dy = ey - sy;
      const dz = ez - sz;
      const pathLen = Math.max(0.5, Math.sqrt(dx * dx + dy * dy + dz * dz));

      const t0 = rng() < 0.5 ? 0 : 1;
      const rx = sx + dx * t0;
      const ry = sy + dy * t0;
      const rz = sz + dz * t0;
      root.position.set(rx, ry, rz);
      root.rotation.y = Math.atan2(t0 === 0 ? dx : -dx, t0 === 0 ? dz : -dz);
      group.add(root);

      ratEntries.push({
        root,
        bodyGroup,
        tailBase,
        tailTip,
        startX: sx,
        startY: sy,
        startZ: sz,
        endX: ex,
        endY: ey,
        endZ: ez,
        t: t0,
        dir: t0 === 0 ? 1 : -1,
        state: 'pausing',
        pauseTimer: 0.8 + rng() * 3.5,
        speed: 2.3 + rng() * 1.4,
        boostTimer: 0,
        phase: rng() * Math.PI * 2,
        pathLen,
      });
    }
  }

  // ==========================================================================
  // 7. Living Wind-Swaying Foliage (palm, shrub, fern, weed, ivy)
  // ==========================================================================
  const swayEntries: FoliageSwayEntry[] = [];

  if (config.foliage && config.foliage.length > 0) {
    // Shared botanical geometries
    const palmFrondGeo = trackGeo(createArchedFrondGeometry(2.35, 0.72, 0.68, 0.72, 8, 0, 0.06));
    const fernFrondGeo = trackGeo(createArchedFrondGeometry(0.76, 0.26, 0.3, 0.25, 8, 0.18, 0.08));
    const fernInnerFrondGeo = trackGeo(createArchedFrondGeometry(0.58, 0.21, 0.34, 0.16, 7, 0.16, 0.05));
    const shrubLeafGeo = trackGeo(createLeafCardGeometry(0.46, 0.28));
    const ivyLeafGeo = trackGeo(createLeafCardGeometry(0.24, 0.19));
    const weedBladeGeo = trackGeo(createWeedBladeGeometry(0.38, 0.045, 0.14));
    const trunkSegGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.2, 0.78, 7));
    const stemGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.028, 0.34, 5));
    const vineStemGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.01, 1.15, 4));
    const brambleCaneGeo = trackGeo(createBrambleCaneGeometry(1.18, 0.56));
    const brambleLeafGeo = trackGeo(createLeafCardGeometry(0.28, 0.17));
    const tallgrassTuftGeo = trackGeo(createTallGrassTuftGeometry());
    const mushroomCapGeo = trackGeo(createMushroomCapGeometry(0.095, 0.068));
    const mushroomStemGeo = trackGeo(new THREE.CylinderGeometry(0.016, 0.026, 0.13, 6));
    const hangingMossGeo = trackGeo(createHangingMossGeometry(1.18, 0.28));

    // Helper to build tracked double-sided botanical material palettes with per-variant
    // hue tinting and subtle wet-leaf specular sheen (roughness / metalness variation)
    const makeFoliagePalette = (
      specs: ReadonlyArray<{ color: number; roughness: number; metalness?: number }>
    ): THREE.MeshStandardMaterial[] =>
      specs.map((s) =>
        trackMat(
          new THREE.MeshStandardMaterial({
            color: s.color,
            roughness: s.roughness,
            metalness: s.metalness ?? 0.0,
            side: THREE.DoubleSide,
          })
        )
      );

    // Shared organic foliage materials
    const palmBarkMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c4b3b, roughness: 0.94 })
    );
    const palmFrondMatA = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2d4a26,
        roughness: 0.72,
        metalness: 0.02,
        side: THREE.DoubleSide,
      })
    );
    const palmFrondMatB = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b5c2f,
        roughness: 0.66,
        metalness: 0.03,
        side: THREE.DoubleSide,
      })
    );

    // Per-cluster botanical palettes: deep emerald, olive, damp brown-green, autumn-tipped
    const shrubPalette = makeFoliagePalette([
      { color: 0x223b1e, roughness: 0.58, metalness: 0.04 }, // wet deep emerald
      { color: 0x2e4a25, roughness: 0.64, metalness: 0.03 }, // damp forest laurel
      { color: 0x3e562b, roughness: 0.74, metalness: 0.01 }, // woodland olive
      { color: 0x384424, roughness: 0.68, metalness: 0.02 }, // damp brown-green
      { color: 0x486131, roughness: 0.7, metalness: 0.02 }, // sunlit mossy green
      { color: 0x564c29, roughness: 0.78 }, // autumn-tipped russet-olive
    ]);
    const fernPalette = makeFoliagePalette([
      { color: 0x254b21, roughness: 0.52, metalness: 0.05 }, // dewy deep emerald
      { color: 0x335c29, roughness: 0.6, metalness: 0.03 }, // lush woodland green
      { color: 0x445e2b, roughness: 0.68, metalness: 0.02 }, // subtle olive-moss
      { color: 0x3b4c25, roughness: 0.58, metalness: 0.03 }, // damp shade brown-green
      { color: 0x4e6c2e, roughness: 0.64, metalness: 0.02 }, // bright young frond
      { color: 0x5d5629, roughness: 0.74 }, // autumn-tipped bracken
    ]);
    const weedMatA = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b562d,
        roughness: 0.84,
        side: THREE.DoubleSide,
      })
    );
    const weedMatB = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x676938,
        roughness: 0.88,
        side: THREE.DoubleSide,
      })
    );
    const ivyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x243e21,
        roughness: 0.62,
        metalness: 0.03,
        side: THREE.DoubleSide,
      })
    );
    const woodyStemMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x443629, roughness: 0.9 })
    );
    const brambleStemPalette = makeFoliagePalette([
      { color: 0x34241d, roughness: 0.8, metalness: 0.02 }, // wet dark thornwood
      { color: 0x453227, roughness: 0.88 }, // weathered brown cane
      { color: 0x3c2b24, roughness: 0.76, metalness: 0.03 }, // damp reddish-bark cane
    ]);
    const brambleLeafPalette = makeFoliagePalette([
      { color: 0x1e331a, roughness: 0.58, metalness: 0.04 }, // wet dark emerald
      { color: 0x2d4121, roughness: 0.68, metalness: 0.02 }, // deep olive bramble
      { color: 0x393e22, roughness: 0.74, metalness: 0.01 }, // damp brown-green
      { color: 0x4e4022, roughness: 0.76 }, // autumn-tipped bronze-green
      { color: 0x472d23, roughness: 0.66, metalness: 0.02 }, // russet-plum thorn leaf
    ]);
    const tallgrassPalette = makeFoliagePalette([
      { color: 0x2d4a22, roughness: 0.64, metalness: 0.03 }, // wet sedge emerald
      { color: 0x415827, roughness: 0.72, metalness: 0.02 }, // woodland olive
      { color: 0x4b5126, roughness: 0.76, metalness: 0.01 }, // damp marsh brown-green
      { color: 0x62632f, roughness: 0.82 }, // golden-olive dry-tipped
      { color: 0x736535, roughness: 0.86 }, // autumn-straw reed
    ]);
    const mushroomCapPalette = [
      trackMat(new THREE.MeshStandardMaterial({ color: 0x6a3e24, roughness: 0.4, metalness: 0.05 })), // wet chestnut porcini
      trackMat(new THREE.MeshStandardMaterial({ color: 0xb8a37e, roughness: 0.62, metalness: 0.02 })), // pale woodland cream
      trackMat(new THREE.MeshStandardMaterial({ color: 0x7d3622, roughness: 0.46, metalness: 0.04 })), // damp russet-ochre
      trackMat(new THREE.MeshStandardMaterial({ color: 0x544c33, roughness: 0.5, metalness: 0.03 })), // olive-umber cap
      trackMat(new THREE.MeshStandardMaterial({ color: 0x9b6d2d, roughness: 0.54, metalness: 0.03 })), // honey-amber chanterelle
      trackMat(new THREE.MeshStandardMaterial({ color: 0x4b2c1e, roughness: 0.42, metalness: 0.05 })), // dark damp mahogany
    ];
    const mushroomStemPalette = [
      trackMat(new THREE.MeshStandardMaterial({ color: 0xcbc0a8, roughness: 0.82 })),
      trackMat(new THREE.MeshStandardMaterial({ color: 0xb5a489, roughness: 0.86 })),
      trackMat(new THREE.MeshStandardMaterial({ color: 0x9d9680, roughness: 0.84 })),
    ];
    const hangingMossPalette = makeFoliagePalette([
      { color: 0x667452, roughness: 0.88 }, // pale sage-grey lichen
      { color: 0x3e5232, roughness: 0.82, metalness: 0.02 }, // deep damp moss green
      { color: 0x5b633d, roughness: 0.9 }, // olive-ochre old-man's-beard
      { color: 0x33442a, roughness: 0.76, metalness: 0.03 }, // wet shadowed forest moss
      { color: 0x747b5c, roughness: 0.94 }, // dry sunlit lichen tip
    ]);

    for (const item of config.foliage) {
      const [fx, fy, fz] = item.position;
      const scale = item.scale ?? 1.0;
      const root = new THREE.Group();
      root.position.set(fx, fy, fz);
      root.scale.setScalar(scale);
      group.add(root);

      if (item.kind === 'palm') {
        const segCount = 6;
        let curY = 0;
        let curX = 0;
        let curZ = 0;
        const leanAngle = rng() * Math.PI * 2;
        const leanStep = 0.06 + rng() * 0.06;

        for (let s = 0; s < segCount; s++) {
          const t = s / segCount;
          const seg = new THREE.Mesh(trunkSegGeo, palmBarkMat);
          const taper = 1.0 - t * 0.28;
          seg.scale.set(taper, 1.0, taper);
          seg.position.set(curX, curY + 0.37, curZ);
          seg.rotation.z = -Math.cos(leanAngle) * (0.04 + t * 0.08);
          seg.rotation.x = Math.sin(leanAngle) * (0.04 + t * 0.08);
          seg.castShadow = true;
          seg.receiveShadow = true;
          root.add(seg);

          curY += 0.72;
          curX += Math.cos(leanAngle) * leanStep * (0.6 + t);
          curZ += Math.sin(leanAngle) * leanStep * (0.6 + t);
        }

        const crown = new THREE.Group();
        crown.position.set(curX, curY, curZ);
        root.add(crown);

        swayEntries.push({
          node: crown,
          baseRotX: 0,
          baseRotZ: 0,
          worldX: fx,
          worldZ: fz,
          phase: rng() * Math.PI * 2,
          ampX: 0.045,
          ampZ: 0.055,
          freq: 1.05,
          gustWeight: 0.75,
        });

        const frondCount = 11;
        for (let f = 0; f < frondCount; f++) {
          const isUpper = f >= 7;
          const yaw = (f / (isUpper ? 4 : 7)) * Math.PI * 2 + (rng() - 0.5) * 0.35;
          const pitch = isUpper ? -0.45 - rng() * 0.22 : -0.05 + rng() * 0.24;

          const frondPivot = new THREE.Group();
          frondPivot.rotation.order = 'YXZ';
          frondPivot.rotation.y = yaw;
          frondPivot.rotation.x = pitch;

          const frondMesh = new THREE.Mesh(
            palmFrondGeo,
            f % 2 === 0 ? palmFrondMatA : palmFrondMatB
          );
          const fScale = isUpper ? 0.76 + rng() * 0.14 : 0.92 + rng() * 0.2;
          frondMesh.scale.setScalar(fScale);
          frondMesh.castShadow = true;
          frondPivot.add(frondMesh);
          crown.add(frondPivot);

          swayEntries.push({
            node: frondPivot,
            baseRotX: pitch,
            baseRotZ: 0,
            worldX: fx,
            worldZ: fz,
            phase: rng() * Math.PI * 2,
            ampX: 0.065,
            ampZ: 0.04,
            freq: 1.55 + rng() * 0.45,
            gustWeight: 0.8,
          });
        }
      } else if (item.kind === 'shrub') {
        const canopy = new THREE.Group();
        root.add(canopy);

        // Coherent per-cluster hue tinting (primary + complementary accent from palette)
        const primaryIdx = Math.floor(rng() * shrubPalette.length);
        const accentIdx = (primaryIdx + 1 + Math.floor(rng() * 2)) % shrubPalette.length;
        const primaryShrubMat = shrubPalette[primaryIdx];
        const accentShrubMat = shrubPalette[accentIdx];

        // Woody interior stems
        for (let s = 0; s < 4; s++) {
          const stem = new THREE.Mesh(stemGeo, woodyStemMat);
          const a = (s / 4) * Math.PI * 2 + rng() * 0.5;
          stem.position.set(Math.cos(a) * 0.08, 0.14, Math.sin(a) * 0.08);
          stem.rotation.z = Math.cos(a) * 0.32;
          stem.rotation.x = Math.sin(a) * 0.32;
          canopy.add(stem);
        }

        // Layered radiating botanical leaf sprays
        const leafCount = 16;
        for (let l = 0; l < leafCount; l++) {
          const tier = l < 7 ? 0 : l < 13 ? 1 : 2;
          const a = (l / (tier === 0 ? 7 : tier === 1 ? 6 : 3)) * Math.PI * 2 + rng() * 0.4;
          const leafMat = tier === 2 || l % 3 === 0 ? accentShrubMat : primaryShrubMat;
          const leaf = new THREE.Mesh(shrubLeafGeo, leafMat);
          leaf.position.set(
            Math.cos(a) * (0.06 + tier * 0.03),
            0.16 + tier * 0.16 + rng() * 0.06,
            Math.sin(a) * (0.06 + tier * 0.03)
          );
          leaf.rotation.order = 'YXZ';
          leaf.rotation.y = a;
          leaf.rotation.x =
            tier === 0 ? 0.18 + rng() * 0.2 : tier === 1 ? -0.22 + rng() * 0.25 : -0.65 + rng() * 0.2;
          leaf.rotation.z = (rng() - 0.5) * 0.35;
          const ls = (tier === 2 ? 0.72 : 0.92) + rng() * 0.35;
          leaf.scale.setScalar(ls);
          leaf.castShadow = true;
          leaf.receiveShadow = true;
          canopy.add(leaf);
        }

        swayEntries.push({
          node: canopy,
          baseRotX: 0,
          baseRotZ: 0,
          worldX: fx,
          worldZ: fz,
          phase: rng() * Math.PI * 2,
          ampX: 0.055,
          ampZ: 0.068,
          freq: 1.45 + rng() * 0.35,
          gustWeight: 0.85,
        });
      } else if (item.kind === 'fern') {
        const rosette = new THREE.Group();
        root.add(rosette);

        // Per-cluster fern hue pairing: outer mature fronds + slightly fresher inner crown
        const outerIdx = Math.floor(rng() * fernPalette.length);
        const innerIdx = (outerIdx + (rng() < 0.5 ? 1 : 4)) % fernPalette.length;
        const outerFernMat = fernPalette[outerIdx];
        const innerFernMat = fernPalette[innerIdx];

        const frondCount = 14;
        for (let f = 0; f < frondCount; f++) {
          const inner = f >= 9;
          const a = (f / (inner ? 5 : 9)) * Math.PI * 2 + (rng() - 0.5) * 0.3;
          const frond = new THREE.Mesh(
            inner ? fernInnerFrondGeo : fernFrondGeo,
            inner || f % 4 === 0 ? innerFernMat : outerFernMat
          );
          frond.rotation.order = 'YXZ';
          frond.rotation.y = a;
          frond.rotation.x = inner ? -0.62 - rng() * 0.2 : -0.14 + rng() * 0.24;
          frond.rotation.z = (rng() - 0.5) * 0.14;
          const fs = inner ? 0.74 + rng() * 0.18 : 0.86 + rng() * 0.28;
          frond.scale.set(fs * (0.9 + rng() * 0.2), fs, fs * (0.92 + rng() * 0.18));
          frond.castShadow = true;
          frond.receiveShadow = true;
          rosette.add(frond);
        }

        swayEntries.push({
          node: rosette,
          baseRotX: 0,
          baseRotZ: 0,
          worldX: fx,
          worldZ: fz,
          phase: rng() * Math.PI * 2,
          ampX: 0.062,
          ampZ: 0.07,
          freq: 1.65 + rng() * 0.4,
          gustWeight: 1.0,
        });
      } else if (item.kind === 'weed') {
        const tuft = new THREE.Group();
        root.add(tuft);

        const bladeCount = 11;
        for (let b = 0; b < bladeCount; b++) {
          const blade = new THREE.Mesh(weedBladeGeo, b % 3 === 0 ? weedMatB : weedMatA);
          const a = (b / bladeCount) * Math.PI * 2 + (rng() - 0.5) * 0.45;
          blade.position.set(Math.cos(a) * rng() * 0.09, 0, Math.sin(a) * rng() * 0.09);
          blade.rotation.y = a;
          blade.rotation.x = 0.05 + rng() * 0.26;
          blade.scale.set(0.8 + rng() * 0.45, 0.68 + rng() * 0.65, 0.8 + rng() * 0.5);
          tuft.add(blade);
        }

        swayEntries.push({
          node: tuft,
          baseRotX: 0,
          baseRotZ: 0,
          worldX: fx,
          worldZ: fz,
          phase: rng() * Math.PI * 2,
          ampX: 0.09,
          ampZ: 0.11,
          freq: 2.0 + rng() * 0.55,
          gustWeight: 0.95,
        });
      } else if (item.kind === 'ivy') {
        const vineCluster = new THREE.Group();
        root.add(vineCluster);

        const strandCount = 3;
        for (let st = 0; st < strandCount; st++) {
          const strand = new THREE.Group();
          strand.position.set((st - 1) * 0.28 + (rng() - 0.5) * 0.08, 0, (rng() - 0.5) * 0.08);
          const stem = new THREE.Mesh(vineStemGeo, woodyStemMat);
          stem.position.y = -0.55;
          strand.add(stem);

          const leavesPerStrand = 7;
          for (let lv = 0; lv < leavesPerStrand; lv++) {
            const leaf = new THREE.Mesh(ivyLeafGeo, ivyMat);
            const side = lv % 2 === 0 ? 1 : -1;
            leaf.position.set(side * 0.04, -0.12 - lv * 0.145, 0.02);
            leaf.rotation.order = 'YXZ';
            leaf.rotation.y = side * (0.45 + rng() * 0.45);
            leaf.rotation.x = 0.35 + rng() * 0.3;
            leaf.scale.setScalar(0.8 + rng() * 0.35);
            strand.add(leaf);
          }

          vineCluster.add(strand);
          swayEntries.push({
            node: strand,
            baseRotX: 0,
            baseRotZ: 0,
            worldX: fx,
            worldZ: fz,
            phase: rng() * Math.PI * 2,
            ampX: 0.06,
            ampZ: 0.085,
            freq: 1.7 + rng() * 0.4,
            gustWeight: 0.9,
          });
        }
      } else if (item.kind === 'bramble') {
        const thicket = new THREE.Group();
        root.add(thicket);

        // Per-cluster thorny cane & bramble leaf variation
        const stemMat = brambleStemPalette[Math.floor(rng() * brambleStemPalette.length)];
        const primaryLeafIdx = Math.floor(rng() * brambleLeafPalette.length);
        const accentLeafIdx = (primaryLeafIdx + 1 + Math.floor(rng() * 2)) % brambleLeafPalette.length;
        const primaryLeafMat = brambleLeafPalette[primaryLeafIdx];
        const accentLeafMat = brambleLeafPalette[accentLeafIdx];

        // Tangled arching thorny canes crossing in guerrilla undergrowth
        const caneCount = 6;
        for (let c = 0; c < caneCount; c++) {
          const cane = new THREE.Mesh(brambleCaneGeo, stemMat);
          const a = (c / caneCount) * Math.PI * 2 + (rng() - 0.5) * 0.55;
          cane.position.set(Math.cos(a) * rng() * 0.14, 0, Math.sin(a) * rng() * 0.14);
          cane.rotation.order = 'YXZ';
          cane.rotation.y = a;
          cane.rotation.x = -0.1 + rng() * 0.25;
          cane.rotation.z = (rng() - 0.5) * 0.35;
          const cs = 0.78 + rng() * 0.44;
          cane.scale.set(cs, 0.75 + rng() * 0.5, cs);
          cane.castShadow = true;
          cane.receiveShadow = true;
          thicket.add(cane);
        }

        // Dark forest undergrowth leaves tucked into the thorny canes
        const leafCount = 10;
        for (let l = 0; l < leafCount; l++) {
          const a = (l / leafCount) * Math.PI * 2 + rng() * 0.5;
          const r = 0.12 + rng() * 0.44;
          const leaf = new THREE.Mesh(brambleLeafGeo, l % 3 === 0 ? accentLeafMat : primaryLeafMat);
          leaf.position.set(Math.cos(a) * r, 0.15 + rng() * 0.36, Math.sin(a) * r);
          leaf.rotation.order = 'YXZ';
          leaf.rotation.y = a + (rng() - 0.5) * 0.8;
          leaf.rotation.x = -0.2 + rng() * 0.55;
          leaf.rotation.z = (rng() - 0.5) * 0.4;
          leaf.scale.setScalar(0.75 + rng() * 0.45);
          leaf.receiveShadow = true;
          thicket.add(leaf);
        }

        swayEntries.push({
          node: thicket,
          baseRotX: 0,
          baseRotZ: 0,
          worldX: fx,
          worldZ: fz,
          phase: rng() * Math.PI * 2,
          ampX: 0.042,
          ampZ: 0.05,
          freq: 1.2 + rng() * 0.32,
          gustWeight: 0.9,
        });
      } else if (item.kind === 'tallgrass') {
        const clump = new THREE.Group();
        root.add(clump);

        // Per-cluster sedge/reed tint pairing (lush green, olive, marsh brown-green, autumn-straw)
        const primaryIdx = Math.floor(rng() * tallgrassPalette.length);
        const accentIdx = (primaryIdx + 1) % tallgrassPalette.length;
        const primaryGrassMat = tallgrassPalette[primaryIdx];
        const accentGrassMat = tallgrassPalette[accentIdx];

        // 3 overlapping compound 7-blade tufts = 21 wild sedge blades in just 3 meshes
        const tuftCount = 3;
        for (let t = 0; t < tuftCount; t++) {
          const tuft = new THREE.Mesh(
            tallgrassTuftGeo,
            t === 1 ? accentGrassMat : primaryGrassMat
          );
          const a = (t / tuftCount) * Math.PI * 2 + (rng() - 0.5) * 0.5;
          const r = t === 0 ? 0.0 : 0.08 + rng() * 0.12;
          tuft.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
          tuft.rotation.y = a + rng() * 0.7;
          tuft.scale.set(
            0.82 + rng() * 0.38,
            0.78 + rng() * 0.48,
            0.82 + rng() * 0.38
          );
          tuft.receiveShadow = true;
          clump.add(tuft);
        }

        swayEntries.push({
          node: clump,
          baseRotX: 0,
          baseRotZ: 0,
          worldX: fx,
          worldZ: fz,
          phase: rng() * Math.PI * 2,
          ampX: 0.145,
          ampZ: 0.165,
          freq: 1.85 + rng() * 0.55,
          gustWeight: 1.15,
        });
      } else if (item.kind === 'mushroom') {
        const patch = new THREE.Group();
        root.add(patch);

        // Coherent species cap & stem palette per cluster with damp glossy sheen
        const capIdx = Math.floor(rng() * mushroomCapPalette.length);
        const capMat = mushroomCapPalette[capIdx];
        const stemMat = mushroomStemPalette[Math.floor(rng() * mushroomStemPalette.length)];

        const fungiCount = 4 + Math.floor(rng() * 3); // 4..6 mushrooms
        for (let m = 0; m < fungiCount; m++) {
          const shroom = new THREE.Group();
          const a = (m / fungiCount) * Math.PI * 2 + rng() * 0.6;
          const dist = m === 0 ? 0 : 0.065 + rng() * 0.16;
          const s = m === 0 ? 1.05 + rng() * 0.3 : 0.55 + rng() * 0.55;
          const stemH = 0.13 * (0.75 + rng() * 0.6);

          shroom.position.set(Math.cos(a) * dist, 0, Math.sin(a) * dist);
          shroom.rotation.z = (rng() - 0.5) * 0.28;
          shroom.rotation.x = (rng() - 0.5) * 0.28;
          shroom.rotation.y = rng() * Math.PI * 2;

          const stem = new THREE.Mesh(mushroomStemGeo, stemMat);
          stem.scale.set(s * 0.9, stemH / 0.13, s * 0.9);
          stem.position.y = stemH * 0.5;
          shroom.add(stem);

          const cap = new THREE.Mesh(mushroomCapGeo, capMat);
          cap.position.y = stemH * 0.92;
          cap.scale.set(s * (0.9 + rng() * 0.25), s * (0.75 + rng() * 0.35), s * (0.9 + rng() * 0.25));
          cap.castShadow = true;
          cap.receiveShadow = true;
          shroom.add(cap);

          patch.add(shroom);
        }
      } else if (item.kind === 'hanging_moss') {
        const drapeGroup = new THREE.Group();
        root.add(drapeGroup);

        // Per-cluster lichen/moss hue pairing
        const primaryMossIdx = Math.floor(rng() * hangingMossPalette.length);
        const accentMossIdx = (primaryMossIdx + 1 + Math.floor(rng() * 2)) % hangingMossPalette.length;
        const primaryMossMat = hangingMossPalette[primaryMossIdx];
        const accentMossMat = hangingMossPalette[accentMossIdx];

        const strandCount = 3 + (rng() < 0.5 ? 1 : 0);
        for (let st = 0; st < strandCount; st++) {
          const strand = new THREE.Group();
          strand.position.set(
            (st - (strandCount - 1) * 0.5) * 0.22 + (rng() - 0.5) * 0.08,
            0,
            (rng() - 0.5) * 0.14
          );

          const curtain = new THREE.Mesh(
            hangingMossGeo,
            st % 2 === 0 ? primaryMossMat : accentMossMat
          );
          curtain.rotation.y = rng() * Math.PI;
          curtain.scale.set(
            0.75 + rng() * 0.55,
            0.68 + rng() * 0.65,
            0.8 + rng() * 0.4
          );
          strand.add(curtain);
          drapeGroup.add(strand);

          swayEntries.push({
            node: strand,
            baseRotX: 0,
            baseRotZ: 0,
            worldX: fx,
            worldZ: fz,
            phase: rng() * Math.PI * 2,
            ampX: 0.09,
            ampZ: 0.115,
            freq: 1.15 + rng() * 0.35,
            gustWeight: 1.1,
          });
        }
      }
    }
  }

  // ==========================================================================
  // 8. Rising Hellfire Ember Sparks (single Points draw call across all zones)
  // ==========================================================================
  let emberTotal = 0;
  if (config.emberZones && config.emberZones.length > 0) {
    for (const z of config.emberZones) {
      emberTotal += Math.max(1, Math.floor(z.count ?? 28));
    }
  }

  let emberPositions: Float32Array | null = null;
  let emberColors: Float32Array | null = null;
  let emberPosAttr: THREE.BufferAttribute | null = null;
  let emberColAttr: THREE.BufferAttribute | null = null;
  let emberZoneCx: Float32Array | null = null;
  let emberZoneCy: Float32Array | null = null;
  let emberZoneCz: Float32Array | null = null;
  let emberZoneRadius: Float32Array | null = null;
  let emberAge: Float32Array | null = null;
  let emberLife: Float32Array | null = null;
  let emberRiseSpeed: Float32Array | null = null;
  let emberSwirlPhase: Float32Array | null = null;
  let emberSwirlFreq: Float32Array | null = null;
  let emberBaseHue: Float32Array | null = null;
  let emberMat: THREE.PointsMaterial | null = null;

  if (emberTotal > 0 && config.emberZones) {
    emberPositions = new Float32Array(emberTotal * 3);
    emberColors = new Float32Array(emberTotal * 3);
    emberZoneCx = new Float32Array(emberTotal);
    emberZoneCy = new Float32Array(emberTotal);
    emberZoneCz = new Float32Array(emberTotal);
    emberZoneRadius = new Float32Array(emberTotal);
    emberAge = new Float32Array(emberTotal);
    emberLife = new Float32Array(emberTotal);
    emberRiseSpeed = new Float32Array(emberTotal);
    emberSwirlPhase = new Float32Array(emberTotal);
    emberSwirlFreq = new Float32Array(emberTotal);
    emberBaseHue = new Float32Array(emberTotal);

    let idx = 0;
    for (const zone of config.emberZones) {
      const count = Math.max(1, Math.floor(zone.count ?? 28));
      const radius = Math.max(0.25, zone.radius);
      for (let i = 0; i < count; i++) {
        const i3 = idx * 3;
        const life = 2.4 + rng() * 3.2;
        const age = rng() * life;
        const riseSpeed = 0.65 + rng() * 1.15;
        const a = rng() * Math.PI * 2;
        const r = Math.sqrt(rng()) * radius;

        emberZoneCx[idx] = zone.position[0];
        emberZoneCy[idx] = zone.position[1];
        emberZoneCz[idx] = zone.position[2];
        emberZoneRadius[idx] = radius;
        emberAge[idx] = age;
        emberLife[idx] = life;
        emberRiseSpeed[idx] = riseSpeed;
        emberSwirlPhase[idx] = rng() * Math.PI * 2;
        emberSwirlFreq[idx] = 1.6 + rng() * 2.6;
        emberBaseHue[idx] = rng();

        emberPositions[i3] = zone.position[0] + Math.cos(a) * r;
        emberPositions[i3 + 1] = zone.position[1] + age * riseSpeed;
        emberPositions[i3 + 2] = zone.position[2] + Math.sin(a) * r;

        emberColors[i3] = 1.0;
        emberColors[i3 + 1] = 0.38;
        emberColors[i3 + 2] = 0.08;
        idx++;
      }
    }

    const emberGeo = trackGeo(new THREE.BufferGeometry());
    emberPosAttr = new THREE.BufferAttribute(emberPositions, 3);
    emberColAttr = new THREE.BufferAttribute(emberColors, 3);
    emberGeo.setAttribute('position', emberPosAttr);
    emberGeo.setAttribute('color', emberColAttr);

    emberMat = trackMat(
      new THREE.PointsMaterial({
        size: 0.115,
        map: bokehTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      })
    );

    const emberPoints = new THREE.Points(emberGeo, emberMat);
    emberPoints.frustumCulled = false;
    group.add(emberPoints);
  }

  // ==========================================================================
  // 9. Nocturnal Forest Fireflies / Pulsing Spores
  // ==========================================================================
  const fireflyCount = Math.max(0, Math.floor(config.fireflyCount ?? 0));
  let fireflyPositions: Float32Array | null = null;
  let fireflyColors: Float32Array | null = null;
  let fireflyPosAttr: THREE.BufferAttribute | null = null;
  let fireflyColAttr: THREE.BufferAttribute | null = null;
  let fireflyBaseR: Float32Array | null = null;
  let fireflyBaseG: Float32Array | null = null;
  let fireflyBaseB: Float32Array | null = null;
  let fireflyPhase: Float32Array | null = null;
  let fireflySpeed: Float32Array | null = null;
  let fireflyPulseFreq: Float32Array | null = null;
  let fireflyMat: THREE.PointsMaterial | null = null;
  let fireflyPoints: THREE.Points | null = null;
  const fireflyMaxY = Math.min(bounds.maxY - 0.4, bounds.minY + 5.6);
  const fireflySpanY = Math.max(0.8, fireflyMaxY - (bounds.minY + 0.45));

  if (fireflyCount > 0) {
    fireflyPositions = new Float32Array(fireflyCount * 3);
    fireflyColors = new Float32Array(fireflyCount * 3);
    fireflyBaseR = new Float32Array(fireflyCount);
    fireflyBaseG = new Float32Array(fireflyCount);
    fireflyBaseB = new Float32Array(fireflyCount);
    fireflyPhase = new Float32Array(fireflyCount);
    fireflySpeed = new Float32Array(fireflyCount);
    fireflyPulseFreq = new Float32Array(fireflyCount);

    for (let i = 0; i < fireflyCount; i++) {
      const i3 = i * 3;
      fireflyPositions[i3] = bounds.minX + rng() * spanX;
      fireflyPositions[i3 + 1] = bounds.minY + 0.45 + rng() * fireflySpanY;
      fireflyPositions[i3 + 2] = bounds.minZ + rng() * spanZ;

      fireflyPhase[i] = rng() * Math.PI * 2;
      fireflySpeed[i] = 0.35 + rng() * 0.65;
      fireflyPulseFreq[i] = 1.1 + rng() * 1.9;

      // Pale bioluminescent green-yellow and warm amber firefly hues
      const isAmber = rng() < 0.35;
      const r = isAmber ? 0.98 : 0.68 + rng() * 0.16;
      const g = isAmber ? 0.8 + rng() * 0.14 : 0.96;
      const b = isAmber ? 0.32 : 0.38 + rng() * 0.14;
      fireflyBaseR[i] = r;
      fireflyBaseG[i] = g;
      fireflyBaseB[i] = b;

      fireflyColors[i3] = r * 0.5;
      fireflyColors[i3 + 1] = g * 0.5;
      fireflyColors[i3 + 2] = b * 0.5;
    }

    const fireflyGeo = trackGeo(new THREE.BufferGeometry());
    fireflyPosAttr = new THREE.BufferAttribute(fireflyPositions, 3);
    fireflyColAttr = new THREE.BufferAttribute(fireflyColors, 3);
    fireflyGeo.setAttribute('position', fireflyPosAttr);
    fireflyGeo.setAttribute('color', fireflyColAttr);

    fireflyMat = trackMat(
      new THREE.PointsMaterial({
        size: 0.09,
        map: bokehTex,
        vertexColors: true,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      })
    );

    fireflyPoints = new THREE.Points(fireflyGeo, fireflyMat);
    fireflyPoints.frustumCulled = false;
    group.add(fireflyPoints);
  }

  // ==========================================================================
  // Mood state
  // ==========================================================================
  let mothSpeedScale = 1.0;
  let windScale = 1.0;

  function setLightingMood(preset: LightingPreset): void {
    if (preset === 'night_raid') {
      if (dustMat) dustMat.opacity = 0.24;
      if (pollenMat) pollenMat.opacity = 0.16;
      for (const m of mistMaterials) m.opacity = 0.16;
      mothSpeedScale = 1.35;
      windScale = 1.18;
      for (const mm of mothMaterials) {
        mm.opacity = 0.92;
        mm.emissiveIntensity = 0.48;
      }
      if (emberMat) emberMat.opacity = 0.98;
      if (fireflyMat && fireflyPoints) {
        fireflyPoints.visible = true;
        fireflyMat.opacity = 0.92;
      }
    } else if (preset === 'harsh_sun') {
      if (dustMat) dustMat.opacity = 0.44;
      if (pollenMat) pollenMat.opacity = 0.42;
      for (const m of mistMaterials) m.opacity = 0.075;
      mothSpeedScale = 0.42;
      windScale = 0.72;
      for (const mm of mothMaterials) {
        mm.opacity = 0.42;
        mm.emissiveIntensity = 0.05;
      }
      if (emberMat) emberMat.opacity = 0.72;
      if (fireflyMat && fireflyPoints) {
        fireflyPoints.visible = false;
        fireflyMat.opacity = 0.0;
      }
    } else {
      // overcast_cqb
      if (dustMat) dustMat.opacity = 0.33;
      if (pollenMat) pollenMat.opacity = 0.3;
      for (const m of mistMaterials) m.opacity = 0.13;
      mothSpeedScale = 0.85;
      windScale = 1.05;
      for (const mm of mothMaterials) {
        mm.opacity = 0.76;
        mm.emissiveIntensity = 0.22;
      }
      if (emberMat) emberMat.opacity = 0.9;
      if (fireflyMat && fireflyPoints) {
        fireflyPoints.visible = true;
        fireflyMat.opacity = 0.28;
      }
    }
  }

  // ==========================================================================
  // Startle Trigger (gunfire / explosions / sprints)
  // ==========================================================================
  function startleNear(point: THREE.Vector3, radius = 16): void {
    const rSq = radius * radius;

    for (let i = 0; i < birdEntries.length; i++) {
      const b = birdEntries[i];
      const dx = b.curX - point.x;
      const dy = b.curY - point.y;
      const dz = b.curZ - point.z;
      if (dx * dx + dy * dy + dz * dz <= rSq) {
        if (b.state === 'perched' || b.state === 'landing') {
          b.state = 'takeoff';
          b.stateTimer = 0;
          b.stateDuration = 1.35 + rng() * 0.6;
          b.startX = b.curX;
          b.startY = b.curY;
          b.startZ = b.curZ;
          b.orbitAngle = Math.atan2(b.curZ - point.z, b.curX - point.x);
          b.legsGroup.visible = false;
        } else if (b.state === 'circling') {
          // Extend flight time when startled overhead
          b.stateTimer = Math.min(b.stateTimer, b.stateDuration * 0.35);
        }
      }
    }

    for (let i = 0; i < ratEntries.length; i++) {
      const r = ratEntries[i];
      const rx = r.root.position.x;
      const ry = r.root.position.y;
      const rz = r.root.position.z;
      const dx = rx - point.x;
      const dy = ry - point.y;
      const dz = rz - point.z;
      if (dx * dx + dy * dy + dz * dz <= rSq) {
        r.state = 'scurrying';
        r.pauseTimer = 0;
        r.boostTimer = 2.4;
        // Flee toward whichever endpoint is farther from the threat
        const dStartSq =
          (r.startX - point.x) * (r.startX - point.x) +
          (r.startZ - point.z) * (r.startZ - point.z);
        const dEndSq =
          (r.endX - point.x) * (r.endX - point.x) +
          (r.endZ - point.z) * (r.endZ - point.z);
        r.dir = dEndSq >= dStartSq ? 1 : -1;
      }
    }
  }

  // ==========================================================================
  // Per-frame Update (strictly zero allocations + clean micro-update throttling)
  // ==========================================================================
  const MICRO_INTERVAL = 1 / 30;
  let debrisDtAccum = 0;
  let microDtAccum = 0;
  let frameParity = 0;

  function update(dt: number, elapsed: number): void {
    if (dt <= 1e-5) return;
    const safeDt = Math.min(dt, 0.05);
    frameParity ^= 1;
    debrisDtAccum += safeDt;
    microDtAccum += safeDt;
    const runMicro = microDtAccum >= MICRO_INTERVAL;
    if (runMicro) {
      microDtAccum = microDtAccum % MICRO_INTERVAL;
    }

    const elapsed135 = elapsed * 1.35;
    const elapsed048 = elapsed * 0.48;

    // 1. Dust motes swirling in gentle 3D air currents
    if (dustPositions && dustPosAttr && dustPhase && dustSpeed) {
      for (let i = 0; i < dustCount; i++) {
        const i3 = i * 3;
        const p = dustPhase[i];
        const sp = dustSpeed[i];

        let x = dustPositions[i3] + Math.sin(elapsed * 0.42 * sp + p) * 0.09 * safeDt;
        let y = dustPositions[i3 + 1] + Math.cos(elapsed * 0.35 * sp + p * 1.3) * 0.055 * safeDt;
        let z = dustPositions[i3 + 2] + Math.cos(elapsed * 0.38 * sp + p * 0.7) * 0.09 * safeDt;

        if (x < bounds.minX) x += spanX;
        else if (x > bounds.maxX) x -= spanX;
        if (y < bounds.minY + 0.2) y = bounds.maxY - 0.3;
        else if (y > bounds.maxY) y = bounds.minY + 0.3;
        if (z < bounds.minZ) z += spanZ;
        else if (z > bounds.maxZ) z -= spanZ;

        dustPositions[i3] = x;
        dustPositions[i3 + 1] = y;
        dustPositions[i3 + 2] = z;
      }
      dustPosAttr.needsUpdate = true;
    }

    // 2. Outdoor pollen / floating debris wisps drifting on breeze
    if (pollenPositions && pollenPosAttr && pollenPhase && pollenDrift) {
      for (let i = 0; i < pollenCount; i++) {
        const i3 = i * 3;
        const p = pollenPhase[i];
        const dr = pollenDrift[i];
        const px = pollenPositions[i3];
        const pz = pollenPositions[i3 + 2];
        const gustWave = Math.sin(elapsed135 + px * 0.14 + pz * 0.11);

        let x = px + ((0.28 * dr + gustWave * 0.12) * windScale + Math.sin(elapsed * 0.6 + p) * 0.14) * safeDt;
        let y = pollenPositions[i3 + 1] + (Math.sin(elapsed * 0.85 + p * 1.7) * 0.09 + gustWave * 0.035) * safeDt;
        let z = pz + ((0.15 * dr + gustWave * 0.08) * windScale + Math.cos(elapsed * 0.52 + p) * 0.12) * safeDt;

        if (x > bounds.maxX) x -= spanX;
        else if (x < bounds.minX) x += spanX;
        if (y < bounds.minY + 0.5) y = bounds.maxY - 0.5;
        else if (y > bounds.maxY) y = bounds.minY + 0.8;
        if (z > bounds.maxZ) z -= spanZ;
        else if (z < bounds.minZ) z += spanZ;

        pollenPositions[i3] = x;
        pollenPositions[i3 + 1] = y;
        pollenPositions[i3 + 2] = z;
      }
      pollenPosAttr.needsUpdate = true;
    }

    // 2b. Slow-tumbling airborne forest debris / fallen pine needles (30Hz throttled, zero allocs)
    if (
      debrisDtAccum >= MICRO_INTERVAL &&
      debrisTotal > 0 &&
      debrisX &&
      debrisY &&
      debrisZ &&
      debrisRotX &&
      debrisRotY &&
      debrisRotZ &&
      debrisSpinX &&
      debrisSpinY &&
      debrisSpinZ &&
      debrisFall &&
      debrisDrift &&
      debrisPhase &&
      debrisScale
    ) {
      const stepDt = Math.min(debrisDtAccum, 0.1);
      debrisDtAccum = 0;
      const minY = bounds.minY + 0.18;
      const topY = bounds.maxY - 0.35;
      for (let i = 0; i < debrisTotal; i++) {
        const p = debrisPhase[i];
        const dr = debrisDrift[i];
        let x = debrisX[i];
        let y = debrisY[i];
        let z = debrisZ[i];

        const localGust = Math.sin(elapsed135 + x * 0.14 + z * 0.11);
        const swirl = Math.sin(elapsed * 0.72 + p);

        x += ((0.32 * dr + localGust * 0.22) * windScale + swirl * 0.18) * stepDt;
        y += (-debrisFall[i] + Math.cos(elapsed * 1.05 + p * 1.4) * 0.09 + Math.max(0, localGust) * 0.08 * windScale) * stepDt;
        z += ((0.18 * dr + localGust * 0.14) * windScale + Math.cos(elapsed * 0.66 + p * 0.9) * 0.16) * stepDt;

        if (x > bounds.maxX) x -= spanX;
        else if (x < bounds.minX) x += spanX;
        if (y < minY) y = topY;
        else if (y > bounds.maxY) y = minY + 0.25;
        if (z > bounds.maxZ) z -= spanZ;
        else if (z < bounds.minZ) z += spanZ;

        debrisX[i] = x;
        debrisY[i] = y;
        debrisZ[i] = z;

        const spinBoost = 1.0 + Math.abs(localGust) * 0.45 * windScale;
        const rx = debrisRotX[i] + debrisSpinX[i] * spinBoost * stepDt;
        const ry = debrisRotY[i] + debrisSpinY[i] * spinBoost * stepDt;
        const rz = debrisRotZ[i] + debrisSpinZ[i] * spinBoost * stepDt;
        debrisRotX[i] = rx;
        debrisRotY[i] = ry;
        debrisRotZ[i] = rz;

        debrisDummy.position.set(x, y, z);
        debrisDummy.rotation.set(rx, ry, rz);
        debrisDummy.scale.setScalar(debrisScale[i]);
        debrisDummy.updateMatrix();

        if (i < needleCount) {
          if (needleInstanced) needleInstanced.setMatrixAt(i, debrisDummy.matrix);
        } else {
          if (leafFleckInstanced) leafFleckInstanced.setMatrixAt(i - needleCount, debrisDummy.matrix);
        }
      }
      if (needleInstanced) needleInstanced.instanceMatrix.needsUpdate = true;
      if (leafFleckInstanced) leafFleckInstanced.instanceMatrix.needsUpdate = true;
    }

    // 3. Low-lying mist wisps with subtle wind-aligned drift & organic breathing
    const mistLen = mistEntries.length;
    const mistStep = mistLen > 24 ? 2 : 1;
    const mistStart = mistLen > 24 ? frameParity : 0;
    const mistWindFactor = 0.75 + 0.25 * windScale;
    for (let i = mistStart; i < mistLen; i += mistStep) {
      const m = mistEntries[i];
      const ang = m.phase + elapsed * m.speed * mistWindFactor;
      const mistGust = Math.sin(elapsed048 + m.cx * 0.08 + m.cz * 0.07) * 0.35;
      m.sprite.position.set(
        m.cx + Math.cos(ang) * m.orbitR + mistGust,
        m.cy + m.heightOffset + Math.sin(elapsed * 0.35 + m.phase) * 0.14,
        m.cz + Math.sin(ang * 0.85) * m.orbitR + mistGust * 0.55
      );
      const breatheX = 1.0 + Math.sin(elapsed * 0.28 + m.phase) * 0.14;
      const breatheY = 1.0 + Math.cos(elapsed * 0.22 + m.phase * 1.3) * 0.1;
      m.sprite.scale.set(m.baseScale * 1.48 * breatheX, m.baseScale * 0.72 * breatheY, 1);
    }

    // 4. Moths orbiting lamp anchors with throttled wing-beat micro-updates on high counts
    const mTime = elapsed * mothSpeedScale;
    const mothLen = mothEntries.length;
    const staggerMothWings = mothLen > 16;
    for (let i = 0; i < mothLen; i++) {
      const m = mothEntries[i];
      const a1 = mTime * m.freqA + m.phase;
      const a2 = mTime * m.freqB + m.phase * 1.7;
      const rMod = m.radius * (0.72 + 0.28 * Math.sin(mTime * 0.9 + m.phase));
      const nx = m.cx + Math.cos(a1) * rMod + Math.sin(a2) * m.radius * 0.22;
      const ny = m.cy + Math.sin(mTime * m.freqY + m.phase) * m.radius * 0.36;
      const nz = m.cz + Math.sin(a1) * rMod + Math.cos(a2 * 0.8) * m.radius * 0.22;

      const vx = nx - m.prevX;
      const vz = nz - m.prevZ;
      m.root.position.set(nx, ny, nz);
      if (vx * vx + vz * vz > 1e-8) {
        m.root.rotation.y = Math.atan2(vx, vz);
      }
      m.prevX = nx;
      m.prevZ = nz;

      if (!staggerMothWings || (i & 1) === frameParity) {
        const flap = Math.sin(elapsed * m.wingFreq + m.phase) * 0.92;
        m.leftWing.rotation.z = -flap;
        m.rightWing.rotation.z = flap;
      }
    }

    // 5. Urban birds (perched pecking, takeoff, circling overhead, landing)
    for (let i = 0; i < birdEntries.length; i++) {
      const b = birdEntries[i];
      b.stateTimer += safeDt;

      if (b.state === 'perched') {
        if (runMicro) {
          const peckWave = Math.sin(elapsed * 2.6 + b.peckPhase);
          const peckDip = peckWave > 0.72 ? (peckWave - 0.72) * 2.6 : 0;
          b.headGroup.rotation.x = peckDip;
          b.bodyGroup.rotation.x = peckDip * 0.25;
          b.bodyGroup.rotation.z = 0;
          b.root.rotation.y = b.yaw + Math.sin(elapsed * 0.45 + b.peckPhase) * 0.35;
        }

        if (b.stateTimer >= b.stateDuration) {
          b.state = 'takeoff';
          b.stateTimer = 0;
          b.stateDuration = 1.9 + rng() * 0.7;
          b.startX = b.curX;
          b.startY = b.curY;
          b.startZ = b.curZ;
          b.legsGroup.visible = false;
        }
      } else if (b.state === 'takeoff') {
        const u = Math.min(1, b.stateTimer / b.stateDuration);
        const ease = 1 - (1 - u) * (1 - u);
        b.orbitAngle += b.orbitDir * b.orbitSpeed * 1.25 * safeDt;

        const targetX = b.perchX + Math.cos(b.orbitAngle) * b.roamRadius;
        const targetY = b.perchY + b.circleHeight;
        const targetZ = b.perchZ + Math.sin(b.orbitAngle) * b.roamRadius;

        const nx = b.startX + (targetX - b.startX) * ease;
        const ny = b.startY + (targetY - b.startY) * ease;
        const nz = b.startZ + (targetZ - b.startZ) * ease;

        const vx = nx - b.curX;
        const vz = nz - b.curZ;
        if (vx * vx + vz * vz > 1e-7) {
          b.yaw = Math.atan2(vx, vz);
        }
        b.curX = nx;
        b.curY = ny;
        b.curZ = nz;
        b.root.position.set(nx, ny, nz);
        b.root.rotation.y = b.yaw;
        b.headGroup.rotation.x = 0;
        b.bodyGroup.rotation.x = -0.28 * (1 - u * 0.5);
        b.bodyGroup.rotation.z = -b.orbitDir * 0.22;

        // Rapid climb wingbeats
        b.flapPhase += safeDt * 24;
        const flap = Math.sin(b.flapPhase) * 0.88;
        b.leftWingPivot.rotation.set(0, 0, -flap);
        b.rightWingPivot.rotation.set(0, 0, flap);

        if (u >= 1) {
          b.state = 'circling';
          b.stateTimer = 0;
          b.stateDuration = 11 + rng() * 12;
        }
      } else if (b.state === 'circling') {
        b.orbitAngle += b.orbitDir * b.orbitSpeed * safeDt;
        const wobbleR = b.roamRadius * (0.88 + 0.16 * Math.sin(b.orbitAngle * 1.7 + b.peckPhase));
        const nx = b.perchX + Math.cos(b.orbitAngle) * wobbleR;
        const ny = b.perchY + b.circleHeight + Math.sin(elapsed * 0.8 + b.peckPhase) * 0.9;
        const nz = b.perchZ + Math.sin(b.orbitAngle) * wobbleR;

        const vx = nx - b.curX;
        const vz = nz - b.curZ;
        if (vx * vx + vz * vz > 1e-7) {
          b.yaw = Math.atan2(vx, vz);
        }
        b.curX = nx;
        b.curY = ny;
        b.curZ = nz;
        b.root.position.set(nx, ny, nz);
        b.root.rotation.y = b.yaw;
        b.bodyGroup.rotation.x = 0.04;
        b.bodyGroup.rotation.z = -b.orbitDir * 0.26;

        // Alternate flapping bursts and soaring glides
        const glideCycle = Math.sin(elapsed * 0.9 + b.peckPhase);
        if (glideCycle > -0.15) {
          b.flapPhase += safeDt * 15;
          const flap = Math.sin(b.flapPhase) * 0.68;
          b.leftWingPivot.rotation.set(0, 0, -flap);
          b.rightWingPivot.rotation.set(0, 0, flap);
        } else {
          // Gentle dihedral soar
          b.leftWingPivot.rotation.set(0, 0, -0.14);
          b.rightWingPivot.rotation.set(0, 0, 0.14);
        }

        if (b.stateTimer >= b.stateDuration) {
          b.state = 'landing';
          b.stateTimer = 0;
          b.stateDuration = 2.4 + rng() * 0.8;
          b.startX = b.curX;
          b.startY = b.curY;
          b.startZ = b.curZ;
        }
      } else {
        // landing
        const u = Math.min(1, b.stateTimer / b.stateDuration);
        const ease = u * u * (3 - 2 * u);
        const nx = b.startX + (b.perchX - b.startX) * ease;
        const ny = b.startY + (b.perchY - b.startY) * ease + Math.sin(u * Math.PI) * 0.45;
        const nz = b.startZ + (b.perchZ - b.startZ) * ease;

        const vx = nx - b.curX;
        const vz = nz - b.curZ;
        if (vx * vx + vz * vz > 1e-7) {
          b.yaw = Math.atan2(vx, vz);
        }
        b.curX = nx;
        b.curY = ny;
        b.curZ = nz;
        b.root.position.set(nx, ny, nz);
        b.root.rotation.y = b.yaw;
        // Flare body upward near touchdown
        b.bodyGroup.rotation.x = -0.35 * u;
        b.bodyGroup.rotation.z = 0;

        b.flapPhase += safeDt * (16 + u * 8);
        const flap = Math.sin(b.flapPhase) * 0.78;
        b.leftWingPivot.rotation.set(0, 0, -flap);
        b.rightWingPivot.rotation.set(0, 0, flap);

        if (u >= 1) {
          b.state = 'perched';
          b.stateTimer = 0;
          b.stateDuration = 16 + rng() * 26;
          b.curX = b.perchX;
          b.curY = b.perchY;
          b.curZ = b.perchZ;
          b.root.position.set(b.perchX, b.perchY, b.perchZ);
          b.legsGroup.visible = true;
          // Folded wing pose set once on perch transition
          b.leftWingPivot.rotation.set(0.15, 0.35, -1.15);
          b.rightWingPivot.rotation.set(0.15, -0.35, 1.15);
        }
      }
    }

    // 6. Scurrying ground rats (throttled idle tail twitch micro-updates)
    for (let i = 0; i < ratEntries.length; i++) {
      const r = ratEntries[i];
      if (r.boostTimer > 0) {
        r.boostTimer = Math.max(0, r.boostTimer - safeDt);
      }

      if (r.state === 'pausing') {
        r.pauseTimer -= safeDt;
        if (runMicro) {
          // Subtle idle nose/tail twitch at 30Hz
          r.tailBase.rotation.y = Math.sin(elapsed * 4.2 + r.phase) * 0.14;
          r.tailTip.rotation.y = Math.sin(elapsed * 5.8 + r.phase) * 0.2;
          r.bodyGroup.position.y = 0.045;
        }

        if (r.pauseTimer <= 0) {
          r.state = 'scurrying';
          r.dir = r.t <= 0.05 ? 1 : r.t >= 0.95 ? -1 : r.dir;
        }
      } else {
        const speedMult = r.boostTimer > 0 ? 1.65 : 1.0;
        r.t += (r.dir * r.speed * speedMult * safeDt) / r.pathLen;

        if (r.t >= 1) {
          r.t = 1;
          r.dir = -1;
          r.state = 'pausing';
          r.pauseTimer = 1.6 + rng() * 3.8;
        } else if (r.t <= 0) {
          r.t = 0;
          r.dir = 1;
          r.state = 'pausing';
          r.pauseTimer = 1.6 + rng() * 3.8;
        }

        const dx = r.endX - r.startX;
        const dy = r.endY - r.startY;
        const dz = r.endZ - r.startZ;
        const wiggle = Math.sin(elapsed * 18 + r.phase) * 0.055;
        const invLen = 1 / r.pathLen;
        const perpX = -dz * invLen;
        const perpZ = dx * invLen;

        r.root.position.set(
          r.startX + dx * r.t + perpX * wiggle,
          r.startY + dy * r.t,
          r.startZ + dz * r.t + perpZ * wiggle
        );
        r.root.rotation.y = Math.atan2(dx * r.dir, dz * r.dir);

        // Rapid scurrying hop & whipping tail
        const scurry = elapsed * 24 * speedMult + r.phase;
        r.bodyGroup.position.y = 0.045 + Math.abs(Math.sin(scurry)) * 0.018;
        if (runMicro) {
          r.tailBase.rotation.y = Math.sin(scurry * 0.7) * 0.38;
          r.tailTip.rotation.y = Math.sin(scurry * 0.7 - 0.8) * 0.52;
        }
      }
    }

    // 7. Continuous organic wind sway on foliage (staggered on high-count scenes)
    const swayLen = swayEntries.length;
    const swayStep = swayLen > 48 ? 2 : 1;
    const swayStart = swayLen > 48 ? frameParity : 0;
    const elapsed108 = elapsed * 1.08;
    for (let i = swayStart; i < swayLen; i += swayStep) {
      const s = swayEntries[i];
      const spatial = s.worldX * 0.14 + s.worldZ * 0.11;
      const gw = (s.gustWeight ?? 1.0) * windScale;

      // Macro traveling gust front rolling across the forest floor in sync with trees
      const gustFront = Math.sin(elapsed135 + spatial);
      const gustEnvelope = 0.68 + 0.42 * Math.sin(elapsed048 + s.worldX * 0.055 + s.worldZ * 0.045);
      const localFlutter = Math.sin(elapsed * (s.freq * 1.65) + s.phase) * 0.28;
      const microRipple = Math.sin(elapsed * (s.freq * 2.4) + spatial * 0.6 + s.phase * 1.5) * 0.14;

      const gust = (gustFront * gustEnvelope * 0.82 + localFlutter + microRipple) * gw;
      const cross =
        (Math.cos(elapsed108 + spatial * 0.92) * gustEnvelope * 0.68 +
          Math.cos(elapsed * (s.freq * 1.2) + s.phase) * 0.3) *
        gw;

      s.node.rotation.x = s.baseRotX + gust * s.ampX;
      s.node.rotation.z = s.baseRotZ + cross * s.ampZ;
    }

    // 8. Rising hellfire ember sparks with turbulent swirl & flickering brightness
    if (
      emberPositions &&
      emberColors &&
      emberPosAttr &&
      emberColAttr &&
      emberZoneCx &&
      emberZoneCy &&
      emberZoneCz &&
      emberZoneRadius &&
      emberAge &&
      emberLife &&
      emberRiseSpeed &&
      emberSwirlPhase &&
      emberSwirlFreq &&
      emberBaseHue
    ) {
      for (let i = 0; i < emberTotal; i++) {
        const i3 = i * 3;
        let age = emberAge[i] + safeDt;
        const life = emberLife[i];

        if (age >= life) {
          age -= life;
          const a = rng() * Math.PI * 2;
          const r = Math.sqrt(rng()) * emberZoneRadius[i];
          emberPositions[i3] = emberZoneCx[i] + Math.cos(a) * r;
          emberPositions[i3 + 1] = emberZoneCy[i] + rng() * 0.25;
          emberPositions[i3 + 2] = emberZoneCz[i] + Math.sin(a) * r;
        } else {
          const p = emberSwirlPhase[i];
          const f = emberSwirlFreq[i];
          const lifeFrac = age / life;
          // Upward buoyancy + turbulent vortex drift
          const swirlX =
            (Math.sin(elapsed * f + p) * 0.42 +
              Math.cos(elapsed * (f * 1.9) + p * 1.7) * 0.24) *
            (0.6 + lifeFrac * 0.8);
          const swirlZ =
            (Math.cos(elapsed * (f * 0.92) + p * 1.3) * 0.42 +
              Math.sin(elapsed * (f * 2.1) + p * 0.8) * 0.24) *
            (0.6 + lifeFrac * 0.8);

          emberPositions[i3] += swirlX * safeDt;
          emberPositions[i3 + 1] += emberRiseSpeed[i] * (1.0 - lifeFrac * 0.25) * safeDt;
          emberPositions[i3 + 2] += swirlZ * safeDt;
        }

        emberAge[i] = age;

        // Smooth fade-in, hot turbulent flicker, fade-out as ember cools
        const lifeFrac = age / life;
        const fadeIn = Math.min(1, lifeFrac * 6.0);
        const fadeOut = 1.0 - lifeFrac * lifeFrac;
        const flicker =
          0.62 +
          0.38 *
            Math.sin(elapsed * (9.5 + emberSwirlFreq[i] * 3.2) + emberSwirlPhase[i] * 2.3);
        const intensity = fadeIn * fadeOut * flicker;
        const hue = emberBaseHue[i];

        // Hot gold-orange core shifting toward deep crimson-orange as it cools
        emberColors[i3] = intensity * (0.95 + hue * 0.05);
        emberColors[i3 + 1] = intensity * ((0.28 + hue * 0.44) * (1.0 - lifeFrac * 0.55));
        emberColors[i3 + 2] = intensity * (0.04 + hue * 0.08) * (1.0 - lifeFrac * 0.7);
      }
      emberPosAttr.needsUpdate = true;
      emberColAttr.needsUpdate = true;
    }

    // 9. Nocturnal forest fireflies / pulsing bioluminescent spores
    if (
      fireflyPoints &&
      fireflyPoints.visible &&
      fireflyPositions &&
      fireflyColors &&
      fireflyPosAttr &&
      fireflyColAttr &&
      fireflyBaseR &&
      fireflyBaseG &&
      fireflyBaseB &&
      fireflyPhase &&
      fireflySpeed &&
      fireflyPulseFreq
    ) {
      const minY = bounds.minY + 0.35;
      for (let i = 0; i < fireflyCount; i++) {
        const i3 = i * 3;
        const p = fireflyPhase[i];
        const sp = fireflySpeed[i];

        let x =
          fireflyPositions[i3] +
          (Math.sin(elapsed * 0.55 * sp + p) * 0.24 +
            Math.cos(elapsed * 0.27 + p * 1.9) * 0.12) *
            safeDt;
        let y =
          fireflyPositions[i3 + 1] +
          Math.sin(elapsed * 0.78 * sp + p * 1.4) * 0.14 * safeDt;
        let z =
          fireflyPositions[i3 + 2] +
          (Math.cos(elapsed * 0.51 * sp + p * 0.8) * 0.24 +
            Math.sin(elapsed * 0.31 + p * 2.1) * 0.12) *
            safeDt;

        if (x < bounds.minX) x += spanX;
        else if (x > bounds.maxX) x -= spanX;
        if (y < minY) y = minY + 0.05;
        else if (y > fireflyMaxY) y = fireflyMaxY - 0.05;
        if (z < bounds.minZ) z += spanZ;
        else if (z > bounds.maxZ) z -= spanZ;

        fireflyPositions[i3] = x;
        fireflyPositions[i3 + 1] = y;
        fireflyPositions[i3 + 2] = z;

        // Organic bioluminescent pulse (sharp glow peaks with dim rest intervals)
        const wave = 0.5 + 0.5 * Math.sin(elapsed * fireflyPulseFreq[i] + p);
        const pulse = 0.12 + 0.88 * wave * wave * wave;
        fireflyColors[i3] = fireflyBaseR[i] * pulse;
        fireflyColors[i3 + 1] = fireflyBaseG[i] * pulse;
        fireflyColors[i3 + 2] = fireflyBaseB[i] * pulse;
      }
      fireflyPosAttr.needsUpdate = true;
      fireflyColAttr.needsUpdate = true;
    }
  }

  function dispose(): void {
    for (const im of instancedMeshes) im.dispose();
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
    instancedMeshes.length = 0;
    geometries.length = 0;
    materials.length = 0;
    textures.length = 0;
    group.clear();
  }

  return {
    group,
    update,
    startleNear,
    setLightingMood,
    dispose,
  };
}
