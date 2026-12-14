/**
 * Hands-free control: detects the athlete holding both hands up above their
 * head, so they can start the counter from the box without walking back to
 * the phone.
 *
 * Plain logic on MoveNet keypoints, so it runs in tests.
 */
import type { Keypoint } from './repCounter';

const NOSE = 0;
const LEFT_SHOULDER = 5;
const RIGHT_SHOULDER = 6;
const LEFT_WRIST = 9;
const RIGHT_WRIST = 10;
const LEFT_HIP = 11;
const RIGHT_HIP = 12;

export interface HandsUpOptions {
  /** Hold the pose this long to trigger, in ms. */
  holdMs: number;
  /** Brief gaps (missed frames) shorter than this don't break the hold. */
  graceMs: number;
  minScore: number;
}

export const DEFAULT_HANDS_UP: HandsUpOptions = { holdMs: 1500, graceMs: 400, minScore: 0.3 };

/** Both wrists clearly above the head in this frame. */
export function handsAreUp(points: Keypoint[] | null, minScore = DEFAULT_HANDS_UP.minScore): boolean {
  if (!points || points.length < 13) return false;
  const ok = (i: number) => points[i].score >= minScore;
  if (!ok(LEFT_WRIST) || !ok(RIGHT_WRIST) || !ok(LEFT_SHOULDER) || !ok(RIGHT_SHOULDER)) return false;

  const shoulderY = (points[LEFT_SHOULDER].y + points[RIGHT_SHOULDER].y) / 2;
  // Body size, to set "clearly above" in a way that works at any distance.
  const hipsSeen = ok(LEFT_HIP) && ok(RIGHT_HIP);
  const torso = hipsSeen
    ? (points[LEFT_HIP].y + points[RIGHT_HIP].y) / 2 - shoulderY
    : Math.abs(points[LEFT_SHOULDER].x - points[RIGHT_SHOULDER].x) * 1.5;
  if (!(torso > 0)) return false;
  // The top of the head is roughly half a torso above the shoulders; the nose
  // is a good stand-in when it is visible.
  const headY = ok(NOSE) ? points[NOSE].y : shoulderY - 0.4 * torso;
  return points[LEFT_WRIST].y < headY && points[RIGHT_WRIST].y < headY;
}

/** Reports `true` once, when both hands have been held up for `holdMs`. */
export class HandsUpGesture {
  private readonly opts: HandsUpOptions;
  private upSinceT: number | null = null;
  private lastUpT: number | null = null;
  private fired = false;

  constructor(options: Partial<HandsUpOptions> = {}) {
    this.opts = { ...DEFAULT_HANDS_UP, ...options };
  }

  /** Feed every frame. Returns true on the frame the gesture completes. */
  update(points: Keypoint[] | null, t: number): boolean {
    if (handsAreUp(points, this.opts.minScore)) {
      if (this.upSinceT === null) this.upSinceT = t;
      this.lastUpT = t;
      if (!this.fired && t - this.upSinceT >= this.opts.holdMs) {
        this.fired = true;
        return true;
      }
      return false;
    }
    if (this.lastUpT !== null && t - this.lastUpT > this.opts.graceMs) {
      // Hands came down: ready for the next time.
      this.upSinceT = null;
      this.lastUpT = null;
      this.fired = false;
    }
    return false;
  }

  /** Progress of the current hold, 0..1 (for showing feedback). */
  progress(t: number): number {
    if (this.upSinceT === null || this.fired) return 0;
    return Math.min(1, (t - this.upSinceT) / this.opts.holdMs);
  }
}
