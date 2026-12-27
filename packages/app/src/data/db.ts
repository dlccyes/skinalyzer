import {
  DEFAULT_ACTIVITY_OPTIONS,
  DEFAULT_SNOW_OPTION_IDS,
  DEFAULT_WEATHER_OPTION_IDS,
  extractConditionsFromNote,
  normalizeResortName,
  normalizeSnowCondition,
  normalizeSnowList,
  normalizeWeatherList,
  normalizeWeatherTag,
} from "@skinalyzer/core";
import type { ColumnConfig, DbDocument, FilterRule, Settings, SkiSessionRecord } from "./model";
import {
  ALL_FIELDS,
  DB_SCHEMA_VERSION,
  DEFAULT_SETTINGS,
  DEFAULT_VISIBLE,
  migrateLegacySettings,
} from "./model";
import { mergeEdits, sameJson } from "./mergeEdits";
import { sanitizeResortRating } from "./resortRatings";
import { getPlatform } from "../platform";

let cache: DbDocument | null = null;
let lastRaw: string | null = null;
let persistChain: Promise<void> = Promise.resolve();
const dirtyListeners = new Set<() => void>();
const changeListeners = new Set<() => void>();

export function onDbDirty(listener: () => void): () => void {
  dirtyListeners.add(listener);
  return () => {
    dirtyListeners.delete(listener);
  };
}

export function onDbChanged(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => {
    changeListeners.delete(listener);
  };
}

function emitDirty(): void {
  for (const listener of dirtyListeners) {
    try {
      listener();
    } catch {
      // Non-fatal
    }
  }
}

function emitChanged(): void {
  for (const listener of changeListeners) {
    try {
      listener();
    } catch {
      // Non-fatal
    }
  }
}

function reconcileColumns(cols: ColumnConfig[] | undefined): ColumnConfig[] {
  const valid = (cols ?? []).filter((c) => ALL_FIELDS.includes(c.id));
  // Insert the new column beside the user's existing Note, even in a custom order.
  const note = valid.findIndex((c) => c.id === "note");
  if (note >= 0 && !valid.some((c) => c.id === "record")) {
    valid.splice(note, 0, { id: "record", visible: true });
  }
  const present = new Set(valid.map((c) => c.id));
  const missing = ALL_FIELDS
    .filter((id) => !present.has(id))
    .map((id) => ({ id, visible: DEFAULT_VISIBLE.includes(id) }));
  return [...valid, ...missing];
}

function canonicalizeDbResorts(doc: DbDocument): boolean {
  let changed = false;

  for (const s of doc.sessions) {
    if (s.resort) {
      const norm = normalizeResortName(s.resort);
      if (norm !== s.resort) {
        s.resort = norm || undefined;
        changed = true;
      }
    }
    if (Array.isArray(s.resortSplits) && s.resortSplits.length > 0) {
      let splitChanged = false;
      const nextSplits = s.resortSplits
        .map((e) => {
          const norm = normalizeResortName(e.resort);
          if (norm !== e.resort) splitChanged = true;
          return { resort: norm, fraction: e.fraction };
        })
        .filter((e) => e.resort && e.fraction > 0);
      if (splitChanged || nextSplits.length !== s.resortSplits.length) {
        s.resortSplits = nextSplits;
        changed = true;
      }
    }
  }

  const resortSet = new Set<string>();
  for (const r of doc.settings.resorts ?? []) {
    const norm = normalizeResortName(r);
    if (norm) resortSet.add(norm);
  }
  for (const s of doc.sessions) {
    if (s.resort) resortSet.add(s.resort);
    if (Array.isArray(s.resortSplits)) {
      for (const e of s.resortSplits) {
        if (e.resort) resortSet.add(e.resort);
      }
    }
  }
  const nextResorts = [...resortSet];
  if (
    nextResorts.length !== (doc.settings.resorts?.length ?? 0) ||
    nextResorts.some((r, i) => r !== doc.settings.resorts[i])
  ) {
    doc.settings.resorts = nextResorts;
    changed = true;
  }

  if (doc.settings.resortAliases) {
    const nextAliases: Record<string, string> = {};
    let aliasChanged = false;
    for (const [k, v] of Object.entries(doc.settings.resortAliases)) {
      const normKey = normalizeResortName(k);
      const trimmedVal = v.trim();
      if (!normKey || !trimmedVal || trimmedVal.toLowerCase() === normKey.toLowerCase()) {
        aliasChanged = true;
        continue;
      }
      if (normKey !== k || trimmedVal !== v) aliasChanged = true;
      nextAliases[normKey] = trimmedVal;
    }
    if (aliasChanged) {
      doc.settings.resortAliases = nextAliases;
      changed = true;
    }
  }

  if (doc.settings.resortLocations) {
    const nextLocations: Record<string, string> = {};
    let locChanged = false;
    for (const [k, v] of Object.entries(doc.settings.resortLocations)) {
      const normKey = normalizeResortName(k);
      const trimmedVal = v.trim();
      if (!normKey || !trimmedVal) {
        locChanged = true;
        continue;
      }
      if (normKey !== k || trimmedVal !== v) locChanged = true;
      nextLocations[normKey] = trimmedVal;
    }
    if (locChanged) {
      doc.settings.resortLocations = Object.keys(nextLocations).length > 0 ? nextLocations : undefined;
      changed = true;
    }
  }

  if (doc.settings.resortRatings) {
    const nextRatings: NonNullable<Settings["resortRatings"]> = {};
    let ratingChanged = false;
    for (const [k, v] of Object.entries(doc.settings.resortRatings)) {
      const normKey = normalizeResortName(k);
      const clean = sanitizeResortRating(v);
      if (!normKey || !clean) {
        ratingChanged = true;
        continue;
      }
      if (normKey !== k || !sameJson(clean, v)) ratingChanged = true;
      nextRatings[normKey] = clean;
    }
    if (ratingChanged) {
      doc.settings.resortRatings = Object.keys(nextRatings).length > 0 ? nextRatings : undefined;
      changed = true;
    }
  }

  for (const f of doc.settings.filters ?? []) {
    if (f.field === "resort" && f.op === "equals" && typeof f.value === "string" && f.value) {
      const norm = normalizeResortName(f.value);
      if (norm !== f.value) {
        f.value = norm;
        changed = true;
      }
    }
  }

  return changed;
}

function migrateNoteConditions(doc: DbDocument): boolean {
  let changed = false;

  for (const s of doc.sessions) {
    // 0. Strip any Weather/Snow values that were previously auto-backfilled by Open-Meteo
    if (s.weatherMeta?.source === "open-meteo") {
      if (s.weather !== undefined || s.snow !== undefined || s.weatherMeta !== undefined) {
        s.weather = undefined;
        s.snow = undefined;
        s.weatherMeta = undefined;
        changed = true;
      }
    } else if (s.weatherMeta?.source === "notes" && s.weatherMeta.tempMaxC != null) {
      // Partial backfill: note supplied Weather, Open-Meteo guessed Snow + numeric weatherMeta
      s.snow = undefined;
      s.weatherMeta = { source: "notes" };
      changed = true;
    }

    // 1. Normalize any existing weather/snow values (including legacy single-string snow or old tag IDs like fog->foggy, spring->slush)
    if (s.weather !== undefined) {
      const normW = normalizeWeatherList(s.weather as unknown as string[]);
      const curW = Array.isArray(s.weather) ? s.weather : [];
      if (normW.length !== curW.length || normW.some((v, i) => v !== curW[i])) {
        s.weather = normW.length > 0 ? normW : undefined;
        changed = true;
      }
    }
    if (s.snow !== undefined) {
      const normS = normalizeSnowList(s.snow as unknown as string | string[]);
      const curS = Array.isArray(s.snow) ? s.snow : [];
      if (!Array.isArray(s.snow) || normS.length !== curS.length || normS.some((v, i) => v !== curS[i])) {
        s.snow = normS.length > 0 ? normS : undefined;
        changed = true;
      }
    }

    // 2. Extract user's own Weather: / Snow: entries from note
    if (s.note && /(?:^|·)\s*(?:weather|snow)\s*:/i.test(s.note)) {
      const parsed = extractConditionsFromNote(s.note);
      if (parsed.matchedAny) {
        if (parsed.weather.length > 0) {
          s.weather = parsed.weather;
        }
        if (parsed.snow.length > 0) {
          s.snow = parsed.snow;
        }
        s.note = parsed.cleanedNote;
        s.weatherMeta = { source: "notes" };
        changed = true;
      }
    }
  }

  return changed;
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const t = raw.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

function arraysEqual(a: string[] | undefined, b: string[]): boolean {
  return Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
}

function reconcileUserOptions(doc: DbDocument): boolean {
  let changed = false;

  // Activities
  if (!Array.isArray(doc.settings.activities) || doc.settings.activities.length === 0) {
    const seed = [...DEFAULT_ACTIVITY_OPTIONS];
    for (const s of doc.sessions) {
      if (s.activity) seed.push(s.activity);
    }
    doc.settings.activities = dedupeStrings(seed);
    changed = true;
  }

  // Gears: initialize from existing sessions when missing
  if (!Array.isArray(doc.settings.gears)) {
    const seed = doc.sessions.map((s) => s.gear ?? "").filter(Boolean);
    doc.settings.gears = dedupeStrings(seed).sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Boots: initialize from existing sessions when missing
  if (!Array.isArray(doc.settings.boots)) {
    const seed = doc.sessions.map((s) => s.boots ?? "").filter(Boolean);
    doc.settings.boots = dedupeStrings(seed).sort((a, b) => a.localeCompare(b));
    changed = true;
  }

  // Weather options
  if (!Array.isArray(doc.settings.weatherOptions)) {
    const seed = [...DEFAULT_WEATHER_OPTION_IDS];
    for (const s of doc.sessions) {
      for (const w of s.weather ?? []) seed.push(w);
    }
    doc.settings.weatherOptions = dedupeStrings(seed.map((w) => normalizeWeatherTag(w) ?? w));
    changed = true;
  } else {
    const norm = dedupeStrings(doc.settings.weatherOptions.map((w) => normalizeWeatherTag(w) ?? w));
    if (!arraysEqual(doc.settings.weatherOptions, norm)) {
      doc.settings.weatherOptions = norm;
      changed = true;
    }
  }

  // Snow options
  if (!Array.isArray(doc.settings.snowOptions)) {
    const seed = [...DEFAULT_SNOW_OPTION_IDS];
    for (const s of doc.sessions) {
      for (const sn of s.snow ?? []) seed.push(sn);
    }
    doc.settings.snowOptions = dedupeStrings(seed.map((sn) => normalizeSnowCondition(sn) ?? sn));
    changed = true;
  } else {
    const norm = dedupeStrings(doc.settings.snowOptions.map((sn) => normalizeSnowCondition(sn) ?? sn));
    if (!arraysEqual(doc.settings.snowOptions, norm)) {
      doc.settings.snowOptions = norm;
      changed = true;
    }
  }

  return changed;
}

export function getResolvedActivities(settings: Settings | null | undefined, sessions?: SkiSessionRecord[]): string[] {
  const base =
    settings?.activities && settings.activities.length > 0
      ? settings.activities
      : DEFAULT_ACTIVITY_OPTIONS;
  const set = new Set(base);
  if (sessions) {
    for (const s of sessions) {
      if (s.activity) set.add(s.activity);
    }
  }
  return [...set];
}

export function getResolvedGears(settings: Settings | null | undefined, sessions?: SkiSessionRecord[]): string[] {
  const set = new Set<string>(settings?.gears ?? []);
  if (sessions) {
    for (const s of sessions) {
      if (s.gear?.trim()) set.add(s.gear.trim());
    }
  }
  return [...set];
}

export function getResolvedBoots(settings: Settings | null | undefined, sessions?: SkiSessionRecord[]): string[] {
  const set = new Set<string>(settings?.boots ?? []);
  if (sessions) {
    for (const s of sessions) {
      if (s.boots?.trim()) set.add(s.boots.trim());
    }
  }
  return [...set];
}

export function getResolvedWeatherOptions(settings: Settings | null | undefined): string[] {
  return settings?.weatherOptions ?? DEFAULT_WEATHER_OPTION_IDS;
}

export function getResolvedSnowOptions(settings: Settings | null | undefined): string[] {
  return settings?.snowOptions ?? DEFAULT_SNOW_OPTION_IDS;
}

export async function loadDb(): Promise<DbDocument> {
  if (cache) return cache;
  const raw = await getPlatform().storage.readRaw();
  if (cache) return cache;
  if (getPlatform().storage.updateRaw) lastRaw = raw;
  if (raw) {
    try {
      const doc = JSON.parse(raw) as DbDocument;
      const oldSchema = doc.schemaVersion ?? 1;
      let settings: Settings = { ...DEFAULT_SETTINGS, ...doc.settings };
      if (oldSchema < DB_SCHEMA_VERSION) {
        settings = migrateLegacySettings(settings, 2);
      }
      settings.columns = reconcileColumns(settings.columns);
      cache = {
        schemaVersion: DB_SCHEMA_VERSION,
        sessions: Array.isArray(doc.sessions) ? doc.sessions : [],
        settings,
      };
      const resortsMigrated = canonicalizeDbResorts(cache);
      const notesMigrated = migrateNoteConditions(cache);
      const optionsMigrated = reconcileUserOptions(cache);
      const dirty = resortsMigrated || notesMigrated || optionsMigrated;
      if (oldSchema < DB_SCHEMA_VERSION || dirty) {
        await saveDb(cache, { markDirty: dirty });
      }
      return cache;
    } catch {
      // fall through to fresh db
    }
  }
  cache = { schemaVersion: DB_SCHEMA_VERSION, sessions: [], settings: { ...DEFAULT_SETTINGS } };
  reconcileUserOptions(cache);
  await saveDb(cache);
  return cache;
}

export async function saveDb(doc: DbDocument, opts?: { markDirty?: boolean }): Promise<void> {
  canonicalizeDbResorts(doc);
  migrateNoteConditions(doc);
  reconcileUserOptions(doc);
  if (opts?.markDirty) {
    doc.settings.lastModifiedAt = Date.now();
  }
  cache = doc;
  const storage = getPlatform().storage;
  // Older backups and other tabs can replace settings without going through loadDb.
  const serialize = () => {
    doc.settings.columns = reconcileColumns(doc.settings.columns);
    return JSON.stringify(doc);
  };
  // Serialize disk writes strictly in FIFO order so an older slower write (e.g. Android
  // Filesystem.writeFile of a multi-MB DB) can never finish after and clobber a newer edit.
  const task = persistChain
    .catch(() => undefined)
    .then(async () => {
      if (storage.updateRaw) {
        let saved = "";
        await storage.updateRaw(current => {
          if (current && lastRaw && current !== lastRaw) {
            const merged = mergeEdits(JSON.parse(lastRaw), doc, JSON.parse(current));
            doc.settings = { ...DEFAULT_SETTINGS, ...merged.settings };
            doc.sessions = merged.sessions;
          }
          saved = serialize();
          return saved;
        });
        lastRaw = saved;
      } else {
        await storage.writeRaw(serialize());
      }
    });
  persistChain = task;
  await task;
  emitChanged();
  if (opts?.markDirty) {
    emitDirty();
  }
}

// A sleeping tab may still hold a pre-deletion cache when a backup starts.
export async function refreshSharedDb() {
  const doc = await loadDb();
  const storage = getPlatform().storage;
  if (storage.updateRaw && lastRaw && await storage.readRaw() !== lastRaw) {
    await saveDb(doc);
  }
  return doc;
}

export function listSessions(): SkiSessionRecord[] {
  return cache?.sessions ?? [];
}

export function getSession(id: string): SkiSessionRecord | undefined {
  return cache?.sessions.find((s) => s.id === id);
}

export function findSessionByStartTime(startTime: number): SkiSessionRecord | undefined {
  return cache?.sessions.find((s) => Math.abs(s.startTime - startTime) < 5000);
}

export async function addSession(rec: SkiSessionRecord): Promise<void> {
  const doc = await loadDb();
  if (!rec.isDemo) {
    const demos = doc.sessions.filter((s) => s.isDemo);
    for (const demo of demos) {
      if (!demo.manual && demo.trackRef) {
        await getPlatform().tracks.deleteTrack(demo.trackRef).catch(() => undefined);
      }
    }
    doc.sessions = doc.sessions.filter((s) => !s.isDemo);
    doc.settings.demoSeeded = true;
  }
  doc.sessions.push(rec);
  await saveDb(doc, { markDirty: !rec.isDemo });
}

export async function updateSession(id: string, patch: Partial<SkiSessionRecord>): Promise<void> {
  const doc = await loadDb();
  const rec = doc.sessions.find((s) => s.id === id);
  const changed = !!rec && !sameJson(rec, { ...rec, ...patch });
  if (rec) {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete (rec as unknown as Record<string, unknown>)[k];
      else (rec as unknown as Record<string, unknown>)[k] = v;
    }
  }
  await saveDb(doc, { markDirty: changed });
}

export async function deleteSession(id: string): Promise<void> {
  const doc = await loadDb();
  const target = doc.sessions.find((s) => s.id === id);
  doc.sessions = doc.sessions.filter((s) => s.id !== id);
  await saveDb(doc, { markDirty: !target?.isDemo });
}

export async function getSettings(): Promise<Settings> {
  const doc = await loadDb();
  return doc.settings;
}

export async function saveSettings(patch: Partial<Settings>, opts?: { markDirty?: boolean }): Promise<Settings> {
  const doc = await loadDb();
  // Option management and sync own their fields, even if an older caller
  // passes us an entire screen snapshot.
  const next = { ...doc.settings };
  for (const key of [
    "columns", "filters", "sort", "units", "dateFormat", "resortAliases", "resortLocations", "resortRatings", "mapBase", "showPistes",
    "minRunVertM", "minLiftVertM", "runBridgeGapSec", "liftBridgeGapSec", "stopSpeedMs", "minStopDurationSec",
  ] as const) {
    if (key in patch) Object.assign(next, { [key]: patch[key] });
  }
  const markDirty = opts?.markDirty && !sameJson(doc.settings, next);
  doc.settings = next;
  await saveDb(doc, { markDirty });
  return doc.settings;
}

function updateOptionFilters(doc: DbDocument, field: FilterRule["field"], oldId: string, newId?: string) {
  doc.settings.filters = (doc.settings.filters ?? []).flatMap((rule) => {
    if (rule.field !== field || rule.op !== "equals" || rule.value !== oldId) return [rule];
    return newId ? [{ ...rule, value: newId }] : [];
  });
}

export async function addResortOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = normalizeResortName(name);
  let changed = false;
  if (trimmed && !doc.settings.resorts.includes(trimmed)) {
    doc.settings.resorts = [...doc.settings.resorts, trimmed];
    changed = true;
  }
  if (changed) {
    await saveDb(doc, { markDirty: true });
  }
  return doc.settings.resorts;
}

export async function renameResortOption(oldName: string, newName: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = newName.trim();
  if (!trimmed || trimmed === oldName) return doc.settings.resorts;
  doc.settings.resorts = [...new Set(doc.settings.resorts.map((r) => (r === oldName ? trimmed : r)))];
  updateOptionFilters(doc, "resort", oldName, trimmed);
  for (const s of doc.sessions) {
    if (s.resort === oldName) s.resort = trimmed;
    if (Array.isArray(s.resortSplits) && s.resortSplits.some((e) => e.resort === oldName)) {
      const merged = new Map<string, number>();
      for (const e of s.resortSplits) {
        const key = e.resort === oldName ? trimmed : e.resort;
        merged.set(key, (merged.get(key) ?? 0) + e.fraction);
      }
      const next = [...merged.entries()].map(([resort, fraction]) => ({ resort, fraction }));
      s.resortSplits = next.length >= 2 ? next : [];
      if (next.length === 1) s.resort = next[0].resort;
    }
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.resorts;
}

export async function removeResortOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  doc.settings.resorts = doc.settings.resorts.filter((r) => r !== name);
  updateOptionFilters(doc, "resort", name);
  for (const s of doc.sessions) {
    if (s.resort === name) s.resort = "";
    if (Array.isArray(s.resortSplits) && s.resortSplits.some((e) => e.resort === name)) {
      const rem = s.resortSplits.filter((e) => e.resort !== name);
      if (rem.length >= 2) {
        const sum = rem.reduce((acc, e) => acc + e.fraction, 0);
        s.resortSplits = rem.map((e) => ({ resort: e.resort, fraction: sum > 0 ? e.fraction / sum : 1 / rem.length }));
        if (!s.resort) s.resort = s.resortSplits[0].resort;
      } else if (rem.length === 1) {
        s.resort = rem[0].resort;
        s.resortSplits = [];
      } else {
        s.resortSplits = [];
      }
    }
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.resorts;
}

export async function addActivityOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = name.trim();
  const cur = getResolvedActivities(doc.settings, doc.sessions);
  if (trimmed && !cur.some((a) => a.toLowerCase() === trimmed.toLowerCase())) {
    doc.settings.activities = [...cur, trimmed];
    await saveDb(doc, { markDirty: true });
  }
  return getResolvedActivities(doc.settings);
}

export async function renameActivityOption(oldName: string, newName: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = newName.trim();
  const cur = getResolvedActivities(doc.settings, doc.sessions);
  if (!trimmed || trimmed === oldName) return cur;
  doc.settings.activities = dedupeStrings(cur.map((a) => (a === oldName ? trimmed : a)));
  updateOptionFilters(doc, "activity", oldName, trimmed);
  for (const s of doc.sessions) {
    if (s.activity === oldName) s.activity = trimmed;
  }
  await saveDb(doc, { markDirty: true });
  return getResolvedActivities(doc.settings);
}

export async function removeActivityOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  const cur = getResolvedActivities(doc.settings, doc.sessions);
  const next = cur.filter((a) => a !== name);
  doc.settings.activities = next.length > 0 ? next : ["ski"];
  const fallback = doc.settings.activities[0];
  updateOptionFilters(doc, "activity", name);
  for (const s of doc.sessions) {
    if (s.activity === name) s.activity = fallback;
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.activities;
}

export async function addGearOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = name.trim();
  const cur = getResolvedGears(doc.settings, doc.sessions);
  if (trimmed && !cur.some((g) => g.toLowerCase() === trimmed.toLowerCase())) {
    doc.settings.gears = [...cur, trimmed];
    await saveDb(doc, { markDirty: true });
  }
  return doc.settings.gears ?? [];
}

export async function renameGearOption(oldName: string, newName: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = newName.trim();
  const cur = getResolvedGears(doc.settings, doc.sessions);
  if (!trimmed || trimmed === oldName) return cur;
  doc.settings.gears = dedupeStrings(cur.map((g) => (g === oldName ? trimmed : g)));
  updateOptionFilters(doc, "gear", oldName, trimmed);
  for (const s of doc.sessions) {
    if (s.gear === oldName) s.gear = trimmed;
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.gears;
}

export async function removeGearOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  doc.settings.gears = getResolvedGears(doc.settings, doc.sessions).filter((g) => g !== name);
  updateOptionFilters(doc, "gear", name);
  for (const s of doc.sessions) {
    if (s.gear === name) s.gear = undefined;
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.gears;
}

export async function addBootsOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = name.trim();
  const cur = getResolvedBoots(doc.settings, doc.sessions);
  if (trimmed && !cur.some((b) => b.toLowerCase() === trimmed.toLowerCase())) {
    doc.settings.boots = [...cur, trimmed];
    await saveDb(doc, { markDirty: true });
  }
  return doc.settings.boots ?? [];
}

export async function renameBootsOption(oldName: string, newName: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = newName.trim();
  const cur = getResolvedBoots(doc.settings, doc.sessions);
  if (!trimmed || trimmed === oldName) return cur;
  doc.settings.boots = dedupeStrings(cur.map((b) => (b === oldName ? trimmed : b)));
  updateOptionFilters(doc, "boots", oldName, trimmed);
  for (const s of doc.sessions) {
    if (s.boots === oldName) s.boots = trimmed;
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.boots;
}

export async function removeBootsOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  doc.settings.boots = getResolvedBoots(doc.settings, doc.sessions).filter((b) => b !== name);
  updateOptionFilters(doc, "boots", name);
  for (const s of doc.sessions) {
    if (s.boots === name) s.boots = undefined;
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.boots;
}

export async function addWeatherOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = name.trim();
  if (!trimmed) return getResolvedWeatherOptions(doc.settings);
  const canonical = normalizeWeatherTag(trimmed) ?? trimmed;
  const cur = getResolvedWeatherOptions(doc.settings);
  if (!cur.some((w) => w.toLowerCase() === canonical.toLowerCase())) {
    doc.settings.weatherOptions = [...cur, canonical];
    await saveDb(doc, { markDirty: true });
  }
  return getResolvedWeatherOptions(doc.settings);
}

export async function renameWeatherOption(oldId: string, newName: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = newName.trim();
  const cur = getResolvedWeatherOptions(doc.settings);
  if (!trimmed || trimmed === oldId) return cur;
  const canonical = normalizeWeatherTag(trimmed) ?? trimmed;
  doc.settings.weatherOptions = dedupeStrings(cur.map((w) => (w === oldId ? canonical : w)));
  updateOptionFilters(doc, "weather", oldId, canonical);
  for (const s of doc.sessions) {
    if (s.weather?.includes(oldId)) {
      s.weather = normalizeWeatherList(s.weather.map((w) => (w === oldId ? canonical : w)));
    }
  }
  await saveDb(doc, { markDirty: true });
  return getResolvedWeatherOptions(doc.settings);
}

export async function removeWeatherOption(id: string): Promise<string[]> {
  const doc = await loadDb();
  doc.settings.weatherOptions = getResolvedWeatherOptions(doc.settings).filter((w) => w !== id);
  updateOptionFilters(doc, "weather", id);
  for (const s of doc.sessions) {
    if (s.weather?.includes(id)) {
      const next = s.weather.filter((w) => w !== id);
      s.weather = next.length > 0 ? next : undefined;
      if (!s.weather && !s.snow?.length) s.weatherMeta = undefined;
    }
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.weatherOptions;
}

export async function addSnowOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = name.trim();
  if (!trimmed) return getResolvedSnowOptions(doc.settings);
  const canonical = normalizeSnowCondition(trimmed) ?? trimmed;
  const cur = getResolvedSnowOptions(doc.settings);
  if (!cur.some((sn) => sn.toLowerCase() === canonical.toLowerCase())) {
    doc.settings.snowOptions = [...cur, canonical];
    await saveDb(doc, { markDirty: true });
  }
  return getResolvedSnowOptions(doc.settings);
}

export async function renameSnowOption(oldId: string, newName: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = newName.trim();
  const cur = getResolvedSnowOptions(doc.settings);
  if (!trimmed || trimmed === oldId) return cur;
  const canonical = normalizeSnowCondition(trimmed) ?? trimmed;
  doc.settings.snowOptions = dedupeStrings(cur.map((sn) => (sn === oldId ? canonical : sn)));
  updateOptionFilters(doc, "snow", oldId, canonical);
  for (const s of doc.sessions) {
    if (s.snow?.includes(oldId)) {
      s.snow = normalizeSnowList(s.snow.map((sn) => (sn === oldId ? canonical : sn)));
    }
  }
  await saveDb(doc, { markDirty: true });
  return getResolvedSnowOptions(doc.settings);
}

export async function removeSnowOption(id: string): Promise<string[]> {
  const doc = await loadDb();
  doc.settings.snowOptions = getResolvedSnowOptions(doc.settings).filter((sn) => sn !== id);
  updateOptionFilters(doc, "snow", id);
  for (const s of doc.sessions) {
    if (s.snow?.includes(id)) {
      const next = s.snow.filter((sn) => sn !== id);
      s.snow = next.length > 0 ? next : undefined;
      if (!s.snow && !s.weather?.length) s.weatherMeta = undefined;
    }
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.snowOptions;
}

export async function clearAllData(): Promise<void> {
  const doc = await loadDb();
  await getPlatform().tracks.clearAll();
  const prev = doc.settings;
  cache = {
    schemaVersion: DB_SCHEMA_VERSION,
    sessions: [],
    settings: { ...DEFAULT_SETTINGS, github: prev.github, demoSeeded: true },
  };
  const reset = JSON.stringify(cache);
  const task = persistChain
    .catch(() => undefined)
    .then(async () => {
      await getPlatform().storage.writeRaw(reset);
      if (getPlatform().storage.updateRaw) lastRaw = reset;
    });
  persistChain = task;
  await task;
  emitChanged();
}
