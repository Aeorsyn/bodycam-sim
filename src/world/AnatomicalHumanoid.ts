import * as THREE from 'three';
import {
  applyClothingFabricShader,
  applySkinSubsurfaceShader,
} from './CharacterShaders';

export interface AnatomicalPedestrianOptions {
  skinTone?: number;
  shirtColor?: number;
  pantsColor?: number;
  coatColor?: number;
  hairColor?: number;
  hasCoat?: boolean;
  heightScale?: number;
}

export interface AnatomicalPedestrianRig {
  root: THREE.Group;
  updateStride: (dt: number, speed: number, phaseOffset: number) => void;
  dispose: () => void;
}

// ---------------------------------------------------------------------------
// Organic Lathe & Anatomical Geometry Helpers (ZERO BoxGeometry anywhere)
// ---------------------------------------------------------------------------

interface SculptedLatheOptions {
  /** Profile rings: [t in 0..1 (bottom to top), radius] */
  profile: ReadonlyArray<readonly [number, number]>;
  height: number;
  radialSegments?: number;
  scaleX?: number;
  scaleZ?: number;
  foldAmp?: number;
  foldFreqY?: number;
  foldFreqA?: number;
  foldTwist?: number;
  foldPhase?: number;
  closeCaps?: boolean;
  /** Optional anterior/posterior (+Z/-Z) centerline shift along height t in [0..1] */
  zOffsetFn?: (t: number) => number;
  /** Optional custom per-vertex sculpting hook */
  deformFn?: (x: number, y: number, z: number, t: number, angle: number) => [number, number, number];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Builds a sculpted anatomical/fabric LatheGeometry with elliptical cross-section,
 * subtle cloth drape folds, centerline curvature, and optional anatomical deformation.
 */
function createSculptedLathe(opts: SculptedLatheOptions): THREE.LatheGeometry {
  const {
    profile,
    height,
    radialSegments = 18,
    scaleX = 1,
    scaleZ = 1,
    foldAmp = 0,
    foldFreqY = 4,
    foldFreqA = 4,
    foldTwist = 1.2,
    foldPhase = 0,
    closeCaps = true,
    zOffsetFn,
    deformFn,
  } = opts;

  const pts: THREE.Vector2[] = [];
  if (closeCaps && profile.length > 0 && profile[0][1] > 0.0025) {
    pts.push(new THREE.Vector2(0.0008, (profile[0][0] - 0.5) * height));
  }
  for (const [t, r] of profile) {
    pts.push(new THREE.Vector2(Math.max(0.0008, r), (t - 0.5) * height));
  }
  if (closeCaps && profile.length > 0 && profile[profile.length - 1][1] > 0.0025) {
    pts.push(new THREE.Vector2(0.0008, (profile[profile.length - 1][0] - 0.5) * height));
  }

  const geo = new THREE.LatheGeometry(pts, radialSegments);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const t = clamp01(y / height + 0.5);
    const angle = Math.atan2(z, x);

    let nx = x * scaleX;
    let ny = y;
    let nz = z * scaleZ;

    if (r > 0.002 && foldAmp > 0) {
      const edgeFade = Math.sin(t * Math.PI);
      const fold =
        Math.sin(angle * foldFreqA + t * foldTwist + foldPhase) * 0.65 +
        Math.sin(t * Math.PI * foldFreqY + angle * 2.0 - foldPhase) * 0.35;
      const mul = 1 + (fold * foldAmp * edgeFade) / Math.max(0.03, r);
      nx *= mul;
      nz *= mul;
    }

    if (zOffsetFn) {
      nz += zOffsetFn(t);
    }

    if (deformFn) {
      const [dx, dy, dz] = deformFn(nx, ny, nz, t, angle);
      nx = dx;
      ny = dy;
      nz = dz;
    }

    pos.setXYZ(i, nx, ny, nz);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Shared Anatomical Geometry Cache (zero duplication across crowd instances)
// ---------------------------------------------------------------------------

interface SharedPedestrianGeos {
  head: THREE.BufferGeometry;
  hairCap: THREE.BufferGeometry;
  nose: THREE.BufferGeometry;
  ear: THREE.BufferGeometry;
  eyeSclera: THREE.BufferGeometry;
  eyeIris: THREE.BufferGeometry;
  brow: THREE.BufferGeometry;
  neckTrap: THREE.BufferGeometry;
  collar: THREE.BufferGeometry;
  torsoShirt: THREE.BufferGeometry;
  torsoCoat: THREE.BufferGeometry;
  coatLapelL: THREE.BufferGeometry;
  coatLapelR: THREE.BufferGeometry;
  coatButton: THREE.BufferGeometry;
  pelvis: THREE.BufferGeometry;
  belt: THREE.BufferGeometry;
  shoulderCap: THREE.BufferGeometry;
  upperArm: THREE.BufferGeometry;
  elbowCap: THREE.BufferGeometry;
  forearm: THREE.BufferGeometry;
  handPalm: THREE.BufferGeometry;
  handFingers: THREE.BufferGeometry;
  handThumb: THREE.BufferGeometry;
  thigh: THREE.BufferGeometry;
  kneeCap: THREE.BufferGeometry;
  shin: THREE.BufferGeometry;
  shoeUpper: THREE.BufferGeometry;
  shoeSole: THREE.BufferGeometry;
}

let cachedGeos: SharedPedestrianGeos | null = null;

function createLapelGeo(side: -1 | 1): THREE.BufferGeometry {
  // Smooth tailored curved lapel using a 2D organic shape extruded thinly (no BoxGeometry)
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.145);
  shape.quadraticCurveTo(side * 0.032, 0.135, side * 0.048, 0.088);
  shape.lineTo(side * 0.036, 0.072);
  shape.quadraticCurveTo(side * 0.046, 0.045, side * 0.034, -0.02);
  shape.quadraticCurveTo(side * 0.018, -0.095, 0, -0.145);
  shape.quadraticCurveTo(side * 0.008, -0.02, 0, 0.145);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.011,
    bevelEnabled: true,
    bevelThickness: 0.003,
    bevelSize: 0.003,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.center();

  // Gently curve the lapel to wrap over the chest convexity
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const wrapZ = -Math.abs(x) * 0.32 - (y * y) * 0.35;
    pos.setXYZ(i, x, y, z + wrapZ);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function getSharedPedestrianGeos(): SharedPedestrianGeos {
  if (cachedGeos) return cachedGeos;

  // 1. Sculpted Head (~0.23m tall, 1:7.6 proportion on 1.76m human)
  // Facing +Z: oval cranium, brow ridge, recessed eye sockets, cheekbones, tapered jaw/chin
  const head = createSculptedLathe({
    profile: [
      [0.0, 0.022], // chin bottom
      [0.06, 0.044], // chin tip
      [0.14, 0.058], // lower jaw
      [0.24, 0.067], // mandibular angle / mouth
      [0.36, 0.074], // cheeks / maxilla
      [0.48, 0.077], // cheekbones / zygomatic
      [0.60, 0.079], // brow ridge
      [0.72, 0.080], // forehead / temples
      [0.84, 0.075], // upper cranium
      [0.93, 0.056], // crown taper
      [0.985, 0.028],
      [1.0, 0.002],
    ],
    height: 0.23,
    radialSegments: 24,
    scaleX: 0.94,
    scaleZ: 1.14,
    closeCaps: false,
    zOffsetFn: (t) => {
      // Subtle cranium occipital fullness in back, forward jaw/chin in front
      const occiput = -Math.sin(clamp01((t - 0.38) / 0.62) * Math.PI) * 0.012;
      const chinFwd = Math.sin(clamp01((0.35 - t) / 0.35) * Math.PI) * 0.008;
      return occiput + chinFwd;
    },
    deformFn: (x, y, z, t) => {
      let nx = x;
      let nz = z;
      const isFront = z > 0 ? 1 : 0;

      // Taper jaw width gently in lower third
      if (t < 0.36) {
        const jawT = 1 - t / 0.36;
        nx *= 1 - jawT * 0.22;
        if (isFront) {
          // Subtle chin prominence near center
          const centerMask = Math.exp(-Math.pow(x / 0.032, 2));
          nz += centerMask * Math.sin(jawT * Math.PI) * 0.011;
        }
      }

      if (isFront) {
        // Brow ridge prominence around t = 0.60
        const browBand = Math.exp(-Math.pow((t - 0.61) / 0.065, 2));
        const browWidth = Math.exp(-Math.pow(x / 0.052, 2));
        nz += browBand * browWidth * 0.009;

        // Subtle eye socket recess around t = 0.51, x = ±0.031
        const eyeY = Math.exp(-Math.pow((t - 0.51) / 0.055, 2));
        const eyeL = Math.exp(-Math.pow((x - 0.031) / 0.018, 2));
        const eyeR = Math.exp(-Math.pow((x + 0.031) / 0.018, 2));
        nz -= eyeY * (eyeL + eyeR) * 0.009;

        // Cheekbone subtle fullness around t = 0.41, x = ±0.048
        const cheekY = Math.exp(-Math.pow((t - 0.41) / 0.075, 2));
        const cheekL = Math.exp(-Math.pow((x - 0.046) / 0.022, 2));
        const cheekR = Math.exp(-Math.pow((x + 0.046) / 0.022, 2));
        nz += cheekY * (cheekL + cheekR) * 0.006;

        // Subtle lip fullness around t = 0.24
        const lipY = Math.exp(-Math.pow((t - 0.24) / 0.038, 2));
        const lipX = Math.exp(-Math.pow(x / 0.024, 2));
        nz += lipY * lipX * 0.0055;
      }

      return [nx, y, nz];
    },
  });

  // 2. Sculpted Hair Cap (conforms over cranium, temples, and nape with soft volume)
  const hairCap = createSculptedLathe({
    profile: [
      [0.0, 0.072],
      [0.15, 0.081],
      [0.36, 0.085],
      [0.58, 0.086],
      [0.78, 0.078],
      [0.92, 0.056],
      [0.98, 0.026],
      [1.0, 0.002],
    ],
    height: 0.165,
    radialSegments: 22,
    scaleX: 0.99,
    scaleZ: 1.18,
    foldAmp: 0.0024,
    foldFreqY: 3,
    foldFreqA: 7,
    foldTwist: 0.6,
    closeCaps: false,
    deformFn: (x, y, z, t) => {
      // Carve hairline cleanly above the brow in front while covering the back nape
      let ny = y;
      let nz = z;
      if (z > 0.01 && t < 0.58) {
        const frontFrac = clamp01((z - 0.01) / 0.08);
        ny += frontFrac * (1 - t / 0.58) * 0.048;
        nz *= 1 - frontFrac * (1 - t / 0.58) * 0.14;
      }
      return [x, ny, nz];
    },
  });

  // 3. Sculpted Nose Bridge & Tip
  const nose = createSculptedLathe({
    profile: [
      [0.0, 0.006],
      [0.18, 0.012],
      [0.38, 0.010],
      [0.72, 0.0075],
      [1.0, 0.0045],
    ],
    height: 0.046,
    radialSegments: 10,
    scaleX: 0.85,
    scaleZ: 1.25,
    zOffsetFn: (t) => Math.sin((1 - t) * Math.PI * 0.85) * 0.006,
  });

  // 4. Sculpted Ear (curved organic auricle)
  const ear = createSculptedLathe({
    profile: [
      [0.0, 0.006],
      [0.25, 0.011],
      [0.58, 0.013],
      [0.85, 0.011],
      [1.0, 0.005],
    ],
    height: 0.052,
    radialSegments: 10,
    scaleX: 0.45,
    scaleZ: 1.05,
  });

  // 5. Eyes & Brow Arches
  const eyeSclera = new THREE.SphereGeometry(0.0105, 12, 10);
  const eyeIris = new THREE.SphereGeometry(0.006, 10, 8);
  const brow = new THREE.CapsuleGeometry(0.0036, 0.022, 4, 8);
  brow.rotateZ(Math.PI * 0.5);

  // 6. Anatomical Tapered Neck + Trapezius/Clavicle Bridge
  const neckTrap = createSculptedLathe({
    profile: [
      [0.0, 0.118], // flares smoothly into trapezius/clavicle yoke
      [0.18, 0.086],
      [0.36, 0.058], // base of neck
      [0.58, 0.051], // mid neck
      [0.82, 0.050],
      [1.0, 0.053], // sub-jaw attachment
    ],
    height: 0.145,
    radialSegments: 18,
    scaleX: 1.18,
    scaleZ: 0.94,
    zOffsetFn: (t) => -0.005 + t * 0.008,
  });

  // 7. Shirt / Coat Collar Ring
  const collar = new THREE.TorusGeometry(0.068, 0.014, 8, 20);
  collar.rotateX(Math.PI * 0.5);
  collar.scale(1.12, 0.82, 1.02);

  // 8. Sculpted Anatomical Torso (Shirt/Under-layer: pectoral, ribcage, waist taper, iliac crest)
  const torsoShirt = createSculptedLathe({
    profile: [
      [0.0, 0.132], // lower hip hem
      [0.14, 0.138], // iliac crest
      [0.32, 0.130], // natural waist taper
      [0.50, 0.144], // lower ribcage
      [0.70, 0.162], // chest / pectorals / lats
      [0.86, 0.170], // broad upper chest / shoulder line
      [0.95, 0.142], // acromion slope
      [1.0, 0.072], // collar opening
    ],
    height: 0.49,
    radialSegments: 22,
    scaleX: 1.16,
    scaleZ: 0.78,
    foldAmp: 0.0026,
    foldFreqY: 5,
    foldFreqA: 4,
    foldTwist: 1.1,
    zOffsetFn: (t) => {
      // Natural S-curve spine: subtle lumbar inward curve + pectoral forward fullness
      const chestFwd = Math.sin(clamp01((t - 0.45) / 0.55) * Math.PI) * 0.014;
      const lumbar = -Math.sin(clamp01((t - 0.12) / 0.42) * Math.PI) * 0.007;
      return chestFwd + lumbar;
    },
  });

  // 9. Tailored Overcoat / Blazer Shell (longer hem down to upper thigh, structured shoulders, waist nip)
  const torsoCoat = createSculptedLathe({
    profile: [
      [0.0, 0.168], // tailored coat skirt hem
      [0.14, 0.162], // mid-hip drape
      [0.30, 0.151], // upper hip
      [0.45, 0.142], // tailored waist nip
      [0.62, 0.158], // ribcage
      [0.78, 0.176], // broad structured chest
      [0.90, 0.184], // tailored shoulder pad line
      [0.97, 0.150],
      [1.0, 0.078],
    ],
    height: 0.67,
    radialSegments: 24,
    scaleX: 1.18,
    scaleZ: 0.82,
    foldAmp: 0.0034,
    foldFreqY: 4,
    foldFreqA: 5,
    foldTwist: 0.8,
    zOffsetFn: (t) => {
      const chestFwd = Math.sin(clamp01((t - 0.52) / 0.48) * Math.PI) * 0.015;
      const skirtFlare = (1 - t) * 0.006;
      return chestFwd - skirtFlare * 0.35;
    },
    deformFn: (x, y, z, t) => {
      // Subtle center-front coat placket seam indentation
      if (z > 0.04 && Math.abs(x) < 0.025 && t < 0.86) {
        const seam = Math.exp(-Math.pow(x / 0.011, 2));
        return [x, y, z - seam * 0.008];
      }
      return [x, y, z];
    },
  });

  const coatLapelL = createLapelGeo(1);
  const coatLapelR = createLapelGeo(-1);
  const coatButton = new THREE.SphereGeometry(0.0085, 8, 6);
  coatButton.scale(1, 1, 0.48);

  // 10. Sculpted Pelvis & Waistband Belt (organic glute & hip contour)
  const pelvis = createSculptedLathe({
    profile: [
      [0.0, 0.106], // perineum / upper thigh merge
      [0.24, 0.142], // glute / hip fullness
      [0.55, 0.148], // trochanter / hip crest
      [0.84, 0.141], // iliac crest
      [1.0, 0.132], // waist join
    ],
    height: 0.21,
    radialSegments: 20,
    scaleX: 1.14,
    scaleZ: 0.84,
    foldAmp: 0.002,
    foldFreqY: 3,
    foldFreqA: 4,
    zOffsetFn: (t) => -Math.sin(t * Math.PI) * 0.012, // subtle glute fullness posteriorly
  });

  const belt = new THREE.TorusGeometry(0.144, 0.015, 8, 22);
  belt.rotateX(Math.PI * 0.5);
  belt.scale(1.13, 0.85, 0.83);

  // 11. Articulated Arms (Deltoid -> Upper Arm -> Elbow -> Forearm -> Sculpted Hand)
  const shoulderCap = new THREE.SphereGeometry(0.068, 14, 12);
  shoulderCap.scale(0.95, 1.12, 1.02);

  const upperArm = createSculptedLathe({
    profile: [
      [0.0, 0.046], // elbow end
      [0.22, 0.050], // lower biceps/triceps
      [0.52, 0.057], // mid biceps/triceps fullness
      [0.82, 0.064], // deltoid insertion
      [1.0, 0.060], // shoulder cap merge
    ],
    height: 0.29,
    radialSegments: 14,
    scaleX: 0.94,
    scaleZ: 1.04,
    foldAmp: 0.0022,
    foldFreqY: 4,
    foldFreqA: 3,
    foldTwist: 1.4,
  });

  const elbowCap = new THREE.SphereGeometry(0.047, 12, 10);

  const forearm = createSculptedLathe({
    profile: [
      [0.0, 0.031], // wrist cuff
      [0.22, 0.036], // lower forearm
      [0.58, 0.045], // mid forearm
      [0.84, 0.050], // brachioradialis fullness
      [1.0, 0.046], // elbow merge
    ],
    height: 0.27,
    radialSegments: 14,
    scaleX: 0.92,
    scaleZ: 1.04,
    foldAmp: 0.0018,
    foldFreqY: 4,
    foldFreqA: 3,
    foldTwist: 1.2,
  });

  const handPalm = createSculptedLathe({
    profile: [
      [0.0, 0.022], // knuckle line
      [0.35, 0.034], // mid palm
      [0.72, 0.032], // heel of palm
      [1.0, 0.024], // wrist join
    ],
    height: 0.082,
    radialSegments: 12,
    scaleX: 0.56,
    scaleZ: 1.12,
  });

  const handFingers = createSculptedLathe({
    profile: [
      [0.0, 0.011], // fingertips
      [0.45, 0.022],
      [1.0, 0.024], // knuckles
    ],
    height: 0.062,
    radialSegments: 10,
    scaleX: 0.48,
    scaleZ: 1.05,
    zOffsetFn: (t) => -Math.sin((1 - t) * Math.PI * 0.5) * 0.008, // gentle natural finger curl
  });

  const handThumb = new THREE.CapsuleGeometry(0.009, 0.034, 4, 8);

  // 12. Articulated Legs (Glute-Thigh -> Knee -> Calf-Shin -> Sculpted Shoe)
  const thigh = createSculptedLathe({
    profile: [
      [0.0, 0.062], // knee top
      [0.24, 0.072], // lower quadriceps
      [0.56, 0.087], // mid thigh fullness
      [0.84, 0.098], // upper thigh / glute transition
      [1.0, 0.094], // hip socket merge
    ],
    height: 0.43,
    radialSegments: 16,
    scaleX: 0.95,
    scaleZ: 1.06,
    foldAmp: 0.0028,
    foldFreqY: 5,
    foldFreqA: 4,
    foldTwist: 1.3,
    zOffsetFn: (t) => Math.sin(t * Math.PI) * 0.007,
  });

  const kneeCap = new THREE.SphereGeometry(0.061, 12, 10);
  kneeCap.scale(0.96, 1.04, 1.02);

  const shin = createSculptedLathe({
    profile: [
      [0.0, 0.044], // ankle cuff
      [0.16, 0.047], // lower Achilles/shin
      [0.48, 0.059], // mid calf
      [0.72, 0.065], // gastrocnemius fullness
      [0.92, 0.061], // below knee
      [1.0, 0.059], // knee merge
    ],
    height: 0.41,
    radialSegments: 16,
    scaleX: 0.94,
    scaleZ: 1.05,
    foldAmp: 0.0024,
    foldFreqY: 4,
    foldFreqA: 4,
    foldTwist: 1.0,
    zOffsetFn: (t) => -Math.sin(clamp01((t - 0.25) / 0.65) * Math.PI) * 0.009, // calf posterior curve
  });

  // 13. Sculpted Leather Dress Shoe / Oxford (ZERO BoxGeometry)
  const shoeUpper = createSculptedLathe({
    profile: [
      [0.0, 0.044],
      [0.25, 0.049],
      [0.62, 0.044],
      [0.88, 0.034],
      [1.0, 0.018],
    ],
    height: 0.068,
    radialSegments: 16,
    scaleX: 0.92,
    scaleZ: 2.35,
    deformFn: (x, y, z, t) => {
      // Taper toe box smoothly forward (+Z) and keep heel counter fuller (-Z)
      let nx = x;
      let ny = y;
      if (z > 0.02) {
        const toeT = clamp01((z - 0.02) / 0.11);
        nx *= 1 - toeT * 0.26;
        if (t > 0.45) {
          ny -= toeT * (t - 0.45) * 0.032;
        }
      }
      return [nx, ny, z];
    },
  });

  const shoeSole = createSculptedLathe({
    profile: [
      [0.0, 0.047],
      [0.5, 0.051],
      [1.0, 0.048],
    ],
    height: 0.018,
    radialSegments: 16,
    scaleX: 0.95,
    scaleZ: 2.42,
    deformFn: (x, y, z) => {
      if (z > 0.02) {
        const toeT = clamp01((z - 0.02) / 0.11);
        return [x * (1 - toeT * 0.24), y, z];
      }
      return [x, y, z];
    },
  });

  cachedGeos = {
    head,
    hairCap,
    nose,
    ear,
    eyeSclera,
    eyeIris,
    brow,
    neckTrap,
    collar,
    torsoShirt,
    torsoCoat,
    coatLapelL,
    coatLapelR,
    coatButton,
    pelvis,
    belt,
    shoulderCap,
    upperArm,
    elbowCap,
    forearm,
    handPalm,
    handFingers,
    handThumb,
    thigh,
    kneeCap,
    shin,
    shoeUpper,
    shoeSole,
  };
  return cachedGeos;
}

// ---------------------------------------------------------------------------
// Pedestrian Builder & Zero-Allocation Natural Stride Rig
// ---------------------------------------------------------------------------

const DEFAULT_SKIN_TONE = 0xd6a686;
const DEFAULT_SHIRT_COLOR = 0xd8d2c6;
const DEFAULT_PANTS_COLOR = 0x262930;
const DEFAULT_COAT_COLOR = 0x2c2824;
const DEFAULT_HAIR_COLOR = 0x261d17;

/**
 * Builds a grounded (~1.76m, 1:7.5 human scale) anatomical civilian pedestrian
 * using sculpted LatheGeometry silhouettes and character subsurface/fabric shaders.
 * Faces +Z with feet grounded at y = 0. Zero BoxGeometry primitives.
 */
export function buildAnatomicalPedestrian(
  opts: AnatomicalPedestrianOptions = {}
): AnatomicalPedestrianRig {
  const geos = getSharedPedestrianGeos();

  const skinTone = opts.skinTone ?? DEFAULT_SKIN_TONE;
  const shirtColor = opts.shirtColor ?? DEFAULT_SHIRT_COLOR;
  const pantsColor = opts.pantsColor ?? DEFAULT_PANTS_COLOR;
  const coatColor = opts.coatColor ?? DEFAULT_COAT_COLOR;
  const hairColor = opts.hairColor ?? DEFAULT_HAIR_COLOR;
  const hasCoat = opts.hasCoat ?? true;
  const heightScale = opts.heightScale ?? 1.0;

  const ownedMaterials: THREE.Material[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.push(m);
    return m;
  };

  // Skin material with pre-integrated warm subsurface scattering + dermal micro-pores
  const skinMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: skinTone,
      roughness: 0.56,
      metalness: 0.0,
      clearcoat: 0.06,
      clearcoatRoughness: 0.65,
    })
  );
  applySkinSubsurfaceShader(skinMat, { sssStrength: 0.72, poreScale: 42.0 });

  // Shirt fabric material
  const shirtMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: shirtColor,
      roughness: 0.86,
      metalness: 0.0,
      sheen: 0.35,
      sheenRoughness: 0.85,
    })
  );
  applyClothingFabricShader(shirtMat, {
    weaveScale: 62.0,
    creaseDarken: 0.26,
    hemDamp: 0.12,
  });

  // Trousers fabric material
  const pantsMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: pantsColor,
      roughness: 0.88,
      metalness: 0.0,
      sheen: 0.28,
      sheenRoughness: 0.9,
    })
  );
  applyClothingFabricShader(pantsMat, {
    weaveScale: 54.0,
    creaseDarken: 0.3,
    hemDamp: 0.36,
  });

  // Tailored overcoat / blazer wool-twill material (or shirt sleeves when coatless)
  const coatMat = hasCoat
    ? trackMat(
        new THREE.MeshPhysicalMaterial({
          color: coatColor,
          roughness: 0.84,
          metalness: 0.0,
          sheen: 0.42,
          sheenRoughness: 0.8,
        })
      )
    : shirtMat;
  if (hasCoat) {
    applyClothingFabricShader(coatMat, {
      weaveScale: 48.0,
      creaseDarken: 0.32,
      hemDamp: 0.24,
    });
  }

  const sleeveMat = hasCoat ? coatMat : shirtMat;

  const hairMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: hairColor,
      roughness: 0.76,
      metalness: 0.04,
    })
  );

  const leatherMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1512,
      roughness: 0.44,
      metalness: 0.06,
    })
  );

  const soleMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x100e0d,
      roughness: 0.88,
      metalness: 0.02,
    })
  );

  const scleraMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeae5dc,
      roughness: 0.24,
      metalness: 0.0,
    })
  );

  const irisMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x221b16,
      roughness: 0.16,
      metalness: 0.05,
    })
  );

  const buttonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b1917,
      roughness: 0.38,
      metalness: 0.22,
    })
  );

  const makeMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    castShadow = true
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = castShadow;
    m.receiveShadow = true;
    return m;
  };

  // Root hierarchy
  const root = new THREE.Group();
  root.scale.setScalar(heightScale);

  // Pelvis anchor (~0.90m hip height at neutral stance)
  const PELVIS_BASE_Y = 0.905;
  const pelvisGroup = new THREE.Group();
  pelvisGroup.position.set(0, PELVIS_BASE_Y, 0);
  root.add(pelvisGroup);

  const pelvisMesh = makeMesh(geos.pelvis, pantsMat);
  pelvisMesh.position.set(0, 0.015, 0);
  pelvisGroup.add(pelvisMesh);

  const beltMesh = makeMesh(geos.belt, leatherMat, false);
  beltMesh.position.set(0, 0.105, 0);
  pelvisGroup.add(beltMesh);

  // Upper torso group pivoted at lumbar/waist
  const chestGroup = new THREE.Group();
  chestGroup.position.set(0, 0.095, 0);
  pelvisGroup.add(chestGroup);

  const shirtTorso = makeMesh(geos.torsoShirt, shirtMat);
  shirtTorso.position.set(0, 0.215, 0);
  chestGroup.add(shirtTorso);

  if (hasCoat) {
    const coatTorso = makeMesh(geos.torsoCoat, coatMat);
    coatTorso.position.set(0, 0.135, 0);
    chestGroup.add(coatTorso);

    // Sculpted notched lapels framing the shirt collar V-opening
    const lapelL = makeMesh(geos.coatLapelL, coatMat, false);
    lapelL.position.set(0.052, 0.315, 0.142);
    lapelL.rotation.set(-0.08, 0.22, -0.05);
    chestGroup.add(lapelL);

    const lapelR = makeMesh(geos.coatLapelR, coatMat, false);
    lapelR.position.set(-0.052, 0.315, 0.142);
    lapelR.rotation.set(-0.08, -0.22, 0.05);
    chestGroup.add(lapelR);

    // Front coat buttons
    for (let i = 0; i < 3; i++) {
      const btn = makeMesh(geos.coatButton, buttonMat, false);
      btn.position.set(0.012, 0.175 - i * 0.068, 0.142 - i * 0.004);
      chestGroup.add(btn);
    }
  }

  // Collar around base of neck
  const collarMesh = makeMesh(geos.collar, hasCoat ? coatMat : shirtMat, false);
  collarMesh.position.set(0, 0.445, 0.004);
  chestGroup.add(collarMesh);

  // Neck + Trapezius + Head hierarchy
  const neckGroup = new THREE.Group();
  neckGroup.position.set(0, 0.445, 0.005);
  chestGroup.add(neckGroup);

  const neckMesh = makeMesh(geos.neckTrap, skinMat);
  neckMesh.position.set(0, 0.048, -0.004);
  neckGroup.add(neckMesh);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.105, 0.006);
  neckGroup.add(headGroup);

  const headMesh = makeMesh(geos.head, skinMat);
  headMesh.position.set(0, 0.095, 0);
  headGroup.add(headMesh);

  const hairMesh = makeMesh(geos.hairCap, hairMat);
  hairMesh.position.set(0, 0.132, -0.006);
  headGroup.add(hairMesh);

  const noseMesh = makeMesh(geos.nose, skinMat, false);
  noseMesh.position.set(0, 0.089, 0.089);
  noseMesh.rotation.x = -0.14;
  headGroup.add(noseMesh);

  // Ears
  for (const side of [-1, 1] as const) {
    const earMesh = makeMesh(geos.ear, skinMat, false);
    earMesh.position.set(side * 0.074, 0.092, -0.006);
    earMesh.rotation.y = side * 0.18;
    earMesh.rotation.z = -side * 0.08;
    headGroup.add(earMesh);

    // Expressive eye (sclera + dark iris + brow arch)
    const sclera = makeMesh(geos.eyeSclera, scleraMat, false);
    sclera.position.set(side * 0.029, 0.104, 0.078);
    headGroup.add(sclera);

    const iris = makeMesh(geos.eyeIris, irisMat, false);
    iris.position.set(side * 0.029, 0.104, 0.0855);
    headGroup.add(iris);

    const brow = makeMesh(geos.brow, hairMat, false);
    brow.position.set(side * 0.030, 0.120, 0.083);
    brow.rotation.y = -side * 0.16;
    brow.rotation.z = side * 0.08;
    headGroup.add(brow);
  }

  // Articulated Arms (Left: +X, Right: -X in +Z-facing character frame)
  const buildArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.208, 0.405, 0.004);
    chestGroup.add(shoulder);

    const deltoid = makeMesh(geos.shoulderCap, sleeveMat);
    deltoid.position.set(-side * 0.012, -0.012, 0);
    shoulder.add(deltoid);

    const uArm = makeMesh(geos.upperArm, sleeveMat);
    uArm.position.set(0, -0.145, 0);
    shoulder.add(uArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.285, 0);
    shoulder.add(elbow);

    const elbowJoint = makeMesh(geos.elbowCap, sleeveMat, false);
    elbow.add(elbowJoint);

    const fArm = makeMesh(geos.forearm, sleeveMat);
    fArm.position.set(0, -0.135, 0);
    elbow.add(fArm);

    const handGroup = new THREE.Group();
    handGroup.position.set(0, -0.272, 0);
    elbow.add(handGroup);

    const palm = makeMesh(geos.handPalm, skinMat, false);
    palm.position.set(0, -0.036, 0.004);
    handGroup.add(palm);

    const fingers = makeMesh(geos.handFingers, skinMat, false);
    fingers.position.set(0, -0.098, 0.006);
    handGroup.add(fingers);

    const thumb = makeMesh(geos.handThumb, skinMat, false);
    thumb.position.set(-side * 0.016, -0.044, 0.026);
    thumb.rotation.set(0.45, 0, side * 0.35);
    handGroup.add(thumb);

    return { shoulder, elbow };
  };

  const armL = buildArm(1);
  const armR = buildArm(-1);

  // Articulated Legs (Left: +X, Right: -X)
  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.098, -0.025, 0);
    pelvisGroup.add(hip);

    const thighMesh = makeMesh(geos.thigh, pantsMat);
    thighMesh.position.set(0, -0.21, 0);
    hip.add(thighMesh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.42, 0);
    hip.add(knee);

    const kneeMesh = makeMesh(geos.kneeCap, pantsMat, false);
    knee.add(kneeMesh);

    const shinMesh = makeMesh(geos.shin, pantsMat);
    shinMesh.position.set(0, -0.20, 0);
    knee.add(shinMesh);

    const ankle = new THREE.Group();
    ankle.position.set(0, -0.405, 0);
    knee.add(ankle);

    const shoeMesh = makeMesh(geos.shoeUpper, leatherMat);
    shoeMesh.position.set(0, -0.016, 0.038);
    ankle.add(shoeMesh);

    const soleMesh = makeMesh(geos.shoeSole, soleMat, false);
    soleMesh.position.set(0, -0.046, 0.038);
    ankle.add(soleMesh);

    return { hip, knee, ankle };
  };

  const legL = buildLeg(1);
  const legR = buildLeg(-1);

  // Internal animation state (zero per-frame allocations)
  let walkPhase = 0;
  let idleTime = 0;

  const updateStride = (dt: number, speed: number, phaseOffset: number): void => {
    const safeDt = dt > 0.1 ? 0.1 : dt < 0 ? 0 : dt;
    idleTime += safeDt;

    const absSpeed = speed < 0 ? -speed : speed;
    // Stride cadence scales naturally with walking speed (~1.3 m/s -> ~1.7 steps/sec)
    if (absSpeed > 0.02) {
      walkPhase += safeDt * absSpeed * 4.2;
    }

    const walkWeight = clamp01(absSpeed / 0.85);
    const strideScale = Math.min(1.28, 0.55 + absSpeed * 0.42) * walkWeight;
    const ph = walkPhase + phaseOffset;

    const sinP = Math.sin(ph);
    const cosP = Math.cos(ph);
    const sin2P = Math.sin(ph * 2);
    const cos2P = Math.cos(ph * 2);

    // Subtle idle breathing
    const breath = Math.sin(idleTime * 1.85 + phaseOffset);

    // 1. Pelvis vertical bob (2x stride), lateral hip sway (1x), pelvic roll & yaw
    pelvisGroup.position.y =
      PELVIS_BASE_Y + (cos2P * 0.024 - 0.012) * walkWeight + breath * 0.0025;
    pelvisGroup.position.x = sinP * 0.018 * walkWeight;
    pelvisGroup.rotation.z = -sinP * 0.042 * walkWeight;
    pelvisGroup.rotation.y = sinP * 0.068 * walkWeight;

    // 2. Alternating leg swing (+Z forward: negative X rotation swings thigh forward)
    const swingAmp = 0.46 * strideScale;
    const thighL = -sinP * swingAmp;
    const thighR = sinP * swingAmp;
    legL.hip.rotation.x = thighL;
    legR.hip.rotation.x = thighR;

    // 3. Natural knee flexion (+X bends shin backward)
    // Prominent bend during swing phase (when cosP > 0 for L, < 0 for R) + mild stance cushion
    const swingL = cosP > 0 ? cosP : 0;
    const swingR = cosP < 0 ? -cosP : 0;
    const stanceL = sinP < -0.1 ? -sinP * 0.12 : 0;
    const stanceR = sinP > 0.1 ? sinP * 0.12 : 0;
    legL.knee.rotation.x = (0.04 + swingL * 0.68 + stanceL) * walkWeight;
    legR.knee.rotation.x = (0.04 + swingR * 0.68 + stanceR) * walkWeight;

    // 4. Ankle pitch (heel-strike dorsiflexion & toe-off plantarflexion)
    legL.ankle.rotation.x = (-sinP * 0.16 - swingL * 0.18) * walkWeight;
    legR.ankle.rotation.x = (sinP * 0.16 - swingR * 0.18) * walkWeight;

    // 5. Upper torso counter-twist, slight forward walking lean, breathing expansion
    chestGroup.rotation.y = -sinP * 0.115 * walkWeight;
    chestGroup.rotation.x = 0.045 * walkWeight + sin2P * 0.012 * walkWeight + breath * 0.008;
    chestGroup.rotation.z = sinP * 0.028 * walkWeight;

    // 6. Counter-swinging arms (opposite phase to legs) + relaxed elbow bend
    const armAmp = 0.38 * strideScale;
    armL.shoulder.rotation.x = sinP * armAmp;
    armR.shoulder.rotation.x = -sinP * armAmp;
    // Slight natural outward arm hang so hands clear coat/thighs
    armL.shoulder.rotation.z = 0.055 + breath * 0.008;
    armR.shoulder.rotation.z = -0.055 - breath * 0.008;

    // Forearm bends forward (-X) slightly at rest and more on forward arm swing
    const armFwdL = -sinP > 0 ? -sinP : 0;
    const armFwdR = sinP > 0 ? sinP : 0;
    armL.elbow.rotation.x = -0.14 - (0.08 + armFwdL * 0.28) * walkWeight;
    armR.elbow.rotation.x = -0.14 - (0.08 + armFwdR * 0.28) * walkWeight;

    // 7. Subtle head stabilization (counteracts torso yaw & lean)
    headGroup.rotation.y = sinP * 0.048 * walkWeight + Math.sin(idleTime * 0.55 + phaseOffset) * 0.03;
    headGroup.rotation.x = -0.032 * walkWeight - breath * 0.006;
    headGroup.rotation.z = -sinP * 0.014 * walkWeight;
  };

  // Initialize neutral resting pose
  updateStride(0, 0, 0);

  const dispose = (): void => {
    for (const mat of ownedMaterials) {
      mat.dispose();
    }
    ownedMaterials.length = 0;
  };

  return { root, updateStride, dispose };
}
