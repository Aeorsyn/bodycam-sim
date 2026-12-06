import * as THREE from 'three';
import type { OpticType } from '../types/bodycam';
import type {
  CharacterCustomization,
  OutfitPaletteId,
  OutfitStyleId,
  TattooStyleId,
} from '../types/rp';
import type { ItemRarity, WeaponId } from '../types/weapons';

/**
 * Procedural model builders for the first-person weapon rig.
 * Conventions: meters, weapon local space, -Z is the muzzle direction, +Y up, +X right.
 */

export interface WeaponAnchors {
  muzzle: THREE.Object3D;
  ejection: THREE.Object3D;
  light: THREE.Object3D;
  laser: THREE.Object3D;
}

export interface Tracker {
  geo: <T extends THREE.BufferGeometry>(g: T) => T;
  mat: <T extends THREE.Material>(m: T) => T;
  tex: <T extends THREE.Texture>(t: T) => T;
}

export interface WeaponMaterials {
  polymer: THREE.MeshStandardMaterial;
  polymerGrip: THREE.MeshStandardMaterial;
  slide: THREE.MeshPhysicalMaterial;
  steel: THREE.MeshPhysicalMaterial;
  darkSteel: THREE.MeshPhysicalMaterial;
  alu: THREE.MeshPhysicalMaterial;
  aluLight: THREE.MeshPhysicalMaterial;
  fde: THREE.MeshStandardMaterial;
  black: THREE.MeshStandardMaterial;
  glove: THREE.MeshPhysicalMaterial;
  gloveDark: THREE.MeshPhysicalMaterial;
  knuckle: THREE.MeshStandardMaterial;
  skin: THREE.MeshPhysicalMaterial;
  sleeve: THREE.MeshPhysicalMaterial;
  cuff: THREE.MeshPhysicalMaterial;
  carrier: THREE.MeshPhysicalMaterial;
  webbing: THREE.MeshPhysicalMaterial;
  strap: THREE.MeshStandardMaterial;
  watchFace: THREE.MeshBasicMaterial;
  lens: THREE.MeshStandardMaterial;
  tritium: THREE.MeshBasicMaterial;
  redDot: THREE.MeshBasicMaterial;
  glass: THREE.MeshBasicMaterial;
  opticGlass: THREE.MeshPhysicalMaterial;
  scopeLens: THREE.MeshPhysicalMaterial;
  redDotReticle: THREE.MeshBasicMaterial;
  holoReticle: THREE.MeshBasicMaterial;
  glowSprite: THREE.SpriteMaterial;
}

export type WeaponMaterialLibrary = WeaponMaterials;

// ---------------------------------------------------------------------------
// High-detail deterministic procedural 512x512 weapon & tactical textures
// ---------------------------------------------------------------------------

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, size);
  return canvas;
}

function canvasToTex(
  t: Tracker,
  canvas: HTMLCanvasElement,
  repeatX = 1,
  repeatY = 1,
  isColor = true,
  clamp = false
): THREE.CanvasTexture {
  const tex = t.tex(new THREE.CanvasTexture(canvas));
  tex.wrapS = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 16;
  return tex;
}

function createCanvasTex(
  t: Tracker,
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 1,
  repeatY = 1,
  isColor = true,
  clamp = false
): THREE.CanvasTexture {
  return canvasToTex(t, makeCanvas(size, draw), repeatX, repeatY, isColor, clamp);
}

/**
 * Converts a seamless grayscale heightfield canvas into a tangent-space normal map
 * using a 3x3 Sobel gradient filter (OpenGL +Y up convention).
 */
function heightCanvasToNormalTex(
  t: Tracker,
  heightCanvas: HTMLCanvasElement,
  strength: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d');
  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d');

  if (srcCtx && outCtx) {
    const src = srcCtx.getImageData(0, 0, w, h).data;
    const dstImg = outCtx.createImageData(w, h);
    const dst = dstImg.data;
    const maskW = w - 1;
    const maskH = h - 1;
    const isPow2 = (w & maskW) === 0 && (h & maskH) === 0;

    const sample = (x: number, y: number): number => {
      const wx = isPow2 ? x & maskW : ((x % w) + w) % w;
      const wy = isPow2 ? y & maskH : ((y % h) + h) % h;
      return src[(wy * w + wx) * 4] * (1 / 255);
    };

    for (let y = 0; y < h; y++) {
      const ym = y - 1;
      const yp = y + 1;
      for (let x = 0; x < w; x++) {
        const xm = x - 1;
        const xp = x + 1;

        const tl = sample(xm, ym);
        const tc = sample(x, ym);
        const tr = sample(xp, ym);
        const ml = sample(xm, y);
        const mr = sample(xp, y);
        const bl = sample(xm, yp);
        const bc = sample(x, yp);
        const br = sample(xp, yp);

        const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
        const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
        const nx = -dx;
        const ny = dy;
        const nz = 1.0;
        const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);

        const idx = (y * w + x) * 4;
        dst[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
        dst[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
        dst[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
        dst[idx + 3] = 255;
      }
    }
    outCtx.putImageData(dstImg, 0, 0);
  }

  return canvasToTex(t, outCanvas, repeatX, repeatY, false);
}

function createTacticalTextures(t: Tracker) {
  const S = 512;

  // -------------------------------------------------------------------------
  // Weapon Surface Textures (512x512 diffuse + tangent-space normal + roughness)
  // -------------------------------------------------------------------------

  // A. Stippled Polymer Grip (512x512)
  const stippleHeightCanvas = makeCanvas(S, (ctx, s) => {
    const rand = makePrng(44109);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);

    // Fine background polymer micro-pebble
    for (let i = 0; i < 6500; i++) {
      const x = rand() * s;
      const y = rand() * s;
      const v = 108 + Math.floor(rand() * 44);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 2);
    }

    // Crisp hand-stippled craters with raised rims (tiled seamlessly)
    for (let i = 0; i < 2400; i++) {
      const cx = rand() * s;
      const cy = rand() * s;
      const r = 2.2 + rand() * 3.0;
      const rim = 178 + Math.floor(rand() * 48);
      const pit = 34 + Math.floor(rand() * 38);
      ctx.fillStyle = `rgb(${rim},${rim},${rim})`;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 1.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgb(${pit},${pit},${pit})`;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  const stippleNormal = heightCanvasToNormalTex(t, stippleHeightCanvas, 2.2, 4, 4);
  const stippleRoughness = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(44110);
      ctx.fillStyle = '#ebebe9';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 3600; i++) {
        const v = 212 + Math.floor(rand() * 40);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(rand() * s, rand() * s, 3, 3);
      }
    },
    4,
    4,
    false
  );

  // B. Matte Injection-Molded Polymer Frame (512x512)
  const polymerHeightCanvas = makeCanvas(S, (ctx, s) => {
    const rand = makePrng(51203);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) {
      const v = 112 + Math.floor(rand() * 32);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(rand() * s, rand() * s, 2, 2);
    }
    // Subtle mold-parting micro-texture
    ctx.globalAlpha = 0.08;
    for (let y = 0; y < s; y += 4) {
      ctx.fillStyle = y % 8 === 0 ? '#ffffff' : '#000000';
      ctx.fillRect(0, y, s, 1);
    }
  });
  const polymerNormal = heightCanvasToNormalTex(t, polymerHeightCanvas, 0.9, 3, 3);
  const polymerRoughness = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(51204);
      ctx.fillStyle = '#d4d4d4';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 2400; i++) {
        const v = 192 + Math.floor(rand() * 44);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(rand() * s, rand() * s, 4, 4);
      }
    },
    3,
    3,
    false
  );

  // C. Machined nDLC Slide / Blued Steel (512x512 diffuse + CNC normal + gun-oil/fouling roughness)
  const slideDiffuse = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(77318);
      ctx.fillStyle = '#1d2024';
      ctx.fillRect(0, 0, s, s);

      // Fine directional brushed nDLC grain
      for (let y = 0; y < s; y++) {
        const d = Math.floor((rand() - 0.5) * 9);
        ctx.fillStyle = `rgb(${29 + d},${32 + d},${36 + d})`;
        ctx.fillRect(0, y, s, 1);
      }

      // Subtle muzzle carbon fouling & propellant soot mottling
      for (let i = 0; i < 48; i++) {
        const cx = rand() * s;
        const cy = rand() * s;
        const rx = 16 + rand() * 52;
        const ry = 10 + rand() * 32;
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, Math.max(rx, ry));
        g.addColorStop(0, 'rgba(9, 10, 11, 0.34)');
        g.addColorStop(0.6, 'rgba(16, 17, 19, 0.16)');
        g.addColorStop(1, 'rgba(29, 32, 36, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }

      // Fine holster & handling micro-scratches catching light
      for (let i = 0; i < 420; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const len = 10 + rand() * 44;
        const ang = (rand() - 0.5) * 0.24;
        const bright = 56 + Math.floor(rand() * 48);
        ctx.strokeStyle = `rgba(${bright},${bright + 4},${bright + 9},${0.16 + rand() * 0.2})`;
        ctx.lineWidth = 0.7 + rand() * 0.6;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      }

      // Crisp burnished chamfer edge-wear highlights
      ctx.fillStyle = 'rgba(138, 148, 160, 0.15)';
      ctx.fillRect(0, 0, s, 2.5);
      ctx.fillRect(0, s - 2.5, s, 2.5);

      // Subtle laser-etched slide proof / caliber markings
      ctx.save();
      ctx.fillStyle = 'rgba(150, 158, 168, 0.24)';
      ctx.font = 'bold 10px monospace';
      ctx.fillText('9x19  NATO  CIP', 42, 138);
      ctx.fillText('G19 GEN5  AUSTRIA', 292, 372);
      // Small proof stamp cartouche
      ctx.strokeStyle = 'rgba(145, 154, 166, 0.22)';
      ctx.lineWidth = 1;
      ctx.strokeRect(202, 128, 18, 12);
      ctx.font = 'bold 8px monospace';
      ctx.fillText('NPv', 204, 137);
      ctx.restore();
    },
    2,
    2,
    true
  );

  const slideHeightCanvas = makeCanvas(S, (ctx, s) => {
    const rand = makePrng(77319);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);

    // Fine directional CNC milling / brushed steel lines
    for (let y = 0; y < s; y++) {
      const v = 122 + Math.floor((rand() - 0.5) * 16);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, s, 1);
    }

    // Micro machined horizontal passes & subtle holster rub marks
    for (let i = 0; i < 1400; i++) {
      const x = rand() * s;
      const y = rand() * s;
      const len = 14 + rand() * 55;
      const v = rand() > 0.5 ? 142 + Math.floor(rand() * 26) : 98 + Math.floor(rand() * 20);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, len, 1);
    }

    // Diagonal hairline micro-scratches incised into finish
    for (let i = 0; i < 240; i++) {
      const x = rand() * s;
      const y = rand() * s;
      const len = 8 + rand() * 34;
      const ang = (rand() - 0.5) * 0.45;
      ctx.strokeStyle = rand() > 0.4 ? 'rgba(64,64,64,0.45)' : 'rgba(176,176,176,0.35)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }

    // Subtle bead-blast micro-pitting
    for (let i = 0; i < 3200; i++) {
      const v = 114 + Math.floor(rand() * 28);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(rand() * s, rand() * s, 1.5, 1.5);
    }
  });
  const slideNormal = heightCanvasToNormalTex(t, slideHeightCanvas, 1.05, 2, 2);
  const slideRoughness = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(77320);
      ctx.fillStyle = '#5c5c5c';
      ctx.fillRect(0, 0, s, s);
      // Subtle gun-oil sheen patches (lower roughness) & matte carbon fouling patches (higher roughness)
      for (let i = 0; i < 170; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const rx = 18 + rand() * 48;
        const ry = 8 + rand() * 24;
        const isOil = i % 3 !== 0;
        const v = isOil ? 54 + Math.floor(rand() * 34) : 118 + Math.floor(rand() * 44);
        ctx.fillStyle = `rgba(${v},${v},${v},${isOil ? 0.3 : 0.24})`;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
      // Fine directional brushed streaks & scratch gleam in roughness
      for (let i = 0; i < 950; i++) {
        const v = 58 + Math.floor(rand() * 52);
        ctx.fillStyle = `rgba(${v},${v},${v},0.46)`;
        ctx.fillRect(rand() * s, rand() * s, 20 + rand() * 60, 1);
      }
    },
    2,
    2,
    false
  );

  // C2. Parkerized Dark Steel / Scope Tube / Muzzle Device (512x512 with carbon fouling & micro-wear)
  const darkSteelDiffuse = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(77901);
      ctx.fillStyle = '#23262c';
      ctx.fillRect(0, 0, s, s);

      // Fine matte parkerized phosphate micro-speckle
      for (let i = 0; i < 6200; i++) {
        const d = Math.floor((rand() - 0.5) * 14);
        ctx.fillStyle = `rgb(${35 + d},${38 + d},${44 + d})`;
        ctx.fillRect(rand() * s, rand() * s, 2, 2);
      }

      // Muzzle carbon fouling & gas-port soot plumes
      for (let i = 0; i < 64; i++) {
        const cx = rand() * s;
        const cy = rand() * s;
        const r = 14 + rand() * 46;
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
        g.addColorStop(0, 'rgba(7, 8, 9, 0.42)');
        g.addColorStop(0.55, 'rgba(15, 16, 18, 0.2)');
        g.addColorStop(1, 'rgba(35, 38, 44, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crisp edge-wear micro-scratches & mount clamp witness marks
      for (let i = 0; i < 340; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const len = 8 + rand() * 34;
        const ang = (rand() - 0.5) * 0.35;
        const b = 62 + Math.floor(rand() * 44);
        ctx.strokeStyle = `rgba(${b},${b + 4},${b + 8},${0.16 + rand() * 0.18})`;
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      }
    },
    2,
    2,
    true
  );

  // D. Hard-Anodized Type III Aluminum Receiver (512x512 diffuse + normal + roughness)
  const aluDiffuse = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(61900);
      ctx.fillStyle = '#24282d';
      ctx.fillRect(0, 0, s, s);

      // Media-blasted Type III anodized micro-grain
      for (let i = 0; i < 7500; i++) {
        const d = Math.floor((rand() - 0.5) * 14);
        ctx.fillStyle = `rgb(${36 + d},${40 + d},${45 + d})`;
        ctx.fillRect(rand() * s, rand() * s, 2, 2);
      }

      // Brass-deflector carbon streaks & faint bronze/brass shell-kiss smudges
      for (let i = 0; i < 28; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const len = 26 + rand() * 68;
        const ang = -0.35 + (rand() - 0.5) * 0.25;
        const g = ctx.createLinearGradient(x, y, x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        if (i % 4 === 0) {
          // Faint brass deflector smudge
          g.addColorStop(0, 'rgba(136, 114, 72, 0.22)');
          g.addColorStop(0.5, 'rgba(24, 24, 22, 0.26)');
          g.addColorStop(1, 'rgba(36, 40, 45, 0)');
        } else {
          // Carbon gas streak
          g.addColorStop(0, 'rgba(10, 11, 12, 0.34)');
          g.addColorStop(0.55, 'rgba(16, 17, 19, 0.18)');
          g.addColorStop(1, 'rgba(36, 40, 45, 0)');
        }
        ctx.strokeStyle = g;
        ctx.lineWidth = 4 + rand() * 9;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      }

      // Fine tactical handling micro-scratches & sling-buckle rub marks
      for (let i = 0; i < 380; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const len = 7 + rand() * 30;
        const ang = (rand() - 0.5) * 0.6;
        const b = 66 + Math.floor(rand() * 48);
        ctx.strokeStyle = `rgba(${b},${b + 4},${b + 9},${0.14 + rand() * 0.2})`;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
        ctx.stroke();
      }

      // Subtle laser-etched selector & forged receiver proof markings
      ctx.save();
      ctx.fillStyle = 'rgba(156, 164, 174, 0.24)';
      ctx.font = 'bold 9px monospace';
      ctx.fillText('SAFE   SEMI   AUTO', 52, 168);
      ctx.fillText('CAL. 5.56MM  MK18 MOD 1', 268, 344);
      ctx.strokeStyle = 'rgba(156, 164, 174, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(38, 165, 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // Subtle chamfered anodized edge-wear silvering
      ctx.fillStyle = 'rgba(130, 140, 152, 0.14)';
      ctx.fillRect(0, 0, s, 2);
      ctx.fillRect(0, s - 2, s, 2);
    },
    2,
    2,
    true
  );

  const aluHeightCanvas = makeCanvas(S, (ctx, s) => {
    const rand = makePrng(61901);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);
    // Fine media-blasted anodized grain
    for (let i = 0; i < 12000; i++) {
      const v = 110 + Math.floor(rand() * 36);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(rand() * s, rand() * s, 2, 2);
    }
    // Fine CNC toolpath lines
    for (let y = 0; y < s; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.065)' : 'rgba(0,0,0,0.065)';
      ctx.fillRect(0, y, s, 1);
    }
    // Subtle micro-scratches in normal map
    for (let i = 0; i < 200; i++) {
      const x = rand() * s;
      const y = rand() * s;
      const len = 8 + rand() * 26;
      const ang = (rand() - 0.5) * 0.5;
      ctx.strokeStyle = 'rgba(62,62,62,0.4)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      ctx.stroke();
    }
  });
  const aluNormal = heightCanvasToNormalTex(t, aluHeightCanvas, 1.18, 3, 3);
  const aluRoughness = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(61902);
      ctx.fillStyle = '#7e7e7e';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 2200; i++) {
        const v = 104 + Math.floor(rand() * 44);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(rand() * s, rand() * s, 3, 3);
      }
      // Subtle oil-rubbed low-roughness handling streaks & matte carbon fouling pockets
      for (let i = 0; i < 300; i++) {
        const isWear = i % 3 !== 0;
        const v = isWear ? 68 + Math.floor(rand() * 28) : 148 + Math.floor(rand() * 38);
        ctx.fillStyle = `rgba(${v},${v},${v},0.34)`;
        ctx.fillRect(rand() * s, rand() * s, 18 + rand() * 48, 2);
      }
    },
    3,
    3,
    false
  );

  // E. Picatinny Rail Wear (512x512 anodized alu with wear-brightened rail teeth & mount abrasion)
  const railDiffuse = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(68221);
      ctx.fillStyle = '#2b2f35';
      ctx.fillRect(0, 0, s, s);
      // Anodized micro-speckle
      for (let i = 0; i < 5500; i++) {
        const d = Math.floor((rand() - 0.5) * 16);
        ctx.fillStyle = `rgb(${43 + d},${47 + d},${53 + d})`;
        ctx.fillRect(rand() * s, rand() * s, 2, 2);
      }
      // Picatinny rail edge wear & optic mount clamp witness scratches
      for (let i = 0; i < 420; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const len = 8 + rand() * 36;
        const bright = 82 + Math.floor(rand() * 58);
        ctx.fillStyle = `rgba(${bright},${bright + 4},${bright + 9},0.38)`;
        ctx.fillRect(x, y, len, 1.4);
      }
      // Wear-brightened Picatinny rail teeth crowns, chamfered anodized ridges & dark recoil-lug slots
      for (let y = 0; y < s; y += 32) {
        // Brightened bare-aluminum top edge wear on each rail lug
        ctx.fillStyle = 'rgba(202, 212, 224, 0.34)';
        ctx.fillRect(0, y, s, 1.8);
        ctx.fillStyle = 'rgba(154, 164, 178, 0.22)';
        ctx.fillRect(0, y + 1.8, s, 2.0);
        // Subtle laser-etched T-slot index tick on rail crown
        ctx.fillStyle = 'rgba(186, 196, 208, 0.2)';
        ctx.fillRect(s * 0.48, y + 6, 16, 1.5);
        // Dark carbon-trapping shadow groove inside recoil slot
        ctx.fillStyle = 'rgba(8, 10, 12, 0.34)';
        ctx.fillRect(0, y + 4.0, s, 2.8);
      }
      // Crisp wear-brightened machined side-bevels along Picatinny dovetail edges
      ctx.fillStyle = 'rgba(198, 208, 222, 0.24)';
      ctx.fillRect(0, 0, 6, s);
      ctx.fillRect(s - 6, 0, 6, s);
      ctx.fillStyle = 'rgba(225, 232, 242, 0.28)';
      ctx.fillRect(0, 0, 2, s);
      ctx.fillRect(s - 2, 0, 2, s);
    },
    2,
    2,
    true
  );

  // -------------------------------------------------------------------------
  // Tactical Gear Textures (upgraded to 512x512 + tangent-space normal maps)
  // -------------------------------------------------------------------------

  // 1. Combat shirt ripstop / multicam-dark sleeve fabric (512x512 diffuse + normal)
  const sleeveDiffuse = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(104729);
      ctx.fillStyle = '#252a2d';
      ctx.fillRect(0, 0, s, s);

      const palette = ['#1c2120', '#2d3331', '#1a1e23', '#2a2e33', '#202622'];
      for (let i = 0; i < 42; i++) {
        const cx = rand() * s;
        const cy = rand() * s;
        const rx = 28 + rand() * 72;
        const ry = 20 + rand() * 52;
        const rot = rand() * Math.PI;
        ctx.fillStyle = palette[i % palette.length];
        ctx.globalAlpha = 0.34 + rand() * 0.22;
        for (let ox = -s; ox <= s; ox += s) {
          for (let oy = -s; oy <= s; oy += s) {
            ctx.beginPath();
            ctx.ellipse(cx + ox, cy + oy, rx, ry, rot, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      ctx.globalAlpha = 0.14;
      for (let i = -s; i < s * 2; i += 64) {
        const grad = ctx.createLinearGradient(i, 0, i + 48, 48);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(0.5, 'rgba(0,0,0,0.85)');
        grad.addColorStop(1, 'rgba(255,255,255,0.25)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 18;
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i - s * 0.45, s);
        ctx.stroke();
      }

      // Crisp ripstop reinforcement micro-grid (every 16px at 512)
      ctx.globalAlpha = 1;
      for (let p = 0; p < s; p += 16) {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(p, 0, 2, s);
        ctx.fillRect(0, p, s, 2);
        ctx.fillStyle = 'rgba(0,0,0,0.13)';
        ctx.fillRect(p + 2, 0, 1, s);
        ctx.fillRect(0, p + 2, s, 1);
      }

      // Fine fabric thread micro-grain
      for (let i = 0; i < 4200; i++) {
        const x = Math.floor(rand() * s);
        const y = Math.floor(rand() * s);
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.075)';
        ctx.fillRect(x, y, 3, 1);
      }
    },
    3.5,
    3.5,
    true
  );

  const sleeveHeightCanvas = makeCanvas(S, (ctx, s) => {
    const rand = makePrng(31337);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);

    ctx.strokeStyle = 'rgba(175,175,175,0.22)';
    ctx.lineWidth = 16;
    for (let i = -s; i < s * 2; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i - s * 0.45, s);
      ctx.stroke();
    }

    for (let y = 0; y < s; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.09)';
      ctx.fillRect(0, y, s, 1);
    }

    for (let p = 0; p < s; p += 16) {
      ctx.fillStyle = 'rgba(225,225,225,0.48)';
      ctx.fillRect(p, 0, 2, s);
      ctx.fillRect(0, p, s, 2);
      ctx.fillStyle = 'rgba(38,38,38,0.4)';
      ctx.fillRect(p + 2, 0, 1, s);
      ctx.fillRect(0, p + 2, s, 1);
    }

    for (let i = 0; i < 2800; i++) {
      const v = 110 + Math.floor(rand() * 36);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.floor(rand() * s), Math.floor(rand() * s), 2, 1);
    }
  });
  const sleeveNormal = heightCanvasToNormalTex(t, sleeveHeightCanvas, 1.5, 3.5, 3.5);

  // 2. Mechanix-style tactical glove synthetic leather / cordura backhand (512x512 diffuse + normal)
  const gloveDiffuse = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(88211);
      ctx.fillStyle = '#272a28';
      ctx.fillRect(0, 0, s, s);

      for (let i = 0; i < 600; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const r = 4 + rand() * 14;
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.055)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let y = 0; y < s; y += 8) {
        const off = (y / 8) % 2 === 0 ? 0 : 4;
        for (let x = off; x < s; x += 8) {
          ctx.fillStyle = 'rgba(0,0,0,0.15)';
          ctx.fillRect(x, y, 4, 4);
          ctx.fillStyle = 'rgba(255,255,255,0.04)';
          ctx.fillRect(x + 2, y + 2, 2, 2);
        }
      }
    },
    3,
    3,
    true
  );

  const gloveHeightCanvas = makeCanvas(S, (ctx, s) => {
    const rand = makePrng(51903);
    ctx.fillStyle = '#7e7e7e';
    ctx.fillRect(0, 0, s, s);

    for (let y = 0; y < s; y += 8) {
      const off = (y / 8) % 2 === 0 ? 0 : 4;
      for (let x = off; x < s; x += 8) {
        const hi = 152 + Math.floor(rand() * 28);
        ctx.fillStyle = `rgb(${hi},${hi},${hi})`;
        ctx.fillRect(x, y, 4, 4);
        ctx.fillStyle = '#525252';
        ctx.fillRect(x + 4, y + 4, 2, 2);
      }
    }
  });
  const gloveNormal = heightCanvasToNormalTex(t, gloveHeightCanvas, 1.4, 3, 3);

  // Subtle carbon-fiber / molded TPR normal for hard knuckle guard (256x256)
  const knuckleHeightCanvas = makeCanvas(256, (ctx, s) => {
    ctx.fillStyle = '#787878';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 8) {
      for (let x = 0; x < s; x += 8) {
        const even = ((x + y) / 8) % 2 === 0;
        ctx.fillStyle = even ? '#b4b4b4' : '#525252';
        ctx.fillRect(x, y, 6, 4);
        ctx.fillStyle = even ? '#5e5e5e' : '#a0a0a0';
        ctx.fillRect(x, y + 4, 6, 4);
      }
    }
  });
  const knuckleNormal = heightCanvasToNormalTex(t, knuckleHeightCanvas, 1.5, 4, 4);

  // 3. 1000D Cordura / nylon MOLLE plate carrier weave (512x512 diffuse + normal)
  const corduraDiffuse = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const rand = makePrng(99401);
      ctx.fillStyle = '#272d26';
      ctx.fillRect(0, 0, s, s);

      for (let y = 0; y < s; y += 8) {
        for (let x = 0; x < s; x += 8) {
          const alt = ((x + y) / 8) % 2 === 0;
          const jitter = Math.floor((rand() - 0.5) * 9);
          if (alt) {
            ctx.fillStyle = `rgb(${44 + jitter},${50 + jitter},${42 + jitter})`;
            ctx.fillRect(x, y, 6, 4);
            ctx.fillStyle = `rgb(${33 + jitter},${38 + jitter},${32 + jitter})`;
            ctx.fillRect(x, y + 4, 6, 4);
          } else {
            ctx.fillStyle = `rgb(${35 + jitter},${40 + jitter},${34 + jitter})`;
            ctx.fillRect(x, y, 4, 6);
            ctx.fillStyle = `rgb(${42 + jitter},${48 + jitter},${40 + jitter})`;
            ctx.fillRect(x + 4, y, 4, 6);
          }
        }
      }
    },
    5,
    5,
    true
  );

  const corduraHeightCanvas = makeCanvas(S, (ctx, s) => {
    ctx.fillStyle = '#7c7c7c';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 8) {
      for (let x = 0; x < s; x += 8) {
        const alt = ((x + y) / 8) % 2 === 0;
        ctx.fillStyle = alt ? '#bababa' : '#4c4c4c';
        ctx.fillRect(x, y, 6, 4);
        ctx.fillStyle = alt ? '#505050' : '#aeaeae';
        ctx.fillRect(x, y + 4, 6, 4);
      }
    }
  });
  const corduraNormal = heightCanvasToNormalTex(t, corduraHeightCanvas, 1.6, 5, 5);

  // Horizontal ribbed nylon webbing normal (256x256)
  const webbingHeightCanvas = makeCanvas(256, (ctx, s) => {
    ctx.fillStyle = '#787878';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 6) {
      ctx.fillStyle = '#b4b4b4';
      ctx.fillRect(0, y, s, 2);
      ctx.fillStyle = '#484848';
      ctx.fillRect(0, y + 4, s, 2);
    }
  });
  const webbingNormal = heightCanvasToNormalTex(t, webbingHeightCanvas, 1.4, 4, 2);

  // Tactical watch face (512x512 crisp backlit LCD + luminescent Super-LumiNova dial indices)
  const watchTex = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      const cx = s / 2;
      const cy = s / 2;

      // Deep matte tactical dial background with subtle radial backlight glow
      const bg = ctx.createRadialGradient(cx, cy, 18, cx, cy, s * 0.52);
      bg.addColorStop(0, '#102118');
      bg.addColorStop(0.7, '#09130e');
      bg.addColorStop(1, '#050a08');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);

      // Subtle outer chapter ring & compass track
      ctx.strokeStyle = 'rgba(56, 134, 92, 0.36)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.435, 0, Math.PI * 2);
      ctx.stroke();

      // 60 fine minute ticks + 12 crisp luminescent Super-LumiNova dial indices
      for (let i = 0; i < 60; i++) {
        const ang = (i / 60) * Math.PI * 2 - Math.PI / 2;
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const isCardinal = i % 15 === 0;
        const isHour = i % 5 === 0;

        if (isHour) {
          const rOuter = s * 0.445;
          const rInner = isCardinal ? s * 0.355 : s * 0.382;
          // Subtle luminescent green-cyan glow halo around hour baton
          ctx.strokeStyle = isCardinal ? 'rgba(130, 255, 184, 0.35)' : 'rgba(110, 240, 170, 0.24)';
          ctx.lineWidth = isCardinal ? 14 : 9;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx + cos * rInner, cy + sin * rInner);
          ctx.lineTo(cx + cos * rOuter, cy + sin * rOuter);
          ctx.stroke();

          // Crisp luminous index core
          ctx.strokeStyle = isCardinal ? '#b6ffcf' : '#7ef2ae';
          ctx.lineWidth = isCardinal ? 6.5 : 4;
          ctx.beginPath();
          ctx.moveTo(cx + cos * rInner, cy + sin * rInner);
          ctx.lineTo(cx + cos * rOuter, cy + sin * rOuter);
          ctx.stroke();
        } else {
          ctx.strokeStyle = 'rgba(92, 180, 132, 0.35)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx + cos * (s * 0.415), cy + sin * (s * 0.415));
          ctx.lineTo(cx + cos * (s * 0.44), cy + sin * (s * 0.44));
          ctx.stroke();
        }
      }

      // 12 o'clock luminous triangle pip
      ctx.fillStyle = '#c8ffd8';
      ctx.beginPath();
      ctx.moveTo(cx, s * 0.048);
      ctx.lineTo(cx - 11, s * 0.095);
      ctx.lineTo(cx + 11, s * 0.095);
      ctx.closePath();
      ctx.fill();

      // Inner tactical LCD window frame
      ctx.strokeStyle = 'rgba(64, 150, 104, 0.55)';
      ctx.lineWidth = 3;
      ctx.strokeRect(s * 0.19, s * 0.27, s * 0.62, s * 0.46);

      // Top status micro-bars (NV / GPS / BATT)
      ctx.fillStyle = '#4ad18a';
      ctx.fillRect(s * 0.22, s * 0.305, 58, 9);
      ctx.fillStyle = 'rgba(74, 209, 138, 0.55)';
      ctx.fillRect(s * 0.64, s * 0.305, 62, 9);

      // Primary glowing tactical time readout
      ctx.fillStyle = 'rgba(116, 255, 178, 0.28)';
      ctx.font = 'bold 92px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('22:41', cx, cy + 4);
      ctx.fillStyle = '#7dffb8';
      ctx.font = 'bold 88px monospace';
      ctx.fillText('22:41', cx, cy + 4);

      // Heading & baro sub-readout
      ctx.fillStyle = '#52c286';
      ctx.font = 'bold 34px monospace';
      ctx.fillText('HDG 318°', cx, s * 0.665);
    },
    1,
    1,
    true,
    true
  );

  // -------------------------------------------------------------------------
  // High-Res Procedural Optic Reticle & AR Lens Roughness Textures
  // -------------------------------------------------------------------------

  // Radial optic lens roughness map (256x256): crystal-clear center sight window,
  // faint peripheral rim dust specks & subtle bezel fingerprint smudges near edge
  const opticLensRoughness = createCanvasTex(
    t,
    256,
    (ctx, s) => {
      const rand = makePrng(90417);
      const cx = s / 2;
      const cy = s / 2;

      // Ultra-clean optical center (roughness factor ~0.04)
      ctx.fillStyle = '#0a0a0a';
      ctx.fillRect(0, 0, s, s);

      // Soft radial transition to faint peripheral rim haze/oil near bezel
      const rim = ctx.createRadialGradient(cx, cy, s * 0.31, cx, cy, s * 0.52);
      rim.addColorStop(0, 'rgba(10, 10, 10, 0)');
      rim.addColorStop(0.55, 'rgba(42, 42, 42, 0.28)');
      rim.addColorStop(0.85, 'rgba(92, 92, 92, 0.58)');
      rim.addColorStop(1, 'rgba(128, 128, 128, 0.78)');
      ctx.fillStyle = rim;
      ctx.fillRect(0, 0, s, s);

      // Faint peripheral fingerprint / bezel-edge oil smudges (strictly outside center sightline)
      for (let i = 0; i < 16; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = s * (0.37 + rand() * 0.13);
        const px = cx + Math.cos(ang) * dist;
        const py = cy + Math.sin(ang) * dist;
        const rx = 10 + rand() * 18;
        const ry = 6 + rand() * 12;
        const g = ctx.createRadialGradient(px, py, 1, px, py, Math.max(rx, ry));
        g.addColorStop(0, 'rgba(116, 116, 116, 0.42)');
        g.addColorStop(0.65, 'rgba(72, 72, 72, 0.18)');
        g.addColorStop(1, 'rgba(10, 10, 10, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(px, py, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }

      // Fine peripheral rim dust specks (outside r > 0.34 * s so center reticle stays razor clear)
      for (let i = 0; i < 190; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = s * (0.34 + rand() * 0.16);
        const px = cx + Math.cos(ang) * dist;
        const py = cy + Math.sin(ang) * dist;
        const v = 90 + Math.floor(rand() * 95);
        ctx.fillStyle = `rgba(${v},${v},${v},${0.25 + rand() * 0.4})`;
        ctx.fillRect(px, py, 1 + rand() * 1.4, 1 + rand() * 1.4);
      }

      // Guarantee dead-center optical window stays pristine
      const clearCenter = ctx.createRadialGradient(cx, cy, s * 0.2, cx, cy, s * 0.33);
      clearCenter.addColorStop(0, 'rgba(8, 8, 8, 1)');
      clearCenter.addColorStop(1, 'rgba(8, 8, 8, 0)');
      ctx.fillStyle = clearCenter;
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.33, 0, Math.PI * 2);
      ctx.fill();
    },
    1,
    1,
    false,
    true
  );

  // Crisp 2-MOA red dot reticle (RMR / Aimpoint Micro)
  const redDotReticleTex = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const cx = s / 2;
      const cy = s / 2;

      // Subtle LED bloom halo
      const halo = ctx.createRadialGradient(cx, cy, 4, cx, cy, 44);
      halo.addColorStop(0, 'rgba(255, 220, 210, 0.98)');
      halo.addColorStop(0.22, 'rgba(255, 42, 32, 0.88)');
      halo.addColorStop(0.55, 'rgba(255, 20, 16, 0.24)');
      halo.addColorStop(1, 'rgba(255, 0, 0, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, 44, 0, Math.PI * 2);
      ctx.fill();

      // Razor-sharp 2-MOA dot core
      ctx.fillStyle = '#ff382e';
      ctx.beginPath();
      ctx.arc(cx, cy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff0ea';
      ctx.beginPath();
      ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
      ctx.fill();
    },
    1,
    1,
    true,
    true
  );

  // Crisp EOTech EXPS3 65-MOA segmented ring + 4 cardinal ticks + 1-MOA center dot
  const holoReticleTex = createCanvasTex(
    t,
    S,
    (ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const cx = s / 2;
      const cy = s / 2;
      const ringR = 136;

      // Outer subtle holographic laser glow pass
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 28, 22, 0.34)';
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();

      // Crisp 65-MOA segmented ring (4 clean arcs with slight cardinal breaks)
      ctx.strokeStyle = 'rgba(255, 48, 38, 0.96)';
      ctx.lineWidth = 5.5;
      const gap = 0.045;
      for (let q = 0; q < 4; q++) {
        const a0 = q * (Math.PI / 2) + gap;
        const a1 = (q + 1) * (Math.PI / 2) - gap;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, a0, a1);
        ctx.stroke();
      }

      // Bright inner hot core of ring
      ctx.strokeStyle = 'rgba(255, 195, 185, 0.72)';
      ctx.lineWidth = 2.0;
      for (let q = 0; q < 4; q++) {
        const a0 = q * (Math.PI / 2) + gap;
        const a1 = (q + 1) * (Math.PI / 2) - gap;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, a0, a1);
        ctx.stroke();
      }

      // 4 cardinal hash ticks (12, 3, 6, 9 o'clock)
      const ticks: Array<[number, number]> = [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
      ];
      for (const [dx, dy] of ticks) {
        ctx.strokeStyle = 'rgba(255, 32, 24, 0.36)';
        ctx.lineWidth = 12;
        ctx.beginPath();
        ctx.moveTo(cx + dx * (ringR - 22), cy + dy * (ringR - 22));
        ctx.lineTo(cx + dx * (ringR + 18), cy + dy * (ringR + 18));
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 55, 42, 0.98)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(cx + dx * (ringR - 22), cy + dy * (ringR - 22));
        ctx.lineTo(cx + dx * (ringR + 18), cy + dy * (ringR + 18));
        ctx.stroke();
      }

      // 1-MOA center dot with crisp halo
      const dotHalo = ctx.createRadialGradient(cx, cy, 2, cx, cy, 28);
      dotHalo.addColorStop(0, 'rgba(255, 235, 225, 1)');
      dotHalo.addColorStop(0.25, 'rgba(255, 44, 34, 0.92)');
      dotHalo.addColorStop(0.6, 'rgba(255, 20, 16, 0.22)');
      dotHalo.addColorStop(1, 'rgba(255, 0, 0, 0)');
      ctx.fillStyle = dotHalo;
      ctx.beginPath();
      ctx.arc(cx, cy, 28, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ff3a2e';
      ctx.beginPath();
      ctx.arc(cx, cy, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff5f0';
      ctx.beginPath();
      ctx.arc(cx, cy, 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    },
    1,
    1,
    true,
    true
  );

  // Biological human wrist skin PBR maps (512x512 warm dermal tone, fine pores, tendons, subtle veins, wrist creases)
  const SS = 512;
  const skinDiffuse = createCanvasTex(
    t,
    SS,
    (ctx, s) => {
      const rand = makePrng(73109);
      ctx.fillStyle = '#d6a88a';
      ctx.fillRect(0, 0, s, s);

      // Warm subsurface-like capillary blush & natural epidermal mottling
      for (let i = 0; i < 64; i++) {
        const cx = rand() * s;
        const cy = rand() * s;
        const rx = 28 + rand() * 78;
        const ry = 20 + rand() * 58;
        const g = ctx.createRadialGradient(cx, cy, 3, cx, cy, Math.max(rx, ry));
        g.addColorStop(
          0,
          i % 4 === 0
            ? 'rgba(210, 128, 108, 0.17)'
            : i % 4 === 1
              ? 'rgba(176, 134, 108, 0.14)'
              : 'rgba(232, 194, 166, 0.12)'
        );
        g.addColorStop(1, 'rgba(214, 168, 138, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }

      // Faint sub-dermal superficial wrist veins (subtle cool olive-blue undertone)
      ctx.save();
      ctx.strokeStyle = 'rgba(92, 118, 122, 0.085)';
      ctx.lineCap = 'round';
      for (let i = 0; i < 5; i++) {
        const x = s * (0.14 + i * 0.18 + (rand() - 0.5) * 0.06);
        ctx.lineWidth = 4.5 + rand() * 4.5;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.bezierCurveTo(
          x + (rand() - 0.5) * 32,
          s * 0.35,
          x + (rand() - 0.5) * 32,
          s * 0.7,
          x + (rand() - 0.5) * 18,
          s
        );
        ctx.stroke();
      }
      ctx.restore();

      // Fine dermal pore & micro-pigment speckle
      for (let i = 0; i < 6800; i++) {
        ctx.fillStyle = rand() > 0.45 ? 'rgba(136, 86, 68, 0.08)' : 'rgba(255, 232, 214, 0.07)';
        ctx.fillRect(Math.floor(rand() * s), Math.floor(rand() * s), 2, 2);
      }

      // Fine forearm/wrist vellus hair strokes
      ctx.strokeStyle = 'rgba(68, 50, 38, 0.14)';
      ctx.lineWidth = 0.85;
      for (let i = 0; i < 320; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const len = 4 + rand() * 8;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 1.8, y + len);
        ctx.stroke();
      }
    },
    2,
    2,
    true
  );

  const skinHeightCanvas = makeCanvas(SS, (ctx, s) => {
    const rand = makePrng(73110);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);

    // Subtle longitudinal wrist flexor tendon ridges & shallow valleys
    for (let i = 0; i < 4; i++) {
      const tx = s * (0.16 + i * 0.22);
      const grad = ctx.createLinearGradient(tx - 24, 0, tx + 24, 0);
      grad.addColorStop(0, 'rgba(116, 116, 116, 0)');
      grad.addColorStop(0.5, 'rgba(164, 164, 164, 0.24)');
      grad.addColorStop(1, 'rgba(116, 116, 116, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(tx - 24, 0, 48, s);
    }

    // Fine multi-scale dermal pores & micro-cell polygonal grain
    for (let i = 0; i < 16000; i++) {
      const isPore = rand() > 0.68;
      const v = isPore ? 76 + Math.floor(rand() * 26) : 118 + Math.floor(rand() * 28);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(Math.floor(rand() * s), Math.floor(rand() * s), isPore ? 1.5 : 2, isPore ? 1.5 : 2);
    }

    // Fine transverse wrist flexion creases
    ctx.strokeStyle = 'rgba(70, 70, 70, 0.3)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 24; i++) {
      const y = rand() * s;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.quadraticCurveTo(s * 0.5, y + (rand() - 0.5) * 14, s, y + (rand() - 0.5) * 9);
      ctx.stroke();
    }
  });
  const skinNormal = heightCanvasToNormalTex(t, skinHeightCanvas, 1.05, 2, 2);

  const skinRoughness = createCanvasTex(
    t,
    SS,
    (ctx, s) => {
      const rand = makePrng(73111);
      ctx.fillStyle = '#9c9c9c';
      ctx.fillRect(0, 0, s, s);
      // Natural dermal lipid / pore micro-roughness variation
      for (let i = 0; i < 48; i++) {
        const cx = rand() * s;
        const cy = rand() * s;
        const r = 20 + rand() * 54;
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
        g.addColorStop(0, i % 2 === 0 ? 'rgba(112,112,112,0.34)' : 'rgba(182,182,182,0.28)');
        g.addColorStop(1, 'rgba(156,156,156,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < 4500; i++) {
        const v = 128 + Math.floor(rand() * 56);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(Math.floor(rand() * s), Math.floor(rand() * s), 2, 2);
      }
    },
    2,
    2,
    false
  );

  // Subtle glove leather/cordura roughness variation (burnished grip areas vs matte backhand)
  const gloveRoughness = createCanvasTex(
    t,
    256,
    (ctx, s) => {
      const rand = makePrng(88219);
      ctx.fillStyle = '#d4d4d4';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 160; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const r = 6 + rand() * 18;
        const v = 165 + Math.floor(rand() * 68);
        ctx.fillStyle = `rgba(${v},${v},${v},0.32)`;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    3,
    3,
    false
  );

  // Combat shirt sleeve ripstop roughness variation (subtle crease sheen)
  const sleeveRoughness = createCanvasTex(
    t,
    256,
    (ctx, s) => {
      const rand = makePrng(31341);
      ctx.fillStyle = '#e6e6e6';
      ctx.fillRect(0, 0, s, s);
      for (let i = -s; i < s * 2; i += 36) {
        ctx.strokeStyle = 'rgba(202,202,202,0.35)';
        ctx.lineWidth = 8;
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i - s * 0.45, s);
        ctx.stroke();
      }
      for (let i = 0; i < 900; i++) {
        const v = 210 + Math.floor(rand() * 38);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(rand() * s, rand() * s, 2, 1);
      }
    },
    3.5,
    3.5,
    false
  );

  return {
    stippleNormal,
    stippleRoughness,
    polymerNormal,
    polymerRoughness,
    slideDiffuse,
    slideNormal,
    slideRoughness,
    darkSteelDiffuse,
    aluDiffuse,
    aluNormal,
    aluRoughness,
    railDiffuse,
    sleeveDiffuse,
    sleeveNormal,
    sleeveRoughness,
    gloveDiffuse,
    gloveNormal,
    gloveRoughness,
    skinDiffuse,
    skinNormal,
    skinRoughness,
    knuckleNormal,
    corduraDiffuse,
    corduraNormal,
    webbingNormal,
    watchTex,
    opticLensRoughness,
    redDotReticleTex,
    holoReticleTex,
  };
}

let activeWeaponMaterials: WeaponMaterials | null = null;

export function getActiveWeaponMaterials(): WeaponMaterials | null {
  return activeWeaponMaterials;
}

export function createWeaponMaterials(t: Tracker): WeaponMaterials {
  const std = (color: number, roughness: number, metalness: number, extra?: Partial<THREE.MeshStandardMaterialParameters>) =>
    t.mat(new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));
  const phys = (color: number, roughness: number, metalness: number, extra?: Partial<THREE.MeshPhysicalMaterialParameters>) =>
    t.mat(new THREE.MeshPhysicalMaterial({ color, roughness, metalness, ...extra }));

  const tex = createTacticalTextures(t);

  // Radial glow texture for subtle emitter halo
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,60,50,0.9)');
    g.addColorStop(0.55, 'rgba(255,20,20,0.25)');
    g.addColorStop(1, 'rgba(255,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const glowTex = t.tex(new THREE.CanvasTexture(canvas));

  const mats: WeaponMaterials = {
    polymer: std(0x1c1e22, 0.84, 0.05, {
      normalMap: tex.polymerNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: tex.polymerRoughness,
    }),
    polymerGrip: std(0x131518, 0.96, 0.02, {
      normalMap: tex.stippleNormal,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: tex.stippleRoughness,
    }),
    slide: phys(0xffffff, 0.34, 0.88, {
      map: tex.slideDiffuse,
      normalMap: tex.slideNormal,
      normalScale: new THREE.Vector2(0.46, 0.46),
      roughnessMap: tex.slideRoughness,
      clearcoat: 0.28,
      clearcoatRoughness: 0.3,
      envMapIntensity: 1.28,
    }), // nDLC / blued steel with gun-oil clearcoat & micro-scratches
    steel: phys(0x31363d, 0.28, 0.88, {
      normalMap: tex.slideNormal,
      normalScale: new THREE.Vector2(0.36, 0.36),
      roughnessMap: tex.slideRoughness,
      clearcoat: 0.24,
      clearcoatRoughness: 0.31,
      envMapIntensity: 1.24,
    }), // machined barrel / controls / hardware steel
    darkSteel: phys(0xe8ebef, 0.4, 0.8, {
      map: tex.darkSteelDiffuse,
      normalMap: tex.slideNormal,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughnessMap: tex.slideRoughness,
      clearcoat: 0.2,
      clearcoatRoughness: 0.38,
      envMapIntensity: 1.18,
    }), // parkerized steel / scope tube / optic housings with muzzle fouling
    alu: phys(0xf2f4f7, 0.48, 0.66, {
      map: tex.aluDiffuse,
      normalMap: tex.aluNormal,
      normalScale: new THREE.Vector2(0.52, 0.52),
      roughnessMap: tex.aluRoughness,
      clearcoat: 0.18,
      clearcoatRoughness: 0.42,
      envMapIntensity: 1.16,
    }), // hard-anodized Type III upper/lower receiver & handguard
    aluLight: phys(0xffffff, 0.38, 0.76, {
      map: tex.railDiffuse,
      normalMap: tex.aluNormal,
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughnessMap: tex.aluRoughness,
      clearcoat: 0.22,
      clearcoatRoughness: 0.34,
      envMapIntensity: 1.28,
    }), // wear-brightened Picatinny rail teeth & crisp anodized edge sheen
    fde: std(0x5d5242, 0.64, 0.2, {
      normalMap: tex.polymerNormal,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughnessMap: tex.polymerRoughness,
    }),
    black: std(0x050506, 0.9, 0.0),
    glove: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.84,
        metalness: 0.02,
        map: tex.gloveDiffuse,
        normalMap: tex.gloveNormal,
        normalScale: new THREE.Vector2(0.84, 0.84),
        roughnessMap: tex.gloveRoughness,
        sheen: 0.45,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color(0x5d6560),
      })
    ),
    gloveDark: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0x9ea39f,
        roughness: 0.86,
        metalness: 0.02,
        map: tex.gloveDiffuse,
        normalMap: tex.gloveNormal,
        normalScale: new THREE.Vector2(0.86, 0.86),
        roughnessMap: tex.gloveRoughness,
        sheen: 0.36,
        sheenRoughness: 0.74,
        sheenColor: new THREE.Color(0x4a504c),
      })
    ),
    knuckle: std(0x15181c, 0.38, 0.24, {
      normalMap: tex.knuckleNormal,
      normalScale: new THREE.Vector2(0.65, 0.65),
    }),
    skin: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0xd8ab8e,
        roughness: 0.62,
        metalness: 0.0,
        map: tex.skinDiffuse,
        normalMap: tex.skinNormal,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: tex.skinRoughness,
        sheen: 0.46,
        sheenRoughness: 0.58,
        sheenColor: new THREE.Color(0xe6967e),
        clearcoat: 0.12,
        clearcoatRoughness: 0.52,
        specularIntensity: 0.45,
        specularColor: new THREE.Color(0xffe4d6),
      })
    ),
    sleeve: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0.0,
        map: tex.sleeveDiffuse,
        normalMap: tex.sleeveNormal,
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughnessMap: tex.sleeveRoughness,
        sheen: 0.68,
        sheenRoughness: 0.68,
        sheenColor: new THREE.Color(0x6e7c82),
      })
    ),
    cuff: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0xc4cac6,
        roughness: 0.86,
        metalness: 0.02,
        map: tex.gloveDiffuse,
        normalMap: tex.sleeveNormal,
        normalScale: new THREE.Vector2(0.65, 0.65),
        sheen: 0.52,
        sheenRoughness: 0.72,
        sheenColor: new THREE.Color(0x636c66),
      })
    ),
    carrier: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0.0,
        map: tex.corduraDiffuse,
        normalMap: tex.corduraNormal,
        normalScale: new THREE.Vector2(0.95, 0.95),
        sheen: 0.52,
        sheenRoughness: 0.76,
        sheenColor: new THREE.Color(0x5e695b),
      })
    ),
    webbing: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0x20251f,
        roughness: 0.88,
        metalness: 0.0,
        normalMap: tex.webbingNormal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        sheen: 0.4,
        sheenRoughness: 0.78,
        sheenColor: new THREE.Color(0x4c544a),
      })
    ),
    strap: std(0x111314, 0.78, 0.04, {
      normalMap: tex.webbingNormal,
      normalScale: new THREE.Vector2(0.5, 0.5),
    }),
    watchFace: t.mat(new THREE.MeshBasicMaterial({ map: tex.watchTex })),
    lens: std(0xaaccff, 0.12, 0.9, { emissive: 0x223344, emissiveIntensity: 0.4 }),
    tritium: t.mat(new THREE.MeshBasicMaterial({ color: 0x39ff14 })),
    redDot: t.mat(new THREE.MeshBasicMaterial({ color: 0xff2a2a })),
    glass: t.mat(
      new THREE.MeshBasicMaterial({
        color: 0x2b6a7a,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    ),
    opticGlass: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0x4fb4c8,
        roughness: 0.42,
        roughnessMap: tex.opticLensRoughness,
        metalness: 0.08,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        iridescence: 0.85,
        iridescenceIOR: 1.38,
        iridescenceThicknessRange: [260, 420],
        ior: 1.52,
        envMapIntensity: 1.45,
        transparent: true,
        opacity: 0.13,
        reflectivity: 0.92,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    ),
    scopeLens: t.mat(
      new THREE.MeshPhysicalMaterial({
        color: 0x1e4c5c,
        roughness: 0.42,
        roughnessMap: tex.opticLensRoughness,
        metalness: 0.18,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        iridescence: 0.95,
        iridescenceIOR: 1.38,
        iridescenceThicknessRange: [280, 460],
        ior: 1.52,
        reflectivity: 0.95,
        emissive: 0x091e26,
        emissiveIntensity: 0.35,
        envMapIntensity: 1.55,
        transparent: true,
        opacity: 0.54,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    ),
    redDotReticle: t.mat(
      new THREE.MeshBasicMaterial({
        map: tex.redDotReticleTex,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    ),
    holoReticle: t.mat(
      new THREE.MeshBasicMaterial({
        map: tex.holoReticleTex,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    ),
    glowSprite: t.mat(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xff4040,
        transparent: true,
        opacity: 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    ),
  };

  mats.skin.userData.baseSkinMap = mats.skin.map;
  mats.skin.userData.tracker = t;
  activeWeaponMaterials = mats;
  return mats;
}

// ---------------------------------------------------------------------------
// First-person Operator Customization (Outfit, Palette & Biological Wrist Tattoos)
// ---------------------------------------------------------------------------

interface OperatorPaletteColors {
  sleeveTint: number;
  cuffTint: number;
  gloveTint: number;
  gloveDarkTint: number;
  carrierTint: number;
  webbingHex: number;
  sheenHex: number;
}

const OPERATOR_PALETTES: Record<OutfitPaletteId, OperatorPaletteColors> = {
  charcoal: {
    sleeveTint: 0x9ea5b0,
    cuffTint: 0x8d939c,
    gloveTint: 0x989c9a,
    gloveDarkTint: 0x737775,
    carrierTint: 0x9c9fa4,
    webbingHex: 0x1d2024,
    sheenHex: 0x6e7884,
  },
  navy: {
    sleeveTint: 0x6b92d4,
    cuffTint: 0x5c7eb8,
    gloveTint: 0x7f8ea6,
    gloveDarkTint: 0x5f6b7d,
    carrierTint: 0x6e85ad,
    webbingHex: 0x172236,
    sheenHex: 0x5c80bd,
  },
  olive: {
    sleeveTint: 0xa2b886,
    cuffTint: 0x899c72,
    gloveTint: 0x98a18c,
    gloveDarkTint: 0x727a68,
    carrierTint: 0x95a67e,
    webbingHex: 0x22291c,
    sheenHex: 0x7d9166,
  },
  crimson: {
    sleeveTint: 0xd66b72,
    cuffTint: 0xa84e54,
    gloveTint: 0x8c7779,
    gloveDarkTint: 0x665658,
    carrierTint: 0x9e6367,
    webbingHex: 0x291719,
    sheenHex: 0xa84f56,
  },
  sand: {
    sleeveTint: 0xe6d2ac,
    cuffTint: 0xc9b48d,
    gloveTint: 0xc4b59b,
    gloveDarkTint: 0x948772,
    carrierTint: 0xd4c29e,
    webbingHex: 0x3b3326,
    sheenHex: 0xb8a37e,
  },
};

function drawWristTattooInk(
  ctx: CanvasRenderingContext2D,
  s: number,
  style: TattooStyleId
): void {
  if (style === 'none') return;

  ctx.save();
  // Sub-epidermal dark blue-charcoal blackwork ink
  const inkMain = 'rgba(18, 25, 31, 0.84)';
  const inkSoft = 'rgba(24, 34, 42, 0.42)';
  const inkFine = 'rgba(14, 19, 24, 0.72)';

  if (style === 'wrist_ink') {
    // Crisp blackwork double wrist cuff bands + geometric chevron & compass linework
    const bandY1 = s * 0.28;
    const bandY2 = s * 0.72;
    for (const by of [bandY1, bandY2]) {
      ctx.fillStyle = inkSoft;
      ctx.fillRect(0, by - 14, s, 28);
      ctx.fillStyle = inkMain;
      ctx.fillRect(0, by - 8, s, 7);
      ctx.fillRect(0, by + 5, s, 4);

      // Geometric chevron teeth & fine dotwork between bands
      ctx.strokeStyle = inkFine;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (let x = 0; x <= s; x += 32) {
        ctx.moveTo(x, by - 18);
        ctx.lineTo(x + 16, by - 32);
        ctx.lineTo(x + 32, by - 18);
      }
      ctx.stroke();

      // Fine dotwork diamonds
      ctx.fillStyle = inkMain;
      for (let x = 16; x < s; x += 32) {
        ctx.beginPath();
        ctx.arc(x, by - 22, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, by + 17, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Minimalist roman numerals / tactical compass motif centered on wrist
    ctx.strokeStyle = inkMain;
    ctx.lineWidth = 3.2;
    for (const cx of [s * 0.25, s * 0.75]) {
      const cy = s * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 30);
      ctx.lineTo(cx + 8, cy);
      ctx.lineTo(cx, cy + 30);
      ctx.lineTo(cx - 8, cy);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 26, cy);
      ctx.lineTo(cx + 26, cy);
      ctx.stroke();
    }
  } else if (style === 'tribal_sleeve') {
    // Bold sweeping Polynesian / Neo-tribal forearm & wrist bands
    ctx.fillStyle = inkSoft;
    ctx.fillRect(0, s * 0.14, s, s * 0.72);

    // Repeating interlocking tribal spearheads & wave curves
    for (let row = 0; row < 4; row++) {
      const yBase = s * (0.16 + row * 0.22);
      ctx.fillStyle = inkMain;
      for (let x = 0; x < s; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, yBase);
        ctx.quadraticCurveTo(x + 22, yBase - 28, x + 52, yBase - 10);
        ctx.quadraticCurveTo(x + 32, yBase + 6, x + 64, yBase + 20);
        ctx.quadraticCurveTo(x + 26, yBase + 26, x, yBase);
        ctx.closePath();
        ctx.fill();
      }
      // Shark-tooth triangle trim
      ctx.fillStyle = inkFine;
      for (let x = 0; x < s; x += 24) {
        ctx.beginPath();
        ctx.moveTo(x, yBase + 26);
        ctx.lineTo(x + 12, yBase + 40);
        ctx.lineTo(x + 24, yBase + 26);
        ctx.closePath();
        ctx.fill();
      }
    }

    // Crisp negative-space tribal contour lines
    ctx.strokeStyle = 'rgba(214, 168, 138, 0.45)';
    ctx.lineWidth = 3.5;
    for (let y = s * 0.22; y < s * 0.85; y += s * 0.22) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= s; x += 32) {
        ctx.lineTo(x, y + Math.sin((x / s) * Math.PI * 4) * 10);
      }
      ctx.stroke();
    }
  } else if (style === 'syndicate_full') {
    // Dense Irezumi / Yakuza-inspired full blackwork sleeve with wind-bars, scales & crimson accents
    ctx.fillStyle = 'rgba(18, 24, 30, 0.56)';
    ctx.fillRect(0, 0, s, s);

    // Swirling mikiri wind-bars
    ctx.strokeStyle = inkMain;
    ctx.lineWidth = 10;
    for (let i = -2; i < 10; i++) {
      const y = (i / 8) * s;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(s * 0.33, y - 42, s * 0.66, y + 42, s, y);
      ctx.stroke();
    }

    // Dragon / koi scale lattice
    ctx.strokeStyle = 'rgba(12, 16, 20, 0.88)';
    ctx.lineWidth = 2.4;
    const step = 28;
    for (let row = 0; row < s / step + 2; row++) {
      const offset = (row % 2) * (step * 0.5);
      for (let col = -1; col < s / step + 2; col++) {
        const cx = col * step + offset;
        const cy = row * (step * 0.78);
        ctx.beginPath();
        ctx.arc(cx, cy, step * 0.52, 0.12 * Math.PI, 0.88 * Math.PI);
        ctx.stroke();
      }
    }

    // Subtle muted crimson syndicate lotus / petal accents
    ctx.fillStyle = 'rgba(136, 28, 32, 0.66)';
    for (const [cx, cy] of [
      [s * 0.28, s * 0.32],
      [s * 0.74, s * 0.68],
    ]) {
      for (let p = 0; p < 6; p++) {
        const a = (p / 6) * Math.PI * 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(a);
        ctx.beginPath();
        ctx.ellipse(0, -18, 8, 18, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = inkMain;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  ctx.restore();
}

function getOrCreateWristTattooTexture(
  skinMat: THREE.MeshPhysicalMaterial,
  tattoo: TattooStyleId
): THREE.Texture | null {
  const baseMap = (skinMat.userData.baseSkinMap as THREE.Texture | null | undefined) ?? skinMat.map;
  if (tattoo === 'none') {
    return baseMap ?? null;
  }
  if (typeof document === 'undefined') {
    return baseMap ?? null;
  }

  let cache = skinMat.userData.tattooMaps as
    | Partial<Record<TattooStyleId, THREE.CanvasTexture>>
    | undefined;
  if (!cache) {
    cache = {};
    skinMat.userData.tattooMaps = cache;
  }
  const existing = cache[tattoo];
  if (existing) return existing;

  const S = 512;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const baseImg = baseMap?.image as CanvasImageSource | undefined;
    if (baseImg) {
      ctx.drawImage(baseImg, 0, 0, S, S);
    } else {
      ctx.fillStyle = '#d6a88a';
      ctx.fillRect(0, 0, S, S);
    }
    drawWristTattooInk(ctx, S, tattoo);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;

  const tracker = skinMat.userData.tracker as Tracker | undefined;
  if (tracker) {
    tracker.tex(tex);
  }
  cache[tattoo] = tex;
  return tex;
}

/**
 * Applies player character customization (outfit style, color palette, and wrist tattoo ink)
 * live onto the first-person operator rig materials.
 */
export function applyOperatorCustomization(
  mats: WeaponMaterialLibrary | null | undefined,
  custom: CharacterCustomization
): void {
  const target = mats ?? activeWeaponMaterials;
  if (!target) return;

  const pal = OPERATOR_PALETTES[custom.palette] ?? OPERATOR_PALETTES.charcoal;
  const outfit: OutfitStyleId = custom.outfit ?? 'tactical';
  const tattoo: TattooStyleId = custom.tattoo ?? 'none';

  // Sleeve, cuff, glove & carrier fabric styling by outfit + palette
  target.sleeve.color.setHex(pal.sleeveTint);
  target.sleeve.sheenColor.setHex(pal.sheenHex);
  target.cuff.color.setHex(pal.cuffTint);
  target.cuff.sheenColor.setHex(pal.sheenHex);
  target.glove.color.setHex(pal.gloveTint);
  target.gloveDark.color.setHex(pal.gloveDarkTint);
  target.carrier.color.setHex(pal.carrierTint);
  target.webbing.color.setHex(pal.webbingHex);

  if (outfit === 'tactical') {
    target.sleeve.roughness = 0.92;
    target.sleeve.sheen = 0.68;
    target.sleeve.sheenRoughness = 0.68;
    target.sleeve.clearcoat = 0.0;
    target.cuff.roughness = 0.86;
    target.glove.roughness = 0.84;
    target.glove.clearcoat = 0.0;
  } else if (outfit === 'streetwear') {
    // Heavyweight fleece hoodie / streetwear knit
    target.sleeve.roughness = 0.96;
    target.sleeve.sheen = 0.88;
    target.sleeve.sheenRoughness = 0.84;
    target.sleeve.clearcoat = 0.0;
    target.cuff.roughness = 0.94;
    target.cuff.color.multiplyScalar(0.84);
    target.glove.roughness = 0.88;
    target.glove.clearcoat = 0.0;
  } else if (outfit === 'business_suit') {
    // Tailored worsted wool suit jacket + crisp white dress shirt cuff + sleek leather gloves
    target.sleeve.roughness = 0.74;
    target.sleeve.sheen = 0.56;
    target.sleeve.sheenRoughness = 0.44;
    target.sleeve.clearcoat = 0.06;
    target.cuff.color.setHex(0xeaf0f6);
    target.cuff.roughness = 0.78;
    target.cuff.sheenColor.setHex(0xffffff);
    target.glove.color.setHex(0x4a4c52);
    target.gloveDark.color.setHex(0x36383d);
    target.glove.roughness = 0.54;
    target.glove.clearcoat = 0.22;
    target.glove.clearcoatRoughness = 0.36;
  } else if (outfit === 'civilian_jacket') {
    // Waxed denim / moto leather civilian jacket with subtle clearcoat sheen
    target.sleeve.roughness = 0.62;
    target.sleeve.sheen = 0.46;
    target.sleeve.sheenRoughness = 0.5;
    target.sleeve.clearcoat = 0.22;
    target.sleeve.clearcoatRoughness = 0.42;
    target.cuff.roughness = 0.68;
    target.glove.roughness = 0.66;
    target.glove.clearcoat = 0.14;
  }

  target.sleeve.userData.activeOutfit = outfit;
  target.sleeve.userData.activePalette = custom.palette;
  target.sleeve.needsUpdate = true;
  target.cuff.needsUpdate = true;
  target.glove.needsUpdate = true;
  target.gloveDark.needsUpdate = true;
  target.carrier.needsUpdate = true;
  target.webbing.needsUpdate = true;

  // Exposed biological wrist skin + procedural tattoo ink overlay
  const nextSkinMap = getOrCreateWristTattooTexture(target.skin, tattoo);
  if (target.skin.map !== nextSkinMap) {
    target.skin.map = nextSkinMap;
  }
  target.skin.userData.activeTattoo = tattoo;
  target.skin.needsUpdate = true;
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

const Y_AXIS = new THREE.Vector3(0, 1, 0);
type V3 = [number, number, number];

class Gfx {
  constructor(private readonly t: Tracker, private readonly parent: THREE.Object3D) {}

  private finish(m: THREE.Mesh): THREE.Mesh {
    m.castShadow = false;
    m.receiveShadow = true;
    return m;
  }

  /** Rounded (beveled) box centered at origin. */
  rbox(w: number, h: number, d: number, r: number, mat: THREE.Material, pos?: V3, parent?: THREE.Object3D): THREE.Mesh {
    const rr = Math.max(0.0002, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4));
    const hw = w / 2 - rr;
    const hh = h / 2 - rr;
    const shape = new THREE.Shape();
    shape.moveTo(-hw, -hh);
    shape.lineTo(hw, -hh);
    shape.lineTo(hw, hh);
    shape.lineTo(-hw, hh);
    shape.closePath();
    const depth = Math.max(0.0002, d - 2 * rr);
    const geo = this.t.geo(
      new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelThickness: rr,
        bevelSize: rr,
        bevelSegments: 2,
        curveSegments: 1,
      })
    );
    geo.translate(0, 0, -depth / 2);
    const m = this.finish(new THREE.Mesh(geo, mat));
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Hard-edged box. */
  box(w: number, h: number, d: number, mat: THREE.Material, pos?: V3, parent?: THREE.Object3D): THREE.Mesh {
    const m = this.finish(new THREE.Mesh(this.t.geo(new THREE.BoxGeometry(w, h, d)), mat));
    if (pos) m.position.set(pos[0], pos[1], pos[2]);
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Smooth ellipsoid for anatomical palms, thenar pads, elbow caps, and knuckle domes. */
  ellipsoid(
    rx: number,
    ry: number,
    rz: number,
    mat: THREE.Material,
    pos: V3,
    seg = 12,
    parent?: THREE.Object3D
  ): THREE.Mesh {
    const geo = this.t.geo(new THREE.SphereGeometry(1, seg, Math.max(8, seg - 2)));
    geo.scale(rx, ry, rz);
    const m = this.finish(new THREE.Mesh(geo, mat));
    m.position.set(pos[0], pos[1], pos[2]);
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Cylinder along Z. Positive end (radiusBack) at +Z, front at -Z. */
  cylZ(rFront: number, rBack: number, len: number, mat: THREE.Material, pos: V3, seg = 14, parent?: THREE.Object3D): THREE.Mesh {
    const geo = this.t.geo(new THREE.CylinderGeometry(rBack, rFront, len, seg));
    geo.rotateX(Math.PI / 2);
    const m = this.finish(new THREE.Mesh(geo, mat));
    m.position.set(pos[0], pos[1], pos[2]);
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Tapered cylinder between two points (r0 at from, r1 at to). */
  limb(from: V3, to: V3, r0: number, r1: number, mat: THREE.Material, seg = 14, parent?: THREE.Object3D): THREE.Mesh {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const geo = this.t.geo(new THREE.CylinderGeometry(r1, r0, len, seg));
    const m = this.finish(new THREE.Mesh(geo, mat));
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(Y_AXIS, dir.normalize());
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Sculpted LatheGeometry limb along from -> to using normalized (t, radius) profile points, with optional 3D cloth fold sculpting. */
  latheLimb(
    from: V3,
    to: V3,
    profile: ReadonlyArray<readonly [number, number]>,
    mat: THREE.Material,
    seg = 18,
    scaleXZ: [number, number] = [1, 1],
    parent?: THREE.Object3D,
    clothFold?: {
      amp: number;
      freqY?: number;
      freqA?: number;
      twist?: number;
      phase?: number;
      seamAngle?: number;
    }
  ): THREE.Mesh {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const pts = profile.map(([t, r]) => new THREE.Vector2(Math.max(0.0005, r), (t - 0.5) * len));
    const geo = this.t.geo(new THREE.LatheGeometry(pts, seg));
    if (clothFold && clothFold.amp > 0 && len > 1e-4) {
      const {
        amp,
        freqY = 7,
        freqA = 4,
        twist = 1.8,
        phase = 0,
        seamAngle,
      } = clothFold;
      const pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const r = Math.hypot(x, z);
        if (r < 0.0008) continue;
        const t = Math.max(0, Math.min(1, y / len + 0.5));
        const theta = Math.atan2(z, x);
        // Smoothly taper folds to zero at exact endpoints so joints stay watertight
        const env = Math.sin(Math.PI * t);
        let disp =
          amp *
          env *
          (0.58 * Math.sin(t * freqY * Math.PI + theta * twist + phase) +
            0.28 * Math.cos(theta * freqA - t * freqY * 0.65 * Math.PI + phase * 1.3) +
            0.14 * Math.sin(t * (freqY * 1.9) * Math.PI - theta * (twist * 0.5) + phase * 0.7));
        // Optional subtle stitched inner-sleeve seam ridge
        if (seamAngle !== undefined) {
          const dAng = Math.atan2(Math.sin(theta - seamAngle), Math.cos(theta - seamAngle));
          disp += amp * 0.42 * env * Math.exp(-(dAng * dAng) / 0.035);
        }
        const mult = (r + disp) / r;
        pos.setXYZ(i, x * mult, y, z * mult);
      }
      pos.needsUpdate = true;
    }
    if (scaleXZ[0] !== 1 || scaleXZ[1] !== 1) {
      geo.scale(scaleXZ[0], 1, scaleXZ[1]);
    }
    geo.computeVertexNormals();
    const m = this.finish(new THREE.Mesh(geo, mat));
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(Y_AXIS, dir.normalize());
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Smooth curved tube (bungee cords, radio cables, antennas). */
  tube(
    points: V3[],
    r: number,
    mat: THREE.Material,
    tubularSegments = 12,
    radialSegments = 7,
    parent?: THREE.Object3D
  ): THREE.Mesh {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const geo = this.t.geo(new THREE.TubeGeometry(curve, tubularSegments, r, radialSegments, false));
    const m = this.finish(new THREE.Mesh(geo, mat));
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Sculpted torus sleeve-fold ring. */
  ring(
    radius: number,
    tube: number,
    mat: THREE.Material,
    pos: V3,
    rot?: V3,
    parent?: THREE.Object3D
  ): THREE.Mesh {
    const geo = this.t.geo(new THREE.TorusGeometry(radius, tube, 7, 18));
    const m = this.finish(new THREE.Mesh(geo, mat));
    m.position.set(pos[0], pos[1], pos[2]);
    if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Chain of tapered capsules through the given joint points (articulated gloved finger/thumb). */
  finger(
    points: V3[],
    r: number,
    mat: THREE.Material,
    parent?: THREE.Object3D,
    tipMat?: THREE.Material,
    jointMat?: THREE.Material
  ): void {
    const segCount = points.length - 1;
    for (let i = 0; i < segCount; i++) {
      const a = new THREE.Vector3(...points[i]);
      const b = new THREE.Vector3(...points[i + 1]);
      const dir = b.clone().sub(a);
      const len = dir.length();
      if (len < 1e-5) continue;
      const frac = i / Math.max(1, segCount - 1);
      const rad = r * (1 - 0.18 * frac);
      const segMat = i === segCount - 1 && tipMat ? tipMat : mat;
      const geo = this.t.geo(new THREE.CapsuleGeometry(rad, len, 3, 8));
      const m = this.finish(new THREE.Mesh(geo, segMat));
      m.position.copy(a).addScaledVector(dir, 0.5);
      m.quaternion.setFromUnitVectors(Y_AXIS, dir.normalize());
      (parent ?? this.parent).add(m);

      // Subtle reinforced knuckle / PIP joint pad + accordion flex crease on intermediate joints
      if (jointMat && i > 0 && i < segCount - 1) {
        this.ellipsoid(rad * 1.08, rad * 0.9, rad * 1.08, jointMat, points[i], 8, parent);
        const jointGrp = this.onLimb(points[i - 1], points[i], 0.94, parent);
        this.ring(rad * 0.96, rad * 0.14, jointMat, [0, 0, 0], [Math.PI / 2, 0, 0], jointGrp);
      }
      // Subtle tactile fingertip pad on distal phalanx
      if (tipMat && i === segCount - 1) {
        this.ellipsoid(rad * 0.92, rad * 0.85, rad * 0.92, tipMat, points[i + 1], 8, parent);
      }
    }
  }

  /** Instanced set of identical boxes. */
  inst(w: number, h: number, d: number, mat: THREE.Material, positions: V3[], parent?: THREE.Object3D): THREE.InstancedMesh {
    const im = new THREE.InstancedMesh(this.t.geo(new THREE.BoxGeometry(w, h, d)), mat, positions.length);
    const m4 = new THREE.Matrix4();
    positions.forEach((p, i) => {
      m4.makeTranslation(p[0], p[1], p[2]);
      im.setMatrixAt(i, m4);
    });
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = false;
    im.receiveShadow = true;
    im.frustumCulled = false;
    (parent ?? this.parent).add(im);
    return im;
  }

  /** Circle facing -Z (muzzle bore, lens). */
  discFront(r: number, mat: THREE.Material, pos: V3, parent?: THREE.Object3D): THREE.Mesh {
    const m = new THREE.Mesh(this.t.geo(new THREE.CircleGeometry(r, 16)), mat);
    m.rotation.y = Math.PI;
    m.position.set(pos[0], pos[1], pos[2]);
    (parent ?? this.parent).add(m);
    return m;
  }

  /** Group whose local Y runs along the limb, local Z points radially "up". */
  onLimb(from: V3, to: V3, t: number, parent?: THREE.Object3D): THREE.Group {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a).normalize();
    const up = new THREE.Vector3(0, 1, 0);
    up.addScaledVector(dir, -up.dot(dir)).normalize();
    const x = new THREE.Vector3().crossVectors(dir, up).normalize();
    const g = new THREE.Group();
    g.position.copy(a).lerp(b, t);
    g.matrix.makeBasis(x, dir, up);
    g.quaternion.setFromRotationMatrix(g.matrix);
    (parent ?? this.parent).add(g);
    return g;
  }
}

// ---------------------------------------------------------------------------
// Anatomical hand & articulated two-segment arm helpers
// ---------------------------------------------------------------------------

interface GripWrapSpec {
  hw: number; // grip half width (x)
  hd: number; // grip half depth (z)
  side: 1 | -1; // +1 = right hand (palm on +x side)
  ys: number[]; // finger Y positions in grip-local space
  fingerScales?: number[]; // per-finger radius multiplier (e.g. middle thickest, pinky slim)
  frontOffset: number; // extra forward offset of the finger wrap (for stacked support hand)
  fingerR: number;
  palmY: number; // palm center Y
  palmLen: number;
}

/** Anatomical gloved hand wrapping a (possibly tilted) grip. `grip` is the grip-local group. */
function buildGripHand(g: Gfx, grip: THREE.Group, mats: WeaponMaterials, s: GripWrapSpec, withBackPalm: boolean): void {
  const { hw, hd, side, fingerR: r } = s;

  // Sculpted organic back-of-hand & inner palm wrap tapering smoothly from wrist to knuckle ridge
  const backHand = g.ellipsoid(
    0.0085,
    s.palmLen * 0.52,
    hd * 1.04 + 0.003,
    mats.glove,
    [side * (hw + 0.0095), s.palmY - 0.001, 0.003 - s.frontOffset * 0.2],
    14,
    grip
  );
  backHand.rotation.z = -side * 0.08;

  // Inner synthetic-leather palm pad hugging the grip side
  g.ellipsoid(
    0.0062,
    s.palmLen * 0.5,
    hd * 1.0,
    mats.gloveDark,
    [side * (hw + 0.0042), s.palmY, 0.001 - s.frontOffset * 0.18],
    12,
    grip
  );

  // Subtle anatomical metacarpal tendon ridges across dorsum from wrist to knuckles
  for (let i = 0; i < Math.min(3, s.ys.length); i++) {
    const ty = s.ys[i];
    g.limb(
      [side * (hw + 0.0142), s.palmY - s.palmLen * 0.28, 0.012],
      [side * (hw + 0.0168), ty, -hd * 0.34],
      0.0022,
      0.0028,
      mats.gloveDark,
      7,
      grip
    );
  }

  // Subtle stitched outer palm/thumb-web seam piping
  g.rbox(
    0.0026,
    s.palmLen * 0.82,
    0.0045,
    0.001,
    mats.strap,
    [side * (hw + 0.0092), s.palmY, hd * 0.92],
    grip
  );

  // Thenar (thumb-base) muscular bulge smoothly bridging palm & thumb
  g.ellipsoid(
    0.0115,
    0.0185,
    0.0145,
    mats.glove,
    [side * (hw + 0.0075), s.palmY + s.palmLen * 0.34, 0.005 - s.frontOffset * 0.15],
    12,
    grip
  );

  // Heel of palm / hypothenar pad toward wrist
  g.ellipsoid(
    0.012,
    0.0165,
    0.016,
    mats.glove,
    [side * (hw + 0.0065), s.palmY - s.palmLen * 0.36, 0.012],
    12,
    grip
  );

  if (withBackPalm) {
    // Organic contoured webbing & palm heel wrapping behind the backstrap
    g.ellipsoid(
      hw + 0.0075,
      s.palmLen * 0.48,
      0.0105,
      mats.glove,
      [side * 0.004, s.palmY, hd + 0.006],
      12,
      grip
    );
    // Molded hard carbon/TPR knuckle guard bridge + individual knuckle domes
    g.rbox(0.0052, s.palmLen * 0.56, hd * 1.15, 0.0024, mats.knuckle, [side * (hw + 0.0168), s.palmY + 0.005, -0.005], grip);
    for (let i = 0; i < s.ys.length; i++) {
      g.ellipsoid(0.0038, r * 0.72, r * 0.85, mats.knuckle, [side * (hw + 0.0182), s.ys[i], -hd * 0.42], 8, grip);
    }
  } else {
    // Support hand hard carbon knuckle guard on outer left dorsum
    g.rbox(0.0052, s.palmLen * 0.54, hd * 1.1, 0.0024, mats.knuckle, [side * (hw + 0.0168), s.palmY + 0.003, -0.007], grip);
    for (let i = 0; i < s.ys.length; i++) {
      g.ellipsoid(0.0036, r * 0.7, r * 0.82, mats.knuckle, [side * (hw + 0.018), s.ys[i], -hd * 0.48], 8, grip);
    }
  }

  // Individually angled & sized segmented fingers wrapping the frontstrap
  for (let i = 0; i < s.ys.length; i++) {
    const y = s.ys[i];
    const scale = s.fingerScales ? (s.fingerScales[i] ?? 1.0) : 1.0 - i * 0.055;
    const fr = r * scale;
    const fz = -(hd + fr * 0.96) - s.frontOffset;
    // Slight natural downward rake from knuckle to fingertip
    const rake = -0.0018 * (i + 0.5);
    const pts: V3[] = [
      [side * (hw + fr * 1.0), y, -hd * 0.42],
      [side * (hw + fr * 0.58), y + rake * 0.4, fz + fr * 0.34],
      [side * hw * 0.08, y + rake * 0.8, fz - (i === 0 ? 0.0012 : 0)],
      [-side * hw * 0.66, y + rake, fz + fr * 0.28],
      [-side * (hw + fr * 0.08), y + rake * 1.1, fz + fr * 1.28],
    ];
    g.finger(pts, fr, mats.glove, grip, mats.gloveDark, mats.gloveDark);
  }
}

interface ArmSpec {
  wrist: V3;
  elbow: V3;
  shoulder: V3;
  watch?: boolean;
  cuffLen?: number;
  wristR?: number;
  side: 1 | -1; // +1 = right arm, -1 = left arm
}

/**
 * Two-segment anatomical tactical arm:
 * - Glove gauntlet cuff + Velcro strap + exposed biological wrist skin + optional left-wrist tactical watch
 * - Sculpted tapered muscular forearm (LatheGeometry with 3D cloth fold ridges, rolled cuff & stitched seam)
 * - Seamless elbow joint with organic fabric fold bunching
 * - Upper arm descending/sweeping back toward the shoulder/ribs
 */
function buildArticulatedArm(g: Gfx, mats: WeaponMaterials, spec: ArmSpec): void {
  const { wrist, elbow, shoulder, side } = spec;
  const w = new THREE.Vector3(...wrist);
  const e = new THREE.Vector3(...elbow);
  const s = new THREE.Vector3(...shoulder);

  const fDir = e.clone().sub(w).normalize();
  const wristR = spec.wristR ?? 0.022;
  const cuffLen = spec.cuffLen ?? 0.052;
  const gloveCuffEnd = w.clone().addScaledVector(fDir, cuffLen * 0.72);
  const skinEnd = w.clone().addScaledVector(fDir, cuffLen + 0.012);
  const sleeveStart = w.clone().addScaledVector(fDir, cuffLen + 0.006);

  const gloveCuffEndV3: V3 = [gloveCuffEnd.x, gloveCuffEnd.y, gloveCuffEnd.z];
  const skinEndV3: V3 = [skinEnd.x, skinEnd.y, skinEnd.z];
  const sleeveStartV3: V3 = [sleeveStart.x, sleeveStart.y, sleeveStart.z];

  // 1. Glove wrist + sculpted neoprene/cordura gauntlet cuff with subtle wrist crease folds
  g.latheLimb(
    wrist,
    gloveCuffEndV3,
    [
      [0.0, wristR * 0.94],
      [0.24, wristR * 1.04],
      [0.48, wristR * 1.01], // subtle wrist flex crease
      [0.74, wristR * 1.11],
      [0.92, wristR * 1.14], // rolled gauntlet rim
      [1.0, wristR * 1.06],
    ],
    mats.cuff,
    20,
    [1.1, 0.92],
    undefined,
    { amp: 0.00075, freqY: 5, freqA: 4, twist: side * 1.2, phase: side * 0.6 }
  );

  // Molded Velcro wrist closure strap + matte rubber pull tab
  const velcro = g.onLimb(wrist, gloveCuffEndV3, 0.56);
  g.rbox(0.024, 0.015, 0.0038, 0.0012, mats.strap, [0, 0, wristR * 1.04], velcro);
  g.rbox(0.008, 0.012, 0.0046, 0.001, mats.knuckle, [-side * 0.01, 0, wristR * 1.05], velcro);

  // 1b. Exposed biological wrist skin band between glove gauntlet and rolled/cinched sleeve cuff
  g.latheLimb(
    gloveCuffEndV3,
    skinEndV3,
    [
      [0.0, wristR * 0.98],
      [0.35, wristR * 1.02], // subtle ulnar styloid / wrist bone contour
      [0.7, wristR * 1.06],
      [1.0, wristR * 1.1],
    ],
    mats.skin,
    18,
    [1.08, 0.9]
  );

  // 2. Sculpted organic tapered forearm sleeve (LatheGeometry with rolled cuff, natural taper & 3D diagonal cloth creases)
  g.latheLimb(
    sleeveStartV3,
    elbow,
    [
      [0.0, wristR * 1.14], // inner cuff opening
      [0.025, wristR * 1.38], // rolled cuff lower lip
      [0.055, wristR * 1.48], // gathered rolled cuff peak
      [0.095, wristR * 1.33], // cuff cinch shadow groove
      [0.16, wristR * 1.49], // first cloth gather above cuff
      [0.24, wristR * 1.43], // fabric fold valley
      [0.34, wristR * 1.58], // lower forearm taper
      [0.46, wristR * 1.71], // forearm muscle swell
      [0.58, wristR * 1.8], // peak brachioradialis volume
      [0.69, wristR * 1.72], // mid-sleeve diagonal crease
      [0.81, wristR * 1.85], // bunched sleeve fold near elbow crook
      [0.91, wristR * 1.72],
      [1.0, wristR * 1.63],
    ],
    mats.sleeve,
    24,
    [1.08, 0.94],
    undefined,
    {
      amp: 0.0024,
      freqY: 7,
      freqA: 4,
      twist: side * 2.1,
      phase: side > 0 ? 0.5 : 2.1,
      seamAngle: side > 0 ? -Math.PI * 0.35 : Math.PI * 0.35,
    }
  );

  // Sleeve cuff Velcro tab, rolled cuff gather ring & subtle diagonal forearm fabric crease
  const cuffBand = g.onLimb(sleeveStartV3, elbow, 0.052);
  g.ring(wristR * 1.4, 0.0048, mats.cuff, [0, 0, 0], [Math.PI / 2, 0, 0], cuffBand);
  g.rbox(0.02, 0.013, 0.004, 0.0012, mats.strap, [side * 0.008, 0, wristR * 1.4], cuffBand);
  const foreFold = g.onLimb(sleeveStartV3, elbow, 0.24);
  g.ring(wristR * 1.47, 0.0036, mats.sleeve, [0, 0, 0], [Math.PI / 2 + 0.16, 0, side * 0.14], foreFold);

  // 3. Sculpted elbow joint cap + sleeve-fold crease rings at the bend
  const elbowR = wristR * 1.72;
  g.ellipsoid(elbowR * 1.04, elbowR * 0.98, elbowR * 1.06, mats.sleeve, elbow, 16);
  const foldA = g.onLimb(sleeveStartV3, elbow, 0.88);
  g.ring(wristR * 1.69, 0.0052, mats.sleeve, [0, 0, 0], [Math.PI / 2 + 0.2, 0, side * 0.14], foldA);
  const foldB = g.onLimb(elbow, shoulder, 0.11);
  g.ring(wristR * 1.75, 0.0052, mats.sleeve, [0, 0, 0], [Math.PI / 2 - 0.18, 0, -side * 0.12], foldB);

  // 4. Upper arm descending/sweeping back toward the shoulder/ribs (bicep + deltoid contour + 3D fabric folds)
  g.latheLimb(
    elbow,
    shoulder,
    [
      [0.0, wristR * 1.64],
      [0.12, wristR * 1.86], // sleeve fold above elbow
      [0.24, wristR * 1.78],
      [0.44, wristR * 2.04], // bicep volume
      [0.64, wristR * 2.13],
      [0.84, wristR * 2.27], // deltoid flare
      [1.0, wristR * 2.34],
    ],
    mats.sleeve,
    22,
    [1.05, 0.96],
    undefined,
    {
      amp: 0.0028,
      freqY: 6,
      freqA: 4,
      twist: -side * 1.8,
      phase: side > 0 ? 1.4 : 0.2,
    }
  );

  // Subtle shoulder/bicep Velcro IR patch + glint tab on outer upper arm
  const patchGrp = g.onLimb(elbow, shoulder, 0.52);
  g.rbox(0.004, 0.044, 0.032, 0.0015, mats.cuff, [side * wristR * 2.08, 0, 0.004], patchGrp);
  g.rbox(0.0048, 0.012, 0.014, 0.0008, mats.darkSteel, [side * wristR * 2.1, 0.01, 0.004], patchGrp);

  // 5. Left-wrist tactical matte watch strapped naturally over the exposed wrist skin & cuff edge
  if (spec.watch) {
    const wg = g.onLimb(gloveCuffEndV3, skinEndV3, 0.45);
    const rr = wristR * 1.05;
    // Matte NATO watch strap wrapping the wrist + keeper loops
    g.limb([0, -0.01, 0], [0, 0.01, 0], rr * 1.04, rr * 1.04, mats.strap, 16, wg);
    g.ring(rr * 1.07, 0.0018, mats.darkSteel, [0, 0.0085, 0], [Math.PI / 2, 0, 0], wg);
    g.ring(rr * 1.07, 0.0018, mats.darkSteel, [0, -0.0085, 0], [Math.PI / 2, 0, 0], wg);
    // Ruggedized matte polymer/steel watch housing, protective bezel lugs & raised bezel
    g.rbox(0.032, 0.038, 0.01, 0.003, mats.darkSteel, [0, 0, rr + 0.0025], wg);
    g.rbox(0.027, 0.032, 0.0035, 0.002, mats.knuckle, [0, 0, rr + 0.0072], wg);
    // Corner strap lugs
    for (const lx of [-0.012, 0.012]) {
      for (const ly of [-0.019, 0.019]) {
        g.box(0.0045, 0.006, 0.0065, mats.darkSteel, [lx, ly, rr + 0.001], wg);
      }
    }
    // Recessed tactical green LCD watch face with luminescent dial indices
    g.box(0.021, 0.025, 0.0014, mats.watchFace, [0, 0, rr + 0.0086], wg);
    // Thin anti-reflective sapphire watch crystal over the dial
    const crystal = g.box(0.0212, 0.0252, 0.0002, mats.opticGlass, [0, 0, rr + 0.0096], wg);
    crystal.renderOrder = 2;
    // Subtle luminous 12 o'clock bezel index pip
    g.box(0.0022, 0.0014, 0.0005, mats.tritium, [0, 0.0145, rr + 0.0091], wg);
    // Side tactical pusher buttons
    g.box(0.004, 0.006, 0.005, mats.steel, [0.017, 0.007, rr + 0.0025], wg);
    g.box(0.004, 0.006, 0.005, mats.steel, [0.017, -0.007, rr + 0.0025], wg);
    g.box(0.0035, 0.0055, 0.0045, mats.steel, [-0.017, 0.006, rr + 0.0025], wg);
  }
}

// ---------------------------------------------------------------------------
// Reusable 3D Optic Assembly Builders (hollow lenses + crisp reticles)
// ---------------------------------------------------------------------------

/** Builds a hollow open-ended cylinder with wall thickness so ADS looks cleanly through it. */
function buildHollowTubeZ(
  t: Tracker,
  parent: THREE.Object3D,
  rIn: number,
  rOut: number,
  len: number,
  matOuter: THREE.Material,
  matInner: THREE.Material,
  pos: V3,
  seg = 24
): void {
  const outerGeo = t.geo(new THREE.CylinderGeometry(rOut, rOut, len, seg, 1, true));
  outerGeo.rotateX(Math.PI / 2);
  const outer = new THREE.Mesh(outerGeo, matOuter);
  outer.position.set(pos[0], pos[1], pos[2]);
  outer.receiveShadow = true;
  parent.add(outer);

  const innerGeo = t.geo(new THREE.CylinderGeometry(rIn, rIn, len, seg, 1, true));
  innerGeo.rotateX(Math.PI / 2);
  // Invert winding so inner bore wall faces inward toward the sightline
  innerGeo.scale(-1, 1, 1);
  innerGeo.computeVertexNormals();
  const inner = new THREE.Mesh(innerGeo, matInner);
  inner.position.set(pos[0], pos[1], pos[2]);
  parent.add(inner);

  // Rear bezel ring (+Z face, visible to camera)
  const rearRingGeo = t.geo(new THREE.RingGeometry(rIn, rOut, seg));
  const rearRing = new THREE.Mesh(rearRingGeo, matOuter);
  rearRing.position.set(pos[0], pos[1], pos[2] + len / 2);
  parent.add(rearRing);

  // Front bezel ring (-Z face)
  const frontRingGeo = t.geo(new THREE.RingGeometry(rIn, rOut, seg));
  frontRingGeo.rotateY(Math.PI);
  const frontRing = new THREE.Mesh(frontRingGeo, matOuter);
  frontRing.position.set(pos[0], pos[1], pos[2] - len / 2);
  parent.add(frontRing);
}

/** Builds an EOTech EXPS3-style shrouded holographic sight centered at (0, centerY, centerZ). */
function buildHoloOptic(
  g: Gfx,
  t: Tracker,
  mats: WeaponMaterials,
  parent: THREE.Group,
  railTopY: number,
  centerY: number,
  centerZ: number,
  scale = 1.0
): void {
  const s = scale;
  const baseH = Math.max(0.008, centerY - 0.019 * s - railTopY);
  const baseY = railTopY + baseH * 0.5;

  // QD Picatinny base + side throw lever
  g.rbox(0.032 * s, baseH, 0.072 * s, 0.002 * s, mats.darkSteel, [0, baseY, centerZ], parent);
  g.rbox(0.007 * s, 0.008 * s, 0.022 * s, 0.0018 * s, mats.steel, [-0.0195 * s, baseY, centerZ + 0.016 * s], parent);

  // Forward transverse CR123 battery compartment
  g.cylZ(0.0085 * s, 0.0085 * s, 0.024 * s, mats.alu, [0, baseY + 0.004 * s, centerZ - 0.032 * s], 14, parent).rotation.y =
    Math.PI / 2;
  g.cylZ(0.0068 * s, 0.0068 * s, 0.004 * s, mats.steel, [0.014 * s, baseY + 0.004 * s, centerZ - 0.032 * s], 12, parent).rotation.y =
    Math.PI / 2;

  // Shrouded aluminum protective hood around clear sight window
  const winW = 0.031 * s;
  const winH = 0.028 * s;
  const hoodDepth = 0.064 * s;
  const wallT = 0.0052 * s;
  g.rbox(winW + wallT * 2.2, wallT * 1.15, hoodDepth, 0.0022 * s, mats.darkSteel, [0, centerY + winH * 0.5 + wallT * 0.55, centerZ], parent);
  g.rbox(winW + wallT * 2.2, wallT * 1.15, hoodDepth, 0.0022 * s, mats.darkSteel, [0, centerY - winH * 0.5 - wallT * 0.55, centerZ], parent);
  g.rbox(wallT, winH + wallT * 1.6, hoodDepth, 0.0018 * s, mats.darkSteel, [-(winW * 0.5 + wallT * 0.55), centerY, centerZ], parent);
  g.rbox(wallT, winH + wallT * 1.6, hoodDepth, 0.0018 * s, mats.darkSteel, [winW * 0.5 + wallT * 0.55, centerY, centerZ], parent);

  // Outer EXPS3 protective roll-bar shroud lip
  g.rbox(winW + wallT * 2.8, 0.003 * s, hoodDepth * 0.86, 0.0012 * s, mats.alu, [0, centerY + winH * 0.5 + wallT * 1.25, centerZ], parent);
  // Side brightness buttons (left) & windage/elevation dials (right)
  g.rbox(0.0028 * s, 0.005 * s, 0.006 * s, 0.0008 * s, mats.polymerGrip, [-(winW * 0.5 + wallT * 1.15), centerY - 0.004 * s, centerZ + 0.012 * s], parent);
  g.rbox(0.0028 * s, 0.005 * s, 0.006 * s, 0.0008 * s, mats.polymerGrip, [-(winW * 0.5 + wallT * 1.15), centerY - 0.004 * s, centerZ + 0.021 * s], parent);
  g.cylZ(0.0038 * s, 0.0038 * s, 0.005 * s, mats.steel, [winW * 0.5 + wallT * 1.1, centerY, centerZ + 0.012 * s], 10, parent).rotation.y =
    Math.PI / 2;

  // Anti-reflective tinted front & rear window panes
  const glassGeo = t.geo(new THREE.PlaneGeometry(winW * 0.96, winH * 0.94));
  const rearGlass = new THREE.Mesh(glassGeo, mats.opticGlass);
  rearGlass.position.set(0, centerY, centerZ + hoodDepth * 0.44);
  rearGlass.renderOrder = 2;
  parent.add(rearGlass);
  const frontGlass = new THREE.Mesh(glassGeo, mats.opticGlass);
  frontGlass.position.set(0, centerY, centerZ - hoodDepth * 0.44);
  frontGlass.renderOrder = 2;
  parent.add(frontGlass);

  // Crisp 65-MOA segmented ring + 1-MOA center dot reticle (512x512 alpha plane)
  const retSize = 0.0235 * s;
  const retMesh = new THREE.Mesh(t.geo(new THREE.PlaneGeometry(retSize, retSize)), mats.holoReticle);
  retMesh.position.set(0, centerY, centerZ);
  retMesh.renderOrder = 4;
  parent.add(retMesh);
}

/** Builds a detailed tactical 3x LPVO scope (30mm tube, turrets, throw lever, cantilever mount). */
function buildScopeOptic(
  g: Gfx,
  t: Tracker,
  mats: WeaponMaterials,
  parent: THREE.Group,
  railTopY: number,
  centerY: number,
  centerZ: number,
  scale = 1.0
): void {
  const s = scale;
  const rTube = 0.015 * s; // 30mm main tube
  const rObj = 0.0185 * s;
  const rOcu = 0.0195 * s;
  const mountH = Math.max(0.012, centerY - rTube - railTopY);
  const baseY = railTopY + 0.004 * s;

  // Cantilever Picatinny mount base & dual scope rings
  g.rbox(0.024 * s, 0.008 * s, 0.112 * s, 0.002 * s, mats.alu, [0, baseY, centerZ + 0.005 * s], parent);
  for (const rz of [centerZ + 0.036 * s, centerZ - 0.032 * s]) {
    g.rbox(0.018 * s, mountH + 0.006 * s, 0.016 * s, 0.002 * s, mats.alu, [0, railTopY + (mountH + 0.006 * s) * 0.5, rz], parent);
    g.cylZ(rTube + 0.0042 * s, rTube + 0.0042 * s, 0.017 * s, mats.darkSteel, [0, centerY, rz], 18, parent);
    // Ring cap hex screws
    g.box(0.004 * s, 0.004 * s, 0.005 * s, mats.steel, [-(rTube + 0.0048 * s), centerY + 0.004 * s, rz], parent);
    g.box(0.004 * s, 0.004 * s, 0.005 * s, mats.steel, [rTube + 0.0048 * s, centerY + 0.004 * s, rz], parent);
  }

  // Main 30mm tube + saddle block
  g.cylZ(rTube, rTube, 0.155 * s, mats.darkSteel, [0, centerY, centerZ - 0.006 * s], 20, parent);
  g.rbox(0.034 * s, 0.034 * s, 0.032 * s, 0.004 * s, mats.darkSteel, [0, centerY, centerZ + 0.002 * s], parent);

  // Tactical elevation (top), windage (right), and illumination (left) turrets
  const elev = g.cylZ(0.0085 * s, 0.0085 * s, 0.018 * s, mats.alu, [0, centerY + rTube + 0.009 * s, centerZ + 0.002 * s], 16, parent);
  elev.rotation.x = Math.PI / 2;
  const elevCap = g.cylZ(0.0092 * s, 0.0092 * s, 0.004 * s, mats.steel, [0, centerY + rTube + 0.018 * s, centerZ + 0.002 * s], 16, parent);
  elevCap.rotation.x = Math.PI / 2;

  const wind = g.cylZ(0.008 * s, 0.008 * s, 0.015 * s, mats.alu, [rTube + 0.008 * s, centerY, centerZ + 0.002 * s], 16, parent);
  wind.rotation.y = Math.PI / 2;

  const illum = g.cylZ(0.0085 * s, 0.0085 * s, 0.013 * s, mats.alu, [-(rTube + 0.007 * s), centerY, centerZ + 0.002 * s], 16, parent);
  illum.rotation.y = Math.PI / 2;

  // Forward tapered bell + objective housing
  g.cylZ(rObj, rTube, 0.022 * s, mats.darkSteel, [0, centerY, centerZ - 0.094 * s], 20, parent);
  g.cylZ(rObj, rObj, 0.036 * s, mats.darkSteel, [0, centerY, centerZ - 0.122 * s], 20, parent);
  g.discFront(rObj * 0.86, mats.scopeLens, [0, centerY, centerZ - 0.1402 * s], parent);

  // Rear magnification ring + protruding tactical throw lever
  g.cylZ(rOcu * 0.94, rOcu * 0.94, 0.018 * s, mats.aluLight, [0, centerY, centerZ + 0.068 * s], 20, parent);
  const lever = g.rbox(0.005 * s, 0.018 * s, 0.006 * s, 0.0012 * s, mats.steel, [-0.014 * s, centerY + rOcu * 1.1, centerZ + 0.068 * s], parent);
  lever.rotation.z = 0.55;

  // Ocular bell + rubber diopter eyepiece
  g.cylZ(rOcu, rOcu, 0.032 * s, mats.darkSteel, [0, centerY, centerZ + 0.092 * s], 20, parent);
  g.cylZ(rOcu * 1.04, rOcu * 1.04, 0.008 * s, mats.polymerGrip, [0, centerY, centerZ + 0.108 * s], 20, parent);

  // Rear ocular tinted lens facing camera (+Z)
  const ocuLens = new THREE.Mesh(t.geo(new THREE.CircleGeometry(rOcu * 0.82, 20)), mats.scopeLens);
  ocuLens.position.set(0, centerY, centerZ + 0.1125 * s);
  parent.add(ocuLens);
}

// ---------------------------------------------------------------------------
// G19 Gen5 pistol
// ---------------------------------------------------------------------------

export interface PistolVariantMeshes {
  m1911: THREE.Group;
  deagle: THREE.Group;
  suppressor: THREE.Group;
  extendedMag: THREE.Group;
  rarityAccentMat: THREE.MeshPhysicalMaterial;
}

export interface PistolParts {
  anchors: WeaponAnchors;
  trigger: THREE.Mesh;
  triggerBaseZ: number;
  slideTravel: number;
  slideStopMesh: THREE.Mesh;
  optics: Record<OpticType, THREE.Group>;
  adsOffsets: Record<OpticType, THREE.Vector3>;
  variants?: PistolVariantMeshes;
}

export function buildPistol(
  root: THREE.Group,
  slide: THREE.Group,
  mag: THREE.Group,
  mats: WeaponMaterials,
  t: Tracker
): PistolParts {
  const g = new Gfx(t, root);

  // Frame / dust cover with rail slots
  g.rbox(0.0262, 0.022, 0.16, 0.003, mats.polymer, [0, -0.005, -0.035]);
  g.box(0.0268, 0.0035, 0.004, mats.black, [0, -0.0125, -0.085]);
  g.box(0.0268, 0.0035, 0.004, mats.black, [0, -0.0125, -0.1]);
  // Slide stop lever (left) – lights up the "lock open" look when the slide is back
  const slideStopMesh = g.rbox(0.0032, 0.006, 0.026, 0.001, mats.steel, [-0.0146, 0.0075, -0.012]);
  // Takedown lever
  g.rbox(0.003, 0.006, 0.014, 0.001, mats.steel, [-0.0143, 0.0048, -0.052]);

  // Trigger guard + trigger
  g.rbox(0.0105, 0.0045, 0.064, 0.0015, mats.polymer, [0, -0.0388, -0.03]);
  g.rbox(0.0105, 0.026, 0.0048, 0.0015, mats.polymer, [0, -0.0285, -0.0615]);
  const triggerBaseZ = -0.0175;
  const trigger = g.rbox(0.0055, 0.021, 0.007, 0.0015, mats.steel, [0, -0.0235, triggerBaseZ]);
  trigger.rotation.x = 0.3;
  g.rbox(0.0022, 0.012, 0.004, 0.0008, mats.black, [0, -0.0195, triggerBaseZ - 0.002]).rotation.x = 0.3;

  // Grip (rakes rearward toward the bottom)
  const grip = new THREE.Group();
  grip.position.set(0, -0.014, 0.022);
  grip.rotation.x = -0.36;
  root.add(grip);
  g.rbox(0.0265, 0.098, 0.04, 0.004, mats.polymer, [0, -0.049, 0], grip);
  // stippled side panels (slightly proud, no coplanar faces)
  g.rbox(0.0273, 0.058, 0.03, 0.002, mats.polymerGrip, [0, -0.052, 0.0015], grip);
  // magwell flare + rear backstrap
  g.rbox(0.0285, 0.006, 0.0455, 0.002, mats.polymer, [0, -0.0975, 0.0005], grip);
  g.rbox(0.0245, 0.05, 0.007, 0.003, mats.polymerGrip, [0, -0.03, 0.0225], grip);
  g.box(0.002, 0.007, 0.0015, mats.black, [0.0136, -0.0035, -0.0115], grip); // gen5 sidepanel marker

  // Magazine (in grip-local space so it drops along the grip axis)
  g.rbox(0.0215, 0.103, 0.0335, 0.002, mats.darkSteel, [0, -0.0565, 0], mag);
  g.rbox(0.0288, 0.008, 0.0448, 0.0025, mats.polymerGrip, [0, -0.1075, 0.001], mag);
  g.box(0.0222, 0.0035, 0.0015, mats.tritium, [0, -0.095, -0.0171], mag).visible = false;
  grip.add(mag);

  // --- Slide (reciprocating) ---
  const slideTravel = 0.034;
  g.rbox(0.0265, 0.0315, 0.174, 0.0035, mats.slide, [0, 0.0218, -0.043], slide);
  // flat top rib (beveled look)
  g.rbox(0.0148, 0.002, 0.168, 0.0008, mats.steel, [0, 0.0375, -0.043], slide);
  // Rear + front cocking serrations on both sides
  const serr: V3[] = [];
  for (let i = 0; i < 6; i++) {
    serr.push([-0.0134, 0.0218, 0.014 + i * 0.0045]);
    serr.push([0.0134, 0.0218, 0.014 + i * 0.0045]);
  }
  for (let i = 0; i < 5; i++) {
    serr.push([-0.0134, 0.0218, -0.116 + i * 0.0045]);
    serr.push([0.0134, 0.0218, -0.116 + i * 0.0045]);
  }
  g.inst(0.0008, 0.019, 0.0017, mats.black, serr, slide);
  // Ejection port (right) + machined steel chamber/barrel hood highlight
  const pistolMachinedSteel = t.mat(
    new THREE.MeshPhysicalMaterial({
      color: 0x8a94a2,
      roughness: 0.2,
      metalness: 0.94,
      clearcoat: 0.26,
      clearcoatRoughness: 0.28,
      envMapIntensity: 1.32,
    })
  );
  g.box(0.0008, 0.0125, 0.038, mats.black, [0.0134, 0.0262, -0.02], slide);
  g.box(0.0008, 0.003, 0.014, mats.steel, [0.0138, 0.0215, -0.012], slide); // extractor
  // Subtle machined chamfer sheen along ejection port upper/lower lips
  g.box(0.0006, 0.001, 0.038, pistolMachinedSteel, [0.0135, 0.0327, -0.02], slide);
  g.box(0.0006, 0.0009, 0.038, pistolMachinedSteel, [0.0135, 0.0198, -0.02], slide);
  // Stationary machined steel barrel hood & chamber block (gleams inside port as slide cycles)
  g.rbox(0.0145, 0.0092, 0.032, 0.0012, pistolMachinedSteel, [0.0066, 0.0282, -0.023]);
  // Crisp slide top-edge bevel sheen strips
  g.box(0.0009, 0.0011, 0.166, pistolMachinedSteel, [-0.0112, 0.0372, -0.043], slide);
  g.box(0.0009, 0.0011, 0.166, pistolMachinedSteel, [0.0112, 0.0372, -0.043], slide);
  // Front slide beveling
  g.rbox(0.0235, 0.026, 0.006, 0.003, mats.slide, [0, 0.0205, -0.1295], slide);
  root.add(slide);

  // --- Toggleable Pistol Optics (iron & red_dot on slide; holo & scope on frame rail bridge) ---
  const ironOptic = new THREE.Group();
  ironOptic.name = 'PistolOpticIron';
  // Crisp tritium 3-dot pistol sights (level at y = 0.0428)
  g.rbox(0.0235, 0.0038, 0.011, 0.0008, mats.darkSteel, [0, 0.0394, 0.034], ironOptic);
  g.box(0.0056, 0.0062, 0.0095, mats.darkSteel, [-0.0068, 0.0426, 0.034], ironOptic);
  g.box(0.0056, 0.0062, 0.0095, mats.darkSteel, [0.0068, 0.0426, 0.034], ironOptic);
  g.box(0.0022, 0.0022, 0.0008, mats.tritium, [-0.0068, 0.0428, 0.0391], ironOptic);
  g.box(0.0022, 0.0022, 0.0008, mats.tritium, [0.0068, 0.0428, 0.0391], ironOptic);
  g.box(0.0034, 0.0076, 0.008, mats.darkSteel, [0, 0.0414, -0.123], ironOptic);
  g.box(0.0022, 0.0022, 0.0008, mats.tritium, [0, 0.0428, -0.1189], ironOptic);
  slide.add(ironOptic);

  const redDotOptic = new THREE.Group();
  redDotOptic.name = 'PistolOpticRedDot';
  // Compact Trijicon RMR-style slide-mounted reflex sight (window centered at y = 0.0532, z = 0.008)
  const rmrZ = 0.008;
  const rmrY = 0.0532;
  g.rbox(0.0255, 0.0032, 0.042, 0.0008, mats.alu, [0, 0.0396, rmrZ], redDotOptic); // MOS adapter plate
  g.rbox(0.0268, 0.0052, 0.04, 0.0014, mats.darkSteel, [0, 0.0432, rmrZ], redDotOptic); // RMR base housing
  // RMR "owl-ear" protective window frame
  g.rbox(0.0036, 0.0175, 0.024, 0.001, mats.darkSteel, [-0.0118, rmrY, rmrZ - 0.004], redDotOptic);
  g.rbox(0.0036, 0.0175, 0.024, 0.001, mats.darkSteel, [0.0118, rmrY, rmrZ - 0.004], redDotOptic);
  g.rbox(0.0272, 0.0034, 0.024, 0.001, mats.darkSteel, [0, rmrY + 0.0094, rmrZ - 0.004], redDotOptic);
  // Subtle rear emitter housing + side brightness buttons
  g.rbox(0.006, 0.004, 0.007, 0.0008, mats.steel, [0, 0.0458, rmrZ + 0.013], redDotOptic);
  g.box(0.0016, 0.003, 0.005, mats.polymerGrip, [-0.0138, 0.0434, rmrZ + 0.006], redDotOptic);
  g.box(0.0016, 0.003, 0.005, mats.polymerGrip, [0.0138, 0.0434, rmrZ + 0.006], redDotOptic);
  // Anti-reflective tinted lens + crisp 2-MOA red dot reticle
  const rmrGlass = new THREE.Mesh(t.geo(new THREE.PlaneGeometry(0.0205, 0.0155)), mats.opticGlass);
  rmrGlass.position.set(0, rmrY, rmrZ - 0.011);
  rmrGlass.renderOrder = 2;
  redDotOptic.add(rmrGlass);
  const rmrDot = new THREE.Mesh(t.geo(new THREE.PlaneGeometry(0.015, 0.015)), mats.redDotReticle);
  rmrDot.position.set(0, rmrY, rmrZ - 0.004);
  rmrDot.renderOrder = 4;
  redDotOptic.add(rmrDot);
  slide.add(redDotOptic);

  // Helper: sleek frame-mounted pistol optic bridge clearing the reciprocating slide
  const addPistolRailBridge = (parent: THREE.Group, railZ: number, railLen: number): void => {
    // Under-rail clamp block
    g.rbox(0.032, 0.008, 0.032, 0.0015, mats.alu, [0, -0.011, -0.088], parent);
    // Left & right side bridge arms clearing slide width (x = +-0.0168)
    g.rbox(0.0036, 0.056, 0.018, 0.001, mats.alu, [-0.0168, 0.016, -0.082], parent);
    g.rbox(0.0036, 0.056, 0.018, 0.001, mats.alu, [0.0168, 0.016, -0.082], parent);
    // Top Picatinny rail spanning above slide (top at y = 0.0462)
    g.rbox(0.022, 0.0045, railLen, 0.001, mats.alu, [0, 0.0435, railZ], parent);
    const bridgeTeeth: V3[] = [];
    const startZ = railZ + railLen * 0.44;
    const endZ = railZ - railLen * 0.44;
    for (let z = startZ; z >= endZ; z -= 0.01) {
      bridgeTeeth.push([0, 0.0462, z]);
    }
    g.inst(0.0215, 0.0024, 0.0042, mats.aluLight, bridgeTeeth, parent);
  };

  const holoOptic = new THREE.Group();
  holoOptic.name = 'PistolOpticHolo';
  addPistolRailBridge(holoOptic, -0.048, 0.095);
  buildHoloOptic(g, t, mats, holoOptic, 0.0472, 0.072, -0.045, 0.84);
  root.add(holoOptic);

  const scopeOptic = new THREE.Group();
  scopeOptic.name = 'PistolOpticScope';
  addPistolRailBridge(scopeOptic, -0.045, 0.11);
  buildScopeOptic(g, t, mats, scopeOptic, 0.0472, 0.069, -0.042, 0.72);
  root.add(scopeOptic);

  const optics: Record<OpticType, THREE.Group> = {
    iron: ironOptic,
    red_dot: redDotOptic,
    holo: holoOptic,
    scope: scopeOptic,
  };
  const adsOffsets: Record<OpticType, THREE.Vector3> = {
    iron: new THREE.Vector3(0, -0.0428, -0.30),
    red_dot: new THREE.Vector3(0, -0.0532, -0.265),
    holo: new THREE.Vector3(0, -0.072, -0.225),
    scope: new THREE.Vector3(0, -0.069, -0.175),
  };

  // Barrel tip + threaded barrel protector
  g.cylZ(0.0062, 0.0062, 0.026, mats.darkSteel, [0, 0.0185, -0.139], 14);
  g.cylZ(0.0085, 0.0085, 0.022, mats.steel, [0, 0.0185, -0.1415], 14);
  g.discFront(0.0045, mats.black, [0, 0.0185, -0.1531]);

  // X300-style weapon light
  g.rbox(0.03, 0.024, 0.082, 0.004, mats.darkSteel, [0, -0.0275, -0.109]);
  g.cylZ(0.0125, 0.0125, 0.012, mats.steel, [0, -0.0265, -0.1445], 16);
  g.discFront(0.0105, mats.lens, [0, -0.0265, -0.1507]);
  g.rbox(0.004, 0.01, 0.014, 0.0015, mats.steel, [0.0158, -0.022, -0.1], root);
  g.rbox(0.0262, 0.003, 0.014, 0.001, mats.black, [0, -0.0165, -0.085]);

  // --- Anatomical Two-Handed Thumbs-Forward Pistol Grip ---
  // Right (strong) hand: middle, ring, pinky wrapping frontstrap
  buildGripHand(
    g,
    grip,
    mats,
    {
      hw: 0.0133,
      hd: 0.02,
      side: 1,
      ys: [-0.032, -0.049, -0.0655],
      fingerScales: [1.02, 0.96, 0.86],
      frontOffset: 0,
      fingerR: 0.0084,
      palmY: -0.042,
      palmLen: 0.072,
    },
    true
  );
  // Right index (trigger) finger cleanly articulated onto trigger
  g.finger(
    [
      [0.0222, -0.0085, 0.026],
      [0.0212, -0.007, 0.004],
      [0.0155, -0.0162, -0.004],
      [0.0042, -0.0232, -0.0082],
    ],
    0.0071,
    mats.glove,
    undefined,
    mats.gloveDark,
    mats.gloveDark
  );
  // Right thumb resting high & forward over support thumb base
  g.finger(
    [
      [0.0185, -0.008, 0.036],
      [0.0228, 0.0032, 0.012],
      [0.0226, 0.0048, -0.014],
      [0.0214, 0.0046, -0.04],
    ],
    0.0078,
    mats.glove,
    undefined,
    mats.gloveDark,
    mats.gloveDark
  );

  // Left (support) hand: 4 fingers stacked snugly over right fingers (index tucked under trigger guard)
  buildGripHand(
    g,
    grip,
    mats,
    {
      hw: 0.0133,
      hd: 0.02,
      side: -1,
      ys: [-0.028, -0.0445, -0.0605, -0.0755],
      fingerScales: [0.96, 1.0, 0.94, 0.82],
      frontOffset: 0.0168,
      fingerR: 0.0082,
      palmY: -0.049,
      palmLen: 0.066,
    },
    false
  );
  // Left support thumb extended thumbs-forward along left frame/dust cover
  g.finger(
    [
      [-0.0185, -0.0105, 0.019],
      [-0.0216, -0.0032, -0.011],
      [-0.0222, 0.0006, -0.044],
      [-0.0212, 0.0004, -0.071],
    ],
    0.008,
    mats.glove,
    undefined,
    mats.gloveDark,
    mats.gloveDark
  );

  // Two-segment articulated bent arms (forearm -> sculpted elbow -> upper arm to shoulder)
  buildArticulatedArm(g, mats, {
    wrist: [0.014, -0.085, 0.08],
    elbow: [0.168, -0.195, 0.255],
    shoulder: [0.225, -0.055, 0.48],
    cuffLen: 0.052,
    wristR: 0.022,
    side: 1,
  });
  buildArticulatedArm(g, mats, {
    wrist: [-0.021, -0.087, 0.071],
    elbow: [-0.185, -0.195, 0.235],
    shoulder: [-0.24, -0.055, 0.46],
    cuffLen: 0.052,
    wristR: 0.022,
    watch: true,
    side: -1,
  });

  // Procedural pistol variant & attachment meshes (toggleable via Gunsmith loadout)
  const rarityAccentMat = t.mat(
    new THREE.MeshPhysicalMaterial({
      color: 0xc9a24b,
      metalness: 0.9,
      roughness: 0.24,
      clearcoat: 0.3,
    })
  );
  const walnutMat = t.mat(
    new THREE.MeshStandardMaterial({
      color: 0x4b2c1a,
      roughness: 0.68,
      metalness: 0.05,
    })
  );
  const chromeMat = t.mat(
    new THREE.MeshPhysicalMaterial({
      color: 0xd4dae2,
      metalness: 0.92,
      roughness: 0.2,
    })
  );

  // M1911 walnut grip panels + brushed stainless slide accent + beavertail
  const m1911Group = new THREE.Group();
  m1911Group.visible = false;
  const g1911 = new Gfx(t, m1911Group);
  const m1911Grip = g1911.rbox(0.0305, 0.068, 0.036, 0.002, walnutMat, [0, -0.054, 0.017]);
  m1911Grip.rotation.x = 0.24;
  g1911.rbox(0.0272, 0.012, 0.148, 0.002, chromeMat, [0, 0.022, -0.042]);
  g1911.rbox(0.016, 0.011, 0.022, 0.002, chromeMat, [0, 0.004, 0.048]);
  root.add(m1911Group);

  // Desert Eagle heavy magnum barrel shroud + ported top rib
  const deagleGroup = new THREE.Group();
  deagleGroup.visible = false;
  const gDeagle = new Gfx(t, deagleGroup);
  gDeagle.rbox(0.032, 0.036, 0.195, 0.003, rarityAccentMat, [0, 0.018, -0.072]);
  gDeagle.rbox(0.022, 0.008, 0.185, 0.0015, mats.darkSteel, [0, 0.038, -0.072]);
  gDeagle.box(0.028, 0.02, 0.032, mats.black, [0, 0.016, -0.172]);
  root.add(deagleGroup);

  // Toggleable QD pistol suppressor
  const pistolSuppressor = new THREE.Group();
  pistolSuppressor.visible = false;
  const gPSup = new Gfx(t, pistolSuppressor);
  gPSup.cylZ(0.0145, 0.0145, 0.145, mats.darkSteel, [0, 0.0185, -0.225], 18);
  gPSup.cylZ(0.0155, 0.0155, 0.014, mats.alu, [0, 0.0185, -0.158], 18);
  root.add(pistolSuppressor);

  // Toggleable extended magazine sleeve attached to mag group
  const pistolExtMag = new THREE.Group();
  pistolExtMag.visible = false;
  const gPExt = new Gfx(t, pistolExtMag);
  const pExtBody = gPExt.rbox(0.0225, 0.052, 0.031, 0.0025, mats.polymer, [0, -0.125, 0.036]);
  pExtBody.rotation.x = 0.24;
  const pExtBase = gPExt.rbox(0.025, 0.01, 0.035, 0.002, mats.darkSteel, [0, -0.151, 0.042]);
  pExtBase.rotation.x = 0.24;
  mag.add(pistolExtMag);

  // Anchors
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.0185, -0.154);
  const ejection = new THREE.Object3D();
  ejection.position.set(0.016, 0.0265, -0.02);
  const light = new THREE.Object3D();
  light.position.set(0, -0.0265, -0.153);
  const laser = new THREE.Object3D();
  laser.position.set(0.011, -0.0345, -0.151);
  root.add(muzzle, ejection, light, laser);

  return {
    anchors: { muzzle, ejection, light, laser },
    trigger,
    triggerBaseZ,
    slideTravel,
    slideStopMesh,
    optics,
    adsOffsets,
    variants: {
      m1911: m1911Group,
      deagle: deagleGroup,
      suppressor: pistolSuppressor,
      extendedMag: pistolExtMag,
      rarityAccentMat,
    },
  };
}

// ---------------------------------------------------------------------------
// MK18 CQB carbine
// ---------------------------------------------------------------------------

export interface CarbineVariantMeshes {
  ak74: THREE.Group;
  ak74Mag: THREE.Group;
  aug: THREE.Group;
  scar: THREE.Group;
  sniper: THREE.Group;
  barrettBrake: THREE.Group;
  suppressor: THREE.Group;
  extendedMag: THREE.Group;
  rarityAccentMat: THREE.MeshPhysicalMaterial;
}

export interface CarbineParts {
  anchors: WeaponAnchors;
  trigger: THREE.Mesh;
  triggerBaseZ: number;
  boltTravel: number;
  chargingHandle: THREE.Group;
  selector: THREE.Group;
  boltCatch: THREE.Mesh;
  optics: Record<OpticType, THREE.Group>;
  adsOffsets: Record<OpticType, THREE.Vector3>;
  variants?: CarbineVariantMeshes;
}

export function buildCarbine(
  root: THREE.Group,
  bolt: THREE.Group,
  mag: THREE.Group,
  mats: WeaponMaterials,
  t: Tracker
): CarbineParts {
  const g = new Gfx(t, root);
  const AX = 0.015; // bore axis height

  // Upper receiver (monolithic rail) + lower receiver + magwell
  g.rbox(0.036, 0.04, 0.215, 0.004, mats.alu, [0, 0.016, -0.04]);
  g.rbox(0.034, 0.03, 0.16, 0.004, mats.alu, [0, -0.019, -0.0075]);
  g.rbox(0.0355, 0.042, 0.06, 0.004, mats.alu, [0, -0.04, -0.044]);
  // Rail base + picatinny teeth + crisp machined rail edge sheen
  const carbineMachinedSteel = t.mat(
    new THREE.MeshPhysicalMaterial({
      color: 0x8a94a2,
      roughness: 0.2,
      metalness: 0.94,
      clearcoat: 0.26,
      clearcoatRoughness: 0.28,
      envMapIntensity: 1.32,
    })
  );
  g.rbox(0.016, 0.0045, 0.465, 0.001, mats.alu, [0, 0.0385, -0.1675]);
  const teeth: V3[] = [];
  for (let z = 0.06; z > -0.4; z -= 0.01) teeth.push([0, 0.041, z]);
  g.inst(0.0215, 0.003, 0.0045, mats.aluLight, teeth);
  // Crisp chamfered side sheen along the monolithic top Picatinny rail
  g.box(0.0008, 0.0011, 0.46, carbineMachinedSteel, [-0.0108, 0.0418, -0.1675]);
  g.box(0.0008, 0.0011, 0.46, carbineMachinedSteel, [0.0108, 0.0418, -0.1675]);

  // Ejection port, machined port rim, open dust cover, brass deflector, forward assist
  g.box(0.0006, 0.016, 0.045, mats.black, [0.0183, 0.017, -0.045]);
  g.box(0.0006, 0.0011, 0.046, carbineMachinedSteel, [0.0184, 0.0252, -0.045]); // upper port bevel
  g.box(0.0006, 0.001, 0.046, carbineMachinedSteel, [0.0184, 0.0088, -0.045]); // lower port bevel
  g.rbox(0.007, 0.011, 0.012, 0.002, mats.alu, [0.0195, 0.019, -0.0125]);
  // Subtle brass-kissed forward face on the shell deflector
  g.box(0.0048, 0.0078, 0.0008, mats.fde, [0.0204, 0.019, -0.0187]);
  g.cylZ(0.0055, 0.0055, 0.022, mats.darkSteel, [0.0225, 0.0, -0.001], 10);
  // Bolt carrier visible in port (reciprocates) with machined steel carrier facet & gas vents
  const boltTravel = 0.03;
  g.box(0.0008, 0.0115, 0.036, carbineMachinedSteel, [0.0187, 0.017, -0.049], bolt);
  g.box(0.0008, 0.0085, 0.02, mats.steel, [0.0189, 0.017, -0.057], bolt);
  g.box(0.0008, 0.0035, 0.008, mats.fde, [0.0191, 0.0145, -0.062], bolt);
  root.add(bolt);

  // Charging handle (pulled on empty reload)
  const chargingHandle = new THREE.Group();
  g.rbox(0.014, 0.01, 0.026, 0.002, mats.darkSteel, [0, 0.0305, 0.081], chargingHandle);
  g.rbox(0.006, 0.01, 0.022, 0.002, mats.darkSteel, [-0.0115, 0.0305, 0.092], chargingHandle);
  g.rbox(0.006, 0.01, 0.022, 0.002, mats.darkSteel, [0.0115, 0.0305, 0.092], chargingHandle);
  g.rbox(0.03, 0.006, 0.01, 0.002, mats.darkSteel, [0, 0.0305, 0.104], chargingHandle);
  root.add(chargingHandle);

  // Buffer tube + collapsed stock
  g.cylZ(0.0148, 0.0148, 0.065, mats.darkSteel, [0, 0.01, 0.1], 16);
  g.rbox(0.042, 0.062, 0.125, 0.008, mats.polymer, [0, 0.003, 0.1725]);
  g.rbox(0.043, 0.07, 0.014, 0.004, mats.polymerGrip, [0, 0.0, 0.2395]);
  g.rbox(0.012, 0.008, 0.02, 0.002, mats.darkSteel, [0, -0.033, 0.12]); // sling loop
  g.rbox(0.016, 0.012, 0.02, 0.003, mats.darkSteel, [0, -0.026, 0.1]); // adjust latch

  // Pistol grip
  const grip = new THREE.Group();
  grip.position.set(0, -0.03, 0.05);
  grip.rotation.x = -0.44;
  root.add(grip);
  g.rbox(0.029, 0.098, 0.037, 0.005, mats.polymer, [0, -0.049, 0], grip);
  g.rbox(0.0298, 0.06, 0.028, 0.003, mats.polymerGrip, [0, -0.052, 0.001], grip);
  g.rbox(0.026, 0.02, 0.008, 0.003, mats.polymer, [0, -0.01, 0.021], grip); // backstrap

  // Trigger + guard
  g.rbox(0.006, 0.004, 0.05, 0.0015, mats.alu, [0, -0.0455, 0.0125]);
  g.rbox(0.006, 0.014, 0.006, 0.0015, mats.alu, [0, -0.0385, -0.012]);
  const triggerBaseZ = 0.008;
  const trigger = g.rbox(0.005, 0.02, 0.006, 0.0015, mats.steel, [0, -0.0275, triggerBaseZ]);
  trigger.rotation.x = 0.3;

  // Mag release, bolt catch, selector
  g.rbox(0.004, 0.012, 0.012, 0.0015, mats.steel, [0.019, -0.03, -0.018]);
  const boltCatch = g.rbox(0.003, 0.012, 0.018, 0.001, mats.steel, [-0.0176, -0.012, -0.03]);
  const selector = new THREE.Group();
  selector.position.set(-0.0182, -0.017, 0.032);
  g.rbox(0.0035, 0.005, 0.022, 0.001, mats.steel, [-0.0005, 0, 0.011], selector);
  g.cylZ(0.004, 0.004, 0.002, mats.darkSteel, [0, 0, 0], 10, selector).rotation.y = Math.PI / 2;
  root.add(selector);

  // Magazine (curved 30rd polymer)
  g.rbox(0.0235, 0.062, 0.0345, 0.002, mats.polymerGrip, [0, -0.05, -0.044], mag);
  const seg2 = g.rbox(0.0235, 0.052, 0.0345, 0.002, mats.polymerGrip, [0, -0.1, -0.052], mag);
  seg2.rotation.x = 0.14;
  const seg3 = g.rbox(0.0235, 0.04, 0.0345, 0.002, mats.polymerGrip, [0, -0.141, -0.066], mag);
  seg3.rotation.x = 0.28;
  const base = g.rbox(0.026, 0.007, 0.04, 0.0025, mats.polymer, [0, -0.164, -0.075], mag);
  base.rotation.x = 0.28;
  const ribs: V3[] = [];
  for (let i = 0; i < 4; i++) ribs.push([0, -0.058 - i * 0.012, -0.0617 - i * 0.0011]);
  g.inst(0.0243, 0.0022, 0.0012, mats.black, ribs, mag);
  root.add(mag);

  // Free-float octagonal handguard with M-LOK slots
  const hgGeo = t.geo(new THREE.CylinderGeometry(0.0265, 0.0265, 0.26, 8));
  hgGeo.rotateY(Math.PI / 8);
  hgGeo.rotateX(Math.PI / 2);
  const hg = new THREE.Mesh(hgGeo, mats.alu);
  hg.position.set(0, AX, -0.27);
  hg.receiveShadow = true;
  root.add(hg);
  g.cylZ(0.0235, 0.0235, 0.012, mats.darkSteel, [0, AX, -0.144], 16); // barrel nut
  g.cylZ(0.0235, 0.0235, 0.006, mats.darkSteel, [0, AX, -0.4], 16); // end cap
  const slots: V3[] = [];
  for (let i = 0; i < 5; i++) {
    const z = -0.19 - i * 0.045;
    slots.push([0.0247, AX, z], [-0.0247, AX, z]);
    slots.push([0.0, AX - 0.0247, z]);
  }
  g.inst(0.0006, 0.007, 0.026, mats.black, slots.filter((_, i) => i % 3 !== 2));
  const bottomSlots = slots.filter((_, i) => i % 3 === 2);
  g.inst(0.007, 0.0006, 0.026, mats.black, bottomSlots);
  // short side rails (right: weapon light, left: spare)
  const sideRailTeeth: V3[] = [];
  for (let i = 0; i < 6; i++) sideRailTeeth.push([0, 0, -0.325 - i * 0.01]);
  g.rbox(0.005, 0.01, 0.065, 0.001, mats.alu, [0.0285, AX, -0.355]);
  g.rbox(0.005, 0.01, 0.065, 0.001, mats.alu, [-0.0285, AX, -0.355]);
  g.inst(0.0035, 0.012, 0.0045, mats.aluLight, sideRailTeeth.map((p) => [0.0305, AX, p[2]] as V3));
  g.inst(0.0035, 0.012, 0.0045, mats.aluLight, sideRailTeeth.map((p) => [-0.0305, AX, p[2]] as V3));

  // Barrel, low-profile gas block, A2-style flash hider
  g.cylZ(0.0075, 0.0075, 0.1, mats.steel, [0, AX, -0.45], 14);
  g.cylZ(0.0105, 0.0105, 0.02, mats.darkSteel, [0, AX, -0.41], 14);
  g.cylZ(0.0118, 0.0118, 0.004, mats.darkSteel, [0, AX, -0.4855], 14);
  g.cylZ(0.0108, 0.0108, 0.05, mats.black, [0, AX, -0.511], 14);
  g.cylZ(0.0108, 0.0108, 0.0495, mats.darkSteel, [0, AX, -0.511], 14).scale.set(0.985, 0.985, 1);
  g.box(0.0222, 0.0036, 0.016, mats.black, [0, AX, -0.522]);
  g.box(0.0036, 0.0222, 0.016, mats.black, [0, AX, -0.522]);
  g.discFront(0.0055, mats.black, [0, AX, -0.5361]);

  // --- Toggleable Carbine Optics (all mounted on monolithic top rail, clearing PEQ-15 & C-clamp) ---
  const railTopY = 0.0425;

  // 1. Iron Sights: Hooded front post + rear tactical aperture with glowing green tritium pips
  const ironOptic = new THREE.Group();
  ironOptic.name = 'CarbineOpticIron';
  const ironY = 0.0755;
  // Rear aperture sight at z = 0.032
  g.rbox(0.026, 0.01, 0.028, 0.0015, mats.darkSteel, [0, railTopY + 0.005, 0.032], ironOptic);
  g.rbox(0.02, 0.012, 0.014, 0.0012, mats.alu, [0, railTopY + 0.015, 0.032], ironOptic);
  // Protective ears flanking rear aperture
  g.rbox(0.0036, 0.022, 0.012, 0.001, mats.darkSteel, [-0.0112, ironY - 0.001, 0.032], ironOptic);
  g.rbox(0.0036, 0.022, 0.012, 0.001, mats.darkSteel, [0.0112, ironY - 0.001, 0.032], ironOptic);
  // Circular rear peep aperture ring (hollow so sightline passes right through!)
  const rearApGeo = t.geo(new THREE.TorusGeometry(0.0068, 0.0018, 10, 24));
  const rearAp = new THREE.Mesh(rearApGeo, mats.darkSteel);
  rearAp.position.set(0, ironY, 0.032);
  ironOptic.add(rearAp);
  // Flanking rear tritium reference pips
  g.box(0.0018, 0.0018, 0.0008, mats.tritium, [-0.0095, ironY, 0.0384], ironOptic);
  g.box(0.0018, 0.0018, 0.0008, mats.tritium, [0.0095, ironY, 0.0384], ironOptic);
  // Windage drum on right of rear sight
  g.cylZ(0.0042, 0.0042, 0.006, mats.steel, [0.014, railTopY + 0.012, 0.032], 12, ironOptic).rotation.y = Math.PI / 2;

  // Front hooded sight tower at z = -0.395 (just ahead of PEQ-15)
  g.rbox(0.022, 0.01, 0.022, 0.0015, mats.darkSteel, [0, railTopY + 0.005, -0.395], ironOptic);
  g.rbox(0.014, 0.016, 0.014, 0.0012, mats.darkSteel, [0, railTopY + 0.016, -0.395], ironOptic);
  // Circular HK-style protective front hood
  const frontHoodGeo = t.geo(new THREE.TorusGeometry(0.0102, 0.0019, 10, 24));
  const frontHood = new THREE.Mesh(frontHoodGeo, mats.darkSteel);
  frontHood.position.set(0, ironY, -0.395);
  ironOptic.add(frontHood);
  // Crisp vertical front post + glowing green tritium tip dead-center at y = ironY
  g.box(0.0022, 0.011, 0.0022, mats.darkSteel, [0, ironY - 0.0058, -0.395], ironOptic);
  g.box(0.0022, 0.0022, 0.001, mats.tritium, [0, ironY, -0.3935], ironOptic);
  root.add(ironOptic);

  // 2. Red Dot: Aimpoint Micro T2 on lower-1/3 skeletonized riser mount
  const redDotOptic = new THREE.Group();
  redDotOptic.name = 'CarbineOpticRedDot';
  const t2Y = 0.0765;
  const t2Z = -0.065;
  // Skeletonized QD riser mount
  g.rbox(0.025, 0.0065, 0.044, 0.0015, mats.alu, [0, railTopY + 0.0032, t2Z], redDotOptic);
  g.rbox(0.018, 0.016, 0.01, 0.0015, mats.alu, [0, railTopY + 0.014, t2Z + 0.012], redDotOptic);
  g.rbox(0.018, 0.016, 0.01, 0.0015, mats.alu, [0, railTopY + 0.014, t2Z - 0.012], redDotOptic);
  g.rbox(0.022, 0.005, 0.04, 0.0012, mats.alu, [0, t2Y - 0.014, t2Z], redDotOptic);
  g.rbox(0.005, 0.007, 0.018, 0.0012, mats.steel, [-0.0145, railTopY + 0.004, t2Z + 0.005], redDotOptic); // QD latch
  // Hollow tubular Aimpoint Micro housing (see-through!)
  buildHollowTubeZ(t, redDotOptic, 0.0112, 0.0148, 0.062, mats.darkSteel, mats.black, [0, t2Y, t2Z], 24);
  // Top elevation turret cap + right rotary brightness dial
  const t2Elev = g.cylZ(0.0048, 0.0048, 0.007, mats.alu, [0, t2Y + 0.0168, t2Z - 0.002], 14, redDotOptic);
  t2Elev.rotation.x = Math.PI / 2;
  const t2Dial = g.cylZ(0.0062, 0.0062, 0.008, mats.darkSteel, [0.0168, t2Y + 0.003, t2Z + 0.006], 14, redDotOptic);
  t2Dial.rotation.y = Math.PI / 2;
  // Anti-reflective tinted front & rear circular lenses
  const t2GlassGeo = t.geo(new THREE.CircleGeometry(0.011, 20));
  const t2RearGlass = new THREE.Mesh(t2GlassGeo, mats.opticGlass);
  t2RearGlass.position.set(0, t2Y, t2Z + 0.027);
  t2RearGlass.renderOrder = 2;
  redDotOptic.add(t2RearGlass);
  const t2FrontGlass = new THREE.Mesh(t2GlassGeo, mats.opticGlass);
  t2FrontGlass.position.set(0, t2Y, t2Z - 0.027);
  t2FrontGlass.renderOrder = 2;
  redDotOptic.add(t2FrontGlass);
  // Crisp 2-MOA red dot reticle centered dead-on in the tube
  const t2Dot = new THREE.Mesh(t.geo(new THREE.PlaneGeometry(0.017, 0.017)), mats.redDotReticle);
  t2Dot.position.set(0, t2Y, t2Z);
  t2Dot.renderOrder = 4;
  redDotOptic.add(t2Dot);
  root.add(redDotOptic);

  // 3. Holographic: Detailed EOTech EXPS3 with 65-MOA segmented ring + 1-MOA dot
  const holoOptic = new THREE.Group();
  holoOptic.name = 'CarbineOpticHolo';
  buildHoloOptic(g, t, mats, holoOptic, railTopY, 0.0765, -0.06, 1.0);
  root.add(holoOptic);

  // 4. Scope: Detailed tactical 3x LPVO in cantilever mount
  const scopeOptic = new THREE.Group();
  scopeOptic.name = 'CarbineOpticScope';
  buildScopeOptic(g, t, mats, scopeOptic, railTopY, 0.0785, -0.075, 1.0);
  root.add(scopeOptic);

  const optics: Record<OpticType, THREE.Group> = {
    iron: ironOptic,
    red_dot: redDotOptic,
    holo: holoOptic,
    scope: scopeOptic,
  };
  const adsOffsets: Record<OpticType, THREE.Vector3> = {
    iron: new THREE.Vector3(0, -ironY, -0.22),
    red_dot: new THREE.Vector3(0, -t2Y, -0.195),
    holo: new THREE.Vector3(0, -0.0765, -0.195),
    scope: new THREE.Vector3(0, -0.0785, -0.145),
  };

  // PEQ-15 laser (top rail, forward) and scout light (right side rail)
  g.rbox(0.04, 0.026, 0.09, 0.004, mats.fde, [0.004, 0.0565, -0.335]);
  g.discFront(0.0045, mats.black, [-0.004, 0.058, -0.3801]);
  g.box(0.006, 0.004, 0.01, mats.black, [0.0, 0.07, -0.34]);
  g.cylZ(0.0125, 0.0125, 0.085, mats.steel, [0.0405, AX, -0.3625], 16);
  g.cylZ(0.0135, 0.0135, 0.012, mats.darkSteel, [0.0405, AX, -0.4], 16);
  g.discFront(0.0112, mats.lens, [0.0405, AX, -0.4062]);
  g.rbox(0.012, 0.008, 0.02, 0.002, mats.darkSteel, [0.0345, AX, -0.35]);

  // --- Anatomical Firing Hand & C-Clamp Support Hand ---
  // Right firing hand on AR pistol grip
  buildGripHand(
    g,
    grip,
    mats,
    {
      hw: 0.0145,
      hd: 0.0185,
      side: 1,
      ys: [-0.034, -0.051, -0.0675],
      fingerScales: [1.02, 0.96, 0.85],
      frontOffset: 0,
      fingerR: 0.0085,
      palmY: -0.044,
      palmLen: 0.072,
    },
    true
  );
  // Trigger finger
  g.finger(
    [
      [0.0238, -0.02, 0.044],
      [0.0222, -0.0235, 0.026],
      [0.0165, -0.0285, 0.0215],
      [0.004, -0.0275, 0.0182],
    ],
    0.007,
    mats.glove,
    undefined,
    mats.gloveDark,
    mats.gloveDark
  );
  // Right thumb along lower receiver
  g.finger(
    [
      [0.02, -0.006, 0.068],
      [0.0252, -0.012, 0.044],
      [0.0248, -0.015, 0.02],
      [0.0236, -0.016, 0.0],
    ],
    0.0079,
    mats.glove,
    undefined,
    mats.gloveDark,
    mats.gloveDark
  );

  // Left support hand: anatomical C-clamp gripping free-float handguard with thumb over top rail
  // Synthetic suede palm pad cradling the bottom-left octagonal flats
  g.ellipsoid(0.02, 0.0085, 0.04, mats.gloveDark, [-0.006, -0.0155, -0.256], 14);
  // Sloped cordura back-of-hand & outer metacarpal curve
  const leftBack = g.ellipsoid(0.011, 0.021, 0.04, mats.glove, [-0.0275, -0.007, -0.25], 14);
  leftBack.rotation.z = -0.34;
  // Heel of palm smoothly bridging left wrist into C-clamp palm
  g.ellipsoid(0.0175, 0.0155, 0.025, mats.glove, [-0.027, -0.024, -0.214], 12);
  // Thenar thumb-base muscle pad on upper-left of handguard
  g.ellipsoid(0.0135, 0.0165, 0.0195, mats.glove, [-0.03, 0.007, -0.228], 12);

  // Raised hard carbon/TPR knuckle guard along outer-left dorsum + 4 individual knuckle domes
  const kGuard = g.rbox(0.007, 0.022, 0.056, 0.0028, mats.knuckle, [-0.0345, -0.009, -0.256]);
  kGuard.rotation.z = -0.34;
  // Subtle metacarpal tendon ridges bridging wrist heel to C-clamp knuckles
  for (const tz of [-0.278, -0.262, -0.246]) {
    g.limb([-0.03, -0.018, -0.218], [-0.034, -0.011, tz], 0.0022, 0.0028, mats.gloveDark, 7);
  }
  const fingerSpecs: ReadonlyArray<{ z: number; scale: number; fanZ: number }> = [
    { z: -0.285, scale: 0.96, fanZ: -0.0035 }, // index (forward)
    { z: -0.268, scale: 1.02, fanZ: -0.001 },  // middle
    { z: -0.251, scale: 0.95, fanZ: 0.0012 },  // ring
    { z: -0.235, scale: 0.84, fanZ: 0.0032 },  // pinky (rearward, slightly tucked)
  ];
  for (const fs of fingerSpecs) {
    const r = 0.0084 * fs.scale;
    // Knuckle dome on carbon guard
    g.ellipsoid(0.0042, 0.0055, 0.0062, mats.knuckle, [-0.0355, -0.012, fs.z], 8);
    // 4-segment finger wrapping under & up the right side of the octagonal handguard
    g.finger(
      [
        [-0.016, -0.0185, fs.z],
        [0.002, -0.0192, fs.z + fs.fanZ * 0.3],
        [0.0165, -0.0135, fs.z + fs.fanZ * 0.6],
        [0.0295, 0.0055, fs.z + fs.fanZ * 0.85],
        [0.0285, 0.0265, fs.z + fs.fanZ],
      ],
      r,
      mats.glove,
      undefined,
      mats.gloveDark,
      mats.gloveDark
    );
  }

  // Authentic C-clamp thumb wrapping UP the left flat and OVER the top Picatinny rail
  // Stays below y = 0.056 so it never obstructs the optic window
  g.finger(
    [
      [-0.031, 0.004, -0.222],
      [-0.0325, 0.025, -0.24],
      [-0.021, 0.0445, -0.258],
      [-0.003, 0.048, -0.273],
      [0.011, 0.0455, -0.281],
    ],
    0.0082,
    mats.glove,
    undefined,
    mats.gloveDark,
    mats.gloveDark
  );

  // Two-segment articulated bent arms (natural C-clamp elbow bend visible on lower-left!)
  buildArticulatedArm(g, mats, {
    wrist: [0.009, -0.098, 0.114],
    elbow: [0.168, -0.21, 0.275],
    shoulder: [0.225, -0.06, 0.48],
    cuffLen: 0.052,
    wristR: 0.022,
    side: 1,
  });
  buildArticulatedArm(g, mats, {
    wrist: [-0.029, -0.031, -0.2],
    elbow: [-0.195, -0.175, 0.015],
    shoulder: [-0.24, -0.07, 0.34],
    cuffLen: 0.055,
    wristR: 0.022,
    watch: true,
    side: -1,
  });

  // Procedural rifle/sniper variant & attachment meshes (toggleable via Gunsmith loadout)
  const rarityAccentMat = t.mat(
    new THREE.MeshPhysicalMaterial({
      color: 0xc9a24b,
      metalness: 0.85,
      roughness: 0.28,
      clearcoat: 0.25,
    })
  );
  const akWoodMat = t.mat(
    new THREE.MeshStandardMaterial({
      color: 0x6b3a1e,
      roughness: 0.65,
      metalness: 0.04,
    })
  );
  const augGreenMat = t.mat(
    new THREE.MeshStandardMaterial({
      color: 0x3f4c36,
      roughness: 0.72,
      metalness: 0.08,
    })
  );
  const scarTanMat = t.mat(
    new THREE.MeshStandardMaterial({
      color: 0xa9926c,
      roughness: 0.56,
      metalness: 0.22,
    })
  );

  // AK-74M: ribbed wood/polymer handguard + gas tube + front sight post + curved banana mag
  const ak74Group = new THREE.Group();
  ak74Group.visible = false;
  const gAk = new Gfx(t, ak74Group);
  gAk.rbox(0.044, 0.036, 0.165, 0.006, akWoodMat, [0, 0.004, -0.25]);
  gAk.cylZ(0.011, 0.011, 0.16, mats.darkSteel, [0, 0.03, -0.25], 14);
  gAk.rbox(0.012, 0.032, 0.016, 0.002, mats.darkSteel, [0, 0.032, -0.49]);
  root.add(ak74Group);

  const ak74Mag = new THREE.Group();
  ak74Mag.visible = false;
  const gAkMag = new Gfx(t, ak74Mag);
  const akMagUpper = gAkMag.rbox(0.028, 0.085, 0.058, 0.004, akWoodMat, [0, -0.105, -0.055]);
  akMagUpper.rotation.x = 0.22;
  const akMagLower = gAkMag.rbox(0.027, 0.082, 0.056, 0.004, akWoodMat, [0, -0.178, -0.082]);
  akMagLower.rotation.x = 0.42;
  mag.add(ak74Mag);

  // Steyr AUG A3: bullpup rear polymer chassis + green shroud + rear mag housing
  const augGroup = new THREE.Group();
  augGroup.visible = false;
  const gAug = new Gfx(t, augGroup);
  gAug.rbox(0.048, 0.068, 0.26, 0.008, augGreenMat, [0, -0.006, 0.085]);
  gAug.rbox(0.044, 0.042, 0.17, 0.006, augGreenMat, [0, 0.006, -0.19]);
  const augRearMag = gAug.rbox(0.03, 0.095, 0.056, 0.004, mats.polymer, [0, -0.088, 0.11]);
  augRearMag.rotation.x = -0.14;
  root.add(augGroup);

  // FN SCAR-H: heavy FDE tan/black monolithic upper receiver + cheek riser + heavy magwell
  const scarGroup = new THREE.Group();
  scarGroup.visible = false;
  const gScar = new Gfx(t, scarGroup);
  gScar.rbox(0.046, 0.054, 0.34, 0.004, scarTanMat, [0, 0.016, -0.12]);
  gScar.rbox(0.042, 0.044, 0.072, 0.003, scarTanMat, [0, -0.038, -0.044]);
  gScar.rbox(0.042, 0.036, 0.14, 0.005, scarTanMat, [0, 0.006, 0.14]);
  root.add(scarGroup);

  // Sniper (M24 / Barrett): long fluted barrel + deployed tactical bipod legs
  const sniperGroup = new THREE.Group();
  sniperGroup.visible = false;
  const gSnp = new Gfx(t, sniperGroup);
  gSnp.cylZ(0.0125, 0.0145, 0.26, mats.darkSteel, [0, AX, -0.62], 18);
  // Bipod mount & folded/angled legs
  gSnp.rbox(0.036, 0.018, 0.036, 0.003, mats.darkSteel, [0, -0.022, -0.44]);
  const bipodL = gSnp.rbox(0.01, 0.16, 0.01, 0.003, mats.steel, [-0.045, -0.095, -0.44]);
  bipodL.rotation.set(0.15, 0, 0.34);
  const bipodR = gSnp.rbox(0.01, 0.16, 0.01, 0.003, mats.steel, [0.045, -0.095, -0.44]);
  bipodR.rotation.set(0.15, 0, -0.34);
  root.add(sniperGroup);

  // Barrett M82A1 heavy arrowhead muzzle brake
  const barrettBrake = new THREE.Group();
  barrettBrake.visible = false;
  const gBar = new Gfx(t, barrettBrake);
  gBar.rbox(0.048, 0.028, 0.078, 0.003, mats.darkSteel, [0, AX, -0.76]);
  gBar.box(0.052, 0.012, 0.014, mats.black, [0, AX, -0.745]);
  gBar.box(0.052, 0.012, 0.014, mats.black, [0, AX, -0.775]);
  root.add(barrettBrake);

  // Toggleable QD rifle suppressor
  const rifleSuppressor = new THREE.Group();
  rifleSuppressor.visible = false;
  const gRSup = new Gfx(t, rifleSuppressor);
  gRSup.cylZ(0.019, 0.019, 0.185, mats.darkSteel, [0, AX, -0.62], 20);
  gRSup.cylZ(0.0205, 0.0205, 0.018, mats.alu, [0, AX, -0.535], 20);
  root.add(rifleSuppressor);

  // Toggleable extended / drum magazine attached to mag group
  const rifleExtMag = new THREE.Group();
  rifleExtMag.visible = false;
  const gRExt = new Gfx(t, rifleExtMag);
  gRExt.cylZ(0.052, 0.052, 0.046, mats.polymer, [0, -0.145, -0.048], 20);
  gRExt.cylZ(0.036, 0.036, 0.05, mats.darkSteel, [0, -0.145, -0.048], 16);
  mag.add(rifleExtMag);

  // Anchors
  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, AX, -0.54);
  const ejection = new THREE.Object3D();
  ejection.position.set(0.022, 0.018, -0.045);
  const light = new THREE.Object3D();
  light.position.set(0.0405, AX, -0.408);
  const laser = new THREE.Object3D();
  laser.position.set(-0.004, 0.058, -0.382);
  root.add(muzzle, ejection, light, laser);

  return {
    anchors: { muzzle, ejection, light, laser },
    trigger,
    triggerBaseZ,
    boltTravel,
    chargingHandle,
    selector,
    boltCatch,
    optics,
    adsOffsets,
    variants: {
      ak74: ak74Group,
      ak74Mag,
      aug: augGroup,
      scar: scarGroup,
      sniper: sniperGroup,
      barrettBrake,
      suppressor: rifleSuppressor,
      extendedMag: rifleExtMag,
      rarityAccentMat,
    },
  };
}

const RARITY_ACCENT_COLORS: Record<ItemRarity, number> = {
  common: 0x555c66,
  uncommon: 0x4b8f62,
  rare: 0x3b78c2,
  ultra_rare: 0xd4a63d,
  legendary: 0xd96b27,
};

export function applyWeaponVisualVariant(
  pistolParts: PistolParts,
  carbineParts: CarbineParts,
  weaponId: WeaponId,
  options: { suppressed?: boolean; extendedMag?: boolean; rarity?: ItemRarity } = {}
): void {
  const accentColor = RARITY_ACCENT_COLORS[options.rarity ?? 'common'];
  const suppressed = Boolean(options.suppressed);
  const extendedMag = Boolean(options.extendedMag);

  if (pistolParts.variants) {
    const pv = pistolParts.variants;
    pv.m1911.visible = weaponId === 'm1911';
    pv.deagle.visible = weaponId === 'deagle';
    pv.suppressor.visible =
      (weaponId === 'g19' || weaponId === 'm1911' || weaponId === 'deagle') && suppressed;
    pv.extendedMag.visible =
      (weaponId === 'g19' || weaponId === 'm1911' || weaponId === 'deagle') && extendedMag;
    pv.rarityAccentMat.color.setHex(
      weaponId === 'deagle' && (options.rarity === 'ultra_rare' || options.rarity === 'legendary')
        ? 0xd4a63d
        : accentColor
    );
    pistolParts.anchors.muzzle.position.z = pv.suppressor.visible ? -0.305 : -0.154;
  }

  if (carbineParts.variants) {
    const cv = carbineParts.variants;
    cv.ak74.visible = weaponId === 'ak74';
    cv.ak74Mag.visible = weaponId === 'ak74';
    cv.aug.visible = weaponId === 'aug';
    cv.scar.visible = weaponId === 'scar';
    const isSniper = weaponId === 'm24' || weaponId === 'barrett';
    cv.sniper.visible = isSniper;
    cv.barrettBrake.visible = weaponId === 'barrett' && !suppressed;
    cv.suppressor.visible =
      (weaponId === 'mk18' ||
        weaponId === 'ak74' ||
        weaponId === 'aug' ||
        weaponId === 'scar' ||
        isSniper) &&
      suppressed;
    cv.extendedMag.visible =
      (weaponId === 'mk18' ||
        weaponId === 'ak74' ||
        weaponId === 'aug' ||
        weaponId === 'scar') &&
      extendedMag;
    cv.rarityAccentMat.color.setHex(accentColor);
    carbineParts.anchors.muzzle.position.z = cv.suppressor.visible
      ? -0.72
      : isSniper
        ? -0.78
        : -0.54;
  }
}

// ---------------------------------------------------------------------------
// Low-profile chest plate carrier edge (camera-attached, bottom 10-14% of frame)
// ---------------------------------------------------------------------------

export function buildPlateCarrier(parent: THREE.Object3D, mats: WeaponMaterials, t: Tracker): THREE.Group {
  const group = new THREE.Group();
  group.name = 'PlateCarrierEdge';
  // WeaponRig animates group.position.y around -0.225 each frame; place the carrier
  // geometry inside a lowered/angled inner sub-group so only the authentic upper lip,
  // triple-mag pouches with bungee cords, MOLLE webbing, and subtle PTT peek into the
  // bottom 10-14% of the wide-angle chest camera frame.
  group.position.set(0, -0.225, -0.2);

  const body = new THREE.Group();
  body.position.set(0, -0.058, -0.032);
  body.rotation.x = -0.22;
  group.add(body);

  const g = new Gfx(t, body);

  // Curved 3-panel front plate bag (center + angled left/right wings wrapping the chest)
  g.rbox(0.22, 0.072, 0.038, 0.009, mats.carrier, [0, 0.004, 0]);
  const leftWing = new THREE.Group();
  leftWing.position.set(-0.145, 0.002, 0.014);
  leftWing.rotation.y = 0.24;
  body.add(leftWing);
  g.rbox(0.11, 0.068, 0.036, 0.008, mats.carrier, [0, 0, 0], leftWing);

  const rightWing = new THREE.Group();
  rightWing.position.set(0.145, 0.002, 0.014);
  rightWing.rotation.y = -0.24;
  body.add(rightWing);
  g.rbox(0.11, 0.068, 0.036, 0.008, mats.carrier, [0, 0, 0], rightWing);

  // Upper chest Velcro loop admin strip (matte dark nylon)
  g.rbox(0.16, 0.018, 0.004, 0.0015, mats.webbing, [0, 0.025, 0.0195]);

  // MOLLE / PALS webbing rows across the center plate bag
  const molleCenter: V3[] = [];
  for (let i = -4; i <= 4; i++) {
    molleCenter.push([i * 0.022, 0.011, 0.0205]);
    molleCenter.push([i * 0.022, -0.007, 0.0205]);
  }
  g.inst(0.017, 0.0075, 0.0024, mats.webbing, molleCenter);
  // Vertical bar-tack stitch lines between MOLLE loops
  const tacks: V3[] = [];
  for (let i = -4; i <= 4; i++) {
    tacks.push([i * 0.022 + 0.011, 0.011, 0.0214]);
    tacks.push([i * 0.022 + 0.011, -0.007, 0.0214]);
  }
  g.inst(0.0016, 0.008, 0.0012, mats.strap, tacks);

  // Curved triple-mag front placard pouches with elastic bungee retention cords
  const magSlots: ReadonlyArray<{ x: number; z: number; rotY: number }> = [
    { x: -0.088, z: -0.016, rotY: 0.1 },
    { x: -0.016, z: -0.021, rotY: 0.02 },
    { x: 0.056, z: -0.017, rotY: -0.09 },
  ];
  for (const ms of magSlots) {
    const pGrp = new THREE.Group();
    pGrp.position.set(ms.x, 0.012, ms.z);
    pGrp.rotation.y = ms.rotY;
    body.add(pGrp);

    // Open-top Cordura mag pouch body
    g.rbox(0.062, 0.054, 0.028, 0.005, mats.carrier, [0, 0, 0], pGrp);
    // Horizontal MOLLE webbing band across pouch front
    g.rbox(0.064, 0.009, 0.004, 0.0015, mats.webbing, [0, 0.01, -0.0145], pGrp);
    // Low-profile polymer rifle magazine top edge peeking slightly out of pouch
    const magTop = g.rbox(0.048, 0.022, 0.018, 0.003, mats.polymerGrip, [0, 0.029, 0.001], pGrp);
    magTop.rotation.x = 0.08;
    // Elastic bungee shock-cord retention loop arching over the mag top
    g.tube(
      [
        [-0.019, 0.022, 0.012],
        [-0.014, 0.043, 0.004],
        [0.0, 0.045, -0.002],
        [0.014, 0.043, -0.006],
        [0.019, 0.022, -0.013],
      ],
      0.0017,
      mats.strap,
      10,
      6,
      pGrp
    );
    // Molded rubberized bungee pull tab at top center
    g.rbox(0.015, 0.0055, 0.009, 0.0018, mats.knuckle, [0, 0.0455, -0.002], pGrp);
  }

  // Subtle padded shoulder strap bases on far left/right edges
  const lStrap = g.rbox(0.048, 0.028, 0.058, 0.007, mats.carrier, [-0.145, 0.036, 0.026]);
  lStrap.rotation.set(0.28, 0.16, 0.12);
  const rStrap = g.rbox(0.048, 0.028, 0.058, 0.007, mats.carrier, [0.145, 0.036, 0.026]);
  rStrap.rotation.set(0.28, -0.16, -0.12);

  // Compact tactical U94-style radio PTT unit + subtle angled comms cable / whip antenna on right edge
  const pttGrp = new THREE.Group();
  pttGrp.position.set(0.132, 0.032, -0.008);
  pttGrp.rotation.set(0.12, -0.22, -0.08);
  body.add(pttGrp);
  g.rbox(0.026, 0.032, 0.015, 0.003, mats.darkSteel, [0, 0, 0], pttGrp);
  g.cylZ(0.0065, 0.0065, 0.004, mats.black, [0, 0.002, -0.008], 12, pttGrp); // recessed PTT button
  g.rbox(0.014, 0.005, 0.006, 0.001, mats.steel, [0, -0.015, -0.004], pttGrp); // clip
  // Subtle angled antenna/comms cable curving gently back toward right shoulder
  g.tube(
    [
      [0.008, 0.014, 0.0],
      [0.022, 0.026, 0.006],
      [0.042, 0.03, 0.02],
    ],
    0.0022,
    mats.strap,
    8,
    6,
    pttGrp
  );

  parent.add(group);
  return group;
}
