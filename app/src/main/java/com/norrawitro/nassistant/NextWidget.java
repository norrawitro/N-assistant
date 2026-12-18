package com.norrawitro.nassistant;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/** Home-screen widget: the next reminder, and a LIVE button that opens the app with Live already listening. */
public class NextWidget extends AppWidgetProvider {

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, views(c));
    }

    /** Called whenever the reminders change, so the widget never shows an old one. */
    static void refresh(Context c) {
        try {
            AppWidgetManager m = AppWidgetManager.getInstance(c);
            int[] ids = m.getAppWidgetIds(new ComponentName(c, NextWidget.class));
            if (ids.length > 0) m.updateAppWidget(ids, views(c));
        } catch (Exception ignored) {}
    }

    private static RemoteViews views(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_next);
        v.setTextViewText(R.id.wNext, nextText(c));
        Intent live = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("tab", "live").putExtra("live", "1");
        v.setOnClickPendingIntent(R.id.wLive, PendingIntent.getActivity(c, 4401, live,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        Intent remind = new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("tab", "remind");
        v.setOnClickPendingIntent(R.id.wBox, PendingIntent.getActivity(c, 4402, remind,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return v;
    }

    static String nextText(Context c) {
        long best = -1;
        String text = "";
        try {
            JSONArray arr = new JSONArray(c.getSharedPreferences("reminders", Context.MODE_PRIVATE).getString("list", "[]"));
            long now = System.currentTimeMillis();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject r = arr.getJSONObject(i);
                if (!r.optBoolean("on", true)) continue;
                long at = Reminders.next(r, now);
                if (at > 0 && (best < 0 || at < best)) { best = at; text = r.optString("text"); }
            }
        } catch (Exception ignored) {}
        if (best < 0) return "ไม่มีการเตือนที่ตั้งไว้";
        Calendar a = Calendar.getInstance(), b = Calendar.getInstance();
        b.setTimeInMillis(best);
        boolean sameDay = a.get(Calendar.YEAR) == b.get(Calendar.YEAR) && a.get(Calendar.DAY_OF_YEAR) == b.get(Calendar.DAY_OF_YEAR);
        String when = new SimpleDateFormat(sameDay ? "HH:mm" : "EEE d MMM HH:mm", new Locale("th", "TH")).format(new Date(best));
        return when + " · " + text;
    }
}
