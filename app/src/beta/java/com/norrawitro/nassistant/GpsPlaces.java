package com.norrawitro.nassistant;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Places named by N-assistant Test's own GPS (ported from GPS-Tracker's PlacesDb; reminders stay in N-assistant's
 * place rules). One shared helper for the whole app.
 */
final class GpsPlaces extends SQLiteOpenHelper {
    private static GpsPlaces shared;

    static synchronized GpsPlaces get(Context c) {
        if (shared == null) shared = new GpsPlaces(c.getApplicationContext());
        return shared;
    }

    static final class Place {
        final String name;
        final double lat, lng, radiusM, distanceM;
        Place(String name, double lat, double lng, double radiusM, double distanceM) {
            this.name = name; this.lat = lat; this.lng = lng; this.radiusM = radiusM; this.distanceM = distanceM;
        }
    }

    private GpsPlaces(Context c) { super(c, "gps_places.db", null, 1); }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE places (" +
                "id INTEGER PRIMARY KEY AUTOINCREMENT," +
                "name TEXT NOT NULL," +
                "lat REAL NOT NULL," +
                "lng REAL NOT NULL," +
                "radius_m REAL NOT NULL," +
                "first_saved TEXT NOT NULL," +
                "address TEXT," +      // from the coordinates; null = not looked up yet
                "source TEXT," +       // owner | auto | unknown
                "looked_up TEXT)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldV, int newV) {}

    /** Every place, newest first, for the places list. */
    JSONArray placesDetailed() throws Exception {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery(
                "SELECT id, name, lat, lng, radius_m, first_saved, address, source, looked_up FROM places ORDER BY id DESC", null)) {
            while (c.moveToNext()) {
                JSONObject o = new JSONObject();
                o.put("id", c.getLong(0));
                o.put("name", c.getString(1));
                o.put("lat", c.getDouble(2));
                o.put("lng", c.getDouble(3));
                o.put("radiusM", c.getDouble(4));
                o.put("firstSaved", c.getString(5));
                o.put("address", c.isNull(6) ? "" : c.getString(6));
                o.put("source", c.isNull(7) ? GpsNamer.SOURCE_OWNER : c.getString(7));
                o.put("lookedUp", c.isNull(8) ? "" : c.getString(8));
                out.put(o);
            }
        }
        return out;
    }

    /** Places still missing a name or an address, random order so one the geocoder never knows cannot block the rest. */
    JSONArray needLookup(int limit) throws Exception {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery(
                "SELECT id, lat, lng FROM places WHERE source='unknown' OR address IS NULL OR address='' ORDER BY RANDOM() LIMIT " + Math.max(1, limit), null)) {
            while (c.moveToNext()) {
                JSONObject o = new JSONObject();
                o.put("id", c.getLong(0));
                o.put("lat", c.getDouble(1));
                o.put("lng", c.getDouble(2));
                out.put(o);
            }
        }
        return out;
    }

    /** Saves a lookup: always the address; the name only when the place had none (never over the owner's name). */
    void setLookup(long id, GpsNamer.Result r, String at) {
        String source;
        try (Cursor c = getReadableDatabase().rawQuery("SELECT source FROM places WHERE id=?", new String[]{String.valueOf(id)})) {
            if (!c.moveToFirst()) return;
            source = c.isNull(0) ? GpsNamer.SOURCE_OWNER : c.getString(0);
        }
        ContentValues v = new ContentValues();
        v.put("address", r.address);
        v.put("looked_up", at);
        if (GpsNamer.SOURCE_UNKNOWN.equals(source)) {
            v.put("name", r.name);
            v.put("source", GpsNamer.SOURCE_AUTO);
        }
        getWritableDatabase().update("places", v, "id=?", new String[]{String.valueOf(id)});
    }

    boolean rename(long id, String newName) {
        ContentValues v = new ContentValues();
        v.put("name", newName);
        v.put("source", GpsNamer.SOURCE_OWNER);
        return getWritableDatabase().update("places", v, "id=?", new String[]{String.valueOf(id)}) > 0;
    }

    void delete(long id) {
        getWritableDatabase().delete("places", "id=?", new String[]{String.valueOf(id)});
    }

    void deleteAll() {
        getWritableDatabase().delete("places", null, null);
    }

    /** Names with at least one point, A-Z, for the place-reminder picker. */
    JSONArray placeNames() throws Exception {
        JSONArray out = new JSONArray();
        try (Cursor c = getReadableDatabase().rawQuery("SELECT DISTINCT name FROM places ORDER BY name", null)) {
            while (c.moveToNext()) out.put(c.getString(0));
        }
        return out;
    }

    void add(String name, double lat, double lng, double radiusM, String savedAt) {
        add(name, lat, lng, radiusM, savedAt, null, GpsNamer.SOURCE_OWNER, null);
    }

    void add(String name, double lat, double lng, double radiusM, String savedAt, String address, String source, String lookedUp) {
        ContentValues v = new ContentValues();
        v.put("name", name);
        v.put("lat", lat);
        v.put("lng", lng);
        v.put("radius_m", radiusM);
        v.put("first_saved", savedAt);
        v.put("address", address);
        v.put("source", source);
        v.put("looked_up", lookedUp);
        getWritableDatabase().insert("places", null, v);
    }

    int count() {
        try (Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM places", null)) {
            return c.moveToFirst() ? c.getInt(0) : 0;
        }
    }

    /** The closest place whose own radius contains the point, or null. */
    Place nearestWithin(double lat, double lng) {
        Place best = null;
        try (Cursor c = getReadableDatabase().rawQuery("SELECT name, lat, lng, radius_m FROM places", null)) {
            while (c.moveToNext()) {
                double d = distanceM(lat, lng, c.getDouble(1), c.getDouble(2));
                if (d <= c.getDouble(3) && (best == null || d < best.distanceM)) {
                    best = new Place(c.getString(0), c.getDouble(1), c.getDouble(2), c.getDouble(3), d);
                }
            }
        }
        return best;
    }

    /** The closest place at any distance, or null when none are saved. */
    Place nearest(double lat, double lng) {
        Place best = null;
        try (Cursor c = getReadableDatabase().rawQuery("SELECT name, lat, lng, radius_m FROM places", null)) {
            while (c.moveToNext()) {
                double d = distanceM(lat, lng, c.getDouble(1), c.getDouble(2));
                if (best == null || d < best.distanceM) best = new Place(c.getString(0), c.getDouble(1), c.getDouble(2), c.getDouble(3), d);
            }
        }
        return best;
    }

    /** Great-circle distance in metres (haversine). */
    static double distanceM(double lat1, double lng1, double lat2, double lng2) {
        double r = 6371008.8;
        double dLat = Math.toRadians(lat2 - lat1), dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
                + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * r * Math.asin(Math.min(1, Math.sqrt(a)));
    }
}
