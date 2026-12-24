import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { ArSceneView, type ArFrameInfo, type ArViewHandle } from '../../modules/ar-view';
import { PICKUPS, pickupType, type PickupType } from '../game/combat';
import { C } from '../theme';

// The AR camera plus everything drawn on top of it: pickups lying on the
// floor and bullet holes pinned to real surfaces. ARCore tracks them; this
// draws icons where they are on screen ~15 times a second.

/** Walk this close (metres) to pick something up. */
const PICK_RANGE_M = 3.5;
/** Shoot a pickup from up to this far away (metres) to take it. */
const SHOOT_PICK_RANGE_M = 8;

/** On-screen icon size for a pickup this far away. */
const iconSize = (d: number, zoom: number) => Math.max(34, Math.min(76, 90 / Math.max(0.6, d))) * zoom;
const HOLE_LIFE_MS = 15000;

export type ArApi = {
  detectPerson(x: number, y: number): Promise<boolean | null>;
  /** Leave a bullet hole where the crosshair points; returns an id to cancel it, or -1. */
  shoot(x: number, y: number): Promise<number>;
  cancelHole(id: number): void;
  /** The pickup under this screen point, if one is close enough to shoot. */
  pickupAt(x: number, y: number): { id: number; type: PickupType } | null;
  remove(id: number): void;
};

export function ArLayer({
  zoom,
  pickups,
  apiRef,
  onPickup,
  onError,
}: {
  zoom: number;
  pickups: boolean;
  apiRef: { current: ArApi | null };
  /** Try to take a pickup; return false if it would do nothing (e.g. already full). */
  onPickup: (type: PickupType) => boolean;
  onError: (message: string) => void;
}) {
  const ar = useRef<ArViewHandle>(null);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const [info, setInfo] = useState<ArFrameInfo | null>(null);
  const holeBorn = useRef(new Map<number, number>());
  const infoRef = useRef<ArFrameInfo | null>(null);
  infoRef.current = info;

  useEffect(() => {
    apiRef.current = {
      detectPerson: (x, y) => ar.current?.detectPerson(x, y) ?? Promise.resolve(null),
      shoot: async (x, y) => {
        const id = (await ar.current?.placeHole(x, y)) ?? -1;
        if (id > 0) {
          holeBorn.current.set(id, Date.now());
          setTimeout(() => {
            holeBorn.current.delete(id);
            ar.current?.remove(id);
          }, HOLE_LIFE_MS);
        }
        return id;
      },
      pickupAt: (x, y) => {
        const z = zoomRef.current;
        let best: { id: number; type: PickupType; d: number } | null = null;
        for (const p of infoRef.current?.pickups ?? []) {
          if (p.d > SHOOT_PICK_RANGE_M) continue;
          const size = iconSize(p.d, z);
          // The icon sits just above its spot on the floor; be generous around it.
          const inX = Math.abs(x - p.x) <= size * 0.75;
          const inY = y >= p.y - size * 1.4 && y <= p.y + size * 0.5;
          if (inX && inY && (!best || p.d < best.d)) best = { id: p.id, type: pickupType(p.id), d: p.d };
        }
        return best && { id: best.id, type: best.type };
      },
      remove: (id) => ar.current?.remove(id),
      cancelHole: (id) => {
        holeBorn.current.delete(id);
        ar.current?.remove(id);
      },
    };
    return () => {
      apiRef.current = null;
    };
  }, [apiRef]);

  if (!ArSceneView) return null;
  const now = Date.now();

  return (
    <>
      <ArSceneView
        ref={ar}
        style={StyleSheet.absoluteFill}
        zoom={zoom}
        pickups={pickups}
        onFrameInfo={(e) => setInfo(e.nativeEvent)}
        onArError={(e) => onError(e.nativeEvent.message)}
      />

      {/* bullet holes on real surfaces */}
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {info?.holes.map((h) => {
          const born = holeBorn.current.get(h.id) ?? now;
          const age = now - born;
          const o = age < HOLE_LIFE_MS - 3000 ? 1 : Math.max(0, (HOLE_LIFE_MS - age) / 3000);
          // Further away = smaller, like a real hole.
          const r = Math.max(2, Math.min(7, 9 / Math.max(0.5, h.d))) * zoom;
          return (
            <Svg key={h.id} width={r * 6} height={r * 6} style={{ position: 'absolute', left: h.x - r * 3, top: h.y - r * 3, opacity: o }}>
              <Circle cx={r * 3} cy={r * 3} r={r * 2.4} fill="#000" opacity={0.16} />
              <Circle cx={r * 3} cy={r * 3} r={r * 1.5} fill="#3A332B" opacity={0.55} />
              {[0.3, 1.5, 2.6, 3.9, 5.1].map((a, i) => (
                <Line key={i} x1={r * 3 + Math.cos(a) * r * 1.2} y1={r * 3 + Math.sin(a) * r * 1.2} x2={r * 3 + Math.cos(a) * r * 2.6} y2={r * 3 + Math.sin(a) * r * 2.6} stroke="#1A1612" strokeWidth={1} />
              ))}
              <Circle cx={r * 3} cy={r * 3} r={r} fill="#0B0907" />
            </Svg>
          );
        })}
      </View>

      {/* pickups on the floor */}
      {info?.pickups.map((p) => {
        const type = pickupType(p.id);
        const def = PICKUPS[type];
        const near = p.d <= PICK_RANGE_M;
        const size = iconSize(p.d, zoom);
        const shootable = p.d <= SHOOT_PICK_RANGE_M;
        return (
          <Pressable
            key={p.id}
            disabled={!near}
            onPress={() => {
              if (onPickup(type)) ar.current?.remove(p.id);
            }}
            accessibilityLabel={`${def.name}, ${p.d.toFixed(1)} metres${near ? ', tap to pick up' : ''}`}
            hitSlop={16}
            style={[s.pickup, { left: p.x - size / 2, top: p.y - size, width: size }]}
          >
            <PickupIcon type={type} size={size} />
            <Text style={[s.pickTag, { borderColor: def.color, color: near ? C.onAmber : def.color, backgroundColor: near ? def.color : 'rgba(5,8,7,0.7)' }]} numberOfLines={1}>
              {near ? `SHOOT OR TAP · ${def.short}` : shootable ? `SHOOT · ${def.short}` : `${def.short} · ${p.d.toFixed(1)} m`}
            </Text>
          </Pressable>
        );
      })}

      {info && !info.tracking && (
        <View style={s.hint} pointerEvents="none">
          <Text style={s.hintText}>{info.reason === 'INSUFFICIENT_LIGHT' ? 'TOO DARK FOR AR' : info.reason === 'EXCESSIVE_MOTION' ? 'MOVE SLOWER' : 'MOVE THE PHONE SLOWLY TO START AR'}</Text>
        </View>
      )}
      {info && info.tracking && !info.ground && pickups && (
        <View style={s.hint} pointerEvents="none">
          <Text style={s.hintText}>POINT AT THE FLOOR TO FIND AMMO AND GEAR</Text>
        </View>
      )}
    </>
  );
}

/** Our own simple icons for each pickup. */
function PickupIcon({ type, size }: { type: PickupType; size: number }) {
  const k = size / 60;
  const col = PICKUPS[type].color;
  return (
    <Svg width={size} height={size * 0.8} viewBox="0 0 60 48">
      {/* shadow on the floor */}
      <Circle cx={30} cy={44} r={18} fill="#000" opacity={0.25} scaleY={0.25} originY={44} />
      {type === 'ammo' && (
        <>
          <Path d="M8 18 L52 18 L52 42 L8 42 Z" fill="#4B5A2A" stroke="#1E2410" strokeWidth={2} />
          <Path d="M8 18 L14 10 L58 10 L52 18 Z" fill="#617236" stroke="#1E2410" strokeWidth={2} />
          <Path d="M52 18 L58 10 L58 34 L52 42 Z" fill="#3A4720" stroke="#1E2410" strokeWidth={2} />
          <Path d="M14 26 L46 26" stroke={col} strokeWidth={4} />
          <Path d="M18 34 L22 34 M26 34 L30 34 M34 34 L38 34" stroke="#E9D9A6" strokeWidth={3} />
        </>
      )}
      {type === 'med' && (
        <>
          <Path d="M10 16 L50 16 L50 42 L10 42 Z" fill="#F2F5F3" stroke="#1B2A22" strokeWidth={2} />
          <Path d="M24 16 L24 11 L36 11 L36 16" fill="none" stroke="#1B2A22" strokeWidth={3} />
          <Path d="M30 21 L30 37 M22 29 L38 29" stroke="#E5383B" strokeWidth={6} />
        </>
      )}
      {type === 'armor' && (
        <>
          <Path d="M12 10 L24 8 L30 12 L36 8 L48 10 L48 30 Q48 40 30 44 Q12 40 12 30 Z" fill="#26424A" stroke="#0F1D21" strokeWidth={2} />
          <Path d="M18 16 L42 16 L42 30 Q42 36 30 39 Q18 36 18 30 Z" fill={col} opacity={0.8} />
        </>
      )}
      {type === 'grenade' && (
        <>
          <Circle cx={30} cy={30} r={13} fill="#3E4A2C" stroke="#1C2212" strokeWidth={2} />
          <Path d="M24 22 L36 22 M22 30 L38 30 M24 38 L36 38" stroke="#2A331D" strokeWidth={2} />
          <Path d="M26 17 L34 17 L34 12 L26 12 Z" fill="#9AA29A" stroke="#1C2212" strokeWidth={1.5} />
          <Path d="M34 13 Q44 12 42 22" fill="none" stroke="#C9CFC9" strokeWidth={2} />
          <Circle cx={22} cy={12} r={4} fill="none" stroke={col} strokeWidth={2} />
        </>
      )}
    </Svg>
  );
}

const s = StyleSheet.create({
  pickup: { position: 'absolute', alignItems: 'center' },
  pickTag: { fontSize: 10, fontWeight: '900', letterSpacing: 1, paddingHorizontal: 6, paddingVertical: 3, borderRadius: 4, borderWidth: 1, overflow: 'hidden', marginTop: 2 },
  hint: { position: 'absolute', bottom: 150, left: 0, right: 0, alignItems: 'center' },
  hintText: { color: C.text, fontSize: 12, fontWeight: '800', letterSpacing: 1.5, backgroundColor: 'rgba(5,8,7,0.6)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 4, overflow: 'hidden' },
});
