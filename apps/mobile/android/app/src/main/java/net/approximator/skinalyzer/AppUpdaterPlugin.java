package net.approximator.skinalyzer;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.WebView;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    public static final String PREFS_NAME = "SkinalyzerUpdaterPrefs";
    public static final String KEY_OTA_BUILD = "otaBuild";
    public static final String KEY_OTA_APK_VERSION = "otaApkVersion";
    public static final String KEY_OTA_PENDING_BOOTS = "otaPendingBoots";

    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 60_000;
    private static final int MAX_REDIRECTS = 6;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private int getCurrentEffectiveBuild() {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
        int otaBuild = prefs.getInt(KEY_OTA_BUILD, 0);
        return Math.max(BuildConfig.VERSION_CODE, otaBuild);
    }

    @PluginMethod
    public void getInstalledInfo(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
        int otaBuild = prefs.getInt(KEY_OTA_BUILD, 0);
        JSObject ret = new JSObject();
        ret.put("apkVersionCode", BuildConfig.VERSION_CODE);
        ret.put("otaBuild", otaBuild);
        ret.put("build", Math.max(BuildConfig.VERSION_CODE, otaBuild));
        ret.put("nativeVersion", BuildConfig.NATIVE_VERSION);
        ret.put("isOta", otaBuild > BuildConfig.VERSION_CODE);
        call.resolve(ret);
    }

    @PluginMethod
    public void notifyAppReady(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
        prefs.edit().putInt(KEY_OTA_PENDING_BOOTS, 0).apply();
        call.resolve();
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        String manifestUrl = call.getString("manifestUrl");
        if (manifestUrl == null || manifestUrl.trim().isEmpty()) {
            call.reject("manifestUrl is required");
            return;
        }
        executor.execute(() -> {
            try {
                String bustUrl = manifestUrl + (manifestUrl.contains("?") ? "&" : "?") + "t=" + System.currentTimeMillis();
                byte[] body = downloadBytes(bustUrl, null);
                String jsonStr = new String(body, StandardCharsets.UTF_8);
                JSONObject manifest = new JSONObject(jsonStr);

                int latestBuild = manifest.optInt("build", 0);
                int latestNative = manifest.optInt("nativeVersion", 1);
                int currentBuild = getCurrentEffectiveBuild();
                int currentNative = BuildConfig.NATIVE_VERSION;

                boolean available = latestBuild > currentBuild || latestNative > currentNative;
                String bundleUrl = manifest.optString("bundleUrl", "");
                String apkUrl = manifest.optString("apkUrl", "");

                String mode = (latestNative > currentNative || bundleUrl.isEmpty()) ? "apk" : "ota";

                JSObject ret = new JSObject();
                ret.put("available", available);
                ret.put("mode", mode);
                ret.put("currentBuild", currentBuild);
                ret.put("latestBuild", latestBuild);
                ret.put("currentNativeVersion", currentNative);
                ret.put("latestNativeVersion", latestNative);
                ret.put("notes", manifest.optString("notes", ""));
                ret.put("commit", manifest.optString("commit", ""));
                ret.put("bundleUrl", bundleUrl);
                ret.put("apkUrl", apkUrl);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Update check failed: " + e.getMessage());
            }
        });
    }

    @PluginMethod
    public void applyOtaUpdate(PluginCall call) {
        String url = call.getString("url");
        Integer buildNum = call.getInt("build", 0);
        if (url == null || url.trim().isEmpty() || buildNum == null || buildNum <= 0) {
            call.reject("url and build are required");
            return;
        }
        executor.execute(() -> {
            File zipFile = null;
            try {
                emitProgress("downloading", 0);
                File updatesCache = new File(getContext().getCacheDir(), "updates");
                if (!updatesCache.exists()) updatesCache.mkdirs();
                zipFile = new File(updatesCache, "bundle_" + buildNum + ".zip");

                downloadToFile(url, zipFile, pct -> emitProgress("downloading", pct));

                emitProgress("extracting", 10);
                File otaRoot = new File(getContext().getFilesDir(), "ota");
                File targetDir = new File(otaRoot, "build_" + buildNum);
                deleteRecursive(targetDir);
                if (!targetDir.mkdirs()) {
                    throw new IOException("Could not create OTA directory");
                }

                unzipSafely(zipFile, targetDir);
                emitProgress("extracting", 100);

                File indexFile = new File(targetDir, "index.html");
                if (!indexFile.exists()) {
                    deleteRecursive(targetDir);
                    throw new IOException("Downloaded bundle is missing index.html");
                }

                SharedPreferences webPrefs = getContext()
                    .getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);
                webPrefs.edit().putString(WebView.CAP_SERVER_PATH, targetDir.getAbsolutePath()).commit();

                SharedPreferences updaterPrefs = getContext()
                    .getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
                updaterPrefs.edit()
                    .putInt(KEY_OTA_BUILD, buildNum)
                    .putInt(KEY_OTA_APK_VERSION, BuildConfig.VERSION_CODE)
                    .putInt(KEY_OTA_PENDING_BOOTS, 1)
                    .commit();

                if (otaRoot.exists()) {
                    File[] children = otaRoot.listFiles();
                    if (children != null) {
                        for (File child : children) {
                            if (!child.getName().equals(targetDir.getName())) {
                                deleteRecursive(child);
                            }
                        }
                    }
                }

                emitProgress("installing", 100);
                final String newPath = targetDir.getAbsolutePath();
                call.resolve();
                getActivity().runOnUiThread(() -> {
                    getBridge().getWebView().clearCache(true);
                    getBridge().setServerBasePath(newPath);
                });
            } catch (Exception e) {
                call.reject("OTA update failed: " + e.getMessage());
            } finally {
                if (zipFile != null && zipFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    zipFile.delete();
                }
            }
        });
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.trim().isEmpty()) {
            call.reject("url is required");
            return;
        }
        executor.execute(() -> {
            try {
                Context ctx = getContext();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
                    Intent permIntent = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + ctx.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(permIntent);
                    call.reject("Enable 'Allow from this source' for Skinalyzer, then tap Update again.");
                    return;
                }

                emitProgress("downloading", 0);
                File updatesDir = new File(ctx.getCacheDir(), "updates");
                if (!updatesDir.exists()) updatesDir.mkdirs();
                File apkFile = new File(updatesDir, "skinalyzer.apk");
                if (apkFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    apkFile.delete();
                }

                downloadToFile(url, apkFile, pct -> emitProgress("downloading", pct));
                emitProgress("installing", 100);

                Uri contentUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(contentUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);
                call.resolve();
            } catch (Exception e) {
                call.reject("APK update failed: " + e.getMessage());
            }
        });
    }

    private void emitProgress(String stage, int percent) {
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("percent", percent);
        notifyListeners("updateProgress", data);
    }

    private interface ProgressCallback {
        void onPercent(int percent);
    }

    private HttpURLConnection openFollowingRedirects(String urlStr) throws IOException {
        String current = urlStr;
        for (int i = 0; i < MAX_REDIRECTS; i++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
            conn.setReadTimeout(READ_TIMEOUT_MS);
            conn.setRequestProperty("Cache-Control", "no-cache");
            conn.setRequestProperty("User-Agent", "Skinalyzer-Android");
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                || code == HttpURLConnection.HTTP_MOVED_TEMP
                || code == HttpURLConnection.HTTP_SEE_OTHER
                || code == 307
                || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) throw new IOException("Redirect without Location header");
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("HTTP " + code);
            }
            return conn;
        }
        throw new IOException("Too many redirects");
    }

    private byte[] downloadBytes(String urlStr, ProgressCallback cb) throws IOException {
        HttpURLConnection conn = openFollowingRedirects(urlStr);
        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            long total = conn.getContentLengthLong();
            byte[] buf = new byte[16_384];
            long read = 0;
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                read += n;
                if (cb != null && total > 0) {
                    cb.onPercent((int) Math.min(100, (read * 100L) / total));
                }
            }
            return out.toByteArray();
        } finally {
            conn.disconnect();
        }
    }

    private void downloadToFile(String urlStr, File dest, ProgressCallback cb) throws IOException {
        HttpURLConnection conn = openFollowingRedirects(urlStr);
        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             FileOutputStream out = new FileOutputStream(dest)) {
            long total = conn.getContentLengthLong();
            byte[] buf = new byte[32_768];
            long read = 0;
            int lastPct = -1;
            int n;
            while ((n = in.read(buf)) != -1) {
                out.write(buf, 0, n);
                read += n;
                if (cb != null && total > 0) {
                    int pct = (int) Math.min(100, (read * 100L) / total);
                    if (pct != lastPct) {
                        lastPct = pct;
                        cb.onPercent(pct);
                    }
                }
            }
            if (cb != null) cb.onPercent(100);
        } finally {
            conn.disconnect();
        }
    }

    private void unzipSafely(File zipFile, File targetDir) throws IOException {
        String canonicalDest = targetDir.getCanonicalPath() + File.separator;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buf = new byte[16_384];
            while ((entry = zis.getNextEntry()) != null) {
                File outFile = new File(targetDir, entry.getName());
                String canonicalOut = outFile.getCanonicalPath();
                if (!canonicalOut.startsWith(canonicalDest)) {
                    throw new IOException("Blocked zip path traversal: " + entry.getName());
                }
                if (entry.isDirectory()) {
                    if (!outFile.exists() && !outFile.mkdirs()) {
                        throw new IOException("Could not create dir: " + outFile);
                    }
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists() && !parent.mkdirs()) {
                        throw new IOException("Could not create parent dir: " + parent);
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int len;
                        while ((len = zis.read(buf)) > 0) {
                            fos.write(buf, 0, len);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private void deleteRecursive(File f) {
        if (f == null || !f.exists()) return;
        if (f.isDirectory()) {
            File[] children = f.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursive(child);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }
}
