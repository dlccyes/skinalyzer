import { useMemo } from "react";
import type { Phase, RunPhase, UnitFormatter } from "@skinalyzer/core";
import { compassName, formatClockHM, formatDuration } from "@skinalyzer/core";
import { Arrow } from "./Arrow";
import { useSortableRows } from "./useSortableRows";

interface Props {
  runs: RunPhase[];
  fmt: UnitFormatter;
  tz: number;
  selected: Phase | null;
  onSelect: (p: Phase | null) => void;
  onHover: (p: Phase | null) => void;
}

export function RunsTable({ runs, fmt, tz, selected, onSelect, onHover }: Props) {
  const columns = useMemo(
    () => [
      { key: "index", accessor: (r: RunPhase) => r.index },
      { key: "start", accessor: (r: RunPhase) => r.startTime },
      { key: "duration", accessor: (r: RunPhase) => r.movingDuration },
      { key: "vert", accessor: (r: RunPhase) => r.verticalDrop },
      { key: "dist", accessor: (r: RunPhase) => r.distance },
      { key: "maxSpeed", accessor: (r: RunPhase) => r.maxSpeed },
      { key: "avgSpeed", accessor: (r: RunPhase) => r.avgSpeed },
      { key: "maxPitch", accessor: (r: RunPhase) => r.maxPitchDeg },
      { key: "avgPitch", accessor: (r: RunPhase) => r.avgPitchDeg },
      { key: "topAlt", accessor: (r: RunPhase) => r.startAlt },
    ],
    [],
  );

  const { sorted, toggle, indicator } = useSortableRows(runs, columns);

  return (
    <div className="card table-card wide">
      <div className="panel-title">
        <span>Ski Runs</span>
        <span className="count">{runs.length}</span>
        <span className="panel-hint">Click a run for elevation &amp; speed graphs</span>
      </div>
      {runs.length === 0 ? (
        <div className="empty">No ski runs detected with current thresholds.</div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggle("index")}>#{indicator("index")}</th>
                <th className="sortable" onClick={() => toggle("start")}>Start{indicator("start")}</th>
                <th className="sortable" onClick={() => toggle("duration")}>Time{indicator("duration")}</th>
                <th className="sortable" onClick={() => toggle("vert")}>Vertical{indicator("vert")}</th>
                <th className="sortable" onClick={() => toggle("dist")}>Distance{indicator("dist")}</th>
                <th className="sortable" onClick={() => toggle("maxSpeed")}>Max spd{indicator("maxSpeed")}</th>
                <th className="sortable" onClick={() => toggle("avgSpeed")}>Avg spd{indicator("avgSpeed")}</th>
                <th className="sortable" onClick={() => toggle("maxPitch")}>Max pitch{indicator("maxPitch")}</th>
                <th className="sortable" onClick={() => toggle("avgPitch")}>Avg pitch{indicator("avgPitch")}</th>
                <th className="sortable" onClick={() => toggle("topAlt")}>Top → Base{indicator("topAlt")}</th>
                <th>Aspect</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => (
                <tr
                  key={r.index}
                  className={selected === r ? "row-selected" : ""}
                  onClick={() => onSelect(selected === r ? null : r)}
                  onMouseEnter={() => onHover(r)}
                  onMouseLeave={() => onHover(null)}
                >
                  <td className="dim">{r.index}</td>
                  <td>{formatClockHM(r.startTime, tz)}</td>
                  <td>{formatDuration(r.movingDuration)}</td>
                  <td className="run-val">−{fmt.vertical(r.verticalDrop)}</td>
                  <td>{fmt.distance(r.distance, 2)}</td>
                  <td className="fast-val">{fmt.speed(r.maxSpeed)}</td>
                  <td>{fmt.speed(r.avgSpeed)}</td>
                  <td>{fmt.pitch(r.maxPitchDeg)}</td>
                  <td className="dim">{fmt.pitch(r.avgPitchDeg)}</td>
                  <td className="dim">
                    {fmt.altitude(r.startAlt)} → {fmt.altitude(r.endAlt)}
                  </td>
                  <td>
                    <span className="course-badge">
                      <Arrow deg={r.bearing} size={12} />
                      {compassName(r.bearing)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
