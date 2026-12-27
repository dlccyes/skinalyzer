import type { Settings, SkiSessionRecord } from "./model";

type Snapshot = { settings: Partial<Settings>; sessions: SkiSessionRecord[] };

// Compare persisted values. JSON omits undefined object fields but preserves array order.
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length &&
      a.every((value, i) => sameJson(value, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left).filter(key => left[key] !== undefined);
  return keys.length === Object.keys(right).filter(key => right[key] !== undefined).length &&
    keys.every(key => Object.hasOwn(right, key) && sameJson(left[key], right[key]));
}

// Start with the latest stored values. Only replay fields actually edited here.
function mergeFields<T extends object>(base: T, local: T, stored: T): T {
  const result = { ...stored };
  for (const key of Object.keys({ ...base, ...local }) as (keyof T)[]) {
    if (!sameJson(base[key], local[key])) result[key] = local[key];
  }
  return result;
}

// A reorder or addition on one device must respect deletions on the other.
function mergeList(base: string[], local: string[], stored: string[]) {
  if (sameJson(base, local)) return stored;
  return [...local.filter(id => !base.includes(id) || stored.includes(id)),
    ...stored.filter(id => !base.includes(id) && !local.includes(id))];
}

export function mergeEdits(base: Snapshot, local: Snapshot, stored: Snapshot) {
  const settings = mergeFields(base.settings, local.settings, stored.settings);
  for (const key of ["snowOptions", "weatherOptions", "boots", "gears", "activities", "resorts"] as const) {
    const before = base.settings[key], here = local.settings[key], latest = stored.settings[key];
    if (before && here && latest) settings[key] = mergeList(before, here, latest);
  }
  if (base.settings.resortLocations || local.settings.resortLocations || stored.settings.resortLocations) {
    const mergedLocations = mergeFields(
      base.settings.resortLocations ?? {},
      local.settings.resortLocations ?? {},
      stored.settings.resortLocations ?? {},
    );
    for (const k of Object.keys(mergedLocations)) {
      if (mergedLocations[k] === undefined) delete mergedLocations[k];
    }
    settings.resortLocations = Object.keys(mergedLocations).length ? mergedLocations : undefined;
  }
  if (base.settings.resortRatings || local.settings.resortRatings || stored.settings.resortRatings) {
    const mergedRatings = mergeFields(
      base.settings.resortRatings ?? {},
      local.settings.resortRatings ?? {},
      stored.settings.resortRatings ?? {},
    );
    for (const k of Object.keys(mergedRatings)) {
      if (mergedRatings[k] === undefined) delete mergedRatings[k];
    }
    settings.resortRatings = Object.keys(mergedRatings).length ? mergedRatings : undefined;
  }

  const previous = new Map(base.sessions.map(s => [s.id, s]));
  const latest = new Map(stored.sessions.map(s => [s.id, s]));
  const sessions: SkiSessionRecord[] = [];
  for (const day of local.sessions) {
    const before = previous.get(day.id);
    const other = latest.get(day.id);
    latest.delete(day.id);
    if (!before) {
      sessions.push(day);
    } else if (other) {
      const merged = mergeFields(before, day, other);
      for (const key of ["snow", "weather"] as const) {
        if (sameJson(before[key], day[key]) || sameJson(before[key], other[key])) continue;
        const tags = mergeList(before[key] ?? [], day[key] ?? [], other[key] ?? []);
        merged[key] = tags.length ? tags : undefined;
      }
      sessions.push(merged);
    }
  }
  for (const day of latest.values()) {
    if (!previous.has(day.id)) sessions.push(day);
  }
  return { settings, sessions };
}
