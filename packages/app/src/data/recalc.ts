import { ANALYSIS_VERSION, buildSessionRecord, matchSessionToTrailMap, normalizeResortName, parseGPX } from "@skinalyzer/core";
import { getSettings, listSessions, updateSession } from "./db";
import { analyzeWithSettings } from "./analyze";
import { readTrack } from "./trackStore";
import { loadCachedTrailMapForSession } from "./trailMap";

export interface RecalcResult {
  updated: number;
  failed: number;
}

export async function recalcAll(
  onProgress?: (done: number, total: number) => void,
  opts?: { onlyStale?: boolean },
): Promise<RecalcResult> {
  const sessions = listSessions();
  const settings = await getSettings();
  let updated = 0;
  let failed = 0;

  for (let i = 0; i < sessions.length; i++) {
    const rec = sessions[i];
    if (rec.manual || (opts?.onlyStale && rec.analysisVersion >= ANALYSIS_VERSION)) {
      onProgress?.(i + 1, sessions.length);
      continue;
    }
    try {
      const text = await readTrack(rec.trackRef);
      const parsed = parseGPX(text, rec.fileName ?? "session.gpx");
      const analysed = await analyzeWithSettings(parsed, settings);
      // Recompute trail analysis immediately if this resort's trail map is already cached locally
      const cachedMap = await loadCachedTrailMapForSession(analysed);
      const trailAnalysis =
        cachedMap && (cachedMap.trails.length > 0 || cachedMap.lifts.length > 0)
          ? matchSessionToTrailMap(analysed, cachedMap)
          : rec.trailAnalysis;
      const recomputed = buildSessionRecord(parsed, analysed, {
        id: rec.id,
        trackRef: rec.trackRef,
        importedAt: rec.importedAt,
        resort: rec.resort ? normalizeResortName(rec.resort) : undefined,
        resortSplits: rec.resortSplits,
        season: rec.season,
        activity: rec.activity,
        gear: rec.gear,
        boots: rec.boots,
        weather: rec.weather,
        snow: rec.snow,
        weatherMeta: rec.weatherMeta,
        note: rec.note,
        trailAnalysis,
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
