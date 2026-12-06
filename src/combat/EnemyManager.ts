import * as THREE from 'three';
import type {
  BulletHitEvent,
  ColliderBox,
  EnemySpawnSpec,
  HitZone,
  LevelContext,
} from '../types/bodycam';
import type { NetBotState } from '../types/multiplayer';
import type { PdRankId, RpFaction, RpModeId, TattooStyleId } from '../types/rp';
import {
  applyClothingFabricShader,
  applySkinSubsurfaceShader,
} from '../world/CharacterShaders';

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------
const DEFAULT_MAX_BOTS = 8;
const MIN_BOTS = 0;
const MAX_BOTS = 14;
const REINFORCEMENT_DELAY_MIN = 5.5;
const REINFORCEMENT_DELAY_MAX = 6.5;
const REINFORCEMENT_MIN_PLAYER_DIST = 12;
const ENEMY_RADIUS = 0.36;
const MAX_SIGHT = 35;
const HEALTH_MAX = 100;
const CORPSE_LIFETIME = 25;
const CORPSE_FADE = 3;
const BOUNDS_X = 17.4;
const BOUNDS_Z = 13.4;
const PLAYER_SPAWN = new THREE.Vector3(0, 0, 11.2);

// Limb dimensions (metres) — grounded ~1.78m operator silhouette
const L_THIGH = 0.43;
const L_SHIN = 0.39;
const L_UARM = 0.29;
const L_FARM = 0.26;

type Mode = 'patrol' | 'alert' | 'engage' | 'cover' | 'flank';
type CoverPhase = 'move' | 'hide' | 'peek';
export type BotArchetype = NetBotState['archetype'];
export type PrisonInmateStyle = 'orange_white_tee' | 'orange_tank' | 'orange_shirtless';

interface ArchetypeSpec {
  maxHp: number;
  sightRange: number;
  idealMinDist: number;
  idealMaxDist: number;
  engageSpeed: number;
  alertSpeed: number;
  flankSpeed: number;
  coverSpeed: number;
  burstMin: number;
  burstMax: number;
  shotInterval: number;
  burstPauseMin: number;
  burstPauseMax: number;
  spreadMul: number;
  reactionMin: number;
  reactionMax: number;
}

const ARCHETYPE_SPECS: Record<BotArchetype, ArchetypeSpec> = {
  rifleman: {
    maxHp: HEALTH_MAX,
    sightRange: 36,
    idealMinDist: 7.5,
    idealMaxDist: 22,
    engageSpeed: 1.75,
    alertSpeed: 2.6,
    flankSpeed: 3.2,
    coverSpeed: 3.4,
    burstMin: 3,
    burstMax: 5,
    shotInterval: 0.1,
    burstPauseMin: 0.8,
    burstPauseMax: 1.65,
    spreadMul: 1.0,
    reactionMin: 0.35,
    reactionMax: 0.65,
  },
  breacher: {
    maxHp: 135,
    sightRange: 28,
    idealMinDist: 3.5,
    idealMaxDist: 11,
    engageSpeed: 2.15,
    alertSpeed: 3.0,
    flankSpeed: 3.6,
    coverSpeed: 3.6,
    burstMin: 4,
    burstMax: 7,
    shotInterval: 0.085,
    burstPauseMin: 0.55,
    burstPauseMax: 1.15,
    spreadMul: 1.25,
    reactionMin: 0.25,
    reactionMax: 0.5,
  },
  marksman: {
    maxHp: 85,
    sightRange: 48,
    idealMinDist: 16,
    idealMaxDist: 34,
    engageSpeed: 1.35,
    alertSpeed: 2.2,
    flankSpeed: 2.7,
    coverSpeed: 3.0,
    burstMin: 1,
    burstMax: 2,
    shotInterval: 0.34,
    burstPauseMin: 1.1,
    burstPauseMax: 2.0,
    spreadMul: 0.55,
    reactionMin: 0.3,
    reactionMax: 0.6,
  },
};

const ARCHETYPE_CYCLE: readonly BotArchetype[] = ['rifleman', 'breacher', 'rifleman', 'marksman'];

interface Palette {
  uniform: number;
  pants: number;
  vest: number;
  plate: number;
  helmet: number;
  mask: number;
  glove: number;
  headgear: 'helmet' | 'beanie' | 'cap';
  lens: number;
  stowedNvg: boolean;
  patch?: number;
  lensEmissiveIntensity?: number;
  tattoo?: TattooStyleId;
  uniformRoughness?: number;
  uniformSheen?: number;
}

const DEFAULT_PATCH_COLOR = 0x46483e;
const DEFAULT_LENS_EMISSIVE_INTENSITY = 0.08;

const PALETTES: Palette[] = [
  // Ranger Green / OD tactical operator (rifleman)
  { uniform: 0x4b523d, pants: 0x3b4032, vest: 0x32372b, plate: 0x242820, helmet: 0x3d4235, mask: 0x181917, glove: 0x1a1914, headgear: 'helmet', lens: 0x202b32, stowedNvg: true },
  // Coyote Tan / Multicam arid operator (rifleman)
  { uniform: 0x736652, pants: 0x5c5243, vest: 0x544a3a, plate: 0x3b3429, helmet: 0x615644, mask: 0x3d382f, glove: 0x2a251d, headgear: 'helmet', lens: 0x3d2e1b, stowedNvg: false },
  // Matte Charcoal / Urban CQB operator (rifleman)
  { uniform: 0x2b2f36, pants: 0x22252b, vest: 0x1a1c21, plate: 0x14161a, helmet: 0x1e2026, mask: 0x101114, glove: 0x121214, headgear: 'helmet', lens: 0x1a2634, stowedNvg: true },
  // Woodland / Earth tactical operator (rifleman)
  { uniform: 0x584c3d, pants: 0x3d3932, vest: 0x3c362c, plate: 0x28251e, helmet: 0x35322a, mask: 0x201e1b, glove: 0x1d1b17, headgear: 'helmet', lens: 0x252c22, stowedNvg: false },
];

const BREACHER_PALETTE: Palette = {
  // Heavy slate-charcoal ballistic armor + dark smoked visor
  uniform: 0x262930,
  pants: 0x1d2026,
  vest: 0x14171d,
  plate: 0x0f1217,
  helmet: 0x191c22,
  mask: 0x0d0e11,
  glove: 0x111214,
  headgear: 'helmet',
  lens: 0x162436,
  stowedNvg: false,
};

const MARKSMAN_PALETTE: Palette = {
  // Olive-drab / arid tan overwatch hood & mantle
  uniform: 0x68614c,
  pants: 0x4c4839,
  vest: 0x454634,
  plate: 0x323426,
  helmet: 0x595742,
  mask: 0x2f2e24,
  glove: 0x25241c,
  headgear: 'helmet',
  lens: 0x2f3b2a,
  stowedNvg: true,
};

interface RpFactionPaletteSet {
  riflemen: Palette[];
  breacher: Palette;
  marksman: Palette;
}

const RP_ARMED_ROBBERS_THEME: RpFactionPaletteSet = {
  // Varied civilian/streetwear/suit looks: hoodies, waxed leather/denim jackets, dark suits + visible neck/wrist tattoos
  riflemen: [
    // Charcoal streetwear hoodie + dark denim + tan heist rig + wrist ink
    { uniform: 0x26282e, pants: 0x232d3d, vest: 0x7c6e4e, plate: 0x524834, helmet: 0x18191d, mask: 0x111215, glove: 0x151518, headgear: 'beanie', lens: 0x7a1c20, stowedNvg: false, patch: 0xc9262a, lensEmissiveIntensity: 0.2, tattoo: 'wrist_ink', uniformRoughness: 0.96, uniformSheen: 0.72 },
    // Waxed brown leather civilian jacket + charcoal jeans + olive duffel vest + tribal sleeve
    { uniform: 0x4a3428, pants: 0x22252b, vest: 0x52583d, plate: 0x393d2b, helmet: 0x1b1c20, mask: 0x101114, glove: 0x1c1715, headgear: 'cap', lens: 0x821e22, stowedNvg: false, patch: 0xb82226, lensEmissiveIntensity: 0.2, tattoo: 'tribal_sleeve', uniformRoughness: 0.66, uniformSheen: 0.42 },
    // Tailored dark charcoal-navy business suit (heist crew) + concealed carrier + syndicate full ink
    { uniform: 0x1c2029, pants: 0x181c24, vest: 0x1e2129, plate: 0x15171d, helmet: 0x16171b, mask: 0x121316, glove: 0x141417, headgear: 'beanie', lens: 0x73191d, stowedNvg: false, patch: 0xd42c30, lensEmissiveIntensity: 0.22, tattoo: 'syndicate_full', uniformRoughness: 0.76, uniformSheen: 0.56 },
    // Crimson/burgundy streetwear bomber + washed denim + tan rig + tribal ink
    { uniform: 0x542126, pants: 0x2a3545, vest: 0x6e6045, plate: 0x473e2c, helmet: 0x1b181b, mask: 0x121013, glove: 0x161416, headgear: 'cap', lens: 0x821e22, stowedNvg: false, patch: 0xd6282e, lensEmissiveIntensity: 0.2, tattoo: 'tribal_sleeve', uniformRoughness: 0.88, uniformSheen: 0.64 },
  ],
  breacher: {
    // Heavy armored heist enforcer: dark moto leather + heavy plate carrier + syndicate full ink
    uniform: 0x1d1f24,
    pants: 0x17181d,
    vest: 0x594d38,
    plate: 0x332d22,
    helmet: 0x16171b,
    mask: 0x0e0f12,
    glove: 0x121316,
    headgear: 'helmet',
    lens: 0x8c1e24,
    stowedNvg: false,
    patch: 0xd6282e,
    lensEmissiveIntensity: 0.24,
    tattoo: 'syndicate_full',
    uniformRoughness: 0.68,
    uniformSheen: 0.44,
  },
  marksman: {
    // Civilian olive/charcoal parka + dark jeans + wrist ink
    uniform: 0x333a32,
    pants: 0x1e232c,
    vest: 0x5e6346,
    plate: 0x424532,
    helmet: 0x1a1c20,
    mask: 0x111215,
    glove: 0x161619,
    headgear: 'beanie',
    lens: 0x7a1d22,
    stowedNvg: false,
    patch: 0xc22529,
    lensEmissiveIntensity: 0.18,
    tattoo: 'wrist_ink',
    uniformRoughness: 0.9,
    uniformSheen: 0.6,
  },
};

const RP_PD_STREET_PATROL_THEME: RpFactionPaletteSet = {
  // Street Patrol: navy/light-blue patrol shirts, dark navy duty trousers, black nylon patrol vest, gold/blue badge
  riflemen: [
    { uniform: 0x2c4b75, pants: 0x141d2e, vest: 0x12161f, plate: 0x0e1119, helmet: 0x162236, mask: 0x0f141e, glove: 0x11141a, headgear: 'cap', lens: 0x2b84ff, stowedNvg: false, patch: 0xd6b038, lensEmissiveIntensity: 0.2, uniformRoughness: 0.86, uniformSheen: 0.5 },
    { uniform: 0x375c8c, pants: 0x162033, vest: 0x141924, plate: 0x0f131c, helmet: 0x18253b, mask: 0x101520, glove: 0x12151c, headgear: 'cap', lens: 0x2980ff, stowedNvg: false, patch: 0x2b84ff, lensEmissiveIntensity: 0.2, uniformRoughness: 0.86, uniformSheen: 0.5 },
  ],
  breacher: {
    // Patrol Sergeant / Tactical Response backup
    uniform: 0x1e3354,
    pants: 0x121b2b,
    vest: 0x0f141f,
    plate: 0x0b0f17,
    helmet: 0x142033,
    mask: 0x0d1118,
    glove: 0x10131a,
    headgear: 'helmet',
    lens: 0x2e88ff,
    stowedNvg: false,
    patch: 0xe0ba42,
    lensEmissiveIntensity: 0.24,
  },
  marksman: {
    uniform: 0x284369,
    pants: 0x141d2e,
    vest: 0x121721,
    plate: 0x0d111a,
    helmet: 0x162236,
    mask: 0x0e131c,
    glove: 0x11141a,
    headgear: 'cap',
    lens: 0x267cf0,
    stowedNvg: false,
    patch: 0xd6b038,
    lensEmissiveIntensity: 0.2,
  },
};

const RP_PD_PRISON_GUARD_THEME: RpFactionPaletteSet = {
  // Dreadport Correctional Officers: charcoal/khaki-tan correctional vests & shirts, dark duty pants, amber/gold badge
  riflemen: [
    { uniform: 0x5c5545, pants: 0x1d2026, vest: 0x23262c, plate: 0x181b20, helmet: 0x1a1d24, mask: 0x121419, glove: 0x15171c, headgear: 'helmet', lens: 0xd99b26, stowedNvg: false, patch: 0xd9a026, lensEmissiveIntensity: 0.22 },
    { uniform: 0x3a3e45, pants: 0x1b1e24, vest: 0x595140, plate: 0x3b3529, helmet: 0x1c2026, mask: 0x111318, glove: 0x14161b, headgear: 'cap', lens: 0xd99b26, stowedNvg: false, patch: 0xe0aa34, lensEmissiveIntensity: 0.22 },
  ],
  breacher: {
    // Heavy Correctional Riot Guard
    uniform: 0x2b2e35,
    pants: 0x181a20,
    vest: 0x1f2229,
    plate: 0x13161b,
    helmet: 0x16191f,
    mask: 0x0e1014,
    glove: 0x111317,
    headgear: 'helmet',
    lens: 0xf59e0b,
    stowedNvg: false,
    patch: 0xe6a82e,
    lensEmissiveIntensity: 0.28,
  },
  marksman: {
    // Watchtower Correctional Sharpshooter
    uniform: 0x524c3e,
    pants: 0x1c1f24,
    vest: 0x25282e,
    plate: 0x191c21,
    helmet: 0x1d2026,
    mask: 0x121418,
    glove: 0x14161b,
    headgear: 'cap',
    lens: 0xd99b26,
    stowedNvg: false,
    patch: 0xd9a026,
    lensEmissiveIntensity: 0.2,
  },
};

const RP_PD_DETECTIVE_THEME: RpFactionPaletteSet = {
  // Plainclothes Detectives: trench coats & tailored dark suits + gold shield badge
  riflemen: [
    { uniform: 0x635949, pants: 0x1e2129, vest: 0x252830, plate: 0x1b1e24, helmet: 0x23252b, mask: 0x16181e, glove: 0x1a191b, headgear: 'cap', lens: 0x4589e6, stowedNvg: false, patch: 0xe8c148, lensEmissiveIntensity: 0.16, uniformRoughness: 0.78, uniformSheen: 0.56 },
    { uniform: 0x2c303a, pants: 0x1a1d24, vest: 0x20232b, plate: 0x16181f, helmet: 0x1d2026, mask: 0x14161c, glove: 0x17181c, headgear: 'cap', lens: 0x4589e6, stowedNvg: false, patch: 0xe8c148, lensEmissiveIntensity: 0.16, uniformRoughness: 0.74, uniformSheen: 0.58 },
  ],
  breacher: {
    // Undercover Vice / Raid Detective with rapid-don carrier
    uniform: 0x3b3834,
    pants: 0x1d2026,
    vest: 0x141821,
    plate: 0x0f121a,
    helmet: 0x1a1e26,
    mask: 0x12141a,
    glove: 0x16171c,
    headgear: 'cap',
    lens: 0x3682e8,
    stowedNvg: false,
    patch: 0xf0ca52,
    lensEmissiveIntensity: 0.2,
    uniformRoughness: 0.76,
    uniformSheen: 0.54,
  },
  marksman: {
    uniform: 0x4d473d,
    pants: 0x1c1f26,
    vest: 0x23262e,
    plate: 0x191c22,
    helmet: 0x202229,
    mask: 0x15171c,
    glove: 0x18181c,
    headgear: 'beanie',
    lens: 0x4589e6,
    stowedNvg: false,
    patch: 0xe8c148,
    lensEmissiveIntensity: 0.16,
    uniformRoughness: 0.8,
    uniformSheen: 0.54,
  },
};

const RP_METRO_SWAT_THEME: RpFactionPaletteSet = {
  // Deep tactical navy uniforms, heavy navy-black ballistic plate carriers, bright LE blue patches & visor trim
  riflemen: [
    { uniform: 0x19253b, pants: 0x131c2e, vest: 0x101622, plate: 0x0c101a, helmet: 0x141e30, mask: 0x0d1118, glove: 0x10131a, headgear: 'helmet', lens: 0x2980ff, stowedNvg: true, patch: 0x2b84ff, lensEmissiveIntensity: 0.26 },
    { uniform: 0x1e2c45, pants: 0x152033, vest: 0x111826, plate: 0x0d121d, helmet: 0x162136, mask: 0x0e121a, glove: 0x11141c, headgear: 'helmet', lens: 0x2478f5, stowedNvg: false, patch: 0x348cff, lensEmissiveIntensity: 0.24 },
  ],
  breacher: {
    uniform: 0x162033,
    pants: 0x101826,
    vest: 0x0d121d,
    plate: 0x090d16,
    helmet: 0x111a2b,
    mask: 0x0b0e14,
    glove: 0x0e1118,
    headgear: 'helmet',
    lens: 0x2e88ff,
    stowedNvg: false,
    patch: 0x3892ff,
    lensEmissiveIntensity: 0.3,
  },
  marksman: {
    uniform: 0x1c2940,
    pants: 0x141e30,
    vest: 0x111724,
    plate: 0x0c111b,
    helmet: 0x152033,
    mask: 0x0d1118,
    glove: 0x10131a,
    headgear: 'helmet',
    lens: 0x267cf0,
    stowedNvg: true,
    patch: 0x2b84ff,
    lensEmissiveIntensity: 0.24,
  },
};

const RP_OPFOR_BREACHERS_THEME: RpFactionPaletteSet = {
  // Crimson-accented charcoal OpFor Breachers (swat_vs_swat vs player blue)
  riflemen: [
    { uniform: 0x26282e, pants: 0x1c1e24, vest: 0x17191f, plate: 0x121419, helmet: 0x1b1d23, mask: 0x0f1014, glove: 0x121317, headgear: 'helmet', lens: 0x8f1d24, stowedNvg: true, patch: 0xc9262e, lensEmissiveIntensity: 0.22 },
    { uniform: 0x2d2f36, pants: 0x212329, vest: 0x1a1c22, plate: 0x13151b, helmet: 0x1f2128, mask: 0x101116, glove: 0x131418, headgear: 'helmet', lens: 0x821a20, stowedNvg: false, patch: 0xbd2229, lensEmissiveIntensity: 0.2 },
  ],
  breacher: {
    uniform: 0x212329,
    pants: 0x181a1f,
    vest: 0x13151a,
    plate: 0x0e1014,
    helmet: 0x17191f,
    mask: 0x0c0d10,
    glove: 0x101115,
    headgear: 'helmet',
    lens: 0x9e2028,
    stowedNvg: false,
    patch: 0xd92b34,
    lensEmissiveIntensity: 0.26,
  },
  marksman: {
    uniform: 0x2a2c33,
    pants: 0x1f2127,
    vest: 0x181a20,
    plate: 0x12141a,
    helmet: 0x1d1f26,
    mask: 0x101115,
    glove: 0x131418,
    headgear: 'helmet',
    lens: 0x851b22,
    stowedNvg: true,
    patch: 0xc4252d,
    lensEmissiveIntensity: 0.2,
  },
};

const RP_SWAT_ALPHA_THEME: RpFactionPaletteSet = {
  // Slate-blue SWAT Alpha (swat_vs_swat vs player red)
  riflemen: [
    { uniform: 0x2c3c52, pants: 0x212d3e, vest: 0x1a2330, plate: 0x131a24, helmet: 0x222f42, mask: 0x121720, glove: 0x151921, headgear: 'helmet', lens: 0x2d74c8, stowedNvg: true, patch: 0x3e8be0, lensEmissiveIntensity: 0.18 },
    { uniform: 0x32455e, pants: 0x253347, vest: 0x1d2838, plate: 0x151d29, helmet: 0x27364c, mask: 0x141922, glove: 0x171b24, headgear: 'helmet', lens: 0x286ab8, stowedNvg: false, patch: 0x4894eb, lensEmissiveIntensity: 0.18 },
  ],
  breacher: {
    uniform: 0x253447,
    pants: 0x1b2636,
    vest: 0x151d29,
    plate: 0x0f151f,
    helmet: 0x1d293b,
    mask: 0x10141c,
    glove: 0x13171f,
    headgear: 'helmet',
    lens: 0x3482db,
    stowedNvg: false,
    patch: 0x4a96ed,
    lensEmissiveIntensity: 0.22,
  },
  marksman: {
    uniform: 0x304157,
    pants: 0x233042,
    vest: 0x1b2533,
    plate: 0x141b26,
    helmet: 0x253347,
    mask: 0x131821,
    glove: 0x161a22,
    headgear: 'helmet',
    lens: 0x2c70bf,
    stowedNvg: true,
    patch: 0x3e8be0,
    lensEmissiveIntensity: 0.18,
  },
};

const RP_OPFOR_MILITIA_THEME: RpFactionPaletteSet = {
  // Dark urban/tan OpFor Militia (soldier_vs_soldier vs player blue)
  riflemen: [
    { uniform: 0x6e5f49, pants: 0x38342f, vest: 0x453e33, plate: 0x302b24, helmet: 0x403b32, mask: 0x24211c, glove: 0x1f1c18, headgear: 'helmet', lens: 0x5c4222, stowedNvg: false, patch: 0xa66e32, lensEmissiveIntensity: 0.12 },
    { uniform: 0x4b453c, pants: 0x2f2d29, vest: 0x5c503e, plate: 0x3d362b, helmet: 0x36322c, mask: 0x211e1a, glove: 0x1d1a16, headgear: 'helmet', lens: 0x523b1e, stowedNvg: false, patch: 0x99622b, lensEmissiveIntensity: 0.12 },
    { uniform: 0x786851, pants: 0x474036, vest: 0x4a4236, plate: 0x332e26, helmet: 0x4d4539, mask: 0x29251f, glove: 0x211e19, headgear: 'helmet', lens: 0x614624, stowedNvg: true, patch: 0xb07535, lensEmissiveIntensity: 0.12 },
  ],
  breacher: {
    uniform: 0x423d35,
    pants: 0x2d2a25,
    vest: 0x3b352c,
    plate: 0x28241e,
    helmet: 0x332f29,
    mask: 0x1d1b17,
    glove: 0x1a1814,
    headgear: 'helmet',
    lens: 0x694a24,
    stowedNvg: false,
    patch: 0xb37432,
    lensEmissiveIntensity: 0.14,
  },
  marksman: {
    uniform: 0x73654f,
    pants: 0x4d463a,
    vest: 0x52493b,
    plate: 0x383228,
    helmet: 0x595041,
    mask: 0x2b2721,
    glove: 0x221f1a,
    headgear: 'helmet',
    lens: 0x573f20,
    stowedNvg: true,
    patch: 0xa36c30,
    lensEmissiveIntensity: 0.12,
  },
};

const RP_RANGER_SQUAD_THEME: RpFactionPaletteSet = {
  // Olive/woodland Ranger Squad (soldier_vs_soldier vs player red)
  riflemen: [
    { uniform: 0x475438, pants: 0x36402c, vest: 0x2f3827, plate: 0x232a1d, helmet: 0x3c4731, mask: 0x1c2118, glove: 0x1a1e16, headgear: 'helmet', lens: 0x29422c, stowedNvg: true, patch: 0x758c4a, lensEmissiveIntensity: 0.12 },
    { uniform: 0x505e3f, pants: 0x3d4731, vest: 0x36402c, plate: 0x283021, helmet: 0x434f36, mask: 0x1f241a, glove: 0x1c2017, headgear: 'helmet', lens: 0x2e4a32, stowedNvg: false, patch: 0x6c8243, lensEmissiveIntensity: 0.12 },
  ],
  breacher: {
    uniform: 0x3d4831,
    pants: 0x2e3725,
    vest: 0x273020,
    plate: 0x1d2418,
    helmet: 0x333d29,
    mask: 0x181c14,
    glove: 0x171b13,
    headgear: 'helmet',
    lens: 0x2b472f,
    stowedNvg: false,
    patch: 0x7c944f,
    lensEmissiveIntensity: 0.14,
  },
  marksman: {
    uniform: 0x4e5b3e,
    pants: 0x3b4530,
    vest: 0x343d2b,
    plate: 0x262d1f,
    helmet: 0x424d35,
    mask: 0x1e2419,
    glove: 0x1c2017,
    headgear: 'helmet',
    lens: 0x2d4a31,
    stowedNvg: true,
    patch: 0x728a48,
    lensEmissiveIntensity: 0.12,
  },
};

const RP_ZOMBIE_HORDE_THEME: RpFactionPaletteSet = {
  // Decayed ashen-grey/bloodstained infected shamblers, sprinters, and heavy riot-gear brutes
  riflemen: [
    { uniform: 0x3a3531, pants: 0x252320, vest: 0x452222, plate: 0x2e1717, helmet: 0x343832, mask: 0x626b5e, glove: 0x543835, headgear: 'beanie', lens: 0xd97724, stowedNvg: false, patch: 0x7d1919, lensEmissiveIntensity: 0.55 },
    { uniform: 0x333830, pants: 0x222522, vest: 0x3d2320, plate: 0x281615, helmet: 0x2d322c, mask: 0x5a6357, glove: 0x4d3431, headgear: 'beanie', lens: 0xe0852a, stowedNvg: false, patch: 0x8a1c1c, lensEmissiveIntensity: 0.55 },
  ],
  breacher: {
    // Sprinter: gaunt blood-drenched charcoal-crimson rags
    uniform: 0x321d1e,
    pants: 0x1e1a1b,
    vest: 0x52181a,
    plate: 0x381214,
    helmet: 0x292323,
    mask: 0x697065,
    glove: 0x611c1c,
    headgear: 'beanie',
    lens: 0xff6b24,
    stowedNvg: false,
    patch: 0x9c1b1b,
    lensEmissiveIntensity: 0.7,
  },
  marksman: {
    // Brute: heavy riot-gear infected
    uniform: 0x262b28,
    pants: 0x1b1f1d,
    vest: 0x1e1717,
    plate: 0x2e1414,
    helmet: 0x202523,
    mask: 0x565f53,
    glove: 0x4d1d1d,
    headgear: 'helmet',
    lens: 0xf59e0b,
    stowedNvg: false,
    patch: 0x911919,
    lensEmissiveIntensity: 0.65,
  },
};

interface ThemeMaterials {
  uniform: THREE.MeshPhysicalMaterial;
  pants: THREE.MeshPhysicalMaterial;
  vest: THREE.MeshPhysicalMaterial;
  plate: THREE.MeshPhysicalMaterial;
  helmet: THREE.MeshStandardMaterial;
  mask: THREE.MeshPhysicalMaterial;
  glove: THREE.MeshPhysicalMaterial;
  patch: THREE.MeshPhysicalMaterial;
  lens: THREE.MeshStandardMaterial;
  skin: THREE.MeshPhysicalMaterial;
  skinInk: THREE.MeshPhysicalMaterial;
  sclera: THREE.MeshStandardMaterial;
  iris: THREE.MeshStandardMaterial;
  origSkinHex: number;
  origIrisHex: number;
}

interface Joint {
  obj: THREE.Object3D;
  ang: THREE.Vector3;
  vel: THREE.Vector3;
  target: THREE.Vector3;
  stiff: number;
}

interface GunRig {
  group: THREE.Group;
  muzzle: THREE.Object3D;
  flash: THREE.Mesh;
  gripR: THREE.Vector3;
  gripL: THREE.Vector3;
  pistol: boolean;
}

interface Enemy {
  id: string;
  index: number;
  archetype: BotArchetype;
  palette: Palette;
  themeMats: ThemeMaterials;
  root: THREE.Group;
  pelvis: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  shoulderL: THREE.Group;
  shoulderR: THREE.Group;
  elbowL: THREE.Group;
  elbowR: THREE.Group;
  hipL: THREE.Group;
  hipR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  ankleL: THREE.Group;
  ankleR: THREE.Group;
  gun: GunRig;
  handR: THREE.Group;
  torsoMesh: THREE.Mesh;
  bareTorsoGroup: THREE.Group;
  prisonStyle: PrisonInmateStyle | null;
  eyelidL: THREE.Mesh;
  eyelidR: THREE.Mesh;
  browL: THREE.Mesh;
  browR: THREE.Mesh;
  materials: THREE.Material[];
  hitboxes: THREE.Mesh[];
  home: THREE.Vector3;
  patrolRoute: THREE.Vector3[];
  patrolIndex: number;
  zone: string;

  // state
  alive: boolean;
  health: number;
  maxHealth: number;
  mode: Mode;
  yaw: number;
  vel: THREE.Vector3;
  knock: THREE.Vector3;
  walkPhase: number; // gait cycle in [0,1)
  svx: number; // smoothed local velocity (right)
  svz: number; // smoothed local velocity (forward)
  gaitW: number;
  recoil: number;
  prevFlash: number;
  lookYaw: number;
  crouch: number;
  crouchTarget: number;
  aimBlend: number;
  flinchT: number;
  flinchDir: THREE.Vector2; // local-space push
  suppressT: number;
  blindTimer: number;
  hasLOS: boolean;
  losTimer: number;
  lostLOSFor: number;
  reactionT: number;
  timeOnTarget: number;
  burstLeft: number;
  shotTimer: number;
  burstPause: number;
  burstsDone: number;
  strafeDir: number;
  strafeT: number;
  lastKnown: THREE.Vector3;
  alertT: number;
  waypoint: THREE.Vector3 | null;
  waypointBuf: THREE.Vector3;
  idleT: number;
  stuckT: number;
  repathT: number;
  repathDir: THREE.Vector3;
  lastPos: THREE.Vector3;
  shoutCd: number;
  flashT: number;
  netFiringT: number;
  respawnTimer: number;
  scanPhase: number;
  // biological micro-behavior & trauma state
  blinkTimer: number;
  blinkPhase: number;
  breathPhase: number;
  lodBreathWave: number;
  lodBreathAmp: number;
  lodShoulderSway: number;
  scanTargetYaw: number;
  scanTargetPitch: number;
  scanHoldT: number;
  scanYaw: number;
  scanPitch: number;
  weightShiftTarget: number;
  weightShiftCur: number;
  weightShiftHoldT: number;
  limpSide: number;
  // network client interpolation state
  netTargetPos: THREE.Vector3;
  netTargetYaw: number;
  netInitialized: boolean;
  netAlerted: boolean;
  // cover
  cover: ColliderBox | null;
  coverPoint: THREE.Vector3;
  coverPhase: CoverPhase;
  coverT: number;
  peeks: number;
  peekSide: number;
  coverCd: number;
  // flank
  flankTarget: THREE.Vector3 | null;
  flankBuf: THREE.Vector3;
  // death
  joints: Joint[];
  deadT: number;
  toppleAng: number;
  toppleVel: number;
  toppleAxis: THREE.Vector3;
  fallDir: THREE.Vector3;
  slide: THREE.Vector3;
  settled: boolean;
  // zombie mode state
  zombieMeleeCd: number;
  zombieGroanCd: number;
  zombieAttackAnimT: number;
  zombieTiltSign: number;
}

// ---------------------------------------------------------------------------
// Scratch objects & LOD constants
// ---------------------------------------------------------------------------
const ANIM_LOD_DIST_SQ = 28 * 28; // >28m: update secondary micro-animations at half-rate
const STEER_OFFSETS = [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9] as const;
const EMPTY_SHOUTS: string[] = [];

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _vShotOrigin = new THREE.Vector3();
const _vFree = new THREE.Vector3();
const _vMeleeDir = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e1 = new THREE.Euler();
const _hintR = new THREE.Vector3(0.55, -1, -0.35);
const _hintL = new THREE.Vector3(-0.6, -1, -0.25);
const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);

function smoothstep(e0: number, e1: number, v: number): number {
  const t = clamp((v - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Per-archetype gait character (multipliers). */
const GAIT: Record<BotArchetype, { stride: number; bob: number; sway: number; lean: number }> = {
  rifleman: { stride: 1, bob: 1, sway: 1, lean: 1 },
  breacher: { stride: 0.92, bob: 1.35, sway: 1.25, lean: 1.5 }, // heavy, driving forward
  marksman: { stride: 0.9, bob: 0.7, sway: 0.7, lean: 0.6 }, // measured, quiet
};

const _lq1 = new THREE.Quaternion();
const _lq2 = new THREE.Quaternion();
const _lT = new THREE.Vector3();
const _lAx = new THREE.Vector3();
const _lD = new THREE.Vector3();
const L_FWD = new THREE.Vector3(0, 0, 1);
const L_X = new THREE.Vector3(1, 0, 0);

/** Two-bone leg IK in hip space (character faces +Z; knee bends forward). Boot stays flat. */
function solveEnemyLeg(
  hip: THREE.Object3D,
  knee: THREE.Object3D,
  ankle: THREE.Object3D,
  tx: number,
  ty: number,
  tz: number,
  toePitch: number
): void {
  _lT.set(tx, ty, tz);
  const d = clamp(_lT.length(), 0.2, (L_THIGH + L_SHIN) * 0.998);
  _lT.normalize();
  const flex = Math.PI - Math.acos(clamp((L_THIGH * L_THIGH + L_SHIN * L_SHIN - d * d) / (2 * L_THIGH * L_SHIN), -1, 1));
  const alpha = Math.acos(clamp((L_THIGH * L_THIGH + d * d - L_SHIN * L_SHIN) / (2 * L_THIGH * d), -1, 1));
  _lAx.crossVectors(_lT, L_FWD);
  if (_lAx.lengthSq() < 1e-6) _lAx.copy(L_X);
  else _lAx.normalize();
  _lq1.setFromAxisAngle(_lAx, alpha);
  _lD.copy(_lT).applyQuaternion(_lq1);
  hip.quaternion.setFromUnitVectors(DOWN, _lD);
  knee.rotation.set(flex, 0, 0);
  _lq2.copy(hip.quaternion).multiply(knee.quaternion).invert();
  _lq1.setFromAxisAngle(L_X, toePitch);
  ankle.quaternion.copy(_lq2).multiply(_lq1);
}

function clamp(v: number, a: number, b: number): number {
  return v < a ? a : v > b ? b : v;
}
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
function damp(cur: number, target: number, rate: number, dt: number): number {
  return lerp(cur, target, 1 - Math.exp(-rate * dt));
}
function angDiff(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function rand(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

/** Two-bone IK in the parent space of `shoulder`. Elbow bends toward `hint`. */
function solveArm(
  shoulder: THREE.Object3D,
  elbow: THREE.Object3D,
  S: THREE.Vector3,
  T: THREE.Vector3,
  hint: THREE.Vector3
): void {
  const d = _v1.copy(T).sub(S);
  const len = Math.max(d.length(), 1e-4);
  const u = d.multiplyScalar(1 / len);
  const dc = clamp(len, Math.abs(L_UARM - L_FARM) + 0.03, L_UARM + L_FARM - 0.01);
  const a = (L_UARM * L_UARM - L_FARM * L_FARM + dc * dc) / (2 * dc);
  const h = Math.sqrt(Math.max(0, L_UARM * L_UARM - a * a));
  const perp = _v2.copy(hint).addScaledVector(u, -hint.dot(u));
  if (perp.lengthSq() < 1e-6) perp.set(0, -1, 0);
  perp.normalize();
  const E = _v3.copy(S).addScaledVector(u, a).addScaledVector(perp, h);
  const wrist = _v4.copy(S).addScaledVector(u, dc);
  const q1 = _q1.setFromUnitVectors(DOWN, _v2.copy(E).sub(S).normalize());
  shoulder.quaternion.copy(q1);
  const q2 = _q2.setFromUnitVectors(DOWN, _v1.copy(wrist).sub(E).normalize());
  elbow.quaternion.copy(q1.invert().multiply(q2));
}

// ---------------------------------------------------------------------------
// Procedural tactical fabric, cordura & ballistic composite PBR textures
// ---------------------------------------------------------------------------
interface TacticalTextures {
  ripstopMap: THREE.CanvasTexture | null;
  ripstopNormal: THREE.CanvasTexture | null;
  ripstopRough: THREE.CanvasTexture | null;
  corduraMap: THREE.CanvasTexture | null;
  corduraNormal: THREE.CanvasTexture | null;
  corduraRough: THREE.CanvasTexture | null;
  helmetNormal: THREE.CanvasTexture | null;
  helmetRough: THREE.CanvasTexture | null;
  gearNormal: THREE.CanvasTexture | null;
  gearRough: THREE.CanvasTexture | null;
  skinMap: THREE.CanvasTexture | null;
  skinTattooMaps: Record<TattooStyleId, THREE.CanvasTexture | null>;
  skinNormal: THREE.CanvasTexture | null;
  skinRough: THREE.CanvasTexture | null;
  dispose: () => void;
}

function createTacticalTextures(): TacticalTextures {
  if (typeof document === 'undefined') {
    return {
      ripstopMap: null,
      ripstopNormal: null,
      ripstopRough: null,
      corduraMap: null,
      corduraNormal: null,
      corduraRough: null,
      helmetNormal: null,
      helmetRough: null,
      gearNormal: null,
      gearRough: null,
      skinMap: null,
      skinTattooMaps: {
        none: null,
        wrist_ink: null,
        tribal_sleeve: null,
        syndicate_full: null,
      },
      skinNormal: null,
      skinRough: null,
      dispose: () => {},
    };
  }

  let seed = 0x51a7c3;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const makeTex = (
    canvas: HTMLCanvasElement,
    repeatX: number,
    repeatY: number,
    isColor: boolean
  ): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 8;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  /** Tileable 3x3 Scharr heightfield -> OpenGL tangent-space normalMap */
  const heightToNormal = (
    heightCanvas: HTMLCanvasElement,
    strength: number,
    repeatX: number,
    repeatY: number
  ): THREE.CanvasTexture => {
    const w = heightCanvas.width;
    const h = heightCanvas.height;
    const src = heightCanvas.getContext('2d')!.getImageData(0, 0, w, h).data;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const outCtx = out.getContext('2d')!;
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
        const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
        const idx = (y0 + x) << 2;
        dst[idx] = Math.max(0, Math.min(255, ((nx * inv * 0.5 + 0.5) * 255 + 0.5) | 0));
        dst[idx + 1] = Math.max(0, Math.min(255, ((ny * inv * 0.5 + 0.5) * 255 + 0.5) | 0));
        dst[idx + 2] = Math.max(0, Math.min(255, ((nz * inv * 0.5 + 0.5) * 255 + 0.5) | 0));
        dst[idx + 3] = 255;
      }
    }
    outCtx.putImageData(outImg, 0, 0);
    return makeTex(out, repeatX, repeatY, false);
  };

  // 1. Ripstop tactical combat cloth (512x512 albedo + height->normal + roughness)
  const RS = 512;
  const rsColC = document.createElement('canvas');
  rsColC.width = RS;
  rsColC.height = RS;
  const rsCtx = rsColC.getContext('2d')!;
  rsCtx.fillStyle = '#cfd1cc';
  rsCtx.fillRect(0, 0, RS, RS);

  // Soft seamless organic tactical camo blotches
  const tones = ['#aeb1aa', '#bec1b9', '#999c95', '#dde0d9', '#8c9088'];
  for (let i = 0; i < 64; i++) {
    const cx = rnd() * RS;
    const cy = rnd() * RS;
    const rx = 24 + rnd() * 68;
    const ry = 16 + rnd() * 44;
    const rot = rnd() * Math.PI;
    rsCtx.fillStyle = tones[i % tones.length];
    rsCtx.globalAlpha = 0.22 + rnd() * 0.2;
    for (let ox = -RS; ox <= RS; ox += RS) {
      for (let oy = -RS; oy <= RS; oy += RS) {
        if (cx + ox + rx < 0 || cx + ox - rx > RS || cy + oy + ry < 0 || cy + oy - ry > RS) continue;
        rsCtx.save();
        rsCtx.translate(cx + ox, cy + oy);
        rsCtx.rotate(rot);
        rsCtx.beginPath();
        rsCtx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        rsCtx.fill();
        rsCtx.restore();
      }
    }
  }
  rsCtx.globalAlpha = 1;

  // Fine ripstop reinforcement grid + micro-weave grain
  const rsStep = 12;
  rsCtx.fillStyle = 'rgba(0,0,0,0.09)';
  for (let p = 0; p < RS; p += rsStep) {
    rsCtx.fillRect(p, 0, 1, RS);
    rsCtx.fillRect(0, p, RS, 1);
  }
  rsCtx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let p = 1; p < RS; p += rsStep) {
    rsCtx.fillRect(p, 0, 1, RS);
    rsCtx.fillRect(0, p, RS, 1);
  }
  for (let i = 0; i < 5500; i++) {
    const x = (rnd() * RS) | 0;
    const y = (rnd() * RS) | 0;
    rsCtx.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.055)';
    rsCtx.fillRect(x, y, 2, 1);
  }

  // Ripstop heightfield & roughness (512x512)
  const rsHeightC = document.createElement('canvas');
  rsHeightC.width = RS;
  rsHeightC.height = RS;
  const rhCtx = rsHeightC.getContext('2d')!;
  rhCtx.fillStyle = '#808080';
  rhCtx.fillRect(0, 0, RS, RS);

  const rsRoughC = document.createElement('canvas');
  rsRoughC.width = RS;
  rsRoughC.height = RS;
  const rrCtx = rsRoughC.getContext('2d')!;
  rrCtx.fillStyle = '#e8e8e8'; // ~0.91 matte fabric
  rrCtx.fillRect(0, 0, RS, RS);

  // Subtle cloth fold shading in height & roughness
  for (let i = 0; i < 18; i++) {
    const x = rnd() * RS;
    const y = rnd() * RS;
    const dx = (rnd() - 0.5) * 160;
    const dy = 60 + rnd() * 110;
    const g = rhCtx.createLinearGradient(x, y, x + dx, y + dy);
    g.addColorStop(0, 'rgba(128,128,128,0)');
    g.addColorStop(0.5, i % 2 === 0 ? 'rgba(178,178,178,0.22)' : 'rgba(78,78,78,0.22)');
    g.addColorStop(1, 'rgba(128,128,128,0)');
    rhCtx.fillStyle = g;
    rhCtx.fillRect(0, 0, RS, RS);

    const rg = rrCtx.createLinearGradient(x, y, x + dx, y + dy);
    rg.addColorStop(0, 'rgba(232,232,232,0)');
    rg.addColorStop(0.5, 'rgba(205,205,205,0.24)');
    rg.addColorStop(1, 'rgba(232,232,232,0)');
    rrCtx.fillStyle = rg;
    rrCtx.fillRect(0, 0, RS, RS);
  }

  // Fine diagonal twill weave + raised ripstop reinforcement threads
  rhCtx.fillStyle = 'rgba(255,255,255,0.14)';
  for (let y = 0; y < RS; y += 3) {
    rhCtx.fillRect(0, y, RS, 1);
  }
  rhCtx.fillStyle = 'rgba(0,0,0,0.10)';
  for (let x = 0; x < RS; x += 3) {
    rhCtx.fillRect(x, 0, 1, RS);
  }
  rhCtx.fillStyle = 'rgba(255,255,255,0.34)';
  rrCtx.fillStyle = 'rgba(195,195,195,0.35)';
  for (let p = 0; p < RS; p += rsStep) {
    rhCtx.fillRect(p, 0, 2, RS);
    rhCtx.fillRect(0, p, RS, 2);
    rrCtx.fillRect(p, 0, 2, RS);
    rrCtx.fillRect(0, p, RS, 2);
  }
  rhCtx.fillStyle = 'rgba(0,0,0,0.24)';
  for (let p = rsStep - 1; p < RS; p += rsStep) {
    rhCtx.fillRect(p, 0, 1, RS);
    rhCtx.fillRect(0, p, RS, 1);
  }

  // Double-needle stitched panel seams & pocket welt outlines (albedo + height + roughness)
  const drawStitchedSeam = (x0: number, y0: number, x1: number, y1: number, horiz: boolean) => {
    rsCtx.strokeStyle = 'rgba(0,0,0,0.22)';
    rsCtx.lineWidth = 2.0;
    rsCtx.beginPath();
    rsCtx.moveTo(x0, y0);
    rsCtx.lineTo(x1, y1);
    rsCtx.stroke();

    rhCtx.strokeStyle = 'rgba(42,42,42,0.55)';
    rhCtx.lineWidth = 2.5;
    rhCtx.beginPath();
    rhCtx.moveTo(x0, y0);
    rhCtx.lineTo(x1, y1);
    rhCtx.stroke();

    // Raised seam allowance ridges + twin dashed top-stitching
    const ox = horiz ? 0 : 4;
    const oy = horiz ? 4 : 0;
    rhCtx.strokeStyle = 'rgba(218,218,218,0.34)';
    rhCtx.lineWidth = 1.6;
    for (const sgn of [-1, 1]) {
      rhCtx.beginPath();
      rhCtx.moveTo(x0 + ox * sgn, y0 + oy * sgn);
      rhCtx.lineTo(x1 + ox * sgn, y1 + oy * sgn);
      rhCtx.stroke();
    }

    rsCtx.save();
    rhCtx.save();
    rrCtx.save();
    rsCtx.setLineDash([4, 4]);
    rhCtx.setLineDash([4, 4]);
    rrCtx.setLineDash([4, 4]);
    rsCtx.strokeStyle = 'rgba(240,242,235,0.16)';
    rhCtx.strokeStyle = 'rgba(242,242,242,0.45)';
    rrCtx.strokeStyle = 'rgba(185,185,185,0.42)';
    rsCtx.lineWidth = 1.0;
    rhCtx.lineWidth = 1.2;
    rrCtx.lineWidth = 1.2;
    for (const sgn of [-1, 1]) {
      for (const ctx of [rsCtx, rhCtx, rrCtx]) {
        ctx.beginPath();
        ctx.moveTo(x0 + ox * sgn, y0 + oy * sgn);
        ctx.lineTo(x1 + ox * sgn, y1 + oy * sgn);
        ctx.stroke();
      }
    }
    rsCtx.restore();
    rhCtx.restore();
    rrCtx.restore();
  };

  drawStitchedSeam(0, RS * 0.25, RS, RS * 0.25, true);
  drawStitchedSeam(0, RS * 0.75, RS, RS * 0.75, true);
  drawStitchedSeam(RS * 0.5, 0, RS * 0.5, RS, false);

  // Reinforced knee/elbow/pocket Cordura weave patch zones
  for (const [px, py, pw, ph] of [
    [RS * 0.08, RS * 0.34, RS * 0.34, RS * 0.30],
    [RS * 0.58, RS * 0.34, RS * 0.34, RS * 0.30],
  ]) {
    rsCtx.fillStyle = 'rgba(0,0,0,0.065)';
    rsCtx.fillRect(px, py, pw, ph);
    rrCtx.fillStyle = 'rgba(202,202,202,0.28)';
    rrCtx.fillRect(px, py, pw, ph);
    rhCtx.fillStyle = 'rgba(176,176,176,0.22)';
    for (let y = py; y < py + ph; y += 6) {
      rhCtx.fillRect(px, y, pw, 2);
    }
    drawStitchedSeam(px, py, px + pw, py, true);
    drawStitchedSeam(px, py + ph, px + pw, py + ph, true);
  }

  // Subtle lower cuff/hem grime gradient at bottom edge of fabric tile
  const hemGrad = rsCtx.createLinearGradient(0, RS * 0.84, 0, RS);
  hemGrad.addColorStop(0, 'rgba(32,28,24,0)');
  hemGrad.addColorStop(1, 'rgba(32,28,24,0.16)');
  rsCtx.fillStyle = hemGrad;
  rsCtx.fillRect(0, RS * 0.84, RS, RS * 0.16);

  const hemRoughGrad = rrCtx.createLinearGradient(0, RS * 0.84, 0, RS);
  hemRoughGrad.addColorStop(0, 'rgba(180,180,180,0)');
  hemRoughGrad.addColorStop(1, 'rgba(165,165,165,0.25)');
  rrCtx.fillStyle = hemRoughGrad;
  rrCtx.fillRect(0, RS * 0.84, RS, RS * 0.16);

  // 2. Cordura 1000D ballistic nylon (256x256 albedo + height->normal + roughness)
  const CS = 256;
  const cordColC = document.createElement('canvas');
  cordColC.width = CS;
  cordColC.height = CS;
  const ccCtx = cordColC.getContext('2d')!;
  ccCtx.fillStyle = '#c8c8c6';
  ccCtx.fillRect(0, 0, CS, CS);

  const cordHeightC = document.createElement('canvas');
  cordHeightC.width = CS;
  cordHeightC.height = CS;
  const chCtx = cordHeightC.getContext('2d')!;
  chCtx.fillStyle = '#787878';
  chCtx.fillRect(0, 0, CS, CS);

  const cordRoughC = document.createElement('canvas');
  cordRoughC.width = CS;
  cordRoughC.height = CS;
  const crCtx = cordRoughC.getContext('2d')!;
  crCtx.fillStyle = '#dcdcdc'; // ~0.86 ballistic nylon
  crCtx.fillRect(0, 0, CS, CS);

  // Coarse Cordura 1000D basket-weave + horizontal MOLLE PALS webbing stripes
  for (let y = 0; y < CS; y += 4) {
    const isMolleBand = (y % 64) < 28;
    if (isMolleBand) {
      ccCtx.fillStyle = 'rgba(0,0,0,0.06)';
      ccCtx.fillRect(0, y, CS, 4);
      chCtx.fillStyle = 'rgba(218,218,218,0.32)';
      chCtx.fillRect(0, y, CS, 3);
      crCtx.fillStyle = 'rgba(188,188,188,0.35)';
      crCtx.fillRect(0, y, CS, 4);
    }
    for (let x = 0; x < CS; x += 4) {
      const alt = ((x + y) >> 2) & 1;
      ccCtx.fillStyle = alt ? 'rgba(255,255,255,0.065)' : 'rgba(0,0,0,0.085)';
      ccCtx.fillRect(x, y, 3, 2);
      chCtx.fillStyle = alt ? 'rgba(232,232,232,0.32)' : 'rgba(38,38,38,0.28)';
      chCtx.fillRect(x, y, 3, 2);
    }
  }
  // Vertical bar-tack stitches across MOLLE bands
  ccCtx.fillStyle = 'rgba(0,0,0,0.18)';
  chCtx.fillStyle = 'rgba(255,255,255,0.42)';
  crCtx.fillStyle = '#c8c8c8';
  for (let y = 0; y < CS; y += 64) {
    for (let x = 0; x < CS; x += 48) {
      ccCtx.fillRect(x, y, 3, 28);
      chCtx.fillRect(x, y, 3, 28);
      crCtx.fillRect(x, y, 3, 28);
    }
  }

  // 3. Ballistic helmet matte stipple composite (256x256 height->normal + roughness)
  const HS = 256;
  const helmHeightC = document.createElement('canvas');
  helmHeightC.width = HS;
  helmHeightC.height = HS;
  const hhCtx = helmHeightC.getContext('2d')!;
  hhCtx.fillStyle = '#808080';
  hhCtx.fillRect(0, 0, HS, HS);

  const helmRoughC = document.createElement('canvas');
  helmRoughC.width = HS;
  helmRoughC.height = HS;
  const hrCtx = helmRoughC.getContext('2d')!;
  hrCtx.fillStyle = '#bababa'; // ~0.73 matte Kevlar coating
  hrCtx.fillRect(0, 0, HS, HS);

  // Fine sand-blasted composite stipple grain
  for (let i = 0; i < 9500; i++) {
    const x = (rnd() * HS) | 0;
    const y = (rnd() * HS) | 0;
    const v = 88 + ((rnd() * 82) | 0);
    hhCtx.fillStyle = `rgb(${v},${v},${v})`;
    hhCtx.fillRect(x, y, 2, 2);
  }
  // Subtle matte handling scuffs on helmet shell
  for (let i = 0; i < 28; i++) {
    const sx = rnd() * HS;
    const sy = rnd() * HS;
    const len = 10 + rnd() * 28;
    const ang = rnd() * Math.PI * 2;
    hrCtx.strokeStyle = 'rgba(145,145,145,0.45)';
    hrCtx.lineWidth = 1.5 + rnd() * 2;
    hrCtx.beginPath();
    hrCtx.moveTo(sx, sy);
    hrCtx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    hrCtx.stroke();
  }

  // 4. Anodized / polymer tactical hardware micro-detail (256x256)
  const gearHeightC = document.createElement('canvas');
  gearHeightC.width = HS;
  gearHeightC.height = HS;
  const ghCtx = gearHeightC.getContext('2d')!;
  ghCtx.fillStyle = '#808080';
  ghCtx.fillRect(0, 0, HS, HS);

  const gearRoughC = document.createElement('canvas');
  gearRoughC.width = HS;
  gearRoughC.height = HS;
  const grCtx = gearRoughC.getContext('2d')!;
  grCtx.fillStyle = '#9a9a9a';
  grCtx.fillRect(0, 0, HS, HS);

  for (let i = 0; i < 4200; i++) {
    const x = (rnd() * HS) | 0;
    const y = (rnd() * HS) | 0;
    const v = 105 + ((rnd() * 46) | 0);
    ghCtx.fillStyle = `rgb(${v},${v},${v})`;
    ghCtx.fillRect(x, y, 2, 1);
  }
  for (let i = 0; i < 36; i++) {
    const sx = rnd() * HS;
    const sy = rnd() * HS;
    const len = 8 + rnd() * 26;
    const ang = (rnd() - 0.5) * 0.6;
    grCtx.strokeStyle = 'rgba(90,90,90,0.48)';
    grCtx.lineWidth = 1.2;
    grCtx.beginPath();
    grCtx.moveTo(sx, sy);
    grCtx.lineTo(sx + Math.cos(ang) * len, sy + Math.sin(ang) * len);
    grCtx.stroke();
  }

  // 5. Biological human skin (512x512 anatomical dermal albedo + fine pores Scharr normal + T-zone oil roughness)
  const SS = 512;
  const skinColC = document.createElement('canvas');
  skinColC.width = SS;
  skinColC.height = SS;
  const scCtx = skinColC.getContext('2d')!;
  scCtx.fillStyle = '#e5ccb8';
  scCtx.fillRect(0, 0, SS, SS);

  // Anatomical facial/dermal tonal bands (subtle brow warmth, cheekbone vascular flush, faint under-eye & jawline shadow)
  const browWarm = scCtx.createLinearGradient(0, 0, 0, SS * 0.34);
  browWarm.addColorStop(0, 'rgba(196, 134, 108, 0.14)');
  browWarm.addColorStop(1, 'rgba(229, 204, 184, 0)');
  scCtx.fillStyle = browWarm;
  scCtx.fillRect(0, 0, SS, SS * 0.34);

  // Subtle under-eye cool-violet/vascular undertone band
  const underEye = scCtx.createLinearGradient(0, SS * 0.36, 0, SS * 0.52);
  underEye.addColorStop(0, 'rgba(148, 122, 128, 0)');
  underEye.addColorStop(0.5, 'rgba(142, 114, 122, 0.11)');
  underEye.addColorStop(1, 'rgba(148, 122, 128, 0)');
  scCtx.fillStyle = underEye;
  scCtx.fillRect(0, SS * 0.36, SS, SS * 0.16);

  // Subtle cheekbone / nose-bridge capillary flush
  for (const [cx, cy, rx, ry] of [
    [SS * 0.28, SS * 0.52, SS * 0.18, SS * 0.11],
    [SS * 0.72, SS * 0.52, SS * 0.18, SS * 0.11],
    [SS * 0.50, SS * 0.48, SS * 0.11, SS * 0.16],
  ]) {
    const cg = scCtx.createRadialGradient(cx, cy, 4, cx, cy, Math.max(rx, ry));
    cg.addColorStop(0, 'rgba(212, 120, 102, 0.16)');
    cg.addColorStop(1, 'rgba(212, 120, 102, 0)');
    scCtx.fillStyle = cg;
    scCtx.beginPath();
    scCtx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    scCtx.fill();
  }

  // Subtle jawline & lower-face faint stubble tone
  const jawGrad = scCtx.createLinearGradient(0, SS * 0.68, 0, SS);
  jawGrad.addColorStop(0, 'rgba(92, 74, 66, 0)');
  jawGrad.addColorStop(1, 'rgba(84, 68, 60, 0.15)');
  scCtx.fillStyle = jawGrad;
  scCtx.fillRect(0, SS * 0.68, SS, SS * 0.32);

  // Organic subsurface capillary blush & natural vascular mottling
  for (let i = 0; i < 64; i++) {
    const cx = rnd() * SS;
    const cy = rnd() * SS;
    const rx = 28 + rnd() * 76;
    const ry = 22 + rnd() * 58;
    const warm = i % 3 !== 0;
    const g = scCtx.createRadialGradient(cx, cy, 3, cx, cy, Math.max(rx, ry));
    g.addColorStop(0, warm ? 'rgba(208, 134, 114, 0.14)' : 'rgba(178, 144, 124, 0.12)');
    g.addColorStop(1, 'rgba(229, 204, 184, 0)');
    scCtx.fillStyle = g;
    scCtx.beginPath();
    scCtx.ellipse(cx, cy, rx, ry, rnd() * Math.PI, 0, Math.PI * 2);
    scCtx.fill();
  }
  // Fine dermal pigment, micro-pore mottling & faint lower-jaw stubble follicles
  for (let i = 0; i < 11000; i++) {
    const x = (rnd() * SS) | 0;
    const y = (rnd() * SS) | 0;
    if (y > SS * 0.72 && rnd() < 0.28) {
      scCtx.fillStyle = 'rgba(66, 52, 46, 0.14)';
      scCtx.fillRect(x, y, 1.5, 2);
    } else {
      scCtx.fillStyle = rnd() > 0.45 ? 'rgba(145, 92, 74, 0.085)' : 'rgba(255, 232, 214, 0.075)';
      scCtx.fillRect(x, y, 2, 2);
    }
  }

  const skinHeightC = document.createElement('canvas');
  skinHeightC.width = SS;
  skinHeightC.height = SS;
  const shCtx = skinHeightC.getContext('2d')!;
  shCtx.fillStyle = '#808080';
  shCtx.fillRect(0, 0, SS, SS);

  const skinRoughC = document.createElement('canvas');
  skinRoughC.width = SS;
  skinRoughC.height = SS;
  const srCtx = skinRoughC.getContext('2d')!;
  srCtx.fillStyle = '#a6a6a6'; // ~0.65 natural skin roughness
  srCtx.fillRect(0, 0, SS, SS);

  // Subtle natural skin oil sheen zones (brow/nose-bridge/cheekbones slightly smoother)
  for (const [cx, cy, rad] of [
    [SS * 0.5, SS * 0.24, SS * 0.24],
    [SS * 0.5, SS * 0.48, SS * 0.14],
    [SS * 0.28, SS * 0.52, SS * 0.15],
    [SS * 0.72, SS * 0.52, SS * 0.15],
  ]) {
    const tg = srCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    tg.addColorStop(0, 'rgba(116,116,116,0.34)');
    tg.addColorStop(1, 'rgba(166,166,166,0)');
    srCtx.fillStyle = tg;
    srCtx.beginPath();
    srCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    srCtx.fill();
  }
  for (let i = 0; i < 36; i++) {
    const cx = rnd() * SS;
    const cy = rnd() * SS;
    const rad = 24 + rnd() * 58;
    const g = srCtx.createRadialGradient(cx, cy, 3, cx, cy, rad);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(128,128,128,0.30)' : 'rgba(188,188,188,0.26)');
    g.addColorStop(1, 'rgba(166,166,166,0)');
    srCtx.fillStyle = g;
    srCtx.beginPath();
    srCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    srCtx.fill();
  }
  // Micro dermal pores & fine anatomical skin creases (512x512 detail)
  for (let i = 0; i < 16000; i++) {
    const x = (rnd() * SS) | 0;
    const y = (rnd() * SS) | 0;
    const v = rnd() > 0.35 ? 114 + ((rnd() * 32) | 0) : 78 + ((rnd() * 26) | 0);
    shCtx.fillStyle = `rgb(${v},${v},${v})`;
    shCtx.fillRect(x, y, 2, 2);
  }
  for (let i = 0; i < 32; i++) {
    const x = rnd() * SS;
    const y = rnd() * SS;
    shCtx.strokeStyle = 'rgba(88,88,88,0.22)';
    shCtx.lineWidth = 1.4;
    shCtx.beginPath();
    shCtx.moveTo(x, y);
    shCtx.quadraticCurveTo(x + (rnd() - 0.5) * 64, y + 12, x + (rnd() - 0.5) * 112, y + (rnd() - 0.5) * 28);
    shCtx.stroke();
  }

  const ripstopMap = makeTex(rsColC, 2.2, 2.2, true);
  const ripstopNormal = heightToNormal(rsHeightC, 2.2, 2.2, 2.2);
  const ripstopRough = makeTex(rsRoughC, 2.2, 2.2, false);
  const corduraMap = makeTex(cordColC, 2.0, 2.0, true);
  const corduraNormal = heightToNormal(cordHeightC, 2.6, 2.0, 2.0);
  const corduraRough = makeTex(cordRoughC, 2.0, 2.0, false);
  const helmetNormal = heightToNormal(helmHeightC, 1.5, 3.0, 3.0);
  const helmetRough = makeTex(helmRoughC, 3.0, 3.0, false);
  const gearNormal = heightToNormal(gearHeightC, 1.2, 2.5, 2.5);
  const gearRough = makeTex(gearRoughC, 2.5, 2.5, false);
  const skinMap = makeTex(skinColC, 1.6, 1.6, true);
  const skinNormal = heightToNormal(skinHeightC, 0.95, 2.0, 2.0);
  const skinRough = makeTex(skinRoughC, 1.6, 1.6, false);

  const makeTattooSkinTex = (style: Exclude<TattooStyleId, 'none'>): THREE.CanvasTexture => {
    const tc = document.createElement('canvas');
    tc.width = SS;
    tc.height = SS;
    const tctx = tc.getContext('2d')!;
    tctx.drawImage(skinColC, 0, 0);

    const k = SS / 256;
    const inkMain = 'rgba(18, 24, 30, 0.84)';
    const inkSoft = 'rgba(24, 34, 42, 0.42)';
    const inkFine = 'rgba(14, 19, 24, 0.72)';

    if (style === 'wrist_ink') {
      // Crisp blackwork double bands & geometric chevrons for wrist/neck
      for (const by of [SS * 0.3, SS * 0.7]) {
        tctx.fillStyle = inkSoft;
        tctx.fillRect(0, by - 7 * k, SS, 14 * k);
        tctx.fillStyle = inkMain;
        tctx.fillRect(0, by - 4 * k, SS, 3.5 * k);
        tctx.fillRect(0, by + 2.5 * k, SS, 2.2 * k);
        tctx.strokeStyle = inkFine;
        tctx.lineWidth = 1.6 * k;
        tctx.beginPath();
        for (let x = 0; x <= SS; x += 16 * k) {
          tctx.moveTo(x, by - 9 * k);
          tctx.lineTo(x + 8 * k, by - 16 * k);
          tctx.lineTo(x + 16 * k, by - 9 * k);
        }
        tctx.stroke();
      }
    } else if (style === 'tribal_sleeve') {
      // Bold sweeping blackwork tribal bands
      tctx.fillStyle = inkSoft;
      tctx.fillRect(0, SS * 0.14, SS, SS * 0.72);
      for (let row = 0; row < 4; row++) {
        const yBase = SS * (0.16 + row * 0.22);
        tctx.fillStyle = inkMain;
        for (let x = 0; x < SS; x += 32 * k) {
          tctx.beginPath();
          tctx.moveTo(x, yBase);
          tctx.quadraticCurveTo(x + 11 * k, yBase - 14 * k, x + 26 * k, yBase - 5 * k);
          tctx.quadraticCurveTo(x + 16 * k, yBase + 3 * k, x + 32 * k, yBase + 10 * k);
          tctx.quadraticCurveTo(x + 13 * k, yBase + 13 * k, x, yBase);
          tctx.closePath();
          tctx.fill();
        }
        tctx.fillStyle = inkFine;
        for (let x = 0; x < SS; x += 12 * k) {
          tctx.beginPath();
          tctx.moveTo(x, yBase + 13 * k);
          tctx.lineTo(x + 6 * k, yBase + 20 * k);
          tctx.lineTo(x + 12 * k, yBase + 13 * k);
          tctx.closePath();
          tctx.fill();
        }
      }
    } else {
      // syndicate_full: dense irezumi wind-bars, scales & crimson lotus accents
      tctx.fillStyle = 'rgba(18, 24, 30, 0.56)';
      tctx.fillRect(0, 0, SS, SS);
      tctx.strokeStyle = inkMain;
      tctx.lineWidth = 5 * k;
      for (let i = -2; i < 10; i++) {
        const y = (i / 8) * SS;
        tctx.beginPath();
        tctx.moveTo(0, y);
        tctx.bezierCurveTo(SS * 0.33, y - 20 * k, SS * 0.66, y + 20 * k, SS, y);
        tctx.stroke();
      }
      tctx.strokeStyle = 'rgba(12, 16, 20, 0.86)';
      tctx.lineWidth = 1.4 * k;
      const step = 14 * k;
      for (let row = 0; row < SS / step + 2; row++) {
        const off = (row % 2) * (step * 0.5);
        for (let col = -1; col < SS / step + 2; col++) {
          tctx.beginPath();
          tctx.arc(col * step + off, row * (step * 0.78), step * 0.52, 0.12 * Math.PI, 0.88 * Math.PI);
          tctx.stroke();
        }
      }
      tctx.fillStyle = 'rgba(136, 28, 32, 0.68)';
      for (const [cx, cy] of [
        [SS * 0.3, SS * 0.34],
        [SS * 0.72, SS * 0.68],
      ]) {
        tctx.beginPath();
        tctx.arc(cx, cy, 12 * k, 0, Math.PI * 2);
        tctx.fill();
      }
    }
    return makeTex(tc, 1.6, 1.6, true);
  };

  const skinTattooWrist = makeTattooSkinTex('wrist_ink');
  const skinTattooTribal = makeTattooSkinTex('tribal_sleeve');
  const skinTattooSyndicate = makeTattooSkinTex('syndicate_full');
  const skinTattooMaps: Record<TattooStyleId, THREE.CanvasTexture | null> = {
    none: skinMap,
    wrist_ink: skinTattooWrist,
    tribal_sleeve: skinTattooTribal,
    syndicate_full: skinTattooSyndicate,
  };

  return {
    ripstopMap,
    ripstopNormal,
    ripstopRough,
    corduraMap,
    corduraNormal,
    corduraRough,
    helmetNormal,
    helmetRough,
    gearNormal,
    gearRough,
    skinMap,
    skinTattooMaps,
    skinNormal,
    skinRough,
    dispose: () => {
      ripstopMap.dispose();
      ripstopNormal.dispose();
      ripstopRough.dispose();
      corduraMap.dispose();
      corduraNormal.dispose();
      corduraRough.dispose();
      helmetNormal.dispose();
      helmetRough.dispose();
      gearNormal.dispose();
      gearRough.dispose();
      skinMap.dispose();
      skinTattooWrist.dispose();
      skinTattooTribal.dispose();
      skinTattooSyndicate.dispose();
      skinNormal.dispose();
      skinRough.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Shared tactical cloth sheen helper & sculpted organic geometry cache
// ---------------------------------------------------------------------------
const _clothSheenLift = new THREE.Color(0xd8d6ce);

function setClothSheenColor(baseHex: number, target: THREE.Color, lift = 0.36): void {
  target.setHex(baseHex).lerp(_clothSheenLift, lift);
}

interface ClothRing {
  y: number;
  rx: number;
  rz: number;
  zOff?: number;
  creaseAmp?: number;
  creaseFreq?: number;
  creasePhase?: number;
  yWave?: number;
}

class GeoCache {
  private map = new Map<string, THREE.BufferGeometry>();
  box(w: number, h: number, d: number): THREE.BufferGeometry {
    const k = `b${w}_${h}_${d}`;
    let g = this.map.get(k);
    if (!g) {
      g = new THREE.BoxGeometry(w, h, d);
      this.map.set(k, g);
    }
    return g;
  }
  cyl(rt: number, rb: number, h: number, seg = 12): THREE.BufferGeometry {
    const k = `c${rt}_${rb}_${h}_${seg}`;
    let g = this.map.get(k);
    if (!g) {
      g = new THREE.CylinderGeometry(rt, rb, h, seg);
      this.map.set(k, g);
    }
    return g;
  }
  sphere(r: number, ws = 14, hs = 10): THREE.BufferGeometry {
    const k = `s${r}_${ws}_${hs}`;
    let g = this.map.get(k);
    if (!g) {
      g = new THREE.SphereGeometry(r, ws, hs);
      this.map.set(k, g);
    }
    return g;
  }
  dome(r: number): THREE.BufferGeometry {
    const k = `d${r}`;
    let g = this.map.get(k);
    if (!g) {
      g = new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58);
      this.map.set(k, g);
    }
    return g;
  }
  capsule(r: number, len: number): THREE.BufferGeometry {
    const k = `k${r}_${len}`;
    let g = this.map.get(k);
    if (!g) {
      g = new THREE.CapsuleGeometry(r, len, 3, 6);
      this.map.set(k, g);
    }
    return g;
  }
  lathe(key: string, pts: Array<[number, number]>, seg = 16): THREE.BufferGeometry {
    const k = `l_${key}`;
    let g = this.map.get(k);
    if (!g) {
      const vecs = pts.map(([r, y]) => new THREE.Vector2(r, y));
      g = new THREE.LatheGeometry(vecs, seg);
      g.computeVertexNormals();
      this.map.set(k, g);
    }
    return g;
  }

  /**
   * Sculpted multi-ring organic cloth tube builder with elliptical cross-sections,
   * front/back anatomical offset, and multi-harmonic fabric crease displacement.
   * Rings must be ordered bottom-to-top (increasing y).
   */
  clothTube(
    key: string,
    rings: ClothRing[],
    seg = 18,
    opts?: { capBottom?: boolean; capTop?: boolean; spiral?: number; vDip?: number }
  ): THREE.BufferGeometry {
    const k = `ct_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const nRings = rings.length;
    const stride = seg + 1;
    const yMin = rings[0].y;
    const yMax = rings[nRings - 1].y;
    const ySpan = Math.max(1e-4, yMax - yMin);
    const spiral = opts?.spiral ?? 3.5;
    const vDip = opts?.vDip ?? 0;

    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i < nRings; i++) {
      const r = rings[i];
      const v = (r.y - yMin) / ySpan;
      const cAmp = r.creaseAmp ?? 0;
      const cFreq = r.creaseFreq ?? 5;
      const cPhase = r.creasePhase ?? i * 0.7;
      const zOff = r.zOff ?? 0;
      const yWave = r.yWave ?? 0;

      for (let j = 0; j <= seg; j++) {
        // Wrap seam vertex j === seg identically to j === 0
        const theta = j === seg ? 0 : (j / seg) * Math.PI * 2;
        const sinT = Math.sin(theta);
        const cosT = Math.cos(theta);

        // Multi-harmonic organic fabric folds (primary + secondary + subtle diagonal drape)
        const fold1 = Math.sin(theta * cFreq + cPhase + v * spiral);
        const fold2 = Math.sin(theta * (cFreq + 2) - cPhase * 1.3 + v * spiral * 0.6) * 0.45;
        const fold3 = Math.cos(theta * 2 + v * 5.2) * 0.25;
        const disp = cAmp * (fold1 + fold2 + fold3);

        const rx = Math.max(0.002, r.rx + disp);
        const rz = Math.max(0.002, r.rz + disp);
        const x = rx * sinT;
        const z = rz * cosT + zOff;
        let y = r.y + (yWave !== 0 ? Math.sin(theta * 4 + cPhase) * yWave : 0);
        if (vDip !== 0 && i === nRings - 1 && cosT > 0.35) {
          // Subtle front collar V-notch dip
          y -= Math.pow((cosT - 0.35) / 0.65, 1.6) * vDip;
        }

        positions.push(x, y, z);
        uvs.push(j / seg, v);
      }
    }

    for (let i = 0; i < nRings - 1; i++) {
      const row0 = i * stride;
      const row1 = (i + 1) * stride;
      for (let j = 0; j < seg; j++) {
        const a = row0 + j;
        const b = row0 + j + 1;
        const c = row1 + j + 1;
        const d = row1 + j;
        indices.push(a, b, c, a, c, d);
      }
    }

    if (opts?.capBottom) {
      const r0 = rings[0];
      const bc = positions.length / 3;
      positions.push(0, r0.y, r0.zOff ?? 0);
      uvs.push(0.5, 0);
      for (let j = 0; j < seg; j++) {
        indices.push(bc, j + 1, j);
      }
    }

    if (opts?.capTop) {
      const rLast = rings[nRings - 1];
      const base = (nRings - 1) * stride;
      const tc = positions.length / 3;
      positions.push(0, rLast.y, rLast.zOff ?? 0);
      uvs.push(0.5, 1);
      for (let j = 0; j < seg; j++) {
        indices.push(tc, base + j, base + j + 1);
      }
    }

    g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    this.map.set(k, g);
    return g;
  }

  /**
   * Sculpted pillowed / beveled Cordura cloth pouch, cargo pocket, glove palm, or boot vamp.
   * Replaces sharp cubic boxes with soft contoured fabric volume and optional surface wrap.
   */
  roundedPouch(
    key: string,
    w: number,
    h: number,
    d: number,
    puff = 0.34,
    curveWrap = 0
  ): THREE.BufferGeometry {
    const k = `rp_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const bg = new THREE.BoxGeometry(w, h, d, 4, 4, 2);
    const pos = bg.attributes.position;
    const hw = Math.max(1e-4, w * 0.5);
    const hh = Math.max(1e-4, h * 0.5);
    const hd = Math.max(1e-4, d * 0.5);

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const nx = x / hw;
      const ny = y / hh;
      const nz = z / hd;

      // Soft superellipsoid corner rounding + slight center fabric pillowing
      const r2 = nx * nx + ny * ny + nz * nz;
      const cornerFactor = Math.max(0, r2 - 1.0) / 2.0; // 0 on faces, 1 at corners
      const shrink = 1.0 - puff * 0.42 * cornerFactor;
      const swell = 1.0 + puff * 0.12 * Math.max(0, 1.0 - (nx * nx + ny * ny) * 0.5);
      x *= shrink;
      y *= shrink;
      z *= shrink * swell;

      if (curveWrap !== 0) {
        x += curveWrap * (nz * nz) * hw * 0.45;
      }
      pos.setXYZ(i, x, y, z);
    }
    bg.computeVertexNormals();
    g = bg;
    this.map.set(k, g);
    return g;
  }

  /**
   * Ergonomically curved SAPI ballistic armor plate with authentic clipped top corners,
   * soft chamfered bevels, and chest/back cylindrical curvature (no flat rigid slab).
   */
  curvedSapiPlate(
    key: string,
    w: number,
    h: number,
    d: number,
    curveSign: 1 | -1
  ): THREE.BufferGeometry {
    const k = `csp_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const bg = new THREE.BoxGeometry(w, h, d, 6, 6, 2);
    const pos = bg.attributes.position;
    const hw = w * 0.5;
    const hh = h * 0.5;
    const hd = d * 0.5;

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const nx = x / hw;
      const ny = y / hh;
      const nz = z / hd;

      // Clipped shooter's-cut upper corners (taper width cleanly above chest midline)
      if (ny > 0.35) {
        const t = (ny - 0.35) / 0.65;
        x *= 1.0 - t * 0.28;
      }
      // Slight lower-corner chamfer
      if (ny < -0.72) {
        const t = (-0.72 - ny) / 0.28;
        x *= 1.0 - t * 0.08;
      }
      // Chamfered beveled perimeter edge
      const edgeDist = Math.max(Math.abs(nx), Math.abs(ny));
      if (edgeDist > 0.72) {
        const bt = (edgeDist - 0.72) / 0.28;
        z *= 1.0 - bt * 0.32;
      }
      // Ergonomic cylindrical chest/back curvature + subtle upper-chest contour
      const curveZ = curveSign * (x * x) * 1.45 + curveSign * Math.max(0, ny) * 0.008;
      z += curveZ + (1.0 - nx * nx * 0.6) * (1.0 - ny * ny * 0.6) * Math.sign(nz) * 0.004;

      pos.setXYZ(i, x, y, z);
    }
    bg.computeVertexNormals();
    g = bg;
    this.map.set(k, g);
    return g;
  }

  /** Rounded, arched padded plate-carrier shoulder strap conforming smoothly over trapezius. */
  paddedStrap(key: string): THREE.BufferGeometry {
    const k = `ps_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const bg = new THREE.BoxGeometry(0.064, 0.036, 0.23, 3, 2, 10);
    const pos = bg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      const z = pos.getZ(i);
      const nx = x / 0.032;
      const ny = y / 0.018;
      const nz = z / 0.115;

      // Round off strap cross-section into padded Cordura cushion
      const round = 1.0 - 0.22 * (nx * nx * ny * ny);
      x *= round;
      y *= round;

      // Smooth arch over shoulder crest, dipping down into front/rear plate carrier
      const arch = Math.cos(nz * Math.PI * 0.5) * 0.022 - nz * nz * 0.024;
      y += arch;
      pos.setXYZ(i, x, y, z);
    }
    bg.computeVertexNormals();
    g = bg;
    this.map.set(k, g);
    return g;
  }

  /** Curved flank-hugging side cummerbund with beveled edges and subtle MOLLE rib contour. */
  curvedCummerbund(key: string, side: 1 | -1): THREE.BufferGeometry {
    const k = `cc_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const bg = new THREE.BoxGeometry(0.036, 0.145, 0.225, 2, 6, 8);
    const pos = bg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = y / 0.0725;
      const nz = z / 0.1125;

      // Wrap inward toward front & back plates
      x -= side * (nz * nz) * 0.032;
      // Subtle tapered waist angle & MOLLE horizontal webbing relief
      const rib = Math.sin(ny * Math.PI * 3.0) * 0.0022;
      x += side * rib;
      // Soft beveled top/bottom edges
      if (Math.abs(ny) > 0.78) {
        x *= 0.86;
      }
      y *= 1.0 - 0.06 * (nz * nz);
      pos.setXYZ(i, x, y, z);
    }
    bg.computeVertexNormals();
    g = bg;
    this.map.set(k, g);
    return g;
  }

  /** Unified anatomically sculpted skull (~0.155m W x 0.205m H x 0.185m D), brow ridge, nose bridge, tapered jaw/chin & balaclava contour. */
  balaclavaHead(key: string): THREE.BufferGeometry {
    const k = `bh_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const baseR = 0.092;
    const sg = new THREE.SphereGeometry(baseR, 24, 18);
    const pos = sg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      const nx = x / baseR;
      const ny = y / baseR;
      const nz = z / baseR;

      // True ~1:7.5 human head scale: ~0.155m wide x 0.205m tall x 0.185m deep
      x *= 0.842;
      y *= 1.114;
      z *= 1.005;

      // Sculpted oval cranium: subtle temporal hollowing at sides, rounded occipital back
      if (ny > 0.05 && ny < 0.65 && Math.abs(nx) > 0.62 && nz > -0.25 && nz < 0.55) {
        const tempT = Math.sin(clamp((ny - 0.05) / 0.6, 0, 1) * Math.PI);
        x *= 1.0 - tempT * 0.045;
      }
      if (nz < -0.25 && ny > -0.15 && ny < 0.6) {
        const occT = Math.sin(clamp((ny + 0.15) / 0.75, 0, 1) * Math.PI) * clamp((-nz - 0.25) / 0.75, 0, 1);
        z -= occT * 0.007;
      }

      // Subtle supraorbital brow ridge above eye line (+Z forward)
      if (nz > 0.55 && ny > 0.08 && ny < 0.34) {
        const browY = Math.sin(clamp((ny - 0.08) / 0.26, 0, 1) * Math.PI);
        const browX = Math.cos(clamp(Math.abs(nx) / 0.72, 0, 1) * Math.PI * 0.5);
        z += browY * browX * 0.0055;
      }

      // Subtle nose bridge contour on front face
      if (nz > 0.68 && Math.abs(nx) < 0.26 && ny > -0.34 && ny < 0.16) {
        const noseT =
          Math.cos((nx / 0.26) * Math.PI * 0.5) *
          Math.sin(clamp((0.16 - ny) / 0.5, 0, 1) * Math.PI);
        z += noseT * 0.0105;
      }

      // Zygomatic cheekbone plane fullness
      if (ny > -0.22 && ny < 0.08 && nz > 0.18 && nz < 0.78) {
        const cheekT = Math.sin(clamp((ny + 0.22) / 0.3, 0, 1) * Math.PI);
        x *= 1.0 + cheekT * 0.032;
      }

      // Tapered anatomical mandible / jawline & defined chin below eye line
      if (ny < -0.06) {
        const jt = clamp((-ny - 0.06) / 0.94, 0, 1);
        const jawCurve = jt * jt * (3 - 2 * jt);
        x *= 1.0 - jawCurve * 0.38;
        if (nz > -0.12) {
          // Subtle forward chin projection tapering smoothly to the point
          z += Math.sin(jt * Math.PI * 0.78) * 0.0095;
        } else {
          // Rear sub-occipital neck transition tapers inward
          z *= 1.0 - jawCurve * 0.26;
        }
        // Subtle organic balaclava fabric folds near lower jaw/neck
        const fold = Math.sin(Math.atan2(x, z) * 5.0 + ny * 9.0) * 0.0014 * jt;
        x += Math.sign(x) * fold;
        z += fold;
      }

      pos.setXYZ(i, x, y, z);
    }
    sg.computeVertexNormals();
    g = sg;
    this.map.set(k, g);
    return g;
  }

  /** Sculpted anatomical tapered neck with sternocleidomastoid silhouette flowing into trapezius base. */
  anatomicalNeck(key: string): THREE.BufferGeometry {
    const k = `an_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const h = 0.128;
    const cg = new THREE.CylinderGeometry(0.044, 0.066, h, 20, 10, false);
    cg.translate(0, 0.044, 0);
    const pos = cg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      let z = pos.getZ(i);
      const t = clamp((y + 0.02) / h, 0, 1); // 0 = trapezius base, 1 = under skull
      const r = Math.hypot(x, z);
      if (r > 0.002) {
        const ang = Math.atan2(x, z); // 0 = front (+Z), +-PI/2 = sides, PI = back (-Z)
        // Hourglass-tapered neck column flaring smoothly into trapezius/clavicle base
        const baseFlare = Math.pow(1 - t, 2.2);
        const rx = 0.044 + baseFlare * 0.032 - Math.sin(t * Math.PI) * 0.003;
        const rz = 0.047 + baseFlare * 0.017 - Math.sin(t * Math.PI) * 0.002;
        x = Math.sin(ang) * rx;
        z = Math.cos(ang) * rz;

        // Subtle sternocleidomastoid V-ridge (runs from mastoid at top-sides toward front sternum at base)
        const scmAngle = (0.36 + t * 0.92);
        const scmDist = Math.abs(Math.abs(ang) - scmAngle);
        const scmRidge = Math.exp(-Math.pow(scmDist / 0.34, 2)) * Math.sin(t * Math.PI) * 0.0032;
        x += Math.sin(ang) * scmRidge;
        z += Math.cos(ang) * scmRidge;

        // Rear trapezius muscle slope flare at lower back of neck
        if (Math.cos(ang) < -0.15) {
          const backF = clamp((-Math.cos(ang) - 0.15) / 0.85, 0, 1) * baseFlare;
          z -= backF * 0.014;
          x *= 1.0 + backF * 0.12;
        }
        // Subtle forward cervical posture tilt
        z += t * 0.006;
      }
      pos.setXYZ(i, x, y, z);
    }
    cg.computeVertexNormals();
    g = cg;
    this.map.set(k, g);
    return g;
  }

  /** Carved upper arm with rounded deltoid cap tapering organically into biceps/triceps down to the elbow. */
  sculptedUpperArm(key: string, side: 1 | -1): THREE.BufferGeometry {
    const k = `sua_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const topY = 0.048;
    const botY = -L_UARM;
    const len = topY - botY;
    const segY = 18;
    const segR = 18;
    const cg = new THREE.CylinderGeometry(0.048, 0.042, len, segR, segY, false);
    cg.translate(0, (topY + botY) * 0.5, 0);
    const pos = cg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      let z = pos.getZ(i);
      const u = clamp((topY - y) / len, 0, 1); // 0 = top of deltoid dome, 1 = elbow
      const r = Math.hypot(x, z);
      if (r > 0.001) {
        const ux = x / r; // +side = outer lateral arm
        const uz = z / r; // +Z = anterior (bicep), -Z = posterior (tricep)
        const lateral = ux * side; // +1 outer deltoid, -1 inner armpit

        // Base sculpted radius profile: rounded deltoid dome -> deltoid belly -> bicep/tricep -> elbow taper
        let rx: number;
        let rz: number;
        if (u < 0.16) {
          // Smooth hemispherical acromion/deltoid cap
          const capT = u / 0.16;
          const dome = Math.sqrt(clamp(1 - (1 - capT) * (1 - capT), 0.04, 1));
          rx = 0.060 * dome;
          rz = 0.062 * dome;
        } else {
          const armT = (u - 0.16) / 0.84; // 0 = deltoid crest, 1 = elbow
          // Smooth organic taper from deltoid into bicep/tricep belly and down to elbow
          const deltBell = Math.exp(-Math.pow((armT - 0.08) / 0.24, 2));
          const midBell = Math.sin(clamp((armT - 0.18) / 0.72, 0, 1) * Math.PI);
          rx = 0.043 + deltBell * 0.017 + midBell * 0.0055 - armT * 0.003;
          rz = 0.045 + deltBell * 0.017 + midBell * 0.0085 - armT * 0.003;

          // Carved lateral deltoid teardrop sweep (outer side swells higher, tapers into lateral head)
          if (lateral > 0) {
            rx += lateral * deltBell * 0.0075;
          } else {
            // Subtle inner armpit taper so arm nests cleanly into ribcage
            rx *= 1.0 + lateral * (1 - armT) * 0.09;
          }

          // Anterior biceps belly (+Z) & posterior triceps horseshoe fullness (-Z)
          const bicepWave = Math.exp(-Math.pow((armT - 0.56) / 0.24, 2));
          const tricepWave = Math.exp(-Math.pow((armT - 0.42) / 0.26, 2));
          if (uz > 0) {
            rz += uz * bicepWave * 0.0068;
          } else {
            rz += -uz * tricepWave * 0.0062;
          }

          // Subtle fabric/muscle fold crease near elbow bend
          const fold = Math.sin(Math.atan2(x, z) * 4.0 + u * 12.0) * 0.0018 * smoothstep(0.55, 0.95, u);
          rx += fold;
          rz += fold;
        }

        x = ux * rx + side * Math.exp(-Math.pow((u - 0.18) / 0.22, 2)) * 0.004;
        z = uz * rz;
      }
      pos.setXYZ(i, x, y, z);
    }
    cg.computeVertexNormals();
    g = cg;
    this.map.set(k, g);
    return g;
  }

  /** Sculpted OPS-CORE FAST ballistic helmet shell with smooth dome curve, high-cut ear arches, and nape flare. */
  fastHelmet(key: string, r: number): THREE.BufferGeometry {
    const k = `fh_${key}`;
    let g = this.map.get(k);
    if (!g) {
      const sg = new THREE.SphereGeometry(r, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.63);
      const pos = sg.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        // Smooth proportional cranial oval silhouette
        x *= 0.95;
        y *= 1.02;
        z *= 1.08;
        // High-cut ear arch over left & right sides (z near 0, low y)
        const sideFactor = smoothstep(0.32, 0.96, Math.abs(x) / r);
        const earWindow = Math.exp(-Math.pow((z / r + 0.04) * 2.05, 2));
        const rimFactor = smoothstep(0.032, -0.045, y);
        y += sideFactor * earWindow * rimFactor * 0.038;
        // Rear occipital nape coverage + gentle aerodynamic flare
        if (z < -r * 0.32 && y < 0.028) {
          const backF = smoothstep(0.32, 1.05, -z / r) * smoothstep(0.028, -0.035, y);
          z -= backF * 0.012;
          y -= backF * 0.009;
        }
        // Subtle front brow visor lip
        if (z > r * 0.52 && y < 0.032) {
          const frontF = smoothstep(0.52, 1.05, z / r) * smoothstep(0.032, -0.02, y);
          z += frontF * 0.009;
          y += frontF * 0.007;
        }
        pos.setXYZ(i, x, y, z);
      }
      sg.computeVertexNormals();
      g = sg;
      this.map.set(k, g);
    }
    return g;
  }

  /** Sculpted organic draped shoulder mantle & rear scrim cape for marksman archetype. */
  drapedMantle(key: string): THREE.BufferGeometry {
    const k = `dm_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const bg = new THREE.BoxGeometry(0.38, 0.045, 0.25, 10, 2, 6);
    const pos = bg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      let y = pos.getY(i);
      const z = pos.getZ(i);
      const nx = x / 0.19;
      const nz = z / 0.125;
      // Drape smoothly down over shoulders & back with organic fabric wave ripples
      y -= nx * nx * 0.042 + Math.max(0, -nz) * 0.022;
      y += Math.sin(nx * 5.2 + nz * 3.0) * 0.006;
      pos.setXYZ(i, x, y, z);
    }
    bg.computeVertexNormals();
    g = bg;
    this.map.set(k, g);
    return g;
  }

  drapedCape(key: string): THREE.BufferGeometry {
    const k = `dc_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const bg = new THREE.BoxGeometry(0.30, 0.24, 0.024, 8, 6, 1);
    const pos = bg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      let z = pos.getZ(i);
      const nx = x / 0.15;
      const ny = y / 0.12;
      // Slight flare toward bottom hem + organic hanging cloth waves
      const hemT = clamp((1 - ny) * 0.5, 0, 1);
      x *= 1.0 + hemT * 0.12;
      z -= (1.0 - nx * nx) * 0.016;
      z += Math.sin(nx * 5.8 + ny * 2.0) * 0.009 * hemT;
      pos.setXYZ(i, x, y, z);
    }
    bg.computeVertexNormals();
    g = bg;
    this.map.set(k, g);
    return g;
  }

  /** Curved armored shoulder pauldron for breacher archetype. */
  curvedPauldron(key: string, side: 1 | -1): THREE.BufferGeometry {
    const k = `cp_${key}`;
    let g = this.map.get(k);
    if (g) return g;

    const bg = new THREE.BoxGeometry(0.052, 0.15, 0.145, 2, 5, 6);
    const pos = bg.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      const z = pos.getZ(i);
      const ny = y / 0.075;
      const nz = z / 0.0725;
      // Wrap smoothly around deltoid contour
      x -= side * (nz * nz * 0.026 + Math.max(0, ny) * 0.018);
      if (Math.abs(ny) > 0.72) {
        x *= 0.82;
      }
      y *= 1.0 - 0.1 * (nz * nz);
      pos.setXYZ(i, x, y, z);
    }
    bg.computeVertexNormals();
    g = bg;
    this.map.set(k, g);
    return g;
  }

  /** Curved open-ended cylindrical arc for wraparound tactical goggles & straps. */
  goggleArc(key: string, r: number, h: number, arcRad: number): THREE.BufferGeometry {
    const k = `ga_${key}`;
    let g = this.map.get(k);
    if (!g) {
      g = new THREE.CylinderGeometry(r, r, h, 16, 1, true, -arcRad * 0.5, arcRad);
      this.map.set(k, g);
    }
    return g;
  }

  /** Sculpted curved organic eyebrow ridge (oriented horizontally along X so rotation.z furrows cleanly). */
  browArch(key = 'browArch'): THREE.BufferGeometry {
    const k = `ba_${key}`;
    let g = this.map.get(k);
    if (!g) {
      const cg = new THREE.CapsuleGeometry(0.0023, 0.017, 4, 8);
      cg.rotateZ(Math.PI * 0.5);
      const pos = cg.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        let y = pos.getY(i);
        let z = pos.getZ(i);
        const nx = x / 0.011;
        // Subtle anatomical supraorbital brow arch + wrap around skull curvature
        y += (1 - nx * nx) * 0.0016;
        z -= nx * nx * 0.0018;
        pos.setXYZ(i, x, y, z);
      }
      cg.computeVertexNormals();
      g = cg;
      this.map.set(k, g);
    }
    return g;
  }
  dispose(): void {
    this.map.forEach((g) => g.dispose());
    this.map.clear();
  }
}

// ---------------------------------------------------------------------------
// EnemyManager
// ---------------------------------------------------------------------------
export class EnemyManager {
  hitboxes: THREE.Object3D[] = [];
  aliveCount = 0;
  totalCount = 0;

  private scene: THREE.Scene;
  private level: LevelContext | null = null;
  private root = new THREE.Group();
  private enemyPool: Enemy[] = [];
  private enemies: Enemy[] = [];
  private geo = new GeoCache();
  private textures: TacticalTextures;
  private relevant: ColliderBox[] = [];
  private relevantSrc: ColliderBox[] | null = null;
  private relevantLen = -1;
  private raycaster = new THREE.Raycaster();
  private ray = new THREE.Ray();
  private shouts: string[] = [];
  private shotsThisFrame = 0;
  private shoutGlobalCd = 0;
  private animFrameCount = 0;
  private lastPlayerPos = PLAYER_SPAWN.clone();
  private colliders: ColliderBox[] = [];
  private boundsMinX = -BOUNDS_X;
  private boundsMaxX = BOUNDS_X;
  private boundsMinZ = -BOUNDS_Z;
  private boundsMaxZ = BOUNDS_Z;
  private flashMat = new THREE.MeshBasicMaterial({
    color: 0xffc070,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private spawnPoints: THREE.Vector3[] = [];
  private spawnsReady = false;
  private maxBots = DEFAULT_MAX_BOTS;
  private isAuthoritative = true;
  private rpMode: RpModeId = 'tactical_clear';
  private rpPlayerFaction: RpFaction = 'blue';
  private cityPrisonGuardsActive = false;
  private cityPdRank: PdRankId = 'street_patrol';
  private zombieMode = false;
  private zombieWave = 1;
  private peacefulMode = false;
  private prisonModeActive = false;
  private prisonBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;
  private prisonGuardsProvoked = false;
  private globalPrisonLook: PrisonInmateStyle | null = null;
  private zombieGroanGlobalCd = 0;
  private zombieAudioCallbacks: {
    onGroan?: (dist: number) => void;
    onAttack?: () => void;
    onPlayerHit?: (damage: number, dir: THREE.Vector3) => void;
  } = {};

  // particles (sparks)
  private static readonly PCOUNT = 96;
  private pPos = new Float32Array(EnemyManager.PCOUNT * 3);
  private pCol = new Float32Array(EnemyManager.PCOUNT * 3);
  private pBase = new Float32Array(EnemyManager.PCOUNT * 3);
  private pVel = new Float32Array(EnemyManager.PCOUNT * 3);
  private pLife = new Float32Array(EnemyManager.PCOUNT);
  private pMax = new Float32Array(EnemyManager.PCOUNT);
  private pNext = 0;
  private pActive = 0;
  private points: THREE.Points;
  private pGeo = new THREE.BufferGeometry();
  private pMat: THREE.PointsMaterial;

  // pooled biological hit mist & tactical fabric puff particles (alpha-blended, zero per-frame alloc)
  private static readonly BCOUNT = 128;
  private bPos = new Float32Array(EnemyManager.BCOUNT * 3);
  private bCol = new Float32Array(EnemyManager.BCOUNT * 3);
  private bBase = new Float32Array(EnemyManager.BCOUNT * 3);
  private bVel = new Float32Array(EnemyManager.BCOUNT * 3);
  private bLife = new Float32Array(EnemyManager.BCOUNT);
  private bMax = new Float32Array(EnemyManager.BCOUNT);
  private bDrag = new Float32Array(EnemyManager.BCOUNT);
  private bNext = 0;
  private bActive = 0;
  private bPoints: THREE.Points;
  private bGeo = new THREE.BufferGeometry();
  private bMat: THREE.PointsMaterial;
  private bTex: THREE.CanvasTexture | null = null;

  constructor(scene: THREE.Scene, level?: LevelContext) {
    this.scene = scene;
    this.scene.add(this.root);
    this.root.name = 'EnemyManager';
    this.textures = createTacticalTextures();

    for (let i = 0; i < EnemyManager.PCOUNT; i++) this.pPos[i * 3 + 1] = -100;
    this.pGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    this.pGeo.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
    this.pMat = new THREE.PointsMaterial({
      size: 0.07,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.pGeo, this.pMat);
    this.points.frustumCulled = false;
    this.root.add(this.points);

    // Soft radial puff sprite for biological mist & cloth fiber puffs
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const ctx = c.getContext('2d');
      if (ctx) {
        const g = ctx.createRadialGradient(32, 32, 3, 32, 32, 30);
        g.addColorStop(0, 'rgba(255,255,255,0.88)');
        g.addColorStop(0.45, 'rgba(255,255,255,0.42)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 64, 64);
      }
      this.bTex = new THREE.CanvasTexture(c);
    }
    for (let i = 0; i < EnemyManager.BCOUNT; i++) this.bPos[i * 3 + 1] = -100;
    this.bGeo.setAttribute('position', new THREE.BufferAttribute(this.bPos, 3));
    this.bGeo.setAttribute('color', new THREE.BufferAttribute(this.bCol, 3));
    this.bMat = new THREE.PointsMaterial({
      size: 0.16,
      map: this.bTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.bPoints = new THREE.Points(this.bGeo, this.bMat);
    this.bPoints.frustumCulled = false;
    this.root.add(this.bPoints);

    if (level) {
      this.setLevel(level);
    } else {
      this.syncEnemyCount(this.maxBots);
      // Provisional spawn (colliders unknown until first update).
      this.placeAtProvisionalSpawns();
      this.syncHitboxes();
    }
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------
  setMaxBots(count: number): void {
    const clamped = clamp(Math.round(count), MIN_BOTS, MAX_BOTS);
    if (clamped === this.maxBots && this.enemies.length === clamped) return;
    const prevLen = this.enemies.length;
    this.maxBots = clamped;
    this.syncEnemyCount(this.maxBots);

    if (this.isAuthoritative && clamped > prevLen) {
      for (let i = prevLen; i < clamped; i++) {
        const e = this.enemies[i];
        this.restoreEnemy(e);
        if (this.spawnsReady) {
          this.spawnReinforcement(e);
        } else {
          const c = EnemyManager.SPAWN_CANDIDATES;
          const pt = c[i % c.length];
          this.placeEnemy(e, new THREE.Vector3(pt[0], 0, pt[1]));
        }
      }
    }
    this.syncHitboxes();
  }

  getMaxBots(): number {
    return this.maxBots;
  }

  setNetworkAuthority(isAuthoritative: boolean): void {
    this.isAuthoritative = isAuthoritative;
    if (!isAuthoritative) {
      // Cancel local respawn timers on joined clients
      for (const e of this.enemyPool) {
        e.respawnTimer = -1;
        e.netInitialized = false;
      }
    }
  }

  getNetBotStates(): NetBotState[] {
    return this.enemies.map((e) => ({
      id: e.id,
      archetype: e.archetype,
      x: e.root.position.x,
      y: e.root.position.y,
      z: e.root.position.z,
      yaw: e.yaw,
      hp: Math.max(0, Math.round(e.health)),
      maxHp: e.maxHealth,
      alive: e.alive,
      alerted: e.mode !== 'patrol',
      firing: e.flashT > 0 || e.netFiringT > 0,
    }));
  }

  applyNetBotStates(states: NetBotState[], dt: number): void {
    const safeDt = clamp(dt > 0 ? dt : 1 / 60, 0.001, 0.1);
    const needed = clamp(states.length, MIN_BOTS, MAX_BOTS);
    if (this.enemies.length !== needed) {
      this.syncEnemyCount(needed);
    }

    let hitboxesDirty = false;
    for (let i = 0; i < needed; i++) {
      const s = states[i];
      const e = this.enemies[i];
      if (!e) continue;

      // Ensure local enemy id & hitboxes match host bot id
      if (e.id !== s.id) {
        e.id = s.id;
        for (const h of e.hitboxes) h.userData.enemyId = s.id;
      }
      e.maxHealth = s.maxHp > 0 ? s.maxHp : e.maxHealth;
      e.health = clamp(s.hp, 0, e.maxHealth);
      e.netAlerted = s.alerted;
      e.netTargetPos.set(s.x, s.y, s.z);
      e.netTargetYaw = s.yaw;

      // Handle alive/dead state transitions driven by host
      if (e.alive && !s.alive) {
        const fallDir = _v1.set(-Math.sin(s.yaw), 0, -Math.cos(s.yaw));
        this.killEnemy(e, fallDir, 'torso', 50);
        hitboxesDirty = true;
      } else if (!e.alive && s.alive) {
        this.restoreEnemy(e);
        e.root.position.set(s.x, s.y, s.z);
        e.home.set(s.x, s.y, s.z);
        e.yaw = s.yaw;
        e.root.rotation.set(0, e.yaw, 0);
        e.netInitialized = true;
        hitboxesDirty = true;
      }

      if (s.alive) {
        if (!e.netInitialized) {
          e.root.position.set(s.x, s.y, s.z);
          e.home.set(s.x, s.y, s.z);
          e.yaw = s.yaw;
          e.root.rotation.set(0, e.yaw, 0);
          e.vel.set(0, 0, 0);
          e.netInitialized = true;
        } else {
          const prevX = e.root.position.x;
          const prevZ = e.root.position.z;
          e.root.position.x = damp(e.root.position.x, s.x, 14, safeDt);
          e.root.position.y = damp(e.root.position.y, s.y, 14, safeDt);
          e.root.position.z = damp(e.root.position.z, s.z, 14, safeDt);
          e.home.y = e.root.position.y;
          e.vel.set(
            (e.root.position.x - prevX) / safeDt,
            0,
            (e.root.position.z - prevZ) / safeDt
          );
          const dy = angDiff(e.yaw, s.yaw);
          e.yaw += dy * (1 - Math.exp(-14 * safeDt));
        }
        e.aimBlend = damp(e.aimBlend, s.alerted ? 1 : 0.2, 8, safeDt);

        if (s.firing) {
          e.flashT = 0.06;
          e.gun.flash.visible = true;
          e.gun.flash.rotation.z = Math.random() * Math.PI;
          const fs = rand(0.8, 1.4);
          e.gun.flash.scale.set(fs, fs, fs);
        }
      }
    }

    if (hitboxesDirty) {
      this.syncHitboxes();
    }
  }

  /**
   * Host-side helper to apply hit damage reported by a remote client peer.
   * @returns true if the bot was eliminated by this hit.
   */
  applyRemoteBotDamage(botId: string, damage: number, hitZone: HitZone): boolean {
    if (!this.isAuthoritative) return false;
    const e = this.enemies.find((x) => x.id === botId);
    if (!e || !e.alive) return false;

    const dmg = Math.max(0, damage);
    const hitY = hitZone === 'head' ? 1.6 : hitZone === 'limb' ? 0.75 : 1.25;
    const hitPt = _v2.set(e.root.position.x, e.root.position.y + hitY, e.root.position.z);
    const normal = _v3.set(Math.sin(e.yaw), 0.15, Math.cos(e.yaw)).normalize();
    this.emitImpact(hitPt, normal, hitZone);

    e.health -= dmg;
    const killed = (hitZone === 'head' && dmg >= 60) || e.health <= 0;
    if (killed) e.health = 0;

    const pushDir = _v1.set(-Math.sin(e.yaw), 0, -Math.cos(e.yaw)).normalize();
    if (killed) {
      this.killEnemy(e, pushDir, hitZone, dmg);
      return true;
    }

    const c = Math.cos(-e.yaw);
    const s = Math.sin(-e.yaw);
    e.flinchDir.set(pushDir.x * c + pushDir.z * s, -pushDir.x * s + pushDir.z * c);
    e.flinchT = hitZone === 'limb' ? 0.3 : 0.42;
    e.knock.addScaledVector(pushDir, hitZone === 'limb' ? 1.0 : 1.8);
    e.suppressT = 1.5;
    this.becomeAware(e, this.lastPlayerPos, true);
    if (Math.random() < 0.6) this.goToCover(e);
    this.shout(e, 'Taking fire!', 0.3);
    return false;
  }

  getShootableMeshes(): THREE.Object3D[] {
    if (this.enemies.length > 0 && this.hitboxes.length === 0) {
      for (const e of this.enemies) {
        if (e.alive) {
          this.syncHitboxes();
          break;
        }
      }
    }
    return this.hitboxes;
  }

  registerHit(ev: BulletHitEvent): { killed: boolean; zone: HitZone; health: number } | null {
    return this.applyHit(ev);
  }

  getAliveCount(): number {
    return this.aliveCount;
  }

  getTotalCount(): number {
    return this.totalCount;
  }

  setLevel(level: LevelContext): void {
    this.level = level;
    this.colliders = level.colliders;
    this.relevantSrc = null;
    this.relevantLen = -1;
    this.updateBounds();
    this.refreshRelevant(level.colliders);
    this.lastPlayerPos.set(level.spawnPosition.x, 0, level.spawnPosition.z);

    this.syncEnemyCount(this.maxBots);
    this.reset();
  }

  private getCustomSpawns(): EnemySpawnSpec[] | null {
    const spawns = this.level?.enemySpawns;
    return spawns && spawns.length > 0 ? spawns : null;
  }

  private getPlayerSpawn(): THREE.Vector3 {
    if (this.level?.spawnPosition) {
      return this.level.spawnPosition;
    }
    return PLAYER_SPAWN;
  }

  private syncEnemyCount(desiredCount: number): void {
    const clamped = clamp(desiredCount, MIN_BOTS, MAX_BOTS);
    while (this.enemyPool.length < clamped) {
      const e = this.buildEnemy(this.enemyPool.length);
      this.enemyPool.push(e);
    }
    this.enemies = this.enemyPool.slice(0, clamped);
    for (let i = 0; i < this.enemyPool.length; i++) {
      const e = this.enemyPool[i];
      if (i < clamped) {
        if (e.root.parent !== this.root) this.root.add(e.root);
      } else {
        if (e.root.parent === this.root) this.root.remove(e.root);
        e.alive = false;
        e.respawnTimer = -1;
        e.root.visible = false;
      }
    }
    this.totalCount = this.enemies.length;
  }

  private updateBounds(): void {
    const customSpawns = this.getCustomSpawns();
    if (!customSpawns) {
      this.boundsMinX = -BOUNDS_X;
      this.boundsMaxX = BOUNDS_X;
      this.boundsMinZ = -BOUNDS_Z;
      this.boundsMaxZ = BOUNDS_Z;
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const include = (x: number, z: number, pad = 0): void => {
      if (x - pad < minX) minX = x - pad;
      if (x + pad > maxX) maxX = x + pad;
      if (z - pad < minZ) minZ = z - pad;
      if (z + pad > maxZ) maxZ = z + pad;
    };

    const sp = this.getPlayerSpawn();
    include(sp.x, sp.z, 4);
    for (const s of customSpawns) {
      include(s.position[0], s.position[2], 4);
      for (const wp of s.patrol) {
        include(wp[0], wp[2], 4);
      }
    }
    for (const c of this.colliders) {
      if (c.box.min.y < 1.4 && c.box.max.y > 0.25) {
        include(c.box.min.x, c.box.min.z, 1);
        include(c.box.max.x, c.box.max.z, 1);
      }
    }

    this.boundsMinX = Number.isFinite(minX) ? minX : -BOUNDS_X;
    this.boundsMaxX = Number.isFinite(maxX) ? maxX : BOUNDS_X;
    this.boundsMinZ = Number.isFinite(minZ) ? minZ : -BOUNDS_Z;
    this.boundsMaxZ = Number.isFinite(maxZ) ? maxZ : BOUNDS_Z;
  }

  update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    colliders: ColliderBox[],
    shootableMeshes: THREE.Object3D[],
    fireAtPlayer: (origin: THREE.Vector3, direction: THREE.Vector3) => void
  ): { shotsFired: number; shoutLines: string[] } {
    dt = Math.min(dt, 0.05);
    this.animFrameCount = (this.animFrameCount + 1) | 0;
    this.colliders = colliders;
    this.refreshRelevant(colliders);
    if (!this.spawnsReady) this.computeSpawns();
    this.lastPlayerPos.copy(playerPos);
    this.shotsThisFrame = 0;
    this.shoutGlobalCd = Math.max(0, this.shoutGlobalCd - dt);
    this.zombieGroanGlobalCd = Math.max(0, this.zombieGroanGlobalCd - dt);

    if (!this.isAuthoritative) {
      // Joined client: interpolate smoothly between host snapshots & animate limbs/corpses
      for (const e of this.enemies) {
        if (e.alive) {
          if (e.netInitialized) {
            const prevX = e.root.position.x;
            const prevZ = e.root.position.z;
            e.root.position.x = damp(e.root.position.x, e.netTargetPos.x, 14, dt);
            e.root.position.y = damp(e.root.position.y, e.netTargetPos.y, 14, dt);
            e.root.position.z = damp(e.root.position.z, e.netTargetPos.z, 14, dt);
            e.home.y = e.root.position.y;
            const invDt = dt > 1e-4 ? 1 / dt : 60;
            e.vel.set(
              (e.root.position.x - prevX) * invDt,
              0,
              (e.root.position.z - prevZ) * invDt
            );
            e.yaw += angDiff(e.yaw, e.netTargetYaw) * (1 - Math.exp(-14 * dt));
          }
          e.flinchT = Math.max(0, e.flinchT - dt);
          e.aimBlend = damp(e.aimBlend, e.netAlerted ? 1 : 0.2, 8, dt);
          this.animateAlive(e, dt, elapsed, playerPos);
        } else if (e.root.visible) {
          this.updateDead(e, dt);
        }
        if (e.flashT > 0) {
          e.flashT -= dt;
          e.gun.flash.visible = e.flashT > 0;
        }
      }
      this.updateParticles(dt);
      return { shotsFired: 0, shoutLines: EMPTY_SHOUTS };
    }

    let respawnedAny = false;
    for (const e of this.enemies) {
      if (e.alive) {
        this.updateAlive(e, dt, elapsed, playerPos, shootableMeshes, fireAtPlayer);
      } else {
        if (e.root.visible) {
          this.updateDead(e, dt);
        }
        if (e.respawnTimer >= 0) {
          e.respawnTimer -= dt;
          if (e.respawnTimer <= 0 && this.aliveCount < this.maxBots) {
            this.restoreEnemy(e);
            this.spawnReinforcement(e);
            respawnedAny = true;
          }
        }
      }
      if (e.flashT > 0) {
        e.flashT -= dt;
        e.gun.flash.visible = e.flashT > 0;
      }
      if (e.netFiringT > 0) {
        e.netFiringT = Math.max(0, e.netFiringT - dt);
      }
    }
    if (respawnedAny) {
      this.syncHitboxes();
    }
    this.updateParticles(dt);

    const lines = this.shouts.length > 0 ? this.shouts : EMPTY_SHOUTS;
    if (this.shouts.length > 0) this.shouts = [];
    return { shotsFired: this.shotsThisFrame, shoutLines: lines };
  }

  applyHit(ev: BulletHitEvent): { killed: boolean; zone: HitZone; health: number } | null {
    const isBody = ev.zone === 'head' || ev.zone === 'torso' || ev.zone === 'limb';
    if (ev.fromPlayer && this.isAuthoritative) this.onPlayerGunfire(ev);
    if (!isBody || !ev.enemyId) return null;
    const e = this.enemies.find((x) => x.id === ev.enemyId);
    if (!e || !e.alive) return null;

    this.emitImpact(ev.point, ev.normal, ev.zone);

    // On non-authoritative clients, show local impact & flinch while host resolves actual HP/death
    if (!this.isAuthoritative) {
      const dir = _v1.copy(ev.direction);
      dir.y = 0;
      if (dir.lengthSq() < 1e-6) dir.set(Math.sin(e.yaw), 0, Math.cos(e.yaw));
      dir.normalize();
      const c = Math.cos(-e.yaw);
      const s = Math.sin(-e.yaw);
      e.flinchDir.set(dir.x * c + dir.z * s, -dir.x * s + dir.z * c);
      e.flinchT = ev.zone === 'limb' ? 0.28 : 0.38;
      return { killed: false, zone: ev.zone as HitZone, health: e.health };
    }

    const effectiveDamage =
      this.zombieMode && ev.zone === 'head' ? ev.damage * 3.5 : ev.damage;
    e.health -= effectiveDamage;
    const killed = this.zombieMode
      ? e.health <= 0
      : (ev.zone === 'head' && ev.damage >= 60) || e.health <= 0;
    if (killed) e.health = 0;

    // Local-space push for flinch/stagger
    const dir = _v1.copy(ev.direction);
    dir.y = 0;
    if (dir.lengthSq() < 1e-6) dir.set(Math.sin(e.yaw), 0, Math.cos(e.yaw));
    dir.normalize();
    if (killed) {
      this.killEnemy(e, dir, ev.zone, effectiveDamage);
    } else {
      const c = Math.cos(-e.yaw);
      const s = Math.sin(-e.yaw);
      e.flinchDir.set(dir.x * c + dir.z * s, -dir.x * s + dir.z * c);
      e.flinchT = ev.zone === 'limb' ? 0.3 : 0.42;
      e.knock.addScaledVector(dir, ev.zone === 'limb' ? 1.0 : 1.8);
      if (!this.zombieMode) {
        e.suppressT = 1.5;
        this.becomeAware(e, this.lastPlayerPos, true);
        if (Math.random() < 0.6) this.goToCover(e);
        this.shout(e, 'Taking fire!', 0.3);
      } else {
        e.mode = 'engage';
        e.lastKnown.copy(this.lastPlayerPos);
      }
    }
    return { killed, zone: ev.zone as HitZone, health: e.health };
  }

  /**
   * Checks unobstructed line of sight between two world points against solid collider AABBs.
   */
  private hasColliderLOS(
    from: THREE.Vector3,
    to: THREE.Vector3,
    colliders: ColliderBox[]
  ): boolean {
    const dir = new THREE.Vector3().subVectors(to, from);
    const dist = dir.length();
    if (dist < 0.08) return true;
    dir.multiplyScalar(1 / dist);
    this.ray.origin.copy(from);
    this.ray.direction.copy(dir);
    const hitPt = new THREE.Vector3();
    const maxDistSq = Math.max(0.01, (dist - 0.14) * (dist - 0.14));
    for (let i = 0; i < colliders.length; i++) {
      if (this.ray.intersectBox(colliders[i].box, hitPt)) {
        if (from.distanceToSquared(hitPt) < maxDistSq) {
          return false;
        }
      }
    }
    return true;
  }

  /**
   * Applies an explosive area blast (frag / C4) to all alive bots within radius.
   * Solid cover reduces blast damage by 65%. Spawns biological hit mist and triggers
   * heavy flinch or dramatic blast collapse on kill.
   */
  applyAreaBlast(
    origin: THREE.Vector3,
    radius: number,
    maxDamage: number,
    colliders: ColliderBox[]
  ): { hits: number; kills: number; killedIds: string[] } {
    const killedIds: string[] = [];
    let hits = 0;
    let kills = 0;
    if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(maxDamage) || maxDamage <= 0) {
      return { hits, kills, killedIds };
    }

    const blastOrigin = new THREE.Vector3(origin.x, origin.y + 0.14, origin.z);
    const botCenter = new THREE.Vector3();
    const blastDir = new THREE.Vector3();
    const hitNormal = new THREE.Vector3();

    for (const e of this.enemies) {
      if (!e.alive) continue;
      botCenter.set(e.root.position.x, e.home.y + 1.05 - e.crouch * 0.35, e.root.position.z);
      const dist = blastOrigin.distanceTo(botCenter);
      if (dist > radius) continue;

      const clearLOS = this.hasColliderLOS(blastOrigin, botCenter, colliders);
      const coverMul = clearLOS ? 1.0 : 0.35; // Solid cover reduces blast damage by 65%
      const prox = clamp(1 - dist / radius, 0, 1);
      const falloff = 0.15 + 0.85 * Math.pow(prox, 1.15);
      const dmg = Math.round(maxDamage * falloff * coverMul);
      if (dmg <= 0) continue;

      hits++;

      blastDir.subVectors(botCenter, blastOrigin);
      blastDir.y = 0;
      if (blastDir.lengthSq() < 1e-6) blastDir.set(Math.sin(e.yaw), 0, Math.cos(e.yaw));
      blastDir.normalize();
      hitNormal.copy(blastDir).negate();
      hitNormal.y = 0.25;
      hitNormal.normalize();

      // Spawn biological hit mist (+ extra burst for heavy blasts)
      this.emitImpact(botCenter, hitNormal, 'torso');
      if (dmg >= 60) {
        this.emitImpact(
          new THREE.Vector3(botCenter.x, botCenter.y + 0.28, botCenter.z),
          blastDir,
          'head'
        );
      }

      if (!this.isAuthoritative) {
        const c = Math.cos(-e.yaw);
        const s = Math.sin(-e.yaw);
        e.flinchDir.set(blastDir.x * c + blastDir.z * s, -blastDir.x * s + blastDir.z * c);
        e.flinchT = Math.max(e.flinchT, 0.55);
        continue;
      }

      e.health -= dmg;
      if (e.health <= 0) {
        e.health = 0;
        kills++;
        killedIds.push(e.id);
        this.killEnemy(e, blastDir, 'torso', Math.max(dmg, 95));
        // Dramatic blast collapse & concussive throw
        e.toppleVel *= 1.65;
        e.slide.addScaledVector(e.fallDir, (2.2 + 1.8 * prox) * coverMul);
        for (const j of e.joints) {
          j.vel.add(new THREE.Vector3(rand(-5, 5), rand(-3, 3), rand(-5, 5)));
        }
      } else {
        const c = Math.cos(-e.yaw);
        const s = Math.sin(-e.yaw);
        e.flinchDir.set(blastDir.x * c + blastDir.z * s, -blastDir.x * s + blastDir.z * c);
        e.flinchT = Math.max(e.flinchT, 0.52 + 0.24 * prox);
        e.knock.addScaledVector(blastDir, (2.2 + 2.8 * prox) * coverMul);
        e.suppressT = Math.max(e.suppressT, 2.2);
        this.becomeAware(e, origin, true);
        if (Math.random() < 0.75) this.goToCover(e);
        this.shout(e, 'Frag out!', 0.45);
      }
    }

    return { hits, kills, killedIds };
  }

  /**
   * Blinds and stuns all alive bots within radius that have LOS to the flashbang detonation.
   * Affected bots are blinded for 4.0–5.2s, lowering/waving their weapon and unable to fire accurately.
   * Returns count of blinded bots.
   */
  applyFlashbang(origin: THREE.Vector3, radius: number, colliders: ColliderBox[]): number {
    if (!Number.isFinite(radius) || radius <= 0) return 0;
    let blinded = 0;

    const flashOrigin = new THREE.Vector3(origin.x, origin.y + 0.16, origin.z);
    const botEye = new THREE.Vector3();
    const awayDir = new THREE.Vector3();

    for (const e of this.enemies) {
      if (!e.alive) continue;
      botEye.set(e.root.position.x, e.home.y + 1.55 - e.crouch * 0.5, e.root.position.z);
      const dist = flashOrigin.distanceTo(botEye);
      if (dist > radius) continue;
      if (!this.hasColliderLOS(flashOrigin, botEye, colliders)) continue;

      const prox = clamp(1 - dist / radius, 0, 1);
      const dur = clamp(lerp(4.0, 5.2, prox) + rand(-0.15, 0.15), 4.0, 5.2);
      e.blindTimer = Math.max(e.blindTimer, dur);
      e.flinchT = Math.max(e.flinchT, 0.58);
      e.burstLeft = 0;
      e.suppressT = Math.max(e.suppressT, 2.5);
      e.reactionT = Math.max(e.reactionT, 0.65);

      awayDir.subVectors(botEye, flashOrigin);
      awayDir.y = 0;
      if (awayDir.lengthSq() < 1e-6) awayDir.set(-Math.sin(e.yaw), 0, -Math.cos(e.yaw));
      awayDir.normalize();
      const c = Math.cos(-e.yaw);
      const s = Math.sin(-e.yaw);
      e.flinchDir.set(awayDir.x * c + awayDir.z * s, -awayDir.x * s + awayDir.z * c);

      if (this.isAuthoritative) {
        this.becomeAware(e, origin, false);
        this.shout(e, 'Blinded!', 0.65);
      }
      blinded++;
    }

    return blinded;
  }

  /** Optional: call when the player fires (hearing). */
  notifyGunshot(pos: THREE.Vector3, range = 40): void {
    if (!this.isAuthoritative) return;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (e.root.position.distanceTo(pos) < range) this.becomeAware(e, pos, false);
    }
  }

  reset(): void {
    for (const e of this.enemies) {
      this.restoreEnemy(e);
    }
    for (let k = 0; k < EnemyManager.PCOUNT; k++) {
      this.pLife[k] = 0;
      this.pPos[k * 3 + 1] = -100;
    }
    this.pActive = 0;
    this.pGeo.attributes.position.needsUpdate = true;

    for (let k = 0; k < EnemyManager.BCOUNT; k++) {
      this.bLife[k] = 0;
      this.bPos[k * 3 + 1] = -100;
    }
    this.bActive = 0;
    this.bGeo.attributes.position.needsUpdate = true;

    this.spawnsReady = false;
    if (this.colliders.length || this.getCustomSpawns()) this.computeSpawns();
    else this.placeAtProvisionalSpawns();
    this.syncHitboxes();
  }

  dispose(): void {
    this.scene.remove(this.root);
    for (const e of this.enemyPool) {
      for (const m of e.materials) m.dispose();
    }
    this.geo.dispose();
    this.geoExtra.forEach((g) => g.dispose());
    this.textures.dispose();
    this.flashMat.dispose();
    this.pGeo.dispose();
    this.pMat.dispose();
    this.bGeo.dispose();
    this.bMat.dispose();
    this.bTex?.dispose();
    this.enemyPool = [];
    this.enemies = [];
    this.hitboxes = [];
    this.aliveCount = 0;
    this.totalCount = 0;
  }

  /**
   * Dynamically updates all active and pooled bot uniform/vest/helmet/mask/accent
   * material colors so enemy squads visually match the opposing faction of the
   * active RP mode. Newly spawned reinforcement bots automatically inherit this theme.
   */
  public setRpVisualTheme(mode: RpModeId, playerFaction: RpFaction): void {
    this.rpMode = mode;
    this.rpPlayerFaction = playerFaction;

    for (const e of this.enemyPool) {
      const pal = this.resolvePalette(e.index, e.archetype, e.zone);
      e.palette = pal;
      this.applyPaletteToEnemy(e, pal);
      this.applyPrisonRoleToEnemy(e);
    }
  }

  /**
   * Configures Dreadport City role visuals for Cops & Robbers (Prison Guards when
   * player is incarcerated / breaking out, or active PD division uniforms: Street Patrol,
   * Prison Guard, Detective, SWAT).
   */
  public setCityRoleVisuals(options: {
    prisonGuardsActive?: boolean;
    pdRank?: PdRankId;
  }): void {
    if (options.prisonGuardsActive !== undefined) {
      this.cityPrisonGuardsActive = options.prisonGuardsActive;
    }
    if (options.pdRank !== undefined) {
      this.cityPdRank = options.pdRank;
    }
    for (const e of this.enemyPool) {
      const pal = this.resolvePalette(e.index, e.archetype, e.zone);
      e.palette = pal;
      this.applyPaletteToEnemy(e, pal);
      this.applyPrisonRoleToEnemy(e);
    }
  }

  /**
   * Configures Dreadport Correctional Facility strict boundary isolation and
   * non-hostile prison guard / inmate AI behavior.
   */
  public setPrisonMode(opts: {
    active: boolean;
    bounds?: { minX: number; maxX: number; minZ: number; maxZ: number };
    guardsProvoked?: boolean;
  }): void {
    this.prisonModeActive = opts.active;
    if (opts.bounds !== undefined) {
      this.prisonBounds = { ...opts.bounds };
    }
    if (opts.guardsProvoked !== undefined) {
      this.prisonGuardsProvoked = opts.guardsProvoked;
    }
    this.refreshPrisonRoles();
  }

  private isPointInPrison(x: number, z: number, margin = 0): boolean {
    const b = this.prisonBounds;
    if (!this.prisonModeActive || !b) return false;
    return (
      x >= b.minX - margin &&
      x <= b.maxX + margin &&
      z >= b.minZ - margin &&
      z <= b.maxZ + margin
    );
  }

  private isPrisonInmate(e: Enemy): boolean {
    return this.prisonModeActive && !this.zombieMode && e.zone === 'prison_inmate';
  }

  private isPrisonGuard(e: Enemy): boolean {
    return this.prisonModeActive && !this.zombieMode && e.zone === 'prison_guard';
  }

  private isOutsidePrisonBot(e: Enemy): boolean {
    if (!this.prisonModeActive || !this.prisonBounds || this.zombieMode) return false;
    if (e.zone === 'prison_guard' || e.zone === 'prison_inmate') return false;
    return !this.isPointInPrison(e.home.x, e.home.z, 0);
  }

  private isBotNonHostileToPlayer(e: Enemy, playerPos: THREE.Vector3): boolean {
    if (this.zombieMode) return false;
    if (this.prisonModeActive) {
      if (e.zone === 'prison_inmate') return true;
      if (e.zone === 'prison_guard') return !this.prisonGuardsProvoked;
      if (this.isOutsidePrisonBot(e) && this.isPointInPrison(playerPos.x, playerPos.z, 0)) {
        return true;
      }
    }
    return this.peacefulMode;
  }

  private clearInmateLookOnEnemy(e: Enemy): void {
    if (e.prisonStyle === null) return;
    e.prisonStyle = null;
    const tm = e.themeMats;
    const restoreMats = new Set<THREE.Material>([tm.vest, tm.plate, tm.helmet, tm.lens, tm.patch]);
    e.root.traverse((obj) => {
      if (obj === e.gun.group) return;
      if (obj instanceof THREE.Mesh && restoreMats.has(obj.material as THREE.Material)) {
        let cur: THREE.Object3D | null = obj.parent;
        while (cur) {
          if (cur === e.gun.group) return;
          cur = cur.parent;
        }
        obj.visible = true;
      }
    });
    const restoreArmMat = (grp: THREE.Group) => {
      for (const child of grp.children) {
        if (child instanceof THREE.Mesh && child.material === tm.skinInk) {
          // Preserve wrist skin cylinder (small cylinder at wrist) while restoring upper/forearm sleeves
          if (!(child.geometry instanceof THREE.CylinderGeometry)) {
            child.material = tm.uniform;
          }
        }
      }
    };
    e.torsoMesh.material = tm.uniform;
    restoreArmMat(e.shoulderL);
    restoreArmMat(e.shoulderR);
    restoreArmMat(e.elbowL);
    restoreArmMat(e.elbowR);
    e.bareTorsoGroup.visible = false;
  }

  private applyPrisonRoleToEnemy(e: Enemy): void {
    if (this.zombieMode) return;
    if (this.prisonModeActive && e.zone === 'prison_inmate') {
      const styles: PrisonInmateStyle[] = ['orange_white_tee', 'orange_tank', 'orange_shirtless'];
      this.applyInmateLookToEnemy(e, styles[e.index % styles.length]);
      e.gun.group.visible = false;
      e.gun.flash.visible = false;
      if (e.alive) {
        e.mode = 'patrol';
        e.hasLOS = false;
        e.burstLeft = 0;
        e.alertT = 0;
        e.suppressT = 0;
        e.flankTarget = null;
        e.cover = null;
      }
      return;
    }

    if (!this.globalPrisonLook) {
      this.clearInmateLookOnEnemy(e);
    }

    if (this.prisonModeActive && e.zone === 'prison_guard') {
      const pal = this.resolvePalette(e.index, e.archetype, e.zone);
      e.palette = pal;
      this.applyPaletteToEnemy(e, pal);
      e.gun.group.visible = true;
      if (e.alive && !this.prisonGuardsProvoked) {
        e.mode = 'patrol';
        e.hasLOS = false;
        e.burstLeft = 0;
        e.alertT = 0;
        e.suppressT = 0;
        e.flankTarget = null;
        e.cover = null;
      }
      return;
    }

    // Outside bot or prison mode inactive
    e.gun.group.visible = true;
    const pal = this.resolvePalette(e.index, e.archetype, e.zone);
    e.palette = pal;
    this.applyPaletteToEnemy(e, pal);
    if (
      e.alive &&
      this.isOutsidePrisonBot(e) &&
      (this.isPointInPrison(this.lastPlayerPos.x, this.lastPlayerPos.z, 0) ||
        this.isPointInPrison(e.lastKnown.x, e.lastKnown.z, 0))
    ) {
      e.mode = 'patrol';
      e.hasLOS = false;
      e.burstLeft = 0;
      e.alertT = 0;
      e.flankTarget = null;
      e.cover = null;
    }
  }

  private refreshPrisonRoles(): void {
    for (const e of this.enemyPool) {
      this.applyPrisonRoleToEnemy(e);
    }
  }

  /**
   * Peaceful-until-provoked police mode: bots patrol naturally in crisp low-ready
   * posture, glance at the player when nearby, and do NOT shoot or engage until
   * setPeacefulMode(false) is called (e.g. crime committed, Criminal arc, or shots fired).
   */
  public setPeacefulMode(peaceful: boolean): void {
    this.peacefulMode = peaceful;
    if (peaceful) {
      for (const e of this.enemyPool) {
        if (!e.alive) continue;
        e.mode = 'patrol';
        e.hasLOS = false;
        e.burstLeft = 0;
        e.alertT = 0;
        e.suppressT = 0;
        e.flankTarget = null;
        e.cover = null;
      }
    }
  }

  /**
   * Applies institutional prison inmate attire (bright prison-orange cotton slacks,
   * hidden tactical plate carrier/helmet/pouches) and switches upper-body look between
   * white crew tee, white ribbed tank top, or shirtless bare anatomical torso with tattoos.
   */
  public applyPrisonInmateLook(
    peerIdOrAll: string | 'all',
    style: PrisonInmateStyle
  ): void {
    if (peerIdOrAll === 'all') {
      this.globalPrisonLook = style;
      for (const e of this.enemyPool) {
        this.applyInmateLookToEnemy(e, style);
      }
      return;
    }
    const target = this.enemyPool.find((e) => e.id === peerIdOrAll);
    if (target) {
      this.applyInmateLookToEnemy(target, style);
    }
  }

  private applyInmateLookToEnemy(e: Enemy, style: PrisonInmateStyle): void {
    e.prisonStyle = style;
    const tm = e.themeMats;

    // Bright institutional prison-orange matte cotton slacks
    tm.pants.color.setHex(0xd95f18);
    tm.pants.roughness = 0.94;
    tm.pants.sheen = 0.65;
    tm.pants.sheenColor.setHex(0xff9654);
    tm.pants.needsUpdate = true;

    // Hide tactical plate carrier, vest, pouches, helmet, visor/lens, patches (keep weapon & hitboxes intact)
    const hideMats = new Set<THREE.Material>([tm.vest, tm.plate, tm.helmet, tm.lens, tm.patch]);
    e.root.traverse((obj) => {
      if (obj === e.gun.group) return;
      if (obj instanceof THREE.Mesh && hideMats.has(obj.material as THREE.Material)) {
        // Skip meshes belonging to the weapon group
        let cur: THREE.Object3D | null = obj.parent;
        while (cur) {
          if (cur === e.gun.group) return;
          cur = cur.parent;
        }
        obj.visible = false;
      }
    });

    // Helper to swap arm sleeve materials inside shoulder/elbow groups
    const setArmMat = (grp: THREE.Group, mat: THREE.Material) => {
      for (const child of grp.children) {
        if (child instanceof THREE.Mesh && (child.material === tm.uniform || child.material === tm.skinInk)) {
          child.material = mat;
        }
      }
    };

    if (style === 'orange_white_tee') {
      tm.uniform.color.setHex(0xe8eaed);
      tm.uniform.roughness = 0.95;
      tm.uniform.sheen = 0.62;
      tm.uniform.sheenColor.setHex(0xffffff);
      tm.uniform.needsUpdate = true;

      e.torsoMesh.material = tm.uniform;
      setArmMat(e.shoulderL, tm.uniform);
      setArmMat(e.shoulderR, tm.uniform);
      setArmMat(e.elbowL, tm.skinInk);
      setArmMat(e.elbowR, tm.skinInk);
      e.bareTorsoGroup.visible = false;
    } else if (style === 'orange_tank') {
      tm.uniform.color.setHex(0xe6e8eb);
      tm.uniform.roughness = 0.96;
      tm.uniform.sheen = 0.72;
      tm.uniform.sheenColor.setHex(0xffffff);
      tm.uniform.needsUpdate = true;

      e.torsoMesh.material = tm.uniform;
      setArmMat(e.shoulderL, tm.skinInk);
      setArmMat(e.shoulderR, tm.skinInk);
      setArmMat(e.elbowL, tm.skinInk);
      setArmMat(e.elbowR, tm.skinInk);
      e.bareTorsoGroup.visible = false;
    } else {
      // 'orange_shirtless': bare anatomical torso with subtle collarbones, chest/shoulder definition & tattoos
      e.torsoMesh.material = tm.skinInk;
      setArmMat(e.shoulderL, tm.skinInk);
      setArmMat(e.shoulderR, tm.skinInk);
      setArmMat(e.elbowL, tm.skinInk);
      setArmMat(e.elbowR, tm.skinInk);
      e.bareTorsoGroup.visible = true;
    }
  }

  public setZombieAudioCallbacks(cbs: {
    onGroan?: (dist: number) => void;
    onAttack?: () => void;
    onPlayerHit?: (damage: number, dir: THREE.Vector3) => void;
  }): void {
    this.zombieAudioCallbacks = { ...cbs };
  }

  public setZombieMode(enabled: boolean, wave = 1): void {
    const wasZombie = this.zombieMode;
    this.zombieMode = enabled;
    this.zombieWave = Math.max(1, Math.floor(wave));

    for (const e of this.enemyPool) {
      this.applyZombieVisuals(e, !wasZombie && enabled);
    }
    this.syncHitboxes();
  }

  private getZombieMaxHp(archetype: BotArchetype): number {
    const w = this.zombieWave;
    if (archetype === 'breacher') return 85 + w * 8; // Sprinter
    if (archetype === 'marksman') return 240 + w * 35; // Brute
    return 100 + w * 10; // Shambler
  }

  private applyZombieVisuals(e: Enemy, resetHp = false): void {
    const pal = this.resolvePalette(e.index, e.archetype);
    e.palette = pal;
    this.applyPaletteToEnemy(e, pal);

    const tm = e.themeMats;
    if (this.zombieMode) {
      e.gun.group.visible = false;
      e.gun.flash.visible = false;
      e.root.scale.setScalar(e.archetype === 'marksman' ? 1.16 : 1.0);

      // Decayed ashen-grey/bloodstained skin
      const decayedSkin =
        e.archetype === 'breacher'
          ? 0x736b67
          : e.archetype === 'marksman'
            ? 0x5d675b
            : 0x6f7a6c;
      tm.skin.color.setHex(decayedSkin);
      tm.skin.roughness = 0.88;
      tm.skin.sheenColor.setHex(0x631919);
      tm.skinInk.color.setHex(decayedSkin);
      tm.skinInk.roughness = 0.88;
      tm.skinInk.sheenColor.setHex(0x631919);
      if (tm.skinInk.map !== this.textures.skinMap) {
        tm.skinInk.map = this.textures.skinMap;
        tm.skinInk.needsUpdate = true;
      }

      // Bloodshot sclera + eerie glowing pale-amber infected eyes
      tm.sclera.color.setHex(0x8a2424);
      tm.sclera.emissive.setHex(0x400909);
      tm.sclera.emissiveIntensity = 0.48;

      const eyeGlow =
        e.archetype === 'breacher'
          ? 0xff7b29
          : e.archetype === 'marksman'
            ? 0xf59e0b
            : 0xf7c352;
      tm.iris.color.setHex(eyeGlow);
      tm.iris.emissive.setHex(eyeGlow);
      tm.iris.emissiveIntensity = 1.65;

      const zMax = this.getZombieMaxHp(e.archetype);
      e.maxHealth = zMax;
      if (e.alive && (resetHp || e.health > zMax)) {
        e.health = zMax;
      }
    } else {
      e.gun.group.visible = true;
      e.root.scale.setScalar(1.0);

      // Restore normal human skin & eyes
      tm.skin.color.setHex(tm.origSkinHex);
      tm.skin.roughness = 0.72;
      tm.skin.sheenColor.setHex(0xdc8872);
      tm.skinInk.color.setHex(tm.origSkinHex);
      tm.skinInk.roughness = 0.72;
      tm.skinInk.sheenColor.setHex(0xdc8872);
      const tattooId: TattooStyleId = pal.tattoo ?? 'none';
      const inkMap = this.textures.skinTattooMaps[tattooId] ?? this.textures.skinMap;
      if (tm.skinInk.map !== inkMap) {
        tm.skinInk.map = inkMap;
        tm.skinInk.needsUpdate = true;
      }

      tm.sclera.color.setHex(0xe6e0d8);
      tm.sclera.emissive.setHex(0x000000);
      tm.sclera.emissiveIntensity = 0;

      tm.iris.color.setHex(tm.origIrisHex);
      tm.iris.emissive.setHex(0x000000);
      tm.iris.emissiveIntensity = 0;

      const baseMax = ARCHETYPE_SPECS[e.archetype].maxHp;
      e.maxHealth = baseMax;
      if (e.alive) {
        e.health = Math.min(e.health, baseMax);
      }
    }
  }

  private resolvePalette(index: number, archetype: BotArchetype, zone?: string): Palette {
    if (this.zombieMode || this.rpMode === 'zombie_horde') {
      if (archetype === 'breacher') return RP_ZOMBIE_HORDE_THEME.breacher;
      if (archetype === 'marksman') return RP_ZOMBIE_HORDE_THEME.marksman;
      return RP_ZOMBIE_HORDE_THEME.riflemen[index % RP_ZOMBIE_HORDE_THEME.riflemen.length];
    }

    if (this.prisonModeActive && zone === 'prison_guard') {
      if (archetype === 'breacher') return RP_PD_PRISON_GUARD_THEME.breacher;
      if (archetype === 'marksman') return RP_PD_PRISON_GUARD_THEME.marksman;
      return RP_PD_PRISON_GUARD_THEME.riflemen[index % RP_PD_PRISON_GUARD_THEME.riflemen.length];
    }

    let themeSet: RpFactionPaletteSet | null = null;
    if (this.rpMode === 'cops_robbers') {
      if (this.rpPlayerFaction === 'blue') {
        themeSet = RP_ARMED_ROBBERS_THEME;
      } else if (this.cityPrisonGuardsActive || this.cityPdRank === 'prison_guard') {
        themeSet = RP_PD_PRISON_GUARD_THEME;
      } else if (this.cityPdRank === 'detective') {
        themeSet = RP_PD_DETECTIVE_THEME;
      } else if (this.cityPdRank === 'swat') {
        themeSet = RP_METRO_SWAT_THEME;
      } else {
        // Street Patrol / Dispatch: patrol officers on riflemen, detectives/SWAT on specialists
        themeSet = RP_PD_STREET_PATROL_THEME;
      }
    } else if (this.rpMode === 'swat_vs_swat') {
      themeSet =
        this.rpPlayerFaction === 'blue'
          ? RP_OPFOR_BREACHERS_THEME
          : RP_SWAT_ALPHA_THEME;
    } else if (this.rpMode === 'soldier_vs_soldier') {
      themeSet =
        this.rpPlayerFaction === 'blue'
          ? RP_OPFOR_MILITIA_THEME
          : RP_RANGER_SQUAD_THEME;
    }

    if (themeSet) {
      if (archetype === 'breacher') return themeSet.breacher;
      if (archetype === 'marksman') return themeSet.marksman;
      return themeSet.riflemen[index % themeSet.riflemen.length];
    }

    return archetype === 'breacher'
      ? BREACHER_PALETTE
      : archetype === 'marksman'
        ? MARKSMAN_PALETTE
        : PALETTES[index % PALETTES.length];
  }

  private applyPaletteToEnemy(e: Enemy, pal: Palette): void {
    const tm = e.themeMats;
    const patchHex = pal.patch ?? DEFAULT_PATCH_COLOR;
    tm.uniform.color.setHex(pal.uniform);
    tm.uniform.roughness = pal.uniformRoughness ?? 1.0;
    tm.uniform.sheen = pal.uniformSheen ?? 0.54;
    setClothSheenColor(pal.uniform, tm.uniform.sheenColor, 0.36);
    tm.pants.color.setHex(pal.pants);
    setClothSheenColor(pal.pants, tm.pants.sheenColor, 0.34);
    tm.vest.color.setHex(pal.vest);
    setClothSheenColor(pal.vest, tm.vest.sheenColor, 0.3);
    tm.plate.color.setHex(pal.plate);
    setClothSheenColor(pal.plate, tm.plate.sheenColor, 0.28);
    tm.helmet.color.setHex(pal.helmet);
    tm.mask.color.setHex(pal.mask);
    setClothSheenColor(pal.mask, tm.mask.sheenColor, 0.38);
    tm.glove.color.setHex(pal.glove);
    setClothSheenColor(pal.glove, tm.glove.sheenColor, 0.28);
    tm.patch.color.setHex(patchHex);
    setClothSheenColor(patchHex, tm.patch.sheenColor, 0.32);
    tm.lens.color.setHex(pal.lens);
    tm.lens.emissive.setHex(pal.lens);
    tm.lens.emissiveIntensity =
      pal.lensEmissiveIntensity ?? DEFAULT_LENS_EMISSIVE_INTENSITY;

    // Apply procedural neck/wrist tattoo ink onto exposed dermal skin when not infected
    if (!this.zombieMode) {
      const tattooId: TattooStyleId = pal.tattoo ?? 'none';
      const inkMap = this.textures.skinTattooMaps[tattooId] ?? this.textures.skinMap;
      if (tm.skinInk.map !== inkMap) {
        tm.skinInk.map = inkMap;
        tm.skinInk.needsUpdate = true;
      }
      tm.skinInk.userData.activeTattoo = tattooId;
    }
  }

  // -------------------------------------------------------------------------
  // Building the humanoid
  // -------------------------------------------------------------------------
  private buildEnemy(index: number): Enemy {
    const archetype = ARCHETYPE_CYCLE[index % ARCHETYPE_CYCLE.length];
    const spec = ARCHETYPE_SPECS[archetype];
    const pal = this.resolvePalette(index, archetype);
    const tex = this.textures;
    const mats: THREE.Material[] = [];
    const mk = (
      color: number,
      rough = 0.85,
      metal = 0.0,
      opts?: {
        map?: THREE.Texture | null;
        normalMap?: THREE.Texture | null;
        normalScale?: number;
        roughnessMap?: THREE.Texture | null;
        side?: THREE.Side;
      }
    ): THREE.MeshStandardMaterial => {
      const ns = opts?.normalScale ?? 0.85;
      const m = new THREE.MeshStandardMaterial({
        color,
        roughness: rough,
        metalness: metal,
        map: opts?.map ?? null,
        normalMap: opts?.normalMap ?? null,
        normalScale: new THREE.Vector2(ns, ns),
        roughnessMap: opts?.roughnessMap ?? null,
        side: opts?.side ?? THREE.FrontSide,
      });
      mats.push(m);
      return m;
    };

    const mkCloth = (
      color: number,
      rough: number,
      metal: number,
      sheen: number,
      sheenRoughness: number,
      sheenLift: number,
      opts?: {
        map?: THREE.Texture | null;
        normalMap?: THREE.Texture | null;
        normalScale?: number;
        roughnessMap?: THREE.Texture | null;
        side?: THREE.Side;
      }
    ): THREE.MeshPhysicalMaterial => {
      const ns = opts?.normalScale ?? 0.9;
      const sheenColor = new THREE.Color();
      setClothSheenColor(color, sheenColor, sheenLift);
      const m = new THREE.MeshPhysicalMaterial({
        color,
        roughness: rough,
        metalness: metal,
        map: opts?.map ?? null,
        normalMap: opts?.normalMap ?? null,
        normalScale: new THREE.Vector2(ns, ns),
        roughnessMap: opts?.roughnessMap ?? null,
        side: opts?.side ?? THREE.FrontSide,
        sheen,
        sheenRoughness,
        sheenColor,
      });
      mats.push(m);
      return m;
    };

    // Real woven tactical cloth shading (ripstop uniform, Cordura vest/carrier, balaclava hood)
    const mUniform = mkCloth(pal.uniform, 1.0, 0.0, 0.52, 0.78, 0.36, {
      map: tex.ripstopMap,
      normalMap: tex.ripstopNormal,
      normalScale: 0.98,
      roughnessMap: tex.ripstopRough,
    });
    applyClothingFabricShader(mUniform, { weaveScale: 62, creaseDarken: 0.28, hemDamp: 0.22 });
    const mPants = mkCloth(pal.pants, 1.0, 0.0, 0.5, 0.8, 0.34, {
      map: tex.ripstopMap,
      normalMap: tex.ripstopNormal,
      normalScale: 0.98,
      roughnessMap: tex.ripstopRough,
    });
    applyClothingFabricShader(mPants, { weaveScale: 60, creaseDarken: 0.30, hemDamp: 0.42 });
    const mVest = mkCloth(pal.vest, 1.0, 0.02, 0.46, 0.74, 0.3, {
      map: tex.corduraMap,
      normalMap: tex.corduraNormal,
      normalScale: 1.08,
      roughnessMap: tex.corduraRough,
    });
    applyClothingFabricShader(mVest, { weaveScale: 48, creaseDarken: 0.24, hemDamp: 0.14 });
    const mPlate = mkCloth(pal.plate, 0.98, 0.04, 0.42, 0.76, 0.28, {
      map: tex.corduraMap,
      normalMap: tex.corduraNormal,
      normalScale: 1.02,
      roughnessMap: tex.corduraRough,
    });
    applyClothingFabricShader(mPlate, { weaveScale: 46, creaseDarken: 0.22, hemDamp: 0.12 });
    const mHelmet = mk(pal.helmet, 1.0, 0.05, {
      normalMap: tex.helmetNormal,
      normalScale: 0.72,
      roughnessMap: tex.helmetRough,
      side: THREE.DoubleSide,
    });
    const mMask = mkCloth(pal.mask, 1.0, 0.0, 0.56, 0.84, 0.38, {
      normalMap: tex.ripstopNormal,
      normalScale: 0.7,
      roughnessMap: tex.ripstopRough,
    });
    applyClothingFabricShader(mMask, { weaveScale: 72, creaseDarken: 0.22, hemDamp: 0.08 });
    const mGlove = mkCloth(pal.glove, 0.95, 0.04, 0.44, 0.75, 0.28, {
      normalMap: tex.corduraNormal,
      normalScale: 0.78,
      roughnessMap: tex.corduraRough,
    });
    applyClothingFabricShader(mGlove, { weaveScale: 64, creaseDarken: 0.20, hemDamp: 0.10 });
    const mBoot = mk(0x1b1814, 0.92, 0.04, {
      normalMap: tex.corduraNormal,
      normalScale: 0.85,
      roughnessMap: tex.corduraRough,
    });
    const mRubber = mk(0x111112, 0.9, 0.02);
    // Varied natural human skin tones with pre-integrated warm SSS & dermal micro-pore detail
    const skinTones = [0xd4a486, 0xc28f6e, 0xa87658, 0x845a42];
    const skinHex = skinTones[index % skinTones.length];
    const mSkin = new THREE.MeshPhysicalMaterial({
      color: skinHex,
      roughness: 0.72,
      metalness: 0.0,
      map: tex.skinMap,
      normalMap: tex.skinNormal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: tex.skinRough,
      sheen: 0.38,
      sheenRoughness: 0.65,
      sheenColor: new THREE.Color(0xdc8872),
    });
    applySkinSubsurfaceShader(mSkin, { sssStrength: 0.74, poreScale: 44 });
    mats.push(mSkin);
    const mSkinInk = mSkin.clone();
    const initTattoo: TattooStyleId = pal.tattoo ?? 'none';
    mSkinInk.map = tex.skinTattooMaps[initTattoo] ?? tex.skinMap;
    mSkinInk.userData.activeTattoo = initTattoo;
    applySkinSubsurfaceShader(mSkinInk, { sssStrength: 0.70, poreScale: 44 });
    mats.push(mSkinInk);
    const mSclera = mk(0xe6e0d8, 0.16, 0.02);
    const irisTones = [0x4c3522, 0x3b4d38, 0x3a4b5c, 0x2b1f16];
    const irisHex = irisTones[index % irisTones.length];
    const mIris = mk(irisHex, 0.18, 0.06);
    const mPupil = mk(0x09090b, 0.08, 0.1);
    const mBrow = mk(0x281e18, 0.92, 0.0);
    const mMetal = mk(0x1a1c1f, 0.62, 0.78, {
      normalMap: tex.gearNormal,
      normalScale: 0.45,
      roughnessMap: tex.gearRough,
    });
    const mBrass = mk(0x6b5c3e, 0.42, 0.7);
    const mPoly = mk(0x212327, 1.0, 0.14, {
      normalMap: tex.gearNormal,
      normalScale: 0.55,
      roughnessMap: tex.gearRough,
    });
    const mPatch = mkCloth(pal.patch ?? DEFAULT_PATCH_COLOR, 0.9, 0.0, 0.42, 0.82, 0.32, {
      normalMap: tex.corduraNormal,
      normalScale: 0.7,
    });
    const mLens = new THREE.MeshStandardMaterial({
      color: pal.lens,
      roughness: 0.1,
      metalness: 0.52,
      emissive: pal.lens,
      emissiveIntensity:
        pal.lensEmissiveIntensity ?? DEFAULT_LENS_EMISSIVE_INTENSITY,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    mLens.userData.baseOpacity = 0.44;
    mats.push(mLens);

    const geo = this.geo;
    const part = (
      parent: THREE.Object3D,
      g: THREE.BufferGeometry,
      m: THREE.Material,
      x = 0,
      y = 0,
      z = 0
    ): THREE.Mesh => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const grp = (parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Group => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      parent.add(g);
      return g;
    };

    const root = new THREE.Group();
    root.name = `enemy-${index}`;
    const pelvis = grp(root, 0, 0.95, 0);

    // --- sculpted trouser pelvis & contoured tactical battle belt ---
    const pelvisMesh = part(
      pelvis,
      geo.clothTube(
        'pelvisCloth',
        [
          { y: -0.118, rx: 0.068, rz: 0.072, zOff: -0.004, creaseAmp: 0.002, creaseFreq: 4 },
          { y: -0.072, rx: 0.132, rz: 0.138, zOff: -0.009, creaseAmp: 0.0038, creaseFreq: 6 }, // glute fullness
          { y: -0.012, rx: 0.150, rz: 0.152, zOff: -0.006, creaseAmp: 0.004, creaseFreq: 5 }, // trochanter / hip crest
          { y: 0.045, rx: 0.144, rz: 0.143, zOff: -0.002, creaseAmp: 0.0032, creaseFreq: 6 },
          { y: 0.096, rx: 0.132, rz: 0.132, creaseAmp: 0.0018, creaseFreq: 5 }, // waist blend into torso
        ],
        20,
        { capBottom: true, spiral: 2.2 }
      ),
      mPants,
      0,
      0,
      0
    );
    pelvisMesh.scale.set(1.24, 1, 0.78);

    // Contoured battle belt + Cobra quick-release buckle
    const beltMesh = part(
      pelvis,
      geo.clothTube(
        'beltContour',
        [
          { y: 0.024, rx: 0.148, rz: 0.148 },
          { y: 0.034, rx: 0.156, rz: 0.156, creaseAmp: 0.0012, creaseFreq: 8 },
          { y: 0.078, rx: 0.156, rz: 0.156, creaseAmp: 0.0012, creaseFreq: 8 },
          { y: 0.088, rx: 0.148, rz: 0.148 },
        ],
        20,
        { spiral: 0 }
      ),
      mVest,
      0,
      0,
      0
    );
    beltMesh.scale.set(1.25, 1, 0.8);
    part(pelvis, geo.roundedPouch('beltBuckle', 0.056, 0.044, 0.018, 0.25), mMetal, 0, 0.057, 0.125);
    part(pelvis, geo.roundedPouch('beltLatch', 0.024, 0.032, 0.022, 0.3), mBrass, 0, 0.057, 0.126); // buckle latch
    // Contoured belt gear: right-side polymer holster, left-side dump pouch, rear IFAK med pouch
    part(pelvis, geo.roundedPouch('holster', 0.055, 0.12, 0.075, 0.32), mPoly, 0.19, -0.015, 0.025).rotation.z = -0.1;
    part(pelvis, geo.roundedPouch('dumpPouch', 0.058, 0.112, 0.092, 0.42), mVest, -0.188, -0.01, -0.015).rotation.z = 0.08;
    part(pelvis, geo.roundedPouch('ifakPouch', 0.132, 0.095, 0.062, 0.38), mVest, 0, 0.045, -0.132); // rear IFAK
    part(pelvis, geo.roundedPouch('ifakStrap', 0.04, 0.018, 0.064, 0.32), mPoly, 0, 0.045, -0.133); // IFAK cross strap

    // --- sculpted organic combat jacket / shirt torso + contoured plate carrier ---
    const chest = grp(pelvis, 0, 0.05, 0);
    // Anatomically sculpted chest-to-waist V-taper with smooth trapezius slope & seamless hip hem
    const torsoMesh = part(
      chest,
      geo.clothTube(
        'torsoCloth',
        [
          { y: -0.096, rx: 0.141, rz: 0.142, zOff: -0.002, creaseAmp: 0.0042, creaseFreq: 6, yWave: 0.0035 }, // tapered hip-drape hem
          { y: -0.048, rx: 0.135, rz: 0.136, creaseAmp: 0.0038, creaseFreq: 6 },
          { y: 0.008, rx: 0.123, rz: 0.126, creaseAmp: 0.0048, creaseFreq: 7 }, // sculpted waist cinch
          { y: 0.072, rx: 0.129, rz: 0.133, zOff: 0.002, creaseAmp: 0.0042, creaseFreq: 6 }, // lower obliques
          { y: 0.155, rx: 0.142, rz: 0.146, zOff: 0.004, creaseAmp: 0.0034, creaseFreq: 5 }, // lower ribcage taper
          { y: 0.25, rx: 0.160, rz: 0.164, zOff: 0.007, creaseAmp: 0.0028, creaseFreq: 5 }, // mid-ribcage / lats
          { y: 0.35, rx: 0.175, rz: 0.176, zOff: 0.009, creaseAmp: 0.0024, creaseFreq: 4 }, // broad pectoral fullness
          { y: 0.426, rx: 0.178, rz: 0.170, zOff: 0.004, creaseAmp: 0.0022, creaseFreq: 5 }, // upper chest / deltoid bridge
          { y: 0.466, rx: 0.148, rz: 0.138, zOff: -0.002, creaseAmp: 0.0018, creaseFreq: 5 }, // sculpted trapezius slope
          { y: 0.498, rx: 0.104, rz: 0.099, zOff: -0.004, creaseAmp: 0.0012, creaseFreq: 5 }, // upper trapezius ridge
          { y: 0.528, rx: 0.063, rz: 0.066, zOff: -0.002 }, // seamless neck root transition
        ],
        22,
        { capBottom: false, capTop: true, spiral: 2.8 }
      ),
      mUniform,
      0,
      0,
      0
    );
    torsoMesh.scale.set(1.24, 1, 0.78);

    // Subtle sculpted anatomical collarbone, pectoral & trapezius definition (visible only for shirtless inmates)
    const bareTorsoGroup = new THREE.Group();
    bareTorsoGroup.visible = false;
    for (const sx of [-1, 1]) {
      const clav = part(bareTorsoGroup, geo.capsule(0.011, 0.095), mSkinInk, sx * 0.088, 0.468, 0.092);
      clav.rotation.z = Math.PI * 0.5 + sx * 0.15;
      clav.rotation.y = -sx * 0.24;

      const pec = part(bareTorsoGroup, geo.sphere(0.068, 12, 10), mSkinInk, sx * 0.082, 0.358, 0.102);
      pec.scale.set(1.18, 0.78, 0.42);
    }
    chest.add(bareTorsoGroup);

    // Upturned organic combat shirt stand-up collar with front zipper dip & soft rolled folds
    const collar = part(
      chest,
      geo.clothTube(
        'collarCloth',
        [
          { y: 0.494, rx: 0.068, rz: 0.07, creaseAmp: 0.0016, creaseFreq: 5 },
          { y: 0.522, rx: 0.065, rz: 0.067, creaseAmp: 0.002, creaseFreq: 6 },
          { y: 0.548, rx: 0.063, rz: 0.065, creaseAmp: 0.0018, creaseFreq: 6 },
          { y: 0.554, rx: 0.058, rz: 0.06 },
        ],
        18,
        { spiral: 1.5, vDip: 0.015 }
      ),
      mUniform,
      0,
      0,
      0
    );
    collar.scale.set(1.04, 1, 1.0);

    // Ergonomically curved, chamfered SAPI front & back armor plates hugging chest contour
    const frontPlate = part(chest, geo.curvedSapiPlate('sapiF', 0.275, 0.33, 0.038, -1), mPlate, 0, 0.31, 0.126);
    frontPlate.rotation.x = -0.06;
    const backPlate = part(chest, geo.curvedSapiPlate('sapiB', 0.275, 0.33, 0.036, 1), mPlate, 0, 0.31, -0.122);
    backPlate.rotation.x = 0.05;

    // Rounded arched padded shoulder straps + routing clips
    for (const sx of [-1, 1]) {
      const strap = part(chest, geo.paddedStrap('shoulderStrap'), mVest, sx * 0.106, 0.492, 0.0);
      strap.rotation.z = -sx * 0.18;
      part(chest, geo.roundedPouch('strapClip', 0.068, 0.02, 0.042, 0.26), mPoly, sx * 0.105, 0.455, 0.108).rotation.x = -0.25;
    }

    // Curved ergonomic MOLLE side cummerbund wrapping the flanks + contoured side plate pockets
    for (const sx of [-1, 1]) {
      const cumb = part(
        chest,
        geo.curvedCummerbund(sx < 0 ? 'cumbL' : 'cumbR', sx as 1 | -1),
        mVest,
        sx * 0.184,
        0.205,
        0.0
      );
      cumb.rotation.z = sx * 0.06;
      part(
        chest,
        geo.roundedPouch('sidePlate', 0.034, 0.115, 0.112, 0.36),
        mPlate,
        sx * 0.202,
        0.205,
        0.015
      );
    }

    // Triple contoured rifle magazine pouches on front plate + peeking curved mag tops
    for (let i = -1; i <= 1; i++) {
      const mx = i * 0.082;
      const mz = 0.158 - Math.abs(i) * 0.008;
      const pouch = part(chest, geo.roundedPouch('magPouch', 0.072, 0.135, 0.048, 0.36), mVest, mx, 0.205, mz);
      pouch.rotation.x = -0.06;
      pouch.rotation.y = i * 0.14;
      const magTop = part(chest, geo.roundedPouch('magTop', 0.054, 0.045, 0.028, 0.22), mPoly, mx, 0.282, mz - 0.003);
      magTop.rotation.x = -0.12;
      magTop.rotation.y = i * 0.14;
      const band = part(chest, geo.roundedPouch('magBand', 0.074, 0.018, 0.05, 0.32), mPoly, mx, 0.225, mz + 0.002);
      band.rotation.x = -0.06;
      band.rotation.y = i * 0.14;
    }

    // Upper chest admin pouch + subdued IR/flag Velcro patch
    part(chest, geo.roundedPouch('adminPouch', 0.148, 0.078, 0.024, 0.34), mVest, 0, 0.375, 0.145).rotation.x = -0.06;
    part(chest, geo.roundedPouch('irPatch', 0.088, 0.046, 0.008, 0.22), mPatch, 0, 0.382, 0.157).rotation.x = -0.06;

    // PRC-152 tactical radio pouch on rear-left flank + thin whip antenna + chest PTT mic
    part(chest, geo.roundedPouch('radioPouch', 0.058, 0.145, 0.05, 0.32), mPoly, -0.176, 0.29, -0.085).rotation.y = 0.25;
    const ant = part(chest, geo.cyl(0.0028, 0.0042, 0.34, 6), mMetal, -0.168, 0.525, -0.092);
    ant.rotation.x = -0.12;
    ant.rotation.z = 0.06;
    part(chest, geo.roundedPouch('pttMic', 0.036, 0.048, 0.024, 0.28), mPoly, -0.112, 0.425, 0.138);

    // Rear compact assault / hydration pack (soft pillowed Cordura profile) + drag handle
    part(chest, geo.roundedPouch('assaultPack', 0.215, 0.265, 0.076, 0.4), mVest, 0, 0.305, -0.164).rotation.x = 0.05;
    part(chest, geo.roundedPouch('packStrap', 0.18, 0.022, 0.078, 0.3), mPoly, 0, 0.36, -0.166); // compression strap
    part(chest, geo.roundedPouch('packStrap', 0.18, 0.022, 0.078, 0.3), mPoly, 0, 0.24, -0.166);
    part(chest, geo.roundedPouch('dragHandle', 0.1, 0.018, 0.026, 0.35), mPoly, 0, 0.462, -0.132); // drag handle

    // --- sculpted anatomical neck + human-scale contoured head + OPS-CORE FAST helmet ---
    const neck = grp(chest, 0, 0.52, 0);
    // Tapered sternocleidomastoid anatomical neck flowing smoothly from trapezius slope
    part(neck, geo.anatomicalNeck('neckSkin'), mSkinInk, 0, 0, 0);
    // Snug organic balaclava neck gaiter hugging the tapered neck
    part(
      neck,
      geo.clothTube(
        'gaiterCloth',
        [
          { y: -0.008, rx: 0.056, rz: 0.056, creaseAmp: 0.0022, creaseFreq: 5 },
          { y: 0.028, rx: 0.049, rz: 0.051, creaseAmp: 0.0026, creaseFreq: 6 },
          { y: 0.064, rx: 0.047, rz: 0.049, creaseAmp: 0.0022, creaseFreq: 5 },
          { y: 0.098, rx: 0.046, rz: 0.048, creaseAmp: 0.0014, creaseFreq: 4 },
        ],
        16,
        { spiral: 1.8 }
      ),
      mMask,
      0,
      0,
      0
    );
    const head = grp(neck, 0, 0.122, 0.004);

    // Unified anatomically sculpted skull (~0.155m W x 0.205m H x 0.185m D), brow ridge, nose bridge & tapered jaw/chin
    part(head, geo.balaclavaHead('balaclavaHead'), mMask, 0, 0.006, 0.0);
    // Exposed warm skin eye/brow cutout behind goggles + subtle nose bridge
    const eyeStrip = part(head, geo.goggleArc('eyeSkin', 0.082, 0.034, 1.32), mSkin, 0, 0.006, 0.005);
    eyeStrip.rotation.y = 0;
    part(head, geo.roundedPouch('noseSkin', 0.012, 0.02, 0.014, 0.42), mSkin, 0, 0.004, 0.082);

    // Expressive anatomical eyes behind tactical goggles with organic blinking eyelids & brow ridges
    const makeEye = (sx: number): { lid: THREE.Mesh; brow: THREE.Mesh } => {
      const ex = sx * 0.024;
      const ey = 0.006;
      const ez = 0.079;
      const sclera = part(head, geo.sphere(0.0095, 10, 8), mSclera, ex, ey, ez);
      sclera.scale.set(1.1, 0.85, 0.72);
      sclera.castShadow = false;
      const iris = part(head, geo.sphere(0.005, 8, 6), mIris, ex, ey, ez + 0.0048);
      iris.scale.set(1.0, 1.0, 0.45);
      iris.castShadow = false;
      const pupil = part(head, geo.sphere(0.0026, 6, 6), mPupil, ex, ey, ez + 0.0062);
      pupil.scale.set(1.0, 1.0, 0.35);
      pupil.castShadow = false;
      // Animated upper eyelid shell (scales Y smoothly to blink closed)
      const lid = part(head, geo.sphere(0.0104, 10, 6), mSkin, ex, ey + 0.0055, ez + 0.0012);
      lid.scale.set(1.14, 0.16, 0.82);
      lid.castShadow = false;
      // Expressive organic eyebrow ridge (furrows when alerted/engaged/wounded)
      const brow = part(head, geo.browArch(), mBrow, ex, ey + 0.0145, ez + 0.0036);
      brow.rotation.y = sx * 0.22;
      brow.castShadow = false;
      return { lid, brow };
    };
    const eyeL = makeEye(-1);
    const eyeR = makeEye(1);
    const eyelidL = eyeL.lid;
    const eyelidR = eyeR.lid;
    const browL = eyeL.brow;
    const browR = eyeR.brow;

    // Wraparound dark tactical goggles / eye-pro (curved frame + semi-translucent dark lens + rear strap)
    part(head, geo.goggleArc('gFrame', 0.088, 0.046, 1.82), mPoly, 0, 0.006, 0.007);
    const gLens = part(head, geo.goggleArc('gLens', 0.091, 0.036, 1.66), mLens, 0, 0.006, 0.009);
    gLens.castShadow = false;
    const gStrap = part(head, geo.goggleArc('gStrap', 0.095, 0.023, Math.PI * 1.38), mPoly, 0, 0.01, -0.004);
    gStrap.rotation.y = Math.PI;

    // OPS-CORE FAST high-cut ballistic helmet (sleek proportional fit over human-scale cranium)
    part(head, geo.fastHelmet('fastShell', 0.096), mHelmet, 0, 0.021, -0.004);
    // Front Wilcox NVG mount shroud
    part(head, geo.roundedPouch('nvgShroud', 0.044, 0.048, 0.022, 0.24), mMetal, 0, 0.064, 0.098).rotation.x = -0.22;
    part(head, geo.roundedPouch('nvgInsert', 0.028, 0.03, 0.024, 0.26), mPoly, 0, 0.064, 0.104).rotation.x = -0.22;
    // Optional stowed dual-tube NVG mount on alternating operators
    if (pal.stowedNvg) {
      part(head, geo.roundedPouch('nvgBridge', 0.024, 0.034, 0.04, 0.26), mMetal, 0, 0.10, 0.098).rotation.x = 0.45;
      for (const sx of [-1, 1]) {
        const tube = part(head, geo.cyl(0.014, 0.012, 0.068, 10), mPoly, sx * 0.028, 0.114, 0.084);
        tube.rotation.x = 0.55;
      }
    }
    // Side ARC accessory rails
    for (const sx of [-1, 1]) {
      const rail = part(head, geo.roundedPouch('arcRail', 0.014, 0.024, 0.118, 0.28), mPoly, sx * 0.091, 0.03, 0.004);
      rail.rotation.y = sx * 0.08;
      rail.rotation.x = -0.06;
    }
    // Rear counterweight battery pouch + top-rear IR strobe
    part(head, geo.roundedPouch('counterweight', 0.076, 0.04, 0.03, 0.36), mVest, 0, 0.018, -0.104).rotation.x = 0.16;
    part(head, geo.roundedPouch('irStrobe', 0.03, 0.016, 0.042, 0.3), mPoly, 0, 0.114, -0.028);
    // Peltor ComTac ear-pro headset cups nestled in the high-cut ear arches + boom mic
    for (const sx of [-1, 1]) {
      const cup = part(head, geo.sphere(0.031, 10, 8), mPoly, sx * 0.085, -0.01, -0.005);
      cup.scale.set(0.46, 1.12, 0.88);
      // ARC-rail wire mounting arm
      part(head, geo.cyl(0.0028, 0.0028, 0.038, 6), mMetal, sx * 0.092, 0.014, -0.005);
    }
    // Curved boom mic on left ear cup
    const micArm = part(head, geo.cyl(0.0028, 0.0028, 0.076, 6), mMetal, -0.068, -0.038, 0.04);
    micArm.rotation.x = Math.PI * 0.44;
    micArm.rotation.z = -0.45;
    part(head, geo.sphere(0.008, 6, 6), mRubber, -0.04, -0.048, 0.074);

    // Archetype-specific contoured silhouette accents
    if (archetype === 'breacher') {
      // Heavy ballistic face visor shield + contoured throat guard + curved armored shoulder pauldrons
      part(head, geo.goggleArc('breachVisorFrame', 0.102, 0.07, 2.02), mPlate, 0, -0.004, 0.01);
      const bvLens = part(head, geo.goggleArc('breachVisorLens', 0.105, 0.056, 1.86), mLens, 0, -0.004, 0.013);
      bvLens.castShadow = false;
      part(chest, geo.roundedPouch('throatGuard', 0.18, 0.072, 0.048, 0.36), mPlate, 0, 0.465, 0.114).rotation.x = -0.22;
      for (const sx of [-1, 1]) {
        const pauldron = part(
          chest,
          geo.curvedPauldron(sx < 0 ? 'pauldronL' : 'pauldronR', sx as 1 | -1),
          mPlate,
          sx * 0.232,
          0.42,
          0
        );
        pauldron.rotation.z = -sx * 0.16;
      }
    } else if (archetype === 'marksman') {
      // Olive/tan overwatch scrim hood drape + sculpted organic shoulder mantle & rear cape
      const hoodCrown = part(head, geo.fastHelmet('marksmanHood', 0.103), mUniform, 0, 0.026, -0.008);
      hoodCrown.scale.set(1.04, 1.03, 1.06);
      part(chest, geo.drapedMantle('marksmanMantle'), mUniform, 0, 0.502, -0.032).rotation.x = 0.06;
      part(chest, geo.drapedCape('marksmanCape'), mUniform, 0, 0.365, -0.178).rotation.x = 0.12;
    }

    // --- carved shoulders & upper arms (deltoid caps tapering into biceps/triceps) + organic forearms & gloved hands ---
    const makeArm = (side: number) => {
      const sh = grp(chest, side * 0.205, 0.438, 0);
      // Smooth medial deltoid-to-chest socket blend (keeps shoulder transition continuous during ADS/low-ready)
      const shBlend = part(sh, geo.sphere(0.056, 12, 10), mUniform, -side * 0.024, 0.008, 0.002);
      shBlend.scale.set(1.06, 0.92, 0.96);
      // Carved anatomical upper arm: rounded deltoid cap tapering organically into biceps/triceps down to elbow
      part(
        sh,
        geo.sculptedUpperArm(side < 0 ? 'uarmL' : 'uarmR', side as 1 | -1),
        mUniform,
        0,
        0,
        0
      );
      // Shoulder sleeve Velcro patch
      part(sh, geo.roundedPouch('sleevePatch', 0.012, 0.056, 0.046, 0.24), mPatch, side * 0.056, -0.09, 0);

      const el = grp(sh, 0, -L_UARM, 0);
      // Elbow cloth joint blend + contoured hard-shell tactical elbow pad
      part(el, geo.sphere(0.044, 10, 8), mUniform, 0, 0, 0);
      const epad = part(el, geo.sphere(0.044, 10, 8), mPoly, side * 0.008, -0.005, -0.024);
      epad.scale.set(0.84, 1.08, 0.62);

      // Sculpted forearm sleeve with elbow bend wrinkles & gathered/bloused wrist cuff
      part(
        el,
        geo.clothTube(
          'farmCloth',
          [
            { y: -L_FARM + 0.016, rx: 0.033, rz: 0.034, creaseAmp: 0.002, creaseFreq: 6 }, // cinched wrist cuff edge
            { y: -L_FARM + 0.036, rx: 0.04, rz: 0.041, creaseAmp: 0.0044, creaseFreq: 6 }, // gathered cuff blouse
            { y: -L_FARM * 0.62, rx: 0.038, rz: 0.04, creaseAmp: 0.003, creaseFreq: 5 }, // tapered forearm
            { y: -L_FARM * 0.28, rx: 0.046, rz: 0.048, creaseAmp: 0.0034, creaseFreq: 5 }, // forearm fullness
            { y: -0.022, rx: 0.046, rz: 0.047, creaseAmp: 0.0044, creaseFreq: 6 }, // elbow crease folds
            { y: 0.012, rx: 0.041, rz: 0.042 },
          ],
          16,
          { spiral: 3.2 }
        ),
        mUniform,
        0,
        0,
        0
      );
      // Exposed biological skin wrist transitioning naturally from gathered cuff into gloved hand
      part(el, geo.cyl(0.031, 0.03, 0.024, 10), mSkinInk, 0, -L_FARM + 0.008, 0);
      // Tactical wristwatch on left wrist
      if (side < 0) {
        part(el, geo.cyl(0.035, 0.035, 0.02, 10), mRubber, 0, -L_FARM + 0.028, 0);
      }

      const wr = grp(el, 0, -L_FARM, 0);
      // Sculpted ergonomic gloved hand (contoured palm, molded knuckle guard, anatomical thumb, curled grip fingers)
      part(wr, geo.roundedPouch('glovePalm', 0.062, 0.072, 0.034, 0.42), mGlove, 0, -0.036, 0);
      part(wr, geo.roundedPouch('knuckleGuard', 0.064, 0.018, 0.02, 0.45), mPoly, 0, -0.052, -0.012);
      const thumb = part(wr, geo.capsule(0.011, 0.024), mGlove, -side * 0.031, -0.04, 0.018);
      thumb.rotation.z = side * 0.45;
      thumb.rotation.x = -0.3;
      const fingers = part(wr, geo.roundedPouch('gloveFingers', 0.058, 0.036, 0.036, 0.44), mGlove, 0, -0.074, 0.014);
      fingers.rotation.x = -0.45;
      return { sh, el, wr };
    };
    const armL = makeArm(-1);
    const armR = makeArm(1);

    // --- organic combat trousers (tapered thighs, knee creases, cargo pockets, bloused cuffs, contoured boots) ---
    const makeLeg = (side: number) => {
      const hip = grp(pelvis, side * 0.098, -0.05, 0);
      // Hip/glute cloth join
      const hipCap = part(hip, geo.sphere(0.084, 12, 8), mPants, 0, -0.01, 0);
      hipCap.scale.set(0.98, 0.9, 1.05);
      // Sculpted organic combat trouser thigh with quad/hamstring drape & supra-knee fold creases
      const thigh = part(
        hip,
        geo.clothTube(
          'thighCloth',
          [
            { y: -L_THIGH, rx: 0.061, rz: 0.064, creaseAmp: 0.0044, creaseFreq: 6 }, // knee-top crease
            { y: -L_THIGH * 0.8, rx: 0.069, rz: 0.073, creaseAmp: 0.0054, creaseFreq: 6 }, // knee-fold bunching
            { y: -L_THIGH * 0.54, rx: 0.076, rz: 0.083, zOff: 0.004, creaseAmp: 0.0038, creaseFreq: 5 }, // mid-thigh drape
            { y: -L_THIGH * 0.24, rx: 0.084, rz: 0.09, zOff: 0.002, creaseAmp: 0.003, creaseFreq: 5 }, // upper thigh
            { y: 0.012, rx: 0.081, rz: 0.085 },
          ],
          18,
          { capTop: true, spiral: 3.0 }
        ),
        mPants,
        0,
        0,
        0
      );
      thigh.scale.set(0.97, 1, 1.03);

      // Sculpted rounded/tapered cargo trouser pockets conforming to outer thighs
      const cargo = part(
        hip,
        geo.roundedPouch(side < 0 ? 'cargoL' : 'cargoR', 0.036, 0.145, 0.118, 0.4, -side),
        mPants,
        side * 0.075,
        -0.195,
        0.008
      );
      cargo.rotation.z = -side * 0.05;
      if (side > 0) {
        // Right-thigh contoured drop-leg subload pouch + horizontal thigh retention straps
        part(hip, geo.roundedPouch('dropPouch', 0.044, 0.132, 0.096, 0.36), mVest, 0.095, -0.185, 0.015);
        part(hip, geo.cyl(0.081, 0.081, 0.02, 14), mPoly, 0, -0.15, 0).scale.set(1.0, 1, 1.08);
        part(hip, geo.cyl(0.075, 0.075, 0.02, 14), mPoly, 0, -0.23, 0).scale.set(1.0, 1, 1.08);
      }

      const knee = grp(hip, 0, -L_THIGH, 0);
      part(knee, geo.sphere(0.061, 12, 8), mPants, 0, 0, 0);
      // Hard-shell tactical knee pad (curved cap + rear straps)
      const kShell = part(knee, geo.sphere(0.056, 12, 8), mPoly, 0, 0.0, 0.048);
      kShell.scale.set(0.92, 1.12, 0.52);
      part(knee, geo.cyl(0.061, 0.061, 0.016, 14), mVest, 0, 0.026, -0.004);
      part(knee, geo.cyl(0.059, 0.059, 0.016, 14), mVest, 0, -0.026, -0.004);

      // Sculpted combat trouser calf with behind-knee creases & organic bloused ankle cuff over boot
      const shin = part(
        knee,
        geo.clothTube(
          'calfCloth',
          [
            { y: -L_SHIN + 0.012, rx: 0.047, rz: 0.049, creaseAmp: 0.0024, creaseFreq: 6 }, // tucked boot rim
            { y: -L_SHIN + 0.042, rx: 0.059, rz: 0.061, creaseAmp: 0.0058, creaseFreq: 7, yWave: 0.003 }, // bloused ankle cuff fold
            { y: -L_SHIN + 0.088, rx: 0.051, rz: 0.054, creaseAmp: 0.0046, creaseFreq: 6 }, // lower shin gather
            { y: -L_SHIN * 0.44, rx: 0.063, rz: 0.068, zOff: -0.005, creaseAmp: 0.0032, creaseFreq: 5 }, // calf swell
            { y: -L_SHIN * 0.18, rx: 0.062, rz: 0.066, creaseAmp: 0.0045, creaseFreq: 6 }, // behind-knee crease
            { y: 0.012, rx: 0.058, rz: 0.06 },
          ],
          18,
          { spiral: 3.1 }
        ),
        mPants,
        0,
        0,
        0
      );
      shin.scale.set(0.96, 1, 1.03);

      // Contoured lace-up tactical combat boot (sole bottom at ankle - 0.08 = world y 0.00)
      const ankle = grp(knee, 0, -L_SHIN, 0);
      part(
        ankle,
        geo.clothTube(
          'bootShaft',
          [
            { y: -0.044, rx: 0.052, rz: 0.056, zOff: -0.004 },
            { y: -0.005, rx: 0.049, rz: 0.052, zOff: -0.004 },
            { y: 0.042, rx: 0.051, rz: 0.053, zOff: -0.005 }, // padded ankle collar
            { y: 0.058, rx: 0.047, rz: 0.049, zOff: -0.005 },
          ],
          14,
          { spiral: 0 }
        ),
        mBoot,
        0,
        0,
        0
      );
      const vamp = part(ankle, geo.roundedPouch('bootVamp', 0.088, 0.058, 0.148, 0.42), mBoot, 0, -0.032, 0.062);
      vamp.rotation.x = 0.14;
      // Raised lace ridges across instep
      for (let li = 0; li < 4; li++) {
        part(ankle, geo.roundedPouch('bootLace', 0.044, 0.007, 0.011, 0.4), mPoly, 0, -0.002 - li * 0.012, 0.046 + li * 0.022);
      }
      // Rounded armored toe cap
      const toe = part(ankle, geo.sphere(0.047, 10, 8), mBoot, 0, -0.042, 0.132);
      toe.scale.set(0.96, 0.66, 1.18);
      // Molded ergonomic heel counter
      part(ankle, geo.roundedPouch('bootHeel', 0.086, 0.058, 0.066, 0.36), mBoot, 0, -0.036, -0.028);
      // Beveled lugged rubber outsole (bottom at -0.080 -> grounded at y = 0)
      part(ankle, geo.roundedPouch('bootSole', 0.102, 0.026, 0.268, 0.22), mRubber, 0, -0.067, 0.058);
      return { hip, knee, ankle };
    };
    const legL = makeLeg(-1);
    const legR = makeLeg(1);

    // --- weapon (compact M4/MK18, compact AK-105, marksman DMR, or tactical pistol) ---
    const pistol = archetype === 'rifleman' && index % 6 === 5;
    const akVariant = archetype === 'rifleman' && !pistol && index % 2 === 1;
    const gun = this.buildGun(chest, pistol, akVariant, archetype === 'marksman', mMetal, mPoly, mPlate);

    // --- hitboxes (dedicated invisible raycast volumes parented to animated joints) ---
    const hitboxes: THREE.Mesh[] = [];
    const hbMat = new THREE.MeshBasicMaterial({
      visible: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    });
    hbMat.userData.baseOpacity = 0;
    mats.push(hbMat);
    const hb = (
      parent: THREE.Object3D,
      g: THREE.BufferGeometry,
      zone: 'head' | 'torso' | 'limb',
      x: number,
      y: number,
      z: number
    ) => {
      const m = new THREE.Mesh(g, hbMat);
      m.position.set(x, y, z);
      m.visible = true;
      m.matrixAutoUpdate = true;
      m.castShadow = false;
      m.receiveShadow = false;
      m.userData.hitZone = zone;
      m.userData.enemyId = `enemy-${index}`;
      m.name = `hitbox-${zone}`;
      parent.add(m);
      hitboxes.push(m);
    };
    // Generous 0.15m radius head volume + overlapping chest/abdomen capsules + full limb capsules
    hb(head, geo.sphere(0.15, 10, 8), 'head', 0, 0.015, 0);
    hb(chest, geo.capsule(0.22, 0.34), 'torso', 0, 0.26, 0);
    hb(pelvis, geo.capsule(0.2, 0.12), 'torso', 0, -0.02, 0);
    for (const arm of [armL, armR]) {
      hb(arm.sh, geo.capsule(0.068, L_UARM - 0.08), 'limb', 0, -L_UARM / 2, 0);
      hb(arm.el, geo.capsule(0.06, L_FARM - 0.04), 'limb', 0, -L_FARM / 2 - 0.02, 0);
    }
    for (const leg of [legL, legR]) {
      hb(leg.hip, geo.capsule(0.1, L_THIGH - 0.14), 'limb', 0, -L_THIGH / 2, 0);
      hb(leg.knee, geo.capsule(0.08, L_SHIN - 0.1), 'limb', 0, -L_SHIN / 2 - 0.02, 0);
    }

    // --- death joints ---
    const mkJoint = (obj: THREE.Object3D, stiff = 18): Joint => ({
      obj,
      ang: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      target: new THREE.Vector3(),
      stiff,
    });
    const joints: Joint[] = [
      mkJoint(chest, 10),
      mkJoint(neck, 8),
      mkJoint(armL.sh, 6),
      mkJoint(armR.sh, 6),
      mkJoint(armL.el, 7),
      mkJoint(armR.el, 7),
      mkJoint(legL.hip, 9),
      mkJoint(legR.hip, 9),
      mkJoint(legL.knee, 9),
      mkJoint(legR.knee, 9),
    ];

    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !o.userData.hitZone) {
        o.castShadow = true;
      }
    });

    const enemy: Enemy = {
      id: `enemy-${index}`,
      index,
      archetype,
      palette: pal,
      themeMats: {
        uniform: mUniform,
        pants: mPants,
        vest: mVest,
        plate: mPlate,
        helmet: mHelmet,
        mask: mMask,
        glove: mGlove,
        patch: mPatch,
        lens: mLens,
        skin: mSkin,
        skinInk: mSkinInk,
        sclera: mSclera,
        iris: mIris,
        origSkinHex: skinHex,
        origIrisHex: irisHex,
      },
      root,
      pelvis,
      chest,
      neck,
      head,
      shoulderL: armL.sh,
      shoulderR: armR.sh,
      elbowL: armL.el,
      elbowR: armR.el,
      hipL: legL.hip,
      hipR: legR.hip,
      kneeL: legL.knee,
      kneeR: legR.knee,
      ankleL: legL.ankle,
      ankleR: legR.ankle,
      gun,
      handR: armR.wr,
      torsoMesh,
      bareTorsoGroup,
      prisonStyle: null,
      eyelidL,
      eyelidR,
      browL,
      browR,
      materials: mats,
      hitboxes,
      home: new THREE.Vector3(),
      patrolRoute: [],
      patrolIndex: 0,
      zone: '',
      alive: true,
      health: spec.maxHp,
      maxHealth: spec.maxHp,
      mode: 'patrol',
      yaw: 0,
      vel: new THREE.Vector3(),
      knock: new THREE.Vector3(),
      walkPhase: Math.random(),
      svx: 0,
      svz: 0,
      gaitW: 0,
      recoil: 0,
      prevFlash: 0,
      lookYaw: 0,
      crouch: 0,
      crouchTarget: 0,
      aimBlend: 0,
      flinchT: 0,
      flinchDir: new THREE.Vector2(),
      suppressT: 0,
      blindTimer: 0,
      hasLOS: false,
      losTimer: Math.random() * 0.15,
      lostLOSFor: 0,
      reactionT: 0,
      timeOnTarget: 0,
      burstLeft: 0,
      shotTimer: 0,
      burstPause: 0.5,
      burstsDone: 0,
      strafeDir: Math.random() < 0.5 ? -1 : 1,
      strafeT: 1,
      lastKnown: new THREE.Vector3(),
      alertT: 0,
      waypoint: null,
      waypointBuf: new THREE.Vector3(),
      idleT: rand(0.5, 3),
      stuckT: 0,
      repathT: 0,
      repathDir: new THREE.Vector3(),
      lastPos: new THREE.Vector3(),
      shoutCd: 0,
      flashT: 0,
      netFiringT: 0,
      respawnTimer: -1,
      scanPhase: Math.random() * 6,
      blinkTimer: rand(1.2, 4.8),
      blinkPhase: 0,
      breathPhase: Math.random() * Math.PI * 2,
      lodBreathWave: 0,
      lodBreathAmp: 1,
      lodShoulderSway: 0,
      scanTargetYaw: 0,
      scanTargetPitch: 0,
      scanHoldT: rand(0.8, 2.5),
      scanYaw: 0,
      scanPitch: 0,
      weightShiftTarget: index % 2 === 0 ? 0.75 : -0.75,
      weightShiftCur: 0,
      weightShiftHoldT: rand(1.5, 4.0),
      limpSide: index % 2 === 0 ? 1 : -1,
      netTargetPos: new THREE.Vector3(),
      netTargetYaw: 0,
      netInitialized: false,
      netAlerted: false,
      cover: null,
      coverPoint: new THREE.Vector3(),
      coverPhase: 'move',
      coverT: 0,
      peeks: 0,
      peekSide: 1,
      coverCd: 0,
      flankTarget: null,
      flankBuf: new THREE.Vector3(),
      joints,
      deadT: 0,
      toppleAng: 0,
      toppleVel: 0,
      toppleAxis: new THREE.Vector3(1, 0, 0),
      fallDir: new THREE.Vector3(0, 0, 1),
      slide: new THREE.Vector3(),
      settled: false,
      zombieMeleeCd: 0,
      zombieGroanCd: rand(1.2, 5.5),
      zombieAttackAnimT: 0,
      zombieTiltSign: index % 2 === 0 ? 1 : -1,
    };
    if (this.zombieMode) {
      this.applyZombieVisuals(enemy, true);
    }
    return enemy;
  }

  private buildGun(
    parent: THREE.Object3D,
    pistol: boolean,
    akVariant: boolean,
    marksmanDmr: boolean,
    mMetal: THREE.Material,
    mPoly: THREE.Material,
    mAccent: THREE.Material
  ): GunRig {
    const geo = this.geo;
    const g = new THREE.Group();
    parent.add(g);
    const add = (geom: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0) => {
      const mesh = new THREE.Mesh(geom, m);
      mesh.position.set(x, y, z);
      mesh.rotation.x = rx;
      mesh.castShadow = true;
      g.add(mesh);
      return mesh;
    };
    let muzzleZ: number;
    const gripR = new THREE.Vector3();
    const gripL = new THREE.Vector3();

    if (!pistol && !akVariant) {
      // Compact M4 / MK18 carbine or long-barrel Marksman DMR silhouette
      add(geo.box(0.044, 0.056, 0.24), mMetal, 0, 0.008, 0.06); // upper receiver
      add(geo.box(0.042, 0.046, 0.16), mMetal, 0, -0.022, 0.05); // lower receiver + magwell
      add(geo.box(0.036, 0.014, marksmanDmr ? 0.56 : 0.44), mMetal, 0, 0.041, marksmanDmr ? 0.22 : 0.16); // top Picatinny rail
      // Slotted M-LOK handguard + angled foregrip + side PEQ-15 laser box
      add(geo.box(0.048, 0.052, marksmanDmr ? 0.34 : 0.23), mPoly, 0, 0.006, marksmanDmr ? 0.35 : 0.295);
      add(geo.box(0.032, 0.038, 0.075), mAccent, 0, -0.03, 0.275, 0.28); // angled foregrip
      add(geo.box(0.026, 0.026, 0.08), mAccent, -0.032, 0.022, 0.34); // PEQ box
      // Free-float barrel + flash hider / long DMR suppressor
      if (marksmanDmr) {
        add(geo.cyl(0.0095, 0.011, 0.34, 10), mMetal, 0, 0.01, 0.64).rotation.x = Math.PI / 2;
        add(geo.cyl(0.016, 0.016, 0.14, 10), mAccent, 0, 0.01, 0.85).rotation.x = Math.PI / 2;
      } else {
        add(geo.cyl(0.009, 0.01, 0.17, 10), mMetal, 0, 0.01, 0.485).rotation.x = Math.PI / 2;
        add(geo.cyl(0.015, 0.015, 0.075, 10), mMetal, 0, 0.01, 0.595).rotation.x = Math.PI / 2;
      }
      // Buffer tube + collapsible crane stock + rubber buttpad
      add(geo.cyl(0.015, 0.015, 0.16, 10), mMetal, 0, 0.01, -0.14).rotation.x = Math.PI / 2;
      add(geo.box(0.044, 0.088, 0.14), mPoly, 0, -0.014, -0.185);
      add(geo.box(0.048, 0.105, 0.02), mPoly, 0, -0.016, -0.258);
      // Ergonomic pistol grip + trigger guard
      add(geo.box(0.032, 0.098, 0.046), mPoly, 0, -0.076, -0.022, -0.34);
      add(geo.box(0.016, 0.01, 0.055), mMetal, 0, -0.055, 0.025);
      // Magazine (20-round straight DMR mag or curved 30-round STANAG)
      if (marksmanDmr) {
        add(geo.box(0.034, 0.11, 0.068), mMetal, 0, -0.085, 0.1, 0.04);
      } else {
        add(geo.box(0.032, 0.085, 0.058), mMetal, 0, -0.08, 0.102, 0.08);
        add(geo.box(0.031, 0.085, 0.056), mMetal, 0, -0.148, 0.122, 0.3);
      }
      // Optic: magnified LPVO tube for marksman, holographic red-dot for carbine
      if (marksmanDmr) {
        add(geo.cyl(0.019, 0.019, 0.24, 12), mMetal, 0, 0.074, 0.08).rotation.x = Math.PI / 2;
        add(geo.cyl(0.024, 0.021, 0.065, 12), mMetal, 0, 0.074, 0.205).rotation.x = Math.PI / 2;
        add(geo.box(0.024, 0.028, 0.11), mPoly, 0, 0.054, 0.075);
      } else {
        add(geo.box(0.038, 0.044, 0.078), mPoly, 0, 0.068, 0.065);
        add(geo.box(0.028, 0.026, 0.02), mAccent, 0, 0.066, 0.065);
        add(geo.box(0.018, 0.026, 0.022), mMetal, 0, 0.058, 0.385); // front sight
      }
      muzzleZ = marksmanDmr ? 0.93 : 0.64;
      gripR.set(0, -0.078, -0.025);
      gripL.set(-0.01, -0.03, marksmanDmr ? 0.29 : 0.255);
    } else if (!pistol && akVariant) {
      // Compact AK-105 tactical carbine silhouette
      add(geo.box(0.042, 0.062, 0.25), mMetal, 0, 0.002, 0.065); // stamped steel receiver
      add(geo.box(0.038, 0.024, 0.21), mMetal, 0, 0.04, 0.055); // ribbed dust cover
      // Polymer handguard + iconic upper gas tube
      add(geo.box(0.044, 0.044, 0.19), mPoly, 0, -0.004, 0.28);
      add(geo.cyl(0.011, 0.011, 0.18, 10), mMetal, 0, 0.032, 0.285).rotation.x = Math.PI / 2;
      // Barrel + front sight triangle + AK booster brake
      add(geo.cyl(0.0095, 0.0105, 0.19, 10), mMetal, 0, 0.005, 0.47).rotation.x = Math.PI / 2;
      add(geo.box(0.018, 0.046, 0.028), mMetal, 0, 0.034, 0.48); // front sight post
      add(geo.cyl(0.014, 0.016, 0.062, 10), mMetal, 0, 0.005, 0.585).rotation.x = Math.PI / 2; // booster
      // Side-folding tactical polymer stock
      add(geo.box(0.034, 0.024, 0.19), mPoly, 0, 0.01, -0.155);
      add(geo.box(0.034, 0.022, 0.19), mPoly, 0, -0.034, -0.155, 0.12);
      add(geo.box(0.042, 0.105, 0.024), mPoly, 0, -0.018, -0.252);
      // Pistol grip
      add(geo.box(0.032, 0.098, 0.044), mPoly, 0, -0.075, -0.02, -0.32);
      // Iconic curved 30-round AK banana magazine (two-segment curve)
      add(geo.box(0.032, 0.092, 0.058), mPoly, 0, -0.082, 0.11, 0.2);
      add(geo.box(0.031, 0.095, 0.056), mPoly, 0, -0.156, 0.15, 0.46);
      // Compact red-dot optic on side rail
      add(geo.cyl(0.018, 0.018, 0.078, 10), mMetal, 0, 0.072, 0.065).rotation.x = Math.PI / 2;
      add(geo.box(0.022, 0.024, 0.038), mMetal, 0, 0.054, 0.065);
      muzzleZ = 0.625;
      gripR.set(0, -0.078, -0.022);
      gripL.set(-0.01, -0.03, 0.25);
    } else {
      // Compact tactical sidearm with suppressor & micro red-dot
      add(geo.box(0.03, 0.038, 0.19), mMetal, 0, 0.006, 0.085); // slide
      add(geo.box(0.032, 0.026, 0.15), mPoly, 0, -0.026, 0.07); // frame
      add(geo.box(0.03, 0.102, 0.044), mPoly, 0, -0.08, -0.008, -0.22); // grip
      add(geo.box(0.024, 0.02, 0.036), mPoly, 0, 0.034, 0.025); // micro RMR optic
      add(geo.cyl(0.012, 0.012, 0.08, 10), mMetal, 0, 0.005, 0.215).rotation.x = Math.PI / 2; // suppressor
      muzzleZ = 0.26;
      gripR.set(0.0, -0.08, -0.01);
      gripL.set(-0.018, -0.088, 0.012);
    }

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.008, muzzleZ);
    g.add(muzzle);

    // Muzzle flash: crossed planes aligned right at barrel tip
    const flash = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.22), this.flashMat);
    flash.position.set(0, 0.008, muzzleZ + 0.06);
    flash.rotation.y = Math.PI / 2;
    const flash2 = new THREE.Mesh(flash.geometry, this.flashMat);
    flash2.rotation.z = Math.PI / 2;
    flash.add(flash2);
    flash.visible = false;
    flash.castShadow = false;
    g.add(flash);
    this.geoExtra.push(flash.geometry);
    return { group: g, muzzle, flash, gripR, gripL, pistol };
  }
  private geoExtra: THREE.BufferGeometry[] = [];

  // -------------------------------------------------------------------------
  // Spawning
  // -------------------------------------------------------------------------
  private static readonly SPAWN_CANDIDATES: Array<[number, number]> = [
    [-9, -11],
    [9, -11.5],
    [14, -7],
    [-14, -3],
    [0, -9],
    [-12, 9],
    [14, 7],
    [-7, -3],
    [7, -5],
    [-15, -10],
    [15, -11],
  ];

  private placeAtProvisionalSpawns(): void {
    const c = EnemyManager.SPAWN_CANDIDATES;
    this.enemies.forEach((e, i) => {
      const pt = c[i % c.length];
      this.placeEnemy(e, new THREE.Vector3(pt[0], 0, pt[1]));
    });
  }

  /**
   * Pick an unoccupied spawn point preferably >12m from the player and place `e` there.
   */
  private spawnReinforcement(e: Enemy): void {
    const player = this.lastPlayerPos;
    const customSpawns = this.getCustomSpawns();

    interface Candidate {
      pos: THREE.Vector3;
      spec?: EnemySpawnSpec;
      distToPlayer: number;
      occupied: boolean;
    }

    const candidates: Candidate[] = [];
    const isOccupied = (px: number, pz: number): boolean => {
      for (const o of this.enemies) {
        if (o === e || !o.alive) continue;
        const dx = o.root.position.x - px;
        const dz = o.root.position.z - pz;
        if (dx * dx + dz * dz < 3.5 * 3.5) return true;
      }
      return false;
    };

    if (customSpawns && customSpawns.length > 0) {
      for (const spec of customSpawns) {
        const [sx, sy, sz] = spec.position;
        const free = this.findFree(sx, sz, ENEMY_RADIUS + 0.05);
        const pos = free ? new THREE.Vector3(free.x, sy, free.z) : new THREE.Vector3(sx, sy, sz);
        candidates.push({
          pos,
          spec,
          distToPlayer: Math.hypot(pos.x - player.x, pos.z - player.z),
          occupied: isOccupied(pos.x, pos.z),
        });
      }
    } else if (this.spawnPoints.length > 0) {
      for (const sp of this.spawnPoints) {
        candidates.push({
          pos: sp.clone(),
          distToPlayer: Math.hypot(sp.x - player.x, sp.z - player.z),
          occupied: isOccupied(sp.x, sp.z),
        });
      }
    } else {
      for (const [cx, cz] of EnemyManager.SPAWN_CANDIDATES) {
        const free = this.findFree(cx, cz, ENEMY_RADIUS + 0.05) ?? new THREE.Vector3(cx, 0, cz);
        candidates.push({
          pos: free,
          distToPlayer: Math.hypot(free.x - player.x, free.z - player.z),
          occupied: isOccupied(free.x, free.z),
        });
      }
    }

    // Tier 1: unoccupied AND > 12m from player
    let pool = candidates.filter((c) => !c.occupied && c.distToPlayer > REINFORCEMENT_MIN_PLAYER_DIST);
    // Tier 2: any unoccupied, sorted farthest from player
    if (pool.length === 0) {
      pool = candidates
        .filter((c) => !c.occupied)
        .sort((a, b) => b.distToPlayer - a.distToPlayer)
        .slice(0, 3);
    }
    // Tier 3: farthest candidate overall
    if (pool.length === 0 && candidates.length > 0) {
      pool = [...candidates].sort((a, b) => b.distToPlayer - a.distToPlayer).slice(0, 2);
    }

    const picked = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : null;
    if (picked) {
      if (picked.spec) {
        e.zone = picked.spec.zone;
        e.patrolRoute = picked.spec.patrol.map(([px, py, pz]) => new THREE.Vector3(px, py, pz));
        e.patrolIndex = 0;
      }
      this.placeEnemy(e, picked.pos);
    } else {
      this.placeEnemy(e, e.home.clone());
    }
    this.applyPrisonRoleToEnemy(e);
  }

  private computeSpawns(): void {
    const customSpawns = this.getCustomSpawns();
    if (customSpawns) {
      this.updateBounds();
      const chosen: THREE.Vector3[] = [];
      this.enemies.forEach((e, i) => {
        const spec = customSpawns[i % customSpawns.length];
        const [sx, sy, sz] = spec.position;
        const free = this.findFree(sx, sz, ENEMY_RADIUS + 0.05);
        const pos = free
          ? new THREE.Vector3(free.x, sy, free.z)
          : new THREE.Vector3(sx, sy, sz);
        chosen.push(pos);
        e.zone = spec.zone;
        e.patrolRoute = spec.patrol.map(([px, py, pz]) => new THREE.Vector3(px, py, pz));
        e.patrolIndex = 0;
        this.placeEnemy(e, pos);
        this.applyPrisonRoleToEnemy(e);
      });
      this.spawnPoints = chosen;
      this.spawnsReady = true;
      this.syncHitboxes();
      return;
    }

    const playerSpawn = this.getPlayerSpawn();
    const chosen: THREE.Vector3[] = [];
    for (const [cx, cz] of EnemyManager.SPAWN_CANDIDATES) {
      if (chosen.length >= this.enemies.length) break;
      const p = this.findFree(cx, cz, 0.55);
      if (!p) continue;
      if (p.distanceTo(playerSpawn) < 9) continue;
      if (chosen.some((o) => o.distanceTo(p) < 5)) continue;
      chosen.push(p);
    }
    // fallback: random search
    let guard = 0;
    while (chosen.length < this.enemies.length && guard++ < 400) {
      const p = this.findFree(rand(-15, 15), rand(-12, 8), 0.55);
      if (p && p.distanceTo(playerSpawn) > 9 && !chosen.some((o) => o.distanceTo(p) < 3)) chosen.push(p);
    }
    this.spawnPoints = chosen;
    this.spawnsReady = true;
    this.enemies.forEach((e, i) => {
      const p = chosen[i % Math.max(1, chosen.length)] ?? new THREE.Vector3(0, 0, -8);
      e.zone = '';
      e.patrolRoute = [];
      e.patrolIndex = 0;
      this.placeEnemy(e, p);
      this.applyPrisonRoleToEnemy(e);
    });
    this.syncHitboxes();
  }

  private findFree(x: number, z: number, r: number, out?: THREE.Vector3): THREE.Vector3 | null {
    if (!this.blockedAt(x, z, r)) return out ? out.set(x, 0, z) : new THREE.Vector3(x, 0, z);
    for (let ring = 1; ring <= 8; ring++) {
      const rad = ring * 0.5;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const px = x + Math.cos(a) * rad;
        const pz = z + Math.sin(a) * rad;
        if (!this.blockedAt(px, pz, r)) return out ? out.set(px, 0, pz) : new THREE.Vector3(px, 0, pz);
      }
    }
    return null;
  }

  private placeEnemy(e: Enemy, p: THREE.Vector3): void {
    const playerSpawn = this.getPlayerSpawn();
    e.home.copy(p);
    e.root.position.copy(p);
    e.yaw = Math.atan2(playerSpawn.x - p.x, playerSpawn.z - p.z) + rand(-1.2, 1.2);
    e.root.rotation.set(0, e.yaw, 0);
    e.lastPos.copy(p);
  }

  private restoreEnemy(e: Enemy): void {
    const spec = ARCHETYPE_SPECS[e.archetype];
    e.alive = true;
    const maxHp = this.zombieMode
      ? this.getZombieMaxHp(e.archetype)
      : spec.maxHp;
    e.maxHealth = maxHp;
    e.health = maxHp;
    e.mode = this.zombieMode ? 'engage' : 'patrol';
    e.vel.set(0, 0, 0);
    e.knock.set(0, 0, 0);
    e.crouch = 0;
    e.crouchTarget = 0;
    e.aimBlend = 0;
    e.flinchT = 0;
    e.suppressT = 0;
    e.blindTimer = 0;
    e.hasLOS = false;
    e.lostLOSFor = 0;
    e.reactionT = 0;
    e.timeOnTarget = 0;
    e.burstLeft = 0;
    e.burstPause = 0.5;
    e.burstsDone = 0;
    e.waypoint = null;
    e.patrolIndex = 0;
    e.idleT = rand(0.5, 3);
    e.stuckT = 0;
    e.repathT = 0;
    e.flashT = 0;
    e.netFiringT = 0;
    e.respawnTimer = -1;
    e.netInitialized = false;
    e.netAlerted = false;
    e.cover = null;
    e.flankTarget = null;
    e.deadT = 0;
    e.toppleAng = 0;
    e.settled = false;
    e.zombieMeleeCd = 0;
    e.zombieGroanCd = rand(1.0, 5.0);
    e.zombieAttackAnimT = 0;
    e.root.visible = true;
    e.root.quaternion.identity();
    e.root.scale.setScalar(
      this.zombieMode && e.archetype === 'marksman' ? 1.16 : 1.0
    );
    e.gun.flash.visible = false;
    // Re-attach gun to chest
    e.chest.attach(e.gun.group);
    e.gun.group.rotation.set(0, 0, 0);
    e.gun.group.visible = !this.zombieMode && !this.isPrisonInmate(e);
    for (const m of e.materials) {
      const baseOp = typeof m.userData.baseOpacity === 'number' ? m.userData.baseOpacity : 1;
      m.transparent = baseOp < 1;
      m.opacity = baseOp;
    }
    for (const j of e.joints) {
      j.obj.rotation.set(0, 0, 0);
      j.obj.quaternion.identity();
    }
    e.pelvis.position.y = 0.95;
    e.pelvis.rotation.set(0, 0, 0);
    e.chest.rotation.set(0, 0, 0);
    e.torsoMesh.scale.set(1.24, 1, 0.78);
    e.shoulderL.position.y = 0.44;
    e.shoulderR.position.y = 0.44;
    e.eyelidL.scale.set(1.14, 0.16, 0.82);
    e.eyelidR.scale.set(1.14, 0.16, 0.82);
    e.eyelidL.position.y = 0.0115;
    e.eyelidR.position.y = 0.0115;
    e.blinkTimer = rand(2.5, 5.5);
    e.blinkPhase = 0;
    e.scanYaw = 0;
    e.scanPitch = 0;
    e.scanTargetYaw = 0;
    e.scanTargetPitch = 0;
    e.scanHoldT = rand(0.8, 2.4);
    e.weightShiftCur = 0;
    e.weightShiftHoldT = rand(1.5, 3.8);
  }

  private syncHitboxes(): void {
    const list: THREE.Object3D[] = [];
    let alive = 0;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      alive++;
      for (const h of e.hitboxes) {
        h.visible = true;
        h.matrixAutoUpdate = true;
        list.push(h);
      }
    }
    this.hitboxes.length = 0;
    for (const h of list) this.hitboxes.push(h);
    this.aliveCount = alive;
  }

  // -------------------------------------------------------------------------
  // Collision helpers
  // -------------------------------------------------------------------------
  private refreshRelevant(colliders: ColliderBox[]): void {
    if (this.relevantSrc === colliders && this.relevantLen === colliders.length) return;
    this.relevantSrc = colliders;
    this.relevantLen = colliders.length;
    this.relevant = colliders.filter((c) => c.box.min.y < 1.4 && c.box.max.y > 0.25);
    this.spawnsReady = this.spawnsReady && this.spawnPoints.length > 0;
  }

  private blockedAt(x: number, z: number, r: number): boolean {
    if (
      x < this.boundsMinX ||
      x > this.boundsMaxX ||
      z < this.boundsMinZ ||
      z > this.boundsMaxZ
    ) {
      return true;
    }
    for (const c of this.relevant) {
      const b = c.box;
      const cx = clamp(x, b.min.x, b.max.x);
      const cz = clamp(z, b.min.z, b.max.z);
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  private blockedAtForEnemy(e: Enemy, x: number, z: number, r: number): boolean {
    if (this.blockedAt(x, z, r)) return true;
    if (this.prisonModeActive && this.prisonBounds && !this.zombieMode) {
      if (this.isOutsidePrisonBot(e)) {
        // Outside street cops/NPCs are strictly forbidden from entering PRISON_BOUNDS
        if (this.isPointInPrison(x, z, r + 0.35)) return true;
      } else if (
        (this.isPrisonGuard(e) || this.isPrisonInmate(e)) &&
        this.isPointInPrison(e.home.x, e.home.z, 0.5)
      ) {
        // Prison guards & inmates stay strictly inside PRISON_BOUNDS
        if (!this.isPointInPrison(x, z, -r)) return true;
      }
    }
    return false;
  }

  /** Move with axis-separated sliding. Returns distance actually moved. */
  private tryMove(e: Enemy, dx: number, dz: number): number {
    const p = e.root.position;
    const ox = p.x;
    const oz = p.z;
    if (!this.blockedAtForEnemy(e, p.x + dx, p.z, ENEMY_RADIUS)) p.x += dx;
    if (!this.blockedAtForEnemy(e, p.x, p.z + dz, ENEMY_RADIUS)) p.z += dz;
    // Escape if overlapping (e.g. due to knockback)
    if (this.blockedAt(p.x, p.z, ENEMY_RADIUS * 0.8)) {
      const f = this.findFree(p.x, p.z, ENEMY_RADIUS, _vFree);
      if (f && !this.blockedAtForEnemy(e, f.x, f.z, ENEMY_RADIUS)) {
        p.x = f.x;
        p.z = f.z;
      }
    }
    return Math.hypot(p.x - ox, p.z - oz);
  }

  /** Pick a heading near `dir` that is free ahead; simple whisker steering. */
  private steer(e: Enemy, dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const p = e.root.position;
    const base = Math.atan2(dir.x, dir.z);
    // prefer previous avoidance side first
    for (let i = 0; i < STEER_OFFSETS.length; i++) {
      const a = base + STEER_OFFSETS[i];
      const sx = Math.sin(a);
      const sz = Math.cos(a);
      if (!this.blockedAtForEnemy(e, p.x + sx * 0.9, p.z + sz * 0.9, ENEMY_RADIUS) &&
          !this.blockedAtForEnemy(e, p.x + sx * 0.45, p.z + sz * 0.45, ENEMY_RADIUS)) {
        return out.set(sx, 0, sz);
      }
    }
    return out.copy(dir);
  }

  /** Move toward target with steering + stuck detection. Returns true if arrived. */
  private moveTo(e: Enemy, target: THREE.Vector3, speed: number, dt: number, arrive = 0.4): boolean {
    const p = e.root.position;
    const dir = _v4.set(target.x - p.x, 0, target.z - p.z);
    const dist = dir.length();
    if (dist < arrive) {
      e.vel.multiplyScalar(0.6);
      return true;
    }
    dir.multiplyScalar(1 / dist);
    const heading = _v3;
    if (e.repathT > 0) {
      e.repathT -= dt;
      heading.copy(e.repathDir);
    } else {
      this.steer(e, dir, heading);
    }
    const sp = Math.min(speed, dist / Math.max(dt, 0.001));
    e.vel.x = damp(e.vel.x, heading.x * sp, 10, dt);
    e.vel.z = damp(e.vel.z, heading.z * sp, 10, dt);
    this.integrate(e, dt, speed);
    return false;
  }

  /** Apply velocity (+knock) with collisions and stuck timer. */
  private integrate(e: Enemy, dt: number, wantSpeed: number): void {
    const dx = (e.vel.x + e.knock.x) * dt;
    const dz = (e.vel.z + e.knock.z) * dt;
    const moved = this.tryMove(e, dx, dz);
    const want = Math.hypot(e.vel.x, e.vel.z) * dt;
    if (wantSpeed > 0.5 && want > 1e-4 && moved < want * 0.3) {
      e.stuckT += dt;
      if (e.stuckT > 0.6) {
        // re-path: pick a random free direction for a moment
        e.stuckT = 0;
        const base = Math.atan2(e.vel.x, e.vel.z) + (Math.random() < 0.5 ? 1 : -1) * rand(1.0, 2.4);
        e.repathDir.set(Math.sin(base), 0, Math.cos(base));
        e.repathT = rand(0.5, 1.1);
        e.strafeDir *= -1;
        e.waypoint = null;
      }
    } else {
      e.stuckT = Math.max(0, e.stuckT - dt);
    }
  }

  // -------------------------------------------------------------------------
  // AI
  // -------------------------------------------------------------------------
  private updateAlive(
    e: Enemy,
    dt: number,
    elapsed: number,
    player: THREE.Vector3,
    meshes: THREE.Object3D[],
    fire: (o: THREE.Vector3, d: THREE.Vector3) => void
  ): void {
    const spec = ARCHETYPE_SPECS[e.archetype];
    const p = e.root.position;
    e.shoutCd = Math.max(0, e.shoutCd - dt);
    e.coverCd = Math.max(0, e.coverCd - dt);
    e.suppressT = Math.max(0, e.suppressT - dt);
    e.flinchT = Math.max(0, e.flinchT - dt);
    e.blindTimer = Math.max(0, e.blindTimer - dt);
    e.knock.multiplyScalar(Math.exp(-7 * dt));

    const toPlayer = _v1.set(player.x - p.x, 0, player.z - p.z);
    const dist = toPlayer.length();
    if (dist > 1e-3) toPlayer.multiplyScalar(1 / dist);

    if (this.zombieMode) {
      this.updateZombieAI(e, dt, elapsed, player, dist, toPlayer, fire);
      return;
    }

    // --- perception (staggered LOS) ---
    const nonHostile = this.isBotNonHostileToPlayer(e, player);
    if (nonHostile) {
      e.mode = 'patrol';
      e.hasLOS = false;
      e.burstLeft = 0;
      e.alertT = 0;
      e.flankTarget = null;
      e.cover = null;
    } else {
      e.losTimer -= dt;
      if (e.losTimer <= 0) {
        e.losTimer = 0.12 + Math.random() * 0.06;
        let see = false;
        if (e.blindTimer <= 0.35 && dist < Math.max(MAX_SIGHT, spec.sightRange)) {
          const fx = Math.sin(e.yaw);
          const fz = Math.cos(e.yaw);
          const dot = fx * toPlayer.x + fz * toPlayer.z;
          const inFov = e.mode === 'patrol' ? dot > 0.3 || dist < 4 : dot > -0.3 || e.mode === 'engage' || e.mode === 'cover';
          if (inFov && dist < spec.sightRange) see = this.hasLineOfSight(e, player, meshes);
        }
        if (see && !e.hasLOS && e.mode !== 'engage' && !(e.mode === 'cover')) {
          this.beginEngage(e, player);
        }
        if (see && e.mode === 'cover' && !e.hasLOS) e.reactionT = Math.min(e.reactionT, rand(0.2, 0.4));
        e.hasLOS = see;
        // Passive hearing: footsteps at short range
        if (!see && dist < 9 && e.mode === 'patrol') this.becomeAware(e, player, false);
      }
    }
    if (e.blindTimer > 0.35) {
      e.hasLOS = false;
    }
    if (e.hasLOS) {
      e.lastKnown.copy(player);
      e.lostLOSFor = 0;
    } else {
      e.lostLOSFor += dt;
    }

    // --- mode logic ---
    let moveSpeed = 0;
    let faceYaw = e.yaw;
    let turnRate = 3;
    let wantAim = 0;
    e.crouchTarget = 0;

    if (e.blindTimer > 0.35) {
      // Disoriented / blinded stagger: slow stumble, lowered weapon, head flinching
      wantAim = 0.12;
      turnRate = 2.4;
      e.crouchTarget = 0.25;
      faceYaw = e.yaw + Math.sin(elapsed * 3.2 + e.index * 1.9) * 0.85;
      moveSpeed = 0;
      const stumbleX = Math.sin(elapsed * 2.4 + e.index) * 0.45 * dt;
      const stumbleZ = Math.cos(elapsed * 2.1 + e.index * 1.3) * 0.45 * dt;
      this.tryMove(e, stumbleX, stumbleZ);
    } else switch (e.mode) {
      case 'patrol':
        this.aiPatrol(e, dt);
        moveSpeed = e.waypoint ? 1.1 : 0;
        faceYaw = e.waypoint ? Math.atan2(e.vel.x, e.vel.z) : e.yaw + Math.sin(elapsed * 0.7 + e.scanPhase) * 0.0;
        if (!e.waypoint) {
          // idle scan
          faceYaw = e.yaw + Math.sin(elapsed * 0.9 + e.scanPhase) * 0.02;
        }
        wantAim = 0;
        break;
      case 'alert': {
        e.alertT -= dt;
        const to = _v2.set(e.lastKnown.x - p.x, 0, e.lastKnown.z - p.z);
        const d = to.length();
        if (d > 1.8) {
          this.moveTo(e, e.lastKnown, spec.alertSpeed, dt, 1.5);
          moveSpeed = spec.alertSpeed;
          faceYaw = Math.atan2(e.vel.x, e.vel.z);
        } else {
          e.vel.multiplyScalar(0.85);
          faceYaw = e.yaw + Math.sin(elapsed * 2 + e.scanPhase) * 0.9;
          turnRate = 4;
        }
        wantAim = 0.9;
        if (e.alertT <= 0) {
          // Lost them: flank or go back to patrol
          if (dist < 40 && Math.random() < 0.7) this.startFlank(e, player);
          else {
            e.mode = 'patrol';
            e.waypoint = null;
          }
        }
        break;
      }
      case 'engage':
        wantAim = 1;
        turnRate = 7;
        faceYaw = Math.atan2(toPlayer.x, toPlayer.z);
        moveSpeed = this.aiEngage(e, dt, player, dist, toPlayer, fire);
        break;
      case 'cover':
        wantAim = e.coverPhase === 'hide' ? 0.5 : 1;
        turnRate = 7;
        faceYaw = e.coverPhase === 'move' ? Math.atan2(e.vel.x, e.vel.z) : Math.atan2(toPlayer.x, toPlayer.z);
        moveSpeed = this.aiCover(e, dt, player, dist, toPlayer, fire);
        break;
      case 'flank':
        wantAim = 0.9;
        turnRate = 5;
        moveSpeed = this.aiFlank(e, dt, player, dist);
        faceYaw = moveSpeed > 0 ? Math.atan2(e.vel.x, e.vel.z) : Math.atan2(toPlayer.x, toPlayer.z);
        break;
    }

    // Suppression: duck & spoil aim
    if (e.suppressT > 0 && e.mode !== 'patrol') e.crouchTarget = Math.max(e.crouchTarget, 0.6);

    // knockback motion when not otherwise moving
    if (moveSpeed === 0) {
      e.vel.x = damp(e.vel.x, 0, 8, dt);
      e.vel.z = damp(e.vel.z, 0, 8, dt);
      if (e.knock.lengthSq() > 0.01) this.tryMove(e, e.knock.x * dt, e.knock.z * dt);
    }

    // separation from other enemies
    for (const o of this.enemies) {
      if (o === e || !o.alive) continue;
      const sx = p.x - o.root.position.x;
      const sz = p.z - o.root.position.z;
      const d2 = sx * sx + sz * sz;
      if (d2 < 0.64 && d2 > 1e-5) {
        const d = Math.sqrt(d2);
        this.tryMove(e, (sx / d) * (0.8 - d) * 2 * dt * 4, (sz / d) * (0.8 - d) * 2 * dt * 4);
      }
    }

    // turn
    const dy = angDiff(e.yaw, faceYaw);
    if (moveSpeed > 0 || e.mode !== 'patrol' || e.waypoint) {
      e.yaw += clamp(dy, -turnRate * dt, turnRate * dt);
    } else {
      e.yaw += clamp(dy, -turnRate * dt * 0.3, turnRate * dt * 0.3);
    }

    // crouch smoothing
    e.crouch = damp(e.crouch, e.crouchTarget, 8, dt);
    e.aimBlend = damp(e.aimBlend, wantAim, 6, dt);

    this.animateAlive(e, dt, elapsed, player);
  }

  private updateZombieAI(
    e: Enemy,
    dt: number,
    elapsed: number,
    player: THREE.Vector3,
    dist: number,
    toPlayer: THREE.Vector3,
    fire: (o: THREE.Vector3, d: THREE.Vector3) => void
  ): void {
    const p = e.root.position;
    e.zombieMeleeCd = Math.max(0, e.zombieMeleeCd - dt);
    e.zombieGroanCd = Math.max(0, e.zombieGroanCd - dt);
    e.zombieAttackAnimT = Math.max(0, e.zombieAttackAnimT - dt);

    const playerAlive = player.y > -20;

    // Archetype chase speeds: Sprinter 2.75-3.25 m/s (cap <= 3.6), Shambler 1.35-1.65 m/s (cap <= 2.0), Brute 1.15-1.40 m/s (cap <= 1.65)
    const waveBoost = Math.max(0, this.zombieWave - 1);
    let chaseSpeed: number;
    if (e.archetype === 'breacher') {
      chaseSpeed = clamp(2.75 + waveBoost * 0.08 + (e.index % 3) * 0.22, 2.75, 3.6);
    } else if (e.archetype === 'marksman') {
      chaseSpeed = clamp(1.15 + waveBoost * 0.05 + (e.index % 2) * 0.15, 1.15, 1.65);
    } else {
      chaseSpeed = clamp(1.35 + waveBoost * 0.06 + (e.index % 3) * 0.12, 1.35, 2.0);
    }

    // Periodic spatial zombie groans within 26m
    if (
      playerAlive &&
      dist <= 26 &&
      e.zombieGroanCd <= 0 &&
      this.zombieGroanGlobalCd <= 0
    ) {
      this.zombieAudioCallbacks.onGroan?.(dist);
      e.zombieGroanCd = rand(4.0, 8.5);
      this.zombieGroanGlobalCd = rand(0.85, 1.45);
    }

    let moveSpeed = 0;
    let faceYaw = e.yaw;
    let turnRate = e.archetype === 'breacher' ? 9.0 : 6.2;

    if (e.blindTimer > 0.35) {
      // Flashbanged infected stagger blindly
      turnRate = 2.6;
      faceYaw = e.yaw + Math.sin(elapsed * 3.4 + e.index * 1.9) * 0.9;
      const stumbleX = Math.sin(elapsed * 2.4 + e.index) * 0.45 * dt;
      const stumbleZ = Math.cos(elapsed * 2.1 + e.index * 1.3) * 0.45 * dt;
      this.tryMove(e, stumbleX, stumbleZ);
    } else if (playerAlive) {
      e.mode = 'engage';
      e.hasLOS = dist < 44;
      e.lastKnown.copy(player);

      if (dist > 1.3) {
        this.moveTo(e, player, chaseSpeed, dt, 1.25);
        moveSpeed = chaseSpeed;
      } else {
        e.vel.x = damp(e.vel.x, 0, 10, dt);
        e.vel.z = damp(e.vel.z, 0, 10, dt);
        if (e.knock.lengthSq() > 0.01) {
          this.tryMove(e, e.knock.x * dt, e.knock.z * dt);
        }
      }

      // Face player when close or velocity direction while navigating obstacles
      const velSq = e.vel.x * e.vel.x + e.vel.z * e.vel.z;
      if (dist < 4.5 || velSq < 0.25) {
        faceYaw = Math.atan2(toPlayer.x, toPlayer.z);
      } else {
        faceYaw = Math.atan2(e.vel.x, e.vel.z);
      }

      // Relentless melee claw strike within 2.15m (1.1s cooldown, 16-28 damage)
      if (dist <= 2.15 && e.zombieMeleeCd <= 0) {
        e.zombieMeleeCd = 1.1;
        e.zombieAttackAnimT = 0.48;
        const meleeDmg =
          e.archetype === 'marksman' ? 28 : e.archetype === 'breacher' ? 16 : 20;
        this.zombieAudioCallbacks.onAttack?.();
        if (this.zombieAudioCallbacks.onPlayerHit) {
          this.zombieAudioCallbacks.onPlayerHit(meleeDmg, _vMeleeDir.copy(toPlayer));
        } else {
          // Deliver melee claw hit into player capsule via short-range ballistic ray
          const strikeDir = _v2
            .set(player.x - p.x, player.y - 0.32 - (e.home.y + 1.22), player.z - p.z)
            .normalize();
          const strikeOrigin = _v3.copy(player).addScaledVector(strikeDir, -0.52);
          strikeOrigin.y = player.y - 0.26;
          fire(strikeOrigin, strikeDir);
        }
      }
    } else {
      // Player dead: shamble slowly in place
      e.vel.x = damp(e.vel.x, 0, 6, dt);
      e.vel.z = damp(e.vel.z, 0, 6, dt);
    }

    // Separation from other infected so hordes flank & surround rather than stack
    for (const o of this.enemies) {
      if (o === e || !o.alive) continue;
      const sx = p.x - o.root.position.x;
      const sz = p.z - o.root.position.z;
      const d2 = sx * sx + sz * sz;
      if (d2 < 0.72 && d2 > 1e-5) {
        const d = Math.sqrt(d2);
        this.tryMove(
          e,
          (sx / d) * (0.85 - d) * 2 * dt * 4,
          (sz / d) * (0.85 - d) * 2 * dt * 4
        );
      }
    }

    const dy = angDiff(e.yaw, faceYaw);
    e.yaw += clamp(dy, -turnRate * dt, turnRate * dt);
    e.crouch = damp(e.crouch, 0, 8, dt);
    e.aimBlend = damp(e.aimBlend, moveSpeed > 0 || dist < 4 ? 1 : 0.4, 6, dt);

    this.animateAlive(e, dt, elapsed, player);
  }

  private hasLineOfSight(e: Enemy, target: THREE.Vector3, meshes: THREE.Object3D[]): boolean {
    const eye = _v2.set(e.root.position.x, e.home.y + 1.55 - e.crouch * 0.55, e.root.position.z);
    const dir = _v3.copy(target).sub(eye);
    const dist = dir.length();
    if (dist < 0.5) return true;
    dir.multiplyScalar(1 / dist);
    this.ray.set(eye, dir);
    for (const c of this.colliders) {
      const hit = this.ray.intersectBox(c.box, _v4);
      if (hit && hit.distanceTo(eye) < dist - 0.15) return false;
    }
    this.raycaster.set(eye, dir);
    this.raycaster.far = dist;
    this.raycaster.near = 0;
    const hits = this.raycaster.intersectObjects(meshes, true);
    for (const h of hits) {
      if (h.object.userData.enemyId || h.object.userData.hitZone) continue;
      if (h.distance < dist - 0.3) return false;
    }
    return true;
  }

  private aiPatrol(e: Enemy, dt: number): void {
    const p = e.root.position;
    if (!e.waypoint) {
      e.idleT -= dt;
      e.vel.multiplyScalar(0.8);
      if (e.idleT <= 0) {
        if (e.patrolRoute.length > 0) {
          const next = e.patrolRoute[e.patrolIndex % e.patrolRoute.length];
          e.patrolIndex = (e.patrolIndex + 1) % e.patrolRoute.length;
          if (!this.blockedAtForEnemy(e, next.x, next.z, ENEMY_RADIUS + 0.05)) {
            const free = this.findFree(next.x, next.z, ENEMY_RADIUS + 0.05, e.waypointBuf);
            if (free && !this.blockedAtForEnemy(e, free.x, free.z, ENEMY_RADIUS + 0.05)) {
              e.waypointBuf.y = next.y;
            } else {
              e.waypointBuf.copy(next);
            }
            e.waypoint = e.waypointBuf;
          } else {
            e.idleT = 0.8;
          }
        } else {
          const a = Math.random() * Math.PI * 2;
          const r = rand(2, 5);
          const wx = e.home.x + Math.cos(a) * r;
          const wz = e.home.z + Math.sin(a) * r;
          const w = this.findFree(wx, wz, ENEMY_RADIUS + 0.1, e.waypointBuf);
          if (w && !this.blockedAtForEnemy(e, w.x, w.z, ENEMY_RADIUS + 0.1)) e.waypoint = w;
          else e.idleT = 1;
        }
      }
      return;
    }
    const arrived = this.moveTo(e, e.waypoint, 1.1, dt, 0.5);
    const maxPatrolDist = e.patrolRoute.length > 0 ? 45 : 14;
    if (arrived || p.distanceTo(e.waypoint) > maxPatrolDist) {
      e.waypoint = null;
      e.idleT = rand(1.5, 4);
    }
  }

  private beginEngage(e: Enemy, player: THREE.Vector3): void {
    if (this.isBotNonHostileToPlayer(e, player)) return;
    const spec = ARCHETYPE_SPECS[e.archetype];
    const wasUnaware = e.mode === 'patrol' || e.mode === 'alert' || e.mode === 'flank';
    e.mode = 'engage';
    e.reactionT = wasUnaware ? rand(spec.reactionMin, spec.reactionMax) : rand(0.18, 0.38);
    e.burstLeft = 0;
    e.burstPause = rand(0.2, 0.5);
    e.burstsDone = 0;
    e.timeOnTarget = Math.max(0, e.timeOnTarget * 0.5);
    e.lastKnown.copy(player);
    e.strafeT = rand(0.8, 1.6);
    if (wasUnaware) {
      this.shout(e, ['Contact!', 'I see him!', 'Over there!', 'Hostile spotted!'][Math.floor(Math.random() * 4)], 0.1);
      // alert allies
      for (const o of this.enemies) {
        if (o === e || !o.alive || o.mode === 'engage' || o.mode === 'cover') continue;
        if (o.root.position.distanceTo(e.root.position) < 22) this.becomeAware(o, player, false);
      }
    }
  }

  private becomeAware(e: Enemy, pos: THREE.Vector3, hit: boolean): void {
    if (!e.alive) return;
    if (!this.zombieMode && this.prisonModeActive) {
      if (e.zone === 'prison_inmate') return;
      if (e.zone === 'prison_guard' && !this.prisonGuardsProvoked) return;
      if (
        this.isOutsidePrisonBot(e) &&
        (this.isPointInPrison(pos.x, pos.z, 0) ||
          this.isPointInPrison(this.lastPlayerPos.x, this.lastPlayerPos.z, 0))
      ) {
        return;
      }
    }
    e.lastKnown.copy(pos);
    if (e.mode === 'patrol') {
      e.mode = 'alert';
      e.alertT = rand(5, 8);
      e.waypoint = null;
      if (!hit) this.shout(e, ['Heard something!', 'Check it out!', 'Movement!'][Math.floor(Math.random() * 3)], 0.5);
    } else if (e.mode === 'alert') {
      e.alertT = Math.max(e.alertT, 4);
    }
  }

  private aiEngage(
    e: Enemy,
    dt: number,
    player: THREE.Vector3,
    dist: number,
    toPlayer: THREE.Vector3,
    fire: (o: THREE.Vector3, d: THREE.Vector3) => void
  ): number {
    const spec = ARCHETYPE_SPECS[e.archetype];
    const p = e.root.position;
    if (e.reactionT > 0) e.reactionT -= dt;

    // lost sight -> hunt
    if (!e.hasLOS && e.lostLOSFor > 1.4) {
      e.mode = 'alert';
      e.alertT = rand(3, 5);
      this.shout(e, 'Lost him!', 0.5);
      return 0;
    }

    // time on target
    if (e.hasLOS && e.reactionT <= 0) e.timeOnTarget = Math.min(6, e.timeOnTarget + dt);
    else e.timeOnTarget = Math.max(0, e.timeOnTarget - dt * 1.5);

    // shooting
    this.tryShoot(e, dt, player, dist, fire, spec.spreadMul);

    // cover decision after a couple of bursts or when hurt
    if (e.coverCd <= 0 && (e.burstsDone >= 2 + Math.floor(Math.random() * 2) || (e.suppressT > 0 && e.coverCd <= 0))) {
      if (this.goToCover(e)) return 0;
      e.burstsDone = 0;
      e.coverCd = 3;
    }

    // movement: strafe + archetype range keeping
    e.strafeT -= dt;
    if (e.strafeT <= 0) {
      e.strafeDir *= Math.random() < 0.75 ? -1 : 1;
      e.strafeT = rand(1.0, 2.6);
    }
    const side = _v2.set(toPlayer.z * e.strafeDir, 0, -toPlayer.x * e.strafeDir);
    const desired = _v3.copy(side);
    if (dist > spec.idealMaxDist) desired.addScaledVector(toPlayer, 0.95);
    else if (dist < spec.idealMinDist) desired.addScaledVector(toPlayer, -0.9);
    else if (!e.hasLOS) desired.addScaledVector(toPlayer, 0.6);
    desired.y = 0;
    desired.normalize();
    const sp = e.reactionT > 0 ? 0.0 : spec.engageSpeed;
    if (sp > 0) {
      const head = this.steer(e, desired, _v4);
      const heading = e.repathT > 0 ? e.repathDir : head;
      if (e.repathT > 0) e.repathT -= dt;
      e.vel.x = damp(e.vel.x, heading.x * sp, 8, dt);
      e.vel.z = damp(e.vel.z, heading.z * sp, 8, dt);
      this.integrate(e, dt, sp);
      void p;
      return sp;
    }
    return 0;
  }

  private tryShoot(
    e: Enemy,
    dt: number,
    player: THREE.Vector3,
    dist: number,
    fire: (o: THREE.Vector3, d: THREE.Vector3) => void,
    accMul: number
  ): void {
    if (this.isBotNonHostileToPlayer(e, player)) return;
    const spec = ARCHETYPE_SPECS[e.archetype];
    if (e.reactionT > 0 || !e.hasLOS || e.flinchT > 0.2 || e.blindTimer > 0.35) return;
    if (e.aimBlend < 0.8) return;
    e.shotTimer -= dt;
    if (e.burstLeft <= 0) {
      e.burstPause -= dt;
      if (e.burstPause <= 0) {
        const span = Math.max(1, spec.burstMax - spec.burstMin + 1);
        e.burstLeft = e.gun.pistol
          ? 1 + Math.floor(Math.random() * 3)
          : spec.burstMin + Math.floor(Math.random() * span);
        e.burstPause = rand(spec.burstPauseMin, spec.burstPauseMax);
      }
      return;
    }
    if (e.shotTimer > 0) return;
    e.shotTimer = e.gun.pistol ? 0.24 : spec.shotInterval;
    e.burstLeft--;
    if (e.burstLeft <= 0) e.burstsDone++;

    // origin
    e.root.updateMatrixWorld(true);
    const origin = e.gun.muzzle.getWorldPosition(_vShotOrigin);
    const target = _v1.set(player.x, clamp(player.y - 0.25, 0.5, 1.7), player.z);
    const dir = target.sub(origin);
    const d = dir.length();
    dir.multiplyScalar(1 / Math.max(d, 1e-3));
    // inaccuracy
    const moving = Math.hypot(e.vel.x, e.vel.z) > 0.5 ? 0.025 : 0;
    const supp = e.suppressT > 0 ? 0.04 : 0;
    const blindPenalty = e.blindTimer > 0 ? 0.14 : 0;
    const base = lerp(0.075, 0.012, clamp(e.timeOnTarget / 3.5, 0, 1));
    const spread = (base + d * 0.0006 + moving + supp + blindPenalty) * accMul;
    const ang = Math.random() * Math.PI * 2;
    const rad = spread * Math.sqrt(Math.random());
    const right = _v2.crossVectors(dir, UP).normalize();
    const up = _v3.crossVectors(right, dir).normalize();
    dir.addScaledVector(right, Math.cos(ang) * rad).addScaledVector(up, Math.sin(ang) * rad).normalize();
    fire(origin, dir);
    this.shotsThisFrame++;
    e.flashT = 0.05;
    e.netFiringT = 0.16;
    e.gun.flash.visible = true;
    e.gun.flash.rotation.z = Math.random() * Math.PI;
    const s = rand(0.8, 1.4);
    e.gun.flash.scale.set(s, s, s);
  }

  // --- cover ---
  private goToCover(e: Enemy): boolean {
    if (this.isPrisonInmate(e)) return false;
    if (e.mode === 'cover' && e.coverPhase !== 'move') return true;
    const player = this.lastPlayerPos;
    const p = e.root.position;
    let best: ColliderBox | null = null;
    let bestScore = Infinity;
    const keep = _v4;
    for (const c of this.colliders) {
      const b = c.box;
      const sx = b.max.x - b.min.x;
      const sz = b.max.z - b.min.z;
      const sy = b.max.y - b.min.y;
      if (sy < 0.8 || b.min.y > 0.6 || sx > 7 || sz > 7) continue;
      if (c.tag && c.tag.startsWith('ext')) continue;
      const cx = (b.min.x + b.max.x) / 2;
      const cz = (b.min.z + b.max.z) / 2;
      const dEnemy = Math.hypot(cx - p.x, cz - p.z);
      if (dEnemy > 14) continue;
      // direction from player through box center
      let vx = cx - player.x;
      let vz = cz - player.z;
      const vl = Math.hypot(vx, vz);
      if (vl < 4) continue;
      vx /= vl;
      vz /= vl;
      const tx = Math.abs(vx) > 1e-4 ? sx / 2 / Math.abs(vx) : Infinity;
      const tz = Math.abs(vz) > 1e-4 ? sz / 2 / Math.abs(vz) : Infinity;
      const t = Math.min(tx, tz) + 0.6;
      const px = cx + vx * t;
      const pz = cz + vz * t;
      if (this.blockedAtForEnemy(e, px, pz, ENEMY_RADIUS)) continue;
      const score = dEnemy + (e.cover === c ? 4 : 0) + Math.random() * 2;
      if (score < bestScore) {
        bestScore = score;
        best = c;
        keep.set(px, 0, pz);
      }
    }
    if (!best) return false;
    e.cover = best;
    e.coverPoint.copy(keep);
    e.coverPhase = 'move';
    e.coverT = 0;
    e.peeks = 0;
    e.peekSide = Math.random() < 0.5 ? -1 : 1;
    e.mode = 'cover';
    e.burstLeft = 0;
    e.burstsDone = 0;
    if (Math.random() < 0.5) this.shout(e, ['Moving!', 'Covering!', 'Get down!'][Math.floor(Math.random() * 3)], 0.4);
    return true;
  }

  private aiCover(
    e: Enemy,
    dt: number,
    player: THREE.Vector3,
    dist: number,
    toPlayer: THREE.Vector3,
    fire: (o: THREE.Vector3, d: THREE.Vector3) => void
  ): number {
    if (!e.cover) {
      e.mode = 'engage';
      return 0;
    }
    const b = e.cover.box;
    const lowCover = b.max.y < 1.45;
    e.coverT += dt;
    if (e.reactionT > 0) e.reactionT -= dt;
    if (e.hasLOS && e.reactionT <= 0) e.timeOnTarget = Math.min(6, e.timeOnTarget + dt);

    if (e.coverPhase === 'move') {
      const arrived = this.moveTo(e, e.coverPoint, 3.4, dt, 0.35);
      if (arrived || e.coverT > 5) {
        e.coverPhase = 'hide';
        e.coverT = 0;
        e.vel.set(0, 0, 0);
      }
      return arrived ? 0 : 3.4;
    }

    if (e.coverPhase === 'hide') {
      e.crouchTarget = lowCover ? 1 : 0.15;
      e.burstLeft = 0;
      const hideDur = e.suppressT > 0 ? 1.8 : rand(0.0, 0) + 1.6;
      if (e.coverT > hideDur) {
        e.coverPhase = 'peek';
        e.coverT = 0;
        e.reactionT = rand(0.2, 0.4);
        e.peeks++;
        e.peekSide *= -1;
      }
      return 0;
    }

    // peek
    e.crouchTarget = 0;
    let sp = 0;
    if (!lowCover) {
      // lean/step out sideways around the edge
      const side = _v2.set(toPlayer.z * e.peekSide, 0, -toPlayer.x * e.peekSide);
      const tgt = _v3.copy(e.coverPoint).addScaledVector(side, 0.85);
      if (!this.blockedAtForEnemy(e, tgt.x, tgt.z, ENEMY_RADIUS)) {
        const arrived = this.moveTo(e, tgt, 2.2, dt, 0.15);
        sp = arrived ? 0 : 2.2;
      }
    }
    this.tryShoot(e, dt, player, dist, fire, e.suppressT > 0 ? 1.4 : 1);
    if (e.coverT > 1.8 || (e.burstsDone >= 1 && e.burstLeft <= 0 && e.coverT > 0.9)) {
      e.burstsDone = 0;
      if (e.peeks >= 3) {
        e.mode = 'engage';
        e.coverCd = rand(4, 7);
        e.reactionT = 0.2;
        // try to outflank sometimes
        if (!e.hasLOS && Math.random() < 0.5) this.startFlank(e, player);
      } else {
        e.coverPhase = 'move'; // go back behind cover point
        e.coverT = 0;
        e.coverPhase = 'hide';
      }
    }
    return sp;
  }

  // --- flank ---
  private startFlank(e: Enemy, player: THREE.Vector3): void {
    const p = e.root.position;
    const toE = _v1.set(p.x - player.x, 0, p.z - player.z);
    const base = Math.atan2(toE.x, toE.z);
    const side = Math.random() < 0.5 ? -1 : 1;
    for (let k = 0; k < 8; k++) {
      const a = base + side * (1.1 + k * 0.15);
      const r = rand(6, 11);
      const t = this.findFree(player.x + Math.sin(a) * r, player.z + Math.cos(a) * r, ENEMY_RADIUS + 0.2, e.flankBuf);
      if (t && !this.blockedAtForEnemy(e, t.x, t.z, ENEMY_RADIUS + 0.2)) {
        e.flankTarget = t;
        e.mode = 'flank';
        e.alertT = 8;
        this.shout(e, side < 0 ? 'Flanking left!' : 'Flanking right!', 0.4);
        return;
      }
    }
    e.mode = 'alert';
    e.alertT = 4;
  }

  private aiFlank(e: Enemy, dt: number, player: THREE.Vector3, dist: number): number {
    e.alertT -= dt;
    if (e.hasLOS) {
      this.beginEngage(e, player);
      return 0;
    }
    if (!e.flankTarget || e.alertT <= 0) {
      e.mode = 'alert';
      e.alertT = 3;
      e.lastKnown.copy(player);
      return 0;
    }
    const arrived = this.moveTo(e, e.flankTarget, 3.2, dt, 0.8);
    if (arrived) {
      e.mode = 'alert';
      e.lastKnown.copy(player);
      e.alertT = 4;
      return 0;
    }
    void dist;
    return 3.2;
  }

  private onPlayerGunfire(ev: BulletHitEvent): void {
    // Everyone nearby hears the shot; near misses suppress.
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (this.isBotNonHostileToPlayer(e, this.lastPlayerPos)) continue;
      const d = e.root.position.distanceTo(this.lastPlayerPos);
      if (d < 45) this.becomeAware(e, this.lastPlayerPos, false);
      if (ev.zone === 'world' || ev.zone === 'steel') {
        const near = Math.hypot(ev.point.x - e.root.position.x, ev.point.z - e.root.position.z);
        if (near < 1.6 && Math.abs(ev.point.y - 1.0) < 1.5) {
          e.suppressT = 1.4;
          e.flinchT = 0.2;
          e.flinchDir.set(0, 0.3);
          if (e.mode !== 'patrol' && e.mode !== 'cover' && e.coverCd <= 0 && Math.random() < 0.6) this.goToCover(e);
          else if (e.mode === 'patrol') this.becomeAware(e, this.lastPlayerPos, false);
          this.shout(e, 'Taking fire!', 0.3);
        }
      }
    }
  }

  private shout(e: Enemy, line: string, chance: number): void {
    if (e.shoutCd > 0 || this.shoutGlobalCd > 0 || Math.random() > chance) return;
    e.shoutCd = 4;
    this.shoutGlobalCd = 0.9;
    this.shouts.push(line);
  }

  // -------------------------------------------------------------------------
  // Animation (alive)
  // -------------------------------------------------------------------------
  private animateAlive(e: Enemy, dt: number, elapsed: number, player: THREE.Vector3): void {
    const g = GAIT[e.archetype];
    const fx = Math.sin(e.yaw);
    const fz = Math.cos(e.yaw);
    const fwd = e.vel.x * fx + e.vel.z * fz;
    const rgt = e.vel.x * fz - e.vel.z * fx;

    // Distance to player for lightweight animation LOD (>28m updates secondary micro-animations at half-rate)
    const dxp = player.x - e.root.position.x;
    const dzp = player.z - e.root.position.z;
    const distSq = dxp * dxp + dzp * dzp;
    const isFarLod = distSq > ANIM_LOD_DIST_SQ;
    const updateMicro = !isFarLod || ((this.animFrameCount + e.index) & 1) === 0;
    const microDt = isFarLod ? dt * 2 : dt;

    // smoothed local velocity (x right, z forward) drives the whole gait
    const vk = 1 - Math.exp(-10 * dt);
    e.svx += (rgt - e.svx) * vk;
    e.svz += (fwd - e.svz) * vk;
    const speed = Math.hypot(e.svx, e.svz);
    const run = clamp((speed - 2.6) / 1.4, 0, 1);
    e.gaitW += (smoothstep(0.18, 0.6, speed) - e.gaitW) * (1 - Math.exp(-9 * dt));
    const w = e.gaitW;
    const c = e.crouch;
    const aim = e.aimBlend;

    // Wounded state (hp / maxHp < 0.45): uneven limping gait & slightly hunched torso
    const hpRatio = e.health / Math.max(1, e.maxHealth);
    const wounded = clamp((0.45 - hpRatio) / 0.45, 0, 1);
    const alerted = e.mode !== 'patrol' || e.netAlerted;

    // Secondary micro-animations (fine breathing, idle weight-shift, peripheral glances) — half-rate beyond 28m
    if (updateMicro) {
      // Organic breathing (faster & deeper when alerted, exerting, or wounded)
      const arousal = (alerted ? 0.55 : 0) + clamp(speed / 3.5, 0, 0.45) + wounded * 0.85;
      e.breathPhase = (e.breathPhase + microDt * (1.75 + arousal * 2.15)) % (Math.PI * 200);
      e.lodBreathWave = Math.sin(e.breathPhase) + 0.18 * Math.sin(e.breathPhase * 2 - 0.6);
      e.lodBreathAmp = 1.0 + arousal * 0.95;

      // Natural standing weight-shift (subtle alternating hip/knee load shift when idle)
      const idleFactor = (1 - w) * (1 - c * 0.75);
      e.weightShiftHoldT -= microDt;
      if (e.weightShiftHoldT <= 0) {
        const nextSign = e.weightShiftTarget >= 0 ? -1 : 1;
        e.weightShiftTarget = nextSign * rand(0.55, 1.0);
        e.weightShiftHoldT = rand(2.4, 5.2);
      }
      e.weightShiftCur = damp(e.weightShiftCur, e.weightShiftTarget * idleFactor, 2.2, microDt);

      // Lifelike human head-scanning / peripheral glances (organic asymmetric look pauses)
      e.scanHoldT -= microDt;
      if (e.scanHoldT <= 0) {
        if (Math.abs(e.scanTargetYaw) > 0.16 && Math.random() < 0.55) {
          // Return near center briefly
          e.scanTargetYaw = rand(-0.1, 0.1);
          e.scanTargetPitch = rand(-0.03, 0.04);
          e.scanHoldT = alerted ? rand(0.8, 1.8) : rand(1.5, 3.4);
        } else {
          // Asymmetric peripheral glance left or right
          const glanceSide = Math.random() < 0.5 ? -1 : 1;
          e.scanTargetYaw = glanceSide * rand(0.2, alerted ? 0.56 : 0.44);
          e.scanTargetPitch = rand(-0.07, 0.09);
          e.scanHoldT = alerted ? rand(0.7, 1.6) : rand(1.1, 2.8);
        }
      }
      e.scanYaw = damp(e.scanYaw, e.scanTargetYaw, alerted ? 7.0 : 4.8, microDt);
      e.scanPitch = damp(e.scanPitch, e.scanTargetPitch, 5.0, microDt);
    }
    const breathWave = e.lodBreathWave;
    const breathAmp = e.lodBreathAmp;
    const ws = e.weightShiftCur;

    // stride length matches ground speed -> planted feet don't slide
    const stride = Math.min(1.25, (0.4 + 0.2 * speed) * g.stride * (1 - 0.35 * c) * (1 - 0.14 * wounded));
    const duty = 0.6 - 0.1 * run;
    if (speed > 0.12) e.walkPhase = (e.walkPhase + ((duty * speed) / stride) * dt) % 1;
    const p0 = e.walkPhase;
    const dirX = speed > 0.05 ? e.svx / speed : 0;
    const dirZ = speed > 0.05 ? e.svz / speed : 1;

    // timers
    const flAmp = e.flinchT > 0 ? Math.min(1, e.flinchT / 0.42) : 0;
    const flK = flAmp * flAmp; // sharp onset, soft decay
    if (e.flashT > e.prevFlash) e.recoil = 1;
    e.prevFlash = e.flashT;
    e.recoil = Math.max(0, e.recoil - dt * 12);
    const rc = e.recoil;
    const blindW = smoothstep(0, 0.9, e.blindTimer);

    // Organic blinking & eyebrow furrow — half-rate beyond 28m
    if (updateMicro) {
      e.blinkTimer -= microDt;
      if (e.blinkTimer <= 0) {
        e.blinkPhase = 1.0;
        e.blinkTimer = Math.random() < 0.12 ? rand(0.24, 0.42) : rand(2.5, 5.5);
      }
      if (e.blinkPhase > 0) {
        e.blinkPhase = Math.max(0, e.blinkPhase - microDt / 0.14);
      }
      const blinkClose = Math.max(
        Math.sin(e.blinkPhase * Math.PI),
        flK > 0.35 ? 0.9 : 0,
        blindW * 0.96
      );
      const lidScaleY = lerp(0.16, 1.04, blinkClose);
      const lidY = lerp(0.0115, 0.0062, blinkClose);
      e.eyelidL.scale.set(1.14, lidScaleY, 0.82);
      e.eyelidR.scale.set(1.14, lidScaleY, 0.82);
      e.eyelidL.position.y = lidY;
      e.eyelidR.position.y = lidY;

      // Subtle eyebrow furrow when alerted, aiming, wounded, or blinded
      const furrow = clamp((alerted ? 0.45 : 0) + aim * 0.35 + wounded * 0.55 + blindW * 0.7, 0, 1);
      e.browL.rotation.z = -0.14 * furrow;
      e.browR.rotation.z = 0.14 * furrow;
      e.browL.position.y = 0.0205 - 0.0022 * furrow;
      e.browR.position.y = 0.0205 - 0.0022 * furrow;
    }

    e.root.position.y = e.home.y;
    e.root.rotation.set(0, e.yaw, 0);

    // pelvis: step bob, lateral weight shift, wounded limp dip, counter-rotation, hit-react dip
    const bobAmp = (0.018 + 0.022 * run) * g.bob * w;
    const bob = bobAmp * (0.5 + 0.5 * Math.cos(4 * Math.PI * p0));
    const limpPhase = e.limpSide < 0 ? p0 : (p0 + 0.5) % 1;
    const limpDip = wounded * w * 0.044 * Math.max(0, Math.sin(Math.PI * clamp(limpPhase / duty, 0, 1)));
    const sway = -0.02 * g.sway * Math.cos(2 * Math.PI * (p0 - 0.3)) * w + ws * 0.024 + wounded * w * -e.limpSide * 0.018;
    const hipY = 0.89 - 0.42 * c - bob - limpDip - wounded * 0.032 - flK * 0.05 - Math.abs(ws) * 0.008;
    const pelYaw = Math.sin(2 * Math.PI * p0) * 0.09 * g.sway * w + ws * 0.035;
    e.pelvis.position.set(sway + flK * e.flinchDir.x * 0.02, hipY + 0.05, 0);
    e.pelvis.rotation.set(wounded * 0.06, pelYaw, -sway * 1.2 - ws * 0.045 - limpDip * e.limpSide * 1.8);
    const cp = Math.cos(pelYaw);
    const sp = Math.sin(pelYaw);

    // legs: foot trajectory IK (stance foot slides back at ground speed, swing foot lifts, asymmetric limp when wounded)
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      const p = i === 0 ? p0 : (p0 + 0.5) % 1;
      const isInjuredLeg = wounded > 0.01 && side === e.limpSide;
      const legStride = isInjuredLeg ? stride * (1 - 0.32 * wounded) : stride;
      const legLiftMul = isInjuredLeg ? 1 - 0.45 * wounded : 1;
      let f: number;
      let lift = 0;
      let toe = 0;
      if (p < duty) {
        const u = p / duty;
        f = legStride * 0.5 * (1 - 2 * u);
        toe = u > 0.8 ? (u - 0.8) * 2 * w : 0; // heel rises at push-off (toe down)
      } else {
        const u = (p - duty) / (1 - duty);
        const s = u * u * (3 - 2 * u);
        f = -legStride * 0.5 + legStride * s;
        lift = Math.sin(Math.PI * u) * (0.08 + 0.09 * run) * w * legLiftMul;
        toe = -Math.sin(Math.PI * u) * 0.25 * w;
      }
      f *= w;
      // Unloaded leg bends slightly forward during idle standing weight-shift
      const unloaded = side * ws < 0 ? Math.abs(ws) : 0;
      const idleKneeFwd = unloaded * 0.032;
      // foot target in root frame relative to hip, then into rotated pelvis frame
      const hxr = side * 0.098 * cp + sway;
      const hzr = -side * 0.098 * sp;
      const rx = side * 0.098 + dirX * f + side * 0.025 * c - hxr;
      const rz = dirZ * f + 0.03 * c + idleKneeFwd - hzr;
      const lx = rx * cp - rz * sp;
      const lz = rx * sp + rz * cp;
      const j = i === 0 ? e.hipL : e.hipR;
      const kn = i === 0 ? e.kneeL : e.kneeR;
      const an = i === 0 ? e.ankleL : e.ankleR;
      solveEnemyLeg(j, kn, an, lx, 0.08 + lift - hipY, lz, toe);
    }

    // look: head/spine turn toward the target when engaged, organic peripheral glances when idle/patrolling
    const horiz = Math.max(1, Math.sqrt(distSq));
    const aimPitch = Math.atan2(clamp(player.y - 1.3, -2, 2), horiz);
    let bearing = angDiff(e.yaw, Math.atan2(dxp, dzp));
    bearing = clamp(bearing, -1.2, 1.2);
    const isUnprovokedPrisonBot =
      this.prisonModeActive &&
      (e.zone === 'prison_inmate' || (e.zone === 'prison_guard' && !this.prisonGuardsProvoked));
    const peacefulGlance =
      (this.peacefulMode || isUnprovokedPrisonBot) && horiz < 14 && Math.abs(bearing) < 1.15;
    const lookT = aim > 0.5 && horiz < 60 ? bearing : peacefulGlance ? clamp(bearing * 0.78, -0.85, 0.85) : 0;
    e.lookYaw += (lookT - e.lookYaw) * (1 - Math.exp(-7 * dt));
    const scanBlend = (1 - smoothstep(0.35, 0.85, aim)) * (peacefulGlance ? 0.25 : 1);
    const twist = Math.sin(2 * Math.PI * p0) * -(0.08 - 0.03 * aim) * g.sway * w;
    const fwdLean = clamp(e.svz / 4, -0.4, 1);
    const lean = (0.05 + 0.1 * run) * g.lean * fwdLean * w + (fwdLean < 0 ? fwdLean * 0.1 * w : 0);
    const gunPitchUp = -aimPitch * 0.25;
    const woundHunch = wounded * 0.145;

    // Visible ribcage/chest breathing expansion & shoulder rise/fall — half-rate beyond 28m
    if (updateMicro) {
      e.torsoMesh.scale.set(
        1.24 * (1 + breathWave * 0.018 * breathAmp),
        1.0 + breathWave * 0.008 * breathAmp,
        0.78 * (1 + breathWave * 0.032 * breathAmp)
      );
      const shBreath = breathWave * 0.0068 * breathAmp;
      e.shoulderL.position.y = 0.44 + shBreath - (e.limpSide < 0 ? wounded * 0.014 : 0);
      e.shoulderR.position.y = 0.44 + shBreath - (e.limpSide > 0 ? wounded * 0.014 : 0);
      e.lodShoulderSway = Math.sin(2 * Math.PI * p0 + 0.4) * 0.018 * w + ws * 0.025;
    }

    if (this.zombieMode) {
      // Infected posture: hunched spine, eerie tilted twitching head, outstretched clawing arms + frantic melee lunge swipes
      const atkT = e.zombieAttackAnimT > 0 ? clamp(1 - e.zombieAttackAnimT / 0.48, 0, 1) : 0;
      const isSwiping = e.zombieAttackAnimT > 0;
      const lungePitch = isSwiping
        ? atkT < 0.28
          ? -0.14 * (atkT / 0.28)
          : atkT < 0.72
            ? lerp(-0.14, 0.28, (atkT - 0.28) / 0.44)
            : lerp(0.28, 0, (atkT - 0.72) / 0.28)
        : 0;
      const isSprinter = e.archetype === 'breacher';
      const isBrute = e.archetype === 'marksman';
      const baseHunch = isSprinter ? 0.36 : isBrute ? 0.26 : 0.31;
      const shambleRoll = Math.sin(elapsed * (isSprinter ? 9.5 : 4.2) + e.index * 1.7) * (isSprinter ? 0.14 : 0.11);
      const shambleYaw = Math.cos(elapsed * (isSprinter ? 8.0 : 3.6) + e.index * 1.3) * 0.12;

      // Wide unblinking infected stare
      if (updateMicro) {
        e.eyelidL.scale.set(1.14, 0.1, 0.82);
        e.eyelidR.scale.set(1.14, 0.1, 0.82);
        e.eyelidL.position.y = 0.0125;
        e.eyelidR.position.y = 0.0125;
      }

      e.chest.rotation.set(
        baseHunch + lean * 1.15 + lungePitch + woundHunch * 0.6 + e.flinchDir.y * 0.48 * flAmp + 0.14 * blindW,
        shambleYaw + twist * 1.4 + e.lookYaw * 0.25 + e.flinchDir.x * 0.5 * flAmp + Math.sin(elapsed * 2.9 + e.index) * 0.12 * blindW,
        shambleRoll - e.flinchDir.x * 0.3 * flAmp + e.zombieTiltSign * 0.06
      );

      // Eerie tilted head with sporadic micro-twitches locked onto player
      const twitch = Math.sin(elapsed * 11.5 + e.index * 3.1) * 0.045;
      e.neck.rotation.set(
        -aimPitch * 0.35 - e.chest.rotation.x * 0.68 - flAmp * 0.22 + twitch,
        e.lookYaw * 0.65 - e.chest.rotation.y * 0.35 + Math.sin(elapsed * 3.2 + e.index) * 0.12,
        e.zombieTiltSign * (0.28 + 0.08 * Math.sin(elapsed * 2.1 + e.index)) - e.flinchDir.x * 0.15 * flAmp
      );

      e.gun.group.visible = false;

      // Outstretched grasping / clawing arms in chest space
      const clawFreq = isSprinter ? 10.5 : isBrute ? 4.8 : 6.0;
      const oscR = Math.sin(elapsed * clawFreq + e.index * 1.9);
      const oscL = Math.sin(elapsed * clawFreq + e.index * 1.9 + Math.PI * 0.85);

      let rx = 0.19 + oscR * 0.035;
      let ry = 0.38 + oscR * 0.055 + (isBrute ? 0.03 : 0);
      let rz = 0.43 + Math.max(0, oscR) * 0.055;

      let lx = -0.19 + oscL * 0.035;
      let ly = 0.37 + oscL * 0.055 + (isBrute ? 0.03 : 0);
      let lz = 0.42 + Math.max(0, oscL) * 0.055;

      if (isSwiping) {
        // Frantic double-claw lunge swipe arc
        if (atkT < 0.28) {
          const k = atkT / 0.28;
          rx = lerp(rx, 0.34, k);
          ry = lerp(ry, 0.56, k);
          rz = lerp(rz, 0.24, k);
          lx = lerp(lx, -0.32, k);
          ly = lerp(ly, 0.52, k);
          lz = lerp(lz, 0.26, k);
        } else if (atkT < 0.72) {
          const k = (atkT - 0.28) / 0.44;
          const s = k * k * (3 - 2 * k);
          rx = lerp(0.34, -0.06, s);
          ry = lerp(0.56, 0.24, s);
          rz = lerp(0.24, 0.51, s);
          lx = lerp(-0.32, 0.06, s);
          ly = lerp(0.52, 0.27, s);
          lz = lerp(0.26, 0.49, s);
        } else {
          const k = (atkT - 0.72) / 0.28;
          rx = lerp(-0.06, rx, k);
          ry = lerp(0.24, ry, k);
          rz = lerp(0.51, rz, k);
          lx = lerp(0.06, lx, k);
          ly = lerp(0.27, ly, k);
          lz = lerp(0.49, lz, k);
        }
      }

      const tR = _v1.set(rx, ry, rz);
      solveArm(e.shoulderR, e.elbowR, e.shoulderR.position, tR, _hintR);
      const tL = _v1.set(lx, ly, lz);
      solveArm(e.shoulderL, e.elbowL, e.shoulderL.position, tL, _hintL);
      return;
    }

    const aimRaiseBlend = aim;
    const shoulderWeightSway = e.lodShoulderSway;
    const cheekWeldCant = 0.092 * aimRaiseBlend; // subtle right-cheek weld onto buttstock
    const cheekWeldNod = 0.034 * aimRaiseBlend;

    e.chest.rotation.set(
      0.22 * c + 0.055 * aimRaiseBlend + lean + woundHunch + breathWave * 0.011 * breathAmp + gunPitchUp * aimRaiseBlend + e.flinchDir.y * 0.45 * flAmp - rc * 0.03 + 0.14 * blindW,
      -0.22 * aimRaiseBlend + twist + e.lookYaw * (0.24 + 0.08 * aimRaiseBlend) + e.scanYaw * 0.18 * scanBlend + e.limpSide * 0.07 * wounded + e.flinchDir.x * 0.5 * flAmp + Math.sin(elapsed * 2.9 + e.index) * 0.12 * blindW,
      -e.flinchDir.x * 0.3 * flAmp + clamp(e.svx * -0.03, -0.08, 0.08) * w - sway * 1.3 + shoulderWeightSway + e.limpSide * 0.045 * wounded + Math.sin(elapsed * 3.1 + e.index * 1.4) * 0.09 * blindW
    );
    e.neck.rotation.set(
      -aimPitch * (0.32 + 0.18 * aimRaiseBlend) - e.chest.rotation.x * 0.56 + cheekWeldNod + e.scanPitch * scanBlend - flAmp * 0.2 + rc * 0.04 + (-0.22 + Math.sin(elapsed * 5.2 + e.index) * 0.12) * blindW,
      0.22 * aimRaiseBlend - e.chest.rotation.y * 0.38 + e.lookYaw * 0.52 + e.scanYaw * 0.82 * scanBlend - twist * 0.65 + Math.sin(elapsed * 3.8 + e.index * 1.7) * 0.38 * blindW,
      cheekWeldCant - e.flinchDir.x * 0.12 * flAmp - e.scanYaw * 0.08 * scanBlend - sway * 0.32 + Math.cos(elapsed * 4.4 + e.index) * 0.16 * blindW
    );

    // Unarmed prison inmates: weapons hidden, relaxed natural arm swing at sides
    if (this.isPrisonInmate(e)) {
      e.gun.group.visible = false;
      e.gun.flash.visible = false;
      const swing = Math.sin(2 * Math.PI * p0) * 0.14 * w;
      _hintR.set(0.35, -0.4, -0.45);
      _hintL.set(-0.35, -0.4, -0.45);
      const tR = _v1.set(0.24, -0.04 + Math.abs(swing) * 0.15, 0.04 - swing);
      solveArm(e.shoulderR, e.elbowR, e.shoulderR.position, tR, _hintR);
      const tL = _v1.set(-0.24, -0.04 + Math.abs(swing) * 0.15, 0.04 + swing);
      solveArm(e.shoulderL, e.elbowL, e.shoulderL.position, tL, _hintL);
      return;
    }

    // gun pose: crisp tactical low-ready (~30–34° downward across chest) -> smooth raise to eye line-of-sight
    const gp = e.gun.group;
    if (!e.gun.pistol) {
      gp.position.set(
        lerp(0.092, 0.105, aimRaiseBlend),
        lerp(0.255, 0.425, aimRaiseBlend),
        lerp(0.235, 0.165, aimRaiseBlend)
      );
      gp.rotation.set(
        lerp(0.54, -aimPitch * 0.72, aimRaiseBlend), // ~31° downward low-ready -> eye line-of-sight
        lerp(-0.26, 0.0, aimRaiseBlend),
        lerp(0.075, 0.025, aimRaiseBlend)
      );
    } else {
      gp.position.set(
        lerp(0.078, 0.045, aimRaiseBlend),
        lerp(0.245, 0.435, aimRaiseBlend),
        lerp(0.245, 0.275, aimRaiseBlend)
      );
      gp.rotation.set(
        lerp(0.56, -aimPitch * 0.72, aimRaiseBlend), // ~32° downward low-ready -> eye line-of-sight
        lerp(-0.12, 0.0, aimRaiseBlend),
        lerp(0.03, 0.0, aimRaiseBlend)
      );
    }
    const moveSway = w * (1 - aimRaiseBlend * 0.65);
    gp.position.x += Math.sin(2 * Math.PI * p0) * 0.008 * moveSway;
    gp.position.y += breathWave * 0.0038 * breathAmp + Math.abs(Math.sin(2 * Math.PI * p0)) * 0.01 * moveSway * (0.5 + run);
    gp.position.z -= rc * 0.045 + flK * 0.03;
    gp.rotation.x -= rc * 0.07 + flK * 0.12;
    gp.rotation.z += flK * e.flinchDir.x * 0.1 + wounded * e.limpSide * 0.04;
    if (blindW > 0.001) {
      gp.position.y -= 0.085 * blindW;
      gp.position.x += Math.sin(elapsed * 4.1 + e.index) * 0.045 * blindW;
      gp.rotation.x += (0.42 + Math.sin(elapsed * 5.3 + e.index) * 0.14) * blindW;
      gp.rotation.y += Math.sin(elapsed * 3.7 + e.index) * 0.24 * blindW;
      gp.rotation.z += Math.cos(elapsed * 4.6 + e.index) * 0.18 * blindW;
    }
    gp.updateMatrix();
    const gq = gp.quaternion;
    // Natural ~35° dropped elbows (tucking slightly closer to ribs when aiming to avoid chicken-winging)
    _hintR.set(lerp(0.58, 0.46, aimRaiseBlend), -1.0, lerp(-0.32, -0.36, aimRaiseBlend));
    _hintL.set(lerp(-0.6, -0.48, aimRaiseBlend), -1.0, lerp(-0.26, -0.32, aimRaiseBlend));
    // wrist offset: hand centre is ~0.04 beyond wrist along the forearm, shift target slightly
    // Solve right arm then compute left target so solveArm's scratch vectors (_v1/_v2) never clobber tL.
    const tR = _v1.copy(e.gun.gripR).applyQuaternion(gq).add(gp.position).add(_v3.set(0, 0.032, -0.01));
    solveArm(e.shoulderR, e.elbowR, e.shoulderR.position, tR, _hintR);
    const tL = _v1.copy(e.gun.gripL).applyQuaternion(gq).add(gp.position).add(_v3.set(0, 0.03, 0));
    solveArm(e.shoulderL, e.elbowL, e.shoulderL.position, tL, _hintL);
  }

  // -------------------------------------------------------------------------
  // Death
  // -------------------------------------------------------------------------
  private killEnemy(e: Enemy, dir: THREE.Vector3, zone: HitZone, damage: number): void {
    e.alive = false;
    e.deadT = 0;
    e.settled = false;
    e.hasLOS = false;
    e.burstLeft = 0;
    e.gun.flash.visible = false;
    e.gun.group.visible = !this.zombieMode;
    // Keep weapon in the right hand while body flops
    e.root.updateMatrixWorld(true);
    e.handR.attach(e.gun.group);
    e.gun.group.position.set(0.0, -0.06, 0.02);
    e.gun.group.rotation.set(Math.PI / 2 - 0.2, 0, 0.1);
    e.gun.group.updateMatrix();

    // topple physics
    e.fallDir.copy(dir).setY(0).normalize();
    // axis rotating UP toward fallDir
    e.toppleAxis.crossVectors(UP, e.fallDir).normalize();
    e.toppleAng = 0;
    // start slow: knees buckle first, then gravity takes over (weighty fall)
    e.toppleVel = (zone === 'head' ? 2.2 : 1.4 + Math.min(1.5, damage / 60)) * 0.45;
    e.slide.copy(e.fallDir).multiplyScalar(1.6 + (damage > 60 ? 1.2 : 0.4));
    e.slide.addScaledVector(e.vel, 0.5);

    // convert current rotations to euler state for spring physics
    for (const j of e.joints) {
      _e1.setFromQuaternion(j.obj.quaternion, 'XYZ');
      j.ang.set(_e1.x, _e1.y, _e1.z);
      j.vel.set(rand(-3, 3), rand(-1.5, 1.5), rand(-3, 3));
    }
    // limp targets
    const jt = e.joints;
    jt[0].target.set(rand(-0.15, 0.25), rand(-0.3, 0.3), rand(-0.2, 0.2)); // chest
    jt[1].target.set(rand(-0.3, 0.3), rand(-0.5, 0.5), rand(-0.3, 0.3)); // neck
    jt[2].target.set(rand(-0.2, 0.5), 0, -rand(0.2, 0.7)); // shoulder L
    jt[3].target.set(rand(-0.2, 0.5), 0, rand(0.2, 0.7)); // shoulder R
    jt[4].target.set(-rand(0.2, 1.1), 0, 0);
    jt[5].target.set(-rand(0.2, 1.1), 0, 0);
    jt[6].target.set(-rand(0.2, 0.8), 0, -rand(0.05, 0.3)); // thighs fold forward as legs give out
    jt[7].target.set(-rand(0.2, 0.8), 0, rand(0.05, 0.3));
    jt[8].target.set(rand(0.6, 1.6), 0, 0); // knees buckle
    jt[9].target.set(rand(0.6, 1.6), 0, 0);
    // Shot zone kicks a joint
    if (zone === 'head') jt[1].vel.add(_v1.set(rand(-6, 6), rand(-4, 4), 0));
    if (zone === 'limb') jt[Math.floor(rand(2, 10))].vel.multiplyScalar(2.5);

    // Pelvis rotation resets (crouch etc. captured through height)
    e.vel.set(0, 0, 0);
    e.netFiringT = 0;
    if (this.isAuthoritative) {
      e.respawnTimer = rand(REINFORCEMENT_DELAY_MIN, REINFORCEMENT_DELAY_MAX);
    }
    this.syncHitboxes();

    if (!this.isAuthoritative || this.zombieMode) return;

    // team reaction
    for (const o of this.enemies) {
      if (!o.alive) continue;
      this.becomeAware(o, this.lastPlayerPos, false);
      if (o.mode === 'patrol') o.mode = 'alert';
    }
    const buddy = this.enemies.find((o) => o.alive);
    if (buddy) {
      buddy.shoutCd = 0;
      this.shoutGlobalCd = 0;
      this.shout(buddy, 'Man down!', 1);
    }
  }

  private updateDead(e: Enemy, dt: number): void {
    e.deadT += dt;

    // joint springs
    for (const j of e.joints) {
      const k = j.stiff;
      const cdamp = 2 * Math.sqrt(k) * 0.35;
      j.vel.x += ((j.target.x - j.ang.x) * k - j.vel.x * cdamp) * dt;
      j.vel.y += ((j.target.y - j.ang.y) * k - j.vel.y * cdamp) * dt;
      j.vel.z += ((j.target.z - j.ang.z) * k - j.vel.z * cdamp) * dt;
      j.ang.x += j.vel.x * dt;
      j.ang.y += j.vel.y * dt;
      j.ang.z += j.vel.z * dt;
      j.obj.rotation.set(j.ang.x, j.ang.y, j.ang.z);
    }

    // topple about axis through the feet
    if (!e.settled) {
      e.toppleVel += 16 * dt * Math.max(0.15, Math.sin(Math.min(e.toppleAng, Math.PI / 2)) + 0.3);
      e.toppleAng += e.toppleVel * dt;
      if (e.toppleAng >= Math.PI / 2) {
        e.toppleAng = Math.PI / 2;
        if (e.toppleVel > 1.2) {
          e.toppleVel = -e.toppleVel * 0.18;
          // impact kicks limbs
          for (const j of e.joints) j.vel.add(_v1.set(rand(-2, 2), rand(-1, 1), rand(-2, 2)));
        } else {
          e.settled = true;
          e.toppleVel = 0;
        }
      } else if (e.toppleAng < 1.2 && e.toppleVel < 0) {
        e.toppleVel = 0.5;
      }
      // horizontal slide with friction
      const sl = e.slide;
      this.tryMove(e, sl.x * dt, sl.z * dt);
      sl.multiplyScalar(Math.exp(-3.2 * dt));
    }

    // pelvis drops as the body falls
    const ang = e.toppleAng;
    // pelvis sinks with the buckling legs (frame-rate independent)
    e.pelvis.position.y = damp(e.pelvis.position.y, 0.74 - 0.12 * e.crouch, 9, dt);
    e.pelvis.position.x = damp(e.pelvis.position.x, 0, 8, dt);
    _q1.setFromAxisAngle(e.toppleAxis, ang);
    _q2.setFromAxisAngle(UP, e.yaw);
    e.root.quaternion.copy(_q1.multiply(_q2));
    e.root.position.y = e.home.y + 0.14 * Math.sin(Math.min(ang, Math.PI / 2));

    // Keep eyes closed on KIA operators
    e.eyelidL.scale.set(1.14, 1.04, 0.82);
    e.eyelidR.scale.set(1.14, 1.04, 0.82);
    e.eyelidL.position.y = 0.0062;
    e.eyelidR.position.y = 0.0062;

    // fade & removal
    if (e.deadT > CORPSE_LIFETIME - CORPSE_FADE) {
      const f = clamp((e.deadT - (CORPSE_LIFETIME - CORPSE_FADE)) / CORPSE_FADE, 0, 1);
      for (const m of e.materials) {
        if ((m as THREE.MeshBasicMaterial).visible === false) continue;
        const baseOp = typeof m.userData.baseOpacity === 'number' ? m.userData.baseOpacity : 1;
        m.transparent = true;
        m.opacity = baseOp * (1 - f);
      }
    }
    if (e.deadT >= CORPSE_LIFETIME) {
      e.root.visible = false;
    }
  }

  // -------------------------------------------------------------------------
  // Particles (pooled sparks + biological hit mist & tactical fabric puffs)
  // -------------------------------------------------------------------------
  private emitImpact(point: THREE.Vector3, normal: THREE.Vector3, zone: HitZone): void {
    // Armor plate micro-sparks only on torso hits (vest/SAPI plate); head & limb are fleshy impacts
    if (zone === 'torso') {
      const sparkCount = 4;
      for (let i = 0; i < sparkCount; i++) {
        const k = this.pNext;
        this.pNext = (this.pNext + 1) % EnemyManager.PCOUNT;
        const i3 = k * 3;
        this.pPos[i3] = point.x;
        this.pPos[i3 + 1] = point.y;
        this.pPos[i3 + 2] = point.z;
        const sp = rand(1.4, 3.6);
        this.pVel[i3] = normal.x * sp + rand(-1, 1) * sp * 0.5;
        this.pVel[i3 + 1] = normal.y * sp + rand(0.2, 1.0) * sp * 0.5;
        this.pVel[i3 + 2] = normal.z * sp + rand(-1, 1) * sp * 0.5;
        this.pLife[k] = this.pMax[k] = rand(0.12, 0.28);
        this.pBase[i3] = 0.95;
        this.pBase[i3 + 1] = rand(0.55, 0.78);
        this.pBase[i3 + 2] = 0.25;
      }
      this.pActive = EnemyManager.PCOUNT;
    }

    // Biological hit mist + tactical fabric/kevlar fiber puff (viscerally distinct from steel/concrete sparks)
    const mistCount = zone === 'head' ? 11 : zone === 'torso' ? 9 : 8;
    const fabricCount = zone === 'head' ? 3 : 6;
    for (let i = 0; i < mistCount; i++) {
      const k = this.bNext;
      this.bNext = (this.bNext + 1) % EnemyManager.BCOUNT;
      const i3 = k * 3;
      this.bPos[i3] = point.x + rand(-0.025, 0.025);
      this.bPos[i3 + 1] = point.y + rand(-0.025, 0.025);
      this.bPos[i3 + 2] = point.z + rand(-0.025, 0.025);
      const sp = rand(0.55, zone === 'head' ? 2.4 : 1.85);
      this.bVel[i3] = normal.x * sp + rand(-0.7, 0.7) * sp * 0.65;
      this.bVel[i3 + 1] = normal.y * sp + rand(0.1, 0.9) * sp * 0.45;
      this.bVel[i3 + 2] = normal.z * sp + rand(-0.7, 0.7) * sp * 0.65;
      this.bLife[k] = this.bMax[k] = rand(0.28, 0.56);
      this.bDrag[k] = 3.6;
      // Subtle muted dark crimson biological mist
      this.bBase[i3] = rand(0.32, 0.46);
      this.bBase[i3 + 1] = rand(0.035, 0.065);
      this.bBase[i3 + 2] = rand(0.035, 0.055);
    }
    for (let i = 0; i < fabricCount; i++) {
      const k = this.bNext;
      this.bNext = (this.bNext + 1) % EnemyManager.BCOUNT;
      const i3 = k * 3;
      this.bPos[i3] = point.x + rand(-0.03, 0.03);
      this.bPos[i3 + 1] = point.y + rand(-0.03, 0.03);
      this.bPos[i3 + 2] = point.z + rand(-0.03, 0.03);
      const sp = rand(0.35, 1.35);
      this.bVel[i3] = normal.x * sp + rand(-0.9, 0.9) * sp * 0.6;
      this.bVel[i3 + 1] = normal.y * sp + rand(0.15, 0.75) * sp * 0.5;
      this.bVel[i3 + 2] = normal.z * sp + rand(-0.9, 0.9) * sp * 0.6;
      this.bLife[k] = this.bMax[k] = rand(0.36, 0.72);
      this.bDrag[k] = 2.6;
      // Dusty tactical ripstop/cordura fabric puff
      const v = rand(0.26, 0.38);
      this.bBase[i3] = v;
      this.bBase[i3 + 1] = v * 0.96;
      this.bBase[i3 + 2] = v * 0.86;
    }
    this.bActive = EnemyManager.BCOUNT;
  }

  private updateParticles(dt: number): void {
    if (this.pActive > 0) {
      let any = false;
      for (let k = 0; k < EnemyManager.PCOUNT; k++) {
        const i3 = k * 3;
        if (this.pLife[k] <= 0) {
          this.pPos[i3 + 1] = -100;
          this.pCol[i3] = this.pCol[i3 + 1] = this.pCol[i3 + 2] = 0;
          continue;
        }
        any = true;
        this.pLife[k] -= dt;
        this.pVel[i3 + 1] -= 9.8 * dt * 0.6;
        this.pPos[i3] += this.pVel[i3] * dt;
        this.pPos[i3 + 1] += this.pVel[i3 + 1] * dt;
        this.pPos[i3 + 2] += this.pVel[i3 + 2] * dt;
        if (this.pPos[i3 + 1] < 0.02) {
          this.pPos[i3 + 1] = 0.02;
          this.pVel[i3 + 1] *= -0.3;
        }
        const f = clamp(this.pLife[k] / this.pMax[k], 0, 1);
        this.pCol[i3] = this.pBase[i3] * f;
        this.pCol[i3 + 1] = this.pBase[i3 + 1] * f;
        this.pCol[i3 + 2] = this.pBase[i3 + 2] * f;
      }
      this.pGeo.attributes.position.needsUpdate = true;
      this.pGeo.attributes.color.needsUpdate = true;
      if (!any) this.pActive = 0;
    }

    if (this.bActive > 0) {
      let anyBio = false;
      for (let k = 0; k < EnemyManager.BCOUNT; k++) {
        const i3 = k * 3;
        if (this.bLife[k] <= 0) {
          this.bPos[i3 + 1] = -100;
          this.bCol[i3] = this.bCol[i3 + 1] = this.bCol[i3 + 2] = 0;
          continue;
        }
        anyBio = true;
        this.bLife[k] -= dt;
        const drag = Math.exp(-this.bDrag[k] * dt);
        this.bVel[i3] *= drag;
        this.bVel[i3 + 1] = this.bVel[i3 + 1] * drag - 2.4 * dt;
        this.bVel[i3 + 2] *= drag;
        this.bPos[i3] += this.bVel[i3] * dt;
        this.bPos[i3 + 1] += this.bVel[i3 + 1] * dt;
        this.bPos[i3 + 2] += this.bVel[i3 + 2] * dt;
        if (this.bPos[i3 + 1] < 0.03) {
          this.bPos[i3 + 1] = 0.03;
          this.bVel[i3 + 1] = 0;
        }
        const f = clamp(this.bLife[k] / this.bMax[k], 0, 1);
        const fade = f * f;
        this.bCol[i3] = this.bBase[i3] * fade;
        this.bCol[i3 + 1] = this.bBase[i3 + 1] * fade;
        this.bCol[i3 + 2] = this.bBase[i3 + 2] * fade;
      }
      this.bGeo.attributes.position.needsUpdate = true;
      this.bGeo.attributes.color.needsUpdate = true;
      if (!anyBio) this.bActive = 0;
    }
  }
}

