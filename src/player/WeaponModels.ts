import * as THREE from 'three';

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
  slide: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  darkSteel: THREE.MeshStandardMaterial;
  alu: THREE.MeshStandardMaterial;
  aluLight: THREE.MeshStandardMaterial;
  fde: THREE.MeshStandardMaterial;
  black: THREE.MeshStandardMaterial;
  glove: THREE.MeshStandardMaterial;
  gloveDark: THREE.MeshStandardMaterial;
  knuckle: THREE.MeshStandardMaterial;
  sleeve: THREE.MeshStandardMaterial;
  cuff: THREE.MeshStandardMaterial;
  carrier: THREE.MeshStandardMaterial;
  webbing: THREE.MeshStandardMaterial;
  strap: THREE.MeshStandardMaterial;
  watchFace: THREE.MeshBasicMaterial;
  lens: THREE.MeshStandardMaterial;
  tritium: THREE.MeshBasicMaterial;
  redDot: THREE.MeshBasicMaterial;
  glass: THREE.MeshBasicMaterial;
  glowSprite: THREE.SpriteMaterial;
}

// ---------------------------------------------------------------------------
// Fast deterministic procedural tactical textures (<15ms total)
// ---------------------------------------------------------------------------

function makePrng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createCanvasTex(
  t: Tracker,
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  repeatX = 1,
  repeatY = 1,
  isColor = true
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, size);
  const tex = t.tex(new THREE.CanvasTexture(canvas));
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createTacticalTextures(t: Tracker) {
  // 1. Combat shirt ripstop / multicam-dark sleeve fabric (diffuse + bump)
  const sleeveDiffuse = createCanvasTex(
    t,
    128,
    (ctx, s) => {
      const rand = makePrng(104729);
      ctx.fillStyle = '#252a2d';
      ctx.fillRect(0, 0, s, s);

      // Subtle low-contrast multicam-dark mottled blotches (seamless 3x3 tiling)
      const palette = ['#1c2120', '#2d3331', '#1a1e23', '#2a2e33', '#202622'];
      for (let i = 0; i < 26; i++) {
        const cx = rand() * s;
        const cy = rand() * s;
        const rx = 10 + rand() * 22;
        const ry = 7 + rand() * 16;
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

      // Soft diagonal fabric crease shading
      ctx.globalAlpha = 0.14;
      for (let i = -s; i < s * 2; i += 22) {
        const grad = ctx.createLinearGradient(i, 0, i + 16, 16);
        grad.addColorStop(0, 'rgba(0,0,0,0)');
        grad.addColorStop(0.5, 'rgba(0,0,0,0.85)');
        grad.addColorStop(1, 'rgba(255,255,255,0.25)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i - s * 0.45, s);
        ctx.stroke();
      }

      // Ripstop reinforcement micro-grid (every 8px)
      ctx.globalAlpha = 1;
      for (let p = 0; p < s; p += 8) {
        ctx.fillStyle = 'rgba(255,255,255,0.045)';
        ctx.fillRect(p, 0, 1, s);
        ctx.fillRect(0, p, s, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.12)';
        ctx.fillRect(p + 1, 0, 1, s);
        ctx.fillRect(0, p + 1, s, 1);
      }

      // Fine fabric thread micro-grain
      for (let i = 0; i < 420; i++) {
        const x = Math.floor(rand() * s);
        const y = Math.floor(rand() * s);
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.07)';
        ctx.fillRect(x, y, 2, 1);
      }
    },
    3.5,
    3.5,
    true
  );

  const sleeveBump = createCanvasTex(
    t,
    128,
    (ctx, s) => {
      const rand = makePrng(31337);
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, s, s);

      // Subtle diagonal fold undulations
      ctx.strokeStyle = 'rgba(175,175,175,0.22)';
      ctx.lineWidth = 5;
      for (let i = -s; i < s * 2; i += 22) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i - s * 0.45, s);
        ctx.stroke();
      }

      // Fine twill weave
      for (let y = 0; y < s; y += 2) {
        ctx.fillStyle = y % 4 === 0 ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.08)';
        ctx.fillRect(0, y, s, 1);
      }

      // Crisp ripstop grid threads
      for (let p = 0; p < s; p += 8) {
        ctx.fillStyle = 'rgba(220,220,220,0.45)';
        ctx.fillRect(p, 0, 1, s);
        ctx.fillRect(0, p, s, 1);
        ctx.fillStyle = 'rgba(40,40,40,0.38)';
        ctx.fillRect(p + 1, 0, 1, s);
        ctx.fillRect(0, p + 1, s, 1);
      }

      for (let i = 0; i < 300; i++) {
        const v = 110 + Math.floor(rand() * 36);
        ctx.fillStyle = `rgb(${v},${v},${v})`;
        ctx.fillRect(Math.floor(rand() * s), Math.floor(rand() * s), 1, 1);
      }
    },
    3.5,
    3.5,
    false
  );

  // 2. Mechanix-style tactical glove synthetic leather / cordura backhand (diffuse + bump)
  const gloveDiffuse = createCanvasTex(
    t,
    128,
    (ctx, s) => {
      const rand = makePrng(88211);
      ctx.fillStyle = '#272a28';
      ctx.fillRect(0, 0, s, s);

      // Subtle tonal microfiber leather variation
      for (let i = 0; i < 180; i++) {
        const x = rand() * s;
        const y = rand() * s;
        const r = 2 + rand() * 5;
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.055)';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Cordura / synthetic mesh micro-dimples
      for (let y = 0; y < s; y += 4) {
        const off = (y / 4) % 2 === 0 ? 0 : 2;
        for (let x = off; x < s; x += 4) {
          ctx.fillStyle = 'rgba(0,0,0,0.14)';
          ctx.fillRect(x, y, 2, 2);
          ctx.fillStyle = 'rgba(255,255,255,0.035)';
          ctx.fillRect(x + 1, y + 1, 1, 1);
        }
      }
    },
    3,
    3,
    true
  );

  const gloveBump = createCanvasTex(
    t,
    128,
    (ctx, s) => {
      const rand = makePrng(51903);
      ctx.fillStyle = '#7e7e7e';
      ctx.fillRect(0, 0, s, s);

      // Pebble synthetic leather & cordura dimple relief
      for (let y = 0; y < s; y += 4) {
        const off = (y / 4) % 2 === 0 ? 0 : 2;
        for (let x = off; x < s; x += 4) {
          const hi = 148 + Math.floor(rand() * 28);
          ctx.fillStyle = `rgb(${hi},${hi},${hi})`;
          ctx.fillRect(x, y, 2, 2);
          ctx.fillStyle = '#565656';
          ctx.fillRect(x + 2, y + 2, 1, 1);
        }
      }
    },
    3,
    3,
    false
  );

  // Subtle carbon-fiber / molded TPR bump for hard knuckle guard
  const knuckleBump = createCanvasTex(
    t,
    64,
    (ctx, s) => {
      ctx.fillStyle = '#787878';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 4) {
        for (let x = 0; x < s; x += 4) {
          const even = ((x + y) / 4) % 2 === 0;
          ctx.fillStyle = even ? '#a8a8a8' : '#585858';
          ctx.fillRect(x, y, 3, 2);
          ctx.fillStyle = even ? '#646464' : '#969696';
          ctx.fillRect(x, y + 2, 3, 2);
        }
      }
    },
    4,
    4,
    false
  );

  // 3. 1000D Cordura / nylon MOLLE plate carrier weave (diffuse + bump)
  const corduraDiffuse = createCanvasTex(
    t,
    128,
    (ctx, s) => {
      const rand = makePrng(99401);
      ctx.fillStyle = '#272d26'; // dark ranger green / matte charcoal
      ctx.fillRect(0, 0, s, s);

      // Heavy 1000D basket-weave warp/weft blocks
      for (let y = 0; y < s; y += 4) {
        for (let x = 0; x < s; x += 4) {
          const alt = ((x + y) / 4) % 2 === 0;
          const jitter = Math.floor((rand() - 0.5) * 8);
          if (alt) {
            ctx.fillStyle = `rgb(${44 + jitter},${50 + jitter},${42 + jitter})`;
            ctx.fillRect(x, y, 3, 2);
            ctx.fillStyle = `rgb(${33 + jitter},${38 + jitter},${32 + jitter})`;
            ctx.fillRect(x, y + 2, 3, 2);
          } else {
            ctx.fillStyle = `rgb(${35 + jitter},${40 + jitter},${34 + jitter})`;
            ctx.fillRect(x, y, 2, 3);
            ctx.fillStyle = `rgb(${42 + jitter},${48 + jitter},${40 + jitter})`;
            ctx.fillRect(x + 2, y, 2, 3);
          }
        }
      }
    },
    5,
    5,
    true
  );

  const corduraBump = createCanvasTex(
    t,
    128,
    (ctx, s) => {
      ctx.fillStyle = '#7c7c7c';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 4) {
        for (let x = 0; x < s; x += 4) {
          const alt = ((x + y) / 4) % 2 === 0;
          ctx.fillStyle = alt ? '#b4b4b4' : '#505050';
          ctx.fillRect(x, y, 3, 2);
          ctx.fillStyle = alt ? '#545454' : '#a8a8a8';
          ctx.fillRect(x, y + 2, 3, 2);
        }
      }
    },
    5,
    5,
    false
  );

  // Horizontal ribbed nylon webbing bump
  const webbingBump = createCanvasTex(
    t,
    64,
    (ctx, s) => {
      ctx.fillStyle = '#787878';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 3) {
        ctx.fillStyle = '#adadad';
        ctx.fillRect(0, y, s, 1);
        ctx.fillStyle = '#4e4e4e';
        ctx.fillRect(0, y + 2, s, 1);
      }
    },
    4,
    2,
    false
  );

  // Tactical digital watch face
  const watchTex = createCanvasTex(
    t,
    64,
    (ctx, s) => {
      ctx.fillStyle = '#0c1611';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#2d6b4a';
      ctx.lineWidth = 2;
      ctx.strokeRect(4, 4, s - 8, s - 8);
      // subtle top status bar
      ctx.fillStyle = '#3ea36d';
      ctx.fillRect(10, 10, 14, 3);
      ctx.fillRect(42, 10, 12, 3);
      // tactical digits
      ctx.fillStyle = '#5ee39a';
      ctx.font = 'bold 17px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('22:41', s / 2, s / 2 + 2);
      // bottom compass heading bar
      ctx.fillStyle = '#338457';
      ctx.font = '9px monospace';
      ctx.fillText('HDG 318', s / 2, s - 13);
    },
    1,
    1,
    true
  );

  return {
    sleeveDiffuse,
    sleeveBump,
    gloveDiffuse,
    gloveBump,
    knuckleBump,
    corduraDiffuse,
    corduraBump,
    webbingBump,
    watchTex,
  };
}

export function createWeaponMaterials(t: Tracker): WeaponMaterials {
  const std = (color: number, roughness: number, metalness: number, extra?: Partial<THREE.MeshStandardMaterialParameters>) =>
    t.mat(new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra }));

  const tex = createTacticalTextures(t);

  // Radial glow texture for the optic reticle halo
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

  return {
    polymer: std(0x1c1e22, 0.84, 0.05),
    polymerGrip: std(0x131518, 0.96, 0.02),
    slide: std(0x17191c, 0.36, 0.88), // nDLC / blued steel
    steel: std(0x2c3036, 0.3, 0.86),
    darkSteel: std(0x1f2227, 0.42, 0.78),
    alu: std(0x202327, 0.52, 0.62), // hard-anodized Type III
    aluLight: std(0x2d3136, 0.5, 0.6),
    fde: std(0x5d5242, 0.64, 0.2),
    black: std(0x050506, 0.9, 0.0),
    glove: std(0xffffff, 0.78, 0.02, {
      map: tex.gloveDiffuse,
      bumpMap: tex.gloveBump,
      bumpScale: 0.0035,
    }),
    gloveDark: std(0x9ea39f, 0.82, 0.02, {
      map: tex.gloveDiffuse,
      bumpMap: tex.gloveBump,
      bumpScale: 0.004,
    }),
    knuckle: std(0x15181c, 0.38, 0.24, {
      bumpMap: tex.knuckleBump,
      bumpScale: 0.0025,
    }),
    sleeve: std(0xffffff, 0.88, 0.0, {
      map: tex.sleeveDiffuse,
      bumpMap: tex.sleeveBump,
      bumpScale: 0.0045,
    }),
    cuff: std(0xc4cac6, 0.85, 0.02, {
      map: tex.gloveDiffuse,
      bumpMap: tex.sleeveBump,
      bumpScale: 0.003,
    }),
    carrier: std(0xffffff, 0.92, 0.0, {
      map: tex.corduraDiffuse,
      bumpMap: tex.corduraBump,
      bumpScale: 0.005,
    }),
    webbing: std(0x20251f, 0.88, 0.0, {
      bumpMap: tex.webbingBump,
      bumpScale: 0.0035,
    }),
    strap: std(0x111314, 0.78, 0.04, {
      bumpMap: tex.webbingBump,
      bumpScale: 0.002,
    }),
    watchFace: t.mat(new THREE.MeshBasicMaterial({ map: tex.watchTex })),
    lens: std(0xaaccff, 0.12, 0.9, { emissive: 0x223344, emissiveIntensity: 0.4 }),
    tritium: t.mat(new THREE.MeshBasicMaterial({ color: 0x39ff14 })),
    redDot: t.mat(new THREE.MeshBasicMaterial({ color: 0xff2a2a })),
    glass: t.mat(
      new THREE.MeshBasicMaterial({
        color: 0x2b6a7a,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    ),
    glowSprite: t.mat(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xff4040,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    ),
  };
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

  /** Sculpted LatheGeometry limb along from -> to using normalized (t, radius) profile points. */
  latheLimb(
    from: V3,
    to: V3,
    profile: ReadonlyArray<readonly [number, number]>,
    mat: THREE.Material,
    seg = 18,
    scaleXZ: [number, number] = [1, 1],
    parent?: THREE.Object3D
  ): THREE.Mesh {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a);
    const len = dir.length();
    const pts = profile.map(([t, r]) => new THREE.Vector2(Math.max(0.0005, r), (t - 0.5) * len));
    const geo = this.t.geo(new THREE.LatheGeometry(pts, seg));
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

      // Subtle reinforced knuckle / PIP joint pad on intermediate joints
      if (jointMat && i > 0 && i < segCount - 1) {
        this.ellipsoid(rad * 1.07, rad * 0.92, rad * 1.07, jointMat, points[i], 8, parent);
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

  // Inner synthetic-leather palm pad hugging the grip side
  g.rbox(
    0.0085,
    s.palmLen * 0.96,
    hd * 1.92,
    0.004,
    mats.gloveDark,
    [side * (hw + 0.0045), s.palmY, 0.001 - s.frontOffset * 0.18],
    grip
  );

  // Sloped cordura back-of-hand tapering smoothly from wrist to knuckle ridge
  const backHand = g.rbox(
    0.0115,
    s.palmLen * 0.92,
    hd * 1.85 + 0.005,
    0.0055,
    mats.glove,
    [side * (hw + 0.0098), s.palmY - 0.001, 0.003 - s.frontOffset * 0.2],
    grip
  );
  backHand.rotation.z = -side * 0.07;

  // Thenar (thumb-base) muscular bulge smoothly bridging palm & thumb
  g.ellipsoid(
    0.011,
    0.018,
    0.014,
    mats.glove,
    [side * (hw + 0.0075), s.palmY + s.palmLen * 0.34, 0.005 - s.frontOffset * 0.15],
    10,
    grip
  );

  // Heel of palm / hypothenar pad toward wrist
  g.ellipsoid(
    0.0115,
    0.016,
    0.0155,
    mats.glove,
    [side * (hw + 0.0065), s.palmY - s.palmLen * 0.36, 0.012],
    10,
    grip
  );

  if (withBackPalm) {
    // Webbing & palm heel wrapping behind the backstrap
    g.rbox(hw * 2 + 0.013, s.palmLen * 0.92, 0.016, 0.0065, mats.glove, [side * 0.004, s.palmY, hd + 0.007], grip);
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
 * - Glove gauntlet cuff + Velcro strap + optional left-wrist tactical watch
 * - Sculpted tapered muscular forearm (LatheGeometry with sleeve-fold creases)
 * - Seamless elbow joint with fabric fold rings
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
  const cuffEnd = w.clone().addScaledVector(fDir, cuffLen);
  const sleeveStart = w.clone().addScaledVector(fDir, cuffLen - 0.014);

  const cuffEndV3: V3 = [cuffEnd.x, cuffEnd.y, cuffEnd.z];
  const sleeveStartV3: V3 = [sleeveStart.x, sleeveStart.y, sleeveStart.z];

  // 1. Glove wrist + sculpted neoprene/cordura gauntlet cuff
  g.latheLimb(
    wrist,
    cuffEndV3,
    [
      [0.0, wristR * 0.95],
      [0.25, wristR * 1.02],
      [0.65, wristR * 1.11],
      [0.9, wristR * 1.15],
      [1.0, wristR * 1.12],
    ],
    mats.cuff,
    16,
    [1.1, 0.92]
  );

  // Molded Velcro wrist closure strap + matte rubber pull tab
  const velcro = g.onLimb(wrist, cuffEndV3, 0.48);
  g.rbox(0.024, 0.015, 0.0038, 0.0012, mats.strap, [0, 0, wristR * 1.03], velcro);
  g.rbox(0.008, 0.012, 0.0046, 0.001, mats.knuckle, [-side * 0.01, 0, wristR * 1.04], velcro);

  // 2. Tapered muscular forearm sleeve (LatheGeometry with sculpted ripstop fold ridges)
  // Swells anatomically over brachioradialis/flexors, narrows slightly toward wrist & elbow crease
  g.latheLimb(
    sleeveStartV3,
    elbow,
    [
      [0.0, wristR * 1.24],
      [0.04, wristR * 1.44], // gathered cuff lip
      [0.09, wristR * 1.33], // cuff cinch groove
      [0.18, wristR * 1.48],
      [0.26, wristR * 1.43], // subtle fabric fold
      [0.42, wristR * 1.66], // forearm muscle swell
      [0.56, wristR * 1.78], // peak brachioradialis volume
      [0.68, wristR * 1.72], // subtle crease
      [0.8, wristR * 1.82], // lower sleeve bunching near elbow
      [0.92, wristR * 1.71],
      [1.0, wristR * 1.62],
    ],
    mats.sleeve,
    18,
    [1.08, 0.94]
  );

  // Sleeve cuff Velcro tab & gather band
  const cuffBand = g.onLimb(sleeveStartV3, elbow, 0.055);
  g.ring(wristR * 1.38, 0.0045, mats.cuff, [0, 0, 0], [Math.PI / 2, 0, 0], cuffBand);
  g.rbox(0.02, 0.013, 0.004, 0.0012, mats.strap, [side * 0.008, 0, wristR * 1.38], cuffBand);

  // 3. Sculpted elbow joint cap + sleeve-fold crease rings at the bend
  const elbowR = wristR * 1.72;
  g.ellipsoid(elbowR * 1.04, elbowR * 0.98, elbowR * 1.06, mats.sleeve, elbow, 14);
  const foldA = g.onLimb(sleeveStartV3, elbow, 0.89);
  g.ring(wristR * 1.68, 0.0055, mats.sleeve, [0, 0, 0], [Math.PI / 2 + 0.18, 0, side * 0.12], foldA);
  const foldB = g.onLimb(elbow, shoulder, 0.11);
  g.ring(wristR * 1.74, 0.0055, mats.sleeve, [0, 0, 0], [Math.PI / 2 - 0.16, 0, -side * 0.1], foldB);

  // 4. Upper arm descending/sweeping back toward the shoulder/ribs (bicep + deltoid contour)
  g.latheLimb(
    elbow,
    shoulder,
    [
      [0.0, wristR * 1.64],
      [0.12, wristR * 1.84], // sleeve fold above elbow
      [0.24, wristR * 1.78],
      [0.45, wristR * 2.02], // bicep volume
      [0.65, wristR * 2.12],
      [0.84, wristR * 2.26], // deltoid flare
      [1.0, wristR * 2.34],
    ],
    mats.sleeve,
    18,
    [1.05, 0.96]
  );

  // Subtle shoulder/bicep Velcro IR patch on outer upper arm
  const patchGrp = g.onLimb(elbow, shoulder, 0.52);
  g.rbox(0.004, 0.044, 0.032, 0.0015, mats.cuff, [side * wristR * 2.08, 0, 0.004], patchGrp);

  // 5. Left-wrist tactical matte watch strapped over the glove gauntlet
  if (spec.watch) {
    const wg = g.onLimb(wrist, cuffEndV3, 0.34);
    const rr = wristR * 1.06;
    // Matte NATO watch strap wrapping the wrist
    g.limb([0, -0.01, 0], [0, 0.01, 0], rr * 1.04, rr * 1.04, mats.strap, 16, wg);
    // Ruggedized matte polymer/steel watch housing & raised bezel
    g.rbox(0.032, 0.038, 0.01, 0.003, mats.darkSteel, [0, 0, rr + 0.0025], wg);
    g.rbox(0.027, 0.032, 0.0035, 0.002, mats.knuckle, [0, 0, rr + 0.0072], wg);
    // Recessed tactical green LCD watch face
    g.box(0.021, 0.025, 0.0014, mats.watchFace, [0, 0, rr + 0.0086], wg);
    // Side tactical pusher buttons
    g.box(0.004, 0.006, 0.005, mats.steel, [0.017, 0.007, rr + 0.0025], wg);
    g.box(0.004, 0.006, 0.005, mats.steel, [0.017, -0.007, rr + 0.0025], wg);
    g.box(0.0035, 0.0055, 0.0045, mats.steel, [-0.017, 0.006, rr + 0.0025], wg);
  }
}

// ---------------------------------------------------------------------------
// G19 Gen5 pistol
// ---------------------------------------------------------------------------

export interface PistolParts {
  anchors: WeaponAnchors;
  trigger: THREE.Mesh;
  triggerBaseZ: number;
  slideTravel: number;
  slideStopMesh: THREE.Mesh;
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
  // Ejection port (right) + visible chamber/barrel hood
  g.box(0.0008, 0.0125, 0.038, mats.black, [0.0134, 0.0262, -0.02], slide);
  g.box(0.0008, 0.003, 0.014, mats.steel, [0.0138, 0.0215, -0.012], slide); // extractor
  // Front slide beveling
  g.rbox(0.0235, 0.026, 0.006, 0.003, mats.slide, [0, 0.0205, -0.1295], slide);
  // Sights: serrated rear w/ tritium, front w/ tritium
  g.rbox(0.0235, 0.004, 0.011, 0.0008, mats.darkSteel, [0, 0.0395, 0.034], slide);
  g.box(0.0055, 0.006, 0.0095, mats.darkSteel, [-0.0068, 0.0425, 0.034], slide);
  g.box(0.0055, 0.006, 0.0095, mats.darkSteel, [0.0068, 0.0425, 0.034], slide);
  g.box(0.0026, 0.0026, 0.0008, mats.tritium, [-0.0068, 0.0425, 0.0391], slide);
  g.box(0.0026, 0.0026, 0.0008, mats.tritium, [0.0068, 0.0425, 0.0391], slide);
  g.box(0.0036, 0.0075, 0.008, mats.darkSteel, [0, 0.0414, -0.123], slide);
  g.box(0.0026, 0.0026, 0.0008, mats.tritium, [0, 0.0432, -0.1189], slide);
  root.add(slide);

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

  return { anchors: { muzzle, ejection, light, laser }, trigger, triggerBaseZ, slideTravel, slideStopMesh };
}

// ---------------------------------------------------------------------------
// MK18 CQB carbine
// ---------------------------------------------------------------------------

export interface CarbineParts {
  anchors: WeaponAnchors;
  trigger: THREE.Mesh;
  triggerBaseZ: number;
  boltTravel: number;
  chargingHandle: THREE.Group;
  selector: THREE.Group;
  boltCatch: THREE.Mesh;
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
  // Rail base + picatinny teeth
  g.rbox(0.016, 0.0045, 0.465, 0.001, mats.alu, [0, 0.0385, -0.1675]);
  const teeth: V3[] = [];
  for (let z = 0.06; z > -0.4; z -= 0.01) teeth.push([0, 0.041, z]);
  g.inst(0.0215, 0.003, 0.0045, mats.aluLight, teeth);

  // Ejection port, dust cover seam, brass deflector, forward assist
  g.box(0.0006, 0.016, 0.045, mats.black, [0.0183, 0.017, -0.045]);
  g.rbox(0.007, 0.011, 0.012, 0.002, mats.alu, [0.0195, 0.019, -0.0125]);
  g.cylZ(0.0055, 0.0055, 0.022, mats.darkSteel, [0.0225, 0.0, -0.001], 10);
  // Bolt carrier visible in port (reciprocates)
  const boltTravel = 0.03;
  g.box(0.0008, 0.0085, 0.02, mats.steel, [0.0188, 0.017, -0.057], bolt);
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

  // Barrel, gas block, front sight, A2-style flash hider
  g.cylZ(0.0075, 0.0075, 0.1, mats.steel, [0, AX, -0.45], 14);
  g.cylZ(0.0105, 0.0105, 0.02, mats.darkSteel, [0, AX, -0.41], 14);
  g.rbox(0.008, 0.02, 0.012, 0.0015, mats.darkSteel, [0, 0.052, -0.41]);
  g.box(0.0022, 0.012, 0.0022, mats.darkSteel, [0, 0.0665, -0.41]);
  g.cylZ(0.0118, 0.0118, 0.004, mats.darkSteel, [0, AX, -0.4855], 14);
  g.cylZ(0.0108, 0.0108, 0.05, mats.black, [0, AX, -0.511], 14);
  g.cylZ(0.0108, 0.0108, 0.0495, mats.darkSteel, [0, AX, -0.511], 14).scale.set(0.985, 0.985, 1);
  g.box(0.0222, 0.0036, 0.016, mats.black, [0, AX, -0.522]);
  g.box(0.0036, 0.0222, 0.016, mats.black, [0, AX, -0.522]);
  g.discFront(0.0055, mats.black, [0, AX, -0.5361]);

  // Holographic optic (EXPS-style) with glowing reticle
  g.rbox(0.032, 0.012, 0.07, 0.002, mats.darkSteel, [0, 0.0485, -0.06]);
  g.rbox(0.044, 0.008, 0.078, 0.003, mats.darkSteel, [0, 0.0955, -0.06]);
  g.rbox(0.0075, 0.04, 0.078, 0.002, mats.darkSteel, [-0.0185, 0.0745, -0.06]);
  g.rbox(0.0075, 0.04, 0.078, 0.002, mats.darkSteel, [0.0185, 0.0745, -0.06]);
  g.rbox(0.044, 0.008, 0.078, 0.003, mats.darkSteel, [0, 0.0545, -0.06]);
  g.box(0.031, 0.034, 0.0006, mats.glass, [0, 0.0745, -0.0225]);
  g.box(0.031, 0.034, 0.0006, mats.glass, [0, 0.0745, -0.0975]);
  const ring = new THREE.Mesh(t.geo(new THREE.RingGeometry(0.0072, 0.0082, 28)), mats.redDot);
  ring.position.set(0, 0.0745, -0.06);
  root.add(ring);
  g.box(0.0026, 0.0026, 0.0006, mats.redDot, [0, 0.0745, -0.0599]);
  const glow = new THREE.Sprite(mats.glowSprite);
  glow.scale.set(0.022, 0.022, 1);
  glow.position.set(0, 0.0745, -0.0585);
  root.add(glow);
  g.cylZ(0.0045, 0.0045, 0.008, mats.darkSteel, [0.0255, 0.074, -0.04], 10).rotation.z = Math.PI / 2;
  g.cylZ(0.0045, 0.0045, 0.008, mats.darkSteel, [0, 0.1, -0.075], 10).rotation.x = Math.PI / 2;
  g.rbox(0.008, 0.008, 0.02, 0.002, mats.steel, [-0.0222, 0.0485, -0.04]); // QD lever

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
  g.rbox(0.036, 0.012, 0.074, 0.005, mats.gloveDark, [-0.006, -0.0155, -0.256]);
  // Sloped cordura back-of-hand & outer metacarpal curve
  const leftBack = g.rbox(0.015, 0.034, 0.074, 0.0065, mats.glove, [-0.0275, -0.007, -0.25]);
  leftBack.rotation.z = -0.34;
  // Heel of palm smoothly bridging left wrist into C-clamp palm
  g.ellipsoid(0.017, 0.015, 0.024, mats.glove, [-0.027, -0.024, -0.214], 10);
  // Thenar thumb-base muscle pad on upper-left of handguard
  g.ellipsoid(0.013, 0.016, 0.019, mats.glove, [-0.03, 0.007, -0.228], 10);

  // Raised hard carbon/TPR knuckle guard along outer-left dorsum + 4 individual knuckle domes
  const kGuard = g.rbox(0.007, 0.022, 0.056, 0.0028, mats.knuckle, [-0.0345, -0.009, -0.256]);
  kGuard.rotation.z = -0.34;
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
  // Stays below y = 0.056 so it never obstructs the EXPS optic window (bottom at y = 0.0585)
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
  };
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
