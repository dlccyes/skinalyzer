import {
  deriveSeason,
  detectTrackResort,
  formatDate,
  serializeTrackGPX,
  type ActivityType,
  type Fix,
  type ParsedTrack,
} from "@skinalyzer/core";
import { commitDuplicate, importRawTrackFiles } from "./importSession";
import { updateSession } from "./db";

export interface LiveTrackMetaInput {
  activity: ActivityType;
  gear?: string;
  boots?: string;
  tzOffsetMinutes?: number;
}

export function buildLiveParsedTrack(fixes: Fix[], opts: LiveTrackMetaInput): ParsedTrack {
  const tzOffsetMinutes = opts.tzOffsetMinutes ?? -new Date().getTimezoneOffset();
  const resort = detectTrackResort(fixes);
  const startMs = fixes[0]?.time ?? Date.now();
  const dateLabel = formatDate(startMs, tzOffsetMinutes, "ymd");
  const trackName = resort ? `${dateLabel} - ${resort}` : `${dateLabel} - Live Ski`;
  const safeName = trackName.replace(/[\\/:*?"<>|]+/g, "_");
  const fileName = `${safeName}.gpx`;

  return {
    meta: {
      source: "gpx",
      fileName,
      trackName,
      resort,
      creator: "Skinalyzer",
      activity: opts.activity,
      gear: opts.gear?.trim() || undefined,
      boots: opts.boots?.trim() || undefined,
      season: deriveSeason(startMs, tzOffsetMinutes),
      tzOffsetMinutes,
      tzEstimated: false,
    },
    fixes,
  };
}

export interface FinalizeLiveResult {
  sessionId: string;
  fileName: string;
  gpxText: string;
}

/**
 * Generate GPX 1.1 from live-recorded fixes and import it directly into the Skinalyzer database.
 */
export async function finalizeAndImportLiveTrack(
  fixes: Fix[],
  opts: LiveTrackMetaInput,
): Promise<FinalizeLiveResult> {
  if (fixes.length < 2) {
    throw new Error("Need at least 2 GPS points to save a ski session.");
  }

  const parsed = buildLiveParsedTrack(fixes, opts);
  const gpxText = serializeTrackGPX(parsed);
  const fileName = parsed.meta.fileName ?? "live-session.gpx";

  const results = await importRawTrackFiles([{ name: fileName, text: gpxText }]);
  const first = results[0];
  if (!first) {
    throw new Error("Failed to import generated GPX track.");
  }
  if (first.error) {
    throw new Error(first.error);
  }

  let sessionId = first.id;
  if (first.duplicate) {
    sessionId = await commitDuplicate(first.duplicate, "keep");
  }

  const cleanGear = opts.gear?.trim() || undefined;
  const cleanBoots = opts.boots?.trim() || undefined;
  await updateSession(sessionId, {
    activity: opts.activity,
    ...(cleanGear ? { gear: cleanGear } : {}),
    ...(cleanBoots ? { boots: cleanBoots } : {}),
  });

  return { sessionId, fileName, gpxText };
}
