import type { SkiSessionRecord } from "./model";
import {
  formatResortName,
  formatWeatherList,
  formatSnowList,
  normalizeResortName,
  RESORT_OTHER_COLOR,
  RESORT_PALETTE,
} from "@skinalyzer/core";
import type { BreakdownDimension, BreakdownEntry, ResortMetric } from "@skinalyzer/ui";

const MAX_SLICES = 8;

const ACTIVITY_LABELS: Record<string, string> = {
  ski: "Ski",
  snowboard: "Snowboard",
  backcountry: "Backcountry",
};

const ACTIVITY_COLORS: Record<string, string> = {
  ski: "#38bdf8",
  snowboard: "#a78bfa",
  backcountry: "#34d399",
};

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

function dimensionKey(rec: SkiSessionRecord, dimension: Exclude<BreakdownDimension, "weather" | "snow">): string {
  switch (dimension) {
    case "resort": return rec.resort ? normalizeResortName(rec.resort) : "";
    case "activity": return rec.activity?.trim() || "";
    case "season": return rec.season?.trim() || "";
    case "gear": return rec.gear?.trim() || "";
  }
}

function dimensionLabel(
  key: string,
  dimension: BreakdownDimension,
  resortAliases?: Record<string, string>,
): string {
  if (dimension === "weather") return formatWeatherList([key]);
  if (dimension === "snow") return formatSnowList([key]);
  if (dimension === "activity") return ACTIVITY_LABELS[key] ?? key;
  if (dimension === "resort") return formatResortName(key, resortAliases);
  return key;
}

export function groupBreakdown(
  sessions: SkiSessionRecord[],
  metric: ResortMetric,
  dimension: BreakdownDimension,
  resortAliases?: Record<string, string>,
): BreakdownEntry[] {
  const totals = new Map<string, number>();
  for (const rec of sessions) {
    const keys = dimension === "weather" || dimension === "snow"
      ? new Set(rec[dimension]?.length ? rec[dimension] : [""])
      : [dimensionKey(rec, dimension)];
    for (const key of keys) {
      totals.set(key, (totals.get(key) ?? 0) + metricValue(rec, metric));
    }
  }

  const sortedKeys = [...totals.keys()].filter((k) => k !== "").sort();
  const emptyVal = totals.get("") ?? 0;

  const coloured: BreakdownEntry[] = sortedKeys
    .map((key, i) => ({
      key,
      label: dimensionLabel(key, dimension, resortAliases),
      value: totals.get(key) ?? 0,
      color:
        dimension === "activity" && ACTIVITY_COLORS[key]
          ? ACTIVITY_COLORS[key]
          : RESORT_PALETTE[i % RESORT_PALETTE.length],
    }))
    .filter((entry) => entry.value > 0)
    .sort((a, b) => b.value - a.value);

  if (dimension !== "weather" && dimension !== "snow" && coloured.length > MAX_SLICES) {
    const top = coloured.slice(0, MAX_SLICES);
    const restVal = coloured.slice(MAX_SLICES).reduce((s, x) => s + x.value, 0) + emptyVal;
    return restVal > 0
      ? [...top, { key: "", label: "Other", value: restVal, color: RESORT_OTHER_COLOR }]
      : top;
  }

  return emptyVal > 0
    ? [...coloured, { key: "", label: "Unknown", value: emptyVal, color: RESORT_OTHER_COLOR }]
    : coloured;
}

export function resortBreakdown(
  sessions: SkiSessionRecord[],
  metric: ResortMetric,
): BreakdownEntry[] {
  return groupBreakdown(sessions, metric, "resort");
}
