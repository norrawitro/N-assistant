package com.norrawitro.nassistant;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * N-assistant's own GPS (main app and Test) (the GPS-Tracker features: route recording, places named from coordinates, arrive / leave
 * place reminders, Speed alert). The prod flavor has a stub with the same methods that does nothing, so the main code
 * calls these the same way in both and prod gets no location permission.
 */
final class LocalGps {
    private LocalGps() {}

    static boolean available() { return true; }
    static boolean recording(Context c) { return GpsService.recording(c); }
    static boolean hasPermission(Context c) { return GpsService.hasLocationPermission(c); }
    static boolean hasBackground(Context c) { return GpsService.backgroundLocation(c); }

    static String state(Context c) {
        GpsService.reconcile(c);
        return GpsService.state(c).toString();
    }

    static void start(Context c) { GpsService.start(c); }
    static void stop(Context c) { GpsService.stop(c); }

    /** {intervalMin, checkEvery, radiusM}; out-of-range values are clamped. Applies from the next fix. */
    static void settings(Context c, String json) {
        try {
            JSONObject o = new JSONObject(json);
            GpsService.prefs(c).edit()
                    .putInt("intervalMin", Math.max(1, Math.min(720, o.optInt("intervalMin", GpsService.intervalMin(c)))))
                    .putInt("checkEvery", Math.max(1, Math.min(100, o.optInt("checkEvery", GpsService.checkEvery(c)))))
                    .putInt("radiusM", Math.max(5, Math.min(5000, o.optInt("radiusM", GpsService.radiusM(c)))))
                    .apply();
        } catch (Exception ignored) {}
        push(c);
    }

    static void speed(Context c, boolean on, int kmh) { GpsService.setSpeed(c, on, kmh); }

    /** Names where the phone is now; the result comes back as a "gpsNotice" event. */
    static void nameHere(Context c, String name) {
        String clean = name == null ? "" : name.trim();
        if (clean.isEmpty()) { notice(c, "ใส่ชื่อสถานที่ก่อน"); return; }
        GpsService.saveManualPlace(c, clean, (loc, err) ->
                notice(c, loc == null ? "บันทึกชื่อไม่ได้: " + err : "บันทึกสถานที่แล้ว: " + clean));
    }

    static void answer(Context c, String name) {
        GpsService s = GpsService.instance;
        if (s != null) s.answer(name);
        else GpsService.prefs(c).edit().remove("pending").apply();
        push(c);
    }

    static String places(Context c) {
        try { return GpsPlaces.get(c).placesDetailed().toString(); } catch (Exception e) { return "[]"; }
    }

    /** Saved place names for the place-reminder picker, or null when there are none. */
    static JSONArray placeNames(Context c) {
        try { JSONArray a = GpsPlaces.get(c).placeNames(); return a.length() > 0 ? a : null; } catch (Exception e) { return null; }
    }

    static void rename(Context c, long id, String name) {
        String clean = name == null ? "" : name.trim();
        if (!clean.isEmpty()) GpsPlaces.get(c).rename(id, clean);
        push(c);
    }

    static void delete(Context c, long id) { GpsPlaces.get(c).delete(id); push(c); }

    static void lookupMissing(Context c) {
        if (!GpsNamer.online(c)) { notice(c, "ไม่มีอินเทอร์เน็ต หาชื่อไม่ได้ตอนนี้"); return; }
        GpsNamer.retryMissing(c, true);
        notice(c, "กำลังหาชื่อและที่อยู่ที่ยังขาด…");
    }

    /** Route files, newest first: [{id, name, folder, size}]. */
    static String files(Context c) {
        try { return GpsLog.list(c).toString(); } catch (Exception e) { return "[]"; }
    }

    static String readFile(Context c, String ids) {
        try { return GpsLog.readAll(c, ids).toString(); } catch (Exception e) { return "[]"; }
    }

    static Intent shareIntent(Context c, long id) {
        Uri uri = android.content.ContentUris.withAppendedId(MediaStore.Files.getContentUri("external"), id);
        Intent send = new Intent(Intent.ACTION_SEND).setType("text/csv").putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return Intent.createChooser(send, "แชร์ไฟล์เส้นทาง");
    }

    /** After a restart or an update: recording resumes when "allow all the time" is granted, else it stops and says so. */
    static void onBoot(Context c) {
        if (GpsService.instance != null) return;
        boolean allowed = GpsService.hasLocationPermission(c) && GpsService.backgroundLocation(c);
        if (GpsService.recording(c)) {
            if (allowed) {
                try { GpsService.start(c); return; } catch (Exception ignored) {}
            }
            GpsService.prefs(c).edit().putBoolean("recording", false).putInt("count", 0).remove("pending")
                    .putString("lastError", "หยุดบันทึกเพราะเปิดเครื่องใหม่หรืออัปเดตแอป กดเริ่มบันทึกอีกครั้ง").apply();
        } else if (GpsSpeed.active(c) && allowed) {
            try { GpsService.applySpeed(c); } catch (Exception ignored) {}
        }
    }

    /** "Delete everything": stop, forget the settings and the places. Route files in Documents stay (they are the owner's). */
    static void forget(Context c) {
        try { if (GpsService.recording(c)) GpsService.stop(c); } catch (Exception ignored) {}
        try { GpsService.setSpeed(c, false, 0); } catch (Exception ignored) {}
        GpsService.prefs(c).edit().clear().apply();
        try { GpsPlaces.get(c).deleteAll(); } catch (Exception ignored) {}
    }

    static void push(Context c) { MainActivity.gpsEvent("gps", state(c)); }

    static void notice(Context c, String text) { MainActivity.gpsEvent("gpsNotice", JSONObject.quote(text)); }
}
