import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { Phase, SessionTrailAnalysis, SkiSession } from "@skinalyzer/core";
import { formatClock, PHASE_COLORS, type UnitFormatter } from "@skinalyzer/core";

interface Props {
  session: SkiSession;
  trailAnalysis?: SessionTrailAnalysis | null;
  fmt: UnitFormatter;
  active: Phase | null;
  selected?: Phase | null;
  hoverIdx: number | null;
  onHoverIdx: (i: number | null) => void;
  onSelect: (p: Phase | null) => void;
}

interface Layout {
  W: number;
  H: number;
  PAD: { l: number; r: number; t: number; b: number };
  PLOT_W: number;
  PLOT_H: number;
}

const LAYOUT_WIDE: Layout = { W: 1000, H: 240, PAD: { l: 52, r: 14, t: 12, b: 26 }, PLOT_W: 934, PLOT_H: 202 };
const LAYOUT_TALL: Layout = { W: 560, H: 340, PAD: { l: 52, r: 14, t: 12, b: 26 }, PLOT_W: 494, PLOT_H: 302 };
const MIN_WINDOW_S = 60;

function clampWindow(tS: number, tE: number, t0: number, t1: number): { tStart: number; tEnd: number } {
  let w = tE - tS;
  if (w < MIN_WINDOW_S) { w = MIN_WINDOW_S; tE = tS + w; }
  if (w >= t1 - t0) return { tStart: t0, tEnd: t1 };
  if (tS < t0) { tS = t0; tE = t0 + w; }
  if (tE > t1) { tE = t1; tS = t1 - w; }
  return { tStart: tS, tEnd: tE };
}

export function ElevationProfile({
  session,
  trailAnalysis,
  fmt,
  active,
  selected,
  hoverIdx,
  onHoverIdx,
  onSelect,
}: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 800,
  );
  const [view, setView] = useState<{ tStart: number; tEnd: number } | null>(null);

  const viewRef = useRef(view);
  const layoutRef = useRef<Layout>(LAYOUT_WIDE);
  const modelRef = useRef<ReturnType<typeof buildModel> | null>(null);
  const onHoverIdxRef = useRef(onHoverIdx);

  const [s, e] = session.range;
  const { fixes, derived, phases, fixPhase } = session;
  const tz = session.meta.tzOffsetMinutes ?? 0;

  const sessionKey = `${session.meta.fileName ?? ""}|${session.fixes[0]?.time ?? 0}`;

  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { onHoverIdxRef.current = onHoverIdx; }, [onHoverIdx]);
  useEffect(() => { setView(null); }, [sessionKey]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      setContainerWidth(entries[0]?.contentRect.width ?? 0);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = containerWidth > 0 && containerWidth < 560 ? LAYOUT_TALL : LAYOUT_WIDE;
  useEffect(() => { layoutRef.current = layout; }, [layout]);

  const model = useMemo(() => {
    const m = buildModel(session, fmt, view, layout);
    modelRef.current = m;
    return m;
  }, [session, fmt, view, layout]);

  const idxFromClientX = useCallback((clientX: number): number | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const { W, PAD, PLOT_W } = layoutRef.current;
    const localX = ((clientX - rect.left) / rect.width) * W;
    const frac = (localX - PAD.l) / PLOT_W;
    if (frac < 0 || frac > 1) return null;
    const m = modelRef.current;
    if (!m) return null;
    const vw = viewRef.current ?? { tStart: m.t0, tEnd: m.t1 };
    const t = vw.tStart + frac * (vw.tEnd - vw.tStart);
    let lo = s, hi = e;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (derived.t[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    if (lo > s && Math.abs(derived.t[lo - 1] - t) < Math.abs(derived.t[lo] - t)) return lo - 1;
    return lo;
  }, [s, e, derived]);

  // Full-day elevation sparkline for the scope minimap
  const miniPath = useMemo(() => {
    const t0 = derived.t[s];
    const t1 = derived.t[e];
    const spanT = Math.max(1, t1 - t0);
    let aMin = Infinity, aMax = -Infinity;
    const step = Math.max(1, Math.floor((e - s) / 400));
    for (let i = s; i <= e; i += step) {
      const a = derived.smoothAlt[i];
      if (a < aMin) aMin = a;
      if (a > aMax) aMax = a;
    }
    const spanA = aMax - aMin || 1;
    const mx = (t: number) => ((t - t0) / spanT) * 100;
    const my = (a: number) => 20 - ((a - aMin) / spanA) * 20;
    let d = "M 0 20 ";
    for (let i = s; i <= e; i += step) {
      d += `L ${mx(derived.t[i]).toFixed(2)} ${my(derived.smoothAlt[i]).toFixed(2)} `;
    }
    return d + "L 100 20 Z";
  }, [s, e, derived]);

  const scopeDragRef = useRef<{ startX: number; startView: { tStart: number; tEnd: number }; trackW: number } | null>(null);

  const onScopePointerDown = (ev: ReactPointerEvent<HTMLDivElement>) => {
    if (!view) return;
    const rect = ev.currentTarget.getBoundingClientRect();
    const { t0, t1 } = model;
    const winW = view.tEnd - view.tStart;
    const clickT = t0 + ((ev.clientX - rect.left) / rect.width) * (t1 - t0);
    let startView = view;
    if (clickT < view.tStart || clickT > view.tEnd) {
      startView = clampWindow(clickT - winW / 2, clickT + winW / 2, t0, t1);
      setView(startView);
    }
    scopeDragRef.current = { startX: ev.clientX, startView: { ...startView }, trackW: rect.width };
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };

  const onScopePointerMove = (ev: ReactPointerEvent<HTMLDivElement>) => {
    const d = scopeDragRef.current;
    if (!d) return;
    const { t0, t1 } = model;
    const dt = ((ev.clientX - d.startX) / d.trackW) * (t1 - t0);
    setView(clampWindow(d.startView.tStart + dt, d.startView.tEnd + dt, t0, t1));
  };

  const endScopeDrag = (ev: ReactPointerEvent<HTMLDivElement>) => {
    scopeDragRef.current = null;
    if (ev.currentTarget.hasPointerCapture(ev.pointerId)) ev.currentTarget.releasePointerCapture(ev.pointerId);
  };

  // Pinch-zoom & wheel-zoom handlers
  const touchStateRef = useRef<{
    mode: "idle" | "scrub" | "pinch";
    pinchD0?: number;
    pinchViewAtStart?: { tStart: number; tEnd: number };
    pinchFocalT?: number;
  }>({ mode: "idle" });
  const lastTapRef = useRef<{ time: number; clientX: number; clientY: number } | null>(null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    function pinchDist(t: TouchList) {
      return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    }
    function clientXToFrac(clientX: number) {
      const rect = svg!.getBoundingClientRect();
      const { W, PAD, PLOT_W } = layoutRef.current;
      return (((clientX - rect.left) / rect.width) * W - PAD.l) / PLOT_W;
    }

    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && Math.abs(ev.deltaY) < 2) return;
      const m = modelRef.current;
      if (!m) return;
      ev.preventDefault();
      const cur = viewRef.current ?? { tStart: m.t0, tEnd: m.t1 };
      const frac = Math.max(0, Math.min(1, clientXToFrac(ev.clientX)));
      const focalT = cur.tStart + frac * (cur.tEnd - cur.tStart);
      const factor = ev.deltaY > 0 ? 1.25 : 0.8;
      const newW = (cur.tEnd - cur.tStart) * factor;
      if (newW >= m.t1 - m.t0) {
        setView(null);
      } else {
        setView(clampWindow(focalT - frac * newW, focalT + (1 - frac) * newW, m.t0, m.t1));
      }
    };

    const onStart = (ev: TouchEvent) => {
      const ts = touchStateRef.current;
      if (ev.touches.length === 2) {
        ev.preventDefault();
        ts.mode = "pinch";
        ts.pinchD0 = pinchDist(ev.touches);
        const m = modelRef.current;
        const cur = viewRef.current ?? (m ? { tStart: m.t0, tEnd: m.t1 } : { tStart: 0, tEnd: 1 });
        ts.pinchViewAtStart = { ...cur };
        const midFrac = Math.max(0, Math.min(1, clientXToFrac((ev.touches[0].clientX + ev.touches[1].clientX) / 2)));
        ts.pinchFocalT = cur.tStart + midFrac * (cur.tEnd - cur.tStart);
      } else if (ev.touches.length === 1) {
        ts.mode = "idle";
        const now = Date.now();
        const touch = ev.touches[0];
        const last = lastTapRef.current;
        if (last && now - last.time < 300 && Math.abs(touch.clientX - last.clientX) < 40) {
          ev.preventDefault();
          setView(null);
          lastTapRef.current = null;
        } else {
          lastTapRef.current = { time: now, clientX: touch.clientX, clientY: touch.clientY };
        }
      }
    };

    const onMove = (ev: TouchEvent) => {
      const ts = touchStateRef.current;
      if (ev.touches.length === 2 && ts.mode === "pinch") {
        ev.preventDefault();
        const { pinchD0, pinchViewAtStart, pinchFocalT } = ts;
        if (pinchD0 == null || !pinchViewAtStart || pinchFocalT == null) return;
        const scale = pinchDist(ev.touches) / pinchD0;
        const newWidth = (pinchViewAtStart.tEnd - pinchViewAtStart.tStart) / scale;
        const midFrac = Math.max(0, Math.min(1, clientXToFrac((ev.touches[0].clientX + ev.touches[1].clientX) / 2)));
        const m = modelRef.current;
        const t0 = m?.t0 ?? pinchViewAtStart.tStart;
        const t1 = m?.t1 ?? pinchViewAtStart.tEnd;
        setView(clampWindow(pinchFocalT - midFrac * newWidth, pinchFocalT + (1 - midFrac) * newWidth, t0, t1));
      } else if (ev.touches.length === 1) {
        ts.mode = "scrub";
        ev.preventDefault();
        onHoverIdxRef.current(idxFromClientX(ev.touches[0].clientX));
      }
    };

    const onEnd = (ev: TouchEvent) => {
      const ts = touchStateRef.current;
      if (ev.touches.length === 0) {
        if (ts.mode === "scrub") onHoverIdxRef.current(null);
        ts.mode = "idle";
      } else if (ev.touches.length < 2 && ts.mode === "pinch") {
        ts.mode = "idle";
      }
    };

    svg.addEventListener("wheel", onWheel, { passive: false });
    svg.addEventListener("touchstart", onStart, { passive: false });
    svg.addEventListener("touchmove", onMove, { passive: false });
    svg.addEventListener("touchend", onEnd, { passive: false });
    return () => {
      svg.removeEventListener("wheel", onWheel);
      svg.removeEventListener("touchstart", onStart);
      svg.removeEventListener("touchmove", onMove);
      svg.removeEventListener("touchend", onEnd);
    };
  }, [idxFromClientX]);

  const { W, H, PAD, PLOT_H } = layout;
  const isZoomed = view !== null;
  const hover = hoverIdx != null && hoverIdx >= s && hoverIdx <= e
    ? { fix: fixes[hoverIdx], idx: hoverIdx }
    : null;
  const hoverX = hover ? model.xs(derived.t[hover.idx]) : 0;
  const hoverY = hover ? model.ys(derived.smoothAlt[hover.idx]) : 0;

  return (
    <div className="card barogram" data-jump="Elevation">
      <div className="panel-title">
        <span>Elevation profile</span>
        <span className="baro-legend">
          <span className="baro-legend-item">
            <i className="baro-legend-swatch" style={{ background: PHASE_COLORS.run }} /> Run
          </span>
          <span className="baro-legend-item">
            <i className="baro-legend-swatch" style={{ background: PHASE_COLORS.lift }} /> Lift
          </span>
          {session.hikes.length > 0 && (
            <span className="baro-legend-item">
              <i className="baro-legend-swatch" style={{ background: PHASE_COLORS.hike }} /> Hike
            </span>
          )}
          <span className="baro-legend-item">
            <i className="baro-legend-swatch" style={{ background: PHASE_COLORS.stop }} /> Stop
          </span>
          <span className="baro-legend-item muted">scroll / pinch to zoom</span>
        </span>
        <span className="baro-actions">
          {selected && (
            <button type="button" className="btn btn-xs btn-ghost" onClick={() => onSelect(null)}>
              ✕ Deselect
            </button>
          )}
          {isZoomed && (
            <button type="button" className="btn btn-xs btn-ghost" onClick={() => setView(null)}>
              ⟲ Reset zoom
            </button>
          )}
        </span>
      </div>

      <div className="barogram-plot" ref={containerRef}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          className="barogram-svg"
          onMouseMove={(ev) => onHoverIdx(idxFromClientX(ev.clientX))}
          onMouseLeave={() => onHoverIdx(null)}
          onClick={(ev) => {
            const i = idxFromClientX(ev.clientX);
            if (i == null) return;
            const phase = phases.find((ph) => i >= ph.startIdx && i <= ph.endIdx) ?? null;
            onSelect(phase === selected ? null : phase);
          }}
        >
          <defs>
            <clipPath id="elev-plot-clip">
              <rect x={PAD.l} y={PAD.t} width={layout.PLOT_W} height={PLOT_H + 8} />
            </clipPath>
          </defs>

          {model.yticks.map((t, i) => (
            <g key={i}>
              <line x1={PAD.l} x2={W - PAD.r} y1={t.y} y2={t.y} className="grid-line" />
              <text x={PAD.l - 6} y={t.y + 3} className="axis-label y">{t.label}</text>
            </g>
          ))}

          {model.xticks.map((t, i) => (
            <text key={i} x={t.x} y={H - 8} className="axis-label x">{t.label}</text>
          ))}

          <g clipPath="url(#elev-plot-clip)">
            {phases.map((p, i) => (
              <rect
                key={i}
                x={model.xs(derived.t[p.startIdx])}
                y={H - PAD.b}
                width={Math.max(1.5, model.xs(derived.t[p.endIdx]) - model.xs(derived.t[p.startIdx]))}
                height={6}
                fill={PHASE_COLORS[p.kind]}
                opacity={active === p ? 1 : 0.65}
              />
            ))}

            {active && (
              <rect
                x={model.xs(derived.t[active.startIdx])}
                y={PAD.t}
                width={Math.max(2, model.xs(derived.t[active.endIdx]) - model.xs(derived.t[active.startIdx]))}
                height={PLOT_H}
                fill={PHASE_COLORS[active.kind]}
                opacity={0.14}
              />
            )}

            <path d={model.areaPath} className="baro-area" />
            {model.runs.map((r, i) => (
              <polyline key={i} points={r.pts} fill="none" stroke={r.color} strokeWidth={2} strokeLinejoin="round" />
            ))}
          </g>

          {hover && hoverX >= PAD.l && hoverX <= W - PAD.r && (
            <g>
              <line x1={hoverX} x2={hoverX} y1={PAD.t} y2={H - PAD.b} className="hover-line" />
              <circle cx={hoverX} cy={hoverY} r={4} className="hover-dot" />
            </g>
          )}
        </svg>

        {hover && hoverX >= PAD.l && hoverX <= W - PAD.r && (
          <div
            className="baro-tooltip"
            style={{
              left: `${(hoverX / W) * 100}%`,
              transform: hoverX > W * 0.7 ? "translateX(-105%)" : "translateX(8px)",
            }}
          >
            <div><b>{fmt.altitude(derived.smoothAlt[hover.idx])}</b></div>
            <div>{fmt.speed(derived.speed[hover.idx])}</div>
            {fixPhase[hover.idx] === "run" && (
              <div className="muted">Pitch {fmt.pitch(Math.max(0, derived.slopeDeg[hover.idx]))}</div>
            )}
            {(fixPhase[hover.idx] === "lift" || fixPhase[hover.idx] === "hike") && (
              <div className="muted">Pitch {fmt.pitch(Math.max(0, -derived.slopeDeg[hover.idx]))}</div>
            )}
            <div className="muted">
              {(() => {
                const ph = phases.find((p) => hover.idx >= p.startIdx && hover.idx <= p.endIdx);
                if (ph) {
                  const base =
                    ph.kind === "run"
                      ? `Run ${ph.index}`
                      : ph.kind === "lift"
                        ? `Lift ${ph.index}`
                        : ph.kind === "hike"
                          ? `Hike ${ph.index}`
                          : `Stop ${ph.index}`;
                  const extra =
                    ph.kind === "run"
                      ? trailAnalysis?.runs[ph.index]?.primaryName
                      : ph.kind === "lift"
                        ? trailAnalysis?.lifts[ph.index]?.name
                        : undefined;
                  const label = extra ? `${base} · ${extra}` : base;
                  return `${label} · ${formatClock(hover.fix.time, tz)}`;
                }
                return `${fixPhase[hover.idx] === "idle" ? "Stop" : fixPhase[hover.idx]} · ${formatClock(hover.fix.time, tz)}`;
              })()}
            </div>
          </div>
        )}
      </div>

      {isZoomed && (
        <div
          className="baro-scope"
          onPointerDown={onScopePointerDown}
          onPointerMove={onScopePointerMove}
          onPointerUp={endScopeDrag}
          onPointerCancel={endScopeDrag}
        >
          <svg className="baro-scope-mini" viewBox="0 0 100 20" preserveAspectRatio="none">
            <path d={miniPath} className="baro-scope-area" />
          </svg>
          <div
            className="baro-scope-window"
            style={{
              left: `${((view!.tStart - model.t0) / Math.max(1, model.t1 - model.t0)) * 100}%`,
              width: `${((view!.tEnd - view!.tStart) / Math.max(1, model.t1 - model.t0)) * 100}%`,
            }}
          />
        </div>
      )}
    </div>
  );
}

function buildModel(
  session: SkiSession,
  fmt: UnitFormatter,
  view: { tStart: number; tEnd: number } | null,
  layout: Layout,
) {
  const [s, e] = session.range;
  const { fixes, derived, fixPhase } = session;
  const tz = session.meta.tzOffsetMinutes ?? 0;
  const { PAD, PLOT_W, PLOT_H } = layout;

  const t0 = derived.t[s];
  const t1 = Math.max(t0 + 1, derived.t[e]);
  const tStart = view?.tStart ?? t0;
  const tEnd = view?.tEnd ?? t1;

  let aMin = Infinity, aMax = -Infinity;
  for (let i = s; i <= e; i++) {
    const t = derived.t[i];
    if (t >= tStart && t <= tEnd) {
      const a = derived.smoothAlt[i];
      if (a < aMin) aMin = a;
      if (a > aMax) aMax = a;
    }
  }
  if (!Number.isFinite(aMin)) { aMin = 0; aMax = 1000; }
  const altPad = (aMax - aMin) * 0.08 || 10;
  aMin -= altPad;
  aMax += altPad;

  const xs = (t: number) => PAD.l + ((t - tStart) / Math.max(1, tEnd - tStart)) * PLOT_W;
  const ys = (a: number) => PAD.t + (1 - (a - aMin) / Math.max(1, aMax - aMin)) * PLOT_H;

  // Downsample only when plotting > 2500 visible points so SVG stays buttery smooth
  const step = Math.max(1, Math.floor((e - s) / 2500));

  const runs: { color: string; pts: string }[] = [];
  let cur: { color: string; pts: string } | null = null;
  let curColor = "";
  const areaCoords: string[] = [];

  for (let i = s; i <= e; i += step) {
    const x = xs(derived.t[i]).toFixed(1);
    const y = ys(derived.smoothAlt[i]).toFixed(1);
    areaCoords.push(`L ${x} ${y}`);

    const phase = fixPhase[i];
    const color = phase === "run"
      ? PHASE_COLORS.run
      : phase === "lift"
        ? PHASE_COLORS.lift
        : phase === "hike"
          ? PHASE_COLORS.hike
          : PHASE_COLORS.stop;
    const xy = `${x},${y}`;

    if (color !== curColor || !cur) {
      if (cur) cur.pts += " " + xy;
      cur = { color, pts: xy };
      runs.push(cur);
      curColor = color;
    } else {
      cur.pts += " " + xy;
    }
  }

  const areaPath =
    `M ${xs(derived.t[s]).toFixed(1)} ${ys(aMin).toFixed(1)} ` +
    areaCoords.join(" ") +
    ` L ${xs(derived.t[e]).toFixed(1)} ${ys(aMin).toFixed(1)} Z`;

  const yticks: { y: number; label: string }[] = [];
  for (let k = 0; k <= 4; k++) {
    const a = aMin + ((aMax - aMin) * k) / 4;
    yticks.push({ y: ys(a), label: fmt.altitude(a) });
  }

  const xticks: { x: number; label: string }[] = [];
  const totalMin = (tEnd - tStart) / 60;
  const stepMin = totalMin > 240 ? 60 : totalMin > 120 ? 30 : totalMin > 45 ? 15 : totalMin > 15 ? 5 : 2;
  const firstM = Math.ceil((tStart - t0) / 60 / stepMin) * stepMin;
  for (let m = firstM; t0 + m * 60 <= tEnd; m += stepMin) {
    const t = t0 + m * 60;
    xticks.push({ x: xs(t), label: formatClock(fixes[s].time + m * 60_000, tz).slice(0, 5) });
  }

  return { t0, t1, tStart, tEnd, aMin, aMax, xs, ys, runs, areaPath, yticks, xticks };
}
