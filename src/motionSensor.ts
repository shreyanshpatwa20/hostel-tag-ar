import { DeviceMotion, Gyroscope } from 'expo-sensors';
import { Platform } from 'react-native';
import { isCcw, viewRates, type ViewRates } from './game/motion';

// One shared reader of the gyroscope for the whole app.
// yaw/pitch are how far the view has turned since start (rad), summed from
// the gyroscope. They drift slowly, which is fine for marks that last ~10 s.

type Listener = (r: ViewRates) => void;

export const motion = {
  yaw: 0,
  pitch: 0,
  rates: { pan: 0, tilt: 0, roll: 0 } as ViewRates,
  ccw: true,
  /** Reverses the direction, set from the test bench if marks slide the wrong way. */
  flip: false,
  available: false,
};

const listeners = new Set<Listener>();
let subs: { remove(): void }[] = [];
let users = 0;
let last = 0;

/** Ignore tiny rates so the summed angle doesn't creep while the phone is still. */
const DEAD_ZONE = 0.015;

function onGyro(g: { x: number; y: number; z: number; timestamp?: number }) {
  const now = Date.now();
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
  last = now;
  const r = viewRates(g, motion.ccw, motion.flip);
  motion.rates = r;
  if (Math.abs(r.pan) > DEAD_ZONE) motion.yaw += r.pan * dt;
  if (Math.abs(r.tilt) > DEAD_ZONE) motion.pitch += r.tilt * dt;
  listeners.forEach((l) => l(r));
}

async function start() {
  try {
    if (!(await Gyroscope.isAvailableAsync())) return;
    motion.available = true;
    Gyroscope.setUpdateInterval(16);
    last = 0;
    subs.push(Gyroscope.addListener(onGyro));
    if (await DeviceMotion.isAvailableAsync()) {
      DeviceMotion.setUpdateInterval(500);
      subs.push(
        DeviceMotion.addListener((m) => {
          const c = isCcw(m.orientation, Platform.OS);
          if (c !== null) motion.ccw = c;
        }),
      );
    }
  } catch {
    motion.available = false;
  }
}

/** Start listening (shared); returns a function that stops listening. */
export function listenMotion(l?: Listener): () => void {
  if (l) listeners.add(l);
  if (users++ === 0) start();
  return () => {
    if (l) listeners.delete(l);
    if (--users === 0) {
      subs.forEach((s) => s.remove());
      subs = [];
    }
  };
}
