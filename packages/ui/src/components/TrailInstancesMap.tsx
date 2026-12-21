import { useEffect, useMemo } from "react";
import {
  CircleMarker,
  MapContainer,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import type { MapBase } from "./SkiMap";

export interface TrailInstanceLine {
  key: string;
  label: string;
  sublabel?: string;
  /** Exact trail-segment polylines (one or more contiguous ranges on this trail). */
  segmentPolylines: [number, number][][];
  /** Optional full-run polyline shown dimly in dashed slate when this instance is selected. */
  contextPolyline?: [number, number][];
  /** True when segmentPolylines came from exact v4 fixRanges rather than full-run fallback. */
  exactSegment?: boolean;
}

export interface TrailInstancesMapProps {
  instances: TrailInstanceLine[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  mapBase?: MapBase;
  onMapBaseChange?: (base: MapBase) => void;
  showPistes?: boolean;
  onShowPistesChange?: (show: boolean) => void;
  loadingLabel?: string | null;
}

function computeBounds(polylines: [number, number][][]): L.LatLngBounds | null {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  let count = 0;
  for (const line of polylines) {
    for (const [lat, lon] of line) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      count++;
    }
  }
  if (count === 0) return null;
  if (minLat === maxLat && minLon === maxLon) {
    return L.latLngBounds([minLat - 0.001, minLon - 0.001], [maxLat + 0.001, maxLon + 0.001]);
  }
  return L.latLngBounds([minLat, minLon], [maxLat, maxLon]);
}

function FitTrailViewport({
  allBounds,
  focusBounds,
}: {
  allBounds: L.LatLngBounds | null;
  focusBounds: L.LatLngBounds | null;
}) {
  const map = useMap();
  useEffect(() => {
    const target = focusBounds ?? allBounds;
    if (!target) return;
    map.fitBounds(target, { padding: [32, 32], maxZoom: 17 });
  }, [map, allBounds, focusBounds]);
  return null;
}

export function TrailInstancesMap({
  instances,
  selectedKey,
  onSelect,
  mapBase = "topo",
  onMapBaseChange,
  showPistes = true,
  onShowPistesChange,
  loadingLabel = null,
}: TrailInstancesMapProps) {
  const allPolylines = useMemo(
    () => instances.flatMap((inst) => inst.segmentPolylines),
    [instances],
  );
  const allBounds = useMemo(() => computeBounds(allPolylines), [allPolylines]);

  const selected = useMemo(
    () => (selectedKey ? instances.find((i) => i.key === selectedKey) ?? null : null),
    [instances, selectedKey],
  );
  const focusBounds = useMemo(
    () => (selected ? computeBounds(selected.segmentPolylines) : null),
    [selected],
  );

  const startPt = selected?.segmentPolylines[0]?.[0] ?? null;
  const lastLine = selected?.segmentPolylines[selected.segmentPolylines.length - 1];
  const endPt = lastLine && lastLine.length > 0 ? lastLine[lastLine.length - 1] : null;

  if (!allBounds) {
    return (
      <div className="map-wrap card trail-map-empty">
        <span>{loadingLabel ?? "Loading trail tracks…"}</span>
      </div>
    );
  }

  return (
    <div className="map-wrap card trail-instances-map">
      <MapContainer
        bounds={allBounds}
        boundsOptions={{ padding: [32, 32] }}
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

        {instances.map((inst) => {
          const isSel = inst.key === selectedKey;
          if (isSel) return null;
          return inst.segmentPolylines.map((positions, idx) => (
            <Polyline
              key={`${inst.key}-${idx}`}
              positions={positions}
              pathOptions={{
                color: "#38bdf8",
                weight: selectedKey ? 2.4 : 3.2,
                opacity: selectedKey ? 0.35 : 0.68,
              }}
              eventHandlers={{
                click: () => onSelect(inst.key),
              }}
            >
              <Tooltip sticky>
                <b>{inst.label}</b>
                {inst.sublabel ? ` · ${inst.sublabel}` : ""}
              </Tooltip>
            </Polyline>
          ));
        })}

        {selected && selected.contextPolyline && selected.contextPolyline.length >= 2 && (
          <Polyline
            key={`ctx-${selected.key}`}
            positions={selected.contextPolyline}
            pathOptions={{
              color: "#94a3b8",
              weight: 2.5,
              opacity: 0.55,
              dashArray: "5 5",
            }}
          />
        )}

        {selected && (
          <>
            <Polyline
              key={`halo-${selected.key}`}
              positions={selected.segmentPolylines}
              pathOptions={{ color: "#ffffff", weight: 8, opacity: 0.8 }}
            />
            <Polyline
              key={`sel-${selected.key}`}
              positions={selected.segmentPolylines}
              pathOptions={{ color: "#f59e0b", weight: 4.5, opacity: 1 }}
            >
              <Tooltip sticky>
                <b>{selected.label}</b>
                {selected.sublabel ? ` · ${selected.sublabel}` : ""}
              </Tooltip>
            </Polyline>
          </>
        )}

        {startPt && (
          <CircleMarker
            center={startPt}
            radius={5.5}
            pathOptions={{ color: "#065f46", fillColor: "#10b981", fillOpacity: 1, weight: 2 }}
          >
            <Tooltip>Trail entry</Tooltip>
          </CircleMarker>
        )}
        {endPt && (
          <CircleMarker
            center={endPt}
            radius={5.5}
            pathOptions={{ color: "#7f1d1d", fillColor: "#ef4444", fillOpacity: 1, weight: 2 }}
          >
            <Tooltip>Trail exit</Tooltip>
          </CircleMarker>
        )}

        <FitTrailViewport allBounds={allBounds} focusBounds={focusBounds} />
      </MapContainer>

      <div className="map-top-controls">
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

        {loadingLabel && <span className="map-chip">{loadingLabel}</span>}

        {selected && (
          <button
            type="button"
            className="map-chip map-deselect"
            onClick={() => onSelect(null)}
          >
            <span>{selected.label}</span>
            ✕ Show all
          </button>
        )}
      </div>
    </div>
  );
}
