/**
 * Spoken counts. Uses the device's own text-to-speech voices, and only ones
 * that work on the device: voices that need the internet are left out, so
 * the count never depends on a network connection.
 */
import * as Speech from 'expo-speech';
import { useEffect, useState } from 'react';

export interface VoiceChoice {
  id: string;
  /** Friendly name for the list, e.g. "Voice 2 (US, high quality)". */
  label: string;
}

/** Most of these come from Google's engine, whose ids say "network" or "local". */
const needsInternet = (v: Speech.Voice) => /network/i.test(v.identifier) || /network/i.test(v.name);

function region(language: string): string {
  const code = language.split(/[-_]/)[1]?.toUpperCase();
  const names: Record<string, string> = { US: 'US', GB: 'UK', AU: 'Australia', IN: 'India', CA: 'Canada', NG: 'Nigeria', IE: 'Ireland', ZA: 'South Africa' };
  return code ? (names[code] ?? code) : 'English';
}

/**
 * English on-device voices, best first: high quality before standard, and
 * US English before other accents.
 */
export function rankVoices(voices: Speech.Voice[]): VoiceChoice[] {
  const english = voices.filter((v) => /^en/i.test(v.language) && !needsInternet(v));
  const score = (v: Speech.Voice) =>
    (v.quality === Speech.VoiceQuality.Enhanced ? 0 : 2) + (/^en[-_]US/i.test(v.language) ? 0 : 1);
  return english
    .sort((a, b) => score(a) - score(b) || a.identifier.localeCompare(b.identifier))
    .map((v, i) => ({
      id: v.identifier,
      label: `Voice ${i + 1} (${region(v.language)}${v.quality === Speech.VoiceQuality.Enhanced ? ', high quality' : ''})`,
    }));
}

export function useVoices(): VoiceChoice[] {
  const [voices, setVoices] = useState<VoiceChoice[]>([]);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // On Android the list can be empty until the speech engine has started,
    // so try a few times.
    const load = async (attempt: number) => {
      let all: Speech.Voice[] = [];
      try {
        all = await Speech.getAvailableVoicesAsync();
      } catch {
        // Treated as empty.
      }
      if (cancelled) return;
      if (all.length > 0) setVoices(rankVoices(all));
      else if (attempt < 5) timer = setTimeout(() => void load(attempt + 1), 1000);
    };
    void load(1);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);
  return voices;
}

/** Say something now, cutting off anything still being said. */
export function say(text: string, voiceId: string | null) {
  Speech.stop();
  Speech.speak(text, voiceId ? { voice: voiceId } : {});
}
