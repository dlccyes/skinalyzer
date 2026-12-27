import type { SkiSessionRecord } from "./model";
import {
  formatResortName,
  formatWeatherList,
  formatSnowList,
  normalizeResortName,
  resolveResortLocation,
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
    case "resorts": return 1;
    case "distance": return rec.skiDistance;
    case "time": return rec.totalDuration;
    case "skiing": return rec.timeSkiing;
    case "lift": return rec.timeOnLift;
    case "idle": return rec.timeIdle;
  }
}

function shareMetricValue(
  rec: SkiSessionRecord,
  b: NonNullable<ReturnType<typeof resolveSessionResortShares>>[number],
  totals: { vert: number; dist: number; dur: number; ski: number; lift: number },
  metric: ResortMetric,
): number {
  if (metric === "days" || metric === "resorts") return 1;
  if (metric === "vertical") {
    return totals.vert > 0 ? rec.totalVerticalDrop * (b.verticalDropM / totals.vert) : rec.totalVerticalDrop * b.fraction;
  }
  if (metric === "distance") {
    return totals.dist > 0 ? rec.skiDistance * (b.skiDistanceM / totals.dist) : rec.skiDistance * b.fraction;
  }
  if (metric === "time") {
    return totals.dur > 0 ? rec.totalDuration * (b.durationSec / totals.dur) : rec.totalDuration * b.fraction;
  }
  if (metric === "skiing") {
    return totals.ski > 0 ? rec.timeSkiing * (b.skiTimeSec / totals.ski) : rec.timeSkiing * b.fraction;
  }
  if (metric === "lift") {
    return totals.lift > 0 ? rec.timeOnLift * (b.liftTimeSec / totals.lift) : rec.timeOnLift * b.fraction;
  }
  return rec.timeIdle * b.fraction;
}

function dimensionKey(
  rec: SkiSessionRecord,
  dimension: Exclude<BreakdownDimension, "weather" | "snow">,
  resortLocations?: Record<string, string>,
): string {
  switch (dimension) {
    case "resort": return rec.resort ? normalizeResortName(rec.resort) : "";
    case "location": return rec.resort ? resolveResortLocation(rec.resort, resortLocations) : "";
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
  resortLocations?: Record<string, string>,
): BreakdownEntry[] {
  const totals = new Map<string, number>();

  if (dimension === "location" && metric === "resorts") {
    const distinctResorts = new Set<string>();
    for (const rec of sessions) {
      const shares = resolveSessionResortShares(rec);
      if (shares && shares.length >= 2) {
        for (const b of shares) {
          const official = normalizeResortName(b.resort);
          if (official) distinctResorts.add(official);
        }
      } else if (rec.resort) {
        const official = normalizeResortName(rec.resort);
        if (official) distinctResorts.add(official);
      }
    }
    for (const official of distinctResorts) {
      const loc = resolveResortLocation(official, resortLocations);
      totals.set(loc, (totals.get(loc) ?? 0) + 1);
    }
  } else {
    for (const rec of sessions) {
      const shares = resolveSessionResortShares(rec);
      if ((dimension === "resort" || dimension === "location") && shares && shares.length >= 2) {
        if (dimension === "location" && metric === "days") {
          const locs = new Set(shares.map((b) => resolveResortLocation(b.resort, resortLocations)));
          for (const loc of locs) {
            totals.set(loc, (totals.get(loc) ?? 0) + 1);
          }
          continue;
        }
        const shareTotals = {
          vert: shares.reduce((s, b) => s + b.verticalDropM, 0),
          dist: shares.reduce((s, b) => s + b.skiDistanceM, 0),
          dur: shares.reduce((s, b) => s + b.durationSec, 0),
          ski: shares.reduce((s, b) => s + b.skiTimeSec, 0),
          lift: shares.reduce((s, b) => s + b.liftTimeSec, 0),
        };
        for (const b of shares) {
          const key =
            dimension === "location"
              ? resolveResortLocation(b.resort, resortLocations)
              : normalizeResortName(b.resort);
          const val = shareMetricValue(rec, b, shareTotals, metric);
          totals.set(key, (totals.get(key) ?? 0) + val);
        }
        continue;
      }

      const keys = dimension === "weather" || dimension === "snow"
        ? new Set(rec[dimension]?.filter((tag) => tag.trim()))
        : new Set([dimensionKey(rec, dimension, resortLocations)]);
      if (!keys.size) keys.add("");
      for (const key of keys) {
        totals.set(key, (totals.get(key) ?? 0) + metricValue(rec, metric));
      }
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

  const maxSlices = dimension === "location" ? RESORT_PALETTE.length : MAX_SLICES;
  if (dimension !== "weather" && dimension !== "snow" && coloured.length > maxSlices) {
    const rest = coloured.splice(maxSlices);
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
