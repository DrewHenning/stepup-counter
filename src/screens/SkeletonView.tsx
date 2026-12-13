/**
 * A small stick figure of what the pose model sees, so the athlete can check
 * the camera is picking them up. Hips are highlighted, since they drive the
 * rep count. Drawn in the model's 192x192 input space (the whole camera view,
 * letterboxed).
 */
import { StyleSheet, View } from 'react-native';

import type { Keypoint } from '../repCounter';
import { MOVENET_BONES, MOVENET_KEYPOINTS } from '../pose/movenet';

const MIN_SCORE = 0.3;
const HIPS = new Set([MOVENET_KEYPOINTS.indexOf('leftHip'), MOVENET_KEYPOINTS.indexOf('rightHip')]);

export function SkeletonView({ points, size }: { points: Keypoint[] | null; size: number }) {
  const at = (name: (typeof MOVENET_KEYPOINTS)[number]) => points?.[MOVENET_KEYPOINTS.indexOf(name)];
  return (
    <View style={[styles.box, { width: size, height: size }]}>
      {points &&
        MOVENET_BONES.map(([a, b]) => {
          const p = at(a);
          const q = at(b);
          if (!p || !q || p.score < MIN_SCORE || q.score < MIN_SCORE) return null;
          const x1 = p.x * size;
          const y1 = p.y * size;
          const x2 = q.x * size;
          const y2 = q.y * size;
          const length = Math.hypot(x2 - x1, y2 - y1);
          const angle = Math.atan2(y2 - y1, x2 - x1);
          return (
            <View
              key={`${a}-${b}`}
              style={[
                styles.bone,
                {
                  width: length,
                  left: (x1 + x2) / 2 - length / 2,
                  top: (y1 + y2) / 2 - 1.5,
                  transform: [{ rotate: `${angle}rad` }],
                },
              ]}
            />
          );
        })}
      {points?.map((p, i) =>
        p.score < MIN_SCORE ? null : (
          <View
            key={i}
            style={[
              HIPS.has(i) ? styles.hip : styles.joint,
              { left: p.x * size - (HIPS.has(i) ? 7 : 4), top: p.y * size - (HIPS.has(i) ? 7 : 4) },
            ]}
          />
        ),
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    backgroundColor: 'rgba(0,0,0,0.4)',
    overflow: 'hidden',
  },
  bone: { position: 'absolute', height: 3, backgroundColor: 'rgba(255,255,255,0.7)' },
  joint: { position: 'absolute', width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
  hip: { position: 'absolute', width: 14, height: 14, borderRadius: 7, backgroundColor: '#4ade80' },
});
