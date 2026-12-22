// Turns gyroscope readings into how the view moved on screen, so bullet holes
// can stay pinned to the wall and the gun can sway as you turn.
//
// Gyroscope: rotation rate in rad/s around the phone's own axes (portrait
// frame: x to the right, y to the top, z out of the screen). Same on Android
// and iPhone. The game is landscape, so which phone axis points "up" on
// screen depends on which way the phone was turned.

export type Gyro = { x: number; y: number; z: number };

/** Turning rates as the player sees them, rad/s. pan > 0 = turning right, tilt > 0 = looking up, roll > 0 = twisting anticlockwise. */
export type ViewRates = { pan: number; tilt: number; roll: number };

/**
 * @param ccw phone turned anticlockwise from portrait (top of the phone on the left)
 * @param flip swap direction, for phones whose sensors disagree with the maths
 */
export function viewRates(g: Gyro, ccw: boolean, flip = false): ViewRates {
  // ccw: screen up = +x, screen right = -y. cw: screen up = -x, screen right = +y.
  const s = (ccw ? -1 : 1) * (flip ? -1 : 1);
  return { pan: s * g.x, tilt: s * g.y, roll: g.z };
}

/** Is the phone turned anticlockwise, from expo-sensors DeviceMotion's `orientation` (Android and iPhone disagree on the sign). */
export function isCcw(orientation: number, platform: string): boolean | null {
  if (orientation === 90) return platform !== 'ios';
  if (orientation === -90) return platform === 'ios';
  return null; // portrait or face up: keep the last landscape value
}

/** Rough horizontal field of view of a phone's main camera, after the preview fills a wide landscape screen. */
export const CAMERA_HFOV_DEG = 70;

/** Pixels per radian of turning at the screen centre. */
export function focalPx(screenW: number, zoom: number, hfovDeg = CAMERA_HFOV_DEG): number {
  return (screenW / 2 / Math.tan((hfovDeg * Math.PI) / 360)) * zoom;
}

/** A point fixed in the world, as angles: az to the right, el upward (rad, same frame as the summed pan/tilt). */
export type WorldPoint = { az: number; el: number };

export type View = { W: number; H: number; zoom: number; yaw: number; pitch: number };

/** Where on screen (px) a world point is now. The zoom magnifies around the screen centre. */
export function toScreen(p: WorldPoint, v: View): { x: number; y: number } {
  const f = focalPx(v.W, v.zoom);
  return { x: v.W / 2 + (p.az - v.yaw) * f, y: v.H / 2 - (p.el - v.pitch) * f };
}

/** The world point under a screen position right now. */
export function toWorld(x: number, y: number, v: View): WorldPoint {
  const f = focalPx(v.W, v.zoom);
  return { az: v.yaw + (x - v.W / 2) / f, el: v.pitch - (y - v.H / 2) / f };
}

/** Gun sway target in px and degrees: the gun lags behind the way you turn. */
export function swayTarget(r: ViewRates, k: number): { x: number; y: number; rot: number } {
  const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  return {
    x: clamp(-r.pan * 22 * k, 34 * k),
    y: clamp(r.tilt * 16 * k, 24 * k),
    rot: clamp(r.roll * 4 - r.pan * 2, 7),
  };
}
