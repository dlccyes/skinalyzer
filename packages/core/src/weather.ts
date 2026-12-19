export type BuiltinWeatherTag =
  | "bluebird"
  | "partly_cloudy"
  | "cloudy"
  | "snowing"
  | "dumping"
  | "raining"
  | "windy"
  | "foggy"
  | "cold"
  | "warm";

export type WeatherTag = BuiltinWeatherTag | (string & {});

export type BuiltinSnowCondition =
  | "fresh_pow"
  | "pow"
  | "tracked_pow"
  | "packed_pow"
  | "wet_pow"
  | "hardpack"
  | "low_cover"
  | "slush"
  | "icy";

export type SnowCondition = BuiltinSnowCondition | (string & {});

export interface SessionWeatherMeta {
  tempMinC?: number;
  tempMaxC?: number;
  snowfallDayCm?: number;
  snowfall48hCm?: number;
  windMaxKmh?: number;
  snowDepthCm?: number;
  source?: "notes" | "open-meteo" | "manual";
}

export const WEATHER_OPTIONS: { id: BuiltinWeatherTag; label: string; icon: string }[] = [
  { id: "bluebird", label: "Bluebird", icon: "☀️" },
  { id: "partly_cloudy", label: "Partly Cloudy", icon: "⛅" },
  { id: "cloudy", label: "Cloudy", icon: "☁️" },
  { id: "snowing", label: "Snowing", icon: "❄️" },
  { id: "dumping", label: "Dumping", icon: "🌨️" },
  { id: "raining", label: "Raining", icon: "🌧️" },
  { id: "windy", label: "Windy", icon: "💨" },
  { id: "foggy", label: "Foggy", icon: "🌫️" },
  { id: "cold", label: "Cold", icon: "🥶" },
  { id: "warm", label: "Warm", icon: "🌡️" },
];

export const SNOW_OPTIONS: { id: BuiltinSnowCondition; label: string; icon: string }[] = [
  { id: "fresh_pow", label: "Fresh Pow", icon: "❄️" },
  { id: "pow", label: "Pow", icon: "🏔️" },
  { id: "tracked_pow", label: "Tracked Pow", icon: "🎿" },
  { id: "packed_pow", label: "Packed Pow", icon: "〰️" },
  { id: "wet_pow", label: "Wet Pow", icon: "💧" },
  { id: "hardpack", label: "Hardpack", icon: "🧊" },
  { id: "low_cover", label: "Low Cover", icon: "🪨" },
  { id: "slush", label: "Slush", icon: "☀️" },
  { id: "icy", label: "Icy", icon: "🧊" },
];

export const DEFAULT_WEATHER_OPTION_IDS: string[] = WEATHER_OPTIONS.map((o) => o.id);
export const DEFAULT_SNOW_OPTION_IDS: string[] = SNOW_OPTIONS.map((o) => o.id);

export const WEATHER_META: Record<string, { label: string; icon: string }> = Object.fromEntries(
  WEATHER_OPTIONS.map((o) => [o.id, { label: o.label, icon: o.icon }]),
);

export const SNOW_META: Record<string, { label: string; icon: string }> = Object.fromEntries(
  SNOW_OPTIONS.map((o) => [o.id, { label: o.label, icon: o.icon }]),
);

function fallbackLabel(id: string): string {
  if (id.startsWith("custom:")) return id.slice(7);
  const s = id.trim();
  if (!s) return "";
  if (/[A-Z]/.test(s)) return s;
  return s
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function getWeatherDisplay(id: string): { label: string; icon: string } {
  const known = Object.hasOwn(WEATHER_META, id) ? WEATHER_META[id] : null;
  if (known) return known;
  return { label: fallbackLabel(id), icon: "" };
}

export function getSnowDisplay(id: string): { label: string; icon: string } {
  const known = Object.hasOwn(SNOW_META, id) ? SNOW_META[id] : null;
  if (known) return known;
  return { label: fallbackLabel(id), icon: "" };
}

const WEATHER_SYNONYMS: Record<string, BuiltinWeatherTag> = {
  bluebird: "bluebird",
  sunny: "bluebird",
  clear: "bluebird",
  "partly cloudy": "partly_cloudy",
  partly_cloudy: "partly_cloudy",
  cloudy: "cloudy",
  overcast: "cloudy",
  snowing: "snowing",
  snow: "snowing",
  dumping: "dumping",
  storm: "dumping",
  blizzard: "dumping",
  raining: "raining",
  rain: "raining",
  windy: "windy",
  wind: "windy",
  fog: "foggy",
  foggy: "foggy",
  whiteout: "foggy",
  cold: "cold",
  freezing: "cold",
  warm: "warm",
};

const SNOW_SYNONYMS: Record<string, BuiltinSnowCondition> = {
  "fresh pow": "fresh_pow",
  fresh_pow: "fresh_pow",
  "fresh powder": "fresh_pow",
  pow: "pow",
  powder: "pow",
  "tracked pow": "tracked_pow",
  tracked_pow: "tracked_pow",
  "tracked powder": "tracked_pow",
  "packed pow": "packed_pow",
  packed_pow: "packed_pow",
  "packed powder": "packed_pow",
  packed_powder: "packed_pow",
  "wet pow": "wet_pow",
  wet_pow: "wet_pow",
  "wet powder": "wet_pow",
  wet: "wet_pow",
  hardpack: "hardpack",
  "hard pack": "hardpack",
  "low cover": "low_cover",
  low_cover: "low_cover",
  "thin cover": "low_cover",
  spring: "slush",
  slush: "slush",
  "spring / slush": "slush",
  icy: "icy",
  ice: "icy",
};

export function normalizeWeatherTag(raw: string): BuiltinWeatherTag | null {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return Object.hasOwn(WEATHER_SYNONYMS, key) ? WEATHER_SYNONYMS[key] : null;
}

export function normalizeSnowCondition(raw: string): BuiltinSnowCondition | null {
  const key = raw.trim().toLowerCase().replace(/\s+/g, " ");
  return Object.hasOwn(SNOW_SYNONYMS, key) ? SNOW_SYNONYMS[key] : null;
}

// Explicit edits must round-trip literally, even when a bare label like "Foggy"
// would otherwise be interpreted as a legacy ID and regain its built-in icon.
export function conditionOptionId(field: "weather" | "snow", text: string): string {
  const name = text.trim();
  const options = field === "weather" ? WEATHER_OPTIONS : SNOW_OPTIONS;
  const builtin = options.find((o) => name === `${o.icon} ${o.label}`);
  if (builtin) return builtin.id;
  const alias = field === "weather" ? normalizeWeatherTag(name) : normalizeSnowCondition(name);
  return alias || fallbackLabel(name) !== name ? `custom:${name}` : name;
}

export function normalizeWeatherList(raw?: (string | WeatherTag)[] | string): WeatherTag[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  const seen = new Set<string>();
  const out: WeatherTag[] = [];
  for (const item of arr) {
    const trimmed = String(item).trim();
    if (!trimmed) continue;
    const mapped = normalizeWeatherTag(trimmed) ?? trimmed;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  const builtInOrder = new Map<string, number>(WEATHER_OPTIONS.map((o, i) => [o.id, i]));
  return out.sort((a, b) => (builtInOrder.get(a) ?? 999) - (builtInOrder.get(b) ?? 999));
}

export function normalizeSnowList(raw?: (string | SnowCondition)[] | string): SnowCondition[] {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : [raw];
  const seen = new Set<string>();
  const out: SnowCondition[] = [];
  for (const item of arr) {
    const trimmed = String(item).trim();
    if (!trimmed) continue;
    const mapped = normalizeSnowCondition(trimmed) ?? trimmed;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  const builtInOrder = new Map<string, number>(SNOW_OPTIONS.map((o, i) => [o.id, i]));
  return out.sort((a, b) => (builtInOrder.get(a) ?? 999) - (builtInOrder.get(b) ?? 999));
}

export function formatWeatherList(tags?: WeatherTag[]): string {
  if (!tags || tags.length === 0) return "";
  return tags
    .map((t) => {
      const m = getWeatherDisplay(t);
      return m.icon ? `${m.icon} ${m.label}` : m.label;
    })
    .filter(Boolean)
    .join(", ");
}

export function formatSnowList(snow?: SnowCondition[] | SnowCondition): string {
  if (!snow) return "";
  const list = Array.isArray(snow) ? snow : [snow];
  if (list.length === 0) return "";
  return list
    .map((s) => {
      const m = getSnowDisplay(s);
      return m.icon ? `${m.icon} ${m.label}` : m.label;
    })
    .filter(Boolean)
    .join(", ");
}

/** @deprecated Use formatSnowList */
export const formatSnowCondition = formatSnowList;

export interface ParsedNoteConditions {
  weather: WeatherTag[];
  snow: SnowCondition[];
  cleanedNote: string;
  matchedAny: boolean;
}

/**
 * Extract structured `Weather: ...` and `Snow: ...` segments from a session note
 * (e.g. "Partner: Brian Weng · Weather: bluebird · Snow: wet pow, low cover")
 * and return the cleaned note with recognized Weather/Snow segments removed.
 */
export function extractConditionsFromNote(note?: string | null): ParsedNoteConditions {
  if (!note || !note.trim()) {
    return { weather: [], snow: [], cleanedNote: note ?? "", matchedAny: false };
  }

  const weatherSet = new Set<WeatherTag>();
  const snowSet = new Set<SnowCondition>();
  const keptSegments: string[] = [];
  let matchedAny = false;

  const segments = note.split(/\s*·\s*/);
  for (const rawSeg of segments) {
    const seg = rawSeg.trim();
    if (!seg) continue;

    const wMatch = seg.match(/^weather\s*:\s*(.+)$/i);
    if (wMatch) {
      const leftovers: string[] = [];
      for (const tok of wMatch[1].split(/\s*[,/]\s*/)) {
        const t = tok.trim();
        if (!t) continue;
        const mapped = normalizeWeatherTag(t);
        if (mapped) {
          weatherSet.add(mapped);
          matchedAny = true;
        } else {
          leftovers.push(t);
        }
      }
      if (leftovers.length > 0) keptSegments.push(`Weather: ${leftovers.join(", ")}`);
      continue;
    }

    const sMatch = seg.match(/^snow\s*:\s*(.+)$/i);
    if (sMatch) {
      const leftovers: string[] = [];
      for (const tok of sMatch[1].split(/\s*[,/]\s*/)) {
        const t = tok.trim();
        if (!t) continue;
        const mapped = normalizeSnowCondition(t);
        if (mapped) {
          snowSet.add(mapped);
          matchedAny = true;
        } else {
          leftovers.push(t);
        }
      }
      if (leftovers.length > 0) keptSegments.push(`Snow: ${leftovers.join(", ")}`);
      continue;
    }

    keptSegments.push(seg);
  }

  return {
    weather: WEATHER_OPTIONS.map((o) => o.id).filter((id) => weatherSet.has(id)),
    snow: SNOW_OPTIONS.map((o) => o.id).filter((id) => snowSet.has(id)),
    cleanedNote: keptSegments.join(" · "),
    matchedAny,
  };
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
 * Infer multi-select WeatherTag[] and SnowCondition[] from historical Open-Meteo metrics.
 * Used as fallback only for ski days without explicit Weather/Snow in user notes.
 */
export function inferWeatherAndSnow(sample: OpenMeteoDaySample): {
  weather: WeatherTag[];
  snow: SnowCondition[];
  weatherMeta: SessionWeatherMeta;
} {
  const tags = new Set<WeatherTag>();
  const codes = sample.weatherCodes.filter((c) => Number.isFinite(c));

  const hasHeavySnowCode = codes.some((c) => c === 75 || c === 86);
  const hasSnowCode = codes.some((c) => (c >= 71 && c <= 77) || c === 85 || c === 86);
  const hasRainCode = codes.some((c) => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95);
  const hasFogCode = codes.some((c) => c === 45 || c === 48);
  const clearCount = codes.filter((c) => c === 0 || c === 1).length;
  const partlyCount = codes.filter((c) => c === 2).length;
  const overcastCount = codes.filter((c) => c === 3).length;

  const isTrueRain = (hasRainCode || sample.rainDayMm >= 2.0) && (sample.tempMaxC >= 2.0 || sample.snowfallDayCm < 1.0);
  if (sample.snowfallDayCm >= 15 || (hasHeavySnowCode && sample.snowfallDayCm >= 8)) {
    tags.add("dumping");
  } else if (hasSnowCode || sample.snowfallDayCm >= 1.5) {
    tags.add("snowing");
  }
  if (isTrueRain) tags.add("raining");
  if (hasFogCode) tags.add("foggy");

  if (codes.length > 0) {
    const precipitating = tags.has("snowing") || tags.has("dumping") || tags.has("raining");
    if (clearCount >= Math.max(1, codes.length * 0.5) && !precipitating) {
      tags.add("bluebird");
    } else if (partlyCount > 0 || (clearCount > 0 && overcastCount > 0)) {
      if (!precipitating) tags.add("partly_cloudy");
    } else if (overcastCount >= Math.max(1, codes.length * 0.4) && !precipitating) {
      tags.add("cloudy");
    }
  }
  if (tags.size === 0) tags.add("partly_cloudy");

  if (sample.windMaxKmh >= 32) tags.add("windy");
  if (sample.tempMaxC <= -8 || sample.tempMinC <= -15) tags.add("cold");
  if (sample.tempMaxC >= 6) tags.add("warm");

  const weather = WEATHER_OPTIONS.map((o) => o.id).filter((id) => tags.has(id));

  const recentSnowCm = sample.snowfallDayCm + sample.snowfallPrev48hCm;
  const snowSet = new Set<SnowCondition>();
  if (isTrueRain && sample.rainDayMm >= 3 && recentSnowCm < 10) {
    snowSet.add("wet_pow");
  } else if (sample.snowfallDayCm >= 12) {
    snowSet.add(sample.tempMaxC > 2.5 ? "wet_pow" : "fresh_pow");
  } else if (recentSnowCm >= 15) {
    snowSet.add(sample.tempMaxC > 2.5 ? "wet_pow" : "pow");
  } else if (sample.tempMaxC >= 6.5 || (sample.tempMaxC >= 4.5 && sample.tempMinC >= -0.5)) {
    snowSet.add("slush");
  } else if (recentSnowCm >= 4) {
    snowSet.add(sample.tempMaxC > 3 ? "wet_pow" : "packed_pow");
  } else if (sample.tempMaxC <= -1 && sample.tempMinC <= -8) {
    snowSet.add("hardpack");
  } else if (sample.tempMaxC <= 4.5) {
    snowSet.add("packed_pow");
  } else {
    snowSet.add("slush");
  }
  if (sample.snowDepthCm != null && sample.snowDepthCm > 0 && sample.snowDepthCm < 35) {
    snowSet.add("low_cover");
  }

  const snow = SNOW_OPTIONS.map((o) => o.id).filter((id) => snowSet.has(id));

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
