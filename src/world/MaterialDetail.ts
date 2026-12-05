import * as THREE from 'three';

/**
 * Shared per-pixel detail helpers for the procedural material libraries.
 *
 *  - applyMaterialDetail(): injects a tiled high-frequency detail normal/roughness layer,
 *    macro albedo/roughness breakup (hides tiling), crevice grime driven by the AO map and
 *    edge wear into a MeshStandardMaterial through onBeforeCompile.
 *  - paintSurfaceWear(): paints seamless micro-scratches, dirt streaks, stains, smudges and
 *    dust directly onto the canvas textures.
 */

export type WearKind =
  | 'concrete'
  | 'metal'
  | 'rust'
  | 'glass'
  | 'wood'
  | 'fabric'
  | 'tile'
  | 'paint'
  | 'stone'
  | 'asphalt'
  | 'organic';

export interface MaterialDetailOptions {
  /** Detail tiling relative to mesh UV (default 6). */
  detailScale?: number;
  /** Detail normal strength (default 0.6). */
  normalStrength?: number;
  /** Macro breakup tiling relative to mesh UV (default 0.31). */
  macroScale?: number;
  /** Macro albedo variation amplitude (default 0.22). */
  macroStrength?: number;
  /** Crevice grime darkening using AO map (default 0.35). */
  grime?: number;
  /** Edge wear amount (default 0.25). */
  edgeWear?: number;
  /** Roughness variation amplitude (default 0.18). */
  roughnessVariation?: number;
}

// ---------------------------------------------------------------------------
// Shared tileable detail textures (created lazily, reference counted)
// ---------------------------------------------------------------------------
const DETAIL_SIZE = 256;
let detailNormal: THREE.CanvasTexture | null = null;
let detailMacro: THREE.CanvasTexture | null = null;
let detailRefs = 0;

function rng32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable multi-octave value noise in [0,1], size n*n. */
function tileableNoise(n: number, seed: number, octaves: Array<[number, number]>): Float32Array {
  const out = new Float32Array(n * n);
  const rand = rng32(seed);
  let total = 0;
  for (const [freq, amp] of octaves) {
    total += amp;
    const g = new Float32Array(freq * freq);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    for (let y = 0; y < n; y++) {
      const fy = (y / n) * freq;
      const y0 = Math.floor(fy);
      const ty = fy - y0;
      const sy = ty * ty * (3 - 2 * ty);
      const ya = y0 % freq;
      const yb = (y0 + 1) % freq;
      for (let x = 0; x < n; x++) {
        const fx = (x / n) * freq;
        const x0 = Math.floor(fx);
        const tx = fx - x0;
        const sx = tx * tx * (3 - 2 * tx);
        const xa = x0 % freq;
        const xb = (x0 + 1) % freq;
        const a = g[ya * freq + xa] + (g[ya * freq + xb] - g[ya * freq + xa]) * sx;
        const b = g[yb * freq + xa] + (g[yb * freq + xb] - g[yb * freq + xa]) * sx;
        out[y * n + x] += (a + (b - a) * sy) * amp;
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function makeDetailTexture(canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildDetailTextures(): void {
  const n = DETAIL_SIZE;
  // Height: grain + pits, with a few seamless micro-scratches.
  const height = tileableNoise(n, 7711, [
    [16, 0.2],
    [32, 0.25],
    [64, 0.3],
    [128, 0.25],
  ]);
  const scratch = new Float32Array(n * n);
  const rand = rng32(4242);
  for (let i = 0; i < 70; i++) {
    const x0 = rand() * n;
    const y0 = rand() * n;
    const ang = rand() * Math.PI;
    const len = 10 + rand() * 40;
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const depth = 0.3 + rand() * 0.7;
    for (let t = 0; t < len; t++) {
      const px = (Math.round(x0 + dx * t) + n * 4) % n;
      const py = (Math.round(y0 + dy * t) + n * 4) % n;
      scratch[py * n + px] = Math.max(scratch[py * n + px], depth);
    }
  }
  const macro = tileableNoise(n, 1337, [
    [3, 0.5],
    [6, 0.3],
    [12, 0.2],
  ]);

  const nCanvas = document.createElement('canvas');
  nCanvas.width = n;
  nCanvas.height = n;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(n, n);
  const mCanvas = document.createElement('canvas');
  mCanvas.width = n;
  mCanvas.height = n;
  const mCtx = mCanvas.getContext('2d')!;
  const mImg = mCtx.createImageData(n, n);

  const hAt = (x: number, y: number): number => {
    const i = (y & (n - 1)) * n + (x & (n - 1));
    return height[i] - scratch[i] * 0.35;
  };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const gx = (hAt(x + 1, y) - hAt(x - 1, y)) * 5.0;
      const gy = (hAt(x, y + 1) - hAt(x, y - 1)) * 5.0;
      const inv = 1 / Math.sqrt(gx * gx + gy * gy + 1);
      const i = (y * n + x) * 4;
      nImg.data[i] = ((-gx * inv * 0.5 + 0.5) * 255) | 0;
      nImg.data[i + 1] = ((gy * inv * 0.5 + 0.5) * 255) | 0;
      nImg.data[i + 2] = ((inv * 0.5 + 0.5) * 255) | 0;
      nImg.data[i + 3] = 255;
      // R macro, G fine grain height, B scratch mask
      mImg.data[i] = Math.max(0, Math.min(255, (macro[y * n + x] * 255) | 0));
      mImg.data[i + 1] = Math.max(0, Math.min(255, (height[y * n + x] * 255) | 0));
      mImg.data[i + 2] = (scratch[y * n + x] * 255) | 0;
      mImg.data[i + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);
  mCtx.putImageData(mImg, 0, 0);
  detailNormal = makeDetailTexture(nCanvas, false);
  detailMacro = makeDetailTexture(mCanvas, false);
}

/** Drop one reference to the shared detail textures; disposes them when unused. */
export function releaseMaterialDetail(): void {
  detailRefs = Math.max(0, detailRefs - 1);
  if (detailRefs === 0) {
    detailNormal?.dispose();
    detailMacro?.dispose();
    detailNormal = null;
    detailMacro = null;
  }
}

/** Acquire the shared textures for a library (pair with releaseMaterialDetail in dispose()). */
export function acquireMaterialDetail(): void {
  detailRefs++;
  if (!detailNormal) buildDetailTextures();
}

// ---------------------------------------------------------------------------
// Shader injection
// ---------------------------------------------------------------------------
const FRAG_DECL = /* glsl */ `
varying vec2 vMdUv;
varying vec3 vDetailWorldPos;
varying vec3 vDetailWorldNormal;
uniform sampler2D mdDetailN;
uniform sampler2D mdDetailM;
uniform vec4 uMdA; // detailScale, normalStrength, macroScale, macroStrength
uniform vec3 uMdB; // grime, edgeWear, roughVariation

float mdHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float mdNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mdHash12(i);
  float b = mdHash12(i + vec2(1.0, 0.0));
  float c = mdHash12(i + vec2(0.0, 1.0));
  float d = mdHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

/**
 * Adds the detail layer to a MeshStandardMaterial. Safe with existing map / normalMap /
 * roughnessMap / aoMap. Call acquireMaterialDetail() once per library before using.
 */
export function applyMaterialDetail(
  mat: THREE.MeshStandardMaterial,
  opts: MaterialDetailOptions = {}
): THREE.MeshStandardMaterial {
  if (!detailNormal) acquireMaterialDetail();
  const a = new THREE.Vector4(
    opts.detailScale ?? 6,
    opts.normalStrength ?? 0.6,
    opts.macroScale ?? 0.31,
    opts.macroStrength ?? 0.22
  );
  const b = new THREE.Vector3(opts.grime ?? 0.35, opts.edgeWear ?? 0.25, opts.roughnessVariation ?? 0.18);
  const nTex = detailNormal!;
  const mTex = detailMacro!;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.mdDetailN = { value: nTex };
    shader.uniforms.mdDetailM = { value: mTex };
    shader.uniforms.uMdA = { value: a };
    shader.uniforms.uMdB = { value: b };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vMdUv;\nvarying vec3 vDetailWorldPos;\nvarying vec3 vDetailWorldNormal;'
      )
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMdUv = uv;')
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `#include <worldpos_vertex>
        {
          vec4 mdWp = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            mdWp = instanceMatrix * mdWp;
          #endif
          mdWp = modelMatrix * mdWp;
          vDetailWorldPos = mdWp.xyz;

          vec3 mdWn = objectNormal;
          #ifdef USE_INSTANCING
            mdWn = mat3( instanceMatrix ) * mdWn;
          #endif
          vec3 mdWnRaw = mat3( modelMatrix ) * mdWn;
          float mdWnLen = length( mdWnRaw );
          vDetailWorldNormal = ( mdWnLen > 1e-5 ) ? ( mdWnRaw / mdWnLen ) : vec3( 0.0, 1.0, 0.0 );
        }`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_DECL)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        vec2 mdUvD = vMdUv * uMdA.x;
        vec4 mdMacroS = texture2D(mdDetailM, vMdUv * uMdA.z);
        vec4 mdFineS = texture2D(mdDetailM, mdUvD);
        float mdMacro = mdMacroS.r;
        float mdFine = mdFineS.g;
        float mdCav = 1.0;
        #ifdef USE_AOMAP
          mdCav = texture2D(aoMap, vAoMapUv).r;
        #endif
        float mdCrev = 1.0 - mdCav;
        diffuseColor.rgb *= 1.0 + (mdMacro - 0.5) * uMdA.w + (mdFine - 0.5) * uMdA.w * 0.5;
        // crevice grime / wetness: darken and desaturate toward a dirty brown-grey
        vec3 mdGrimeCol = vec3(0.05, 0.045, 0.04);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mdGrimeCol * 6.0, clamp(mdCrev * uMdB.x * (0.6 + mdMacro), 0.0, 0.85));
        // edge wear: bright, polished high spots where the cavity is open
        float mdEdge = smoothstep(0.62, 0.9, mdFine) * smoothstep(0.35, 0.7, mdMacro) * smoothstep(0.7, 1.0, mdCav);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.35 + 0.02, mdEdge * uMdB.y);
        diffuseColor.rgb *= 1.0 - mdMacroS.b * 0.12; // micro-scratch darkening

        // Procedural world-space dampness & micro-puddle modulation on upward-facing surfaces
        float mdWnLenF = length(vDetailWorldNormal);
        vec3 mdWorldN = (mdWnLenF > 1e-5) ? (vDetailWorldNormal / mdWnLenF) : vec3(0.0, 1.0, 0.0);
        float mdUpMask = smoothstep(0.5, 0.88, mdWorldN.y);
        float mdWNoiseLow = mdNoise2D(vDetailWorldPos.xz * 0.22 + vec2(3.7, 9.1));
        float mdWNoiseMid = mdNoise2D(vDetailWorldPos.xz * 0.78 + vec2(17.3, 5.4));
        float mdWNoiseHi  = mdNoise2D(vDetailWorldPos.xz * 2.45 + vec2(41.2, 13.8));
        float mdWetField = mdWNoiseLow * 0.58 + mdWNoiseMid * 0.30 + mdWNoiseHi * 0.12;
        float mdDampPatch = smoothstep(0.42, 0.84, mdWetField + mdCrev * 0.22) * mdUpMask;
        float mdPuddle = smoothstep(0.66, 0.88, mdWetField + mdCrev * 0.18 - mdFine * 0.08) * mdUpMask;
        // Porous wet darkening in damp spots & pooled micro-puddles
        float mdWetDark = clamp(mdDampPatch * 0.17 + mdPuddle * 0.23, 0.0, 0.40);
        diffuseColor.rgb *= (1.0 - mdWetDark);

        // Vertical wall rain-streak runoff & ground-splash rising damp (vertical/steep surfaces)
        float mdWallMask = 1.0 - smoothstep(0.22, 0.45, abs(mdWorldN.y));
        float mdWallU = vDetailWorldPos.x * abs(mdWorldN.z) + vDetailWorldPos.z * abs(mdWorldN.x);
        float mdStreakLo = mdNoise2D(vec2(mdWallU * 1.35 + 2.1, vDetailWorldPos.y * 0.24));
        float mdStreakHi = mdNoise2D(vec2(mdWallU * 4.20 + 11.7, vDetailWorldPos.y * 0.58 + mdStreakLo * 0.6));
        float mdStreakRibbon = smoothstep(0.50, 0.86, mdStreakLo * 0.58 + mdStreakHi * 0.42);
        float mdWallRunoff = mdWallMask * mdStreakRibbon * (0.55 + 0.45 * mdMacro);

        float mdDampTideNoise = mdNoise2D(vec2(mdWallU * 0.85 + 5.3, vDetailWorldPos.y * 1.4)) * 0.26
                              + mdNoise2D(vec2(mdWallU * 2.90, 1.7)) * 0.12;
        float mdFloorSplash = smoothstep(0.78, 0.04, vDetailWorldPos.y + (mdDampTideNoise - 0.19))
                            * smoothstep(-0.60, -0.05, vDetailWorldPos.y);
        float mdRisingDamp = mdWallMask * mdFloorSplash * (0.68 + 0.32 * mdMacro);

        float mdWallDark = clamp(mdWallRunoff * 0.14 + mdRisingDamp * 0.22, 0.0, 0.34);
        diffuseColor.rgb *= (1.0 - mdWallDark);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor += (mdFine - 0.5) * uMdB.z + (mdMacro - 0.5) * uMdB.z * 1.2;
        roughnessFactor -= mdCrev * uMdB.x * 0.35; // damp crevices read slightly glossier
        roughnessFactor -= mdEdge * uMdB.y * 0.3;
        roughnessFactor -= mdMacroS.b * 0.12;
        // World-space dampness & micro-puddle gloss for crisp rain-soaked specular glints
        roughnessFactor -= mdDampPatch * 0.18;
        roughnessFactor -= mdWallRunoff * 0.11 + mdRisingDamp * 0.14;
        roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.08 + mdFine * 0.05), mdPuddle * 0.78);
        roughnessFactor = clamp(roughnessFactor, 0.04, 1.0);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          vec3 mdN = texture2D(mdDetailN, mdUvD).xyz * 2.0 - 1.0;
          // Standing micro-puddles level out high-frequency surface micro-grain
          mdN.xy *= uMdA.y * faceDirection * mix(1.0, 0.22, mdPuddle);
          vec3 mdQ0 = dFdx(-vViewPosition);
          vec3 mdQ1 = dFdy(-vViewPosition);
          vec2 mdS0 = dFdx(mdUvD);
          vec2 mdS1 = dFdy(mdUvD);
          vec3 mdQ1p = cross(mdQ1, normal);
          vec3 mdQ0p = cross(normal, mdQ0);
          vec3 mdT = mdQ1p * mdS0.x + mdQ0p * mdS1.x;
          vec3 mdB = mdQ1p * mdS0.y + mdQ0p * mdS1.y;
          float mdDet = max(dot(mdT, mdT), dot(mdB, mdB));
          float mdSc = (mdDet > 1e-10) ? inversesqrt(mdDet) : 0.0;
          vec3 mdPerturbedN = mat3(mdT * mdSc, mdB * mdSc, normal) * mdN;
          float mdPNLen = length(mdPerturbedN);
          normal = (mdPNLen > 1e-5) ? (mdPerturbedN / mdPNLen) : normal;
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          // Subtle horizon/grazing-angle Fresnel micro-sheen on damp/rough surfaces
          // Driven by actual scene lighting so unlit geometry stays pitch-dark
          float mdVLen = length(vViewPosition);
          vec3 mdViewDir = (mdVLen > 1e-5) ? (vViewPosition / mdVLen) : vec3(0.0, 0.0, 1.0);
          float mdNdotV = clamp(dot(normal, mdViewDir), 0.0, 1.0);
          float mdGrazing = pow(max(1.0 - mdNdotV, 1e-5), 4.2);
          float mdWetSheenMask = clamp(
            0.26 + mdDampPatch * 0.46 + mdPuddle * 0.56 + mdRisingDamp * 0.28 + mdWallRunoff * 0.16 + (1.0 - roughnessFactor) * 0.24,
            0.0,
            1.25
          );
          vec3 mdDirectLit = reflectedLight.directDiffuse + reflectedLight.directSpecular;
          vec3 mdIndirectLit = reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular;
          vec3 mdSheenSrc = mdDirectLit * 0.42 + mdIndirectLit * 0.22;
          float mdMicroGlint = 0.78 + 0.44 * smoothstep(0.35, 0.85, mdFine);
          outgoingLight += mdSheenSrc * (mdGrazing * mdWetSheenMask * mdMicroGlint * 0.34);

          // View-angle-dependent micro-aggregate / mineral silica glints under direct lights/flashlight
          // Strictly gated by direct illumination so unlit darkness has zero self-glow
          float mdDirectLum = dot(mdDirectLit, vec3(0.2126, 0.7152, 0.0722));
          float mdGlintGate = smoothstep(0.025, 0.28, mdDirectLum);
          if (mdGlintGate > 0.001) {
            vec3 mdCell = floor(vDetailWorldPos * 36.0 + mdWorldN * 0.25);
            float mdCellA = mdHash12(mdCell.xz + vec2(mdCell.y * 19.31, 7.13));
            float mdCellB = mdHash12(mdCell.xy * 1.37 + vec2(mdCell.z * 23.17, 13.7));
            vec3 mdSparkRaw = vec3(mdCellA * 2.0 - 1.0, mdCellB * 2.0 - 1.0, 0.45 + 0.55 * mdFine);
            float mdSparkLen = length(mdSparkRaw);
            vec3 mdSparkDir = (mdSparkLen > 1e-5) ? (mdSparkRaw / mdSparkLen) : vec3(0.0, 0.0, 1.0);
            float mdAlign = clamp(dot(mdSparkDir, mdViewDir), 0.0, 1.0);
            float mdSparkle = pow(max(mdAlign, 1e-5), 26.0)
                            * smoothstep(0.74, 0.985, mdCellA)
                            * smoothstep(0.42, 0.92, mdFine);
            float mdMineralMask = (1.0 - smoothstep(0.84, 0.96, roughnessFactor))
                                * clamp(0.30 + mdDampPatch * 0.65 + mdPuddle * 0.45 + mdRisingDamp * 0.50 + mdWallRunoff * 0.25, 0.0, 1.25);
            outgoingLight += mdDirectLit * (mdSparkle * mdMineralMask * mdGlintGate * 0.85);
          }
        }
        #include <opaque_fragment>`
      );
  };
  mat.customProgramCacheKey = () => 'materialDetail-v3';
  mat.needsUpdate = true;
  return mat;
}

// ---------------------------------------------------------------------------
// Canvas wear painter (seamless: every mark is also drawn at wrapped offsets)
// ---------------------------------------------------------------------------
function wrapDraw(size: number, x: number, y: number, r: number, draw: (px: number, py: number) => void): void {
  const xs = [0];
  const ys = [0];
  if (x - r < 0) xs.push(size);
  if (x + r > size) xs.push(-size);
  if (y - r < 0) ys.push(size);
  if (y + r > size) ys.push(-size);
  for (const ox of xs) for (const oy of ys) draw(x + ox, y + oy);
}

interface WearProfile {
  scratches: number;
  streaks: number;
  stains: number;
  smudges: number;
  dust: number;
  bright: boolean; // scratches expose bright metal
  streakColor: string;
}

const PROFILES: Record<WearKind, WearProfile> = {
  concrete: { scratches: 30, streaks: 22, stains: 14, smudges: 0, dust: 0.5, bright: false, streakColor: '30,26,22' },
  stone: { scratches: 40, streaks: 8, stains: 6, smudges: 0, dust: 0.3, bright: true, streakColor: '40,36,32' },
  asphalt: { scratches: 20, streaks: 6, stains: 16, smudges: 0, dust: 0.4, bright: false, streakColor: '12,12,14' },
  metal: { scratches: 120, streaks: 18, stains: 8, smudges: 22, dust: 0.35, bright: true, streakColor: '24,20,16' },
  rust: { scratches: 70, streaks: 24, stains: 12, smudges: 8, dust: 0.4, bright: true, streakColor: '30,18,10' },
  glass: { scratches: 40, streaks: 12, stains: 4, smudges: 40, dust: 0.3, bright: true, streakColor: '20,22,24' },
  wood: { scratches: 60, streaks: 10, stains: 10, smudges: 6, dust: 0.3, bright: true, streakColor: '30,20,12' },
  fabric: { scratches: 0, streaks: 0, stains: 14, smudges: 0, dust: 0.9, bright: false, streakColor: '20,16,12' },
  tile: { scratches: 50, streaks: 16, stains: 10, smudges: 8, dust: 0.3, bright: true, streakColor: '40,36,30' },
  paint: { scratches: 50, streaks: 24, stains: 10, smudges: 14, dust: 0.4, bright: true, streakColor: '28,24,20' },
  organic: { scratches: 0, streaks: 0, stains: 6, smudges: 0, dust: 0.4, bright: false, streakColor: '20,24,12' },
};

/**
 * Paints seamless wear (scratches, dirt streaks, stains, fingerprints/smudges, dust) onto a
 * colour canvas and (optionally) its roughness canvas. Mutates the canvases in place; call
 * texture.needsUpdate = true afterwards if it was already uploaded.
 */
export function paintSurfaceWear(
  albedo: HTMLCanvasElement | null,
  roughness: HTMLCanvasElement | null,
  kind: WearKind,
  seed: number,
  intensity = 1
): void {
  const p = PROFILES[kind];
  const rand = rng32(seed * 7919 + 13);
  const targets: Array<{ c: HTMLCanvasElement; isRough: boolean }> = [];
  if (albedo) targets.push({ c: albedo, isRough: false });
  if (roughness) targets.push({ c: roughness, isRough: true });

  for (const { c, isRough } of targets) {
    const ctx = c.getContext('2d');
    if (!ctx) continue;
    const size = c.width;
    const k = size / 1024;
    ctx.save();
    const r2 = rng32(seed * 7919 + 13); // identical marks for albedo and roughness
    void rand;

    // Dirt streaks: long soft vertical gradients (grime run-off)
    for (let i = 0; i < Math.round(p.streaks * intensity); i++) {
      const x = r2() * size;
      const y = r2() * size;
      const w = (3 + r2() * 12) * k;
      const h = (60 + r2() * 260) * k;
      const a = 0.04 + r2() * 0.09;
      wrapDraw(size, x, y, Math.max(w, h), (px, py) => {
        const g = ctx.createLinearGradient(0, py, 0, py + h);
        const col = isRough ? '255,255,255' : p.streakColor;
        g.addColorStop(0, `rgba(${col},0)`);
        g.addColorStop(0.15, `rgba(${col},${a})`);
        g.addColorStop(1, `rgba(${col},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(px - w / 2, py, w, h);
      });
    }

    // Stains: soft blotches
    for (let i = 0; i < Math.round(p.stains * intensity); i++) {
      const x = r2() * size;
      const y = r2() * size;
      const r = (20 + r2() * 80) * k;
      const a = 0.05 + r2() * 0.1;
      wrapDraw(size, x, y, r, (px, py) => {
        const g = ctx.createRadialGradient(px, py, 0, px, py, r);
        const col = isRough ? '255,255,255' : p.streakColor;
        g.addColorStop(0, `rgba(${col},${a})`);
        g.addColorStop(0.6, `rgba(${col},${a * 0.5})`);
        g.addColorStop(1, `rgba(${col},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(px - r, py - r, r * 2, r * 2);
      });
    }

    // Micro-scratches: thin short lines, bright where bare material shows through
    ctx.lineCap = 'round';
    for (let i = 0; i < Math.round(p.scratches * intensity); i++) {
      const x = r2() * size;
      const y = r2() * size;
      const ang = r2() * Math.PI;
      const len = (8 + r2() * 60) * k;
      const a = 0.08 + r2() * 0.22;
      ctx.lineWidth = Math.max(0.6, (0.5 + r2() * 0.9) * k);
      const dx = Math.cos(ang) * len;
      const dy = Math.sin(ang) * len;
      wrapDraw(size, x, y, len, (px, py) => {
        ctx.strokeStyle = isRough
          ? `rgba(255,255,255,${a})`
          : p.bright
            ? `rgba(215,215,210,${a * 0.7})`
            : `rgba(10,10,10,${a * 0.6})`;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + dx, py + dy);
        ctx.stroke();
      });
    }

    // Fingerprints / smudges: concentric oily ellipses (smoother = darker roughness)
    for (let i = 0; i < Math.round(p.smudges * intensity); i++) {
      const x = r2() * size;
      const y = r2() * size;
      const rx = (10 + r2() * 14) * k;
      const ry = rx * (1.2 + r2() * 0.4);
      const rot = r2() * Math.PI;
      const a = 0.05 + r2() * 0.1;
      wrapDraw(size, x, y, ry, (px, py) => {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(rot);
        ctx.lineWidth = Math.max(0.6, 0.8 * k);
        for (let ring = 1; ring < 7; ring++) {
          const f = ring / 7;
          ctx.strokeStyle = isRough ? `rgba(0,0,0,${a * 1.4})` : `rgba(235,235,235,${a * 0.6})`;
          ctx.beginPath();
          ctx.ellipse(0, 0, rx * f, ry * f, 0, 0.3 + f, Math.PI * 2 - 0.3 - f * 0.5);
          ctx.stroke();
        }
        ctx.restore();
      });
    }

    // Dust accumulation: fine light speckle
    const dustN = Math.round(size * size * 0.004 * p.dust * intensity);
    for (let i = 0; i < dustN; i++) {
      const x = r2() * size;
      const y = r2() * size;
      const a = 0.05 + r2() * 0.14;
      ctx.fillStyle = isRough ? `rgba(255,255,255,${a})` : `rgba(170,165,155,${a})`;
      const s = Math.max(1, (0.6 + r2() * 1.4) * k);
      ctx.fillRect(x, y, s, s);
    }
    ctx.restore();
  }
}

/** Small helper: a smudge/roughness map canvas for plain-colour glossy materials (glass, paint). */
export function createSmudgeRoughnessCanvas(size: number, seed: number, kind: WearKind): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgb(178,178,178)'; // 0.7 base; material roughness is divided by 0.7
  ctx.fillRect(0, 0, size, size);
  paintSurfaceWear(null, c, kind, seed, 1);
  return c;
}
