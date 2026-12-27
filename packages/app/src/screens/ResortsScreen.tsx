import { usePageScroll, useViewState } from "../usePageScroll";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  aggregateTrailAnalyses,
  DIFFICULTY_META,
  formatDate,
  formatDuration,
  formatResortName,
  isUsStateLocation,
  makeFormatter,
  normalizeResortName,
  resolveResortLocation,
  resolveSessionResortShares,
  type DifficultyBreakdownItem,
  type NamedTrailStat,
} from "@skinalyzer/core";
import { ResortBreakdownChart, type ResortMetric } from "@skinalyzer/ui";
import { getSettings, loadDb, onDbChanged } from "../data/db";
import { groupBreakdown, UNKNOWN_KEY } from "../data/breakdown";
import { ensureDemoSeeded } from "../data/demo";
import { backfillMissingTrailAnalyses, needsTrailBackfill } from "../data/trailMap";
import type { Settings, SkiSessionRecord } from "../data/model";
import {
  compareResortRatings,
  computeResortRatingSummary,
  formatRatingScore,
  RESORT_RATING_CATEGORIES,
  type ResortRating,
  type ResortRatingCategory,
  type ResortRatingSummary,
} from "../data/resortRatings";
import { AppTabs } from "../components/AppTabs";
import { DriveSyncPill } from "../components/DriveSyncPill";

type ResortSort = "days" | "vertical" | "rating" | "recent" | "name";
type ResortsView = "cards" | "ratings";
type ResortsChartDimension = "location" | "resort";
type RatingTableSortKey = "name" | "personal" | "weighted" | "average" | ResortRatingCategory;

function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function ratingTierClass(score: number | null): string {
  if (score === null) return "";
  if (score >= 8) return "rating-high";
  if (score >= 6) return "rating-mid";
  return "rating-low";
}

interface ResortAggregate {
  officialName: string;
  displayName: string;
  hasAlias: boolean;
  location: string;
  days: number;
  gpxDays: number;
  matchedDays: number;
  runs: number;
  lifts: number;
  verticalDrop: number;
  skiDistance: number;
  maxSpeed: number;
  lastVisit: number;
  seasons: number;
  difficultyBreakdown: DifficultyBreakdownItem[];
  uniqueTrails: number;
  uniqueLifts: number;
  topTrails: NamedTrailStat[];
  rating?: ResortRating;
  ratingSummary: ResortRatingSummary;
}

export function ResortsScreen() {
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const bodyRef = usePageScroll(Boolean(settings));
  const [dashboardOpen, setDashboardOpen] = useViewState("resortsDashboard", true);
  const [viewMode, setViewMode] = useViewState<ResortsView>("viewMode", "cards");
  const [sortBy, setSortBy] = useViewState<ResortSort>("sortBy", "days");
  const [ratingSort, setRatingSort] = useViewState<{ key: RatingTableSortKey; dir: "asc" | "desc" }>(
    "ratingSort",
    { key: "weighted", dir: "desc" },
  );
  const [chartDim, setChartDim] = useViewState<ResortsChartDimension>("chartDim", "location");
  const [chartMetric, setChartMetric] = useViewState<ResortMetric>("chartMetric", "days");
  const [locationFilter, setLocationFilter] = useViewState<string>("locationFilter", "");
  const [seasonFilter, setSeasonFilter] = useViewState<string>("seasonFilter", "");
  const [searchQuery, setSearchQuery] = useViewState<string>("searchQuery", "");
  const [trailMatchBusy, setTrailMatchBusy] = useState<{ done: number; total: number } | null>(null);

  const reload = async () => {
    const [doc, cfg] = await Promise.all([loadDb(), getSettings()]);
    setSessions([...doc.sessions]);
    setSettings({ ...cfg });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await ensureDemoSeeded();
      if (!cancelled) await reload();
    })();
    const unsub = onDbChanged(() => { void reload(); });
    return () => { cancelled = true; unsub(); };
  }, []);

  const seasons = useMemo(
    () => [...new Set(sessions.map((s) => s.season).filter((v): v is string => !!v))].sort().reverse(),
    [sessions],
  );

  const filtered = useMemo(
    () => (seasonFilter ? sessions.filter((s) => s.season === seasonFilter) : sessions),
    [sessions, seasonFilter],
  );

  const resorts = useMemo<ResortAggregate[]>(() => {
    const aliases = settings?.resortAliases;
    const locationsMap = settings?.resortLocations;
    const ratingsMap = settings?.resortRatings;
    type BucketEntry = {
      session: SkiSessionRecord;
      runs: number;
      lifts: number;
      verticalDrop: number;
      skiDistance: number;
    };
    const map = new Map<string, { items: BucketEntry[]; seasons: Set<string> }>();
    const addEntry = (official: string, entry: BucketEntry) => {
      if (!official) return;
      let bucket = map.get(official);
      if (!bucket) {
        bucket = { items: [], seasons: new Set() };
        map.set(official, bucket);
      }
      bucket.items.push(entry);
      if (entry.session.season) bucket.seasons.add(entry.session.season);
    };

    for (const s of filtered) {
      const shares = resolveSessionResortShares(s);
      if (shares && shares.length >= 2) {
        const totalVert = shares.reduce((acc, b) => acc + b.verticalDropM, 0);
        const totalDist = shares.reduce((acc, b) => acc + b.skiDistanceM, 0);
        for (const b of shares) {
          const official = normalizeResortName(b.resort);
          addEntry(official, {
            session: s,
            runs: b.runs,
            lifts: b.lifts,
            verticalDrop: totalVert > 0 ? s.totalVerticalDrop * (b.verticalDropM / totalVert) : s.totalVerticalDrop * b.fraction,
            skiDistance: totalDist > 0 ? s.skiDistance * (b.skiDistanceM / totalDist) : s.skiDistance * b.fraction,
          });
        }
      } else {
        const official = s.resort ? normalizeResortName(s.resort) : "";
        addEntry(official, {
          session: s,
          runs: s.runCount,
          lifts: s.liftCount,
          verticalDrop: s.totalVerticalDrop,
          skiDistance: s.skiDistance,
        });
      }
    }

    const list: ResortAggregate[] = [];
    for (const [officialName, bucket] of map) {
      const displayName = formatResortName(officialName, aliases);
      const rating = ratingsMap?.[officialName];
      const ratingSummary = computeResortRatingSummary(rating);
      let runs = 0;
      let lifts = 0;
      let verticalDrop = 0;
      let skiDistance = 0;
      let maxSpeed = 0;
      let lastVisit = 0;
      for (const e of bucket.items) {
        runs += e.runs;
        lifts += e.lifts;
        verticalDrop += e.verticalDrop;
        skiDistance += e.skiDistance;
        if (e.session.maxSpeed > maxSpeed) maxSpeed = e.session.maxSpeed;
        if (e.session.startTime > lastVisit) lastVisit = e.session.startTime;
      }
      const gpxItems = bucket.items.filter((e) => !e.session.manual);
      const matched = gpxItems.filter((e) => !!e.session.trailAnalysis);
      const aggTrails =
        matched.length > 0
          ? aggregateTrailAnalyses(
              matched.map((e) => ({
                trailAnalysis: e.session.trailAnalysis,
                officialResort: e.session.resort ? normalizeResortName(e.session.resort) : undefined,
                startTime: e.session.startTime,
              })),
              { filterResort: officialName },
            )
          : null;
      list.push({
        officialName,
        displayName,
        hasAlias: displayName !== officialName,
        location: resolveResortLocation(officialName, locationsMap),
        days: bucket.items.length,
        gpxDays: gpxItems.length,
        matchedDays: matched.length,
        runs,
        lifts,
        verticalDrop,
        skiDistance,
        maxSpeed,
        lastVisit,
        seasons: bucket.seasons.size,
        difficultyBreakdown: aggTrails?.difficultyBreakdown ?? [],
        uniqueTrails: aggTrails?.topTrails.length ?? 0,
        uniqueLifts: aggTrails?.topLifts.length ?? 0,
        topTrails: aggTrails?.topTrails.slice(0, 3) ?? [],
        rating,
        ratingSummary,
      });
    }

    list.sort((a, b) => {
      if (sortBy === "vertical") return b.verticalDrop - a.verticalDrop || b.days - a.days;
      if (sortBy === "rating") return compareResortRatings(a.ratingSummary, b.ratingSummary) || b.days - a.days;
      if (sortBy === "recent") return b.lastVisit - a.lastVisit;
      if (sortBy === "name") return a.displayName.localeCompare(b.displayName);
      return b.days - a.days || b.verticalDrop - a.verticalDrop;
    });
    return list;
  }, [filtered, settings?.resortAliases, settings?.resortLocations, settings?.resortRatings, sortBy]);

  const locationSummaryText = useMemo(() => {
    const uniqueLocs = new Set<string>();
    for (const r of resorts) {
      if (r.location) uniqueLocs.add(r.location);
    }
    let states = 0;
    let countries = 0;
    for (const loc of uniqueLocs) {
      if (isUsStateLocation(loc)) states += 1;
      else countries += 1;
    }
    const parts: string[] = [];
    if (states > 0) parts.push(`${states} US ${states === 1 ? "state" : "states"}`);
    if (countries > 0) parts.push(`${countries} ${countries === 1 ? "country" : "countries"}`);
    parts.push(`${resorts.length} ${resorts.length === 1 ? "resort" : "resorts"}`);
    return parts.join(" · ");
  }, [resorts]);

  const trimmedQuery = normalizeSearch(searchQuery.trim());
  const visibleResorts = useMemo(
    () =>
      resorts.filter((r) => {
        if (locationFilter) {
          if (locationFilter === UNKNOWN_KEY) {
            if (r.location) return false;
          } else if (r.location !== locationFilter) {
            return false;
          }
        }
        if (trimmedQuery) {
          return normalizeSearch(`${r.displayName} ${r.officialName} ${r.location}`).includes(trimmedQuery);
        }
        return true;
      }),
    [resorts, locationFilter, trimmedQuery],
  );

  const ratingRows = useMemo(() => {
    const valOf = (r: ResortAggregate, key: RatingTableSortKey): number | null => {
      if (key === "personal") return r.ratingSummary.personal;
      if (key === "weighted") return r.ratingSummary.weightedAverage;
      if (key === "average") return r.ratingSummary.average;
      if (key === "name") return null;
      return r.rating?.scores?.[key] ?? null;
    };
    return [...visibleResorts].sort((a, b) => {
      if (ratingSort.key === "name") {
        const cmp = a.displayName.localeCompare(b.displayName);
        return ratingSort.dir === "asc" ? cmp : -cmp;
      }
      const av = valOf(a, ratingSort.key);
      const bv = valOf(b, ratingSort.key);
      if (av === null && bv === null) return compareResortRatings(a.ratingSummary, b.ratingSummary) || b.days - a.days;
      if (av === null) return 1;
      if (bv === null) return -1;
      if (av !== bv) return ratingSort.dir === "asc" ? av - bv : bv - av;
      return compareResortRatings(a.ratingSummary, b.ratingSummary) || b.days - a.days;
    });
  }, [visibleResorts, ratingSort]);

  const toggleRatingSort = (key: RatingTableSortKey) => {
    setRatingSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "desc" ? "asc" : "desc" }
        : { key, dir: key === "name" ? "asc" : "desc" },
    );
  };

  const sortIndicator = (key: RatingTableSortKey) =>
    ratingSort.key === key ? (ratingSort.dir === "desc" ? " ▾" : " ▴") : "";

  const effectiveMetric: ResortMetric =
    chartDim === "resort" && chartMetric === "resorts" ? "vertical" : chartMetric;
  const fmt = useMemo(() => makeFormatter(settings?.units ?? "imperial"), [settings?.units]);
  const dateFormat = settings?.dateFormat ?? "ymd";
  const chartData = useMemo(
    () =>
      groupBreakdown(
        filtered,
        effectiveMetric,
        chartDim,
        settings?.resortAliases,
        settings?.resortLocations,
      ),
    [filtered, effectiveMetric, chartDim, settings?.resortAliases, settings?.resortLocations],
  );
  const locationFilterLabel =
    locationFilter === UNKNOWN_KEY ? "Unknown" : locationFilter;
  const backfillTargets = useMemo(() => filtered.filter(needsTrailBackfill), [filtered]);

  const handleBackfillAll = async () => {
    if (trailMatchBusy || backfillTargets.length === 0) return;
    setTrailMatchBusy({ done: 0, total: backfillTargets.length });
    try {
      await backfillMissingTrailAnalyses(filtered, (done, total) => {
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
        <span className="app-title app-brand">
          <span className="app-brand-mark" aria-hidden="true">⛷️</span>
          <span className="app-brand-text">Skinalyzer</span>
        </span>
        <div className="header-actions">
          <DriveSyncPill />
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => navigate("/settings", { state: { from: "/resorts" } })}
            title="Settings"
          >
            ⚙️
          </button>
        </div>
      </header>

      <AppTabs active="resorts" />

      <div className="tab-screen-body" ref={bodyRef}>
        <div className="resorts-toolbar">
          <div className="tab-search-box">
            <span className="tab-search-icon" aria-hidden="true">🔍</span>
            <input
              type="search"
              className="tab-search-input"
              placeholder="Search resorts…"
              aria-label="Search resorts"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setSearchQuery("");
              }}
            />
            {searchQuery && (
              <button
                type="button"
                className="btn btn-xs btn-ghost tab-search-clear"
                aria-label="Clear resort search"
                onClick={() => setSearchQuery("")}
              >
                ✕
              </button>
            )}
          </div>

          <div className="resorts-sort-group">
            <div className="metric-pills" role="group" aria-label="Resorts view">
              <button
                type="button"
                className={`metric-pill${viewMode === "cards" ? " active" : ""}`}
                onClick={() => setViewMode("cards")}
              >
                Cards
              </button>
              <button
                type="button"
                className={`metric-pill${viewMode === "ratings" ? " active" : ""}`}
                onClick={() => setViewMode("ratings")}
              >
                Ratings
              </button>
            </div>
            {viewMode === "cards" && (
              <>
                <span className="resorts-toolbar-label">Sort</span>
                <div className="metric-pills" role="group" aria-label="Sort resorts">
                  {(
                    [
                      ["days", "Days"],
                      ["vertical", "Vertical"],
                      ["rating", "Rating"],
                      ["recent", "Recent"],
                      ["name", "Name"],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      className={`metric-pill${sortBy === k ? " active" : ""}`}
                      onClick={() => setSortBy(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {seasons.length > 1 && (
            <select
              className="site-select resorts-season-select"
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value)}
              aria-label="Filter by season"
            >
              <option value="">All seasons</option>
              {seasons.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          )}

          {backfillTargets.length > 0 && (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              disabled={!!trailMatchBusy}
              onClick={handleBackfillAll}
            >
              {trailMatchBusy
                ? `Matching trails ${trailMatchBusy.done}/${trailMatchBusy.total}…`
                : `Match trails (${backfillTargets.length} day${backfillTargets.length === 1 ? "" : "s"})`}
            </button>
          )}
        </div>

        {resorts.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">No resorts recorded yet</div>
            <div className="empty-sub">Import a GPX track or start live tracking to populate your resorts.</div>
          </div>
        ) : (
          <>
            <details
              className="dashboard-panel resorts-dashboard card"
              open={dashboardOpen}
              onToggle={(e) => setDashboardOpen(e.currentTarget.open)}
            >
              <summary>
                <div className="panel-title">
                  <span>Dashboard</span>
                  <span className="count">{locationSummaryText}</span>
                </div>
              </summary>
              <div className="dashboard-controls" role="toolbar" aria-label="Resorts dashboard controls">
                <div className="metric-pills" role="group" aria-label="Breakdown dimension">
                  {(
                    [
                      ["location", "Location"],
                      ["resort", "Resort"],
                    ] as const
                  ).map(([dim, label]) => (
                    <button
                      key={dim}
                      type="button"
                      className={`metric-pill${chartDim === dim ? " active" : ""}`}
                      onClick={() => {
                        setChartDim(dim);
                        if (dim === "resort" && chartMetric === "resorts") {
                          setChartMetric("vertical");
                        }
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="dashboard-controls-sep" aria-hidden="true" />
                <div className="metric-pills" role="group" aria-label="Breakdown metric">
                  {(
                    chartDim === "location"
                      ? ([
                          ["days", "Days"],
                          ["vertical", "Vertical"],
                          ["resorts", "Resorts"],
                          ["distance", "Distance"],
                          ["time", "Time"],
                        ] as const)
                      : ([
                          ["vertical", "Vertical"],
                          ["days", "Days"],
                          ["distance", "Distance"],
                          ["time", "Time"],
                        ] as const)
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      className={`metric-pill${effectiveMetric === m ? " active" : ""}`}
                      onClick={() => setChartMetric(m)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="dashboard-chart-single">
                <ResortBreakdownChart
                  data={chartData}
                  metric={effectiveMetric}
                  dimension={chartDim}
                  units={settings?.units ?? "imperial"}
                  activeKey={chartDim === "location" ? (locationFilter || null) : null}
                  onSegmentClick={(key) => {
                    if (chartDim === "location") {
                      if (key) setLocationFilter((prev) => (prev === key ? "" : key));
                    } else if (key && key !== UNKNOWN_KEY) {
                      navigate(`/resorts/${encodeURIComponent(key)}`);
                    }
                  }}
                />
              </div>
            </details>

            {(trimmedQuery || locationFilter) && (
              <div className="resorts-search-count">
                <span>
                  Showing {visibleResorts.length} of {resorts.length}{" "}
                  {resorts.length === 1 ? "resort" : "resorts"}
                  {locationFilter ? ` in ${locationFilterLabel}` : ""}
                </span>
                {locationFilter && (
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={() => setLocationFilter("")}
                  >
                    ✕ {locationFilterLabel}
                  </button>
                )}
              </div>
            )}

            {visibleResorts.length === 0 ? (
              <div className="empty-state">
                <div className="empty-title">
                  {trimmedQuery
                    ? `No resorts match "${searchQuery.trim()}"${locationFilter ? ` in ${locationFilterLabel}` : ""}`
                    : `No resorts in ${locationFilterLabel}`}
                </div>
                <div className="empty-sub">
                  {trimmedQuery && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSearchQuery("")}>
                      Clear search
                    </button>
                  )}
                  {locationFilter && (
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLocationFilter("")}>
                      Clear location
                    </button>
                  )}
                </div>
              </div>
            ) : viewMode === "ratings" ? (
              <div className="card ratings-table-card">
                <div className="panel-title">
                  <span>Resort Ratings</span>
                  <span className="count">
                    {trimmedQuery || locationFilter
                      ? `${ratingRows.length} of ${resorts.length} resorts`
                      : `${ratingRows.filter((r) => r.ratingSummary.hasAny).length}/${ratingRows.length} rated · tap a resort to edit`}
                  </span>
                </div>
                <div className="table-scroll">
                  <table className="ratings-matrix-table">
                    <thead>
                      <tr>
                        <th className="sortable ratings-col-sticky" onClick={() => toggleRatingSort("name")}>
                          Resort{sortIndicator("name")}
                        </th>
                        <th className="sortable" onClick={() => toggleRatingSort("personal")}>
                          Personal{sortIndicator("personal")}
                        </th>
                        <th className="sortable" onClick={() => toggleRatingSort("weighted")}>
                          Weighted{sortIndicator("weighted")}
                        </th>
                        <th className="sortable" onClick={() => toggleRatingSort("average")}>
                          Avg{sortIndicator("average")}
                        </th>
                        {RESORT_RATING_CATEGORIES.map((cat) => (
                          <th
                            key={cat.key}
                            className="sortable"
                            title={`${cat.label} (${Math.round(cat.weight * 100)}%)${cat.description ? ` · ${cat.description}` : ""}`}
                            onClick={() => toggleRatingSort(cat.key)}
                          >
                            <span>{cat.shortLabel}{sortIndicator(cat.key)}</span>
                            <span className="ratings-th-weight">{Math.round(cat.weight * 100)}%</span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {ratingRows.map((r) => {
                        const s = r.ratingSummary;
                        return (
                          <tr
                            key={r.officialName}
                            className="ratings-row-clickable"
                            tabIndex={0}
                            onClick={() => navigate(`/resorts/${encodeURIComponent(r.officialName)}`)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                navigate(`/resorts/${encodeURIComponent(r.officialName)}`);
                              }
                            }}
                          >
                            <td className="ratings-col-sticky ratings-resort-cell">
                              <span className="ratings-resort-name">{r.displayName}</span>
                              {s.filledCount > 0 && s.filledCount < s.totalCount && (
                                <span className="ratings-partial-tag">{s.filledCount}/{s.totalCount}</span>
                              )}
                            </td>
                            <td className={`ratings-score-cell ${ratingTierClass(s.personal)}`}>
                              <b>{formatRatingScore(s.personal)}</b>
                            </td>
                            <td className={`ratings-score-cell ${ratingTierClass(s.weightedAverage)}`}>
                              <b>{formatRatingScore(s.weightedAverage)}</b>
                            </td>
                            <td className="ratings-score-cell dim">
                              {formatRatingScore(s.average)}
                            </td>
                            {RESORT_RATING_CATEGORIES.map((cat) => {
                              const v = r.rating?.scores?.[cat.key];
                              return (
                                <td key={cat.key} className={`ratings-score-cell ${ratingTierClass(v ?? null)}`}>
                                  {v != null ? v : "—"}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="resorts-grid">
                {visibleResorts.map((r) => (
                  <button
                    key={r.officialName}
                    type="button"
                    className="resort-card card"
                    onClick={() => navigate(`/resorts/${encodeURIComponent(r.officialName)}`)}
                  >
                    <div className="resort-card-head">
                      <div className="resort-card-titles">
                        <div className="resort-card-name">{r.displayName}</div>
                        {(r.hasAlias || r.location) && (
                          <div className="resort-card-official">
                            {r.hasAlias ? r.officialName : ""}
                            {r.hasAlias && r.location ? " · " : ""}
                            {r.location}
                          </div>
                        )}
                      </div>
                      <div className="resort-card-badges">
                        {r.ratingSummary.hasAny && (
                          <span
                            className={`resort-rating-badge ${ratingTierClass(r.ratingSummary.weightedAverage ?? r.ratingSummary.personal)}`}
                            title={`Weighted: ${formatRatingScore(r.ratingSummary.weightedAverage)} · Personal: ${formatRatingScore(r.ratingSummary.personal)}`}
                          >
                            ★ {formatRatingScore(r.ratingSummary.weightedAverage ?? r.ratingSummary.personal)}
                            {r.ratingSummary.weightedAverage !== null && r.ratingSummary.personal !== null && (
                              <span className="resort-rating-badge-sub"> · {r.ratingSummary.personal.toFixed(1)}</span>
                            )}
                          </span>
                        )}
                        <span className="resort-days-badge">
                          {r.days} {r.days === 1 ? "day" : "days"}
                        </span>
                      </div>
                    </div>

                    <div className="resort-card-stats">
                      <div className="resort-mini-stat">
                        <span className="resort-mini-val">{fmt.vertical(r.verticalDrop)}</span>
                        <span className="resort-mini-lbl">Vertical</span>
                      </div>
                      <div className="resort-mini-stat">
                        <span className="resort-mini-val">{r.runs}</span>
                        <span className="resort-mini-lbl">Runs</span>
                      </div>
                      <div className="resort-mini-stat">
                        <span className="resort-mini-val">{fmt.distance(r.skiDistance, 1)}</span>
                        <span className="resort-mini-lbl">Ski dist</span>
                      </div>
                      <div className="resort-mini-stat">
                        <span className="resort-mini-val fast-val">{r.maxSpeed > 0 ? fmt.speed(r.maxSpeed) : "—"}</span>
                        <span className="resort-mini-lbl">Max spd</span>
                      </div>
                    </div>

                    {(r.difficultyBreakdown.length > 0 || r.topTrails.length > 0) && (
                      <div className="resort-card-trails">
                        <div className="resort-card-trails-head">
                          <span>
                            {r.uniqueTrails} {r.uniqueTrails === 1 ? "trail" : "trails"}
                            {r.uniqueLifts > 0 ? ` · ${r.uniqueLifts} ${r.uniqueLifts === 1 ? "lift" : "lifts"}` : ""}
                          </span>
                          {r.matchedDays < r.gpxDays && (
                            <span>{r.matchedDays}/{r.gpxDays}d matched</span>
                          )}
                        </div>
                        {r.difficultyBreakdown.length > 0 && (
                          <div className="resort-card-diff-bar" aria-label="Difficulty breakdown">
                            {r.difficultyBreakdown.map((d) => (
                              <div
                                key={d.difficulty}
                                className={`trail-diff-seg diff-bg-${d.difficulty}`}
                                style={{ width: `${Math.max(1, d.fraction * 100)}%` }}
                                title={`${DIFFICULTY_META[d.difficulty].shortLabel}: ${Math.round(d.fraction * 100)}%`}
                              />
                            ))}
                          </div>
                        )}
                        {r.topTrails.length > 0 && (
                          <div className="resort-card-top-trails">
                            {r.topTrails.map((t) => {
                              const meta = DIFFICULTY_META[t.difficulty];
                              return (
                                <div key={`${t.name}|${t.difficulty}`} className="resort-card-trail-row">
                                  <span className={`diff-sym diff-${t.difficulty}`}>{meta.symbol}</span>
                                  <span className="resort-card-trail-name">{t.name}</span>
                                  <span className="resort-card-trail-meta">
                                    <b>{t.visits}×</b>
                                    {t.verticalDropM > 0 ? ` · ${fmt.vertical(t.verticalDropM)}` : ` · ${formatDuration(t.timeSec)}`}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="resort-card-foot">
                      <span>Last skied {formatDate(r.lastVisit, 0, dateFormat)}</span>
                      <span>
                        {r.seasons > 1 ? `${r.seasons} seasons · ` : ""}View stats →
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
