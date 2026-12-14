package com.norrawitro.nassistant;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.RemoteInput;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * N-assistant Test's own GPS recording (ported from GPS-Tracker's TrackingService). While recording, an exact alarm
 * wakes the service every interval for one fix. Each fix is written to the day's CSV, matched against the saved
 * places, and turned into arrive / leave events for N-assistant's place reminders (PlaceEvents.local). After N fixes
 * at one unnamed spot the place is named from its coordinates; only when that finds nothing is the owner asked.
 * Speed alert reads GPS every second while it is on.
 */
public class GpsService extends Service {
    static final String ACTION_START = "start";
    static final String ACTION_SPEED = "speed";
    static final String KEY_REPLY = "place_name";

    private static final String CH_RUN = "gps_run_v1";
    static final String CH_ASK = "gps_ask_v1";
    static final int NOTIF_RUN = 6100;
    static final int NOTIF_ASK = 6101;
    static final int NOTIF_RESUME = 6102;
    private static final long FIX_TIMEOUT_MS = 45_000;

    static volatile GpsService instance;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private PowerManager.WakeLock wake;
    private GpsSpeed speed;
    private boolean fixing;

    interface FixCallback { void onFix(Location loc, String error); }

    // ---------- settings and state ----------

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("gps_local", Context.MODE_PRIVATE); }

    static int intervalMin(Context c) { return Math.max(1, prefs(c).getInt("intervalMin", 10)); }
    static int checkEvery(Context c) { return Math.max(1, prefs(c).getInt("checkEvery", 6)); }
    static int radiusM(Context c) { return Math.max(5, prefs(c).getInt("radiusM", 100)); }
    static boolean recording(Context c) { return prefs(c).getBoolean("recording", false); }

    static boolean hasLocationPermission(Context c) {
        return c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || c.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean backgroundLocation(Context c) {
        return Build.VERSION.SDK_INT < 29
                || c.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    /**
     * A force close kills the service but leaves "recording" saved: with no service running, it has stopped.
     * Not in the first minute after start, while the service may still be starting (found in the emulator test:
     * the page asked for the state right after start and recording was switched off again).
     */
    static void reconcile(Context c) {
        if (recording(c) && instance == null && System.currentTimeMillis() - prefs(c).getLong("recStartedAt", 0) > 60_000) {
            prefs(c).edit().putBoolean("recording", false).putInt("count", 0).remove("pending").apply();
        }
    }

    static JSONObject state(Context c) {
        SharedPreferences p = prefs(c);
        JSONObject o = new JSONObject();
        try {
            o.put("available", true);
            o.put("recording", p.getBoolean("recording", false));
            o.put("count", p.getInt("count", 0));
            o.put("checkEvery", checkEvery(c));
            o.put("intervalMin", intervalMin(c));
            o.put("radiusM", radiusM(c));
            o.put("lastAt", p.getLong("lastAt", 0));
            o.put("lastLat", Double.longBitsToDouble(p.getLong("lastLat", 0)));
            o.put("lastLng", Double.longBitsToDouble(p.getLong("lastLng", 0)));
            o.put("lastPlace", p.getString("lastPlace", ""));
            o.put("nearName", p.getString("nearName", ""));
            o.put("nearM", p.getLong("nearM", -1));
            String today = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date());
            o.put("dayM", today.equals(p.getString("distDay", "")) ? Math.round(Double.longBitsToDouble(p.getLong("distDayM", 0))) : 0);
            o.put("dayRows", today.equals(p.getString("rowsDay", "")) ? p.getInt("rows", 0) : 0);
            o.put("nextAt", p.getLong("nextAt", 0));
            o.put("lastError", p.getString("lastError", ""));
            o.put("speedOn", GpsSpeed.on(c));
            o.put("speedLimit", GpsSpeed.limit(c));
            o.put("speedNow", instance != null && instance.speed != null && instance.speed.running() ? p.getInt("speedNow", -1) : -1);
            o.put("speedError", p.getString("speedError", ""));
            o.put("pending", p.getString("pending", null) != null ? new JSONObject(p.getString("pending", "{}")) : JSONObject.NULL);
            o.put("places", GpsPlaces.get(c).count());
            o.put("permission", hasLocationPermission(c));
            o.put("background", backgroundLocation(c));
            o.put("folder", GpsLog.ROOT);
        } catch (Exception ignored) {}
        return o;
    }

    // ---------- start / stop ----------

    static void start(Context c) {
        prefs(c).edit().putBoolean("recording", true).putLong("recStartedAt", System.currentTimeMillis()).putInt("count", 0).remove("pending").remove("lastError")
                .remove("anchorLat").remove("anchorLng").apply();
        c.startForegroundService(new Intent(c, GpsService.class).setAction(ACTION_START));
    }

    static void stop(Context c) {
        prefs(c).edit().putBoolean("recording", false).putInt("count", 0).remove("pending").putLong("nextAt", 0)
                .putString("place", "").apply();
        PlaceEvents.local(c, "stopped", "", System.currentTimeMillis(), 0, 0, null);
        cancelAlarm(c);
        c.getSystemService(NotificationManager.class).cancel(NOTIF_ASK);
        GpsService s = instance;
        if (s != null) {
            if (GpsSpeed.active(c)) s.startAsForeground();
            else s.stopSelf();
        }
        LocalGps.push(c);
    }

    static void setSpeed(Context c, boolean on, int kmh) {
        prefs(c).edit().putBoolean("speedOn", on).putInt("speedLimit", Math.max(0, Math.min(400, kmh))).remove("speedError").apply();
        applySpeed(c);
    }

    /** Starts or stops the per-second GPS reading to match the settings. */
    static void applySpeed(Context c) {
        GpsService s = instance;
        if (GpsSpeed.active(c)) {
            if (s != null) { s.watchSpeed(); s.startAsForeground(); }
            else if (hasLocationPermission(c)) c.startForegroundService(new Intent(c, GpsService.class).setAction(ACTION_SPEED));
        } else if (s != null) {
            s.watchSpeed();
            if (recording(c)) s.startAsForeground(); else s.stopSelf();
        }
        LocalGps.push(c);
    }

    private void watchSpeed() {
        if (speed == null) speed = new GpsSpeed(this);
        if (GpsSpeed.active(this)) speed.start(); else speed.stop();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        ensureChannels(this);
        startAsForeground();
    }

    @Override
    public void onDestroy() {
        instance = null;
        if (speed != null) speed.stop();
        cancelAlarm(this);
        releaseWake();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startAsForeground();
        boolean rec = recording(this);
        if (!rec && !GpsSpeed.active(this)) { stopSelf(); return START_NOT_STICKY; }
        watchSpeed();
        if (rec && !ACTION_SPEED.equals(intent == null ? null : intent.getAction())) capture();
        return START_STICKY; // Android starts it again if it stops it to free memory
    }

    private void startAsForeground() {
        boolean rec = recording(this);
        String speedText = GpsSpeed.active(this) ? "Speed alert เกิน " + GpsSpeed.limit(this) + " กม./ชม." : "";
        Notification n = new Notification.Builder(this, CH_RUN)
                .setSmallIcon(R.drawable.ic_launcher_foreground)
                .setContentTitle(rec ? "N-assistant กำลังบันทึกการเดินทาง" : "Speed alert เปิดอยู่")
                .setContentText(rec
                        ? "จับพิกัดทุก " + intervalLabel(intervalMin(this)) + " · ครั้งที่ " + prefs(this).getInt("count", 0) + "/" + checkEvery(this)
                            + (speedText.isEmpty() ? "" : " · " + speedText)
                        : "เตือนด้วยเสียงเมื่อเร็วเกิน " + GpsSpeed.limit(this) + " กม./ชม.")
                .setOngoing(true)
                .setContentIntent(openApp(this))
                .build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) startForeground(NOTIF_RUN, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        else startForeground(NOTIF_RUN, n);
    }

    static String intervalLabel(int min) { return min < 60 ? min + " นาที" : (min / 60) + " ชั่วโมง"; }

    // ---------- one exact alarm per interval ----------

    private static PendingIntent alarmPi(Context c) {
        Intent i = new Intent(c, GpsReceiver.class).setAction(GpsReceiver.ACTION_CAPTURE);
        return PendingIntent.getBroadcast(c, 61, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void cancelAlarm(Context c) { c.getSystemService(AlarmManager.class).cancel(alarmPi(c)); }

    private void scheduleNext() {
        if (!recording(this)) return;
        long at = System.currentTimeMillis() + intervalMin(this) * 60_000L;
        AlarmManager am = getSystemService(AlarmManager.class);
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarmPi(this));
            else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarmPi(this));
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarmPi(this));
        }
        prefs(this).edit().putLong("nextAt", at).apply();
    }

    // ---------- taking a fix ----------

    private void holdWake() {
        if (wake == null) {
            wake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "nassistant:gps");
            wake.setReferenceCounted(false);
        }
        wake.acquire(FIX_TIMEOUT_MS + 15_000);
    }

    private void releaseWake() { if (wake != null && wake.isHeld()) wake.release(); }

    /** One fresh fix, falling back to the newest last-known position when the sky is not visible in time. */
    static void requestFix(Context ctx, FixCallback cb) {
        Handler main = new Handler(Looper.getMainLooper());
        if (!hasLocationPermission(ctx)) { cb.onFix(null, "ไม่มีสิทธิ์เข้าถึงตำแหน่ง"); return; }
        LocationManager lm = ctx.getSystemService(LocationManager.class);
        final boolean[] done = {false};
        Runnable timeout = () -> {
            if (done[0]) return;
            done[0] = true;
            Location last = bestLastKnown(lm);
            cb.onFix(last, last == null ? "จับสัญญาณ GPS ไม่ได้" : null);
        };
        main.postDelayed(timeout, FIX_TIMEOUT_MS);
        String provider = lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ? LocationManager.GPS_PROVIDER
                : lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ? LocationManager.NETWORK_PROVIDER : null;
        if (provider == null) {
            main.removeCallbacks(timeout);
            cb.onFix(null, "ปิดบริการตำแหน่ง (GPS) ของเครื่องอยู่");
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                lm.getCurrentLocation(provider, new CancellationSignal(), ctx.getMainExecutor(), loc -> {
                    if (done[0]) return;
                    done[0] = true;
                    main.removeCallbacks(timeout);
                    Location use = loc != null ? loc : bestLastKnown(lm);
                    cb.onFix(use, use == null ? "จับสัญญาณ GPS ไม่ได้" : null);
                });
            } else {
                lm.requestSingleUpdate(provider, loc -> {
                    if (done[0]) return;
                    done[0] = true;
                    main.removeCallbacks(timeout);
                    cb.onFix(loc, null);
                }, Looper.getMainLooper());
            }
        } catch (SecurityException e) {
            main.removeCallbacks(timeout);
            cb.onFix(null, "ไม่มีสิทธิ์เข้าถึงตำแหน่ง");
        }
    }

    private static Location bestLastKnown(LocationManager lm) {
        Location best = null;
        try {
            for (String p : lm.getProviders(true)) {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
            }
        } catch (SecurityException ignored) {}
        return best;
    }

    void capture() {
        if (fixing) return;
        fixing = true;
        holdWake();
        requestFix(this, (loc, err) -> {
            fixing = false;
            if (loc == null) prefs(this).edit().putString("lastError", err).apply();
            else onFix(System.currentTimeMillis(), loc.getLatitude(), loc.getLongitude());
            scheduleNext();
            refresh();
            releaseWake();
        });
    }

    /**
     * Matches the fix against the saved places. Outside all of them, counts how many fixes in a row stayed within the
     * radius of where this stop began; at the set number the place is named from its coordinates (or the owner asked).
     */
    private void onFix(long at, double lat, double lng) {
        if (!recording(this)) return; // a fix that arrived after stop
        GpsNamer.retryMissing(this, false);
        SharedPreferences p = prefs(this);
        p.edit().putLong("lastAt", at)
                .putLong("lastLat", Double.doubleToRawLongBits(lat)).putLong("lastLng", Double.doubleToRawLongBits(lng))
                .remove("lastError").apply();

        GpsPlaces.Place near = GpsPlaces.get(this).nearestWithin(lat, lng);
        placeEvents(at, lat, lng, near);
        if (near != null) {
            write(at, lat, lng, near.name);
            p.edit().putInt("count", 0).remove("anchorLat").remove("anchorLng").putString("lastPlace", near.name).apply();
            return;
        }
        if (p.getString("pending", null) != null) { write(at, lat, lng, ""); return; }
        int count;
        double aLat = Double.longBitsToDouble(p.getLong("anchorLat", 0)), aLng = Double.longBitsToDouble(p.getLong("anchorLng", 0));
        if (p.contains("anchorLat") && GpsPlaces.distanceM(aLat, aLng, lat, lng) <= radiusM(this)) {
            count = p.getInt("count", 0) + 1;
        } else {
            count = 1;
            p.edit().putLong("anchorLat", Double.doubleToRawLongBits(lat)).putLong("anchorLng", Double.doubleToRawLongBits(lng)).apply();
        }
        p.edit().putInt("count", count).apply();
        if (count < checkEvery(this)) { write(at, lat, lng, ""); return; }
        try {
            JSONObject pend = new JSONObject();
            pend.put("at", at);
            pend.put("lat", lat);
            pend.put("lng", lng);
            pend.put("looking", true);
            p.edit().putString("pending", pend.toString()).apply();
        } catch (Exception ignored) {}
        refresh();
        GpsNamer.lookupAsync(this, lat, lng, r -> onLookup(at, lat, lng, r));
    }

    /**
     * Arrive / leave for N-assistant's place reminders (same rule as GPS-Tracker's AssistantLink): leaving needs the fix
     * clearly outside (twice the radius, at least 200 m), so GPS jitter at the edge does not flip it back and forth.
     */
    private void placeEvents(long at, double lat, double lng, GpsPlaces.Place near) {
        SharedPreferences p = prefs(this);
        String cur = p.getString("place", "");
        String now = cur;
        if (near != null && !near.name.equals(cur)) {
            if (!cur.isEmpty()) PlaceEvents.local(this, "leave", cur, at, lat, lng, null);
            now = near.name;
            p.edit().putString("place", now).putLong("placeLat", Double.doubleToRawLongBits(near.lat))
                    .putLong("placeLng", Double.doubleToRawLongBits(near.lng)).putFloat("placeRadius", (float) near.radiusM).apply();
            PlaceEvents.local(this, "enter", now, at, lat, lng, null);
        } else if (near == null && !cur.isEmpty()
                && GpsPlaces.distanceM(lat, lng, Double.longBitsToDouble(p.getLong("placeLat", 0)), Double.longBitsToDouble(p.getLong("placeLng", 0)))
                    > Math.max(200, 2 * p.getFloat("placeRadius", 100))) {
            PlaceEvents.local(this, "leave", cur, at, lat, lng, null);
            now = "";
            p.edit().putString("place", "").apply();
        }
        PlaceEvents.local(this, "fix", now, at, lat, lng, null);
    }

    private void onLookup(long at, double lat, double lng, GpsNamer.Result r) {
        SharedPreferences p = prefs(this);
        String raw = p.getString("pending", null);
        try {
            if (raw == null || new JSONObject(raw).getLong("at") != at) return; // answered, stopped or replaced meanwhile
        } catch (Exception e) { return; }
        if (r != null) {
            GpsPlaces.get(this).add(r.name, lat, lng, radiusM(this), GpsLog.stamp(at), r.address,
                    GpsNamer.SOURCE_AUTO, GpsLog.stamp(System.currentTimeMillis()));
            p.edit().putString("lastPlace", r.name).remove("pending").putInt("count", 0).remove("anchorLat").remove("anchorLng").apply();
            write(at, lat, lng, r.name);
            LocalGps.notice(this, "ตั้งชื่อสถานที่จากพิกัดให้แล้ว: " + r.name);
            refresh();
            return;
        }
        try {
            JSONObject pend = new JSONObject(raw);
            pend.remove("looking");
            p.edit().putString("pending", pend.toString()).apply();
        } catch (Exception ignored) {}
        refresh(); // the page shows the question when it is open
        showAskNotification();
    }

    /** The owner named the place, or dismissed the question without a name. */
    void answer(String name) {
        SharedPreferences p = prefs(this);
        String raw = p.getString("pending", null);
        getSystemService(NotificationManager.class).cancel(NOTIF_ASK);
        if (raw == null) return;
        try {
            JSONObject pend = new JSONObject(raw);
            long at = pend.getLong("at");
            double lat = pend.getDouble("lat"), lng = pend.getDouble("lng");
            String clean = name == null ? "" : name.trim();
            if (!clean.isEmpty()) {
                GpsPlaces.get(this).add(clean, lat, lng, radiusM(this), GpsLog.stamp(at));
                p.edit().putString("lastPlace", clean).apply();
            } else {
                // Kept under a placeholder so it is not asked again; named from its coordinates once online.
                GpsPlaces.get(this).add(GpsNamer.unknownName(lat, lng), lat, lng, radiusM(this), GpsLog.stamp(at),
                        null, GpsNamer.SOURCE_UNKNOWN, null);
            }
            write(at, lat, lng, clean);
        } catch (Exception ignored) {}
        p.edit().remove("pending").putInt("count", 0).remove("anchorLat").remove("anchorLng").apply();
        refresh();
    }

    /** Names where the phone is now. */
    static void saveManualPlace(Context c, String name, FixCallback done) {
        Context app = c.getApplicationContext();
        requestFix(app, (loc, err) -> {
            if (loc == null) { done.onFix(null, err); return; }
            long at = System.currentTimeMillis();
            String clean = name.trim();
            GpsPlaces.get(app).add(clean, loc.getLatitude(), loc.getLongitude(), radiusM(app), GpsLog.stamp(at));
            prefs(app).edit().putString("lastPlace", clean).apply();
            GpsService s = instance;
            if (s != null && recording(app)) {
                // Answers a pending question about this spot too, and tells the place reminders it arrived.
                if (prefs(app).getString("pending", null) != null) prefs(app).edit().remove("pending").putInt("count", 0).apply();
                app.getSystemService(NotificationManager.class).cancel(NOTIF_ASK);
                s.write(at, loc.getLatitude(), loc.getLongitude(), clean);
                s.placeEvents(at, loc.getLatitude(), loc.getLongitude(), GpsPlaces.get(app).nearestWithin(loc.getLatitude(), loc.getLongitude()));
                s.refresh();
            }
            done.onFix(loc, null);
            LocalGps.push(app);
        });
    }

    private void write(long at, double lat, double lng, String place) {
        io.execute(() -> {
            try {
                GpsPlaces.Place near = GpsPlaces.get(this).nearest(lat, lng);
                int battery = batteryPct(this);
                double[] dist = distance(at, lat, lng);
                GpsLog.append(this, at, lat, lng, place, near == null ? null : near.name, near == null ? 0 : near.distanceM, battery, dist[0], dist[1]);
                SharedPreferences p = prefs(this);
                String day = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date(at));
                SharedPreferences.Editor e = p.edit()
                        .putInt("rows", day.equals(p.getString("rowsDay", "")) ? p.getInt("rows", 0) + 1 : 1).putString("rowsDay", day);
                if (near == null) e.remove("nearName").remove("nearM");
                else e.putString("nearName", near.name).putLong("nearM", Math.round(near.distanceM));
                e.apply();
            } catch (Exception e) {
                prefs(this).edit().putString("lastError", "เขียนไฟล์ไม่สำเร็จ: " + e.getMessage()).apply();
            }
            LocalGps.push(this);
        });
    }

    /** Moves shorter than this are GPS drift while standing still, not travel. */
    static final double DRIFT_M = 20;

    /** Distance from the previous row and the day's running total, in metres; {-1, total} for a first or late row. */
    private double[] distance(long at, double lat, double lng) {
        SharedPreferences p = prefs(this);
        String day = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(new java.util.Date(at));
        double total = day.equals(p.getString("distDay", "")) ? Double.longBitsToDouble(p.getLong("distDayM", 0)) : 0;
        long prevAt = p.getLong("distAt", 0);
        if (prevAt != 0 && at < prevAt) return new double[]{-1, total};
        double step = -1;
        if (prevAt != 0) {
            double d = GpsPlaces.distanceM(Double.longBitsToDouble(p.getLong("distLat", 0)), Double.longBitsToDouble(p.getLong("distLng", 0)), lat, lng);
            step = d < DRIFT_M ? 0 : d;
        }
        if (step > 0) total += step;
        SharedPreferences.Editor e = p.edit().putLong("distAt", at).putString("distDay", day)
                .putLong("distDayM", Double.doubleToRawLongBits(total));
        if (step != 0) e.putLong("distLat", Double.doubleToRawLongBits(lat)).putLong("distLng", Double.doubleToRawLongBits(lng));
        e.apply();
        return new double[]{step, total};
    }

    static int batteryPct(Context c) {
        try {
            int v = c.getSystemService(android.os.BatteryManager.class).getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
            return v >= 0 && v <= 100 ? v : -1;
        } catch (Exception e) {
            return -1;
        }
    }

    private void refresh() {
        startAsForeground();
        LocalGps.push(this);
    }

    // ---------- "คุณอยู่ที่ไหน?" ----------

    private void showAskNotification() {
        RemoteInput input = new RemoteInput.Builder(KEY_REPLY).setLabel("ชื่อสถานที่").build();
        PendingIntent replyPi = PendingIntent.getBroadcast(this, 62,
                new Intent(this, GpsReceiver.class).setAction(GpsReceiver.ACTION_ANSWER),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        PendingIntent dismissPi = PendingIntent.getBroadcast(this, 63,
                new Intent(this, GpsReceiver.class).setAction(GpsReceiver.ACTION_DISMISS),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Action reply = new Notification.Action.Builder(null, "บันทึก", replyPi).addRemoteInput(input).build();
        Notification n = new Notification.Builder(this, CH_ASK)
                .setSmallIcon(R.drawable.ic_launcher_foreground)
                .setContentTitle("คุณอยู่ที่ไหน?")
                .setContentText("หาชื่อจากพิกัดไม่ได้ (ไม่มีเน็ต?) พิมพ์ชื่อแล้วกดบันทึก หรือปัดทิ้ง แล้วแอปจะหาชื่อให้เองเมื่อมีเน็ต")
                .setCategory(Notification.CATEGORY_REMINDER)
                .setContentIntent(openApp(this))
                .setDeleteIntent(dismissPi)
                .addAction(reply)
                .build();
        try {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (!nm.areNotificationsEnabled() && !MainActivity.isVisible()) { answer(""); return; }
            nm.notify(NOTIF_ASK, n);
        } catch (SecurityException e) {
            answer("");
        }
    }

    static PendingIntent openApp(Context c) {
        Intent i = new Intent(c, MainActivity.class).putExtra("tab", "remind")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 60, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void ensureChannels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CH_RUN) == null) {
            NotificationChannel ch = new NotificationChannel(CH_RUN, "กำลังบันทึกการเดินทาง", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("แสดงตลอดเวลาที่แอปกำลังจับพิกัด");
            nm.createNotificationChannel(ch);
        }
        if (nm.getNotificationChannel(CH_ASK) == null) {
            NotificationChannel ch = new NotificationChannel(CH_ASK, "ถามชื่อสถานที่", NotificationManager.IMPORTANCE_HIGH);
            ch.setDescription("ถามว่า \"คุณอยู่ที่ไหน?\" เมื่ออยู่ในที่ที่ยังไม่เคยบันทึก");
            nm.createNotificationChannel(ch);
        }
    }
}
