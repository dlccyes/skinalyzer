import { computeAvgPitchDeg, normalizeResortName } from "@skinalyzer/core";
import type { FilterRule, SkiSessionRecord } from "./model";

export const BLACK_TIME = "black/DB time";
export const DOUBLE_BLACK_TIME = "DB time";

export const RECORD_TYPES = [
  "speed", "pitch", "run dist", "run vert", "ski time", "dist", "vert", BLACK_TIME, DOUBLE_BLACK_TIME,
] as const;
export type RecordType = typeof RECORD_TYPES[number];
export type PersonalBest = { label: RecordType; value: number; track: SkiSessionRecord };
export type SessionRow = SkiSessionRecord & { record: string; avgPitchDeg: number };

export function sessionAvgPitchDeg(rec: Pick<SkiSessionRecord, "avgPitchDeg" | "totalVerticalDrop" | "skiDistance">): number {
  return rec.avgPitchDeg && rec.avgPitchDeg > 0
    ? rec.avgPitchDeg
    : computeAvgPitchDeg(rec.totalVerticalDrop, rec.skiDistance);
}

/** Derive personal records before filtering. Never persist labels that a backfill can change. */
function calculateRecords(sessions: SkiSessionRecord[]) {
  const rows = sessions.map((s) => ({ ...s, avgPitchDeg: sessionAvgPitchDeg(s), record: "" }));
  const best = new Map<RecordType, PersonalBest>();
  for (const row of [...rows].sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id))) {
    if (row.isDemo) continue;
    const labels: string[] = [];
    const check = (label: RecordType, value: number) => {
      if (value > (best.get(label)?.value ?? 0)) {
        best.set(label, { label, value, track: row });
        labels.push(label);
      }
    };
    check("speed", row.maxSpeed);
    check("pitch", row.maxPitchDeg);
    check("run dist", row.longestRunDist ?? 0);
    check("run vert", row.longestRunVert ?? 0);
    check("ski time", row.timeSkiing);
    check("dist", row.skiDistance);
    check("vert", row.totalVerticalDrop);

    const breakdown = row.trailAnalysis?.difficultyBreakdown;
    if (breakdown) {
      const black = breakdown.find(d => d.difficulty === "advanced")?.timeSec ?? 0;
      const doubleBlack = breakdown.find(d => d.difficulty === "expert")?.timeSec ?? 0;
      check(BLACK_TIME, black + doubleBlack);
      check(DOUBLE_BLACK_TIME, doubleBlack);
    }
    row.record = labels.join(", ");
  }
  return { rows, best };
}

export function withRecords(sessions: SkiSessionRecord[]): SessionRow[] {
  return calculateRecords(sessions).rows;
}

export function personalBests(sessions: SkiSessionRecord[]): PersonalBest[] {
  const { best } = calculateRecords(sessions);
  return RECORD_TYPES.flatMap(label => best.get(label) ?? []);
}

export function makeFilterFn(rule: FilterRule): (rec: SkiSessionRecord & { record?: string }) => boolean {
  const { field, op, value } = rule;
  return (rec) => {
    if (field === "trackRef") {
      const hasTrack = !rec.manual && !!rec.trackRef;
      if (op === "hasTrack") return hasTrack;
      if (op === "noTrack") return !hasTrack;
      const query = String(value).trim().toLowerCase();
      return !query || (hasTrack && [rec.trackName, rec.fileName].some((name) => name?.toLowerCase().includes(query)));
    }
    const raw = field === "avgPitchDeg" ? sessionAvgPitchDeg(rec) : rec[field];
    if (op === "isUnknown") {
      return raw == null || (Array.isArray(raw) ? !raw.some((t) => t.trim()) : !String(raw).trim());
    }
    if (op === "equals" && value === "") return true;
    if (raw == null) return false;
    if (field === "resort" && op === "equals") {
      return normalizeResortName(String(raw)).toLowerCase() === normalizeResortName(String(value)).toLowerCase();
    }
    if ((field === "weather" || field === "snow") && Array.isArray(raw)) {
      const target = String(value).toLowerCase();
      return raw.some((t) => String(t).toLowerCase() === target);
    }
    if (op === "contains") return String(raw).toLowerCase().includes(String(value).toLowerCase());
    if (op === "equals") return String(raw).toLowerCase() === String(value).toLowerCase();
    const num = typeof raw === "number" ? raw : parseFloat(String(raw));
    if (op === "gte") return num >= Number(value);
    if (op === "lte") return num <= Number(value);
    if (op === "between" && Array.isArray(value)) return num >= value[0] && num <= value[1];
    if (op === "dateOnOrAfter") {
      if (!value) return true;
      return num >= new Date(String(value)).getTime();
    }
    if (op === "dateOnOrBefore") {
      if (!value) return true;
      return num <= new Date(String(value)).getTime() + 86400000;
    }
    return true;
  };
}

export function applyFilters<T extends SkiSessionRecord>(
  sessions: T[],
  filters: FilterRule[],
): T[] {
  if (filters.length === 0) return sessions;
  return sessions.filter((rec) => filters.every((rule) => makeFilterFn(rule)(rec)));
}
