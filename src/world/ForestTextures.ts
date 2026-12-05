import * as THREE from 'three';
import {
  acquireMaterialDetail,
  applyMaterialDetail,
  paintSurfaceWear,
  releaseMaterialDetail,
  type WearKind,
} from './MaterialDetail';
import {
  applyForestGroundShader,
  applyTreeBarkShader,
  applyTreeCanopyShader,
} from './FoliageShaders';

export interface ForestMaterialLibrary {
  wetForestFloor: THREE.MeshStandardMaterial;
  dirtTrack: THREE.MeshStandardMaterial;
  mossyBark: THREE.MeshStandardMaterial;
  wetBoulder: THREE.MeshStandardMaterial;
  weatheredTimber: THREE.MeshStandardMaterial;
  corrugatedTin: THREE.MeshStandardMaterial;
  bunkerConcrete: THREE.MeshStandardMaterial;
  pineCanopy: THREE.MeshStandardMaterial;
  understoryCanopy: THREE.MeshStandardMaterial;
  creekWater: THREE.MeshStandardMaterial;
  steelTarget: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  sandbagCanvas: THREE.MeshStandardMaterial;
  trenchMud: THREE.MeshStandardMaterial;
  revetmentTimber: THREE.MeshStandardMaterial;
  barbedWireSteel: THREE.MeshStandardMaterial;
  charredEarth: THREE.MeshStandardMaterial;
  camoNetting: THREE.MeshStandardMaterial;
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

function drawWrappedSegment(
  ctx: CanvasRenderingContext2D,
  size: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): void {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const xs = [0];
  const ys = [0];
  if (minX < 0) xs.push(size);
  if (maxX > size) xs.push(-size);
  if (minY < 0) ys.push(size);
  if (maxY > size) ys.push(-size);
  for (const ox of xs) {
    for (const oy of ys) {
      ctx.beginPath();
      ctx.moveTo(x1 + ox, y1 + oy);
      ctx.lineTo(x2 + ox, y2 + oy);
      ctx.stroke();
    }
  }
}

function drawWrappedEllipse(
  ctx: CanvasRenderingContext2D,
  size: number,
  x: number,
  y: number,
  rx: number,
  ry: number,
  rot: number
): void {
  const r = Math.max(rx, ry);
  const xs = [0];
  const ys = [0];
  if (x - r < 0) xs.push(size);
  if (x + r > size) xs.push(-size);
  if (y - r < 0) ys.push(size);
  if (y + r > size) ys.push(-size);
  for (const ox of xs) {
    for (const oy of ys) {
      ctx.save();
      ctx.translate(x + ox, y + oy);
      ctx.rotate(rot);
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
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
      ? `rgba(12, 13, 14, ${(rng() * darkAlpha).toFixed(3)})`
      : `rgba(210, 206, 196, ${(rng() * lightAlpha).toFixed(3)})`;
    ctx.fillRect(x, y, r, r);
  }
}

export function createForestMaterialLibrary(maxAnisotropy?: number): ForestMaterialLibrary {
  acquireMaterialDetail();
  const anisotropy = Math.max(1, Math.min(16, maxAnisotropy ?? 16));
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];
  let disposed = false;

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
    tex.anisotropy = anisotropy;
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

        const occ = Math.min(0.76, (cavityNear * 1.15 + cavityFar * 0.85) * strength + deepRecess);
        const ao = Math.max(54, Math.min(255, ((1 - occ) * 255 + 0.5) | 0));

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

  // Shared multi-scale tileable noise layers
  const coarseNoise = createTileableNoiseCanvas(
    2101,
    [
      { freq: 4, amp: 0.5 },
      { freq: 8, amp: 0.3 },
      { freq: 16, amp: 0.2 },
    ],
    128,
    1.15
  );
  const fineNoise = createTileableNoiseCanvas(
    2102,
    [
      { freq: 16, amp: 0.45 },
      { freq: 32, amp: 0.35 },
      { freq: 64, amp: 0.2 },
    ],
    128,
    1.2
  );
  const microNoise = createTileableNoiseCanvas(
    2103,
    [
      { freq: 64, amp: 0.55 },
      { freq: 128, amp: 0.45 },
    ],
    128,
    1.25
  );

  // ==========================================================================
  // 1. wetForestFloor (1024) — dark rain-soaked humus mud, matted pine needles,
  //    mossy patches, tiny pebbles, fallen twigs, and glossy puddle sheen
  // ==========================================================================
  const buildWetForestFloor = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3101);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Deep damp organic humus base
    aCtx.fillStyle = '#201912';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    // Darken noise overlay back into rich humus tones
    aCtx.fillStyle = 'rgba(26, 19, 13, 0.52)';
    aCtx.fillRect(0, 0, S, S);

    hCtx.fillStyle = '#7c7c7c';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.34;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.42;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.32;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Damp mud/moss base roughness (0.72 - 0.88 -> #b8b8b8 - #e0e0e0)
    rCtx.fillStyle = '#cccbcb';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.26;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 0.18;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Rich humus & peat soil mottling
    for (let i = 0; i < 18; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 55 + rng() * 140;
      const ry = 45 + rng() * 130;
      const dark = rng() > 0.4;
      drawWrappedBlob(
        aCtx,
        S,
        x,
        y,
        rx,
        ry,
        dark ? 'rgba(16, 12, 8, 0.48)' : 'rgba(56, 40, 25, 0.34)',
        'rgba(16, 12, 8, 0)'
      );
      drawWrappedBlob(
        hCtx,
        S,
        x,
        y,
        rx * 0.85,
        ry * 0.85,
        dark ? 'rgba(84, 84, 84, 0.34)' : 'rgba(156, 156, 156, 0.28)',
        'rgba(128, 128, 128, 0)'
      );
    }

    // Damp forest moss cushions
    for (let i = 0; i < 14; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 42 + rng() * 110;
      const ry = 36 + rng() * 96;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(30, 44, 21, 0.56)', 'rgba(30, 44, 21, 0)');
      drawWrappedBlob(aCtx, S, x + 8, y - 6, rx * 0.55, ry * 0.55, 'rgba(46, 66, 28, 0.42)', 'rgba(46, 66, 28, 0)');
      drawWrappedBlob(hCtx, S, x, y, rx * 0.8, ry * 0.8, 'rgba(176, 176, 176, 0.36)', 'rgba(176, 176, 176, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.85, ry * 0.85, 'rgba(228, 228, 228, 0.55)', 'rgba(228, 228, 228, 0)');
    }

    // Dense matted fallen pine needles (seamless)
    const needlePalette = [
      'rgba(86, 56, 30, 0.72)',
      'rgba(66, 42, 22, 0.76)',
      'rgba(48, 32, 18, 0.80)',
      'rgba(104, 70, 38, 0.60)',
      'rgba(38, 28, 18, 0.78)',
      'rgba(52, 58, 28, 0.50)',
    ];
    aCtx.lineCap = 'round';
    hCtx.lineCap = 'round';
    for (let i = 0; i < 8200; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const ang = rng() * Math.PI * 2;
      const len = 7 + rng() * 16;
      const dx = Math.cos(ang) * len;
      const dy = Math.sin(ang) * len;
      aCtx.strokeStyle = needlePalette[(rng() * needlePalette.length) | 0];
      aCtx.lineWidth = 0.85 + rng() * 1.05;
      drawWrappedSegment(aCtx, S, x, y, x + dx, y + dy);

      const hv = 138 + ((rng() * 56) | 0);
      hCtx.strokeStyle = `rgba(${hv},${hv},${hv},0.34)`;
      hCtx.lineWidth = 1.2;
      drawWrappedSegment(hCtx, S, x, y, x + dx, y + dy);
    }

    // Tiny damp pebbles & mineral flecks
    for (let i = 0; i < 1800; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 1.2 + rng() * 3.4;
      const ry = 0.9 + rng() * 2.6;
      const rot = rng() * Math.PI;
      const shade = 44 + ((rng() * 58) | 0);
      aCtx.fillStyle = `rgba(${shade}, ${shade - 3}, ${shade - 6}, ${(0.45 + rng() * 0.4).toFixed(3)})`;
      drawWrappedEllipse(aCtx, S, x, y, rx, ry, rot);
      const hv = 165 + ((rng() * 58) | 0);
      hCtx.fillStyle = `rgba(${hv}, ${hv}, ${hv}, 0.58)`;
      drawWrappedEllipse(hCtx, S, x, y, rx, ry, rot);
      rCtx.fillStyle = 'rgba(92, 92, 92, 0.45)';
      drawWrappedEllipse(rCtx, S, x, y, rx, ry, rot);
    }

    // Fallen damp twigs & bark chips
    for (let i = 0; i < 340; i++) {
      let x = rng() * S;
      let y = rng() * S;
      let ang = rng() * Math.PI * 2;
      const w = 1.8 + rng() * 3.2;
      const segs = 2 + ((rng() * 3) | 0);
      const darkTwig = rng() > 0.45;
      aCtx.strokeStyle = darkTwig ? 'rgba(34, 24, 16, 0.88)' : 'rgba(72, 54, 38, 0.82)';
      aCtx.lineWidth = w;
      hCtx.strokeStyle = 'rgba(208, 208, 208, 0.72)';
      hCtx.lineWidth = w + 1.0;
      for (let s = 0; s < segs; s++) {
        const len = 10 + rng() * 22;
        const nx = x + Math.cos(ang) * len;
        const ny = y + Math.sin(ang) * len;
        drawWrappedSegment(aCtx, S, x, y, nx, ny);
        drawWrappedSegment(hCtx, S, x, y, nx, ny);
        x = nx;
        y = ny;
        ang += (rng() - 0.5) * 0.55;
      }
    }

    // Rain-soaked glossy puddles (0.12 - 0.26 roughness contrast against 0.72 - 0.88 mud/moss)
    for (let i = 0; i < 11; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 68 + rng() * 165;
      const ry = 54 + rng() * 145;
      // Darkened wet soil under puddle
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(8, 10, 11, 0.58)', 'rgba(8, 10, 11, 0)');
      // Smooth glossy specular puddle (32/255 ≈ 0.125 roughness at center)
      drawWrappedBlob(rCtx, S, x, y, rx * 0.92, ry * 0.92, 'rgba(32, 32, 32, 0.94)', 'rgba(32, 32, 32, 0)');
      // Damp glossy rim transition (~0.26 roughness)
      drawWrappedBlob(rCtx, S, x, y, rx * 1.12, ry * 1.12, 'rgba(66, 66, 66, 0.52)', 'rgba(66, 66, 66, 0)');
      // Water flattens height inside puddle
      drawWrappedBlob(hCtx, S, x, y, rx * 0.84, ry * 0.84, 'rgba(116, 116, 116, 0.78)', 'rgba(116, 116, 116, 0)');
    }

    addSpeckleGrit(aCtx, S, rng, 5500, 0.22, 0.1, 1.8);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 3.0),
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.55),
        aoMapIntensity: 0.78,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 2. dirtTrack (1024) — rain-rutted forest logging/patrol mud track with
  //    compacted tire tracks, embedded gravel, and glossy rut puddles
  // ==========================================================================
  const buildDirtTrack = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3102);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Wet forest clay-brown base
    aCtx.fillStyle = '#3c3024';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.34;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.26;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    aCtx.fillStyle = 'rgba(42, 32, 22, 0.42)';
    aCtx.fillRect(0, 0, S, S);

    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.3;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.44;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.34;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Damp compacted dirt roughness (~0.76 - 0.88)
    rCtx.fillStyle = '#d4d4d4';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.24;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Twin depressed muddy tire ruts with raised mud shoulders
    for (const rutX of [S * 0.26, S * 0.74]) {
      const aGrad = aCtx.createLinearGradient(rutX - 110, 0, rutX + 110, 0);
      aGrad.addColorStop(0, 'rgba(22, 16, 11, 0)');
      aGrad.addColorStop(0.28, 'rgba(32, 23, 16, 0.32)');
      aGrad.addColorStop(0.5, 'rgba(18, 13, 9, 0.62)');
      aGrad.addColorStop(0.72, 'rgba(32, 23, 16, 0.32)');
      aGrad.addColorStop(1, 'rgba(22, 16, 11, 0)');
      aCtx.fillStyle = aGrad;
      aCtx.fillRect(rutX - 110, 0, 220, S);

      // Depressed trough + raised shoulder ridges in heightfield
      const hGrad = hCtx.createLinearGradient(rutX - 115, 0, rutX + 115, 0);
      hGrad.addColorStop(0, 'rgba(128, 128, 128, 0)');
      hGrad.addColorStop(0.18, 'rgba(186, 186, 186, 0.42)');
      hGrad.addColorStop(0.5, 'rgba(54, 54, 54, 0.68)');
      hGrad.addColorStop(0.82, 'rgba(186, 186, 186, 0.42)');
      hGrad.addColorStop(1, 'rgba(128, 128, 128, 0)');
      hCtx.fillStyle = hGrad;
      hCtx.fillRect(rutX - 115, 0, 230, S);

      // Wetter glossier mud along the ruts
      const rGrad = rCtx.createLinearGradient(rutX - 95, 0, rutX + 95, 0);
      rGrad.addColorStop(0, 'rgba(72, 72, 72, 0)');
      rGrad.addColorStop(0.5, 'rgba(64, 64, 64, 0.66)');
      rGrad.addColorStop(1, 'rgba(72, 72, 72, 0)');
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(rutX - 95, 0, 190, S);

      // Subtle chevron mud-lug tread impressions in ruts
      for (let y = 0; y < S; y += 28) {
        const jitter = (rng() - 0.5) * 8;
        hCtx.strokeStyle = 'rgba(46, 46, 46, 0.36)';
        hCtx.lineWidth = 7;
        hCtx.beginPath();
        hCtx.moveTo(rutX - 42, y + jitter);
        hCtx.lineTo(rutX, y + 10 + jitter);
        hCtx.lineTo(rutX + 42, y + jitter);
        hCtx.stroke();
      }
    }

    // Center crown sparse moss/weed streaks
    for (let i = 0; i < 9; i++) {
      const x = S * 0.44 + rng() * S * 0.12;
      const y = rng() * S;
      const rx = 24 + rng() * 44;
      const ry = 42 + rng() * 90;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(38, 50, 24, 0.42)', 'rgba(38, 50, 24, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx, ry, 'rgba(222, 222, 222, 0.48)', 'rgba(222, 222, 222, 0)');
    }

    // Embedded crushed gravel & small stones
    for (let i = 0; i < 6200; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 1.2 + rng() * 4.2;
      const ry = 1.0 + rng() * 3.2;
      const rot = rng() * Math.PI;
      const shade = 56 + ((rng() * 78) | 0);
      aCtx.fillStyle = `rgba(${shade + 4}, ${shade}, ${shade - 6}, ${(0.42 + rng() * 0.42).toFixed(3)})`;
      drawWrappedEllipse(aCtx, S, x, y, rx, ry, rot);
      const hv = 160 + ((rng() * 68) | 0);
      hCtx.fillStyle = `rgba(${hv}, ${hv}, ${hv}, 0.56)`;
      drawWrappedEllipse(hCtx, S, x, y, rx, ry, rot);
    }

    // Scattered stray pine needles near track edges
    aCtx.lineCap = 'round';
    for (let i = 0; i < 1400; i++) {
      const edgeSide = rng() > 0.5 ? rng() * S * 0.2 : S * 0.8 + rng() * S * 0.2;
      const y = rng() * S;
      const ang = rng() * Math.PI * 2;
      const len = 6 + rng() * 13;
      aCtx.strokeStyle = rng() > 0.5 ? 'rgba(78, 52, 28, 0.55)' : 'rgba(46, 32, 18, 0.60)';
      aCtx.lineWidth = 1.0;
      drawWrappedSegment(aCtx, S, edgeSide, y, edgeSide + Math.cos(ang) * len, y + Math.sin(ang) * len);
    }

    // Glossy standing rainwater puddles pooled inside the wheel ruts (0.14 - 0.24 roughness)
    for (let i = 0; i < 10; i++) {
      const rutX = i % 2 === 0 ? S * 0.26 : S * 0.74;
      const x = rutX + (rng() - 0.5) * 40;
      const y = rng() * S;
      const rx = 44 + rng() * 64;
      const ry = 95 + rng() * 180;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(10, 11, 13, 0.54)', 'rgba(10, 11, 13, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.9, ry * 0.9, 'rgba(34, 34, 34, 0.94)', 'rgba(34, 34, 34, 0)');
      drawWrappedBlob(hCtx, S, x, y, rx * 0.82, ry * 0.82, 'rgba(92, 92, 92, 0.82)', 'rgba(92, 92, 92, 0)');
    }

    addSpeckleGrit(aCtx, S, rng, 6500, 0.22, 0.14, 2.0);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.9),
        normalScale: new THREE.Vector2(1.18, 1.18),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.5),
        aoMapIntensity: 0.75,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 3. mossyBark (1024) — deeply furrowed dark conifer bark with vertical rain
  //    streaks and damp mossy crevices
  // ==========================================================================
  const buildMossyBark = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3103);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Deep fissure dark bark base
    aCtx.fillStyle = '#1b1510';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#383838';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#d8d8d8';
    rCtx.fillRect(0, 0, S, S);

    // Raised vertical furrowed bark plates (seamless vertical wrapping)
    const ridgeCount = 26;
    const ridgeStep = S / ridgeCount;
    for (let i = 0; i < ridgeCount; i++) {
      const baseX = i * ridgeStep + (rng() - 0.5) * 10;
      const ridgeW = ridgeStep * (0.48 + rng() * 0.34);
      const segments = 16;
      const segH = S / segments;
      let drift = 0;

      for (let s = 0; s < segments; s++) {
        const y0 = s * segH;
        const nextDrift = s === segments - 1 ? 0 : drift + (rng() - 0.5) * 10;
        const cx = baseX + (drift + nextDrift) * 0.5;
        const w = ridgeW * (0.85 + rng() * 0.25);

        const tone = 44 + ((rng() * 28) | 0);
        const rCol = tone + 12;
        const gCol = tone + 2;
        const bCol = tone - 6;

        // Draw wrapped horizontally for seamless tiling
        for (const ox of [-S, 0, S]) {
          const px = cx + ox;
          if (px + w < 0 || px - w > S) continue;

          const grad = aCtx.createLinearGradient(px - w * 0.5, 0, px + w * 0.5, 0);
          grad.addColorStop(0, 'rgba(18, 13, 10, 0.85)');
          grad.addColorStop(0.25, `rgb(${rCol - 8}, ${gCol - 6}, ${bCol - 4})`);
          grad.addColorStop(0.55, `rgb(${rCol + 6}, ${gCol + 2}, ${bCol})`);
          grad.addColorStop(0.85, `rgb(${rCol - 10}, ${gCol - 8}, ${bCol - 6})`);
          grad.addColorStop(1, 'rgba(15, 11, 8, 0.85)');
          aCtx.fillStyle = grad;
          aCtx.fillRect(px - w * 0.5, y0, w, segH + 1);

          const hGrad = hCtx.createLinearGradient(px - w * 0.5, 0, px + w * 0.5, 0);
          hGrad.addColorStop(0, '#222222');
          hGrad.addColorStop(0.25, '#a8a8a8');
          hGrad.addColorStop(0.55, '#dcdcdc');
          hGrad.addColorStop(0.85, '#969696');
          hGrad.addColorStop(1, '#202020');
          hCtx.fillStyle = hGrad;
          hCtx.fillRect(px - w * 0.5, y0, w, segH + 1);
        }

        // Horizontal bark plate cracks
        if (rng() > 0.35) {
          for (const ox of [-S, 0, S]) {
            const px = cx + ox;
            if (px + w < 0 || px - w > S) continue;
            aCtx.fillStyle = 'rgba(12, 9, 7, 0.82)';
            aCtx.fillRect(px - w * 0.45, y0, w * 0.9, 2 + rng() * 3.5);
            hCtx.fillStyle = '#1a1a1a';
            hCtx.fillRect(px - w * 0.45, y0, w * 0.9, 3 + rng() * 4);
          }
        }

        drift = nextDrift;
      }
    }

    // Fine vertical bark fibers & scaly cracks
    for (let i = 0; i < 3600; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const len = 12 + rng() * 48;
      const dark = rng() > 0.38;
      aCtx.fillStyle = dark ? 'rgba(14, 10, 8, 0.42)' : 'rgba(92, 72, 54, 0.22)';
      aCtx.fillRect(x, y, 1.3 + rng() * 1.4, len);
      hCtx.fillStyle = dark ? 'rgba(42, 42, 42, 0.45)' : 'rgba(200, 200, 200, 0.32)';
      hCtx.fillRect(x, y, 1.4, len);
    }

    // Modulate with organic noise
    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;
    hCtx.globalAlpha = 0.22;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.2;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Vertical damp rain-runoff streaks (darkened bark + glossy wet sheen 0.20-0.32)
    for (let i = 0; i < 34; i++) {
      const sx = rng() * S;
      const sw = 6 + rng() * 26;
      const sy = rng() * S;
      const sh = 180 + rng() * 480;
      for (const oy of [-S, 0, S]) {
        const py = sy + oy;
        if (py + sh < 0 || py > S) continue;
        const ag = aCtx.createLinearGradient(sx, py, sx, py + sh);
        ag.addColorStop(0, 'rgba(10, 9, 8, 0)');
        ag.addColorStop(0.2, 'rgba(10, 9, 8, 0.46)');
        ag.addColorStop(0.8, 'rgba(10, 9, 8, 0.38)');
        ag.addColorStop(1, 'rgba(10, 9, 8, 0)');
        aCtx.fillStyle = ag;
        aCtx.fillRect(sx, py, sw, sh);

        const rg = rCtx.createLinearGradient(sx, py, sx, py + sh);
        rg.addColorStop(0, 'rgba(54, 54, 54, 0)');
        rg.addColorStop(0.2, 'rgba(54, 54, 54, 0.85)');
        rg.addColorStop(0.8, 'rgba(64, 64, 64, 0.78)');
        rg.addColorStop(1, 'rgba(54, 54, 54, 0)');
        rCtx.fillStyle = rg;
        rCtx.fillRect(sx, py, sw, sh);
      }
    }

    // Lush damp moss colonies clinging to furrows and damp patches
    for (let i = 0; i < 24; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 22 + rng() * 68;
      const ry = 42 + rng() * 115;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(34, 52, 22, 0.74)', 'rgba(34, 52, 22, 0)');
      drawWrappedBlob(aCtx, S, x + 6, y + 4, rx * 0.55, ry * 0.55, 'rgba(56, 80, 32, 0.58)', 'rgba(56, 80, 32, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.9, ry * 0.9, 'rgba(232, 232, 232, 0.72)', 'rgba(232, 232, 232, 0)');
    }

    // Subtle pale sage lichen flecks
    for (let i = 0; i < 45; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 5 + rng() * 14;
      const ry = 4 + rng() * 12;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(118, 128, 108, 0.34)', 'rgba(118, 128, 108, 0)');
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 3.5),
        normalScale: new THREE.Vector2(1.35, 1.35),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.75),
        aoMapIntensity: 0.82,
        metalness: 0.02,
      })
    );
  };

  // ==========================================================================
  // 4. wetBoulder (1024) — rain-slicked dark basalt/granite boulder with
  //    fractures, mineral grain, moss crevices, and wet specular sheen
  // ==========================================================================
  const buildWetBoulder = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3104);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#3f4346';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.38;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    aCtx.fillStyle = 'rgba(42, 46, 50, 0.38)';
    aCtx.fillRect(0, 0, S, S);

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.44;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.4;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.3;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Damp granite base roughness (~0.68 - 0.80)
    rCtx.fillStyle = '#bcbcbc';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.3;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Angular rock strata & faceted mineral patches
    for (let i = 0; i < 24; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 50 + rng() * 145;
      const ry = 35 + rng() * 110;
      const lighter = rng() > 0.5;
      drawWrappedBlob(
        aCtx,
        S,
        x,
        y,
        rx,
        ry,
        lighter ? 'rgba(92, 96, 98, 0.28)' : 'rgba(22, 24, 27, 0.38)',
        'rgba(40, 42, 45, 0)'
      );
      drawWrappedBlob(
        hCtx,
        S,
        x,
        y,
        rx * 0.85,
        ry * 0.85,
        lighter ? 'rgba(182, 182, 182, 0.34)' : 'rgba(72, 72, 72, 0.34)',
        'rgba(128, 128, 128, 0)'
      );
    }

    // Deep meandering rock fractures
    for (let c = 0; c < 10; c++) {
      let cx = rng() * S;
      let cy = rng() * S;
      let ang = rng() * Math.PI * 2;
      aCtx.strokeStyle = 'rgba(14, 15, 17, 0.82)';
      aCtx.lineWidth = 2.4 + rng() * 2.2;
      hCtx.strokeStyle = '#181818';
      hCtx.lineWidth = 4.2 + rng() * 2.4;
      for (let s = 0; s < 14; s++) {
        ang += (rng() - 0.5) * 0.85;
        const step = 14 + rng() * 26;
        const nx = cx + Math.cos(ang) * step;
        const ny = cy + Math.sin(ang) * step;
        drawWrappedSegment(aCtx, S, cx, cy, nx, ny);
        drawWrappedSegment(hCtx, S, cx, cy, nx, ny);
        cx = nx;
        cy = ny;
      }
    }

    // Granite quartz & dark mica mineral speckles
    addSpeckleGrit(aCtx, S, rng, 11000, 0.28, 0.2, 2.2);
    addSpeckleGrit(hCtx, S, rng, 8000, 0.28, 0.24, 2.0);

    // Rain-slicked wet patches (0.16 - 0.28 roughness)
    for (let i = 0; i < 12; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 64 + rng() * 155;
      const ry = 56 + rng() * 145;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(14, 17, 20, 0.42)', 'rgba(14, 17, 20, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.9, ry * 0.9, 'rgba(42, 42, 42, 0.90)', 'rgba(42, 42, 42, 0)');
    }

    // Damp moss & crusty pale lichen pockets
    for (let i = 0; i < 12; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 28 + rng() * 76;
      const ry = 24 + rng() * 68;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(38, 56, 26, 0.64)', 'rgba(38, 56, 26, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.88, ry * 0.88, 'rgba(230, 230, 230, 0.68)', 'rgba(230, 230, 230, 0)');
    }
    for (let i = 0; i < 18; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 10 + rng() * 28;
      const ry = 8 + rng() * 24;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(132, 140, 124, 0.34)', 'rgba(132, 140, 124, 0)');
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 3.1),
        normalScale: new THREE.Vector2(1.22, 1.22),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.55),
        aoMapIntensity: 0.76,
        metalness: 0.06,
      })
    );
  };

  // ==========================================================================
  // 5. weatheredTimber (1024) — rain-weathered rough-sawn cabin/bridge planks
  //    with wood grain, knots, plank gaps, moss seams, and damp streaks
  // ==========================================================================
  const buildWeatheredTimber = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3105);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#4c3e32';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, 0, S, S);

    // 6 horizontal rough-sawn planks with per-plank tone variation
    const planks = 6;
    const plankH = S / planks;
    for (let p = 0; p < planks; p++) {
      const py = p * plankH;
      const toneShift = Math.round((rng() - 0.5) * 26);
      const r = 74 + toneShift;
      const g = 62 + Math.round(toneShift * 0.85);
      const b = 50 + Math.round(toneShift * 0.72);
      aCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      aCtx.fillRect(0, py, S, plankH);

      // Horizontal wood grain fibers within plank
      for (let i = 0; i < 120; i++) {
        const y = py + rng() * plankH;
        const h = 1.0 + rng() * 3.8;
        const dark = rng() > 0.44;
        aCtx.fillStyle = dark
          ? `rgba(24, 17, 12, ${(0.09 + rng() * 0.22).toFixed(3)})`
          : `rgba(128, 114, 98, ${(0.06 + rng() * 0.14).toFixed(3)})`;
        aCtx.fillRect(0, y, S, h);

        hCtx.fillStyle = dark ? 'rgba(84, 84, 84, 0.26)' : 'rgba(166, 166, 166, 0.22)';
        hCtx.fillRect(0, y, S, h);

        rCtx.fillStyle = dark ? 'rgba(222, 222, 222, 0.2)' : 'rgba(168, 168, 168, 0.18)';
        rCtx.fillRect(0, y, S, h);
      }

      // 1-2 wood knots per plank
      const knots = 1 + ((rng() * 2) | 0);
      for (let k = 0; k < knots; k++) {
        const kx = 40 + rng() * (S - 80);
        const ky = py + 24 + rng() * (plankH - 48);
        const krx = 12 + rng() * 18;
        const kry = 6 + rng() * 9;
        drawWrappedBlob(aCtx, S, kx, ky, krx, kry, 'rgba(26, 16, 10, 0.82)', 'rgba(26, 16, 10, 0)');
        drawWrappedBlob(hCtx, S, kx, ky, krx, kry, 'rgba(42, 42, 42, 0.72)', 'rgba(42, 42, 42, 0)');
      }

      // Vertical butt joint + rusted nail heads
      const jointX = Math.round(((p * 0.37 + 0.18) % 1) * S);
      aCtx.fillStyle = 'rgba(14, 10, 8, 0.78)';
      aCtx.fillRect(jointX, py, 4, plankH);
      hCtx.fillStyle = '#1c1c1c';
      hCtx.fillRect(jointX, py, 5, plankH);

      for (const nxOff of [-16, 18]) {
        for (const nyFrac of [0.28, 0.72]) {
          const nx = (jointX + nxOff + S) % S;
          const ny = py + plankH * nyFrac;
          aCtx.fillStyle = '#241b16';
          aCtx.beginPath();
          aCtx.arc(nx, ny, 4.2, 0, Math.PI * 2);
          aCtx.fill();
          // Rust drip below nail
          const rg = aCtx.createLinearGradient(nx, ny, nx, ny + 26);
          rg.addColorStop(0, 'rgba(84, 38, 18, 0.42)');
          rg.addColorStop(1, 'rgba(84, 38, 18, 0)');
          aCtx.fillStyle = rg;
          aCtx.fillRect(nx - 3, ny, 6, 26);
          hCtx.fillStyle = '#363636';
          hCtx.beginPath();
          hCtx.arc(nx, ny, 4.5, 0, Math.PI * 2);
          hCtx.fill();
        }
      }

      // Horizontal plank gap + damp moss/grime along seam
      aCtx.fillStyle = 'rgba(14, 11, 8, 0.88)';
      aCtx.fillRect(0, py, S, 5);
      hCtx.fillStyle = '#141414';
      hCtx.fillRect(0, py, S, 7);
      rCtx.fillStyle = '#ececec';
      rCtx.fillRect(0, py, S, 7);

      const mossGrad = aCtx.createLinearGradient(0, py + 5, 0, py + 24);
      mossGrad.addColorStop(0, 'rgba(36, 52, 24, 0.38)');
      mossGrad.addColorStop(1, 'rgba(36, 52, 24, 0)');
      aCtx.fillStyle = mossGrad;
      aCtx.fillRect(0, py + 5, S, 19);
    }

    // Damp rain-slicked streaks
    for (let i = 0; i < 16; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 38 + rng() * 90;
      const ry = 70 + rng() * 170;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(18, 15, 12, 0.36)', 'rgba(18, 15, 12, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.88, ry * 0.88, 'rgba(54, 54, 54, 0.82)', 'rgba(54, 54, 54, 0)');
    }

    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.5),
        normalScale: new THREE.Vector2(1.12, 1.12),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.5),
        aoMapIntensity: 0.72,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 6. bunkerConcrete (1024) — weathered poured-in-place forest bunker concrete
  //    with formwork seams, tie-rod holes, rust/rain streaks, and damp algae
  // ==========================================================================
  const buildBunkerConcrete = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3106);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#5e625e';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.38;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.2;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.28;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.44;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.36;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#d6d6d6';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.24;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Formwork pour bands (4 horizontal courses)
    const rows = 4;
    const rowH = S / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      aCtx.fillStyle = r % 2 === 0 ? 'rgba(220, 224, 218, 0.04)' : 'rgba(18, 20, 18, 0.05)';
      aCtx.fillRect(0, y, S, rowH);

      aCtx.fillStyle = 'rgba(26, 28, 26, 0.62)';
      aCtx.fillRect(0, y, S, 4);
      hCtx.fillStyle = '#282828';
      hCtx.fillRect(0, y, S, 6);

      // Tie-rod cone holes with rust/grime streaks underneath
      for (const tx of [S * 0.25, S * 0.75]) {
        const ty = y + rowH * 0.5;
        aCtx.fillStyle = '#1c1e1c';
        aCtx.beginPath();
        aCtx.arc(tx, ty, 7.5, 0, Math.PI * 2);
        aCtx.fill();
        hCtx.fillStyle = '#121212';
        hCtx.beginPath();
        hCtx.arc(tx, ty, 8.5, 0, Math.PI * 2);
        hCtx.fill();

        const streakH = 120 + rng() * 140;
        const sg = aCtx.createLinearGradient(tx, ty, tx, ty + streakH);
        sg.addColorStop(0, 'rgba(66, 38, 20, 0.45)');
        sg.addColorStop(0.4, 'rgba(34, 32, 26, 0.26)');
        sg.addColorStop(1, 'rgba(34, 32, 26, 0)');
        aCtx.fillStyle = sg;
        aCtx.fillRect(tx - 6, ty, 12, streakH);
      }
    }

    // Damp algae/moss runoff patches & wet rain sheen
    for (let i = 0; i < 14; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 50 + rng() * 120;
      const ry = 80 + rng() * 180;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(32, 46, 26, 0.36)', 'rgba(32, 46, 26, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.85, ry * 0.85, 'rgba(58, 58, 58, 0.78)', 'rgba(58, 58, 58, 0)');
    }

    // Hairline concrete shrinkage cracks
    for (let c = 0; c < 6; c++) {
      let cx = rng() * S;
      let cy = rng() * S;
      let ang = rng() * Math.PI * 2;
      aCtx.strokeStyle = 'rgba(20, 22, 20, 0.68)';
      aCtx.lineWidth = 1.6;
      hCtx.strokeStyle = '#202020';
      hCtx.lineWidth = 2.6;
      for (let s = 0; s < 12; s++) {
        ang += (rng() - 0.5) * 0.8;
        const nx = cx + Math.cos(ang) * (14 + rng() * 22);
        const ny = cy + Math.sin(ang) * (14 + rng() * 22);
        drawWrappedSegment(aCtx, S, cx, cy, nx, ny);
        drawWrappedSegment(hCtx, S, cx, cy, nx, ny);
        cx = nx;
        cy = ny;
      }
    }

    addSpeckleGrit(aCtx, S, rng, 8500, 0.22, 0.14, 2.0);
    addSpeckleGrit(hCtx, S, rng, 6500, 0.26, 0.22, 1.8);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.7),
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.5),
        aoMapIntensity: 0.76,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 7. corrugatedTin (512) — weathered galvanized corrugated sheet metal with
  //    sinusoidal ribs, oxidized zinc mottling, rust patches, and wet sheen
  // ==========================================================================
  const buildCorrugatedTin = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3107);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#62686c';
    aCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#6e6e6e';
    rCtx.fillRect(0, 0, S, S);

    // Sinusoidal vertical corrugation ribs (16 waves across 512px)
    const waves = 16;
    for (let x = 0; x < S; x++) {
      const wave = Math.sin((x / S) * Math.PI * 2 * waves);
      const hVal = Math.round(128 + wave * 96);
      hCtx.fillStyle = `rgb(${hVal}, ${hVal}, ${hVal})`;
      hCtx.fillRect(x, 0, 1, S);

      // Subtle valley shadowing & crest highlight in albedo
      const shade = Math.round(wave * 18);
      if (shade < 0) {
        aCtx.fillStyle = `rgba(14, 16, 18, ${((-shade) / 90).toFixed(3)})`;
      } else {
        aCtx.fillStyle = `rgba(210, 218, 224, ${(shade / 150).toFixed(3)})`;
      }
      aCtx.fillRect(x, 0, 1, S);
    }

    // Galvanized zinc spangle mottling
    aCtx.globalAlpha = 0.2;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;
    rCtx.globalAlpha = 0.24;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Horizontal sheet overlap seam & fastener heads
    aCtx.fillStyle = 'rgba(18, 16, 15, 0.72)';
    aCtx.fillRect(0, S * 0.5, S, 4);
    hCtx.fillStyle = '#262626';
    hCtx.fillRect(0, S * 0.5, S, 5);
    for (let i = 0; i < waves; i++) {
      const rx = (i + 0.25) * (S / waves);
      aCtx.fillStyle = '#3b2416';
      aCtx.beginPath();
      aCtx.arc(rx, S * 0.5 - 10, 3.0, 0, Math.PI * 2);
      aCtx.fill();
      hCtx.fillStyle = '#e8e8e8';
      hCtx.beginPath();
      hCtx.arc(rx, S * 0.5 - 10, 3.0, 0, Math.PI * 2);
      hCtx.fill();
    }

    // Oxidized rust patches & vertical rust streaks (rough matte rust vs slick wet tin)
    for (let i = 0; i < 14; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 18 + rng() * 58;
      const ry = 28 + rng() * 88;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(104, 48, 22, 0.68)', 'rgba(104, 48, 22, 0)');
      drawWrappedBlob(aCtx, S, x + 5, y + 6, rx * 0.5, ry * 0.5, 'rgba(72, 30, 14, 0.62)', 'rgba(72, 30, 14, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.9, ry * 0.9, 'rgba(226, 226, 226, 0.85)', 'rgba(226, 226, 226, 0)');
    }

    // Wet rain sheen streaks
    for (let i = 0; i < 8; i++) {
      const x = rng() * S;
      const y = rng() * S;
      drawWrappedBlob(rCtx, S, x, y, 28 + rng() * 50, 60 + rng() * 110, 'rgba(42, 42, 42, 0.80)', 'rgba(42, 42, 42, 0)');
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.8),
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.35),
        aoMapIntensity: 0.65,
        metalness: 0.68,
      })
    );
  };

  // ==========================================================================
  // 8. pineCanopy (1024) — ultra-detailed alpha-cutout conifer needle bough
  //    spray with crisp individual pine needles, woody lateral twigs, tiny
  //    scaly pine cones, subtle wet sheen variation, Scharr normals & AO
  // ==========================================================================
  const buildPineCanopy = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3108);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Alpha-cutout transparent background on albedo; low height & matte default on H/R
    aCtx.clearRect(0, 0, S, S);
    hCtx.fillStyle = '#242424';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, 0, S, S);

    interface TwigSeg {
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      thickness: number;
      needleLen: number;
      density: number;
      isLateral: boolean;
    }

    const twigs: TwigSeg[] = [];

    // Main central woody bough spine (bottom attachment v=0 -> feathery tip v=1)
    const spinePts: Array<[number, number]> = [
      [S * 0.5, S * 0.99],
      [S * 0.506, S * 0.78],
      [S * 0.494, S * 0.56],
      [S * 0.504, S * 0.34],
      [S * 0.5, S * 0.1],
    ];
    for (let i = 0; i < spinePts.length - 1; i++) {
      const t = i / (spinePts.length - 1);
      twigs.push({
        x0: spinePts[i][0],
        y0: spinePts[i][1],
        x1: spinePts[i + 1][0],
        y1: spinePts[i + 1][1],
        thickness: 12.0 - t * 7.2,
        needleLen: 68 - t * 22,
        density: 58,
        isLateral: false,
      });
    }

    // 8 pairs of alternating lateral conifer sub-branches + secondary side-sprigs
    const branchPairs = 8;
    for (let p = 0; p < branchPairs; p++) {
      const frac = p / (branchPairs - 1); // 0 = near base, 1 = near tip
      const baseY = S * (0.91 - frac * 0.74);
      // Natural teardrop-triangular conifer bough envelope
      const env = Math.sin(Math.pow(1 - frac * 0.88, 0.85) * Math.PI * 0.78);
      const maxReach = S * (0.14 + 0.35 * env);

      for (const side of [-1, 1]) {
        const yOff = side > 0 ? -S * 0.02 : 0;
        const sx = S * 0.5 + (rng() - 0.5) * 8;
        const sy = Math.max(S * 0.13, Math.min(S * 0.95, baseY + yOff));
        const reach = maxReach * (0.86 + rng() * 0.24);
        const angleUp = 0.4 + frac * 0.48 + (rng() - 0.5) * 0.14;
        const ex = Math.max(S * 0.04, Math.min(S * 0.96, sx + side * Math.cos(angleUp) * reach));
        const ey = Math.max(S * 0.04, sy - Math.sin(angleUp) * reach * 0.92);

        twigs.push({
          x0: sx,
          y0: sy,
          x1: ex,
          y1: ey,
          thickness: Math.max(3.2, 8.2 - frac * 4.4),
          needleLen: 58 - frac * 20,
          density: Math.round(48 - frac * 14),
          isLateral: true,
        });

        // Secondary sub-twigs branching off the wider lower/mid lateral branches
        if (frac < 0.82) {
          const subCount = frac < 0.48 ? 2 : 1;
          for (let sb = 0; sb < subCount; sb++) {
            const st = 0.34 + sb * 0.31 + (rng() - 0.5) * 0.08;
            const mx = sx + (ex - sx) * st;
            const my = sy + (ey - sy) * st;
            const subSide = sb % 2 === 0 ? 1 : -1;
            const mainAng = Math.atan2(ey - sy, ex - sx);
            const subAng = mainAng + subSide * (0.46 + rng() * 0.28);
            const subLen = reach * (0.38 + rng() * 0.2);
            const subEx = Math.max(S * 0.03, Math.min(S * 0.97, mx + Math.cos(subAng) * subLen));
            const subEy = Math.max(S * 0.03, Math.min(S * 0.97, my + Math.sin(subAng) * subLen));
            twigs.push({
              x0: mx,
              y0: my,
              x1: subEx,
              y1: subEy,
              thickness: 2.8,
              needleLen: 42 - frac * 12,
              density: 28,
              isLateral: false,
            });
          }
        }
      }
    }

    aCtx.lineCap = 'round';
    hCtx.lineCap = 'round';
    rCtx.lineCap = 'round';

    const drawNeedlePass = (pass: 0 | 1 | 2): void => {
      for (const tw of twigs) {
        const dx = tw.x1 - tw.x0;
        const dy = tw.y1 - tw.y0;
        const segAng = Math.atan2(dy, dx);
        const count = Math.round(tw.density * (pass === 0 ? 1.0 : pass === 1 ? 1.2 : 0.95));

        for (let i = 0; i < count; i++) {
          const t = (i + rng() * 0.85) / Math.max(1, count);
          const ox = tw.x0 + dx * t;
          const oy = tw.y0 + dy * t;
          const side = i % 2 === 0 ? 1 : -1;
          // Crisp radiating individual pine needles splaying forward along the twig
          const splay = side * (0.35 + rng() * 0.74) + (rng() - 0.5) * 0.2;
          const ang = segAng + splay;
          const tipTaper = 1.0 - t * 0.28;
          const len =
            tw.needleLen *
            tipTaper *
            (0.66 + rng() * 0.56) *
            (pass === 0 ? 1.08 : pass === 2 ? 0.92 : 1.0);
          const nx = ox + Math.cos(ang) * len;
          const ny = oy + Math.sin(ang) * len;

          let r: number;
          let g: number;
          let b: number;
          let lw: number;
          let hv: number;
          let rv: number;

          if (pass === 0) {
            // Deep shadowed inner conifer needles (builds lush dark core)
            r = Math.round(12 + rng() * 10);
            g = Math.round(26 + rng() * 16);
            b = Math.round(13 + rng() * 9);
            lw = 4.4 + rng() * 2.2;
            hv = Math.round(80 + rng() * 38);
            rv = Math.round(172 + rng() * 34);
          } else if (pass === 1) {
            // Mid-layer Douglas fir needles
            r = Math.round(19 + rng() * 15);
            g = Math.round(45 + rng() * 26);
            b = Math.round(19 + rng() * 13);
            lw = 2.9 + rng() * 1.5;
            hv = Math.round(136 + rng() * 52);
            rv = Math.round(108 + rng() * 42);
          } else {
            // Crisp individual rain-wet outer needle tips & emerald-olive highlights
            const tipBoost = t > 0.55 ? 1.18 : 1.0;
            const wetDrop = rng() > 0.82;
            r = Math.min(255, Math.round((28 + rng() * 22) * tipBoost));
            g = Math.min(255, Math.round((62 + rng() * 34) * tipBoost));
            b = Math.min(255, Math.round((25 + rng() * 16) * tipBoost));
            lw = 1.85 + rng() * 1.15;
            hv = Math.round(198 + rng() * 54);
            rv = wetDrop ? Math.round(34 + rng() * 26) : Math.round(62 + rng() * 48);
          }

          aCtx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
          aCtx.lineWidth = lw;
          aCtx.beginPath();
          aCtx.moveTo(ox, oy);
          aCtx.lineTo(nx, ny);
          aCtx.stroke();

          hCtx.strokeStyle = `rgb(${hv}, ${hv}, ${hv})`;
          hCtx.lineWidth = lw + 0.8;
          hCtx.beginPath();
          hCtx.moveTo(ox, oy);
          hCtx.lineTo(nx, ny);
          hCtx.stroke();

          rCtx.strokeStyle = `rgb(${rv}, ${rv}, ${rv})`;
          rCtx.lineWidth = lw + 0.6;
          rCtx.beginPath();
          rCtx.moveTo(ox, oy);
          rCtx.lineTo(nx, ny);
          rCtx.stroke();
        }
      }
    };

    // Pass 0: deep shadow needle bed
    drawNeedlePass(0);

    // Woody dark-brown bough stem & lateral twigs peeking between needles
    for (const tw of twigs) {
      aCtx.strokeStyle = '#2d1f14';
      aCtx.lineWidth = tw.thickness;
      aCtx.beginPath();
      aCtx.moveTo(tw.x0, tw.y0);
      aCtx.lineTo(tw.x1, tw.y1);
      aCtx.stroke();

      // Subtle bark highlight along stem centerline
      aCtx.strokeStyle = '#4c3624';
      aCtx.lineWidth = Math.max(1.4, tw.thickness * 0.42);
      aCtx.beginPath();
      aCtx.moveTo(tw.x0, tw.y0);
      aCtx.lineTo(tw.x1, tw.y1);
      aCtx.stroke();

      hCtx.strokeStyle = '#a2a2a2';
      hCtx.lineWidth = tw.thickness + 1.6;
      hCtx.beginPath();
      hCtx.moveTo(tw.x0, tw.y0);
      hCtx.lineTo(tw.x1, tw.y1);
      hCtx.stroke();

      rCtx.strokeStyle = '#d6d6d6';
      rCtx.lineWidth = tw.thickness + 1.0;
      rCtx.beginPath();
      rCtx.moveTo(tw.x0, tw.y0);
      rCtx.lineTo(tw.x1, tw.y1);
      rCtx.stroke();
    }

    // Pass 1 & 2: mid-body & wet feathery outer needle tips over the twigs
    drawNeedlePass(1);
    drawNeedlePass(2);

    // Tiny scaly Douglas-fir pine cones nestled along mid & lower lateral woody twigs
    const drawPineCone = (cx: number, cy: number, ang: number, len: number, wid: number): void => {
      const drawConeOn = (
        ctx: CanvasRenderingContext2D,
        baseFill: string,
        scaleStroke: string,
        scaleHighlight: string
      ): void => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        ctx.fillStyle = baseFill;
        ctx.beginPath();
        ctx.ellipse(len * 0.42, 0, len * 0.5, wid * 0.5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Overlapping woody cone scales
        const rows = 5;
        for (let r = 0; r < rows; r++) {
          const rx = len * (0.14 + r * 0.16);
          const rw = wid * (0.44 - Math.abs(r - 2) * 0.08);
          ctx.strokeStyle = scaleStroke;
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.arc(rx, 0, Math.max(2.5, rw), -Math.PI * 0.45, Math.PI * 0.45);
          ctx.stroke();

          ctx.strokeStyle = scaleHighlight;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(rx + 1.8, 0, Math.max(2.0, rw * 0.85), -Math.PI * 0.38, Math.PI * 0.38);
          ctx.stroke();
        }
        ctx.restore();
      };

      drawConeOn(aCtx, '#3f2a1a', '#24160c', '#6a4a30');
      drawConeOn(hCtx, '#cccccc', '#909090', '#f0f0f0');
      drawConeOn(rCtx, '#989898', '#c6c6c6', '#6e6e6e');
    };

    const lateralTwigs = twigs.filter((t) => t.isLateral);
    for (let i = 0; i < lateralTwigs.length; i++) {
      if (i % 2 !== 0 || i >= lateralTwigs.length - 2) continue;
      const tw = lateralTwigs[i];
      const ct = 0.28 + rng() * 0.36;
      const cx = tw.x0 + (tw.x1 - tw.x0) * ct;
      const cy = tw.y0 + (tw.y1 - tw.y0) * ct;
      const coneAng = Math.atan2(tw.y1 - tw.y0, tw.x1 - tw.x0) + (rng() > 0.5 ? 0.55 : -0.55);
      drawPineCone(cx, cy, coneAng, 26 + rng() * 14, 15 + rng() * 7);
    }

    // Feathery crown tip tuft at the very apex of the bough
    for (let i = 0; i < 42; i++) {
      const ang = -Math.PI * 0.5 + (rng() - 0.5) * 1.45;
      const len = 26 + rng() * 44;
      const ox = S * 0.5 + (rng() - 0.5) * 16;
      const oy = S * 0.11 + rng() * 24;
      const nx = ox + Math.cos(ang) * len;
      const ny = Math.max(8, oy + Math.sin(ang) * len);
      const r = Math.round(28 + rng() * 20);
      const g = Math.round(62 + rng() * 32);
      const b = Math.round(24 + rng() * 14);
      aCtx.strokeStyle = `rgb(${r}, ${g}, ${b})`;
      aCtx.lineWidth = 2.0 + rng() * 1.3;
      aCtx.beginPath();
      aCtx.moveTo(ox, oy);
      aCtx.lineTo(nx, ny);
      aCtx.stroke();

      hCtx.strokeStyle = '#dedede';
      hCtx.lineWidth = 3.0;
      hCtx.beginPath();
      hCtx.moveTo(ox, oy);
      hCtx.lineTo(nx, ny);
      hCtx.stroke();

      rCtx.strokeStyle = '#545454';
      rCtx.lineWidth = 2.8;
      rCtx.beginPath();
      rCtx.moveTo(ox, oy);
      rCtx.lineTo(nx, ny);
      rCtx.stroke();
    }

    const albedoMap = toTexture(aC, true);
    const normalMap = heightToNormalTexture(hC, 3.1);
    const roughnessMap = toTexture(rC, false);
    const aoMap = heightToAOTexture(hC, 1.4);

    for (const t of [albedoMap, normalMap, roughnessMap, aoMap]) {
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: albedoMap,
        normalMap,
        normalScale: new THREE.Vector2(1.28, 1.28),
        roughnessMap,
        roughness: 1.0,
        aoMap,
        aoMapIntensity: 0.68,
        metalness: 0.02,
        alphaTest: 0.38,
        side: THREE.DoubleSide,
      })
    );
  };

  // ==========================================================================
  // 8b. understoryCanopy (512) — alpha-cutout mossy Pacific Northwest red-alder
  //     & understory sapling leaf bough spray with serrated ovate leaves, veins,
  //     forked mossy stems, Scharr normals & rain-wet sheen
  // ==========================================================================
  const buildUnderstoryCanopy = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3188);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.clearRect(0, 0, S, S);
    hCtx.fillStyle = '#242424';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#c4c4c4';
    rCtx.fillRect(0, 0, S, S);

    interface AlderStem {
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      w: number;
    }

    const stems: AlderStem[] = [];
    // Main slender forked alder shoot
    const mainPts: Array<[number, number]> = [
      [S * 0.5, S * 0.98],
      [S * 0.49, S * 0.72],
      [S * 0.51, S * 0.46],
      [S * 0.5, S * 0.16],
    ];
    for (let i = 0; i < mainPts.length - 1; i++) {
      stems.push({
        x0: mainPts[i][0],
        y0: mainPts[i][1],
        x1: mainPts[i + 1][0],
        y1: mainPts[i + 1][1],
        w: 4.6 - i * 1.1,
      });
    }

    // 6 alternating lateral alder twigs
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const frac = i / 5;
      const sx = S * 0.5 + (rng() - 0.5) * 6;
      const sy = S * (0.84 - frac * 0.56);
      const reach = S * (0.24 + (1 - Math.abs(frac - 0.45)) * 0.16);
      const ang = (side > 0 ? -0.45 : Math.PI + 0.45) - side * frac * 0.35 + (rng() - 0.5) * 0.2;
      const ex = Math.max(S * 0.08, Math.min(S * 0.92, sx + Math.cos(ang) * reach));
      const ey = Math.max(S * 0.08, Math.min(S * 0.92, sy + Math.sin(ang) * reach));
      stems.push({ x0: sx, y0: sy, x1: ex, y1: ey, w: 2.8 - frac * 0.8 });
    }

    aCtx.lineCap = 'round';
    hCtx.lineCap = 'round';
    rCtx.lineCap = 'round';

    const drawAlderLeaf = (
      lx: number,
      ly: number,
      ang: number,
      len: number,
      wid: number,
      layer: 0 | 1
    ): void => {
      const drawShape = (ctx: CanvasRenderingContext2D): void => {
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(len * 0.25, -wid * 0.62, len * 0.72, -wid * 0.48, len, 0);
        ctx.bezierCurveTo(len * 0.72, wid * 0.48, len * 0.25, wid * 0.62, 0, 0);
        ctx.closePath();
      };

      // Albedo leaf fill with mossy Pacific NW olive-emerald variation
      const shade = layer === 0 ? 0.72 : 1.0;
      const warmShift = rng();
      const r = Math.min(255, Math.round((28 + warmShift * 26) * shade));
      const g = Math.min(255, Math.round((58 + rng() * 34) * shade));
      const b = Math.min(255, Math.round((20 + rng() * 14) * shade));

      aCtx.save();
      aCtx.translate(lx, ly);
      aCtx.rotate(ang);
      drawShape(aCtx);
      aCtx.fillStyle = `rgb(${r}, ${g}, ${b})`;
      aCtx.fill();

      // Subtle darker leaf margin + lighter central midrib & lateral veins
      aCtx.strokeStyle = `rgba(${Math.max(0, r - 14)}, ${Math.max(0, g - 20)}, ${Math.max(0, b - 10)}, 0.8)`;
      aCtx.lineWidth = 1.2;
      aCtx.stroke();

      aCtx.strokeStyle = `rgba(${Math.min(255, r + 24)}, ${Math.min(255, g + 30)}, ${Math.min(255, b + 14)}, 0.62)`;
      aCtx.lineWidth = 1.1;
      aCtx.beginPath();
      aCtx.moveTo(len * 0.06, 0);
      aCtx.lineTo(len * 0.9, 0);
      for (let v = 1; v <= 3; v++) {
        const vx = len * (v * 0.22);
        const vw = wid * (0.34 - v * 0.04);
        aCtx.moveTo(vx, 0);
        aCtx.lineTo(vx + len * 0.14, -vw);
        aCtx.moveTo(vx, 0);
        aCtx.lineTo(vx + len * 0.14, vw);
      }
      aCtx.stroke();
      aCtx.restore();

      // Heightfield leaf cushion & raised midrib
      const hv = layer === 0 ? Math.round(115 + rng() * 35) : Math.round(178 + rng() * 56);
      hCtx.save();
      hCtx.translate(lx, ly);
      hCtx.rotate(ang);
      drawShape(hCtx);
      hCtx.fillStyle = `rgb(${hv}, ${hv}, ${hv})`;
      hCtx.fill();
      hCtx.strokeStyle = `rgb(${Math.min(255, hv + 26)}, ${Math.min(255, hv + 26)}, ${Math.min(255, hv + 26)})`;
      hCtx.lineWidth = 1.6;
      hCtx.beginPath();
      hCtx.moveTo(len * 0.05, 0);
      hCtx.lineTo(len * 0.9, 0);
      hCtx.stroke();
      hCtx.restore();

      // Rain-wet waxy leaf roughness (glossy upper leaves, damp matte underside)
      const rv = layer === 0 ? Math.round(138 + rng() * 34) : Math.round(62 + rng() * 48);
      rCtx.save();
      rCtx.translate(lx, ly);
      rCtx.rotate(ang);
      drawShape(rCtx);
      rCtx.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
      rCtx.fill();
      rCtx.restore();
    };

    // Pass 0: deeper shadowed background leaves
    for (const st of stems) {
      const dx = st.x1 - st.x0;
      const dy = st.y1 - st.y0;
      const baseAng = Math.atan2(dy, dx);
      for (let k = 0; k < 5; k++) {
        const t = 0.22 + (k / 4) * 0.76;
        const side = k % 2 === 0 ? 1 : -1;
        const lx = st.x0 + dx * t;
        const ly = st.y0 + dy * t;
        drawAlderLeaf(
          lx,
          ly,
          baseAng + side * (0.45 + rng() * 0.45),
          40 + rng() * 22,
          24 + rng() * 12,
          0
        );
      }
    }

    // Draw mossy alder stems
    for (const st of stems) {
      aCtx.strokeStyle = '#342c20';
      aCtx.lineWidth = st.w;
      aCtx.beginPath();
      aCtx.moveTo(st.x0, st.y0);
      aCtx.lineTo(st.x1, st.y1);
      aCtx.stroke();

      aCtx.strokeStyle = '#475432';
      aCtx.lineWidth = Math.max(1.0, st.w * 0.42);
      aCtx.beginPath();
      aCtx.moveTo(st.x0, st.y0);
      aCtx.lineTo(st.x1, st.y1);
      aCtx.stroke();

      hCtx.strokeStyle = '#9c9c9c';
      hCtx.lineWidth = st.w + 1.0;
      hCtx.beginPath();
      hCtx.moveTo(st.x0, st.y0);
      hCtx.lineTo(st.x1, st.y1);
      hCtx.stroke();

      rCtx.strokeStyle = '#d4d4d4';
      rCtx.lineWidth = st.w + 0.6;
      rCtx.beginPath();
      rCtx.moveTo(st.x0, st.y0);
      rCtx.lineTo(st.x1, st.y1);
      rCtx.stroke();
    }

    // Pass 1: foreground rain-glistening mossy alder leaves + apex leaf cluster
    for (const st of stems) {
      const dx = st.x1 - st.x0;
      const dy = st.y1 - st.y0;
      const baseAng = Math.atan2(dy, dx);
      for (let k = 0; k < 5; k++) {
        const t = 0.18 + (k / 4) * 0.8;
        const side = k % 2 === 0 ? -1 : 1;
        const lx = st.x0 + dx * t;
        const ly = st.y0 + dy * t;
        drawAlderLeaf(
          lx,
          ly,
          baseAng + side * (0.38 + rng() * 0.42),
          36 + rng() * 22,
          22 + rng() * 12,
          1
        );
      }
      // Terminal leaf at twig tip
      drawAlderLeaf(st.x1, st.y1, baseAng + (rng() - 0.5) * 0.25, 34 + rng() * 16, 20 + rng() * 9, 1);
    }

    const albedoMap = toTexture(aC, true);
    const normalMap = heightToNormalTexture(hC, 2.5);
    const roughnessMap = toTexture(rC, false);
    const aoMap = heightToAOTexture(hC, 1.3);

    for (const t of [albedoMap, normalMap, roughnessMap, aoMap]) {
      t.wrapS = THREE.ClampToEdgeWrapping;
      t.wrapT = THREE.ClampToEdgeWrapping;
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: albedoMap,
        normalMap,
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap,
        roughness: 1.0,
        aoMap,
        aoMapIntensity: 0.62,
        metalness: 0.02,
        alphaTest: 0.38,
        side: THREE.DoubleSide,
      })
    );
  };

  // ==========================================================================
  // 9. creekWater (512) — dark cold forest creek water with flowing ripples,
  //    subtle foam wisps, and glossy reflective surface
  // ==========================================================================
  const buildCreekWater = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3109);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Deep forest-creek slate/peat-green water
    aCtx.fillStyle = '#121e1c';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.32;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.42;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Mirror-glossy wet water surface (0.08 - 0.16 roughness)
    rCtx.fillStyle = '#222222';
    rCtx.fillRect(0, 0, S, S);

    // Flowing directional current ripples
    for (let i = 0; i < 42; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 28 + rng() * 74;
      const ry = 6 + rng() * 14;
      const bright = rng() > 0.45;
      drawWrappedBlob(
        hCtx,
        S,
        x,
        y,
        rx,
        ry,
        bright ? 'rgba(196, 196, 196, 0.36)' : 'rgba(62, 62, 62, 0.36)',
        'rgba(128, 128, 128, 0)'
      );
      drawWrappedBlob(
        aCtx,
        S,
        x,
        y,
        rx,
        ry,
        bright ? 'rgba(34, 52, 48, 0.24)' : 'rgba(8, 14, 13, 0.28)',
        'rgba(18, 30, 28, 0)'
      );
    }

    // Subtle organic creek foam wisps
    for (let i = 0; i < 16; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 14 + rng() * 34;
      const ry = 3 + rng() * 7;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(155, 168, 162, 0.18)', 'rgba(155, 168, 162, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx, ry, 'rgba(92, 92, 92, 0.45)', 'rgba(92, 92, 92, 0)');
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.9),
        normalScale: new THREE.Vector2(0.78, 0.78),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 0.8),
        aoMapIntensity: 0.35,
        metalness: 0.14,
        transparent: true,
        opacity: 0.88,
      })
    );
  };

  // ==========================================================================
  // 10. steelTarget (512) — reactive AR500 outdoor forest range steel target
  //     with painted bullseye, lead impact splatters, and damp weathering
  // ==========================================================================
  const buildSteelTarget = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3110);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#c2bdb0';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.2;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#9a9a9a';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.2;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Tactical center-mass crimson ring
    aCtx.strokeStyle = 'rgba(168, 42, 32, 0.70)';
    aCtx.lineWidth = 6;
    aCtx.beginPath();
    aCtx.arc(S * 0.5, S * 0.5, S * 0.22, 0, Math.PI * 2);
    aCtx.stroke();

    // Prior bullet lead-splatter impacts & bright steel chips
    for (let i = 0; i < 30; i++) {
      const x = S * 0.2 + rng() * S * 0.6;
      const y = S * 0.2 + rng() * S * 0.6;
      const r = 4 + rng() * 14;
      const g = aCtx.createRadialGradient(x, y, 1, x, y, r);
      g.addColorStop(0, 'rgba(32, 35, 40, 0.88)');
      g.addColorStop(0.55, 'rgba(84, 88, 92, 0.48)');
      g.addColorStop(1, 'rgba(84, 88, 92, 0)');
      aCtx.fillStyle = g;
      aCtx.beginPath();
      aCtx.arc(x, y, r, 0, Math.PI * 2);
      aCtx.fill();

      hCtx.fillStyle = 'rgba(54, 54, 54, 0.62)';
      hCtx.beginPath();
      hCtx.arc(x, y, r * 0.45, 0, Math.PI * 2);
      hCtx.fill();

      rCtx.fillStyle = 'rgba(56, 56, 56, 0.72)';
      rCtx.beginPath();
      rCtx.arc(x, y, r * 0.55, 0, Math.PI * 2);
      rCtx.fill();
    }

    // Light outdoor rust & wet rain streaks
    for (let i = 0; i < 6; i++) {
      drawWrappedBlob(aCtx, S, rng() * S, rng() * S, 18 + rng() * 34, 24 + rng() * 48, 'rgba(104, 52, 24, 0.30)', 'rgba(104, 52, 24, 0)');
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.9),
        normalScale: new THREE.Vector2(0.88, 0.88),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.15),
        aoMapIntensity: 0.55,
        metalness: 0.65,
      })
    );
  };

  // ==========================================================================
  // 11. darkMetal (512) — rain-dampened dark industrial/tactical steel
  // ==========================================================================
  const buildDarkMetal = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3111);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#24282d';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.24;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#686868';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.24;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Brushed directional wear scratches
    for (let i = 0; i < 260; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const len = 18 + rng() * 64;
      aCtx.fillStyle = rng() > 0.5 ? 'rgba(132, 138, 146, 0.09)' : 'rgba(10, 12, 14, 0.14)';
      aCtx.fillRect(x, y, len, 1.2);
      hCtx.fillStyle = rng() > 0.5 ? 'rgba(158, 158, 158, 0.22)' : 'rgba(92, 92, 92, 0.22)';
      hCtx.fillRect(x, y, len, 1.2);
    }

    // Subtle rain wetness & faint edge oxidation
    for (let i = 0; i < 8; i++) {
      const x = rng() * S;
      const y = rng() * S;
      drawWrappedBlob(rCtx, S, x, y, 32 + rng() * 64, 48 + rng() * 96, 'rgba(38, 38, 38, 0.80)', 'rgba(38, 38, 38, 0)');
    }
    for (let i = 0; i < 6; i++) {
      drawWrappedBlob(aCtx, S, rng() * S, rng() * S, 24 + rng() * 44, 24 + rng() * 44, 'rgba(72, 36, 18, 0.24)', 'rgba(72, 36, 18, 0)');
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.7),
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.15),
        aoMapIntensity: 0.52,
        metalness: 0.78,
      })
    );
  };

  // ==========================================================================
  // 12. sandbagCanvas (512) — coarse damp military burlap/canvas with mud
  //     spatter, woven cross-hatch fibers, and stitched seams
  // ==========================================================================
  const buildSandbagCanvas = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3112);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#685f4a';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#7c7c7c';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#e6e6e6';
    rCtx.fillRect(0, 0, S, S);

    // Coarse burlap basket-weave warp & weft threads
    const step = 6;
    for (let y = 0; y < S; y += step) {
      for (let x = 0; x < S; x += step) {
        const over = (((x / step) | 0) + ((y / step) | 0)) % 2 === 0;
        const j = (rng() - 0.5) * 18;
        if (over) {
          aCtx.fillStyle = `rgba(${Math.round(126 + j)}, ${Math.round(115 + j)}, ${Math.round(88 + j)}, 0.42)`;
          aCtx.fillRect(x, y + 1, step, step - 2);
          hCtx.fillStyle = 'rgba(182, 182, 182, 0.55)';
          hCtx.fillRect(x, y + 1, step, step - 2);
        } else {
          aCtx.fillStyle = `rgba(${Math.round(82 + j)}, ${Math.round(74 + j)}, ${Math.round(56 + j)}, 0.46)`;
          aCtx.fillRect(x + 1, y, step - 2, step);
          hCtx.fillStyle = 'rgba(148, 148, 148, 0.48)';
          hCtx.fillRect(x + 1, y, step - 2, step);
        }
      }
    }

    // Subtle bag crease folds
    for (let i = 0; i < 5; i++) {
      const y = rng() * S;
      const g = aCtx.createLinearGradient(0, y - 22, 0, y + 22);
      g.addColorStop(0, 'rgba(20, 18, 14, 0)');
      g.addColorStop(0.5, 'rgba(20, 18, 14, 0.22)');
      g.addColorStop(1, 'rgba(20, 18, 14, 0)');
      aCtx.fillStyle = g;
      aCtx.fillRect(0, y - 22, S, 44);
    }

    // Damp mud spatter & rain-soaked darkened canvas patches
    for (let i = 0; i < 12; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 24 + rng() * 68;
      const ry = 20 + rng() * 62;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(38, 30, 21, 0.52)', 'rgba(38, 30, 21, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.85, ry * 0.85, 'rgba(138, 138, 138, 0.65)', 'rgba(138, 138, 138, 0)');
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.3),
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.35),
        aoMapIntensity: 0.64,
        metalness: 0.02,
      })
    );
  };

  // ==========================================================================
  // 13. trenchMud (1024) — churned rain-soaked clay mud with bootprints,
  //     duckboard impressions, and slick waterlogged depressions
  // ==========================================================================
  const buildTrenchMud = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(3113);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Churned dark wet clay base
    aCtx.fillStyle = '#261d14';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.34;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.2;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    aCtx.fillStyle = 'rgba(30, 21, 13, 0.56)';
    aCtx.fillRect(0, 0, S, S);

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.38;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.42;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.32;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Wet churned clay roughness (0.58 - 0.84 base)
    rCtx.fillStyle = '#bcbcbc';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.28;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Churned clay mounds & deep waterlogged ruts
    for (let i = 0; i < 26; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 40 + rng() * 125;
      const ry = 32 + rng() * 110;
      const mound = rng() > 0.46;
      drawWrappedBlob(
        aCtx,
        S,
        x,
        y,
        rx,
        ry,
        mound ? 'rgba(66, 48, 30, 0.46)' : 'rgba(14, 11, 8, 0.58)',
        'rgba(24, 18, 12, 0)'
      );
      drawWrappedBlob(
        hCtx,
        S,
        x,
        y,
        rx * 0.9,
        ry * 0.9,
        mound ? 'rgba(186, 186, 186, 0.42)' : 'rgba(46, 46, 46, 0.52)',
        'rgba(128, 128, 128, 0)'
      );
      if (!mound) {
        drawWrappedBlob(
          rCtx,
          S,
          x,
          y,
          rx * 0.85,
          ry * 0.85,
          'rgba(34, 34, 34, 0.88)',
          'rgba(34, 34, 34, 0)'
        );
      }
    }

    // Subtle duckboard slat impressions pressed into the wet mud
    for (let y = 0; y < S; y += 64) {
      const jitter = (rng() - 0.5) * 6;
      aCtx.fillStyle = 'rgba(14, 10, 7, 0.24)';
      aCtx.fillRect(0, y + jitter, S, 18);
      hCtx.fillStyle = 'rgba(54, 54, 54, 0.34)';
      hCtx.fillRect(0, y + jitter, S, 18);
      hCtx.fillStyle = 'rgba(164, 164, 164, 0.24)';
      hCtx.fillRect(0, y + jitter + 18, S, 6);
    }

    // Stamped combat bootprints scattered across the trench mud
    for (let i = 0; i < 48; i++) {
      const bx = rng() * S;
      const by = rng() * S;
      const rot = (rng() - 0.5) * 1.1;
      aCtx.save();
      hCtx.save();
      rCtx.save();
      aCtx.translate(bx, by);
      hCtx.translate(bx, by);
      rCtx.translate(bx, by);
      aCtx.rotate(rot);
      hCtx.rotate(rot);
      rCtx.rotate(rot);

      // Sole & heel depression
      aCtx.fillStyle = 'rgba(12, 9, 7, 0.46)';
      hCtx.fillStyle = 'rgba(42, 42, 42, 0.58)';
      rCtx.fillStyle = 'rgba(42, 42, 42, 0.72)';
      // Forefoot oval
      for (const ctx of [aCtx, hCtx, rCtx]) {
        ctx.beginPath();
        ctx.ellipse(0, -10, 11, 16, 0, 0, Math.PI * 2);
        ctx.fill();
        // Heel block
        ctx.beginPath();
        ctx.ellipse(0, 14, 9.5, 10, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // Lug bars across sole
      hCtx.fillStyle = 'rgba(145, 145, 145, 0.35)';
      for (let ly = -20; ly <= 20; ly += 6) {
        hCtx.fillRect(-8, ly, 16, 2.2);
      }

      aCtx.restore();
      hCtx.restore();
      rCtx.restore();
    }

    // Embedded wet pebbles, twigs & straw bits
    for (let i = 0; i < 2200; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 1.2 + rng() * 3.6;
      const ry = 0.9 + rng() * 2.8;
      const rot = rng() * Math.PI;
      const shade = 42 + ((rng() * 54) | 0);
      aCtx.fillStyle = `rgba(${shade + 5}, ${shade}, ${shade - 6}, ${(0.42 + rng() * 0.38).toFixed(3)})`;
      drawWrappedEllipse(aCtx, S, x, y, rx, ry, rot);
      const hv = 164 + ((rng() * 64) | 0);
      hCtx.fillStyle = `rgba(${hv}, ${hv}, ${hv}, 0.52)`;
      drawWrappedEllipse(hCtx, S, x, y, rx, ry, rot);
    }

    // Glossy standing rainwater pools inside churned hollows
    for (let i = 0; i < 12; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 56 + rng() * 140;
      const ry = 44 + rng() * 120;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(9, 10, 11, 0.54)', 'rgba(9, 10, 11, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.9, ry * 0.9, 'rgba(28, 28, 28, 0.94)', 'rgba(28, 28, 28, 0)');
      drawWrappedBlob(hCtx, S, x, y, rx * 0.8, ry * 0.8, 'rgba(104, 104, 104, 0.78)', 'rgba(104, 104, 104, 0)');
    }

    addSpeckleGrit(aCtx, S, rng, 5800, 0.24, 0.12, 2.0);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 3.2),
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.65),
        aoMapIntensity: 0.82,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 14. revetmentTimber (512) — dark wet split-log trench retaining planks
  //     with deep horizontal seams, mud splashes, moss & iron spike lashings
  // ==========================================================================
  const buildRevetmentTimber = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3114);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#241c15';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#363636';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#b4b4b4';
    rCtx.fillRect(0, 0, S, S);

    const plankCount = 7;
    const plankH = S / plankCount;
    for (let i = 0; i < plankCount; i++) {
      const y0 = i * plankH;
      const shade = 34 + ((rng() * 24) | 0);
      const r = shade + 12;
      const g = shade + 4;
      const b = shade - 6;

      // Cylindrical split-log shading across plank height
      const pGrad = aCtx.createLinearGradient(0, y0, 0, y0 + plankH);
      pGrad.addColorStop(0, `rgb(${Math.max(12, r - 16)}, ${Math.max(10, g - 14)}, ${Math.max(8, b - 10)})`);
      pGrad.addColorStop(0.28, `rgb(${r + 8}, ${g + 6}, ${b + 3})`);
      pGrad.addColorStop(0.72, `rgb(${r}, ${g}, ${b})`);
      pGrad.addColorStop(1, `rgb(${Math.max(10, r - 20)}, ${Math.max(8, g - 16)}, ${Math.max(6, b - 12)})`);
      aCtx.fillStyle = pGrad;
      aCtx.fillRect(0, y0 + 3, S, plankH - 6);

      const hGrad = hCtx.createLinearGradient(0, y0, 0, y0 + plankH);
      hGrad.addColorStop(0, '#2e2e2e');
      hGrad.addColorStop(0.22, '#c8c8c8');
      hGrad.addColorStop(0.5, '#e8e8e8');
      hGrad.addColorStop(0.78, '#c2c2c2');
      hGrad.addColorStop(1, '#2a2a2a');
      hCtx.fillStyle = hGrad;
      hCtx.fillRect(0, y0 + 2, S, plankH - 4);

      // Horizontal wood grain fibers & bark splinters
      for (let f = 0; f < 44; f++) {
        const fy = y0 + 5 + rng() * (plankH - 10);
        const dark = rng() > 0.42;
        aCtx.strokeStyle = dark
          ? `rgba(14, 10, 7, ${(0.22 + rng() * 0.34).toFixed(3)})`
          : `rgba(88, 68, 48, ${(0.14 + rng() * 0.22).toFixed(3)})`;
        aCtx.lineWidth = 1.0 + rng() * 2.2;
        aCtx.beginPath();
        aCtx.moveTo(0, fy);
        aCtx.bezierCurveTo(S * 0.33, fy + (rng() - 0.5) * 6, S * 0.66, fy + (rng() - 0.5) * 6, S, fy);
        aCtx.stroke();

        hCtx.strokeStyle = dark ? 'rgba(64, 64, 64, 0.34)' : 'rgba(220, 220, 220, 0.26)';
        hCtx.lineWidth = 1.2;
        hCtx.beginPath();
        hCtx.moveTo(0, fy);
        hCtx.lineTo(S, fy);
        hCtx.stroke();
      }

      // Deep dark mud-filled joint between logs
      aCtx.fillStyle = '#0d0a07';
      aCtx.fillRect(0, y0, S, 4);
      hCtx.fillStyle = '#141414';
      hCtx.fillRect(0, y0, S, 4);

      // Vertical rusted iron wire / spike lashing near ends
      for (const bx of [S * 0.16, S * 0.84]) {
        aCtx.fillStyle = 'rgba(48, 32, 22, 0.78)';
        aCtx.fillRect(bx - 3, y0 + 2, 6, plankH - 4);
        hCtx.fillStyle = 'rgba(230, 230, 230, 0.65)';
        hCtx.fillRect(bx - 2, y0 + 2, 4, plankH - 4);
      }
    }

    // Damp moss streaks & mud spatter along retaining timber
    for (let i = 0; i < 12; i++) {
      const x = rng() * S;
      const y = rng() * S;
      drawWrappedBlob(aCtx, S, x, y, 22 + rng() * 52, 16 + rng() * 44, 'rgba(32, 46, 22, 0.48)', 'rgba(32, 46, 22, 0)');
      drawWrappedBlob(rCtx, S, x, y, 24 + rng() * 54, 18 + rng() * 46, 'rgba(72, 72, 72, 0.65)', 'rgba(72, 72, 72, 0)');
    }
    // Rain-slick glossy sheen patches
    for (let i = 0; i < 9; i++) {
      drawWrappedBlob(rCtx, S, rng() * S, rng() * S, 32 + rng() * 72, 44 + rng() * 96, 'rgba(54, 54, 54, 0.72)', 'rgba(54, 54, 54, 0)');
    }

    addSpeckleGrit(aCtx, S, rng, 2600, 0.2, 0.1, 1.6);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 3.1),
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.6),
        aoMapIntensity: 0.8,
        metalness: 0.06,
      })
    );
  };

  // ==========================================================================
  // 15. barbedWireSteel (512) — rusted twisted razor/barbed steel with heavy
  //     oxidation pitting and scraped metallic glints
  // ==========================================================================
  const buildBarbedWireSteel = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3115);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Dark oxidized iron base
    aCtx.fillStyle = '#312b27';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.25;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#787878';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.3;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#929292';
    rCtx.fillRect(0, 0, S, S);

    // Diagonal twisted-strand ridges
    for (let i = -S; i < S * 2; i += 22) {
      aCtx.strokeStyle = 'rgba(92, 98, 104, 0.34)';
      aCtx.lineWidth = 6;
      aCtx.beginPath();
      aCtx.moveTo(i, 0);
      aCtx.lineTo(i + S, S);
      aCtx.stroke();

      hCtx.strokeStyle = 'rgba(218, 218, 218, 0.56)';
      hCtx.lineWidth = 7;
      hCtx.beginPath();
      hCtx.moveTo(i, 0);
      hCtx.lineTo(i + S, S);
      hCtx.stroke();

      hCtx.strokeStyle = 'rgba(34, 34, 34, 0.52)';
      hCtx.lineWidth = 4;
      hCtx.beginPath();
      hCtx.moveTo(i + 9, 0);
      hCtx.lineTo(i + S + 9, S);
      hCtx.stroke();
    }

    // Heavy iron-oxide rust blotches (high roughness, burnt orange-brown)
    for (let i = 0; i < 24; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 18 + rng() * 58;
      const ry = 16 + rng() * 52;
      const bright = rng() > 0.55;
      drawWrappedBlob(
        aCtx,
        S,
        x,
        y,
        rx,
        ry,
        bright ? 'rgba(118, 52, 22, 0.66)' : 'rgba(68, 32, 16, 0.72)',
        'rgba(68, 32, 16, 0)'
      );
      drawWrappedBlob(rCtx, S, x, y, rx * 0.9, ry * 0.9, 'rgba(216, 216, 216, 0.78)', 'rgba(216, 216, 216, 0)');
    }

    // Bright scraped steel razor-edge highlights (low roughness specular catch)
    for (let i = 0; i < 160; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const len = 10 + rng() * 34;
      const ang = Math.PI * 0.25 + (rng() - 0.5) * 0.25;
      aCtx.strokeStyle = 'rgba(166, 174, 182, 0.42)';
      aCtx.lineWidth = 1.4;
      drawWrappedSegment(aCtx, S, x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      rCtx.strokeStyle = 'rgba(38, 38, 38, 0.75)';
      rCtx.lineWidth = 2.0;
      drawWrappedSegment(rCtx, S, x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    }

    addSpeckleGrit(aCtx, S, rng, 2800, 0.24, 0.16, 1.5);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.8),
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.4),
        aoMapIntensity: 0.68,
        metalness: 0.76,
      })
    );
  };

  // ==========================================================================
  // 16. charredEarth (512) — blackened shell-crater scorch, grey ash pockets,
  //     cracked blast crust, and rain-slicked cinder grit
  // ==========================================================================
  const buildCharredEarth = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3116);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Soot-black scorched base
    aCtx.fillStyle = '#121110';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.24;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    aCtx.fillStyle = 'rgba(14, 13, 12, 0.68)';
    aCtx.fillRect(0, 0, S, S);

    hCtx.fillStyle = '#787878';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.42;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.36;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#d6d6d6';
    rCtx.fillRect(0, 0, S, S);

    // Pale wood-ash drifts & dark soot pockets
    for (let i = 0; i < 20; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 28 + rng() * 88;
      const ry = 24 + rng() * 80;
      const ash = rng() > 0.45;
      drawWrappedBlob(
        aCtx,
        S,
        x,
        y,
        rx,
        ry,
        ash ? 'rgba(72, 68, 64, 0.46)' : 'rgba(6, 6, 6, 0.72)',
        'rgba(12, 12, 12, 0)'
      );
      drawWrappedBlob(
        rCtx,
        S,
        x,
        y,
        rx * 0.85,
        ry * 0.85,
        ash ? 'rgba(232, 232, 232, 0.68)' : 'rgba(42, 42, 42, 0.78)',
        'rgba(140, 140, 140, 0)'
      );
    }

    // Scorched crust blast cracks
    for (let i = 0; i < 36; i++) {
      let x = rng() * S;
      let y = rng() * S;
      let ang = rng() * Math.PI * 2;
      aCtx.strokeStyle = 'rgba(4, 4, 4, 0.78)';
      aCtx.lineWidth = 1.4 + rng() * 1.8;
      hCtx.strokeStyle = 'rgba(24, 24, 24, 0.8)';
      hCtx.lineWidth = 2.4;
      for (let s = 0; s < 5; s++) {
        const len = 10 + rng() * 20;
        const nx = x + Math.cos(ang) * len;
        const ny = y + Math.sin(ang) * len;
        drawWrappedSegment(aCtx, S, x, y, nx, ny);
        drawWrappedSegment(hCtx, S, x, y, nx, ny);
        x = nx;
        y = ny;
        ang += (rng() - 0.5) * 0.7;
      }
    }

    // Charred cinder chunks & tiny ember-stained flecks
    for (let i = 0; i < 950; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 1.2 + rng() * 3.8;
      const ry = 1.0 + rng() * 3.0;
      const rot = rng() * Math.PI;
      const emberTint = rng() > 0.94;
      aCtx.fillStyle = emberTint
        ? 'rgba(130, 46, 18, 0.55)'
        : `rgba(${18 + ((rng() * 36) | 0)}, ${16 + ((rng() * 34) | 0)}, ${15 + ((rng() * 32) | 0)}, 0.72)`;
      drawWrappedEllipse(aCtx, S, x, y, rx, ry, rot);
      hCtx.fillStyle = 'rgba(188, 188, 188, 0.55)';
      drawWrappedEllipse(hCtx, S, x, y, rx, ry, rot);
    }

    addSpeckleGrit(aCtx, S, rng, 3400, 0.28, 0.14, 1.8);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 3.0),
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.65),
        aoMapIntensity: 0.85,
        metalness: 0.05,
      })
    );
  };

  // ==========================================================================
  // 17. camoNetting (512) — olive-brown perforated tactical camouflage mesh
  //     with crisp alphaMap cutout so light & rain filter through dugouts
  // ==========================================================================
  const buildCamoNetting = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(3117);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);
    const [mC, mCtx] = makeCanvas(S); // alphaMap (white = opaque, black = cutout hole)

    // Base olive-drab scrim
    aCtx.fillStyle = '#303923';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#707070';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#d4d4d4';
    rCtx.fillRect(0, 0, S, S);

    // Start alphaMap black (open holes), then paint woven cord grid + scrim leaf patches white
    mCtx.fillStyle = '#000000';
    mCtx.fillRect(0, 0, S, S);

    // Diagonal nylon support cord mesh (always opaque in alphaMap)
    const gridStep = 32;
    aCtx.strokeStyle = '#1e2218';
    aCtx.lineWidth = 3.2;
    mCtx.strokeStyle = '#ffffff';
    mCtx.lineWidth = 4.2;
    hCtx.strokeStyle = '#a8a8a8';
    hCtx.lineWidth = 3.2;
    for (let i = -S; i <= S * 2; i += gridStep) {
      for (const ctx of [aCtx, mCtx, hCtx]) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + S, S);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(i + S, 0);
        ctx.lineTo(i, S);
        ctx.stroke();
      }
    }

    // Layered woodland camo scrim foliage swatches (olive, mud-brown, dark pine, charcoal)
    const camoPalette = [
      '#354026',
      '#463924',
      '#26301d',
      '#3d3422',
      '#2b3320',
      '#1e221a',
      '#4f432c',
    ];
    for (let i = 0; i < 210; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 14 + rng() * 34;
      const ry = 8 + rng() * 20;
      const rot = rng() * Math.PI;
      aCtx.fillStyle = camoPalette[(rng() * camoPalette.length) | 0];
      drawWrappedEllipse(aCtx, S, x, y, rx, ry, rot);
      mCtx.fillStyle = '#ffffff';
      drawWrappedEllipse(mCtx, S, x, y, rx, ry, rot);
      const hv = 135 + ((rng() * 75) | 0);
      hCtx.fillStyle = `rgb(${hv}, ${hv}, ${hv})`;
      drawWrappedEllipse(hCtx, S, x, y, rx, ry, rot);
    }

    // Punch organic irregular leaf-cutout perforations through the scrim
    for (let i = 0; i < 165; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 6 + rng() * 16;
      const ry = 4 + rng() * 11;
      const rot = rng() * Math.PI;
      mCtx.fillStyle = '#000000';
      drawWrappedEllipse(mCtx, S, x, y, rx, ry, rot);
    }

    // Re-stroke thin support cords so cutout holes show realistic cord filaments crossing them
    mCtx.strokeStyle = '#ffffff';
    mCtx.lineWidth = 2.4;
    for (let i = -S; i <= S * 2; i += gridStep) {
      mCtx.beginPath();
      mCtx.moveTo(i, 0);
      mCtx.lineTo(i + S, S);
      mCtx.stroke();
      mCtx.beginPath();
      mCtx.moveTo(i + S, 0);
      mCtx.lineTo(i, S);
      mCtx.stroke();
    }

    addSpeckleGrit(aCtx, S, rng, 2000, 0.22, 0.08, 1.5);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        alphaMap: toTexture(mC, false),
        alphaTest: 0.45,
        normalMap: heightToNormalTexture(hC, 2.2),
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.3),
        aoMapIntensity: 0.65,
        metalness: 0.04,
        side: THREE.DoubleSide,
      })
    );
  };

  const library: ForestMaterialLibrary = {
    wetForestFloor: buildWetForestFloor(),
    dirtTrack: buildDirtTrack(),
    mossyBark: buildMossyBark(),
    wetBoulder: buildWetBoulder(),
    weatheredTimber: buildWeatheredTimber(),
    corrugatedTin: buildCorrugatedTin(),
    bunkerConcrete: buildBunkerConcrete(),
    pineCanopy: buildPineCanopy(),
    understoryCanopy: buildUnderstoryCanopy(),
    creekWater: buildCreekWater(),
    steelTarget: buildSteelTarget(),
    darkMetal: buildDarkMetal(),
    sandbagCanvas: buildSandbagCanvas(),
    trenchMud: buildTrenchMud(),
    revetmentTimber: buildRevetmentTimber(),
    barbedWireSteel: buildBarbedWireSteel(),
    charredEarth: buildCharredEarth(),
    camoNetting: buildCamoNetting(),
    dispose(): void {
      if (disposed) return;
      disposed = true;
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

  // Apply canvas surface wear + shader per-pixel detail layer to non-tree opaque materials.
  const opaqueSpecs: Array<[keyof ForestMaterialLibrary, WearKind, number, number, number, number]> = [
    ['wetForestFloor', 'organic', 8, 0.7, 0.4, 0.55],
    ['dirtTrack', 'organic', 7, 0.65, 0.38, 0.6],
    ['wetBoulder', 'stone', 7, 0.68, 0.4, 0.8],
    ['weatheredTimber', 'wood', 7, 0.58, 0.35, 0.85],
    ['corrugatedTin', 'rust', 8, 0.45, 0.35, 0.85],
    ['bunkerConcrete', 'concrete', 6, 0.62, 0.4, 0.95],
    ['steelTarget', 'metal', 9, 0.4, 0.25, 0.85],
    ['darkMetal', 'metal', 9, 0.42, 0.32, 0.85],
    ['sandbagCanvas', 'fabric', 11, 0.58, 0.34, 0.9],
    ['trenchMud', 'organic', 8, 0.72, 0.45, 0.65],
    ['revetmentTimber', 'wood', 7, 0.64, 0.42, 0.88],
    ['barbedWireSteel', 'rust', 10, 0.55, 0.38, 0.9],
    ['charredEarth', 'organic', 8, 0.7, 0.48, 0.7],
    ['camoNetting', 'fabric', 10, 0.5, 0.3, 0.8],
  ];

  opaqueSpecs.forEach(([key, kind, scale, nStr, grime, wearIntensity], idx) => {
    const mat = library[key] as THREE.MeshStandardMaterial;
    const map = mat.map;
    const rmap = mat.roughnessMap;
    paintSurfaceWear(
      map ? (map.image as HTMLCanvasElement) : null,
      rmap ? (rmap.image as HTMLCanvasElement) : null,
      kind,
      701 + idx,
      wearIntensity
    );
    if (map) map.needsUpdate = true;
    if (rmap) rmap.needsUpdate = true;
    applyMaterialDetail(mat, { detailScale: scale, normalStrength: nStr, grime });
  });

  // Chain animated puddle raindrop ripples + swaying dappled canopy light onto forest ground
  applyForestGroundShader(library.wetForestFloor, { puddleRipple: 0.88, dappledLight: 0.78 });
  applyForestGroundShader(library.dirtTrack, { puddleRipple: 0.92, dappledLight: 0.56 });

  // Dedicated tree bark & alpha-cutout conifer / understory canopy shaders
  paintSurfaceWear(
    library.mossyBark.map ? (library.mossyBark.map.image as HTMLCanvasElement) : null,
    library.mossyBark.roughnessMap ? (library.mossyBark.roughnessMap.image as HTMLCanvasElement) : null,
    'wood',
    799,
    0.55
  );
  if (library.mossyBark.map) library.mossyBark.map.needsUpdate = true;
  if (library.mossyBark.roughnessMap) library.mossyBark.roughnessMap.needsUpdate = true;
  applyTreeBarkShader(library.mossyBark, { mossHeight: 3.4, wetness: 0.84 });

  applyTreeCanopyShader(library.pineCanopy, {
    windStrength: 1.0,
    translucency: 0.78,
    wetness: 0.8,
  });

  applyTreeCanopyShader(library.understoryCanopy, {
    windStrength: 1.15,
    translucency: 0.88,
    wetness: 0.76,
  });

  return library;
}
