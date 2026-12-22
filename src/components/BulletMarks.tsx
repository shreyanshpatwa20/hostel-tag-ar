import { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Circle, G, Line } from 'react-native-svg';
import { toScreen, toWorld, type WorldPoint } from '../game/motion';
import { motion, listenMotion } from '../motionSensor';

// Bullet holes left where you shot. Each is pinned to a direction in the
// world using the gyroscope, so it stays on the wall as you turn and tilt.
// It does not know about walking, so it slides if you move; it fades out
// after a few seconds before that matters much.

const LIFE_MS = 10000;
const FADE_MS = 3000;
const MAX_MARKS = 12;

type Mark = { id: number; p: WorldPoint; born: number; cracks: number[] };
export type MarksApi = { add: (x: number, y: number) => number; remove: (id: number) => void };

let nextId = 1;

export function BulletMarks({ W, H, zoom, apiRef }: { W: number; H: number; zoom: number; apiRef: { current: MarksApi | null } }) {
  const [marks, setMarks] = useState<Mark[]>([]);
  const [, setFrame] = useState(0);
  const view = useRef({ W, H, zoom });
  view.current = { W, H, zoom };

  useEffect(() => listenMotion(), []);

  useEffect(() => {
    apiRef.current = {
      add: (x, y) => {
        const id = nextId++;
        const v = view.current;
        const p = toWorld(x, y, { ...v, yaw: motion.yaw, pitch: motion.pitch });
        const cracks = Array.from({ length: 5 }, (_, i) => (i / 5) * Math.PI * 2 + Math.random() * 0.9);
        setMarks((m) => [...m.slice(-(MAX_MARKS - 1)), { id, p, born: Date.now(), cracks }]);
        return id;
      },
      remove: (id) => setMarks((m) => m.filter((k) => k.id !== id)),
    };
    return () => {
      apiRef.current = null;
    };
  }, [apiRef]);

  // Redraw every frame while there are marks; drop old ones.
  useEffect(() => {
    if (!marks.length) return;
    let raf = 0;
    const loop = () => {
      const now = Date.now();
      if (marks.some((m) => now - m.born > LIFE_MS)) {
        setMarks((ms) => ms.filter((m) => now - m.born <= LIFE_MS));
        return;
      }
      setFrame((f) => (f + 1) % 1000000);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [marks]);

  if (!marks.length) return null;
  const now = Date.now();
  const v = { W, H, zoom, yaw: motion.yaw, pitch: motion.pitch };
  const r = 4 * zoom;

  return (
    <Svg width={W} height={H} style={StyleSheet.absoluteFill} pointerEvents="none">
      {marks.map((m) => {
        const { x, y } = toScreen(m.p, v);
        if (x < -20 || x > W + 20 || y < -20 || y > H + 20) return null;
        const age = now - m.born;
        const o = age < LIFE_MS - FADE_MS ? 1 : Math.max(0, (LIFE_MS - age) / FADE_MS);
        return (
          <G key={m.id} opacity={o}>
            <Circle cx={x} cy={y} r={r * 2.6} fill="#000" opacity={0.16} />
            <Circle cx={x} cy={y} r={r * 1.5} fill="#3A332B" opacity={0.55} />
            {m.cracks.map((a, i) => (
              <Line key={i} x1={x + Math.cos(a) * r * 1.2} y1={y + Math.sin(a) * r * 1.2} x2={x + Math.cos(a) * r * (2.2 + (i % 2) * 0.8)} y2={y + Math.sin(a) * r * (2.2 + (i % 2) * 0.8)} stroke="#1A1612" strokeWidth={1} opacity={0.7} />
            ))}
            <Circle cx={x} cy={y} r={r} fill="#0B0907" />
            <Circle cx={x - r * 0.25} cy={y - r * 0.25} r={r * 0.35} fill="#000" />
          </G>
        );
      })}
    </Svg>
  );
}
