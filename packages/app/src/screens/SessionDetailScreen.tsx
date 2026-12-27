import { usePageScroll } from "../usePageScroll";
import { OptionPicker } from "../components/OptionPicker";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type {
  ActivityType,
  NamedTrailStat,
  ResortSplitEntry,
  SessionTrailAnalysis,
  SkiSession,
  SnowCondition,
  UnitSystem,
  WeatherTag,
} from "@skinalyzer/core";
import {
  detectOsmPrimaryResort,
  formatDate,
  formatResortName,
  formatResortSplit,
  matchSessionToTrailMap,
  normalizeResortName,
  makeFormatter,
  parseGPX,
  resolveSessionResortShares,
} from "@skinalyzer/core";
import { AnalysisView, SummaryPanel, TimeBreakdownChart, type MapBase } from "@skinalyzer/ui";
import {
  addResortOption,
  deleteSession,
  getResolvedActivities,
  getResolvedBoots,
  getResolvedGears,
  getResolvedSnowOptions,
  getResolvedWeatherOptions,
  getSettings,
  listSessions,
  loadDb,
  onDbChanged,
  saveSettings,
  updateSession,
} from "../data/db";
import { deleteTrack, readTrack } from "../data/trackStore";
import { analyzeWithSettings } from "../data/analyze";
import { computeAndPersistSessionTrails, loadTrailMapForSession } from "../data/trailMap";
import { ConditionsEditor } from "../components/ConditionsEditor";
import { ResortSplitEditor } from "../components/ResortSplitEditor";
import { SectionJumper } from "../components/SectionJumper";
import { DriveSyncPill } from "../components/DriveSyncPill";
import { withRecords, type SessionRow } from "../data/filter";
import { RecordLabels } from "../components/RecordLabels";
import type { Settings } from "../data/model";

function getTrackRow(id: string) {
  return withRecords(listSessions()).find(row => row.id === id);
}

export function SessionDetailScreen() {
  const { id } = useParams<{ id: string }>();
  return <TrackDetail key={id} id={id} />;
}

function TrackDetail({ id }: { id?: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const backTo = location.state?.from ?? "/";
  const initialRunIndex = (() => {
    const raw = searchParams.get("run");
    if (!raw) return null;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : null;
  })();
  const [rec, setRec] = useState<SessionRow | null>(null);
  const [session, setSession] = useState<SkiSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bodyRef = usePageScroll(Boolean(rec && (rec.manual || session || error)));
  const [notFound, setNotFound] = useState(false);
  const [units, setUnits] = useState<UnitSystem>("imperial");
  const [dateFormat, setDateFormat] = useState<"dmy" | "ymd">("ymd");
  const [resorts, setResorts] = useState<string[]>([]);
  const [activities, setActivities] = useState<string[]>([]);
  const [gears, setGears] = useState<string[]>([]);
  const [bootsOptions, setBootsOptions] = useState<string[]>([]);
  const [weatherOptions, setWeatherOptions] = useState<string[]>([]);
  const [snowOptions, setSnowOptions] = useState<string[]>([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [mapBase, setMapBase] = useState<MapBase>("topo");
  const [showPistes, setShowPistes] = useState(true);
  const [fullSettings, setFullSettings] = useState<Settings | null>(null);
  const [trailAnalysis, setTrailAnalysis] = useState<SessionTrailAnalysis | null>(null);
  const [trailStatus, setTrailStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [resortAutoBusy, setResortAutoBusy] = useState(false);
  const [resortAutoError, setResortAutoError] = useState<string | null>(null);

  // Sync and other tabs can change the choices while this screen stays open.
  // Leave unsaved note text alone, and keep the top SummaryPanel metadata in sync with rec.
  useEffect(() => onDbChanged(() => {
    if (!id) return;
    const record = getTrackRow(id);
    if (record) setRec(record);
    void getSettings().then(cfg => {
      setFullSettings(cfg);
      setResorts(cfg.resorts);
      setActivities(getResolvedActivities(cfg, listSessions()));
      setGears(getResolvedGears(cfg, listSessions()));
      setBootsOptions(getResolvedBoots(cfg, listSessions()));
      setWeatherOptions(getResolvedWeatherOptions(cfg));
      setSnowOptions(getResolvedSnowOptions(cfg));
      if (record) {
        const displayResort = formatResortSplit(
          record.resort,
          resolveSessionResortShares(record),
          cfg.resortAliases,
        ) || undefined;
        setSession((s) => (s ? {
          ...s,
          meta: {
            ...s.meta,
            resort: displayResort,
            activity: record.activity ?? s.meta.activity,
            gear: record.gear,
            boots: record.boots,
            season: record.season ?? s.meta.season,
            weather: record.weather,
            snow: record.snow,
            weatherMeta: record.weatherMeta,
          },
        } : s));
      }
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
        setBootsOptions(getResolvedBoots(cfg, listSessions()));
        setWeatherOptions(getResolvedWeatherOptions(cfg));
        setSnowOptions(getResolvedSnowOptions(cfg));
        setMapBase(cfg.mapBase ?? "topo");
        setShowPistes(cfg.showPistes ?? true);

        const record = getTrackRow(id);
        if (!record) { setNotFound(true); return; }
        setRec(record);
        setNoteDraft(record.note ?? "");

        if (record.manual) return;
        const text = await readTrack(record.trackRef);
        if (cancelled) return;
        const parsed = parseGPX(text, record.fileName ?? "session.gpx");
        // Overlay persisted user metadata onto parsed meta for display
        const resolvedResort = record.resort ?? parsed.meta.resort;
        const formattedResort = formatResortSplit(
          resolvedResort,
          resolveSessionResortShares(record),
          cfg.resortAliases,
        ) || undefined;
        parsed.meta = {
          ...parsed.meta,
          resort: formattedResort,
          activity: record.activity ?? parsed.meta.activity,
          gear: record.gear ?? parsed.meta.gear,
          boots: record.boots ?? parsed.meta.boots,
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

  const handleResortSave = async (resort: string, resortSplits: ResortSplitEntry[]) => {
    if (!rec) return;
    setResortAutoError(null);
    const normResort = resort ? normalizeResortName(resort) : "";
    const normSplits = resortSplits
      .map((s) => ({ resort: normalizeResortName(s.resort), fraction: s.fraction }))
      .filter((s) => s.resort && s.fraction > 0);
    const nextResortsToAdd = new Set<string>();
    if (normResort) nextResortsToAdd.add(normResort);
    for (const s of normSplits) nextResortsToAdd.add(s.resort);
    let latestResorts = resorts;
    for (const name of nextResortsToAdd) {
      latestResorts = await addResortOption(name);
    }
    setResorts(latestResorts);
    await updateSession(rec.id, { resort: normResort, resortSplits: normSplits });
    const nextRec: SessionRow = { ...rec, resort: normResort, resortSplits: normSplits };
    setRec(nextRec);
    const display =
      formatResortSplit(normResort, resolveSessionResortShares(nextRec), fullSettings?.resortAliases) || undefined;
    setSession((s) => (s ? { ...s, meta: { ...s.meta, resort: display } } : s));
  };

  const handleResortAutoCalculate = async () => {
    if (!rec || !session || resortAutoBusy) return;
    setResortAutoBusy(true);
    setResortAutoError(null);
    setTrailStatus("loading");
    try {
      const map = await loadTrailMapForSession(session, true);
      if (!map) {
        setTrailStatus("error");
        setResortAutoError("Could not reach OpenStreetMap mirrors. Try again when online.");
        return;
      }
      const analysis = matchSessionToTrailMap(session, map);
      const primary = analysis.resortBreakdown?.[0]?.resort ?? detectOsmPrimaryResort(session, map);
      const toAdd = new Set<string>([primary]);
      for (const b of analysis.resortBreakdown ?? []) toAdd.add(b.resort);
      let latestResorts = resorts;
      for (const name of toAdd) {
        if (name) latestResorts = await addResortOption(name);
      }
      setResorts(latestResorts);
      await updateSession(rec.id, {
        resort: primary,
        resortSplits: undefined,
        trailAnalysis: analysis,
      });
      setTrailAnalysis(analysis);
      setTrailStatus("ready");
      setRec((r) => {
        if (!r) return r;
        const next: SessionRow = { ...r, resort: primary, trailAnalysis: analysis };
        delete next.resortSplits;
        return next;
      });
      const display =
        formatResortSplit(primary, analysis.resortBreakdown, fullSettings?.resortAliases) || undefined;
      setSession((s) => (s ? { ...s, meta: { ...s.meta, resort: display } } : s));
    } catch {
      setTrailStatus("error");
      setResortAutoError("Auto-calculation failed. Try again.");
    } finally {
      setResortAutoBusy(false);
    }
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

  const handleBootsChange = async (bootsVal: string) => {
    if (!rec) return;
    const boots = bootsVal.trim() || undefined;
    await updateSession(rec.id, { boots });
    setRec((r) => (r ? { ...r, boots } : r));
    setSession((s) => (s ? { ...s, meta: { ...s.meta, boots } } : s));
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
    if (!confirm("Delete this track permanently?")) return;
    if (!rec.manual && rec.trackRef) await deleteTrack(rec.trackRef);
    await deleteSession(rec.id);
    navigate(backTo, { replace: true });
  };

  if (notFound) {
    return (
      <div className="screen">
        <header className="app-header">
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(backTo)}>← Back</button>
          <span className="app-title">Track not found</span>
        </header>
      </div>
    );
  }

  const openResort = (name: string) => {
    const official = normalizeResortName(name);
    if (!official || !rec) return;
    navigate(`/resorts/${encodeURIComponent(official)}`, {
      state: { from: `/session/${rec.id}`, fromLabel: "Track" },
    });
  };

  const recordLabels = rec?.record ? <RecordLabels record={rec.record} /> : "None";
  const summarySlot = rec ? (
    <>
      <div className="detail-fields" data-jump="Track details">
        <ResortSplitEditor
          resort={rec.resort ?? ""}
          resortSplits={rec.resortSplits}
          autoBreakdown={(trailAnalysis ?? rec.trailAnalysis)?.resortBreakdown}
          options={resorts}
          onOptionsChange={setResorts}
          aliases={fullSettings?.resortAliases}
          canAutoCalculate={!rec.manual && Boolean(session)}
          autoCalculating={resortAutoBusy}
          onSave={handleResortSave}
          onAutoCalculate={handleResortAutoCalculate}
          onOpenResort={openResort}
        />
        {resortAutoError && <div className="resort-split-error">{resortAutoError}</div>}
        <div className="detail-field">
          <label className="detail-field-label">Activity</label>
          <OptionPicker field="activity"
            value={rec.activity}
            options={activities}
            onOptionsChange={setActivities}
            onChange={handleActivityChange}
          />
        </div>
        <div className="detail-field-pair">
          <div className="detail-field">
            <label className="detail-field-label">Gear</label>
            <OptionPicker field="gear"
              value={rec.gear ?? ""}
              options={gears}
              onOptionsChange={setGears}
              onChange={handleGearChange}
            />
          </div>
          <div className="detail-field">
            <label className="detail-field-label">Boots</label>
            <OptionPicker field="boots"
              value={rec.boots ?? ""}
              options={bootsOptions}
              onOptionsChange={setBootsOptions}
              onChange={handleBootsChange}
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

  const activeTrailAnalysis = trailAnalysis ?? rec?.trailAnalysis;
  const effectiveShares = rec
    ? resolveSessionResortShares({ ...rec, trailAnalysis: activeTrailAnalysis })
    : null;
  const displayResort = rec
    ? formatResortSplit(rec.resort, effectiveShares, fullSettings?.resortAliases)
    : "";
  const resortSlot = (() => {
    if (!rec) return null;
    if (effectiveShares && effectiveShares.length >= 2) {
      const sorted = [...effectiveShares].sort((a, b) => b.fraction - a.fraction);
      const total = sorted.reduce((s, r) => s + Math.max(0, r.fraction), 0);
      const exact = sorted.map((r) => (total > 0 ? (Math.max(0, r.fraction) / total) * 100 : 0));
      const floors = exact.map((x) => Math.floor(x));
      const rem = 100 - floors.reduce((s, x) => s + x, 0);
      const order = exact.map((x, i) => ({ i, frac: x - floors[i] })).sort((a, b) => b.frac - a.frac);
      for (let k = 0; k < rem && k < order.length; k++) floors[order[k].i] += 1;
      return (
        <span className="resort-inline-links">
          {sorted.map((s, i) => {
            const official = normalizeResortName(s.resort);
            const label = formatResortName(s.resort, fullSettings?.resortAliases);
            return (
              <span key={official}>
                {i > 0 && <span className="muted"> / </span>}
                <button
                  type="button"
                  className="resort-inline-link"
                  title={`Open ${label} resort page`}
                  onClick={() => openResort(official)}
                >
                  {label} {floors[i]}%
                </button>
              </span>
            );
          })}
        </span>
      );
    }
    const single = rec.resort ? normalizeResortName(rec.resort) : "";
    if (!single) return "—";
    const label = formatResortName(single, fullSettings?.resortAliases);
    return (
      <button
        type="button"
        className="resort-inline-link"
        title={`Open ${label} resort page`}
        onClick={() => openResort(single)}
      >
        {label}
      </button>
    );
  })();
  const displaySession = useMemo(
    () => (session ? { ...session, meta: { ...session.meta, resort: displayResort || session.meta.resort } } : null),
    [session, displayResort],
  );
  const title = rec
    ? `${formatDate(rec.startTime, rec.tzOffsetMinutes ?? 0, dateFormat)}${displayResort ? ` · ${displayResort}` : ""}`
    : "Track";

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
        {rec && (rec.manual || error) ? (
          <div className="dashboard" data-jump="Overview">
            <SummaryPanel
              session={{ ...rec, resort: displayResort }}
              trailAnalysis={trailAnalysis ?? rec.trailAnalysis}
              fmt={makeFormatter(units)}
              dateFormat={dateFormat}
              record={recordLabels}
              resortSlot={resortSlot}
            >
              {summarySlot}
            </SummaryPanel>
          </div>
        ) : (
          <>
            {!session && !error && <div className="loading">Analyzing GPX…</div>}
            {displaySession && rec && (
              <AnalysisView
                session={displaySession}
                units={units}
                dateFormat={dateFormat}
                onUnitsChange={handleUnitsChange}
                record={recordLabels}
                resortSlot={resortSlot}
                summarySlot={summarySlot}
                mapBase={mapBase}
                onMapBaseChange={handleMapBaseChange}
                showPistes={showPistes}
                onShowPistesChange={handleShowPistesChange}
                trailAnalysis={trailAnalysis}
                trailStatus={trailStatus}
                onRefreshTrails={() => runTrailLookup(rec.id, displaySession, true)}
                initialRunIndex={initialRunIndex}
                onSelectTrail={(trail: NamedTrailStat) => {
                  const targetName = trail.baseName ?? trail.name;
                  const resortParam = rec.resort ? normalizeResortName(rec.resort) : "";
                  const qs = resortParam ? `?resort=${encodeURIComponent(resortParam)}` : "";
                  navigate(`/trails/${encodeURIComponent(targetName)}${qs}`, {
                    state: { from: `/session/${rec.id}`, fromLabel: "Track" },
                  });
                }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
