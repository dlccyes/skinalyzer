import { analyzeTrack, type ParsedTrack, type SkiSession } from "@skinalyzer/core";
import { getSettings } from "./db";
import { analyzeOptions, type Settings } from "./model";

export async function analyzeWithSettings(
  parsed: ParsedTrack,
  settings?: Settings,
): Promise<SkiSession> {
  const cfg = settings ?? (await getSettings());
  return analyzeTrack(parsed, analyzeOptions(cfg));
}
