package com.norrawitro.nassistant;

import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;

/** Prod has no GPS of its own (no location permission): place data comes from GPS-Tracker. See the beta's LocalGps. */
final class LocalGps {
    private LocalGps() {}

    static boolean available() { return false; }
    static boolean recording(Context c) { return false; }
    static boolean hasPermission(Context c) { return false; }
    static boolean hasBackground(Context c) { return false; }
    static String state(Context c) { return "{\"available\":false}"; }
    static void start(Context c) {}
    static void stop(Context c) {}
    static void settings(Context c, String json) {}
    static void speed(Context c, boolean on, int kmh) {}
    static void nameHere(Context c, String name) {}
    static void answer(Context c, String name) {}
    static String places(Context c) { return "[]"; }
    static JSONArray placeNames(Context c) { return null; }
    static void rename(Context c, long id, String name) {}
    static void delete(Context c, long id) {}
    static void lookupMissing(Context c) {}
    static String files(Context c) { return "[]"; }
    static String readFile(Context c, String ids) { return "[]"; }
    static Intent shareIntent(Context c, long id) { return null; }
    static void onBoot(Context c) {}
    static void forget(Context c) {}
    static void push(Context c) {}
}
