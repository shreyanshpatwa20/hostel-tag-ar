import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, ScanMode, State } from 'react-native-ble-plx';
import BleBeacon from '../modules/ble-beacon';
import { HitInbox, beaconUuid, nextSeq, parseBeacon, victimPrefix, type Beacon, type HitEvent, type MatchTag } from './proximity';

let manager: BleManager | null = null;
function ble(): BleManager {
  if (!manager) manager = new BleManager();
  return manager;
}

/** Ask for the Bluetooth permissions both scanning and broadcasting need. */
export async function requestPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true; // iOS asks on first Bluetooth use.
  const api = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10);
  if (api >= 31) {
    const res = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
    ]);
    return Object.values(res).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
  }
  const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

/** Resolves once Bluetooth is on; rejects if it is off or not allowed. */
function waitForPoweredOn(timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      sub.remove();
      reject(new Error('Bluetooth did not turn on. Check that it is enabled.'));
    }, timeoutMs);
    const sub = ble().onStateChange((state) => {
      if (state === State.PoweredOn) {
        clearTimeout(timer);
        sub.remove();
        resolve();
      } else if (state === State.PoweredOff || state === State.Unauthorized || state === State.Unsupported) {
        clearTimeout(timer);
        sub.remove();
        reject(new Error(state === State.PoweredOff ? 'Bluetooth is off' : `Bluetooth is ${state.toLowerCase()}`));
      }
    }, true);
  });
}

export type ProximityLink = {
  stop: () => void;
  /** Tell a nearby player's phone it was hit; it hears this within about half a second. */
  sendHit: (victimId: string, damage: number) => void;
  /** Change what this phone broadcasts: its room, the match it knows, its kills. */
  update: (u: Partial<Pick<Beacon, 'room' | 'match' | 'kills'>>) => void;
};

export type Heard = { playerId: string; rssi: number; match: MatchTag | null; kills: number };

/**
 * Broadcast this player and listen for others in the same room (room 0 =
 * everyone nearby who isn't in a room). `onHeard` fires for every
 * advertisement heard (many times a second); `onHit` fires once per hit
 * another player in my room landed on me.
 */
export async function startProximity(
  myId: string,
  room: number,
  onHeard: (h: Heard) => void,
  onHit: (shooterId: string, damage: number) => void,
  onError: (message: string) => void,
): Promise<ProximityLink> {
  await waitForPoweredOn();
  const me: Beacon = { playerId: myId, room, match: null, kills: 0, hit: null };
  await BleBeacon.startAdvertising(beaconUuid(me));

  const inbox = new HitInbox(myId);
  await ble().startDeviceScan(null, { allowDuplicates: true, scanMode: ScanMode.LowLatency }, (error, device) => {
    if (error) {
      onError(error.message);
      return;
    }
    if (!device || device.rssi == null || !device.serviceUUIDs) return;
    for (const uuid of device.serviceUUIDs) {
      const b = parseBeacon(uuid);
      if (!b || b.playerId === myId || b.room !== me.room) continue;
      onHeard({ playerId: b.playerId, rssi: device.rssi, match: b.match, kills: b.kills });
      const hit = inbox.receive(b.playerId, b.hit);
      if (hit) onHit(b.playerId, hit.damage);
    }
  });

  // Re-advertising is asynchronous; chain the calls so they never overlap.
  let seq = 0;
  let chain: Promise<unknown> = Promise.resolve();
  const readvertise = () => {
    const uuid = beaconUuid(me);
    chain = chain.then(() => BleBeacon.startAdvertising(uuid)).catch((e) => onError(e instanceof Error ? e.message : String(e)));
  };
  const sendHit = (victimId: string, damage: number) => {
    seq = nextSeq(seq);
    const hit: HitEvent = { victimPrefix: victimPrefix(victimId), seq, damage };
    me.hit = hit;
    readvertise();
  };
  const update: ProximityLink['update'] = (u) => {
    const next = { ...me, ...u };
    if (next.room === me.room && next.kills === me.kills && next.match?.id === me.match?.id && next.match?.endMod === me.match?.endMod) return;
    Object.assign(me, u);
    readvertise();
  };

  return {
    sendHit,
    update,
    stop: () => {
      ble().stopDeviceScan().catch(() => {});
      BleBeacon.stopAdvertising().catch(() => {});
    },
  };
}
