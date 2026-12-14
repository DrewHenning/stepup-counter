/**
 * Writes the troubleshooting log (see sessionLog.ts) to the app's private
 * storage, and finds and shares saved logs.
 *
 * Lines are collected in memory and added to the file every few seconds,
 * which is cheap enough for a 90-minute session (roughly 20 MB of text).
 * Only the newest few logs are kept.
 */
import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import type { Keypoint } from './repCounter';
import { eventLine, frameLine, headerLine } from './sessionLog';

const KEEP_LOGS = 5;
const FLUSH_EVERY_MS = 3000;

const logsDir = () => new Directory(Paths.document, 'logs');

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

export class SessionLogWriter {
  private readonly file: File;
  private readonly startMs: number;
  private pending: string[] = [];
  private timer: ReturnType<typeof setInterval>;

  constructor() {
    this.startMs = Date.now();
    const dir = logsDir();
    if (!dir.exists) dir.create({ intermediates: true });
    this.file = new File(dir, `stepup-log_${stamp(this.startMs)}.jsonl`);
    this.file.create();
    this.pending.push(
      headerLine({
        startMs: this.startMs,
        appVersion: Constants.expoConfig?.version ?? 'unknown',
        platform: `${Platform.OS} ${Platform.Version}`,
      }),
    );
    this.timer = setInterval(() => this.flush(), FLUSH_EVERY_MS);
    pruneOldLogs();
  }

  /** `counting` is false before Start and during the countdown. */
  frame(nowMs: number, points: Keypoint[] | null, count: number, counting = true) {
    this.pending.push(frameLine(nowMs - this.startMs, points, count, counting));
  }

  adjust(nowMs: number, delta: number) {
    this.pending.push(eventLine(nowMs - this.startMs, { e: 'adjust', d: delta }));
  }

  reset(nowMs: number) {
    this.pending.push(eventLine(nowMs - this.startMs, { e: 'reset' }));
  }

  resume(nowMs: number) {
    this.pending.push(eventLine(nowMs - this.startMs, { e: 'resume' }));
  }

  flush() {
    if (this.pending.length === 0) return;
    const chunk = this.pending.join('\n') + '\n';
    this.pending = [];
    try {
      this.file.writeSync(chunk, { append: true });
    } catch {
      // Out of space or similar: drop this chunk rather than disturb the workout.
    }
  }

  close() {
    clearInterval(this.timer);
    this.flush();
  }
}

/** Saved logs, newest first. */
export function listLogs(): File[] {
  const dir = logsDir();
  if (!dir.exists) return [];
  return dir
    .list()
    .filter((f): f is File => f instanceof File && f.name.endsWith('.jsonl'))
    .sort((a, b) => (a.name < b.name ? 1 : -1));
}

function pruneOldLogs() {
  for (const old of listLogs().slice(KEEP_LOGS)) {
    try {
      old.delete();
    } catch {
      // Ignore: it will be tried again next time.
    }
  }
}

/** Opens the share menu for the newest log. Returns false if there is none. */
export async function shareLatestLog(): Promise<boolean> {
  const [latest] = listLogs();
  if (!latest) return false;
  await Sharing.shareAsync(latest.uri, { mimeType: 'text/plain', dialogTitle: 'Share troubleshooting log' });
  return true;
}
