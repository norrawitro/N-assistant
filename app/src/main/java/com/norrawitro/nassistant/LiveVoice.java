package com.norrawitro.nassistant;

import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;

import java.util.ArrayList;
import java.util.Locale;

/**
 * "Live" voice loop, round 1 (no AI): listen in Thai with the phone's own speech recognizer, then say back what was heard
 * with the phone's own text-to-speech, then listen again, until Live is turned off.
 * Runs only while the app is on screen. Nothing is sent anywhere by this class; the phone's recognizer may use its own
 * online service, depending on the phone.
 */
final class LiveVoice implements RecognitionListener, TextToSpeech.OnInitListener {
    interface Events {
        /** state: listening, speaking, off, error. */
        void state(String state, String message);
        void heard(String text);
        void spoke(String text);
        void partial(String text);
        /**
         * The microphone light: loudness 0..1 and the voice's pitch in Hz (0 when unknown), about 12 times a second
         * while listening.
         */
        void level(float loud, float hz, float floorDb, float db);
        /** Reading text aloud in Live: state playing (index = sentence), done or stopped. */
        void reading(int index, int total, String state);
        /**
         * Where the voice is in the text it speaks, so the page can scroll along: start (with the text and its speed),
         * word (pos = the letter now being spoken; only with voices that report it), done or stop.
         */
        void saying(String state, String text, int pos, float rate);
    }

    private static final Locale THAI = new Locale("th", "TH");

    private final Context ctx;
    private final Events ev;
    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer rec;
    private TextToSpeech tts;
    private boolean on;
    private boolean ttsReady;
    private String waitingToSay;
    private int errorsInRow;
    private int utterance;
    /** true: say back what was heard (round 1). false: the page asks the AI and calls say() with the answer. */
    private boolean echo = true;
    /** Heard something and waiting for the page to say what to do (answer() is expected within moments). */
    private boolean thinking;
    /** Utterances handed to the text-to-speech engine that have not finished yet. */
    private int speaking;
    private final Runnable listenTask = this::listen;
    private final Runnable pageTimeout = () -> { if (thinking) { thinking = false; relisten(0); } };

    /**
     * Turn-taking (manners): nobody answers or speaks over a person who is still talking. The person's words are held
     * until QUIET_MS of silence; an answer waits for the same silence before the phone speaks it.
     */
    private long QUIET_MS = 2000;
    /** Settings: how long a pause ends a sentence, and how far above the room's noise a sound must be. */
    void setSilence(long quietMs, float marginDb) {
        QUIET_MS = Math.max(800, Math.min(5000, quietMs));
        SOUND_MARGIN_DB = Math.max(1f, Math.min(15f, marginDb));
    }
    /** Ask the recognizer to work on the phone itself (needs the Thai offline speech pack). */
    private boolean preferOffline;
    void setPreferOffline(boolean on) { preferOffline = on; }
    /**
     * Silent replies: answers are shown as text only. Nothing is synthesized or played, and the microphone is never
     * closed for an answer, so the next sentence is heard right away (Live's mute button and translation mode).
     */
    private boolean replyMuted;
    void setReplyMuted(boolean m) {
        replyMuted = m;
        if (m && tts != null && speaking > 0 && !reading) { try { tts.stop(); } catch (Exception ignored) {} speaking = 0; pendingSay = null; relisten(100); }
    }
    boolean isReplyMuted() { return replyMuted; }
    /** The language the microphone listens for ("th-TH" by default; translation mode changes it). */
    private String listenLang = "th-TH";
    /** The language answers are spoken in; empty: Thai with the chosen voice. */
    private String speakLang = "";
    void setLanguages(String listen, String speak) {
        listenLang = listen == null || listen.isEmpty() ? "th-TH" : listen;
        speakLang = speak == null ? "" : speak;
        if (listening) { cancelRec(); relisten(150); }
    }
    private final StringBuilder held = new StringBuilder(); // what the person said, not yet given to the page
    private String pendingSay;                              // an answer waiting for silence before it is spoken
    private boolean quietArmed;
    private boolean listening;                              // the recognizer is running now
    private final Runnable quietDone = this::onQuiet;

    private void restartQuiet() { restartQuietIn(QUIET_MS); }
    private void restartQuietIn(long ms) { main.removeCallbacks(quietDone); quietArmed = true; main.postDelayed(quietDone, Math.max(50, ms)); }
    /** Recognizer errors while words or an answer are waiting must not cancel the wait, but must not extend it either. */
    private void armIfIdle() { if (!quietArmed && (held.length() > 0 || pendingSay != null)) restartQuiet(); }
    private void cancelRec() {
        listening = false;
        try { if (rec != null) rec.cancel(); } catch (Exception ignored) {}
    }

    /**
     * The room's own noise (the "พื้นเสียง"): an average of the quiet moments, in the recognizer's dB. A sound counts
     * when it is SOUND_MARGIN_DB above that average. Starts from the first reading and keeps adjusting slowly.
     */
    private float SOUND_MARGIN_DB = 4f;
    private float noiseFloor = Float.NaN;
    private long lastSoundAt;

    /**
     * The end word ("ทราบแล้วเปลี่ยน" by default, like a radio "over"): when the person says it, they have finished.
     * What was said before it is sent at once, the word itself is dropped. Empty: not used. Spaces are ignored when
     * matching, because the recognizer may write "ทราบแล้ว เปลี่ยน".
     */
    private String endWord = "ทราบแล้วเปลี่ยน";
    void setEndWord(String w) { endWord = w == null ? "" : w.replaceAll("\\s+", ""); }
    /** Where the end word starts in text (spaces ignored), or -1. */
    static int endWordAt(String text, String word) {
        if (text == null || word == null || word.isEmpty()) return -1;
        StringBuilder sq = new StringBuilder();
        java.util.ArrayList<Integer> pos = new java.util.ArrayList<>();
        for (int i = 0; i < text.length(); i++) { char c = text.charAt(i); if (!Character.isWhitespace(c)) { sq.append(c); pos.add(i); } }
        int k = sq.indexOf(word);
        return k < 0 ? -1 : pos.get(k);
    }
    /** Push-to-talk or the end word: ask the recognizer to finish the phrase now and send it. */
    private void finishNow() {
        if (sendAsap) return;
        sendAsap = true;
        main.removeCallbacks(sendAsapTimeout);
        main.postDelayed(sendAsapTimeout, 2500);
        try { if (listening && rec != null) rec.stopListening(); else sendAsapTimeout.run(); } catch (Exception e) { sendAsapTimeout.run(); }
    }

    /** What the recognizer has heard of the phrase now being spoken (not yet in held). */
    private String curPartial = "";
    /** Push-to-talk: the Live button was tapped to send now; the recognizer is finishing the current phrase. */
    private boolean sendAsap;
    private final Runnable sendAsapTimeout = () -> {
        if (!sendAsap) return;
        // The recognizer gave no final result in time: send what it had shown so far.
        if (!curPartial.isEmpty()) { if (held.length() > 0) held.append(' '); held.append(curPartial); }
        curPartial = "";
        flush(true);
    };

    /**
     * Push-to-talk (the Live button tapped while listening): send what was said now, without waiting for silence.
     * SpeechRecognizer.stopListening() makes the recognizer treat the speech so far as finished and deliver it in
     * onResults. Returns false when nothing has been heard yet. Call on the main thread.
     */
    boolean sendNow() {
        if (!on || thinking || speaking > 0) return false;
        if (listening && (held.length() > 0 || !curPartial.isEmpty() || System.currentTimeMillis() - lastSoundAt < 1500)) {
            finishNow();
            return true;
        }
        if (held.length() > 0) { flush(true); return true; }
        return false;
    }

    private void onQuiet() { flush(false); }

    private void flush(boolean force) {
        quietArmed = false;
        if (force) { sendAsap = false; main.removeCallbacks(sendAsapTimeout); main.removeCallbacks(quietDone); }
        if (!on) return;
        // Silence means the room's sound level has stayed at the room's own noise for QUIET_MS. The recognizer's
        // events are not used for this: room noise makes it report text, which would keep the phrase open forever.
        long since = System.currentTimeMillis() - lastSoundAt;
        if (!force && since < QUIET_MS) { restartQuietIn(QUIET_MS - since); return; }
        if (held.length() > 0) {
            String text = held.toString();
            held.setLength(0);
            main.removeCallbacks(listenTask);
            cancelRec();
            int e = endWordAt(text, endWord);
            if (e >= 0) text = text.substring(0, e).trim(); // the end word only marks the end: it is not sent
            if (text.isEmpty()) { ev.partial(""); relisten(100); return; } // only the end word was said
            if (replyMuted) { ev.heard(text); listen(); return; } // silent replies: keep the microphone open
            ev.heard(text);
            if (echo) { pendingSay = text; speakPending(); return; } // round 1: say back exactly what was heard
            // The page answers through answer(). Until then the phone waits in thinking.
            thinking = true;
            main.removeCallbacks(pageTimeout);
            main.postDelayed(pageTimeout, 4000);
            if (pendingSay != null) { restartQuiet(); listen(); } // an earlier answer still waits for silence
            return;
        }
        if (pendingSay != null) speakPending();
        else if (force) relisten(100); // push-to-talk with nothing recognized: listen again
    }

    private void speakPending() {
        String t = pendingSay;
        pendingSay = null;
        if (t != null) say(t);
    }

    LiveVoice(Context ctx, Events ev) {
        this.ctx = ctx.getApplicationContext();
        this.ev = ev;
    }

    boolean isOn() { return on; }

    void setEcho(boolean echo) { this.echo = echo; }

    /** Speed of the spoken answers (1, 1.5, 2 or 3), chosen in Settings. */
    private float rate = 1f;
    void setRate(float r) { rate = r; }
    /** Voice pitch (1 = normal) and the voice's name; empty name keeps the phone's default Thai voice. */
    private float pitch = 1f;
    void setPitch(float p) { pitch = p; }
    private String voiceName = "";
    void setVoice(String name) { voiceName = name == null ? "" : name; applyVoice(); }
    private void applyVoice() {
        if (tts == null || !ttsReady || voiceName.isEmpty()) return;
        try {
            for (android.speech.tts.Voice v : tts.getVoices()) if (v.getName().equals(voiceName)) { tts.setVoice(v); return; }
        } catch (Exception ignored) {}
    }
    /** Thai voices on this phone: [{name, offline}], or [] before the speech engine is ready. */
    String voices() {
        org.json.JSONArray a = new org.json.JSONArray();
        try {
            for (android.speech.tts.Voice v : tts.getVoices()) {
                if (v.getLocale() == null || !"th".equals(v.getLocale().getLanguage())) continue;
                org.json.JSONObject o = new org.json.JSONObject();
                o.put("name", v.getName());
                o.put("offline", !v.isNetworkConnectionRequired());
                a.put(o);
            }
        } catch (Exception ignored) {}
        return a.toString();
    }

    /** Barge-in: stop speaking at once and listen (the Live button or the headset button while it talks). */
    void interrupt() {
        if (!on) return;
        boolean wasReading = reading;
        try { if (tts != null) tts.stop(); } catch (Exception ignored) {}
        speaking = 0;
        pendingSay = null;
        if (wasReading) { reading = false; ev.reading(-1, readTotal, "stopped"); }
        thinking = false;
        relisten(100);
    }
    boolean isSpeaking() { return speaking > 0; }

    /**
     * The short tone the phone's recognizer plays each time it starts listening. Off by default: it is muted for a
     * moment around each start (the same way the wake word does it), unless the owner turns the tone on in Settings.
     */
    private boolean toneOn = false;
    private final boolean[] muted = new boolean[3];
    private static final int[] TONE_STREAMS = {android.media.AudioManager.STREAM_MUSIC,
            android.media.AudioManager.STREAM_NOTIFICATION, android.media.AudioManager.STREAM_SYSTEM};
    private final Runnable unmuteTask = this::unmuteTone;

    void setTone(boolean on) { toneOn = on; if (!on) unmuteTone(); }

    private void muteTone() {
        android.media.AudioManager am = (android.media.AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        main.removeCallbacks(unmuteTask);
        for (int k = 0; k < TONE_STREAMS.length; k++) {
            try {
                if (!muted[k] && !am.isStreamMute(TONE_STREAMS[k])) {
                    am.adjustStreamVolume(TONE_STREAMS[k], android.media.AudioManager.ADJUST_MUTE, 0);
                    muted[k] = true;
                }
            } catch (Exception ignored) {}
        }
        main.postDelayed(unmuteTask, 900);
    }

    private void unmuteTone() {
        android.media.AudioManager am = (android.media.AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
        for (int k = 0; k < TONE_STREAMS.length; k++) {
            if (!muted[k]) continue;
            muted[k] = false;
            try { if (am != null) am.adjustStreamVolume(TONE_STREAMS[k], android.media.AudioManager.ADJUST_UNMUTE, 0); } catch (Exception ignored) {}
        }
    }

    /** Speaks the page's answer, then listens again. Empty text just listens again. Call on the main thread. */
    void answer(String text) {
        if (!on) return;
        thinking = false;
        main.removeCallbacks(pageTimeout);
        String t = text == null ? "" : text.trim();
        if (replyMuted) { if (speaking == 0 && !listening) relisten(0); return; } // shown as text only: nothing to say
        if (t.isEmpty()) { if (speaking == 0) relisten(200); return; }
        if (speaking > 0) { say(t); return; } // already speaking: queue behind it
        pendingSay = t;
        if (held.length() == 0 && !quietArmed) restartQuiet(); // speak once the person has been quiet for QUIET_MS
        listen(); // keep listening: if the person starts again, the answer keeps waiting
    }

    /** Call on the main thread. */
    void start() {
        if (on) return;
        if (!SpeechRecognizer.isRecognitionAvailable(ctx)) {
            ev.state("error", "เครื่องนี้ไม่มีระบบแปลงเสียงเป็นข้อความ ลองติดตั้งหรือเปิดแอป Google");
            return;
        }
        on = true;
        errorsInRow = 0;
        rec = SpeechRecognizer.createSpeechRecognizer(ctx);
        rec.setRecognitionListener(this);
        ttsReady = false;
        tts = new TextToSpeech(ctx, this);
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) {
                if (id != null && id.startsWith("u")) started(id);
                if (!reading || id == null || !id.startsWith("r")) return;
                try {
                    int i = Integer.parseInt(id.substring(1));
                    main.post(() -> ev.reading(i, readTotal, "playing"));
                } catch (NumberFormatException ignored) {}
                started(id); // after the page has put the new sentence on show
            }
            @Override public void onRangeStart(String id, int start, int end, int frame) {
                main.post(() -> { if (texts.containsKey(id)) ev.saying("word", "", start, 0); });
            }
            @Override public void onDone(String id) { ended(id, "done"); main.post(LiveVoice.this::afterSpeaking); }
            @Override public void onError(String id) { ended(id, "stop"); main.post(LiveVoice.this::afterSpeaking); }
            @Override public void onStop(String id, boolean interrupted) { ended(id, "stop"); }
        });
        listen();
    }

    /** The texts given to the voice and not finished yet, by utterance id. Main thread only. */
    private final java.util.HashMap<String, String> texts = new java.util.HashMap<>();

    private void started(String id) {
        main.post(() -> { String t = texts.get(id); if (t != null) ev.saying("start", t, 0, id.startsWith("r") ? readSpeed : rate); });
    }

    private void ended(String id, String state) {
        main.post(() -> { if (texts.remove(id) != null) ev.saying(state, "", -1, 0); });
    }

    /** Call on the main thread. */
    void stop() {
        if (!on) return;
        texts.clear();
        on = false;
        main.removeCallbacksAndMessages(null);
        held.setLength(0);
        curPartial = "";
        sendAsap = false;
        pendingSay = null;
        quietArmed = false;
        listening = false;
        try { rec.cancel(); rec.destroy(); } catch (Exception ignored) {}
        rec = null;
        try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {}
        tts = null;
        waitingToSay = null;
        thinking = false;
        speaking = 0;
        ev.state("off", "");
    }

    private void listen() {
        if (!on || rec == null || listening) return;
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, listenLang);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, listenLang);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.getPackageName());
        if (preferOffline) i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
        if (!toneOn) muteTone();
        try {
            rec.startListening(i);
            listening = true;
            ev.state("listening", "กำลังฟัง… พูดได้เลย");
        } catch (Exception e) {
            fail("เริ่มฟังไม่ได้: " + e.getMessage());
        }
    }

    private void relisten(long delayMs) {
        if (!on || thinking || speaking > 0) return;
        main.removeCallbacks(listenTask);
        main.postDelayed(listenTask, delayMs);
    }

    private void say(String text) {
        if (!on) return;
        if (!ttsReady) { waitingToSay = text; return; }
        // The page may speak at any moment (for example when the AI's answer arrives while the microphone is open):
        // stop listening first so the app does not hear itself, and queue behind anything still being spoken.
        main.removeCallbacks(listenTask);
        cancelRec();
        ev.state("speaking", "กำลังพูด…");
        try { tts.setSpeechRate(rate); tts.setPitch(pitch); } catch (Exception ignored) {}
        try {
            if (!speakLang.isEmpty() && !speakLang.startsWith("th")) tts.setLanguage(java.util.Locale.forLanguageTag(speakLang));
            else { tts.setLanguage(THAI); applyVoice(); }
        } catch (Exception ignored) {}
        String id = "u" + (++utterance);
        texts.put(id, text);
        int r = tts.speak(text, speaking > 0 ? TextToSpeech.QUEUE_ADD : TextToSpeech.QUEUE_FLUSH, null, id);
        if (r == TextToSpeech.SUCCESS) speaking++;
        if (r != TextToSpeech.SUCCESS) {
            texts.remove(id);
            ev.state("error", "พูดออกเสียงไม่ได้ ตรวจการตั้งค่าเสียงพูด (TTS) ของเครื่อง");
            relisten(800);
            return;
        }
        if (echo) ev.spoke(text); // in AI mode the page logs the answer itself
    }

    private void afterSpeaking() {
        if (speaking > 0) speaking--;
        if (reading && speaking == 0) { reading = false; ev.reading(-1, readTotal, "done"); }
        relisten(250);
    }

    // ---------- reading text aloud inside Live (Live stays on; the microphone stays off until the reading ends) ----------
    private boolean reading;
    private int readTotal;
    private float readSpeed = 2f;

    void readAll(java.util.List<String> sentences, int from, float speed) {
        if (!on || !ttsReady || sentences == null || sentences.isEmpty()) return;
        main.removeCallbacks(listenTask);
        cancelRec();
        readSpeed = speed;
        readTotal = sentences.size();
        reading = true;
        try { tts.setSpeechRate(readSpeed); tts.setPitch(1f); } catch (Exception ignored) {}
        int start = Math.max(0, Math.min(from, readTotal - 1));
        for (int i = start; i < readTotal; i++) {
            String s = sentences.get(i).trim();
            if (s.isEmpty()) s = " ";
            texts.put("r" + i, s);
            int r = tts.speak(s, i == start ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, null, "r" + i);
            if (r == TextToSpeech.SUCCESS) speaking++;
        }
        ev.reading(start, readTotal, "playing");
    }

    void stopReading() {
        if (!reading) return;
        try { tts.stop(); } catch (Exception ignored) {}
        speaking = 0;
        reading = false;
        ev.reading(-1, readTotal, "stopped");
        relisten(300);
    }

    private void fail(String message) {
        stop();
        ev.state("error", message); // after stop, so the message stays on screen
    }

    // ---------- TextToSpeech ----------

    @Override
    public void onInit(int status) {
        main.post(() -> {
            if (!on || tts == null) return;
            if (status != TextToSpeech.SUCCESS) {
                ev.state("error", "เปิดระบบเสียงพูด (TTS) ของเครื่องไม่ได้");
                return;
            }
            int lang = tts.setLanguage(THAI);
            if (lang == TextToSpeech.LANG_MISSING_DATA || lang == TextToSpeech.LANG_NOT_SUPPORTED) {
                ev.state("error", "เครื่องยังไม่มีเสียงพูดภาษาไทย ไปที่ ตั้งค่าเครื่อง → การเข้าถึง → เอาต์พุตการอ่านออกเสียง แล้วติดตั้งภาษาไทย");
            }
            ttsReady = true;
            applyVoice();
            if (waitingToSay != null) { String t = waitingToSay; waitingToSay = null; say(t); }
        });
    }

    // ---------- SpeechRecognizer ----------

    @Override
    public void onResults(Bundle results) {
        listening = false;
        if (!on) return;
        errorsInRow = 0;
        ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        String text = list == null || list.isEmpty() ? "" : list.get(0).trim();
        curPartial = "";
        if (sendAsap) { if (!text.isEmpty()) { if (held.length() > 0) held.append(' '); held.append(text); } flush(true); return; }
        if (text.isEmpty()) { armIfIdle(); relisten(200); return; }
        if (held.length() > 0) held.append(' ');
        held.append(text);
        ev.partial(held.toString());
        if (endWordAt(held.toString(), endWord) >= 0) { flush(true); return; } // "ทราบแล้วเปลี่ยน": finished
        restartQuiet(); // the person may go on: answer only after QUIET_MS of silence
        if (!thinking) listen();
    }

    @Override
    public void onPartialResults(Bundle partial) {
        ArrayList<String> list = partial.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (list != null && !list.isEmpty() && !list.get(0).trim().isEmpty()) {
            curPartial = list.get(0).trim();
            if (endWordAt(curPartial, endWord) >= 0) finishNow(); // the end word: do not wait for silence
            ev.partial((held.length() > 0 ? held + " " : "") + list.get(0).trim());
        }
    }

    @Override
    public void onError(int error) {
        listening = false;
        if (!on) return;
        if (speaking > 0) return; // listening was cancelled on purpose so the app can speak
        if (sendAsap) { sendAsapTimeout.run(); return; } // push-to-talk: send what was heard so far
        armIfIdle();
        switch (error) {
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                relisten(250); // silence: keep listening
                return;
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                fail("ไม่ได้รับอนุญาตให้ใช้ไมโครโฟน");
                return;
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                try { rec.cancel(); } catch (Exception ignored) {}
                break;
            default:
                break;
        }
        errorsInRow++;
        if (errorsInRow >= 6) {
            fail(error == SpeechRecognizer.ERROR_NETWORK || error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT
                    ? "แปลงเสียงไม่ได้เพราะไม่มีอินเทอร์เน็ต (เครื่องนี้อาจต้องใช้เน็ตหรือดาวน์โหลดภาษาไทยแบบออฟไลน์)"
                    : "แปลงเสียงไม่ได้ (รหัส " + error + ") ปิด Live แล้ว ลองเปิดใหม่");
            return;
        }
        relisten(600L * errorsInRow);
    }

    @Override public void onReadyForSpeech(Bundle params) {}
    @Override public void onBeginningOfSpeech() {}
    // ---------- microphone light ----------
    private long lastLevelAt;
    private float hz;

    /** Called by the recognizer about 10-50 times a second with the sound level in dB (about -2 quiet to 10 loud). */
    @Override public void onRmsChanged(float rmsdB) {
        long now = System.currentTimeMillis();
        // Any sound in the room (a voice, a TV, a car) counts: the phone does not speak until the air has been still.
        if (Float.isNaN(noiseFloor)) noiseFloor = rmsdB;
        if (rmsdB > noiseFloor + SOUND_MARGIN_DB) lastSoundAt = now;
        else noiseFloor = noiseFloor * 0.98f + rmsdB * 0.02f; // quiet moments update the average
        if (now - lastLevelAt < 80) return;
        lastLevelAt = now;
        float loud = Math.max(0f, Math.min(1f, (rmsdB + 2f) / 12f));
        ev.level(loud, loud < 0.15f ? 0f : hz, noiseFloor, rmsdB);
    }

    /**
     * Some recognizers also hand over the raw sound (16-bit, 16 kHz): estimate the pitch from how often the wave
     * crosses zero. Most phones never call this; the light then follows the loudness only.
     */
    @Override public void onBufferReceived(byte[] buffer) {
        if (buffer == null || buffer.length < 320) return;
        int n = buffer.length / 2, crossings = 0;
        short prev = 0;
        for (int i = 0; i < n; i++) {
            short s = (short) ((buffer[2 * i] & 0xff) | (buffer[2 * i + 1] << 8));
            if (i > 0 && ((prev < 0) != (s < 0))) crossings++;
            prev = s;
        }
        float est = crossings * 16000f / (2f * n);
        if (est >= 60 && est <= 1000) hz = hz == 0 ? est : hz * 0.7f + est * 0.3f;
    }
    @Override public void onEndOfSpeech() {}
    @Override public void onEvent(int eventType, Bundle params) {}
}
