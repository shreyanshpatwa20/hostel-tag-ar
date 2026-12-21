/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ProximityTracker,
  checkTarget,
  makePlayerId,
  parsePlayerId,
  playerUuid,
  rssiToMetres,
  type NearbyPlayer,
} from './proximity.ts';

test('player id survives a round trip through the broadcast UUID', () => {
  const id = makePlayerId();
  assert.match(id, /^[0-9a-f]{12}$/);
  const uuid = playerUuid(id);
  assert.equal(uuid.length, 36);
  assert.equal(parsePlayerId(uuid.toUpperCase()), id);
});

test('UUIDs from other apps are ignored', () => {
  assert.equal(parsePlayerId('0000180d-0000-1000-8000-00805f9b34fb'), null);
});

test('distance grows as the signal weakens', () => {
  assert.ok(Math.abs(rssiToMetres(-59) - 1) < 1e-9);
  assert.ok(rssiToMetres(-75) > 3 && rssiToMetres(-75) < 5);
  assert.ok(rssiToMetres(-85) > rssiToMetres(-75));
});

test('tracker smooths a noisy spike with the median', () => {
  const t = new ProximityTracker();
  for (const [ms, rssi] of [[0, -60], [100, -61], [200, -40], [300, -60], [400, -62]]) t.add('aaaaaaaaaaaa', rssi, ms);
  const [p] = t.snapshot(500);
  assert.equal(p.rssi, -60);
  assert.equal(p.readings, 5);
});

test('tracker forgets players that went quiet', () => {
  const t = new ProximityTracker(2500, 4000);
  t.add('aaaaaaaaaaaa', -60, 0);
  assert.equal(t.snapshot(1000).length, 1);
  assert.equal(t.snapshot(5000).length, 0);
});

test('tracker drops invalid readings', () => {
  const t = new ProximityTracker();
  t.add('aaaaaaaaaaaa', 127, 0);
  assert.equal(t.snapshot(10).length, 0);
});

const p = (id: string, rssi: number, readings = 5): NearbyPlayer => ({ id, rssi, metres: rssiToMetres(rssi), readings, lastSeen: 0 });

test('one player in range is a clear target', () => {
  const r = checkTarget([p('a', -62), p('b', -90)]);
  assert.equal(r.kind, 'clear');
  assert.equal(r.kind === 'clear' && r.target.id, 'a');
});

test('two players at similar distance block the shot', () => {
  const r = checkTarget([p('a', -62), p('b', -65)]);
  assert.equal(r.kind, 'ambiguous');
  assert.deepEqual(r.kind === 'ambiguous' && r.candidates.map((c) => c.id), ['a', 'b']);
});

test('a clearly closer player wins over a farther one in range', () => {
  const r = checkTarget([p('a', -58), p('b', -70)]);
  assert.equal(r.kind === 'clear' && r.target.id, 'a');
});

test('nobody in range, or too few readings, means no target', () => {
  assert.equal(checkTarget([p('a', -90)]).kind, 'none');
  assert.equal(checkTarget([p('a', -60, 1)]).kind, 'none');
});
