import * as THREE from 'three';
import type { ColliderBox } from '../types/bodycam';

export interface DestructibleWallSpec {
  id: string;
  position: [number, number, number]; // center X, base Y, center Z
  width: number;
  height: number;
  thickness: number;
  rotationY?: number;
  style: 'drywall' | 'brick' | 'concrete';
  maxHp?: number;
}

export interface DestructibleWallSystem {
  group: THREE.Group;
  shootableMeshes: THREE.Object3D[];
  colliders: ColliderBox[];
  registerBulletHit: (mesh: THREE.Object3D, point: THREE.Vector3, damage?: number) => boolean;
  registerBlast: (
    origin: THREE.Vector3,
    radius: number,
    power: number,
    levelColliders: ColliderBox[]
  ) => number;
  update: (dt: number) => void;
  dispose: () => void;
}

// ============================================================================
// Procedural Texture Generators
// ============================================================================

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createWallSkinTexture(
  style: 'drywall' | 'brick' | 'concrete',
  cracked: boolean
): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rnd = makeRng(
    (style === 'drywall' ? 0x1a2b3c : style === 'brick' ? 0x4d5e6f : 0x7a8b9c) ^
      (cracked ? 0x55aa55 : 0)
  );

  if (style === 'drywall') {
    ctx.fillStyle = cracked ? '#9d988e' : '#c6c1b7';
    ctx.fillRect(0, 0, size, size);

    // Subtle drywall plaster mottling & roller stipple
    for (let i = 0; i < 900; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const r = 1 + rnd() * 3.5;
      const v = 165 + Math.floor(rnd() * 38) - (cracked ? 24 : 0);
      ctx.fillStyle = `rgba(${v},${v - 3},${v - 9},0.16)`;
      ctx.fillRect(x, y, r, r);
    }

    // Vertical taped joint seam
    ctx.fillStyle = 'rgba(130, 125, 118, 0.25)';
    ctx.fillRect(size * 0.5 - 4, 0, 8, size);

    // Baseboard scuff & grime near bottom
    const grime = ctx.createLinearGradient(0, size * 0.72, 0, size);
    grime.addColorStop(0, 'rgba(55, 50, 44, 0)');
    grime.addColorStop(1, 'rgba(42, 38, 34, 0.34)');
    ctx.fillStyle = grime;
    ctx.fillRect(0, size * 0.72, size, size * 0.28);
  } else if (style === 'brick') {
    // Mortar bed
    ctx.fillStyle = cracked ? '#5a5650' : '#7b766e';
    ctx.fillRect(0, 0, size, size);

    const rows = 10;
    const cols = 4;
    const bh = size / rows;
    const bw = size / cols;
    const mortar = 3;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (bw * 0.5);
      for (let col = -1; col <= cols; col++) {
        const bx = col * bw + offset;
        const by = r * bh;
        const shade = (rnd() - 0.5) * 32 - (cracked ? 18 : 0);
        const rr = Math.max(50, Math.min(180, Math.floor(136 + shade)));
        const gg = Math.max(32, Math.min(120, Math.floor(66 + shade * 0.6)));
        const bb = Math.max(26, Math.min(100, Math.floor(52 + shade * 0.5)));
        ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
        ctx.fillRect(bx + mortar, by + mortar, bw - mortar * 2, bh - mortar * 2);

        // Kiln surface pitting
        for (let k = 0; k < 8; k++) {
          ctx.fillStyle =
            rnd() > 0.5 ? 'rgba(28,16,12,0.22)' : 'rgba(195,155,130,0.14)';
          ctx.fillRect(
            bx + mortar + rnd() * (bw - mortar * 2 - 4),
            by + mortar + rnd() * (bh - mortar * 2 - 3),
            3 + rnd() * 4,
            2 + rnd() * 2
          );
        }
      }
    }
  } else {
    // Poured architectural concrete with formwork seams & tie-rod holes
    ctx.fillStyle = cracked ? '#6b6d6c' : '#8a8d8b';
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 1200; i++) {
      const x = rnd() * size;
      const y = rnd() * size;
      const v = 95 + Math.floor(rnd() * 55) - (cracked ? 18 : 0);
      ctx.fillStyle = `rgba(${v},${v},${v - 2},0.22)`;
      ctx.fillRect(x, y, 2 + rnd() * 4, 2 + rnd() * 4);
    }

    // Formwork horizontal lift lines
    ctx.strokeStyle = 'rgba(42, 44, 44, 0.42)';
    ctx.lineWidth = 2;
    for (let y = 64; y < size; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }
    // Tie-rod holes
    ctx.fillStyle = 'rgba(30, 32, 32, 0.65)';
    for (let y = 32; y < size; y += 64) {
      for (let x = 48; x < size; x += 96) {
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (cracked) {
    // Jagged fracture webs & dark spall pockets
    for (let cIdx = 0; cIdx < 5; cIdx++) {
      let cx = 36 + rnd() * (size - 72);
      let cy = 36 + rnd() * (size - 72);

      // Spall crater
      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 18 + rnd() * 14);
      grad.addColorStop(0, 'rgba(18, 16, 15, 0.85)');
      grad.addColorStop(0.55, 'rgba(45, 42, 38, 0.48)');
      grad.addColorStop(1, 'rgba(45, 42, 38, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, 28, 0, Math.PI * 2);
      ctx.fill();

      // Radiating fracture lines
      const rays = 4 + Math.floor(rnd() * 4);
      for (let r = 0; r < rays; r++) {
        let ang = (r / rays) * Math.PI * 2 + (rnd() - 0.5) * 0.6;
        let x = cx;
        let y = cy;
        ctx.strokeStyle = 'rgba(16, 15, 14, 0.85)';
        ctx.lineWidth = 1.6 + rnd() * 1.6;
        ctx.beginPath();
        ctx.moveTo(x, y);
        const segs = 5 + Math.floor(rnd() * 5);
        for (let s = 0; s < segs; s++) {
          ang += (rnd() - 0.5) * 0.7;
          const step = 10 + rnd() * 16;
          x += Math.cos(ang) * step;
          y += Math.sin(ang) * step;
          ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createInsulationTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rnd = makeRng(0x98f12c);

  ctx.fillStyle = '#c4838a';
  ctx.fillRect(0, 0, size, size);

  // Fiberglass matted strands
  for (let i = 0; i < 480; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 6 + rnd() * 14;
    const ang = rnd() * Math.PI * 2;
    ctx.strokeStyle =
      rnd() > 0.45 ? 'rgba(225, 168, 174, 0.35)' : 'rgba(138, 82, 88, 0.32)';
    ctx.lineWidth = 1 + rnd() * 1.5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDustCloudTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const cx = size * 0.5;
  const cy = size * 0.5;

  const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, cx);
  grad.addColorStop(0, 'rgba(218, 212, 202, 0.92)');
  grad.addColorStop(0.42, 'rgba(190, 184, 174, 0.56)');
  grad.addColorStop(0.76, 'rgba(155, 150, 142, 0.18)');
  grad.addColorStop(1, 'rgba(140, 136, 130, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ============================================================================
// Internal Data Structures
// ============================================================================

interface SkinPanel {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  hp: number;
  maxHp: number;
  shattered: boolean;
  crackedApplied: boolean;
  segmentIndex: number; // 0 = left, 1 = center, 2 = right
  side: -1 | 1; // -1 = back, +1 = front
  wall: WallInstance;
}

interface WallInstance {
  spec: DestructibleWallSpec;
  root: THREE.Group;
  centerWorld: THREE.Vector3;
  collider: ColliderBox;
  hp: number;
  maxHp: number;
  breached: boolean;
  panels: SkinPanel[];
  breachRemovable: THREE.Object3D[]; // center studs/noggins/insulation/core removed on full breach
  breachStubs: THREE.Object3D[]; // jagged bent steel stubs revealed on full breach
}

interface DebrisParticle {
  active: boolean;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  floorY: number;
  baseScale: number;
}

interface DustPuff {
  active: boolean;
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
}

// ============================================================================
// Destructible Wall System Factory
// ============================================================================

export function createDestructibleWallSystem(
  specs: DestructibleWallSpec[]
): DestructibleWallSystem {
  const group = new THREE.Group();
  group.name = 'DestructibleWallSystem';

  const shootableMeshes: THREE.Object3D[] = [];
  const colliders: ColliderBox[] = [];
  const panelByMesh = new Map<THREE.Object3D, SkinPanel>();
  const walls: WallInstance[] = [];

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const trackTex = <T extends THREE.Texture>(t: T): T => {
    ownedTextures.push(t);
    return t;
  };

  // Shared procedural textures
  const skinTex = {
    drywall: {
      intact: trackTex(createWallSkinTexture('drywall', false)),
      cracked: trackTex(createWallSkinTexture('drywall', true)),
    },
    brick: {
      intact: trackTex(createWallSkinTexture('brick', false)),
      cracked: trackTex(createWallSkinTexture('brick', true)),
    },
    concrete: {
      intact: trackTex(createWallSkinTexture('concrete', false)),
      cracked: trackTex(createWallSkinTexture('concrete', true)),
    },
  };
  const insulationTex = trackTex(createInsulationTexture());
  const dustTex = trackTex(createDustCloudTexture());

  // Shared internal architectural materials
  const iBeamMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b4248,
      roughness: 0.52,
      metalness: 0.78,
    })
  );
  const gussetMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b535a,
      roughness: 0.48,
      metalness: 0.82,
    })
  );
  const boltMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9aa4ad,
      roughness: 0.32,
      metalness: 0.9,
    })
  );
  const galvStudMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8e969d,
      roughness: 0.42,
      metalness: 0.76,
    })
  );
  const timberStudMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x8b6743,
      roughness: 0.86,
      metalness: 0.04,
    })
  );
  const copperPipeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb86842,
      roughness: 0.34,
      metalness: 0.88,
    })
  );
  const conduitMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x737b82,
      roughness: 0.4,
      metalness: 0.84,
    })
  );
  const wireRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x9c2c24,
      roughness: 0.65,
      metalness: 0.1,
    })
  );
  const insulationMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: insulationTex,
      roughness: 0.96,
      metalness: 0.0,
    })
  );
  const rebarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c4338,
      roughness: 0.72,
      metalness: 0.65,
    })
  );
  const concreteCoreMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: skinTex.concrete.cracked,
      color: 0x7a7c7a,
      roughness: 0.94,
      metalness: 0.04,
    })
  );

  // Shared unit geometries for bolts, washers, screws, pipes, debris
  const hexBoltGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 6));
  hexBoltGeo.rotateX(Math.PI * 0.5);
  const washerGeo = trackGeo(new THREE.CylinderGeometry(0.02, 0.02, 0.004, 10));
  washerGeo.rotateX(Math.PI * 0.5);
  const screwGeo = trackGeo(new THREE.CylinderGeometry(0.007, 0.007, 0.008, 6));
  screwGeo.rotateX(Math.PI * 0.5);
  const debrisGeo = trackGeo(new THREE.DodecahedronGeometry(0.09, 0));

  // Scratch vectors (zero per-frame allocations)
  const tmpWorldPos = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpLocalPt = new THREE.Vector3();

  // ==========================================================================
  // Pooled Flying Debris & Dust Cloud Systems
  // ==========================================================================
  const DEBRIS_POOL_SIZE = 96;
  const debrisPool: DebrisParticle[] = [];
  let debrisCursor = 0;

  for (let i = 0; i < DEBRIS_POOL_SIZE; i++) {
    const mat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xb0aaa0,
        roughness: 0.9,
        metalness: 0.05,
        transparent: true,
        opacity: 1,
      })
    );
    const mesh = new THREE.Mesh(debrisGeo, mat);
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    debrisPool.push({
      active: false,
      mesh,
      mat,
      vel: new THREE.Vector3(),
      rotVel: new THREE.Vector3(),
      life: 0,
      maxLife: 1.4,
      floorY: 0.04,
      baseScale: 1,
    });
  }

  const DUST_POOL_SIZE = 48;
  const dustPool: DustPuff[] = [];
  let dustCursor = 0;

  for (let i = 0; i < DUST_POOL_SIZE; i++) {
    const mat = trackMat(
      new THREE.SpriteMaterial({
        map: dustTex,
        color: 0xd0cabf,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      })
    );
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    group.add(sprite);
    dustPool.push({
      active: false,
      sprite,
      mat,
      vel: new THREE.Vector3(),
      life: 0,
      maxLife: 1.2,
      startScale: 0.4,
      endScale: 2.2,
      baseOpacity: 0.55,
    });
  }

  const styleDebrisColor = (style: 'drywall' | 'brick' | 'concrete'): number =>
    style === 'brick' ? 0x8f4638 : style === 'concrete' ? 0x7e8180 : 0xc2bcb2;

  const styleDustColor = (style: 'drywall' | 'brick' | 'concrete'): number =>
    style === 'brick' ? 0xb58676 : style === 'concrete' ? 0x9ea2a0 : 0xd8d3c9;

  const spawnDebrisBurst = (
    origin: THREE.Vector3,
    pushDir: THREE.Vector3,
    style: 'drywall' | 'brick' | 'concrete',
    count: number,
    speedScale: number,
    floorY: number
  ): void => {
    const colHex = styleDebrisColor(style);
    for (let i = 0; i < count; i++) {
      const p = debrisPool[debrisCursor];
      debrisCursor = (debrisCursor + 1) % DEBRIS_POOL_SIZE;

      p.active = true;
      p.life = 0;
      p.maxLife = 1.1 + Math.random() * 1.1;
      p.floorY = floorY + 0.05;
      p.baseScale = 0.55 + Math.random() * 1.15;

      p.mat.color.setHex(colHex);
      p.mat.color.offsetHSL(0, 0, (Math.random() - 0.5) * 0.14);
      p.mat.opacity = 1;

      p.mesh.position.set(
        origin.x + (Math.random() - 0.5) * 0.65,
        origin.y + (Math.random() - 0.5) * 0.65,
        origin.z + (Math.random() - 0.5) * 0.65
      );
      p.mesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI
      );
      p.mesh.scale.set(
        p.baseScale * (0.7 + Math.random() * 0.7),
        p.baseScale * (0.45 + Math.random() * 0.55),
        p.baseScale * (0.65 + Math.random() * 0.7)
      );
      p.mesh.visible = true;

      const spread = 2.6 * speedScale;
      p.vel.set(
        pushDir.x * speedScale * (1.8 + Math.random() * 2.4) + (Math.random() - 0.5) * spread,
        1.4 + Math.random() * 3.2 * speedScale,
        pushDir.z * speedScale * (1.8 + Math.random() * 2.4) + (Math.random() - 0.5) * spread
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12
      );
    }
  };

  const spawnDustCloud = (
    origin: THREE.Vector3,
    style: 'drywall' | 'brick' | 'concrete',
    count: number,
    scaleBoost: number
  ): void => {
    const colHex = styleDustColor(style);
    for (let i = 0; i < count; i++) {
      const d = dustPool[dustCursor];
      dustCursor = (dustCursor + 1) % DUST_POOL_SIZE;

      d.active = true;
      d.life = 0;
      d.maxLife = 0.85 + Math.random() * 0.85;
      d.startScale = (0.35 + Math.random() * 0.35) * scaleBoost;
      d.endScale = (1.6 + Math.random() * 1.35) * scaleBoost;
      d.baseOpacity = 0.42 + Math.random() * 0.24;

      d.mat.color.setHex(colHex);
      d.mat.opacity = d.baseOpacity;

      d.sprite.position.set(
        origin.x + (Math.random() - 0.5) * 0.8 * scaleBoost,
        origin.y + (Math.random() - 0.5) * 0.6 * scaleBoost,
        origin.z + (Math.random() - 0.5) * 0.8 * scaleBoost
      );
      d.sprite.scale.set(d.startScale, d.startScale, 1);
      d.sprite.visible = true;

      d.vel.set(
        (Math.random() - 0.5) * 1.4 * scaleBoost,
        0.45 + Math.random() * 0.95,
        (Math.random() - 0.5) * 1.4 * scaleBoost
      );
    }
  };

  // ==========================================================================
  // Architectural Wall Construction Helper
  // ==========================================================================

  const addBoltAndWasher = (
    parent: THREE.Object3D,
    x: number,
    y: number,
    z: number,
    facingSign: 1 | -1
  ): void => {
    const washer = new THREE.Mesh(washerGeo, boltMat);
    washer.position.set(x, y, z + facingSign * 0.003);
    parent.add(washer);

    const bolt = new THREE.Mesh(hexBoltGeo, boltMat);
    bolt.position.set(x, y, z + facingSign * 0.01);
    parent.add(bolt);
  };

  const buildIBeamColumn = (
    parent: THREE.Object3D,
    x: number,
    height: number,
    depth: number
  ): void => {
    const colGroup = new THREE.Group();
    colGroup.position.set(x, 0, 0);

    const flangeW = 0.13;
    const flangeT = 0.016;
    const webT = 0.014;
    const webD = Math.max(0.08, depth - flangeT * 2);

    const flangeGeo = trackGeo(new THREE.BoxGeometry(flangeW, height, flangeT));
    const webGeo = trackGeo(new THREE.BoxGeometry(webT, height, webD));

    const frontFlange = new THREE.Mesh(flangeGeo, iBeamMat);
    frontFlange.position.set(0, height * 0.5, depth * 0.5 - flangeT * 0.5);
    colGroup.add(frontFlange);

    const backFlange = new THREE.Mesh(flangeGeo, iBeamMat);
    backFlange.position.set(0, height * 0.5, -depth * 0.5 + flangeT * 0.5);
    colGroup.add(backFlange);

    const web = new THREE.Mesh(webGeo, iBeamMat);
    web.position.set(0, height * 0.5, 0);
    colGroup.add(web);

    // Bolted gusset plates at bottom, mid-splice, and top on both faces
    const gussetW = 0.2;
    const gussetH = 0.24;
    const gussetGeo = trackGeo(new THREE.BoxGeometry(gussetW, gussetH, 0.012));
    const plateHeights = [0.16, height * 0.5, height - 0.16];
    const plateXOff = x < 0 ? 0.05 : -0.05;

    for (let pIdx = 0; pIdx < plateHeights.length; pIdx++) {
      const py = plateHeights[pIdx];
      for (const side of [-1, 1] as const) {
        const pz = side * (depth * 0.5 + 0.004);
        const plate = new THREE.Mesh(gussetGeo, gussetMat);
        plate.position.set(plateXOff, py, pz);
        colGroup.add(plate);

        // 4 hex bolts with washers per gusset plate
        const bxOffsets = [-0.06, 0.06];
        const byOffsets = [-0.075, 0.075];
        for (const bx of bxOffsets) {
          for (const by of byOffsets) {
            addBoltAndWasher(colGroup, plateXOff + bx, py + by, pz + side * 0.004, side);
          }
        }
      }
    }

    parent.add(colGroup);
  };

  const buildCChannelStud = (
    parent: THREE.Object3D,
    x: number,
    yBase: number,
    studH: number,
    depth: number,
    mat: THREE.Material
  ): THREE.Group => {
    const stud = new THREE.Group();
    stud.position.set(x, yBase, 0);

    const flangeW = 0.045;
    const metalT = 0.008;
    const webGeo = trackGeo(new THREE.BoxGeometry(metalT, studH, depth));
    const flangeGeo = trackGeo(new THREE.BoxGeometry(flangeW, studH, metalT));

    const web = new THREE.Mesh(webGeo, mat);
    web.position.set(-flangeW * 0.5 + metalT * 0.5, studH * 0.5, 0);
    stud.add(web);

    const fFront = new THREE.Mesh(flangeGeo, mat);
    fFront.position.set(0, studH * 0.5, depth * 0.5 - metalT * 0.5);
    stud.add(fFront);

    const fBack = new THREE.Mesh(flangeGeo, mat);
    fBack.position.set(0, studH * 0.5, -depth * 0.5 + metalT * 0.5);
    stud.add(fBack);

    // Visible self-tapping screws near top & bottom of stud
    for (const side of [-1, 1] as const) {
      const sz = side * (depth * 0.5 + 0.003);
      if (studH > 0.35) {
        const scBot = new THREE.Mesh(screwGeo, boltMat);
        scBot.position.set(0, 0.06, sz);
        stud.add(scBot);

        const scTop = new THREE.Mesh(screwGeo, boltMat);
        scTop.position.set(0, studH - 0.06, sz);
        stud.add(scTop);
      }
    }

    parent.add(stud);
    return stud;
  };

  // ==========================================================================
  // Build Each Destructible Wall
  // ==========================================================================

  for (let sIdx = 0; sIdx < specs.length; sIdx++) {
    const spec = specs[sIdx];
    const rotY = spec.rotationY ?? 0;
    const defaultHp =
      spec.style === 'concrete' ? 280 : spec.style === 'brick' ? 180 : 95;
    const maxHp = spec.maxHp ?? defaultHp;

    const root = new THREE.Group();
    root.name = `DestructibleWall_${spec.id}`;
    root.position.set(spec.position[0], spec.position[1], spec.position[2]);
    root.rotation.y = rotY;
    group.add(root);

    const W = spec.width;
    const H = spec.height;
    const T = Math.max(0.14, spec.thickness);
    const coreDepth = Math.max(0.08, T - 0.048);
    const skinT = Math.max(0.018, (T - coreDepth) * 0.5);

    const breachRemovable: THREE.Object3D[] = [];
    const breachStubs: THREE.Object3D[] = [];

    // 1. Structural Steel I-Beam End Columns with Bolted Gusset Plates
    buildIBeamColumn(root, -W * 0.5 + 0.07, H, coreDepth + 0.02);
    buildIBeamColumn(root, W * 0.5 - 0.07, H, coreDepth + 0.02);

    // Top header U-track & bottom sole plate
    const trackH = 0.05;
    const headerTrackGeo = trackGeo(new THREE.BoxGeometry(W - 0.14, trackH, coreDepth + 0.01));
    const topTrack = new THREE.Mesh(headerTrackGeo, galvStudMat);
    topTrack.position.set(0, H - trackH * 0.5, 0);
    root.add(topTrack);

    const botTrack = new THREE.Mesh(headerTrackGeo, galvStudMat);
    botTrack.position.set(0, trackH * 0.5, 0);
    root.add(botTrack);

    // 2. Vertical C-Channel Studs & Horizontal Cross-Bracing Noggins
    const innerSpan = Math.max(0.6, W - 0.28);
    const studCount = Math.max(2, Math.round(innerSpan / 0.62));
    const studSpacing = innerSpan / (studCount + 1);
    const studMat = spec.style === 'brick' ? timberStudMat : galvStudMat;
    const centerGapHalf = Math.min(W * 0.28, 0.92);

    const studXs: number[] = [-W * 0.5 + 0.14];
    for (let i = 1; i <= studCount; i++) {
      const sx = -innerSpan * 0.5 + i * studSpacing;
      studXs.push(sx);
      const isInBreachZone = Math.abs(sx) < centerGapHalf;
      const studObj = buildCChannelStud(root, sx, trackH, H - trackH * 2, coreDepth, studMat);

      if (isInBreachZone) {
        breachRemovable.push(studObj);

        // Pre-build bent jagged top & bottom stubs (hidden until breached)
        const botStubH = 0.28 + ((i * 37) % 10) * 0.025;
        const botStub = buildCChannelStud(root, sx, trackH, botStubH, coreDepth, studMat);
        botStub.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.18;
        botStub.rotation.x = (i % 2 === 0 ? -1 : 1) * 0.14;
        botStub.visible = false;
        breachStubs.push(botStub);

        const topStubH = 0.34 + ((i * 53) % 10) * 0.022;
        const topStub = buildCChannelStud(
          root,
          sx,
          H - trackH - topStubH,
          topStubH,
          coreDepth,
          studMat
        );
        topStub.rotation.z = (i % 2 === 0 ? -1 : 1) * 0.14;
        topStub.visible = false;
        breachStubs.push(topStub);
      }
    }
    studXs.push(W * 0.5 - 0.14);

    // Horizontal cross-bracing noggins between studs
    const nogginY = H * 0.46;
    for (let i = 0; i < studXs.length - 1; i++) {
      const x0 = studXs[i];
      const x1 = studXs[i + 1];
      const segW = x1 - x0 - 0.05;
      if (segW <= 0.08) continue;
      const midX = (x0 + x1) * 0.5;
      const nogGeo = trackGeo(new THREE.BoxGeometry(segW, 0.042, coreDepth * 0.85));
      const nog = new THREE.Mesh(nogGeo, studMat);
      nog.position.set(midX, nogginY, 0);
      root.add(nog);
      if (Math.abs(midX) < centerGapHalf + 0.15) {
        breachRemovable.push(nog);
      }
    }

    // 3. Copper Water Pipes & Electrical Conduit + Junction Box
    const pipeY = Math.min(H - 0.35, Math.max(0.55, H * 0.72));
    const pipeGeo = trackGeo(new THREE.CylinderGeometry(0.015, 0.015, W - 0.24, 8));
    pipeGeo.rotateZ(Math.PI * 0.5);
    const copperHoriz = new THREE.Mesh(pipeGeo, copperPipeMat);
    copperHoriz.position.set(0, pipeY, -coreDepth * 0.16);
    root.add(copperHoriz);

    // Vertical copper riser near left column (stays exposed even after breach)
    const riserGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.014, H - 0.2, 8));
    const copperRiser = new THREE.Mesh(riserGeo, copperPipeMat);
    copperRiser.position.set(-W * 0.5 + 0.24, H * 0.5, -coreDepth * 0.16);
    root.add(copperRiser);

    // Electrical EMT conduit + junction box + exposed wire near right side
    const conduitGeo = trackGeo(new THREE.CylinderGeometry(0.011, 0.011, H - 0.25, 8));
    const conduitRiser = new THREE.Mesh(conduitGeo, conduitMat);
    conduitRiser.position.set(W * 0.5 - 0.25, H * 0.5, coreDepth * 0.15);
    root.add(conduitRiser);

    const jBoxGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.13, 0.055));
    const jBox = new THREE.Mesh(jBoxGeo, conduitMat);
    jBox.position.set(W * 0.5 - 0.25, H * 0.42, coreDepth * 0.15);
    root.add(jBox);

    const wireGeo = trackGeo(new THREE.CylinderGeometry(0.005, 0.005, W * 0.35, 6));
    wireGeo.rotateZ(Math.PI * 0.5);
    const wire = new THREE.Mesh(wireGeo, wireRedMat);
    wire.position.set(W * 0.28, H * 0.42, coreDepth * 0.15);
    root.add(wire);

    // 4. Style-Specific Core: Fiberglass Insulation Batts OR Rebar-Reinforced Concrete Core
    if (spec.style === 'concrete') {
      // Exposed vertical + horizontal steel rebar cage
      const rebarStep = 0.26;
      const vRebarGeo = trackGeo(new THREE.CylinderGeometry(0.008, 0.008, H - 0.16, 6));
      for (let rx = -W * 0.5 + 0.22; rx <= W * 0.5 - 0.22; rx += rebarStep) {
        const bar = new THREE.Mesh(vRebarGeo, rebarMat);
        bar.position.set(rx, H * 0.5, 0);
        root.add(bar);
        if (Math.abs(rx) < centerGapHalf) {
          breachRemovable.push(bar);
        }
      }
      const hRebarGeo = trackGeo(new THREE.CylinderGeometry(0.008, 0.008, W - 0.28, 6));
      hRebarGeo.rotateZ(Math.PI * 0.5);
      for (let ry = 0.28; ry <= H - 0.24; ry += 0.32) {
        const bar = new THREE.Mesh(hRebarGeo, rebarMat);
        bar.position.set(0, ry, 0.012);
        root.add(bar);
        if (ry > 0.32 && ry < H - 0.42) {
          breachRemovable.push(bar);
        }
      }

      // Inner concrete core slabs flanking the breach zone
      const sideCoreW = Math.max(0.18, (W - centerGapHalf * 2) * 0.5 - 0.14);
      if (sideCoreW > 0.12) {
        const sideCoreGeo = trackGeo(
          new THREE.BoxGeometry(sideCoreW, H - 0.14, coreDepth * 0.72)
        );
        const leftCore = new THREE.Mesh(sideCoreGeo, concreteCoreMat);
        leftCore.position.set(-W * 0.5 + 0.14 + sideCoreW * 0.5, H * 0.5, 0);
        root.add(leftCore);

        const rightCore = new THREE.Mesh(sideCoreGeo, concreteCoreMat);
        rightCore.position.set(W * 0.5 - 0.14 - sideCoreW * 0.5, H * 0.5, 0);
        root.add(rightCore);
      }
    } else {
      // Fiberglass insulation batts packed between studs
      for (let i = 0; i < studXs.length - 1; i++) {
        const x0 = studXs[i];
        const x1 = studXs[i + 1];
        const battW = x1 - x0 - 0.06;
        if (battW <= 0.1) continue;
        const midX = (x0 + x1) * 0.5;
        const battGeo = trackGeo(new THREE.BoxGeometry(battW, H - 0.18, coreDepth * 0.55));
        const batt = new THREE.Mesh(battGeo, insulationMat);
        batt.position.set(midX, H * 0.5, 0);
        root.add(batt);
        if (Math.abs(midX) < centerGapHalf + 0.15) {
          breachRemovable.push(batt);
        }
      }
    }

    // 5. Outer Finish Skin: Segmented Left / Center / Right Panels × Front / Back Faces
    const segW = W / 3;
    const panelGeo = trackGeo(new THREE.BoxGeometry(segW - 0.006, H, skinT));
    const panels: SkinPanel[] = [];

    // Compute world-space AABB collider accounting for rotationY
    const absCos = Math.abs(Math.cos(rotY));
    const absSin = Math.abs(Math.sin(rotY));
    const halfX = (W * absCos + T * absSin) * 0.5;
    const halfZ = (W * absSin + T * absCos) * 0.5;
    const collider: ColliderBox = {
      box: new THREE.Box3(
        new THREE.Vector3(
          spec.position[0] - halfX,
          spec.position[1],
          spec.position[2] - halfZ
        ),
        new THREE.Vector3(
          spec.position[0] + halfX,
          spec.position[1] + H,
          spec.position[2] + halfZ
        )
      ),
      tag: `destructible:${spec.id}`,
    };
    colliders.push(collider);

    const wallInst: WallInstance = {
      spec,
      root,
      centerWorld: new THREE.Vector3(
        spec.position[0],
        spec.position[1] + H * 0.5,
        spec.position[2]
      ),
      collider,
      hp: maxHp,
      maxHp,
      breached: false,
      panels,
      breachRemovable,
      breachStubs,
    };

    const panelMaxHp = Math.max(25, maxHp * 0.36);

    for (let seg = 0; seg < 3; seg++) {
      const segX = (seg - 1) * segW;
      for (const side of [-1, 1] as const) {
        const panelMat = trackMat(
          new THREE.MeshStandardMaterial({
            map: skinTex[spec.style].intact,
            roughness: spec.style === 'drywall' ? 0.88 : spec.style === 'brick' ? 0.92 : 0.9,
            metalness: 0.04,
          })
        );
        const panelMesh = new THREE.Mesh(panelGeo, panelMat);
        panelMesh.position.set(segX, H * 0.5, side * (coreDepth * 0.5 + skinT * 0.5));
        panelMesh.castShadow = true;
        panelMesh.receiveShadow = true;
        panelMesh.userData.destructibleWallId = spec.id;
        root.add(panelMesh);

        const panelRef: SkinPanel = {
          mesh: panelMesh,
          mat: panelMat,
          hp: panelMaxHp,
          maxHp: panelMaxHp,
          shattered: false,
          crackedApplied: false,
          segmentIndex: seg,
          side,
          wall: wallInst,
        };
        panels.push(panelRef);
        panelByMesh.set(panelMesh, panelRef);
        shootableMeshes.push(panelMesh);
      }
    }

    walls.push(wallInst);
  }

  // ==========================================================================
  // Damage, Shatter & Breach Logic
  // ==========================================================================

  const shatterPanel = (
    panel: SkinPanel,
    impactPoint: THREE.Vector3,
    blastScale = 1.0
  ): void => {
    if (panel.shattered) return;
    panel.shattered = true;
    panel.hp = 0;

    panel.mesh.getWorldPosition(tmpWorldPos);
    panel.mesh.visible = false;
    panel.mesh.scale.setScalar(0);
    panel.mesh.updateMatrixWorld(true);

    tmpDir.subVectors(tmpWorldPos, impactPoint);
    if (tmpDir.lengthSq() < 0.001) {
      tmpDir.set(0, 0.3, panel.side);
    } else {
      tmpDir.normalize();
    }

    spawnDebrisBurst(
      tmpWorldPos,
      tmpDir,
      panel.wall.spec.style,
      Math.round(8 * blastScale),
      1.1 * blastScale,
      panel.wall.spec.position[1]
    );
    spawnDustCloud(tmpWorldPos, panel.wall.spec.style, Math.round(4 * blastScale), blastScale);
  };

  const applyPanelDamageVisuals = (panel: SkinPanel): void => {
    const ratio = Math.max(0, panel.hp / panel.maxHp);
    if (ratio < 0.72 && !panel.crackedApplied) {
      panel.crackedApplied = true;
      panel.mat.map = skinTex[panel.wall.spec.style].cracked;
      panel.mat.needsUpdate = true;
    }
    // Darken surface progressively as structural integrity drops
    const shade = 0.52 + ratio * 0.48;
    panel.mat.color.setRGB(shade, shade * 0.98, shade * 0.96);
  };

  const breachWall = (
    wall: WallInstance,
    origin: THREE.Vector3,
    impulseScale: number,
    levelColliders?: ColliderBox[]
  ): void => {
    if (wall.breached) return;
    wall.breached = true;
    wall.hp = 0;

    // Shatter all remaining panels on the wall
    for (let i = 0; i < wall.panels.length; i++) {
      shatterPanel(wall.panels[i], origin, impulseScale);
    }

    // Remove center studs/noggins/insulation/rebar and reveal jagged bent stubs
    for (let i = 0; i < wall.breachRemovable.length; i++) {
      wall.breachRemovable[i].visible = false;
    }
    for (let i = 0; i < wall.breachStubs.length; i++) {
      wall.breachStubs[i].visible = true;
    }

    // Open passable gap immediately: invalidate collider box in-place AND splice from arrays
    wall.collider.box.makeEmpty();
    const sysIdx = colliders.indexOf(wall.collider);
    if (sysIdx !== -1) colliders.splice(sysIdx, 1);

    if (levelColliders) {
      const lvlIdx = levelColliders.indexOf(wall.collider);
      if (lvlIdx !== -1) levelColliders.splice(lvlIdx, 1);
    }

    // Extra central breach debris & dust plume
    tmpDir.subVectors(wall.centerWorld, origin);
    if (tmpDir.lengthSq() < 0.001) {
      tmpDir.set(0, 0.4, 1);
    } else {
      tmpDir.normalize();
    }
    spawnDebrisBurst(
      wall.centerWorld,
      tmpDir,
      wall.spec.style,
      16,
      1.45 * impulseScale,
      wall.spec.position[1]
    );
    spawnDustCloud(wall.centerWorld, wall.spec.style, 8, 1.35 * impulseScale);
  };

  // ==========================================================================
  // Public API
  // ==========================================================================

  const registerBulletHit = (
    mesh: THREE.Object3D,
    point: THREE.Vector3,
    damage = 28
  ): boolean => {
    const panel = panelByMesh.get(mesh);
    if (!panel || panel.shattered) return false;

    const wall = panel.wall;
    panel.hp -= damage;
    wall.hp -= damage;

    // Small dust puff & chips on every bullet impact
    tmpDir.subVectors(point, wall.centerWorld).normalize();
    spawnDebrisBurst(point, tmpDir, wall.spec.style, 3, 0.55, wall.spec.position[1]);
    spawnDustCloud(point, wall.spec.style, 2, 0.55);

    if (wall.hp <= 0 && !wall.breached) {
      breachWall(wall, point, 1.0);
    } else if (panel.hp <= 0) {
      shatterPanel(panel, point, 0.9);
    } else {
      applyPanelDamageVisuals(panel);
    }

    return true;
  };

  const registerBlast = (
    origin: THREE.Vector3,
    radius: number,
    power: number,
    levelColliders: ColliderBox[]
  ): number => {
    let breachedCount = 0;
    const effectiveRadius = Math.max(0.5, radius);

    for (let wIdx = 0; wIdx < walls.length; wIdx++) {
      const wall = walls[wIdx];
      if (wall.breached) continue;

      // Measure distance from blast origin to wall center (clamped along wall width)
      tmpLocalPt.copy(origin);
      wall.root.worldToLocal(tmpLocalPt);
      const halfW = wall.spec.width * 0.5;
      const clampedX = Math.max(-halfW, Math.min(halfW, tmpLocalPt.x));
      const clampedY = Math.max(0, Math.min(wall.spec.height, tmpLocalPt.y));
      const dx = tmpLocalPt.x - clampedX;
      const dy = tmpLocalPt.y - clampedY;
      const dz = tmpLocalPt.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);

      if (dist > effectiveRadius) continue;

      const falloff = 1 - dist / effectiveRadius;
      const blastDmg = power * (0.35 + 0.65 * falloff);
      wall.hp -= blastDmg;

      // Also damage individual panels proportional to falloff
      for (let pIdx = 0; pIdx < wall.panels.length; pIdx++) {
        const panel = wall.panels[pIdx];
        if (panel.shattered) continue;
        panel.hp -= blastDmg * 0.85;
        if (panel.hp <= 0) {
          shatterPanel(panel, origin, 1.25);
        } else {
          applyPanelDamageVisuals(panel);
        }
      }

      if (wall.hp <= 0) {
        breachWall(wall, origin, 1.35, levelColliders);
        breachedCount += 1;
      }
    }

    return breachedCount;
  };

  const update = (dt: number): void => {
    const clampedDt = Math.min(dt, 0.05);
    const drag = Math.max(0, 1 - clampedDt * 1.4);

    for (let i = 0; i < DEBRIS_POOL_SIZE; i++) {
      const p = debrisPool[i];
      if (!p.active) continue;

      p.life += clampedDt;
      if (p.life >= p.maxLife) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }

      p.vel.y -= 13.5 * clampedDt;
      p.vel.x *= drag;
      p.vel.z *= drag;
      p.mesh.position.addScaledVector(p.vel, clampedDt);

      if (p.mesh.position.y < p.floorY) {
        p.mesh.position.y = p.floorY;
        p.vel.y = Math.abs(p.vel.y) > 0.8 ? -p.vel.y * 0.34 : 0;
        p.vel.x *= 0.68;
        p.vel.z *= 0.68;
        p.rotVel.multiplyScalar(0.65);
      }

      p.mesh.rotation.x += p.rotVel.x * clampedDt;
      p.mesh.rotation.y += p.rotVel.y * clampedDt;
      p.mesh.rotation.z += p.rotVel.z * clampedDt;

      const t = p.life / p.maxLife;
      if (t > 0.72) {
        p.mat.opacity = Math.max(0, 1 - (t - 0.72) / 0.28);
      }
    }

    for (let i = 0; i < DUST_POOL_SIZE; i++) {
      const d = dustPool[i];
      if (!d.active) continue;

      d.life += clampedDt;
      if (d.life >= d.maxLife) {
        d.active = false;
        d.sprite.visible = false;
        continue;
      }

      const t = d.life / d.maxLife;
      d.vel.multiplyScalar(Math.max(0, 1 - clampedDt * 2.1));
      d.sprite.position.addScaledVector(d.vel, clampedDt);

      const sc = d.startScale + (d.endScale - d.startScale) * t;
      d.sprite.scale.set(sc, sc, 1);
      d.mat.opacity = d.baseOpacity * (1 - t) * (1 - t * 0.35);
    }
  };

  const dispose = (): void => {
    for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
    for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
    for (let i = 0; i < ownedTextures.length; i++) ownedTextures[i].dispose();
    ownedGeos.length = 0;
    ownedMats.length = 0;
    ownedTextures.length = 0;
    panelByMesh.clear();
    shootableMeshes.length = 0;
    colliders.length = 0;
    walls.length = 0;
  };

  return {
    group,
    shootableMeshes,
    colliders,
    registerBulletHit,
    registerBlast,
    update,
    dispose,
  };
}
