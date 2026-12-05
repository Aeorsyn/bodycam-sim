import * as THREE from 'three';

export interface TreeCanopyShaderOptions {
  /** Overall wind sway & flutter amplitude multiplier (default 1.0). */
  windStrength?: number;
  /** Subsurface backlit translucency intensity (default 0.72). */
  translucency?: number;
  /** Rain-wet sheen & roughness modulation intensity (default 0.78). */
  wetness?: number;
}

export interface TreeBarkShaderOptions {
  /** World-space height (meters) up which lower-trunk moss grows (default 3.2). */
  mossHeight?: number;
  /** Rain-wet rivulet gloss & sheen intensity (default 0.82). */
  wetness?: number;
}

/** Shared uniform updated once per frame from ForestLevel.update() */
const sharedFoliageTime = { value: 0 };

/**
 * Advances the shared foliage wind animation clock (seconds).
 * Drives all tree canopy shaders in a single uniform update with zero CPU vertex work.
 */
export function updateFoliageShaderTime(elapsed: number): void {
  sharedFoliageTime.value = Number.isFinite(elapsed) ? elapsed : 0;
}

/**
 * Resets shared foliage shader state (e.g., on level dispose/reload).
 */
export function resetFoliageShaders(): void {
  sharedFoliageTime.value = 0;
}

// ---------------------------------------------------------------------------
// Tree Canopy Shader (wind sway + needle flutter + backlit SSS + wet sheen)
// ---------------------------------------------------------------------------

const CANOPY_VERT_COMMON = /* glsl */ `
uniform float uFoliageTime;
uniform vec3 uCanopyParams; // x: windStrength, y: translucency, z: wetness
varying vec3 vCanopyWorldPos;
varying vec3 vCanopyWorldNormal;
varying vec3 vCanopyLocalPos;
varying vec2 vCanopyUv;
`;

const CANOPY_FRAG_COMMON = /* glsl */ `
uniform vec3 uCanopyParams; // x: windStrength, y: translucency, z: wetness
varying vec3 vCanopyWorldPos;
varying vec3 vCanopyWorldNormal;
varying vec3 vCanopyLocalPos;
varying vec2 vCanopyUv;

float fcHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float fcNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = fcHash12(i);
  float b = fcHash12(i + vec2(1.0, 0.0));
  float c = fcHash12(i + vec2(0.0, 1.0));
  float d = fcHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

/**
 * Injects GPU hierarchical wind motion, backlit subsurface translucency,
 * procedural needle-cluster micro-detail, crown interior AO, and rain-wet
 * Fresnel sheen into a conifer canopy MeshStandardMaterial.
 */
export function applyTreeCanopyShader(
  mat: THREE.MeshStandardMaterial,
  opts: TreeCanopyShaderOptions = {}
): void {
  const windStrength = opts.windStrength ?? 1.0;
  const translucency = opts.translucency ?? 0.72;
  const wetness = opts.wetness ?? 0.78;
  const params = new THREE.Vector3(windStrength, translucency, wetness);

  mat.customProgramCacheKey = () => 'treeCanopy-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uFoliageTime = sharedFoliageTime;
    shader.uniforms.uCanopyParams = { value: params };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CANOPY_VERT_COMMON}`)
      .replace(
        '#include <uv_vertex>',
        /* glsl */ `#include <uv_vertex>
        vCanopyUv = uv;
        vCanopyLocalPos = position;`
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          vec4 fcBaseWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            fcBaseWp = instanceMatrix * fcBaseWp;
          #endif
          fcBaseWp = modelMatrix * fcBaseWp;

          float fcWind = uCanopyParams.x;
          float fcLocalR = length(position.xz);
          float fcHeightMask = smoothstep(1.2, 10.5, fcBaseWp.y);
          float fcTipMask = smoothstep(0.25, 1.95, fcLocalR);

          // 1. Low-frequency travelling wind gust across tree crowns
          float fcGustPhase = uFoliageTime * 1.18 + fcBaseWp.x * 0.14 + fcBaseWp.z * 0.11;
          float fcGust = sin(fcGustPhase) + 0.42 * sin(fcGustPhase * 2.13 + 1.4);
          float fcCross = cos(uFoliageTime * 0.87 + fcBaseWp.z * 0.17 - fcBaseWp.x * 0.09);

          // 2. Mid-frequency bough bobbing (subtle vertical flex at outer tips)
          float fcBob = sin(uFoliageTime * 1.95 + fcBaseWp.x * 0.48 - fcBaseWp.z * 0.36) * fcTipMask;

          // 3. High-frequency needle-tip flutter
          float fcFlutX = sin(uFoliageTime * 5.4 + fcBaseWp.x * 2.2 + fcBaseWp.y * 1.8 + fcBaseWp.z * 2.1);
          float fcFlutZ = cos(uFoliageTime * 4.7 - fcBaseWp.z * 2.4 + fcBaseWp.x * 1.5 + fcBaseWp.y * 1.3);

          float fcSwayAmp = (0.045 + 0.095 * fcHeightMask) * (0.28 + 0.72 * fcTipMask) * fcWind;
          float fcFlutAmp = 0.022 * fcTipMask * (0.45 + 0.55 * fcHeightMask) * fcWind;

          transformed.x += fcGust * fcSwayAmp + fcFlutX * fcFlutAmp;
          transformed.z += fcCross * fcSwayAmp * 0.68 + fcFlutZ * fcFlutAmp;
          transformed.y += fcBob * 0.028 * fcWind + (fcFlutX * 0.35) * fcFlutAmp;
        }`
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `#include <worldpos_vertex>
        {
          vec4 fcWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            fcWp = instanceMatrix * fcWp;
          #endif
          fcWp = modelMatrix * fcWp;
          vCanopyWorldPos = fcWp.xyz;

          vec3 fcWn = objectNormal;
          #ifdef USE_INSTANCING
            fcWn = mat3(instanceMatrix) * fcWn;
          #endif
          vec3 fcWnRaw = mat3(modelMatrix) * fcWn;
          float fcWnLen = length(fcWnRaw);
          vCanopyWorldNormal = (fcWnLen > 1e-5) ? (fcWnRaw / fcWnLen) : vec3(0.0, 1.0, 0.0);
        }`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CANOPY_FRAG_COMMON}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        float fcRadial = clamp(length(vCanopyLocalPos.xz) * 0.48, 0.0, 1.0);
        float fcVert = clamp(vCanopyLocalPos.y * 0.5 + 0.5, 0.0, 1.0);
        float fcMacro = fcNoise2D(vCanopyWorldPos.xz * 0.16 + vec2(4.2, 9.7));
        float fcCluster = fcNoise2D(vCanopyUv * 18.0 + vCanopyWorldPos.xz * 0.65);
        float fcFine = fcNoise2D(vCanopyUv * 54.0 + vec2(11.3, 5.1));

        // Crown interior AO: deeper shadowed core vs brighter outer needle tips
        float fcCrownAO = mix(0.46, 1.14, smoothstep(0.04, 0.92, fcRadial * 0.74 + fcVert * 0.32));

        // Subtle per-tree & per-bough organic hue variation (spruce blue-green vs warm olive tips)
        vec3 fcTipTint = mix(vec3(0.86, 0.96, 0.92), vec3(1.12, 1.18, 0.84), fcMacro);
        vec3 fcNeedlesMod = mix(vec3(0.88, 0.92, 0.90), fcTipTint, smoothstep(0.32, 0.95, fcRadial));
        float fcMicroDetail = 0.86 + 0.28 * (fcCluster * 0.65 + fcFine * 0.35);

        diffuseColor.rgb *= fcCrownAO * fcMicroDetail * fcNeedlesMod;
        // Slight porous rain-wet darkening on soaked boughs
        diffuseColor.rgb *= (1.0 - uCanopyParams.z * 0.12);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        {
          float fcWnLenR = length(vCanopyWorldNormal);
          vec3 fcWorldNR = (fcWnLenR > 1e-5) ? (vCanopyWorldNormal / fcWnLenR) : vec3(0.0, 1.0, 0.0);
          float fcUpWet = smoothstep(-0.15, 0.78, fcWorldNR.y);
          float fcWetFilm = uCanopyParams.z * (0.35 + 0.65 * fcUpWet) * (0.45 + 0.55 * fcRadial);
          roughnessFactor += (fcFine - 0.5) * 0.14;
          roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.24 + fcCluster * 0.18), clamp(fcWetFilm * 0.62, 0.0, 0.75));
          roughnessFactor = clamp(roughnessFactor, 0.14, 0.96);
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          float fcVLen = length(vViewPosition);
          vec3 fcViewDir = (fcVLen > 1e-5) ? (vViewPosition / fcVLen) : vec3(0.0, 0.0, 1.0);
          float fcThinness = clamp(0.28 + fcRadial * 0.72, 0.0, 1.0);

          // 1. Subsurface backlit translucency (warm emerald-olive forward scattering)
          vec3 fcSssAccum = vec3(0.0);
          #if NUM_DIR_LIGHTS > 0
            for (int fcI = 0; fcI < NUM_DIR_LIGHTS; fcI++) {
              vec3 fcLightDir = directionalLights[fcI].direction;
              vec3 fcBackRaw = -fcLightDir + normal * 0.36;
              float fcBackLen = length(fcBackRaw);
              vec3 fcBackDir = (fcBackLen > 1e-5) ? (fcBackRaw / fcBackLen) : -fcLightDir;
              float fcFwdDot = clamp(dot(fcViewDir, fcBackDir), 0.0, 1.0);
              float fcFwd = pow(max(fcFwdDot, 1e-5), 2.8);
              float fcWrap = clamp((dot(normal, fcLightDir) + 0.48) / 1.48, 0.0, 1.0);
              fcSssAccum += directionalLights[fcI].color * (fcFwd * 0.92 + fcWrap * 0.20);
            }
          #endif
          vec3 fcSssTint = diffuseColor.rgb * vec3(1.22, 1.55, 0.58) + vec3(0.014, 0.032, 0.008);
          outgoingLight += fcSssAccum * fcSssTint * (fcThinness * uCanopyParams.y * 0.58);

          // 2. Rain-wet grazing Fresnel sheen driven by real scene lighting
          float fcNdotV = clamp(abs(dot(normal, fcViewDir)), 0.0, 1.0);
          float fcFresnel = pow(max(1.0 - fcNdotV, 1e-5), 3.8);
          vec3 fcLitSrc = (reflectedLight.directDiffuse + reflectedLight.directSpecular) * 0.52
                        + (reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular) * 0.30;
          float fcGlint = 0.72 + 0.56 * smoothstep(0.32, 0.86, fcFine);
          outgoingLight += fcLitSrc * (fcFresnel * uCanopyParams.z * (0.28 + 0.42 * (1.0 - roughnessFactor)) * fcGlint);
        }
        #include <opaque_fragment>`
      );
  };

  mat.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Tree Bark Shader (world-space lower moss + rain rivulets + deep crevices)
// ---------------------------------------------------------------------------

const BARK_VERT_COMMON = /* glsl */ `
varying vec3 vBarkWorldPos;
varying vec3 vBarkWorldNormal;
varying vec2 vBarkUv;
`;

const BARK_FRAG_COMMON = /* glsl */ `
uniform vec2 uBarkParams; // x: mossHeight, y: wetness
varying vec3 vBarkWorldPos;
varying vec3 vBarkWorldNormal;
varying vec2 vBarkUv;

float bkHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float bkNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = bkHash12(i);
  float b = bkHash12(i + vec2(1.0, 0.0));
  float c = bkHash12(i + vec2(0.0, 1.0));
  float d = bkHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

/**
 * Injects world-space vertical moss growth on lower/shaded trunks,
 * rain-wet vertical rivulet roughness streaks, and deep bark crevice darkening
 * into a tree bark MeshStandardMaterial.
 */
export function applyTreeBarkShader(
  mat: THREE.MeshStandardMaterial,
  opts: TreeBarkShaderOptions = {}
): void {
  const mossHeight = Math.max(0.5, opts.mossHeight ?? 3.2);
  const wetness = opts.wetness ?? 0.82;
  const params = new THREE.Vector2(mossHeight, wetness);

  mat.customProgramCacheKey = () => 'treeBark-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uBarkParams = { value: params };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${BARK_VERT_COMMON}`)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvBarkUv = uv;')
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `#include <worldpos_vertex>
        {
          vec4 bkWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            bkWp = instanceMatrix * bkWp;
          #endif
          bkWp = modelMatrix * bkWp;
          vBarkWorldPos = bkWp.xyz;

          vec3 bkWn = objectNormal;
          #ifdef USE_INSTANCING
            bkWn = mat3(instanceMatrix) * bkWn;
          #endif
          vec3 bkWnRaw = mat3(modelMatrix) * bkWn;
          float bkWnLen = length(bkWnRaw);
          vBarkWorldNormal = (bkWnLen > 1e-5) ? (bkWnRaw / bkWnLen) : vec3(0.0, 1.0, 0.0);
        }`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BARK_FRAG_COMMON}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        float bkWnLenF = length(vBarkWorldNormal);
        vec3 bkWorldN = (bkWnLenF > 1e-5) ? (vBarkWorldNormal / bkWnLenF) : vec3(0.0, 1.0, 0.0);

        float bkAo = 1.0;
        #ifdef USE_AOMAP
          bkAo = texture2D(aoMap, vAoMapUv).r;
        #endif
        float bkCrevice = 1.0 - bkAo;

        // Vertical bark furrow micro-breakup & deep crevice darkening
        float bkFurrow = bkNoise2D(vec2(vBarkUv.x * 28.0, vBarkUv.y * 4.5));
        float bkGrain = bkNoise2D(vBarkUv * 42.0 + vec2(3.1, 7.7));
        float bkCrevDark = clamp(bkCrevice * 0.58 + (1.0 - bkFurrow) * 0.18, 0.0, 0.68);
        diffuseColor.rgb *= (1.0 - bkCrevDark);
        diffuseColor.rgb *= (0.90 + 0.20 * bkGrain);

        // World-space vertical moss growth (lower trunk + shaded/north & upward buttress sides)
        float bkMossNoiseLo = bkNoise2D(vec2(vBarkWorldPos.x * 0.85 + vBarkWorldPos.z * 0.85, vBarkWorldPos.y * 0.55));
        float bkMossNoiseHi = bkNoise2D(vec2(vBarkWorldPos.x * 3.1 - vBarkWorldPos.z * 2.7, vBarkWorldPos.y * 2.1));
        float bkMossField = bkMossNoiseLo * 0.62 + bkMossNoiseHi * 0.38;

        float bkMaxMossH = max(uBarkParams.x, 0.5);
        float bkHeightMask = 1.0 - smoothstep(0.25, bkMaxMossH, vBarkWorldPos.y - (bkMossField - 0.5) * 1.45);
        float bkShadeSide = clamp(0.42 + 0.58 * (-bkWorldN.x * 0.52 - bkWorldN.z * 0.58) + smoothstep(0.18, 0.72, bkWorldN.y) * 0.65, 0.0, 1.0);
        float bkMossMask = smoothstep(0.34, 0.74, bkMossField + bkCrevice * 0.26) * bkHeightMask * bkShadeSide;
        bkMossMask = clamp(bkMossMask, 0.0, 0.88);

        vec3 bkMossCol = mix(vec3(0.055, 0.105, 0.036), vec3(0.115, 0.175, 0.062), bkMossNoiseHi);
        diffuseColor.rgb = mix(diffuseColor.rgb, bkMossCol, bkMossMask);

        // Vertical rain-wet rivulet streaks running down bark channels
        float bkRivCoord = vBarkWorldPos.x * 4.2 + vBarkWorldPos.z * 4.2 + vBarkUv.x * 16.0;
        float bkRivLo = bkNoise2D(vec2(bkRivCoord, vBarkWorldPos.y * 0.38));
        float bkRivHi = bkNoise2D(vec2(bkRivCoord * 2.3 + 5.7, vBarkWorldPos.y * 0.95));
        float bkRivulet = smoothstep(0.56, 0.86, bkRivLo * 0.65 + bkRivHi * 0.35 + bkCrevice * 0.22);
        float bkWetBark = clamp(bkRivulet * uBarkParams.y * (1.0 - bkMossMask * 0.65), 0.0, 1.0);
        diffuseColor.rgb *= (1.0 - bkWetBark * 0.28);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        // Velvety matte moss vs glossy rain-wet vertical rivulet streaks
        roughnessFactor += (bkGrain - 0.5) * 0.12;
        roughnessFactor = mix(roughnessFactor, 0.93, bkMossMask * 0.78);
        roughnessFactor = mix(roughnessFactor, 0.16 + bkGrain * 0.08, bkWetBark * 0.78);
        roughnessFactor = clamp(roughnessFactor, 0.14, 0.98);`
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          float bkVLen = length(vViewPosition);
          vec3 bkViewDir = (bkVLen > 1e-5) ? (vViewPosition / bkVLen) : vec3(0.0, 0.0, 1.0);
          float bkNdotV = clamp(dot(normal, bkViewDir), 0.0, 1.0);
          float bkFresnel = pow(max(1.0 - bkNdotV, 1e-5), 4.2);
          vec3 bkLitSrc = (reflectedLight.directDiffuse + reflectedLight.directSpecular) * 0.45
                        + (reflectedLight.indirectDiffuse + reflectedLight.indirectSpecular) * 0.22;
          outgoingLight += bkLitSrc * (bkFresnel * (0.14 + bkWetBark * 0.58) * uBarkParams.y);
        }
        #include <opaque_fragment>`
      );
  };

  mat.needsUpdate = true;
}
