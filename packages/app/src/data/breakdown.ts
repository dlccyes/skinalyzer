import type { SkiSessionRecord } from "./model";
import { RESORT_OTHER_COLOR, RESORT_PALETTE } from "@skinalyzer/core";
import type { ResortDataEntry, ResortMetric } from "@skinalyzer/ui";

const MAX_SLICES = 8;

function metricValue(rec: SkiSessionRecord, metric: ResortMetric): number {
  switch (metric) {
    case "vertical": return rec.totalVerticalDrop;
    case "days": return 1;
    case "distance": return rec.skiDistance;
    case "time": return rec.totalDuration;
    case "skiing": return rec.timeSkiing;
    case "lift": return rec.timeOnLift;
    case "idle": return rec.timeIdle;
  }
}

export function resortBreakdown(
  sessions: SkiSessionRecord[],
  metric: ResortMetric,
): ResortDataEntry[] {
  const totals = new Map<string, number>();
  for (const rec of sessions) {
    const key = rec.resort?.trim() || "";
    totals.set(key, (totals.get(key) ?? 0) + metricValue(rec, metric));
  }

  const sortedResorts = [...totals.keys()].filter((r) => r !== "").sort();
  const noResortVal = totals.get("") ?? 0;

  const coloured: ResortDataEntry[] = sortedResorts
    .map((resort, i) => ({
      resort,
      label: resort,
      value: totals.get(resort) ?? 0,
      color: RESORT_PALETTE[i % RESORT_PALETTE.length],
    }))
    .filter((r) => r.value > 0)
    .sort((a, b) => b.value - a.value);

  if (coloured.length > MAX_SLICES) {
    const top = coloured.slice(0, MAX_SLICES);
    const restVal = coloured.slice(MAX_SLICES).reduce((s, x) => s + x.value, 0) + noResortVal;
    return restVal > 0
      ? [...top, { resort: "", label: "Other", value: restVal, color: RESORT_OTHER_COLOR }]
      : top;
  }

  return noResortVal > 0
    ? [...coloured, { resort: "", label: "Unknown", value: noResortVal, color: RESORT_OTHER_COLOR }]
    : coloured;
}
