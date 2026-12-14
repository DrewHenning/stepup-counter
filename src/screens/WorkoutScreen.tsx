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
import { type Cue, formatClock, type Phase, WorkoutSession } from '../workout';
import { say, type VoiceChoice, useVoices } from '../voice';
import { COLORS, panelStyles, ToolbarButton } from './controls';
import { SkeletonView } from './SkeletonView';
import { describePlan, WorkoutPlanPanel } from './WorkoutPlanPanel';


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

/** Hands-free start is quicker: the athlete is already at the box. */
const HANDS_UP_COUNTDOWN_S = 3;
/** How often the clock and timers update on screen, in ms. */
const TICK_MS = 200;

/**
 * The workout screen. A WorkoutSession (src/workout.ts) handles the timing:
 * start countdown, goal, time limit, rests and pause. Reps are only counted
 * while it is 'active', so setting up and resting can't add reps.
 */
function Workout({ device }: { device: NonNullable<ReturnType<typeof useCameraDevice>> }) {
  const [counter] = useState(() => new RepCounter());
  const [gesture] = useState(() => new HandsUpGesture());
  const [settings, updateSettings] = useSettings();
  // The session is drawn from state; callbacks from the camera use the ref,
  // which always has the latest one.
  const [session, setSession] = useState(() => new WorkoutSession(settings.plan));
  const sessionRef = useRef(session);
  const replaceSession = useCallback((next: WorkoutSession) => {
    sessionRef.current = next;
    setSession(next);
  }, []);
  const [state, setState] = useState<RepCounterState>(() => counter.getState());
  const [now, setNow] = useState(() => Date.now());
  const [handsProgress, setHandsProgress] = useState(0);
  const [points, setPoints] = useState<Keypoint[] | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [showPlan, setShowPlan] = useState(false);
  const recording = useVideoRecording({ withSound: settings.recordSound });
  const voices = useVoices();
  const voiceId = voices.find((v) => v.id === settings.voiceId)?.id ?? voices[0]?.id ?? null;

  const speak = useCallback(
    (text: string) => {
      if (settings.speakCount && text) say(text, voiceId);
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

  /**
   * Acts on what the session asks for. `prefix` is said first, in the same
   * breath (e.g. the new count before "Rest 30 seconds").
   */
  const handleCues = useCallback(
    (cues: Cue[], prefix?: string) => {
      const words: string[] = prefix ? [prefix] : [];
      for (const cue of cues) {
        if (cue.kind === 'say') {
          words.push(cue.text);
        } else if (cue.fresh) {
          counter.reset();
          logRef.current?.reset(Date.now());
          setState(counter.getState());
        } else {
          counter.resume();
          logRef.current?.resume(Date.now());
        }
      }
      speak(words.join('. '));
    },
    [counter, speak],
  );

  /** The number to show and say: reps done, or reps left when counting down. */
  const shown = useCallback((count: number) => sessionRef.current.view(Date.now(), count).main, []);

  const startWorkout = useCallback(
    (countdownS: number) => {
      // A new session picks up any changes to the workout settings.
      const next = new WorkoutSession(settings.plan);
      replaceSession(next);
      handleCues(next.start(Date.now(), countdownS));
      setNow(Date.now());
    },
    [settings.plan, handleCues, replaceSession],
  );

  // Timers: countdowns, rests, the workout clock.
  const phase = session.getPhase();
  useEffect(() => {
    if (phase === 'ready' || phase === 'done') return;
    const timer = setInterval(() => {
      const t = Date.now();
      const cues = sessionRef.current.tick(t);
      if (cues.length > 0) handleCues(cues);
      setNow(t);
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [phase, handleCues]);

  /** Hands held up: start, pause, resume, or end a rest early, depending on the moment. */
  const onHandsUp = useCallback(() => {
    const session = sessionRef.current;
    const t = Date.now();
    switch (session.getPhase()) {
      case 'ready':
        startWorkout(HANDS_UP_COUNTDOWN_S);
        return;
      case 'active':
        handleCues(session.pause(t));
        break;
      case 'paused':
        handleCues(session.resume(t));
        break;
      case 'rest':
        handleCues(session.endRestEarly(t));
        break;
      default:
        return;
    }
    setNow(t);
  }, [startWorkout, handleCues]);

  // Diagnostics: how many frames per second the pose model processes.
  const rateRef = useRef({ windowStart: 0, frames: 0 });
  const [fps, setFps] = useState(0);

  const onPose = useCallback(
    (pts: Keypoint[] | null) => {
      const t = Date.now();
      const session = sessionRef.current;
      const sessionPhase = session.getPhase();
      if (sessionPhase === 'active') {
        const before = counter.getState().count;
        const next = counter.update(pts ? toTorsoPose(pts) : null, t);
        logRef.current?.frame(t, pts, next.count);
        setState(next);
        if (next.count !== before) handleCues(session.repCounted(next.count, t), String(shown(next.count)));
      } else {
        logRef.current?.frame(t, pts, counter.getState().count, false);
      }
      if (sessionPhase !== 'countdown' && sessionPhase !== 'done') {
        if (gesture.update(pts, t)) onHandsUp();
        setHandsProgress(gesture.progress(t));
      }
      setPoints(pts);
      // Frames are arriving, so the camera works: drop any earlier error.
      setCameraError(null);
      const rate = rateRef.current;
      rate.frames += 1;
      if (t - rate.windowStart >= 1000) {
        setFps(rate.windowStart === 0 ? 0 : Math.round((rate.frames * 1000) / (t - rate.windowStart)));
        rate.windowStart = t;
        rate.frames = 0;
      }
    },
    [counter, gesture, handleCues, onHandsUp, shown],
  );
  const { frameOutput, status } = usePoseDetection(onPose);

  const { width, height } = useWindowDimensions();
  const countSize = Math.min(width * 0.5, height * 0.32);

  /** The +/− buttons: fix the count any time after starting. */
  const adjust = (delta: number) => {
    const session = sessionRef.current;
    const p = session.getPhase();
    if (p === 'ready' || p === 'countdown') return;
    const t = Date.now();
    counter.adjust(delta);
    logRef.current?.adjust(t, delta);
    const count = counter.getState().count;
    setState(counter.getState());
    handleCues(session.repCounted(count, t), String(shown(count)));
  };
  const togglePause = () => {
    const session = sessionRef.current;
    const t = Date.now();
    handleCues(session.getPhase() === 'paused' ? session.resume(t) : session.pause(t));
    setNow(t);
  };
  /** Back to the start screen. */
  const restart = () => {
    replaceSession(new WorkoutSession(settings.plan));
    counter.reset();
    logRef.current?.reset(Date.now());
    setState(counter.getState());
    setHandsProgress(0);
    setNow(Date.now());
  };
  const outputs = recording.videoOutput ? [frameOutput, recording.videoOutput] : [frameOutput];

  const view = session.view(now, state.count);
  const plan = session.plan;
  const bigText = { fontSize: countSize, lineHeight: countSize * 1.1 };
  const clockLine = [
    formatClock(view.clockMs) + (plan.clockDown && plan.timeLimitMin !== null ? ' left' : ''),
    plan.goalReps !== null ? `${state.count} / ${plan.goalReps} reps` : null,
    view.workSecondsLeft !== null && phase === 'active' ? `work ${formatClock(view.workSecondsLeft * 1000)}` : null,
  ]
    .filter(Boolean)
    .join('  ·  ');

  let middle: React.ReactNode;
  switch (view.phase) {
    case 'ready':
      middle = (
        <View style={styles.startColumn}>
          <Pressable
            onPress={() => startWorkout(settings.countdownSeconds)}
            accessibilityRole="button"
            accessibilityLabel={`Start counting in ${settings.countdownSeconds} seconds`}
            style={({ pressed }) => [styles.startButton, pressed && { opacity: 0.6 }]}
          >
            <Text style={styles.startButtonText}>Start</Text>
          </Pressable>
          <Text style={styles.hint}>Counting starts {settings.countdownSeconds} seconds after you tap Start.</Text>
          <Pressable onPress={() => setShowPlan(true)} style={styles.smallButton} accessibilityRole="button">
            <Text style={styles.smallButtonText}>Workout: {describePlan(settings.plan)} ›</Text>
          </Pressable>
        </View>
      );
      break;
    case 'countdown':
      middle = (
        <Text style={[styles.count, styles.countdown, bigText]} accessibilityLabel={`Starting in ${view.secondsLeft}`}>
          {view.secondsLeft}
        </Text>
      );
      break;
    case 'rest':
      middle = (
        <View style={styles.countColumn}>
          <Text style={[styles.phaseLabel, { color: COLORS.rest }]}>REST</Text>
          <Text style={[styles.count, { color: COLORS.rest }, bigText]} accessibilityLabel={`Rest, ${view.secondsLeft} seconds`}>
            {formatClock(view.secondsLeft * 1000)}
          </Text>
          <Text style={styles.clockLine}>
            {view.main} {plan.countDown ? 'left' : 'reps'}  ·  {clockLine}
          </Text>
        </View>
      );
      break;
    default:
      middle = (
        <View style={styles.countColumn}>
          {view.phase === 'paused' ? <Text style={[styles.phaseLabel, { color: COLORS.warn }]}>PAUSED</Text> : null}
          {view.phase === 'done' ? (
            <Text style={[styles.phaseLabel, { color: COLORS.good }]}>{view.doneReason === 'time' ? 'TIME' : 'DONE!'}</Text>
          ) : null}
          <Text
            style={[styles.count, view.phase === 'paused' && { opacity: 0.5 }, bigText]}
            adjustsFontSizeToFit
            numberOfLines={1}
            accessibilityLabel={plan.countDown ? `${view.main} reps left` : `${view.main} reps`}
          >
            {view.main}
          </Text>
          <Text style={styles.clockLine}>{clockLine}</Text>
        </View>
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
        // Android can briefly refuse the camera while the app is starting
        // (reported as "Camera is disabled...") and then open it anyway, so
        // an error is cleared as soon as the camera is running.
        onStarted={() => setCameraError(null)}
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
          phase={view.phase}
          handsProgress={handsProgress}
          detection={status.state === 'error' ? status.message : status.state}
          cameraError={cameraError}
        />
        {recording.message ? (
          <Pressable onPress={recording.clearMessage}>
            <Text style={panelStyles.notice}>{recording.message} (tap to hide)</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={styles.middle}>
        <LevelBar level={view.phase === 'active' ? state.level : null} phase={state.phase} />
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
          {view.phase === 'active' || view.phase === 'rest' || view.phase === 'paused' ? (
            <Pressable onPress={togglePause} style={styles.smallButton} accessibilityRole="button">
              <Text style={styles.smallButtonText}>{view.phase === 'paused' ? 'Resume' : 'Pause'}</Text>
            </Pressable>
          ) : null}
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
        <View style={[StyleSheet.absoluteFill, panelStyles.backdrop]}>
          <View style={panelStyles.panel}>
            <Text style={panelStyles.title}>Not much storage left</Text>
            <Text style={panelStyles.text}>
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

      {showPlan ? (
        <WorkoutPlanPanel
          plan={settings.plan}
          onChange={(p) => updateSettings({ plan: p })}
          onClose={() => setShowPlan(false)}
        />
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
    <View style={[StyleSheet.absoluteFill, panelStyles.backdrop]}>
      <View style={panelStyles.panel}>
        <ScrollView contentContainerStyle={panelStyles.content}>
          <Text style={panelStyles.title}>Start</Text>
          <ToolbarButton
            label={`Countdown after tapping Start: ${settings.countdownSeconds} s`}
            onPress={() => updateSettings({ countdownSeconds: nextCountdown })}
          />
          <Text style={panelStyles.text}>
            Already at the box? Hold both hands above your head for 2 seconds to start without touching the
            screen.
          </Text>

          <Text style={panelStyles.title}>Voice</Text>
          {voices.length === 0 ? (
            <Text style={panelStyles.text}>No on-device voices found.</Text>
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
          <Text style={panelStyles.text}>
            Tap a voice to hear it. For more natural voices, open the device Settings, search for
            “Text-to-speech”, choose Google’s speech engine, and download a high-quality English voice. Only
            voices that work without the internet are listed.
          </Text>

          <Text style={panelStyles.title}>Video</Text>
          <ToolbarButton
            label={settings.recordSound ? 'Record sound: On' : 'Record sound: Off'}
            active={settings.recordSound}
            onPress={() => void toggleSound()}
          />
          <Text style={panelStyles.text}>
            With sound and Voice both on, the video has the spoken count on it, so anyone checking the video can
            hear each rep counted.
          </Text>
          {soundNote ? <Text style={panelStyles.notice}>{soundNote}</Text> : null}

          <Text style={panelStyles.title}>Troubleshooting</Text>
          <Text style={panelStyles.text}>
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
          {note ? <Text style={panelStyles.text}>{note}</Text> : null}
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
  phase,
  handsProgress,
  detection,
  cameraError,
}: {
  state: RepCounterState;
  phase: Phase;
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
  } else if (handsProgress > 0) {
    color = COLORS.good;
    const action = { ready: 'start', active: 'pause', paused: 'resume', rest: 'end the rest' }[phase as string] ?? '';
    text = `Hold your hands up to ${action}… ${Math.round(handsProgress * 100)}%`;
  } else if (phase === 'ready') {
    color = COLORS.good;
    text = 'Tap Start, or hold both hands above your head to start.';
  } else if (phase === 'countdown') {
    color = COLORS.good;
    text = 'Get ready on the box…';
  } else if (phase === 'rest') {
    color = COLORS.rest;
    text = 'Resting. Hands up to end the rest early.';
  } else if (phase === 'paused') {
    text = 'Paused. Hands up, or tap Resume, to carry on.';
  } else if (phase === 'done') {
    color = COLORS.good;
    text = 'Workout finished. Hold “restart” for a new one.';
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
  startColumn: { flex: 1, alignItems: 'center', gap: 20 },
  startButton: {
    paddingVertical: 28,
    paddingHorizontal: 72,
    borderRadius: 60,
    backgroundColor: COLORS.good,
  },
  startButtonText: { color: '#000', fontSize: 56, fontWeight: '800' },
  countdown: { color: COLORS.warn },
  countColumn: { flex: 1, alignItems: 'center' },
  phaseLabel: { fontSize: 36, fontWeight: '800', letterSpacing: 4 },
  clockLine: { color: COLORS.text, fontSize: 28, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'center' },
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
