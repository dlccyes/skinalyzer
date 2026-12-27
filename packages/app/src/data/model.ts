import type { AnalyzeOptions, SkiSessionRecord } from "@skinalyzer/core";
import type { ResortRating } from "./resortRatings";
export type { SkiSessionRecord };
export { ANALYSIS_VERSION } from "@skinalyzer/core";
export type { ResortRating, ResortRatingCategory, ResortRatingSummary } from "./resortRatings";

export const DB_SCHEMA_VERSION = 4;

export type FieldId =
  | "startTime" | "resort" | "season" | "activity" | "gear" | "boots" | "weather" | "snow" | "creator"
  | "totalVerticalDrop" | "totalVerticalGain" | "hikeVerticalGain"
  | "runCount" | "liftCount" | "hikeCount" | "stopCount"
  | "skiDistance" | "liftDistance" | "hikeDistance" | "totalDistance"
  | "totalDuration" | "timeSkiing" | "blackDbTime" | "doubleBlackTime" | "timeOnLift" | "timeHiking" | "timeIdle"
  | "maxSpeed" | "avgSkiSpeed" | "maxPitchDeg" | "avgPitchDeg"
  | "maxAlt" | "minAlt" | "verticalSpan"
  | "longestRunVert" | "longestRunDist"
  | "record" | "note";

export type FilterFieldType =
  | "text" | "date" | "duration" | "altitude" | "distance"
  | "speed" | "pitch" | "count" | "enum";

export const FIELD_TYPES: Record<FieldId, FilterFieldType> = {
  startTime: "date",
  resort: "enum",
  season: "enum",
  activity: "enum",
  gear: "enum",
  boots: "enum",
  weather: "enum",
  snow: "enum",
  creator: "enum",
  totalVerticalDrop: "altitude",
  totalVerticalGain: "altitude",
  hikeVerticalGain: "altitude",
  runCount: "count",
  liftCount: "count",
  hikeCount: "count",
  stopCount: "count",
  skiDistance: "distance",
  liftDistance: "distance",
  hikeDistance: "distance",
  totalDistance: "distance",
  totalDuration: "duration",
  timeSkiing: "duration",
  blackDbTime: "duration",
  doubleBlackTime: "duration",
  timeOnLift: "duration",
  timeHiking: "duration",
  timeIdle: "duration",
  maxSpeed: "speed",
  avgSkiSpeed: "speed",
  maxPitchDeg: "pitch",
  avgPitchDeg: "pitch",
  maxAlt: "altitude",
  minAlt: "altitude",
  verticalSpan: "altitude",
  longestRunVert: "altitude",
  longestRunDist: "distance",
  record: "text",
  note: "text",
};

export interface ColumnConfig {
  id: FieldId;
  visible: boolean;
}

export type FilterOp =
  | "contains" | "equals" | "isUnknown" | "hasTrack" | "noTrack"
  | "gte" | "lte" | "between"
  | "dateOnOrAfter" | "dateOnOrBefore";

export interface FilterRule {
  field: FieldId | "trackRef";
  op: FilterOp;
  value: string | number | [number, number];
}

export interface SortRule {
  field: FieldId;
  dir: "asc" | "desc";
}

export interface GitHubSettings {
  connected: boolean;
  repo: string;
  branch: string;
  connectedAt?: number;
  lastBackupAt?: number;
  lastSyncedSha?: string;
}

export interface Settings {
  columns: ColumnConfig[];
  filters: FilterRule[];
  sort: SortRule;
  units: "metric" | "imperial";
  dateFormat: "dmy" | "ymd";
  resorts: string[];
  /** Optional map of official resort name -> user-chosen display alias (e.g. "Palisades Tahoe" -> "Palisades"). */
  resortAliases?: Record<string, string>;
  /** Optional map of official resort name -> user-chosen US state or country override (e.g. "Backcountry" -> "California"). */
  resortLocations?: Record<string, string>;
  /** Optional map of official resort name -> user resort ratings (personal + weighted category scores). */
  resortRatings?: Record<string, ResortRating>;
  /** User-manageable activity options (defaults: ski, snowboard, backcountry). */
  activities?: string[];
  /** User-manageable gear options (single-select; seeded from sessions). */
  gears?: string[];
  /** User-manageable boots options (single-select; seeded from sessions). */
  boots?: string[];
  /** User-manageable weather tag options (built-in IDs and/or custom labels). */
  weatherOptions?: string[];
  /** User-manageable snow condition options (built-in IDs and/or custom labels). */
  snowOptions?: string[];
  minRunVertM: number;
  minLiftVertM: number;
  runBridgeGapSec: number;
  liftBridgeGapSec: number;
  stopSpeedMs: number;
  minStopDurationSec: number;
  mapBase: "topo" | "street" | "satellite";
  showPistes: boolean;
  lastModifiedAt?: number;
  /** True once the bundled demo ski day has been seeded (or user cleared/imported data). */
  demoSeeded?: boolean;
  /** Version of the bundled demo track that was seeded. */
  demoVersion?: number;
  github?: GitHubSettings;
}

export interface DbDocument {
  schemaVersion: number;
  sessions: SkiSessionRecord[];
  settings: Settings;
}

export const ALL_FIELDS: FieldId[] = [
  "startTime", "resort", "season", "activity", "gear", "boots", "weather", "snow",
  "runCount", "liftCount", "hikeCount", "totalVerticalDrop", "skiDistance",
  "maxSpeed", "avgSkiSpeed", "maxPitchDeg", "avgPitchDeg",
  "totalDuration", "timeSkiing", "blackDbTime", "doubleBlackTime", "timeOnLift", "timeHiking", "timeIdle",
  "maxAlt", "minAlt", "verticalSpan",
  "longestRunVert", "longestRunDist",
  "totalVerticalGain", "liftDistance", "hikeVerticalGain", "hikeDistance", "totalDistance",
  "stopCount", "creator", "record", "note",
];

export const FIELD_LABELS: Record<FieldId, string> = {
  startTime: "Date",
  resort: "Resort",
  season: "Season",
  activity: "Activity",
  gear: "Skis",
  boots: "Boots",
  weather: "Weather",
  snow: "Snow",
  creator: "Recorder",
  runCount: "Runs",
  liftCount: "Lifts",
  hikeCount: "Hikes",
  stopCount: "Stops",
  totalVerticalDrop: "Vertical drop",
  totalVerticalGain: "Lift vert",
  hikeVerticalGain: "Hike vert",
  skiDistance: "Ski dist",
  liftDistance: "Lift dist",
  hikeDistance: "Hike dist",
  totalDistance: "Total dist",
  totalDuration: "Total time",
  timeSkiing: "Skiing",
  blackDbTime: "◆/◆◆ time",
  doubleBlackTime: "◆◆ time",
  timeOnLift: "Lift time",
  timeHiking: "Hiking",
  timeIdle: "Idle",
  maxSpeed: "Max speed",
  avgSkiSpeed: "Avg ski spd",
  maxPitchDeg: "Max pitch",
  avgPitchDeg: "Avg pitch",
  maxAlt: "Peak alt",
  minAlt: "Base alt",
  verticalSpan: "Vert span",
  longestRunVert: "Biggest run",
  longestRunDist: "Longest run",
  record: "Record",
  note: "Note",
};

export const DEFAULT_VISIBLE: FieldId[] = [
  "startTime", "resort", "season", "runCount",
  "totalVerticalDrop", "skiDistance", "maxSpeed",
  "timeSkiing", "timeOnLift", "record", "note",
];

export const DEFAULT_SETTINGS: Settings = {
  columns: ALL_FIELDS.map((id) => ({ id, visible: DEFAULT_VISIBLE.includes(id) })),
  filters: [],
  sort: { field: "startTime", dir: "desc" },
  units: "imperial",
  dateFormat: "ymd",
  resorts: [],
  minRunVertM: 30,
  minLiftVertM: 30,
  runBridgeGapSec: 600,
  liftBridgeGapSec: 90,
  stopSpeedMs: 1.0,
  minStopDurationSec: 120,
  mapBase: "topo",
  showPistes: true,
};

/** Upgrade legacy settings from older schema/analysis versions without overriding custom user choices. */
export function migrateLegacySettings(settings: Settings, fromAnalysisVersion: number): Settings {
  if (fromAnalysisVersion < 6 && (settings.runBridgeGapSec === 120 || settings.runBridgeGapSec === 0)) {
    return { ...settings, runBridgeGapSec: 600 };
  }
  return settings;
}

export function analyzeOptions(settings: Settings): AnalyzeOptions {
  return {
    minRunVertM: settings.minRunVertM,
    minLiftVertM: settings.minLiftVertM,
    runBridgeGapSec: settings.runBridgeGapSec,
    liftBridgeGapSec: settings.liftBridgeGapSec,
    stopSpeedMs: settings.stopSpeedMs,
    minStopDurationSec: settings.minStopDurationSec,
  };
}
