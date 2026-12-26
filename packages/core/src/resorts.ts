import { haversine } from "./analysis/geo";

interface KnownResort {
  name: string;
  lat: number;
  lon: number;
  radiusKm?: number;
}

/**
 * Built-in catalog of popular ski resorts for auto-tagging GPX files that do
 * not carry a resort name (such as Ski Tracks exports).
 */
const KNOWN_RESORTS: KnownResort[] = [
  // Lake Tahoe / California
  { name: "Palisades Tahoe", lat: 39.1968, lon: -120.2357, radiusKm: 10 },
  { name: "Northstar California", lat: 39.2746, lon: -120.1211, radiusKm: 10 },
  { name: "Heavenly", lat: 38.9353, lon: -119.9400, radiusKm: 12 },
  { name: "Kirkwood", lat: 38.6848, lon: -120.0652, radiusKm: 10 },
  { name: "Sierra-at-Tahoe", lat: 38.8003, lon: -120.0809, radiusKm: 8 },
  { name: "Sugar Bowl", lat: 39.3042, lon: -120.3358, radiusKm: 8 },
  { name: "Mammoth Mountain", lat: 37.6308, lon: -119.0326, radiusKm: 14 },
  { name: "Mt. Rose", lat: 39.3282, lon: -119.8856, radiusKm: 8 },
  { name: "Boreal Mountain", lat: 39.3328, lon: -120.3470, radiusKm: 4 },
  { name: "Castle Peak Trailhead", lat: 39.3408, lon: -120.3446, radiusKm: 5 },

  // Utah / Rockies / PNW
  { name: "Park City", lat: 40.6514, lon: -111.5080, radiusKm: 8 },
  { name: "Park City", lat: 40.6854, lon: -111.5562, radiusKm: 6 }, // Canyons Village
  { name: "Deer Valley", lat: 40.6374, lon: -111.4783, radiusKm: 4 },
  { name: "Snowbird", lat: 40.5830, lon: -111.6508, radiusKm: 4.5 },
  { name: "Alta", lat: 40.5884, lon: -111.6386, radiusKm: 4.5 },
  { name: "Solitude", lat: 40.6199, lon: -111.5919, radiusKm: 3.5 },
  { name: "Brighton", lat: 40.5980, lon: -111.5832, radiusKm: 3.5 },
  { name: "Vail", lat: 39.6403, lon: -106.3742, radiusKm: 12 },
  { name: "Beaver Creek", lat: 39.6042, lon: -106.5165, radiusKm: 9 },
  { name: "Breckenridge", lat: 39.4817, lon: -106.0384, radiusKm: 10 },
  { name: "Keystone", lat: 39.6042, lon: -105.9542, radiusKm: 10 },
  { name: "Arapahoe Basin", lat: 39.6426, lon: -105.8719, radiusKm: 6 },
  { name: "Copper Mountain", lat: 39.5022, lon: -106.1497, radiusKm: 9 },
  { name: "Winter Park", lat: 39.8868, lon: -105.7625, radiusKm: 10 },
  { name: "Steamboat", lat: 40.4572, lon: -106.8045, radiusKm: 12 },
  { name: "Aspen Snowmass", lat: 39.2084, lon: -106.9490, radiusKm: 15 },
  { name: "Jackson Hole", lat: 43.5828, lon: -110.8220, radiusKm: 12 },
  { name: "Big Sky", lat: 45.2847, lon: -111.4010, radiusKm: 14 },
  { name: "Crystal Mountain", lat: 46.9355, lon: -121.4748, radiusKm: 10 },
  { name: "Stevens Pass", lat: 47.7448, lon: -121.0890, radiusKm: 8 },
  { name: "Mt. Bachelor", lat: 43.9792, lon: -121.6886, radiusKm: 10 },

  // Canada
  { name: "Whistler Blackcomb", lat: 50.1163, lon: -122.9574, radiusKm: 16 },
  { name: "Kicking Horse", lat: 51.2975, lon: -117.0480, radiusKm: 12 },
  { name: "Fernie Alpine Resort", lat: 49.4628, lon: -115.0872, radiusKm: 12 },
  { name: "Revelstoke", lat: 50.9584, lon: -118.1631, radiusKm: 12 },
  { name: "Lake Louise", lat: 51.4419, lon: -116.1622, radiusKm: 12 },
  { name: "Banff Sunshine", lat: 51.0790, lon: -115.7820, radiusKm: 10 },
  { name: "Sun Peaks", lat: 50.8842, lon: -119.8861, radiusKm: 10 },
  { name: "Big White", lat: 49.7258, lon: -118.9289, radiusKm: 10 },

  // Europe (Alps)
  { name: "Les Trois Vallées", lat: 45.3600, lon: 6.5700, radiusKm: 22 },
  { name: "Chamonix", lat: 45.9237, lon: 6.8694, radiusKm: 15 },
  { name: "Val d'Isère - Tignes", lat: 45.4480, lon: 6.9790, radiusKm: 15 },
  { name: "Zermatt", lat: 46.0207, lon: 7.7491, radiusKm: 14 },
  { name: "Verbier", lat: 46.0961, lon: 7.2286, radiusKm: 12 },
  { name: "St. Anton", lat: 47.1296, lon: 10.2682, radiusKm: 14 },
  { name: "Dolomiti Superski", lat: 46.5405, lon: 11.8550, radiusKm: 25 },
  { name: "Cairngorm Mountain", lat: 57.1336, lon: -3.6683, radiusKm: 8 },

  // Japan
  { name: "Niseko United", lat: 42.8626, lon: 140.6995, radiusKm: 14 },
  { name: "Hakuba Valley", lat: 36.6982, lon: 137.8323, radiusKm: 18 },
  { name: "Rusutsu", lat: 42.7524, lon: 140.9038, radiusKm: 10 },
  { name: "Furano", lat: 43.3324, lon: 142.3578, radiusKm: 12 },
  { name: "Naeba / Kagura", lat: 36.8240, lon: 138.7790, radiusKm: 14 },

  // New Zealand / Australia
  { name: "Coronet Peak", lat: -44.9269, lon: 168.7362, radiusKm: 8 },
  { name: "The Remarkables", lat: -45.0537, lon: 168.8134, radiusKm: 8 },
  { name: "Cardrona", lat: -44.8736, lon: 168.9488, radiusKm: 10 },
  { name: "Treble Cone", lat: -44.6345, lon: 168.8965, radiusKm: 10 },
  { name: "Mt Hutt", lat: -43.4718, lon: 171.5364, radiusKm: 10 },
  { name: "Perisher", lat: -36.4050, lon: 148.4114, radiusKm: 12 },
  { name: "Thredbo", lat: -36.5045, lon: 148.3037, radiusKm: 10 },
];

/** Canonicalize resort name variants into consistent official resort names. */
export function normalizeResortName(raw: string): string {
  const s = raw.trim();
  if (!s) return "";
  const lower = s.toLowerCase();
  if (lower === "palisades" || lower === "palisades tahoe" || lower === "squaw valley" || lower === "alpine meadows") {
    return "Palisades Tahoe";
  }
  if (lower === "northstar" || lower === "northstar california" || lower === "northstar california resort") {
    return "Northstar California";
  }
  if (lower === "heavenly" || lower === "heavenly mountain resort") return "Heavenly";
  if (lower === "kirkwood" || lower === "kirkwood mountain resort") return "Kirkwood";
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
  if (lower === "kicking horse" || lower === "kicking horse mountain resort") return "Kicking Horse";
  if (lower === "mammoth" || lower === "mammoth mountain") return "Mammoth Mountain";
  if (lower === "boreal" || lower === "boreal mountain") return "Boreal Mountain";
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
