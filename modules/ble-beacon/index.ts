import { requireNativeModule } from 'expo';

type BleBeaconNative = {
  /** Whether this phone can broadcast over Bluetooth LE. */
  isSupported(): boolean;
  /** Broadcast `serviceUuid` until stopped. Rejects with a readable message. */
  startAdvertising(serviceUuid: string): Promise<boolean>;
  stopAdvertising(): Promise<boolean>;
};

export default requireNativeModule<BleBeaconNative>('BleBeacon');
