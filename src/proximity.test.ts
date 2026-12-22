/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HitInbox,
  ProximityTracker,
  beaconUuid,
  checkTarget,
  makePlayerId,
  nextSeq,
  parseBeacon,
  rssiToMetres,
  type NearbyPlayer,
} from './proximity.ts';

test('player id survives a round trip through the broadcast UUID', () => {
  const id = makePlayerId();
  assert.match(id, /^[0-9a-f]{12}$/);
  const uuid = beaconUuid(id);
  assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.deepEqual(parseBeacon(uuid.toUpperCase()), { playerId: id, hit: null });
});

test('a hit event survives a round trip', () => {
  const uuid = beaconUuid('aaaaaaaaaaaa', { victimPrefix: '12345678', seq: 7, damage: 25 });
  assert.equal(uuid, '6a7f0b1d-aaaa-aaaa-aaaa-123456780719');
  assert.deepEqual(parseBeacon(uuid), { playerId: 'aaaaaaaaaaaa', hit: { victimPrefix: '12345678', seq: 7, damage: 25 } });
});

test('UUIDs from other apps are ignored', () => {
  assert.equal(parseBeacon('0000180d-0000-1000-8000-00805f9b34fb'), null);
});

test('hit inbox applies each new hit for me exactly once', () => {
  const inbox = new HitInbox('123456789abc');
  const hit = (seq: number, victim = '12345678') => ({ victimPrefix: victim, seq, damage: 25 });
  assert.equal(inbox.receive('shooter', null), null); // first sighting
  assert.deepEqual(inbox.receive('shooter', hit(1)), hit(1));
  assert.equal(inbox.receive('shooter', hit(1)), null); // same broadcast heard again
  assert.equal(inbox.receive('shooter', hit(2, 'ffffffff')), null); // someone else hit
  assert.deepEqual(inbox.receive('shooter', hit(3)), hit(3));
});

test('a hit already on air when a shooter is first heard is ignored', () => {
  const inbox = new HitInbox('123456789abc');
  assert.equal(inbox.receive('shooter', { victimPrefix: '12345678', seq: 4, damage: 25 }), null);
});

test('sequence numbers wrap without hitting 0', () => {
  assert.equal(nextSeq(1), 2);
  assert.equal(nextSeq(255), 1);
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
