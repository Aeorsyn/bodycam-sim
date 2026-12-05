import * as THREE from 'three';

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

const TEX_SIZE = 512;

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
 * Generates a tileable 2D value-noise grid at `gridSize` and samples it smoothly
 * into a 256x256 offscreen canvas that can be composited onto 512x512 textures
 * in a few milliseconds.
 */
function createTileableNoiseCanvas(
  seed: number,
  octaves: Array<{ freq: number; amp: number }>,
  baseGray = 128,
  contrast = 1.0
): HTMLCanvasElement {
  const size = 256;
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

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      let val = 0;

      for (let oi = 0; oi < octaves.length; oi++) {
        const freq = octaves[oi].freq;
        const amp = octaves[oi].amp;
        const grid = grids[oi];

        const gx = nx * freq;
        const gy = ny * freq;
        const x0 = Math.floor(gx) % freq;
        const y0 = Math.floor(gy) % freq;
        const x1 = (x0 + 1) % freq;
        const y1 = (y0 + 1) % freq;
        const fx = gx - Math.floor(gx);
        const fy = gy - Math.floor(gy);
        const ux = fx * fx * (3 - 2 * fx);
        const uy = fy * fy * (3 - 2 * fy);

        const v00 = grid[y0 * freq + x0];
        const v10 = grid[y0 * freq + x1];
        const v01 = grid[y1 * freq + x0];
        const v11 = grid[y1 * freq + x1];

        const top = v00 + (v10 - v00) * ux;
        const bot = v01 + (v11 - v01) * ux;
        val += (top + (bot - top) * uy) * amp;
      }

      const norm = val * invAmpSum - 0.5;
      const c = Math.max(0, Math.min(255, Math.round(baseGray + norm * 255 * contrast)));
      const idx = (y * size + x) * 4;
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
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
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

/** Adds fine speckled grit directly onto a canvas */
function addSpeckleGrit(
  ctx: CanvasRenderingContext2D,
  rng: () => number,
  count: number,
  darkAlpha: number,
  lightAlpha: number,
  maxRadius = 2.0
): void {
  for (let i = 0; i < count; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const r = 0.6 + rng() * maxRadius;
    const dark = rng() > 0.42;
    ctx.fillStyle = dark
      ? `rgba(18, 18, 20, ${(rng() * darkAlpha).toFixed(3)})`
      : `rgba(210, 210, 205, ${(rng() * lightAlpha).toFixed(3)})`;
    ctx.fillRect(x, y, r, r);
  }
}

// ============================================================================
// 1. Concrete Floor (weathered poured concrete + expansion joints + wet puddles)
// ============================================================================
function buildConcreteFloor(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(101);
  const [albedoC, aCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  // Base albedo
  aCtx.fillStyle = '#5a5c5b';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.42;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.28;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  // Base bump & roughness (mostly rough concrete ~0.86)
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.globalAlpha = 0.55;
  bCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.globalAlpha = 0.3;
  bCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.globalAlpha = 1.0;

  rCtx.fillStyle = '#dcdcdc'; // ~0.86 roughness
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 0.22;
  rCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 1.0;

  // Grime & oil stains
  for (let i = 0; i < 14; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 28 + rng() * 75;
    const ry = 24 + rng() * 65;
    drawWrappedBlob(aCtx, x, y, rx, ry, 'rgba(28, 29, 27, 0.34)', 'rgba(28, 29, 27, 0)');
  }

  // Subtle wet / damp puddle patches (darkens albedo slightly, drops roughness sharply for flashlight specular!)
  for (let i = 0; i < 5; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 45 + rng() * 90;
    const ry = 35 + rng() * 75;
    drawWrappedBlob(aCtx, x, y, rx, ry, 'rgba(20, 24, 26, 0.38)', 'rgba(20, 24, 26, 0)');
    drawWrappedBlob(rCtx, x, y, rx * 0.92, ry * 0.92, 'rgba(30, 30, 30, 0.92)', 'rgba(30, 30, 30, 0)');
    drawWrappedBlob(bCtx, x, y, rx * 0.85, ry * 0.85, 'rgba(128, 128, 128, 0.65)', 'rgba(128, 128, 128, 0)');
  }

  // Fine aggregate grit
  addSpeckleGrit(aCtx, rng, 2800, 0.25, 0.16, 1.8);
  addSpeckleGrit(bCtx, rng, 2200, 0.32, 0.22, 1.6);

  // Expansion joint grid (2x2 slabs per tile)
  const joints = [0, TEX_SIZE / 2];
  for (const j of joints) {
    // Dark recessed groove
    aCtx.strokeStyle = 'rgba(22, 23, 24, 0.85)';
    aCtx.lineWidth = 4;
    aCtx.beginPath();
    aCtx.moveTo(j, 0);
    aCtx.lineTo(j, TEX_SIZE);
    aCtx.moveTo(0, j);
    aCtx.lineTo(TEX_SIZE, j);
    aCtx.stroke();

    // Subtle chipped bright edge beside joint
    aCtx.strokeStyle = 'rgba(145, 147, 144, 0.28)';
    aCtx.lineWidth = 1.5;
    aCtx.beginPath();
    aCtx.moveTo(j + 3, 0);
    aCtx.lineTo(j + 3, TEX_SIZE);
    aCtx.moveTo(0, j + 3);
    aCtx.lineTo(TEX_SIZE, j + 3);
    aCtx.stroke();

    // Deep groove in bump
    bCtx.strokeStyle = '#181818';
    bCtx.lineWidth = 5;
    bCtx.beginPath();
    bCtx.moveTo(j, 0);
    bCtx.lineTo(j, TEX_SIZE);
    bCtx.moveTo(0, j);
    bCtx.lineTo(TEX_SIZE, j);
    bCtx.stroke();

    // High roughness in dirty joint
    rCtx.strokeStyle = '#f5f5f5';
    rCtx.lineWidth = 5;
    rCtx.beginPath();
    rCtx.moveTo(j, 0);
    rCtx.lineTo(j, TEX_SIZE);
    rCtx.moveTo(0, j);
    rCtx.lineTo(TEX_SIZE, j);
    rCtx.stroke();
  }

  // Hairline floor cracks
  for (let c = 0; c < 4; c++) {
    let cx = rng() * TEX_SIZE;
    let cy = rng() * TEX_SIZE;
    aCtx.strokeStyle = 'rgba(24, 24, 24, 0.52)';
    aCtx.lineWidth = 1.1;
    bCtx.strokeStyle = '#303030';
    bCtx.lineWidth = 1.5;
    aCtx.beginPath();
    bCtx.beginPath();
    aCtx.moveTo(cx, cy);
    bCtx.moveTo(cx, cy);
    for (let s = 0; s < 10; s++) {
      cx += (rng() - 0.5) * 28;
      cy += (rng() - 0.5) * 28;
      aCtx.lineTo(cx, cy);
      bCtx.lineTo(cx, cy);
    }
    aCtx.stroke();
    bCtx.stroke();
  }

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    bumpMap: toTexture(bumpC, false),
    bumpScale: 0.025,
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalness: 0.06,
  });
}

// ============================================================================
// 2. Concrete Wall (cast-in-place brutalist formwork + tie-holes + streaks + peeling paint)
// ============================================================================
function buildConcreteWall(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(202);
  const [albedoC, aCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  aCtx.fillStyle = '#6f716d';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.45;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.32;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.globalAlpha = 0.55;
  bCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.globalAlpha = 1.0;

  rCtx.fillStyle = '#e2e2e2';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 0.2;
  rCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.globalAlpha = 1.0;

  // Faded peeling institutional paint patches (muted sage/beige)
  for (let i = 0; i < 7; i++) {
    const px = rng() * TEX_SIZE;
    const py = rng() * (TEX_SIZE * 0.8);
    const pw = 45 + rng() * 110;
    const ph = 35 + rng() * 85;
    aCtx.fillStyle = 'rgba(138, 143, 128, 0.38)';
    aCtx.fillRect(px, py, pw, ph);
    // Slightly smoother roughness on painted patches
    rCtx.fillStyle = 'rgba(150, 150, 150, 0.55)';
    rCtx.fillRect(px, py, pw, ph);
    // Raised paint edge on bump
    bCtx.strokeStyle = '#a8a8a8';
    bCtx.lineWidth = 2;
    bCtx.strokeRect(px, py, pw, ph);
  }

  // Horizontal formwork panel seams (3 panels vertically)
  const panelH = TEX_SIZE / 3;
  for (let row = 0; row < 3; row++) {
    const y = Math.round(row * panelH);
    aCtx.fillStyle = 'rgba(30, 32, 30, 0.55)';
    aCtx.fillRect(0, y, TEX_SIZE, 3);
    bCtx.fillStyle = '#282828';
    bCtx.fillRect(0, y, TEX_SIZE, 3);

    // Subtle tonal variation per formwork pour
    aCtx.fillStyle = row % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.04)';
    aCtx.fillRect(0, y + 3, TEX_SIZE, panelH - 3);
  }

  // Formwork tie-rod holes + subtle rust/water drip underneath
  const tieCols = [TEX_SIZE * 0.25, TEX_SIZE * 0.75];
  const tieRows = [panelH * 0.5, panelH * 1.5, panelH * 2.5];
  for (const ty of tieRows) {
    for (const tx of tieCols) {
      // Drip streak below tie hole
      const dripLen = 28 + rng() * 52;
      const dripGrad = aCtx.createLinearGradient(tx, ty, tx, ty + dripLen);
      dripGrad.addColorStop(0, 'rgba(65, 48, 34, 0.52)');
      dripGrad.addColorStop(1, 'rgba(65, 48, 34, 0)');
      aCtx.fillStyle = dripGrad;
      aCtx.fillRect(tx - 4, ty, 8, dripLen);

      // Hole shadow
      aCtx.fillStyle = '#222423';
      aCtx.beginPath();
      aCtx.arc(tx, ty, 5.5, 0, Math.PI * 2);
      aCtx.fill();

      // Recessed bump
      bCtx.fillStyle = '#121212';
      bCtx.beginPath();
      bCtx.arc(tx, ty, 6.5, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  // Vertical rainwater grime streaks
  for (let i = 0; i < 24; i++) {
    const sx = rng() * TEX_SIZE;
    const sw = 4 + rng() * 14;
    const sh = 90 + rng() * 260;
    const sy = rng() * (TEX_SIZE * 0.45);
    const grad = aCtx.createLinearGradient(sx, sy, sx, sy + sh);
    grad.addColorStop(0, 'rgba(26, 28, 26, 0.30)');
    grad.addColorStop(1, 'rgba(26, 28, 26, 0)');
    aCtx.fillStyle = grad;
    aCtx.fillRect(sx, sy, sw, sh);

    // Damp streak lowers roughness slightly
    const rGrad = rCtx.createLinearGradient(sx, sy, sx, sy + sh);
    rGrad.addColorStop(0, 'rgba(130, 130, 130, 0.45)');
    rGrad.addColorStop(1, 'rgba(130, 130, 130, 0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(sx, sy, sw, sh);
  }

  // Subtle grime gradient near baseboard (bottom edge)
  const baseGrad = aCtx.createLinearGradient(0, TEX_SIZE * 0.72, 0, TEX_SIZE);
  baseGrad.addColorStop(0, 'rgba(20, 21, 19, 0)');
  baseGrad.addColorStop(1, 'rgba(20, 21, 19, 0.42)');
  aCtx.fillStyle = baseGrad;
  aCtx.fillRect(0, TEX_SIZE * 0.72, TEX_SIZE, TEX_SIZE * 0.28);

  addSpeckleGrit(aCtx, rng, 2400, 0.24, 0.14, 1.8);
  addSpeckleGrit(bCtx, rng, 2200, 0.35, 0.22, 1.8);

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    bumpMap: toTexture(bumpC, false),
    bumpScale: 0.032,
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalness: 0.04,
  });
}

// ============================================================================
// 3. Cinderblock / CMU Masonry Wall
// ============================================================================
function buildBrickOrBlockWall(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(303);
  const [albedoC, aCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  // Mortar background
  aCtx.fillStyle = '#474845';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.fillStyle = '#242424';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#f0f0f0';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  const rows = 8;
  const cols = 4;
  const blockH = TEX_SIZE / rows;
  const blockW = TEX_SIZE / cols;
  const mortar = 5;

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

      // Subtle bevel highlight on top/left of block
      aCtx.fillStyle = 'rgba(220, 220, 215, 0.12)';
      aCtx.fillRect(bx, by, bw, 2);
      aCtx.fillStyle = 'rgba(20, 20, 20, 0.22)';
      aCtx.fillRect(bx, by + bh - 2, bw, 2);

      // Raised block face on bump
      const bVal = 155 + Math.floor((rng() - 0.5) * 22);
      bCtx.fillStyle = `rgb(${bVal}, ${bVal}, ${bVal})`;
      bCtx.fillRect(bx, by, bw, bh);

      // Roughness per block
      const rVal = 218 + Math.floor((rng() - 0.5) * 24);
      rCtx.fillStyle = `rgb(${rVal}, ${rVal}, ${rVal})`;
      rCtx.fillRect(bx, by, bw, bh);
    }
  }

  // Porous concrete noise overlay
  aCtx.globalAlpha = 0.34;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.25;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  bCtx.globalAlpha = 0.4;
  bCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.globalAlpha = 1.0;

  // Efflorescence / dusty mineral blotches & grime
  for (let i = 0; i < 8; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rad = 28 + rng() * 55;
    drawWrappedBlob(aCtx, x, y, rad, rad * 0.7, 'rgba(185, 185, 178, 0.14)', 'rgba(185, 185, 178, 0)');
  }
  for (let i = 0; i < 10; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rad = 24 + rng() * 60;
    drawWrappedBlob(aCtx, x, y, rad, rad * 1.2, 'rgba(25, 25, 23, 0.26)', 'rgba(25, 25, 23, 0)');
  }

  addSpeckleGrit(aCtx, rng, 2000, 0.28, 0.16, 1.8);

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    bumpMap: toTexture(bumpC, false),
    bumpScale: 0.042,
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalness: 0.03,
  });
}

// ============================================================================
// 4. Rusted Corrugated / Industrial Sheet Metal
// ============================================================================
function buildRustedMetal(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(404);
  const [albedoC, aCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  // Base industrial painted steel (weathered slate blue-gray)
  aCtx.fillStyle = '#3d454a';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#888888'; // semi-gloss painted metal (~0.53)
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Vertical corrugation ridges (12 ribs per tile)
  const ribs = 12;
  const ribW = TEX_SIZE / ribs;
  for (let x = 0; x < TEX_SIZE; x++) {
    const wave = Math.sin((x / ribW) * Math.PI * 2);
    const shade = Math.round(wave * 24);
    aCtx.fillStyle = shade >= 0 ? `rgba(255,255,255,${(shade / 255).toFixed(3)})` : `rgba(0,0,0,${(-shade / 255).toFixed(3)})`;
    aCtx.fillRect(x, 0, 1, TEX_SIZE);

    const bVal = Math.round(128 + wave * 82);
    bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
    bCtx.fillRect(x, 0, 1, TEX_SIZE);
  }

  // Rust blotches & vertical streaks
  for (let i = 0; i < 26; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 14 + rng() * 44;
    const ry = 22 + rng() * 88;
    const rustCol = rng() > 0.4 ? 'rgba(118, 56, 28, 0.72)' : 'rgba(84, 38, 22, 0.78)';
    drawWrappedBlob(aCtx, x, y, rx, ry, rustCol, 'rgba(84, 38, 22, 0)');
    // Rust is very matte/rough
    drawWrappedBlob(rCtx, x, y, rx, ry, 'rgba(235, 235, 235, 0.92)', 'rgba(235, 235, 235, 0)');
    // Pitted rust bump
    drawWrappedBlob(bCtx, x, y, rx * 0.7, ry * 0.7, 'rgba(90, 90, 90, 0.45)', 'rgba(90, 90, 90, 0)');
  }

  // Noise grunge
  aCtx.globalAlpha = 0.25;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.2;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  // Exposed shiny metallic scratches
  for (let i = 0; i < 38; i++) {
    const sx = rng() * TEX_SIZE;
    const sy = rng() * TEX_SIZE;
    const len = 10 + rng() * 42;
    const ang = (rng() - 0.5) * 0.9;
    const ex = sx + Math.cos(ang) * len;
    const ey = sy + Math.sin(ang) * len;

    aCtx.strokeStyle = 'rgba(182, 188, 194, 0.55)';
    aCtx.lineWidth = 1.0 + rng() * 1.2;
    aCtx.beginPath();
    aCtx.moveTo(sx, sy);
    aCtx.lineTo(ex, ey);
    aCtx.stroke();

    // Scratches are low-roughness exposed steel
    rCtx.strokeStyle = '#2a2a2a';
    rCtx.lineWidth = 1.8;
    rCtx.beginPath();
    rCtx.moveTo(sx, sy);
    rCtx.lineTo(ex, ey);
    rCtx.stroke();
  }

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    bumpMap: toTexture(bumpC, false),
    bumpScale: 0.036,
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalness: 0.68,
  });
}

// ============================================================================
// 5. Wood Crate / Shipping Pallet Planks
// ============================================================================
function buildWoodCrate(fineNoise: HTMLCanvasElement): THREE.MeshStandardMaterial {
  const rng = createRng(505);
  const [albedoC, aCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  aCtx.fillStyle = '#7a6144';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.fillStyle = '#909090';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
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
    aCtx.fillRect(0, py + 2, TEX_SIZE, plankH - 4);

    // Wood grain fibers
    for (let f = 0; f < 34; f++) {
      const fy = py + 4 + rng() * (plankH - 8);
      aCtx.strokeStyle = rng() > 0.5 ? 'rgba(54, 38, 22, 0.24)' : 'rgba(165, 138, 102, 0.16)';
      aCtx.lineWidth = 0.8 + rng() * 1.8;
      aCtx.beginPath();
      aCtx.moveTo(0, fy);
      aCtx.bezierCurveTo(
        TEX_SIZE * 0.33,
        fy + (rng() - 0.5) * 6,
        TEX_SIZE * 0.66,
        fy + (rng() - 0.5) * 6,
        TEX_SIZE,
        fy
      );
      aCtx.stroke();

      bCtx.strokeStyle = rng() > 0.5 ? 'rgba(95, 95, 95, 0.4)' : 'rgba(165, 165, 165, 0.35)';
      bCtx.lineWidth = 1.2;
      bCtx.beginPath();
      bCtx.moveTo(0, fy);
      bCtx.lineTo(TEX_SIZE, fy);
      bCtx.stroke();
    }

    // Occasional wood knot
    if (rng() > 0.45) {
      const kx = 40 + rng() * (TEX_SIZE - 80);
      const ky = py + 14 + rng() * (plankH - 28);
      aCtx.fillStyle = 'rgba(58, 38, 20, 0.72)';
      aCtx.beginPath();
      aCtx.ellipse(kx, ky, 9 + rng() * 7, 4 + rng() * 4, 0, 0, Math.PI * 2);
      aCtx.fill();
    }

    // Dark plank seam
    aCtx.fillStyle = '#231910';
    aCtx.fillRect(0, py, TEX_SIZE, 3);
    bCtx.fillStyle = '#181818';
    bCtx.fillRect(0, py, TEX_SIZE, 4);

    // Rusty nails near left and right edges
    for (const nx of [22, TEX_SIZE - 22]) {
      for (const nyOff of [plankH * 0.3, plankH * 0.7]) {
        const ny = py + nyOff;
        aCtx.fillStyle = '#2b2420';
        aCtx.beginPath();
        aCtx.arc(nx, ny, 3.2, 0, Math.PI * 2);
        aCtx.fill();
        bCtx.fillStyle = '#303030';
        bCtx.beginPath();
        bCtx.arc(nx, ny, 3.5, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  // Outer crate reinforcement border battens
  aCtx.strokeStyle = 'rgba(88, 68, 46, 0.85)';
  aCtx.lineWidth = 28;
  aCtx.strokeRect(14, 14, TEX_SIZE - 28, TEX_SIZE - 28);
  bCtx.strokeStyle = '#c8c8c8';
  bCtx.lineWidth = 28;
  bCtx.strokeRect(14, 14, TEX_SIZE - 28, TEX_SIZE - 28);

  // Subtle industrial stencil marking
  aCtx.save();
  aCtx.fillStyle = 'rgba(22, 22, 20, 0.56)';
  aCtx.font = 'bold 34px monospace';
  aCtx.fillText('LOT-04B', 64, 152);
  aCtx.font = 'bold 20px monospace';
  aCtx.fillText('MIL-SPEC // 48 KG', 64, 182);
  aCtx.restore();

  // Weathering grunge
  aCtx.globalAlpha = 0.22;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    bumpMap: toTexture(bumpC, false),
    bumpScale: 0.03,
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalness: 0.04,
  });
}

// ============================================================================
// 6. Ceiling Concrete (dark stained ribbed concrete slabs)
// ============================================================================
function buildCeilingConcrete(
  coarseNoise: HTMLCanvasElement,
  fineNoise: HTMLCanvasElement
): THREE.MeshStandardMaterial {
  const rng = createRng(606);
  const [albedoC, aCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  aCtx.fillStyle = '#3c3e40';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.45;
  aCtx.drawImage(coarseNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.25;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#e6e6e6';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Ribbed slab channels
  const ribs = 4;
  const step = TEX_SIZE / ribs;
  for (let i = 0; i < ribs; i++) {
    const x = i * step;
    aCtx.fillStyle = 'rgba(18, 19, 20, 0.65)';
    aCtx.fillRect(x, 0, 14, TEX_SIZE);
    aCtx.fillStyle = 'rgba(110, 112, 114, 0.16)';
    aCtx.fillRect(x + 14, 0, 6, TEX_SIZE);

    bCtx.fillStyle = '#252525';
    bCtx.fillRect(x, 0, 14, TEX_SIZE);
    bCtx.fillStyle = '#b0b0b0';
    bCtx.fillRect(x + 14, 0, step - 14, TEX_SIZE);
  }

  // Water leak / soot stains
  for (let i = 0; i < 9; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const rx = 35 + rng() * 75;
    const ry = 35 + rng() * 75;
    drawWrappedBlob(aCtx, x, y, rx, ry, 'rgba(20, 19, 17, 0.45)', 'rgba(20, 19, 17, 0)');
    drawWrappedBlob(rCtx, x, y, rx * 0.7, ry * 0.7, 'rgba(145, 145, 145, 0.5)', 'rgba(145, 145, 145, 0)');
  }

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    bumpMap: toTexture(bumpC, false),
    bumpScale: 0.035,
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalness: 0.05,
  });
}

// ============================================================================
// 7. Hazard Stripe (worn yellow/black diagonal safety stripes)
// ============================================================================
function buildHazardStripe(fineNoise: HTMLCanvasElement): THREE.MeshStandardMaterial {
  const rng = createRng(707);
  const [albedoC, aCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  aCtx.fillStyle = '#c4961a';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.fillStyle = '#888888';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  rCtx.fillStyle = '#a8a8a8';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  // Diagonal black stripes (exact periodic 45-deg tile)
  const stripeW = 64;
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

  // Heavy industrial scuffs & chipped paint exposing concrete underneath
  for (let i = 0; i < 45; i++) {
    const x = rng() * TEX_SIZE;
    const y = rng() * TEX_SIZE;
    const w = 6 + rng() * 26;
    const h = 4 + rng() * 14;
    aCtx.fillStyle = `rgba(92, 94, 90, ${(0.35 + rng() * 0.45).toFixed(2)})`;
    aCtx.fillRect(x, y, w, h);
    bCtx.fillStyle = '#555555';
    bCtx.fillRect(x, y, w, h);
    rCtx.fillStyle = '#e0e0e0';
    rCtx.fillRect(x, y, w, h);
  }

  // Grime overlay
  aCtx.globalAlpha = 0.28;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    bumpMap: toTexture(bumpC, false),
    bumpScale: 0.02,
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalness: 0.12,
  });
}

// ============================================================================
// 8. Tactical Steel Target (gunmetal plate + white/red center hit zone + bullet scuffs)
// ============================================================================
function buildSteelTarget(fineNoise: HTMLCanvasElement): THREE.MeshStandardMaterial {
  const rng = createRng(808);
  const [albedoC, aCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();

  // Dark AR500 gunmetal steel base
  aCtx.fillStyle = '#2d3136';
  aCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 0.25;
  aCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  aCtx.globalAlpha = 1.0;

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.globalAlpha = 0.3;
  bCtx.drawImage(fineNoise, 0, 0, TEX_SIZE, TEX_SIZE);
  bCtx.globalAlpha = 1.0;

  rCtx.fillStyle = '#9c9c9c';
  rCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

  const cx = TEX_SIZE * 0.5;
  const cy = TEX_SIZE * 0.48;

  // White stenciled outer silhouette box & scoring ring
  aCtx.strokeStyle = 'rgba(225, 228, 224, 0.85)';
  aCtx.lineWidth = 10;
  aCtx.strokeRect(36, 36, TEX_SIZE - 72, TEX_SIZE - 72);

  aCtx.beginPath();
  aCtx.arc(cx, cy, 142, 0, Math.PI * 2);
  aCtx.stroke();

  // White inner ring
  aCtx.fillStyle = 'rgba(220, 224, 218, 0.88)';
  aCtx.beginPath();
  aCtx.arc(cx, cy, 92, 0, Math.PI * 2);
  aCtx.fill();

  // Red tactical A-zone center bullseye
  aCtx.fillStyle = '#b52822';
  aCtx.beginPath();
  aCtx.arc(cx, cy, 52, 0, Math.PI * 2);
  aCtx.fill();

  // Crosshair ticks
  aCtx.strokeStyle = 'rgba(230, 230, 225, 0.75)';
  aCtx.lineWidth = 4;
  aCtx.beginPath();
  aCtx.moveTo(cx - 175, cy);
  aCtx.lineTo(cx - 115, cy);
  aCtx.moveTo(cx + 115, cy);
  aCtx.lineTo(cx + 175, cy);
  aCtx.moveTo(cx, cy - 175);
  aCtx.lineTo(cx, cy - 115);
  aCtx.moveTo(cx, cy + 115);
  aCtx.lineTo(cx, cy + 175);
  aCtx.stroke();

  // Matte paint roughness on target center
  rCtx.fillStyle = '#c4c4c4';
  rCtx.beginPath();
  rCtx.arc(cx, cy, 145, 0, Math.PI * 2);
  rCtx.fill();

  // Previous bullet lead-splatter scuff marks clustered around center
  for (let i = 0; i < 22; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = Math.pow(rng(), 0.7) * 155;
    const sx = cx + Math.cos(angle) * dist;
    const sy = cy + Math.sin(angle) * dist;
    const sr = 5 + rng() * 11;

    // Bright silvery splatter halo
    const grad = aCtx.createRadialGradient(sx, sy, 1, sx, sy, sr);
    grad.addColorStop(0, 'rgba(215, 220, 226, 0.92)');
    grad.addColorStop(0.55, 'rgba(130, 136, 142, 0.65)');
    grad.addColorStop(1, 'rgba(60, 64, 68, 0)');
    aCtx.fillStyle = grad;
    aCtx.beginPath();
    aCtx.arc(sx, sy, sr, 0, Math.PI * 2);
    aCtx.fill();

    // Shiny exposed metal in roughnessMap
    rCtx.fillStyle = '#262626';
    rCtx.beginPath();
    rCtx.arc(sx, sy, sr * 0.7, 0, Math.PI * 2);
    rCtx.fill();

    // Slight impact dimple in bumpMap
    bCtx.fillStyle = '#404040';
    bCtx.beginPath();
    bCtx.arc(sx, sy, sr * 0.45, 0, Math.PI * 2);
    bCtx.fill();
  }

  return new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, true),
    bumpMap: toTexture(bumpC, false),
    bumpScale: 0.018,
    roughnessMap: toTexture(roughC, false),
    roughness: 1.0,
    metalness: 0.72,
  });
}

/**
 * Generates the complete procedural PBR material library for the CQB facility.
 * Fast (~50-120ms total) using shared tileable noise buffers + 512x512 canvases.
 */
export function createProceduralMaterialLibrary(): ProceduralMaterialLibrary {
  const coarseNoise = createTileableNoiseCanvas(
    9001,
    [
      { freq: 4, amp: 0.55 },
      { freq: 8, amp: 0.3 },
      { freq: 16, amp: 0.15 },
    ],
    128,
    0.85
  );

  const fineNoise = createTileableNoiseCanvas(
    9002,
    [
      { freq: 16, amp: 0.5 },
      { freq: 32, amp: 0.35 },
      { freq: 64, amp: 0.15 },
    ],
    128,
    0.75
  );

  const darkSteel = new THREE.MeshStandardMaterial({
    color: 0x262a2e,
    roughness: 0.55,
    metalness: 0.78,
  });

  return {
    concreteFloor: buildConcreteFloor(coarseNoise, fineNoise),
    concreteWall: buildConcreteWall(coarseNoise, fineNoise),
    brickOrBlockWall: buildBrickOrBlockWall(coarseNoise, fineNoise),
    rustedMetal: buildRustedMetal(coarseNoise, fineNoise),
    woodCrate: buildWoodCrate(fineNoise),
    ceilingConcrete: buildCeilingConcrete(coarseNoise, fineNoise),
    hazardStripe: buildHazardStripe(fineNoise),
    steelTarget: buildSteelTarget(fineNoise),
    darkSteel,
  };
}
