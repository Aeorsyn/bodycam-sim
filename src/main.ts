import * as THREE from 'three';
import {
  DEFAULT_BODYCAM_SETTINGS,
  type BodycamSettings,
  type LevelContext,
  type MapId,
  type PlayerCombatState,
} from './types/bodycam';
import { BodycamPostProcess } from './optics/BodycamPostProcess';
import { BodycamOSD } from './ui/BodycamOSD';
import { BodycamController } from './player/BodycamController';
import { WeaponRig } from './player/WeaponRig';
import { createCQBLevel } from './world/CQBLevel';
import { buildHotelLevel } from './world/HotelLevel';
import { BodycamAudio } from './audio/BodycamAudio';
import { BallisticsSystem } from './combat/Ballistics';
import { EnemyManager } from './combat/EnemyManager';
import { GamepadInput } from './player/GamepadInput';

function bootstrap(): void {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement | null;
  const osdRoot = document.getElementById('osd-root') as HTMLElement | null;
  if (!canvas || !osdRoot) {
    throw new Error('Missing #viewport or #osd-root in DOM');
  }

  // Mutable settings object shared across systems
  let settings: BodycamSettings = { ...DEFAULT_BODYCAM_SETTINGS };

  // WebGL2 Renderer — HDR tone mapping is performed in BodycamPostProcess
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  const gl = renderer.getContext();
  const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
  const glRenderer = debugExt
    ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || '')
    : String(gl.getParameter(gl.RENDERER) || '');
  const isSoftwareGL = /swiftshader|llvmpipe|software|mesa offscreen/i.test(glRenderer);
  const getTargetDpr = (): number =>
    isSoftwareGL ? 0.55 : Math.min(window.devicePixelRatio || 1, 2.0);

  renderer.setPixelRatio(getTargetDpr());
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = !isSoftwareGL;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();

  // Wide-angle chest-mounted camera (FOV dynamically managed by BodycamController)
  const camera = new THREE.PerspectiveCamera(
    106,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.04,
    120
  );
  scene.add(camera);

  // Upgrade sun shadow map to 4096x4096 on hardware GL (keep 2048 fallback / disabled on software GL)
  const upgradeShadowMaps = (): void => {
    if (isSoftwareGL) return;
    const maxTexSize = renderer.capabilities.maxTextureSize || 2048;
    const sunShadowSize = maxTexSize >= 4096 ? 4096 : 2048;
    scene.traverse((obj) => {
      if (obj instanceof THREE.DirectionalLight && obj.castShadow) {
        obj.shadow.mapSize.set(sunShadowSize, sunShadowSize);
        if (obj.shadow.map) {
          obj.shadow.map.dispose();
          obj.shadow.map = null;
        }
      }
    });
  };

  const disposeLevel = (lvl: LevelContext): void => {
    if (typeof lvl.dispose === 'function') {
      lvl.dispose();
    } else {
      lvl.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
          obj.geometry?.dispose?.();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (mat && typeof mat.dispose === 'function') {
              mat.dispose();
            }
          }
        }
      });
    }
    scene.remove(lvl.group);
  };

  const buildMapLevel = (mapId: MapId): LevelContext => {
    const built =
      mapId === 'hotel'
        ? buildHotelLevel(scene, renderer, settings.lightingPreset)
        : createCQBLevel(scene);
    if (mapId === 'warehouse') {
      built.setLightingPreset(settings.lightingPreset);
    }
    upgradeShadowMaps();
    return built;
  };

  // Build initial map (Warehouse CQB)
  let activeMapId: MapId = 'warehouse';
  let level: LevelContext = buildMapLevel(activeMapId);

  // Player chest-mounted controller & decoupled weapon rig
  const controller = new BodycamController(
    camera,
    canvas,
    level.spawnPosition,
    level.spawnYaw
  );
  const weaponRig = new WeaponRig(camera, scene);

  // Projectile ballistics & articulated hostile operators
  const ballistics = new BallisticsSystem(scene);
  const enemies = new EnemyManager(scene);
  enemies.setLevel(level);

  // Multi-pass HDR Bodycam Optics Post-Processing
  const postProcess = new BodycamPostProcess(
    renderer,
    window.innerWidth,
    window.innerHeight
  );

  // Procedural Bodycam Mic & Foley Audio Engine
  const audio = new BodycamAudio();

  // Player combat & health state
  const playerCombat: PlayerCombatState = {
    health: 100,
    lastDamageTime: -99,
    lastDamageDir: null,
    dead: false,
  };

  // Authentic Axon Body 4 OSD + Live Optics Calibration Drawer
  const osd = new BodycamOSD(
    osdRoot,
    settings,
    (updated) => {
      const prevPreset = settings.lightingPreset;
      settings = { ...updated };
      if (settings.lightingPreset !== prevPreset) {
        level.setLightingPreset(settings.lightingPreset);
      }
    },
    () => {
      level.resetTargets();
      enemies.reset();
      osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    }
  );
  osd.setActiveMap(activeMapId);
  osd.setPlayerHealth(playerCombat.health);
  osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
  osd.setAdsCallbacks({
    onToggleFocusAds: () => {
      if (playerCombat.dead) return;
      weaponRig.toggleFocusAds();
    },
    onCycleOptic: () => {
      if (playerCombat.dead) return;
      weaponRig.cycleOptic(1);
    },
    onSelectOptic: (optic) => {
      if (playerCombat.dead) return;
      weaponRig.setOptic(optic);
    },
  });

  const respawnPlayer = (): void => {
    playerCombat.health = 100;
    playerCombat.lastDamageTime = -99;
    playerCombat.lastDamageDir = null;
    playerCombat.dead = false;

    controller.resetPosition(level.spawnPosition, level.spawnYaw);
    weaponRig.reset();
    enemies.reset();
    level.resetTargets();

    osd.showDeathScreen(false, respawnPlayer);
    osd.setPlayerHealth(100);
    osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    audio.setPlayerHealth(1);
    controller.requestPointerLock();
  };

  const loadMap = (mapId: MapId): void => {
    disposeLevel(level);
    activeMapId = mapId;
    level = buildMapLevel(mapId);

    playerCombat.health = 100;
    playerCombat.lastDamageTime = -99;
    playerCombat.lastDamageDir = null;
    playerCombat.dead = false;

    controller.resetPosition(level.spawnPosition, level.spawnYaw);
    weaponRig.reset();
    enemies.setLevel(level);
    level.resetTargets();

    osd.showDeathScreen(false, respawnPlayer);
    osd.setPlayerHealth(100);
    osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    osd.setActiveMap(mapId);
    audio.setPlayerHealth(1);
  };

  osd.setMapChangeCallback((mapId) => {
    if (mapId !== activeMapId) {
      loadMap(mapId);
    }
  });

  // Ensure audio initializes on any first user gesture
  const ensureAudioInit = (): void => {
    audio.init();
  };
  window.addEventListener('pointerdown', ensureAudioInit, { passive: true });
  window.addEventListener('keydown', ensureAudioInit, { passive: true });

  let rmbHeld = false;

  const setFeedActive = (active: boolean): void => {
    controller.setActive(active);
    osd.setPointerLocked(active);
    canvas.style.cursor = active ? 'crosshair' : 'default';
    if (!active) {
      rmbHeld = false;
      weaponRig.setTriggerDown(false);
      weaponRig.setAiming(false);
      weaponRig.setAnalogFocusAds(false);
    } else {
      audio.init();
    }
  };

  // Engage immediately when user clicks DEPLOY / RESUME FEED in OSD (even if iframe blocks pointer lock)
  window.addEventListener('bc-deploy-feed', () => {
    if (playerCombat.dead) return;
    setFeedActive(true);
    controller.requestPointerLock();
  });

  // Pointer lock state synchronization (when browser grants/exits native pointer lock)
  let wasNativeLocked = false;
  const onPointerLockChange = (): void => {
    const nativeLocked = controller.isPointerLocked();
    if (nativeLocked) {
      wasNativeLocked = true;
      setFeedActive(true);
    } else if (wasNativeLocked) {
      // User exited real pointer lock (e.g. pressed Esc)
      wasNativeLocked = false;
      setFeedActive(false);
    }
  };
  document.addEventListener('pointerlockchange', onPointerLockChange);

  // Clicking the canvas engages controls (if paused) or fires/aims (if active)
  canvas.addEventListener('mousedown', (e) => {
    if (playerCombat.dead) return;
    if (!controller.isActive()) {
      if (!osd.isDrawerOpen()) {
        setFeedActive(true);
        controller.requestPointerLock();
      }
      return;
    }
    if (e.button === 0) {
      weaponRig.setTriggerDown(true);
    } else if (e.button === 2) {
      rmbHeld = true;
      weaponRig.setAiming(true);
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) {
      weaponRig.setTriggerDown(false);
    } else if (e.button === 2) {
      rmbHeld = false;
    }
  });

  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  // Weapon & UI hotkeys
  window.addEventListener('keydown', (e) => {
    if (playerCombat.dead) return;

    if (e.code === 'Escape') {
      if (osd.isDrawerOpen()) {
        osd.toggleSettingsDrawer(false);
        setFeedActive(true);
      } else if (controller.isActive()) {
        setFeedActive(false);
      }
      return;
    }

    if (e.code === 'Tab') {
      e.preventDefault();
      if (osd.isDrawerOpen()) {
        osd.toggleSettingsDrawer(false);
        setFeedActive(true);
        controller.requestPointerLock();
      } else {
        setFeedActive(false);
        osd.toggleSettingsDrawer(true);
      }
      return;
    }

    if (!controller.isActive()) return;

    switch (e.code) {
      case 'KeyR':
        weaponRig.triggerReload();
        break;
      case 'KeyF':
        if (!e.repeat) weaponRig.toggleFlashlight();
        break;
      case 'KeyL':
        if (!e.repeat) weaponRig.toggleLaser();
        break;
      case 'KeyB':
        if (!e.repeat) weaponRig.toggleFireMode();
        break;
      case 'KeyV':
        if (!e.repeat) weaponRig.toggleFocusAds();
        break;
      case 'KeyT':
        if (!e.repeat) weaponRig.cycleOptic(1);
        break;
      case 'Digit1':
        weaponRig.switchWeapon('pistol');
        break;
      case 'Digit2':
        weaponRig.switchWeapon('carbine');
        break;
      default:
        break;
    }
  });

  // Resize handling
  const onResize = (): void => {
    const width = window.innerWidth;
    const height = Math.max(1, window.innerHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(getTargetDpr());
    renderer.setSize(width, height, false);
    postProcess.resize(width, height);
  };
  window.addEventListener('resize', onResize);

  // Reusable scratch vectors for spatial audio & damage indicators
  const _camForward = new THREE.Vector3();
  const _camRight = new THREE.Vector3();
  const _toSource = new THREE.Vector3();
  const _playerFeetPos = new THREE.Vector3();
  const _enemyFireOrigin = new THREE.Vector3();

  const computeStereoPan = (sourcePos: THREE.Vector3): number => {
    camera.getWorldDirection(_camForward);
    _camRight.crossVectors(_camForward, camera.up).normalize();
    _toSource.subVectors(sourcePos, camera.position);
    const len = _toSource.length();
    if (len < 0.001) return 0;
    _toSource.divideScalar(len);
    return THREE.MathUtils.clamp(_toSource.dot(_camRight), -1, 1);
  };

  const computeRelativeAngleRad = (dirTowardAttacker: THREE.Vector3): number => {
    camera.getWorldDirection(_camForward);
    _camForward.y = 0;
    if (_camForward.lengthSq() < 1e-6) _camForward.set(0, 0, -1);
    _camForward.normalize();
    _camRight.set(-_camForward.z, 0, _camForward.x);

    const fwd = dirTowardAttacker.x * _camForward.x + dirTowardAttacker.z * _camForward.z;
    const right = dirTowardAttacker.x * _camRight.x + dirTowardAttacker.z * _camRight.z;
    return Math.atan2(right, fwd);
  };

  // Main simulation loop
  const gamepad = new GamepadInput();
  let lastTime = performance.now();
  let elapsed = 0;
  let pendingRecoil = { pitch: 0, yaw: 0, roll: 0 };
  let shoutCounter = 0;
  let prevGpFire = false;

  const fireEnemyBullet = (origin: THREE.Vector3, direction: THREE.Vector3): void => {
    ballistics.spawnBullet(origin, direction, 'enemy', false);
    _enemyFireOrigin.copy(origin);
    const dist = _enemyFireOrigin.distanceTo(camera.position);
    audio.playEnemyGunshot(dist, computeStereoPan(_enemyFireOrigin));
  };

  const tick = (now: number): void => {
    requestAnimationFrame(tick);

    const rawDt = (now - lastTime) * 0.001;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    elapsed += dt;

    // 0. Poll PS5 DualSense / Gamepad API
    const gp = gamepad.poll();
    osd.setGamepadConnected(gp.connected, gp.controllerName);

    const ps5Active = settings.inputMode === 'ps5' && gp.connected;
    if (ps5Active) {
      if (playerCombat.dead) {
        if (gp.reloadPressed || gp.confirmPressed) {
          respawnPlayer();
        }
      } else {
        if (gp.menuPressed) {
          if (osd.isDrawerOpen()) {
            osd.toggleSettingsDrawer(false);
            setFeedActive(true);
          } else {
            setFeedActive(false);
            osd.toggleSettingsDrawer(true);
          }
        } else if (gp.confirmPressed && !controller.isActive()) {
          osd.toggleSettingsDrawer(false);
          setFeedActive(true);
        }

        if (controller.isActive()) {
          if (gp.fireHeld !== prevGpFire) {
            weaponRig.setTriggerDown(gp.fireHeld);
            prevGpFire = gp.fireHeld;
          }
          if (gp.reloadPressed) weaponRig.triggerReload();
          if (gp.flashlightPressed) weaponRig.toggleFlashlight();
          if (gp.laserPressed) weaponRig.toggleLaser();
          if (gp.fireModePressed) weaponRig.toggleFireMode();
          if (gp.focusAdsTogglePressed) weaponRig.toggleFocusAds();
          if (gp.opticCyclePressed) weaponRig.cycleOptic(1);
          if (gp.switchWeaponPressed) {
            const nextWeapon =
              weaponRig.getState().weaponType === 'pistol' ? 'carbine' : 'pistol';
            weaponRig.switchWeapon(nextWeapon);
          }
        }
      }
    } else if (prevGpFire) {
      prevGpFire = false;
      weaponRig.setTriggerDown(false);
    }

    // Two-stage DualSense L2 trigger: light squeeze -> canted aim, full squeeze -> Focus ADS
    const canOperateWeapon = !playerCombat.dead && controller.isActive();
    const isAiming = canOperateWeapon && (rmbHeld || (ps5Active && gp.aimHeld));
    weaponRig.setAiming(isAiming);
    weaponRig.setAnalogFocusAds(canOperateWeapon && ps5Active && gp.focusAdsHeld);

    const currentWeaponState = weaponRig.getState();
    const preAdsState = weaponRig.getAdsRenderState();

    // 1. Update chest-mounted bodycam controller & free-aim deadzone
    const movement = controller.update(
      dt,
      elapsed,
      level.colliders,
      settings,
      currentWeaponState.isAiming,
      pendingRecoil,
      gp,
      preAdsState
    );
    pendingRecoil = { pitch: 0, yaw: 0, roll: 0 };

    if (!playerCombat.dead && movement.footstepTriggered) {
      audio.playFootstep(movement.isSprinting, movement.isCrouching);
    }

    // 2. Update decoupled weapon rig, attachments, bloom, recoil & projectile shots
    const freeAimAngles = controller.getWeaponOffsetAngles();
    const weaponResult = weaponRig.update(
      dt,
      elapsed,
      movement,
      freeAimAngles,
      settings,
      level.shootableMeshes
    );
    pendingRecoil.pitch += weaponResult.recoilKick.pitch;
    pendingRecoil.yaw += weaponResult.recoilKick.yaw;
    pendingRecoil.roll += weaponResult.recoilKick.roll;

    // 3. Spawn real ballistic projectiles for every round fired this frame
    if (!playerCombat.dead && weaponResult.shots.length > 0) {
      for (const shot of weaponResult.shots) {
        ballistics.spawnBullet(shot.origin, shot.direction, shot.weaponType, true);
        audio.playGunshot(shot.weaponType);
      }
      if (ps5Active) {
        const isCarbine = weaponResult.state.weaponType === 'carbine';
        gamepad.rumble(isCarbine ? 0.55 : 0.35, isCarbine ? 0.75 : 0.55, isCarbine ? 65 : 50);
      }
      const alertRange = weaponResult.state.weaponType === 'carbine' ? 42 : 30;
      enemies.notifyGunshot(camera.position, alertRange);
    }
    if (weaponResult.dryFireEvent) {
      audio.playDryFire();
    }
    if (weaponResult.reloadEvent) {
      audio.playReloadEvent(weaponResult.reloadEvent);
    }
    if (weaponResult.toggleLightEvent) {
      audio.playFlashlightClick();
    }

    // 4. Update hostile tactical operators (AI, cover, flanking, firing, ragdolls)
    const eyeH = movement.isCrouching ? 0.94 : 1.46;
    _playerFeetPos.set(
      camera.position.x,
      Math.max(0, camera.position.y - eyeH),
      camera.position.z
    );

    const enemyUpdate = enemies.update(
      dt,
      elapsed,
      playerCombat.dead ? new THREE.Vector3(0, -100, 0) : camera.position,
      level.colliders,
      level.shootableMeshes,
      fireEnemyBullet
    );
    if (enemyUpdate.shoutLines.length > 0 && !playerCombat.dead) {
      audio.playEnemyShout(shoutCounter++);
    }

    // 5. Step ballistic projectiles (gravity, falloff, penetration, ricochet, near-miss)
    const playerCapsule = playerCombat.dead
      ? null
      : {
          position: _playerFeetPos,
          radius: 0.36,
          height: movement.isCrouching ? 1.15 : 1.75,
        };

    const ballisticResult = ballistics.update(
      dt,
      level.shootableMeshes,
      enemies.hitboxes,
      playerCapsule
    );

    for (const nm of ballisticResult.nearMisses) {
      audio.playBulletWhiz(nm.distance, computeStereoPan(nm.point));
    }

    for (const hit of ballisticResult.hits) {
      if (hit.fromPlayer) {
        if (hit.zone === 'head' || hit.zone === 'torso' || hit.zone === 'limb') {
          const res = enemies.applyHit(hit);
          if (res) {
            const fleshZone: 'head' | 'torso' | 'limb' =
              res.zone === 'head' || res.zone === 'torso' || res.zone === 'limb'
                ? res.zone
                : hit.zone;
            const isHead = fleshZone === 'head';
            audio.playFleshHit(fleshZone, res.killed);
            audio.playHitMarker(isHead);
            osd.showHitMarker(isHead, res.killed);
            if (res.killed) {
              audio.playBodyFall();
              const label = isHead ? 'HEADSHOT' : fleshZone.toUpperCase();
              osd.pushKillFeed(`HOSTILE DOWN — ${label} ${Math.round(hit.distance)} m`);
            }
          }
        } else if (hit.zone === 'steel') {
          level.registerBulletImpact({
            hit: true,
            isSteelTarget: true,
            point: hit.point,
            normal: hit.normal,
            distance: hit.distance,
            targetId: hit.targetId,
          });
          audio.playImpact(true, hit.distance);
          osd.showHitMarker(false, false);
        } else {
          level.registerBulletImpact({
            hit: true,
            isSteelTarget: false,
            point: hit.point,
            normal: hit.normal,
            distance: hit.distance,
          });
          audio.playImpact(false, hit.distance);
          const grazing = Math.abs(hit.direction.dot(hit.normal)) < 0.26;
          if (grazing) {
            audio.playRicochet();
          }
        }
      } else {
        // Enemy projectile hit
        if (hit.zone === 'head' || hit.zone === 'torso' || hit.zone === 'limb') {
          if (!playerCombat.dead) {
            playerCombat.health = Math.max(0, playerCombat.health - hit.damage);
            playerCombat.lastDamageTime = elapsed;
            const towardAttacker = hit.direction.clone().negate();
            playerCombat.lastDamageDir = towardAttacker;

            osd.showDamageIndicator(computeRelativeAngleRad(towardAttacker));
            audio.playPlayerHurt(THREE.MathUtils.clamp(hit.damage / 25, 0.25, 1));

            // Visceral bodycam impact flinch
            pendingRecoil.pitch += (Math.random() - 0.3) * 0.055;
            pendingRecoil.yaw += (Math.random() - 0.5) * 0.05;
            pendingRecoil.roll += (Math.random() > 0.5 ? 1 : -1) * 0.075;

            if (playerCombat.health <= 0) {
              playerCombat.dead = true;
              rmbHeld = false;
              weaponRig.setTriggerDown(false);
              weaponRig.setAiming(false);
              weaponRig.setFocusAds(false);
              weaponRig.setAnalogFocusAds(false);
              document.exitPointerLock?.();
              osd.showDeathScreen(true, respawnPlayer);
            }
          }
        } else {
          level.registerBulletImpact({
            hit: true,
            isSteelTarget: hit.isSteelTarget,
            point: hit.point,
            normal: hit.normal,
            distance: hit.distance,
            targetId: hit.targetId,
          });
          audio.playImpact(hit.isSteelTarget, hit.distance);
        }
      }
    }

    // 6. Slow tactical recovery when out of fire for > 6.5s
    if (!playerCombat.dead && playerCombat.health > 0 && playerCombat.health < 100) {
      if (elapsed - playerCombat.lastDamageTime > 6.5) {
        playerCombat.health = Math.min(100, playerCombat.health + dt * 5.5);
      }
    }

    // 7. Update environment (flickering fluorescents, dust motes, target hinges, impact decals)
    level.update(dt, elapsed);

    // 8. Update continuous bodycam audio (room tone, buzz, gear rustle, sprint breath, low-HP heartbeat)
    audio.setPlayerHealth(playerCombat.health / 100);
    audio.update(dt, movement, settings);

    const adsRenderState = weaponRig.getAdsRenderState();

    // 9. Render HDR scene through Bodycam Optics Post-Processing pipeline
    postProcess.render(
      scene,
      camera,
      dt,
      elapsed,
      settings,
      movement.turnVelocityX,
      weaponResult.state.muzzleFlashIntensity,
      adsRenderState
    );

    // 10. Update Axon Body 4 OSD, combat indicators & bloom reticle
    osd.setPlayerHealth(playerCombat.health);
    osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    osd.showCrosshairBloom(weaponRig.getBloomRadians());
    osd.update(
      elapsed,
      postProcess.getCurrentExposure(),
      weaponResult.state,
      movement,
      audio.getAudioLevel(),
      level.targetsHitCount,
      level.totalTargets,
      adsRenderState
    );
  };

  requestAnimationFrame(tick);
}

bootstrap();
