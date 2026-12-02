import { formatDurationHM, makeFormatter, type UnitSystem } from "@skinalyzer/core";
import { DonutBreakdown, type DonutSegment } from "./DonutBreakdown";

export type ResortMetric = "vertical" | "days" | "distance" | "time" | "skiing" | "lift" | "idle";
export type BreakdownDimension = "resort" | "activity" | "season" | "gear";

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
  distance: "dist",
  time: "time",
  skiing: "ski",
  lift: "lifts",
  idle: "idle",
};

const DIM_SHORT: Record<BreakdownDimension, string> = {
  resort: "resort",
  activity: "activity",
  season: "season",
  gear: "gear",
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
    return formatDurationHM(n);
  };

  const handleClick = (key: string) => {
    if (key !== "") onSegmentClick?.(key);
  };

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
