package com.norrawitro.nassistant;

import android.content.Context;

import java.io.File;
import java.io.FileOutputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * Errors kept in a small file inside the app (never sent anywhere by itself). The owner can read it in Settings and
 * share it with the "ส่ง log" button. Crashes of the app and errors from the page both land here.
 */
final class CrashLog {
    private static final long MAX = 64 * 1024;
    private static volatile boolean installed;

    private CrashLog() {}

    private static File file(Context c) { return new File(c.getFilesDir(), "errors.log"); }

    static void install(Context ctx) {
        if (installed) return;
        installed = true;
        final Context app = ctx.getApplicationContext();
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                StringWriter sw = new StringWriter();
                e.printStackTrace(new PrintWriter(sw));
                note(app, "CRASH in " + t.getName() + "\n" + sw);
            } catch (Throwable ignored) {}
            if (prev != null) prev.uncaughtException(t, e);
        });
    }

    static synchronized void note(Context c, String text) {
        try {
            File f = file(c);
            if (f.length() > MAX) {
                byte[] all = java.nio.file.Files.readAllBytes(f.toPath());
                int keep = (int) (MAX / 2);
                byte[] tail = java.util.Arrays.copyOfRange(all, all.length - keep, all.length);
                try (FileOutputStream o = new FileOutputStream(f, false)) { o.write(tail); }
            }
            String line = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date())
                    + " [" + BuildConfig.VERSION_NAME + "] " + text + "\n";
            try (FileOutputStream o = new FileOutputStream(f, true)) { o.write(line.getBytes(StandardCharsets.UTF_8)); }
        } catch (Exception ignored) {}
    }

    static synchronized String read(Context c) {
        try {
            File f = file(c);
            return f.exists() ? new String(java.nio.file.Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8) : "";
        } catch (Exception e) {
            return "";
        }
    }

    static synchronized void clear(Context c) {
        //noinspection ResultOfMethodCallIgnored
        file(c).delete();
    }
}
