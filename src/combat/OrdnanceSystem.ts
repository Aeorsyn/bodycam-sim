import * as THREE from 'three';
import type { ColliderBox } from '../types/bodycam';
import type { OrdnanceCallbacks, OrdnanceHudState } from '../types/ordnance';

const INITIAL_FRAG_COUNT = 2;
const INITIAL_FLASH_COUNT = 2;
const INITIAL_C4_COUNT = 2;

const GRAVITY = -15.0;
const THROW_SPEED = 14.5;
const THROW_UP_BIAS = 2.05;
const PLAYER_VEL_INHERIT = 0.55;
const GRENADE_RADIUS = 0.045;
const RESTITUTION = 0.42;
const BOUNCE_TANGENTIAL_DAMP = 0.28;
const ROLL_FRICTION = 3.8;
const MAX_PHYSICS_SUBSTEP = 0.008;

const FRAG_FUSE_SECONDS = 2.8;
const FLASH_FUSE_SECONDS = 1.9;

const C4_PLANT_RANGE = 4.5;
const C4_FALLBACK_DIST = 2.2;
const C4_HALF_THICKNESS = 0.028;
const C4_STAGGER_SECONDS = 0.14;
const C4_INITIAL_DETONATE_DELAY = 0.03;

const MAX_GRENADES = 8;
const MAX_C4_CHARGES = 6;
const MAX_BLAST_EFFECTS = 4;

const MAX_SMOKE = 96;
const MAX_SPARKS = 144;
const MAX_DEBRIS = 96;

interface ActiveGrenade {
  active: boolean;
  kind: 'frag' | 'flash';
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  fuse: number;
  bounceCooldown: number;
  grounded: boolean;
  mesh: THREE.Group;
}

interface PlantedC4 {
  active: boolean;
  triggered: boolean;
  detonateTimer: number;
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  mesh: THREE.Group;
  ledMat: THREE.MeshStandardMaterial;
  ledLight: THREE.PointLight;
}

interface BlastEffect {
  active: boolean;
  age: number;
  duration: number;
  coreDuration: number;
  peakIntensity: number;
  maxCoreScale: number;
  light: THREE.PointLight;
  coreMesh: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
}

interface SmokeParticle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  startScale: number;
  endScale: number;
  drag: number;
  rise: number;
  rotY: number;
  rotSpeed: number;
  startColor: THREE.Color;
  endColor: THREE.Color;
}

interface SparkParticle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
  gravityScale: number;
  color: THREE.Color;
}

interface DebrisParticle {
  active: boolean;
  age: number;
  maxAge: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  scale: number;
}

interface RayHitResult {
  hit: boolean;
  t: number;
  nx: number;
  ny: number;
  nz: number;
}

const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

export class OrdnanceSystem {
  private readonly scene: THREE.Scene;
  private readonly callbacks?: OrdnanceCallbacks;
  private readonly root: THREE.Group;

  private fragCount = INITIAL_FRAG_COUNT;
  private flashCount = INITIAL_FLASH_COUNT;
  private c4Count = INITIAL_C4_COUNT;

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private readonly fragPool: ActiveGrenade[] = [];
  private readonly flashPool: ActiveGrenade[] = [];
  private readonly c4Pool: PlantedC4[] = [];
  private readonly blastEffects: BlastEffect[] = [];

  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly smokePool: SmokeParticle[] = [];
  private readonly sparkPool: SparkParticle[] = [];
  private readonly debrisPool: DebrisParticle[] = [];
  private smokeCursor = 0;
  private sparkCursor = 0;
  private debrisCursor = 0;

  // Scratch vectors / matrices / colors (zero per-frame allocations)
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();
  private readonly tmpV4 = new THREE.Vector3();
  private readonly tmpV5 = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpInvDir = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpEuler = new THREE.Euler();
  private readonly rayHit: RayHitResult = { hit: false, t: 0, nx: 0, ny: 1, nz: 0 };

  // Shared ordnance materials
  private readonly matOliveDrab: THREE.MeshStandardMaterial;
  private readonly matDarkOlive: THREE.MeshStandardMaterial;
  private readonly matSteel: THREE.MeshStandardMaterial;
  private readonly matDarkSteel: THREE.MeshStandardMaterial;
  private readonly matFlashBlue: THREE.MeshStandardMaterial;
  private readonly matBlackPolymer: THREE.MeshStandardMaterial;
  private readonly matTape: THREE.MeshStandardMaterial;
  private readonly matWire: THREE.MeshStandardMaterial;

  // Shared ordnance geometries
  private readonly geoFragBody: THREE.SphereGeometry;
  private readonly geoFragRib: THREE.TorusGeometry;
  private readonly geoFuseNeck: THREE.CylinderGeometry;
  private readonly geoFuseHead: THREE.BoxGeometry;
  private readonly geoSpoon: THREE.BoxGeometry;
  private readonly geoFlashBody: THREE.CylinderGeometry;
  private readonly geoFlashCap: THREE.CylinderGeometry;
  private readonly geoFlashBand: THREE.CylinderGeometry;
  private readonly geoFlashVent: THREE.CylinderGeometry;
  private readonly geoC4Brick: THREE.BoxGeometry;
  private readonly geoC4Strap: THREE.BoxGeometry;
  private readonly geoC4Detonator: THREE.BoxGeometry;
  private readonly geoC4Antenna: THREE.CylinderGeometry;
  private readonly geoC4Wire: THREE.TorusGeometry;
  private readonly geoC4Led: THREE.SphereGeometry;

  constructor(scene: THREE.Scene, callbacks?: OrdnanceCallbacks) {
    this.scene = scene;
    this.callbacks = callbacks;
    this.root = new THREE.Group();
    this.root.name = 'ordnance_system';
    this.scene.add(this.root);

    // Shared PBR materials
    this.matOliveDrab = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x4b5539, roughness: 0.78, metalness: 0.14,
    }));
    this.matDarkOlive = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x353c28, roughness: 0.85, metalness: 0.1,
    }));
    this.matSteel = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x7c848a, roughness: 0.36, metalness: 0.82,
    }));
    this.matDarkSteel = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x2c3035, roughness: 0.48, metalness: 0.72,
    }));
    this.matFlashBlue = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x1d4f8a, roughness: 0.55, metalness: 0.25,
    }));
    this.matBlackPolymer = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x191b1e, roughness: 0.72, metalness: 0.18,
    }));
    this.matTape = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x2a2c29, roughness: 0.65, metalness: 0.08,
    }));
    this.matWire = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xb53c2c, roughness: 0.6, metalness: 0.2,
    }));

    // Shared procedural geometries
    this.geoFragBody = this.trackGeo(new THREE.SphereGeometry(0.036, 12, 10));
    this.geoFragRib = this.trackGeo(new THREE.TorusGeometry(0.0365, 0.0025, 6, 16));
    this.geoFuseNeck = this.trackGeo(new THREE.CylinderGeometry(0.011, 0.013, 0.022, 8));
    this.geoFuseHead = this.trackGeo(new THREE.BoxGeometry(0.022, 0.014, 0.014));
    this.geoSpoon = this.trackGeo(new THREE.BoxGeometry(0.009, 0.05, 0.0045));

    this.geoFlashBody = this.trackGeo(new THREE.CylinderGeometry(0.021, 0.021, 0.112, 12));
    this.geoFlashCap = this.trackGeo(new THREE.CylinderGeometry(0.0235, 0.0235, 0.014, 6));
    this.geoFlashBand = this.trackGeo(new THREE.CylinderGeometry(0.0218, 0.0218, 0.02, 12));
    this.geoFlashVent = this.trackGeo(new THREE.CylinderGeometry(0.0038, 0.0038, 0.044, 6));

    this.geoC4Brick = this.trackGeo(new THREE.BoxGeometry(0.16, 0.054, 0.084));
    this.geoC4Strap = this.trackGeo(new THREE.BoxGeometry(0.02, 0.057, 0.087));
    this.geoC4Detonator = this.trackGeo(new THREE.BoxGeometry(0.068, 0.024, 0.046));
    this.geoC4Antenna = this.trackGeo(new THREE.CylinderGeometry(0.0022, 0.0028, 0.046, 6));
    this.geoC4Wire = this.trackGeo(new THREE.TorusGeometry(0.018, 0.0024, 6, 12, Math.PI));
    this.geoC4Led = this.trackGeo(new THREE.SphereGeometry(0.0068, 8, 8));

    // Pre-allocate grenade pools
    for (let i = 0; i < MAX_GRENADES; i++) {
      const fragMesh = this.buildFragMesh();
      fragMesh.visible = false;
      this.root.add(fragMesh);
      this.fragPool.push({
        active: false,
        kind: 'frag',
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        fuse: 0,
        bounceCooldown: 0,
        grounded: false,
        mesh: fragMesh,
      });

      const flashMesh = this.buildFlashMesh();
      flashMesh.visible = false;
      this.root.add(flashMesh);
      this.flashPool.push({
        active: false,
        kind: 'flash',
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        angVel: new THREE.Vector3(),
        fuse: 0,
        bounceCooldown: 0,
        grounded: false,
        mesh: flashMesh,
      });
    }

    // Pre-allocate C4 pool
    for (let i = 0; i < MAX_C4_CHARGES; i++) {
      const built = this.buildC4Mesh();
      built.mesh.visible = false;
      this.root.add(built.mesh);
      this.c4Pool.push({
        active: false,
        triggered: false,
        detonateTimer: 0,
        pos: new THREE.Vector3(),
        normal: new THREE.Vector3(0, 1, 0),
        mesh: built.mesh,
        ledMat: built.ledMat,
        ledLight: built.ledLight,
      });
    }

    // Pre-allocate blast dynamic lights & fireball core spheres
    const coreGeo = this.trackGeo(new THREE.SphereGeometry(0.45, 14, 10));
    for (let i = 0; i < MAX_BLAST_EFFECTS; i++) {
      const light = new THREE.PointLight(0xff9933, 0, 24, 1.8);
      light.visible = false;
      this.root.add(light);

      const coreMat = this.trackMat(new THREE.MeshBasicMaterial({
        color: 0xffd088,
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }));
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      coreMesh.visible = false;
      coreMesh.frustumCulled = false;
      this.root.add(coreMesh);

      this.blastEffects.push({
        active: false,
        age: 0,
        duration: 0.4,
        coreDuration: 0.2,
        peakIntensity: 40,
        maxCoreScale: 2.5,
        light,
        coreMesh,
        coreMat,
      });
    }

    // Pre-allocate pooled InstancedMeshes for smoke, sparks, and debris
    const smokeGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.24, 1));
    const smokeMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    }));
    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, MAX_SMOKE);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.smokeMesh);

    const sparkGeo = this.trackGeo(new THREE.BoxGeometry(0.022, 0.022, 0.16));
    const sparkMat = this.trackMat(new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }));
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, MAX_SPARKS);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.sparkMesh);

    const debrisGeo = this.trackGeo(new THREE.DodecahedronGeometry(0.044, 0));
    const debrisMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x3b3733,
      roughness: 0.9,
      metalness: 0.12,
    }));
    this.debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, MAX_DEBRIS);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.root.add(this.debrisMesh);

    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokeMesh.setMatrixAt(i, ZERO_MATRIX);
      this.smokeMesh.setColorAt(i, this.tmpColor.setHex(0x666666));
      this.smokePool.push({
        active: false,
        age: 0,
        maxAge: 1,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        startScale: 0.3,
        endScale: 2.0,
        drag: 2.2,
        rise: 0.8,
        rotY: 0,
        rotSpeed: 0,
        startColor: new THREE.Color(0x888888),
        endColor: new THREE.Color(0x2a2a2a),
      });
    }

    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, ZERO_MATRIX);
      this.sparkMesh.setColorAt(i, this.tmpColor.setHex(0xffcc66));
      this.sparkPool.push({
        active: false,
        age: 0,
        maxAge: 0.5,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        scale: 1,
        gravityScale: 0.8,
        color: new THREE.Color(0xffcc66),
      });
    }

    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisMesh.setMatrixAt(i, ZERO_MATRIX);
      this.debrisPool.push({
        active: false,
        age: 0,
        maxAge: 1.5,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        scale: 1,
      });
    }

    this.smokeMesh.instanceMatrix.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.geometries.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.materials.push(mat);
    return mat;
  }

  private buildFragMesh(): THREE.Group {
    const group = new THREE.Group();

    const body = new THREE.Mesh(this.geoFragBody, this.matOliveDrab);
    body.scale.set(1, 1.08, 1);
    group.add(body);

    const eqRib = new THREE.Mesh(this.geoFragRib, this.matDarkOlive);
    eqRib.rotation.x = Math.PI * 0.5;
    group.add(eqRib);

    const upperRib = new THREE.Mesh(this.geoFragRib, this.matDarkOlive);
    upperRib.rotation.x = Math.PI * 0.5;
    upperRib.position.y = 0.017;
    upperRib.scale.setScalar(0.86);
    group.add(upperRib);

    const lowerRib = new THREE.Mesh(this.geoFragRib, this.matDarkOlive);
    lowerRib.rotation.x = Math.PI * 0.5;
    lowerRib.position.y = -0.017;
    lowerRib.scale.setScalar(0.86);
    group.add(lowerRib);

    const neck = new THREE.Mesh(this.geoFuseNeck, this.matSteel);
    neck.position.y = 0.044;
    group.add(neck);

    const head = new THREE.Mesh(this.geoFuseHead, this.matDarkSteel);
    head.position.set(0.004, 0.058, 0);
    group.add(head);

    const spoon = new THREE.Mesh(this.geoSpoon, this.matOliveDrab);
    spoon.position.set(0.032, 0.025, 0);
    spoon.rotation.z = 0.34;
    group.add(spoon);

    return group;
  }

  private buildFlashMesh(): THREE.Group {
    const group = new THREE.Group();

    const body = new THREE.Mesh(this.geoFlashBody, this.matSteel);
    group.add(body);

    const topCap = new THREE.Mesh(this.geoFlashCap, this.matDarkSteel);
    topCap.position.y = 0.056;
    group.add(topCap);

    const bottomCap = new THREE.Mesh(this.geoFlashCap, this.matDarkSteel);
    bottomCap.position.y = -0.056;
    group.add(bottomCap);

    const blueBand = new THREE.Mesh(this.geoFlashBand, this.matFlashBlue);
    blueBand.position.y = 0.012;
    group.add(blueBand);

    const blackBand = new THREE.Mesh(this.geoFlashBand, this.matBlackPolymer);
    blackBand.position.y = -0.01;
    blackBand.scale.set(1, 0.55, 1);
    group.add(blackBand);

    // Vent ports around upper and lower steel cylinder
    for (let i = 0; i < 3; i++) {
      const angle = (i * Math.PI) / 3;
      const ventTop = new THREE.Mesh(this.geoFlashVent, this.matBlackPolymer);
      ventTop.position.y = 0.036;
      ventTop.rotation.z = Math.PI * 0.5;
      ventTop.rotation.y = angle;
      group.add(ventTop);

      const ventBot = new THREE.Mesh(this.geoFlashVent, this.matBlackPolymer);
      ventBot.position.y = -0.036;
      ventBot.rotation.z = Math.PI * 0.5;
      ventBot.rotation.y = angle + Math.PI / 6;
      group.add(ventBot);
    }

    const neck = new THREE.Mesh(this.geoFuseNeck, this.matDarkSteel);
    neck.position.y = 0.07;
    group.add(neck);

    const spoon = new THREE.Mesh(this.geoSpoon, this.matDarkSteel);
    spoon.position.set(0.025, 0.042, 0);
    spoon.rotation.z = 0.14;
    group.add(spoon);

    return group;
  }

  private buildC4Mesh(): {
    mesh: THREE.Group;
    ledMat: THREE.MeshStandardMaterial;
    ledLight: THREE.PointLight;
  } {
    const group = new THREE.Group();

    const brick = new THREE.Mesh(this.geoC4Brick, this.matOliveDrab);
    group.add(brick);

    const strapL = new THREE.Mesh(this.geoC4Strap, this.matTape);
    strapL.position.x = -0.048;
    group.add(strapL);

    const strapR = new THREE.Mesh(this.geoC4Strap, this.matTape);
    strapR.position.x = 0.048;
    group.add(strapR);

    const detPack = new THREE.Mesh(this.geoC4Detonator, this.matBlackPolymer);
    detPack.position.set(0, 0.038, 0);
    group.add(detPack);

    const antenna = new THREE.Mesh(this.geoC4Antenna, this.matDarkSteel);
    antenna.position.set(-0.024, 0.068, -0.012);
    group.add(antenna);

    const wire = new THREE.Mesh(this.geoC4Wire, this.matWire);
    wire.position.set(0.032, 0.032, 0.01);
    wire.rotation.y = 0.4;
    group.add(wire);

    const ledMat = this.trackMat(new THREE.MeshStandardMaterial({
      color: 0x330505,
      emissive: 0xff1616,
      emissiveIntensity: 0,
      roughness: 0.25,
      metalness: 0.1,
    }));
    const led = new THREE.Mesh(this.geoC4Led, ledMat);
    led.position.set(0.018, 0.052, 0.012);
    group.add(led);

    const ledLight = new THREE.PointLight(0xff1e1e, 0, 2.0, 2.0);
    ledLight.position.set(0.018, 0.075, 0.012);
    group.add(ledLight);

    return { mesh: group, ledMat, ledLight };
  }

  throwFrag(origin: THREE.Vector3, dir: THREE.Vector3, playerVel?: THREE.Vector3): boolean {
    if (this.fragCount <= 0) return false;
    const slot = this.acquireGrenade(this.fragPool);
    if (!slot) return false;

    this.fragCount--;
    this.launchGrenade(slot, origin, dir, playerVel, FRAG_FUSE_SECONDS);
    this.callbacks?.onPinPull?.();
    return true;
  }

  throwFlash(origin: THREE.Vector3, dir: THREE.Vector3, playerVel?: THREE.Vector3): boolean {
    if (this.flashCount <= 0) return false;
    const slot = this.acquireGrenade(this.flashPool);
    if (!slot) return false;

    this.flashCount--;
    this.launchGrenade(slot, origin, dir, playerVel, FLASH_FUSE_SECONDS);
    this.callbacks?.onPinPull?.();
    return true;
  }

  private acquireGrenade(pool: ActiveGrenade[]): ActiveGrenade | null {
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active) return pool[i];
    }
    return null;
  }

  private launchGrenade(
    g: ActiveGrenade,
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    playerVel: THREE.Vector3 | undefined,
    fuseSeconds: number,
  ): void {
    this.tmpDir.copy(dir);
    if (this.tmpDir.lengthSq() < 1e-6) {
      this.tmpDir.set(0, 0, -1);
    } else {
      this.tmpDir.normalize();
    }

    g.active = true;
    g.fuse = fuseSeconds;
    g.bounceCooldown = 0;
    g.grounded = false;

    // Slight forward offset from camera/hand origin
    g.pos.copy(origin).addScaledVector(this.tmpDir, 0.26);
    if (g.pos.y < GRENADE_RADIUS + 0.02) {
      g.pos.y = GRENADE_RADIUS + 0.02;
    }

    g.vel.copy(this.tmpDir).multiplyScalar(THROW_SPEED);
    g.vel.y += THROW_UP_BIAS;
    if (playerVel) {
      g.vel.addScaledVector(playerVel, PLAYER_VEL_INHERIT);
    }

    g.angVel.set(
      (Math.random() - 0.5) * 14 + 6,
      (Math.random() - 0.5) * 10,
      (Math.random() - 0.5) * 14 - 4,
    );

    g.mesh.position.copy(g.pos);
    g.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    g.mesh.visible = true;
  }

  plantC4(origin: THREE.Vector3, dir: THREE.Vector3, colliders: ColliderBox[]): boolean {
    if (this.c4Count <= 0) return false;
    let slot: PlantedC4 | null = null;
    for (let i = 0; i < this.c4Pool.length; i++) {
      if (!this.c4Pool[i].active) {
        slot = this.c4Pool[i];
        break;
      }
    }
    if (!slot) return false;

    this.tmpDir.copy(dir);
    if (this.tmpDir.lengthSq() < 1e-6) {
      this.tmpDir.set(0, 0, -1);
    } else {
      this.tmpDir.normalize();
    }

    // Raycast up to C4_PLANT_RANGE against colliders and ground plane y = 0
    let bestT = C4_PLANT_RANGE + 1;
    let foundHit = false;
    this.tmpNormal.set(0, 1, 0);

    // Check floor y = 0
    if (this.tmpDir.y < -1e-4 && origin.y >= 0) {
      const tFloor = -origin.y / this.tmpDir.y;
      if (tFloor >= 0.15 && tFloor <= C4_PLANT_RANGE) {
        bestT = tFloor;
        foundHit = true;
        this.tmpNormal.set(0, 1, 0);
      }
    }

    // Check AABB colliders
    this.computeInvDir(this.tmpDir, this.tmpInvDir);
    for (let i = 0; i < colliders.length; i++) {
      if (this.rayIntersectsBox(origin, this.tmpInvDir, colliders[i].box, bestT, this.rayHit)) {
        if (this.rayHit.t >= 0.12 && this.rayHit.t < bestT) {
          bestT = this.rayHit.t;
          foundHit = true;
          this.tmpNormal.set(this.rayHit.nx, this.rayHit.ny, this.rayHit.nz);
        }
      }
    }

    if (foundHit) {
      slot.pos.copy(origin).addScaledVector(this.tmpDir, bestT);
      slot.pos.addScaledVector(this.tmpNormal, C4_HALF_THICKNESS);
      slot.normal.copy(this.tmpNormal);
    } else {
      // Fallback: drop/stick to floor ~2.2m ahead along horizontal look vector
      this.tmpV1.set(this.tmpDir.x, 0, this.tmpDir.z);
      if (this.tmpV1.lengthSq() < 1e-5) {
        this.tmpV1.set(0, 0, -1);
      } else {
        this.tmpV1.normalize();
      }

      // Prevent placing inside a wall along the horizontal projection
      let dropDist = C4_FALLBACK_DIST;
      this.computeInvDir(this.tmpV1, this.tmpInvDir);
      this.tmpV2.set(origin.x, Math.max(0.4, origin.y * 0.5), origin.z);
      for (let i = 0; i < colliders.length; i++) {
        if (this.rayIntersectsBox(this.tmpV2, this.tmpInvDir, colliders[i].box, dropDist, this.rayHit)) {
          if (this.rayHit.t > 0.2 && this.rayHit.t < dropDist) {
            dropDist = Math.max(0.35, this.rayHit.t - 0.15);
          }
        }
      }

      slot.pos.set(
        origin.x + this.tmpV1.x * dropDist,
        C4_HALF_THICKNESS,
        origin.z + this.tmpV1.z * dropDist,
      );
      slot.normal.set(0, 1, 0);
    }

    this.c4Count--;
    slot.active = true;
    slot.triggered = false;
    slot.detonateTimer = 0;

    // Orient C4 cleanly aligned to surface normal
    slot.mesh.position.copy(slot.pos);
    if (slot.normal.y < -0.999) {
      slot.mesh.quaternion.setFromAxisAngle(Z_AXIS, Math.PI);
    } else {
      slot.mesh.quaternion.setFromUnitVectors(WORLD_UP, slot.normal);
    }
    // Slight yaw alignment toward player horizontal direction when on floor/ceiling
    if (Math.abs(slot.normal.y) > 0.7) {
      const yaw = Math.atan2(this.tmpDir.x, this.tmpDir.z);
      this.tmpQuat.setFromAxisAngle(slot.normal, yaw);
      slot.mesh.quaternion.premultiply(this.tmpQuat);
    }

    slot.ledMat.emissiveIntensity = 3.2;
    slot.ledLight.intensity = 1.0;
    slot.mesh.visible = true;

    this.callbacks?.onC4Plant?.(slot.pos.clone());
    return true;
  }

  detonateC4(): boolean {
    let triggeredCount = 0;
    for (let i = 0; i < this.c4Pool.length; i++) {
      const c4 = this.c4Pool[i];
      if (c4.active && !c4.triggered) {
        c4.triggered = true;
        c4.detonateTimer = C4_INITIAL_DETONATE_DELAY + triggeredCount * C4_STAGGER_SECONDS;
        triggeredCount++;
      }
    }
    if (triggeredCount === 0) return false;

    this.callbacks?.onC4Clacker?.();
    return true;
  }

  getHudState(): OrdnanceHudState {
    let plantedC4Count = 0;
    for (let i = 0; i < this.c4Pool.length; i++) {
      if (this.c4Pool[i].active && !this.c4Pool[i].triggered) {
        plantedC4Count++;
      }
    }
    return {
      fragCount: this.fragCount,
      flashCount: this.flashCount,
      c4Count: this.c4Count,
      plantedC4Count,
    };
  }

  update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    colliders: ColliderBox[],
  ): void {
    const clampedDt = Math.min(Math.max(dt, 0), 0.05);
    if (clampedDt <= 0) return;

    // 1. Update active M67 frags & M84 flashbangs
    this.updateGrenadePool(this.fragPool, clampedDt, playerPos, playerForward, colliders);
    this.updateGrenadePool(this.flashPool, clampedDt, playerPos, playerForward, colliders);

    // 2. Update planted C4 charges (blinking armed LED & staggered detonation)
    for (let i = 0; i < this.c4Pool.length; i++) {
      const c4 = this.c4Pool[i];
      if (!c4.active) continue;

      if (c4.triggered) {
        // Rapid armed strobe during stagger delay
        const rapidOn = Math.sin(elapsed * 75) > 0;
        c4.ledMat.emissiveIntensity = rapidOn ? 6.0 : 0.4;
        c4.ledLight.intensity = rapidOn ? 2.2 : 0.2;

        c4.detonateTimer -= clampedDt;
        if (c4.detonateTimer <= 0) {
          this.detonateC4Charge(c4, playerPos, colliders);
        }
      } else {
        // Steady tactical armed blink (~1.8 Hz, crisp short pulse)
        const blinkPhase = (elapsed * 1.8 + i * 0.37) % 1.0;
        const blinkOn = blinkPhase < 0.22;
        c4.ledMat.emissiveIntensity = blinkOn ? 4.2 : 0.08;
        c4.ledLight.intensity = blinkOn ? 1.15 : 0.0;
      }
    }

    // 3. Update active blast lights & fireball cores
    this.updateBlastEffects(clampedDt);

    // 4. Update pooled particles (smoke, sparks, debris)
    this.updateSmoke(clampedDt);
    this.updateSparks(clampedDt);
    this.updateDebris(clampedDt);
  }

  private updateGrenadePool(
    pool: ActiveGrenade[],
    dt: number,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    colliders: ColliderBox[],
  ): void {
    const substeps = Math.max(1, Math.ceil(dt / MAX_PHYSICS_SUBSTEP));
    const h = dt / substeps;

    for (let i = 0; i < pool.length; i++) {
      const g = pool[i];
      if (!g.active) continue;

      if (g.bounceCooldown > 0) {
        g.bounceCooldown -= dt;
      }

      for (let s = 0; s < substeps; s++) {
        this.stepGrenadePhysics(g, h, colliders);
      }

      // Sync visual transform
      g.mesh.position.copy(g.pos);
      g.mesh.rotation.x += g.angVel.x * dt;
      g.mesh.rotation.y += g.angVel.y * dt;
      g.mesh.rotation.z += g.angVel.z * dt;

      // Countdown fuse
      g.fuse -= dt;
      if (g.fuse <= 0) {
        g.active = false;
        g.mesh.visible = false;
        if (g.kind === 'frag') {
          this.detonateFrag(g.pos, playerPos, colliders);
        } else {
          this.detonateFlash(g.pos, playerPos, playerForward, colliders);
        }
      }
    }
  }

  private stepGrenadePhysics(g: ActiveGrenade, h: number, colliders: ColliderBox[]): void {
    g.vel.y += GRAVITY * h;
    g.pos.addScaledVector(g.vel, h);
    g.grounded = false;

    // Floor plane fallback (y = 0)
    if (g.pos.y < GRENADE_RADIUS) {
      g.pos.y = GRENADE_RADIUS;
      this.tmpNormal.set(0, 1, 0);
      this.resolveBounce(g, this.tmpNormal);
    }

    // AABB collider sphere-vs-box resolution
    const r = GRENADE_RADIUS;
    const rSq = r * r;

    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i].box;
      // Broadphase reject
      if (
        g.pos.x + r < box.min.x || g.pos.x - r > box.max.x ||
        g.pos.y + r < box.min.y || g.pos.y - r > box.max.y ||
        g.pos.z + r < box.min.z || g.pos.z - r > box.max.z
      ) {
        continue;
      }

      // Closest point on AABB to sphere center
      const cx = THREE.MathUtils.clamp(g.pos.x, box.min.x, box.max.x);
      const cy = THREE.MathUtils.clamp(g.pos.y, box.min.y, box.max.y);
      const cz = THREE.MathUtils.clamp(g.pos.z, box.min.z, box.max.z);

      const dx = g.pos.x - cx;
      const dy = g.pos.y - cy;
      const dz = g.pos.z - cz;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq >= rSq) continue;

      if (distSq > 1e-10) {
        const dist = Math.sqrt(distSq);
        const invDist = 1 / dist;
        this.tmpNormal.set(dx * invDist, dy * invDist, dz * invDist);
        const penetration = r - dist;
        g.pos.addScaledVector(this.tmpNormal, penetration);
      } else {
        // Sphere center penetrated inside box: eject along shallowest axis
        const dMinX = Math.abs(g.pos.x - box.min.x);
        const dMaxX = Math.abs(box.max.x - g.pos.x);
        const dMinY = Math.abs(g.pos.y - box.min.y);
        const dMaxY = Math.abs(box.max.y - g.pos.y);
        const dMinZ = Math.abs(g.pos.z - box.min.z);
        const dMaxZ = Math.abs(box.max.z - g.pos.z);

        let minPen = dMinX;
        this.tmpNormal.set(-1, 0, 0);
        if (dMaxX < minPen) { minPen = dMaxX; this.tmpNormal.set(1, 0, 0); }
        if (dMinY < minPen) { minPen = dMinY; this.tmpNormal.set(0, -1, 0); }
        if (dMaxY < minPen) { minPen = dMaxY; this.tmpNormal.set(0, 1, 0); }
        if (dMinZ < minPen) { minPen = dMinZ; this.tmpNormal.set(0, 0, -1); }
        if (dMaxZ < minPen) { minPen = dMaxZ; this.tmpNormal.set(0, 0, 1); }

        g.pos.addScaledVector(this.tmpNormal, minPen + r);
      }

      this.resolveBounce(g, this.tmpNormal);
    }

    // Rolling friction & angular damping when grounded
    if (g.grounded) {
      const damp = Math.exp(-ROLL_FRICTION * h);
      g.vel.x *= damp;
      g.vel.z *= damp;
      if (Math.abs(g.vel.x) < 0.03) g.vel.x = 0;
      if (Math.abs(g.vel.z) < 0.03) g.vel.z = 0;

      // Roll spin matched roughly to ground speed, decaying to rest
      g.angVel.set(g.vel.z / GRENADE_RADIUS * 0.45, g.angVel.y * damp, -g.vel.x / GRENADE_RADIUS * 0.45);
      if (g.vel.x === 0 && g.vel.z === 0) {
        g.angVel.multiplyScalar(damp);
      }
    } else {
      // Mild aerodynamic spin drag
      const airDamp = Math.exp(-0.35 * h);
      g.angVel.multiplyScalar(airDamp);
    }
  }

  private resolveBounce(g: ActiveGrenade, normal: THREE.Vector3): void {
    const vDotN = g.vel.dot(normal);
    if (normal.y > 0.65 && Math.abs(vDotN) < 0.45) {
      g.grounded = true;
    }

    if (vDotN >= 0) return;

    const impactSpeed = -vDotN;

    // Reflect normal velocity with restitution; kill tiny micro-bounces
    const bounceRestitution = impactSpeed < 0.55 ? 0 : RESTITUTION;
    g.vel.addScaledVector(normal, -(1 + bounceRestitution) * vDotN);

    // Tangential friction on impact
    const newNormalSpeed = g.vel.dot(normal);
    this.tmpV5.copy(g.vel).addScaledVector(normal, -newNormalSpeed);
    g.vel.addScaledVector(this.tmpV5, -BOUNCE_TANGENTIAL_DAMP);

    // Impart tumble spin from tangential hit
    g.angVel.multiplyScalar(0.68);
    g.angVel.x += (this.tmpV5.z * 3.5);
    g.angVel.z -= (this.tmpV5.x * 3.5);

    if (impactSpeed > 0.65 && g.bounceCooldown <= 0) {
      g.bounceCooldown = 0.065;
      const intensity = THREE.MathUtils.clamp((impactSpeed - 0.5) / 10.0, 0.08, 1.0);
      this.callbacks?.onBounce?.(intensity);
    }
  }

  private detonateFrag(
    pos: THREE.Vector3,
    playerPos: THREE.Vector3,
    colliders: ColliderBox[],
  ): void {
    const distToPlayer = pos.distanceTo(playerPos);
    this.tmpV1.copy(pos);
    this.tmpV1.y += 0.12;
    const los = this.hasLineOfSight(this.tmpV1, playerPos, colliders);

    let playerDamage = 0;
    if (distToPlayer < 7.5) {
      const t = 1 - distToPlayer / 7.5;
      const baseDamage = 85 * Math.pow(t, 1.35);
      if (los) {
        playerDamage = baseDamage;
      } else if (distToPlayer < 5.5) {
        playerDamage = baseDamage * 0.22;
      }
    }

    let shockIntensity = 0;
    if (distToPlayer < 16.0) {
      const t = 1 - distToPlayer / 16.0;
      shockIntensity = THREE.MathUtils.clamp(Math.pow(t, 1.2) * (los ? 1.0 : 0.65), 0, 1);
    }

    // Dynamic fireball light & core
    this.spawnBlastEffect(pos, 0xff9a3c, 0xffd78a, 46, 22, 0.44, 0.22, 2.7);

    // Pooled frag particle burst (sparks, debris, smoke)
    this.tmpNormal.set(0, 1, 0);
    this.spawnExplosionParticles(pos, this.tmpNormal, 'frag');

    this.callbacks?.onFragExplode?.(pos.clone(), distToPlayer, playerDamage, shockIntensity);
  }

  private detonateFlash(
    pos: THREE.Vector3,
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    colliders: ColliderBox[],
  ): void {
    const distToPlayer = pos.distanceTo(playerPos);
    this.tmpV1.copy(pos);
    this.tmpV1.y += 0.12;
    const los = this.hasLineOfSight(this.tmpV1, playerPos, colliders);

    let flashIntensity = 0;
    if (distToPlayer < 16.0) {
      const distFactor = Math.pow(THREE.MathUtils.clamp(1 - distToPlayer / 16.0, 0, 1), 0.75);
      if (los) {
        // Compute player look-angle toward flashbang
        this.tmpV2.copy(pos).sub(playerPos);
        if (this.tmpV2.lengthSq() > 1e-6) {
          this.tmpV2.normalize();
        } else {
          this.tmpV2.copy(playerForward);
        }
        this.tmpV3.copy(playerForward);
        if (this.tmpV3.lengthSq() > 1e-6) {
          this.tmpV3.normalize();
        } else {
          this.tmpV3.set(0, 0, -1);
        }
        const lookDot = THREE.MathUtils.clamp(this.tmpV3.dot(this.tmpV2), -1, 1);
        // Full flash when looking toward it, ~0.35 partial flash when turned away
        let angleFactor: number;
        if (lookDot >= 0.4) {
          angleFactor = 1.0;
        } else if (lookDot > -0.2) {
          angleFactor = THREE.MathUtils.lerp(0.35, 1.0, (lookDot + 0.2) / 0.6);
        } else {
          angleFactor = 0.35;
        }
        flashIntensity = THREE.MathUtils.clamp(distFactor * angleFactor, 0, 1);
      } else {
        // Minimal bleed behind solid cover
        flashIntensity = THREE.MathUtils.clamp(distFactor * 0.1, 0, 0.1);
      }
    }

    // Intense magnesium white flash PointLight + brief crisp core
    this.spawnBlastEffect(pos, 0xffffff, 0xf2f8ff, 95, 30, 0.24, 0.12, 2.2);

    // Crisp magnesium smoke pop & white sparks
    this.tmpNormal.set(0, 1, 0);
    this.spawnExplosionParticles(pos, this.tmpNormal, 'flash');

    this.callbacks?.onFlashExplode?.(pos.clone(), distToPlayer, flashIntensity);
  }

  private detonateC4Charge(
    c4: PlantedC4,
    playerPos: THREE.Vector3,
    colliders: ColliderBox[],
  ): void {
    c4.active = false;
    c4.triggered = false;
    c4.mesh.visible = false;
    c4.ledMat.emissiveIntensity = 0;
    c4.ledLight.intensity = 0;

    const pos = c4.pos;
    const distToPlayer = pos.distanceTo(playerPos);

    // Offset LOS origin slightly along surface normal so wall-mounted C4 does not self-occlude
    this.tmpV1.copy(pos).addScaledVector(c4.normal, 0.16);
    const los = this.hasLineOfSight(this.tmpV1, playerPos, colliders);

    let playerDamage = 0;
    if (distToPlayer < 9.5) {
      const t = 1 - distToPlayer / 9.5;
      const baseDamage = 110 * Math.pow(t, 1.25);
      if (los) {
        playerDamage = baseDamage;
      } else if (distToPlayer < 7.0) {
        playerDamage = baseDamage * 0.28;
      }
    }

    let shockIntensity = 0;
    if (distToPlayer < 20.0) {
      const t = 1 - distToPlayer / 20.0;
      shockIntensity = THREE.MathUtils.clamp(Math.pow(t, 1.1) * (los ? 1.0 : 0.72), 0, 1);
    }

    // Massive breaching fireball light & core
    this.spawnBlastEffect(this.tmpV1, 0xff7b24, 0xffc872, 78, 32, 0.62, 0.32, 4.1);

    // Heavy breaching debris/dust/fire plume biased along surface normal
    this.spawnExplosionParticles(this.tmpV1, c4.normal, 'c4');

    this.callbacks?.onC4Explode?.(pos.clone(), distToPlayer, playerDamage, shockIntensity);
  }

  private spawnBlastEffect(
    pos: THREE.Vector3,
    lightColorHex: number,
    coreColorHex: number,
    peakIntensity: number,
    distance: number,
    duration: number,
    coreDuration: number,
    maxCoreScale: number,
  ): void {
    // Reuse inactive slot or oldest active slot
    let slot = this.blastEffects[0];
    for (let i = 0; i < this.blastEffects.length; i++) {
      const b = this.blastEffects[i];
      if (!b.active) {
        slot = b;
        break;
      }
      if (b.age > slot.age) {
        slot = b;
      }
    }

    slot.active = true;
    slot.age = 0;
    slot.duration = duration;
    slot.coreDuration = coreDuration;
    slot.peakIntensity = peakIntensity;
    slot.maxCoreScale = maxCoreScale;

    slot.light.color.setHex(lightColorHex);
    slot.light.distance = distance;
    slot.light.intensity = peakIntensity;
    slot.light.position.copy(pos);
    slot.light.visible = true;

    slot.coreMat.color.setHex(coreColorHex);
    slot.coreMat.opacity = 0.95;
    slot.coreMesh.position.copy(pos);
    slot.coreMesh.scale.setScalar(0.35);
    slot.coreMesh.visible = true;
  }

  private updateBlastEffects(dt: number): void {
    for (let i = 0; i < this.blastEffects.length; i++) {
      const b = this.blastEffects[i];
      if (!b.active) continue;

      b.age += dt;
      if (b.age >= b.duration) {
        b.active = false;
        b.light.intensity = 0;
        b.light.visible = false;
        b.coreMesh.visible = false;
        continue;
      }

      const t = b.age / b.duration;
      // Fast exponential-like decay
      const decay = (1 - t) * (1 - t) * (1 - 0.35 * t);
      b.light.intensity = b.peakIntensity * decay;

      if (b.age < b.coreDuration) {
        const ct = b.age / b.coreDuration;
        const scale = THREE.MathUtils.lerp(0.35, b.maxCoreScale, Math.sqrt(ct));
        b.coreMesh.scale.setScalar(scale);
        b.coreMat.opacity = (1 - ct) * (1 - ct) * 0.92;
      } else {
        b.coreMesh.visible = false;
      }
    }
  }

  private spawnExplosionParticles(
    pos: THREE.Vector3,
    normal: THREE.Vector3,
    kind: 'frag' | 'flash' | 'c4',
  ): void {
    const isFlash = kind === 'flash';
    const isC4 = kind === 'c4';

    const smokeCount = isFlash ? 14 : isC4 ? 32 : 22;
    const sparkCount = isFlash ? 28 : isC4 ? 54 : 38;
    const debrisCount = isFlash ? 0 : isC4 ? 38 : 22;

    // Smoke puffs
    for (let i = 0; i < smokeCount; i++) {
      const p = this.smokePool[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;

      p.active = true;
      p.age = 0;
      p.maxAge = isFlash
        ? 0.65 + Math.random() * 0.55
        : isC4
          ? 1.7 + Math.random() * 1.4
          : 1.2 + Math.random() * 1.1;

      this.randomHemisphereDir(normal, this.tmpV2);
      const speed = isFlash
        ? 1.8 + Math.random() * 2.8
        : isC4
          ? 2.8 + Math.random() * 6.5
          : 2.0 + Math.random() * 4.5;

      p.pos.copy(pos).addScaledVector(this.tmpV2, 0.12 + Math.random() * 0.22);
      p.vel.copy(this.tmpV2).multiplyScalar(speed);
      p.startScale = isFlash ? 0.35 : isC4 ? 0.7 : 0.5;
      p.endScale = isFlash
        ? 1.4 + Math.random() * 0.7
        : isC4
          ? 3.1 + Math.random() * 1.8
          : 2.1 + Math.random() * 1.2;
      p.drag = isFlash ? 3.8 : 2.3;
      p.rise = isFlash ? 0.7 : isC4 ? 1.35 : 1.05;
      p.rotY = Math.random() * Math.PI * 2;
      p.rotSpeed = (Math.random() - 0.5) * 2.4;

      if (isFlash) {
        p.startColor.setHex(0xf6fbff);
        p.endColor.setHex(0xb8c4cf);
      } else if (isC4) {
        p.startColor.setHex(i < 10 ? 0xff8b38 : 0x6b6054);
        p.endColor.setHex(0x282624);
      } else {
        p.startColor.setHex(i < 7 ? 0xff9a44 : 0x5c5854);
        p.endColor.setHex(0x232324);
      }
    }

    // Sparks
    for (let i = 0; i < sparkCount; i++) {
      const p = this.sparkPool[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;

      p.active = true;
      p.age = 0;
      p.maxAge = isFlash
        ? 0.16 + Math.random() * 0.22
        : isC4
          ? 0.32 + Math.random() * 0.52
          : 0.24 + Math.random() * 0.42;

      this.randomHemisphereDir(normal, this.tmpV2);
      const speed = isFlash
        ? 7.0 + Math.random() * 11.0
        : isC4
          ? 8.0 + Math.random() * 16.0
          : 7.0 + Math.random() * 13.0;

      p.pos.copy(pos).addScaledVector(this.tmpV2, 0.08);
      p.vel.copy(this.tmpV2).multiplyScalar(speed);
      p.scale = isC4 ? 1.0 + Math.random() * 0.9 : 0.75 + Math.random() * 0.7;
      p.gravityScale = isFlash ? 0.35 : 0.85;

      if (isFlash) {
        p.color.setHex(0xeef7ff);
      } else {
        p.color.setHex(Math.random() < 0.45 ? 0xffe08a : 0xff7c24);
      }
    }

    // Heavy debris chunks (frag & C4)
    for (let i = 0; i < debrisCount; i++) {
      const p = this.debrisPool[this.debrisCursor];
      this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;

      p.active = true;
      p.age = 0;
      p.maxAge = isC4 ? 1.4 + Math.random() * 1.2 : 1.0 + Math.random() * 0.9;

      this.randomHemisphereDir(normal, this.tmpV2);
      const speed = isC4 ? 5.5 + Math.random() * 11.5 : 4.5 + Math.random() * 8.5;

      p.pos.copy(pos).addScaledVector(this.tmpV2, 0.1);
      p.vel.copy(this.tmpV2).multiplyScalar(speed);
      p.vel.y += 1.5 + Math.random() * 2.5;
      p.rot.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      p.angVel.set(
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
      );
      p.scale = isC4 ? 0.8 + Math.random() * 1.5 : 0.6 + Math.random() * 1.0;
    }
  }

  private randomHemisphereDir(normal: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const theta = Math.random() * Math.PI * 2;
    const u = Math.random() * 2 - 1;
    const r = Math.sqrt(Math.max(0, 1 - u * u));
    out.set(r * Math.cos(theta), u, r * Math.sin(theta));
    // Bias outward along surface normal so wall/floor blasts eject into open space
    if (out.dot(normal) < 0) {
      out.addScaledVector(normal, -1.6 * out.dot(normal));
    }
    out.addScaledVector(normal, 0.35);
    return out.normalize();
  }

  private updateSmoke(dt: number): void {
    let anyDirty = false;
    for (let i = 0; i < MAX_SMOKE; i++) {
      const p = this.smokePool[i];
      if (!p.active) continue;

      anyDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.smokeMesh.setMatrixAt(i, ZERO_MATRIX);
        continue;
      }

      const t = p.age / p.maxAge;
      const damp = Math.exp(-p.drag * dt);
      p.vel.multiplyScalar(damp);
      p.vel.y += p.rise * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.rotY += p.rotSpeed * dt;

      // Expand rapidly, then shrink cleanly to zero near end-of-life
      const growScale = THREE.MathUtils.lerp(p.startScale, p.endScale, Math.sqrt(t));
      const fadeEnvelope = t > 0.65 ? Math.max(0, 1 - (t - 0.65) / 0.35) : 1.0;
      const s = growScale * fadeEnvelope;

      this.tmpEuler.set(0, p.rotY, p.rotY * 0.5);
      this.tmpQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.set(s, s * 0.88, s);
      this.tmpMatrix.compose(p.pos, this.tmpQuat, this.tmpScale);
      this.smokeMesh.setMatrixAt(i, this.tmpMatrix);

      this.tmpColor.copy(p.startColor).lerp(p.endColor, Math.min(1, t * 1.4));
      this.smokeMesh.setColorAt(i, this.tmpColor);
    }

    if (anyDirty) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      if (this.smokeMesh.instanceColor) {
        this.smokeMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private updateSparks(dt: number): void {
    let anyDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const p = this.sparkPool[i];
      if (!p.active) continue;

      anyDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.sparkMesh.setMatrixAt(i, ZERO_MATRIX);
        continue;
      }

      const t = p.age / p.maxAge;
      p.vel.y += GRAVITY * p.gravityScale * dt;
      p.vel.multiplyScalar(Math.exp(-1.6 * dt));
      p.pos.addScaledVector(p.vel, dt);

      if (p.pos.y < 0.02) {
        p.pos.y = 0.02;
        p.vel.y = Math.abs(p.vel.y) * 0.35;
        p.vel.x *= 0.65;
        p.vel.z *= 0.65;
      }

      const speed = p.vel.length();
      if (speed > 0.05) {
        this.tmpV4.copy(p.vel).divideScalar(speed);
        this.tmpQuat.setFromUnitVectors(Z_AXIS, this.tmpV4);
      } else {
        this.tmpQuat.identity();
      }

      const fade = 1 - t;
      const streak = THREE.MathUtils.clamp(speed * 0.08, 0.3, 2.6) * p.scale * fade;
      const width = p.scale * fade;
      this.tmpScale.set(width, width, streak);
      this.tmpMatrix.compose(p.pos, this.tmpQuat, this.tmpScale);
      this.sparkMesh.setMatrixAt(i, this.tmpMatrix);
      this.sparkMesh.setColorAt(i, p.color);
    }

    if (anyDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkMesh.instanceColor) {
        this.sparkMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private updateDebris(dt: number): void {
    let anyDirty = false;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const p = this.debrisPool[i];
      if (!p.active) continue;

      anyDirty = true;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        this.debrisMesh.setMatrixAt(i, ZERO_MATRIX);
        continue;
      }

      const t = p.age / p.maxAge;
      p.vel.y += GRAVITY * dt;
      p.pos.addScaledVector(p.vel, dt);

      if (p.pos.y < 0.035) {
        p.pos.y = 0.035;
        if (p.vel.y < -0.5) {
          p.vel.y = -p.vel.y * 0.32;
        } else {
          p.vel.y = 0;
        }
        p.vel.x *= 0.72;
        p.vel.z *= 0.72;
        p.angVel.multiplyScalar(0.75);
      }

      p.rot.x += p.angVel.x * dt;
      p.rot.y += p.angVel.y * dt;
      p.rot.z += p.angVel.z * dt;

      const fade = t > 0.75 ? Math.max(0, 1 - (t - 0.75) / 0.25) : 1.0;
      const s = p.scale * fade;
      this.tmpQuat.setFromEuler(p.rot);
      this.tmpScale.set(s, s * 0.72, s * 1.15);
      this.tmpMatrix.compose(p.pos, this.tmpQuat, this.tmpScale);
      this.debrisMesh.setMatrixAt(i, this.tmpMatrix);
    }

    if (anyDirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private hasLineOfSight(
    from: THREE.Vector3,
    to: THREE.Vector3,
    colliders: ColliderBox[],
  ): boolean {
    this.tmpV4.copy(to).sub(from);
    const dist = this.tmpV4.length();
    if (dist < 0.12) return true;

    this.tmpV4.divideScalar(dist);
    this.computeInvDir(this.tmpV4, this.tmpInvDir);

    const maxT = dist - 0.08;
    for (let i = 0; i < colliders.length; i++) {
      if (this.rayIntersectsBox(from, this.tmpInvDir, colliders[i].box, maxT, this.rayHit)) {
        if (this.rayHit.t > 0.05 && this.rayHit.t < maxT) {
          return false;
        }
      }
    }
    return true;
  }

  private computeInvDir(dir: THREE.Vector3, out: THREE.Vector3): void {
    out.set(
      Math.abs(dir.x) > 1e-8 ? 1 / dir.x : 1e8 * (dir.x >= 0 ? 1 : -1),
      Math.abs(dir.y) > 1e-8 ? 1 / dir.y : 1e8 * (dir.y >= 0 ? 1 : -1),
      Math.abs(dir.z) > 1e-8 ? 1 / dir.z : 1e8 * (dir.z >= 0 ? 1 : -1),
    );
  }

  private rayIntersectsBox(
    origin: THREE.Vector3,
    invDir: THREE.Vector3,
    box: THREE.Box3,
    maxDist: number,
    out: RayHitResult,
  ): boolean {
    const t1 = (box.min.x - origin.x) * invDir.x;
    const t2 = (box.max.x - origin.x) * invDir.x;
    const t3 = (box.min.y - origin.y) * invDir.y;
    const t4 = (box.max.y - origin.y) * invDir.y;
    const t5 = (box.min.z - origin.z) * invDir.z;
    const t6 = (box.max.z - origin.z) * invDir.z;

    const tminX = Math.min(t1, t2);
    const tmaxX = Math.max(t1, t2);
    const tminY = Math.min(t3, t4);
    const tmaxY = Math.max(t3, t4);
    const tminZ = Math.min(t5, t6);
    const tmaxZ = Math.max(t5, t6);

    const tmin = Math.max(tminX, tminY, tminZ);
    const tmax = Math.min(tmaxX, tmaxY, tmaxZ);

    if (tmax < 0 || tmin > tmax || tmin > maxDist) {
      out.hit = false;
      return false;
    }

    const hitT = tmin >= 0 ? tmin : tmax;
    if (hitT < 0 || hitT > maxDist) {
      out.hit = false;
      return false;
    }

    out.hit = true;
    out.t = hitT;

    if (tmin === tminX) {
      out.nx = invDir.x < 0 ? 1 : -1;
      out.ny = 0;
      out.nz = 0;
    } else if (tmin === tminY) {
      out.nx = 0;
      out.ny = invDir.y < 0 ? 1 : -1;
      out.nz = 0;
    } else {
      out.nx = 0;
      out.ny = 0;
      out.nz = invDir.z < 0 ? 1 : -1;
    }

    return true;
  }

  setLoadout(fragCount: number, flashCount: number, c4Count: number): void {
    this.fragCount = Math.max(0, Math.round(fragCount));
    this.flashCount = Math.max(0, Math.round(flashCount));
    this.c4Count = Math.max(0, Math.round(c4Count));
  }

  reset(): void {
    this.fragCount = INITIAL_FRAG_COUNT;
    this.flashCount = INITIAL_FLASH_COUNT;
    this.c4Count = INITIAL_C4_COUNT;

    for (let i = 0; i < this.fragPool.length; i++) {
      this.fragPool[i].active = false;
      this.fragPool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.flashPool.length; i++) {
      this.flashPool[i].active = false;
      this.flashPool[i].mesh.visible = false;
    }
    for (let i = 0; i < this.c4Pool.length; i++) {
      const c4 = this.c4Pool[i];
      c4.active = false;
      c4.triggered = false;
      c4.detonateTimer = 0;
      c4.mesh.visible = false;
      c4.ledMat.emissiveIntensity = 0;
      c4.ledLight.intensity = 0;
    }
    for (let i = 0; i < this.blastEffects.length; i++) {
      const b = this.blastEffects[i];
      b.active = false;
      b.light.intensity = 0;
      b.light.visible = false;
      b.coreMesh.visible = false;
    }
    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokePool[i].active = false;
      this.smokeMesh.setMatrixAt(i, ZERO_MATRIX);
    }
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkPool[i].active = false;
      this.sparkMesh.setMatrixAt(i, ZERO_MATRIX);
    }
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisPool[i].active = false;
      this.debrisMesh.setMatrixAt(i, ZERO_MATRIX);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.reset();
    for (let i = 0; i < this.geometries.length; i++) {
      this.geometries[i].dispose();
    }
    for (let i = 0; i < this.materials.length; i++) {
      this.materials[i].dispose();
    }
    this.geometries.length = 0;
    this.materials.length = 0;
    this.smokeMesh.dispose();
    this.sparkMesh.dispose();
    this.debrisMesh.dispose();
    this.scene.remove(this.root);
  }
}
