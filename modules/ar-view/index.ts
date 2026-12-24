import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType, Ref } from 'react';
import type { ViewProps } from 'react-native';

// Google ARCore camera (Android only). On iPhone, or Android phones without
// ARCore, `ArSceneView` is null and the game uses the plain camera.

export type ArAvailability = 'supported' | 'needs-install' | 'installing' | 'checking' | 'unsupported';

export type ArPoint = { id: number; x: number; y: number; d: number };
export type ArFrameInfo = { tracking: boolean; ground: boolean; reason: string; pickups: ArPoint[]; holes: ArPoint[] };

export type ArViewHandle = {
  /** Is there a person under this screen point (dp)? null = couldn't check. */
  detectPerson(x: number, y: number): Promise<boolean | null>;
  /** Pin a bullet hole to whatever surface is under this point; returns its id, or -1 if nothing was hit. */
  placeHole(x: number, y: number): Promise<number>;
  /** Remove a pickup or hole. */
  remove(id: number): Promise<void>;
};

type Props = ViewProps & {
  ref?: Ref<ArViewHandle>;
  zoom: number;
  pickups: boolean;
  onFrameInfo?: (e: { nativeEvent: ArFrameInfo }) => void;
  onArError?: (e: { nativeEvent: { message: string } }) => void;
};

const Mod = requireOptionalNativeModule<{
  checkAvailability(): Promise<ArAvailability>;
  requestInstall(): Promise<ArAvailability>;
}>('ArView');

export const ArSceneView: ComponentType<Props> | null = Mod ? requireNativeView<Props>('ArView') : null;

/** Whether this phone can run AR, waiting briefly while ARCore checks. */
export async function checkAr(): Promise<ArAvailability> {
  if (!Mod) return 'unsupported';
  for (let i = 0; i < 10; i++) {
    const a = await Mod.checkAvailability();
    if (a !== 'checking') return a;
    await new Promise((r) => setTimeout(r, 300));
  }
  return 'unsupported';
}

/** Ask Google Play to install Google Play Services for AR. */
export function requestArInstall(): Promise<ArAvailability> {
  return Mod ? Mod.requestInstall() : Promise.resolve('unsupported');
}
