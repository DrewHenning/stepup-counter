/// <reference types="jest" />
import { RepCounter, type RepCounterState } from './repCounter';
import { simulate, type Segment, type SimOptions } from './testing/simulateStepUps';

/** Run a simulated session through a fresh counter; return the final state. */
function run(
  segments: Segment[],
  sim: Partial<SimOptions> = {},
): RepCounterState & { history: RepCounterState[]; truth: number[] } {
  const counter = new RepCounter();
  const history: RepCounterState[] = [];
  const truth: number[] = [];
  for (const f of simulate(segments, sim)) {
    history.push(counter.update(f.pose, f.t));
    truth.push(f.reps);
  }
  return { ...history[history.length - 1], history, truth };
}

/**
 * On every frame the counter matches the true count, or is one ahead (it
 * counts partway through stepping down, before both feet are on the floor).
 * Reports the first frame where it isn't.
 */
function expectInStep(r: { history: RepCounterState[]; truth: number[] }) {
  const bad = r.history.findIndex((h, i) => h.count < r.truth[i] || h.count > r.truth[i] + 1);
  expect(bad === -1 ? 'in step' : `frame ${bad}: counter=${r.history[bad].count} truth=${r.truth[bad]}`).toBe(
    'in step',
  );
}

/** Count changes are only ever +1 (no jumps or decreases). */
function expectMonotonic(history: RepCounterState[]) {
  for (let i = 1; i < history.length; i++) {
    const diff = history[i].count - history[i - 1].count;
    expect(diff === 0 || diff === 1).toBe(true);
  }
}

describe('basic counting', () => {
  it('counts 20 steady reps on a 20" box', () => {
    const s = run([{ type: 'rest', ms: 2000, on: 'floor' }, { type: 'reps', count: 20, repMs: 3500 }]);
    expect(s.count).toBe(20);
    expectMonotonic(s.history);
  });

  it('counts reps on a 12" box (beginner)', () => {
    const s = run([{ type: 'reps', count: 25, repMs: 3000 }], { boxHeightM: 0.305 });
    expect(s.count).toBe(25);
  });

  it('counts fast reps (1.8 s each)', () => {
    const s = run([{ type: 'reps', count: 30, repMs: 1800 }]);
    expect(s.count).toBe(30);
  });

  it('counts slow, tired reps (7 s each)', () => {
    const s = run([{ type: 'reps', count: 15, repMs: 7000 }]);
    expect(s.count).toBe(15);
  });

  it('counts the very first rep with no warm-up time', () => {
    const s = run([{ type: 'reps', count: 1, repMs: 3500 }]);
    expect(s.count).toBe(1);
  });

  it('counts the rep at the top, once standing on the box', () => {
    const counter = new RepCounter();
    const frames = simulate([{ type: 'rest', ms: 1000, on: 'floor' }, { type: 'reps', count: 1, repMs: 4000 }]);
    // Rep starts at t=1000. Top is held 1000+0.35*4000 .. 1000+0.5*4000.
    let countAtTop = -1;
    let final = 0;
    for (const f of frames) {
      const s = counter.update(f.pose, f.t);
      if (f.t >= 2700 && f.t <= 2900) countAtTop = s.count;
      final = s.count;
    }
    expect(countAtTop).toBe(1);
    expect(final).toBe(1);
  });

  it.each([2500, 3500, 7000])('counts every rep while standing on the box (%i ms reps)', (repMs) => {
    const counter = new RepCounter();
    const late: string[] = [];
    let last = 0;
    for (const f of simulate([{ type: 'rest', ms: 2000, on: 'floor' }, { type: 'reps', count: 20, repMs }])) {
      const { count } = counter.update(f.pose, f.t);
      if (count > last) {
        // Counted near the top: at least 80% of the way up onto the box.
        if (f.elevation < 0.8) late.push(`rep ${count} at ${Math.round(f.elevation * 100)}% height`);
        last = count;
      }
    }
    expect(last).toBe(20);
    expect(late).toEqual([]);
  });

  it('works with the phone farther away or closer', () => {
    expect(run([{ type: 'reps', count: 10, repMs: 3500 }], { startDistanceM: 4 }).count).toBe(10);
    expect(run([{ type: 'reps', count: 10, repMs: 3500 }], { startDistanceM: 1.8 }).count).toBe(10);
  });

  it('works when stepping up moves the athlete away from the camera (back to camera)', () => {
    const s = run([{ type: 'reps', count: 12, repMs: 3500 }], { stepTowardCameraM: -0.3 });
    expect(s.count).toBe(12);
  });

  it('works with a phone propped low on the floor or high on a shelf', () => {
    expect(run([{ type: 'reps', count: 10, repMs: 3500 }], { cameraHeightM: 0.2 }).count).toBe(10);
    expect(run([{ type: 'reps', count: 10, repMs: 3500 }], { cameraHeightM: 1.6 }).count).toBe(10);
  });
});

describe('things that are not reps', () => {
  it('does not count standing still', () => {
    const s = run([{ type: 'rest', ms: 60_000, on: 'floor' }]);
    expect(s.count).toBe(0);
  });

  it('does not count swaying or bouncing in place', () => {
    const s = run([
      { type: 'sway', ms: 30_000, amplitudeM: 0.05, periodMs: 1000 },
      { type: 'sway', ms: 30_000, amplitudeM: 0.03, periodMs: 400 },
    ]);
    expect(s.count).toBe(0);
  });

  it('does not count walking around', () => {
    const s = run([
      { type: 'move', distanceM: 3.5, ms: 3000 },
      { type: 'move', distanceM: 2.0, ms: 3000 },
      { type: 'move', distanceM: 3.0, ms: 3000 },
    ]);
    expect(s.count).toBe(0);
  });

  it('does not count anything when the body is never seen', () => {
    const s = run([{ type: 'hidden', ms: 10_000 }]);
    expect(s.count).toBe(0);
    expect(s.tracking).toBe(false);
  });
});

describe('rests and interruptions', () => {
  it('counts a rep with a long rest on top of the box as one rep', () => {
    const s = run([
      { type: 'reps', count: 10, repMs: 3500 },
      { type: 'rest', ms: 60_000, on: 'box' }, // step up, rest, step down = 1 rep
      { type: 'reps', count: 10, repMs: 3500 },
    ]);
    expect(s.count).toBe(21);
    expectMonotonic(s.history);
  });

  it('keeps counting correctly after a long rest on the floor', () => {
    const s = run([
      { type: 'reps', count: 10, repMs: 3500 },
      { type: 'rest', ms: 120_000, on: 'floor' },
      { type: 'reps', count: 10, repMs: 3500 },
    ]);
    expect(s.count).toBe(20);
  });

  it('survives swaying while resting between sets', () => {
    const s = run([
      { type: 'reps', count: 10, repMs: 3500 },
      { type: 'sway', ms: 20_000, amplitudeM: 0.05, periodMs: 1200 },
      { type: 'reps', count: 10, repMs: 3500 },
    ]);
    expect(s.count).toBe(20);
  });

  it('keeps counting after walking to another side of the box', () => {
    const s = run([
      { type: 'reps', count: 15, repMs: 3500 },
      { type: 'move', distanceM: 3.4, ms: 4000 },
      { type: 'reps', count: 15, repMs: 3500 },
      { type: 'move', distanceM: 2.0, ms: 4000 },
      { type: 'reps', count: 15, repMs: 3500 },
    ]);
    expect(s.count).toBe(45);
    expectMonotonic(s.history);
    expectInStep(s);
  });

  it('keeps counting when walking around with the phone propped very low or high', () => {
    for (const cameraHeightM of [0.15, 1.7]) {
      const s = run(
        [
          { type: 'reps', count: 12, repMs: 3500 },
          { type: 'move', distanceM: 3.5, ms: 4000 },
          { type: 'reps', count: 12, repMs: 3500 },
          { type: 'move', distanceM: 1.8, ms: 4000 },
          { type: 'reps', count: 12, repMs: 3500 },
          { type: 'move', distanceM: 2.8, ms: 4000 },
          { type: 'rest', ms: 20_000, on: 'box' },
          { type: 'move', distanceM: 2.0, ms: 4000 },
          { type: 'reps', count: 12, repMs: 3500 },
        ],
        { cameraHeightM },
      );
      expect(s.count).toBe(49);
      expectInStep(s);
    }
  });

  it('rides through a brief loss of view mid-set', () => {
    const s = run([
      { type: 'reps', count: 5, repMs: 3500 },
      { type: 'hidden', ms: 500 },
      { type: 'reps', count: 5, repMs: 3500 },
    ]);
    expect(s.count).toBe(10);
  });

  it('reports lost tracking, then recovers and keeps the count', () => {
    const s = run([
      { type: 'reps', count: 5, repMs: 3500 },
      { type: 'hidden', ms: 5000 },
      { type: 'rest', ms: 1000, on: 'floor' },
      { type: 'reps', count: 5, repMs: 3500 },
    ]);
    expect(s.history.some((h) => !h.tracking)).toBe(true);
    expect(s.tracking).toBe(true);
    expect(s.count).toBe(10);
  });

  it('copes with noisy landmarks', () => {
    const s = run([{ type: 'reps', count: 20, repMs: 3500 }], { noiseM: 0.025, lowScoreChance: 0.2 });
    expect(s.count).toBe(20);
  });
});

/** A Chad 1000x-style session: 10-20 reps per side, rests, slowing with fatigue. */
function chadSession(): Segment[] {
  const segments: Segment[] = [{ type: 'rest', ms: 3000, on: 'floor' }];
  const sides = [2.5, 3.3, 2.2, 3.0];
  let done = 0;
  let lap = 0;
  while (done < 1000) {
    // 10-20 reps per side, as the workout suggests; pace slows with fatigue.
    const n = Math.min(1000 - done, 10 + ((lap * 7) % 11));
    if (n <= 0) break;
    const fatigue = done / 1000;
    segments.push({ type: 'reps', count: n, repMs: [2500 + 1500 * fatigue, 4000 + 2500 * fatigue] });
    done += n;
    lap += 1;
    if (lap % 5 === 0 && done < 1000) {
      const on = lap % 10 === 0 ? 'floor' : 'box';
      segments.push({ type: 'rest', ms: 30_000, on });
      if (on === 'box') done += 1; // a rest on the box is one rep
    }
    segments.push({ type: 'move', distanceM: sides[lap % sides.length], ms: 3000 });
  }
  return segments;
}

describe('resuming after a break', () => {
  /** Feeds frames, skipping (not feeding) those inside the break, then resumes. */
  function runWithBreak(segments: Segment[], breakFrom: number, breakTo: number) {
    const counter = new RepCounter();
    let resumed = false;
    for (const f of simulate(segments)) {
      if (f.t >= breakFrom && f.t < breakTo) continue;
      if (f.t >= breakTo && !resumed) {
        counter.resume();
        resumed = true;
      }
      counter.update(f.pose, f.t);
    }
    return counter.getState().count;
  }

  it('stepping down after resting on the box is not a rep', () => {
    // 10 reps (30 s), then step up and rest on the box; the break covers the
    // rest, and the athlete steps down after the break ends.
    const reps10 = 10 * 3000;
    const count = runWithBreak(
      [
        { type: 'reps', count: 10, repMs: 3000 },
        { type: 'rest', ms: 20_000, on: 'box' },
        { type: 'reps', count: 10, repMs: 3000 },
      ],
      reps10 + 2000, // on the box
      reps10 + 1200 + 20_000, // still on the box, about to step down
    );
    // 10 + 10, plus the box rest itself (counted at the top, before the break).
    expect(count).toBe(21);
  });

  it('keeps counting normally after a break on the floor', () => {
    const count = runWithBreak(
      [
        { type: 'reps', count: 10, repMs: 3000 },
        { type: 'rest', ms: 30_000, on: 'floor' },
        { type: 'reps', count: 10, repMs: 3000 },
      ],
      31_000,
      58_000,
    );
    expect(count).toBe(20);
  });
});

describe('Chad 1000x', () => {
  it('counts exactly 1000 reps over a full session with rests and side changes', () => {
    const s = run(chadSession(), { seed: 42 });
    expect(s.count).toBe(1000);
    expectMonotonic(s.history);
    expectInStep(s);
  });

  it('counts exactly 1000 with the phone in different places and different noise', () => {
    const setups: Partial<SimOptions>[] = [
      { seed: 1, cameraHeightM: 0.3 },
      { seed: 2, cameraHeightM: 1.4, stepTowardCameraM: -0.3 },
      { seed: 3, boxHeightM: 0.305, noiseM: 0.02, lowScoreChance: 0.15 },
    ];
    for (const sim of setups) {
      const s = run(chadSession(), sim);
      expect(s.count).toBe(1000);
      expectInStep(s);
    }
  });

  it('gets the same 1000 with different random noise', () => {
    for (const seed of [7, 99, 2026]) {
      const s = run([{ type: 'reps', count: 1000, repMs: [2500, 5500] }], { seed });
      expect(s.count).toBe(1000);
    }
  });
});

describe('manual controls', () => {
  it('adjusts the count by hand but never below zero', () => {
    const c = new RepCounter();
    expect(c.adjust(+1)).toBe(1);
    expect(c.adjust(-3)).toBe(0);
  });

  it('keeps counting on top of a manual correction', () => {
    const c = new RepCounter();
    c.adjust(5);
    let last = c.getState();
    for (const f of simulate([{ type: 'reps', count: 3, repMs: 3500 }])) last = c.update(f.pose, f.t);
    expect(last.count).toBe(8);
  });

  it('reset starts from zero and recalibrates', () => {
    const c = new RepCounter();
    for (const f of simulate([{ type: 'reps', count: 3, repMs: 3500 }])) c.update(f.pose, f.t);
    c.reset();
    expect(c.getState()).toEqual({ count: 0, phase: 'calibrating', tracking: false, level: null });
  });
});

describe('stumbles (one rep, not two)', () => {
  // Sizes are how far the hips dip or bob, as a fraction of the box height.
  // Before stumbles were handled, anything from 0.6 up counted extra reps.
  const cases: [string, Extract<Segment, { type: 'stumble' }>][] = [
    ['knees buckle on top of the box', { type: 'stumble', where: 'top', size: 0.6, repMs: 5000, wobbleMs: 700 }],
    ['deep buckle on top of the box', { type: 'stumble', where: 'top', size: 0.75, repMs: 5000, wobbleMs: 1000 }],
    ['catches himself on the way down', { type: 'stumble', where: 'descent', size: 0.6, repMs: 5000, wobbleMs: 1200 }],
    ['lands off balance and bobs up', { type: 'stumble', where: 'landing', size: 0.6, repMs: 4000, wobbleMs: 700 }],
    ['big stagger on landing', { type: 'stumble', where: 'landing', size: 0.75, repMs: 4000, wobbleMs: 1500 }],
    ['crouches to catch his balance', { type: 'stumble', where: 'crouch', size: 0.5, repMs: 4000, wobbleMs: 1500 }],
  ];
  it.each(cases)('%s', (_name, stumble) => {
    const s = run([
      { type: 'rest', ms: 1500, on: 'floor' },
      { type: 'reps', count: 5, repMs: 3500 },
      stumble,
      { type: 'rest', ms: 1500, on: 'floor' },
      { type: 'reps', count: 3, repMs: 3500 },
      stumble,
      { type: 'reps', count: 5, repMs: 3500 },
    ]);
    expect(s.count).toBe(15);
    expectInStep(s);
    expectMonotonic(s.history);
  });
});
