/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NearbyPlayer, TargetCheck } from '../proximity.ts';
import { RESPAWN_MS, currentGun, fire, initialCombat, isDown, resolveShot, settle, startReload, swapGun, takeHit, type CombatState } from './combat.ts';
import { crosshairInPhoto, onAPerson } from './aim.ts';

const target = (id: string): TargetCheck => ({
  kind: 'clear',
  target: { id, rssi: -60, metres: 1.1, readings: 5, lastSeen: 0 } as NearbyPlayer,
});
const label = (id: string) => id.toUpperCase();

function shoot(s: CombatState, t: number, check: TargetCheck, person: boolean | null = true) {
  const [s1, f] = fire(s, t);
  if (f.kind !== 'fired') return { s: s1, kind: f.kind };
  const [s2, r] = resolveShot(s1, currentGun(s1), check, person, label);
  return { s: s2, kind: r.kind };
}

test('four rifle hits kill a player and count once', () => {
  let s = initialCombat();
  const kinds = [];
  for (let i = 0; i < 4; i++) {
    const r = shoot(s, 1000 + i * 500, target('abc'));
    s = r.s;
    kinds.push(r.kind);
  }
  assert.deepEqual(kinds, ['hit', 'hit', 'hit', 'kill']);
  assert.equal(s.kills, 1);
  assert.equal(s.ammo, 8);
  assert.equal(s.feed[0].text, 'You [Pulse Rifle] ABC');
});

test('no person in the crosshair is a miss even with a player in range', () => {
  const r = shoot(initialCombat(), 1000, target('abc'), false);
  assert.equal(r.kind, 'no-person');
  assert.equal(r.s.ammo, 11);
  assert.deepEqual(r.s.targetHp, {});
});

test('without a detector, Bluetooth alone decides', () => {
  assert.equal(shoot(initialCombat(), 1000, target('abc'), null).kind, 'hit');
});

test('shots faster than the fire rate are ignored', () => {
  const a = shoot(initialCombat(), 1000, target('abc'));
  const b = shoot(a.s, 1050, target('abc'));
  assert.equal(b.kind, 'not-ready');
  assert.equal(b.s.ammo, 11);
});

test('an unclear target blocks the shot but still uses a round', () => {
  const r = shoot(initialCombat(), 1000, { kind: 'ambiguous', candidates: [] });
  assert.equal(r.kind, 'blocked');
  assert.equal(r.s.ammo, 11);
});

test('an empty magazine starts a reload, which refills after the reload time', () => {
  let r = shoot({ ...initialCombat(), ammo: 0 }, 1000, target('abc'));
  assert.equal(r.kind, 'empty');
  r = shoot(r.s, 2000, target('abc'));
  assert.equal(r.kind, 'not-ready');
  const s = settle(r.s, 2800);
  assert.equal(s.ammo, 12);
  assert.equal(s.mags, 2);
});

test('reload does nothing with a full magazine or no spare mags', () => {
  assert.equal(startReload(initialCombat(), 0).reloadingUntil, 0);
  assert.equal(startReload({ ...initialCombat(), ammo: 3, mags: 0 }, 0).reloadingUntil, 0);
});

test('swap cycles guns with a fresh magazine; marksman kills in one shot', () => {
  let s = swapGun(initialCombat(), 0);
  assert.equal(s.ammo, 4);
  s = swapGun(s, 0);
  assert.equal(shoot(s, 5000, target('abc')).kind, 'kill');
});

test('taking hits lowers my health, and the last one knocks me down', () => {
  let s = initialCombat();
  let down;
  [s, down] = takeHit(s, 'P-AAAA', 50, 1000);
  assert.equal(s.hp, 50);
  assert.equal(down, false);
  [s, down] = takeHit(s, 'P-AAAA', 50, 2000);
  assert.equal(down, true);
  assert.equal(s.deaths, 1);
  assert.ok(isDown(s, 2000 + RESPAWN_MS - 1));
  assert.equal(shoot(s, 3000, target('abc')).kind, 'down');
  [s, down] = takeHit(s, 'P-BBBB', 50, 3000);
  assert.equal(down, false, 'no damage while down');
});

test('respawn restores full health and ammo', () => {
  let [s] = takeHit({ ...initialCombat(), ammo: 2 }, 'P-AAAA', 100, 1000);
  s = settle(s, 1000 + RESPAWN_MS);
  assert.equal(s.hp, 100);
  assert.equal(s.ammo, 12);
  assert.equal(isDown(s, 1000 + RESPAWN_MS), false);
});

test('crosshair at screen centre maps to photo centre', () => {
  const p = crosshairInPhoto({ W: 844, H: 390, cx: 422, cy: 195, photoW: 4000, photoH: 3000, zoom: 1 });
  assert.ok(Math.abs(p.x - 0.5) < 1e-9 && Math.abs(p.y - 0.5) < 1e-9);
});

test('crosshair above centre maps above photo centre, less so when zoomed', () => {
  const v = { W: 844, H: 390, cx: 422, cy: 165, photoW: 3000, photoH: 4000 };
  const plain = crosshairInPhoto({ ...v, zoom: 1 });
  const aimed = crosshairInPhoto({ ...v, zoom: 1.5 });
  assert.ok(plain.y < aimed.y && aimed.y < 0.5);
  assert.ok(Math.abs(plain.x - 0.5) < 1e-9);
});

test('person box check uses a small margin', () => {
  const box = { x: 0.4, y: 0.2, w: 0.2, h: 0.6 };
  assert.equal(onAPerson({ x: 0.5, y: 0.5 }, [box]), true);
  assert.equal(onAPerson({ x: 0.62, y: 0.5 }, [box]), true);
  assert.equal(onAPerson({ x: 0.7, y: 0.5 }, [box]), false);
  assert.equal(onAPerson({ x: 0.5, y: 0.5 }, []), false);
});

test('pickups top up and refuse when full', async () => {
  const { applyPickup, MAX_MAGS } = await import('./combat.ts');
  const s = initialCombat();
  const a = applyPickup(s, 'ammo')!;
  assert.equal(a.mags, s.mags + 2);
  assert.equal(applyPickup({ ...s, mags: MAX_MAGS }, 'ammo'), null);
  assert.equal(applyPickup(s, 'med'), null); // full health
  assert.equal(applyPickup({ ...s, hp: 30 }, 'med')!.hp, 80);
  assert.equal(applyPickup(s, 'grenade')!.grenades, 1);
});

test('armour soaks damage before health', () => {
  const s = { ...initialCombat(), armor: 50 };
  const [a] = takeHit(s, 'P-X', 25, 1000);
  assert.equal(a.armor, 25);
  assert.equal(a.hp, 100);
  const [b] = takeHit(a, 'P-X', 50, 2000);
  assert.equal(b.armor, 0);
  assert.equal(b.hp, 75);
});

test('a grenade hits everyone close and uses one grenade', async () => {
  const { throwGrenade } = await import('./combat.ts');
  const s = { ...initialCombat(), grenades: 1 };
  const players = [
    { id: 'a', metres: 2, readings: 5 },
    { id: 'b', metres: 4.5, readings: 5 },
    { id: 'c', metres: 9, readings: 5 },
  ];
  const [after, ids] = throwGrenade(s, players, 1000);
  assert.deepEqual(ids, ['a', 'b']);
  assert.equal(after.grenades, 0);
  assert.equal(after.targetHp.a, 50);
  const [again, none] = throwGrenade(after, players, 2000);
  assert.deepEqual(none, []);
  assert.equal(again, after);
});
