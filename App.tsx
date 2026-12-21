import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { requestPermissions, startProximity } from './src/bluetooth';
import {
  DEFAULT_CALIBRATION,
  ProximityTracker,
  callsign,
  checkTarget,
  makePlayerId,
  type Calibration,
  type NearbyPlayer,
  type TargetCheck,
} from './src/proximity';

// Bluetooth test bench: proves two phones can detect each other and tell who
// is closest, before any game screens are built on top. See README.

const C = { ground: '#0A0E0C', panel: '#141A17', line: 'rgba(242,245,243,0.14)', text: '#F2F5F3', dim: '#B9C4BE', amber: '#FFB020', red: '#FF6B5B', cyan: '#3FD0E0' };

export default function App() {
  const [myId] = useState(() => makePlayerId());
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [players, setPlayers] = useState<NearbyPlayer[]>([]);
  const [cal, setCal] = useState<Calibration>(DEFAULT_CALIBRATION);
  const [lastShot, setLastShot] = useState<string | null>(null);
  const tracker = useRef(new ProximityTracker());
  const stopRef = useRef<(() => void) | null>(null);
  const calRef = useRef(cal);
  calRef.current = cal;

  // Redraw four times a second; readings arrive much faster than that.
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setPlayers(tracker.current.snapshot(Date.now(), calRef.current)), 250);
    return () => clearInterval(timer);
  }, [running]);

  useEffect(() => () => stopRef.current?.(), []);

  async function start() {
    setError(null);
    try {
      if (!(await requestPermissions())) throw new Error('Allow "Nearby devices" (Bluetooth) for this app in Settings.');
      stopRef.current = await startProximity(
        myId,
        (id, rssi) => tracker.current.add(id, rssi, Date.now()),
        (msg) => setError(msg),
      );
      await activateKeepAwakeAsync('probe');
      setRunning(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function stop() {
    stopRef.current?.();
    stopRef.current = null;
    deactivateKeepAwake('probe');
    setRunning(false);
    setPlayers([]);
  }

  const check: TargetCheck = checkTarget(players);

  function testFire() {
    if (check.kind === 'clear') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setLastShot(`Hit ${callsign(check.target.id)} at ~${check.target.metres.toFixed(1)} m`);
    } else if (check.kind === 'ambiguous') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setLastShot(`Blocked: ${check.candidates.map((p) => callsign(p.id)).join(' / ')} too close together`);
    } else {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setLastShot('Miss: nobody in range');
    }
  }

  function calibrate() {
    const nearest = players[0];
    if (!nearest) return;
    setCal({ ...cal, rssiAt1m: Math.round(nearest.rssi) });
  }

  return (
    <SafeAreaView style={s.root} edges={['left', 'right']}>
      <StatusBar hidden />
      <View style={s.left}>
        <Text style={s.kicker}>BLUETOOTH TEST BENCH</Text>
        <Text style={s.me}>You are {callsign(myId)}</Text>
        <Text style={s.small}>1 m reference {cal.rssiAt1m} dBm · hit range 4 m</Text>

        <Pressable style={[s.btn, running ? s.btnGhost : s.btnAmber]} onPress={running ? stop : start}>
          <Text style={[s.btnText, !running && s.btnTextDark]}>{running ? 'STOP' : 'START BROADCAST + SCAN'}</Text>
        </Pressable>

        <View style={s.row}>
          <Pressable style={[s.btn, s.btnGhost, s.flex]} disabled={!players.length} onPress={calibrate}>
            <Text style={s.btnText}>CALIBRATE 1 m</Text>
          </Pressable>
          <Pressable style={[s.fire, !running && s.fireOff]} disabled={!running} onPress={testFire}>
            <Text style={s.fireText}>FIRE</Text>
          </Pressable>
        </View>

        {lastShot && <Text style={s.shot}>{lastShot}</Text>}
        {error && <Text style={s.error}>{error}</Text>}
      </View>

      <View style={s.right}>
        <View style={[s.status, check.kind === 'clear' && s.statusClear, check.kind === 'ambiguous' && s.statusWarn]}>
          <Text style={s.statusText}>
            {check.kind === 'clear'
              ? `TARGET ${callsign(check.target.id)} · ${check.target.metres.toFixed(1)} m`
              : check.kind === 'ambiguous'
                ? 'TARGET UNCLEAR · players too close together'
                : running
                  ? 'NOBODY IN RANGE'
                  : 'NOT SCANNING'}
          </Text>
        </View>
        <ScrollView style={s.list} contentContainerStyle={{ gap: 6 }}>
          {players.length === 0 && <Text style={s.small}>{running ? 'Listening… open this app on another phone and press Start.' : 'Press Start on two or more phones.'}</Text>}
          {players.map((p) => (
            <View key={p.id} style={s.player}>
              <Text style={s.pName}>{callsign(p.id)}</Text>
              <View style={s.bar}>
                <View style={[s.barFill, { width: `${Math.max(4, Math.min(100, (p.rssi + 100) * 2))}%` }]} />
              </View>
              <Text style={s.pNum}>{p.metres.toFixed(1)} m</Text>
              <Text style={s.pRssi}>{Math.round(p.rssi)} dBm</Text>
            </View>
          ))}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', backgroundColor: C.ground, padding: 16, gap: 16 },
  left: { width: 300, gap: 10 },
  right: { flex: 1, gap: 10 },
  kicker: { color: C.amber, fontSize: 12, letterSpacing: 2, fontWeight: '700' },
  me: { color: C.text, fontSize: 26, fontWeight: '800' },
  small: { color: C.dim, fontSize: 13 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  flex: { flex: 1 },
  btn: { minHeight: 48, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  btnAmber: { backgroundColor: C.amber },
  btnGhost: { borderWidth: 1, borderColor: 'rgba(242,245,243,0.4)' },
  btnText: { color: C.text, fontWeight: '800', letterSpacing: 1.5, fontSize: 14 },
  btnTextDark: { color: '#1A1203' },
  fire: { width: 88, height: 88, borderRadius: 44, backgroundColor: C.amber, alignItems: 'center', justifyContent: 'center' },
  fireOff: { backgroundColor: '#6B5A33' },
  fireText: { color: '#1A1203', fontWeight: '900', fontSize: 18, letterSpacing: 2 },
  shot: { color: C.text, fontSize: 15, fontWeight: '600' },
  error: { color: C.red, fontSize: 14 },
  status: { padding: 12, borderRadius: 8, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line },
  statusClear: { borderColor: C.red, backgroundColor: 'rgba(255,77,61,0.15)' },
  statusWarn: { borderColor: C.amber, backgroundColor: 'rgba(255,176,32,0.12)' },
  statusText: { color: C.text, fontWeight: '800', fontSize: 16, letterSpacing: 1 },
  list: { flex: 1 },
  player: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: 8, backgroundColor: C.panel },
  pName: { color: C.text, fontWeight: '800', width: 70 },
  bar: { flex: 1, height: 8, borderRadius: 4, backgroundColor: 'rgba(242,245,243,0.12)', overflow: 'hidden' },
  barFill: { height: 8, backgroundColor: C.cyan },
  pNum: { color: C.text, fontWeight: '700', width: 64, textAlign: 'right' },
  pRssi: { color: C.dim, width: 70, textAlign: 'right' },
});
