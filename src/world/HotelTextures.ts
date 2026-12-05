import * as THREE from 'three';
import {
  acquireMaterialDetail,
  applyMaterialDetail,
  createSmudgeRoughnessCanvas,
  paintSurfaceWear,
  releaseMaterialDetail,
  type WearKind,
} from './MaterialDetail';

export interface HotelMaterialLibrary {
  wetAsphalt: THREE.MeshStandardMaterial;
  sidewalkConcrete: THREE.MeshStandardMaterial;
  hotelStucco: THREE.MeshStandardMaterial;
  lobbyMarble: THREE.MeshStandardMaterial;
  hallwayCarpet: THREE.MeshStandardMaterial;
  hotelWall: THREE.MeshStandardMaterial;
  woodPanel: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  brassTrim: THREE.MeshStandardMaterial;
  bedFabric: THREE.MeshStandardMaterial;
  bathTile: THREE.MeshStandardMaterial;
  steelTarget: THREE.MeshStandardMaterial;
  ceilingPlaster: THREE.MeshStandardMaterial;
  sofaFabric: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  carPaintDark: THREE.MeshStandardMaterial;
  carPaintSilver: THREE.MeshStandardMaterial;
  glassTinted: THREE.MeshStandardMaterial;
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

export function createHotelMaterialLibrary(): HotelMaterialLibrary {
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

  // Shared multi-scale tileable noise layers
  const coarseNoise = createTileableNoiseCanvas(
    901,
    [
      { freq: 4, amp: 0.5 },
      { freq: 8, amp: 0.3 },
      { freq: 16, amp: 0.2 },
    ],
    128,
    1.1
  );
  const fineNoise = createTileableNoiseCanvas(
    902,
    [
      { freq: 16, amp: 0.45 },
      { freq: 32, amp: 0.35 },
      { freq: 64, amp: 0.2 },
    ],
    128,
    1.15
  );
  const microNoise = createTileableNoiseCanvas(
    903,
    [
      { freq: 64, amp: 0.55 },
      { freq: 128, amp: 0.45 },
    ],
    128,
    1.2
  );

  // ==========================================================================
  // 1. wetAsphalt (1024) — exterior driveway asphalt, aggregate, rain puddles,
  //    tar cracks, and subtle faded fire-lane / parking markings
  // ==========================================================================
  const buildWetAsphalt = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(1101);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#2c2f33';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.32;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.24;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.25;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.48;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.46;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Damp asphalt base roughness (~0.66 with glossy wet puddle patches)
    rCtx.fillStyle = '#b4b4b4';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.35;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 0.2;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Coarse aggregate pebbles
    for (let i = 0; i < 14000; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const sz = 1.0 + rng() * 2.6;
      const tone = rng();
      if (tone > 0.65) {
        aCtx.fillStyle = `rgba(115, 118, 122, ${(0.12 + rng() * 0.22).toFixed(3)})`;
        hCtx.fillStyle = `rgba(195, 195, 195, ${(0.22 + rng() * 0.25).toFixed(3)})`;
      } else {
        aCtx.fillStyle = `rgba(16, 17, 20, ${(0.18 + rng() * 0.28).toFixed(3)})`;
        hCtx.fillStyle = `rgba(72, 72, 72, ${(0.22 + rng() * 0.28).toFixed(3)})`;
      }
      aCtx.fillRect(x, y, sz, sz);
      hCtx.fillRect(x, y, sz, sz);
    }

    // Wet rain-sheen puddles (darkened albedo, low roughness specular, flattened height)
    for (let i = 0; i < 8; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 80 + rng() * 190;
      const ry = 65 + rng() * 170;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(12, 15, 20, 0.44)', 'rgba(12, 15, 20, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.94, ry * 0.94, 'rgba(24, 24, 24, 0.92)', 'rgba(24, 24, 24, 0)');
      drawWrappedBlob(hCtx, S, x, y, rx * 0.85, ry * 0.85, 'rgba(128, 128, 128, 0.68)', 'rgba(128, 128, 128, 0)');
    }

    // Subtle tire wear tracks
    for (const tx of [S * 0.26, S * 0.74]) {
      const g = aCtx.createLinearGradient(tx - 65, 0, tx + 65, 0);
      g.addColorStop(0, 'rgba(18, 19, 22, 0)');
      g.addColorStop(0.5, 'rgba(18, 19, 22, 0.24)');
      g.addColorStop(1, 'rgba(18, 19, 22, 0)');
      aCtx.fillStyle = g;
      aCtx.fillRect(tx - 65, 0, 130, S);
    }

    // Tar-sealed meandering asphalt cracks
    for (let c = 0; c < 6; c++) {
      let cx = rng() * S;
      let cy = rng() * S;
      let ang = rng() * Math.PI * 2;
      aCtx.strokeStyle = 'rgba(12, 13, 15, 0.76)';
      aCtx.lineWidth = 3.2;
      hCtx.strokeStyle = '#222222';
      hCtx.lineWidth = 4.2;
      rCtx.strokeStyle = 'rgba(55, 55, 55, 0.75)';
      rCtx.lineWidth = 5.0;
      aCtx.beginPath();
      hCtx.beginPath();
      rCtx.beginPath();
      aCtx.moveTo(cx, cy);
      hCtx.moveTo(cx, cy);
      rCtx.moveTo(cx, cy);
      for (let s = 0; s < 16; s++) {
        ang += (rng() - 0.5) * 0.8;
        const step = 14 + rng() * 26;
        cx += Math.cos(ang) * step;
        cy += Math.sin(ang) * step;
        aCtx.lineTo(cx, cy);
        hCtx.lineTo(cx, cy);
        rCtx.lineTo(cx, cy);
      }
      aCtx.stroke();
      hCtx.stroke();
      rCtx.stroke();
    }

    // Subtle faded weathered road-paint edge stripe (very worn, non-distracting)
    aCtx.fillStyle = 'rgba(176, 152, 92, 0.14)';
    aCtx.fillRect(0, S - 26, S, 14);
    for (let i = 0; i < 420; i++) {
      aCtx.fillStyle = 'rgba(35, 38, 42, 0.55)';
      aCtx.fillRect(rng() * S, S - 28 + rng() * 18, 3 + rng() * 8, 2 + rng() * 5);
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.8),
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.4),
        aoMapIntensity: 0.7,
        metalness: 0.08,
      })
    );
  };

  // ==========================================================================
  // 2. sidewalkConcrete (1024) — brushed concrete sidewalk slabs & joints
  // ==========================================================================
  const buildSidewalkConcrete = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(1102);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#787b78';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.34;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.24;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.22;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.42;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.35;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#d4d4d4';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.25;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Fine broom-brushed horizontal finish lines
    for (let y = 0; y < S; y += 3) {
      const bright = rng() > 0.5;
      aCtx.fillStyle = bright ? 'rgba(220,222,216,0.035)' : 'rgba(24,25,24,0.04)';
      aCtx.fillRect(0, y, S, 1.5);
      hCtx.fillStyle = bright ? 'rgba(155,155,155,0.16)' : 'rgba(105,105,105,0.16)';
      hCtx.fillRect(0, y, S, 1.5);
    }

    // Damp curb stains
    for (let i = 0; i < 6; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 70 + rng() * 140;
      const ry = 60 + rng() * 120;
      drawWrappedBlob(aCtx, S, x, y, rx, ry, 'rgba(34, 36, 35, 0.26)', 'rgba(34, 36, 35, 0)');
      drawWrappedBlob(rCtx, S, x, y, rx * 0.85, ry * 0.85, 'rgba(78, 78, 78, 0.65)', 'rgba(78, 78, 78, 0)');
    }

    addSpeckleGrit(aCtx, S, rng, 6500, 0.2, 0.14, 1.8);

    // 2x2 slab expansion joints
    for (const j of [0, S / 2]) {
      aCtx.strokeStyle = 'rgba(28, 30, 29, 0.82)';
      aCtx.lineWidth = 6;
      aCtx.beginPath();
      aCtx.moveTo(j, 0);
      aCtx.lineTo(j, S);
      aCtx.moveTo(0, j);
      aCtx.lineTo(S, j);
      aCtx.stroke();

      hCtx.strokeStyle = '#181818';
      hCtx.lineWidth = 8;
      hCtx.beginPath();
      hCtx.moveTo(j, 0);
      hCtx.lineTo(j, S);
      hCtx.moveTo(0, j);
      hCtx.lineTo(S, j);
      hCtx.stroke();

      rCtx.strokeStyle = '#f2f2f2';
      rCtx.lineWidth = 8;
      rCtx.beginPath();
      rCtx.moveTo(j, 0);
      rCtx.lineTo(j, S);
      rCtx.moveTo(0, j);
      rCtx.lineTo(S, j);
      rCtx.stroke();
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.3),
        normalScale: new THREE.Vector2(1.05, 1.05),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.45),
        aoMapIntensity: 0.72,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 3. hotelStucco (1024) — weathered architectural hotel stucco/ashlar facade
  //    with subtle rain streaking & horizontal architectural reveal grooves
  // ==========================================================================
  const buildHotelStucco = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(1103);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Warm desaturated limestone/stucco facade tone
    aCtx.fillStyle = '#8b8478';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.36;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.28;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(microNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.26;
    hCtx.drawImage(coarseNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.45;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 0.42;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#dcdcdc';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.22;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Subtle ashlar architectural panel courses (4 horizontal bands)
    const rows = 4;
    const rowH = S / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      aCtx.fillStyle = r % 2 === 0 ? 'rgba(255,250,240,0.03)' : 'rgba(20,18,16,0.035)';
      aCtx.fillRect(0, y, S, rowH);

      // Horizontal recessed reveal groove
      aCtx.fillStyle = 'rgba(32, 30, 27, 0.55)';
      aCtx.fillRect(0, y, S, 4);
      aCtx.fillStyle = 'rgba(210, 204, 192, 0.18)';
      aCtx.fillRect(0, y + 4, S, 2);

      hCtx.fillStyle = '#262626';
      hCtx.fillRect(0, y, S, 5);

      // Vertical stone joint offset per row
      const vx = r % 2 === 0 ? S * 0.5 : 0;
      aCtx.fillStyle = 'rgba(36, 34, 30, 0.35)';
      aCtx.fillRect(vx, y, 3, rowH);
      hCtx.fillStyle = '#383838';
      hCtx.fillRect(vx, y, 4, rowH);
    }

    // Rainwater runoff streaks from cornices
    for (let i = 0; i < 44; i++) {
      const sx = rng() * S;
      const sw = 4 + rng() * 20;
      const sh = 140 + rng() * 440;
      const sy = rng() * (S * 0.45);
      const grad = aCtx.createLinearGradient(sx, sy, sx, sy + sh);
      grad.addColorStop(0, 'rgba(32, 30, 28, 0.30)');
      grad.addColorStop(1, 'rgba(32, 30, 28, 0)');
      aCtx.fillStyle = grad;
      aCtx.fillRect(sx, sy, sw, sh);

      const rg = rCtx.createLinearGradient(sx, sy, sx, sy + sh);
      rg.addColorStop(0, 'rgba(135, 135, 135, 0.42)');
      rg.addColorStop(1, 'rgba(135, 135, 135, 0)');
      rCtx.fillStyle = rg;
      rCtx.fillRect(sx, sy, sw, sh);
    }

    // Subtle stucco pebble grit
    addSpeckleGrit(aCtx, S, rng, 8500, 0.18, 0.14, 2.0);
    addSpeckleGrit(hCtx, S, rng, 7000, 0.28, 0.24, 1.9);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.5),
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.4),
        aoMapIntensity: 0.72,
        metalness: 0.03,
      })
    );
  };

  // ==========================================================================
  // 4. lobbyMarble (1024) — dark veined marble/terrazzo lobby floor tile with
  //    polished specular reflection and recessed grout lines
  // ==========================================================================
  const buildLobbyMarble = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(1104);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Rich charcoal-slate & warm cream-gold marble base
    aCtx.fillStyle = '#292c30';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.24;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.14;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    // Smooth polished stone heightfield
    hCtx.fillStyle = '#909090';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.08;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Polished glossy marble (~0.24 roughness with micro-scuff variation)
    rCtx.fillStyle = '#404040';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.18;
    rCtx.drawImage(coarseNoise, 0, 0, S, S);
    rCtx.globalAlpha = 0.12;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Subtle tile-to-tile tonal variance (4x4 large stone slabs)
    const grid = 4;
    const cell = S / grid;
    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        const delta = (rng() - 0.5) * 24;
        aCtx.fillStyle = delta > 0 ? `rgba(210,205,195,${(delta / 260).toFixed(3)})` : `rgba(8,10,12,${(-delta / 220).toFixed(3)})`;
        aCtx.fillRect(gx * cell, gy * cell, cell, cell);
      }
    }

    // Organic marble veining (pale ivory & warm muted gold)
    for (let v = 0; v < 26; v++) {
      let vx = rng() * S;
      let vy = rng() * S;
      let ang = -0.5 + rng() * 1.0;
      const isGold = v % 4 === 0;
      aCtx.strokeStyle = isGold
        ? `rgba(176, 152, 112, ${(0.12 + rng() * 0.14).toFixed(3)})`
        : `rgba(186, 190, 196, ${(0.1 + rng() * 0.16).toFixed(3)})`;
      aCtx.lineWidth = 1.0 + rng() * 2.8;
      aCtx.beginPath();
      aCtx.moveTo(vx, vy);
      for (let step = 0; step < 22; step++) {
        ang += (rng() - 0.5) * 0.55;
        vx += Math.cos(ang) * (16 + rng() * 22);
        vy += Math.sin(ang) * (16 + rng() * 22);
        aCtx.lineTo(vx, vy);
      }
      aCtx.stroke();
    }

    // Subtle inlaid brass/dark grout lines between slabs
    for (let i = 0; i < grid; i++) {
      const pos = Math.round(i * cell);
      aCtx.strokeStyle = 'rgba(14, 15, 17, 0.85)';
      aCtx.lineWidth = 4;
      aCtx.beginPath();
      aCtx.moveTo(pos, 0);
      aCtx.lineTo(pos, S);
      aCtx.moveTo(0, pos);
      aCtx.lineTo(S, pos);
      aCtx.stroke();

      // Recessed chamfered grout groove in heightfield
      hCtx.strokeStyle = '#242424';
      hCtx.lineWidth = 6;
      hCtx.beginPath();
      hCtx.moveTo(pos, 0);
      hCtx.lineTo(pos, S);
      hCtx.moveTo(0, pos);
      hCtx.lineTo(S, pos);
      hCtx.stroke();

      // Matte grout roughness
      rCtx.strokeStyle = '#dcdcdc';
      rCtx.lineWidth = 6;
      rCtx.beginPath();
      rCtx.moveTo(pos, 0);
      rCtx.lineTo(pos, S);
      rCtx.moveTo(0, pos);
      rCtx.lineTo(S, pos);
      rCtx.stroke();
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.9),
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.25),
        aoMapIntensity: 0.6,
        metalness: 0.14,
      })
    );
  };

  // ==========================================================================
  // 5. hallwayCarpet (1024) — moody geometric patterned hotel corridor carpet
  //    with woven tufted fiber normal detail
  // ==========================================================================
  const buildHallwayCarpet = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(1105);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Moody deep burgundy-charcoal hotel carpet base
    aCtx.fillStyle = '#3b2427';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.2;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    // Geometric Art-Deco / vintage hotel diamond trellis motif (4x4 repeating cells)
    const cells = 4;
    const cs = S / cells;
    for (let gy = 0; gy < cells; gy++) {
      for (let gx = 0; gx < cells; gx++) {
        const cx = (gx + 0.5) * cs;
        const cy = (gy + 0.5) * cs;

        // Outer muted slate-gold diamond
        aCtx.strokeStyle = 'rgba(154, 128, 86, 0.44)';
        aCtx.lineWidth = 8;
        aCtx.beginPath();
        aCtx.moveTo(cx, gy * cs + 14);
        aCtx.lineTo((gx + 1) * cs - 14, cy);
        aCtx.lineTo(cx, (gy + 1) * cs - 14);
        aCtx.lineTo(gx * cs + 14, cy);
        aCtx.closePath();
        aCtx.stroke();

        // Inner dark charcoal-crimson medallion
        aCtx.fillStyle = 'rgba(34, 22, 26, 0.55)';
        aCtx.beginPath();
        aCtx.moveTo(cx, cy - cs * 0.25);
        aCtx.lineTo(cx + cs * 0.25, cy);
        aCtx.lineTo(cx, cy + cs * 0.25);
        aCtx.lineTo(cx - cs * 0.25, cy);
        aCtx.closePath();
        aCtx.fill();

        aCtx.strokeStyle = 'rgba(180, 148, 96, 0.35)';
        aCtx.lineWidth = 3;
        aCtx.stroke();

        // Corner accent dots
        aCtx.fillStyle = 'rgba(150, 124, 82, 0.32)';
        aCtx.fillRect(gx * cs - 6, gy * cs - 6, 12, 12);
      }
    }

    // Woven carpet tuft micro-heightfield
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.5;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    // Fine directional weave loops
    for (let y = 0; y < S; y += 4) {
      for (let x = 0; x < S; x += 4) {
        const v = 104 + (((x + y) % 8 === 0 ? 34 : 0) + ((rng() * 38) | 0));
        hCtx.fillStyle = `rgb(${v},${v},${v})`;
        hCtx.fillRect(x, y, 3, 2);
      }
    }

    // Foot traffic wear darkening down center
    const wearGrad = aCtx.createLinearGradient(0, 0, S, 0);
    wearGrad.addColorStop(0, 'rgba(12, 10, 10, 0.0)');
    wearGrad.addColorStop(0.5, 'rgba(12, 10, 10, 0.22)');
    wearGrad.addColorStop(1, 'rgba(12, 10, 10, 0.0)');
    aCtx.fillStyle = wearGrad;
    aCtx.fillRect(0, 0, S, S);

    // High matte roughness (~0.92)
    rCtx.fillStyle = '#ebebeb';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.14;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.2),
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.3),
        aoMapIntensity: 0.65,
        metalness: 0.0,
      })
    );
  };

  // ==========================================================================
  // 6. hotelWall (1024) — wainscoted hotel interior plaster/wallpaper + chair-rail
  // ==========================================================================
  const buildHotelWall = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(1106);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    const railY = Math.round(S * 0.62);

    // Upper muted olive-taupe textured hotel wallpaper
    aCtx.fillStyle = '#737065';
    aCtx.fillRect(0, 0, S, railY);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.14;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    // Subtle vertical wallpaper stripes on upper section
    for (let x = 0; x < S; x += 32) {
      aCtx.fillStyle = 'rgba(255, 248, 232, 0.045)';
      aCtx.fillRect(x, 0, 12, railY);
      aCtx.fillStyle = 'rgba(24, 22, 20, 0.04)';
      aCtx.fillRect(x + 12, 0, 4, railY);
    }

    // Lower painted timber wainscoting (darker warm charcoal-taupe)
    aCtx.fillStyle = '#47433d';
    aCtx.fillRect(0, railY, S, S - railY);

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.18;
    hCtx.drawImage(fineNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#d8d8d8';
    rCtx.fillRect(0, 0, S, railY);
    rCtx.fillStyle = '#a8a8a8';
    rCtx.fillRect(0, railY, S, S - railY);

    // Wainscoting recessed architectural panels (4 across)
    const pCount = 4;
    const pw = S / pCount;
    for (let i = 0; i < pCount; i++) {
      const px = i * pw + 26;
      const py = railY + 34;
      const w = pw - 52;
      const h = S - railY - 82;

      // Outer bevel highlight & inner recess shadow
      aCtx.strokeStyle = 'rgba(22, 20, 18, 0.65)';
      aCtx.lineWidth = 6;
      aCtx.strokeRect(px, py, w, h);
      aCtx.strokeStyle = 'rgba(130, 124, 114, 0.25)';
      aCtx.lineWidth = 3;
      aCtx.strokeRect(px + 5, py + 5, w - 10, h - 10);

      hCtx.strokeStyle = '#363636';
      hCtx.lineWidth = 9;
      hCtx.strokeRect(px, py, w, h);
      hCtx.fillStyle = '#707070';
      hCtx.fillRect(px + 6, py + 6, w - 12, h - 12);
    }

    // Prominent wooden chair-rail molding bar
    aCtx.fillStyle = '#3b2e24';
    aCtx.fillRect(0, railY - 12, S, 24);
    aCtx.fillStyle = 'rgba(185, 165, 140, 0.26)';
    aCtx.fillRect(0, railY - 12, S, 4);
    aCtx.fillStyle = 'rgba(14, 12, 10, 0.72)';
    aCtx.fillRect(0, railY + 12, S, 6);

    hCtx.fillStyle = '#d4d4d4';
    hCtx.fillRect(0, railY - 11, S, 22);
    hCtx.fillStyle = '#202020';
    hCtx.fillRect(0, railY + 11, S, 5);

    rCtx.fillStyle = '#787878';
    rCtx.fillRect(0, railY - 12, S, 24);

    // Baseboard trim along bottom
    aCtx.fillStyle = '#2d241d';
    aCtx.fillRect(0, S - 32, S, 32);
    hCtx.fillStyle = '#c0c0c0';
    hCtx.fillRect(0, S - 30, S, 30);

    // Light scuff marks & aging
    addSpeckleGrit(aCtx, S, rng, 3800, 0.12, 0.08, 1.6);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.2),
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.35),
        aoMapIntensity: 0.65,
        metalness: 0.04,
      })
    );
  };

  // ==========================================================================
  // 7. woodPanel (1024) — rich dark walnut/mahogany wood grain for reception,
  //    doors, desks, and hotel trim
  // ==========================================================================
  const buildWoodPanel = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(1107);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#472c1e';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#767676';
    rCtx.fillRect(0, 0, S, S);

    // Vertical walnut grain fibers
    for (let i = 0; i < 420; i++) {
      const x = rng() * S;
      const w = 1.5 + rng() * 6.5;
      const dark = rng() > 0.42;
      aCtx.fillStyle = dark
        ? `rgba(26, 14, 9, ${(0.08 + rng() * 0.2).toFixed(3)})`
        : `rgba(116, 76, 48, ${(0.06 + rng() * 0.14).toFixed(3)})`;
      aCtx.fillRect(x, 0, w, S);

      hCtx.fillStyle = dark ? 'rgba(92,92,92,0.22)' : 'rgba(156,156,156,0.22)';
      hCtx.fillRect(x, 0, w, S);

      rCtx.fillStyle = dark ? 'rgba(145,145,145,0.18)' : 'rgba(95,95,95,0.18)';
      rCtx.fillRect(x, 0, w, S);
    }

    // Subtle vertical panel tongue-and-groove seams (4 planks)
    const planks = 4;
    const pw = S / planks;
    for (let i = 0; i < planks; i++) {
      const x = Math.round(i * pw);
      aCtx.fillStyle = 'rgba(16, 9, 6, 0.72)';
      aCtx.fillRect(x, 0, 4, S);
      hCtx.fillStyle = '#242424';
      hCtx.fillRect(x, 0, 5, S);
      rCtx.fillStyle = '#dcdcdc';
      rCtx.fillRect(x, 0, 5, S);
    }

    // Fine wood pore streaks
    for (let i = 0; i < 3200; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const len = 8 + rng() * 24;
      aCtx.fillStyle = 'rgba(18, 10, 6, 0.24)';
      aCtx.fillRect(x, y, 1.2, len);
      hCtx.fillStyle = 'rgba(65, 65, 65, 0.26)';
      hCtx.fillRect(x, y, 1.2, len);
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.9),
        normalScale: new THREE.Vector2(0.9, 0.9),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.2),
        aoMapIntensity: 0.58,
        metalness: 0.06,
      })
    );
  };

  // ==========================================================================
  // 8. darkMetal (512) — powder-coated architectural dark steel / ironwork
  // ==========================================================================
  const buildDarkMetal = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(1108);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#26292e';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.24;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    rCtx.fillStyle = '#6c6c6c';
    rCtx.fillRect(0, 0, S, S);
    rCtx.globalAlpha = 0.22;
    rCtx.drawImage(fineNoise, 0, 0, S, S);
    rCtx.globalAlpha = 1.0;

    // Subtle brushed directional scratches
    for (let i = 0; i < 240; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const len = 18 + rng() * 64;
      aCtx.fillStyle = rng() > 0.5 ? 'rgba(130,136,144,0.08)' : 'rgba(10,12,14,0.12)';
      aCtx.fillRect(x, y, len, 1.2);
      hCtx.fillStyle = rng() > 0.5 ? 'rgba(155,155,155,0.2)' : 'rgba(95,95,95,0.2)';
      hCtx.fillRect(x, y, len, 1.2);
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.6),
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.1),
        aoMapIntensity: 0.5,
        metalness: 0.78,
      })
    );
  };

  // ==========================================================================
  // 9. brassTrim (512) — aged hotel brushed brass for railings, door hardware,
  //    luggage cart, and signage accents
  // ==========================================================================
  const buildBrassTrim = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(1109);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#b4924c';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.16;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#525252';
    rCtx.fillRect(0, 0, S, S);

    // Fine brushed metal grain + tarnished patina flecks
    for (let i = 0; i < 320; i++) {
      const y = rng() * S;
      aCtx.fillStyle = rng() > 0.5 ? 'rgba(230,205,135,0.08)' : 'rgba(65,50,22,0.09)';
      aCtx.fillRect(0, y, S, 1.2);
      hCtx.fillStyle = rng() > 0.5 ? 'rgba(148,148,148,0.18)' : 'rgba(108,108,108,0.18)';
      hCtx.fillRect(0, y, S, 1.2);
    }
    for (let i = 0; i < 10; i++) {
      drawWrappedBlob(aCtx, S, rng() * S, rng() * S, 40 + rng() * 70, 40 + rng() * 70, 'rgba(68,54,28,0.22)', 'rgba(68,54,28,0)');
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.3),
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        metalness: 0.88,
      })
    );
  };

  // ==========================================================================
  // 10. bedFabric (512) — woven hotel linen bedspread fabric
  // ==========================================================================
  const buildBedFabric = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(1110);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#bdb8ad';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.14;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#ececec';
    rCtx.fillRect(0, 0, S, S);

    // Fine cross-hatch linen weave
    for (let i = 0; i < S; i += 4) {
      aCtx.fillStyle = i % 8 === 0 ? 'rgba(255,255,255,0.06)' : 'rgba(40,38,34,0.05)';
      aCtx.fillRect(i, 0, 2, S);
      aCtx.fillRect(0, i, S, 2);

      hCtx.fillStyle = i % 8 === 0 ? 'rgba(155,155,155,0.28)' : 'rgba(102,102,102,0.28)';
      hCtx.fillRect(i, 0, 2, S);
      hCtx.fillRect(0, i, S, 2);
    }

    // Subtle fabric fold shadows
    for (let i = 0; i < 6; i++) {
      const y = rng() * S;
      const g = aCtx.createLinearGradient(0, y - 28, 0, y + 28);
      g.addColorStop(0, 'rgba(30,28,25,0)');
      g.addColorStop(0.5, 'rgba(30,28,25,0.12)');
      g.addColorStop(1, 'rgba(30,28,25,0)');
      aCtx.fillStyle = g;
      aCtx.fillRect(0, y - 28, S, 56);
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.8),
        normalScale: new THREE.Vector2(0.9, 0.9),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.15),
        aoMapIntensity: 0.5,
        metalness: 0.0,
      })
    );
  };

  // ==========================================================================
  // 11. bathTile (1024) — ceramic subway/mosaic tile for suite bathrooms
  // ==========================================================================
  const buildBathTile = (): THREE.MeshStandardMaterial => {
    const S = HERO_SIZE;
    const rng = createRng(1111);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    // Grout background
    aCtx.fillStyle = '#4f5354';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#242424';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#e6e6e6';
    rCtx.fillRect(0, 0, S, S);

    const rows = 12;
    const cols = 6;
    const th = S / rows;
    const tw = S / cols;
    const grout = 6;

    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : tw * 0.5;
      for (let c = -1; c <= cols; c++) {
        const x = c * tw + offset + grout * 0.5;
        const y = r * th + grout * 0.5;
        const w = tw - grout;
        const h = th - grout;

        const shade = 188 + Math.round((rng() - 0.5) * 20);
        const tint = 194 + Math.round((rng() - 0.5) * 16);
        aCtx.fillStyle = `rgb(${shade}, ${tint}, ${tint - 4})`;
        aCtx.fillRect(x, y, w, h);

        // Raised glazed ceramic tile face
        hCtx.fillStyle = '#b8b8b8';
        hCtx.fillRect(x, y, w, h);
        hCtx.fillStyle = '#d0d0d0';
        hCtx.fillRect(x + 3, y + 3, w - 6, h - 6);

        // Glossy ceramic roughness (~0.22)
        rCtx.fillStyle = '#383838';
        rCtx.fillRect(x, y, w, h);
      }
    }

    // Subtle mildew / damp grime near lower tile courses
    const grime = aCtx.createLinearGradient(0, S * 0.72, 0, S);
    grime.addColorStop(0, 'rgba(38, 42, 36, 0)');
    grime.addColorStop(1, 'rgba(38, 42, 36, 0.25)');
    aCtx.fillStyle = grime;
    aCtx.fillRect(0, S * 0.72, S, S * 0.28);

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.2),
        normalScale: new THREE.Vector2(1.0, 1.0),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        aoMap: heightToAOTexture(hC, 1.4),
        aoMapIntensity: 0.65,
        metalness: 0.08,
      })
    );
  };

  // ==========================================================================
  // 12. steelTarget (512) — reactive AR500 steel target with impact patina
  // ==========================================================================
  const buildSteelTarget = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(1112);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    const [rC, rCtx] = makeCanvas(S);

    aCtx.fillStyle = '#c8c4b8';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    rCtx.fillStyle = '#929292';
    rCtx.fillRect(0, 0, S, S);

    // Center-mass tactical bullseye zone outline
    aCtx.strokeStyle = 'rgba(175, 48, 36, 0.65)';
    aCtx.lineWidth = 6;
    aCtx.beginPath();
    aCtx.arc(S * 0.5, S * 0.5, S * 0.22, 0, Math.PI * 2);
    aCtx.stroke();

    // Prior bullet splatter lead marks
    for (let i = 0; i < 28; i++) {
      const x = S * 0.22 + rng() * S * 0.56;
      const y = S * 0.22 + rng() * S * 0.56;
      const r = 4 + rng() * 14;
      const g = aCtx.createRadialGradient(x, y, 1, x, y, r);
      g.addColorStop(0, 'rgba(34, 36, 40, 0.85)');
      g.addColorStop(0.5, 'rgba(72, 74, 78, 0.45)');
      g.addColorStop(1, 'rgba(72, 74, 78, 0)');
      aCtx.fillStyle = g;
      aCtx.beginPath();
      aCtx.arc(x, y, r, 0, Math.PI * 2);
      aCtx.fill();

      hCtx.fillStyle = 'rgba(62, 62, 62, 0.55)';
      hCtx.beginPath();
      hCtx.arc(x, y, r * 0.45, 0, Math.PI * 2);
      hCtx.fill();
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.8),
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: toTexture(rC, false),
        roughness: 1.0,
        metalness: 0.65,
      })
    );
  };

  // ==========================================================================
  // 13. Secondary Architectural Materials (ceilingPlaster, sofaFabric, foliage,
  //     carPaintDark, carPaintSilver, glassTinted)
  // ==========================================================================
  const buildCeilingPlaster = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    aCtx.fillStyle = '#8d8980';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.22;
    aCtx.drawImage(coarseNoise, 0, 0, S, S);
    aCtx.globalAlpha = 0.14;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.35;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.4),
        normalScale: new THREE.Vector2(0.65, 0.65),
        roughness: 0.92,
        metalness: 0.0,
      })
    );
  };

  const buildSofaFabric = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);
    aCtx.fillStyle = '#33363b';
    aCtx.fillRect(0, 0, S, S);
    aCtx.globalAlpha = 0.18;
    aCtx.drawImage(fineNoise, 0, 0, S, S);
    aCtx.globalAlpha = 1.0;

    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, S, S);
    hCtx.globalAlpha = 0.42;
    hCtx.drawImage(microNoise, 0, 0, S, S);
    hCtx.globalAlpha = 1.0;

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 1.7),
        normalScale: new THREE.Vector2(0.8, 0.8),
        roughness: 0.84,
        metalness: 0.04,
      })
    );
  };

  const buildFoliage = (): THREE.MeshStandardMaterial => {
    const S = ACCENT_SIZE;
    const rng = createRng(1115);
    const [aC, aCtx] = makeCanvas(S);
    const [hC, hCtx] = makeCanvas(S);

    aCtx.fillStyle = '#1f2e1f';
    aCtx.fillRect(0, 0, S, S);
    hCtx.fillStyle = '#707070';
    hCtx.fillRect(0, 0, S, S);

    for (let i = 0; i < 2400; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const rx = 4 + rng() * 9;
      const ry = 2 + rng() * 5;
      const rot = rng() * Math.PI;
      const g = 46 + ((rng() * 44) | 0);
      const r = 24 + ((rng() * 24) | 0);
      const b = 22 + ((rng() * 22) | 0);
      aCtx.save();
      aCtx.translate(x, y);
      aCtx.rotate(rot);
      aCtx.fillStyle = `rgb(${r},${g},${b})`;
      aCtx.beginPath();
      aCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      aCtx.fill();
      aCtx.restore();

      const hv = 95 + ((rng() * 110) | 0);
      hCtx.save();
      hCtx.translate(x, y);
      hCtx.rotate(rot);
      hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      hCtx.beginPath();
      hCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      hCtx.fill();
      hCtx.restore();
    }

    return registerMat(
      new THREE.MeshStandardMaterial({
        map: toTexture(aC, true),
        normalMap: heightToNormalTexture(hC, 2.4),
        normalScale: new THREE.Vector2(1.1, 1.1),
        roughness: 0.78,
        metalness: 0.02,
      })
    );
  };

  const carPaintDark = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e242c,
      roughness: 0.28,
      metalness: 0.62,
    })
  );

  const carPaintSilver = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x7c848c,
      roughness: 0.3,
      metalness: 0.68,
    })
  );

  const glassTinted = registerMat(
    new THREE.MeshStandardMaterial({
      color: 0x131b22,
      roughness: 0.1,
      metalness: 0.85,
      transparent: true,
      opacity: 0.78,
    })
  );

  const library: HotelMaterialLibrary = {
    wetAsphalt: buildWetAsphalt(),
    sidewalkConcrete: buildSidewalkConcrete(),
    hotelStucco: buildHotelStucco(),
    lobbyMarble: buildLobbyMarble(),
    hallwayCarpet: buildHallwayCarpet(),
    hotelWall: buildHotelWall(),
    woodPanel: buildWoodPanel(),
    darkMetal: buildDarkMetal(),
    brassTrim: buildBrassTrim(),
    bedFabric: buildBedFabric(),
    bathTile: buildBathTile(),
    steelTarget: buildSteelTarget(),
    ceilingPlaster: buildCeilingPlaster(),
    sofaFabric: buildSofaFabric(),
    foliage: buildFoliage(),
    carPaintDark,
    carPaintSilver,
    glassTinted,
    dispose(): void {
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

  // Extra per-pixel detail: wear painted on canvases + shader detail layer.
  const specs: Array<[keyof HotelMaterialLibrary, WearKind, number, number, number]> = [
    ['wetAsphalt', 'asphalt', 7, 0.7, 0.35],
    ['sidewalkConcrete', 'concrete', 6, 0.6, 0.35],
    ['hotelStucco', 'concrete', 6, 0.6, 0.3],
    ['lobbyMarble', 'stone', 8, 0.3, 0.1],
    ['hallwayCarpet', 'fabric', 12, 0.7, 0.3],
    ['hotelWall', 'paint', 6, 0.35, 0.3],
    ['woodPanel', 'wood', 7, 0.5, 0.25],
    ['darkMetal', 'metal', 9, 0.4, 0.3],
    ['brassTrim', 'metal', 9, 0.4, 0.2],
    ['bedFabric', 'fabric', 12, 0.6, 0.15],
    ['bathTile', 'tile', 8, 0.35, 0.25],
    ['steelTarget', 'metal', 9, 0.4, 0.2],
    ['ceilingPlaster', 'paint', 6, 0.4, 0.2],
    ['sofaFabric', 'fabric', 12, 0.6, 0.2],
    ['foliage', 'organic', 8, 0.4, 0.1],
  ];
  specs.forEach(([key, kind, scale, nStr, grime], idx) => {
    const mat = library[key] as THREE.MeshStandardMaterial;
    const map = mat.map;
    const rmap = mat.roughnessMap;
    paintSurfaceWear(
      map ? (map.image as HTMLCanvasElement) : null,
      rmap ? (rmap.image as HTMLCanvasElement) : null,
      kind,
      301 + idx
    );
    if (map) map.needsUpdate = true;
    if (rmap) rmap.needsUpdate = true;
    applyMaterialDetail(mat, { detailScale: scale, normalStrength: nStr, grime });
  });

  // Plain-colour glossy materials: add smudge/fingerprint/scratch roughness maps.
  const glossy: Array<[THREE.MeshStandardMaterial, WearKind, number]> = [
    [library.carPaintDark, 'paint', 401],
    [library.carPaintSilver, 'paint', 402],
    [library.glassTinted, 'glass', 403],
  ];
  for (const [mat, kind, seed] of glossy) {
    const tex = toTexture(createSmudgeRoughnessCanvas(512, seed, kind), false);
    mat.roughnessMap = tex;
    mat.roughness = Math.min(1.4, mat.roughness / 0.7);
    applyMaterialDetail(mat, { detailScale: 10, normalStrength: 0.2, macroStrength: 0.1, grime: 0.1, edgeWear: 0.05, roughnessVariation: 0.08 });
  }

  return library;
}
