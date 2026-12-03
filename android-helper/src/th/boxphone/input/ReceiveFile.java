package th.boxphone.input;

import android.app.Instrumentation;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Receive the STF temporary blob and publish the download only after SHA-256 verification. */
public final class ReceiveFile extends Instrumentation {
    private Bundle args;
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        args = arguments;
        start();
    }
    private String decode(String key) {
        return new String(Base64.decode(args.getString(key), Base64.DEFAULT), StandardCharsets.UTF_8);
    }
    @Override public void onStart() {
        Bundle result = new Bundle();
        Uri pending = null;
        HttpURLConnection connection = null;
        ContentResolver resolver = getTargetContext().getContentResolver();
        try {
            String name = decode("name");
            String hash = args.getString("sha");
            long expected = Long.parseLong(args.getString("size"));
            URL url = new URL(decode("url"));
            if (Build.VERSION.SDK_INT < 29 || expected < 0 || expected > 32L * 1024 * 1024 ||
                    !hash.matches("[0-9a-f]{64}") || name.isEmpty() || name.equals(".") || name.equals("..") ||
                    name.contains("/") || name.contains("\\") || name.length() > 160 ||
                    name.chars().anyMatch(ch -> ch < 32) || !url.getPath().startsWith("/s/blob/") ||
                    url.getUserInfo() != null || url.getQuery() != null) throw new IllegalArgumentException();
            if (!url.getProtocol().equals("https")) {
                if (!url.getProtocol().equals("http") || !url.getHost().equals("127.0.0.1") ||
                        !(Build.HARDWARE.contains("goldfish") || Build.HARDWARE.contains("ranchu"))) throw new IllegalArgumentException();
                url = new URL("http", "10.0.2.2", url.getPort(), url.getPath());
            }
            connection = (HttpURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(15000);
            if (connection.getResponseCode() != 200) throw new java.io.IOException();
            ContentValues values = new ContentValues();
            values.put(MediaStore.Downloads.DISPLAY_NAME, name);
            values.put(MediaStore.Downloads.IS_PENDING, 1);
            pending = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (pending == null) throw new java.io.IOException();
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long size = 0;
            try (InputStream in = connection.getInputStream(); OutputStream out = resolver.openOutputStream(pending)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) != -1) {
                    size += n;
                    if (size > expected) throw new java.io.IOException();
                    out.write(buf, 0, n);
                    digest.update(buf, 0, n);
                }
            }
            StringBuilder actual = new StringBuilder();
            for (byte b : digest.digest()) actual.append(String.format(java.util.Locale.ROOT, "%02x", b & 255));
            if (size != expected || !hash.contentEquals(actual)) throw new java.io.IOException();
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            if (resolver.update(pending, values, null, null) != 1) throw new java.io.IOException();
            pending = null;
            result.putString("boxResult", hash);
        } catch (Exception ex) {
            result.putString("boxResult", "failed");
        } finally {
            if (connection != null) connection.disconnect();
            if (pending != null) resolver.delete(pending, null, null);
        }
        finish(0, result);
    }
}
