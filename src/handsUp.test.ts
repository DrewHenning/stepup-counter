/// <reference types="jest" />
import { HandsUpGesture, handsAreUp } from './handsUp';
import type { Keypoint } from './repCounter';

/**
 * A simple standing figure, in image coordinates (y down), seen from
 * `distance` (bigger = smaller in the image). Wrists can be at the hips
 * (down), the shoulders, or above the head.
 */
function figure(wrists: 'down' | 'shoulders' | 'overhead' | 'one-up', distance = 1, score = 0.9): Keypoint[] {
  const s = 1 / distance;
  const p = (x: number, y: number): Keypoint => ({ x: 0.5 + x * s, y: 0.5 + y * s, score });
  const points: Keypoint[] = Array.from({ length: 17 }, () => p(0, 0));
  points[0] = p(0, -0.3); // nose
  points[5] = p(-0.08, -0.2); // shoulders
  points[6] = p(0.08, -0.2);
  points[11] = p(-0.06, 0.05); // hips
  points[12] = p(0.06, 0.05);
  const wristY = { down: 0.05, shoulders: -0.2, overhead: -0.42, 'one-up': 0.05 }[wrists];
  points[9] = p(-0.1, wrists === 'one-up' ? -0.42 : wristY);
  points[10] = p(0.1, wristY);
  return points;
}

describe('hands-up pose', () => {
  test('both hands above the head', () => {
    expect(handsAreUp(figure('overhead'))).toBe(true);
    expect(handsAreUp(figure('overhead', 3))).toBe(true);
  });

  test('not: hands down, at the shoulders, or only one hand up', () => {
    expect(handsAreUp(figure('down'))).toBe(false);
    expect(handsAreUp(figure('shoulders'))).toBe(false);
    expect(handsAreUp(figure('one-up'))).toBe(false);
  });

  test('not when the model is unsure or sees nobody', () => {
    expect(handsAreUp(figure('overhead', 1, 0.1))).toBe(false);
    expect(handsAreUp(null)).toBe(false);
  });
});

describe('hands-up gesture', () => {
  const FRAME = 1000 / 15;
  function feed(g: HandsUpGesture, pose: Keypoint[] | null, ms: number, t0: number) {
    const fired: number[] = [];
    for (let t = t0; t < t0 + ms; t += FRAME) if (g.update(pose, t)) fired.push(t);
    return fired;
  }

  test('fires once after holding for 1.5 s', () => {
    const g = new HandsUpGesture();
    const fired = feed(g, figure('overhead'), 4000, 0);
    expect(fired).toHaveLength(1);
    expect(fired[0]).toBeGreaterThanOrEqual(1500);
    expect(fired[0]).toBeLessThan(1600);
  });

  test('a quick raise (stretching, fixing hair) does not fire', () => {
    const g = new HandsUpGesture();
    let t = 0;
    for (let i = 0; i < 5; i++) {
      expect(feed(g, figure('overhead'), 1000, t)).toEqual([]);
      t += 1000;
      feed(g, figure('down'), 1000, t);
      t += 1000;
    }
  });

  test('a missed frame or two does not break the hold', () => {
    const g = new HandsUpGesture();
    feed(g, figure('overhead'), 800, 0);
    feed(g, null, 200, 800);
    expect(feed(g, figure('overhead'), 1000, 1000)).toHaveLength(1);
  });

  test('can fire again after lowering the hands', () => {
    const g = new HandsUpGesture();
    expect(feed(g, figure('overhead'), 2000, 0)).toHaveLength(1);
    feed(g, figure('down'), 1000, 2000);
    expect(feed(g, figure('overhead'), 2000, 3000)).toHaveLength(1);
  });
});
