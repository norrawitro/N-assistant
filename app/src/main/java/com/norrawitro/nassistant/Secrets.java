package com.norrawitro.nassistant;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * API keys and tokens, encrypted with a key that never leaves the Android Keystore (AES-GCM).
 * Only the encrypted bytes are kept in this app's private preferences; they are not part of any backup file.
 */
final class Secrets {
    private static final String ALIAS = "nassistant_secrets_v1";
    private static final String PREFS = "secrets";

    private Secrets() {}

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return g.generateKey();
    }

    static synchronized boolean put(Context c, String name, String value) {
        try {
            if (value == null || value.isEmpty()) { prefs(c).edit().remove(name).apply(); return true; }
            Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
            ci.init(Cipher.ENCRYPT_MODE, key());
            byte[] iv = ci.getIV();
            byte[] ct = ci.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] all = new byte[iv.length + ct.length];
            System.arraycopy(iv, 0, all, 0, iv.length);
            System.arraycopy(ct, 0, all, iv.length, ct.length);
            prefs(c).edit().putString(name, iv.length + ":" + Base64.encodeToString(all, Base64.NO_WRAP)).apply();
            return true;
        } catch (Exception e) {
            CrashLog.note(c, "Secrets.put " + name + ": " + e);
            return false;
        }
    }

    static synchronized String get(Context c, String name) {
        String s = prefs(c).getString(name, null);
        if (s == null) return "";
        try {
            int colon = s.indexOf(':');
            int ivLen = Integer.parseInt(s.substring(0, colon));
            byte[] all = Base64.decode(s.substring(colon + 1), Base64.NO_WRAP);
            Cipher ci = Cipher.getInstance("AES/GCM/NoPadding");
            ci.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, ivLen));
            return new String(ci.doFinal(all, ivLen, all.length - ivLen), StandardCharsets.UTF_8);
        } catch (Exception e) {
            CrashLog.note(c, "Secrets.get " + name + ": " + e);
            return "";
        }
    }

    /** Names of the secrets that are set (never their values), for the "data on this phone" page. */
    static String names(Context c) {
        org.json.JSONArray a = new org.json.JSONArray();
        for (String k : prefs(c).getAll().keySet()) a.put(k);
        return a.toString();
    }

    static void clear(Context c) {
        prefs(c).edit().clear().apply();
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            if (ks.containsAlias(ALIAS)) ks.deleteEntry(ALIAS);
        } catch (Exception ignored) {}
    }
}
