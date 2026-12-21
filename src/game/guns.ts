export type GunId = 'rifle' | 'scatter' | 'marksman';

export type Gun = {
  id: GunId;
  name: string;
  /** Rounds per magazine. */
  mag: number;
  /** Health taken per hit (players have 100). */
  damage: number;
  reloadMs: number;
  /** Minimum time between shots. */
  fireDelayMs: number;
  /** Where the muzzle tip sits in the 240×160 gun drawing. */
  muzzleY: number;
};

export const GUNS: Gun[] = [
  { id: 'rifle', name: 'Pulse Rifle', mag: 12, damage: 25, reloadMs: 1800, fireDelayMs: 180, muzzleY: 8 },
  { id: 'scatter', name: 'Scatter Gun', mag: 4, damage: 50, reloadMs: 2200, fireDelayMs: 600, muzzleY: 22 },
  { id: 'marksman', name: 'Marksman', mag: 3, damage: 100, reloadMs: 2600, fireDelayMs: 1200, muzzleY: 0 },
];

export type Rarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';

export type Skin = { id: string; name: string; base: string; accent: string; rarity: Rarity };

export const SKINS: Skin[] = [
  { id: 'jungle', name: 'Jungle', base: '#4A5A3A', accent: '#C9B37E', rarity: 'COMMON' },
  { id: 'arctic', name: 'Arctic', base: '#DDE6EA', accent: '#3FD0E0', rarity: 'RARE' },
  { id: 'ember', name: 'Ember', base: '#2B2522', accent: '#FF7A1A', rarity: 'EPIC' },
  { id: 'gold', name: 'Gold', base: '#C9A227', accent: '#FFF1B8', rarity: 'LEGENDARY' },
];

export const RARITY_COLOR: Record<Rarity, string> = {
  COMMON: '#B9C4BE',
  RARE: '#3FD0E0',
  EPIC: '#FF9A4D',
  LEGENDARY: '#F5C542',
};
