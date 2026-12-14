/**
 * The main screen: the front camera watches the athlete, and the rep count
 * fills the screen so it can be read at a glance from the box.
 */
import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useMicrophonePermission,
} from 'react-native-vision-camera';

import { HandsUpGesture } from '../handsUp';
import { toTorsoPose } from '../pose/movenet';
import { usePoseDetection } from '../pose/usePoseDetection';
import { formatMinutes } from '../recording/storage';
import { useVideoRecording } from '../recording/useVideoRecording';
import { type Keypoint, RepCounter, type RepCounterState } from '../repCounter';
import { SessionLogWriter, shareLatestLog } from '../sessionLogWriter';
import { COUNTDOWN_CHOICES, type Settings, useSettings } from '../settings';
import { say, type VoiceChoice, useVoices } from '../voice';
import { SkeletonView } from './SkeletonView';

const COLORS = {
  background: '#000',
  text: '#fff',
  dim: 'rgba(255,255,255,0.6)',
  good: '#4ade80',
  warn: '#fbbf24',
  bad: '#f87171',
  button: 'rgba(255,255,255,0.15)',
  record: '#dc2626',
};

export function WorkoutScreen() {
  useKeepAwake();
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission();
  const device = useCameraDevice('front');

  useEffect(() => {
    if (!hasPermission && canRequestPermission) requestPermission();
  }, [hasPermission, canRequestPermission, requestPermission]);

  if (!hasPermission) {
    return (
      <Centered>
        <Text style={styles.message}>
          Step-Up Counter needs the camera to see your step-ups. Video stays on this device: it is only saved
          if you tap Record, and it is never sent anywhere.
        </Text>
        {canRequestPermission ? (
          <BigButton label="Allow camera" onPress={requestPermission} />
        ) : (
          <Text style={styles.hint}>Turn on camera access for Step-Up Counter in your device settings.</Text>
        )}
      </Centered>
    );
  }
  if (device == null) {
    return (
      <Centered>
        <Text style={styles.message}>No front camera found on this device.</Text>
      </Centered>
    );
  }
  return <Workout device={device} />;
}

/**
 * The workout has three stages:
 * - ready: watching but not counting, so setting up (walking to the box,
 *   putting on the ruck) can't add reps. Start with the button, or hands-free
 *   by holding both hands above your head.
 * - countdown: time to get to the box.
 * - counting.
 */
type Stage = { kind: 'ready' } | { kind: 'countdown'; goAt: number } | { kind: 'counting' };

/** Hands-free start is quicker: the athlete is already at the box. */
const HANDS_UP_COUNTDOWN_S = 3;

function Workout({ device }: { device: NonNullable<ReturnType<typeof useCameraDevice>> }) {
  const [counter] = useState(() => new RepCounter());
  const [gesture] = useState(() => new HandsUpGesture());
  const [state, setState] = useState<RepCounterState>(() => counter.getState());
  const [stage, setStageState] = useState<Stage>({ kind: 'ready' });
  const stageRef = useRef<Stage>(stage);
  const setStage = useCallback((next: Stage) => {
    stageRef.current = next;
    setStageState(next);
  }, []);
  const [handsProgress, setHandsProgress] = useState(0);
  const [points, setPoints] = useState<Keypoint[] | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [settings, updateSettings] = useSettings();
  const [showMore, setShowMore] = useState(false);
  const recording = useVideoRecording({ withSound: settings.recordSound });
  const voices = useVoices();
  const voiceId = voices.find((v) => v.id === settings.voiceId)?.id ?? voices[0]?.id ?? null;

  const speak = useCallback(
    (text: string) => {
      if (settings.speakCount) say(text, voiceId);
    },
    [settings.speakCount, voiceId],
  );

  // Troubleshooting log: open while the setting is on.
  const logRef = useRef<SessionLogWriter | null>(null);
  useEffect(() => {
    if (!settings.troubleshootingLog) return;
    let writer: SessionLogWriter | null = null;
    try {
      writer = new SessionLogWriter();
    } catch {
      return;
    }
    logRef.current = writer;
    return () => {
      writer.close();
      if (logRef.current === writer) logRef.current = null;
    };
  }, [settings.troubleshootingLog]);

  const [secondsLeft, setSecondsLeft] = useState(0);
  const startCountdown = useCallback(
    (seconds: number) => {
      setSecondsLeft(seconds);
      setStage({ kind: 'countdown', goAt: Date.now() + seconds * 1000 });
      speak(seconds > 3 ? `Starting in ${seconds} seconds` : String(seconds));
    },
    [setStage, speak],
  );

  // Countdown: say the last few seconds, then start counting from zero.
  useEffect(() => {
    if (stage.kind !== 'countdown') return;
    let lastSaid = Math.ceil((stage.goAt - Date.now()) / 1000);
    const timer = setInterval(() => {
      const now = Date.now();
      const left = Math.ceil((stage.goAt - now) / 1000);
      if (left <= 0) {
        clearInterval(timer);
        counter.reset();
        logRef.current?.reset(now);
        setState(counter.getState());
        setStage({ kind: 'counting' });
        speak('Go');
        return;
      }
      setSecondsLeft(left);
      if (left !== lastSaid) {
        lastSaid = left;
        if (left <= 3) speak(String(left));
      }
    }, 100);
    return () => clearInterval(timer);
  }, [stage, counter, setStage, speak]);

  // Say each new count out loud.
  const spokenRef = useRef(state.count);
  useEffect(() => {
    if (state.count === spokenRef.current) return;
    spokenRef.current = state.count;
    if (stageRef.current.kind === 'counting') speak(String(state.count));
  }, [state.count, speak]);

  // Diagnostics: how many frames per second the pose model processes.
  const rateRef = useRef({ windowStart: 0, frames: 0 });
  const [fps, setFps] = useState(0);

  const onPose = useCallback(
    (pts: Keypoint[] | null) => {
      const now = Date.now();
      const current = stageRef.current;
      if (current.kind === 'counting') {
        const next = counter.update(pts ? toTorsoPose(pts) : null, now);
        logRef.current?.frame(now, pts, next.count);
        setState(next);
      } else {
        logRef.current?.frame(now, pts, counter.getState().count, false);
        if (current.kind === 'ready') {
          if (gesture.update(pts, now)) startCountdown(HANDS_UP_COUNTDOWN_S);
          setHandsProgress(gesture.progress(now));
        }
      }
      setPoints(pts);
      const rate = rateRef.current;
      rate.frames += 1;
      if (now - rate.windowStart >= 1000) {
        setFps(rate.windowStart === 0 ? 0 : Math.round((rate.frames * 1000) / (now - rate.windowStart)));
        rate.windowStart = now;
        rate.frames = 0;
      }
    },
    [counter, gesture, startCountdown],
  );
  const { frameOutput, status } = usePoseDetection(onPose);

  const { width, height } = useWindowDimensions();
  const countSize = Math.min(width * 0.5, height * 0.32);

  const adjust = (delta: number) => {
    // Before counting starts, the count is about to be reset to 0 anyway.
    if (stageRef.current.kind !== 'counting') return;
    counter.adjust(delta);
    logRef.current?.adjust(Date.now(), delta);
    setState(counter.getState());
  };
  /** Back to "ready": stop counting until the next Start. */
  const restart = () => {
    counter.reset();
    logRef.current?.reset(Date.now());
    setState(counter.getState());
    setHandsProgress(0);
    setStage({ kind: 'ready' });
  };
  const outputs = recording.videoOutput ? [frameOutput, recording.videoOutput] : [frameOutput];

  let middle: React.ReactNode;
  if (stage.kind === 'ready') {
    middle = (
      <View style={styles.startColumn}>
        <Pressable
          onPress={() => startCountdown(settings.countdownSeconds)}
          accessibilityRole="button"
          accessibilityLabel={`Start counting in ${settings.countdownSeconds} seconds`}
          style={({ pressed }) => [styles.startButton, pressed && { opacity: 0.6 }]}
        >
          <Text style={styles.startButtonText}>Start</Text>
        </Pressable>
        <Text style={styles.hint}>Counting starts {settings.countdownSeconds} seconds after you tap Start.</Text>
      </View>
    );
  } else if (stage.kind === 'countdown') {
    middle = (
      <Text
        style={[styles.count, styles.countdown, { fontSize: countSize, lineHeight: countSize * 1.1 }]}
        accessibilityLabel={`Starting in ${secondsLeft}`}
      >
        {secondsLeft}
      </Text>
    );
  } else {
    middle = (
      <Text
        style={[styles.count, { fontSize: countSize, lineHeight: countSize * 1.1 }]}
        adjustsFontSizeToFit
        numberOfLines={1}
        accessibilityLabel={`${state.count} reps`}
      >
        {state.count}
      </Text>
    );
  }

  return (
    <View style={styles.fill}>
      <Camera
        style={StyleSheet.absoluteFill}
        device={device}
        isActive
        outputs={outputs}
        constraints={[{ fps: 15 }]}
        mirrorMode="on"
        onConfigured={recording.onCameraConfigured}
        onError={(e) => setCameraError(e.message)}
      />
      <View style={[StyleSheet.absoluteFill, styles.dimmer]} />

      <View style={styles.top}>
        <View style={styles.toolbar}>
          <ToolbarButton
            label={settings.speakCount ? 'Voice: On' : 'Voice: Off'}
            active={settings.speakCount}
            onPress={() => updateSettings({ speakCount: !settings.speakCount })}
            accessibilityLabel={settings.speakCount ? 'Stop saying the count out loud' : 'Say the count out loud'}
          />
          <RecordButton recording={recording} />
          <ToolbarButton label="More" onPress={() => setShowMore(true)} />
        </View>
        <StatusLine
          state={state}
          stage={stage.kind}
          handsProgress={handsProgress}
          detection={status.state === 'error' ? status.message : status.state}
          cameraError={cameraError}
        />
        {recording.message ? (
          <Pressable onPress={recording.clearMessage}>
            <Text style={styles.notice}>{recording.message} (tap to hide)</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.middle}>
        <LevelBar level={stage.kind === 'counting' ? state.level : null} phase={state.phase} />
        {middle}
        {showSkeleton ? (
          <View style={styles.skeletonColumn}>
            <SkeletonView points={points} size={Math.min(width, height) * 0.28} />
            <Text style={styles.diagnostics}>{diagnostics(fps, points)}</Text>
          </View>
        ) : (
          <View />
        )}
      </View>

      <View style={styles.bottom}>
        <BigButton label="−" onPress={() => adjust(-1)} accessibilityLabel="Remove one rep" />
        <View style={styles.bottomMiddle}>
          <Pressable onLongPress={restart} delayLongPress={800} style={styles.smallButton}>
            <Text style={styles.smallButtonText}>Hold to restart</Text>
          </Pressable>
          <Pressable onPress={() => setShowSkeleton((s) => !s)} style={styles.smallButton}>
            <Text style={styles.smallButtonText}>{showSkeleton ? 'Hide figure' : 'Show figure'}</Text>
          </Pressable>
        </View>
        <BigButton label="+" onPress={() => adjust(+1)} accessibilityLabel="Add one rep" />
      </View>

      {recording.limitedSpace ? (
        <View style={[StyleSheet.absoluteFill, styles.panelBackdrop]}>
          <View style={styles.panel}>
            <Text style={styles.panelTitle}>Not much storage left</Text>
            <Text style={styles.panelText}>
              There is room for about {formatMinutes(recording.limitedSpace.minutes)} of video. A full Chad 1000x
              can take 90 minutes. If storage runs out, recording stops and saves the video so far, and counting
              keeps going.
            </Text>
            <ToolbarButton
              label={`Record ${formatMinutes(recording.limitedSpace.minutes)}`}
              onPress={() => recording.start(true)}
            />
            <ToolbarButton label="Cancel" onPress={recording.cancelLimited} />
          </View>
        </View>
      ) : null}

      {showMore ? (
        <MorePanel
          settings={settings}
          updateSettings={updateSettings}
          voices={voices}
          voiceId={voiceId}
          onClose={() => setShowMore(false)}
        />
      ) : null}
    </View>
  );
}

function ToolbarButton({
  label,
  onPress,
  active = false,
  color,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  active?: boolean;
  color?: string;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [
        styles.toolbarButton,
        active && styles.toolbarButtonActive,
        color != null && { backgroundColor: color },
        pressed && { opacity: 0.6 },
      ]}
    >
      <Text style={[styles.toolbarButtonText, active && styles.toolbarButtonTextActive]}>{label}</Text>
    </Pressable>
  );
}

function RecordButton({ recording }: { recording: ReturnType<typeof useVideoRecording> }) {
  const elapsed = useElapsed(recording.startedAt);
  switch (recording.phase) {
    case 'idle':
      return <ToolbarButton label="● Record" onPress={() => recording.start()} accessibilityLabel="Record video" />;
    case 'starting':
      return <ToolbarButton label="Starting…" onPress={() => {}} />;
    case 'recording':
      return (
        <ToolbarButton
          label={`■ Stop  ${elapsed}`}
          onPress={recording.stop}
          color={COLORS.record}
          accessibilityLabel="Stop recording and save the video"
        />
      );
    case 'saving':
      return <ToolbarButton label="Saving…" onPress={() => {}} />;
  }
}

/** Ticks once a second while recording. */
function useElapsed(startedAt: number | null): string {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt == null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  if (startedAt == null) return '';
  const s = Math.max(0, Math.floor((now - startedAt) / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}` : `${Math.floor(s / 60)}:${p(s % 60)}`;
}

function MorePanel({
  settings,
  updateSettings,
  voices,
  voiceId,
  onClose,
}: {
  settings: Settings;
  updateSettings: (change: Partial<Settings>) => void;
  voices: VoiceChoice[];
  voiceId: string | null;
  onClose: () => void;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [soundNote, setSoundNote] = useState<string | null>(null);
  const microphone = useMicrophonePermission();

  const share = async () => {
    try {
      const shared = await shareLatestLog();
      if (!shared) setNote('No log saved yet. Turn the log on, do some reps, then share.');
    } catch (e) {
      setNote(`Could not share: ${(e as Error).message}`);
    }
  };

  const toggleSound = async () => {
    setSoundNote(null);
    if (settings.recordSound) {
      updateSettings({ recordSound: false });
      return;
    }
    const granted = microphone.hasPermission || (await microphone.requestPermission());
    if (granted) updateSettings({ recordSound: true });
    else setSoundNote('Sound needs microphone access. You can allow it in the device settings for Step-Up Counter.');
  };

  const nextCountdown =
    COUNTDOWN_CHOICES[(COUNTDOWN_CHOICES.indexOf(settings.countdownSeconds) + 1) % COUNTDOWN_CHOICES.length];

  return (
    <View style={[StyleSheet.absoluteFill, styles.panelBackdrop]}>
      <View style={styles.panel}>
        <ScrollView contentContainerStyle={styles.panelContent}>
          <Text style={styles.panelTitle}>Start</Text>
          <ToolbarButton
            label={`Countdown after tapping Start: ${settings.countdownSeconds} s`}
            onPress={() => updateSettings({ countdownSeconds: nextCountdown })}
          />
          <Text style={styles.panelText}>
            Already at the box? Hold both hands above your head for 2 seconds to start without touching the
            screen.
          </Text>

          <Text style={styles.panelTitle}>Voice</Text>
          {voices.length === 0 ? (
            <Text style={styles.panelText}>No on-device voices found.</Text>
          ) : (
            voices.slice(0, 8).map((v) => (
              <ToolbarButton
                key={v.id}
                label={v.label}
                active={v.id === voiceId}
                onPress={() => {
                  updateSettings({ voiceId: v.id });
                  say('Rep 25', v.id);
                }}
              />
            ))
          )}
          <Text style={styles.panelText}>
            Tap a voice to hear it. For more natural voices, open the device Settings, search for
            “Text-to-speech”, choose Google’s speech engine, and download a high-quality English voice. Only
            voices that work without the internet are listed.
          </Text>

          <Text style={styles.panelTitle}>Video</Text>
          <ToolbarButton
            label={settings.recordSound ? 'Record sound: On' : 'Record sound: Off'}
            active={settings.recordSound}
            onPress={() => void toggleSound()}
          />
          <Text style={styles.panelText}>
            With sound and Voice both on, the video has the spoken count on it, so anyone checking the video can
            hear each rep counted.
          </Text>
          {soundNote ? <Text style={styles.notice}>{soundNote}</Text> : null}

          <Text style={styles.panelTitle}>Troubleshooting</Text>
          <Text style={styles.panelText}>
            If the counter makes mistakes, turn on the troubleshooting log, do a set, then share the log with the
            developer. It saves only the stick-figure movement and the count, never video. The last 5 logs are
            kept on this device.
          </Text>
          <ToolbarButton
            label={settings.troubleshootingLog ? 'Troubleshooting log: On' : 'Troubleshooting log: Off'}
            active={settings.troubleshootingLog}
            onPress={() => updateSettings({ troubleshootingLog: !settings.troubleshootingLog })}
          />
          <ToolbarButton label="Share latest log" onPress={() => void share()} />
          {note ? <Text style={styles.panelText}>{note}</Text> : null}
        </ScrollView>
        <ToolbarButton label="Close" onPress={onClose} />
      </View>
    </View>
  );
}

/** One-line technical readout to help diagnose problems during testing. */
function diagnostics(fps: number, points: Keypoint[] | null): string {
  if (!points) return `${fps} fps · no pose`;
  const hips = toTorsoPose(points);
  const hipScore = Math.max(hips.leftHip?.score ?? 0, hips.rightHip?.score ?? 0);
  const hipY = ((hips.leftHip?.y ?? 0) + (hips.rightHip?.y ?? 0)) / 2;
  return `${fps} fps · hips ${Math.round(hipScore * 100)}% · height ${Math.round((1 - hipY) * 100)}`;
}

function StatusLine({
  state,
  stage,
  handsProgress,
  detection,
  cameraError,
}: {
  state: RepCounterState;
  stage: Stage['kind'];
  handsProgress: number;
  detection: string;
  cameraError: string | null;
}) {
  let color = COLORS.warn;
  let text: string;
  if (cameraError) {
    color = COLORS.bad;
    text = `Camera problem: ${cameraError}`;
  } else if (detection === 'loading') {
    text = 'Starting…';
  } else if (detection !== 'ready') {
    color = COLORS.bad;
    text = detection;
  } else if (stage === 'ready') {
    color = COLORS.good;
    text =
      handsProgress > 0
        ? `Hold your hands up… ${Math.round(handsProgress * 100)}%`
        : 'Tap Start, or hold both hands above your head to start.';
  } else if (stage === 'countdown') {
    color = COLORS.good;
    text = 'Get ready on the box…';
  } else if (!state.tracking) {
    text = 'Can’t see you. Make sure your shoulders and hips are in view.';
  } else if (state.count === 0 && state.phase !== 'up') {
    color = COLORS.good;
    text = 'Ready. Start stepping up!';
  } else {
    color = COLORS.good;
    text = state.phase === 'up' ? 'On the box' : 'Counting';
  }
  return (
    <View style={styles.statusRow}>
      <View style={[styles.statusDot, { backgroundColor: color }]} />
      <Text style={styles.statusText} numberOfLines={2}>
        {text}
      </Text>
    </View>
  );
}

/** Vertical bar: where the hips are between floor (bottom) and box (top). */
function LevelBar({ level, phase }: { level: number | null; phase: RepCounterState['phase'] }) {
  const clamped = level == null ? 0 : Math.max(0, Math.min(1, level));
  return (
    <View style={styles.levelTrack}>
      <View
        style={[
          styles.levelFill,
          { height: `${clamped * 100}%`, backgroundColor: phase === 'up' ? COLORS.good : COLORS.dim },
        ]}
      />
    </View>
  );
}

function BigButton({
  label,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [styles.bigButton, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.bigButtonText}>{label}</Text>
    </Pressable>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <View style={[styles.fill, styles.centered]}>{children}</View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: COLORS.background },
  centered: { alignItems: 'center', justifyContent: 'center', padding: 32, gap: 24 },
  dimmer: { backgroundColor: 'rgba(0,0,0,0.55)' },
  message: { color: COLORS.text, fontSize: 22, textAlign: 'center' },
  hint: { color: COLORS.dim, fontSize: 18, textAlign: 'center' },
  top: { paddingTop: 40, paddingHorizontal: 24, gap: 16 },
  toolbar: { flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  toolbarButton: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 24,
    backgroundColor: COLORS.button,
    alignItems: 'center',
  },
  toolbarButtonActive: { backgroundColor: COLORS.good },
  toolbarButtonText: { color: COLORS.text, fontSize: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  toolbarButtonTextActive: { color: '#000' },
  notice: { color: COLORS.warn, fontSize: 18 },
  panelBackdrop: { backgroundColor: 'rgba(0,0,0,0.8)', justifyContent: 'center', padding: 32 },
  panel: { backgroundColor: '#1c1c1e', borderRadius: 20, padding: 24, gap: 16, maxHeight: '90%' },
  panelContent: { gap: 16, paddingBottom: 8 },
  startColumn: { flex: 1, alignItems: 'center', gap: 20 },
  startButton: {
    paddingVertical: 28,
    paddingHorizontal: 72,
    borderRadius: 60,
    backgroundColor: COLORS.good,
  },
  startButtonText: { color: '#000', fontSize: 56, fontWeight: '800' },
  countdown: { color: COLORS.warn },
  panelTitle: { color: COLORS.text, fontSize: 26, fontWeight: '700' },
  panelText: { color: COLORS.dim, fontSize: 18, lineHeight: 26 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  statusDot: { width: 18, height: 18, borderRadius: 9 },
  statusText: { color: COLORS.text, fontSize: 22, flexShrink: 1 },
  middle: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
  },
  count: {
    flex: 1,
    color: COLORS.text,
    fontWeight: '800',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  levelTrack: {
    width: 16,
    height: '50%',
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  levelFill: { width: '100%', borderRadius: 8 },
  bottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 24,
    paddingBottom: 40,
  },
  bottomMiddle: { alignItems: 'center', gap: 12 },
  bigButton: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: COLORS.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigButtonText: { color: COLORS.text, fontSize: 56, fontWeight: '600' },
  skeletonColumn: { alignItems: 'center', gap: 8 },
  diagnostics: { color: COLORS.dim, fontSize: 14, fontVariant: ['tabular-nums'] },
  smallButton: { paddingVertical: 10, paddingHorizontal: 16, borderRadius: 20, backgroundColor: COLORS.button },
  smallButtonText: { color: COLORS.dim, fontSize: 16 },
});
