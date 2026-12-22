import { requireNativeModule } from 'expo';

/** A person's bounding box, normalised 0–1 in the upright photo, origin top-left. */
export type PersonBox = { x: number; y: number; w: number; h: number };

type PersonDetectorNative = {
  /** Finds people in the photo at `uri` (a file:// URI), then deletes the file. */
  detectPeople(uri: string): Promise<{ people: PersonBox[] }>;
};

export default requireNativeModule<PersonDetectorNative>('PersonDetector');
