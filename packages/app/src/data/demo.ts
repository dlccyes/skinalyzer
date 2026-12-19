import { buildSessionRecord, parseGPXTracks, serializeTrackGPX } from "@skinalyzer/core";
import { loadDb, saveDb } from "./db";
import { deleteTrack, saveTrack } from "./trackStore";
import { analyzeWithSettings } from "./analyze";
import { generateId } from "./id";
import { getPlatform } from "../platform";
import type { DbDocument } from "./model";

let seedingPromise: Promise<boolean> | null = null;
const DEMO_VERSION = 2;

/** Remove any demo sessions (and their track blobs) from an in-memory DbDocument. */
export async function stripDemoSessionsFromDoc(doc: DbDocument): Promise<boolean> {
  const demos = doc.sessions.filter((s) => s.isDemo);
  if (demos.length === 0) return false;
  for (const rec of demos) {
    if (!rec.manual && rec.trackRef) {
      await deleteTrack(rec.trackRef).catch(() => undefined);
    }
  }
  doc.sessions = doc.sessions.filter((s) => !s.isDemo);
  return true;
}

/** Remove any demo sessions from persisted storage without marking dirty for GitHub backup. */
export async function clearDemoSessions(): Promise<boolean> {
  const doc = await loadDb();
  const removed = await stripDemoSessionsFromDoc(doc);
  if (!removed) return false;
  doc.settings.demoSeeded = true;
  await saveDb(doc, { markDirty: false });
  return true;
}

async function importDemoIntoDb(): Promise<string | null> {
  const loader = getPlatform().loadSampleTrack;
  if (!loader) return null;

  const file = await loader();
  const parsedTracks = parseGPXTracks(file.text, file.name);
  const parsed = parsedTracks[0];
  if (!parsed) return null;

  const doc = await loadDb();
  const id = generateId();
  const session = await analyzeWithSettings(parsed, doc.settings);
  const storedText = parsedTracks.length > 1 ? serializeTrackGPX(parsed) : file.text;
  const trackRef = await saveTrack(id, "gpx", storedText);
  const rec = buildSessionRecord(parsed, session, { id, trackRef });
  if (!rec.resort) rec.resort = "Les Trois Vallées";
  rec.isDemo = true;

  await stripDemoSessionsFromDoc(doc);
  doc.sessions.push(rec);
  if (rec.resort && !doc.settings.resorts.includes(rec.resort)) {
    doc.settings.resorts = [...doc.settings.resorts, rec.resort].sort();
  }
  doc.settings.demoSeeded = true;
  doc.settings.demoVersion = DEMO_VERSION;
  await saveDb(doc, { markDirty: false });
  return id;
}

/**
 * Auto-seed the bundled representative ski day on first launch when there is no
 * local data and GitHub sync is not connected. Safe to call concurrently.
 */
export function ensureDemoSeeded(): Promise<boolean> {
  if (seedingPromise) return seedingPromise;
  seedingPromise = (async () => {
    try {
      const doc = await loadDb();
      if (doc.settings.github?.connected) return false;
      const onlyStaleDemo =
        doc.sessions.length > 0 &&
        doc.sessions.every((s) => s.isDemo) &&
        doc.settings.demoVersion !== DEMO_VERSION;
      const needsFreshSeed = doc.sessions.length === 0 && !doc.settings.demoSeeded;
      if (!onlyStaleDemo && !needsFreshSeed) return false;
      if (!getPlatform().loadSampleTrack) return false;
      const id = await importDemoIntoDb();
      return id !== null;
    } catch {
      return false;
    }
  })().finally(() => {
    seedingPromise = null;
  });
  return seedingPromise;
}

/** Explicitly load the bundled demo ski day (e.g. from the empty-state button). */
export async function loadDemoSession(): Promise<string | null> {
  return importDemoIntoDb();
}
