/**
 * Generates synthetic pose frames of someone doing box step-ups in front of a
 * phone camera, for testing the rep counter without a real camera.
 *
 * Model: a pinhole camera at a fixed height looks horizontally at the athlete.
 * Stepping up raises the hips by the box height and moves the athlete a little
 * toward or away from the camera. Landmarks get random noise, and some frames
 * have low-confidence or missing landmarks.
 */
import type { Keypoint, TorsoPose } from '../repCounter';

export type Segment =
  /** `count` full step-ups, each taking `repMs` (or a random time in [min, max]). */
  | { type: 'reps'; count: number; repMs: number | [number, number] }
  /**
   * Stand still. On the box this is one rep with a long pause at the top:
   * step up, rest, step down.
   */
  | { type: 'rest'; ms: number; on: 'floor' | 'box' }
  /** Walk to a new spot at `distanceM` from the camera (e.g. another side of the box). */
  | { type: 'move'; distanceM: number; ms: number }
  /** Out of view: no pose detected. */
  | { type: 'hidden'; ms: number }
  /** Sway / bounce the hips up and down without stepping up. */
  | { type: 'sway'; ms: number; amplitudeM: number; periodMs: number }
  /**
   * One step-up with a stumble: the hips wobble by `size` (fraction of the
   * box height) for about `wobbleMs`. 'top': knees buckle on the box, then
   * straighten. 'descent': on the way down, catches himself and pushes back
   * up a bit. 'landing': lands off balance and bobs up and down on the floor.
   * 'crouch': lands off balance, drops into a crouch to catch himself, then
   * stands up.
   */
  | {
      type: 'stumble';
      where: 'top' | 'descent' | 'landing' | 'crouch';
      size: number;
      repMs: number;
      wobbleMs: number;
    };

export interface SimOptions {
  fps: number;
  seed: number;
  cameraHeightM: number;
  /** Focal length in image heights (1.0 ~ 53 degree vertical field of view). */
  focal: number;
  startDistanceM: number;
  hipHeightM: number;
  torsoM: number;
  boxHeightM: number;
  /** How far the athlete moves toward the camera when on the box (negative = away). */
  stepTowardCameraM: number;
  /** Standard deviation of landmark noise, in meters at the athlete. */
  noiseM: number;
  /** Chance per frame that a landmark has low confidence. */
  lowScoreChance: number;
}

export const DEFAULT_SIM: SimOptions = {
  fps: 15,
  seed: 1,
  cameraHeightM: 0.8,
  focal: 1.0,
  startDistanceM: 2.5,
  hipHeightM: 0.95,
  torsoM: 0.5,
  boxHeightM: 0.508, // 20 inches
  stepTowardCameraM: 0.3,
  noiseM: 0.01,
  lowScoreChance: 0.05,
};

export interface Frame {
  t: number;
  pose: TorsoPose | null;
  /** True number of completed reps so far (ground truth for tests). */
  reps: number;
  /** True height above the floor, as a fraction of the box height (1 = standing on the box). */
  elevation: number;
}

/** Small deterministic PRNG (mulberry32), so tests are repeatable. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

const ease = (x: number) => (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, x)))) / 2;

/** Elevation (0 = floor, 1 = on box) at fraction `p` through one rep. */
function repElevation(p: number): number {
  if (p < 0.35) return ease(p / 0.35); // step up
  if (p < 0.5) return 1; // stand tall on box
  if (p < 0.85) return 1 - ease((p - 0.5) / 0.35); // step down
  return 0; // both feet on floor
}

export function simulate(segments: Segment[], options: Partial<SimOptions> = {}): Frame[] {
  const o = { ...DEFAULT_SIM, ...options };
  const rand = rng(o.seed);
  const dtMs = 1000 / o.fps;
  const frames: Frame[] = [];

  let t = 0;
  let distance = o.startDistanceM;
  let elevation = 0; // carried over between segments
  let reps = 0;

  const emit = (extraHipM: number, visible: boolean) => {
    if (!visible) {
      frames.push({ t, pose: null, reps, elevation });
      t += dtMs;
      return;
    }
    const d = distance - o.stepTowardCameraM * elevation;
    const hipY = o.hipHeightM + o.boxHeightM * elevation + extraHipM;
    const shoulderY = hipY + o.torsoM;
    const point = (worldX: number, worldY: number): Keypoint => {
      const nx = gaussian(rand) * o.noiseM;
      const ny = gaussian(rand) * o.noiseM;
      return {
        x: 0.5 + (o.focal * (worldX + nx)) / d,
        y: 0.5 + (o.focal * (o.cameraHeightM - (worldY + ny))) / d,
        score: rand() < o.lowScoreChance ? 0.1 : 0.6 + 0.4 * rand(),
      };
    };
    frames.push({
      t,
      reps,
      elevation,
      pose: {
        leftShoulder: point(-0.2, shoulderY),
        rightShoulder: point(0.2, shoulderY),
        leftHip: point(-0.15, hipY),
        rightHip: point(0.15, hipY),
      },
    });
    t += dtMs;
  };

  for (const seg of segments) {
    switch (seg.type) {
      case 'reps':
        for (let r = 0; r < seg.count; r++) {
          const repMs = Array.isArray(seg.repMs)
            ? seg.repMs[0] + rand() * (seg.repMs[1] - seg.repMs[0])
            : seg.repMs;
          const start = t;
          while (t - start < repMs) {
            elevation = repElevation((t - start) / repMs);
            emit(0, true);
          }
          elevation = 0;
          reps += 1;
        }
        break;
      case 'stumble': {
        const center = { top: 0.42, descent: 0.62, landing: 0.92, crouch: 0.92 }[seg.where];
        const sign = seg.where === 'top' || seg.where === 'crouch' ? -1 : 1;
        const start = t;
        // Make room after the landing for the wobble to finish.
        const total = seg.repMs + (center > 0.85 ? seg.wobbleMs : 0);
        while (t - start < total) {
          const e = t - start;
          const base = e < seg.repMs ? repElevation(e / seg.repMs) : 0;
          const x = (e - center * seg.repMs) / seg.wobbleMs + 0.5; // 0..1 across the wobble
          const bump = x > 0 && x < 1 ? sign * seg.size * Math.sin(Math.PI * x) : 0;
          // Hips can only go below standing height by crouching.
          elevation = seg.where === 'crouch' ? base + bump : Math.max(0, base + bump);
          emit(0, true);
        }
        elevation = 0;
        reps += 1;
        break;
      }
      case 'rest': {
        if (seg.on === 'floor') {
          elevation = 0;
          const end = t + seg.ms;
          while (t < end) emit(0, true);
          break;
        }
        // Step up, rest on top, step down (1.2 s each way).
        const start = t;
        const total = seg.ms + 2400;
        while (t - start < total) {
          const e = t - start;
          elevation = e < 1200 ? ease(e / 1200) : e < 1200 + seg.ms ? 1 : 1 - ease((e - 1200 - seg.ms) / 1200);
          emit(0, true);
        }
        elevation = 0;
        reps += 1;
        break;
      }
      case 'move': {
        const from = distance;
        const start = t;
        while (t - start < seg.ms) {
          const p = (t - start) / seg.ms;
          distance = from + (seg.distanceM - from) * ease(p);
          // Walking bounce: about 3 cm, two steps per second.
          emit(0.03 * Math.sin((2 * Math.PI * (t - start)) / 500), true);
        }
        distance = seg.distanceM;
        break;
      }
      case 'hidden': {
        const end = t + seg.ms;
        while (t < end) emit(0, false);
        break;
      }
      case 'sway': {
        const start = t;
        while (t - start < seg.ms) {
          emit(seg.amplitudeM * Math.sin((2 * Math.PI * (t - start)) / seg.periodMs), true);
        }
        break;
      }
    }
  }
  return frames;
}
