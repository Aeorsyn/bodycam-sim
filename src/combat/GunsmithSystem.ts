import type {
  AmmoTypeId,
  ComputedWeaponStats,
  GearItemSpec,
  GunPartSlot,
  GunPartSpec,
  ItemRarity,
  WeaponBlueprint,
  WeaponId,
} from '../types/weapons';

export interface AmmoTypeSpec {
  id: AmmoTypeId;
  name: string;
  rarity: ItemRarity;
  price: number;
  damageMul: number;
  velocityMul: number;
  recoilMul: number;
  armorPen: number;
  suppressedBonus?: boolean;
  incendiary?: boolean;
}

export interface NamedWeaponVariant extends WeaponBlueprint {
  variantId: string;
  namedVariant: string;
}

export interface GunsmithCatalog {
  weapons: WeaponBlueprint[];
  namedVariants: NamedWeaponVariant[];
  parts: GunPartSpec[];
  ammoTypes: AmmoTypeSpec[];
  gear: GearItemSpec[];
}

export const BASE_WEAPONS: WeaponBlueprint[] = [
  {
    id: 'g19',
    name: 'Glock 19 Gen5',
    category: 'pistol',
    caliber: '9x19mm',
    rarity: 'common',
    baseDamage: 28,
    baseRpm: 520,
    baseMag: 15,
    baseSpreadMoa: 4.2,
    baseRecoil: 0.72,
    baseVelocity: 375,
    fullAuto: false,
    price: 0,
  },
  {
    id: 'm1911',
    name: 'Colt M1911A1',
    category: 'pistol',
    caliber: '.45 ACP',
    rarity: 'uncommon',
    baseDamage: 38,
    baseRpm: 400,
    baseMag: 8,
    baseSpreadMoa: 3.6,
    baseRecoil: 0.92,
    baseVelocity: 260,
    fullAuto: false,
    price: 650,
  },
  {
    id: 'deagle',
    name: 'Desert Eagle .50 AE',
    category: 'pistol',
    caliber: '.50 AE',
    rarity: 'rare',
    baseDamage: 66,
    baseRpm: 250,
    baseMag: 7,
    baseSpreadMoa: 3.4,
    baseRecoil: 1.55,
    baseVelocity: 470,
    fullAuto: false,
    price: 2200,
  },
  {
    id: 'mk18',
    name: 'MK18 Mod 1',
    category: 'rifle',
    caliber: '5.56x45mm',
    rarity: 'common',
    baseDamage: 34,
    baseRpm: 720,
    baseMag: 30,
    baseSpreadMoa: 2.4,
    baseRecoil: 0.95,
    baseVelocity: 790,
    fullAuto: true,
    price: 0,
  },
  {
    id: 'ak74',
    name: 'AK-74M',
    category: 'rifle',
    caliber: '5.45x39mm',
    rarity: 'uncommon',
    baseDamage: 37,
    baseRpm: 650,
    baseMag: 30,
    baseSpreadMoa: 2.9,
    baseRecoil: 1.08,
    baseVelocity: 880,
    fullAuto: true,
    price: 1800,
  },
  {
    id: 'aug',
    name: 'Steyr AUG A3',
    category: 'rifle',
    caliber: '5.56x45mm',
    rarity: 'rare',
    baseDamage: 36,
    baseRpm: 700,
    baseMag: 30,
    baseSpreadMoa: 1.95,
    baseRecoil: 0.86,
    baseVelocity: 940,
    fullAuto: true,
    price: 2800,
  },
  {
    id: 'scar',
    name: 'FN SCAR-H',
    category: 'rifle',
    caliber: '7.62x51mm',
    rarity: 'ultra_rare',
    baseDamage: 52,
    baseRpm: 600,
    baseMag: 20,
    baseSpreadMoa: 1.7,
    baseRecoil: 1.32,
    baseVelocity: 800,
    fullAuto: true,
    price: 4200,
  },
  {
    id: 'm24',
    name: 'Remington M24 SWS',
    category: 'sniper',
    caliber: '7.62x51mm',
    rarity: 'rare',
    baseDamage: 92,
    baseRpm: 58,
    baseMag: 5,
    baseSpreadMoa: 0.75,
    baseRecoil: 1.45,
    baseVelocity: 853,
    fullAuto: false,
    price: 3600,
  },
  {
    id: 'barrett',
    name: 'Barrett M82A1',
    category: 'sniper',
    caliber: '.50 BMG',
    rarity: 'legendary',
    baseDamage: 145,
    baseRpm: 80,
    baseMag: 10,
    baseSpreadMoa: 0.9,
    baseRecoil: 2.15,
    baseVelocity: 853,
    fullAuto: false,
    price: 7500,
  },
];

export const NAMED_WEAPON_VARIANTS: NamedWeaponVariant[] = [
  {
    variantId: 'variant_street_sweeper_mk18',
    id: 'mk18',
    name: 'MK18 Mod 1',
    namedVariant: '"Street Sweeper" MK18',
    category: 'rifle',
    caliber: '5.56x45mm',
    rarity: 'uncommon',
    baseDamage: 36,
    baseRpm: 770,
    baseMag: 35,
    baseSpreadMoa: 2.2,
    baseRecoil: 0.9,
    baseVelocity: 810,
    fullAuto: true,
    price: 2400,
  },
  {
    variantId: 'variant_red_curtain_ak74',
    id: 'ak74',
    name: 'AK-74M',
    namedVariant: '"Red Curtain" AK-74M',
    category: 'rifle',
    caliber: '5.45x39mm',
    rarity: 'rare',
    baseDamage: 41,
    baseRpm: 685,
    baseMag: 30,
    baseSpreadMoa: 2.35,
    baseRecoil: 0.96,
    baseVelocity: 910,
    fullAuto: true,
    price: 3400,
  },
  {
    variantId: 'variant_alpine_ghost_aug',
    id: 'aug',
    name: 'Steyr AUG A3',
    namedVariant: '"Alpine Ghost" AUG A3',
    category: 'rifle',
    caliber: '5.56x45mm',
    rarity: 'ultra_rare',
    baseDamage: 40,
    baseRpm: 740,
    baseMag: 36,
    baseSpreadMoa: 1.5,
    baseRecoil: 0.78,
    baseVelocity: 980,
    fullAuto: true,
    price: 4900,
  },
  {
    variantId: 'variant_cartel_gold_deagle',
    id: 'deagle',
    name: 'Desert Eagle .50 AE',
    namedVariant: '"Cartel Gold" Deagle',
    category: 'pistol',
    caliber: '.50 AE',
    rarity: 'ultra_rare',
    baseDamage: 78,
    baseRpm: 280,
    baseMag: 9,
    baseSpreadMoa: 2.8,
    baseRecoil: 1.38,
    baseVelocity: 500,
    fullAuto: false,
    price: 4600,
  },
  {
    variantId: 'variant_dreadport_sovereign_scar',
    id: 'scar',
    name: 'FN SCAR-H',
    namedVariant: '"Dreadport Sovereign" SCAR-H',
    category: 'rifle',
    caliber: '7.62x51mm',
    rarity: 'legendary',
    baseDamage: 60,
    baseRpm: 640,
    baseMag: 25,
    baseSpreadMoa: 1.35,
    baseRecoil: 1.12,
    baseVelocity: 860,
    fullAuto: true,
    price: 7200,
  },
  {
    variantId: 'variant_widowmaker_m24',
    id: 'm24',
    name: 'Remington M24 SWS',
    namedVariant: '"Widowmaker" M24',
    category: 'sniper',
    caliber: '7.62x51mm',
    rarity: 'legendary',
    baseDamage: 118,
    baseRpm: 68,
    baseMag: 7,
    baseSpreadMoa: 0.45,
    baseRecoil: 1.2,
    baseVelocity: 940,
    fullAuto: false,
    price: 7800,
  },
];

export const GUNSMITH_PARTS: GunPartSpec[] = [
  // Barrel
  {
    id: 'barrel_std',
    slot: 'barrel',
    name: 'Standard Factory Barrel',
    rarity: 'common',
    price: 0,
    compatible: ['pistol', 'rifle', 'sniper'],
  },
  {
    id: 'barrel_cqb',
    slot: 'barrel',
    name: 'CQB Short Barrel',
    rarity: 'uncommon',
    price: 450,
    compatible: ['pistol', 'rifle'],
    rpmMul: 1.06,
    recoilMul: 1.05,
    spreadMul: 1.12,
    velocityMul: 0.92,
    reloadMul: 0.95,
  },
  {
    id: 'barrel_match_fluted',
    slot: 'barrel',
    name: 'Match Fluted Barrel',
    rarity: 'rare',
    price: 1150,
    compatible: ['pistol', 'rifle', 'sniper'],
    damageMul: 1.08,
    spreadMul: 0.76,
    velocityMul: 1.14,
    recoilMul: 0.94,
  },
  {
    id: 'barrel_integral_suppressed',
    slot: 'barrel',
    name: 'Integral Suppressed Barrel',
    rarity: 'ultra_rare',
    price: 1950,
    compatible: ['pistol', 'rifle', 'sniper'],
    damageMul: 1.02,
    recoilMul: 0.86,
    spreadMul: 0.85,
    velocityMul: 0.95,
    suppressed: true,
  },

  // BCG (Bolt Carrier Group / Slide Internals)
  {
    id: 'bcg_milspec',
    slot: 'bcg',
    name: 'Mil-Spec BCG',
    rarity: 'common',
    price: 0,
    compatible: ['pistol', 'rifle', 'sniper'],
  },
  {
    id: 'bcg_nib_lowmass',
    slot: 'bcg',
    name: 'NiB Low-Mass BCG',
    rarity: 'rare',
    price: 900,
    compatible: ['pistol', 'rifle', 'sniper'],
    rpmMul: 1.12,
    recoilMul: 0.93,
    reloadMul: 0.92,
  },
  {
    id: 'bcg_enhanced_heavy',
    slot: 'bcg',
    name: 'Enhanced Heavy BCG',
    rarity: 'ultra_rare',
    price: 1350,
    compatible: ['rifle', 'sniper'],
    damageMul: 1.06,
    rpmMul: 0.95,
    recoilMul: 0.82,
    velocityMul: 1.05,
  },

  // Charging Handle
  {
    id: 'ch_standard',
    slot: 'charging_handle',
    name: 'Standard Charging Handle',
    rarity: 'common',
    price: 0,
    compatible: ['pistol', 'rifle', 'sniper'],
  },
  {
    id: 'ch_ambi_raptor',
    slot: 'charging_handle',
    name: 'Ambi Raptor Charging Handle',
    rarity: 'uncommon',
    price: 380,
    compatible: ['pistol', 'rifle', 'sniper'],
    reloadMul: 0.85,
    recoilMul: 0.97,
  },

  // Trigger
  {
    id: 'trigger_milspec',
    slot: 'trigger',
    name: 'Mil-Spec Trigger',
    rarity: 'common',
    price: 0,
    compatible: ['pistol', 'rifle', 'sniper'],
  },
  {
    id: 'trigger_2stage_match',
    slot: 'trigger',
    name: '2-Stage Match Trigger',
    rarity: 'rare',
    price: 850,
    compatible: ['pistol', 'rifle', 'sniper'],
    spreadMul: 0.78,
    recoilMul: 0.92,
    rpmMul: 1.05,
  },
  {
    id: 'trigger_binary_rapid',
    slot: 'trigger',
    name: 'Binary Rapid Trigger',
    rarity: 'ultra_rare',
    price: 1650,
    compatible: ['pistol', 'rifle'],
    rpmMul: 1.24,
    recoilMul: 1.1,
    spreadMul: 1.06,
  },

  // Muzzle
  {
    id: 'muzzle_birdcage',
    slot: 'muzzle',
    name: 'A2 Birdcage Flash Hider',
    rarity: 'common',
    price: 0,
    compatible: ['pistol', 'rifle', 'sniper'],
  },
  {
    id: 'muzzle_compensator',
    slot: 'muzzle',
    name: 'Tactical Compensator',
    rarity: 'uncommon',
    price: 520,
    compatible: ['pistol', 'rifle', 'sniper'],
    recoilMul: 0.82,
    spreadMul: 0.92,
  },
  {
    id: 'muzzle_suppressor',
    slot: 'muzzle',
    name: 'QD Tactical Suppressor',
    rarity: 'rare',
    price: 1400,
    compatible: ['pistol', 'rifle', 'sniper'],
    recoilMul: 0.88,
    spreadMul: 0.9,
    velocityMul: 1.03,
    suppressed: true,
  },

  // Magazine
  {
    id: 'mag_standard',
    slot: 'magazine',
    name: 'Standard Magazine',
    rarity: 'common',
    price: 0,
    compatible: ['pistol', 'rifle', 'sniper'],
  },
  {
    id: 'mag_extended',
    slot: 'magazine',
    name: 'Extended Magazine',
    rarity: 'uncommon',
    price: 480,
    compatible: ['pistol', 'rifle', 'sniper'],
    magBonus: 10,
    reloadMul: 1.06,
  },
  {
    id: 'mag_drum',
    slot: 'magazine',
    name: 'High-Cap Drum Magazine',
    rarity: 'ultra_rare',
    price: 1550,
    compatible: ['pistol', 'rifle'],
    magBonus: 30,
    reloadMul: 1.22,
    recoilMul: 0.96,
  },
];

export const AMMO_TYPES: AmmoTypeSpec[] = [
  {
    id: 'fmj',
    name: 'FMJ Ball',
    rarity: 'common',
    price: 0,
    damageMul: 1.0,
    velocityMul: 1.0,
    recoilMul: 1.0,
    armorPen: 0.3,
  },
  {
    id: 'jhp',
    name: 'JHP Hollow Point',
    rarity: 'uncommon',
    price: 350,
    damageMul: 1.18,
    velocityMul: 0.96,
    recoilMul: 1.02,
    armorPen: 0.15,
  },
  {
    id: 'ap',
    name: 'AP Black-Tip',
    rarity: 'rare',
    price: 850,
    damageMul: 1.04,
    velocityMul: 1.12,
    recoilMul: 1.08,
    armorPen: 0.82,
  },
  {
    id: 'subsonic',
    name: 'Subsonic Match',
    rarity: 'rare',
    price: 650,
    damageMul: 0.94,
    velocityMul: 0.78,
    recoilMul: 0.84,
    armorPen: 0.28,
    suppressedBonus: true,
  },
  {
    id: 'incendiary',
    name: 'API Incendiary',
    rarity: 'ultra_rare',
    price: 1450,
    damageMul: 1.26,
    velocityMul: 1.05,
    recoilMul: 1.14,
    armorPen: 0.58,
    incendiary: true,
  },
];

export const GEAR_ITEMS: GearItemSpec[] = [
  // Armor (4 tiers)
  {
    id: 'armor_patrol_iiia',
    slot: 'armor',
    name: 'Patrol IIIA Soft Vest',
    rarity: 'common',
    price: 0,
    armorReduction: 0.15,
    maxHpBonus: 15,
  },
  {
    id: 'armor_swat_jpc',
    slot: 'armor',
    name: 'SWAT JPC Plate Carrier',
    rarity: 'uncommon',
    price: 1100,
    armorReduction: 0.28,
    maxHpBonus: 35,
  },
  {
    id: 'armor_aegis_iv',
    slot: 'armor',
    name: '"Aegis" Level IV Ceramic Rig',
    rarity: 'rare',
    price: 2600,
    armorReduction: 0.42,
    maxHpBonus: 65,
  },
  {
    id: 'armor_dreadport_jugger',
    slot: 'armor',
    name: '"Dreadport Juggernaut" Titan Plate',
    rarity: 'legendary',
    price: 5400,
    armorReduction: 0.56,
    maxHpBonus: 110,
  },

  // Backpacks (4 tiers)
  {
    id: 'pack_sling',
    slot: 'backpack',
    name: 'Patrol Sling Bag',
    rarity: 'common',
    price: 0,
    lootCapacityBonus: 4,
    ammoReserveBonus: 30,
  },
  {
    id: 'pack_tactical_24',
    slot: 'backpack',
    name: 'Tactical 24h Assault Pack',
    rarity: 'uncommon',
    price: 850,
    lootCapacityBonus: 10,
    ammoReserveBonus: 75,
  },
  {
    id: 'pack_smuggler_rig',
    slot: 'backpack',
    name: '"Harbor Smuggler" Rucksack',
    rarity: 'rare',
    price: 2100,
    lootCapacityBonus: 20,
    ammoReserveBonus: 140,
  },
  {
    id: 'pack_black_ops_vault',
    slot: 'backpack',
    name: '"Phantom Vault" Spec-Ops Pack',
    rarity: 'legendary',
    price: 4500,
    lootCapacityBonus: 35,
    ammoReserveBonus: 240,
  },
];

const DEFAULT_PARTS: Record<GunPartSlot, string> = {
  barrel: 'barrel_std',
  bcg: 'bcg_milspec',
  charging_handle: 'ch_standard',
  trigger: 'trigger_milspec',
  muzzle: 'muzzle_birdcage',
  magazine: 'mag_standard',
};

export class GunsmithSystem {
  private readonly ownedIds = new Set<string>([
    'g19',
    'mk18',
    'barrel_std',
    'bcg_milspec',
    'ch_standard',
    'trigger_milspec',
    'muzzle_birdcage',
    'mag_standard',
    'fmj',
    'armor_patrol_iiia',
    'pack_sling',
  ]);

  private activeWeaponId: WeaponId = 'g19';
  private activeVariantByWeapon = new Map<WeaponId, string>();
  private equippedParts = new Map<WeaponId, Record<GunPartSlot, string>>();
  private ammoByWeapon = new Map<WeaponId, AmmoTypeId>();
  private equippedGear: Record<'armor' | 'backpack', string> = {
    armor: 'armor_patrol_iiia',
    backpack: 'pack_sling',
  };

  constructor() {
    for (const w of BASE_WEAPONS) {
      this.equippedParts.set(w.id, { ...DEFAULT_PARTS });
      this.ammoByWeapon.set(w.id, 'fmj');
    }
  }

  public getCatalog(): GunsmithCatalog {
    return {
      weapons: BASE_WEAPONS,
      namedVariants: NAMED_WEAPON_VARIANTS,
      parts: GUNSMITH_PARTS,
      ammoTypes: AMMO_TYPES,
      gear: GEAR_ITEMS,
    };
  }

  public getOwnedIds(): string[] {
    return Array.from(this.ownedIds);
  }

  public unlockItem(id: string, cash: number): { ok: boolean; cost: number } {
    if (this.ownedIds.has(id)) {
      return { ok: true, cost: 0 };
    }

    const price = this.findItemPrice(id);
    if (price === null || cash < price) {
      return { ok: false, cost: 0 };
    }

    this.ownedIds.add(id);

    // If unlocking a named variant, also unlock its base weapon id for convenience
    const variant = NAMED_WEAPON_VARIANTS.find((v) => v.variantId === id);
    if (variant) {
      this.ownedIds.add(variant.id);
      this.activeVariantByWeapon.set(variant.id, variant.variantId);
    }

    return { ok: true, cost: price };
  }

  public equipWeapon(id: WeaponId | string): boolean {
    const variant = NAMED_WEAPON_VARIANTS.find((v) => v.variantId === id);
    if (variant) {
      if (!this.ownedIds.has(variant.variantId)) return false;
      this.activeWeaponId = variant.id;
      this.activeVariantByWeapon.set(variant.id, variant.variantId);
      return true;
    }

    const base = BASE_WEAPONS.find((w) => w.id === id);
    if (!base || !this.ownedIds.has(base.id)) return false;
    this.activeWeaponId = base.id;
    return true;
  }

  public equipPart(weaponId: WeaponId, slot: GunPartSlot, partId: string): boolean {
    const weapon = BASE_WEAPONS.find((w) => w.id === weaponId);
    const part = GUNSMITH_PARTS.find((p) => p.id === partId && p.slot === slot);
    if (!weapon || !part || !this.ownedIds.has(partId)) return false;
    if (part.compatible && !part.compatible.includes(weapon.category)) return false;

    const current = this.equippedParts.get(weaponId) ?? { ...DEFAULT_PARTS };
    current[slot] = partId;
    this.equippedParts.set(weaponId, current);
    return true;
  }

  public setAmmoType(weaponId: WeaponId, ammo: AmmoTypeId): boolean {
    if (!this.ownedIds.has(ammo)) return false;
    const spec = AMMO_TYPES.find((a) => a.id === ammo);
    if (!spec) return false;
    this.ammoByWeapon.set(weaponId, ammo);
    return true;
  }

  public equipGear(slot: 'armor' | 'backpack', gearId: string): boolean {
    const item = GEAR_ITEMS.find((g) => g.id === gearId && g.slot === slot);
    if (!item || !this.ownedIds.has(gearId)) return false;
    this.equippedGear[slot] = gearId;
    return true;
  }

  public getActiveWeaponId(): WeaponId {
    return this.activeWeaponId;
  }

  public getActiveBlueprint(weaponId: WeaponId = this.activeWeaponId): WeaponBlueprint {
    const variantId = this.activeVariantByWeapon.get(weaponId);
    if (variantId) {
      const variant = NAMED_WEAPON_VARIANTS.find((v) => v.variantId === variantId);
      if (variant) return variant;
    }
    return BASE_WEAPONS.find((w) => w.id === weaponId) ?? BASE_WEAPONS[0];
  }

  public getEquippedParts(weaponId: WeaponId): Record<GunPartSlot, string> {
    return { ...(this.equippedParts.get(weaponId) ?? DEFAULT_PARTS) };
  }

  public getEquippedGear(): { armor: GearItemSpec; backpack: GearItemSpec } {
    const armor =
      GEAR_ITEMS.find((g) => g.id === this.equippedGear.armor) ?? GEAR_ITEMS[0];
    const backpack =
      GEAR_ITEMS.find((g) => g.id === this.equippedGear.backpack) ??
      GEAR_ITEMS.find((g) => g.slot === 'backpack')!;
    return { armor, backpack };
  }

  public computeStats(weaponId: WeaponId): ComputedWeaponStats {
    const bp = this.getActiveBlueprint(weaponId);
    const partsMap = this.equippedParts.get(weaponId) ?? DEFAULT_PARTS;
    const ammoId = this.ammoByWeapon.get(weaponId) ?? 'fmj';
    const ammoSpec = AMMO_TYPES.find((a) => a.id === ammoId) ?? AMMO_TYPES[0];

    let damageMul = ammoSpec.damageMul;
    let rpmMul = 1;
    let recoilMul = bp.baseRecoil * ammoSpec.recoilMul;
    let spreadMul = 1;
    let velocityMul = ammoSpec.velocityMul;
    let reloadMul = 1;
    let magBonus = 0;
    let suppressed = false;

    for (const partId of Object.values(partsMap)) {
      const part = GUNSMITH_PARTS.find((p) => p.id === partId);
      if (!part) continue;
      if (part.damageMul) damageMul *= part.damageMul;
      if (part.rpmMul) rpmMul *= part.rpmMul;
      if (part.recoilMul) recoilMul *= part.recoilMul;
      if (part.spreadMul) spreadMul *= part.spreadMul;
      if (part.velocityMul) velocityMul *= part.velocityMul;
      if (part.reloadMul) reloadMul *= part.reloadMul;
      if (part.magBonus) magBonus += part.magBonus;
      if (part.suppressed) suppressed = true;
    }

    // Scale magazine bonus sensibly for pistols & snipers
    const scaledMagBonus =
      bp.category === 'sniper'
        ? Math.round(magBonus * 0.3)
        : bp.category === 'pistol'
          ? Math.round(magBonus * 0.5)
          : magBonus;

    return {
      damage: Math.round(bp.baseDamage * damageMul),
      rpm: Math.round(bp.baseRpm * rpmMul),
      magSize: Math.max(1, bp.baseMag + scaledMagBonus),
      spreadMoa: Number((bp.baseSpreadMoa * spreadMul).toFixed(2)),
      recoilMul: Number(recoilMul.toFixed(3)),
      velocity: Math.round(bp.baseVelocity * velocityMul),
      reloadMul: Number(reloadMul.toFixed(3)),
      suppressed,
      armorPen: ammoSpec.armorPen,
      fullAuto: bp.fullAuto,
      ammoType: ammoId,
    };
  }

  private findItemPrice(id: string): number | null {
    const w = BASE_WEAPONS.find((x) => x.id === id);
    if (w) return w.price;
    const v = NAMED_WEAPON_VARIANTS.find((x) => x.variantId === id);
    if (v) return v.price;
    const p = GUNSMITH_PARTS.find((x) => x.id === id);
    if (p) return p.price;
    const a = AMMO_TYPES.find((x) => x.id === id);
    if (a) return a.price;
    const g = GEAR_ITEMS.find((x) => x.id === id);
    if (g) return g.price;
    return null;
  }
}
