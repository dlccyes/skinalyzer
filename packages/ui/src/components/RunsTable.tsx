import { useViewState } from "../useViewState";
import { useMemo } from "react";
import type {
  HikePhase,
  LiftPhase,
  Phase,
  RunPhase,
  SessionTrailAnalysis,
  StopPhase,
  UnitFormatter,
} from "@skinalyzer/core";
import { compassName, DIFFICULTY_META, formatClockHM, formatDuration } from "@skinalyzer/core";
import { Arrow } from "./Arrow";
import { useSortableRows } from "./useSortableRows";

type FilterMode = "all" | "runs" | "lifts" | "hikes" | "stops";

interface Props {
  runs: RunPhase[];
  lifts?: LiftPhase[];
  hikes?: HikePhase[];
  stops?: StopPhase[];
  trailAnalysis?: SessionTrailAnalysis | null;
  fmt: UnitFormatter;
  tz: number;
  selected: Phase | null;
  onSelect: (p: Phase | null) => void;
  onHover: (p: Phase | null) => void;
}

export function RunsTable({
  runs,
  lifts = [],
  hikes = [],
  stops = [],
  trailAnalysis,
  fmt,
  tz,
  selected,
  onSelect,
  onHover,
}: Props) {
  const [filter, setFilter] = useViewState<FilterMode>("segmentFilter", "all");
  const hasMultipleKinds = lifts.length > 0 || hikes.length > 0 || stops.length > 0;

  const items = useMemo<Phase[]>(() => {
    if (filter === "runs") return runs;
    if (filter === "lifts") return lifts;
    if (filter === "hikes") return hikes;
    if (filter === "stops") return stops;
    return [...runs, ...lifts, ...hikes, ...stops].sort((a, b) => a.startIdx - b.startIdx || a.startTime - b.startTime);
  }, [runs, lifts, hikes, stops, filter]);

  const columns = useMemo(
    () => [
      { key: "start", accessor: (p: Phase) => p.startTime },
      {
        key: "kind",
        accessor: (p: Phase) =>
          (p.kind === "run" ? 0 : p.kind === "lift" ? 10000 : p.kind === "hike" ? 15000 : 20000) + p.index,
      },
      { key: "duration", accessor: (p: Phase) => p.duration },
      {
        key: "vert",
        accessor: (p: Phase) =>
          p.kind === "run" ? -p.verticalDrop : p.kind === "lift" || p.kind === "hike" ? p.verticalGain : 0,
      },
      { key: "dist", accessor: (p: Phase) => (p.kind === "stop" ? -1 : p.distance) },
      { key: "maxSpeed", accessor: (p: Phase) => (p.kind === "run" ? p.maxSpeed : -1) },
      { key: "avgSpeed", accessor: (p: Phase) => (p.kind === "stop" ? -1 : p.avgSpeed) },
      { key: "maxPitch", accessor: (p: Phase) => (p.kind === "stop" ? -1 : p.maxPitchDeg) },
      { key: "avgPitch", accessor: (p: Phase) => (p.kind === "stop" ? -1 : p.avgPitchDeg) },
      { key: "alt", accessor: (p: Phase) => (p.kind === "stop" ? p.avgAlt : p.startAlt) },
    ],
    [],
  );

  const { sorted, toggle, indicator } = useSortableRows(items, columns, "segments");

  const countParts = [
    `${runs.length} ${runs.length === 1 ? "run" : "runs"}`,
    ...(lifts.length > 0 ? [`${lifts.length} ${lifts.length === 1 ? "lift" : "lifts"}`] : []),
    ...(hikes.length > 0 ? [`${hikes.length} ${hikes.length === 1 ? "hike" : "hikes"}`] : []),
    ...(stops.length > 0 ? [`${stops.length} ${stops.length === 1 ? "stop" : "stops"}`] : []),
  ];

  return (
    <div className="card table-card wide">
      <div className="panel-title runs-panel-title">
        <span>Segments</span>
        <span className="count">{countParts.join(" · ")}</span>
        {hasMultipleKinds && (
          <div className="run-axis-toggle" role="group" aria-label="Filter segments">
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
            {lifts.length > 0 && (
              <button
                type="button"
                className={filter === "lifts" ? "active" : ""}
                onClick={() => setFilter("lifts")}
              >
                Lifts
              </button>
            )}
            {hikes.length > 0 && (
              <button
                type="button"
                className={filter === "hikes" ? "active" : ""}
                onClick={() => setFilter("hikes")}
              >
                Hikes
              </button>
            )}
            {stops.length > 0 && (
              <button
                type="button"
                className={filter === "stops" ? "active" : ""}
                onClick={() => setFilter("stops")}
              >
                Stops
              </button>
            )}
          </div>
        )}
        {selected ? (
          <button type="button" className="btn btn-xs btn-ghost" onClick={() => onSelect(null)}>
            ✕ Deselect
          </button>
        ) : (
          <span className="panel-hint">Click a run for elevation &amp; speed graphs</span>
        )}
      </div>
      {items.length === 0 ? (
        <div className="empty">No segments detected with current thresholds.</div>
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggle("kind")}>Segment{indicator("kind")}</th>
                <th className="sortable" onClick={() => toggle("start")}>Start – End{indicator("start")}</th>
                <th className="sortable" onClick={() => toggle("duration")}>Time{indicator("duration")}</th>
                <th className="sortable" onClick={() => toggle("vert")}>Vertical{indicator("vert")}</th>
                <th className="sortable" onClick={() => toggle("dist")}>Distance{indicator("dist")}</th>
                <th className="sortable" onClick={() => toggle("maxSpeed")}>Max spd{indicator("maxSpeed")}</th>
                <th className="sortable" onClick={() => toggle("avgSpeed")}>Avg spd{indicator("avgSpeed")}</th>
                <th className="sortable" onClick={() => toggle("maxPitch")}>Max pitch{indicator("maxPitch")}</th>
                <th className="sortable" onClick={() => toggle("avgPitch")}>Avg pitch{indicator("avgPitch")}</th>
                <th className="sortable" onClick={() => toggle("alt")}>Elevation{indicator("alt")}</th>
                <th>Aspect / Rate</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((item) => {
                const isRun = item.kind === "run";
                const isLift = item.kind === "lift";
                const isHike = item.kind === "hike";
                const isStop = item.kind === "stop";
                const isSelected = selected != null && selected.kind === item.kind && selected.index === item.index;
                const rowClass = [
                  isSelected ? "row-selected" : "",
                  isLift ? "row-lift" : isHike ? "row-hike" : isStop ? "row-stop" : "",
                ].filter(Boolean).join(" ");

                const badgeClass = isRun
                  ? "phase-badge-run"
                  : isLift
                    ? "phase-badge-lift"
                    : isHike
                      ? "phase-badge-hike"
                      : "phase-badge-stop";
                const badgeLabel = isRun
                  ? `Run ${item.index}`
                  : isLift
                    ? `Lift ${item.index}`
                    : isHike
                      ? `Hike ${item.index}`
                      : `Stop ${item.index}`;

                return (
                  <tr
                    key={`${item.kind}-${item.index}`}
                    className={rowClass}
                    onClick={() => onSelect(isSelected ? null : item)}
                    onMouseEnter={() => onHover(item)}
                    onMouseLeave={() => onHover(null)}
                  >
                    <td>
                      <div className="seg-cell">
                        <span className={`phase-badge ${badgeClass}`}>{badgeLabel}</span>
                        {isRun && trailAnalysis?.runs[item.index] && (() => {
                          const rm = trailAnalysis.runs[item.index];
                          const meta = DIFFICULTY_META[rm.primaryDifficulty];
                          const extra = rm.trails.length - 1;
                          const tip = rm.trails
                            .map((t) => `${DIFFICULTY_META[t.difficulty].symbol} ${t.name} (${formatDuration(t.timeSec)})`)
                            .join(" → ");
                          return (
                            <span className="seg-trail-name" title={tip}>
                              <span className={`diff-sym diff-${rm.primaryDifficulty}`}>{meta.symbol}</span>
                              <span className="seg-trail-label">{rm.primaryName}</span>
                              {extra > 0 && <span className="seg-trail-more">+{extra}</span>}
                            </span>
                          );
                        })()}
                        {isLift && trailAnalysis?.lifts[item.index] && (
                          <span className="seg-trail-name" title={trailAnalysis.lifts[item.index].name}>
                            <span className="seg-trail-label">{trailAnalysis.lifts[item.index].name}</span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      {formatClockHM(item.startTime, tz)}–{formatClockHM(item.endTime, tz)}
                    </td>
                    <td>{formatDuration(item.duration)}</td>
                    <td className={isRun ? "run-val" : isLift ? "lift-val" : isHike ? "hike-val" : "dim"}>
                      {isRun
                        ? `−${fmt.vertical(item.verticalDrop)}`
                        : isLift || isHike
                          ? `+${fmt.vertical(item.verticalGain)}`
                          : "—"}
                    </td>
                    <td className={isStop ? "dim" : ""}>
                      {isStop ? "—" : fmt.distance(item.distance, 2)}
                    </td>
                    <td className={isRun ? "fast-val" : "dim"}>
                      {isRun ? fmt.speed(item.maxSpeed) : "—"}
                    </td>
                    <td className={isStop ? "dim" : ""}>
                      {isStop ? "—" : fmt.speed(item.avgSpeed)}
                    </td>
                    <td className={isStop ? "dim" : ""}>
                      {isStop ? "—" : fmt.pitch(item.maxPitchDeg)}
                    </td>
                    <td className="dim">
                      {isStop ? "—" : fmt.pitch(item.avgPitchDeg)}
                    </td>
                    <td className="dim">
                      {isStop
                        ? fmt.altitude(item.avgAlt)
                        : `${fmt.altitude(item.startAlt)} → ${fmt.altitude(item.endAlt)}`}
                    </td>
                    <td>
                      {isRun ? (
                        <span className="course-badge">
                          <Arrow deg={item.bearing} size={12} />
                          {compassName(item.bearing)}
                        </span>
                      ) : isLift || isHike ? (
                        <span className={isHike ? "hike-val" : "dim"}>
                          ↑ {fmt.verticalRate(item.climbRate)}
                        </span>
                      ) : (
                        <span className="dim">Rest</span>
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
