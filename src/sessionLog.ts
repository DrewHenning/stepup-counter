/**
 * Troubleshooting log: a small text record of what the counter saw.
 *
 * It holds the stick-figure points from each camera frame and the count, but
 * no images. Replaying a log through the counter reproduces the session
 * exactly, which makes counting bugs found on a real device easy to study.
 *
 * Format: JSON Lines (one JSON object per line).
 *   line 1:   {"type":"header", ...}                    session details
 *   frames:   {"t":ms,"k":[x,y,score, ...]|null,"c":n}  t is ms since start
 *             plus "p":1 while not counting (before Start, during the countdown)
 *   events:   {"t":ms,"e":"adjust","d":1}, {"t":ms,"e":"reset"}, or
 *             {"t":ms,"e":"resume"} (counting again after a rest or pause)
 *
 * This file is plain logic with no device APIs, so it runs in tests.
 */
import { toTorsoPose } from './pose/movenet';
import { DEFAULT_OPTIONS, type Keypoint, RepCounter, type RepCounterOptions } from './repCounter';

export const LOG_VERSION = 1;

export interface LogHeader {
  type: 'header';
  version: number;
  /** Wall-clock start time, ms since 1970. Frame times are relative to this. */
  startMs: number;
  startedAt: string;
  appVersion: string;
  platform: string;
  options: RepCounterOptions;
}

export interface LogFrame {
  t: number;
  /** Keypoints as a flat [x, y, score, x, y, score, ...] list, or null. */
  k: number[] | null;
  /** The count the app showed after this frame. */
  c: number;
  /** 1 while not counting (waiting to start, or counting down). */
  p?: 1;
}

export type LogEvent = { t: number; e: 'adjust'; d: number } | { t: number; e: 'reset' } | { t: number; e: 'resume' };

export type LogEntry = LogFrame | LogEvent;

const round = (v: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
};

export function headerLine(info: Omit<LogHeader, 'type' | 'version' | 'startedAt' | 'options'> & {
  options?: RepCounterOptions;
}): string {
  const header: LogHeader = {
    type: 'header',
    version: LOG_VERSION,
    startMs: info.startMs,
    startedAt: new Date(info.startMs).toISOString(),
    appVersion: info.appVersion,
    platform: info.platform,
    options: info.options ?? DEFAULT_OPTIONS,
  };
  return JSON.stringify(header);
}

/**
 * The keypoints, rounded so the log stays small. Rounding to 1/100,000 of
 * the image is far below what the pose model can resolve.
 */
export function frameLine(t: number, points: Keypoint[] | null, count: number, counting = true): string {
  const k = points ? points.flatMap((p) => [round(p.x, 5), round(p.y, 5), round(p.score, 3)]) : null;
  const frame: LogFrame = { t: Math.round(t), k, c: count };
  if (!counting) frame.p = 1;
  return JSON.stringify(frame);
}

export function eventLine(t: number, event: { e: 'adjust'; d: number } | { e: 'reset' } | { e: 'resume' }): string {
  return JSON.stringify({ t: Math.round(t), ...event });
}

export function unpackKeypoints(k: number[]): Keypoint[] {
  const points: Keypoint[] = [];
  for (let i = 0; i + 2 < k.length; i += 3) points.push({ x: k[i], y: k[i + 1], score: k[i + 2] });
  return points;
}

export interface ParsedLog {
  header: LogHeader;
  entries: LogEntry[];
  /** Lines that could not be read (for example, cut off when the app closed). */
  badLines: number;
}

export function parseLog(text: string): ParsedLog {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  if (lines.length === 0) throw new Error('The log is empty.');
  const header = JSON.parse(lines[0]) as LogHeader;
  if (header.type !== 'header') throw new Error('The log does not start with a header line.');
  const entries: LogEntry[] = [];
  let badLines = 0;
  for (const line of lines.slice(1)) {
    try {
      entries.push(JSON.parse(line) as LogEntry);
    } catch {
      badLines += 1;
    }
  }
  return { header, entries, badLines };
}

export interface ReplayResult {
  frames: number;
  /** Final count shown in the app. */
  recordedCount: number;
  /** Final count from replaying the log through the counter. */
  replayedCount: number;
  /** Frames where the replayed count differs from what the app showed. */
  mismatchedFrames: number;
  /** Time (ms since start) of each rep the replay counted. */
  repTimes: number[];
}

/**
 * Feeds a log through a fresh counter. Pass `options` to try different
 * counter settings on the same recording.
 */
export function replayLog(log: ParsedLog, options: Partial<RepCounterOptions> = log.header.options): ReplayResult {
  const counter = new RepCounter(options);
  let frames = 0;
  let recordedCount = 0;
  let mismatchedFrames = 0;
  let last = 0;
  const repTimes: number[] = [];
  for (const entry of log.entries) {
    const t = log.header.startMs + entry.t;
    if ('e' in entry) {
      if (entry.e === 'adjust') counter.adjust(entry.d);
      else if (entry.e === 'resume') counter.resume();
      else counter.reset();
      last = counter.getState().count;
      continue;
    }
    frames += 1;
    if (entry.p) {
      // The app wasn't counting yet: these frames didn't reach the counter.
      recordedCount = entry.c;
      continue;
    }
    const pose = entry.k ? toTorsoPose(unpackKeypoints(entry.k)) : null;
    const { count } = counter.update(pose, t);
    if (count > last) repTimes.push(entry.t);
    last = count;
    recordedCount = entry.c;
    if (count !== entry.c) mismatchedFrames += 1;
  }
  return { frames, recordedCount, replayedCount: counter.getState().count, mismatchedFrames, repTimes };
}
