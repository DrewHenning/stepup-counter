/**
 * User settings, saved in a small file in the app's private storage so they
 * survive restarts.
 */
import { File, Paths } from 'expo-file-system';
import { useCallback, useState } from 'react';

export interface Settings {
  /** Say each new count out loud. */
  speakCount: boolean;
  /** Save a troubleshooting log (stick-figure points + counts, no video). */
  troubleshootingLog: boolean;
}

const DEFAULTS: Settings = {
  speakCount: false,
  troubleshootingLog: false,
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
