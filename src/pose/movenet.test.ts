/// <reference types="jest" />
import { MOVENET_KEYPOINTS, parseMoveNet, toTorsoPose } from './movenet';

/** Build a fake MoveNet output where landmark i is at y=i/100, x=i/200, score=0.9. */
function fakeOutput(): Float32Array {
  const out = new Float32Array(51);
  for (let i = 0; i < 17; i++) {
    out[i * 3] = i / 100;
    out[i * 3 + 1] = i / 200;
    out[i * 3 + 2] = 0.9;
  }
  return out;
}

describe('parseMoveNet', () => {
  it('reads [y, x, score] triples in MoveNet order', () => {
    const points = parseMoveNet(fakeOutput())!;
    expect(points).toHaveLength(17);
    const leftHip = points[MOVENET_KEYPOINTS.indexOf('leftHip')];
    expect(leftHip.y).toBeCloseTo(0.11);
    expect(leftHip.x).toBeCloseTo(0.055);
    expect(leftHip.score).toBeCloseTo(0.9);
  });

  it('rejects short or broken output', () => {
    expect(parseMoveNet(new Float32Array(10))).toBeNull();
    const bad = fakeOutput();
    bad[4] = NaN;
    expect(parseMoveNet(bad)).toBeNull();
  });
});

describe('toTorsoPose', () => {
  it('picks shoulders (5, 6) and hips (11, 12)', () => {
    const pose = toTorsoPose(parseMoveNet(fakeOutput())!);
    expect(pose.leftShoulder!.y).toBeCloseTo(0.05);
    expect(pose.rightShoulder!.y).toBeCloseTo(0.06);
    expect(pose.leftHip!.y).toBeCloseTo(0.11);
    expect(pose.rightHip!.y).toBeCloseTo(0.12);
  });
});
