import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, ScanMode, State } from 'react-native-ble-plx';
import BleBeacon from '../modules/ble-beacon';
import { parsePlayerId, playerUuid } from './proximity';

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

/**
 * Broadcast this player and listen for others. `onReading` fires for every
 * advertisement heard from another player (many times a second).
 * Returns a function that stops both.
 */
export async function startProximity(
  myId: string,
  onReading: (playerId: string, rssi: number) => void,
  onError: (message: string) => void,
): Promise<() => void> {
  await waitForPoweredOn();
  await BleBeacon.startAdvertising(playerUuid(myId));

  await ble().startDeviceScan(null, { allowDuplicates: true, scanMode: ScanMode.LowLatency }, (error, device) => {
    if (error) {
      onError(error.message);
      return;
    }
    if (!device || device.rssi == null || !device.serviceUUIDs) return;
    for (const uuid of device.serviceUUIDs) {
      const id = parsePlayerId(uuid);
      if (id && id !== myId) onReading(id, device.rssi);
    }
  });

  return () => {
    ble().stopDeviceScan().catch(() => {});
    BleBeacon.stopAdvertising().catch(() => {});
  };
}
