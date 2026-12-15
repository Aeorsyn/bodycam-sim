import * as THREE from 'three';
import type { ColliderBox } from '../types/bodycam';
import type {
  CollapseEvent,
  DamageEvent,
  DestructibleBuildingRef,
  DestructiblePanelDef,
  DestructiblePanelMaterial,
  MinimapBuildingInfo,
} from '../types/battlefield';

// ============================================================================
// Public Callback & Summary Interfaces
// ============================================================================

export interface BuildingDestructionCallbacks {
  onDamage?: (ev: DamageEvent) => void;
  onCollapse?: (ev: CollapseEvent) => void;
  onCameraShake?: (intensity: number, origin: THREE.Vector3) => void;
  onScorePopup?: (
    label: string,
    points: number,
    accent?: 'neutral' | 'kill' | 'headshot' | 'objective' | 'destruction'
  ) => void;
  onDebrisDamage?: (origin: THREE.Vector3, radius: number, damage: number) => void;
}

export interface IntactCounts {
  buildingsIntact: number;
  buildingsTotal: number;
  panelsIntact: number;
  panelsTotal: number;
}

export interface DestroyedCounts {
  panelsDestroyed: number;
  panelsTotal: number;
  buildingsCollapsed: number;
  buildingsTotal: number;
}

// ============================================================================
// Internal Data Structures
// ============================================================================

interface PanelState {
  def: DestructiblePanelDef;
  building: BuildingState;
  mesh: THREE.Mesh;
  ownedMesh: boolean;
  collider: ColliderBox | null;
  worldBox: THREE.Box3;
  centerWorld: THREE.Vector3;
  hp: number;
  maxHp: number;
  damageStage: 0 | 1 | 2 | 3; // 0=intact, 1=cracked, 2=heavy, 3=destroyed
  destroyed: boolean;
  isLoadBearing: boolean;
  materialCloned: boolean;
  activeMat: THREE.MeshStandardMaterial | null;
}

interface FallingPiece {
  obj: THREE.Object3D;
  origX: number;
  origY: number;
  origZ: number;
  origRotX: number;
  origRotZ: number;
  floor: number;
  delay: number;
  fallTime: number;
  velY: number;
  velX: number;
  velZ: number;
  tiltDirX: number;
  tiltDirZ: number;
  tiltRate: number;
  hitGround: boolean;
  targetFloorY: number;
  nextImpactY: number;
}

interface BuildingState {
  index: number;
  ref: DestructibleBuildingRef;
  panels: PanelState[];
  panelsByFloor: Map<number, PanelState[]>;
  loadBearingByFloor: Map<number, PanelState[]>;
  totalPanelMaxHp: number;
  remnantMeshes: THREE.Object3D[];
  remnantColliders: ColliderBox[];
  rubbleMeshes: THREE.Object3D[];
  rubbleColliders: ColliderBox[];
  collapseState: 'intact' | 'groan' | 'falling' | 'settled';
  collapseTimer: number;
  collapseStartFloor: number;
  collapseDuration: number;
  rubbleHeight: number;
  fallingPieces: FallingPiece[];
  dustBurstTimer: number;
  impactBurstCooldown: number;
  // Weighted centroid of structural damage for realistic asymmetric collapse lean
  damageSumX: number;
  damageSumZ: number;
  damageWeight: number;
  tiltBiasX: number;
  tiltBiasZ: number;
}

// ============================================================================
// Real-World Physics & Material Constants
// ============================================================================

const GRAVITY = 9.81; // Real-world gravitational acceleration (m/s^2)

const MATERIAL_INDEX: Record<DestructiblePanelMaterial, number> = {
  drywall: 0,
  brick: 1,
  concrete: 2,
  glass: 3,
  steel_beam: 4,
};

interface DebrisPhysicsProps {
  airDrag: number;        // Quadratic aerodynamic drag coefficient (1/m)
  restitution: number;    // Coefficient of restitution on concrete/asphalt impact
  impactFriction: number; // Tangential velocity retention on bounce
  slideFriction: number;  // Ground sliding deceleration rate (1/s)
  angDamping: number;     // Angular velocity retention on impact
  airAngDrag: number;     // Aerodynamic tumbling damping in flight (1/s)
}

// Indexed by MATERIAL_INDEX (0=drywall, 1=brick, 2=concrete, 3=glass, 4=steel_beam)
const DEBRIS_PHYSICS: readonly DebrisPhysicsProps[] = [
  // 0: drywall / plaster — light, high air drag, crumbles with minimal bounce
  { airDrag: 0.16, restitution: 0.11, impactFriction: 0.36, slideFriction: 7.5, angDamping: 0.42, airAngDrag: 0.85 },
  // 1: brick — medium-heavy masonry, crisp tumble into grounded piles
  { airDrag: 0.065, restitution: 0.23, impactFriction: 0.48, slideFriction: 5.8, angDamping: 0.56, airAngDrag: 0.38 },
  // 2: concrete — heavy chunk, low restitution ~0.18, high ground friction
  { airDrag: 0.045, restitution: 0.18, impactFriction: 0.42, slideFriction: 6.6, angDamping: 0.46, airAngDrag: 0.32 },
  // 3: glass — thin flat shard, brisk scatter, high flat-plate air drag
  { airDrag: 0.19, restitution: 0.22, impactFriction: 0.56, slideFriction: 4.6, angDamping: 0.54, airAngDrag: 0.55 },
  // 4: steel_beam — dense steel fragment, low drag, metallic clatter
  { airDrag: 0.028, restitution: 0.28, impactFriction: 0.58, slideFriction: 4.2, angDamping: 0.62, airAngDrag: 0.22 },
];

const BULLET_MULT: Record<DestructiblePanelMaterial, number> = {
  glass: 3.8,
  drywall: 1.35,
  brick: 0.85,
  concrete: 0.45,
  steel_beam: 0.2,
};

const EXPLOSIVE_MULT: Record<DestructiblePanelMaterial, number> = {
  glass: 4.5,
  drywall: 2.2,
  brick: 1.5,
  concrete: 1.45,
  steel_beam: 1.25,
};

const SOURCE_EXPLOSIVE_SCALE: Record<DamageEvent['source'], number> = {
  bullet: 1.0,
  frag: 1.0,
  c4: 1.55,
  rpg: 1.45,
  collapse: 2.0,
};

const MATERIAL_DEBRIS_HEX: Record<DestructiblePanelMaterial, number> = {
  drywall: 0xd0cbc0,
  brick: 0x94483a,
  concrete: 0x7e8280,
  glass: 0xb2e8f2,
  steel_beam: 0x4b535b,
};

const MATERIAL_SPALL_HEX: Record<DestructiblePanelMaterial, number> = {
  drywall: 0xd8d3c9,   // Exposed chalky gypsum core
  brick: 0x7a382c,     // Raw fractured terracotta brick interior
  concrete: 0x939692,  // Freshly fractured pale grey concrete aggregate
  glass: 0xaadce8,
  steel_beam: 0x5c646c,
};

const MATERIAL_DUST_HEX: Record<DestructiblePanelMaterial, number> = {
  drywall: 0xe0dbd2,
  brick: 0xba8b7b,
  concrete: 0xa8aba8,
  glass: 0xd4eef5,
  steel_beam: 0x767c82,
};

const MATERIAL_BASE_HEX: Record<DestructiblePanelMaterial, number> = {
  drywall: 0xc6c1b7,
  brick: 0x8f4c3e,
  concrete: 0x848886,
  glass: 0x7ab4c8,
  steel_beam: 0x444b52,
};

const COLLAPSE_FLOOR_INTEGRITY_THRESHOLD = 0.35;
const COLLAPSE_OVERALL_INTEGRITY_THRESHOLD = 0.30;
const GROAN_PHASE_DURATION = 0.72;

// ============================================================================
// Procedural Geometry & Texture Helpers
// ============================================================================

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Watertight angular fractured concrete/masonry chunk geometry.
 * Perturbs shared vertices identically so facets stay crisp and realistic.
 */
function createFracturedChunkGeometry(radius = 0.14): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(radius, 0);
  const pos = base.attributes.position;
  const vertOffset = new Map<string, [number, number, number]>();
  const rnd = makeRng(0x51a9c3);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    let off = vertOffset.get(key);
    if (!off) {
      const mul = 0.68 + rnd() * 0.56;
      const flatY = 0.72 + rnd() * 0.35;
      off = [x * mul, y * mul * flatY, z * mul];
      vertOffset.set(key, off);
    }
    pos.setXYZ(i, off[0], off[1], off[2]);
  }

  base.computeVertexNormals();
  return base;
}

/**
 * Sharp, irregular triangular crystalline glass shard geometry (thin prism).
 * Lies flat in the XZ plane when rx = rz = 0 so settled shards rest flush on the floor.
 */
function createGlassShardGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const h = 0.005; // 10mm tempered glass half-thickness
  // Irregular sharp 4-point shard polygon in XZ
  const p0 = [-0.08, 0.0, -0.05];
  const p1 = [0.11, 0.0, -0.02];
  const p2 = [0.02, 0.0, 0.13];
  const p3 = [-0.07, 0.0, 0.05];

  const verts = new Float32Array([
    // Top face (2 triangles)
    p0[0], h, p0[2],  p2[0], h, p2[2],  p1[0], h, p1[2],
    p0[0], h, p0[2],  p3[0], h, p3[2],  p2[0], h, p2[2],
    // Bottom face (2 triangles)
    p0[0], -h, p0[2], p1[0], -h, p1[2], p2[0], -h, p2[2],
    p0[0], -h, p0[2], p2[0], -h, p2[2], p3[0], -h, p3[2],
    // Side bevels (4 edges)
    p0[0], -h, p0[2], p0[0], h, p0[2], p1[0], h, p1[2],
    p0[0], -h, p0[2], p1[0], h, p1[2], p1[0], -h, p1[2],
    p1[0], -h, p1[2], p1[0], h, p1[2], p2[0], h, p2[2],
    p1[0], -h, p1[2], p2[0], h, p2[2], p2[0], -h, p2[2],
    p2[0], -h, p2[2], p2[0], h, p2[2], p3[0], h, p3[2],
    p2[0], -h, p2[2], p3[0], h, p3[2], p3[0], -h, p3[2],
    p3[0], -h, p3[2], p3[0], h, p3[2], p0[0], h, p0[2],
    p3[0], -h, p3[2], p0[0], h, p0[2], p0[0], -h, p0[2],
  ]);

  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Realistic bent rusted steel rebar rod (~18mm diameter, ~0.85m long) oriented
 * along the X axis with a natural kink near the midpoint so settled rebar lies flat.
 */
function createBentRebarGeometry(length = 0.85, radius = 0.014, bendRad = 0.34): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(radius, radius * 0.92, length, 6, 4);
  // Orient along X axis so rx=0, rz=0 rests flat on the ground
  geo.rotateZ(Math.PI * 0.5);
  const pos = geo.attributes.position;
  const halfLen = length * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (x > 0) {
      const t = x / halfLen;
      const dx = x * Math.cos(bendRad) - y * Math.sin(bendRad);
      const dy = x * Math.sin(bendRad) + y * Math.cos(bendRad);
      const dz = z + t * t * 0.04;
      pos.setXYZ(i, dx, dy, dz);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Jagged masonry/concrete spall tooth geometry used along wall breach edges.
 */
function createSpallToothGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(0.18, 0.26, 0.24, 2, 2, 2);
  const pos = geo.attributes.position;
  const rnd = makeRng(0x31f7a1);
  const map = new Map<string, [number, number, number]>();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    let p = map.get(key);
    if (!p) {
      // Taper protruding +X tip into a jagged fracture ridge
      const tipFactor = x > 0.02 ? 0.55 + rnd() * 0.45 : 1.0;
      p = [
        x + (x > 0 ? (rnd() - 0.35) * 0.09 : 0),
        y * tipFactor + (rnd() - 0.5) * 0.05,
        z * (0.78 + rnd() * 0.26),
      ];
      map.set(key, p);
    }
    pos.setXYZ(i, p[0], p[1], p[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Irregular fractured concrete slab geometry for collapsed rubble mounds.
 */
function createFracturedSlabGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1.0, 1.0, 1.0, 3, 1, 3);
  const pos = geo.attributes.position;
  const rnd = makeRng(0x9a4d21);
  const map = new Map<string, [number, number, number]>();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    let p = map.get(key);
    if (!p) {
      const isEdge = Math.abs(x) > 0.45 || Math.abs(z) > 0.45;
      p = [
        x + (isEdge ? (rnd() - 0.5) * 0.16 : 0),
        y + (rnd() - 0.5) * 0.14,
        z + (isEdge ? (rnd() - 0.5) * 0.16 : 0),
      ];
      map.set(key, p);
    }
    pos.setXYZ(i, p[0], p[1], p[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Natural sloped rubble mound base geometry with organic rocky relief,
 * keeping the bottom perimeter flush at y = -h * 0.5 so it never hovers.
 */
function createDeformedMoundGeometry(w: number, h: number, d: number, seed: number): THREE.BufferGeometry {
  const segX = Math.max(4, Math.min(8, Math.round(w * 0.7)));
  const segZ = Math.max(4, Math.min(8, Math.round(d * 0.7)));
  const geo = new THREE.BoxGeometry(w, h, d, segX, 2, segZ);
  const pos = geo.attributes.position;
  const rnd = makeRng(seed);
  const map = new Map<string, [number, number, number]>();
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const halfD = d * 0.5;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 50)},${Math.round(y * 50)},${Math.round(z * 50)}`;
    let p = map.get(key);
    if (!p) {
      const yNorm = (y + halfH) / Math.max(0.001, h); // 0 at bottom, 1 at top
      const nx = x / Math.max(0.001, halfW);
      const nz = z / Math.max(0.001, halfD);
      const radial = Math.min(1, Math.sqrt(nx * nx + nz * nz) * 0.82);

      // Taper inward toward top like a natural angle-of-repose rubble pile
      const taper = 1.0 - yNorm * 0.18;
      const jitterXZ = yNorm > 0.05 ? (rnd() - 0.5) * 0.32 : (rnd() - 0.5) * 0.14;
      const dome = yNorm > 0.05 ? (1 - radial * radial * 0.38) * 0.18 * h : 0;
      const roughY = yNorm > 0.05 ? (rnd() - 0.42) * 0.28 * h : 0;

      p = [
        x * taper + jitterXZ,
        yNorm <= 0.05 ? -halfH : Math.max(-halfH + 0.08, y + dome + roughY),
        z * taper + jitterXZ,
      ];
      map.set(key, p);
    }
    pos.setXYZ(i, p[0], p[1], p[2]);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Multi-layered procedural progressive damage texture (256x256):
 * - Stage 1: spiderweb cracking, chipped mortar / gypsum impact halos, hairline fissures
 * - Stage 2: spalled plaster/concrete revealing brick/aggregate/rebar core, heavy soot
 */
function createCrackedOverlayTexture(
  material: DestructiblePanelMaterial,
  heavy: boolean
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const seedBase =
    material === 'brick'
      ? 0x2a1b3c
      : material === 'concrete'
        ? 0x4f3e2d
        : material === 'drywall'
          ? 0x617283
          : material === 'glass'
            ? 0x91a2b3
            : 0x334455;
  const rnd = makeRng(seedBase ^ (heavy ? 0xaa55aa : 0x112233));

  // Base surface color
  const baseHex = MATERIAL_BASE_HEX[material];
  const darken = heavy ? 0.68 : 0.86;
  const r0 = ((baseHex >> 16) & 255) * darken;
  const g0 = ((baseHex >> 8) & 255) * darken;
  const b0 = (baseHex & 255) * darken;
  ctx.fillStyle = `rgb(${Math.floor(r0)},${Math.floor(g0)},${Math.floor(b0)})`;
  ctx.fillRect(0, 0, size, size);

  // Fine surface grain & weathering
  const grainCount = heavy ? 850 : 480;
  for (let i = 0; i < grainCount; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const w = 1 + rnd() * 3.5;
    const v = Math.floor(55 + rnd() * 115);
    ctx.fillStyle = `rgba(${v},${v},${v},0.16)`;
    ctx.fillRect(x, y, w, w);
  }

  // Material-specific substrate detailing
  if (material === 'brick') {
    ctx.strokeStyle = 'rgba(48, 42, 38, 0.55)';
    ctx.lineWidth = 2;
    const rowH = 24;
    for (let y = 0; y < size; y += rowH) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
      const offset = ((y / rowH) % 2) * 24;
      for (let x = offset; x < size; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + rowH);
        ctx.stroke();
      }
    }
  } else if (material === 'concrete') {
    // Formwork seam lines & aggregate speckles
    ctx.strokeStyle = 'rgba(55, 58, 56, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, size * 0.5);
    ctx.lineTo(size, size * 0.5);
    ctx.stroke();
  }

  // Stage 2: Spalled outer skin revealing underlying core material
  if (heavy && material !== 'glass') {
    const patchCount = material === 'drywall' ? 5 : 4;
    for (let p = 0; p < patchCount; p++) {
      const cx = 28 + rnd() * (size - 56);
      const cy = 28 + rnd() * (size - 56);
      const rx = 20 + rnd() * 32;
      const ry = 16 + rnd() * 26;

      // Irregular jagged spall polygon
      ctx.save();
      ctx.beginPath();
      const verts = 11;
      for (let v = 0; v < verts; v++) {
        const ang = (v / verts) * Math.PI * 2;
        const jitter = 0.65 + rnd() * 0.55;
        const px = cx + Math.cos(ang) * rx * jitter;
        const py = cy + Math.sin(ang) * ry * jitter;
        if (v === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      // Pale chalky fracture rim around spalled area
      ctx.strokeStyle =
        material === 'drywall' ? 'rgba(235,230,220,0.85)' : 'rgba(170,168,162,0.55)';
      ctx.lineWidth = 3.5;
      ctx.stroke();

      // Core material fill
      if (material === 'drywall') {
        ctx.fillStyle = 'rgb(112, 102, 92)'; // Exposed masonry / backing behind plaster
      } else if (material === 'brick') {
        ctx.fillStyle = 'rgb(96, 42, 32)'; // Deep raw broken terracotta core
      } else if (material === 'concrete') {
        ctx.fillStyle = 'rgb(88, 90, 88)'; // Exposed aggregate core
      } else {
        ctx.fillStyle = 'rgb(42, 46, 52)'; // Buckled dark steel
      }
      ctx.fill();
      ctx.clip();

      // Exposed rusted rebar grid inside spalled concrete pockets
      if (material === 'concrete') {
        ctx.strokeStyle = 'rgba(84, 52, 38, 0.85)';
        ctx.lineWidth = 2.6;
        for (let gx = cx - rx; gx <= cx + rx; gx += 16) {
          ctx.beginPath();
          ctx.moveTo(gx, cy - ry);
          ctx.lineTo(gx + 2, cy + ry);
          ctx.stroke();
        }
        for (let gy = cy - ry; gy <= cy + ry; gy += 16) {
          ctx.beginPath();
          ctx.moveTo(cx - rx, gy);
          ctx.lineTo(cx + rx, gy - 1);
          ctx.stroke();
        }
      } else if (material === 'drywall') {
        // Exposed dark brick/block courses behind spalled plaster
        ctx.fillStyle = 'rgba(130, 68, 54, 0.68)';
        for (let by = cy - ry; by < cy + ry; by += 12) {
          for (let bx = cx - rx; bx < cx + rx; bx += 22) {
            ctx.fillRect(bx + 1, by + 1, 19, 9);
          }
        }
      }

      // Inner shadow & aggregate grit
      for (let g = 0; g < 35; g++) {
        const gx = cx + (rnd() - 0.5) * rx * 1.6;
        const gy = cy + (rnd() - 0.5) * ry * 1.6;
        const shade = Math.floor(35 + rnd() * 115);
        ctx.fillStyle = `rgba(${shade},${shade - 2},${shade - 4},0.55)`;
        ctx.fillRect(gx, gy, 2 + rnd() * 3, 2 + rnd() * 3);
      }
      ctx.restore();
    }
  }

  // Spiderweb fracture networks & impact craters
  const craterCount = material === 'glass' ? (heavy ? 5 : 2) : heavy ? 7 : 3;
  for (let c = 0; c < craterCount; c++) {
    const cx = 26 + rnd() * (size - 52);
    const cy = 26 + rnd() * (size - 52);
    const rad = (heavy ? 18 : 11) + rnd() * 16;

    // Crater / soot halo
    const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, rad * 1.45);
    if (material === 'glass') {
      grad.addColorStop(0, heavy ? 'rgba(240,252,255,0.95)' : 'rgba(225,248,255,0.85)');
      grad.addColorStop(0.5, 'rgba(195,232,244,0.35)');
      grad.addColorStop(1, 'rgba(195,232,244,0)');
    } else {
      grad.addColorStop(0, 'rgba(16,14,13,0.92)');
      grad.addColorStop(0.45, 'rgba(36,33,30,0.52)');
      grad.addColorStop(1, 'rgba(36,33,30,0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 1.45, 0, Math.PI * 2);
    ctx.fill();

    // Glass concentric stress rings
    if (material === 'glass') {
      const rings = heavy ? 5 : 3;
      ctx.strokeStyle = 'rgba(240, 252, 255, 0.85)';
      ctx.lineWidth = heavy ? 1.3 : 0.9;
      for (let rg = 1; rg <= rings; rg++) {
        const rr = rg * (heavy ? 12 : 10) + rnd() * 4;
        ctx.beginPath();
        const segs = 12;
        for (let s = 0; s <= segs; s++) {
          const a = (s / segs) * Math.PI * 2;
          const rj = rr * (0.86 + rnd() * 0.28);
          const x = cx + Math.cos(a) * rj;
          const y = cy + Math.sin(a) * rj;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    // Radiating jagged fracture branches
    const rays = (heavy ? 8 : 5) + Math.floor(rnd() * 4);
    for (let r = 0; r < rays; r++) {
      let ang = (r / rays) * Math.PI * 2 + (rnd() - 0.5) * 0.55;
      let px = cx;
      let py = cy;
      ctx.strokeStyle =
        material === 'glass' ? 'rgba(242,252,255,0.92)' : 'rgba(14,13,12,0.9)';
      ctx.lineWidth = heavy ? 2.1 : 1.3;
      ctx.beginPath();
      ctx.moveTo(px, py);
      const segs = 5 + Math.floor(rnd() * 5);
      for (let s = 0; s < segs; s++) {
        // Brick cracks tend to jog horizontally/vertically along mortar joints
        if (material === 'brick' && rnd() < 0.45) {
          ang = Math.round(ang / (Math.PI * 0.5)) * (Math.PI * 0.5) + (rnd() - 0.5) * 0.25;
        } else {
          ang += (rnd() - 0.5) * 0.72;
        }
        const step = 8 + rnd() * 15;
        px += Math.cos(ang) * step;
        py += Math.sin(ang) * step;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRubbleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const rnd = makeRng(0x77b39d);
  ctx.fillStyle = '#5d5b56';
  ctx.fillRect(0, 0, size, size);

  // Dusty pulverized concrete base mottling
  for (let i = 0; i < 40; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 16 + rnd() * 34;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const v = Math.floor(85 + rnd() * 55);
    g.addColorStop(0, `rgba(${v},${v - 2},${v - 5},0.28)`);
    g.addColorStop(1, 'rgba(90,88,84,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Crushed concrete, brick & plaster fragments
  for (let i = 0; i < 780; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const w = 3 + rnd() * 15;
    const h = 3 + rnd() * 12;
    const pick = rnd();
    if (pick < 0.22) {
      const shade = Math.floor(92 + rnd() * 50);
      ctx.fillStyle = `rgb(${shade},${Math.floor(shade * 0.5)},${Math.floor(shade * 0.42)})`;
    } else if (pick < 0.78) {
      const shade = Math.floor(72 + rnd() * 82);
      ctx.fillStyle = `rgb(${shade},${shade - 2},${shade - 4})`;
    } else if (pick < 0.88) {
      // Pale gypsum plaster chunk
      const shade = Math.floor(165 + rnd() * 45);
      ctx.fillStyle = `rgb(${shade},${shade - 3},${shade - 8})`;
    } else {
      const shade = Math.floor(20 + rnd() * 26);
      ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    }
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rnd() * Math.PI);
    ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Volumetric-feel soft billowy dust/smoke sprite texture (256x256).
 * Layered radial cloud lobes that fade strictly to alpha = 0 well inside the border.
 */
function createDustPuffTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const rnd = makeRng(0x6d92c4);
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Build organic billowy cloud from overlapping soft radial puffs
  const lobes = 26;
  for (let i = 0; i < lobes; i++) {
    const angle = rnd() * Math.PI * 2;
    const dist = Math.pow(rnd(), 0.7) * size * 0.23;
    const lx = cx + Math.cos(angle) * dist;
    const ly = cy + Math.sin(angle) * dist;
    const rad = size * (0.14 + rnd() * 0.14);
    // Subtle internal self-shadowing: upper lobes slightly brighter
    const lum = Math.floor(205 + ((cy - ly) / (size * 0.5)) * 32 + (rnd() - 0.5) * 20);
    const clampedLum = Math.max(150, Math.min(252, lum));
    const peakAlpha = 0.12 + rnd() * 0.14;

    const grad = ctx.createRadialGradient(lx, ly, rad * 0.08, lx, ly, rad);
    grad.addColorStop(0, `rgba(${clampedLum},${clampedLum - 2},${clampedLum - 5},${peakAlpha})`);
    grad.addColorStop(0.55, `rgba(${clampedLum - 12},${clampedLum - 14},${clampedLum - 16},${peakAlpha * 0.52})`);
    grad.addColorStop(1, `rgba(${clampedLum - 20},${clampedLum - 22},${clampedLum - 24},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(lx, ly, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  // Soft circular edge mask to guarantee zero visible quad seams
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(cx, cy, size * 0.14, cx, cy, size * 0.48);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.68, 'rgba(255,255,255,0.82)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Irregular dark blast scorch & soot decal texture with radial char streaks.
 */
function createBlastScorchTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const rnd = makeRng(0x1f82e3);
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Core soot gradient
  const baseGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, size * 0.46);
  baseGrad.addColorStop(0, 'rgba(12, 11, 10, 0.88)');
  baseGrad.addColorStop(0.42, 'rgba(24, 21, 19, 0.58)');
  baseGrad.addColorStop(0.75, 'rgba(42, 37, 34, 0.2)');
  baseGrad.addColorStop(1, 'rgba(42, 37, 34, 0)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Irregular radial blast soot streaks
  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2 + (rnd() - 0.5) * 0.25;
    const len = size * (0.24 + rnd() * 0.22);
    ctx.strokeStyle = `rgba(18, 16, 15, ${0.18 + rnd() * 0.26})`;
    ctx.lineWidth = 2 + rnd() * 5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * len, cy + Math.sin(ang) * len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Soft ground plaster/masonry dust scatter skirt texture for breach bases & rubble perimeters.
 */
function createDustSkirtTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, size, size);
  const rnd = makeRng(0x8842aa);
  const cx = size * 0.5;
  const cy = size * 0.5;

  const grad = ctx.createRadialGradient(cx, cy, 6, cx, cy, size * 0.47);
  grad.addColorStop(0, 'rgba(150, 146, 138, 0.72)');
  grad.addColorStop(0.55, 'rgba(138, 134, 126, 0.42)');
  grad.addColorStop(1, 'rgba(138, 134, 126, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Fine scattered grit & plaster chips
  for (let i = 0; i < 220; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.pow(rnd(), 0.75) * size * 0.44;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    const v = Math.floor(95 + rnd() * 95);
    ctx.fillStyle = `rgba(${v},${v - 3},${v - 6},${0.35 + rnd() * 0.45})`;
    ctx.fillRect(x, y, 1.5 + rnd() * 3.5, 1.5 + rnd() * 3);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ============================================================================
// BuildingDestructionSystem
// ============================================================================

export class BuildingDestructionSystem {
  public readonly group: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly levelColliders: ColliderBox[];
  private readonly shootableMeshes: THREE.Object3D[];
  private readonly callbacks: BuildingDestructionCallbacks;

  private readonly buildings: BuildingState[] = [];
  private readonly buildingById = new Map<string, BuildingState>();
  private readonly panelByMesh = new Map<THREE.Object3D, PanelState>();
  private readonly panelById = new Map<string, PanelState>();

  private readonly ownedGeos: THREE.BufferGeometry[] = [];
  private readonly ownedMats: THREE.Material[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];

  private readonly crackedTextures: Record<
    DestructiblePanelMaterial,
    { stage1: THREE.CanvasTexture | null; stage2: THREE.CanvasTexture | null }
  >;
  private readonly rubbleMat: THREE.MeshStandardMaterial;
  private readonly slabMat: THREE.MeshStandardMaterial;
  private readonly rebarMat: THREE.MeshStandardMaterial;
  private readonly scorchMat: THREE.MeshBasicMaterial;
  private readonly dustSkirtMat: THREE.MeshBasicMaterial;
  private readonly stubMatByMaterial: Record<DestructiblePanelMaterial, THREE.MeshStandardMaterial>;
  private readonly spallMatByMaterial: Record<DestructiblePanelMaterial, THREE.MeshStandardMaterial>;

  // Shared geometries for breach & rubble dressings
  private readonly spallToothGeo: THREE.BufferGeometry;
  private readonly breachRebarGeo: THREE.BufferGeometry;
  private readonly fracturedSlabGeo: THREE.BufferGeometry;
  private readonly decalPlaneGeo: THREE.BufferGeometry;
  private readonly chunkScatterGeo: THREE.BufferGeometry;

  // InstancedMesh particle pools (zero per-frame allocations)
  private static readonly DEBRIS_CAP = 512;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisActive = new Uint8Array(BuildingDestructionSystem.DEBRIS_CAP);
  private readonly debrisSettled = new Uint8Array(BuildingDestructionSystem.DEBRIS_CAP);
  private readonly debrisMatIdx = new Uint8Array(BuildingDestructionSystem.DEBRIS_CAP);
  private readonly debrisBldgIdx = new Int16Array(BuildingDestructionSystem.DEBRIS_CAP);
  private readonly debrisPos = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP * 3);
  private readonly debrisVel = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP * 3);
  private readonly debrisRot = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP * 3);
  private readonly debrisRotVel = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP * 3);
  private readonly debrisScale = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP * 3);
  private readonly debrisHalfH = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP);
  private readonly debrisLife = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP);
  private readonly debrisMaxLife = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP);
  private readonly debrisFloorY = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP);
  private readonly debrisGroundY = new Float32Array(BuildingDestructionSystem.DEBRIS_CAP);
  private debrisCursor = 0;

  private static readonly GLASS_CAP = 256;
  private readonly glassMesh: THREE.InstancedMesh;
  private readonly glassActive = new Uint8Array(BuildingDestructionSystem.GLASS_CAP);
  private readonly glassSettled = new Uint8Array(BuildingDestructionSystem.GLASS_CAP);
  private readonly glassBldgIdx = new Int16Array(BuildingDestructionSystem.GLASS_CAP);
  private readonly glassPos = new Float32Array(BuildingDestructionSystem.GLASS_CAP * 3);
  private readonly glassVel = new Float32Array(BuildingDestructionSystem.GLASS_CAP * 3);
  private readonly glassRot = new Float32Array(BuildingDestructionSystem.GLASS_CAP * 3);
  private readonly glassRotVel = new Float32Array(BuildingDestructionSystem.GLASS_CAP * 3);
  private readonly glassScale = new Float32Array(BuildingDestructionSystem.GLASS_CAP * 3);
  private readonly glassLife = new Float32Array(BuildingDestructionSystem.GLASS_CAP);
  private readonly glassMaxLife = new Float32Array(BuildingDestructionSystem.GLASS_CAP);
  private readonly glassFloorY = new Float32Array(BuildingDestructionSystem.GLASS_CAP);
  private readonly glassGroundY = new Float32Array(BuildingDestructionSystem.GLASS_CAP);
  private glassCursor = 0;

  private static readonly DUST_CAP = 384;
  private readonly dustMesh: THREE.InstancedMesh;
  private readonly dustParamsAttr: THREE.InstancedBufferAttribute;
  private readonly dustParams = new Float32Array(BuildingDestructionSystem.DUST_CAP * 2); // [opacity, rot]
  private readonly dustActive = new Uint8Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustPos = new Float32Array(BuildingDestructionSystem.DUST_CAP * 3);
  private readonly dustVel = new Float32Array(BuildingDestructionSystem.DUST_CAP * 3);
  private readonly dustStartScale = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustEndScale = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustPeakOpacity = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustSpinVel = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustDrag = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustBuoyancy = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustFloorY = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustLife = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private readonly dustMaxLife = new Float32Array(BuildingDestructionSystem.DUST_CAP);
  private dustCursor = 0;

  private static readonly REBAR_CAP = 96;
  private readonly rebarMesh: THREE.InstancedMesh;
  private readonly rebarActive = new Uint8Array(BuildingDestructionSystem.REBAR_CAP);
  private readonly rebarSettled = new Uint8Array(BuildingDestructionSystem.REBAR_CAP);
  private readonly rebarBldgIdx = new Int16Array(BuildingDestructionSystem.REBAR_CAP);
  private readonly rebarPos = new Float32Array(BuildingDestructionSystem.REBAR_CAP * 3);
  private readonly rebarVel = new Float32Array(BuildingDestructionSystem.REBAR_CAP * 3);
  private readonly rebarRot = new Float32Array(BuildingDestructionSystem.REBAR_CAP * 3);
  private readonly rebarRotVel = new Float32Array(BuildingDestructionSystem.REBAR_CAP * 3);
  private readonly rebarScale = new Float32Array(BuildingDestructionSystem.REBAR_CAP);
  private readonly rebarLife = new Float32Array(BuildingDestructionSystem.REBAR_CAP);
  private readonly rebarMaxLife = new Float32Array(BuildingDestructionSystem.REBAR_CAP);
  private readonly rebarFloorY = new Float32Array(BuildingDestructionSystem.REBAR_CAP);
  private readonly rebarGroundY = new Float32Array(BuildingDestructionSystem.REBAR_CAP);
  private rebarCursor = 0;

  // Scratch objects (reused every frame, zero allocations)
  private readonly _vecA = new THREE.Vector3();
  private readonly _vecB = new THREE.Vector3();
  private readonly _vecC = new THREE.Vector3();
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _zeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly _quat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler();
  private readonly _scaleVec = new THREE.Vector3();
  private readonly _color = new THREE.Color();

  private panelsTotalCount = 0;
  private panelsDestroyedCount = 0;
  private buildingsCollapsedCount = 0;
  private disposed = false;

  constructor(
    scene: THREE.Scene,
    buildings: DestructibleBuildingRef[],
    levelColliders: ColliderBox[],
    shootableMeshes: THREE.Object3D[],
    callbacks: BuildingDestructionCallbacks = {}
  ) {
    this.scene = scene;
    this.levelColliders = levelColliders;
    this.shootableMeshes = shootableMeshes;
    this.callbacks = callbacks;

    this.group = new THREE.Group();
    this.group.name = 'BuildingDestructionSystem';
    this.scene.add(this.group);

    // Procedural cracked textures & breach materials
    const mats: DestructiblePanelMaterial[] = [
      'drywall',
      'brick',
      'concrete',
      'glass',
      'steel_beam',
    ];
    this.crackedTextures = {} as Record<
      DestructiblePanelMaterial,
      { stage1: THREE.CanvasTexture | null; stage2: THREE.CanvasTexture | null }
    >;
    this.stubMatByMaterial = {} as Record<DestructiblePanelMaterial, THREE.MeshStandardMaterial>;
    this.spallMatByMaterial = {} as Record<DestructiblePanelMaterial, THREE.MeshStandardMaterial>;

    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      const t1 = createCrackedOverlayTexture(m, false);
      const t2 = createCrackedOverlayTexture(m, true);
      if (t1) this.ownedTextures.push(t1);
      if (t2) this.ownedTextures.push(t2);
      this.crackedTextures[m] = { stage1: t1, stage2: t2 };

      const stubMat = new THREE.MeshStandardMaterial({
        map: t2 ?? undefined,
        bumpMap: t2 ?? undefined,
        bumpScale: m === 'steel_beam' ? 0.018 : 0.035,
        color: MATERIAL_BASE_HEX[m],
        roughness: m === 'steel_beam' ? 0.55 : 0.92,
        metalness: m === 'steel_beam' ? 0.72 : 0.05,
      });
      this.ownedMats.push(stubMat);
      this.stubMatByMaterial[m] = stubMat;

      const spallMat = new THREE.MeshStandardMaterial({
        color: MATERIAL_SPALL_HEX[m],
        roughness: m === 'steel_beam' ? 0.48 : 0.96,
        metalness: m === 'steel_beam' ? 0.76 : 0.03,
        flatShading: true,
      });
      this.ownedMats.push(spallMat);
      this.spallMatByMaterial[m] = spallMat;
    }

    const rubbleTex = createRubbleTexture();
    if (rubbleTex) this.ownedTextures.push(rubbleTex);
    this.rubbleMat = new THREE.MeshStandardMaterial({
      map: rubbleTex ?? undefined,
      bumpMap: rubbleTex ?? undefined,
      bumpScale: 0.06,
      color: 0x7b7872,
      roughness: 0.96,
      metalness: 0.04,
      flatShading: true,
    });
    this.ownedMats.push(this.rubbleMat);

    this.slabMat = new THREE.MeshStandardMaterial({
      map: this.crackedTextures.concrete.stage2 ?? rubbleTex ?? undefined,
      bumpMap: rubbleTex ?? undefined,
      bumpScale: 0.04,
      color: 0x8c8d89,
      roughness: 0.92,
      metalness: 0.05,
      flatShading: true,
    });
    this.ownedMats.push(this.slabMat);

    // Rusted oxidized steel rebar material
    this.rebarMat = new THREE.MeshStandardMaterial({
      color: 0x5c3626,
      roughness: 0.74,
      metalness: 0.68,
    });
    this.ownedMats.push(this.rebarMat);

    const scorchTex = createBlastScorchTexture();
    if (scorchTex) this.ownedTextures.push(scorchTex);
    this.scorchMat = new THREE.MeshBasicMaterial({
      map: scorchTex ?? undefined,
      color: 0x181615,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
    });
    this.ownedMats.push(this.scorchMat);

    const skirtTex = createDustSkirtTexture();
    if (skirtTex) this.ownedTextures.push(skirtTex);
    this.dustSkirtMat = new THREE.MeshBasicMaterial({
      map: skirtTex ?? undefined,
      color: 0xb8b3a8,
      transparent: true,
      opacity: 0.76,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.ownedMats.push(this.dustSkirtMat);

    // Shared dressing geometries
    this.spallToothGeo = createSpallToothGeometry();
    this.breachRebarGeo = createBentRebarGeometry(0.46, 0.012, 0.36);
    this.fracturedSlabGeo = createFracturedSlabGeometry();
    this.decalPlaneGeo = new THREE.PlaneGeometry(1, 1);
    this.chunkScatterGeo = createFracturedChunkGeometry(0.11);
    this.ownedGeos.push(
      this.spallToothGeo,
      this.breachRebarGeo,
      this.fracturedSlabGeo,
      this.decalPlaneGeo,
      this.chunkScatterGeo
    );

    // 1. Fractured masonry / concrete debris pool
    const debrisGeo = createFracturedChunkGeometry(0.14);
    const debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.05,
      flatShading: true,
    });
    this.ownedGeos.push(debrisGeo);
    this.ownedMats.push(debrisMat);
    this.debrisMesh = new THREE.InstancedMesh(
      debrisGeo,
      debrisMat,
      BuildingDestructionSystem.DEBRIS_CAP
    );
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.initPoolMatrices(this.debrisMesh, BuildingDestructionSystem.DEBRIS_CAP, 0x888888);
    this.debrisBldgIdx.fill(-1);
    this.group.add(this.debrisMesh);

    // 2. Crystalline glass shards pool with crisp specular glint
    const glassGeo = createGlassShardGeometry();
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0xdaf6ff,
      roughness: 0.05,
      metalness: 0.32,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    this.ownedGeos.push(glassGeo);
    this.ownedMats.push(glassMat);
    this.glassMesh = new THREE.InstancedMesh(
      glassGeo,
      glassMat,
      BuildingDestructionSystem.GLASS_CAP
    );
    this.glassMesh.frustumCulled = false;
    this.glassMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.initPoolMatrices(this.glassMesh, BuildingDestructionSystem.GLASS_CAP, 0xd0f4ff);
    this.glassBldgIdx.fill(-1);
    this.group.add(this.glassMesh);

    // 3. Volumetric-feel pyroclastic dust plumes (GPU camera-facing soft radial billboards)
    const dustTex = createDustPuffTexture();
    if (dustTex) this.ownedTextures.push(dustTex);
    const dustGeo = new THREE.PlaneGeometry(1, 1);
    this.dustParamsAttr = new THREE.InstancedBufferAttribute(this.dustParams, 2);
    this.dustParamsAttr.setUsage(THREE.DynamicDrawUsage);
    dustGeo.setAttribute('aDustParams', this.dustParamsAttr);

    const dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: dustTex },
      },
      vertexShader: /* glsl */ `
        attribute vec2 aDustParams;
        varying vec2 vUv;
        varying float vOpacity;
        varying vec3 vColor;

        void main() {
          vUv = uv;
          vOpacity = aDustParams.x;
          #ifdef USE_INSTANCING_COLOR
            vColor = instanceColor;
          #else
            vColor = vec3(0.76, 0.74, 0.70);
          #endif

          #ifdef USE_INSTANCING
            vec3 instPos = instanceMatrix[3].xyz;
            float scaleX = length(instanceMatrix[0].xyz);
            float scaleY = length(instanceMatrix[1].xyz);
          #else
            vec3 instPos = vec3(0.0);
            float scaleX = 1.0;
            float scaleY = 1.0;
          #endif

          float c = cos(aDustParams.y);
          float s = sin(aDustParams.y);
          vec2 rotPos = vec2(
            position.x * c - position.y * s,
            position.x * s + position.y * c
          );

          vec4 mvCenter = modelViewMatrix * vec4(instPos, 1.0);
          mvCenter.xy += rotPos * vec2(scaleX, scaleY);
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        varying float vOpacity;
        varying vec3 vColor;

        void main() {
          vec4 tex = texture2D(uMap, vUv);
          float alpha = tex.a * vOpacity;
          if (alpha < 0.008) discard;
          // Volumetric-feel hemisphere shading: sunlit upper crown, cooler shadowed base
          float hemi = mix(0.68, 1.14, clamp(vUv.y, 0.0, 1.0));
          vec3 col = vColor * tex.rgb * hemi;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.90));
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.ownedGeos.push(dustGeo);
    this.ownedMats.push(dustMat);
    this.dustMesh = new THREE.InstancedMesh(
      dustGeo,
      dustMat,
      BuildingDestructionSystem.DUST_CAP
    );
    this.dustMesh.frustumCulled = false;
    this.dustMesh.renderOrder = 2;
    this.dustMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.initPoolMatrices(this.dustMesh, BuildingDestructionSystem.DUST_CAP, 0xc8c4bc);
    this.group.add(this.dustMesh);

    // 4. Bent rusted steel rebar pool
    const rebarGeo = createBentRebarGeometry(0.85, 0.014, 0.30);
    this.ownedGeos.push(rebarGeo);
    this.rebarMesh = new THREE.InstancedMesh(
      rebarGeo,
      this.rebarMat,
      BuildingDestructionSystem.REBAR_CAP
    );
    this.rebarMesh.frustumCulled = false;
    this.rebarMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.initPoolMatrices(this.rebarMesh, BuildingDestructionSystem.REBAR_CAP, 0x5c3626);
    this.rebarBldgIdx.fill(-1);
    this.group.add(this.rebarMesh);

    // Register all initial buildings
    for (let i = 0; i < buildings.length; i++) {
      this.registerBuilding(buildings[i]);
    }
  }

  private initPoolMatrices(
    instMesh: THREE.InstancedMesh,
    cap: number,
    defaultColorHex: number
  ): void {
    this._color.setHex(defaultColorHex);
    for (let i = 0; i < cap; i++) {
      instMesh.setMatrixAt(i, this._zeroMat);
      instMesh.setColorAt(i, this._color);
    }
    instMesh.instanceMatrix.needsUpdate = true;
    if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
  }

  // ==========================================================================
  // Building & Panel Registration
  // ==========================================================================

  public registerBuilding(buildingRef: DestructibleBuildingRef): void {
    if (this.buildingById.has(buildingRef.id)) return;

    const totalHeight = Math.max(3.5, buildingRef.floors * Math.max(2.8, buildingRef.floorHeight || 3.5));
    // Real free-fall time sqrt(2h/g) + inter-floor pancake lag + settling buffer
    const physFallTime = Math.sqrt((2 * totalHeight) / GRAVITY) + buildingRef.floors * 0.22 + 0.55;

    const bState: BuildingState = {
      index: this.buildings.length,
      ref: buildingRef,
      panels: [],
      panelsByFloor: new Map(),
      loadBearingByFloor: new Map(),
      totalPanelMaxHp: 0,
      remnantMeshes: [],
      remnantColliders: [],
      rubbleMeshes: [],
      rubbleColliders: [],
      collapseState: buildingRef.collapsed ? 'settled' : 'intact',
      collapseTimer: 0,
      collapseStartFloor: 0,
      collapseDuration: Math.max(2.2, Math.min(5.2, physFallTime)),
      rubbleHeight: Math.min(3.0, Math.max(1.2, 0.85 + buildingRef.floors * 0.36)),
      fallingPieces: [],
      dustBurstTimer: 0,
      impactBurstCooldown: 0,
      damageSumX: 0,
      damageSumZ: 0,
      damageWeight: 0,
      tiltBiasX: 0.7,
      tiltBiasZ: 0.7,
    };

    const shootableSet = new Set<THREE.Object3D>(this.shootableMeshes);

    for (let i = 0; i < buildingRef.panels.length; i++) {
      const def = buildingRef.panels[i];
      const maxHp = Math.max(1, def.maxHp);

      // Compute world AABB from def
      const absCos = Math.abs(Math.cos(def.rotationY));
      const absSin = Math.abs(Math.sin(def.rotationY));
      const halfX = (def.width * absCos + def.thickness * absSin) * 0.5;
      const halfZ = (def.width * absSin + def.thickness * absCos) * 0.5;

      const worldBox = new THREE.Box3(
        new THREE.Vector3(
          def.position[0] - halfX,
          def.position[1],
          def.position[2] - halfZ
        ),
        new THREE.Vector3(
          def.position[0] + halfX,
          def.position[1] + def.height,
          def.position[2] + halfZ
        )
      );

      // Use pre-built mesh or auto-generate one
      let mesh = def.mesh;
      let ownedMesh = false;
      if (!mesh) {
        const geo = new THREE.BoxGeometry(def.width, def.height, def.thickness);
        const isGlass = def.material === 'glass';
        const mat = new THREE.MeshStandardMaterial({
          color: MATERIAL_BASE_HEX[def.material],
          roughness: isGlass ? 0.14 : def.material === 'steel_beam' ? 0.48 : 0.88,
          metalness: isGlass ? 0.25 : def.material === 'steel_beam' ? 0.78 : 0.05,
          transparent: isGlass,
          opacity: isGlass ? 0.42 : 1.0,
        });
        this.ownedGeos.push(geo);
        this.ownedMats.push(mat);
        mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(
          def.position[0],
          def.position[1] + def.height * 0.5,
          def.position[2]
        );
        mesh.rotation.y = def.rotationY;
        mesh.castShadow = !isGlass;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        def.mesh = mesh;
        ownedMesh = true;
      }

      mesh.userData.destructiblePanelId = def.id;
      mesh.userData.buildingId = buildingRef.id;
      mesh.userData.material = def.material;

      if (!shootableSet.has(mesh)) {
        this.shootableMeshes.push(mesh);
        shootableSet.add(mesh);
      }

      // Use pre-built collider or auto-register one
      let collider: ColliderBox | null = def.collider ?? null;
      if (!collider) {
        collider = {
          box: worldBox.clone(),
          tag: `destructible:${buildingRef.id}:${def.id}`,
        };
        def.collider = collider;
        this.levelColliders.push(collider);
      }

      const centerWorld = new THREE.Vector3(
        def.position[0],
        def.position[1] + def.height * 0.5,
        def.position[2]
      );

      const panelState: PanelState = {
        def,
        building: bState,
        mesh,
        ownedMesh,
        collider,
        worldBox,
        centerWorld,
        hp: maxHp,
        maxHp,
        damageStage: 0,
        destroyed: false,
        isLoadBearing: def.isLoadBearing,
        materialCloned: ownedMesh,
        activeMat: ownedMesh ? (mesh.material as THREE.MeshStandardMaterial) : null,
      };

      bState.panels.push(panelState);
      bState.totalPanelMaxHp += maxHp;

      let floorList = bState.panelsByFloor.get(def.floor);
      if (!floorList) {
        floorList = [];
        bState.panelsByFloor.set(def.floor, floorList);
      }
      floorList.push(panelState);

      if (def.isLoadBearing) {
        let lbList = bState.loadBearingByFloor.get(def.floor);
        if (!lbList) {
          lbList = [];
          bState.loadBearingByFloor.set(def.floor, lbList);
        }
        lbList.push(panelState);
      }

      this.panelByMesh.set(mesh, panelState);
      this.panelById.set(def.id, panelState);
      this.panelsTotalCount++;
    }

    // Fallback: if a floor has no explicit load-bearing panels, promote exterior walls & columns
    for (const [floor, floorPanels] of bState.panelsByFloor.entries()) {
      const existingLb = bState.loadBearingByFloor.get(floor);
      if (!existingLb || existingLb.length === 0) {
        const promoted: PanelState[] = [];
        for (let i = 0; i < floorPanels.length; i++) {
          const p = floorPanels[i];
          if (p.def.role === 'exterior_wall' || p.def.role === 'column') {
            p.isLoadBearing = true;
            promoted.push(p);
          }
        }
        if (promoted.length > 0) {
          bState.loadBearingByFloor.set(floor, promoted);
        }
      }
    }

    this.buildings.push(bState);
    this.buildingById.set(buildingRef.id, bState);
  }

  // ==========================================================================
  // Public Combat & Query API
  // ==========================================================================

  public registerBulletHit(
    mesh: THREE.Object3D,
    point: THREE.Vector3,
    normal?: THREE.Vector3,
    damage = 28,
    source: DamageEvent['source'] = 'bullet'
  ): boolean {
    if (this.disposed) return false;
    const panel = this.resolvePanelFromMesh(mesh);
    if (!panel || panel.destroyed) return false;

    const hitNormal = normal
      ? this._vecA.copy(normal).normalize()
      : this._vecA.subVectors(point, panel.centerWorld).normalize();
    if (hitNormal.lengthSq() < 0.001) hitNormal.set(0, 0.35, 1).normalize();

    const effectiveDamage =
      source === 'bullet'
        ? damage * BULLET_MULT[panel.def.material]
        : damage * EXPLOSIVE_MULT[panel.def.material] * SOURCE_EXPLOSIVE_SCALE[source];

    const floorY = panel.def.position[1];
    const groundY = panel.building.ref.bounds.min.y;
    const bIdx = panel.building.index;

    // Chip & dust feedback on every hit
    if (panel.def.material === 'glass') {
      this.spawnGlassShards(point, hitNormal, 14, 1.25, floorY, groundY, bIdx);
      this.spawnDustBurst(point, 'glass', 2, 0.55, 1.6, floorY);
    } else {
      this.spawnDebrisBurst(point, hitNormal, panel.def.material, 5, 0.78, floorY, groundY, bIdx);
      this.spawnDustBurst(point, panel.def.material, 3, 0.62, 2.0, floorY);
    }

    const breached = this.applyPanelDamage(panel, effectiveDamage, point, hitNormal, source, 1.8);
    if (breached && panel.def.material !== 'glass' && this.callbacks.onScorePopup) {
      this.callbacks.onScorePopup('WALL BREACH', 100, 'destruction');
    }
    return true;
  }

  public applyBulletHit = (
    mesh: THREE.Object3D,
    point: THREE.Vector3,
    normal?: THREE.Vector3,
    damage = 28,
    source: DamageEvent['source'] = 'bullet'
  ): boolean => {
    return this.registerBulletHit(mesh, point, normal, damage, source);
  };

  public registerBlast(
    origin: THREE.Vector3,
    radius: number,
    power: number,
    source: DamageEvent['source'] = 'frag'
  ): number {
    if (this.disposed) return 0;
    const effectiveRadius = Math.max(0.75, radius);
    const srcScale = SOURCE_EXPLOSIVE_SCALE[source] ?? 1.0;
    let breachedCount = 0;
    let nonGlassBreached = 0;

    // Blast shockwave dust at origin (multi-second billowy plume)
    this.spawnDustBurst(
      origin,
      'concrete',
      Math.min(18, Math.ceil(effectiveRadius * 1.8)),
      1.5,
      4.2,
      Math.max(0, origin.y - 1.2)
    );

    for (let bIdx = 0; bIdx < this.buildings.length; bIdx++) {
      const bState = this.buildings[bIdx];
      if (bState.collapseState === 'settled') continue;

      // Fast building AABB broadphase
      if (bState.ref.bounds.distanceToPoint(origin) > effectiveRadius + 1.0) {
        continue;
      }

      const panels = bState.panels;
      for (let pIdx = 0; pIdx < panels.length; pIdx++) {
        const panel = panels[pIdx];
        if (panel.destroyed) continue;

        const dist = panel.worldBox.distanceToPoint(origin);
        if (dist > effectiveRadius) continue;

        const falloff = 1 - dist / effectiveRadius;
        const radialCurve = 0.3 + 0.7 * falloff * falloff;
        const matMult = EXPLOSIVE_MULT[panel.def.material];
        const blastDmg = power * radialCurve * matMult * srcScale;

        // Impact point = closest point on panel box to blast origin
        panel.worldBox.clampPoint(origin, this._vecB);
        this._vecA.subVectors(panel.centerWorld, origin);
        if (this._vecA.lengthSq() < 0.001) {
          this._vecA.set(0, 0.5, 1).normalize();
        } else {
          this._vecA.normalize();
        }

        const wasDestroyed = this.applyPanelDamage(
          panel,
          blastDmg,
          this._vecB,
          this._vecA,
          source,
          effectiveRadius
        );
        if (wasDestroyed) {
          breachedCount++;
          if (panel.def.material !== 'glass') nonGlassBreached++;
        }
      }
    }

    if (nonGlassBreached > 0 && this.callbacks.onScorePopup) {
      this.callbacks.onScorePopup('WALL BREACH', 100, 'destruction');
    }

    if (breachedCount > 0 && this.callbacks.onCameraShake) {
      this.callbacks.onCameraShake(Math.min(0.65, 0.22 + breachedCount * 0.06), origin);
    }

    return breachedCount;
  }

  public applyExplosion = (
    origin: THREE.Vector3,
    radius: number,
    power: number,
    source: DamageEvent['source'] = 'rpg'
  ): number => {
    return this.registerBlast(origin, radius, power, source);
  };

  public getBuildingIntegrity(buildingId: string): number {
    const bState = this.buildingById.get(buildingId);
    return bState ? bState.ref.integrity : 0;
  }

  public getIntactCounts(): IntactCounts {
    return {
      buildingsIntact: Math.max(0, this.buildings.length - this.buildingsCollapsedCount),
      buildingsTotal: this.buildings.length,
      panelsIntact: Math.max(0, this.panelsTotalCount - this.panelsDestroyedCount),
      panelsTotal: this.panelsTotalCount,
    };
  }

  public getDestroyedCount(): DestroyedCounts {
    return {
      panelsDestroyed: this.panelsDestroyedCount,
      panelsTotal: this.panelsTotalCount,
      buildingsCollapsed: this.buildingsCollapsedCount,
      buildingsTotal: this.buildings.length,
    };
  }

  public getMinimapBuildings(): MinimapBuildingInfo[] {
    const list: MinimapBuildingInfo[] = [];
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i].ref;
      list.push({
        id: b.id,
        minX: b.bounds.min.x,
        maxX: b.bounds.max.x,
        minZ: b.bounds.min.z,
        maxZ: b.bounds.max.z,
        integrity: b.integrity,
        collapsed: b.collapsed,
      });
    }
    return list;
  }

  public getActiveCollapseWarning(): string | null {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.collapseState === 'groan' || b.collapseState === 'falling') {
        return `STRUCTURAL COLLAPSE — ${b.ref.name.toUpperCase()}`;
      }
    }
    return null;
  }

  // ==========================================================================
  // Panel Damage, Visual Stages & Dynamic AABB Splitting
  // ==========================================================================

  private resolvePanelFromMesh(mesh: THREE.Object3D): PanelState | null {
    let cur: THREE.Object3D | null = mesh;
    for (let depth = 0; depth < 3 && cur; depth++) {
      const direct = this.panelByMesh.get(cur);
      if (direct) return direct;
      const pid = cur.userData?.destructiblePanelId as string | undefined;
      if (pid) {
        const byId = this.panelById.get(pid);
        if (byId) return byId;
      }
      cur = cur.parent;
    }
    return null;
  }

  private applyPanelDamage(
    panel: PanelState,
    damage: number,
    impactPoint: THREE.Vector3,
    impactNormal: THREE.Vector3,
    source: DamageEvent['source'],
    blastRadius: number
  ): boolean {
    if (panel.destroyed) return false;

    const prevHp = panel.hp;
    panel.hp = Math.max(0, panel.hp - damage);
    const actualDamage = prevHp - panel.hp;
    const ratio = panel.hp / panel.maxHp;
    const destroyed = panel.hp <= 0;

    // Accumulate weighted damage location for realistic asymmetric collapse lean
    const bState = panel.building;
    if (panel.isLoadBearing && actualDamage > 0) {
      const w = actualDamage * (destroyed ? 1.8 : 1.0);
      bState.damageSumX += panel.centerWorld.x * w;
      bState.damageSumZ += panel.centerWorld.z * w;
      bState.damageWeight += w;
    }

    if (destroyed) {
      this.destroyPanel(panel, impactPoint, impactNormal, source, blastRadius);
    } else if (ratio < 0.35 && panel.damageStage < 2) {
      this.applyPanelDamageVisual(panel, 2);
    } else if (ratio < 0.72 && panel.damageStage < 1) {
      this.applyPanelDamageVisual(panel, 1);
    }

    // Recompute building integrity & check collapse threshold
    this.updateBuildingIntegrity(bState, panel.def.floor);

    if (this.callbacks.onDamage) {
      this.callbacks.onDamage({
        buildingId: bState.ref.id,
        panelId: panel.def.id,
        damage,
        remainingHp: panel.hp,
        destroyed,
        isLoadBearing: panel.isLoadBearing,
        material: panel.def.material,
        point: impactPoint.clone(),
        normal: impactNormal.clone(),
        source,
        buildingIntegrity: bState.ref.integrity,
      });
    }

    return destroyed;
  }

  private applyPanelDamageVisual(panel: PanelState, stage: 1 | 2): void {
    panel.damageStage = stage;

    // Clone material lazily on first damage so intact buildings share materials
    if (!panel.materialCloned) {
      const orig = panel.mesh.material;
      const baseMat = Array.isArray(orig) ? orig[0] : orig;
      if (baseMat && 'clone' in baseMat) {
        const cloned = baseMat.clone() as THREE.MeshStandardMaterial;
        this.ownedMats.push(cloned);
        panel.mesh.material = cloned;
        panel.activeMat = cloned;
      }
      panel.materialCloned = true;
    }

    const mat = panel.activeMat;
    if (!mat) return;

    const cracked = this.crackedTextures[panel.def.material];
    const tex = stage === 2 ? cracked.stage2 : cracked.stage1;
    if (tex) {
      mat.map = tex;
      mat.bumpMap = tex;
      mat.bumpScale = panel.def.material === 'glass' ? 0.015 : stage === 2 ? 0.048 : 0.024;
    }
    if (panel.def.material === 'glass') {
      mat.opacity = stage === 2 ? 0.62 : 0.50;
      mat.roughness = stage === 2 ? 0.32 : 0.22;
      mat.color.setRGB(0.86, 0.94, 0.98);
    } else {
      const shade = stage === 2 ? 0.72 : 0.87;
      mat.color.setRGB(shade, shade * 0.98, shade * 0.96);
      mat.roughness = Math.min(0.98, (mat.roughness || 0.88) + (stage === 2 ? 0.08 : 0.04));
    }
    mat.needsUpdate = true;
  }

  private destroyPanel(
    panel: PanelState,
    impactPoint: THREE.Vector3,
    impactNormal: THREE.Vector3,
    source: DamageEvent['source'],
    blastRadius: number
  ): void {
    if (panel.destroyed) return;
    panel.destroyed = true;
    panel.hp = 0;
    panel.damageStage = 3;
    this.panelsDestroyedCount++;

    // Hide original mesh & remove from shootable list
    panel.mesh.visible = false;
    panel.mesh.scale.setScalar(0);
    panel.mesh.updateMatrixWorld(true);
    this.removeFromShootable(panel.mesh);

    // Remove / invalidate original AABB collider
    if (panel.collider) {
      this.removeCollider(panel.collider);
    }

    const isStructuralBreach =
      source !== 'collapse' &&
      panel.building.collapseState === 'intact' &&
      (panel.def.role === 'exterior_wall' || panel.def.role === 'interior_wall');

    // Dynamic AABB splitting + jagged fracture edge dressing
    if (isStructuralBreach && panel.def.width >= 3.4) {
      this.trySpawnSplitWallRemnants(panel, impactPoint, blastRadius, source);
    } else if (isStructuralBreach && panel.def.material !== 'glass') {
      this.spawnFullPanelBreachDressings(panel, source);
    }

    // Material-appropriate destruction VFX burst
    const floorY = panel.def.position[1];
    const groundY = panel.building.ref.bounds.min.y;
    const bIdx = panel.building.index;
    const burstScale = source === 'rpg' || source === 'c4' ? 1.5 : source === 'frag' ? 1.25 : 0.95;

    if (panel.def.material === 'glass') {
      this.spawnGlassShards(panel.centerWorld, impactNormal, 28, 1.35 * burstScale, floorY, groundY, bIdx);
      this.spawnDustBurst(panel.centerWorld, 'glass', 4, 0.85, 2.2, floorY);
    } else {
      const debrisCount = Math.round(18 * burstScale);
      this.spawnDebrisBurst(
        panel.centerWorld,
        impactNormal,
        panel.def.material,
        debrisCount,
        1.25 * burstScale,
        floorY,
        groundY,
        bIdx
      );
      this.spawnDustBurst(
        panel.centerWorld,
        panel.def.material,
        Math.round(9 * burstScale),
        1.35 * burstScale,
        3.6 + burstScale * 0.8,
        floorY
      );
      if (panel.def.material === 'concrete' || panel.def.material === 'steel_beam' || panel.def.material === 'brick') {
        this.spawnRebarBurst(
          panel.centerWorld,
          impactNormal,
          panel.def.material === 'brick' ? 2 : 4,
          1.1 * burstScale,
          floorY,
          groundY,
          bIdx
        );
      }
    }
  }

  /**
   * Spawns jagged spall rims, exposed bent rusted rebar, blast scorch decals,
   * and localized rubble/plaster scatter beneath a breached wall opening.
   */
  private trySpawnSplitWallRemnants(
    panel: PanelState,
    impactPoint: THREE.Vector3,
    blastRadius: number,
    source: DamageEvent['source']
  ): void {
    const def = panel.def;
    const absCos = Math.abs(Math.cos(def.rotationY));
    const absSin = Math.abs(Math.sin(def.rotationY));

    // Only split clean axis-aligned walls (NYC grid walls are 0 / 90 / 180 / 270 deg)
    const alongX = absCos > 0.95;
    const alongZ = absSin > 0.95;
    if (!alongX && !alongZ) return;

    const spanMin = alongX ? def.position[0] - def.width * 0.5 : def.position[2] - def.width * 0.5;
    const spanMax = alongX ? def.position[0] + def.width * 0.5 : def.position[2] + def.width * 0.5;
    const hitCoord = alongX ? impactPoint.x : impactPoint.z;

    // Navigable breach opening (minimum 2.0m wide so players & AI walk right through)
    const gapW = Math.min(def.width * 0.65, Math.max(2.0, blastRadius * 0.72));
    const halfGap = gapW * 0.5;
    const clampedHit = Math.max(spanMin + halfGap, Math.min(spanMax - halfGap, hitCoord));
    const gapMin = clampedHit - halfGap;
    const gapMax = clampedHit + halfGap;

    const minStubW = 0.55;
    const leftW = gapMin - spanMin;
    const rightW = spanMax - gapMax;

    const stubMat = this.stubMatByMaterial[def.material];
    const spallMat = this.spallMatByMaterial[def.material];
    const bState = panel.building;
    const isExplosive = source === 'frag' || source === 'c4' || source === 'rpg';
    const rnd = makeRng(
      Math.floor(Math.abs(def.position[0] * 73 + def.position[1] * 31 + def.position[2] * 97)) ^
        def.id.length * 193
    );

    const spawnStub = (segMin: number, segMax: number): void => {
      const segW = segMax - segMin;
      const segMid = (segMin + segMax) * 0.5;
      const cx = alongX ? segMid : def.position[0];
      const cz = alongZ ? segMid : def.position[2];
      const sizeX = alongX ? segW : def.thickness;
      const sizeZ = alongZ ? segW : def.thickness;

      const geo = new THREE.BoxGeometry(sizeX, def.height, sizeZ);
      this.ownedGeos.push(geo);
      const stubMesh = new THREE.Mesh(geo, stubMat);
      stubMesh.position.set(cx, def.position[1] + def.height * 0.5, cz);
      stubMesh.castShadow = true;
      stubMesh.receiveShadow = true;
      this.group.add(stubMesh);
      bState.remnantMeshes.push(stubMesh);
      this.shootableMeshes.push(stubMesh);

      const stubCollider: ColliderBox = {
        box: new THREE.Box3(
          new THREE.Vector3(cx - sizeX * 0.5, def.position[1], cz - sizeZ * 0.5),
          new THREE.Vector3(cx + sizeX * 0.5, def.position[1] + def.height, cz + sizeZ * 0.5)
        ),
        tag: `breach_remnant:${bState.ref.id}:${def.id}`,
      };
      this.levelColliders.push(stubCollider);
      bState.remnantColliders.push(stubCollider);

      // Jagged chipped spall rim + bent rusted rebar protruding from the fractured edge
      const edgeCoord = segMid < clampedHit ? segMax : segMin;
      const dirSign = segMid < clampedHit ? 1 : -1;
      this.addBreachEdgeSpallAndRebar(
        bState,
        def,
        spallMat,
        alongX,
        edgeCoord,
        dirSign,
        rnd
      );

      // Blast scorch/soot decals on both wall faces adjacent to the breach rim
      if (isExplosive && segW >= 0.6) {
        const scorchW = Math.min(segW * 0.9, 1.35);
        const scorchH = Math.min(def.height * 0.78, 2.2);
        const offsetAlong = edgeCoord - dirSign * (scorchW * 0.42);
        const faceOffset = def.thickness * 0.5 + 0.014;
        for (let side = -1; side <= 1; side += 2) {
          const decal = new THREE.Mesh(this.decalPlaneGeo, this.scorchMat);
          decal.scale.set(scorchW, scorchH, 1);
          if (alongX) {
            decal.position.set(
              offsetAlong,
              def.position[1] + def.height * 0.46,
              def.position[2] + side * faceOffset
            );
            decal.rotation.y = side > 0 ? 0 : Math.PI;
          } else {
            decal.position.set(
              def.position[0] + side * faceOffset,
              def.position[1] + def.height * 0.46,
              offsetAlong
            );
            decal.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
          }
          this.group.add(decal);
          bState.remnantMeshes.push(decal);
        }
      }
    };

    if (leftW >= minStubW) spawnStub(spanMin, gapMin);
    if (rightW >= minStubW) spawnStub(gapMax, spanMax);

    // Ragged upper lintel lip above head height (visual-only, unobstructed doorway)
    if (def.height >= 2.8 && def.material !== 'glass') {
      const lintelH = Math.min(0.42, def.height - 2.35);
      if (lintelH > 0.14) {
        const lx = alongX ? clampedHit : def.position[0];
        const lz = alongZ ? clampedHit : def.position[2];
        const lGeo = new THREE.BoxGeometry(
          alongX ? gapW : def.thickness,
          lintelH,
          alongZ ? gapW : def.thickness
        );
        this.ownedGeos.push(lGeo);
        const lintel = new THREE.Mesh(lGeo, stubMat);
        lintel.position.set(lx, def.position[1] + def.height - lintelH * 0.5, lz);
        lintel.castShadow = true;
        lintel.receiveShadow = true;
        this.group.add(lintel);
        bState.remnantMeshes.push(lintel);

        // Jagged downward spall teeth & hanging rebar along lintel underside
        const toothCount = Math.min(6, Math.max(3, Math.floor(gapW * 2.2)));
        for (let t = 0; t < toothCount; t++) {
          const frac = (t + 0.5) / toothCount;
          const coord = gapMin + frac * gapW;
          const tooth = new THREE.Mesh(this.spallToothGeo, spallMat);
          tooth.position.set(
            alongX ? coord : def.position[0] + (rnd() - 0.5) * 0.04,
            def.position[1] + def.height - lintelH - 0.04,
            alongZ ? coord : def.position[2] + (rnd() - 0.5) * 0.04
          );
          tooth.scale.set(0.9 + rnd() * 0.7, 0.55 + rnd() * 0.5, def.thickness * 3.4);
          tooth.rotation.set(0, alongX ? 0 : Math.PI * 0.5, -Math.PI * 0.5 + (rnd() - 0.5) * 0.35);
          this.group.add(tooth);
          bState.remnantMeshes.push(tooth);
        }
      }
    }

    // Grounded floor rubble/plaster scatter + scorch right beneath the breach opening
    this.spawnBreachFloorScatter(
      bState,
      alongX ? clampedHit : def.position[0],
      def.position[1],
      alongZ ? clampedHit : def.position[2],
      gapW,
      alongX,
      def.material,
      isExplosive,
      rnd
    );
  }

  /**
   * Dressings for narrower breached walls (< 3.4m) that blow out completely:
   * adds edge spall/rebar at the wall ends plus grounded rubble & scorch on the floor.
   */
  private spawnFullPanelBreachDressings(
    panel: PanelState,
    source: DamageEvent['source']
  ): void {
    const def = panel.def;
    const absCos = Math.abs(Math.cos(def.rotationY));
    const absSin = Math.abs(Math.sin(def.rotationY));
    const alongX = absCos > 0.95;
    const alongZ = absSin > 0.95;
    if (!alongX && !alongZ) return;

    const bState = panel.building;
    const spallMat = this.spallMatByMaterial[def.material];
    const isExplosive = source === 'frag' || source === 'c4' || source === 'rpg';
    const rnd = makeRng(
      Math.floor(Math.abs(def.position[0] * 53 + def.position[2] * 89)) ^ def.id.length * 131
    );

    const spanMin = alongX ? def.position[0] - def.width * 0.5 : def.position[2] - def.width * 0.5;
    const spanMax = alongX ? def.position[0] + def.width * 0.5 : def.position[2] + def.width * 0.5;
    this.addBreachEdgeSpallAndRebar(bState, def, spallMat, alongX, spanMin, 1, rnd);
    this.addBreachEdgeSpallAndRebar(bState, def, spallMat, alongX, spanMax, -1, rnd);

    this.spawnBreachFloorScatter(
      bState,
      def.position[0],
      def.position[1],
      def.position[2],
      Math.min(3.2, def.width),
      alongX,
      def.material,
      isExplosive,
      rnd
    );
  }

  private addBreachEdgeSpallAndRebar(
    bState: BuildingState,
    def: DestructiblePanelDef,
    spallMat: THREE.MeshStandardMaterial,
    alongX: boolean,
    edgeCoord: number,
    dirSign: number,
    rnd: () => number
  ): void {
    // 5–7 jagged chipped masonry/concrete teeth along the vertical fracture edge
    const toothCount = Math.min(7, Math.max(4, Math.floor(def.height * 2.0)));
    const thickScale = Math.max(0.7, def.thickness / 0.24);
    for (let k = 0; k < toothCount; k++) {
      const frac = (k + 0.5) / toothCount;
      const py = def.position[1] + frac * def.height;
      const protrude = 0.04 + rnd() * 0.08;
      const tooth = new THREE.Mesh(this.spallToothGeo, spallMat);
      tooth.position.set(
        alongX ? edgeCoord + dirSign * protrude : def.position[0] + (rnd() - 0.5) * 0.03,
        py,
        alongX ? def.position[2] + (rnd() - 0.5) * 0.03 : edgeCoord + dirSign * protrude
      );
      tooth.scale.set(
        0.65 + rnd() * 0.75,
        0.85 + rnd() * 0.95,
        thickScale * (0.78 + rnd() * 0.28)
      );
      // Point +X tip into the breach opening
      tooth.rotation.y = alongX
        ? dirSign > 0 ? 0 : Math.PI
        : dirSign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
      tooth.rotation.z = (rnd() - 0.5) * 0.24;
      tooth.castShadow = true;
      tooth.receiveShadow = true;
      this.group.add(tooth);
      bState.remnantMeshes.push(tooth);
    }

    // Protruding bent rusted steel rebar rods from concrete/brick/steel breaches
    if (def.material === 'concrete' || def.material === 'brick' || def.material === 'steel_beam') {
      const rebarCount = def.material === 'brick' ? 2 : 4;
      for (let r = 0; r < rebarCount; r++) {
        const frac = 0.18 + (r / Math.max(1, rebarCount - 1)) * 0.68 + (rnd() - 0.5) * 0.06;
        const py = def.position[1] + def.height * Math.max(0.12, Math.min(0.92, frac));
        const bar = new THREE.Mesh(this.breachRebarGeo, this.rebarMat);
        const lenScale = 0.65 + rnd() * 0.65;
        bar.scale.set(lenScale, 1.0, 1.0);
        bar.position.set(
          alongX ? edgeCoord + dirSign * 0.14 * lenScale : def.position[0] + (rnd() - 0.5) * def.thickness * 0.45,
          py,
          alongX ? def.position[2] + (rnd() - 0.5) * def.thickness * 0.45 : edgeCoord + dirSign * 0.14 * lenScale
        );
        bar.rotation.y = alongX
          ? (dirSign > 0 ? 0 : Math.PI) + (rnd() - 0.5) * 0.45
          : (dirSign > 0 ? -Math.PI * 0.5 : Math.PI * 0.5) + (rnd() - 0.5) * 0.45;
        bar.rotation.z = (rnd() - 0.5) * 0.55;
        bar.rotation.x = rnd() * Math.PI * 2;
        this.group.add(bar);
        bState.remnantMeshes.push(bar);
      }
    }
  }

  /**
   * Grounded non-colliding plaster/masonry scatter & floor scorch right beneath a breach.
   */
  private spawnBreachFloorScatter(
    bState: BuildingState,
    cx: number,
    floorY: number,
    cz: number,
    spanW: number,
    alongX: boolean,
    material: DestructiblePanelMaterial,
    isExplosive: boolean,
    rnd: () => number
  ): void {
    // Dusty plaster/concrete scatter skirt flush on the floor
    const skirt = new THREE.Mesh(this.decalPlaneGeo, this.dustSkirtMat);
    skirt.rotation.x = -Math.PI * 0.5;
    skirt.rotation.z = rnd() * Math.PI;
    skirt.position.set(cx, floorY + 0.015, cz);
    skirt.scale.set(
      alongX ? spanW * 1.15 : 1.75,
      alongX ? 1.75 : spanW * 1.15,
      1
    );
    this.group.add(skirt);
    bState.remnantMeshes.push(skirt);

    // Blast soot decal on the floor beneath explosive breaches
    if (isExplosive) {
      const floorScorch = new THREE.Mesh(this.decalPlaneGeo, this.scorchMat);
      floorScorch.rotation.x = -Math.PI * 0.5;
      floorScorch.rotation.z = rnd() * Math.PI;
      floorScorch.position.set(cx, floorY + 0.019, cz);
      const sRad = Math.min(2.6, Math.max(1.3, spanW * 0.85));
      floorScorch.scale.set(sRad, sRad, 1);
      this.group.add(floorScorch);
      bState.remnantMeshes.push(floorScorch);
    }

    // Grounded low masonry/plaster chunks piled naturally along the base of the breach
    const spallMat = this.spallMatByMaterial[material];
    const chunkCount = Math.min(10, Math.max(5, Math.floor(spanW * 3.0)));
    for (let i = 0; i < chunkCount; i++) {
      const alongOff = (rnd() - 0.5) * spanW * 0.95;
      const acrossOff = (rnd() - 0.5) * 1.15;
      const sx = 0.65 + rnd() * 1.15;
      const sy = 0.32 + rnd() * 0.45; // Low flat resting chunks (< 0.1m high)
      const sz = 0.65 + rnd() * 1.05;
      const chunk = new THREE.Mesh(this.chunkScatterGeo, spallMat);
      chunk.scale.set(sx, sy, sz);
      // Rest flush on floorY using actual scaled half-height
      const halfH = 0.08 * sy;
      chunk.position.set(
        cx + (alongX ? alongOff : acrossOff),
        floorY + halfH,
        cz + (alongX ? acrossOff : alongOff)
      );
      chunk.rotation.set((rnd() - 0.5) * 0.25, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.25);
      chunk.castShadow = true;
      chunk.receiveShadow = true;
      this.group.add(chunk);
      bState.remnantMeshes.push(chunk);
    }
  }

  // ==========================================================================
  // Structural Integrity & Progressive Collapse (BF6 Levolution)
  // ==========================================================================

  private updateBuildingIntegrity(bState: BuildingState, affectedFloor: number): void {
    if (bState.collapseState !== 'intact') return;

    // Overall building integrity
    let remHp = 0;
    for (let i = 0; i < bState.panels.length; i++) {
      remHp += bState.panels[i].hp;
    }
    const overallIntegrity =
      bState.totalPanelMaxHp > 0 ? Math.max(0, Math.min(1, remHp / bState.totalPanelMaxHp)) : 0;
    bState.ref.integrity = overallIntegrity;

    // Per-floor load-bearing integrity check
    const lbPanels = bState.loadBearingByFloor.get(affectedFloor);
    let floorIntegrity = 1;
    if (lbPanels && lbPanels.length > 0) {
      let lbRem = 0;
      let lbMax = 0;
      for (let i = 0; i < lbPanels.length; i++) {
        lbRem += lbPanels[i].hp;
        lbMax += lbPanels[i].maxHp;
      }
      floorIntegrity = lbMax > 0 ? lbRem / lbMax : 0;
    }

    if (
      floorIntegrity < COLLAPSE_FLOOR_INTEGRITY_THRESHOLD ||
      overallIntegrity < COLLAPSE_OVERALL_INTEGRITY_THRESHOLD
    ) {
      this.initiateBuildingCollapse(
        bState,
        floorIntegrity < COLLAPSE_FLOOR_INTEGRITY_THRESHOLD ? affectedFloor : 0
      );
    }
  }

  private initiateBuildingCollapse(bState: BuildingState, startFloor: number): void {
    if (bState.collapseState !== 'intact') return;

    bState.collapseState = 'groan';
    bState.collapseTimer = 0;
    bState.collapseStartFloor = startFloor;
    bState.dustBurstTimer = 0;
    bState.impactBurstCooldown = 0;
    bState.fallingPieces.length = 0;

    // Compute asymmetric lean direction toward the damaged side of the building
    if (bState.damageWeight > 0.01) {
      const dx = bState.damageSumX / bState.damageWeight - bState.ref.center.x;
      const dz = bState.damageSumZ / bState.damageWeight - bState.ref.center.z;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len > 0.25) {
        bState.tiltBiasX = dx / len;
        bState.tiltBiasZ = dz / len;
      } else {
        const ang = (bState.index * 1.61803) * Math.PI * 2;
        bState.tiltBiasX = Math.cos(ang);
        bState.tiltBiasZ = Math.sin(ang);
      }
    }

    // Collect all intact/visible meshes in the building to shudder and pancake-drop
    const baseY = bState.ref.bounds.min.y;
    const floorH = Math.max(2.6, bState.ref.floorHeight || 3.5);
    const seen = new Set<THREE.Object3D>();
    const bCenter = bState.ref.center;
    const halfSpan = Math.max(
      2.0,
      Math.max(bState.ref.bounds.max.x - bState.ref.bounds.min.x, bState.ref.bounds.max.z - bState.ref.bounds.min.z) * 0.5
    );

    const addPiece = (obj: THREE.Object3D, floorGuess: number): void => {
      if (!obj.visible || seen.has(obj)) return;
      seen.add(obj);
      const clampedFloor = Math.max(0, floorGuess);

      // Damaged side buckles slightly earlier than the intact opposite side
      const relX = obj.position.x - bCenter.x;
      const relZ = obj.position.z - bCenter.z;
      const alignWithDamage = (relX * bState.tiltBiasX + relZ * bState.tiltBiasZ) / halfSpan;
      const sideLag = Math.max(0, (1 - alignWithDamage) * 0.14);
      const floorLag = Math.max(0, clampedFloor - startFloor) * 0.21;

      // Coherent lean toward the damaged side + organic per-slab fracture tilt
      const spreadAng = (seen.size * 2.39996) % (Math.PI * 2);
      const tiltDirX = bState.tiltBiasZ * 0.68 + Math.cos(spreadAng) * 0.32;
      const tiltDirZ = -bState.tiltBiasX * 0.68 + Math.sin(spreadAng) * 0.32;

      bState.fallingPieces.push({
        obj,
        origX: obj.position.x,
        origY: obj.position.y,
        origZ: obj.position.z,
        origRotX: obj.rotation.x,
        origRotZ: obj.rotation.z,
        floor: clampedFloor,
        delay: floorLag + sideLag,
        fallTime: 0,
        velY: 0,
        velX: bState.tiltBiasX * (0.45 + clampedFloor * 0.18) + Math.cos(spreadAng) * 0.25,
        velZ: bState.tiltBiasZ * (0.45 + clampedFloor * 0.18) + Math.sin(spreadAng) * 0.25,
        tiltDirX,
        tiltDirZ,
        tiltRate: 0.12 + clampedFloor * 0.035 + (seen.size % 5) * 0.03,
        hitGround: false,
        targetFloorY: baseY + bState.rubbleHeight * 0.42,
        nextImpactY: obj.position.y - floorH * 0.85,
      });
    };

    for (let i = 0; i < bState.panels.length; i++) {
      const p = bState.panels[i];
      if (!p.destroyed) {
        addPiece(p.mesh, p.def.floor);
      }
    }
    for (let i = 0; i < bState.remnantMeshes.length; i++) {
      const m = bState.remnantMeshes[i];
      const f = Math.floor(Math.max(0, m.position.y - baseY) / floorH);
      addPiece(m, f);
    }
    for (let i = 0; i < bState.ref.staticMeshes.length; i++) {
      const m = bState.ref.staticMeshes[i];
      m.getWorldPosition(this._vecA);
      const f = Math.floor(Math.max(0, this._vecA.y - baseY) / floorH);
      addPiece(m, f);
    }

    // Emit 'groan' warning event & initial rumble shake
    if (this.callbacks.onCameraShake) {
      this.callbacks.onCameraShake(0.45, bState.ref.center);
    }
    if (this.callbacks.onCollapse) {
      this.callbacks.onCollapse({
        buildingId: bState.ref.id,
        buildingName: bState.ref.name,
        center: bState.ref.center.clone(),
        bounds: bState.ref.bounds.clone(),
        floors: bState.ref.floors,
        phase: 'groan',
        rubbleHeight: bState.rubbleHeight,
      });
    }
  }

  private beginCollapseFall(bState: BuildingState): void {
    bState.collapseState = 'falling';
    bState.collapseTimer = 0;

    // Immediately remove all building colliders so players/AI aren't trapped in phantom walls
    for (let i = 0; i < bState.panels.length; i++) {
      const p = bState.panels[i];
      if (!p.destroyed) {
        p.destroyed = true;
        p.hp = 0;
        p.damageStage = 3;
        this.panelsDestroyedCount++;
      }
      if (p.collider) this.removeCollider(p.collider);
      this.removeFromShootable(p.mesh);
    }

    for (let i = 0; i < bState.remnantColliders.length; i++) {
      this.removeCollider(bState.remnantColliders[i]);
    }
    bState.remnantColliders.length = 0;

    for (let i = 0; i < bState.remnantMeshes.length; i++) {
      this.removeFromShootable(bState.remnantMeshes[i]);
    }

    for (let i = 0; i < bState.ref.staticColliders.length; i++) {
      this.removeCollider(bState.ref.staticColliders[i]);
    }

    bState.ref.integrity = 0;

    // Massive debris & multi-stage pyroclastic dust eruption + lethal falling debris radius
    const bounds = bState.ref.bounds;
    const footprintRadius =
      Math.max(bounds.max.x - bounds.min.x, bounds.max.z - bounds.min.z) * 0.65 + 4.0;

    this._vecA.set(bState.tiltBiasX * 0.4, 0.9, bState.tiltBiasZ * 0.4).normalize();
    this.spawnDebrisBurst(bState.ref.center, this._vecA, 'concrete', 52, 2.1, bounds.min.y, bounds.min.y, -1);
    this.spawnDebrisBurst(bState.ref.center, this._vecA, 'brick', 20, 1.85, bounds.min.y, bounds.min.y, -1);
    this.spawnGlassShards(bState.ref.center, this._vecA, 40, 2.0, bounds.min.y, bounds.min.y, -1);
    this.spawnRebarBurst(bState.ref.center, this._vecA, 14, 1.8, bounds.min.y, bounds.min.y, -1);
    this.spawnPyroclasticPlume(bState.ref.center, bounds, 32, 1.0);

    if (this.callbacks.onCameraShake) {
      this.callbacks.onCameraShake(1.0, bState.ref.center);
    }
    if (this.callbacks.onScorePopup) {
      this.callbacks.onScorePopup('BUILDING COLLAPSE', 500, 'destruction');
    }
    if (this.callbacks.onDebrisDamage) {
      this.callbacks.onDebrisDamage(bState.ref.center, footprintRadius, 140);
    }
    if (this.callbacks.onCollapse) {
      this.callbacks.onCollapse({
        buildingId: bState.ref.id,
        buildingName: bState.ref.name,
        center: bState.ref.center.clone(),
        bounds: bState.ref.bounds.clone(),
        floors: bState.ref.floors,
        phase: 'falling',
        rubbleHeight: bState.rubbleHeight,
      });
    }
  }

  private settleBuildingCollapse(bState: BuildingState): void {
    bState.collapseState = 'settled';
    bState.ref.collapsed = true;
    bState.ref.integrity = 0;
    this.buildingsCollapsedCount++;

    // Hide all collapsed meshes
    for (let i = 0; i < bState.fallingPieces.length; i++) {
      const fp = bState.fallingPieces[i];
      fp.obj.visible = false;
    }
    bState.fallingPieces.length = 0;

    for (let i = 0; i < bState.ref.staticMeshes.length; i++) {
      bState.ref.staticMeshes[i].visible = false;
      this.removeFromShootable(bState.ref.staticMeshes[i]);
    }

    // Spawn walkable/climbable realistic rubble mound + stepped AABB colliders
    this.buildRubbleMound(bState);

    // Final rolling pyroclastic base surge spreading outward along the street canyon (6–10s)
    this.spawnPyroclasticPlume(bState.ref.center, bState.ref.bounds, 38, 1.35);

    if (this.callbacks.onCollapse) {
      this.callbacks.onCollapse({
        buildingId: bState.ref.id,
        buildingName: bState.ref.name,
        center: bState.ref.center.clone(),
        bounds: bState.ref.bounds.clone(),
        floors: bState.ref.floors,
        phase: 'settled',
        rubbleHeight: bState.rubbleHeight,
      });
    }
  }

  /**
   * Replaces a collapsed building footprint with a layered, irregular rubble mound:
   * - Stepped walkable AABB colliders (preserved for player & AI navigation)
   * - Naturally deformed rocky masonry base tiers
   * - Tilted fractured concrete floor slabs grounded into the pile
   * - Protruding bent rusted steel rebar & twisted girder fragments
   * - Feathered ground dust skirt blending into the street
   */
  private buildRubbleMound(bState: BuildingState): void {
    const bounds = bState.ref.bounds;
    const footW = Math.max(4, bounds.max.x - bounds.min.x);
    const footD = Math.max(4, bounds.max.z - bounds.min.z);
    const cx = (bounds.min.x + bounds.max.x) * 0.5;
    const cz = (bounds.min.z + bounds.max.z) * 0.5;
    const baseY = bounds.min.y;
    const totalH = bState.rubbleHeight;
    const seedBase = bState.ref.id.length * 9973 + Math.floor(Math.abs(cx * 31 + cz * 17));
    const rnd = makeRng(seedBase);

    // Ground perimeter dust & crushed-plaster skirt so rubble blends into street asphalt
    const skirt = new THREE.Mesh(this.decalPlaneGeo, this.dustSkirtMat);
    skirt.rotation.x = -Math.PI * 0.5;
    skirt.position.set(cx, baseY + 0.02, cz);
    skirt.scale.set(footW * 1.28, footD * 1.28, 1);
    this.group.add(skirt);
    bState.rubbleMeshes.push(skirt);

    const tiers = [
      { wMul: 0.94, dMul: 0.94, hFrac: 0.34, yOffFrac: 0.0 },
      { wMul: 0.68, dMul: 0.68, hFrac: 0.36, yOffFrac: 0.32 },
      { wMul: 0.40, dMul: 0.40, hFrac: 0.32, yOffFrac: 0.66 },
    ];

    for (let t = 0; t < tiers.length; t++) {
      const tier = tiers[t];
      const w = footW * tier.wMul;
      const d = footD * tier.dMul;
      const h = totalH * tier.hFrac;
      const yMin = baseY + totalH * tier.yOffFrac;

      // Deformed organic rubble pile geometry for visual realism
      const geo = createDeformedMoundGeometry(w, h, d, seedBase + t * 409);
      this.ownedGeos.push(geo);
      const mesh = new THREE.Mesh(geo, this.rubbleMat);
      mesh.position.set(cx, yMin + h * 0.5, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      bState.rubbleMeshes.push(mesh);
      this.shootableMeshes.push(mesh);

      // Clean stepped walkable AABB collider matching the tier footprint
      const col: ColliderBox = {
        box: new THREE.Box3(
          new THREE.Vector3(cx - w * 0.5, yMin, cz - d * 0.5),
          new THREE.Vector3(cx + w * 0.5, yMin + h, cz + d * 0.5)
        ),
        tag: `rubble:${bState.ref.id}:tier${t}`,
      };
      this.levelColliders.push(col);
      bState.rubbleColliders.push(col);
    }

    // Layered tilted fractured concrete slabs embedded into the mound slope
    const slabCount = Math.min(14, Math.max(7, Math.floor((footW + footD) * 0.42)));
    for (let i = 0; i < slabCount; i++) {
      const sw = 1.3 + rnd() * 2.4;
      const sh = 0.18 + rnd() * 0.16;
      const sd = 1.1 + rnd() * 2.0;
      const nx = (rnd() - 0.5) * 0.78;
      const nz = (rnd() - 0.5) * 0.78;
      const radial = Math.min(1, Math.sqrt(nx * nx + nz * nz) * 1.6);
      // Ground slabs accurately onto the local mound elevation so none float
      const localMoundY = baseY + totalH * Math.max(0.18, 0.96 - radial * 0.62);

      const slab = new THREE.Mesh(this.fracturedSlabGeo, this.slabMat);
      slab.scale.set(sw, sh, sd);
      slab.position.set(cx + nx * footW, localMoundY, cz + nz * footD);
      slab.rotation.set((rnd() - 0.5) * 0.62, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.62);
      slab.castShadow = true;
      slab.receiveShadow = true;
      this.group.add(slab);
      bState.rubbleMeshes.push(slab);

      // Protruding bent rebar rods erupting from the fractured edge of larger slabs
      if (i % 2 === 0) {
        const rebarCluster = 2 + Math.floor(rnd() * 2);
        for (let r = 0; r < rebarCluster; r++) {
          const rod = new THREE.Mesh(this.breachRebarGeo, this.rebarMat);
          const sc = 1.1 + rnd() * 1.1;
          rod.scale.set(sc, 1.1, 1.1);
          rod.position.set(
            slab.position.x + (rnd() - 0.5) * sw * 0.55,
            slab.position.y + 0.12 + rnd() * 0.18,
            slab.position.z + (rnd() - 0.5) * sd * 0.55
          );
          rod.rotation.set((rnd() - 0.5) * 0.9, rnd() * Math.PI * 2, 0.35 + rnd() * 0.85);
          this.group.add(rod);
          bState.rubbleMeshes.push(rod);
        }
      }
    }

    // Twisted dark steel structural girders jutting from the rubble crown
    const girderCount = 5;
    const girderGeo = new THREE.BoxGeometry(0.12, 2.5, 0.14);
    this.ownedGeos.push(girderGeo);
    for (let i = 0; i < girderCount; i++) {
      const girder = new THREE.Mesh(girderGeo, this.rebarMat);
      girder.position.set(
        cx + (rnd() - 0.5) * footW * 0.48,
        baseY + totalH * 0.72 + rnd() * 0.45,
        cz + (rnd() - 0.5) * footD * 0.48
      );
      girder.rotation.set((rnd() - 0.5) * 1.0, rnd() * Math.PI, (rnd() - 0.5) * 1.0);
      girder.castShadow = true;
      this.group.add(girder);
      bState.rubbleMeshes.push(girder);
    }

    // Grounded perimeter masonry chunks spilled onto the street edge
    const spillCount = Math.min(16, Math.max(8, Math.floor((footW + footD) * 0.45)));
    for (let i = 0; i < spillCount; i++) {
      const side = i % 4;
      const along = (rnd() - 0.5) * (side < 2 ? footW : footD) * 0.95;
      const outward = 0.5 + rnd() * 0.16;
      const px = side === 0 ? cx + along : side === 1 ? cx + along : cx + (side === 2 ? 1 : -1) * footW * outward;
      const pz = side === 2 ? cz + along : side === 3 ? cz + along : cz + (side === 0 ? 1 : -1) * footD * outward;
      const sc = 1.4 + rnd() * 2.0;
      const chunk = new THREE.Mesh(this.chunkScatterGeo, i % 3 === 0 ? this.spallMatByMaterial.brick : this.rubbleMat);
      chunk.scale.set(sc, sc * (0.45 + rnd() * 0.35), sc * (0.75 + rnd() * 0.45));
      chunk.position.set(px, baseY + 0.07 * sc * 0.6, pz);
      chunk.rotation.set((rnd() - 0.5) * 0.4, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.4);
      chunk.castShadow = true;
      chunk.receiveShadow = true;
      this.group.add(chunk);
      bState.rubbleMeshes.push(chunk);
    }
  }

  // ==========================================================================
  // Zero-Allocation Particle Spawners
  // ==========================================================================

  private spawnDebrisBurst(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    material: DestructiblePanelMaterial,
    count: number,
    speedScale: number,
    floorY: number,
    groundY = 0,
    bldgIdx = -1
  ): void {
    const cap = BuildingDestructionSystem.DEBRIS_CAP;
    const baseHex = MATERIAL_DEBRIS_HEX[material];
    const matIdx = MATERIAL_INDEX[material];
    let dirtyColor = false;

    for (let n = 0; n < count; n++) {
      const idx = this.debrisCursor;
      this.debrisCursor = (idx + 1) % cap;
      const i3 = idx * 3;

      this.debrisActive[idx] = 1;
      this.debrisSettled[idx] = 0;
      this.debrisMatIdx[idx] = matIdx;
      this.debrisBldgIdx[idx] = bldgIdx;
      this.debrisLife[idx] = 0;
      // Longer lifetime so settled rubble piles remain visibly grounded
      this.debrisMaxLife[idx] = 4.5 + Math.random() * 4.0;
      this.debrisFloorY[idx] = floorY;
      this.debrisGroundY[idx] = groundY;

      this.debrisPos[i3] = origin.x + (Math.random() - 0.5) * 0.95;
      this.debrisPos[i3 + 1] = Math.max(floorY + 0.14, origin.y + (Math.random() - 0.5) * 0.9);
      this.debrisPos[i3 + 2] = origin.z + (Math.random() - 0.5) * 0.95;

      const spread = 3.0 * speedScale;
      const impulse = (material === 'concrete' ? 1.85 : material === 'brick' ? 2.1 : 2.5) * speedScale;
      this.debrisVel[i3] =
        dir.x * impulse * (0.9 + Math.random() * 1.1) + (Math.random() - 0.5) * spread;
      this.debrisVel[i3 + 1] = 1.2 + Math.random() * 3.4 * speedScale;
      this.debrisVel[i3 + 2] =
        dir.z * impulse * (0.9 + Math.random() * 1.1) + (Math.random() - 0.5) * spread;

      this.debrisRot[i3] = Math.random() * Math.PI * 2;
      this.debrisRot[i3 + 1] = Math.random() * Math.PI * 2;
      this.debrisRot[i3 + 2] = Math.random() * Math.PI * 2;

      const spin = material === 'brick' ? 13 : material === 'concrete' ? 9.5 : 11.5;
      this.debrisRotVel[i3] = (Math.random() - 0.5) * spin;
      this.debrisRotVel[i3 + 1] = (Math.random() - 0.5) * spin;
      this.debrisRotVel[i3 + 2] = (Math.random() - 0.5) * spin;

      const baseSc = (0.48 + Math.random() * 1.05) * Math.min(1.55, 0.78 + speedScale * 0.24);
      const sx = baseSc * (0.72 + Math.random() * 0.65);
      const sy = baseSc * (0.42 + Math.random() * 0.48);
      const sz = baseSc * (0.68 + Math.random() * 0.62);
      this.debrisScale[i3] = sx;
      this.debrisScale[i3 + 1] = sy;
      this.debrisScale[i3 + 2] = sz;
      // Accurate resting half-height so settled chunks sit flush on floor/ground
      this.debrisHalfH[idx] = 0.095 * Math.min(sx, sy, sz);

      this._color.setHex(baseHex);
      this._color.offsetHSL(0, (Math.random() - 0.5) * 0.04, (Math.random() - 0.5) * 0.14);
      this.debrisMesh.setColorAt(idx, this._color);
      dirtyColor = true;
    }

    if (dirtyColor && this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
  }

  private spawnGlassShards(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    count: number,
    speedScale: number,
    floorY: number,
    groundY = 0,
    bldgIdx = -1
  ): void {
    const cap = BuildingDestructionSystem.GLASS_CAP;
    let dirtyColor = false;

    for (let n = 0; n < count; n++) {
      const idx = this.glassCursor;
      this.glassCursor = (idx + 1) % cap;
      const i3 = idx * 3;

      this.glassActive[idx] = 1;
      this.glassSettled[idx] = 0;
      this.glassBldgIdx[idx] = bldgIdx;
      this.glassLife[idx] = 0;
      this.glassMaxLife[idx] = 3.6 + Math.random() * 3.0;
      this.glassFloorY[idx] = floorY;
      this.glassGroundY[idx] = groundY;

      this.glassPos[i3] = origin.x + (Math.random() - 0.5) * 1.1;
      this.glassPos[i3 + 1] = Math.max(floorY + 0.08, origin.y + (Math.random() - 0.5) * 1.1);
      this.glassPos[i3 + 2] = origin.z + (Math.random() - 0.5) * 1.1;

      // Brisk, high-velocity crystalline scatter
      const spread = 3.8 * speedScale;
      this.glassVel[i3] =
        dir.x * speedScale * (3.2 + Math.random() * 4.2) + (Math.random() - 0.5) * spread;
      this.glassVel[i3 + 1] = 0.9 + Math.random() * 3.0 * speedScale;
      this.glassVel[i3 + 2] =
        dir.z * speedScale * (3.2 + Math.random() * 4.2) + (Math.random() - 0.5) * spread;

      this.glassRot[i3] = Math.random() * Math.PI * 2;
      this.glassRot[i3 + 1] = Math.random() * Math.PI * 2;
      this.glassRot[i3 + 2] = Math.random() * Math.PI * 2;

      this.glassRotVel[i3] = (Math.random() - 0.5) * 22;
      this.glassRotVel[i3 + 1] = (Math.random() - 0.5) * 22;
      this.glassRotVel[i3 + 2] = (Math.random() - 0.5) * 22;

      const sc = 0.42 + Math.random() * 1.05;
      this.glassScale[i3] = sc * (0.6 + Math.random() * 0.85);
      this.glassScale[i3 + 1] = 1.0;
      this.glassScale[i3 + 2] = sc * (0.6 + Math.random() * 0.85);

      // Subtle crystalline cyan-white specular glint variation
      const glint = Math.random() > 0.72 ? 0xffffff : 0xc2effa;
      this._color.setHex(glint);
      this._color.offsetHSL((Math.random() - 0.5) * 0.03, 0, (Math.random() - 0.5) * 0.08);
      this.glassMesh.setColorAt(idx, this._color);
      dirtyColor = true;
    }

    if (dirtyColor && this.glassMesh.instanceColor) {
      this.glassMesh.instanceColor.needsUpdate = true;
    }
  }

  private spawnDustBurst(
    origin: THREE.Vector3,
    material: DestructiblePanelMaterial,
    count: number,
    scaleBoost: number,
    baseLifetime = 3.2,
    floorY = 0
  ): void {
    const cap = BuildingDestructionSystem.DUST_CAP;
    const baseHex = MATERIAL_DUST_HEX[material];
    let dirtyColor = false;

    for (let n = 0; n < count; n++) {
      const idx = this.dustCursor;
      this.dustCursor = (idx + 1) % cap;
      const i3 = idx * 3;

      this.dustActive[idx] = 1;
      this.dustLife[idx] = 0;
      this.dustMaxLife[idx] = baseLifetime * (0.78 + Math.random() * 0.52);
      this.dustStartScale[idx] = (0.65 + Math.random() * 0.55) * scaleBoost;
      this.dustEndScale[idx] = (2.8 + Math.random() * 2.4) * scaleBoost;
      this.dustPeakOpacity[idx] = Math.min(0.68, (0.34 + Math.random() * 0.22) * Math.min(1.25, 0.85 + scaleBoost * 0.12));
      this.dustDrag[idx] = 1.15 + Math.random() * 0.55;
      this.dustBuoyancy[idx] = 0.16 + Math.random() * 0.24;
      this.dustFloorY[idx] = floorY;

      this.dustPos[i3] = origin.x + (Math.random() - 0.5) * 1.2 * scaleBoost;
      this.dustPos[i3 + 1] = Math.max(floorY + 0.35, origin.y + (Math.random() - 0.5) * 0.85 * scaleBoost);
      this.dustPos[i3 + 2] = origin.z + (Math.random() - 0.5) * 1.2 * scaleBoost;

      const ang = Math.random() * Math.PI * 2;
      const radSpd = (0.7 + Math.random() * 1.8) * scaleBoost;
      this.dustVel[i3] = Math.cos(ang) * radSpd;
      this.dustVel[i3 + 1] = 0.45 + Math.random() * 1.25 * Math.min(1.8, scaleBoost);
      this.dustVel[i3 + 2] = Math.sin(ang) * radSpd;

      this.dustParams[idx * 2] = 0;
      this.dustParams[idx * 2 + 1] = Math.random() * Math.PI * 2;
      this.dustSpinVel[idx] = (Math.random() - 0.5) * 0.45;

      this._color.setHex(baseHex);
      this._color.offsetHSL(0, 0, (Math.random() - 0.5) * 0.12);
      this.dustMesh.setColorAt(idx, this._color);
      dirtyColor = true;
    }

    if (dirtyColor && this.dustMesh.instanceColor) {
      this.dustMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Multi-stage volumetric pyroclastic dust plume for building collapses:
   * 1. Dense low base-surge clouds rolling rapidly outward along the street canyon (6–10s)
   * 2. Mid-altitude expanding dark ash core
   * 3. Buoyant upper sunlit pulverized concrete billows
   */
  private spawnPyroclasticPlume(
    center: THREE.Vector3,
    bounds: THREE.Box3,
    count: number,
    intensity: number
  ): void {
    const cap = BuildingDestructionSystem.DUST_CAP;
    const footW = Math.max(4, bounds.max.x - bounds.min.x);
    const footD = Math.max(4, bounds.max.z - bounds.min.z);
    const baseY = bounds.min.y;
    let dirtyColor = false;

    for (let n = 0; n < count; n++) {
      const idx = this.dustCursor;
      this.dustCursor = (idx + 1) % cap;
      const i3 = idx * 3;

      const stage = n % 3; // 0 = rolling base surge, 1 = mid dense core, 2 = rising sunlit crown
      const ang = (n / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);

      this.dustActive[idx] = 1;
      this.dustLife[idx] = 0;
      // 6–10 seconds natural persistence and fade
      this.dustMaxLife[idx] = 6.2 + Math.random() * 3.8;
      this.dustFloorY[idx] = baseY;

      if (stage === 0) {
        // Rolling street-level pyroclastic base surge
        this.dustPos[i3] = center.x + cosA * footW * (0.28 + Math.random() * 0.28);
        this.dustPos[i3 + 1] = baseY + 0.8 + Math.random() * 1.6;
        this.dustPos[i3 + 2] = center.z + sinA * footD * (0.28 + Math.random() * 0.28);

        const surgeSpd = (3.8 + Math.random() * 4.2) * intensity;
        this.dustVel[i3] = cosA * surgeSpd;
        this.dustVel[i3 + 1] = 0.25 + Math.random() * 0.85;
        this.dustVel[i3 + 2] = sinA * surgeSpd;

        this.dustStartScale[idx] = (1.9 + Math.random() * 1.2) * intensity;
        this.dustEndScale[idx] = (6.8 + Math.random() * 4.4) * intensity;
        this.dustPeakOpacity[idx] = 0.56 + Math.random() * 0.18;
        this.dustDrag[idx] = 0.58 + Math.random() * 0.25;
        this.dustBuoyancy[idx] = 0.14 + Math.random() * 0.14;
        this._color.setHex(0xaba79f);
      } else if (stage === 1) {
        // Dense mid-altitude concrete/masonry ash core
        this.dustPos[i3] = center.x + (Math.random() - 0.5) * footW * 0.72;
        this.dustPos[i3 + 1] = baseY + 2.2 + Math.random() * 3.6;
        this.dustPos[i3 + 2] = center.z + (Math.random() - 0.5) * footD * 0.72;

        const outSpd = (1.8 + Math.random() * 2.6) * intensity;
        this.dustVel[i3] = cosA * outSpd;
        this.dustVel[i3 + 1] = 0.9 + Math.random() * 1.7;
        this.dustVel[i3 + 2] = sinA * outSpd;

        this.dustStartScale[idx] = (2.2 + Math.random() * 1.4) * intensity;
        this.dustEndScale[idx] = (7.4 + Math.random() * 4.2) * intensity;
        this.dustPeakOpacity[idx] = 0.52 + Math.random() * 0.16;
        this.dustDrag[idx] = 0.72 + Math.random() * 0.3;
        this.dustBuoyancy[idx] = 0.26 + Math.random() * 0.2;
        this._color.setHex(0x8e8d88);
      } else {
        // Rising lighter pulverized gypsum/concrete crown
        this.dustPos[i3] = center.x + (Math.random() - 0.5) * footW * 0.65;
        this.dustPos[i3 + 1] = baseY + 3.4 + Math.random() * 4.5;
        this.dustPos[i3 + 2] = center.z + (Math.random() - 0.5) * footD * 0.65;

        const driftSpd = (1.1 + Math.random() * 1.9) * intensity;
        this.dustVel[i3] = cosA * driftSpd;
        this.dustVel[i3 + 1] = 1.6 + Math.random() * 2.4;
        this.dustVel[i3 + 2] = sinA * driftSpd;

        this.dustStartScale[idx] = (1.8 + Math.random() * 1.3) * intensity;
        this.dustEndScale[idx] = (6.4 + Math.random() * 3.8) * intensity;
        this.dustPeakOpacity[idx] = 0.42 + Math.random() * 0.16;
        this.dustDrag[idx] = 0.65 + Math.random() * 0.28;
        this.dustBuoyancy[idx] = 0.34 + Math.random() * 0.22;
        this._color.setHex(0xc4c0b8);
      }

      this.dustParams[idx * 2] = 0;
      this.dustParams[idx * 2 + 1] = Math.random() * Math.PI * 2;
      this.dustSpinVel[idx] = (Math.random() - 0.5) * 0.34;

      this._color.offsetHSL(0, 0, (Math.random() - 0.5) * 0.08);
      this.dustMesh.setColorAt(idx, this._color);
      dirtyColor = true;
    }

    if (dirtyColor && this.dustMesh.instanceColor) {
      this.dustMesh.instanceColor.needsUpdate = true;
    }
  }

  private spawnRebarBurst(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    count: number,
    speedScale: number,
    floorY: number,
    groundY = 0,
    bldgIdx = -1
  ): void {
    const cap = BuildingDestructionSystem.REBAR_CAP;

    for (let n = 0; n < count; n++) {
      const idx = this.rebarCursor;
      this.rebarCursor = (idx + 1) % cap;
      const i3 = idx * 3;

      this.rebarActive[idx] = 1;
      this.rebarSettled[idx] = 0;
      this.rebarBldgIdx[idx] = bldgIdx;
      this.rebarLife[idx] = 0;
      this.rebarMaxLife[idx] = 5.5 + Math.random() * 3.5;
      this.rebarFloorY[idx] = floorY;
      this.rebarGroundY[idx] = groundY;

      this.rebarPos[i3] = origin.x + (Math.random() - 0.5) * 1.4;
      this.rebarPos[i3 + 1] = Math.max(floorY + 0.15, origin.y + (Math.random() - 0.5) * 1.1);
      this.rebarPos[i3 + 2] = origin.z + (Math.random() - 0.5) * 1.4;

      const spread = 2.4 * speedScale;
      this.rebarVel[i3] =
        dir.x * speedScale * (1.6 + Math.random() * 2.1) + (Math.random() - 0.5) * spread;
      this.rebarVel[i3 + 1] = 1.6 + Math.random() * 3.4 * speedScale;
      this.rebarVel[i3 + 2] =
        dir.z * speedScale * (1.6 + Math.random() * 2.1) + (Math.random() - 0.5) * spread;

      this.rebarRot[i3] = Math.random() * Math.PI * 2;
      this.rebarRot[i3 + 1] = Math.random() * Math.PI * 2;
      this.rebarRot[i3 + 2] = Math.random() * Math.PI * 2;

      this.rebarRotVel[i3] = (Math.random() - 0.5) * 8.5;
      this.rebarRotVel[i3 + 1] = (Math.random() - 0.5) * 8.5;
      this.rebarRotVel[i3 + 2] = (Math.random() - 0.5) * 8.5;

      this.rebarScale[idx] = 0.72 + Math.random() * 0.85;
    }
  }

  // ==========================================================================
  // Surface Resolution Helper (O(1) per particle — prevents floating debris)
  // ==========================================================================

  private resolveSupportSurfaceY(
    px: number,
    pz: number,
    floorY: number,
    groundY: number,
    bldgIdx: number
  ): number {
    if (floorY <= groundY + 0.05 || bldgIdx < 0 || bldgIdx >= this.buildings.length) {
      return groundY;
    }
    const bState = this.buildings[bldgIdx];
    if (bState.collapseState !== 'intact') {
      return groundY;
    }
    const b = bState.ref.bounds;
    if (px >= b.min.x && px <= b.max.x && pz >= b.min.z && pz <= b.max.z) {
      return floorY;
    }
    return groundY;
  }

  // ==========================================================================
  // Per-Frame Update (Zero Heap Allocations)
  // ==========================================================================

  public update(dt: number): void {
    if (this.disposed) return;
    const clampedDt = Math.min(Math.max(dt, 0), 0.05);
    if (clampedDt <= 0) return;

    this.updateCollapsingBuildings(clampedDt);
    this.updateDebrisPool(clampedDt);
    this.updateGlassPool(clampedDt);
    this.updateDustPool(clampedDt);
    this.updateRebarPool(clampedDt);
  }

  private updateCollapsingBuildings(dt: number): void {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.collapseState === 'intact' || b.collapseState === 'settled') continue;

      b.collapseTimer += dt;
      if (b.impactBurstCooldown > 0) b.impactBurstCooldown -= dt;

      if (b.collapseState === 'groan') {
        // Accelerating structural shudder + subtle downward buckle toward damaged side
        const progress = Math.min(1, b.collapseTimer / GROAN_PHASE_DURATION);
        const amp = 0.045 + progress * progress * 0.14;
        const sag = progress * progress * 0.14;
        const pieces = b.fallingPieces;
        for (let p = 0; p < pieces.length; p++) {
          const fp = pieces[p];
          const phase = b.collapseTimer * 44 + p * 1.7;
          fp.obj.position.x = fp.origX + Math.sin(phase) * amp + b.tiltBiasX * sag * 0.5;
          fp.obj.position.y = fp.origY - sag * (0.4 + fp.floor * 0.15);
          fp.obj.position.z = fp.origZ + Math.cos(phase * 1.13) * amp + b.tiltBiasZ * sag * 0.5;
        }

        b.dustBurstTimer += dt;
        if (b.dustBurstTimer >= 0.15) {
          b.dustBurstTimer = 0;
          const bw = b.ref.bounds.max.x - b.ref.bounds.min.x;
          const bd = b.ref.bounds.max.z - b.ref.bounds.min.z;
          this._vecC.set(
            b.ref.center.x + (Math.random() - 0.5) * bw * 0.7,
            b.ref.bounds.min.y + 1.2 + Math.random() * 2.2,
            b.ref.center.z + (Math.random() - 0.5) * bd * 0.7
          );
          this.spawnDustBurst(this._vecC, 'concrete', 5, 1.55, 4.8, b.ref.bounds.min.y);
          this._vecA.set(b.tiltBiasX * 0.4, 0.3, b.tiltBiasZ * 0.4).normalize();
          this.spawnDebrisBurst(this._vecC, this._vecA, 'concrete', 5, 0.75, b.ref.bounds.min.y, b.ref.bounds.min.y, -1);
        }

        if (b.collapseTimer >= GROAN_PHASE_DURATION) {
          this.beginCollapseFall(b);
        }
      } else if (b.collapseState === 'falling') {
        const pieces = b.fallingPieces;
        const floorH = Math.max(2.6, b.ref.floorHeight || 3.5);
        const baseY = b.ref.bounds.min.y;
        let stillFalling = 0;

        for (let p = 0; p < pieces.length; p++) {
          const fp = pieces[p];
          if (fp.hitGround) continue;

          if (b.collapseTimer < fp.delay) {
            stillFalling++;
            continue;
          }

          // True gravitational acceleration (0.5 * g * t^2 via semi-implicit Euler, g = 9.81 m/s^2)
          fp.fallTime += dt;
          fp.velY -= GRAVITY * dt;
          fp.obj.position.y += fp.velY * dt;
          fp.obj.position.x += fp.velX * dt;
          fp.obj.position.z += fp.velZ * dt;

          // Asymmetric structural lean accelerating as supports shear away
          const tiltScale = Math.min(1.6, 0.65 + fp.fallTime * 0.85);
          fp.obj.rotation.x += fp.tiltDirX * fp.tiltRate * tiltScale * dt;
          fp.obj.rotation.z += fp.tiltDirZ * fp.tiltRate * tiltScale * dt;

          // Intermediate floor-slab crush fracture bursts as upper stories pancake through lower ones
          if (fp.obj.position.y <= fp.nextImpactY && b.impactBurstCooldown <= 0) {
            fp.nextImpactY -= floorH;
            b.impactBurstCooldown = 0.08;
            this._vecC.set(fp.obj.position.x, Math.max(baseY + 0.8, fp.obj.position.y), fp.obj.position.z);
            this._vecA.set(b.tiltBiasX * 0.6 + (Math.random() - 0.5) * 0.8, 0.6, b.tiltBiasZ * 0.6 + (Math.random() - 0.5) * 0.8).normalize();
            this.spawnDebrisBurst(this._vecC, this._vecA, 'concrete', 5, 1.35, baseY, baseY, -1);
            this.spawnDustBurst(this._vecC, 'concrete', 4, 2.0, 6.8, baseY);
          }

          if (fp.obj.position.y <= fp.targetFloorY) {
            fp.hitGround = true;
            fp.obj.visible = false;
            // Localized slab-impact fracture burst at ground contact
            if (b.impactBurstCooldown <= 0) {
              b.impactBurstCooldown = 0.07;
              this._vecC.set(fp.obj.position.x, baseY + 0.6, fp.obj.position.z);
              this._vecA.set((Math.random() - 0.5) * 1.2, 0.85, (Math.random() - 0.5) * 1.2).normalize();
              this.spawnDebrisBurst(this._vecC, this._vecA, 'concrete', 6, 1.5, baseY, baseY, -1);
              this.spawnDustBurst(this._vecC, 'concrete', 4, 2.4, 7.2, baseY);
            }
          } else {
            stillFalling++;
          }
        }

        b.dustBurstTimer += dt;
        if (b.dustBurstTimer >= 0.16) {
          b.dustBurstTimer = 0;
          this.spawnPyroclasticPlume(b.ref.center, b.ref.bounds, 9, 1.05);
          const bw = b.ref.bounds.max.x - b.ref.bounds.min.x;
          const bd = b.ref.bounds.max.z - b.ref.bounds.min.z;
          this._vecC.set(
            b.ref.center.x + (Math.random() - 0.5) * bw * 0.72,
            baseY + 1.0 + Math.random() * 2.5,
            b.ref.center.z + (Math.random() - 0.5) * bd * 0.72
          );
          this._vecA.set((Math.random() - 0.5) * 0.9, 0.8, (Math.random() - 0.5) * 0.9).normalize();
          this.spawnDebrisBurst(this._vecC, this._vecA, 'concrete', 7, 1.45, baseY, baseY, -1);
        }

        if (stillFalling === 0 || b.collapseTimer >= b.collapseDuration) {
          this.settleBuildingCollapse(b);
        }
      }
    }
  }

  private updateDebrisPool(dt: number): void {
    const cap = BuildingDestructionSystem.DEBRIS_CAP;
    let dirty = false;

    for (let i = 0; i < cap; i++) {
      if (this.debrisActive[i] === 0) continue;
      dirty = true;

      const life = this.debrisLife[i] + dt;
      this.debrisLife[i] = life;
      const maxLife = this.debrisMaxLife[i];

      if (life >= maxLife) {
        this.debrisActive[i] = 0;
        this.debrisSettled[i] = 0;
        this.debrisMesh.setMatrixAt(i, this._zeroMat);
        continue;
      }

      const i3 = i * 3;
      const halfH = this.debrisHalfH[i];
      const t = life / maxLife;
      const fade = t > 0.82 ? Math.max(0.001, 1 - (t - 0.82) / 0.18) : 1.0;

      let px = this.debrisPos[i3];
      let py = this.debrisPos[i3 + 1];
      let pz = this.debrisPos[i3 + 2];
      let rx = this.debrisRot[i3];
      let ry = this.debrisRot[i3 + 1];
      let rz = this.debrisRot[i3 + 2];

      const surfaceY = this.resolveSupportSurfaceY(
        px,
        pz,
        this.debrisFloorY[i],
        this.debrisGroundY[i],
        this.debrisBldgIdx[i]
      );

      // Re-wake settled debris if its supporting floor collapsed beneath it
      if (this.debrisSettled[i] === 1 && py > surfaceY + halfH + 0.12) {
        this.debrisSettled[i] = 0;
      }

      if (this.debrisSettled[i] === 0) {
        const phys = DEBRIS_PHYSICS[this.debrisMatIdx[i]] ?? DEBRIS_PHYSICS[2];
        let vx = this.debrisVel[i3];
        let vy = this.debrisVel[i3 + 1];
        let vz = this.debrisVel[i3 + 2];

        // True gravity (-9.81 m/s^2) + velocity-dependent quadratic air drag
        const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
        const airDamp = 1 / (1 + phys.airDrag * speed * dt);
        vx *= airDamp;
        vy = (vy - GRAVITY * dt) * airDamp;
        vz *= airDamp;

        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        const angAirDamp = Math.max(0, 1 - phys.airAngDrag * dt);
        this.debrisRotVel[i3] *= angAirDamp;
        this.debrisRotVel[i3 + 1] *= angAirDamp;
        this.debrisRotVel[i3 + 2] *= angAirDamp;

        const restY = surfaceY + halfH;
        if (py <= restY) {
          py = restY;
          if (vy < -0.52) {
            // Material-accurate inelastic bounce & high ground friction
            vy = -vy * phys.restitution;
            vx *= phys.impactFriction;
            vz *= phys.impactFriction;
            this.debrisRotVel[i3] *= phys.angDamping;
            this.debrisRotVel[i3 + 1] *= phys.angDamping;
            this.debrisRotVel[i3 + 2] *= phys.angDamping;
          } else {
            // Rolling / sliding friction settling flush on the floor
            vy = 0;
            const slide = Math.max(0, 1 - phys.slideFriction * dt);
            vx *= slide;
            vz *= slide;
            this.debrisRotVel[i3] *= slide;
            this.debrisRotVel[i3 + 1] *= slide;
            this.debrisRotVel[i3 + 2] *= slide;

            if (vx * vx + vz * vz < 0.035) {
              vx = 0;
              vz = 0;
              this.debrisRotVel[i3] = 0;
              this.debrisRotVel[i3 + 1] = 0;
              this.debrisRotVel[i3 + 2] = 0;
              this.debrisSettled[i] = 1;
            }
          }
        }

        this.debrisPos[i3] = px;
        this.debrisPos[i3 + 1] = py;
        this.debrisPos[i3 + 2] = pz;
        this.debrisVel[i3] = vx;
        this.debrisVel[i3 + 1] = vy;
        this.debrisVel[i3 + 2] = vz;

        rx = this.debrisRot[i3] += this.debrisRotVel[i3] * dt;
        ry = this.debrisRot[i3 + 1] += this.debrisRotVel[i3 + 1] * dt;
        rz = this.debrisRot[i3 + 2] += this.debrisRotVel[i3 + 2] * dt;
      } else {
        // Keep settled debris flush on the surface even as it fades out
        py = surfaceY + halfH * fade;
      }

      this._vecA.set(px, py, pz);
      this._euler.set(rx, ry, rz);
      this._quat.setFromEuler(this._euler);
      this._scaleVec.set(
        this.debrisScale[i3] * fade,
        this.debrisScale[i3 + 1] * fade,
        this.debrisScale[i3 + 2] * fade
      );
      this._mat4.compose(this._vecA, this._quat, this._scaleVec);
      this.debrisMesh.setMatrixAt(i, this._mat4);
    }

    if (dirty) this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  private updateGlassPool(dt: number): void {
    const cap = BuildingDestructionSystem.GLASS_CAP;
    const phys = DEBRIS_PHYSICS[3];
    const restOffset = 0.008; // Flush thickness of flat resting glass shard
    let dirty = false;

    for (let i = 0; i < cap; i++) {
      if (this.glassActive[i] === 0) continue;
      dirty = true;

      const life = this.glassLife[i] + dt;
      this.glassLife[i] = life;
      const maxLife = this.glassMaxLife[i];

      if (life >= maxLife) {
        this.glassActive[i] = 0;
        this.glassSettled[i] = 0;
        this.glassMesh.setMatrixAt(i, this._zeroMat);
        continue;
      }

      const i3 = i * 3;
      const t = life / maxLife;
      const fade = t > 0.80 ? Math.max(0.001, 1 - (t - 0.80) / 0.20) : 1.0;

      let px = this.glassPos[i3];
      let py = this.glassPos[i3 + 1];
      let pz = this.glassPos[i3 + 2];
      let rx = this.glassRot[i3];
      let ry = this.glassRot[i3 + 1];
      let rz = this.glassRot[i3 + 2];

      const surfaceY = this.resolveSupportSurfaceY(
        px,
        pz,
        this.glassFloorY[i],
        this.glassGroundY[i],
        this.glassBldgIdx[i]
      );

      if (this.glassSettled[i] === 1 && py > surfaceY + restOffset + 0.12) {
        this.glassSettled[i] = 0;
      }

      if (this.glassSettled[i] === 0) {
        let vx = this.glassVel[i3];
        let vy = this.glassVel[i3 + 1];
        let vz = this.glassVel[i3 + 2];

        const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
        const airDamp = 1 / (1 + phys.airDrag * speed * dt);
        vx *= airDamp;
        vy = (vy - GRAVITY * dt) * airDamp;
        vz *= airDamp;

        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        const restY = surfaceY + restOffset;
        if (py <= restY) {
          py = restY;
          if (vy < -0.5) {
            vy = -vy * phys.restitution;
            vx *= phys.impactFriction;
            vz *= phys.impactFriction;
            this.glassRotVel[i3] *= phys.angDamping;
            this.glassRotVel[i3 + 1] *= phys.angDamping;
            this.glassRotVel[i3 + 2] *= phys.angDamping;
          } else {
            vy = 0;
            const slide = Math.max(0, 1 - phys.slideFriction * dt);
            vx *= slide;
            vz *= slide;
            // Flatten glass shard onto the floor (rx -> 0, rz -> 0) so shards never stick up
            rx *= Math.max(0, 1 - 12 * dt);
            rz *= Math.max(0, 1 - 12 * dt);
            this.glassRotVel[i3] = 0;
            this.glassRotVel[i3 + 1] *= slide;
            this.glassRotVel[i3 + 2] = 0;

            if (vx * vx + vz * vz < 0.04) {
              vx = 0;
              vz = 0;
              rx = 0;
              rz = 0;
              this.glassRotVel[i3 + 1] = 0;
              this.glassSettled[i] = 1;
            }
          }
        }

        this.glassPos[i3] = px;
        this.glassPos[i3 + 1] = py;
        this.glassPos[i3 + 2] = pz;
        this.glassVel[i3] = vx;
        this.glassVel[i3 + 1] = vy;
        this.glassVel[i3 + 2] = vz;

        rx = this.glassRot[i3] = rx + this.glassRotVel[i3] * dt;
        ry = this.glassRot[i3 + 1] = ry + this.glassRotVel[i3 + 1] * dt;
        rz = this.glassRot[i3 + 2] = rz + this.glassRotVel[i3 + 2] * dt;
      } else {
        py = surfaceY + restOffset;
      }

      this._vecA.set(px, py, pz);
      this._euler.set(rx, ry, rz);
      this._quat.setFromEuler(this._euler);
      this._scaleVec.set(
        this.glassScale[i3] * fade,
        this.glassScale[i3 + 1] * fade,
        this.glassScale[i3 + 2] * fade
      );
      this._mat4.compose(this._vecA, this._quat, this._scaleVec);
      this.glassMesh.setMatrixAt(i, this._mat4);
    }

    if (dirty) this.glassMesh.instanceMatrix.needsUpdate = true;
  }

  private updateDustPool(dt: number): void {
    const cap = BuildingDestructionSystem.DUST_CAP;
    let dirty = false;

    for (let i = 0; i < cap; i++) {
      if (this.dustActive[i] === 0) continue;
      dirty = true;

      const life = this.dustLife[i] + dt;
      this.dustLife[i] = life;
      const maxLife = this.dustMaxLife[i];

      if (life >= maxLife) {
        this.dustActive[i] = 0;
        this.dustParams[i * 2] = 0;
        this.dustMesh.setMatrixAt(i, this._zeroMat);
        continue;
      }

      const i3 = i * 3;
      // Exponential air drag deceleration + gentle thermal buoyancy rise
      const dragFactor = Math.exp(-this.dustDrag[i] * dt);
      const vx = (this.dustVel[i3] *= dragFactor);
      const vy = (this.dustVel[i3 + 1] = this.dustVel[i3 + 1] * dragFactor + this.dustBuoyancy[i] * dt);
      const vz = (this.dustVel[i3 + 2] *= dragFactor);

      const px = (this.dustPos[i3] += vx * dt);
      let py = (this.dustPos[i3 + 1] += vy * dt);
      const pz = (this.dustPos[i3 + 2] += vz * dt);

      const t = life / maxLife;
      // Rapid initial billowing expansion, then slow natural drift & smooth alpha fade
      const expand = 1 - Math.pow(1 - t, 2.4);
      const sc = this.dustStartScale[i] + (this.dustEndScale[i] - this.dustStartScale[i]) * expand;

      // Keep puff center high enough so base-surge clouds roll smoothly along the street
      const minCenterY = this.dustFloorY[i] + sc * 0.28;
      if (py < minCenterY) {
        py = minCenterY;
        this.dustPos[i3 + 1] = py;
      }

      // Smooth fade-in (0..8%) and long natural dissipation (18%..100%)
      const fadeIn = Math.min(1, t / 0.08);
      const fadeOut = t > 0.18 ? Math.pow(Math.max(0, 1 - (t - 0.18) / 0.82), 1.45) : 1.0;
      const opacity = this.dustPeakOpacity[i] * fadeIn * fadeOut;

      this.dustParams[i * 2] = opacity;
      this.dustParams[i * 2 + 1] += this.dustSpinVel[i] * dt;

      this._vecA.set(px, py, pz);
      this._quat.identity();
      this._scaleVec.set(sc, sc * 0.92, sc);
      this._mat4.compose(this._vecA, this._quat, this._scaleVec);
      this.dustMesh.setMatrixAt(i, this._mat4);
    }

    if (dirty) {
      this.dustMesh.instanceMatrix.needsUpdate = true;
      this.dustParamsAttr.needsUpdate = true;
    }
  }

  private updateRebarPool(dt: number): void {
    const cap = BuildingDestructionSystem.REBAR_CAP;
    const phys = DEBRIS_PHYSICS[4];
    const restOffset = 0.022;
    let dirty = false;

    for (let i = 0; i < cap; i++) {
      if (this.rebarActive[i] === 0) continue;
      dirty = true;

      const life = this.rebarLife[i] + dt;
      this.rebarLife[i] = life;
      const maxLife = this.rebarMaxLife[i];

      if (life >= maxLife) {
        this.rebarActive[i] = 0;
        this.rebarSettled[i] = 0;
        this.rebarMesh.setMatrixAt(i, this._zeroMat);
        continue;
      }

      const i3 = i * 3;
      const t = life / maxLife;
      const fade = t > 0.82 ? Math.max(0.001, 1 - (t - 0.82) / 0.18) : 1.0;

      let px = this.rebarPos[i3];
      let py = this.rebarPos[i3 + 1];
      let pz = this.rebarPos[i3 + 2];
      let rx = this.rebarRot[i3];
      let ry = this.rebarRot[i3 + 1];
      let rz = this.rebarRot[i3 + 2];

      const surfaceY = this.resolveSupportSurfaceY(
        px,
        pz,
        this.rebarFloorY[i],
        this.rebarGroundY[i],
        this.rebarBldgIdx[i]
      );

      if (this.rebarSettled[i] === 1 && py > surfaceY + restOffset + 0.12) {
        this.rebarSettled[i] = 0;
      }

      if (this.rebarSettled[i] === 0) {
        let vx = this.rebarVel[i3];
        let vy = this.rebarVel[i3 + 1];
        let vz = this.rebarVel[i3 + 2];

        const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
        const airDamp = 1 / (1 + phys.airDrag * speed * dt);
        vx *= airDamp;
        vy = (vy - GRAVITY * dt) * airDamp;
        vz *= airDamp;

        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;

        const restY = surfaceY + restOffset;
        if (py <= restY) {
          py = restY;
          if (vy < -0.65) {
            vy = -vy * phys.restitution;
            vx *= phys.impactFriction;
            vz *= phys.impactFriction;
            this.rebarRotVel[i3] *= phys.angDamping;
            this.rebarRotVel[i3 + 1] *= phys.angDamping;
            this.rebarRotVel[i3 + 2] *= phys.angDamping;
          } else {
            vy = 0;
            const slide = Math.max(0, 1 - phys.slideFriction * dt);
            vx *= slide;
            vz *= slide;
            // Flatten rebar rod horizontally onto the ground (rx -> 0, rz -> 0)
            rx *= Math.max(0, 1 - 10 * dt);
            rz *= Math.max(0, 1 - 10 * dt);
            this.rebarRotVel[i3] = 0;
            this.rebarRotVel[i3 + 1] *= slide;
            this.rebarRotVel[i3 + 2] = 0;

            if (vx * vx + vz * vz < 0.04) {
              vx = 0;
              vz = 0;
              rx = 0;
              rz = 0;
              this.rebarRotVel[i3 + 1] = 0;
              this.rebarSettled[i] = 1;
            }
          }
        }

        this.rebarPos[i3] = px;
        this.rebarPos[i3 + 1] = py;
        this.rebarPos[i3 + 2] = pz;
        this.rebarVel[i3] = vx;
        this.rebarVel[i3 + 1] = vy;
        this.rebarVel[i3 + 2] = vz;

        rx = this.rebarRot[i3] = rx + this.rebarRotVel[i3] * dt;
        ry = this.rebarRot[i3 + 1] = ry + this.rebarRotVel[i3 + 1] * dt;
        rz = this.rebarRot[i3 + 2] = rz + this.rebarRotVel[i3 + 2] * dt;
      } else {
        py = surfaceY + restOffset * fade;
      }

      const sc = this.rebarScale[i] * fade;
      this._vecA.set(px, py, pz);
      this._euler.set(rx, ry, rz);
      this._quat.setFromEuler(this._euler);
      this._scaleVec.set(sc, sc, sc);
      this._mat4.compose(this._vecA, this._quat, this._scaleVec);
      this.rebarMesh.setMatrixAt(i, this._mat4);
    }

    if (dirty) this.rebarMesh.instanceMatrix.needsUpdate = true;
  }

  // ==========================================================================
  // Collider & Shootable Cleanup Helpers
  // ==========================================================================

  private removeCollider(collider: ColliderBox): void {
    collider.box.makeEmpty();
    const idx = this.levelColliders.indexOf(collider);
    if (idx !== -1) {
      this.levelColliders.splice(idx, 1);
    }
  }

  private removeFromShootable(obj: THREE.Object3D): void {
    const idx = this.shootableMeshes.indexOf(obj);
    if (idx !== -1) {
      this.shootableMeshes.splice(idx, 1);
    }
  }

  // ==========================================================================
  // Disposal
  // ==========================================================================

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      for (let c = 0; c < b.remnantColliders.length; c++) {
        this.removeCollider(b.remnantColliders[c]);
      }
      for (let c = 0; c < b.rubbleColliders.length; c++) {
        this.removeCollider(b.rubbleColliders[c]);
      }
      for (let m = 0; m < b.remnantMeshes.length; m++) {
        this.removeFromShootable(b.remnantMeshes[m]);
      }
      for (let m = 0; m < b.rubbleMeshes.length; m++) {
        this.removeFromShootable(b.rubbleMeshes[m]);
      }
      b.fallingPieces.length = 0;
    }

    this.scene.remove(this.group);

    for (let i = 0; i < this.ownedGeos.length; i++) this.ownedGeos[i].dispose();
    for (let i = 0; i < this.ownedMats.length; i++) this.ownedMats[i].dispose();
    for (let i = 0; i < this.ownedTextures.length; i++) this.ownedTextures[i].dispose();

    this.ownedGeos.length = 0;
    this.ownedMats.length = 0;
    this.ownedTextures.length = 0;
    this.buildings.length = 0;
    this.buildingById.clear();
    this.panelByMesh.clear();
    this.panelById.clear();
  }
}

// ============================================================================
// Factory Helper
// ============================================================================

export function createBuildingDestructionSystem(
  scene: THREE.Scene,
  buildings: DestructibleBuildingRef[],
  levelColliders: ColliderBox[],
  shootableMeshes: THREE.Object3D[],
  callbacks: BuildingDestructionCallbacks = {}
): BuildingDestructionSystem {
  return new BuildingDestructionSystem(
    scene,
    buildings,
    levelColliders,
    shootableMeshes,
    callbacks
  );
}
