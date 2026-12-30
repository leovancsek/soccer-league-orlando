const { withAndroidManifest } = require("@expo/config-plugins");

// Expo's "orientation": "portrait" setting auto-declares
// android.hardware.screen.portrait as a *required* hardware feature,
// which hides the app from devices that don't report that feature
// (Android XR, some tablets/desktop-mode Android) even though a
// portrait-locked app runs fine there — the lock itself happens at the
// Activity level, not via this manifest flag. Marking it optional
// widens Play Store availability without changing on-device behavior.
module.exports = function withOptionalPortraitFeature(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    manifest["uses-feature"] = manifest["uses-feature"] || [];

    const existing = manifest["uses-feature"].find(
      (f) => f.$ && f.$["android:name"] === "android.hardware.screen.portrait"
    );

    if (existing) {
      existing.$["android:required"] = "false";
    } else {
      manifest["uses-feature"].push({
        $: { "android:name": "android.hardware.screen.portrait", "android:required": "false" },
      });
    }

    return config;
  });
};
