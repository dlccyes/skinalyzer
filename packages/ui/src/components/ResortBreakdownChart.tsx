import { formatDurationHM, makeFormatter, type UnitSystem } from "@skinalyzer/core";
import { DonutBreakdown, type DonutSegment } from "./DonutBreakdown";

export type ResortMetric = "vertical" | "days" | "distance" | "time" | "skiing" | "lift" | "idle";

export interface ResortDataEntry {
  resort: string;
  label: string;
  value: number;
  color: string;
}

const METRIC_LABELS: Record<ResortMetric, string> = {
  vertical: "vert / resort",
  days: "days / resort",
  distance: "dist / resort",
  time: "time / resort",
  skiing: "ski / resort",
  lift: "lifts / resort",
  idle: "idle / resort",
};

interface Props {
  data: ResortDataEntry[];
  metric?: ResortMetric;
  units?: UnitSystem;
  activeKey?: string | null;
  onSegmentClick?: (resort: string) => void;
}

export function ResortBreakdownChart({
  data,
  metric = "vertical",
  units = "imperial",
  activeKey,
  onSegmentClick,
}: Props) {
  const fmt = makeFormatter(units);
  const segments: DonutSegment[] = data.map((d) => ({
    key: d.resort,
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

  return (
    <DonutBreakdown
      segments={segments}
      total={total}
      formatValue={formatValue}
      centerLabel={METRIC_LABELS[metric] ?? "by resort"}
      activeKey={activeKey}
      onSegmentClick={handleClick}
    />
  );
}
