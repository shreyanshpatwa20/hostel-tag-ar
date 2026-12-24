import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Linking, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureDetector, useLongPressGesture } from 'react-native-gesture-handler';
import Svg, { Circle, Line, Path, Polygon } from 'react-native-svg';
import { checkAr, requestArInstall } from '../../modules/ar-view';
import PersonDetector from '../../modules/person-detector';
import { ArLayer, type ArApi } from '../components/ArLayer';
import { BulletMarks, type MarksApi } from '../components/BulletMarks';
import { GunArt } from '../components/GunArt';
import { ProximityRadar } from '../components/ProximityRadar';
import { crosshairInPhoto, onAPerson } from '../game/aim';
import {
  PICKUPS,
  RESPAWN_MS,
  applyPickup,
  throwGrenade,
  type PickupType,
  currentGun,
  fire,
  initialCombat,
  isDown,
  isReloading,
  resolveShot,
  settle,
  startReload,
  swapGun,
  takeHit,
  type CombatState,
} from '../game/combat';
import { RARITY_COLOR, SKINS, type GunId } from '../game/guns';
import { clock } from '../game/match';
import { swayTarget } from '../game/motion';
import { listenMotion } from '../motionSensor';
import { callsign, checkTarget } from '../proximity';
import { settings } from '../settings';
import { sfx, loadSounds } from '../sfx';
import { C } from '../theme';
import type { Proximity } from '../useProximity';

// The game screen: live camera, crosshair, gun, FIRE.
// A hit needs (1) the camera to see a person in the crosshair and
// (2) Bluetooth to report exactly one player within range.
// The victim's phone hears about the hit over Bluetooth and loses health.

const SKIN_FOR: Record<GunId, string> = { rifle: 'ember', scatter: 'jungle', marksman: 'arctic' };
const AIM_ZOOM = 1.5;
/** Shots within this long of a photo reuse its result instead of taking another. */
const DETECT_REUSE_MS = 600;

export function CombatScreen({ prox, onOpenBench, onLeave }: { prox: Proximity; onOpenBench: () => void; onLeave: () => void }) {
  const { width: W, height: H } = useWindowDimensions();
  const [perm, requestPerm] = useCameraPermissions();
  const [combat, setCombatState] = useState<CombatState>(initialCombat);
  const combatRef = useRef(combat);
  const [flash, setFlash] = useState(false);
  const [hitMark, setHitMark] = useState(false);
  const [hurt, setHurt] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: 'amber' | 'red' | 'dim' } | null>(null);
  const [aiming, setAiming] = useState(false);
  const [detectorOff, setDetectorOff] = useState<string | null>(null);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [, setTick] = useState(0);
  const recoil = useRef(new Animated.Value(0)).current;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const cameraRef = useRef<CameraView>(null);
  const detectRef = useRef<{ t: number; p: Promise<boolean | null> } | null>(null);
  const layoutRef = useRef({ W, H, cx: 0, cy: 0, zoom: 1 });
  const [firing, setFiring] = useState(false);
  const onFireRef = useRef<() => void>(() => {});

  // AIM and FIRE track their own fingers, so you can hold AIM with the left
  // thumb and tap FIRE with the right. AIM zooms only while held.
  const aimGesture = useLongPressGesture({
    minDuration: 0,
    maxDistance: 10000,
    runOnJS: true,
    onBegin: () => setAiming(true),
    onFinalize: () => setAiming(false),
  });
  const fireGesture = useLongPressGesture({
    minDuration: 0,
    maxDistance: 10000,
    runOnJS: true,
    onBegin: () => {
      setFiring(true);
      onFireRef.current();
    },
    onFinalize: () => setFiring(false),
  });

  const marksRef = useRef<MarksApi | null>(null);
  const arRef = useRef<ArApi | null>(null);
  /** on = Google ARCore camera; off = plain camera; install = ARCore missing but can be installed. */
  const [arState, setArState] = useState<'checking' | 'on' | 'install' | 'off'>(Platform.OS === 'android' ? 'checking' : 'off');
  const sway = useRef(new Animated.ValueXY({ x: 0, y: 0 })).current;
  const swayRot = useRef(new Animated.Value(0)).current;
  const dip = useRef(new Animated.Value(0)).current;

  const setCombat = (s: CombatState) => {
    const prev = combatRef.current;
    combatRef.current = s;
    setCombatState(s);
    // A new reload started (by the button or an empty magazine): play its sound.
    if (s.reloadingUntil && s.reloadingUntil !== prev.reloadingUntil && s.reloadingUntil > Date.now()) {
      sfx.reload(currentGun(s).id);
    }
    if (currentGun(s).id !== currentGun(prev).id) sfx.stopReloads();
  };
  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));
  const showToast = (text: string, tone: 'amber' | 'red' | 'dim', ms = 1100) => {
    setToast({ text, tone });
    later(() => setToast((t) => (t?.text === text ? null : t)), ms);
  };

  useEffect(() => {
    loadSounds();
    prox.start();
    AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const t = timers.current;
    return () => t.forEach(clearTimeout);
    // Start Bluetooth once when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const check = () =>
      checkAr()
        .then((a) => setArState((cur) => (cur === 'on' ? cur : a === 'supported' ? 'on' : a === 'needs-install' || a === 'installing' ? 'install' : 'off')))
        .catch(() => setArState('off'));
    check();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && check());
    return () => sub.remove();
  }, []);

  // Hits on me arrive over Bluetooth.
  useEffect(() => {
    prox.setOnHit((shooterId, damage) => {
      const now = Date.now();
      const [next, knockedDown] = takeHit(combatRef.current, callsign(shooterId), damage, now);
      if (next === combatRef.current) return;
      setCombat(next);
      setHurt(true);
      later(() => setHurt(false), 220);
      if (knockedDown) {
        setAiming(false);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      } else {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
        showToast(`HIT BY ${callsign(shooterId)} · −${damage}`, 'red');
      }
    });
    return () => prox.setOnHit(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prox.setOnHit]);

  // Gun sway: the gun lags behind the way you turn, smoothed.
  const kRef = useRef(1);
  useEffect(() => {
    if (reduceMotion) return;
    const cur = { x: 0, y: 0, rot: 0 };
    return listenMotion((r) => {
      const t = swayTarget(r, kRef.current);
      cur.x += (t.x - cur.x) * 0.14;
      cur.y += (t.y - cur.y) * 0.14;
      cur.rot += (t.rot - cur.rot) * 0.14;
      sway.setValue({ x: cur.x, y: cur.y });
      swayRot.setValue(cur.rot);
    });
  }, [reduceMotion, sway, swayRot]);

  // Share my score over Bluetooth for the end-of-match table.
  useEffect(() => {
    prox.reportScore(combat.kills, combat.deaths);
  }, [combat.kills, combat.deaths, prox.reportScore]);

  const now = Date.now();
  const down = isDown(combat, now);

  // While down, redraw every 250 ms for the countdown, then respawn.
  useEffect(() => {
    if (!down) return;
    const timer = setInterval(() => {
      const s = settle(combatRef.current, Date.now());
      if (s !== combatRef.current) setCombat(s);
      setTick((n) => n + 1);
    }, 250);
    return () => clearInterval(timer);
  }, [down]);

  const check = checkTarget(prox.players);
  const gun = currentGun(combat);
  const skin = SKINS.find((k) => k.id === SKIN_FOR[gun.id])!;
  const reloading = isReloading(combat, now);
  const zoom = aiming ? AIM_ZOOM : 1;

  // Layout: crosshair a little above centre, gun at bottom centre, muzzle under the crosshair.
  const k = Math.max(0.9, Math.min(1.3, H / 390));
  kRef.current = k;
  const cx = W / 2;
  const cy = H / 2 - 30;
  const gunH = 160 * k;
  const gunLeft = cx - 140 * k;
  const gunTop = H - gunH + (aiming ? 24 * k : 0);
  const muzzleY = gunTop + gun.muzzleY * k;
  layoutRef.current = { W, H, cx, cy, zoom };

  useEffect(() => {
    Animated.timing(dip, { toValue: reloading ? 1 : 0, duration: reloading ? 200 : 260, useNativeDriver: true }).start();
  }, [reloading, dip]);

  function scheduleReloadDone(s: CombatState) {
    if (s.reloadingUntil) later(() => setCombat(settle(combatRef.current, Date.now())), s.reloadingUntil - Date.now() + 10);
  }

  /** Take a quick photo and check whether a person is under the crosshair. null = detector unavailable. */
  function personInCrosshair(): Promise<boolean | null> {
    const t = Date.now();
    if (!settings.cameraCheck) return Promise.resolve(null);
    if (detectRef.current && t - detectRef.current.t < DETECT_REUSE_MS) return detectRef.current.p;
    const p = (async () => {
      try {
        if (arState === 'on') {
          const v = layoutRef.current;
          const r = (await arRef.current?.detectPerson(v.cx, v.cy)) ?? null;
          setDetectorOff(r === null ? 'AR detection unavailable' : null);
          return r;
        }
        const cam = cameraRef.current;
        if (!cam) return null;
        const pic = await cam.takePictureAsync({ quality: 0.3, skipProcessing: true, shutterSound: false });
        if (!pic) return null;
        const { people } = await PersonDetector.detectPeople(pic.uri);
        const v = layoutRef.current;
        const pt = crosshairInPhoto({ ...v, photoW: pic.width, photoH: pic.height });
        setDetectorOff(null);
        return onAPerson(pt, people);
      } catch (e) {
        setDetectorOff(e instanceof Error ? e.message : String(e));
        return null;
      }
    })();
    detectRef.current = { t, p };
    return p;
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

  async function onFire() {
    const firedAt = Date.now();
    const [next, f] = fire(combatRef.current, firedAt);
    setCombat(next);
    if (f.kind === 'empty') {
      sfx.empty();
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      scheduleReloadDone(next);
      return;
    }
    if (f.kind !== 'fired') return;

    const shotGun = currentGun(next);
    const shotCheck = check; // what Bluetooth said when the trigger was pulled
    sfx.shot(shotGun.id);
    kick(shotGun.damage >= 100);

    // Shooting a pickup on the floor takes it (and the bullet stops there).
    const pick = arState === 'on' ? arRef.current?.pickupAt(layoutRef.current.cx, layoutRef.current.cy) : null;
    if (pick) {
      if (onPickup(pick.type)) arRef.current?.remove(pick.id);
      return;
    }
    const markId = arState === 'on' ? undefined : marksRef.current?.add(layoutRef.current.cx, layoutRef.current.cy);
    const arHole = arState === 'on' ? arRef.current?.shoot(layoutRef.current.cx, layoutRef.current.cy) : undefined;

    const person = await personInCrosshair();
    const [after, r] = resolveShot(combatRef.current, shotGun, shotCheck, person, callsign);
    setCombat(after);
    switch (r.kind) {
      case 'no-person':
        showToast('MISS · no one in the crosshair', 'dim', 700);
        break;
      case 'blocked':
        showToast('TARGET UNCLEAR · shot blocked', 'amber');
        break;
      case 'hit':
      case 'kill':
        // It hit a person, not a wall: no bullet hole.
        if (markId) marksRef.current?.remove(markId);
        arHole?.then((id) => id > 0 && arRef.current?.cancelHole(id));
        sfx.hit();
        prox.sendHit(r.id, r.damage);
        setHitMark(true);
        later(() => setHitMark(false), 180);
        if (r.kind === 'kill') {
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setBanner(`ELIMINATED · ${callsign(r.id)}`);
          later(() => setBanner(null), 2500);
        }
        break;
    }
  }

  onFireRef.current = onFire;

  function onPickup(type: PickupType): boolean {
    const next = applyPickup(combatRef.current, type);
    const def = PICKUPS[type];
    if (!next) {
      showToast(`${def.name.toUpperCase()} · ALREADY FULL`, 'dim', 800);
      return false;
    }
    setCombat(next);
    sfx.hit();
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showToast(`${def.name.toUpperCase()} · ${def.short}`, 'amber');
    return true;
  }

  function onGrenade() {
    const before = combatRef.current;
    const [next, ids] = throwGrenade(before, prox.players, Date.now());
    if (next === before) return;
    setCombat(next);
    sfx.shot('scatter');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
    // One hit at a time over Bluetooth, spaced so each victim hears theirs.
    ids.forEach((id, i) => later(() => prox.sendHit(id, 50), i * 700));
    const killed = next.kills - before.kills;
    if (killed > 0) {
      setBanner(`GRENADE · ${killed} ELIMINATED`);
      later(() => setBanner(null), 2500);
    } else showToast(ids.length ? `GRENADE · HIT ${ids.length}` : 'GRENADE · NOBODY WITHIN 5 m', ids.length ? 'amber' : 'dim');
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
        <Text style={s.permBody}>The game shows what's in front of you through the camera and checks for a person in the crosshair when you fire. Photos stay on the phone and are deleted straight away.</Text>
        <Pressable style={s.permBtn} onPress={() => (perm.canAskAgain ? requestPerm() : Linking.openSettings())}>
          <Text style={s.permBtnText}>{perm.canAskAgain ? 'ALLOW CAMERA' : 'OPEN SETTINGS'}</Text>
        </Pressable>
      </View>
    );
  }

  const lock = check.kind === 'clear' ? check.target : null;
  const lockHp = lock ? (combat.targetHp[lock.id] ?? 100) : 100;
  const pips = Array.from({ length: gun.mag }, (_, i) => i < combat.ammo);
  const respawnIn = Math.max(0, Math.ceil((combat.downUntil - now) / 1000));
  const hpColor = combat.hp > 50 ? C.amber : combat.hp > 25 ? '#FF9A4D' : C.enemy;

  return (
    <View style={s.black}>
      {arState === 'on' ? (
        <ArLayer
          zoom={zoom}
          pickups={!down}
          apiRef={arRef}
          onPickup={onPickup}
          onError={(m) => {
            setArState('off');
            showToast(`AR OFF · ${m}`, 'dim', 2500);
          }}
        />
      ) : arState === 'checking' ? null : (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {/* Without pictureSize, preview and photos run at the sensor's full resolution (up to 50 MP), which froze the preview after a shot. */}
        <CameraView ref={cameraRef} style={[StyleSheet.absoluteFill, { transform: [{ scale: zoom }] }]} facing="back" animateShutter={false} pictureSize={Platform.OS === 'android' ? '1920x1440' : undefined} />
        </View>
      )}
      <View style={[s.vignette, aiming && s.vignetteAim]} pointerEvents="none" />
      {arState !== 'on' && <BulletMarks W={W} H={H} zoom={zoom} apiRef={marksRef} />}
      {hurt && <View style={s.hurt} pointerEvents="none" />}

      {/* top bar */}
      <View style={[s.panel, s.health]}>
        <Text style={s.label}>HEALTH</Text>
        <View style={s.hpRow}>
          <View style={s.hpTrack}>
            <View style={[s.hpFill, { width: `${combat.hp}%`, backgroundColor: hpColor }]} />
          </View>
          <Text style={s.hpNum}>{combat.hp}</Text>
        </View>
      </View>

      {combat.armor > 0 && (
        <View style={[s.armorBar, { width: (160 - 16) * (combat.armor / 100) }]} pointerEvents="none" />
      )}
      {arState === 'install' && (
        <Pressable style={[s.panel, s.arChip, { left: cx - 95 }]} onPress={() => requestArInstall()} accessibilityLabel="Install Google Play Services for AR">
          <Text style={[s.label, { color: C.amber }]}>TAP TO TURN ON AR PICKUPS</Text>
        </Pressable>
      )}
      <View style={s.radar} pointerEvents="none">
        <ProximityRadar players={prox.players} lockedId={lock?.id ?? null} size={96} />
      </View>

      <Pressable style={[s.panel, s.btChip, { left: cx - 95 }]} onPress={prox.error ? prox.start : onOpenBench} accessibilityLabel="Bluetooth status, open test bench">
        <Text style={[s.label, { color: prox.error ? C.red : prox.running ? C.cyan : C.dim }]} numberOfLines={1}>
          {prox.error ? 'BLUETOOTH ERROR · TAP' : prox.running ? `BLUETOOTH · ${prox.players.length} NEARBY` : 'BLUETOOTH STARTING…'}
        </Text>
        <Text style={[s.practice, detectorOff ? { color: C.red } : null]} numberOfLines={1}>
          {detectorOff ? 'CAMERA CHECK OFF' : `${prox.room ? `ROOM ${prox.room}` : 'NEARBY'} · ${prox.match ? clock(prox.match.endsAt - now) : 'WARM-UP'}`}
        </Text>
      </Pressable>

      <Pressable style={[s.panel, s.leave]} onPress={onLeave} accessibilityLabel="Leave to the lobby">
        <Text style={s.leaveText}>✕</Text>
      </Pressable>
      <View style={[s.panel, s.kills]}>
        <Text style={s.label}>K</Text>
        <Text style={s.killNum}>{combat.kills}</Text>
        <Text style={s.label}>D</Text>
        <Text style={s.killNum}>{combat.deaths}</Text>
      </View>

      <View style={s.feed} pointerEvents="none">
        {combat.feed.map((f) => (
          <Text key={f.id} style={s.feedItem}>
            {f.text}
          </Text>
        ))}
      </View>

      {/* lock tag */}
      {lock && !down && (
        <View style={[s.panel, s.lockTag, { left: cx + 46, top: cy - 44 }]} pointerEvents="none">
          <Text style={s.lockName}>{callsign(lock.id)} · IN RANGE</Text>
          <View style={s.lockTrack}>
            <View style={[s.lockFill, { width: `${lockHp}%` }]} />
          </View>
          <Text style={s.lockMeta}>BT {lock.metres.toFixed(1)} m</Text>
        </View>
      )}
      {check.kind === 'ambiguous' && !down && (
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
          <Line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={lock ? C.enemy : C.amber} strokeWidth={aiming ? 1.5 : 2.5} />
        ))}
        <Circle cx={32} cy={32} r={aiming ? 2 : 3} fill={C.enemy} />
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
            { translateX: sway.x },
            { translateY: Animated.add(sway.y, Animated.add(recoil.interpolate({ inputRange: [0, 1], outputRange: [0, 16] }), dip.interpolate({ inputRange: [0, 1], outputRange: [0, 46 * k] }))) },
            { rotate: Animated.add(swayRot, Animated.add(recoil.interpolate({ inputRange: [0, 1], outputRange: [0, -2] }), dip.interpolate({ inputRange: [0, 1], outputRange: [0, 14] }))).interpolate({ inputRange: [-90, 90], outputRange: ['-90deg', '90deg'] }) },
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
        <View
          style={[s.toast, { left: cx - 150, top: cy + 44 }, toast.tone === 'red' ? s.toastRed : toast.tone === 'dim' ? s.toastDim : null]}
          pointerEvents="none"
        >
          <Text style={[s.toastText, toast.tone !== 'amber' && { color: C.text }]}>{toast.text}</Text>
        </View>
      )}

      {/* left edge: ammo, minimal and vertical */}
      <View style={s.ammo}>
        <Text style={[s.ammoNum, combat.ammo <= Math.ceil(gun.mag / 4) && { color: C.red }]} accessibilityLabel={`${combat.ammo} of ${gun.mag} rounds`}>
          {combat.ammo}
        </Text>
        <View style={s.pips}>
          {pips.map((full, i) => (
            <View key={i} style={[s.pip, { height: Math.max(4, Math.min(12, 96 / gun.mag)), backgroundColor: full ? C.amber : 'rgba(242,245,243,0.2)' }]} />
          ))}
        </View>
        <Pressable style={s.iconBtn} onPress={onReload} accessibilityLabel={reloading ? 'Reloading' : 'Reload'}>
          <Text style={[s.iconText, reloading && { color: C.amber }]}>↻</Text>
        </Pressable>
        <Pressable style={s.iconBtn} onPress={() => setCombat(swapGun(combatRef.current, Date.now()))} accessibilityLabel={`Swap gun, now ${gun.name}`}>
          <Text style={s.iconText}>⇄</Text>
        </Pressable>
        <Text style={[s.gunTag, { color: RARITY_COLOR[skin.rarity] }]} numberOfLines={1}>
          {gun.name.toUpperCase()}
        </Text>
      </View>

      {combat.grenades > 0 && !down && (
        <Pressable style={s.grenade} onPress={onGrenade} accessibilityLabel={`Throw grenade, ${combat.grenades} left`}>
          <Text style={s.grenadeText}>GRENADE</Text>
          <Text style={s.grenadeNum}>×{combat.grenades}</Text>
        </Pressable>
      )}

      {/* left thumb: hold to aim */}
      <GestureDetector gesture={aimGesture}>
        <View
          accessible
          accessibilityRole="button"
          accessibilityState={{ selected: aiming }}
          accessibilityLabel="Aim: hold to zoom 1.5 times"
          onAccessibilityTap={() => setAiming((a) => !a)}
          style={[s.aim, aiming && s.aimOn]}
        >
          <Text style={[s.aimText, aiming && { color: C.onAmber }]}>{aiming ? '1.5×' : 'AIM'}</Text>
          <Text style={[s.aimHint, aiming && { color: C.onAmber }]}>HOLD</Text>
        </View>
      </GestureDetector>

      {/* right thumb: fire */}
      <GestureDetector gesture={fireGesture}>
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel="Fire"
          onAccessibilityTap={onFire}
          style={[s.fire, (reloading || combat.ammo === 0) && s.fireOff, firing && s.firePressed]}
        >
          <Text style={s.fireText}>FIRE</Text>
        </View>
      </GestureDetector>

      {/* knocked down */}
      {down && (
        <View style={s.downCover}>
          <Text style={s.downKicker}>YOU'RE DOWN</Text>
          <Text style={s.downTitle}>Tagged by {combat.lastHitBy ?? 'someone'}</Text>
          <Text style={s.downCount}>{respawnIn}</Text>
          <Text style={s.downSub}>SEC TO RESPAWN · hide while you wait</Text>
          <View style={s.downTrack}>
            <View style={[s.downFill, { width: `${100 - (respawnIn * 1000 * 100) / RESPAWN_MS}%` }]} />
          </View>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  black: { flex: 1, backgroundColor: '#050807', overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  vignette: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderWidth: 40, borderColor: 'rgba(0,0,0,0.25)' },
  vignetteAim: { borderWidth: 70, borderColor: 'rgba(0,0,0,0.45)' },
  hurt: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderWidth: 26, borderColor: 'rgba(255,40,30,0.55)', backgroundColor: 'rgba(255,40,30,0.12)' },
  permTitle: { color: C.text, fontSize: 24, fontWeight: '800' },
  permBody: { color: C.dim, fontSize: 15, textAlign: 'center', maxWidth: 460 },
  permBtn: { minHeight: 52, paddingHorizontal: 24, borderRadius: 10, backgroundColor: C.amber, justifyContent: 'center' },
  permBtnText: { color: C.onAmber, fontWeight: '900', letterSpacing: 2 },
  panel: { position: 'absolute', backgroundColor: C.glass, borderWidth: 1, borderColor: C.line, borderRadius: 6 },
  label: { color: C.dim, fontSize: 11, letterSpacing: 1.5, fontWeight: '700' },
  health: { top: 12, left: 16, width: 160, padding: 8, gap: 6 },
  hpRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hpTrack: { flex: 1, height: 8, borderRadius: 2, backgroundColor: 'rgba(242,245,243,0.15)', overflow: 'hidden' },
  hpFill: { height: 8 },
  hpNum: { color: C.text, fontWeight: '700', fontSize: 13, minWidth: 28, textAlign: 'right' },
  radar: { position: 'absolute', top: 70, left: 16 },
  armorBar: { position: 'absolute', top: 54, left: 24, height: 3, borderRadius: 2, backgroundColor: C.cyan },
  arChip: { top: 62, width: 190, paddingVertical: 8, alignItems: 'center' },
  grenade: { position: 'absolute', left: 84, bottom: 124, width: 84, height: 44, borderRadius: 22, borderWidth: 1, borderColor: C.red, backgroundColor: 'rgba(5,8,7,0.55)', alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 4 },
  grenadeText: { color: C.red, fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  grenadeNum: { color: C.text, fontSize: 13, fontWeight: '800' },
  btChip: { top: 12, width: 190, paddingVertical: 6, alignItems: 'center', gap: 2, minHeight: 44, justifyContent: 'center' },
  practice: { color: C.amber, fontWeight: '800', fontSize: 13, letterSpacing: 1.5 },
  leave: { top: 12, right: 16, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  leaveText: { color: C.text, fontSize: 18, fontWeight: '800' },
  kills: { top: 12, right: 68, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  killNum: { color: C.text, fontWeight: '800', fontSize: 16, marginRight: 4 },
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
  toast: { position: 'absolute', width: 300, paddingVertical: 8, borderRadius: 6, backgroundColor: 'rgba(255,176,32,0.92)', alignItems: 'center' },
  toastRed: { backgroundColor: 'rgba(200,30,20,0.9)' },
  toastDim: { backgroundColor: 'rgba(5,8,7,0.8)' },
  toastText: { color: C.onAmber, fontWeight: '800', fontSize: 13, letterSpacing: 1 },
  ammo: { position: 'absolute', left: 12, bottom: 14, width: 52, alignItems: 'center', gap: 6, paddingVertical: 8, borderRadius: 26, backgroundColor: 'rgba(5,8,7,0.45)' },
  ammoNum: { color: C.text, fontWeight: '800', fontSize: 15 },
  pips: { flexDirection: 'column-reverse', gap: 2, alignItems: 'center' },
  pip: { width: 14, borderRadius: 1 },
  iconBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: 'rgba(242,245,243,0.35)', alignItems: 'center', justifyContent: 'center' },
  iconText: { color: C.text, fontSize: 20, fontWeight: '700' },
  gunTag: { fontSize: 8, fontWeight: '800', letterSpacing: 1 },
  aim: {
    position: 'absolute',
    left: 84,
    bottom: 28,
    width: 84,
    height: 84,
    borderRadius: 42,
    borderWidth: 2,
    borderColor: C.amber,
    backgroundColor: C.glass,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aimOn: { backgroundColor: C.amber },
  aimText: { color: C.amber, fontWeight: '900', fontSize: 17, letterSpacing: 1.5 },
  aimHint: { color: C.dim, fontWeight: '700', fontSize: 9, letterSpacing: 1.5 },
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
  downCover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(42,13,10,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  downKicker: { color: '#FF8A7D', fontWeight: '800', fontSize: 13, letterSpacing: 3 },
  downTitle: { color: C.text, fontWeight: '900', fontSize: 34 },
  downCount: { color: C.text, fontWeight: '900', fontSize: 64, lineHeight: 70 },
  downSub: { color: '#E8D7D4', fontSize: 13, letterSpacing: 1 },
  downTrack: { width: 260, height: 6, borderRadius: 3, backgroundColor: 'rgba(242,245,243,0.16)', overflow: 'hidden', marginTop: 6 },
  downFill: { height: 6, backgroundColor: C.amber },
});
