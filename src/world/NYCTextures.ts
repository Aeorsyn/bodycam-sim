import * as THREE from 'three';
import type { BodycamSettings } from '../types/bodycam';
import {
  acquireMaterialDetail,
  applyMaterialDetail,
  createSmudgeRoughnessCanvas,
  paintSurfaceWear,
  releaseMaterialDetail,
} from './MaterialDetail';

export type NYCSignStyle = 'street' | 'subway' | 'bank' | 'bodega' | 'diner' | 'garage';

export interface NYCMaterialLibrary {
  asphalt: THREE.MeshStandardMaterial;
  asphaltDoubleYellow: THREE.MeshStandardMaterial;
  crosswalk: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  subwayGrate: THREE.MeshStandardMaterial;
  manholeCover: THREE.MeshStandardMaterial;
  limestone: THREE.MeshStandardMaterial;
  granite: THREE.MeshStandardMaterial;
  brickRed: THREE.MeshStandardMaterial;
  brickBrown: THREE.MeshStandardMaterial;
  glassCurtain: THREE.MeshStandardMaterial;
  windowGlass: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  concreteBarrier: THREE.MeshStandardMaterial;
  drywall: THREE.MeshStandardMaterial;
  drywallOffice: THREE.MeshStandardMaterial;
  hardwood: THREE.MeshStandardMaterial;
  tileFloor: THREE.MeshStandardMaterial;
  subwayTile: THREE.MeshStandardMaterial;
  roofTar: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  castIron: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  chromeTrim: THREE.MeshStandardMaterial;
  tireRubber: THREE.MeshStandardMaterial;
  hydrantRed: THREE.MeshStandardMaterial;
  scaffoldingGreen: THREE.MeshStandardMaterial;
  trafficYellow: THREE.MeshStandardMaterial;
  yellowCab: THREE.MeshStandardMaterial;
  nypdCruiser: THREE.MeshStandardMaterial;
  civilianCarDark: THREE.MeshStandardMaterial;
  civilianCarSilver: THREE.MeshStandardMaterial;
  sandbag: THREE.MeshStandardMaterial;
  woodCrate: THREE.MeshStandardMaterial;
  rubble: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  treeBark: THREE.MeshStandardMaterial;
  riverWater: THREE.MeshStandardMaterial;
  skylineTower: THREE.MeshStandardMaterial;
  skylineGlass: THREE.MeshStandardMaterial;
  createSignMaterial: (title: string, subtitle: string, style: NYCSignStyle) => THREE.MeshStandardMaterial;
  dispose: () => void;
}

export interface NYCEnvironmentHandle {
  envMap: THREE.Texture;
  dispose: () => void;
}

const TEX_SIZE = 512;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w = TEX_SIZE, h = TEX_SIZE): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function addGrit(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  rng: () => number,
  count: number,
  darkAlpha = 0.22,
  lightAlpha = 0.14,
  maxR = 2.4
): void {
  for (let i = 0; i < count; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const r = 0.6 + rng() * maxR;
    if (rng() > 0.45) {
      ctx.fillStyle = `rgba(12, 14, 18, ${(rng() * darkAlpha).toFixed(3)})`;
    } else {
      ctx.fillStyle = `rgba(226, 224, 218, ${(rng() * lightAlpha).toFixed(3)})`;
    }
    ctx.fillRect(x, y, r, r);
  }
}

/**
 * Converts a grayscale height canvas into a seamlessly tiled tangent-space normal map canvas.
 * Assumes power-of-two width & height for fast bitmask wrapping.
 */
function heightToNormalCanvas(heightCanvas: HTMLCanvasElement, strength = 2.2): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const [out, outCtx] = makeCanvas(w, h);
  const dstImg = outCtx.createImageData(w, h);
  const dst = dstImg.data;

  const wm = w - 1;
  const hm = h - 1;

  const sample = (x: number, y: number): number => {
    const idx = (((y & hm) * w) + (x & wm)) * 4;
    return src[idx] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // 3x3 Sobel filter for smooth, noise-resistant tangent-space normals
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const i = (y * w + x) * 4;
      dst[i] = Math.max(0, Math.min(255, ((-dx * invLen) * 0.5 + 0.5) * 255)) | 0;
      dst[i + 1] = Math.max(0, Math.min(255, ((dy * invLen) * 0.5 + 0.5) * 255)) | 0;
      dst[i + 2] = Math.max(0, Math.min(255, ((dz * invLen) * 0.5 + 0.5) * 255)) | 0;
      dst[i + 3] = 255;
    }
  }

  outCtx.putImageData(dstImg, 0, 0);
  return out;
}

// ============================================================================
// Procedural Urban Sky / City PMREM Environment Map Generator
// ============================================================================

/**
 * Generates a physically plausible PMREM urban sky & city bounce environment map
 * for `scene.environment`, enabling realistic reflections on glass curtain walls,
 * wet asphalt, automotive clearcoat, and brushed gunmetal.
 */
export function createNYCEnvironmentMap(
  renderer: THREE.WebGLRenderer,
  preset: BodycamSettings['lightingPreset']
): NYCEnvironmentHandle {
  const w = 1024;
  const h = 512;
  const [c, ctx] = makeCanvas(w, h);
  const rng = createRng(preset === 'night_raid' ? 9101 : preset === 'harsh_sun' ? 9202 : 9303);

  // 1. Sky-to-horizon-to-urban-ground vertical gradient
  const skyGrad = ctx.createLinearGradient(0, 0, 0, h);
  if (preset === 'night_raid') {
    skyGrad.addColorStop(0.0, '#070d18');
    skyGrad.addColorStop(0.32, '#101d32');
    skyGrad.addColorStop(0.47, '#1d2d45');
    skyGrad.addColorStop(0.51, '#222b38');
    skyGrad.addColorStop(0.58, '#14181f');
    skyGrad.addColorStop(1.0, '#0a0c10');
  } else if (preset === 'harsh_sun') {
    skyGrad.addColorStop(0.0, '#2e68ad');
    skyGrad.addColorStop(0.24, '#5a94ce');
    skyGrad.addColorStop(0.44, '#b8d4ec');
    skyGrad.addColorStop(0.495, '#e8dcc8');
    skyGrad.addColorStop(0.52, '#68645d');
    skyGrad.addColorStop(0.7, '#3f3d39');
    skyGrad.addColorStop(1.0, '#262523');
  } else {
    // overcast_cqb — bright diffuse Manhattan overcast with cool zenith & urban bounce
    skyGrad.addColorStop(0.0, '#5a6e82');
    skyGrad.addColorStop(0.25, '#8395a6');
    skyGrad.addColorStop(0.45, '#b8c3cc');
    skyGrad.addColorStop(0.50, '#c6cbd0');
    skyGrad.addColorStop(0.53, '#5c6066');
    skyGrad.addColorStop(0.72, '#3a3d42');
    skyGrad.addColorStop(1.0, '#24272b');
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, w, h);

  // 2. Layered clouds in upper hemisphere
  const cloudCount = preset === 'harsh_sun' ? 38 : preset === 'night_raid' ? 28 : 65;
  for (let i = 0; i < cloudCount; i++) {
    const cx = rng() * w;
    const cy = (0.06 + rng() * 0.37) * h;
    const rx = 45 + rng() * 145;
    const ry = 10 + rng() * 30;
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, rx);
    if (preset === 'night_raid') {
      g.addColorStop(0, `rgba(42, 60, 88, ${(0.18 + rng() * 0.16).toFixed(3)})`);
      g.addColorStop(1, 'rgba(18, 28, 44, 0)');
    } else if (preset === 'harsh_sun') {
      g.addColorStop(0, `rgba(255, 250, 240, ${(0.35 + rng() * 0.25).toFixed(3)})`);
      g.addColorStop(0.6, `rgba(225, 232, 240, ${(0.15 + rng() * 0.12).toFixed(3)})`);
      g.addColorStop(1, 'rgba(200, 215, 230, 0)');
    } else {
      const bright = rng() > 0.45 ? 225 : 145;
      g.addColorStop(0, `rgba(${bright}, ${bright + 4}, ${bright + 8}, ${(0.22 + rng() * 0.2).toFixed(3)})`);
      g.addColorStop(1, `rgba(${bright}, ${bright + 4}, ${bright + 8}, 0)`);
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Solar / lunar disc & atmospheric aureole (matches sun directional light azimuth)
  const sunX = preset === 'night_raid' ? w * 0.72 : w * 0.22;
  const sunY = preset === 'harsh_sun' ? h * 0.24 : h * 0.26;
  const haloR = preset === 'harsh_sun' ? 140 : preset === 'overcast_cqb' ? 180 : 95;
  const sunGrad = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, haloR);
  if (preset === 'night_raid') {
    sunGrad.addColorStop(0, 'rgba(215, 232, 255, 0.95)');
    sunGrad.addColorStop(0.12, 'rgba(130, 165, 220, 0.35)');
    sunGrad.addColorStop(1, 'rgba(40, 65, 110, 0)');
  } else if (preset === 'harsh_sun') {
    sunGrad.addColorStop(0, 'rgba(255, 252, 240, 1.0)');
    sunGrad.addColorStop(0.12, 'rgba(255, 238, 198, 0.85)');
    sunGrad.addColorStop(0.38, 'rgba(255, 220, 165, 0.28)');
    sunGrad.addColorStop(1, 'rgba(255, 215, 160, 0)');
  } else {
    // Diffused sun breaking through overcast sky
    sunGrad.addColorStop(0, 'rgba(252, 250, 245, 0.78)');
    sunGrad.addColorStop(0.35, 'rgba(232, 236, 242, 0.36)');
    sunGrad.addColorStop(1, 'rgba(200, 210, 220, 0)');
  }
  ctx.fillStyle = sunGrad;
  ctx.fillRect(sunX - haloR, sunY - haloR, haloR * 2, haloR * 2);

  // 4. Distant Manhattan skyscraper reflection silhouette along horizon (y = 0.5*h)
  const horizonY = h * 0.5;
  for (let i = 0; i < 90; i++) {
    const bx = (i / 90) * w + (rng() - 0.5) * 6;
    const bw = 6 + rng() * 14;
    const bh = 8 + rng() * 44;
    ctx.fillStyle =
      preset === 'night_raid'
        ? '#0d131d'
        : preset === 'harsh_sun'
          ? 'rgba(72, 84, 98, 0.65)'
          : 'rgba(84, 94, 106, 0.55)';
    ctx.fillRect(bx, horizonY - bh, bw, bh + 6);

    // Subtle warm window reflections in night / dusk
    if (preset === 'night_raid' && rng() > 0.35) {
      ctx.fillStyle = 'rgba(255, 214, 140, 0.42)';
      for (let wy = horizonY - bh + 4; wy < horizonY - 3; wy += 5) {
        if (rng() > 0.5) ctx.fillRect(bx + 2, wy, bw - 4, 2);
      }
    }
  }

  // 5. Subtle warm urban street bounce along lower horizon
  const bounceGrad = ctx.createLinearGradient(0, horizonY, 0, horizonY + 48);
  if (preset === 'night_raid') {
    bounceGrad.addColorStop(0, 'rgba(235, 168, 86, 0.14)');
    bounceGrad.addColorStop(1, 'rgba(20, 24, 30, 0)');
  } else {
    bounceGrad.addColorStop(0, 'rgba(180, 174, 165, 0.22)');
    bounceGrad.addColorStop(1, 'rgba(60, 62, 66, 0)');
  }
  ctx.fillStyle = bounceGrad;
  ctx.fillRect(0, horizonY, w, 48);

  const equirect = new THREE.CanvasTexture(c);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;
  equirect.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();

  return {
    envMap: rt.texture,
    dispose: () => {
      rt.dispose();
    },
  };
}

// ============================================================================
// Main Photorealistic NYC PBR Material Library
// ============================================================================

export function createNYCMaterialLibrary(): NYCMaterialLibrary {
  acquireMaterialDetail();

  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const registerTex = (tex: THREE.CanvasTexture): THREE.CanvasTexture => {
    textures.push(tex);
    return tex;
  };

  const registerMat = (mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    materials.push(mat);
    return mat;
  };

  const toTexture = (
    canvas: HTMLCanvasElement,
    isColor: boolean,
    repeatX = 1,
    repeatY = 1,
    clamp = false
  ): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 8;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return registerTex(tex);
  };

  const toNormalTexture = (
    heightCanvas: HTMLCanvasElement,
    strength = 2.0,
    repeatX = 1,
    repeatY = 1
  ): THREE.CanvasTexture => {
    const nCanvas = heightToNormalCanvas(heightCanvas, strength);
    return toTexture(nCanvas, false, repeatX, repeatY);
  };

  // --------------------------------------------------------------------------
  // 1. Manhattan Asphalt (Albedo + RoughnessMap + NormalMap)
  //    Aggregate grain, subtle tire-track sheen, tar seams, damp oil patches
  // --------------------------------------------------------------------------
  const buildAsphaltPBR = (
    seed: number,
    withDoubleYellow: boolean,
    withCrosswalk: boolean
  ): { albedo: HTMLCanvasElement; rough: HTMLCanvasElement; height: HTMLCanvasElement } => {
    const rng = createRng(seed);
    const [c, ctx] = makeCanvas(TEX_SIZE, TEX_SIZE);
    const [rc, rCtx] = makeCanvas(TEX_SIZE, TEX_SIZE);
    const [hc, hCtx] = makeCanvas(TEX_SIZE, TEX_SIZE);

    ctx.fillStyle = '#292c31';
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    // Base dry weathered asphalt roughness ~0.88 (224/255)
    rCtx.fillStyle = 'rgb(224,224,224)';
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(128,128,128)';
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    // Subtle longitudinal tire-track wear lanes (slightly darker albedo + smoother roughness ~0.64)
    const wheelTracks = [TEX_SIZE * 0.22, TEX_SIZE * 0.78];
    for (const tx of wheelTracks) {
      const gA = ctx.createLinearGradient(tx - 64, 0, tx + 64, 0);
      gA.addColorStop(0, 'rgba(18,20,24,0)');
      gA.addColorStop(0.5, 'rgba(18,20,24,0.22)');
      gA.addColorStop(1, 'rgba(18,20,24,0)');
      ctx.fillStyle = gA;
      ctx.fillRect(tx - 64, 0, 128, TEX_SIZE);

      const gR = rCtx.createLinearGradient(tx - 64, 0, tx + 64, 0);
      gR.addColorStop(0, 'rgba(155,155,155,0)');
      gR.addColorStop(0.5, 'rgba(155,155,155,0.65)');
      gR.addColorStop(1, 'rgba(155,155,155,0)');
      rCtx.fillStyle = gR;
      rCtx.fillRect(tx - 64, 0, 128, TEX_SIZE);
    }

    // Aggregate variation & subtle damp/oil patches
    for (let i = 0; i < 48; i++) {
      const x = rng() * TEX_SIZE;
      const y = rng() * TEX_SIZE;
      const r = 18 + rng() * 58;
      const isDamp = rng() > 0.78;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      if (isDamp) {
        g.addColorStop(0, 'rgba(16,18,22,0.34)');
        g.addColorStop(1, 'rgba(28,30,34,0)');
        // Damp/oily patch has much lower roughness (~0.28 = rgb 72)
        const gr = rCtx.createRadialGradient(x, y, 2, x, y, r);
        gr.addColorStop(0, 'rgba(68,68,68,0.85)');
        gr.addColorStop(0.65, 'rgba(110,110,110,0.45)');
        gr.addColorStop(1, 'rgba(224,224,224,0)');
        rCtx.fillStyle = gr;
        rCtx.fillRect(x - r, y - r, r * 2, r * 2);
      } else {
        const v = rng() > 0.5 ? 32 : 54;
        g.addColorStop(0, `rgba(${v},${v + 2},${v + 4},0.2)`);
        g.addColorStop(1, 'rgba(40,42,46,0)');
      }
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // Fine mineral stone aggregate (albedo + height relief + roughness micro-variation)
    for (let i = 0; i < 7200; i++) {
      const x = rng() * TEX_SIZE;
      const y = rng() * TEX_SIZE;
      const s = 0.7 + rng() * 1.9;
      const bright = rng() > 0.48;
      ctx.fillStyle = bright
        ? `rgba(182,184,188,${(0.05 + rng() * 0.14).toFixed(3)})`
        : `rgba(10,12,15,${(0.1 + rng() * 0.26).toFixed(3)})`;
      ctx.fillRect(x, y, s, s);

      const hv = bright ? 156 + ((rng() * 55) | 0) : 78 + ((rng() * 36) | 0);
      hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hCtx.fillRect(x, y, s, s);
    }

    // Tar-sealed alligator cracks (dark glossy tar in roughnessMap, recessed in height)
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      rCtx.beginPath();
      hCtx.beginPath();
      let cx = rng() * TEX_SIZE;
      let cy = rng() * TEX_SIZE;
      ctx.moveTo(cx, cy);
      rCtx.moveTo(cx, cy);
      hCtx.moveTo(cx, cy);
      for (let s = 0; s < 10; s++) {
        cx += (rng() - 0.5) * 46;
        cy += (rng() - 0.5) * 46;
        ctx.lineTo(cx, cy);
        rCtx.lineTo(cx, cy);
        hCtx.lineTo(cx, cy);
      }
      ctx.strokeStyle = 'rgba(12, 13, 15, 0.75)';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      rCtx.strokeStyle = 'rgba(72, 72, 72, 0.85)'; // smooth tar bead
      rCtx.lineWidth = 3.2;
      rCtx.stroke();

      hCtx.strokeStyle = 'rgba(60, 60, 60, 0.75)';
      hCtx.lineWidth = 2.0;
      hCtx.stroke();
    }

    if (withDoubleYellow) {
      // Weathered NYC thermoplastic double yellow centerlines
      ctx.fillStyle = '#cf9c1c';
      ctx.fillRect(TEX_SIZE * 0.455, 0, 14, TEX_SIZE);
      ctx.fillRect(TEX_SIZE * 0.515, 0, 14, TEX_SIZE);
      // Paint is slightly smoother (~0.72) than surrounding raw aggregate
      rCtx.fillStyle = 'rgba(182, 182, 182, 0.75)';
      rCtx.fillRect(TEX_SIZE * 0.455, 0, 14, TEX_SIZE);
      rCtx.fillRect(TEX_SIZE * 0.515, 0, 14, TEX_SIZE);
      // Tire wear & chipping across paint
      addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 950, 0.32, 0.08, 2.2);
    }

    if (withCrosswalk) {
      ctx.fillStyle = '#d4d8dc';
      const stripeCount = 6;
      const stripeW = TEX_SIZE / (stripeCount * 2);
      for (let i = 0; i < stripeCount; i++) {
        const sx = i * stripeW * 2 + stripeW * 0.35;
        ctx.fillRect(sx, 28, stripeW * 1.15, TEX_SIZE - 56);
        rCtx.fillStyle = 'rgba(176, 176, 176, 0.7)';
        rCtx.fillRect(sx, 28, stripeW * 1.15, TEX_SIZE - 56);
      }
      addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 1100, 0.38, 0.1, 2.4);
    }

    paintSurfaceWear(c, rc, 'asphalt', seed + 17, 0.6);
    return { albedo: c, rough: rc, height: hc };
  };

  const asphaltPBR = buildAsphaltPBR(101, false, false);
  const asphalt = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(asphaltPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(asphaltPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(asphaltPBR.height, 2.1, 1, 1),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 1.0,
      metalness: 0.03,
    })
  );
  applyMaterialDetail(asphalt, { detailScale: 8, normalStrength: 0.5, macroStrength: 0.16, roughnessVariation: 0.14 });

  const asphaltYellowPBR = buildAsphaltPBR(102, true, false);
  const asphaltDoubleYellow = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(asphaltYellowPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(asphaltYellowPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(asphaltYellowPBR.height, 1.8, 1, 1),
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 1.0,
      metalness: 0.03,
    })
  );

  const crosswalkPBR = buildAsphaltPBR(103, false, true);
  const crosswalk = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(crosswalkPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(crosswalkPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(crosswalkPBR.height, 1.6, 1, 1),
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 1.0,
      metalness: 0.02,
    })
  );

  // --------------------------------------------------------------------------
  // 2. Concrete Sidewalk, Subway Grate & Cast-Iron Manhole Cover
  // --------------------------------------------------------------------------
  const sidewalkPBR = (() => {
    const rng = createRng(201);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#8b8d89';
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(228,228,228)'; // ~0.89 matte broom concrete
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(148,148,148)';
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const half = TEX_SIZE / 2;
    for (let gy = 0; gy < 2; gy++) {
      for (let gx = 0; gx < 2; gx++) {
        const shade = 136 + Math.floor((rng() - 0.5) * 16);
        ctx.fillStyle = `rgb(${shade},${shade + 1},${shade - 2})`;
        ctx.fillRect(gx * half + 4, gy * half + 4, half - 8, half - 8);

        // Subtle broom-finish lines
        ctx.strokeStyle = 'rgba(255,255,255,0.035)';
        ctx.lineWidth = 1;
        for (let by = gy * half + 6; by < (gy + 1) * half - 6; by += 4) {
          ctx.beginPath();
          ctx.moveTo(gx * half + 5, by);
          ctx.lineTo((gx + 1) * half - 5, by);
          ctx.stroke();
        }

        // Slightly polished center from foot traffic (~0.76)
        const gr = rCtx.createRadialGradient(
          gx * half + half * 0.5,
          gy * half + half * 0.5,
          12,
          gx * half + half * 0.5,
          gy * half + half * 0.5,
          half * 0.55
        );
        gr.addColorStop(0, 'rgba(186,186,186,0.55)');
        gr.addColorStop(1, 'rgba(232,232,232,0)');
        rCtx.fillStyle = gr;
        rCtx.fillRect(gx * half, gy * half, half, half);
      }
    }

    // Recessed expansion joints + grime along seams
    const drawJoint = (x0: number, y0: number, x1: number, y1: number): void => {
      ctx.strokeStyle = 'rgba(54, 56, 54, 0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      // Curb/seam grime halo
      ctx.strokeStyle = 'rgba(32, 34, 32, 0.16)';
      ctx.lineWidth = 14;
      ctx.stroke();

      hCtx.strokeStyle = 'rgb(36, 36, 36)';
      hCtx.lineWidth = 5;
      hCtx.beginPath();
      hCtx.moveTo(x0, y0);
      hCtx.lineTo(x1, y1);
      hCtx.stroke();

      rCtx.strokeStyle = 'rgb(245, 245, 245)';
      rCtx.lineWidth = 6;
      rCtx.beginPath();
      rCtx.moveTo(x0, y0);
      rCtx.lineTo(x1, y1);
      rCtx.stroke();
    };
    drawJoint(half, 0, half, TEX_SIZE);
    drawJoint(0, half, TEX_SIZE, half);
    drawJoint(0, 0, TEX_SIZE, 0);
    drawJoint(0, 0, 0, TEX_SIZE);

    // Gum spots & grit
    addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 3800, 0.22, 0.14, 2.0);
    addGrit(hCtx, TEX_SIZE, TEX_SIZE, rng, 2800, 0.18, 0.14, 1.8);
    for (let i = 0; i < 22; i++) {
      const gx = rng() * TEX_SIZE;
      const gy = rng() * TEX_SIZE;
      const gr = 2 + rng() * 3.2;
      ctx.fillStyle = 'rgba(24, 24, 26, 0.44)';
      ctx.beginPath();
      ctx.arc(gx, gy, gr, 0, Math.PI * 2);
      ctx.fill();
    }
    paintSurfaceWear(c, rc, 'concrete', 202, 0.55);
    return { albedo: c, rough: rc, height: hc };
  })();

  const sidewalk = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(sidewalkPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(sidewalkPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(sidewalkPBR.height, 2.2, 1, 1),
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 1.0,
      metalness: 0.02,
    })
  );
  applyMaterialDetail(sidewalk, { detailScale: 6, normalStrength: 0.42, macroStrength: 0.15 });

  const subwayGratePBR = (() => {
    const rng = createRng(210);
    const [c, ctx] = makeCanvas(256, 256);
    const [rc, rCtx] = makeCanvas(256, 256);
    const [hc, hCtx] = makeCanvas(256, 256);

    ctx.fillStyle = '#07090b';
    ctx.fillRect(0, 0, 256, 256);
    rCtx.fillStyle = 'rgb(240,240,240)';
    rCtx.fillRect(0, 0, 256, 256);
    hCtx.fillStyle = 'rgb(16,16,16)';
    hCtx.fillRect(0, 0, 256, 256);

    // Steel bearing bars (polished on top from foot traffic)
    for (let x = 0; x < 256; x += 14) {
      ctx.fillStyle = '#4e555d';
      ctx.fillRect(x, 0, 5, 256);
      ctx.fillStyle = '#68717a';
      ctx.fillRect(x + 1, 0, 3, 256);
      rCtx.fillStyle = 'rgb(104,104,104)'; // ~0.41 metallic sheen
      rCtx.fillRect(x, 0, 5, 256);
      hCtx.fillStyle = 'rgb(218,218,218)';
      hCtx.fillRect(x, 0, 5, 256);
    }
    for (let y = 0; y < 256; y += 48) {
      ctx.fillStyle = '#5c646d';
      ctx.fillRect(0, y, 256, 6);
      rCtx.fillStyle = 'rgb(112,112,112)';
      rCtx.fillRect(0, y, 256, 6);
      hCtx.fillStyle = 'rgb(235,235,235)';
      hCtx.fillRect(0, y, 256, 6);
    }
    ctx.strokeStyle = '#383e45';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 246, 246);
    hCtx.strokeStyle = 'rgb(245,245,245)';
    hCtx.lineWidth = 10;
    hCtx.strokeRect(5, 5, 246, 246);
    addGrit(ctx, 256, 256, rng, 600, 0.24, 0.1, 1.5);
    return { albedo: c, rough: rc, height: hc };
  })();

  const subwayGrate = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(subwayGratePBR.albedo, true, 1, 1),
      roughnessMap: toTexture(subwayGratePBR.rough, false, 1, 1),
      normalMap: toNormalTexture(subwayGratePBR.height, 2.8, 1, 1),
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughness: 1.0,
      metalness: 0.78,
    })
  );

  // Cast-iron NYC Manhole Cover (circular waffle tread pattern + ConEd/NYC rim)
  const manholePBR = (() => {
    const rng = createRng(215);
    const [c, ctx] = makeCanvas(256, 256);
    const [rc, rCtx] = makeCanvas(256, 256);
    const [hc, hCtx] = makeCanvas(256, 256);

    ctx.fillStyle = '#2d3136';
    ctx.fillRect(0, 0, 256, 256);
    rCtx.fillStyle = 'rgb(168,168,168)';
    rCtx.fillRect(0, 0, 256, 256);
    hCtx.fillStyle = 'rgb(90,90,90)';
    hCtx.fillRect(0, 0, 256, 256);

    // Concentric cast-iron rings
    for (const [rad, lw] of [
      [118, 10],
      [96, 6],
      [62, 5],
      [26, 4],
    ]) {
      ctx.strokeStyle = '#4c5259';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(128, 128, rad, 0, Math.PI * 2);
      ctx.stroke();

      hCtx.strokeStyle = 'rgb(220,220,220)';
      hCtx.lineWidth = lw;
      hCtx.beginPath();
      hCtx.arc(128, 128, rad, 0, Math.PI * 2);
      hCtx.stroke();

      rCtx.strokeStyle = 'rgb(108,108,108)';
      rCtx.lineWidth = lw;
      rCtx.beginPath();
      rCtx.arc(128, 128, rad, 0, Math.PI * 2);
      rCtx.stroke();
    }

    // Radial ribs & raised traction lugs
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const x1 = 128 + Math.cos(ang) * 30;
      const y1 = 128 + Math.sin(ang) * 30;
      const x2 = 128 + Math.cos(ang) * 112;
      const y2 = 128 + Math.sin(ang) * 112;
      ctx.strokeStyle = '#474d54';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      hCtx.strokeStyle = 'rgb(205,205,205)';
      hCtx.lineWidth = 4;
      hCtx.beginPath();
      hCtx.moveTo(x1, y1);
      hCtx.lineTo(x2, y2);
      hCtx.stroke();
    }

    // Vent holes
    for (const [hx, hy] of [
      [128, 80],
      [128, 176],
      [80, 128],
      [176, 128],
    ]) {
      ctx.fillStyle = '#090b0d';
      ctx.beginPath();
      ctx.arc(hx, hy, 5, 0, Math.PI * 2);
      ctx.fill();
      hCtx.fillStyle = 'rgb(10,10,10)';
      hCtx.beginPath();
      hCtx.arc(hx, hy, 5, 0, Math.PI * 2);
      hCtx.fill();
    }

    addGrit(ctx, 256, 256, rng, 700, 0.24, 0.12, 1.4);
    paintSurfaceWear(c, rc, 'rust', 216, 0.45);
    return { albedo: c, rough: rc, height: hc };
  })();

  const manholeCover = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(manholePBR.albedo, true, 1, 1, true),
      roughnessMap: toTexture(manholePBR.rough, false, 1, 1, true),
      normalMap: toNormalTexture(manholePBR.height, 2.5, 1, 1),
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 1.0,
      metalness: 0.82,
    })
  );

  // --------------------------------------------------------------------------
  // 3. Financial District Limestone & Wall St Honed Granite
  // --------------------------------------------------------------------------
  const limestonePBR = (() => {
    const rng = createRng(301);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#7c7569'; // mortar background
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(242,242,242)'; // matte mortar ~0.95
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(42,42,42)'; // recessed mortar joints
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const rows = 8;
    const cols = 4;
    const rowH = TEX_SIZE / rows;
    const colW = TEX_SIZE / cols;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (colW * 0.5);
      for (let col = -1; col <= cols; col++) {
        const x = col * colW + offset;
        const y = r * rowH;
        const v = 186 + Math.floor((rng() - 0.5) * 18);
        ctx.fillStyle = `rgb(${v + 8},${v + 2},${v - 12})`;
        ctx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);

        // Subtle beveled top highlight & bottom rain-drip shadow per ashlar block
        ctx.fillStyle = 'rgba(255,250,240,0.12)';
        ctx.fillRect(x + 3, y + 3, colW - 6, 4);
        ctx.fillStyle = 'rgba(42,38,34,0.14)';
        ctx.fillRect(x + 3, y + rowH - 8, colW - 6, 5);

        // Honed limestone roughness ~0.72-0.82
        const rv = 184 + ((rng() * 26) | 0);
        rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);

        // Raised ashlar block face in height map
        const hv = 195 + ((rng() * 20) | 0);
        hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
        hCtx.fillRect(x + 3, y + 3, colW - 6, rowH - 6);
      }
    }

    // Vertical rain streaking down facade blocks
    for (let i = 0; i < 28; i++) {
      const sx = rng() * TEX_SIZE;
      const sy = rng() * TEX_SIZE;
      const sh = 40 + rng() * 140;
      const sw = 3 + rng() * 8;
      const g = ctx.createLinearGradient(0, sy, 0, sy + sh);
      g.addColorStop(0, 'rgba(38, 35, 30, 0.16)');
      g.addColorStop(1, 'rgba(38, 35, 30, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(sx, sy, sw, sh);
    }

    addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 3000, 0.14, 0.12, 1.8);
    addGrit(hCtx, TEX_SIZE, TEX_SIZE, rng, 2000, 0.12, 0.1, 1.5);
    paintSurfaceWear(c, rc, 'stone', 302, 0.48);
    return { albedo: c, rough: rc, height: hc };
  })();

  const limestone = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(limestonePBR.albedo, true, 1, 1),
      roughnessMap: toTexture(limestonePBR.rough, false, 1, 1),
      normalMap: toNormalTexture(limestonePBR.height, 2.3, 1, 1),
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 1.0,
      metalness: 0.02,
    })
  );
  applyMaterialDetail(limestone, { detailScale: 5, normalStrength: 0.45, macroStrength: 0.14 });

  const granitePBR = (() => {
    const rng = createRng(305);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#383b40';
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(210,210,210)';
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(52,52,52)';
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const rows = 4;
    const rowH = TEX_SIZE / rows;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < 2; col++) {
        const v = 84 + Math.floor((rng() - 0.5) * 14);
        ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
        ctx.fillRect(col * 256 + 3, r * rowH + 3, 250, rowH - 6);
        // Honed/semi-polished granite ~0.38-0.48
        const rv = 98 + ((rng() * 24) | 0);
        rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.fillRect(col * 256 + 3, r * rowH + 3, 250, rowH - 6);
        hCtx.fillStyle = 'rgb(205,205,205)';
        hCtx.fillRect(col * 256 + 3, r * rowH + 3, 250, rowH - 6);
      }
    }
    // Mineral crystal fleck (quartz/mica/feldspar)
    addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 7500, 0.34, 0.3, 1.5);
    addGrit(rCtx, TEX_SIZE, TEX_SIZE, rng, 3500, 0.25, 0.2, 1.4);
    paintSurfaceWear(c, rc, 'stone', 306, 0.32);
    return { albedo: c, rough: rc, height: hc };
  })();

  const granite = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(granitePBR.albedo, true, 1, 1),
      roughnessMap: toTexture(granitePBR.rough, false, 1, 1),
      normalMap: toNormalTexture(granitePBR.height, 1.8, 1, 1),
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 1.0,
      metalness: 0.08,
    })
  );

  // --------------------------------------------------------------------------
  // 4. Tribeca / SoHo Kiln-Fired Red Brick & NYC Brownstone
  // --------------------------------------------------------------------------
  const buildBrickPBR = (
    seed: number,
    rBase: number,
    gBase: number,
    bBase: number,
    mortar: string
  ): { albedo: HTMLCanvasElement; rough: HTMLCanvasElement; height: HTMLCanvasElement } => {
    const rng = createRng(seed);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = mortar;
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(244,244,244)'; // gritty lime mortar ~0.96
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(34,34,34)'; // recessed mortar joints
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const rows = 16;
    const cols = 8;
    const rowH = TEX_SIZE / rows;
    const colW = TEX_SIZE / cols;

    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (colW * 0.5);
      for (let col = -1; col <= cols; col++) {
        const x = col * colW + offset;
        const y = r * rowH;
        const delta = Math.floor((rng() - 0.5) * 42);
        const kilnDark = rng() > 0.88 ? -28 : 0;
        const rr = Math.max(22, Math.min(235, rBase + delta + kilnDark));
        const gg = Math.max(18, Math.min(210, gBase + Math.floor((delta + kilnDark) * 0.68)));
        const bb = Math.max(16, Math.min(195, bBase + Math.floor((delta + kilnDark) * 0.55)));
        ctx.fillStyle = `rgb(${rr},${gg},${bb})`;
        ctx.fillRect(x + 2.5, y + 2.5, colW - 5, rowH - 5);

        // Kiln-fired clay roughness ~0.80-0.90
        const rv = 204 + ((rng() * 26) | 0);
        rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.fillRect(x + 2.5, y + 2.5, colW - 5, rowH - 5);

        // Individual brick height variation for authentic tactile masonry relief
        const hv = 178 + ((rng() * 44) | 0);
        hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
        hCtx.fillRect(x + 2.5, y + 2.5, colW - 5, rowH - 5);
      }
    }
    addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 3400, 0.22, 0.12, 1.8);
    addGrit(hCtx, TEX_SIZE, TEX_SIZE, rng, 2600, 0.2, 0.14, 1.6);
    paintSurfaceWear(c, rc, 'stone', seed + 9, 0.55);
    return { albedo: c, rough: rc, height: hc };
  };

  const brickRedPBR = buildBrickPBR(401, 134, 58, 44, '#8d857b');
  const brickRed = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(brickRedPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(brickRedPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(brickRedPBR.height, 2.7, 1, 1),
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 1.0,
      metalness: 0.02,
    })
  );
  applyMaterialDetail(brickRed, { detailScale: 6, normalStrength: 0.5, macroStrength: 0.18 });

  const brickBrownPBR = buildBrickPBR(402, 98, 70, 54, '#6a6158');
  const brickBrown = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(brickBrownPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(brickBrownPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(brickBrownPBR.height, 2.5, 1, 1),
      normalScale: new THREE.Vector2(0.9, 0.9),
      roughness: 1.0,
      metalness: 0.02,
    })
  );
  applyMaterialDetail(brickBrown, { detailScale: 6, normalStrength: 0.48, macroStrength: 0.18 });

  // --------------------------------------------------------------------------
  // 5. Modern Glass Curtain-Wall Facade & Breakable Architectural Window Glass
  //    True low-roughness glass panes + brushed aluminum mullions + interior depth
  // --------------------------------------------------------------------------
  const glassCurtainPBR = (() => {
    const rng = createRng(501);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [mc, mCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#1b2c3b';
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(28,28,28)'; // ~0.11 glossy coated glass
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    mCtx.fillStyle = 'rgb(148,148,148)'; // ~0.58 low-E reflective glass
    mCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(100,100,100)'; // recessed glass pane
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const cols = 4;
    const rows = 4;
    const cw = TEX_SIZE / cols;
    const rh = TEX_SIZE / rows;

    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const x = col * cw;
        const y = r * rh;
        const g = ctx.createLinearGradient(x, y, x, y + rh);
        const tint = rng() * 14;
        // Interior room depth gradient (darker floor/ceiling, subtle office light mid)
        g.addColorStop(0.0, `rgb(${26 + tint}, ${42 + tint}, ${56 + tint})`);
        g.addColorStop(0.22, `rgb(${40 + tint}, ${66 + tint}, ${84 + tint})`);
        g.addColorStop(0.75, `rgb(${22 + tint * 0.5}, ${40 + tint * 0.5}, ${54 + tint * 0.5})`);
        g.addColorStop(1.0, `rgb(${16 + tint * 0.3}, ${24 + tint * 0.3}, ${34 + tint * 0.3})`);
        ctx.fillStyle = g;
        ctx.fillRect(x + 6, y + 6, cw - 12, rh - 12);

        // Interior venetian blinds at varied drop heights
        const blindDrop = rng() > 0.42 ? (0.18 + rng() * 0.42) * (rh - 18) : 0;
        if (blindDrop > 4) {
          ctx.fillStyle = 'rgba(182, 192, 202, 0.22)';
          ctx.fillRect(x + 8, y + 8, cw - 16, blindDrop);
          ctx.strokeStyle = 'rgba(20, 30, 40, 0.28)';
          ctx.lineWidth = 1;
          for (let by = y + 11; by < y + 8 + blindDrop; by += 4) {
            ctx.beginPath();
            ctx.moveTo(x + 8, by);
            ctx.lineTo(x + cw - 8, by);
            ctx.stroke();
          }
        }

        // Subtle recessed fluorescent ceiling troffer hint in some offices
        if (rng() > 0.52) {
          ctx.fillStyle = 'rgba(232, 238, 240, 0.2)';
          ctx.fillRect(x + 18, y + 12, cw - 36, 9);
        }

        // Floor slab spandrel band at bottom of each module
        ctx.fillStyle = '#202b36';
        ctx.fillRect(x + 5, y + rh - 18, cw - 10, 14);
        rCtx.fillStyle = 'rgb(64,64,64)';
        rCtx.fillRect(x + 5, y + rh - 18, cw - 10, 14);
      }
    }

    // Anodized aluminum mullions & transoms (raised in height, brushed metal roughness ~0.38, high metalness ~0.88)
    ctx.fillStyle = '#3c454f';
    rCtx.fillStyle = 'rgb(98,98,98)';
    mCtx.fillStyle = 'rgb(225,225,225)';
    hCtx.fillStyle = 'rgb(230,230,230)';
    for (let col = 0; col <= cols; col++) {
      ctx.fillRect(col * cw - 4, 0, 8, TEX_SIZE);
      rCtx.fillRect(col * cw - 4, 0, 8, TEX_SIZE);
      mCtx.fillRect(col * cw - 4, 0, 8, TEX_SIZE);
      hCtx.fillRect(col * cw - 4, 0, 8, TEX_SIZE);
    }
    for (let r = 0; r <= rows; r++) {
      ctx.fillRect(0, r * rh - 5, TEX_SIZE, 10);
      rCtx.fillRect(0, r * rh - 5, TEX_SIZE, 10);
      mCtx.fillRect(0, r * rh - 5, TEX_SIZE, 10);
      hCtx.fillRect(0, r * rh - 5, TEX_SIZE, 10);
    }

    paintSurfaceWear(null, rc, 'glass', 502, 0.25);
    return { albedo: c, rough: rc, metal: mc, height: hc };
  })();

  const glassCurtain = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(glassCurtainPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(glassCurtainPBR.rough, false, 1, 1),
      metalnessMap: toTexture(glassCurtainPBR.metal, false, 1, 1),
      normalMap: toNormalTexture(glassCurtainPBR.height, 2.2, 1, 1),
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 1.0,
      metalness: 1.0,
      envMapIntensity: 1.35,
    })
  );

  const windowSmudgeCanvas = createSmudgeRoughnessCanvas(256, 515, 'glass');
  const windowGlass = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x9ec0d4,
      transparent: true,
      opacity: 0.34,
      roughnessMap: toTexture(windowSmudgeCanvas, false, 1, 1),
      roughness: 0.1,
      metalness: 0.22,
      envMapIntensity: 1.6,
      side: THREE.DoubleSide,
    })
  );

  // --------------------------------------------------------------------------
  // 6. Structural Concrete, Jersey Barriers, Drywall, Veined Marble, Hardwood, Subway Tile
  // --------------------------------------------------------------------------
  const concretePBR = (() => {
    const rng = createRng(601);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#7e8182';
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(226,226,226)'; // ~0.88
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(138,138,138)';
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    // Formwork seams
    for (let y = 0; y < TEX_SIZE; y += 128) {
      ctx.strokeStyle = 'rgba(48, 50, 52, 0.42)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(TEX_SIZE, y);
      ctx.stroke();

      hCtx.strokeStyle = 'rgb(64,64,64)';
      hCtx.lineWidth = 3;
      hCtx.beginPath();
      hCtx.moveTo(0, y);
      hCtx.lineTo(TEX_SIZE, y);
      hCtx.stroke();
    }
    // Recessed tie-rod cone holes
    for (let y = 64; y < TEX_SIZE; y += 128) {
      for (let x = 64; x < TEX_SIZE; x += 128) {
        ctx.fillStyle = 'rgba(34, 36, 38, 0.62)';
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();

        hCtx.fillStyle = 'rgb(24,24,24)';
        hCtx.beginPath();
        hCtx.arc(x, y, 5, 0, Math.PI * 2);
        hCtx.fill();
      }
    }
    addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 4600, 0.22, 0.16, 2.0);
    addGrit(hCtx, TEX_SIZE, TEX_SIZE, rng, 3400, 0.18, 0.14, 1.8);
    paintSurfaceWear(c, rc, 'concrete', 602, 0.55);
    return { albedo: c, rough: rc, height: hc };
  })();

  const concrete = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(concretePBR.albedo, true, 1, 1),
      roughnessMap: toTexture(concretePBR.rough, false, 1, 1),
      normalMap: toNormalTexture(concretePBR.height, 2.0, 1, 1),
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 1.0,
      metalness: 0.03,
    })
  );
  applyMaterialDetail(concrete, { detailScale: 6, normalStrength: 0.45, macroStrength: 0.16 });

  const concreteBarrier = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(concretePBR.albedo, true, 1, 1),
      roughnessMap: toTexture(concretePBR.rough, false, 1, 1),
      normalMap: toNormalTexture(concretePBR.height, 2.0, 1, 1),
      normalScale: new THREE.Vector2(0.75, 0.75),
      color: 0xbdbbb2,
      roughness: 1.0,
      metalness: 0.02,
    })
  );

  const buildDrywallPBR = (
    seed: number,
    hex: string
  ): { albedo: HTMLCanvasElement; rough: HTMLCanvasElement; height: HTMLCanvasElement } => {
    const rng = createRng(seed);
    const [c, ctx] = makeCanvas(256, 256);
    const [rc, rCtx] = makeCanvas(256, 256);
    const [hc, hCtx] = makeCanvas(256, 256);

    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, 256, 256);
    rCtx.fillStyle = 'rgb(228,228,228)'; // matte eggshell paint ~0.89
    rCtx.fillRect(0, 0, 256, 256);
    hCtx.fillStyle = 'rgb(128,128,128)';
    hCtx.fillRect(0, 0, 256, 256);

    addGrit(ctx, 256, 256, rng, 2000, 0.06, 0.06, 1.5);
    addGrit(hCtx, 256, 256, rng, 2400, 0.14, 0.14, 1.4); // roller stipple
    // Baseboard scuff & subtle shadow
    const g = ctx.createLinearGradient(0, 210, 0, 256);
    g.addColorStop(0, 'rgba(30,28,26,0)');
    g.addColorStop(1, 'rgba(30,28,26,0.16)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 210, 256, 46);
    paintSurfaceWear(c, rc, 'paint', seed + 5, 0.3);
    return { albedo: c, rough: rc, height: hc };
  };

  const drywallPBR = buildDrywallPBR(701, '#d6d1c6');
  const drywall = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(drywallPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(drywallPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(drywallPBR.height, 0.85, 1, 1),
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: 1.0,
      metalness: 0.0,
    })
  );

  const drywallOfficePBR = buildDrywallPBR(702, '#bcc4cb');
  const drywallOffice = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(drywallOfficePBR.albedo, true, 1, 1),
      roughnessMap: toTexture(drywallOfficePBR.rough, false, 1, 1),
      normalMap: toNormalTexture(drywallOfficePBR.height, 0.85, 1, 1),
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: 1.0,
      metalness: 0.01,
    })
  );

  // Worn Oak Hardwood Planks
  const hardwoodPBR = (() => {
    const rng = createRng(710);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#5c3f26';
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(215,215,215)';
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(52,52,52)';
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const planks = 12;
    const ph = TEX_SIZE / planks;
    for (let i = 0; i < planks; i++) {
      const y = i * ph;
      const shade = Math.floor((rng() - 0.5) * 28);
      ctx.fillStyle = `rgb(${122 + shade},${84 + Math.floor(shade * 0.7)},${50 + Math.floor(shade * 0.5)})`;
      ctx.fillRect(0, y + 1.5, TEX_SIZE, ph - 3);

      // Satin-to-worn hardwood roughness ~0.44-0.64
      const rv = 114 + ((rng() * 48) | 0);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(0, y + 1.5, TEX_SIZE, ph - 3);

      hCtx.fillStyle = `rgb(${182 + ((rng() * 18) | 0)},${182 + ((rng() * 18) | 0)},${182 + ((rng() * 18) | 0)})`;
      hCtx.fillRect(0, y + 1.5, TEX_SIZE, ph - 3);

      // Fine longitudinal wood grain streaks
      for (let g = 0; g < 16; g++) {
        const gy = y + 2 + rng() * (ph - 4);
        ctx.strokeStyle = rng() > 0.5 ? 'rgba(42,24,10,0.16)' : 'rgba(178,136,92,0.1)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(TEX_SIZE, gy + (rng() - 0.5) * 3);
        ctx.stroke();
      }

      // Staggered plank butt-joint
      const jointX = ((i * 173 + 64) % (TEX_SIZE - 40)) + 20;
      ctx.fillStyle = 'rgba(28, 16, 8, 0.7)';
      ctx.fillRect(jointX, y, 2, ph);
      hCtx.fillStyle = 'rgb(44,44,44)';
      hCtx.fillRect(jointX, y, 2, ph);
    }
    paintSurfaceWear(c, rc, 'wood', 711, 0.45);
    return { albedo: c, rough: rc, height: hc };
  })();

  const hardwood = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(hardwoodPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(hardwoodPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(hardwoodPBR.height, 1.8, 1, 1),
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughness: 1.0,
      metalness: 0.02,
    })
  );

  // Veined Marble Lobby Floor Tiles
  const tileFloorPBR = (() => {
    const rng = createRng(720);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#7e7c76'; // grout
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(225,225,225)'; // matte grout
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(64,64,64)'; // recessed grout
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const grid = 4;
    const cell = TEX_SIZE / grid;
    for (let y = 0; y < grid; y++) {
      for (let x = 0; x < grid; x++) {
        const checker = (x + y) % 2 === 0;
        const v = (checker ? 210 : 184) + Math.floor((rng() - 0.5) * 10);
        const px = x * cell + 2;
        const py = y * cell + 2;
        ctx.fillStyle = `rgb(${v},${v - 2},${v - 6})`;
        ctx.fillRect(px, py, cell - 4, cell - 4);

        // Polished marble slab roughness ~0.20-0.28
        const rv = 52 + ((rng() * 20) | 0);
        rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.fillRect(px, py, cell - 4, cell - 4);

        hCtx.fillStyle = 'rgb(212,212,212)';
        hCtx.fillRect(px, py, cell - 4, cell - 4);

        // Organic marble veining
        ctx.save();
        ctx.beginPath();
        ctx.rect(px, py, cell - 4, cell - 4);
        ctx.clip();
        for (let vein = 0; vein < 3; vein++) {
          ctx.beginPath();
          let vx = px + rng() * cell;
          let vy = py;
          ctx.moveTo(vx, vy);
          for (let s = 0; s < 5; s++) {
            vx += (rng() - 0.35) * 32;
            vy += cell * 0.25;
            ctx.lineTo(vx, vy);
          }
          ctx.strokeStyle = `rgba(118, 116, 112, ${(0.12 + rng() * 0.14).toFixed(3)})`;
          ctx.lineWidth = 1.2 + rng() * 2.0;
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    paintSurfaceWear(c, rc, 'tile', 721, 0.3);
    return { albedo: c, rough: rc, height: hc };
  })();

  const tileFloor = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(tileFloorPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(tileFloorPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(tileFloorPBR.height, 1.4, 1, 1),
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 1.0,
      metalness: 0.04,
      envMapIntensity: 1.2,
    })
  );

  // Glossy NYC Ceramic Subway Tile with Green Mosaic Trim Band
  const subwayTilePBR = (() => {
    const rng = createRng(730);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#8b9094';
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(230,230,230)'; // matte grout
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(52,52,52)';
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const rows = 16;
    const cols = 8;
    const rh = TEX_SIZE / rows;
    const cw = TEX_SIZE / cols;
    for (let r = 0; r < rows; r++) {
      const isBand = r === 3 || r === 4;
      const off = (r % 2) * (cw * 0.5);
      for (let col = -1; col <= cols; col++) {
        const tx = col * cw + off + 2;
        const ty = r * rh + 2;
        const v = 226 + Math.floor((rng() - 0.5) * 10);
        ctx.fillStyle = isBand ? '#1b5a38' : `rgb(${v},${v},${v - 4})`;
        ctx.fillRect(tx, ty, cw - 4, rh - 4);

        // Glazed ceramic tile roughness ~0.16-0.22
        const rv = 42 + ((rng() * 14) | 0);
        rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.fillRect(tx, ty, cw - 4, rh - 4);

        hCtx.fillStyle = 'rgb(218,218,218)';
        hCtx.fillRect(tx, ty, cw - 4, rh - 4);
      }
    }
    addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 700, 0.12, 0.05, 1.4);
    paintSurfaceWear(c, rc, 'tile', 731, 0.35);
    return { albedo: c, rough: rc, height: hc };
  })();

  const subwayTile = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(subwayTilePBR.albedo, true, 1, 1),
      roughnessMap: toTexture(subwayTilePBR.rough, false, 1, 1),
      normalMap: toNormalTexture(subwayTilePBR.height, 2.0, 1, 1),
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 1.0,
      metalness: 0.05,
      envMapIntensity: 1.15,
    })
  );

  // Built-up Tar & Gravel Roof Membrane
  const roofTarPBR = (() => {
    const rng = createRng(740);
    const [c, ctx] = makeCanvas();
    const [rc, rCtx] = makeCanvas();
    const [hc, hCtx] = makeCanvas();

    ctx.fillStyle = '#36393d';
    ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    rCtx.fillStyle = 'rgb(236,236,236)';
    rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    hCtx.fillStyle = 'rgb(128,128,128)';
    hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    for (let x = 0; x < TEX_SIZE; x += 128) {
      ctx.strokeStyle = 'rgba(18, 20, 22, 0.65)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, TEX_SIZE);
      ctx.stroke();

      // Glossy tar-sealed lap seam (~0.42 roughness)
      rCtx.strokeStyle = 'rgb(108,108,108)';
      rCtx.lineWidth = 8;
      rCtx.beginPath();
      rCtx.moveTo(x, 0);
      rCtx.lineTo(x, TEX_SIZE);
      rCtx.stroke();

      hCtx.strokeStyle = 'rgb(175,175,175)';
      hCtx.lineWidth = 5;
      hCtx.beginPath();
      hCtx.moveTo(x, 0);
      hCtx.lineTo(x, TEX_SIZE);
      hCtx.stroke();
    }
    addGrit(ctx, TEX_SIZE, TEX_SIZE, rng, 5200, 0.28, 0.18, 2.2);
    addGrit(hCtx, TEX_SIZE, TEX_SIZE, rng, 4200, 0.24, 0.22, 2.0);
    return { albedo: c, rough: rc, height: hc };
  })();

  const roofTar = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(roofTarPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(roofTarPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(roofTarPBR.height, 1.9, 1, 1),
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness: 1.0,
      metalness: 0.04,
    })
  );

  // Brushed Architectural Steel & Cast Iron
  const steelPBR = (() => {
    const rng = createRng(750);
    const [c, ctx] = makeCanvas(256, 256);
    const [rc, rCtx] = makeCanvas(256, 256);
    const [hc, hCtx] = makeCanvas(256, 256);

    ctx.fillStyle = '#424951';
    ctx.fillRect(0, 0, 256, 256);
    rCtx.fillStyle = 'rgb(112,112,112)'; // ~0.44 brushed steel
    rCtx.fillRect(0, 0, 256, 256);
    hCtx.fillStyle = 'rgb(128,128,128)';
    hCtx.fillRect(0, 0, 256, 256);

    for (let y = 0; y < 256; y += 2) {
      const a = (0.04 + rng() * 0.08).toFixed(3);
      ctx.strokeStyle = rng() > 0.5 ? `rgba(210,220,230,${a})` : `rgba(18,22,26,${a})`;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();

      const rv = 95 + ((rng() * 38) | 0);
      rCtx.strokeStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.beginPath();
      rCtx.moveTo(0, y);
      rCtx.lineTo(256, y);
      rCtx.stroke();

      const hv = 112 + ((rng() * 32) | 0);
      hCtx.strokeStyle = `rgb(${hv},${hv},${hv})`;
      hCtx.beginPath();
      hCtx.moveTo(0, y);
      hCtx.lineTo(256, y);
      hCtx.stroke();
    }
    paintSurfaceWear(c, rc, 'metal', 751, 0.4);
    return { albedo: c, rough: rc, height: hc };
  })();

  const steel = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(steelPBR.albedo, true, 1, 1),
      roughnessMap: toTexture(steelPBR.rough, false, 1, 1),
      normalMap: toNormalTexture(steelPBR.height, 1.1, 1, 1),
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 1.0,
      metalness: 0.84,
      envMapIntensity: 1.15,
    })
  );

  const castIron = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x24292e,
      roughnessMap: toTexture(steelPBR.rough, false, 1, 1),
      roughness: 1.25,
      metalness: 0.74,
      envMapIntensity: 0.95,
    })
  );

  const brass = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xc29b48,
      roughnessMap: toTexture(steelPBR.rough, false, 1, 1),
      roughness: 0.72,
      metalness: 0.88,
      envMapIntensity: 1.2,
    })
  );

  const chromeTrim = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8dee4,
      roughness: 0.14,
      metalness: 0.95,
      envMapIntensity: 1.4,
    })
  );

  const tireRubberPBR = (() => {
    const [hc, hCtx] = makeCanvas(128, 128);
    hCtx.fillStyle = 'rgb(110,110,110)';
    hCtx.fillRect(0, 0, 128, 128);
    hCtx.fillStyle = 'rgb(200,200,200)';
    for (let y = 0; y < 128; y += 16) {
      hCtx.fillRect(10, y, 44, 9);
      hCtx.fillRect(74, y + 8, 44, 9);
    }
    return hc;
  })();

  const tireRubber = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1c1f,
      normalMap: toNormalTexture(tireRubberPBR, 1.8, 2, 1),
      normalScale: new THREE.Vector2(0.6, 0.6),
      roughness: 0.86,
      metalness: 0.03,
    })
  );

  const hydrantRed = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xa6211c,
      roughness: 0.42,
      metalness: 0.32,
      envMapIntensity: 1.0,
    })
  );

  const scaffoldingGreen = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e4a32,
      roughness: 0.56,
      metalness: 0.42,
    })
  );

  const trafficYellow = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xd49b1a,
      roughness: 0.44,
      metalness: 0.35,
    })
  );

  // --------------------------------------------------------------------------
  // 7. NYC Yellow Cab, NYPD Cruiser, Civilian Sedans, Sandbags, Crates, Rubble
  // --------------------------------------------------------------------------
  const yellowCabCanvas = (() => {
    const [c, ctx] = makeCanvas(256, 256);
    ctx.fillStyle = '#e6ae12';
    ctx.fillRect(0, 0, 256, 256);
    // Subtle lower-body road splash grime
    const grime = ctx.createLinearGradient(0, 196, 0, 256);
    grime.addColorStop(0, 'rgba(30,28,24,0)');
    grime.addColorStop(1, 'rgba(30,28,24,0.28)');
    ctx.fillStyle = grime;
    ctx.fillRect(0, 196, 256, 60);
    // Classic NYC checker stripe band
    const sq = 16;
    for (let x = 0; x < 256; x += sq) {
      ctx.fillStyle = (x / sq) % 2 === 0 ? '#181818' : '#f4f4f0';
      ctx.fillRect(x, 122, sq, sq);
      ctx.fillStyle = (x / sq) % 2 === 0 ? '#f4f4f0' : '#181818';
      ctx.fillRect(x, 138, sq, sq);
    }
    ctx.fillStyle = '#141414';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('NYC TAXI', 128, 96);
    return c;
  })();

  const carPaintRough = toTexture(createSmudgeRoughnessCanvas(256, 770, 'paint'), false, 1, 1);

  const yellowCab = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(yellowCabCanvas, true, 1, 1),
      roughnessMap: carPaintRough,
      roughness: 0.32,
      metalness: 0.48,
      envMapIntensity: 1.35,
    })
  );

  const nypdCanvas = (() => {
    const [c, ctx] = makeCanvas(256, 256);
    ctx.fillStyle = '#e7ecef';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#154b8a';
    ctx.fillRect(0, 112, 256, 38);
    ctx.fillStyle = '#e7ecef';
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('NYPD', 128, 141);
    ctx.fillStyle = '#154b8a';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('COURTESY • PROFESSIONALISM', 128, 174);
    const grime = ctx.createLinearGradient(0, 200, 0, 256);
    grime.addColorStop(0, 'rgba(30,28,24,0)');
    grime.addColorStop(1, 'rgba(30,28,24,0.22)');
    ctx.fillStyle = grime;
    ctx.fillRect(0, 200, 256, 56);
    return c;
  })();

  const nypdCruiser = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(nypdCanvas, true, 1, 1),
      roughnessMap: carPaintRough,
      roughness: 0.3,
      metalness: 0.5,
      envMapIntensity: 1.35,
    })
  );

  const civilianCarDark = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x222831,
      roughnessMap: carPaintRough,
      roughness: 0.28,
      metalness: 0.6,
      envMapIntensity: 1.4,
    })
  );

  const civilianCarSilver = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x9ca4ac,
      roughnessMap: carPaintRough,
      roughness: 0.28,
      metalness: 0.66,
      envMapIntensity: 1.4,
    })
  );

  const sandbagPBR = (() => {
    const rng = createRng(801);
    const [c, ctx] = makeCanvas(256, 256);
    const [hc, hCtx] = makeCanvas(256, 256);
    ctx.fillStyle = '#8b7d62';
    ctx.fillRect(0, 0, 256, 256);
    hCtx.fillStyle = 'rgb(128,128,128)';
    hCtx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(54, 46, 34, 0.34)';
    ctx.lineWidth = 2;
    hCtx.strokeStyle = 'rgb(96,96,96)';
    hCtx.lineWidth = 2;
    for (let i = 0; i < 256; i += 8) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();

      hCtx.beginPath();
      hCtx.moveTo(i, 0);
      hCtx.lineTo(i, 256);
      hCtx.moveTo(0, i);
      hCtx.lineTo(256, i);
      hCtx.stroke();
    }
    addGrit(ctx, 256, 256, rng, 1400, 0.2, 0.12, 1.8);
    return { albedo: c, height: hc };
  })();

  const sandbag = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(sandbagPBR.albedo, true, 1, 1),
      normalMap: toNormalTexture(sandbagPBR.height, 1.5, 1, 1),
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 0.96,
      metalness: 0.0,
    })
  );

  const woodCratePBR = (() => {
    const rng = createRng(810);
    const [c, ctx] = makeCanvas(256, 256);
    const [hc, hCtx] = makeCanvas(256, 256);
    ctx.fillStyle = '#8a6c47';
    ctx.fillRect(0, 0, 256, 256);
    hCtx.fillStyle = 'rgb(115,115,115)';
    hCtx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = '#533e25';
    ctx.lineWidth = 12;
    ctx.strokeRect(6, 6, 244, 244);
    hCtx.strokeStyle = 'rgb(210,210,210)';
    hCtx.lineWidth = 12;
    hCtx.strokeRect(6, 6, 244, 244);

    ctx.lineWidth = 7;
    hCtx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(12, 12);
    ctx.lineTo(244, 244);
    ctx.moveTo(244, 12);
    ctx.lineTo(12, 244);
    ctx.stroke();

    hCtx.beginPath();
    hCtx.moveTo(12, 12);
    hCtx.lineTo(244, 244);
    hCtx.moveTo(244, 12);
    hCtx.lineTo(12, 244);
    hCtx.stroke();
    addGrit(ctx, 256, 256, rng, 1100, 0.18, 0.1, 1.6);
    return { albedo: c, height: hc };
  })();

  const woodCrate = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(woodCratePBR.albedo, true, 1, 1),
      normalMap: toNormalTexture(woodCratePBR.height, 1.8, 1, 1),
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughness: 0.85,
      metalness: 0.03,
    })
  );

  const rubbleCanvas = (() => {
    const rng = createRng(820);
    const [c, ctx] = makeCanvas(256, 256);
    ctx.fillStyle = '#686662';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 160; i++) {
      const x = rng() * 256;
      const y = rng() * 256;
      const w = 6 + rng() * 18;
      const h = 6 + rng() * 16;
      const brick = rng() > 0.72;
      ctx.fillStyle = brick
        ? `rgb(${110 + Math.floor(rng() * 35)},${58 + Math.floor(rng() * 20)},${44 + Math.floor(rng() * 18)})`
        : `rgb(${82 + Math.floor(rng() * 55)},${82 + Math.floor(rng() * 55)},${80 + Math.floor(rng() * 55)})`;
      ctx.fillRect(x, y, w, h);
    }
    addGrit(ctx, 256, 256, rng, 2000, 0.35, 0.2, 2.0);
    return c;
  })();

  const rubble = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(rubbleCanvas, true, 1, 1),
      normalMap: toNormalTexture(rubbleCanvas, 2.4, 1, 1),
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.95,
      metalness: 0.03,
    })
  );

  const foliage = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b5835,
      roughness: 0.88,
      metalness: 0.0,
    })
  );

  const treeBark = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b3b2e,
      roughness: 0.94,
      metalness: 0.0,
    })
  );

  const waterHeightCanvas = (() => {
    const rng = createRng(860);
    const [hc, hCtx] = makeCanvas(256, 256);
    hCtx.fillStyle = 'rgb(128,128,128)';
    hCtx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 120; i++) {
      const x = rng() * 256;
      const y = rng() * 256;
      const rx = 14 + rng() * 34;
      const ry = 3 + rng() * 7;
      const g = hCtx.createRadialGradient(x, y, 1, x, y, rx);
      const v = rng() > 0.5 ? 190 : 70;
      g.addColorStop(0, `rgba(${v},${v},${v},0.4)`);
      g.addColorStop(1, 'rgba(128,128,128,0)');
      hCtx.save();
      hCtx.translate(x, y);
      hCtx.scale(1, ry / rx);
      hCtx.fillStyle = g;
      hCtx.beginPath();
      hCtx.arc(0, 0, rx, 0, Math.PI * 2);
      hCtx.fill();
      hCtx.restore();
    }
    return hc;
  })();

  const riverWater = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x162936,
      normalMap: toNormalTexture(waterHeightCanvas, 1.4, 18, 56),
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.14,
      metalness: 0.48,
      envMapIntensity: 1.45,
    })
  );

  // --------------------------------------------------------------------------
  // 8. Distant Manhattan Skyline Facades
  // --------------------------------------------------------------------------
  const skylineCanvas = (() => {
    const rng = createRng(901);
    const [c, ctx] = makeCanvas(256, 512);
    ctx.fillStyle = '#242b34';
    ctx.fillRect(0, 0, 256, 512);
    for (let y = 8; y < 504; y += 14) {
      for (let x = 8; x < 248; x += 14) {
        const lit = rng();
        if (lit > 0.74) {
          ctx.fillStyle = lit > 0.9 ? '#e8d8b0' : '#7b95ab';
        } else {
          ctx.fillStyle = '#181e26';
        }
        ctx.fillRect(x, y, 8, 9);
      }
    }
    return c;
  })();

  const skylineTower = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(skylineCanvas, true, 1, 2),
      roughness: 0.52,
      metalness: 0.35,
    })
  );

  const skylineGlass = registerMat(
    new THREE.MeshStandardMaterial({
      map: toTexture(skylineCanvas, true, 1, 2),
      color: 0x8fb0cc,
      roughness: 0.18,
      metalness: 0.72,
      envMapIntensity: 1.35,
    })
  );

  // --------------------------------------------------------------------------
  // 9. Procedural NYC Street / Subway / Storefront Signage Factory
  // --------------------------------------------------------------------------
  const createSignMaterial = (
    title: string,
    subtitle: string,
    style: NYCSignStyle
  ): THREE.MeshStandardMaterial => {
    const [c, ctx] = makeCanvas(512, 160);

    const palettes: Record<NYCSignStyle, { bg: string; border: string; fg: string; sub: string; emissive: number }> = {
      street: { bg: '#0c4f2e', border: '#e8ece8', fg: '#f4f7f4', sub: '#bfe2cc', emissive: 0x051f12 },
      subway: { bg: '#111418', border: '#e6e8ec', fg: '#ffffff', sub: '#f2b824', emissive: 0x101318 },
      bank: { bg: '#1c242c', border: '#c9a654', fg: '#f0dfad', sub: '#c9a654', emissive: 0x0e0c06 },
      bodega: { bg: '#1c3e8a', border: '#f4c528', fg: '#ffdf38', sub: '#ffffff', emissive: 0x142240 },
      diner: { bg: '#7a1922', border: '#f6d57a', fg: '#fff3d4', sub: '#f6c542', emissive: 0x26080a },
      garage: { bg: '#20262e', border: '#e2a21e', fg: '#f4b828', sub: '#d8dee6', emissive: 0x14120a },
    };

    const p = palettes[style];
    ctx.fillStyle = p.bg;
    ctx.fillRect(0, 0, 512, 160);

    ctx.strokeStyle = p.border;
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 496, 144);

    if (style === 'subway') {
      const lines: Array<[string, string]> = [
        ['A', '#2850ad'],
        ['C', '#2850ad'],
        ['2', '#ee352e'],
        ['4', '#00933c'],
        ['J', '#996633'],
      ];
      lines.forEach(([label, color], idx) => {
        const cx = 136 + idx * 58;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(cx, 114, 18, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 22px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, 115);
      });
    }

    ctx.fillStyle = p.fg;
    ctx.font = title.length > 14 ? '800 42px sans-serif' : '800 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, 256, style === 'subway' ? 56 : 64);

    if (subtitle && style !== 'subway') {
      ctx.fillStyle = p.sub;
      ctx.font = '700 22px monospace';
      ctx.fillText(subtitle, 256, 118);
    }

    const tex = toTexture(c, true, 1, 1, true);
    return registerMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissive: p.emissive,
        emissiveMap: tex,
        emissiveIntensity: 0.42,
        roughness: 0.36,
        metalness: 0.16,
      })
    );
  };

  return {
    asphalt,
    asphaltDoubleYellow,
    crosswalk,
    sidewalk,
    subwayGrate,
    manholeCover,
    limestone,
    granite,
    brickRed,
    brickBrown,
    glassCurtain,
    windowGlass,
    concrete,
    concreteBarrier,
    drywall,
    drywallOffice,
    hardwood,
    tileFloor,
    subwayTile,
    roofTar,
    steel,
    castIron,
    brass,
    chromeTrim,
    tireRubber,
    hydrantRed,
    scaffoldingGreen,
    trafficYellow,
    yellowCab,
    nypdCruiser,
    civilianCarDark,
    civilianCarSilver,
    sandbag,
    woodCrate,
    rubble,
    foliage,
    treeBark,
    riverWater,
    skylineTower,
    skylineGlass,
    createSignMaterial,
    dispose(): void {
      for (const tex of textures) tex.dispose();
      for (const mat of materials) mat.dispose();
      textures.length = 0;
      materials.length = 0;
      releaseMaterialDetail();
    },
  };
}
