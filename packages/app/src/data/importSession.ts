import { buildSessionRecord, parseGPXTracks, serializeTrackGPX } from "@skinalyzer/core";
import {
  addResortOption,
  addSession,
  deleteSession,
  findSessionByStartTime,
  getSettings,
  listSessions,
  updateSession,
} from "./db";
import { deleteTrack, saveTrack } from "./trackStore";
import { getPlatform, type PickedTrackFile } from "../platform";
import { analyzeWithSettings } from "./analyze";
import { clearDemoSessions } from "./demo";
import { generateId } from "./id";
import { computeAndPersistSessionTrails } from "./trailMap";
import { fetchWeatherForSession } from "./weatherSync";
import type { SkiSessionRecord } from "./model";

export interface DuplicateInfo {
  existingId: string;
  pendingRec: SkiSessionRecord;
  trackText: string;
  trackExt: string;
}

export interface ImportResult {
  id: string;
  error?: string;
  duplicate?: DuplicateInfo;
}

export async function commitDuplicate(
  info: DuplicateInfo,
  choice: "replace" | "keep",
): Promise<string> {
  if (choice === "replace") {
    const existing = listSessions().find((s) => s.id === info.existingId);
    if (existing && !existing.manual) await deleteTrack(existing.trackRef);
    await deleteSession(info.existingId);
  }
  const trackRef = await saveTrack(info.pendingRec.id, info.trackExt, info.trackText);
  await addSession({ ...info.pendingRec, trackRef });
  if (info.pendingRec.resort) await addResortOption(info.pendingRec.resort);
  return info.pendingRec.id;
}

export async function importRawTrackFiles(
  files: PickedTrackFile[],
  onProgress?: (done: number, total: number) => void,
): Promise<ImportResult[]> {
  if (files.length > 0) {
    await clearDemoSessions();
  }
  const settings = await getSettings();
  const results: ImportResult[] = [];
  let done = 0;

  for (const file of files) {
    try {
      const parsedTracks = parseGPXTracks(file.text, file.name);
      const isMultiTrack = parsedTracks.length > 1;
      for (const parsed of parsedTracks) {
        const id = generateId();
        try {
          const session = await analyzeWithSettings(parsed, settings);
          const rec = buildSessionRecord(parsed, session, { id, trackRef: "" });
          const storedText = isMultiTrack ? serializeTrackGPX(parsed) : file.text;

          if (rec.resort) await addResortOption(rec.resort);

          const existing = findSessionByStartTime(rec.startTime);
          if (existing) {
            results.push({
              id,
              duplicate: {
                existingId: existing.id,
                pendingRec: rec,
                trackText: storedText,
                trackExt: "gpx",
              },
            });
          } else {
            const trackRef = await saveTrack(id, "gpx", storedText);
            const savedRec = { ...rec, trackRef };
            await addSession(savedRec);
            // Best-effort background trail matching and historical weather lookup
            void computeAndPersistSessionTrails(id, session, false).catch(() => {});
            void fetchWeatherForSession(savedRec)
              .then((w) => {
                if (w) return updateSession(id, { weather: w.weather, snow: w.snow, weatherMeta: w.weatherMeta });
              })
              .catch(() => {});
            results.push({ id });
          }
        } catch (err) {
          results.push({
            id,
            error: `${parsed.meta.fileName ?? file.name}: ${err instanceof Error ? err.message : "Import failed"}`,
          });
        }
      }
    } catch (err) {
      results.push({
        id: generateId(),
        error: `${file.name}: ${err instanceof Error ? err.message : "Import failed"}`,
      });
    }
    done++;
    onProgress?.(done, files.length);
  }

  return results;
}

export async function importSessions(
  onProgress?: (done: number, total: number) => void,
): Promise<ImportResult[]> {
  const files = await getPlatform().pickTrackFiles();
  if (files.length === 0) return [];
  return importRawTrackFiles(files, onProgress);
}
