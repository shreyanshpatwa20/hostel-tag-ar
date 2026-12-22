import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { requestPermissions, startProximity, type ProximityLink } from './bluetooth';
import { DEFAULT_CALIBRATION, ProximityTracker, type Calibration, type NearbyPlayer } from './proximity';

/** Runs Bluetooth broadcast + scan and exposes nearby players, redrawn 4×/s. */
export function useProximity(myId: string) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [players, setPlayers] = useState<NearbyPlayer[]>([]);
  const [cal, setCal] = useState<Calibration>(DEFAULT_CALIBRATION);
  const tracker = useRef(new ProximityTracker());
  const linkRef = useRef<ProximityLink | null>(null);
  const onHitRef = useRef<((shooterId: string, damage: number) => void) | null>(null);
  const startingRef = useRef(false);
  const calRef = useRef(cal);
  calRef.current = cal;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setPlayers(tracker.current.snapshot(Date.now(), calRef.current)), 250);
    return () => clearInterval(timer);
  }, [running]);

  const start = useCallback(async () => {
    if (linkRef.current || startingRef.current) return;
    startingRef.current = true;
    setError(null);
    try {
      if (!(await requestPermissions())) throw new Error('Allow "Nearby devices" (Bluetooth) for this app in Settings.');
      linkRef.current = await startProximity(
        myId,
        (id, rssi) => tracker.current.add(id, rssi, Date.now()),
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
  }, [myId]);

  const stop = useCallback(() => {
    linkRef.current?.stop();
    linkRef.current = null;
    deactivateKeepAwake('proximity');
    setRunning(false);
    setPlayers([]);
  }, []);

  useEffect(() => () => linkRef.current?.stop(), []);

  const sendHit = useCallback((victimId: string, damage: number) => linkRef.current?.sendHit(victimId, damage), []);
  /** Called when another player's hit on me arrives over Bluetooth. */
  const setOnHit = useCallback((fn: ((shooterId: string, damage: number) => void) | null) => {
    onHitRef.current = fn;
  }, []);

  return { running, error, players, cal, setCal, start, stop, sendHit, setOnHit };
}

export type Proximity = ReturnType<typeof useProximity>;
