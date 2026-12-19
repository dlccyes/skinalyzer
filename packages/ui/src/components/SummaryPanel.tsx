import type { ReactNode } from "react";
import type { SkiSession } from "@skinalyzer/core";
import {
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
  session: SkiSession;
  fmt: UnitFormatter;
  dateFormat?: "dmy" | "ymd";
  children?: ReactNode;
}

export function SummaryPanel({ session, fmt, dateFormat = "ymd", children }: Props) {
  const { meta, stats } = session;
  const tz = meta.tzOffsetMinutes ?? 0;
  const tzLabel = meta.tzOffsetMinutes != null
    ? `${formatTzOffset(tz)}${meta.tzEstimated ? " est." : ""}`
    : "UTC";

  const stat = (label: string, value: string, sub?: string) => (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );

  const pct = (part: number) =>
    stats.totalDuration > 0 ? `${Math.round((part / stats.totalDuration) * 100)}% of day` : undefined;

  return (
    <section className="summary card">
      <div className="summary-head">
        <div className="summary-meta">
          <dl>
            <dt>Date</dt>
            <dd>
              {formatDate(stats.start, tz, dateFormat)} {formatClock(stats.start, tz)}{" "}
              <span className="muted">{tzLabel}</span>
            </dd>
            {meta.resort && (<><dt>Resort</dt><dd>{meta.resort}</dd></>)}
            {meta.season && (<><dt>Season</dt><dd>{meta.season}</dd></>)}
            {meta.activity && (
              <>
                <dt>Activity</dt>
                <dd style={{ textTransform: "capitalize" }}>{meta.activity}</dd>
              </>
            )}
            {meta.gear && (<><dt>Gear</dt><dd>{meta.gear}</dd></>)}
            {meta.weather && meta.weather.length > 0 && (
              <><dt>Weather</dt><dd>{formatWeatherList(meta.weather)}</dd></>
            )}
            {meta.snow && meta.snow.length > 0 && (
              <><dt>Snow</dt><dd>{formatSnowCondition(meta.snow)}</dd></>
            )}
            {meta.creator && (<><dt>Recorder</dt><dd>{meta.creator}</dd></>)}
          </dl>
        </div>

        <div className="stat-grid">
          {stat("Vertical drop", fmt.vertical(stats.totalVerticalDrop), `${stats.runCount} run${stats.runCount === 1 ? "" : "s"}`)}
          {stat("Ski distance", fmt.distance(stats.skiDistance), `total ${fmt.distance(stats.totalDistance)}`)}
          {stat("Max speed", fmt.speed(stats.maxSpeed), `avg ${fmt.speed(stats.avgSkiSpeed)}`)}
          {stat("Max pitch", fmt.pitch(stats.maxPitchDeg), "steepest 15 m")}
          {stat("Total time", formatDuration(stats.totalDuration, true))}
          {stat("Skiing time", formatDurationHM(stats.timeSkiing), pct(stats.timeSkiing))}
          {stat("Lift time", formatDurationHM(stats.timeOnLift), `${stats.liftCount} lift${stats.liftCount === 1 ? "" : "s"}`)}
          {stats.hikeCount > 0 && stat(
            "Hiking",
            formatDurationHM(stats.timeHiking),
            `${stats.hikeCount} hike${stats.hikeCount === 1 ? "" : "s"} · +${fmt.vertical(stats.hikeVerticalGain)}`,
          )}
          {stat("Idle / rest", formatDurationHM(stats.timeIdle), pct(stats.timeIdle))}
          {stat("Peak altitude", fmt.altitude(stats.maxAlt), `min ${fmt.altitude(stats.minAlt)}`)}
          {stat("Lift vertical", fmt.vertical(stats.totalVerticalGain), `span ${fmt.vertical(stats.verticalSpan)}`)}
          {stat("Longest run", fmt.vertical(stats.longestRunVert), fmt.distance(stats.longestRunDist))}
        </div>
      </div>
      {children}
    </section>
  );
}
