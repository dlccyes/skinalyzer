import { useCallback, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type TouchEvent as ReactTouchEvent } from "react";
import type { RunPhase, RunTrailMatch, SkiSession, UnitFormatter } from "@skinalyzer/core";
import {
  compassName,
  DIFFICULTY_META,
  formatClock,
  formatClockHM,
  formatDuration,
  SPEED_LEGEND_IMPERIAL,
  SPEED_LEGEND_METRIC,
  speedColor,
} from "@skinalyzer/core";
import { Arrow } from "./Arrow";

export interface RunDetailPanelProps {
  session: SkiSession;
  run: RunPhase;
  trailMatch?: RunTrailMatch | null;
  fmt: UnitFormatter;
  hoverIdx: number | null;
  onHoverIdx: (idx: number | null) => void;
  onSelectRun: (run: RunPhase | null) => void;
}

type XAxisMode = "time" | "distance";

const W = 960;
const PAD_L = 54;
const PAD_R = 16;
const PLOT_W = W - PAD_L - PAD_R;

const ELEV_H = 164;
const ELEV_T = 14;
const ELEV_B = 14;
const ELEV_PLOT_H = ELEV_H - ELEV_T - ELEV_B;

const SPEED_H = 164;
const SPEED_T = 18;
const SPEED_B = 14;
const SPEED_PLOT_H = SPEED_H - SPEED_T - SPEED_B;

const PITCH_H = 128;
const PITCH_T = 14;
const PITCH_B = 26;
const PITCH_PLOT_H = PITCH_H - PITCH_T - PITCH_B;

const ZONE_THRESHOLDS_MS = [1.5, 5.5, 9.7, 13.9, 18.1, Infinity];

interface ColoredPoly {
  color: string;
  pts: string;
}

export function RunDetailPanel({
  session,
  run,
  trailMatch,
  fmt,
  hoverIdx,
  onHoverIdx,
  onSelectRun,
}: RunDetailPanelProps) {
  const [xMode, setXMode] = useState<XAxisMode>("time");
  const chartsRef = useRef<HTMLDivElement>(null);

  const { fixes, derived } = session;
  const tz = session.meta.tzOffsetMinutes ?? 0;

  const runPos = session.runs.findIndex((r) => r.index === run.index);
  const prevRun = runPos > 0 ? session.runs[runPos - 1] : null;
  const nextRun = runPos >= 0 && runPos < session.runs.length - 1 ? session.runs[runPos + 1] : null;

  const model = useMemo(() => {
    const s = run.startIdx;
    const e = run.endIdx;
    const t0 = derived.t[s];
    const t1 = Math.max(t0 + 1, derived.t[e]);
    const d0 = derived.cumDist[s];
    const d1 = Math.max(d0 + 1, derived.cumDist[e]);

    const xVal = (i: number) => (xMode === "time" ? derived.t[i] - t0 : derived.cumDist[i] - d0);
    const xSpan = Math.max(1, xMode === "time" ? t1 - t0 : d1 - d0);
    const xs = (v: number) => PAD_L + (v / xSpan) * PLOT_W;

    let altMin = Infinity;
    let altMax = -Infinity;
    let spdMax = 0;
    let pitchMax = 0;
    let peakSpdIdx = s;
    let peakPitchIdx = s;

    const zoneSeconds = new Array<number>(ZONE_THRESHOLDS_MS.length).fill(0);
    let totalZoneSec = 0;

    for (let i = s; i <= e; i++) {
      const alt = derived.smoothAlt[i];
      const spd = derived.speed[i];
      const pitch = Math.max(0, derived.slopeDeg[i]);
      if (alt < altMin) altMin = alt;
      if (alt > altMax) altMax = alt;
      if (spd > spdMax) {
        spdMax = spd;
        peakSpdIdx = i;
      }
      if (pitch > pitchMax) {
        pitchMax = pitch;
        peakPitchIdx = i;
      }
      if (i > s) {
        const dt = Math.min(derived.dt[i], 10);
        totalZoneSec += dt;
        for (let z = 0; z < ZONE_THRESHOLDS_MS.length; z++) {
          if (spd <= ZONE_THRESHOLDS_MS[z]) {
            zoneSeconds[z] += dt;
            break;
          }
        }
      }
    }

    if (!Number.isFinite(altMin)) {
      altMin = 0;
      altMax = 100;
    }
    const altPad = (altMax - altMin) * 0.08 || 10;
    const aMin = altMin - altPad;
    const aMax = altMax + altPad;
    const sMax = Math.max(spdMax * 1.12, run.maxSpeed * 1.12, 5);
    const pMax = Math.max(Math.ceil((Math.max(pitchMax, run.maxPitchDeg, 15) * 1.15) / 5) * 5, 20);

    const yAlt = (a: number) => ELEV_T + (1 - (a - aMin) / Math.max(1, aMax - aMin)) * ELEV_PLOT_H;
    const ySpd = (v: number) => SPEED_T + (1 - Math.min(v, sMax) / sMax) * SPEED_PLOT_H;
    const yPitch = (p: number) => PITCH_T + (1 - Math.min(Math.max(0, p), pMax) / pMax) * PITCH_PLOT_H;

    const count = Math.max(1, e - s);
    const step = Math.max(1, Math.floor(count / 700));

    const elevPolys: ColoredPoly[] = [];
    const speedPolys: ColoredPoly[] = [];
    const elevAreaCoords: string[] = [];
    const speedAreaCoords: string[] = [];
    const pitchLinePts: string[] = [];
    const pitchAreaCoords: string[] = [];

    let curElev: ColoredPoly | null = null;
    let curSpd: ColoredPoly | null = null;
    let curColor = "";

    const pushPoint = (i: number) => {
      const x = xs(xVal(i)).toFixed(1);
      const ya = yAlt(derived.smoothAlt[i]).toFixed(1);
      const ys = ySpd(derived.speed[i]).toFixed(1);
      const yp = yPitch(Math.max(0, derived.slopeDeg[i])).toFixed(1);
      const color = speedColor(derived.speed[i]);

      elevAreaCoords.push(`L ${x} ${ya}`);
      speedAreaCoords.push(`L ${x} ${ys}`);
      pitchLinePts.push(`${x},${yp}`);
      pitchAreaCoords.push(`L ${x} ${yp}`);

      const xyA = `${x},${ya}`;
      const xyS = `${x},${ys}`;

      if (color !== curColor || !curElev || !curSpd) {
        if (curElev) curElev.pts += " " + xyA;
        if (curSpd) curSpd.pts += " " + xyS;
        curElev = { color, pts: xyA };
        curSpd = { color, pts: xyS };
        elevPolys.push(curElev);
        speedPolys.push(curSpd);
        curColor = color;
      } else {
        curElev.pts += " " + xyA;
        curSpd.pts += " " + xyS;
      }
    };

    for (let i = s; i <= e; i += step) {
      pushPoint(i);
    }
    if ((e - s) % step !== 0) {
      pushPoint(e);
    }

    const x0 = xs(0).toFixed(1);
    const xEnd = xs(xSpan).toFixed(1);
    const elevArea = `M ${x0} ${(ELEV_T + ELEV_PLOT_H).toFixed(1)} ${elevAreaCoords.join(" ")} L ${xEnd} ${(ELEV_T + ELEV_PLOT_H).toFixed(1)} Z`;
    const speedArea = `M ${x0} ${(SPEED_T + SPEED_PLOT_H).toFixed(1)} ${speedAreaCoords.join(" ")} L ${xEnd} ${(SPEED_T + SPEED_PLOT_H).toFixed(1)} Z`;
    const pitchArea = `M ${x0} ${(PITCH_T + PITCH_PLOT_H).toFixed(1)} ${pitchAreaCoords.join(" ")} L ${xEnd} ${(PITCH_T + PITCH_PLOT_H).toFixed(1)} Z`;

    const elevTicks: { y: number; label: string }[] = [];
    for (let k = 0; k <= 3; k++) {
      const a = aMin + ((aMax - aMin) * k) / 3;
      elevTicks.push({ y: yAlt(a), label: fmt.altitude(a) });
    }

    const speedTicks: { y: number; label: string }[] = [];
    for (let k = 0; k <= 3; k++) {
      const v = (sMax * k) / 3;
      speedTicks.push({ y: ySpd(v), label: fmt.speed(v, 0) });
    }

    const pitchTicks: { y: number; label: string }[] = [];
    for (let k = 0; k <= 2; k++) {
      const p = (pMax * k) / 2;
      pitchTicks.push({ y: yPitch(p), label: fmt.pitch(p) });
    }

    const xTicks: { x: number; label: string }[] = [];
    const tickCount = 5;
    for (let k = 0; k <= tickCount; k++) {
      const v = (xSpan * k) / tickCount;
      xTicks.push({
        x: xs(v),
        label: xMode === "time" ? formatDuration(v) : fmt.distance(v, 2),
      });
    }

    const legend = fmt.system === "metric" ? SPEED_LEGEND_METRIC : SPEED_LEGEND_IMPERIAL;
    const zones = legend.map((item, idx) => ({
      label: item.label,
      color: item.color,
      seconds: zoneSeconds[idx],
      pct: totalZoneSec > 0 ? (zoneSeconds[idx] / totalZoneSec) * 100 : 0,
    }));

    return {
      s,
      e,
      t0,
      d0,
      xSpan,
      xVal,
      xs,
      yAlt,
      ySpd,
      yPitch,
      elevPolys,
      speedPolys,
      elevArea,
      speedArea,
      pitchLinePts: pitchLinePts.join(" "),
      pitchArea,
      elevTicks,
      speedTicks,
      pitchTicks,
      xTicks,
      peakSpdIdx,
      peakPitchIdx,
      zones,
    };
  }, [run, derived, fmt, xMode]);

  const idxFromClientX = useCallback(
    (clientX: number, svgEl: SVGSVGElement): number | null => {
      const rect = svgEl.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const localX = ((clientX - rect.left) / rect.width) * W;
      const frac = (localX - PAD_L) / PLOT_W;
      if (frac < 0 || frac > 1) return null;
      const target = frac * model.xSpan;

      let lo = model.s;
      let hi = model.e;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (model.xVal(mid) < target) lo = mid + 1;
        else hi = mid;
      }
      if (lo > model.s && Math.abs(model.xVal(lo - 1) - target) < Math.abs(model.xVal(lo) - target)) {
        return lo - 1;
      }
      return lo;
    },
    [model],
  );

  const onMouseMove = (ev: ReactMouseEvent<SVGSVGElement>) => {
    onHoverIdx(idxFromClientX(ev.clientX, ev.currentTarget));
  };

  const onTouchMove = (ev: ReactTouchEvent<SVGSVGElement>) => {
    if (ev.touches.length !== 1) return;
    const idx = idxFromClientX(ev.touches[0].clientX, ev.currentTarget);
    if (idx != null) onHoverIdx(idx);
  };

  const activeHoverIdx =
    hoverIdx != null && hoverIdx >= model.s && hoverIdx <= model.e ? hoverIdx : null;
  const hoverX = activeHoverIdx != null ? model.xs(model.xVal(activeHoverIdx)) : null;

  const peakSpdX = model.xs(model.xVal(model.peakSpdIdx));
  const peakSpdY = model.ySpd(derived.speed[model.peakSpdIdx]);
  const peakSpdElevY = model.yAlt(derived.smoothAlt[model.peakSpdIdx]);
  const avgSpdY = model.ySpd(run.avgSpeed);
  const avgPitchY = model.yPitch(run.avgPitchDeg);
  const pausedSec = Math.max(0, run.duration - run.movingDuration);
  const avgVertRate = run.verticalDrop / Math.max(1, run.movingDuration);

  return (
    <div className="card run-detail-card" data-jump="Run detail" ref={chartsRef}>
      <div className="panel-title run-detail-header">
        <span className="run-detail-badge">Run #{run.index}</span>
        <span className="run-detail-time">
          {formatClockHM(run.startTime, tz)} – {formatClockHM(run.endTime, tz)}
        </span>
        <span className="course-badge">
          <Arrow deg={run.bearing} size={12} />
          {compassName(run.bearing)}
        </span>

        <div className="run-detail-controls">
          <div className="run-axis-toggle" role="group" aria-label="X-axis mode">
            <button
              type="button"
              className={xMode === "time" ? "active" : ""}
              onClick={() => setXMode("time")}
            >
              Time
            </button>
            <button
              type="button"
              className={xMode === "distance" ? "active" : ""}
              onClick={() => setXMode("distance")}
            >
              Dist
            </button>
          </div>
          {session.runs.length > 1 && (
            <div className="run-pager">
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={!prevRun}
                onClick={() => prevRun && onSelectRun(prevRun)}
                title="Previous run"
              >
                ◀ Prev
              </button>
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={!nextRun}
                onClick={() => nextRun && onSelectRun(nextRun)}
                title="Next run"
              >
                Next ▶
              </button>
            </div>
          )}
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            onClick={() => {
              onHoverIdx(null);
              onSelectRun(null);
            }}
          >
            ✕ Close
          </button>
        </div>
      </div>

      {/* Ordered named trails visited during this run */}
      {trailMatch && trailMatch.trails.length > 0 && (
        <div className="run-trails-strip">
          <span className="run-trails-label">Trails</span>
          <div className="run-trails-chain">
            {trailMatch.trails.map((t, i) => {
              const meta = DIFFICULTY_META[t.difficulty];
              return (
                <span key={`${t.name}-${i}`} className="run-trail-chip">
                  {i > 0 && <span className="run-trail-arrow">→</span>}
                  <span className={`diff-sym diff-${t.difficulty}`} title={meta.label}>
                    {meta.symbol}
                  </span>
                  <span>{t.name}</span>
                  <span className="muted">({formatDuration(t.timeSec)})</span>
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* Ski Tracks-style per-run KPI tiles */}
      <div className="run-stat-grid">
        <div className="run-stat">
          <div className="run-stat-val fast-val">{fmt.speed(run.maxSpeed)}</div>
          <div className="run-stat-label">Max speed</div>
          <div className="run-stat-sub">at +{formatDuration(derived.t[model.peakSpdIdx] - model.t0)}</div>
        </div>
        <div className="run-stat">
          <div className="run-stat-val">{fmt.speed(run.avgSpeed)}</div>
          <div className="run-stat-label">Avg speed</div>
          <div className="run-stat-sub">Moving</div>
        </div>
        <div className="run-stat">
          <div className="run-stat-val run-val">−{fmt.vertical(run.verticalDrop)}</div>
          <div className="run-stat-label">Vertical drop</div>
          <div className="run-stat-sub">{fmt.altitude(run.startAlt)} → {fmt.altitude(run.endAlt)}</div>
        </div>
        <div className="run-stat">
          <div className="run-stat-val">{fmt.distance(run.distance, 2)}</div>
          <div className="run-stat-label">Distance</div>
          <div className="run-stat-sub">3D slope</div>
        </div>
        <div className="run-stat">
          <div className="run-stat-val">{formatDuration(run.duration)}</div>
          <div className="run-stat-label">Duration</div>
          <div className="run-stat-sub">
            {pausedSec >= 5 ? `${formatDuration(run.movingDuration)} moving` : "Non-stop"}
          </div>
        </div>
        <div className="run-stat">
          <div className="run-stat-val">{fmt.pitch(run.maxPitchDeg)}</div>
          <div className="run-stat-label">Max pitch</div>
          <div className="run-stat-sub">Avg {fmt.pitch(run.avgPitchDeg)}</div>
        </div>
        <div className="run-stat">
          <div className="run-stat-val">{fmt.verticalRate(avgVertRate)}</div>
          <div className="run-stat-label">Avg descent</div>
          <div className="run-stat-sub">Vertical rate</div>
        </div>
        <div className="run-stat">
          <div className="run-stat-val">{fmt.altitude(run.maxAlt)}</div>
          <div className="run-stat-label">Top elevation</div>
          <div className="run-stat-sub">Base {fmt.altitude(run.minAlt)}</div>
        </div>
      </div>

      {/* Synchronized live scrubber bar */}
      <div className="run-scrub-bar">
        {activeHoverIdx != null ? (
          <>
            <span className="run-scrub-chip">
              <b>+{formatDuration(derived.t[activeHoverIdx] - model.t0)}</b>
              <span className="muted"> ({formatClock(fixes[activeHoverIdx].time, tz)})</span>
            </span>
            <span className="run-scrub-chip">
              Alt <b>{fmt.altitude(derived.smoothAlt[activeHoverIdx])}</b>
            </span>
            <span className="run-scrub-chip" style={{ color: speedColor(derived.speed[activeHoverIdx]) }}>
              Speed <b>{fmt.speed(derived.speed[activeHoverIdx])}</b>
            </span>
            <span className="run-scrub-chip">
              Pitch <b>{fmt.pitch(Math.max(0, derived.slopeDeg[activeHoverIdx]))}</b>
            </span>
            <span className="run-scrub-chip muted">
              Dist {fmt.distance(derived.cumDist[activeHoverIdx] - model.d0, 2)}
            </span>
          </>
        ) : (
          <span className="muted">
            Hover or drag across any graph to inspect elevation, speed, pitch, and map position together
          </span>
        )}
      </div>

      {/* Synchronized stacked SVG charts */}
      <div className="run-charts-stack">
        {/* 1. Elevation vs Time / Distance */}
        <div className="run-chart-block">
          <div className="run-chart-label">
            <span>Elevation vs {xMode === "time" ? "Time" : "Distance"}</span>
            <span className="muted">Line colored by speed</span>
          </div>
          <svg
            viewBox={`0 0 ${W} ${ELEV_H}`}
            className="run-chart-svg"
            onMouseMove={onMouseMove}
            onMouseLeave={() => onHoverIdx(null)}
            onTouchStart={onTouchMove}
            onTouchMove={onTouchMove}
            onTouchEnd={() => onHoverIdx(null)}
          >
            {model.elevTicks.map((t, i) => (
              <g key={i}>
                <line x1={PAD_L} x2={W - PAD_R} y1={t.y} y2={t.y} className="grid-line" />
                <text x={PAD_L - 6} y={t.y + 3} className="axis-label y">{t.label}</text>
              </g>
            ))}
            <path d={model.elevArea} className="run-elev-area" />
            {model.elevPolys.map((p, i) => (
              <polyline key={i} points={p.pts} fill="none" stroke={p.color} strokeWidth={2.4} strokeLinejoin="round" />
            ))}
            <circle cx={peakSpdX} cy={peakSpdElevY} r={3.5} fill="#fb923c" stroke="#0c1017" strokeWidth={1.5} />
            {hoverX != null && activeHoverIdx != null && (
              <g>
                <line x1={hoverX} x2={hoverX} y1={ELEV_T} y2={ELEV_H - ELEV_B} className="hover-line" />
                <circle cx={hoverX} cy={model.yAlt(derived.smoothAlt[activeHoverIdx])} r={4.5} className="hover-dot" />
              </g>
            )}
          </svg>
        </div>

        {/* 2. Speed vs Time / Distance */}
        <div className="run-chart-block">
          <div className="run-chart-label">
            <span>Speed vs {xMode === "time" ? "Time" : "Distance"}</span>
            <span className="muted">
              Avg {fmt.speed(run.avgSpeed)} · Peak {fmt.speed(derived.speed[model.peakSpdIdx])}
            </span>
          </div>
          <svg
            viewBox={`0 0 ${W} ${SPEED_H}`}
            className="run-chart-svg"
            onMouseMove={onMouseMove}
            onMouseLeave={() => onHoverIdx(null)}
            onTouchStart={onTouchMove}
            onTouchMove={onTouchMove}
            onTouchEnd={() => onHoverIdx(null)}
          >
            {model.speedTicks.map((t, i) => (
              <g key={i}>
                <line x1={PAD_L} x2={W - PAD_R} y1={t.y} y2={t.y} className="grid-line" />
                <text x={PAD_L - 6} y={t.y + 3} className="axis-label y">{t.label}</text>
              </g>
            ))}
            <line
              x1={PAD_L}
              x2={W - PAD_R}
              y1={avgSpdY}
              y2={avgSpdY}
              stroke="#38bdf8"
              strokeWidth={1.2}
              strokeDasharray="5 4"
              opacity={0.7}
            />
            <text x={W - PAD_R - 4} y={Math.max(SPEED_T + 10, avgSpdY - 4)} className="run-ref-label" textAnchor="end">
              avg {fmt.speed(run.avgSpeed)}
            </text>
            <path d={model.speedArea} className="run-speed-area" />
            {model.speedPolys.map((p, i) => (
              <polyline key={i} points={p.pts} fill="none" stroke={p.color} strokeWidth={2.4} strokeLinejoin="round" />
            ))}
            <circle cx={peakSpdX} cy={peakSpdY} r={4} fill="#fb923c" stroke="#0c1017" strokeWidth={1.5} />
            <text
              x={peakSpdX > W * 0.8 ? peakSpdX - 8 : peakSpdX + 8}
              y={Math.max(SPEED_T + 10, peakSpdY - 6)}
              className="run-peak-label"
              textAnchor={peakSpdX > W * 0.8 ? "end" : "start"}
            >
              {fmt.speed(derived.speed[model.peakSpdIdx])}
            </text>
            {hoverX != null && activeHoverIdx != null && (
              <g>
                <line x1={hoverX} x2={hoverX} y1={SPEED_T} y2={SPEED_H - SPEED_B} className="hover-line" />
                <circle cx={hoverX} cy={model.ySpd(derived.speed[activeHoverIdx])} r={4.5} className="hover-dot" />
              </g>
            )}
          </svg>
        </div>

        {/* 3. Slope / Pitch vs Time / Distance */}
        <div className="run-chart-block">
          <div className="run-chart-label">
            <span>Slope / Pitch vs {xMode === "time" ? "Time" : "Distance"}</span>
            <span className="muted">
              Avg {fmt.pitch(run.avgPitchDeg)} · Steepest {fmt.pitch(run.maxPitchDeg)}
            </span>
          </div>
          <svg
            viewBox={`0 0 ${W} ${PITCH_H}`}
            className="run-chart-svg"
            onMouseMove={onMouseMove}
            onMouseLeave={() => onHoverIdx(null)}
            onTouchStart={onTouchMove}
            onTouchMove={onTouchMove}
            onTouchEnd={() => onHoverIdx(null)}
          >
            {model.pitchTicks.map((t, i) => (
              <g key={i}>
                <line x1={PAD_L} x2={W - PAD_R} y1={t.y} y2={t.y} className="grid-line" />
                <text x={PAD_L - 6} y={t.y + 3} className="axis-label y">{t.label}</text>
              </g>
            ))}
            {model.xTicks.map((t, i) => (
              <text key={i} x={t.x} y={PITCH_H - 7} className="axis-label x">{t.label}</text>
            ))}
            <line
              x1={PAD_L}
              x2={W - PAD_R}
              y1={avgPitchY}
              y2={avgPitchY}
              stroke="#a78bfa"
              strokeWidth={1.2}
              strokeDasharray="5 4"
              opacity={0.7}
            />
            <path d={model.pitchArea} className="run-pitch-area" />
            <polyline points={model.pitchLinePts} fill="none" stroke="#a78bfa" strokeWidth={2} strokeLinejoin="round" />
            {hoverX != null && activeHoverIdx != null && (
              <g>
                <line x1={hoverX} x2={hoverX} y1={PITCH_T} y2={PITCH_H - PITCH_B} className="hover-line" />
                <circle
                  cx={hoverX}
                  cy={model.yPitch(Math.max(0, derived.slopeDeg[activeHoverIdx]))}
                  r={4.5}
                  className="hover-dot"
                />
              </g>
            )}
          </svg>
        </div>
      </div>

      {/* Speed zone distribution bar */}
      <div className="run-zones">
        <div className="run-zones-title">
          <span>Speed distribution ({fmt.labels.speed})</span>
        </div>
        <div className="run-zones-bar">
          {model.zones.map(
            (z, i) =>
              z.pct > 0.5 && (
                <div
                  key={i}
                  className="run-zones-seg"
                  style={{ width: `${z.pct}%`, background: z.color }}
                  title={`${z.label} ${fmt.labels.speed}: ${Math.round(z.pct)}% (${formatDuration(z.seconds)})`}
                />
              ),
          )}
        </div>
        <div className="run-zones-legend">
          {model.zones.map(
            (z, i) =>
              z.pct >= 1 && (
                <span key={i} className="run-zones-item">
                  <i className="run-zones-dot" style={{ background: z.color }} />
                  {z.label} <b>{Math.round(z.pct)}%</b>
                </span>
              ),
          )}
        </div>
      </div>
    </div>
  );
}
