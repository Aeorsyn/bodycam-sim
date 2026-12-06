import * as THREE from 'three';
import {
  acquireMaterialDetail,
  applyMaterialDetail,
  createSmudgeRoughnessCanvas,
  paintSurfaceWear,
  releaseMaterialDetail,
  type WearKind,
} from './MaterialDetail';

export interface CityMaterialLibrary {
  cityAsphalt: THREE.MeshStandardMaterial;
  citySidewalk: THREE.MeshStandardMaterial;
  bankLimestone: THREE.MeshStandardMaterial;
  bankMarble: THREE.MeshStandardMaterial;
  bodegaBrick: THREE.MeshStandardMaterial;
  prisonConcrete: THREE.MeshStandardMaterial;
  prisonBars: THREE.MeshStandardMaterial;
  storefrontGlass: THREE.MeshStandardMaterial;
  commercialFacade: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  steelTarget: THREE.MeshStandardMaterial;
  interiorFloor: THREE.MeshStandardMaterial;
  woodBoard: THREE.MeshStandardMaterial;
  brassTrim: THREE.MeshStandardMaterial;
  policeCarPaint: THREE.MeshStandardMaterial;
  carPaintDark: THREE.MeshStandardMaterial;
  carPaintSilver: THREE.MeshStandardMaterial;
  vanPaint: THREE.MeshStandardMaterial;
  mahoganyWood: THREE.MeshStandardMaterial;
  velvetFabric: THREE.MeshStandardMaterial;
  ceramicPorcelain: THREE.MeshStandardMaterial;
  wetPuddle: THREE.MeshStandardMaterial;
  corkBoard: THREE.MeshStandardMaterial;
  rugPersian: THREE.MeshStandardMaterial;
  nycBrownstone: THREE.MeshStandardMaterial;
  castIronFacade: THREE.MeshStandardMaterial;
  terracottaTrim: THREE.MeshStandardMaterial;
  yellowCabPaint: THREE.MeshStandardMaterial;
  dispose: () => void;
}

const HERO_SIZE = 1024;
const ACCENT_SIZE = 512;
const NOISE_SIZE = 512;

/** Deterministic fast PRNG (Mulberry32) */
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a tileable 2D multi-octave value-noise canvas at 512x512.
 * All octave frequencies are powers of two so wrap-around uses bitmasks.
 */
function createTileableNoiseCanvas(
  seed: number,
  octaves: Array<{ freq: number; amp: number }>,
  baseGray = 128,
  contrast = 1.0
): HTMLCanvasElement {
  const size = NOISE_SIZE;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  const rng = createRng(seed);
  const grids = octaves.map(({ freq }) => {
    const g = new Float32Array(freq * freq);
    for (let i = 0; i < g.length; i++) g[i] = rng();
    return g;
  });

  let ampSum = 0;
  for (const o of octaves) ampSum += o.amp;
  const invAmpSum = ampSum > 0 ? 1 / ampSum : 1;
  const invSize = 1 / size;

  const freqs = octaves.map((o) => o.freq);
  const masks = octaves.map((o) => o.freq - 1);
  const amps = octaves.map((o) => o.amp);
  const octCount = octaves.length;

  for (let y = 0; y < size; y++) {
    const ny = y * invSize;
    const rowOffset = y * size;
    for (let x = 0; x < size; x++) {
      const nx = x * invSize;
      let val = 0;

      for (let oi = 0; oi < octCount; oi++) {
        const freq = freqs[oi];
        const mask = masks[oi];
        const grid = grids[oi];

        const gx = nx * freq;
        const gy = ny * freq;
        const x0i = gx | 0;
        const y0i = gy | 0;
        const x0 = x0i & mask;
        const y0 = y0i & mask;
        const x1 = (x0 + 1) & mask;
        const y1 = (y0 + 1) & mask;
        const fx = gx - x0i;
        const fy = gy - y0i;
        const ux = fx * fx * (3 - 2 * fx);
        const uy = fy * fy * (3 - 2 * fy);

        const row0 = y0 * freq;
        const row1 = y1 * freq;
        const v00 = grid[row0 + x0];
        const v10 = grid[row0 + x1];
        const v01 = grid[row1 + x0];
        const v11 = grid[row1 + x1];

        const top = v00 + (v10 - v00) * ux;
        const bot = v01 + (v11 - v01) * ux;
        val += (top + (bot - top) * uy) * amps[oi];
      }

      const norm = val * invAmpSum - 0.5;
      let c = (baseGray + norm * 255 * contrast + 0.5) | 0;
      if (c < 0) c = 0;
      else if (c > 255) c = 255;
      const idx = (rowOffset + x) << 2;
      data[idx] = c;
      data[idx + 1] = c;
      data[idx + 2] = c;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function drawWrappedBlob(
  ctx: CanvasRenderingContext2D,
  size: number,
  x: number,
  y: number,
  rx: number,
  ry: number,
  colorInner: string,
  colorOuter: string
): void {
  const offsets = [-size, 0, size];
  for (const ox of offsets) {
    for (const oy of offsets) {
      const cx = x + ox;
      const cy = y + oy;
      if (cx + rx < 0 || cx - rx > size || cy + ry < 0 || cy - ry > size) continue;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      const grad = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
      grad.addColorStop(0, colorInner);
      grad.addColorStop(1, colorOuter);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

function addSpeckleGrit(
  ctx: CanvasRenderingContext2D,
  size: number,
  rng: () => number,
  count: number,
  darkAlpha: number,
  lightAlpha: number,
  maxRadius = 2.2
): void {
  for (let i = 0; i < count; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 0.7 + rng() * maxRadius;
    const dark = rng() > 0.44;
    ctx.fillStyle = dark
      ? `rgba(14, 15, 18, ${(rng() * darkAlpha).toFixed(3)})`
      : `rgba(218, 218, 212, ${(rng() * lightAlpha).toFixed(3)})`;
    ctx.fillRect(x, y, r, r);
  }
}

export function createCityMaterialLibrary(): CityMaterialLibrary {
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
    repeatY = 1
  ): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 16;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.channel = 0;
    tex.needsUpdate = true;
    return registerTex(tex);
  };

  /** Seamless 3x3 Scharr gradient heightfield -> tangent-space normalMap */
  const heightToNormalTexture = (
    heightCanvas: HTMLCanvasElement,
    strength = 2.4,
    repeatX = 1,
    repeatY = 1
  ): THREE.CanvasTexture => {
    const w = heightCanvas.width;
    const h = heightCanvas.height;
    const src = heightCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const outCtx = outCanvas.getContext('2d')!;
    const outImg = outCtx.createImageData(w, h);
    const dst = outImg.data;

    const wMask = w - 1;
    const hMask = h - 1;
    const scale = strength / (32 * 255);

    for (let y = 0; y < h; y++) {
      const ym = ((y - 1) & hMask) * w;
      const y0 = y * w;
      const yp = ((y + 1) & hMask) * w;

      for (let x = 0; x < w; x++) {
        const xm = (x - 1) & wMask;
        const xp = (x + 1) & wMask;

        const tl = src[(ym + xm) << 2];
        const tc = src[(ym + x) << 2];
        const tr = src[(ym + xp) << 2];
        const ml = src[(y0 + xm) << 2];
        const mr = src[(y0 + xp) << 2];
        const bl = src[(yp + xm) << 2];
        const bc = src[(yp + x) << 2];
        const br = src[(yp + xp) << 2];

        const gx = (3 * (tr - tl) + 10 * (mr - ml) + 3 * (br - bl)) * scale;
        const gy = (3 * (bl - tl) + 10 * (bc - tc) + 3 * (br - tr)) * scale;

        const nx = -gx;
        const ny = gy;
        const nz = 1.0;
        const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);

        const idx = (y0 + x) << 2;
        dst[idx] = Math.max(0, Math.min(255, ((nx * invLen * 0.5 + 0.5) * 255 + 0.5) | 0));
        dst[idx + 1] = Math.max(0, Math.min(255, ((ny * invLen * 0.5 + 0.5) * 255 + 0.5) | 0));
        dst[idx + 2] = Math.max(0, Math.min(255, ((nz * invLen * 0.5 + 0.5) * 255 + 0.5) | 0));
        dst[idx + 3] = 255;
      }
    }

    outCtx.putImageData(outImg, 0, 0);
    return toTexture(outCanvas, false, repeatX, repeatY);
  };

  /** Seamless multi-radius cavity AO map from heightfield */
  const heightToAOTexture = (
    heightCanvas: HTMLCanvasElement,
    strength = 1.5,
    repeatX = 1,
    repeatY = 1
  ): THREE.CanvasTexture => {
    const w = heightCanvas.width;
    const h = heightCanvas.height;
    const src = heightCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const outCtx = outCanvas.getContext('2d')!;
    const outImg = outCtx.createImageData(w, h);
    const dst = outImg.data;

    const wMask = w - 1;
    const hMask = h - 1;

    for (let y = 0; y < h; y++) {
      const y0 = y * w;
      const ym2 = ((y - 2) & hMask) * w;
      const yp2 = ((y + 2) & hMask) * w;
      const ym6 = ((y - 6) & hMask) * w;
      const yp6 = ((y + 6) & hMask) * w;

      for (let x = 0; x < w; x++) {
        const c = src[(y0 + x) << 2];
        const xm2 = (x - 2) & wMask;
        const xp2 = (x + 2) & wMask;
        const xm6 = (x - 6) & wMask;
        const xp6 = (x + 6) & wMask;

        const nearAvg =
          (src[(ym2 + x) << 2] +
            src[(yp2 + x) << 2] +
            src[(y0 + xm2) << 2] +
            src[(y0 + xp2) << 2]) *
          0.25;
        const farAvg =
          (src[(ym6 + xm6) << 2] +
            src[(ym6 + xp6) << 2] +
            src[(yp6 + xm6) << 2] +
            src[(yp6 + xp6) << 2]) *
          0.25;

        const cavityNear = Math.max(0, nearAvg - c) / 255;
        const cavityFar = Math.max(0, farAvg - c) / 255;
        const deepRecess = c < 88 ? ((88 - c) / 88) * 0.4 : 0;

        const occ = Math.min(0.74, (cavityNear * 1.1 + cavityFar * 0.85) * strength + deepRecess);
        const ao = Math.max(58, Math.min(255, ((1 - occ) * 255 + 0.5) | 0));

        const idx = (y0 + x) << 2;
        dst[idx] = ao;
        dst[idx + 1] = ao;
        dst[idx + 2] = ao;
        dst[idx + 3] = 255;
      }
    }

    outCtx.putImageData(outImg, 0, 0);
    return toTexture(outCanvas, false, repeatX, repeatY);
  };

  // Shared multi-scale tileable noise canvases
  const coarseNoise = createTileableNoiseCanvas(
    2101,
    [
      { freq: 4, amp: 0.5 },
      { freq: 8, amp: 0.3 },
      { freq: 16, amp: 0.2 },
    ],
    128,
    1.1
  );
  const fineNoise = createTileableNoiseCanvas(
    2102,
    [
      { freq: 16, amp: 0.45 },
      { freq: 32, amp: 0.35 },
      { freq: 64, amp: 0.2 },
    ],
    128,
    1.15
  );
  const microNoise = createTileableNoiseCanvas(
    2103,
    [
      { freq: 64, amp: 0.55 },
      { freq: 128, amp: 0.45 },
    ],
    128,
    1.2
  );

  // ==========================================================================
  // 1. cityAsphalt (1024) — wet city street asphalt, aggregate, tire-track sheen,
  //    tar cracks, subtle damp oil/puddle patches
  // ==========================================================================
  const buildCityAsphalt = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3001);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#25282c';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.26;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.34;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.22;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.5;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.48;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Damp urban asphalt base roughness with glossy tire-track bands and wet puddles
    rCtx.fillStyle = '#a8a8a8';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.36;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Longitudinal tire-track wear sheen
    const tracks = [S * 0.22, S * 0.36, S * 0.64, S * 0.78];
    for (const tx of tracks) {
      const grad = rCtx.createLinearGradient(tx - 58, 0, tx + 58, 0);
      grad.addColorStop(0, 'rgba(72, 72, 72, 0)');
      grad.addColorStop(0.5, 'rgba(54, 54, 54, 0.55)');
      grad.addColorStop(1, 'rgba(72, 72, 72, 0)');
      rCtx.fillStyle = grad;
      rCtx.fillRect(tx - 58, 0, 116, S);

      const aGrad = aCtx.createLinearGradient(tx - 54, 0, tx + 54, 0);
      aGrad.addColorStop(0, 'rgba(12, 13, 15, 0)');
      aGrad.addColorStop(0.5, 'rgba(12, 13, 15, 0.24)');
      aGrad.addColorStop(1, 'rgba(12, 13, 15, 0)');
      aCtx.fillStyle = aGrad;
      aCtx.fillRect(tx - 54, 0, 108, S);
    }

    // Rain puddles (dark low-roughness glossy spots)
    for (let i = 0; i < 11; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 55 + rng() * 115;
      const ry = 40 + rng() * 90;
      drawWrappedBlob(rCtx, S, x, y, rx, ry, 'rgba(26, 26, 26, 0.85)', 'rgba(26, 26, 26, 0)');
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(10, 12, 16, 0.36)', 'rgba(10, 12, 16, 0)');
      drawWrappedBlob(hCtx, S, x, y, rx * 0.85, ry * 0.85, 'rgba(118, 118, 118, 0.6)', 'rgba(118, 118, 118, 0)');
    }

    // Tar-sealed urban cracks
    for (let c = 0; c < 8; c++) {
      let cx = rng() * S;
      let cy = rng() * S;
      let ang = rng() * Math.PI * 2;
      aCtx.strokeStyle = 'rgba(10, 10, 12, 0.72)';
      aCtx.lineWidth = 2.4;
      hCtx.strokeStyle = 'rgba(42, 42, 42, 0.85)';
      hCtx.lineWidth = 3.2;
      rCtx.strokeStyle = 'rgba(65, 65, 65, 0.6)';
      rCtx.lineWidth = 3.8;
      aCtx.beginPath();
      hCtx.beginPath();
      rCtx.beginPath();
      aCtx.moveTo(cx, cy);
      hCtx.moveTo(cx, cy);
      rCtx.moveTo(cx, cy);
      for (let s = 0; s < 16; s++) {
        ang += (rng() - 0.5) * 0.65;
        cx += Math.cos(ang) * (18 + rng() * 24);
        cy += Math.sin(ang) * (18 + rng() * 24);
        aCtx.lineTo(cx, cy);
        hCtx.lineTo(cx, cy);
        rCtx.lineTo(cx, cy);
      }
      aCtx.stroke();
      hCtx.stroke();
      rCtx.stroke();
    }

    addSpeckleGrit(aCtx, S, rng, 11000, 0.42, 0.24, 1.9);
    addSpeckleGrit(hCtx, S, rng, 9000, 0.35, 0.32, 1.8);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.8),
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: toTexture(rC, false),
        roughness: 0.86,
        aoMap: heightToAOTexture(hC, 1.35),
        aoMapIntensity: 0.85,
        metalness: 0.08,
      })
    );
  };

  // ==========================================================================
  // 2. citySidewalk (1024) — weathered concrete sidewalk slabs, expansion joints,
  //    curb grime, subtle aggregate & occasional drain/grate markings
  // ==========================================================================
  const buildCitySidewalk = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3002);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#7b7c79';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.26;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#8a8a8a';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.3;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.24;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#c4c4c4';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.3;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // 4x4 concrete sidewalk slabs with slight tonal shift
    const step = S / 4;
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const delta = Math.round((rng() - 0.5) * 16);
        aCtx.fillStyle = delta > 0 ? `rgba(220,220,214,${(delta / 255).toFixed(3)})` : `rgba(28,30,32,${(-delta / 255).toFixed(3)})`;
        aCtx.fillRect(gx * step + 3, gy * step + 3, step - 6, step - 6);
      }
    }

    // Expansion joint grooves
    for (let i = 0; i < 4; i++) {
      const p = i * step;
      aCtx.fillStyle = 'rgba(24, 25, 26, 0.72)';
      aCtx.fillRect(0, p, S, 5);
      aCtx.fillRect(p, 0, 5, S);

      hCtx.fillStyle = '#262626';
      hCtx.fillRect(0, p, S, 6);
      hCtx.fillRect(p, 0, 6, S);

      // Slight chamfer highlight
      hCtx.fillStyle = '#a4a4a4';
      hCtx.fillRect(0, p + 6, S, 2);
      hCtx.fillRect(p + 6, 0, 2, S);
    }

    // Urban gum spots & rain grime
    for (let i = 0; i < 16; i++) {
      const x = rng() * S;
      const y = rng() * S;
      drawWrappedBlob(aCtx, S, x, y, 22 + rng() * 55, 18 + rng() * 45, 'rgba(32, 34, 32, 0.18)', 'rgba(32, 34, 32, 0)');
      drawWrappedBlob(rCtx, S, x, y, 28 + rng() * 60, 22 + rng() * 50, 'rgba(92, 92, 92, 0.35)', 'rgba(92, 92, 92, 0)');
    }

    addSpeckleGrit(aCtx, S, rng, 6500, 0.25, 0.18, 1.6);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.5),
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: toTexture(rC, false),
        roughness: 0.88,
        aoMap: heightToAOTexture(hC, 1.55),
        aoMapIntensity: 0.9,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 3. bankLimestone (1024) — grand neoclassical dressed ashlar limestone blocks
  // ==========================================================================
  const buildBankLimestone = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3003);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#c4bba8';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#929292';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.22;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#c0c0c0';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.24;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    const rows = 8;
    const rowH = S / rows;
    const cols = 4;
    const colW = S / cols;

    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const offset = (r & 1) === 1 ? colW * 0.5 : 0;
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + offset;
        const tint = Math.round((rng() - 0.5) * 14);
        aCtx.fillStyle = tint > 0 ? `rgba(240,234,218,${(tint / 255).toFixed(3)})` : `rgba(60,55,48,${(-tint / 255).toFixed(3)})`;
        aCtx.fillRect(x + 4, y + 4, colW - 8, rowH - 8);

        // Bevel highlights & mortar shadow
        aCtx.strokeStyle = 'rgba(48, 44, 38, 0.58)';
        aCtx.lineWidth = 4;
        aCtx.strokeRect(x + 1, y + 1, colW - 2, rowH - 2);

        hCtx.strokeStyle = '#323232';
        hCtx.lineWidth = 6;
        hCtx.strokeRect(x + 1, y + 1, colW - 2, rowH - 2);
      }
    }

    // Subtle rain streaks down limestone
    for (let i = 0; i < 24; i++) {
      const sx = rng() * S;
      const sw = 6 + rng() * 18;
      const grad = aCtx.createLinearGradient(0, 0, 0, S);
      grad.addColorStop(0, 'rgba(38, 36, 32, 0.16)');
      grad.addColorStop(0.6, 'rgba(38, 36, 32, 0.04)');
      grad.addColorStop(1, 'rgba(38, 36, 32, 0.14)');
      aCtx.fillStyle = grad;
      aCtx.fillRect(sx, 0, sw, S);
    }

    addSpeckleGrit(aCtx, S, rng, 4200, 0.18, 0.16, 1.5);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.6),
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: toTexture(rC, false),
        roughness: 0.78,
        aoMap: heightToAOTexture(hC, 1.55),
        aoMapIntensity: 0.85,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 4. bankMarble (1024) — polished veined bank lobby & vault floor marble
  // ==========================================================================
  const buildBankMarble = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3004);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#ddd7cb';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.12;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    // Marble veining
    for (let v = 0; v < 28; v++) {
      let x = rng() * S;
      let y = rng() * S;
      let ang = rng() * Math.PI * 2;
      aCtx.strokeStyle = v % 3 === 0 ? 'rgba(92, 86, 78, 0.24)' : 'rgba(135, 128, 116, 0.18)';
      aCtx.lineWidth = 1.2 + rng() * 3.5;
      aCtx.beginPath();
      aCtx.moveTo(x, y);
      for (let s = 0; s < 14; s++) {
        ang += (rng() - 0.5) * 0.55;
        x += Math.cos(ang) * (24 + rng() * 32);
        y += Math.sin(ang) * (24 + rng() * 32);
        aCtx.lineTo(x, y);
      }
      aCtx.stroke();
    }

    hCtx.fillStyle = '#989898';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#484848'; // polished glossy stone
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.16;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Checkerboard dark-slate accent diamonds + brass grout lines
    const tile = S / 4;
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        const x = gx * tile;
        const y = gy * tile;
        aCtx.strokeStyle = 'rgba(72, 66, 56, 0.52)';
        aCtx.lineWidth = 3;
        aCtx.strokeRect(x, y, tile, tile);

        hCtx.strokeStyle = '#484848';
        hCtx.lineWidth = 3;
        hCtx.strokeRect(x, y, tile, tile);

        // Corner dark marble diamond inlay
        aCtx.fillStyle = '#2d3136';
        aCtx.beginPath();
        aCtx.moveTo(x, y - 16);
        aCtx.lineTo(x + 16, y);
        aCtx.lineTo(x, y + 16);
        aCtx.lineTo(x - 16, y);
        aCtx.closePath();
        aCtx.fill();
      }
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.4),
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughnessMap: toTexture(rC, false),
        roughness: 0.34,
        aoMap: heightToAOTexture(hC, 1.1),
        aoMapIntensity: 0.6,
        metalness: 0.08,
      })
    );
  };

  // ==========================================================================
  // 5. bodegaBrick (1024) — gritty weathered urban brick for bodega, drug house,
  //    and urban tenement facades
  // ==========================================================================
  const buildBodegaBrick = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3005);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Mortar base
    aCtx.fillStyle = '#5c5852';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#363636';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#dedede';
    rCtx.fillRect(0, 0, S, S);

    const rows = 16;
    const cols = 8;
    const rowH = S / rows;
    const colW = S / cols;
    const mortar = 5;

    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const offset = (r & 1) === 1 ? colW * 0.5 : 0;
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + offset;
        const tone = rng();
        const red = Math.round(98 + tone * 44);
        const grn = Math.round(48 + tone * 24);
        const blu = Math.round(38 + tone * 18);
        aCtx.fillStyle = `rgb(${red}, ${grn}, ${blu})`;
        aCtx.fillRect(x + mortar * 0.5, y + mortar * 0.5, colW - mortar, rowH - mortar);

        const hVal = Math.round(145 + rng() * 48);
        hCtx.fillStyle = `rgb(${hVal}, ${hVal}, ${hVal})`;
        hCtx.fillRect(x + mortar * 0.5, y + mortar * 0.5, colW - mortar, rowH - mortar);

        const rVal = Math.round(168 + rng() * 44);
        rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
        rCtx.fillRect(x + mortar * 0.5, y + mortar * 0.5, colW - mortar, rowH - mortar);
      }
    }

    aCtx.globalAlpha = 0.24;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.globalAlpha = 0.28;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Urban soot & grime blotches
    for (let i = 0; i < 14; i++) {
      drawWrappedBlob(
        aCtx,
        S,
        rng() * S,
        rng() * S,
        36 + rng() * 90,
        32 + rng() * 80,
        'rgba(18, 16, 15, 0.34)',
        'rgba(18, 16, 15, 0)'
      );
    }

    addSpeckleGrit(aCtx, S, rng, 5500, 0.3, 0.15, 1.8);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 3.0),
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: toTexture(rC, false),
        roughness: 0.9,
        aoMap: heightToAOTexture(hC, 1.65),
        aoMapIntensity: 0.95,
        metalness: 0.03,
      })
    );
  };

  // ==========================================================================
  // 6. prisonConcrete (1024) — institutional cast-in-place grey concrete panels
  // ==========================================================================
  const buildPrisonConcrete = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3006);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#686c6f';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.26;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.34;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.22;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.28;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Formwork panel seams + tie-rod holes
    const panelH = S / 4;
    const panelW = S / 2;
    for (let py = 0; py < 4; py++) {
      const y = py * panelH;
      aCtx.fillStyle = 'rgba(26, 28, 30, 0.55)';
      aCtx.fillRect(0, y, S, 4);
      hCtx.fillStyle = '#282828';
      hCtx.fillRect(0, y, S, 5);

      for (let px = 0; px < 2; px++) {
        const x = px * panelW;
        aCtx.fillRect(x, y, 4, panelH);
        hCtx.fillRect(x, y, 5, panelH);

        // Tie-rod dimples
        const ties = [
          [x + panelW * 0.25, y + panelH * 0.5],
          [x + panelW * 0.75, y + panelH * 0.5],
        ];
        for (const [tx, ty] of ties) {
          aCtx.fillStyle = 'rgba(22, 24, 26, 0.78)';
          aCtx.beginPath();
          aCtx.arc(tx, ty, 6, 0, Math.PI * 2);
          aCtx.fill();

          hCtx.fillStyle = '#222222';
          hCtx.beginPath();
          hCtx.arc(tx, ty, 7, 0, Math.PI * 2);
          hCtx.fill();
        }
      }
    }

    // Damp rust/water streaks
    for (let i = 0; i < 18; i++) {
      const sx = rng() * S;
      const grad = aCtx.createLinearGradient(0, 0, 0, S);
      grad.addColorStop(0, 'rgba(34, 38, 36, 0.22)');
      grad.addColorStop(0.5, 'rgba(34, 38, 36, 0.05)');
      grad.addColorStop(1, 'rgba(34, 38, 36, 0.24)');
      aCtx.fillStyle = grad;
      aCtx.fillRect(sx, 0, 8 + rng() * 20, S);
    }

    addSpeckleGrit(aCtx, S, rng, 6000, 0.24, 0.16, 1.6);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.5),
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: toTexture(rC, false),
        roughness: 0.9,
        aoMap: heightToAOTexture(hC, 1.55),
        aoMapIntensity: 0.9,
        metalness: 0.05,
      })
    );
  };

  // ==========================================================================
  // 7. prisonBars (512) — dark welded institutional steel bars
  // ==========================================================================
  const buildPrisonBars = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3007);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#25292e';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.25;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#6c6c6c';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.26;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Brushed vertical wear & weld seams
    for (let i = 0; i < 40; i++) {
      const x = rng() * S;
      aCtx.fillStyle = rng() > 0.5 ? 'rgba(130, 140, 150, 0.14)' : 'rgba(12, 14, 16, 0.22)';
      aCtx.fillRect(x, 0, 2 + rng() * 4, S);
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.8),
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughnessMap: toTexture(rC, false),
        roughness: 0.44,
        aoMap: heightToAOTexture(hC, 1.2),
        aoMapIntensity: 0.7,
        metalness: 0.82,
      })
    );
  };

  // ==========================================================================
  // 8. storefrontGlass (512) — illuminated urban storefront & office windows
  // ==========================================================================
  const buildStorefrontGlass = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3008);
    const [aC, aCtx] = makeCanvas(S);
    const [eC, eCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#18242e';
    aCtx.fillRect(0, 0, S, S);
    eCtx.fillStyle = '#070b10';
    eCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#242424';
    rCtx.fillRect(0, 0, S, S);

    // Illuminated interior window panes behind dark aluminum mullions
    const cols = 4;
    const rows = 4;
    const cw = S / cols;
    const rh = S / rows;

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const lit = rng() > 0.28;
        const warm = rng() > 0.42;
        const x = gx * cw + 8;
        const y = gy * rh + 8;
        const w = cw - 16;
        const h = rh - 16;

        if (lit) {
          const g = aCtx.createLinearGradient(x, y, x, y + h);
          g.addColorStop(0, warm ? '#8ca0a8' : '#789cb8');
          g.addColorStop(1, warm ? '#584e3e' : '#32485c');
          aCtx.fillStyle = g;
          aCtx.fillRect(x, y, w, h);

          const eg = eCtx.createLinearGradient(x, y, x, y + h);
          eg.addColorStop(0, warm ? '#c8a872' : '#7cb8e4');
          eg.addColorStop(1, warm ? '#524028' : '#284a68');
          eCtx.fillStyle = eg;
          eCtx.fillRect(x, y, w, h);
        } else {
          aCtx.fillStyle = '#121b24';
          aCtx.fillRect(x, y, w, h);
        }

        // Subtle venetian blind horizontal lines
        aCtx.fillStyle = 'rgba(12, 16, 20, 0.22)';
        for (let by = y + 6; by < y + h; by += 8) {
          aCtx.fillRect(x, by, w, 2);
        }
      }
    }

    // Heavy dark anodized aluminum mullions
    aCtx.fillStyle = '#14171a';
    eCtx.fillStyle = '#000000';
    rCtx.fillStyle = '#787878';
    for (let i = 0; i <= cols; i++) {
      const p = i * cw;
      aCtx.fillRect(p - 6, 0, 12, S);
      eCtx.fillRect(p - 6, 0, 12, S);
      rCtx.fillRect(p - 6, 0, 12, S);
    }
    for (let i = 0; i <= rows; i++) {
      const p = i * rh;
      aCtx.fillRect(0, p - 6, S, 12);
      eCtx.fillRect(0, p - 6, S, 12);
      rCtx.fillRect(0, p - 6, S, 12);
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        emissiveMap: toTexture(eC, true),
        emissive: new THREE.Color(0xd8e6f2),
        emissiveIntensity: 0.72,
        roughnessMap: toTexture(rC, false),
        roughness: 0.22,
        metalness: 0.55,
      })
    );
  };

  // ==========================================================================
  // 9. commercialFacade (1024) — dark urban corporate granite & architectural
  //    cladding panels for Enterprise Hub & perimeter city blocks
  // ==========================================================================
  const buildCommercialFacade = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3009);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#333940';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#888888';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.2;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#848484';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.2;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    const cols = 4;
    const rows = 8;
    const cw = S / cols;
    const rh = S / rows;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        const y = r * rh;
        const delta = Math.round((rng() - 0.5) * 14);
        aCtx.fillStyle = delta > 0 ? `rgba(210,220,230,${(delta / 255).toFixed(3)})` : `rgba(10,12,16,${(-delta / 255).toFixed(3)})`;
        aCtx.fillRect(x + 4, y + 4, cw - 8, rh - 8);

        aCtx.strokeStyle = 'rgba(14, 16, 20, 0.78)';
        aCtx.lineWidth = 4;
        aCtx.strokeRect(x, y, cw, rh);

        hCtx.strokeStyle = '#242424';
        hCtx.lineWidth = 6;
        hCtx.strokeRect(x, y, cw, rh);
      }
    }

    addSpeckleGrit(aCtx, S, rng, 3800, 0.2, 0.14, 1.4);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.2),
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughnessMap: toTexture(rC, false),
        roughness: 0.54,
        aoMap: heightToAOTexture(hC, 1.4),
        aoMapIntensity: 0.85,
        metalness: 0.28,
      })
    );
  };

  // ==========================================================================
  // 10. darkMetal (512) — matte painted dark architectural steel
  // ==========================================================================
  const buildDarkMetal = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3010);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#23272c';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.2;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.24;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#787878';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.26;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    addSpeckleGrit(aCtx, S, rng, 1800, 0.24, 0.16, 1.4);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.6),
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: toTexture(rC, false),
        roughness: 0.48,
        aoMap: heightToAOTexture(hC, 1.15),
        aoMapIntensity: 0.7,
        metalness: 0.74,
      })
    );
  };

  // ==========================================================================
  // 11. steelTarget (512) — AR500 reactive silhouette steel plate
  // ==========================================================================
  const buildSteelTarget = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3011);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#d4d0c5';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    // High-contrast orange/red tactical center zone
    aCtx.strokeStyle = '#c84228';
    aCtx.lineWidth = 14;
    aCtx.strokeRect(72, 72, S - 144, S - 144);
    aCtx.fillStyle = 'rgba(200, 66, 40, 0.22)';
    aCtx.beginPath();
    aCtx.arc(S * 0.5, S * 0.5, 68, 0, Math.PI * 2);
    aCtx.fill();

    // Prior range bullet-splash lead marks
    for (let i = 0; i < 24; i++) {
      const bx = S * 0.22 + rng() * S * 0.56;
      const by = S * 0.22 + rng() * S * 0.56;
      aCtx.fillStyle = 'rgba(42, 44, 48, 0.55)';
      aCtx.beginPath();
      aCtx.arc(bx, by, 3 + rng() * 7, 0, Math.PI * 2);
      aCtx.fill();
    }

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.28;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#767676';
    rCtx.fillRect(0, 0, S, S);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.5),
        normalScale: new THREE.Vector2(0.7, 0.7),
        roughnessMap: toTexture(rC, false),
        roughness: 0.45,
        metalness: 0.68,
      })
    );
  };

  // ==========================================================================
  // 12. interiorFloor (1024) — scuffed commercial terrazzo / linoleum tile floor
  // ==========================================================================
  const buildInteriorFloor = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3012);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#5a5e60';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#8c8c8c';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#888888';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.24;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    const tiles = 8;
    const step = S / tiles;
    for (let gy = 0; gy < tiles; gy++) {
      for (let gx = 0; gx < tiles; gx++) {
        const alt = (gx + gy) % 2 === 0;
        const delta = Math.round((rng() - 0.5) * 10);
        const base = alt ? 92 + delta : 76 + delta;
        aCtx.fillStyle = `rgb(${base}, ${base + 2}, ${base + 4})`;
        aCtx.fillRect(gx * step + 2, gy * step + 2, step - 4, step - 4);

        hCtx.strokeStyle = '#484848';
        hCtx.lineWidth = 3;
        hCtx.strokeRect(gx * step, gy * step, step, step);
      }
    }

    addSpeckleGrit(aCtx, S, rng, 5000, 0.2, 0.16, 1.4);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.6),
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughnessMap: toTexture(rC, false),
        roughness: 0.58,
        aoMap: heightToAOTexture(hC, 1.25),
        aoMapIntensity: 0.75,
        metalness: 0.06,
      })
    );
  };

  // ==========================================================================
  // 13. woodBoard (512) — weathered plywood/timber for drug house boards & crates
  // ==========================================================================
  const buildWoodBoard = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3013);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#6c5238';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, 0, S, S);

    for (let i = 0; i < 64; i++) {
      const y = (i / 64) * S;
      aCtx.fillStyle = rng() > 0.5 ? 'rgba(42, 28, 16, 0.22)' : 'rgba(145, 112, 74, 0.16)';
      aCtx.fillRect(0, y, S, 3 + rng() * 6);
      hCtx.fillStyle = rng() > 0.5 ? 'rgba(60, 60, 60, 0.25)' : 'rgba(170, 170, 170, 0.22)';
      hCtx.fillRect(0, y, S, 3 + rng() * 4);
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.0),
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: toTexture(rC, false),
        roughness: 0.86,
        aoMap: heightToAOTexture(hC, 1.2),
        aoMapIntensity: 0.7,
        metalness: 0.03,
      })
    );
  };

  // ==========================================================================
  // 14. brassTrim (512) — brushed architectural brass for bank trim & vault gold
  // ==========================================================================
  const buildBrassTrim = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const [aC, aCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#c49d4d';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.15;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#525252';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.2;
    rCtx.drawImage(microNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        roughnessMap: toTexture(rC, false),
        roughness: 0.3,
        metalness: 0.88,
      })
    );
  };

  // Glossy vehicle paint accents
  const policeCarPaint = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x162235,
      roughness: 0.22,
      metalness: 0.65,
    })
  );
  const carPaintDark = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x1c2026,
      roughness: 0.24,
      metalness: 0.62,
    })
  );
  const carPaintSilver = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x8d959e,
      roughness: 0.26,
      metalness: 0.68,
    })
  );
  const vanPaint = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xc8ccd0,
      roughness: 0.42,
      metalness: 0.32,
    })
  );

  // ==========================================================================
  // 15. mahoganyWood (512) — satin-polished executive mahogany wood
  // ==========================================================================
  const buildMahoganyWood = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3015);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#4a2318';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#5a5a5a';
    rCtx.fillRect(0, 0, S, S);

    for (let i = 0; i < 88; i++) {
      const y = (i / 88) * S;
      const dark = rng() > 0.45;
      aCtx.fillStyle = dark ? 'rgba(26, 10, 6, 0.28)' : 'rgba(114, 58, 36, 0.2)';
      aCtx.fillRect(0, y, S, 2 + rng() * 5);
      hCtx.fillStyle = dark ? 'rgba(64, 64, 64, 0.24)' : 'rgba(164, 164, 164, 0.2)';
      hCtx.fillRect(0, y, S, 2 + rng() * 4);
    }

    aCtx.globalAlpha = 0.14;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.5),
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughnessMap: toTexture(rC, false),
        roughness: 0.36,
        metalness: 0.08,
      })
    );
  };

  // ==========================================================================
  // 16. velvetFabric (512) — deep burgundy woven velvet for stanchions & seating
  // ==========================================================================
  const buildVelvetFabric = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3016);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);

    aCtx.fillStyle = '#5e1622';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.35;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    addSpeckleGrit(aCtx, S, rng, 2800, 0.18, 0.1, 1.4);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.4),
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughness: 0.88,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 17. ceramicPorcelain (512) — glossy glazed decorative porcelain
  // ==========================================================================
  const buildCeramicPorcelain = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const [aC, aCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    const g = aCtx.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, '#ebe6dc');
    g.addColorStop(0.5, '#f6f3ec');
    g.addColorStop(1, '#d8d0c2');
    aCtx.fillStyle = g;
    aCtx.fillRect(0, 0, S, S);

    // Subtle cobalt decorative filigree band around vase belly
    aCtx.fillStyle = 'rgba(34, 68, 124, 0.72)';
    aCtx.fillRect(0, S * 0.42, S, 10);
    aCtx.fillRect(0, S * 0.56, S, 10);
    aCtx.strokeStyle = 'rgba(34, 68, 124, 0.58)';
    aCtx.lineWidth = 4;
    for (let x = 0; x < S; x += 32) {
      aCtx.beginPath();
      aCtx.arc(x + 16, S * 0.49, 12, 0, Math.PI * 2);
      aCtx.stroke();
    }

    rCtx.fillStyle = '#262626';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.1;
    rCtx.drawImage(microNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        roughnessMap: toTexture(rC, false),
        roughness: 0.16,
        metalness: 0.08,
      })
    );
  };

  // ==========================================================================
  // 18. wetPuddle (512) — reflective feathered wet rain puddle on city asphalt
  // ==========================================================================
  const buildWetPuddle = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const [aC, aCtx] = makeCanvas(S);
    const [alC, alCtx] = makeCanvas(S);

    aCtx.fillStyle = '#121820';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    alCtx.fillStyle = '#000000';
    alCtx.fillRect(0, 0, S, S);
    const rad = alCtx.createRadialGradient(S * 0.5, S * 0.5, S * 0.14, S * 0.5, S * 0.5, S * 0.48);
    rad.addColorStop(0.0, '#ffffff');
    rad.addColorStop(0.55, '#c8c8c8');
    rad.addColorStop(0.82, '#3a3a3a');
    rad.addColorStop(1.0, '#000000');
    alCtx.fillStyle = rad;
    alCtx.fillRect(0, 0, S, S);

    const alphaTex = toTexture(alC, false);
    alphaTex.wrapS = THREE.ClampToEdgeWrapping;
    alphaTex.wrapT = THREE.ClampToEdgeWrapping;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        alphaMap: alphaTex,
        transparent: true,
        opacity: 0.72,
        roughness: 0.05,
        metalness: 0.62,
        depthWrite: false,
      })
    );
  };

  // ==========================================================================
  // 19. corkBoard (512) — Metro PD evidence corkboard with pinned cards & red yarn
  // ==========================================================================
  const buildCorkBoard = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3019);
    const [aC, aCtx] = makeCanvas(S);

    aCtx.fillStyle = '#9b744b';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.3;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;
    addSpeckleGrit(aCtx, S, rng, 3500, 0.25, 0.18, 2.0);

    // Pinned case cards / mugshots / notes
    const cardCoords: Array<[number, number, number, number, string]> = [
      [36, 48, 92, 112, '#e6e0d4'],
      [158, 38, 108, 86, '#f4e6a4'],
      [304, 52, 98, 116, '#dcd8ce'],
      [420, 62, 68, 84, '#f0d494'],
      [56, 210, 114, 92, '#e4e0d8'],
      [212, 184, 104, 122, '#ebe5d8'],
      [350, 214, 118, 96, '#f4e6a4'],
      [96, 344, 102, 108, '#dcd8ce'],
      [252, 348, 118, 94, '#e6e0d4'],
    ];

    for (const [cx, cy, cw, ch, col] of cardCoords) {
      aCtx.fillStyle = 'rgba(20, 14, 8, 0.35)';
      aCtx.fillRect(cx + 4, cy + 5, cw, ch);
      aCtx.fillStyle = col;
      aCtx.fillRect(cx, cy, cw, ch);
      // Photo/text blocks on card
      aCtx.fillStyle = '#343a42';
      aCtx.fillRect(cx + 10, cy + 16, cw - 20, ch * 0.42);
      aCtx.fillStyle = '#6c6860';
      aCtx.fillRect(cx + 10, cy + ch * 0.68, cw - 24, 6);
      aCtx.fillRect(cx + 10, cy + ch * 0.8, cw - 36, 6);
    }

    // Red investigation yarn connecting evidence pins
    aCtx.strokeStyle = '#c82424';
    aCtx.lineWidth = 3;
    const links: Array<[number, number]> = [
      [0, 1],
      [1, 2],
      [0, 5],
      [2, 6],
      [5, 6],
      [4, 5],
      [5, 8],
      [4, 7],
    ];
    for (const [a, b] of links) {
      const ca = cardCoords[a];
      const cb = cardCoords[b];
      aCtx.beginPath();
      aCtx.moveTo(ca[0] + ca[2] * 0.5, ca[1] + 8);
      aCtx.lineTo(cb[0] + cb[2] * 0.5, cb[1] + 8);
      aCtx.stroke();
    }

    // Red pushpins
    for (const [cx, cy, cw] of cardCoords) {
      aCtx.fillStyle = '#dc2626';
      aCtx.beginPath();
      aCtx.arc(cx + cw * 0.5, cy + 8, 5, 0, Math.PI * 2);
      aCtx.fill();
    }

    const tex = toTexture(aC, true);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.88,
        metalness: 0.02,
      })
    );
  };

  // ==========================================================================
  // 20. rugPersian (512) — plush woven Persian executive area rug
  // ==========================================================================
  const buildRugPersian = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const [aC, aCtx] = makeCanvas(S);

    aCtx.fillStyle = '#5a1a22';
    aCtx.fillRect(0, 0, S, S);

    // Outer navy & gold filigree borders
    aCtx.strokeStyle = '#182436';
    aCtx.lineWidth = 34;
    aCtx.strokeRect(24, 24, S - 48, S - 48);
    aCtx.strokeStyle = '#c8a256';
    aCtx.lineWidth = 6;
    aCtx.strokeRect(12, 12, S - 24, S - 24);
    aCtx.strokeRect(42, 42, S - 84, S - 84);
    aCtx.strokeRect(58, 58, S - 116, S - 116);

    // Center diamond medallion
    const cx = S * 0.5;
    const cy = S * 0.5;
    aCtx.fillStyle = '#182436';
    aCtx.beginPath();
    aCtx.moveTo(cx, cy - 118);
    aCtx.lineTo(cx + 88, cy);
    aCtx.lineTo(cx, cy + 118);
    aCtx.lineTo(cx - 88, cy);
    aCtx.closePath();
    aCtx.fill();
    aCtx.strokeStyle = '#d4b064';
    aCtx.lineWidth = 5;
    aCtx.stroke();

    aCtx.fillStyle = '#8b2630';
    aCtx.beginPath();
    aCtx.moveTo(cx, cy - 64);
    aCtx.lineTo(cx + 48, cy);
    aCtx.lineTo(cx, cy + 64);
    aCtx.lineTo(cx - 48, cy);
    aCtx.closePath();
    aCtx.fill();

    aCtx.globalAlpha = 0.2;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    const tex = toTexture(aC, true);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.92,
        metalness: 0.02,
      })
    );
  };

  // ==========================================================================
  // 21. nycBrownstone (1024) — carved rusticated 1900s NYC brownstone ashlar blocks
  // ==========================================================================
  const buildNycBrownstone = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3021);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Recessed dark mortar bed
    aCtx.fillStyle = '#382a23';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#282828';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#dcdcdc';
    rCtx.fillRect(0, 0, S, S);

    const rows = 8;
    const cols = 4;
    const rowH = S / rows;
    const colW = S / cols;
    const joint = 7;

    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      const offset = (r & 1) === 1 ? colW * 0.5 : 0;
      for (let c = -1; c <= cols; c++) {
        const x = c * colW + offset;
        const t = rng();
        const red = Math.round(104 + t * 28);
        const grn = Math.round(69 + t * 20);
        const blu = Math.round(54 + t * 15);

        // Outer beveled ashlar block face
        aCtx.fillStyle = `rgb(${red}, ${grn}, ${blu})`;
        aCtx.fillRect(x + joint * 0.5, y + joint * 0.5, colW - joint, rowH - joint);

        // Chiseled top highlight & bottom shadow bevel for rusticated depth
        aCtx.fillStyle = 'rgba(210, 170, 145, 0.18)';
        aCtx.fillRect(x + joint * 0.5, y + joint * 0.5, colW - joint, 8);
        aCtx.fillStyle = 'rgba(28, 16, 12, 0.34)';
        aCtx.fillRect(x + joint * 0.5, y + rowH - joint * 0.5 - 9, colW - joint, 9);

        // Heightfield: chamfered raised rusticated stone boss
        const hBase = Math.round(156 + rng() * 34);
        hCtx.fillStyle = `rgb(${hBase - 24}, ${hBase - 24}, ${hBase - 24})`;
        hCtx.fillRect(x + joint * 0.5, y + joint * 0.5, colW - joint, rowH - joint);
        hCtx.fillStyle = `rgb(${hBase}, ${hBase}, ${hBase})`;
        hCtx.fillRect(x + joint + 6, y + joint + 6, colW - joint * 2 - 12, rowH - joint * 2 - 12);

        const rVal = Math.round(182 + rng() * 36);
        rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
        rCtx.fillRect(x + joint * 0.5, y + joint * 0.5, colW - joint, rowH - joint);
      }
    }

    // Sandstone sedimentary grain & weathered rain streaks
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.26;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.globalAlpha = 0.32;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.28;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    for (let i = 0; i < 20; i++) {
      const sx = rng() * S;
      const sw = 8 + rng() * 18;
      const grad = aCtx.createLinearGradient(0, 0, 0, S);
      grad.addColorStop(0, 'rgba(26, 18, 14, 0.2)');
      grad.addColorStop(0.55, 'rgba(26, 18, 14, 0.04)');
      grad.addColorStop(1, 'rgba(26, 18, 14, 0.16)');
      aCtx.fillStyle = grad;
      aCtx.fillRect(sx, 0, sw, S);
    }

    addSpeckleGrit(aCtx, S, rng, 6500, 0.28, 0.16, 1.8);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 3.0),
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: toTexture(rC, false),
        roughness: 0.86,
        aoMap: heightToAOTexture(hC, 1.65),
        aoMapIntensity: 0.9,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 22. castIronFacade (1024) — 1900s SoHo fluted cast-iron columns & window bays
  // ==========================================================================
  const buildCastIronFacade = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3022);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Deep charcoal-slate painted cast iron base
    aCtx.fillStyle = '#252930';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#909090';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#8a8a8a';
    rCtx.fillRect(0, 0, S, S);

    const bays = 4;
    const bayW = S / bays;
    const floors = 2;
    const floorH = S / floors;

    for (let fl = 0; fl < floors; fl++) {
      const fy = fl * floorH;
      // Horizontal cast-iron spandrel cornice band between floors
      aCtx.fillStyle = '#1e2228';
      aCtx.fillRect(0, fy, S, 64);
      aCtx.fillStyle = '#363c46';
      aCtx.fillRect(0, fy + 8, S, 10);
      aCtx.fillRect(0, fy + 48, S, 8);
      hCtx.fillStyle = '#d4d4d4';
      hCtx.fillRect(0, fy + 6, S, 14);
      hCtx.fillRect(0, fy + 46, S, 12);

      // Decorative rivet medallions along spandrel
      for (let rx = 18; rx < S; rx += 32) {
        aCtx.fillStyle = '#424954';
        aCtx.beginPath();
        aCtx.arc(rx, fy + 33, 5, 0, Math.PI * 2);
        aCtx.fill();
        hCtx.fillStyle = '#eaeaea';
        hCtx.beginPath();
        hCtx.arc(rx, fy + 33, 5, 0, Math.PI * 2);
        hCtx.fill();
      }

      for (let b = 0; b < bays; b++) {
        const bx = b * bayW;
        // Fluted cast-iron pilaster column on left edge of bay
        const pilW = 46;
        aCtx.fillStyle = '#2d333c';
        aCtx.fillRect(bx, fy + 64, pilW, floorH - 64);
        hCtx.fillStyle = '#c8c8c8';
        hCtx.fillRect(bx, fy + 64, pilW, floorH - 64);
        for (let f = 0; f < 4; f++) {
          const fx = bx + 6 + f * 10;
          aCtx.fillStyle = 'rgba(12, 14, 18, 0.55)';
          aCtx.fillRect(fx, fy + 76, 4, floorH - 92);
          hCtx.fillStyle = '#525252';
          hCtx.fillRect(fx, fy + 76, 4, floorH - 92);
        }

        // Recessed tall arched-top industrial window bay
        const wx = bx + pilW + 14;
        const wy = fy + 84;
        const ww = bayW - pilW - 28;
        const wh = floorH - 112;
        const glassGrad = aCtx.createLinearGradient(wx, wy, wx, wy + wh);
        glassGrad.addColorStop(0, '#131922');
        glassGrad.addColorStop(0.55, '#1d2734');
        glassGrad.addColorStop(1, '#28313c');
        aCtx.fillStyle = glassGrad;
        aCtx.fillRect(wx, wy, ww, wh);
        hCtx.fillStyle = '#2a2a2a';
        hCtx.fillRect(wx, wy, ww, wh);
        rCtx.fillStyle = '#262626';
        rCtx.fillRect(wx, wy, ww, wh);

        // Cast-iron window mullions
        aCtx.fillStyle = '#22262e';
        aCtx.fillRect(wx + ww * 0.5 - 4, wy, 8, wh);
        aCtx.fillRect(wx, wy + wh * 0.36, ww, 7);
        aCtx.fillRect(wx, wy + wh * 0.68, ww, 7);
        hCtx.fillStyle = '#9c9c9c';
        hCtx.fillRect(wx + ww * 0.5 - 4, wy, 8, wh);
        hCtx.fillRect(wx, wy + wh * 0.36, ww, 7);
        hCtx.fillRect(wx, wy + wh * 0.68, ww, 7);
      }
    }

    aCtx.globalAlpha = 0.14;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;
    addSpeckleGrit(aCtx, S, rng, 4200, 0.22, 0.14, 1.5);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.6),
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: toTexture(rC, false),
        roughness: 0.54,
        aoMap: heightToAOTexture(hC, 1.45),
        aoMapIntensity: 0.85,
        metalness: 0.55,
      })
    );
  };

  // ==========================================================================
  // 23. terracottaTrim (512) — ornate 1900s limestone/terracotta lintels & cornices
  // ==========================================================================
  const buildTerracottaTrim = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3023);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#c9b394';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#929292';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#c4c4c4';
    rCtx.fillRect(0, 0, S, S);

    // Molded horizontal cornice bands
    const bands: Array<[number, number, string, string]> = [
      [0, 56, '#b89f7e', '#b8b8b8'],
      [56, 20, '#8e785c', '#505050'],
      [76, 84, '#d2bea0', '#d0d0d0'],
      [160, 26, '#967f62', '#4a4a4a'],
      [186, 140, '#c4ae8e', '#a8a8a8'],
      [326, 26, '#8f795e', '#4c4c4c'],
      [352, 92, '#d0bc9d', '#cccbcc'],
      [444, 68, '#b2997a', '#8c8c8c'],
    ];
    for (const [by, bh, col, hCol] of bands) {
      aCtx.fillStyle = col;
      aCtx.fillRect(0, by, S, bh);
      hCtx.fillStyle = hCol;
      hCtx.fillRect(0, by, S, bh);
    }

    // Carved dentil molding blocks along cornice frieze
    for (let dx = 6; dx < S; dx += 32) {
      aCtx.fillStyle = '#dfd0b4';
      aCtx.fillRect(dx, 86, 18, 62);
      aCtx.fillStyle = 'rgba(54, 42, 30, 0.45)';
      aCtx.fillRect(dx + 18, 86, 14, 62);
      hCtx.fillStyle = '#ececec';
      hCtx.fillRect(dx, 86, 18, 62);
      hCtx.fillStyle = '#404040';
      hCtx.fillRect(dx + 18, 86, 14, 62);

      // Lower carved rosette/key motifs
      aCtx.fillStyle = '#dccab0';
      aCtx.fillRect(dx + 2, 366, 20, 64);
      hCtx.fillStyle = '#e0e0e0';
      hCtx.fillRect(dx + 2, 366, 20, 64);
    }

    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;
    addSpeckleGrit(aCtx, S, rng, 2800, 0.2, 0.14, 1.5);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.5),
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: toTexture(rC, false),
        roughness: 0.78,
        aoMap: heightToAOTexture(hC, 1.55),
        aoMapIntensity: 0.85,
        metalness: 0.04,
      })
    );
  };

  // Classic weathered NYC Yellow Cab automotive paint
  const yellowCabPaint = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6ab1c,
      roughness: 0.26,
      metalness: 0.56,
    })
  );

  const library: CityMaterialLibrary = {
    cityAsphalt: buildCityAsphalt(),
    citySidewalk: buildCitySidewalk(),
    bankLimestone: buildBankLimestone(),
    bankMarble: buildBankMarble(),
    bodegaBrick: buildBodegaBrick(),
    prisonConcrete: buildPrisonConcrete(),
    prisonBars: buildPrisonBars(),
    storefrontGlass: buildStorefrontGlass(),
    commercialFacade: buildCommercialFacade(),
    darkMetal: buildDarkMetal(),
    steelTarget: buildSteelTarget(),
    interiorFloor: buildInteriorFloor(),
    woodBoard: buildWoodBoard(),
    brassTrim: buildBrassTrim(),
    policeCarPaint,
    carPaintDark,
    carPaintSilver,
    vanPaint,
    mahoganyWood: buildMahoganyWood(),
    velvetFabric: buildVelvetFabric(),
    ceramicPorcelain: buildCeramicPorcelain(),
    wetPuddle: buildWetPuddle(),
    corkBoard: buildCorkBoard(),
    rugPersian: buildRugPersian(),
    nycBrownstone: buildNycBrownstone(),
    castIronFacade: buildCastIronFacade(),
    terracottaTrim: buildTerracottaTrim(),
    yellowCabPaint,
    dispose: () => {
      releaseMaterialDetail();
      for (const tex of textures) {
        tex.dispose();
      }
      for (const mat of materials) {
        mat.dispose();
      }
      textures.length = 0;
      materials.length = 0;
    },
  };

  // Per-pixel wear & micro-detail shader enhancement
  const specs: Array<[keyof CityMaterialLibrary, WearKind, number, number, number]> = [
    ['cityAsphalt', 'asphalt', 7, 0.7, 0.35],
    ['citySidewalk', 'concrete', 6, 0.6, 0.35],
    ['bankLimestone', 'stone', 7, 0.55, 0.25],
    ['bankMarble', 'stone', 8, 0.28, 0.1],
    ['bodegaBrick', 'concrete', 7, 0.65, 0.38],
    ['prisonConcrete', 'concrete', 6, 0.62, 0.36],
    ['prisonBars', 'metal', 9, 0.42, 0.28],
    ['commercialFacade', 'stone', 7, 0.45, 0.25],
    ['darkMetal', 'metal', 9, 0.4, 0.3],
    ['steelTarget', 'metal', 9, 0.4, 0.2],
    ['interiorFloor', 'tile', 8, 0.35, 0.24],
    ['woodBoard', 'wood', 7, 0.5, 0.3],
    ['brassTrim', 'metal', 9, 0.35, 0.18],
    ['nycBrownstone', 'stone', 7, 0.6, 0.32],
    ['castIronFacade', 'metal', 8, 0.48, 0.28],
    ['terracottaTrim', 'stone', 7, 0.5, 0.24],
  ];
  specs.forEach(([key, kind, scale, nStr, grime], idx) => {
    const mat = library[key] as THREE.MeshStandardMaterial;
    const map = mat.map;
    const rmap = mat.roughnessMap;
    paintSurfaceWear(
      map ? (map.image as HTMLCanvasElement) : null,
      rmap ? (rmap.image as HTMLCanvasElement) : null,
      kind,
      501 + idx
    );
    if (map) map.needsUpdate = true;
    if (rmap) rmap.needsUpdate = true;
    applyMaterialDetail(mat, { detailScale: scale, normalStrength: nStr, grime });
  });

  const glossy: Array<[THREE.MeshStandardMaterial, WearKind, number]> = [
    [library.policeCarPaint, 'paint', 601],
    [library.carPaintDark, 'paint', 602],
    [library.carPaintSilver, 'paint', 603],
    [library.vanPaint, 'paint', 604],
    [library.yellowCabPaint, 'paint', 605],
  ];
  for (const [mat, kind, seed] of glossy) {
    const tex = toTexture(createSmudgeRoughnessCanvas(512, seed, kind), false);
    mat.roughnessMap = tex;
    mat.roughness = Math.min(1.4, mat.roughness / 0.7);
    applyMaterialDetail(mat, {
      detailScale: 10,
      normalStrength: 0.2,
      macroStrength: 0.1,
      grime: 0.12,
      edgeWear: 0.05,
      roughnessVariation: 0.08,
    });
  }

  return library;
}
