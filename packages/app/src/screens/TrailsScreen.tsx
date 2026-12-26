import { usePageScroll, useViewState } from "../usePageScroll";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  aggregateTrailAnalyses,
  formatResortName,
  makeFormatter,
  normalizeResortName,
  resolveSessionResortShares,
} from "@skinalyzer/core";
import { TrailBreakdownPanel } from "@skinalyzer/ui";
import { getSettings, loadDb, onDbChanged } from "../data/db";
import { ensureDemoSeeded } from "../data/demo";
import { backfillMissingTrailAnalyses, needsTrailBackfill } from "../data/trailMap";
import type { Settings, SkiSessionRecord } from "../data/model";
import { AppTabs } from "../components/AppTabs";
import { DriveSyncPill } from "../components/DriveSyncPill";

export function TrailsScreen() {
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const bodyRef = usePageScroll(Boolean(settings));
  const [seasonFilter, setSeasonFilter] = useViewState<string>("seasonFilter", "");
  const [resortFilter, setResortFilter] = useViewState<string>("resortFilter", "");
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
  const resorts = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) {
      const shares = resolveSessionResortShares(s);
      if (shares && shares.length >= 2) {
        for (const b of shares) {
          const norm = normalizeResortName(b.resort);
          if (norm) set.add(norm);
        }
      } else if (s.resort) {
        const norm = normalizeResortName(s.resort);
        if (norm) set.add(norm);
      }
    }
    return [...set].sort();
  }, [sessions]);

  const gpxFiltered = useMemo(
    () =>
      sessions.filter((s) => {
        if (s.manual) return false;
        if (seasonFilter && s.season !== seasonFilter) return false;
        if (resortFilter) {
          const shares = resolveSessionResortShares(s);
          if (shares && shares.length >= 2) {
            if (!shares.some((b) => normalizeResortName(b.resort) === resortFilter)) return false;
          } else {
            if (!s.resort || normalizeResortName(s.resort) !== resortFilter) return false;
          }
        }
        return true;
      }),
    [sessions, seasonFilter, resortFilter],
  );

  const matchedDays = useMemo(
    () => gpxFiltered.filter((s) => !!s.trailAnalysis),
    [gpxFiltered],
  );
  const backfillCount = useMemo(() => gpxFiltered.filter(needsTrailBackfill).length, [gpxFiltered]);
  const unmatchedCount = gpxFiltered.length - matchedDays.length;
  const analysis = useMemo(
    () =>
      matchedDays.length > 0
        ? aggregateTrailAnalyses(
            matchedDays.map((s) => ({
              trailAnalysis: s.trailAnalysis,
              resort: s.resort ? formatResortName(s.resort, settings?.resortAliases) : undefined,
              officialResort: s.resort ? normalizeResortName(s.resort) : undefined,
              startTime: s.startTime,
            })),
            { filterResort: resortFilter || undefined, resortAliases: settings?.resortAliases },
          )
        : null,
    [matchedDays, resortFilter, settings?.resortAliases],
  );

  const fmt = useMemo(() => makeFormatter(settings?.units ?? "imperial"), [settings?.units]);

  const handleBackfill = async () => {
    if (trailMatchBusy || backfillCount <= 0) return;
    setTrailMatchBusy({ done: 0, total: backfillCount });
    try {
      await backfillMissingTrailAnalyses(gpxFiltered, (done, total) => {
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
            onClick={() => navigate("/settings", { state: { from: "/trails" } })}
            title="Settings"
          >
            ⚙️
          </button>
        </div>
      </header>

      <AppTabs active="trails" />

      <div className="tab-screen-body" ref={bodyRef}>
        <div className="resorts-toolbar">
          <div className="tab-search-box">
            <span className="tab-search-icon" aria-hidden="true">🔍</span>
            <input
              type="search"
              className="tab-search-input"
              placeholder="Search trails or lifts…"
              aria-label="Search trails or lifts"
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
                aria-label="Clear trail search"
                onClick={() => setSearchQuery("")}
              >
                ✕
              </button>
            )}
          </div>
          {(seasons.length > 1 || resorts.length > 1) && (
            <div className="resorts-sort-group">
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
              {resorts.length > 1 && (
                <select
                  className="site-select resorts-season-select"
                  value={resortFilter}
                  onChange={(e) => setResortFilter(e.target.value)}
                  aria-label="Filter by resort"
                >
                  <option value="">All resorts</option>
                  {resorts.map((official) => (
                    <option key={official} value={official}>
                      {formatResortName(official, settings?.resortAliases)}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        {gpxFiltered.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">No GPX ski days to analyze</div>
            <div className="empty-sub">Import GPX tracks or record a ski day to view global trail &amp; difficulty stats.</div>
          </div>
        ) : (
          <TrailBreakdownPanel
            analysis={analysis}
            status={trailMatchBusy ? "loading" : analysis ? "ready" : "idle"}
            fmt={fmt}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            onSelectTrail={(trail) => {
              const targetName = trail.baseName ?? trail.name;
              const params = new URLSearchParams();
              const targetResort = resortFilter || trail.resort || "";
              if (targetResort) params.set("resort", targetResort);
              if (seasonFilter) params.set("season", seasonFilter);
              const qs = params.toString();
              navigate(`/trails/${encodeURIComponent(targetName)}${qs ? `?${qs}` : ""}`, {
                state: { from: "/trails", fromLabel: "Trails" },
              });
            }}
            subtitle={
              matchedDays.length > 0
                ? `${matchedDays.length}/${gpxFiltered.length} days matched · by skiing time`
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
      </div>
    </div>
  );
}
