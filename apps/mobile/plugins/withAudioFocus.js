const { withDangerousMod, withMainApplication } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const AUDIO_FOCUS_MODULE_KT = `package org.inclusivemobility.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class AudioFocusModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var focusRequest: AudioFocusRequest? = null

  override fun getName(): String = "AudioFocusModule"

  @ReactMethod
  fun requestTransientDucking(promise: Promise) {
    val audioManager =
      reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    if (audioManager == null) {
      promise.resolve(false)
      return
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
        .setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
            .build()
        )
        .build()
      focusRequest = req
      val res = audioManager.requestAudioFocus(req)
      promise.resolve(res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
    } else {
      @Suppress("DEPRECATION")
      val res = audioManager.requestAudioFocus(
        null,
        AudioManager.STREAM_MUSIC,
        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
      )
      promise.resolve(res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
    }
  }

  @ReactMethod
  fun abandonAudioFocus(promise: Promise) {
    val audioManager =
      reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    if (audioManager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
    }
    promise.resolve(null)
  }
}
`;

const AUDIO_FOCUS_PACKAGE_KT = `package org.inclusivemobility.app

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class AudioFocusPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(AudioFocusModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

/**
 * Expo Config Plugin that writes AudioFocusModule.kt & AudioFocusPackage.kt
 * and registers AudioFocusPackage in MainApplication during expo prebuild.
 */
module.exports = function withAudioFocus(config) {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const pkgDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app/src/main/java/org/inclusivemobility/app',
      );
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'AudioFocusModule.kt'), AUDIO_FOCUS_MODULE_KT);
      fs.writeFileSync(path.join(pkgDir, 'AudioFocusPackage.kt'), AUDIO_FOCUS_PACKAGE_KT);
      return modConfig;
    },
  ]);

  config = withMainApplication(config, (modConfig) => {
    const contents = modConfig.modResults.contents;
    if (!contents.includes('AudioFocusPackage()')) {
      if (contents.includes('packages.apply {')) {
        modConfig.modResults.contents = contents.replace(
          'packages.apply {',
          'packages.apply {\n              add(AudioFocusPackage())',
        );
      } else if (contents.includes('val packages = PackageList(this).packages')) {
        modConfig.modResults.contents = contents.replace(
          'val packages = PackageList(this).packages',
          'val packages = PackageList(this).packages\n            packages.add(AudioFocusPackage())',
        );
      }
    }
    return modConfig;
  });

  return config;
};
