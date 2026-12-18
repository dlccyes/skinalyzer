import { loadDb, saveDb } from "./db";
import { stripDemoSessionsFromDoc } from "./demo";
import { readTrack, saveTrack } from "./trackStore";
import { getPlatform } from "../platform";
import { ANALYSIS_VERSION, migrateLegacySettings, type Settings, type SkiSessionRecord } from "./model";

export interface BackupBundle {
  format: "skinalyzer-backup";
  version: 1;
  exportedAt: number;
  app: { name: "Skinalyzer"; analysisVersion: number };
  settings: Settings;
  sessions: Array<SkiSessionRecord & { track: { ext: string; text: string } }>;
}

export async function createBackupJson(
  onProgress?: (done: number, total: number) => void,
): Promise<string> {
  const doc = await loadDb();
  const realSessions = doc.sessions.filter((s) => !s.isDemo);
  const sessions: Array<SkiSessionRecord & { track: { ext: string; text: string } }> = [];
  for (let i = 0; i < realSessions.length; i++) {
    const rec = realSessions[i];
    const ext = rec.trackRef.split(".").pop() ?? "gpx";
    let text = "";
    if (!rec.manual && rec.trackRef) {
      try { text = await readTrack(rec.trackRef); } catch { /* skip */ }
    }
    sessions.push({ ...rec, track: { ext, text } });
    onProgress?.(i + 1, realSessions.length);
  }

  const bundle: BackupBundle = {
    format: "skinalyzer-backup",
    version: 1,
    exportedAt: Date.now(),
    app: { name: "Skinalyzer", analysisVersion: ANALYSIS_VERSION },
    settings: doc.settings,
    sessions,
  };

  return JSON.stringify(bundle);
}

export async function exportBackup(): Promise<void> {
  const json = await createBackupJson();
  const date = new Date();
  const tag = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
  await getPlatform().saveBackupFile(`skinalyzer-backup-${tag}.json`, json);
}

export async function importBackup(
  json: string,
  mode: "merge" | "replace",
  onProgress?: (done: number, total: number) => void,
): Promise<{ imported: number; skipped: number }> {
  const bundle = JSON.parse(json) as BackupBundle;
  if (bundle.format !== "skinalyzer-backup") {
    throw new Error("Not a Skinalyzer backup file");
  }

  const doc = await loadDb();
  const prevGithub = doc.settings.github;
  const prevLastModifiedAt = doc.settings.lastModifiedAt;

  if (mode === "replace") {
    doc.sessions = [];
  } else if (bundle.sessions.length > 0) {
    await stripDemoSessionsFromDoc(doc);
  }
  doc.settings.demoSeeded = true;

  const existingIds = new Set(doc.sessions.map((s) => s.id));
  let imported = 0;
  let skipped = 0;
  const total = bundle.sessions.length;

  for (let i = 0; i < total; i++) {
    const { track, ...rec } = bundle.sessions[i];
    if (mode === "merge" && existingIds.has(rec.id)) {
      skipped++;
      onProgress?.(i + 1, total);
      continue;
    }
    if (rec.manual) {
      doc.sessions.push({ ...rec, trackRef: "" });
    } else {
      const trackRef = await saveTrack(rec.id, track.ext || "gpx", track.text);
      doc.sessions.push({ ...rec, trackRef });
    }
    existingIds.add(rec.id);
    imported++;
    onProgress?.(i + 1, total);
  }

  if (bundle.settings) {
    const merged: Settings = {
      ...doc.settings,
      ...bundle.settings,
      github: prevGithub ?? bundle.settings.github,
      lastModifiedAt: prevLastModifiedAt,
    };
    doc.settings = migrateLegacySettings(merged, bundle.app?.analysisVersion ?? 0);
  }

  await saveDb(doc, { markDirty: imported > 0 });

  return { imported, skipped };
}
