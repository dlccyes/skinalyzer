import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import { normalizeResortName } from "@skinalyzer/core";
import { deleteSession, getSettings, loadDb, onDbChanged, saveSettings } from "../data/db";
import { deleteTrack } from "../data/trackStore";
import { ANALYSIS_VERSION, type FilterRule, type Settings, type SkiSessionRecord } from "../data/model";
import { recalcAll } from "../data/recalc";
import { applyFilters } from "../data/filter";
import { groupBreakdown } from "../data/breakdown";
import { importRawTrackFiles } from "../data/importSession";
import { clearDemoSessions, ensureDemoSeeded, loadDemoSession } from "../data/demo";
import { getGitHubSyncState, pullFromGitHub } from "../data/github";
import { checkForAppUpdate } from "../data/updater";
import { backfillMissingWeather, needsWeatherBackfill } from "../data/weatherSync";
import { getPlatform, type LiveTrackerStatus } from "../platform";
import { AppTabs } from "../components/AppTabs";
import { SessionsTable } from "../components/SessionsTable";
import { ColumnConfigSheet } from "../components/ColumnConfigSheet";
import { FilterBar } from "../components/FilterBar";
import { ImportButton } from "../components/ImportButton";
import { DriveSyncPill } from "../components/DriveSyncPill";
import { PullToRefresh } from "../components/PullToRefresh";
import {
  ResortBreakdownChart,
  TimeBreakdownChart,
  type BreakdownDimension,
  type ResortMetric,
} from "@skinalyzer/ui";

let autoWeatherBackfillStarted = false;

export function SessionsListScreen() {
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [showColumnSheet, setShowColumnSheet] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showOverflowMenu, setShowOverflowMenu] = useState(false);
  const [resortMetric, setResortMetric] = useState<ResortMetric>("vertical");
  const [breakdownDim, setBreakdownDim] = useState<BreakdownDimension | "time_split">("season");
  const [weatherBackfillStatus, setWeatherBackfillStatus] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [dropBusy, setDropBusy] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveTrackerStatus | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMsg(null);
    }, 3200);
  };

  useEffect(() => () => {
    if (toastTimerRef.current != null) window.clearTimeout(toastTimerRef.current);
  }, []);

  const reload = async () => {
    const [doc, cfg] = await Promise.all([loadDb(), getSettings()]);
    setSessions([...doc.sessions]);
    setSettings({ ...cfg });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await ensureDemoSeeded();
      const [doc, cfg] = await Promise.all([loadDb(), getSettings()]);
      if (!cancelled) {
        setSessions([...doc.sessions]);
        setSettings(cfg);
      }
      const stale = doc.sessions.some((s) => !s.manual && s.analysisVersion < ANALYSIS_VERSION);
      let currentSessions = doc.sessions;
      if (stale) {
        await recalcAll();
        const refreshed = await loadDb();
        currentSessions = refreshed.sessions;
        if (!cancelled) setSessions([...currentSessions]);
      }
      if (
        !autoWeatherBackfillStarted &&
        currentSessions.length > 0 &&
        !currentSessions.every((s) => s.isDemo) &&
        currentSessions.some(needsWeatherBackfill)
      ) {
        autoWeatherBackfillStarted = true;
        void backfillMissingWeather(currentSessions, (done, total) => {
          if (!cancelled) {
            setWeatherBackfillStatus(done < total ? `Backfilling weather ${done}/${total}…` : null);
          }
        })
          .then(async ({ updated }) => {
            if (!cancelled) {
              setWeatherBackfillStatus(null);
              if (updated > 0) await reload();
            }
          })
          .catch(() => {
            if (!cancelled) setWeatherBackfillStatus(null);
          });
      }
    })();
    const unsubDb = onDbChanged(() => {
      if (!cancelled) void reload();
    });
    return () => {
      cancelled = true;
      unsubDb();
    };
  }, []);

  useEffect(() => {
    const tracker = getPlatform().tracker;
    if (!tracker) return;
    let cancelled = false;
    const refreshStatus = () => {
      void tracker.getStatus().then((st) => {
        if (!cancelled) setLiveStatus(st);
      }).catch(() => undefined);
    };
    refreshStatus();
    const unsub = tracker.subscribe({
      onStateChange: (st) => {
        if (!cancelled) setLiveStatus(st);
      },
    });
    const onVis = () => {
      if (typeof document !== "undefined" && !document.hidden) refreshStatus();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVis);
    }
    return () => {
      cancelled = true;
      unsub();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVis);
      }
    };
  }, []);

  const handleRefresh = async () => {
    void checkForAppUpdate(true).catch(() => undefined);
    const gh = getGitHubSyncState();
    if (gh.status !== "disconnected") {
      try {
        const res = await pullFromGitHub();
        showToast(res.message);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "GitHub pull failed");
      }
    } else {
      await reload();
      showToast("Refreshed");
    }
  };

  const persistSettings = async (next: Settings) => {
    setSettings(next);
    await saveSettings(next);
  };

  const handleDeleteSession = async (id: string) => {
    const rec = sessions.find((s) => s.id === id);
    if (rec && !rec.manual && rec.trackRef) await deleteTrack(rec.trackRef);
    await deleteSession(id);
    setSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const dropped = Array.from(e.dataTransfer.files).filter((f) => /\.gpx$/i.test(f.name));
    if (dropped.length === 0) return;
    setDropBusy(true);
    try {
      const files = await Promise.all(dropped.map(async (f) => ({ name: f.name, text: await f.text() })));
      const res = await importRawTrackFiles(files);
      await reload();
      const ok = res.filter((r) => !r.error && !r.duplicate);
      if (ok.length === 1 && res.length === 1) {
        navigate(`/session/${ok[0].id}`);
      }
    } finally {
      setDropBusy(false);
    }
  };

  const handleTrySample = async () => {
    if (!getPlatform().loadSampleTrack) return;
    setSampleLoading(true);
    try {
      const id = await loadDemoSession();
      await reload();
      if (id) navigate(`/session/${id}`);
    } finally {
      setSampleLoading(false);
    }
  };

  const handleClearDemo = async () => {
    await clearDemoSessions();
    await reload();
  };

  const seasons = useMemo(
    () => [...new Set(sessions.map((s) => s.season).filter((v): v is string => !!v))].sort().reverse(),
    [sessions],
  );
  const gears = useMemo(
    () => [...new Set(sessions.map((s) => s.gear).filter((v): v is string => !!v))].sort(),
    [sessions],
  );
  const creators = useMemo(
    () => [...new Set(sessions.map((s) => s.creator).filter((v): v is string => !!v))].sort(),
    [sessions],
  );
  const resorts = useMemo(() => {
    const set = new Set<string>();
    for (const r of settings?.resorts ?? []) {
      const norm = normalizeResortName(r);
      if (norm) set.add(norm);
    }
    for (const s of sessions) {
      if (s.resort) {
        const norm = normalizeResortName(s.resort);
        if (norm) set.add(norm);
      }
    }
    return [...set].sort();
  }, [sessions, settings?.resorts]);

  const filtered = useMemo(
    () => applyFilters(sessions, settings?.filters ?? []),
    [sessions, settings?.filters],
  );

  const timeBreakdown = useMemo(
    () =>
      filtered.reduce(
        (acc, s) => ({
          total: acc.total + s.totalDuration,
          skiing: acc.skiing + s.timeSkiing,
          lift: acc.lift + s.timeOnLift,
          hiking: acc.hiking + (s.timeHiking ?? 0),
          idle: acc.idle + s.timeIdle,
        }),
        { total: 0, skiing: 0, lift: 0, hiking: 0, idle: 0 },
      ),
    [filtered],
  );

  const breakdownData = useMemo(
    () =>
      breakdownDim === "time_split"
        ? []
        : groupBreakdown(filtered, resortMetric, breakdownDim, settings?.resortAliases),
    [filtered, resortMetric, breakdownDim, settings?.resortAliases],
  );

  const activeDimFilter =
    breakdownDim === "time_split"
      ? undefined
      : (settings?.filters.find((f) => f.field === breakdownDim && f.op === "equals")?.value as
          | string
          | undefined);

  function toggleDimensionFilter(val: string) {
    if (!settings || breakdownDim === "time_split") return;
    const others = settings.filters.filter((f) => f.field !== breakdownDim);
    const alreadyThis = activeDimFilter === val;
    const next: FilterRule[] = alreadyThis
      ? others
      : [...others, { field: breakdownDim, op: "equals", value: val }];
    persistSettings({ ...settings, filters: next });
  }

  if (!settings) {
    return (
      <div className="screen">
        <header className="app-header">
          <span className="app-title app-brand">
            <span className="app-brand-mark" aria-hidden="true">⛷️</span>
            <span className="app-brand-text">Skinalyzer</span>
          </span>
        </header>
        <div className="loading">Loading…</div>
      </div>
    );
  }

  return (
    <div
      className={`screen${dragActive ? " drag-over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragActive(false); }}
      onDrop={handleDrop}
    >
      <header className="app-header">
        <span className="app-title app-brand">
          <span className="app-brand-mark" aria-hidden="true">⛷️</span>
          <span className="app-brand-text">Skinalyzer</span>
        </span>
        <div className="header-actions">
          <button
            type="button"
            className="btn btn-sm btn-ghost header-btn-wide"
            onClick={() => navigate("/heatmap")}
          >
            🗺️ Heatmap
          </button>
          <button
            type="button"
            className={`btn btn-sm btn-ghost header-btn-wide${settings.filters.length > 0 ? " btn-active-filter" : ""}`}
            onClick={() => setShowFilters((v) => !v)}
          >
            {showFilters ? "Hide filters" : settings.filters.length > 0 ? `Filter (${settings.filters.length})` : "Filter"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost header-btn-wide"
            onClick={() => setShowColumnSheet(true)}
          >
            Columns
          </button>
          <DriveSyncPill />
          {getPlatform().tracker && (
            <button
              type="button"
              className={`btn btn-sm ${liveStatus?.active ? "btn-live-active" : "btn-ghost"}`}
              onClick={() => navigate("/live")}
              title="Live GPS tracking"
            >
              <span className={`live-dot${liveStatus?.active ? (liveStatus.paused ? " live-dot-paused" : "") : " live-dot-idle"}`} aria-hidden="true" />
              {liveStatus?.active ? "Live" : "Record"}
            </button>
          )}
          <ImportButton onImported={reload} />
          <button
            type="button"
            className="btn btn-sm btn-ghost header-btn-wide"
            onClick={() => navigate("/session/new")}
          >
            + Manual
          </button>
          {getPlatform().apkUrl && (
            <a
              className="btn btn-sm btn-ghost header-btn-wide"
              href={getPlatform().apkUrl}
              download
              title="Download Android APK"
              style={{ textDecoration: "none" }}
              onClick={(e) => {
                const p = getPlatform();
                if (p.isNative && p.apkUrl) {
                  e.preventDefault();
                  void p.openExternal(p.apkUrl);
                }
              }}
            >
              📲 App
            </a>
          )}
          <button
            type="button"
            className="btn btn-sm btn-ghost header-btn-wide"
            onClick={() => navigate("/settings")}
            title="Settings"
          >
            ⚙️
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost header-btn-narrow"
            onClick={() => setShowOverflowMenu(true)}
          >
            ⋯
          </button>
        </div>
      </header>

      <AppTabs active="sessions" />

      {dragActive && (
        <div className="drop-banner">Drop GPX ski track files to import…</div>
      )}
      {dropBusy && (
        <div className="drop-banner">Importing dropped GPX files…</div>
      )}

      {(liveStatus?.active || liveStatus?.hasUnfinishedTrack) && (
        <button
          type="button"
          className="live-active-bar"
          onClick={() => navigate("/live")}
        >
          <span className={`live-dot${liveStatus.paused ? " live-dot-paused" : ""}`} aria-hidden="true" />
          <span>
            {liveStatus.active
              ? liveStatus.paused
                ? `Live recording paused (${liveStatus.fixCount.toLocaleString()} pts)`
                : `Live recording in progress (${liveStatus.fixCount.toLocaleString()} pts)`
              : `Unfinished recording saved (${liveStatus.fixCount.toLocaleString()} pts)`}
          </span>
          <span className="live-active-bar-cta">Open →</span>
        </button>
      )}

      {showFilters && (
        <FilterBar
          filters={settings.filters}
          onChange={(filters) => persistSettings({ ...settings, filters })}
          units={settings.units}
          resorts={resorts}
          resortAliases={settings.resortAliases}
          seasons={seasons}
          gears={gears}
          creators={creators}
        />
      )}

      <PullToRefresh
        className="list-body"
        onRefresh={handleRefresh}
        pullLabel={settings.github?.connected ? "Pull down to sync" : "Pull down to refresh"}
        releaseLabel={settings.github?.connected ? "Release to sync" : "Release to refresh"}
        refreshingLabel={settings.github?.connected ? "Syncing…" : "Refreshing…"}
      >
        <details className="dashboard-panel list-dashboard card" open>
          <summary>
            <div className="panel-title">
              <span>Dashboard</span>
              {weatherBackfillStatus && <span className="count">{weatherBackfillStatus}</span>}
            </div>
          </summary>
          <div className="dashboard-controls" role="toolbar" aria-label="Dashboard breakdown controls">
            <div className="metric-pills">
              {(
                [
                  ["season", "Season"],
                  ["activity", "Activity"],
                  ["gear", "Gear"],
                  ["time_split", "Time split"],
                ] as const
              ).map(([dim, label]) => (
                <button
                  key={dim}
                  type="button"
                  className={`metric-pill${breakdownDim === dim ? " active" : ""}`}
                  onClick={() => setBreakdownDim(dim)}
                >
                  {label}
                </button>
              ))}
            </div>
            {breakdownDim !== "time_split" && (
              <>
                <span className="dashboard-controls-sep" aria-hidden="true" />
                <div className="metric-pills">
                  {(
                    [
                      ["vertical", "Vertical"],
                      ["days", "Days"],
                      ["distance", "Distance"],
                      ["time", "Time"],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      className={`metric-pill${resortMetric === m ? " active" : ""}`}
                      onClick={() => setResortMetric(m)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          <div className="dashboard-chart-single">
            {breakdownDim === "time_split" ? (
              <TimeBreakdownChart breakdown={timeBreakdown} />
            ) : (
              <ResortBreakdownChart
                data={breakdownData}
                metric={resortMetric}
                dimension={breakdownDim}
                units={settings.units}
                activeKey={activeDimFilter ?? null}
                onSegmentClick={toggleDimensionFilter}
              />
            )}
          </div>
        </details>

        {sessions.length > 0 && sessions.every((s) => s.isDemo) && (
          <div className="demo-banner" role="status">
            <span>
              Showing a demo ski day (Les 3 Vallees). Import your own GPX or connect GitHub in{" "}
              <button type="button" className="demo-banner-link" onClick={() => navigate("/settings")}>
                Settings
              </button>{" "}
              to replace it.
            </span>
            <button type="button" className="btn btn-sm btn-ghost" onClick={handleClearDemo}>
              Clear demo
            </button>
          </div>
        )}

        <SessionsTable
          sessions={filtered}
          sortRule={settings.sort}
          columns={settings.columns}
          units={settings.units}
          dateFormat={settings.dateFormat}
          resortAliases={settings.resortAliases}
          onSortChange={(sort) => persistSettings({ ...settings, sort })}
          onDeleteSession={handleDeleteSession}
          onTrySample={getPlatform().loadSampleTrack ? handleTrySample : undefined}
          sampleLoading={sampleLoading}
        />
      </PullToRefresh>

      {toastMsg && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}

      {showColumnSheet && (
        <ColumnConfigSheet
          columns={settings.columns}
          onChange={(columns) => persistSettings({ ...settings, columns })}
          onClose={() => setShowColumnSheet(false)}
        />
      )}

      {showOverflowMenu && (
        <div className="sheet-backdrop" onClick={() => setShowOverflowMenu(false)}>
          <div className="sheet overflow-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-header">
              <span className="sheet-title">Menu</span>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowOverflowMenu(false)}>✕</button>
            </div>
            <div className="overflow-menu-items">
              {getPlatform().tracker && (
                <button type="button" className="overflow-menu-item" onClick={() => { navigate("/live"); setShowOverflowMenu(false); }}>
                  {liveStatus?.active ? "🔴 Return to Live Track" : "🔴 Live GPS Tracking"}
                </button>
              )}
              <button type="button" className="overflow-menu-item" onClick={() => { navigate("/heatmap"); setShowOverflowMenu(false); }}>
                🗺️ Multi-day Heatmap
              </button>
              <button type="button" className="overflow-menu-item" onClick={() => { setShowFilters((v) => !v); setShowOverflowMenu(false); }}>
                <span>Filter</span>
                {settings.filters.length > 0 && <span className="overflow-menu-badge">{settings.filters.length}</span>}
              </button>
              <button type="button" className="overflow-menu-item" onClick={() => { setShowColumnSheet(true); setShowOverflowMenu(false); }}>
                Columns
              </button>
              <button type="button" className="overflow-menu-item" onClick={() => { navigate("/session/new"); setShowOverflowMenu(false); }}>
                + Manual ski day
              </button>
              {getPlatform().apkUrl && (
                <a
                  className="overflow-menu-item"
                  href={getPlatform().apkUrl}
                  download
                  onClick={(e) => {
                    const p = getPlatform();
                    if (p.isNative && p.apkUrl) {
                      e.preventDefault();
                      void p.openExternal(p.apkUrl);
                    }
                    setShowOverflowMenu(false);
                  }}
                  style={{ textDecoration: "none" }}
                >
                  📲 Download Android app
                </a>
              )}
              <button type="button" className="overflow-menu-item" onClick={() => { navigate("/settings"); setShowOverflowMenu(false); }}>
                Settings
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
