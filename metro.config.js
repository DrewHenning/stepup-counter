// Learn more: https://docs.expo.dev/guides/customizing-metro/
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Bundle TensorFlow Lite models (the on-device pose model) as assets.
config.resolver.assetExts.push('tflite');

module.exports = config;
