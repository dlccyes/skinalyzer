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

/** Bounding box as [minLat, minLon, maxLat, maxLon]. */
export type GeoBbox = [number, number, number, number];

export interface ResortTrailMap {
  bbox: GeoBbox;
  fetchedAt: number;
  trails: OsmTrailWay[];
  lifts: OsmLiftWay[];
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
}

export interface RunTrailMatch {
  runIndex: number;
  /** Primary trail name (longest moving time on a named trail, or "Off-piste"). */
  primaryName: string;
  primaryDifficulty: TrailDifficulty;
  /** Ordered sequence of significant trails visited during this run. */
  trails: MatchedTrailSegment[];
}

export interface LiftTrailMatch {
  liftIndex: number;
  name: string;
  aerialway: string;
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

export const TRAIL_ANALYSIS_VERSION = 2;

export interface NamedTrailStat {
  name: string;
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
  aerialway: string;
  rides: number;
  timeSec: number;
  verticalGainM: number;
}

export interface SessionTrailAnalysis {
  /** Schema version for persisted trail analyses (2 adds per-trail maxSpeed, maxPitchDeg, days). */
  version?: number;
  runs: Record<number, RunTrailMatch>;
  lifts: Record<number, LiftTrailMatch>;
  /** Time-weighted difficulty breakdown (never naive trail-instance counts). */
  difficultyBreakdown: DifficultyBreakdownItem[];
  topTrails: NamedTrailStat[];
  topLifts: NamedLiftStat[];
  totalMatchedTimeSec: number;
  totalSkiMovingTimeSec: number;
}
