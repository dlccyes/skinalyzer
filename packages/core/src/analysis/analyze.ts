import type { AnalyzeOptions, ParsedTrack, SkiSession } from "../types";
import { computeDerived } from "./derive";
import { detectPhases } from "./phases";
import { computeStats } from "./stats";

export function analyzeTrack(parsed: ParsedTrack, opts?: AnalyzeOptions): SkiSession {
  if (parsed.fixes.length < 2) {
    throw new Error("Track has fewer than 2 fixes — nothing to analyse.");
  }

  const speedIs3D = Boolean(parsed.meta.creator && /slopes/i.test(parsed.meta.creator));
  const derived = computeDerived(parsed.fixes, { speedIs3D });
  const { runs, lifts, hikes, stops, phases, fixPhase, range } = detectPhases(parsed.fixes, derived, opts);
  const stats = computeStats(parsed.fixes, derived, range, runs, lifts, hikes, stops);

  return {
    meta: parsed.meta,
    fixes: parsed.fixes,
    derived,
    stats,
    runs,
    lifts,
    hikes,
    stops,
    phases,
    range,
    fixPhase,
  };
}
