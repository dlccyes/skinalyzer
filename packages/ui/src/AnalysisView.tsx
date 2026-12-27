import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { NamedTrailStat, Phase, SessionTrailAnalysis, SkiSession, UnitSystem } from "@skinalyzer/core";
import { makeFormatter } from "@skinalyzer/core";
import { SummaryPanel } from "./components/SummaryPanel";
import { SkiMap, type MapBase } from "./components/SkiMap";
import { ElevationProfile } from "./components/ElevationProfile";
import { RunDetailPanel } from "./components/RunDetailPanel";
import { RunsTable } from "./components/RunsTable";
import { TrailBreakdownPanel } from "./components/TrailBreakdownPanel";
import { UnitToggle } from "./components/UnitToggle";

export interface AnalysisViewProps {
  session: SkiSession;
  units?: UnitSystem;
  onUnitsChange?: (u: UnitSystem) => void;
  dateFormat?: "dmy" | "ymd";
  record?: ReactNode;
  resortSlot?: ReactNode;
  summarySlot?: ReactNode;
  mapBase?: MapBase;
  onMapBaseChange?: (base: MapBase) => void;
  showPistes?: boolean;
  onShowPistesChange?: (show: boolean) => void;
  trailAnalysis?: SessionTrailAnalysis | null;
  trailStatus?: "idle" | "loading" | "ready" | "error";
  onRefreshTrails?: () => void;
  onSelectTrail?: (trail: NamedTrailStat) => void;
  /** Optional 1-based run index to pre-select when opening a session from Trail View. */
  initialRunIndex?: number | null;
}

export function AnalysisView({
  session,
  units: unitsProp,
  onUnitsChange,
  dateFormat = "ymd",
  record,
  resortSlot,
  summarySlot,
  mapBase,
  onMapBaseChange,
  showPistes = true,
  onShowPistesChange,
  trailAnalysis = null,
  trailStatus = "idle",
  onRefreshTrails,
  onSelectTrail,
  initialRunIndex = null,
}: AnalysisViewProps) {
  const [unitsLocal, setUnitsLocal] = useState<UnitSystem>(
    () => (localStorage.getItem("skinalyzer.units") as UnitSystem) || "imperial",
  );
  const units = unitsProp ?? unitsLocal;

  const changeUnits = useCallback(
    (next: UnitSystem) => {
      setUnitsLocal(next);
      localStorage.setItem("skinalyzer.units", next);
      onUnitsChange?.(next);
    },
    [onUnitsChange],
  );

  const [selected, setSelected] = useState<Phase | null>(null);
  const [hovered, setHovered] = useState<Phase | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const appliedInitialRunRef = useRef<number | null>(null);

  useEffect(() => {
    if (initialRunIndex == null || appliedInitialRunRef.current === initialRunIndex) return;
    const target = session.runs.find((r) => r.index === initialRunIndex);
    if (target) {
      appliedInitialRunRef.current = initialRunIndex;
      setSelected(target);
    }
  }, [session, initialRunIndex]);

  useEffect(() => {
    if (selected) {
      mapRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [selected]);

  const fmt = useMemo(() => makeFormatter(units), [units]);
  const selectPhase = (phase: Phase | null) => {
    setSelected(phase);
    setHovered(null);
    setHoverIdx(null);
  };
  const activePhase = hovered ?? selected;
  const tz = session.meta.tzOffsetMinutes ?? 0;

  return (
    <div className="dashboard" data-jump="Overview">
      <div className="dashboard-header">
        <UnitToggle value={units} onChange={changeUnits} />
      </div>

      <SummaryPanel
        session={session}
        trailAnalysis={trailAnalysis}
        fmt={fmt}
        dateFormat={dateFormat}
        record={record}
        resortSlot={resortSlot}
      >
        {summarySlot}
      </SummaryPanel>

      <div ref={mapRef} data-jump="Map">
        <SkiMap
          session={session}
          units={units}
          highlight={activePhase}
          zoomTo={selected}
          onDeselect={() => selectPhase(null)}
          hoverIdx={hoverIdx}
          mapBase={mapBase}
          onMapBaseChange={onMapBaseChange}
          showPistes={showPistes}
          onShowPistesChange={onShowPistesChange}
        />
      </div>

      {selected?.kind === "run" && (
        <RunDetailPanel
          session={session}
          run={selected}
          trailMatch={trailAnalysis?.runs[selected.index] ?? null}
          fmt={fmt}
          hoverIdx={hoverIdx}
          onHoverIdx={setHoverIdx}
          onSelectRun={selectPhase}
        />
      )}

      <ElevationProfile
        session={session}
        trailAnalysis={trailAnalysis}
        fmt={fmt}
        active={activePhase}
        selected={selected}
        hoverIdx={hoverIdx}
        onHoverIdx={setHoverIdx}
        onSelect={selectPhase}
      />

      <TrailBreakdownPanel
        analysis={trailAnalysis}
        status={trailStatus}
        fmt={fmt}
        onRefresh={onRefreshTrails}
        onSelectTrail={onSelectTrail}
      />

      <div className="tables" data-jump="Segments">
        <RunsTable
          runs={session.runs}
          lifts={session.lifts}
          hikes={session.hikes}
          stops={session.stops}
          trailAnalysis={trailAnalysis}
          fmt={fmt}
          tz={tz}
          selected={selected}
          onSelect={selectPhase}
          onHover={setHovered}
        />
      </div>

      <footer className="foot">
        {session.meta.fileName ?? session.meta.trackName ?? "GPX"} ·{" "}
        {session.fixes.length.toLocaleString()} fixes ·{" "}
        {session.meta.creator ? `${session.meta.creator} · ` : ""}
        click a segment row or the elevation profile to focus
      </footer>
    </div>
  );
}
