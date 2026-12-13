/**
 * Counts box step-up reps from a stream of body poses.
 *
 * Feed it one pose per camera frame (from any pose model) with `update()`.
 * The signal is the height of the hips in the image. A step-up lifts the hips
 * by roughly the box height and brings them back down.
 *
 * How it decides, like reading a zigzag: once the hips have risen far enough
 * above their lowest recent point, the athlete is "up" (on the box). Once they
 * have dropped far enough below their highest point, the athlete is "down"
 * again and the rep counts. "Far enough" is measured in torso lengths, so it
 * doesn't matter how far the athlete is from the camera. It starts at a small
 * fixed amount, then becomes half the size of the athlete's typical step-up,
 * learned from the reps so far.
 *
 * Because each move is judged against the previous turning point rather than
 * a fixed floor height, it keeps working when the athlete walks to another
 * side of the box (Chad 1000x rotates sides every 10-20 reps), rests on top of
 * the box, or sways during a rest.
 *
 * This is the basic standard: on the box, then back down. Judging form (full
 * hip and knee extension at the top) could be added later as an option.
 */

/** One body landmark in normalized image coordinates (0..1, y grows downward). */
export interface Keypoint {
  x: number;
  y: number;
  /** Model confidence, 0..1. */
  score: number;
}

/** The landmarks the counter uses. Any of them may be missing. */
export interface TorsoPose {
  leftShoulder?: Keypoint;
  rightShoulder?: Keypoint;
  leftHip?: Keypoint;
  rightHip?: Keypoint;
}

export type Phase =
  /** No usable body seen yet. */
  | 'calibrating'
  /** On the floor (or anywhere below the box level). */
  | 'down'
  /** On the box. */
  | 'up';

export interface RepCounterState {
  count: number;
  phase: Phase;
  /** False when the body hasn't been seen for a while (out of frame, blocked). */
  tracking: boolean;
  /**
   * Rough position between floor (0) and box (1), for display, or null when
   * not tracking. Can go outside 0..1.
   */
  level: number | null;
}

export interface RepCounterOptions {
  /** Ignore landmarks below this confidence. */
  minScore: number;
  /** Smoothing time constant for hip height, in ms. */
  smoothingMs: number;
  /** Smallest hip rise or drop, in torso lengths, that can change phase. */
  minRiseTorso: number;
  /**
   * Once reps have been seen, a rise or drop must also be at least this
   * fraction of the athlete's typical step-up to change phase.
   */
  minRiseFraction: number;
  /** How quickly the typical step-up size adapts to new reps (0..1). */
  riseLearningRate: number;
  /** A visit to the top shorter than this is treated as noise, not a rep. */
  minUpMs: number;
  /** Report tracking as lost after this long without a usable pose, in ms. */
  lostAfterMs: number;
}

export const DEFAULT_OPTIONS: RepCounterOptions = {
  minScore: 0.3,
  smoothingMs: 80,
  minRiseTorso: 0.25,
  minRiseFraction: 0.5,
  riseLearningRate: 0.2,
  minUpMs: 250,
  lostAfterMs: 1_500,
};

/** Smoothing factor for torso length (changes slowly). */
const TORSO_ALPHA = 0.1;

function usable(k: Keypoint | undefined, minScore: number): k is Keypoint {
  return k !== undefined && k.score >= minScore;
}

/** Midpoint of whichever of two landmarks are usable, or null. */
function midpoint(
  a: Keypoint | undefined,
  b: Keypoint | undefined,
  minScore: number,
): { x: number; y: number } | null {
  const pts = [a, b].filter((k): k is Keypoint => usable(k, minScore));
  if (pts.length === 0) return null;
  return {
    x: pts.reduce((s, k) => s + k.x, 0) / pts.length,
    y: pts.reduce((s, k) => s + k.y, 0) / pts.length,
  };
}

export class RepCounter {
  private readonly opts: RepCounterOptions;

  private count = 0;
  private phase: Phase = 'calibrating';
  private level: number | null = null;

  private smoothedH: number | null = null;
  private torso: number | null = null;
  private lastSeenT: number | null = null;
  private lastT: number | null = null;
  /** Lowest hip height since the last rep (while down). */
  private valley = 0;
  /** Highest hip height since stepping up (while up). */
  private peak = 0;
  private upSinceT = 0;
  /** Typical step-up size, in torso lengths (0 until the first rep). */
  private typicalRise = 0;

  constructor(options: Partial<RepCounterOptions> = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...options };
  }

  /** Process one frame. `timestampMs` must not go backwards. */
  update(pose: TorsoPose | null, timestampMs: number): RepCounterState {
    const t = timestampMs;
    this.lastT = t;
    const { minScore } = this.opts;

    const hip = pose ? midpoint(pose.leftHip, pose.rightHip, minScore) : null;
    if (!hip) return this.state(t);

    const shoulder = midpoint(pose!.leftShoulder, pose!.rightShoulder, minScore);
    if (shoulder) {
      const len = Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y);
      if (len > 0) {
        this.torso = this.torso === null ? len : this.torso + TORSO_ALPHA * (len - this.torso);
      }
    }
    // Can't judge size until the torso has been seen at least once.
    if (this.torso === null) return this.state(t);

    // Height: up is positive. Smooth with a time-based exponential filter.
    const rawH = -hip.y;
    const dt = this.lastSeenT === null ? Infinity : t - this.lastSeenT;
    const alpha = 1 - Math.exp(-dt / this.opts.smoothingMs);
    this.smoothedH = this.smoothedH === null ? rawH : this.smoothedH + alpha * (rawH - this.smoothedH);
    const h = this.smoothedH;
    this.lastSeenT = t;

    // Thresholds in image units, from torso lengths.
    const torso = this.torso;
    const threshold =
      torso * Math.max(this.opts.minRiseTorso, this.opts.minRiseFraction * this.typicalRise);
    const span = torso * (this.typicalRise || 2 * this.opts.minRiseTorso);

    if (this.phase === 'calibrating') {
      this.phase = 'down';
      this.valley = h;
    }

    if (this.phase === 'down') {
      this.valley = Math.min(this.valley, h);
      if (h - this.valley >= threshold) {
        this.phase = 'up';
        this.peak = h;
        this.upSinceT = t;
      }
    } else {
      this.peak = Math.max(this.peak, h);
      if (this.peak - h >= threshold) {
        const rise = (this.peak - this.valley) / torso;
        this.phase = 'down';
        this.valley = h;
        if (t - this.upSinceT >= this.opts.minUpMs) {
          this.count += 1;
          this.typicalRise =
            this.typicalRise === 0
              ? rise
              : this.typicalRise + this.opts.riseLearningRate * (rise - this.typicalRise);
        }
      }
    }

    this.level =
      this.phase === 'down' ? (h - this.valley) / span : 1 - (this.peak - h) / span;
    return this.state(t);
  }

  /** Manually correct the count (e.g. +1 / -1 buttons). Never goes below 0. */
  adjust(delta: number): number {
    this.count = Math.max(0, this.count + delta);
    return this.count;
  }

  /** Start over: count 0 and recalibrate. */
  reset(): void {
    this.count = 0;
    this.phase = 'calibrating';
    this.level = null;
    this.smoothedH = null;
    this.torso = null;
    this.lastSeenT = null;
    this.lastT = null;
    this.valley = 0;
    this.peak = 0;
    this.upSinceT = 0;
    this.typicalRise = 0;
  }

  getState(): RepCounterState {
    return this.state(this.lastT ?? 0);
  }

  private state(t: number): RepCounterState {
    const tracking = this.lastSeenT !== null && t - this.lastSeenT <= this.opts.lostAfterMs;
    return {
      count: this.count,
      phase: this.phase,
      tracking,
      level: tracking ? this.level : null,
    };
  }
}
