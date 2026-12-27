// Core domain types shared across parsers, ski analysis, and UI.

import type { SessionWeatherMeta, SnowCondition, WeatherTag } from "./weather";

export type BuiltinActivityType = "ski" | "snowboard" | "backcountry";
export type ActivityType = BuiltinActivityType | (string & {});

export const DEFAULT_ACTIVITY_OPTIONS: string[] = ["ski", "snowboard", "backcountry"];

export function formatActivityLabel(activity: string): string {
  const s = activity.trim();
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A single GPS fix from a ski GPX track log. */
export interface Fix {
  /** Absolute time in epoch milliseconds. */
  time: number;
  lat: number;
  lon: number;
  /** Elevation in metres. */
  alt: number;
  /** Device-reported speed in m/s when present (e.g. Slopes gpxtpx:speed). */
  speed?: number;
  /** Device-reported course in degrees [0, 360) when present. */
  course?: number;
  /** Horizontal accuracy in metres when present (e.g. Slopes accuracy_horizontal). */
  accuracyH?: number;
}

/** Metadata pulled from the GPX header / track name (best-effort). */
export interface SkiMeta {
  trackName?: string;
  resort?: string;
  creator?: string;
  activity?: ActivityType;
  gear?: string;
  boots?: string;
  season?: string;
  weather?: WeatherTag[];
  snow?: SnowCondition[];
  weatherMeta?: SessionWeatherMeta;
  /** Original file name as uploaded. */
  fileName?: string;
  source: "gpx";
  /** Timezone offset in minutes for display. */
  tzOffsetMinutes?: number;
  /** True if tzOffsetMinutes was estimated from longitude rather than explicit in ISO timestamps. */
  tzEstimated?: boolean;
}

/** A parsed track before analysis. */
export interface ParsedTrack {
  meta: SkiMeta;
  fixes: Fix[];
}

/**
 * Per-fix derived quantities, index-aligned with {@link SkiSession.fixes}.
 */
export interface Derived {
  /** Seconds elapsed since the first fix. */
  t: number[];
  /** Time delta to the previous fix, in seconds (dt[0] = 0). */
  dt: number[];
  /** Spike-sanitized elevation in metres used for vertical stats & phase detection. */
  smoothAlt: number[];
  /** Cumulative 3D slope along-track distance in metres (excluding long recording gaps). */
  cumDist: number[];
  /** Smoothed 3D slope speed in m/s (sqrt(v_horiz^2 + v_vert^2), ±1 s spike-filtered). */
  speed: number[];
  /** Smoothed vertical speed in m/s (+ = ascending/lift, - = descending/skiing). */
  verticalSpeed: number[];
  /** Instantaneous downhill pitch angle in degrees (+ = downhill, - = uphill). */
  slopeDeg: number[];
  /** Course over ground in degrees [0, 360). */
  bearing: number[];
}

export type PhaseKind = "run" | "lift" | "hike" | "stop";

interface PhaseBase {
  kind: PhaseKind;
  /** 1-based ordinal within its kind. */
  index: number;
  /** Inclusive start/end indices into the fix array. */
  startIdx: number;
  endIdx: number;
  startTime: number;
  endTime: number;
  /** Total elapsed duration in seconds (endTime - startTime). */
  duration: number;
  /** Start and end elevation (smoothed) in metres. */
  startAlt: number;
  endAlt: number;
  /** Along-track horizontal distance covered in metres. */
  distance: number;
  /** Straight-line distance start->end in metres. */
  straightDistance: number;
}

export interface RunPhase extends PhaseBase {
  kind: "run";
  /** Moving time inside the run (excluding pauses/stops), in seconds. */
  movingDuration: number;
  /** Net vertical drop in metres (startAlt - endAlt, positive). */
  verticalDrop: number;
  /** Peak elevation reached during the run, in metres. */
  maxAlt: number;
  /** Lowest elevation reached during the run, in metres. */
  minAlt: number;
  /** Average speed while moving (distance / movingDuration), m/s. */
  avgSpeed: number;
  /** Best sustained (~3 s) speed during the run, m/s. */
  maxSpeed: number;
  /** Average downhill pitch angle in degrees. */
  avgPitchDeg: number;
  /** Steepest sustained (~5 s) pitch angle in degrees. */
  maxPitchDeg: number;
  /** Overall start->end bearing in degrees [0, 360). */
  bearing: number;
}

export interface LiftPhase extends PhaseBase {
  kind: "lift";
  /** Net vertical gain in metres (endAlt - startAlt, positive). */
  verticalGain: number;
  /** Average speed along the lift, m/s. */
  avgSpeed: number;
  /** Average vertical climb rate, m/s. */
  climbRate: number;
  /** Average uphill pitch angle in degrees. */
  avgPitchDeg: number;
  /** Steepest sustained (~5 s) uphill pitch angle in degrees. */
  maxPitchDeg: number;
}

export interface HikePhase extends PhaseBase {
  kind: "hike";
  /** Gain of the climb in metres, excluding adjoining traverses. */
  verticalGain: number;
  /** Average hiking/bootpacking speed, m/s. */
  avgSpeed: number;
  /** Average vertical climb rate, m/s. */
  climbRate: number;
  /** Average uphill pitch angle in degrees. */
  avgPitchDeg: number;
  /** Steepest uphill pitch angle in degrees. */
  maxPitchDeg: number;
}

export interface StopPhase extends PhaseBase {
  kind: "stop";
  /** Elevation where stopped (average), metres. */
  avgAlt: number;
}

export type Phase = RunPhase | LiftPhase | HikePhase | StopPhase;

/** Tunable detection thresholds. */
export interface AnalyzeOptions {
  /** Minimum net vertical drop (m) for a downhill segment to count as a run. Default 30. */
  minRunVertM?: number;
  /** Minimum net vertical gain (m) for an uphill segment to count as a lift. Default 30. */
  minLiftVertM?: number;
  /** Bridge consecutive downhill stretches separated by at most this many seconds (with no lift). Default 120. */
  runBridgeGapSec?: number;
  /** Bridge consecutive lift stretches separated by at most this many seconds. Default 90. */
  liftBridgeGapSec?: number;
  /** Speed (m/s) below which a fix is treated as stopped/idle. Default 1.0. */
  stopSpeedMs?: number;
  /** Minimum duration (s) to report a break/queue in the Stops table. Default 120. */
  minStopDurationSec?: number;
}

/** Whole-day summary statistics (all SI units). */
export interface SkiStats {
  start: number;
  end: number;
  /** Total elapsed session duration (active start -> active end), seconds. */
  totalDuration: number;
  /** Total moving skiing time across runs, seconds. */
  timeSkiing: number;
  /** Total time riding lifts, seconds. */
  timeOnLift: number;
  /** Total time hiking / bootpacking uphill, seconds. */
  timeHiking: number;
  /** Remaining idle/rest/queue time inside the session, seconds. */
  timeIdle: number;

  runCount: number;
  liftCount: number;
  hikeCount: number;
  stopCount: number;

  /** Sum of vertical drop across detected runs, metres. */
  totalVerticalDrop: number;
  /** Sum of vertical gain across detected lifts, metres. */
  totalVerticalGain: number;
  /** Sum of vertical gain climbed on foot/skins, metres. */
  hikeVerticalGain: number;

  /** Sum of downhill run distances, metres. */
  skiDistance: number;
  /** Sum of lift distances, metres. */
  liftDistance: number;
  /** Sum of uphill hike/bootpack distances, metres. */
  hikeDistance: number;
  /** skiDistance + liftDistance + hikeDistance, metres. */
  totalDistance: number;

  maxAlt: number;
  minAlt: number;
  /** maxAlt - minAlt, metres. */
  verticalSpan: number;

  /** Best sustained speed across all runs, m/s. */
  maxSpeed: number;
  /** Average skiing speed (skiDistance / timeSkiing), m/s. */
  avgSkiSpeed: number;
  /** Distance-weighted average downhill slope across all runs, degrees. */
  avgPitchDeg: number;
  /** Steepest sustained slope across all runs, degrees. */
  maxPitchDeg: number;

  /** Biggest single-run vertical drop, metres. */
  longestRunVert: number;
  /** Longest single-run distance, metres. */
  longestRunDist: number;
}

/** Fully analysed ski session, the central object the UI renders from. */
export interface SkiSession {
  meta: SkiMeta;
  fixes: Fix[];
  derived: Derived;
  stats: SkiStats;
  runs: RunPhase[];
  lifts: LiftPhase[];
  hikes: HikePhase[];
  stops: StopPhase[];
  /** All runs, lifts, hikes, and notable stops in chronological order. */
  phases: Phase[];
  /** Active range [firstIdx, lastIdx] as inclusive fix indices. */
  range: [number, number];
  /** Per-fix classification ("run" | "lift" | "hike" | "idle") aligned with fixes. */
  fixPhase: ("run" | "lift" | "hike" | "idle")[];
}
