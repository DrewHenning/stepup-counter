/**
 * Counts box step-up reps from a stream of body poses.
 *
 * Feed it one pose per camera frame (from any pose model) with `update()`.
 * The signal is the height of the hips in the image. A step-up lifts the hips
 * by roughly the box height and brings them back down.
 *
 * How it decides, like reading a zigzag: once the hips have risen far enough
 * above their lowest recent point, the athlete is going up onto the box. When
 * the hips stop rising, the athlete is standing on the box and the rep counts,
 * as in the CrossFit standard, where the step-up finishes standing tall on top.
 * Once the hips have dropped far enough below their highest point, the
 * athlete is "down" again, ready for the next rep. (A rep so quick that the
 * hips never settle at the top counts on the way down instead.) "Far enough"
 * is measured in torso lengths, so it
 * doesn't matter how far the athlete is from the camera. It starts at a small
 * fixed amount, then becomes half the size of the athlete's typical step-up,
 * learned from the reps so far. Once that's known, a rise must also be
 * nearly a full step-up to count, so a stumble (knees buckling on the box, a
 * bob on landing) isn't a rep.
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
  /**
   * Once reps have been seen, a visit to the top counts only if the hips rose
   * at least this fraction of the athlete's typical step-up. Stumbles, knee
   * buckles and bobs on landing move the hips less than a real step-up does.
   */
  minRepFraction: number;
  /** A visit to the top shorter than this is treated as noise, not a rep. */
  minUpMs: number;
  /**
   * The rep counts at the top once the hips have risen this fraction of the
   * athlete's typical step-up (learned from earlier reps): the final
   * straightening of the legs on top of the box.
   */
  topFraction: number;
  /**
   * Before a typical step-up is known (first rep), the rep counts once the
   * hips have stopped rising for this long instead.
   */
  settleMs: number;
  /** Report tracking as lost after this long without a usable pose, in ms. */
  lostAfterMs: number;
}

export const DEFAULT_OPTIONS: RepCounterOptions = {
  minScore: 0.3,
  smoothingMs: 80,
  minRiseTorso: 0.25,
  minRiseFraction: 0.5,
  riseLearningRate: 0.2,
  minRepFraction: 0.8,
  minUpMs: 250,
  topFraction: 0.85,
  settleMs: 200,
  lostAfterMs: 1_500,
};

/** Smoothing factor for torso length (changes slowly). */
const TORSO_ALPHA = 0.1;
/** Rises smaller than this (in torso lengths) don't count as "still rising". */
const SETTLE_TOLERANCE_TORSO = 0.05;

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
  /** Whether the current visit to the top has been counted yet. */
  private countedThisUp = false;
  /** Height and time when the hips last rose noticeably (while up). */
  private settleH = 0;
  private settleSinceT = 0;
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
        this.countedThisUp = false;
        this.settleH = h;
        this.settleSinceT = t;
      }
    } else {
      this.peak = Math.max(this.peak, h);
      if (h - this.settleH > SETTLE_TOLERANCE_TORSO * torso) {
        this.settleH = h;
        this.settleSinceT = t;
      }
      const longEnough = t - this.upSinceT >= this.opts.minUpMs;
      // Rose as far as a real step-up? (Anything goes until one is known.)
      const fullHeight = (top: number) =>
        this.typicalRise === 0 || (top - this.valley) / torso >= this.opts.minRepFraction * this.typicalRise;
      if (this.peak - h >= threshold) {
        // Back down. A visit to the top that never settled (a very quick
        // rep) still counts here, as long as it wasn't just a blip or a
        // stumble.
        if (!this.countedThisUp && longEnough && fullHeight(this.peak)) this.countRep();
        // Learn from the full height of this step-up.
        if (this.countedThisUp) this.learnRise((this.peak - this.valley) / torso);
        this.phase = 'down';
        this.valley = h;
      } else if (!this.countedThisUp && longEnough) {
        // Standing tall on the box finishes the step-up, so the rep counts
        // now: once the hips are nearly as high as usual, or (before the
        // usual height is known) once they stop rising.
        const rise = (h - this.valley) / torso;
        const nearTop = this.typicalRise > 0 && rise >= this.opts.topFraction * this.typicalRise;
        const settled = t - this.settleSinceT >= this.opts.settleMs && fullHeight(h);
        if (nearTop || settled) this.countRep();
      }
    }

    this.level =
      this.phase === 'down' ? (h - this.valley) / span : 1 - (this.peak - h) / span;
    return this.state(t);
  }

  private countRep() {
    this.count += 1;
    this.countedThisUp = true;
  }

  private learnRise(rise: number) {
    this.typicalRise =
      this.typicalRise === 0 ? rise : this.typicalRise + this.opts.riseLearningRate * (rise - this.typicalRise);
  }

  /** Manually correct the count (e.g. +1 / -1 buttons). Never goes below 0. */
  adjust(delta: number): number {
    this.count = Math.max(0, this.count + delta);
    return this.count;
  }

  /**
   * Continue after a break (rest or pause) in which frames weren't fed in.
   * Keeps the count and what was learned about the athlete's step-ups, but
   * forgets where they were: stepping down off the box after resting on it
   * is not a rep. The next rep counts from wherever they are now.
   */
  resume(): void {
    this.phase = 'calibrating';
    this.level = null;
    this.smoothedH = null;
    this.lastSeenT = null;
    this.valley = 0;
    this.peak = 0;
    this.countedThisUp = false;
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
    this.countedThisUp = false;
    this.settleH = 0;
    this.settleSinceT = 0;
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
