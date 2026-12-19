import {
  extractConditionsFromNote,
  normalizeResortName,
  normalizeSnowList,
  normalizeWeatherList,
} from "@skinalyzer/core";
import type { ColumnConfig, DbDocument, Settings, SkiSessionRecord } from "./model";
import {
  ALL_FIELDS,
  DB_SCHEMA_VERSION,
  DEFAULT_SETTINGS,
  DEFAULT_VISIBLE,
  migrateLegacySettings,
} from "./model";
import { getPlatform } from "../platform";

let cache: DbDocument | null = null;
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
  }

  const resortSet = new Set<string>();
  for (const r of doc.settings.resorts ?? []) {
    const norm = normalizeResortName(r);
    if (norm) resortSet.add(norm);
  }
  for (const s of doc.sessions) {
    if (s.resort) resortSet.add(s.resort);
  }
  const nextResorts = [...resortSet].sort();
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
    // 1. Normalize any existing weather/snow values (including legacy single-string snow or old tag IDs)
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

    // 2. Extract user's own Weather: / Snow: entries from note (always takes priority over Open-Meteo!)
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
        s.weatherMeta = { ...(s.weatherMeta ?? {}), source: "notes" };
        changed = true;
      }
    }
  }

  return changed;
}

export async function loadDb(): Promise<DbDocument> {
  if (cache) return cache;
  const raw = await getPlatform().storage.readRaw();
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
      const dirty = resortsMigrated || notesMigrated;
      if (oldSchema < DB_SCHEMA_VERSION || dirty) {
        await saveDb(cache, { markDirty: dirty });
      }
      return cache;
    } catch {
      // fall through to fresh db
    }
  }
  cache = { schemaVersion: DB_SCHEMA_VERSION, sessions: [], settings: { ...DEFAULT_SETTINGS } };
  await saveDb(cache);
  return cache;
}

export async function saveDb(doc: DbDocument, opts?: { markDirty?: boolean }): Promise<void> {
  canonicalizeDbResorts(doc);
  migrateNoteConditions(doc);
  if (opts?.markDirty) {
    doc.settings.lastModifiedAt = Date.now();
  }
  cache = doc;
  await getPlatform().storage.writeRaw(JSON.stringify(doc));
  emitChanged();
  if (opts?.markDirty) {
    emitDirty();
  }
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
  if (rec) Object.assign(rec, patch);
  await saveDb(doc, { markDirty: true });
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

export async function saveSettings(settings: Settings, opts?: { markDirty?: boolean }): Promise<void> {
  const doc = await loadDb();
  doc.settings = settings;
  await saveDb(doc, opts);
}

export async function addResortOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  const trimmed = normalizeResortName(name);
  let changed = false;
  if (trimmed && !doc.settings.resorts.includes(trimmed)) {
    doc.settings.resorts = [...doc.settings.resorts, trimmed].sort();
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
  doc.settings.resorts = [...new Set(doc.settings.resorts.map((r) => (r === oldName ? trimmed : r)))].sort();
  for (const s of doc.sessions) {
    if (s.resort === oldName) s.resort = trimmed;
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.resorts;
}

export async function removeResortOption(name: string): Promise<string[]> {
  const doc = await loadDb();
  doc.settings.resorts = doc.settings.resorts.filter((r) => r !== name);
  for (const s of doc.sessions) {
    if (s.resort === name) s.resort = "";
  }
  await saveDb(doc, { markDirty: true });
  return doc.settings.resorts;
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
  await getPlatform().storage.writeRaw(JSON.stringify(cache));
  emitChanged();
}
