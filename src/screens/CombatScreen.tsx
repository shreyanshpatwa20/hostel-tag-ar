import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Linking, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Line, Path, Polygon } from 'react-native-svg';
import { GunArt } from '../components/GunArt';
import { currentGun, fire, initialCombat, isReloading, settle, startReload, swapGun, type CombatState, type ShotResult } from '../game/combat';
import { RARITY_COLOR, SKINS, type GunId } from '../game/guns';
import { callsign, checkTarget } from '../proximity';
import { C } from '../theme';
import type { Proximity } from '../useProximity';

// The game screen: live camera, crosshair, gun, FIRE. A hit needs Bluetooth to
// report exactly one player within range. Person detection in the crosshair
// comes in a later stage.

const SKIN_FOR: Record<GunId, string> = { rifle: 'ember', scatter: 'jungle', marksman: 'arctic' };

export function CombatScreen({ prox, onOpenBench }: { prox: Proximity; onOpenBench: () => void }) {
  const { width: W, height: H } = useWindowDimensions();
  const [perm, requestPerm] = useCameraPermissions();
  const [combat, setCombatState] = useState<CombatState>(initialCombat);
  const combatRef = useRef(combat);
  const [flash, setFlash] = useState(false);
  const [hitMark, setHitMark] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const recoil = useRef(new Animated.Value(0)).current;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const setCombat = (s: CombatState) => {
    combatRef.current = s;
    setCombatState(s);
  };
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));

  useEffect(() => {
    prox.start();
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const t = timers.current;
    return () => t.forEach(clearTimeout);
    // Start Bluetooth once when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const check = checkTarget(prox.players);
  const now = Date.now();
  const gun = currentGun(combat);
  const skin = SKINS.find((k) => k.id === SKIN_FOR[gun.id])!;
  const reloading = isReloading(combat, now);

  // Layout: crosshair a little above centre, gun at bottom centre, muzzle under the crosshair.
  const k = Math.max(0.9, Math.min(1.3, H / 390));
  const cx = W / 2;
  const cy = H / 2 - 30;
  const gunW = 240 * k;
  const gunH = 160 * k;
  const gunLeft = cx - 140 * k;
  const gunTop = H - gunH;
  const muzzleY = gunTop + gun.muzzleY * k;

  function scheduleReloadDone(s: CombatState) {
    if (s.reloadingUntil) later(() => setCombat(settle(combatRef.current, Date.now())), s.reloadingUntil - Date.now() + 10);
  }

  function kick(heavy: boolean) {
    setFlash(true);
    later(() => setFlash(false), 90);
    if (!reduceMotion) {
      recoil.setValue(0);
      Animated.sequence([
        Animated.timing(recoil, { toValue: heavy ? 1.6 : 1, duration: 45, useNativeDriver: true }),
        Animated.timing(recoil, { toValue: 0, duration: 150, useNativeDriver: true }),
      ]).start();
    }
    Haptics.impactAsync(heavy ? Haptics.ImpactFeedbackStyle.Heavy : Haptics.ImpactFeedbackStyle.Medium);
  }

  function onFire() {
    const [next, result]: [CombatState, ShotResult] = fire(combatRef.current, check, Date.now(), callsign);
    setCombat(next);
    switch (result.kind) {
      case 'not-ready':
        return;
      case 'empty':
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        scheduleReloadDone(next);
        return;
    }
    kick(currentGun(next).damage >= 100);
    if (result.kind === 'hit') {
      setHitMark(true);
      later(() => setHitMark(false), 180);
    } else if (result.kind === 'kill') {
      setHitMark(true);
      later(() => setHitMark(false), 180);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setBanner(`ELIMINATED · ${callsign(result.id)}`);
      later(() => setBanner(null), 2500);
    } else if (result.kind === 'blocked') {
      setToast('TARGET UNCLEAR · shot blocked');
      later(() => setToast(null), 1200);
    }
  }

  function onReload() {
    const next = startReload(combatRef.current, Date.now());
    setCombat(next);
    scheduleReloadDone(next);
  }

  if (!perm) return <View style={s.black} />;
  if (!perm.granted) {
    return (
      <View style={[s.black, s.center]}>
        <Text style={s.permTitle}>Camera needed</Text>
        <Text style={s.permBody}>The game shows what's in front of you through the camera. Nothing is recorded or sent anywhere.</Text>
        <Pressable style={s.permBtn} onPress={() => (perm.canAskAgain ? requestPerm() : Linking.openSettings())}>
          <Text style={s.permBtnText}>{perm.canAskAgain ? 'ALLOW CAMERA' : 'OPEN SETTINGS'}</Text>
        </Pressable>
      </View>
    );
  }

  const lock = check.kind === 'clear' ? check.target : null;
  const lockHp = lock ? (combat.targetHp[lock.id] ?? 100) : 100;
  const pips = Array.from({ length: gun.mag }, (_, i) => i < combat.ammo);

  return (
    <View style={s.black}>
      <CameraView style={StyleSheet.absoluteFill} facing="back" animateShutter={false} />
      <View style={s.vignette} pointerEvents="none" />

      {/* top bar */}
      <View style={[s.panel, s.health]}>
        <Text style={s.label}>HEALTH</Text>
        <View style={s.hpRow}>
          <View style={s.hpTrack}>
            <View style={[s.hpFill, { width: '100%' }]} />
          </View>
          <Text style={s.hpNum}>100</Text>
        </View>
      </View>

      <Pressable style={[s.panel, s.btChip, { left: cx - 90 }]} onPress={prox.error ? prox.start : onOpenBench} accessibilityLabel="Bluetooth status, open test bench">
        <Text style={[s.label, { color: prox.error ? C.red : prox.running ? C.cyan : C.dim }]}>
          {prox.error ? 'BLUETOOTH ERROR · TAP' : prox.running ? `BLUETOOTH · ${prox.players.length} NEARBY` : 'BLUETOOTH STARTING…'}
        </Text>
        <Text style={s.practice}>PRACTICE MODE</Text>
      </Pressable>

      <View style={[s.panel, s.kills]}>
        <Text style={s.label}>KILLS</Text>
        <Text style={s.killNum}>{combat.kills}</Text>
      </View>

      <View style={s.feed} pointerEvents="none">
        {combat.feed.map((f) => (
          <Text key={f.id} style={s.feedItem}>
            {f.text}
          </Text>
        ))}
      </View>

      {/* lock tag */}
      {lock && (
        <View style={[s.panel, s.lockTag, { left: cx + 46, top: cy - 44 }]} pointerEvents="none">
          <Text style={s.lockName}>{callsign(lock.id)} · LOCKED</Text>
          <View style={s.lockTrack}>
            <View style={[s.lockFill, { width: `${lockHp}%` }]} />
          </View>
          <Text style={s.lockMeta}>BT {lock.metres.toFixed(1)} m</Text>
        </View>
      )}
      {check.kind === 'ambiguous' && (
        <View style={[s.panel, s.lockTag, { left: cx + 46, top: cy - 30 }]} pointerEvents="none">
          <Text style={[s.lockName, { color: C.amber }]}>TARGET UNCLEAR</Text>
        </View>
      )}

      {/* crosshair */}
      <Svg width={64} height={64} style={{ position: 'absolute', left: cx - 32, top: cy - 32 }} pointerEvents="none">
        {[
          [32, 2, 32, 22],
          [32, 42, 32, 62],
          [2, 32, 22, 32],
          [42, 32, 62, 32],
        ].map(([x1, y1, x2, y2], i) => (
          <Line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={lock ? C.enemy : C.amber} strokeWidth={2.5} />
        ))}
        <Circle cx={32} cy={32} r={3} fill={C.enemy} />
        {hitMark && <Path d="M10 10 L22 22 M54 10 L42 22 M10 54 L22 42 M54 54 L42 42" stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />}
      </Svg>

      {/* gun */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: gunLeft,
          top: gunTop,
          transform: [
            { translateY: recoil.interpolate({ inputRange: [0, 1], outputRange: [0, 16] }) },
            { rotate: recoil.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-2deg'] }) },
          ],
        }}
      >
        <GunArt gun={gun.id} skin={skin} scale={k} />
      </Animated.View>

      {/* muzzle flash + tracer */}
      {flash && (
        <Svg width={W} height={H} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Line x1={cx} y1={muzzleY} x2={cx} y2={cy + 8} stroke="#FFD27A" strokeWidth={3} strokeLinecap="round" />
          <Polygon
            points={[cx, muzzleY - 26, cx + 8, muzzleY - 8, cx + 24, muzzleY - 4, cx + 10, muzzleY + 4, cx, muzzleY + 18, cx - 10, muzzleY + 4, cx - 24, muzzleY - 4, cx - 8, muzzleY - 8].join(',')}
            fill={C.amber}
          />
          <Circle cx={cx} cy={muzzleY} r={7} fill="#FFF4D6" />
        </Svg>
      )}

      {banner && (
        <View style={[s.banner, { left: cx - 170, top: 76 }]} pointerEvents="none">
          <Text style={s.bannerText}>{banner}</Text>
          <Text style={s.bannerSub}>+1 kill</Text>
        </View>
      )}
      {toast && (
        <View style={[s.toast, { left: cx - 140, top: cy + 44 }]} pointerEvents="none">
          <Text style={s.toastText}>{toast}</Text>
        </View>
      )}

      {/* left thumb: ammo */}
      <View style={[s.panel, s.ammo]}>
        <Text style={s.label}>
          {gun.name.toUpperCase()} · <Text style={{ color: RARITY_COLOR[skin.rarity] }}>{skin.name.toUpperCase()}</Text>
        </Text>
        <View style={s.ammoRow}>
          <Text style={[s.ammoNum, combat.ammo <= Math.ceil(gun.mag / 4) && { color: C.red }]}>{combat.ammo}</Text>
          <Text style={s.ammoOf}>
            / {gun.mag} · {combat.mags} mags
          </Text>
        </View>
        <View style={s.pips}>
          {pips.map((full, i) => (
            <View key={i} style={[s.pip, { backgroundColor: full ? C.amber : 'rgba(242,245,243,0.18)' }]} />
          ))}
        </View>
        <View style={s.ammoBtns}>
          <Pressable style={[s.smallBtn, { flex: 1 }]} onPress={onReload}>
            <Text style={s.smallBtnText}>{reloading ? 'RELOADING…' : 'RELOAD'}</Text>
          </Pressable>
          <Pressable style={s.smallBtn} onPress={() => setCombat(swapGun(combatRef.current, Date.now()))}>
            <Text style={s.smallBtnText}>SWAP</Text>
          </Pressable>
        </View>
      </View>

      {/* right thumb: fire */}
      <Pressable
        onPressIn={onFire}
        accessibilityRole="button"
        accessibilityLabel="Fire"
        style={({ pressed }) => [s.fire, (reloading || combat.ammo === 0) && s.fireOff, pressed && s.firePressed]}
      >
        <Text style={s.fireText}>FIRE</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  black: { flex: 1, backgroundColor: '#050807' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  vignette: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderWidth: 40, borderColor: 'rgba(0,0,0,0.25)' },
  permTitle: { color: C.text, fontSize: 24, fontWeight: '800' },
  permBody: { color: C.dim, fontSize: 15, textAlign: 'center', maxWidth: 420 },
  permBtn: { minHeight: 52, paddingHorizontal: 24, borderRadius: 10, backgroundColor: C.amber, justifyContent: 'center' },
  permBtnText: { color: C.onAmber, fontWeight: '900', letterSpacing: 2 },
  panel: { position: 'absolute', backgroundColor: C.glass, borderWidth: 1, borderColor: C.line, borderRadius: 6 },
  label: { color: C.dim, fontSize: 11, letterSpacing: 1.5, fontWeight: '700' },
  health: { top: 12, left: 16, width: 160, padding: 8, gap: 6 },
  hpRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hpTrack: { flex: 1, height: 8, borderRadius: 2, backgroundColor: 'rgba(242,245,243,0.15)', overflow: 'hidden' },
  hpFill: { height: 8, backgroundColor: C.amber },
  hpNum: { color: C.text, fontWeight: '800', fontSize: 15 },
  btChip: { top: 12, width: 180, paddingVertical: 6, alignItems: 'center', gap: 2, minHeight: 44, justifyContent: 'center' },
  practice: { color: C.amber, fontWeight: '800', fontSize: 13, letterSpacing: 1.5 },
  kills: { top: 12, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  killNum: { color: C.text, fontWeight: '900', fontSize: 24 },
  feed: { position: 'absolute', top: 64, right: 16, alignItems: 'flex-end', gap: 6 },
  feedItem: { color: C.text, fontSize: 12, backgroundColor: C.glass, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 4, overflow: 'hidden' },
  lockTag: { width: 150, padding: 7, gap: 4 },
  lockName: { color: C.red, fontWeight: '800', fontSize: 13, letterSpacing: 1 },
  lockTrack: { height: 5, borderRadius: 2, backgroundColor: 'rgba(242,245,243,0.2)', overflow: 'hidden' },
  lockFill: { height: 5, backgroundColor: C.enemy },
  lockMeta: { color: '#D5DDD8', fontSize: 11 },
  banner: { position: 'absolute', width: 340, paddingVertical: 10, borderRadius: 6, backgroundColor: 'rgba(255,77,61,0.92)', alignItems: 'center' },
  bannerText: { color: '#1A0503', fontWeight: '900', fontSize: 22, letterSpacing: 1.5 },
  bannerSub: { color: '#1A0503', fontWeight: '700', fontSize: 13 },
  toast: { position: 'absolute', width: 280, paddingVertical: 8, borderRadius: 6, backgroundColor: 'rgba(255,176,32,0.92)', alignItems: 'center' },
  toastText: { color: C.onAmber, fontWeight: '800', fontSize: 13, letterSpacing: 1 },
  ammo: { left: 16, bottom: 16, padding: 12, gap: 8, width: 190 },
  ammoRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  ammoNum: { color: C.text, fontWeight: '900', fontSize: 36, lineHeight: 38 },
  ammoOf: { color: C.dim, fontWeight: '600', fontSize: 14 },
  pips: { flexDirection: 'row', gap: 3 },
  pip: { flex: 1, height: 9, borderRadius: 1 },
  ammoBtns: { flexDirection: 'row', gap: 8 },
  smallBtn: { minHeight: 44, paddingHorizontal: 12, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(242,245,243,0.4)', alignItems: 'center', justifyContent: 'center' },
  smallBtnText: { color: C.text, fontWeight: '800', fontSize: 13, letterSpacing: 1 },
  fire: {
    position: 'absolute',
    right: 28,
    bottom: 28,
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 3,
    borderColor: C.amber,
    backgroundColor: C.amber,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fireOff: { backgroundColor: '#6B5A33' },
  firePressed: { transform: [{ scale: 0.94 }] },
  fireText: { color: C.onAmber, fontWeight: '900', fontSize: 20, letterSpacing: 2.5 },
});
