import type { ReactNode } from "react";
import type { SkiSession, SkiSessionRecord } from "@skinalyzer/core";
import {
  computeAvgPitchDeg,
  formatActivityLabel,
  formatClock,
  formatDate,
  formatDuration,
  formatDurationHM,
  formatSnowCondition,
  formatTzOffset,
  formatWeatherList,
  type UnitFormatter,
} from "@skinalyzer/core";

interface Props {
  session: SkiSession | SkiSessionRecord;
  record?: ReactNode;
  fmt: UnitFormatter;
  dateFormat?: "dmy" | "ymd";
  children?: ReactNode;
}

export function SummaryPanel({ session, record, fmt, dateFormat = "ymd", children }: Props) {
  const meta = "meta" in session ? session.meta : session;
  const stats = "stats" in session ? session.stats : session;
  const start = "start" in stats ? stats.start : stats.startTime;
  const manual = "manual" in session && session.manual;
  const hikeCount = stats.hikeCount ?? 0;
  const tz = meta.tzOffsetMinutes ?? 0;
  const end = "end" in stats ? stats.end
    : stats.totalDuration > 0 ? start + Math.round(stats.totalDuration * 1000) : null;
  const startDate = formatDate(start, tz, dateFormat);
  const endDate = end != null ? formatDate(end, tz, dateFormat) : null;
  const tzLabel = meta.tzOffsetMinutes != null
    ? `${formatTzOffset(tz)}${"tzEstimated" in meta && meta.tzEstimated ? " est." : ""}`
    : "UTC";

  const stat = (label: string, value: string, sub?: string) => (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );

  const measured = (value: number, format: (v: number) => string) => value > 0 ? format(value) : "—";
  const pct = (part: number) =>
    stats.totalDuration > 0 ? `${Math.round((part / stats.totalDuration) * 100)}% of track` : undefined;

  const idleShare = pct(stats.timeIdle);
  const stops = `${stats.stopCount} stop${stats.stopCount === 1 ? "" : "s"}`;
  const avgPitchDeg =
    stats.avgPitchDeg && stats.avgPitchDeg > 0
      ? stats.avgPitchDeg
      : computeAvgPitchDeg(stats.totalVerticalDrop, stats.skiDistance);

  return (
    <section className="summary card">
      <div className="summary-head">
        <div className="summary-meta">
          <dl>
            <dt>Date</dt>
            <dd>{startDate} <span className="muted">{tzLabel}</span></dd>
            <dt>Start</dt>
            <dd>{formatClock(start, tz)}{manual && <span className="muted"> est.</span>}</dd>
            <dt>End</dt>
            <dd>
              {end == null ? "—" : (
                <>
                  {endDate !== startDate && `${endDate} `}
                  {formatClock(end, tz)}{manual && <span className="muted"> est.</span>}
                </>
              )}
            </dd>
            <dt>Resort</dt><dd>{meta.resort || "—"}</dd>
            <dt>Season</dt><dd>{meta.season || "—"}</dd>
            <dt>Activity</dt><dd>{meta.activity ? formatActivityLabel(meta.activity) : "—"}</dd>
            <dt>Gear</dt><dd>{meta.gear || "—"}</dd>
            <dt>Weather</dt><dd>{formatWeatherList(meta.weather) || "—"}</dd>
            <dt>Snow</dt><dd>{formatSnowCondition(meta.snow) || "—"}</dd>
            <dt>Recorder</dt><dd>{meta.creator || (manual ? "Manual" : "—")}</dd>
            {record != null && <><dt>Record</dt><dd>{record}</dd></>}
          </dl>
        </div>

        <div className="stat-grid">
          {stat("Vertical drop", fmt.vertical(stats.totalVerticalDrop), `${stats.runCount} run${stats.runCount === 1 ? "" : "s"}`)}
          {stat("Ski distance", fmt.distance(stats.skiDistance), `total ${fmt.distance(stats.totalDistance)}`)}
          {stat("Max speed", measured(stats.maxSpeed, fmt.speed), `Ski avg ${measured(stats.avgSkiSpeed, fmt.speed)}`)}
          {stat("Max pitch", measured(stats.maxPitchDeg, fmt.pitch), stats.maxPitchDeg > 0 ? "steepest 15 m" : undefined)}
          {stat("Avg pitch", measured(avgPitchDeg, fmt.pitch), avgPitchDeg > 0 ? "all runs" : undefined)}
          {stat("Total time", formatDuration(stats.totalDuration, true))}
          {stat("Skiing time", formatDurationHM(stats.timeSkiing), pct(stats.timeSkiing))}
          {stat("Lift time", formatDurationHM(stats.timeOnLift), `${stats.liftCount} lift${stats.liftCount === 1 ? "" : "s"}`)}
          {hikeCount > 0 && stat(
            "Hiking",
            formatDurationHM(stats.timeHiking ?? 0),
            `${hikeCount} hike${hikeCount === 1 ? "" : "s"} · +${fmt.vertical(stats.hikeVerticalGain ?? 0)}`,
          )}
          {stat("Idle / rest", formatDurationHM(stats.timeIdle), idleShare ? `${stops} · ${idleShare}` : stops)}
          {stat("Peak altitude", measured(stats.maxAlt, fmt.altitude), `Base ${measured(stats.minAlt, fmt.altitude)}`)}
          {stat("Lift vertical", fmt.vertical(stats.totalVerticalGain), `Span ${measured(stats.verticalSpan, fmt.vertical)}`)}
          {stat("Lift distance", fmt.distance(stats.liftDistance))}
          {stat("Biggest run", measured(stats.longestRunVert, fmt.vertical), "Vertical drop")}
          {stat("Longest run", measured(stats.longestRunDist, fmt.distance), "Distance")}
        </div>
      </div>
      {children}
    </section>
  );
}
