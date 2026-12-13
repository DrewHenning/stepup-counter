/**
 * Helpers for the MoveNet SinglePose model's output.
 *
 * MoveNet returns 17 landmarks, each as [y, x, score], with y and x in 0..1
 * relative to the (192x192) input image. Flat layout: 17 * 3 = 51 numbers.
 */
import type { Keypoint, TorsoPose } from '../repCounter';

export const MOVENET_INPUT_SIZE = 192;
export const MOVENET_KEYPOINT_COUNT = 17;

/** Landmark order in MoveNet's output. */
export const MOVENET_KEYPOINTS = [
  'nose',
  'leftEye',
  'rightEye',
  'leftEar',
  'rightEar',
  'leftShoulder',
  'rightShoulder',
  'leftElbow',
  'rightElbow',
  'leftWrist',
  'rightWrist',
  'leftHip',
  'rightHip',
  'leftKnee',
  'rightKnee',
  'leftAnkle',
  'rightAnkle',
] as const;

export type MoveNetKeypointName = (typeof MOVENET_KEYPOINTS)[number];

/** Pairs of landmarks to connect when drawing a stick figure. */
export const MOVENET_BONES: [MoveNetKeypointName, MoveNetKeypointName][] = [
  ['leftShoulder', 'rightShoulder'],
  ['leftShoulder', 'leftElbow'],
  ['leftElbow', 'leftWrist'],
  ['rightShoulder', 'rightElbow'],
  ['rightElbow', 'rightWrist'],
  ['leftShoulder', 'leftHip'],
  ['rightShoulder', 'rightHip'],
  ['leftHip', 'rightHip'],
  ['leftHip', 'leftKnee'],
  ['leftKnee', 'leftAnkle'],
  ['rightHip', 'rightKnee'],
  ['rightKnee', 'rightAnkle'],
];

/** Parse MoveNet's flat output into 17 named landmarks. Returns null if malformed. */
export function parseMoveNet(output: ArrayLike<number>): Keypoint[] | null {
  if (output.length < MOVENET_KEYPOINT_COUNT * 3) return null;
  const points: Keypoint[] = [];
  for (let i = 0; i < MOVENET_KEYPOINT_COUNT; i++) {
    const y = output[i * 3];
    const x = output[i * 3 + 1];
    const score = output[i * 3 + 2];
    if (![x, y, score].every(Number.isFinite)) return null;
    points.push({ x, y, score });
  }
  return points;
}

/** Pick out the landmarks the rep counter uses. */
export function toTorsoPose(points: Keypoint[]): TorsoPose {
  const at = (name: MoveNetKeypointName) => points[MOVENET_KEYPOINTS.indexOf(name)];
  return {
    leftShoulder: at('leftShoulder'),
    rightShoulder: at('rightShoulder'),
    leftHip: at('leftHip'),
    rightHip: at('rightHip'),
  };
}
