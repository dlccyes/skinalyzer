import { useEffect, useMemo, useState } from "react";
import {
  computeResortRatingSummary,
  formatRatingScore,
  PERSONAL_RATING_DESCRIPTION,
  RESORT_RATING_CATEGORIES,
  sanitizeResortRating,
  WEIGHTED_AVERAGE_DESCRIPTION,
  type ResortRating,
  type ResortRatingCategory,
} from "../data/resortRatings";

interface ResortRatingCardProps {
  rating?: ResortRating;
  onSave: (next: ResortRating | undefined) => Promise<void>;
}

function ratingTierClass(score: number | null): string {
  if (score === null) return "";
  if (score >= 8) return "rating-high";
  if (score >= 6) return "rating-mid";
  return "rating-low";
}

function parseDraftNumber(raw: string, decimals: 0 | 1): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return undefined;
  const clamped = Math.min(10, Math.max(0, n));
  return decimals === 0 ? Math.round(clamped) : Math.round(clamped * 10) / 10;
}

export function ResortRatingCard({ rating, onSave }: ResortRatingCardProps) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [personalDraft, setPersonalDraft] = useState("");
  const [scoreDrafts, setScoreDrafts] = useState<Record<ResortRatingCategory, string>>(() =>
    Object.fromEntries(RESORT_RATING_CATEGORIES.map((c) => [c.key, ""])) as Record<ResortRatingCategory, string>,
  );

  const hydrateDrafts = (src?: ResortRating) => {
    setPersonalDraft(src?.personal != null ? src.personal.toFixed(1) : "");
    const next = {} as Record<ResortRatingCategory, string>;
    for (const c of RESORT_RATING_CATEGORIES) {
      const v = src?.scores?.[c.key];
      next[c.key] = v != null ? String(v) : "";
    }
    setScoreDrafts(next);
  };

  useEffect(() => {
    if (!editing) hydrateDrafts(rating);
  }, [rating, editing]);

  const draftRating = useMemo<ResortRating | undefined>(() => {
    const scores: Partial<Record<ResortRatingCategory, number>> = {};
    for (const c of RESORT_RATING_CATEGORIES) {
      const parsed = parseDraftNumber(scoreDrafts[c.key] ?? "", 0);
      if (parsed !== undefined) scores[c.key] = parsed;
    }
    return sanitizeResortRating({
      personal: parseDraftNumber(personalDraft, 1),
      scores,
    });
  }, [personalDraft, scoreDrafts]);

  const activeRating = editing ? draftRating : rating;
  const summary = useMemo(() => computeResortRatingSummary(activeRating), [activeRating]);

  const handleOpenEdit = () => {
    hydrateDrafts(rating);
    setEditing(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(draftRating);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const stepPersonal = (delta: number) => {
    const cur = parseDraftNumber(personalDraft, 1);
    const next = cur === undefined ? (delta > 0 ? 5.0 : 0.0) : Math.min(10, Math.max(0, Math.round((cur + delta) * 10) / 10));
    setPersonalDraft(next.toFixed(1));
  };

  const stepCategory = (key: ResortRatingCategory, delta: number) => {
    setScoreDrafts((prev) => {
      const cur = parseDraftNumber(prev[key] ?? "", 0);
      const next = cur === undefined ? (delta > 0 ? 5 : 0) : Math.min(10, Math.max(0, cur + delta));
      return { ...prev, [key]: String(next) };
    });
  };

  const setCategoryValue = (key: ResortRatingCategory, val: string) => {
    setScoreDrafts((prev) => ({ ...prev, [key]: val }));
  };

  return (
    <div className="card resort-rating-card" data-jump="Rating">
      <div className="panel-title">
        <span>Resort Rating</span>
        <span className="count">
          {summary.filledCount > 0
            ? `${summary.filledCount}/${summary.totalCount} categories`
            : summary.personal !== null
              ? "Personal only"
              : "Unrated"}
        </span>
        {!editing && (
          <button
            type="button"
            className="btn btn-xs btn-ghost trail-refresh-btn"
            onClick={handleOpenEdit}
          >
            {summary.hasAny ? "Edit rating" : "+ Rate resort"}
          </button>
        )}
      </div>

      {/* Headline summary scores */}
      <div className="rating-summary-strip">
        <div className="rating-kpi" title={WEIGHTED_AVERAGE_DESCRIPTION}>
          <div className={`rating-kpi-val ${ratingTierClass(summary.weightedAverage)}`}>
            {formatRatingScore(summary.weightedAverage)}
          </div>
          <div className="rating-kpi-lbl">Weighted Avg</div>
          <div className="rating-kpi-sub">
            {summary.filledCount > 0 && summary.filledCount < summary.totalCount
              ? `${summary.filledCount}/${summary.totalCount} rated`
              : "Weighted formula"}
          </div>
        </div>
        <div className="rating-kpi" title={PERSONAL_RATING_DESCRIPTION}>
          <div className={`rating-kpi-val ${ratingTierClass(summary.personal)}`}>
            {formatRatingScore(summary.personal)}
          </div>
          <div className="rating-kpi-lbl">Personal</div>
          <div className="rating-kpi-sub">Want to ski it</div>
        </div>
        <div className="rating-kpi" title="Unweighted mean of rated categories">
          <div className={`rating-kpi-val ${ratingTierClass(summary.average)}`}>
            {formatRatingScore(summary.average)}
          </div>
          <div className="rating-kpi-lbl">Average</div>
          <div className="rating-kpi-sub">Unweighted</div>
        </div>
      </div>

      {editing ? (
        <div className="rating-editor">
          {/* Personal rating input */}
          <div className="rating-edit-personal">
            <div className="rating-edit-cat-info">
              <span className="rating-edit-cat-name">Personal Rating</span>
              <span className="rating-edit-cat-desc">{PERSONAL_RATING_DESCRIPTION}</span>
            </div>
            <div className="rating-stepper">
              <button
                type="button"
                className="btn btn-xs btn-ghost rating-step-btn"
                aria-label="Decrease personal rating"
                onClick={() => stepPersonal(-0.5)}
              >
                −
              </button>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={10}
                step={0.5}
                className="rating-num-input"
                aria-label="Personal Rating (0 to 10)"
                placeholder="—"
                value={personalDraft}
                onChange={(e) => setPersonalDraft(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-xs btn-ghost rating-step-btn"
                aria-label="Increase personal rating"
                onClick={() => stepPersonal(0.5)}
              >
                +
              </button>
              {personalDraft !== "" && (
                <button
                  type="button"
                  className="btn btn-xs btn-ghost rating-clear-btn"
                  aria-label="Clear personal rating"
                  onClick={() => setPersonalDraft("")}
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* 11 weighted category inputs */}
          <div className="rating-edit-grid">
            {RESORT_RATING_CATEGORIES.map((cat) => {
              const raw = scoreDrafts[cat.key] ?? "";
              const num = parseDraftNumber(raw, 0);
              const pctWeight = Math.round(cat.weight * 100);
              return (
                <div key={cat.key} className="rating-edit-row">
                  <div className="rating-edit-row-top">
                    <div className="rating-edit-cat-info">
                      <span className="rating-edit-cat-name">
                        {cat.label}
                        <span className="rating-weight-pill">{pctWeight}%</span>
                      </span>
                      {cat.description && (
                        <span className="rating-edit-cat-desc">{cat.description}</span>
                      )}
                    </div>
                    <div className="rating-stepper">
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost rating-step-btn"
                        aria-label={`Decrease ${cat.label}`}
                        onClick={() => stepCategory(cat.key, -1)}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={10}
                        step={1}
                        className="rating-num-input"
                        aria-label={`${cat.label} (0 to 10)`}
                        placeholder="—"
                        value={raw}
                        onChange={(e) => setCategoryValue(cat.key, e.target.value)}
                      />
                      <button
                        type="button"
                        className="btn btn-xs btn-ghost rating-step-btn"
                        aria-label={`Increase ${cat.label}`}
                        onClick={() => stepCategory(cat.key, 1)}
                      >
                        +
                      </button>
                      {raw !== "" && (
                        <button
                          type="button"
                          className="btn btn-xs btn-ghost rating-clear-btn"
                          aria-label={`Clear ${cat.label}`}
                          onClick={() => setCategoryValue(cat.key, "")}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10}
                    step={1}
                    className="rating-slider"
                    aria-label={`${cat.label} slider`}
                    value={num ?? 0}
                    onChange={(e) => setCategoryValue(cat.key, e.target.value)}
                  />
                </div>
              );
            })}
          </div>

          <div className="rating-edit-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={saving}
              onClick={handleSave}
            >
              {saving ? "Saving…" : "Save rating"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              disabled={saving}
              onClick={() => {
                hydrateDrafts(rating);
                setEditing(false);
              }}
            >
              Cancel
            </button>
            {summary.hasAny && (
              <button
                type="button"
                className="btn btn-sm btn-ghost rating-reset-btn"
                disabled={saving}
                onClick={() => {
                  setPersonalDraft("");
                  setScoreDrafts(
                    Object.fromEntries(RESORT_RATING_CATEGORIES.map((c) => [c.key, ""])) as Record<
                      ResortRatingCategory,
                      string
                    >,
                  );
                }}
              >
                Clear all
              </button>
            )}
          </div>
        </div>
      ) : summary.hasAny ? (
        <div className="rating-bars-grid">
          {RESORT_RATING_CATEGORIES.map((cat) => {
            const val = rating?.scores?.[cat.key];
            const pctWeight = Math.round(cat.weight * 100);
            const widthPct = val != null ? Math.max(0, Math.min(100, val * 10)) : 0;
            return (
              <div key={cat.key} className="rating-bar-item" title={cat.description}>
                <div className="rating-bar-head">
                  <span className="rating-bar-label">
                    {cat.label}
                    <span className="rating-weight-pill">{pctWeight}%</span>
                  </span>
                  <span className={`rating-bar-val ${ratingTierClass(val ?? null)}`}>
                    {val != null ? val : "—"}
                  </span>
                </div>
                <div className="rating-bar-track" aria-hidden="true">
                  {val != null && (
                    <div
                      className={`rating-bar-fill ${ratingTierClass(val)}`}
                      style={{ width: `${widthPct}%` }}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rating-empty-hint">
          No scores yet. Click <b>+ Rate resort</b> to score Scenery, Expert Terrain, Snow Quality, and more.
        </div>
      )}
    </div>
  );
}
