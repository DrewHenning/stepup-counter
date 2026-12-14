/**
 * Storage planning for workout videos: is there room to record a whole
 * session before starting? Plain logic so it can be tested.
 */

/** Video bit rate: about 1.1 GB per hour at 720p, clear enough to judge each rep. */
export const BIT_RATE = 2_500_000;

/** Encoders can overshoot their target, so plan for 20% more than the bit rate. */
export const BYTES_PER_MINUTE = (BIT_RATE / 8) * 60 * 1.2;

/** Always leave this much free, for the device and the troubleshooting log. */
export const RESERVE_BYTES = 300 * 1024 * 1024;

/** A long Chad 1000x (60-90 minutes) plus warm-up and rests. */
export const FULL_SESSION_MINUTES = 100;

/** Below this, recording isn't worth starting. */
export const MIN_RECORDING_MINUTES = 5;

export type SpaceCheck =
  /** Room for a full session. */
  | { kind: 'ok'; minutes: number }
  /** Room for some, but not a full session: ask first. */
  | { kind: 'limited'; minutes: number }
  /** Not enough room to record. */
  | { kind: 'too-little'; minutes: number };

/**
 * When recording stops, the video is copied into the Gallery and only then
 * deleted from the app's temporary folder, so for a moment it takes up twice
 * its size. Every plan below allows for that copy.
 */
const COPIES_WHILE_SAVING = 2;

/** Minutes of video that fit in `freeBytes`, keeping the reserve free and allowing for the save copy. */
export function recordableMinutes(freeBytes: number): number {
  return Math.max(0, Math.floor((freeBytes - RESERVE_BYTES) / (BYTES_PER_MINUTE * COPIES_WHILE_SAVING)));
}

/** Free space needed to record a full session, in GB (for messages). */
export function fullSessionGB(): number {
  const bytes = RESERVE_BYTES + FULL_SESSION_MINUTES * BYTES_PER_MINUTE * COPIES_WHILE_SAVING;
  return Math.ceil(bytes / 1024 ** 3);
}

export function checkSpace(freeBytes: number): SpaceCheck {
  const minutes = recordableMinutes(freeBytes);
  if (minutes < MIN_RECORDING_MINUTES) return { kind: 'too-little', minutes };
  if (minutes < FULL_SESSION_MINUTES) return { kind: 'limited', minutes };
  return { kind: 'ok', minutes };
}

/**
 * Largest file the recording may grow to. The recorder stops and saves
 * cleanly when it gets there, so storage never fills up mid-workout, and
 * there is still room to copy the video into the Gallery afterwards.
 */
export function maxVideoBytes(freeBytes: number): number {
  return Math.max(0, Math.floor((freeBytes - RESERVE_BYTES) / COPIES_WHILE_SAVING));
}

export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} hour${h > 1 ? 's' : ''}` : `${h} h ${m} min`;
}
