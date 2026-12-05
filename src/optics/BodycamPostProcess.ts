import * as THREE from 'three';
import type { BodycamSettings } from '../types/bodycam';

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
varying vec2 vUv;

void main() {
  vec3 col = texture2D(tScene, vUv).rgb;
  // Guard against NaN/Inf from extreme HDR light sources
  col = clamp(col, vec3(0.0), vec3(16.0));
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

varying vec2 vUv;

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
  return warped / vec2(aspect, 1.0) + 0.5;
}

// Small-sensor CMOS ACES-like tone curve with slightly harder white clip
vec3 bodycamToneMap(vec3 x) {
  // Slightly punchier shoulder than cinematic ACES for authentic bodycam highlight clip
  const float a = 2.62;
  const float b = 0.03;
  const float c = 2.35;
  const float d = 0.56;
  const float e = 0.12;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  float aspect = uResolution.x / max(uResolution.y, 1.0);

  // 1. Rolling shutter horizontal skew proportional to scanline Y & horizontal turn velocity
  vec2 scanUv = vUv;
  float clampedTurn = clamp(uTurnVelX, -8.0, 8.0);
  float skew = (vUv.y - 0.5) * clampedTurn * uRollingShutter * 0.009;
  scanUv.x += skew;

  // 2. Axon wide-angle fisheye / barrel distortion
  float r2 = 0.0;
  vec2 baseUv = distortUv(scanUv, uFisheyeStrength, aspect, r2);

  // Rounded housing corner mask for wide-angle lens look
  vec2 edgeDist = abs(baseUv - 0.5) * 2.0;
  float maxEdge = max(edgeDist.x, edgeDist.y);
  float cornerRadius = length(max(edgeDist - vec2(0.84), vec2(0.0)));
  float housingMask = 1.0 - smoothstep(0.14, 0.22, cornerRadius * mix(0.0, 1.0, smoothstep(0.05, 0.35, uFisheyeStrength)));
  float outOfBounds = 1.0 - smoothstep(0.992, 1.005, maxEdge);
  float frameMask = housingMask * outOfBounds;

  if (frameMask <= 0.001) {
    gl_FragColor = vec4(0.005, 0.006, 0.007, 1.0);
    return;
  }

  // 3. Radial Chromatic Aberration (quadratic from center)
  vec2 fromCenter = baseUv - 0.5;
  vec2 caDir = fromCenter * r2 * uChromaticAberration * 0.018;
  vec2 uvR = clamp(baseUv + caDir, vec2(0.001), vec2(0.999));
  vec2 uvG = clamp(baseUv, vec2(0.001), vec2(0.999));
  vec2 uvB = clamp(baseUv - caDir * 1.12, vec2(0.001), vec2(0.999));

  vec3 sceneCol;
  sceneCol.r = texture2D(tScene, uvR).r;
  sceneCol.g = texture2D(tScene, uvG).g;
  sceneCol.b = texture2D(tScene, uvB).b;

  // 4. Unsharp mask / digital bodycam encoder sharpening (4-tap luminance cross)
  if (uSharpenStrength > 0.001) {
    vec2 texel = 1.0 / max(uResolution, vec2(1.0));
    vec3 cG = texture2D(tScene, uvG).rgb;
    vec3 n = texture2D(tScene, clamp(uvG + vec2(0.0, texel.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 s = texture2D(tScene, clamp(uvG - vec2(0.0, texel.y), vec2(0.001), vec2(0.999))).rgb;
    vec3 e = texture2D(tScene, clamp(uvG + vec2(texel.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
    vec3 w = texture2D(tScene, clamp(uvG - vec2(texel.x, 0.0), vec2(0.001), vec2(0.999))).rgb;
    float lC = dot(cG, vec3(0.2126, 0.7152, 0.0722));
    float lAvg = 0.25 * dot(n + s + e + w, vec3(0.2126, 0.7152, 0.0722));
    float sharpDelta = clamp(lC - lAvg, -0.35, 0.35);
    sceneCol = max(sceneCol + vec3(sharpDelta * (uSharpenStrength * 0.52)), vec3(0.0));
  }

  // 5. Add 1/4-res highlight bloom & halation + muzzle flash bloom boost
  vec3 bloom = texture2D(tBloom, uvG).rgb;
  float bloomLuma = dot(bloom, vec3(0.2126, 0.7152, 0.0722));
  sceneCol += bloom * (0.46 + uMuzzleFlash * 0.75);

  // Subtle dirty-glass smudge & micro-dust illuminated only by bright sources
  float smudge = valueNoise(vUv * vec2(7.0 * aspect, 7.0) + vec2(1.3, 4.7)) * 0.65
               + valueNoise(vUv * vec2(21.0 * aspect, 21.0) + vec2(8.1, 2.4)) * 0.35;
  float dustSpecks = smoothstep(0.965, 0.995, hash12(floor(vUv * uResolution * 0.25)));
  float dirtyLens = (smoothstep(0.45, 0.88, smudge) * 0.09 + dustSpecks * 0.06) * clamp(bloomLuma * 0.85 + uMuzzleFlash * 0.4, 0.0, 1.0);
  sceneCol += vec3(0.95, 0.97, 1.02) * dirtyLens;

  // 6. Apply auto-exposure + subtle muzzle flash overexposure pulse
  float effectiveExposure = uExposure * (1.0 + uMuzzleFlash * 0.42);
  vec3 hdrCol = sceneCol * effectiveExposure;

  // Hard sensor clipping knee on extreme brights (real small-sensor behavior)
  float hdrLuma = dot(hdrCol, vec3(0.2126, 0.7152, 0.0722));
  float clipMix = smoothstep(2.4, 5.2, hdrLuma);
  hdrCol = mix(hdrCol, vec3(hdrLuma), clipMix * 0.65);

  // Tone map to display range
  vec3 col = bodycamToneMap(hdrCol);

  // Subtle gritty bodycam color science: slight desaturation + cool/greenish CMOS shadow cast
  float mappedLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(mappedLuma), col, 0.87);
  float shadowWeight = 1.0 - smoothstep(0.02, 0.42, mappedLuma);
  col += vec3(-0.005, 0.004, 0.009) * shadowWeight;
  // Gentle contrast S-curve in shadows
  col = clamp(col, 0.0, 1.0);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.14);

  // Linear -> sRGB encoding
  col = pow(max(col, vec3(0.0)), vec3(1.0 / 2.2));

  // 7. Luminance-dependent High-ISO Sensor Noise (strong in shadows, near-zero in clipped highlights)
  if (uIsoNoise > 0.001) {
    float srgbLuma = dot(col, vec3(0.299, 0.587, 0.114));
    float shadowMask = pow(1.0 - smoothstep(0.04, 0.86, srgbLuma), 1.75);
    // Boost noise when auto-exposure lifts dark scenes (high ISO gain)
    float isoGain = clamp(uExposure * 0.72, 0.55, 2.35);

    vec2 pixelCoord = floor(gl_FragCoord.xy);
    float timeSeed = fract(uTime * 23.976) * 517.3;
    float lumaGrain = (hash12(pixelCoord + timeSeed) - 0.5) * 2.0;
    vec3 chromaGrain = (hash32(floor(pixelCoord * 0.5) + timeSeed * 1.37) - 0.5) * 2.0;

    float noiseAmp = uIsoNoise * 0.125 * shadowMask * isoGain;
    col += vec3(lumaGrain) * noiseAmp;
    col += chromaGrain * (noiseAmp * 0.38);
  }

  // 8. Optical lens vignette
  float vig = 1.0 - smoothstep(0.28, 1.38, r2 * (0.65 + uVignetteStrength * 0.95));
  col *= mix(1.0, vig, uVignetteStrength * 0.88);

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
  private currentExposure = 1.05;
  private targetExposure = 1.05;
  private rtWidth = 1;
  private rtHeight = 1;
  private disposed = false;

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
      },
      depthTest: false,
      depthWrite: false,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeom, this.compositeMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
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

    // Asymmetric CMOS AGC smoothing: faster to darken on bright glare, slower to lift shadows
    const muzzleDuck = muzzleFlashIntensity > 0.05 ? 1.0 - muzzleFlashIntensity * 0.35 : 1.0;
    const desiredExposure = THREE.MathUtils.clamp(this.targetExposure * muzzleDuck, 0.22, 4.8);
    const baseSpeed = Math.max(0.2, settings.autoExposureSpeed);
    const adaptRate =
      desiredExposure < this.currentExposure ? baseSpeed * 1.95 : baseSpeed * 1.1;
    const alpha = 1 - Math.exp(-adaptRate * safeDt);
    this.currentExposure += (desiredExposure - this.currentExposure) * alpha;

    // Pass 3: Final Bodycam Optics & Sensor Composite to screen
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
    const highlightDamp = 1.0 + avgPeak * 0.75 + muzzleFlashIntensity * 1.4;
    const keyValue = 0.25;
    const biasMult = Math.pow(2, exposureBias);
    const rawExposure = (keyValue / Math.max(avgLuma * highlightDamp, 0.014)) * biasMult;

    this.targetExposure = THREE.MathUtils.clamp(rawExposure, 0.22, 4.8);
  }
}
