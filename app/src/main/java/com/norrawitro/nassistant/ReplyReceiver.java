package com.norrawitro.nassistant;

import android.app.RemoteInput;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import org.json.JSONObject;

/**
 * A reply typed or spoken on the notification (phone, Wear OS watch, or Android Auto) goes to the AI as a new
 * question. The page leaves a ready-made request with a placeholder; only the words are filled in here.
 */
public class ReplyReceiver extends BroadcastReceiver {
    static final String KEY_TEXT = "reply_text";
    static final String PLACEHOLDER = "__N_REPLY__";

    @Override
    public void onReceive(Context c, Intent intent) {
        Bundle in = RemoteInput.getResultsFromIntent(intent);
        CharSequence cs = in == null ? null : in.getCharSequence(KEY_TEXT);
        String text = cs == null ? "" : cs.toString().trim();
        if (text.isEmpty()) return;
        String tpl = AiService.prefs(c).getString("replyTemplate", "");
        if (tpl.isEmpty()) {
            AiService.notifyText(c, "ตอบจากการแจ้งเตือนไม่ได้", "เปิดแอปหนึ่งครั้งก่อน แล้วลองใหม่");
            return;
        }
        try {
            String quoted = JSONObject.quote(text);
            String inner = quoted.substring(1, quoted.length() - 1); // already escaped for a JSON string
            JSONObject job = new JSONObject(tpl.replace(PLACEHOLDER, inner));
            job.put("id", "n" + Long.toString(System.currentTimeMillis(), 36));
            job.put("kind", "chat");
            job.put("date", "chat");
            job.put("fromNotification", true);
            job.put("question", text);
            AiService.notifyText(c, "ส่งให้ AI แล้ว", text);
            AiService.start(c, job.toString());
        } catch (Exception e) {
            CrashLog.note(c, "ReplyReceiver: " + e);
        }
    }
}
