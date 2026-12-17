package net.approximator.skinalyzer;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "LiveTracker",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        ),
        @Permission(
            alias = "notifications",
            strings = {
                Manifest.permission.POST_NOTIFICATIONS
            }
        )
    }
)
public class LiveTrackerPlugin extends Plugin {
    @Override
    public void load() {
        LiveTrackingService.setListener(new LiveTrackingService.Listener() {
            @Override
            public void onFixRecorded(JSONObject fixJson, int fixCount, boolean barometerActive) {
                JSObject ev = new JSObject();
                try {
                    ev.put("fix", JSObject.fromJSONObject(fixJson));
                    ev.put("fixCount", fixCount);
                    ev.put("barometerActive", barometerActive);
                    notifyListeners("fix", ev);
                } catch (JSONException ignored) {
                }
            }

            @Override
            public void onGpsStatus(float accuracyH, boolean hasLock, boolean providerEnabled) {
                JSObject ev = new JSObject();
                ev.put("accuracyH", Math.round(accuracyH * 10.0) / 10.0);
                ev.put("hasLock", hasLock);
                ev.put("providerEnabled", providerEnabled);
                notifyListeners("gpsStatus", ev);
            }

            @Override
            public void onStateChanged(JSONObject statusJson) {
                try {
                    notifyListeners("stateChange", JSObject.fromJSONObject(statusJson));
                } catch (JSONException ignored) {
                }
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        LiveTrackingService.setListener(null);
        super.handleOnDestroy();
    }

    private boolean hasFineLocation() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void checkTrackingPermissions(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("location", hasFineLocation() ? "granted" : getPermissionState("location").toString());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ret.put("notifications", getPermissionState("notifications").toString());
        } else {
            ret.put("notifications", "granted");
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void requestTrackingPermissions(PluginCall call) {
        if (!hasFineLocation()) {
            requestPermissionForAlias("location", call, "locationPermCallback");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notifPermCallback");
            return;
        }
        checkTrackingPermissions(call);
    }

    @PermissionCallback
    private void locationPermCallback(PluginCall call) {
        if (hasFineLocation()
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notifPermCallback");
            return;
        }
        checkTrackingPermissions(call);
    }

    @PermissionCallback
    private void notifPermCallback(PluginCall call) {
        checkTrackingPermissions(call);
    }

    @PluginMethod
    public void getBatteryOptimizationStatus(PluginCall call) {
        boolean ignoring = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            ignoring = pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        }
        JSObject ret = new JSObject();
        ret.put("ignoring", ignoring);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            } catch (Exception e) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(fallback);
                } catch (Exception ignored) {
                }
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (!hasFineLocation()) {
            call.reject("Fine location permission is required for live GPS tracking.");
            return;
        }
        Intent intent = new Intent(getContext(), LiveTrackingService.class);
        intent.setAction(LiveTrackingService.ACTION_START);
        intent.putExtra(LiveTrackingService.EXTRA_ACTIVITY, call.getString("activity", "ski"));
        intent.putExtra(LiveTrackingService.EXTRA_GEAR, call.getString("gear", ""));
        intent.putExtra(LiveTrackingService.EXTRA_UNITS, call.getString("units", "imperial"));
        ContextCompat.startForegroundService(getContext(), intent);

        JSObject ret = toJSObject(LiveTrackingService.getStatusSnapshot(getContext()));
        ret.put("active", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void pause(PluginCall call) {
        Intent intent = new Intent(getContext(), LiveTrackingService.class);
        intent.setAction(LiveTrackingService.ACTION_PAUSE);
        getContext().startService(intent);
        call.resolve(toJSObject(LiveTrackingService.getStatusSnapshot(getContext())));
    }

    @PluginMethod
    public void resume(PluginCall call) {
        Intent intent = new Intent(getContext(), LiveTrackingService.class);
        intent.setAction(LiveTrackingService.ACTION_RESUME);
        getContext().startService(intent);
        call.resolve(toJSObject(LiveTrackingService.getStatusSnapshot(getContext())));
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent intent = new Intent(getContext(), LiveTrackingService.class);
        intent.setAction(LiveTrackingService.ACTION_STOP);
        try {
            getContext().startService(intent);
        } catch (Exception ignored) {
        }
        JSObject ret = toJSObject(LiveTrackingService.getStatusSnapshot(getContext()));
        ret.put("active", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(toJSObject(LiveTrackingService.getStatusSnapshot(getContext())));
    }

    @PluginMethod
    public void getFixes(PluginCall call) {
        int sinceIndex = call.getInt("sinceIndex", 0);
        List<JSONObject> fixes = LiveTrackingService.readStoredFixes(getContext(), Math.max(0, sinceIndex));
        JSArray arr = new JSArray();
        for (JSONObject f : fixes) {
            arr.put(f);
        }
        JSObject ret = new JSObject();
        ret.put("fixes", arr);
        ret.put("totalCount", Math.max(0, sinceIndex) + fixes.size());
        call.resolve(ret);
    }

    @PluginMethod
    public void updateNotification(PluginCall call) {
        Intent intent = new Intent(getContext(), LiveTrackingService.class);
        intent.setAction(LiveTrackingService.ACTION_UPDATE_NOTIFICATION);
        intent.putExtra(LiveTrackingService.EXTRA_NOTIF_TITLE, call.getString("title", "Skinalyzer · Recording"));
        intent.putExtra(LiveTrackingService.EXTRA_NOTIF_TEXT, call.getString("text", ""));
        try {
            getContext().startService(intent);
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    @PluginMethod
    public void clearSession(PluginCall call) {
        LiveTrackingService.clearStoredSession(getContext());
        call.resolve();
    }

    private static JSObject toJSObject(JSONObject json) {
        try {
            return JSObject.fromJSONObject(json);
        } catch (JSONException e) {
            return new JSObject();
        }
    }
}
