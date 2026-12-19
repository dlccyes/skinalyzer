import { normalizeResortName } from "@skinalyzer/core";
import type { FilterRule, SkiSessionRecord } from "./model";

export function makeFilterFn(rule: FilterRule): (rec: SkiSessionRecord) => boolean {
  const { field, op, value } = rule;
  const key = field as keyof SkiSessionRecord;
  return (rec) => {
    if (field === "trackRef") {
      const hasTrack = !rec.manual && !!rec.trackRef;
      if (op === "hasTrack") return hasTrack;
      if (op === "noTrack") return !hasTrack;
      const query = String(value).trim().toLowerCase();
      return !query || (hasTrack && [rec.trackName, rec.fileName].some((name) => name?.toLowerCase().includes(query)));
    }
    const raw = rec[key];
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

export function applyFilters(
  sessions: SkiSessionRecord[],
  filters: FilterRule[],
): SkiSessionRecord[] {
  if (filters.length === 0) return sessions;
  return sessions.filter((rec) => filters.every((rule) => makeFilterFn(rule)(rec)));
}
