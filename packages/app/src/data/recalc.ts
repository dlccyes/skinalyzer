import { buildSessionRecord, parseGPX } from "@skinalyzer/core";
import { getSettings, listSessions, updateSession } from "./db";
import { analyzeWithSettings } from "./analyze";
import { readTrack } from "./trackStore";

export interface RecalcResult {
  updated: number;
  failed: number;
}

export async function recalcAll(
  onProgress?: (done: number, total: number) => void,
): Promise<RecalcResult> {
  const sessions = listSessions();
  const settings = await getSettings();
  let updated = 0;
  let failed = 0;

  for (let i = 0; i < sessions.length; i++) {
    const rec = sessions[i];
    if (rec.manual) {
      onProgress?.(i + 1, sessions.length);
      continue;
    }
    try {
      const text = await readTrack(rec.trackRef);
      const parsed = parseGPX(text, rec.fileName ?? "session.gpx");
      const analysed = await analyzeWithSettings(parsed, settings);
      const recomputed = buildSessionRecord(parsed, analysed, {
        id: rec.id,
        trackRef: rec.trackRef,
        importedAt: rec.importedAt,
        resort: rec.resort,
        season: rec.season,
        activity: rec.activity,
        gear: rec.gear,
        note: rec.note,
      });
      await updateSession(rec.id, recomputed);
      updated++;
    } catch {
      failed++;
    }
    onProgress?.(i + 1, sessions.length);
  }

  return { updated, failed };
}
