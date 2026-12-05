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
  kind: 'palm' | 'shrub' | 'fern' | 'weed' | 'ivy';
  scale?: number;
}

export interface AtmosphericLifeConfig {
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  dustCount?: number; // floating interior/exterior dust motes
  pollenCount?: number; // outdoor drifting pollen/ash flecks
  mistZones?: { position: [number, number, number]; radius: number; count?: number; color?: number }[];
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
    [64, 66, 56, 0.42],
    [46, 58, 38, 0.32],
    [84, 60, 36, 0.3],
    [60, 48, 32, 0.25],
    [72, 76, 40, 0.26],
  ];

  for (const [px, py, r, alpha] of puffs) {
    const g = ctx.createRadialGradient(px, py, r * 0.08, px, py, r);
    g.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
    g.addColorStop(0.55, `rgba(242, 246, 250, ${(alpha * 0.42).toFixed(3)})`);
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
 */
function createArchedFrondGeometry(
  length: number,
  maxWidth: number,
  archHeight: number,
  droop: number,
  segments = 7
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const z = t * length;
    // Arch rises quickly then droops smoothly toward tip
    const y = Math.sin(t * Math.PI * 0.85) * archHeight - t * t * droop;
    // Tapered organic width profile (narrow base, broad middle, pointed tip)
    const widthProfile = Math.sin(Math.pow(t, 0.65) * Math.PI);
    const halfW = maxWidth * 0.5 * widthProfile;
    // Slight V-fold along midrib for 3D catch-light depth
    const foldDrop = halfW * 0.22;

    // Left edge, center midrib, right edge
    positions.push(-halfW, y - foldDrop, z);
    positions.push(0, y, z);
    positions.push(halfW, y - foldDrop, z);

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
  const segments = 4;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const y = t * height;
    const z = t * t * bend;
    const halfW = width * 0.5 * (1 - t * 0.88);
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

/** Tapered organic diamond leaf geometry for shrubs & ivy */
function createLeafCardGeometry(length: number, width: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const positions = new Float32Array([
    0, 0, 0,
    -hw, 0.015, length * 0.38,
    0, 0.032, length * 0.45,
    hw, 0.015, length * 0.38,
    0, -0.02, length,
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
}

export function createAtmosphericLife(config: AtmosphericLifeConfig): AtmosphericLifeSystem {
  const group = new THREE.Group();
  group.name = 'AtmosphericLife';

  const rng = makeRng(0x5a7f91c3);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const textures: THREE.Texture[] = [];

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
    const palmFrondGeo = trackGeo(createArchedFrondGeometry(2.35, 0.72, 0.68, 0.72, 8));
    const fernFrondGeo = trackGeo(createArchedFrondGeometry(0.72, 0.24, 0.28, 0.24, 6));
    const shrubLeafGeo = trackGeo(createLeafCardGeometry(0.46, 0.28));
    const ivyLeafGeo = trackGeo(createLeafCardGeometry(0.24, 0.19));
    const weedBladeGeo = trackGeo(createWeedBladeGeometry(0.38, 0.045, 0.14));
    const trunkSegGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.2, 0.78, 7));
    const stemGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.028, 0.34, 5));
    const vineStemGeo = trackGeo(new THREE.CylinderGeometry(0.012, 0.01, 1.15, 4));

    // Shared organic foliage materials
    const palmBarkMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x5c4b3b, roughness: 0.94 })
    );
    const palmFrondMatA = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2d4a26,
        roughness: 0.76,
        side: THREE.DoubleSide,
      })
    );
    const palmFrondMatB = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b5c2f,
        roughness: 0.72,
        side: THREE.DoubleSide,
      })
    );
    const shrubMatA = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x2a4124,
        roughness: 0.82,
        side: THREE.DoubleSide,
      })
    );
    const shrubMatB = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3c5830,
        roughness: 0.78,
        side: THREE.DoubleSide,
      })
    );
    const fernMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x35592b,
        roughness: 0.72,
        side: THREE.DoubleSide,
      })
    );
    const weedMatA = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b562d,
        roughness: 0.88,
        side: THREE.DoubleSide,
      })
    );
    const weedMatB = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x676938,
        roughness: 0.9,
        side: THREE.DoubleSide,
      })
    );
    const ivyMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x243e21,
        roughness: 0.74,
        side: THREE.DoubleSide,
      })
    );
    const woodyStemMat = trackMat(
      new THREE.MeshStandardMaterial({ color: 0x443629, roughness: 0.92 })
    );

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
          });
        }
      } else if (item.kind === 'shrub') {
        const canopy = new THREE.Group();
        root.add(canopy);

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
          const leaf = new THREE.Mesh(shrubLeafGeo, l % 2 === 0 ? shrubMatA : shrubMatB);
          leaf.position.set(
            Math.cos(a) * (0.06 + tier * 0.03),
            0.16 + tier * 0.16 + rng() * 0.06,
            Math.sin(a) * (0.06 + tier * 0.03)
          );
          leaf.rotation.order = 'YXZ';
          leaf.rotation.y = a;
          leaf.rotation.x = tier === 0 ? 0.18 + rng() * 0.2 : tier === 1 ? -0.22 + rng() * 0.25 : -0.65 + rng() * 0.2;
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
          ampZ: 0.065,
          freq: 1.45 + rng() * 0.35,
        });
      } else if (item.kind === 'fern') {
        const rosette = new THREE.Group();
        root.add(rosette);

        const frondCount = 13;
        for (let f = 0; f < frondCount; f++) {
          const inner = f >= 8;
          const a = (f / (inner ? 5 : 8)) * Math.PI * 2 + (rng() - 0.5) * 0.28;
          const frond = new THREE.Mesh(fernFrondGeo, fernMat);
          frond.rotation.order = 'YXZ';
          frond.rotation.y = a;
          frond.rotation.x = inner ? -0.58 - rng() * 0.18 : -0.15 + rng() * 0.2;
          const fs = inner ? 0.68 + rng() * 0.16 : 0.88 + rng() * 0.24;
          frond.scale.setScalar(fs);
          frond.castShadow = true;
          rosette.add(frond);
        }

        swayEntries.push({
          node: rosette,
          baseRotX: 0,
          baseRotZ: 0,
          worldX: fx,
          worldZ: fz,
          phase: rng() * Math.PI * 2,
          ampX: 0.05,
          ampZ: 0.055,
          freq: 1.65 + rng() * 0.4,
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
          });
        }
      }
    }
  }

  // ==========================================================================
  // Mood state
  // ==========================================================================
  let mothSpeedScale = 1.0;

  function setLightingMood(preset: LightingPreset): void {
    if (preset === 'night_raid') {
      if (dustMat) dustMat.opacity = 0.24;
      if (pollenMat) pollenMat.opacity = 0.16;
      for (const m of mistMaterials) m.opacity = 0.16;
      mothSpeedScale = 1.35;
      for (const mm of mothMaterials) {
        mm.opacity = 0.92;
        mm.emissiveIntensity = 0.48;
      }
    } else if (preset === 'harsh_sun') {
      if (dustMat) dustMat.opacity = 0.44;
      if (pollenMat) pollenMat.opacity = 0.42;
      for (const m of mistMaterials) m.opacity = 0.075;
      mothSpeedScale = 0.42;
      for (const mm of mothMaterials) {
        mm.opacity = 0.42;
        mm.emissiveIntensity = 0.05;
      }
    } else {
      // overcast_cqb
      if (dustMat) dustMat.opacity = 0.33;
      if (pollenMat) pollenMat.opacity = 0.3;
      for (const m of mistMaterials) m.opacity = 0.13;
      mothSpeedScale = 0.85;
      for (const mm of mothMaterials) {
        mm.opacity = 0.76;
        mm.emissiveIntensity = 0.22;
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
  // Per-frame Update (strictly zero allocations)
  // ==========================================================================
  function update(dt: number, elapsed: number): void {
    const safeDt = Math.min(dt, 0.05);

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

        let x = pollenPositions[i3] + (0.28 * dr + Math.sin(elapsed * 0.6 + p) * 0.14) * safeDt;
        let y = pollenPositions[i3 + 1] + Math.sin(elapsed * 0.85 + p * 1.7) * 0.09 * safeDt;
        let z = pollenPositions[i3 + 2] + (0.15 * dr + Math.cos(elapsed * 0.52 + p) * 0.12) * safeDt;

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

    // 3. Low-lying mist wisps
    for (let i = 0; i < mistEntries.length; i++) {
      const m = mistEntries[i];
      const ang = m.phase + elapsed * m.speed;
      m.sprite.position.set(
        m.cx + Math.cos(ang) * m.orbitR,
        m.cy + m.heightOffset + Math.sin(elapsed * 0.35 + m.phase) * 0.14,
        m.cz + Math.sin(ang * 0.85) * m.orbitR
      );
      const breathe = 1.0 + Math.sin(elapsed * 0.28 + m.phase) * 0.12;
      m.sprite.scale.set(m.baseScale * 1.45 * breathe, m.baseScale * 0.72 * breathe, 1);
    }

    // 4. Moths orbiting lamp anchors with wing-beat oscillation
    const mTime = elapsed * mothSpeedScale;
    for (let i = 0; i < mothEntries.length; i++) {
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

      const flap = Math.sin(elapsed * m.wingFreq + m.phase) * 0.92;
      m.leftWing.rotation.z = -flap;
      m.rightWing.rotation.z = flap;
    }

    // 5. Urban birds (perched pecking, takeoff, circling overhead, landing)
    for (let i = 0; i < birdEntries.length; i++) {
      const b = birdEntries[i];
      b.stateTimer += safeDt;

      if (b.state === 'perched') {
        const peckWave = Math.sin(elapsed * 2.6 + b.peckPhase);
        const peckDip = peckWave > 0.72 ? (peckWave - 0.72) * 2.6 : 0;
        b.headGroup.rotation.x = peckDip;
        b.bodyGroup.rotation.x = peckDip * 0.25;
        b.bodyGroup.rotation.z = 0;
        b.root.rotation.y = b.yaw + Math.sin(elapsed * 0.45 + b.peckPhase) * 0.35;

        // Folded wing pose
        b.leftWingPivot.rotation.set(0.15, 0.35, -1.15);
        b.rightWingPivot.rotation.set(0.15, -0.35, 1.15);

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
        }
      }
    }

    // 6. Scurrying ground rats
    for (let i = 0; i < ratEntries.length; i++) {
      const r = ratEntries[i];
      if (r.boostTimer > 0) {
        r.boostTimer = Math.max(0, r.boostTimer - safeDt);
      }

      if (r.state === 'pausing') {
        r.pauseTimer -= safeDt;
        // Subtle idle nose/tail twitch
        r.tailBase.rotation.y = Math.sin(elapsed * 4.2 + r.phase) * 0.14;
        r.tailTip.rotation.y = Math.sin(elapsed * 5.8 + r.phase) * 0.2;
        r.bodyGroup.position.y = 0.045;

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
        r.tailBase.rotation.y = Math.sin(scurry * 0.7) * 0.38;
        r.tailTip.rotation.y = Math.sin(scurry * 0.7 - 0.8) * 0.52;
      }
    }

    // 7. Continuous organic wind sway on foliage
    for (let i = 0; i < swayEntries.length; i++) {
      const s = swayEntries[i];
      const spatial = s.worldX * 0.14 + s.worldZ * 0.11;
      const gust =
        Math.sin(elapsed * s.freq + spatial + s.phase) * 0.7 +
        Math.sin(elapsed * (s.freq * 2.15) + s.phase * 1.6) * 0.3;
      const cross = Math.cos(elapsed * (s.freq * 0.85) + spatial + s.phase) * 0.75;

      s.node.rotation.x = s.baseRotX + gust * s.ampX;
      s.node.rotation.z = s.baseRotZ + cross * s.ampZ;
    }
  }

  function dispose(): void {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
    for (const t of textures) t.dispose();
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
