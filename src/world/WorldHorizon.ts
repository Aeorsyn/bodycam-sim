import * as THREE from 'three';
import type { BodycamSettings } from '../types/bodycam';

export interface WorldHorizonOptions {
  innerRadius?: number;
  outerRadius?: number;
  mountainHeight?: number;
  preset?: BodycamSettings['lightingPreset'];
}

export interface WorldHorizonSystem {
  group: THREE.Group;
  setLightingPreset: (preset: BodycamSettings['lightingPreset']) => void;
  dispose: () => void;
}

// ============================================================================
// Seamless 2D Value Noise & Multi-Octave Ridged Multifractal Helpers
// ============================================================================

function hash2D(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz);
  const b = hash2D(ix + 1, iz);
  const c = hash2D(ix, iz + 1);
  const d = hash2D(ix + 1, iz + 1);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2D(x * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.04;
  }
  return sum / norm;
}

function ridgedNoise2D(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(x * freq, z * freq);
    let signal = 1 - Math.abs(n * 2 - 1);
    signal *= signal * weight;
    weight = Math.max(0.15, Math.min(1, signal * 1.8));
    sum += signal * amp;
    norm += amp;
    amp *= 0.48;
    freq *= 2.12;
  }
  return sum / norm;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// ============================================================================
// Procedural Horizon Haze Gradient Texture
// ============================================================================

function createHorizonBandTexture(): THREE.CanvasTexture {
  const w = 16;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  grad.addColorStop(0.38, 'rgba(255,255,255,0.22)');
  grad.addColorStop(0.68, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.88, 'rgba(255,255,255,0.92)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.98)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ============================================================================
// World Horizon System Factory
// ============================================================================

export function createWorldHorizon(options?: WorldHorizonOptions): WorldHorizonSystem {
  const innerRadius = options?.innerRadius ?? 72;
  const outerRadius = options?.outerRadius ?? 420;
  const mountainHeight = options?.mountainHeight ?? 78;
  const initialPreset: BodycamSettings['lightingPreset'] = options?.preset ?? 'overcast_cqb';

  const group = new THREE.Group();
  group.name = 'WorldHorizon';

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTextures: THREE.Texture[] = [];

  // --------------------------------------------------------------------------
  // 1. Annular Terrain Mesh: Earth Skirt + Rolling Foothills + Alpine Range Ring
  // --------------------------------------------------------------------------
  const angularSegs = 144;
  const radialSegs = 28;
  const skirtStart = Math.max(24, innerRadius - 14);
  const baseFloorY = -0.42;

  const vertCount = (radialSegs + 1) * (angularSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const colors = new Float32Array(vertCount * 3);
  const indices: number[] = [];

  // Non-linear radial distribution: denser near foothills, wider in far peaks
  const radialRadii = new Float32Array(radialSegs + 1);
  for (let r = 0; r <= radialSegs; r++) {
    const u = r / radialSegs;
    const eased = Math.pow(u, 1.32);
    radialRadii[r] = skirtStart + (outerRadius - skirtStart) * eased;
  }

  for (let r = 0; r <= radialSegs; r++) {
    const rad = radialRadii[r];
    const radialT = (rad - innerRadius) / Math.max(1, outerRadius - innerRadius);

    // Envelopes for foothills (mid-ground) and distant mountain peaks
    const foothillEnv =
      smoothstep(0.0, 0.24, radialT) * (1 - smoothstep(0.45, 0.72, radialT) * 0.35);
    const mountainEnv =
      smoothstep(0.22, 0.62, radialT) * (1 - smoothstep(0.86, 1.0, radialT) * 0.55);

    for (let a = 0; a <= angularSegs; a++) {
      // Exact wrap at a === angularSegs so 0 and 2*PI match seamlessly
      const theta = ((a % angularSegs) / angularSegs) * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const wx = cosT * rad;
      const wz = sinT * rad;

      let y = baseFloorY;
      if (radialT > 0) {
        // Rolling earth foothills
        const hillNoise = fbm2D(wx * 0.011 + 17.3, wz * 0.011 - 9.4, 4);
        const foothillH = hillNoise * (mountainHeight * 0.24) * foothillEnv;

        // Multi-octave ridged mountain peaks + broad range modulation
        const rangeMask = 0.55 + 0.55 * fbm2D(cosT * 2.1 + 5.2, sinT * 2.1 - 3.8, 3);
        const ridgePrimary = ridgedNoise2D(wx * 0.0072 - 11.1, wz * 0.0072 + 23.7, 4);
        const ridgeSpur = ridgedNoise2D(wx * 0.0165 + 41.0, wz * 0.0165 - 19.2, 3);
        const mountainH =
          (ridgePrimary * 0.78 + ridgeSpur * 0.22) *
          rangeMask *
          mountainHeight *
          mountainEnv;

        // Subtle outer skirt drop below ground near map edge so no z-fighting occurs
        const skirtBlend = smoothstep(0.0, 0.08, radialT);
        y = baseFloorY + (foothillH + mountainH) * skirtBlend;
      }

      const idx = (r * (angularSegs + 1) + a) * 3;
      positions[idx] = wx;
      positions[idx + 1] = y;
      positions[idx + 2] = wz;
    }
  }

  for (let r = 0; r < radialSegs; r++) {
    for (let a = 0; a < angularSegs; a++) {
      const i0 = r * (angularSegs + 1) + a;
      const i1 = i0 + 1;
      const i2 = (r + 1) * (angularSegs + 1) + a;
      const i3 = i2 + 1;
      // Upward-facing winding
      indices.push(i0, i1, i2);
      indices.push(i1, i3, i2);
    }
  }

  const terrainGeo = new THREE.BufferGeometry();
  terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  terrainGeo.setIndex(indices);
  terrainGeo.computeVertexNormals();

  // Vertex-colored rock / pine-slope / snow-ridge / earth-valley shading
  const normals = terrainGeo.attributes.normal as THREE.BufferAttribute;
  const colEarth = new THREE.Color(0x2f3126);
  const colPine = new THREE.Color(0x233024);
  const colRock = new THREE.Color(0x4f5459);
  const colSnow = new THREE.Color(0xb8c3ce);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < vertCount; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const ny = normals.getY(i);

    const elevNorm = Math.max(0, Math.min(1, (py - baseFloorY) / Math.max(1, mountainHeight)));
    const micro = (valueNoise2D(px * 0.045, pz * 0.045) - 0.5) * 0.14;

    // 1. Earth valley floor -> pine-forested lower/mid slopes
    const pineBlend = smoothstep(0.03, 0.24, elevNorm);
    tmpCol.copy(colEarth).lerp(colPine, pineBlend);

    // 2. Alpine rock crags on steeper slopes and higher elevations
    const steepness = smoothstep(0.86, 0.56, ny);
    const highRock = smoothstep(0.36, 0.68, elevNorm);
    const rockFactor = Math.max(steepness * 0.85, highRock);
    tmpCol.lerp(colRock, rockFactor);

    // 3. Snow-dusted high ridges (preferring ridges/flatter ledges near summits)
    const snowElev = smoothstep(0.62, 0.88, elevNorm + micro * 0.45);
    const snowSlope = smoothstep(0.45, 0.72, ny);
    const snowFactor = snowElev * snowSlope * 0.82;
    tmpCol.lerp(colSnow, snowFactor);

    // Subtle tonal micro-variation and valley darkening
    const shade = 0.86 + elevNorm * 0.2 + micro;
    colors[i * 3] = Math.max(0, Math.min(1, tmpCol.r * shade));
    colors[i * 3 + 1] = Math.max(0, Math.min(1, tmpCol.g * shade));
    colors[i * 3 + 2] = Math.max(0, Math.min(1, tmpCol.b * shade));
  }

  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  ownedGeos.push(terrainGeo);

  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.96,
    metalness: 0.0,
    fog: true,
  });
  ownedMats.push(terrainMat);

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.name = 'WorldHorizonTerrain';
  terrainMesh.receiveShadow = false;
  terrainMesh.castShadow = false;
  group.add(terrainMesh);

  // --------------------------------------------------------------------------
  // 2. Far Atmospheric Horizon Skirt / Haze Band (seamless sky-fog blend)
  // --------------------------------------------------------------------------
  const hazeTex = createHorizonBandTexture();
  ownedTextures.push(hazeTex);

  const hazeBandGeo = new THREE.CylinderGeometry(
    outerRadius * 0.985,
    outerRadius * 0.985,
    mountainHeight * 1.45,
    64,
    1,
    true
  );
  ownedGeos.push(hazeBandGeo);

  const hazeBandMat = new THREE.MeshBasicMaterial({
    map: hazeTex,
    color: 0x32404d,
    side: THREE.BackSide,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    fog: false,
  });
  ownedMats.push(hazeBandMat);

  const hazeBand = new THREE.Mesh(hazeBandGeo, hazeBandMat);
  hazeBand.name = 'WorldHorizonHazeBand';
  hazeBand.position.y = mountainHeight * 0.56;
  group.add(hazeBand);

  // --------------------------------------------------------------------------
  // 3. Freeze Static Matrices
  // --------------------------------------------------------------------------
  group.updateMatrixWorld(true);
  group.traverse((obj) => {
    obj.matrixAutoUpdate = false;
    obj.updateMatrix();
    obj.matrixWorldAutoUpdate = false;
  });

  // --------------------------------------------------------------------------
  // 4. Lighting Preset Synchronization
  // --------------------------------------------------------------------------
  const setLightingPreset = (preset: BodycamSettings['lightingPreset']): void => {
    if (preset === 'overcast_cqb') {
      terrainMat.color.setHex(0xcbd6e0);
      terrainMat.emissive.setHex(0x1b232b);
      terrainMat.emissiveIntensity = 0.22;
      hazeBandMat.color.setHex(0x313e4b);
      hazeBandMat.opacity = 0.76;
    } else if (preset === 'night_raid') {
      terrainMat.color.setHex(0x4b5e78);
      terrainMat.emissive.setHex(0x070c14);
      terrainMat.emissiveIntensity = 0.14;
      hazeBandMat.color.setHex(0x070b12);
      hazeBandMat.opacity = 0.88;
    } else {
      // harsh_sun
      terrainMat.color.setHex(0xf4eee2);
      terrainMat.emissive.setHex(0x3c4d5e);
      terrainMat.emissiveIntensity = 0.16;
      hazeBandMat.color.setHex(0x9ab3c8);
      hazeBandMat.opacity = 0.72;
    }
  };

  setLightingPreset(initialPreset);

  const dispose = (): void => {
    for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
    for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
    for (let i = 0; i < ownedTextures.length; i++) ownedTextures[i].dispose();
    ownedGeos.length = 0;
    ownedMats.length = 0;
    ownedTextures.length = 0;
  };

  return {
    group,
    setLightingPreset,
    dispose,
  };
}
