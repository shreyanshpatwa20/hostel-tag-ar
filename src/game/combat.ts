// Pure combat rules for one phone: ammo, reload, damage dealt, damage taken,
// respawn. A shot happens in two steps: `fire` uses a round straight away,
// then `resolveShot` decides the outcome once the camera has checked for a
// person in the crosshair.

import type { TargetCheck } from '../proximity.ts';
import { GUNS, type Gun } from './guns.ts';

export const MAX_HEALTH = 100;
export const START_MAGS = 3;
export const RESPAWN_MS = 15000;

export type FeedEntry = { id: number; text: string };

export type CombatState = {
  gunIdx: number;
  ammo: number;
  mags: number;
  reloadingUntil: number;
  lastShotAt: number;
  kills: number;
  deaths: number;
  /** My own health. */
  hp: number;
  /** Armour from pickups; soaks damage before health. */
  armor: number;
  grenades: number;
  /** While set, I'm down until this time. */
  downUntil: number;
  lastHitBy: string | null;
  /** Health of other players as this phone has damaged them (an estimate). */
  targetHp: Record<string, number>;
  feed: FeedEntry[];
  feedSeq: number;
};

export type FireResult = { kind: 'not-ready' } | { kind: 'down' } | { kind: 'empty' } | { kind: 'fired' };

export type ShotResult =
  | { kind: 'no-person' }
  | { kind: 'miss' }
  | { kind: 'blocked'; ids: string[] }
  | { kind: 'hit'; id: string; damage: number; hpLeft: number }
  | { kind: 'kill'; id: string; damage: number };

export function initialCombat(): CombatState {
  return {
    gunIdx: 0,
    ammo: GUNS[0].mag,
    mags: START_MAGS,
    reloadingUntil: 0,
    lastShotAt: 0,
    kills: 0,
    deaths: 0,
    hp: MAX_HEALTH,
    armor: 0,
    grenades: 0,
    downUntil: 0,
    lastHitBy: null,
    targetHp: {},
    feed: [],
    feedSeq: 0,
  };
}

export function currentGun(s: CombatState): Gun {
  return GUNS[s.gunIdx];
}

export function isReloading(s: CombatState, now: number): boolean {
  return now < s.reloadingUntil;
}

export function isDown(s: CombatState, now: number): boolean {
  return now < s.downUntil;
}

/** Apply anything that finished by `now`: a reload, or a respawn. */
export function settle(s: CombatState, now: number): CombatState {
  if (s.downUntil && now >= s.downUntil) {
    s = { ...s, downUntil: 0, hp: MAX_HEALTH, ammo: currentGun(s).mag, mags: START_MAGS, reloadingUntil: 0 };
  }
  if (s.reloadingUntil && now >= s.reloadingUntil) {
    s = { ...s, ammo: currentGun(s).mag, mags: s.mags - 1, reloadingUntil: 0 };
  }
  return s;
}

export function startReload(s: CombatState, now: number): CombatState {
  s = settle(s, now);
  const gun = currentGun(s);
  if (isDown(s, now) || isReloading(s, now) || s.mags <= 0 || s.ammo === gun.mag) return s;
  return { ...s, reloadingUntil: now + gun.reloadMs };
}

export function swapGun(s: CombatState, now: number): CombatState {
  s = settle(s, now);
  if (isReloading(s, now)) return s;
  const gunIdx = (s.gunIdx + 1) % GUNS.length;
  return { ...s, gunIdx, ammo: GUNS[gunIdx].mag, mags: START_MAGS };
}

function addFeed(s: CombatState, text: string): CombatState {
  const feedSeq = s.feedSeq + 1;
  return { ...s, feedSeq, feed: [{ id: feedSeq, text }, ...s.feed].slice(0, 3) };
}

/** Pull the trigger: uses a round if the gun is ready. */
export function fire(s: CombatState, now: number): [CombatState, FireResult] {
  s = settle(s, now);
  const gun = currentGun(s);
  if (isDown(s, now)) return [s, { kind: 'down' }];
  if (isReloading(s, now) || now - s.lastShotAt < gun.fireDelayMs) return [s, { kind: 'not-ready' }];
  if (s.ammo <= 0) return [startReload(s, now), { kind: 'empty' }];
  return [{ ...s, ammo: s.ammo - 1, lastShotAt: now }, { kind: 'fired' }];
}

/**
 * Decide what a fired round did. `check` is what Bluetooth said when the
 * trigger was pulled; `personInCrosshair` is what the camera saw (null when
 * the detector isn't available: then Bluetooth alone decides).
 */
export function resolveShot(
  s: CombatState,
  gun: Gun,
  check: TargetCheck,
  personInCrosshair: boolean | null,
  label: (id: string) => string,
): [CombatState, ShotResult] {
  if (personInCrosshair === false) return [s, { kind: 'no-person' }];
  if (check.kind === 'none') return [s, { kind: 'miss' }];
  if (check.kind === 'ambiguous') return [s, { kind: 'blocked', ids: check.candidates.map((c) => c.id) }];

  const id = check.target.id;
  const hp = (s.targetHp[id] ?? MAX_HEALTH) - gun.damage;
  if (hp > 0) return [{ ...s, targetHp: { ...s.targetHp, [id]: hp } }, { kind: 'hit', id, damage: gun.damage, hpLeft: hp }];

  s = { ...s, kills: s.kills + 1, targetHp: { ...s.targetHp, [id]: MAX_HEALTH } };
  s = addFeed(s, `You [${gun.name}] ${label(id)}`);
  return [s, { kind: 'kill', id, damage: gun.damage }];
}

/** Another player's hit on me arrived. Returns whether it knocked me down. */
export function takeHit(s: CombatState, shooter: string, damage: number, now: number): [CombatState, boolean] {
  s = settle(s, now);
  if (isDown(s, now)) return [s, false];
  const soaked = Math.min(s.armor, damage);
  const armor = s.armor - soaked;
  const hp = Math.max(0, s.hp - (damage - soaked));
  if (hp > 0) return [{ ...s, hp, armor, lastHitBy: shooter }, false];
  s = { ...s, hp: 0, armor: 0, lastHitBy: shooter, deaths: s.deaths + 1, downUntil: now + RESPAWN_MS, reloadingUntil: 0 };
  return [addFeed(s, `${shooter} took you down`), true];
}

// ---- Pickups found on the ground (AR) ----

export type PickupType = 'ammo' | 'med' | 'armor' | 'grenade';

export const PICKUPS: Record<PickupType, { name: string; short: string; color: string }> = {
  ammo: { name: 'Ammo crate', short: '+2 MAGS', color: '#FFB020' },
  med: { name: 'Med kit', short: '+50 HP', color: '#4ADE80' },
  armor: { name: 'Armour plate', short: '+50 ARMOUR', color: '#3FD0E0' },
  grenade: { name: 'Frag grenade', short: '+1 GRENADE', color: '#FF6B5B' },
};

export const MAX_MAGS = 6;
export const MAX_ARMOR = 100;
export const MAX_GRENADES = 3;
/** A grenade hits every player in my room within this many metres (Bluetooth estimate). */
export const GRENADE_RANGE_M = 5;
export const GRENADE_DAMAGE = 50;

/** Which pickup a spawned item is, from its id, so every phone would agree. */
export function pickupType(id: number): PickupType {
  const order: PickupType[] = ['ammo', 'ammo', 'med', 'armor', 'grenade'];
  return order[Math.abs(id * 2654435761) % order.length];
}

/** Apply a pickup; null if it would do nothing (already full), so it stays on the ground. */
export function applyPickup(s: CombatState, type: PickupType): CombatState | null {
  switch (type) {
    case 'ammo':
      return s.mags >= MAX_MAGS ? null : { ...s, mags: Math.min(MAX_MAGS, s.mags + 2) };
    case 'med':
      return s.hp >= MAX_HEALTH ? null : { ...s, hp: Math.min(MAX_HEALTH, s.hp + 50) };
    case 'armor':
      return s.armor >= MAX_ARMOR ? null : { ...s, armor: Math.min(MAX_ARMOR, s.armor + 50) };
    case 'grenade':
      return s.grenades >= MAX_GRENADES ? null : { ...s, grenades: s.grenades + 1 };
  }
}

/** Throw a grenade: everyone within range takes damage, no camera check. */
export function throwGrenade(s: CombatState, players: { id: string; metres: number; readings: number }[], now: number): [CombatState, string[]] {
  s = settle(s, now);
  if (s.grenades <= 0 || isDown(s, now)) return [s, []];
  const ids = players.filter((p) => p.readings >= 3 && p.metres <= GRENADE_RANGE_M).map((p) => p.id);
  const targetHp = { ...s.targetHp };
  let kills = s.kills;
  for (const id of ids) {
    const left = Math.max(0, (targetHp[id] ?? MAX_HEALTH) - GRENADE_DAMAGE);
    if (left === 0) {
      kills++;
      delete targetHp[id];
    } else targetHp[id] = left;
  }
  return [{ ...s, grenades: s.grenades - 1, targetHp, kills }, ids];
}
