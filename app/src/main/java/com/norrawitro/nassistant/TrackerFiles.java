package com.norrawitro.nassistant;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Reads the plain files GPS-Tracker keeps in Documents/GPS-Track, through the folder the owner picked once
 * (Android 11+ lets an app read another app's files only that way):
 *   share/now.json      where the phone is now
 *   share/places.csv    saved places
 *   YYYY/MM/DD/YYYY-MM-DD-track.csv   today's route
 * Read only. Nothing is written there and nothing leaves the phone.
 */
final class TrackerFiles {
    private static final String PREFS = "tracker_files";

    private TrackerFiles() {}

    /** The picked folder, or null when none was picked or the permission was taken back. */
    static Uri tree(Context c) {
        String s = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("tree", null);
        if (s == null) return null;
        Uri u = Uri.parse(s);
        for (UriPermission p : c.getContentResolver().getPersistedUriPermissions()) {
            if (p.getUri().equals(u) && p.isReadPermission()) return u;
        }
        return null;
    }

    static void save(Context c, Uri tree) {
        c.getContentResolver().takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("tree", tree.toString()).apply();
    }

    static void forget(Context c) {
        Uri u = tree(c);
        if (u != null) try { c.getContentResolver().releasePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION); } catch (Exception ignored) {}
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove("tree").apply();
    }

    /** Opens the folder picker at Documents/GPS-Track when the system allows a starting point. */
    static Intent pickIntent() {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        try {
            Uri start = DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:Documents/GPS-Track");
            i.putExtra(DocumentsContract.EXTRA_INITIAL_URI, start);
        } catch (Exception ignored) {}
        return i;
    }

    private static final class Doc {
        final String id, name, mime; final long modified;
        Doc(String id, String name, String mime, long modified) { this.id = id; this.name = name; this.mime = mime; this.modified = modified; }
        boolean dir() { return DocumentsContract.Document.MIME_TYPE_DIR.equals(mime); }
    }

    private static List<Doc> children(ContentResolver cr, Uri tree, String parentId) {
        List<Doc> out = new ArrayList<>();
        Uri kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
        String[] proj = {DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE, DocumentsContract.Document.COLUMN_LAST_MODIFIED};
        try (Cursor cur = cr.query(kids, proj, null, null, null)) {
            while (cur != null && cur.moveToNext()) {
                out.add(new Doc(cur.getString(0), cur.getString(1), cur.getString(2), cur.isNull(3) ? 0 : cur.getLong(3)));
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static Doc child(List<Doc> list, String name, boolean dir) {
        for (Doc d : list) if (d.dir() == dir && name.equals(d.name)) return d;
        return null;
    }

    /** The newest file whose name is stem + ext or stem + " (n)" + ext (Android's name for a same-named file). */
    private static Doc newest(List<Doc> list, String stem, String ext) {
        Doc best = null;
        for (Doc d : list) {
            if (d.dir() || d.name == null || !d.name.startsWith(stem) || !d.name.endsWith(ext)) continue;
            if (best == null || d.modified > best.modified) best = d;
        }
        return best;
    }

    private static String text(ContentResolver cr, Uri tree, Doc d) throws Exception {
        try (InputStream in = cr.openInputStream(DocumentsContract.buildDocumentUriUsingTree(tree, d.id))) {
            if (in == null) throw new Exception("open");
            BufferedReader br = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
            StringBuilder b = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) b.append(line).append('\n');
            String s = b.toString();
            return s.startsWith("﻿") ? s.substring(1) : s;
        }
    }

    static List<String> cells(String line) {
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean q = false;
        for (int i = 0; i < line.length(); i++) {
            char ch = line.charAt(i);
            if (q) {
                if (ch == '"' && i + 1 < line.length() && line.charAt(i + 1) == '"') { cur.append('"'); i++; }
                else if (ch == '"') q = false;
                else cur.append(ch);
            } else if (ch == '"') q = true;
            else if (ch == ',') { out.add(cur.toString()); cur.setLength(0); }
            else cur.append(ch);
        }
        out.add(cur.toString());
        return out;
    }

    /**
     * {folder: bool, ok: bool, error, now: {at, recording, lat, lng, place, places}|null,
     *  places: [{name, lat, lng, radius, address}], today: {rows, km, last: {time, place, lat, lng}}|null}
     */
    static JSONObject read(Context c) {
        JSONObject out = new JSONObject();
        try {
            Uri tree = tree(c);
            out.put("folder", tree != null);
            if (tree == null) { out.put("ok", false); out.put("error", "nofolder"); return out; }
            ContentResolver cr = c.getContentResolver();
            String rootId = DocumentsContract.getTreeDocumentId(tree);
            List<Doc> root = children(cr, tree, rootId);
            // The owner may have picked Documents instead of Documents/GPS-Track.
            if (child(root, "share", true) == null && child(root, "GPS-Track", true) != null) {
                rootId = child(root, "GPS-Track", true).id;
                root = children(cr, tree, rootId);
            }
            Doc share = child(root, "share", true);
            List<Doc> shared = share == null ? new ArrayList<>() : children(cr, tree, share.id);

            Doc now = newest(shared, "now", ".json");
            if (now != null) {
                try { out.put("now", new JSONObject(text(cr, tree, now))); } catch (Exception ignored) {}
            }
            JSONArray places = new JSONArray();
            Doc pl = newest(shared, "places", ".csv");
            if (pl != null) {
                String[] lines = text(cr, tree, pl).split("\n");
                for (int i = 1; i < lines.length; i++) {
                    List<String> v = cells(lines[i].replace("\r", ""));
                    if (v.size() < 4 || v.get(0).trim().isEmpty()) continue;
                    JSONObject o = new JSONObject();
                    o.put("name", v.get(0));
                    o.put("lat", parse(v.get(1)));
                    o.put("lng", parse(v.get(2)));
                    o.put("radius", parse(v.get(3)));
                    o.put("address", v.size() > 4 ? v.get(4) : "");
                    places.put(o);
                }
            }
            out.put("places", places);
            out.put("today", today(cr, tree, root));
            boolean any = now != null || pl != null || out.opt("today") != null;
            out.put("ok", any);
            if (!any) out.put("error", share == null ? "noshare" : "empty");
        } catch (Exception e) {
            try { out.put("ok", false); out.put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) {}
        }
        return out;
    }

    private static double parse(String s) {
        try { return Double.parseDouble(s.trim()); } catch (Exception e) { return 0; }
    }

    /** Today's route file: how many rows, the day's total and the last row. */
    private static Object today(ContentResolver cr, Uri tree, List<Doc> root) throws Exception {
        Date d = new Date();
        String[] parts = new SimpleDateFormat("yyyy/MM/dd", Locale.US).format(d).split("/");
        List<Doc> level = root;
        for (String part : parts) {
            Doc next = child(level, part, true);
            if (next == null) return JSONObject.NULL;
            level = children(cr, tree, next.id);
        }
        Doc f = null;
        String stem = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(d) + "-track";
        for (Doc x : level) {
            if (!x.dir() && x.name != null && x.name.startsWith(stem) && x.name.endsWith(".csv") && (f == null || x.modified > f.modified)) f = x;
        }
        if (f == null) return JSONObject.NULL;
        String[] lines = text(cr, tree, f).split("\n");
        int rows = 0;
        List<String> last = null;
        for (String l : lines) {
            String line = l.replace("\r", "");
            if (line.trim().isEmpty() || line.startsWith("วันเวลา")) continue;
            rows++;
            last = cells(line);
        }
        JSONObject o = new JSONObject();
        o.put("rows", rows);
        o.put("file", f.name);
        if (last != null) {
            JSONObject l = new JSONObject();
            l.put("time", last.get(0));
            l.put("lat", last.size() > 1 ? parse(last.get(1)) : 0);
            l.put("lng", last.size() > 2 ? parse(last.get(2)) : 0);
            l.put("place", last.size() > 3 ? last.get(3) : "");
            o.put("last", l);
            o.put("km", last.size() > 8 ? parse(last.get(8)) : 0);
        }
        return o;
    }
}
