import { formatDate, normalizeResortName, parseGPX } from "@skinalyzer/core";
import type { HeatmapTrackInput } from "@skinalyzer/ui";
import { analyzeWithSettings } from "./analyze";
import { readTrack } from "./trackStore";
import type { Settings, SkiSessionRecord } from "./model";

const trackCache = new Map<string, HeatmapTrackInput>();

function cacheKey(id: string, filterResort?: string): string {
  const norm = filterResort ? normalizeResortName(filterResort) : "";
  return norm ? `${id}|${norm}` : id;
}

export function getCachedHeatmapTrack(id: string, filterResort?: string): HeatmapTrackInput | undefined {
  return trackCache.get(cacheKey(id, filterResort));
}

function indexInRanges(idx: number, ranges: readonly [number, number][]): boolean {
  for (let r = 0; r < ranges.length; r++) {
    if (idx >= ranges[r][0] && idx <= ranges[r][1]) return true;
  }
  return false;
}

/**
 * Load and cache HeatmapTrackInput coordinates for a list of GPX sessions.
 * When `filterResort` is provided on a multi-resort split day with v6 `fixRanges`,
 * only GPS points inside that resort's boundary are included.
 * Calls `onUpdate` as batches finish so large resorts render progressively.
 */
export async function loadHeatmapTracks(
  records: SkiSessionRecord[],
  settings: Settings,
  onUpdate?: (loaded: HeatmapTrackInput[], done: number, total: number) => void,
  signal?: { cancelled: boolean },
  filterResort?: string,
): Promise<HeatmapTrackInput[]> {
  const normFilter = filterResort ? normalizeResortName(filterResort) : "";
  const results: HeatmapTrackInput[] = [];
  const toLoad: SkiSessionRecord[] = [];
  for (const r of records) {
    const cached = trackCache.get(cacheKey(r.id, normFilter));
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
      const breakdown = rec.trailAnalysis?.resortBreakdown;
      const share =
        normFilter && breakdown && breakdown.length >= 2
          ? breakdown.find((b) => normalizeResortName(b.resort) === normFilter)
          : undefined;
      const ranges = share?.fixRanges && share.fixRanges.length > 0 ? share.fixRanges : null;
      const allPoints: [number, number][] = [];
      const downhillPoints: [number, number][] = [];
      for (let k = 0; k < analysed.fixes.length; k++) {
        if (ranges && !indexInRanges(k, ranges)) continue;
        const pt: [number, number] = [analysed.fixes[k].lat, analysed.fixes[k].lon];
        allPoints.push(pt);
        if (analysed.fixPhase[k] === "run") downhillPoints.push(pt);
      }
      const entry: HeatmapTrackInput = {
        id: rec.id,
        label: `${formatDate(rec.startTime, rec.tzOffsetMinutes ?? 0, settings.dateFormat)} ${normFilter || rec.resort || ""}`.trim(),
        resort: normFilter || rec.resort,
        allPoints,
        downhillPoints,
      };
      trackCache.set(cacheKey(rec.id, normFilter), entry);
      if (allPoints.length > 0) results.push(entry);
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
