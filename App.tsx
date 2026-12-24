import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { makePlayerId } from './src/proximity';
import { BenchScreen } from './src/screens/BenchScreen';
import { CombatScreen } from './src/screens/CombatScreen';
import { HomeScreen, LobbyScreen, ResultsScreen } from './src/screens/LobbyScreens';
import { useProximity } from './src/useProximity';

type Screen = 'home' | 'lobby' | 'combat' | 'bench' | 'results';

export default function App() {
  const [myId] = useState(() => makePlayerId());
  const [screen, setScreen] = useState<Screen>('home');
  // Bluetooth keeps running while switching screens.
  const prox = useProximity(myId);
  const lastMatch = useRef<number | null>(null);

  useEffect(() => {
    prox.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A match just started (by me or heard from a friend): everyone goes in.
  useEffect(() => {
    const id = prox.match?.id ?? null;
    if (id !== null && id !== lastMatch.current && screen !== 'home') setScreen('combat');
    lastMatch.current = id;
  }, [prox.match?.id, screen]);

  // The match ended: show the table.
  useEffect(() => {
    if (prox.result) setScreen('results');
  }, [prox.result]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar hidden />
        {screen === 'home' && <HomeScreen prox={prox} onReady={() => setScreen('lobby')} />}
        {screen === 'lobby' && <LobbyScreen prox={prox} onPlay={() => setScreen('combat')} onBack={() => setScreen('home')} />}
        {screen === 'results' && <ResultsScreen prox={prox} onDone={() => setScreen('lobby')} />}
        {screen === 'combat' && (
          // A new match starts with fresh health, ammo and score.
          <CombatScreen key={prox.match?.id ?? 'warmup'} prox={prox} onOpenBench={() => setScreen('bench')} onLeave={() => setScreen('lobby')} />
        )}
        {screen === 'bench' && <BenchScreen myId={myId} prox={prox} onBack={() => setScreen('combat')} />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
