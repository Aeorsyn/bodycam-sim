export type WeaponId =
  | 'g19'
  | 'm1911'
  | 'deagle'
  | 'mk18'
  | 'ak74'
  | 'aug'
  | 'scar'
  | 'm24'
  | 'barrett';

export type ItemRarity = 'common' | 'uncommon' | 'rare' | 'ultra_rare' | 'legendary';

export type AmmoTypeId = 'fmj' | 'jhp' | 'ap' | 'subsonic' | 'incendiary';

export type GunPartSlot =
  | 'barrel'
  | 'bcg'
  | 'charging_handle'
  | 'trigger'
  | 'muzzle'
  | 'magazine';

export interface GunPartSpec {
  id: string;
  slot: GunPartSlot;
  name: string;
  rarity: ItemRarity;
  price: number;
  compatible?: ('pistol' | 'rifle' | 'sniper')[];
  damageMul?: number;
  rpmMul?: number;
  recoilMul?: number;
  spreadMul?: number;
  velocityMul?: number;
  reloadMul?: number;
  magBonus?: number;
  suppressed?: boolean;
}

export interface WeaponBlueprint {
  id: WeaponId;
  name: string;
  category: 'pistol' | 'rifle' | 'sniper';
  caliber: string;
  rarity: ItemRarity;
  baseDamage: number;
  baseRpm: number;
  baseMag: number;
  baseSpreadMoa: number;
  baseRecoil: number;
  baseVelocity: number;
  fullAuto: boolean;
  price: number;
  namedVariant?: string;
}

export interface GearItemSpec {
  id: string;
  slot: 'armor' | 'backpack';
  name: string;
  rarity: ItemRarity;
  price: number;
  armorReduction?: number;
  maxHpBonus?: number;
  lootCapacityBonus?: number;
  ammoReserveBonus?: number;
}

export interface ComputedWeaponStats {
  damage: number;
  rpm: number;
  magSize: number;
  spreadMoa: number;
  recoilMul: number;
  velocity: number;
  reloadMul: number;
  suppressed: boolean;
  armorPen: number;
  fullAuto: boolean;
  ammoType: AmmoTypeId;
}
