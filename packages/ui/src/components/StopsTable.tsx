import { useMemo } from "react";
import type { Phase, StopPhase, UnitFormatter } from "@skinalyzer/core";
import { formatClockHM, formatDuration } from "@skinalyzer/core";
import { useSortableRows } from "./useSortableRows";

interface Props {
  stops: StopPhase[];
  fmt: UnitFormatter;
  tz: number;
  selected: Phase | null;
  onSelect: (p: Phase | null) => void;
  onHover: (p: Phase | null) => void;
}

export function StopsTable({ stops, fmt, tz, selected, onSelect, onHover }: Props) {
  const columns = useMemo(
    () => [
      { key: "index", accessor: (s: StopPhase) => s.index },
      { key: "start", accessor: (s: StopPhase) => s.startTime },
      { key: "duration", accessor: (s: StopPhase) => s.duration },
      { key: "alt", accessor: (s: StopPhase) => s.avgAlt },
    ],
    [],
  );

  const { sorted, toggle, indicator } = useSortableRows(stops, columns);

  return (
    <div className="card table-card wide">
      <div className="panel-title">
        <span>Stops &amp; Breaks</span>
        <span className="count">{stops.length}</span>
      </div>
      {stops.length === 0 ? (
        <div className="empty">No extended stops detected.</div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggle("index")}>#{indicator("index")}</th>
                <th className="sortable" onClick={() => toggle("start")}>Start – End{indicator("start")}</th>
                <th className="sortable" onClick={() => toggle("duration")}>Duration{indicator("duration")}</th>
                <th className="sortable" onClick={() => toggle("alt")}>Elevation{indicator("alt")}</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((st) => (
                <tr
                  key={st.index}
                  className={selected === st ? "row-selected" : ""}
                  onClick={() => onSelect(selected === st ? null : st)}
                  onMouseEnter={() => onHover(st)}
                  onMouseLeave={() => onHover(null)}
                >
                  <td className="dim">{st.index}</td>
                  <td>{formatClockHM(st.startTime, tz)}–{formatClockHM(st.endTime, tz)}</td>
                  <td>{formatDuration(st.duration)}</td>
                  <td className="dim">{fmt.altitude(st.avgAlt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
