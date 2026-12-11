const { withAndroidManifest, withDangerousMod, withMainApplication } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const PKG = 'org.inclusivemobility.app';

const SERVICE_KT = `package ${PKG}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.os.Bundle

/** Keeps listening for the agent's name while the phone is on, then opens the app to talk. */
class WakeService : Service() {
  private val main = Handler(Looper.getMainLooper())
  private var recognizer: SpeechRecognizer? = null
  private var wake = "unity"
  private var running = false
  private var failures = 0
  private val quietStreams = intArrayOf(AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_SYSTEM)

  /** The recogniser beeps on every restart; keep those streams silent while we listen. */
  private fun quiet(on: Boolean) {
    val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
    for (st in quietStreams) {
      try {
        am.adjustStreamVolume(st, if (on) AudioManager.ADJUST_MUTE else AudioManager.ADJUST_UNMUTE, 0)
      } catch (_: Exception) {}
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == "STOP") {
      stopSelf()
      return START_NOT_STICKY
    }
    wake = (intent?.getStringExtra("wake") ?: wake).lowercase()
    val channel = "wake"
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      nm.createNotificationChannel(NotificationChannel(channel, "Voice assistant", NotificationManager.IMPORTANCE_LOW))
      nm.createNotificationChannel(NotificationChannel("wake_open", "Opening assistant", NotificationManager.IMPORTANCE_HIGH))
    }
    val open = PendingIntent.getActivity(this, 0, launchIntent(), PendingIntent.FLAG_IMMUTABLE)
    val n = Notification.Builder(this, channel)
      .setContentTitle("Listening for \\"" + wake.replaceFirstChar { it.uppercase() } + "\\"")
      .setContentText("Say the name to start. Tap to open.")
      .setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setContentIntent(open)
      .setOngoing(true)
      .build()
    if (Build.VERSION.SDK_INT >= 29) startForeground(7, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) else startForeground(7, n)
    if (!running) {
      running = true
      failures = 0
      quiet(true)
      main.post { listen() }
    }
    return START_STICKY
  }

  private fun launchIntent(): Intent =
    Intent(Intent.ACTION_VIEW, Uri.parse("inclusivemobility://voice?talk=1"))
      .setPackage(packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

  private fun listen() {
    if (!running) return
    recognizer?.destroy()
    val r = SpeechRecognizer.createSpeechRecognizer(this)
    recognizer = r
    r.setRecognitionListener(object : RecognitionListener {
      private fun check(b: Bundle?) {
        val list = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return
        if (list.any { Regex("\\\\b" + Regex.escape(wake) + "\\\\b").containsMatchIn(it.lowercase()) }) wakeUp()
      }
      override fun onPartialResults(partialResults: Bundle?) = check(partialResults)
      override fun onResults(results: Bundle?) { failures = 0; check(results); again() }
      override fun onError(error: Int) {
        failures += 1
        again()
      }
      override fun onReadyForSpeech(params: Bundle?) {}
      override fun onBeginningOfSpeech() {}
      override fun onRmsChanged(rmsdB: Float) {}
      override fun onBufferReceived(buffer: ByteArray?) {}
      override fun onEndOfSpeech() {}
      override fun onEvent(eventType: Int, params: Bundle?) {}
    })
    val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
      .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
      .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
      .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
    r.startListening(i)
  }

  private fun again() {
    // Back off when the recogniser keeps failing, so it never chatters.
    val wait = if (failures == 0) 400L else minOf(8000L, 1000L * failures)
    if (running) main.postDelayed({ listen() }, wait)
  }

  private fun wakeUp() {
    running = false
    quiet(false)
    recognizer?.destroy()
    recognizer = null
    val intent = launchIntent()
    try { startActivity(intent) } catch (_: Exception) {}
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val pi = PendingIntent.getActivity(this, 1, intent, PendingIntent.FLAG_IMMUTABLE)
    val n = Notification.Builder(this, "wake_open")
      .setContentTitle("Unity is here")
      .setContentText("Opening now")
      .setSmallIcon(android.R.drawable.ic_btn_speak_now)
      .setFullScreenIntent(pi, true)
      .setAutoCancel(true)
      .build()
    nm.notify(8, n)
  }

  override fun onDestroy() {
    running = false
    quiet(false)
    recognizer?.destroy()
    super.onDestroy()
  }
}
`;

const MODULE_KT = `package ${PKG}

import android.content.Intent
import android.os.Build
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class WakeModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName(): String = "WakeModule"

  @ReactMethod
  fun start(phrase: String, promise: Promise) {
    try {
      val i = Intent(ctx, WakeService::class.java).putExtra("wake", phrase)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(i) else ctx.startService(i)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    ctx.startService(Intent(ctx, WakeService::class.java).setAction("STOP"))
    promise.resolve(true)
  }
}
`;

const PACKAGE_KT = `package ${PKG}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class WakePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(WakeModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

module.exports = function withWakeService(config) {
  config = withDangerousMod(config, [
    'android',
    async (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, 'app/src/main/java/org/inclusivemobility/app');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'WakeService.kt'), SERVICE_KT);
      fs.writeFileSync(path.join(dir, 'WakeModule.kt'), MODULE_KT);
      fs.writeFileSync(path.join(dir, 'WakePackage.kt'), PACKAGE_KT);
      return c;
    },
  ]);

  config = withAndroidManifest(config, (c) => {
    const m = c.modResults.manifest;
    m['uses-permission'] = m['uses-permission'] ?? [];
    for (const p of [
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_MICROPHONE',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.USE_FULL_SCREEN_INTENT',
    ]) {
      if (!m['uses-permission'].some((x) => x.$?.['android:name'] === p)) {
        m['uses-permission'].push({ $: { 'android:name': p } });
      }
    }
    const app = m.application[0];
    app.service = app.service ?? [];
    if (!app.service.some((s) => s.$?.['android:name'] === '.WakeService')) {
      app.service.push({
        $: {
          'android:name': '.WakeService',
          'android:exported': 'false',
          'android:foregroundServiceType': 'microphone',
        },
      });
    }
    return c;
  });

  config = withMainApplication(config, (c) => {
    const src = c.modResults.contents;
    if (!src.includes('WakePackage()')) {
      c.modResults.contents = src.includes('packages.apply {')
        ? src.replace('packages.apply {', 'packages.apply {\n              add(WakePackage())')
        : src.replace(
            'val packages = PackageList(this).packages',
            'val packages = PackageList(this).packages\n            packages.add(WakePackage())',
          );
    }
    return c;
  });

  return config;
};
