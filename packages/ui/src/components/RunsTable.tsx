import { useMemo, useState } from "react";
import type { LiftPhase, Phase, RunPhase, UnitFormatter } from "@skinalyzer/core";
import { compassName, formatClockHM, formatDuration } from "@skinalyzer/core";
import { Arrow } from "./Arrow";
import { useSortableRows } from "./useSortableRows";

type TimelineItem = RunPhase | LiftPhase;
type FilterMode = "all" | "runs" | "lifts";

interface Props {
  runs: RunPhase[];
  lifts?: LiftPhase[];
  fmt: UnitFormatter;
  tz: number;
  selected: Phase | null;
  onSelect: (p: Phase | null) => void;
  onHover: (p: Phase | null) => void;
}

export function RunsTable({ runs, lifts = [], fmt, tz, selected, onSelect, onHover }: Props) {
  const [filter, setFilter] = useState<FilterMode>("all");
  const hasLifts = lifts.length > 0;

  const items = useMemo<TimelineItem[]>(() => {
    if (!hasLifts || filter === "runs") return runs;
    if (filter === "lifts") return lifts;
    return [...runs, ...lifts].sort((a, b) => a.startIdx - b.startIdx || a.startTime - b.startTime);
  }, [runs, lifts, hasLifts, filter]);

  const columns = useMemo(
    () => [
      { key: "start", accessor: (p: TimelineItem) => p.startTime },
      { key: "kind", accessor: (p: TimelineItem) => (p.kind === "run" ? p.index : 10000 + p.index) },
      { key: "duration", accessor: (p: TimelineItem) => (p.kind === "run" ? p.movingDuration : p.duration) },
      { key: "vert", accessor: (p: TimelineItem) => (p.kind === "run" ? -p.verticalDrop : p.verticalGain) },
      { key: "dist", accessor: (p: TimelineItem) => p.distance },
      { key: "maxSpeed", accessor: (p: TimelineItem) => (p.kind === "run" ? p.maxSpeed : -1) },
      { key: "avgSpeed", accessor: (p: TimelineItem) => p.avgSpeed },
      { key: "maxPitch", accessor: (p: TimelineItem) => (p.kind === "run" ? p.maxPitchDeg : -1) },
      { key: "avgPitch", accessor: (p: TimelineItem) => (p.kind === "run" ? p.avgPitchDeg : -1) },
      { key: "alt", accessor: (p: TimelineItem) => p.startAlt },
    ],
    [],
  );

  const { sorted, toggle, indicator } = useSortableRows(items, columns);

  return (
    <div className="card table-card wide">
      <div className="panel-title runs-panel-title">
        <span>{hasLifts ? "Runs & Lifts" : "Ski Runs"}</span>
        <span className="count">
          {hasLifts ? `${runs.length} runs · ${lifts.length} lifts` : runs.length}
        </span>
        {hasLifts && (
          <div className="run-axis-toggle" role="group" aria-label="Filter timeline">
            <button
              type="button"
              className={filter === "all" ? "active" : ""}
              onClick={() => setFilter("all")}
            >
              All
            </button>
            <button
              type="button"
              className={filter === "runs" ? "active" : ""}
              onClick={() => setFilter("runs")}
            >
              Runs
            </button>
            <button
              type="button"
              className={filter === "lifts" ? "active" : ""}
              onClick={() => setFilter("lifts")}
            >
              Lifts
            </button>
          </div>
        )}
        <span className="panel-hint">Click a run for elevation &amp; speed graphs</span>
      </div>
      {items.length === 0 ? (
        <div className="empty">No ski runs or lifts detected with current thresholds.</div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggle("kind")}>Phase{indicator("kind")}</th>
                <th className="sortable" onClick={() => toggle("start")}>Start{indicator("start")}</th>
                <th className="sortable" onClick={() => toggle("duration")}>Time{indicator("duration")}</th>
                <th className="sortable" onClick={() => toggle("vert")}>Vertical{indicator("vert")}</th>
                <th className="sortable" onClick={() => toggle("dist")}>Distance{indicator("dist")}</th>
                <th className="sortable" onClick={() => toggle("maxSpeed")}>Max spd{indicator("maxSpeed")}</th>
                <th className="sortable" onClick={() => toggle("avgSpeed")}>Avg spd{indicator("avgSpeed")}</th>
                <th className="sortable" onClick={() => toggle("maxPitch")}>Max pitch{indicator("maxPitch")}</th>
                <th className="sortable" onClick={() => toggle("avgPitch")}>Avg pitch{indicator("avgPitch")}</th>
                <th className="sortable" onClick={() => toggle("alt")}>Start → End{indicator("alt")}</th>
                <th>Aspect / Rate</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((item) => {
                const isRun = item.kind === "run";
                const rowClass = [
                  selected === item ? "row-selected" : "",
                  !isRun ? "row-lift" : "",
                ].filter(Boolean).join(" ");

                return (
                  <tr
                    key={`${item.kind}-${item.index}`}
                    className={rowClass}
                    onClick={() => onSelect(selected === item ? null : item)}
                    onMouseEnter={() => onHover(item)}
                    onMouseLeave={() => onHover(null)}
                  >
                    <td>
                      <span className={`phase-badge ${isRun ? "phase-badge-run" : "phase-badge-lift"}`}>
                        {isRun ? `Run ${item.index}` : `Lift ${item.index}`}
                      </span>
                    </td>
                    <td>{formatClockHM(item.startTime, tz)}</td>
                    <td>{formatDuration(isRun ? item.movingDuration : item.duration)}</td>
                    <td className={isRun ? "run-val" : "lift-val"}>
                      {isRun ? `−${fmt.vertical(item.verticalDrop)}` : `+${fmt.vertical(item.verticalGain)}`}
                    </td>
                    <td>{fmt.distance(item.distance, 2)}</td>
                    <td className={isRun ? "fast-val" : "dim"}>
                      {isRun ? fmt.speed(item.maxSpeed) : "—"}
                    </td>
                    <td>{fmt.speed(item.avgSpeed)}</td>
                    <td className={isRun ? "" : "dim"}>
                      {isRun ? fmt.pitch(item.maxPitchDeg) : "—"}
                    </td>
                    <td className="dim">
                      {isRun ? fmt.pitch(item.avgPitchDeg) : "—"}
                    </td>
                    <td className="dim">
                      {fmt.altitude(item.startAlt)} → {fmt.altitude(item.endAlt)}
                    </td>
                    <td>
                      {isRun ? (
                        <span className="course-badge">
                          <Arrow deg={item.bearing} size={12} />
                          {compassName(item.bearing)}
                        </span>
                      ) : (
                        <span className="dim">↑ {fmt.verticalRate(item.climbRate)}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
