import Svg, { Circle, Polygon, Rect } from 'react-native-svg';
import type { GunId, Skin } from '../game/guns';

const DARK = '#15191A';
const HAND = '#3A2E26';

/** First-person gun drawing, 240×160. The muzzle is at x=140. */
export function GunArt({ gun, skin, scale = 1 }: { gun: GunId; skin: Skin; scale?: number }) {
  return (
    <Svg width={240 * scale} height={160 * scale} viewBox="0 0 240 160">
      {gun === 'rifle' && (
        <>
          <Polygon points="128,62 152,62 146,8 134,8" fill={DARK} />
          <Polygon points="131,30 149,30 148,22 132,22" fill={skin.accent} />
        </>
      )}
      {gun === 'scatter' && (
        <>
          <Polygon points="116,62 138,62 136,22 120,22" fill={DARK} />
          <Polygon points="142,62 164,62 160,22 144,22" fill={DARK} />
          <Rect x={114} y={40} width={52} height={8} fill={skin.accent} />
        </>
      )}
      {gun === 'marksman' && (
        <>
          <Polygon points="134,62 146,62 143,0 137,0" fill={DARK} />
          <Rect x={118} y={28} width={44} height={24} rx={5} fill={DARK} />
          <Circle cx={140} cy={40} r={8} fill={skin.accent} opacity={0.75} />
        </>
      )}
      <Polygon points="86,124 194,124 172,58 108,58" fill={skin.base} />
      <Polygon points="100,108 180,108 176,96 104,96" fill={skin.accent} />
      <Polygon points="108,58 172,58 168,50 112,50" fill={DARK} />
      <Circle cx={140} cy={54} r={2.5} fill="#FF4D3D" />
      <Polygon points="112,124 140,124 134,160 108,160" fill={DARK} />
      <Polygon points="152,124 204,124 214,160 166,160" fill={skin.base} />
      <Polygon points="160,132 222,128 240,160 170,160" fill={HAND} />
      <Polygon points="72,118 112,112 104,160 50,160" fill={HAND} />
    </Svg>
  );
}
