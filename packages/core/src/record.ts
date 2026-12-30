import type { ActivityType, ParsedTrack, SkiSession } from "./types";
import type { SessionTrailAnalysis } from "./trails/types";
import type { SessionWeatherMeta, SnowCondition, WeatherTag } from "./weather";
import { normalizeResortName, type ResortSplitEntry } from "./resorts";

export const ANALYSIS_VERSION = 22;

export interface SkiSessionRecord {
  id: string;
  importedAt: number;
  source: "gpx" | "manual";
  fileName?: string;
  trackRef: string;
  analysisVersion: number;
  /** True for records logged manually without a GPX file. */
  manual?: boolean;
  /** True for the bundled default demo ski day (excluded from backups, replaced by real data). */
  isDemo?: boolean;

  startTime: number;
  tzOffsetMinutes?: number;
  trackName?: string;
  resort?: string;
  /** Optional user-edited resort percentage split; `[]` explicitly overrides an auto OSM split to single-resort. */
  resortSplits?: ResortSplitEntry[];
  season?: string;
  activity: ActivityType;
  gear?: string;
  boots?: string;
  creator?: string;
  weather?: WeatherTag[];
  snow?: SnowCondition[];
  weatherMeta?: SessionWeatherMeta;

  totalDuration: number;
  timeSkiing: number;
  timeOnLift: number;
  timeHiking?: number;
  timeIdle: number;

  runCount: number;
  liftCount: number;
  hikeCount?: number;
  stopCount: number;

  totalVerticalDrop: number;
  totalVerticalGain: number;
  hikeVerticalGain?: number;

  skiDistance: number;
  liftDistance: number;
  hikeDistance?: number;
  totalDistance: number;

  maxAlt: number;
  minAlt: number;
  verticalSpan: number;

  maxSpeed: number;
  avgSkiSpeed: number;
  avgPitchDeg?: number;
  maxPitchDeg: number;
  longestRunVert: number;
  longestRunDist: number;

  /** Cached OpenStreetMap trail & lift matching summary (persisted & synced with GitHub). */
  trailAnalysis?: SessionTrailAnalysis;

  note: string;
}

export function buildSessionRecord(
  parsed: ParsedTrack,
  session: SkiSession,
  opts: {
    id: string;
    trackRef: string;
    importedAt?: number;
    resort?: string;
    resortSplits?: ResortSplitEntry[];
    season?: string;
    activity?: ActivityType;
    gear?: string;
    boots?: string;
    weather?: WeatherTag[];
    snow?: SnowCondition[];
    weatherMeta?: SessionWeatherMeta;
    note?: string;
    trailAnalysis?: SessionTrailAnalysis;
  },
): SkiSessionRecord {
  const { meta } = parsed;
  const { stats } = session;

  const rawResort = opts.resort ?? meta.resort;
  const resort = rawResort ? normalizeResortName(rawResort) : undefined;

  return {
    id: opts.id,
    importedAt: opts.importedAt ?? Date.now(),
    source: meta.source,
    fileName: meta.fileName,
    trackRef: opts.trackRef,
    analysisVersion: ANALYSIS_VERSION,

    startTime: stats.start,
    tzOffsetMinutes: meta.tzOffsetMinutes,
    trackName: meta.trackName,
    resort,
    ...(opts.resortSplits !== undefined ? { resortSplits: opts.resortSplits } : {}),
    season: opts.season ?? meta.season,
    activity: opts.activity ?? meta.activity ?? "ski",
    gear: opts.gear ?? meta.gear,
    boots: opts.boots ?? meta.boots,
    creator: meta.creator,
    ...(opts.weather && opts.weather.length > 0 ? { weather: opts.weather } : {}),
    ...(opts.snow && opts.snow.length > 0 ? { snow: opts.snow } : {}),
    ...(opts.weatherMeta ? { weatherMeta: opts.weatherMeta } : {}),

    totalDuration: stats.totalDuration,
    timeSkiing: stats.timeSkiing,
    timeOnLift: stats.timeOnLift,
    timeHiking: stats.timeHiking,
    timeIdle: stats.timeIdle,

    runCount: stats.runCount,
    liftCount: stats.liftCount,
    hikeCount: stats.hikeCount,
    stopCount: stats.stopCount,

    totalVerticalDrop: stats.totalVerticalDrop,
    totalVerticalGain: stats.totalVerticalGain,
    hikeVerticalGain: stats.hikeVerticalGain,

    skiDistance: stats.skiDistance,
    liftDistance: stats.liftDistance,
    hikeDistance: stats.hikeDistance,
    totalDistance: stats.totalDistance,

    maxAlt: stats.maxAlt,
    minAlt: stats.minAlt,
    verticalSpan: stats.verticalSpan,

    maxSpeed: stats.maxSpeed,
    avgSkiSpeed: stats.avgSkiSpeed,
    avgPitchDeg: stats.avgPitchDeg,
    maxPitchDeg: stats.maxPitchDeg,
    longestRunVert: stats.longestRunVert,
    longestRunDist: stats.longestRunDist,

    ...(opts.trailAnalysis ? { trailAnalysis: opts.trailAnalysis } : {}),

    note: opts.note ?? "",
  };
}
