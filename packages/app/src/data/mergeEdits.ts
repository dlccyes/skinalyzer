import type { Settings, SkiSessionRecord } from "./model";

type Snapshot = { settings: Partial<Settings>; sessions: SkiSessionRecord[] };

function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Start with the latest stored values. Only replay fields actually edited here.
function mergeFields<T extends object>(base: T, local: T, stored: T): T {
  const result = { ...stored };
  for (const key of Object.keys({ ...base, ...local }) as (keyof T)[]) {
    if (!same(base[key], local[key])) result[key] = local[key];
  }
  return result;
}

// A reorder or addition on one device must respect deletions on the other.
function mergeList(base: string[], local: string[], stored: string[]) {
  if (same(base, local)) return stored;
  return [...local.filter(id => !base.includes(id) || stored.includes(id)),
    ...stored.filter(id => !base.includes(id) && !local.includes(id))];
}

export function mergeEdits(base: Snapshot, local: Snapshot, stored: Snapshot) {
  const settings = mergeFields(base.settings, local.settings, stored.settings);
  for (const key of ["snowOptions", "weatherOptions", "gears", "activities", "resorts"] as const) {
    const before = base.settings[key], here = local.settings[key], latest = stored.settings[key];
    if (before && here && latest) settings[key] = mergeList(before, here, latest);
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
        if (same(before[key], day[key]) || same(before[key], other[key])) continue;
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
