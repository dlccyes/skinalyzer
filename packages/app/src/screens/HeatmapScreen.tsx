import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { formatDate, formatResortName, formatResortSplit, makeFormatter, normalizeResortName, resolveSessionResortShares } from "@skinalyzer/core";
import { MultiDayHeatmap, type HeatmapTrackInput } from "@skinalyzer/ui";
import { getSettings, loadDb } from "../data/db";
import { ensureDemoSeeded } from "../data/demo";
import { loadHeatmapTracks } from "../data/heatmapTracks";
import { applyFilters, withRecords } from "../data/filter";
import type { Settings, SkiSessionRecord } from "../data/model";

export function HeatmapScreen() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialResort = useMemo(() => {
    const q = searchParams.get("resort");
    return q ? normalizeResortName(q) : "";
  }, [searchParams]);
  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [resortFilter, setResortFilter] = useState<string>(initialResort);
  const [seasonFilter, setSeasonFilter] = useState<string>("");
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [activeTracks, setActiveTracks] = useState<HeatmapTrackInput[]>([]);
  const [loadingCount, setLoadingCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await ensureDemoSeeded();
      const [doc, cfg] = await Promise.all([loadDb(), getSettings()]);
      if (cancelled) return;
      setSettings(cfg);
      // When deep-linked to a specific resort, include all its GPX days regardless of list filters
      const base = initialResort ? doc.sessions : applyFilters(withRecords(doc.sessions), cfg.filters);
      const gpxSessions = base.filter((s) => !s.manual && s.trackRef);
      setSessions(gpxSessions.sort((a, b) => b.startTime - a.startTime));
    })();
    return () => { cancelled = true; };
  }, [initialResort]);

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
  const seasons = useMemo(
    () => [...new Set(sessions.map((s) => s.season).filter((v): v is string => !!v))].sort().reverse(),
    [sessions],
  );

  const visibleSessions = useMemo(
    () =>
      sessions.filter((s) => {
        if (resortFilter) {
          const shares = resolveSessionResortShares(s);
          if (shares && shares.length >= 2) {
            if (!shares.some((b) => normalizeResortName(b.resort) === resortFilter)) return false;
          } else if (!s.resort || normalizeResortName(s.resort) !== resortFilter) {
            return false;
          }
        }
        if (seasonFilter && s.season !== seasonFilter) return false;
        return true;
      }),
    [sessions, resortFilter, seasonFilter],
  );

  const activeSessions = useMemo(
    () => visibleSessions.filter((s) => !excludedIds.has(s.id)),
    [visibleSessions, excludedIds],
  );

  // Lazily parse & cache track coordinates for active sessions
  useEffect(() => {
    if (!settings) return;
    if (activeSessions.length === 0) {
      setActiveTracks([]);
      setLoadingCount(0);
      return;
    }

    const signal = { cancelled: false };
    setLoadingCount(activeSessions.length);
    void loadHeatmapTracks(
      activeSessions,
      settings,
      (loaded, done, total) => {
        if (signal.cancelled) return;
        setActiveTracks(loaded);
        setLoadingCount(Math.max(0, total - done));
      },
      signal,
      resortFilter || undefined,
    ).then((loaded) => {
      if (!signal.cancelled) {
        setActiveTracks(loaded);
        setLoadingCount(0);
      }
    });

    return () => { signal.cancelled = true; };
  }, [activeSessions, settings, resortFilter]);

  const fmt = makeFormatter(settings?.units ?? "imperial");
  const totalVert = activeSessions.reduce((s, r) => s + r.totalVerticalDrop, 0);
  const totalDist = activeSessions.reduce((s, r) => s + r.skiDistance, 0);
  const totalRuns = activeSessions.reduce((s, r) => s + r.runCount, 0);

  const toggleDay = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="screen">
      <header className="app-header">
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={() => (initialResort ? navigate(`/resorts/${encodeURIComponent(initialResort)}`) : navigate("/"))}
        >
          ← Back
        </button>
        <span className="app-title">🗺️ Multi-Day Ski Heatmap</span>
        <div className="header-actions">
          {resorts.length > 0 && (
            <select
              className="filter-pill"
              value={resortFilter}
              onChange={(e) => setResortFilter(e.target.value)}
              aria-label="Filter by resort"
            >
              <option value="">All resorts ({resorts.length})</option>
              {resorts.map((r) => (
                <option key={r} value={r}>{formatResortName(r, settings?.resortAliases)}</option>
              ))}
            </select>
          )}
          {seasons.length > 0 && (
            <select
              className="filter-pill"
              value={seasonFilter}
              onChange={(e) => setSeasonFilter(e.target.value)}
              aria-label="Filter by season"
            >
              <option value="">All seasons</option>
              {seasons.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
        </div>
      </header>

      <div className="heatmap-layout">
        <aside className="heatmap-sidebar">
          <div className="heatmap-summary">
            <div><b>{activeSessions.length}</b> day{activeSessions.length === 1 ? "" : "s"}</div>
            <div><b>{totalRuns}</b> runs</div>
            <div><b>{fmt.vertical(totalVert)}</b> vert</div>
            <div><b>{fmt.distance(totalDist)}</b> ski</div>
          </div>

          {loadingCount > 0 && (
            <div className="heatmap-loading">Loading {loadingCount} track{loadingCount === 1 ? "" : "s"}…</div>
          )}

          <div className="heatmap-day-list">
            {visibleSessions.length === 0 ? (
              <div className="empty">No GPX sessions available. Import GPX files on the main page first.</div>
            ) : (
              visibleSessions.map((s) => {
                const checked = !excludedIds.has(s.id);
                return (
                  <label key={s.id} className={`heatmap-day-row${checked ? "" : " muted"}`}>
                    <input type="checkbox" checked={checked} onChange={() => toggleDay(s.id)} />
                    <div className="heatmap-day-info">
                      <span className="heatmap-day-title">
                        {formatDate(s.startTime, s.tzOffsetMinutes ?? 0, settings?.dateFormat ?? "ymd")}
                        {(() => {
                          const label = formatResortSplit(s.resort, resolveSessionResortShares(s), settings?.resortAliases);
                          return label ? ` · ${label}` : "";
                        })()}
                      </span>
                      <span className="heatmap-day-meta">
                        {s.runCount} runs · {fmt.vertical(s.totalVerticalDrop)} · {fmt.distance(s.skiDistance)}
                      </span>
                    </div>
                  </label>
                );
              })
            )}
          </div>
        </aside>

        <main className="heatmap-main">
          <MultiDayHeatmap
            tracks={activeTracks}
            initialBase={settings?.mapBase ?? "topo"}
            initialShowPistes={settings?.showPistes ?? true}
          />
        </main>
      </div>
    </div>
  );
}
