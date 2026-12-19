import { useEffect, useMemo, useRef, useState } from "react";
import {
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import { createHeatLayer } from "../heatLayer";
import type { Phase, SkiSession, UnitSystem } from "@skinalyzer/core";
import {
  buildTrackSegments,
  PHASE_COLORS,
  SPEED_LEGEND_IMPERIAL,
  SPEED_LEGEND_METRIC,
} from "@skinalyzer/core";

export type MapBase = "topo" | "street" | "satellite";
export type MapColorMode = "speed" | "phase" | "heatmap";

interface Props {
  session: SkiSession;
  units: UnitSystem;
  highlight: Phase | null;
  zoomTo: Phase | null;
  hoverIdx: number | null;
  mapBase?: MapBase;
  onMapBaseChange?: (base: MapBase) => void;
  showPistes?: boolean;
  onShowPistesChange?: (show: boolean) => void;
  /** Current live GPS coordinates (renders a pulsing live marker instead of Finish). */
  livePosition?: { lat: number; lon: number } | null;
  /** Whether to re-fit bounds whenever session changes (default true; disable during live updates). */
  autoFit?: boolean;
  /** When true and livePosition is set, gently pans the map to keep livePosition centered. */
  followLive?: boolean;
  /** Called when the user manually pans/drags the map (e.g. to disengage follow mode). */
  onUserMove?: () => void;
}

export function SkiMap({
  session,
  units,
  highlight,
  zoomTo,
  hoverIdx,
  mapBase = "topo",
  onMapBaseChange,
  showPistes = true,
  onShowPistesChange,
  livePosition = null,
  autoFit = true,
  followLive = false,
  onUserMove,
}: Props) {
  const [colorMode, setColorMode] = useState<MapColorMode>("speed");
  const [heatDownhillOnly, setHeatDownhillOnly] = useState(true);
  const [heatOpacity, setHeatOpacity] = useState(0.75);
  const [heatIntensity, setHeatIntensity] = useState(0.65);

  const segments = useMemo(
    () => (colorMode === "heatmap" ? [] : buildTrackSegments(session, colorMode)),
    [session, colorMode],
  );

  const heatPoints = useMemo<[number, number, number][]>(() => {
    if (colorMode !== "heatmap") return [];
    const pts: [number, number, number][] = [];
    for (let i = 0; i < session.fixes.length; i++) {
      if (heatDownhillOnly && session.fixPhase[i] !== "run") continue;
      pts.push([session.fixes[i].lat, session.fixes[i].lon, heatIntensity]);
    }
    return pts;
  }, [session, colorMode, heatDownhillOnly, heatIntensity]);

  const [s, e] = session.range;
  const startFix = session.fixes[s];
  const endFix = session.fixes[e];

  const bounds = useMemo(() => {
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (let i = s; i <= e; i++) {
      const f = session.fixes[i];
      if (f.lat < minLat) minLat = f.lat;
      if (f.lat > maxLat) maxLat = f.lat;
      if (f.lon < minLon) minLon = f.lon;
      if (f.lon > maxLon) maxLon = f.lon;
    }
    return L.latLngBounds([minLat, minLon], [maxLat, maxLon]);
  }, [session, s, e]);

  const highlightPositions = useMemo<[number, number][] | null>(() => {
    if (!highlight) return null;
    const pts: [number, number][] = [];
    for (let i = highlight.startIdx; i <= highlight.endIdx; i++) {
      pts.push([session.fixes[i].lat, session.fixes[i].lon]);
    }
    return pts;
  }, [highlight, session]);

  const zoomPositions = useMemo<[number, number][] | null>(() => {
    if (!zoomTo) return null;
    const pts: [number, number][] = [];
    const step = Math.max(1, Math.floor((zoomTo.endIdx - zoomTo.startIdx) / 40));
    for (let i = zoomTo.startIdx; i <= zoomTo.endIdx; i += step) {
      pts.push([session.fixes[i].lat, session.fixes[i].lon]);
    }
    pts.push([session.fixes[zoomTo.endIdx].lat, session.fixes[zoomTo.endIdx].lon]);
    return pts;
  }, [zoomTo, session]);

  const hover = hoverIdx != null ? session.fixes[hoverIdx] : null;
  const speedLegend = units === "metric" ? SPEED_LEGEND_METRIC : SPEED_LEGEND_IMPERIAL;

  return (
    <div className="map-wrap card">
      <MapContainer
        bounds={bounds}
        boundsOptions={{ padding: [28, 28] }}
        preferCanvas
        scrollWheelZoom
        className="leaflet-map"
      >
        {mapBase === "topo" && (
          <TileLayer
            key="topo"
            attribution='Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>, SRTM | Style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a>'
            url="https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png"
            maxZoom={17}
            zIndex={1}
          />
        )}
        {mapBase === "street" && (
          <TileLayer
            key="street"
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            maxZoom={19}
            zIndex={1}
          />
        )}
        {mapBase === "satellite" && (
          <TileLayer
            key="satellite"
            attribution="Tiles &copy; Esri"
            url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
            maxZoom={19}
            maxNativeZoom={17}
            zIndex={1}
          />
        )}

        {showPistes && (
          <TileLayer
            key="pistes"
            attribution="&copy; OpenSnowMap contributors"
            url="https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png"
            maxZoom={18}
            opacity={0.85}
            zIndex={10}
          />
        )}

        {colorMode === "heatmap" ? (
          <HeatOverlay points={heatPoints} opacity={heatOpacity} />
        ) : (
          segments.map((seg, i) => (
            <Polyline
              key={i}
              positions={seg.positions}
              pathOptions={{
                color: seg.color,
                weight: seg.phase === "lift" ? 2.2 : 3.2,
                opacity: seg.phase === "idle" ? 0.45 : seg.phase === "lift" ? 0.72 : 0.92,
                dashArray: seg.phase === "lift" ? "5 5" : undefined,
              }}
            />
          ))
        )}

        {highlightPositions && (
          <>
            <Polyline
              positions={highlightPositions}
              pathOptions={{ color: "#ffffff", weight: 8, opacity: 0.65 }}
            />
            <Polyline
              positions={highlightPositions}
              pathOptions={{ color: PHASE_COLORS[highlight!.kind], weight: 4, opacity: 1 }}
            />
          </>
        )}

        <CircleMarker
          center={[startFix.lat, startFix.lon]}
          radius={6}
          pathOptions={{ color: "#065f46", fillColor: "#10b981", fillOpacity: 1, weight: 2 }}
        >
          <Tooltip>Start</Tooltip>
        </CircleMarker>
        {livePosition ? (
          <>
            <CircleMarker
              center={[livePosition.lat, livePosition.lon]}
              radius={13}
              pathOptions={{ color: "#38bdf8", fillColor: "#38bdf8", fillOpacity: 0.25, weight: 1.5 }}
            />
            <CircleMarker
              center={[livePosition.lat, livePosition.lon]}
              radius={6}
              pathOptions={{ color: "#ffffff", fillColor: "#38bdf8", fillOpacity: 1, weight: 2.5 }}
            >
              <Tooltip>Current location</Tooltip>
            </CircleMarker>
          </>
        ) : (
          <CircleMarker
            center={[endFix.lat, endFix.lon]}
            radius={6}
            pathOptions={{ color: "#7f1d1d", fillColor: "#ef4444", fillOpacity: 1, weight: 2 }}
          >
            <Tooltip>Finish</Tooltip>
          </CircleMarker>
        )}

        {hover && (
          <CircleMarker
            center={[hover.lat, hover.lon]}
            radius={6}
            pathOptions={{ color: "#111827", fillColor: "#ffffff", fillOpacity: 1, weight: 2 }}
          />
        )}

        {autoFit && <FitBounds bounds={bounds} />}
        {followLive && livePosition && <FollowLivePoint point={livePosition} />}
        {onUserMove && <UserMoveListener onUserMove={onUserMove} />}
        <FlyToSelection positions={zoomPositions} />
      </MapContainer>

      <div className="map-top-controls">
        <div className="map-layer-toggle">
          {(["speed", "phase", "heatmap"] as const).map((m) => (
            <button
              key={m}
              type="button"
              className={colorMode === m ? "active" : ""}
              onClick={() => setColorMode(m)}
            >
              {m === "speed" ? "Speed" : m === "phase" ? "Runs / Lifts" : "Heatmap"}
            </button>
          ))}
        </div>

        {onMapBaseChange && (
          <div className="map-layer-toggle">
            {(["topo", "street", "satellite"] as const).map((b) => (
              <button
                key={b}
                type="button"
                className={mapBase === b ? "active" : ""}
                onClick={() => onMapBaseChange(b)}
              >
                {b === "topo" ? "Topo" : b === "street" ? "Street" : "Satellite"}
              </button>
            ))}
          </div>
        )}

        {onShowPistesChange && (
          <button
            type="button"
            className={`map-chip${showPistes ? " active" : ""}`}
            onClick={() => onShowPistesChange(!showPistes)}
            title="Toggle OpenSnowMap ski trails & lifts"
          >
            Ski runs
          </button>
        )}
      </div>

      {colorMode === "heatmap" && (
        <div className="map-heat-controls">
          <label className="heat-check">
            <input
              type="checkbox"
              checked={heatDownhillOnly}
              onChange={(ev) => setHeatDownhillOnly(ev.target.checked)}
            />
            Runs only
          </label>
          <label className="heat-slider">
            <span>Opacity</span>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={heatOpacity}
              onChange={(ev) => setHeatOpacity(parseFloat(ev.target.value))}
            />
          </label>
          <label className="heat-slider">
            <span>Intensity</span>
            <input
              type="range"
              min={0.05}
              max={2}
              step={0.05}
              value={heatIntensity}
              onChange={(ev) => setHeatIntensity(parseFloat(ev.target.value))}
            />
          </label>
        </div>
      )}

      {colorMode === "speed" && (
        <div className="vario-legend">
          {speedLegend.map((l) => (
            <span key={l.label} className="legend-item">
              <i style={{ background: l.color }} /> {l.label}
            </span>
          ))}
          <span className="legend-unit">{units === "metric" ? "km/h" : "mph"}</span>
          <span className="legend-item">
            <i style={{ background: "#a855f7" }} /> Lift
          </span>
        </div>
      )}

      {colorMode === "phase" && (
        <div className="vario-legend">
          <span className="legend-item"><i style={{ background: PHASE_COLORS.run }} /> Ski run</span>
          <span className="legend-item"><i style={{ background: PHASE_COLORS.lift }} /> Lift</span>
          {session.hikes.length > 0 && (
            <span className="legend-item"><i style={{ background: PHASE_COLORS.hike }} /> Hike</span>
          )}
          <span className="legend-item"><i style={{ background: PHASE_COLORS.idle }} /> Idle</span>
        </div>
      )}
    </div>
  );
}

function HeatOverlay({ points, opacity }: { points: [number, number, number][]; opacity: number }) {
  const map = useMap();
  const layerRef = useRef<L.Layer | null>(null);

  useEffect(() => {
    if (layerRef.current) {
      map.removeLayer(layerRef.current);
      layerRef.current = null;
    }
    if (points.length === 0) return;

    const maxIntensity = Math.max(2.5, Math.ceil(points.length / 600));
    const layer = createHeatLayer(points, {
      radius: 22,
      blur: 18,
      maxZoom: 17,
      max: maxIntensity,
      gradient: {
        0.0: "#2563eb",
        0.25: "#06b6d4",
        0.5: "#22c55e",
        0.75: "#facc15",
        0.9: "#f97316",
        1.0: "#ef4444",
      },
    }).addTo(map);
    layerRef.current = layer;

    const canvas = map.getPane("overlayPane")?.querySelector("canvas");
    if (canvas) canvas.style.opacity = String(opacity);

    return () => {
      if (layerRef.current) {
        map.removeLayer(layerRef.current);
        layerRef.current = null;
      }
    };
  }, [map, points, opacity]);

  return null;
}

function FitBounds({ bounds }: { bounds: L.LatLngBounds }) {
  const map = useMap();
  useEffect(() => {
    map.fitBounds(bounds, { padding: [28, 28] });
  }, [map, bounds]);
  return null;
}

function FollowLivePoint({ point }: { point: { lat: number; lon: number } }) {
  const map = useMap();
  useEffect(() => {
    const z = Math.max(map.getZoom(), 15);
    map.setView([point.lat, point.lon], z, { animate: true });
  }, [map, point.lat, point.lon]);
  return null;
}

function UserMoveListener({ onUserMove }: { onUserMove: () => void }) {
  const map = useMap();
  const cbRef = useRef(onUserMove);
  useEffect(() => { cbRef.current = onUserMove; }, [onUserMove]);
  useEffect(() => {
    const handler = () => cbRef.current();
    map.on("dragstart", handler);
    return () => {
      map.off("dragstart", handler);
    };
  }, [map]);
  return null;
}

function FlyToSelection({ positions }: { positions: [number, number][] | null }) {
  const map = useMap();
  useEffect(() => {
    if (!positions || positions.length < 2) return;
    map.flyToBounds(L.latLngBounds(positions), { padding: [54, 54], maxZoom: 16, duration: 0.55 });
  }, [map, positions]);
  return null;
}
