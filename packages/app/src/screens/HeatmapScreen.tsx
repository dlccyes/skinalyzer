import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { formatDate, makeFormatter, parseGPX } from "@skinalyzer/core";
import { MultiDayHeatmap, type HeatmapTrackInput } from "@skinalyzer/ui";
import { getSettings, loadDb } from "../data/db";
import { ensureDemoSeeded } from "../data/demo";
import { readTrack } from "../data/trackStore";
import { analyzeWithSettings } from "../data/analyze";
import { applyFilters } from "../data/filter";
import type { Settings, SkiSessionRecord } from "../data/model";

export function HeatmapScreen() {
  const navigate = useNavigate();
  const [sessions, setSessions] = useState<SkiSessionRecord[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [resortFilter, setResortFilter] = useState<string>("");
  const [seasonFilter, setSeasonFilter] = useState<string>("");
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  const [loadedTracks, setLoadedTracks] = useState<Map<string, HeatmapTrackInput>>(new Map());
  const [loadingCount, setLoadingCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await ensureDemoSeeded();
      const [doc, cfg] = await Promise.all([loadDb(), getSettings()]);
      if (cancelled) return;
      setSettings(cfg);
      // Start from non-manual GPX sessions matching current list filters (or all if user clears)
      const gpxSessions = applyFilters(doc.sessions, cfg.filters).filter((s) => !s.manual && s.trackRef);
      setSessions(gpxSessions.sort((a, b) => b.startTime - a.startTime));
    })();
    return () => { cancelled = true; };
  }, []);

  const resorts = useMemo(
    () => [...new Set(sessions.map((s) => s.resort).filter((v): v is string => !!v))].sort(),
    [sessions],
  );
  const seasons = useMemo(
    () => [...new Set(sessions.map((s) => s.season).filter((v): v is string => !!v))].sort().reverse(),
    [sessions],
  );

  const visibleSessions = useMemo(
    () =>
      sessions.filter((s) => {
        if (resortFilter && s.resort !== resortFilter) return false;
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
    const toLoad = activeSessions.filter((s) => !loadedTracks.has(s.id));
    if (toLoad.length === 0) return;

    let cancelled = false;
    setLoadingCount(toLoad.length);

    (async () => {
      const nextEntries: [string, HeatmapTrackInput][] = [];
      for (const rec of toLoad) {
        try {
          const text = await readTrack(rec.trackRef);
          const parsed = parseGPX(text, rec.fileName ?? "session.gpx");
          const analysed = await analyzeWithSettings(parsed, settings);
          const allPoints: [number, number][] = [];
          const downhillPoints: [number, number][] = [];
          for (let i = 0; i < analysed.fixes.length; i++) {
            const pt: [number, number] = [analysed.fixes[i].lat, analysed.fixes[i].lon];
            allPoints.push(pt);
            if (analysed.fixPhase[i] === "run") downhillPoints.push(pt);
          }
          nextEntries.push([
            rec.id,
            {
              id: rec.id,
              label: `${formatDate(rec.startTime, rec.tzOffsetMinutes ?? 0, settings.dateFormat)} ${rec.resort ?? ""}`.trim(),
              resort: rec.resort,
              allPoints,
              downhillPoints,
            },
          ]);
        } catch {
          // skip unreadable track
        }
      }
      if (!cancelled) {
        setLoadedTracks((prev) => {
          const merged = new Map(prev);
          for (const [k, v] of nextEntries) merged.set(k, v);
          return merged;
        });
        setLoadingCount(0);
      }
    })();

    return () => { cancelled = true; };
  }, [activeSessions, loadedTracks, settings]);

  const activeTracks = useMemo(
    () =>
      activeSessions
        .map((s) => loadedTracks.get(s.id))
        .filter((t): t is HeatmapTrackInput => t != null),
    [activeSessions, loadedTracks],
  );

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
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => navigate("/")}>← Back</button>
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
              {resorts.map((r) => <option key={r} value={r}>{r}</option>)}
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
                        {s.resort ? ` · ${s.resort}` : ""}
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
