import * as THREE from 'three';
import type {
  BodycamSettings,
  ColliderBox,
  EnemySpawnSpec,
  TargetHitResult,
} from '../types/bodycam';
import {
  BATTLEFIELD_SCALE_CONFIGS,
  type BattlefieldScale,
  type BuildingArchetype,
  type CaptureSector,
  type DestructibleBuildingRef,
  type DestructiblePanelDef,
  type DestructiblePanelMaterial,
  type DestructiblePanelRole,
  type NYCLevelResult,
  type SpawnPoint,
  type StairVolume,
} from '../types/battlefield';
import {
  createNYCEnvironmentMap,
  createNYCMaterialLibrary,
  type NYCEnvironmentHandle,
  type NYCMaterialLibrary,
  type NYCSignStyle,
} from './NYCTextures';

// ============================================================================
// Geometry & Procedural Helper Utilities
// ============================================================================

function createTiledBox(w: number, h: number, d: number, tileSize = 3.0): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const faceDims: Array<[number, number]> = [
    [d / tileSize, h / tileSize],
    [d / tileSize, h / tileSize],
    [w / tileSize, d / tileSize],
    [w / tileSize, d / tileSize],
    [w / tileSize, h / tileSize],
    [w / tileSize, h / tileSize],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = faceDims[f];
    const base = f * 4;
    for (let v = 0; v < 4; v++) {
      const idx = base + v;
      uv.setXY(idx, uv.getX(idx) * su, uv.getY(idx) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

/**
 * Builds a true chamfered New Jersey concrete barrier profile (2.6m long, 0.96m tall,
 * 0.60m base tapering to 0.16m crown) centered on X/Z with its bottom resting at Y = 0.
 */
function createJerseyBarrierGeometry(length = 2.6): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  // Cross-section in XY (X = thickness/2, Y = height from 0 to 0.96)
  shape.moveTo(-0.3, 0);
  shape.lineTo(0.3, 0);
  shape.lineTo(0.3, 0.14);
  shape.lineTo(0.15, 0.34);
  shape.lineTo(0.08, 0.96);
  shape.lineTo(-0.08, 0.96);
  shape.lineTo(-0.15, 0.34);
  shape.lineTo(-0.3, 0.14);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  // Extrude runs along +Z; center on Z and rotate so barrier length runs along X
  geo.translate(0, 0, -length * 0.5);
  geo.rotateY(Math.PI * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, size * 0.12, half, half, half);
  g.addColorStop(0, 'rgba(6, 8, 10, 0.72)');
  g.addColorStop(0.55, 'rgba(6, 8, 10, 0.48)');
  g.addColorStop(0.85, 'rgba(6, 8, 10, 0.14)');
  g.addColorStop(1, 'rgba(6, 8, 10, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBulletDecalTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, 6, half, half, half * 0.9);
  g.addColorStop(0, 'rgba(10, 10, 10, 0.95)');
  g.addColorStop(0.32, 'rgba(28, 28, 26, 0.85)');
  g.addColorStop(0.55, 'rgba(130, 126, 120, 0.45)');
  g.addColorStop(1, 'rgba(90, 88, 84, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSteamPuffTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, 2, half, half, half);
  g.addColorStop(0, 'rgba(232, 238, 245, 0.78)');
  g.addColorStop(0.45, 'rgba(216, 224, 234, 0.36)');
  g.addColorStop(1, 'rgba(200, 212, 224, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ============================================================================
// Building Layout Definitions per Scale Preset
// ============================================================================

interface BuildingBlueprint {
  id: string;
  name: string;
  archetype: BuildingArchetype;
  cx: number;
  cz: number;
  width: number;
  depth: number;
  floors: number;
  floorHeight: number;
  sectorId?: string;
  signTitle?: string;
  signSubtitle?: string;
  signStyle?: NYCSignStyle;
}

interface SectorBlueprint {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  buildingId?: string;
}

function getLayoutForScale(scale: BattlefieldScale): {
  buildings: BuildingBlueprint[];
  sectors: SectorBlueprint[];
  avenuesX: number[];
  avenuesZ: number[];
  friendlySpawn: [number, number, number, number]; // x, y, z, yaw
  enemyBase: [number, number, number];
} {
  if (scale === 'small') {
    // 2x2 Tight Downtown NYC Intersection (~92m x 92m, halfExtent = 46)
    return {
      avenuesX: [0],
      avenuesZ: [0],
      friendlySpawn: [0, 0, 38, 0],
      enemyBase: [0, 0, -38],
      buildings: [
        {
          id: 'bldg_wall_exchange',
          name: 'Wall St Exchange',
          archetype: 'office_midrise',
          cx: -21,
          cz: -20,
          width: 22,
          depth: 20,
          floors: 3,
          floorHeight: 3.6,
          sectorId: 'A',
          signTitle: 'WALL ST EXCHANGE',
          signSubtitle: 'FINANCIAL DISTRICT',
          signStyle: 'bank',
        },
        {
          id: 'bldg_broadway_tower',
          name: 'Broadway Glass Tower',
          archetype: 'glass_tower',
          cx: 21,
          cz: -20,
          width: 22,
          depth: 20,
          floors: 4,
          floorHeight: 3.6,
          sectorId: 'C',
          signTitle: '140 BROADWAY',
          signSubtitle: 'COMMERCIAL TOWER',
          signStyle: 'bank',
        },
        {
          id: 'bldg_corner_bodega',
          name: 'Fulton Corner Bodega',
          archetype: 'corner_deli',
          cx: -21,
          cz: 20,
          width: 20,
          depth: 18,
          floors: 3,
          floorHeight: 3.6,
          signTitle: 'FULTON DELI 24HR',
          signSubtitle: 'GROCERY • COFFEE • GRILL',
          signStyle: 'bodega',
        },
        {
          id: 'bldg_tribeca_brownstone',
          name: 'Nassau Brownstone',
          archetype: 'brownstone',
          cx: 21,
          cz: 20,
          width: 20,
          depth: 18,
          floors: 3,
          floorHeight: 3.6,
          signTitle: 'NASSAU LOFTS',
          signSubtitle: 'LOWER MANHATTAN',
          signStyle: 'diner',
        },
        {
          id: 'bldg_fulton_subway',
          name: 'Fulton Subway Plaza',
          archetype: 'subway_entrance',
          cx: 0,
          cz: 0,
          width: 11,
          depth: 11,
          floors: 1,
          floorHeight: 3.6,
          sectorId: 'B',
          signTitle: 'FULTON ST SUBWAY',
          signSubtitle: 'A C 2 4 J',
          signStyle: 'subway',
        },
      ],
      sectors: [
        { id: 'A', label: 'WALL ST EXCHANGE', x: -21, y: 0, z: -20, radius: 13, buildingId: 'bldg_wall_exchange' },
        { id: 'B', label: 'FULTON SUBWAY', x: 0, y: 0, z: 0, radius: 11, buildingId: 'bldg_fulton_subway' },
        { id: 'C', label: 'BROADWAY TOWER', x: 21, y: 0, z: -20, radius: 13, buildingId: 'bldg_broadway_tower' },
      ],
    };
  }

  if (scale === 'medium') {
    // 3x3 Blocks (~148m x 148m, halfExtent = 74)
    return {
      avenuesX: [-24, 24],
      avenuesZ: [-24, 24],
      friendlySpawn: [0, 0, 64, 0],
      enemyBase: [0, 0, -64],
      buildings: [
        {
          id: 'bldg_wall_exchange',
          name: 'Wall St Exchange',
          archetype: 'office_midrise',
          cx: -48,
          cz: -46,
          width: 24,
          depth: 22,
          floors: 3,
          floorHeight: 3.6,
          sectorId: 'A',
          signTitle: 'WALL ST EXCHANGE',
          signSubtitle: 'MANHATTAN TRUST',
          signStyle: 'bank',
        },
        {
          id: 'bldg_cedar_office',
          name: 'Cedar St Annex',
          archetype: 'office_midrise',
          cx: 0,
          cz: -46,
          width: 24,
          depth: 20,
          floors: 3,
          floorHeight: 3.6,
          signTitle: 'CEDAR PLAZA',
          signSubtitle: 'CORPORATE OFFICES',
          signStyle: 'bank',
        },
        {
          id: 'bldg_broadway_tower',
          name: 'Broadway Glass Tower',
          archetype: 'glass_tower',
          cx: 48,
          cz: -46,
          width: 24,
          depth: 22,
          floors: 4,
          floorHeight: 3.6,
          sectorId: 'C',
          signTitle: '140 BROADWAY',
          signSubtitle: 'FINANCIAL TOWER',
          signStyle: 'bank',
        },
        {
          id: 'bldg_liberty_deli',
          name: 'Liberty Corner Bodega',
          archetype: 'corner_deli',
          cx: -48,
          cz: 0,
          width: 22,
          depth: 22,
          floors: 3,
          floorHeight: 3.6,
          signTitle: 'LIBERTY BODEGA',
          signSubtitle: 'OPEN 24 HOURS',
          signStyle: 'bodega',
        },
        {
          id: 'bldg_fulton_subway',
          name: 'Fulton Subway Hub',
          archetype: 'subway_entrance',
          cx: 0,
          cz: 0,
          width: 14,
          depth: 14,
          floors: 1,
          floorHeight: 3.6,
          sectorId: 'B',
          signTitle: 'FULTON ST SUBWAY',
          signSubtitle: 'TRANSIT CENTER',
          signStyle: 'subway',
        },
        {
          id: 'bldg_battery_garage',
          name: 'Battery Parking Deck',
          archetype: 'parking_garage',
          cx: 48,
          cz: 0,
          width: 24,
          depth: 22,
          floors: 3,
          floorHeight: 3.6,
          sectorId: 'D',
          signTitle: 'BATTERY GARAGE',
          signSubtitle: 'PUBLIC PARKING',
          signStyle: 'garage',
        },
        {
          id: 'bldg_nassau_brownstone',
          name: 'Nassau Brownstone',
          archetype: 'brownstone',
          cx: -48,
          cz: 46,
          width: 22,
          depth: 20,
          floors: 3,
          floorHeight: 3.6,
          signTitle: 'NASSAU TERRACE',
          signSubtitle: 'RESIDENTIAL',
          signStyle: 'diner',
        },
        {
          id: 'bldg_cortlandt_diner',
          name: 'Cortlandt Diner & Lofts',
          archetype: 'corner_deli',
          cx: 0,
          cz: 46,
          width: 22,
          depth: 20,
          floors: 3,
          floorHeight: 3.6,
          signTitle: 'CORTLANDT DINER',
          signSubtitle: 'CLASSIC NYC GRILL',
          signStyle: 'diner',
        },
        {
          id: 'bldg_pine_brownstone',
          name: 'Pine St Brownstone',
          archetype: 'brownstone',
          cx: 48,
          cz: 46,
          width: 22,
          depth: 20,
          floors: 3,
          floorHeight: 3.6,
          signTitle: 'PINE ST LOFTS',
          signSubtitle: 'LOWER MANHATTAN',
          signStyle: 'bodega',
        },
      ],
      sectors: [
        { id: 'A', label: 'WALL ST EXCHANGE', x: -48, y: 0, z: -46, radius: 14, buildingId: 'bldg_wall_exchange' },
        { id: 'B', label: 'FULTON SUBWAY HUB', x: 0, y: 0, z: 0, radius: 13, buildingId: 'bldg_fulton_subway' },
        { id: 'C', label: 'BROADWAY TOWER', x: 48, y: 0, z: -46, radius: 14, buildingId: 'bldg_broadway_tower' },
        { id: 'D', label: 'BATTERY PARKING', x: 48, y: 0, z: 0, radius: 14, buildingId: 'bldg_battery_garage' },
      ],
    };
  }

  // LARGE: Full 4x4 Lower Manhattan Financial District Siege (~216m x 216m, halfExtent = 108)
  return {
    avenuesX: [-52, 0, 52],
    avenuesZ: [-52, 0, 52],
    friendlySpawn: [0, 0, 96, 0],
    enemyBase: [0, 0, -96],
    buildings: [
      // Row 0 (North, z = -76)
      {
        id: 'bldg_wall_exchange',
        name: 'Wall St Exchange',
        archetype: 'office_midrise',
        cx: -76,
        cz: -76,
        width: 26,
        depth: 24,
        floors: 4,
        floorHeight: 3.6,
        sectorId: 'A',
        signTitle: 'WALL ST EXCHANGE',
        signSubtitle: 'NEW YORK FINANCIAL',
        signStyle: 'bank',
      },
      {
        id: 'bldg_hanover_bank',
        name: 'Hanover Trust Bank',
        archetype: 'office_midrise',
        cx: -26,
        cz: -76,
        width: 24,
        depth: 22,
        floors: 3,
        floorHeight: 3.6,
        signTitle: 'HANOVER TRUST',
        signSubtitle: 'RESERVE VAULT',
        signStyle: 'bank',
      },
      {
        id: 'bldg_broadway_north',
        name: 'Broadway North Tower',
        archetype: 'glass_tower',
        cx: 26,
        cz: -76,
        width: 24,
        depth: 22,
        floors: 4,
        floorHeight: 3.6,
        signTitle: '180 BROADWAY',
        signSubtitle: 'GLASS OFFICES',
        signStyle: 'bank',
      },
      {
        id: 'bldg_east_river_lofts',
        name: 'Seaport Brick Lofts',
        archetype: 'brownstone',
        cx: 76,
        cz: -76,
        width: 24,
        depth: 22,
        floors: 3,
        floorHeight: 3.6,
        signTitle: 'SEAPORT LOFTS',
        signSubtitle: 'WATER ST',
        signStyle: 'diner',
      },

      // Row 1 (North-Mid, z = -26)
      {
        id: 'bldg_nassau_deli',
        name: 'Nassau Corner Bodega',
        archetype: 'corner_deli',
        cx: -76,
        cz: -26,
        width: 24,
        depth: 22,
        floors: 3,
        floorHeight: 3.6,
        signTitle: 'NASSAU BODEGA',
        signSubtitle: 'DELI & COFFEE 24H',
        signStyle: 'bodega',
      },
      {
        id: 'bldg_cedar_tower',
        name: 'Cedar St Glass Tower',
        archetype: 'glass_tower',
        cx: -26,
        cz: -26,
        width: 24,
        depth: 22,
        floors: 4,
        floorHeight: 3.6,
        signTitle: 'CEDAR TOWER',
        signSubtitle: 'LOWER MANHATTAN',
        signStyle: 'bank',
      },
      {
        id: 'bldg_broadway_tower',
        name: 'Broadway Glass Tower',
        archetype: 'glass_tower',
        cx: 26,
        cz: -26,
        width: 26,
        depth: 24,
        floors: 5,
        floorHeight: 3.6,
        sectorId: 'C',
        signTitle: '140 BROADWAY',
        signSubtitle: 'HEADQUARTERS',
        signStyle: 'bank',
      },
      {
        id: 'bldg_battery_garage',
        name: 'Battery Parking Deck',
        archetype: 'parking_garage',
        cx: 76,
        cz: -26,
        width: 26,
        depth: 24,
        floors: 3,
        floorHeight: 3.6,
        sectorId: 'D',
        signTitle: 'BATTERY GARAGE',
        signSubtitle: 'MULTI-LEVEL DECK',
        signStyle: 'garage',
      },

      // Center Plaza (z = 0, x = 0)
      {
        id: 'bldg_fulton_subway',
        name: 'Fulton Subway Plaza',
        archetype: 'subway_entrance',
        cx: 0,
        cz: 0,
        width: 14,
        depth: 14,
        floors: 1,
        floorHeight: 3.6,
        sectorId: 'B',
        signTitle: 'FULTON ST SUBWAY',
        signSubtitle: 'TRANSIT HUB',
        signStyle: 'subway',
      },

      // Row 2 (South-Mid, z = 26)
      {
        id: 'bldg_tribeca_lofts',
        name: 'Tribeca Lofts',
        archetype: 'brownstone',
        cx: -76,
        cz: 26,
        width: 26,
        depth: 24,
        floors: 4,
        floorHeight: 3.6,
        sectorId: 'E',
        signTitle: 'TRIBECA LOFTS',
        signSubtitle: 'WEST BROADWAY',
        signStyle: 'diner',
      },
      {
        id: 'bldg_cortlandt_diner',
        name: 'Cortlandt Diner',
        archetype: 'corner_deli',
        cx: -26,
        cz: 26,
        width: 24,
        depth: 22,
        floors: 3,
        floorHeight: 3.6,
        signTitle: 'CORTLANDT DINER',
        signSubtitle: '24HR NYC GRILL',
        signStyle: 'diner',
      },
      {
        id: 'bldg_maiden_office',
        name: 'Maiden Lane Offices',
        archetype: 'office_midrise',
        cx: 26,
        cz: 26,
        width: 24,
        depth: 22,
        floors: 3,
        floorHeight: 3.6,
        signTitle: 'MAIDEN LANE',
        signSubtitle: 'EXCHANGE ANNEX',
        signStyle: 'bank',
      },
      {
        id: 'bldg_pearl_brownstone',
        name: 'Pearl St Brownstone',
        archetype: 'brownstone',
        cx: 76,
        cz: 26,
        width: 24,
        depth: 22,
        floors: 3,
        floorHeight: 3.6,
        signTitle: 'PEARL ST',
        signSubtitle: 'HISTORIC ROW',
        signStyle: 'bodega',
      },

      // Row 3 (South, z = 76)
      {
        id: 'bldg_south_bodega',
        name: 'Battery Park Bodega',
        archetype: 'corner_deli',
        cx: -26,
        cz: 76,
        width: 24,
        depth: 20,
        floors: 3,
        floorHeight: 3.6,
        signTitle: 'BATTERY DELI',
        signSubtitle: 'COFFEE • SANDWICHES',
        signStyle: 'bodega',
      },
      {
        id: 'bldg_south_garage',
        name: 'South St Garage',
        archetype: 'parking_garage',
        cx: 26,
        cz: 76,
        width: 24,
        depth: 20,
        floors: 2,
        floorHeight: 3.6,
        signTitle: 'SOUTH ST DECK',
        signSubtitle: 'PARKING',
        signStyle: 'garage',
      },
    ],
    sectors: [
      { id: 'A', label: 'WALL ST EXCHANGE', x: -76, y: 0, z: -76, radius: 15, buildingId: 'bldg_wall_exchange' },
      { id: 'B', label: 'FULTON SUBWAY PLAZA', x: 0, y: 0, z: 0, radius: 14, buildingId: 'bldg_fulton_subway' },
      { id: 'C', label: 'BROADWAY TOWER', x: 26, y: 0, z: -26, radius: 15, buildingId: 'bldg_broadway_tower' },
      { id: 'D', label: 'BATTERY PARKING DECK', x: 76, y: 0, z: -26, radius: 15, buildingId: 'bldg_battery_garage' },
      { id: 'E', label: 'TRIBECA LOFTS', x: -76, y: 0, z: 26, radius: 15, buildingId: 'bldg_tribeca_lofts' },
    ],
  };
}

// ============================================================================
// Main Builder: buildDowntownNYCLevel
// ============================================================================

export function buildDowntownNYCLevel(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  scale: BattlefieldScale = 'medium',
  initialPreset: BodycamSettings['lightingPreset'] = 'overcast_cqb'
): NYCLevelResult {
  const scaleCfg = BATTLEFIELD_SCALE_CONFIGS[scale];
  const halfExtent = scaleCfg.halfExtent;
  const layout = getLayoutForScale(scale);
  const rng = createSeededRng(scale === 'small' ? 1024 : scale === 'medium' ? 2048 : 4096);

  const group = new THREE.Group();
  group.name = `DowntownNYC_${scale}`;
  scene.add(group);

  const mats: NYCMaterialLibrary = createNYCMaterialLibrary();
  const colliders: ColliderBox[] = [];
  const shootableMeshes: THREE.Object3D[] = [];
  const buildings: DestructibleBuildingRef[] = [];
  const stairs: StairVolume[] = [];
  const extraTextures: THREE.Texture[] = [];
  const extraMaterials: THREE.Material[] = [];

  // Shared grounding & emissive prop materials (reused across all vehicles/lamps/signals)
  const contactShadowTex = createContactShadowTexture();
  extraTextures.push(contactShadowTex);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: contactShadowTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const autoGlassMat = new THREE.MeshStandardMaterial({
    color: 0x1c2832,
    roughness: 0.08,
    metalness: 0.32,
    envMapIntensity: 1.7,
  });
  const autoInteriorMat = new THREE.MeshStandardMaterial({
    color: 0x121417,
    roughness: 0.92,
    metalness: 0.04,
  });
  const bumperMat = new THREE.MeshStandardMaterial({
    color: 0x1e2125,
    roughness: 0.68,
    metalness: 0.14,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8e6,
    emissive: 0xffe8b8,
    emissiveIntensity: 1.15,
    roughness: 0.12,
    metalness: 0.1,
  });
  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0x8f1212,
    emissive: 0xd91c1c,
    emissiveIntensity: 0.95,
    roughness: 0.18,
    metalness: 0.1,
  });
  const taxiBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xfff0b8,
    emissive: 0xffc633,
    emissiveIntensity: 0.85,
    roughness: 0.25,
    metalness: 0.05,
  });
  const nypdRedMat = new THREE.MeshStandardMaterial({
    color: 0xd62424,
    emissive: 0xff2222,
    emissiveIntensity: 1.3,
    roughness: 0.18,
    metalness: 0.1,
  });
  const nypdBlueMat = new THREE.MeshStandardMaterial({
    color: 0x2266dd,
    emissive: 0x1a66ff,
    emissiveIntensity: 1.3,
    roughness: 0.18,
    metalness: 0.1,
  });
  const lampGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfff2d6,
    emissive: 0xffdfa0,
    emissiveIntensity: 0.9,
    roughness: 0.2,
    metalness: 0.05,
  });
  const subwayGlobeMat = new THREE.MeshStandardMaterial({
    color: 0xeaf6ef,
    emissive: 0x9ce2b8,
    emissiveIntensity: 0.7,
    roughness: 0.22,
    metalness: 0.05,
  });
  const signalRedMat = new THREE.MeshStandardMaterial({
    color: 0xc92620,
    emissive: 0xe62019,
    emissiveIntensity: 0.95,
    roughness: 0.2,
  });
  const signalAmberMat = new THREE.MeshStandardMaterial({
    color: 0x6b4b12,
    emissive: 0x4a3108,
    emissiveIntensity: 0.2,
    roughness: 0.25,
  });
  const signalGreenMat = new THREE.MeshStandardMaterial({
    color: 0x1b9e56,
    emissive: 0x16c968,
    emissiveIntensity: 0.95,
    roughness: 0.2,
  });
  extraMaterials.push(
    contactShadowMat,
    autoGlassMat,
    autoInteriorMat,
    bumperMat,
    headlightMat,
    taillightMat,
    taxiBeaconMat,
    nypdRedMat,
    nypdBlueMat,
    lampGlowMat,
    subwayGlobeMat,
    signalRedMat,
    signalAmberMat,
    signalGreenMat
  );

  // Shared chamfered Jersey barrier geometry (disposed via group traverse)
  const jerseyBarrierGeo = createJerseyBarrierGeometry(2.6);

  const registerBoxCollider = (
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    tag?: string
  ): ColliderBox => {
    const col: ColliderBox = {
      box: new THREE.Box3(
        new THREE.Vector3(cx - w * 0.5, cy - h * 0.5, cz - d * 0.5),
        new THREE.Vector3(cx + w * 0.5, cy + h * 0.5, cz + d * 0.5)
      ),
      tag,
    };
    colliders.push(col);
    return col;
  };

  const addStaticMesh = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    castShadow = true,
    receiveShadow = true,
    shootable = true
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
    if (shootable) shootableMeshes.push(mesh);
    return mesh;
  };

  // ==========================================================================
  // 1. Physically Calibrated Lighting, PMREM Environment Map & Atmospheric Haze
  // ==========================================================================
  const hemiLight = new THREE.HemisphereLight(0xbcd0e8, 0x3b3d42, 0.85);
  group.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff1dc, 1.9);
  sunLight.position.set(85, 130, 55);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  const shadowSpan = halfExtent + 18;
  sunLight.shadow.camera.left = -shadowSpan;
  sunLight.shadow.camera.right = shadowSpan;
  sunLight.shadow.camera.top = shadowSpan;
  sunLight.shadow.camera.bottom = -shadowSpan;
  sunLight.shadow.camera.near = 18;
  sunLight.shadow.camera.far = 360;
  sunLight.shadow.bias = -0.00025;
  sunLight.shadow.normalBias = 0.035;
  sunLight.shadow.camera.updateProjectionMatrix();
  group.add(sunLight);

  const bounceLight = new THREE.DirectionalLight(0x88a8cc, 0.42);
  bounceLight.position.set(-70, 42, -60);
  group.add(bounceLight);

  const fog = new THREE.FogExp2(0x8e9dad, 0.0034);
  const prevSceneEnv = scene.environment;
  let envHandle: NYCEnvironmentHandle | null = null;

  const setLightingPreset = (preset: BodycamSettings['lightingPreset']): void => {
    // Generate matching PMREM urban sky & city bounce environment map
    if (renderer) {
      envHandle?.dispose();
      envHandle = createNYCEnvironmentMap(renderer, preset);
      scene.environment = envHandle.envMap;
    }

    if (preset === 'night_raid') {
      scene.background = new THREE.Color(0x0b121e);
      fog.color.setHex(0x101928);
      fog.density = 0.0046;
      scene.fog = fog;
      hemiLight.color.setHex(0x3a547e);
      hemiLight.groundColor.setHex(0x14171d);
      hemiLight.intensity = 0.48;
      sunLight.color.setHex(0x8cb2e6);
      sunLight.intensity = 0.78;
      sunLight.position.set(-68, 112, 48);
      bounceLight.color.setHex(0x3e5678);
      bounceLight.intensity = 0.24;
      lampGlowMat.emissiveIntensity = 1.85;
      headlightMat.emissiveIntensity = 1.75;
      subwayGlobeMat.emissiveIntensity = 1.35;
    } else if (preset === 'harsh_sun') {
      scene.background = new THREE.Color(0x8cb7df);
      fog.color.setHex(0xb8cde0);
      fog.density = 0.0024;
      scene.fog = fog;
      hemiLight.color.setHex(0xd4e8ff);
      hemiLight.groundColor.setHex(0x544d45);
      hemiLight.intensity = 0.88;
      sunLight.color.setHex(0xfff1d2);
      sunLight.intensity = 2.65;
      sunLight.position.set(112, 138, 68);
      bounceLight.color.setHex(0x9ab8d6);
      bounceLight.intensity = 0.48;
      lampGlowMat.emissiveIntensity = 0.35;
      headlightMat.emissiveIntensity = 0.75;
      subwayGlobeMat.emissiveIntensity = 0.45;
    } else {
      // overcast_cqb (crisp Manhattan daylight overcast)
      scene.background = new THREE.Color(0x8a99a8);
      fog.color.setHex(0x93a1af);
      fog.density = 0.0031;
      scene.fog = fog;
      hemiLight.color.setHex(0xc8d6e4);
      hemiLight.groundColor.setHex(0x46484d);
      hemiLight.intensity = 0.92;
      sunLight.color.setHex(0xf6efe4);
      sunLight.intensity = 1.75;
      sunLight.position.set(85, 132, 55);
      bounceLight.color.setHex(0x8fa6bd);
      bounceLight.intensity = 0.44;
      lampGlowMat.emissiveIntensity = 0.65;
      headlightMat.emissiveIntensity = 1.05;
      subwayGlobeMat.emissiveIntensity = 0.7;
    }
  };

  // ==========================================================================
  // 2. Manhattan Ground, Avenues, Double Yellow Lines, Crosswalks & Sidewalks
  // ==========================================================================
  const groundSize = (halfExtent + 40) * 2;
  const asphaltBase = addStaticMesh(
    createTiledBox(groundSize, 0.2, groundSize, 8),
    mats.asphalt,
    0,
    -0.1,
    0,
    false,
    true,
    true
  );
  asphaltBase.name = 'NYC_AsphaltBase';

  // Avenue double-yellow centerlines & crosswalk strips
  const roadLen = halfExtent * 2;
  for (const ax of layout.avenuesX) {
    const strip = new THREE.Mesh(
      createTiledBox(2.8, 0.02, roadLen, 5.5),
      mats.asphaltDoubleYellow
    );
    strip.position.set(ax, 0.012, 0);
    strip.receiveShadow = true;
    group.add(strip);
  }
  for (const az of layout.avenuesZ) {
    const strip = new THREE.Mesh(
      createTiledBox(roadLen, 0.02, 2.8, 5.5),
      mats.asphaltDoubleYellow
    );
    strip.rotation.y = Math.PI * 0.5;
    strip.position.set(0, 0.014, az);
    strip.receiveShadow = true;
    group.add(strip);
  }

  // Zebra crosswalks around every intersection
  for (const ax of layout.avenuesX) {
    for (const az of layout.avenuesZ) {
      const cwOffsets: Array<[number, number, number]> = [
        [ax, az - 7.5, 0],
        [ax, az + 7.5, 0],
        [ax - 7.5, az, Math.PI * 0.5],
        [ax + 7.5, az, Math.PI * 0.5],
      ];
      for (const [cx, cz, rot] of cwOffsets) {
        const cw = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.02, 3.2), mats.crosswalk);
        cw.position.set(cx, 0.018, cz);
        cw.rotation.y = rot;
        cw.receiveShadow = true;
        group.add(cw);
      }
    }
  }

  // ==========================================================================
  // 3. 100% Enterable & 100% Destructible NYC Building Constructor
  // ==========================================================================
  const HP_BY_MATERIAL: Record<DestructiblePanelMaterial, number> = {
    glass: 22,
    drywall: 65,
    brick: 150,
    concrete: 220,
    steel_beam: 280,
  };

  const getExteriorMaterial = (
    archetype: BuildingArchetype
  ): { mat: THREE.MeshStandardMaterial; panelMat: DestructiblePanelMaterial } => {
    switch (archetype) {
      case 'office_midrise':
        return { mat: mats.limestone, panelMat: 'concrete' };
      case 'glass_tower':
        return { mat: mats.glassCurtain, panelMat: 'concrete' };
      case 'brownstone':
        return { mat: mats.brickBrown, panelMat: 'brick' };
      case 'corner_deli':
        return { mat: mats.brickRed, panelMat: 'brick' };
      case 'parking_garage':
        return { mat: mats.concrete, panelMat: 'concrete' };
      case 'subway_entrance':
        return { mat: mats.subwayTile, panelMat: 'concrete' };
    }
  };

  const buildDestructibleBuilding = (bp: BuildingBlueprint): DestructibleBuildingRef => {
    const panels: DestructiblePanelDef[] = [];
    const staticMeshes: THREE.Object3D[] = [];
    const staticColliders: ColliderBox[] = [];

    const { mat: extMat, panelMat: extPanelMat } = getExteriorMaterial(bp.archetype);
    const floorMat =
      bp.archetype === 'brownstone' || bp.archetype === 'corner_deli'
        ? mats.hardwood
        : bp.archetype === 'parking_garage'
          ? mats.concrete
          : mats.tileFloor;

    const halfW = bp.width * 0.5;
    const halfD = bp.depth * 0.5;
    const totalH = bp.floors * bp.floorHeight + 1.2;
    let panelIdx = 0;

    // Concrete sidewalk apron surrounding the building (kept static on ground)
    const padW = bp.width + 4.4;
    const padD = bp.depth + 4.4;
    const sidewalkPad = addStaticMesh(
      createTiledBox(padW, 0.14, padD, 3.0),
      mats.sidewalk,
      bp.cx,
      0.07,
      bp.cz,
      false,
      true,
      true
    );
    sidewalkPad.name = `${bp.id}_sidewalk`;

    // Subway ventilation grate embedded in sidewalk front
    const grate = addStaticMesh(
      new THREE.BoxGeometry(3.2, 0.02, 1.4),
      mats.subwayGrate,
      bp.cx - halfW * 0.35,
      0.15,
      bp.cz + halfD + 1.3,
      false,
      true,
      false
    );
    grate.name = `${bp.id}_grate`;

    // Helper: create & register one destructible panel
    const addPanel = (
      floor: number,
      role: DestructiblePanelRole,
      material: DestructiblePanelMaterial,
      meshMat: THREE.Material,
      isLoadBearing: boolean,
      x: number,
      baseY: number,
      z: number,
      w: number,
      h: number,
      d: number,
      rotationY = 0,
      colliderTag?: string
    ): void => {
      const id = `${bp.id}_p${panelIdx++}`;
      const geo =
        material === 'glass'
          ? new THREE.BoxGeometry(w, h, d)
          : createTiledBox(w, h, d, role === 'floor_slab' ? 4.0 : 3.2);
      const mesh = new THREE.Mesh(geo, meshMat);
      mesh.position.set(x, baseY + h * 0.5, z);
      mesh.rotation.y = rotationY;
      mesh.castShadow = material !== 'glass';
      mesh.receiveShadow = true;
      mesh.name = id;
      mesh.userData.panelId = id;
      mesh.userData.buildingId = bp.id;
      group.add(mesh);
      shootableMeshes.push(mesh);

      // World-axis AABB dimensions accounting for 90-deg rotation
      const isRot90 = Math.abs(Math.sin(rotationY)) > 0.7;
      const colW = isRot90 ? d : w;
      const colD = isRot90 ? w : d;
      const col = registerBoxCollider(
        x,
        baseY + h * 0.5,
        z,
        colW,
        h,
        colD,
        colliderTag ?? role
      );

      panels.push({
        id,
        buildingId: bp.id,
        floor,
        role,
        material,
        isLoadBearing,
        position: [x, baseY, z],
        width: w,
        height: h,
        thickness: d,
        rotationY,
        maxHp: HP_BY_MATERIAL[material] * (isLoadBearing ? 1.25 : 1.0),
        mesh,
        collider: col,
      });
    };

    const addBuildingStaticProp = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      withCollider = true,
      colW = 0,
      colH = 0,
      colD = 0,
      tag = 'prop'
    ): THREE.Mesh => {
      const m = addStaticMesh(geo, mat, x, y, z, true, true, true);
      staticMeshes.push(m);
      if (withCollider && colW > 0 && colH > 0 && colD > 0) {
        const c = registerBoxCollider(x, y, z, colW, colH, colD, tag);
        staticColliders.push(c);
      }
      return m;
    };

    // Ground floor interior surface (thin visual floor on top of sidewalk pad)
    const groundFloorMesh = addStaticMesh(
      createTiledBox(bp.width - 0.3, 0.06, bp.depth - 0.3, 3.2),
      floorMat,
      bp.cx,
      0.16,
      bp.cz,
      false,
      true,
      true
    );
    staticMeshes.push(groundFloorMesh);

    // Consistent stairwell bay in the East interior corner of multi-story buildings
    // Physically accurate stair geometry: 0.18m riser, 0.28m tread -> 20 steps = 5.60m run for 3.6m floor height
    const hasStairs = bp.floors >= 2;
    const stairW = 2.6;
    const targetStepCount = Math.max(12, Math.round(bp.floorHeight / 0.18));
    const stairRunTread = 0.28;
    const stairLen = Math.min(targetStepCount * stairRunTread, bp.depth - 4.4);
    const stairCenterX = bp.cx + halfW - stairW * 0.5 - 0.7;
    const stairMinZ = bp.cz - stairLen * 0.5;
    const stairMaxZ = bp.cz + stairLen * 0.5;
    const wallT = 0.36;

    // Precompute vertically aligned structural column grid (identical X/Z on every floor for realistic load paths)
    const isParkingBuilding = bp.archetype === 'parking_garage';
    const isSubwayBuilding = bp.archetype === 'subway_entrance';
    const colSize = isParkingBuilding ? 0.64 : 0.54;
    const colMat = bp.archetype === 'glass_tower' ? mats.steel : mats.concrete;
    const colPanelMat: DestructiblePanelMaterial =
      bp.archetype === 'glass_tower' ? 'steel_beam' : 'concrete';

    const structuralColumns: Array<[number, number]> = [
      [bp.cx - halfW + colSize * 0.5, bp.cz - halfD + colSize * 0.5],
      [bp.cx + halfW - colSize * 0.5, bp.cz - halfD + colSize * 0.5],
      [bp.cx - halfW + colSize * 0.5, bp.cz + halfD - colSize * 0.5],
      [bp.cx + halfW - colSize * 0.5, bp.cz + halfD - colSize * 0.5],
    ];
    if (bp.width >= 20) {
      // Mid-span North & South perimeter columns
      structuralColumns.push([bp.cx, bp.cz - halfD + colSize * 0.5]);
      structuralColumns.push([bp.cx, bp.cz + halfD - colSize * 0.5]);
      // Interior load-bearing columns aligned vertically through every floor
      if (!isSubwayBuilding) {
        structuralColumns.push([bp.cx - halfW * 0.34, bp.cz - halfD * 0.36]);
        structuralColumns.push([bp.cx - halfW * 0.34, bp.cz + halfD * 0.36]);
      }
    }
    if (bp.depth >= 22) {
      structuralColumns.push([bp.cx - halfW + colSize * 0.5, bp.cz]);
      structuralColumns.push([bp.cx + halfW - colSize * 0.5, bp.cz]);
    }

    // Build each floor from 0 .. bp.floors - 1
    for (let f = 0; f < bp.floors; f++) {
      const floorY = 0.18 + f * bp.floorHeight;
      const fh = bp.floorHeight;
      const isGround = f === 0;
      const isParking = isParkingBuilding;
      const isSubway = isSubwayBuilding;

      // A. Vertically aligned load-bearing perimeter & interior columns
      for (const [cx, cz] of structuralColumns) {
        addPanel(f, 'column', colPanelMat, colMat, true, cx, floorY, cz, colSize, fh, colSize, 0, 'column');
      }

      // Subtle architectural floor-line stone/steel cornice band on exterior
      if (f > 0 && !isParking && !isSubway) {
        const trimMat = bp.archetype === 'glass_tower' ? mats.steel : mats.limestone;
        const trimN = addStaticMesh(
          new THREE.BoxGeometry(bp.width + 0.18, 0.16, 0.14),
          trimMat,
          bp.cx,
          floorY,
          bp.cz - halfD - 0.04,
          false,
          true,
          false
        );
        const trimS = addStaticMesh(
          new THREE.BoxGeometry(bp.width + 0.18, 0.16, 0.14),
          trimMat,
          bp.cx,
          floorY,
          bp.cz + halfD + 0.04,
          false,
          true,
          false
        );
        staticMeshes.push(trimN, trimS);
      }

      // B. Segmented Exterior Walls on all 4 facades (South, North, West, East)
      const frameMat = bp.archetype === 'brownstone' || bp.archetype === 'corner_deli' ? mats.castIron : mats.steel;
      const sillLedgeMat = bp.archetype === 'glass_tower' ? mats.steel : mats.limestone;

      const buildFacade = (
        side: 'south' | 'north' | 'west' | 'east',
        span: number
      ): void => {
        const isNS = side === 'south' || side === 'north';
        const outSign = side === 'south' || side === 'east' ? 1 : -1;
        const segCount = Math.max(3, Math.round(span / 4.6));
        const usableSpan = span - colSize * 2;
        const segW = usableSpan / segCount;
        const doorSeg = Math.floor(segCount * 0.5);

        for (let s = 0; s < segCount; s++) {
          const offset = -usableSpan * 0.5 + (s + 0.5) * segW;
          const wx = isNS ? bp.cx + offset : side === 'west' ? bp.cx - halfW + wallT * 0.5 : bp.cx + halfW - wallT * 0.5;
          const wz = isNS ? (side === 'south' ? bp.cz + halfD - wallT * 0.5 : bp.cz - halfD + wallT * 0.5) : bp.cz + offset;
          const rotY = isNS ? 0 : Math.PI * 0.5;

          // Open ground-floor doorways on South, North, and West (or all 4 for Subway/Garage)
          const isDoorway =
            isGround &&
            s === doorSeg &&
            (isSubway || isParking || side === 'south' || side === 'north' || side === 'west');

          if (isDoorway) {
            // Physically proportional doorways: 2.2m tall x 1.1m-1.4m wide (wide 3.2m vehicle bay for parking garage)
            const doorH = isParking ? 2.5 : 2.2;
            const doorW = isParking ? Math.min(3.4, segW - 0.3) : isSubway ? Math.min(2.0, segW - 0.4) : bp.archetype === 'brownstone' ? 1.15 : 1.35;
            const lintelH = fh - doorH;
            const sidePierW = (segW - doorW) * 0.5;

            // Flanking masonry piers so doorway is realistic 1.1m-1.4m width instead of a 4.5m cavern
            if (sidePierW > 0.22) {
              const pOff = (doorW + sidePierW) * 0.5;
              const lpx = isNS ? wx - pOff : wx;
              const lpz = isNS ? wz : wz - pOff;
              const rpx = isNS ? wx + pOff : wx;
              const rpz = isNS ? wz : wz + pOff;
              addPanel(f, 'exterior_wall', extPanelMat, extMat, true, lpx, floorY, lpz, sidePierW, doorH, wallT, rotY, 'wall');
              addPanel(f, 'exterior_wall', extPanelMat, extMat, true, rpx, floorY, rpz, sidePierW, doorH, wallT, rotY, 'wall');
            }

            // Overhead wall lintel above 2.2m doorway
            if (lintelH > 0.2) {
              addPanel(
                f,
                'exterior_wall',
                extPanelMat,
                extMat,
                false,
                wx,
                floorY + doorH,
                wz,
                segW,
                lintelH,
                wallT,
                rotY,
                'wall'
              );
            }

            // Architectural doorframe (left jamb, right jamb, and projecting header lintel)
            const jambT = 0.09;
            const jambD = wallT + 0.08;
            const jOff = doorW * 0.5 + jambT * 0.5;
            const jambL = addStaticMesh(
              new THREE.BoxGeometry(isNS ? jambT : jambD, doorH, isNS ? jambD : jambT),
              frameMat,
              isNS ? wx - jOff : wx,
              floorY + doorH * 0.5,
              isNS ? wz : wz - jOff,
              true,
              true,
              false
            );
            const jambR = addStaticMesh(
              new THREE.BoxGeometry(isNS ? jambT : jambD, doorH, isNS ? jambD : jambT),
              frameMat,
              isNS ? wx + jOff : wx,
              floorY + doorH * 0.5,
              isNS ? wz : wz + jOff,
              true,
              true,
              false
            );
            const headerBar = addStaticMesh(
              new THREE.BoxGeometry(isNS ? doorW + jambT * 2 + 0.14 : jambD + 0.06, 0.14, isNS ? jambD + 0.06 : doorW + jambT * 2 + 0.14),
              sillLedgeMat,
              wx,
              floorY + doorH + 0.07,
              wz,
              true,
              true,
              false
            );
            staticMeshes.push(jambL, jambR, headerBar);
            continue;
          }

          if (isParking) {
            // Open-air parking deck: 1.1m tall destructible concrete guard rail
            addPanel(f, 'exterior_wall', 'concrete', mats.concrete, false, wx, floorY, wz, segW, 1.1, wallT, rotY, 'wall');
            continue;
          }

          // Alternate windowed bays and solid load-bearing masonry piers
          const isWindowBay =
            bp.archetype === 'glass_tower' ||
            isSubway ||
            (isGround && bp.archetype === 'corner_deli') ||
            s % 2 === 1;

          if (isWindowBay) {
            // Real-world 1.0m window sill height (0.85m for ground-floor commercial storefronts)
            const sillH = isGround && (bp.archetype === 'glass_tower' || bp.archetype === 'corner_deli') ? 0.85 : 1.0;
            const headH = 0.55;
            const winH = fh - sillH - headH;
            // Lower sill wall
            addPanel(f, 'exterior_wall', extPanelMat, extMat, true, wx, floorY, wz, segW, sillH, wallT, rotY, 'wall');
            // Shatterable glass pane
            addPanel(
              f,
              'window',
              'glass',
              mats.windowGlass,
              false,
              wx,
              floorY + sillH,
              wz,
              segW - 0.14,
              winH,
              0.08,
              rotY,
              'window'
            );
            // Upper lintel
            addPanel(
              f,
              'exterior_wall',
              extPanelMat,
              extMat,
              false,
              wx,
              floorY + sillH + winH,
              wz,
              segW,
              headH,
              wallT,
              rotY,
              'wall'
            );

            // Projecting exterior stone/steel window sill ledge & central vertical mullion
            const sillLedge = addStaticMesh(
              new THREE.BoxGeometry(isNS ? segW + 0.04 : wallT + 0.14, 0.08, isNS ? wallT + 0.14 : segW + 0.04),
              sillLedgeMat,
              isNS ? wx : wx + outSign * 0.04,
              floorY + sillH + 0.02,
              isNS ? wz + outSign * 0.04 : wz,
              false,
              true,
              false
            );
            const mullion = addStaticMesh(
              new THREE.BoxGeometry(isNS ? 0.07 : 0.12, winH, isNS ? 0.12 : 0.07),
              frameMat,
              wx,
              floorY + sillH + winH * 0.5,
              wz,
              false,
              true,
              false
            );
            staticMeshes.push(sillLedge, mullion);
          } else {
            // Solid load-bearing exterior wall panel
            addPanel(f, 'exterior_wall', extPanelMat, extMat, true, wx, floorY, wz, segW, fh, wallT, rotY, 'wall');
          }
        }
      };

      buildFacade('south', bp.width);
      buildFacade('north', bp.width);
      buildFacade('west', bp.depth);
      buildFacade('east', bp.depth);

      // C. Interior Room Partitions (destructible drywall with 2.2m x 1.2m framed doorways)
      if (!isParking && !isSubway && bp.width >= 16) {
        const partMat = bp.archetype === 'glass_tower' || bp.archetype === 'office_midrise' ? mats.drywallOffice : mats.drywall;
        const partX = bp.cx - 1.5;
        const intDoorW = 1.2;
        const intDoorH = 2.2;
        const intWallH = fh - 0.24;
        const halfLen = (bp.depth - 2.2 - intDoorW) * 0.5;
        if (halfLen > 1.6) {
          addPanel(
            f,
            'interior_wall',
            'drywall',
            partMat,
            false,
            partX,
            floorY,
            bp.cz - intDoorW * 0.5 - halfLen * 0.5,
            halfLen,
            intWallH,
            0.18,
            Math.PI * 0.5,
            'wall'
          );
          addPanel(
            f,
            'interior_wall',
            'drywall',
            partMat,
            false,
            partX,
            floorY,
            bp.cz + intDoorW * 0.5 + halfLen * 0.5,
            halfLen,
            intWallH,
            0.18,
            Math.PI * 0.5,
            'wall'
          );
          // Drywall header above 2.2m interior doorway + steel/wood doorframe
          const headerH = intWallH - intDoorH;
          if (headerH > 0.2) {
            addPanel(
              f,
              'interior_wall',
              'drywall',
              partMat,
              false,
              partX,
              floorY + intDoorH,
              bp.cz,
              intDoorW,
              headerH,
              0.18,
              Math.PI * 0.5,
              'wall'
            );
          }
          const djL = addStaticMesh(new THREE.BoxGeometry(0.22, intDoorH, 0.07), mats.steel, partX, floorY + intDoorH * 0.5, bp.cz - intDoorW * 0.5, false, true, false);
          const djR = addStaticMesh(new THREE.BoxGeometry(0.22, intDoorH, 0.07), mats.steel, partX, floorY + intDoorH * 0.5, bp.cz + intDoorW * 0.5, false, true, false);
          const djTop = addStaticMesh(new THREE.BoxGeometry(0.22, 0.08, intDoorW + 0.08), mats.steel, partX, floorY + intDoorH, bp.cz, false, true, false);
          staticMeshes.push(djL, djR, djTop);
        }

        // Cross E-W room divider on West half (leaving 1.3m framed corridor doorway)
        const westSpan = halfW - 3.6;
        if (westSpan > 2.2) {
          addPanel(
            f,
            'interior_wall',
            'drywall',
            partMat,
            false,
            bp.cx - halfW + 0.6 + westSpan * 0.5,
            floorY,
            bp.cz,
            westSpan,
            intWallH,
            0.18,
            0,
            'wall'
          );
        }
      }

      // D. Grounded Interior Props (counters, desks, monitors, subway turnstiles, parked vehicles)
      if (isSubway) {
        // Subway concourse steel turnstile banks with rotating bar housings
        for (const tx of [bp.cx - 2.2, bp.cx + 2.2]) {
          addBuildingStaticProp(new THREE.BoxGeometry(3.2, 1.02, 0.42), mats.steel, tx, floorY + 0.51, bp.cz, true, 3.2, 1.02, 0.42, 'cover');
          const topCap = addStaticMesh(new THREE.BoxGeometry(3.24, 0.06, 0.46), mats.chromeTrim, tx, floorY + 1.04, bp.cz, false, true, false);
          staticMeshes.push(topCap);
        }
      } else if (isParking) {
        // Grounded parked vehicle silhouette on parking deck
        const carMat = f % 2 === 0 ? mats.civilianCarDark : mats.civilianCarSilver;
        addBuildingStaticProp(new THREE.BoxGeometry(4.4, 0.72, 1.84), carMat, bp.cx - 3.6, floorY + 0.58, bp.cz - 2.6, true, 4.4, 1.42, 1.84, 'vehicle');
        const cabinM = addStaticMesh(new THREE.BoxGeometry(2.2, 0.52, 1.66), autoGlassMat, bp.cx - 3.7, floorY + 1.18, bp.cz - 2.6, true, true, false);
        const roofM = addStaticMesh(new THREE.BoxGeometry(2.0, 0.08, 1.64), carMat, bp.cx - 3.7, floorY + 1.46, bp.cz - 2.6, true, true, false);
        staticMeshes.push(cabinM, roofM);
      } else {
        // Architectural Lobby Reception Desk / Bodega Counter + Office Workstation
        const deskMat = bp.archetype === 'office_midrise' || bp.archetype === 'glass_tower' ? mats.granite : mats.hardwood;
        const deskX = bp.cx - halfW * 0.45;
        const deskZ = bp.cz - halfD * 0.34;
        addBuildingStaticProp(new THREE.BoxGeometry(2.8, 0.96, 0.85), deskMat, deskX, floorY + 0.48, deskZ, true, 2.8, 0.96, 0.85, 'cover');
        // Recessed granite/brass countertop overhang + desktop monitor
        const counterTop = addStaticMesh(new THREE.BoxGeometry(2.92, 0.06, 0.96), mats.limestone, deskX, floorY + 0.99, deskZ, false, true, false);
        const monitor = addStaticMesh(new THREE.BoxGeometry(0.56, 0.34, 0.05), mats.castIron, deskX - 0.5, floorY + 1.24, deskZ - 0.1, false, true, false);
        staticMeshes.push(counterTop, monitor);

        // Tactical crate / filing cabinet cluster in opposite room
        addBuildingStaticProp(new THREE.BoxGeometry(1.4, 1.05, 1.2), mats.woodCrate, deskX, floorY + 0.525, bp.cz + halfD * 0.34, true, 1.4, 1.05, 1.2, 'cover');
      }

      // E. Physically Accurate Navigable Staircase (0.18m riser / 0.28m tread + stringers + baluster handrails)
      if (hasStairs) {
        const nextFloorY = floorY + fh;
        const dir: 1 | -1 = f % 2 === 0 ? -1 : 1; // Alternating climb direction per floor
        const stepCount = targetStepCount;
        const stepRise = fh / stepCount; // exact 0.18m for 3.6m floor height
        const stepRun = stairLen / stepCount; // exact 0.28m tread

        for (let st = 0; st < stepCount; st++) {
          const t = (st + 0.5) / stepCount;
          const sz = dir === -1 ? stairMaxZ - t * stairLen : stairMinZ + t * stairLen;
          const sy = floorY + (st + 0.5) * stepRise;
          const tread = addStaticMesh(
            new THREE.BoxGeometry(stairW - 0.14, stepRise, stepRun + 0.03),
            mats.concrete,
            stairCenterX,
            sy,
            sz,
            true,
            true,
            true
          );
          staticMeshes.push(tread);
        }

        // Sloped structural side stringer beams supporting the stairs
        const slopeLen = Math.hypot(stairLen, fh);
        const slopeAngle = dir === -1 ? Math.atan2(fh, stairLen) : -Math.atan2(fh, stairLen);
        for (const sxOff of [-stairW * 0.5 + 0.06, stairW * 0.5 - 0.06]) {
          const stringer = addStaticMesh(
            new THREE.BoxGeometry(0.1, 0.28, slopeLen),
            mats.steel,
            stairCenterX + sxOff,
            floorY + fh * 0.5 - 0.06,
            bp.cz,
            true,
            true,
            false
          );
          stringer.rotation.x = slopeAngle;
          staticMeshes.push(stringer);
        }

        // Steel handrail (0.95m above nosing line) + mid-rail + vertical baluster posts on interior side
        const railX = stairCenterX - stairW * 0.5 + 0.06;
        const topRail = addStaticMesh(
          new THREE.BoxGeometry(0.06, 0.06, slopeLen),
          mats.steel,
          railX,
          floorY + fh * 0.5 + 0.95,
          bp.cz,
          false,
          false,
          false
        );
        topRail.rotation.x = slopeAngle;
        const midRail = addStaticMesh(
          new THREE.BoxGeometry(0.04, 0.04, slopeLen),
          mats.steel,
          railX,
          floorY + fh * 0.5 + 0.52,
          bp.cz,
          false,
          false,
          false
        );
        midRail.rotation.x = slopeAngle;
        staticMeshes.push(topRail, midRail);

        for (let b = 0; b <= 4; b++) {
          const bt = b / 4;
          const bz = dir === -1 ? stairMaxZ - bt * stairLen : stairMinZ + bt * stairLen;
          const by = floorY + bt * fh + 0.48;
          const post = addStaticMesh(new THREE.BoxGeometry(0.05, 0.96, 0.05), mats.steel, railX, by, bz, false, false, false);
          staticMeshes.push(post);
        }

        // Register StairVolume for TacticalMovement seamless climbing
        stairs.push({
          box: new THREE.Box3(
            new THREE.Vector3(stairCenterX - stairW * 0.55, floorY - 0.2, stairMinZ - 0.35),
            new THREE.Vector3(stairCenterX + stairW * 0.55, nextFloorY + 1.8, stairMaxZ + 0.35)
          ),
          minY: floorY,
          maxY: nextFloorY,
          axis: 'z',
          direction: dir,
          buildingId: bp.id,
        });
      }

      // F. Upper Floor / Roof Slab (destructible, split cleanly around stairwell opening)
      const slabY = floorY + fh - 0.24;
      const slabH = 0.24;
      const isRoofSlab = f === bp.floors - 1;
      const slabMeshMat = isRoofSlab ? mats.roofTar : floorMat;

      if (!hasStairs) {
        addPanel(
          f,
          'floor_slab',
          'concrete',
          slabMeshMat,
          false,
          bp.cx,
          slabY,
          bp.cz,
          bp.width - 0.4,
          slabH,
          bp.depth - 0.4,
          0,
          'floor'
        );
      } else {
        // Main West slab (everything west of stairwell)
        const cutMinX = stairCenterX - stairW * 0.5 - 0.1;
        const westSlabW = cutMinX - (bp.cx - halfW + 0.2);
        if (westSlabW > 0.5) {
          addPanel(
            f,
            'floor_slab',
            'concrete',
            slabMeshMat,
            false,
            bp.cx - halfW + 0.2 + westSlabW * 0.5,
            slabY,
            bp.cz,
            westSlabW,
            slabH,
            bp.depth - 0.4,
            0,
            'floor'
          );
        }
        // North & South landing slabs flanking the stairwell along East strip
        const eastStripW = bp.cx + halfW - 0.2 - cutMinX;
        const eastStripCx = cutMinX + eastStripW * 0.5;
        const northLandD = stairMinZ - (bp.cz - halfD + 0.2);
        if (northLandD > 0.5 && eastStripW > 0.4) {
          addPanel(
            f,
            'floor_slab',
            'concrete',
            slabMeshMat,
            false,
            eastStripCx,
            slabY,
            bp.cz - halfD + 0.2 + northLandD * 0.5,
            eastStripW,
            slabH,
            northLandD,
            0,
            'floor'
          );
        }
        const southLandD = bp.cz + halfD - 0.2 - stairMaxZ;
        if (southLandD > 0.5 && eastStripW > 0.4) {
          addPanel(
            f,
            'floor_slab',
            'concrete',
            slabMeshMat,
            false,
            eastStripCx,
            slabY,
            stairMaxZ + southLandD * 0.5,
            eastStripW,
            slabH,
            southLandD,
            0,
            'floor'
          );
        }
      }
    }

    // G. Rooftop 1.1m Parapets with Coping Caps & Detailed HVAC Units
    const roofY = 0.18 + bp.floors * bp.floorHeight;
    const paraH = 1.1;
    const paraT = 0.34;
    addPanel(bp.floors - 1, 'roof_parapet', extPanelMat, extMat, false, bp.cx, roofY, bp.cz + halfD - paraT * 0.5, bp.width, paraH, paraT, 0, 'wall');
    addPanel(bp.floors - 1, 'roof_parapet', extPanelMat, extMat, false, bp.cx, roofY, bp.cz - halfD + paraT * 0.5, bp.width, paraH, paraT, 0, 'wall');
    addPanel(bp.floors - 1, 'roof_parapet', extPanelMat, extMat, false, bp.cx - halfW + paraT * 0.5, roofY, bp.cz, bp.depth - paraT * 2, paraH, paraT, Math.PI * 0.5, 'wall');
    addPanel(bp.floors - 1, 'roof_parapet', extPanelMat, extMat, false, bp.cx + halfW - paraT * 0.5, roofY, bp.cz, bp.depth - paraT * 2, paraH, paraT, Math.PI * 0.5, 'wall');

    // Projecting stone/metal parapet coping caps
    const copingMat = bp.archetype === 'glass_tower' ? mats.steel : mats.limestone;
    const capS = addStaticMesh(new THREE.BoxGeometry(bp.width + 0.12, 0.08, paraT + 0.1), copingMat, bp.cx, roofY + paraH + 0.04, bp.cz + halfD - paraT * 0.5, false, true, false);
    const capN = addStaticMesh(new THREE.BoxGeometry(bp.width + 0.12, 0.08, paraT + 0.1), copingMat, bp.cx, roofY + paraH + 0.04, bp.cz - halfD + paraT * 0.5, false, true, false);
    staticMeshes.push(capS, capN);

    // Rooftop HVAC chiller units with top exhaust fan shrouds
    if (bp.width >= 14) {
      const hvacX = bp.cx - halfW * 0.35;
      const hvacZ = bp.cz - halfD * 0.25;
      addBuildingStaticProp(new THREE.BoxGeometry(2.6, 1.32, 1.8), mats.steel, hvacX, roofY + 0.66, hvacZ, true, 2.6, 1.32, 1.8, 'cover');
      const fan1 = addStaticMesh(new THREE.CylinderGeometry(0.42, 0.46, 0.22, 12), mats.castIron, hvacX - 0.55, roofY + 1.42, hvacZ, false, true, false);
      const fan2 = addStaticMesh(new THREE.CylinderGeometry(0.42, 0.46, 0.22, 12), mats.castIron, hvacX + 0.55, roofY + 1.42, hvacZ, false, true, false);
      staticMeshes.push(fan1, fan2);

      addBuildingStaticProp(new THREE.BoxGeometry(2.0, 1.15, 1.6), mats.concrete, bp.cx - halfW * 0.2, roofY + 0.575, bp.cz + halfD * 0.25, true, 2.0, 1.15, 1.6, 'cover');
    }

    // H. Archetype Exterior Flourishes (Fire Escapes on Brownstones, Subway Entrance Railings & Globe Lamps)
    if (bp.archetype === 'brownstone') {
      for (let f = 1; f < bp.floors; f++) {
        const fy = 0.18 + f * bp.floorHeight;
        const fxB = bp.cx - halfW * 0.35;
        const fzB = bp.cz + halfD + 0.55;
        const bal = addStaticMesh(new THREE.BoxGeometry(3.4, 0.1, 1.1), mats.castIron, fxB, fy, fzB, true, true, false);
        const railF = addStaticMesh(new THREE.BoxGeometry(3.4, 0.06, 0.06), mats.castIron, fxB, fy + 0.95, fzB + 0.52, false, false, false);
        const postL = addStaticMesh(new THREE.BoxGeometry(0.06, 0.95, 0.06), mats.castIron, fxB - 1.65, fy + 0.48, fzB + 0.52, false, false, false);
        const postR = addStaticMesh(new THREE.BoxGeometry(0.06, 0.95, 0.06), mats.castIron, fxB + 1.65, fy + 0.48, fzB + 0.52, false, false, false);
        staticMeshes.push(bal, railF, postL, postR);
      }
    }

    if (isSubwayBuilding) {
      // Classic NYC dark-green cast-iron subway entrance railings + iconic illuminated globe lamps + tiled approach steps
      for (const sideSign of [-1, 1]) {
        const railZ = bp.cz + sideSign * (halfD + 1.45);
        for (const postOff of [-2.2, 2.2]) {
          const px = bp.cx + postOff;
          const post = addStaticMesh(new THREE.CylinderGeometry(0.06, 0.08, 2.55, 8), mats.scaffoldingGreen, px, 0.14 + 1.275, railZ, true, true, false);
          const globe = addStaticMesh(new THREE.SphereGeometry(0.22, 12, 10), subwayGlobeMat, px, 0.14 + 2.68, railZ, false, false, false);
          staticMeshes.push(post, globe);
        }
        // Guardrail bars flanking the entrance
        for (const rOff of [-3.6, 3.6]) {
          const guardTop = addStaticMesh(new THREE.BoxGeometry(2.6, 0.08, 0.08), mats.scaffoldingGreen, bp.cx + rOff, 0.14 + 1.05, railZ, false, true, false);
          const guardMid = addStaticMesh(new THREE.BoxGeometry(2.6, 0.05, 0.05), mats.scaffoldingGreen, bp.cx + rOff, 0.14 + 0.55, railZ, false, true, false);
          staticMeshes.push(guardTop, guardMid);
        }
        // Tiled entrance step threshold
        const step = addStaticMesh(new THREE.BoxGeometry(2.4, 0.1, 0.65), mats.subwayTile, bp.cx, 0.19, bp.cz + sideSign * (halfD + 0.4), false, true, false);
        staticMeshes.push(step);
      }
    }

    if (bp.signTitle) {
      const signMat = mats.createSignMaterial(
        bp.signTitle,
        bp.signSubtitle ?? '',
        bp.signStyle ?? 'bank'
      );
      const signW = Math.min(7.2, bp.width * 0.55);
      const signH = 1.6;
      const signMesh = addStaticMesh(
        new THREE.BoxGeometry(signW, signH, 0.18),
        signMat,
        bp.cx,
        Math.min(bp.floorHeight + 0.3, 4.1),
        bp.cz + halfD + 0.14,
        false,
        false,
        false
      );
      staticMeshes.push(signMesh);
    }

    const bounds = new THREE.Box3(
      new THREE.Vector3(bp.cx - halfW, 0, bp.cz - halfD),
      new THREE.Vector3(bp.cx + halfW, totalH, bp.cz + halfD)
    );

    const ref: DestructibleBuildingRef = {
      id: bp.id,
      name: bp.name,
      archetype: bp.archetype,
      bounds,
      center: new THREE.Vector3(bp.cx, totalH * 0.5, bp.cz),
      floors: bp.floors,
      floorHeight: bp.floorHeight,
      panels,
      staticMeshes,
      staticColliders,
      integrity: 1.0,
      collapsed: false,
      sectorId: bp.sectorId,
    };

    buildings.push(ref);
    return ref;
  };

  for (const bp of layout.buildings) {
    buildDestructibleBuilding(bp);
  }

  // ==========================================================================
  // 4. Street-Level NYC Cover & Furniture: 4.6m Vehicles, Chamfered Barriers,
  //    Cast-Iron Streetlamps, Traffic Signals, Fire Hydrants & Sidewalk Scaffolding
  // ==========================================================================
  const addNYCVehicle = (
    x: number,
    z: number,
    rotY: number,
    kind: 'taxi' | 'nypd' | 'dark' | 'silver'
  ): void => {
    const bodyMat =
      kind === 'taxi'
        ? mats.yellowCab
        : kind === 'nypd'
          ? mats.nypdCruiser
          : kind === 'dark'
            ? mats.civilianCarDark
            : mats.civilianCarSilver;

    const carGroup = new THREE.Group();
    carGroup.position.set(x, 0, z);
    carGroup.rotation.y = rotY;

    // Grounded contact shadow decal underneath chassis (eliminates floating look)
    const shadowDecal = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 5.15), contactShadowMat);
    shadowDecal.rotation.x = -Math.PI * 0.5;
    shadowDecal.position.y = 0.017;
    carGroup.add(shadowDecal);

    // Sculpted 4.60m x 1.86m sedan body: main beltline chassis + recessed dark rocker panels
    const lowerBody = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.52, 4.48), bodyMat);
    lowerBody.position.set(0, 0.56, 0);
    lowerBody.castShadow = true;
    lowerBody.receiveShadow = true;
    carGroup.add(lowerBody);
    shootableMeshes.push(lowerBody);

    // Front & rear dark matte bumpers (4.60m overall length)
    const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.24, 0.16), bumperMat);
    frontBumper.position.set(0, 0.36, 2.24);
    frontBumper.castShadow = true;
    carGroup.add(frontBumper);
    const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.24, 0.16), bumperMat);
    rearBumper.position.set(0, 0.36, -2.24);
    rearBumper.castShadow = true;
    carGroup.add(rearBumper);

    // Gently sloped hood & trunk deck
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.14, 1.32), bodyMat);
    hood.position.set(0, 0.85, 1.48);
    hood.rotation.x = 0.06;
    hood.castShadow = true;
    hood.receiveShadow = true;
    carGroup.add(hood);

    const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.16, 0.96), bodyMat);
    trunk.position.set(0, 0.88, -1.68);
    trunk.rotation.x = -0.04;
    trunk.castShadow = true;
    carGroup.add(trunk);

    // Front radiator grille + headlights + taillights
    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.22, 0.06), mats.castIron);
    grille.position.set(0, 0.62, 2.25);
    carGroup.add(grille);

    for (const sx of [-0.66, 0.66]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.06), headlightMat);
      hl.position.set(sx, 0.66, 2.25);
      carGroup.add(hl);

      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.15, 0.06), taillightMat);
      tl.position.set(sx, 0.68, -2.25);
      carGroup.add(tl);
    }

    // Dark interior core so windows have depth rather than showing empty sky
    const cabinCore = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.5, 1.84), autoInteriorMat);
    cabinCore.position.set(0, 1.12, -0.14);
    carGroup.add(cabinCore);

    // Side greenhouse windows
    const sideGlass = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.48, 1.88), autoGlassMat);
    sideGlass.position.set(0, 1.14, -0.14);
    carGroup.add(sideGlass);

    // Sloped front windshield & sloped rear backlight
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.64, 0.05), autoGlassMat);
    windshield.position.set(0, 1.15, 0.92);
    windshield.rotation.x = -0.58;
    carGroup.add(windshield);

    const rearWindow = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.62, 0.05), autoGlassMat);
    rearWindow.position.set(0, 1.15, -1.18);
    rearWindow.rotation.x = 0.62;
    carGroup.add(rearWindow);

    // Roof cap & A/B/C pillars
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.09, 1.66), bodyMat);
    roof.position.set(0, 1.43, -0.14);
    roof.castShadow = true;
    roof.receiveShadow = true;
    carGroup.add(roof);
    shootableMeshes.push(roof);

    for (const sx of [-0.79, 0.79]) {
      // Side mirrors mounted near A-pillar base
      const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.12), bodyMat);
      mirror.position.set(sx + (sx > 0 ? 0.14 : -0.14), 0.94, 0.74);
      carGroup.add(mirror);
      // B-pillar trim
      const bPillar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.5, 0.12), bumperMat);
      bPillar.position.set(sx, 1.14, -0.1);
      carGroup.add(bPillar);
    }

    // Taxi illuminated roof medallion or NYPD red/blue lightbar + push bumper
    if (kind === 'taxi') {
      const beaconBase = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.06, 0.24), bumperMat);
      beaconBase.position.set(0, 1.5, -0.05);
      const beaconGlow = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.16, 0.18), taxiBeaconMat);
      beaconGlow.position.set(0, 1.6, -0.05);
      carGroup.add(beaconBase, beaconGlow);
    } else if (kind === 'nypd') {
      const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.05, 0.24), bumperMat);
      barBase.position.set(0, 1.5, -0.08);
      const redPod = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, 0.2), nypdRedMat);
      redPod.position.set(-0.34, 1.57, -0.08);
      const midPod = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.2), headlightMat);
      midPod.position.set(0, 1.57, -0.08);
      const bluePod = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, 0.2), nypdBlueMat);
      bluePod.position.set(0.34, 1.57, -0.08);
      // NYPD steel front push bumper (bull bar)
      const pushL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.44, 0.16), mats.castIron);
      pushL.position.set(-0.38, 0.52, 2.35);
      const pushR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.44, 0.16), mats.castIron);
      pushR.position.set(0.38, 0.52, 2.35);
      const pushBar = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.07, 0.07), mats.castIron);
      pushBar.position.set(0, 0.64, 2.38);
      carGroup.add(barBase, redPod, midPod, bluePod, pushL, pushR, pushBar);
    }

    // 4 recessed wheel wells + rubber tires touching y = 0.0 + metallic alloy rims
    const tireGeo = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 14);
    tireGeo.rotateZ(Math.PI * 0.5);
    const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.255, 10);
    rimGeo.rotateZ(Math.PI * 0.5);
    const wellGeo = new THREE.BoxGeometry(0.26, 0.44, 0.78);

    for (const [wx, wz] of [
      [-0.86, 1.38],
      [0.86, 1.38],
      [-0.86, -1.38],
      [0.86, -1.38],
    ]) {
      const well = new THREE.Mesh(wellGeo, autoInteriorMat);
      well.position.set(wx > 0 ? wx - 0.04 : wx + 0.04, 0.46, wz);
      carGroup.add(well);

      const tire = new THREE.Mesh(tireGeo, mats.tireRubber);
      tire.position.set(wx, 0.33, wz); // radius 0.33 -> bottom touches y = 0.0
      tire.castShadow = true;
      carGroup.add(tire);

      const rim = new THREE.Mesh(rimGeo, mats.chromeTrim);
      rim.position.set(wx, 0.33, wz);
      carGroup.add(rim);
    }

    group.add(carGroup);

    const isRot90 = Math.abs(Math.sin(rotY)) > 0.7;
    registerBoxCollider(x, 0.74, z, isRot90 ? 4.6 : 1.92, 1.48, isRot90 ? 1.92 : 4.6, 'vehicle');
  };

  // True chamfered concrete New Jersey barrier (grounded at y = 0)
  const addJerseyBarrier = (x: number, z: number, rotY = 0): void => {
    const m = addStaticMesh(jerseyBarrierGeo, mats.concreteBarrier, x, 0, z, true, true, true);
    m.rotation.y = rotY;
    const isRot90 = Math.abs(Math.sin(rotY)) > 0.7;
    registerBoxCollider(x, 0.48, z, isRot90 ? 0.62 : 2.6, 0.96, isRot90 ? 2.6 : 0.62, 'barrier');
  };

  const addSandbagBunker = (x: number, z: number, rotY = 0): void => {
    const m = addStaticMesh(new THREE.BoxGeometry(3.2, 1.08, 0.85), mats.sandbag, x, 0.54, z, true, true, true);
    m.rotation.y = rotY;
    const isRot90 = Math.abs(Math.sin(rotY)) > 0.7;
    registerBoxCollider(x, 0.54, z, isRot90 ? 0.9 : 3.2, 1.08, isRot90 ? 3.2 : 0.9, 'cover');
  };

  // Grounded Cast-Iron NYC Streetlamp + Iconic Green Street Sign + Optional 3-Aspect Traffic Signal
  const addStreetLamp = (x: number, z: number, streetSign?: string, withSignal = false): void => {
    // Fluted cast-iron base plinth touching y = 0
    addStaticMesh(new THREE.CylinderGeometry(0.16, 0.22, 0.95, 8), mats.castIron, x, 0.475, z, true, true, false);
    // Tapered cast-iron pole
    addStaticMesh(new THREE.CylinderGeometry(0.075, 0.13, 5.45, 8), mats.castIron, x, 3.65, z, true, true, false);
    // Overhead luminaire mast arm + fixture housing + glowing sodium/LED lens
    addStaticMesh(new THREE.BoxGeometry(1.65, 0.1, 0.12), mats.castIron, x + 0.75, 6.28, z, false, false, false);
    addStaticMesh(new THREE.BoxGeometry(0.56, 0.14, 0.28), mats.castIron, x + 1.48, 6.22, z, false, false, false);
    addStaticMesh(new THREE.BoxGeometry(0.46, 0.05, 0.22), lampGlowMat, x + 1.48, 6.13, z, false, false, false);

    if (streetSign) {
      const signMat = mats.createSignMaterial(streetSign, 'MANHATTAN', 'street');
      addStaticMesh(new THREE.BoxGeometry(1.55, 0.38, 0.06), signMat, x, 3.95, z, false, false, false);
    }

    if (withSignal) {
      // NYC yellow aluminum 3-aspect traffic signal head hanging from cross-arm
      const sigX = x + 1.15;
      const sigY = 5.15;
      addStaticMesh(new THREE.BoxGeometry(0.32, 0.92, 0.28), mats.trafficYellow, sigX, sigY, z, false, true, false);
      addStaticMesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 10), signalRedMat, sigX, sigY + 0.28, z + 0.14, false, false, false).rotation.x = Math.PI * 0.5;
      addStaticMesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 10), signalAmberMat, sigX, sigY, z + 0.14, false, false, false).rotation.x = Math.PI * 0.5;
      addStaticMesh(new THREE.CylinderGeometry(0.09, 0.09, 0.06, 10), signalGreenMat, sigX, sigY - 0.28, z + 0.14, false, false, false).rotation.x = Math.PI * 0.5;
    }

    registerBoxCollider(x, 1.5, z, 0.38, 3.0, 0.38, 'pole');
  };

  // Classic NYC Cast-Iron Fire Hydrant (0.82m tall, grounded on sidewalk curb)
  const addFireHydrant = (x: number, z: number): void => {
    const baseY = 0.02;
    addStaticMesh(new THREE.CylinderGeometry(0.16, 0.19, 0.12, 10), mats.hydrantRed, x, baseY + 0.06, z, true, true, true);
    addStaticMesh(new THREE.CylinderGeometry(0.13, 0.14, 0.54, 10), mats.hydrantRed, x, baseY + 0.39, z, true, true, true);
    addStaticMesh(new THREE.SphereGeometry(0.135, 10, 8), mats.hydrantRed, x, baseY + 0.67, z, true, true, false);
    // Side hose nozzle caps
    const nozzle = addStaticMesh(new THREE.CylinderGeometry(0.055, 0.055, 0.34, 8), mats.chromeTrim, x, baseY + 0.48, z, false, true, false);
    nozzle.rotation.z = Math.PI * 0.5;
    // Top pentagon nut
    addStaticMesh(new THREE.CylinderGeometry(0.045, 0.055, 0.09, 6), mats.chromeTrim, x, baseY + 0.81, z, false, true, false);
    registerBoxCollider(x, 0.42, z, 0.36, 0.84, 0.36, 'prop');
  };

  // Classic NYC Dark-Green Sidewalk Scaffolding Shed (walkable underneath with 2.85m headroom)
  const addSidewalkScaffolding = (cx: number, cz: number, length: number, depth = 2.1): void => {
    const baseY = 0.14;
    const deckY = baseY + 2.85;
    const postCount = Math.max(2, Math.round(length / 3.4) + 1);
    for (let i = 0; i < postCount; i++) {
      const px = cx - length * 0.5 + (i / (postCount - 1)) * length;
      for (const pz of [cz - depth * 0.45, cz + depth * 0.45]) {
        addStaticMesh(new THREE.CylinderGeometry(0.05, 0.05, 2.85, 6), mats.steel, px, baseY + 1.425, pz, true, true, false);
      }
    }
    // Overhead steel/plank deck + iconic NYC green parapet fascia
    addStaticMesh(new THREE.BoxGeometry(length + 0.2, 0.16, depth), mats.woodCrate, cx, deckY + 0.08, cz, true, true, true);
    addStaticMesh(new THREE.BoxGeometry(length + 0.26, 0.85, 0.08), mats.scaffoldingGreen, cx, deckY + 0.52, cz + depth * 0.5, true, true, true);
    addStaticMesh(new THREE.BoxGeometry(0.08, 0.85, depth), mats.scaffoldingGreen, cx - length * 0.5 - 0.08, deckY + 0.52, cz, false, true, false);
    addStaticMesh(new THREE.BoxGeometry(0.08, 0.85, depth), mats.scaffoldingGreen, cx + length * 0.5 + 0.08, deckY + 0.52, cz, false, true, false);
  };

  const addStreetTree = (x: number, z: number): void => {
    // Cast-iron tree pit guard + grounded trunk + organic multi-lobe canopy
    addStaticMesh(new THREE.BoxGeometry(1.3, 0.12, 1.3), mats.castIron, x, 0.06, z, false, true, false);
    addStaticMesh(new THREE.CylinderGeometry(0.16, 0.22, 2.7, 8), mats.treeBark, x, 1.35, z, true, true, true);
    addStaticMesh(new THREE.DodecahedronGeometry(1.75, 1), mats.foliage, x, 3.65, z, true, false, false);
    addStaticMesh(new THREE.DodecahedronGeometry(1.25, 1), mats.foliage, x + 0.65, 3.25, z - 0.4, true, false, false);
    registerBoxCollider(x, 1.2, z, 0.5, 2.4, 0.5, 'tree');
  };

  // Populate avenues with NYC yellow cabs, NYPD cruisers, barriers, lamps, signals, hydrants & trees
  const streetNames = ['WALL ST', 'FULTON ST', 'BROADWAY', 'NASSAU ST', 'LIBERTY ST', 'CEDAR ST'];
  let signIdx = 0;

  for (const ax of layout.avenuesX) {
    for (const az of layout.avenuesZ) {
      // Corner NYC cast-iron streetlamps with iconic green street signs & traffic signals
      addStreetLamp(ax + 6.4, az + 6.4, streetNames[signIdx++ % streetNames.length], true);
      addStreetLamp(ax - 6.4, az - 6.4, streetNames[signIdx++ % streetNames.length], true);
      addFireHydrant(ax + 6.9, az - 6.8);

      // Tactical intersection cover (cabs, NYPD cruisers, sandbags, chamfered barriers)
      if (Math.hypot(ax, az) > 8) {
        addNYCVehicle(ax - 3.2, az + 11, 0.12, 'taxi');
        addNYCVehicle(ax + 3.4, az - 11, Math.PI - 0.14, 'nypd');
        addJerseyBarrier(ax - 4.5, az + 4.8, 0.25);
        addSandbagBunker(ax + 4.5, az - 4.8, -0.2);
      } else {
        // Center intersection around Fulton Subway Plaza
        addNYCVehicle(ax - 9.5, az + 9.2, Math.PI * 0.45, 'taxi');
        addNYCVehicle(ax + 9.5, az - 9.2, -Math.PI * 0.42, 'nypd');
        addSandbagBunker(ax - 8.5, az - 8.5, Math.PI * 0.25);
        addSandbagBunker(ax + 8.5, az + 8.5, Math.PI * 0.25);
      }
    }

    // Mid-block vehicles, hydrants & trees along N-S avenues
    for (let z = -halfExtent + 18; z <= halfExtent - 18; z += 36) {
      if (Math.abs(z) < 12) continue;
      const side = rng() > 0.5 ? 1 : -1;
      addNYCVehicle(ax + side * 3.8, z, side > 0 ? 0.08 : Math.PI - 0.08, rng() > 0.45 ? 'taxi' : 'dark');
      addStreetTree(ax - side * 7.8, z + 6);
    }
  }

  // Place authentic NYC green sidewalk scaffolding along select commercial/brownstone facades
  for (let i = 0; i < layout.buildings.length; i++) {
    const bp = layout.buildings[i];
    if ((bp.archetype === 'office_midrise' || bp.archetype === 'brownstone') && i % 3 === 0) {
      const shedLen = Math.min(11.0, bp.width * 0.52);
      addSidewalkScaffolding(bp.cx - bp.width * 0.18, bp.cz + bp.depth * 0.5 + 1.2, shedLen, 2.0);
    }
  }

  // Defensive barricades near friendly & enemy HQ spawn zones
  const [fx, , fz] = layout.friendlySpawn;
  addJerseyBarrier(fx - 3.2, fz - 6.5, 0);
  addJerseyBarrier(fx + 3.2, fz - 6.5, 0);
  addNYCVehicle(fx + 7.5, fz - 3.5, 0.3, 'nypd');

  const [ex, , ez] = layout.enemyBase;
  addJerseyBarrier(ex - 3.2, ez + 6.5, 0);
  addJerseyBarrier(ex + 3.2, ez + 6.5, 0);
  addNYCVehicle(ex - 7.5, ez + 3.5, Math.PI - 0.25, 'dark');

  // Combat boundary perimeter jersey barriers + invisible containment colliders
  const boundWallH = 6;
  registerBoxCollider(0, boundWallH * 0.5, -halfExtent - 1, halfExtent * 2 + 4, boundWallH, 2, 'boundary');
  registerBoxCollider(0, boundWallH * 0.5, halfExtent + 1, halfExtent * 2 + 4, boundWallH, 2, 'boundary');
  registerBoxCollider(-halfExtent - 1, boundWallH * 0.5, 0, 2, boundWallH, halfExtent * 2 + 4, 'boundary');
  registerBoxCollider(halfExtent + 1, boundWallH * 0.5, 0, 2, boundWallH, halfExtent * 2 + 4, 'boundary');

  for (let p = -halfExtent + 6; p <= halfExtent - 6; p += 14) {
    addJerseyBarrier(p, -halfExtent + 0.8, 0);
    addJerseyBarrier(p, halfExtent - 0.8, 0);
    addJerseyBarrier(-halfExtent + 0.8, p, Math.PI * 0.5);
    addJerseyBarrier(halfExtent - 0.8, p, Math.PI * 0.5);
  }

  // ==========================================================================
  // 5. Iconic Manhattan Skyline, One WTC Spire, East River & Brooklyn Bridge Backdrop
  // ==========================================================================
  const skylineGroup = new THREE.Group();
  skylineGroup.name = 'NYC_SkylineBackdrop';
  group.add(skylineGroup);

  // Outer Manhattan ground skirt
  const skirt = new THREE.Mesh(new THREE.PlaneGeometry(900, 900), mats.asphalt);
  skirt.rotation.x = -Math.PI * 0.5;
  skirt.position.y = -0.35;
  skylineGroup.add(skirt);

  // East River water plane on the East horizon
  const river = new THREE.Mesh(new THREE.PlaneGeometry(240, 900), mats.riverWater);
  river.rotation.x = -Math.PI * 0.5;
  river.position.set(halfExtent + 150, -0.22, 0);
  skylineGroup.add(river);

  // Brooklyn Bridge spanning the East River (twin granite gothic towers + main cables + vertical suspenders)
  const bridgeZ = -22;
  const bridgeX = halfExtent + 135;
  const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(240, 2.8, 17), mats.steel);
  bridgeDeck.position.set(bridgeX, 18, bridgeZ);
  skylineGroup.add(bridgeDeck);

  for (const towerOff of [-52, 52]) {
    const tx = bridgeX + towerOff;
    // 3 granite piers forming twin gothic arch bays + upper crown cornice
    for (const pierZ of [-7.5, 0, 7.5]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(10, 58, 3.8), mats.granite);
      pier.position.set(tx, 29, bridgeZ + pierZ);
      skylineGroup.add(pier);
    }
    const towerCrown = new THREE.Mesh(new THREE.BoxGeometry(11.5, 11, 20.5), mats.granite);
    towerCrown.position.set(tx, 54, bridgeZ);
    skylineGroup.add(towerCrown);
    const towerMidDeck = new THREE.Mesh(new THREE.BoxGeometry(11, 14, 20), mats.granite);
    towerMidDeck.position.set(tx, 7, bridgeZ);
    skylineGroup.add(towerMidDeck);

    // Diagonal cable stays & main suspension cables
    for (const zCable of [-7.8, 7.8]) {
      const cableIn = new THREE.Mesh(new THREE.BoxGeometry(56, 0.7, 0.7), mats.steel);
      cableIn.position.set(tx + (towerOff < 0 ? 25 : -25), 39, bridgeZ + zCable);
      cableIn.rotation.z = towerOff < 0 ? -0.44 : 0.44;
      skylineGroup.add(cableIn);

      const cableOut = new THREE.Mesh(new THREE.BoxGeometry(52, 0.7, 0.7), mats.steel);
      cableOut.position.set(tx + (towerOff < 0 ? -24 : 24), 38, bridgeZ + zCable);
      cableOut.rotation.z = towerOff < 0 ? 0.48 : -0.48;
      skylineGroup.add(cableOut);
    }
  }
  // Vertical suspender cables across the main span
  for (let sx = -42; sx <= 42; sx += 12) {
    const sagY = 23 + (sx * sx) / 86;
    const rodH = Math.max(4, sagY - 18);
    for (const zCable of [-7.8, 7.8]) {
      const rod = new THREE.Mesh(new THREE.BoxGeometry(0.35, rodH, 0.35), mats.steel);
      rod.position.set(bridgeX + sx, 18 + rodH * 0.5, bridgeZ + zCable);
      skylineGroup.add(rod);
    }
  }

  // One World Trade Center (Freedom Tower) iconic silhouette in NW skyline
  const wtcX = -halfExtent - 58;
  const wtcZ = -halfExtent - 46;
  const wtcBase = new THREE.Mesh(new THREE.BoxGeometry(30, 38, 30), mats.granite);
  wtcBase.position.set(wtcX, 19, wtcZ);
  skylineGroup.add(wtcBase);

  const wtcShaft = new THREE.Mesh(new THREE.CylinderGeometry(13.5, 19.5, 132, 8), mats.skylineGlass);
  wtcShaft.position.set(wtcX, 104, wtcZ);
  skylineGroup.add(wtcShaft);

  const wtcSpire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 2.2, 42, 8), mats.steel);
  wtcSpire.position.set(wtcX, 190, wtcZ);
  skylineGroup.add(wtcSpire);

  // Ring of 48 surrounding Manhattan skyscrapers framing all 4 sides
  const skyCount = 48;
  for (let i = 0; i < skyCount; i++) {
    const angle = (i / skyCount) * Math.PI * 2;
    // Leave clean opening over East River & Brooklyn Bridge
    if (Math.cos(angle) > 0.65 && Math.abs(Math.sin(angle)) < 0.45) continue;

    const dist = halfExtent + 36 + rng() * 88;
    const sx = Math.cos(angle) * dist;
    const sz = Math.sin(angle) * dist;
    const sw = 16 + rng() * 20;
    const sd = 16 + rng() * 20;
    const sh = 38 + rng() * 105;

    const towerMat = i % 3 === 0 ? mats.skylineGlass : mats.skylineTower;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sd), towerMat);
    mesh.position.set(sx, sh * 0.5 - 0.2, sz);
    skylineGroup.add(mesh);

    // Occasional Art Deco crown / spire
    if (i % 5 === 0) {
      const crown = new THREE.Mesh(new THREE.BoxGeometry(sw * 0.62, sh * 0.18, sd * 0.62), towerMat);
      crown.position.set(sx, sh + sh * 0.09, sz);
      skylineGroup.add(crown);
    }
  }

  // ==========================================================================
  // 6. Cast-Iron Manhole Covers & Rising Manhattan Steam Wisps
  // ==========================================================================
  const steamTex = createSteamPuffTexture();
  extraTextures.push(steamTex);

  const steamVentCount = Math.min(8, layout.avenuesX.length * layout.avenuesZ.length + 2);
  const particlesPerVent = 10;
  const totalSteam = steamVentCount * particlesPerVent;
  const steamPositions = new Float32Array(totalSteam * 3);
  const steamBaseX = new Float32Array(totalSteam);
  const steamBaseZ = new Float32Array(totalSteam);
  const steamPhase = new Float32Array(totalSteam);
  const manholeGeo = new THREE.CylinderGeometry(0.42, 0.44, 0.025, 16);

  let sIdx = 0;
  for (let v = 0; v < steamVentCount; v++) {
    const vx = layout.avenuesX[v % layout.avenuesX.length] + (v % 2 === 0 ? 2.6 : -2.6);
    const vz = layout.avenuesZ[Math.floor(v / layout.avenuesX.length) % layout.avenuesZ.length] + (v % 3 - 1) * 8;
    // Place flush cast-iron NYC manhole cover beneath every steam vent
    addStaticMesh(manholeGeo, mats.manholeCover, vx, 0.015, vz, false, true, false);
    for (let p = 0; p < particlesPerVent; p++) {
      steamBaseX[sIdx] = vx;
      steamBaseZ[sIdx] = vz;
      steamPhase[sIdx] = (p / particlesPerVent) + rng() * 0.2;
      steamPositions[sIdx * 3] = vx;
      steamPositions[sIdx * 3 + 1] = 0.2;
      steamPositions[sIdx * 3 + 2] = vz;
      sIdx++;
    }
  }

  const steamGeo = new THREE.BufferGeometry();
  const steamPosAttr = new THREE.BufferAttribute(steamPositions, 3);
  steamGeo.setAttribute('position', steamPosAttr);
  const steamMat = new THREE.PointsMaterial({
    map: steamTex,
    size: 2.2,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    color: 0xdce6f0,
  });
  extraMaterials.push(steamMat);
  const steamPoints = new THREE.Points(steamGeo, steamMat);
  group.add(steamPoints);

  // ==========================================================================
  // 7. Capture Sectors, Friendly Spawns & Enemy Patrol Spawns
  // ==========================================================================
  const captureSectors: CaptureSector[] = layout.sectors.map((s) => ({
    id: s.id,
    label: s.label,
    position: new THREE.Vector3(s.x, s.y, s.z),
    radius: s.radius,
    owner: 'neutral',
    progress: 0,
    contested: false,
    friendlyCount: 0,
    enemyCount: 0,
    buildingId: s.buildingId,
  }));

  const friendlySpawns: SpawnPoint[] = [
    { position: new THREE.Vector3(fx, 0, fz), yaw: layout.friendlySpawn[3] },
    { position: new THREE.Vector3(fx - 6, 0, fz - 2), yaw: layout.friendlySpawn[3] },
    { position: new THREE.Vector3(fx + 6, 0, fz - 2), yaw: layout.friendlySpawn[3] },
    ...captureSectors.map((sec) => ({
      position: new THREE.Vector3(sec.position.x, 0.2, sec.position.z + sec.radius * 0.55),
      yaw: 0,
      sectorId: sec.id,
    })),
  ];

  const enemySpawns: EnemySpawnSpec[] = [];
  let enemyIdx = 0;
  // Spawn enemies near enemy HQ and around each capture sector
  const addEnemySpec = (x: number, y: number, z: number, zone: string): void => {
    enemySpawns.push({
      id: `nyc_enemy_${enemyIdx++}`,
      position: [x, y, z],
      patrol: [
        [x, y, z],
        [x + (rng() - 0.5) * 14, y, z + (rng() - 0.5) * 14],
        [x + (rng() - 0.5) * 10, y, z + (rng() - 0.5) * 10],
      ],
      zone,
    });
  };

  addEnemySpec(ex, 0, ez, 'OPFOR_HQ');
  addEnemySpec(ex - 8, 0, ez + 4, 'OPFOR_HQ');
  addEnemySpec(ex + 8, 0, ez + 4, 'OPFOR_HQ');

  for (const sec of captureSectors) {
    addEnemySpec(sec.position.x + 3.5, 0.2, sec.position.z - 3.5, sec.label);
    addEnemySpec(sec.position.x - 4.0, 0.2, sec.position.z + 2.5, sec.label);
  }

  // Extra street & upper-floor patrols for medium/large scales
  for (const b of buildings) {
    if (enemySpawns.length >= scaleCfg.maxBots) break;
    addEnemySpec(b.center.x, 0.2, b.center.z, b.name);
  }

  // ==========================================================================
  // 8. Bullet Decal Pool & Impact Spark Pool
  // ==========================================================================
  const decalTex = createBulletDecalTexture();
  extraTextures.push(decalTex);
  const decalMat = new THREE.MeshBasicMaterial({
    map: decalTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  extraMaterials.push(decalMat);
  const decalGeo = new THREE.PlaneGeometry(1, 1);

  const MAX_DECALS = 90;
  const decalPool: THREE.Mesh[] = [];
  for (let i = 0; i < MAX_DECALS; i++) {
    const m = new THREE.Mesh(decalGeo, decalMat);
    m.visible = false;
    group.add(m);
    decalPool.push(m);
  }
  let decalCursor = 0;

  interface SparkParticle {
    mesh: THREE.Mesh;
    vel: THREE.Vector3;
    life: number;
    maxLife: number;
    active: boolean;
  }
  const sparkGeo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd28a });
  extraMaterials.push(sparkMat);
  const sparks: SparkParticle[] = [];
  for (let i = 0; i < 40; i++) {
    const m = new THREE.Mesh(sparkGeo, sparkMat);
    m.visible = false;
    group.add(m);
    sparks.push({ mesh: m, vel: new THREE.Vector3(), life: 0, maxLife: 0.35, active: false });
  }
  let sparkCursor = 0;
  const upZ = new THREE.Vector3(0, 0, 1);

  // ==========================================================================
  // 9. Assemble NYCLevelResult
  // ==========================================================================
  const levelResult: NYCLevelResult = {
    group,
    colliders,
    shootableMeshes,
    spawnPosition: new THREE.Vector3(fx, 0, fz),
    spawnYaw: layout.friendlySpawn[3],
    targetsHitCount: 0,
    totalTargets: 0,
    mapId: 'nyc',
    scale,
    buildings,
    captureSectors,
    friendlySpawns,
    enemySpawns,
    stairs,
    mapBounds: {
      minX: -halfExtent,
      maxX: halfExtent,
      minZ: -halfExtent,
      maxZ: halfExtent,
    },

    update(dt: number, elapsed: number): void {
      const clampedDt = Math.min(dt, 0.05);

      // Animate Manhattan manhole steam wisps
      for (let i = 0; i < totalSteam; i++) {
        const frac = (elapsed * 0.24 + steamPhase[i]) % 1;
        const i3 = i * 3;
        steamPositions[i3] = steamBaseX[i] + Math.sin(elapsed * 0.9 + steamPhase[i] * 12) * (0.18 + frac * 0.55);
        steamPositions[i3 + 1] = 0.15 + frac * 4.2;
        steamPositions[i3 + 2] = steamBaseZ[i] + Math.cos(elapsed * 0.7 + steamPhase[i] * 9) * (0.14 + frac * 0.45);
      }
      steamPosAttr.needsUpdate = true;

      // Animate bullet impact sparks
      for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        if (!sp.active) continue;
        sp.life += clampedDt;
        if (sp.life >= sp.maxLife) {
          sp.active = false;
          sp.mesh.visible = false;
          continue;
        }
        sp.vel.y -= 14.5 * clampedDt;
        sp.mesh.position.addScaledVector(sp.vel, clampedDt);
      }
    },

    registerBulletImpact(hit: TargetHitResult): void {
      if (!hit.hit) return;

      // Place bullet decal
      const decal = decalPool[decalCursor];
      decalCursor = (decalCursor + 1) % MAX_DECALS;
      const sz = 0.09 + Math.random() * 0.04;
      decal.scale.set(sz, sz, 1);
      decal.position.copy(hit.point).addScaledVector(hit.normal, 0.01);
      decal.quaternion.setFromUnitVectors(upZ, hit.normal);
      decal.rotateZ(Math.random() * Math.PI * 2);
      decal.visible = true;

      // Spawn 3 impact sparks
      for (let k = 0; k < 3; k++) {
        const sp = sparks[sparkCursor];
        sparkCursor = (sparkCursor + 1) % sparks.length;
        sp.active = true;
        sp.life = 0;
        sp.maxLife = 0.22 + Math.random() * 0.18;
        sp.mesh.position.copy(hit.point).addScaledVector(hit.normal, 0.04);
        sp.vel.set(
          hit.normal.x * (2.5 + Math.random() * 3) + (Math.random() - 0.5) * 3.5,
          hit.normal.y * (2.5 + Math.random() * 3) + 1.2 + Math.random() * 2.5,
          hit.normal.z * (2.5 + Math.random() * 3) + (Math.random() - 0.5) * 3.5
        );
        sp.mesh.visible = true;
      }
    },

    registerBlastDamage(_origin: THREE.Vector3, _radius: number, _power: number): void {
      // Handled by BuildingDestructionSystem wired by main.ts
    },

    setLightingPreset,

    resetTargets(): void {
      levelResult.targetsHitCount = 0;
    },

    dispose(): void {
      scene.remove(group);
      const disposedGeos = new Set<THREE.BufferGeometry>();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          if (obj.geometry && !disposedGeos.has(obj.geometry)) {
            disposedGeos.add(obj.geometry);
            obj.geometry.dispose();
          }
        }
      });
      if (envHandle) {
        if (scene.environment === envHandle.envMap) {
          scene.environment = prevSceneEnv;
        }
        envHandle.dispose();
        envHandle = null;
      }
      for (const tex of extraTextures) tex.dispose();
      for (const mat of extraMaterials) mat.dispose();
      mats.dispose();
      colliders.length = 0;
      shootableMeshes.length = 0;
      buildings.length = 0;
      stairs.length = 0;
    },
  };

  setLightingPreset(initialPreset);
  return levelResult;
}
