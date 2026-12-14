/// <reference types="jest" />
import { type Cue, DEFAULT_PLAN, formatClock, spokenDuration, type WorkoutPlan, WorkoutSession } from './workout';

const said = (cues: Cue[]) => cues.filter((c) => c.kind === 'say').map((c) => (c as { text: string }).text);

/**
 * Drives a session through time like the screen does: ticks every 100 ms,
 * and reports reps at the given times. Returns everything said, and the
 * phase at chosen moments.
 */
function drive(
  plan: Partial<WorkoutPlan>,
  { untilMs, repTimes = [], countdownS = 10, actions = {} }: {
    untilMs: number;
    repTimes?: number[];
    countdownS?: number;
    actions?: Record<number, (s: WorkoutSession, now: number) => Cue[]>;
  },
) {
  const session = new WorkoutSession({ ...DEFAULT_PLAN, ...plan });
  const speech: string[] = [...said(session.start(0, countdownS))];
  const gos: { t: number; fresh: boolean }[] = [];
  const phases: Record<number, string> = {};
  let count = 0;
  const reps = [...repTimes].sort((a, b) => a - b);
  for (let now = 0; now <= untilMs; now += 100) {
    if (actions[now]) speech.push(...said(actions[now](session, now)));
    for (const cue of session.tick(now)) {
      if (cue.kind === 'go') gos.push({ t: now, fresh: cue.fresh });
      else speech.push(cue.text);
    }
    while (reps.length && reps[0] <= now) {
      reps.shift();
      // Like the app: reps only count while active.
      if (session.getPhase() === 'active') {
        count += 1;
        speech.push(...said(session.repCounted(count, now)));
      }
    }
    phases[now] = session.getPhase();
  }
  return { session, speech, gos, phases, count };
}

/** One rep every `everyMs`, from `fromMs`, `n` times. */
const repsAt = (fromMs: number, everyMs: number, n: number) => Array.from({ length: n }, (_, i) => fromMs + i * everyMs);

describe('start', () => {
  test('counts down, then starts a fresh workout', () => {
    const r = drive({}, { untilMs: 11_000 });
    expect(r.speech).toEqual(['Starting in 10 seconds', '3', '2', '1', 'Go']);
    expect(r.gos).toEqual([{ t: 10_000, fresh: true }]);
    expect(r.phases[9_900]).toBe('countdown');
    expect(r.phases[10_000]).toBe('active');
  });

  test('reps during the countdown are not counted', () => {
    const r = drive({}, { untilMs: 20_000, repTimes: [2000, 5000, 12_000] });
    expect(r.count).toBe(1);
  });
});

describe('goal and count direction', () => {
  test('stops at the goal and says how long it took', () => {
    const r = drive({ goalReps: 5 }, { untilMs: 40_000, repTimes: repsAt(13_000, 3000, 8) });
    expect(r.count).toBe(5);
    expect(r.session.getPhase()).toBe('done');
    expect(r.speech).toContain('Workout complete. 5 reps in 15 seconds');
  });

  test('counting down shows reps left', () => {
    const s = new WorkoutSession({ ...DEFAULT_PLAN, goalReps: 100, countDown: true });
    expect(s.view(0, 0).main).toBe(100);
    expect(s.view(0, 37).main).toBe(63);
    expect(s.view(0, 120).main).toBe(0);
  });

  test('counting up by default', () => {
    const s = new WorkoutSession({ ...DEFAULT_PLAN, goalReps: 100 });
    expect(s.view(0, 37).main).toBe(37);
  });
});

describe('clock', () => {
  test('counts up from Go, not from Start', () => {
    const r = drive({}, { untilMs: 70_000 });
    expect(formatClock(r.session.view(70_000, 0).clockMs)).toBe('1:00');
  });

  test('time limit: counts down, then ends the workout', () => {
    const r = drive({ timeLimitMin: 1, clockDown: true }, { untilMs: 75_000, repTimes: repsAt(12_000, 3000, 30) });
    expect(formatClock(r.session.view(75_000, 0).clockMs)).toBe('0:00'); // no time left
    const s = new WorkoutSession({ ...DEFAULT_PLAN, timeLimitMin: 1, clockDown: true });
    s.start(0, 10);
    s.tick(10_000);
    expect(formatClock(s.view(25_000, 0).clockMs)).toBe('0:45');
    expect(r.phases[69_900]).toBe('active');
    expect(r.phases[70_000]).toBe('done');
    expect(r.speech.at(-1)).toMatch(/^Time\. \d+ reps in 1 minute$/);
  });

  test('pausing stops the clock; rests do not', () => {
    const r = drive(
      { rest: { kind: 'reps', every: 2, restS: 30 } },
      {
        untilMs: 120_000,
        repTimes: [13_000, 16_000],
        actions: {
          60_000: (s, now) => s.pause(now), // during work after the rest
          90_000: (s, now) => s.resume(now),
        },
      },
    );
    // Active 10..60 s (50 s, including the 30 s rest), paused 60..93 s, active 93..120 s.
    expect(Math.round(r.session.clockMs(120_000) / 1000)).toBe(50 + 27);
  });
});

describe('rests', () => {
  test('rest after every N reps, then go again', () => {
    const r = drive(
      { rest: { kind: 'reps', every: 3, restS: 30 } },
      { untilMs: 70_000, repTimes: [...repsAt(12_000, 3000, 6), ...repsAt(50_000, 3000, 3)] },
    );
    // Reps at 12, 15, 18 s -> rest 18..48 s. Reps at 21..27 s are in the rest: not counted.
    expect(r.phases[20_000]).toBe('rest');
    expect(r.phases[47_900]).toBe('rest');
    expect(r.phases[48_000]).toBe('active');
    expect(r.count).toBe(6);
    expect(r.speech).toEqual([
      'Starting in 10 seconds', '3', '2', '1', 'Go',
      'Rest 30 seconds', '3', '2', '1', 'Go',
      'Rest 30 seconds',
    ]);
    // Coming back from a rest continues the workout (no reset).
    expect(r.gos.map((g) => g.fresh)).toEqual([true, false]);
  });

  test('the goal wins over a rest due at the same rep', () => {
    const r = drive({ goalReps: 4, rest: { kind: 'reps', every: 4, restS: 30 } }, { untilMs: 30_000, repTimes: repsAt(12_000, 2000, 4) });
    expect(r.session.getPhase()).toBe('done');
  });

  test('work/rest intervals: 1 min work, 1 min rest', () => {
    const r = drive({ rest: { kind: 'interval', workS: 60, restS: 60 } }, { untilMs: 200_000 });
    expect(r.phases[69_900]).toBe('active');
    expect(r.phases[70_000]).toBe('rest');
    expect(r.phases[129_900]).toBe('rest');
    expect(r.phases[130_000]).toBe('active');
    expect(r.phases[190_000]).toBe('rest');
    expect(r.session.view(100_000, 0).workSecondsLeft).toBe(null);
  });

  test('pausing mid-interval keeps the work time left', () => {
    const r = drive(
      { rest: { kind: 'interval', workS: 60, restS: 30 } },
      {
        untilMs: 150_000,
        actions: {
          40_000: (s, now) => s.pause(now), // 30 s into work: 30 s left
          100_000: (s, now) => s.resume(now), // back at 103 s
        },
      },
    );
    expect(r.phases[132_900]).toBe('active');
    expect(r.phases[133_000]).toBe('rest');
  });

  test('ending a rest early', () => {
    const r = drive(
      { rest: { kind: 'reps', every: 1, restS: 60 } },
      { untilMs: 30_000, repTimes: [12_000], actions: { 15_000: (s, now) => s.endRestEarly(now) } },
    );
    expect(r.phases[17_900]).toBe('rest');
    expect(r.phases[18_000]).toBe('active');
  });
});

describe('pause', () => {
  test('pause and resume with a short countdown; reps in between are not counted', () => {
    const r = drive(
      {},
      {
        untilMs: 60_000,
        repTimes: [12_000, 25_000, 28_000, 40_000],
        actions: {
          20_000: (s, now) => s.pause(now),
          30_000: (s, now) => s.resume(now),
        },
      },
    );
    expect(r.count).toBe(2);
    expect(r.speech).toEqual(['Starting in 10 seconds', '3', '2', '1', 'Go', 'Paused', '3', '2', '1', 'Go']);
    expect(r.gos.map((g) => g.fresh)).toEqual([true, false]);
  });

  test('restart goes back to the start screen', () => {
    const r = drive({}, { untilMs: 15_000, repTimes: [12_000] });
    r.session.restart();
    expect(r.session.getPhase()).toBe('ready');
    expect(r.session.view(15_000, 0).clockMs).toBe(0);
  });
});

test('spoken durations', () => {
  expect(spokenDuration(30_000)).toBe('30 seconds');
  expect(spokenDuration(60_000)).toBe('1 minute');
  expect(spokenDuration(72 * 60_000)).toBe('1 hour 12 minutes');
  // Matches the clock on screen, which drops part seconds.
  expect(spokenDuration(37_600)).toBe('37 seconds');
  expect(formatClock(37_600)).toBe('0:37');
});
