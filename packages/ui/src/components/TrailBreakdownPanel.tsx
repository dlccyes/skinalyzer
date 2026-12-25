import { useMemo, useState, type ReactNode } from "react";
import type {
  NamedLiftStat,
  NamedTrailStat,
  SessionTrailAnalysis,
  TrailDifficulty,
  UnitFormatter,
} from "@skinalyzer/core";
import { DIFFICULTY_META, formatDuration, formatDurationHM } from "@skinalyzer/core";
import { useViewState } from "../useViewState";
import { useSortableRows } from "./useSortableRows";

export interface TrailBreakdownPanelProps {
  analysis: SessionTrailAnalysis | null;
  status?: "idle" | "loading" | "ready" | "error";
  fmt: UnitFormatter;
  onRefresh?: () => void;
  /** Optional subtitle next to the title (defaults to "Weighted by skiing time"). */
  subtitle?: string;
  /** Optional action button/element placed on the right of the header. */
  actionSlot?: ReactNode;
  /** Omit outer card wrapper when embedded inside an existing dashboard panel. */
  flat?: boolean;
  /** Collapse the Top Trails & Lifts tables by default (keeps difficulty bar visible). */
  defaultListsCollapsed?: boolean;
  /** Optional click handler when a trail row is clicked (opens Trail Detail view). */
  onSelectTrail?: (trail: NamedTrailStat) => void;
  /** Optional controlled search query (e.g. from the Trails screen toolbar). */
  searchQuery?: string;
  /** Optional callback for controlled search query changes. */
  onSearchQueryChange?: (query: string) => void;
}

const DIFF_FILTERS: TrailDifficulty[] = ["easy", "intermediate", "advanced", "expert", "unmapped"];

function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function computeAvgPitchDeg(verticalDropM: number, distanceM: number): number {
  if (verticalDropM <= 0 || distanceM <= 0) return 0;
  return Math.asin(Math.min(1, verticalDropM / Math.max(distanceM, verticalDropM, 1))) * (180 / Math.PI);
}

export function TrailBreakdownPanel({
  analysis,
  status = "idle",
  fmt,
  onRefresh,
  subtitle = "Weighted by skiing time",
  actionSlot,
  flat = false,
  defaultListsCollapsed = false,
  onSelectTrail,
  searchQuery: controlledSearch,
  onSearchQueryChange,
}: TrailBreakdownPanelProps) {
  const [showAllTrails, setShowAllTrails] = useViewState("expandedTrails", false);
  const [listsOpen, setListsOpen] = useState(!defaultListsCollapsed);
  const [diffFilter, setDiffFilter] = useViewState<TrailDifficulty | "all">("difficulty", "all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [localSearch, setLocalSearch] = useState("");
  const isControlledSearch = controlledSearch !== undefined;
  const searchQuery = isControlledSearch ? controlledSearch : localSearch;
  const setSearchQuery = (q: string) => {
    if (isControlledSearch) onSearchQueryChange?.(q);
    else setLocalSearch(q);
  };

  const topTrails = analysis?.topTrails ?? [];
  const topLifts = analysis?.topLifts ?? [];
  const difficultyBreakdown = analysis?.difficultyBreakdown ?? [];

  const availableDiffs = useMemo(() => {
    const present = new Set(topTrails.map((t) => t.difficulty));
    return DIFF_FILTERS.filter((d) => present.has(d));
  }, [topTrails]);

  const trimmedQuery = normalizeSearch(searchQuery.trim());

  const filteredTrails = useMemo(
    () =>
      topTrails.filter((t) => {
        if (diffFilter !== "all" && t.difficulty !== diffFilter) return false;
        if (trimmedQuery) {
          const hay = normalizeSearch(`${t.name} ${t.baseName ?? ""} ${t.resort ?? ""}`);
          if (!hay.includes(trimmedQuery)) return false;
        }
        return true;
      }),
    [topTrails, diffFilter, trimmedQuery],
  );

  const filteredLifts = useMemo(
    () =>
      trimmedQuery
        ? topLifts.filter((l) => normalizeSearch(l.name).includes(trimmedQuery))
        : topLifts,
    [topLifts, trimmedQuery],
  );

  const hasMultiDay = useMemo(
    () => topTrails.some((t) => (t.days ?? 1) > 1),
    [topTrails],
  );

  const trailColumns = useMemo(
    () => [
      { key: "name", accessor: (t: NamedTrailStat) => t.name },
      { key: "visits", accessor: (t: NamedTrailStat) => t.visits },
      { key: "vert", accessor: (t: NamedTrailStat) => t.verticalDropM },
      { key: "dist", accessor: (t: NamedTrailStat) => t.distanceM },
      { key: "time", accessor: (t: NamedTrailStat) => t.timeSec },
      { key: "avgSpd", accessor: (t: NamedTrailStat) => (t.timeSec > 0 ? t.distanceM / t.timeSec : 0) },
      { key: "maxSpd", accessor: (t: NamedTrailStat) => t.maxSpeed ?? 0 },
      { key: "avgPitch", accessor: (t: NamedTrailStat) => computeAvgPitchDeg(t.verticalDropM, t.distanceM) },
      { key: "maxPitch", accessor: (t: NamedTrailStat) => t.maxPitchDeg ?? 0 },
    ],
    [],
  );

  const liftColumns = useMemo(
    () => [
      { key: "name", accessor: (l: NamedLiftStat) => l.name },
      { key: "rides", accessor: (l: NamedLiftStat) => l.rides },
      { key: "vert", accessor: (l: NamedLiftStat) => l.verticalGainM },
      { key: "avgVert", accessor: (l: NamedLiftStat) => l.verticalGainM / Math.max(1, l.rides) },
      { key: "time", accessor: (l: NamedLiftStat) => l.timeSec },
      { key: "avgTime", accessor: (l: NamedLiftStat) => l.timeSec / Math.max(1, l.rides) },
    ],
    [],
  );

  const trailSort = useSortableRows(filteredTrails, trailColumns, "trails");
  const liftSort = useSortableRows(filteredLifts, liftColumns, "lifts");

  if (status === "idle" && !analysis && !actionSlot) return null;

  const wrapperClass = flat ? "trail-panel trail-panel-flat" : "card trail-panel";

  if (!analysis || (difficultyBreakdown.length === 0 && topTrails.length === 0 && topLifts.length === 0)) {
    return (
      <div className={wrapperClass} data-jump="Difficulty">
        <div className="panel-title">
          <span>Trails &amp; Difficulty</span>
          <span className="panel-hint">
            {status === "loading"
              ? "Loading OpenStreetMap trails…"
              : status === "error"
                ? "Trail map unavailable offline"
                : subtitle}
          </span>
          {actionSlot}
          {status === "error" && onRefresh && (
            <button type="button" className="btn btn-xs btn-ghost trail-refresh-btn" onClick={onRefresh}>
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  const visibleTrails = showAllTrails || trimmedQuery ? trailSort.sorted : trailSort.sorted.slice(0, 12);

  return (
    <div className={wrapperClass} data-jump="Difficulty">
      <div className="panel-title">
        <span>Trails &amp; Difficulty</span>
        <span className="count">{subtitle}</span>
        {actionSlot}
        {onRefresh && (
          <button
            type="button"
            className="btn btn-xs btn-ghost trail-refresh-btn"
            onClick={onRefresh}
            title="Refresh OpenStreetMap trail map"
          >
            ↻
          </button>
        )}
      </div>

      {difficultyBreakdown.length > 0 && !(isControlledSearch && trimmedQuery) && (
        <div className="trail-diff-section">
          <div className="trail-diff-bar" role="img" aria-label="Skiing time by trail difficulty">
            {difficultyBreakdown.map((item) => {
              const meta = DIFFICULTY_META[item.difficulty];
              const pct = Math.max(0.5, item.fraction * 100);
              return (
                <div
                  key={item.difficulty}
                  className={`trail-diff-seg diff-bg-${item.difficulty}`}
                  style={{ width: `${pct}%` }}
                  title={`${meta.label}: ${Math.round(item.fraction * 100)}% (${formatDurationHM(item.timeSec)})`}
                />
              );
            })}
          </div>
          <div className="trail-diff-legend">
            {difficultyBreakdown.map((item) => {
              const meta = DIFFICULTY_META[item.difficulty];
              const pct = Math.round(item.fraction * 100);
              return (
                <div key={item.difficulty} className="trail-diff-pill">
                  <span className={`diff-sym diff-${item.difficulty}`}>{meta.symbol}</span>
                  <span className="trail-diff-name">{meta.shortLabel}</span>
                  <span className="trail-diff-pct">{pct}%</span>
                  <span className="trail-diff-sub">
                    {formatDurationHM(item.timeSec)} · {fmt.vertical(item.verticalDropM)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(topTrails.length > 0 || topLifts.length > 0) && (
        <>
          {defaultListsCollapsed && (
            <div className="trail-lists-toggle-bar">
              <button
                type="button"
                className="btn btn-xs btn-ghost trail-lists-toggle-btn"
                onClick={() => setListsOpen((v) => !v)}
              >
                {listsOpen
                  ? "▾ Hide trail & lift stats"
                  : `▸ Show trail & lift stats (${topTrails.length} trails · ${topLifts.length} lifts)`}
              </button>
            </div>
          )}

          {listsOpen && (
            <div className="trail-stats-sections">
              {trimmedQuery && filteredTrails.length === 0 && filteredLifts.length === 0 && (
                <div className="trail-search-empty">
                  <span>No trails or lifts match &ldquo;{searchQuery.trim()}&rdquo;</span>
                  <div className="trail-search-empty-actions">
                    {diffFilter !== "all" && (
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost"
                        onClick={() => setDiffFilter("all")}
                      >
                        Clear difficulty filter
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost"
                      onClick={() => {
                        setSearchQuery("");
                        setSearchOpen(false);
                      }}
                    >
                      Clear search
                    </button>
                  </div>
                </div>
              )}

              {topTrails.length > 0 && (!trimmedQuery || filteredTrails.length > 0 || diffFilter !== "all") && (
                <div className="trail-stats-section" data-jump="Trail stats">
                  <div className="trail-stats-header">
                    <div className="trail-stats-title">
                      <span>Trail Stats</span>
                      <span className="count">
                        {filteredTrails.length === topTrails.length
                          ? `${topTrails.length} unique`
                          : `${filteredTrails.length} of ${topTrails.length}`}
                      </span>
                    </div>
                    <div className="trail-stats-tools">
                      {!isControlledSearch && (searchOpen || searchQuery ? (
                        <div className="trail-search-box">
                          <input
                            type="search"
                            className="trail-search-input"
                            autoFocus
                            placeholder="Search trails or lifts…"
                            aria-label="Search trails or lifts"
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
                            aria-label="Close trail search"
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
                          aria-label="Search trails or lifts"
                        >
                          🔍 Search
                        </button>
                      ))}
                      {availableDiffs.length > 1 && (
                        <div className="trail-diff-filters" role="group" aria-label="Filter trails by difficulty">
                          <button
                            type="button"
                            className={`trail-filter-chip${diffFilter === "all" ? " active" : ""}`}
                            onClick={() => { setDiffFilter("all"); setShowAllTrails(false); }}
                          >
                            All
                          </button>
                          {availableDiffs.map((d) => {
                            const meta = DIFFICULTY_META[d];
                            return (
                              <button
                                key={d}
                                type="button"
                                className={`trail-filter-chip${diffFilter === d ? " active" : ""}`}
                                onClick={() => { setDiffFilter(d); setShowAllTrails(false); }}
                              >
                                <span className={`diff-sym diff-${d}`}>{meta.symbol}</span>
                                <span>{meta.shortLabel}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="table-scroll">
                    <table className="trail-stats-table">
                      <thead>
                        <tr>
                          <th className="sortable" onClick={() => trailSort.toggle("name")}>
                            Trail{trailSort.indicator("name")}
                          </th>
                          <th className="sortable" onClick={() => trailSort.toggle("visits")}>
                            {hasMultiDay ? "Runs / Days" : "Runs"}{trailSort.indicator("visits")}
                          </th>
                          <th className="sortable" onClick={() => trailSort.toggle("vert")}>
                            Vertical{trailSort.indicator("vert")}
                          </th>
                          <th className="sortable" onClick={() => trailSort.toggle("dist")}>
                            Distance{trailSort.indicator("dist")}
                          </th>
                          <th className="sortable" onClick={() => trailSort.toggle("time")}>
                            Time{trailSort.indicator("time")}
                          </th>
                          <th className="sortable" onClick={() => trailSort.toggle("avgSpd")}>
                            Avg spd{trailSort.indicator("avgSpd")}
                          </th>
                          <th className="sortable" onClick={() => trailSort.toggle("maxSpd")}>
                            Max spd{trailSort.indicator("maxSpd")}
                          </th>
                          <th className="sortable" onClick={() => trailSort.toggle("avgPitch")}>
                            Avg pitch{trailSort.indicator("avgPitch")}
                          </th>
                          <th className="sortable" onClick={() => trailSort.toggle("maxPitch")}>
                            Max pitch{trailSort.indicator("maxPitch")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleTrails.map((t) => {
                          const meta = DIFFICULTY_META[t.difficulty];
                          const avgSpd = t.timeSec > 0 ? t.distanceM / t.timeSec : 0;
                          const avgPitch = computeAvgPitchDeg(t.verticalDropM, t.distanceM);
                          return (
                            <tr
                              key={`${t.name}|${t.difficulty}`}
                              className={onSelectTrail ? "trail-row-clickable" : undefined}
                              tabIndex={onSelectTrail ? 0 : undefined}
                              onClick={onSelectTrail ? () => onSelectTrail(t) : undefined}
                              onKeyDown={
                                onSelectTrail
                                  ? (e) => {
                                      if (e.key === "Enter" || e.key === " ") {
                                        e.preventDefault();
                                        onSelectTrail(t);
                                      }
                                    }
                                  : undefined
                              }
                            >
                              <td>
                                <span className="trail-table-name">
                                  <span className={`diff-sym diff-${t.difficulty}`} title={meta.label}>
                                    {meta.symbol}
                                  </span>
                                  <span className="trail-table-label">{t.name}</span>
                                  {onSelectTrail && (
                                    <span className="trail-row-chevron" aria-hidden="true">›</span>
                                  )}
                                </span>
                              </td>
                              <td>
                                <b>{t.visits}×</b>
                                {hasMultiDay && t.days && (
                                  <span className="muted"> · {t.days}d</span>
                                )}
                              </td>
                              <td className="run-val">
                                {t.verticalDropM > 0 ? fmt.vertical(t.verticalDropM) : "—"}
                              </td>
                              <td>{t.distanceM > 0 ? fmt.distance(t.distanceM, 2) : "—"}</td>
                              <td>{formatDuration(t.timeSec)}</td>
                              <td>{avgSpd > 0 ? fmt.speed(avgSpd) : "—"}</td>
                              <td className="fast-val">
                                {t.maxSpeed && t.maxSpeed > 0 ? fmt.speed(t.maxSpeed) : "—"}
                              </td>
                              <td>{avgPitch > 0 ? fmt.pitch(avgPitch) : "—"}</td>
                              <td>
                                {t.maxPitchDeg && t.maxPitchDeg > 0 ? fmt.pitch(t.maxPitchDeg) : "—"}
                              </td>
                            </tr>
                          );
                        })}
                        {visibleTrails.length === 0 && (
                          <tr>
                            <td colSpan={9} className="muted" style={{ textAlign: "center", padding: "18px 10px" }}>
                              No trails match &ldquo;{searchQuery.trim()}&rdquo;
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  {!trimmedQuery && trailSort.sorted.length > 12 && (
                    <div className="trail-more-wrap">
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost"
                        onClick={() => setShowAllTrails((v) => !v)}
                      >
                        {showAllTrails ? "Show top 12" : `Show all ${trailSort.sorted.length} trails`}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {topLifts.length > 0 && (!trimmedQuery || filteredLifts.length > 0) && (
                <div className="trail-stats-section" data-jump="Lift stats">
                  <div className="trail-stats-header">
                    <div className="trail-stats-title">
                      <span>Lifts Ridden</span>
                      <span className="count">
                        {filteredLifts.length === topLifts.length
                          ? `${topLifts.length} unique`
                          : `${filteredLifts.length} of ${topLifts.length}`}
                      </span>
                    </div>
                  </div>
                  <div className="table-scroll">
                    <table className="trail-stats-table">
                      <thead>
                        <tr>
                          <th className="sortable" onClick={() => liftSort.toggle("name")}>
                            Lift{liftSort.indicator("name")}
                          </th>
                          <th className="sortable" onClick={() => liftSort.toggle("rides")}>
                            Rides{liftSort.indicator("rides")}
                          </th>
                          <th className="sortable" onClick={() => liftSort.toggle("vert")}>
                            Total vert{liftSort.indicator("vert")}
                          </th>
                          <th className="sortable" onClick={() => liftSort.toggle("avgVert")}>
                            Avg climb{liftSort.indicator("avgVert")}
                          </th>
                          <th className="sortable" onClick={() => liftSort.toggle("time")}>
                            Total time{liftSort.indicator("time")}
                          </th>
                          <th className="sortable" onClick={() => liftSort.toggle("avgTime")}>
                            Avg ride{liftSort.indicator("avgTime")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {liftSort.sorted.map((l) => (
                          <tr key={l.name}>
                            <td>
                              <span className="trail-table-name">
                                <span className="trail-lift-icon" aria-hidden="true">▲</span>
                                <span className="trail-table-label">{l.name}</span>
                              </span>
                            </td>
                            <td><b>{l.rides}×</b></td>
                            <td className="lift-val">+{fmt.vertical(l.verticalGainM)}</td>
                            <td className="dim">+{fmt.vertical(l.verticalGainM / Math.max(1, l.rides))}</td>
                            <td>{formatDurationHM(l.timeSec)}</td>
                            <td className="dim">{formatDuration(l.timeSec / Math.max(1, l.rides))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
