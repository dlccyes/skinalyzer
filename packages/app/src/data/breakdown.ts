import type { SkiSessionRecord } from "./model";
import {
  formatResortName,
  formatWeatherList,
  formatSnowList,
  normalizeResortName,
  resolveSessionResortShares,
  RESORT_OTHER_COLOR,
  RESORT_PALETTE,
} from "@skinalyzer/core";
import type { BreakdownDimension, BreakdownEntry, ResortMetric } from "@skinalyzer/ui";

const MAX_SLICES = 8;
// Chart-only key. Saved filters use isUnknown so "any" and a literal "Unknown" stay distinct.
export const UNKNOWN_KEY = "\0unknown";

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
    case "boots": return rec.boots?.trim() || "";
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
    const shares = resolveSessionResortShares(rec);
    if (dimension === "resort" && shares && shares.length >= 2) {
      const totalVert = shares.reduce((s, b) => s + b.verticalDropM, 0);
      const totalDist = shares.reduce((s, b) => s + b.skiDistanceM, 0);
      const totalDur = shares.reduce((s, b) => s + b.durationSec, 0);
      const totalSki = shares.reduce((s, b) => s + b.skiTimeSec, 0);
      const totalLift = shares.reduce((s, b) => s + b.liftTimeSec, 0);
      for (const b of shares) {
        const key = normalizeResortName(b.resort);
        let val = 0;
        if (metric === "days") val = 1;
        else if (metric === "vertical") {
          val = totalVert > 0 ? rec.totalVerticalDrop * (b.verticalDropM / totalVert) : rec.totalVerticalDrop * b.fraction;
        } else if (metric === "distance") {
          val = totalDist > 0 ? rec.skiDistance * (b.skiDistanceM / totalDist) : rec.skiDistance * b.fraction;
        } else if (metric === "time") {
          val = totalDur > 0 ? rec.totalDuration * (b.durationSec / totalDur) : rec.totalDuration * b.fraction;
        } else if (metric === "skiing") {
          val = totalSki > 0 ? rec.timeSkiing * (b.skiTimeSec / totalSki) : rec.timeSkiing * b.fraction;
        } else if (metric === "lift") {
          val = totalLift > 0 ? rec.timeOnLift * (b.liftTimeSec / totalLift) : rec.timeOnLift * b.fraction;
        } else {
          val = rec.timeIdle * b.fraction;
        }
        totals.set(key, (totals.get(key) ?? 0) + val);
      }
      continue;
    }

    const keys = dimension === "weather" || dimension === "snow"
      ? new Set(rec[dimension]?.filter((tag) => tag.trim()))
      : new Set([dimensionKey(rec, dimension)]);
    if (!keys.size) keys.add("");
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
    const rest = coloured.splice(MAX_SLICES);
    const value = rest.reduce((sum, entry) => sum + entry.value, 0);
    coloured.push({ key: "", label: "Other", value, color: RESORT_OTHER_COLOR });
  }
  if (emptyVal > 0) {
    coloured.push({ key: UNKNOWN_KEY, label: "Unknown", value: emptyVal, color: "#94a3b8" });
  }
  return coloured;
}

export function resortBreakdown(
  sessions: SkiSessionRecord[],
  metric: ResortMetric,
): BreakdownEntry[] {
  return groupBreakdown(sessions, metric, "resort");
}
