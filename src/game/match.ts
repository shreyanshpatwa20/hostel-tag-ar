// Timed matches without a server. Whoever presses START picks a match id and
// an end time; every phone in the room broadcasts the match it knows, so it
// spreads phone to phone over Bluetooth. Phones' clocks are set by the network
// and agree to within a second or two, so the end time is sent as a clock
// time (unix seconds mod 4096) and never needs updating while the match runs.

import type { MatchTag } from '../proximity';

export const MATCH_LENGTHS_MIN = [3, 5, 10] as const;
/** End times further ahead than this are treated as old or broken. */
const MAX_AHEAD_S = 31 * 60;
/** After a match ends, ignore echoes of it for this long. */
const FORGET_MS = 3 * 60 * 1000;

export type Match = { id: number; endsAt: number };

export function toTag(m: Match): MatchTag {
  return { id: m.id, endMod: Math.round(m.endsAt / 1000) % 4096 };
}

/** The end time a tag means, as seen from now; null if it is in the past or too far ahead. */
export function fromTag(t: MatchTag, now: number): Match | null {
  const nowS = Math.floor(now / 1000);
  const ahead = (((t.endMod - nowS) % 4096) + 4096) % 4096;
  if (ahead === 0 || ahead > MAX_AHEAD_S) return null;
  return { id: t.id, endsAt: (nowS + ahead) * 1000 };
}

export class MatchSync {
  current: Match | null = null;
  private ended = new Map<number, number>();

  /** Start a new match now. */
  start(minutes: number, now: number, random: () => number = Math.random): Match {
    let id = 0;
    for (let i = 0; i < 20 && (id === 0 || this.ended.has(id) || id === this.current?.id); i++) id = 1 + Math.floor(random() * 15);
    this.current = { id, endsAt: now + minutes * 60 * 1000 };
    return this.current;
  }

  /** Another phone in my room says this match is on. Returns true if I just joined it. */
  hear(tag: MatchTag | null, now: number): boolean {
    if (!tag) return false;
    this.forget(now);
    if (this.ended.has(tag.id)) return false;
    const m = fromTag(tag, now);
    if (!m) return false;
    if (this.current?.id === tag.id) return false;
    // Two people pressed START at once: everyone settles on the higher id.
    if (this.current && this.current.id > tag.id) return false;
    this.current = m;
    return true;
  }

  /** Call often. Returns the match that just ended, if any. */
  tick(now: number): Match | null {
    const m = this.current;
    if (m && now >= m.endsAt) {
      this.ended.set(m.id, now);
      this.current = null;
      return m;
    }
    return null;
  }

  /** Leave the room: forget the match without ending it for anyone else. */
  reset() {
    this.current = null;
  }

  private forget(now: number) {
    for (const [id, t] of this.ended) if (now - t > FORGET_MS) this.ended.delete(id);
  }
}

/** Room code shown to players: 4 digits, 1000–9999. 0 means "everyone nearby". */
export function makeRoomCode(random: () => number = Math.random): number {
  return 1000 + Math.floor(random() * 9000);
}

export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
