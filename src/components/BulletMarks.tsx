import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import Svg, { Circle, Line } from 'react-native-svg';
import { toScreen, toWorld, type WorldPoint } from '../game/motion';
import { listenMotion, motion } from '../motionSensor';

// Bullet holes left where you shot. Each is pinned to a direction in the
// world using the gyroscope, so it stays on the wall as you turn and tilt.
// It does not know about walking, so it slides if you move; it fades out
// after a few seconds before that matters much.
//
// Each hole is a small picture drawn once; only its position is updated as
// the phone turns. (Redrawing a full-screen picture every frame starved the
// camera preview.)

const LIFE_MS = 10000;
const FADE_MS = 3000;
const MAX_MARKS = 12;
const R = 4; // hole radius at 1x zoom
const BOX = R * 6; // picture size around the hole

type Mark = { id: number; p: WorldPoint; cracks: number[]; pos: Animated.ValueXY; opacity: Animated.Value };
export type MarksApi = { add: (x: number, y: number) => number; remove: (id: number) => void };

let nextId = 1;

export function BulletMarks({ W, H, zoom, apiRef }: { W: number; H: number; zoom: number; apiRef: { current: MarksApi | null } }) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const marksRef = useRef<Mark[]>([]);
  marksRef.current = marks;
  const view = useRef({ W, H, zoom });
  view.current = { W, H, zoom };

  const place = (m: Mark) => {
    const { x, y } = toScreen(m.p, { ...view.current, yaw: motion.yaw, pitch: motion.pitch });
    m.pos.setValue({ x: x - BOX / 2, y: y - BOX / 2 });
  };

  // Move holes as the phone turns (only when there are holes).
  useEffect(() => {
    if (!marks.length) return;
    return listenMotion(() => marksRef.current.forEach(place));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marks.length > 0]);

  // Re-place after a zoom change.
  useEffect(() => {
    marksRef.current.forEach(place);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, W, H]);

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const remove = (id: number) => setMarks((ms) => ms.filter((k) => k.id !== id));
    apiRef.current = {
      add: (x, y) => {
        const id = nextId++;
        const p = toWorld(x, y, { ...view.current, yaw: motion.yaw, pitch: motion.pitch });
        const m: Mark = {
          id,
          p,
          cracks: Array.from({ length: 5 }, (_, i) => (i / 5) * Math.PI * 2 + Math.random() * 0.9),
          pos: new Animated.ValueXY({ x: x - BOX / 2, y: y - BOX / 2 }),
          opacity: new Animated.Value(1),
        };
        Animated.timing(m.opacity, { toValue: 0, delay: LIFE_MS - FADE_MS, duration: FADE_MS, useNativeDriver: true }).start();
        timers.push(setTimeout(() => remove(id), LIFE_MS));
        setMarks((ms) => [...ms.slice(-(MAX_MARKS - 1)), m]);
        return id;
      },
      remove,
    };
    return () => {
      apiRef.current = null;
      timers.forEach(clearTimeout);
    };
  }, [apiRef]);

  if (!marks.length) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {marks.map((m) => (
        <Animated.View key={m.id} style={[s.mark, { transform: [{ translateX: m.pos.x }, { translateY: m.pos.y }, { scale: zoom }] }]}>
          <Animated.View style={{ opacity: m.opacity }}>
            <Hole cracks={m.cracks} />
          </Animated.View>
        </Animated.View>
      ))}
    </View>
  );
}

function Hole({ cracks }: { cracks: number[] }) {
  const c = BOX / 2;
  return (
    <Svg width={BOX} height={BOX}>
      <Circle cx={c} cy={c} r={R * 2.6} fill="#000" opacity={0.16} />
      <Circle cx={c} cy={c} r={R * 1.5} fill="#3A332B" opacity={0.55} />
      {cracks.map((a, i) => {
        const len = R * (2.2 + (i % 2) * 0.8);
        return <Line key={i} x1={c + Math.cos(a) * R * 1.2} y1={c + Math.sin(a) * R * 1.2} x2={c + Math.cos(a) * len} y2={c + Math.sin(a) * len} stroke="#1A1612" strokeWidth={1} opacity={0.7} />;
      })}
      <Circle cx={c} cy={c} r={R} fill="#0B0907" />
      <Circle cx={c - R * 0.25} cy={c - R * 0.25} r={R * 0.35} fill="#000" />
    </Svg>
  );
}

const s = StyleSheet.create({
  mark: { position: 'absolute', left: 0, top: 0, width: BOX, height: BOX },
});
