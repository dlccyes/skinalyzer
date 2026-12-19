import { useState, type ReactNode } from "react";
import type { SessionTrailAnalysis, UnitFormatter } from "@skinalyzer/core";
import { DIFFICULTY_META, formatDuration, formatDurationHM } from "@skinalyzer/core";

export interface TrailBreakdownPanelProps {
  analysis: SessionTrailAnalysis | null;
  status?: "idle" | "loading" | "ready" | "error";
  fmt: UnitFormatter;
  onRefresh?: () => void;
  /** Optional subtitle next to the title (defaults to "Weighted by skiing time"). */
  subtitle?: string;
  /** Optional action button/element placed on the right of the header. */
  actionSlot?: ReactNode;
  /** Omit outer card wrapper when embedded inside an existing dashboard panel. */
  flat?: boolean;
  /** Collapse the Top Trails & Lifts lists by default (keeps difficulty bar visible). */
  defaultListsCollapsed?: boolean;
}

export function TrailBreakdownPanel({
  analysis,
  status = "idle",
  fmt,
  onRefresh,
  subtitle = "Weighted by skiing time",
  actionSlot,
  flat = false,
  defaultListsCollapsed = false,
}: TrailBreakdownPanelProps) {
  const [showAllTrails, setShowAllTrails] = useState(false);
  const [listsOpen, setListsOpen] = useState(!defaultListsCollapsed);

  if (status === "idle" && !analysis && !actionSlot) return null;

  const wrapperClass = flat ? "trail-panel trail-panel-flat" : "card trail-panel";

  if (!analysis || (analysis.difficultyBreakdown.length === 0 && analysis.topTrails.length === 0 && analysis.topLifts.length === 0)) {
    return (
      <div className={wrapperClass}>
        <div className="panel-title">
          <span>Trails &amp; Difficulty</span>
          <span className="panel-hint">
            {status === "loading"
              ? "Loading OpenStreetMap trails…"
              : status === "error"
                ? "Trail map unavailable offline"
                : subtitle}
          </span>
          {actionSlot}
          {status === "error" && onRefresh && (
            <button type="button" className="btn btn-xs btn-ghost trail-refresh-btn" onClick={onRefresh}>
              Retry
            </button>
          )}
        </div>
      </div>
    );
  }

  const { difficultyBreakdown, topTrails, topLifts } = analysis;
  const visibleTrails = showAllTrails ? topTrails : topTrails.slice(0, 8);

  return (
    <div className={wrapperClass}>
      <div className="panel-title">
        <span>Trails &amp; Difficulty</span>
        <span className="count">{subtitle}</span>
        {actionSlot}
        {onRefresh && (
          <button
            type="button"
            className="btn btn-xs btn-ghost trail-refresh-btn"
            onClick={onRefresh}
            title="Refresh OpenStreetMap trail map"
          >
            ↻
          </button>
        )}
      </div>

      {difficultyBreakdown.length > 0 && (
        <div className="trail-diff-section">
          <div className="trail-diff-bar" role="img" aria-label="Skiing time by trail difficulty">
            {difficultyBreakdown.map((item) => {
              const meta = DIFFICULTY_META[item.difficulty];
              const pct = Math.max(0.5, item.fraction * 100);
              return (
                <div
                  key={item.difficulty}
                  className={`trail-diff-seg diff-bg-${item.difficulty}`}
                  style={{ width: `${pct}%` }}
                  title={`${meta.label}: ${Math.round(item.fraction * 100)}% (${formatDurationHM(item.timeSec)})`}
                />
              );
            })}
          </div>
          <div className="trail-diff-legend">
            {difficultyBreakdown.map((item) => {
              const meta = DIFFICULTY_META[item.difficulty];
              const pct = Math.round(item.fraction * 100);
              return (
                <div key={item.difficulty} className="trail-diff-pill">
                  <span className={`diff-sym diff-${item.difficulty}`}>{meta.symbol}</span>
                  <span className="trail-diff-name">{meta.shortLabel}</span>
                  <span className="trail-diff-pct">{pct}%</span>
                  <span className="trail-diff-sub">
                    {formatDurationHM(item.timeSec)} · {fmt.vertical(item.verticalDropM)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(topTrails.length > 0 || topLifts.length > 0) && (
        <>
          {defaultListsCollapsed && (
            <div className="trail-lists-toggle-bar">
              <button
                type="button"
                className="btn btn-xs btn-ghost trail-lists-toggle-btn"
                onClick={() => setListsOpen((v) => !v)}
              >
                {listsOpen
                  ? "▾ Hide top trails & lifts"
                  : `▸ Show top trails & lifts (${topTrails.length} trails · ${topLifts.length} lifts)`}
              </button>
            </div>
          )}
          {listsOpen && (
            <div className="trail-lists-grid">
              {topTrails.length > 0 && (
                <div className="trail-list-col">
                  <div className="trail-list-head">
                    <span>Top Trails</span>
                    <span className="muted">by time</span>
                  </div>
                  <ul className="trail-list">
                    {visibleTrails.map((t) => {
                      const meta = DIFFICULTY_META[t.difficulty];
                      return (
                        <li key={`${t.name}|${t.difficulty}`} className="trail-list-row">
                          <span className={`diff-sym diff-${t.difficulty}`} title={meta.label}>
                            {meta.symbol}
                          </span>
                          <span className="trail-row-name">{t.name}</span>
                          <span className="trail-row-meta">
                            <b>{formatDuration(t.timeSec)}</b>
                            <span className="muted">
                              {t.visits > 1 ? ` · ${t.visits}×` : ""}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                  {topTrails.length > 8 && (
                    <button
                      type="button"
                      className="btn btn-xs btn-ghost trail-more-btn"
                      onClick={() => setShowAllTrails((v) => !v)}
                    >
                      {showAllTrails ? "Show less" : `Show all ${topTrails.length} trails`}
                    </button>
                  )}
                </div>
              )}

              {topLifts.length > 0 && (
                <div className="trail-list-col">
                  <div className="trail-list-head">
                    <span>Lifts Ridden</span>
                    <span className="muted">{topLifts.length} unique</span>
                  </div>
                  <ul className="trail-list">
                    {topLifts.map((l) => (
                      <li key={l.name} className="trail-list-row">
                        <span className="trail-lift-icon" aria-hidden="true">▲</span>
                        <span className="trail-row-name">{l.name}</span>
                        <span className="trail-row-meta">
                          <b>{l.rides}×</b>
                          <span className="muted">
                            {" "}· {formatDurationHM(l.timeSec)} · +{fmt.vertical(l.verticalGainM)}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
