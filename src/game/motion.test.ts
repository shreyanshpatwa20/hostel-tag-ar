/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { focalPx, isCcw, swayTarget, toScreen, toWorld, viewRates } from './motion.ts';

test('turning right moves a pinned mark left; looking up moves it down', () => {
  const v = { W: 800, H: 400, zoom: 1, yaw: 0, pitch: 0 };
  const p = toWorld(400, 170, v);
  const start = toScreen(p, v);
  assert.ok(Math.abs(start.x - 400) < 1e-9 && Math.abs(start.y - 170) < 1e-9);
  const right = toScreen(p, { ...v, yaw: 0.1 });
  assert.ok(right.x < 400);
  const up = toScreen(p, { ...v, pitch: 0.1 });
  assert.ok(up.y > 170);
});

test('a mark keeps its place in the world when zooming', () => {
  const v = { W: 800, H: 400, zoom: 1, yaw: 0.2, pitch: -0.05 };
  const p = toWorld(500, 120, v);
  const z = toScreen(p, { ...v, zoom: 1.5 });
  // 1.5x further from the centre
  assert.ok(Math.abs(z.x - (400 + 100 * 1.5)) < 1e-9);
  assert.ok(Math.abs(z.y - (200 - 80 * 1.5)) < 1e-9);
});

test('70 degree camera: turning 35 degrees moves the centre to the screen edge', () => {
  const f = focalPx(800, 1);
  assert.ok(Math.abs(Math.tan((35 * Math.PI) / 180) * f - 400) < 1e-9);
});

test('gyro axes map to the screen for both landscape directions', () => {
  // Phone turned anticlockwise: screen up is the phone's +x. Turning right = negative rotation around up.
  assert.ok(viewRates({ x: -1, y: 0, z: 0 }, true).pan > 0);
  assert.ok(viewRates({ x: 1, y: 0, z: 0 }, false).pan > 0);
  // Flip reverses it
  assert.ok(viewRates({ x: -1, y: 0, z: 0 }, true, true).pan < 0);
});

test('orientation sign differs between Android and iPhone', () => {
  assert.equal(isCcw(90, 'android'), true);
  assert.equal(isCcw(-90, 'android'), false);
  assert.equal(isCcw(-90, 'ios'), true);
  assert.equal(isCcw(90, 'ios'), false);
  assert.equal(isCcw(0, 'ios'), null);
});

test('gun lags behind turning and stays within limits', () => {
  const s = swayTarget({ pan: 1, tilt: 0, roll: 0 }, 1);
  assert.ok(s.x < 0);
  const big = swayTarget({ pan: 50, tilt: -50, roll: 50 }, 1);
  assert.equal(big.x, -34);
  assert.equal(big.y, -24);
  assert.equal(big.rot, 7);
});
