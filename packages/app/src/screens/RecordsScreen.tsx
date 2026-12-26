import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  formatClockHM, formatDate, formatDuration, formatResortSplit, makeFormatter, parseGPX, resolveSessionResortShares,
  type RunPhase, type UnitFormatter,
} from "@skinalyzer/core";
import { AppTabs } from "../components/AppTabs";
import { DriveSyncPill } from "../components/DriveSyncPill";
import { RecordLabel } from "../components/RecordLabels";
import { analyzeWithSettings } from "../data/analyze";
import { loadDb, onDbChanged } from "../data/db";
import { personalBests, type PersonalBest, type RecordType } from "../data/filter";
import type { Settings } from "../data/model";
import { readTrack } from "../data/trackStore";
import { usePageScroll } from "../usePageScroll";

const RUN_RECORD_FIELD: Partial<Record<RecordType, "maxSpeed" | "maxPitchDeg" | "distance" | "verticalDrop">> = {
  speed: "maxSpeed",
  pitch: "maxPitchDeg",
  "run dist": "distance",
  "run vert": "verticalDrop",
};

function isRunRecord(label: RecordType): boolean {
  return label in RUN_RECORD_FIELD;
}

function displayBest({ label, value }: PersonalBest, fmt: UnitFormatter) {
  switch (label) {
    case "speed": return ["Max speed", fmt.speed(value)];
    case "pitch": return ["Max pitch", fmt.pitch(value)];
    case "run dist": return ["Longest run", fmt.distance(value)];
    case "run vert": return ["Highest vert run", fmt.vertical(value)];
    case "ski time": return ["Ski time", formatDuration(value, true)];
    case "dist": return ["Ski distance", fmt.distance(value)];
    case "vert": return ["Vertical drop", fmt.vertical(value)];
    default: return [<RecordLabel label={label} />, formatDuration(value, true)];
  }
}

function runContext({ label, value, track }: PersonalBest, runs: RunPhase[]) {
  const field = RUN_RECORD_FIELD[label];
  if (!field) return "Whole track";
  let run = runs.find(r => r[field] === value);
  if (!run && runs.length > 0) {
    const top = runs.reduce((best, r) => (r[field] > best[field] ? r : best), runs[0]);
    if (Math.abs(top[field] - value) <= value * 0.01) run = top;
  }
  if (!run) return "Run unavailable";
  const prefix = `Run ${run.index}`;
  const analysis = track.trailAnalysis;
  // Speed uses the same samples as trail matching. Pitch uses a separate 15 m window.
  const peaks = label === "speed" ? analysis?.topTrails.filter(t => t.maxSpeed === value) : [];
  if (peaks?.length === 1) return `${prefix} · ${peaks[0].name}`;
  const primary = analysis?.runs[run.index]?.primaryName;
  return primary ? `${prefix} · ${primary} (primary trail)` : prefix;
}

export function RecordsScreen() {
  const navigate = useNavigate();
  const [settings, setSettings] = useState<Settings>();
  const [bests, setBests] = useState<PersonalBest[]>([]);
  const [contexts, setContexts] = useState<Record<string, string>>({});
  const bodyRef = usePageScroll(Boolean(settings));

  useEffect(() => {
    let revision = 0;
    async function reload() {
      const current = ++revision;
      const doc = await loadDb();
      if (current !== revision) return;
      const records = personalBests(doc.sessions);
      setSettings(doc.settings);
      setBests(records);
      setContexts({});

      // Only single-run records belong to a specific run. Read each winning GPX at most once.
      const peaks = records.filter(b => isRunRecord(b.label));
      for (const id of new Set(peaks.map(b => b.track.id))) {
        const winners = peaks.filter(b => b.track.id === id);
        const { track } = winners[0];
        let runs: RunPhase[] = [];
        if (track.trackRef && !track.manual) {
          try {
            const text = await readTrack(track.trackRef);
            if (current !== revision) return;
            runs = (await analyzeWithSettings(parseGPX(text, track.fileName), doc.settings)).runs;
          } catch {
            // The saved best remains available even when the GPX is missing locally.
          }
        }
        if (current !== revision) return;
        const details = Object.fromEntries(winners.map(b => [b.label, runContext(b, runs)]));
        setContexts(prev => ({ ...prev, ...details }));
      }
    }
    void reload();
    const unsubscribe = onDbChanged(() => { void reload(); });
    return () => { revision++; unsubscribe(); };
  }, []);

  const fmt = makeFormatter(settings?.units ?? "imperial");
  return (
    <div className="screen">
      <header className="app-header">
        <span className="app-title app-brand">
          <span className="app-brand-mark" aria-hidden="true">⛷️</span>
          <span className="app-brand-text">Skinalyzer</span>
        </span>
        <div className="header-actions">
          <DriveSyncPill />
          <button type="button" className="btn btn-sm btn-ghost" title="Settings"
            onClick={() => navigate("/settings", { state: { from: "/records" } })}>⚙️</button>
        </div>
      </header>
      <AppTabs active="records" />
      <div className="tab-screen-body" ref={bodyRef}>
        <h1 className="records-title">All-time records</h1>
        {!settings ? <div className="loading">Loading…</div> : bests.length === 0 ? (
          <div className="empty-state">No personal records yet.</div>
        ) : (
          <div className="records-grid">
            {bests.map(best => {
              const { label, track } = best;
              const [title, value] = displayBest(best, fmt);
              const tz = track.tzOffsetMinutes ?? 0;
              const resort =
                formatResortSplit(track.resort, resolveSessionResortShares(track), settings.resortAliases) ||
                "Unknown resort";
              const date = formatDate(track.startTime, tz, settings.dateFormat);
              return (
                <article key={label} className="card record-card">
                  <h2>{title}<strong>{value}</strong></h2>
                  <div>{resort}</div>
                  <div className="record-context">
                    {isRunRecord(label) ? contexts[label] ?? "Finding run…" : "Whole track"}
                  </div>
                  <footer>
                    <span>{date} · {formatClockHM(track.startTime, tz)}</span>
                    <Link to={`/session/${track.id}`} state={{ from: "/records" }}
                      aria-label={`Open ${label} track at ${resort} on ${date}`}>Open track ↗</Link>
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
