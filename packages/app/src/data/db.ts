import { normalizeResortName } from "@skinalyzer/core";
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
      if (oldSchema < DB_SCHEMA_VERSION) {
        await saveDb(cache, { markDirty: false });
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
