/**
 * Runs the MoveNet pose model on camera frames, entirely on the device.
 *
 * Returns a VisionCamera frame output to attach to <Camera outputs={[...]}>.
 * For each processed frame, `onPose` is called on the JS thread with the 17
 * landmarks (or null if the model output was unusable).
 *
 * Frames are resized and converted to the model's 192x192 RGB input on the
 * GPU, letterboxed ("contain") so the whole camera view is kept. Nothing is
 * stored: each frame is released as soon as the model has run.
 */
import { Asset } from 'expo-asset';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadTensorflowModel, type TfliteModel } from 'react-native-fast-tflite';
import { CommonResolutions, type Frame, useFrameOutput } from 'react-native-vision-camera';
import { type DataType, useResizer } from 'react-native-vision-camera-resizer';
import { scheduleOnRN } from 'react-native-worklets';

import type { Keypoint } from '../repCounter';
import { MOVENET_INPUT_SIZE, parseMoveNet } from './movenet';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- React Native loads bundled assets via require()
const MODEL = require('../../assets/models/movenet-singlepose-lightning-int8-v4.tflite');

export type PoseDetectionStatus =
  | { state: 'loading' }
  | { state: 'ready' }
  | { state: 'error'; message: string };

/** Resizer data types that match a model input type. */
const RESIZER_TYPES: Record<string, DataType | undefined> = {
  uint8: 'uint8',
  int8: 'int8',
  float16: 'float16',
  float32: 'float32',
};

type ModelState = { state: 'loading' } | { state: 'loaded'; model: TfliteModel } | { state: 'error'; error: Error };

/**
 * Load the bundled model.
 *
 * fast-tflite's own loader can't read a bundled asset in a standalone Android
 * build (it expects a URL, but gets a resource name). So first let expo-asset
 * copy the model to a local file (offline: it reads it from inside the app),
 * then load that file.
 */
function useBundledModel(): ModelState {
  const [state, setState] = useState<ModelState>({ state: 'loading' });
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const asset = await Asset.fromModule(MODEL).downloadAsync();
        const uri = asset.localUri;
        if (!uri) throw new Error('model file could not be prepared');
        const model = await loadTensorflowModel({ url: uri }, []);
        if (!cancelled) setState({ state: 'loaded', model });
      } catch (e) {
        if (!cancelled) setState({ state: 'error', error: e instanceof Error ? e : new Error(String(e)) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

export function usePoseDetection(onPose: (points: Keypoint[] | null) => void) {
  const tflite = useBundledModel();
  const model = tflite.state === 'loaded' ? tflite.model : undefined;

  // Match the resizer's output to whatever the model expects (uint8 for this model).
  const inputType = model?.inputs[0]?.dataType;
  const resizerType = inputType ? RESIZER_TYPES[inputType] : 'uint8';
  const outputType = model?.outputs[0]?.dataType;

  const resizerState = useResizer({
    width: MOVENET_INPUT_SIZE,
    height: MOVENET_INPUT_SIZE,
    channelOrder: 'rgb',
    dataType: resizerType ?? 'uint8',
    scaleMode: 'contain',
    pixelLayout: 'interleaved',
  });
  const resizer = resizerState.resizer;

  // Keep the latest callback in a ref, so a new callback doesn't rebuild the
  // frame output (which would make the camera reconfigure).
  const onPoseRef = useRef(onPose);
  useEffect(() => {
    onPoseRef.current = onPose;
  }, [onPose]);
  const handleOutput = useCallback(
    (values: number[] | null) => onPoseRef.current(values ? parseMoveNet(values) : null),
    [],
  );

  const onFrame = useCallback(
    (frame: Frame) => {
      'worklet';
      try {
        if (resizer == null || model == null) return;
        const resized = resizer.resize(frame);
        const input = resized.getPixelBuffer();
        resized.dispose();
        const outputs = model.runSync([input]);
        const values = outputs[0] ? Array.from(new Float32Array(outputs[0])) : null;
        scheduleOnRN(handleOutput, values);
      } finally {
        frame.dispose();
      }
    },
    [resizer, model, handleOutput],
  );

  const frameOutput = useFrameOutput({
    targetResolution: CommonResolutions.VGA_4_3,
    pixelFormat: 'yuv',
    dropFramesWhileBusy: true,
    onFrame,
    onFrameDropped: () => {
      // Expected when the model is busy; frames are simply skipped.
    },
  });

  const status: PoseDetectionStatus = useMemo(() => {
    if (tflite.state === 'error') {
      return { state: 'error', message: `Could not load the pose model: ${tflite.error.message}` };
    }
    if (resizerState.state === 'error') {
      return { state: 'error', message: `Could not start image processing: ${resizerState.error.message}` };
    }
    if (inputType && !resizerType) {
      return { state: 'error', message: `Unsupported model input type: ${inputType}` };
    }
    if (outputType && outputType !== 'float32') {
      return { state: 'error', message: `Unsupported model output type: ${outputType}` };
    }
    if (model == null || resizer == null) return { state: 'loading' };
    return { state: 'ready' };
  }, [tflite, resizerState, inputType, resizerType, outputType, model, resizer]);

  return { frameOutput, status };
}
