import { formatDate, parseGPX } from "@skinalyzer/core";
import type { HeatmapTrackInput } from "@skinalyzer/ui";
import { analyzeWithSettings } from "./analyze";
import { readTrack } from "./trackStore";
import type { Settings, SkiSessionRecord } from "./model";

const trackCache = new Map<string, HeatmapTrackInput>();

export function getCachedHeatmapTrack(id: string): HeatmapTrackInput | undefined {
  return trackCache.get(id);
}

/**
 * Load and cache HeatmapTrackInput coordinates for a list of GPX sessions.
 * Calls `onUpdate` as batches finish so large resorts render progressively.
 */
export async function loadHeatmapTracks(
  records: SkiSessionRecord[],
  settings: Settings,
  onUpdate?: (loaded: HeatmapTrackInput[], done: number, total: number) => void,
  signal?: { cancelled: boolean },
): Promise<HeatmapTrackInput[]> {
  const results: HeatmapTrackInput[] = [];
  const toLoad: SkiSessionRecord[] = [];
  for (const r of records) {
    const cached = trackCache.get(r.id);
    if (cached) results.push(cached);
    else if (!r.manual && r.trackRef) toLoad.push(r);
  }

  const total = records.length;
  if (toLoad.length === 0) {
    onUpdate?.(results, total, total);
    return results;
  }

  let done = results.length;
  if (done > 0) onUpdate?.([...results], done, total);

  for (let i = 0; i < toLoad.length; i++) {
    if (signal?.cancelled) return results;
    const rec = toLoad[i];
    try {
      const text = await readTrack(rec.trackRef);
      if (signal?.cancelled) return results;
      const parsed = parseGPX(text, rec.fileName ?? "session.gpx");
      const analysed = await analyzeWithSettings(parsed, settings);
      const allPoints: [number, number][] = [];
      const downhillPoints: [number, number][] = [];
      for (let k = 0; k < analysed.fixes.length; k++) {
        const pt: [number, number] = [analysed.fixes[k].lat, analysed.fixes[k].lon];
        allPoints.push(pt);
        if (analysed.fixPhase[k] === "run") downhillPoints.push(pt);
      }
      const entry: HeatmapTrackInput = {
        id: rec.id,
        label: `${formatDate(rec.startTime, rec.tzOffsetMinutes ?? 0, settings.dateFormat)} ${rec.resort ?? ""}`.trim(),
        resort: rec.resort,
        allPoints,
        downhillPoints,
      };
      trackCache.set(rec.id, entry);
      results.push(entry);
    } catch {
      // skip unreadable track
    }
    done++;
    // Emit immediately for first track, then every 3 tracks and at the end
    if (i === 0 || (i + 1) % 3 === 0 || i === toLoad.length - 1) {
      if (!signal?.cancelled) onUpdate?.([...results], done, total);
    }
  }

  return results;
}
