import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  DIFFICULTY_META,
  formatActivityLabel,
  formatClockHM,
  formatDate,
  formatDuration,
  formatDurationHM,
  formatResortName,
  formatSnowList,
  formatWeatherList,
  makeFormatter,
  normalizeResortName,
  parseGPX,
  resolveSessionResortShares,
  TRAIL_ANALYSIS_VERSION,
  type MatchedTrailSegment,
  type SkiSession,
  type TrailDifficulty,
} from "@skinalyzer/core";
import {
  TrailInstancesMap,
  type MapBase,
  type TrailInstanceLine,
} from "@skinalyzer/ui";
import { getSettings, loadDb, onDbChanged, saveSettings } from "../data/db";
import { analyzeWithSettings } from "../data/analyze";
import { readTrack } from "../data/trackStore";
import { backfillMissingTrailAnalyses, needsTrailBackfill } from "../data/trailMap";
import type { Settings, SkiSessionRecord } from "../data/model";
import { usePageScroll } from "../usePageScroll";
import { SectionJumper } from "../components/SectionJumper";
import { DriveSyncPill } from "../components/DriveSyncPill";

/** Session-scoped cache of parsed SkiSession objects for trail line rendering. */
const analysedTrackCache = new Map<string, SkiSession>();

interface TrailInstance {
  key: string;
  sessionId: string;
  rec: SkiSessionRecord;
  officialResort: string;
  runIndex: number;
  isPrimary: boolean;
  route: MatchedTrailSegment[];
  difficulty: TrailDifficulty;
  timeSec: number;
  distanceM: number;
  verticalDropM: number;
  avgSpeed: number;
  avgPitchDeg: number;
  maxSpeed?: number;
  maxPitchDeg?: number;
  startTime: number;
  hasExactTime: boolean;
  fixRanges?: [number, number][];
}

type SortKey = "date" | "vert" | "dist" | "time" | "avgSpd" | "maxSpd" | "avgPitch" | "maxPitch" | "activity";

function computeAvgPitchDeg(verticalDropM: number, distanceM: number): number {
  if (verticalDropM <= 0 || distanceM <= 0) return 0;
  return Math.asin(Math.min(1, verticalDropM / Math.max(distanceM, verticalDropM, 1))) * (180 / Math.PI);
}

function extractPolylinesForInstance(
  inst: TrailInstance,
  analysed: SkiSession,
): { segmentPolylines: [number, number][][]; contextPolyline?: [number, number][]; exactSegment: boolean } | null {
  const { fixes, runs } = analysed;
  if (!fixes.length) return null;

  const run = runs.find((r) => r.index === inst.runIndex);
  let contextPolyline: [number, number][] | undefined;
  if (run && run.startIdx < fixes.length && run.endIdx < fixes.length && run.endIdx > run.startIdx) {
    contextPolyline = [];
    for (let k = run.startIdx; k <= run.endIdx; k++) {
      contextPolyline.push([fixes[k].lat, fixes[k].lon]);
    }
  }

  if (inst.fixRanges && inst.fixRanges.length > 0) {
    const segmentPolylines: [number, number][][] = [];
    for (const [sIdx, eIdx] of inst.fixRanges) {
      const lo = Math.max(0, Math.min(fixes.length - 1, sIdx));
      const hi = Math.max(0, Math.min(fixes.length - 1, eIdx));
      if (hi <= lo) continue;
      const pts: [number, number][] = [];
      for (let k = lo; k <= hi; k++) {
        pts.push([fixes[k].lat, fixes[k].lon]);
      }
      if (pts.length >= 2) segmentPolylines.push(pts);
    }
    if (segmentPolylines.length > 0) {
      return { segmentPolylines, contextPolyline, exactSegment: true };
    }
  }

  // Fallback for v2/v3 sessions before upgrading to v4: plot full run polyline
  if (contextPolyline && contextPolyline.length >= 2) {
    return { segmentPolylines: [contextPolyline], exactSegment: false };
  }
  return null;
}

export function TrailDetailScreen() {
  const { name } = useParams<{ name: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const navState = (location.state as { from?: string; fromLabel?: string } | null) ?? null;
  const backTo = navState?.from ?? "/trails";
  const backLabel = navState?.fromLabel ?? (backTo === "/trails" ? "Trails" : "Back");

  const trailName = useMemo(() => decodeURIComponent(name ?? "").trim(), [name]);
  const lockedResort = useMemo(() => {
    const raw = searchParams.get("resort")?.trim() ?? "";
    return raw ? normalizeResortName(raw) : "";
  }, [searchParams]);
  const initialSeason = searchParams.get("season")?.trim() ?? "";

  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const bodyRef = usePageScroll(Boolean(settings));
  const [seasonFilter, setSeasonFilter] = useState<string>(initialSeason);
  const [resortFilter, setResortFilter] = useState<string>(lockedResort);
  const [primaryOnly, setPrimaryOnly] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [upgradeBusy, setUpgradeBusy] = useState<{ done: number; total: number } | null>(null);

  const [mapBase, setMapBase] = useState<MapBase>("topo");
  const [showPistes, setShowPistes] = useState(true);
  const [loadedTracks, setLoadedTracks] = useState<Record<string, SkiSession>>({});
  const [trackLoadProgress, setTrackLoadProgress] = useState<{ done: number; total: number } | null>(null);

  useEffect(() => {
    setResortFilter(lockedResort);
    setSeasonFilter(initialSeason);
    setSelectedKey(null);
  }, [trailName, lockedResort, initialSeason]);

  const reload = async () => {
    const [doc, cfg] = await Promise.all([loadDb(), getSettings()]);
    setSessions([...doc.sessions]);
    setSettings({ ...cfg });
    setMapBase(cfg.mapBase ?? "topo");
    setShowPistes(cfg.showPistes ?? true);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!cancelled) await reload();
    })();
    const unsub = onDbChanged(() => { void reload(); });
    return () => { cancelled = true; unsub(); };
  }, []);

  // All instances of this trail across every matched GPX session (before season/primary filters)
  const allInstances = useMemo<TrailInstance[]>(() => {
    const targetLower = trailName.toLowerCase();
    if (!targetLower) return [];
    const out: TrailInstance[] = [];

    for (const s of sessions) {
      if (s.manual || !s.trailAnalysis) continue;
      const officialResort = s.resort ? normalizeResortName(s.resort) : "";
      const shares = resolveSessionResortShares(s);
      if (lockedResort) {
        const matchesResort =
          shares && shares.length >= 2
            ? shares.some((b) => normalizeResortName(b.resort) === lockedResort)
            : officialResort === lockedResort;
        if (!matchesResort) continue;
      }

      for (const runMatch of Object.values(s.trailAnalysis.runs)) {
        const seg = runMatch.trails.find((t) => {
          if (t.name.toLowerCase() !== targetLower) return false;
          if (!lockedResort) return true;
          const segRes = t.resort
            ? normalizeResortName(t.resort)
            : runMatch.resort
              ? normalizeResortName(runMatch.resort)
              : officialResort;
          return segRes === lockedResort;
        });
        if (!seg) continue;
        const instResort = seg.resort
          ? normalizeResortName(seg.resort)
          : runMatch.resort
            ? normalizeResortName(runMatch.resort)
            : officialResort;
        out.push({
          key: `${s.id}:${runMatch.runIndex}`,
          sessionId: s.id,
          rec: s,
          officialResort: instResort,
          runIndex: runMatch.runIndex,
          isPrimary: runMatch.primaryName.toLowerCase() === targetLower,
          route: runMatch.trails,
          difficulty: seg.difficulty,
          timeSec: seg.timeSec,
          distanceM: seg.distanceM,
          verticalDropM: seg.verticalDropM,
          avgSpeed: seg.timeSec > 0 ? seg.distanceM / seg.timeSec : 0,
          avgPitchDeg: computeAvgPitchDeg(seg.verticalDropM, seg.distanceM),
          maxSpeed: seg.maxSpeed,
          maxPitchDeg: seg.maxPitchDeg,
          startTime: seg.startTime ?? s.startTime,
          hasExactTime: seg.startTime != null,
          fixRanges: seg.fixRanges,
        });
      }
    }

    out.sort((a, b) => b.startTime - a.startTime || b.runIndex - a.runIndex);
    return out;
  }, [sessions, trailName, lockedResort]);

  const availableResorts = useMemo(
    () => [...new Set(allInstances.map((i) => i.officialResort).filter(Boolean))].sort(),
    [allInstances],
  );
  const availableSeasons = useMemo(
    () => [...new Set(allInstances.map((i) => i.rec.season).filter((v): v is string => !!v))].sort().reverse(),
    [allInstances],
  );

  const filteredInstances = useMemo(
    () =>
      allInstances.filter((inst) => {
        if (resortFilter && inst.officialResort !== resortFilter) return false;
        if (seasonFilter && inst.rec.season !== seasonFilter) return false;
        if (primaryOnly && !inst.isPrimary) return false;
        return true;
      }),
    [allInstances, resortFilter, seasonFilter, primaryOnly],
  );

  const uniqueSessions = useMemo(() => {
    const map = new Map<string, SkiSessionRecord>();
    for (const inst of filteredInstances) {
      if (!map.has(inst.sessionId)) map.set(inst.sessionId, inst.rec);
    }
    return [...map.values()];
  }, [filteredInstances]);

  const upgradeCandidates = useMemo(
    () => uniqueSessions.filter((s) => (s.trailAnalysis?.version ?? 1) < TRAIL_ANALYSIS_VERSION && needsTrailBackfill(s)),
    [uniqueSessions],
  );

  // Lazily load GPX tracks for the sessions that contain this trail
  useEffect(() => {
    if (!settings || uniqueSessions.length === 0) {
      setTrackLoadProgress(null);
      return;
    }
    let cancelled = false;

    const initial: Record<string, SkiSession> = {};
    const toLoad: SkiSessionRecord[] = [];
    for (const s of uniqueSessions) {
      const cached = analysedTrackCache.get(s.id);
      if (cached) initial[s.id] = cached;
      else if (s.trackRef) toLoad.push(s);
    }
    if (Object.keys(initial).length > 0) {
      setLoadedTracks((prev) => ({ ...prev, ...initial }));
    }
    if (toLoad.length === 0) {
      setTrackLoadProgress(null);
      return;
    }

    let done = uniqueSessions.length - toLoad.length;
    const total = uniqueSessions.length;
    setTrackLoadProgress({ done, total });

    (async () => {
      for (let i = 0; i < toLoad.length; i++) {
        if (cancelled) return;
        const rec = toLoad[i];
        try {
          const text = await readTrack(rec.trackRef);
          if (cancelled) return;
          const parsed = parseGPX(text, rec.fileName ?? "session.gpx");
          const analysed = await analyzeWithSettings(parsed, settings);
          analysedTrackCache.set(rec.id, analysed);
          if (!cancelled) {
            setLoadedTracks((prev) => ({ ...prev, [rec.id]: analysed }));
          }
        } catch {
          // skip unreadable track
        }
        done++;
        if (!cancelled) {
          setTrackLoadProgress(done < total ? { done, total } : null);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [uniqueSessions, settings]);

  const fmt = useMemo(() => makeFormatter(settings?.units ?? "imperial"), [settings?.units]);
  const dateFormat = settings?.dateFormat ?? "ymd";

  const mapLines = useMemo<TrailInstanceLine[]>(() => {
    const out: TrailInstanceLine[] = [];
    for (const inst of filteredInstances) {
      const analysed = loadedTracks[inst.sessionId];
      if (!analysed) continue;
      const geom = extractPolylinesForInstance(inst, analysed);
      if (!geom) continue;
      const tz = inst.rec.tzOffsetMinutes ?? 0;
      const dateStr = formatDate(inst.startTime, tz, dateFormat);
      const timeStr = inst.hasExactTime ? ` ${formatClockHM(inst.startTime, tz)}` : "";
      const parts = [fmt.vertical(inst.verticalDropM)];
      if (inst.maxSpeed && inst.maxSpeed > 0) parts.push(`${fmt.speed(inst.maxSpeed)} max`);
      out.push({
        key: inst.key,
        label: `${dateStr}${timeStr} · Run #${inst.runIndex}`,
        sublabel: parts.join(" · "),
        segmentPolylines: geom.segmentPolylines,
        contextPolyline: geom.contextPolyline,
        exactSegment: geom.exactSegment,
      });
    }
    return out;
  }, [filteredInstances, loadedTracks, dateFormat, fmt]);

  // Enrich v2/v3 single-trail runs with exact run maxSpeed/maxPitchDeg once their GPX is loaded
  const enrichedInstances = useMemo(
    () =>
      filteredInstances.map((inst) => {
        if ((inst.maxSpeed != null && inst.maxPitchDeg != null) || inst.route.length !== 1) {
          return inst;
        }
        const analysed = loadedTracks[inst.sessionId];
        const run = analysed?.runs.find((r) => r.index === inst.runIndex);
        if (!run) return inst;
        return {
          ...inst,
          maxSpeed: inst.maxSpeed ?? run.maxSpeed,
          maxPitchDeg: inst.maxPitchDeg ?? run.maxPitchDeg,
        };
      }),
    [filteredInstances, loadedTracks],
  );

  const hasExactAny = useMemo(() => mapLines.some((l) => l.exactSegment), [mapLines]);
  const hasRichSpeed = useMemo(() => enrichedInstances.some((i) => (i.maxSpeed ?? 0) > 0), [enrichedInstances]);
  const hasRichPitch = useMemo(() => enrichedInstances.some((i) => (i.maxPitchDeg ?? 0) > 0), [enrichedInstances]);
  const hasGear = useMemo(() => enrichedInstances.some((i) => !!i.rec.gear), [enrichedInstances]);
  const hasBoots = useMemo(() => enrichedInstances.some((i) => !!i.rec.boots), [enrichedInstances]);
  const hasConditions = useMemo(
    () => enrichedInstances.some((i) => (i.rec.snow?.length ?? 0) > 0 || (i.rec.weather?.length ?? 0) > 0),
    [enrichedInstances],
  );
  const showResortCol = availableResorts.length > 1 && !resortFilter;

  // Aggregate summary stats
  const summary = useMemo(() => {
    let totalVert = 0;
    let totalDist = 0;
    let totalTime = 0;
    let primaryCount = 0;
    let bestMaxSpeed = 0;
    let bestMaxPitch = 0;
    const diffCounts = new Map<TrailDifficulty, number>();
    const dayIds = new Set<string>();

    for (const inst of enrichedInstances) {
      totalVert += inst.verticalDropM;
      totalDist += inst.distanceM;
      totalTime += inst.timeSec;
      if (inst.isPrimary) primaryCount++;
      if ((inst.maxSpeed ?? 0) > bestMaxSpeed) bestMaxSpeed = inst.maxSpeed!;
      if ((inst.maxPitchDeg ?? 0) > bestMaxPitch) bestMaxPitch = inst.maxPitchDeg!;
      diffCounts.set(inst.difficulty, (diffCounts.get(inst.difficulty) ?? 0) + inst.timeSec);
      dayIds.add(inst.sessionId);
    }

    // Fall back to per-day topTrails maxSpeed/maxPitchDeg if sessions are still v2/v3
    if (bestMaxSpeed === 0 || bestMaxPitch === 0) {
      const targetLower = trailName.toLowerCase();
      for (const s of uniqueSessions) {
        const top = s.trailAnalysis?.topTrails.find((t) => t.name.toLowerCase() === targetLower);
        if (!top) continue;
        if (bestMaxSpeed === 0 && (top.maxSpeed ?? 0) > bestMaxSpeed) bestMaxSpeed = top.maxSpeed!;
        if (bestMaxPitch === 0 && (top.maxPitchDeg ?? 0) > bestMaxPitch) bestMaxPitch = top.maxPitchDeg!;
      }
    }

    let primaryDifficulty: TrailDifficulty = "unmapped";
    let bestDiffTime = -1;
    for (const [d, t] of diffCounts) {
      if (t > bestDiffTime) {
        bestDiffTime = t;
        primaryDifficulty = d;
      }
    }

    const n = enrichedInstances.length;
    return {
      runs: n,
      days: dayIds.size,
      primaryCount,
      totalVert,
      avgVert: n > 0 ? totalVert / n : 0,
      totalDist,
      avgDist: n > 0 ? totalDist / n : 0,
      totalTime,
      avgTime: n > 0 ? totalTime / n : 0,
      avgSpeed: totalTime > 0 ? totalDist / totalTime : 0,
      avgPitch: computeAvgPitchDeg(totalVert, totalDist),
      bestMaxSpeed,
      bestMaxPitch,
      difficulty: primaryDifficulty,
    };
  }, [enrichedInstances, uniqueSessions, trailName]);

  const trimmedQuery = searchQuery.trim().toLowerCase();

  const searchedInstances = useMemo(() => {
    if (!trimmedQuery) return enrichedInstances;
    return enrichedInstances.filter((inst) => {
      const tz = inst.rec.tzOffsetMinutes ?? 0;
      const haystack = [
        formatDate(inst.startTime, tz, dateFormat),
        `#${inst.runIndex}`,
        inst.officialResort,
        formatResortName(inst.officialResort, settings?.resortAliases),
        inst.rec.activity ?? "",
        formatActivityLabel(inst.rec.activity ?? ""),
        inst.rec.gear ?? "",
        inst.rec.boots ?? "",
        formatSnowList(inst.rec.snow),
        formatWeatherList(inst.rec.weather),
        ...inst.route.map((r) => r.name),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(trimmedQuery);
    });
  }, [enrichedInstances, trimmedQuery, dateFormat, settings?.resortAliases]);

  const sortedInstances = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    if (sortKey === "activity") {
      return [...searchedInstances].sort(
        (a, b) =>
          formatActivityLabel(a.rec.activity ?? "").localeCompare(formatActivityLabel(b.rec.activity ?? "")) * dir ||
          b.startTime - a.startTime,
      );
    }
    const val = (i: TrailInstance): number => {
      switch (sortKey) {
        case "date": return i.startTime;
        case "vert": return i.verticalDropM;
        case "dist": return i.distanceM;
        case "time": return i.timeSec;
        case "avgSpd": return i.avgSpeed;
        case "maxSpd": return i.maxSpeed ?? 0;
        case "avgPitch": return i.avgPitchDeg;
        case "maxPitch": return i.maxPitchDeg ?? 0;
      }
    };
    return [...searchedInstances].sort((a, b) => (val(a) - val(b)) * dir || (b.runIndex - a.runIndex));
  }, [searchedInstances, sortKey, sortDir]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    else {
      setSortKey(k);
      setSortDir("desc");
    }
  };
  const sortInd = (k: SortKey) => (sortKey === k ? (sortDir === "asc" ? " ▲" : " ▼") : "");

  const handleUpgrade = async () => {
    if (upgradeBusy || upgradeCandidates.length === 0) return;
    setUpgradeBusy({ done: 0, total: upgradeCandidates.length });
    try {
      await backfillMissingTrailAnalyses(upgradeCandidates, (done, total) => {
        setUpgradeBusy({ done, total });
      });
      await reload();
    } finally {
      setUpgradeBusy(null);
    }
  };

  const handleMapBaseChange = async (base: MapBase) => {
    setMapBase(base);
    if (settings) setSettings(await saveSettings({ mapBase: base }));
  };

  const handleShowPistesChange = async (show: boolean) => {
    setShowPistes(show);
    if (settings) setSettings(await saveSettings({ showPistes: show }));
  };

  const diffMeta = DIFFICULTY_META[summary.difficulty];
  const displayResort = resortFilter
    ? formatResortName(resortFilter, settings?.resortAliases)
    : availableResorts.length === 1
      ? formatResortName(availableResorts[0], settings?.resortAliases)
      : availableResorts.length > 1
        ? `${availableResorts.length} resorts`
        : "";
  const currentUrl = `${location.pathname}${location.search}`;

  const stat = (label: string, value: string, sub?: string) => (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );

  return (
    <div className="screen">
      <header className="app-header">
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate(backTo)}>
          ← {backLabel}
        </button>
        <span className="app-title">{trailName || "Trail"}</span>
        <div className="header-actions">
          <DriveSyncPill />
        </div>
      </header>

      <SectionJumper container={bodyRef} />
      <div className="tab-screen-body resort-detail-body" ref={bodyRef}>
        {/* Trail Identity & Controls */}
        <div className="card resort-identity-card" data-jump="Overview">
          <div className="resort-identity-row">
            <div>
              <div className="trail-detail-heading">
                <span className={`diff-sym diff-${summary.difficulty}`} title={diffMeta.label}>
                  {diffMeta.symbol}
                </span>
                <span className="resort-identity-name">{trailName}</span>
                <span className="trail-detail-diff-badge">{diffMeta.label}</span>
              </div>
              <div className="resort-identity-sub">
                {displayResort && (
                  <>
                    <b>{displayResort}</b>
                    {" · "}
                  </>
                )}
                {summary.runs} {summary.runs === 1 ? "visit" : "visits"} across {summary.days}{" "}
                {summary.days === 1 ? "day" : "days"}
                {summary.runs > 0 && summary.primaryCount < summary.runs && (
                  <> ({summary.primaryCount} primary)</>
                )}
              </div>
            </div>

            {upgradeCandidates.length > 0 && (
              <button
                type="button"
                className="btn btn-xs"
                disabled={!!upgradeBusy}
                onClick={handleUpgrade}
                title="Re-match sessions to save exact per-run trail speed, pitch, clock time, and trail-only GPS lines"
              >
                {upgradeBusy
                  ? `Upgrading ${upgradeBusy.done}/${upgradeBusy.total}…`
                  : `Upgrade ${upgradeCandidates.length}d for per-run speed & lines`}
              </button>
            )}
          </div>

          <div className="trail-detail-controls">
            <div className="metric-pills" role="group" aria-label="Filter trail visits">
              <button
                type="button"
                className={`metric-pill${!primaryOnly ? " active" : ""}`}
                onClick={() => setPrimaryOnly(false)}
              >
                All visits ({allInstances.filter((i) => (!resortFilter || i.officialResort === resortFilter) && (!seasonFilter || i.rec.season === seasonFilter)).length})
              </button>
              <button
                type="button"
                className={`metric-pill${primaryOnly ? " active" : ""}`}
                onClick={() => setPrimaryOnly(true)}
              >
                Primary only
              </button>
            </div>

            {availableSeasons.length > 1 && (
              <select
                className="site-select resorts-season-select"
                value={seasonFilter}
                onChange={(e) => { setSeasonFilter(e.target.value); setSelectedKey(null); }}
                aria-label="Filter by season"
              >
                <option value="">All seasons</option>
                {availableSeasons.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            )}

            {!lockedResort && availableResorts.length > 1 && (
              <select
                className="site-select resorts-season-select"
                value={resortFilter}
                onChange={(e) => { setResortFilter(e.target.value); setSelectedKey(null); }}
                aria-label="Filter by resort"
              >
                <option value="">All resorts</option>
                {availableResorts.map((official) => (
                  <option key={official} value={official}>
                    {formatResortName(official, settings?.resortAliases)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {filteredInstances.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">No matching runs on {trailName}</div>
            <div className="empty-sub">
              {primaryOnly
                ? "Try switching from Primary only to All visits."
                : "No GPX runs have matched this trail under the current filters."}
            </div>
          </div>
        ) : (
          <>
            {/* Summary stats grid */}
            <div className="stat-grid card resort-stat-grid">
              {stat(
                "Visits",
                `${summary.runs}×`,
                `${summary.days} ${summary.days === 1 ? "day" : "days"}`,
              )}
              {stat(
                "Total vertical",
                fmt.vertical(summary.totalVert),
                `avg ${fmt.vertical(summary.avgVert)} / run`,
              )}
              {stat(
                "Total distance",
                fmt.distance(summary.totalDist),
                `avg ${fmt.distance(summary.avgDist, 2)} / run`,
              )}
              {stat(
                "Total time",
                formatDurationHM(summary.totalTime),
                `avg ${formatDuration(summary.avgTime)} / run`,
              )}
              {stat("Avg speed", summary.avgSpeed > 0 ? fmt.speed(summary.avgSpeed) : "—")}
              {stat(
                "Max speed",
                summary.bestMaxSpeed > 0 ? fmt.speed(summary.bestMaxSpeed) : "—",
                !hasRichSpeed && summary.bestMaxSpeed > 0 ? "day best" : undefined,
              )}
              {stat("Avg pitch", summary.avgPitch > 0 ? fmt.pitch(summary.avgPitch) : "—")}
              {stat(
                "Max pitch",
                summary.bestMaxPitch > 0 ? fmt.pitch(summary.bestMaxPitch) : "—",
                !hasRichPitch && summary.bestMaxPitch > 0 ? "day best" : undefined,
              )}
            </div>

            {/* Interactive Trail Map */}
            <div className="card resort-heatmap-card" data-jump="Map">
              <div className="panel-title resort-heatmap-head">
                <span>Trail lines</span>
                <span className="count">
                  {trackLoadProgress
                    ? `Loading ${trackLoadProgress.done}/${trackLoadProgress.total} days…`
                    : `${mapLines.length} ${mapLines.length === 1 ? "line" : "lines"}${
                        !hasExactAny && mapLines.length > 0 ? " (full runs · upgrade for trail-only slices)" : ""
                      }`}
                </span>
              </div>
              <TrailInstancesMap
                instances={mapLines}
                selectedKey={selectedKey}
                onSelect={setSelectedKey}
                mapBase={mapBase}
                onMapBaseChange={handleMapBaseChange}
                showPistes={showPistes}
                onShowPistesChange={handleShowPistesChange}
                loadingLabel={
                  trackLoadProgress
                    ? `Loading ${trackLoadProgress.done}/${trackLoadProgress.total} GPX tracks…`
                    : null
                }
              />
            </div>

            {/* Run Instances Table */}
            <div className="card" data-jump="Instances">
              <div className="panel-title resort-heatmap-head">
                <span>Run instances</span>
                <span className="count">
                  {trimmedQuery
                    ? `${sortedInstances.length} of ${enrichedInstances.length}`
                    : `${sortedInstances.length} · click a row to highlight on map`}
                </span>
                <div className="resort-heatmap-actions">
                  {searchOpen || searchQuery ? (
                    <div className="trail-search-box">
                      <input
                        type="search"
                        className="trail-search-input"
                        autoFocus
                        placeholder="Search date, route, activity, skis, boots…"
                        aria-label="Search run instances"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            setSearchQuery("");
                            setSearchOpen(false);
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost trail-search-clear"
                        aria-label="Close instance search"
                        onClick={() => {
                          setSearchQuery("");
                          setSearchOpen(false);
                        }}
                      >
                        ✕
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="trail-filter-chip trail-search-btn"
                      onClick={() => setSearchOpen(true)}
                      aria-label="Search run instances"
                    >
                      🔍 Search
                    </button>
                  )}
                </div>
              </div>
              <div className="table-scroll">
                <table className="trail-instances-table">
                  <thead>
                    <tr>
                      <th className="sortable" onClick={() => toggleSort("date")}>
                        Date{sortInd("date")}
                      </th>
                      {showResortCol && <th>Resort</th>}
                      <th>Run &amp; route</th>
                      <th className="sortable" onClick={() => toggleSort("vert")}>
                        Vertical{sortInd("vert")}
                      </th>
                      <th className="sortable" onClick={() => toggleSort("dist")}>
                        Distance{sortInd("dist")}
                      </th>
                      <th className="sortable" onClick={() => toggleSort("time")}>
                        Time{sortInd("time")}
                      </th>
                      <th className="sortable" onClick={() => toggleSort("avgSpd")}>
                        Avg spd{sortInd("avgSpd")}
                      </th>
                      <th className="sortable" onClick={() => toggleSort("maxSpd")}>
                        Max spd{sortInd("maxSpd")}
                      </th>
                      <th className="sortable" onClick={() => toggleSort("avgPitch")}>
                        Avg pitch{sortInd("avgPitch")}
                      </th>
                      <th className="sortable" onClick={() => toggleSort("maxPitch")}>
                        Max pitch{sortInd("maxPitch")}
                      </th>
                      <th className="sortable" onClick={() => toggleSort("activity")}>
                        Activity{sortInd("activity")}
                      </th>
                      {hasGear && <th>Skis</th>}
                      {hasBoots && <th>Boots</th>}
                      {hasConditions && <th>Conditions</th>}
                      <th aria-label="Open day" />
                    </tr>
                  </thead>
                  <tbody>
                    {sortedInstances.map((inst) => {
                      const tz = inst.rec.tzOffsetMinutes ?? 0;
                      const isSel = inst.key === selectedKey;
                      const condParts = [
                        formatSnowList(inst.rec.snow),
                        formatWeatherList(inst.rec.weather),
                      ].filter(Boolean);
                      return (
                        <tr
                          key={inst.key}
                          className={`trail-instance-row${isSel ? " selected" : ""}`}
                          onClick={() => setSelectedKey(isSel ? null : inst.key)}
                        >
                          <td className="trail-inst-date">
                            <b>{formatDate(inst.startTime, tz, dateFormat)}</b>
                            {inst.hasExactTime && (
                              <span className="muted"> {formatClockHM(inst.startTime, tz)}</span>
                            )}
                          </td>
                          {showResortCol && (
                            <td>{formatResortName(inst.officialResort, settings?.resortAliases)}</td>
                          )}
                          <td>
                            <div className="trail-inst-route">
                              <span className="trail-inst-run-num">#{inst.runIndex}</span>
                              {inst.isPrimary && <span className="trail-primary-badge">Primary</span>}
                              <span className="trail-inst-chain">
                                {inst.route.map((seg, idx) => {
                                  const isCurrent = seg.name.toLowerCase() === trailName.toLowerCase();
                                  return (
                                    <span key={`${seg.name}-${idx}`}>
                                      {idx > 0 && <span className="trail-chain-sep"> → </span>}
                                      <span className={isCurrent ? "trail-chain-current" : "muted"}>
                                        {seg.name}
                                      </span>
                                    </span>
                                  );
                                })}
                              </span>
                            </div>
                          </td>
                          <td className="run-val">
                            {inst.verticalDropM > 0 ? fmt.vertical(inst.verticalDropM) : "—"}
                          </td>
                          <td>{inst.distanceM > 0 ? fmt.distance(inst.distanceM, 2) : "—"}</td>
                          <td>{formatDuration(inst.timeSec)}</td>
                          <td>{inst.avgSpeed > 0 ? fmt.speed(inst.avgSpeed) : "—"}</td>
                          <td className="fast-val">
                            {inst.maxSpeed && inst.maxSpeed > 0 ? fmt.speed(inst.maxSpeed) : "—"}
                          </td>
                          <td>{inst.avgPitchDeg > 0 ? fmt.pitch(inst.avgPitchDeg) : "—"}</td>
                          <td>
                            {inst.maxPitchDeg && inst.maxPitchDeg > 0 ? fmt.pitch(inst.maxPitchDeg) : "—"}
                          </td>
                          <td className="dim">{formatActivityLabel(inst.rec.activity ?? "") || "—"}</td>
                          {hasGear && <td className="dim">{inst.rec.gear || "—"}</td>}
                          {hasBoots && <td className="dim">{inst.rec.boots || "—"}</td>}
                          {hasConditions && (
                            <td className="dim trail-inst-cond">{condParts.join(" · ") || "—"}</td>
                          )}
                          <td>
                            <button
                              type="button"
                              className="btn btn-xs btn-ghost"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/session/${inst.sessionId}?run=${inst.runIndex}`, {
                                  state: { from: currentUrl },
                                });
                              }}
                              title={`Open session focused on Run #${inst.runIndex}`}
                            >
                              Open →
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {sortedInstances.length === 0 && (
                      <tr>
                        <td colSpan={13} className="muted" style={{ textAlign: "center", padding: "18px 10px" }}>
                          No instances match &ldquo;{searchQuery.trim()}&rdquo;
                        </td>
                      </tr>
                    )}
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
