/// <reference types="jest" />
/// <reference types="node" />
import * as fs from 'fs';

import { toTorsoPose } from './pose/movenet';
import { type Keypoint, RepCounter, type TorsoPose } from './repCounter';
import { eventLine, frameLine, headerLine, parseLog, replayLog, unpackKeypoints } from './sessionLog';
import { simulate, type Segment } from './testing/simulateStepUps';

const START = 1_765_000_000_000;

/** The 17 MoveNet points, with only the torso filled in (as the simulator gives). */
function toPoints(pose: TorsoPose | null): Keypoint[] | null {
  if (!pose) return null;
  const empty = { x: 0, y: 0, score: 0 };
  const points: Keypoint[] = Array.from({ length: 17 }, () => ({ ...empty }));
  points[5] = pose.leftShoulder ?? empty;
  points[6] = pose.rightShoulder ?? empty;
  points[11] = pose.leftHip ?? empty;
  points[12] = pose.rightHip ?? empty;
  return points;
}

/** Records a simulated session the same way the app does. */
function recordSession(segments: Segment[], manual: { atFrame: number; delta: number }[] = []) {
  const counter = new RepCounter();
  const lines = [headerLine({ startMs: START, appVersion: 'test', platform: 'test' })];
  simulate(segments).forEach((f, i) => {
    const points = toPoints(f.pose);
    const state = counter.update(points ? toTorsoPose(points) : null, START + f.t);
    lines.push(frameLine(f.t, points, state.count));
    for (const m of manual.filter((m) => m.atFrame === i)) {
      counter.adjust(m.delta);
      lines.push(eventLine(f.t, { e: 'adjust', d: m.delta }));
    }
  });
  return { text: lines.join('\n') + '\n', liveCount: counter.getState().count };
}

describe('troubleshooting log', () => {
  test('replaying a recorded session reproduces the count exactly', () => {
    const { text, liveCount } = recordSession([
      { type: 'rest', ms: 2000, on: 'floor' },
      { type: 'reps', count: 15, repMs: [2500, 4000] },
      { type: 'rest', ms: 8000, on: 'box' },
      { type: 'move', distanceM: 3.2, ms: 4000 },
      { type: 'hidden', ms: 3000 },
      { type: 'reps', count: 10, repMs: 3000 },
    ]);
    const result = replayLog(parseLog(text));
    expect(result.replayedCount).toBe(liveCount);
    expect(result.recordedCount).toBe(liveCount);
    expect(result.mismatchedFrames).toBe(0);
    expect(result.repTimes).toHaveLength(liveCount);
  });

  test('manual + and − are replayed', () => {
    const { text, liveCount } = recordSession(
      [{ type: 'reps', count: 5, repMs: 3000 }],
      [
        { atFrame: 30, delta: 1 },
        { atFrame: 60, delta: -1 },
        { atFrame: 90, delta: 1 },
      ],
    );
    const result = replayLog(parseLog(text));
    expect(liveCount).toBe(6);
    expect(result.replayedCount).toBe(6);
    expect(result.mismatchedFrames).toBe(0);
  });

  test('frames from before Start are skipped, like in the app', () => {
    const counter = new RepCounter();
    const lines = [headerLine({ startMs: START, appVersion: 'test', platform: 'test' })];
    const frames = simulate([
      { type: 'reps', count: 3, repMs: 3000 }, // setting up: moving around, not counted
      { type: 'rest', ms: 3000, on: 'floor' },
      { type: 'reps', count: 5, repMs: 3000 },
    ]);
    const goAt = 9000 + 1500;
    let started = false;
    for (const f of frames) {
      const points = toPoints(f.pose);
      if (!started && f.t >= goAt) {
        started = true;
        counter.reset();
        lines.push(eventLine(f.t, { e: 'reset' }));
      }
      if (started) lines.push(frameLine(f.t, points, counter.update(points ? toTorsoPose(points) : null, START + f.t).count));
      else lines.push(frameLine(f.t, points, 0, false));
    }
    const result = replayLog(parseLog(lines.join('\n')));
    expect(counter.getState().count).toBe(5);
    expect(result.replayedCount).toBe(5);
    expect(result.mismatchedFrames).toBe(0);
  });

  test('a break (rest or pause) is replayed, including resuming afterwards', () => {
    const counter = new RepCounter();
    const lines = [headerLine({ startMs: START, appVersion: 'test', platform: 'test' })];
    const frames = simulate([
      { type: 'reps', count: 10, repMs: 3000 },
      { type: 'rest', ms: 20_000, on: 'box' },
      { type: 'reps', count: 10, repMs: 3000 },
    ]);
    const [breakFrom, breakTo] = [32_000, 51_200];
    let resumed = false;
    for (const f of frames) {
      const points = toPoints(f.pose);
      if (f.t >= breakFrom && f.t < breakTo) {
        lines.push(frameLine(f.t, points, counter.getState().count, false));
        continue;
      }
      if (f.t >= breakTo && !resumed) {
        resumed = true;
        counter.resume();
        lines.push(eventLine(f.t, { e: 'resume' }));
      }
      lines.push(frameLine(f.t, points, counter.update(points ? toTorsoPose(points) : null, START + f.t).count));
    }
    const result = replayLog(parseLog(lines.join('\n')));
    expect(counter.getState().count).toBe(21);
    expect(result.replayedCount).toBe(21);
    expect(result.mismatchedFrames).toBe(0);
  });

  test('a line cut off when the app closed is skipped, not fatal', () => {
    const { text } = recordSession([{ type: 'reps', count: 3, repMs: 3000 }]);
    const log = parseLog(text + '{"t":99999,"k":[0.5,0.');
    expect(log.badLines).toBe(1);
    expect(replayLog(log).replayedCount).toBe(3);
  });

  test('keypoints round-trip through the compact format', () => {
    const points = [
      { x: 0.123456789, y: 0.5, score: 0.98765 },
      { x: 1, y: 0, score: 0 },
    ];
    const frame = JSON.parse(frameLine(10, points, 0)) as { k: number[] };
    expect(unpackKeypoints(frame.k)).toEqual([
      { x: 0.12346, y: 0.5, score: 0.988 },
      { x: 1, y: 0, score: 0 },
    ]);
  });
});

/**
 * Replays a log shared from a device:
 *   REPLAY_LOG=/path/to/log.jsonl npx jest sessionLog
 */
const shared = process.env.REPLAY_LOG;
(shared ? test : test.skip)('replay a shared log (REPLAY_LOG)', () => {
  const log = parseLog(fs.readFileSync(shared as string, 'utf8'));
  const result = replayLog(log);
  const minutes = (t: number) => `${Math.floor(t / 60000)}:${String(Math.floor(t / 1000) % 60).padStart(2, '0')}`;
  console.log(
    [
      `Log from ${log.header.startedAt} (${log.header.platform}, app ${log.header.appVersion})`,
      `${result.frames} frames, ${log.badLines} unreadable lines`,
      `App showed ${result.recordedCount}, replay counted ${result.replayedCount}, ${result.mismatchedFrames} frames differ`,
      `Rep times: ${result.repTimes.map(minutes).join(' ')}`,
    ].join('\n'),
  );
});
