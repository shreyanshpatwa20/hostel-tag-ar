import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import type { GunId } from './game/guns';

// Game sounds, made by scripts/make-sounds.py. Each sound has a few players
// so fast shots can overlap instead of cutting each other off.

const FILES = {
  'shot-rifle': require('../assets/sfx/shot-rifle.wav'),
  'shot-scatter': require('../assets/sfx/shot-scatter.wav'),
  'shot-marksman': require('../assets/sfx/shot-marksman.wav'),
  'reload-rifle': require('../assets/sfx/reload-rifle.wav'),
  'reload-scatter': require('../assets/sfx/reload-scatter.wav'),
  'reload-marksman': require('../assets/sfx/reload-marksman.wav'),
  empty: require('../assets/sfx/empty.wav'),
  hit: require('../assets/sfx/hit.wav'),
} as const;

type Name = keyof typeof FILES;
const VOICES: Partial<Record<Name, number>> = { 'shot-rifle': 4, 'shot-scatter': 2, 'shot-marksman': 2, empty: 2, hit: 2 };

const pools = new Map<Name, { players: AudioPlayer[]; next: number }>();
let ready = false;

export function loadSounds() {
  if (ready) return;
  ready = true;
  setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' }).catch(() => {});
  (Object.keys(FILES) as Name[]).forEach((name) => {
    const players = Array.from({ length: VOICES[name] ?? 1 }, () => createAudioPlayer(FILES[name]));
    pools.set(name, { players, next: 0 });
  });
}

function play(name: Name) {
  const pool = pools.get(name);
  if (!pool) return;
  const p = pool.players[pool.next];
  pool.next = (pool.next + 1) % pool.players.length;
  try {
    p.seekTo(0).catch(() => {});
    p.play();
  } catch {
    // sound is a nice-to-have; never let it break the game
  }
}

function stop(name: Name) {
  pools.get(name)?.players.forEach((p) => {
    try {
      p.pause();
    } catch {}
  });
}

export const sfx = {
  shot: (gun: GunId) => play(`shot-${gun}`),
  reload: (gun: GunId) => play(`reload-${gun}`),
  stopReloads: () => (['rifle', 'scatter', 'marksman'] as const).forEach((g) => stop(`reload-${g}`)),
  empty: () => play('empty'),
  hit: () => play('hit'),
};
