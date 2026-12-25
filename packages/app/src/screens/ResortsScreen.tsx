import { usePageScroll, useViewState } from "../usePageScroll";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  aggregateTrailAnalyses,
  DIFFICULTY_META,
  formatDate,
  formatDuration,
  formatResortName,
  makeFormatter,
  normalizeResortName,
  type DifficultyBreakdownItem,
  type NamedTrailStat,
} from "@skinalyzer/core";
import { ResortBreakdownChart, type ResortMetric } from "@skinalyzer/ui";
import { getSettings, loadDb, onDbChanged } from "../data/db";
import { groupBreakdown, UNKNOWN_KEY } from "../data/breakdown";
import { ensureDemoSeeded } from "../data/demo";
import { backfillMissingTrailAnalyses, needsTrailBackfill } from "../data/trailMap";
import type { Settings, SkiSessionRecord } from "../data/model";
import { AppTabs } from "../components/AppTabs";
import { DriveSyncPill } from "../components/DriveSyncPill";

type ResortSort = "days" | "vertical" | "recent" | "name";

function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

interface ResortAggregate {
  officialName: string;
  displayName: string;
  hasAlias: boolean;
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
}

export function ResortsScreen() {
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const bodyRef = usePageScroll(Boolean(settings));
  const [sortBy, setSortBy] = useViewState<ResortSort>("sortBy", "days");
  const [chartMetric, setChartMetric] = useViewState<ResortMetric>("chartMetric", "vertical");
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
    const map = new Map<string, { items: SkiSessionRecord[]; seasons: Set<string> }>();

    for (const s of filtered) {
      const official = s.resort ? normalizeResortName(s.resort) : "";
      if (!official) continue;
      let bucket = map.get(official);
      if (!bucket) {
        bucket = { items: [], seasons: new Set() };
        map.set(official, bucket);
      }
      bucket.items.push(s);
      if (s.season) bucket.seasons.add(s.season);
    }

    const list: ResortAggregate[] = [];
    for (const [officialName, bucket] of map) {
      const displayName = formatResortName(officialName, aliases);
      let runs = 0;
      let lifts = 0;
      let verticalDrop = 0;
      let skiDistance = 0;
      let maxSpeed = 0;
      let lastVisit = 0;
      for (const s of bucket.items) {
        runs += s.runCount;
        lifts += s.liftCount;
        verticalDrop += s.totalVerticalDrop;
        skiDistance += s.skiDistance;
        if (s.maxSpeed > maxSpeed) maxSpeed = s.maxSpeed;
        if (s.startTime > lastVisit) lastVisit = s.startTime;
      }
      const gpxItems = bucket.items.filter((s) => !s.manual);
      const matched = gpxItems.filter((s) => !!s.trailAnalysis);
      const aggTrails =
        matched.length > 0
          ? aggregateTrailAnalyses(
              matched.map((s) => ({
                trailAnalysis: s.trailAnalysis,
                startTime: s.startTime,
              })),
            )
          : null;
      list.push({
        officialName,
        displayName,
        hasAlias: displayName !== officialName,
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
      });
    }

    list.sort((a, b) => {
      if (sortBy === "vertical") return b.verticalDrop - a.verticalDrop || b.days - a.days;
      if (sortBy === "recent") return b.lastVisit - a.lastVisit;
      if (sortBy === "name") return a.displayName.localeCompare(b.displayName);
      return b.days - a.days || b.verticalDrop - a.verticalDrop;
    });
    return list;
  }, [filtered, settings?.resortAliases, sortBy]);

  const trimmedQuery = normalizeSearch(searchQuery.trim());
  const visibleResorts = useMemo(
    () =>
      trimmedQuery
        ? resorts.filter((r) => normalizeSearch(`${r.displayName} ${r.officialName}`).includes(trimmedQuery))
        : resorts,
    [resorts, trimmedQuery],
  );

  const fmt = useMemo(() => makeFormatter(settings?.units ?? "imperial"), [settings?.units]);
  const dateFormat = settings?.dateFormat ?? "ymd";
  const chartData = useMemo(
    () => groupBreakdown(filtered, chartMetric, "resort", settings?.resortAliases),
    [filtered, chartMetric, settings?.resortAliases],
  );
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
            <span className="resorts-toolbar-label">Sort by</span>
            <div className="metric-pills" role="group" aria-label="Sort resorts">
              {(
                [
                  ["days", "Days"],
                  ["vertical", "Vertical"],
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
        ) : visibleResorts.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">No resorts match &ldquo;{searchQuery.trim()}&rdquo;</div>
            <div className="empty-sub">
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSearchQuery("")}>
                Clear search
              </button>
            </div>
          </div>
        ) : (
          <>
            {trimmedQuery ? (
              <div className="resorts-search-count">
                Showing {visibleResorts.length} of {resorts.length} {resorts.length === 1 ? "resort" : "resorts"}
              </div>
            ) : (
              <div className="card resorts-chart-card">
                <div className="dashboard-controls" role="toolbar" aria-label="Resort breakdown metric">
                  <span className="resorts-toolbar-label">Chart</span>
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
                        className={`metric-pill${chartMetric === m ? " active" : ""}`}
                        onClick={() => setChartMetric(m)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div style={{ padding: "8px 16px 14px" }}>
                  <ResortBreakdownChart
                    data={chartData}
                    metric={chartMetric}
                    dimension="resort"
                    units={settings?.units ?? "imperial"}
                    onSegmentClick={(official) => {
                      if (official && official !== UNKNOWN_KEY) navigate(`/resorts/${encodeURIComponent(official)}`);
                    }}
                  />
                </div>
              </div>
            )}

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
                    {r.hasAlias && (
                      <div className="resort-card-official">{r.officialName}</div>
                    )}
                  </div>
                  <span className="resort-days-badge">
                    {r.days} {r.days === 1 ? "day" : "days"}
                  </span>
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
          </>
        )}
      </div>
    </div>
  );
}
