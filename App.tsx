import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { makePlayerId } from './src/proximity';
import { BenchScreen } from './src/screens/BenchScreen';
import { CombatScreen } from './src/screens/CombatScreen';
import { useProximity } from './src/useProximity';

export default function App() {
  const [myId] = useState(() => makePlayerId());
  const [screen, setScreen] = useState<'combat' | 'bench'>('combat');
  // Bluetooth keeps running while switching screens.
  const prox = useProximity(myId);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar hidden />
        {screen === 'combat' ? (
          <CombatScreen prox={prox} onOpenBench={() => setScreen('bench')} />
        ) : (
          <BenchScreen myId={myId} prox={prox} onBack={() => setScreen('combat')} />
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
