import * as THREE from 'three';
import type { AdsRenderState, BodycamSettings } from '../types/bodycam';

export interface TraumaRenderState {
  flashWhiteout: number;
  concussAmount: number;
  lowHpAmount: number;
  sirenPulse?: number;
}

const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BLOOM_EXTRACT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform float uThreshold;
uniform vec2 uTexelSize;
varying vec2 vUv;

void main() {
  // 5-tap Karis-weighted firefly suppression so ultra-glossy wet micro-glints never pulse in bloom
  vec2 d = uTexelSize * 1.25;
  vec3 c0 = clamp(texture2D(tScene, vUv).rgb, vec3(0.0), vec3(16.0));
  vec3 c1 = clamp(texture2D(tScene, clamp(vUv + vec2( d.x,  d.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 c2 = clamp(texture2D(tScene, clamp(vUv + vec2(-d.x,  d.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 c3 = clamp(texture2D(tScene, clamp(vUv + vec2( d.x, -d.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 c4 = clamp(texture2D(tScene, clamp(vUv + vec2(-d.x, -d.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));

  float w0 = 1.0 / (1.0 + max(dot(c0, vec3(0.2126, 0.7152, 0.0722)), 0.0));
  float w1 = 1.0 / (1.0 + max(dot(c1, vec3(0.2126, 0.7152, 0.0722)), 0.0));
  float w2 = 1.0 / (1.0 + max(dot(c2, vec3(0.2126, 0.7152, 0.0722)), 0.0));
  float w3 = 1.0 / (1.0 + max(dot(c3, vec3(0.2126, 0.7152, 0.0722)), 0.0));
  float w4 = 1.0 / (1.0 + max(dot(c4, vec3(0.2126, 0.7152, 0.0722)), 0.0));

  vec3 col = (c0 * w0 * 1.5 + (c1 * w1 + c2 * w2 + c3 * w3 + c4 * w4) * 0.625)
           / max(w0 * 1.5 + (w1 + w2 + w3 + w4) * 0.625, 1e-4);
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // Soft knee around threshold (~0.95)
  float knee = 0.25;
  float soft = luma - uThreshold + knee;
  soft = clamp(soft, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-5);
  float contrib = max(soft, luma - uThreshold) / max(luma, 1e-4);
  vec3 bright = col * clamp(contrib, 0.0, 1.0);
  // Subtle warm CMOS optical halation tint on extreme clipped highlights
  float extreme = smoothstep(1.8, 5.0, luma);
  bright *= mix(vec3(1.0), vec3(1.08, 0.98, 0.92), extreme * 0.45);
  gl_FragColor = vec4(bright, 1.0);
}
`;

const GAUSSIAN_BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tInput;
uniform vec2 uDirection;
uniform vec2 uTexelSize;
varying vec2 vUv;

void main() {
  vec2 stepUv = uDirection * uTexelSize * 1.35;
  vec3 sum = texture2D(tInput, vUv).rgb * 0.227027;
  sum += texture2D(tInput, vUv + stepUv * 1.0).rgb * 0.1945946;
  sum += texture2D(tInput, vUv - stepUv * 1.0).rgb * 0.1945946;
  sum += texture2D(tInput, vUv + stepUv * 2.0).rgb * 0.1216216;
  sum += texture2D(tInput, vUv - stepUv * 2.0).rgb * 0.1216216;
  sum += texture2D(tInput, vUv + stepUv * 3.0).rgb * 0.054054;
  sum += texture2D(tInput, vUv - stepUv * 3.0).rgb * 0.054054;
  sum += texture2D(tInput, vUv + stepUv * 4.0).rgb * 0.016216;
  sum += texture2D(tInput, vUv - stepUv * 4.0).rgb * 0.016216;
  gl_FragColor = vec4(sum, 1.0);
}
`;

const LUMA_DOWNSAMPLE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
varying vec2 vUv;

void main() {
  // Each texel in the 4x4 target averages a 3x3 patch in its quadrant
  vec2 cell = vec2(0.25);
  vec2 offset = cell * 0.28;
  float logSum = 0.0;
  float peakSum = 0.0;

  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 sampleUv = clamp(vUv + vec2(float(x), float(y)) * offset, vec2(0.01), vec2(0.99));
      vec3 c = clamp(texture2D(tScene, sampleUv).rgb, vec3(0.0), vec3(16.0));
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      logSum += log2(max(luma, 0.004));
      peakSum += step(1.2, luma);
    }
  }

  float avgLog = logSum / 9.0;
  // Map log2 range [-8.0, +4.0] -> [0.0, 1.0] for 8-bit safe readback
  float encodedLog = clamp((avgLog + 8.0) / 12.0, 0.0, 1.0);
  float peakFrac = peakSum / 9.0;
  gl_FragColor = vec4(encodedLog, peakFrac, 0.0, 1.0);
}
`;

const BODYCAM_COMPOSITE_FRAG = /* glsl */ `
precision highp float;

uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform vec2 uResolution;
uniform float uTime;
uniform float uExposure;
uniform float uFisheyeStrength;
uniform float uChromaticAberration;
uniform float uIsoNoise;
uniform float uVignetteStrength;
uniform float uSharpenStrength;
uniform float uRollingShutter;
uniform float uTurnVelX;
uniform float uMuzzleFlash;
uniform float uAdsBlend;
uniform float uScopeBlend;
uniform float uFocusVignetteBlend;
uniform sampler2D tDepth;
uniform float uCamNear;
uniform float uCamFar;
uniform float uCamOrtho;
uniform float uQuality;     // 0 = cheap path (low DPR / mobile), 1 = full detail
uniform vec2 uMotion;       // camera-induced screen-space motion (uv per frame)
uniform float uFlashWhiteout;
uniform float uConcuss;
uniform float uLowHp;
uniform float uSirenPulse;
uniform float uPhotorealMix;  // 0 = classic Axon bodycam optics, 1 = crisp lifelike photorealistic optics

varying vec2 vUv;

// Linearized view-space distance from a [0,1] depth buffer sample
float linearizeDepth(float d) {
  float dc = clamp(d, 0.0, 1.0);
  float n = max(uCamNear, 1e-4);
  float f = max(uCamFar, n + 1e-3);
  if (uCamOrtho > 0.5) return n + dc * (f - n);
  float denom = f + n - (2.0 * dc - 1.0) * (f - n);
  return (2.0 * n * f) / max(denom, 1e-5);
}

float sampleLinDepth(vec2 uv) {
  return linearizeDepth(texture2D(tDepth, clamp(uv, vec2(0.001), vec2(0.999))).r);
}

// 5-tap center-weighted optical autofocus distance
float sampleFocusDepth(float adsBlend) {
  float r = mix(0.032, 0.014, adsBlend);
  vec2 c = vec2(0.5, 0.5);
  float d0 = sampleLinDepth(c);
  float d1 = sampleLinDepth(c + vec2( r, 0.0));
  float d2 = sampleLinDepth(c + vec2(-r, 0.0));
  float d3 = sampleLinDepth(c + vec2(0.0,  r));
  float d4 = sampleLinDepth(c + vec2(0.0, -r));

  // Suppress very close foreground weapon/sight geometry (<0.85m) from hijacking focus
  // when target geometry is visible behind it, while falling back cleanly near walls
  float w0 = 2.4 * mix(0.22, 1.0, smoothstep(0.55, 0.95, d0));
  float w1 = 1.0 * mix(0.22, 1.0, smoothstep(0.55, 0.95, d1));
  float w2 = 1.0 * mix(0.22, 1.0, smoothstep(0.55, 0.95, d2));
  float w3 = 1.0 * mix(0.22, 1.0, smoothstep(0.55, 0.95, d3));
  float w4 = 1.0 * mix(0.22, 1.0, smoothstep(0.55, 0.95, d4));

  float cap = mix(38.0, 65.0, adsBlend);
  float sum = min(d0, cap) * w0
            + min(d1, cap) * w1
            + min(d2, cap) * w2
            + min(d3, cap) * w3
            + min(d4, cap) * w4;
  float wSum = max(w0 + w1 + w2 + w3 + w4, 1e-4);
  return clamp(sum / wSum, mix(1.35, 1.15, adsBlend), cap);
}

// Physically-motivated signed Circle of Confusion in [-1, 1] (negative = near-field, positive = far-field)
float computeSignedCoC(float z, float focusDist, float adsBlend, float scopeBlend, float radialR) {
  float safeZ = max(z, 0.05);
  float safeF = max(focusDist, 0.5);

  // Near-field: subtle f/2.0 wide-angle bodycam softness in hipfire; tighter eye-focus
  // near blur on foreground sight/weapon housing during Focus ADS (iron / red_dot / holo)
  float nearNorm = clamp((safeF - safeZ) / max(safeZ * 1.35 + 0.35, 0.1), 0.0, 2.5);
  float nearHip = smoothstep(0.18, 1.35, nearNorm) * (1.0 - smoothstep(0.85, 1.45, safeZ)) * 0.44;
  float nearAds = smoothstep(0.10, 0.95, nearNorm) * (1.0 - smoothstep(1.15, 2.40, safeZ)) * 0.92;
  float adsCenterGuard = mix(0.28, 1.0, smoothstep(0.06, 0.32, radialR));
  float nearCoc = mix(nearHip, nearAds * adsCenterGuard, adsBlend * (1.0 - scopeBlend));

  // Far-field: gentle photographic depth separation in hipfire; stronger background falloff in ADS
  float farRel = max(0.0, (safeZ - safeF) / max(safeZ, 0.25));
  float farDeadzone = mix(0.26, 0.11, adsBlend);
  float farRaw = smoothstep(farDeadzone, 0.85, farRel);
  float farHip = farRaw * 0.38 * smoothstep(6.0, 28.0, safeZ);
  float farAds = farRaw * (0.68 + 0.28 * smoothstep(0.12, 0.55, radialR));
  float farCoc = mix(farHip, farAds, adsBlend) * mix(1.0, 0.45, scopeBlend);

  return (safeZ < safeF) ? -clamp(nearCoc, 0.0, 1.0) : clamp(farCoc, 0.0, 1.0);
}

// Interleaved gradient noise (static per pixel, used to rotate AO & DoF kernels)
float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// Fast deterministic hash for high-ISO CMOS grain
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 hash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}

// Smooth value noise for subtle lens smudge / micro-dust
float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// Single O(1) cellular micro-droplet layer (bead centers & radii stay strictly inside cell bounds)
void wetLensBeadLayer(
  vec2 uv,
  float scale,
  float densityGate,
  float timeShift,
  float seedOffset,
  out vec2 refractOut,
  out float maskOut,
  out float rimOut,
  out vec2 normalOut
) {
  vec2 p = uv * scale + vec2(seedOffset, timeShift);
  vec2 cell = floor(p);
  vec2 local = fract(p);
  vec3 h = hash32(cell + seedOffset * 13.7);
  float activeBead = step(densityGate, h.z);
  vec2 center = vec2(0.30, 0.30) + h.xy * 0.40;
  // Slightly gravity-elongated organic bead shape
  vec2 dv = (local - center) * vec2(1.0, 0.86);
  float r = mix(0.085, 0.185, fract(h.x * 7.31 + h.y * 3.17));
  float dist = length(dv);
  float mask = (1.0 - smoothstep(r * 0.68, r, dist)) * activeBead;
  float rim = smoothstep(r * 0.56, r * 0.88, dist) * (1.0 - smoothstep(r * 0.88, r * 1.04, dist)) * activeBead;
  vec2 nrm = dv / max(r, 1e-4);
  float hDome = sqrt(max(1.0 - clamp(dot(nrm, nrm), 0.0, 1.0), 0.0));
  refractOut = nrm * (mask * hDome);
  maskOut = mask;
  rimOut = rim;
  normalOut = nrm * mask;
}

// Procedural outer-periphery wet-lens micro-droplet & condensation bead refraction
void evaluateWetLensDroplets(
  vec2 uv,
  float aspect,
  float time,
  float periphR,
  out vec2 dropOffset,
  out float dropMask,
  out float dropRim,
  out vec2 dropNormal
) {
  vec2 lensUv = (uv - 0.5) * vec2(aspect, 1.0);
  // Subtle organic micro-droplet beads near outer rim + finer condensation mist near corners
  vec2 r1, n1, r2, n2;
  float m1, rim1, m2, rim2;
  wetLensBeadLayer(lensUv, 10.5, 0.74, time * 0.0045, 1.7, r1, m1, rim1, n1);
  wetLensBeadLayer(lensUv, 22.0, 0.78, time * 0.0018, 9.3, r2, m2, rim2, n2);

  float fineGate = smoothstep(0.70, 1.06, periphR);
  dropOffset = (r1 * 0.0095 + r2 * 0.0045 * fineGate) / vec2(max(aspect, 1e-3), 1.0);
  dropMask = clamp(m1 + m2 * 0.75 * fineGate, 0.0, 1.0);
  dropRim = clamp(rim1 + rim2 * 0.70 * fineGate, 0.0, 1.0);
  dropNormal = n1 + n2 * 0.65 * fineGate;
}

// Perceptual compressed luminance [0, 1) for HDR-safe FXAA edge detection
float hdrPerceptualLuma(vec3 c) {
  float l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  return l / (1.0 + l);
}

// Reinhard-compressed HDR -> [0, 1) for halo-free Contrast-Adaptive Sharpening
vec3 hdrCompress(vec3 c) {
  vec3 pos = max(c, vec3(0.0));
  return pos / (vec3(1.0) + pos);
}

// Brown-Conrady barrel fisheye warp
vec2 distortUv(vec2 uv, float strength, float aspect, out float r2Out) {
  vec2 centered = (uv - 0.5) * vec2(aspect, 1.0);
  float r2 = dot(centered, centered);
  r2Out = r2;
  float r4 = r2 * r2;

  float k1 = strength * 0.34;
  float k2 = strength * 0.14;
  // Slight zoom-in compensation so barrel distortion fills frame naturally
  float zoom = 1.0 - strength * 0.14;
  vec2 warped = centered * (1.0 + k1 * r2 + k2 * r4) * zoom;
  return warped / vec2(max(aspect, 1e-3), 1.0) + 0.5;
}

// Small-sensor CMOS ACES-like tone curve with refined dark-scene toe & crisp highlight shoulder
vec3 bodycamToneMap(vec3 x) {
  vec3 v = max(x, vec3(0.0));
  // Clean deep-shadow rolloff + punchy highlight shoulder for authentic wet-night bodycam optics
  const float a = 2.66;
  const float b = 0.022;
  const float c = 2.38;
  const float d = 0.58;
  const float e = 0.145;
  return clamp((v * (a * v + b)) / max(v * (c * v + d) + e, vec3(1e-5)), 0.0, 1.0);
}

// Calibrated ACES Filmic tone mapping (Narkowicz) — neutral blacks, smooth highlight rolloff, true PBR color
vec3 acesFilmicToneMap(vec3 x) {
  vec3 v = max(x, vec3(0.0));
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((v * (a * v + b)) / max(v * (c * v + d) + e, vec3(1e-5)), 0.0, 1.0);
}

// Etched tactical BDC / mil-dot reticle with illuminated red center dot
void applyScopeReticle(inout vec3 col, vec2 p, float aa, float lensMask, float scopeBlend) {
  float thinW = max(0.0022, aa * 0.85);
  float thickW = max(0.0085, aa * 2.5);
  float r = length(p);
  float ax = abs(p.x);

  // Fine center crosshairs (leaving a tiny gap around the illuminated center dot)
  float hFine = (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, abs(p.y)))
              * smoothstep(0.024, 0.030, ax)
              * (1.0 - smoothstep(0.92, 0.95, ax));
  float vFineDown = (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, ax))
                  * smoothstep(0.024, 0.030, -p.y)
                  * (1.0 - smoothstep(0.92, 0.95, -p.y));
  float vFineUp = (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, ax))
                * smoothstep(0.024, 0.030, p.y)
                * (1.0 - smoothstep(0.46, 0.49, p.y));

  // Outer thick duplex stadia posts
  float hPost = (1.0 - smoothstep(thickW * 0.5, thickW * 1.25, abs(p.y)))
              * smoothstep(0.55, 0.565, ax)
              * (1.0 - smoothstep(0.97, 0.995, ax));
  float vPostDown = (1.0 - smoothstep(thickW * 0.5, thickW * 1.25, ax))
                  * smoothstep(0.55, 0.565, -p.y)
                  * (1.0 - smoothstep(0.97, 0.995, -p.y));
  float vPostUp = (1.0 - smoothstep(thickW * 0.45, thickW * 1.1, ax))
                * smoothstep(0.70, 0.715, p.y)
                * (1.0 - smoothstep(0.97, 0.995, p.y));

  // Horizontal windage mil ticks at +-0.14, +-0.28, +-0.42
  float windTick = 0.0;
  windTick = max(windTick, (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, abs(ax - 0.14))) * (1.0 - smoothstep(0.014, 0.018, abs(p.y))));
  windTick = max(windTick, (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, abs(ax - 0.28))) * (1.0 - smoothstep(0.022, 0.026, abs(p.y))));
  windTick = max(windTick, (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, abs(ax - 0.42))) * (1.0 - smoothstep(0.014, 0.018, abs(p.y))));

  // Vertical BDC holdover stadia bars below center (narrowing with target distance)
  float bdcTick = 0.0;
  bdcTick = max(bdcTick, (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, abs(p.y + 0.11))) * (1.0 - smoothstep(0.056, 0.060, ax)));
  bdcTick = max(bdcTick, (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, abs(p.y + 0.22))) * (1.0 - smoothstep(0.044, 0.048, ax)));
  bdcTick = max(bdcTick, (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, abs(p.y + 0.34))) * (1.0 - smoothstep(0.034, 0.038, ax)));
  bdcTick = max(bdcTick, (1.0 - smoothstep(thinW * 0.5, thinW * 1.4, abs(p.y + 0.46))) * (1.0 - smoothstep(0.025, 0.029, ax)));

  float etchedMask = clamp(
    max(max(hFine, max(vFineDown, vFineUp)), max(max(hPost, max(vPostDown, vPostUp)), max(windTick, bdcTick))),
    0.0,
    1.0
  );
  col = mix(col, vec3(0.015, 0.018, 0.020), etchedMask * 0.92 * lensMask * scopeBlend);

  // Crisp glowing red center dot + subtle illuminated inner holdover ticks
  float dotR = max(0.0072, aa * 2.1);
  float centerDot = 1.0 - smoothstep(dotR * 0.45, dotR * 1.25, r);
  float centerGlow = exp(-(r * r) / max(dotR * dotR * 6.5, 1e-6)) * 0.42;
  float innerTickGlow = max(
    (1.0 - smoothstep(thinW * 0.6, thinW * 1.8, abs(p.y + 0.11))) * (1.0 - smoothstep(0.052, 0.058, ax)),
    (1.0 - smoothstep(thinW * 0.6, thinW * 1.8, abs(ax - 0.14))) * (1.0 - smoothstep(0.012, 0.017, abs(p.y)))
  ) * 0.42;

  vec3 redCore = vec3(1.0, 0.15, 0.09);
  vec3 redHalo = vec3(0.95, 0.08, 0.05);
  col = mix(col, redCore, centerDot * 0.96 * lensMask * scopeBlend);
  col += redHalo * (centerGlow + innerTickGlow) * lensMask * scopeBlend;
}

void main() {
  float aspect = max(uResolution.x / max(uResolution.y, 1.0), 1e-3);
  vec2 texel = 1.0 / max(uResolution, vec2(1.0));

  // Scope ocular geometry (active when uScopeBlend > 0)
  vec2 scopeCoord = (vUv - 0.5) * vec2(aspect, 1.0);
  float scopeRadius = mix(0.68, 0.425, uScopeBlend);
  float scopeR = length(scopeCoord) / max(scopeRadius, 0.001);

  // 1. Rolling shutter horizontal skew proportional to scanline Y & horizontal turn velocity
  vec2 scanUv = vUv;
  float clampedTurn = clamp(uTurnVelX, -8.0, 8.0);
  float effectiveRolling = uRollingShutter * mix(1.0, 0.35, uAdsBlend);
  float skew = (vUv.y - 0.5) * clampedTurn * effectiveRolling * 0.009;
  scanUv.x += skew;
  // CMOS jello: slight vertical-wobble wave on fast turns (handheld/chest-mount vibration)
  if (uQuality > 0.25) {
    float jello = sin(vUv.y * 11.0 + uTime * 41.0) * clampedTurn * effectiveRolling * 0.00045;
    scanUv.x += jello * (1.0 - uAdsBlend * 0.6);
  }

  // 2. Axon wide-angle fisheye / barrel distortion (dampened during focused ADS)
  float effectiveFisheye = uFisheyeStrength * mix(1.0, 0.22, uAdsBlend) * mix(1.0, 0.15, uScopeBlend);
  float r2 = 0.0;
  vec2 baseUv = distortUv(scanUv, effectiveFisheye, aspect, r2);

  // 2b. Outer-periphery wet-lens micro-droplet / condensation refraction
  // Strictly zero obstruction in center 55%+ sight picture, damped in Focus ADS & disabled in crisp photoreal mode
  float wetPeriphR = length((vUv - 0.5) * vec2(1.84, 2.0));
  float wetLensWeight = smoothstep(0.58, 0.96, wetPeriphR)
                      * (1.0 - smoothstep(0.0, 0.85, uAdsBlend))
                      * (1.0 - uScopeBlend)
                      * (1.0 - uPhotorealMix);
  float wetDropMask = 0.0;
  float wetDropRim = 0.0;
  vec2 wetDropNormal = vec2(0.0);
  if (uQuality > 0.45 && wetLensWeight > 0.001) {
    vec2 wetDropOffset = vec2(0.0);
    evaluateWetLensDroplets(vUv, aspect, uTime, wetPeriphR, wetDropOffset, wetDropMask, wetDropRim, wetDropNormal);
    baseUv += wetDropOffset * wetLensWeight;
  }

  // Subtle spherical glass edge refraction near outer rim of magnified scope lens
  if (uScopeBlend > 0.001) {
    float lensEdge = smoothstep(0.64, 1.02, scopeR);
    vec2 scopeRefract = scopeCoord * (lensEdge * lensEdge * 0.052 * uScopeBlend);
    baseUv -= scopeRefract / vec2(aspect, 1.0);
  }

  // Explosive concussion radial shockwave warp
  if (uConcuss > 0.001) {
    float cAmt = clamp(uConcuss, 0.0, 1.0);
    vec2 cCentered = (baseUv - 0.5) * vec2(aspect, 1.0);
    float cDist = length(cCentered);
    vec2 cRadDir = cCentered / max(cDist, 1e-4);
    float shockRing = sin(cDist * 14.0 - uTime * 18.0) * exp(-cDist * 1.35);
    float warpAmt = cAmt * (0.011 * shockRing + 0.0045 * sin(uTime * 27.0) * cDist);
    baseUv += (cRadDir * warpAmt) / vec2(aspect, 1.0);
  }

  // Rounded housing corner mask for wide-angle lens look (only engages in photoreal mode if fisheye is explicitly cranked up)
  vec2 edgeDist = abs(baseUv - 0.5) * 2.0;
  float maxEdge = max(edgeDist.x, edgeDist.y);
  float cornerRadius = length(max(edgeDist - vec2(0.84), vec2(0.0)));
  float housingMask = 1.0 - smoothstep(0.14, 0.22, cornerRadius * mix(0.0, 1.0, smoothstep(mix(0.05, 0.30, uPhotorealMix), mix(0.35, 0.60, uPhotorealMix), effectiveFisheye)));
  float outOfBounds = 1.0 - smoothstep(0.992, 1.005, maxEdge);
  float frameMask = housingMask * outOfBounds;

  if (frameMask <= 0.001) {
    gl_FragColor = vec4(0.005, 0.006, 0.007, 1.0);
    return;
  }

  // 3. Radial Chromatic Aberration (dampened near screen center during focused ADS)
  vec2 fromCenter = baseUv - 0.5;
  float caCenterDamp = mix(1.0, smoothstep(0.04, 0.42, r2) * 0.45, uAdsBlend);
  vec2 caDir = fromCenter * r2 * uChromaticAberration * 0.018 * caCenterDamp;

  // Explosive concussion momentary RGB double-vision chromatic split
  if (uConcuss > 0.001) {
    float cAmt = clamp(uConcuss, 0.0, 1.0);
    vec2 splitAxis = vec2(cos(uTime * 15.0), sin(uTime * 11.0) * 0.42);
    caDir += splitAxis * (0.0065 * cAmt) + fromCenter * (0.0085 * cAmt);
  }

  // Thin optical rim chromatic aberration near outer edge of magnified scope glass
  if (uScopeBlend > 0.001) {
    float rimCaWeight = smoothstep(0.74, 1.02, scopeR) * 0.0042 * uScopeBlend;
    vec2 radialDir = scopeCoord / max(length(scopeCoord), 1e-4);
    caDir += (radialDir * rimCaWeight) / vec2(aspect, 1.0);
  }

  vec2 uvG = clamp(baseUv, vec2(0.001), vec2(0.999));
  vec2 uvR = clamp(baseUv + caDir, vec2(0.001), vec2(0.999));
  vec2 uvB = clamp(baseUv - caDir * 1.12, vec2(0.001), vec2(0.999));

  // Sample 3x3 neighborhood once for firefly stabilization, edge-aware FXAA, and 8-tap CAS
  vec3 cRaw = clamp(texture2D(tScene, uvG).rgb, vec3(0.0), vec3(16.0));
  vec3 cN  = clamp(texture2D(tScene, clamp(uvG + vec2(0.0,  texel.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 cS  = clamp(texture2D(tScene, clamp(uvG + vec2(0.0, -texel.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 cE  = clamp(texture2D(tScene, clamp(uvG + vec2( texel.x, 0.0), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 cW  = clamp(texture2D(tScene, clamp(uvG + vec2(-texel.x, 0.0), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 cNW = clamp(texture2D(tScene, clamp(uvG + vec2(-texel.x,  texel.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 cNE = clamp(texture2D(tScene, clamp(uvG + vec2( texel.x,  texel.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 cSW = clamp(texture2D(tScene, clamp(uvG + vec2(-texel.x, -texel.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
  vec3 cSE = clamp(texture2D(tScene, clamp(uvG + vec2( texel.x, -texel.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));

  // 3a. Specular firefly / subpixel highlight stability clamp before FXAA & CAS
  // Softly rolls off isolated 1-pixel wet specular spikes while keeping real multi-pixel highlights crisp
  {
    vec3 lumaW = vec3(0.2126, 0.7152, 0.0722);
    float rawLuma = max(dot(cRaw, lumaW), 0.0);
    float nbMaxLuma = max(
      max(max(dot(cN, lumaW), dot(cS, lumaW)), max(dot(cE, lumaW), dot(cW, lumaW))),
      max(max(dot(cNW, lumaW), dot(cNE, lumaW)), max(dot(cSW, lumaW), dot(cSE, lumaW)))
    );
    float fireflyCap = max(nbMaxLuma * 1.38 + 0.42, 1.15);
    if (rawLuma > fireflyCap) {
      float excess = rawLuma - fireflyCap;
      float stableLuma = fireflyCap + excess / (1.0 + excess * 0.85);
      cRaw *= stableLuma / max(rawLuma, 1e-5);
    }
  }

  // 3b. Lightweight edge-aware FXAA / subpixel anti-aliasing
  float lM  = hdrPerceptualLuma(cRaw);
  float lNW = hdrPerceptualLuma(cNW);
  float lNE = hdrPerceptualLuma(cNE);
  float lSW = hdrPerceptualLuma(cSW);
  float lSE = hdrPerceptualLuma(cSE);

  float lumaMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
  float lumaMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
  float lumaRange = lumaMax - lumaMin;

  vec3 aaCol = cRaw;
  if (lumaRange > max(0.024, lumaMax * 0.11)) {
    vec2 fxaaDir;
    fxaaDir.x = -((lNW + lNE) - (lSW + lSE));
    fxaaDir.y =  ((lNW + lSW) - (lNE + lSE));

    float dirReduce = max((lNW + lNE + lSW + lSE) * 0.03125, 1.0 / 128.0);
    float rcpDirMin = 1.0 / (min(abs(fxaaDir.x), abs(fxaaDir.y)) + dirReduce);
    fxaaDir = clamp(fxaaDir * rcpDirMin, vec2(-6.0), vec2(6.0)) * texel;

    vec3 rgbA = 0.5 * (
      clamp(texture2D(tScene, clamp(uvG + fxaaDir * (1.0 / 3.0 - 0.5), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0)) +
      clamp(texture2D(tScene, clamp(uvG + fxaaDir * (2.0 / 3.0 - 0.5), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0))
    );
    vec3 rgbB = rgbA * 0.5 + 0.25 * (
      clamp(texture2D(tScene, clamp(uvG + fxaaDir * -0.5, vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0)) +
      clamp(texture2D(tScene, clamp(uvG + fxaaDir *  0.5, vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0))
    );

    float lumaB = hdrPerceptualLuma(rgbB);
    vec3 fxaaCol = (lumaB < lumaMin || lumaB > lumaMax) ? rgbA : rgbB;
    aaCol = mix(cRaw, fxaaCol, 0.88);
  }

  // Apply radial chromatic aberration offsets cleanly on top of the anti-aliased sample
  vec3 sceneCol = aaCol;
  if (dot(caDir, caDir) > 1e-10) {
    float rSample = clamp(texture2D(tScene, uvR).r, 0.0, 16.0);
    float bSample = clamp(texture2D(tScene, uvB).b, 0.0, 16.0);
    sceneCol.r = max(sceneCol.r + (rSample - cRaw.r), 0.0);
    sceneCol.b = max(sceneCol.b + (bSample - cRaw.b), 0.0);
  }

  // 3c. Unified linearized depth, silhouette edge detection, and 5-tap optical autofocus
  float depthRaw = texture2D(tDepth, uvG).r;
  bool isSky = depthRaw >= 0.99995;
  float zC = linearizeDepth(depthRaw);
  float depthEdge = 0.0;
  float microCrevice = 0.0;
  if (!isSky && uQuality > 0.1) {
    float zN = sampleLinDepth(uvG + vec2(0.0,  texel.y));
    float zS = sampleLinDepth(uvG + vec2(0.0, -texel.y));
    float zE = sampleLinDepth(uvG + vec2( texel.x, 0.0));
    float zW = sampleLinDepth(uvG + vec2(-texel.x, 0.0));
    float zMaxDiff = max(max(abs(zN - zC), abs(zS - zC)), max(abs(zE - zC), abs(zW - zC)));
    depthEdge = clamp(zMaxDiff / max(zC * 0.06, 0.02), 0.0, 1.0);

    // Zero-extra-tap 1px tight contact crease (boots/crates/duckboards/wall seams) with strict halo cutoff
    float cRange = 0.24 + zC * 0.018;
    float cBias = 0.008 + zC * 0.0018;
    float cFull = 0.075 + zC * 0.008;
    float dN = zC - zN;
    float dS = zC - zS;
    float dE = zC - zE;
    float dW = zC - zW;
    microCrevice = (
      smoothstep(cBias, cFull, dN) * (1.0 - smoothstep(cRange * 0.35, cRange, abs(dN))) +
      smoothstep(cBias, cFull, dS) * (1.0 - smoothstep(cRange * 0.35, cRange, abs(dS))) +
      smoothstep(cBias, cFull, dE) * (1.0 - smoothstep(cRange * 0.35, cRange, abs(dE))) +
      smoothstep(cBias, cFull, dW) * (1.0 - smoothstep(cRange * 0.35, cRange, abs(dW)))
    ) * 0.25;
  }

  float focusDist = 12.0;
  float signedCoc = 0.0;
  float absCoc = 0.0;
  if (uQuality > 0.2) {
    focusDist = sampleFocusDepth(uAdsBlend);
    float radialR = length((uvG - 0.5) * vec2(aspect, 1.0));
    signedCoc = computeSignedCoC(zC, focusDist, uAdsBlend, uScopeBlend, radialR);
    absCoc = abs(signedCoc);
  }

  // 4. 8-tap Contrast-Adaptive Sharpening (CAS) in HDR-compressed space (zero haloing)
  if (uSharpenStrength > 0.001) {
    vec3 cR  = hdrCompress(aaCol);
    vec3 nR  = hdrCompress(cN);
    vec3 sR  = hdrCompress(cS);
    vec3 eR  = hdrCompress(cE);
    vec3 wR  = hdrCompress(cW);
    vec3 nwR = hdrCompress(cNW);
    vec3 neR = hdrCompress(cNE);
    vec3 swR = hdrCompress(cSW);
    vec3 seR = hdrCompress(cSE);

    vec3 mn5 = min(min(min(wR, cR), min(eR, nR)), sR);
    vec3 mn9 = min(mn5, min(min(nwR, neR), min(swR, seR)));
    vec3 mn = 0.5 * (mn5 + mn9);

    vec3 mx5 = max(max(max(wR, cR), max(eR, nR)), sR);
    vec3 mx9 = max(mx5, max(max(nwR, neR), max(swR, seR)));
    vec3 mx = 0.5 * (mx5 + mx9);

    vec3 amp = sqrt(clamp(min(mn, vec3(1.0) - mx) / max(mx, vec3(1e-4)), vec3(0.0), vec3(1.0)));
    float sharpAmt = clamp(uSharpenStrength, 0.0, 1.0);
    float peak = -1.0 / mix(9.0, 4.8, sharpAmt);
    vec3 wCas = amp * peak;

    vec3 ring = (nR + sR + eR + wR) * 0.8 + (nwR + neR + swR + seR) * 0.2;
    vec3 casR = clamp((cR + wCas * ring) / max(vec3(1.0) + 4.0 * wCas, vec3(0.15)), vec3(0.0), vec3(0.999));
    vec3 casGain = clamp((casR + vec3(0.004)) / (cR + vec3(0.004)), vec3(0.65), vec3(1.45));
    // Depth & DoF-aware: relax sharpening on silhouette depth jumps, out-of-focus bokeh, and low-HP periphery
    float lowHpRelax = (uLowHp > 0.001) ? smoothstep(0.28, 1.05, length((uvG - 0.5) * 2.0)) * clamp(uLowHp, 0.0, 1.0) * 0.9 : 0.0;
    float casRelax = max(max(depthEdge * 0.55, smoothstep(0.18, 0.65, absCoc) * 0.85), lowHpRelax);
    sceneCol = max(sceneCol * mix(casGain, vec3(1.0), casRelax), vec3(0.0));
  }

  // Low-HP slight peripheral edge sharpness drop (reuses already-sampled 4-neighbors, zero extra texture taps)
  if (uLowHp > 0.005) {
    float hpEdgeR = length((uvG - 0.5) * 2.0);
    float edgeSoftW = smoothstep(0.45, 1.25, hpEdgeR) * clamp(uLowHp, 0.0, 1.0) * 0.52;
    vec3 softEdge = (cN + cS + cE + cW) * 0.25;
    sceneCol = mix(sceneCol, softEdge, edgeSoftW);
  }

  // 4b. Tactile 4K micro-contrast & wet specular highlight separation (zero extra texture taps, reuses 3x3 neighborhood)
  {
    float lC = hdrPerceptualLuma(aaCol);
    float lN = hdrPerceptualLuma(cN);
    float lS = hdrPerceptualLuma(cS);
    float lE = hdrPerceptualLuma(cE);
    float lW = hdrPerceptualLuma(cW);
    // Gaussian-weighted 3x3 local average prevents box-filter ringing on diagonal edges
    float lBlur = (lC * 4.0 + (lN + lS + lE + lW) * 2.0 + (lNW + lNE + lSW + lSE)) * (1.0 / 16.0);
    float localDiff = lC - lBlur;
    // Soft-knee compression prevents artificial overshoot/ringing on steep contrast edges
    float softDiff = localDiff / (1.0 + abs(localDiff) * 5.5);
    float ringGuard = 1.0 - smoothstep(0.16, 0.52, lumaRange) * 0.65;
    float shadowFloor = smoothstep(0.02, 0.11, lC);
    float midW = (1.0 - abs(lC * 2.0 - 1.0)) * shadowFloor;
    float maskClean = (1.0 - depthEdge * 0.65)
                    * (1.0 - smoothstep(0.18, 0.65, absCoc) * 0.78)
                    * (1.0 - uAdsBlend * 0.35);
    float negDamp = (softDiff < 0.0) ? ringGuard : mix(0.65, 1.0, ringGuard);
    float clarity = clamp(softDiff * 1.65 * (0.26 + 0.74 * midW) * negDamp, -0.11, 0.15) * maskClean;
    // Wet specular & metallic micro-highlight separation (uQuality gated, positive-only so shadows stay clean)
    float specPop = 0.0;
    if (uQuality > 0.25) {
      float hiGate = smoothstep(0.38, 0.84, lC) * (1.0 - smoothstep(0.90, 0.99, lC) * 0.55);
      float posDiff = max(localDiff, 0.0);
      float softSpec = posDiff / (1.0 + posDiff * 4.0);
      specPop = clamp(softSpec * 1.45 * hiGate, 0.0, 0.13) * maskClean;
    }
    sceneCol *= max(1.0 + clarity + specPop, 0.65);
  }

  // Dual-scale depth-aware contact shadows & SSAO-lite (tight halo-free near-radius contact + medium cavity AO)
  float pixelIgn = ign(floor(gl_FragCoord.xy));
  if (!isSky && uQuality > 0.5) {
    float resScale = clamp(uResolution.y / 1080.0, 0.55, 2.0);
    float ang0 = pixelIgn * 6.2831853;

    // Ring 1: Tight near-radius contact occlusion for boots, crates, trench duckboards & wall seams
    float contactRad = clamp(5.2 / max(zC, 0.45), 1.4, 5.8) * resScale;
    float contactRange = clamp(0.28 + zC * 0.022, 0.28, 0.68);
    float contactSum = 0.0;
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float a = ang0 + fi * 1.5707963 + 0.3926991;
      float rr = contactRad * sqrt(max((fi + 0.5) / 4.0, 0.0));
      vec2 off = vec2(cos(a), sin(a)) * rr * texel;
      float zS = sampleLinDepth(uvG + off);
      float dz = zC - zS;
      float range = 1.0 - smoothstep(contactRange * 0.30, contactRange, abs(dz));
      contactSum += smoothstep(0.012 + zC * 0.0022, 0.11 + zC * 0.011, dz) * range;
    }
    float contactAo = clamp(contactSum * 0.25 * 0.80 + microCrevice * 0.38, 0.0, 1.0);

    // Ring 2: Medium-radius cavity & corner AO with distance-adaptive halo rejection
    float cavityRad = clamp(16.0 / max(zC, 0.5), 2.8, 19.5) * (uResolution.y / 1080.0 + 0.35);
    float cavityRange = clamp(0.48 + zC * 0.045, 0.48, 1.28);
    float cavitySum = 0.0;
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float a = ang0 + fi * 2.39996323 + 0.7853982;
      float rr = cavityRad * sqrt(max((fi + 0.5) / 6.0, 0.0));
      vec2 off = vec2(cos(a), sin(a)) * rr * texel;
      float zS = sampleLinDepth(uvG + off);
      float dz = zC - zS;
      float range = 1.0 - smoothstep(cavityRange * 0.35, cavityRange, abs(dz));
      cavitySum += smoothstep(0.032 + zC * 0.0045, 0.24 + zC * 0.020, dz) * range;
    }
    float cavityAo = clamp(cavitySum / 6.0, 0.0, 1.0);

    // Guard held foreground weapon (<0.7m) and direct emissive/specular highlights from artificial darkening
    float nearWeaponGuard = smoothstep(0.32, 0.72, zC);
    float aoFade = (1.0 - smoothstep(18.0, 56.0, zC)) * nearWeaponGuard;
    float contactFade = (1.0 - smoothstep(12.0, 32.0, zC)) * nearWeaponGuard;
    float aoLuma = max(dot(sceneCol, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float aoLumaGuard = 1.0 - smoothstep(0.75, 2.1, aoLuma) * 0.62;
    float scopeAoScale = 1.0 - uScopeBlend * 0.5;
    float occ = (1.0 - contactAo * 0.34 * contactFade * scopeAoScale * aoLumaGuard)
              * (1.0 - cavityAo * 0.30 * aoFade * scopeAoScale * aoLumaGuard);
    sceneCol *= clamp(occ, 0.46, 1.0);
  } else if (!isSky && uQuality > 0.25) {
    // Cheap mobile/low-DPR path: zero-extra-tap 1px contact grounding
    float nearWeaponGuard = smoothstep(0.32, 0.72, zC);
    float contactFade = (1.0 - smoothstep(10.0, 26.0, zC)) * nearWeaponGuard;
    float aoLuma = max(dot(sceneCol, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float aoLumaGuard = 1.0 - smoothstep(0.75, 2.1, aoLuma) * 0.62;
    sceneCol *= 1.0 - microCrevice * 0.24 * contactFade * (1.0 - uScopeBlend * 0.5) * aoLumaGuard;
  }

  // 4c. Physically-Motivated Optical Depth of Field (Vogel-spiral bokeh with depth-bleed rejection)
  if (uQuality > 0.2 && absCoc > 0.01) {
    float resScale = clamp(uResolution.y / 1080.0, 0.5, 2.0);
    float maxBlurPx = mix(4.2, 7.2, uAdsBlend * (1.0 - uScopeBlend)) * resScale;
    float cocPx = absCoc * maxBlurPx;

    if (cocPx > 0.22) {
      int tapCount = (uQuality > 0.5) ? 8 : 4;
      float tapCountF = (uQuality > 0.5) ? 8.0 : 4.0;
      float dofAng0 = pixelIgn * 6.2831853 + 1.5707963;
      vec3 dofAcc = sceneCol * 0.75;
      float dofW = 0.75;

      for (int i = 0; i < 8; i++) {
        if (i >= tapCount) break;
        float fi = float(i);
        float a = dofAng0 + fi * 2.39996323;
        float rNorm = sqrt(max((fi + 0.5) / tapCountF, 0.0));
        vec2 tapOff = vec2(cos(a), sin(a)) * (rNorm * cocPx) * texel;
        vec2 tapUv = clamp(uvG + tapOff, vec2(0.001), vec2(0.999));

        float tapDepthRaw = texture2D(tDepth, tapUv).r;
        float zTap = linearizeDepth(tapDepthRaw);
        float tapRadial = length((tapUv - 0.5) * vec2(aspect, 1.0));
        float tapCoc = abs(computeSignedCoC(zTap, focusDist, uAdsBlend, uScopeBlend, tapRadial));

        // Depth-bleed rejection: sharp foreground silhouettes never bleed muddy halos onto background
        float fgMask = step(zTap + max(zC * 0.045, 0.08), zC);
        float bleedWeight = mix(1.0, smoothstep(0.18, 0.58, tapCoc), fgMask);
        // Prevent distant background from bleeding onto sharp near surfaces
        float bgMask = step(zC + max(zC * 0.06, 0.12), zTap);
        bleedWeight *= mix(1.0, smoothstep(0.12, 0.45, absCoc), bgMask);

        vec3 tapCol = clamp(texture2D(tScene, tapUv).rgb, vec3(0.0), vec3(16.0));
        float tapLuma = dot(tapCol, vec3(0.2126, 0.7152, 0.0722));
        float bokehW = bleedWeight * (1.0 + smoothstep(1.1, 4.5, tapLuma) * 0.35);

        dofAcc += tapCol * bokehW;
        dofW += bokehW;
      }

      float dofMix = smoothstep(0.22, 1.15, cocPx);
      sceneCol = mix(sceneCol, dofAcc / max(dofW, 1e-4), dofMix);
    }
  }

  // 4d. Refined camera-velocity directional 1/60s CMOS shutter motion blur (blends seamlessly with DoF)
  if (uQuality > 0.35) {
    vec2 mv = clamp(uMotion, vec2(-0.032), vec2(0.032)) * 0.52;
    float mvLen = length(mv);
    if (mvLen > 0.0014) {
      float shutterRamp = smoothstep(0.0016, 0.014, mvLen);
      // Held weapon moves with the chest/camera, so attenuate its shutter smear relative to world
      float weaponParallax = mix(0.42, 1.0, smoothstep(0.25, 0.90, zC));
      float shutterWeight = shutterRamp * 0.72 * weaponParallax * mix(1.0, 0.68, uAdsBlend) * (1.0 - uScopeBlend * 0.55);
      if (shutterWeight > 0.01) {
        vec3 acc = sceneCol;
        float wsum = 1.0;
        float jitter = (pixelIgn - 0.5) * 0.22;
        for (int i = 1; i <= 4; i++) {
          float t = (float(i) - 0.5) / 4.0 - 0.5 + jitter * 0.25;
          vec3 sm = clamp(texture2D(tScene, clamp(uvG + mv * t * 2.1, vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
          float w = max(1.0 - abs(t) * 0.85, 0.15);
          acc += sm * w;
          wsum += w;
        }
        sceneCol = mix(sceneCol, acc / max(wsum, 1e-3), shutterWeight);
      }
    }
  }

  // 4e. Explosive concussion mild pulse blur & double-vision ghost (mobile-friendly 2-tap)
  if (uConcuss > 0.005) {
    float cAmt = clamp(uConcuss, 0.0, 1.0);
    float cPulse = 0.72 + 0.28 * sin(uTime * 21.0);
    vec2 ghostOff = vec2(cos(uTime * 9.5), sin(uTime * 7.3) * 0.5) * (0.0085 * cAmt * cPulse);
    vec3 ghostA = clamp(texture2D(tScene, clamp(uvG + ghostOff, vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
    vec3 ghostB = clamp(texture2D(tScene, clamp(uvG - ghostOff, vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
    vec3 concussBlur = 0.5 * (ghostA + ghostB);
    sceneCol = mix(sceneCol, concussBlur, clamp(cAmt * 0.44 * cPulse, 0.0, 0.55));
  }

  // 5. Highlight bloom, depth-based atmospheric aerial perspective & filmic optical halation
  vec3 bloom = clamp(texture2D(tBloom, uvG).rgb, vec3(0.0), vec3(16.0));
  float bloomLuma = dot(bloom, vec3(0.2126, 0.7152, 0.0722));

  // 5a. Depth-based atmospheric aerial perspective (bodycam cool slate vs crisp daylight Rayleigh scatter)
  if (!isSky) {
    float hazeStart = mix(4.5, 18.0, uPhotorealMix);
    float hazeDist = max(zC - hazeStart, 0.0);
    float hazeDensity = mix(0.0115, 0.0042, uPhotorealMix);
    float hazeCap = mix(0.34, 0.16, uPhotorealMix);
    float atmoFactor = clamp((1.0 - exp(-hazeDist * hazeDensity)) * hazeCap, 0.0, 0.36) * mix(1.0, 0.72, uScopeBlend);
    if (atmoFactor > 0.002) {
      // Normalize cool distance scatter by exposure and damp in high-ISO dark forests to prevent muddy grey washout
      float darkAtmoDamp = 1.0 / (1.0 + max(uExposure - 1.25, 0.0) * 0.55);
      vec3 bodycamHaze = (vec3(0.068, 0.098, 0.148) * darkAtmoDamp) / max(uExposure, 0.45);
      vec3 photorealHaze = vec3(0.38, 0.48, 0.62) / max(uExposure, 0.65);
      vec3 coolHaze = mix(bodycamHaze, photorealHaze, uPhotorealMix);
      vec3 warmScatter = bloom * vec3(1.15, 0.96, 0.76) * mix(0.38, 0.22, uPhotorealMix);
      sceneCol = mix(sceneCol, coolHaze + warmScatter, atmoFactor);
      // Subtle forward scattering of bright light sources through distant air
      sceneCol += bloom * vec3(1.08, 0.94, 0.80) * (atmoFactor * mix(0.22, 0.14, uPhotorealMix));
    }
  }

  // Core 1/4-res highlight bloom + muzzle flash & flashbang overexposure bloom boost
  float baseBloomWeight = mix(0.46, 0.24, uPhotorealMix);
  sceneCol += bloom * (baseBloomWeight + uMuzzleFlash * 0.72 + clamp(uFlashWhiteout, 0.0, 1.0) * 1.45);

  // Filmic optical halation (warm amber-red scatter halo around ultra-bright specular/neon/muzzle highlights)
  vec3 halSample = bloom;
  if (uQuality > 0.4) {
    vec2 hOff = texel * 7.5;
    vec3 hDiag = clamp(texture2D(tBloom, clamp(uvG + vec2( hOff.x,  hOff.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0))
               + clamp(texture2D(tBloom, clamp(uvG + vec2(-hOff.x,  hOff.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0))
               + clamp(texture2D(tBloom, clamp(uvG + vec2( hOff.x, -hOff.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0))
               + clamp(texture2D(tBloom, clamp(uvG + vec2(-hOff.x, -hOff.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.0), vec3(16.0));
    halSample = mix(bloom, hDiag * 0.25, 0.65);
  }
  float halLuma = dot(halSample, vec3(0.2126, 0.7152, 0.0722));
  float halationGate = smoothstep(0.45, 2.2, halLuma + uMuzzleFlash * 0.65);
  vec3 halationCol = halSample * vec3(1.18, 0.42, 0.16) * halationGate
                   * (mix(0.22, 0.07, uPhotorealMix) + uMuzzleFlash * 0.26)
                   * (1.0 - uScopeBlend * 0.45);
  sceneCol += halationCol;
  float halationEnergy = dot(halationCol, vec3(0.2126, 0.7152, 0.0722));

  // 5b. Anamorphic horizontal streak + lens ghosts from very bright sources
  float flareEnergy = halationEnergy * 0.65;
  if (uQuality > 0.5) {
    float bTexel = texel.x * 4.0;
    vec3 streak = vec3(0.0);
    float sw = 0.0;
    for (int i = 1; i <= 6; i++) {
      float fi = float(i);
      float w = exp(-fi * fi * 0.045);
      vec2 o = vec2(fi * bTexel * 2.6, 0.0);
      streak += (texture2D(tBloom, clamp(uvG + o, vec2(0.001), vec2(0.999))).rgb
               + texture2D(tBloom, clamp(uvG - o, vec2(0.001), vec2(0.999))).rgb) * w;
      sw += 2.0 * w;
    }
    streak /= max(sw, 1e-3);
    float sLuma = dot(streak, vec3(0.2126, 0.7152, 0.0722));
    float streakGate = smoothstep(0.6, 2.5, sLuma + uMuzzleFlash * 0.8);
    sceneCol += streak * vec3(0.55, 0.78, 1.15) * streakGate * mix(0.55, 0.14, uPhotorealMix) * (1.0 - uScopeBlend * 0.7);
    flareEnergy += sLuma * streakGate;

    vec2 gDir = vec2(0.5) - uvG;
    vec3 ghosts = vec3(0.0);
    float gScales[3];
    gScales[0] = 0.55; gScales[1] = -0.35; gScales[2] = 1.35;
    for (int g = 0; g < 3; g++) {
      vec2 gUv = clamp(vec2(0.5) + gDir * gScales[g], vec2(0.001), vec2(0.999));
      vec3 gs = texture2D(tBloom, gUv).rgb;
      float gl = dot(gs, vec3(0.2126, 0.7152, 0.0722));
      float gGate = smoothstep(1.0, 3.0, gl);
      float edgeFall = 1.0 - smoothstep(0.35, 0.75, length((gUv - 0.5) * vec2(aspect, 1.0)));
      ghosts += gs * gGate * edgeFall * (g == 1 ? vec3(0.7, 1.0, 0.8) : vec3(1.0, 0.75, 0.55));
    }
    sceneCol += ghosts * mix(0.07, 0.025, uPhotorealMix) * (1.0 - uAdsBlend * 0.5) * (1.0 - uScopeBlend);
    flareEnergy += dot(ghosts, vec3(0.333)) * 0.5;
  }

  // Subtle polycarbonate lens cover smudge, outer-ring micro-scratches & dust illuminated by bright sources
  float bodycamWeight = 1.0 - uPhotorealMix;
  float smudge = valueNoise(vUv * vec2(7.0 * aspect, 7.0) + vec2(1.3, 4.7)) * 0.65
               + valueNoise(vUv * vec2(21.0 * aspect, 21.0) + vec2(8.1, 2.4)) * 0.35;
  float outerRingMask = smoothstep(0.36, 0.94, wetPeriphR);
  float adsLensDamp = (1.0 - smoothstep(0.0, 0.85, uAdsBlend) * 0.82)
                    * (1.0 - smoothstep(0.0, 0.60, uScopeBlend) * 0.88)
                    * mix(0.12, 1.0, bodycamWeight);
  float lightScatterEnergy = clamp(bloomLuma * 0.88 + halLuma * 0.40 + uMuzzleFlash * 0.48 + flareEnergy * 0.52, 0.0, 1.45);
  // Source-colored scatter tint so flashlights, neon signs, flares & muzzle flashes tint the polycarbonate cover authentically
  vec3 sourceCol = bloom + halSample * 0.45;
  float sourceMax = max(max(sourceCol.r, max(sourceCol.g, sourceCol.b)), 1e-4);
  vec3 sourceNorm = clamp(sourceCol / sourceMax, vec3(0.35), vec3(1.15));
  vec3 dirtyTint = mix(
    mix(vec3(0.95, 0.97, 1.02), vec3(1.06, 0.91, 0.82), clamp(halationEnergy * 0.8, 0.0, 0.55)),
    sourceNorm,
    clamp(lightScatterEnergy * 0.48, 0.0, 0.55)
  );

  float dustSpecks = smoothstep(0.965, 0.995, hash12(floor(vUv * uResolution * 0.25)));
  float dirtyLens = (smoothstep(0.45, 0.88, smudge) * 0.085 + dustSpecks * 0.05) * lightScatterEnergy;

  if (uQuality > 0.35 && bodycamWeight > 0.05 && lightScatterEnergy > 0.02 && outerRingMask > 0.005) {
    vec2 lensPos = (vUv - 0.5) * vec2(aspect, 1.0);
    // Fine hair-thin polycarbonate wipe micro-scratches along two diagonal axes (zero pow, NaN-proof)
    vec2 scUvA = vec2(dot(lensPos, vec2(0.883, 0.469)) * 34.0, dot(lensPos, vec2(-0.469, 0.883)) * 4.2) + vec2(3.1, 7.4);
    vec2 scUvB = vec2(dot(lensPos, vec2(0.616, -0.788)) * 28.0, dot(lensPos, vec2(0.788, 0.616)) * 3.6) + vec2(11.7, 2.9);
    float ridgeA = clamp(1.0 - abs(valueNoise(scUvA) * 2.0 - 1.0), 0.0, 1.0);
    float ridgeB = clamp(1.0 - abs(valueNoise(scUvB) * 2.0 - 1.0), 0.0, 1.0);
    float rA2 = ridgeA * ridgeA;
    float rB2 = ridgeB * ridgeB;
    float microScratches = (rA2 * rA2 * rA2 * 0.65 + rB2 * rB2 * rB2 * 0.50) * smoothstep(0.32, 0.82, smudge);

    // Resolution-independent outer-ring polycarbonate micro-dust motes (soft circular bokeh flecks)
    vec2 dustGrid = lensPos * 195.0 + vec2(4.3, 1.9);
    vec2 dustCell = floor(dustGrid);
    vec2 dustLocal = fract(dustGrid) - 0.5;
    vec3 dh = hash32(dustCell + 17.3);
    float dustActive = step(0.925, dh.z);
    vec2 dustOff = (dh.xy - 0.5) * 0.52;
    float dustDist = length(dustLocal - dustOff);
    float polyDust = (1.0 - smoothstep(0.08, 0.24, dustDist)) * dustActive;

    // Subtle outer-ring polycarbonate scatter veil when bright flashlight/neon/flare hits the cover
    float polyVeil = smoothstep(0.50, 0.92, smudge) * 0.038;
    dirtyLens += (microScratches * 0.11 + polyDust * 0.09 + polyVeil) * outerRingMask * lightScatterEnergy;
  }

  sceneCol += dirtyTint * dirtyLens * adsLensDamp;

  // 5c. Outer-periphery wet-lens micro-droplet refracted highlight glints & subtle edge condensation
  if (uQuality > 0.45 && wetLensWeight > 0.001) {
    float beadSpec = pow(max(clamp(dot(wetDropNormal, normalize(vec2(-0.46, 0.80))), 0.0, 1.0), 1e-5), 4.0) * wetDropMask;
    float glintEnergy = clamp(bloomLuma * 1.15 + uMuzzleFlash * 0.72 + flareEnergy * 0.60 + 0.04, 0.0, 1.65);
    sceneCol += vec3(0.90, 0.96, 1.05) * (beadSpec * 0.22 + wetDropRim * 0.075) * glintEnergy * wetLensWeight;
    float outerCond = smoothstep(0.74, 1.16, wetPeriphR) * (0.45 + 0.55 * smudge) * clamp(bloomLuma * 0.42 + uMuzzleFlash * 0.25, 0.0, 0.55);
    sceneCol += vec3(0.76, 0.85, 0.96) * (outerCond * 0.075 * wetLensWeight);
  }

  // 6. Apply auto-exposure + subtle muzzle flash & flashbang overexposure pulse
  float effectiveExposure = uExposure * (1.0 + uMuzzleFlash * mix(0.42, 0.28, uPhotorealMix) + clamp(uFlashWhiteout, 0.0, 1.0) * 2.4);
  vec3 hdrCol = sceneCol * effectiveExposure;

  // Filmic highlight rolloff & sensor clipping knee on extreme brights
  float hdrLuma = max(dot(hdrCol, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  // Smooth chroma-preserving upper-shoulder compression so sunlight speculars & blasts never blow out harshly
  float kneeStart = mix(1.25, 1.45, uPhotorealMix);
  if (hdrLuma > kneeStart) {
    float over = hdrLuma - kneeStart;
    float rolledLuma = kneeStart + over / (1.0 + over * mix(0.22, 0.16, uPhotorealMix));
    hdrCol *= rolledLuma / max(hdrLuma, 1e-5);
    hdrLuma = rolledLuma;
  }
  float clipMix = smoothstep(2.05, 4.9, hdrLuma);
  // Preserve subtle warm brass/sunlight core before desaturating toward peak white
  vec3 warmPeak = vec3(hdrLuma) * mix(vec3(1.04, 1.0, 0.95), vec3(1.0), smoothstep(3.1, 5.8, hdrLuma));
  hdrCol = mix(hdrCol, warmPeak, clipMix * mix(0.62, 0.45, uPhotorealMix));

  // Tone map to display range: calibrated ACES Filmic in photoreal mode, gritty CMOS curve in bodycam mode
  vec3 col = mix(bodycamToneMap(hdrCol), acesFilmicToneMap(hdrCol), uPhotorealMix);

  // Dynamic range & color science: lifelike PBR fidelity in photoreal mode vs gritty slate bodycam
  float mappedLuma = max(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  float bodycamSat = mix(0.86, 0.96, smoothstep(0.14, 0.72, mappedLuma));
  float satKeep = mix(bodycamSat, 1.02, uPhotorealMix);
  col = mix(vec3(mappedLuma), col, satKeep);

  float shadowWeight = 1.0 - smoothstep(0.015, 0.36, mappedLuma);
  if (bodycamWeight > 0.01) {
    // Deepen muddy lower-midtoe slightly for classic bodycam dark scenes
    col = mix(col, pow(max(col, vec3(1e-6)), vec3(1.085)), shadowWeight * 0.44 * bodycamWeight);
    // Subtle cool blue-slate shadow color science
    col *= mix(vec3(1.0), vec3(0.93, 0.98, 1.07), shadowWeight * 0.65 * bodycamWeight);
    col += vec3(0.0004, 0.0010, 0.0021) * shadowWeight * bodycamWeight;
  }
  // Wet specular shoulder depth & filmic micro-contrast S-curve
  col = clamp(col, 0.0, 1.0);
  if (uQuality > 0.25) {
    // Crisp specular separation on sunlight reflections & metallic glints with smooth rolloff before clip
    float wetHi = smoothstep(0.44, 0.86, mappedLuma) * (1.0 - smoothstep(0.88, 0.985, mappedLuma));
    float localSat = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
    float specBoost = wetHi * (mix(0.052, 0.028, uPhotorealMix) - localSat * 0.015);
    col = clamp(col + col * max(specBoost, 0.0), 0.0, 1.0);
  }
  col = mix(col, col * col * (3.0 - 2.0 * col), mix(0.18, 0.05, uPhotorealMix));

  // Linear -> sRGB encoding (NaN-safe pow base)
  col = pow(max(col, vec3(1e-7)), vec3(1.0 / 2.2));

  // 7. Fine-grained Luminance-dependent Sensor Micro-Grain (clean filmic grain in photoreal, high-ISO CMOS in bodycam)
  if (uIsoNoise > 0.001) {
    float srgbLuma = dot(col, vec3(0.299, 0.587, 0.114));
    float shadowMask = pow(max(1.0 - smoothstep(0.04, 0.86, srgbLuma), 1e-6), mix(1.75, 1.35, uPhotorealMix));
    // Boost noise when auto-exposure lifts dark scenes (high ISO gain)
    float isoGain = clamp(uExposure * 0.72, 0.55, mix(2.35, 1.35, uPhotorealMix));

    vec2 pixelCoord = floor(gl_FragCoord.xy);
    float timeSeed = fract(uTime * 23.976) * 517.3;
    // Triangular distribution for finer, less blotchy grain
    float lumaGrain = (hash12(pixelCoord + timeSeed) + hash12(pixelCoord + timeSeed * 1.61 + 19.7) - 1.0) * 1.35;
    vec3 fineChroma = (hash32(pixelCoord + timeSeed * 1.37) - 0.5) * 2.0;
    vec3 coarseChroma = (hash32(floor(pixelCoord * 0.5) + timeSeed * 1.37) - 0.5) * 2.0;
    vec3 chromaGrain = mix(fineChroma, coarseChroma, 0.25);

    float adsGrainScale = mix(1.0, 0.74, uAdsBlend);
    float noiseAmp = uIsoNoise * mix(0.115, 0.065, uPhotorealMix) * shadowMask * isoGain * adsGrainScale;
    col += vec3(lumaGrain) * noiseAmp;
    col += chromaGrain * (noiseAmp * mix(0.34, 0.06, uPhotorealMix));
  }

  // 7b. Temporal shimmer, hot pixels and mild H.264-style macroblock / banding (classic bodycam mode only)
  if (bodycamWeight > 0.05) {
    vec2 pxc = floor(gl_FragCoord.xy);
    float lumaS = dot(col, vec3(0.299, 0.587, 0.114));
    float darkW = 1.0 - smoothstep(0.05, 0.38, lumaS);
    float frameIdx = floor(uTime * 24.0);

    if (uIsoNoise > 0.001 && uQuality > 0.25) {
      // Low-frequency per-block luminance shimmer (temporal noise reduction residue)
      vec2 blk4 = floor(pxc / 4.0);
      float shimmer = hash12(blk4 + frameIdx * 7.13) - 0.5;
      col += vec3(shimmer) * 0.012 * uIsoNoise * darkW * bodycamWeight;

      // Sensor hot pixels (fixed positions, faintly flickering)
      float hp = hash12(pxc * 1.37 + 91.7);
      float hot = step(0.99993, hp) * (0.45 + 0.55 * hash12(vec2(frameIdx, hp * 977.0)));
      col += vec3(hot * 0.30, hot * 0.26, hot * 0.34) * uIsoNoise * (0.4 + darkW) * bodycamWeight;
    }

    if (uQuality > 0.5) {
      // Macroblock DC drift + banding (quantization) only in deep shadows
      vec2 mb = floor(pxc / 16.0);
      float dc = (hash12(mb + floor(uTime * 3.0) * 3.7) - 0.5) * 0.010;
      float levels = 56.0;
      float dith = hash12(pxc + frameIdx) - 0.5;
      vec3 quant = floor((col + dc) * levels + 0.5 + dith * 0.35) / levels;
      col = mix(col, quant, darkW * darkW * 0.65 * bodycamWeight);
    }
  }

  // 8. Optical lens vignette (bodycam housing)
  float vig = 1.0 - smoothstep(0.28, 1.38, r2 * (0.65 + uVignetteStrength * 0.95));
  col *= mix(1.0, vig, uVignetteStrength * 0.88 * mix(1.0, 0.55, uScopeBlend));

  // 8b. Subtle eye-focus peripheral vignette for iron / red_dot / holo ADS (outer ~25% edges only)
  if (uFocusVignetteBlend > 0.001) {
    float edgeR = length((vUv - 0.5) * 2.0);
    float focusVig = 1.0 - smoothstep(0.72, 1.32, edgeR) * 0.38 * uFocusVignetteBlend;
    col *= focusVig;
  }

  // 8b2. RP Police Siren Wash: alternating cruiser LED red/blue peripheral strobe bounce on outer edges
  if (uSirenPulse > 0.01) {
    float sPulse = clamp(uSirenPulse, 0.0, 1.0);
    float sCycle = fract(uTime * 1.42);
    // Crisp dual-flash LED lightbar cadence: red double-strobe on left periphery, blue double-strobe on right
    float rA = (sCycle - 0.10) * 19.0;
    float rB = (sCycle - 0.25) * 19.0;
    float redStrobe = clamp(exp(-(rA * rA)) + exp(-(rB * rB)) * 0.85, 0.0, 1.0);

    float bA = (sCycle - 0.60) * 19.0;
    float bB = (sCycle - 0.75) * 19.0;
    float blueStrobe = clamp(exp(-(bA * bA)) + exp(-(bB * bB)) * 0.85, 0.0, 1.0);

    vec2 edgeCoord = (vUv - 0.5) * vec2(1.78, 1.96);
    float periphMask = smoothstep(0.44, 1.18, length(edgeCoord));
    float upperBias = mix(0.68, 1.15, smoothstep(-0.5, 0.5, vUv.y - 0.5));
    float leftSide = smoothstep(0.28, -0.58, vUv.x - 0.5);
    float rightSide = smoothstep(-0.28, 0.58, vUv.x - 0.5);

    float srgbLumaSiren = dot(col, vec3(0.299, 0.587, 0.114));
    float surfaceCatch = mix(0.95, 0.42, smoothstep(0.12, 0.82, srgbLumaSiren));
    float scopeDamp = 1.0 - uScopeBlend * 0.78;
    float sirenGain = sPulse * periphMask * upperBias * surfaceCatch * scopeDamp;

    vec3 redBounce = vec3(1.0, 0.12, 0.10) * (redStrobe * (0.25 + 0.75 * leftSide));
    vec3 blueBounce = vec3(0.10, 0.36, 1.0) * (blueStrobe * (0.25 + 0.75 * rightSide));
    vec3 sirenWash = (redBounce + blueBounce) * (sirenGain * 0.19);
    col = clamp(col + sirenWash * (vec3(1.0) - col * 0.42), 0.0, 1.0);
  }

  // 8c. Magnified Optical Scope overlay (circular aperture, eye-relief shadow, glass tint, BDC reticle)
  if (uScopeBlend > 0.001) {
    float pxWidth = 1.25 / max(uResolution.y * scopeRadius, 1.0);
    float lensMask = 1.0 - smoothstep(1.0 - pxWidth * 2.2, 1.0 + pxWidth * 1.4, scopeR);

    // Subtle multi-coated optical glass tint + eye-relief shadow near ocular rim
    float eyeRelief = 1.0 - smoothstep(0.78, 1.0, scopeR) * 0.52;
    vec3 glassCol = col * mix(vec3(1.0), vec3(0.97, 1.01, 0.99), 0.18 * uScopeBlend);
    glassCol *= mix(1.0, eyeRelief, uScopeBlend);

    // Etched tactical BDC / mil-dot reticle dead-center in the scope lens
    vec2 scopeNorm = scopeCoord / max(scopeRadius, 0.001);
    applyScopeReticle(glassCol, scopeNorm, pxWidth, lensMask, uScopeBlend);

    // Matte black anodized scope tube housing + subtle inner bezel rim outside the lens
    float bezelBand = smoothstep(0.995, 1.015, scopeR) * (1.0 - smoothstep(1.045, 1.085, scopeR));
    vec2 bezelDir = scopeCoord / max(length(scopeCoord), 1e-4);
    float bezelHighlight = clamp(dot(bezelDir, normalize(vec2(-0.55, 0.83))) * 0.5 + 0.5, 0.0, 1.0);
    vec3 housingCol = vec3(0.006, 0.007, 0.008) + vec3(0.022, 0.024, 0.028) * bezelBand * (0.45 + 0.55 * bezelHighlight);

    vec3 scopedFrame = mix(housingCol, glassCol, lensMask);
    col = mix(col, scopedFrame, uScopeBlend);
  }

  // 8d. Low-HP Tunnel Vision (peripheral desaturation + dark heartbeat pulse vignette)
  if (uLowHp > 0.001) {
    float lowHp = clamp(uLowHp, 0.0, 1.0);
    float hbPhase = fract(uTime * (1.15 + lowHp * 0.65));
    float dLub = (hbPhase - 0.12) * 14.0;
    float dDub = (hbPhase - 0.29) * 16.0;
    float heartbeat = clamp(exp(-(dLub * dLub)) + exp(-(dDub * dDub)) * 0.65, 0.0, 1.0);

    float hpEdgeR = length((vUv - 0.5) * vec2(aspect * 0.78, 1.0)) * 2.0;
    float tunnelMask = smoothstep(0.48 - lowHp * 0.14 - heartbeat * 0.06, 1.38, hpEdgeR);
    float colLuma = dot(col, vec3(0.299, 0.587, 0.114));

    float desatAmt = clamp(lowHp * (0.22 + tunnelMask * 0.68), 0.0, 0.88);
    col = mix(col, vec3(colLuma), desatAmt);

    float vigDark = tunnelMask * lowHp * (0.58 + heartbeat * 0.24);
    col = mix(col, vec3(0.055, 0.008, 0.010), clamp(vigDark, 0.0, 0.86));
  }

  // 8e. Flashbang Whiteout & Retinal Recovery (blinding overexposure + desaturated burn-in wash)
  if (uFlashWhiteout > 0.001) {
    float fw = clamp(uFlashWhiteout, 0.0, 1.0);
    float fwLuma = dot(col, vec3(0.299, 0.587, 0.114));
    float recoveryBell = smoothstep(0.0, 0.34, fw) * (1.0 - smoothstep(0.56, 1.0, fw));
    vec3 retinalBurn = vec3(fwLuma) * 0.80 + vec3(0.24, 0.25, 0.27);
    col = mix(col, clamp(retinalBurn, 0.0, 1.0), clamp(fw * 0.52 + recoveryBell * 0.48, 0.0, 0.85));

    float whiteCore = smoothstep(0.16, 0.90, fw);
    vec3 flashWhite = vec3(1.0, 0.995, 0.985);
    col = mix(col, flashWhite, clamp(whiteCore * 0.96 + fw * 0.18, 0.0, 0.985));
  }

  // Apply housing corner mask
  col *= frameMask;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export class BodycamPostProcess {
  private readonly renderer: THREE.WebGLRenderer;
  private sceneTarget: THREE.WebGLRenderTarget;
  private bloomTargetA: THREE.WebGLRenderTarget;
  private bloomTargetB: THREE.WebGLRenderTarget;
  private lumaTarget: THREE.WebGLRenderTarget;

  private readonly quadScene: THREE.Scene;
  private readonly quadCamera: THREE.OrthographicCamera;
  private readonly quadGeom: THREE.PlaneGeometry;
  private readonly quadMesh: THREE.Mesh;

  private readonly bloomExtractMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly lumaMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;

  private readonly lumaBuffer: Uint8Array;
  private lumaReadTimer = 1.0; // Force immediate read on first frame
  private currentExposure = 1.0;
  private targetExposure = 1.0;
  private photorealMode = false;
  private rtWidth = 1;
  private rtHeight = 1;
  private disposed = false;
  private static readonly DEFAULT_ADS_STATE: AdsRenderState = {
    adsBlend: 0,
    opticType: 'iron',
    focusAdsActive: false,
  };
  private readonly prevCamQuat = new THREE.Quaternion();
  private readonly deltaQuat = new THREE.Quaternion();
  private readonly relQuat = new THREE.Quaternion();
  private hasPrevCamQuat = false;
  private smoothedMotionX = 0;
  private smoothedMotionY = 0;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.renderer = renderer;

    const dpr = Math.min(renderer.getPixelRatio(), 2);
    this.rtWidth = Math.max(1, Math.floor(width * dpr));
    this.rtHeight = Math.max(1, Math.floor(height * dpr));

    // Raw CMOS sensor aesthetic + massive perf win on integrated/software GPUs
    const samples = 0;

    this.sceneTarget = new THREE.WebGLRenderTarget(this.rtWidth, this.rtHeight, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: true,
      stencilBuffer: false,
      samples,
    });
    this.sceneTarget.depthTexture = new THREE.DepthTexture(this.rtWidth, this.rtHeight);
    this.sceneTarget.depthTexture.type = THREE.UnsignedIntType;
    this.sceneTarget.depthTexture.minFilter = THREE.NearestFilter;
    this.sceneTarget.depthTexture.magFilter = THREE.NearestFilter;

    const bloomW = Math.max(1, Math.floor(this.rtWidth / 4));
    const bloomH = Math.max(1, Math.floor(this.rtHeight / 4));
    const bloomOptions: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      samples: 0,
    };
    this.bloomTargetA = new THREE.WebGLRenderTarget(bloomW, bloomH, bloomOptions);
    this.bloomTargetB = new THREE.WebGLRenderTarget(bloomW, bloomH, bloomOptions);

    this.lumaTarget = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      samples: 0,
    });
    this.lumaBuffer = new Uint8Array(4 * 4 * 4);

    this.quadScene = new THREE.Scene();
    this.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeom = new THREE.PlaneGeometry(2, 2);

    this.bloomExtractMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLOOM_EXTRACT_FRAG,
      uniforms: {
        tScene: { value: this.sceneTarget.texture },
        uThreshold: { value: 0.95 },
        uTexelSize: { value: new THREE.Vector2(1 / this.rtWidth, 1 / this.rtHeight) },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: GAUSSIAN_BLUR_FRAG,
      uniforms: {
        tInput: { value: null },
        uDirection: { value: new THREE.Vector2(1, 0) },
        uTexelSize: { value: new THREE.Vector2(1 / bloomW, 1 / bloomH) },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.lumaMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: LUMA_DOWNSAMPLE_FRAG,
      uniforms: {
        tScene: { value: this.sceneTarget.texture },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BODYCAM_COMPOSITE_FRAG,
      uniforms: {
        tScene: { value: this.sceneTarget.texture },
        tBloom: { value: this.bloomTargetA.texture },
        uResolution: { value: new THREE.Vector2(this.rtWidth, this.rtHeight) },
        uTime: { value: 0 },
        uExposure: { value: this.currentExposure },
        uFisheyeStrength: { value: 0.48 },
        uChromaticAberration: { value: 0.55 },
        uIsoNoise: { value: 0.42 },
        uVignetteStrength: { value: 0.56 },
        uSharpenStrength: { value: 0.38 },
        uRollingShutter: { value: 0.28 },
        uTurnVelX: { value: 0 },
        uMuzzleFlash: { value: 0 },
        uAdsBlend: { value: 0 },
        uScopeBlend: { value: 0 },
        uFocusVignetteBlend: { value: 0 },
        tDepth: { value: this.sceneTarget.depthTexture },
        uCamNear: { value: 0.1 },
        uCamFar: { value: 100 },
        uCamOrtho: { value: 0 },
        uQuality: { value: 1 },
        uMotion: { value: new THREE.Vector2(0, 0) },
        uFlashWhiteout: { value: 0 },
        uConcuss: { value: 0 },
        uLowHp: { value: 0 },
        uSirenPulse: { value: 0 },
        uPhotorealMix: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeom, this.compositeMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  /**
   * Switches between crisp lifelike photorealistic optical grading (ACES Filmic, clean micro-grain,
   * natural daylight aerial perspective, zero H.264/polycarbonate degradation) and classic Axon bodycam optics.
   */
  public setPhotorealMode(enabled: boolean): void {
    this.photorealMode = enabled;
    this.bloomExtractMat.uniforms.uThreshold.value = enabled ? 1.08 : 0.95;
    this.compositeMat.uniforms.uPhotorealMix.value = enabled ? 1.0 : 0.0;
    this.lumaReadTimer = 1.0; // Re-meter exposure cleanly on next frame
  }

  public isPhotorealMode(): boolean {
    return this.photorealMode;
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;

    const dpr = Math.min(this.renderer.getPixelRatio(), 2);
    const rtW = Math.max(1, Math.floor(width * dpr));
    const rtH = Math.max(1, Math.floor(height * dpr));

    if (rtW === this.rtWidth && rtH === this.rtHeight) return;
    this.rtWidth = rtW;
    this.rtHeight = rtH;

    this.sceneTarget.setSize(rtW, rtH);

    const bloomW = Math.max(1, Math.floor(rtW / 4));
    const bloomH = Math.max(1, Math.floor(rtH / 4));
    this.bloomTargetA.setSize(bloomW, bloomH);
    this.bloomTargetB.setSize(bloomW, bloomH);

    this.bloomExtractMat.uniforms.uTexelSize.value.set(1 / rtW, 1 / rtH);
    this.blurMat.uniforms.uTexelSize.value.set(1 / bloomW, 1 / bloomH);
    this.compositeMat.uniforms.uResolution.value.set(rtW, rtH);
  }

  public render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    dt: number,
    elapsed: number,
    settings: BodycamSettings,
    turnVelocityX: number,
    muzzleFlashIntensity: number,
    adsState: AdsRenderState = BodycamPostProcess.DEFAULT_ADS_STATE,
    traumaState?: TraumaRenderState,
  ): void {
    if (this.disposed) return;

    const safeDt = Math.min(Math.max(dt, 0.0001), 0.1);
    const prevTarget = this.renderer.getRenderTarget();
    const prevToneMapping = this.renderer.toneMapping;
    const prevAutoClear = this.renderer.autoClear;

    this.renderer.toneMapping = THREE.NoToneMapping;

    // Pass 1: Render 3D scene into HDR HalfFloat target
    this.renderer.setRenderTarget(this.sceneTarget);
    this.renderer.autoClear = true;
    this.renderer.render(scene, camera);

    // Pass 2a: Extract bright highlights (>0.95 luminance) into 1/4-res bloomTargetA
    this.renderer.autoClear = false;
    this.bloomExtractMat.uniforms.tScene.value = this.sceneTarget.texture;
    this.quadMesh.material = this.bloomExtractMat;
    this.renderer.setRenderTarget(this.bloomTargetA);
    this.renderer.render(this.quadScene, this.quadCamera);

    // Pass 2b: Separable Gaussian Blur (Horizontal: A -> B)
    this.blurMat.uniforms.tInput.value = this.bloomTargetA.texture;
    this.blurMat.uniforms.uDirection.value.set(1, 0);
    this.quadMesh.material = this.blurMat;
    this.renderer.setRenderTarget(this.bloomTargetB);
    this.renderer.render(this.quadScene, this.quadCamera);

    // Pass 2c: Separable Gaussian Blur (Vertical: B -> A)
    this.blurMat.uniforms.tInput.value = this.bloomTargetB.texture;
    this.blurMat.uniforms.uDirection.value.set(0, 1);
    this.renderer.setRenderTarget(this.bloomTargetA);
    this.renderer.render(this.quadScene, this.quadCamera);

    // Temporal Auto-Exposure sampling throttled to ~10Hz (zero GPU stall)
    this.lumaReadTimer += safeDt;
    if (this.lumaReadTimer >= 0.1) {
      this.lumaReadTimer = 0;
      this.sampleSceneExposure(settings.exposureBias, muzzleFlashIntensity);
    }

    // Asymmetric AGC smoothing: faster to darken on bright glare, slower to lift shadows
    const muzzleDuck = muzzleFlashIntensity > 0.05 ? 1.0 - muzzleFlashIntensity * (this.photorealMode ? 0.22 : 0.35) : 1.0;
    const expMin = this.photorealMode ? 0.45 : 0.22;
    const expMax = this.photorealMode ? 2.15 : 4.8;
    const desiredExposure = THREE.MathUtils.clamp(this.targetExposure * muzzleDuck, expMin, expMax);
    const baseSpeed = Math.max(0.2, settings.autoExposureSpeed);
    const adaptRate =
      desiredExposure < this.currentExposure ? baseSpeed * 1.95 : baseSpeed * 1.1;
    const alpha = 1 - Math.exp(-adaptRate * safeDt);
    this.currentExposure += (desiredExposure - this.currentExposure) * alpha;

    // Derive ADS & magnified scope shader weights
    const adsBlend = THREE.MathUtils.clamp(adsState.adsBlend, 0, 1);
    const isScope = adsState.opticType === 'scope';
    const scopeBlend = isScope ? THREE.MathUtils.smoothstep(adsBlend, 0.35, 0.92) : 0;
    const focusVignetteBlend = isScope ? 0 : adsBlend;

    // Pass 3: Final Optics & Sensor Composite to screen
    const u = this.compositeMat.uniforms;
    u.tScene.value = this.sceneTarget.texture;
    u.tBloom.value = this.bloomTargetA.texture;
    u.uTime.value = elapsed;
    u.uExposure.value = this.currentExposure;
    u.uFisheyeStrength.value = settings.fisheyeStrength;
    u.uChromaticAberration.value = settings.chromaticAberration;
    u.uIsoNoise.value = settings.isoNoise;
    u.uVignetteStrength.value = settings.vignetteStrength;
    u.uSharpenStrength.value = settings.sharpenStrength;
    u.uRollingShutter.value = settings.rollingShutter;
    u.uTurnVelX.value = turnVelocityX;
    u.uMuzzleFlash.value = muzzleFlashIntensity;
    u.uAdsBlend.value = adsBlend;
    u.uScopeBlend.value = scopeBlend;
    u.uFocusVignetteBlend.value = focusVignetteBlend;
    u.tDepth.value = this.sceneTarget.depthTexture;
    u.uPhotorealMix.value = this.photorealMode ? 1.0 : 0.0;

    const rawFlash = traumaState?.flashWhiteout ?? 0;
    const rawConcuss = traumaState?.concussAmount ?? 0;
    const rawLowHp = traumaState?.lowHpAmount ?? 0;
    const rawSiren = traumaState?.sirenPulse ?? 0;
    u.uFlashWhiteout.value = Number.isFinite(rawFlash) ? THREE.MathUtils.clamp(rawFlash, 0, 1) : 0;
    u.uConcuss.value = Number.isFinite(rawConcuss) ? THREE.MathUtils.clamp(rawConcuss, 0, 1) : 0;
    u.uLowHp.value = Number.isFinite(rawLowHp) ? THREE.MathUtils.clamp(rawLowHp, 0, 1) : 0;
    u.uSirenPulse.value = Number.isFinite(rawSiren) ? THREE.MathUtils.clamp(rawSiren, 0, 1) : 0;

    // Camera params for depth linearization (guarded against non-finite or degenerate planes)
    const persp = camera as THREE.PerspectiveCamera;
    const ortho = camera as THREE.OrthographicCamera;
    if (persp.isPerspectiveCamera) {
      const safeNear = Number.isFinite(persp.near) ? Math.max(persp.near, 1e-4) : 0.04;
      const safeFar = Number.isFinite(persp.far) ? Math.max(persp.far, safeNear + 1e-3) : 120;
      u.uCamNear.value = safeNear;
      u.uCamFar.value = safeFar;
      u.uCamOrtho.value = 0;
    } else if (ortho.isOrthographicCamera) {
      const safeNear = Number.isFinite(ortho.near) ? ortho.near : 0.1;
      const safeFar = Number.isFinite(ortho.far) ? Math.max(ortho.far, safeNear + 1e-3) : 100;
      u.uCamNear.value = safeNear;
      u.uCamFar.value = safeFar;
      u.uCamOrtho.value = 1;
    }

    // Internal quality scaling: cheap path for small / low-DPR render targets
    const pixels = this.rtWidth * this.rtHeight;
    const quality = pixels > 2_600_000 ? 0.45 : pixels < 450_000 ? 0.3 : 1;
    u.uQuality.value = quality;

    // Camera yaw/pitch velocity -> screen-space motion vector (uv per frame)
    camera.getWorldQuaternion(this.deltaQuat);
    let motionX = 0;
    let motionY = 0;
    if (this.hasPrevCamQuat) {
      const rel = this.relQuat.copy(this.prevCamQuat).invert().multiply(this.deltaQuat);
      if (rel.w < 0) {
        rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
      }
      const yawAng = 2 * rel.y;
      const pitchAng = 2 * rel.x;
      if (Math.abs(yawAng) < 0.5 && Math.abs(pitchAng) < 0.5 && persp.isPerspectiveCamera) {
        const vFov = Math.max(THREE.MathUtils.degToRad(persp.fov) / Math.max(persp.zoom, 0.01), 0.05);
        const asp = Math.max(this.rtWidth / Math.max(this.rtHeight, 1), 0.1);
        motionX = yawAng / (vFov * asp);
        motionY = -pitchAng / vFov;
      }
    }
    this.prevCamQuat.copy(this.deltaQuat);
    this.hasPrevCamQuat = true;
    const mAlpha = 1 - Math.exp(-30 * safeDt);
    this.smoothedMotionX += (motionX - this.smoothedMotionX) * mAlpha;
    this.smoothedMotionY += (motionY - this.smoothedMotionY) * mAlpha;
    u.uMotion.value.set(this.smoothedMotionX, this.smoothedMotionY);

    this.quadMesh.material = this.compositeMat;
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.render(this.quadScene, this.quadCamera);

    this.renderer.toneMapping = prevToneMapping;
    this.renderer.autoClear = prevAutoClear;
  }

  public getCurrentExposure(): number {
    return this.currentExposure;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.sceneTarget.depthTexture?.dispose();
    this.sceneTarget.dispose();
    this.bloomTargetA.dispose();
    this.bloomTargetB.dispose();
    this.lumaTarget.dispose();
    this.quadGeom.dispose();
    this.bloomExtractMat.dispose();
    this.blurMat.dispose();
    this.lumaMat.dispose();
    this.compositeMat.dispose();
  }

  private sampleSceneExposure(exposureBias: number, muzzleFlashIntensity: number): void {
    this.lumaMat.uniforms.tScene.value = this.sceneTarget.texture;
    this.quadMesh.material = this.lumaMat;
    this.renderer.setRenderTarget(this.lumaTarget);
    this.renderer.render(this.quadScene, this.quadCamera);

    this.renderer.readRenderTargetPixels(this.lumaTarget, 0, 0, 4, 4, this.lumaBuffer);

    let weightedLogSum = 0;
    let weightTotal = 0;
    let peakHighlightSum = 0;

    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const idx = (y * 4 + x) * 4;
        const encodedLog = this.lumaBuffer[idx] / 255;
        const peakFrac = this.lumaBuffer[idx + 1] / 255;
        const logLuma = encodedLog * 12.0 - 8.0;

        // Center-weighted metering (inner 2x2 gets higher weight)
        const isCenter = x >= 1 && x <= 2 && y >= 1 && y <= 2;
        const w = isCenter ? 2.6 : 1.0;

        weightedLogSum += logLuma * w;
        weightTotal += w;
        peakHighlightSum += peakFrac * w;
      }
    }

    const avgLogLuma = weightedLogSum / Math.max(weightTotal, 1);
    const avgPeak = peakHighlightSum / Math.max(weightTotal, 1);
    const avgLuma = Math.pow(2, avgLogLuma);

    // Slight highlight protection when large bright windows/lights dominate frame
    const highlightDamp = 1.0 + avgPeak * (this.photorealMode ? 0.55 : 0.75) + muzzleFlashIntensity * 1.4;
    const keyValue = this.photorealMode ? 0.19 : 0.25;
    const biasMult = Math.pow(2, exposureBias);
    const rawExposure = (keyValue / Math.max(avgLuma * highlightDamp, 0.014)) * biasMult;

    this.targetExposure = this.photorealMode
      ? THREE.MathUtils.clamp(rawExposure, 0.45, 2.15)
      : THREE.MathUtils.clamp(rawExposure, 0.22, 4.8);
  }
}
