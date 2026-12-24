import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MATCH_LENGTHS_MIN, clock, makeRoomCode } from '../game/match';
import { callsign } from '../proximity';
import { C } from '../theme';
import type { Proximity } from '../useProximity';

// Home: pick how to play. Lobby: wait for players and start a timed match.
// Results: the table after a match. Everything runs over Bluetooth.

export function HomeScreen({ prox, onReady }: { prox: Proximity; onReady: () => void }) {
  const [joining, setJoining] = useState(false);
  const [code, setCode] = useState('');

  const go = (room: number) => {
    prox.setRoom(room);
    onReady();
  };

  if (joining) {
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'JOIN'];
    return (
      <SafeAreaView style={s.root} edges={['left', 'right']}>
        <View style={s.col}>
          <Text style={s.kicker}>JOIN A ROOM</Text>
          <Text style={s.title}>Enter the 4-digit code</Text>
          <Text style={s.code}>{code.padEnd(4, '·')}</Text>
          <Pressable style={[s.btn, s.ghost]} onPress={() => setJoining(false)}>
            <Text style={s.btnText}>‹ BACK</Text>
          </Pressable>
        </View>
        <View style={s.pad}>
          {keys.map((k) => {
            const isJoin = k === 'JOIN';
            const disabled = isJoin && code.length !== 4;
            return (
              <Pressable
                key={k}
                disabled={disabled}
                style={[s.key, isJoin && s.keyJoin, disabled && { opacity: 0.4 }]}
                onPress={() => {
                  if (k === '⌫') setCode((c) => c.slice(0, -1));
                  else if (isJoin) go(parseInt(code, 10));
                  else setCode((c) => (c.length < 4 ? c + k : c));
                }}
                accessibilityLabel={k === '⌫' ? 'Delete' : k}
              >
                <Text style={[s.keyText, isJoin && { color: C.onAmber, fontSize: 15 }]}>{k}</Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.root} edges={['left', 'right']}>
      <View style={s.col}>
        <Text style={s.brand}>HOSTEL TAG</Text>
        <Text style={s.sub}>Pick how you want to play. Everything runs over Bluetooth: no internet needed.</Text>
        {prox.error && <Text style={s.error}>{prox.error}</Text>}
        <Text style={s.small}>On Android, AR pickups use Google Play Services for AR (ARCore), which is provided by Google LLC and governed by the Google Privacy Policy.</Text>
      </View>
      <View style={s.cards}>
        <Pressable style={s.card} onPress={() => go(0)} accessibilityLabel="Play with everyone nearby">
          <Text style={s.cardIcon}>◎</Text>
          <Text style={s.cardTitle}>PLAY NEARBY</Text>
          <Text style={s.cardBody}>Everyone around you who picked Nearby is in the same game.</Text>
        </Pressable>
        <View style={s.card}>
          <Text style={s.cardIcon}>▣</Text>
          <Text style={s.cardTitle}>PLAY IN A ROOM</Text>
          <Text style={s.cardBody}>Only people with your room code can see or hit you.</Text>
          <View style={s.row}>
            <Pressable style={[s.btn, s.amber, s.flex]} onPress={() => go(makeRoomCode())}>
              <Text style={[s.btnText, { color: C.onAmber }]}>CREATE</Text>
            </Pressable>
            <Pressable
              style={[s.btn, s.ghost, s.flex]}
              onPress={() => {
                setCode('');
                setJoining(true);
              }}
            >
              <Text style={s.btnText}>JOIN</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

export function LobbyScreen({ prox, onPlay, onBack }: { prox: Proximity; onPlay: () => void; onBack: () => void }) {
  const [minutes, setMinutes] = useState<number>(5);
  const players = prox.players;
  const live = prox.match;

  return (
    <SafeAreaView style={s.root} edges={['left', 'right']}>
      <View style={s.col}>
        <Pressable style={[s.btn, s.ghost, { alignSelf: 'flex-start' }]} onPress={onBack}>
          <Text style={s.btnText}>‹ CHANGE MODE</Text>
        </Pressable>
        <Text style={s.kicker}>{prox.room ? 'ROOM' : 'NEARBY GAME'}</Text>
        {prox.room ? <Text style={s.code}>{prox.room}</Text> : <Text style={s.title}>Everyone close by</Text>}
        <Text style={s.sub}>{prox.room ? 'Friends tap Join and enter this code.' : 'Friends tap Play Nearby on their phones.'}</Text>
        {prox.error && <Text style={s.error}>{prox.error}</Text>}

        {live ? (
          <Pressable style={[s.btn, s.amber]} onPress={onPlay}>
            <Text style={[s.btnText, { color: C.onAmber }]}>MATCH ON · {clock(live.endsAt - Date.now())} LEFT · REJOIN</Text>
          </Pressable>
        ) : (
          <>
            <View style={s.row}>
              {MATCH_LENGTHS_MIN.map((m) => (
                <Pressable key={m} style={[s.btn, s.flex, m === minutes ? s.selected : s.ghost]} onPress={() => setMinutes(m)}>
                  <Text style={[s.btnText, m === minutes && { color: C.onAmber }]}>{m} MIN</Text>
                </Pressable>
              ))}
            </View>
            <Pressable style={[s.btn, s.amber]} onPress={() => prox.startMatch(minutes)}>
              <Text style={[s.btnText, { color: C.onAmber }]}>START {minutes}-MINUTE MATCH FOR EVERYONE</Text>
            </Pressable>
            <Pressable style={[s.btn, s.ghost]} onPress={onPlay}>
              <Text style={s.btnText}>WARM UP (no timer, no score)</Text>
            </Pressable>
          </>
        )}
      </View>

      <View style={[s.col, s.panel]}>
        <Text style={s.kicker}>IN THIS {prox.room ? 'ROOM' : 'GAME'} · {players.length + 1}</Text>
        <ScrollView contentContainerStyle={{ gap: 6 }}>
          <Text style={s.player}>You</Text>
          {players.map((p) => (
            <Text key={p.id} style={s.player}>
              {callsign(p.id)} <Text style={{ color: C.dim }}>· ~{p.metres < 10 ? p.metres.toFixed(1) : Math.round(p.metres)} m</Text>
            </Text>
          ))}
          {!players.length && <Text style={s.sub}>Nobody heard yet. Players show up here when their phone is within Bluetooth range (about 10–30 m indoors).</Text>}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

export function ResultsScreen({ prox, onDone }: { prox: Proximity; onDone: () => void }) {
  const r = prox.result;
  if (!r) return null;
  const rows = [{ id: 'me', name: 'You', kills: r.myKills }, ...r.others.map((o) => ({ id: o.id, name: callsign(o.id), kills: o.kills }))].sort((a, b) => b.kills - a.kills);
  const myRank = rows.findIndex((x) => x.id === 'me') + 1;
  return (
    <SafeAreaView style={s.root} edges={['left', 'right']}>
      <View style={s.col}>
        <Text style={s.kicker}>MATCH OVER</Text>
        <Text style={s.brand}>{myRank === 1 ? 'YOU WON' : `#${myRank} OF ${rows.length}`}</Text>
        <Text style={s.sub}>
          {r.myKills} kills · {r.myDeaths} deaths
        </Text>
        <Pressable
          style={[s.btn, s.amber]}
          onPress={() => {
            prox.clearResult();
            onDone();
          }}
        >
          <Text style={[s.btnText, { color: C.onAmber }]}>BACK TO LOBBY</Text>
        </Pressable>
      </View>
      <View style={[s.col, s.panel]}>
        <Text style={s.kicker}>KILLS</Text>
        <ScrollView contentContainerStyle={{ gap: 6 }}>
          {rows.map((x, i) => (
            <View key={x.id} style={[s.rowLine, x.id === 'me' && { backgroundColor: 'rgba(255,176,32,0.15)' }]}>
              <Text style={s.player}>
                {i + 1}. {x.name}
              </Text>
              <Text style={s.player}>{x.kills}</Text>
            </View>
          ))}
        </ScrollView>
        <Text style={s.small}>Scores come from each phone's last Bluetooth broadcast, so a player who walked out of range may show a slightly older count.</Text>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.ground, flexDirection: 'row', padding: 18, gap: 18 },
  col: { flex: 1, gap: 10, justifyContent: 'center' },
  panel: { backgroundColor: C.panel, borderRadius: 10, borderWidth: 1, borderColor: C.line, padding: 14, justifyContent: 'flex-start' },
  brand: { color: C.amber, fontSize: 34, fontWeight: '900', letterSpacing: 3 },
  kicker: { color: C.dim, fontSize: 12, fontWeight: '800', letterSpacing: 2 },
  title: { color: C.text, fontSize: 22, fontWeight: '800' },
  sub: { color: C.dim, fontSize: 13 },
  small: { color: C.dim, fontSize: 11 },
  error: { color: C.red, fontSize: 13 },
  code: { color: C.text, fontSize: 44, fontWeight: '900', letterSpacing: 10 },
  cards: { flex: 1.4, flexDirection: 'row', gap: 14, alignItems: 'stretch', paddingVertical: 20 },
  card: { flex: 1, backgroundColor: C.panel, borderRadius: 12, borderWidth: 1, borderColor: C.line, padding: 16, gap: 8, justifyContent: 'center' },
  cardIcon: { color: C.amber, fontSize: 30 },
  cardTitle: { color: C.text, fontSize: 18, fontWeight: '900', letterSpacing: 1.5 },
  cardBody: { color: C.dim, fontSize: 13 },
  row: { flexDirection: 'row', gap: 8 },
  rowLine: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4 },
  flex: { flex: 1 },
  btn: { minHeight: 46, borderRadius: 8, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  ghost: { borderWidth: 1, borderColor: 'rgba(242,245,243,0.35)' },
  amber: { backgroundColor: C.amber },
  selected: { backgroundColor: C.amber },
  btnText: { color: C.text, fontWeight: '800', fontSize: 13, letterSpacing: 1.2 },
  player: { color: C.text, fontSize: 15, fontWeight: '700' },
  pad: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignContent: 'center' },
  key: { width: '30%', height: 52, borderRadius: 8, backgroundColor: C.panel, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  keyJoin: { backgroundColor: C.amber },
  keyText: { color: C.text, fontSize: 22, fontWeight: '800' },
});
