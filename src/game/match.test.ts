/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MatchSync, clock, fromTag, makeRoomCode, toTag } from './match.ts';

const T0 = 1_766_000_000_000; // a fixed clock time

test('a match end time survives the trip through a tag', () => {
  const m = { id: 5, endsAt: T0 + 5 * 60_000 };
  assert.deepEqual(fromTag(toTag(m), T0 + 1234), m);
});

test('a tag for a match that already ended means nothing', () => {
  const tag = toTag({ id: 5, endsAt: T0 });
  assert.equal(fromTag(tag, T0 + 10_000), null);
});

test('a phone joins a match it hears, once', () => {
  const host = new MatchSync();
  const m = host.start(5, T0, () => 0.5);
  const guest = new MatchSync();
  assert.equal(guest.hear(toTag(m), T0 + 2000), true);
  assert.equal(guest.current?.id, m.id);
  assert.equal(guest.hear(toTag(m), T0 + 3000), false);
});

test('a match ends on time and its echoes are ignored', () => {
  const s = new MatchSync();
  const m = s.start(3, T0);
  assert.equal(s.tick(T0 + 60_000), null);
  assert.deepEqual(s.tick(m.endsAt), m);
  assert.equal(s.current, null);
  // A slow phone still broadcasts it for a moment: don't restart.
  assert.equal(s.hear({ id: m.id, endMod: (Math.round(m.endsAt / 1000) + 2) % 4096 }, m.endsAt + 500), false);
});

test('two STARTs at once settle on the higher id', () => {
  const a = new MatchSync();
  const b = new MatchSync();
  const ma = a.start(5, T0, () => 0.1); // id 2
  const mb = b.start(5, T0, () => 0.9); // id 14
  assert.equal(a.hear(toTag(mb), T0 + 500), true);
  assert.equal(b.hear(toTag(ma), T0 + 500), false);
  assert.equal(a.current?.id, b.current?.id);
});

test('room codes are four digits and the clock reads m:ss', () => {
  for (let i = 0; i < 50; i++) {
    const c = makeRoomCode();
    assert.ok(c >= 1000 && c <= 9999);
  }
  assert.equal(clock(65_000), '1:05');
  assert.equal(clock(-5), '0:00');
});
