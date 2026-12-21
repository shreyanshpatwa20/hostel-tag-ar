import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { requestPermissions, startProximity } from './bluetooth';
import { DEFAULT_CALIBRATION, ProximityTracker, type Calibration, type NearbyPlayer } from './proximity';

/** Runs Bluetooth broadcast + scan and exposes nearby players, redrawn 4×/s. */
export function useProximity(myId: string) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [players, setPlayers] = useState<NearbyPlayer[]>([]);
  const [cal, setCal] = useState<Calibration>(DEFAULT_CALIBRATION);
  const tracker = useRef(new ProximityTracker());
  const stopRef = useRef<(() => void) | null>(null);
  const startingRef = useRef(false);
  const calRef = useRef(cal);
  calRef.current = cal;

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setPlayers(tracker.current.snapshot(Date.now(), calRef.current)), 250);
    return () => clearInterval(timer);
  }, [running]);

  const start = useCallback(async () => {
    if (stopRef.current || startingRef.current) return;
    startingRef.current = true;
    setError(null);
    try {
      if (!(await requestPermissions())) throw new Error('Allow "Nearby devices" (Bluetooth) for this app in Settings.');
      stopRef.current = await startProximity(
        myId,
        (id, rssi) => tracker.current.add(id, rssi, Date.now()),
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
    stopRef.current?.();
    stopRef.current = null;
    deactivateKeepAwake('proximity');
    setRunning(false);
    setPlayers([]);
  }, []);

  useEffect(() => () => stopRef.current?.(), []);

  return { running, error, players, cal, setCal, start, stop };
}

export type Proximity = ReturnType<typeof useProximity>;
