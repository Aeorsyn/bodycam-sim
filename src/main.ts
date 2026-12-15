import * as THREE from 'three';
import {
  DEFAULT_BODYCAM_SETTINGS,
  type BodycamSettings,
  type HitZone,
  type LevelContext,
  type MapId,
  type PlayerCombatState,
} from './types/bodycam';
import type { NetBotState } from './types/multiplayer';
import {
  DEFAULT_CHARACTER_CUSTOMIZATION,
  PLAYSTYLE_LABELS,
  type BusinessId,
  type CharacterCustomization,
  type PdRankId,
  type PlaystylePreference,
  type PrisonOutfitId,
  type PropertyId,
  type RpArcPath,
  type RpFaction,
  type RpModeId,
  type VehicleAssetId,
} from './types/rp';
import { BodycamPostProcess, type TraumaRenderState } from './optics/BodycamPostProcess';
import { BodycamOSD } from './ui/BodycamOSD';
import { BodycamController } from './player/BodycamController';
import { WeaponRig } from './player/WeaponRig';
import { applyOperatorCustomization, getActiveWeaponMaterials } from './player/WeaponModels';
import { createCQBLevel } from './world/CQBLevel';
import { buildHotelLevel } from './world/HotelLevel';
import { buildForestLevel } from './world/ForestLevel';
import { buildCityLevel, PRISON_BOUNDS } from './world/CityLevel';
import { BodycamAudio } from './audio/BodycamAudio';
import { BallisticsSystem } from './combat/Ballistics';
import { EnemyManager } from './combat/EnemyManager';
import { GunsmithSystem } from './combat/GunsmithSystem';
import { NpcDialogueSystem } from './combat/NpcDialogueSystem';
import { OrdnanceSystem } from './combat/OrdnanceSystem';
import { RpModeManager } from './combat/RpModeManager';
import { GamepadInput, type GamepadSnapshot } from './player/GamepadInput';
import { TouchControls } from './player/TouchControls';
import { MultiplayerManager } from './net/MultiplayerManager';
import { RemotePlayerManager } from './net/RemotePlayerManager';
import {
  BATTLEFIELD_SCALE_CONFIGS,
  SOLDIER_CLASS_SPECS,
  type BattlefieldGameMode,
  type BattlefieldScale,
  type NYCLevelResult,
  type SoldierClass,
} from './types/battlefield';
import { buildDowntownNYCLevel } from './world/DowntownNYCLevel';
import {
  createBuildingDestructionSystem,
  type BuildingDestructionSystem,
} from './world/BuildingDestruction';
import { BattlefieldMode } from './combat/BattlefieldMode';
import { TacticalMovement } from './combat/TacticalMovement';
import { BattlefieldHUD } from './ui/BattlefieldHUD';
import { BattlefieldAudio } from './audio/BattlefieldAudio';

function bootstrap(): void {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement | null;
  const osdRoot = document.getElementById('osd-root') as HTMLElement | null;
  if (!canvas || !osdRoot) {
    throw new Error('Missing #viewport or #osd-root in DOM');
  }

  // Crisp lifelike photorealistic optical defaults for Downtown NYC (while keeping classic bodycam presets intact)
  const NYC_PHOTOREAL_OPTICS = {
    fisheyeStrength: 0.06,
    chromaticAberration: 0.1,
    isoNoise: 0.08,
    vignetteStrength: 0.18,
    sharpenStrength: 0.22,
    rollingShutter: 0.04,
    exposureBias: 0.0,
  } as const;

  // Mutable settings object shared across systems (starts in Downtown NYC photoreal optical profile)
  let settings: BodycamSettings = {
    ...DEFAULT_BODYCAM_SETTINGS,
    ...NYC_PHOTOREAL_OPTICS,
  };
  let userCustomizedOptics = false;

  // WebGL2 Renderer — calibrated ACESFilmic PBR pipeline (HDR scene pass handled in BodycamPostProcess)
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
  const isMobileCoarse =
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) ||
    /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
  const ADAPTIVE_DPR_MIN = 0.85;
  const ADAPTIVE_DPR_STEP = 0.15;
  const ADAPTIVE_WINDOW_SEC = 1.5;
  const ADAPTIVE_HIGH_MS = 26;
  const ADAPTIVE_LOW_MS = 15;
  const getTargetDpr = (): number =>
    isSoftwareGL ? 0.55 : Math.min(window.devicePixelRatio || 1, isMobileCoarse ? 1.5 : 2.0);
  let currentDpr = getTargetDpr();
  let frameTimeEmaMs = 16.67;
  let adaptiveWindowTimer = 0;

  renderer.setPixelRatio(currentDpr);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = !isSoftwareGL;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();

  // First-person camera (natural ~78 deg vertical FOV on NYC; wide-angle chest-mount on bodycam maps)
  const camera = new THREE.PerspectiveCamera(
    78,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.045,
    650
  );
  scene.add(camera);

  // Upgrade sun shadow map to 4096x4096 on hardware GL with calibrated anti-peter-panning bias
  const upgradeShadowMaps = (): void => {
    if (isSoftwareGL) return;
    const maxTexSize = renderer.capabilities.maxTextureSize || 2048;
    const sunShadowSize = maxTexSize >= 4096 ? 4096 : 2048;
    scene.traverse((obj) => {
      if (obj instanceof THREE.DirectionalLight && obj.castShadow) {
        obj.shadow.mapSize.set(sunShadowSize, sunShadowSize);
        obj.shadow.bias = -0.00035;
        obj.shadow.normalBias = 0.025;
        obj.shadow.radius = 2.0;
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

  // Battlefield 6 Downtown NYC active configuration
  let activeBfScale: BattlefieldScale = 'medium';
  let activeBfMode: BattlefieldGameMode = 'domination';
  let activeBfClass: SoldierClass = 'engineer';

  const buildMapLevel = (mapId: MapId): LevelContext => {
    const built =
      mapId === 'nyc'
        ? buildDowntownNYCLevel(scene, renderer, activeBfScale, settings.lightingPreset)
        : mapId === 'city'
          ? buildCityLevel(scene, renderer, settings.lightingPreset)
          : mapId === 'hotel'
            ? buildHotelLevel(scene, renderer, settings.lightingPreset)
            : mapId === 'forest'
              ? buildForestLevel(scene, renderer, settings.lightingPreset)
              : createCQBLevel(scene);
    if (mapId === 'warehouse') {
      built.setLightingPreset(settings.lightingPreset);
    }
    upgradeShadowMaps();
    return built;
  };

  // Build initial map (Battlefield 6 Downtown NYC — 100% Enterable & Destroyable)
  let activeMapId: MapId = 'nyc';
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

  // Multi-pass HDR Bodycam / Photoreal Optics Post-Processing
  const postProcess = new BodycamPostProcess(
    renderer,
    window.innerWidth,
    window.innerHeight
  );

  // Track UI toggle states (Photoreal vs Bodycam, HUD mode, Audio/Ambience, Touch UI)
  let photorealOpticsEnabled = activeMapId === 'nyc';
  let minimalHudEnabled = false;
  let audioMuted = false;
  let lastUnmutedVolume = settings.masterVolume > 0 ? settings.masterVolume : 0.8;
  let ambienceEnabled = true;

  const applyPhotorealOptics = (enabled: boolean, preserveCustomOptics = false): void => {
    photorealOpticsEnabled = enabled;
    postProcess.setPhotorealMode(enabled);
    weaponRig.setEyeLevelMode(enabled);
    if (!preserveCustomOptics) {
      if (enabled) {
        settings = { ...settings, ...NYC_PHOTOREAL_OPTICS };
      } else {
        settings = {
          ...settings,
          fisheyeStrength: DEFAULT_BODYCAM_SETTINGS.fisheyeStrength,
          chromaticAberration: DEFAULT_BODYCAM_SETTINGS.chromaticAberration,
          isoNoise: DEFAULT_BODYCAM_SETTINGS.isoNoise,
          vignetteStrength: DEFAULT_BODYCAM_SETTINGS.vignetteStrength,
          sharpenStrength: DEFAULT_BODYCAM_SETTINGS.sharpenStrength,
          rollingShutter: DEFAULT_BODYCAM_SETTINGS.rollingShutter,
          exposureBias: DEFAULT_BODYCAM_SETTINGS.exposureBias,
        };
      }
    }
  };

  // Sync photorealistic optical grading, eye-level ergonomics & daylight flashlight state per map
  const syncMapOpticalProfile = (mapId: MapId): void => {
    const isPhotoreal = mapId === 'nyc';
    weaponRig.setFlashlightEnabled(!isPhotoreal || settings.lightingPreset === 'night_raid');
    applyPhotorealOptics(isPhotoreal, userCustomizedOptics);
  };
  syncMapOpticalProfile(activeMapId);

  // Procedural Bodycam Mic & Foley Audio Engine
  const audio = new BodycamAudio();

  // Online Multiplayer remote avatars & Mobile Touch Controls
  const remotePlayers = new RemotePlayerManager(scene);
  const touchControls = new TouchControls(osdRoot);
  let touchControlsEnabled = touchControls.isVisible();
  touchControls.setHidden(true);

  let lobbyFriendlyFire = false;
  let activePlaystyle: PlaystylePreference = 'balanced';
  let localKills = 0;
  let pendingRemoteBotStates: NetBotState[] | null = null;
  let mp: MultiplayerManager | null = null;

  // Player combat, health & trauma state
  const playerCombat: PlayerCombatState = {
    health: 100,
    lastDamageTime: -99,
    lastDamageDir: null,
    dead: false,
  };
  let flashWhiteout = 0;
  let concussAmount = 0;
  const traumaState: TraumaRenderState = {
    flashWhiteout: 0,
    concussAmount: 0,
    lowHpAmount: 0,
    sirenPulse: 0,
  };
  let activeRpMode: RpModeId = 'tactical_clear';
  let activeRpFaction: RpFaction = 'blue';
  let rpMode: RpModeManager | null = null;
  const _ordOrigin = new THREE.Vector3();
  const _ordDir = new THREE.Vector3();
  const _ordRight = new THREE.Vector3();
  const _blastNormalUp = new THREE.Vector3(0, 1, 0);
  const _blastToSource = new THREE.Vector3();
  let lastPs5Active = false;

  // Authentic Axon Body 4 OSD + Live Optics Calibration Drawer
  const osd = new BodycamOSD(
    osdRoot,
    settings,
    (updated) => {
      const prevPreset = settings.lightingPreset;
      const opticsChanged =
        updated.fisheyeStrength !== settings.fisheyeStrength ||
        updated.chromaticAberration !== settings.chromaticAberration ||
        updated.isoNoise !== settings.isoNoise ||
        updated.vignetteStrength !== settings.vignetteStrength ||
        updated.sharpenStrength !== settings.sharpenStrength ||
        updated.rollingShutter !== settings.rollingShutter ||
        updated.exposureBias !== settings.exposureBias;
      if (opticsChanged) {
        userCustomizedOptics = true;
      }
      settings = { ...updated };
      if (settings.lightingPreset !== prevPreset) {
        level.setLightingPreset(settings.lightingPreset);
        if (activeMapId === 'nyc') {
          weaponRig.setFlashlightEnabled(settings.lightingPreset === 'night_raid');
        }
        if (mp && mp.getStatus().role === 'host') {
          mp.updateLobbyConfig({ lightingPreset: settings.lightingPreset });
        }
      }
    },
    () => {
      level.resetTargets();
      if (rpMode) {
        rpMode.reset();
        const rpState = rpMode.getHudState();
        enemies.setZombieMode(activeRpMode === 'zombie_horde', rpState.zombieWave ?? 1);
        osd.updateRpState(rpState);
      }
      enemies.reset();
      dialogue.reset();
      osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    }
  );
  osd.setActiveMap(activeMapId);
  osd.setMatchConfig(enemies.getMaxBots(), lobbyFriendlyFire);
  osd.setPlayerHealth(playerCombat.health);
  osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);

  // Reactive NPC Dialogue & Live Caption System
  const dialogue = new NpcDialogueSystem((ev) => osd.pushDialogueLine(ev));
  osd.setVoiceEnabled(dialogue.isVoiceEnabled());
  osd.setVoiceToggleCallback((enabled) => {
    dialogue.setVoiceEnabled(enabled);
  });

  let weaponsStripped = false;
  let prevAiming = false;
  let prevFocusAds = false;
  const triggerWeaponDrawnReaction = (distMeters = 8): void => {
    if (playerCombat.dead || weaponsStripped) return;
    if (activeRpMode === 'cops_robbers' && (!rpMode || !rpMode.isPoliceHostile())) {
      dialogue.trigger('weapon_drawn', undefined, distMeters);
    }
  };

  // Tactical Roleplay Mode Engine (Tactical Clear, Cops & Robbers, SWAT vs SWAT, Soldier vs Soldier, Zombie Horde)
  rpMode = new RpModeManager(scene, {
    onRadioLine: (line) => {
      audio.playRadioChirp();
      osd.pushRadioLine(line);
    },
    onLootGrab: () => {
      audio.playLootGrab();
      dialogue.trigger('robbery_caught', undefined, 6);
    },
    onExtractSuccess: () => {
      audio.playExtractSuccess();
    },
    onAlarmTrigger: () => {
      audio.playAlarmPulse();
      dialogue.trigger('robbery_caught', undefined, 10);
    },
    onWaveStart: (wave) => {
      audio.playWaveHorn();
      dialogue.trigger('zombie_panic', undefined, 10);
      enemies.setZombieMode(true, wave);
      const waveBots = Math.min(14, 7 + wave * 2);
      enemies.setMaxBots(waveBots);
      osd.setMatchConfig(waveBots, lobbyFriendlyFire);
    },
    onResupply: () => {
      weaponRig.resupplyAmmo();
      ordnance.reset();
      playerCombat.health = Math.min(100, playerCombat.health + 35);
      osd.setPlayerHealth(playerCombat.health);
      osd.updateOrdnance(ordnance.getHudState());
      audio.playAmmoResupply();
    },
    onTeleportPlayer: (pos, yaw) => {
      controller.resetPosition(pos, yaw ?? level.spawnYaw);
    },
    onPrisonStateChange: (inPrison, sentenceSec) => {
      enemies.setCityRoleVisuals?.({ prisonGuardsActive: inPrison });
      syncPrisonMode();
      dialogue.trigger('prison_taunt', 'PRISON GUARD', 8);
      if (inPrison) {
        osd.pushKillFeed(`ARRESTED // DREADPORT CORRECTIONAL (${Math.ceil(sentenceSec)}s)`);
      } else {
        osd.pushKillFeed('DREADPORT CORRECTIONAL // RELEASED');
      }
    },
    onPdRankChange: (rank) => {
      enemies.setCityRoleVisuals?.({ pdRank: rank });
    },
    onOpenGunsmith: () => {
      osd.setGunsmithOpen(true);
    },
    onWeaponsStrippedChange: (stripped, outfit) => {
      const wasStripped = weaponsStripped;
      weaponsStripped = stripped;
      weaponRig.setStripped(stripped);
      if (stripped) {
        const strippedOutfit =
          outfit === 'orange_shirtless' || outfit === 'orange_tank'
            ? 'streetwear'
            : 'civilian_jacket';
        applyOperatorCustomization(getActiveWeaponMaterials(), {
          outfit: strippedOutfit,
          palette: 'crimson',
          tattoo: activeCustomization.tattoo,
        });
      } else {
        applyOperatorCustomization(getActiveWeaponMaterials(), activeCustomization);
        if (wasStripped) {
          triggerWeaponDrawnReaction(7);
        }
      }
    },
  });

  // Modular Gunsmith & Rarity Armory System
  let activeCustomization: CharacterCustomization = { ...DEFAULT_CHARACTER_CUSTOMIZATION };
  const gunsmith = new GunsmithSystem();
  const applyActiveGunsmithLoadout = (): void => {
    const wid = gunsmith.getActiveWeaponId();
    const bp = gunsmith.getActiveBlueprint(wid);
    const stats = gunsmith.computeStats(wid);
    weaponRig.applyGunsmithLoadout(wid, stats, bp.rarity);
  };
  applyActiveGunsmithLoadout();

  osd.bindGunsmith(gunsmith, {
    getCash: () => rpMode?.getHudState().cashSecured ?? 0,
    spendCash: (amount: number) => rpMode?.spendCash(amount) ?? false,
    onLoadoutChanged: () => {
      applyActiveGunsmithLoadout();
      if (rpMode) osd.updateRpState(rpMode.getHudState());
    },
  });

  const syncPeacefulPolice = (): void => {
    if (!rpMode) return;
    enemies.setPeacefulMode(activeRpMode === 'cops_robbers' && !rpMode.isPoliceHostile());
  };

  const syncPrisonMode = (): void => {
    if (!rpMode) return;
    enemies.setPrisonMode({
      active: activeMapId === 'city' && activeRpMode === 'cops_robbers',
      bounds: PRISON_BOUNDS,
      guardsProvoked: rpMode.arePrisonGuardsProvoked(),
    });
  };

  enemies.setZombieAudioCallbacks?.({
    onGroan: (d) => {
      audio.playZombieGroan(d);
      if (d < 8) {
        dialogue.trigger('zombie_panic', undefined, d);
      }
    },
    onAttack: () => {
      audio.playZombieAttack();
      concussAmount = Math.max(concussAmount, 0.32);
      dialogue.trigger('zombie_panic', undefined, 5);
    },
  });

  const applyRpSelection = (mode: RpModeId, faction: RpFaction): void => {
    const modeChanged = mode !== activeRpMode;
    activeRpMode = mode;
    activeRpFaction = mode === 'zombie_horde' ? 'blue' : faction;

    // Default Cops & Robbers to Dreadport City open-world map when switching into it
    if (modeChanged && activeRpMode === 'cops_robbers' && activeMapId !== 'city') {
      loadMap('city', false);
      return;
    }

    rpMode!.configure(activeRpMode, activeRpFaction, activeMapId);
    const rpState = rpMode!.getHudState();
    enemies.setRpVisualTheme(activeRpMode, activeRpFaction);
    enemies.setCityRoleVisuals?.({
      prisonGuardsActive: Boolean(rpState.inPrison),
      pdRank: rpState.pdRank,
    });
    enemies.setZombieMode(activeRpMode === 'zombie_horde', rpState.zombieWave ?? 1);
    syncPeacefulPolice();
    syncPrisonMode();
    if (activeRpMode === 'zombie_horde') {
      const waveBots = Math.min(14, 7 + (rpState.zombieWave ?? 1) * 2);
      enemies.setMaxBots(waveBots);
      osd.setMatchConfig(waveBots, lobbyFriendlyFire);
    }
    if (!mp || mp.getStatus().role !== 'client') {
      enemies.reset();
    }
    osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    osd.updateRpState(rpState);
  };

  osd.setRpCallbacks({
    onModeChange: (mode) => applyRpSelection(mode, activeRpFaction),
    onFactionChange: (faction) => applyRpSelection(activeRpMode, faction),
  });

  osd.setCustomizationCallback((custom: CharacterCustomization) => {
    activeCustomization = { ...custom };
    applyOperatorCustomization(getActiveWeaponMaterials(), custom);
  });

  osd.setRpCareerCallbacks({
    onCreateGang: (name: string) => {
      if (!rpMode) return;
      rpMode.createGang(name);
      osd.updateRpState(rpMode.getHudState());
    },
    onBuyBusiness: (bizId: BusinessId) => {
      if (!rpMode) return;
      rpMode.buyBusiness(bizId);
      osd.updateRpState(rpMode.getHudState());
    },
    onIncorporate: (name: string) => {
      if (!rpMode) return;
      rpMode.incorporateEnterprise(name);
      osd.updateRpState(rpMode.getHudState());
    },
    onSelectPdRank: (rank: PdRankId) => {
      if (!rpMode) return;
      rpMode.setPdRank(rank);
      enemies.setCityRoleVisuals?.({ pdRank: rank });
      osd.updateRpState(rpMode.getHudState());
    },
  });

  osd.setRpAssetCallbacks({
    onSelectArcPath: (arc: RpArcPath) => {
      if (!rpMode) return;
      rpMode.setArcPath(arc);
      activeRpFaction = arc === 'pd' ? 'blue' : 'red';
      syncPeacefulPolice();
      syncPrisonMode();
      if (arc === 'criminal') {
        dialogue.trigger('police_challenge', 'METRO PD', 14);
      }
      osd.updateRpState(rpMode.getHudState());
    },
    onSelectPrisonOutfit: (outfit: PrisonOutfitId) => {
      if (!rpMode) return;
      rpMode.setPrisonOutfit(outfit);
      osd.updateRpState(rpMode.getHudState());
    },
    onBuyProperty: (id: PropertyId) => {
      if (!rpMode) return;
      rpMode.buyProperty(id);
      osd.updateRpState(rpMode.getHudState());
    },
    onBuyVehicle: (id: VehicleAssetId) => {
      if (!rpMode) return;
      rpMode.buyVehicle(id);
      osd.updateRpState(rpMode.getHudState());
    },
  });

  rpMode.configure(activeRpMode, activeRpFaction, activeMapId);
  const initialRpState = rpMode.getHudState();
  enemies.setRpVisualTheme(activeRpMode, activeRpFaction);
  enemies.setCityRoleVisuals?.({
    prisonGuardsActive: Boolean(initialRpState.inPrison),
    pdRank: initialRpState.pdRank,
  });
  enemies.setZombieMode(initialRpState.mode === 'zombie_horde', initialRpState.zombieWave ?? 1);
  syncPeacefulPolice();
  syncPrisonMode();
  osd.updateRpState(initialRpState);
  osd.setAdsCallbacks({
    onToggleFocusAds: () => {
      if (playerCombat.dead) return;
      weaponRig.toggleFocusAds();
      audio.playOpticClick();
      if (weaponRig.getAdsRenderState().focusAdsActive) {
        triggerWeaponDrawnReaction(9);
      }
    },
    onCycleOptic: () => {
      if (playerCombat.dead) return;
      weaponRig.cycleOptic(1);
      audio.playOpticClick();
    },
    onSelectOptic: (optic) => {
      if (playerCombat.dead) return;
      weaponRig.setOptic(optic);
      audio.playOpticClick();
    },
  });

  // Tactical Ordnance System (M67 Frag, M84 Flashbang, Satchel C4)
  const ordnance = new OrdnanceSystem(scene, {
    onPinPull: () => {
      audio.playPinPull();
      if (enemies.aliveCount > 0 && activeRpMode !== 'zombie_horde') {
        dialogue.trigger('flash_stun', undefined, 10);
      }
    },
    onBounce: (intensity) => {
      audio.playGrenadeBounce(intensity);
    },
    onFragExplode: (pos, dist, playerDmg, shock) => {
      audio.playFragExplosion(dist);
      controller.addTraumaImpulse(shock, pos);
      concussAmount = Math.max(concussAmount, shock);
      if (lastPs5Active) {
        gamepad.rumble(Math.min(1, shock * 0.95), Math.min(1, shock * 0.75), 260);
      }

      level.registerBulletImpact({
        hit: true,
        isSteelTarget: false,
        point: pos,
        normal: _blastNormalUp,
        distance: dist,
      });
      level.registerBlastDamage?.(pos, 6.5, 120);
      destruction?.registerBlast(pos, 6.5, 165, 'frag');
      bfMode?.applyBlastDamage(pos, 8.5, 130, 'M67 FRAG', true);
      if (activeMapId === 'nyc') {
        bfAudio.playExplosion(dist, 0.95);
        tacticalMovement.addCameraTrauma(shock);
      }
      enemies.notifyGunshot(pos, 48);
      if (enemies.aliveCount > 0 && activeRpMode !== 'zombie_horde') {
        dialogue.trigger('flash_stun', undefined, dist);
      }

      const mpStatusNow = mp?.getStatus();
      if (!mpStatusNow || mpStatusNow.role !== 'client') {
        const blast = enemies.applyAreaBlast(pos, 8.5, 130, level.colliders);
        if (blast.hits > 0) {
          osd.showHitMarker(false, blast.kills > 0);
        }
        if (blast.kills > 0) {
          localKills += blast.kills;
          audio.playBodyFall();
          for (let k = 0; k < blast.kills; k++) {
            rpMode?.recordBotKill();
            const msg = `HOSTILE DOWN — M67 FRAG ${Math.round(dist)} m`;
            osd.pushKillFeed(msg);
            if (mpStatusNow?.role === 'host') {
              mp?.sendKillfeed(`${osd.getCallsign()} // ${msg}`);
            }
          }
        }
      }

      if (playerDmg > 0) {
        _blastToSource.subVectors(pos, camera.position);
        if (_blastToSource.lengthSq() > 1e-4) _blastToSource.normalize();
        else _blastToSource.set(0, 0, -1);
        applyLocalDamage(playerDmg, _blastToSource, 'M67 FRAG');
      }
    },
    onFlashExplode: (pos, dist, flashIntensity) => {
      audio.playFlashbang(dist, flashIntensity);
      flashWhiteout = Math.max(flashWhiteout, flashIntensity);
      controller.addTraumaImpulse(flashIntensity * 0.45, pos);
      if (lastPs5Active && flashIntensity > 0.15) {
        gamepad.rumble(flashIntensity * 0.5, flashIntensity * 0.8, 220);
      }

      level.registerBulletImpact({
        hit: true,
        isSteelTarget: false,
        point: pos,
        normal: _blastNormalUp,
        distance: dist,
      });
      enemies.notifyGunshot(pos, 32);

      const blinded = enemies.applyFlashbang(pos, 15, level.colliders);
      if (blinded > 0) {
        if (activeRpMode !== 'zombie_horde') {
          dialogue.trigger('flash_stun', undefined, dist);
        }
        osd.pushKillFeed(
          `FLASHBANG: ${blinded} HOSTILE${blinded === 1 ? '' : 'S'} BLINDED`
        );
      }
    },
    onC4Plant: () => {
      audio.playC4Plant();
      if (enemies.aliveCount > 0 && activeRpMode !== 'zombie_horde') {
        dialogue.trigger('flash_stun', undefined, 10);
      }
    },
    onC4Clacker: () => {
      audio.playC4Clacker();
    },
    onC4Explode: (pos, dist, playerDmg, shock) => {
      audio.playC4Explosion(dist);
      controller.addTraumaImpulse(shock, pos);
      concussAmount = Math.max(concussAmount, shock);
      if (lastPs5Active) {
        gamepad.rumble(Math.min(1, shock), Math.min(1, shock * 0.85), 320);
      }

      level.registerBulletImpact({
        hit: true,
        isSteelTarget: false,
        point: pos,
        normal: _blastNormalUp,
        distance: dist,
      });
      level.registerBlastDamage?.(pos, 9.0, 220);
      destruction?.registerBlast(pos, 9.5, 340, 'c4');
      bfMode?.applyBlastDamage(pos, 10.5, 195, 'C4 CHARGE', true);
      if (activeMapId === 'nyc') {
        bfAudio.playExplosion(dist, 1.35);
        tacticalMovement.addCameraTrauma(shock * 1.25);
      }
      enemies.notifyGunshot(pos, 56);
      if (enemies.aliveCount > 0 && activeRpMode !== 'zombie_horde') {
        dialogue.trigger('flash_stun', undefined, dist);
      }

      const mpStatusNow = mp?.getStatus();
      if (!mpStatusNow || mpStatusNow.role !== 'client') {
        const blast = enemies.applyAreaBlast(pos, 10.5, 180, level.colliders);
        if (blast.hits > 0) {
          osd.showHitMarker(false, blast.kills > 0);
        }
        if (blast.kills > 0) {
          localKills += blast.kills;
          audio.playBodyFall();
          for (let k = 0; k < blast.kills; k++) {
            rpMode?.recordBotKill();
            const msg = `HOSTILE DOWN — C4 CHARGE ${Math.round(dist)} m`;
            osd.pushKillFeed(msg);
            if (mpStatusNow?.role === 'host') {
              mp?.sendKillfeed(`${osd.getCallsign()} // ${msg}`);
            }
          }
        }
      }

      if (playerDmg > 0) {
        _blastToSource.subVectors(pos, camera.position);
        if (_blastToSource.lengthSq() > 1e-4) _blastToSource.normalize();
        else _blastToSource.set(0, 0, -1);
        applyLocalDamage(playerDmg, _blastToSource, 'C4 CHARGE');
      }
    },
  });

  const computeThrowPose = (): void => {
    camera.getWorldDirection(_ordDir).normalize();
    _ordRight.crossVectors(_ordDir, camera.up).normalize();
    _ordOrigin
      .copy(camera.position)
      .addScaledVector(_ordDir, 0.32)
      .addScaledVector(_ordRight, 0.14);
    _ordOrigin.y -= 0.06;
  };

  const triggerFrag = (): void => {
    if (playerCombat.dead) return;
    computeThrowPose();
    if (ordnance.throwFrag(_ordOrigin, _ordDir)) {
      osd.updateOrdnance(ordnance.getHudState());
    }
  };

  const triggerFlash = (): void => {
    if (playerCombat.dead) return;
    computeThrowPose();
    if (ordnance.throwFlash(_ordOrigin, _ordDir)) {
      osd.updateOrdnance(ordnance.getHudState());
    }
  };

  const triggerC4Plant = (): void => {
    if (playerCombat.dead) return;
    camera.getWorldDirection(_ordDir).normalize();
    if (ordnance.plantC4(camera.position, _ordDir, level.colliders)) {
      osd.updateOrdnance(ordnance.getHudState());
    }
  };

  const triggerC4Detonate = (): void => {
    if (playerCombat.dead) return;
    if (ordnance.detonateC4()) {
      osd.updateOrdnance(ordnance.getHudState());
    }
  };

  osd.setOrdnanceCallbacks({
    onFrag: triggerFrag,
    onFlash: triggerFlash,
    onC4Plant: triggerC4Plant,
    onC4Detonate: triggerC4Detonate,
  });
  osd.updateOrdnance(ordnance.getHudState());

  const respawnPlayer = (): void => {
    playerCombat.health = 100;
    playerCombat.lastDamageTime = -99;
    playerCombat.lastDamageDir = null;
    playerCombat.dead = false;
    flashWhiteout = 0;
    concussAmount = 0;
    traumaState.flashWhiteout = 0;
    traumaState.concussAmount = 0;
    traumaState.lowHpAmount = 0;

    controller.resetPosition(level.spawnPosition, level.spawnYaw);
    weaponRig.reset();
    ordnance.reset();
    dialogue.reset();
    if (activeRpMode === 'zombie_horde' && rpMode) {
      rpMode.reset();
      const rpState = rpMode.getHudState();
      enemies.setZombieMode(true, rpState.zombieWave ?? 1);
      const waveBots = Math.min(14, 7 + (rpState.zombieWave ?? 1) * 2);
      enemies.setMaxBots(waveBots);
      osd.setMatchConfig(waveBots, lobbyFriendlyFire);
      osd.updateRpState(rpState);
    }
    if (!mp || mp.getStatus().role !== 'client') {
      enemies.reset();
    }
    level.resetTargets();

    osd.showDeathScreen(false, respawnPlayer);
    osd.setPlayerHealth(100);
    osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    osd.updateOrdnance(ordnance.getHudState());
    audio.setPlayerHealth(1);
    audio.setLowHpMuffle(0);
    setFeedActive(true);
    if (!touchControls.isVisible()) {
      controller.requestPointerLock();
    }
  };

  // ============================================================================
  // Battlefield 6: Downtown New York Systems (Destruction, Conquest, HUD, Audio)
  // ============================================================================
  const bfAudio = new BattlefieldAudio();
  const tacticalMovement = new TacticalMovement({
    onSlideStart: () => bfAudio.playSlide(),
    onVaultStart: () => bfAudio.playVault(),
  });

  let nycLevel: NYCLevelResult | null = null;
  let destruction: BuildingDestructionSystem | null = null;
  let bfMode: BattlefieldMode | null = null;
  const _artilleryRaycaster = new THREE.Raycaster();
  const _artilleryTarget = new THREE.Vector3();
  const _rpgOrigin = new THREE.Vector3();
  const _rpgDir = new THREE.Vector3();
  const _bfPrevPos = new THREE.Vector3();
  let bfFirstDeployShown = false;
  let nycEyeHeightOffset = 0.19;
  let nycSmoothedFov = 78;

  const applySoldierClassLoadout = (soldierClass: SoldierClass): void => {
    activeBfClass = soldierClass;
    const spec = SOLDIER_CLASS_SPECS[soldierClass];
    ordnance.setLoadout(spec.fragCount, spec.flashCount, spec.c4Count);
    tacticalMovement.setClassSpeedMultiplier(spec.moveSpeedMul);
    weaponRig.switchWeapon(spec.primaryWeapon);
    weaponRig.setOptic(spec.defaultOptic);
    bfMode?.setClass(soldierClass);
    osd.updateOrdnance(ordnance.getHudState());
  };

  const disposeBattlefieldSystems = (): void => {
    if (destruction) {
      destruction.dispose();
      destruction = null;
    }
    if (bfMode) {
      bfMode.dispose();
      bfMode = null;
    }
    nycLevel = null;
    tacticalMovement.reset();
    bfHud.hide();
    bfHud.hideDeployScreen();
    bfAudio.setAmbienceEnabled(false);
  };

  const initBattlefieldSystems = (built: NYCLevelResult): void => {
    disposeBattlefieldSystems();
    nycLevel = built;

    destruction = createBuildingDestructionSystem(
      scene,
      built.buildings,
      built.colliders,
      built.shootableMeshes,
      {
        onDamage: (ev) => {
          bfMode?.onBuildingDamaged(ev);
          if (ev.destroyed) {
            const dist = camera.position.distanceTo(ev.point);
            if (ev.material === 'glass') {
              bfAudio.playGlassShatter(dist);
            } else {
              bfAudio.playWallBreach(dist, ev.material);
            }
          }
        },
        onCollapse: (ev) => {
          bfMode?.onBuildingCollapsed(ev);
          const dist = camera.position.distanceTo(ev.center);
          bfAudio.playBuildingCollapse(dist, ev.phase);
        },
        onCameraShake: (intensity, origin) => {
          controller.addTraumaImpulse(intensity, origin);
          tacticalMovement.addCameraTrauma(intensity);
        },
        onDebrisDamage: (origin, radius, damage) => {
          bfMode?.applyBlastDamage(origin, radius, damage, 'BUILDING COLLAPSE', true);
          const dist = camera.position.distanceTo(origin);
          if (!playerCombat.dead && dist < radius) {
            const falloff = 1 - dist / Math.max(0.1, radius);
            const pDmg = Math.round(damage * falloff * 0.75);
            if (pDmg > 0) {
              _blastToSource.subVectors(origin, camera.position).normalize();
              applyLocalDamage(pDmg, _blastToSource, 'COLLAPSE DEBRIS');
            }
          }
        },
      }
    );

    bfMode = new BattlefieldMode(scene, built, {
      gameMode: activeBfMode,
      soldierClass: activeBfClass,
      callbacks: {
        onHitMarker: (kind) => {
          tacticalMovement.triggerHitMarker(kind);
          bfAudio.playHitmarker(kind === 'headshot', kind === 'kill');
        },
        onRpgLaunch: () => {
          bfAudio.playRpgLaunch();
          pendingRecoil.pitch += 0.14;
          pendingRecoil.roll += (Math.random() - 0.5) * 0.08;
          controller.addTraumaImpulse(0.28);
          weaponRig.triggerHeavyRecoil(2.8, 1.7);
        },
        onRpgExplode: (pos, radius, power) => {
          const dist = camera.position.distanceTo(pos);
          const shock = THREE.MathUtils.clamp(1.25 - dist / 28, 0.08, 1.35);
          bfAudio.playExplosion(dist, 1.4);
          destruction?.registerBlast(pos, radius, power * 190, 'rpg');
          level.registerBlastDamage?.(pos, radius, power * 190);
          bfMode?.applyBlastDamage(pos, radius * 1.15, 175, 'RPG-7', true);
          controller.addTraumaImpulse(shock, pos);
          tacticalMovement.addCameraTrauma(shock);
          if (!playerCombat.dead && dist < radius * 0.8) {
            const pDmg = Math.round((1 - dist / (radius * 0.8)) * 65);
            if (pDmg > 0) {
              _blastToSource.subVectors(pos, camera.position).normalize();
              applyLocalDamage(pDmg, _blastToSource, 'RPG-7');
            }
          }
        },
        onArtilleryIncoming: () => {
          bfAudio.playArtilleryIncoming(1.65);
        },
        onArtilleryImpact: (pos, radius, power) => {
          const dist = camera.position.distanceTo(pos);
          const shock = THREE.MathUtils.clamp(1.65 - dist / 42, 0.12, 1.65);
          bfAudio.playExplosion(dist, 1.85);
          destruction?.registerBlast(pos, radius, power * 230, 'rpg');
          level.registerBlastDamage?.(pos, radius, power * 230);
          bfMode?.applyBlastDamage(pos, radius * 1.2, 220, 'ARTILLERY', true);
          controller.addTraumaImpulse(shock, pos);
          tacticalMovement.addCameraTrauma(shock * 1.2);
          if (!playerCombat.dead && dist < radius) {
            const pDmg = Math.round((1 - dist / radius) * 85);
            if (pDmg > 0) {
              _blastToSource.subVectors(pos, camera.position).normalize();
              applyLocalDamage(pDmg, _blastToSource, 'ARTILLERY');
            }
          }
        },
        onSectorCaptured: (_sector, friendly) => {
          bfAudio.playSectorCaptured(friendly);
        },
        onPlayerDamaged: (damage, sourcePos) => {
          _blastToSource.subVectors(sourcePos, camera.position);
          if (_blastToSource.lengthSq() > 1e-4) _blastToSource.normalize();
          else _blastToSource.set(0, 0, -1);
          applyLocalDamage(damage, _blastToSource, 'OPFOR');
        },
        onPlayerSuppressed: (intensity) => {
          tacticalMovement.addSuppression(intensity);
        },
        onBulletSnap: (distance) => {
          bfAudio.playBulletSnap(distance);
        },
        onTacticalCallout: (callout) => {
          bfAudio.playRadioChirp(callout.team === 'friendly');
          bfHud.pushTacticalCallout({
            callsign: callout.callsign,
            role: callout.role.toUpperCase().replace('_', ' '),
            text: callout.text,
            friendly: callout.team === 'friendly',
            priority: callout.priority,
          });
        },
        onSmokeDeploy: (pos) => {
          bfAudio.playSmokeHiss(camera.position.distanceTo(pos));
        },
        onGrenadeBounce: (pos) => {
          bfAudio.playGrenadeBounce(camera.position.distanceTo(pos));
        },
        onAiFragExplode: (pos, radius, power, team) => {
          const dist = camera.position.distanceTo(pos);
          const shock = THREE.MathUtils.clamp(0.95 - dist / 22, 0.05, 1.0);
          bfAudio.playExplosion(dist, 0.95);
          destruction?.registerBlast(pos, radius, power * 155, 'frag');
          level.registerBlastDamage?.(pos, radius, power * 120);
          controller.addTraumaImpulse(shock, pos);
          tacticalMovement.addCameraTrauma(shock);
          if (team === 'enemy' && !playerCombat.dead && dist < radius) {
            const pDmg = Math.round((1 - dist / radius) * 58);
            if (pDmg > 0) {
              _blastToSource.subVectors(pos, camera.position);
              if (_blastToSource.lengthSq() > 1e-4) _blastToSource.normalize();
              else _blastToSource.set(0, 0, -1);
              applyLocalDamage(pDmg, _blastToSource, 'M67 FRAG');
            }
          }
        },
        onPlayerHeal: (amount) => {
          const maxHp = SOLDIER_CLASS_SPECS[activeBfClass].maxHealth;
          playerCombat.health = Math.min(maxHp, playerCombat.health + amount);
        },
        onPlayerResupply: () => {
          const spec = SOLDIER_CLASS_SPECS[activeBfClass];
          ordnance.setLoadout(spec.fragCount, spec.flashCount, spec.c4Count);
          osd.updateOrdnance(ordnance.getHudState());
        },
        onMatchEnd: () => {
          setFeedActive(false);
          document.exitPointerLock?.();
        },
      },
    });

    applySoldierClassLoadout(activeBfClass);
    bfHud.show();
    bfAudio.setAmbienceEnabled(ambienceEnabled);
  };

  const deployBattlefieldPlayer = (
    scale: BattlefieldScale,
    gameMode: BattlefieldGameMode,
    soldierClass: SoldierClass,
    spawnSectorId: string | null
  ): void => {
    const scaleChanged = scale !== activeBfScale || activeMapId !== 'nyc';
    activeBfScale = scale;
    activeBfMode = gameMode;
    activeBfClass = soldierClass;

    if (scaleChanged) {
      loadMap('nyc', false);
    } else if (bfMode) {
      bfMode.setGameMode(gameMode);
      applySoldierClassLoadout(soldierClass);
    }

    const sp = bfMode?.getSpawnPoint(spawnSectorId ?? undefined) ?? {
      position: level.spawnPosition,
      yaw: level.spawnYaw,
    };
    const maxHp = SOLDIER_CLASS_SPECS[activeBfClass].maxHealth;
    playerCombat.health = maxHp;
    playerCombat.lastDamageTime = -99;
    playerCombat.lastDamageDir = null;
    playerCombat.dead = false;
    flashWhiteout = 0;
    concussAmount = 0;
    traumaState.flashWhiteout = 0;
    traumaState.concussAmount = 0;
    traumaState.lowHpAmount = 0;

    controller.resetPosition(sp.position, sp.yaw);
    tacticalMovement.reset();
    weaponRig.reset();
    applySoldierClassLoadout(activeBfClass);

    bfHud.hideDeployScreen();
    osd.setExternalOverlayOpen(false);
    osd.setBattlefieldMode(true);
    osd.showDeathScreen(false, respawnPlayer);
    osd.setPlayerHealth(maxHp);
    audio.setPlayerHealth(1);
    audio.setLowHpMuffle(0);
    bfAudio.init();
    bfAudio.setAmbienceEnabled(ambienceEnabled);
    setFeedActive(true);
    if (!touchControls.isVisible()) {
      controller.requestPointerLock();
    }
  };

  const bfHud = new BattlefieldHUD(osdRoot, {
    onSelectScale: (scale) => {
      activeBfScale = scale;
      activeBfMode = BATTLEFIELD_SCALE_CONFIGS[scale].defaultMode;
    },
    onSelectMode: (mode) => {
      activeBfMode = mode;
    },
    onSelectClass: (soldierClass) => {
      activeBfClass = soldierClass;
    },
    onDeploy: (sel) => {
      if (sel.mapId === 'nyc') {
        bfFirstDeployShown = true;
        deployBattlefieldPlayer(sel.scale, sel.gameMode, sel.soldierClass, sel.spawnSectorId);
      } else {
        if (sel.mapId !== activeMapId) {
          loadMap(sel.mapId, false);
        }
        bfHud.hideDeployScreen();
        bfHud.hide();
        osd.setExternalOverlayOpen(false);
        osd.setBattlefieldMode(false);
        setFeedActive(true);
        if (!touchControls.isVisible()) {
          controller.requestPointerLock();
        }
      }
    },
    onRematch: () => {
      if (activeMapId === 'nyc') {
        loadMap('nyc', false);
        osd.setExternalOverlayOpen(true);
        bfHud.showDeployScreen({
          mapId: activeMapId,
          scale: activeBfScale,
          gameMode: activeBfMode,
          soldierClass: activeBfClass,
          sectors: nycLevel?.captureSectors,
          reason: 'redeploy',
        });
      }
    },
    onCloseDeploy: () => {
      bfHud.hideDeployScreen();
      if (activeMapId !== 'nyc') {
        bfHud.hide();
      }
      osd.setExternalOverlayOpen(false);
      if (!playerCombat.dead) {
        setFeedActive(true);
        if (!touchControls.isVisible()) {
          controller.requestPointerLock();
        }
      }
    },
  });

  const triggerRpg = (): void => {
    if (playerCombat.dead || !bfMode) return;
    camera.getWorldDirection(_rpgDir).normalize();
    _rpgOrigin.copy(camera.position).addScaledVector(_rpgDir, 0.75);
    bfMode.fireRpg(_rpgOrigin, _rpgDir);
  };

  const triggerArtilleryStrike = (): void => {
    if (playerCombat.dead || !bfMode) return;
    camera.getWorldDirection(_rpgDir).normalize();
    _artilleryRaycaster.set(camera.position, _rpgDir);
    _artilleryRaycaster.far = 220;
    const hits = _artilleryRaycaster.intersectObjects(level.shootableMeshes, true);
    if (hits.length > 0) {
      _artilleryTarget.copy(hits[0].point);
    } else {
      _artilleryTarget.copy(camera.position).addScaledVector(_rpgDir, 42);
      _artilleryTarget.y = 0;
    }
    bfMode.callArtilleryStrike(_artilleryTarget);
  };

  // Initialize Battlefield 6 systems immediately if initial map is Downtown NYC
  if (activeMapId === 'nyc') {
    initBattlefieldSystems(level as NYCLevelResult);
    osd.setBattlefieldMode(true);
    bfHud.setSuppressed(true); // Suppressed while Title Screen is open
  } else {
    bfHud.hide();
    osd.setBattlefieldMode(false);
  }

  const syncQuickTogglesState = (): void => {
    const ws = weaponRig.getState();
    osd.setQuickTogglesState({
      photorealOptics: photorealOpticsEnabled,
      lightingPreset: settings.lightingPreset,
      minimalHud: minimalHudEnabled,
      flashlightOn: ws.flashlightOn,
      laserOn: ws.laserOn,
      opticType: ws.opticType,
      fireMode: ws.fireMode ?? 'semi',
      touchControlsOn: touchControlsEnabled,
      audioMuted,
      ambienceOn: ambienceEnabled,
    });
  };

  const loadMap = (mapId: MapId, fromNetwork = false): void => {
    disposeBattlefieldSystems();
    disposeLevel(level);
    activeMapId = mapId;
    level = buildMapLevel(mapId);

    const maxHp = mapId === 'nyc' ? SOLDIER_CLASS_SPECS[activeBfClass].maxHealth : 100;
    playerCombat.health = maxHp;
    playerCombat.lastDamageTime = -99;
    playerCombat.lastDamageDir = null;
    playerCombat.dead = false;
    flashWhiteout = 0;
    concussAmount = 0;
    traumaState.flashWhiteout = 0;
    traumaState.concussAmount = 0;
    traumaState.lowHpAmount = 0;

    controller.resetPosition(level.spawnPosition, level.spawnYaw);
    weaponRig.reset();
    ordnance.reset();
    dialogue.reset();
    enemies.setLevel(level);
    enemies.setRpVisualTheme(activeRpMode, activeRpFaction);
    rpMode?.configure(activeRpMode, activeRpFaction, mapId);
    const rpState = rpMode?.getHudState();
    enemies.setZombieMode(activeRpMode === 'zombie_horde', rpState?.zombieWave ?? 1);
    syncPeacefulPolice();
    syncPrisonMode();
    if (activeRpMode === 'zombie_horde') {
      const waveBots = Math.min(14, 7 + (rpState?.zombieWave ?? 1) * 2);
      enemies.setMaxBots(waveBots);
      osd.setMatchConfig(waveBots, lobbyFriendlyFire);
    }
    level.resetTargets();

    if (mapId === 'nyc') {
      initBattlefieldSystems(level as NYCLevelResult);
    } else {
      bfHud.hide();
    }
    syncMapOpticalProfile(mapId);
    osd.setBattlefieldMode(mapId === 'nyc');

    osd.showDeathScreen(false, respawnPlayer);
    osd.setPlayerHealth(maxHp);
    osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    osd.updateOrdnance(ordnance.getHudState());
    osd.setActiveMap(mapId);
    if (rpMode) {
      osd.updateRpState(rpMode.getHudState());
    }
    audio.setPlayerHealth(1);
    audio.setLowHpMuffle(0);
    syncQuickTogglesState();

    if (!fromNetwork && mp && mp.getStatus().role === 'host') {
      mp.updateLobbyConfig({ mapId });
    }
  };

  // Ensure audio initializes on any first user gesture
  const ensureAudioInit = (): void => {
    audio.init();
    bfAudio.init();
  };
  window.addEventListener('pointerdown', ensureAudioInit, { passive: true });
  window.addEventListener('keydown', ensureAudioInit, { passive: true });

  let lmbHeld = false;
  let rmbHeld = false;

  const setFeedActive = (active: boolean): void => {
    controller.setActive(active);
    osd.setPointerLocked(active);
    touchControls.setHidden(!active || playerCombat.dead);
    canvas.style.cursor = active ? 'crosshair' : 'default';
    if (!active) {
      lmbHeld = false;
      rmbHeld = false;
      weaponRig.setTriggerDown(false);
      weaponRig.setAiming(false);
      weaponRig.setAnalogFocusAds(false);
    } else {
      audio.init();
      bfAudio.init();
    }
  };

  const openDeployOverlay = (reason: 'launch' | 'death' | 'redeploy' = 'redeploy'): void => {
    osd.toggleQuickToggles(false);
    osd.setExternalOverlayOpen(true);
    setFeedActive(false);
    document.exitPointerLock?.();
    bfHud.showDeployScreen({
      mapId: activeMapId,
      scale: activeBfScale,
      gameMode: activeBfMode,
      soldierClass: activeBfClass,
      sectors: nycLevel?.captureSectors,
      reason,
    });
  };

  const closeDeployOverlay = (resumeFeed = true): void => {
    bfHud.hideDeployScreen();
    if (activeMapId !== 'nyc') {
      bfHud.hide();
    }
    osd.setExternalOverlayOpen(false);
    if (resumeFeed && !playerCombat.dead) {
      setFeedActive(true);
      if (!touchControls.isVisible()) {
        controller.requestPointerLock();
      }
    }
  };

  osd.setMapChangeCallback((mapId) => {
    if (mapId !== activeMapId) {
      loadMap(mapId, false);
      if (mapId === 'nyc' && !osd.isTitleScreenVisible()) {
        openDeployOverlay('launch');
      }
    }
  });

  // Wire all accessible Quick Toggles (click & touch)
  osd.setQuickToggleCallbacks({
    onOpenDeploy: () => {
      if (playerCombat.dead) return;
      openDeployOverlay('redeploy');
    },
    onTogglePhotoreal: (enabled) => {
      userCustomizedOptics = false;
      applyPhotorealOptics(enabled, false);
      syncQuickTogglesState();
    },
    onSelectLighting: (preset) => {
      if (settings.lightingPreset !== preset) {
        settings = { ...settings, lightingPreset: preset };
        level.setLightingPreset(preset);
        osd.setLightingPreset(preset);
        if (activeMapId === 'nyc') {
          weaponRig.setFlashlightEnabled(preset === 'night_raid');
        }
        if (mp && mp.getStatus().role === 'host') {
          mp.updateLobbyConfig({ lightingPreset: preset });
        }
      }
      syncQuickTogglesState();
    },
    onToggleMinimalHud: (minimal) => {
      minimalHudEnabled = minimal;
      osd.setMinimalHud(minimal);
      bfHud.setMinimalHud(minimal);
      syncQuickTogglesState();
    },
    onToggleFlashlight: () => {
      weaponRig.toggleFlashlight();
      audio.playFlashlightClick();
      syncQuickTogglesState();
    },
    onToggleLaser: () => {
      weaponRig.toggleLaser();
      syncQuickTogglesState();
    },
    onSelectOptic: (optic) => {
      weaponRig.setOptic(optic);
      audio.playOpticClick();
      syncQuickTogglesState();
    },
    onToggleFireMode: () => {
      weaponRig.toggleFireMode();
      syncQuickTogglesState();
    },
    onOpenGunsmith: () => {
      setFeedActive(false);
      document.exitPointerLock?.();
      osd.setGunsmithOpen(true);
    },
    onOpenControls: () => {
      setFeedActive(false);
      document.exitPointerLock?.();
      osd.openMenuWindow('controls');
    },
    onToggleTouchControls: (enabled) => {
      touchControlsEnabled = enabled;
      touchControls.setForceEnabled(enabled);
      touchControls.setHidden(!enabled || playerCombat.dead || !controller.isActive());
      syncQuickTogglesState();
    },
    onToggleAudioMute: (muted) => {
      audioMuted = muted;
      if (muted) {
        if (settings.masterVolume > 0.01) {
          lastUnmutedVolume = settings.masterVolume;
        }
        settings = { ...settings, masterVolume: 0 };
      } else {
        settings = { ...settings, masterVolume: lastUnmutedVolume > 0.01 ? lastUnmutedVolume : 0.8 };
      }
      bfAudio.setMasterVolume(settings.masterVolume);
      syncQuickTogglesState();
    },
    onToggleAmbience: (enabled) => {
      ambienceEnabled = enabled;
      bfAudio.setAmbienceEnabled(enabled);
      syncQuickTogglesState();
    },
    onOpenTitle: () => {
      bfHud.hideDeployScreen();
      osd.setExternalOverlayOpen(false);
      setFeedActive(false);
      document.exitPointerLock?.();
      osd.showTitleScreen();
    },
    onTogglesDrawerChange: (open) => {
      if (open) {
        controller.setActive(false);
        touchControls.setHidden(true);
        canvas.style.cursor = 'default';
        lmbHeld = false;
        rmbHeld = false;
        weaponRig.setTriggerDown(false);
        weaponRig.setAiming(false);
        syncQuickTogglesState();
      } else if (
        !osd.isTitleScreenVisible() &&
        !bfHud.isDeployScreenVisible() &&
        !osd.isDrawerOpen() &&
        !osd.isGunsmithOpen() &&
        !playerCombat.dead
      ) {
        setFeedActive(true);
      }
    },
  });
  syncQuickTogglesState();

  // Engage immediately when user clicks DEPLOY / RESUME FEED in OSD (works on Android WebView without pointer lock)
  window.addEventListener('bc-deploy-feed', () => {
    if (playerCombat.dead) return;
    if (activeMapId === 'nyc' && !bfFirstDeployShown) {
      bfFirstDeployShown = true;
      openDeployOverlay('launch');
      return;
    }
    setFeedActive(true);
    if (!touchControls.isVisible()) {
      controller.requestPointerLock();
    }
  });

  // Open Pause/Briefing overlay when clicking the top-left MAP / MODE [ESC] HUD pill
  window.addEventListener('bc-open-briefing', () => {
    if (playerCombat.dead) return;
    osd.toggleSettingsDrawer(false);
    setFeedActive(false);
    osd.openActiveModeWindow();
    document.exitPointerLock?.();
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
    if (playerCombat.dead || osd.isTitleScreenVisible() || bfHud.isDeployScreenVisible()) return;
    if (osd.isQuickTogglesOpen()) {
      osd.toggleQuickToggles(false);
      if (!touchControls.isVisible()) {
        controller.requestPointerLock();
      }
      return;
    }
    if (!controller.isActive()) {
      if (!osd.isDrawerOpen()) {
        setFeedActive(true);
        controller.requestPointerLock();
      }
      return;
    }
    if (e.button === 0) {
      e.preventDefault();
      lmbHeld = true;
      weaponRig.setTriggerDown(true);
    } else if (e.button === 2) {
      e.preventDefault();
      rmbHeld = true;
      weaponRig.setAiming(true);
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) {
      lmbHeld = false;
      if (!prevGpFire && !prevTouchFire) {
        weaponRig.setTriggerDown(false);
      }
    } else if (e.button === 2) {
      rmbHeld = false;
    }
  });

  // Reconcile LMB/RMB if released outside browser window in non-pointer-locked fallback mode
  window.addEventListener('mousemove', (e) => {
    if (!controller.isActive() || controller.isPointerLocked()) return;
    if (lmbHeld && (e.buttons & 1) === 0) {
      lmbHeld = false;
      if (!prevGpFire && !prevTouchFire) {
        weaponRig.setTriggerDown(false);
      }
    }
    if (rmbHeld && (e.buttons & 2) === 0) {
      rmbHeld = false;
    }
  });

  window.addEventListener('blur', () => {
    lmbHeld = false;
    rmbHeld = false;
    weaponRig.setTriggerDown(false);
    weaponRig.setAiming(false);
  });

  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  // Weapon & UI hotkeys
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && osd.isGunsmithOpen()) {
      osd.setGunsmithOpen(false);
      return;
    }
    if (playerCombat.dead || osd.isTitleScreenVisible()) return;

    if (e.code === 'Escape') {
      if (bfHud.isDeployScreenVisible()) {
        closeDeployOverlay(true);
        return;
      }
      if (osd.isQuickTogglesOpen()) {
        osd.toggleQuickToggles(false);
        return;
      }
      if (osd.isDrawerOpen()) {
        osd.toggleSettingsDrawer(false);
        setFeedActive(true);
      } else if (controller.isActive()) {
        setFeedActive(false);
      }
      return;
    }

    if (e.code === 'KeyM' && !e.repeat) {
      e.preventDefault();
      if (bfHud.isDeployScreenVisible()) {
        closeDeployOverlay(true);
      } else {
        openDeployOverlay('redeploy');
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
        if (!e.repeat) {
          weaponRig.toggleFocusAds();
          audio.playOpticClick();
          if (weaponRig.getAdsRenderState().focusAdsActive) {
            triggerWeaponDrawnReaction(9);
          }
        }
        break;
      case 'KeyT':
        if (!e.repeat) {
          weaponRig.cycleOptic(1);
          audio.playOpticClick();
        }
        break;
      case 'KeyG':
        if (!e.repeat) triggerFrag();
        break;
      case 'KeyH':
        if (!e.repeat) triggerFlash();
        break;
      case 'KeyX':
        if (!e.repeat) triggerC4Plant();
        break;
      case 'KeyZ':
        if (!e.repeat) triggerC4Detonate();
        break;
      case 'Space':
        if (!e.repeat) {
          e.preventDefault();
          if (activeMapId !== 'nyc') {
            rpMode?.tryInteract(camera.position);
          }
        }
        break;
      case 'Digit1':
        weaponRig.switchWeapon('pistol');
        triggerWeaponDrawnReaction(8);
        break;
      case 'Digit2':
        weaponRig.switchWeapon('carbine');
        triggerWeaponDrawnReaction(8);
        break;
      case 'Digit3':
        if (!e.repeat && bfMode) {
          bfMode.useClassGadget(controller.getPosition());
        }
        break;
      case 'Digit4':
        if (!e.repeat && activeMapId === 'nyc') {
          triggerRpg();
        }
        break;
      case 'Digit5':
        if (!e.repeat && activeMapId === 'nyc') {
          triggerArtilleryStrike();
        }
        break;
      case 'Digit6':
        if (!e.repeat && bfMode) {
          bfMode.callUavRecon();
        }
        break;
      default:
        break;
    }
  });

  // Resize & Adaptive DPR handling (hardware/mobile WebGL only; disabled on software GL)
  const applyAdaptiveDpr = (nextDpr: number): void => {
    const maxDpr = getTargetDpr();
    const minDpr = isSoftwareGL ? maxDpr : Math.min(ADAPTIVE_DPR_MIN, maxDpr);
    const rounded = Math.round(THREE.MathUtils.clamp(nextDpr, minDpr, maxDpr) * 100) / 100;
    if (Math.abs(rounded - currentDpr) < 0.01) return;
    currentDpr = rounded;
    const width = window.innerWidth;
    const height = Math.max(1, window.innerHeight);
    renderer.setPixelRatio(currentDpr);
    renderer.setSize(width, height, false);
    postProcess.resize(width, height);
  };

  const onResize = (): void => {
    const width = window.innerWidth;
    const height = Math.max(1, window.innerHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    const maxDpr = getTargetDpr();
    const minDpr = isSoftwareGL ? maxDpr : Math.min(ADAPTIVE_DPR_MIN, maxDpr);
    currentDpr = isSoftwareGL ? maxDpr : THREE.MathUtils.clamp(currentDpr, minDpr, maxDpr);
    renderer.setPixelRatio(currentDpr);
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

  // Main simulation loop & MultiplayerManager wiring
  const gamepad = new GamepadInput();
  let lastTime = performance.now();
  let elapsed = 0;
  const pendingRecoil = { pitch: 0, yaw: 0, roll: 0 };
  let shoutCounter = 0;
  let prevGpFire = false;
  let prevTouchFire = false;
  let lastHidConnected = gamepad.isAdaptiveTriggersConnected();
  const _netCamEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _remoteFireOrigin = new THREE.Vector3();
  const _pvpDir = new THREE.Vector3();
  const _combinedHitboxes: THREE.Object3D[] = [];
  const _titleLookTarget = new THREE.Vector3();
  const _deadPlayerPos = new THREE.Vector3(0, -100, 0);
  const _enemyHitDir = new THREE.Vector3();
  const _lastDamageDir = new THREE.Vector3();
  const _playerCapsule = { position: _playerFeetPos, radius: 0.36, height: 1.75 };
  const _lightbarRgb: [number, number, number] = [32, 135, 255];
  const _titleMovement = {
    isMoving: false,
    isSprinting: false,
    isCrouching: false,
    leanAmount: 0,
    speed: 0,
    stridePhase: 0,
    footstepTriggered: false,
    footstepSide: 'left' as const,
    turnVelocityX: 0.12,
    turnVelocityY: 0,
    breathPhase: 0,
    freeAimX: 0,
    freeAimY: 0,
  };

  // Crisp subtle transition when deploying from the Title Screen into the live feed
  const DEPLOY_TRANSITION_SEC = 0.55;
  let deployTransition = 0;
  const _deployStartPos = new THREE.Vector3();
  const _deployStartQuat = new THREE.Quaternion();
  const _deployTargetPos = new THREE.Vector3();
  const _deployTargetQuat = new THREE.Quaternion();
  const deployVeil = document.createElement('div');
  deployVeil.style.cssText =
    'position:fixed;inset:0;pointer-events:none;z-index:25;background:radial-gradient(circle at 50% 50%,rgba(6,10,14,0.22) 0%,rgba(3,5,8,0.68) 100%);opacity:0;transition:opacity 380ms cubic-bezier(0.22,1,0.36,1);';
  osdRoot.appendChild(deployVeil);

  const triggerDeployTransition = (mapSwitched = false): void => {
    if (mapSwitched) {
      _deployStartPos.set(
        level.spawnPosition.x,
        level.spawnPosition.y + 2.2,
        level.spawnPosition.z + 4.5
      );
      _titleLookTarget.set(
        level.spawnPosition.x,
        level.spawnPosition.y + 1.45,
        level.spawnPosition.z - 2
      );
      const prevPos = _deployTargetPos.copy(camera.position);
      const prevQuat = _deployTargetQuat.copy(camera.quaternion);
      camera.position.copy(_deployStartPos);
      camera.lookAt(_titleLookTarget);
      _deployStartQuat.copy(camera.quaternion);
      camera.position.copy(prevPos);
      camera.quaternion.copy(prevQuat);
    } else {
      _deployStartPos.copy(camera.position);
      _deployStartQuat.copy(camera.quaternion);
    }
    deployTransition = 1;
    deployVeil.style.transition = 'none';
    deployVeil.style.opacity = '0.62';
    void deployVeil.offsetWidth;
    deployVeil.style.transition = 'opacity 380ms cubic-bezier(0.22,1,0.36,1)';
    deployVeil.style.opacity = '0';
  };

  const applyLocalDamage = (damage: number, towardAttacker: THREE.Vector3, killerLabel?: string): void => {
    if (playerCombat.dead) return;
    playerCombat.health = Math.max(0, playerCombat.health - damage);
    playerCombat.lastDamageTime = elapsed;
    _lastDamageDir.copy(towardAttacker);
    playerCombat.lastDamageDir = _lastDamageDir;

    const relAngle = computeRelativeAngleRad(towardAttacker);
    osd.showDamageIndicator(relAngle);
    if (activeMapId === 'nyc') {
      bfHud.triggerDamageIndicator(relAngle);
    }
    audio.playPlayerHurt(THREE.MathUtils.clamp(damage / 25, 0.25, 1));

    // Visceral bodycam impact flinch
    pendingRecoil.pitch += (Math.random() - 0.3) * 0.055;
    pendingRecoil.yaw += (Math.random() - 0.5) * 0.05;
    pendingRecoil.roll += (Math.random() > 0.5 ? 1 : -1) * 0.075;

    if (playerCombat.health <= 0) {
      // Cops & Robbers criminal arrest: wanted criminal is booked into Dreadport Correctional instead of KIA
      if (activeRpMode === 'cops_robbers' && activeRpFaction === 'red' && rpMode) {
        const preArrestState = rpMode.getHudState();
        if ((preArrestState.wantedLevel ?? 0) > 0 && !preArrestState.inPrison) {
          const arrested = rpMode.handleCriminalCaught();
          if (arrested) {
            playerCombat.health = 100;
            playerCombat.dead = false;
            flashWhiteout = 0;
            concussAmount = 0;
            traumaState.lowHpAmount = 0;
            osd.setPlayerHealth(100);
            osd.updateRpState(rpMode.getHudState());
            return;
          }
        }
      }

      playerCombat.dead = true;
      rpMode?.recordPlayerDeath();
      lmbHeld = false;
      rmbHeld = false;
      prevGpFire = false;
      prevTouchFire = false;
      weaponRig.setTriggerDown(false);
      weaponRig.setAiming(false);
      weaponRig.setFocusAds(false);
      weaponRig.setAnalogFocusAds(false);
      touchControls.setHidden(true);
      document.exitPointerLock?.();
      if (activeMapId === 'nyc' && bfMode) {
        bfMode.recordPlayerDeath(killerLabel ?? 'OPFOR', killerLabel ?? 'RIFLE');
        openDeployOverlay('death');
      } else {
        osd.showDeathScreen(true, respawnPlayer);
      }
      if (killerLabel) {
        const msg = `${killerLabel} ELIMINATED ${osd.getCallsign()}`;
        osd.pushKillFeed(msg);
        mp?.sendKillfeed(msg);
      }
    }
  };

  mp = new MultiplayerManager({
    onStatusChange: (status) => {
      osd.setMultiplayerStatus(status);
    },
    onLobbyConfig: (cfg) => {
      lobbyFriendlyFire = cfg.friendlyFire;
      enemies.setMaxBots(cfg.maxBots);
      osd.setMatchConfig(cfg.maxBots, cfg.friendlyFire);
      if (cfg.mapId !== activeMapId) {
        loadMap(cfg.mapId, true);
      }
      if (cfg.lightingPreset !== settings.lightingPreset) {
        settings = { ...settings, lightingPreset: cfg.lightingPreset };
        level.setLightingPreset(cfg.lightingPreset);
        osd.setLightingPreset(cfg.lightingPreset);
      }
    },
    onRemotePlayerUpdate: (player) => {
      remotePlayers.upsertPlayer(player);
    },
    onRemotePlayerLeave: (peerId) => {
      remotePlayers.removePlayer(peerId);
    },
    onRemoteFire: (ev) => {
      remotePlayers.triggerMuzzleFlash(ev.shooterId);
      _remoteFireOrigin.set(ev.ox, ev.oy, ev.oz);
      const dist = _remoteFireOrigin.distanceTo(camera.position);
      audio.playEnemyGunshot(dist, computeStereoPan(_remoteFireOrigin));
    },
    onLocalDamaged: (ev) => {
      if (!lobbyFriendlyFire) return;
      const attacker = mp?.getRemotePlayers().find((p) => p.id === ev.attackerId);
      if (attacker) {
        _pvpDir.set(attacker.x - camera.position.x, 0, attacker.z - camera.position.z);
        if (_pvpDir.lengthSq() > 1e-4) _pvpDir.normalize();
        else _pvpDir.set(0, 0, -1);
      } else {
        _pvpDir.set(0, 0, -1);
      }
      applyLocalDamage(ev.damage, _pvpDir, attacker?.callsign ?? 'SQUAD');
    },
    onBotStates: (bots) => {
      pendingRemoteBotStates = bots;
    },
    onRemoteBotHit: (botId, damage, hitZone, attackerId) => {
      const killed = enemies.applyRemoteBotDamage(botId, damage, hitZone);
      if (killed) {
        rpMode?.recordBotKill();
        const attacker = mp?.getRemotePlayers().find((p) => p.id === attackerId);
        const tag = attacker?.callsign ?? 'SQUAD';
        const msg = `${tag} DOWNED HOSTILE (${hitZone.toUpperCase()})`;
        osd.pushKillFeed(msg);
        mp?.sendKillfeed(msg);
      }
    },
    onKillfeed: (message) => {
      osd.pushKillFeed(message);
    },
  });

  const applyPlaystylePreference = (pref: PlaystylePreference): void => {
    activePlaystyle = pref;
    if (pref === 'pve_npc') {
      lobbyFriendlyFire = false;
      osd.setMatchConfig(enemies.getMaxBots(), false);
      if (mp!.getStatus().role === 'host') {
        mp!.updateLobbyConfig({ friendlyFire: false });
      }
    } else if (pref === 'pvp_hostile') {
      lobbyFriendlyFire = true;
      osd.setMatchConfig(enemies.getMaxBots(), true);
      if (mp!.getStatus().role === 'host') {
        mp!.updateLobbyConfig({ friendlyFire: true });
      }
    } else if (pref === 'criminal_empire') {
      applyRpSelection('cops_robbers', 'red');
    } else if (pref === 'pd_career') {
      applyRpSelection('cops_robbers', 'blue');
    }
    osd.setMultiplayerStatus(mp!.getStatus());
  };

  osd.setAdaptiveTriggersStatus(
    gamepad.isAdaptiveTriggersConnected(),
    gamepad.isWebHidSupported()
  );

  osd.setTitleCallbacks({
    onEnter: () => {
      triggerDeployTransition(false);
      controller.resetPosition(level.spawnPosition, level.spawnYaw);
    },
    onPlayDowntownNyc: (openDeploy = false) => {
      if (activeMapId !== 'nyc') {
        loadMap('nyc', false);
      }
      bfFirstDeployShown = true;
      if (openDeploy) {
        openDeployOverlay('launch');
      } else {
        triggerDeployTransition(false);
        deployBattlefieldPlayer(activeBfScale, activeBfMode, activeBfClass, null);
      }
    },
    onQuickPlayCityRp: () => {
      const targetFaction: RpFaction = activePlaystyle === 'pd_career' ? 'blue' : 'red';
      activeRpMode = 'cops_robbers';
      activeRpFaction = targetFaction;
      if (activeMapId !== 'city') {
        loadMap('city', false);
        triggerDeployTransition(true);
      } else {
        triggerDeployTransition(false);
        applyRpSelection('cops_robbers', targetFaction);
        controller.resetPosition(level.spawnPosition, level.spawnYaw);
      }
    },
    onSelectModeDestination: (dest) => {
      if (dest === 'rp') {
        const targetFaction: RpFaction = activePlaystyle === 'pd_career' ? 'blue' : 'red';
        activeRpMode = 'cops_robbers';
        activeRpFaction = targetFaction;
        if (activeMapId !== 'city') {
          loadMap('city', false);
        } else {
          applyRpSelection('cops_robbers', targetFaction);
        }
      } else if (dest === 'zombie') {
        activeRpMode = 'zombie_horde';
        activeRpFaction = 'blue';
        if (settings.lightingPreset !== 'night_raid') {
          settings = { ...settings, lightingPreset: 'night_raid' };
          osd.setLightingPreset('night_raid');
        }
        if (activeMapId !== 'forest') {
          loadMap('forest', false);
        } else {
          level.setLightingPreset('night_raid');
          applyRpSelection('zombie_horde', 'blue');
        }
        if (mp && mp.getStatus().role === 'host') {
          mp.updateLobbyConfig({ lightingPreset: 'night_raid' });
        }
      } else if (dest === 'combat') {
        if (activeRpMode === 'cops_robbers' || activeRpMode === 'zombie_horde') {
          applyRpSelection('tactical_clear', 'blue');
        }
      } else if (dest === 'multiplayer') {
        osd.setMultiplayerStatus(mp!.getStatus());
      }
    },
    onPairAdaptiveTriggers: async () => {
      if (!gamepad.isWebHidSupported()) {
        osd.setAdaptiveTriggersStatus(false, false);
        osd.pushKillFeed('WEBHID NOT SUPPORTED IN THIS BROWSER — USING RUMBLE FALLBACK');
        return false;
      }
      const ok = await gamepad.pairAdaptiveTriggers();
      lastHidConnected = ok;
      osd.setAdaptiveTriggersStatus(ok, true);
      osd.pushKillFeed(
        ok
          ? 'PS5 DUALSENSE ADAPTIVE TRIGGERS PAIRED (WEBHID)'
          : 'DUALSENSE PAIRING CANCELED'
      );
      return ok;
    },
    onPlaystyleChange: (pref) => {
      applyPlaystylePreference(pref);
    },
  });

  osd.setMultiplayerCallbacks({
    onHostMatch: async (callsign) => {
      enemies.setNetworkAuthority(true);
      try {
        const code = await mp!.hostRoom(callsign, {
          mapId: activeMapId,
          lightingPreset: settings.lightingPreset,
          maxBots: enemies.getMaxBots(),
          friendlyFire: lobbyFriendlyFire,
        });
        osd.pushKillFeed(`HOSTING MATCH // ${code} [${PLAYSTYLE_LABELS[activePlaystyle]}]`);
      } catch (err) {
        osd.pushKillFeed(`HOST FAILED: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    onJoinMatch: async (roomCode, callsign) => {
      try {
        await mp!.joinRoom(roomCode, callsign);
        enemies.setNetworkAuthority(false);
        osd.pushKillFeed(`CONNECTED TO ${roomCode} [${PLAYSTYLE_LABELS[activePlaystyle]}]`);
      } catch (err) {
        enemies.setNetworkAuthority(true);
        osd.pushKillFeed(`JOIN FAILED: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    onLeaveMatch: () => {
      mp!.leaveRoom();
      remotePlayers.clear();
      enemies.setNetworkAuthority(true);
      pendingRemoteBotStates = null;
      osd.pushKillFeed('LEFT ONLINE MATCH');
    },
    onBotCountChange: (count) => {
      enemies.setMaxBots(count);
      if (mp!.getStatus().role === 'host') {
        mp!.updateLobbyConfig({ maxBots: count });
      }
    },
    onFriendlyFireChange: (enabled) => {
      lobbyFriendlyFire = enabled;
      if (mp!.getStatus().role === 'host') {
        mp!.updateLobbyConfig({ friendlyFire: enabled });
      }
    },
  });
  osd.setMultiplayerStatus(mp.getStatus());

  const findRemoteHitMeta = (
    obj?: THREE.Object3D
  ): { remotePeerId: string; hitZone: HitZone } | null => {
    let cur: THREE.Object3D | null = obj ?? null;
    while (cur) {
      const peerId = cur.userData?.remotePeerId;
      if (typeof peerId === 'string' && peerId.length > 0) {
        const rawZone = cur.userData?.hitZone;
        const hitZone: HitZone =
          rawZone === 'head' || rawZone === 'limb' ? rawZone : 'torso';
        return { remotePeerId: peerId, hitZone };
      }
      cur = cur.parent;
    }
    return null;
  };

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

    // Adaptive DPR scaling on hardware/mobile WebGL (disabled on software GL)
    if (!isSoftwareGL && !document.hidden && rawDt > 0 && rawDt < 0.25) {
      const emaAlpha = 1 - Math.exp(-dt / 0.4);
      frameTimeEmaMs += (rawDt * 1000 - frameTimeEmaMs) * emaAlpha;
      adaptiveWindowTimer += dt;
      if (adaptiveWindowTimer >= ADAPTIVE_WINDOW_SEC) {
        adaptiveWindowTimer = 0;
        const maxDpr = getTargetDpr();
        const minDpr = Math.min(ADAPTIVE_DPR_MIN, maxDpr);
        if (frameTimeEmaMs > ADAPTIVE_HIGH_MS && currentDpr > minDpr + 0.005) {
          applyAdaptiveDpr(Math.max(minDpr, currentDpr - ADAPTIVE_DPR_STEP));
        } else if (frameTimeEmaMs < ADAPTIVE_LOW_MS && currentDpr < maxDpr - 0.005) {
          applyAdaptiveDpr(Math.min(maxDpr, currentDpr + ADAPTIVE_DPR_STEP));
        }
      }
    }

    // 0. Poll PS5 DualSense / Gamepad API & Mobile Touch Controls
    const gp = gamepad.poll();
    osd.setGamepadConnected(gp.connected, gp.controllerName);
    const hidNow = gamepad.isAdaptiveTriggersConnected();
    if (hidNow !== lastHidConnected) {
      lastHidConnected = hidNow;
      osd.setAdaptiveTriggersStatus(hidNow, gamepad.isWebHidSupported());
    }
    const touch = touchControls.poll();

    // Cinematic Title Screen: slow atmospheric camera pan over the live 3D bodycam feed
    if (osd.isTitleScreenVisible()) {
      bfHud.setSuppressed(true);
      if (gp.connected && gp.confirmPressed) {
        osd.dismissTitleScreen(false);
      } else {
        const angle = elapsed * 0.14;
        const radius = activeMapId === 'nyc' ? 24 : activeMapId === 'city' ? 14 : 6;
        const centerX = level.spawnPosition.x;
        const centerZ = level.spawnPosition.z - (activeMapId === 'nyc' ? 14 : activeMapId === 'city' ? 10 : 4);
        camera.position.set(
          centerX + Math.sin(angle) * radius,
          level.spawnPosition.y + (activeMapId === 'nyc' ? 12.5 : activeMapId === 'city' ? 4.2 : 2.1) + Math.sin(elapsed * 0.35) * 0.25,
          centerZ + Math.cos(angle) * radius
        );
        _titleLookTarget.set(
          centerX + Math.sin(angle * 0.5) * 3,
          level.spawnPosition.y + (activeMapId === 'nyc' ? 6.0 : 1.6),
          centerZ - 4
        );
        const targetTitleFov = activeMapId === 'nyc' ? 74 : 106;
        if (Math.abs(camera.fov - targetTitleFov) > 0.1) {
          camera.fov = targetTitleFov;
          camera.updateProjectionMatrix();
        }
        camera.lookAt(_titleLookTarget);
        level.update(dt, elapsed);

        const titleAds = weaponRig.getAdsRenderState();
        postProcess.render(
          scene,
          camera,
          dt,
          elapsed,
          settings,
          0.12,
          0,
          titleAds,
          traumaState
        );
        _titleMovement.breathPhase = elapsed;
        osd.update(
          elapsed,
          postProcess.getCurrentExposure(),
          weaponRig.getState(),
          _titleMovement,
          0.08,
          level.targetsHitCount,
          level.totalTargets,
          titleAds
        );
        return;
      }
    }

    if (touch.menuPressed && !playerCombat.dead) {
      if (osd.isDrawerOpen()) {
        osd.toggleSettingsDrawer(false);
        setFeedActive(true);
      } else if (controller.isActive()) {
        setFeedActive(false);
      } else {
        setFeedActive(true);
      }
    }

    const ps5Active = settings.inputMode === 'ps5' && gp.connected;
    lastPs5Active = ps5Active;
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
            prevGpFire = gp.fireHeld;
            weaponRig.setTriggerDown(lmbHeld || prevGpFire || prevTouchFire);
          }
          if (gp.reloadPressed) weaponRig.triggerReload();
          if (gp.flashlightPressed) weaponRig.toggleFlashlight();
          if (gp.laserPressed) weaponRig.toggleLaser();
          if (gp.fireModePressed) weaponRig.toggleFireMode();
          if (gp.focusAdsTogglePressed) {
            weaponRig.toggleFocusAds();
            audio.playOpticClick();
          }
          if (gp.opticCyclePressed) {
            weaponRig.cycleOptic(1);
            audio.playOpticClick();
          }
          if (gp.fragPressed) triggerFrag();
          if (gp.flashPressed) triggerFlash();
          if (gp.c4PlantPressed) triggerC4Plant();
          if (gp.c4DetonatePressed) triggerC4Detonate();
          if (gp.confirmPressed) rpMode?.tryInteract(camera.position);
          if (gp.switchWeaponPressed) {
            const nextWeapon =
              weaponRig.getState().weaponType === 'pistol' ? 'carbine' : 'pistol';
            weaponRig.switchWeapon(nextWeapon);
            triggerWeaponDrawnReaction(8);
          }
        }
      }
    } else if (prevGpFire) {
      prevGpFire = false;
      weaponRig.setTriggerDown(lmbHeld || prevTouchFire);
    }

    // Mobile Touch Controls action bindings
    if (touch.active && !playerCombat.dead && controller.isActive()) {
      if (touch.fireHeld !== prevTouchFire) {
        prevTouchFire = touch.fireHeld;
        weaponRig.setTriggerDown(lmbHeld || prevGpFire || prevTouchFire);
      }
      if (touch.reloadPressed) weaponRig.triggerReload();
      if (touch.flashlightPressed) weaponRig.toggleFlashlight();
      if (touch.focusAdsTogglePressed) {
        weaponRig.toggleFocusAds();
        audio.playOpticClick();
      }
      if (touch.opticCyclePressed) {
        weaponRig.cycleOptic(1);
        audio.playOpticClick();
      }
      if (touch.fragPressed) triggerFrag();
      if (touch.flashPressed) triggerFlash();
      if (touch.c4PlantPressed) triggerC4Plant();
      if (touch.c4DetonatePressed) triggerC4Detonate();
      if (touch.interactPressed) rpMode?.tryInteract(camera.position);
      if (touch.weaponTogglePressed) {
        const nextWeapon =
          weaponRig.getState().weaponType === 'pistol' ? 'carbine' : 'pistol';
        weaponRig.switchWeapon(nextWeapon);
        triggerWeaponDrawnReaction(8);
      }
    } else if (prevTouchFire) {
      prevTouchFire = false;
      weaponRig.setTriggerDown(lmbHeld || prevGpFire);
    }

    // Two-stage DualSense L2 trigger + RMB + Mobile Touch AIM (also engaged while holding touch FIRE)
    const canOperateWeapon = !playerCombat.dead && controller.isActive();
    const isAiming =
      canOperateWeapon &&
      (rmbHeld || (ps5Active && gp.aimHeld) || (touch.active && touch.aimHeld));
    weaponRig.setAiming(isAiming);
    weaponRig.setAnalogFocusAds(
      canOperateWeapon && ((ps5Active && gp.focusAdsHeld) || touch.focusAdsHeld)
    );

    const currentWeaponState = weaponRig.getState();
    const preAdsState = weaponRig.getAdsRenderState();
    const isFiringIntent = canOperateWeapon && weaponRig.isFiringIntent();

    // Reactive civilian / peaceful PD dialogue on aiming or Focus ADS rising edge
    const focusAdsNow = canOperateWeapon && preAdsState.focusAdsActive;
    if ((isAiming && !prevAiming) || (focusAdsNow && !prevFocusAds)) {
      triggerWeaponDrawnReaction(9);
    }
    prevAiming = isAiming;
    prevFocusAds = focusAdsNow;

    // Merge PS5 + Touch analog/stick inputs cleanly for BodycamController
    let controllerGamepad: GamepadSnapshot | null = gp;
    let controllerSettings = settings;
    if (touch.active) {
      // Divide by neutral stick scale (2.65) so BodycamController applies consistent
      // aim damping (1.55/2.65) when canted-aiming/firing and FOV scaling in Focus ADS.
      const touchRadPerPx = 0.0042;
      const safeDt = Math.max(dt, 0.004);
      const touchLookX = (touch.lookDeltaX * touchRadPerPx) / (2.65 * safeDt);
      const touchLookY = (touch.lookDeltaY * touchRadPerPx) / (2.65 * 0.78 * safeDt);

      controllerGamepad = {
        ...gp,
        connected: true,
        moveX: THREE.MathUtils.clamp((ps5Active ? gp.moveX : 0) + touch.moveX, -1, 1),
        moveY: THREE.MathUtils.clamp((ps5Active ? gp.moveY : 0) + touch.moveY, -1, 1),
        lookX: (ps5Active ? gp.lookX : 0) + touchLookX,
        lookY: (ps5Active ? gp.lookY : 0) + touchLookY,
        sprintHeld: (ps5Active && gp.sprintHeld) || touch.sprint,
        crouchPressed: (ps5Active && gp.crouchPressed) || touch.crouchTogglePressed,
        leanLeft: (ps5Active && gp.leanLeft) || touch.leanLeftHeld,
        leanRight: (ps5Active && gp.leanRight) || touch.leanRightHeld,
      };
      controllerSettings =
        settings.inputMode === 'ps5' ? settings : { ...settings, inputMode: 'ps5' };
    }

    // 1. Update chest-mounted bodycam controller & free-aim deadzone
    const movement = controller.update(
      dt,
      elapsed,
      level.colliders,
      controllerSettings,
      currentWeaponState.isAiming,
      pendingRecoil,
      controllerGamepad,
      preAdsState,
      isFiringIntent
    );
    pendingRecoil.pitch = 0;
    pendingRecoil.yaw = 0;
    pendingRecoil.roll = 0;

    // 1b. Layer BF6 TacticalMovement (tac-sprint, crouch-slide, mantle/vault, stairs, multi-floor gravity, camera shake)
    //     + true human eye-level camera height (~1.65m standing, ~1.06m crouch) & distortion-free natural FOV on NYC
    let tacMoveState = undefined;
    if (activeMapId === 'nyc' && nycLevel) {
      const pPos = controller.getPosition();
      _bfPrevPos.copy(pPos);
      tacMoveState = tacticalMovement.update(dt, {
        playerPos: pPos,
        playerYaw: controller.getBodyYaw(),
        movement,
        isAiming: currentWeaponState.isAiming,
        isFiring: isFiringIntent,
        colliders: level.colliders,
        stairs: nycLevel.stairs,
        active: controller.isActive() && !playerCombat.dead,
      });
      camera.position.x += pPos.x - _bfPrevPos.x;
      camera.position.y += pPos.y - _bfPrevPos.y;
      camera.position.z += pPos.z - _bfPrevPos.z;
      tacticalMovement.applyToCamera(camera);

      // Smooth human eye-height lift above BodycamController's chest-mount height (1.46m -> 1.65m standing, 0.94m -> 1.06m crouch)
      const targetEyeOffset = tacMoveState.isSliding ? -0.06 : movement.isCrouching ? 0.12 : 0.19;
      nycEyeHeightOffset += (targetEyeOffset - nycEyeHeightOffset) * (1 - Math.exp(-12 * dt));
      camera.position.y += nycEyeHeightOffset;

      // Distortion-free natural optical vertical FOV (~78 deg hipfire, optic-calibrated ADS, kinetic sprint/slide kick)
      // Smoothly yields back to BodycamController's wide-angle FOV if user explicitly cranks fisheye > 0.35
      const wideAngleBlend = THREE.MathUtils.smoothstep(settings.fisheyeStrength, 0.35, 0.65);
      const opticAdsFov =
        preAdsState.opticType === 'scope'
          ? 26
          : preAdsState.opticType === 'holo'
            ? 56
            : preAdsState.opticType === 'red_dot'
              ? 58
              : 62;
      const baseNycFov = currentWeaponState.isAiming ? 70 : 78;
      const targetNycFov =
        THREE.MathUtils.lerp(baseNycFov, opticAdsFov, preAdsState.adsBlend) +
        tacMoveState.fovOffset * (1 - preAdsState.adsBlend * 0.85) * 0.72;
      nycSmoothedFov += (targetNycFov - nycSmoothedFov) * (1 - Math.exp(-14 * dt));
      const finalFov = THREE.MathUtils.lerp(nycSmoothedFov, camera.fov, wideAngleBlend);
      if (Math.abs(camera.fov - finalFov) > 0.02) {
        camera.fov = THREE.MathUtils.clamp(finalFov, 22, 118);
        camera.updateProjectionMatrix();
      }

      const wOff = tacticalMovement.getWeaponOffsets();
      weaponRig.setTacticalFeelOffsets(wOff.sprintRaise, wOff.slideCant, wOff.vaultDip);
    } else {
      weaponRig.setTacticalFeelOffsets(0, 0, 0);
    }

    // Synchronized heel-strike footsteps, indoor/outdoor acoustics & fatigue breathing
    const isOutdoor =
      activeMapId === 'nyc' ||
      activeMapId === 'forest' ||
      activeMapId === 'city' ||
      (activeMapId === 'hotel' && camera.position.z > 3.2);
    audio.setIndoorAcoustic(!isOutdoor);
    const step = controller.consumeFootstep();
    if (!playerCombat.dead && step.stepped) {
      audio.playFootstep(step.sprint, step.crouch, isOutdoor);
    }
    if (!playerCombat.dead) {
      audio.playBreath(controller.getFatigue());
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

    const mpStatus = mp!.getStatus();

    // 3. Spawn real ballistic projectiles for every round fired this frame
    if (!playerCombat.dead && weaponResult.shots.length > 0) {
      for (const shot of weaponResult.shots) {
        ballistics.spawnBullet(shot.origin, shot.direction, shot.weaponType, true);
        audio.playGunshot(shot.weaponType);
        if (mpStatus.connected && mpStatus.role !== 'solo') {
          mp!.sendFireEvent({
            weapon: shot.weaponType,
            ox: shot.origin.x,
            oy: shot.origin.y,
            oz: shot.origin.z,
            dx: shot.direction.x,
            dy: shot.direction.y,
            dz: shot.direction.z,
          });
        }
      }
      if (ps5Active) {
        const isCarbine = weaponResult.state.weaponType === 'carbine';
        gamepad.rumble(isCarbine ? 0.55 : 0.35, isCarbine ? 0.75 : 0.55, isCarbine ? 65 : 50);
      }
      const alertRange = weaponResult.state.weaponType === 'carbine' ? 42 : 30;
      if (activeMapId !== 'nyc') {
        enemies.notifyGunshot(camera.position, alertRange);
        if (rpMode && activeRpMode === 'cops_robbers') {
          if (rpMode.isInPrison()) {
            rpMode.provokePrisonGuards('INMATE ARMED');
            syncPrisonMode();
            dialogue.trigger('prison_taunt', 'PRISON GUARD', 10);
          } else if (!rpMode.isPoliceHostile()) {
            rpMode.provokePolice('SHOTS FIRED');
            syncPeacefulPolice();
            dialogue.trigger('police_challenge', 'METRO PD', 12);
          } else if (enemies.aliveCount > 0) {
            dialogue.trigger('combat_callout', undefined, 14);
          }
        } else if (enemies.aliveCount > 0 && activeRpMode !== 'zombie_horde') {
          dialogue.trigger('combat_callout', undefined, 14);
        }
      } else if (bfMode) {
        bfMode.notifyPlayerGunshot(camera.position, alertRange);
      }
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

    // 4. Update hostile tactical operators (or BF6 Conquest squads + building destruction on NYC)
    const eyeH = movement.isCrouching ? 0.94 : 1.46;
    if (activeMapId === 'nyc') {
      _playerFeetPos.copy(controller.getPosition());
    } else {
      _playerFeetPos.set(
        camera.position.x,
        Math.max(0, camera.position.y - eyeH),
        camera.position.z
      );
    }

    if (activeMapId === 'nyc' && bfMode) {
      destruction?.update(dt);
      bfMode.update(dt, _playerFeetPos, controller.getBodyYaw(), !playerCombat.dead);
    } else {
      if (mpStatus.role === 'client' && pendingRemoteBotStates) {
        enemies.applyNetBotStates(pendingRemoteBotStates, dt);
      }

      const enemyUpdate = enemies.update(
        dt,
        elapsed,
        playerCombat.dead ? _deadPlayerPos : camera.position,
        level.colliders,
        level.shootableMeshes,
        fireEnemyBullet
      );
      if (enemyUpdate.shoutLines.length > 0 && !playerCombat.dead) {
        audio.playEnemyShout(shoutCounter++);
        if (activeRpMode !== 'zombie_horde') {
          dialogue.trigger('combat_callout', undefined, 14);
        }
      }
    }

    // Broadcast local player & host-authoritative bot states over WebRTC
    if (mpStatus.connected && mpStatus.role !== 'solo') {
      _netCamEuler.setFromQuaternion(camera.quaternion, 'YXZ');
      mp!.sendLocalPlayerState({
        callsign: osd.getCallsign(),
        x: _playerFeetPos.x,
        y: _playerFeetPos.y,
        z: _playerFeetPos.z,
        yaw: _netCamEuler.y,
        pitch: _netCamEuler.x,
        crouch: movement.isCrouching ? 1 : 0,
        lean: movement.leanAmount,
        weapon: weaponResult.state.weaponType,
        optic: weaponResult.state.opticType,
        aiming: weaponResult.state.isAiming,
        focusAds: weaponResult.state.focusAdsActive,
        flashlight: weaponResult.state.flashlightOn,
        laser: weaponResult.state.laserOn,
        hp: Math.round(playerCombat.health),
        alive: !playerCombat.dead,
        kills: localKills,
      });
      if (mpStatus.role === 'host') {
        mp!.broadcastBotStates(enemies.getNetBotStates());
      }
    }

    // Smoothly interpolate remote operator avatars
    remotePlayers.update(dt);

    // 5. Step ballistic projectiles (gravity, falloff, penetration, ricochet, near-miss)
    _playerCapsule.height = movement.isCrouching ? 1.15 : 1.75;
    const playerCapsule = playerCombat.dead ? null : _playerCapsule;

    _combinedHitboxes.length = 0;
    if (activeMapId === 'nyc' && bfMode) {
      for (const hb of bfMode.getEnemyHitboxes()) _combinedHitboxes.push(hb);
    } else {
      for (const hb of enemies.hitboxes) _combinedHitboxes.push(hb);
    }
    if (lobbyFriendlyFire && mpStatus.connected && mpStatus.role !== 'solo') {
      for (const hb of remotePlayers.getShootableMeshes()) _combinedHitboxes.push(hb);
    }

    const ballisticResult = ballistics.update(
      dt,
      level.shootableMeshes,
      _combinedHitboxes,
      playerCapsule
    );

    for (const nm of ballisticResult.nearMisses) {
      audio.playBulletWhiz(nm.distance, computeStereoPan(nm.point));
      if (activeMapId === 'nyc') {
        tacticalMovement.addSuppression(0.28);
      }
    }

    for (const hit of ballisticResult.hits) {
      if (hit.fromPlayer) {
        const remoteHit = lobbyFriendlyFire ? findRemoteHitMeta(hit.object) : null;
        if (remoteHit && mpStatus.connected && mpStatus.role !== 'solo') {
          const baseDmg = weaponResult.state.weaponType === 'carbine' ? 34 : 28;
          const mult =
            remoteHit.hitZone === 'head' ? 2.5 : remoteHit.hitZone === 'limb' ? 0.75 : 1.0;
          const dmg = Math.round(baseDmg * mult);
          const fleshZone: 'head' | 'torso' | 'limb' =
            remoteHit.hitZone === 'head' || remoteHit.hitZone === 'limb'
              ? remoteHit.hitZone
              : 'torso';
          mp!.sendPlayerHit(remoteHit.remotePeerId, dmg, fleshZone);
          audio.playFleshHit(fleshZone, false);
          audio.playHitMarker(fleshZone === 'head');
          osd.showHitMarker(fleshZone === 'head', false);
          continue;
        }

        if (hit.zone === 'head' || hit.zone === 'torso' || hit.zone === 'limb') {
          if (activeMapId === 'nyc' && bfMode && hit.enemyId) {
            const wName = weaponResult.state.weaponType === 'carbine' ? 'M4A1' : 'M17';
            const bfRes = bfMode.applyBulletHit(hit.enemyId, hit.zone, hit.damage, wName, true);
            if (bfRes.hit) {
              audio.playFleshHit(hit.zone, bfRes.killed);
              osd.showHitMarker(bfRes.headshot, bfRes.killed);
              if (bfRes.killed) {
                localKills += 1;
                audio.playBodyFall();
              }
            }
          } else if (mpStatus.role === 'client' && hit.enemyId) {
            mp!.sendBotHit(hit.enemyId, hit.damage, hit.zone);
            const isHead = hit.zone === 'head';
            audio.playFleshHit(hit.zone, false);
            audio.playHitMarker(isHead);
            osd.showHitMarker(isHead, false);
            if (activeRpMode !== 'zombie_horde') {
              dialogue.trigger('hit_pain', undefined, hit.distance);
            }
          } else {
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
              if (!res.killed && activeRpMode !== 'zombie_horde') {
                dialogue.trigger('hit_pain', undefined, hit.distance);
              }
              if (res.killed) {
                localKills += 1;
                rpMode?.recordBotKill();
                audio.playBodyFall();
                const label = isHead ? 'HEADSHOT' : fleshZone.toUpperCase();
                const msg = `HOSTILE DOWN — ${label} ${Math.round(hit.distance)} m`;
                osd.pushKillFeed(msg);
                if (mpStatus.role === 'host') {
                  mp!.sendKillfeed(`${osd.getCallsign()} // ${msg}`);
                }
              }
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
          if (hit.object && destruction) {
            destruction.registerBulletHit(hit.object, hit.point, hit.normal, hit.damage, 'bullet');
          }
          if (activeMapId === 'nyc' && bfMode) {
            bfMode.notifyNearMissAtPoint(hit.point, 3.2, 'friendly', camera.position);
          }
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
          _enemyHitDir.copy(hit.direction).negate();
          applyLocalDamage(hit.damage, _enemyHitDir);
        } else {
          if (hit.object && destruction) {
            destruction.registerBulletHit(hit.object, hit.point, hit.normal, hit.damage * 0.7, 'bullet');
          }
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
    const maxPlayerHp =
      activeMapId === 'nyc' ? SOLDIER_CLASS_SPECS[activeBfClass].maxHealth : 100;
    if (!playerCombat.dead && playerCombat.health > 0 && playerCombat.health < maxPlayerHp) {
      if (elapsed - playerCombat.lastDamageTime > 6.5) {
        playerCombat.health = Math.min(maxPlayerHp, playerCombat.health + dt * 5.5);
      }
    }

    // 6b. Step deployed tactical ordnance (grenade physics, fuses, C4 LEDs, blast particles)
    camera.getWorldDirection(_camForward);
    ordnance.update(dt, elapsed, camera.position, _camForward, level.colliders);

    // 6c. Step Roleplay Mode Engine (loot proximity, extraction, rotating siren strobes, radio comms)
    rpMode?.update(dt, elapsed, camera.position);
    const rpHud = rpMode?.getHudState();

    // 6d. Step Reactive NPC Dialogue cooldowns
    dialogue.update(dt);

    // 7. Update environment (flickering fluorescents, dust motes, target hinges, impact decals)
    level.update(dt, elapsed);

    // 8. Decay trauma states & update continuous bodycam audio
    flashWhiteout = Math.max(0, flashWhiteout - dt * 0.24);
    concussAmount = Math.max(0, concussAmount - dt * 0.34);
    const lowHpAmount = playerCombat.dead
      ? 1
      : THREE.MathUtils.clamp((45 - playerCombat.health) / 45, 0, 1);
    traumaState.flashWhiteout = flashWhiteout;
    traumaState.concussAmount = concussAmount;
    traumaState.lowHpAmount = lowHpAmount;
    traumaState.sirenPulse = rpHud ? rpHud.sirenPulse : 0;

    audio.setPlayerHealth(playerCombat.health / 100);
    audio.setLowHpMuffle(lowHpAmount);
    audio.update(dt, movement, settings);

    const adsRenderState = weaponRig.getAdsRenderState();
    touchControls.setAdsOpen(adsRenderState.adsBlend > 0.25 || adsRenderState.focusAdsActive);

    // 8b. Update PS5 DualSense WebHID Adaptive Triggers & dynamic lightbar RGB
    let lbR = 32;
    let lbG = 135;
    let lbB = 255;
    if (rpHud?.alarmActive || (rpHud?.wantedLevel ?? 0) > 0) {
      if (Math.floor(elapsed * 6) % 2 === 0) {
        lbR = 255;
        lbG = 22;
        lbB = 22;
      } else {
        lbR = 22;
        lbG = 95;
        lbB = 255;
      }
    } else if (rpHud?.inPrison) {
      if (Math.floor(elapsed * 3) % 2 === 0) {
        lbR = 255;
        lbG = 138;
        lbB = 16;
      } else {
        lbR = 180;
        lbG = 56;
        lbB = 12;
      }
    } else if (playerCombat.dead || playerCombat.health < 35) {
      lbR = 235;
      lbG = 18;
      lbB = 24;
    } else if (activeRpMode === 'zombie_horde') {
      lbR = 255;
      lbG = 96;
      lbB = 20;
    } else if (activeRpFaction === 'red') {
      lbR = 210;
      lbG = 40;
      lbB = 50;
    }
    _lightbarRgb[0] = lbR;
    _lightbarRgb[1] = lbG;
    _lightbarRgb[2] = lbB;
    gamepad.updateHardwareTriggers({
      weapon: weaponResult.state.weaponType,
      firing:
        !playerCombat.dead &&
        (weaponResult.shots.length > 0 ||
          (isFiringIntent && weaponResult.state.ammo > 0 && !weaponResult.state.isReloading)),
      emptyOrReloading: weaponResult.state.isReloading || weaponResult.state.ammo <= 0,
      focusAds: preAdsState.focusAdsActive || adsRenderState.adsBlend > 0.55,
      lightbarRgb: _lightbarRgb,
    });

    // 9. Render HDR scene through Bodycam Optics Post-Processing pipeline
    const hasDeployGlide = deployTransition > 0;
    if (hasDeployGlide) {
      deployTransition = Math.max(0, deployTransition - dt / DEPLOY_TRANSITION_SEC);
      const t = 1 - deployTransition;
      const ease = 1 - (1 - t) * (1 - t) * (1 - t);
      _deployTargetPos.copy(camera.position);
      _deployTargetQuat.copy(camera.quaternion);
      camera.position.lerpVectors(_deployStartPos, _deployTargetPos, ease);
      camera.quaternion.slerpQuaternions(_deployStartQuat, _deployTargetQuat, ease);
    }

    postProcess.render(
      scene,
      camera,
      dt,
      elapsed,
      settings,
      movement.turnVelocityX,
      weaponResult.state.muzzleFlashIntensity,
      adsRenderState,
      traumaState
    );

    if (hasDeployGlide) {
      camera.position.copy(_deployTargetPos);
      camera.quaternion.copy(_deployTargetQuat);
    }

    // 10. Update Axon Body 4 OSD, combat indicators, ordnance strip & bloom reticle
    const ordState = ordnance.getHudState();
    osd.setPlayerHealth(playerCombat.health);
    osd.setEnemyCount(enemies.aliveCount, enemies.totalCount);
    osd.updateOrdnance(ordState);
    if (rpHud) {
      osd.updateRpState(rpHud);
    }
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

    // 10b. Update Battlefield 6 Tactical HUD & Audio Volume when on Downtown NYC
    bfHud.setSuppressed(
      osd.isTitleScreenVisible() ||
        osd.isGunsmithOpen() ||
        osd.isPauseOverlayVisible() ||
        playerCombat.dead
    );
    if (activeMapId === 'nyc' && bfMode) {
      bfAudio.setMasterVolume(settings.masterVolume);
      const hudState = bfMode.getHudState(
        _playerFeetPos,
        controller.getBodyYaw(),
        playerCombat.health,
        { c4Count: ordState.c4Count, fragCount: ordState.fragCount }
      );
      if (destruction) {
        const counts = destruction.getIntactCounts();
        hudState.buildingsIntact = counts.buildingsIntact;
        hudState.buildingsTotal = counts.buildingsTotal;
        hudState.minimapBuildings = destruction.getMinimapBuildings();
        hudState.destructionWarning = destruction.getActiveCollapseWarning();
      }
      hudState.hitMarker = tacticalMovement.getHitMarkerState();
      bfHud.setSquadTacticalOrders(bfMode.getSquadTacticalOrders());
      bfHud.update(hudState, tacMoveState, weaponResult.state);
    }

    // 10c. Keep Quick Toggles UI synced with keyboard/gamepad weapon gear toggles
    if (osd.isQuickTogglesOpen()) {
      syncQuickTogglesState();
    }
  };

  requestAnimationFrame(tick);
}

bootstrap();
