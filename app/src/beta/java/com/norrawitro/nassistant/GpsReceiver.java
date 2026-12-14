package com.norrawitro.nassistant;

import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

/** Interval alarm of the own GPS, and the reply / swipe-away of its "คุณอยู่ที่ไหน?" notification. */
public class GpsReceiver extends BroadcastReceiver {
    static final String ACTION_CAPTURE = "com.norrawitro.nassistant.GPS_CAPTURE";
    static final String ACTION_ANSWER = "com.norrawitro.nassistant.GPS_ANSWER";
    static final String ACTION_DISMISS = "com.norrawitro.nassistant.GPS_DISMISS";

    @Override
    public void onReceive(Context c, Intent intent) {
        String action = String.valueOf(intent.getAction());
        GpsService s = GpsService.instance;
        if (ACTION_ANSWER.equals(action) || ACTION_DISMISS.equals(action)) {
            String name = "";
            Bundle r = RemoteInput.getResultsFromIntent(intent);
            if (r != null && r.getCharSequence(GpsService.KEY_REPLY) != null) name = r.getCharSequence(GpsService.KEY_REPLY).toString();
            if (s != null) s.answer(name);
            return;
        }
        if (!GpsService.recording(c)) return;
        if (s != null) { s.capture(); return; }
        try {
            c.startForegroundService(new Intent(c, GpsService.class).setAction("capture"));
        } catch (Exception e) {
            GpsService.prefs(c).edit().putBoolean("recording", false)
                    .putString("lastError", "Android หยุดการบันทึกระหว่างทำงานเบื้องหลัง กดเริ่มใหม่อีกครั้ง").apply();
        }
    }
}
