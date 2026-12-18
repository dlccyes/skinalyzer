import { useMemo } from "react";
import type { LiftPhase, Phase, UnitFormatter } from "@skinalyzer/core";
import { formatClockHM, formatDuration } from "@skinalyzer/core";
import { useSortableRows } from "./useSortableRows";

interface Props {
  lifts: LiftPhase[];
  fmt: UnitFormatter;
  tz: number;
  selected: Phase | null;
  onSelect: (p: Phase | null) => void;
  onHover: (p: Phase | null) => void;
}

export function LiftsTable({ lifts, fmt, tz, selected, onSelect, onHover }: Props) {
  const columns = useMemo(
    () => [
      { key: "index", accessor: (l: LiftPhase) => l.index },
      { key: "start", accessor: (l: LiftPhase) => l.startTime },
      { key: "duration", accessor: (l: LiftPhase) => l.duration },
      { key: "gain", accessor: (l: LiftPhase) => l.verticalGain },
      { key: "dist", accessor: (l: LiftPhase) => l.distance },
      { key: "speed", accessor: (l: LiftPhase) => l.avgSpeed },
    ],
    [],
  );

  const { sorted, toggle, indicator } = useSortableRows(lifts, columns);

  return (
    <div className="card table-card">
      <div className="panel-title">
        <span>Lifts</span>
        <span className="count">{lifts.length}</span>
      </div>
      {lifts.length === 0 ? (
        <div className="empty">No lift rides detected.</div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggle("index")}>#{indicator("index")}</th>
                <th className="sortable" onClick={() => toggle("start")}>Start – End{indicator("start")}</th>
                <th className="sortable" onClick={() => toggle("duration")}>Time{indicator("duration")}</th>
                <th className="sortable" onClick={() => toggle("gain")}>Gain{indicator("gain")}</th>
                <th className="sortable" onClick={() => toggle("dist")}>Dist{indicator("dist")}</th>
                <th className="sortable" onClick={() => toggle("speed")}>Speed{indicator("speed")}</th>
                <th>Base → Top</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((l) => (
                <tr
                  key={l.index}
                  className={selected === l ? "row-selected" : ""}
                  onClick={() => onSelect(selected === l ? null : l)}
                  onMouseEnter={() => onHover(l)}
                  onMouseLeave={() => onHover(null)}
                >
                  <td className="dim">{l.index}</td>
                  <td>{formatClockHM(l.startTime, tz)}–{formatClockHM(l.endTime, tz)}</td>
                  <td>{formatDuration(l.duration)}</td>
                  <td className="lift-val">+{fmt.vertical(l.verticalGain)}</td>
                  <td>{fmt.distance(l.distance, 2)}</td>
                  <td>{fmt.speed(l.avgSpeed)}</td>
                  <td className="dim">
                    {fmt.altitude(l.startAlt)} → {fmt.altitude(l.endAlt)}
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
