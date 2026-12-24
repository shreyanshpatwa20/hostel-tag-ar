// Pure logic for turning Bluetooth signal readings into "who is near me" and
// "is there one clear target". No React Native imports, so it runs in plain
// Node tests (npm test).

/**
 * Every phone broadcasts one 128-bit UUID that carries who it is, which room
 * it is in, the match it knows about, its kill count and the last hit it
 * landed. Rooms, match timers, scores and hits all travel over Bluetooth:
 * no server.
 *
 *   6a7fPPPP-PPPP-RRRR-MTTT-KKVVVVVVSSDD
 *   6a7f      magic
 *   P x8      player id
 *   R x4      room code (0 = play with everyone nearby)
 *   M         match id 1..15 (0 = no match)
 *   T x3      match end time: unix seconds mod 4096 (phones' clocks agree to a second or two)
 *   K x2      kills this match
 *   V x6      victim id prefix of the last hit
 *   S x2, D x2  hit sequence 1..255 (0 = none), damage
 */
export const MAGIC = '6a7f';

export type HitEvent = { victimPrefix: string; seq: number; damage: number };
export type MatchTag = { id: number; endMod: number };
export type Beacon = { playerId: string; room: number; match: MatchTag | null; kills: number; hit: HitEvent | null };

/** A random 8-hex-digit player id, e.g. "3fa29c01". */
export function makePlayerId(random: () => number = Math.random): string {
  let id = '';
  for (let i = 0; i < 8; i++) id += Math.floor(random() * 16).toString(16);
  return id;
}

const hex = (n: number, w: number) => Math.max(0, Math.floor(n)).toString(16).padStart(w, '0').slice(-w);

export function beaconUuid(b: Beacon): string {
  if (!/^[0-9a-f]{8}$/.test(b.playerId)) throw new Error(`Bad player id: ${b.playerId}`);
  const room = hex(Math.min(0xffff, b.room), 4);
  const match = b.match ? hex(b.match.id & 0xf, 1) + hex(b.match.endMod & 0xfff, 3) : '0000';
  const kills = hex(Math.min(255, b.kills), 2);
  const hit = b.hit ? b.hit.victimPrefix + hex(b.hit.seq & 0xff, 2) + hex(Math.min(255, b.hit.damage), 2) : '0000000000';
  const all = MAGIC + b.playerId + room + match + kills + hit;
  return `${all.slice(0, 8)}-${all.slice(8, 12)}-${all.slice(12, 16)}-${all.slice(16, 20)}-${all.slice(20)}`;
}

/** The first 6 hex digits of a player id, used to address a hit. */
export function victimPrefix(playerId: string): string {
  return playerId.slice(0, 6);
}

/** Decode a broadcast; null if it isn't ours. */
export function parseBeacon(uuid: string): Beacon | null {
  const u = uuid.toLowerCase();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(u)) return null;
  const h = u.replace(/-/g, '');
  if (!h.startsWith(MAGIC)) return null;
  const n = (from: number, len: number) => parseInt(h.slice(from, from + len), 16);
  const matchId = n(16, 1);
  const seq = n(28, 2);
  const damage = n(30, 2);
  // Hits are only ever 25, 50 or 100; anything else is someone else's UUID.
  if (seq !== 0 && ![25, 50, 100].includes(damage)) return null;
  return {
    playerId: h.slice(4, 12),
    room: n(12, 4),
    match: matchId === 0 ? null : { id: matchId, endMod: n(17, 3) },
    kills: n(20, 2),
    hit: seq === 0 ? null : { victimPrefix: h.slice(22, 28), seq, damage },
  };
}

/**
 * Turns the hit events heard from nearby shooters into new hits on me.
 * Each shooter's sequence number only counts once. The first time a shooter
 * is heard its current event is treated as old news (it may be from before
 * we were in range).
 */
export class HitInbox {
  private lastSeq = new Map<string, number>();
  private myPrefix: string;

  constructor(myId: string) {
    this.myPrefix = victimPrefix(myId);
  }

  receive(shooterId: string, hit: HitEvent | null): HitEvent | null {
    const seq = hit?.seq ?? 0;
    const prev = this.lastSeq.get(shooterId);
    this.lastSeq.set(shooterId, seq);
    if (prev === undefined || prev === seq || !hit) return null;
    return hit.victimPrefix === this.myPrefix ? hit : null;
  }
}

/** Next hit sequence number: 1..255, never 0. */
export function nextSeq(seq: number): number {
  return (seq % 255) + 1;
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
