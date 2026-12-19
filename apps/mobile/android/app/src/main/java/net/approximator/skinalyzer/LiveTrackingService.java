package net.approximator.skinalyzer;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.location.OnNmeaMessageListener;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONObject;

/**
 * Android Foreground Service for reliable 1 Hz ski/snowboard GPS recording.
 * Persists every fix immediately to an append-only JSONL file in app-private storage
 * so tracking survives screen-off Doze mode and WebView eviction.
 */
public class LiveTrackingService extends Service implements LocationListener, SensorEventListener {
    public static final String ACTION_START = "net.approximator.skinalyzer.action.START_TRACKING";
    public static final String ACTION_PAUSE = "net.approximator.skinalyzer.action.PAUSE_TRACKING";
    public static final String ACTION_RESUME = "net.approximator.skinalyzer.action.RESUME_TRACKING";
    public static final String ACTION_STOP = "net.approximator.skinalyzer.action.STOP_TRACKING";
    public static final String ACTION_UPDATE_NOTIFICATION = "net.approximator.skinalyzer.action.UPDATE_NOTIFICATION";

    public static final String EXTRA_ACTIVITY = "activity";
    public static final String EXTRA_GEAR = "gear";
    public static final String EXTRA_UNITS = "units";
    public static final String EXTRA_NOTIF_TITLE = "notifTitle";
    public static final String EXTRA_NOTIF_TEXT = "notifText";

    private static final String CHANNEL_ID = "skinalyzer_live_tracking";
    private static final int NOTIFICATION_ID = 4107;
    private static final String TRACK_FILE_NAME = "live-track-active.jsonl";
    private static final String META_FILE_NAME = "live-track-meta.json";
    private static final float MAX_GPS_ACCURACY_M = 65f;
    private static final float MAX_FALLBACK_ACCURACY_M = 100f;
    private static final long GPS_PRIORITY_WINDOW_MS = 5000L;
    private static final long WAKE_LOCK_TIMEOUT_MS = 16L * 60L * 60L * 1000L; // 16 hours

    public interface Listener {
        void onFixRecorded(JSONObject fixJson, int fixCount, boolean barometerActive);
        void onGpsStatus(float accuracyH, boolean hasLock, boolean providerEnabled);
        void onStateChanged(JSONObject statusJson);
    }

    private static final Object FILE_LOCK = new Object();
    private static volatile Listener activeListener;
    private static volatile LiveTrackingService instance;

    private LocationManager locationManager;
    private SensorManager sensorManager;
    private Sensor pressureSensor;
    private PowerManager.WakeLock wakeLock;

    private boolean isRecording = false;
    private boolean isPaused = false;
    private long startedAtMs = 0L;
    private long pausedDurationMs = 0L;
    private long pauseStartedAtMs = 0L;
    private String activityType = "ski";
    private String gear = "";
    private String units = "imperial";
    private int fixCount = 0;

    private JSONObject lastFixJson = null;
    private float lastAccuracyM = -1f;
    private boolean providerEnabled = true;
    private long lastGpsFixMs = 0L;
    private long lastFallbackFixMs = 0L;
    private double maxSpeedMs = 0.0;
    private double lastRecordedAltM = 0.0;
    private boolean hasRecordedAlt = false;

    private boolean barometerActive = false;
    private double latestBaroAltM = Double.NaN;
    private double smoothedBaroAltM = Double.NaN;
    private long lastBaroEventMs = 0L;
    private boolean baroCalibrated = false;
    private double baroOffsetM = 0.0;

    // NMEA $..GGA geoid undulation (WGS84 -> MSL) + velocity-aware alpha-beta GPS altitude filter
    private Object nmeaListener = null;
    private volatile double geoidSeparationM = Double.NaN;
    private boolean geoidApplied = false;
    private boolean altFilterInit = false;
    private double filteredAltM = 0.0;
    private double filteredVertVelMs = 0.0;
    private long lastAltFilterTimeMs = 0L;

    private long lastNotifUpdateMs = 0L;
    private String customNotifTitle = null;
    private String customNotifText = null;
    private long customNotifTimestampMs = 0L;

    public static void setListener(Listener listener) {
        activeListener = listener;
    }

    public static File getTrackFile(Context context) {
        return new File(context.getFilesDir(), TRACK_FILE_NAME);
    }

    public static File getMetaFile(Context context) {
        return new File(context.getFilesDir(), META_FILE_NAME);
    }

    public static JSONObject getStatusSnapshot(Context context) {
        LiveTrackingService svc = instance;
        if (svc != null) {
            return svc.buildStatusJson();
        }
        return readPersistedStatus(context);
    }

    public static List<JSONObject> readStoredFixes(Context context, int sinceIndex) {
        List<JSONObject> out = new ArrayList<>();
        synchronized (FILE_LOCK) {
            File file = getTrackFile(context);
            if (!file.exists()) return out;
            try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
                String line;
                int idx = 0;
                while ((line = br.readLine()) != null) {
                    if (line.isEmpty()) continue;
                    if (idx >= sinceIndex) {
                        try {
                            out.add(new JSONObject(line));
                        } catch (Exception ignored) {
                            // Ignore any partial line after an unclean power loss.
                        }
                    }
                    idx++;
                }
            } catch (IOException ignored) {
                // Return whatever was readable.
            }
        }
        return out;
    }

    public static void clearStoredSession(Context context) {
        synchronized (FILE_LOCK) {
            File trackFile = getTrackFile(context);
            if (trackFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                trackFile.delete();
            }
            File metaFile = getMetaFile(context);
            if (metaFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                metaFile.delete();
            }
        }
        LiveTrackingService svc = instance;
        if (svc != null && !svc.isRecording) {
            svc.fixCount = 0;
            svc.lastFixJson = null;
            svc.startedAtMs = 0L;
            svc.pausedDurationMs = 0L;
            svc.pauseStartedAtMs = 0L;
            svc.maxSpeedMs = 0.0;
            svc.hasRecordedAlt = false;
            svc.baroCalibrated = false;
            svc.smoothedBaroAltM = Double.NaN;
            svc.latestBaroAltM = Double.NaN;
            svc.lastBaroEventMs = 0L;
            svc.altFilterInit = false;
            svc.filteredAltM = 0.0;
            svc.filteredVertVelMs = 0.0;
            svc.lastAltFilterTimeMs = 0L;
            svc.geoidApplied = false;
        }
    }

    private static JSONObject readPersistedStatus(Context context) {
        JSONObject ret = new JSONObject();
        synchronized (FILE_LOCK) {
            File metaFile = getMetaFile(context);
            File trackFile = getTrackFile(context);
            int count = countLines(trackFile);
            JSONObject lastFix = readLastFix(trackFile);
            boolean active = false;
            boolean paused = false;
            long startedAt = 0L;
            long pausedMs = 0L;
            String act = "ski";
            String g = "";
            String u = "imperial";

            if (metaFile.exists()) {
                try (BufferedReader br = new BufferedReader(
                        new InputStreamReader(new FileInputStream(metaFile), StandardCharsets.UTF_8))) {
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = br.readLine()) != null) sb.append(line);
                    JSONObject meta = new JSONObject(sb.toString());
                    active = meta.optBoolean("active", false);
                    paused = meta.optBoolean("paused", false);
                    startedAt = meta.optLong("startedAt", 0L);
                    pausedMs = meta.optLong("pausedDurationMs", 0L);
                    act = meta.optString("activity", "ski");
                    g = meta.optString("gear", "");
                    u = meta.optString("units", "imperial");
                } catch (Exception ignored) {
                }
            }

            try {
                ret.put("active", active);
                ret.put("paused", paused);
                ret.put("startedAt", startedAt);
                ret.put("pausedDurationMs", pausedMs);
                ret.put("activity", act);
                ret.put("gear", g);
                ret.put("units", u);
                ret.put("fixCount", count);
                ret.put("barometerActive", false);
                ret.put("hasUnfinishedTrack", count > 0 || active);
                if (lastFix != null) {
                    ret.put("lastFix", lastFix);
                }
            } catch (Exception ignored) {
            }
        }
        return ret;
    }

    private static int countLines(File file) {
        if (!file.exists()) return 0;
        int count = 0;
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (!line.isEmpty()) count++;
            }
        } catch (IOException ignored) {
        }
        return count;
    }

    private static JSONObject readLastFix(File file) {
        if (!file.exists()) return null;
        String last = null;
        try (BufferedReader br = new BufferedReader(
                new InputStreamReader(new FileInputStream(file), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (!line.isEmpty()) last = line;
            }
        } catch (IOException ignored) {
        }
        if (last == null) return null;
        try {
            return new JSONObject(last);
        } catch (Exception ignored) {
            return null;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        sensorManager = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        if (sensorManager != null) {
            pressureSensor = sensorManager.getDefaultSensor(Sensor.TYPE_PRESSURE);
        }
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        if (action == null) {
            // System restarted the sticky service after killing it: resume if meta says active.
            JSONObject persisted = readPersistedStatus(this);
            if (persisted.optBoolean("active", false)) {
                restoreFromMeta(persisted);
                startForegroundWithNotification();
                acquireWakeLock();
                startSensors();
                notifyStateChanged();
                return START_STICKY;
            }
            stopSelf();
            return START_NOT_STICKY;
        }

        switch (action) {
            case ACTION_START:
                handleStart(intent);
                return START_STICKY;
            case ACTION_PAUSE:
                handlePause();
                return START_STICKY;
            case ACTION_RESUME:
                handleResume();
                return START_STICKY;
            case ACTION_UPDATE_NOTIFICATION:
                handleUpdateNotification(intent);
                return START_STICKY;
            case ACTION_STOP:
                handleStop();
                return START_NOT_STICKY;
            default:
                return START_NOT_STICKY;
        }
    }

    private void restoreFromMeta(JSONObject persisted) {
        isRecording = true;
        isPaused = persisted.optBoolean("paused", false);
        startedAtMs = persisted.optLong("startedAt", System.currentTimeMillis());
        pausedDurationMs = persisted.optLong("pausedDurationMs", 0L);
        activityType = persisted.optString("activity", "ski");
        gear = persisted.optString("gear", "");
        units = persisted.optString("units", "imperial");
        fixCount = persisted.optInt("fixCount", 0);
        lastFixJson = persisted.optJSONObject("lastFix");
        if (lastFixJson != null && lastFixJson.has("alt")) {
            lastRecordedAltM = lastFixJson.optDouble("alt", 0.0);
            hasRecordedAlt = true;
        }
    }

    private void handleStart(Intent intent) {
        String reqActivity = intent.getStringExtra(EXTRA_ACTIVITY);
        String reqGear = intent.getStringExtra(EXTRA_GEAR);
        String reqUnits = intent.getStringExtra(EXTRA_UNITS);
        if (reqActivity != null && !reqActivity.isEmpty()) activityType = reqActivity;
        if (reqGear != null) gear = reqGear;
        if (reqUnits != null && !reqUnits.isEmpty()) units = reqUnits;

        if (!isRecording) {
            // Continue an existing unimported track if one exists, otherwise start fresh.
            JSONObject persisted = readPersistedStatus(this);
            if (persisted.optBoolean("hasUnfinishedTrack", false) && persisted.optLong("startedAt", 0L) > 0L) {
                restoreFromMeta(persisted);
                if (reqActivity != null && !reqActivity.isEmpty()) activityType = reqActivity;
                if (reqGear != null) gear = reqGear;
                if (reqUnits != null && !reqUnits.isEmpty()) units = reqUnits;
                isPaused = false;
                pauseStartedAtMs = 0L;
            } else {
                isRecording = true;
                isPaused = false;
                startedAtMs = System.currentTimeMillis();
                pausedDurationMs = 0L;
                pauseStartedAtMs = 0L;
                fixCount = 0;
                lastFixJson = null;
                maxSpeedMs = 0.0;
                hasRecordedAlt = false;
                baroCalibrated = false;
                smoothedBaroAltM = Double.NaN;
                latestBaroAltM = Double.NaN;
                lastBaroEventMs = 0L;
                altFilterInit = false;
                filteredAltM = 0.0;
                filteredVertVelMs = 0.0;
                lastAltFilterTimeMs = 0L;
                geoidApplied = false;
                lastGpsFixMs = 0L;
                lastFallbackFixMs = 0L;
            }
            persistMeta();
        } else if (isPaused) {
            handleResume();
            return;
        }

        startForegroundWithNotification();
        acquireWakeLock();
        startSensors();
        notifyStateChanged();
    }

    private void handlePause() {
        if (!isRecording || isPaused) return;
        isPaused = true;
        pauseStartedAtMs = System.currentTimeMillis();
        persistMeta();
        updateNotificationNow();
        notifyStateChanged();
    }

    private void handleResume() {
        if (!isRecording || !isPaused) return;
        if (pauseStartedAtMs > 0L) {
            pausedDurationMs += Math.max(0L, System.currentTimeMillis() - pauseStartedAtMs);
            pauseStartedAtMs = 0L;
        }
        isPaused = false;
        persistMeta();
        updateNotificationNow();
        notifyStateChanged();
    }

    private void handleUpdateNotification(Intent intent) {
        if (!isRecording) return;
        String title = intent.getStringExtra(EXTRA_NOTIF_TITLE);
        String text = intent.getStringExtra(EXTRA_NOTIF_TEXT);
        if (title != null && !title.isEmpty()) customNotifTitle = title;
        if (text != null && !text.isEmpty()) customNotifText = text;
        customNotifTimestampMs = System.currentTimeMillis();
        updateNotificationNow();
    }

    private void handleStop() {
        if (isPaused && pauseStartedAtMs > 0L) {
            pausedDurationMs += Math.max(0L, System.currentTimeMillis() - pauseStartedAtMs);
            pauseStartedAtMs = 0L;
        }
        isRecording = false;
        isPaused = false;
        stopSensors();
        releaseWakeLock();
        persistMeta();
        notifyStateChanged();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            //noinspection deprecation
            stopForeground(true);
        }
        stopSelf();
    }

    private void startForegroundWithNotification() {
        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Skinalyzer:LiveTracking");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
            }
        } catch (Exception ignored) {
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
        }
    }

    private void startSensors() {
        if (locationManager != null && hasLocationPermission()) {
            List<String> providers = locationManager.getAllProviders();
            boolean anyEnabled = false;

            if (providers.contains(LocationManager.GPS_PROVIDER)) {
                try {
                    if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                        anyEnabled = true;
                    }
                    locationManager.requestLocationUpdates(
                            LocationManager.GPS_PROVIDER,
                            1000L,
                            0f,
                            this,
                            Looper.getMainLooper()
                    );
                } catch (SecurityException | IllegalArgumentException ignored) {
                }
            }

            // Also subscribe to FUSED (Android 12+) or NETWORK as a fallback when GPS has no
            // satellite lock (e.g. indoors or cold-start). Outdoor GPS fixes always take priority.
            String fallbackProvider = null;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && providers.contains(LocationManager.FUSED_PROVIDER)) {
                fallbackProvider = LocationManager.FUSED_PROVIDER;
            } else if (providers.contains(LocationManager.NETWORK_PROVIDER)) {
                fallbackProvider = LocationManager.NETWORK_PROVIDER;
            }
            if (fallbackProvider != null) {
                try {
                    if (locationManager.isProviderEnabled(fallbackProvider)) {
                        anyEnabled = true;
                    }
                    locationManager.requestLocationUpdates(
                            fallbackProvider,
                            1000L,
                            0f,
                            this,
                            Looper.getMainLooper()
                    );
                } catch (SecurityException | IllegalArgumentException ignored) {
                }
            }
            providerEnabled = anyEnabled;
            registerNmeaListener();
        }

        if (sensorManager != null && pressureSensor != null) {
            try {
                sensorManager.registerListener(this, pressureSensor, SensorManager.SENSOR_DELAY_NORMAL);
                barometerActive = true;
            } catch (Exception ignored) {
                barometerActive = false;
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void registerNmeaListener() {
        if (locationManager == null || !hasLocationPermission()) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        if (nmeaListener != null) return;
        try {
            OnNmeaMessageListener listener = (message, timestamp) -> parseNmeaGeoidSeparation(message);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                locationManager.addNmeaListener(getMainExecutor(), listener);
            } else {
                locationManager.addNmeaListener(listener, new Handler(Looper.getMainLooper()));
            }
            nmeaListener = listener;
        } catch (SecurityException | IllegalArgumentException ignored) {
        }
    }

    private void unregisterNmeaListener() {
        if (locationManager == null || nmeaListener == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                locationManager.removeNmeaListener((OnNmeaMessageListener) nmeaListener);
            } catch (Exception ignored) {
            }
        }
        nmeaListener = null;
    }

    /**
     * Extract GNSS chip geoid separation N (meters) from NMEA $GPGGA/$GNGGA field 11.
     * Android Location.getAltitude() is WGS84 ellipsoidal height H_ellip = H_msl + N,
     * so H_msl = H_ellip - N (e.g. Lake Tahoe N ~ -24.1 m -> H_msl = H_ellip + 24.1 m).
     */
    private void parseNmeaGeoidSeparation(String message) {
        if (message == null || message.length() < 16 || message.charAt(0) != '$') return;
        int firstComma = message.indexOf(',');
        if (firstComma < 6) return;
        String header = message.substring(1, firstComma);
        if (!header.endsWith("GGA")) return;
        String[] parts = message.split(",", -1);
        if (parts.length <= 11) return;
        String quality = parts[6].trim();
        if (quality.isEmpty() || "0".equals(quality)) return;
        String rawSep = parts[11].trim();
        int starIdx = rawSep.indexOf('*');
        if (starIdx >= 0) rawSep = rawSep.substring(0, starIdx);
        if (rawSep.isEmpty()) return;
        try {
            double sep = Double.parseDouble(rawSep);
            if (!Double.isNaN(sep) && !Double.isInfinite(sep) && sep >= -110.0 && sep <= 90.0) {
                geoidSeparationM = sep;
            }
        } catch (NumberFormatException ignored) {
        }
    }

    private void stopSensors() {
        unregisterNmeaListener();
        if (locationManager != null) {
            try {
                locationManager.removeUpdates(this);
            } catch (Exception ignored) {
            }
        }
        if (sensorManager != null) {
            try {
                sensorManager.unregisterListener(this);
            } catch (Exception ignored) {
            }
        }
        barometerActive = false;
    }

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event.sensor.getType() == Sensor.TYPE_PRESSURE && event.values.length > 0) {
            float pressureHpa = event.values[0];
            if (pressureHpa > 300f && pressureHpa < 1100f) {
                double rawBaro = SensorManager.getAltitude(
                        SensorManager.PRESSURE_STANDARD_ATMOSPHERE,
                        pressureHpa
                );
                long nowMs = System.currentTimeMillis();
                if (Double.isNaN(smoothedBaroAltM) || (nowMs - lastBaroEventMs) > 10_000L) {
                    smoothedBaroAltM = rawBaro;
                } else {
                    smoothedBaroAltM = smoothedBaroAltM * 0.85 + rawBaro * 0.15;
                }
                latestBaroAltM = smoothedBaroAltM;
                lastBaroEventMs = nowMs;
            }
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
        // No-op
    }

    @Override
    public void onLocationChanged(Location location) {
        if (!isRecording || location == null) return;

        double lat = location.getLatitude();
        double lon = location.getLongitude();
        if (Double.isNaN(lat) || Double.isNaN(lon) || (lat == 0.0 && lon == 0.0)) return;

        long now = System.currentTimeMillis();
        boolean isGps = LocationManager.GPS_PROVIDER.equals(location.getProvider());
        float accuracy = location.hasAccuracy() ? location.getAccuracy() : 999f;

        if (!isGps) {
            // Defer to GPS whenever GPS has produced a fix recently.
            if (now - lastGpsFixMs < GPS_PRIORITY_WINDOW_MS) {
                return;
            }
            // Throttle fallback provider to ~1 Hz.
            if (now - lastFallbackFixMs < 900L) {
                return;
            }
        }

        lastAccuracyM = accuracy;
        float threshold = isGps ? MAX_GPS_ACCURACY_M : MAX_FALLBACK_ACCURACY_M;
        boolean hasLock = accuracy <= threshold;

        Listener listener = activeListener;
        if (listener != null) {
            listener.onGpsStatus(accuracy, hasLock, providerEnabled);
        }

        if (isPaused || !hasLock) {
            maybeUpdateNotification();
            return;
        }

        if (isGps) {
            lastGpsFixMs = now;
        } else {
            lastFallbackFixMs = now;
        }

        long fixTime = location.getTime();
        if (fixTime <= 0L || Math.abs(now - fixTime) > 120_000L) {
            fixTime = now;
        }

        double alt = computeFusedAltitude(location, accuracy, fixTime);
        lastRecordedAltM = alt;
        hasRecordedAlt = true;

        JSONObject fixJson = new JSONObject();
        try {
            fixJson.put("time", fixTime);
            fixJson.put("lat", lat);
            fixJson.put("lon", lon);
            fixJson.put("alt", Math.round(alt * 100.0) / 100.0);
            if (location.hasSpeed() && location.getSpeed() >= 0f) {
                double spd = location.getSpeed();
                fixJson.put("speed", Math.round(spd * 1000.0) / 1000.0);
                if (spd > maxSpeedMs && spd < 55.0) {
                    maxSpeedMs = spd;
                }
            }
            if (location.hasBearing()) {
                fixJson.put("course", Math.round(location.getBearing() * 10.0) / 10.0);
            }
            if (location.hasAccuracy()) {
                fixJson.put("accuracyH", Math.round(accuracy * 10.0) / 10.0);
            }
        } catch (Exception e) {
            return;
        }

        appendFixLine(fixJson.toString());
        fixCount++;
        lastFixJson = fixJson;

        if (listener != null) {
            listener.onFixRecorded(fixJson, fixCount, isBaroFresh() && baroCalibrated);
        }

        maybeUpdateNotification();
    }

    private boolean isBaroFresh() {
        return barometerActive
                && !Double.isNaN(latestBaroAltM)
                && (System.currentTimeMillis() - lastBaroEventMs) < 10_000L;
    }

    /** Resolve orthometric MSL altitude using Android 14 MSL API or NMEA $..GGA geoid undulation. */
    private double resolveMslAltitude(Location location) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && location.hasMslAltitude()) {
            geoidApplied = true;
            return location.getMslAltitudeMeters();
        }
        double wgsAlt = location.getAltitude();
        double geoid = geoidSeparationM;
        if (!Double.isNaN(geoid)) {
            if (!geoidApplied) {
                // One-time datum shift if initial 1-2 fixes arrived before the first NMEA GGA sentence
                if (baroCalibrated) baroOffsetM -= geoid;
                if (altFilterInit) filteredAltM -= geoid;
                geoidApplied = true;
            }
            return wgsAlt - geoid;
        }
        return wgsAlt;
    }

    private double computeFusedAltitude(Location location, float horizAccuracy, long fixTimeMs) {
        boolean hasGpsAlt = location.hasAltitude();
        double gpsMslAlt = hasGpsAlt ? resolveMslAltitude(location) : lastRecordedAltM;
        float vertAccuracy = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && location.hasVerticalAccuracy())
                ? location.getVerticalAccuracyMeters()
                : horizAccuracy;

        // Path A: Smoothed barometer anchored slowly to vertical-accuracy-gated GPS MSL
        if (isBaroFresh()) {
            if (hasGpsAlt && horizAccuracy <= 25f && vertAccuracy <= 25f) {
                if (!baroCalibrated) {
                    baroOffsetM = gpsMslAlt - latestBaroAltM;
                    baroCalibrated = true;
                } else {
                    double predicted = latestBaroAltM + baroOffsetM;
                    if (Math.abs(gpsMslAlt - predicted) < 150.0) {
                        baroOffsetM = baroOffsetM * 0.994 + (gpsMslAlt - latestBaroAltM) * 0.006;
                    }
                }
            }
            if (baroCalibrated) {
                double fused = latestBaroAltM + baroOffsetM;
                filteredAltM = fused;
                filteredVertVelMs = 0.0;
                lastAltFilterTimeMs = fixTimeMs;
                altFilterInit = true;
                return fused;
            }
        }

        // Path B: Velocity-aware alpha-beta GPS-MSL filter with Huber spike rejection
        // (eliminates raw 15-85 m/s GPS altitude glitches on phones without a barometer)
        if (!hasGpsAlt) {
            return hasRecordedAlt ? lastRecordedAltM : 0.0;
        }
        if (!altFilterInit || lastAltFilterTimeMs <= 0L) {
            filteredAltM = gpsMslAlt;
            filteredVertVelMs = 0.0;
            lastAltFilterTimeMs = fixTimeMs;
            altFilterInit = true;
            return filteredAltM;
        }

        double dtSec = (fixTimeMs - lastAltFilterTimeMs) / 1000.0;
        lastAltFilterTimeMs = fixTimeMs;
        if (dtSec <= 0.0 || dtSec > 30.0) {
            filteredAltM = gpsMslAlt;
            filteredVertVelMs = 0.0;
            return filteredAltM;
        }

        double pred = filteredAltM + filteredVertVelMs * dtSec;
        double r = gpsMslAlt - pred;
        double maxR = 10.0 * Math.sqrt(Math.max(1.0, dtSec));
        if (r > maxR) {
            r = maxR + 0.1 * (r - maxR);
        } else if (r < -maxR) {
            r = -maxR + 0.1 * (r + maxR);
        }

        double vertScale = vertAccuracy > 15f ? Math.max(0.35, 15.0 / vertAccuracy) : 1.0;
        double alpha = Math.min(0.85, (1.0 - Math.pow(0.75, dtSec)) * vertScale);
        double beta = Math.min(0.40, 0.08 * Math.min(dtSec, 4.0) * vertScale);
        filteredAltM = pred + alpha * r;
        filteredVertVelMs = Math.max(
                -25.0,
                Math.min(15.0, filteredVertVelMs + (beta / Math.max(0.5, dtSec)) * r)
        );
        filteredVertVelMs *= Math.pow(0.98, dtSec);
        return filteredAltM;
    }

    private void appendFixLine(String jsonLine) {
        synchronized (FILE_LOCK) {
            File file = getTrackFile(this);
            try (BufferedWriter bw = new BufferedWriter(
                    new OutputStreamWriter(new FileOutputStream(file, true), StandardCharsets.UTF_8))) {
                bw.write(jsonLine);
                bw.newLine();
                bw.flush();
            } catch (IOException ignored) {
            }
        }
    }

    private void persistMeta() {
        synchronized (FILE_LOCK) {
            File file = getMetaFile(this);
            JSONObject meta = new JSONObject();
            try {
                meta.put("active", isRecording);
                meta.put("paused", isPaused);
                meta.put("startedAt", startedAtMs);
                meta.put("pausedDurationMs", getEffectivePausedMs());
                meta.put("activity", activityType);
                meta.put("gear", gear);
                meta.put("units", units);
            } catch (Exception ignored) {
            }
            try (FileOutputStream fos = new FileOutputStream(file, false)) {
                fos.write(meta.toString().getBytes(StandardCharsets.UTF_8));
                fos.flush();
            } catch (IOException ignored) {
            }
        }
    }

    private long getEffectivePausedMs() {
        if (isPaused && pauseStartedAtMs > 0L) {
            return pausedDurationMs + Math.max(0L, System.currentTimeMillis() - pauseStartedAtMs);
        }
        return pausedDurationMs;
    }

    private JSONObject buildStatusJson() {
        JSONObject ret = new JSONObject();
        try {
            ret.put("active", isRecording);
            ret.put("paused", isPaused);
            ret.put("startedAt", startedAtMs);
            ret.put("pausedDurationMs", getEffectivePausedMs());
            ret.put("activity", activityType);
            ret.put("gear", gear);
            ret.put("units", units);
            ret.put("fixCount", fixCount);
            ret.put("barometerActive", isBaroFresh() && baroCalibrated);
            ret.put("providerEnabled", providerEnabled);
            ret.put("hasUnfinishedTrack", isRecording || fixCount > 0);
            if (lastAccuracyM >= 0f) {
                ret.put("lastAccuracy", Math.round(lastAccuracyM * 10.0) / 10.0);
            }
            if (lastFixJson != null) {
                ret.put("lastFix", lastFixJson);
            }
        } catch (Exception ignored) {
        }
        return ret;
    }

    private void notifyStateChanged() {
        Listener listener = activeListener;
        if (listener != null) {
            listener.onStateChanged(buildStatusJson());
        }
    }

    private void maybeUpdateNotification() {
        long now = System.currentTimeMillis();
        if (now - lastNotifUpdateMs >= 5000L) {
            updateNotificationNow();
        }
    }

    private void updateNotificationNow() {
        lastNotifUpdateMs = System.currentTimeMillis();
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIFICATION_ID, buildNotification());
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent contentIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags);

        long now = System.currentTimeMillis();
        boolean useCustom = customNotifText != null && (now - customNotifTimestampMs) < 30_000L;

        String title;
        String text;
        if (isPaused) {
            title = "Skinalyzer · Paused";
            text = formatElapsed(now) + " · " + fixCount + " pts · Tap to resume";
        } else if (useCustom) {
            title = customNotifTitle != null ? customNotifTitle : "Skinalyzer · Recording";
            text = customNotifText;
        } else {
            title = "Skinalyzer · Recording";
            boolean metric = "metric".equals(units);
            String spdStr = metric
                    ? String.format(Locale.US, "%.1f km/h max", maxSpeedMs * 3.6)
                    : String.format(Locale.US, "%.1f mph max", maxSpeedMs * 2.236936);
            String altStr = hasRecordedAlt
                    ? (metric
                        ? String.format(Locale.US, "%d m", Math.round(lastRecordedAltM))
                        : String.format(Locale.US, "%d ft", Math.round(lastRecordedAltM * 3.28084)))
                    : "Acquiring GPS…";
            text = formatElapsed(now) + " · " + altStr + " · " + spdStr;
        }

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_ski)
                .setContentTitle(title)
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_WORKOUT)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(contentIntent)
                .build();
    }

    private String formatElapsed(long nowMs) {
        if (startedAtMs <= 0L) return "0:00";
        long activeSec = Math.max(0L, (nowMs - startedAtMs - getEffectivePausedMs()) / 1000L);
        long h = activeSec / 3600L;
        long m = (activeSec % 3600L) / 60L;
        long s = activeSec % 60L;
        if (h > 0L) {
            return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        }
        return String.format(Locale.US, "%d:%02d", m, s);
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Live Ski Tracking",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Persistent GPS recording status while tracking a ski session");
            channel.setShowBadge(false);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onStatusChanged(String provider, int status, Bundle extras) {
        // Required for API < 29 compatibility.
    }

    @Override
    public void onProviderEnabled(String provider) {
        if (LocationManager.GPS_PROVIDER.equals(provider)) {
            providerEnabled = true;
            Listener listener = activeListener;
            if (listener != null) {
                listener.onGpsStatus(lastAccuracyM, lastAccuracyM >= 0 && lastAccuracyM <= MAX_GPS_ACCURACY_M, true);
            }
        }
    }

    @Override
    public void onProviderDisabled(String provider) {
        if (LocationManager.GPS_PROVIDER.equals(provider)) {
            providerEnabled = false;
            Listener listener = activeListener;
            if (listener != null) {
                listener.onGpsStatus(lastAccuracyM, false, false);
            }
        }
    }

    @Override
    public void onDestroy() {
        stopSensors();
        releaseWakeLock();
        if (instance == this) {
            instance = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
