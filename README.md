# Step-Up Counter

An open-source mobile app that counts **Box Step-Up** reps automatically,
using the phone's front (selfie) camera and on-device pose detection.

When you do a lot of step-ups, it's easy to lose count. Step-Up Counter
watches you and shows a big, live rep count on the screen in front of you, so
one glance tells you where you are.

> Status: early development, being tested on Android.

## How it works

1. Prop the phone up in front of you, facing you, with the screen visible.
2. Tap **Start** and walk to the box during the countdown (10 seconds by
   default). Or, if you're already at the box, hold both hands above your
   head for 2 seconds: counting starts after "3, 2, 1, go". Nothing is
   counted before that, so setting up can't add reps.
3. An on-device pose model tracks your body on each camera frame. A rep is
   counted when you're standing on top of the box (the finish of the
   step-up in the CrossFit standard). You then step back down for the next
   one. After the first rep, the app knows how far your hips rise on a full
   step-up, and smaller ups and downs don't count. So a stumble, such as
   knees buckling on the box or a stagger on landing, isn't counted as an
   extra rep.
4. The count fills the screen, large enough to read mid-set from a few meters
   away. The screen stays awake for the whole set.
5. You can always fix the count by hand, with big +/- buttons.

Workout settings (on the start screen):

- **Rep goal**, with the count going **up** (reps done) or **down** (reps
  left). The workout ends when you reach it.
- **Time limit**, with the clock showing time so far or time left.
- **Planned rests**: rest for a set time after every N reps (e.g. 30 s every
  25 reps), or a work/rest timer (e.g. work 1 min, rest 1 min). Reps aren't
  counted during a rest, and the voice counts you back in.
- **Pause** any time with the Pause button, or hands-free: hold both hands
  above your head for 2 seconds (again to resume). During a rest, the same
  gesture ends the rest early.

Options:

- **Voice**: says each new count out loud. Pick the voice under More (only
  voices that work without the internet are offered).
- **Record**: saves a video of the workout to the Gallery (Movies), as your
  own record or for someone to check in a competition. Sound is optional
  (More → Record sound); with sound and Voice on, the spoken count is in the
  video.
  It checks storage before starting: a full 90-minute workout needs about
  5 GB free (the video, plus room to copy it into the Gallery). With less, it
  says how many minutes fit and lets you choose. If storage runs low anyway,
  recording stops and saves the video so far, and counting keeps going.
- **Troubleshooting log** (under More, off by default): saves the
  stick-figure movement and the count, no video, so counting mistakes can be
  replayed and fixed. Share it from the same screen.

## Privacy

- All processing happens **on the device**. Camera frames are analyzed in
  memory and immediately discarded. Video is saved only when you tap
  Record, only to your own device, and the app never sends it anywhere.
- No accounts, analytics, ads or tracking.
- On Android the app's permissions are the **camera**, and the
  **microphone**, which is only asked for if you turn on sound for videos.
  Internet access is
  removed from the app entirely (see [`app.config.ts`](app.config.ts)), so it
  cannot send or receive anything. Only development builds, used while
  working on the app, keep internet access to load code from the developer's
  computer. Saving videos to the Gallery needs no storage permission
  (Android 11+; on older versions the share menu opens instead).
- To verify any Android build yourself:
  `python3 scripts/check-apk-permissions.py app.apk` lists every permission
  the APK requests and fails if it requests anything besides the camera,
  microphone and vibration.

## Tech stack

- [Expo](https://expo.dev) / React Native (TypeScript), for Android and iOS
- [react-native-vision-camera](https://react-native-vision-camera.com) frame processors
- [MoveNet](https://www.kaggle.com/models/google/movenet) SinglePose Lightning pose model (Apache-2.0, see
  [`assets/models`](assets/models/README.md)) via
  [react-native-fast-tflite](https://github.com/mrousavy/react-native-fast-tflite)

Because the camera and the pose model are native modules, the app runs as an
Expo **development build**, not in the Expo Go app.

## Development

You need [Node.js](https://nodejs.org) (LTS). Then:

```bash
npm install
npm test           # rep-counter tests (simulated step-up sessions)
npm run typecheck
npm run lint
```

### Replaying a troubleshooting log

```bash
REPLAY_LOG=/path/to/stepup-log_....jsonl npx jest sessionLog
```

prints the count the app showed, the count from replaying the log through
the current counter, and the time of each rep. The format is described in
[`src/sessionLog.ts`](src/sessionLog.ts).

### How reps are counted

The logic lives in [`src/repCounter.ts`](src/repCounter.ts) and works with
any pose model. It follows the height of the hips: once they rise far enough
above their lowest point, the athlete is on the box. Once they drop far enough
below their highest point, they're back down. The rep counts in between,
at the top: once the hips are nearly as high as in a typical step-up (or,
for the first rep, once they stop rising). "Far enough" is measured in torso
lengths, and adapts to the athlete's typical step-up. So it doesn't matter how
far away the phone is, or which side of the box the athlete is on.

It is tested against simulated sessions in
[`src/testing/simulateStepUps.ts`](src/testing/simulateStepUps.ts), including
full 1,000-rep [Chad 1000x](https://chad1000x.com/) sessions with rests on the
box, side changes, sensor noise and moments out of view.

Today a rep is: up onto the box, then back down. An optional stricter mode that
also judges form (full hip and knee extension at the top) is planned.

## Contributing

Issues and pull requests are welcome.

## License

[MIT](LICENSE)
