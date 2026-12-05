import * as THREE from 'three';
import type { NetPlayerState } from '../types/multiplayer';

interface RemoteOperatorAvatar {
  id: string;
  root: THREE.Group;
  upperBody: THREE.Group;
  headGroup: THREE.Group;
  armsGroup: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  carbineGroup: THREE.Group;
  pistolGroup: THREE.Group;
  muzzleFlashGroup: THREE.Group;
  muzzleLight: THREE.PointLight;
  flashlightCone: THREE.Mesh;
  flashlightLens: THREE.Mesh;
  laserBeam: THREE.Mesh;
  nameSprite: THREE.Sprite;
  nameCanvas: HTMLCanvasElement;
  nameTexture: THREE.CanvasTexture;
  hitboxes: THREE.Mesh[];

  // Interpolation state
  currentPos: THREE.Vector3;
  targetPos: THREE.Vector3;
  currentYaw: number;
  targetYaw: number;
  currentPitch: number;
  targetPitch: number;
  currentCrouch: number;
  targetCrouch: number;
  currentLean: number;
  targetLean: number;
  stridePhase: number;
  deathTilt: number;

  // Visual / gameplay flags
  muzzleFlashTimer: number;
  alive: boolean;
  hp: number;
  callsign: string;
  weapon: 'pistol' | 'carbine';
  aiming: boolean;
  flashlight: boolean;
  laser: boolean;
  lastBadgeKey: string;
}

const POS_LERP_RATE = 14;
const ROT_LERP_RATE = 16;
const SNAP_DISTANCE_SQ = 36; // 6m teleport snap threshold

function lerpAngle(current: number, target: number, alpha: number): number {
  const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + diff * alpha;
}

export class RemotePlayerManager {
  private readonly scene: THREE.Scene;
  private readonly group = new THREE.Group();
  private readonly avatars = new Map<string, RemoteOperatorAvatar>();

  // Shared materials
  private readonly matUniform: THREE.MeshStandardMaterial;
  private readonly matArmor: THREE.MeshStandardMaterial;
  private readonly matPouch: THREE.MeshStandardMaterial;
  private readonly matHelmet: THREE.MeshStandardMaterial;
  private readonly matVisor: THREE.MeshStandardMaterial;
  private readonly matDarkMetal: THREE.MeshStandardMaterial;
  private readonly matBoots: THREE.MeshStandardMaterial;
  private readonly matSkinMask: THREE.MeshStandardMaterial;
  private readonly matMuzzleFlash: THREE.MeshBasicMaterial;
  private readonly matFlashlightCone: THREE.MeshBasicMaterial;
  private readonly matFlashlightLens: THREE.MeshBasicMaterial;
  private readonly matLaser: THREE.MeshBasicMaterial;

  // Shared geometries
  private readonly geoTorso: THREE.BoxGeometry;
  private readonly geoPlateCarrier: THREE.BoxGeometry;
  private readonly geoPouch: THREE.BoxGeometry;
  private readonly geoPack: THREE.BoxGeometry;
  private readonly geoAntenna: THREE.CylinderGeometry;
  private readonly geoHead: THREE.SphereGeometry;
  private readonly geoHelmet: THREE.SphereGeometry;
  private readonly geoVisor: THREE.BoxGeometry;
  private readonly geoNvgMount: THREE.BoxGeometry;
  private readonly geoNvgTube: THREE.CylinderGeometry;
  private readonly geoEarcup: THREE.BoxGeometry;
  private readonly geoLeg: THREE.BoxGeometry;
  private readonly geoKneepad: THREE.BoxGeometry;
  private readonly geoBoot: THREE.BoxGeometry;
  private readonly geoArm: THREE.BoxGeometry;
  private readonly geoFlashPlane: THREE.PlaneGeometry;
  private readonly geoFlashlightCone: THREE.ConeGeometry;
  private readonly geoFlashlightLens: THREE.SphereGeometry;
  private readonly geoLaser: THREE.CylinderGeometry;

  private readonly tmpDelta = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.group.name = 'RemotePlayers';
    this.scene.add(this.group);

    // Tactical operator palette (dark olive / slate / matte black)
    this.matUniform = new THREE.MeshStandardMaterial({ color: 0x353b37, roughness: 0.88, metalness: 0.05 });
    this.matArmor = new THREE.MeshStandardMaterial({ color: 0x262a28, roughness: 0.78, metalness: 0.14 });
    this.matPouch = new THREE.MeshStandardMaterial({ color: 0x3d4338, roughness: 0.84, metalness: 0.08 });
    this.matHelmet = new THREE.MeshStandardMaterial({ color: 0x2a2f2b, roughness: 0.62, metalness: 0.22 });
    this.matVisor = new THREE.MeshStandardMaterial({ color: 0x111820, roughness: 0.18, metalness: 0.75 });
    this.matDarkMetal = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.45, metalness: 0.65 });
    this.matBoots = new THREE.MeshStandardMaterial({ color: 0x1e1d1b, roughness: 0.85, metalness: 0.1 });
    this.matSkinMask = new THREE.MeshStandardMaterial({ color: 0x202224, roughness: 0.9, metalness: 0.02 });

    this.matMuzzleFlash = new THREE.MeshBasicMaterial({
      color: 0xffcc55,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.matFlashlightCone = new THREE.MeshBasicMaterial({
      color: 0xeaf4ff,
      transparent: true,
      opacity: 0.11,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.matFlashlightLens = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.matLaser = new THREE.MeshBasicMaterial({
      color: 0x2bff66,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Shared geometries
    this.geoTorso = new THREE.BoxGeometry(0.38, 0.52, 0.24);
    this.geoPlateCarrier = new THREE.BoxGeometry(0.41, 0.40, 0.28);
    this.geoPouch = new THREE.BoxGeometry(0.085, 0.14, 0.05);
    this.geoPack = new THREE.BoxGeometry(0.28, 0.34, 0.12);
    this.geoAntenna = new THREE.CylinderGeometry(0.005, 0.007, 0.34, 6);
    this.geoHead = new THREE.SphereGeometry(0.118, 12, 10);
    this.geoHelmet = new THREE.SphereGeometry(0.136, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62);
    this.geoVisor = new THREE.BoxGeometry(0.19, 0.068, 0.08);
    this.geoNvgMount = new THREE.BoxGeometry(0.06, 0.045, 0.055);
    this.geoNvgTube = new THREE.CylinderGeometry(0.018, 0.02, 0.075, 8);
    this.geoEarcup = new THREE.BoxGeometry(0.036, 0.078, 0.065);
    this.geoLeg = new THREE.BoxGeometry(0.15, 0.78, 0.16);
    this.geoKneepad = new THREE.BoxGeometry(0.12, 0.12, 0.04);
    this.geoBoot = new THREE.BoxGeometry(0.13, 0.12, 0.24);
    this.geoArm = new THREE.BoxGeometry(0.105, 0.32, 0.105);
    this.geoFlashPlane = new THREE.PlaneGeometry(0.26, 0.26);
    this.geoFlashlightCone = new THREE.ConeGeometry(0.85, 6.5, 16, 1, true);
    this.geoFlashlightCone.translate(0, -3.25, 0);
    this.geoFlashlightCone.rotateX(Math.PI * 0.5); // apex at origin, extends along -Z
    this.geoFlashlightLens = new THREE.SphereGeometry(0.028, 8, 8);
    this.geoLaser = new THREE.CylinderGeometry(0.004, 0.004, 18, 6);
    this.geoLaser.rotateX(Math.PI * 0.5);
    this.geoLaser.translate(0, 0, -9);
  }

  public upsertPlayer(state: NetPlayerState): void {
    let avatar = this.avatars.get(state.id);
    if (!avatar) {
      avatar = this.createAvatar(state);
      this.avatars.set(state.id, avatar);
      this.group.add(avatar.root);
    }

    avatar.targetPos.set(state.x, state.y, state.z);
    if (avatar.currentPos.distanceToSquared(avatar.targetPos) > SNAP_DISTANCE_SQ) {
      avatar.currentPos.copy(avatar.targetPos);
      avatar.currentYaw = state.yaw;
    }

    avatar.targetYaw = state.yaw;
    avatar.targetPitch = state.pitch;
    avatar.targetCrouch = THREE.MathUtils.clamp(state.crouch, 0, 1);
    avatar.targetLean = THREE.MathUtils.clamp(state.lean, -1, 1);
    avatar.alive = state.alive;
    avatar.hp = Math.max(0, Math.round(state.hp));
    avatar.callsign = state.callsign || 'OP';
    avatar.weapon = state.weapon;
    avatar.aiming = state.aiming || state.focusAds;
    avatar.flashlight = state.flashlight && state.alive;
    avatar.laser = state.laser && state.alive;

    avatar.carbineGroup.visible = state.weapon === 'carbine';
    avatar.pistolGroup.visible = state.weapon === 'pistol';
    avatar.flashlightCone.visible = avatar.flashlight;
    avatar.flashlightLens.visible = avatar.flashlight;
    avatar.laserBeam.visible = avatar.laser;

    this.refreshNameBadge(avatar);
  }

  public removePlayer(id: string): void {
    const avatar = this.avatars.get(id);
    if (!avatar) return;
    this.disposeAvatar(avatar);
    this.avatars.delete(id);
  }

  public triggerMuzzleFlash(id: string): void {
    const avatar = this.avatars.get(id);
    if (!avatar || !avatar.alive) return;
    avatar.muzzleFlashTimer = 0.065;
    avatar.muzzleFlashGroup.visible = true;
    avatar.muzzleFlashGroup.rotation.z = Math.random() * Math.PI * 2;
    avatar.muzzleLight.intensity = 4.2;
  }

  public getShootableMeshes(): THREE.Object3D[] {
    const meshes: THREE.Object3D[] = [];
    for (const avatar of this.avatars.values()) {
      if (!avatar.alive) continue;
      for (const hb of avatar.hitboxes) {
        meshes.push(hb);
      }
    }
    return meshes;
  }

  public update(dt: number): void {
    if (dt <= 0) return;
    const clampedDt = Math.min(dt, 0.1);
    const posAlpha = 1 - Math.exp(-POS_LERP_RATE * clampedDt);
    const rotAlpha = 1 - Math.exp(-ROT_LERP_RATE * clampedDt);

    for (const avatar of this.avatars.values()) {
      // Horizontal speed before lerp for stride cycle
      this.tmpDelta.copy(avatar.targetPos).sub(avatar.currentPos);
      const horizSpeed = Math.hypot(this.tmpDelta.x, this.tmpDelta.z) / Math.max(clampedDt, 0.016);

      avatar.currentPos.lerp(avatar.targetPos, posAlpha);
      avatar.currentYaw = lerpAngle(avatar.currentYaw, avatar.targetYaw, rotAlpha);
      avatar.currentPitch = THREE.MathUtils.lerp(avatar.currentPitch, avatar.targetPitch, rotAlpha);
      avatar.currentCrouch = THREE.MathUtils.lerp(avatar.currentCrouch, avatar.targetCrouch, rotAlpha);
      avatar.currentLean = THREE.MathUtils.lerp(avatar.currentLean, avatar.targetLean, rotAlpha);

      avatar.root.position.copy(avatar.currentPos);
      avatar.root.rotation.y = avatar.currentYaw;

      // Death / downed tilt
      const targetDeathTilt = avatar.alive ? 0 : Math.PI * 0.47;
      avatar.deathTilt = THREE.MathUtils.lerp(avatar.deathTilt, targetDeathTilt, 1 - Math.exp(-10 * clampedDt));
      avatar.root.rotation.x = avatar.deathTilt;
      if (!avatar.alive) {
        avatar.root.position.y = avatar.currentPos.y + 0.12 * (avatar.deathTilt / (Math.PI * 0.47));
      }

      // Crouch & lean posture
      const crouchDrop = avatar.currentCrouch * 0.44;
      avatar.upperBody.position.set(
        avatar.currentLean * 0.17,
        0.92 - crouchDrop,
        0
      );
      avatar.upperBody.rotation.z = -avatar.currentLean * 0.24;

      // Head & arms pitch
      const clampedPitch = THREE.MathUtils.clamp(avatar.currentPitch, -1.15, 1.15);
      avatar.headGroup.rotation.x = clampedPitch * 0.65;

      const aimLift = avatar.aiming ? 0.045 : 0;
      avatar.armsGroup.position.y = 0.36 + aimLift;
      avatar.armsGroup.position.z = avatar.aiming ? -0.05 : 0;
      avatar.armsGroup.rotation.x = clampedPitch * 0.88;

      // Leg stride animation & crouch bend
      if (avatar.alive && horizSpeed > 0.25) {
        avatar.stridePhase += Math.min(horizSpeed, 5.5) * clampedDt * 2.6;
        const swing = Math.sin(avatar.stridePhase) * 0.38 * Math.min(1, horizSpeed / 2.2);
        avatar.leftLegPivot.rotation.x = swing;
        avatar.rightLegPivot.rotation.x = -swing;
      } else {
        avatar.leftLegPivot.rotation.x = THREE.MathUtils.lerp(avatar.leftLegPivot.rotation.x, 0, rotAlpha);
        avatar.rightLegPivot.rotation.x = THREE.MathUtils.lerp(avatar.rightLegPivot.rotation.x, 0, rotAlpha);
      }

      const legScaleY = 1 - avatar.currentCrouch * 0.34;
      avatar.leftLegPivot.scale.y = legScaleY;
      avatar.rightLegPivot.scale.y = legScaleY;
      avatar.leftLegPivot.position.y = 0.84 - crouchDrop * 0.55;
      avatar.rightLegPivot.position.y = 0.84 - crouchDrop * 0.55;

      // Floating badge height tracks crouch
      avatar.nameSprite.position.y = 1.98 - crouchDrop;
      avatar.nameSprite.visible = avatar.alive || avatar.deathTilt < 1.2;

      // Muzzle flash decay
      if (avatar.muzzleFlashTimer > 0) {
        avatar.muzzleFlashTimer -= clampedDt;
        if (avatar.muzzleFlashTimer <= 0) {
          avatar.muzzleFlashTimer = 0;
          avatar.muzzleFlashGroup.visible = false;
          avatar.muzzleLight.intensity = 0;
        } else {
          const t = avatar.muzzleFlashTimer / 0.065;
          avatar.muzzleLight.intensity = 4.2 * t;
          const s = 0.75 + 0.55 * t;
          avatar.muzzleFlashGroup.scale.setScalar(s);
        }
      }
    }
  }

  public clear(): void {
    for (const avatar of this.avatars.values()) {
      this.disposeAvatar(avatar);
    }
    this.avatars.clear();
  }

  public dispose(): void {
    this.clear();
    this.scene.remove(this.group);

    this.matUniform.dispose();
    this.matArmor.dispose();
    this.matPouch.dispose();
    this.matHelmet.dispose();
    this.matVisor.dispose();
    this.matDarkMetal.dispose();
    this.matBoots.dispose();
    this.matSkinMask.dispose();
    this.matMuzzleFlash.dispose();
    this.matFlashlightCone.dispose();
    this.matFlashlightLens.dispose();
    this.matLaser.dispose();

    this.geoTorso.dispose();
    this.geoPlateCarrier.dispose();
    this.geoPouch.dispose();
    this.geoPack.dispose();
    this.geoAntenna.dispose();
    this.geoHead.dispose();
    this.geoHelmet.dispose();
    this.geoVisor.dispose();
    this.geoNvgMount.dispose();
    this.geoNvgTube.dispose();
    this.geoEarcup.dispose();
    this.geoLeg.dispose();
    this.geoKneepad.dispose();
    this.geoBoot.dispose();
    this.geoArm.dispose();
    this.geoFlashPlane.dispose();
    this.geoFlashlightCone.dispose();
    this.geoFlashlightLens.dispose();
    this.geoLaser.dispose();
  }

  // ---------------------------------------------------------------------------
  // Avatar builder
  // ---------------------------------------------------------------------------

  private createAvatar(state: NetPlayerState): RemoteOperatorAvatar {
    const root = new THREE.Group();
    root.name = `RemoteOp_${state.id}`;
    const hitboxes: THREE.Mesh[] = [];

    const tagHitbox = (mesh: THREE.Mesh, zone: 'head' | 'torso' | 'limb') => {
      mesh.userData.remotePeerId = state.id;
      mesh.userData.hitZone = zone;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      hitboxes.push(mesh);
    };

    // --- Legs ---
    const buildLeg = (side: number): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.115, 0.84, 0);

      const leg = new THREE.Mesh(this.geoLeg, this.matUniform);
      leg.position.set(0, -0.39, 0);
      tagHitbox(leg, 'limb');
      pivot.add(leg);

      const kneepad = new THREE.Mesh(this.geoKneepad, this.matArmor);
      kneepad.position.set(0, -0.37, -0.085);
      pivot.add(kneepad);

      const boot = new THREE.Mesh(this.geoBoot, this.matBoots);
      boot.position.set(0, -0.78, -0.035);
      boot.castShadow = true;
      pivot.add(boot);

      return pivot;
    };

    const leftLegPivot = buildLeg(-1);
    const rightLegPivot = buildLeg(1);
    root.add(leftLegPivot, rightLegPivot);

    // --- Upper Body (torso, plate carrier, pack, head, arms) ---
    const upperBody = new THREE.Group();
    upperBody.position.set(0, 0.92, 0);
    root.add(upperBody);

    const torso = new THREE.Mesh(this.geoTorso, this.matUniform);
    torso.position.set(0, 0.26, 0);
    tagHitbox(torso, 'torso');
    upperBody.add(torso);

    const plateCarrier = new THREE.Mesh(this.geoPlateCarrier, this.matArmor);
    plateCarrier.position.set(0, 0.28, 0);
    tagHitbox(plateCarrier, 'torso');
    upperBody.add(plateCarrier);

    // Front triple magazine pouches
    for (let i = -1; i <= 1; i++) {
      const pouch = new THREE.Mesh(this.geoPouch, this.matPouch);
      pouch.position.set(i * 0.105, 0.19, -0.155);
      upperBody.add(pouch);
    }

    // Rear tactical pack + radio antenna
    const pack = new THREE.Mesh(this.geoPack, this.matPouch);
    pack.position.set(0, 0.28, 0.18);
    pack.castShadow = true;
    upperBody.add(pack);

    const antenna = new THREE.Mesh(this.geoAntenna, this.matDarkMetal);
    antenna.position.set(-0.11, 0.56, 0.17);
    upperBody.add(antenna);

    // --- Head & Ops-Core Helmet ---
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.62, 0);
    upperBody.add(headGroup);

    const head = new THREE.Mesh(this.geoHead, this.matSkinMask);
    head.position.set(0, 0.04, 0);
    tagHitbox(head, 'head');
    headGroup.add(head);

    const helmet = new THREE.Mesh(this.geoHelmet, this.matHelmet);
    helmet.position.set(0, 0.055, 0.005);
    tagHitbox(helmet, 'head');
    headGroup.add(helmet);

    const visor = new THREE.Mesh(this.geoVisor, this.matVisor);
    visor.position.set(0, 0.045, -0.102);
    headGroup.add(visor);

    // NVG shroud + dual tubes
    const nvgMount = new THREE.Mesh(this.geoNvgMount, this.matDarkMetal);
    nvgMount.position.set(0, 0.115, -0.128);
    headGroup.add(nvgMount);

    for (const side of [-1, 1]) {
      const tube = new THREE.Mesh(this.geoNvgTube, this.matDarkMetal);
      tube.rotation.x = Math.PI * 0.5;
      tube.position.set(side * 0.032, 0.105, -0.165);
      headGroup.add(tube);

      const earcup = new THREE.Mesh(this.geoEarcup, this.matArmor);
      earcup.position.set(side * 0.132, 0.038, 0.008);
      headGroup.add(earcup);
    }

    // --- Arms & Weapon Rig ---
    const armsGroup = new THREE.Group();
    armsGroup.position.set(0, 0.36, 0);
    upperBody.add(armsGroup);

    const leftArm = new THREE.Mesh(this.geoArm, this.matUniform);
    leftArm.position.set(-0.22, -0.04, -0.14);
    leftArm.rotation.set(Math.PI * 0.36, 0, -0.22);
    tagHitbox(leftArm, 'limb');
    armsGroup.add(leftArm);

    const rightArm = new THREE.Mesh(this.geoArm, this.matUniform);
    rightArm.position.set(0.22, -0.04, -0.12);
    rightArm.rotation.set(Math.PI * 0.38, 0, 0.18);
    tagHitbox(rightArm, 'limb');
    armsGroup.add(rightArm);

    // Carbine mesh group
    const carbineGroup = new THREE.Group();
    carbineGroup.position.set(0.11, -0.01, -0.30);

    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.085, 0.30), this.matDarkMetal);
    const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.062, 0.28), this.matArmor);
    handguard.position.set(0, 0.005, -0.27);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.24, 8), this.matDarkMetal);
    barrel.rotation.x = Math.PI * 0.5;
    barrel.position.set(0, 0.008, -0.49);
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.095, 0.22), this.matArmor);
    stock.position.set(0, -0.01, 0.22);
    const mag = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.16, 0.062), this.matDarkMetal);
    mag.position.set(0, -0.10, -0.06);
    mag.rotation.x = 0.16;
    const optic = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.052, 0.11), this.matDarkMetal);
    optic.position.set(0, 0.068, -0.02);

    carbineGroup.add(receiver, handguard, barrel, stock, mag, optic);
    armsGroup.add(carbineGroup);

    // Pistol mesh group
    const pistolGroup = new THREE.Group();
    pistolGroup.position.set(0.09, 0.01, -0.36);

    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.042, 0.21), this.matDarkMetal);
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.11, 0.05), this.matArmor);
    grip.position.set(0, -0.062, 0.058);
    grip.rotation.x = -0.22;
    pistolGroup.add(slide, grip);
    pistolGroup.visible = false;
    armsGroup.add(pistolGroup);

    // Muzzle flash + light (positioned near muzzle)
    const muzzleFlashGroup = new THREE.Group();
    muzzleFlashGroup.position.set(0.11, 0.0, -0.92);
    const f1 = new THREE.Mesh(this.geoFlashPlane, this.matMuzzleFlash);
    const f2 = new THREE.Mesh(this.geoFlashPlane, this.matMuzzleFlash);
    f2.rotation.y = Math.PI * 0.5;
    const f3 = new THREE.Mesh(this.geoFlashPlane, this.matMuzzleFlash);
    f3.rotation.x = Math.PI * 0.5;
    muzzleFlashGroup.add(f1, f2, f3);
    muzzleFlashGroup.visible = false;
    armsGroup.add(muzzleFlashGroup);

    const muzzleLight = new THREE.PointLight(0xffb44c, 0, 7.5, 2);
    muzzleLight.position.set(0.11, 0.02, -0.92);
    armsGroup.add(muzzleLight);

    // Tactical flashlight volumetric cone + lens
    const flashlightCone = new THREE.Mesh(this.geoFlashlightCone, this.matFlashlightCone);
    flashlightCone.position.set(0.145, -0.01, -0.62);
    flashlightCone.visible = false;
    armsGroup.add(flashlightCone);

    const flashlightLens = new THREE.Mesh(this.geoFlashlightLens, this.matFlashlightLens);
    flashlightLens.position.set(0.145, -0.01, -0.62);
    flashlightLens.visible = false;
    armsGroup.add(flashlightLens);

    // Tactical laser beam
    const laserBeam = new THREE.Mesh(this.geoLaser, this.matLaser);
    laserBeam.position.set(0.08, 0.02, -0.58);
    laserBeam.visible = false;
    armsGroup.add(laserBeam);

    // Floating callsign / HP sprite
    const nameCanvas = document.createElement('canvas');
    nameCanvas.width = 256;
    nameCanvas.height = 72;
    const nameTexture = new THREE.CanvasTexture(nameCanvas);
    nameTexture.minFilter = THREE.LinearFilter;
    const spriteMat = new THREE.SpriteMaterial({
      map: nameTexture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
    });
    const nameSprite = new THREE.Sprite(spriteMat);
    nameSprite.position.set(0, 1.98, 0);
    nameSprite.scale.set(0.95, 0.27, 1);
    nameSprite.renderOrder = 10;
    root.add(nameSprite);

    const avatar: RemoteOperatorAvatar = {
      id: state.id,
      root,
      upperBody,
      headGroup,
      armsGroup,
      leftLegPivot,
      rightLegPivot,
      carbineGroup,
      pistolGroup,
      muzzleFlashGroup,
      muzzleLight,
      flashlightCone,
      flashlightLens,
      laserBeam,
      nameSprite,
      nameCanvas,
      nameTexture,
      hitboxes,
      currentPos: new THREE.Vector3(state.x, state.y, state.z),
      targetPos: new THREE.Vector3(state.x, state.y, state.z),
      currentYaw: state.yaw,
      targetYaw: state.yaw,
      currentPitch: state.pitch,
      targetPitch: state.pitch,
      currentCrouch: state.crouch,
      targetCrouch: state.crouch,
      currentLean: state.lean,
      targetLean: state.lean,
      stridePhase: 0,
      deathTilt: state.alive ? 0 : Math.PI * 0.47,
      muzzleFlashTimer: 0,
      alive: state.alive,
      hp: Math.max(0, Math.round(state.hp)),
      callsign: state.callsign || 'OP',
      weapon: state.weapon,
      aiming: state.aiming || state.focusAds,
      flashlight: state.flashlight && state.alive,
      laser: state.laser && state.alive,
      lastBadgeKey: '',
    };

    root.position.copy(avatar.currentPos);
    root.rotation.y = avatar.currentYaw;
    this.refreshNameBadge(avatar);

    return avatar;
  }

  private refreshNameBadge(avatar: RemoteOperatorAvatar): void {
    const key = `${avatar.callsign}|${avatar.hp}|${avatar.alive ? 1 : 0}`;
    if (avatar.lastBadgeKey === key) return;
    avatar.lastBadgeKey = key;

    const ctx = avatar.nameCanvas.getContext('2d');
    if (!ctx) return;

    const w = avatar.nameCanvas.width;
    const h = avatar.nameCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Tactical dark translucent pill
    ctx.fillStyle = 'rgba(10, 14, 16, 0.72)';
    ctx.strokeStyle = avatar.alive ? 'rgba(92, 224, 140, 0.65)' : 'rgba(235, 76, 76, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(8, 6, w - 16, h - 12, 8);
    ctx.fill();
    ctx.stroke();

    // Callsign
    ctx.font = 'bold 22px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = avatar.alive ? '#e8f5ee' : '#ff8a8a';
    const label = avatar.alive ? avatar.callsign.slice(0, 14) : `${avatar.callsign.slice(0, 10)} [KIA]`;
    ctx.fillText(label, w * 0.5, 27);

    // HP bar background
    const barX = 24;
    const barY = 47;
    const barW = w - 48;
    const barH = 10;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(barX, barY, barW, barH);

    // HP bar fill
    const ratio = avatar.alive ? THREE.MathUtils.clamp(avatar.hp / 100, 0, 1) : 0;
    ctx.fillStyle = ratio > 0.55 ? '#48e684' : ratio > 0.25 ? '#f5b942' : '#f04b4b';
    ctx.fillRect(barX, barY, Math.round(barW * ratio), barH);

    avatar.nameTexture.needsUpdate = true;
  }

  private disposeAvatar(avatar: RemoteOperatorAvatar): void {
    this.group.remove(avatar.root);

    // Dispose per-avatar weapon geometries (small local boxes/cylinders)
    const disposeLocalGeos = (grp: THREE.Group) => {
      grp.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    };
    disposeLocalGeos(avatar.carbineGroup);
    disposeLocalGeos(avatar.pistolGroup);

    avatar.nameTexture.dispose();
    (avatar.nameSprite.material as THREE.SpriteMaterial).dispose();
  }
}
