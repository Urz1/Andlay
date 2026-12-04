const {
  withAndroidManifest,
  withDangerousMod,
  withInfoPlist,
} = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const ANDROID_SHORTCUTS_XML = `<?xml version="1.0" encoding="utf-8"?>
<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">
  <capability android:name="actions.intent.OPEN_APP_FEATURE">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="org.inclusivemobility.app"
      android:data="inclusivemobility://voice" />
  </capability>
  <capability android:name="actions.intent.GET_THING">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="org.inclusivemobility.app"
      android:data="inclusivemobility://voice" />
  </capability>
  <shortcut
    android:shortcutId="open_voice_assistant"
    android:enabled="true"
    android:shortcutShortLabel="@string/app_name"
    android:shortcutLongLabel="@string/app_name">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="org.inclusivemobility.app"
      android:data="inclusivemobility://voice" />
    <capability-binding android:key="actions.intent.OPEN_APP_FEATURE" />
  </shortcut>
</shortcuts>
`;

function ensurePermission(manifest, permissionName) {
  const usesPermissions = manifest['uses-permission'] ?? [];
  const exists = usesPermissions.some(
    (item) => item.$?.['android:name'] === permissionName,
  );
  if (!exists) {
    usesPermissions.push({ $: { 'android:name': permissionName } });
  }
  manifest['uses-permission'] = usesPermissions;
}

/**
 * Expo Config Plugin configuring native OS-level voice launch:
 * - Android: Google Assistant App Actions (res/xml/shortcuts.xml),
 *   deep-link intent-filter (inclusivemobility://voice), and
 *   FOREGROUND_SERVICE_MICROPHONE permission for always-on wake-word engines.
 * - iOS: NSSpeechRecognitionUsageDescription, NSUserActivityTypes, and URL scheme.
 */
module.exports = function withVoiceLaunch(config) {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const xmlDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app/src/main/res/xml',
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(path.join(xmlDir, 'shortcuts.xml'), ANDROID_SHORTCUTS_XML);
      return modConfig;
    },
  ]);

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    ensurePermission(manifest, 'android.permission.FOREGROUND_SERVICE');
    ensurePermission(manifest, 'android.permission.FOREGROUND_SERVICE_MICROPHONE');

    const app = manifest.application?.[0];
    const mainActivity = app?.activity?.find(
      (act) =>
        act.$?.['android:name'] === '.MainActivity' ||
        act['intent-filter']?.some((f) =>
          f.action?.some((a) => a.$?.['android:name'] === 'android.intent.action.MAIN'),
        ),
    );

    if (mainActivity) {
      mainActivity['meta-data'] = mainActivity['meta-data'] ?? [];
      const hasShortcutsMeta = mainActivity['meta-data'].some(
        (m) => m.$?.['android:name'] === 'android.app.shortcuts',
      );
      if (!hasShortcutsMeta) {
        mainActivity['meta-data'].push({
          $: {
            'android:name': 'android.app.shortcuts',
            'android:resource': '@xml/shortcuts',
          },
        });
      }

      mainActivity['intent-filter'] = mainActivity['intent-filter'] ?? [];
      const hasVoiceScheme = mainActivity['intent-filter'].some((f) =>
        f.data?.some(
          (d) =>
            d.$?.['android:scheme'] === 'inclusivemobility' &&
            d.$?.['android:host'] === 'voice',
        ),
      );
      if (!hasVoiceScheme) {
        mainActivity['intent-filter'].push({
          action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
          category: [
            { $: { 'android:name': 'android.intent.category.DEFAULT' } },
            { $: { 'android:name': 'android.intent.category.BROWSABLE' } },
          ],
          data: [
            {
              $: {
                'android:scheme': 'inclusivemobility',
                'android:host': 'voice',
              },
            },
          ],
        });
      }
    }

    return modConfig;
  });

  config = withInfoPlist(config, (modConfig) => {
    const plist = modConfig.modResults;
    plist.NSSpeechRecognitionUsageDescription =
      plist.NSSpeechRecognitionUsageDescription ||
      'Used to launch the Inclusive Mobility assistant and process hands-free voice queries.';

    const activities = Array.isArray(plist.NSUserActivityTypes)
      ? plist.NSUserActivityTypes
      : [];
    if (!activities.includes('org.inclusivemobility.voice')) {
      activities.push('org.inclusivemobility.voice');
    }
    plist.NSUserActivityTypes = activities;

    const urlTypes = Array.isArray(plist.CFBundleURLTypes)
      ? plist.CFBundleURLTypes
      : [];
    const hasScheme = urlTypes.some((entry) =>
      Array.isArray(entry.CFBundleURLSchemes) &&
      entry.CFBundleURLSchemes.includes('inclusivemobility'),
    );
    if (!hasScheme) {
      urlTypes.push({
        CFBundleURLSchemes: ['inclusivemobility'],
      });
    }
    plist.CFBundleURLTypes = urlTypes;

    return modConfig;
  });

  return config;
};
