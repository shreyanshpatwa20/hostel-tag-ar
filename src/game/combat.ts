// Pure combat rules for one phone: ammo, reload, damage, kills.
// For now hits only exist on the shooter's phone; syncing them to the
// target's phone needs the game server (next stage).

import type { TargetCheck } from '../proximity.ts';
import { GUNS, type Gun } from './guns.ts';

export const MAX_HEALTH = 100;
export const START_MAGS = 3;

export type FeedEntry = { id: number; text: string };

export type CombatState = {
  gunIdx: number;
  ammo: number;
  mags: number;
  reloadingUntil: number;
  lastShotAt: number;
  kills: number;
  /** Health of other players as this phone has damaged them. */
  targetHp: Record<string, number>;
  feed: FeedEntry[];
  feedSeq: number;
};

export type ShotResult =
  | { kind: 'not-ready' }
  | { kind: 'empty' }
  | { kind: 'miss' }
  | { kind: 'blocked'; ids: string[] }
  | { kind: 'hit'; id: string; hpLeft: number }
  | { kind: 'kill'; id: string };

export function initialCombat(): CombatState {
  return { gunIdx: 0, ammo: GUNS[0].mag, mags: START_MAGS, reloadingUntil: 0, lastShotAt: 0, kills: 0, targetHp: {}, feed: [], feedSeq: 0 };
}

export function currentGun(s: CombatState): Gun {
  return GUNS[s.gunIdx];
}

export function isReloading(s: CombatState, now: number): boolean {
  return now < s.reloadingUntil;
}

/** Ammo after any reload that has finished by `now`. */
export function settle(s: CombatState, now: number): CombatState {
  if (s.reloadingUntil && now >= s.reloadingUntil) {
    return { ...s, ammo: currentGun(s).mag, mags: s.mags - 1, reloadingUntil: 0 };
  }
  return s;
}

export function startReload(s: CombatState, now: number): CombatState {
  s = settle(s, now);
  const gun = currentGun(s);
  if (isReloading(s, now) || s.mags <= 0 || s.ammo === gun.mag) return s;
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

/** Pull the trigger. `check` is what Bluetooth says is in front of us right now. */
export function fire(s: CombatState, check: TargetCheck, now: number, label: (id: string) => string): [CombatState, ShotResult] {
  s = settle(s, now);
  const gun = currentGun(s);
  if (isReloading(s, now) || now - s.lastShotAt < gun.fireDelayMs) return [s, { kind: 'not-ready' }];
  if (s.ammo <= 0) return [startReload(s, now), { kind: 'empty' }];

  s = { ...s, ammo: s.ammo - 1, lastShotAt: now };

  if (check.kind === 'none') return [s, { kind: 'miss' }];
  if (check.kind === 'ambiguous') return [s, { kind: 'blocked', ids: check.candidates.map((c) => c.id) }];

  const id = check.target.id;
  const hp = (s.targetHp[id] ?? MAX_HEALTH) - gun.damage;
  if (hp > 0) return [{ ...s, targetHp: { ...s.targetHp, [id]: hp } }, { kind: 'hit', id, hpLeft: hp }];

  // Killed: they come back with full health (respawn handled by the server later).
  s = { ...s, kills: s.kills + 1, targetHp: { ...s.targetHp, [id]: MAX_HEALTH } };
  s = addFeed(s, `You [${gun.name}] ${label(id)}`);
  return [s, { kind: 'kill', id }];
}
