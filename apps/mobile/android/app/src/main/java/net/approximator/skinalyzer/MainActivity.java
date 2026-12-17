package net.approximator.skinalyzer;

import android.app.Activity;
import android.content.SharedPreferences;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.plugin.WebView;
import java.io.File;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        sanitizeOtaBeforeBridgeInit();
        registerPlugin(AppUpdaterPlugin.class);
        registerPlugin(LiveTrackerPlugin.class);
        super.onCreate(savedInstanceState);
    }

    private void sanitizeOtaBeforeBridgeInit() {
        SharedPreferences updaterPrefs = getSharedPreferences(AppUpdaterPlugin.PREFS_NAME, Activity.MODE_PRIVATE);
        SharedPreferences webPrefs = getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Activity.MODE_PRIVATE);

        int apkVersionCode = BuildConfig.VERSION_CODE;
        int otaBaseApkVersion = updaterPrefs.getInt(AppUpdaterPlugin.KEY_OTA_APK_VERSION, 0);
        int otaBuild = updaterPrefs.getInt(AppUpdaterPlugin.KEY_OTA_BUILD, 0);
        int pendingBoots = updaterPrefs.getInt(AppUpdaterPlugin.KEY_OTA_PENDING_BOOTS, 0);
        String activePath = webPrefs.getString(WebView.CAP_SERVER_PATH, null);

        boolean shouldClear = false;
        if (otaBuild > 0 && apkVersionCode > otaBaseApkVersion && apkVersionCode >= otaBuild) {
            shouldClear = true;
        }
        if (activePath != null && !activePath.isEmpty()) {
            File index = new File(activePath, "index.html");
            if (!index.exists()) {
                shouldClear = true;
            }
        }
        if (pendingBoots >= 2) {
            shouldClear = true;
        }

        if (shouldClear) {
            webPrefs.edit().remove(WebView.CAP_SERVER_PATH).apply();
            updaterPrefs.edit()
                .remove(AppUpdaterPlugin.KEY_OTA_BUILD)
                .remove(AppUpdaterPlugin.KEY_OTA_APK_VERSION)
                .putInt(AppUpdaterPlugin.KEY_OTA_PENDING_BOOTS, 0)
                .apply();
        } else if (pendingBoots > 0) {
            updaterPrefs.edit().putInt(AppUpdaterPlugin.KEY_OTA_PENDING_BOOTS, pendingBoots + 1).apply();
        }
    }
}
