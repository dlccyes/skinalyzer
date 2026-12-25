export type ResortRatingCategory =
  | "scenery"
  | "expertTerrain"
  | "terrainVariety"
  | "snowQuality"
  | "effectiveSize"
  | "navigation"
  | "lifts"
  | "crowds"
  | "lodges"
  | "village"
  | "town";

export interface ResortRatingCategoryMeta {
  key: ResortRatingCategory;
  label: string;
  shortLabel: string;
  weight: number;
  description?: string;
}

/**
 * Exact category definitions and weights ported from Airtable Skiing -> Ski Resorts (Ratings view).
 * Weights sum to 1.00 (100%).
 */
export const RESORT_RATING_CATEGORIES: readonly ResortRatingCategoryMeta[] = [
  { key: "scenery", label: "Scenery", shortLabel: "Scenery", weight: 0.30 },
  { key: "expertTerrain", label: "Expert Terrain", shortLabel: "Expert", weight: 0.25 },
  { key: "terrainVariety", label: "Terrain Variety", shortLabel: "Variety", weight: 0.10 },
  { key: "snowQuality", label: "Snow Quality", shortLabel: "Snow", weight: 0.08 },
  { key: "effectiveSize", label: "Effective Size", shortLabel: "Size", weight: 0.08 },
  { key: "navigation", label: "Navigation", shortLabel: "Nav", weight: 0.05 },
  { key: "lifts", label: "Lifts", shortLabel: "Lifts", weight: 0.03 },
  {
    key: "crowds",
    label: "Crowds",
    shortLabel: "Crowds",
    weight: 0.07,
    description: "Overall subjective feel",
  },
  { key: "lodges", label: "Lodges", shortLabel: "Lodges", weight: 0.01 },
  { key: "village", label: "Village", shortLabel: "Village", weight: 0.01 },
  { key: "town", label: "Town", shortLabel: "Town", weight: 0.02 },
] as const;

export const PERSONAL_RATING_DESCRIPTION = "Pretty much how much I want to ski it";
export const WEIGHTED_AVERAGE_DESCRIPTION = "Weighted average by personal category weights";

export interface ResortRating {
  /** Personal overall score (0–10, 1 decimal place). */
  personal?: number;
  /** Category sub-scores (0–10 integer, optional/blank allowed). */
  scores?: Partial<Record<ResortRatingCategory, number>>;
}

export interface ResortRatingSummary {
  personal: number | null;
  /**
   * Exact Airtable Weighted Average formula: sum(weight_i * (score_i ?? 0)),
   * or null when no category sub-scores have been entered.
   */
  weightedAverage: number | null;
  /** Unweighted arithmetic mean of filled category sub-scores, or null if none filled. */
  average: number | null;
  /** Number of filled category sub-scores (0..11). */
  filledCount: number;
  /** Total number of rating categories (11). */
  totalCount: number;
  /** True if either personal rating or at least one category sub-score is set. */
  hasAny: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function sanitizeResortRating(rating?: ResortRating | null): ResortRating | undefined {
  if (!rating || typeof rating !== "object") return undefined;
  let personal: number | undefined;
  if (typeof rating.personal === "number" && Number.isFinite(rating.personal)) {
    personal = Math.round(clamp(rating.personal, 0, 10) * 10) / 10;
  }
  const scores: Partial<Record<ResortRatingCategory, number>> = {};
  let scoreCount = 0;
  if (rating.scores && typeof rating.scores === "object") {
    for (const cat of RESORT_RATING_CATEGORIES) {
      const raw = rating.scores[cat.key];
      if (typeof raw === "number" && Number.isFinite(raw)) {
        scores[cat.key] = Math.round(clamp(raw, 0, 10));
        scoreCount++;
      }
    }
  }
  if (personal === undefined && scoreCount === 0) return undefined;
  const out: ResortRating = {};
  if (personal !== undefined) out.personal = personal;
  if (scoreCount > 0) out.scores = scores;
  return out;
}

export function computeResortRatingSummary(rating?: ResortRating | null): ResortRatingSummary {
  const totalCount = RESORT_RATING_CATEGORIES.length;
  const personal =
    typeof rating?.personal === "number" && Number.isFinite(rating.personal)
      ? Math.round(clamp(rating.personal, 0, 10) * 10) / 10
      : null;

  let weightedSum = 0;
  let rawSum = 0;
  let filledCount = 0;
  const scores = rating?.scores;
  if (scores) {
    for (const cat of RESORT_RATING_CATEGORIES) {
      const raw = scores[cat.key];
      if (typeof raw === "number" && Number.isFinite(raw)) {
        const val = clamp(raw, 0, 10);
        weightedSum += cat.weight * val;
        rawSum += val;
        filledCount++;
      }
    }
  }

  return {
    personal,
    weightedAverage: filledCount > 0 ? weightedSum : null,
    average: filledCount > 0 ? rawSum / filledCount : null,
    filledCount,
    totalCount,
    hasAny: personal !== null || filledCount > 0,
  };
}

export function formatRatingScore(value: number | null): string {
  return value === null ? "—" : value.toFixed(1);
}

/**
 * Matches Airtable Ratings view sort: Weighted Average descending, then Personal Rating descending.
 * Unrated resorts sort after rated ones.
 */
export function compareResortRatings(a: ResortRatingSummary, b: ResortRatingSummary): number {
  const aw = a.weightedAverage ?? -1;
  const bw = b.weightedAverage ?? -1;
  if (bw !== aw) return bw - aw;
  const ap = a.personal ?? -1;
  const bp = b.personal ?? -1;
  return bp - ap;
}
