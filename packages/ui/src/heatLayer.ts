import L from "leaflet";
import "leaflet.heat";

export interface HeatLayerOptions {
  minOpacity?: number;
  maxZoom?: number;
  max?: number;
  radius?: number;
  blur?: number;
  gradient?: Record<number, string>;
}

type LeafletWithHeat = typeof L & {
  heatLayer(latlngs: [number, number, number?][], options?: HeatLayerOptions): L.Layer;
};

export function createHeatLayer(
  latlngs: [number, number, number?][],
  options?: HeatLayerOptions,
): L.Layer {
  return (L as LeafletWithHeat).heatLayer(latlngs, options);
}
