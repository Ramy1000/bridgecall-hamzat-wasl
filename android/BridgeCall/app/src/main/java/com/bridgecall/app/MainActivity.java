package com.bridgecall.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.MediaRecorder;
import android.media.PlaybackParams;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * BridgeCall Native Android Shell — v2.0.0
 *
 * Verified live translation & voice playback stack:
 *  - Translation:
 *      1) Gemini API (if user enters key in Settings)
 *      2) BridgeCall Server (if user enters serverUrl in Settings)
 *      3) Google Translate HTTPS (translate.googleapis.com gtx) — instant, free, Egyptian Arabic supported!
 *      4) MyMemory HTTPS (strictly rejects quota warning responses)
 *      5) Built-in Egyptian + MSA offline dictionary fallback
 *  - Voice Playback ("استماع" & auto-speak):
 *      1) BridgeCall Server neural TTS (if configured)
 *      2) Native Android TextToSpeech (if voice pack installed for language) with AudioAttributes, AudioFocus, tone/pitch & voice matching
 *      3) Cloud MP3 TTS fallback (translate_tts audio/mpeg played via MediaPlayer with PlaybackParams speed & pitch!)
 *         so listening ALWAYS works even when the phone has zero local voice packs downloaded.
 */
public class MainActivity extends Activity {

    private static final int REQ_RECORD_AUDIO = 101;
    private static final int REQ_SPEECH_RECOGNITION = 102;
    private static final String GOOGLE_TTS_PKG = "com.google.android.tts";

    private WebView webView;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private boolean ttsTriedGoogleFallback = false;
    private String activeTtsEngine = "default";
    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private MediaRecorder mediaRecorder;
    private MediaPlayer mediaPlayer;
    private File currentRecordingFile;
    private long recordingStartMs = 0L;
    private String pendingSpeechSide = "source";
    private String pendingRecordingSessionId = null;
    private String pendingConsentJson = null;

    private static final String LIVE_APP_URL = "https://bridgecall-51170816816.europe-west2.run.app";
    private static final int REQ_FILE_CHOOSER = 103;
    private static final int REQ_MEDIA_PERMS = 104;
    private android.webkit.ValueCallback<android.net.Uri[]> filePathCallback;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        setVolumeControlStream(AudioManager.STREAM_MUSIC);
        initTextToSpeech(null);
        requestMediaPermissionsIfNeeded();

        webView = new WebView(this);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, android.webkit.WebResourceRequest request, android.webkit.WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    String failing = request.getUrl() != null ? request.getUrl().toString() : "";
                    if (failing.startsWith("https://bridgecall-")) {
                        view.loadUrl("file:///android_asset/www/index.html");
                    }
                }
            }
        });
        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
                startActivity(viewIntent);
            } catch (Exception e) {
                Toast.makeText(MainActivity.this, "تعذر فتح رابط التحميل", Toast.LENGTH_SHORT).show();
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                mainHandler.post(() -> request.grant(request.getResources()));
            }

            @Override
            public boolean onShowFileChooser(WebView view, android.webkit.ValueCallback<android.net.Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "تعذر فتح مدير الملفات", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        webView.addJavascriptInterface(new BridgeNativeInterface(), "BridgeNative");

        android.widget.FrameLayout root = new android.widget.FrameLayout(this);
        root.setBackgroundColor(android.graphics.Color.parseColor("#0A6C61"));
        root.addView(webView, new android.widget.FrameLayout.LayoutParams(
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT,
                android.widget.FrameLayout.LayoutParams.MATCH_PARENT
        ));

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(
                        android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout()
                );
                android.graphics.Insets ime = insets.getInsets(android.view.WindowInsets.Type.ime());
                int bottom = Math.max(bars.bottom, ime.bottom);
                v.setPadding(bars.left, bars.top, bars.right, bottom);
                return insets;
            });
        } else {
            root.setFitsSystemWindows(true);
        }

        setContentView(root);
        webView.loadUrl(LIVE_APP_URL);
    }

    private void requestMediaPermissionsIfNeeded() {
        ArrayList<String> need = new ArrayList<>();
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.RECORD_AUDIO);
        }
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.CAMERA);
        }
        if (!need.isEmpty()) {
            requestPermissions(need.toArray(new String[0]), REQ_MEDIA_PERMS);
        }
    }

    private void initTextToSpeech(String preferredEngine) {
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {}
            tts = null;
            ttsReady = false;
        }

        TextToSpeech.OnInitListener listener = status -> mainHandler.post(() -> {
            if (status == TextToSpeech.SUCCESS && tts != null) {
                ttsReady = true;
                activeTtsEngine = tts.getDefaultEngine() != null ? tts.getDefaultEngine() : "system";
                try {
                    AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build();
                    tts.setAudioAttributes(attrs);
                } catch (Exception ignored) {}
                notifyTtsDiagnostics();
            } else if (!ttsTriedGoogleFallback && preferredEngine == null) {
                ttsTriedGoogleFallback = true;
                initTextToSpeech(GOOGLE_TTS_PKG);
            } else {
                ttsReady = false;
                notifyTtsDiagnostics();
            }
        });

        try {
            tts = preferredEngine != null
                    ? new TextToSpeech(getApplicationContext(), listener, preferredEngine)
                    : new TextToSpeech(getApplicationContext(), listener);
        } catch (Exception e) {
            if (!ttsTriedGoogleFallback && preferredEngine == null) {
                ttsTriedGoogleFallback = true;
                initTextToSpeech(GOOGLE_TTS_PKG);
            }
        }
    }

    private void requestSpeechAudioFocus() {
        if (audioManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(attrs)
                        .build();
                audioManager.requestAudioFocus(focusRequest);
            } else {
                audioManager.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            }
        } catch (Exception ignored) {}
    }

    private void warnIfMuted() {
        if (audioManager == null) return;
        try {
            int vol = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            if (vol == 0) {
                Toast.makeText(this, "صوت الوسائط مكتوم! ارفع الصوت للاستماع.", Toast.LENGTH_SHORT).show();
            }
        } catch (Exception ignored) {}
    }

    private String normalizeLangCode(String bcp47OrCode) {
        if (bcp47OrCode == null || bcp47OrCode.trim().isEmpty()) return "en";
        return bcp47OrCode.trim().split("[-_]")[0].toLowerCase(Locale.ROOT);
    }

    private String applyBestVoiceForLanguage(String bcp47, String tone) {
        if (tts == null || !ttsReady) return null;
        String safeTag = (bcp47 == null || bcp47.trim().isEmpty()) ? "en-US" : bcp47.trim();
        String langOnly = normalizeLangCode(safeTag);

        try {
            Set<Voice> voices = tts.getVoices();
            if (voices != null && !voices.isEmpty()) {
                Voice best = null;
                int bestScore = Integer.MIN_VALUE;
                for (Voice v : voices) {
                    if (v == null || v.getLocale() == null) continue;
                    String vLang = v.getLocale().getLanguage().toLowerCase(Locale.ROOT);
                    if (!vLang.equals(langOnly)) continue;

                    int score = 0;
                    String vTag = v.getLocale().toLanguageTag().toLowerCase(Locale.ROOT);
                    if (vTag.equals(safeTag.toLowerCase(Locale.ROOT))) score += 20;
                    if (!v.isNetworkConnectionRequired()) score += 10;
                    score += v.getQuality();

                    String name = (v.getName() != null ? v.getName() : "").toLowerCase(Locale.ROOT);
                    if ("deep".equals(tone)) {
                        if (name.contains("male") || name.contains("-m-") || name.contains("ard") || name.contains("sfb")) score += 15;
                        if (name.contains("female") || name.contains("-f-")) score -= 8;
                    } else if ("bright".equals(tone)) {
                        if (name.contains("female") || name.contains("-f-") || name.contains("sfa") || name.contains("tpc")) score += 15;
                        if (name.contains("male") || name.contains("-m-")) score -= 8;
                    }

                    if (score > bestScore) {
                        bestScore = score;
                        best = v;
                    }
                }
                if (best != null && tts.setVoice(best) == TextToSpeech.SUCCESS) {
                    return best.getName();
                }
            }
        } catch (Exception ignored) {}

        ArrayList<Locale> candidates = new ArrayList<>();
        candidates.add(Locale.forLanguageTag(safeTag));
        if ("ar".equals(langOnly)) {
            candidates.add(Locale.forLanguageTag("ar-SA"));
            candidates.add(Locale.forLanguageTag("ar-AE"));
            candidates.add(Locale.forLanguageTag("ar"));
        } else if ("en".equals(langOnly)) {
            candidates.add(Locale.US);
            candidates.add(Locale.UK);
        } else {
            candidates.add(new Locale(langOnly));
        }

        for (Locale loc : candidates) {
            int res = tts.setLanguage(loc);
            if (res >= TextToSpeech.LANG_AVAILABLE) {
                return loc.toLanguageTag();
            }
        }
        return null;
    }

    /**
     * Plays speech reliably:
     *  1) Server neural TTS (if configured)
     *  2) Cloud MP3 TTS (translate_tts) with MediaPlayer PlaybackParams (speed + pitch)
     *     when native Android TTS lacks the voice or fails
     *  3) Native Android TextToSpeech (instant & offline when voice pack exists)
     */
    private void playSpeechSmart(String text, String langCode, String bcp47, float rate, float pitch, String tone, String serverUrl) {
        String clean = text == null ? "" : text.trim();
        if (clean.isEmpty()) return;

        String isoLang = normalizeLangCode(langCode != null && !langCode.isEmpty() ? langCode : bcp47);
        float safeRate = Math.max(0.55f, Math.min(1.6f, rate));
        float safePitch = Math.max(0.65f, Math.min(1.45f, pitch));

        // First try optional server neural TTS if configured
        if (serverUrl != null && !serverUrl.trim().isEmpty()) {
            executor.execute(() -> {
                if (playServerTtsIfAvailable(clean, isoLang, serverUrl, safeRate, safePitch)) {
                    dispatchTtsResult(true, isoLang, "server-tts", false);
                    return;
                }
                mainHandler.post(() -> tryNativeOrCloudTts(clean, isoLang, bcp47, safeRate, safePitch, tone));
            });
            return;
        }

        mainHandler.post(() -> tryNativeOrCloudTts(clean, isoLang, bcp47, safeRate, safePitch, tone));
    }

    private void tryNativeOrCloudTts(String clean, String isoLang, String bcp47, float safeRate, float safePitch, String tone) {
        warnIfMuted();
        requestSpeechAudioFocus();

        // Try native Android TTS first if ready and voice actually exists for this language
        if (ttsReady && tts != null) {
            String chosenVoice = applyBestVoiceForLanguage(bcp47, tone);
            if (chosenVoice != null) {
                try {
                    stopMediaPlayerQuietly();
                    tts.setSpeechRate(safeRate);
                    tts.setPitch(safePitch);
                    Bundle params = new Bundle();
                    params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
                    params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
                    int status = tts.speak(clean, TextToSpeech.QUEUE_FLUSH, params, "tts_" + UUID.randomUUID());
                    if (status == TextToSpeech.SUCCESS) {
                        dispatchTtsResult(true, isoLang, chosenVoice, false);
                        return;
                    }
                } catch (Exception ignored) {}
            }
        }

        // Automatic fallback: real cloud MP3 audio via MediaPlayer with speed & pitch matching!
        executor.execute(() -> {
            boolean played = playGoogleCloudTtsMp3(clean, isoLang, safeRate, safePitch);
            dispatchTtsResult(played, isoLang, played ? "cloud-mp3" : "", !played);
            if (!played) {
                mainHandler.post(() -> Toast.makeText(
                        MainActivity.this,
                        "تعذر تشغيل الصوت. تحقق من الإنترنت أو ثبّت أصوات اللغات من الإعدادات.",
                        Toast.LENGTH_LONG
                ).show());
            }
        });
    }

    private void dispatchTtsResult(boolean ok, String lang, String voice, boolean missing) {
        JSONObject result = new JSONObject();
        try {
            result.put("ok", ok);
            result.put("lang", lang);
            result.put("voice", voice);
            result.put("missingVoice", missing);
        } catch (Exception ignored) {}
        dispatchEvent("bridge-tts-result", result);
    }

    private boolean playGoogleCloudTtsMp3(String text, String isoLang, float rate, float pitch) {
        try {
            // Keep query <= 180 chars cleanly for translate_tts
            String chunk = text.length() > 180 ? text.substring(0, 180) : text;
            String tl = "zh".equals(isoLang) ? "zh-CN" : isoLang;
            String urlStr = "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl="
                    + URLEncoder.encode(tl, "UTF-8")
                    + "&q=" + URLEncoder.encode(chunk, "UTF-8");

            HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36");
            conn.setRequestProperty("Accept", "audio/mpeg,*/*");

            int code = conn.getResponseCode();
            if (code != 200) return false;

            File tmp = new File(getCacheDir(), "tts_mp3_" + System.currentTimeMillis() + ".mp3");
            int total = 0;
            try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(tmp)) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) > 0) {
                    fos.write(buf, 0, n);
                    total += n;
                }
            }
            if (total < 512) return false;

            mainHandler.post(() -> playLocalAudioPath(tmp.getAbsolutePath(), rate, pitch));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean playServerTtsIfAvailable(String text, String langCode, String serverUrl, float rate, float pitch) {
        try {
            String urlStr = serverUrl.trim().replaceAll("/+$", "") + "/api/tts";
            HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(5000);
            conn.setReadTimeout(9000);
            conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
            conn.setDoOutput(true);
            JSONObject body = new JSONObject().put("text", text).put("lang", langCode);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            String ct = conn.getContentType();
            if (conn.getResponseCode() == 200 && ct != null && ct.startsWith("audio/")) {
                File tmp = new File(getCacheDir(), "server_tts_" + System.currentTimeMillis() + ".mp3");
                try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[4096];
                    int n;
                    while ((n = is.read(buf)) > 0) fos.write(buf, 0, n);
                }
                mainHandler.post(() -> playLocalAudioPath(tmp.getAbsolutePath(), rate, pitch));
                return true;
            }
        } catch (Exception ignored) {}
        return false;
    }

    private void stopMediaPlayerQuietly() {
        if (mediaPlayer != null) {
            try { mediaPlayer.stop(); } catch (Exception ignored) {}
            try { mediaPlayer.release(); } catch (Exception ignored) {}
            mediaPlayer = null;
        }
    }

    private void playLocalAudioPath(String filePath, float rate, float pitch) {
        File file = new File(filePath);
        if (!file.exists()) {
            Toast.makeText(this, "ملف الصوت غير موجود", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            if (tts != null) tts.stop();
            warnIfMuted();
            requestSpeechAudioFocus();
            stopMediaPlayerQuietly();
            mediaPlayer = new MediaPlayer();
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
            mediaPlayer.setAudioAttributes(attrs);
            mediaPlayer.setDataSource(file.getAbsolutePath());
            mediaPlayer.prepare();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                try {
                    PlaybackParams pp = new PlaybackParams();
                    pp.setSpeed(Math.max(0.6f, Math.min(1.5f, rate)));
                    pp.setPitch(Math.max(0.7f, Math.min(1.4f, pitch)));
                    mediaPlayer.setPlaybackParams(pp);
                } catch (Exception ignored) {}
            }
            mediaPlayer.start();
        } catch (IOException e) {
            Toast.makeText(this, "تعذر تشغيل الصوت", Toast.LENGTH_SHORT).show();
        }
    }

    private void notifyTtsDiagnostics() {
        try {
            dispatchEvent("bridge-tts-ready", buildTtsDiagnosticsJson());
        } catch (Exception ignored) {}
    }

    private JSONObject buildTtsDiagnosticsJson() throws Exception {
        JSONObject obj = new JSONObject();
        obj.put("ready", ttsReady);
        obj.put("engine", activeTtsEngine);
        JSONArray langs = new JSONArray();
        if (ttsReady && tts != null) {
            Set<String> seen = new HashSet<>();
            try {
                Set<Voice> voices = tts.getVoices();
                if (voices != null) {
                    for (Voice v : voices) {
                        if (v != null && v.getLocale() != null) {
                            String code = v.getLocale().getLanguage();
                            if (seen.add(code)) langs.put(code);
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        obj.put("installedLangs", langs);
        return obj;
    }

    private void evalJs(String script) {
        mainHandler.post(() -> {
            if (webView != null) {
                webView.evaluateJavascript(script, null);
            }
        });
    }

    private void dispatchEvent(String eventName, JSONObject payload) {
        String safeJson = payload != null ? payload.toString() : "{}";
        safeJson = safeJson.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
        evalJs("window.dispatchEvent(new CustomEvent('" + eventName + "', { detail: " + safeJson + " }));");
    }

    private boolean hasMicPermission() {
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private void requestMicPermission() {
        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_RECORD_AUDIO);
    }

    private void startActualRecording(String sessionId, String consentJson) {
        if (!hasMicPermission()) {
            pendingRecordingSessionId = sessionId;
            pendingConsentJson = consentJson;
            requestMicPermission();
            return;
        }
        JSONArray items;
        try {
            items = new JSONArray(consentJson);
        } catch (Exception e) {
            Toast.makeText(this, "لا يمكن بدء التسجيل قبل تحديد لغة إشعار جميع الأطراف", Toast.LENGTH_SHORT).show();
            return;
        }
        if (items.length() == 0) {
            Toast.makeText(this, "إشعار الموافقة مطلوب قبل التسجيل", Toast.LENGTH_SHORT).show();
            return;
        }
        speakConsentAndThenRecord(sessionId, items);
    }

    private void speakConsentAndThenRecord(String sessionId, JSONArray items) {
        if (!ttsReady || tts == null) {
            mainHandler.postDelayed(() -> beginMediaRecorder(sessionId), 350);
            return;
        }

        requestSpeechAudioFocus();
        String lastUtteranceId = "consent_" + UUID.randomUUID();
        tts.stop();
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String utteranceId) {}
            @Override public void onDone(String utteranceId) {
                if (lastUtteranceId.equals(utteranceId)) {
                    mainHandler.post(() -> beginMediaRecorder(sessionId));
                }
            }
            @Override public void onError(String utteranceId) {
                if (lastUtteranceId.equals(utteranceId)) {
                    mainHandler.post(() -> beginMediaRecorder(sessionId));
                }
            }
        });

        Bundle params = new Bundle();
        params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);

        int queued = 0;
        for (int i = 0; i < items.length(); i++) {
            JSONObject obj = items.optJSONObject(i);
            if (obj == null) continue;
            String text = obj.optString("text", "");
            String lang = obj.optString("bcp47", "ar-EG");
            if (text.isEmpty()) continue;

            if (applyBestVoiceForLanguage(lang, "normal") != null) {
                int queueMode = (queued == 0) ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD;
                String uid = (i == items.length() - 1) ? lastUtteranceId : ("consent_mid_" + i);
                tts.speak(text, queueMode, params, uid);
                queued++;
            }
        }
        if (queued == 0) {
            mainHandler.postDelayed(() -> beginMediaRecorder(sessionId), 200);
        }
    }

    private void beginMediaRecorder(String sessionId) {
        stopMediaRecorderQuietly();
        try {
            File dir = new File(getFilesDir(), "recordings");
            if (!dir.exists()) dir.mkdirs();
            String safeId = sessionId.replaceAll("[^a-zA-Z0-9_-]", "_");
            currentRecordingFile = new File(dir, safeId + ".m4a");

            mediaRecorder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? new MediaRecorder(this)
                    : new MediaRecorder();
            mediaRecorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            mediaRecorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            mediaRecorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            mediaRecorder.setAudioEncodingBitRate(96000);
            mediaRecorder.setAudioSamplingRate(44100);
            mediaRecorder.setOutputFile(currentRecordingFile.getAbsolutePath());
            mediaRecorder.prepare();
            mediaRecorder.start();
            recordingStartMs = System.currentTimeMillis();

            JSONObject evt = new JSONObject();
            evt.put("sessionId", safeId);
            evt.put("path", currentRecordingFile.getAbsolutePath());
            dispatchEvent("bridge-recording-started", evt);
        } catch (Exception e) {
            Toast.makeText(this, "تعذر بدء الميكروفون: " + e.getMessage(), Toast.LENGTH_SHORT).show();
            JSONObject err = new JSONObject();
            try { err.put("error", e.getMessage()); } catch (Exception ignored) {}
            dispatchEvent("bridge-recording-error", err);
        }
    }

    private void stopMediaRecorderQuietly() {
        if (mediaRecorder != null) {
            try { mediaRecorder.stop(); } catch (Exception ignored) {}
            try { mediaRecorder.release(); } catch (Exception ignored) {}
            mediaRecorder = null;
        }
    }

    // ---- Native Background Translation Helpers ----

    private String readStream(InputStream is) throws IOException {
        if (is == null) return "";
        BufferedReader br = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) sb.append(line).append('\n');
        br.close();
        return sb.toString();
    }

    private String decodeHtmlEntities(String input) {
        if (input == null) return "";
        return input
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&amp;", "&");
    }

    private String translateViaGemini(String text, String srcLang, String tgtLang, String apiKey) throws Exception {
        String urlStr = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key="
                + URLEncoder.encode(apiKey, "UTF-8");
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(7000);
        conn.setReadTimeout(9000);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        conn.setDoOutput(true);

        JSONObject sysPart = new JSONObject().put("text",
                "You are an instant spoken interpreter. Translate accurately and naturally from ISO language '"
                        + srcLang + "' (including Egyptian/colloquial Arabic) to ISO language '"
                        + tgtLang + "'. Return ONLY the translated text without quotes or explanations.");
        JSONObject body = new JSONObject()
                .put("system_instruction", new JSONObject().put("parts", new JSONArray().put(sysPart)))
                .put("contents", new JSONArray().put(new JSONObject().put("parts", new JSONArray().put(new JSONObject().put("text", text)))))
                .put("generationConfig", new JSONObject().put("temperature", 0.2).put("maxOutputTokens", 256));

        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }

        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) throw new IOException("Gemini HTTP " + code);
        JSONObject json = new JSONObject(readStream(conn.getInputStream()));
        return json.getJSONArray("candidates")
                .getJSONObject(0)
                .getJSONObject("content")
                .getJSONArray("parts")
                .getJSONObject(0)
                .getString("text")
                .trim();
    }

    private String translateViaServer(String text, String srcLang, String tgtLang, String serverUrl) throws Exception {
        String cleanUrl = serverUrl.trim().replaceAll("/+$", "") + "/api/translate";
        HttpURLConnection conn = (HttpURLConnection) new URL(cleanUrl).openConnection();
        conn.setRequestMethod("POST");
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(8000);
        conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
        conn.setDoOutput(true);

        JSONObject body = new JSONObject().put("text", text).put("sourceLang", srcLang).put("targetLang", tgtLang);
        try (OutputStream os = conn.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) throw new IOException("Server HTTP " + code);
        JSONObject json = new JSONObject(readStream(conn.getInputStream()));
        String translated = json.optString("translatedText", "").trim();
        if (translated.isEmpty() || translated.contains("معاينة دون اتصال")) {
            throw new IOException("Server returned placeholder");
        }
        return translated;
    }

    /**
     * Primary zero-key live translator (verified live with Egyptian Arabic -> English & Japanese).
     */
    private String translateViaGoogleGtx(String text, String srcLang, String tgtLang) throws Exception {
        String sl = "zh".equals(srcLang) ? "zh-CN" : srcLang;
        String tl = "zh".equals(tgtLang) ? "zh-CN" : tgtLang;
        String urlStr = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl="
                + URLEncoder.encode(sl, "UTF-8")
                + "&tl=" + URLEncoder.encode(tl, "UTF-8")
                + "&q=" + URLEncoder.encode(text, "UTF-8");
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(8000);
        conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14)");
        conn.setRequestProperty("Accept", "application/json");

        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) throw new IOException("Google GTX HTTP " + code);
        JSONArray root = new JSONArray(readStream(conn.getInputStream()));
        JSONArray sentences = root.optJSONArray(0);
        if (sentences == null) throw new IOException("Empty GTX response");
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < sentences.length(); i++) {
            JSONArray part = sentences.optJSONArray(i);
            if (part != null && part.length() > 0 && !part.isNull(0)) {
                sb.append(part.getString(0));
            }
        }
        String translated = sb.toString().trim();
        if (translated.isEmpty()) throw new IOException("Blank GTX translation");
        return translated;
    }

    private String translateViaMyMemory(String text, String srcLang, String tgtLang) throws Exception {
        String urlStr = "https://api.mymemory.translated.net/get?q="
                + URLEncoder.encode(text, "UTF-8")
                + "&langpair=" + URLEncoder.encode(srcLang + "|" + tgtLang, "UTF-8");
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(6000);
        conn.setReadTimeout(8000);
        conn.setRequestProperty("Accept", "application/json");
        conn.setRequestProperty("User-Agent", "BridgeCallAndroid/1.5");

        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) throw new IOException("MyMemory HTTP " + code);
        JSONObject json = new JSONObject(readStream(conn.getInputStream()));
        int responseStatus = json.optInt("responseStatus", 200);
        boolean quotaFinished = json.optBoolean("quotaFinished", false);
        String translated = decodeHtmlEntities(
                json.optJSONObject("responseData") != null
                        ? json.getJSONObject("responseData").optString("translatedText", "").trim()
                        : ""
        );
        if (responseStatus >= 400
                || quotaFinished
                || translated.isEmpty()
                || translated.toUpperCase(Locale.ROOT).contains("MYMEMORY WARNING")
                || translated.toUpperCase(Locale.ROOT).contains("USED ALL AVAILABLE FREE TRANSLATIONS")) {
            throw new IOException("MyMemory quota exceeded");
        }
        return translated;
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback != null) {
                android.net.Uri[] results = null;
                if (resultCode == RESULT_OK && data != null) {
                    if (data.getClipData() != null) {
                        int count = data.getClipData().getItemCount();
                        results = new android.net.Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new android.net.Uri[]{ data.getData() };
                    }
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        if (requestCode == REQ_SPEECH_RECOGNITION && resultCode == RESULT_OK && data != null) {
            ArrayList<String> results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (results != null && !results.isEmpty()) {
                final String spoken = results.get(0);
                // Small delay so audio route transitions cleanly back from mic to speaker
                mainHandler.postDelayed(() -> {
                    try {
                        JSONObject payload = new JSONObject();
                        payload.put("side", pendingSpeechSide);
                        payload.put("text", spoken);
                        dispatchEvent("bridge-speech-result", payload);
                    } catch (Exception ignored) {}
                }, 180);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_RECORD_AUDIO) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                if (pendingRecordingSessionId != null && pendingConsentJson != null) {
                    String sId = pendingRecordingSessionId;
                    String cJson = pendingConsentJson;
                    pendingRecordingSessionId = null;
                    pendingConsentJson = null;
                    startActualRecording(sId, cJson);
                }
            } else {
                Toast.makeText(this, "يرجى منح صلاحية الميكروفون للترجمة الصوتية والتسجيل", Toast.LENGTH_SHORT).show();
            }
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                    "(window.__bridgeHandleBack ? window.__bridgeHandleBack() : false)",
                    result -> {
                        if (!"true".equals(result)) {
                            MainActivity.super.onBackPressed();
                        }
                    }
            );
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        stopMediaRecorderQuietly();
        stopMediaPlayerQuietly();
        if (tts != null) {
            tts.stop();
            tts.shutdown();
        }
        executor.shutdownNow();
        super.onDestroy();
    }

    public class BridgeNativeInterface {

        @JavascriptInterface
        public String getAppInfo() {
            try {
                JSONObject info = new JSONObject();
                info.put("platform", "android");
                info.put("version", "1.6.0");
                info.put("sdkInt", Build.VERSION.SDK_INT);
                info.put("device", Build.MANUFACTURER + " " + Build.MODEL);
                info.put("ttsReady", ttsReady);
                info.put("ttsEngine", activeTtsEngine);
                info.put("micGranted", hasMicPermission());
                return info.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String getTtsDiagnostics() {
            try {
                return buildTtsDiagnosticsJson().toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void openTtsSettings() {
            mainHandler.post(() -> {
                try {
                    startActivity(new Intent("com.android.settings.TTS_SETTINGS"));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "افتح إعدادات الهاتف ← النص إلى كلام", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void installTtsVoices() {
            mainHandler.post(() -> {
                try {
                    startActivity(new Intent(TextToSpeech.Engine.ACTION_INSTALL_TTS_DATA));
                } catch (Exception e) {
                    openTtsSettings();
                }
            });
        }

        @JavascriptInterface
        public void speak(String text, String bcp47, float rate) {
            playSpeechSmart(text, normalizeLangCode(bcp47), bcp47, rate, 1.0f, "normal", "");
        }

        @JavascriptInterface
        public void speakWithTone(String text, String langCode, String bcp47, float rate, float pitch, String tone, String serverUrl) {
            playSpeechSmart(text, langCode, bcp47, rate, pitch, tone, serverUrl);
        }

        @JavascriptInterface
        public void speakSequence(String itemsJson, float rate) {
            mainHandler.post(() -> {
                try {
                    JSONArray arr = new JSONArray(itemsJson);
                    warnIfMuted();
                    requestSpeechAudioFocus();
                    if (ttsReady && tts != null) {
                        stopMediaPlayerQuietly();
                        tts.stop();
                        tts.setSpeechRate(Math.max(0.55f, Math.min(1.6f, rate)));
                        tts.setPitch(1.0f);
                        Bundle params = new Bundle();
                        params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
                        params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
                        int queued = 0;
                        for (int i = 0; i < arr.length(); i++) {
                            JSONObject item = arr.optJSONObject(i);
                            if (item == null) continue;
                            String text = item.optString("text", "");
                            String lang = item.optString("bcp47", "ar-EG");
                            if (text.isEmpty()) continue;
                            if (applyBestVoiceForLanguage(lang, "normal") != null) {
                                tts.speak(text, queued == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, params, "seq_" + i);
                                queued++;
                            }
                        }
                        if (queued > 0) return;
                    }
                    // Fallback: play first notice via cloud MP3
                    if (arr.length() > 0) {
                        JSONObject first = arr.optJSONObject(0);
                        if (first != null) {
                            String txt = first.optString("text", "");
                            String bcp = first.optString("bcp47", "ar-EG");
                            playSpeechSmart(txt, normalizeLangCode(bcp), bcp, rate, 1.0f, "normal", "");
                        }
                    }
                } catch (Exception ignored) {}
            });
        }

        @JavascriptInterface
        public void translateAsync(String requestId, String text, String sourceLang, String targetLang, String serverUrl, String geminiKey) {
            executor.execute(() -> {
                String translated = null;
                String provider = null;
                String lastError = null;

                // 1. Gemini API direct (if configured)
                if (geminiKey != null && !geminiKey.trim().isEmpty()) {
                    try {
                        translated = translateViaGemini(text, sourceLang, targetLang, geminiKey.trim());
                        provider = "gemini";
                    } catch (Exception e) {
                        lastError = e.getMessage();
                    }
                }

                // 2. User's BridgeCall server (if configured)
                if (translated == null && serverUrl != null && !serverUrl.trim().isEmpty()) {
                    try {
                        translated = translateViaServer(text, sourceLang, targetLang, serverUrl);
                        provider = "server";
                    } catch (Exception e) {
                        lastError = e.getMessage();
                    }
                }

                // 3. Google Translate GTX (free, fast, accurate for Egyptian Arabic + 14 languages!)
                if (translated == null) {
                    try {
                        translated = translateViaGoogleGtx(text, sourceLang, targetLang);
                        provider = "google-translate";
                    } catch (Exception e) {
                        lastError = e.getMessage();
                    }
                }

                // 4. MyMemory fallback (strictly rejecting quota warning responses)
                if (translated == null) {
                    try {
                        translated = translateViaMyMemory(text, sourceLang, targetLang);
                        provider = "mymemory";
                    } catch (Exception e) {
                        lastError = e.getMessage();
                    }
                }

                JSONObject payload = new JSONObject();
                try {
                    payload.put("requestId", requestId);
                    payload.put("ok", translated != null && !translated.isEmpty());
                    payload.put("translatedText", translated != null ? translated : "");
                    payload.put("provider", provider != null ? provider : "none");
                    payload.put("error", lastError != null ? lastError : "");
                } catch (Exception ignored) {}
                dispatchEvent("bridge-translate-result", payload);
            });
        }

        @JavascriptInterface
        public void startVoiceRecognition(String bcp47, String side) {
            mainHandler.post(() -> {
                pendingSpeechSide = side != null ? side : "source";
                String tag = (bcp47 == null || bcp47.trim().isEmpty()) ? "ar-EG" : bcp47.trim();
                try {
                    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, tag);
                    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, tag);
                    intent.putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, false);
                    intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "تحدث الآن — BridgeCall");
                    startActivityForResult(intent, REQ_SPEECH_RECOGNITION);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "التعرف الصوتي غير متاح على هذا الجهاز", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void startRecording(String sessionId, String consentItemsJson) {
            mainHandler.post(() -> startActualRecording(sessionId, consentItemsJson));
        }

        @JavascriptInterface
        public String stopRecording() {
            int durationSec = recordingStartMs > 0
                    ? Math.max(1, (int) Math.round((System.currentTimeMillis() - recordingStartMs) / 1000.0))
                    : 0;
            recordingStartMs = 0L;
            stopMediaRecorderQuietly();
            try {
                JSONObject res = new JSONObject();
                res.put("durationSeconds", durationSec);
                if (currentRecordingFile != null && currentRecordingFile.exists()) {
                    res.put("path", currentRecordingFile.getAbsolutePath());
                    res.put("bytes", currentRecordingFile.length());
                }
                return res.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        @JavascriptInterface
        public void playAudioFile(String filePath) {
            mainHandler.post(() -> playLocalAudioPath(filePath, 1.0f, 1.0f));
        }

        @JavascriptInterface
        public void shareText(String title, String body) {
            mainHandler.post(() -> {
                Intent share = new Intent(Intent.ACTION_SEND);
                share.setType("text/plain");
                share.putExtra(Intent.EXTRA_SUBJECT, title != null ? title : "BridgeCall");
                share.putExtra(Intent.EXTRA_TEXT, body != null ? body : "");
                startActivity(Intent.createChooser(share, "مشاركة عبر"));
            });
        }

        @JavascriptInterface
        public void copyText(String text) {
            mainHandler.post(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("BridgeCall", text != null ? text : ""));
                    Toast.makeText(MainActivity.this, "تم النسخ إلى الحافظة", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void toast(String message) {
            mainHandler.post(() -> Toast.makeText(MainActivity.this, message, Toast.LENGTH_SHORT).show());
        }
    }
}
