import { formatDurationHM, PHASE_COLORS } from "@skinalyzer/core";
import { DonutBreakdown, type DonutSegment } from "./DonutBreakdown";

export interface SkiTimeBreakdown {
  total: number;
  skiing: number;
  lift: number;
  hiking?: number;
  idle: number;
}

interface Props {
  breakdown: SkiTimeBreakdown;
  activeKey?: string | null;
  onSegmentClick?: (key: string) => void;
}

export function TimeBreakdownChart({ breakdown, activeKey, onSegmentClick }: Props) {
  const total = Math.max(0, breakdown.total);
  const segments: DonutSegment[] = [
    { key: "skiing", label: "Skiing", value: Math.max(0, breakdown.skiing), color: PHASE_COLORS.run },
    { key: "lift", label: "Lifts", value: Math.max(0, breakdown.lift), color: PHASE_COLORS.lift },
    { key: "hiking", label: "Hiking", value: Math.max(0, breakdown.hiking ?? 0), color: PHASE_COLORS.hike },
    { key: "idle", label: "Idle / rest", value: Math.max(0, breakdown.idle), color: PHASE_COLORS.idle },
  ]
    .filter((s) => s.value > 0)
    .sort((a, b) => b.value - a.value);

  return (
    <DonutBreakdown
      segments={segments}
      total={total}
      formatValue={formatDurationHM}
      centerLabel="total time"
      activeKey={activeKey}
      onSegmentClick={onSegmentClick}
    />
  );
}
