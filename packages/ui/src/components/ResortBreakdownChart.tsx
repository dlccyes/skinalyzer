import { formatDurationHM, makeFormatter, type UnitSystem } from "@skinalyzer/core";
import { DonutBreakdown, type DonutSegment } from "./DonutBreakdown";

export type ResortMetric = "vertical" | "days" | "resorts" | "distance" | "time" | "skiing" | "lift" | "idle";
export type BreakdownDimension = "resort" | "location" | "activity" | "season" | "gear" | "boots" | "weather" | "snow";

export interface BreakdownEntry {
  key: string;
  label: string;
  value: number;
  color: string;
}

/** @deprecated Use BreakdownEntry */
export type ResortDataEntry = BreakdownEntry;

const METRIC_SHORT: Record<ResortMetric, string> = {
  vertical: "vert",
  days: "days",
  resorts: "resorts",
  distance: "dist",
  time: "time",
  skiing: "ski",
  lift: "lifts",
  idle: "idle",
};

const DIM_SHORT: Record<BreakdownDimension, string> = {
  resort: "resort",
  location: "location",
  activity: "activity",
  season: "season",
  gear: "skis",
  boots: "boots",
  weather: "weather",
  snow: "snow",
};

interface Props {
  data: BreakdownEntry[];
  metric?: ResortMetric;
  dimension?: BreakdownDimension;
  units?: UnitSystem;
  activeKey?: string | null;
  onSegmentClick?: (key: string) => void;
}

export function ResortBreakdownChart({
  data,
  metric = "vertical",
  dimension = "resort",
  units = "imperial",
  activeKey,
  onSegmentClick,
}: Props) {
  const fmt = makeFormatter(units);
  const segments: DonutSegment[] = data.map((d) => ({
    key: d.key,
    label: d.label,
    value: d.value,
    color: d.color,
  }));
  const total = segments.reduce((s, x) => s + x.value, 0);

  const formatValue = (n: number): string => {
    if (metric === "vertical") {
      const v = units === "metric" ? n : n * 3.280839895;
      if (v >= 10000) return `${(v / 1000).toFixed(1)}k ${units === "metric" ? "m" : "ft"}`;
      return fmt.vertical(n);
    }
    if (metric === "distance") return fmt.distance(n, 0);
    if (metric === "days") return `${Math.round(n)} d`;
    if (metric === "resorts") return `${Math.round(n)} res`;
    return formatDurationHM(n);
  };

  const handleClick = (key: string) => {
    if (key !== "") onSegmentClick?.(key);
  };

  // Conditions overlap, so a donut would imply a misleading total.
  if (dimension === "weather" || dimension === "snow") {
    const max = Math.max(1, ...data.map((entry) => entry.value));
    return (
      <div className="condition-bars">
        <p>{data.length ? "Each tag counts the full ski day. Tags can overlap." : "No data for this metric."}</p>
        {data.map((entry) => (
          <button type="button" key={entry.key} disabled={!entry.key} aria-pressed={entry.key === activeKey}
            onClick={() => handleClick(entry.key)}>
            <span>{entry.label}</span><strong>{formatValue(entry.value)}</strong>
            <span className="condition-track" aria-hidden="true">
              <span style={{ width: `${100 * entry.value / max}%`, background: entry.color }} />
            </span>
          </button>
        ))}
      </div>
    );
  }

  const centerLabel = `${METRIC_SHORT[metric] ?? "total"} / ${DIM_SHORT[dimension] ?? "group"}`;

  return (
    <DonutBreakdown
      segments={segments}
      total={total}
      formatValue={formatValue}
      centerLabel={centerLabel}
      activeKey={activeKey}
      onSegmentClick={handleClick}
    />
  );
}
