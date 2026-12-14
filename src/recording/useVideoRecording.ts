/**
 * Records the workout to a video file and saves it to the device's Gallery
 * (the Movies folder), so the athlete has a record of the session that
 * someone else can check, for example in a competition.
 *
 * The video output is only attached to the camera while recording, so when
 * not recording the camera runs exactly as before (pose detection only).
 * No sound is recorded, so no microphone permission is needed.
 *
 * Saving to the Gallery needs no permission on Android 11 and newer. On older
 * versions it would, so there the share menu opens instead and the athlete
 * picks where to keep the video.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { Asset } from 'expo-media-library/next';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CommonResolutions, type Recorder, useVideoOutput } from 'react-native-vision-camera';

export type RecordingPhase = 'idle' | 'starting' | 'recording' | 'saving';

/** Don't start unless this much storage is free, and stop with this much left. */
const MIN_FREE_BYTES = 300 * 1024 * 1024;
const RESERVE_BYTES = 200 * 1024 * 1024;
/**
 * About 1.1 GB per hour at 720p. Plenty to see each rep clearly; higher
 * would fill storage fast over a 60-90 minute workout.
 */
const BIT_RATE = 2_500_000;
const START_ATTEMPTS = 8;
const START_RETRY_MS = 400;

function videoName(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `StepUp_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}.mp4`;
}

/** Recorder paths are plain filesystem paths; the file APIs want file:// URIs. */
const toUri = (path: string) => (path.startsWith('file://') ? path : `file://${path}`);
const toPath = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ''));

export function useVideoRecording() {
  const videoOutput = useVideoOutput({
    targetResolution: CommonResolutions.HD_4_3,
    targetBitRate: BIT_RATE,
    enableAudio: false,
  });
  const [phase, setPhase] = useState<RecordingPhase>('idle');
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const recorderRef = useRef<Recorder | null>(null);
  const startingRef = useRef(false);

  const finish = useCallback(async (path: string) => {
    setPhase('saving');
    const uri = toUri(path);
    try {
      await Asset.create(uri);
      new File(uri).delete();
      setMessage('Video saved to your Gallery (Movies).');
    } catch {
      // Older Android: let the athlete choose where to save it.
      setMessage('Choose where to save the video.');
      try {
        await Sharing.shareAsync(uri, { mimeType: 'video/mp4', dialogTitle: 'Save workout video' });
      } catch (e) {
        setMessage(`Could not save the video: ${(e as Error).message}`);
      }
    } finally {
      recorderRef.current = null;
      setStartedAt(null);
      setPhase('idle');
    }
  }, []);

  /** Called once the camera has the video output attached. */
  const begin = useCallback(async () => {
    if (!startingRef.current) return;
    startingRef.current = false;
    const dir = new Directory(Paths.cache, 'recordings');
    if (!dir.exists) dir.create({ intermediates: true });
    const now = Date.now();
    const file = new File(dir, videoName(now));

    for (let attempt = 1; ; attempt++) {
      try {
        const recorder = await videoOutput.createRecorder({
          filePath: toPath(file.uri),
          maxFileSize: Math.max(Paths.availableDiskSpace - RESERVE_BYTES, MIN_FREE_BYTES / 2),
        });
        recorderRef.current = recorder;
        await recorder.startRecording(
          (path, reason) => {
            if (reason === 'max-file-size-reached') setMessage('Storage is almost full, so recording stopped.');
            void finish(path);
          },
          (error) => {
            recorderRef.current = null;
            setStartedAt(null);
            setPhase('idle');
            setMessage(`Recording stopped: ${error.message}`);
          },
        );
        setStartedAt(now);
        setPhase('recording');
        return;
      } catch (e) {
        // The camera may still be setting up the video output: try again shortly.
        if (attempt >= START_ATTEMPTS) {
          recorderRef.current = null;
          setPhase('idle');
          setMessage(`Could not start recording: ${(e as Error).message}`);
          return;
        }
        await new Promise((r) => setTimeout(r, START_RETRY_MS));
      }
    }
  }, [videoOutput, finish]);

  const start = useCallback(() => {
    if (phase !== 'idle') return;
    if (Paths.availableDiskSpace < MIN_FREE_BYTES) {
      setMessage('Not enough free storage to record. Free up some space and try again.');
      return;
    }
    setMessage(null);
    startingRef.current = true;
    // Attaching the output makes the camera reconfigure; onCameraConfigured
    // then starts the recording.
    setPhase('starting');
  }, [phase]);

  const stop = useCallback(async () => {
    const recorder = recorderRef.current;
    if (phase !== 'recording' || !recorder) return;
    setPhase('saving');
    try {
      await recorder.stopRecording();
    } catch (e) {
      setMessage(`Could not stop recording: ${(e as Error).message}`);
      setPhase('idle');
    }
  }, [phase]);

  // Pass to the Camera's onConfigured.
  const onCameraConfigured = useCallback(() => {
    if (startingRef.current) void begin();
  }, [begin]);

  // Fallback in case the camera doesn't report reconfiguring.
  useEffect(() => {
    if (phase !== 'starting') return;
    const timer = setTimeout(() => void begin(), 1500);
    return () => clearTimeout(timer);
  }, [phase, begin]);

  // Leaving the screen mid-recording: stop so the file is finished properly.
  useEffect(
    () => () => {
      void recorderRef.current?.stopRecording().catch(() => {});
    },
    [],
  );

  return {
    /** Add to the Camera's outputs while this is non-null. */
    videoOutput: phase === 'idle' ? null : videoOutput,
    phase,
    startedAt,
    message,
    clearMessage: () => setMessage(null),
    start,
    stop,
    onCameraConfigured,
  };
}
