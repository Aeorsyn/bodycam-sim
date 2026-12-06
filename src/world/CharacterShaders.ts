import * as THREE from 'three';

export interface SkinSubsurfaceShaderOptions {
  /** Pre-integrated warm crimson/peach subsurface scatter intensity across shadow terminators (default 0.72). */
  sssStrength?: number;
  /** High-frequency dermal micro-pore UV tiling scale (default 42.0). */
  poreScale?: number;
}

export interface ClothingFabricShaderOptions {
  /** High-frequency woven ripstop/twill micro-weave UV tiling scale (default 58.0). */
  weaveScale?: number;
  /** Fold-cavity ambient darkening strength around waist/knees/elbows (default 0.28). */
  creaseDarken?: number;
  /** Lower-leg mud/rain dampness & cuff wear strength near ankles/hems (default 0.35). */
  hemDamp?: number;
}

// ---------------------------------------------------------------------------
// 1. Pre-Integrated Warm Subsurface Scattering + Dermal Micro-Pore Skin Shader
// ---------------------------------------------------------------------------

const SKIN_VERT_COMMON = /* glsl */ `
varying vec2 vCharSkinUv;
varying vec3 vCharSkinLocalPos;
varying vec3 vCharSkinWorldPos;
`;

const SKIN_FRAG_COMMON = /* glsl */ `
uniform vec2 uCharSkinParams; // x: sssStrength, y: poreScale
varying vec2 vCharSkinUv;
varying vec3 vCharSkinLocalPos;
varying vec3 vCharSkinWorldPos;

float csHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float csNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = csHash12(i);
  float b = csHash12(i + vec2(1.0, 0.0));
  float c = csHash12(i + vec2(0.0, 1.0));
  float d = csHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

/**
 * Injects pre-integrated warm crimson/peach subsurface scattering (strictly light-driven,
 * zero self-glow in pitch darkness), dermal micro-pore normal/roughness breakup, and
 * soft T-zone lipid Fresnel specular sheen into a character skin material.
 */
export function applySkinSubsurfaceShader(
  mat: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial,
  opts: SkinSubsurfaceShaderOptions = {}
): void {
  const sssStrength = opts.sssStrength ?? 0.72;
  const poreScale = opts.poreScale ?? 42.0;
  const params = new THREE.Vector2(sssStrength, poreScale);

  mat.customProgramCacheKey = () => 'charSkin-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCharSkinParams = { value: params };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${SKIN_VERT_COMMON}`)
      .replace(
        '#include <uv_vertex>',
        /* glsl */ `#include <uv_vertex>
        vCharSkinUv = uv;
        vCharSkinLocalPos = position;`
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `#include <worldpos_vertex>
        {
          vec4 csWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            csWp = instanceMatrix * csWp;
          #endif
          csWp = modelMatrix * csWp;
          vCharSkinWorldPos = csWp.xyz;
        }`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${SKIN_FRAG_COMMON}`)
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        float csPoreA = csNoise2D(vCharSkinUv * uCharSkinParams.y);
        float csPoreB = csNoise2D(vCharSkinUv * (uCharSkinParams.y * 2.17) + vec2(7.3, 13.1));
        float csPoreHeight = csPoreA * 0.62 + csPoreB * 0.38;
        // Subtle dermal lipid T-zone sheen & micro-pore roughness breakup
        float csLipidPatch = csNoise2D(vCharSkinUv * 5.2 + vec2(2.4, 8.9));
        roughnessFactor += (csPoreHeight - 0.5) * 0.11 - (csLipidPatch - 0.5) * 0.08;
        roughnessFactor = clamp(roughnessFactor, 0.26, 0.92);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          // Guarded screen-space dermal micro-pore normal perturbation (zero seams, NaN-safe)
          vec3 csDpdx = dFdx(vViewPosition);
          vec3 csDpdy = dFdy(vViewPosition);
          float csDhdx = dFdx(csPoreHeight);
          float csDhdy = dFdy(csPoreHeight);
          vec3 csR1 = cross(csDpdy, normal);
          vec3 csR2 = cross(normal, csDpdx);
          float csDet = dot(csDpdx, csR1);
          float csAbsDet = abs(csDet);
          if (csAbsDet > 1e-6) {
            float csSign = (csDet >= 0.0) ? 1.0 : -1.0;
            vec3 csSurfGrad = csSign * (csDhdx * csR1 + csDhdy * csR2);
            float csGradLen = length(csSurfGrad);
            float csMaxGrad = 1.8;
            if (csGradLen > csMaxGrad) {
              csSurfGrad *= csMaxGrad / max(csGradLen, 1e-5);
            }
            vec3 csPerturbed = normal - csSurfGrad * 0.075;
            float csPLen = length(csPerturbed);
            if (csPLen > 1e-5) {
              normal = csPerturbed / csPLen;
            }
          }
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          float csVLen = length(vViewPosition);
          vec3 csViewDir = (csVLen > 1e-5) ? (vViewPosition / csVLen) : vec3(0.0, 0.0, 1.0);
          vec3 csGeomPos = -vViewPosition;
          vec3 csSssLight = vec3(0.0);
          vec3 csOilSpec = vec3(0.0);

          #if NUM_DIR_LIGHTS > 0
            for (int csI = 0; csI < NUM_DIR_LIGHTS; csI++) {
              vec3 csL = directionalLights[csI].direction;
              vec3 csLC = directionalLights[csI].color;
              float csNdl = dot(normal, csL);
              float csWrap = clamp((csNdl + 0.45) / 1.45, 0.0, 1.0);
              float csBand = max(csWrap - max(csNdl, 0.0), 0.0);
              vec3 csBackRaw = -csL + normal * 0.35;
              float csBackLen = length(csBackRaw);
              vec3 csBackDir = (csBackLen > 1e-5) ? (csBackRaw / csBackLen) : -csL;
              float csBack = pow(max(clamp(dot(csViewDir, csBackDir), 0.0, 1.0), 1e-5), 3.0) * 0.24;
              csSssLight += csLC * (csBand * 0.88 + csBack);

              vec3 csHRaw = csL + csViewDir;
              float csHLen = length(csHRaw);
              vec3 csH = (csHLen > 1e-5) ? (csHRaw / csHLen) : csViewDir;
              float csNdh = clamp(dot(normal, csH), 0.0, 1.0);
              csOilSpec += csLC * (pow(max(csNdh, 1e-5), 24.0) * max(csNdl, 0.0));
            }
          #endif

          #if NUM_POINT_LIGHTS > 0
            for (int csJ = 0; csJ < NUM_POINT_LIGHTS; csJ++) {
              IncidentLight csPt;
              getPointLightInfo(pointLights[csJ], csGeomPos, csPt);
              if (csPt.visible) {
                float csNdl = dot(normal, csPt.direction);
                float csWrap = clamp((csNdl + 0.45) / 1.45, 0.0, 1.0);
                float csBand = max(csWrap - max(csNdl, 0.0), 0.0);
                vec3 csBackRaw = -csPt.direction + normal * 0.35;
                float csBackLen = length(csBackRaw);
                vec3 csBackDir = (csBackLen > 1e-5) ? (csBackRaw / csBackLen) : -csPt.direction;
                float csBack = pow(max(clamp(dot(csViewDir, csBackDir), 0.0, 1.0), 1e-5), 3.0) * 0.22;
                csSssLight += csPt.color * (csBand * 0.85 + csBack);

                vec3 csHRaw = csPt.direction + csViewDir;
                float csHLen = length(csHRaw);
                vec3 csH = (csHLen > 1e-5) ? (csHRaw / csHLen) : csViewDir;
                float csNdh = clamp(dot(normal, csH), 0.0, 1.0);
                csOilSpec += csPt.color * (pow(max(csNdh, 1e-5), 24.0) * max(csNdl, 0.0));
              }
            }
          #endif

          #if NUM_SPOT_LIGHTS > 0
            for (int csK = 0; csK < NUM_SPOT_LIGHTS; csK++) {
              IncidentLight csSp;
              getSpotLightInfo(spotLights[csK], csGeomPos, csSp);
              if (csSp.visible) {
                float csNdl = dot(normal, csSp.direction);
                float csWrap = clamp((csNdl + 0.45) / 1.45, 0.0, 1.0);
                float csBand = max(csWrap - max(csNdl, 0.0), 0.0);
                vec3 csBackRaw = -csSp.direction + normal * 0.35;
                float csBackLen = length(csBackRaw);
                vec3 csBackDir = (csBackLen > 1e-5) ? (csBackRaw / csBackLen) : -csSp.direction;
                float csBack = pow(max(clamp(dot(csViewDir, csBackDir), 0.0, 1.0), 1e-5), 3.0) * 0.26;
                csSssLight += csSp.color * (csBand * 0.90 + csBack);

                vec3 csHRaw = csSp.direction + csViewDir;
                float csHLen = length(csHRaw);
                vec3 csH = (csHLen > 1e-5) ? (csHRaw / csHLen) : csViewDir;
                float csNdh = clamp(dot(normal, csH), 0.0, 1.0);
                csOilSpec += csSp.color * (pow(max(csNdh, 1e-5), 24.0) * max(csNdl, 0.0));
              }
            }
          #endif

          float csNdv = clamp(dot(normal, csViewDir), 0.0, 1.0);
          float csFresnel = pow(max(1.0 - csNdv, 1e-5), 3.2);

          // Warm crimson/peach dermal terminator scatter (zero in pitch darkness)
          vec3 csSssTint = diffuseColor.rgb * vec3(1.05, 0.38, 0.22);
          outgoingLight += csSssLight * csSssTint * (uCharSkinParams.x * 0.56);

          // Soft sweat/oil T-zone grazing Fresnel specular under flashlight & streetlamps
          float csOilSmooth = clamp(1.0 - roughnessFactor, 0.0, 1.0);
          outgoingLight += csOilSpec * (0.04 + 0.13 * csFresnel) * (0.65 + 0.35 * csOilSmooth);
        }
        #include <opaque_fragment>`
      );
  };

  mat.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// 2. Micro-Weave Cloth, Fold-Crease Occlusion & Hem Dampness Fabric Shader
// ---------------------------------------------------------------------------

const FABRIC_VERT_COMMON = /* glsl */ `
varying vec2 vCharFabUv;
varying vec3 vCharFabLocalPos;
varying vec3 vCharFabWorldPos;
varying vec3 vCharFabWorldNormal;
`;

const FABRIC_FRAG_COMMON = /* glsl */ `
uniform vec3 uCharFabricParams; // x: weaveScale, y: creaseDarken, z: hemDamp
varying vec2 vCharFabUv;
varying vec3 vCharFabLocalPos;
varying vec3 vCharFabWorldPos;
varying vec3 vCharFabWorldNormal;

float cfHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float cfNoise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = cfHash12(i);
  float b = cfHash12(i + vec2(1.0, 0.0));
  float c = cfHash12(i + vec2(0.0, 1.0));
  float d = cfHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float cfWeaveHeight(vec2 uv, float sc) {
  vec2 p = uv * sc;
  float warp = sin(p.x * 6.2831853);
  float weft = sin(p.y * 6.2831853);
  float twill = sin((p.x + p.y) * 3.14159265) * 0.42;
  vec2 ripCell = fract(p * 0.16);
  float ripLine = smoothstep(0.085, 0.0, ripCell.x) + smoothstep(0.085, 0.0, ripCell.y);
  return clamp(0.5 + 0.15 * (warp * weft) + 0.13 * twill + clamp(ripLine, 0.0, 1.0) * 0.22, 0.0, 1.0);
}
`;

/**
 * Injects high-frequency ripstop/twill/denim micro-weave normal & roughness breakup,
 * fold-cavity ambient darkening around waist/knees/elbows, subtle lower-leg mud/rain
 * dampness near ankles/hems, and light-driven directional microfiber rim-sheen.
 */
export function applyClothingFabricShader(
  mat: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial,
  opts: ClothingFabricShaderOptions = {}
): void {
  const weaveScale = opts.weaveScale ?? 58.0;
  const creaseDarken = opts.creaseDarken ?? 0.28;
  const hemDamp = opts.hemDamp ?? 0.35;
  const params = new THREE.Vector3(weaveScale, creaseDarken, hemDamp);

  mat.customProgramCacheKey = () => 'charFabric-v1';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCharFabricParams = { value: params };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${FABRIC_VERT_COMMON}`)
      .replace(
        '#include <uv_vertex>',
        /* glsl */ `#include <uv_vertex>
        vCharFabUv = uv;
        vCharFabLocalPos = position;`
      )
      .replace(
        '#include <worldpos_vertex>',
        /* glsl */ `#include <worldpos_vertex>
        {
          vec4 cfWp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            cfWp = instanceMatrix * cfWp;
          #endif
          cfWp = modelMatrix * cfWp;
          vCharFabWorldPos = cfWp.xyz;

          vec3 cfWn = objectNormal;
          #ifdef USE_INSTANCING
            cfWn = mat3(instanceMatrix) * cfWn;
          #endif
          vec3 cfWnRaw = mat3(modelMatrix) * cfWn;
          float cfWnLen = length(cfWnRaw);
          vCharFabWorldNormal = (cfWnLen > 1e-5) ? (cfWnRaw / cfWnLen) : vec3(0.0, 1.0, 0.0);
        }`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FABRIC_FRAG_COMMON}`)
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        float cfWeave = cfWeaveHeight(vCharFabUv, uCharFabricParams.x);
        float cfFoldN = cfNoise2D(vCharFabUv * 7.2 + vCharFabLocalPos.xy * 5.5);
        float cfCreaseWave = abs(sin(vCharFabUv.y * 12.56637 + cfFoldN * 2.1));
        float cfJointCavity = smoothstep(0.42, 0.0, abs(vCharFabUv.y - 0.5)) * 0.35
                            + (1.0 - smoothstep(0.28, 0.78, cfCreaseWave)) * 0.65;
        float cfAoMul = 1.0 - clamp(uCharFabricParams.y * (0.24 + 0.76 * cfJointCavity), 0.0, 0.46);

        // Lower-leg mud/rain dampness near ground ankles + subtle cuff/hem wear
        float cfAnkleBand = smoothstep(0.42, 0.04, vCharFabWorldPos.y);
        float cfCuffBand = smoothstep(0.18, 0.0, vCharFabUv.y) * 0.42;
        float cfDampNoise = 0.55 + 0.45 * cfNoise2D(vCharFabUv * 9.4 + vec2(3.1, 5.7));
        float cfDampMask = clamp(max(cfAnkleBand, cfCuffBand) * cfDampNoise * uCharFabricParams.z, 0.0, 0.65);

        diffuseColor.rgb *= cfAoMul * (0.93 + 0.14 * cfWeave);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.58, 0.55, 0.50), cfDampMask);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        roughnessFactor += (cfWeave - 0.5) * 0.14 + (cfFoldN - 0.5) * 0.07;
        roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.48), cfDampMask * 0.62);
        roughnessFactor = clamp(roughnessFactor, 0.25, 0.98);`
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        {
          // Guarded screen-space woven micro-normal perturbation (zero seams, NaN-safe)
          vec3 cfDpdx = dFdx(vViewPosition);
          vec3 cfDpdy = dFdy(vViewPosition);
          float cfDhdx = dFdx(cfWeave);
          float cfDhdy = dFdy(cfWeave);
          vec3 cfR1 = cross(cfDpdy, normal);
          vec3 cfR2 = cross(normal, cfDpdx);
          float cfDet = dot(cfDpdx, cfR1);
          float cfAbsDet = abs(cfDet);
          if (cfAbsDet > 1e-6) {
            float cfSign = (cfDet >= 0.0) ? 1.0 : -1.0;
            vec3 cfSurfGrad = cfSign * (cfDhdx * cfR1 + cfDhdy * cfR2);
            float cfGradLen = length(cfSurfGrad);
            float cfMaxGrad = 2.0;
            if (cfGradLen > cfMaxGrad) {
              cfSurfGrad *= cfMaxGrad / max(cfGradLen, 1e-5);
            }
            vec3 cfPerturbed = normal - cfSurfGrad * 0.105;
            float cfPLen = length(cfPerturbed);
            if (cfPLen > 1e-5) {
              normal = cfPerturbed / cfPLen;
            }
          }
        }`
      )
      .replace(
        '#include <opaque_fragment>',
        /* glsl */ `{
          float cfVLen = length(vViewPosition);
          vec3 cfViewDir = (cfVLen > 1e-5) ? (vViewPosition / cfVLen) : vec3(0.0, 0.0, 1.0);
          vec3 cfGeomPos = -vViewPosition;
          vec3 cfRimLight = vec3(0.0);

          #if NUM_DIR_LIGHTS > 0
            for (int cfI = 0; cfI < NUM_DIR_LIGHTS; cfI++) {
              float cfWrap = clamp((dot(normal, directionalLights[cfI].direction) + 0.35) / 1.35, 0.0, 1.0);
              cfRimLight += directionalLights[cfI].color * cfWrap;
            }
          #endif

          #if NUM_POINT_LIGHTS > 0
            for (int cfJ = 0; cfJ < NUM_POINT_LIGHTS; cfJ++) {
              IncidentLight cfPt;
              getPointLightInfo(pointLights[cfJ], cfGeomPos, cfPt);
              if (cfPt.visible) {
                float cfWrap = clamp((dot(normal, cfPt.direction) + 0.35) / 1.35, 0.0, 1.0);
                cfRimLight += cfPt.color * cfWrap;
              }
            }
          #endif

          #if NUM_SPOT_LIGHTS > 0
            for (int cfK = 0; cfK < NUM_SPOT_LIGHTS; cfK++) {
              IncidentLight cfSp;
              getSpotLightInfo(spotLights[cfK], cfGeomPos, cfSp);
              if (cfSp.visible) {
                float cfWrap = clamp((dot(normal, cfSp.direction) + 0.35) / 1.35, 0.0, 1.0);
                cfRimLight += cfSp.color * cfWrap;
              }
            }
          #endif

          float cfNdv = clamp(dot(normal, cfViewDir), 0.0, 1.0);
          // Dry microfiber grazing rim-sheen (attenuated where fabric is rain/mud damp)
          float cfRim = pow(max(1.0 - cfNdv, 1e-5), 2.8) * (1.0 - cfDampMask * 0.6);
          vec3 cfSheenTint = mix(diffuseColor.rgb, vec3(0.86, 0.86, 0.82), 0.42);
          outgoingLight += cfRimLight * cfSheenTint * (cfRim * 0.22);
        }
        #include <opaque_fragment>`
      );
  };

  mat.needsUpdate = true;
}
