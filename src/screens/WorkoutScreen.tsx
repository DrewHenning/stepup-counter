/**
 * The main screen: the front camera watches the athlete, and the rep count
 * fills the screen so it can be read at a glance from the box.
 */
import { useKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Camera, useCameraDevice, useCameraPermission } from 'react-native-vision-camera';

import { toTorsoPose } from '../pose/movenet';
import { usePoseDetection } from '../pose/usePoseDetection';
import { type Keypoint, RepCounter, type RepCounterState } from '../repCounter';
import { SkeletonView } from './SkeletonView';

const COLORS = {
  background: '#000',
  text: '#fff',
  dim: 'rgba(255,255,255,0.6)',
  good: '#4ade80',
  warn: '#fbbf24',
  bad: '#f87171',
  button: 'rgba(255,255,255,0.15)',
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
          Step-Up Counter needs the camera to see your step-ups. Video stays on this device and is never
          saved or sent anywhere.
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

function Workout({ device }: { device: NonNullable<ReturnType<typeof useCameraDevice>> }) {
  const [counter] = useState(() => new RepCounter());
  const [state, setState] = useState<RepCounterState>(() => counter.getState());
  const [points, setPoints] = useState<Keypoint[] | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Diagnostics: how many frames per second the pose model processes.
  const rateRef = useRef({ windowStart: 0, frames: 0 });
  const [fps, setFps] = useState(0);

  const onPose = useCallback(
    (pts: Keypoint[] | null) => {
      const now = Date.now();
      setState(counter.update(pts ? toTorsoPose(pts) : null, now));
      setPoints(pts);
      const rate = rateRef.current;
      rate.frames += 1;
      if (now - rate.windowStart >= 1000) {
        setFps(rate.windowStart === 0 ? 0 : Math.round((rate.frames * 1000) / (now - rate.windowStart)));
        rate.windowStart = now;
        rate.frames = 0;
      }
    },
    [counter],
  );
  const { frameOutput, status } = usePoseDetection(onPose);

  const { width, height } = useWindowDimensions();
  const countSize = Math.min(width * 0.5, height * 0.32);

  const adjust = (delta: number) => {
    counter.adjust(delta);
    setState(counter.getState());
  };
  const reset = () => {
    counter.reset();
    setState(counter.getState());
  };

  return (
    <View style={styles.fill}>
      <Camera
        style={StyleSheet.absoluteFill}
        device={device}
        isActive
        outputs={[frameOutput]}
        constraints={[{ fps: 15 }]}
        mirrorMode="on"
        onError={(e) => setCameraError(e.message)}
      />
      <View style={[StyleSheet.absoluteFill, styles.dimmer]} />

      <View style={styles.top}>
        <StatusLine
          state={state}
          detection={status.state === 'error' ? status.message : status.state}
          cameraError={cameraError}
        />
      </View>

      <View style={styles.middle}>
        <LevelBar level={state.level} phase={state.phase} />
        <Text
          style={[styles.count, { fontSize: countSize, lineHeight: countSize * 1.1 }]}
          adjustsFontSizeToFit
          numberOfLines={1}
          accessibilityLabel={`${state.count} reps`}
        >
          {state.count}
        </Text>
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
          <Pressable onLongPress={reset} delayLongPress={800} style={styles.smallButton}>
            <Text style={styles.smallButtonText}>Hold to reset</Text>
          </Pressable>
          <Pressable onPress={() => setShowSkeleton((s) => !s)} style={styles.smallButton}>
            <Text style={styles.smallButtonText}>{showSkeleton ? 'Hide figure' : 'Show figure'}</Text>
          </Pressable>
        </View>
        <BigButton label="+" onPress={() => adjust(+1)} accessibilityLabel="Add one rep" />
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
  detection,
  cameraError,
}: {
  state: RepCounterState;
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
  top: { paddingTop: 48, paddingHorizontal: 24 },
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
