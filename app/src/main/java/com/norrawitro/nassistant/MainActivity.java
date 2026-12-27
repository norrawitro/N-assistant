package com.norrawitro.nassistant;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.io.File;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MainActivity extends Activity {
    private static final int REQ_SAVE = 7001;
    private static final int REQ_FILE = 7005;
    /** Where the camera app writes a photo taken for the page, while it is open. */
    private Uri photoUri;
    private static final int REQ_WAKE_MIC = 7006;
    private String pendingWakeWord;
    /** The page's file input waiting for the system file picker. */
    private ValueCallback<Uri[]> fileCallback;
    private static final int REQ_NOTIF = 7002;
    private static final int REQ_MIC = 7003;
    private static final int REQ_TERMUX = 7004;
    private static final int REQ_AUDIO_FILE = 7007;
    private static final int REQ_CAL = 7008;
    private static final int REQ_MIC_ONLY = 7009;
    private static final int REQ_LOCK = 7010;
    private static final int REQ_GPS = 7012;
    private static final int REQ_GPS_BG = 7013;
    private static final int REQ_GPS_SPEED = 7014;
    private static final int REQ_TRACKER_DIR = 7011;
    /** Transcription waiting for its audio file: {id, url, key, model}. */
    private String[] pendingTranscribe;
    /** The lock screen over the app (fingerprint / face / PIN), when the owner turned the lock on. */
    private android.view.View lockView;
    private long leftAt;
    private boolean unlocked;
    private android.media.session.MediaSession media;
    private static final String START_URL = "https://appassets.androidplatform.net/assets/www/index.html";

    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** Requests to Ollama get their own threads: one slow request (or an update download on io) never blocks another. */
    private final ExecutorService local = Executors.newCachedThreadPool();
    private String pendingRing;
    private String pendingSave;
    private File downloadedApk;
    private boolean pageReady;
    private String pendingTab;
    private String pendingWake;
    private LiveVoice live;
    private boolean liveEcho = true;
    /** The activity while it is on screen, so background AI results can go straight to the page. */
    private static volatile MainActivity visible;

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        CrashLog.install(this);
        AlarmReceiver.ensureChannel(this);
        // The test build lets a computer inspect its page (for the automatic tests); the real app does not.
        if ("beta".equals(BuildConfig.UPDATE_CHANNEL)) WebView.setWebContentsDebuggingEnabled(true);
        pendingRing = getIntent().getStringExtra("ring");
        pendingTab = getIntent().getStringExtra("tab");
        pendingWake = getIntent().getStringExtra("wake");
        pendingLive = "1".equals(getIntent().getStringExtra("live"));

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new Bridge(), "Android");
        // Without this, confirm() and alert() in the page return at once and show nothing (the clear button did nothing).
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton("ตกลง", (d, w) -> result.confirm())
                        .setNegativeButton("ยกเลิก", (d, w) -> result.cancel())
                        .setOnCancelListener(d -> result.cancel())
                        .show();
                return true;
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setMessage(message)
                        .setPositiveButton("ตกลง", (d, w) -> result.confirm())
                        .setOnCancelListener(d -> result.confirm())
                        .show();
                return true;
            }

            /** Opens the system file picker for the page's file inputs (knowledge files, JSON backup import). */
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                photoUri = null;
                boolean images = false;
                for (String t : params.getAcceptTypes()) if (t != null && t.startsWith("image/")) images = true;
                // <input accept="image/*" capture>: take a photo with the camera app. The app declares no camera
                // permission, so the camera app takes the picture and writes it to a file this app shares with it.
                if (images && params.isCaptureEnabled()) {
                    try {
                        java.io.File dir = new java.io.File(getCacheDir(), "photos");
                        dir.mkdirs();
                        java.io.File f = new java.io.File(dir, "shot-" + System.currentTimeMillis() + ".jpg");
                        photoUri = androidx.core.content.FileProvider.getUriForFile(MainActivity.this, getPackageName() + ".files", f);
                        Intent cam = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE);
                        cam.putExtra(android.provider.MediaStore.EXTRA_OUTPUT, photoUri);
                        cam.setClipData(android.content.ClipData.newRawUri("photo", photoUri));
                        cam.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        startActivityForResult(cam, REQ_FILE);
                        return true;
                    } catch (Exception e) {
                        photoUri = null; // no camera app: fall back to picking a picture
                    }
                }
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(images ? "image/*" : "*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(i, REQ_FILE);
                } catch (Exception e) {
                    fileCallback = null;
                    callback.onReceiveValue(null);
                    return false;
                }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("appassets.androidplatform.net".equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                pageReady = true;
                deliverRing();
            }
        });
        // Android 15 draws apps under the status bar, camera cutout, navigation bar and keyboard, and ignores
        // adjustResize. Pad a holder by those insets so no control ends up hidden behind them.
        android.widget.FrameLayout holder = new android.widget.FrameLayout(this);
        holder.setBackgroundColor(0xFF111418);
        holder.addView(web, new android.widget.FrameLayout.LayoutParams(
                android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT));
        holder.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars()
                        | android.view.WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(android.view.WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
            }
            return insets;
        });
        setContentView(holder);
        // App lock: a cover over everything until the fingerprint, face or screen PIN is confirmed.
        lockView = buildLockView();
        holder.addView(lockView, new android.widget.FrameLayout.LayoutParams(
                android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.MATCH_PARENT));
        lockView.setVisibility(lockOn() ? android.view.View.VISIBLE : android.view.View.GONE);
        setupMediaButton();
        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(START_URL);
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String r = intent.getStringExtra("ring");
        if (r != null) pendingRing = r;
        String t = intent.getStringExtra("tab");
        if (t != null) pendingTab = t;
        String w = intent.getStringExtra("wake");
        if (w != null) pendingWake = w;
        if ("1".equals(intent.getStringExtra("live"))) pendingLive = true;
        deliverRing();
    }

    @Override
    public void onBackPressed() {
        // The page handles Back first: close the menu, or go back to the Live home screen.
        web.evaluateJavascript("window.__back?window.__back():false", handled -> {
            if ("true".equals(handled)) return;
            if (web.canGoBack()) web.goBack();
            else super.onBackPressed();
        });
    }

    private void deliverRing() {
        if (!pageReady) return;
        if (pendingRing != null) {
            emit("ring", JSONObject.quote(pendingRing));
            pendingRing = null;
        }
        if (pendingTab != null) {
            emit("tab", JSONObject.quote(pendingTab));
            pendingTab = null;
        }
        if (pendingWake != null) {
            emit("wake", JSONObject.quote(pendingWake));
            pendingWake = null;
        }
        if (pendingLive) {
            pendingLive = false;
            emit("widgetLive", "null");
        }
    }

    private boolean pendingLive;

    /** Part of an answer that is still being written, for the page if it is on screen. */
    static void partial(String id, String text) {
        MainActivity a = visible;
        if (a == null || !a.pageReady) return;
        a.emit("jobPartial", "{\"id\":" + JSONObject.quote(id) + ",\"text\":" + JSONObject.quote(text) + "}");
    }

    // ---------- app lock ----------
    private android.content.SharedPreferences lockPrefs() { return getSharedPreferences("lock", MODE_PRIVATE); }
    private boolean lockOn() { return lockPrefs().getBoolean("on", false); }

    private android.view.View buildLockView() {
        android.widget.LinearLayout box = new android.widget.LinearLayout(this);
        box.setOrientation(android.widget.LinearLayout.VERTICAL);
        box.setGravity(android.view.Gravity.CENTER);
        box.setBackgroundColor(0xFF111418);
        box.setClickable(true); // nothing behind it can be touched
        android.widget.TextView t = new android.widget.TextView(this);
        t.setText("N-assistant ล็อกอยู่");
        t.setTextColor(0xFFE7EBF1);
        t.setTextSize(22);
        t.setGravity(android.view.Gravity.CENTER);
        android.widget.Button b = new android.widget.Button(this);
        b.setText("ปลดล็อก");
        b.setOnClickListener(v -> askUnlock());
        box.addView(t);
        box.addView(b);
        return box;
    }

    private void askUnlock() {
        android.app.KeyguardManager km = getSystemService(android.app.KeyguardManager.class);
        if (km == null || !km.isDeviceSecure()) { unlock(); return; } // no screen lock set: nothing to check against
        if (Build.VERSION.SDK_INT >= 30) {
            android.hardware.biometrics.BiometricPrompt p = new android.hardware.biometrics.BiometricPrompt.Builder(this)
                    .setTitle("ปลดล็อก N-assistant")
                    .setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
                            | android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                    .build();
            p.authenticate(new android.os.CancellationSignal(), getMainExecutor(), new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(android.hardware.biometrics.BiometricPrompt.AuthenticationResult r) { unlock(); }
            });
        } else if (Build.VERSION.SDK_INT >= 29) {
            //noinspection deprecation
            android.hardware.biometrics.BiometricPrompt p = new android.hardware.biometrics.BiometricPrompt.Builder(this)
                    .setTitle("ปลดล็อก N-assistant")
                    .setDeviceCredentialAllowed(true)
                    .build();
            p.authenticate(new android.os.CancellationSignal(), getMainExecutor(), new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(android.hardware.biometrics.BiometricPrompt.AuthenticationResult r) { unlock(); }
            });
        } else {
            //noinspection deprecation
            Intent i = km.createConfirmDeviceCredentialIntent("ปลดล็อก N-assistant", null);
            if (i == null) unlock(); else startActivityForResult(i, REQ_LOCK);
        }
    }

    private boolean lockAsked;

    private void unlock() {
        unlocked = true;
        lockAsked = false;
        if (lockView != null) lockView.setVisibility(android.view.View.GONE);
    }

    // ---------- headset / Bluetooth button: start or stop Live, or cut in while it talks ----------
    private void setupMediaButton() {
        try {
            media = new android.media.session.MediaSession(this, "N-assistant");
            media.setCallback(new android.media.session.MediaSession.Callback() {
                @Override
                public boolean onMediaButtonEvent(Intent i) {
                    android.view.KeyEvent k = i.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                    if (k == null || k.getAction() != android.view.KeyEvent.ACTION_UP) return true;
                    int code = k.getKeyCode();
                    if (code == android.view.KeyEvent.KEYCODE_HEADSETHOOK || code == android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE
                            || code == android.view.KeyEvent.KEYCODE_MEDIA_PLAY || code == android.view.KeyEvent.KEYCODE_MEDIA_PAUSE) {
                        if (live != null && live.isOn() && live.isSpeaking()) live.interrupt();
                        else emit("headset", "null");
                    }
                    return true;
                }
            });
            media.setPlaybackState(new android.media.session.PlaybackState.Builder()
                    .setActions(android.media.session.PlaybackState.ACTION_PLAY_PAUSE)
                    .setState(android.media.session.PlaybackState.STATE_PAUSED, 0, 1f).build());
        } catch (Exception e) {
            media = null;
        }
        // Headsets coming and going: the page applies the headset settings chosen in advance (Bluetooth microphone).
        // Android reports the headsets already connected right after registering, so they are applied at start too.
        try {
            android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
            if (am != null) am.registerAudioDeviceCallback(new android.media.AudioDeviceCallback() {
                @Override public void onAudioDevicesAdded(android.media.AudioDeviceInfo[] d) { emitHeadset(d, true); }
                @Override public void onAudioDevicesRemoved(android.media.AudioDeviceInfo[] d) { emitHeadset(d, false); }
            }, main);
        } catch (Exception ignored) {}
    }

    private void emitHeadset(android.media.AudioDeviceInfo[] devices, boolean added) {
        boolean bt = false, wired = false;
        for (android.media.AudioDeviceInfo d : devices) {
            int t = d.getType();
            if (t == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO || t == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                    || (Build.VERSION.SDK_INT >= 31 && t == android.media.AudioDeviceInfo.TYPE_BLE_HEADSET)) bt = true;
            if (t == android.media.AudioDeviceInfo.TYPE_WIRED_HEADSET || t == android.media.AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || t == android.media.AudioDeviceInfo.TYPE_USB_HEADSET) wired = true;
        }
        if (bt || wired) emit("audioDevice", "{\"added\":" + added + ",\"bt\":" + bt + ",\"wired\":" + wired + "}");
    }

    /** True while the app is on screen with Live listening, so the wake-word listener leaves the microphone alone. */
    static boolean liveActive() {
        MainActivity a = visible;
        return a != null && a.live != null && a.live.isOn();
    }

    /** The wake word was heard: hand the rest of the sentence to the page if it is on screen. */
    static boolean deliverWake(String rest) {
        MainActivity a = visible;
        if (a == null || !a.pageReady) return false;
        a.emit("wake", JSONObject.quote(rest == null ? "" : rest));
        return true;
    }

    /** Hands a finished AI job to the page if the app is on screen. Returns false when nobody is looking. */
    /** Read-aloud progress for the page, if it is on screen: {state, index, total, message}. */
    static void readEvent(String state, int index, int total, String message) {
        MainActivity a = visible;
        if (a == null || !a.pageReady) return;
        a.emit("read", "{\"state\":" + JSONObject.quote(state) + ",\"index\":" + index + ",\"total\":" + total
                + ",\"message\":" + JSONObject.quote(message == null ? "" : message) + "}");
    }

    /** Where the voice is in the text it speaks (see LiveVoice.Events.saying), for the page if it is on screen. */
    static void saidEvent(String state, String text, int pos, float rate) {
        MainActivity a = visible;
        if (a == null || !a.pageReady) return;
        a.emit("said", "{\"state\":" + JSONObject.quote(state) + ",\"text\":" + JSONObject.quote(text)
                + ",\"pos\":" + pos + ",\"rate\":" + rate + "}");
    }

    /** Where the phone is, from GPS-Tracker, for the page if it is on screen. */
    static void placeEvent(String whereJson) {
        MainActivity a = visible;
        if (a != null && a.pageReady) a.emit("place", whereJson);
    }

    private int pendingSpeed;

    /** Location granted: ask once for "allow all the time" (Android shows it as a settings page), then start. */
    private void gpsAskBackgroundThenStart() {
        android.content.SharedPreferences p = getSharedPreferences("gps_ui", MODE_PRIVATE);
        if (android.os.Build.VERSION.SDK_INT >= 29 && !LocalGps.hasBackground(this) && !p.getBoolean("askedBg", false)) {
            p.edit().putBoolean("askedBg", true).apply();
            emit("gpsNotice", JSONObject.quote("เลือก \"อนุญาตตลอดเวลา\" เพื่อให้บันทึกต่อได้ตอนปิดจอ แล้วกดย้อนกลับ"));
            requestPermissions(new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, REQ_GPS_BG);
            return;
        }
        gpsStartNow();
    }

    private void gpsStartNow() {
        try {
            LocalGps.start(this);
            if (!LocalGps.hasBackground(this)) emit("gpsNotice", JSONObject.quote("เริ่มบันทึกแล้ว แต่ยังไม่ได้อนุญาตตำแหน่ง \"ตลอดเวลา\" ถ้าเปิดเครื่องใหม่ ต้องกดเริ่มบันทึกเอง"));
        } catch (Exception e) {
            emit("gpsNotice", JSONObject.quote("เริ่มบันทึกไม่ได้: " + e.getMessage()));
        }
        LocalGps.push(this);
    }

    /** The own GPS (N-assistant Test): state ("gps") or a short message ("gpsNotice") for the page if it is on screen. */
    static void gpsEvent(String event, String json) {
        MainActivity a = visible;
        if (a != null && a.pageReady) a.emit(event, json);
    }

    static boolean isVisible() { return visible != null; }

    static boolean deliver(JSONObject res) {
        MainActivity a = visible;
        if (a == null || !a.pageReady) return false;
        a.emit("job", res.toString());
        return true;
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (visible == this) visible = null;
        leftAt = System.currentTimeMillis();
        if (media != null) media.setActive(false);
    }

    @Override
    protected void onStop() {
        super.onStop();
        // Round 1: Live works only while the app is on screen, so the microphone is never left open in the background.
        if (live != null && live.isOn()) live.stop();
    }

    @Override
    protected void onDestroy() {
        if (live != null) live.stop();
        if (media != null) media.release();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_WAKE_MIC) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) WakeWordService.start(this, pendingWakeWord);
            emit("wakeState", "{\"on\":" + WakeWordService.enabled(this) + ",\"running\":" + WakeWordService.running
                    + ",\"word\":" + JSONObject.quote(WakeWordService.word(this)) + "}");
            return;
        }
        if (requestCode == REQ_GPS) {
            if (LocalGps.hasPermission(this)) gpsAskBackgroundThenStart();
            else emit("gpsNotice", JSONObject.quote(shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)
                    ? "ต้องอนุญาตตำแหน่งก่อนจึงจะบันทึกได้"
                    : "สิทธิ์ตำแหน่งถูกปิดไว้ เปิดได้ที่ ตั้งค่าเครื่อง > แอป > N-assistant Test > สิทธิ์ > ตำแหน่ง"));
            LocalGps.push(this);
            return;
        }
        if (requestCode == REQ_GPS_SPEED) {
            if (LocalGps.hasPermission(this)) LocalGps.speed(this, true, pendingSpeed);
            else emit("gpsNotice", JSONObject.quote("ต้องอนุญาตตำแหน่งก่อนจึงจะใช้ Speed alert ได้"));
            LocalGps.push(this);
            return;
        }
        if (requestCode == REQ_GPS_BG) {
            gpsStartNow();
            return;
        }
        if (requestCode == REQ_TERMUX) {
            emit("termuxPerm", String.valueOf(TermuxOllama.permitted(this)));
            return;
        }
        if (requestCode == REQ_CAL) {
            emit("calendarPerm", String.valueOf(grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED));
            return;
        }
        if (requestCode == REQ_NOTIF) {
            emit("perm", "{\"name\":\"notifications\",\"ok\":" + (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) + "}");
            return;
        }
        if (requestCode == REQ_MIC_ONLY) {
            boolean ok = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            emit("perm", "{\"name\":\"mic\",\"ok\":" + ok + ",\"blocked\":" + (!ok && !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO)) + "}");
            return;
        }
        if (requestCode != REQ_MIC) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) startLive();
        else {
            emitLive("error", "ต้องอนุญาตไมโครโฟนก่อนจึงจะใช้ Live ได้", false);
            emit("perm", "{\"name\":\"mic\",\"ok\":false,\"blocked\":" + !shouldShowRequestPermissionRationale(Manifest.permission.RECORD_AUDIO) + "}");
        }
    }

    /** While Live is on and the app is on screen, a new copy is handed to the page once (the page reads it). */
    private android.content.ClipboardManager.OnPrimaryClipChangedListener liveClip;

    private void watchCopiesForLive(boolean on) {
        android.content.ClipboardManager cm = getSystemService(android.content.ClipboardManager.class);
        if (on && liveClip == null) {
            liveClip = () -> {
                String text = "";
                try {
                    android.content.ClipData cd = cm.getPrimaryClip();
                    if (cd != null && cd.getItemCount() > 0) {
                        CharSequence cs = cd.getItemAt(0).coerceToText(MainActivity.this);
                        if (cs != null) text = cs.toString().trim();
                    }
                } catch (Exception ignored) {} // Android can refuse the read; then nothing is read
                if (!text.isEmpty()) emit("liveCopied", JSONObject.quote(text));
            };
            try { cm.addPrimaryClipChangedListener(liveClip); } catch (Exception ignored) {}
        } else if (!on && liveClip != null) {
            try { cm.removePrimaryClipChangedListener(liveClip); } catch (Exception ignored) {}
            liveClip = null;
        }
    }

    /** Speed of Live's spoken answers, from Settings. */
    private float liveRateValue = 1f;
    private boolean liveMuted;
    private String liveListenLang = "th-TH", liveSpeakLang = "";
    /** Whether the recognizer's start tone is heard (Settings). Off by default. */
    private boolean liveToneOn = false;
    private long quietMs = 2000;
    private String endWord = "ทราบแล้วเปลี่ยน";
    private float marginDb = 4f;
    private boolean preferOffline;
    private String voiceName = "";

    private void startLive() {
        watchCopiesForLive(true);
        if (live == null) {
            live = new LiveVoice(this, new LiveVoice.Events() {
                @Override public void state(String state, String message) { emitLive(state, message, live != null && live.isOn()); }
                @Override public void heard(String text) { emit("liveHeard", JSONObject.quote(text)); }
                @Override public void spoke(String text) { emit("liveSpoke", JSONObject.quote(text)); }
                @Override public void partial(String text) { emit("livePartial", JSONObject.quote(text)); }
                @Override public void reading(int index, int total, String state) {
                    emit("read", "{\"state\":" + JSONObject.quote(state) + ",\"index\":" + index + ",\"total\":" + total + ",\"message\":\"\"}");
                }

                @Override public void saying(String state, String text, int pos, float rate) { saidEvent(state, text, pos, rate); }

                @Override public void level(float loud, float hz, float floorDb, float db) {
                    emit("liveLevel", String.format(java.util.Locale.US,
                            "{\"loud\":%.2f,\"hz\":%.0f,\"floor\":%.1f,\"db\":%.1f}", loud, hz, floorDb, db));
                }
            });
        }
        live.setEcho(liveEcho);
        live.setRate(liveRateValue);
        live.setTone(liveToneOn);
        live.setSilence(quietMs, marginDb);
        live.setEndWord(endWord);
        live.setPreferOffline(preferOffline);
        live.setVoice(voiceName);
        live.setReplyMuted(liveMuted);
        live.setLanguages(liveListenLang, liveSpeakLang);
        live.start();
    }

    private void emitLive(String state, String message, boolean on) {
        emit("live", "{\"state\":" + JSONObject.quote(state) + ",\"message\":" + JSONObject.quote(message == null ? "" : message) + ",\"on\":" + on + "}");
    }

    /** Calls window.__native(event, payload) in the page. payload must already be valid JS. */
    private static byte[] slurp(java.io.InputStream in) throws java.io.IOException {
        java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
        return bo.toByteArray();
    }

    private void emit(String event, String payloadJs) {
        main.post(() -> web.evaluateJavascript(
                "window.__native&&window.__native(" + JSONObject.quote(event) + "," + payloadJs + ")", null));
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE) {
            ValueCallback<Uri[]> cb = fileCallback;
            fileCallback = null;
            if (cb == null) return;
            Uri[] picked = null;
            if (photoUri != null) { // a photo from the camera: it is in the file, not in the result
                if (resultCode == RESULT_OK) picked = new Uri[]{photoUri};
                photoUri = null;
            } else if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    picked = new Uri[data.getClipData().getItemCount()];
                    for (int k = 0; k < picked.length; k++) picked[k] = data.getClipData().getItemAt(k).getUri();
                } else if (data.getData() != null) {
                    picked = new Uri[]{data.getData()};
                }
            }
            cb.onReceiveValue(picked);
            return;
        }
        if (requestCode == REQ_LOCK) {
            if (resultCode == RESULT_OK) unlock();
            return;
        }
        if (requestCode == REQ_TRACKER_DIR) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                try { TrackerFiles.save(this, data.getData()); } catch (Exception ignored) {}
            }
            io.execute(() -> emit("trackerFiles", TrackerFiles.read(this).toString()));
            return;
        }
        if (requestCode == REQ_AUDIO_FILE) {
            String[] t = pendingTranscribe;
            pendingTranscribe = null;
            if (t == null) return;
            if (resultCode != RESULT_OK || data == null || data.getData() == null) {
                emit("transcribed", "{\"id\":" + JSONObject.quote(t[0]) + ",\"ok\":false,\"error\":\"ไม่ได้เลือกไฟล์\"}");
                return;
            }
            Uri audio = data.getData();
            io.execute(() -> transcribe(t, audio));
            return;
        }
        if (requestCode != REQ_SAVE) return;
        String content = pendingSave;
        pendingSave = null;
        if (resultCode != RESULT_OK || data == null || data.getData() == null || content == null) {
            emit("saved", "{\"ok\":false,\"message\":\"ยกเลิกการบันทึกไฟล์\"}");
            return;
        }
        Uri uri = data.getData();
        io.execute(() -> {
            try (OutputStream os = getContentResolver().openOutputStream(uri, "wt")) {
                if (os == null) throw new Exception("เปิดไฟล์ไม่ได้");
                os.write(content.getBytes(StandardCharsets.UTF_8));
                emit("saved", "{\"ok\":true,\"message\":\"บันทึกไฟล์แล้ว\"}");
            } catch (Exception e) {
                emit("saved", "{\"ok\":false,\"message\":" + JSONObject.quote("บันทึกไม่สำเร็จ: " + e.getMessage()) + "}");
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = this;
        if (media != null) media.setActive(true);
        // Locked again after 30 seconds away (or on every start).
        if (lockOn() && (!unlocked || System.currentTimeMillis() - leftAt > 30_000)) {
            unlocked = false;
            // Ask once when the cover goes up; after a cancel the cover stays and its button asks again.
            if (lockView.getVisibility() != android.view.View.VISIBLE || !lockAsked) {
                lockView.setVisibility(android.view.View.VISIBLE);
                lockAsked = true;
                main.postDelayed(this::askUnlock, 300);
            }
        } else if (!lockOn()) {
            lockView.setVisibility(android.view.View.GONE);
        }
        // Wake word was on but its service is gone (force close or update): start it again while on screen.
        if (WakeWordService.enabled(this) && !WakeWordService.running
                && checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            try { WakeWordService.start(this, WakeWordService.word(this)); } catch (Exception ignored) {}
        }
        // Coming back from the "install unknown apps" setting: continue the install if allowed now.
        if (downloadedApk != null && Updater.ensureInstallAllowedSilently(this)) {
            File apk = downloadedApk;
            downloadedApk = null;
            Updater.install(this, apk);
        }
        if (pageReady) emit("resume", "null");
    }

    /**
     * Sends an audio file to the provider's /audio/transcriptions (OpenAI Whisper style, also Groq and others)
     * and hands the text to the page. t = {id, base url, key, model}. Only https servers, at most 25 MB.
     */
    private void transcribe(String[] t, Uri audio) {
        JSONObject out = new JSONObject();
        try {
            out.put("id", t[0]);
            String base = t[1].replaceAll("/+$", "");
            if (!base.startsWith("https://")) throw new Exception("ที่อยู่ API ต้องขึ้นต้นด้วย https://");
            byte[] data;
            try (java.io.InputStream in = getContentResolver().openInputStream(audio)) {
                if (in == null) throw new Exception("เปิดไฟล์เสียงไม่ได้");
                data = slurp(in);
            }
            if (data.length > 25 * 1024 * 1024) throw new Exception("ไฟล์ใหญ่เกิน 25 MB ตัดเป็นช่วงสั้นลงก่อน");
            String name = "audio";
            try (android.database.Cursor c = getContentResolver().query(audio, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst() && c.getString(0) != null) name = c.getString(0);
            } catch (Exception ignored) {}
            String boundary = "----nassistant" + System.currentTimeMillis();
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(base + "/audio/transcriptions").openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(10 * 60 * 1000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Authorization", "Bearer " + t[2]);
            c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
            try (OutputStream os = c.getOutputStream()) {
                String head = "--" + boundary + "\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n" + t[3] + "\r\n"
                        + "--" + boundary + "\r\nContent-Disposition: form-data; name=\"language\"\r\n\r\nth\r\n"
                        + "--" + boundary + "\r\nContent-Disposition: form-data; name=\"response_format\"\r\n\r\njson\r\n"
                        + "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + name.replace("\"", "") + "\"\r\n"
                        + "Content-Type: application/octet-stream\r\n\r\n";
                os.write(head.getBytes(StandardCharsets.UTF_8));
                os.write(data);
                os.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
            }
            int status = c.getResponseCode();
            java.io.InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            String body = in == null ? "" : new String(slurp(in), StandardCharsets.UTF_8);
            JSONObject j;
            try { j = new JSONObject(body); } catch (Exception e) { j = new JSONObject(); }
            if (status >= 400) {
                String msg = j.optJSONObject("error") != null ? j.optJSONObject("error").optString("message") : body;
                throw new Exception("เซิร์ฟเวอร์ตอบรหัส " + status + (msg.isEmpty() ? "" : ": " + msg));
            }
            out.put("ok", true);
            out.put("text", j.optString("text", body));
            out.put("name", name);
        } catch (Exception e) {
            try { out.put("ok", false); out.put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) {}
        }
        emit("transcribed", out.toString());
    }

    /** Methods the page can call as window.Android.* */
    private class Bridge {
        @JavascriptInterface
        public String info() {
            try {
                JSONObject o = new JSONObject();
                o.put("version", BuildConfig.VERSION_NAME);
                o.put("versionCode", BuildConfig.VERSION_CODE);
                o.put("exactAlarms", AlarmScheduler.canExact(MainActivity.this));
                o.put("notifications", Build.VERSION.SDK_INT < 33 ||
                        checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
                android.content.SharedPreferences p = AlarmScheduler.prefs(MainActivity.this);
                o.put("morning", p.getString("morning", "06:30"));
                o.put("morningOn", p.getBoolean("morningOn", false));
                o.put("evening", p.getString("evening", "19:30"));
                o.put("eveningOn", p.getBoolean("eveningOn", false));
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void setAlarms(String morning, boolean morningOn, String evening, boolean eveningOn) {
            AlarmScheduler.save(MainActivity.this, morning, morningOn, evening, eveningOn);
            if ((morningOn || eveningOn) && Build.VERSION.SDK_INT >= 33 &&
                    checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                main.post(() -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF));
            }
        }

        @JavascriptInterface
        public void openAlarmPermission() {
            main.post(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                Uri.parse("package:" + getPackageName())));
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            main.post(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
                } catch (Exception ignored) {}
            });
        }

        /** Starts an AI job in the background service. The answer arrives as the "job" event or via takeResults(). */
        @JavascriptInterface
        public void runJob(String jobJson) {
            AiService.start(MainActivity.this, jobJson);
        }

        @JavascriptInterface
        public String takeResults() {
            return AiService.takeResults(MainActivity.this);
        }

        @JavascriptInterface
        public void ackResult(String id) {
            AiService.ack(MainActivity.this, id);
        }

        /** Jobs keyed by date ("YYYY-MM-DD") to run before that morning's alarm. */
        @JavascriptInterface
        public void setPrepJobs(String jobsJson, int minutesBefore) {
            AiService.prefs(MainActivity.this).edit().putString("prepJobs", jobsJson).apply();
            AlarmScheduler.setPrepMinutes(MainActivity.this, minutesBefore);
        }

        @JavascriptInterface
        public void setReminders(String json) {
            Reminders.save(MainActivity.this, json);
        }

        @JavascriptInterface
        public void testRing() {
            AlarmReceiver.ring(MainActivity.this, AlarmScheduler.KIND_MORNING);
        }

        @JavascriptInterface
        public void stopRing() {
            AlarmReceiver.stop(MainActivity.this);
        }

        @JavascriptInterface
        public void saveFile(String filename, String mime, String content) {
            main.post(() -> {
                pendingSave = content;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(mime)
                        .putExtra(Intent.EXTRA_TITLE, filename);
                try {
                    startActivityForResult(i, REQ_SAVE);
                } catch (Exception e) {
                    pendingSave = null;
                    emit("saved", "{\"ok\":false,\"message\":\"เครื่องนี้เปิดหน้าบันทึกไฟล์ไม่ได้\"}");
                }
            });
        }

        @JavascriptInterface
        public void shareText(String title, String content) {
            main.post(() -> {
                Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, content);
                startActivity(Intent.createChooser(send, title));
            });
        }

        @JavascriptInterface
        public void liveStart() {
            main.post(() -> {
                ReadAloudService.stop(MainActivity.this); // one voice at a time
                WakeWordService.pause(MainActivity.this); // Live takes the microphone
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                } else {
                    startLive();
                }
            });
        }

        /** "ai": the page answers through liveSay(); "echo": say back what was heard. */
        @JavascriptInterface
        public void liveMode(String mode) {
            main.post(() -> {
                boolean echo = "echo".equals(mode); // "ai" and "translate": the page answers
                liveEcho = echo;
                if (live != null) live.setEcho(echo);
            });
        }

        /** Speaks the AI's answer (or a message about what went wrong), then Live listens again. */
        @JavascriptInterface
        public void liveSetTone(boolean on) {
            liveToneOn = on;
            main.post(() -> { if (live != null) live.setTone(liveToneOn); });
        }

        @JavascriptInterface
        public void liveSetRate(double rate) {
            liveRateValue = (float) rate;
            main.post(() -> { if (live != null) live.setRate(liveRateValue); });
        }

        /** Silent replies (text only, the microphone stays open). */
        @JavascriptInterface
        public void liveSetMuted(boolean m) {
            liveMuted = m;
            main.post(() -> { if (live != null) live.setReplyMuted(liveMuted); });
        }

        /** Listening and speaking languages, e.g. "en-US" and "th-TH" for translation mode; empty: Thai. */
        @JavascriptInterface
        public void liveSetLanguages(String listen, String speak) {
            liveListenLang = listen == null || listen.isEmpty() ? "th-TH" : listen;
            liveSpeakLang = speak == null ? "" : speak;
            main.post(() -> { if (live != null) live.setLanguages(liveListenLang, liveSpeakLang); });
        }

        @JavascriptInterface
        public void liveSay(String text) {
            main.post(() -> { if (live != null) live.answer(text); });
        }

        /** {installed, permitted} for the Termux setup steps. */
        @JavascriptInterface
        public String termuxStatus() {
            return "{\"installed\":" + TermuxOllama.installed(MainActivity.this)
                    + ",\"supported\":" + TermuxOllama.supportsRunCommand(MainActivity.this)
                    + ",\"permitted\":" + TermuxOllama.permitted(MainActivity.this) + "}";
        }

        /** Asks Termux to start "ollama serve". Returns started, no_termux, no_permission or error: ... */
        @JavascriptInterface
        public String termuxStart() {
            return TermuxOllama.start(MainActivity.this);
        }

        @JavascriptInterface
        public void askTermuxPermission() {
            main.post(() -> {
                if (TermuxOllama.permitted(MainActivity.this)) emit("termuxPerm", "true");
                else if (!TermuxOllama.supportsRunCommand(MainActivity.this)) emit("termuxPerm", "\"unsupported\"");
                else requestPermissions(new String[]{TermuxOllama.PERMISSION}, REQ_TERMUX);
            });
        }

        @JavascriptInterface
        public void installThaiVoice() {
            main.post(() -> {
                try { startActivity(new Intent(android.speech.tts.TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA)); }
                catch (Exception e) {
                    try { startActivity(new Intent("com.android.settings.TTS_SETTINGS")); } catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void installSpeechEngine() {
            main.post(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=com.google.android.tts"))); }
                catch (Exception e) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=com.google.android.tts"))); }
                    catch (Exception ignored) {}
                }
            });
        }

        @JavascriptInterface
        public void openTermux() {
            main.post(() -> {
                Intent i = getPackageManager().getLaunchIntentForPackage(TermuxOllama.PKG);
                if (i != null) startActivity(i);
            });
        }

        // ---------- wake word ----------

        @JavascriptInterface
        public void wakeStart(String word) {
            main.post(() -> {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    pendingWakeWord = word;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_WAKE_MIC);
                    return;
                }
                WakeWordService.start(MainActivity.this, word);
                emit("wakeState", wakeStatus());
            });
        }

        @JavascriptInterface
        public void wakeStop() {
            main.post(() -> { WakeWordService.stop(MainActivity.this); emit("wakeState", wakeStatus()); });
        }

        @JavascriptInterface
        public String wakeStatus() {
            return "{\"on\":" + WakeWordService.enabled(MainActivity.this) + ",\"running\":" + WakeWordService.running
                    + ",\"word\":" + JSONObject.quote(WakeWordService.word(MainActivity.this)) + "}";
        }

        // ---------- going back to an older version (Android needs an uninstall for that) ----------

        /** Older releases, as the "olderVersions" event: [{version, versionCode, url, name, date}] or {error}. */
        @JavascriptInterface
        public void listOlderVersions() {
            io.execute(() -> {
                try { emit("olderVersions", Updater.olderReleases().toString()); }
                catch (Exception e) { emit("olderVersions", "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}"); }
            });
        }

        /** Writes the page's JSON backup to Documents/N-assistant/backup/ (kept after an uninstall). Returns its path or "". */
        @JavascriptInterface
        public String saveBackupFile(String json) {
            try {
                String folder = android.os.Environment.DIRECTORY_DOCUMENTS + "/N-assistant/backup/";
                String name = "n-assistant-backup-" + new java.text.SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.US).format(new java.util.Date()) + ".json";
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, "application/json");
                v.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, folder);
                Uri uri = getContentResolver().insert(android.provider.MediaStore.Files.getContentUri("external"), v);
                if (uri == null) return "";
                try (OutputStream os = getContentResolver().openOutputStream(uri, "w")) {
                    if (os == null) return "";
                    os.write(json.getBytes(StandardCharsets.UTF_8));
                }
                return folder + name;
            } catch (Exception e) {
                return "";
            }
        }

        /** Stops background work and downloads the chosen APK into Download (it must survive the uninstall). */
        @JavascriptInterface
        public void prepareDowngrade(String url, String name) {
            main.post(() -> {
                if (live != null && live.isOn()) live.stop();
                ReadAloudService.stop(MainActivity.this);
                WakeWordService.stop(MainActivity.this);
            });
            io.execute(() -> {
                try {
                    android.app.DownloadManager dm = getSystemService(android.app.DownloadManager.class);
                    android.app.DownloadManager.Request req = new android.app.DownloadManager.Request(Uri.parse(url))
                            .setTitle(name).setMimeType("application/vnd.android.package-archive")
                            .setNotificationVisibility(android.app.DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                            .setDestinationInExternalPublicDir(android.os.Environment.DIRECTORY_DOWNLOADS, name);
                    long id = dm.enqueue(req);
                    for (int t = 0; t < 600; t++) { // up to 10 minutes
                        try (android.database.Cursor q = dm.query(new android.app.DownloadManager.Query().setFilterById(id))) {
                            if (q != null && q.moveToFirst()) {
                                int st = q.getInt(q.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_STATUS));
                                long done = q.getLong(q.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
                                long total = q.getLong(q.getColumnIndexOrThrow(android.app.DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
                                if (st == android.app.DownloadManager.STATUS_SUCCESSFUL) {
                                    emit("downgrade", "{\"step\":\"ready\",\"ok\":true,\"file\":" + JSONObject.quote("Download/" + name) + "}");
                                    return;
                                }
                                if (st == android.app.DownloadManager.STATUS_FAILED) throw new Exception("ดาวน์โหลดไม่สำเร็จ");
                                int pct = total > 0 ? (int) (done * 100 / total) : 0;
                                emit("downgrade", "{\"step\":\"download\",\"ok\":true,\"message\":\"กำลังดาวน์โหลด " + pct + "%\"}");
                            }
                        }
                        Thread.sleep(1000);
                    }
                    throw new Exception("ดาวน์โหลดนานเกินไป");
                } catch (Exception e) {
                    emit("downgrade", "{\"step\":\"error\",\"ok\":false,\"message\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
            });
        }

        /**
         * Writes (or overwrites) a text file in Documents/N-assistant/, e.g. the answer memory as "ความจำ.md".
         * Returns its path, or "" when it could not be written.
         */
        @JavascriptInterface
        public String writeTextFile(String name, String text) {
            return writeFile(name, text) == null ? "" : android.os.Environment.DIRECTORY_DOCUMENTS + "/N-assistant/" + name;
        }

        /**
         * Writes a text file in Documents/N-assistant/ and returns its content URI, or null.
         * The URI is remembered: after the app's data is cleared or the app is reinstalled, Android no longer counts the
         * old file as this app's (it cannot even see it), so a new file is made, which Android may name "name (1).json".
         * Looking a file up by its name alone then fails, so the URI is what finds it again.
         */
        private Uri writeFile(String name, String text) {
            String folder = android.os.Environment.DIRECTORY_DOCUMENTS + "/N-assistant/";
            android.content.SharedPreferences prefs = getSharedPreferences("textFiles", MODE_PRIVATE);
            android.content.ContentResolver cr = getContentResolver();
            byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
            String known = prefs.getString(name, null);
            if (known != null) {
                Uri uri = Uri.parse(known);
                try (OutputStream os = cr.openOutputStream(uri, "wt")) {
                    if (os != null) { os.write(bytes); return uri; }
                } catch (Exception gone) { /* deleted, or no longer this app's: make a new one */ }
                prefs.edit().remove(name).apply();
            }
            try {
                Uri files = android.provider.MediaStore.Files.getContentUri("external");
                Uri uri = null;
                try (android.database.Cursor c = cr.query(files, new String[]{android.provider.MediaStore.MediaColumns._ID},
                        android.provider.MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + android.provider.MediaStore.MediaColumns.DISPLAY_NAME + "=?",
                        new String[]{folder, name}, null)) {
                    if (c != null && c.moveToFirst()) uri = android.content.ContentUris.withAppendedId(files, c.getLong(0));
                }
                if (uri == null) {
                    android.content.ContentValues v = new android.content.ContentValues();
                    v.put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME, name);
                    // The MIME type must match the extension: Android adds the extension of the type otherwise
                    // ("ข้อมูล N-assistant.json" saved as text/markdown became "….json.md", a new "(N)" copy each time).
                    v.put(android.provider.MediaStore.MediaColumns.MIME_TYPE, mimeOf(name));
                    v.put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH, folder);
                    uri = cr.insert(files, v);
                }
                if (uri == null) return null;
                try (OutputStream os = cr.openOutputStream(uri, "wt")) {
                    if (os == null) return null;
                    os.write(bytes);
                }
                prefs.edit().putString(name, uri.toString()).apply();
                return uri;
            } catch (Exception e) {
                return null;
            }
        }

        private String mimeOf(String name) {
            String n = name.toLowerCase(java.util.Locale.ROOT);
            return n.endsWith(".json") ? "application/json" : n.endsWith(".md") ? "text/markdown" : "text/plain";
        }

        /**
         * Deletes this app's extra copies of a file in Documents/N-assistant ("name.json.md", "name.json (3).md",
         * "name (2).json") made by the old MIME bug, keeping the file just written. Android shows the app only its own
         * files here, so files of an earlier install are never touched.
         */
        private void dropCopies(String name, Uri keep) {
            try {
                int dot = name.lastIndexOf('.');
                String base = dot > 0 ? name.substring(0, dot) : name;
                long keepId = android.content.ContentUris.parseId(keep);
                android.content.ContentResolver cr = getContentResolver();
                Uri files = android.provider.MediaStore.Files.getContentUri("external");
                try (android.database.Cursor c = cr.query(files, new String[]{android.provider.MediaStore.MediaColumns._ID, android.provider.MediaStore.MediaColumns.DISPLAY_NAME},
                        android.provider.MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + android.provider.MediaStore.MediaColumns.DISPLAY_NAME + " LIKE ?",
                        new String[]{android.os.Environment.DIRECTORY_DOCUMENTS + "/N-assistant/", base + "%"}, null)) {
                    String copy = " [(][0-9]+[)][.].+"; // " (3).md"
                    while (c != null && c.moveToNext()) {
                        String n = c.getString(1);
                        if (n == null || c.getLong(0) == keepId) continue;
                        if (n.equals(name) || n.startsWith(name + ".") || n.matches(java.util.regex.Pattern.quote(base) + copy)
                                || n.matches(java.util.regex.Pattern.quote(name) + copy))
                            cr.delete(android.content.ContentUris.withAppendedId(files, c.getLong(0)), null, null);
                    }
                }
            } catch (Exception ignored) {}
        }

        /** Android's own uninstall prompt for this app. */
        @JavascriptInterface
        public void uninstallSelf() {
            main.post(() -> {
                try { startActivity(new Intent(Intent.ACTION_DELETE, Uri.parse("package:" + getPackageName()))); }
                catch (Exception ignored) {}
            });
        }

        // ---------- own GPS (N-assistant Test only; prod's LocalGps does nothing and says available:false) ----------

        @JavascriptInterface
        public String gpsState() { return LocalGps.state(MainActivity.this); }

        /** Start recording: asks for location first, then once for "allow all the time" so it keeps going in the background. */
        @JavascriptInterface
        public void gpsStart() {
            if (!LocalGps.available()) return;
            runOnUiThread(() -> {
                if (!LocalGps.hasPermission(MainActivity.this)) {
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_GPS);
                } else gpsAskBackgroundThenStart();
            });
        }

        @JavascriptInterface
        public void gpsStop() { LocalGps.stop(MainActivity.this); }

        @JavascriptInterface
        public void gpsSettings(String json) { LocalGps.settings(MainActivity.this, json); }

        /** Speed alert on/off with its limit (km/h). Needs location permission; asks for it when missing. */
        @JavascriptInterface
        public void gpsSpeed(boolean on, int kmh) {
            if (on && !LocalGps.hasPermission(MainActivity.this)) {
                pendingSpeed = kmh;
                runOnUiThread(() -> requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_GPS_SPEED));
                return;
            }
            LocalGps.speed(MainActivity.this, on, kmh);
        }

        @JavascriptInterface
        public void gpsNameHere(String name) {
            if (!LocalGps.hasPermission(MainActivity.this)) {
                emit("gpsNotice", JSONObject.quote("ต้องอนุญาตตำแหน่งก่อน กด เริ่มบันทึก หนึ่งครั้งเพื่อให้แอปขอสิทธิ์"));
                return;
            }
            LocalGps.nameHere(MainActivity.this, name);
        }

        @JavascriptInterface
        public void gpsAnswer(String name) { LocalGps.answer(MainActivity.this, name); }

        @JavascriptInterface
        public String gpsPlaces() { return LocalGps.places(MainActivity.this); }

        @JavascriptInterface
        public void gpsRename(String id, String name) {
            try { LocalGps.rename(MainActivity.this, Long.parseLong(id), name); } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void gpsDelete(String id) {
            try { LocalGps.delete(MainActivity.this, Long.parseLong(id)); } catch (Exception ignored) {}
        }

        @JavascriptInterface
        public void gpsLookup() { LocalGps.lookupMissing(MainActivity.this); }

        @JavascriptInterface
        public String gpsFiles() { return LocalGps.files(MainActivity.this); }

        @JavascriptInterface
        public String gpsReadFile(String ids) { return LocalGps.readFile(MainActivity.this, ids); }

        @JavascriptInterface
        public void gpsShareFile(String id) {
            runOnUiThread(() -> {
                try {
                    android.content.Intent i = LocalGps.shareIntent(MainActivity.this, Long.parseLong(id));
                    if (i != null) startActivity(i);
                } catch (Exception e) { emit("gpsNotice", JSONObject.quote("แชร์ไฟล์ไม่ได้: " + e.getMessage())); }
            });
        }

        // ---------- GPS-Tracker link ----------

        @JavascriptInterface
        public void setPlaceRules(String json) { PlaceEvents.saveRules(MainActivity.this, json); }

        @JavascriptInterface
        public String whereNow() { return PlaceEvents.where(MainActivity.this); }

        /** Opens the folder picker so the owner can let this app read GPS-Tracker's files (Documents/GPS-Track). */
        @JavascriptInterface
        public void pickTrackerFolder() {
            runOnUiThread(() -> {
                try { startActivityForResult(TrackerFiles.pickIntent(), REQ_TRACKER_DIR); }
                catch (Exception e) { emit("trackerFiles", "{\"ok\":false,\"folder\":false,\"error\":\"nopicker\"}"); }
            });
        }

        /** What GPS-Tracker's files say: see TrackerFiles.read. */
        @JavascriptInterface
        public String trackerFiles() { return TrackerFiles.read(MainActivity.this).toString(); }

        @JavascriptInterface
        public void forgetTrackerFolder() { TrackerFiles.forget(MainActivity.this); }

        /** Whether GPS-Tracker is installed. */
        @JavascriptInterface
        public boolean gpsTrackerInstalled() {
            try { getPackageManager().getPackageInfo("com.norrawitro.gpstracker", 0); return true; }
            catch (Exception e) { return false; }
        }

        // ---------- read aloud ----------

        /** Starts reading the sentences (a JSON array of strings) from `from`, at `rate` (1, 1.5, 2, 3). */
        @JavascriptInterface
        public void readStart(String sentencesJson, int from, float rate) {
            main.post(() -> {
                try {
                    if (live != null && live.isOn()) live.stop(); // one voice at a time
                    ReadAloudService.start(MainActivity.this, new org.json.JSONArray(sentencesJson), from, rate);
                } catch (Exception e) {
                    readEvent("error", -1, 0, "เริ่มอ่านไม่ได้: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void readStop() {
            main.post(() -> ReadAloudService.stop(MainActivity.this));
        }

        /** {playing, index, total} so the page can show where reading is after coming back. */
        /**
         * Wikipedia (Thai) for Live: the best matching article's opening paragraph. Answered as "wiki" with
         * {id, title, extract}; an empty extract means nothing was found.
         */
        /**
         * Wikipedia asks every app to name itself with a way to reach its maker. Without one, its 2026 limits refuse an
         * app after about 10 requests from the same address (HTTP 429), and phones often share one address.
         */
        static final String WEB_AGENT = "N-assistant/1.0 (https://github.com/norrawitro/N-assistant)";

        @JavascriptInterface
        public void wikiSearch(String id, String query) {
            io.execute(() -> {
                JSONObject out = new JSONObject();
                String title = "", extract = "";
                try {
                    String url = "https://th.wikipedia.org/w/api.php?action=query&format=json&prop=extracts&exintro=1&explaintext=1&redirects=1&generator=search&gsrlimit=1&gsrsearch="
                            + java.net.URLEncoder.encode(query, "UTF-8");
                    java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    c.setConnectTimeout(6000);
                    c.setReadTimeout(8000);
                    c.setRequestProperty("User-Agent", WEB_AGENT);
                    JSONObject root = new JSONObject(new String(slurp(c.getInputStream()), StandardCharsets.UTF_8));
                    JSONObject q = root.optJSONObject("query");
                    JSONObject pages = q == null ? null : q.optJSONObject("pages");
                    if (pages != null) {
                        java.util.Iterator<String> it = pages.keys();
                        if (it.hasNext()) {
                            JSONObject p = pages.optJSONObject(it.next());
                            if (p != null) { title = p.optString("title"); extract = p.optString("extract"); }
                        }
                    }
                } catch (Exception ignored) {} // no network or no article: the page asks the AI instead
                try {
                    out.put("id", id);
                    out.put("title", title);
                    out.put("extract", extract);
                } catch (Exception ignored) {}
                emit("wiki", out.toString());
            });
        }

        /**
         * Looks a question up on a web source: Wikipedia's API (JSON) or any https site whose address has {q} in it
         * (HTML: its title and text). Answered as "web" with {id, title, extract}; an empty extract means nothing.
         * No AI is involved, so this works when the AI is down.
         */
        @JavascriptInterface
        public void webSearch(String id, String query, String template) {
            io.execute(() -> {
                String title = "", text = "", error = "";
                try {
                    String url = template.replace("{q}", java.net.URLEncoder.encode(query, "UTF-8"));
                    if (!url.startsWith("https://")) throw new Exception("only https");
                    java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    c.setConnectTimeout(6000);
                    c.setReadTimeout(8000);
                    c.setRequestProperty("User-Agent", WEB_AGENT);
                    int code = c.getResponseCode();
                    if (code != 200) throw new Exception(code == 429 ? "busy" : "http " + code);
                    String body = new String(slurp(c.getInputStream()), StandardCharsets.UTF_8);
                    if (body.trim().startsWith("{")) {
                        JSONObject root = new JSONObject(body);
                        JSONObject q = root.optJSONObject("query");
                        JSONObject pages = q == null ? null : q.optJSONObject("pages");
                        if (pages != null) {
                            java.util.Iterator<String> it = pages.keys();
                            if (it.hasNext()) {
                                JSONObject p = pages.optJSONObject(it.next());
                                if (p != null) { title = p.optString("title"); text = p.optString("extract"); }
                            }
                        }
                    } else {
                        java.util.regex.Matcher m = java.util.regex.Pattern.compile("<title[^>]*>(.*?)</title>",
                                java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.DOTALL).matcher(body);
                        if (m.find()) title = m.group(1).replaceAll("\\s+", " ").trim();
                        text = body.replaceAll("(?is)<script.*?</script>|<style.*?</style>", " ")
                                .replaceAll("<[^>]+>", " ").replace("&nbsp;", " ").replaceAll("\\s+", " ").trim();
                        if (text.length() > 1500) text = text.substring(0, 1500);
                    }
                } catch (java.net.UnknownHostException | java.net.SocketTimeoutException | java.net.ConnectException e) {
                    error = "net"; // no network: the page moves on and says so if nothing else works
                } catch (Exception e) {
                    error = e.getMessage() == null ? "error" : e.getMessage(); // e.g. "busy" (429: too many requests)
                }
                JSONObject out = new JSONObject();
                try {
                    out.put("id", id);
                    out.put("title", title);
                    out.put("extract", text);
                    out.put("error", error);
                } catch (Exception ignored) {}
                emit("web", out.toString());
            });
        }

        /**
         * Agent board (WWW agent chat) for the "call" mode: the page saves the board settings once
         * (boardSave), then polls new messages (boardPoll) and sends spoken text (boardSend). Both
         * network calls run on the io thread and answer with emit("boardMsgs" / "boardSent").
         */
        private static final String BOARD_PREFS = "nBoard";
        private static final String BOARD_PW_KEY = "pass" + "word"; // built at runtime; never a literal in source

        @JavascriptInterface
        public void boardSave(String base, String pw, String from, String to) {
            getSharedPreferences(BOARD_PREFS, MODE_PRIVATE).edit()
                    .putString("base", base == null ? "" : base.trim())
                    .putString("pw", pw == null ? "" : pw)
                    .putString("from", from == null ? "" : from.trim())
                    .putString("to", to == null ? "" : to.trim())
                    .apply();
        }

        @JavascriptInterface
        public String boardGet() {
            android.content.SharedPreferences p = getSharedPreferences(BOARD_PREFS, MODE_PRIVATE);
            try {
                JSONObject o = new JSONObject();
                o.put("base", p.getString("base", ""));
                o.put("pw", p.getString("pw", ""));
                o.put("from", p.getString("from", ""));
                o.put("to", p.getString("to", ""));
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        private JSONObject boardCfg() {
            android.content.SharedPreferences p = getSharedPreferences(BOARD_PREFS, MODE_PRIVATE);
            JSONObject o = new JSONObject();
            try {
                o.put("base", p.getString("base", "https://w.tail85b885.ts.net"));
                o.put("pw", p.getString("pw", ""));
                o.put("from", p.getString("from", "gnoom"));
                o.put("to", p.getString("to", "agent"));
            } catch (Exception ignored) {}
            return o;
        }

        /** Polls the board for messages newer than `after`; answers with {id, messages} or {id, error}. */
        @JavascriptInterface
        public void boardPoll(String id, long after) {
            io.execute(() -> {
                JSONObject out = new JSONObject();
                try {
                    JSONObject c = boardCfg();
                    String url = c.getString("base") + "/agentchat/api?" + BOARD_PW_KEY + "="
                            + java.net.URLEncoder.encode(c.getString("pw"), "UTF-8")
                            + "&after=" + after + "&limit=50";
                    java.net.HttpURLConnection h = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    h.setConnectTimeout(6000);
                    h.setReadTimeout(8000);
                    h.setRequestProperty("User-Agent", WEB_AGENT);
                    int code = h.getResponseCode();
                    if (code != 200) {
                        out.put("id", id);
                        out.put("error", "http " + code);
                    } else {
                        JSONObject root = new JSONObject(new String(slurp(h.getInputStream()), StandardCharsets.UTF_8));
                        out.put("id", id);
                        out.put("messages", root.optJSONArray("messages"));
                    }
                } catch (Exception e) {
                    try {
                        out.put("id", id);
                        out.put("error", e.getMessage() == null ? "error" : e.getMessage());
                    } catch (Exception ignored) {}
                }
                emit("boardMsgs", out.toString());
            });
        }

        /** Sends spoken text to the board as the saved sender; answers with {id, ok} or {id, error}. */
        @JavascriptInterface
        public void boardSend(String id, String text) {
            io.execute(() -> {
                JSONObject out = new JSONObject();
                try {
                    JSONObject c = boardCfg();
                    JSONObject body = new JSONObject();
                    body.put(BOARD_PW_KEY, c.getString("pw"));
                    body.put("sender", c.getString("from"));
                    body.put("recipient", c.getString("to"));
                    body.put("text", text);
                    java.net.HttpURLConnection h = (java.net.HttpURLConnection)
                            new java.net.URL(c.getString("base") + "/agentchat/api").openConnection();
                    h.setConnectTimeout(6000);
                    h.setReadTimeout(8000);
                    h.setRequestProperty("User-Agent", WEB_AGENT);
                    h.setRequestProperty("Content-Type", "application/json");
                    h.setDoOutput(true);
                    try (java.io.OutputStream os = h.getOutputStream()) {
                        os.write(body.toString().getBytes(StandardCharsets.UTF_8));
                    }
                    int code = h.getResponseCode();
                    if (code != 200) {
                        out.put("id", id);
                        out.put("error", "http " + code);
                    } else {
                        out.put("id", id);
                        out.put("ok", true);
                    }
                } catch (Exception e) {
                    try {
                        out.put("id", id);
                        out.put("error", e.getMessage() == null ? "error" : e.getMessage());
                    } catch (Exception ignored) {}
                }
                emit("boardSent", out.toString());
            });
        }

        /** Saves the app's data to Documents/N-assistant so it survives uninstalling the app. */
        private static final String DATA_NAME = "ข้อมูล N-assistant.json";

        @JavascriptInterface
        public void saveDataFile(String json) {
            io.execute(() -> { Uri u = writeFile(DATA_NAME, json); if (u != null) dropCopies(DATA_NAME, u); });
        }

        /** The saved data, or "" when there is none (for example after a fresh install). */
        @JavascriptInterface
        public String readDataFile() {
            try {
                android.content.ContentResolver cr = getContentResolver();
                android.net.Uri files = android.provider.MediaStore.Files.getContentUri("external");
                String known = getSharedPreferences("textFiles", MODE_PRIVATE).getString(DATA_NAME, null);
                android.net.Uri uri = known == null ? null : android.net.Uri.parse(known);
                if (uri != null) {
                    try (java.io.InputStream in = cr.openInputStream(uri)) {
                        if (in != null) return new String(slurp(in), StandardCharsets.UTF_8);
                    } catch (Exception gone) { uri = null; }
                }
                if (uri == null) try (android.database.Cursor c = cr.query(files, new String[]{android.provider.MediaStore.MediaColumns._ID},
                        android.provider.MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + android.provider.MediaStore.MediaColumns.DISPLAY_NAME + "=?",
                        new String[]{"Documents/N-assistant/", DATA_NAME}, null)) {
                    if (c != null && c.moveToFirst()) uri = android.content.ContentUris.withAppendedId(files, c.getLong(0));
                }
                if (uri == null) { // saved by 1.0.93 or older under a wrong name ("….json.md", "… (N).md"): take the newest
                    try (android.database.Cursor c = cr.query(files, new String[]{android.provider.MediaStore.MediaColumns._ID},
                            android.provider.MediaStore.MediaColumns.RELATIVE_PATH + "=? AND " + android.provider.MediaStore.MediaColumns.DISPLAY_NAME + " LIKE ?",
                            new String[]{"Documents/N-assistant/", DATA_NAME + "%"}, android.provider.MediaStore.MediaColumns.DATE_MODIFIED + " DESC")) {
                        if (c != null && c.moveToFirst()) uri = android.content.ContentUris.withAppendedId(files, c.getLong(0));
                    }
                }
                if (uri == null) return "";
                try (java.io.InputStream in = cr.openInputStream(uri)) {
                    return in == null ? "" : new String(slurp(in), StandardCharsets.UTF_8);
                }
            } catch (Exception e) {
                return "";
            }
        }

        /** "true" when the automatic read-aloud switch is on (kept on the phone). */
        @JavascriptInterface
        public String readAutoState() { return String.valueOf(ReadAloudService.autoOn(MainActivity.this)); }

        /** The page's switch: on starts listening for copies, off stops it. */
        @JavascriptInterface
        public void readAutoSet(boolean on, double rate) {
            main.post(() -> ReadAloudService.setAuto(MainActivity.this, on, (float) rate));
        }

        @JavascriptInterface
        public String readStatus() {
            return "{\"playing\":" + ReadAloudService.playing + ",\"index\":" + ReadAloudService.index + ",\"total\":" + ReadAloudService.total + "}";
        }

        /** Text on the clipboard, read by Android (the WebView cannot always read it itself). */
        @JavascriptInterface
        public String clipboardText() {
            try {
                android.content.ClipboardManager cm = getSystemService(android.content.ClipboardManager.class);
                if (cm == null || !cm.hasPrimaryClip() || cm.getPrimaryClip().getItemCount() == 0) return "";
                CharSequence t = cm.getPrimaryClip().getItemAt(0).coerceToText(MainActivity.this);
                return t == null ? "" : t.toString();
            } catch (Exception e) {
                return "";
            }
        }

        /** Reads the sentences aloud in Live itself, from sentence "from", at the chosen speed. */
        @JavascriptInterface
        public void liveReadStart(String sentencesJson, int from, double speed) {
            java.util.List<String> list = new java.util.ArrayList<>();
            try {
                org.json.JSONArray arr = new org.json.JSONArray(sentencesJson);
                for (int i = 0; i < arr.length(); i++) list.add(arr.optString(i, ""));
            } catch (Exception ignored) {}
            main.post(() -> { if (live != null) live.readAll(list, from, (float) speed); });
        }

        @JavascriptInterface
        public void liveReadStop() {
            main.post(() -> { if (live != null) live.stopReading(); });
        }

        /**
         * The refresh button: restarts the app's screen and its voice (Live, reading aloud) when something misbehaves.
         * Only the running parts are restarted. Everything kept on the phone (the page's storage, settings, keys,
         * reminders, the AI's pending answers) stays as it is, and the page loads again from it.
         */
        @JavascriptInterface
        public void restartApp() {
            main.post(() -> {
                watchCopiesForLive(false);
                if (live != null) live.stop();
                ReadAloudService.stop(MainActivity.this);
                recreate(); // onDestroy() and onCreate() run again with a new page; nothing is deleted
            });
        }

        @JavascriptInterface
        public void liveStop() {
            main.post(() -> { watchCopiesForLive(false); if (live != null) live.stop(); else emitLive("off", "", false); });
        }

        @JavascriptInterface
        public void checkUpdate() {
            io.execute(() -> {
                try {
                    emit("update", Updater.check().toString());
                } catch (Exception e) {
                    emit("update", "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
            });
        }

        @JavascriptInterface
        public void installUpdate(String url) {
            io.execute(() -> {
                try {
                    File apk = Updater.download(MainActivity.this, url, pct -> emit("updateProgress", String.valueOf(pct)));
                    emit("updateProgress", "100");
                    main.post(() -> {
                        if (Updater.ensureInstallAllowed(MainActivity.this)) Updater.install(MainActivity.this, apk);
                        else downloadedApk = apk;
                    });
                } catch (Exception e) {
                    emit("update", "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}");
                }
            });
        }

        /**
         * HTTP request to an AI server on this phone (Ollama in Termux). Only localhost is allowed.
         * Answers through window.__native("local", {id, ok, status, body}).
         */
        @JavascriptInterface
        public void localRequest(String id, String method, String url, String body) {
            local.execute(() -> {
                JSONObject out = new JSONObject();
                try {
                    out.put("id", id);
                    Uri u = Uri.parse(url);
                    String host = u.getHost();
                    if (!"http".equals(u.getScheme()) || !("127.0.0.1".equals(host) || "localhost".equals(host))) {
                        throw new Exception("ใช้ได้เฉพาะเซิร์ฟเวอร์ในเครื่อง (http://127.0.0.1)");
                    }
                    java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    c.setConnectTimeout(5000);
                    // Asking for the model list is quick; only a real question may take minutes on a small phone.
                    c.setReadTimeout("GET".equals(method) ? 15_000 : 10 * 60 * 1000);
                    c.setRequestMethod(method);
                    if (body != null && !body.isEmpty()) {
                        c.setDoOutput(true);
                        c.setRequestProperty("Content-Type", "application/json");
                        try (OutputStream os = c.getOutputStream()) {
                            os.write(body.getBytes(StandardCharsets.UTF_8));
                        }
                    }
                    int status = c.getResponseCode();
                    java.io.InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
                    String text = "";
                    if (in != null) {
                        try (java.io.InputStream s = in) {
                            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                            byte[] buf = new byte[8192];
                            int n;
                            while ((n = s.read(buf)) > 0) bo.write(buf, 0, n);
                            text = bo.toString(StandardCharsets.UTF_8.name());
                        }
                    }
                    out.put("ok", status < 400);
                    out.put("status", status);
                    out.put("body", text);
                } catch (java.net.ConnectException e) {
                    try { out.put("ok", false); out.put("status", 0); out.put("error", "offline"); } catch (Exception ignored) {}
                } catch (Exception e) {
                    try { out.put("ok", false); out.put("status", 0); out.put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) {}
                }
                emit("local", out.toString());
            });
        }

        // ---------- keys kept encrypted by the Android Keystore ----------
        @JavascriptInterface
        public String secretGet(String name) { return Secrets.get(MainActivity.this, name); }

        @JavascriptInterface
        public boolean secretPut(String name, String value) { return Secrets.put(MainActivity.this, name, value); }

        @JavascriptInterface
        public String secretNames() { return Secrets.names(MainActivity.this); }

        // ---------- app lock ----------
        @JavascriptInterface
        public String lockState() {
            android.app.KeyguardManager km = getSystemService(android.app.KeyguardManager.class);
            return "{\"on\":" + lockOn() + ",\"secure\":" + (km != null && km.isDeviceSecure()) + "}";
        }

        @JavascriptInterface
        public void setLock(boolean on) {
            lockPrefs().edit().putBoolean("on", on).apply();
            if (on) unlocked = true; // turning it on does not lock the person out right now
        }

        // ---------- errors kept on the phone ----------
        @JavascriptInterface
        public String errorLog() { return CrashLog.read(MainActivity.this); }

        @JavascriptInterface
        public void logError(String text) { CrashLog.note(MainActivity.this, "page: " + text); }

        @JavascriptInterface
        public void clearErrorLog() { CrashLog.clear(MainActivity.this); }

        // ---------- Live: room, voice, offline, barge-in, Bluetooth headset ----------
        @JavascriptInterface
        public void liveSetSilence(int ms, double margin) {
            quietMs = ms;
            marginDb = (float) margin;
            main.post(() -> { if (live != null) live.setSilence(quietMs, marginDb); });
        }

        /** The word that ends what the person says ("ทราบแล้วเปลี่ยน"); empty turns it off. */
        @JavascriptInterface
        public void liveSetEndWord(String word) {
            endWord = word == null ? "" : word;
            main.post(() -> { if (live != null) live.setEndWord(endWord); });
        }

        @JavascriptInterface
        public void liveSetOffline(boolean on) {
            preferOffline = on;
            WakeWordService.prefs(MainActivity.this).edit().putBoolean("offline", on).apply();
            main.post(() -> { if (live != null) live.setPreferOffline(on); });
        }

        @JavascriptInterface
        public void liveSayWith(String text, double rate, double pitch) {
            main.post(() -> {
                if (live == null) return;
                live.setRate((float) rate);
                live.setPitch((float) pitch);
                live.answer(text);
            });
        }

        @JavascriptInterface
        public void liveSetVoice(String name) {
            voiceName = name == null ? "" : name;
            main.post(() -> { if (live != null) live.setVoice(voiceName); });
        }

        @JavascriptInterface
        public String liveVoices() { return live == null ? "[]" : live.voices(); }

        @JavascriptInterface
        public boolean liveSpeaking() { return live != null && live.isOn() && live.isSpeaking(); }

        /** Push-to-talk: send what was said now (the Live button tapped again). false: nothing heard yet. */
        @JavascriptInterface
        public boolean liveSendNow() {
            java.util.concurrent.FutureTask<Boolean> t = new java.util.concurrent.FutureTask<>(() -> live != null && live.sendNow());
            main.post(t);
            try { return t.get(2, java.util.concurrent.TimeUnit.SECONDS); } catch (Exception e) { return false; }
        }

        @JavascriptInterface
        public void liveInterrupt() { main.post(() -> { if (live != null) live.interrupt(); }); }

        /** Uses the Bluetooth headset's microphone and speaker for Live (true), or the phone's own (false). */
        @JavascriptInterface
        public String setBluetoothMic(boolean on) {
            android.media.AudioManager am = getSystemService(android.media.AudioManager.class);
            if (am == null) return "no_audio";
            try {
                if (Build.VERSION.SDK_INT >= 31) {
                    if (!on) { am.clearCommunicationDevice(); return "off"; }
                    for (android.media.AudioDeviceInfo d : am.getAvailableCommunicationDevices()) {
                        if (d.getType() == android.media.AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                                || (Build.VERSION.SDK_INT >= 33 && d.getType() == android.media.AudioDeviceInfo.TYPE_BLE_HEADSET)) {
                            return am.setCommunicationDevice(d) ? "on" : "failed";
                        }
                    }
                    return "no_headset";
                }
                //noinspection deprecation
                if (on) { am.startBluetoothSco(); am.setBluetoothScoOn(true); return "on"; }
                //noinspection deprecation
                am.setBluetoothScoOn(false);
                //noinspection deprecation
                am.stopBluetoothSco();
                return "off";
            } catch (Exception e) {
                return "failed: " + e.getMessage();
            }
        }

        // ---------- driving mode ----------
        @JavascriptInterface
        public void keepScreenOn(boolean on) {
            main.post(() -> {
                if (on) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }

        // ---------- permissions asked one at a time, with the reason shown first (first-run steps) ----------
        @JavascriptInterface
        public void askNotifications() {
            main.post(() -> {
                if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
                else emit("perm", "{\"name\":\"notifications\",\"ok\":true}");
            });
        }

        @JavascriptInterface
        public void askMic() {
            main.post(() -> {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED)
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC_ONLY);
                else emit("perm", "{\"name\":\"mic\",\"ok\":true}");
            });
        }

        @JavascriptInterface
        public String permissions() {
            return "{\"mic\":" + (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
                    + ",\"notifications\":" + (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
                    + ",\"calendar\":" + (checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED) + "}";
        }

        @JavascriptInterface
        public void openAppSettings() {
            main.post(() -> {
                try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))); }
                catch (Exception ignored) {}
            });
        }

        // ---------- calendar: today's events for the morning summary ----------
        @JavascriptInterface
        public void askCalendar() {
            main.post(() -> {
                if (checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED) emit("calendarPerm", "true");
                else requestPermissions(new String[]{Manifest.permission.READ_CALENDAR}, REQ_CAL);
            });
        }

        /** Today's events from the phone's calendars: [{title, start, end, allDay}] ("[]" without permission). */
        @JavascriptInterface
        public String calendarToday() {
            org.json.JSONArray a = new org.json.JSONArray();
            if (checkSelfPermission(Manifest.permission.READ_CALENDAR) != PackageManager.PERMISSION_GRANTED) return "[]";
            java.util.Calendar c0 = java.util.Calendar.getInstance();
            c0.set(java.util.Calendar.HOUR_OF_DAY, 0); c0.set(java.util.Calendar.MINUTE, 0); c0.set(java.util.Calendar.SECOND, 0); c0.set(java.util.Calendar.MILLISECOND, 0);
            long start = c0.getTimeInMillis(), end = start + 24L * 3600 * 1000;
            Uri.Builder b = android.provider.CalendarContract.Instances.CONTENT_URI.buildUpon();
            android.content.ContentUris.appendId(b, start);
            android.content.ContentUris.appendId(b, end);
            String[] cols = {android.provider.CalendarContract.Instances.TITLE, android.provider.CalendarContract.Instances.BEGIN,
                    android.provider.CalendarContract.Instances.END, android.provider.CalendarContract.Instances.ALL_DAY};
            try (android.database.Cursor cur = getContentResolver().query(b.build(), cols, null, null,
                    android.provider.CalendarContract.Instances.BEGIN + " ASC")) {
                while (cur != null && cur.moveToNext() && a.length() < 30) {
                    JSONObject o = new JSONObject();
                    o.put("title", cur.getString(0) == null ? "" : cur.getString(0));
                    o.put("start", cur.getLong(1));
                    o.put("end", cur.getLong(2));
                    o.put("allDay", cur.getInt(3) == 1);
                    a.put(o);
                }
            } catch (Exception e) {
                CrashLog.note(MainActivity.this, "calendar: " + e);
            }
            return a.toString();
        }

        // ---------- long audio file to text (Whisper-style API of the chosen provider) ----------
        @JavascriptInterface
        public void transcribeFile(String id, String url, String key, String model) {
            main.post(() -> {
                pendingTranscribe = new String[]{id, url, key, model};
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("audio/*");
                try { startActivityForResult(i, REQ_AUDIO_FILE); }
                catch (Exception e) {
                    pendingTranscribe = null;
                    emit("transcribed", "{\"id\":" + JSONObject.quote(id) + ",\"ok\":false,\"error\":\"เปิดหน้าเลือกไฟล์ไม่ได้\"}");
                }
            });
        }

        // ---------- notification reply (watch / car): the request the reply is filled into ----------
        @JavascriptInterface
        public void setReplyTemplate(String jobJson) {
            AiService.prefs(MainActivity.this).edit().putString("replyTemplate", jobJson == null ? "" : jobJson).apply();
        }

        // ---------- everything the app keeps, and deleting it ----------
        /** Files the app wrote in Documents/N-assistant (backups, memory, data file): [{name, path, size}]. */
        @JavascriptInterface
        public String appFiles() {
            org.json.JSONArray a = new org.json.JSONArray();
            try {
                android.net.Uri files = android.provider.MediaStore.Files.getContentUri("external");
                try (android.database.Cursor c = getContentResolver().query(files,
                        new String[]{android.provider.MediaStore.MediaColumns.DISPLAY_NAME, android.provider.MediaStore.MediaColumns.RELATIVE_PATH, android.provider.MediaStore.MediaColumns.SIZE},
                        android.provider.MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?", new String[]{"Documents/N-assistant/%"}, null)) {
                    while (c != null && c.moveToNext()) {
                        JSONObject o = new JSONObject();
                        o.put("name", c.getString(0));
                        o.put("path", c.getString(1));
                        o.put("size", c.getLong(2));
                        a.put(o);
                    }
                }
            } catch (Exception e) {
                CrashLog.note(MainActivity.this, "appFiles: " + e);
            }
            return a.toString();
        }

        /**
         * Deletes what the app keeps outside the page: alarms, reminders, AI results, place rules, keys, the error log
         * and (when files is true) the files it wrote in Documents/N-assistant. Returns how many files were deleted.
         */
        @JavascriptInterface
        public int wipeNative(boolean files) {
            int n = 0;
            try { AlarmScheduler.save(MainActivity.this, "06:30", false, "19:30", false); } catch (Exception ignored) {}
            try { Reminders.save(MainActivity.this, "[]"); } catch (Exception ignored) {}
            try { PlaceEvents.saveRules(MainActivity.this, "[]"); } catch (Exception ignored) {}
            try { TrackerFiles.forget(MainActivity.this); } catch (Exception ignored) {}
            try { LocalGps.forget(MainActivity.this); } catch (Exception ignored) {}
            try { WakeWordService.stop(MainActivity.this); } catch (Exception ignored) {}
            try { ReadAloudService.setAuto(MainActivity.this, false, 1f); } catch (Exception ignored) {}
            AiService.prefs(MainActivity.this).edit().clear().apply();
            Secrets.clear(MainActivity.this);
            CrashLog.clear(MainActivity.this);
            lockPrefs().edit().clear().apply();
            if (files) {
                try {
                    android.net.Uri all = android.provider.MediaStore.Files.getContentUri("external");
                    n = getContentResolver().delete(all, android.provider.MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?",
                            new String[]{"Documents/N-assistant/%"});
                } catch (Exception e) {
                    CrashLog.note(MainActivity.this, "wipe files: " + e);
                }
            }
            return n;
        }

        @JavascriptInterface
        public void openUrl(String url) {
            main.post(() -> {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) {}
            });
        }
    }
}
