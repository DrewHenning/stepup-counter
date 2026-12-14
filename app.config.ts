import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Builds the final app config from app.json.
 *
 * Privacy: every build except a development build has NO internet permission
 * on Android, so the app cannot send or receive anything over the network.
 * Development builds need the network only to load code from the developer's
 * computer while testing.
 *
 * Other permissions that some libraries add by default, but that this app
 * doesn't need, are removed too. The permissions left are the camera, and
 * the microphone, which is only asked for if the athlete turns on sound for
 * workout videos.
 * Workout videos are saved to the Gallery without any storage permission.
 *
 * The build type comes from APP_VARIANT, set per build profile in eas.json.
 * If it is not set, the safe choice (no internet) is used.
 */
const isDevelopmentBuild = process.env.APP_VARIANT === 'development';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    blockedPermissions: [
      // Old-style defaults that Android's build tools add for some prebuilt
      // libraries ("implied" permissions). The app uses none of them.
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.READ_PHONE_STATE',
      // The media library (used to save workout videos to the Gallery) asks
      // for read access to the user's photos and videos by default. Saving a
      // new video doesn't need it on Android 11+, so it is removed.
      'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
      'android.permission.READ_MEDIA_IMAGES',
      'android.permission.READ_MEDIA_VIDEO',
      'android.permission.READ_MEDIA_AUDIO',
      'android.permission.ACCESS_MEDIA_LOCATION',
      ...(isDevelopmentBuild
        ? []
        : [
            'android.permission.INTERNET',
            'android.permission.ACCESS_NETWORK_STATE',
            'android.permission.SYSTEM_ALERT_WINDOW',
          ]),
    ],
  },
});
