import type { ReactNode } from "react";
import type { SessionTrailAnalysis, SkiSession, SkiSessionRecord } from "@skinalyzer/core";
import {
  computeAvgPitchDeg,
  DIFFICULTY_META,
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
  trailAnalysis?: SessionTrailAnalysis | null;
  record?: ReactNode;
  resortSlot?: ReactNode;
  fmt: UnitFormatter;
  dateFormat?: "dmy" | "ymd";
  children?: ReactNode;
}

export function SummaryPanel({ session, trailAnalysis, record, resortSlot, fmt, dateFormat = "ymd", children }: Props) {
  const meta = "meta" in session ? session.meta : session;
  const stats = "stats" in session ? session.stats : session;
  const resolvedTrailAnalysis = trailAnalysis ?? ("trailAnalysis" in session ? session.trailAnalysis : null);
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

  const stat = (label: ReactNode, value: string, sub?: string, title?: string) => (
    <div className="stat" title={title}>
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

  const breakdown = resolvedTrailAnalysis?.difficultyBreakdown;
  const hasDifficulty = Boolean(breakdown && breakdown.length > 0);
  const advItem = breakdown?.find((d) => d.difficulty === "advanced");
  const expItem = breakdown?.find((d) => d.difficulty === "expert");
  const blackTimeSec = advItem?.timeSec ?? 0;
  const dbTimeSec = expItem?.timeSec ?? 0;
  const blackDbTimeSec = blackTimeSec + dbTimeSec;
  const blackDbFrac = (advItem?.fraction ?? 0) + (expItem?.fraction ?? 0);
  const dbFrac = expItem?.fraction ?? 0;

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
            <dt>Resort</dt><dd>{resortSlot ?? (meta.resort || "—")}</dd>
            <dt>Season</dt><dd>{meta.season || "—"}</dd>
            <dt>Activity</dt><dd>{meta.activity ? formatActivityLabel(meta.activity) : "—"}</dd>
            <dt>Gear</dt><dd>{meta.gear || "—"}</dd>
            <dt>Boots</dt><dd>{meta.boots || "—"}</dd>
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
          {hasDifficulty && stat(
            <span className="stat-diff-label">
              <span className="diff-sym diff-advanced">{DIFFICULTY_META.advanced.symbol}</span>
              /
              <span className="diff-sym diff-expert">{DIFFICULTY_META.expert.symbol}</span>
              {" "}time
            </span>,
            blackDbTimeSec > 0 ? formatDuration(blackDbTimeSec, true) : "—",
            blackDbTimeSec > 0 ? `${Math.round(blackDbFrac * 100)}% of skiing` : undefined,
            "Black and double black time combined",
          )}
          {hasDifficulty && stat(
            <span className="stat-diff-label">
              <span className="diff-sym diff-expert">{DIFFICULTY_META.expert.symbol}</span>
              {" "}time
            </span>,
            dbTimeSec > 0 ? formatDuration(dbTimeSec, true) : "—",
            dbTimeSec > 0 ? `${Math.round(dbFrac * 100)}% of skiing` : undefined,
            "Double black time",
          )}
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
