package com.norrawitro.nassistant;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Iterator;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Runs AI requests (Ollama on this phone, or the Claude API) as a foreground service, so a plan keeps
 * being worked on after the person leaves the app. Results are stored until the page picks them up,
 * and a notification says when they are ready.
 *
 * A job is JSON: {id, kind: "brief"|"reflection", date: "YYYY-MM-DD", format: "ollama"|"claude",
 * url, headers: {}, body: {}, prepared?: true}.
 */
public class AiService extends Service {
    private static final String CH_WORK = "ai_work_v1";
    private static final String CH_DONE = "ai_done_v1";
    private static final int NOTIF_RUN = 4100; // not 4300/4301: those belong to the wake-word service
    private static final int NOTIF_DONE = 4101;
    private static final String PREFS = "ai";

    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private int running;

    public static void start(Context c, String jobJson) {
        Intent i = new Intent(c, AiService.class).putExtra("job", jobJson);
        try {
            c.startForegroundService(i);
        } catch (Exception e) {
            // Android refused to start background work right now; report it like any other failure.
            try {
                JSONObject job = new JSONObject(jobJson);
                storeResult(c, failure(job, "Android ไม่อนุญาตให้เริ่มงานเบื้องหลังตอนนี้ เปิดแอปแล้วลองใหม่"));
            } catch (Exception ignored) {}
        }
    }

    /** Runs the plan prepared for today, if the page left one. Called shortly before the wake-up alarm. */
    public static void startPrep(Context c) {
        SharedPreferences p = prefs(c);
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        try {
            JSONObject jobs = new JSONObject(p.getString("prepJobs", "{}"));
            JSONObject job = jobs.optJSONObject(today);
            if (job == null) return;
            if (today.equals(p.getString("prepDoneDate", ""))) return;
            job.put("prepared", true);
            start(c, job.toString());
        } catch (Exception ignored) {}
    }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        CrashLog.install(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        ensureChannels(this);
        Notification n = new Notification.Builder(this, CH_WORK)
                .setSmallIcon(R.drawable.ic_launcher_foreground)
                .setContentTitle("AI กำลังคิดให้อยู่")
                .setContentText("ออกจากแอปได้ จะแจ้งเตือนเมื่อเสร็จ")
                .setOngoing(true)
                .setContentIntent(openApp(this, null))
                .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_RUN, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIF_RUN, n);
        }
        String jobJson = intent == null ? null : intent.getStringExtra("job");
        if (jobJson == null) {
            maybeStop();
            return START_NOT_STICKY;
        }
        synchronized (this) { running++; }
        worker.execute(() -> {
            JSONObject res;
            try {
                res = run(this, new JSONObject(jobJson));
            } catch (Exception e) {
                res = new JSONObject();
                try { res.put("ok", false); res.put("error", "งานไม่ถูกต้อง: " + e.getMessage()); } catch (Exception ignored) {}
            }
            storeResult(this, res);
            if (res.optBoolean("prepared") && res.optBoolean("ok")) {
                prefs(this).edit().putString("prepDoneDate", res.optString("date")).apply();
            }
            if (!MainActivity.deliver(res)) notifyDone(res);
            synchronized (this) { running--; }
            maybeStop();
        });
        return START_NOT_STICKY;
    }

    private synchronized void maybeStop() {
        if (running <= 0) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
        }
    }

    // ---------- the request itself ----------

    private static JSONObject failure(JSONObject job, String msg) throws Exception {
        JSONObject r = base(job);
        r.put("ok", false);
        r.put("error", msg);
        return r;
    }

    private static JSONObject base(JSONObject job) throws Exception {
        JSONObject r = new JSONObject();
        r.put("id", job.optString("id"));
        r.put("kind", job.optString("kind"));
        r.put("date", job.optString("date"));
        r.put("prepared", job.optBoolean("prepared"));
        r.put("at", System.currentTimeMillis());
        if (job.has("question")) r.put("question", job.optString("question"));
        if (job.optBoolean("fromNotification")) r.put("fromNotification", true);
        return r;
    }

    static JSONObject run(JSONObject job) throws Exception {
        return run(null, job);
    }

    /** With a context, a local job whose Ollama is not running first asks Termux to start it, then tries once more. */
    static JSONObject run(Context ctx, JSONObject job) throws Exception {
        if ("githubmd".equals(job.optString("format"))) {
            // Talk through a Markdown file on GitHub; an outside AI answers in the same file.
            try {
                String text = GithubMdChannel.exchange(job);
                JSONObject r = base(job);
                r.put("ok", true);
                r.put("text", text);
                return r;
            } catch (GithubMdChannel.Fail f) {
                return failure(job, f.getMessage());
            } catch (java.io.IOException e) {
                return failure(job, "ติดต่อ GitHub ไม่ได้: " + e.getMessage());
            }
        }
        String url = job.optString("url");
        String format = job.optString("format", "ollama");
        Uri u = Uri.parse(url);
        boolean local = "http".equals(u.getScheme()) && ("127.0.0.1".equals(u.getHost()) || "localhost".equals(u.getHost()));
        boolean claude = "https".equals(u.getScheme()) && "api.anthropic.com".equals(u.getHost());
        // Any provider with an OpenAI-compatible API (chosen by the person in Settings), over HTTPS only.
        boolean other = "openai".equals(format) && "https".equals(u.getScheme()) && u.getHost() != null && !u.getHost().isEmpty();
        if (!local && !claude && !other) return failure(job, "ที่อยู่ AI นี้ไม่ได้รับอนุญาต (ต้องขึ้นต้นด้วย https://)");

        JSONObject body = job.optJSONObject("body");
        if (body == null) return failure(job, "ไม่มีข้อความที่จะส่งให้ AI");
        JSONObject headers = job.optJSONObject("headers");

        // Streaming: the answer is passed to the page piece by piece while it is written (Live and chat only).
        boolean stream = job.optBoolean("stream") && !"githubmd".equals(format);
        final String jobId = job.optString("id");
        if (stream) body.put("stream", true);
        String[] resp;
        try {
            resp = stream ? postStream(url, headers, body, format, jobId) : post(url, headers, body);
            // A provider that does not stream: ask once more the plain way.
            if (stream && "400".equals(resp[0]) && resp[1].toLowerCase(Locale.ROOT).contains("stream")) {
                body.remove("stream");
                if ("ollama".equals(format)) body.put("stream", false);
                stream = false;
                resp = post(url, headers, body);
            }
            // Some Ollama models have no thinking switch and reject "think"; ask again without it.
            if ("ollama".equals(format) && "400".equals(resp[0]) && resp[1].toLowerCase(Locale.ROOT).contains("think")) {
                body.remove("think");
                resp = stream ? postStream(url, headers, body, format, jobId) : post(url, headers, body);
            }
        } catch (ConnectException e) {
            if (!local) return failure(job, "ต่อ " + u.getHost() + " ไม่ได้ (เซิร์ฟเวอร์ไม่ตอบรับ) ตรวจว่าเซิร์ฟเวอร์เปิดอยู่ และที่อยู่ถูกต้อง"
                    + (u.getHost() != null && u.getHost().endsWith(".ts.net") ? " · ที่อยู่ .ts.net ต้องเปิดแอป Tailscale บนมือถือให้ต่ออยู่ก่อน" : ""));
            String started = ctx == null ? "no_context" : TermuxOllama.start(ctx);
            if (!"started".equals(started)) return failure(job, termuxFailure(started));
            // Give "ollama serve" up to 30 seconds to come up, then send the request again.
            resp = null;
            for (int i = 0; i < 15 && resp == null; i++) {
                Thread.sleep(2000);
                try { resp = stream ? postStream(url, headers, body, format, jobId) : post(url, headers, body); } catch (ConnectException again) { /* not up yet */ }
                catch (SocketTimeoutException slow) { return failure(job, "AI ใช้เวลานานเกินไป ลองใหม่อีกครั้ง หรือเลือกโมเดลที่เล็กลง"); }
            }
            if (resp == null) return failure(job, "สั่ง Termux เปิด Ollama แล้วแต่ยังติดต่อไม่ได้ ตรวจว่าตั้ง allow-external-apps=true ใน Termux แล้ว และติดตั้ง Ollama ไว้แล้ว (ดูขั้นตอนในตั้งค่า)");
        } catch (SocketTimeoutException e) {
            return failure(job, "AI ใช้เวลานานเกินไป ลองใหม่อีกครั้ง หรือเลือกโมเดลที่เล็กลง");
        } catch (java.net.UnknownHostException e) {
            return failure(job, "หาเซิร์ฟเวอร์ " + u.getHost() + " ไม่เจอ"
                    + (u.getHost() != null && u.getHost().endsWith(".ts.net") ? " · ที่อยู่ .ts.net ใช้ได้เมื่อเปิดแอป Tailscale บนมือถือและต่ออยู่เท่านั้น" : " ตรวจการสะกดที่อยู่และสัญญาณอินเทอร์เน็ต"));
        } catch (javax.net.ssl.SSLException e) {
            return failure(job, "เชื่อมต่อแบบ https กับ " + u.getHost() + " ไม่ผ่าน (ใบรับรองไม่ถูกต้อง หรือเซิร์ฟเวอร์ไม่ได้เปิด https): " + e.getMessage());
        } catch (java.io.IOException e) {
            return failure(job, "ติดต่อ " + u.getHost() + " ไม่สำเร็จ: " + e.getMessage());
        }

        int status = Integer.parseInt(resp[0]);
        if (stream && status < 400) {
            // postStream already joined the pieces: [status, text, tokens]
            if (resp[1].trim().isEmpty()) return failure(job, "AI ไม่ได้ส่งคำตอบกลับมา ลองใหม่อีกครั้ง");
            JSONObject r = base(job);
            r.put("ok", true);
            r.put("text", resp[1]);
            if (resp.length > 2 && resp[2] != null && !resp[2].isEmpty()) r.put("tokens", Integer.parseInt(resp[2]));
            r.put("streamed", true);
            return r;
        }
        JSONObject data;
        try { data = new JSONObject(resp[1]); } catch (Exception e) { data = new JSONObject(); }
        if (status >= 400) {
            String apiMsg = data.optJSONObject("error") != null
                    ? data.optJSONObject("error").optString("message") : data.optString("error");
            String msg;
            if (status == 404 && "openai".equals(format)) msg = "ไม่พบที่อยู่ API หรือโมเดลนี้ (" + url + ") ที่อยู่ API ควรจบที่ /v1 ไม่ต้องใส่ /chat/completions ตรวจชื่อโมเดลด้วย" + (apiMsg.isEmpty() ? "" : " · เซิร์ฟเวอร์ตอบว่า: " + apiMsg);
            else if (status == 404 && "ollama".equals(format)) msg = "ไม่พบโมเดล " + body.optString("model") + " ใน Ollama " + installedModels(url);
            else if (status == 401) msg = "API key ไม่ถูกต้อง ตรวจสอบในแท็บ \"ตั้งค่า\"";
            else if (status == 429) msg = "ใช้งานถี่เกินไป หรือเครดิตในบัญชี API หมด รอสักครู่แล้วลองใหม่";
            else if (status >= 500) msg = "ระบบ AI ยุ่งอยู่ ลองใหม่อีกครั้งในอีกสักครู่";
            else msg = "AI ตอบกลับข้อผิดพลาด: " + (apiMsg.isEmpty() ? String.valueOf(status) : apiMsg);
            return failure(job, msg);
        }

        String text;
        if ("claude".equals(format)) {
            if ("refusal".equals(data.optString("stop_reason"))) return failure(job, "Claude ไม่สามารถตอบคำขอนี้ได้ ลองปรับข้อความแล้วส่งใหม่");
            StringBuilder sb = new StringBuilder();
            JSONArray content = data.optJSONArray("content");
            if (content != null) {
                for (int i = 0; i < content.length(); i++) {
                    JSONObject b = content.optJSONObject(i);
                    if (b != null && "text".equals(b.optString("type"))) sb.append(b.optString("text"));
                }
            }
            text = sb.toString();
        } else if ("openai".equals(format)) {
            JSONArray choices = data.optJSONArray("choices");
            JSONObject first = choices == null ? null : choices.optJSONObject(0);
            JSONObject msg = first == null ? null : first.optJSONObject("message");
            text = msg == null || msg.isNull("content") ? "" : msg.optString("content");
        } else {
            JSONObject msg = data.optJSONObject("message");
            text = msg == null ? "" : msg.optString("content");
        }
        if (text.trim().isEmpty()) return failure(job, "AI ไม่ได้ส่งคำตอบกลับมา ลองใหม่อีกครั้ง");
        JSONObject r = base(job);
        r.put("ok", true);
        r.put("text", text);
        // Tokens written in the answer, as each provider reports them (for comparing models).
        int tokens = -1;
        if ("claude".equals(format) && data.optJSONObject("usage") != null) tokens = data.optJSONObject("usage").optInt("output_tokens", -1);
        else if ("openai".equals(format) && data.optJSONObject("usage") != null) tokens = data.optJSONObject("usage").optInt("completion_tokens", -1);
        else if ("ollama".equals(format)) tokens = data.optInt("eval_count", -1);
        if (tokens >= 0) r.put("tokens", tokens);
        return r;
    }

    /**
     * Sends a streaming request and joins the answer. Ollama streams one JSON object per line; OpenAI-compatible
     * servers and Claude stream "data: {...}" lines. The joined text so far goes to the page about 3 times a second.
     * Returns [status, text, tokens] on success, or [status, errorBody] for an error status.
     */
    private static String[] postStream(String url, JSONObject headers, JSONObject body, String format, String jobId) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(10 * 60 * 1000);
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        c.setRequestProperty("Accept", "ollama".equals(format) ? "application/x-ndjson" : "text/event-stream");
        if (headers != null) {
            for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                String k = it.next();
                c.setRequestProperty(k, headers.optString(k));
            }
        }
        try (OutputStream os = c.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }
        int status = c.getResponseCode();
        if (status >= 400) {
            InputStream err = c.getErrorStream();
            return new String[]{String.valueOf(status), err == null ? "" : new String(readAll(err), StandardCharsets.UTF_8)};
        }
        StringBuilder out = new StringBuilder();
        int tokens = -1;
        long lastSent = 0;
        try (java.io.BufferedReader br = new java.io.BufferedReader(new java.io.InputStreamReader(c.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                line = line.trim();
                if (line.isEmpty()) continue;
                String json = line;
                if (!"ollama".equals(format)) {
                    if (!line.startsWith("data:")) continue;
                    json = line.substring(5).trim();
                    if ("[DONE]".equals(json)) break;
                }
                JSONObject o;
                try { o = new JSONObject(json); } catch (Exception e) { continue; }
                if ("ollama".equals(format)) {
                    JSONObject m = o.optJSONObject("message");
                    if (m != null) out.append(m.optString("content"));
                    if (o.optBoolean("done")) { tokens = o.optInt("eval_count", tokens); }
                    if (o.has("error")) throw new java.io.IOException(o.optString("error"));
                } else if ("claude".equals(format)) {
                    String type = o.optString("type");
                    if ("content_block_delta".equals(type)) {
                        JSONObject d = o.optJSONObject("delta");
                        if (d != null && "text_delta".equals(d.optString("type"))) out.append(d.optString("text"));
                    } else if ("message_delta".equals(type) && o.optJSONObject("usage") != null) {
                        tokens = o.optJSONObject("usage").optInt("output_tokens", tokens);
                    } else if ("error".equals(type)) {
                        JSONObject e = o.optJSONObject("error");
                        throw new java.io.IOException(e == null ? "stream error" : e.optString("message"));
                    }
                } else {
                    JSONArray ch = o.optJSONArray("choices");
                    JSONObject first = ch == null ? null : ch.optJSONObject(0);
                    JSONObject d = first == null ? null : first.optJSONObject("delta");
                    if (d != null && !d.isNull("content")) out.append(d.optString("content"));
                    if (o.optJSONObject("usage") != null) tokens = o.optJSONObject("usage").optInt("completion_tokens", tokens);
                }
                long now = System.currentTimeMillis();
                if (now - lastSent > 300) { lastSent = now; MainActivity.partial(jobId, out.toString()); }
            }
        }
        return new String[]{String.valueOf(status), out.toString(), tokens >= 0 ? String.valueOf(tokens) : ""};
    }

    /** Names the models Ollama does have, so the owner knows what to pick (or that one must be downloaded first). */
    private static String installedModels(String chatUrl) {
        try {
            String tagsUrl = chatUrl.replaceAll("/api/chat$", "/api/tags");
            HttpURLConnection c = (HttpURLConnection) new URL(tagsUrl).openConnection();
            c.setConnectTimeout(3000);
            c.setReadTimeout(8000);
            JSONArray models = new JSONObject(new String(readAll(c.getInputStream()), StandardCharsets.UTF_8)).optJSONArray("models");
            StringBuilder names = new StringBuilder();
            for (int i = 0; models != null && i < models.length(); i++) {
                String n = models.optJSONObject(i) == null ? "" : models.optJSONObject(i).optString("name");
                if (!n.isEmpty()) names.append(names.length() > 0 ? ", " : "").append(n);
            }
            return names.length() == 0
                    ? "และในเครื่องยังไม่มีโมเดลเลย ใน Termux พิมพ์: ollama pull qwen3.5:4b"
                    : "ในเครื่องมี: " + names + " ไปที่ตั้งค่า กด \"ทดสอบการเชื่อมต่อ\" แล้วเลือกตัวใดตัวหนึ่ง แล้วกดบันทึก";
        } catch (Exception e) {
            return "เลือกโมเดลใหม่ในแท็บ \"ตั้งค่า\"";
        }
    }

    private static byte[] readAll(InputStream in) throws Exception {
        try (InputStream s = in) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = s.read(buf)) > 0) bo.write(buf, 0, n);
            return bo.toByteArray();
        }
    }

    static String termuxFailure(String status) {
        if ("no_termux".equals(status)) return "ติดต่อ Ollama ไม่ได้ และไม่พบแอป Termux ในเครื่อง ดูขั้นตอนติดตั้งในตั้งค่า";
        if ("no_permission".equals(status)) return "ติดต่อ Ollama ไม่ได้ และแอปยังไม่ได้รับสิทธิ์สั่งงาน Termux ไปที่ตั้งค่า แล้วกด \"ขอสิทธิ์สั่ง Termux\"";
        return "ติดต่อ Ollama ไม่ได้ เปิด Termux แล้วรัน: ollama serve";
    }

    private static String[] post(String url, JSONObject headers, JSONObject body) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(10 * 60 * 1000); // a 4B model on a phone can take minutes
        c.setRequestMethod("POST");
        c.setDoOutput(true);
        c.setRequestProperty("Content-Type", "application/json");
        if (headers != null) {
            for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                String k = it.next();
                c.setRequestProperty(k, headers.optString(k));
            }
        }
        try (OutputStream os = c.getOutputStream()) {
            os.write(body.toString().getBytes(StandardCharsets.UTF_8));
        }
        int status = c.getResponseCode();
        InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
        String text = "";
        if (in != null) {
            try (InputStream s = in) {
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int n;
                while ((n = s.read(buf)) > 0) bo.write(buf, 0, n);
                text = bo.toString(StandardCharsets.UTF_8.name());
            }
        }
        return new String[]{String.valueOf(status), text};
    }

    // ---------- results kept until the page reads them ----------

    static synchronized void storeResult(Context c, JSONObject res) {
        SharedPreferences p = prefs(c);
        try {
            JSONArray arr = new JSONArray(p.getString("results", "[]"));
            arr.put(res);
            while (arr.length() > 20) arr.remove(0);
            p.edit().putString("results", arr.toString()).apply();
        } catch (Exception ignored) {}
    }

    /** Returns and clears every stored result. */
    static synchronized String takeResults(Context c) {
        SharedPreferences p = prefs(c);
        String s = p.getString("results", "[]");
        p.edit().putString("results", "[]").apply();
        return s;
    }

    static synchronized void ack(Context c, String id) {
        SharedPreferences p = prefs(c);
        try {
            JSONArray arr = new JSONArray(p.getString("results", "[]"));
            JSONArray keep = new JSONArray();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o != null && !id.equals(o.optString("id"))) keep.put(o);
            }
            p.edit().putString("results", keep.toString()).apply();
        } catch (Exception ignored) {}
    }

    static boolean preparedToday(Context c) {
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        return today.equals(prefs(c).getString("prepDoneDate", ""));
    }

    // ---------- notifications ----------

    static PendingIntent openApp(Context c, String tab) {
        Intent i = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (tab != null) i.putExtra("tab", tab);
        return PendingIntent.getActivity(c, tab == null ? 40 : 41 + Math.abs(tab.hashCode() % 50), i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void notifyDone(JSONObject res) {
        boolean ok = res.optBoolean("ok");
        String kind = res.optString("kind");
        if ("translate".equals(kind)) return; // a translation is only useful while the person is looking
        if ("image".equals(kind)) {
            notifyText(this, ok ? "วิเคราะห์ภาพเสร็จแล้ว" : "วิเคราะห์ภาพไม่สำเร็จ", ok ? replyPreview(res.optString("text")) : res.optString("error"));
            return;
        }
        boolean evening = "reflection".equals(kind);
        boolean live = "live".equals(kind);
        boolean chat = "chat".equals(kind) || live;
        String title = ok
                ? (chat ? "ผู้ช่วยตอบแล้ว" : evening ? "สรุปวันนี้พร้อมแล้ว" : (res.optBoolean("prepared") ? "เตรียมแผนวันนี้ไว้ให้แล้ว" : "แผนวันนี้พร้อมแล้ว"))
                : "AI ทำงานไม่สำเร็จ";
        String text = ok ? (chat ? replyPreview(res.optString("text")) : "แตะเพื่อเปิดดู") : res.optString("error");
        Notification.Builder b = new Notification.Builder(this, CH_DONE)
                .setSmallIcon(R.drawable.ic_launcher_foreground)
                .setContentTitle(title)
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(openApp(this, live ? "live" : chat ? "chat" : evening ? "evening" : "morning"));
        if (chat && Build.VERSION.SDK_INT >= 28) {
            // A conversation-style notification with a reply box: the watch (Wear OS) and Android Auto show it
            // and let the person answer by voice; the answer goes to the AI as a new question.
            android.app.Person me = new android.app.Person.Builder().setName("ฉัน").build();
            android.app.Person ai = new android.app.Person.Builder().setName("N-assistant").build();
            Notification.MessagingStyle ms = new Notification.MessagingStyle(me);
            String q = res.optString("question", "");
            if (!q.isEmpty()) ms.addMessage(q, res.optLong("at") - 1, me);
            ms.addMessage(text, res.optLong("at", System.currentTimeMillis()), ai);
            b.setStyle(ms).setCategory(Notification.CATEGORY_MESSAGE);
            b.addAction(replyAction(this));
        } else {
            b.setStyle(new Notification.BigTextStyle().bigText(text));
        }
        try {
            getSystemService(NotificationManager.class).notify(NOTIF_DONE, b.build());
        } catch (SecurityException ignored) {}
    }

    static Notification.Action replyAction(Context c) {
        android.app.RemoteInput ri = new android.app.RemoteInput.Builder(ReplyReceiver.KEY_TEXT).setLabel("ถาม AI ต่อ").build();
        Intent i = new Intent(c, ReplyReceiver.class);
        PendingIntent pi = PendingIntent.getBroadcast(c, 4500, i,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
        Notification.Action.Builder ab = new Notification.Action.Builder(
                android.graphics.drawable.Icon.createWithResource(c, R.drawable.ic_launcher_foreground), "ถาม AI ต่อ", pi)
                .addRemoteInput(ri);
        if (Build.VERSION.SDK_INT >= 28) ab.setSemanticAction(Notification.Action.SEMANTIC_ACTION_REPLY);
        if (Build.VERSION.SDK_INT >= 29) ab.setContextual(false);
        return ab.build();
    }

    /** A plain notification in the "done" channel (used by the notification reply). */
    static void notifyText(Context c, String title, String text) {
        ensureChannels(c);
        Notification n = new Notification.Builder(c, CH_DONE)
                .setSmallIcon(R.drawable.ic_launcher_foreground)
                .setContentTitle(title)
                .setContentText(text)
                .setAutoCancel(true)
                .setContentIntent(openApp(c, "chat"))
                .build();
        try { c.getSystemService(NotificationManager.class).notify(NOTIF_DONE, n); } catch (SecurityException ignored) {}
    }

    /** First line of the assistant's reply, for the notification. */
    private static String replyPreview(String raw) {
        String t = raw;
        try {
            int a = raw.indexOf('{'), b = raw.lastIndexOf('}');
            if (a >= 0 && b > a) t = new JSONObject(raw.substring(a, b + 1)).optString("reply", raw);
        } catch (Exception ignored) {}
        t = t.trim();
        return t.length() > 160 ? t.substring(0, 160) + "…" : (t.isEmpty() ? "แตะเพื่อเปิดดู" : t);
    }

    static void ensureChannels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CH_WORK) == null) {
            NotificationChannel w = new NotificationChannel(CH_WORK, "AI กำลังทำงาน", NotificationManager.IMPORTANCE_LOW);
            w.setDescription("แสดงระหว่างที่ AI กำลังคิดแผนให้");
            nm.createNotificationChannel(w);
        }
        if (nm.getNotificationChannel(CH_DONE) == null) {
            NotificationChannel d = new NotificationChannel(CH_DONE, "แผนพร้อมแล้ว", NotificationManager.IMPORTANCE_DEFAULT);
            d.setDescription("แจ้งเมื่อ AI ทำแผนหรือสรุปเสร็จ");
            nm.createNotificationChannel(d);
        }
    }
}
