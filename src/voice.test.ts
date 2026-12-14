/// <reference types="jest" />
import { VoiceQuality, type Voice } from 'expo-speech';

import { rankVoices } from './voice';

const v = (identifier: string, language: string, quality = VoiceQuality.Default): Voice => ({
  identifier,
  name: identifier,
  language,
  quality,
});

test('on-device English voices only, best first', () => {
  const ranked = rankVoices([
    v('en-gb-x-gba-local', 'en-GB'),
    v('en-us-x-tpf-network', 'en-US', VoiceQuality.Enhanced),
    v('de-de-x-nfh-local', 'de-DE', VoiceQuality.Enhanced),
    v('en-us-x-iol-local', 'en-US'),
    v('en-us-x-tpf-local', 'en-US', VoiceQuality.Enhanced),
  ]);
  expect(ranked.map((r) => r.id)).toEqual(['en-us-x-tpf-local', 'en-us-x-iol-local', 'en-gb-x-gba-local']);
  expect(ranked.map((r) => r.label)).toEqual([
    'Voice 1 (US, high quality)',
    'Voice 2 (US)',
    'Voice 3 (UK)',
  ]);
});
