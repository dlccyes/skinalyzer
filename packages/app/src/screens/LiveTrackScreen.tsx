import { OptionPicker } from "../components/OptionPicker";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ActivityType, Fix, Phase, SkiSession, UnitSystem } from "@skinalyzer/core";
import {
  analyzeTrack,
  formatDuration,
  makeFormatter,
  PHASE_COLORS,
  speedColor,
} from "@skinalyzer/core";
import {
  ElevationProfile,
  RunDetailPanel,
  RunsTable,
  SkiMap,
  UnitToggle,
  type MapBase,
} from "@skinalyzer/ui";
import {
  getResolvedActivities,
  getResolvedBoots,
  getResolvedGears,
  getSettings,
  listSessions,
  loadDb,
  saveSettings,
} from "../data/db";
import { buildLiveParsedTrack, finalizeAndImportLiveTrack } from "../data/liveTrack";
import { getPlatform, type LiveTrackerStatus } from "../platform";
import { analyzeOptions, type Settings } from "../data/model";

type LiveTab = "map" | "profile" | "runs";

const ANALYSIS_INTERVAL_MS = 5000;
const NOTIF_INTERVAL_MS = 10000;

export function LiveTrackScreen() {
  const navigate = useNavigate();
  const tracker = getPlatform().tracker;

  const [settings, setSettings] = useState<Settings | null>(null);
  const [units, setUnits] = useState<UnitSystem>("imperial");
  const [mapBase, setMapBase] = useState<MapBase>("topo");
  const [showPistes, setShowPistes] = useState(true);

  const [activity, setActivity] = useState<ActivityType>("ski");
  const [gear, setGear] = useState("");
  const [boots, setBoots] = useState("");
  const [activities, setActivities] = useState<string[]>([]);
  const [gears, setGears] = useState<string[]>([]);
  const [bootsOptions, setBootsOptions] = useState<string[]>([]);
  const [status, setStatus] = useState<LiveTrackerStatus | null>(null);
  const [fixes, setFixes] = useState<Fix[]>([]);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [hasGpsLock, setHasGpsLock] = useState(false);
  const [providerEnabled, setProviderEnabled] = useState(true);
  const [barometerActive, setBarometerActive] = useState(false);
  const [batteryIgnoring, setBatteryIgnoring] = useState<boolean | null>(null);
  const [dismissedBatteryHint, setDismissedBatteryHint] = useState(false);

  const [liveSession, setLiveSession] = useState<SkiSession | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [activeTab, setActiveTab] = useState<LiveTab | null>("map");
  const [followLive, setFollowLive] = useState(true);
  const [selectedPhase, setSelectedPhase] = useState<Phase | null>(null);
  const [hoveredPhase, setHoveredPhase] = useState<Phase | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);

  const fixesRef = useRef<Fix[]>([]);
  const lastAnalyzedCountRef = useRef(0);
  const lastAnalyzeTimeRef = useRef(0);
  const lastNotifPushRef = useRef(0);
  const activityRef = useRef<ActivityType>(activity);
  const gearRef = useRef(gear);
  const bootsRef = useRef(boots);
  const settingsRef = useRef<Settings | null>(null);

  useEffect(() => { activityRef.current = activity; }, [activity]);
  useEffect(() => { gearRef.current = gear; }, [gear]);
  useEffect(() => { bootsRef.current = boots; }, [boots]);
  useEffect(() => { settingsRef.current = settings; }, [settings]);

  const fmt = useMemo(() => makeFormatter(units), [units]);

  const runLiveAnalysis = useCallback(
    (nextFixes: Fix[], force = false) => {
      if (nextFixes.length < 2) {
        setLiveSession(null);
        return;
      }
      const now = Date.now();
      if (!force && nextFixes.length === lastAnalyzedCountRef.current) return;
      if (!force && now - lastAnalyzeTimeRef.current < ANALYSIS_INTERVAL_MS) return;

      lastAnalyzedCountRef.current = nextFixes.length;
      lastAnalyzeTimeRef.current = now;
      try {
        const parsed = buildLiveParsedTrack(nextFixes, {
          activity: activityRef.current,
          gear: gearRef.current,
          boots: bootsRef.current,
        });
        const analysed = analyzeTrack(
          parsed,
          settingsRef.current ? analyzeOptions(settingsRef.current) : undefined,
        );
        setLiveSession(analysed);
      } catch {
        // Keep previous liveSession if track is still too short / flat
      }
    },
    [],
  );

  const syncFromTracker = useCallback(async () => {
    if (!tracker) return;
    try {
      const st = await tracker.getStatus();
      setStatus(st);
      setBarometerActive(st.barometerActive);
      if (st.providerEnabled != null) setProviderEnabled(st.providerEnabled);
      if (st.lastAccuracy != null) {
        setGpsAccuracy(st.lastAccuracy);
        setHasGpsLock(st.lastAccuracy <= 100);
      }
      if (st.active || st.hasUnfinishedTrack) {
        if (st.activity) setActivity(st.activity);
        if (st.gear) setGear(st.gear);
      }

      const existingCount = fixesRef.current.length;
      const since = st.fixCount >= existingCount ? existingCount : 0;
      const res = await tracker.getFixes(since);
      const merged = since === 0 ? res.fixes : [...fixesRef.current, ...res.fixes];
      fixesRef.current = merged;
      setFixes(merged);
      runLiveAnalysis(merged, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to read live tracker state");
    }
  }, [tracker, runLiveAnalysis]);

  // Initial load: settings, recent gear, battery status, and tracker state
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await loadDb();
      const cfg = await getSettings();
      if (cancelled) return;
      settingsRef.current = cfg;
      setSettings(cfg);
      setUnits(cfg.units);
      setMapBase(cfg.mapBase ?? "topo");
      setShowPistes(cfg.showPistes ?? true);
      const allSessions = listSessions();
      const available = getResolvedActivities(cfg, allSessions);
      setActivities(available);
      if (!available.includes("ski")) setActivity(available[0]);
      setGears(getResolvedGears(cfg, allSessions));
      setBootsOptions(getResolvedBoots(cfg, allSessions));

      const recent = allSessions.find((s) => s.gear);
      if (recent?.gear) setGear(recent.gear);
      const recentBoots = allSessions.find((s) => s.boots);
      if (recentBoots?.boots) setBoots(recentBoots.boots);

      if (tracker?.getBatteryOptimizationStatus) {
        try {
          const b = await tracker.getBatteryOptimizationStatus();
          if (!cancelled) setBatteryIgnoring(b.ignoring);
        } catch {
          // Ignore
        }
      }

      await syncFromTracker();
    })();
    return () => { cancelled = true; };
  }, [tracker, syncFromTracker]);

  // Subscribe to native/web tracker events + visibility resume
  useEffect(() => {
    if (!tracker) return;
    const unsub = tracker.subscribe({
      onFix: (ev) => {
        setBarometerActive(ev.barometerActive);
        if (ev.fix.accuracyH != null) {
          setGpsAccuracy(ev.fix.accuracyH);
          setHasGpsLock(ev.fix.accuracyH <= 100);
        }
        const next = [...fixesRef.current, ev.fix];
        fixesRef.current = next;
        setFixes(next);
        setStatus((prev) =>
          prev
            ? {
                ...prev,
                fixCount: Math.max(ev.fixCount, next.length),
                lastFix: ev.fix,
                hasUnfinishedTrack: true,
              }
            : prev,
        );
        if (typeof document === "undefined" || !document.hidden) {
          runLiveAnalysis(next, false);
        }
      },
      onGpsStatus: (ev) => {
        setGpsAccuracy(ev.accuracyH);
        setHasGpsLock(ev.hasLock);
        setProviderEnabled(ev.providerEnabled);
      },
      onStateChange: (st) => {
        setStatus(st);
        setBarometerActive(st.barometerActive);
      },
    });

    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        void syncFromTracker();
        if (tracker.getBatteryOptimizationStatus) {
          void tracker.getBatteryOptimizationStatus().then((b) => setBatteryIgnoring(b.ignoring)).catch(() => undefined);
        }
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }

    return () => {
      unsub();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [tracker, syncFromTracker, runLiveAnalysis]);

  // 1s clock ticker while recording
  useEffect(() => {
    if (!status?.active || status.paused) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [status?.active, status?.paused]);

  // Push analyzed stats to Android persistent notification
  useEffect(() => {
    if (!tracker?.updateNotification || !status?.active || status.paused || !liveSession) return;
    const now = Date.now();
    if (now - lastNotifPushRef.current < NOTIF_INTERVAL_MS) return;
    lastNotifPushRef.current = now;

    const st = liveSession.stats;
    const lastPhase = liveSession.fixPhase[liveSession.fixPhase.length - 1];
    const phaseLabel =
      lastPhase === "run"
        ? "Skiing"
        : lastPhase === "lift"
          ? "On Lift"
          : lastPhase === "hike"
            ? "Hiking"
            : "Recording";
    const text = `${fmt.vertical(st.totalVerticalDrop)} vert · ${st.runCount} ${st.runCount === 1 ? "run" : "runs"} · Max ${fmt.speed(st.maxSpeed)}`;
    void tracker.updateNotification({
      title: `Skinalyzer · ${phaseLabel}`,
      text,
    });
  }, [tracker, status?.active, status?.paused, liveSession, fmt]);

  const handleUnitsChange = async (next: UnitSystem) => {
    setUnits(next);
    if (settings) {
      setSettings(await saveSettings({ units: next }));
    }
  };

  const handleMapBaseChange = async (base: MapBase) => {
    setMapBase(base);
    if (settings) {
      setSettings(await saveSettings({ mapBase: base }));
    }
  };

  const handleShowPistesChange = async (show: boolean) => {
    setShowPistes(show);
    if (settings) {
      setSettings(await saveSettings({ showPistes: show }));
    }
  };

  const handleStart = async () => {
    if (!tracker) return;
    setError(null);
    setBusy(true);
    try {
      const perms = await tracker.requestPermissions();
      if (perms.location !== "granted") {
        setError("Location permission is required to record your ski session.");
        return;
      }
      const st = await tracker.start({ activity, gear, units });
      setStatus(st);
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start live tracking");
    } finally {
      setBusy(false);
    }
  };

  const handlePauseToggle = async () => {
    if (!tracker || !status?.active) return;
    setError(null);
    try {
      const st = status.paused ? await tracker.resume() : await tracker.pause();
      setStatus(st);
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle pause");
    }
  };

  const handleFinishAndImport = async () => {
    if (!tracker) return;
    setError(null);
    setBusy(true);
    try {
      if (status?.active) {
        await tracker.stop();
      }
      const full = await tracker.getFixes(0);
      const allFixes = full.fixes.length > 0 ? full.fixes : fixesRef.current;
      if (allFixes.length < 2) {
        setError("Recorded fewer than 2 GPS fixes — nothing to import yet.");
        setShowFinishModal(false);
        return;
      }
      const res = await finalizeAndImportLiveTrack(allFixes, { activity, gear, boots });
      await tracker.clearSession();
      fixesRef.current = [];
      setFixes([]);
      setLiveSession(null);
      setShowFinishModal(false);
      navigate(`/session/${res.sessionId}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate and import GPX");
      setShowFinishModal(false);
    } finally {
      setBusy(false);
    }
  };

  const handleDiscard = async () => {
    if (!tracker) return;
    if (!confirm("Discard this recorded track permanently? All unsaved GPS points will be lost.")) return;
    setBusy(true);
    try {
      if (status?.active) await tracker.stop();
      await tracker.clearSession();
      fixesRef.current = [];
      lastAnalyzedCountRef.current = 0;
      setFixes([]);
      setLiveSession(null);
      setSelectedPhase(null);
      setShowFinishModal(false);
      const st = await tracker.getStatus();
      setStatus(st);
    } finally {
      setBusy(false);
    }
  };

  if (!tracker) {
    return (
      <div className="screen">
        <header className="app-header">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate("/")}>← Back</button>
          <span className="app-title">Live Tracking</span>
        </header>
        <div className="detail-body">
          <div className="card" style={{ padding: 20 }}>
            Live GPS tracking is not available on this platform.
          </div>
        </div>
      </div>
    );
  }

  const lastFix = fixes.length > 0 ? fixes[fixes.length - 1] : status?.lastFix;
  const currentSpeedMs = (() => {
    if (status?.paused) return 0;
    if (liveSession && liveSession.derived.speed.length > 0) {
      const ageMs = lastFix ? nowMs - lastFix.time : Infinity;
      if (ageMs < 15_000) return liveSession.derived.speed[liveSession.derived.speed.length - 1];
    }
    if (lastFix?.speed != null) return lastFix.speed;
    return 0;
  })();

  const instantMaxSpeedMs = useMemo(() => {
    if (liveSession) return liveSession.stats.maxSpeed;
    let m = 0;
    for (const f of fixes) {
      if (f.speed != null && f.speed > m && f.speed < 55) m = f.speed;
    }
    return m;
  }, [liveSession, fixes]);

  const currentPhaseLabel = (() => {
    if (!status?.active) return status?.hasUnfinishedTrack ? "Stopped" : "Ready";
    if (status.paused) return "Paused";
    if (!liveSession || liveSession.fixPhase.length === 0) return "Recording";
    const ph = liveSession.fixPhase[liveSession.fixPhase.length - 1];
    if (ph === "run") return "Skiing";
    if (ph === "lift") return "On Lift";
    if (ph === "hike") return "Hiking";
    return "Recording";
  })();

  const currentPhaseColor = (() => {
    if (status?.paused) return "#f59e0b";
    if (currentPhaseLabel === "Skiing") return PHASE_COLORS.run;
    if (currentPhaseLabel === "On Lift") return PHASE_COLORS.lift;
    if (currentPhaseLabel === "Hiking") return PHASE_COLORS.hike;
    if (status?.active) return "#22c55e";
    return "#94a3b8";
  })();

  const elapsedSec = (() => {
    if (!status?.startedAt) return 0;
    const end = status.active ? nowMs : (lastFix?.time ?? nowMs);
    return Math.max(0, Math.floor((end - status.startedAt - (status.pausedDurationMs || 0)) / 1000));
  })();

  const speedNumber = (
    currentSpeedMs * (units === "metric" ? 3.6 : 2.236936292)
  ).toFixed(1);

  const detectedResort = liveSession?.meta.resort;
  const selectPhase = (phase: Phase | null) => {
    setSelectedPhase(phase);
    setHoveredPhase(null);
    setHoverIdx(null);
  };
  const activePhase = hoveredPhase ?? selectedPhase;
  const tz = liveSession?.meta.tzOffsetMinutes ?? -new Date().getTimezoneOffset();

  return (
    <div className="screen">
      <header className="app-header">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate("/")}>← Back</button>
        <span className="app-title live-header-title">
          {status?.active && (
            <span className={`live-dot${status.paused ? " live-dot-paused" : ""}`} aria-hidden="true" />
          )}
          <span>{detectedResort ? detectedResort : "Live"}</span>
        </span>
        <div className="header-actions">
          <UnitToggle value={units} onChange={handleUnitsChange} />
        </div>
      </header>

      <div className="detail-body live-body">
        {error && <div className="error-banner">{error}</div>}

        {tracker.isBackgroundCapable && batteryIgnoring === false && !dismissedBatteryHint && (
          <div className="live-banner live-banner-warn">
            <div className="live-banner-text">
              <b>Allow unrestricted battery</b> so Android does not stop GPS in your pocket.
            </div>
            <div className="live-banner-actions">
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => void tracker.requestIgnoreBatteryOptimizations?.()}
              >
                Allow
              </button>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                onClick={() => setDismissedBatteryHint(true)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {!tracker.isBackgroundCapable && (
          <div className="live-banner">
            <div className="live-banner-text">
              Browser GPS pauses when the screen locks. Use the Android app for full-day pocket recording.
            </div>
          </div>
        )}

        {!status?.active && status?.hasUnfinishedTrack && fixes.length > 0 && (
          <div className="live-banner live-banner-accent">
            <div className="live-banner-text">
              <b>Unfinished recording</b> ({fixes.length.toLocaleString()} GPS points saved)
            </div>
            <div className="live-banner-actions">
              <button type="button" className="btn btn-xs" disabled={busy} onClick={handleStart}>
                Resume
              </button>
              <button
                type="button"
                className="btn btn-xs"
                disabled={busy || fixes.length < 2}
                onClick={handleFinishAndImport}
              >
                Import GPX
              </button>
              <button type="button" className="btn btn-xs btn-danger" disabled={busy} onClick={handleDiscard}>
                Discard
              </button>
            </div>
          </div>
        )}

        {/* Ski Tracks-style live telemetry cockpit */}
        <div className="card live-cockpit">
          <div className="live-status-strip">
            <span className="live-phase-pill" style={{ borderColor: currentPhaseColor, color: currentPhaseColor }}>
              {currentPhaseLabel}
            </span>
            <span className={`live-gps-pill${hasGpsLock ? " locked" : ""}`}>
              {!providerEnabled
                ? "GPS off"
                : gpsAccuracy != null
                  ? `GPS ±${Math.round(gpsAccuracy)}m${barometerActive ? " · Baro" : ""}`
                  : status?.active
                    ? "Acquiring GPS…"
                    : "GPS ready"}
            </span>
            <span className="live-clock-pill">{formatDuration(elapsedSec, true)}</span>
          </div>

          <div className="live-speed-hero">
            <div
              className="live-speed-value"
              style={{ color: currentSpeedMs > 1.5 ? speedColor(currentSpeedMs) : "var(--text)" }}
            >
              {speedNumber}
            </div>
            <div className="live-speed-unit">{fmt.labels.speed}</div>
          </div>

          <div className="live-kpi-grid">
            <div className="live-kpi">
              <div className="live-kpi-val fast-val">{fmt.speed(instantMaxSpeedMs)}</div>
              <div className="live-kpi-label">Max speed</div>
              <div className="live-kpi-sub">
                {liveSession ? `Avg ${fmt.speed(liveSession.stats.avgSkiSpeed)}` : "—"}
              </div>
            </div>
            <div className="live-kpi">
              <div className="live-kpi-val run-val">
                {liveSession ? `−${fmt.vertical(liveSession.stats.totalVerticalDrop)}` : "0"}
              </div>
              <div className="live-kpi-label">Vertical drop</div>
              <div className="live-kpi-sub">
                {liveSession ? `+${fmt.vertical(liveSession.stats.totalVerticalGain)} lift` : "—"}
              </div>
            </div>
            <div className="live-kpi">
              <div className="live-kpi-val">{liveSession ? liveSession.stats.runCount : 0}</div>
              <div className="live-kpi-label">Runs</div>
              <div className="live-kpi-sub">
                {liveSession ? `${liveSession.stats.liftCount} lifts` : `${fixes.length} pts`}
              </div>
            </div>
            <div className="live-kpi">
              <div className="live-kpi-val">
                {liveSession ? fmt.distance(liveSession.stats.skiDistance, 2) : fmt.distance(0, 1)}
              </div>
              <div className="live-kpi-label">Ski distance</div>
              <div className="live-kpi-sub">
                {liveSession ? `${fmt.distance(liveSession.stats.totalDistance, 1)} total` : "—"}
              </div>
            </div>
            <div className="live-kpi">
              <div className="live-kpi-val">
                {lastFix ? fmt.altitude(lastFix.alt) : "—"}
              </div>
              <div className="live-kpi-label">Altitude</div>
              <div className="live-kpi-sub">
                {liveSession ? `Peak ${fmt.altitude(liveSession.stats.maxAlt)}` : "—"}
              </div>
            </div>
            <div className="live-kpi">
              <div className="live-kpi-val">
                {liveSession ? formatDuration(liveSession.stats.timeSkiing) : "0:00"}
              </div>
              <div className="live-kpi-label">Skiing time</div>
              <div className="live-kpi-sub">
                {liveSession ? `Lift ${formatDuration(liveSession.stats.timeOnLift)}` : "—"}
              </div>
            </div>
          </div>

          {/* Recording metadata & primary controls */}
          {!status?.active && !status?.hasUnfinishedTrack ? (
            <div className="live-setup">
              <div className="live-setup-row">
                <div className="detail-field">
                  <label className="detail-field-label">Activity</label>
                  <OptionPicker field="activity"
                    value={activity}
                    options={activities}
                    onOptionsChange={setActivities}
                    onChange={setActivity}
                  />
                </div>
                <div className="detail-field">
                  <label className="detail-field-label">Gear</label>
                  <OptionPicker field="gear"
                    value={gear}
                    options={gears}
                    onOptionsChange={setGears}
                    onChange={setGear}
                  />
                </div>
                <div className="detail-field">
                  <label className="detail-field-label">Boots</label>
                  <OptionPicker field="boots"
                    value={boots}
                    options={bootsOptions}
                    onOptionsChange={setBootsOptions}
                    onChange={setBoots}
                  />
                </div>
              </div>
              <button
                type="button"
                className="btn live-btn-start"
                disabled={busy}
                onClick={handleStart}
              >
                {busy ? "Starting GPS…" : "● Start Recording"}
              </button>
            </div>
          ) : status?.active ? (
            <div className="live-controls">
              <button
                type="button"
                className="btn btn-ghost live-btn-action"
                disabled={busy}
                onClick={handlePauseToggle}
              >
                {status.paused ? "▶ Resume" : "⏸ Pause"}
              </button>
              <button
                type="button"
                className="btn live-btn-stop"
                disabled={busy}
                onClick={() => setShowFinishModal(true)}
              >
                ■ Finish &amp; Save
              </button>
            </div>
          ) : null}
        </div>

        {/* Live Map / Elevation Profile / Runs tabs (collapsible) */}
        {liveSession && (
          <div className="live-views">
            <div className="live-tab-bar">
              <button
                type="button"
                className={`metric-pill${activeTab === "map" ? " active" : ""}`}
                onClick={() => setActiveTab((t) => (t === "map" ? null : "map"))}
              >
                Map
              </button>
              <button
                type="button"
                className={`metric-pill${activeTab === "profile" ? " active" : ""}`}
                onClick={() => setActiveTab((t) => (t === "profile" ? null : "profile"))}
              >
                Elevation
              </button>
              <button
                type="button"
                className={`metric-pill${activeTab === "runs" ? " active" : ""}`}
                onClick={() => setActiveTab((t) => (t === "runs" ? null : "runs"))}
              >
                Segments ({liveSession.phases.length})
              </button>
              {activeTab === "map" && (
                <button
                  type="button"
                  className={`metric-pill live-follow-pill${followLive ? " active" : ""}`}
                  onClick={() => setFollowLive((v) => !v)}
                >
                  {followLive ? "📍 Following" : "📍 Follow"}
                </button>
              )}
              {activeTab !== null && (
                <button
                  type="button"
                  className={`metric-pill${activeTab === "map" ? "" : " live-follow-pill"}`}
                  onClick={() => setActiveTab(null)}
                  title="Collapse view"
                >
                  ▾ Hide
                </button>
              )}
            </div>

            {activeTab === "map" && (
              <SkiMap
                session={liveSession}
                units={units}
                highlight={activePhase}
                zoomTo={selectedPhase}
                onDeselect={() => selectPhase(null)}
                hoverIdx={hoverIdx}
                mapBase={mapBase}
                onMapBaseChange={handleMapBaseChange}
                showPistes={showPistes}
                onShowPistesChange={handleShowPistesChange}
                livePosition={lastFix ? { lat: lastFix.lat, lon: lastFix.lon } : null}
                autoFit={false}
                followLive={followLive && !selectedPhase}
                onUserMove={() => setFollowLive(false)}
              />
            )}

            {activeTab === "profile" && (
              <ElevationProfile
                session={liveSession}
                fmt={fmt}
                active={activePhase}
                selected={selectedPhase}
                hoverIdx={hoverIdx}
                onHoverIdx={setHoverIdx}
                onSelect={selectPhase}
              />
            )}

            {activeTab === "runs" && (
              <>
                {selectedPhase?.kind === "run" && (
                  <RunDetailPanel
                    session={liveSession}
                    run={selectedPhase}
                    fmt={fmt}
                    hoverIdx={hoverIdx}
                    onHoverIdx={setHoverIdx}
                    onSelectRun={selectPhase}
                  />
                )}
                <RunsTable
                  runs={liveSession.runs}
                  lifts={liveSession.lifts}
                  hikes={liveSession.hikes}
                  stops={liveSession.stops}
                  fmt={fmt}
                  tz={tz}
                  selected={selectedPhase}
                  onSelect={selectPhase}
                  onHover={setHoveredPhase}
                />
              </>
            )}
          </div>
        )}
      </div>

      {/* Finish confirmation sheet */}
      {showFinishModal && (
        <div className="sheet-backdrop" onClick={() => !busy && setShowFinishModal(false)}>
          <div className="sheet live-finish-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-header">
              <span className="sheet-title">Finish ski session?</span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                disabled={busy}
                onClick={() => setShowFinishModal(false)}
              >
                ✕
              </button>
            </div>
            <div className="live-finish-body">
              <p className="muted" style={{ margin: "0 0 12px" }}>
                This will stop GPS tracking, generate a GPX 1.1 track ({fixes.length.toLocaleString()} points),
                and automatically import it into your Skinalyzer logbook.
              </p>
              {fixes.length < 2 && (
                <div className="live-banner live-banner-warn" style={{ marginBottom: 12 }}>
                  Need at least 2 GPS fixes to save a track (currently {fixes.length}). Wait a few seconds for a location lock or step near a window.
                </div>
              )}
              {liveSession && (
                <div className="live-finish-summary">
                  <span><b>{liveSession.stats.runCount}</b> runs</span>
                  <span><b>{fmt.vertical(liveSession.stats.totalVerticalDrop)}</b> vert</span>
                  <span><b>{fmt.speed(liveSession.stats.maxSpeed)}</b> max</span>
                  <span><b>{formatDuration(elapsedSec, true)}</b></span>
                </div>
              )}
              <div className="live-finish-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={busy || fixes.length < 2}
                  onClick={handleFinishAndImport}
                >
                  {busy ? "Generating & Importing GPX…" : "Save & Import GPX"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={busy}
                  onClick={() => setShowFinishModal(false)}
                >
                  Keep Recording
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={busy}
                  onClick={handleDiscard}
                >
                  Discard Track
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
