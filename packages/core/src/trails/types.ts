export type TrailDifficulty = "easy" | "intermediate" | "advanced" | "expert" | "unmapped";

export interface OsmTrailWay {
  id: number;
  name: string;
  difficulty: TrailDifficulty;
  /** Polyline vertices as [lat, lon] pairs. */
  coords: [number, number][];
}

export interface OsmLiftWay {
  id: number;
  name: string;
  aerialway: string;
  /** Polyline vertices as [lat, lon] pairs. */
  coords: [number, number][];
}

export interface OsmResortArea {
  id: number;
  name: string;
  /** Closed outer polygon rings as [lat, lon] pairs. */
  rings: [number, number][][];
}

/** Bounding box as [minLat, minLon, maxLat, maxLon]. */
export type GeoBbox = [number, number, number, number];

export interface ResortTrailMap {
  bbox: GeoBbox;
  fetchedAt: number;
  trails: OsmTrailWay[];
  lifts: OsmLiftWay[];
  /** OSM landuse=winter_sports resort boundary polygons inside the bbox. */
  resorts?: OsmResortArea[];
}

export interface MatchedTrailSegment {
  name: string;
  difficulty: TrailDifficulty;
  /** Moving skiing time spent on this trail (seconds). */
  timeSec: number;
  /** 3D slope distance skied on this trail (meters). */
  distanceM: number;
  /** Vertical drop on this trail (meters). */
  verticalDropM: number;
  /** Peak speed recorded while skiing this trail segment (m/s). */
  maxSpeed?: number;
  /** Steepest slope pitch recorded while skiing this trail segment (degrees). */
  maxPitchDeg?: number;
  /** Epoch ms of first fix recorded on this trail segment. */
  startTime?: number;
  /** Contiguous [startIdx, endIdx] fix index ranges in session.fixes for this trail segment. */
  fixRanges?: [number, number][];
  /** Official resort name when a session spans multiple OSM resort boundaries. */
  resort?: string;
}

export interface RunTrailMatch {
  runIndex: number;
  /** Primary trail name (longest moving time on a named trail, or "Off-piste"). */
  primaryName: string;
  primaryDifficulty: TrailDifficulty;
  /** Ordered sequence of significant trails visited during this run. */
  trails: MatchedTrailSegment[];
  /** Majority resort name for this run on multi-resort sessions. */
  resort?: string;
}

export interface LiftTrailMatch {
  liftIndex: number;
  name: string;
  aerialway: string;
  /** Majority resort name for this lift ride on multi-resort sessions. */
  resort?: string;
}

export interface DifficultyBreakdownItem {
  difficulty: TrailDifficulty;
  /** Total moving skiing time on this difficulty (seconds). */
  timeSec: number;
  /** Share of total moving skiing time (0..1). */
  fraction: number;
  distanceM: number;
  verticalDropM: number;
}

export const TRAIL_ANALYSIS_VERSION = 6;

export interface ResortShare {
  /** Normalized official resort name (e.g. "Snowbird", "Alta"). */
  resort: string;
  /** Share of session time inside this resort (0..1, sums to 1 across entries). */
  fraction: number;
  /** Elapsed duration attributed to this resort (seconds). */
  durationSec: number;
  /** Active skiing time attributed to this resort (seconds). */
  skiTimeSec: number;
  /** Lift time attributed to this resort (seconds). */
  liftTimeSec: number;
  /** Vertical drop skied in this resort (meters). */
  verticalDropM: number;
  /** Ski distance in this resort (meters). */
  skiDistanceM: number;
  /** Number of runs whose majority fixes fall in this resort. */
  runs: number;
  /** Number of lifts whose majority fixes fall in this resort. */
  lifts: number;
  /** Difficulty breakdown restricted to skiing inside this resort (v6+). */
  difficultyBreakdown?: DifficultyBreakdownItem[];
  /** Contiguous [startIdx, endIdx] fix index ranges attributed to this resort (v6+). */
  fixRanges?: [number, number][];
}

export interface NamedTrailStat {
  name: string;
  /** Unqualified trail name when `name` includes a resort suffix for disambiguation. */
  baseName?: string;
  /** Official resort name when aggregated across resorts. */
  resort?: string;
  difficulty: TrailDifficulty;
  /** Total moving skiing time on this trail across the session(s) (seconds). */
  timeSec: number;
  /** Distinct runs that visited this trail. */
  visits: number;
  /** Distinct ski days that visited this trail. */
  days?: number;
  distanceM: number;
  verticalDropM: number;
  /** Peak speed recorded while skiing this trail (m/s). */
  maxSpeed?: number;
  /** Steepest slope pitch recorded while skiing this trail (degrees). */
  maxPitchDeg?: number;
  /** Epoch ms of most recent visit to this trail. */
  lastSkied?: number;
}

export interface NamedLiftStat {
  name: string;
  /** Official resort name when a session spans multiple OSM resort boundaries. */
  resort?: string;
  aerialway: string;
  rides: number;
  timeSec: number;
  verticalGainM: number;
}

export interface SessionTrailAnalysis {
  /** Version 2 added per-trail speed/pitch/days; v3 removed 60° cap; v4 added per-segment fixRanges; v5 added OSM resortBreakdown. */
  version?: number;
  runs: Record<number, RunTrailMatch>;
  lifts: Record<number, LiftTrailMatch>;
  /** Time-weighted difficulty breakdown (never naive trail-instance counts). */
  difficultyBreakdown: DifficultyBreakdownItem[];
  topTrails: NamedTrailStat[];
  topLifts: NamedLiftStat[];
  totalMatchedTimeSec: number;
  totalSkiMovingTimeSec: number;
  /** Present only when the track spans 2+ distinct OSM ski resort boundaries (e.g. Alta + Snowbird). */
  resortBreakdown?: ResortShare[];
}
