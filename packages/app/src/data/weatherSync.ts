import {
  inferWeatherAndSnow,
  lookupResortCoords,
  type OpenMeteoDaySample,
  type SessionWeatherMeta,
  type SnowCondition,
  type WeatherTag,
} from "@skinalyzer/core";
import { loadDb, saveDb } from "./db";
import { readTrack } from "./trackStore";
import type { SkiSessionRecord } from "./model";

const ARCHIVE_API = "https://archive-api.open-meteo.com/v1/archive";
const FORECAST_API = "https://api.open-meteo.com/v1/forecast";
const FETCH_TIMEOUT_MS = 12_000;

interface OpenMeteoResponse {
  daily?: {
    time?: string[];
    weather_code?: (number | null)[];
    temperature_2m_max?: (number | null)[];
    temperature_2m_min?: (number | null)[];
    snowfall_sum?: (number | null)[];
    rain_sum?: (number | null)[];
    wind_speed_10m_max?: (number | null)[];
  };
  hourly?: {
    time?: string[];
    weather_code?: (number | null)[];
    temperature_2m?: (number | null)[];
    wind_speed_10m?: (number | null)[];
    snow_depth?: (number | null)[];
  };
}

export interface WeatherLookupResult {
  weather: WeatherTag[];
  snow: SnowCondition[];
  weatherMeta: SessionWeatherMeta;
}

export function sessionLocalYmd(rec: Pick<SkiSessionRecord, "startTime" | "tzOffsetMinutes">): string {
  const shifted = new Date(rec.startTime + (rec.tzOffsetMinutes ?? 0) * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function daysBetweenYmd(a: string, b: string): number {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

async function resolveSessionLocation(
  rec: SkiSessionRecord,
): Promise<{ lat: number; lon: number; elevM?: number } | null> {
  const midElev =
    rec.maxAlt > 0 && rec.minAlt > 0
      ? Math.round((rec.maxAlt + rec.minAlt) / 2)
      : rec.maxAlt > 0
        ? Math.round(rec.maxAlt)
        : undefined;

  const known = lookupResortCoords(rec.resort);
  if (known) return { ...known, elevM: midElev };

  if (!rec.manual && rec.trackRef) {
    try {
      const text = await readTrack(rec.trackRef);
      const m = text.match(/<trkpt\s+[^>]*lat=["']([^"']+)["'][^>]*lon=["']([^"']+)["']/i);
      if (m) {
        const lat = parseFloat(m[1]);
        const lon = parseFloat(m[2]);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          return { lat, lon, elevM: midElev };
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

async function fetchOpenMeteoJson(url: string): Promise<OpenMeteoResponse | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    return (await resp.json()) as OpenMeteoResponse;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractDaySample(resp: OpenMeteoResponse, targetYmd: string): OpenMeteoDaySample | null {
  const daily = resp.daily;
  if (!daily?.time) return null;
  const idx = daily.time.indexOf(targetYmd);
  if (idx < 0) return null;

  const dailyCode = daily.weather_code?.[idx];
  const dailyTMax = daily.temperature_2m_max?.[idx];
  const dailyTMin = daily.temperature_2m_min?.[idx];
  const dailyWind = daily.wind_speed_10m_max?.[idx];
  const dailySnow = daily.snowfall_sum?.[idx];
  const dailyRain = daily.rain_sum?.[idx];

  if (dailyCode == null && dailyTMax == null && dailyTMin == null) return null;

  // Sum snowfall over the 2 preceding days (48h prior)
  let prev48Snow = 0;
  for (const offset of [-1, -2]) {
    const pIdx = daily.time.indexOf(addDaysYmd(targetYmd, offset));
    if (pIdx >= 0) {
      const sf = daily.snowfall_sum?.[pIdx];
      if (sf != null && Number.isFinite(sf)) prev48Snow += sf;
    }
  }

  // Prefer daytime ski-hour (09:00-16:00 local) hourly weather codes, temps, wind, and snow depth
  const skiCodes: number[] = [];
  const skiTemps: number[] = [];
  const skiWinds: number[] = [];
  const skiDepths: number[] = [];
  const hourly = resp.hourly;
  if (hourly?.time) {
    const prefix = `${targetYmd}T`;
    for (let h = 0; h < hourly.time.length; h++) {
      const ts = hourly.time[h];
      if (!ts.startsWith(prefix)) continue;
      const hour = parseInt(ts.slice(11, 13), 10);
      if (hour < 9 || hour > 16) continue;
      const wc = hourly.weather_code?.[h];
      const tc = hourly.temperature_2m?.[h];
      const ws = hourly.wind_speed_10m?.[h];
      const sd = hourly.snow_depth?.[h];
      if (wc != null && Number.isFinite(wc)) skiCodes.push(wc);
      if (tc != null && Number.isFinite(tc)) skiTemps.push(tc);
      if (ws != null && Number.isFinite(ws)) skiWinds.push(ws);
      if (sd != null && Number.isFinite(sd)) skiDepths.push(sd * 100); // meters -> cm
    }
  }

  const weatherCodes = skiCodes.length > 0 ? skiCodes : dailyCode != null ? [dailyCode] : [];
  const tempMinC =
    skiTemps.length > 0
      ? Math.min(...skiTemps)
      : dailyTMin ?? dailyTMax ?? 0;
  const tempMaxC =
    skiTemps.length > 0
      ? Math.max(...skiTemps)
      : dailyTMax ?? dailyTMin ?? 0;
  const windMaxKmh =
    skiWinds.length > 0
      ? Math.max(...skiWinds)
      : dailyWind ?? 0;
  const snowDepthCm =
    skiDepths.length > 0
      ? skiDepths.reduce((a, b) => a + b, 0) / skiDepths.length
      : undefined;

  return {
    weatherCodes,
    tempMinC,
    tempMaxC,
    windMaxKmh,
    snowfallDayCm: dailySnow ?? 0,
    snowfallPrev48hCm: prev48Snow,
    rainDayMm: dailyRain ?? 0,
    snowDepthCm,
  };
}

async function fetchRangeForLocation(
  lat: number,
  lon: number,
  elevM: number | undefined,
  startYmd: string,
  endYmd: string,
): Promise<{ archive: OpenMeteoResponse | null; forecast: OpenMeteoResponse | null }> {
  const todayYmd = new Date().toISOString().slice(0, 10);
  const elevParam = elevM != null && elevM > 0 ? `&elevation=${Math.round(elevM)}` : "";
  const common =
    `latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}${elevParam}` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,rain_sum,wind_speed_10m_max` +
    `&hourly=weather_code,temperature_2m,wind_speed_10m,snow_depth&timezone=auto`;

  const daysAgoEnd = daysBetweenYmd(endYmd, todayYmd);
  const daysAgoStart = daysBetweenYmd(startYmd, todayYmd);

  let archive: OpenMeteoResponse | null = null;
  let forecast: OpenMeteoResponse | null = null;

  // Fetch ERA5 archive for dates > 2 days ago
  if (daysAgoStart > 2) {
    const cappedEnd = daysAgoEnd < 2 ? addDaysYmd(todayYmd, -2) : endYmd;
    if (startYmd <= cappedEnd) {
      archive = await fetchOpenMeteoJson(
        `${ARCHIVE_API}?${common}&start_date=${startYmd}&end_date=${cappedEnd}`,
      );
    }
  }

  // Also fetch Forecast API past_days for recent dates (within last 14 days, where ERA5 may lag)
  if (daysAgoEnd <= 14 && daysAgoEnd >= -1) {
    const pastDays = Math.min(30, Math.max(7, daysAgoEnd + 5));
    forecast = await fetchOpenMeteoJson(
      `${FORECAST_API}?${common}&past_days=${pastDays}&forecast_days=1`,
    );
  }

  return { archive, forecast };
}

export function needsWeatherBackfill(rec: SkiSessionRecord): boolean {
  const hasWeather = Array.isArray(rec.weather) && rec.weather.length > 0;
  const hasSnow = Array.isArray(rec.snow) && rec.snow.length > 0;
  return !hasWeather || !hasSnow;
}

/** Fetch inferred Weather & Snow for a single ski session from Open-Meteo. */
export async function fetchWeatherForSession(rec: SkiSessionRecord): Promise<WeatherLookupResult | null> {
  const loc = await resolveSessionLocation(rec);
  if (!loc) return null;
  const ymd = sessionLocalYmd(rec);
  const startYmd = addDaysYmd(ymd, -2);
  const { archive, forecast } = await fetchRangeForLocation(loc.lat, loc.lon, loc.elevM, startYmd, ymd);
  const sample =
    (archive ? extractDaySample(archive, ymd) : null) ??
    (forecast ? extractDaySample(forecast, ymd) : null);
  if (!sample) return null;
  return inferWeatherAndSnow(sample);
}

/**
 * Batch-backfill historical Weather & Snow from Open-Meteo for sessions missing them.
 * Groups sessions by location & season-sized date clusters so an entire 79-day logbook
 * takes ~15-20 HTTP calls (~3-5 s) and writes in a single DB save.
 * Never overwrites fields the user already set unless `forceOverwrite` is true.
 */
export async function backfillMissingWeather(
  records: SkiSessionRecord[],
  onProgress?: (done: number, total: number) => void,
  forceOverwrite = false,
): Promise<{ updated: number; failed: number }> {
  const targets = forceOverwrite ? records : records.filter(needsWeatherBackfill);
  if (targets.length === 0) return { updated: 0, failed: 0 };

  interface ResolvedItem {
    rec: SkiSessionRecord;
    ymd: string;
    lat: number;
    lon: number;
    elevM?: number;
    locKey: string;
  }

  const resolved: ResolvedItem[] = [];
  let failed = 0;
  for (const rec of targets) {
    const loc = await resolveSessionLocation(rec);
    if (!loc) {
      failed++;
      continue;
    }
    const elevBucket = loc.elevM != null ? Math.round(loc.elevM / 150) * 150 : 0;
    resolved.push({
      rec,
      ymd: sessionLocalYmd(rec),
      lat: loc.lat,
      lon: loc.lon,
      elevM: loc.elevM,
      locKey: `${loc.lat.toFixed(2)},${loc.lon.toFixed(2)},${elevBucket}`,
    });
  }

  // Group by location key, then split into date clusters (max 150-day span per request)
  const byLoc = new Map<string, ResolvedItem[]>();
  for (const item of resolved) {
    const arr = byLoc.get(item.locKey) ?? [];
    arr.push(item);
    byLoc.set(item.locKey, arr);
  }

  const clusters: ResolvedItem[][] = [];
  for (const list of byLoc.values()) {
    list.sort((a, b) => a.ymd.localeCompare(b.ymd));
    let cur: ResolvedItem[] = [];
    for (const item of list) {
      if (cur.length === 0 || daysBetweenYmd(cur[0].ymd, item.ymd) <= 150) {
        cur.push(item);
      } else {
        clusters.push(cur);
        cur = [item];
      }
    }
    if (cur.length > 0) clusters.push(cur);
  }

  const patches = new Map<string, WeatherLookupResult>();
  let done = failed;
  const total = targets.length;
  onProgress?.(done, total);

  for (const cluster of clusters) {
    const first = cluster[0];
    const startYmd = addDaysYmd(cluster[0].ymd, -2);
    const endYmd = cluster[cluster.length - 1].ymd;
    const { archive, forecast } = await fetchRangeForLocation(
      first.lat,
      first.lon,
      first.elevM,
      startYmd,
      endYmd,
    );

    for (const item of cluster) {
      const sample =
        (archive ? extractDaySample(archive, item.ymd) : null) ??
        (forecast ? extractDaySample(forecast, item.ymd) : null);
      if (sample) {
        patches.set(item.rec.id, inferWeatherAndSnow(sample));
      } else {
        failed++;
      }
      done++;
    }
    onProgress?.(done, total);
  }

  if (patches.size === 0) return { updated: 0, failed };

  const doc = await loadDb();
  let updated = 0;
  for (const s of doc.sessions) {
    const res = patches.get(s.id);
    if (!res) continue;
    let touched = false;
    if (forceOverwrite || !s.weather || s.weather.length === 0) {
      s.weather = res.weather;
      touched = true;
    }
    if (forceOverwrite || !s.snow || s.snow.length === 0) {
      s.snow = res.snow;
      touched = true;
    }
    if (forceOverwrite || !s.weatherMeta || s.weatherMeta.tempMaxC == null) {
      s.weatherMeta = {
        ...res.weatherMeta,
        source: s.weatherMeta?.source === "notes" && !forceOverwrite ? "notes" : res.weatherMeta.source,
      };
      touched = true;
    }
    if (touched) updated++;
  }

  if (updated > 0) {
    await saveDb(doc, { markDirty: true });
  }
  return { updated, failed };
}
