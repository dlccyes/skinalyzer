import { usePageScroll } from "../usePageScroll";
import { OptionPicker } from "../components/OptionPicker";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import type {
  ActivityType,
  SessionTrailAnalysis,
  SkiSession,
  SnowCondition,
  UnitSystem,
  WeatherTag,
} from "@skinalyzer/core";
import {
  formatActivityLabel,
  formatClockHM,
  formatDate,
  formatDuration,
  formatDurationHM,
  formatResortName,
  formatSnowCondition,
  formatWeatherList,
  makeFormatter,
  parseGPX,
} from "@skinalyzer/core";
import { AnalysisView, TimeBreakdownChart, type MapBase } from "@skinalyzer/ui";
import {
  deleteSession,
  getResolvedActivities,
  getResolvedGears,
  getResolvedSnowOptions,
  getResolvedWeatherOptions,
  getSession,
  getSettings,
  listSessions,
  loadDb,
  onDbChanged,
  saveSettings,
  updateSession,
} from "../data/db";
import { deleteTrack, readTrack } from "../data/trackStore";
import { analyzeWithSettings } from "../data/analyze";
import { computeAndPersistSessionTrails } from "../data/trailMap";
import { ConditionsEditor } from "../components/ConditionsEditor";
import { SectionJumper } from "../components/SectionJumper";
import { DriveSyncPill } from "../components/DriveSyncPill";
import type { Settings, SkiSessionRecord } from "../data/model";

export function SessionDetailScreen() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const backTo = useLocation().state?.from ?? "/";
  const [rec, setRec] = useState<SkiSessionRecord | null>(null);
  const [session, setSession] = useState<SkiSession | null>(null);
  const bodyRef = usePageScroll(Boolean(rec?.manual || session));
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [units, setUnits] = useState<UnitSystem>("imperial");
  const [dateFormat, setDateFormat] = useState<"dmy" | "ymd">("ymd");
  const [resorts, setResorts] = useState<string[]>([]);
  const [activities, setActivities] = useState<string[]>([]);
  const [gears, setGears] = useState<string[]>([]);
  const [weatherOptions, setWeatherOptions] = useState<string[]>([]);
  const [snowOptions, setSnowOptions] = useState<string[]>([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [mapBase, setMapBase] = useState<MapBase>("topo");
  const [showPistes, setShowPistes] = useState(true);
  const [fullSettings, setFullSettings] = useState<Settings | null>(null);
  const [trailAnalysis, setTrailAnalysis] = useState<SessionTrailAnalysis | null>(null);
  const [trailStatus, setTrailStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  // Sync and other tabs can change the choices while this screen stays open.
  // Leave unsaved note text alone.
  useEffect(() => onDbChanged(() => {
    if (!id) return;
    const record = getSession(id);
    if (record) setRec({ ...record });
    void getSettings().then(cfg => {
      setFullSettings(cfg);
      setResorts(cfg.resorts);
      setActivities(getResolvedActivities(cfg, listSessions()));
      setGears(getResolvedGears(cfg, listSessions()));
      setWeatherOptions(getResolvedWeatherOptions(cfg));
      setSnowOptions(getResolvedSnowOptions(cfg));
    });
  }), [id]);

  const runTrailLookup = useCallback(async (sessionId: string, target: SkiSession, forceRefresh = false) => {
    if (target.runs.length === 0 && target.lifts.length === 0) return;
    setTrailStatus("loading");
    try {
      const analysis = await computeAndPersistSessionTrails(sessionId, target, forceRefresh);
      if (!analysis) {
        setTrailAnalysis(null);
        setTrailStatus("error");
        return;
      }
      setTrailAnalysis(analysis);
      setRec((r) => (r ? { ...r, trailAnalysis: analysis } : r));
      setTrailStatus("ready");
    } catch {
      setTrailStatus("error");
    }
  }, []);

  useEffect(() => {
    if (!session || !rec) {
      setTrailAnalysis(null);
      setTrailStatus("idle");
      return;
    }
    // Use persisted trailAnalysis immediately (0 ms latency, synced from GitHub!)
    if (rec.trailAnalysis) {
      setTrailAnalysis(rec.trailAnalysis);
      setTrailStatus("ready");
      return;
    }
    if (session.runs.length === 0 && session.lifts.length === 0) return;
    let cancelled = false;
    (async () => {
      setTrailStatus("loading");
      try {
        const analysis = await computeAndPersistSessionTrails(rec.id, session, false);
        if (cancelled) return;
        if (!analysis) {
          setTrailAnalysis(null);
          setTrailStatus("error");
          return;
        }
        setTrailAnalysis(analysis);
        setRec((r) => (r ? { ...r, trailAnalysis: analysis } : r));
        setTrailStatus("ready");
      } catch {
        if (!cancelled) setTrailStatus("error");
      }
    })();
    return () => { cancelled = true; };
  }, [session, rec?.id, rec?.trailAnalysis]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        await loadDb();
        const cfg = await getSettings();
        if (cancelled) return;
        setFullSettings(cfg);
        setUnits(cfg.units);
        setDateFormat(cfg.dateFormat ?? "ymd");
        setResorts(cfg.resorts);
        setActivities(getResolvedActivities(cfg, listSessions()));
        setGears(getResolvedGears(cfg, listSessions()));
        setWeatherOptions(getResolvedWeatherOptions(cfg));
        setSnowOptions(getResolvedSnowOptions(cfg));
        setMapBase(cfg.mapBase ?? "topo");
        setShowPistes(cfg.showPistes ?? true);

        const record = getSession(id);
        if (!record) { setNotFound(true); return; }
        setRec(record);
        setNoteDraft(record.note ?? "");

        if (record.manual) return;
        const text = await readTrack(record.trackRef);
        if (cancelled) return;
        const parsed = parseGPX(text, record.fileName ?? "session.gpx");
        // Overlay persisted user metadata onto parsed meta for display
        const resolvedResort = record.resort ?? parsed.meta.resort;
        parsed.meta = {
          ...parsed.meta,
          resort: resolvedResort ? formatResortName(resolvedResort, cfg.resortAliases) : undefined,
          activity: record.activity ?? parsed.meta.activity,
          gear: record.gear ?? parsed.meta.gear,
          season: record.season ?? parsed.meta.season,
          weather: record.weather,
          snow: record.snow,
          weatherMeta: record.weatherMeta,
        };
        const analysed = await analyzeWithSettings(parsed, cfg);
        if (!cancelled) setSession(analysed);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load session");
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  const handleResortChange = async (resort: string) => {
    if (!rec) return;
    await updateSession(rec.id, { resort });
    setRec((r) => (r ? { ...r, resort } : r));
    const display = resort ? formatResortName(resort, fullSettings?.resortAliases) : undefined;
    setSession((s) => (s ? { ...s, meta: { ...s.meta, resort: display } } : s));
  };

  const handleActivityChange = async (activity: ActivityType) => {
    if (!rec) return;
    await updateSession(rec.id, { activity });
    setRec((r) => (r ? { ...r, activity } : r));
    setSession((s) => (s ? { ...s, meta: { ...s.meta, activity } } : s));
  };

  const handleGearChange = async (gearVal: string) => {
    if (!rec) return;
    const gear = gearVal.trim() || undefined;
    await updateSession(rec.id, { gear });
    setRec((r) => (r ? { ...r, gear } : r));
    setSession((s) => (s ? { ...s, meta: { ...s.meta, gear } } : s));
  };

  const handleWeatherChange = async (next: WeatherTag[], optionEdited = false) => {
    if (!rec) return;
    const weather = next.length > 0 ? next : undefined;
    const weatherMeta = weather || rec.snow?.length
      ? (optionEdited ? rec.weatherMeta : { source: "manual" as const })
      : undefined;
    if (!optionEdited) await updateSession(rec.id, { weather, weatherMeta });
    setRec((r) => (r ? { ...r, weather, weatherMeta } : r));
    setSession((s) => (s ? { ...s, meta: { ...s.meta, weather, weatherMeta } } : s));
  };

  const handleSnowChange = async (next: SnowCondition[], optionEdited = false) => {
    if (!rec) return;
    const snow = next.length > 0 ? next : undefined;
    const weatherMeta = snow || rec.weather?.length
      ? (optionEdited ? rec.weatherMeta : { source: "manual" as const })
      : undefined;
    if (!optionEdited) await updateSession(rec.id, { snow, weatherMeta });
    setRec((r) => (r ? { ...r, snow, weatherMeta } : r));
    setSession((s) => (s ? { ...s, meta: { ...s.meta, snow, weatherMeta } } : s));
  };

  const handleUnitsChange = async (next: UnitSystem) => {
    setUnits(next);
    if (fullSettings) {
      setFullSettings(await saveSettings({ units: next }));
    }
  };

  const handleMapBaseChange = async (base: MapBase) => {
    setMapBase(base);
    if (fullSettings) {
      setFullSettings(await saveSettings({ mapBase: base }));
    }
  };

  const handleShowPistesChange = async (show: boolean) => {
    setShowPistes(show);
    if (fullSettings) {
      setFullSettings(await saveSettings({ showPistes: show }));
    }
  };

  const handleDelete = async () => {
    if (!rec) return;
    if (!confirm("Delete this ski day permanently?")) return;
    if (!rec.manual && rec.trackRef) await deleteTrack(rec.trackRef);
    await deleteSession(rec.id);
    navigate(backTo, { replace: true });
  };

  if (notFound) {
    return (
      <div className="screen">
        <header className="app-header">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(backTo)}>← Back</button>
          <span className="app-title">Ski day not found</span>
        </header>
      </div>
    );
  }

  const summarySlot = rec ? (
    <>
      <div className="detail-fields" data-jump="Day details">
        <div className="detail-field">
          <label className="detail-field-label">Resort</label>
          <OptionPicker field="resort"
            value={rec.resort ?? ""}
            options={resorts}
            onOptionsChange={setResorts}
            aliases={fullSettings?.resortAliases}
            onChange={handleResortChange}
          />
        </div>
        <div className="detail-field-pair">
          <div className="detail-field">
            <label className="detail-field-label">Activity</label>
            <OptionPicker field="activity"
              value={rec.activity}
              options={activities}
              onOptionsChange={setActivities}
              onChange={handleActivityChange}
            />
          </div>
          <div className="detail-field">
            <label className="detail-field-label">Gear</label>
            <OptionPicker field="gear"
              value={rec.gear ?? ""}
              options={gears}
              onOptionsChange={setGears}
              onChange={handleGearChange}
            />
          </div>
        </div>
        <ConditionsEditor
          weather={rec.weather ?? []}
          snow={rec.snow ?? []}
          weatherOptions={weatherOptions}
          snowOptions={snowOptions}
          onWeatherChange={handleWeatherChange}
          onSnowChange={handleSnowChange}
          onWeatherOptionsChange={setWeatherOptions}
          onSnowOptionsChange={setSnowOptions}
        />
      </div>

      {session && (
        <details className="dashboard-panel summary-dashboard" data-jump="Time" open>
          <summary>
            <div className="panel-title">Time breakdown</div>
          </summary>
          <TimeBreakdownChart
            breakdown={{
              total: session.stats.totalDuration,
              skiing: session.stats.timeSkiing,
              lift: session.stats.timeOnLift,
              hiking: session.stats.timeHiking,
              idle: session.stats.timeIdle,
            }}
          />
        </details>
      )}

      <div className="note-editor" data-jump="Note">
        <div className="panel-title">Note</div>
        <div className="note-body">
          <textarea
            className="note-textarea"
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="Snow conditions, favourite trails, buddies…"
            rows={3}
          />
          {noteDraft !== (rec.note ?? "") && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={noteSaving}
              onClick={async () => {
                setNoteSaving(true);
                try {
                  await updateSession(rec.id, { note: noteDraft });
                  setRec((r) => (r ? { ...r, note: noteDraft } : r));
                } finally {
                  setNoteSaving(false);
                }
              }}
            >
              {noteSaving ? "Saving…" : "Save"}
            </button>
          )}
        </div>
      </div>
    </>
  ) : null;

  const displayResort = rec?.resort ? formatResortName(rec.resort, fullSettings?.resortAliases) : "";
  const title = rec
    ? `${formatDate(rec.startTime, rec.tzOffsetMinutes ?? 0, dateFormat)}${displayResort ? ` · ${displayResort}` : ""}`
    : "Ski Day";

  return (
    <div className="screen">
      <header className="app-header">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(backTo)}>← Back</button>
        <span className="app-title">{title}</span>
        <div className="header-actions">
          <DriveSyncPill />
          {rec?.manual && (
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(`/session/${rec.id}/edit`, { state: { from: backTo } })}>
              Edit
            </button>
          )}
          <button type="button" className="btn btn-sm btn-danger" onClick={handleDelete}>Delete</button>
        </div>
      </header>

      <SectionJumper container={bodyRef} />
      <div className="detail-body" ref={bodyRef}>
        {error && <div className="error-banner">{error}</div>}
        {rec?.manual ? (
          <ManualDetailView
            rec={rec}
            displayResort={displayResort}
            units={units}
            dateFormat={dateFormat}
            summarySlot={summarySlot}
          />
        ) : (
          <>
            {!session && !error && <div className="loading">Analyzing GPX…</div>}
            {session && rec && (
              <AnalysisView
                session={session}
                units={units}
                dateFormat={dateFormat}
                onUnitsChange={handleUnitsChange}
                summarySlot={summarySlot}
                mapBase={mapBase}
                onMapBaseChange={handleMapBaseChange}
                showPistes={showPistes}
                onShowPistesChange={handleShowPistesChange}
                trailAnalysis={trailAnalysis}
                trailStatus={trailStatus}
                onRefreshTrails={() => runTrailLookup(rec.id, session, true)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ManualDetailView({
  rec,
  displayResort,
  units,
  dateFormat,
  summarySlot,
}: {
  rec: SkiSessionRecord;
  displayResort: string;
  units: UnitSystem;
  dateFormat: "dmy" | "ymd";
  summarySlot: React.ReactNode;
}) {
  const fmt = makeFormatter(units);
  const stat = (label: string, value: string) => (
    <div className="manual-stat">
      <span className="manual-stat-label">{label}</span>
      <span className="manual-stat-value">{value || "—"}</span>
    </div>
  );

  return (
    <div className="dashboard" data-jump="Overview">
      <div className="card">
        <div className="manual-stats-grid" style={{ padding: 16 }}>
          {stat("Date", `${formatDate(rec.startTime, rec.tzOffsetMinutes ?? 0, dateFormat)} ${formatClockHM(rec.startTime, rec.tzOffsetMinutes ?? 0)}`)}
          {stat("Resort", displayResort)}
          {stat("Season", rec.season ?? "")}
          {stat("Activity", formatActivityLabel(rec.activity))}
          {stat("Gear", rec.gear ?? "")}
          {stat("Weather", formatWeatherList(rec.weather))}
          {stat("Snow", formatSnowCondition(rec.snow))}
          {stat("Runs", String(rec.runCount))}
          {stat("Vertical drop", rec.totalVerticalDrop ? fmt.vertical(rec.totalVerticalDrop) : "")}
          {stat("Ski distance", rec.skiDistance ? fmt.distance(rec.skiDistance) : "")}
          {stat("Max speed", rec.maxSpeed ? fmt.speed(rec.maxSpeed) : "")}
          {stat("Total time", rec.totalDuration ? formatDuration(rec.totalDuration, true) : "")}
          {stat("Skiing time", rec.timeSkiing ? formatDurationHM(rec.timeSkiing) : "")}
        </div>
        {summarySlot}
      </div>
    </div>
  );
}
