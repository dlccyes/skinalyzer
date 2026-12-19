import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { createHeatLayer } from "../heatLayer";

export interface HeatmapTrackInput {
  id: string;
  label: string;
  resort?: string;
  /** All GPS points [lat, lon]. */
  allPoints: [number, number][];
  /** Downhill ski run points only [lat, lon]. */
  downhillPoints: [number, number][];
}

export type HeatmapBase = "topo" | "street" | "satellite" | "white";

interface Props {
  tracks: HeatmapTrackInput[];
  initialBase?: HeatmapBase;
  initialShowPistes?: boolean;
  emptyMessage?: string;
}

export function MultiDayHeatmap({
  tracks,
  initialBase = "topo",
  initialShowPistes = true,
  emptyMessage = "Import GPX ski days to render your multi-day heatmap.",
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.Layer | null>(null);
  const pisteLayerRef = useRef<L.TileLayer | null>(null);
  const heatLayerRef = useRef<L.Layer | null>(null);
  const prevTrackSigRef = useRef("");

  const [base, setBase] = useState<HeatmapBase>(initialBase);
  const [showPistes, setShowPistes] = useState(initialShowPistes);
  const [downhillOnly, setDownhillOnly] = useState(true);
  const [opacity, setOpacity] = useState(0.75);
  const [intensity, setIntensity] = useState(0.65);

  const activePoints = useMemo(() => {
    const pts: [number, number][] = [];
    for (const tr of tracks) {
      const src = downhillOnly && tr.downhillPoints.length > 0 ? tr.downhillPoints : tr.allPoints;
      for (let i = 0; i < src.length; i++) pts.push(src[i]);
    }
    return pts;
  }, [tracks, downhillOnly]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: [39.19, -120.23],
      zoom: 12,
      zoomControl: true,
    });
    mapRef.current = map;
    setTimeout(() => map.invalidateSize(), 100);

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Swap base tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }

    let layer: L.Layer;
    if (base === "topo") {
      layer = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
        attribution: "Map data: &copy; OSM, SRTM | Style: &copy; OpenTopoMap",
        maxZoom: 17,
      });
    } else if (base === "street") {
      layer = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19,
      });
    } else if (base === "satellite") {
      layer = L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { attribution: "Tiles &copy; Esri", maxZoom: 19, maxNativeZoom: 17 },
      );
    } else {
      const WhiteLayer = L.GridLayer.extend({
        createTile() {
          const tile = document.createElement("canvas");
          const size = this.getTileSize();
          tile.width = size.x;
          tile.height = size.y;
          const ctx = tile.getContext("2d");
          if (ctx) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, size.x, size.y);
          }
          return tile;
        },
      });
      layer = new (WhiteLayer as unknown as { new (): L.GridLayer })();
    }

    layer.addTo(map);
    if ("bringToBack" in layer && typeof (layer as L.TileLayer).bringToBack === "function") {
      (layer as L.TileLayer).bringToBack();
    }
    baseLayerRef.current = layer;
  }, [base]);

  // Toggle OpenSnowMap ski pistes overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (pisteLayerRef.current) {
      map.removeLayer(pisteLayerRef.current);
      pisteLayerRef.current = null;
    }
    if (showPistes) {
      const piste = L.tileLayer("https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenSnowMap contributors",
        maxZoom: 18,
        opacity: 0.85,
        zIndex: 10,
      }).addTo(map);
      pisteLayerRef.current = piste;
    }
  }, [showPistes]);

  // Render heatmap layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (heatLayerRef.current) {
      map.removeLayer(heatLayerRef.current);
      heatLayerRef.current = null;
    }
    if (activePoints.length === 0) return;

    const weighted: [number, number, number][] = activePoints.map(([lat, lon]) => [lat, lon, intensity]);
    const maxVal = Math.max(2.5, Math.ceil(activePoints.length / 600));
    const heat = createHeatLayer(weighted, {
      radius: 24,
      blur: 19,
      maxZoom: 17,
      max: maxVal,
      gradient: {
        0.0: "#2563eb",
        0.25: "#06b6d4",
        0.45: "#22c55e",
        0.65: "#facc15",
        0.85: "#f97316",
        1.0: "#ef4444",
      },
    }).addTo(map);
    heatLayerRef.current = heat;

    const canvas = map.getPane("overlayPane")?.querySelector("canvas");
    if (canvas) canvas.style.opacity = String(opacity);

    const sig = tracks.map((t) => t.id).sort().join(",");
    if (sig !== prevTrackSigRef.current) {
      prevTrackSigRef.current = sig;
      fitToPoints(map, activePoints);
    }
  }, [activePoints, intensity, tracks, opacity]);

  // Live opacity update
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const canvas = map.getPane("overlayPane")?.querySelector("canvas");
    if (canvas) canvas.style.opacity = String(opacity);
  }, [opacity]);

  const handleFit = () => {
    if (mapRef.current && activePoints.length > 0) {
      fitToPoints(mapRef.current, activePoints);
    }
  };

  return (
    <div className="multi-heatmap-wrap">
      <div className="multi-heatmap-toolbar">
        <div className="map-layer-toggle">
          {(["topo", "street", "satellite", "white"] as const).map((b) => (
            <button
              key={b}
              type="button"
              className={base === b ? "active" : ""}
              onClick={() => setBase(b)}
            >
              {b === "topo" ? "Topo" : b === "street" ? "Street" : b === "satellite" ? "Satellite" : "White"}
            </button>
          ))}
        </div>

        <button
          type="button"
          className={`map-chip${showPistes ? " active" : ""}`}
          onClick={() => setShowPistes((v) => !v)}
        >
          Ski runs overlay
        </button>

        <label className="heat-check">
          <input
            type="checkbox"
            checked={downhillOnly}
            onChange={(e) => setDownhillOnly(e.target.checked)}
          />
          Downhill only
        </label>

        <label className="heat-slider">
          <span>Opacity {Math.round(opacity * 100)}%</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={opacity}
            onChange={(e) => setOpacity(parseFloat(e.target.value))}
          />
        </label>

        <label className="heat-slider">
          <span>Intensity {intensity.toFixed(2)}</span>
          <input
            type="range"
            min={0.05}
            max={3}
            step={0.05}
            value={intensity}
            onChange={(e) => setIntensity(parseFloat(e.target.value))}
          />
        </label>

        {activePoints.length > 0 && (
          <button type="button" className="btn btn-xs btn-ghost" onClick={handleFit}>
            Fit bounds
          </button>
        )}
      </div>

      <div className="multi-heatmap-stage">
        {tracks.length === 0 && (
          <div className="heatmap-empty-overlay">
            {emptyMessage}
          </div>
        )}
        <div ref={containerRef} className="multi-heatmap-canvas" />
      </div>
    </div>
  );
}

function fitToPoints(map: L.Map, points: [number, number][]) {
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const [lat, lon] = points[i];
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }
  if (Number.isFinite(minLat)) {
    map.fitBounds(
      [
        [minLat, minLon],
        [maxLat, maxLon],
      ],
      { padding: [40, 40] },
    );
  }
}
