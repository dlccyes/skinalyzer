import { haversine } from "./analysis/geo";

interface KnownResort {
  name: string;
  lat: number;
  lon: number;
  radiusKm?: number;
  /** US state name for US resorts (e.g. "California", "Utah") or country name elsewhere (e.g. "Canada", "Japan"). */
  location: string;
}

/** Canonical US state names used for location granularity ("US state or country"). */
export const US_STATE_LOCATIONS: ReadonlySet<string> = new Set([
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut",
  "Delaware", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa",
  "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan",
  "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada",
  "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina",
  "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island",
  "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont",
  "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming",
]);

export function isUsStateLocation(location?: string | null): boolean {
  return Boolean(location && US_STATE_LOCATIONS.has(location.trim()));
}

/**
 * Built-in catalog of popular ski resorts for auto-tagging GPX files that do
 * not carry a resort name (such as Ski Tracks exports) and resolving location
 * at US-state / country granularity.
 */
const KNOWN_RESORTS: KnownResort[] = [
  // Lake Tahoe / California & Nevada
  { name: "Palisades Tahoe", lat: 39.1968, lon: -120.2357, radiusKm: 10, location: "California" },
  { name: "Northstar California", lat: 39.2746, lon: -120.1211, radiusKm: 10, location: "California" },
  { name: "Heavenly", lat: 38.9353, lon: -119.9400, radiusKm: 12, location: "California" },
  { name: "Kirkwood", lat: 38.6848, lon: -120.0652, radiusKm: 10, location: "California" },
  { name: "Sierra-at-Tahoe", lat: 38.8003, lon: -120.0809, radiusKm: 8, location: "California" },
  { name: "Sugar Bowl", lat: 39.3042, lon: -120.3358, radiusKm: 8, location: "California" },
  { name: "Mammoth Mountain", lat: 37.6308, lon: -119.0326, radiusKm: 14, location: "California" },
  { name: "Mt. Rose", lat: 39.3282, lon: -119.8856, radiusKm: 8, location: "Nevada" },
  { name: "Boreal Mountain", lat: 39.3328, lon: -120.3470, radiusKm: 4, location: "California" },
  { name: "Castle Peak Trailhead", lat: 39.3408, lon: -120.3446, radiusKm: 5, location: "California" },
  { name: "Homewood Mountain Resort", lat: 39.0858, lon: -120.1605, radiusKm: 5, location: "California" },
  { name: "Diamond Peak", lat: 39.2544, lon: -119.9218, radiusKm: 5, location: "Nevada" },
  { name: "Bear Mountain", lat: 34.2275, lon: -116.8602, radiusKm: 6, location: "California" },
  { name: "Snow Summit", lat: 34.2361, lon: -116.8891, radiusKm: 6, location: "California" },
  { name: "June Mountain", lat: 37.7685, lon: -119.0906, radiusKm: 6, location: "California" },

  // Utah / Rockies / PNW / US East & Alaska
  { name: "Park City", lat: 40.6514, lon: -111.5080, radiusKm: 8, location: "Utah" },
  { name: "Park City", lat: 40.6854, lon: -111.5562, radiusKm: 6, location: "Utah" }, // Canyons Village
  { name: "Deer Valley", lat: 40.6374, lon: -111.4783, radiusKm: 4, location: "Utah" },
  { name: "Snowbird", lat: 40.5830, lon: -111.6508, radiusKm: 4.5, location: "Utah" },
  { name: "Alta", lat: 40.5884, lon: -111.6386, radiusKm: 4.5, location: "Utah" },
  { name: "Solitude", lat: 40.6199, lon: -111.5919, radiusKm: 3.5, location: "Utah" },
  { name: "Brighton", lat: 40.5980, lon: -111.5832, radiusKm: 3.5, location: "Utah" },
  { name: "Snowbasin", lat: 41.2160, lon: -111.8569, radiusKm: 8, location: "Utah" },
  { name: "Powder Mountain", lat: 41.3790, lon: -111.7807, radiusKm: 8, location: "Utah" },
  { name: "Vail", lat: 39.6403, lon: -106.3742, radiusKm: 12, location: "Colorado" },
  { name: "Beaver Creek", lat: 39.6042, lon: -106.5165, radiusKm: 9, location: "Colorado" },
  { name: "Breckenridge", lat: 39.4817, lon: -106.0384, radiusKm: 10, location: "Colorado" },
  { name: "Keystone", lat: 39.6042, lon: -105.9542, radiusKm: 10, location: "Colorado" },
  { name: "Arapahoe Basin", lat: 39.6426, lon: -105.8719, radiusKm: 6, location: "Colorado" },
  { name: "Copper Mountain", lat: 39.5022, lon: -106.1497, radiusKm: 9, location: "Colorado" },
  { name: "Winter Park", lat: 39.8868, lon: -105.7625, radiusKm: 10, location: "Colorado" },
  { name: "Steamboat", lat: 40.4572, lon: -106.8045, radiusKm: 12, location: "Colorado" },
  { name: "Aspen Snowmass", lat: 39.2084, lon: -106.9490, radiusKm: 15, location: "Colorado" },
  { name: "Telluride", lat: 37.9363, lon: -107.8466, radiusKm: 10, location: "Colorado" },
  { name: "Crested Butte", lat: 38.8991, lon: -106.9658, radiusKm: 9, location: "Colorado" },
  { name: "Jackson Hole", lat: 43.5828, lon: -110.8220, radiusKm: 12, location: "Wyoming" },
  { name: "Grand Targhee", lat: 43.7886, lon: -110.9581, radiusKm: 8, location: "Wyoming" },
  { name: "Big Sky", lat: 45.2847, lon: -111.4010, radiusKm: 14, location: "Montana" },
  { name: "Whitefish Mountain", lat: 48.4833, lon: -114.3547, radiusKm: 10, location: "Montana" },
  { name: "Sun Valley", lat: 43.6971, lon: -114.3517, radiusKm: 10, location: "Idaho" },
  { name: "Schweitzer", lat: 48.3679, lon: -116.6227, radiusKm: 8, location: "Idaho" },
  { name: "Taos Ski Valley", lat: 36.5960, lon: -105.4545, radiusKm: 8, location: "New Mexico" },
  { name: "Crystal Mountain", lat: 46.9355, lon: -121.4748, radiusKm: 10, location: "Washington" },
  { name: "Stevens Pass", lat: 47.7448, lon: -121.0890, radiusKm: 8, location: "Washington" },
  { name: "Mt. Baker", lat: 48.8570, lon: -121.6647, radiusKm: 8, location: "Washington" },
  { name: "Mt. Bachelor", lat: 43.9792, lon: -121.6886, radiusKm: 10, location: "Oregon" },
  { name: "Mt. Hood Meadows", lat: 45.3318, lon: -121.6652, radiusKm: 8, location: "Oregon" },
  { name: "Alyeska Resort", lat: 60.9705, lon: -149.0982, radiusKm: 8, location: "Alaska" },
  { name: "Stowe", lat: 44.5303, lon: -72.7814, radiusKm: 8, location: "Vermont" },
  { name: "Killington", lat: 43.6045, lon: -72.8201, radiusKm: 10, location: "Vermont" },
  { name: "Jay Peak", lat: 44.9379, lon: -72.5045, radiusKm: 7, location: "Vermont" },
  { name: "Sugarbush", lat: 44.1359, lon: -72.8943, radiusKm: 8, location: "Vermont" },
  { name: "Sugarloaf", lat: 45.0314, lon: -70.3131, radiusKm: 8, location: "Maine" },
  { name: "Sunday River", lat: 44.4734, lon: -70.8569, radiusKm: 8, location: "Maine" },
  { name: "Loon Mountain", lat: 44.0365, lon: -71.6214, radiusKm: 6, location: "New Hampshire" },
  { name: "Whiteface Mountain", lat: 44.3659, lon: -73.9026, radiusKm: 7, location: "New York" },

  // Canada
  { name: "Whistler Blackcomb", lat: 50.1163, lon: -122.9574, radiusKm: 16, location: "Canada" },
  { name: "Kicking Horse", lat: 51.2975, lon: -117.0480, radiusKm: 12, location: "Canada" },
  { name: "Fernie Alpine Resort", lat: 49.4628, lon: -115.0872, radiusKm: 12, location: "Canada" },
  { name: "Revelstoke", lat: 50.9584, lon: -118.1631, radiusKm: 12, location: "Canada" },
  { name: "Lake Louise", lat: 51.4419, lon: -116.1622, radiusKm: 12, location: "Canada" },
  { name: "Banff Sunshine", lat: 51.0790, lon: -115.7820, radiusKm: 10, location: "Canada" },
  { name: "Sun Peaks", lat: 50.8842, lon: -119.8861, radiusKm: 10, location: "Canada" },
  { name: "Big White", lat: 49.7258, lon: -118.9289, radiusKm: 10, location: "Canada" },
  { name: "Mont Tremblant", lat: 46.2121, lon: -74.5858, radiusKm: 10, location: "Canada" },
  { name: "Red Mountain", lat: 49.1044, lon: -117.8190, radiusKm: 8, location: "Canada" },
  { name: "Panorama", lat: 50.4602, lon: -116.2381, radiusKm: 10, location: "Canada" },

  // Europe
  { name: "Les Trois Vallées", lat: 45.3600, lon: 6.5700, radiusKm: 22, location: "France" },
  { name: "Chamonix", lat: 45.9237, lon: 6.8694, radiusKm: 15, location: "France" },
  { name: "Val d'Isère - Tignes", lat: 45.4480, lon: 6.9790, radiusKm: 15, location: "France" },
  { name: "Zermatt", lat: 46.0207, lon: 7.7491, radiusKm: 14, location: "Switzerland" },
  { name: "Verbier", lat: 46.0961, lon: 7.2286, radiusKm: 12, location: "Switzerland" },
  { name: "St. Moritz", lat: 46.4908, lon: 9.8355, radiusKm: 14, location: "Switzerland" },
  { name: "St. Anton", lat: 47.1296, lon: 10.2682, radiusKm: 14, location: "Austria" },
  { name: "Kitzbühel", lat: 47.4464, lon: 12.3921, radiusKm: 14, location: "Austria" },
  { name: "Ischgl", lat: 47.0133, lon: 10.2914, radiusKm: 12, location: "Austria" },
  { name: "Dolomiti Superski", lat: 46.5405, lon: 11.8550, radiusKm: 25, location: "Italy" },
  { name: "Cairngorm Mountain", lat: 57.1336, lon: -3.6683, radiusKm: 8, location: "United Kingdom" },
  { name: "Grandvalira", lat: 42.5422, lon: 1.7336, radiusKm: 14, location: "Andorra" },

  // Japan & Asia
  { name: "Niseko United", lat: 42.8626, lon: 140.6995, radiusKm: 14, location: "Japan" },
  { name: "Hakuba Valley", lat: 36.6982, lon: 137.8323, radiusKm: 18, location: "Japan" },
  { name: "Rusutsu", lat: 42.7524, lon: 140.9038, radiusKm: 10, location: "Japan" },
  { name: "Furano", lat: 43.3324, lon: 142.3578, radiusKm: 12, location: "Japan" },
  { name: "Naeba / Kagura", lat: 36.8240, lon: 138.7790, radiusKm: 14, location: "Japan" },
  { name: "Nozawa Onsen", lat: 36.9219, lon: 138.4454, radiusKm: 10, location: "Japan" },
  { name: "Shiga Kogen", lat: 36.7422, lon: 138.5133, radiusKm: 14, location: "Japan" },
  { name: "Myoko Kogen", lat: 36.8837, lon: 138.1812, radiusKm: 12, location: "Japan" },

  // New Zealand / Australia / South America
  { name: "Coronet Peak", lat: -44.9269, lon: 168.7362, radiusKm: 8, location: "New Zealand" },
  { name: "The Remarkables", lat: -45.0537, lon: 168.8134, radiusKm: 8, location: "New Zealand" },
  { name: "Cardrona", lat: -44.8736, lon: 168.9488, radiusKm: 10, location: "New Zealand" },
  { name: "Treble Cone", lat: -44.6345, lon: 168.8965, radiusKm: 10, location: "New Zealand" },
  { name: "Mt Hutt", lat: -43.4718, lon: 171.5364, radiusKm: 10, location: "New Zealand" },
  { name: "Perisher", lat: -36.4050, lon: 148.4114, radiusKm: 12, location: "Australia" },
  { name: "Thredbo", lat: -36.5045, lon: 148.3037, radiusKm: 10, location: "Australia" },
  { name: "Valle Nevado", lat: -33.3547, lon: -70.2498, radiusKm: 10, location: "Chile" },
  { name: "Portillo", lat: -32.8364, lon: -70.1296, radiusKm: 8, location: "Chile" },
  { name: "Cerro Catedral", lat: -41.1645, lon: -71.4408, radiusKm: 10, location: "Argentina" },
];

/** Canonicalize resort name variants into consistent official resort names. */
export function normalizeResortName(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const lower = s.toLowerCase();
  if (
    lower === "palisades" ||
    lower === "palisades tahoe" ||
    lower === "palisades tahoe olympic valley" ||
    lower === "palisades tahoe alpine meadows" ||
    lower === "palisades tahoe - olympic valley" ||
    lower === "palisades tahoe - alpine meadows" ||
    lower === "squaw valley" ||
    lower === "alpine meadows"
  ) {
    return "Palisades Tahoe";
  }
  if (
    lower === "northstar" ||
    lower === "northstar california" ||
    lower === "northstar california resort" ||
    lower === "northstar at tahoe" ||
    lower === "northstar at tahoe resort"
  ) {
    return "Northstar California";
  }
  if (lower === "heavenly" || lower === "heavenly mountain resort" || lower === "heavenly ski resort") return "Heavenly";
  if (lower === "kirkwood" || lower === "kirkwood mountain" || lower === "kirkwood mountain resort") return "Kirkwood";
  if (
    lower === "park city" ||
    lower === "park city mountain" ||
    lower === "park city mountain resort" ||
    lower === "canyons village"
  ) {
    return "Park City";
  }
  if (lower === "alta" || lower === "alta ski area") return "Alta";
  if (lower === "snowbird" || lower === "snowbird ski and summer resort" || lower === "snowbird ski resort") {
    return "Snowbird";
  }
  if (lower === "solitude" || lower === "solitude mountain resort") return "Solitude";
  if (lower === "brighton" || lower === "brighton resort" || lower === "brighton ski resort") return "Brighton";
  if (lower === "deer valley" || lower === "deer valley resort") return "Deer Valley";
  if (
    lower === "whistler" ||
    lower === "whistler blackcomb" ||
    lower === "whistler mountain" ||
    lower === "blackcomb mountain"
  ) {
    return "Whistler Blackcomb";
  }
  if (
    lower === "les 3 vallees" ||
    lower === "les 3 vallées" ||
    lower === "les trois vallees" ||
    lower === "les trois vallées" ||
    lower === "3 vallees" ||
    lower === "val thorens" ||
    lower === "méribel" ||
    lower === "meribel" ||
    lower === "courchevel" ||
    lower === "les menuires"
  ) {
    return "Les Trois Vallées";
  }
  if (lower === "fernie" || lower === "fernie alpine" || lower === "fernie alpine resort") {
    return "Fernie Alpine Resort";
  }
  if (
    lower === "kicking horse" ||
    lower === "kicking horse resort" ||
    lower === "kicking horse mountain resort"
  ) {
    return "Kicking Horse";
  }
  if (lower === "coronet peak" || lower === "coronet peak ski area" || lower === "coronet peak ski field") {
    return "Coronet Peak";
  }
  if (lower === "mammoth" || lower === "mammoth mountain" || lower === "mammoth mountain ski area") {
    return "Mammoth Mountain";
  }
  if (lower === "boreal" || lower === "boreal mountain" || lower === "boreal mountain resort") {
    return "Boreal Mountain";
  }
  if (lower === "cairngorm" || lower === "cairngorm mountain") return "Cairngorm Mountain";
  if (lower === "naeba-kagura" || lower === "naeba / kagura" || lower === "naeba") return "Naeba / Kagura";
  if (lower === "niseko" || lower === "niseko united") return "Niseko United";
  if (lower === "hakuba" || lower === "hakuba valley") return "Hakuba Valley";
  if (lower === "zermatt" || lower === "zermatt matterhorn") return "Zermatt";
  if (lower === "backcountry" || lower === "oob" || lower === "out of bounds" || lower === "out-of-bounds") {
    return "Backcountry";
  }
  return s;
}

/** Resolve display label for a resort: user alias (if configured) -> official resort name. */
export function formatResortName(
  raw?: string | null,
  aliases?: Record<string, string>,
): string {
  if (!raw) return "";
  const official = normalizeResortName(raw);
  if (!official) return "";
  const alias = aliases?.[official]?.trim() || aliases?.[raw.trim()]?.trim();
  return alias || official;
}

export interface ResortSplitEntry {
  /** Normalized official resort name (e.g. "Snowbird", "Alta", "Backcountry"). */
  resort: string;
  /** Share of the session (0..1, sums to 1 across entries). */
  fraction: number;
}

/**
 * Resolve the effective multi-resort breakdown for a session record.
 * - If `resortSplits` is defined (user manually edited):
 *   - `resortSplits.length < 2` explicitly overrides any auto OSM split back to single-resort (`null`).
 *   - `resortSplits.length >= 2` returns the manual split (reusing exact OSM sub-metrics when unchanged,
 *     otherwise scaling session totals by `fraction`).
 * - If `resortSplits` is undefined (auto mode): returns `trailAnalysis.resortBreakdown` when >= 2 entries.
 */
export function resolveSessionResortShares(rec: {
  resort?: string;
  resortSplits?: readonly ResortSplitEntry[];
  trailAnalysis?: {
    resortBreakdown?: readonly {
      resort: string;
      fraction: number;
      durationSec: number;
      skiTimeSec: number;
      liftTimeSec: number;
      verticalDropM: number;
      skiDistanceM: number;
      runs: number;
      lifts: number;
    }[];
  };
  totalDuration?: number;
  timeSkiing?: number;
  timeOnLift?: number;
  totalVerticalDrop?: number;
  skiDistance?: number;
  runCount?: number;
  liftCount?: number;
}): {
  resort: string;
  fraction: number;
  durationSec: number;
  skiTimeSec: number;
  liftTimeSec: number;
  verticalDropM: number;
  skiDistanceM: number;
  runs: number;
  lifts: number;
}[] | null {
  if (rec.resortSplits !== undefined) {
    const cleaned = rec.resortSplits
      .map((s) => ({ resort: normalizeResortName(s.resort), fraction: Math.max(0, s.fraction) }))
      .filter((s) => s.resort && s.fraction > 0);
    if (cleaned.length < 2) return null;
    const total = cleaned.reduce((acc, s) => acc + s.fraction, 0);
    if (total <= 0) return null;
    const auto = rec.trailAnalysis?.resortBreakdown;
    const totalDur = rec.totalDuration ?? 0;
    const totalSki = rec.timeSkiing ?? 0;
    const totalLift = rec.timeOnLift ?? 0;
    const totalVert = rec.totalVerticalDrop ?? 0;
    const totalDist = rec.skiDistance ?? 0;
    const totalRuns = rec.runCount ?? 0;
    const totalLifts = rec.liftCount ?? 0;
    return cleaned
      .map((s) => {
        const frac = s.fraction / total;
        const autoHit = auto?.find(
          (b) => normalizeResortName(b.resort) === s.resort && Math.abs(b.fraction - frac) < 0.005,
        );
        if (autoHit) return { ...autoHit, resort: s.resort, fraction: frac };
        return {
          resort: s.resort,
          fraction: frac,
          durationSec: totalDur * frac,
          skiTimeSec: totalSki * frac,
          liftTimeSec: totalLift * frac,
          verticalDropM: totalVert * frac,
          skiDistanceM: totalDist * frac,
          runs: Math.round(totalRuns * frac),
          lifts: Math.round(totalLifts * frac),
        };
      })
      .sort((a, b) => b.fraction - a.fraction);
  }
  const auto = rec.trailAnalysis?.resortBreakdown;
  if (auto && auto.length >= 2) {
    return auto.map((b) => ({ ...b, resort: normalizeResortName(b.resort) }));
  }
  return null;
}

/**
 * Format a session's resort label. When a session spans 2+ resorts via
 * `resortBreakdown`, show each resort with rounded percentage shares summing to 100%
 * (e.g. "Snowbird 82% / Alta 18%"). Otherwise fall back to `formatResortName`.
 */
export function formatResortSplit(
  resort?: string | null,
  resortBreakdown?: readonly { resort: string; fraction: number }[] | null,
  aliases?: Record<string, string>,
): string {
  if (resortBreakdown && resortBreakdown.length >= 2) {
    const sorted = [...resortBreakdown].sort((a, b) => b.fraction - a.fraction);
    const total = sorted.reduce((s, r) => s + Math.max(0, r.fraction), 0);
    if (total > 0) {
      // Largest-remainder rounding so displayed integer percentages always sum to 100%.
      const exact = sorted.map((r) => (Math.max(0, r.fraction) / total) * 100);
      const floors = exact.map((x) => Math.floor(x));
      let rem = 100 - floors.reduce((s, x) => s + x, 0);
      const order = exact
        .map((x, i) => ({ i, frac: x - floors[i] }))
        .sort((a, b) => b.frac - a.frac);
      for (let k = 0; k < rem && k < order.length; k++) {
        floors[order[k].i] += 1;
      }
      return sorted
        .map((r, i) => `${formatResortName(r.resort, aliases)} ${floors[i]}%`)
        .join(" / ");
    }
  }
  return formatResortName(resort, aliases);
}

/**
 * Extract resort name from Slopes-style titles like:
 * - "Nov 29, 2026 - Palisades"
 * - "January 24 2026 - Northstar California Resort"
 */
export function extractResortFromName(name?: string): string | undefined {
  if (!name) return undefined;
  const cleaned = name.replace(/\.gpx$/i, "").trim();
  const m = cleaned.match(
    /^(?:[A-Z][a-z]{2,8}\s+\d{1,2},?\s+\d{4}|\d{4}-\d{2}-\d{2})\s*[-–—]\s*(.+)$/,
  );
  if (m && m[1].trim()) {
    return normalizeResortName(m[1]);
  }
  return undefined;
}

/** Look up approximate coordinates for a known resort name (useful for weather backfill on manual days). */
export function lookupResortCoords(resort?: string | null): { lat: number; lon: number } | null {
  if (!resort) return null;
  const official = normalizeResortName(resort).toLowerCase();
  const hit = KNOWN_RESORTS.find((r) => r.name.toLowerCase() === official);
  return hit ? { lat: hit.lat, lon: hit.lon } : null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Look up the built-in location (US state or country) for a known resort name or sidecountry variant. */
export function lookupDefaultResortLocation(resort?: string | null): string {
  if (!resort) return "";
  const official = normalizeResortName(resort).toLowerCase();
  if (!official) return "";
  const exact = KNOWN_RESORTS.find((r) => r.name.toLowerCase() === official);
  if (exact) return exact.location;

  // Match sidecountry/backcountry sub-names like "Kirkwood Sidecountry" -> "Kirkwood" ("California").
  let best: KnownResort | null = null;
  for (const r of KNOWN_RESORTS) {
    const lower = r.name.toLowerCase();
    if (lower.length < 4 || official.length <= lower.length) continue;
    const re = new RegExp(`(?:^|[\\s/\\-])${escapeRegExp(lower)}(?:$|[\\s/\\-])`);
    if (re.test(official) && (!best || lower.length > best.name.length)) {
      best = r;
    }
  }
  return best?.location ?? "";
}

/**
 * Resolve a resort's display location (US state or country):
 * user override (if configured) -> built-in catalog lookup -> "".
 */
export function resolveResortLocation(
  resort?: string | null,
  overrides?: Record<string, string>,
): string {
  if (!resort) return "";
  const official = normalizeResortName(resort);
  if (!official) return "";
  const override = overrides?.[official]?.trim() || overrides?.[resort.trim()]?.trim();
  if (override) return override;
  return lookupDefaultResortLocation(official);
}

/** Match resort from name first, then fall back to nearest known resort coordinate. */
export function detectResort(
  lat: number,
  lon: number,
  trackName?: string,
  fileName?: string,
): string | undefined {
  const fromTitle = extractResortFromName(trackName) ?? extractResortFromName(fileName);
  if (fromTitle) return fromTitle;

  let best: KnownResort | null = null;
  let bestDistM = Infinity;
  for (const r of KNOWN_RESORTS) {
    const d = haversine(lat, lon, r.lat, r.lon);
    const maxM = (r.radiusKm ?? 12) * 1000;
    if (d <= maxM && d < bestDistM) {
      bestDistM = d;
      best = r;
    }
  }
  return best?.name;
}

/** Use a bounded sample across the whole outing. A ridge may be closer to
 * another resort's base than to the one the skier actually used. */
export function detectTrackResort(
  fixes: readonly { lat: number; lon: number }[],
  trackName?: string,
  fileName?: string,
): string | undefined {
  const fromTitle = extractResortFromName(trackName) ?? extractResortFromName(fileName);
  if (fromTitle) return fromTitle;

  const samples = Math.min(21, fixes.length);
  const votes = new Map<string, number>();
  let best: string | undefined;
  let most = 0;
  for (let i = 0; i < samples; i++) {
    const fix = fixes[Math.floor(((i + 0.5) * fixes.length) / samples)];
    const name = detectResort(fix.lat, fix.lon);
    if (!name) continue;
    const count = (votes.get(name) ?? 0) + 1;
    votes.set(name, count);
    if (count > most) {
      best = name;
      most = count;
    }
  }
  return best;
}

/**
 * Derive a northern-hemisphere ski season label (Sep–Aug), e.g.
 * Dec 2025 or Aug 2026 -> "2025-26"; Nov 2026 -> "2026-27".
 */
export function deriveSeason(epochMs: number, tzOffsetMinutes = 0): string {
  const d = new Date(epochMs + tzOffsetMinutes * 60_000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1; // 1..12
  const startYear = month >= 9 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endShort}`;
}
