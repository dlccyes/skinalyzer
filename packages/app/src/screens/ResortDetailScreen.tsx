import { usePageScroll } from "../usePageScroll";
import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import {
  aggregateTrailAnalyses,
  computeAvgPitchDeg,
  formatDate,
  formatDurationHM,
  formatResortName,
  lookupDefaultResortLocation,
  makeFormatter,
  normalizeResortName,
  resolveResortLocation,
  resolveSessionResortShares,
} from "@skinalyzer/core";
import { MultiDayHeatmap, TimeBreakdownChart, TrailBreakdownPanel, type HeatmapTrackInput } from "@skinalyzer/ui";
import { getSettings, loadDb, onDbChanged, saveSettings } from "../data/db";
import { loadHeatmapTracks } from "../data/heatmapTracks";
import { backfillMissingTrailAnalyses, needsTrailBackfill } from "../data/trailMap";
import type { Settings, SkiSessionRecord } from "../data/model";
import { SectionJumper } from "../components/SectionJumper";
import { DriveSyncPill } from "../components/DriveSyncPill";
import { ResortRatingCard } from "../components/ResortRatingCard";
import type { ResortRating } from "../data/resortRatings";

export function ResortDetailScreen() {
  const { name } = useParams<{ name: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state as { from?: string; fromLabel?: string } | null) ?? null;
  const backTo = navState?.from ?? "/resorts";
  const backLabel = navState?.fromLabel ?? "Resorts";
  const officialName = useMemo(
    () => normalizeResortName(decodeURIComponent(name ?? "")),
    [name],
  );

  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const bodyRef = usePageScroll(Boolean(settings));
  const [aliasDraft, setAliasDraft] = useState("");
  const [editingAlias, setEditingAlias] = useState(false);
  const [aliasSaving, setAliasSaving] = useState(false);
  const [locationDraft, setLocationDraft] = useState("");
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationSaving, setLocationSaving] = useState(false);
  const [trailMatchBusy, setTrailMatchBusy] = useState<{ done: number; total: number } | null>(null);
  const [heatmapSeason, setHeatmapSeason] = useState<string>("");
  const [heatmapTracks, setHeatmapTracks] = useState<HeatmapTrackInput[]>([]);
  const [heatmapProgress, setHeatmapProgress] = useState<{ done: number; total: number } | null>(null);

  const reload = async () => {
    const [doc, cfg] = await Promise.all([loadDb(), getSettings()]);
    setSessions([...doc.sessions]);
    setSettings({ ...cfg });
    setAliasDraft(cfg.resortAliases?.[officialName] ?? "");
    setLocationDraft(resolveResortLocation(officialName, cfg.resortLocations));
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!cancelled) await reload();
    })();
    const unsub = onDbChanged(() => { void reload(); });
    return () => { cancelled = true; unsub(); };
  }, [officialName]);

  const resortSessions = useMemo(
    () =>
      sessions
        .filter((s) => {
          const shares = resolveSessionResortShares(s);
          if (shares && shares.length >= 2) {
            return shares.some((b) => normalizeResortName(b.resort) === officialName);
          }
          return Boolean(s.resort && normalizeResortName(s.resort) === officialName);
        })
        .sort((a, b) => b.startTime - a.startTime),
    [sessions, officialName],
  );

  const shareFor = (s: SkiSessionRecord) => {
    const shares = resolveSessionResortShares(s);
    if (!shares || shares.length < 2) return null;
    const hit = shares.find((b) => normalizeResortName(b.resort) === officialName);
    if (!hit) return null;
    const totalVert = shares.reduce((acc, b) => acc + b.verticalDropM, 0);
    const totalDist = shares.reduce((acc, b) => acc + b.skiDistanceM, 0);
    const totalDur = shares.reduce((acc, b) => acc + b.durationSec, 0);
    const totalSki = shares.reduce((acc, b) => acc + b.skiTimeSec, 0);
    const totalLift = shares.reduce((acc, b) => acc + b.liftTimeSec, 0);
    return {
      fraction: hit.fraction,
      totalDuration: totalDur > 0 ? s.totalDuration * (hit.durationSec / totalDur) : s.totalDuration * hit.fraction,
      timeSkiing: totalSki > 0 ? s.timeSkiing * (hit.skiTimeSec / totalSki) : s.timeSkiing * hit.fraction,
      timeOnLift: totalLift > 0 ? s.timeOnLift * (hit.liftTimeSec / totalLift) : s.timeOnLift * hit.fraction,
      timeHiking: (s.timeHiking ?? 0) * hit.fraction,
      timeIdle: s.timeIdle * hit.fraction,
      totalVerticalDrop: totalVert > 0 ? s.totalVerticalDrop * (hit.verticalDropM / totalVert) : s.totalVerticalDrop * hit.fraction,
      totalVerticalGain: s.totalVerticalGain * hit.fraction,
      hikeVerticalGain: (s.hikeVerticalGain ?? 0) * hit.fraction,
      skiDistance: totalDist > 0 ? s.skiDistance * (hit.skiDistanceM / totalDist) : s.skiDistance * hit.fraction,
      runCount: hit.runs,
      liftCount: hit.lifts,
    };
  };

  const stats = useMemo(() => {
    let totalDuration = 0;
    let timeSkiing = 0;
    let timeOnLift = 0;
    let timeHiking = 0;
    let timeIdle = 0;
    let totalVerticalDrop = 0;
    let totalVerticalGain = 0;
    let hikeVerticalGain = 0;
    let skiDistance = 0;
    let runCount = 0;
    let liftCount = 0;
    let hikeCount = 0;
    let maxSpeed = 0;
    let maxPitchDeg = 0;
    let maxAlt = -Infinity;
    let minAlt = Infinity;
    let longestRunVert = 0;
    let longestRunDist = 0;
    let weightedAvgSpdNum = 0;
    let weightedAvgSpdDen = 0;

    for (const s of resortSessions) {
      const sh = shareFor(s);
      const sVert = sh ? sh.totalVerticalDrop : s.totalVerticalDrop;
      const sDist = sh ? sh.skiDistance : s.skiDistance;
      totalDuration += sh ? sh.totalDuration : s.totalDuration;
      timeSkiing += sh ? sh.timeSkiing : s.timeSkiing;
      timeOnLift += sh ? sh.timeOnLift : s.timeOnLift;
      timeHiking += sh ? sh.timeHiking : (s.timeHiking ?? 0);
      timeIdle += sh ? sh.timeIdle : s.timeIdle;
      totalVerticalDrop += sVert;
      totalVerticalGain += sh ? sh.totalVerticalGain : s.totalVerticalGain;
      hikeVerticalGain += sh ? sh.hikeVerticalGain : (s.hikeVerticalGain ?? 0);
      skiDistance += sDist;
      runCount += sh ? sh.runCount : s.runCount;
      liftCount += sh ? sh.liftCount : s.liftCount;
      hikeCount += s.hikeCount ?? 0;
      if (s.maxSpeed > maxSpeed) maxSpeed = s.maxSpeed;
      if (s.maxPitchDeg > maxPitchDeg) maxPitchDeg = s.maxPitchDeg;
      if (s.maxAlt > 0 && s.maxAlt > maxAlt) maxAlt = s.maxAlt;
      if (s.minAlt > 0 && s.minAlt < minAlt) minAlt = s.minAlt;
      if (s.longestRunVert > longestRunVert) longestRunVert = s.longestRunVert;
      if (s.longestRunDist > longestRunDist) longestRunDist = s.longestRunDist;
      if (s.avgSkiSpeed > 0 && sDist > 0) {
        weightedAvgSpdNum += sDist;
        weightedAvgSpdDen += sDist / s.avgSkiSpeed;
      }
    }

    return {
      days: resortSessions.length,
      totalDuration,
      timeSkiing,
      timeOnLift,
      timeHiking,
      timeIdle,
      totalVerticalDrop,
      totalVerticalGain,
      hikeVerticalGain,
      skiDistance,
      runCount,
      liftCount,
      hikeCount,
      maxSpeed,
      maxPitchDeg,
      avgPitchDeg: computeAvgPitchDeg(totalVerticalDrop, skiDistance),
      avgSkiSpeed: weightedAvgSpdDen > 0 ? weightedAvgSpdNum / weightedAvgSpdDen : 0,
      maxAlt: Number.isFinite(maxAlt) ? maxAlt : 0,
      minAlt: Number.isFinite(minAlt) ? minAlt : 0,
      longestRunVert,
      longestRunDist,
    };
  }, [resortSessions]);

  const bySeason = useMemo(() => {
    const map = new Map<string, { season: string; days: number; vertical: number; runs: number; maxSpeed: number }>();
    for (const s of resortSessions) {
      const sh = shareFor(s);
      const season = s.season ?? "Unknown";
      const cur = map.get(season) ?? { season, days: 0, vertical: 0, runs: 0, maxSpeed: 0 };
      cur.days += 1;
      cur.vertical += sh ? sh.totalVerticalDrop : s.totalVerticalDrop;
      cur.runs += sh ? sh.runCount : s.runCount;
      if (s.maxSpeed > cur.maxSpeed) cur.maxSpeed = s.maxSpeed;
      map.set(season, cur);
    }
    return [...map.values()].sort((a, b) => b.season.localeCompare(a.season));
  }, [resortSessions, officialName]);

  const gpxSessions = useMemo(() => resortSessions.filter((s) => !s.manual && !!s.trackRef), [resortSessions]);
  const gpxSeasons = useMemo(
    () => [...new Set(gpxSessions.map((s) => s.season).filter((v): v is string => !!v))].sort().reverse(),
    [gpxSessions],
  );
  const heatmapSessions = useMemo(
    () => (heatmapSeason ? gpxSessions.filter((s) => s.season === heatmapSeason) : gpxSessions),
    [gpxSessions, heatmapSeason],
  );

  useEffect(() => {
    setHeatmapSeason("");
  }, [officialName]);

  useEffect(() => {
    if (!settings || heatmapSessions.length === 0) {
      setHeatmapTracks([]);
      setHeatmapProgress(null);
      return;
    }
    const signal = { cancelled: false };
    setHeatmapProgress({ done: 0, total: heatmapSessions.length });
    void loadHeatmapTracks(
      heatmapSessions,
      settings,
      (loaded, done, total) => {
        if (signal.cancelled) return;
        setHeatmapTracks(loaded);
        setHeatmapProgress(done < total ? { done, total } : null);
      },
      signal,
      officialName,
    ).then((loaded) => {
      if (!signal.cancelled) {
        setHeatmapTracks(loaded);
        setHeatmapProgress(null);
      }
    });
    return () => { signal.cancelled = true; };
  }, [heatmapSessions, settings, officialName]);

  const matchedDays = useMemo(() => gpxSessions.filter((s) => !!s.trailAnalysis), [gpxSessions]);
  const backfillCount = useMemo(() => gpxSessions.filter(needsTrailBackfill).length, [gpxSessions]);
  const unmatchedCount = gpxSessions.length - matchedDays.length;
  const trailAnalysis = useMemo(
    () =>
      matchedDays.length > 0
        ? aggregateTrailAnalyses(
            matchedDays.map((s) => ({
              trailAnalysis: s.trailAnalysis,
              officialResort: s.resort ? normalizeResortName(s.resort) : undefined,
              startTime: s.startTime,
            })),
            { filterResort: officialName },
          )
        : null,
    [matchedDays, officialName],
  );

  const fmt = useMemo(() => makeFormatter(settings?.units ?? "imperial"), [settings?.units]);
  const dateFormat = settings?.dateFormat ?? "ymd";
  const currentAlias = settings?.resortAliases?.[officialName]?.trim() || "";
  const defaultLocation = lookupDefaultResortLocation(officialName);
  const customLocation = settings?.resortLocations?.[officialName]?.trim() || "";
  const resolvedLocation = resolveResortLocation(officialName, settings?.resortLocations);
  const displayName = formatResortName(officialName, settings?.resortAliases);

  const handleSaveAlias = async () => {
    if (!settings) return;
    setAliasSaving(true);
    try {
      const nextAliases = { ...(settings.resortAliases ?? {}) };
      const trimmed = aliasDraft.trim();
      if (!trimmed || trimmed.toLowerCase() === officialName.toLowerCase()) {
        delete nextAliases[officialName];
      } else {
        nextAliases[officialName] = trimmed;
      }
      await saveSettings({ resortAliases: nextAliases }, { markDirty: true });
      setAliasDraft(nextAliases[officialName] ?? "");
      setEditingAlias(false);
    } finally {
      setAliasSaving(false);
    }
  };

  const handleSaveLocation = async () => {
    if (!settings) return;
    setLocationSaving(true);
    try {
      const nextLocations = { ...(settings.resortLocations ?? {}) };
      const trimmed = locationDraft.trim();
      if (!trimmed || trimmed.toLowerCase() === defaultLocation.toLowerCase()) {
        delete nextLocations[officialName];
      } else {
        nextLocations[officialName] = trimmed;
      }
      await saveSettings(
        { resortLocations: Object.keys(nextLocations).length > 0 ? nextLocations : undefined },
        { markDirty: true },
      );
      setLocationDraft(nextLocations[officialName] ?? defaultLocation);
      setEditingLocation(false);
    } finally {
      setLocationSaving(false);
    }
  };

  const handleSaveRating = async (nextRating: ResortRating | undefined) => {
    if (!settings) return;
    const nextRatings = { ...(settings.resortRatings ?? {}) };
    if (!nextRating) {
      delete nextRatings[officialName];
    } else {
      nextRatings[officialName] = nextRating;
    }
    await saveSettings(
      { resortRatings: Object.keys(nextRatings).length > 0 ? nextRatings : undefined },
      { markDirty: true },
    );
  };

  const handleBackfill = async () => {
    if (trailMatchBusy || backfillCount <= 0) return;
    setTrailMatchBusy({ done: 0, total: backfillCount });
    try {
      await backfillMissingTrailAnalyses(gpxSessions, (done, total) => {
        setTrailMatchBusy({ done, total });
      });
      await reload();
    } finally {
      setTrailMatchBusy(null);
    }
  };

  return (
    <div className="screen">
      <header className="app-header">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(backTo)}>
          ← {backLabel}
        </button>
        <span className="app-title">{displayName}</span>
        <div className="header-actions">
          <DriveSyncPill />
        </div>
      </header>

      <SectionJumper container={bodyRef} />
      <div className="tab-screen-body resort-detail-body" ref={bodyRef}>
        {/* Official name, location & user alias card */}
        <div className="card resort-identity-card" data-jump="Overview">
          <div className="resort-identity-row">
            <div>
              <div className="resort-identity-name">{displayName}</div>
              <div className="resort-identity-sub">
                Official name: <b>{officialName}</b>
                {" · Location: "}
                <b>{resolvedLocation || "Unknown"}</b>
                {currentAlias ? ` · Alias: "${currentAlias}"` : " · No alias set"}
              </div>
            </div>
            <div className="resort-identity-actions">
              {!editingLocation && (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => {
                    setLocationDraft(resolvedLocation);
                    setEditingLocation(true);
                    setEditingAlias(false);
                  }}
                >
                  {resolvedLocation ? "Edit location" : "+ Set location"}
                </button>
              )}
              {!editingAlias && (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost"
                  onClick={() => {
                    setAliasDraft(currentAlias);
                    setEditingAlias(true);
                    setEditingLocation(false);
                  }}
                >
                  {currentAlias ? "Edit alias" : "+ Set alias"}
                </button>
              )}
            </div>
          </div>
          {editingLocation && (
            <div className="resort-alias-form">
              <input
                type="text"
                className="site-select"
                value={locationDraft}
                onChange={(e) => setLocationDraft(e.target.value)}
                placeholder="US state or country (e.g. California, Utah, Japan)"
                aria-label="Resort location (US state or country)"
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={locationSaving}
                onClick={handleSaveLocation}
              >
                {locationSaving ? "Saving…" : "Save"}
              </button>
              {customLocation && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={locationSaving}
                  onClick={() => {
                    setLocationDraft(defaultLocation);
                    void (async () => {
                      if (!settings) return;
                      const nextLocations = { ...(settings.resortLocations ?? {}) };
                      delete nextLocations[officialName];
                      await saveSettings(
                        { resortLocations: Object.keys(nextLocations).length > 0 ? nextLocations : undefined },
                        { markDirty: true },
                      );
                      setEditingLocation(false);
                    })();
                  }}
                >
                  {defaultLocation ? "Reset" : "Clear"}
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setEditingLocation(false)}
              >
                Cancel
              </button>
            </div>
          )}
          {editingAlias && (
            <div className="resort-alias-form">
              <input
                type="text"
                className="site-select"
                value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)}
                placeholder={`Display alias for ${officialName} (e.g. Palisades)`}
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={aliasSaving}
                onClick={handleSaveAlias}
              >
                {aliasSaving ? "Saving…" : "Save"}
              </button>
              {currentAlias && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={aliasSaving}
                  onClick={() => {
                    setAliasDraft("");
                    void (async () => {
                      if (!settings) return;
                      const nextAliases = { ...(settings.resortAliases ?? {}) };
                      delete nextAliases[officialName];
                      await saveSettings({ resortAliases: nextAliases });
                      setEditingAlias(false);
                    })();
                  }}
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setEditingAlias(false)}
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {/* Resort rating card (editable, works even before sessions exist) */}
        {settings && (
          <ResortRatingCard
            rating={settings.resortRatings?.[officialName]}
            onSave={handleSaveRating}
          />
        )}

        {resortSessions.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">No sessions found for {officialName}</div>
          </div>
        ) : (
          <>
            {/* KPI summary grid */}
            <div className="card">
              <div className="stat-grid resort-stat-grid">
                <div className="stat">
                  <div className="stat-value">{stats.days}</div>
                  <div className="stat-label">Ski days</div>
                  <div className="stat-sub">{bySeason.length} {bySeason.length === 1 ? "season" : "seasons"}</div>
                </div>
                <div className="stat">
                  <div className="stat-value">{fmt.vertical(stats.totalVerticalDrop)}</div>
                  <div className="stat-label">Total vertical</div>
                  <div className="stat-sub">{fmt.vertical(stats.totalVerticalDrop / Math.max(1, stats.days))} / day</div>
                </div>
                <div className="stat">
                  <div className="stat-value">{stats.runCount}</div>
                  <div className="stat-label">Total runs</div>
                  <div className="stat-sub">{stats.liftCount} lifts</div>
                </div>
                <div className="stat">
                  <div className="stat-value">{fmt.distance(stats.skiDistance, 1)}</div>
                  <div className="stat-label">Ski distance</div>
                  <div className="stat-sub">{fmt.distance(stats.skiDistance / Math.max(1, stats.days), 1)} / day</div>
                </div>
                <div className="stat">
                  <div className="stat-value fast-val">{stats.maxSpeed > 0 ? fmt.speed(stats.maxSpeed) : "—"}</div>
                  <div className="stat-label">Max speed</div>
                  <div className="stat-sub">{stats.avgSkiSpeed > 0 ? `avg ${fmt.speed(stats.avgSkiSpeed)}` : ""}</div>
                </div>
                <div className="stat">
                  <div className="stat-value">{stats.maxPitchDeg > 0 ? fmt.pitch(stats.maxPitchDeg) : "—"}</div>
                  <div className="stat-label">Max run pitch</div>
                  <div className="stat-sub">
                    {stats.avgPitchDeg > 0 ? `avg ${fmt.pitch(stats.avgPitchDeg)}` : stats.maxPitchDeg > 0 ? "steepest 15 m" : ""}
                  </div>
                </div>
                <div className="stat">
                  <div className="stat-value">{formatDurationHM(stats.totalDuration)}</div>
                  <div className="stat-label">Total time</div>
                  <div className="stat-sub">{formatDurationHM(stats.totalDuration / stats.days)} / day</div>
                </div>
                <div className="stat">
                  <div className="stat-value">{formatDurationHM(stats.timeSkiing)}</div>
                  <div className="stat-label">Skiing time</div>
                  <div className="stat-sub">{formatDurationHM(stats.timeSkiing / stats.days)} / day</div>
                </div>
                <div className="stat">
                  <div className="stat-value">{stats.longestRunVert > 0 ? fmt.vertical(stats.longestRunVert) : "—"}</div>
                  <div className="stat-label">Biggest run</div>
                  <div className="stat-sub">{stats.longestRunDist > 0 ? fmt.distance(stats.longestRunDist, 1) : ""}</div>
                </div>
                <div className="stat">
                  <div className="stat-value">{stats.maxAlt > 0 ? fmt.altitude(stats.maxAlt) : "—"}</div>
                  <div className="stat-label">Peak altitude</div>
                  <div className="stat-sub">{stats.minAlt > 0 ? `min ${fmt.altitude(stats.minAlt)}` : ""}</div>
                </div>
                {stats.hikeCount > 0 && (
                  <div className="stat">
                    <div className="stat-value hike-val">{formatDurationHM(stats.timeHiking)}</div>
                    <div className="stat-label">Hiking / bootpack</div>
                    <div className="stat-sub">
                      {stats.hikeCount} {stats.hikeCount === 1 ? "hike" : "hikes"} · +{fmt.vertical(stats.hikeVerticalGain)}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Resort Heatmap */}
            {gpxSessions.length > 0 && (
              <div className="card resort-heatmap-card" data-jump="Heatmap">
                <div className="panel-title resort-heatmap-head">
                  <span>Heatmap</span>
                  <span className="count">
                    {heatmapProgress
                      ? `Loading ${heatmapProgress.done}/${heatmapProgress.total} days…`
                      : `${heatmapTracks.length} ${heatmapTracks.length === 1 ? "day" : "days"}`}
                  </span>
                  <div className="resort-heatmap-actions">
                    {gpxSeasons.length > 1 && (
                      <select
                        className="site-select resort-heatmap-season"
                        value={heatmapSeason}
                        onChange={(e) => setHeatmapSeason(e.target.value)}
                        aria-label="Filter heatmap by season"
                      >
                        <option value="">All seasons</option>
                        {gpxSeasons.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => navigate(`/heatmap?resort=${encodeURIComponent(officialName)}`)}
                    >
                      Full screen ↗
                    </button>
                  </div>
                </div>
                <div className="resort-heatmap-body">
                  <MultiDayHeatmap
                    tracks={heatmapTracks}
                    initialBase={settings?.mapBase ?? "topo"}
                    initialShowPistes={settings?.showPistes ?? true}
                    emptyMessage={
                      heatmapProgress
                        ? `Loading ${heatmapProgress.done}/${heatmapProgress.total} GPS tracks…`
                        : "No GPS points available for this resort."
                    }
                  />
                </div>
              </div>
            )}

            {/* Time breakdown */}
            <div className="card" data-jump="Time">
              <div className="panel-title"><span>Time breakdown</span></div>
              <div style={{ padding: "8px 16px 14px" }}>
                <TimeBreakdownChart
                  breakdown={{
                    total: stats.totalDuration,
                    skiing: stats.timeSkiing,
                    lift: stats.timeOnLift,
                    hiking: stats.timeHiking,
                    idle: stats.timeIdle,
                  }}
                />
              </div>
            </div>

            {/* Trails & Difficulty at this resort */}
            {gpxSessions.length > 0 && (
              <TrailBreakdownPanel
                analysis={trailAnalysis}
                status={trailMatchBusy ? "loading" : trailAnalysis ? "ready" : "idle"}
                fmt={fmt}
                onSelectTrail={(trail) => {
                  const targetName = trail.baseName ?? trail.name;
                  navigate(
                    `/trails/${encodeURIComponent(targetName)}?resort=${encodeURIComponent(officialName)}`,
                    {
                      state: {
                        from: `/resorts/${encodeURIComponent(officialName)}`,
                        fromLabel: displayName,
                      },
                    },
                  );
                }}
                subtitle={
                  matchedDays.length > 0
                    ? `${matchedDays.length}/${gpxSessions.length} days matched · by skiing time`
                    : "Match GPX days to OpenStreetMap trails"
                }
                actionSlot={
                  backfillCount > 0 ? (
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost trail-refresh-btn"
                      disabled={!!trailMatchBusy}
                      onClick={handleBackfill}
                    >
                      {trailMatchBusy
                        ? `Matching ${trailMatchBusy.done}/${trailMatchBusy.total}…`
                        : unmatchedCount > 0
                          ? `Match ${unmatchedCount} day${unmatchedCount === 1 ? "" : "s"}`
                          : `Upgrade trail stats (${backfillCount}d)`}
                    </button>
                  ) : undefined
                }
              />
            )}

            {/* By season */}
            {bySeason.length > 1 && (
              <div className="card" data-jump="By season">
                <div className="panel-title"><span>By season</span></div>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Season</th>
                        <th>Days</th>
                        <th>Vertical</th>
                        <th>Runs</th>
                        <th>Max spd</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bySeason.map((row) => (
                        <tr key={row.season}>
                          <td><b>{row.season}</b></td>
                          <td>{row.days}</td>
                          <td>{fmt.vertical(row.vertical)}</td>
                          <td>{row.runs}</td>
                          <td className="fast-val">{row.maxSpeed > 0 ? fmt.speed(row.maxSpeed) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Ski days list */}
            <div className="card" data-jump="Ski days">
              <div className="panel-title">
                <span>Ski days</span>
                <span className="count">{resortSessions.length}</span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Season</th>
                      <th>Runs</th>
                      <th>Vertical</th>
                      <th>Ski dist</th>
                      <th>Max spd</th>
                      <th>Skiing</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resortSessions.map((s) => {
                      const sh = shareFor(s);
                      return (
                        <tr key={s.id} onClick={() => navigate(`/session/${s.id}`, { state: { from: `/resorts/${encodeURIComponent(officialName)}` } })}>
                          <td>
                            <b>{formatDate(s.startTime, s.tzOffsetMinutes ?? 0, dateFormat)}</b>
                            {sh && (
                              <span className="ratings-partial-tag" style={{ marginLeft: 6 }}>
                                {Math.round(sh.fraction * 100)}%
                              </span>
                            )}
                          </td>
                          <td className="dim">{s.season ?? "—"}</td>
                          <td>{sh ? sh.runCount : s.runCount}</td>
                          <td className="run-val">{fmt.vertical(sh ? sh.totalVerticalDrop : s.totalVerticalDrop)}</td>
                          <td>{fmt.distance(sh ? sh.skiDistance : s.skiDistance, 1)}</td>
                          <td className="fast-val">{s.maxSpeed > 0 ? fmt.speed(s.maxSpeed) : "—"}</td>
                          <td>{formatDurationHM(sh ? sh.timeSkiing : s.timeSkiing)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
