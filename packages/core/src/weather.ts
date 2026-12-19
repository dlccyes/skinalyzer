export type WeatherTag =
  | "sunny"
  | "partly_cloudy"
  | "cloudy"
  | "snowing"
  | "rain"
  | "windy"
  | "fog"
  | "cold"
  | "warm";

export type SnowCondition =
  | "powder"
  | "packed_powder"
  | "groomed"
  | "spring"
  | "icy"
  | "crud"
  | "wet";

export interface SessionWeatherMeta {
  tempMinC?: number;
  tempMaxC?: number;
  snowfallDayCm?: number;
  snowfall48hCm?: number;
  windMaxKmh?: number;
  snowDepthCm?: number;
  source?: "open-meteo" | "manual";
}

export const WEATHER_OPTIONS: { id: WeatherTag; label: string; icon: string }[] = [
  { id: "sunny", label: "Sunny", icon: "☀️" },
  { id: "partly_cloudy", label: "Partly Cloudy", icon: "⛅" },
  { id: "cloudy", label: "Cloudy", icon: "☁️" },
  { id: "snowing", label: "Snowing", icon: "❄️" },
  { id: "windy", label: "Windy", icon: "💨" },
  { id: "fog", label: "Fog", icon: "🌫️" },
  { id: "rain", label: "Rain", icon: "🌧️" },
  { id: "cold", label: "Cold", icon: "🥶" },
  { id: "warm", label: "Warm", icon: "🌡️" },
];

export const SNOW_OPTIONS: { id: SnowCondition; label: string; icon: string }[] = [
  { id: "powder", label: "Powder", icon: "❄️" },
  { id: "packed_powder", label: "Packed Powder", icon: "🎿" },
  { id: "groomed", label: "Groomed", icon: "〰️" },
  { id: "spring", label: "Spring / Slush", icon: "☀️" },
  { id: "icy", label: "Icy / Hardpack", icon: "🧊" },
  { id: "crud", label: "Crud / Chopped", icon: "🌊" },
  { id: "wet", label: "Wet / Heavy", icon: "💧" },
];

export const WEATHER_META: Record<WeatherTag, { label: string; icon: string }> = Object.fromEntries(
  WEATHER_OPTIONS.map((o) => [o.id, { label: o.label, icon: o.icon }]),
) as Record<WeatherTag, { label: string; icon: string }>;

export const SNOW_META: Record<SnowCondition, { label: string; icon: string }> = Object.fromEntries(
  SNOW_OPTIONS.map((o) => [o.id, { label: o.label, icon: o.icon }]),
) as Record<SnowCondition, { label: string; icon: string }>;

export function formatWeatherList(tags?: WeatherTag[]): string {
  if (!tags || tags.length === 0) return "";
  return tags
    .map((t) => WEATHER_META[t])
    .filter(Boolean)
    .map((m) => `${m.icon} ${m.label}`)
    .join(", ");
}

export function formatSnowCondition(snow?: SnowCondition): string {
  if (!snow) return "";
  const m = SNOW_META[snow];
  return m ? `${m.icon} ${m.label}` : snow;
}

export interface OpenMeteoDaySample {
  /** WMO weather codes during daytime ski hours (09:00-16:00) or daily summary code. */
  weatherCodes: number[];
  tempMinC: number;
  tempMaxC: number;
  windMaxKmh: number;
  snowfallDayCm: number;
  /** Snowfall in the 48 hours preceding the ski day (cm). */
  snowfallPrev48hCm: number;
  rainDayMm: number;
  snowDepthCm?: number;
}

/**
 * Infer multi-select WeatherTag[] and SnowCondition from historical Open-Meteo metrics.
 * Deterministic and pure so both browser backfill and Node unit tests share exact logic.
 */
export function inferWeatherAndSnow(sample: OpenMeteoDaySample): {
  weather: WeatherTag[];
  snow: SnowCondition;
  weatherMeta: SessionWeatherMeta;
} {
  const tags = new Set<WeatherTag>();
  const codes = sample.weatherCodes.filter((c) => Number.isFinite(c));

  const hasSnowCode = codes.some((c) => (c >= 71 && c <= 77) || c === 85 || c === 86);
  const hasRainCode = codes.some((c) => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95);
  const hasFogCode = codes.some((c) => c === 45 || c === 48);
  const clearCount = codes.filter((c) => c === 0 || c === 1).length;
  const partlyCount = codes.filter((c) => c === 2).length;
  const overcastCount = codes.filter((c) => c === 3).length;

  const isTrueRain = (hasRainCode || sample.rainDayMm >= 2.0) && (sample.tempMaxC >= 2.0 || sample.snowfallDayCm < 1.0);
  if (hasSnowCode || sample.snowfallDayCm >= 1.5) tags.add("snowing");
  if (isTrueRain) tags.add("rain");
  if (hasFogCode) tags.add("fog");

  // Sky cover (only add clear/partly/cloudy if meaningful during ski hours)
  if (codes.length > 0) {
    if (clearCount >= Math.max(1, codes.length * 0.5) && !tags.has("snowing") && !tags.has("rain")) {
      tags.add("sunny");
    } else if (partlyCount > 0 || (clearCount > 0 && overcastCount > 0)) {
      if (!tags.has("snowing") && !tags.has("rain")) tags.add("partly_cloudy");
    } else if (overcastCount >= Math.max(1, codes.length * 0.4) && !tags.has("snowing") && !tags.has("rain")) {
      tags.add("cloudy");
    }
  }
  if (tags.size === 0) tags.add("partly_cloudy");

  // Concurrent modifiers (why weather is multi-select)
  if (sample.windMaxKmh >= 32) tags.add("windy");
  if (sample.tempMaxC <= -8 || sample.tempMinC <= -15) tags.add("cold");
  if (sample.tempMaxC >= 6) tags.add("warm");

  // Order tags consistently according to WEATHER_OPTIONS
  const weather = WEATHER_OPTIONS.map((o) => o.id).filter((id) => tags.has(id));

  // Snow condition inference
  const recentSnowCm = sample.snowfallDayCm + sample.snowfallPrev48hCm;
  let snow: SnowCondition;
  if (isTrueRain && sample.rainDayMm >= 3 && recentSnowCm < 10) {
    snow = "wet";
  } else if (recentSnowCm >= 15) {
    snow = sample.tempMaxC > 2.5 ? "wet" : "powder";
  } else if (sample.tempMaxC >= 6.5 || (sample.tempMaxC >= 4.5 && sample.tempMinC >= -0.5)) {
    snow = "spring";
  } else if (recentSnowCm >= 4) {
    snow = sample.tempMaxC > 3 ? "wet" : "packed_powder";
  } else if (sample.tempMaxC <= -1 && sample.tempMinC <= -8) {
    snow = "groomed";
  } else if (sample.tempMaxC <= 4.5) {
    snow = "packed_powder";
  } else {
    snow = "spring";
  }

  return {
    weather,
    snow,
    weatherMeta: {
      tempMinC: Math.round(sample.tempMinC * 10) / 10,
      tempMaxC: Math.round(sample.tempMaxC * 10) / 10,
      snowfallDayCm: Math.round(sample.snowfallDayCm * 10) / 10,
      snowfall48hCm: Math.round(recentSnowCm * 10) / 10,
      windMaxKmh: Math.round(sample.windMaxKmh),
      ...(sample.snowDepthCm != null && Number.isFinite(sample.snowDepthCm)
        ? { snowDepthCm: Math.round(sample.snowDepthCm) }
        : {}),
      source: "open-meteo",
    },
  };
}
