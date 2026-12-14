/**
 * The workout plan and its timing: start countdown, goal, time limit,
 * planned rests, pause, and finish.
 *
 * Plain logic driven by explicit timestamps, so it runs in tests. The screen
 * calls `tick()` a few times a second and `repCounted()` when the count goes
 * up, and acts on the cues it gets back (say something, start counting).
 */

export type RestPlan =
  | { kind: 'none' }
  /** Rest `restS` seconds after every `every` reps. */
  | { kind: 'reps'; every: number; restS: number }
  /** Alternate `workS` seconds of work with `restS` seconds of rest. */
  | { kind: 'interval'; workS: number; restS: number };

export interface WorkoutPlan {
  /** Stop when this many reps are done (null: no goal). */
  goalReps: number | null;
  /** Show reps left (goal → 0) instead of reps done. Needs a goal. */
  countDown: boolean;
  /** Stop after this many minutes (null: no limit). */
  timeLimitMin: number | null;
  /** Show time left instead of time elapsed. Needs a time limit. */
  clockDown: boolean;
  rest: RestPlan;
}

export const DEFAULT_PLAN: WorkoutPlan = {
  goalReps: null,
  countDown: false,
  timeLimitMin: null,
  clockDown: false,
  rest: { kind: 'none' },
};

export type Phase =
  /** Watching, not counting; waiting for Start. */
  | 'ready'
  /** Counting down to (re)starting. */
  | 'countdown'
  /** Counting reps. */
  | 'active'
  /** A planned rest: not counting, the workout clock keeps running. */
  | 'rest'
  /** Paused by the athlete: not counting, the clock is stopped. */
  | 'paused'
  /** Goal reached or time is up. */
  | 'done';

export type Cue =
  /** Say this out loud (if the voice is on). */
  | { kind: 'say'; text: string }
  /**
   * Start feeding frames to the rep counter. `fresh`: a new workout, so
   * reset the count; otherwise continue after a break (RepCounter.resume).
   */
  | { kind: 'go'; fresh: boolean };

export interface WorkoutView {
  phase: Phase;
  /** The big number: reps done, or reps left when counting down. */
  main: number;
  /** Workout clock in ms: elapsed, or remaining when the clock counts down. */
  clockMs: number;
  /** Seconds left in the current countdown or rest, for the big display. */
  secondsLeft: number;
  /** Interval plans: seconds left in the current work period. */
  workSecondsLeft: number | null;
  /** Why the workout ended. */
  doneReason: 'goal' | 'time' | null;
}

/** Resuming (after a pause, or ending a rest early) uses a short countdown. */
export const RESUME_COUNTDOWN_S = 3;

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
}

/**
 * Spoken duration, e.g. "1 hour 12 minutes" or "45 seconds". Like the
 * on-screen clock, it drops part seconds (37.6 s is "37 seconds"), so what
 * is said always matches what is shown.
 */
export function spokenDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  const s = total % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (h > 0) return m > 0 ? `${part(h, 'hour')} ${part(m, 'minute')}` : part(h, 'hour');
  if (m > 0) return part(m, 'minute');
  return part(s, 'second');
}

export class WorkoutSession {
  readonly plan: WorkoutPlan;
  private phase: Phase = 'ready';

  /** Workout clock: time banked so far, plus time since it was last started. */
  private clockBankedMs = 0;
  private clockSince: number | null = null;

  private countdownEndsAt = 0;
  private countdownFresh = true;
  private restEndsAt = 0;
  /** Interval plans: when the current work period ends (while active). */
  private workEndsAt: number | null = null;
  /** Interval plans: work time left when paused mid-work. */
  private workLeftMs: number | null = null;
  /** Reps-based rests: the count at the last rest, so each rest happens once. */
  private lastRestCount = 0;
  private lastSaid: number | null = null;
  private doneReason: 'goal' | 'time' | null = null;
  private count = 0;

  constructor(plan: WorkoutPlan) {
    this.plan = plan;
  }

  getPhase(): Phase {
    return this.phase;
  }

  /** Tap Start (or hands-up from ready): count down, then a fresh workout. */
  start(now: number, countdownS: number): Cue[] {
    if (this.phase !== 'ready') return [];
    this.beginCountdown(now, countdownS, true);
    return [{ kind: 'say', text: countdownS > 3 ? `Starting in ${countdownS} seconds` : String(countdownS) }];
  }

  /** Pause (button or hands-up while counting or resting). */
  pause(now: number): Cue[] {
    if (this.phase !== 'active' && this.phase !== 'rest') return [];
    if (this.phase === 'active' && this.workEndsAt !== null) this.workLeftMs = Math.max(0, this.workEndsAt - now);
    this.workEndsAt = null;
    this.stopClock(now);
    this.phase = 'paused';
    return [{ kind: 'say', text: 'Paused' }];
  }

  /** Continue after a pause, after a short countdown. */
  resume(now: number): Cue[] {
    if (this.phase !== 'paused') return [];
    this.beginCountdown(now, RESUME_COUNTDOWN_S, false);
    return [{ kind: 'say', text: String(RESUME_COUNTDOWN_S) }];
  }

  /** End a planned rest early, after a short countdown. The clock keeps running. */
  endRestEarly(now: number): Cue[] {
    if (this.phase !== 'rest') return [];
    this.restEndsAt = now + RESUME_COUNTDOWN_S * 1000;
    this.lastSaid = null;
    return [];
  }

  /** Back to the start screen. */
  restart(): void {
    this.phase = 'ready';
    this.clockBankedMs = 0;
    this.clockSince = null;
    this.workEndsAt = null;
    this.workLeftMs = null;
    this.lastRestCount = 0;
    this.lastSaid = null;
    this.doneReason = null;
    this.count = 0;
  }

  /** Call when the count changes while counting (detected reps or +/−). */
  repCounted(count: number, now: number): Cue[] {
    const rose = count > this.count;
    this.count = count;
    if (this.phase !== 'active' || !rose) return [];
    const { goalReps, rest } = this.plan;
    if (goalReps !== null && count >= goalReps) {
      return this.finish(now, 'goal');
    }
    if (rest.kind === 'reps' && rest.every > 0 && count % rest.every === 0 && count > this.lastRestCount) {
      this.lastRestCount = count;
      return this.beginRest(now, rest.restS);
    }
    return [];
  }

  /** Advance time. Call several times a second. */
  tick(now: number): Cue[] {
    const cues: Cue[] = [];
    const { timeLimitMin, rest } = this.plan;

    if ((this.phase === 'active' || this.phase === 'rest') && timeLimitMin !== null) {
      if (this.clockMs(now) >= timeLimitMin * 60_000) return this.finish(now, 'time');
    }

    switch (this.phase) {
      case 'countdown': {
        const left = Math.ceil((this.countdownEndsAt - now) / 1000);
        if (left <= 0) {
          const fresh = this.countdownFresh;
          if (fresh) {
            this.clockBankedMs = 0;
            this.count = 0;
            this.lastRestCount = 0;
          }
          this.phase = 'active';
          this.startClock(now);
          if (rest.kind === 'interval') {
            this.workEndsAt = now + (this.workLeftMs ?? rest.workS * 1000);
            this.workLeftMs = null;
          }
          cues.push({ kind: 'go', fresh }, { kind: 'say', text: 'Go' });
        } else {
          this.sayCountdown(left, cues);
        }
        break;
      }
      case 'active': {
        if (rest.kind === 'interval' && this.workEndsAt !== null) {
          if (now >= this.workEndsAt) return this.beginRest(now, rest.restS);
        }
        break;
      }
      case 'rest': {
        const left = Math.ceil((this.restEndsAt - now) / 1000);
        if (left <= 0) {
          this.phase = 'active';
          if (rest.kind === 'interval') this.workEndsAt = now + rest.workS * 1000;
          cues.push({ kind: 'go', fresh: false }, { kind: 'say', text: 'Go' });
        } else {
          this.sayCountdown(left, cues);
        }
        break;
      }
      default:
        break;
    }
    return cues;
  }

  view(now: number, count: number): WorkoutView {
    const { goalReps, countDown, timeLimitMin, clockDown } = this.plan;
    const elapsed = this.clockMs(now);
    const limitMs = timeLimitMin !== null ? timeLimitMin * 60_000 : null;
    let secondsLeft = 0;
    if (this.phase === 'countdown') secondsLeft = Math.max(0, Math.ceil((this.countdownEndsAt - now) / 1000));
    if (this.phase === 'rest') secondsLeft = Math.max(0, Math.ceil((this.restEndsAt - now) / 1000));
    let workSecondsLeft: number | null = null;
    if (this.workEndsAt !== null && this.phase === 'active') {
      workSecondsLeft = Math.max(0, Math.ceil((this.workEndsAt - now) / 1000));
    } else if (this.workLeftMs !== null) {
      workSecondsLeft = Math.ceil(this.workLeftMs / 1000);
    }
    return {
      phase: this.phase,
      main: countDown && goalReps !== null ? Math.max(0, goalReps - count) : count,
      clockMs: clockDown && limitMs !== null ? Math.max(0, limitMs - elapsed) : elapsed,
      secondsLeft,
      workSecondsLeft,
      doneReason: this.doneReason,
    };
  }

  /** Workout time so far: running during work and planned rests, stopped while paused. */
  clockMs(now: number): number {
    return this.clockBankedMs + (this.clockSince !== null ? now - this.clockSince : 0);
  }

  private beginCountdown(now: number, seconds: number, fresh: boolean) {
    this.phase = 'countdown';
    this.countdownEndsAt = now + seconds * 1000;
    this.countdownFresh = fresh;
    this.lastSaid = seconds;
  }

  private beginRest(now: number, restS: number): Cue[] {
    this.phase = 'rest';
    this.restEndsAt = now + restS * 1000;
    this.workEndsAt = null;
    this.lastSaid = null;
    return [{ kind: 'say', text: `Rest ${spokenDuration(restS * 1000)}` }];
  }

  private finish(now: number, reason: 'goal' | 'time'): Cue[] {
    const elapsed = this.clockMs(now);
    this.stopClock(now);
    this.phase = 'done';
    this.doneReason = reason;
    this.workEndsAt = null;
    const reps = `${this.count} rep${this.count === 1 ? '' : 's'}`;
    const text =
      reason === 'goal'
        ? `Workout complete. ${reps} in ${spokenDuration(elapsed)}`
        : `Time. ${reps} in ${spokenDuration(elapsed)}`;
    return [{ kind: 'say', text }];
  }

  private sayCountdown(left: number, cues: Cue[]) {
    if (left !== this.lastSaid && left <= 3) cues.push({ kind: 'say', text: String(left) });
    this.lastSaid = left;
  }

  private startClock(now: number) {
    if (this.clockSince === null) this.clockSince = now;
  }

  private stopClock(now: number) {
    if (this.clockSince !== null) {
      this.clockBankedMs += now - this.clockSince;
      this.clockSince = null;
    }
  }
}
