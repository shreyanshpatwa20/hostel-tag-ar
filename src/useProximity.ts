import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { requestPermissions, startProximity, type ProximityLink } from './bluetooth';
import { MatchSync, toTag, type Match } from './game/match';
import { DEFAULT_CALIBRATION, ProximityTracker, type Calibration, type NearbyPlayer } from './proximity';

export type MatchResult = { match: Match; myKills: number; myDeaths: number; others: { id: string; kills: number }[] };

/**
 * Runs Bluetooth broadcast + scan and exposes nearby players in my room,
 * the running match, and everyone's kills. Redrawn 4×/s.
 */
export function useProximity(myId: string) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [players, setPlayers] = useState<NearbyPlayer[]>([]);
  const [cal, setCal] = useState<Calibration>(DEFAULT_CALIBRATION);
  const [room, setRoomState] = useState(0);
  const [match, setMatch] = useState<Match | null>(null);
  const [result, setResult] = useState<MatchResult | null>(null);
  const tracker = useRef(new ProximityTracker());
  const sync = useRef(new MatchSync());
  /** Kills each other player broadcast during the current match, kept after they go out of range. */
  const scores = useRef(new Map<string, number>());
  const mine = useRef({ kills: 0, deaths: 0 });
  const linkRef = useRef<ProximityLink | null>(null);
  const onHitRef = useRef<((shooterId: string, damage: number) => void) | null>(null);
  const startingRef = useRef(false);
  const calRef = useRef(cal);
  calRef.current = cal;
  const roomRef = useRef(room);

  const resetScores = () => {
    scores.current.clear();
    mine.current = { kills: 0, deaths: 0 };
  };

  const onMatchChanged = useCallback(() => {
    const m = sync.current.current;
    setMatch(m ? { ...m } : null);
    linkRef.current?.update({ match: m ? toTag(m) : null, kills: mine.current.kills });
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setPlayers(tracker.current.snapshot(now, calRef.current));
      const ended = sync.current.tick(now);
      if (ended) {
        setResult({
          match: ended,
          myKills: mine.current.kills,
          myDeaths: mine.current.deaths,
          others: [...scores.current].map(([id, kills]) => ({ id, kills })),
        });
        onMatchChanged();
      }
    }, 250);
    return () => clearInterval(timer);
  }, [running, onMatchChanged]);

  const start = useCallback(async () => {
    if (linkRef.current || startingRef.current) return;
    startingRef.current = true;
    setError(null);
    try {
      if (!(await requestPermissions())) throw new Error('Allow "Nearby devices" (Bluetooth) for this app in Settings.');
      linkRef.current = await startProximity(
        myId,
        roomRef.current,
        (h) => {
          const now = Date.now();
          tracker.current.add(h.playerId, h.rssi, now);
          if (sync.current.hear(h.match, now)) {
            resetScores();
            onMatchChanged();
          }
          if (sync.current.current && h.match?.id === sync.current.current.id) scores.current.set(h.playerId, h.kills);
        },
        (shooterId, damage) => onHitRef.current?.(shooterId, damage),
        (msg) => setError(msg),
      );
      await activateKeepAwakeAsync('proximity');
      setRunning(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      startingRef.current = false;
    }
  }, [myId, onMatchChanged]);

  const stop = useCallback(() => {
    linkRef.current?.stop();
    linkRef.current = null;
    deactivateKeepAwake('proximity');
    setRunning(false);
    setPlayers([]);
  }, []);

  useEffect(() => () => linkRef.current?.stop(), []);

  /** 0 = play with everyone nearby; otherwise a 4-digit room code. Leaves any match. */
  const setRoom = useCallback(
    (r: number) => {
      roomRef.current = r;
      setRoomState(r);
      tracker.current = new ProximityTracker();
      sync.current.reset();
      resetScores();
      setPlayers([]);
      setResult(null);
      linkRef.current?.update({ room: r });
      onMatchChanged();
    },
    [onMatchChanged],
  );

  const startMatch = useCallback(
    (minutes: number) => {
      sync.current.start(minutes, Date.now());
      resetScores();
      setResult(null);
      onMatchChanged();
    },
    [onMatchChanged],
  );

  /** The combat screen reports my score so it can be broadcast and shown at the end. */
  const reportScore = useCallback((kills: number, deaths: number) => {
    mine.current = { kills, deaths };
    linkRef.current?.update({ kills });
  }, []);

  const sendHit = useCallback((victimId: string, damage: number) => linkRef.current?.sendHit(victimId, damage), []);
  /** Called when another player's hit on me arrives over Bluetooth. */
  const setOnHit = useCallback((fn: ((shooterId: string, damage: number) => void) | null) => {
    onHitRef.current = fn;
  }, []);

  return {
    running,
    error,
    players,
    cal,
    setCal,
    start,
    stop,
    sendHit,
    setOnHit,
    room,
    setRoom,
    match,
    startMatch,
    result,
    clearResult: () => setResult(null),
    reportScore,
  };
}

export type Proximity = ReturnType<typeof useProximity>;
