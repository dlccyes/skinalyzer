import { usePageScroll, useViewState } from "../usePageScroll";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { useNavigate } from "react-router-dom";
import { normalizeResortName } from "@skinalyzer/core";
import {
  deleteSession,
  getResolvedActivities,
  getResolvedBoots,
  getResolvedGears,
  getResolvedSnowOptions,
  getResolvedWeatherOptions,
  getSettings,
  loadDb,
  onDbChanged,
  saveSettings,
} from "../data/db";
import { deleteTrack } from "../data/trackStore";
import { ANALYSIS_VERSION, type FilterRule, type Settings, type SkiSessionRecord } from "../data/model";
import { recalcAll } from "../data/recalc";
import { applyFilters, withRecords } from "../data/filter";
import { groupBreakdown, UNKNOWN_KEY } from "../data/breakdown";
import { importRawTrackFiles } from "../data/importSession";
import { clearDemoSessions, ensureDemoSeeded, loadDemoSession } from "../data/demo";
import { getGitHubSyncState, pullFromGitHub } from "../data/github";
import { checkForAppUpdate } from "../data/updater";
import { getPlatform, type LiveTrackerStatus } from "../platform";
import { AppTabs } from "../components/AppTabs";
import { SessionsTable } from "../components/SessionsTable";
import { ColumnConfigSheet } from "../components/ColumnConfigSheet";
import { FilterBar } from "../components/FilterBar";
import { useTrackImport } from "../useTrackImport";
import { DuplicateDialog } from "../components/DuplicateDialog";
import { DriveSyncPill } from "../components/DriveSyncPill";
import { PullToRefresh } from "../components/PullToRefresh";
import {
  ResortBreakdownChart,
  TimeBreakdownChart,
  type BreakdownDimension,
  type ResortMetric,
} from "@skinalyzer/ui";

export function SessionsListScreen() {
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const bodyRef = usePageScroll(Boolean(settings));
  const [dashboardOpen, setDashboardOpen] = useViewState("dashboard", true);
  const [showColumnSheet, setShowColumnSheet] = useState(false);
  const [showFilters, setShowFilters] = useViewState("showFilters", false);
  const [showOverflowMenu, setShowOverflowMenu] = useState(false);
  const [resortMetric, setResortMetric] = useViewState<ResortMetric>("resortMetric", "vertical");
  const [breakdownDim, setBreakdownDim] = useViewState<Exclude<BreakdownDimension, "location"> | "time_split">("breakdownDim", "season");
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
  const importer = useTrackImport(reload);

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
      if (stale) {
        await recalcAll(undefined, { onlyStale: true });
        const refreshed = await loadDb();
        if (!cancelled) setSessions([...refreshed.sessions]);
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

  const persistSettings = async (patch: Partial<Settings>) => {
    setSettings(current => current && { ...current, ...patch });
    await saveSettings(patch);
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
  const activities = useMemo(
    () => getResolvedActivities(settings, sessions),
    [settings, sessions],
  );
  const gears = useMemo(
    () => getResolvedGears(settings, sessions),
    [settings, sessions],
  );
  const boots = useMemo(
    () => getResolvedBoots(settings, sessions),
    [settings, sessions],
  );
  const weatherOptions = useMemo(
    () => getResolvedWeatherOptions(settings),
    [settings],
  );
  const snowOptions = useMemo(
    () => getResolvedSnowOptions(settings),
    [settings],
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
    return [...set];
  }, [sessions, settings?.resorts]);

  const rows = useMemo(() => withRecords(sessions), [sessions]);
  const filtered = useMemo(
    () => applyFilters(rows, settings?.filters ?? []),
    [rows, settings?.filters],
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

  const activeRule = settings?.filters.find((f) =>
    f.field === breakdownDim && (f.op === "isUnknown" || (f.op === "equals" && f.value !== "")),
  );
  const activeDimFilter = activeRule?.op === "isUnknown" ? UNKNOWN_KEY : activeRule?.value as string | undefined;

  function toggleDimensionFilter(val: string) {
    if (!settings || breakdownDim === "time_split") return;
    const others = settings.filters.filter((f) => f.field !== breakdownDim);
    const rule: FilterRule = val === UNKNOWN_KEY
      ? { field: breakdownDim, op: "isUnknown", value: "" }
      : { field: breakdownDim, op: "equals", value: val };
    persistSettings({ filters: activeDimFilter === val ? others : [...others, rule] });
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
        <div className="header-actions session-actions">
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
              className={`btn btn-sm header-record ${liveStatus?.active ? "btn-live-active" : "btn-ghost"}`}
              onClick={() => navigate("/live")}
              aria-label={liveStatus?.active ? "Return to live recording" : "Record GPS track"}
              title={liveStatus?.active ? "Return to live recording" : "Live GPS Tracking"}
            >
              <span className={`live-dot${liveStatus?.active ? (liveStatus.paused ? " live-dot-paused" : "") : " live-dot-idle"}`} aria-hidden="true" />
            </button>
          )}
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
            className="btn btn-sm btn-ghost"
            onClick={() => navigate("/settings")}
            title="Settings"
            aria-label="Settings"
          >
            ⚙️
          </button>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            aria-expanded={showOverflowMenu}
            onClick={() => setShowOverflowMenu(true)}
            aria-label="More actions"
          >
            ⋯
          </button>
        </div>
      </header>

      <AppTabs active="sessions" />

      {dragActive && (
        <div className="drop-banner">Drop GPX ski track files to import…</div>
      )}
      {importer.busy && (
        <div className="drop-banner" role="status">
          Importing GPX{importer.progress && ` ${importer.progress}`}…
        </div>
      )}
      {importer.errors.length > 0 && (
        <div className="error-banner import-errors" role="alert">
          {importer.errors.map((error, i) => <div key={i}>{error}</div>)}
          <button type="button" className="btn btn-xs btn-ghost" onClick={importer.dismissErrors}>Dismiss</button>
        </div>
      )}
      {importer.pending && (
        <DuplicateDialog
          fileName={importer.pending.fileName}
          onReplace={() => importer.resolveDuplicate("replace")}
          onKeep={() => importer.resolveDuplicate("keep")}
          onCancel={() => importer.resolveDuplicate("cancel")}
        />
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

      <div className="track-tools">
        <button type="button" className="btn btn-sm btn-ghost" aria-expanded={showFilters}
          onClick={() => setShowFilters((v) => !v)}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M3 6h18M6 12h12M10 18h4" />
          </svg>
          Filter tracks{settings.filters.length > 0 && ` (${settings.filters.length})`}
        </button>
        <span role="status">{filtered.length} of {sessions.length} track{sessions.length === 1 ? "" : "s"}</span>
        {settings.filters.length > 0 && (
          <button type="button" className="btn btn-sm btn-ghost track-reset" onClick={() => {
            void persistSettings({ filters: [] });
            setShowFilters(false);
          }}>Reset</button>
        )}
      </div>
      {showFilters && (
        <FilterBar
          filters={settings.filters}
          onChange={(filters) => persistSettings({ filters })}
          units={settings.units}
          resorts={resorts}
          resortAliases={settings.resortAliases}
          seasons={seasons}
          activities={activities}
          gears={gears}
          boots={boots}
          weatherOptions={weatherOptions}
          snowOptions={snowOptions}
          creators={creators}
        />
      )}

      <PullToRefresh
        scrollRef={bodyRef}
        className="list-body"
        onRefresh={handleRefresh}
        pullLabel={settings.github?.connected ? "Pull down to sync" : "Pull down to refresh"}
        releaseLabel={settings.github?.connected ? "Release to sync" : "Release to refresh"}
        refreshingLabel={settings.github?.connected ? "Syncing…" : "Refreshing…"}
      >
        <details className="dashboard-panel list-dashboard card" open={dashboardOpen}
          onToggle={event => setDashboardOpen(event.currentTarget.open)}>
          <summary>
            <div className="panel-title">Dashboard</div>
          </summary>
          <div className="dashboard-controls" role="toolbar" aria-label="Dashboard breakdown controls">
            <div className="metric-pills">
              {(
                [
                  ["season", "Season"],
                  ["activity", "Activity"],
                  ["gear", "Skis"],
                  ["boots", "Boots"],
                  ["weather", "Weather"],
                  ["snow", "Snow"],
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

        {settings.filters.length > 0 && !filtered.length ? (
          <div className="empty-state">No tracks match these filters.</div>
        ) : (
          <SessionsTable
            sessions={filtered}
            sortRule={settings.sort}
            columns={settings.columns}
            units={settings.units}
            dateFormat={settings.dateFormat}
            resortAliases={settings.resortAliases}
            onSortChange={(sort) => persistSettings({ sort })}
            onDeleteSession={handleDeleteSession}
            onTrySample={getPlatform().loadSampleTrack ? handleTrySample : undefined}
            sampleLoading={sampleLoading}
          />
        )}
      </PullToRefresh>

      {toastMsg && (
        <div className="toast-banner" role="status" aria-live="polite">
          {toastMsg}
        </div>
      )}

      {showColumnSheet && (
        <ColumnConfigSheet
          columns={settings.columns}
          onChange={(columns) => persistSettings({ columns })}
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
              <button
                type="button"
                className="overflow-menu-item"
                disabled={importer.busy}
                onClick={() => {
                  setShowOverflowMenu(false);
                  void importer.handleImport();
                }}
              >
                + Import GPX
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
