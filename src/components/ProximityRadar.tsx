import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Text as SvgText } from 'react-native-svg';
import { callsign, type NearbyPlayer } from '../proximity';
import { C } from '../theme';

const RINGS_M = [2, 4, 8];
const MAX_M = 10;

// Spread players around the circle by a fixed angle per player so dots don't
// jump around. The angle means nothing: Bluetooth gives distance, not direction.
function angleFor(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return ((h % 360) * Math.PI) / 180;
}

/** Distance-only radar: me in the middle, each nearby player at their estimated distance. */
export function ProximityRadar({ players, lockedId, size = 112 }: { players: NearbyPlayer[]; lockedId: string | null; size?: number }) {
  const r = size / 2;
  const toPx = (m: number) => (Math.min(m, MAX_M) / MAX_M) * (r - 6);
  return (
    <View style={s.wrap} accessibilityLabel={`Radar: ${players.length} players nearby`}>
      <Svg width={size} height={size}>
        <Circle cx={r} cy={r} r={r - 1} fill="rgba(5,8,7,0.72)" stroke="rgba(242,245,243,0.18)" />
        {RINGS_M.map((m) => (
          <Circle key={m} cx={r} cy={r} r={toPx(m)} fill="none" stroke={m === 4 ? 'rgba(255,77,61,0.45)' : 'rgba(242,245,243,0.14)'} strokeDasharray={m === 4 ? '3,3' : undefined} />
        ))}
        {players.map((p) => {
          const a = angleFor(p.id);
          const d = toPx(p.metres);
          const x = r + Math.cos(a) * d;
          const y = r + Math.sin(a) * d;
          const locked = p.id === lockedId;
          return (
            <Circle key={p.id} cx={x} cy={y} r={locked ? 5 : 4} fill={locked ? C.enemy : '#FF9A8F'} stroke={locked ? '#FFFFFF' : 'none'} strokeWidth={1.5} />
          );
        })}
        <Circle cx={r} cy={r} r={4} fill={C.amber} />
        <SvgText x={r} y={r + toPx(4) + 10} fill="rgba(255,138,125,0.9)" fontSize={8} textAnchor="middle">
          4 m
        </SvgText>
      </Svg>
      <Text style={s.caption}>
        {players.length === 0 ? 'No one nearby' : players.slice(0, 2).map((p) => `${callsign(p.id)} ${p.metres.toFixed(1)} m`).join(' · ')}
      </Text>
      <Text style={s.note}>distance only</Text>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { alignItems: 'center', gap: 2 },
  caption: { color: '#D5DDD8', fontSize: 11, fontWeight: '600', backgroundColor: 'rgba(5,8,7,0.6)', paddingHorizontal: 6, borderRadius: 3, overflow: 'hidden' },
  note: { color: C.dim, fontSize: 9, letterSpacing: 0.5 },
});
