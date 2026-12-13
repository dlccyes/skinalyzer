import { loadDb, saveDb } from "./db";
import { readTrack, saveTrack } from "./trackStore";
import { getPlatform } from "../platform";
import { ANALYSIS_VERSION, type Settings, type SkiSessionRecord } from "./model";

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
  const sessions: Array<SkiSessionRecord & { track: { ext: string; text: string } }> = [];
  for (let i = 0; i < doc.sessions.length; i++) {
    const rec = doc.sessions[i];
    const ext = rec.trackRef.split(".").pop() ?? "gpx";
    let text = "";
    if (!rec.manual && rec.trackRef) {
      try { text = await readTrack(rec.trackRef); } catch { /* skip */ }
    }
    sessions.push({ ...rec, track: { ext, text } });
    onProgress?.(i + 1, doc.sessions.length);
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
  opts?: { fromDrive?: boolean },
): Promise<{ imported: number; skipped: number }> {
  const bundle = JSON.parse(json) as BackupBundle;
  if (bundle.format !== "skinalyzer-backup") {
    throw new Error("Not a Skinalyzer backup file");
  }

  const doc = await loadDb();
  const prevDrive = doc.settings.drive;
  const prevGithub = doc.settings.github;
  const prevLastBackupAt = doc.settings.lastBackupAt;
  const prevLastModifiedAt = doc.settings.lastModifiedAt;

  if (mode === "replace") {
    doc.sessions = [];
  }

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
    doc.settings = {
      ...doc.settings,
      ...bundle.settings,
      // Always keep local Drive and GitHub connection state intact when importing a backup.
      drive: prevDrive ?? bundle.settings.drive,
      github: prevGithub ?? bundle.settings.github,
      lastBackupAt: prevLastBackupAt,
      lastModifiedAt: prevLastModifiedAt,
    };
  }

  if (opts?.fromDrive) {
    if (mode === "replace") {
      const now = Date.now();
      doc.settings.lastBackupAt = now;
      doc.settings.lastModifiedAt = now;
    }
    await saveDb(doc, { markDirty: false });
  } else {
    await saveDb(doc, { markDirty: imported > 0 });
  }

  return { imported, skipped };
}
