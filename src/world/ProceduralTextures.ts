import * as THREE from 'three';
import { acquireMaterialDetail, applyMaterialDetail, paintSurfaceWear, type WearKind } from './MaterialDetail';

export interface ProceduralMaterialLibrary {
  concreteFloor: THREE.MeshStandardMaterial;
  concreteWall: THREE.MeshStandardMaterial;
  brickOrBlockWall: THREE.MeshStandardMaterial;
  rustedMetal: THREE.MeshStandardMaterial;
  woodCrate: THREE.MeshStandardMaterial;
  ceilingConcrete: THREE.MeshStandardMaterial;
  hazardStripe: THREE.MeshStandardMaterial;
  steelTarget: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
}

const TEX_SIZE = 1024;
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
 * All octave frequencies are powers of two so wrap-around uses fast bitmasks.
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

function makeCanvas(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = TEX_SIZE;
  c.height = TEX_SIZE;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function toTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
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
  return tex;
}

/**
 * Converts a grayscale heightfield canvas into a true tangent-space normalMap
 * using a seamless tileable 3x3 Scharr gradient operator (OpenGL +Y up convention
 * for flipY=true CanvasTextures).
 */
function heightToNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength = 2.4,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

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
}

/**
 * Generates a tileable cavity Ambient Occlusion map from a heightfield canvas
 * by comparing each pixel's elevation against multi-radius surrounding samples.
 * Recessed cracks, mortar joints, pores, and grooves receive crisp cavity darkening.
 */
function heightToAOTexture(
  heightCanvas: HTMLCanvasElement,
  strength = 1.6,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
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

      // Near ring (radius 2) + medium ring (radius 6) for tight & broad cavities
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

      // Positive cavity when surrounding terrain is higher than current pixel
      const cavityNear = Math.max(0, nearAvg - c) / 255;
      const cavityFar = Math.max(0, farAvg - c) / 255;
      // Also mildly darken absolute deep recesses (e.g. mortar/grooves < 85)
      const deepRecess = c < 90 ? ((90 - c) / 90) * 0.42 : 0;

      const occ = Math.min(0.75, (cavityNear * 1.1 + cavityFar * 0.85) * strength + deepRecess);
      const ao = Math.max(55, Math.min(255, ((1 - occ) * 255 + 0.5) | 0));

      const idx = (y0 + x) << 2;
      dst[idx] = ao;
      dst[idx + 1] = ao;
      dst[idx + 2] = ao;
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return toTexture(outCanvas, false, repeatX, repeatY);
}

/** Draws a radial blotch wrapped across tile edges for seamless tiling */
function drawWrappedBlob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  colorInner: string,
  colorOuter: string
): void {
  const offsets = [-TEX_SIZE, 0, TEX_SIZE];
  for (const ox of offsets) {
    for (const oy of offsets) {
      const cx = x + ox;
      const cy = y + oy;
      if (cx + rx < 0 || cx - rx > TEX_SIZE || cy + ry < 0 || cy - ry > TEX_SIZE) continue;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(1, ry / rx);
      const grad = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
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

/** Adds fine speckled mineral grit & micro-pores directly onto a canvas */
function addSpeckleGrit(
  ctx: CanvasRenderingContext2D,
  rng: () => number,
  count: number,
  darkAlpha: number,
  lightAlpha: number,
  maxRadius = 2.4
): void {
  for (let i = 0; i < count; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const r = 0.7 + rng() * maxRadius;
    const dark = rng() > 0.42;
    ctx.fillStyle = dark
      ? `rgba(18, 18, 20, ${(rng() * darkAlpha).toFixed(3)})`
      : `rgba(216, 216, 210, ${(rng() * lightAlpha).toFixed(3)})`;
    ctx.fillRect(x, y, r, r);
  }
}

/** Adds small circular concrete air-void bug-holes/pores to albedo & height canvases */
function addConcretePores(
  aCtx: CanvasRenderingContext2D,
  hCtx: CanvasRenderingContext2D,
  rng: () => number,
  count: number,
  maxRadius = 2.6
): void {
  for (let i = 0; i < count; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const r = 0.8 + rng() * maxRadius;
    const depth = 0.28 + rng() * 0.42;

    aCtx.fillStyle = `rgba(22, 23, 22, ${(depth * 0.65).toFixed(3)})`;
    aCtx.beginPath();
    aCtx.arc(x, y, r, 0, Math.PI * 2);
    aCtx.fill();

    const hVal = Math.round(128 - depth * 95);
    hCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
    hCtx.beginPath();
    hCtx.arc(x, y, r * 1.15, 0, Math.PI * 2);
    hCtx.fill();
  }
}

// ============================================================================
// 1. Concrete Floor (weathered poured concrete + trowel arcs + expansion joints + puddles)
// ============================================================================
function buildConcreteFloor(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(101);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  // Base albedo
  aCtx.fillStyle = '#5a5c5b';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.40;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.26;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.16;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  // Base heightfield
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.28;
  hCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.44;
  hCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.34;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  // Base roughness (~0.85)
  rCtx.fillStyle = '#dadada';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 0.24;
  rCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 0.16;
  rCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 1.0;

  // Subtle power-trowel circular finishing arcs
  for (let i = 0; i < 36; i++) {
    const cx = rng() * TEX_SIZE;
    const cy = rng() * TEX_SIZE;
    const rad = 55 + rng() * 145;
    const a0 = rng() * Math.PI * 2;
    const a1 = a0 + 0.5 + rng() * 1.4;
    const bright = rng() > 0.5;
    aCtx.strokeStyle = bright ? 'rgba(155, 158, 154, 0.07)' : 'rgba(38, 40, 39, 0.08)';
    aCtx.lineWidth = 4 + rng() * 10;
    aCtx.beginPath();
    aCtx.arc(cx, cy, rad, a0, a1);
    aCtx.stroke();

    hCtx.strokeStyle = bright ? 'rgba(156, 156, 156, 0.14)' : 'rgba(104, 104, 104, 0.14)';
    hCtx.lineWidth = 3 + rng() * 7;
    hCtx.beginPath();
    hCtx.arc(cx, cy, rad, a0, a1);
    hCtx.stroke();

    rCtx.strokeStyle = 'rgba(170, 170, 170, 0.14)';
    rCtx.lineWidth = 6 + rng() * 10;
    rCtx.beginPath();
    rCtx.arc(cx, cy, rad, a0, a1);
    rCtx.stroke();
  }

  // Grime, tire rubber & oil/grease seepage halos
  for (let i = 0; i < 18; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 50 + rng() * 150;
    const ry = 42 + rng() * 130;
    const isOil = i < 5;
    if (isOil) {
      // Outer capillary oil-seepage halo (warm brownish-slate diffusion ring)
      drawWrappedBlob(aCtx, x, y, rx * 1.28, ry * 1.28, 'rgba(42, 37, 30, 0.24)', 'rgba(42, 37, 30, 0)');
      drawWrappedBlob(rCtx, x, y, rx * 1.12, ry * 1.12, 'rgba(104, 104, 104, 0.42)', 'rgba(104, 104, 104, 0)');
    }
    drawWrappedBlob(
      aCtx,
      x,
      y,
      rx,
      ry,
      isOil ? 'rgba(22, 21, 24, 0.42)' : 'rgba(28, 29, 27, 0.32)',
      'rgba(28, 29, 27, 0)'
    );
    if (isOil) {
      drawWrappedBlob(rCtx, x, y, rx * 0.85, ry * 0.85, 'rgba(72, 72, 72, 0.72)', 'rgba(72, 72, 72, 0)');
    }
  }

  // Subtle calcium efflorescence & mineral mottling patches
  for (let i = 0; i < 14; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 28 + rng() * 88;
    const ry = 22 + rng() * 74;
    drawWrappedBlob(aCtx, x, y, rx, ry, 'rgba(176, 178, 170, 0.12)', 'rgba(176, 178, 170, 0)');
    drawWrappedBlob(rCtx, x, y, rx * 0.85, ry * 0.85, 'rgba(240, 240, 240, 0.28)', 'rgba(240, 240, 240, 0)');
  }

  // Subtle wet / damp puddle patches (darkens albedo slightly, drops roughness sharply for flashlight specular)
  for (let i = 0; i < 5; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 90 + rng() * 180;
    const ry = 70 + rng() * 150;
    drawWrappedBlob(aCtx, x, y, rx, ry, 'rgba(20, 24, 26, 0.36)', 'rgba(20, 24, 26, 0)');
    drawWrappedBlob(rCtx, x, y, rx * 0.92, ry * 0.92, 'rgba(28, 28, 28, 0.92)', 'rgba(28, 28, 28, 0)');
    drawWrappedBlob(hCtx, x, y, rx * 0.85, ry * 0.85, 'rgba(128, 128, 128, 0.72)', 'rgba(128, 128, 128, 0)');
  }

  // Fine aggregate grit & air-void concrete pores
  addSpeckleGrit(aCtx, rng, 9500, 0.24, 0.16, 2.0);
  addSpeckleGrit(hCtx, rng, 7500, 0.34, 0.24, 1.9);
  addConcretePores(aCtx, hCtx, rng, 650, 2.2);

  // Expansion joint grid (2x2 slabs per tile) with chipped spall edges
  const joints = [0, TEX_SIZE / 2];
  for (const j of joints) {
    // Beveled bright chipped shoulder
    aCtx.strokeStyle = 'rgba(148, 150, 146, 0.28)';
    aCtx.lineWidth = 3;
    aCtx.beginPath();
    aCtx.moveTo(j + 5, 0);
    aCtx.lineTo(j + 5, TEX_SIZE);
    aCtx.moveTo(0, j + 5);
    aCtx.lineTo(TEX_SIZE, j + 5);
    aCtx.stroke();

    // Hairline mineral efflorescence bloom flanking joint seams
    aCtx.strokeStyle = 'rgba(178, 180, 174, 0.11)';
    aCtx.lineWidth = 14;
    aCtx.beginPath();
    aCtx.moveTo(j, 0);
    aCtx.lineTo(j, TEX_SIZE);
    aCtx.moveTo(0, j);
    aCtx.lineTo(TEX_SIZE, j);
    aCtx.stroke();

    // Dark recessed groove
    aCtx.strokeStyle = 'rgba(20, 21, 22, 0.88)';
    aCtx.lineWidth = 7;
    aCtx.beginPath();
    aCtx.moveTo(j, 0);
    aCtx.lineTo(j, TEX_SIZE);
    aCtx.moveTo(0, j);
    aCtx.lineTo(TEX_SIZE, j);
    aCtx.stroke();

    // Deep V-groove in heightfield (soft outer + deep core for crisp normal slope)
    hCtx.strokeStyle = '#505050';
    hCtx.lineWidth = 12;
    hCtx.beginPath();
    hCtx.moveTo(j, 0);
    hCtx.lineTo(j, TEX_SIZE);
    hCtx.moveTo(0, j);
    hCtx.lineTo(TEX_SIZE, j);
    hCtx.stroke();

    hCtx.strokeStyle = '#141414';
    hCtx.lineWidth = 6;
    hCtx.beginPath();
    hCtx.moveTo(j, 0);
    hCtx.lineTo(j, TEX_SIZE);
    hCtx.moveTo(0, j);
    hCtx.lineTo(TEX_SIZE, j);
    hCtx.stroke();

    // High roughness in dirty joint
    rCtx.strokeStyle = '#f5f5f5';
    rCtx.lineWidth = 9;
    rCtx.beginPath();
    rCtx.moveTo(j, 0);
    rCtx.lineTo(j, TEX_SIZE);
    rCtx.moveTo(0, j);
    rCtx.lineTo(TEX_SIZE, j);
    rCtx.stroke();

    // Small chipped concrete spalls & exposed aggregate along both vertical & horizontal joint rims
    for (let s = 0; s < 30; s++) {
      const pos = rng() * TEX_SIZE;
      const side = rng() > 0.5 ? 5 : -5;
      const cw = 3 + rng() * 10;
      const ch = 2 + rng() * 5;
      const horiz = s >= 18;
      const sx = horiz ? pos : j + side - cw * 0.5;
      const sy = horiz ? j + side - ch * 0.5 : pos;
      aCtx.fillStyle = 'rgba(134, 136, 130, 0.36)';
      aCtx.fillRect(sx, sy, horiz ? ch : cw, horiz ? cw : ch);
      hCtx.fillStyle = '#3e3e3e';
      hCtx.fillRect(sx, sy, horiz ? ch : cw, horiz ? cw : ch);
      rCtx.fillStyle = '#efefef';
      rCtx.fillRect(sx, sy, horiz ? ch : cw, horiz ? cw : ch);
    }
  }

  // Branching hairline floor cracks
  for (let c = 0; c < 7; c++) {
    let cx = rng() * TEX_SIZE;
    let cy = rng() * TEX_SIZE;
    let ang = rng() * Math.PI * 2;
    aCtx.strokeStyle = 'rgba(22, 22, 22, 0.56)';
    aCtx.lineWidth = 1.6;
    hCtx.strokeStyle = '#262626';
    hCtx.lineWidth = 2.4;
    aCtx.beginPath();
    hCtx.beginPath();
    aCtx.moveTo(cx, cy);
    hCtx.moveTo(cx, cy);
    for (let s = 0; s < 14; s++) {
      ang += (rng() - 0.5) * 0.85;
      const step = 12 + rng() * 26;
      cx += Math.cos(ang) * step;
      cy += Math.sin(ang) * step;
      aCtx.lineTo(cx, cy);
      hCtx.lineTo(cx, cy);
      // Occasional micro-fork
      if (rng() > 0.72) {
        const fx = cx + Math.cos(ang + (rng() - 0.5) * 1.4) * (10 + rng() * 24);
        const fy = cy + Math.sin(ang + (rng() - 0.5) * 1.4) * (10 + rng() * 24);
        aCtx.moveTo(cx, cy);
        aCtx.lineTo(fx, fy);
        aCtx.moveTo(cx, cy);
        hCtx.moveTo(cx, cy);
        hCtx.lineTo(fx, fy);
        hCtx.moveTo(cx, cy);
      }
    }
    aCtx.stroke();
    hCtx.stroke();
  }

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 2.6),
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.5),
    aoMapIntensity: 0.72,
    metalness: 0.06,
  });
}

// ============================================================================
// 2. Concrete Wall (cast-in-place brutalist formwork + tie-holes + streaks + peeling paint)
// ============================================================================
function buildConcreteWall(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(202);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  aCtx.fillStyle = '#6f716d';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.42;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.28;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.16;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.25;
  hCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.45;
  hCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.34;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  rCtx.fillStyle = '#e2e2e2';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 0.22;
  rCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 0.14;
  rCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 1.0;

  // Subtle vertical plywood formwork board-grain imprint
  for (let i = 0; i < 64; i++) {
    const x = rng() * TEX_SIZE;
    const w = 2 + rng() * 6;
    aCtx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.03)';
    aCtx.fillRect(x, 0, w, TEX_SIZE);
    hCtx.fillStyle = rng() > 0.5 ? 'rgba(148,148,148,0.12)' : 'rgba(110,110,110,0.12)';
    hCtx.fillRect(x, 0, w, TEX_SIZE);
  }

  // Faded peeling institutional paint patches with ragged flaking edges
  for (let i = 0; i < 8; i++) {
    const cx = rng() * TEX_SIZE;
    const cy = rng() * (TEX_SIZE * 0.78);
    const rx = 55 + rng() * 120;
    const ry = 42 + rng() * 95;
    const pts = 14;
    const poly: Array<[number, number]> = [];
    for (let p = 0; p < pts; p++) {
      const a = (p / pts) * Math.PI * 2;
      const jitter = 0.68 + rng() * 0.52;
      poly.push([cx + Math.cos(a) * rx * jitter, cy + Math.sin(a) * ry * jitter]);
    }
    const drawPoly = (ctx: CanvasRenderingContext2D): void => {
      ctx.beginPath();
      ctx.moveTo(poly[0][0], poly[0][1]);
      for (let p = 1; p < pts; p++) ctx.lineTo(poly[p][0], poly[p][1]);
      ctx.closePath();
    };

    aCtx.fillStyle = 'rgba(138, 143, 128, 0.36)';
    drawPoly(aCtx);
    aCtx.fill();

    // Subtle bright flaking rim
    aCtx.strokeStyle = 'rgba(176, 180, 168, 0.32)';
    aCtx.lineWidth = 2.5;
    drawPoly(aCtx);
    aCtx.stroke();

    // Slightly smoother roughness on painted patches
    rCtx.fillStyle = 'rgba(148, 148, 148, 0.55)';
    drawPoly(rCtx);
    rCtx.fill();

    // Raised paint layer & curling edge in heightfield
    hCtx.fillStyle = 'rgba(154, 154, 154, 0.45)';
    drawPoly(hCtx);
    hCtx.fill();
    hCtx.strokeStyle = '#bcbcbc';
    hCtx.lineWidth = 3.5;
    drawPoly(hCtx);
    hCtx.stroke();
  }

  // Horizontal formwork panel seams (3 panels vertically) + vertical panel butt joints
  const panelH = TEX_SIZE / 3;
  for (let row = 0; row < 3; row++) {
    const y = Math.round(row * panelH);
    aCtx.fillStyle = 'rgba(26, 28, 26, 0.62)';
    aCtx.fillRect(0, y, TEX_SIZE, 5);
    aCtx.fillStyle = 'rgba(165, 168, 162, 0.16)';
    aCtx.fillRect(0, y + 5, TEX_SIZE, 2);

    hCtx.fillStyle = '#484848';
    hCtx.fillRect(0, y - 1, TEX_SIZE, 8);
    hCtx.fillStyle = '#1c1c1c';
    hCtx.fillRect(0, y + 1, TEX_SIZE, 4);

    // Subtle tonal variation per formwork pour
    aCtx.fillStyle = row % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.04)';
    aCtx.fillRect(0, y + 5, TEX_SIZE, panelH - 5);

    // Faint vertical formwork seam
    const vx = row % 2 === 0 ? TEX_SIZE * 0.5 : 0;
    aCtx.fillStyle = 'rgba(30, 32, 30, 0.35)';
    aCtx.fillRect(vx, y, 3, panelH);
    hCtx.fillStyle = '#404040';
    hCtx.fillRect(vx, y, 4, panelH);
  }

  // Formwork tie-rod cone holes + detailed rust/water drips underneath
  const tieCols = [TEX_SIZE * 0.25, TEX_SIZE * 0.75];
  const tieRows = [panelH * 0.5, panelH * 1.5, panelH * 2.5];
  for (const ty of tieRows) {
    for (const tx of tieCols) {
      // Multi-streak rust/mineral drip below tie hole
      const dripLen = 58 + rng() * 110;
      const dripGrad = aCtx.createLinearGradient(tx, ty, tx, ty + dripLen);
      dripGrad.addColorStop(0, 'rgba(68, 48, 32, 0.58)');
      dripGrad.addColorStop(0.5, 'rgba(54, 42, 30, 0.26)');
      dripGrad.addColorStop(1, 'rgba(54, 42, 30, 0)');
      aCtx.fillStyle = dripGrad;
      aCtx.fillRect(tx - 7, ty, 14, dripLen);

      // Chamfered concrete cone rim
      aCtx.fillStyle = 'rgba(150, 152, 146, 0.28)';
      aCtx.beginPath();
      aCtx.arc(tx, ty, 13, 0, Math.PI * 2);
      aCtx.fill();

      // Inner dark recessed hole
      aCtx.fillStyle = '#1e201f';
      aCtx.beginPath();
      aCtx.arc(tx, ty, 9.5, 0, Math.PI * 2);
      aCtx.fill();

      // Conical recess in heightfield
      const hGrad = hCtx.createRadialGradient(tx, ty, 3, tx, ty, 14);
      hGrad.addColorStop(0, '#0a0a0a');
      hGrad.addColorStop(0.65, '#303030');
      hGrad.addColorStop(1, '#808080');
      hCtx.fillStyle = hGrad;
      hCtx.beginPath();
      hCtx.arc(tx, ty, 14, 0, Math.PI * 2);
      hCtx.fill();
    }
  }

  // Vertical rainwater grime & mineral streaks
  for (let i = 0; i < 36; i++) {
    const sx = rng() * TEX_SIZE;
    const sw = 5 + rng() * 24;
    const sh = 160 + rng() * 480;
    const sy = rng() * (TEX_SIZE * 0.45);
    const isEfflor = i % 6 === 0;
    const grad = aCtx.createLinearGradient(sx, sy, sx, sy + sh);
    if (isEfflor) {
      grad.addColorStop(0, 'rgba(184, 186, 178, 0.16)');
      grad.addColorStop(1, 'rgba(184, 186, 178, 0)');
    } else {
      grad.addColorStop(0, 'rgba(26, 28, 26, 0.30)');
      grad.addColorStop(1, 'rgba(26, 28, 26, 0)');
    }
    aCtx.fillStyle = grad;
    aCtx.fillRect(sx, sy, sw, sh);

    if (!isEfflor) {
      const rGrad = rCtx.createLinearGradient(sx, sy, sx, sy + sh);
      rGrad.addColorStop(0, 'rgba(130, 130, 130, 0.45)');
      rGrad.addColorStop(1, 'rgba(130, 130, 130, 0)');
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(sx, sy, sw, sh);
    }
  }

  // Hairline wall shrinkage cracks
  for (let c = 0; c < 5; c++) {
    let cx = rng() * TEX_SIZE;
    let cy = rng() * TEX_SIZE;
    let ang = Math.PI * 0.5 + (rng() - 0.5) * 1.1;
    aCtx.strokeStyle = 'rgba(26, 27, 25, 0.46)';
    aCtx.lineWidth = 1.4;
    hCtx.strokeStyle = '#323232';
    hCtx.lineWidth = 2.0;
    aCtx.beginPath();
    hCtx.beginPath();
    aCtx.moveTo(cx, cy);
    hCtx.moveTo(cx, cy);
    for (let s = 0; s < 10; s++) {
      ang += (rng() - 0.5) * 0.6;
      cx += Math.cos(ang) * (14 + rng() * 22);
      cy += Math.sin(ang) * (14 + rng() * 22);
      aCtx.lineTo(cx, cy);
      hCtx.lineTo(cx, cy);
    }
    aCtx.stroke();
    hCtx.stroke();
  }

  // Subtle grime gradient & capillary damp mottling near baseboard (bottom edge)
  const baseGrad = aCtx.createLinearGradient(0, TEX_SIZE * 0.72, 0, TEX_SIZE);
  baseGrad.addColorStop(0, 'rgba(20, 21, 19, 0)');
  baseGrad.addColorStop(1, 'rgba(20, 21, 19, 0.40)');
  aCtx.fillStyle = baseGrad;
  aCtx.fillRect(0, TEX_SIZE * 0.72, TEX_SIZE, TEX_SIZE * 0.28);

  // Chalky hairline efflorescence & mineral salt mottling along formwork seams & damp base
  for (let i = 0; i < 16; i++) {
    const sx = rng() * TEX_SIZE;
    const sy = i < 8 ? Math.floor(rng() * 3) * panelH + 4 + rng() * 14 : TEX_SIZE * (0.64 + rng() * 0.30);
    const rx = 24 + rng() * 72;
    const ry = 10 + rng() * 28;
    drawWrappedBlob(aCtx, sx, sy, rx, ry, 'rgba(186, 188, 180, 0.14)', 'rgba(186, 188, 180, 0)');
    drawWrappedBlob(rCtx, sx, sy, rx * 0.8, ry * 0.8, 'rgba(242, 242, 242, 0.30)', 'rgba(242, 242, 242, 0)');
  }

  addSpeckleGrit(aCtx, rng, 8000, 0.24, 0.14, 2.0);
  addSpeckleGrit(hCtx, rng, 7000, 0.34, 0.22, 2.0);
  addConcretePores(aCtx, hCtx, rng, 750, 2.5);

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 2.8),
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.5),
    aoMapIntensity: 0.7,
    metalness: 0.04,
  });
}

// ============================================================================
// 3. Cinderblock / CMU Masonry Wall (crisp mortar joints + porous blocks + chipped corners)
// ============================================================================
function buildBrickOrBlockWall(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(303);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  // Sandy mortar background
  aCtx.fillStyle = '#474845';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.fillStyle = '#202020';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#f2f2f2';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  const rows = 8;
  const cols = 4;
  const blockH = TEX_SIZE / rows;
  const blockW = TEX_SIZE / cols;
  const mortar = 10;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (blockW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const bx = c * blockW + offset + mortar * 0.5;
      const by = r * blockH + mortar * 0.5;
      const bw = blockW - mortar;
      const bh = blockH - mortar;

      const shade = 92 + Math.floor((rng() - 0.5) * 26);
      const warm = Math.floor((rng() - 0.5) * 10);
      aCtx.fillStyle = `rgb(${shade + warm}, ${shade}, ${shade - warm})`;
      aCtx.fillRect(bx, by, bw, bh);

      // Subtle bevel highlight on top/left and shadow on bottom/right
      aCtx.fillStyle = 'rgba(225, 225, 218, 0.14)';
      aCtx.fillRect(bx, by, bw, 4);
      aCtx.fillRect(bx, by, 3, bh);
      aCtx.fillStyle = 'rgba(18, 18, 18, 0.24)';
      aCtx.fillRect(bx, by + bh - 4, bw, 4);
      aCtx.fillRect(bx + bw - 3, by, 3, bh);

      // Raised beveled block face in heightfield
      const bVal = 162 + Math.floor((rng() - 0.5) * 24);
      hCtx.fillStyle = `rgb(${Math.round(bVal * 0.68)}, ${Math.round(bVal * 0.68)}, ${Math.round(bVal * 0.68)})`;
      hCtx.fillRect(bx, by, bw, bh);
      hCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
      hCtx.fillRect(bx + 4, by + 4, bw - 8, bh - 8);

      // Occasional chipped brick/block corner or spalled mortar edge
      if (rng() > 0.48) {
        const cornerX = rng() > 0.5 ? bx : bx + bw - 14;
        const cornerY = rng() > 0.5 ? by : by + bh - 12;
        const cw = 8 + rng() * 14;
        const ch = 6 + rng() * 10;
        aCtx.fillStyle = 'rgba(58, 59, 55, 0.72)';
        aCtx.fillRect(cornerX, cornerY, cw, ch);
        hCtx.fillStyle = '#484848';
        hCtx.fillRect(cornerX, cornerY, cw, ch);
      }

      // Crumbly spalled mortar lip erosion along top/bottom block rims
      if (rng() > 0.55) {
        const ex = bx + 12 + rng() * Math.max(10, bw - 48);
        const ey = rng() > 0.5 ? by - 2 : by + bh - 3;
        const ew = 10 + rng() * 24;
        aCtx.fillStyle = 'rgba(42, 43, 40, 0.65)';
        aCtx.fillRect(ex, ey, ew, 5);
        hCtx.fillStyle = '#181818';
        hCtx.fillRect(ex, ey, ew, 5);
      }

      // Roughness per block
      const rVal = 216 + Math.floor((rng() - 0.5) * 26);
      rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
      rCtx.fillRect(bx, by, bw, bh);
    }
  }

  // Porous open-cell cinderblock aggregate noise overlay
  aCtx.globalAlpha = 0.30;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.22;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.20;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  hCtx.globalAlpha = 0.32;
  hCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.34;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  // Hairline efflorescence mineral seepage creeping out from mortar joints
  for (let r = 0; r < rows; r++) {
    if (rng() > 0.45) continue;
    const my = r * blockH;
    const mx = rng() * TEX_SIZE;
    const mw = 48 + rng() * 130;
    const mh = 12 + rng() * 26;
    const eGrad = aCtx.createLinearGradient(mx, my, mx, my + mh);
    eGrad.addColorStop(0, 'rgba(196, 196, 188, 0.22)');
    eGrad.addColorStop(0.6, 'rgba(186, 186, 178, 0.10)');
    eGrad.addColorStop(1, 'rgba(186, 186, 178, 0)');
    aCtx.fillStyle = eGrad;
    aCtx.fillRect(mx, my, mw, mh);
  }

  // Efflorescence / dusty mineral blotches & grime
  for (let i = 0; i < 12; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rad = 50 + rng() * 110;
    drawWrappedBlob(aCtx, x, y, rad, rad * 0.7, 'rgba(185, 185, 178, 0.14)', 'rgba(185, 185, 178, 0)');
  }
  for (let i = 0; i < 12; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rad = 45 + rng() * 115;
    drawWrappedBlob(aCtx, x, y, rad, rad * 1.2, 'rgba(25, 25, 23, 0.26)', 'rgba(25, 25, 23, 0)');
  }

  addSpeckleGrit(aCtx, rng, 8500, 0.28, 0.16, 2.1);
  addConcretePores(aCtx, hCtx, rng, 1100, 2.2);

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 3.2),
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.75),
    aoMapIntensity: 0.8,
    metalness: 0.03,
  });
}

// ============================================================================
// 4. Rusted Corrugated / Industrial Sheet Metal (ribs + seams + rivets + metalnessMap)
// ============================================================================
function buildRustedMetal(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(404);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();
  const [metalC, mCtx] = makeCanvas();

  // Base industrial painted steel (weathered slate blue-gray)
  aCtx.fillStyle = '#3d454a';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#888888'; // semi-gloss painted metal (~0.53)
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  mCtx.fillStyle = '#a8a8a8'; // ~0.66 metalness on weathered painted steel
  mCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Vertical corrugation ridges (12 ribs per tile)
  const ribs = 12;
  const ribW = TEX_SIZE / ribs;
  for (let x = 0; x < TEX_SIZE; x++) {
    const wave = Math.sin((x / ribW) * Math.PI * 2);
    const shade = Math.round(wave * 24);
    aCtx.fillStyle =
      shade >= 0
        ? `rgba(255,255,255,${(shade / 255).toFixed(3)})`
        : `rgba(0,0,0,${(-shade / 255).toFixed(3)})`;
    aCtx.fillRect(x, 0, 1, TEX_SIZE);

    const bVal = Math.round(128 + wave * 78);
    hCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    hCtx.fillRect(x, 0, 1, TEX_SIZE);

    // Subtle worn paint sheen along rib crests
    if (wave > 0.72) {
      rCtx.fillStyle = 'rgba(95, 95, 95, 0.25)';
      rCtx.fillRect(x, 0, 1, TEX_SIZE);
      mCtx.fillStyle = 'rgba(210, 210, 210, 0.22)';
      mCtx.fillRect(x, 0, 1, TEX_SIZE);
    }
  }

  // Horizontal sheet overlap seam + rivet row across middle & top
  for (const seamY of [12, TEX_SIZE * 0.5]) {
    aCtx.fillStyle = 'rgba(18, 20, 22, 0.72)';
    aCtx.fillRect(0, seamY, TEX_SIZE, 5);
    aCtx.fillStyle = 'rgba(140, 150, 158, 0.22)';
    aCtx.fillRect(0, seamY - 2, TEX_SIZE, 2);

    hCtx.fillStyle = '#222222';
    hCtx.fillRect(0, seamY, TEX_SIZE, 5);
    hCtx.fillStyle = '#b4b4b4';
    hCtx.fillRect(0, seamY - 3, TEX_SIZE, 3);

    // Rivets placed on each rib crest
    for (let r = 0; r < ribs; r++) {
      const rx = (r + 0.25) * ribW;
      const ry = seamY - 14;
      // Rust streak dripping down from rivet
      const dLen = 24 + rng() * 55;
      const dGrad = aCtx.createLinearGradient(rx, ry, rx, ry + dLen);
      dGrad.addColorStop(0, 'rgba(104, 46, 22, 0.62)');
      dGrad.addColorStop(1, 'rgba(104, 46, 22, 0)');
      aCtx.fillStyle = dGrad;
      aCtx.fillRect(rx - 4, ry, 8, dLen);

      // Oil/grease seepage halo around rivet fastener
      const gHalo = aCtx.createRadialGradient(rx, ry, 4, rx, ry, 17);
      gHalo.addColorStop(0, 'rgba(20, 18, 16, 0.42)');
      gHalo.addColorStop(1, 'rgba(20, 18, 16, 0)');
      aCtx.fillStyle = gHalo;
      aCtx.beginPath();
      aCtx.arc(rx, ry, 17, 0, Math.PI * 2);
      aCtx.fill();

      const rgHalo = rCtx.createRadialGradient(rx, ry, 4, rx, ry, 16);
      rgHalo.addColorStop(0, 'rgba(54, 54, 54, 0.55)');
      rgHalo.addColorStop(1, 'rgba(54, 54, 54, 0)');
      rCtx.fillStyle = rgHalo;
      rCtx.beginPath();
      rCtx.arc(rx, ry, 16, 0, Math.PI * 2);
      rCtx.fill();

      // Rivet head
      aCtx.fillStyle = '#5c646a';
      aCtx.beginPath();
      aCtx.arc(rx, ry, 5, 0, Math.PI * 2);
      aCtx.fill();
      aCtx.strokeStyle = 'rgba(15, 16, 18, 0.75)';
      aCtx.lineWidth = 1.5;
      aCtx.stroke();

      // Domed rivet height
      const rh = hCtx.createRadialGradient(rx, ry, 1, rx, ry, 6);
      rh.addColorStop(0, '#f2f2f2');
      rh.addColorStop(0.7, '#b0b0b0');
      rh.addColorStop(1, '#585858');
      hCtx.fillStyle = rh;
      hCtx.beginPath();
      hCtx.arc(rx, ry, 6, 0, Math.PI * 2);
      hCtx.fill();
    }
  }

  // Layered pitted rust blotches, ochre oxide blister rims & vertical oxidation streaks
  for (let i = 0; i < 34; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 24 + rng() * 84;
    const ry = 40 + rng() * 165;
    // Outer lighter orange-ochre rust creep halo
    drawWrappedBlob(aCtx, x, y, rx * 1.18, ry * 1.12, 'rgba(146, 76, 34, 0.34)', 'rgba(146, 76, 34, 0)');
    const rustCol = rng() > 0.4 ? 'rgba(118, 56, 28, 0.72)' : 'rgba(84, 38, 22, 0.78)';
    drawWrappedBlob(aCtx, x, y, rx, ry, rustCol, 'rgba(84, 38, 22, 0)');
    // Rust is matte dielectric (high roughness, low metalness)
    drawWrappedBlob(rCtx, x, y, rx, ry, 'rgba(238, 238, 238, 0.94)', 'rgba(238, 238, 238, 0)');
    drawWrappedBlob(mCtx, x, y, rx, ry, 'rgba(22, 22, 22, 0.94)', 'rgba(22, 22, 22, 0)');
    // Raised blister rim transitioning to pitted rust core in heightfield
    drawWrappedBlob(hCtx, x, y, rx * 0.95, ry * 0.95, 'rgba(156, 156, 156, 0.24)', 'rgba(156, 156, 156, 0)');
    drawWrappedBlob(hCtx, x, y, rx * 0.7, ry * 0.7, 'rgba(92, 92, 92, 0.45)', 'rgba(92, 92, 92, 0)');
  }

  // Fine brushed steel micro-grain & grunge
  aCtx.globalAlpha = 0.22;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.18;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.14;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  hCtx.globalAlpha = 0.24;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  // Exposed shiny metallic scratches
  for (let i = 0; i < 72; i++) {
    const sx = rng() * TEX_SIZE;
    const sy = rng() * TEX_SIZE;
    const len = 18 + rng() * 78;
    const ang = (rng() - 0.5) * 1.1;
    const ex = sx + Math.cos(ang) * len;
    const ey = sy + Math.sin(ang) * len;

    aCtx.strokeStyle = 'rgba(186, 192, 198, 0.58)';
    aCtx.lineWidth = 1.2 + rng() * 1.6;
    aCtx.beginPath();
    aCtx.moveTo(sx, sy);
    aCtx.lineTo(ex, ey);
    aCtx.stroke();

    // Scratches are low-roughness, high-metalness exposed steel
    rCtx.strokeStyle = '#242424';
    rCtx.lineWidth = 2.2;
    rCtx.beginPath();
    rCtx.moveTo(sx, sy);
    rCtx.lineTo(ex, ey);
    rCtx.stroke();

    mCtx.strokeStyle = '#f2f2f2';
    mCtx.lineWidth = 2.2;
    mCtx.beginPath();
    mCtx.moveTo(sx, sy);
    mCtx.lineTo(ex, ey);
    mCtx.stroke();

    hCtx.strokeStyle = '#4a4a4a';
    hCtx.lineWidth = 1.6;
    hCtx.beginPath();
    hCtx.moveTo(sx, sy);
    hCtx.lineTo(ex, ey);
    hCtx.stroke();
  }

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 2.9),
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalnessMap: toTexture(metalC, false),
    metalness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.45),
    aoMapIntensity: 0.68,
  });
}

// ============================================================================
// 5. Wood Crate / Shipping Pallet Planks (rich grain fibers + knots + nails + stencils)
// ============================================================================
function buildWoodCrate(
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(505);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  aCtx.fillStyle = '#7a6144';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.fillStyle = '#929292';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#d4d4d4';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  const planks = 6;
  const plankH = TEX_SIZE / planks;

  for (let p = 0; p < planks; p++) {
    const py = p * plankH;
    const tone = (rng() - 0.5) * 26;
    const r = Math.round(126 + tone);
    const g = Math.round(98 + tone * 0.85);
    const b = Math.round(68 + tone * 0.65);
    aCtx.fillStyle = `rgb(${r},${g},${b})`;
    aCtx.fillRect(0, py + 4, TEX_SIZE, plankH - 8);

    // Subtle per-plank roughness variance
    const rv = Math.round(206 + (rng() - 0.5) * 26);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(0, py + 4, TEX_SIZE, plankH - 8);

    // Rich multi-frequency wood grain fibers
    for (let f = 0; f < 88; f++) {
      const fy = py + 7 + rng() * (plankH - 14);
      const darkFiber = rng() > 0.45;
      aCtx.strokeStyle = darkFiber ? 'rgba(52, 36, 20, 0.26)' : 'rgba(168, 140, 102, 0.18)';
      aCtx.lineWidth = 0.9 + rng() * 2.4;
      const c1 = (rng() - 0.5) * 14;
      const c2 = (rng() - 0.5) * 14;
      aCtx.beginPath();
      aCtx.moveTo(0, fy);
      aCtx.bezierCurveTo(TEX_SIZE * 0.33, fy + c1, TEX_SIZE * 0.66, fy + c2, TEX_SIZE, fy);
      aCtx.stroke();

      hCtx.strokeStyle = darkFiber ? 'rgba(92, 92, 92, 0.42)' : 'rgba(174, 174, 174, 0.36)';
      hCtx.lineWidth = 1.4;
      hCtx.beginPath();
      hCtx.moveTo(0, fy);
      hCtx.bezierCurveTo(TEX_SIZE * 0.33, fy + c1, TEX_SIZE * 0.66, fy + c2, TEX_SIZE, fy);
      hCtx.stroke();
    }

    // Wood knots with concentric growth rings
    if (rng() > 0.35) {
      const kx = 85 + rng() * (TEX_SIZE - 170);
      const ky = py + 28 + rng() * (plankH - 56);
      const krx = 16 + rng() * 14;
      const kry = 7 + rng() * 7;

      // Outer growth ring halo
      aCtx.strokeStyle = 'rgba(62, 42, 22, 0.38)';
      aCtx.lineWidth = 2.5;
      aCtx.beginPath();
      aCtx.ellipse(kx, ky, krx * 1.45, kry * 1.45, 0, 0, Math.PI * 2);
      aCtx.stroke();

      // Dark knot core
      aCtx.fillStyle = 'rgba(48, 30, 16, 0.78)';
      aCtx.beginPath();
      aCtx.ellipse(kx, ky, krx, kry, 0, 0, Math.PI * 2);
      aCtx.fill();

      hCtx.fillStyle = '#525252';
      hCtx.beginPath();
      hCtx.ellipse(kx, ky, krx, kry, 0, 0, Math.PI * 2);
      hCtx.fill();
    }

    // Chamfered plank seam
    aCtx.fillStyle = '#20160e';
    aCtx.fillRect(0, py, TEX_SIZE, 6);
    aCtx.fillStyle = 'rgba(182, 152, 114, 0.16)';
    aCtx.fillRect(0, py + 6, TEX_SIZE, 2);

    hCtx.fillStyle = '#545454';
    hCtx.fillRect(0, py - 2, TEX_SIZE, 10);
    hCtx.fillStyle = '#121212';
    hCtx.fillRect(0, py, TEX_SIZE, 6);

    rCtx.fillStyle = '#f2f2f2';
    rCtx.fillRect(0, py, TEX_SIZE, 7);

    // Rusty nails + subtle iron stain halos near left and right edges
    for (const nx of [44, TEX_SIZE - 44]) {
      for (const nyOff of [plankH * 0.3, plankH * 0.7]) {
        const ny = py + nyOff;
        // Subtle dark iron bleed around nail
        const nGrad = aCtx.createRadialGradient(nx, ny, 2, nx, ny, 14);
        nGrad.addColorStop(0, 'rgba(34, 24, 18, 0.55)');
        nGrad.addColorStop(1, 'rgba(34, 24, 18, 0)');
        aCtx.fillStyle = nGrad;
        aCtx.beginPath();
        aCtx.arc(nx, ny, 14, 0, Math.PI * 2);
        aCtx.fill();

        aCtx.fillStyle = '#2b2420';
        aCtx.beginPath();
        aCtx.arc(nx, ny, 6, 0, Math.PI * 2);
        aCtx.fill();
        aCtx.fillStyle = 'rgba(140, 128, 118, 0.35)';
        aCtx.beginPath();
        aCtx.arc(nx - 1.5, ny - 1.5, 2, 0, Math.PI * 2);
        aCtx.fill();

        hCtx.fillStyle = '#282828';
        hCtx.beginPath();
        hCtx.arc(nx, ny, 7, 0, Math.PI * 2);
        hCtx.fill();
      }
    }
  }

  // Outer crate reinforcement border battens with recessed inner shadow
  aCtx.strokeStyle = 'rgba(26, 18, 12, 0.45)';
  aCtx.lineWidth = 62;
  aCtx.strokeRect(28, 28, TEX_SIZE - 56, TEX_SIZE - 56);
  aCtx.strokeStyle = 'rgba(88, 68, 46, 0.88)';
  aCtx.lineWidth = 54;
  aCtx.strokeRect(27, 27, TEX_SIZE - 54, TEX_SIZE - 54);

  hCtx.strokeStyle = '#383838';
  hCtx.lineWidth = 62;
  hCtx.strokeRect(28, 28, TEX_SIZE - 56, TEX_SIZE - 56);
  hCtx.strokeStyle = '#cfcfcf';
  hCtx.lineWidth = 52;
  hCtx.strokeRect(27, 27, TEX_SIZE - 54, TEX_SIZE - 54);

  // Crisp industrial military stencil markings
  aCtx.save();
  aCtx.fillStyle = 'rgba(22, 22, 20, 0.58)';
  aCtx.font = 'bold 68px monospace';
  aCtx.fillText('LOT-04B', 124, 304);
  aCtx.font = 'bold 38px monospace';
  aCtx.fillText('MIL-SPEC // 48 KG', 124, 364);
  aCtx.font = 'bold 26px monospace';
  aCtx.fillText('ORDNANCE SUPPLY - HANDLE DRY', 124, 412);
  // Subtle stencil box frame
  aCtx.strokeStyle = 'rgba(22, 22, 20, 0.42)';
  aCtx.lineWidth = 4;
  aCtx.strokeRect(112, 232, 470, 202);
  aCtx.restore();

  // Weathering grunge, micro wood grain & fine open-pore vessels
  for (let i = 0; i < 2400; i++) {
    const px = rng() * TEX_SIZE;
    const py = rng() * TEX_SIZE;
    const plen = 8 + rng() * 24;
    aCtx.fillStyle = 'rgba(38, 25, 14, 0.22)';
    aCtx.fillRect(px, py, plen, 1.1);
    hCtx.fillStyle = 'rgba(62, 62, 62, 0.26)';
    hCtx.fillRect(px, py, plen, 1.1);
  }

  // Subtle horizontal drying checks / weathered splinter hairlines
  for (let i = 0; i < 16; i++) {
    let sx = rng() * TEX_SIZE;
    let sy = rng() * TEX_SIZE;
    aCtx.strokeStyle = 'rgba(28, 18, 10, 0.52)';
    aCtx.lineWidth = 1.2;
    hCtx.strokeStyle = '#242424';
    hCtx.lineWidth = 1.8;
    aCtx.beginPath();
    hCtx.beginPath();
    aCtx.moveTo(sx, sy);
    hCtx.moveTo(sx, sy);
    for (let s = 0; s < 6; s++) {
      sx += 14 + rng() * 22;
      sy += (rng() - 0.5) * 4.5;
      aCtx.lineTo(sx, sy);
      hCtx.lineTo(sx, sy);
    }
    aCtx.stroke();
    hCtx.stroke();
  }

  // Subtle handling grease / damp warehouse floor stain blotches
  for (let i = 0; i < 8; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 40 + rng() * 95;
    const ry = 28 + rng() * 70;
    drawWrappedBlob(aCtx, x, y, rx, ry, 'rgba(32, 24, 16, 0.22)', 'rgba(32, 24, 16, 0)');
    drawWrappedBlob(rCtx, x, y, rx * 0.85, ry * 0.85, 'rgba(136, 136, 136, 0.42)', 'rgba(136, 136, 136, 0)');
  }

  aCtx.globalAlpha = 0.20;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.14;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  hCtx.globalAlpha = 0.22;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 2.7),
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.6),
    aoMapIntensity: 0.72,
    metalness: 0.04,
  });
}

// ============================================================================
// 6. Ceiling Concrete (dark stained precast ribbed concrete slabs)
// ============================================================================
function buildCeilingConcrete(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(606);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  aCtx.fillStyle = '#3c3e40';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.42;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.24;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.16;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#e6e6e6';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Ribbed precast slab channels with chamfered shoulders
  const ribs = 4;
  const step = TEX_SIZE / ribs;
  for (let i = 0; i < ribs; i++) {
    const x = i * step;
    aCtx.fillStyle = 'rgba(16, 17, 18, 0.70)';
    aCtx.fillRect(x, 0, 28, TEX_SIZE);
    aCtx.fillStyle = 'rgba(114, 116, 118, 0.18)';
    aCtx.fillRect(x + 28, 0, 12, TEX_SIZE);

    hCtx.fillStyle = '#202020';
    hCtx.fillRect(x, 0, 26, TEX_SIZE);
    hCtx.fillStyle = '#686868';
    hCtx.fillRect(x + 26, 0, 8, TEX_SIZE);
    hCtx.fillStyle = '#b4b4b4';
    hCtx.fillRect(x + 34, 0, step - 38, TEX_SIZE);
    hCtx.fillStyle = '#686868';
    hCtx.fillRect(x + step - 4, 0, 4, TEX_SIZE);
  }

  hCtx.globalAlpha = 0.30;
  hCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.28;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  // Water leak & soot stains
  for (let i = 0; i < 12; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 65 + rng() * 145;
    const ry = 65 + rng() * 145;
    drawWrappedBlob(aCtx, x, y, rx, ry, 'rgba(20, 19, 17, 0.45)', 'rgba(20, 19, 17, 0)');
    drawWrappedBlob(rCtx, x, y, rx * 0.7, ry * 0.7, 'rgba(142, 142, 142, 0.5)', 'rgba(142, 142, 142, 0)');
  }

  addConcretePores(aCtx, hCtx, rng, 500, 2.2);

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 2.6),
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.65),
    aoMapIntensity: 0.76,
    metalness: 0.05,
  });
}

// ============================================================================
// 7. Hazard Stripe (worn yellow/black diagonal safety stripes + chipped paint)
// ============================================================================
function buildHazardStripe(
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(707);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  aCtx.fillStyle = '#c4961a';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.fillStyle = '#909090';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#a8a8a8';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Diagonal black stripes (exact periodic 45-deg tile at 1024px)
  const stripeW = 128;
  aCtx.fillStyle = '#1b1c1d';
  for (let i = -TEX_SIZE; i < TEX_SIZE * 2; i += stripeW * 2) {
    aCtx.beginPath();
    aCtx.moveTo(i, 0);
    aCtx.lineTo(i + stripeW, 0);
    aCtx.lineTo(i + stripeW - TEX_SIZE, TEX_SIZE);
    aCtx.lineTo(i - TEX_SIZE, TEX_SIZE);
    aCtx.closePath();
    aCtx.fill();
  }

  // Subtle paint stipple & substrate concrete texture underneath
  hCtx.globalAlpha = 0.30;
  hCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.25;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  // Heavy industrial scuffs & jagged chipped paint exposing concrete underneath
  for (let i = 0; i < 85; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const w = 10 + rng() * 48;
    const h = 6 + rng() * 24;
    aCtx.fillStyle = `rgba(92, 94, 90, ${(0.38 + rng() * 0.45).toFixed(2)})`;
    aCtx.fillRect(x, y, w, h);
    hCtx.fillStyle = '#4c4c4c';
    hCtx.fillRect(x, y, w, h);
    rCtx.fillStyle = '#e4e4e4';
    rCtx.fillRect(x, y, w, h);
  }

  // Fine scuff scratches
  for (let i = 0; i < 65; i++) {
    const sx = rng() * TEX_SIZE;
    const sy = rng() * TEX_SIZE;
    const len = 14 + rng() * 54;
    const ang = rng() * Math.PI * 2;
    aCtx.strokeStyle = 'rgba(105, 107, 102, 0.45)';
    aCtx.lineWidth = 1.5 + rng() * 2.0;
    aCtx.beginPath();
    aCtx.moveTo(sx, sy);
    aCtx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    aCtx.stroke();
  }

  // Grime overlay
  aCtx.globalAlpha = 0.24;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.14;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 2.2),
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.3),
    aoMapIntensity: 0.6,
    metalness: 0.12,
  });
}

// ============================================================================
// 8. Tactical Steel Target (AR500 plate + bullseye + impact patina + metalnessMap)
// ============================================================================
function buildSteelTarget(
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(808);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();
  const [metalC, mCtx] = makeCanvas();

  // Dark AR500 gunmetal steel base
  aCtx.fillStyle = '#2d3136';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.24;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.16;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.28;
  hCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.24;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  rCtx.fillStyle = '#9a9a9a';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  mCtx.fillStyle = '#c4c4c4'; // bare painted/mill-scale steel
  mCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  const cx = TEX_SIZE * 0.5;
  const cy = TEX_SIZE * 0.48;

  // Subtle torch-cut edge bevel highlight
  aCtx.strokeStyle = 'rgba(130, 138, 146, 0.25)';
  aCtx.lineWidth = 10;
  aCtx.strokeRect(5, 5, TEX_SIZE - 10, TEX_SIZE - 10);

  // White stenciled outer silhouette box & scoring ring
  aCtx.strokeStyle = 'rgba(225, 228, 224, 0.85)';
  aCtx.lineWidth = 20;
  aCtx.strokeRect(72, 72, TEX_SIZE - 144, TEX_SIZE - 144);

  aCtx.beginPath();
  aCtx.arc(cx, cy, 284, 0, Math.PI * 2);
  aCtx.stroke();

  // White inner ring
  aCtx.fillStyle = 'rgba(220, 224, 218, 0.88)';
  aCtx.beginPath();
  aCtx.arc(cx, cy, 184, 0, Math.PI * 2);
  aCtx.fill();

  // Red tactical A-zone center bullseye
  aCtx.fillStyle = '#b52822';
  aCtx.beginPath();
  aCtx.arc(cx, cy, 104, 0, Math.PI * 2);
  aCtx.fill();

  // Crosshair ticks
  aCtx.strokeStyle = 'rgba(230, 230, 225, 0.78)';
  aCtx.lineWidth = 8;
  aCtx.beginPath();
  aCtx.moveTo(cx - 350, cy);
  aCtx.lineTo(cx - 230, cy);
  aCtx.moveTo(cx + 230, cy);
  aCtx.lineTo(cx + 350, cy);
  aCtx.moveTo(cx, cy - 350);
  aCtx.lineTo(cx, cy - 230);
  aCtx.moveTo(cx, cy + 230);
  aCtx.lineTo(cx, cy + 350);
  aCtx.stroke();

  // Stenciled plate markings
  aCtx.save();
  aCtx.fillStyle = 'rgba(215, 218, 214, 0.42)';
  aCtx.font = 'bold 30px monospace';
  aCtx.fillText('AR500 // 3/8"', 106, 134);
  aCtx.restore();

  // Matte paint roughness & lower metalness on painted target center
  rCtx.fillStyle = '#c8c8c8';
  rCtx.beginPath();
  rCtx.arc(cx, cy, 290, 0, Math.PI * 2);
  rCtx.fill();

  mCtx.fillStyle = '#484848';
  mCtx.beginPath();
  mCtx.arc(cx, cy, 290, 0, Math.PI * 2);
  mCtx.fill();

  // Previous bullet lead-splatter scuff marks clustered around center
  for (let i = 0; i < 32; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = Math.pow(rng(), 0.72) * 315;
    const sx = cx + Math.cos(angle) * dist;
    const sy = cy + Math.sin(angle) * dist;
    const sr = 10 + rng() * 22;

    // Radial copper/lead splash rays
    for (let ray = 0; ray < 6; ray++) {
      const ra = rng() * Math.PI * 2;
      const rLen = sr * (0.9 + rng() * 0.9);
      aCtx.strokeStyle = ray % 3 === 0 ? 'rgba(182, 134, 86, 0.45)' : 'rgba(186, 192, 198, 0.48)';
      aCtx.lineWidth = 1.6;
      aCtx.beginPath();
      aCtx.moveTo(sx, sy);
      aCtx.lineTo(sx + Math.cos(ra) * rLen, sy + Math.sin(ra) * rLen);
      aCtx.stroke();
    }

    // Subtle carbon/powder scorch halo flanking bullet impact
    const scorch = aCtx.createRadialGradient(sx, sy, sr * 0.45, sx, sy, sr * 1.65);
    scorch.addColorStop(0, 'rgba(18, 18, 20, 0.42)');
    scorch.addColorStop(1, 'rgba(18, 18, 20, 0)');
    aCtx.fillStyle = scorch;
    aCtx.beginPath();
    aCtx.arc(sx, sy, sr * 1.65, 0, Math.PI * 2);
    aCtx.fill();

    // Bright silvery splatter halo
    const grad = aCtx.createRadialGradient(sx, sy, 2, sx, sy, sr);
    grad.addColorStop(0, 'rgba(222, 226, 232, 0.94)');
    grad.addColorStop(0.55, 'rgba(132, 138, 144, 0.68)');
    grad.addColorStop(1, 'rgba(60, 64, 68, 0)');
    aCtx.fillStyle = grad;
    aCtx.beginPath();
    aCtx.arc(sx, sy, sr, 0, Math.PI * 2);
    aCtx.fill();

    // Shiny exposed metal in roughnessMap & metalnessMap
    rCtx.fillStyle = '#222222';
    rCtx.beginPath();
    rCtx.arc(sx, sy, sr * 0.72, 0, Math.PI * 2);
    rCtx.fill();

    mCtx.fillStyle = '#f2f2f2';
    mCtx.beginPath();
    mCtx.arc(sx, sy, sr * 0.72, 0, Math.PI * 2);
    mCtx.fill();

    // Slight impact dimple crater in heightfield
    const hGrad = hCtx.createRadialGradient(sx, sy, 1, sx, sy, sr * 0.6);
    hGrad.addColorStop(0, '#323232');
    hGrad.addColorStop(0.7, '#9a9a9a');
    hGrad.addColorStop(1, '#808080');
    hCtx.fillStyle = hGrad;
    hCtx.beginPath();
    hCtx.arc(sx, sy, sr * 0.6, 0, Math.PI * 2);
    hCtx.fill();
  }

  // Fine lead-fragment micro-pitting & rolled mill-scale flecks across plate face
  for (let i = 0; i < 180; i++) {
    const px = 80 + rng() * (TEX_SIZE - 160);
    const py = 80 + rng() * (TEX_SIZE - 160);
    const pr = 1.0 + rng() * 2.4;
    aCtx.fillStyle = rng() > 0.45 ? 'rgba(176, 182, 188, 0.44)' : 'rgba(26, 28, 32, 0.42)';
    aCtx.beginPath();
    aCtx.arc(px, py, pr, 0, Math.PI * 2);
    aCtx.fill();
    hCtx.fillStyle = '#4a4a4a';
    hCtx.beginPath();
    hCtx.arc(px, py, pr, 0, Math.PI * 2);
    hCtx.fill();
  }

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 2.2),
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalnessMap: toTexture(metalC, false),
    metalness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.25),
    aoMapIntensity: 0.55,
  });
}

// ============================================================================
// 9. Dark Structural Steel (rolled mill-scale + brushed grain + welds/scratches)
// ============================================================================
function buildDarkSteel(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement,
  microNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(909);
  const [albedoC, aCtx] = makeCanvas();
  const [heightC, hCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();
  const [metalC, mCtx] = makeCanvas();

  // Base dark gunmetal matching original 0x262a2e
  aCtx.fillStyle = '#262a2e';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.22;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.16;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.14;
  aCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.28;
  hCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 0.30;
  hCtx.drawImage(microNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  hCtx.globalAlpha = 1.0;

  // Base roughness ~0.55, metalness ~0.78
  rCtx.fillStyle = '#8c8c8c';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 0.25;
  rCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 1.0;

  mCtx.fillStyle = '#c8c8c8';
  mCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Subtle rolled/brushed horizontal streaks
  for (let i = 0; i < 140; i++) {
    const y = rng() * TEX_SIZE;
    const h = 1 + rng() * 3;
    aCtx.fillStyle = rng() > 0.5 ? 'rgba(130, 140, 148, 0.05)' : 'rgba(10, 12, 14, 0.07)';
    aCtx.fillRect(0, y, TEX_SIZE, h);
    hCtx.fillStyle = rng() > 0.5 ? 'rgba(150, 150, 150, 0.14)' : 'rgba(108, 108, 108, 0.14)';
    hCtx.fillRect(0, y, TEX_SIZE, h);
  }

  // Subtle dusty/oxidized matte patches
  for (let i = 0; i < 14; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 38 + rng() * 90;
    const ry = 32 + rng() * 80;
    drawWrappedBlob(aCtx, x, y, rx, ry, 'rgba(64, 46, 34, 0.22)', 'rgba(64, 46, 34, 0)');
    drawWrappedBlob(rCtx, x, y, rx, ry, 'rgba(215, 215, 215, 0.65)', 'rgba(215, 215, 215, 0)');
    drawWrappedBlob(mCtx, x, y, rx, ry, 'rgba(70, 70, 70, 0.55)', 'rgba(70, 70, 70, 0)');
  }

  // Crisp edge-wear / handling micro-scratches
  for (let i = 0; i < 55; i++) {
    const sx = rng() * TEX_SIZE;
    const sy = rng() * TEX_SIZE;
    const len = 14 + rng() * 64;
    const ang = (rng() - 0.5) * 1.6;
    const ex = sx + Math.cos(ang) * len;
    const ey = sy + Math.sin(ang) * len;

    aCtx.strokeStyle = 'rgba(142, 150, 158, 0.36)';
    aCtx.lineWidth = 1.0 + rng() * 1.2;
    aCtx.beginPath();
    aCtx.moveTo(sx, sy);
    aCtx.lineTo(ex, ey);
    aCtx.stroke();

    rCtx.strokeStyle = '#383838';
    rCtx.lineWidth = 1.8;
    rCtx.beginPath();
    rCtx.moveTo(sx, sy);
    rCtx.lineTo(ex, ey);
    rCtx.stroke();

    mCtx.strokeStyle = '#ececec';
    mCtx.lineWidth = 1.8;
    mCtx.beginPath();
    mCtx.moveTo(sx, sy);
    mCtx.lineTo(ex, ey);
    mCtx.stroke();
  }

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    normalMap: heightToNormalTexture(heightC, 1.9),
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalnessMap: toTexture(metalC, false),
    metalness: 1.0,
    aoMap: heightToAOTexture(heightC, 1.2),
    aoMapIntensity: 0.55,
  });
}

/**
 * Generates the complete high-detail 1024x1024 procedural PBR material library
 * for the CQB facility, with true Scharr tangent-space normal maps, cavity AO,
 * roughness, and metalness maps.
 */
export function createProceduralMaterialLibrary(): ProceduralMaterialLibrary {
  const coarseNoise = createTileableNoiseCanvas(
    9001,
    [
      { freq: 4, amp: 0.48 },
      { freq: 8, amp: 0.28 },
      { freq: 16, amp: 0.16 },
      { freq: 32, amp: 0.08 },
    ],
    128,
    0.85
  );

  const fineNoise = createTileableNoiseCanvas(
    9002,
    [
      { freq: 16, amp: 0.42 },
      { freq: 32, amp: 0.32 },
      { freq: 64, amp: 0.18 },
      { freq: 128, amp: 0.08 },
    ],
    128,
    0.78
  );

  const microNoise = createTileableNoiseCanvas(
    9003,
    [
      { freq: 64, amp: 0.45 },
      { freq: 128, amp: 0.35 },
      { freq: 256, amp: 0.20 },
    ],
    128,
    0.72
  );

  acquireMaterialDetail();
  const lib: ProceduralMaterialLibrary = {
    concreteFloor: buildConcreteFloor(coarseNoise, fineNoise, microNoise),
    concreteWall: buildConcreteWall(coarseNoise, fineNoise, microNoise),
    brickOrBlockWall: buildBrickOrBlockWall(coarseNoise, fineNoise, microNoise),
    rustedMetal: buildRustedMetal(coarseNoise, fineNoise, microNoise),
    woodCrate: buildWoodCrate(fineNoise, microNoise),
    ceilingConcrete: buildCeilingConcrete(coarseNoise, fineNoise, microNoise),
    hazardStripe: buildHazardStripe(fineNoise, microNoise),
    steelTarget: buildSteelTarget(fineNoise, microNoise),
    darkSteel: buildDarkSteel(coarseNoise, fineNoise, microNoise),
  };

  const specs: Array<[keyof ProceduralMaterialLibrary, WearKind, number, number, number]> = [
    ['concreteFloor', 'concrete', 6, 0.7, 0.4],
    ['concreteWall', 'concrete', 6, 0.6, 0.35],
    ['brickOrBlockWall', 'stone', 7, 0.7, 0.3],
    ['rustedMetal', 'rust', 8, 0.5, 0.3],
    ['woodCrate', 'wood', 7, 0.5, 0.25],
    ['ceilingConcrete', 'concrete', 6, 0.6, 0.35],
    ['hazardStripe', 'paint', 8, 0.5, 0.3],
    ['steelTarget', 'metal', 9, 0.4, 0.2],
    ['darkSteel', 'metal', 9, 0.4, 0.3],
  ];
  specs.forEach(([key, kind, scale, nStr, grime], idx) => {
    const mat = lib[key];
    const map = mat.map;
    const rmap = mat.roughnessMap;
    paintSurfaceWear(
      map ? (map.image as HTMLCanvasElement) : null,
      rmap ? (rmap.image as HTMLCanvasElement) : null,
      kind,
      101 + idx
    );
    if (map) map.needsUpdate = true;
    if (rmap) rmap.needsUpdate = true;
    applyMaterialDetail(mat, { detailScale: scale, normalStrength: nStr, grime, edgeWear: kind === 'metal' || kind === 'rust' ? 0.3 : 0.2 });
  });

  return lib;
}
