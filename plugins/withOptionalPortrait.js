const {withAndroidManifest} = require('@expo/config-plugins');

const PORTRAIT = 'android.hardware.screen.portrait';

/** Keep the portrait activity lock, but do not require portrait hardware. */
function withOptionalPortrait(config) {
  return withAndroidManifest(config, config => {
    const manifest = config.modResults.manifest;
    const features = manifest['uses-feature'] ?? [];
    const feature = features.find(item => item.$?.['android:name'] === PORTRAIT);
    if (feature) {
      feature.$['android:required'] = 'false';
    } else {
      features.push({$: {'android:name': PORTRAIT, 'android:required': 'false'}});
    }
    manifest['uses-feature'] = features;
    return config;
  });
}

module.exports = withOptionalPortrait;
