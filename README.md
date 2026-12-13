# Step-Up Counter

An open-source mobile app that counts **Box Step-Up** reps automatically,
using the phone's camera and on-device pose detection.

> Status: early development. Nothing to install yet.

## How it works (planned)

1. Prop the phone on the floor or a shelf so it can see your whole body beside the box.
2. Press start and do your step-ups.
3. An on-device pose model tracks your hips, knees and ankles on each camera frame.
   A rep is counted each time you go from standing on the floor, to standing on
   the box, and back down.
4. You can always fix the count by hand, with big +/- buttons.

All processing happens **on the device**. No video, images or personal data
leave your phone.

## Tech stack

- [Expo](https://expo.dev) / React Native (TypeScript), for Android and iOS
- [react-native-vision-camera](https://react-native-vision-camera.com) frame processors
- On-device pose estimation (e.g. MoveNet via `react-native-fast-tflite`)

Because the camera and the pose model are native modules, the app runs as an
Expo **development build**, not in the Expo Go app.

## Development

Setup instructions will be added once the app has been scaffolded.

## Contributing

Issues and pull requests are welcome.

## License

[MIT](LICENSE)
