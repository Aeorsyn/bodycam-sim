import * as THREE from 'three';
import type { BallisticProfile, BulletHitEvent, HitZone } from '../types/bodycam';

export type ProfileName = 'pistol' | 'carbine' | 'enemy';

export const BALLISTIC_PROFILES: Record<ProfileName, BallisticProfile> = {
  // 9mm pistol
  pistol: {
    muzzleVelocity: 380, damage: 28, headMultiplier: 2.5, limbMultiplier: 0.7,
    spreadMoa: 0.15, gravity: 9.81, falloffStart: 25, falloffEnd: 90, penetration: 0.45,
  },
  // 5.56 carbine
  carbine: {
    muzzleVelocity: 880, damage: 34, headMultiplier: 2.5, limbMultiplier: 0.75,
    spreadMoa: 0.08, gravity: 9.81, falloffStart: 60, falloffEnd: 300, penetration: 0.8,
  },
  // enemy 9mm-like, low damage vs player
  enemy: {
    muzzleVelocity: 360, damage: 9, headMultiplier: 2.0, limbMultiplier: 0.8,
    spreadMoa: 0.9, gravity: 9.81, falloffStart: 20, falloffEnd: 80, penetration: 0.3,
  },
};

const MAX_BULLETS = 64;
const MAX_SUBSTEP = 0.008;
const MAX_LIFE = 4;
const MAX_RANGE = 600;
const NEAR_MISS_RADIUS = 2.5;
const RICOCHET_ANGLE = (15 * Math.PI) / 180;
const THIN_THRESHOLD = 0.15;
const TRACER_LEN = 3;
const MUZZLE_BACKOFF_PISTOL = 0.55;
const MUZZLE_BACKOFF_CARBINE = 0.85;

interface Bullet {
  alive: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  profile: BallisticProfile;
  fromPlayer: boolean;
  travelled: number;
  life: number;
  maxLife: number;
  dmgScale: number;
  nearMissed: boolean;
  canRicochet: boolean;
  age: number; // spawn order
  mesh: THREE.Mesh;
}

type PlayerInfo = { position: THREE.Vector3; radius: number; height: number } | null;
type NearMiss = { point: THREE.Vector3; distance: number };

export class BallisticsSystem {
  private scene: THREE.Scene;
  private bullets: Bullet[] = [];
  private raycaster = new THREE.Raycaster();
  private geo = new THREE.BoxGeometry(1, 1, 1);
  private matPlayer = new THREE.MeshBasicMaterial({
    color: 0xffb020, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  private matEnemy = new THREE.MeshBasicMaterial({
    color: 0xff3a10, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  private counter = 0;

  // scratch
  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();
  private tmpV3 = new THREE.Vector3();
  private seg = new THREE.Vector3();
  private n = new THREE.Vector3();
  private nm = new THREE.Matrix3();
  private box = new THREE.Box3();
  private size = new THREE.Vector3();
  private zAxis = new THREE.Vector3(0, 0, 1);
  private capA = new THREE.Vector3();
  private capD = new THREE.Vector3();
  private ptB = new THREE.Vector3();
  private ptC = new THREE.Vector3();
  private rayOrigin = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    for (let i = 0; i < MAX_BULLETS; i++) {
      const mesh = new THREE.Mesh(this.geo, this.matPlayer);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
      this.bullets.push({
        alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        profile: BALLISTIC_PROFILES.pistol, fromPlayer: true, travelled: 0, life: 0,
        maxLife: MAX_LIFE, dmgScale: 1, nearMissed: false, canRicochet: true, age: 0, mesh,
      });
    }
  }

  private acquire(): Bullet {
    let oldest: Bullet = this.bullets[0];
    for (const b of this.bullets) {
      if (!b.alive) return b;
      if (b.age < oldest.age) oldest = b;
    }
    return oldest;
  }

  private launch(origin: THREE.Vector3, dir: THREE.Vector3, speed: number, profile: BallisticProfile,
    fromPlayer: boolean, dmgScale: number, canRicochet: boolean, maxLife: number): void {
    const b = this.acquire();
    b.alive = true;
    b.pos.copy(origin);
    b.vel.copy(dir).normalize().multiplyScalar(speed);
    b.profile = profile;
    b.fromPlayer = fromPlayer;
    b.travelled = 0;
    b.life = 0;
    b.maxLife = maxLife;
    b.dmgScale = dmgScale;
    b.nearMissed = false;
    b.canRicochet = canRicochet;
    b.age = ++this.counter;
    b.mesh.material = fromPlayer ? this.matPlayer : this.matEnemy;
    b.mesh.visible = true;
    this.updateMesh(b);
  }

  spawnBullet(origin: THREE.Vector3, direction: THREE.Vector3, profile: ProfileName, fromPlayer: boolean): void {
    const p = BALLISTIC_PROFILES[profile];
    const d = this.tmpV.copy(direction).normalize();
    // base spread: random point in cone
    const ang = (p.spreadMoa * Math.PI) / 180 * Math.sqrt(Math.random());
    if (ang > 0) {
      const u = this.tmpV2.set(0, 1, 0);
      if (Math.abs(d.y) > 0.99) u.set(1, 0, 0);
      u.cross(d).normalize();
      const v = this.tmpV3.copy(d).cross(u);
      const phi = Math.random() * Math.PI * 2;
      const s = Math.tan(ang);
      d.addScaledVector(u, Math.cos(phi) * s).addScaledVector(v, Math.sin(phi) * s).normalize();
    }
    this.launch(origin, d, p.muzzleVelocity, p, fromPlayer, 1, true, MAX_LIFE);
  }

  private updateMesh(b: Bullet): void {
    const speed = b.vel.length();
    if (speed < 1e-3) return;
    const dir = this.tmpV.copy(b.vel).divideScalar(speed);
    const len = Math.min(TRACER_LEN, Math.max(0.5, b.travelled + 0.5));
    const m = b.mesh;
    m.scale.set(b.fromPlayer ? 0.025 : 0.03, b.fromPlayer ? 0.025 : 0.03, len);
    m.quaternion.setFromUnitVectors(this.zAxis, dir);
    m.position.copy(b.pos).addScaledVector(dir, -len * 0.5);
  }

  private damageAt(b: Bullet, dist: number, zone: HitZone): number {
    const p = b.profile;
    let f = 1;
    if (dist > p.falloffStart) {
      const t = Math.min(1, (dist - p.falloffStart) / Math.max(1e-3, p.falloffEnd - p.falloffStart));
      f = 1 - 0.6 * t;
    }
    let mult = 1;
    if (zone === 'head') mult = p.headMultiplier;
    else if (zone === 'limb') mult = p.limbMultiplier;
    else if (zone === 'world' || zone === 'steel') mult = 0;
    return p.damage * f * mult * b.dmgScale;
  }

  /** Closest points between segment P(p0,d1) s∈[0,1] and Q(q0,d2) t∈[0,1]; returns squared distance. Sets this.ptB (on P) and ptC (on Q). */
  private segSeg(p0: THREE.Vector3, d1: THREE.Vector3, q0: THREE.Vector3, d2: THREE.Vector3): { d2: number; s: number } {
    const r = this.tmpV3.copy(p0).sub(q0);
    const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
    let s: number, t: number;
    const EPS = 1e-9;
    if (a <= EPS && e <= EPS) { s = 0; t = 0; }
    else if (a <= EPS) { s = 0; t = THREE.MathUtils.clamp(f / e, 0, 1); }
    else {
      const c = d1.dot(r);
      if (e <= EPS) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); }
      else {
        const bb = d1.dot(d2);
        const den = a * e - bb * bb;
        s = den > EPS ? THREE.MathUtils.clamp((bb * f - c * e) / den, 0, 1) : 0;
        t = (bb * s + f) / e;
        if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); }
        else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((bb - c) / a, 0, 1); }
      }
    }
    this.ptB.copy(p0).addScaledVector(d1, s);
    this.ptC.copy(q0).addScaledVector(d2, t);
    return { d2: this.ptB.distanceToSquared(this.ptC), s };
  }

  private isThin(obj: THREE.Object3D): boolean {
    this.box.setFromObject(obj);
    if (this.box.isEmpty()) return false;
    this.box.getSize(this.size);
    const mn = Math.min(this.size.x, this.size.y, this.size.z);
    return mn < THIN_THRESHOLD;
  }

  private findUp<T>(obj: THREE.Object3D | null, key: string): { value: T; node: THREE.Object3D } | null {
    let o: THREE.Object3D | null = obj;
    while (o) {
      const v = o.userData?.[key];
      if (v !== undefined && v !== null) return { value: v as T, node: o };
      o = o.parent;
    }
    return null;
  }

  private isEffectivelyVisible(obj: THREE.Object3D | null): boolean {
    let o: THREE.Object3D | null = obj;
    while (o) {
      if (o.visible === false) return false;
      o = o.parent;
    }
    return true;
  }

  update(
    dt: number,
    worldMeshes: THREE.Object3D[],
    enemyHitboxes: THREE.Object3D[],
    player: PlayerInfo,
  ): { hits: BulletHitEvent[]; nearMisses: NearMiss[] } {
    const out = { hits: [] as BulletHitEvent[], nearMisses: [] as NearMiss[] };
    if (dt <= 0) return out;

    // Ensure animated enemy hitboxes have current-frame world matrices before raycasting
    // (enemies.update mutates transforms before renderer.render runs scene.updateMatrixWorld).
    let hasPlayerBullet = false;
    for (let i = 0; i < this.bullets.length; i++) {
      if (this.bullets[i].alive && this.bullets[i].fromPlayer) {
        hasPlayerBullet = true;
        break;
      }
    }
    if (hasPlayerBullet && enemyHitboxes.length > 0) {
      for (let i = 0; i < enemyHitboxes.length; i++) {
        enemyHitboxes[i].updateWorldMatrix(true, true);
      }
    }

    const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
    const h = dt / steps;

    for (const b of this.bullets) {
      if (!b.alive) continue;
      for (let i = 0; i < steps && b.alive; i++) {
        this.stepBullet(b, h, worldMeshes, enemyHitboxes, player, out);
      }
      if (b.alive) {
        b.life += dt;
        if (b.life > b.maxLife || b.travelled > MAX_RANGE || b.pos.y < -50) this.kill(b);
        else this.updateMesh(b);
      }
    }
    return out;
  }

  private kill(b: Bullet): void {
    b.alive = false;
    b.mesh.visible = false;
  }

  private stepBullet(
    b: Bullet, h: number, world: THREE.Object3D[], enemies: THREE.Object3D[], player: PlayerInfo,
    out: { hits: BulletHitEvent[]; nearMisses: NearMiss[] },
  ): void {
    b.vel.y -= b.profile.gravity * h;
    const speed = b.vel.length();
    const segLen = speed * h;
    if (segLen < 1e-6) return;
    const dir = this.tmpV.copy(b.vel).divideScalar(speed);
    const seg = this.seg.copy(b.vel).multiplyScalar(h);

    // 1. World geometry raycast from current bullet position
    let bestDist = Infinity;
    let bestHit: THREE.Intersection | null = null;
    if (world.length > 0) {
      this.raycaster.set(b.pos, dir);
      this.raycaster.near = 0;
      this.raycaster.far = segLen + 1e-4;
      const worldHits = this.raycaster.intersectObjects(world, true);
      for (let i = 0; i < worldHits.length; i++) {
        const x = worldHits[i];
        if (!this.isEffectivelyVisible(x.object)) continue;
        bestHit = x;
        bestDist = x.distance;
        break;
      }
    }

    // 2. Enemy hitbox raycast (for player shots), with point-blank muzzle backoff on step 0
    //    so lunging zombies within < 1.5m whose chest/head sits behind the muzzle tip still hit.
    if (b.fromPlayer && enemies.length > 0) {
      const backoff =
        b.travelled === 0
          ? b.profile === BALLISTIC_PROFILES.pistol
            ? MUZZLE_BACKOFF_PISTOL
            : MUZZLE_BACKOFF_CARBINE
          : 0;
      if (backoff > 0) {
        this.rayOrigin.copy(b.pos).addScaledVector(dir, -backoff);
        this.raycaster.set(this.rayOrigin, dir);
      } else {
        this.raycaster.set(b.pos, dir);
      }
      this.raycaster.near = 0;
      this.raycaster.far = segLen + backoff + 1e-4;
      const enemyHits = this.raycaster.intersectObjects(enemies, true);
      for (let i = 0; i < enemyHits.length; i++) {
        const x = enemyHits[i];
        if (!this.isEffectivelyVisible(x.object)) continue;
        const signedDist = x.distance - backoff;
        if (signedDist < bestDist) {
          bestHit = x;
          bestDist = Math.max(0, signedDist);
        }
        break;
      }
    }

    // player capsule for enemy bullets
    let playerHit = false;
    if (!b.fromPlayer && player) {
      const r = player.radius;
      const lenAxis = Math.max(0, player.height - 2 * r);
      this.capA.copy(player.position).y += r;
      this.capD.set(0, lenAxis, 0);
      const res = this.segSeg(b.pos, seg, this.capA, this.capD);
      const dist = Math.sqrt(res.d2);
      if (dist < r && res.s * segLen < bestDist) {
        playerHit = true;
        bestDist = res.s * segLen;
        bestHit = null;
        const point = this.ptB.clone();
        const ratio = (point.y - player.position.y) / player.height;
        const zone: HitZone = ratio > 0.85 ? 'head' : 'torso';
        const normal = this.ptB.clone().sub(this.ptC);
        if (normal.lengthSq() < 1e-8) normal.copy(dir).negate();
        normal.normalize();
        out.hits.push({
          zone, point, normal, direction: dir.clone(),
          distance: b.travelled + bestDist,
          damage: this.damageAt(b, b.travelled + bestDist, zone === 'head' ? 'head' : 'torso'),
          isSteelTarget: false, fromPlayer: false, penetrated: false,
        });
        this.kill(b);
        return;
      } else if (!b.nearMissed && dist < NEAR_MISS_RADIUS) {
        b.nearMissed = true;
        out.nearMisses.push({ point: this.ptB.clone(), distance: dist });
      }
    }
    if (playerHit) return;

    if (!bestHit) {
      b.pos.add(seg);
      b.travelled += segLen;
      return;
    }

    // resolve hit
    const obj = bestHit.object;
    const point = bestHit.point.clone();
    const normal = new THREE.Vector3(0, 1, 0);
    if (bestHit.face) {
      this.nm.getNormalMatrix(obj.matrixWorld);
      normal.copy(bestHit.face.normal).applyMatrix3(this.nm).normalize();
    }
    if (normal.dot(dir) > 0) normal.negate();
    const totalDist = b.travelled + bestDist;

    let zone: HitZone = 'world';
    let enemyId: string | undefined;
    let targetId: string | undefined;
    let isSteel = false;

    const hz = this.findUp<string>(obj, 'hitZone');
    const en = this.findUp<string>(obj, 'enemyId');
    if (en && b.fromPlayer) {
      enemyId = String(en.value);
      const z = hz ? hz.value : 'torso';
      zone = z === 'head' || z === 'limb' ? z : 'torso';
    } else {
      const st = this.findUp<unknown>(obj, 'isSteelTarget');
      const tid = this.findUp<unknown>(obj, 'targetId');
      if ((st && st.value) || tid) {
        isSteel = true;
        zone = 'steel';
        if (tid) targetId = String(tid.value);
      }
    }
    const material = String(this.findUp<string>(obj, 'material')?.value ?? '').toLowerCase();

    const isWorldSurface = zone === 'world';
    let penetrated = false;
    let strength = 0;
    if (isWorldSurface && b.profile.penetration > 0) {
      let base = 0;
      if (material === 'wood') base = 1;
      else if (material === 'metal sheet' || material === 'metal_sheet') base = 0.6;
      else if (material !== 'concrete' && material !== 'steel' && material !== 'brick' && this.isThin(obj)) base = 0.8;
      strength = base * b.profile.penetration;
      penetrated = strength > 0 && Math.random() < strength + 0.25;
    }

    const damage = this.damageAt(b, totalDist, zone);
    out.hits.push({
      zone, point, normal, direction: dir.clone(), distance: totalDist, damage,
      enemyId, targetId, isSteelTarget: isSteel, fromPlayer: b.fromPlayer, penetrated, object: obj,
    });

    // enemy hit → bullet consumed
    if (enemyId) { this.kill(b); return; }

    if (penetrated) {
      b.dmgScale *= 0.5 * Math.max(0.3, strength);
      const j = 0.04 * (1 - strength);
      dir.x += (Math.random() - 0.5) * j * 2;
      dir.y += (Math.random() - 0.5) * j * 2;
      dir.z += (Math.random() - 0.5) * j * 2;
      dir.normalize();
      b.vel.copy(dir).multiplyScalar(speed * (0.6 + 0.3 * strength));
      b.pos.copy(point).addScaledVector(dir, 0.05);
      b.travelled = totalDist + 0.05;
      b.canRicochet = false;
      return;
    }

    // ricochet
    const hard = isSteel || material === 'steel' || material === 'concrete' || material === 'metal';
    if (hard && b.canRicochet) {
      const sinA = Math.abs(dir.dot(normal));
      if (Math.asin(Math.min(1, sinA)) < RICOCHET_ANGLE) {
        const refl = this.tmpV2.copy(dir).addScaledVector(normal, -2 * dir.dot(normal));
        refl.x += (Math.random() - 0.5) * 0.06;
        refl.y += (Math.random() - 0.5) * 0.06;
        refl.z += (Math.random() - 0.5) * 0.06;
        refl.normalize();
        const origin = this.tmpV3.copy(point).addScaledVector(normal, 0.03);
        const prof = b.profile, fp = b.fromPlayer, sc = b.dmgScale * 0.3;
        const rs = speed * 0.6;
        this.kill(b);
        this.launch(origin, refl, rs, prof, fp, sc, false, 0.5);
        return;
      }
    }

    this.kill(b);
  }

  dispose(): void {
    for (const b of this.bullets) {
      this.scene.remove(b.mesh);
    }
    this.bullets.length = 0;
    this.geo.dispose();
    this.matPlayer.dispose();
    this.matEnemy.dispose();
  }
}
