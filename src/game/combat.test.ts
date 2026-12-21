/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NearbyPlayer, TargetCheck } from '../proximity.ts';
import { fire, initialCombat, startReload, swapGun, settle } from './combat.ts';

const target = (id: string): TargetCheck => ({
  kind: 'clear',
  target: { id, rssi: -60, metres: 1.1, readings: 5, lastSeen: 0 } as NearbyPlayer,
});
const label = (id: string) => id.toUpperCase();

test('four rifle hits kill a player and count once', () => {
  let s = initialCombat();
  let t = 1000;
  const results = [];
  for (let i = 0; i < 4; i++) {
    let r;
    [s, r] = fire(s, target('abc'), t, label);
    results.push(r.kind);
    t += 500;
  }
  assert.deepEqual(results, ['hit', 'hit', 'hit', 'kill']);
  assert.equal(s.kills, 1);
  assert.equal(s.ammo, 8);
  assert.equal(s.feed[0].text, 'You [Pulse Rifle] ABC');
});

test('shots faster than the fire rate are ignored', () => {
  let s = initialCombat();
  let r;
  [s, r] = fire(s, target('abc'), 1000, label);
  assert.equal(r.kind, 'hit');
  [s, r] = fire(s, target('abc'), 1050, label);
  assert.equal(r.kind, 'not-ready');
  assert.equal(s.ammo, 11);
});

test('an unclear target blocks the shot but still uses a round', () => {
  const s0 = initialCombat();
  const [s, r] = fire(s0, { kind: 'ambiguous', candidates: [] }, 1000, label);
  assert.equal(r.kind, 'blocked');
  assert.equal(s.ammo, 11);
  assert.equal(s.kills, 0);
});

test('an empty magazine starts a reload, which refills after the reload time', () => {
  let s = { ...initialCombat(), ammo: 0 };
  let r;
  [s, r] = fire(s, target('abc'), 1000, label);
  assert.equal(r.kind, 'empty');
  [s, r] = fire(s, target('abc'), 2000, label);
  assert.equal(r.kind, 'not-ready');
  s = settle(s, 2800);
  assert.equal(s.ammo, 12);
  assert.equal(s.mags, 2);
});

test('reload does nothing with a full magazine or no spare mags', () => {
  assert.equal(startReload(initialCombat(), 0).reloadingUntil, 0);
  assert.equal(startReload({ ...initialCombat(), ammo: 3, mags: 0 }, 0).reloadingUntil, 0);
});

test('swap cycles guns with a fresh magazine', () => {
  const s = swapGun(initialCombat(), 0);
  assert.equal(s.gunIdx, 1);
  assert.equal(s.ammo, 4);
  const [, r] = fire(s, target('abc'), 1000, label);
  assert.equal(r.kind, 'hit');
});

test('marksman kills in one shot', () => {
  const s = swapGun(swapGun(initialCombat(), 0), 0);
  const [s2, r] = fire(s, target('abc'), 5000, label);
  assert.equal(r.kind, 'kill');
  assert.equal(s2.kills, 1);
});
