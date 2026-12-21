// Pure logic for turning Bluetooth signal readings into "who is near me" and
// "is there one clear target". No React Native imports, so it runs in plain
// Node tests (npm test).

/** Every player's broadcast UUID starts with this; the last 12 hex digits are the player id. */
export const UUID_PREFIX = '6a7f0000-4b1d-4c2e-9a10-';

/** A random 12-hex-digit player id, e.g. "3fa29c01b7d4". */
export function makePlayerId(random: () => number = Math.random): string {
  let id = '';
  for (let i = 0; i < 12; i++) id += Math.floor(random() * 16).toString(16);
  return id;
}

export function playerUuid(playerId: string): string {
  if (!/^[0-9a-f]{12}$/.test(playerId)) throw new Error(`Bad player id: ${playerId}`);
  return UUID_PREFIX + playerId;
}

/** The player id inside a broadcast UUID, or null if the UUID isn't one of ours. */
export function parsePlayerId(uuid: string): string | null {
  const u = uuid.toLowerCase();
  if (!u.startsWith(UUID_PREFIX)) return null;
  const id = u.slice(UUID_PREFIX.length);
  return /^[0-9a-f]{12}$/.test(id) ? id : null;
}

/** Short label for a player id, e.g. "P-3FA2". */
export function callsign(playerId: string): string {
  return 'P-' + playerId.slice(0, 4).toUpperCase();
}

export type Calibration = {
  /** Smoothed RSSI measured with the other phone 1 metre away. Typical phones: -55 to -65. */
  rssiAt1m: number;
  /** Path-loss exponent: 2 in open space, 2.5–3.5 indoors with bodies and walls. */
  pathLoss: number;
};

export const DEFAULT_CALIBRATION: Calibration = { rssiAt1m: -59, pathLoss: 2.7 };

/** Rough distance in metres from a smoothed RSSI. Expect ±50% indoors. */
export function rssiToMetres(rssi: number, cal: Calibration = DEFAULT_CALIBRATION): number {
  return Math.pow(10, (cal.rssiAt1m - rssi) / (10 * cal.pathLoss));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type NearbyPlayer = {
  id: string;
  /** Median of recent readings: single readings jump by ±10 dB. */
  rssi: number;
  metres: number;
  readings: number;
  lastSeen: number;
};

/** Keeps a short window of readings per player and smooths them. */
export class ProximityTracker {
  private readings = new Map<string, { t: number; rssi: number }[]>();
  private windowMs: number;
  private staleMs: number;

  constructor(windowMs = 2500, staleMs = 4000) {
    this.windowMs = windowMs;
    this.staleMs = staleMs;
  }

  add(playerId: string, rssi: number, now: number): void {
    // 127 is Android's "no value"; anything above 0 is junk.
    if (rssi >= 0) return;
    const list = this.readings.get(playerId) ?? [];
    list.push({ t: now, rssi });
    this.readings.set(playerId, list);
  }

  /** Nearby players, closest first. Drops players not heard for staleMs. */
  snapshot(now: number, cal: Calibration = DEFAULT_CALIBRATION): NearbyPlayer[] {
    const out: NearbyPlayer[] = [];
    for (const [id, list] of this.readings) {
      const recent = list.filter((r) => now - r.t <= this.windowMs);
      const last = list.length ? list[list.length - 1].t : 0;
      if (now - last > this.staleMs) {
        this.readings.delete(id);
        continue;
      }
      // Keep the last stale reading so a player who just went quiet still shows briefly.
      const use = recent.length ? recent : list.slice(-1);
      this.readings.set(id, use);
      const rssi = median(use.map((r) => r.rssi));
      out.push({ id, rssi, metres: rssiToMetres(rssi, cal), readings: use.length, lastSeen: last });
    }
    return out.sort((a, b) => b.rssi - a.rssi);
  }
}

export type HitRules = {
  /** Only players estimated within this many metres can be hit. */
  maxMetres: number;
  /** The closest player must be at least this many dB stronger than the next one in range. */
  marginDb: number;
  /** Need at least this many readings before trusting a player's signal. */
  minReadings: number;
};

export const DEFAULT_HIT_RULES: HitRules = { maxMetres: 4, marginDb: 6, minReadings: 3 };

export type TargetCheck =
  | { kind: 'none' }
  | { kind: 'clear'; target: NearbyPlayer }
  | { kind: 'ambiguous'; candidates: NearbyPlayer[] };

/**
 * Who a shot would hit right now, judged on Bluetooth alone. The real game
 * also requires the camera to see a person in the crosshair.
 * Two players at similar distance → ambiguous → the shot is blocked rather
 * than risking a wrong kill.
 */
export function checkTarget(players: NearbyPlayer[], rules: HitRules = DEFAULT_HIT_RULES): TargetCheck {
  const inRange = players
    .filter((p) => p.readings >= rules.minReadings && p.metres <= rules.maxMetres)
    .sort((a, b) => b.rssi - a.rssi);
  if (inRange.length === 0) return { kind: 'none' };
  if (inRange.length === 1 || inRange[0].rssi - inRange[1].rssi >= rules.marginDb) {
    return { kind: 'clear', target: inRange[0] };
  }
  const close = inRange.filter((p) => inRange[0].rssi - p.rssi < rules.marginDb);
  return { kind: 'ambiguous', candidates: close };
}
