/**
 * User settings, saved in a small file in the app's private storage so they
 * survive restarts.
 */
import { File, Paths } from 'expo-file-system';
import { useCallback, useState } from 'react';

import { DEFAULT_PLAN, type WorkoutPlan } from './workout';

export interface Settings {
  /** Say each new count out loud. */
  speakCount: boolean;
  /** Save a troubleshooting log (stick-figure points + counts, no video). */
  troubleshootingLog: boolean;
  /** Text-to-speech voice id, or null for the best available on-device voice. */
  voiceId: string | null;
  /** Seconds from tapping Start until counting begins. */
  countdownSeconds: number;
  /** Record sound with workout videos (needs microphone permission). */
  recordSound: boolean;
  /** Goal, time limit and rests for the next workout. */
  plan: WorkoutPlan;
}

export const COUNTDOWN_CHOICES = [5, 10, 15, 20, 30];

const DEFAULTS: Settings = {
  speakCount: false,
  troubleshootingLog: false,
  voiceId: null,
  countdownSeconds: 10,
  recordSound: false,
  plan: DEFAULT_PLAN,
};

const settingsFile = () => new File(Paths.document, 'settings.json');

function load(): Settings {
  try {
    const file = settingsFile();
    if (!file.exists) return DEFAULTS;
    return { ...DEFAULTS, ...(JSON.parse(file.textSync()) as Partial<Settings>) };
  } catch {
    return DEFAULTS;
  }
}

function save(settings: Settings) {
  try {
    const file = settingsFile();
    if (!file.exists) file.create();
    file.writeSync(JSON.stringify(settings));
  } catch {
    // Not being able to save a setting shouldn't interrupt a workout.
  }
}

export function useSettings(): [Settings, (change: Partial<Settings>) => void] {
  const [settings, setSettings] = useState(load);
  const update = useCallback(
    (change: Partial<Settings>) => {
      const next = { ...settings, ...change };
      save(next);
      setSettings(next);
    },
    [settings],
  );
  return [settings, update];
}
