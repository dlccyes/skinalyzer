import type { ActivityType, Fix, ParsedTrack, SkiMeta } from "../types";
import { deriveSeason, detectResort } from "../resorts";

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function parseTzOffsetMinutes(iso: string): { offset: number; explicit: boolean } | null {
  const trimmed = iso.trim();
  if (trimmed.endsWith("Z") || trimmed.endsWith("z")) {
    return { offset: 0, explicit: false };
  }
  const m = trimmed.match(/([+-])(\d{2}):?(\d{2})$/);
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const mins = parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
  return { offset: sign * mins, explicit: true };
}

function normalizeCreator(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  if (/^ski tracks/i.test(s)) return "Ski Tracks";
  if (/^slopes/i.test(s)) return "Slopes";
  if (/garmin/i.test(s)) return "Garmin";
  if (/strava/i.test(s)) return "Strava";
  return s;
}

function detectActivity(trackName?: string, fileName?: string): ActivityType {
  const combined = `${trackName ?? ""} ${fileName ?? ""}`.toLowerCase();
  if (/(?:^|[\s_\-.])(sb|snowboard|board)(?:$|[\s_\-.])/.test(combined)) return "snowboard";
  if (/(?:^|[\s_\-.])(bc|backcountry|touring|skimo|skin)(?:$|[\s_\-.])/.test(combined)) return "backcountry";
  return "ski";
}

function parseTrkptsFromChunk(chunk: string): {
  fixes: Fix[];
  tzOffsetMinutes?: number;
  tzEstimated?: boolean;
} {
  const fixes: Fix[] = [];
  let tzOffsetMinutes: number | undefined;
  let tzExplicit = false;

  // Match <trkpt ...>...</trkpt> (or self-closing) cleanly in both Node and browser.
  const ptRe = /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt>/gi;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = ptRe.exec(chunk)) !== null) {
    const attrs = m[1];
    const body = m[2];
    const latM = attrs.match(/\blat="([^"]+)"/i) ?? attrs.match(/\blat='([^']+)'/i);
    const lonM = attrs.match(/\blon="([^"]+)"/i) ?? attrs.match(/\blon='([^']+)'/i);
    if (!latM || !lonM) continue;

    const lat = parseFloat(latM[1]);
    const lon = parseFloat(lonM[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

    const eleM = body.match(/<ele>\s*([^<\s]+)\s*<\/ele>/i);
    const timeM = body.match(/<time>\s*([^<\s]+)\s*<\/time>/i);
    const speedM = body.match(/<(?:[a-z0-9_-]+:)?speed>\s*([^<\s]+)\s*<\/(?:[a-z0-9_-]+:)?speed>/i);
    const courseM = body.match(/<(?:[a-z0-9_-]+:)?course>\s*([^<\s]+)\s*<\/(?:[a-z0-9_-]+:)?course>/i);
    const accHM = body.match(/<(?:[a-z0-9_-]+:)?accuracy_horizontal>\s*([^<\s]+)\s*<\/(?:[a-z0-9_-]+:)?accuracy_horizontal>/i);

    const alt = eleM ? parseFloat(eleM[1]) : NaN;
    const rawTime = timeM?.[1];
    const time = rawTime ? Date.parse(rawTime) : NaN;

    if (rawTime && !tzExplicit) {
      const tz = parseTzOffsetMinutes(rawTime);
      if (tz && tz.explicit) {
        tzOffsetMinutes = tz.offset;
        tzExplicit = true;
      }
    }

    const speed = speedM ? parseFloat(speedM[1]) : undefined;
    const course = courseM ? parseFloat(courseM[1]) : undefined;
    const accuracyH = accHM ? parseFloat(accHM[1]) : undefined;

    fixes.push({
      time: Number.isFinite(time) ? time : idx * 1000,
      lat,
      lon,
      alt: Number.isFinite(alt) ? alt : 0,
      speed: speed != null && Number.isFinite(speed) && speed >= 0 ? speed : undefined,
      course: course != null && Number.isFinite(course) ? course : undefined,
      accuracyH: accuracyH != null && Number.isFinite(accuracyH) ? accuracyH : undefined,
    });
    idx++;
  }

  let tzEstimated = false;
  if (!tzExplicit && fixes.length > 0) {
    // Estimate local solar timezone from longitude so UTC-only exports (e.g. gpx.studio)
    // still show the right local ski-day date and clock times.
    tzOffsetMinutes = Math.round(fixes[0].lon / 15) * 60;
    tzEstimated = true;
  }

  return { fixes, tzOffsetMinutes, tzEstimated };
}

/**
 * Parse a GPX 1.1 file into one or more tracks.
 * - Standard per-day Slopes & Ski Tracks GPX files return a 1-element array.
 * - Multi-day Ski Tracks exports (multiple `<trk>` elements) return one ParsedTrack per `<trk>`.
 */
export function parseGPXTracks(text: string, fileName?: string): ParsedTrack[] {
  if (!/<gpx\b/i.test(text)) {
    throw new Error("Invalid GPX: missing <gpx> root element.");
  }

  const creatorRaw = text.match(/<gpx\b[^>]*\bcreator="([^"]+)"/i)?.[1]
    ?? text.match(/<gpx\b[^>]*\bcreator='([^']+)'/i)?.[1];
  const creator = normalizeCreator(creatorRaw ? decodeXmlEntities(creatorRaw) : undefined);

  const trkBlocks: string[] = [];
  const trkRe = /<trk\b[^>]*>([\s\S]*?)<\/trk>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = trkRe.exec(text)) !== null) {
    trkBlocks.push(tm[1]);
  }

  const chunks = trkBlocks.length > 0 ? trkBlocks : [text];
  const tracks: ParsedTrack[] = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const nameM = chunk.match(/<name>([\s\S]*?)<\/name>/i);
    const trackName = nameM ? decodeXmlEntities(nameM[1].trim()) : undefined;

    const { fixes, tzOffsetMinutes, tzEstimated } = parseTrkptsFromChunk(chunk);
    if (fixes.length < 2) continue;

    // Sort by timestamp only if out of order (keeps original order on ties)
    let outOfOrder = false;
    for (let k = 1; k < fixes.length; k++) {
      if (fixes[k].time < fixes[k - 1].time) { outOfOrder = true; break; }
    }
    if (outOfOrder) fixes.sort((a, b) => a.time - b.time);

    // Use a middle-ish fix for resort coordinate matching (avoids parking-lot/drive start bias)
    const sampleFix = fixes[Math.floor(fixes.length / 3)];
    const resort = detectResort(sampleFix.lat, sampleFix.lon, trackName, fileName);
    const activity = detectActivity(trackName, fileName);
    const season = deriveSeason(fixes[0].time, tzOffsetMinutes ?? 0);

    const perTrackFileName = chunks.length > 1
      ? `${(trackName || `track-${i + 1}`).replace(/[\\/:*?"<>|]+/g, "_")}.gpx`
      : fileName;

    const meta: SkiMeta = {
      source: "gpx",
      fileName: perTrackFileName,
      trackName,
      resort,
      creator,
      activity,
      season,
      tzOffsetMinutes,
      tzEstimated,
    };

    tracks.push({ meta, fixes });
  }

  if (tracks.length === 0) {
    throw new Error("No valid <trkpt> track points found in the GPX file.");
  }

  return tracks;
}

/** Parse a single-track GPX file (returns the first track). */
export function parseGPX(text: string, fileName?: string): ParsedTrack {
  return parseGPXTracks(text, fileName)[0];
}

/**
 * Serialize a single ParsedTrack back into compact GPX 1.1 text.
 * Used when splitting a multi-track GPX into individual stored days.
 */
export function serializeTrackGPX(track: ParsedTrack): string {
  const tz = track.meta.tzOffsetMinutes;
  const formatIso = (ms: number): string => {
    if (tz == null || track.meta.tzEstimated) {
      return new Date(ms).toISOString();
    }
    const d = new Date(ms + tz * 60_000);
    const pad = (n: number, len = 2) => String(n).padStart(len, "0");
    const sign = tz >= 0 ? "+" : "-";
    const abs = Math.abs(tz);
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
      `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}` +
      `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
  };

  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<gpx version="1.1" creator="${escapeXml(track.meta.creator ?? "Skinalyzer")}" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">`,
    "  <trk>",
    `    <name>${escapeXml(track.meta.trackName ?? track.meta.fileName ?? "Ski Session")}</name>`,
    "    <trkseg>",
  ];

  for (const f of track.fixes) {
    const ext = f.speed != null || f.course != null
      ? `<extensions><gpxtpx:TrackPointExtension>${
          f.speed != null ? `<gpxtpx:speed>${f.speed.toFixed(3)}</gpxtpx:speed>` : ""
        }${
          f.course != null ? `<gpxtpx:course>${f.course.toFixed(1)}</gpxtpx:course>` : ""
        }</gpxtpx:TrackPointExtension></extensions>`
      : "";
    lines.push(
      `      <trkpt lat="${f.lat.toFixed(7)}" lon="${f.lon.toFixed(7)}"><ele>${f.alt.toFixed(2)}</ele><time>${formatIso(f.time)}</time>${ext}</trkpt>`,
    );
  }

  lines.push("    </trkseg>", "  </trk>", "</gpx>");
  return lines.join("\n");
}
